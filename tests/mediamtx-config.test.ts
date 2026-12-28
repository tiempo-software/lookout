import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { generateMediamtxConfig, pathConfig, streamCommand, type GenerateOptions } from '../src/mediamtx/config.js';
import { SettingsSchema, type Camera } from '../src/settings.js';

const opts: GenerateOptions = { recordingsDir: '/data/rec', logFile: '/data/logs/mediamtx.log', streamScript: '/repo/deploy/stream-camera.sh', rtspPort: 8554 };

const usb: Camera = { id: 'door', name: 'Door', enabled: true, source: 'usb', device: '/dev/video0', audioDevice: 'hw:1,0', inputFormat: 'mjpeg', width: 1280, height: 720, fps: 25, bitrateKbps: 2000, rtspUrl: '', rtspUsername: '', rtspPassword: '', hflip: false, vflip: true };

describe('mediamtx config generation', () => {
  it('uses native rpiCamera for a ribbon camera without audio', () => {
    const p = pathConfig({ ...usb, source: 'pi', audioDevice: '' }, opts);
    expect(p.source).toBe('rpiCamera');
    expect(p.rpiCameraBitrate).toBe(2_000_000);
    expect(p.rpiCameraVFlip).toBe(true);
  });

  it('uses rpicam-vid pipeline for a ribbon camera with a microphone', () => {
    const p = pathConfig({ ...usb, source: 'pi', audioDevice: 'plughw:1,0' }, opts);
    expect(p.source).toBe('publisher');
    expect(String(p.runOnInit)).toContain('--type pi');
    expect(String(p.runOnInit)).toContain("--audio 'plughw:1,0'");
    expect(p.runOnInitRestart).toBe(true);
  });

  it('builds a shell-safe stream command for usb cameras', () => {
    const cmd = streamCommand({ ...usb, device: "/dev/v4l/by-id/it's" }, opts);
    expect(cmd).toContain("'/repo/deploy/stream-camera.sh' --type usb --path $MTX_PATH");
    expect(cmd).toContain(`--device '/dev/v4l/by-id/it'\\''s'`);
    expect(cmd).toContain('--input-format mjpeg');
    expect(cmd).toContain('--vflip');
    expect(cmd).not.toContain('--hflip');
  });

  it('pulls remote nodes over RTSP/TCP', () => {
    const p = pathConfig({ ...usb, source: 'rtsp', rtspUrl: 'rtsp://zero1.local:8554/cam' }, opts);
    expect(p).toMatchObject({ source: 'rtsp://zero1.local:8554/cam', rtspTransport: 'tcp', sourceOnDemand: false });
  });

  it('puts the node credentials into the pull URL, percent-encoded', () => {
    const p = pathConfig({ ...usb, source: 'rtsp', rtspUrl: 'rtsp://192.168.1.21:8554/cam', rtspUsername: 'hub', rtspPassword: 'p@ss:w/rd' }, opts);
    expect(p.source).toBe('rtsp://hub:p%40ss%3Aw%2Frd@192.168.1.21:8554/cam');
  });

  it('binds WebRTC/API to localhost, RTSP to the LAN, and records only in security mode', () => {
    const base = SettingsSchema.parse({ cameras: [usb, { ...usb, id: 'off', enabled: false }], security: { record: true, retentionDays: 3, segmentMinutes: 10 } });
    const baby = generateMediamtxConfig(base, opts) as any;
    expect(baby.webrtcAddress).toBe('127.0.0.1:8889');
    expect(baby.apiAddress).toBe('127.0.0.1:9997');
    expect(baby.rtspAddress).toBe(':8554');
    expect(baby.hls).toBe(false);
    expect(Object.keys(baby.paths)).toEqual(['door']);
    expect(baby.pathDefaults.record).toBe(false);

    const sec = generateMediamtxConfig({ ...base, mode: 'security' }, opts) as any;
    expect(sec.pathDefaults.record).toBe(true);
    expect(sec.pathDefaults.recordDeleteAfter).toBe('72h');
    expect(sec.pathDefaults.recordSegmentDuration).toBe('10m');
    expect(sec.pathDefaults.recordPath).toContain('/data/rec/%path/');
    // must serialize to valid YAML
    expect(() => YAML.parse(YAML.stringify(sec))).not.toThrow();
  });

  it('logs to a file only when one is given (journald keeps it on the Pi)', () => {
    const withFile = generateMediamtxConfig(SettingsSchema.parse({ cameras: [usb] }), opts) as any;
    expect(withFile.logDestinations).toEqual(['stdout', 'file']);
    expect(withFile.logFile).toBe('/data/logs/mediamtx.log');
    const journal = generateMediamtxConfig(SettingsSchema.parse({ cameras: [usb] }), { ...opts, logFile: undefined }) as any;
    expect(journal.logDestinations).toEqual(['stdout']);
    expect(journal).not.toHaveProperty('logFile');
  });

  it('exposes RTSP to the LAN only when enabled, and then only with credentials', () => {
    const off = generateMediamtxConfig(SettingsSchema.parse({ cameras: [usb] }), opts) as any;
    expect(off.authInternalUsers).toHaveLength(1);
    expect(off.authInternalUsers[0].ips).toEqual(['127.0.0.1', '::1']);

    const on = generateMediamtxConfig(
      SettingsSchema.parse({ cameras: [usb], network: { rtsp: { lanAccess: true, username: 'ha', password: 'longenough' } } }),
      opts,
    ) as any;
    expect(on.authInternalUsers).toHaveLength(2);
    expect(on.authInternalUsers[1]).toMatchObject({ user: 'ha', pass: 'longenough', ips: [], permissions: [{ action: 'read' }] });

    // enabled but no credentials: generator must not open it up
    const half = generateMediamtxConfig(SettingsSchema.parse({ cameras: [usb], network: { rtsp: { lanAccess: true } } }), opts) as any;
    expect(half.authInternalUsers).toHaveLength(1);
  });
});
