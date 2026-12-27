import { describe, expect, it } from 'vitest';
import { CameraSchema, SettingsSchema } from '../src/settings.js';

describe('settings schema', () => {
  it('fills defaults', () => {
    const s = SettingsSchema.parse({});
    expect(s.mode).toBe('baby');
    expect(s.baby.noiseThreshold).toBe(35);
    expect(s.security.retentionDays).toBe(7);
    expect(s.cameras).toEqual([]);
  });

  it('fills nested defaults (zod 4 prefault)', () => {
    const s = SettingsSchema.parse({ baby: { nightMode: true } });
    expect(s.baby.noiseThreshold).toBe(35);
    expect(s.baby.irLight.gpioPin).toBe(17);
    expect(s.network.rtsp.lanAccess).toBe(false);
  });

  it('rejects bad camera ids', () => {
    expect(() => CameraSchema.parse({ id: 'Bad Id', name: 'x', source: 'usb' })).toThrow();
    expect(() => CameraSchema.parse({ id: 'nursery-1', name: 'x', source: 'usb' })).not.toThrow();
  });

  it('bounds numeric values', () => {
    expect(() => CameraSchema.parse({ id: 'a', name: 'x', source: 'usb', fps: 90 })).toThrow();
    expect(() => SettingsSchema.parse({ baby: { noiseThreshold: 0 } })).toThrow();
  });
});
