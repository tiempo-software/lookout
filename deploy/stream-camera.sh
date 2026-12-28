#!/usr/bin/env bash
# Captures a camera (+ optional microphone) and publishes it to the local MediaMTX RTSP server.
# Invoked by MediaMTX (runOnInit) on the hub and on camera nodes, and by scripts/dev.sh on macOS.
#
#   stream-camera.sh --type usb|pi|mac|test --path cam1 [--device /dev/video0] [--audio hw:1,0]
#                    [--width 1280] [--height 720] [--fps 25] [--bitrate 2000] [--input-format mjpeg|yuyv422|h264]
#                    [--hflip] [--vflip] [--rtsp-port 8554] [--encoder auto|v4l2m2m|libx264]
#
# Encoder selection (video):
#   pi   -> rpicam-vid (hardware H.264 on Pi 2/3/4/Zero, software on Pi 5), piped through ffmpeg to add audio
#   mac  -> h264_videotoolbox
#   usb  -> h264_v4l2m2m when the Pi hardware encoder exists, otherwise libx264 (ultrafast/zerolatency)
#   test -> synthetic test pattern + 440 Hz tone (no camera needed; verifies the whole pipeline)
# Audio is always encoded to Opus (the only audio codec WebRTC browsers accept).
set -euo pipefail

TYPE=""; MTXPATH=""; DEVICE=""; AUDIO=""; WIDTH=1280; HEIGHT=720; FPS=25; BITRATE=2000
INPUT_FORMAT="mjpeg"; HFLIP=0; VFLIP=0; RTSP_PORT=8554; ENCODER="${ENCODER:-auto}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --type) TYPE="$2"; shift 2;;
    --path) MTXPATH="$2"; shift 2;;
    --device) DEVICE="$2"; shift 2;;
    --audio) AUDIO="$2"; shift 2;;
    --width) WIDTH="$2"; shift 2;;
    --height) HEIGHT="$2"; shift 2;;
    --fps) FPS="$2"; shift 2;;
    --bitrate) BITRATE="$2"; shift 2;;
    --input-format) INPUT_FORMAT="$2"; shift 2;;
    --hflip) HFLIP=1; shift;;
    --vflip) VFLIP=1; shift;;
    --rtsp-port) RTSP_PORT="$2"; shift 2;;
    --encoder) ENCODER="$2"; shift 2;;
    *) echo "unknown argument: $1" >&2; exit 2;;
  esac
done

[[ -n "$TYPE" && -n "$MTXPATH" ]] || { echo "--type and --path are required" >&2; exit 2; }

OUT="rtsp://127.0.0.1:${RTSP_PORT}/${MTXPATH}"
GOP=$((FPS * 2))
log() { echo "[stream-camera:${MTXPATH}] $*" >&2; }

# ---- video filter (flips) ----
VF=""
[[ $HFLIP == 1 ]] && VF="hflip"
[[ $VFLIP == 1 ]] && VF="${VF:+$VF,}vflip"
VF_ARGS=(); [[ -n "$VF" ]] && VF_ARGS=(-vf "$VF")

# ---- audio input / encoder ----
AUDIO_IN=(); AUDIO_ENC=(-an)
if [[ -n "$AUDIO" ]]; then
  AUDIO_ENC=(-c:a libopus -ar 48000 -ac 1 -b:a 32k -application lowdelay -frame_duration 20)
fi

# ---- video encoder ----
# Explains (on stderr) why the hardware encoder was not used, so the reason shows up in the journal.
pick_encoder() {
  local model=""
  [[ -r /proc/device-tree/model ]] && model=$(tr -d '\0' < /proc/device-tree/model)
  if [[ "$ENCODER" != auto ]]; then
    echo "$ENCODER"; return
  fi
  if [[ "$(uname -s)" == "Darwin" ]]; then
    echo videotoolbox; return
  fi
  if [[ "$model" != *"Raspberry Pi"* ]]; then
    echo libx264; return
  fi
  if [[ "$model" == *"Raspberry Pi 5"* ]]; then
    log "Pi 5 has no hardware H.264 encoder: using libx264"; echo libx264; return
  fi
  # Capture the list instead of piping into grep -q: with pipefail, grep quitting early gives ffmpeg a
  # SIGPIPE and the test reads as "not found" even when the encoder is there.
  local encoders
  encoders=$(ffmpeg -hide_banner -encoders 2>/dev/null || true)
  if [[ "$encoders" != *h264_v4l2m2m* ]]; then
    log "this ffmpeg build has no h264_v4l2m2m encoder: falling back to libx264 (software, slow on a Zero)"
    echo libx264; return
  fi
  if ! ls /dev/video1[0-9] >/dev/null 2>&1; then
    log "no V4L2 M2M codec device (/dev/video1x): is the bcm2835-codec driver loaded? falling back to libx264"
    echo libx264; return
  fi
  echo v4l2m2m
}

encoder_args() {
  case "$1" in
    videotoolbox) echo "-c:v h264_videotoolbox -realtime 1 -profile:v baseline -b:v ${BITRATE}k -g ${GOP} -pix_fmt yuv420p";;
    v4l2m2m)      echo "-c:v h264_v4l2m2m -b:v ${BITRATE}k -g ${GOP} -pix_fmt yuv420p";;
    *)            echo "-c:v libx264 -preset ultrafast -tune zerolatency -profile:v baseline -b:v ${BITRATE}k -maxrate ${BITRATE}k -bufsize $((BITRATE * 2))k -g ${GOP} -pix_fmt yuv420p";;
  esac
}

COMMON=(-hide_banner -loglevel warning -nostdin -fflags nobuffer -flags low_delay)
OUTPUT=(-f rtsp -rtsp_transport tcp "$OUT")

case "$TYPE" in
  mac)
    # avfoundation: "<video index>:<audio index>"; audio index empty = no audio
    DEV="${DEVICE:-0}"
    if [[ -n "$AUDIO" ]]; then IN="${DEV}:${AUDIO}"; else IN="${DEV}:none"; fi
    log "macOS avfoundation device ${IN} ${WIDTH}x${HEIGHT}@${FPS} -> ${OUT}"
    exec ffmpeg "${COMMON[@]}" -f avfoundation -framerate "$FPS" -video_size "${WIDTH}x${HEIGHT}" -pixel_format uyvy422 \
      -capture_cursor 0 -i "$IN" ${VF_ARGS[@]+"${VF_ARGS[@]}"} $(encoder_args videotoolbox) "${AUDIO_ENC[@]}" "${OUTPUT[@]}"
    ;;

  usb)
    DEV="${DEVICE:-/dev/video0}"
    ENC=$(pick_encoder)
    if [[ -n "$AUDIO" ]]; then AUDIO_IN=(-f alsa -thread_queue_size 2048 -i "$AUDIO"); fi
    log "USB ${DEV} (${INPUT_FORMAT}) ${WIDTH}x${HEIGHT}@${FPS}, encoder ${ENC}, audio '${AUDIO:-none}' -> ${OUT}"
    if [[ "$INPUT_FORMAT" == "h264" && -z "$VF" ]]; then
      # Camera does its own H.264 (e.g. Logitech C920): no re-encode needed.
      exec ffmpeg "${COMMON[@]}" -f v4l2 -input_format h264 -framerate "$FPS" -video_size "${WIDTH}x${HEIGHT}" -thread_queue_size 2048 -i "$DEV" \
        ${AUDIO_IN[@]+"${AUDIO_IN[@]}"} -c:v copy "${AUDIO_ENC[@]}" "${OUTPUT[@]}"
    fi
    exec ffmpeg "${COMMON[@]}" -f v4l2 -input_format "$INPUT_FORMAT" -framerate "$FPS" -video_size "${WIDTH}x${HEIGHT}" -thread_queue_size 2048 -i "$DEV" \
      ${AUDIO_IN[@]+"${AUDIO_IN[@]}"} ${VF_ARGS[@]+"${VF_ARGS[@]}"} $(encoder_args "$ENC") "${AUDIO_ENC[@]}" "${OUTPUT[@]}"
    ;;

  pi)
    # Ribbon camera via rpicam-vid (libcamera). Used when a USB microphone must be muxed in;
    # without audio the hub uses MediaMTX's native rpiCamera source instead.
    command -v rpicam-vid >/dev/null || { log "rpicam-vid not found (sudo apt install rpicam-apps)"; exit 1; }
    FLIPS=(); [[ $HFLIP == 1 ]] && FLIPS+=(--hflip); [[ $VFLIP == 1 ]] && FLIPS+=(--vflip)
    if [[ -n "$AUDIO" ]]; then AUDIO_IN=(-f alsa -thread_queue_size 2048 -i "$AUDIO"); fi
    log "Pi camera ${WIDTH}x${HEIGHT}@${FPS} ${BITRATE}kbps, audio '${AUDIO:-none}' -> ${OUT}"
    rpicam-vid -t 0 -n --inline --codec h264 --profile baseline --intra "$GOP" \
      --width "$WIDTH" --height "$HEIGHT" --framerate "$FPS" --bitrate "$((BITRATE * 1000))" ${FLIPS[@]+"${FLIPS[@]}"} -o - |
    exec ffmpeg "${COMMON[@]}" -f h264 -framerate "$FPS" -thread_queue_size 2048 -i - ${AUDIO_IN[@]+"${AUDIO_IN[@]}"} -c:v copy "${AUDIO_ENC[@]}" "${OUTPUT[@]}"
    ;;

  test)
    log "synthetic test pattern ${WIDTH}x${HEIGHT}@${FPS} -> ${OUT}"
    exec ffmpeg "${COMMON[@]}" -re -f lavfi -i "testsrc2=size=${WIDTH}x${HEIGHT}:rate=${FPS}" \
      -f lavfi -i "sine=frequency=440:sample_rate=48000" \
      -c:v libx264 -preset ultrafast -tune zerolatency -profile:v baseline -b:v 800k -g "$GOP" -pix_fmt yuv420p \
      -c:a libopus -ar 48000 -ac 1 -b:a 32k "${OUTPUT[@]}"
    ;;

  *) echo "unknown --type $TYPE (usb|pi|mac|test)" >&2; exit 2;;
esac
