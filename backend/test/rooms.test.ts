import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as clientIo, type Socket as ClientSocket } from 'socket.io-client';
import { buildServer, type BuiltServer } from '../src/server';
import type { GamePush, LobbyRoomSummary, RoomView } from '../src/rooms';
import type { FinalResultView } from '../src/game';

let server: BuiltServer;
let url: string;

beforeAll(async () => {
  server = buildServer({
    botDelayMs: 2,
    resultDelayMs: 20,
    callTimeoutMs: 4000,
    turnTimeoutMs: 4000,
    reconnectGraceMs: 1500,
    sweepIntervalMs: 0,
  });
  await new Promise<void>((resolve) => server.httpServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.httpServer.address();
  if (!addr || typeof addr === 'string') throw new Error('no address');
  url = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await server.close();
});

function connect(playerId: string): Promise<ClientSocket> {
  const socket = clientIo(url, {
    auth: { playerId },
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

describe('socket rooms', () => {
  it('creates a room, accepts joins and bots, starts a game, and hides opponents hands', async () => {
    const a = await connect('player-aaaa-0001');
    const b = await connect('player-bbbb-0002');
    try {
      const created = await emitAck<{ ok: boolean; roomId: string }>(a, 'room:create', {
        name: '房主',
        playerCount: 4,
        length: 'east',
      });
      expect(created.ok).toBe(true);
      const roomId = created.roomId;

      const roomsBefore = await lobbyList(b);
      const summary = roomsBefore.find((r) => r.id === roomId);
      expect(summary).toBeTruthy();
      expect(summary!.humans).toBe(1);
      expect(summary!.total).toBe(4);

      const aSeesB = waitFor<RoomView>(a, 'room:state', (r) => r.id === roomId && r.players[1]?.name === '玩家B');
      const bFirst = waitFor<RoomView>(b, 'room:state', (r) => r.id === roomId && r.players[1]?.name === '玩家B');
      const joined = await emitAck<{ ok: boolean }>(b, 'room:join', { roomId, name: '玩家B' });
      expect(joined.ok).toBe(true);
      await Promise.all([aSeesB, bFirst]);

      // Add two bots to fill the 4 seats.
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

      // Host makes a legal discard (tsumo if tenhou, otherwise tsumogiri).
      const host = ga.round!.players[0];
      const nextState = waitFor<GamePush>(a, 'game:state', (g) => g.roomId === roomId && g.version > ga.version);
      const action = ga.actions.canTsumo
        ? { type: 'tsumo' }
        : { type: 'discard', tile: host.drawnTile ?? host.hand![0] };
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

  it('quick-starts, autoplays a full solo match, finishes, and supports rematch', async () => {
    const socket = await connect('solo-player-0001');
    try {
      let resolveFinal!: (r: FinalResultView) => void;
      const finalPromise = new Promise<FinalResultView>((resolve) => {
        resolveFinal = resolve;
      });
      let sendSeq = 0;
      const readySent = new Set<number>();
      let gameVersionAtStart = -1;

      const sendAction = (action: unknown) => {
        sendSeq += 1;
        socket.emit('game:action', { action }, () => {});
      };

      const handler = (state: GamePush) => {
        if (state.finalResult) {
          resolveFinal(state.finalResult);
          return;
        }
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

      const finishedRoom = waitFor<RoomView>(socket, 'room:state', (r) => r.phase === 'finished', 60000);
      socket.on('game:state', handler);

      const quick = await emitAck<{ ok: boolean; roomId: string }>(socket, 'room:quickStart', {
        name: '测试玩家',
        playerCount: 4,
        length: 'east',
      });
      expect(quick.ok).toBe(true);

      const final = await Promise.race([
        finalPromise,
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('solo match timed out')), 60000)),
      ]);
      expect(final.standings).toHaveLength(4);
      expect(final.reasonCode).toBeTruthy();
      expect(final.reason).toBeTruthy();
      expect(final.standings.reduce((s, x) => s + x.points, 0)).toBe(100000);
      expect(final.standings.map((s) => s.rank)).toEqual([1, 2, 3, 4]);
      const roomFinished = await finishedRoom;
      expect(roomFinished.phase).toBe('finished');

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
      gameVersionAtStart = freshState.version;
      expect(gameVersionAtStart).toBeGreaterThan(0);
      expect(freshState.round!.players[0].hand).toHaveLength(13);
      expect(freshState.round!.players[0].drawnTile).toBeTruthy();
      expect(freshState.finalResult).toBeNull();

      socket.off('game:state', handler);
      await emitAck(socket, 'room:leave', {});
    } finally {
      socket.disconnect();
    }
  });

  it('reconnects to the same seat with the same playerId', async () => {
    const s1 = await connect('reconnect-player-0001');
    let roomId = '';
    try {
      const firstState = waitFor<GamePush>(s1, 'game:state', (g) => g.stage === 'discard');
      const quick = await emitAck<{ ok: boolean; roomId: string }>(s1, 'room:quickStart', {
        name: '断线玩家',
        playerCount: 3,
        length: 'east',
      });
      expect(quick.ok).toBe(true);
      roomId = quick.roomId;
      const g1 = await firstState;
      expect(g1.mySeat).toBe(0);
      expect(g1.rules.playerCount).toBe(3);
      expect(g1.round!.remainingLive).toBe(50);
      expect(g1.round!.players[0].hand).toHaveLength(13);
      expect(g1.round!.players[0].drawnTile).toBeTruthy();
    } finally {
      s1.disconnect();
    }

    // Wait a short moment, then reconnect well within the grace period.
    await new Promise((r) => setTimeout(r, 120));
    const s2 = await connect('reconnect-player-0001');
    try {
      const resumed = await waitFor<GamePush>(s2, 'game:state', (g) => g.roomId === roomId, 5000);
      expect(resumed.mySeat).toBe(0);
      expect(resumed.rules.playerCount).toBe(3);
      expect(resumed.round!.players[0].hand).not.toBeNull();
      const room = await waitFor<RoomView>(s2, 'room:state', (r) => r.id === roomId, 5000);
      expect(room.players[0]?.name).toBe('断线玩家');
      await emitAck(s2, 'room:leave', {});
    } finally {
      s2.disconnect();
    }
  });
});
