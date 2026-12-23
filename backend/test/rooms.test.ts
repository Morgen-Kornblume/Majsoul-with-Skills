import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as clientIo, type Socket as ClientSocket } from 'socket.io-client';
import { buildServer, type BuiltServer } from '../src/server';
import type { Database } from '../src/db';
import { DEFAULT_CONFIG, type GamePush, type LobbyRoomSummary, type RoomView } from '../src/rooms';
import type { FinalResultView } from '../src/game';
import { createTestDatabase, dropTestDatabase } from './testDb';

const TEST_DB = 'majsoul_test_rooms';
let server: BuiltServer;
let db: Database;
let url: string;
let userSeq = 0;

interface TestUser {
  token: string;
  user: { id: number; username: string; nickname: string; role: string };
}

async function api(path: string, method = 'GET', body?: unknown, token?: string) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    // ignore non-JSON bodies
  }
  return { status: res.status, body: json as Record<string, any> };
}

async function registerUser(prefix: string, nickname?: string): Promise<TestUser> {
  userSeq += 1;
  const username = `${prefix}_${userSeq}`;
  const res = await api('/api/auth/register', 'POST', { username, password: 'secret123', nickname });
  if (res.status !== 201) throw new Error(`register failed: ${JSON.stringify(res.body)}`);
  return { token: res.body.token as string, user: res.body.user as TestUser['user'] };
}

beforeAll(async () => {
  db = await createTestDatabase(TEST_DB);
  server = await buildServer(
    {
      botDelayMs: 2,
      resultDelayMs: 20,
      callTimeoutMs: 4000,
      turnTimeoutMs: 4000,
      reconnectGraceMs: 1500,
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

function connect(token: string): Promise<ClientSocket> {
  const socket = clientIo(url, {
    auth: { token },
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => reject(err));
  });
}

function emitAck<T = Record<string, unknown>>(socket: ClientSocket, event: string, payload: unknown): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res: T) => resolve(res));
  });
}

function waitFor<T>(socket: ClientSocket, event: string, predicate: (data: T) => boolean, timeoutMs = 10000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout waiting for ${event}`));
    }, timeoutMs);
    const handler = (data: T) => {
      if (predicate(data)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(data);
      }
    };
    socket.on(event, handler);
  });
}

function lobbyList(socket: ClientSocket): Promise<LobbyRoomSummary[]> {
  return new Promise((resolve) => {
    socket.emit('lobby:list', {}, (res: { ok: boolean; rooms: LobbyRoomSummary[] }) => resolve(res.rooms));
  });
}

async function waitUntil<T>(fn: () => Promise<T | null | undefined>, timeoutMs = 5000, stepMs = 40): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('waitUntil timed out');
}

function autoplayHandler(socket: ClientSocket, onFinal: (final: FinalResultView, state: GamePush) => void) {
  const readySent = new Set<number>();
  const sendAction = (action: unknown) => {
    socket.emit('game:action', { action }, () => {});
  };
  const handler = (state: GamePush) => {
    if (state.finalResult) {
      onFinal(state.finalResult, state);
      return;
    }
    if (state.spectator) return;
    if (state.stage === 'roundEnded') {
      if (!readySent.has(state.version)) {
        readySent.add(state.version);
        sendAction({ type: 'ready' });
      }
      return;
    }
    if (state.stage === 'calls') {
      if (state.actions.calls.length > 0 && !state.actions.waiting) {
        const ron = state.actions.calls.find((c) => c.type === 'ron');
        if (ron) sendAction({ type: 'call', optionId: ron.id });
        else sendAction({ type: 'pass' });
      }
      return;
    }
    if (state.stage === 'discard' && state.actions.canDiscard) {
      if (state.actions.canTsumo) {
        sendAction({ type: 'tsumo' });
        return;
      }
      const me = state.round!.players[state.mySeat];
      const tile = me.drawnTile ?? (me.hand && me.hand.length > 0 ? me.hand[0] : null);
      if (tile) sendAction({ type: 'discard', tile });
    }
  };
  socket.on('game:state', handler);
  return () => socket.off('game:state', handler);
}

describe('socket rooms (authenticated)', () => {
  it('defaults the between-round auto-advance delay to 15 seconds', () => {
    expect(DEFAULT_CONFIG.resultDelayMs).toBe(15000);
  });

  it('creates a room, accepts joins and bots, starts a game, and hides opponents hands', async () => {
    const host = await registerUser('host', '房主');
    const playerB = await registerUser('player', '玩家B');
    const a = await connect(host.token);
    const b = await connect(playerB.token);
    try {
      const created = await emitAck<{ ok: boolean; roomId: string }>(a, 'room:create', {
        playerCount: 4,
        length: 'east',
        allowSpectators: true,
      });
      expect(created.ok).toBe(true);
      const roomId = created.roomId;

      const roomsBefore = await lobbyList(b);
      const summary = roomsBefore.find((r) => r.id === roomId);
      expect(summary).toBeTruthy();
      expect(summary!.humans).toBe(1);
      expect(summary!.total).toBe(4);
      expect(summary!.phase).toBe('waiting');
      expect(summary!.joinable).toBe(true);
      expect(summary!.hasPassword).toBe(false);
      expect(summary!.allowSpectators).toBe(true);

      const aSeesB = waitFor<RoomView>(a, 'room:state', (r) => r.id === roomId && r.players[1]?.name === '玩家B');
      const bFirst = waitFor<RoomView>(b, 'room:state', (r) => r.id === roomId && r.players[1]?.name === '玩家B');
      const joined = await emitAck<{ ok: boolean }>(b, 'room:join', { roomId });
      expect(joined.ok).toBe(true);
      const [bView] = await Promise.all([bFirst, aSeesB]);
      expect(bView.mySeat).toBe(1);

      for (let i = 0; i < 2; i++) {
        const occupied = 2 + i + 1;
        const filled = waitFor<RoomView>(a, 'room:state', (r) => r.players.filter(Boolean).length === occupied);
        const res = await emitAck<{ ok: boolean }>(a, 'room:addBot', {});
        expect(res.ok).toBe(true);
        await filled;
      }

      const aStart = waitFor<GamePush>(a, 'game:state', (g) => g.roomId === roomId && g.stage === 'discard');
      const bStart = waitFor<GamePush>(b, 'game:state', (g) => g.roomId === roomId && g.stage === 'discard');
      const started = await emitAck<{ ok: boolean }>(a, 'room:start', {});
      expect(started.ok).toBe(true);
      const [ga, gb] = await Promise.all([aStart, bStart]);

      expect(ga.rules).toEqual({ playerCount: 4, length: 'east' });
      expect(ga.spectator).toBe(false);
      expect(ga.mySeat).toBe(0);
      expect(gb.mySeat).toBe(1);
      expect(ga.round!.roundLabel).toBe('东1局');
      expect(ga.round!.players).toHaveLength(4);
      expect(ga.round!.remainingLive).toBe(69);
      expect(ga.round!.doraIndicators).toHaveLength(1);
      expect(ga.round!.players[0].hand).toHaveLength(13);
      expect(ga.round!.players[0].drawnTile).toBeTruthy();
      expect(ga.round!.players[1].hand).toBeNull();
      expect(gb.round!.players[1].hand).toHaveLength(13);
      expect(gb.round!.players[1].drawnTile).toBeNull();
      expect(gb.round!.players[0].hand).toBeNull();
      expect(ga.round!.players[0].name).toBe('房主');
      expect(ga.round!.players[2].isBot).toBe(true);

      const hostPlayer = ga.round!.players[0];
      const nextState = waitFor<GamePush>(a, 'game:state', (g) => g.roomId === roomId && g.version > ga.version);
      const action = ga.actions.canTsumo
        ? { type: 'tsumo' }
        : { type: 'discard', tile: hostPlayer.drawnTile ?? hostPlayer.hand![0] };
      const actRes = await emitAck<{ ok: boolean }>(a, 'game:action', { action });
      expect(actRes.ok).toBe(true);
      const after = await nextState;
      expect(after.version).toBeGreaterThan(ga.version);

      await emitAck(a, 'room:leave', {});
      await emitAck(b, 'room:leave', {});
    } finally {
      a.disconnect();
      b.disconnect();
    }
  });

  it('quick-starts, autoplays a full solo match, records the replay to MySQL, and supports rematch', async () => {
    const solo = await registerUser('solo', '测试玩家');
    const socket = await connect(solo.token);
    try {
      let resolveFinal!: (r: { final: FinalResultView; state: GamePush }) => void;
      const finalPromise = new Promise<{ final: FinalResultView; state: GamePush }>((resolve) => {
        resolveFinal = resolve;
      });
      const detach = autoplayHandler(socket, (final, state) => resolveFinal({ final, state }));

      const finishedRoom = waitFor<RoomView>(socket, 'room:state', (r) => r.phase === 'finished', 60000);
      const quick = await emitAck<{ ok: boolean; roomId: string }>(socket, 'room:quickStart', {
        playerCount: 4,
        length: 'east',
        allowSpectators: true,
      });
      expect(quick.ok).toBe(true);
      const roomId = quick.roomId;

      const { final } = await Promise.race([
        finalPromise,
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('solo match timed out')), 60000)),
      ]);
      expect(final.standings).toHaveLength(4);
      expect(final.reasonCode).toBeTruthy();
      expect(final.standings.reduce((s, x) => s + x.points, 0)).toBe(100000);
      expect(final.standings.map((s) => s.rank)).toEqual([1, 2, 3, 4]);
      await finishedRoom;

      // Wait for the async DB write triggered when the match ended.
      const myMatches = await waitUntil(async () => {
        const r = await api('/api/matches?scope=me', 'GET', undefined, solo.token);
        return r.status === 200 && r.body.total >= 1 ? (r.body as { matches: any[]; total: number }) : null;
      });
      const match = myMatches.matches.find((m) => m.roomCode === roomId) ?? myMatches.matches[0];
      expect(match).toBeTruthy();
      expect(match.rules).toEqual({ playerCount: 4, length: 'east' });
      expect(match.players).toHaveLength(4);
      expect(match.eventCount).toBeGreaterThan(10);
      const myStanding = final.standings.find((s) => !s.isBot);
      expect(myStanding).toBeTruthy();
      expect(match.myResult.rank).toBe(myStanding!.rank);
      expect(match.myResult.points).toBe(myStanding!.points);

      const detailRes = await api(`/api/matches/${match.id}`, 'GET', undefined, solo.token);
      expect(detailRes.status).toBe(200);
      const detail = detailRes.body.match;
      expect(detail.finalResult.reasonCode).toBe(final.reasonCode);
      expect(detail.players).toHaveLength(4);
      const types = detail.events.map((e: any) => e.type);
      expect(types[0]).toBe('matchStart');
      expect(types).toContain('handStart');
      expect(types).toContain('roundEnd');
      expect(types[types.length - 1]).toBe('matchEnd');
      expect(types.some((t: string) => ['discard', 'tsumo', 'call', 'riichi'].includes(t))).toBe(true);
      for (let i = 0; i < detail.events.length; i++) expect(detail.events[i].seq).toBe(i + 1);
      const roundEnd = detail.events.find((e: any) => e.type === 'roundEnd');
      expect(roundEnd.payload.reason).toBeTruthy();
      expect(roundEnd.payload.revealed.length).toBeGreaterThanOrEqual(0);
      // Normal history detail must stay lean: snapshots live only in the replay endpoint.
      for (const ev of detail.events) expect(ev.snapshot).toBeUndefined();
      expect(match.hasReplay).toBe(true);
      expect(detail.hasReplay).toBe(true);

      // Full-information replay playback data.
      const replayRes = await api(`/api/matches/${match.id}/replay`, 'GET', undefined, solo.token);
      expect(replayRes.status).toBe(200);
      const frames = replayRes.body.frames as any[];
      expect(frames.length).toBeGreaterThan(10);
      expect(frames[0].type).toBe('handStart');
      expect(frames[0].snapshot.stage).toBe('discard');
      expect(frames[0].snapshot.round.roundLabel).toBe('东1局');
      expect(frames[0].snapshot.round.remainingLive).toBe(69);
      expect(frames[0].snapshot.round.doraIndicators).toHaveLength(1);
      expect(frames[0].snapshot.round.players.map((p: any) => p.hand.length)).toEqual([14, 13, 13, 13]);
      expect(frames[0].snapshot.round.players.every((p: any) => Array.isArray(p.hand) && p.hand.length >= 13)).toBe(true);
      for (let i = 0; i < frames.length; i++) {
        expect(frames[i].snapshot.round.players).toHaveLength(4);
        expect(typeof frames[i].snapshot.stage).toBe('string');
        if (i > 0) {
          // Consecutive duplicate board states are collapsed by the replay endpoint.
          expect(JSON.stringify(frames[i].snapshot)).not.toBe(JSON.stringify(frames[i - 1].snapshot));
        }
        expect(frames[i].seq).toBeGreaterThan(frames[i - 1]?.seq ?? 0);
      }
      const replayRoundEnd = frames.find((f) => f.type === 'roundEnd');
      expect(replayRoundEnd).toBeTruthy();
      expect(replayRoundEnd.snapshot.stage).toBe('roundEnded');
      expect(replayRoundEnd.snapshot.roundResult).toBeTruthy();
      expect(replayRoundEnd.snapshot.round.players.some((p: any) => p.hand.length >= 13)).toBe(true);
      expect(frames[frames.length - 1].type).toBe('matchEnd');
      expect(frames[frames.length - 1].snapshot.finalResult).toBeTruthy();

      // Only participants (or admins) may read the replay.
      const outsider = await registerUser('replay_outsider', '路人');
      const deniedReplay = await api(`/api/matches/${match.id}/replay`, 'GET', undefined, outsider.token);
      expect(deniedReplay.status).toBe(403);

      // Rematch should immediately start a fresh East 1 hand with reset points.
      const fresh = waitFor<GamePush>(
        socket,
        'game:state',
        (g) => g.stage === 'discard' && g.round?.roundLabel === '东1局' && g.round!.players[0].points === 25000,
        15000,
      );
      const rem = await emitAck<{ ok: boolean }>(socket, 'room:rematch', {});
      expect(rem.ok).toBe(true);
      const freshState = await fresh;
      expect(freshState.finalResult).toBeNull();
      expect(freshState.round!.players[0].drawnTile).toBeTruthy();
      detach();
      await emitAck(socket, 'room:leave', {});
    } finally {
      socket.disconnect();
    }
  });

  it('reconnects to the same seat with the same session token', async () => {
    const user = await registerUser('reconn', '断线玩家');
    const s1 = await connect(user.token);
    let roomId = '';
    try {
      const firstState = waitFor<GamePush>(s1, 'game:state', (g) => g.stage === 'discard');
      const quick = await emitAck<{ ok: boolean; roomId: string }>(s1, 'room:quickStart', {
        playerCount: 3,
        length: 'east',
        allowSpectators: true,
      });
      expect(quick.ok).toBe(true);
      roomId = quick.roomId;
      const g1 = await firstState;
      expect(g1.mySeat).toBe(0);
      expect(g1.rules.playerCount).toBe(3);
      expect(g1.round!.remainingLive).toBe(54);
      expect(g1.round!.players[0].hand).toHaveLength(13);
      expect(g1.round!.players[0].drawnTile).toBeTruthy();
    } finally {
      s1.disconnect();
    }

    await new Promise((r) => setTimeout(r, 120));
    const s2 = await connect(user.token);
    try {
      const resumed = await waitFor<GamePush>(s2, 'game:state', (g) => g.roomId === roomId, 5000);
      expect(resumed.mySeat).toBe(0);
      expect(resumed.spectator).toBe(false);
      expect(resumed.round!.players[0].hand).not.toBeNull();
      const room = await waitFor<RoomView>(s2, 'room:state', (r) => r.id === roomId, 5000);
      expect(room.players[0]?.name).toBe('断线玩家');
      await emitAck(s2, 'room:leave', {});
    } finally {
      s2.disconnect();
    }
  });

  it('supports room passwords, one-click join, spectator settings, and read-only spectating', async () => {
    const hostA = await registerUser('hosta', '房主A');
    const playerB = await registerUser('playb', '玩家B');
    const watcherC = await registerUser('watchc', '观众C');
    const hostD = await registerUser('hostd', '房主D');
    const joinerE = await registerUser('joine', '快加E');
    const a = await connect(hostA.token);
    const b = await connect(playerB.token);
    const c = await connect(watcherC.token);
    const d = await connect(hostD.token);
    const e = await connect(joinerE.token);
    try {
      const created = await emitAck<{ ok: boolean; roomId: string }>(a, 'room:create', {
        playerCount: 3,
        length: 'east',
        password: 'secret',
        allowSpectators: true,
      });
      expect(created.ok).toBe(true);
      const roomId = created.roomId;

      // Quick-join must skip password-protected rooms.
      const quickFail = await emitAck<{ ok: boolean; error?: string }>(b, 'room:quickJoin', {});
      expect(quickFail.ok).toBe(false);
      expect(quickFail.error).toContain('没有可一键加入');

      const wrongPw = await emitAck<{ ok: boolean; error?: string }>(b, 'room:join', { roomId, password: 'wrong' });
      expect(wrongPw.ok).toBe(false);
      expect(wrongPw.error).toContain('密码');
      const bJoined = waitFor<RoomView>(b, 'room:state', (r) => r.id === roomId && r.players[1]?.name === '玩家B');
      const joinOk = await emitAck<{ ok: boolean }>(b, 'room:join', { roomId, password: 'secret' });
      expect(joinOk.ok).toBe(true);
      await bJoined;

      // Spectator password checks.
      const specWrong = await emitAck<{ ok: boolean; error?: string }>(c, 'room:spectate', { roomId, password: 'nope' });
      expect(specWrong.ok).toBe(false);
      const cRoomState = waitFor<RoomView>(c, 'room:state', (r) => r.id === roomId && r.mySeat === -1);
      const specOk = await emitAck<{ ok: boolean }>(c, 'room:spectate', { roomId, password: 'secret' });
      expect(specOk.ok).toBe(true);
      const cWaiting = await cRoomState;
      expect(cWaiting.spectators).toHaveLength(1);
      expect(cWaiting.hasPassword).toBe(true);

      // Host disables spectating while waiting -> spectator is kicked.
      const kicked = waitFor<{ reason: string }>(c, 'room:kicked', () => true, 3000);
      const off = await emitAck<{ ok: boolean }>(a, 'room:updateSettings', { roomId, allowSpectators: false });
      expect(off.ok).toBe(true);
      expect((await kicked).reason).toContain('观战');
      const specDenied = await emitAck<{ ok: boolean; error?: string }>(c, 'room:spectate', { roomId, password: 'secret' });
      expect(specDenied.ok).toBe(false);
      expect(specDenied.error).toContain('未开启观战');

      // Re-enable spectating, then start the game.
      const on = await emitAck<{ ok: boolean }>(a, 'room:updateSettings', { roomId, allowSpectators: true });
      expect(on.ok).toBe(true);
      const cRejoinState = waitFor<RoomView>(c, 'room:state', (r) => r.id === roomId && r.mySeat === -1);
      const specAgain = await emitAck<{ ok: boolean }>(c, 'room:spectate', { roomId, password: 'secret' });
      expect(specAgain.ok).toBe(true);
      const cWaiting2 = await cRejoinState;
      expect(cWaiting2.spectators).toHaveLength(1);

      const aStart = waitFor<GamePush>(a, 'game:state', (g) => g.roomId === roomId && g.stage === 'discard');
      const bStart = waitFor<GamePush>(b, 'game:state', (g) => g.roomId === roomId && g.stage === 'discard');
      const cStart = waitFor<GamePush>(c, 'game:state', (g) => g.roomId === roomId && g.spectator, 5000);
      const started = await emitAck<{ ok: boolean }>(a, 'room:start', { roomId });
      expect(started.ok).toBe(true);
      const [ga, gb, gc] = await Promise.all([aStart, bStart, cStart]);
      expect(ga.round!.players[0].hand).not.toBeNull();
      expect(gb.round!.players[1].hand).not.toBeNull();
      expect(gc.spectator).toBe(true);
      expect(gc.mySeat).toBe(0);
      expect(gc.actions.canDiscard).toBe(false);
      expect(gc.actions.calls).toHaveLength(0);
      for (const p of gc.round!.players) {
        expect(p.hand).toBeNull();
        expect(p.drawnTile).toBeNull();
      }
      expect(gc.round!.players[0].concealedCount).toBe(14);

      // Spectators cannot play.
      const specAction = await emitAck<{ ok: boolean; error?: string }>(c, 'game:action', { action: { type: 'discard', tile: '1m' } });
      expect(specAction.ok).toBe(false);
      expect(specAction.error).toContain('观战');

      await emitAck(c, 'room:leave', {});
      await emitAck(b, 'room:leave', {});
      await emitAck(a, 'room:leave', {});

      // One-click join succeeds for a passwordless waiting room.
      const roomD = await emitAck<{ ok: boolean; roomId: string }>(d, 'room:create', {
        playerCount: 4,
        length: 'east',
        allowSpectators: true,
      });
      expect(roomD.ok).toBe(true);
      const eJoins = waitFor<RoomView>(e, 'room:state', (r) => r.id === roomD.roomId && r.players[1]?.name === '快加E');
      const dSeesE = waitFor<RoomView>(d, 'room:state', (r) => r.id === roomD.roomId && r.players[1]?.name === '快加E');
      const quickOk = await emitAck<{ ok: boolean; roomId: string }>(e, 'room:quickJoin', {});
      expect(quickOk.ok).toBe(true);
      expect(quickOk.roomId).toBe(roomD.roomId);
      await Promise.all([eJoins, dSeesE]);
      await emitAck(d, 'room:leave', {});
      await emitAck(e, 'room:leave', {});
    } finally {
      for (const s of [a, b, c, d, e]) s.disconnect();
    }
  });
});

describe('socket rooms: think time (base + per-player global extra pool)', () => {
  it('defaults to 10s + 30s, validates ranges, and disables timing for solo rooms', async () => {
    const host = await registerUser('think_def_a', '时间房主');
    const guest = await registerUser('think_def_b', '时间客人');
    const a = await connect(host.token);
    const b = await connect(guest.token);
    try {
      // Invalid settings are rejected.
      const bad = await emitAck<{ ok: boolean; error?: string }>(a, 'room:create', {
        playerCount: 4,
        length: 'east',
        thinkBaseSeconds: 0,
        thinkExtraSeconds: 30,
      });
      expect(bad.ok).toBe(false);
      expect(bad.error).toContain('基础思考时间');

      const created = await emitAck<{ ok: boolean; roomId: string }>(a, 'room:create', {
        playerCount: 4,
        length: 'east',
        allowSpectators: false,
      });
      expect(created.ok).toBe(true);
      const roomId = created.roomId;
      const bViewP = waitFor<RoomView>(b, 'room:state', (r) => r.id === roomId && r.players[1]?.name === '时间客人');
      await emitAck(b, 'room:join', { roomId });
      const bView = await bViewP;
      expect(bView.thinkBaseSeconds).toBe(10);
      expect(bView.thinkExtraSeconds).toBe(30);

      // Host updates think time while waiting.
      const updatedP = waitFor<RoomView>(a, 'room:state', (r) => r.id === roomId && r.thinkBaseSeconds === 12 && r.thinkExtraSeconds === 45);
      const upd = await emitAck<{ ok: boolean }>(a, 'room:updateSettings', {
        roomId,
        thinkBaseSeconds: 12,
        thinkExtraSeconds: 45,
      });
      expect(upd.ok).toBe(true);
      await updatedP;

      // Invalid extra range rejected on update.
      const badUpdate = await emitAck<{ ok: boolean; error?: string }>(a, 'room:updateSettings', {
        roomId,
        thinkExtraSeconds: 999,
      });
      expect(badUpdate.ok).toBe(false);

      // Reset to defaults, start with two humans -> timing enabled with 10s + 30s.
      const resetP = waitFor<RoomView>(a, 'room:state', (r) => r.id === roomId && r.thinkBaseSeconds === 10 && r.thinkExtraSeconds === 30);
      await emitAck(a, 'room:updateSettings', { roomId, thinkBaseSeconds: 10, thinkExtraSeconds: 30 });
      await resetP;
      const aStart = waitFor<GamePush>(a, 'game:state', (g) => g.roomId === roomId && g.stage === 'discard');
      const bStart = waitFor<GamePush>(b, 'game:state', (g) => g.roomId === roomId && g.stage === 'discard');
      await emitAck(a, 'room:start', { roomId });
      const [ga] = await Promise.all([aStart, bStart]);
      expect(ga.timeControl.enabled).toBe(true);
      expect(ga.timeControl.baseSeconds).toBe(10);
      expect(ga.timeControl.extraSeconds).toBe(30);
      // seat 0 (host) is dealer and thinking; seat 1 is human too; bots have no extra pool.
      expect(ga.timeControl.active).toBe(true);
      expect(ga.timeControl.activeSeat).toBe(0);
      expect(ga.timeControl.extraRemaining).toEqual([30000, 30000, 0, 0]);
      expect(ga.timeControl.baseDeadline).toBeTruthy();
      expect(ga.timeControl.extraDeadline! - ga.timeControl.baseDeadline!).toBe(30000);

      await emitAck(a, 'room:leave', {});
      await emitAck(b, 'room:leave', {});
    } finally {
      a.disconnect();
      b.disconnect();
    }

    // Solo quick-start: timing disabled.
    const solo = await registerUser('think_solo', '单人练习');
    const s = await connect(solo.token);
    try {
      const first = waitFor<GamePush>(s, 'game:state', (g) => g.stage === 'discard');
      await emitAck(s, 'room:quickStart', { playerCount: 3, length: 'east', allowSpectators: false });
      const gs = await first;
      expect(gs.timeControl.enabled).toBe(false);
      expect(gs.timeControl.active).toBe(false);
      expect(gs.timeControl.extraRemaining).toEqual([0, 0, 0]);
      await emitAck(s, 'room:leave', {});
    } finally {
      s.disconnect();
    }
  });

  it('enters extra time after base expires, auto-discards when exhausted, and logs turn_timeout', async () => {
    const host = await registerUser('think_to_a', '超时房主');
    const guest = await registerUser('think_to_b', '超时客人');
    const a = await connect(host.token);
    const b = await connect(guest.token);
    try {
      const created = await emitAck<{ ok: boolean; roomId: string }>(a, 'room:create', {
        playerCount: 4,
        length: 'east',
        allowSpectators: false,
        thinkBaseSeconds: 1,
        thinkExtraSeconds: 2,
      });
      expect(created.ok).toBe(true);
      const roomId = created.roomId;
      const bJoined = waitFor<RoomView>(b, 'room:state', (r) => r.id === roomId && r.players[1]?.name === '超时客人');
      await emitAck(b, 'room:join', { roomId });
      await bJoined;
      expect((await lobbyList(a)).find((r) => r.id === roomId)).toMatchObject({ thinkBaseSeconds: 1, thinkExtraSeconds: 2 });

      const aStart = waitFor<GamePush>(a, 'game:state', (g) => g.roomId === roomId && g.stage === 'discard');
      const bStart = waitFor<GamePush>(b, 'game:state', (g) => g.roomId === roomId && g.stage === 'discard');
      await emitAck(a, 'room:start', { roomId });
      const [ga, gb] = await Promise.all([aStart, bStart]);
      const baseVersion = ga.version;
      expect(ga.timeControl).toMatchObject({
        enabled: true,
        active: true,
        activeSeat: 0,
        stage: 'base',
        baseSeconds: 1,
        extraSeconds: 2,
        extraRemaining: [2000, 2000, 0, 0],
      });
      expect(gb.timeControl.activeSeat).toBe(0);
      expect(gb.timeControl.extraDeadline! - gb.timeControl.baseDeadline!).toBe(2000);

      const extraP = waitFor<GamePush>(
        a,
        'game:state',
        (g) => g.roomId === roomId && g.version === baseVersion && g.timeControl.stage === 'extra' && g.timeControl.activeSeat === 0,
        4000,
      );
      const timeoutP = waitFor<GamePush>(
        a,
        'game:state',
        (g) => g.roomId === roomId && g.version > baseVersion && g.round!.players[0].discards.length >= 1,
        7000,
      );
      const extraState = await extraP;
      expect(extraState.timeControl.extraRemaining).toEqual([2000, 2000, 0, 0]);

      const after = await timeoutP;
      // Host never acted: base 1s + extra 2s exhausted -> extra pool 0 and forced tsumogiri discard.
      expect(after.timeControl.extraRemaining[0]).toBe(0);
      expect(after.timeControl.extraRemaining[1]).toBe(2000);
      expect(after.round!.players[0].discards).toHaveLength(1);
      expect(after.round!.players[0].discards[0].tsumogiri).toBe(true);
      expect(after.round!.players[0].hand).toHaveLength(13);

      // Timeout is recorded in behavior logs for the host.
      const logs = await waitUntil(async () => {
        const r = await api('/api/logs?action=turn_timeout&limit=10', 'GET', undefined, host.token);
        return (r.body.logs as any[]).length > 0 ? (r.body.logs as any[]) : null;
      });
      const detail = JSON.parse(logs[0].detail);
      expect(detail).toMatchObject({ roomId, seat: 0, autoAction: 'discard' });

      await emitAck(a, 'room:leave', {});
      await emitAck(b, 'room:leave', {});
    } finally {
      a.disconnect();
      b.disconnect();
    }
  });

  it('deducts only the extra time actually used and keeps the remaining pool for later turns', async () => {
    const host = await registerUser('think_pt_a', '部分消耗房主');
    const guest = await registerUser('think_pt_b', '部分消耗客人');
    const a = await connect(host.token);
    const b = await connect(guest.token);
    try {
      const created = await emitAck<{ ok: boolean; roomId: string }>(a, 'room:create', {
        playerCount: 3,
        length: 'east',
        allowSpectators: false,
        thinkBaseSeconds: 1,
        thinkExtraSeconds: 3,
      });
      expect(created.ok).toBe(true);
      const roomId = created.roomId;
      const bJoined = waitFor<RoomView>(b, 'room:state', (r) => r.id === roomId && r.players[1]?.name === '部分消耗客人');
      await emitAck(b, 'room:join', { roomId });
      await bJoined;

      const aStart = waitFor<GamePush>(a, 'game:state', (g) => g.roomId === roomId && g.stage === 'discard');
      const bStart = waitFor<GamePush>(b, 'game:state', (g) => g.roomId === roomId && g.stage === 'discard');
      await emitAck(a, 'room:start', { roomId });
      const [ga] = await Promise.all([aStart, bStart]);
      const baseVersion = ga.version;
      expect(ga.timeControl.extraRemaining).toEqual([3000, 3000, 0]);

      const extraP = waitFor<GamePush>(
        a,
        'game:state',
        (g) => g.roomId === roomId && g.version === baseVersion && g.timeControl.stage === 'extra',
        4000,
      );
      const extraState = await extraP;
      await new Promise((r) => setTimeout(r, 260));
      const me = extraState.round!.players[0];
      const action = extraState.actions.canTsumo
        ? { type: 'tsumo' as const }
        : { type: 'discard' as const, tile: me.drawnTile ?? me.hand![0] };
      const nextP = waitFor<GamePush>(b, 'game:state', (g) => g.roomId === roomId && g.version > baseVersion, 4000);
      const actRes = await emitAck<{ ok: boolean; error?: string }>(a, 'game:action', { action });
      expect(actRes.ok, actRes.error).toBe(true);
      const next = await nextP;
      const left = next.timeControl.extraRemaining[0];
      // ~0.26s of extra was consumed; the rest of the 3s pool remains for later turns.
      expect(left).toBeLessThan(3000);
      expect(left).toBeGreaterThan(1200);
      expect(next.timeControl.extraRemaining[1]).toBe(3000);

      await emitAck(a, 'room:leave', {});
      await emitAck(b, 'room:leave', {});
    } finally {
      a.disconnect();
      b.disconnect();
    }
  });
});
