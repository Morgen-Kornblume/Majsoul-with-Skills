import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as clientIo, type Socket as ClientSocket } from 'socket.io-client';
import { buildServer, type BuiltServer } from '../src/server';
import type { Database } from '../src/db';
import type { GamePush, RoomView } from '../src/rooms';
import type { MatchSummary } from '../src/history';
import { createTestDatabase, dropTestDatabase } from './testDb';

const TEST_DB = 'majsoul_test_skills_room';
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
      botDelayMs: 2,
      resultDelayMs: 15,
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
  const socket = clientIo(url, { auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => reject(err));
  });
}

function emitAck<T = Record<string, unknown>>(socket: ClientSocket, event: string, payload: unknown): Promise<T> {
  return new Promise((resolve) => socket.emit(event, payload, (res: T) => resolve(res)));
}

function waitFor<T>(socket: ClientSocket, event: string, predicate: (data: T) => boolean, timeoutMs = 8000): Promise<T> {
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

describe('skill mode socket flow', () => {
  it('quick-starts a skill-mode match, assigns unique skills, auto-plays prompts, and persists skill metadata', async () => {
    const reg = await api('/api/auth/register', 'POST', { username: 'skills_room_u', password: 'secret123', nickname: '技能测试' });
    expect(reg.status).toBe(201);
    const token = reg.body.token as string;
    const socket = await connect(token);
    let finalState: GamePush | null = null;
    let firstState: GamePush | null = null;
    const send = (action: unknown) => socket.emit('game:action', { action }, () => {});
    const readyVersions = new Set<number>();

    const handler = (state: GamePush) => {
      if (!firstState) firstState = state;
      if (state.finalResult) {
        finalState = state;
        return;
      }
      if (state.stage === 'prompt') {
        const prompt = state.prompt;
        if (!prompt) return;
        if (prompt.kind === 'tiles') {
          const picked = (prompt.tiles ?? []).slice(0, prompt.selectCount ?? 1).map((c) => c.tile);
          send({ type: 'skillChoice', promptId: prompt.id, tiles: picked });
        } else {
          const choice = prompt.choices?.[0]?.id ?? '';
          send({ type: 'skillChoice', promptId: prompt.id, choice });
        }
        return;
      }
      if (state.stage === 'roundEnded') {
        if (!readyVersions.has(state.version)) {
          readyVersions.add(state.version);
          send({ type: 'ready' });
        }
        return;
      }
      if (state.stage === 'calls') {
        if (state.actions.calls.length > 0 && !state.actions.waiting) {
          const ron = state.actions.calls.find((c) => c.type === 'ron');
          send(ron ? { type: 'call', optionId: ron.id } : { type: 'pass' });
        }
        return;
      }
      if (state.stage === 'discard' && state.actions.canDiscard) {
        if (state.actions.canTsumo) {
          send({ type: 'tsumo' });
          return;
        }
        if (state.actions.canPlaceWall) {
          const me = state.round!.players[state.mySeat];
          const tile = me.drawnTile ?? me.hand?.[0];
          if (tile) {
            send({ type: 'placeWall', tile });
            return;
          }
        }
        const me = state.round!.players[state.mySeat];
        const tile = me.drawnTile ?? me.hand?.[0];
        if (tile) send({ type: 'discard', tile });
      }
    };
    socket.on('game:state', handler);
    try {
      const quick = await new Promise<{ ok: boolean; roomId: string }>((resolve) =>
        socket.emit('room:quickStart', { playerCount: 4, length: 'east', skillMode: true }, (r: any) => resolve(r)),
      );
      expect(quick.ok).toBe(true);
      const start = Date.now();
      while (!finalState && Date.now() - start < 25000) {
        await new Promise((r) => setTimeout(r, 30));
      }
      expect(finalState).not.toBeNull();
      expect(firstState).not.toBeNull();
      expect(firstState!.rules.skillMode).toBe(true);
      const skills = firstState!.round!.players.map((p) => p.skill);
      expect(skills.every((s) => typeof s === 'string' && s.length > 0)).toBe(true);
      expect(new Set(skills).size).toBe(4);
      expect(finalState!.finalResult).not.toBeNull();
      expect(finalState!.finalResult!.standings).toHaveLength(4);

      let matches: MatchSummary[] = [];
      const pollStart = Date.now();
      while (matches.length === 0 && Date.now() - pollStart < 5000) {
        const list = await api('/api/matches?scope=me', 'GET', undefined, token);
        expect(list.status).toBe(200);
        matches = (list.body.matches as MatchSummary[]) ?? [];
        if (matches.length === 0) await new Promise((r) => setTimeout(r, 50));
      }
      expect(matches.length).toBeGreaterThan(0);
      const match = matches[0];
      expect(match.rules.skillMode).toBe(true);
      expect(match.hasReplay).toBe(true);
      const replay = await api(`/api/matches/${match.id}/replay`, 'GET', undefined, token);
      expect(replay.status).toBe(200);
      expect(replay.body.frames.length).toBeGreaterThan(5);
      const players = replay.body.frames[0].snapshot.round.players as { skill: string | null }[];
      expect(new Set(players.map((p) => p.skill)).size).toBe(4);
      await new Promise<{ ok: boolean }>((resolve) => socket.emit('room:leave', {}, (r: any) => resolve(r)));
    } finally {
      socket.off('game:state', handler);
      socket.disconnect();
    }
  }, 35000);

  it('supports toggling initial skill visibility in rooms (including solo quick start)', async () => {
    const reg = await api('/api/auth/register', 'POST', { username: 'skill_vis_u', password: 'secret123', nickname: '显示测试' });
    const token = reg.body.token as string;
    const socket = await connect(token);
    try {
      const firstRoom = waitFor<RoomView>(socket, 'room:state', (r) => r.players[0]?.name === '显示测试');
      const created = await emitAck<{ ok: boolean; roomId: string }>(socket, 'room:create', {
        playerCount: 3,
        length: 'east',
        skillMode: true,
        showSkillsAtStart: false,
      });
      expect(created.ok).toBe(true);
      const room = await firstRoom;
      expect(room.rules.skillMode).toBe(true);
      expect(room.rules.showSkillsAtStart).toBe(false);

      const shown = waitFor<RoomView>(socket, 'room:state', (r) => r.id === room.id && r.rules.showSkillsAtStart !== false);
      const upd1 = await emitAck<{ ok: boolean }>(socket, 'room:updateSettings', {
        roomId: room.id,
        showSkillsAtStart: true,
      });
      expect(upd1.ok).toBe(true);
      expect((await shown).rules.showSkillsAtStart).toBeUndefined();

      const hidden = waitFor<RoomView>(socket, 'room:state', (r) => r.id === room.id && r.rules.showSkillsAtStart === false);
      const upd2 = await emitAck<{ ok: boolean }>(socket, 'room:updateSettings', {
        roomId: room.id,
        showSkillsAtStart: false,
      });
      expect(upd2.ok).toBe(true);
      expect((await hidden).rules.showSkillsAtStart).toBe(false);
      await emitAck(socket, 'room:leave', {});

      const gameStart = waitFor<GamePush>(socket, 'game:state', (g) => g.stage === 'prompt' || g.stage === 'discard');
      const quick = await emitAck<{ ok: boolean }>(socket, 'room:quickStart', {
        playerCount: 3,
        length: 'east',
        skillMode: true,
        showSkillsAtStart: false,
      });
      expect(quick.ok).toBe(true);
      const g0 = await gameStart;
      expect(g0.rules.skillMode).toBe(true);
      expect(g0.rules.showSkillsAtStart).toBe(false);
      expect(g0.round!.players.every((p) => p.skill === null && p.skillRevealed === false)).toBe(true);
      await emitAck(socket, 'room:leave', {});
    } finally {
      socket.disconnect();
    }
  }, 20000);

  it('pauses the think clock while a skill activation animation is playing', async () => {
    const regA = await api('/api/auth/register', 'POST', { username: 'anim_host_u', password: 'secret123', nickname: '动画房主' });
    const regB = await api('/api/auth/register', 'POST', { username: 'anim_guest_u', password: 'secret123', nickname: '动画客人' });
    const a = await connect(regA.body.token);
    const b = await connect(regB.body.token);
    const answerPrompts = (sock: ClientSocket) => {
      const handler = (state: GamePush) => {
        if (state.stage !== 'prompt' || !state.prompt) return;
        const p = state.prompt;
        const action =
          p.kind === 'tiles'
            ? { type: 'skillChoice', promptId: p.id, tiles: (p.tiles ?? []).slice(0, p.selectCount ?? 1).map((c) => c.tile) }
            : { type: 'skillChoice', promptId: p.id, choice: p.choices?.[0]?.id ?? '' };
        sock.emit('game:action', { action }, () => {});
      };
      sock.on('game:state', handler);
      return () => sock.off('game:state', handler);
    };
    const offA = answerPrompts(a);
    const offB = answerPrompts(b);
    try {
      const hostRoom = waitFor<RoomView>(a, 'room:state', (r) => r.players[0]?.name === '动画房主');
      const created = await emitAck<{ ok: boolean; roomId: string }>(a, 'room:create', {
        playerCount: 3,
        length: 'east',
        skillMode: true,
        thinkBaseSeconds: 5,
        thinkExtraSeconds: 0,
      });
      expect(created.ok).toBe(true);
      const roomId = created.roomId;
      await hostRoom;
      const guestRoom = waitFor<RoomView>(b, 'room:state', (r) => r.id === roomId && r.players[1]?.name === '动画客人');
      expect((await emitAck<{ ok: boolean }>(b, 'room:join', { roomId })).ok).toBe(true);
      await guestRoom;
      expect((await emitAck<{ ok: boolean }>(a, 'room:addBot', {})).ok).toBe(true);

      const started = waitFor<GamePush>(a, 'game:state', (g) => g.stage === 'discard' && g.round?.turn === 0);
      expect((await emitAck<{ ok: boolean }>(a, 'room:start', { roomId })).ok).toBe(true);
      await started;

      const rooms = (server.manager as unknown as { rooms: Map<string, any> }).rooms;
      const room = rooms.get(roomId);
      expect(room).toBeTruthy();
      const manager = server.manager as unknown as {
        timeControlView: (r: any) => { active: boolean };
        afterTransition: (r: any) => void;
      };
      // Wait for any setup-prompt activation animation to end and the normal think clock to begin.
      const waitStart = Date.now();
      while (Date.now() - waitStart < 4000 && !room.turnClock) {
        await new Promise((r) => setTimeout(r, 30));
      }
      expect(room.turnClock).toBeTruthy();

      (room.game as any).activateSkill(0);
      manager.afterTransition(room);
      expect(room.animationPauseUntil).toBeGreaterThan(Date.now());
      expect(room.turnClock).toBeNull();
      expect(manager.timeControlView(room).active).toBe(false);

      await new Promise((r) => setTimeout(r, 1950));
      expect(room.turnClock).toBeTruthy();
      expect(manager.timeControlView(room).active).toBe(true);
      const remaining = room.turnClock.baseDeadline - Date.now();
      // Base time is 5s and the timer only started after the animation, so almost no think time was consumed.
      expect(remaining).toBeGreaterThan(4600);
      expect(room.game.round.turn).toBe(0);
      expect(room.game.round.phase).toBe('discard');

      await emitAck(a, 'room:leave', {});
    } finally {
      offA();
      offB();
      a.disconnect();
      b.disconnect();
    }
  }, 20000);
});
