import type { Server as IOServer, Socket } from 'socket.io';
import type { AuthService, AuthUser, RequestMeta } from './auth';
import { HttpError, hashSecret, verifySecret } from './auth';
import type { HistoryService, MatchRecordDraft, MatchSeatOwner } from './history';
import { appendReplayEvent, createMatchDraft } from './history';
import type { GameRules, MatchLength, PlayerCount, Tile } from './types';
import { MahjongGame, type FinalResultView, type GameAction, type RoundResultView, type RoundState } from './game';
import { chooseBotAction } from './bot';
import { serializeGame, serializeReplaySnapshot, type GameStateView } from './view';
import { isOrphan, kindOf, roundLabel } from './tiles';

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
  adminUsername: string;
  adminPassword: string;
  sessionDays: number;
  authRateLimitMax: number;
  authRateLimitWindowMs: number;
  loginMaxFailures: number;
  loginLockMs: number;
}

export const DEFAULT_CONFIG: ServerConfig = {
  port: 3001,
  corsOrigin: '',
  botDelayMs: 650,
  resultDelayMs: 15000,
  callTimeoutMs: 15000,
  turnTimeoutMs: 30000,
  reconnectGraceMs: 25000,
  roomIdleCleanupMs: 30 * 60 * 1000,
  sweepIntervalMs: 60 * 1000,
  adminUsername: 'admin',
  adminPassword: '',
  sessionDays: 30,
  authRateLimitMax: 60,
  authRateLimitWindowMs: 60_000,
  loginMaxFailures: 5,
  loginLockMs: 5 * 60_000,
};

export type RoomPhase = 'waiting' | 'playing' | 'finished';

interface RoomPlayer {
  userId: number | null;
  username: string | null;
  name: string;
  isBot: boolean;
  connected: boolean;
  socketId: string | null;
}

interface Spectator {
  userId: number;
  username: string;
  name: string;
  socketId: string | null;
  connected: boolean;
}

export const DEFAULT_THINK_BASE_SECONDS = 10;
export const DEFAULT_THINK_EXTRA_SECONDS = 30;
export const MIN_THINK_BASE_SECONDS = 1;
export const MAX_THINK_BASE_SECONDS = 120;
export const MIN_THINK_EXTRA_SECONDS = 0;
export const MAX_THINK_EXTRA_SECONDS = 300;

interface MatchTimeState {
  enabled: boolean;
  baseMs: number;
  extraMs: number;
  extraRemainingMs: number[];
}

interface TurnClockState {
  seat: number;
  version: number;
  turnStartedAt: number;
  baseDeadline: number;
  extraDeadline: number;
  stage: 'base' | 'extra';
  timers: NodeJS.Timeout[];
}

export interface TimeControlView {
  enabled: boolean;
  active: boolean;
  baseSeconds: number;
  extraSeconds: number;
  activeSeat: number | null;
  stage: 'base' | 'extra' | null;
  serverNow: number;
  baseDeadline: number | null;
  extraDeadline: number | null;
  extraRemaining: number[];
}

interface Room {
  id: string;
  rules: GameRules;
  hostSeat: number;
  players: (RoomPlayer | null)[];
  spectators: Map<number, Spectator>;
  allowSpectators: boolean;
  passwordHash: string | null;
  thinkBaseSeconds: number;
  thinkExtraSeconds: number;
  timeState: MatchTimeState | null;
  turnClock: TurnClockState | null;
  clockDelayTimer: NodeJS.Timeout | null;
  lastSkillActivationId: number;
  animationPauseUntil: number;
  phase: RoomPhase;
  game: MahjongGame | null;
  replay: MatchRecordDraft | null;
  createdAt: number;
  lastActivity: number;
  version: number;
  botSeq: number;
  decisionTimers: Map<number, NodeJS.Timeout>;
  advanceTimer: NodeJS.Timeout | null;
  advanceAt: number | null;
  disconnectTimers: Map<number, NodeJS.Timeout>;
  spectatorDisconnectTimers: Map<number, NodeJS.Timeout>;
}

interface Membership {
  roomId: string;
  role: 'player' | 'spectator';
  seat?: number;
}

export interface RoomPlayerView {
  seat: number;
  name: string;
  isBot: boolean;
  connected: boolean;
  isHost: boolean;
}

export interface SpectatorView {
  name: string;
  connected: boolean;
}

export interface RoomView {
  id: string;
  rules: GameRules;
  hostSeat: number;
  phase: RoomPhase;
  players: (RoomPlayerView | null)[];
  spectators: SpectatorView[];
  spectatorCount: number;
  allowSpectators: boolean;
  hasPassword: boolean;
  thinkBaseSeconds: number;
  thinkExtraSeconds: number;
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
  phase: 'waiting' | 'playing';
  allowSpectators: boolean;
  hasPassword: boolean;
  joinable: boolean;
  spectatorCount: number;
  thinkBaseSeconds: number;
  thinkExtraSeconds: number;
  createdAt: number;
}

export interface GamePush extends GameStateView {
  roomId: string;
  advanceAt: number | null;
  version: number;
  timeControl: TimeControlView;
}

export interface RoomServices {
  auth: AuthService;
  history: HistoryService;
}

type Ack = (res: { ok: boolean; error?: string; [key: string]: unknown }) => void;

const BOT_NAMES = ['小咲', '小和', '千夏', '绫音', '美月', '铃', '枫', '雪'];
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function hasOwn(obj: object, key: number | string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function diffLogs(before: string[], after: string[]): string[] {
  if (after.length === 0) return [];
  if (before.length === 0) return [...after];
  let i = 0;
  while (i < before.length && i < after.length && before[i] === after[i]) i++;
  return after.slice(i);
}

function normalizePasswordInput(raw: unknown, requiredMin = 4): string | null {
  if (raw == null) return null;
  if (typeof raw !== 'string') throw new HttpError(400, '房间密码格式无效');
  if (raw.length === 0) return null;
  if (raw.length < requiredMin || raw.length > 32) throw new HttpError(400, `房间密码需为 ${requiredMin}–32 位`);
  return raw;
}

function parseThinkSeconds(raw: unknown, fallback: number, field: 'base' | 'extra'): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (field === 'base') {
    if (!Number.isInteger(n) || n < MIN_THINK_BASE_SECONDS || n > MAX_THINK_BASE_SECONDS) {
      throw new HttpError(400, `每回合基础思考时间需为 ${MIN_THINK_BASE_SECONDS}–${MAX_THINK_BASE_SECONDS} 秒的整数`);
    }
  } else if (!Number.isInteger(n) || n < MIN_THINK_EXTRA_SECONDS || n > MAX_THINK_EXTRA_SECONDS) {
    throw new HttpError(400, `每人全局额外思考时间需为 ${MIN_THINK_EXTRA_SECONDS}–${MAX_THINK_EXTRA_SECONDS} 秒的整数`);
  }
  return n;
}

export class RoomManager {
  private io: IOServer;
  private config: ServerConfig;
  private auth: AuthService;
  private history: HistoryService;
  private rooms = new Map<string, Room>();
  private memberships = new Map<number, Membership>();
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(io: IOServer, config: ServerConfig, services: RoomServices) {
    this.io = io;
    this.config = config;
    this.auth = services.auth;
    this.history = services.history;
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
  // Identity / logging helpers
  // ------------------------------------------------------------------

  private userOf(socket: Socket): AuthUser {
    const user = socket.data.user as AuthUser | undefined;
    if (!user) throw new HttpError(401, '未登录');
    return user;
  }

  private metaOf(socket: Socket): RequestMeta {
    const ua = socket.handshake.headers['user-agent'];
    const fwd = socket.handshake.headers['x-forwarded-for'];
    const ip =
      typeof fwd === 'string' && fwd.length > 0 ? fwd.split(',')[0].trim() : socket.handshake.address;
    return {
      ip: ip?.slice(0, 64),
      userAgent: typeof ua === 'string' ? ua.slice(0, 255) : undefined,
    };
  }

  private logUser(socket: Socket, action: string, detail?: unknown): void {
    const user = socket.data.user as AuthUser | undefined;
    if (!user) return;
    void this.auth.logBehavior({ userId: user.id, username: user.username, action, detail, ...this.metaOf(socket) });
  }

  private ensureFree(socket: Socket): AuthUser {
    const user = this.userOf(socket);
    if (this.memberships.has(user.id) || socket.data.roomId) {
      throw new HttpError(409, '你已在一个房间中，请先离开');
    }
    return user;
  }

  private bindMembership(socket: Socket, room: Room, membership: Membership): void {
    const user = this.userOf(socket);
    this.memberships.set(user.id, membership);
    socket.data.roomId = room.id;
    socket.data.role = membership.role;
    socket.data.seat = membership.seat;
    socket.join(this.channel(room.id));
  }

  private clearSocketRoom(socket: Socket): void {
    socket.leave(this.channel(String(socket.data.roomId ?? '')));
    socket.data.roomId = undefined;
    socket.data.role = undefined;
    socket.data.seat = undefined;
  }

  // ------------------------------------------------------------------
  // Socket lifecycle
  // ------------------------------------------------------------------

  private handleConnection(socket: Socket): void {
    const user = socket.data.user as AuthUser | undefined;
    if (!user) {
      socket.disconnect(true);
      return;
    }
    this.attachHandlers(socket);

    const membership = this.memberships.get(user.id);
    if (membership) {
      const room = this.rooms.get(membership.roomId);
      if (room) {
        if (membership.role === 'player' && membership.seat != null) {
          const rp = room.players[membership.seat];
          if (rp && rp.userId === user.id) {
            const dt = room.disconnectTimers.get(membership.seat);
            if (dt) clearTimeout(dt);
            room.disconnectTimers.delete(membership.seat);
            rp.connected = true;
            rp.socketId = socket.id;
            socket.data.roomId = room.id;
            socket.data.role = 'player';
            socket.data.seat = membership.seat;
            socket.join(this.channel(room.id));
            this.emitRoomState(room);
            this.emitGameStates(room);
            this.broadcastLobby();
            socket.emit('lobby:rooms', this.lobbyList());
            return;
          }
        } else if (membership.role === 'spectator') {
          const sp = room.spectators.get(user.id);
          if (sp) {
            const dt = room.spectatorDisconnectTimers.get(user.id);
            if (dt) clearTimeout(dt);
            room.spectatorDisconnectTimers.delete(user.id);
            sp.connected = true;
            sp.socketId = socket.id;
            socket.data.roomId = room.id;
            socket.data.role = 'spectator';
            socket.data.seat = undefined;
            socket.join(this.channel(room.id));
            this.emitRoomState(room);
            this.emitGameStates(room);
            socket.emit('lobby:rooms', this.lobbyList());
            return;
          }
        }
      }
      this.memberships.delete(user.id);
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
      this.safeAck(ack, () => this.createRoom(socket, payload, false));
    });

    socket.on('room:join', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.joinRoom(socket, payload));
    });

    socket.on('room:quickStart', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.createRoom(socket, payload, true));
    });

    socket.on('room:quickJoin', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.quickJoin(socket, payload));
    });

    socket.on('room:spectate', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.spectateRoom(socket, payload));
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

    socket.on('room:updateSettings', (payload: unknown, ack?: Ack) => {
      this.safeAck(ack, () => this.updateSettings(socket, payload));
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
    } catch (err) {
      const message = err instanceof Error ? err.message : '服务器内部错误';
      if (!(err instanceof HttpError)) {
        // eslint-disable-next-line no-console
        console.error('[room-handler] unexpected error:', err);
      }
      ack?.({ ok: false, error: message });
    }
  }

  // ------------------------------------------------------------------
  // Room creation / lobby / joining
  // ------------------------------------------------------------------

  private newRoomId(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let id = '';
      for (let i = 0; i < 6; i++) id += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
      if (!this.rooms.has(id)) return id;
    }
    return `R${Date.now().toString(36).toUpperCase().slice(-5)}`;
  }

  private parseRules(payload: Record<string, unknown>): GameRules {
    const pc = Number(payload.playerCount);
    if (pc !== 3 && pc !== 4) throw new HttpError(400, '人数只能是 3 人或 4 人');
    const len = payload.length;
    if (len !== 'east' && len !== 'south') throw new HttpError(400, '场次只能是东风战或半庄战');
    const rules: GameRules = { playerCount: pc as PlayerCount, length: len as MatchLength };
    if (payload.skillMode === true) {
      rules.skillMode = true;
      if (payload.showSkillsAtStart === false) rules.showSkillsAtStart = false;
    }
    return rules;
  }

  private makeRoom(socket: Socket, payload: unknown, quickStart: boolean): Room {
    const user = this.ensureFree(socket);
    if (!payload || typeof payload !== 'object') throw new HttpError(400, '请求参数无效');
    const p = payload as Record<string, unknown>;
    const rules = this.parseRules(p);
    const password = normalizePasswordInput(p.password);
    const allowSpectators = p.allowSpectators !== false;
    const thinkBaseSeconds = parseThinkSeconds(p.thinkBaseSeconds, DEFAULT_THINK_BASE_SECONDS, 'base');
    const thinkExtraSeconds = parseThinkSeconds(p.thinkExtraSeconds, DEFAULT_THINK_EXTRA_SECONDS, 'extra');
    const id = this.newRoomId();
    const room: Room = {
      id,
      rules,
      hostSeat: 0,
      players: new Array<RoomPlayer | null>(rules.playerCount).fill(null),
      spectators: new Map(),
      allowSpectators,
      passwordHash: password ? hashSecret(password) : null,
      thinkBaseSeconds,
      thinkExtraSeconds,
      timeState: null,
      turnClock: null,
      clockDelayTimer: null,
      lastSkillActivationId: 0,
      animationPauseUntil: 0,
      phase: 'waiting',
      game: null,
      replay: null,
      createdAt: Date.now(),
      lastActivity: Date.now(),
      version: 0,
      botSeq: 0,
      decisionTimers: new Map(),
      advanceTimer: null,
      advanceAt: null,
      disconnectTimers: new Map(),
      spectatorDisconnectTimers: new Map(),
    };
    room.players[0] = {
      userId: user.id,
      username: user.username,
      name: user.nickname,
      isBot: false,
      connected: true,
      socketId: socket.id,
    };
    room.hostSeat = 0;
    this.rooms.set(id, room);
    this.bindMembership(socket, room, { roomId: id, role: 'player', seat: 0 });
    this.logUser(socket, quickStart ? 'room_quick_start' : 'room_create', {
      roomId: id,
      rules,
      hasPassword: Boolean(room.passwordHash),
      allowSpectators,
      thinkBaseSeconds: room.thinkBaseSeconds,
      thinkExtraSeconds: room.thinkExtraSeconds,
    });
    this.emitRoomState(room);
    this.emitGameStates(room);
    this.broadcastLobby();
    return room;
  }

  private createRoom(socket: Socket, payload: unknown, quickStart: boolean) {
    const room = this.makeRoom(socket, payload, quickStart);
    if (quickStart) {
      this.fillWithBots(room);
      this.startGameInternal(room);
      this.logUser(socket, 'room_start', { roomId: room.id, autoFilled: true });
    }
    return { ok: true, roomId: room.id };
  }

  private joinRoomCore(socket: Socket, room: Room, password: unknown): { ok: true; roomId: string } {
    const user = this.userOf(socket);
    if (room.game) {
      this.logUser(socket, 'room_join_failed', { roomId: room.id, reason: 'already_started' });
      throw new HttpError(409, '对局已经开始，无法作为玩家加入');
    }
    if (room.passwordHash) {
      const pw = typeof password === 'string' ? password : '';
      if (!verifySecret(pw, room.passwordHash)) {
        this.logUser(socket, 'room_join_failed', { roomId: room.id, reason: 'bad_password' });
        throw new HttpError(403, '房间密码错误');
      }
    }
    const seat = room.players.findIndex((x) => x === null);
    if (seat < 0) {
      this.logUser(socket, 'room_join_failed', { roomId: room.id, reason: 'full' });
      throw new HttpError(409, '房间已满');
    }
    room.players[seat] = {
      userId: user.id,
      username: user.username,
      name: user.nickname,
      isBot: false,
      connected: true,
      socketId: socket.id,
    };
    if (room.hostSeat < 0) room.hostSeat = seat;
    this.bindMembership(socket, room, { roomId: room.id, role: 'player', seat });
    room.lastActivity = Date.now();
    this.logUser(socket, 'room_join', { roomId: room.id, seat });
    this.emitRoomState(room);
    this.emitGameStates(room);
    this.broadcastLobby();
    return { ok: true, roomId: room.id };
  }

  private joinRoom(socket: Socket, payload: unknown) {
    this.ensureFree(socket);
    if (!payload || typeof payload !== 'object') throw new HttpError(400, '请求参数无效');
    const p = payload as Record<string, unknown>;
    const roomId = String(p.roomId ?? '').trim().toUpperCase();
    const room = this.rooms.get(roomId);
    if (!room) {
      this.logUser(socket, 'room_join_failed', { roomId, reason: 'not_found' });
      throw new HttpError(404, '房间不存在');
    }
    return this.joinRoomCore(socket, room, p.password);
  }

  private quickJoin(socket: Socket, payload: unknown) {
    const user = this.ensureFree(socket);
    const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
    const filterPlayers = p.playerCount === 3 || p.playerCount === 4 ? Number(p.playerCount) : null;
    const filterLength = p.length === 'east' || p.length === 'south' ? String(p.length) : null;
    const candidates = [...this.rooms.values()].filter((room) => {
      if (room.phase !== 'waiting' || room.game) return false;
      if (room.passwordHash) return false;
      if (room.players.every((x) => x !== null)) return false;
      if (filterPlayers != null && room.rules.playerCount !== filterPlayers) return false;
      if (filterLength != null && room.rules.length !== filterLength) return false;
      return true;
    });
    candidates.sort((a, b) => {
      const oa = a.players.filter(Boolean).length;
      const ob = b.players.filter(Boolean).length;
      if (oa !== ob) return ob - oa;
      return a.createdAt - b.createdAt;
    });
    const room = candidates[0];
    if (!room) {
      this.logUser(socket, 'room_quick_join_failed', {
        userId: user.id,
        playerCount: filterPlayers,
        length: filterLength,
      });
      throw new HttpError(404, '没有可一键加入的等待中房间（带密码或已满的房间不会自动加入）');
    }
    const res = this.joinRoomCore(socket, room, undefined);
    this.logUser(socket, 'room_quick_join', { roomId: room.id, seat: this.memberships.get(user.id)?.seat });
    return res;
  }

  private spectateRoom(socket: Socket, payload: unknown) {
    const user = this.ensureFree(socket);
    if (!payload || typeof payload !== 'object') throw new HttpError(400, '请求参数无效');
    const p = payload as Record<string, unknown>;
    const roomId = String(p.roomId ?? '').trim().toUpperCase();
    const room = this.rooms.get(roomId);
    if (!room) {
      this.logUser(socket, 'spectator_join_failed', { roomId, reason: 'not_found' });
      throw new HttpError(404, '房间不存在');
    }
    if (!room.allowSpectators) {
      this.logUser(socket, 'spectator_join_failed', { roomId, reason: 'disabled' });
      throw new HttpError(403, '该房间未开启观战');
    }
    if (room.passwordHash) {
      const pw = typeof p.password === 'string' ? p.password : '';
      if (!verifySecret(pw, room.passwordHash)) {
        this.logUser(socket, 'spectator_join_failed', { roomId, reason: 'bad_password' });
        throw new HttpError(403, '房间密码错误');
      }
    }
    const sp: Spectator = {
      userId: user.id,
      username: user.username,
      name: user.nickname,
      socketId: socket.id,
      connected: true,
    };
    room.spectators.set(user.id, sp);
    this.bindMembership(socket, room, { roomId: room.id, role: 'spectator' });
    socket.data.seat = undefined;
    room.lastActivity = Date.now();
    this.logUser(socket, 'spectator_join', { roomId: room.id });
    this.emitRoomState(room);
    this.emitGameStates(room);
    this.broadcastLobby();
    return { ok: true, roomId: room.id };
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
      userId: null,
      username: null,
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

  // ------------------------------------------------------------------
  // Host operations
  // ------------------------------------------------------------------

  private requireHost(socket: Socket, payload: unknown): { room: Room; rp: RoomPlayer; user: AuthUser; seat: number } {
    const user = this.userOf(socket);
    if (!payload || typeof payload !== 'object') throw new HttpError(400, '请求参数无效');
    const roomId = String((payload as Record<string, unknown>).roomId ?? socket.data.roomId ?? '').toUpperCase();
    const room = this.rooms.get(roomId);
    if (!room) throw new HttpError(404, '房间不存在');
    if (socket.data.role !== 'player') throw new HttpError(403, '观战者不能执行此操作');
    const seat = socket.data.seat as number | undefined;
    if (socket.data.roomId !== room.id || seat == null) throw new HttpError(403, '你不在该房间中');
    const rp = room.players[seat];
    if (!rp || rp.socketId !== socket.id || rp.userId !== user.id) throw new HttpError(409, '座位信息已失效');
    if (room.hostSeat !== seat) throw new HttpError(403, '只有房主可以执行此操作');
    return { room, rp, user, seat };
  }

  private addBot(socket: Socket, payload: unknown) {
    const { room } = this.requireHost(socket, payload);
    if (room.game) throw new HttpError(409, '对局已经开始');
    const seat = room.players.findIndex((x) => x === null);
    if (seat < 0) throw new HttpError(409, '房间已满');
    this.createBotPlayer(room, seat);
    room.lastActivity = Date.now();
    this.logUser(socket, 'room_add_bot', { roomId: room.id, seat });
    this.emitRoomState(room);
    this.broadcastLobby();
    return { ok: true, seat };
  }

  private removeBot(socket: Socket, payload: unknown) {
    const { room } = this.requireHost(socket, payload);
    if (room.game) throw new HttpError(409, '对局已经开始');
    const seat = Number((payload as Record<string, unknown>).seat);
    const rp = Number.isInteger(seat) ? room.players[seat] : null;
    if (!rp || !rp.isBot) throw new HttpError(400, '该座位没有电脑玩家');
    room.players[seat] = null;
    room.lastActivity = Date.now();
    this.logUser(socket, 'room_remove_bot', { roomId: room.id, seat });
    this.emitRoomState(room);
    this.broadcastLobby();
    return { ok: true };
  }

  private startGame(socket: Socket, payload: unknown) {
    const { room } = this.requireHost(socket, payload);
    if (room.game) throw new HttpError(409, '对局已经开始');
    if (room.phase !== 'waiting') throw new HttpError(409, '当前无法开始对局');
    this.fillWithBots(room);
    this.startGameInternal(room);
    this.logUser(socket, 'room_start', { roomId: room.id });
    return { ok: true, roomId: room.id };
  }

  private makeOwners(room: Room): MatchSeatOwner[] {
    return room.players.map((p, seat) => ({
      seat,
      userId: p?.userId ?? null,
      username: p?.username ?? null,
      name: p?.name ?? `座位${seat + 1}`,
      isBot: p?.isBot ?? true,
    }));
  }

  private startGameInternal(room: Room): void {
    const seats = room.players;
    if (seats.some((p) => p === null)) throw new HttpError(409, '座位未满');
    const players = seats.map((p) => ({ name: p!.name, isBot: p!.isBot }));
    const game = new MahjongGame(room.rules, players);
    room.game = game;
    room.phase = 'playing';
    const owners = this.makeOwners(room);
    room.replay = createMatchDraft(room.id, room.rules, owners, new Date());
    appendReplayEvent(room.replay, {
      roundWind: null,
      handNumber: null,
      honba: null,
      type: 'matchStart',
      seat: null,
      summary: `对局开始 · ${room.rules.playerCount === 4 ? '四人' : '三人'}${room.rules.length === 'east' ? '东风战' : '半庄战'}`,
      payload: { rules: room.rules, players: owners.map((o) => ({ seat: o.seat, name: o.name, isBot: o.isBot })) },
    });
    this.resetMatchClock(room);
    game.startMatch();
    this.afterTransition(room);
  }

  private rematch(socket: Socket, payload: unknown) {
    const { room, user } = this.requireHost(socket, payload);
    const game = room.game;
    if (!game || !game.finalResult) throw new HttpError(409, '对局尚未结束');
    const owners = this.makeOwners(room);
    room.replay = createMatchDraft(room.id, room.rules, owners, new Date());
    appendReplayEvent(room.replay, {
      roundWind: null,
      handNumber: null,
      honba: null,
      type: 'matchStart',
      seat: null,
      summary: `再来一局 · ${room.rules.playerCount === 4 ? '四人' : '三人'}${room.rules.length === 'east' ? '东风战' : '半庄战'}`,
      payload: { rules: room.rules, rematch: true, players: owners.map((o) => ({ seat: o.seat, name: o.name, isBot: o.isBot })) },
    });
    game.resetMatch();
    room.phase = 'playing';
    room.lastActivity = Date.now();
    this.resetMatchClock(room);
    this.logUser(socket, 'room_rematch', { roomId: room.id });
    void user;
    this.afterTransition(room);
    return { ok: true };
  }

  // ------------------------------------------------------------------
  // Think-time control (multi-human rooms: base + per-player global extra pool)
  // ------------------------------------------------------------------

  private resetMatchClock(room: Room): void {
    this.clearTurnClock(room);
    room.lastSkillActivationId = 0;
    room.animationPauseUntil = 0;
    const n = room.rules.playerCount;
    const humanSeats = new Set<number>();
    room.players.forEach((p, seat) => {
      if (p && !p.isBot) humanSeats.add(seat);
    });
    const enabled = humanSeats.size >= 2;
    const extraMs = room.thinkExtraSeconds * 1000;
    room.timeState = {
      enabled,
      baseMs: room.thinkBaseSeconds * 1000,
      extraMs,
      extraRemainingMs: Array.from({ length: n }, (_, seat) => (enabled && humanSeats.has(seat) ? extraMs : 0)),
    };
  }

  private clearClockDelay(room: Room): void {
    if (room.clockDelayTimer) clearTimeout(room.clockDelayTimer);
    room.clockDelayTimer = null;
  }

  private clearTurnClock(room: Room): void {
    const clock = room.turnClock;
    if (clock) {
      for (const t of clock.timers) clearTimeout(t);
    }
    room.turnClock = null;
    this.clearClockDelay(room);
  }

  private syncSkillActivation(room: Room): void {
    const act = room.game?.round?.skillActivation;
    if (!act) return;
    if (act.id === room.lastSkillActivationId) return;
    room.lastSkillActivationId = act.id;
    // Include a small network/client buffer so the think timer never starts before the animation finishes.
    const duration = Math.max(0, act.durationMs || 0) + 200;
    if (duration > 0) room.animationPauseUntil = Math.max(room.animationPauseUntil, Date.now() + duration);
  }

  private timeControlView(room: Room): TimeControlView {
    const ts = room.timeState;
    const clock = room.turnClock;
    const game = room.game;
    const n = room.rules.playerCount;
    const enabled = Boolean(ts?.enabled);
    const active = Boolean(
      enabled &&
        clock &&
        game &&
        game.round &&
        game.round.phase === 'discard' &&
        game.round.turn === clock.seat &&
        room.version === clock.version,
    );
    const now = Date.now();
    const stage: 'base' | 'extra' | null = active && clock ? (now >= clock.baseDeadline ? 'extra' : 'base') : null;
    return {
      enabled,
      active,
      baseSeconds: room.thinkBaseSeconds,
      extraSeconds: room.thinkExtraSeconds,
      activeSeat: active && clock ? clock.seat : null,
      stage,
      serverNow: now,
      baseDeadline: active && clock ? clock.baseDeadline : null,
      extraDeadline: active && clock ? clock.extraDeadline : null,
      extraRemaining: (ts?.extraRemainingMs ?? new Array<number>(n).fill(0)).slice(0, n),
    };
  }

  private startTurnClock(room: Room, seat: number, version: number): void {
    const ts = room.timeState;
    const game = room.game;
    if (!ts?.enabled || !game) return;
    this.clearTurnClock(room);
    const now = Date.now();
    const extraLeft = Math.max(0, ts.extraRemainingMs[seat] ?? 0);
    const baseDeadline = now + ts.baseMs;
    const extraDeadline = baseDeadline + extraLeft;
    const clock: TurnClockState = {
      seat,
      version,
      turnStartedAt: now,
      baseDeadline,
      extraDeadline,
      stage: 'base',
      timers: [],
    };
    const baseTimer = setTimeout(() => {
      if (room.version !== version || room.turnClock !== clock) return;
      const cur = game.round;
      if (!cur || cur.phase !== 'discard' || cur.turn !== seat) return;
      clock.stage = 'extra';
      this.emitGameStates(room);
    }, ts.baseMs);
    const hardTimer = setTimeout(() => {
      if (room.version !== version || room.turnClock !== clock) return;
      const cur = game.round;
      if (!cur || cur.phase !== 'discard' || cur.turn !== seat) return;
      ts.extraRemainingMs[seat] = 0;
      this.autoDiscard(room, seat, 'timeout');
    }, ts.baseMs + extraLeft);
    baseTimer.unref?.();
    hardTimer.unref?.();
    clock.timers = [baseTimer, hardTimer];
    room.turnClock = clock;
  }

  private consumeExtraTime(room: Room, seat: number): void {
    const ts = room.timeState;
    const clock = room.turnClock;
    if (!ts?.enabled || !clock || clock.seat !== seat) return;
    const over = Date.now() - clock.baseDeadline;
    if (over > 0) {
      ts.extraRemainingMs[seat] = Math.max(0, ts.extraRemainingMs[seat] - over);
    }
  }

  private updateSettings(socket: Socket, payload: unknown) {
    const { room } = this.requireHost(socket, payload);
    if (room.game) throw new HttpError(409, '对局开始后不能修改房间设置');
    const p = payload as Record<string, unknown>;
    let allowChanged: boolean | null = null;
    let showSkillsChanged: boolean | null = null;
    let passwordChanged = false;
    const nextBase = parseThinkSeconds(p.thinkBaseSeconds, room.thinkBaseSeconds, 'base');
    const nextExtra = parseThinkSeconds(p.thinkExtraSeconds, room.thinkExtraSeconds, 'extra');
    const thinkChanged = nextBase !== room.thinkBaseSeconds || nextExtra !== room.thinkExtraSeconds;
    let nextAllow = room.allowSpectators;
    if (typeof p.allowSpectators === 'boolean') {
      nextAllow = p.allowSpectators;
      allowChanged = nextAllow !== room.allowSpectators;
    }
    let nextPasswordHash = room.passwordHash;
    if (Object.prototype.hasOwnProperty.call(p, 'password')) {
      const pw = normalizePasswordInput(p.password);
      nextPasswordHash = pw ? hashSecret(pw) : null;
      passwordChanged = true;
    }
    room.allowSpectators = nextAllow;
    room.passwordHash = nextPasswordHash;
    room.thinkBaseSeconds = nextBase;
    room.thinkExtraSeconds = nextExtra;
    if (room.rules.skillMode && typeof p.showSkillsAtStart === 'boolean') {
      const nextShow = p.showSkillsAtStart;
      const prevShow = room.rules.showSkillsAtStart !== false;
      if (nextShow !== prevShow) {
        showSkillsChanged = nextShow;
        const nextRules: GameRules = { ...room.rules };
        if (nextShow) delete nextRules.showSkillsAtStart;
        else nextRules.showSkillsAtStart = false;
        room.rules = nextRules;
      }
    }
    room.lastActivity = Date.now();
    this.logUser(socket, 'room_settings_updated', {
      roomId: room.id,
      allowSpectators: room.allowSpectators,
      allowChanged,
      showSkillsChanged,
      showSkillsAtStart: room.rules.showSkillsAtStart !== false,
      passwordChanged,
      hasPassword: Boolean(room.passwordHash),
      thinkBaseSeconds: room.thinkBaseSeconds,
      thinkExtraSeconds: room.thinkExtraSeconds,
      thinkChanged,
    });
    if (!room.allowSpectators && room.spectators.size > 0) {
      this.kickAllSpectators(room, '房主已关闭观战');
    }
    this.emitRoomState(room);
    this.emitGameStates(room);
    this.broadcastLobby();
    return { ok: true };
  }

  // ------------------------------------------------------------------
  // Leaving / disconnect / spectators
  // ------------------------------------------------------------------

  private leaveRoom(socket: Socket, _payload: unknown) {
    const user = this.userOf(socket);
    const membership = this.memberships.get(user.id);
    if (!membership || socket.data.roomId !== membership.roomId) {
      this.clearSocketRoom(socket);
      return { ok: true };
    }
    const room = this.rooms.get(membership.roomId);
    if (!room) {
      this.memberships.delete(user.id);
      this.clearSocketRoom(socket);
      return { ok: true };
    }
    if (membership.role === 'spectator') {
      this.logUser(socket, 'spectator_leave', { roomId: room.id });
      this.removeSpectator(room, user.id, 'leave', false);
      return { ok: true };
    }
    this.logUser(socket, 'room_leave', { roomId: room.id, seat: membership.seat });
    this.removeHumanSeat(room, membership.seat!, socket.id);
    return { ok: true };
  }

  private onDisconnect(socket: Socket): void {
    const user = socket.data.user as AuthUser | undefined;
    if (!user) return;
    const membership = this.memberships.get(user.id);
    if (!membership) return;
    const room = this.rooms.get(membership.roomId);
    if (!room) {
      this.memberships.delete(user.id);
      return;
    }

    if (membership.role === 'spectator') {
      const sp = room.spectators.get(user.id);
      if (!sp || sp.socketId !== socket.id) return;
      sp.socketId = null;
      sp.connected = false;
      room.lastActivity = Date.now();
      this.emitRoomState(room);
      this.emitGameStates(room);
      const existing = room.spectatorDisconnectTimers.get(user.id);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        room.spectatorDisconnectTimers.delete(user.id);
        const cur = room.spectators.get(user.id);
        if (cur && !cur.connected && cur.socketId === null && this.rooms.has(room.id)) {
          this.removeSpectator(room, user.id, 'timeout', false);
        }
      }, this.config.reconnectGraceMs);
      timer.unref?.();
      room.spectatorDisconnectTimers.set(user.id, timer);
      return;
    }

    const seat = membership.seat;
    if (seat == null) return;
    const rp = room.players[seat];
    if (!rp || rp.isBot || rp.socketId !== socket.id) return;
    rp.socketId = null;
    rp.connected = false;
    room.lastActivity = Date.now();

    if (!room.game) {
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

  private removeSpectator(
    room: Room,
    userId: number,
    reason: 'leave' | 'timeout' | 'disabled' | 'closed',
    notifySocket: boolean,
    skipEmit = false,
  ): void {
    const sp = room.spectators.get(userId);
    const dt = room.spectatorDisconnectTimers.get(userId);
    if (dt) clearTimeout(dt);
    room.spectatorDisconnectTimers.delete(userId);
    const mem = this.memberships.get(userId);
    if (mem && mem.roomId === room.id && mem.role === 'spectator') this.memberships.delete(userId);
    if (sp?.socketId) {
      const sock = this.io.sockets.sockets.get(sp.socketId);
      if (sock) {
        sock.leave(this.channel(room.id));
        if (sock.data.roomId === room.id) this.clearSocketRoom(sock);
        if (notifySocket) {
          sock.emit('room:kicked', {
            reason:
              reason === 'disabled'
                ? '房主已关闭观战'
                : reason === 'closed'
                  ? '房间已关闭'
                  : reason === 'timeout'
                    ? '观战连接超时'
                    : '已退出观战',
          });
        }
      }
    }
    room.spectators.delete(userId);
    if (!skipEmit) {
      this.emitRoomState(room);
      this.emitGameStates(room);
      this.broadcastLobby();
    }
  }

  private kickAllSpectators(room: Room, reasonText: string): void {
    const ids = [...room.spectators.keys()];
    for (const userId of ids) {
      const sp = room.spectators.get(userId);
      const dt = room.spectatorDisconnectTimers.get(userId);
      if (dt) clearTimeout(dt);
      room.spectatorDisconnectTimers.delete(userId);
      const mem = this.memberships.get(userId);
      if (mem && mem.roomId === room.id && mem.role === 'spectator') this.memberships.delete(userId);
      if (sp?.socketId) {
        const sock = this.io.sockets.sockets.get(sp.socketId);
        if (sock) {
          sock.leave(this.channel(room.id));
          if (sock.data.roomId === room.id) this.clearSocketRoom(sock);
          sock.emit('room:kicked', { reason: reasonText });
        }
      }
      room.spectators.delete(userId);
    }
  }

  /**
   * Removes a human from a seat.
   * - Waiting rooms: the seat becomes empty.
   * - Active / finished games with other humans: the seat is converted to a bot so the game continues.
   * - If no humans remain, the room is destroyed.
   */
  private removeHumanSeat(room: Room, seat: number, expectedSocketId: string | null, forcedWaitingRemoval = false): void {
    const rp = room.players[seat];
    if (!rp || rp.isBot) return;
    if (expectedSocketId !== null && rp.socketId !== expectedSocketId) return;

    const dt = room.disconnectTimers.get(seat);
    if (dt) clearTimeout(dt);
    room.disconnectTimers.delete(seat);

    if (rp.userId != null) {
      const mem = this.memberships.get(rp.userId);
      if (mem && mem.roomId === room.id && mem.role === 'player') this.memberships.delete(rp.userId);
    }
    if (rp.socketId) {
      const sock = this.io.sockets.sockets.get(rp.socketId);
      if (sock) {
        sock.leave(this.channel(room.id));
        if (sock.data.roomId === room.id) this.clearSocketRoom(sock);
      }
    }

    const inGame = Boolean(room.game);
    if (!inGame) {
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

    const newName = rp.name.startsWith('电脑·') ? rp.name : `电脑·${rp.name}`;
    room.players[seat] = {
      userId: null,
      username: null,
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
    void forcedWaitingRemoval;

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
    this.clearTurnClock(room);
    if (room.advanceTimer) clearTimeout(room.advanceTimer);
    room.advanceTimer = null;
    room.advanceAt = null;
    for (const t of room.disconnectTimers.values()) clearTimeout(t);
    room.disconnectTimers.clear();
    this.kickAllSpectators(room, '房间已关闭');

    for (const rp of room.players) {
      if (!rp) continue;
      if (rp.userId != null) {
        const mem = this.memberships.get(rp.userId);
        if (mem && mem.roomId === room.id) this.memberships.delete(rp.userId);
      }
      if (rp.socketId) {
        const sock = this.io.sockets.sockets.get(rp.socketId);
        if (sock) {
          sock.leave(this.channel(room.id));
          if (sock.data.roomId === room.id) this.clearSocketRoom(sock);
        }
      }
    }
    this.rooms.delete(room.id);
    if (!silent) this.broadcastLobby();
  }

  // ------------------------------------------------------------------
  // Game actions, bots, timers
  // ------------------------------------------------------------------

  private parseAction(raw: unknown): GameAction | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    switch (o.type) {
      case 'discard':
        return typeof o.tile === 'string' ? { type: 'discard', tile: o.tile, riichi: Boolean(o.riichi) } : null;
      case 'tsumo': {
        const action: Extract<GameAction, { type: 'tsumo' }> = { type: 'tsumo' };
        if (Number.isInteger(o.winCandidate)) action.winCandidate = Number(o.winCandidate);
        return action;
      }
      case 'ankan':
        return Number.isInteger(o.kind) ? { type: 'ankan', kind: Number(o.kind) } : null;
      case 'kakan':
        return Number.isInteger(o.kind) ? { type: 'kakan', kind: Number(o.kind) } : null;
      case 'kita':
        return { type: 'kita' };
      case 'kyushu':
        return { type: 'kyushu' };
      case 'call': {
        if (typeof o.optionId !== 'string') return null;
        const action: Extract<GameAction, { type: 'call' }> = { type: 'call', optionId: o.optionId };
        if (Number.isInteger(o.winCandidate)) action.winCandidate = Number(o.winCandidate);
        return action;
      }
      case 'pass':
        return { type: 'pass' };
      case 'placeWall':
        return typeof o.tile === 'string' ? { type: 'placeWall', tile: o.tile } : null;
      case 'skillChoice': {
        if (typeof o.promptId !== 'string') return null;
        const action: Extract<GameAction, { type: 'skillChoice' }> = { type: 'skillChoice', promptId: o.promptId };
        if (typeof o.choice === 'string') action.choice = o.choice;
        if (Array.isArray(o.tiles) && o.tiles.every((t) => typeof t === 'string')) action.tiles = o.tiles as string[];
        return action;
      }
      case 'ready':
        return { type: 'ready' };
      default:
        return null;
    }
  }

  private onGameAction(socket: Socket, payload: unknown) {
    if (!payload || typeof payload !== 'object') throw new HttpError(400, '请求参数无效');
    const action = this.parseAction((payload as Record<string, unknown>).action);
    if (!action) throw new HttpError(400, '无效的游戏操作');

    const user = this.userOf(socket);
    const membership = this.memberships.get(user.id);
    if (!membership || membership.role !== 'player' || socket.data.role !== 'player') {
      throw new HttpError(403, '观战者不能操作牌局');
    }
    const room = this.rooms.get(membership.roomId);
    if (!room || !room.game) throw new HttpError(404, '对局不存在');
    const seat = membership.seat as number;
    const rp = room.players[seat];
    if (!rp || rp.socketId !== socket.id) throw new HttpError(409, '座位信息已失效');
    const game = room.game;
    if (game.finalResult) throw new HttpError(409, '对局已结束');

    const rBefore = game.round;
    const beforeCtx = {
      roundWind: rBefore?.roundWind ?? null,
      handNumber: rBefore?.handNumber ?? null,
      honba: rBefore?.honba ?? null,
      logs: rBefore ? [...rBefore.logs] : [],
    };
    const result = game.act(seat, action);
    if (!result.ok) return { ok: false, error: result.error ?? '操作失败' };
    this.consumeExtraTime(room, seat);

    this.recordReplayAction(room, seat, action, beforeCtx, Boolean(result.changed));
    this.logUser(socket, `game_${action.type}`, {
      roomId: room.id,
      round: beforeCtx.roundWind != null ? roundLabel(beforeCtx.roundWind, beforeCtx.handNumber ?? 1) : null,
      action: action.type === 'call' ? { type: 'call', optionId: action.optionId } : action,
    });

    if (action.type === 'ready') {
      if (result.advanced) this.afterTransition(room);
      else this.emitGameStates(room);
      return { ok: true };
    }
    if (result.changed) this.afterTransition(room);
    else this.emitGameStates(room);
    return { ok: true };
  }

  private applyAction(room: Room, seat: number, action: GameAction, source: 'bot' | 'timeout'): boolean {
    const game = room.game;
    if (!game) return false;
    const rBefore = game.round;
    const beforeCtx = {
      roundWind: rBefore?.roundWind ?? null,
      handNumber: rBefore?.handNumber ?? null,
      honba: rBefore?.honba ?? null,
      logs: rBefore ? [...rBefore.logs] : [],
    };
    const res = game.act(seat, action);
    if (!res.ok) return false;
    if (source === 'timeout') {
      const rp = room.players[seat];
      if (rp && !rp.isBot && rp.userId != null) {
        void this.auth.logBehavior({
          userId: rp.userId,
          username: rp.username,
          action: 'turn_timeout',
          detail: {
            roomId: room.id,
            seat,
            round: beforeCtx.roundWind != null ? roundLabel(beforeCtx.roundWind, beforeCtx.handNumber ?? 1) : null,
            autoAction: action.type,
          },
        });
      }
    }
    this.recordReplayAction(room, seat, action, beforeCtx, Boolean(res.changed));
    if (res.changed) this.afterTransition(room);
    else this.emitGameStates(room);
    return true;
  }

  private autoDiscard(room: Room, seat: number, source: 'timeout'): void {
    const game = room.game;
    if (!game) return;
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
    this.applyAction(room, seat, { type: 'discard', tile }, source);
  }

  private afterTransition(room: Room): void {
    room.version += 1;
    this.clearDecisionTimers(room);
    this.clearTurnClock(room);
    if (room.advanceTimer) clearTimeout(room.advanceTimer);
    room.advanceTimer = null;
    room.advanceAt = null;

    const game = room.game;
    room.phase = game ? (game.finalResult ? 'finished' : 'playing') : 'waiting';
    room.lastActivity = Date.now();

    if (game && game.round && game.round.phase === 'ended' && !game.finalResult) {
      room.advanceAt = Date.now() + this.config.resultDelayMs;
    }

    this.recordTransition(room);
    this.syncSkillActivation(room);
    // Drive before emitting so the active turn clock (think time) is included in the pushed state.
    if (room.phase === 'playing' && game) this.drive(room);
    this.emitRoomState(room);
    this.emitGameStates(room);
    this.broadcastLobby();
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
    const pauseRemaining = Math.max(0, room.animationPauseUntil - Date.now());

    if (r.phase === 'prompt') {
      const prompt = r.prompt;
      if (!prompt) return;
      const seat = prompt.seat;
      const rp = room.players[seat];
      if (rp?.isBot) {
        this.scheduleDecision(room, seat, botDelay, () => {
          if (room.version !== version) return;
          const cur = game.round;
          if (!cur || cur.phase !== 'prompt' || !cur.prompt || cur.prompt.seat !== seat) return;
          this.applyAction(room, seat, chooseBotAction(game, seat), 'bot');
        });
      } else {
        this.scheduleDecision(room, seat, this.config.callTimeoutMs + pauseRemaining, () => {
          if (room.version !== version) return;
          const cur = game.round;
          if (!cur || cur.phase !== 'prompt' || !cur.prompt || cur.prompt.seat !== seat) return;
          const action = game.getTimeoutSkillAction(seat);
          if (action) this.applyAction(room, seat, action, 'timeout');
        });
      }
      return;
    }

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
            this.applyAction(room, seat, chooseBotAction(game, seat), 'bot');
          });
        } else {
          this.scheduleDecision(room, seat, this.config.callTimeoutMs + pauseRemaining, () => {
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
        this.applyAction(room, seat, chooseBotAction(game, seat), 'bot');
      });
    } else if (room.timeState?.enabled) {
      // Multi-human rooms: base think time + per-player global extra time pool.
      // Skill animation time is a grace period before the think clock starts, so it never consumes think time.
      if (pauseRemaining > 0) {
        this.clearClockDelay(room);
        const timer = setTimeout(() => {
          room.clockDelayTimer = null;
          if (room.version !== version) return;
          const cur = game.round;
          if (!cur || cur.phase !== 'discard' || cur.turn !== seat) return;
          this.startTurnClock(room, seat, version);
          this.emitGameStates(room);
        }, pauseRemaining);
        timer.unref?.();
        room.clockDelayTimer = timer;
      } else {
        this.startTurnClock(room, seat, version);
      }
    } else {
      // Solo / human-vs-bots rooms: generous soft auto-discard without consuming extra time.
      this.scheduleDecision(room, seat, this.config.turnTimeoutMs + pauseRemaining, () => {
        if (room.version !== version) return;
        const cur = game.round;
        if (!cur || cur.phase !== 'discard' || cur.turn !== seat) return;
        this.autoDiscard(room, seat, 'timeout');
      });
    }
  }

  private kindOfTile(tile: Tile): number {
    return kindOf(tile);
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
  // Replay recording & persistence
  // ------------------------------------------------------------------

  private recordReplayAction(
    room: Room,
    seat: number,
    action: GameAction,
    before: { roundWind: number | null; handNumber: number | null; honba: number | null; logs: string[] },
    changed: boolean,
  ): void {
    const draft = room.replay;
    const game = room.game;
    if (!draft || !game) return;
    const playerName = game.players[seat]?.name ?? `座位${seat + 1}`;
    const r = game.round;
    const afterLogs = r ? r.logs : [];
    let summary: string;
    if (action.type === 'ready') {
      summary = `${playerName} 准备继续`;
    } else if (action.type === 'pass') {
      summary = `${playerName} 跳过`;
    } else {
      const newLogs = diffLogs(before.logs, afterLogs);
      summary = newLogs.length > 0 ? newLogs.join('；') : `${playerName} ${action.type}`;
    }
    // Only capture full-info replay snapshots when the board actually changed.
    // 'ready' that advances the hand would otherwise snapshot the next hand under the old seq;
    // the following handStart event captures that new hand instead.
    const snapshot = changed && action.type !== 'ready' ? serializeReplaySnapshot(game) : undefined;
    appendReplayEvent(draft, {
      roundWind: before.roundWind,
      handNumber: before.handNumber,
      honba: before.honba,
      type: action.type,
      seat,
      summary,
      payload: { action },
      snapshot,
    });
  }

  private recordTransition(room: Room): void {
    const draft = room.replay;
    const game = room.game;
    if (!draft || !game) return;
    const r: RoundState | null = game.round;

    if (r && r.phase !== 'ended' && r !== (draft.lastHandRef as RoundState | null)) {
      draft.lastHandRef = r;
      appendReplayEvent(draft, {
        roundWind: r.roundWind,
        handNumber: r.handNumber,
        honba: r.honba,
        type: 'handStart',
        seat: null,
        summary: `${roundLabel(r.roundWind, r.handNumber)} 开始 · 庄家 ${game.players[r.dealer]?.name ?? '东家'} · ${r.honba}本场`,
        payload: {
          roundLabel: roundLabel(r.roundWind, r.handNumber),
          dealer: r.dealer,
          honba: r.honba,
          doraIndicators: [...r.doraIndicators],
          players: r.players.map((p) => ({
            seat: p.seat,
            name: game.players[p.seat].name,
            points: game.players[p.seat].points,
          })),
        },
        snapshot: serializeReplaySnapshot(game),
      });
    }

    if (r && r.result && draft.lastResultRef !== r.result) {
      draft.lastResultRef = r.result;
      draft.roundsPlayed += 1;
      appendReplayEvent(draft, {
        roundWind: r.roundWind,
        handNumber: r.handNumber,
        honba: r.honba,
        type: 'roundEnd',
        seat: null,
        summary: r.result.message,
        payload: r.result,
        snapshot: serializeReplaySnapshot(game),
      });
    }

    if (game.finalResult && !draft.finalized) {
      draft.finalized = true;
      appendReplayEvent(draft, {
        roundWind: r?.roundWind ?? null,
        handNumber: r?.handNumber ?? null,
        honba: r?.honba ?? null,
        type: 'matchEnd',
        seat: null,
        summary: `对局结束：${game.finalResult.reason}`,
        payload: { finalResult: game.finalResult },
        snapshot: serializeReplaySnapshot(game),
      });
      void this.persistMatch(room, draft, game.finalResult);
    }
  }

  private async persistMatch(room: Room, draft: MatchRecordDraft, finalResult: FinalResultView): Promise<void> {
    const endedAt = new Date();
    try {
      const matchId = await this.history.saveMatch({
        roomCode: room.id,
        rules: draft.rules,
        startedAt: draft.startedAt,
        endedAt,
        finalResult,
        roundsPlayed: draft.roundsPlayed,
        events: [...draft.events],
        owners: draft.owners,
      });
      // Per-user behavior entries for the finished match.
      for (const owner of draft.owners) {
        if (owner.userId == null) continue;
        const standing = finalResult.standings.find((s) => s.seat === owner.seat);
        if (!standing) continue;
        await this.auth.logBehavior({
          userId: owner.userId,
          username: owner.username ?? owner.name,
          action: 'match_finished',
          detail: {
            matchId,
            roomId: room.id,
            rank: standing.rank,
            points: standing.points,
            finalScore: standing.finalScore,
            rules: draft.rules,
          },
        });
      }
      this.io.to(this.channel(room.id)).emit('match:recorded', { roomId: room.id, matchId });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[history] failed to persist match:', err);
    }
  }

  // ------------------------------------------------------------------
  // Serialization / broadcasting
  // ------------------------------------------------------------------

  private channel(roomId: string): string {
    return `room:${roomId}`;
  }

  private roomView(room: Room, mySeat: number): RoomView {
    const phase: RoomPhase = room.game?.finalResult ? 'finished' : room.phase;
    return {
      id: room.id,
      rules: { ...room.rules },
      hostSeat: room.hostSeat,
      phase,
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
      spectators: [...room.spectators.values()].map((s) => ({ name: s.name, connected: s.connected })),
      spectatorCount: room.spectators.size,
      allowSpectators: room.allowSpectators,
      hasPassword: Boolean(room.passwordHash),
      thinkBaseSeconds: room.thinkBaseSeconds,
      thinkExtraSeconds: room.thinkExtraSeconds,
      createdAt: room.createdAt,
      mySeat,
    };
  }

  private lobbyList(): LobbyRoomSummary[] {
    const list: (LobbyRoomSummary & { _order: number })[] = [];
    for (const room of this.rooms.values()) {
      const phase: RoomPhase = room.game?.finalResult ? 'finished' : room.phase;
      if (phase === 'finished') continue;
      if (phase === 'playing' && !room.allowSpectators) continue;
      const seats = room.players.filter((p): p is RoomPlayer => p !== null);
      if (seats.length === 0) continue;
      const host = room.players[room.hostSeat] ?? seats[0];
      const emptySeats = room.rules.playerCount - seats.length;
      list.push({
        id: room.id,
        rules: { ...room.rules },
        hostName: host?.name ?? '雀士',
        humans: seats.filter((p) => !p.isBot).length,
        bots: seats.filter((p) => p.isBot).length,
        total: room.rules.playerCount,
        emptySeats,
        phase: phase === 'playing' ? 'playing' : 'waiting',
        allowSpectators: room.allowSpectators,
        hasPassword: Boolean(room.passwordHash),
        joinable: phase === 'waiting' && emptySeats > 0,
        spectatorCount: room.spectators.size,
        thinkBaseSeconds: room.thinkBaseSeconds,
        thinkExtraSeconds: room.thinkExtraSeconds,
        createdAt: room.createdAt,
        _order: phase === 'waiting' ? 0 : 1,
      });
    }
    return list
      .sort((a, b) => (a._order !== b._order ? a._order - b._order : b.createdAt - a.createdAt))
      .map(({ _order, ...rest }) => {
        void _order;
        return rest;
      });
  }

  private emitRoomState(room: Room): void {
    for (let seat = 0; seat < room.players.length; seat++) {
      const rp = room.players[seat];
      if (!rp || rp.isBot || !rp.connected || !rp.socketId) continue;
      const sock = this.io.sockets.sockets.get(rp.socketId);
      sock?.emit('room:state', this.roomView(room, seat));
    }
    for (const sp of room.spectators.values()) {
      if (!sp.connected || !sp.socketId) continue;
      const sock = this.io.sockets.sockets.get(sp.socketId);
      sock?.emit('room:state', this.roomView(room, -1));
    }
  }

  private emitGameStates(room: Room): void {
    const game = room.game;
    if (!game) return;
    const connected = room.players.map((p) => (p ? (p.isBot ? true : p.connected) : false));
    const timeControl = this.timeControlView(room);
    for (let seat = 0; seat < room.players.length; seat++) {
      const rp = room.players[seat];
      if (!rp || rp.isBot || !rp.connected || !rp.socketId) continue;
      const sock = this.io.sockets.sockets.get(rp.socketId);
      if (!sock) continue;
      const view: GamePush = {
        ...serializeGame(game, seat, { connected, gameId: room.id, spectator: false }),
        roomId: room.id,
        advanceAt: room.advanceAt,
        version: room.version,
        timeControl,
      };
      sock.emit('game:state', view);
    }
    for (const sp of room.spectators.values()) {
      if (!sp.connected || !sp.socketId) continue;
      const sock = this.io.sockets.sockets.get(sp.socketId);
      if (!sock) continue;
      const view: GamePush = {
        ...serializeGame(game, 0, { connected, gameId: room.id, spectator: true }),
        roomId: room.id,
        advanceAt: room.advanceAt,
        version: room.version,
        timeControl,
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
export type { Tile };
