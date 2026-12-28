import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { config } from '../config.js';
import type { Camera, Settings } from '../settings.js';

export interface GenerateOptions {
  recordingsDir: string;
  /** Also write MediaMTX's own log here (never rotated by MediaMTX). Omit on the Pi, where journald has it. */
  logFile?: string;
  streamScript: string;
  rtspPort: number;
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Command run by MediaMTX (runOnInit) that captures a camera and publishes it back to the local RTSP port. */
export function streamCommand(cam: Camera, opts: GenerateOptions): string {
  const args = [
    shellQuote(opts.streamScript),
    '--type', cam.source,
    '--path', '$MTX_PATH',
    '--rtsp-port', String(opts.rtspPort),
    '--width', String(cam.width),
    '--height', String(cam.height),
    '--fps', String(cam.fps),
    '--bitrate', String(cam.bitrateKbps),
  ];
  if (cam.device) args.push('--device', shellQuote(cam.device));
  if (cam.audioDevice) args.push('--audio', shellQuote(cam.audioDevice));
  if (cam.source === 'usb') args.push('--input-format', cam.inputFormat);
  if (cam.hflip) args.push('--hflip');
  if (cam.vflip) args.push('--vflip');
  return args.join(' ');
}

/** The URL MediaMTX pulls a node from: the configured URL plus the node's username/password, if any. */
export function rtspSourceUrl(cam: Camera): string {
  if (!cam.rtspUsername) return cam.rtspUrl;
  const u = new URL(cam.rtspUrl);
  u.username = cam.rtspUsername;
  u.password = cam.rtspPassword;
  return u.toString();
}

export function pathConfig(cam: Camera, opts: GenerateOptions): Record<string, unknown> {
  switch (cam.source) {
    case 'rtsp':
      return {
        source: rtspSourceUrl(cam),
        sourceOnDemand: false,
        rtspTransport: 'tcp',
      };
    case 'pi':
      if (!cam.audioDevice) {
        // Native libcamera source: most efficient path for the ribbon camera, video only.
        return {
          source: 'rpiCamera',
          rpiCameraWidth: cam.width,
          rpiCameraHeight: cam.height,
          rpiCameraFPS: cam.fps,
          rpiCameraBitrate: cam.bitrateKbps * 1000,
          rpiCameraIDRPeriod: cam.fps * 2,
          rpiCameraHFlip: cam.hflip,
          rpiCameraVFlip: cam.vflip,
        };
      }
      // Ribbon camera + USB microphone: rpicam-vid | ffmpeg (adds Opus audio) -> RTSP publish.
      return { source: 'publisher', runOnInit: streamCommand(cam, opts), runOnInitRestart: true };
    case 'usb':
    case 'mac':
    case 'test':
      return { source: 'publisher', runOnInit: streamCommand(cam, opts), runOnInitRestart: true };
  }
}

/**
 * Build the complete MediaMTX configuration for the hub from the app settings.
 * - WebRTC/API/playback bound to localhost: only the hub app (after login) reaches them.
 * - RTSP reachable from the LAN only when enabled in Settings, and then only with credentials.
 */
export function generateMediamtxConfig(settings: Settings, opts: GenerateOptions): Record<string, unknown> {
  const paths: Record<string, unknown> = {};
  for (const cam of settings.cameras) {
    if (!cam.enabled) continue;
    paths[cam.id] = pathConfig(cam, opts);
  }

  const record = settings.mode === 'security' && settings.security.record;

  const authUsers: Record<string, unknown>[] = [
    {
      user: 'any',
      pass: '',
      ips: ['127.0.0.1', '::1'],
      permissions: [{ action: 'publish' }, { action: 'read' }, { action: 'playback' }, { action: 'api' }],
    },
  ];
  // Optional: LAN clients (Home Assistant, VLC) may read RTSP streams with a username and password.
  if (settings.network.rtsp.lanAccess && settings.network.rtsp.username && settings.network.rtsp.password) {
    authUsers.push({
      user: settings.network.rtsp.username,
      pass: settings.network.rtsp.password,
      ips: [],
      permissions: [{ action: 'read' }],
    });
  }

  return {
    logLevel: 'info',
    // Note: output of runOnInit commands (ffmpeg, rpicam-vid) goes to MediaMTX's stdout only, never to logFile.
    logDestinations: opts.logFile ? ['stdout', 'file'] : ['stdout'],
    ...(opts.logFile ? { logFile: opts.logFile } : {}),
    readTimeout: '10s',
    writeTimeout: '10s',
    writeQueueSize: 1024,

    authMethod: 'internal',
    authInternalUsers: authUsers,

    api: true,
    apiAddress: '127.0.0.1:9997',
    metrics: false,
    pprof: false,
    playback: true,
    playbackAddress: '127.0.0.1:9996',

    rtsp: true,
    rtspAddress: `:${opts.rtspPort}`,
    rtspTransports: ['tcp', 'udp'],
    rtmp: false,
    hls: false,
    srt: false,
    moq: false,

    webrtc: true,
    webrtcAddress: '127.0.0.1:8889',
    webrtcEncryption: false,
    webrtcLocalUDPAddress: ':8189',
    webrtcLocalTCPAddress: ':8189',
    webrtcIPsFromInterfaces: true,
    webrtcAdditionalHosts: settings.network.webrtcAdditionalHosts,
    webrtcICEServers2: [],
    webrtcTrackGatherTimeout: '2s',

    pathDefaults: {
      record,
      recordPath: path.join(opts.recordingsDir, '%path', '%Y-%m-%d_%H-%M-%S-%f_%z'),
      recordFormat: 'fmp4',
      recordPartDuration: '1s',
      recordSegmentDuration: `${settings.security.segmentMinutes}m`,
      recordDeleteAfter: `${settings.security.retentionDays * 24}h`,
      overridePublisher: true,
    },
    paths,
  };
}

export function defaultGenerateOptions(): GenerateOptions {
  return {
    recordingsDir: config.recordingsDir,
    // On the Pi (journal unit configured) journald keeps and rotates the log; a file copy would grow forever.
    logFile: config.mediamtxJournalUnit ? undefined : path.join(config.logsDir, 'mediamtx.log'),
    streamScript: config.streamScript,
    rtspPort: config.mediamtxRtspPort,
  };
}

/** Write data/mediamtx.yml. MediaMTX watches the file and hot-reloads path changes. */
export function writeMediamtxConfig(settings: Settings, opts: GenerateOptions = defaultGenerateOptions()): string {
  const doc = generateMediamtxConfig(settings, opts);
  const header = `# Generated by the Lookout hub from ${config.settingsFile}\n# Do not edit: changes are overwritten whenever settings are saved.\n`;
  const yml = header + YAML.stringify(doc);
  fs.mkdirSync(path.dirname(config.mediamtxConfigFile), { recursive: true });
  // Written in place on purpose: MediaMTX watches this file by inode, and an atomic
  // rename would stop it from noticing later changes.
  fs.writeFileSync(config.mediamtxConfigFile, yml, { mode: 0o600 });
  fs.chmodSync(config.mediamtxConfigFile, 0o600); // may hold RTSP credentials
  return yml;
}
