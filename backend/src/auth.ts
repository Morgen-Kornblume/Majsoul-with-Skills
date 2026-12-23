import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import type { Database } from './db';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface AuthUser {
  id: number;
  username: string;
  nickname: string;
  role: 'user' | 'admin';
  isGuest: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

export interface BehaviorLogEntry {
  userId?: number | null;
  username?: string | null;
  action: string;
  detail?: unknown;
  ip?: string | null;
  userAgent?: string | null;
}

export interface BehaviorLogView {
  id: number;
  userId: number | null;
  username: string | null;
  action: string;
  detail: string | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface LogQuery {
  scopeAll: boolean;
  userId: number;
  filterUserId?: number;
  filterUsername?: string;
  action?: string;
  limit: number;
  offset: number;
}

export interface AuthServiceConfig {
  sessionDays: number;
  adminUsername: string;
  adminPassword: string;
  loginMaxFailures?: number;
  loginLockMs?: number;
}

interface UserRow extends RowDataPacket {
  id: number;
  username: string;
  nickname: string;
  password_hash: string;
  role: 'user' | 'admin';
  is_guest: number;
  created_at: Date;
  last_login_at: Date | null;
}

interface SessionUserRow extends UserRow {
  session_id: number;
  token_hash: string;
}

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
export const PASSWORD_MIN_LENGTH = 8;
const DUMMY_PASSWORD_HASH = hashSecret('majsoul-timing-equalizer');

interface LoginFailureState {
  count: number;
  resetAt: number;
  lockedUntil: number;
}

export function hashSecret(secret: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(secret, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifySecret(secret: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    const actual = scryptSync(secret, salt, expected.length);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function iso(date: Date | string | null | undefined): string | null {
  if (date == null) return null;
  const d = date instanceof Date ? date : new Date(date);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function sanitizeNickname(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
  return cleaned || fallback;
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: Number(row.id),
    username: row.username,
    nickname: row.nickname,
    role: row.role === 'admin' ? 'admin' : 'user',
    isGuest: Boolean(row.is_guest),
    createdAt: iso(row.created_at) ?? new Date().toISOString(),
    lastLoginAt: iso(row.last_login_at),
  };
}

export class AuthService {
  private db: Database;
  private config: AuthServiceConfig;
  private loginFailures = new Map<string, LoginFailureState>();

  constructor(db: Database, config: AuthServiceConfig) {
    this.db = db;
    this.config = config;
  }

  private get loginMaxFailures(): number {
    return Math.max(1, Math.floor(this.config.loginMaxFailures ?? 5));
  }

  private get loginLockMs(): number {
    return Math.max(1000, Math.floor(this.config.loginLockMs ?? 5 * 60_000));
  }

  private loginFailureKey(username: string, meta: RequestMeta): string {
    return `${meta.ip ?? 'unknown'}|${username.toLowerCase()}`;
  }

  private checkLoginLock(key: string, now: number): number {
    const state = this.loginFailures.get(key);
    if (!state) return 0;
    if (state.lockedUntil > now) return Math.ceil((state.lockedUntil - now) / 1000);
    if (state.resetAt <= now) this.loginFailures.delete(key);
    return 0;
  }

  private recordLoginFailure(key: string, now: number): void {
    if (this.loginFailures.size > 2000) {
      for (const [k, v] of this.loginFailures) {
        if (v.resetAt <= now && v.lockedUntil <= now) this.loginFailures.delete(k);
      }
    }
    const state = this.loginFailures.get(key);
    if (!state || state.resetAt <= now) {
      this.loginFailures.set(key, { count: 1, resetAt: now + this.loginLockMs, lockedUntil: 0 });
      return;
    }
    state.count += 1;
    state.resetAt = now + this.loginLockMs;
    if (state.count >= this.loginMaxFailures) state.lockedUntil = now + this.loginLockMs;
  }

  // ------------------------------------------------------------------
  // Password / token helpers
  // ------------------------------------------------------------------

  private async createSession(userId: number, meta: RequestMeta): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('hex');
    const now = new Date();
    const days = Math.min(365, Math.max(1, Math.floor(this.config.sessionDays || 30)));
    const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
    await this.db.execute(
      `INSERT INTO sessions (user_id, token_hash, created_at, last_seen_at, expires_at, ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        tokenHash(token),
        now,
        now,
        expiresAt,
        meta.ip?.slice(0, 64) ?? null,
        meta.userAgent?.slice(0, 255) ?? null,
      ],
    );
    return { token, expiresAt };
  }

  async verifyToken(token: string | null | undefined): Promise<AuthUser | null> {
    if (!token || token.length < 20) return null;
    const rows = await this.db.query<SessionUserRow[]>(
      `SELECT s.id AS session_id, s.token_hash, u.*
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
       LIMIT 1`,
      [tokenHash(token), new Date()],
    );
    const row = rows[0];
    if (!row) return null;
    const now = new Date();
    // Touch last_seen_at lazily (avoid a write on every socket reconnect/verify call).
    void this.db
      .execute('UPDATE sessions SET last_seen_at = ? WHERE id = ?', [now, row.session_id])
      .catch(() => undefined);
    return toAuthUser(row);
  }

  // ------------------------------------------------------------------
  // Auth endpoints
  // ------------------------------------------------------------------

  async register(raw: unknown, meta: RequestMeta): Promise<{ token: string; user: AuthUser }> {
    const body = (raw ?? {}) as Record<string, unknown>;
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!USERNAME_RE.test(username)) {
      throw new HttpError(400, '用户名需为 3–20 位字母、数字或下划线');
    }
    if (password.length < PASSWORD_MIN_LENGTH || password.length > 72) {
      throw new HttpError(400, `密码长度需为 ${PASSWORD_MIN_LENGTH}–72 位`);
    }
    const nickname = sanitizeNickname(body.nickname, username.slice(0, 12));
    const existing = await this.db.query<RowDataPacket[]>('SELECT id FROM users WHERE username = ? LIMIT 1', [username]);
    if (existing.length > 0) throw new HttpError(409, '用户名已被占用');

    const now = new Date();
    let userId: number;
    try {
      const res = await this.db.execute(
        `INSERT INTO users (username, nickname, password_hash, role, is_guest, created_at, last_login_at)
         VALUES (?, ?, ?, 'user', 0, ?, ?)`,
        [username, nickname, hashSecret(password), now, now],
      );
      userId = Number(res.insertId);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'ER_DUP_ENTRY') throw new HttpError(409, '用户名已被占用');
      throw err;
    }
    await this.logBehavior({ userId, username, action: 'register', detail: { nickname }, ...meta });
    const session = await this.createSession(userId, meta);
    await this.logBehavior({ userId, username, action: 'login_success', detail: { method: 'register' }, ...meta });
    const user = await this.getUser(userId);
    if (!user) throw new HttpError(500, '创建用户失败');
    return { token: session.token, user };
  }

  async login(raw: unknown, meta: RequestMeta): Promise<{ token: string; user: AuthUser }> {
    const body = (raw ?? {}) as Record<string, unknown>;
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) throw new HttpError(400, '请输入用户名和密码');
    const attemptKey = this.loginFailureKey(username, meta);
    const nowMs = Date.now();
    const lockedFor = this.checkLoginLock(attemptKey, nowMs);
    if (lockedFor > 0) {
      await this.logBehavior({
        username,
        action: 'login_locked',
        detail: { retryAfterSec: lockedFor },
        ...meta,
      });
      throw new HttpError(429, `登录失败次数过多，请 ${lockedFor} 秒后再试`);
    }
    const rows = await this.db.query<UserRow[]>('SELECT * FROM users WHERE username = ? LIMIT 1', [username]);
    const row = rows[0];
    const passwordOk = verifySecret(password, row ? row.password_hash : DUMMY_PASSWORD_HASH);
    if (!row || !passwordOk) {
      this.recordLoginFailure(attemptKey, Date.now());
      await this.logBehavior({
        userId: row ? Number(row.id) : null,
        username,
        action: 'login_failed',
        detail: { reason: row ? 'bad_password' : 'user_not_found' },
        ...meta,
      });
      throw new HttpError(401, '用户名或密码错误');
    }
    this.loginFailures.delete(attemptKey);
    const now = new Date();
    await this.db.execute('UPDATE users SET last_login_at = ? WHERE id = ?', [now, row.id]);
    const session = await this.createSession(Number(row.id), meta);
    await this.logBehavior({ userId: Number(row.id), username, action: 'login_success', detail: { method: 'password' }, ...meta });
    const user = await this.getUser(Number(row.id));
    if (!user) throw new HttpError(500, '登录失败');
    return { token: session.token, user };
  }

  async guest(raw: unknown, meta: RequestMeta): Promise<{ token: string; user: AuthUser }> {
    const body = (raw ?? {}) as Record<string, unknown>;
    const suffix = String(Math.floor(1000 + Math.random() * 9000));
    const username = `guest_${randomBytes(5).toString('hex')}`;
    const nickname = sanitizeNickname(body.nickname, `游客${suffix}`);
    const password = randomBytes(24).toString('hex');
    const now = new Date();
    const res = await this.db.execute(
      `INSERT INTO users (username, nickname, password_hash, role, is_guest, created_at, last_login_at)
       VALUES (?, ?, ?, 'user', 1, ?, ?)`,
      [username, nickname, hashSecret(password), now, now],
    );
    const userId = Number(res.insertId);
    const session = await this.createSession(userId, meta);
    await this.logBehavior({ userId, username, action: 'guest_login', detail: { nickname }, ...meta });
    const user = await this.getUser(userId);
    if (!user) throw new HttpError(500, '创建游客失败');
    return { token: session.token, user };
  }

  async logout(token: string | null | undefined, meta: RequestMeta): Promise<void> {
    if (!token) return;
    const rows = await this.db.query<(RowDataPacket & { id: number; user_id: number; username: string | null })[]>(
      `SELECT s.id, s.user_id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL LIMIT 1`,
      [tokenHash(token)],
    );
    const row = rows[0];
    if (!row) return;
    await this.db.execute('UPDATE sessions SET revoked_at = ? WHERE id = ?', [new Date(), row.id]);
    await this.logBehavior({ userId: Number(row.user_id), username: row.username, action: 'logout', ...meta });
  }

  async getUser(userId: number): Promise<AuthUser | null> {
    const rows = await this.db.query<UserRow[]>('SELECT * FROM users WHERE id = ? LIMIT 1', [userId]);
    return rows[0] ? toAuthUser(rows[0]) : null;
  }

  async seedAdmin(): Promise<void> {
    const username = this.config.adminUsername.trim();
    const password = this.config.adminPassword;
    if (!username) return;
    if (password && password.length < PASSWORD_MIN_LENGTH) {
      throw new Error(`ADMIN_PASSWORD 长度至少需要 ${PASSWORD_MIN_LENGTH} 位`);
    }
    const rows = await this.db.query<UserRow[]>('SELECT * FROM users WHERE username = ? LIMIT 1', [username]);
    if (rows.length === 0) {
      if (!password) {
        throw new Error('未配置 ADMIN_PASSWORD：首次启动必须通过环境变量设置管理员密码');
      }
      const now = new Date();
      const res = await this.db.execute(
        `INSERT INTO users (username, nickname, password_hash, role, is_guest, created_at)
         VALUES (?, ?, ?, 'admin', 0, ?)`,
        [username, sanitizeNickname('管理员', '管理员'), hashSecret(password), now],
      );
      await this.logBehavior({
        userId: Number(res.insertId),
        username,
        action: 'admin_seeded',
        detail: { source: 'env' },
      });
      return;
    }

    const row = rows[0];
    const updates: string[] = [];
    const params: unknown[] = [];
    let roleChanged = false;
    let passwordChanged = false;
    if (row.role !== 'admin') {
      if (!password) {
        throw new Error(`用户 ${username} 不是管理员且未配置 ADMIN_PASSWORD，拒绝自动提升权限`);
      }
      updates.push("role = 'admin'");
      roleChanged = true;
    }
    if (password && !verifySecret(password, row.password_hash)) {
      updates.push('password_hash = ?');
      params.push(hashSecret(password));
      passwordChanged = true;
    }
    if (updates.length > 0) {
      params.push(row.id);
      await this.db.execute(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);
      await this.logBehavior({
        userId: Number(row.id),
        username,
        action: 'admin_account_synced',
        detail: { roleChanged, passwordChanged },
      });
    }
  }

  // ------------------------------------------------------------------
  // Behavior logs
  // ------------------------------------------------------------------

  async logBehavior(entry: BehaviorLogEntry): Promise<void> {
    try {
      const detail =
        entry.detail === undefined || entry.detail === null
          ? null
          : typeof entry.detail === 'string'
            ? entry.detail
            : JSON.stringify(entry.detail);
      await this.db.execute(
        `INSERT INTO behavior_logs (user_id, username, action, detail, ip, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          entry.userId ?? null,
          entry.username ?? null,
          entry.action.slice(0, 64),
          detail,
          entry.ip?.slice(0, 64) ?? null,
          entry.userAgent?.slice(0, 255) ?? null,
          new Date(),
        ],
      );
    } catch (err) {
      // Behavior logging must never break gameplay.
      // eslint-disable-next-line no-console
      console.error('[behavior-log] failed:', err);
    }
  }

  async listLogs(query: LogQuery): Promise<{ logs: BehaviorLogView[]; total: number; scope: 'all' | 'self' }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (!query.scopeAll) {
      where.push('user_id = ?');
      params.push(query.userId);
    } else {
      if (query.filterUserId != null) {
        where.push('user_id = ?');
        params.push(query.filterUserId);
      }
      if (query.filterUsername) {
        where.push('username LIKE ?');
        params.push(`%${query.filterUsername}%`);
      }
    }
    if (query.action) {
      where.push('action LIKE ?');
      params.push(`${query.action}%`);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRows = await this.db.query<(RowDataPacket & { total: number })[]>(
      `SELECT COUNT(*) AS total FROM behavior_logs ${whereSql}`,
      params,
    );
    const total = Number(countRows[0]?.total ?? 0);
    const limit = Math.max(1, Math.min(200, query.limit));
    const offset = Math.max(0, query.offset);
    const rows = await this.db.query<
      (RowDataPacket & {
        id: number;
        user_id: number | null;
        username: string | null;
        action: string;
        detail: string | null;
        ip: string | null;
        user_agent: string | null;
        created_at: Date;
      })[]
    >(
      `SELECT id, user_id, username, action, detail, ip, user_agent, created_at
       FROM behavior_logs ${whereSql}
       ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );
    return {
      total,
      scope: query.scopeAll ? 'all' : 'self',
      logs: rows.map((r) => ({
        id: Number(r.id),
        userId: r.user_id == null ? null : Number(r.user_id),
        username: r.username,
        action: r.action,
        detail: r.detail,
        ip: r.ip,
        userAgent: r.user_agent,
        createdAt: iso(r.created_at) ?? new Date().toISOString(),
      })),
    };
  }
}
