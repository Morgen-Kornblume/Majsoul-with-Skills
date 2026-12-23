import type { Server as HttpServer } from 'node:http';
import type { Server as IOServer, Socket } from 'socket.io';
import type { GameRules, MatchLength, PlayerCount, Tile } from './types';
import { MahjongGame, type GameAction, type RoundResultView, type FinalResultView } from './game';
import { chooseBotAction } from './bot';
import { serializeGame, type GameStateView } from './view';

export interface ServerConfig {
  port: number;
  corsOrigin: string;
  botDelayMs: number;
  resultDelayMs: number;
  callTimeoutMs: number;
  turnTimeoutMs: number;
  reconnectGraceMs: number;
  roomIdleCleanupMs: number;
  sweepIntervalMs: number;
}

export const DEFAULT_CONFIG: ServerConfig = {
  port: 3001,
  corsOrigin: '*',
  botDelayMs: 650,
  resultDelayMs: 8000,
  callTimeoutMs: 15000,
  turnTimeoutMs: 30000,
  reconnectGraceMs: 25000,
  roomIdleCleanupMs: 30 * 60 * 1000,
  sweepIntervalMs: 60 * 1000,
};

export type RoomPhase = 'waiting' | 'playing' | 'finished';

interface RoomPlayer {
  playerId: string | null;
  name: string;
  isBot: boolean;
  connected: boolean;
  socketId: string | null;
}

interface Room {
  id: string;
  rules: GameRules;
  hostSeat: number;
  players: (RoomPlayer | null)[];
  phase: RoomPhase;
  game: MahjongGame | null;
  createdAt: number;
  lastActivity: number;
  version: number;
  botSeq: number;
  decisionTimers: Map<number, NodeJS.Timeout>;
  advanceTimer: NodeJS.Timeout | null;
  advanceAt: number | null;
  disconnectTimers: Map<number, NodeJS.Timeout>;
}

export interface RoomPlayerView {
  seat: number;
  name: string;
  isBot: boolean;
  connected: boolean;
  isHost: boolean;
}

export interface RoomView {
  id: string;
  rules: GameRules;
  hostSeat: number;
  phase: RoomPhase;
  players: (RoomPlayerView | null)[];
  createdAt: number;
  mySeat: number;
}

export interface LobbyRoomSummary {
  id: string;
  rules: GameRules;
  hostName: string;
  humans: number;
  bots: number;
  total: number;
  emptySeats: number;
  createdAt: number;
}

export interface GamePush extends GameStateView {
  roomId: string;
  advanceAt: number | null;
  version: number;
}

type Ack = (res: { ok: boolean; error?: string; [key: string]: unknown }) => void;

const BOT_NAMES = ['小咲', '小和', '千夏', '绫音', '美月', '铃', '枫', '雪'];
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function hasOwn(obj: object, key: number | string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export class RoomManager {
  private io: IOServer;
  private config: ServerConfig;
  private rooms = new Map<string, Room>();
  private playerRooms = new Map<string, { roomId: string; seat: number }>();
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(io: IOServer, config: ServerConfig) {
    this.io = io;
    this.config = config;
    this.io.on('connection', (socket) => this.handleConnection(socket));
    if (config.sweepIntervalMs > 0) {
      this.sweepTimer = setInterval(() => this.sweep(), config.sweepIntervalMs);
      this.sweepTimer.unref?.();
    }
  }

  dispose(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    for (const room of [...this.rooms.values()]) {
      this.destroyRoom(room, true);
    }
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  // ------------------------------------------------------------------
  // Socket lifecycle
  // ------------------------------------------------------------------

  private handleConnection(socket: Socket): void {
    const auth = (socket.handshake.auth ?? {}) as Record<string, unknown>;
    let playerId = typeof auth.playerId === 'string' && auth.playerId.length >= 6 ? auth.playerId.slice(0, 64) : '';
    if (!playerId) playerId = `anon-${socket.id}`;
    socket.data.playerId = playerId;

    this.attachHandlers(socket);

    // Resume an existing seat if the player reloaded / reconnected.
    const membership = this.playerRooms.get(playerId);
    if (membership) {
      const room = this.rooms.get(membership.roomId);
      const rp = room?.players[membership.seat];
      if (room && rp && rp.playerId === playerId) {
        const dt = room.disconnectTimers.get(membership.seat);
        if (dt) clearTimeout(dt);
        room.disconnectTimers.delete(membership.seat);
        rp.connected = true;
        rp.socketId = socket.id;
        socket.data.roomId = room.id;
        socket.data.seat = membership.seat;
        socket.join(this.channel(room.id));
        socket.emit('room:state', this.roomView(room, membership.seat));
        if (room.game) {
          const game = room.game;
          const r = game.round;
          if (r && r.phase === 'ended' && !game.finalResult) {
            if (room.advanceAt == null) room.advanceAt = Date.now() + this.config.resultDelayMs;
            this.scheduleAdvance(room, Math.max(0, room.advanceAt - Date.now()));
          }
          this.emitGameStates(room);
          this.emitRoomState(room);
        }
        this.broadcastLobby();
        socket.emit('lobby:rooms', this.lobbyList());
        return;
      }
      this.playerRooms.delete(playerId);
    }

    socket.emit('lobby:rooms', this.lobbyList());
  }

  private attachHandlers(socket: Socket): void {
    socket.on('lobby:list', (_payload: unknown, ack?: Ack) => {
      const list = this.lobbyList();
      socket.emit('lobby:rooms', list);
      ack?.({ ok: true, rooms: list });
    });

    socket.on('room:create', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.createRoom(socket, payload));
    });

    socket.on('room:join', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.joinRoom(socket, payload));
    });

    socket.on('room:quickStart', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.quickStart(socket, payload));
    });

    socket.on('room:addBot', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.addBot(socket, payload));
    });

    socket.on('room:removeBot', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.removeBot(socket, payload));
    });

    socket.on('room:start', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.startGame(socket, payload));
    });

    socket.on('room:rematch', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.rematch(socket, payload));
    });

    socket.on('room:leave', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.leaveRoom(socket, payload));
    });

    socket.on('game:action', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.onGameAction(socket, payload));
    });

    socket.on('disconnect', () => this.onDisconnect(socket));
  }

  private safeAck(ack: Ack | undefined, fn: () => { ok: boolean; error?: string; [key: string]: unknown }): void {
    try {
      const res = fn();
      ack?.(res);
      if (!res.ok) {
        // Ack is the primary error channel; emit too for clients that don't pass one.
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '服务器内部错误';
      ack?.({ ok: false, error: message });
    }
  }

  // ------------------------------------------------------------------
  // Room creation / lobby
  // ------------------------------------------------------------------

  private newRoomId(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let id = '';
      for (let i = 0; i < 6; i++) id += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
      if (!this.rooms.has(id)) return id;
    }
    return `R${Date.now().toString(36).toUpperCase().slice(-5)}`;
  }

  private sanitizeName(raw: unknown): string {
    if (typeof raw !== 'string') return '雀士';
    const cleaned = raw.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
    return cleaned || '雀士';
  }

  private parseRules(payload: Record<string, unknown>): GameRules {
    const pc = Number(payload.playerCount);
    if (pc !== 3 && pc !== 4) throw new Error('人数只能是 3 人或 4 人');
    const len = payload.length;
    if (len !== 'east' && len !== 'south') throw new Error('场次只能是东风战或半庄战');
    return { playerCount: pc as PlayerCount, length: len as MatchLength };
  }

  private makeRoom(socket: Socket, payload: unknown): Room {
    if (socket.data.roomId) throw new Error('你已在一个房间中，请先离开');
    if (!payload || typeof payload !== 'object') throw new Error('请求参数无效');
    const p = payload as Record<string, unknown>;
    const rules = this.parseRules(p);
    const name = this.sanitizeName(p.name);
    const playerId = socket.data.playerId as string;
    const id = this.newRoomId();
    const room: Room = {
      id,
      rules,
      hostSeat: 0,
      players: new Array<RoomPlayer | null>(rules.playerCount).fill(null),
      phase: 'waiting',
      game: null,
      createdAt: Date.now(),
      lastActivity: Date.now(),
      version: 0,
      botSeq: 0,
      decisionTimers: new Map(),
      advanceTimer: null,
      advanceAt: null,
      disconnectTimers: new Map(),
      };
    room.players[0] = {
      playerId,
      name,
      isBot: false,
      connected: true,
      socketId: socket.id,
    };
    room.hostSeat = 0;
    this.rooms.set(id, room);
    this.playerRooms.set(playerId, { roomId: id, seat: 0 });
    socket.data.roomId = id;
    socket.data.seat = 0;
    socket.join(this.channel(id));
    return room;
  }

  private createRoom(socket: Socket, payload: unknown) {
    const room = this.makeRoom(socket, payload);
    this.emitRoomState(room);
    this.emitGameStates(room);
    this.broadcastLobby();
    return { ok: true, roomId: room.id };
  }

  private joinRoom(socket: Socket, payload: unknown) {
    if (socket.data.roomId) throw new Error('你已在一个房间中，请先离开');
    if (!payload || typeof payload !== 'object') throw new Error('请求参数无效');
    const p = payload as Record<string, unknown>;
    const roomId = String(p.roomId ?? '').trim().toUpperCase();
    const room = this.rooms.get(roomId);
    if (!room) throw new Error('房间不存在');
    if (room.game) throw new Error('对局已经开始，无法加入');
    const seat = room.players.findIndex((x) => x === null);
    if (seat < 0) throw new Error('房间已满');
    const name = this.sanitizeName(p.name);
    const playerId = socket.data.playerId as string;
    room.players[seat] = {
      playerId,
      name,
      isBot: false,
      connected: true,
      socketId: socket.id,
    };
    if (room.hostSeat < 0) room.hostSeat = seat;
    this.playerRooms.set(playerId, { roomId, seat });
    socket.data.roomId = roomId;
    socket.data.seat = seat;
    socket.join(this.channel(roomId));
    room.lastActivity = Date.now();
    this.emitRoomState(room);
    this.emitGameStates(room);
    this.broadcastLobby();
    return { ok: true, roomId };
  }

  private createBotPlayer(room: Room, seat: number): RoomPlayer {
    const base = BOT_NAMES[room.botSeq % BOT_NAMES.length];
    room.botSeq += 1;
    const existing = new Set(room.players.filter((p): p is RoomPlayer => p !== null).map((p) => p.name));
    let name = `电脑·${base}`;
    let suffix = 2;
    while (existing.has(name)) {
      name = `电脑·${base}${suffix}`;
      suffix++;
    }
    const bot: RoomPlayer = {
      playerId: null,
      name,
      isBot: true,
      connected: true,
      socketId: null,
    };
    room.players[seat] = bot;
    return bot;
  }

  private fillWithBots(room: Room): void {
    for (let seat = 0; seat < room.players.length; seat++) {
      if (!room.players[seat]) this.createBotPlayer(room, seat);
    }
  }

  private quickStart(socket: Socket, payload: unknown) {
    if (socket.data.roomId) throw new Error('你已在一个房间中，请先离开');
    const room = this.makeRoom(socket, payload);
    this.fillWithBots(room);
    this.startGameInternal(room);
    return { ok: true, roomId: room.id };
  }

  private requireHost(socket: Socket, payload: unknown): { room: Room; rp: RoomPlayer } {
    if (!payload || typeof payload !== 'object') throw new Error('请求参数无效');
    const roomId = String((payload as Record<string, unknown>).roomId ?? socket.data.roomId ?? '').toUpperCase();
    const room = this.rooms.get(roomId);
    if (!room) throw new Error('房间不存在');
    const seat = socket.data.seat as number | undefined;
    if (socket.data.roomId !== room.id || seat == null) throw new Error('你不在该房间中');
    const rp = room.players[seat];
    if (!rp || rp.socketId !== socket.id) throw new Error('座位信息已失效');
    if (room.hostSeat !== seat) throw new Error('只有房主可以执行此操作');
    return { room, rp };
  }

  private addBot(socket: Socket, payload: unknown) {
    const { room } = this.requireHost(socket, payload);
    if (room.game) throw new Error('对局已经开始');
    const seat = room.players.findIndex((x) => x === null);
    if (seat < 0) throw new Error('房间已满');
    this.createBotPlayer(room, seat);
    room.lastActivity = Date.now();
    this.emitRoomState(room);
    return { ok: true, seat };
  }

  private removeBot(socket: Socket, payload: unknown) {
    const { room } = this.requireHost(socket, payload);
    if (room.game) throw new Error('对局已经开始');
    const seat = Number((payload as Record<string, unknown>).seat);
    const rp = Number.isInteger(seat) ? room.players[seat] : null;
    if (!rp || !rp.isBot) throw new Error('该座位没有电脑玩家');
    room.players[seat] = null;
    room.lastActivity = Date.now();
    this.emitRoomState(room);
    return { ok: true };
  }

  private startGame(socket: Socket, payload: unknown) {
    const { room } = this.requireHost(socket, payload);
    if (room.game) throw new Error('对局已经开始');
    if (room.phase !== 'waiting') throw new Error('当前无法开始对局');
    this.fillWithBots(room);
    this.startGameInternal(room);
    return { ok: true, roomId: room.id };
  }

  private startGameInternal(room: Room): void {
    const seats = room.players;
    if (seats.some((p) => p === null)) throw new Error('座位未满');
    const players = seats.map((p) => ({ name: p!.name, isBot: p!.isBot }));
    room.game = new MahjongGame(room.rules, players);
    room.game.startMatch();
    room.phase = 'playing';
    this.afterTransition(room);
  }

  private rematch(socket: Socket, payload: unknown) {
    const { room } = this.requireHost(socket, payload);
    const game = room.game;
    if (!game || !game.finalResult) throw new Error('对局尚未结束');
    game.resetMatch();
    room.phase = 'playing';
    this.afterTransition(room);
    return { ok: true };
  }

  // ------------------------------------------------------------------
  // Leaving / disconnecting
  // ------------------------------------------------------------------

  private leaveRoom(socket: Socket, _payload: unknown) {
    const roomId = socket.data.roomId as string | undefined;
    const seat = socket.data.seat as number | undefined;
    if (!roomId || seat == null) return { ok: true };
    const room = this.rooms.get(roomId);
    if (!room) {
      socket.data.roomId = undefined;
      socket.data.seat = undefined;
      return { ok: true };
    }
    this.removeHumanSeat(room, seat, socket.id);
    return { ok: true };
  }

  private onDisconnect(socket: Socket): void {
    const roomId = socket.data.roomId as string | undefined;
    const seat = socket.data.seat as number | undefined;
    if (!roomId || seat == null) return;
    const room = this.rooms.get(roomId);
    if (!room) return;
    const rp = room.players[seat];
    if (!rp || rp.isBot || rp.socketId !== socket.id) return;

    rp.socketId = null;
    rp.connected = false;
    room.lastActivity = Date.now();

    if (!room.game) {
      // In the waiting lobby, free the seat immediately.
      this.removeHumanSeat(room, seat, null, true);
      return;
    }

    this.emitRoomState(room);
    this.emitGameStates(room);
    this.broadcastLobby();

    const existing = room.disconnectTimers.get(seat);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      room.disconnectTimers.delete(seat);
      const cur = room.players[seat];
      if (cur && !cur.isBot && !cur.connected && cur.socketId === null && this.rooms.has(room.id)) {
        this.removeHumanSeat(room, seat, null, true);
      }
    }, this.config.reconnectGraceMs);
    timer.unref?.();
    room.disconnectTimers.set(seat, timer);
  }

  /**
   * Removes a human from a seat.
   * - Waiting rooms: the seat becomes empty.
   * - Active / finished games with other humans: the seat is converted to a bot so the game continues.
   * - If no humans remain, the room is destroyed.
   * - forcedWaitingRemoval is used for waiting-room disconnects.
   */
  private removeHumanSeat(room: Room, seat: number, expectedSocketId: string | null, forcedWaitingRemoval = false): void {
    const rp = room.players[seat];
    if (!rp || rp.isBot) return;
    if (expectedSocketId !== null && rp.socketId !== expectedSocketId) return;

    const dt = room.disconnectTimers.get(seat);
    if (dt) clearTimeout(dt);
    room.disconnectTimers.delete(seat);

    if (rp.playerId) this.playerRooms.delete(rp.playerId);
    if (rp.socketId) {
      const sock = this.io.sockets.sockets.get(rp.socketId);
      if (sock) {
        sock.leave(this.channel(room.id));
        if (sock.data.roomId === room.id) {
          sock.data.roomId = undefined;
          sock.data.seat = undefined;
        }
      }
    }

    const inGame = Boolean(room.game);
    const waitingOnly = !inGame || forcedWaitingRemoval;

    if (waitingOnly && !inGame) {
      room.players[seat] = null;
      this.promoteHost(room);
      if (this.countHumans(room) === 0) {
        this.destroyRoom(room);
        return;
      }
      room.lastActivity = Date.now();
      this.emitRoomState(room);
      this.broadcastLobby();
      return;
    }

    if (this.countHumans(room) <= 1) {
      this.destroyRoom(room);
      return;
    }

    // Convert this seat to a bot so the match can continue without the human.
    const newName = rp.name.startsWith('电脑·') ? rp.name : `电脑·${rp.name}`;
    room.players[seat] = {
      playerId: null,
      name: newName,
      isBot: true,
      connected: true,
      socketId: null,
    };
    if (room.game) {
      room.game.players[seat].isBot = true;
      room.game.players[seat].name = newName;
    }
    this.promoteHost(room);
    room.lastActivity = Date.now();

    if (room.game && !room.game.finalResult) {
      this.afterTransition(room);
    } else {
      room.phase = room.game?.finalResult ? 'finished' : room.phase;
      this.emitRoomState(room);
      this.emitGameStates(room);
      this.broadcastLobby();
    }
  }

  private countHumans(room: Room): number {
    return room.players.filter((p): p is RoomPlayer => p !== null && !p.isBot).length;
  }

  private promoteHost(room: Room): void {
    const cur = room.players[room.hostSeat];
    if (cur && !cur.isBot) return;
    const next = room.players.findIndex((p) => p !== null && !p.isBot);
    if (next >= 0) room.hostSeat = next;
  }

  private destroyRoom(room: Room, silent = false): void {
    this.clearDecisionTimers(room);
    if (room.advanceTimer) clearTimeout(room.advanceTimer);
    room.advanceTimer = null;
    room.advanceAt = null;
    for (const t of room.disconnectTimers.values()) clearTimeout(t);
    room.disconnectTimers.clear();

    for (const rp of room.players) {
      if (!rp) continue;
      if (rp.playerId) this.playerRooms.delete(rp.playerId);
      if (rp.socketId) {
        const sock = this.io.sockets.sockets.get(rp.socketId);
        if (sock) {
          sock.leave(this.channel(room.id));
          if (sock.data.roomId === room.id) {
            sock.data.roomId = undefined;
            sock.data.seat = undefined;
          }
        }
      }
    }
    this.rooms.delete(room.id);
    if (!silent) {
      this.broadcastLobby();
    }
  }

  // ------------------------------------------------------------------
  // Game actions and bot/timer driving
  // ------------------------------------------------------------------

  private onGameAction(socket: Socket, payload: unknown) {
    if (!payload || typeof payload !== 'object') throw new Error('请求参数无效');
    const rawAction = (payload as Record<string, unknown>).action;
    const action = this.parseAction(rawAction);
    if (!action) throw new Error('无效的游戏操作');

    const roomId = socket.data.roomId as string | undefined;
    const seat = socket.data.seat as number | undefined;
    if (!roomId || seat == null) throw new Error('你不在任何房间中');
    const room = this.rooms.get(roomId);
    if (!room || !room.game) throw new Error('对局不存在');
    const rp = room.players[seat];
    if (!rp || rp.socketId !== socket.id) throw new Error('座位信息已失效');
    if (room.game.finalResult) throw new Error('对局已结束');

    const result = room.game.act(seat, action);
    if (!result.ok) return { ok: false, error: result.error ?? '操作失败' };

    if (action.type === 'ready') {
      if (result.advanced) this.afterTransition(room);
      else this.emitGameStates(room);
      return { ok: true };
    }
    if (result.changed) this.afterTransition(room);
    else this.emitGameStates(room);
    return { ok: true };
  }

  private parseAction(raw: unknown): GameAction | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    switch (o.type) {
      case 'discard':
        return typeof o.tile === 'string' ? { type: 'discard', tile: o.tile, riichi: Boolean(o.riichi) } : null;
      case 'tsumo':
        return { type: 'tsumo' };
      case 'ankan':
        return Number.isInteger(o.kind) ? { type: 'ankan', kind: Number(o.kind) } : null;
      case 'kakan':
        return Number.isInteger(o.kind) ? { type: 'kakan', kind: Number(o.kind) } : null;
      case 'kita':
        return { type: 'kita' };
      case 'kyushu':
        return { type: 'kyushu' };
      case 'call':
        return typeof o.optionId === 'string' ? { type: 'call', optionId: o.optionId } : null;
      case 'pass':
        return { type: 'pass' };
      case 'ready':
        return { type: 'ready' };
      default:
        return null;
    }
  }

  private applyAction(room: Room, seat: number, action: GameAction, source: 'bot' | 'timeout'): boolean {
    const game = room.game;
    if (!game) return false;
    const res = game.act(seat, action);
    if (!res.ok) {
      // Stale timer or bot attempt on an old state: ignore quietly.
      void source;
      return false;
    }
    if (res.changed) this.afterTransition(room);
    else this.emitGameStates(room);
    return true;
  }

  private afterTransition(room: Room): void {
    room.version += 1;
    this.clearDecisionTimers(room);
    if (room.advanceTimer) clearTimeout(room.advanceTimer);
    room.advanceTimer = null;
    room.advanceAt = null;

    const game = room.game;
    room.phase = game ? (game.finalResult ? 'finished' : 'playing') : 'waiting';
    room.lastActivity = Date.now();

    if (game && game.round && game.round.phase === 'ended' && !game.finalResult) {
      room.advanceAt = Date.now() + this.config.resultDelayMs;
    }

    this.emitRoomState(room);
    this.emitGameStates(room);
    this.broadcastLobby();

    if (room.phase === 'playing' && game) this.drive(room);
  }

  private drive(room: Room): void {
    const game = room.game;
    if (!game || room.phase !== 'playing') return;
    const r = game.round;
    if (!r) return;

    if (r.phase === 'ended') {
      if (game.finalResult) return;
      if (room.advanceAt == null) room.advanceAt = Date.now() + this.config.resultDelayMs;
      this.scheduleAdvance(room, Math.max(0, room.advanceAt - Date.now()));
      return;
    }

    const version = room.version;
    const botDelay = this.config.botDelayMs + Math.floor(Math.random() * Math.min(200, this.config.botDelayMs * 0.35));

    if (r.phase === 'calls') {
      const pending = r.pending;
      if (!pending) return;
      for (const seat of Object.keys(pending.options).map(Number)) {
        if (hasOwn(pending.responses, seat)) continue;
        const rp = room.players[seat];
        if (rp?.isBot) {
          this.scheduleDecision(room, seat, botDelay, () => {
            if (room.version !== version) return;
            const cur = game.round;
            if (!cur || cur.phase !== 'calls' || !cur.pending) return;
            if (!cur.pending.options[seat] || hasOwn(cur.pending.responses, seat)) return;
            const action = chooseBotAction(game, seat);
            this.applyAction(room, seat, action, 'bot');
          });
        } else {
          this.scheduleDecision(room, seat, this.config.callTimeoutMs, () => {
            if (room.version !== version) return;
            const cur = game.round;
            if (!cur || cur.phase !== 'calls' || !cur.pending) return;
            if (!cur.pending.options[seat] || hasOwn(cur.pending.responses, seat)) return;
            this.applyAction(room, seat, { type: 'pass' }, 'timeout');
          });
        }
      }
      return;
    }

    const seat = r.turn;
    const rp = room.players[seat];
    if (rp?.isBot) {
      this.scheduleDecision(room, seat, botDelay, () => {
        if (room.version !== version) return;
        const cur = game.round;
        if (!cur || cur.phase !== 'discard' || cur.turn !== seat) return;
        const action = chooseBotAction(game, seat);
        this.applyAction(room, seat, action, 'bot');
      });
    } else {
      this.scheduleDecision(room, seat, this.config.turnTimeoutMs, () => {
        if (room.version !== version) return;
        const cur = game.round;
        if (!cur || cur.phase !== 'discard' || cur.turn !== seat) return;
        const p = cur.players[seat];
        let tile: Tile | undefined;
        if (cur.drawn) {
          tile = cur.drawn.tile;
        } else {
          tile = p.concealed.find((t) => !(p.kuikaeForbidden ?? []).includes(this.kindOfTile(t)));
          if (!tile) tile = p.concealed[p.concealed.length - 1];
        }
        if (!tile) return;
        this.applyAction(room, seat, { type: 'discard', tile }, 'timeout');
      });
    }
  }

  private kindOfTile(tile: Tile): number {
    switch (tile) {
      case '0m':
        return 4;
      case '0p':
        return 13;
      case '0s':
        return 22;
      case 'E':
        return 27;
      case 'S':
        return 28;
      case 'W':
        return 29;
      case 'N':
        return 30;
      case 'P':
        return 31;
      case 'F':
        return 32;
      case 'C':
        return 33;
      default: {
        const suit = tile[1];
        const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
        return base + Number(tile[0]) - 1;
      }
    }
  }

  private scheduleDecision(room: Room, seat: number, delay: number, fn: () => void): void {
    const prev = room.decisionTimers.get(seat);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      room.decisionTimers.delete(seat);
      fn();
    }, Math.max(0, delay));
    timer.unref?.();
    room.decisionTimers.set(seat, timer);
  }

  private clearDecisionTimers(room: Room): void {
    for (const t of room.decisionTimers.values()) clearTimeout(t);
    room.decisionTimers.clear();
  }

  private scheduleAdvance(room: Room, delay: number): void {
    if (room.advanceTimer) return;
    const version = room.version;
    const timer = setTimeout(() => {
      room.advanceTimer = null;
      room.advanceAt = null;
      if (room.version !== version) return;
      const game = room.game;
      if (!game || !game.round || game.round.phase !== 'ended' || game.finalResult) return;
      if (game.forceAdvance()) this.afterTransition(room);
    }, Math.max(0, delay));
    timer.unref?.();
    room.advanceTimer = timer;
  }

  // ------------------------------------------------------------------
  // Serialization / broadcasting
  // ------------------------------------------------------------------

  private channel(roomId: string): string {
    return `room:${roomId}`;
  }

  private roomView(room: Room, mySeat = 0): RoomView {
    return {
      id: room.id,
      rules: { ...room.rules },
      hostSeat: room.hostSeat,
      phase: room.phase,
      players: room.players.map((rp, seat) =>
        rp
          ? {
              seat,
              name: rp.name,
              isBot: rp.isBot,
              connected: rp.connected,
              isHost: seat === room.hostSeat,
            }
          : null,
      ),
      createdAt: room.createdAt,
      mySeat,
    };
  }

  private lobbyList(): LobbyRoomSummary[] {
    const list: LobbyRoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (room.phase !== 'waiting' || room.game) continue;
      const seats = room.players.filter((p): p is RoomPlayer => p !== null);
      if (seats.length >= room.rules.playerCount) continue;
      const host = room.players[room.hostSeat] ?? seats[0];
      list.push({
        id: room.id,
        rules: { ...room.rules },
        hostName: host?.name ?? '雀士',
        humans: seats.filter((p) => !p.isBot).length,
        bots: seats.filter((p) => p.isBot).length,
        total: room.rules.playerCount,
        emptySeats: room.rules.playerCount - seats.length,
        createdAt: room.createdAt,
      });
    }
    return list.sort((a, b) => b.createdAt - a.createdAt);
  }

  private emitRoomState(room: Room): void {
    for (let seat = 0; seat < room.players.length; seat++) {
      const rp = room.players[seat];
      if (!rp || rp.isBot || !rp.connected || !rp.socketId) continue;
      const sock = this.io.sockets.sockets.get(rp.socketId);
      sock?.emit('room:state', this.roomView(room, seat));
    }
  }

  private emitGameStates(room: Room): void {
    const game = room.game;
    if (!game) return;
    const connected = room.players.map((p) => (p ? (p.isBot ? true : p.connected) : false));
    for (let seat = 0; seat < room.players.length; seat++) {
      const rp = room.players[seat];
      if (!rp || rp.isBot || !rp.connected || !rp.socketId) continue;
      const sock = this.io.sockets.sockets.get(rp.socketId);
      if (!sock) continue;
      const view: GamePush = {
        ...serializeGame(game, seat, { connected, gameId: room.id }),
        roomId: room.id,
        advanceAt: room.advanceAt,
        version: room.version,
      };
      sock.emit('game:state', view);
    }
  }

  private broadcastLobby(): void {
    this.io.emit('lobby:rooms', this.lobbyList());
  }

  private sweep(): void {
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      const humans = this.countHumans(room);
      const anyConnected = room.players.some((p) => p && !p.isBot && p.connected);
      if (humans === 0) {
        this.destroyRoom(room, true);
        continue;
      }
      if (!anyConnected && now - room.lastActivity > this.config.roomIdleCleanupMs) {
        this.destroyRoom(room, true);
      }
    }
  }
}

// Re-exported for consumers that only import from rooms.
export type { RoundResultView, FinalResultView };
