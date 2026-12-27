import { describe, expect, it } from 'vitest';
import { safeNext } from '../src/routes/auth-routes.js';

describe('post-login redirect target', () => {
  it('allows same-origin paths only', () => {
    expect(safeNext('/monitor?camera=x')).toBe('/monitor?camera=x');
    expect(safeNext('/')).toBe('/');
  });
  it('rejects external and malformed targets', () => {
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext('//evil.example')).toBe('/');
    expect(safeNext('/\\evil.example')).toBe('/');
    expect(safeNext('/\\\\evil.example')).toBe('/');
    expect(safeNext('/ok\r\nSet-Cookie: x')).toBe('/');
    expect(safeNext(undefined)).toBe('/');
    expect(safeNext(42)).toBe('/');
  });
});
