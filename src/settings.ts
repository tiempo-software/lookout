import fs from 'node:fs';
import { z } from 'zod';
import { config } from './config.js';
import { lanAddresses } from './platform.js';

export const CAMERA_SOURCES = ['pi', 'usb', 'rtsp', 'mac', 'test'] as const;
export type CameraSource = (typeof CAMERA_SOURCES)[number];

export const CameraSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, 'id: lowercase letters, digits, - or _ (max 32)'),
  name: z.string().trim().min(1).max(64),
  enabled: z.boolean().default(true),
  source: z.enum(CAMERA_SOURCES),
  /** usb: /dev/video0, mac: avfoundation video index ("0"), pi/test: ignored */
  device: z.string().trim().max(128).default(''),
  /** ALSA device (hw:1,0 / plughw:CARD=Camera) or avfoundation audio index on macOS. Empty = no audio. */
  audioDevice: z.string().trim().max(128).default(''),
  /** usb only: pixel format the camera delivers (mjpeg is most common for 720p+) */
  inputFormat: z.enum(['mjpeg', 'yuyv422', 'h264']).default('mjpeg'),
  width: z.number().int().min(160).max(1920).default(1280),
  height: z.number().int().min(120).max(1080).default(720),
  fps: z.number().int().min(5).max(30).default(25),
  bitrateKbps: z.number().int().min(200).max(8000).default(2000),
  /** rtsp only: URL of a camera node (rtsp://192.168.1.21:8554/cam) */
  rtspUrl: z.string().trim().max(512).default(''),
  /** rtsp only: credentials the node requires (RTSP_USER / RTSP_PASS in its node.env). Empty = none. */
  rtspUsername: z.string().trim().max(64).default(''),
  rtspPassword: z.string().max(128).default(''),
  hflip: z.boolean().default(false),
  vflip: z.boolean().default(false),
});
export type Camera = z.infer<typeof CameraSchema>;

export const SettingsSchema = z.object({
  mode: z.enum(['baby', 'security']).default('baby'),
  siteName: z.string().trim().min(1).max(64).default('Lookout'),
  cameras: z.array(CameraSchema).max(16).default([]),
  baby: z
    .object({
      defaultCamera: z.string().default(''),
      nightMode: z.boolean().default(false),
      /** 0.1 - 1.0 video brightness while in night mode */
      nightBrightness: z.number().min(0.1).max(1).default(0.5),
      startMuted: z.boolean().default(true),
      noiseAlert: z.boolean().default(true),
      /** 0-100, RMS level that triggers the alert */
      noiseThreshold: z.number().int().min(1).max(100).default(35),
      keepAwake: z.boolean().default(true),
      irLight: z
        .object({
          enabled: z.boolean().default(false),
          gpioPin: z.number().int().min(0).max(27).default(17),
          activeHigh: z.boolean().default(true),
        })
        .prefault({}),
    })
    .prefault({}),
  security: z
    .object({
      record: z.boolean().default(false),
      retentionDays: z.number().int().min(1).max(365).default(7),
      segmentMinutes: z.number().int().min(1).max(120).default(15),
      gridColumns: z.number().int().min(1).max(4).default(2),
      showTimestamps: z.boolean().default(true),
    })
    .prefault({}),
  network: z
    .object({
      /** Extra IPs/hostnames MediaMTX advertises as ICE candidates (VPN / LAN addresses). */
      webrtcAdditionalHosts: z.array(z.string().trim().min(1).max(253)).max(10).default([]),
      /** Let other LAN devices (Home Assistant, VLC) read the RTSP streams. Off by default. */
      rtsp: z
        .object({
          lanAccess: z.boolean().default(false),
          username: z.string().trim().max(64).default(''),
          password: z.string().max(128).default(''),
        })
        .prefault({}),
    })
    .prefault({}),
});
export type Settings = z.infer<typeof SettingsSchema>;

export function defaultSettings(): Settings {
  return SettingsSchema.parse({
    cameras: [],
    network: { webrtcAdditionalHosts: lanAddresses() },
  });
}

let current: Settings | undefined;
const listeners = new Set<(s: Settings) => void>();

export function loadSettings(): Settings {
  if (current) return current;
  if (fs.existsSync(config.settingsFile)) {
    const raw = JSON.parse(fs.readFileSync(config.settingsFile, 'utf8'));
    const parsed = SettingsSchema.safeParse(raw);
    if (parsed.success) {
      current = parsed.data;
      return current;
    }
    // Keep the broken file for inspection and fall back to defaults.
    fs.copyFileSync(config.settingsFile, config.settingsFile + '.invalid');
    throw new Error(`settings.json is invalid: ${parsed.error.message}`);
  }
  current = defaultSettings();
  saveSettings(current);
  return current;
}

function parseUrl(u: string): URL | undefined {
  try {
    return new URL(u);
  } catch {
    return undefined;
  }
}

export function getSettings(): Settings {
  return current ?? loadSettings();
}

/** Validate + persist. Throws ZodError on invalid input. */
export function saveSettings(input: unknown): Settings {
  const parsed = SettingsSchema.parse(input);
  const ids = new Set<string>();
  for (const c of parsed.cameras) {
    if (ids.has(c.id)) throw new Error(`duplicate camera id "${c.id}"`);
    ids.add(c.id);
    if (c.source === 'rtsp') {
      if (!/^rtsps?:\/\//.test(c.rtspUrl)) throw new Error(`camera "${c.id}": rtspUrl must start with rtsp://`);
      if (!parseUrl(c.rtspUrl)?.hostname) throw new Error(`camera "${c.id}": rtspUrl is not a valid URL`);
      if (c.rtspUsername && !/^[A-Za-z0-9._-]{1,64}$/.test(c.rtspUsername)) throw new Error(`camera "${c.id}": username: letters, digits, . _ or -`);
      if (c.rtspPassword && !c.rtspUsername) throw new Error(`camera "${c.id}": a password needs a username`);
    }
    if (c.source === 'usb' && !c.device) throw new Error(`camera "${c.id}": usb cameras need a device (e.g. /dev/video0)`);
    if (c.source === 'mac' && !c.device) c.device = '0';
  }
  if (parsed.network.rtsp.lanAccess) {
    if (!/^[A-Za-z0-9._-]{2,64}$/.test(parsed.network.rtsp.username)) throw new Error('network.rtsp.username: 2-64 letters, digits, . _ or -');
    if (parsed.network.rtsp.password.length < 8) throw new Error('network.rtsp.password: at least 8 characters');
  }
  if (parsed.baby.defaultCamera && !ids.has(parsed.baby.defaultCamera)) parsed.baby.defaultCamera = '';
  if (!parsed.baby.defaultCamera && parsed.cameras.length) parsed.baby.defaultCamera = parsed.cameras[0].id;

  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = config.settingsFile + '.tmp';
  // 0600: may hold RTSP credentials
  fs.writeFileSync(tmp, JSON.stringify(parsed, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, config.settingsFile);
  fs.chmodSync(config.settingsFile, 0o600);
  current = parsed;
  for (const l of listeners) l(parsed);
  return parsed;
}

export function onSettingsChange(fn: (s: Settings) => void): void {
  listeners.add(fn);
}

export function enabledCameras(s: Settings = getSettings()): Camera[] {
  return s.cameras.filter((c) => c.enabled);
}

export function findCamera(id: string, s: Settings = getSettings()): Camera | undefined {
  return s.cameras.find((c) => c.id === id);
}
