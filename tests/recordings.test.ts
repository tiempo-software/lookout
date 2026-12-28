import { describe, expect, it } from 'vitest';
import { parseRange, segmentCacheName } from '../src/recordings.js';

describe('recording segment delivery', () => {
  it('parses the Range forms browsers send', () => {
    expect(parseRange(undefined, 1000)).toBeUndefined();
    expect(parseRange('bytes=0-1', 1000)).toEqual({ start: 0, end: 1 }); // Safari's probe
    expect(parseRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 });
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=0-5000', 1000)).toEqual({ start: 0, end: 999 }); // clamped
    expect(parseRange('bytes=0-1,5-6', 1000)).toEqual({ start: 0, end: 1 }); // first range only
  });

  it('rejects unsatisfiable or malformed ranges', () => {
    expect(parseRange('bytes=1000-', 1000)).toBe('unsatisfiable');
    expect(parseRange('bytes=10-5', 1000)).toBe('unsatisfiable');
    expect(parseRange('bytes=-0', 1000)).toBe('unsatisfiable');
    expect(parseRange('items=0-1', 1000)).toBeUndefined();
    expect(parseRange('bytes=-', 1000)).toBeUndefined();
  });

  it('builds a filesystem-safe cache name', () => {
    const name = segmentCacheName('door', '2026-12-27T10:15:00.5+01:00', 899.4);
    expect(name).toBe('door_2026_12_27T10_15_00_5_01_00_900.mp4');
    expect(name).not.toMatch(/[/\\:]/);
  });
});
