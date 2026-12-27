import fs from 'node:fs';
import crypto from 'node:crypto';
import { config } from './config.js';

export type Role = 'admin' | 'viewer';

export interface User {
  username: string;
  passwordHash: string; // scrypt$N$r$p$salt$hash (base64)
  role: Role;
  createdAt: string;
}

const SCRYPT = { N: 1 << 15, r: 8, p: 1, keylen: 32 };

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: 64 * 1024 * 1024,
  });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024,
  });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function readUsers(): User[] {
  if (!fs.existsSync(config.usersFile)) return [];
  return JSON.parse(fs.readFileSync(config.usersFile, 'utf8')) as User[];
}

function writeUsers(users: User[]): void {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = config.usersFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(users, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, config.usersFile);
}

export function listUsers(): Omit<User, 'passwordHash'>[] {
  return readUsers().map(({ passwordHash: _ph, ...u }) => u);
}

export function hasUsers(): boolean {
  return readUsers().length > 0;
}

export function validUsername(name: string): boolean {
  return /^[a-zA-Z0-9._-]{2,32}$/.test(name);
}

export function createUser(username: string, password: string, role: Role): User {
  if (!validUsername(username)) throw new Error('Username: 2-32 letters, digits, . _ or -');
  if (password.length < 8) throw new Error('Password must be at least 8 characters');
  const users = readUsers();
  if (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    throw new Error('That username already exists');
  }
  const user: User = { username, passwordHash: hashPassword(password), role, createdAt: new Date().toISOString() };
  users.push(user);
  writeUsers(users);
  return user;
}

export function authenticate(username: string, password: string): User | undefined {
  const user = readUsers().find((u) => u.username.toLowerCase() === username.toLowerCase());
  // Always run the hash to keep timing roughly constant.
  const ok = verifyPassword(password, user?.passwordHash ?? hashPassword('x'));
  return ok && user ? user : undefined;
}

export function getUser(username: string): User | undefined {
  return readUsers().find((u) => u.username === username);
}

export function setPassword(username: string, password: string): void {
  if (password.length < 8) throw new Error('Password must be at least 8 characters');
  const users = readUsers();
  const u = users.find((x) => x.username === username);
  if (!u) throw new Error('No such user');
  u.passwordHash = hashPassword(password);
  writeUsers(users);
}

export function setRole(username: string, role: Role): void {
  const users = readUsers();
  const u = users.find((x) => x.username === username);
  if (!u) throw new Error('No such user');
  u.role = role;
  if (!users.some((x) => x.role === 'admin')) throw new Error('At least one admin is required');
  writeUsers(users);
}

export function deleteUser(username: string): void {
  const users = readUsers();
  const remaining = users.filter((x) => x.username !== username);
  if (remaining.length === users.length) throw new Error('No such user');
  if (!remaining.some((x) => x.role === 'admin')) throw new Error('Cannot delete the last admin');
  writeUsers(remaining);
}
