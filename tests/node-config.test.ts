import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { describe, expect, it } from 'vitest';

const script = path.resolve(__dirname, '../deploy/gen-node-config.sh');

function generate(env: Record<string, string>): any {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lookout-node-'));
  const out = path.join(dir, 'mediamtx.yml');
  execFileSync('bash', [script], {
    env: { ...process.env, ENV_FILE: '/nonexistent', OUT: out, LOG_FILE: path.join(dir, 'mediamtx.log'), ...env },
    encoding: 'utf8',
  });
  // MediaMTX reads YAML 1.1, where yes/no are booleans; the yaml package defaults to 1.2.
  const doc = YAML.parse(fs.readFileSync(out, 'utf8'), { version: '1.1' });
  fs.rmSync(dir, { recursive: true, force: true });
  return doc;
}

describe('deploy/gen-node-config.sh', () => {
  it('lets anyone on the LAN read when no credentials are set, and says so', () => {
    const c = generate({ CAMERA_TYPE: 'usb', CAMERA_NAME: 'cam' });
    const lan = c.authInternalUsers.find((u: any) => Array.isArray(u.ips) && u.ips.length === 0);
    expect(lan).toMatchObject({ user: 'any', permissions: [{ action: 'read' }] });
  });

  it('requires RTSP_USER/RTSP_PASS from LAN readers when set, quoting the password for YAML', () => {
    const c = generate({ CAMERA_TYPE: 'usb', CAMERA_NAME: 'cam', RTSP_USER: 'hub', RTSP_PASS: "it's: #tricky" });
    const lan = c.authInternalUsers.find((u: any) => Array.isArray(u.ips) && u.ips.length === 0);
    expect(lan).toMatchObject({ user: 'hub', pass: "it's: #tricky", permissions: [{ action: 'read' }] });
    // localhost publishing (the capture script) still needs no password
    const local = c.authInternalUsers.find((u: any) => u.ips?.includes('127.0.0.1'));
    expect(local).toMatchObject({ user: 'any', permissions: [{ action: 'publish' }, { action: 'read' }] });
    expect(c.authInternalUsers.some((u: any) => u.user === 'any' && Array.isArray(u.ips) && u.ips.length === 0)).toBe(false);
  });

  it('rejects a password without a username', () => {
    expect(() => generate({ CAMERA_NAME: 'cam', RTSP_PASS: 'secret12' })).toThrow();
  });

  it('generates an RTSP-only node by default', () => {
    const c = generate({ CAMERA_TYPE: 'usb', CAMERA_NAME: 'porch', DEVICE: '/dev/video2', AUDIO: 'plughw:1,0' });
    expect(c.rtsp).toBe(true);
    expect(c.rtspAddress).toBe(':8554');
    expect(c.webrtc).toBe(false);
    expect(c.hls).toBe(false);
    expect(c.api).toBe(false);
    expect(c.paths.porch.source).toBe('publisher');
    expect(c.paths.porch.runOnInit).toContain("--type usb --path $MTX_PATH");
    expect(c.paths.porch.runOnInit).toContain("--device '/dev/video2'");
    expect(c.paths.porch.runOnInit).toContain("--audio 'plughw:1,0'");
    expect(c.paths.porch.runOnInitRestart).toBe(true);
  });

  it('uses the native rpiCamera source for a ribbon camera without a microphone', () => {
    const c = generate({ CAMERA_TYPE: 'pi', CAMERA_NAME: 'cam', WIDTH: '1920', HEIGHT: '1080', FPS: '30', BITRATE: '3000', VFLIP: '1' });
    expect(c.paths.cam).toMatchObject({ source: 'rpiCamera', rpiCameraWidth: 1920, rpiCameraHeight: 1080, rpiCameraFPS: 30, rpiCameraBitrate: 3_000_000, rpiCameraVFlip: true, rpiCameraHFlip: false });
  });

  it('WEB=1 turns on the built-in WebRTC and HLS players for standalone use', () => {
    const c = generate({ CAMERA_TYPE: 'usb', CAMERA_NAME: 'nursery', WEB: '1' });
    expect(c.webrtc).toBe(true);
    expect(c.webrtcAddress).toBe(':8889');
    expect(c.webrtcLocalUDPAddress).toBe(':8189');
    expect(c.webrtcIPsFromInterfaces).toBe(true);
    expect(c.hls).toBe(true);
    expect(c.hlsAddress).toBe(':8888');
    // LAN readers are allowed, publishing stays local-only
    const lan = c.authInternalUsers.find((u: any) => Array.isArray(u.ips) && u.ips.length === 0);
    expect(lan.permissions).toEqual([{ action: 'read' }]);
    expect(c.rtsp).toBe(true);
  });
});
