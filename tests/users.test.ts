import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/users.js';

describe('password hashing', () => {
  it('round-trips and rejects wrong passwords', () => {
    const h = hashPassword('correct horse battery');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('correct horse battery', h)).toBe(true);
    expect(verifyPassword('wrong', h)).toBe(false);
    expect(verifyPassword('x', 'garbage')).toBe(false);
  });
});
