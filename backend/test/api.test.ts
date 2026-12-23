import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as clientIo, type Socket as ClientSocket } from 'socket.io-client';
import { buildServer, type BuiltServer } from '../src/server';
import type { Database } from '../src/db';
import type { GamePush } from '../src/rooms';
import type { FinalResultView } from '../src/game';
import type { ReplayEvent } from '../src/history';
import { createTestDatabase, dropTestDatabase } from './testDb';

const TEST_DB = 'majsoul_test_api';
let server: BuiltServer;
let db: Database;
let url: string;

async function api(path: string, method = 'GET', body?: unknown, token?: string) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    // ignore
  }
  return { status: res.status, body: json as Record<string, any> };
}

beforeAll(async () => {
  db = await createTestDatabase(TEST_DB);
  server = await buildServer(
    {
      botDelayMs: 5,
      resultDelayMs: 50,
      callTimeoutMs: 4000,
      turnTimeoutMs: 4000,
      sweepIntervalMs: 0,
      adminUsername: 'admin',
      adminPassword: 'admin12345',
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

async function waitUntil<T>(fn: () => Promise<T | null | undefined>, timeoutMs = 3000, stepMs = 30): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('waitUntil timed out');
}

describe('auth & behavior logs API', () => {
  it('supports register, login, me, logout, guest, and logs failed/successful auth actions', async () => {
    const reg = await api('/api/auth/register', 'POST', {
      username: 'alice_1',
      password: 'secret123',
      nickname: '爱丽丝',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.ok).toBe(true);
    const alice = reg.body as { token: string; user: any };
    expect(alice.user.username).toBe('alice_1');
    expect(alice.user.nickname).toBe('爱丽丝');
    expect(alice.user.role).toBe('user');
    expect(alice.user.isGuest).toBe(false);

    // Validation and duplicate username.
    expect((await api('/api/auth/register', 'POST', { username: 'alice_1', password: 'secret123' })).status).toBe(409);
    expect((await api('/api/auth/register', 'POST', { username: 'ab', password: 'secret123' })).status).toBe(400);
    expect((await api('/api/auth/register', 'POST', { username: 'valid_name', password: '123' })).status).toBe(400);

    // Wrong password -> 401 and a login_failed log.
    const fail = await api('/api/auth/login', 'POST', { username: 'alice_1', password: 'wrong-pass' });
    expect(fail.status).toBe(401);
    expect(fail.body.error).toContain('用户名或密码错误');
    const failUnknown = await api('/api/auth/login', 'POST', { username: 'nobody_here', password: 'whatever' });
    expect(failUnknown.status).toBe(401);

    // Correct login + /me.
    const login = await api('/api/auth/login', 'POST', { username: 'alice_1', password: 'secret123' });
    expect(login.status).toBe(200);
    const token2 = login.body.token as string;
    const me = await api('/api/auth/me', 'GET', undefined, token2);
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe('alice_1');
    expect(me.body.stats.matches).toBe(0);
    expect((await api('/api/auth/me')).status).toBe(401);

    // Logout revokes only that session.
    const out = await api('/api/auth/logout', 'POST', {}, token2);
    expect(out.status).toBe(200);
    expect((await api('/api/auth/me', 'GET', undefined, token2)).status).toBe(401);
    expect((await api('/api/auth/me', 'GET', undefined, alice.token)).status).toBe(200);

    // Guest login creates a guest user with a working session.
    const guest = await api('/api/auth/guest', 'POST', { nickname: '临时玩家' });
    expect(guest.status).toBe(201);
    expect(guest.body.user.isGuest).toBe(true);
    expect(guest.body.user.nickname).toBe('临时玩家');
    expect((await api('/api/auth/me', 'GET', undefined, guest.body.token)).status).toBe(200);

    // Self logs: non-admin only ever sees own behavior logs.
    const selfLogs = await waitUntil(async () => {
      const r = await api('/api/logs?limit=100&scope=all', 'GET', undefined, alice.token);
      if (r.status !== 200) return null;
      const actions = (r.body.logs as any[]).map((l) => l.action);
      return actions.includes('logout') && actions.includes('login_failed') ? (r.body as any) : null;
    });
    expect(selfLogs.scope).toBe('self');
    const actions = (selfLogs.logs as any[]).map((l) => l.action);
    expect(actions).toEqual(expect.arrayContaining(['register', 'login_failed', 'login_success', 'logout']));
    for (const log of selfLogs.logs as any[]) expect(log.username).toBe('alice_1');
    const failed = (selfLogs.logs as any[]).find((l) => l.action === 'login_failed');
    expect(JSON.parse(failed.detail).reason).toBe('bad_password');
    expect(actions.filter((a) => a === 'login_success').length).toBeGreaterThanOrEqual(2);

    // Guest logs are separate.
    const guestLogs = await api('/api/logs', 'GET', undefined, guest.body.token);
    expect((guestLogs.body.logs as any[]).some((l) => l.action === 'guest_login')).toBe(true);
    expect((guestLogs.body.logs as any[]).every((l) => l.username === guest.body.user.username)).toBe(true);
  });

  it('lets the admin query and filter all behavior logs, while normal users cannot', async () => {
    const adminLogin = await api('/api/auth/login', 'POST', { username: 'admin', password: 'admin12345' });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('admin');
    const adminToken = adminLogin.body.token as string;

    const all = await api('/api/logs?scope=all&limit=200', 'GET', undefined, adminToken);
    expect(all.status).toBe(200);
    expect(all.body.scope).toBe('all');
    const logs = all.body.logs as any[];
    expect(logs.length).toBeGreaterThanOrEqual(5);
    const usernames = new Set(logs.map((l) => l.username));
    expect(usernames.has('admin')).toBe(true);
    expect(usernames.has('alice_1')).toBe(true);
    expect([...usernames].some((u) => String(u).startsWith('guest_'))).toBe(true);

    const failedOnly = await api('/api/logs?scope=all&action=login_failed&limit=50', 'GET', undefined, adminToken);
    expect((failedOnly.body.logs as any[]).length).toBeGreaterThanOrEqual(2);
    for (const log of failedOnly.body.logs as any[]) expect(log.action).toBe('login_failed');

    const byUser = await api('/api/logs?scope=all&username=alice_1&limit=50', 'GET', undefined, adminToken);
    expect((byUser.body.logs as any[]).length).toBeGreaterThanOrEqual(4);
    for (const log of byUser.body.logs as any[]) expect(log.username).toBe('alice_1');

    const adminSelf = await api('/api/logs?scope=self', 'GET', undefined, adminToken);
    expect(adminSelf.body.scope).toBe('self');
    for (const log of adminSelf.body.logs as any[]) expect(log.username).toBe('admin');

    // Unauthenticated requests are rejected.
    expect((await api('/api/logs')).status).toBe(401);
    expect((await api('/api/matches')).status).toBe(401);
  });
});

describe('match history API', () => {
  it('lists and returns match records with participant/admin access control and stats', async () => {
    const bobReg = await api('/api/auth/register', 'POST', { username: 'bob_user', password: 'secret123', nickname: 'Bob' });
    const carolReg = await api('/api/auth/register', 'POST', { username: 'carol_user', password: 'secret123', nickname: 'Carol' });
    const aliceLogin = await api('/api/auth/login', 'POST', { username: 'alice_1', password: 'secret123' });
    const adminLogin = await api('/api/auth/login', 'POST', { username: 'admin', password: 'admin12345' });
    const bob = bobReg.body.user;
    const carol = carolReg.body.user;
    const bobToken = bobReg.body.token as string;
    const carolToken = carolReg.body.token as string;
    const aliceToken = aliceLogin.body.token as string;
    const adminToken = adminLogin.body.token as string;

    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - 12 * 60 * 1000);
    const finalResult: FinalResultView = {
      reasonCode: 'agari-yame',
      reason: '和了止：一位庄家结束对局',
      finalRoundLabel: '东4局',
      sticksAwardedTo: null,
      standings: [
        { rank: 1, seat: 0, name: 'Bob', isBot: false, points: 43200, uma: 15, finalScore: 28.2 },
        { rank: 2, seat: 1, name: '电脑·小咲', isBot: true, points: 23200, uma: 5, finalScore: -1.8 },
        { rank: 3, seat: 2, name: 'Carol', isBot: false, points: 21600, uma: -5, finalScore: -13.4 },
        { rank: 4, seat: 3, name: '电脑·小和', isBot: true, points: 12000, uma: -15, finalScore: -33 },
      ],
    };
    const events: ReplayEvent[] = [
      { seq: 1, roundWind: null, handNumber: null, honba: null, type: 'matchStart', seat: null, summary: '对局开始 · 四人东风战', payload: { rules: { playerCount: 4, length: 'east' } }, createdAt: startedAt.toISOString() },
      { seq: 2, roundWind: 0, handNumber: 1, honba: 0, type: 'handStart', seat: null, summary: '东1局 开始', payload: { dealer: 0 }, createdAt: startedAt.toISOString() },
      { seq: 3, roundWind: 0, handNumber: 1, honba: 0, type: 'discard', seat: 0, summary: '东家 打出 9万（摸切）', payload: { action: { type: 'discard', tile: '9m' } }, createdAt: startedAt.toISOString() },
      { seq: 4, roundWind: 0, handNumber: 1, honba: 0, type: 'roundEnd', seat: null, summary: '东家 自摸', payload: { reason: 'tsumo', winners: [], delta: [8000, -2000, -3000, -3000], revealed: [] }, createdAt: startedAt.toISOString() },
      { seq: 5, roundWind: 0, handNumber: 4, honba: 0, type: 'matchEnd', seat: null, summary: '对局结束：和了止', payload: { finalResult }, createdAt: endedAt.toISOString() },
    ];
    const matchId = await server.history.saveMatch({
      roomCode: 'HIST01',
      rules: { playerCount: 4, length: 'east' },
      startedAt,
      endedAt,
      finalResult,
      roundsPlayed: 4,
      events,
      owners: [
        { seat: 0, userId: bob.id, username: bob.username, name: 'Bob', isBot: false },
        { seat: 1, userId: null, name: '电脑·小咲', isBot: true },
        { seat: 2, userId: carol.id, username: carol.username, name: 'Carol', isBot: false },
        { seat: 3, userId: null, name: '电脑·小和', isBot: true },
      ],
    });
    expect(matchId).toBeGreaterThan(0);

    // Bob sees his match and detail.
    const bobList = await api('/api/matches?scope=me', 'GET', undefined, bobToken);
    expect(bobList.status).toBe(200);
    expect(bobList.body.scope).toBe('self');
    expect(bobList.body.total).toBe(1);
    const summary = bobList.body.matches[0];
    expect(summary.roomCode).toBe('HIST01');
    expect(summary.rules).toEqual({ playerCount: 4, length: 'east' });
    expect(summary.finalRoundLabel).toBe('东4局');
    expect(summary.endReasonCode).toBe('agari-yame');
    expect(summary.roundsPlayed).toBe(4);
    expect(summary.eventCount).toBe(5);
    expect(summary.hasReplay).toBe(false);
    expect(summary.players).toHaveLength(4);
    expect(summary.players[0]).toMatchObject({ seat: 0, name: 'Bob', isYou: true, rank: 1, points: 43200, uma: 15, finalScore: 28.2 });
    expect(summary.myResult).toEqual({ rank: 1, points: 43200, finalScore: 28.2, uma: 15 });

    const detailRes = await api(`/api/matches/${matchId}`, 'GET', undefined, bobToken);
    expect(detailRes.status).toBe(200);
    const detail = detailRes.body.match;
    expect(detail.events).toHaveLength(5);
    expect(detail.events.map((e: any) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(detail.events[2]).toMatchObject({ type: 'discard', seat: 0, roundWind: 0, handNumber: 1 });
    expect(detail.events[2].payload.action).toEqual({ type: 'discard', tile: '9m' });
    expect(detail.events[3].payload.reason).toBe('tsumo');
    expect(detail.finalResult.reasonCode).toBe('agari-yame');
    expect(detail.finalResult.standings[0].name).toBe('Bob');

    // Carol also sees the same match as a participant.
    const carolList = await api('/api/matches', 'GET', undefined, carolToken);
    expect(carolList.body.total).toBe(1);
    expect(carolList.body.matches[0].myResult.rank).toBe(3);
    expect(carolList.body.matches[0].players.find((p: any) => p.seat === 0).isYou).toBe(false);

    // Alice is not a participant: no list access and detail is 403, even with scope=all.
    const aliceList = await api('/api/matches?scope=all', 'GET', undefined, aliceToken);
    expect(aliceList.body.scope).toBe('self');
    expect(aliceList.body.total).toBe(0);
    expect((await api(`/api/matches/${matchId}`, 'GET', undefined, aliceToken)).status).toBe(403);
    expect((await api('/api/matches/999999', 'GET', undefined, bobToken)).status).toBe(404);

    // Legacy / snapshot-less records expose an empty replay without leaking anything.
    const emptyReplay = await api(`/api/matches/${matchId}/replay`, 'GET', undefined, bobToken);
    expect(emptyReplay.status).toBe(200);
    expect(emptyReplay.body.frames).toEqual([]);
    expect(emptyReplay.body.match.hasReplay).toBe(false);
    expect((await api(`/api/matches/${matchId}/replay`, 'GET', undefined, aliceToken)).status).toBe(403);

    // Admin can list all matches and read any detail.
    const adminList = await api('/api/matches?scope=all', 'GET', undefined, adminToken);
    expect(adminList.body.scope).toBe('all');
    expect(adminList.body.total).toBe(1);
    expect(adminList.body.matches[0].myResult).toBeNull();
    expect((await api(`/api/matches/${matchId}`, 'GET', undefined, adminToken)).status).toBe(200);

    // Stats reflect the recorded match.
    const bobMe = await api('/api/auth/me', 'GET', undefined, bobToken);
    expect(bobMe.body.stats).toMatchObject({ matches: 1, wins: 1, winRate: 1, avgRank: 1, bestScore: 28.2 });
    const carolMe = await api('/api/auth/me', 'GET', undefined, carolToken);
    expect(carolMe.body.stats).toMatchObject({ matches: 1, wins: 0, winRate: 0, avgRank: 3, bestScore: -13.4 });

    // Viewing a replay is logged as a behavior event.
    const bobLogs = await waitUntil(async () => {
      const r = await api('/api/logs?action=replay_viewed', 'GET', undefined, bobToken);
      return (r.body.logs as any[]).length > 0 ? (r.body.logs as any[]) : null;
    });
    expect(JSON.parse(bobLogs[0].detail).matchId).toBe(matchId);
  });
});

describe('socket auth & gameplay behavior logs', () => {
  function connect(token: string): Promise<ClientSocket> {
    const socket = clientIo(url, { auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
    return new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', (err) => reject(err));
    });
  }

  it('rejects unauthenticated sockets and logs authenticated room/game actions', async () => {
    const bad = clientIo(url, { auth: { token: 'not-a-real-token' }, transports: ['websocket'], forceNew: true, reconnection: false });
    const outcome = await new Promise<string>((resolve) => {
      bad.once('connect', () => resolve('connected'));
      bad.once('connect_error', () => resolve('rejected'));
      setTimeout(() => resolve('timeout'), 3000);
    });
    expect(outcome).toBe('rejected');
    bad.disconnect();

    const reg = await api('/api/auth/register', 'POST', { username: 'dave_play', password: 'secret123', nickname: 'Dave' });
    const token = reg.body.token as string;
    const socket = await connect(token);
    try {
      const firstState = new Promise<GamePush>((resolve) => {
        const h = (g: GamePush) => {
          if (g.stage === 'discard') {
            socket.off('game:state', h);
            resolve(g);
          }
        };
        socket.on('game:state', h);
      });
      const quick = await new Promise<{ ok: boolean; roomId: string }>((resolve) =>
        socket.emit('room:quickStart', { playerCount: 4, length: 'east', allowSpectators: true }, (r: { ok: boolean; roomId: string }) => resolve(r)),
      );
      expect(quick.ok).toBe(true);
      const state = await firstState;

      // Make one legal move (tsumo if tenhou, otherwise discard the drawn tile).
      const me = state.round!.players[state.mySeat];
      const action = state.actions.canTsumo ? { type: 'tsumo' } : { type: 'discard', tile: me.drawnTile ?? me.hand![0] };
      const ack = await new Promise<{ ok: boolean }>((resolve) => socket.emit('game:action', { action }, (r: { ok: boolean }) => resolve(r)));
      expect(ack.ok).toBe(true);

      const logs = await waitUntil(async () => {
        const r = await api('/api/logs?limit=100', 'GET', undefined, token);
        const list = r.body.logs as any[];
        const acts = list.map((l) => l.action);
        return acts.includes('room_quick_start') && acts.includes('room_start') && acts.some((a) => a.startsWith('game_'))
          ? list
          : null;
      });
      const actions = logs.map((l) => l.action);
      expect(actions).toEqual(expect.arrayContaining(['room_quick_start', 'room_start']));
      expect(actions.some((a) => a === 'game_tsumo' || a === 'game_discard')).toBe(true);
      const gameLog = logs.find((l) => l.action.startsWith('game_'));
      expect(JSON.parse(gameLog.detail).roomId).toBe(quick.roomId);

      await new Promise<{ ok: boolean }>((resolve) => socket.emit('room:leave', {}, (r: { ok: boolean }) => resolve(r)));
    } finally {
      socket.disconnect();
    }
  });
});
