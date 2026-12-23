import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RowDataPacket } from 'mysql2/promise';
import { buildServer, type BuiltServer } from '../src/server';
import { AuthService } from '../src/auth';
import type { Database } from '../src/db';
import { createTestDatabase, dropTestDatabase } from './testDb';

const TEST_DB = 'majsoul_test_security';
const ADMIN_PASSWORD = 'StrongAdminPass_123';
let server: BuiltServer;
let db: Database;
let url: string;

async function api(
  base: string,
  path: string,
  method = 'GET',
  body?: unknown,
  token?: string,
  extraHeaders: Record<string, string> = {},
) {
  const headers: Record<string, string> = { ...extraHeaders };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    // ignore non-JSON bodies
  }
  return { status: res.status, body: json as Record<string, any>, headers: res.headers };
}

beforeAll(async () => {
  db = await createTestDatabase(TEST_DB);
  server = await buildServer(
    {
      botDelayMs: 5,
      resultDelayMs: 20,
      callTimeoutMs: 4000,
      turnTimeoutMs: 4000,
      sweepIntervalMs: 0,
      adminUsername: 'admin',
      adminPassword: ADMIN_PASSWORD,
      authRateLimitMax: 100,
      authRateLimitWindowMs: 60_000,
      loginMaxFailures: 2,
      loginLockMs: 1000,
      corsOrigin: '',
    },
    { db },
  );
  await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.httpServer.address();
  if (!addr || typeof addr === 'string') throw new Error('no address');
  url = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await server.close();
  await db.close();
  await dropTestDatabase(TEST_DB);
});

describe('security hardening', () => {
  it('sends hardening headers, hides x-powered-by, and emits no wildcard CORS by default', async () => {
    const res = await api(url, '/api/health', 'GET', undefined, undefined, { Origin: 'http://evil.example' });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('permissions-policy')).toContain('camera=()');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('requires a real admin password, rejects weak/missing setup, and rotates an existing admin password', async () => {
    const defaultLogin = await api(url, '/api/auth/login', 'POST', { username: 'admin', password: 'admin12345' });
    expect(defaultLogin.status).toBe(401);

    const login = await api(url, '/api/auth/login', 'POST', { username: 'admin', password: ADMIN_PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('admin');

    const missing = new AuthService(db, { sessionDays: 30, adminUsername: 'missing_admin', adminPassword: '' });
    await expect(missing.seedAdmin()).rejects.toThrow(/ADMIN_PASSWORD/);
    const weak = new AuthService(db, { sessionDays: 30, adminUsername: 'weak_admin', adminPassword: 'short' });
    await expect(weak.seedAdmin()).rejects.toThrow(/至少需要 8 位/);

    const rotatedPassword = 'NewStrongAdmin_456';
    const rotate = new AuthService(db, {
      sessionDays: 30,
      adminUsername: 'admin',
      adminPassword: rotatedPassword,
    });
    await rotate.seedAdmin();
    expect((await api(url, '/api/auth/login', 'POST', { username: 'admin', password: ADMIN_PASSWORD })).status).toBe(401);
    expect((await api(url, '/api/auth/login', 'POST', { username: 'admin', password: rotatedPassword })).status).toBe(200);
  });

  it('enforces an 8-character minimum password on registration', async () => {
    const tooShort = await api(url, '/api/auth/register', 'POST', { username: 'short_pw', password: '1234567' });
    expect(tooShort.status).toBe(400);
    expect(tooShort.body.error).toContain('8');
    const ok = await api(url, '/api/auth/register', 'POST', { username: 'long_pw', password: '12345678' });
    expect(ok.status).toBe(201);
  });

  it('temporarily locks an IP + account after repeated login failures', async () => {
    const reg = await api(url, '/api/auth/register', 'POST', { username: 'lock_user', password: 'secret123' });
    expect(reg.status).toBe(201);

    expect((await api(url, '/api/auth/login', 'POST', { username: 'lock_user', password: 'wrong-pass' })).status).toBe(401);
    expect((await api(url, '/api/auth/login', 'POST', { username: 'lock_user', password: 'wrong-pass' })).status).toBe(401);
    const locked = await api(url, '/api/auth/login', 'POST', { username: 'lock_user', password: 'secret123' });
    expect(locked.status).toBe(429);
    expect(locked.body.error).toContain('登录失败次数过多');

    const logs = await db.query<(RowDataPacket & { action: string })[]>(
      "SELECT action FROM behavior_logs WHERE username = 'lock_user' ORDER BY id ASC",
    );
    expect(logs.some((l) => l.action === 'login_locked')).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 1150));
    const unlocked = await api(url, '/api/auth/login', 'POST', { username: 'lock_user', password: 'secret123' });
    expect(unlocked.status).toBe(200);
  });

  it('rate limits repeated auth requests per IP and honors an explicit CORS allowlist', async () => {
    const other = await buildServer(
      {
        botDelayMs: 5,
        resultDelayMs: 20,
        callTimeoutMs: 4000,
        turnTimeoutMs: 4000,
        sweepIntervalMs: 0,
        adminUsername: '',
        adminPassword: '',
        authRateLimitMax: 2,
        authRateLimitWindowMs: 1000,
        loginMaxFailures: 100,
        loginLockMs: 1000,
        corsOrigin: 'http://allowed.example',
      },
      { db },
    );
    await new Promise<void>((resolve) => other.httpServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = other.httpServer.address();
    if (!addr || typeof addr === 'string') throw new Error('no address');
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const allowed = await api(base, '/api/health', 'GET', undefined, undefined, { Origin: 'http://allowed.example' });
      expect(allowed.status).toBe(200);
      expect(allowed.headers.get('access-control-allow-origin')).toBe('http://allowed.example');
      const denied = await api(base, '/api/health', 'GET', undefined, undefined, { Origin: 'http://evil.example' });
      expect(denied.status).toBe(200);
      expect(denied.headers.get('access-control-allow-origin')).toBeNull();

      const first = await api(base, '/api/auth/login', 'POST', { username: 'rl_a', password: 'wrong-pass' });
      expect(first.status).toBe(401);
      const second = await api(base, '/api/auth/login', 'POST', { username: 'rl_b', password: 'wrong-pass' });
      expect(second.status).toBe(401);
      const third = await api(base, '/api/auth/login', 'POST', { username: 'rl_c', password: 'wrong-pass' });
      expect(third.status).toBe(429);
      expect(third.body.error).toContain('频繁');
      expect(Number(third.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

      await new Promise((resolve) => setTimeout(resolve, 1100));
      const afterWindow = await api(base, '/api/auth/login', 'POST', { username: 'rl_d', password: 'wrong-pass' });
      expect(afterWindow.status).toBe(401);
    } finally {
      await other.close();
    }
  });
});
