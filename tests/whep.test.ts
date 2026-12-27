import { describe, expect, it } from 'vitest';
import { sessionSecretFromLocation } from '../src/routes/stream.js';

describe('WHEP location parsing', () => {
  it('handles relative, absolute-path and absolute-URL Location headers', () => {
    expect(sessionSecretFromLocation('abc123')).toBe('abc123');
    expect(sessionSecretFromLocation('/cam1/whep/abc-123')).toBe('abc-123');
    expect(sessionSecretFromLocation('http://127.0.0.1:8889/cam1/whep/x_y/')).toBe('x_y');
    expect(sessionSecretFromLocation('/cam1/whep/abc?x=1')).toBe('abc');
  });
  it('rejects garbage', () => {
    expect(sessionSecretFromLocation(null)).toBeUndefined();
    // traversal is harmless: only the final segment is ever used to build the upstream URL
    expect(sessionSecretFromLocation('/cam1/whep/../etc')).toBe('etc');
    expect(sessionSecretFromLocation('a b')).toBeUndefined();
  });
});
