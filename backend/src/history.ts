import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { Database } from './db';
import { HttpError } from './auth';
import type { FinalResultView, RoundResultView } from './game';
import type { ReplaySnapshot } from './view';
import type { GameRules, MatchLength, PlayerCount } from './types';

export interface ReplayEvent {
  seq: number;
  roundWind: number | null;
  handNumber: number | null;
  honba: number | null;
  type: string;
  seat: number | null;
  summary: string;
  payload?: unknown;
  snapshot?: ReplaySnapshot;
  createdAt: string;
}

export interface ReplayFrameView {
  seq: number;
  type: string;
  roundWind: number | null;
  handNumber: number | null;
  honba: number | null;
  seat: number | null;
  summary: string;
  createdAt: string;
  snapshot: ReplaySnapshot;
}

export interface MatchSeatOwner {
  seat: number;
  userId: number | null;
  username?: string | null;
  name: string;
  isBot: boolean;
}

export interface MatchRecordDraft {
  roomCode: string;
  rules: GameRules;
  startedAt: Date;
  owners: MatchSeatOwner[];
  events: ReplayEvent[];
  nextSeq: number;
  roundsPlayed: number;
  lastResultRef: RoundResultView | null;
  lastHandRef: unknown;
  finalized: boolean;
}

export interface FinishedMatchRecord {
  roomCode: string;
  rules: GameRules;
  startedAt: Date;
  endedAt: Date;
  finalResult: FinalResultView;
  roundsPlayed: number;
  events: ReplayEvent[];
  owners: MatchSeatOwner[];
}

export interface MatchPlayerSummary {
  seat: number;
  name: string;
  isBot: boolean;
  isYou: boolean;
  points: number;
  rank: number;
  uma: number;
  finalScore: number;
}

export interface MatchSummary {
  id: number;
  roomCode: string;
  rules: GameRules;
  startedAt: string;
  endedAt: string;
  finalRoundLabel: string;
  endReasonCode: string;
  endReason: string;
  roundsPlayed: number;
  eventCount: number;
  hasReplay: boolean;
  players: MatchPlayerSummary[];
  myResult: { rank: number; points: number; finalScore: number; uma: number } | null;
}

export interface MatchEventView {
  seq: number;
  roundWind: number | null;
  handNumber: number | null;
  honba: number | null;
  type: string;
  seat: number | null;
  summary: string;
  payload?: unknown;
  createdAt: string;
}

export interface MatchDetail extends MatchSummary {
  finalResult: FinalResultView;
  events: MatchEventView[];
}

export interface UserStats {
  matches: number;
  wins: number;
  winRate: number;
  avgRank: number | null;
  bestScore: number | null;
}

export function createMatchDraft(roomCode: string, rules: GameRules, owners: MatchSeatOwner[], startedAt: Date): MatchRecordDraft {
  return {
    roomCode,
    rules: { ...rules },
    startedAt,
    owners: owners.map((o) => ({ ...o })),
    events: [],
    nextSeq: 1,
    roundsPlayed: 0,
    lastResultRef: null,
    lastHandRef: null,
    finalized: false,
  };
}

export function appendReplayEvent(
  draft: MatchRecordDraft,
  event: Omit<ReplayEvent, 'seq' | 'createdAt'> & { createdAt?: string },
): ReplayEvent {
  const full: ReplayEvent = {
    seq: draft.nextSeq++,
    roundWind: event.roundWind,
    handNumber: event.handNumber,
    honba: event.honba,
    type: event.type,
    seat: event.seat,
    summary: event.summary.slice(0, 250),
    payload: event.payload,
    snapshot: event.snapshot,
    createdAt: event.createdAt ?? new Date().toISOString(),
  };
  draft.events.push(full);
  return full;
}

function iso(date: Date | string | null | undefined): string {
  if (date == null) return new Date(0).toISOString();
  const d = date instanceof Date ? date : new Date(date);
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || raw.length === 0) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

interface MatchRow extends RowDataPacket {
  id: number;
  room_code: string;
  player_count: number;
  match_length: string;
  skill_mode?: number;
  started_at: Date;
  ended_at: Date;
  final_round_label: string | null;
  end_reason_code: string | null;
  end_reason: string | null;
  rounds_played: number;
  event_count: number;
  final_result_json: string;
  has_replay?: number;
}

interface MatchPlayerRow extends RowDataPacket {
  match_id: number;
  seat: number;
  user_id: number | null;
  name: string;
  is_bot: number;
  points: number;
  rank_no: number;
  uma: number;
  final_score: number;
}

interface MatchEventRow extends RowDataPacket {
  match_id: number;
  seq: number;
  round_wind: number | null;
  hand_number: number | null;
  honba: number | null;
  event_type: string;
  seat: number | null;
  summary: string;
  payload_json: string | null;
  created_at: Date;
}

interface ReplayFrameRow extends RowDataPacket {
  seq: number;
  frame_type: string;
  snapshot_json: string;
}

export class HistoryService {
  private db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async saveMatch(record: FinishedMatchRecord): Promise<number> {
    return this.db.transaction(async (conn: PoolConnection) => {
      const finalResult = record.finalResult;
      const events = record.events;
      const [matchRes] = await conn.execute(
        `INSERT INTO matches
          (room_code, player_count, match_length, skill_mode, started_at, ended_at, final_round_label, end_reason_code, end_reason,
           rounds_played, event_count, final_result_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.roomCode,
          record.rules.playerCount,
          record.rules.length,
          record.rules.skillMode ? 1 : 0,
          record.startedAt,
          record.endedAt,
          finalResult.finalRoundLabel,
          finalResult.reasonCode,
          finalResult.reason,
          record.roundsPlayed,
          events.length,
          JSON.stringify(finalResult),
        ],
      );
      const matchId = Number((matchRes as { insertId: number }).insertId);

      for (const standing of finalResult.standings) {
        const owner = record.owners.find((o) => o.seat === standing.seat);
        await conn.execute(
          `INSERT INTO match_players (match_id, seat, user_id, name, is_bot, points, rank_no, uma, final_score)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            matchId,
            standing.seat,
            owner?.userId ?? null,
            owner?.name ?? standing.name,
            owner ? (owner.isBot ? 1 : 0) : standing.isBot ? 1 : 0,
            standing.points,
            standing.rank,
            standing.uma,
            standing.finalScore,
          ],
        );
      }

      for (const part of chunk(events, 80)) {
        const placeholders = part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
        const params: unknown[] = [];
        for (const ev of part) {
          params.push(
            matchId,
            ev.seq,
            ev.roundWind,
            ev.handNumber,
            ev.honba,
            ev.type,
            ev.seat,
            ev.summary,
            ev.payload === undefined ? null : JSON.stringify(ev.payload),
            new Date(ev.createdAt),
          );
        }
        await conn.query(
          `INSERT INTO match_events
            (match_id, seq, round_wind, hand_number, honba, event_type, seat, summary, payload_json, created_at)
           VALUES ${placeholders}`,
          params,
        );
      }

      // Full-information board snapshots for interactive replay playback.
      const frames = events.filter((ev) => ev.snapshot !== undefined);
      for (const part of chunk(frames, 40)) {
        const placeholders = part.map(() => '(?, ?, ?, ?)').join(', ');
        const params: unknown[] = [];
        for (const ev of part) {
          params.push(matchId, ev.seq, ev.type, JSON.stringify(ev.snapshot));
        }
        await conn.query(
          `INSERT INTO match_replay_frames (match_id, seq, frame_type, snapshot_json) VALUES ${placeholders}`,
          params,
        );
      }
      return matchId;
    });
  }

  private async fetchSummaries(ids: number[], viewerUserId: number): Promise<MatchSummary[]> {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    const matchRows = await this.db.query<MatchRow[]>(
      `SELECT m.id, m.room_code, m.player_count, m.match_length, m.skill_mode, m.started_at, m.ended_at, m.final_round_label,
              m.end_reason_code, m.end_reason, m.rounds_played, m.event_count, m.final_result_json,
              EXISTS(SELECT 1 FROM match_replay_frames rf WHERE rf.match_id = m.id) AS has_replay
       FROM matches m WHERE m.id IN (${placeholders})`,
      ids,
    );
    const playerRows = await this.db.query<MatchPlayerRow[]>(
      `SELECT match_id, seat, user_id, name, is_bot, points, rank_no, uma, final_score
       FROM match_players WHERE match_id IN (${placeholders}) ORDER BY rank_no ASC, seat ASC`,
      ids,
    );
    const matchById = new Map(matchRows.map((m) => [Number(m.id), m]));
    const playersByMatch = new Map<number, MatchPlayerSummary[]>();
    for (const p of playerRows) {
      const list = playersByMatch.get(Number(p.match_id)) ?? [];
      list.push({
        seat: Number(p.seat),
        name: p.name,
        isBot: Boolean(p.is_bot),
        isYou: p.user_id != null && Number(p.user_id) === viewerUserId,
        points: Number(p.points),
        rank: Number(p.rank_no),
        uma: Number(p.uma),
        finalScore: Number(p.final_score),
      });
      playersByMatch.set(Number(p.match_id), list);
    }
    const out: MatchSummary[] = [];
    for (const id of ids) {
      const m = matchById.get(id);
      if (!m) continue;
      const players = playersByMatch.get(id) ?? [];
      const mine = players.find((p) => p.isYou) ?? null;
      out.push({
        id,
        roomCode: m.room_code,
        rules: {
          playerCount: Number(m.player_count) as PlayerCount,
          length: m.match_length as MatchLength,
          ...(Number(m.skill_mode ?? 0) ? { skillMode: true } : {}),
        },
        startedAt: iso(m.started_at),
        endedAt: iso(m.ended_at),
        finalRoundLabel: m.final_round_label ?? '',
        endReasonCode: m.end_reason_code ?? '',
        endReason: m.end_reason ?? '',
        roundsPlayed: Number(m.rounds_played),
        eventCount: Number(m.event_count),
        hasReplay: Boolean(Number(m.has_replay)),
        players,
        myResult: mine
          ? { rank: mine.rank, points: mine.points, finalScore: mine.finalScore, uma: mine.uma }
          : null,
      });
    }
    return out;
  }

  async listMatches(opts: {
    scopeAll: boolean;
    userId: number;
    limit: number;
    offset: number;
  }): Promise<{ matches: MatchSummary[]; total: number; scope: 'all' | 'self' }> {
    const limit = Math.max(1, Math.min(100, opts.limit));
    const offset = Math.max(0, opts.offset);
    let total = 0;
    let ids: number[] = [];
    if (opts.scopeAll) {
      const countRows = await this.db.query<(RowDataPacket & { total: number })[]>('SELECT COUNT(*) AS total FROM matches');
      total = Number(countRows[0]?.total ?? 0);
      const rows = await this.db.query<(RowDataPacket & { id: number })[]>(
        'SELECT id FROM matches ORDER BY ended_at DESC, id DESC LIMIT ? OFFSET ?',
        [limit, offset],
      );
      ids = rows.map((r) => Number(r.id));
    } else {
      const countRows = await this.db.query<(RowDataPacket & { total: number })[]>(
        'SELECT COUNT(DISTINCT match_id) AS total FROM match_players WHERE user_id = ?',
        [opts.userId],
      );
      total = Number(countRows[0]?.total ?? 0);
      const rows = await this.db.query<(RowDataPacket & { id: number })[]>(
        `SELECT m.id FROM matches m JOIN match_players mp ON mp.match_id = m.id
         WHERE mp.user_id = ? ORDER BY m.ended_at DESC, m.id DESC LIMIT ? OFFSET ?`,
        [opts.userId, limit, offset],
      );
      ids = rows.map((r) => Number(r.id));
    }
    return { total, scope: opts.scopeAll ? 'all' : 'self', matches: await this.fetchSummaries(ids, opts.userId) };
  }

  async getMatchDetail(matchId: number, viewer: { id: number; role: 'user' | 'admin' }): Promise<MatchDetail> {
    const matchRows = await this.db.query<MatchRow[]>('SELECT * FROM matches WHERE id = ? LIMIT 1', [matchId]);
    const m = matchRows[0];
    if (!m) throw new HttpError(404, '牌谱不存在');
    const playerRows = await this.db.query<MatchPlayerRow[]>(
      'SELECT match_id, seat, user_id, name, is_bot, points, rank_no, uma, final_score FROM match_players WHERE match_id = ? ORDER BY rank_no ASC, seat ASC',
      [matchId],
    );
    const isParticipant = playerRows.some((p) => p.user_id != null && Number(p.user_id) === viewer.id);
    if (viewer.role !== 'admin' && !isParticipant) throw new HttpError(403, '无权查看该牌谱');
    const summaries = await this.fetchSummaries([matchId], viewer.id);
    const summary = summaries[0];
    const finalResult = parseJson<FinalResultView>(m.final_result_json, {
      reasonCode: 'scheduled',
      reason: m.end_reason ?? '',
      finalRoundLabel: m.final_round_label ?? '',
      standings: [],
      sticksAwardedTo: null,
    });
    const eventRows = await this.db.query<MatchEventRow[]>(
      `SELECT match_id, seq, round_wind, hand_number, honba, event_type, seat, summary, payload_json, created_at
       FROM match_events WHERE match_id = ? ORDER BY seq ASC`,
      [matchId],
    );
    const events: MatchEventView[] = eventRows.map((ev) => ({
      seq: Number(ev.seq),
      roundWind: ev.round_wind == null ? null : Number(ev.round_wind),
      handNumber: ev.hand_number == null ? null : Number(ev.hand_number),
      honba: ev.honba == null ? null : Number(ev.honba),
      type: ev.event_type,
      seat: ev.seat == null ? null : Number(ev.seat),
      summary: ev.summary,
      payload: ev.payload_json ? parseJson<unknown>(ev.payload_json, undefined) : undefined,
      createdAt: iso(ev.created_at),
    }));
    return { ...summary, finalResult, events };
  }

  async getReplay(
    matchId: number,
    viewer: { id: number; role: 'user' | 'admin' },
  ): Promise<{ match: MatchDetail; frames: ReplayFrameView[] }> {
    const detail = await this.getMatchDetail(matchId, viewer);
    if (!detail.hasReplay) return { match: detail, frames: [] };
    const rows = await this.db.query<ReplayFrameRow[]>(
      'SELECT seq, frame_type, snapshot_json FROM match_replay_frames WHERE match_id = ? ORDER BY seq ASC',
      [matchId],
    );
    const evBySeq = new Map(detail.events.map((e) => [e.seq, e]));
    const frames: ReplayFrameView[] = [];
    let lastJson: string | null = null;
    for (const row of rows) {
      const snapshot = parseJson<ReplaySnapshot | null>(row.snapshot_json, null);
      if (!snapshot) continue;
      const seq = Number(row.seq);
      const ev = evBySeq.get(seq);
      const meta = {
        seq,
        type: ev?.type ?? row.frame_type,
        roundWind: ev?.roundWind ?? snapshot.round?.roundWind ?? null,
        handNumber: ev?.handNumber ?? snapshot.round?.handNumber ?? null,
        honba: ev?.honba ?? snapshot.round?.honba ?? null,
        seat: ev?.seat ?? null,
        summary: ev?.summary ?? '',
        createdAt: ev?.createdAt ?? new Date().toISOString(),
      };
      if (lastJson !== null && row.snapshot_json === lastJson && frames.length > 0) {
        // The board did not change between two events (e.g. win action followed by roundEnd/matchEnd).
        // Keep the later event's richer label/summary on the same visual frame.
        const last = frames[frames.length - 1];
        Object.assign(last, meta);
        continue;
      }
      lastJson = row.snapshot_json;
      frames.push({ ...meta, snapshot });
    }
    return { match: detail, frames };
  }

  async getUserStats(userId: number): Promise<UserStats> {
    const rows = await this.db.query<
      (RowDataPacket & { matches: number; wins: number; avg_rank: number | null; best_score: number | null })[]
    >(
      `SELECT COUNT(*) AS matches,
              COALESCE(SUM(rank_no = 1), 0) AS wins,
              AVG(rank_no) AS avg_rank,
              MAX(final_score) AS best_score
       FROM match_players WHERE user_id = ?`,
      [userId],
    );
    const r = rows[0];
    const matches = Number(r?.matches ?? 0);
    const wins = Number(r?.wins ?? 0);
    return {
      matches,
      wins,
      winRate: matches > 0 ? wins / matches : 0,
      avgRank: r?.avg_rank == null ? null : Number(r.avg_rank),
      bestScore: r?.best_score == null ? null : Number(r.best_score),
    };
  }
}
