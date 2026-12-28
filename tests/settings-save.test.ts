import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lookout-settings-'));
process.env.DATA_DIR = dir;
// config reads DATA_DIR at import time, so import after setting it
const mod = await import('../src/settings.js');

const node = { id: 'nursery', name: 'Nursery', source: 'rtsp', rtspUrl: 'rtsp://192.168.1.21:8554/nursery' };

describe('saveSettings: remote node credentials', () => {
  beforeAll(() => fs.mkdirSync(dir, { recursive: true }));

  it('accepts a node with and without credentials', () => {
    expect(mod.saveSettings({ cameras: [node] }).cameras[0].rtspUsername).toBe('');
    const s = mod.saveSettings({ cameras: [{ ...node, rtspUsername: 'hub', rtspPassword: 'long-enough' }] });
    expect(s.cameras[0]).toMatchObject({ rtspUsername: 'hub', rtspPassword: 'long-enough' });
    expect(fs.statSync(path.join(dir, 'settings.json')).mode & 0o777).toBe(0o600);
  });

  it('rejects a password without a username, a bad username, and an unparsable URL', () => {
    expect(() => mod.saveSettings({ cameras: [{ ...node, rtspPassword: 'x' }] })).toThrow(/username/);
    expect(() => mod.saveSettings({ cameras: [{ ...node, rtspUsername: 'a b', rtspPassword: 'x' }] })).toThrow(/username/);
    expect(() => mod.saveSettings({ cameras: [{ ...node, rtspUrl: 'rtsp://' }] })).toThrow(/valid URL/);
  });
});
