import type {
  CallOption,
  Discard,
  GameRules,
  Meld,
  PendingWindow,
  RoundPhase,
  RuleConstants,
  ScoreResult,
  Tile,
} from './types';
import { ruleConstants } from './types';
import {
  DRAGON_KINDS,
  NORTH_KIND,
  WIND_KINDS,
  buildWall,
  isOrphan,
  isWind,
  kindLabel,
  kindOf,
  roundLabel,
  shuffle,
  sortTiles,
  tileCode,
  tileLabel,
  windName,
} from './tiles';
import {
  countsFromTiles,
  getWaitsForTiles,
  getWaitsFromCounts,
  removeTile,
} from './hand';
import {
  describeScore,
  isKokushi,
  scoreHand,
  scoreNagashiMangan,
  type ScoreContext,
} from './scoring';

export interface GamePlayerInfo {
  seat: number;
  name: string;
  isBot: boolean;
  points: number;
}

export interface RoundPlayerState {
  seat: number;
  concealed: Tile[];
  melds: Meld[];
  discards: Discard[];
  kita: Tile[];
  riichi: boolean;
  doubleRiichi: boolean;
  ippatsu: boolean;
  tempFuriten: boolean;
  riichiFuriten: boolean;
  kuikaeForbidden: number[] | null;
  drawCount: number;
}

export interface DrawnState {
  tile: Tile;
  rinshan: boolean;
  haitei: boolean;
}

export interface WinnerInfo {
  seat: number;
  from: number | null;
  winningTile: Tile;
  tsumo: boolean;
  score: ScoreResult;
  hand: Tile[];
  melds: Meld[];
  kita: Tile[];
}

export interface RevealedHand {
  seat: number;
  hand: Tile[];
  melds: Meld[];
  kita: Tile[];
  waits: number[];
  tenpai: boolean;
}

export type AbortiveReason = 'nine-terminals' | 'four-winds' | 'four-riichi' | 'four-kans';
export type RonVia = 'discard' | 'chankan' | 'robbing-kita' | 'robbing-ankan';
export type EndReasonCode = 'tobi' | 'agari-yame' | 'scheduled' | 'extension' | 'max-extension';
export type PaoYaku = 'daisangen' | 'daisuushii';

export interface PaoInfo {
  seat: number;
  from: number;
  yaku: PaoYaku;
  viaMinkan: boolean;
  kanCount: number;
}

export interface NextRoundInfo {
  roundWind: number;
  handNumber: number;
  honba: number;
  dealer: number;
  renchan: boolean;
}

export interface RoundResultView {
  reason: 'tsumo' | 'ron' | 'nagashi' | 'draw' | 'abortive';
  winners: WinnerInfo[];
  loserSeat: number | null;
  via?: Exclude<RonVia, 'discard'>;
  delta: number[];
  tenpaiSeats: number[];
  notenSeats: number[];
  nagashiSeats?: number[];
  abortiveReason?: AbortiveReason;
  revealed: RevealedHand[];
  honbaBefore: number;
  sticksAwarded: { seat: number; amount: number } | null;
  next: NextRoundInfo | null;
  message: string;
}

export interface FinalStanding {
  rank: number;
  seat: number;
  name: string;
  isBot: boolean;
  points: number;
  uma: number;
  finalScore: number;
}

export interface FinalResultView {
  reasonCode: EndReasonCode;
  reason: string;
  finalRoundLabel: string;
  standings: FinalStanding[];
  sticksAwardedTo: number | null;
}

export interface RoundState {
  roundWind: number;
  handNumber: number;
  honba: number;
  dealer: number;
  liveWall: Tile[];
  rinshan: Tile[];
  /** Dora/ura indicator pairs physically reserved in the dead wall (4p: 5 pairs; sanma: 3 pairs). */
  doraTiles: Tile[];
  /** Sanma only: live-wall tiles shifted into the dead wall on each kan/kita, used for extra kan dora pairs. */
  shiftedDead: Tile[];
  doraIndicators: Tile[];
  uraIndicators: Tile[];
  /** Number of kan dora pairs revealed beyond the initial pair. */
  doraRevealed: number;
  /** Kan dora pairs deferred until after the rinshan discard (daiminkan / kakan). */
  pendingKanDora: number;
  pao: (PaoInfo | null)[];
  players: RoundPlayerState[];
  turn: number;
  phase: RoundPhase;
  drawn: DrawnState | null;
  lastDiscard: { seat: number; tile: Tile } | null;
  lastDiscardHoutei: boolean;
  pending: PendingWindow | null;
  kanCount: number;
  kansBySeat: number[];
  noCallsYet: boolean;
  result: RoundResultView | null;
  logs: string[];
}

export type GameAction =
  | { type: 'discard'; tile: Tile; riichi?: boolean }
  | { type: 'tsumo' }
  | { type: 'ankan'; kind: number }
  | { type: 'kakan'; kind: number }
  | { type: 'kita' }
  | { type: 'kyushu' }
  | { type: 'call'; optionId: string }
  | { type: 'pass' }
  | { type: 'ready' };

export interface ActResult {
  ok: boolean;
  error?: string;
  changed?: boolean;
  advanced?: boolean;
}

export interface AvailableActions {
  seat: number;
  canDiscard: boolean;
  canTsumo: boolean;
  tsumoPreview?: ScoreResult;
  canRiichi: boolean;
  riichiDiscardKinds: number[];
  canKyushu: boolean;
  ankanKinds: number[];
  kakanKinds: number[];
  canKita: boolean;
  calls: CallOption[];
  waiting: boolean;
  riichiOnlyDrawn: boolean;
  waits: number[];
}

const ABORT_NAMES: Record<AbortiveReason, string> = {
  'nine-terminals': '九种九牌',
  'four-winds': '四风连打',
  'four-riichi': '四家立直',
  'four-kans': '四杠散了',
};

const END_REASONS: Record<EndReasonCode, string> = {
  tobi: '击飞结束（有玩家点数为负）',
  'agari-yame': '和了止：一位庄家结束对局',
  scheduled: '东风战 / 半庄战规定局数结束',
  extension: '加时赛达成返点条件结束',
  'max-extension': '加时赛达到上限，强制结算',
};

function emptyActions(seat: number): AvailableActions {
  return {
    seat,
    canDiscard: false,
    canTsumo: false,
    canRiichi: false,
    riichiDiscardKinds: [],
    canKyushu: false,
    ankanKinds: [],
    kakanKinds: [],
    canKita: false,
    calls: [],
    waiting: false,
    riichiOnlyDrawn: false,
    waits: [],
  };
}

function countKind(tiles: Tile[], kind: number): number {
  let c = 0;
  for (const t of tiles) if (kindOf(t) === kind) c++;
  return c;
}

function sameNumberArray(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function removeOne(concealed: Tile[], tile: Tile): Tile[] | null {
  return removeTile(concealed, tile);
}

function removeTilesOfKind(concealed: Tile[], kind: number, count: number): { removed: Tile[]; rest: Tile[] } {
  const normal: number[] = [];
  const red: number[] = [];
  concealed.forEach((t, i) => {
    if (kindOf(t) !== kind) return;
    if (t.startsWith('0')) red.push(i);
    else normal.push(i);
  });
  const picked = [...normal, ...red].slice(0, count);
  const pickedSet = new Set(picked);
  return {
    removed: picked.map((i) => concealed[i]),
    rest: concealed.filter((_, i) => !pickedSet.has(i)),
  };
}

function computeKuikae(calledKind: number, handTileKinds: number[]): number[] {
  const forbidden = new Set<number>([calledKind]);
  const suitStart = Math.floor(calledKind / 9) * 9;
  const [a, b] = handTileKinds;
  for (let r = 0; r < 9; r++) {
    const x = suitStart + r;
    const arr = [a, b, x].sort((p, q) => p - q);
    if (arr[0] !== arr[1] && arr[1] !== arr[2] && arr[1] - arr[0] === 1 && arr[2] - arr[1] === 1) {
      forbidden.add(x);
    }
  }
  return [...forbidden].sort((p, q) => p - q);
}

export class MahjongGame {
  readonly rules: GameRules;
  readonly constants: RuleConstants;
  players: GamePlayerInfo[];
  dealer = 0;
  roundWind = 0;
  handNumber = 1;
  honba = 0;
  riichiSticks = 0;
  round: RoundState | null = null;
  finalResult: FinalResultView | null = null;
  readySeats = new Set<number>();
  private rng: () => number;

  constructor(
    rules: GameRules,
    players: { name: string; isBot?: boolean }[],
    rng: () => number = Math.random,
  ) {
    this.rules = rules;
    this.constants = ruleConstants(rules);
    this.rng = rng;
    if (players.length !== rules.playerCount) {
      throw new Error(`Expected ${rules.playerCount} players`);
    }
    this.players = players.map((p, seat) => ({
      seat,
      name: p.name,
      isBot: Boolean(p.isBot),
      points: this.constants.startPoints,
    }));
  }

  get playerCount(): 3 | 4 {
    return this.rules.playerCount;
  }

  // ------------------------------------------------------------------
  // Match / hand lifecycle
  // ------------------------------------------------------------------

  startMatch(): void {
    for (const p of this.players) p.points = this.constants.startPoints;
    this.dealer = 0;
    this.roundWind = 0;
    this.handNumber = 1;
    this.honba = 0;
    this.riichiSticks = 0;
    this.round = null;
    this.finalResult = null;
    this.readySeats.clear();
    this.startNextHand();
  }

  resetMatch(): void {
    this.startMatch();
  }

  startNextHand(): void {
    if (this.finalResult) return;
    const n = this.playerCount;
    const c = this.constants;
    const wall = shuffle(buildWall(n), this.rng);
    const dead = wall.slice(c.liveWallSize);
    const liveWall = wall.slice(0, c.liveWallSize);
    const rinshan = dead.slice(0, c.rinshanCount);
    const doraTiles = dead.slice(c.rinshanCount);

    const rps: RoundPlayerState[] = [];
    for (let seat = 0; seat < n; seat++) {
      rps.push({
        seat,
        concealed: [],
        melds: [],
        discards: [],
        kita: [],
        riichi: false,
        doubleRiichi: false,
        ippatsu: false,
        tempFuriten: false,
        riichiFuriten: false,
        kuikaeForbidden: null,
        drawCount: 0,
      });
    }

    for (let round = 0; round < 13; round++) {
      for (let seat = 0; seat < n; seat++) {
        const t = liveWall.pop();
        if (!t) throw new Error('wall exhausted while dealing');
        rps[seat].concealed.push(t);
      }
    }
    const dealerExtra = liveWall.pop();
    if (!dealerExtra) throw new Error('wall exhausted while dealing');
    rps[this.dealer].concealed.push(dealerExtra);
    for (const p of rps) p.concealed = sortTiles(p.concealed);

    const round: RoundState = {
      roundWind: this.roundWind,
      handNumber: this.handNumber,
      honba: this.honba,
      dealer: this.dealer,
      liveWall,
      rinshan,
      doraTiles,
      shiftedDead: [],
      doraIndicators: [doraTiles[0]],
      uraIndicators: [doraTiles[1]],
      doraRevealed: 0,
      pendingKanDora: 0,
      pao: new Array<PaoInfo | null>(n).fill(null),
      players: rps,
      turn: this.dealer,
      phase: 'discard',
      drawn: { tile: dealerExtra, rinshan: false, haitei: false },
      lastDiscard: null,
      lastDiscardHoutei: false,
      pending: null,
      kanCount: 0,
      kansBySeat: new Array<number>(n).fill(0),
      noCallsYet: true,
      result: null,
      logs: [],
    };
    this.round = round;
    this.readySeats.clear();
    this.pushLog(
      `${roundLabel(round.roundWind, round.handNumber)} 开始 · 庄家 ${this.seatLabel(this.dealer)} · ${round.honba}本场`,
    );
  }

  markReady(seat: number): ActResult {
    if (!this.round || this.round.phase !== 'ended' || this.finalResult) {
      return { ok: false, error: '当前不能继续下一局' };
    }
    const p = this.players[seat];
    if (!p) return { ok: false, error: '无效座位' };
    this.readySeats.add(seat);
    const humans = this.players.filter((pl) => !pl.isBot);
    if (humans.every((pl) => this.readySeats.has(pl.seat))) {
      this.startNextHand();
      return { ok: true, changed: true, advanced: true };
    }
    return { ok: true, changed: false, advanced: false };
  }

  forceAdvance(): boolean {
    if (!this.round || this.round.phase !== 'ended' || this.finalResult) return false;
    this.startNextHand();
    return true;
  }

  // ------------------------------------------------------------------
  // Public action entry points
  // ------------------------------------------------------------------

  act(seat: number, action: GameAction): ActResult {
    if (action.type === 'ready') return this.markReady(seat);
    const r = this.round;
    if (!r) return { ok: false, error: '对局尚未开始' };
    if (r.phase === 'ended') return { ok: false, error: '本局已结束' };
    const p = r.players[seat];
    if (!p) return { ok: false, error: '无效座位' };

    if (r.phase === 'calls') {
      if (action.type === 'call' || action.type === 'pass') {
        return this.respondCall(seat, action);
      }
      return { ok: false, error: '当前正在等待鸣牌/荣和回应' };
    }

    if (r.turn !== seat) return { ok: false, error: '还没有轮到你' };

    switch (action.type) {
      case 'discard':
        return this.doDiscard(seat, action.tile, Boolean(action.riichi));
      case 'tsumo':
        return this.doTsumo(seat);
      case 'ankan':
        return this.declareAnkan(seat, action.kind);
      case 'kakan':
        return this.declareKakan(seat, action.kind);
      case 'kita':
        return this.declareKita(seat);
      case 'kyushu':
        return this.declareKyushu(seat);
      default:
        return { ok: false, error: '无效操作' };
    }
  }

  // ------------------------------------------------------------------
  // Actions available (used by UI and bots)
  // ------------------------------------------------------------------

  getActions(seat: number): AvailableActions {
    const r = this.round;
    const empty = emptyActions(seat);
    if (!r || r.phase === 'ended') return empty;
    if (r.phase === 'calls') {
      const pending = r.pending;
      if (!pending) return empty;
      const opts = pending.options[seat];
      if (!opts || opts.length === 0) return empty;
      const responded = Object.prototype.hasOwnProperty.call(pending.responses, seat);
      return {
        ...empty,
        calls: responded ? [] : opts,
        waiting: responded,
      };
    }
    if (r.turn !== seat) return empty;

    const p = r.players[seat];
    const closed = p.melds.every((m) => m.type === 'ankan');
    const drawn = r.drawn;
    const sanma = this.constants.sanma;

    let waits: number[] = [];
    if (drawn) {
      const base = removeOne(p.concealed, drawn.tile);
      if (base) waits = getWaitsForTiles(base, p.melds.length, sanma);
    } else {
      waits = getWaitsForTiles(p.concealed, p.melds.length, sanma);
    }

    let canTsumo = false;
    let tsumoPreview: ScoreResult | undefined;
    if (drawn) {
      const ctx = this.buildTsumoContext(seat, drawn);
      const s = scoreHand(ctx);
      if (s.valid) {
        canTsumo = true;
        tsumoPreview = s;
      }
    }

    let canRiichi = false;
    const riichiDiscardKinds: number[] = [];
    const riichiMinWall = this.riichiWallMinimum();
    if (
      !p.riichi &&
      !p.doubleRiichi &&
      closed &&
      drawn &&
      this.players[seat].points >= 1000 &&
      r.liveWall.length >= riichiMinWall
    ) {
      const seen = new Set<number>();
      for (const t of p.concealed) {
        const k = kindOf(t);
        if (seen.has(k)) continue;
        seen.add(k);
        const rest = removeOne(p.concealed, t);
        if (!rest) continue;
        const w = getWaitsForTiles(rest, p.melds.length, sanma);
        if (w.length > 0) riichiDiscardKinds.push(k);
      }
      canRiichi = riichiDiscardKinds.length > 0;
    }

    const canKyushu =
      r.noCallsYet &&
      p.discards.length === 0 &&
      p.drawCount <= 1 &&
      drawn != null &&
      !drawn.rinshan &&
      this.countDistinctOrphans(p.concealed) >= 9;

    const ankanKinds: number[] = [];
    const kakanKinds: number[] = [];
    let canKita = false;
    if (drawn) {
      if (this.canUseKanResource()) {
        const seen = new Set<number>();
        for (const t of p.concealed) {
          const k = kindOf(t);
          if (seen.has(k)) continue;
          seen.add(k);
          if (this.canAnkanKind(seat, k)) ankanKinds.push(k);
        }
        for (const m of p.melds) {
          if (m.type === 'pon' && this.canKakanKind(seat, m.kind) && !kakanKinds.includes(m.kind)) {
            kakanKinds.push(m.kind);
          }
        }
      }
      canKita = this.canKitaNow(seat);
    }

    return {
      seat,
      canDiscard: true,
      canTsumo,
      tsumoPreview,
      canRiichi,
      riichiDiscardKinds,
      canKyushu,
      ankanKinds,
      kakanKinds,
      canKita,
      calls: [],
      waiting: false,
      riichiOnlyDrawn: p.riichi,
      waits,
    };
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------

  private seatLabel(seat: number): string {
    const rel = (seat - this.dealer + this.playerCount) % this.playerCount;
    return `${windName(rel)}家`;
  }

  private pushLog(text: string): void {
    const r = this.round;
    if (!r) return;
    r.logs.push(text);
    if (r.logs.length > 80) r.logs.splice(0, r.logs.length - 80);
  }

  private playerSeatWind(seat: number): number {
    return (seat - this.dealer + this.playerCount) % this.playerCount;
  }

  private countDistinctOrphans(concealed: Tile[]): number {
    const set = new Set<number>();
    for (const t of concealed) {
      const k = kindOf(t);
      if (isOrphan(k)) set.add(k);
    }
    return set.size;
  }

  private canUseKanResource(): boolean {
    const r = this.round!;
    return r.kanCount < 4 && r.liveWall.length > 0 && r.rinshan.length > 0;
  }

  private canKitaNow(seat: number): boolean {
    const r = this.round;
    if (!r || !this.constants.sanma) return false;
    if (r.phase !== 'discard' || r.turn !== seat || !r.drawn) return false;
    const p = r.players[seat];
    if (!p.concealed.some((t) => kindOf(t) === NORTH_KIND)) return false;
    if (!(r.liveWall.length > 0 && r.rinshan.length > 0)) return false;
    if (p.riichi) return kindOf(r.drawn.tile) === NORTH_KIND;
    return true;
  }

  private canAnkanKind(seat: number, kind: number): boolean {
    const r = this.round!;
    const p = r.players[seat];
    if (!r.drawn) return false;
    if (countKind(p.concealed, kind) < 4) return false;
    if (!this.canUseKanResource()) return false;
    if (!p.riichi) return true;
    if (kindOf(r.drawn.tile) !== kind) return false;
    const beforeConcealed = removeOne(p.concealed, r.drawn.tile);
    if (!beforeConcealed) return false;
    const beforeWaits = getWaitsForTiles(beforeConcealed, p.melds.length, this.constants.sanma);
    const after = removeTilesOfKind(p.concealed, kind, 4).rest;
    const afterWaits = getWaitsFromCounts(countsFromTiles(after), p.melds.length + 1, this.constants.sanma);
    return afterWaits.length > 0 && sameNumberArray(beforeWaits, afterWaits);
  }

  private canKakanKind(seat: number, kind: number): boolean {
    const r = this.round!;
    const p = r.players[seat];
    if (!r.drawn) return false;
    const pon = p.melds.find((m) => m.type === 'pon' && m.kind === kind);
    if (!pon) return false;
    if (countKind(p.concealed, kind) < 1) return false;
    if (!this.canUseKanResource()) return false;
    if (p.riichi && kindOf(r.drawn.tile) !== kind) return false;
    return true;
  }

  private getPlayerWaits(seat: number): number[] {
    const r = this.round!;
    const p = r.players[seat];
    return getWaitsFromCounts(countsFromTiles(p.concealed), p.melds.length, this.constants.sanma);
  }

  private hasDiscardFuriten(seat: number, waits: number[]): boolean {
    const r = this.round!;
    const p = r.players[seat];
    if (waits.length === 0) return false;
    const waitSet = new Set(waits);
    for (const d of p.discards) {
      if (waitSet.has(kindOf(d.tile))) return true;
    }
    return false;
  }

  private breakIppatsu(): void {
    const r = this.round;
    if (!r) return;
    for (const p of r.players) p.ippatsu = false;
  }

  private revealForNonWinner(seat: number): RevealedHand {
    const r = this.round!;
    const p = r.players[seat];
    const waits = this.getPlayerWaits(seat);
    return {
      seat,
      hand: sortTiles(p.concealed),
      melds: p.melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
      kita: [...p.kita],
      waits,
      tenpai: waits.length > 0,
    };
  }

  private revealForWinner(w: WinnerInfo): RevealedHand {
    const p = this.round!.players[w.seat];
    return {
      seat: w.seat,
      hand: sortTiles(w.hand),
      melds: p.melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
      kita: [...p.kita],
      waits: [],
      tenpai: false,
    };
  }

  private revealAll(winnerSeats: number[], winners: WinnerInfo[]): RevealedHand[] {
    const r = this.round!;
    const winnerBySeat = new Map(winners.map((w) => [w.seat, w]));
    return r.players.map((p) => {
      if (winnerSeats.includes(p.seat)) return this.revealForWinner(winnerBySeat.get(p.seat)!);
      return this.revealForNonWinner(p.seat);
    });
  }

  // ------------------------------------------------------------------
  // Scoring contexts
  // ------------------------------------------------------------------

  private riichiWallMinimum(): number {
    return this.constants.sanma ? 3 : 4;
  }

  private buildScoreContext(
    seat: number,
    winTile: Tile,
    opts: {
      tsumo: boolean;
      concealedWithWin: Tile[];
      loserSeat: number | null;
      houtei?: boolean;
      haitei?: boolean;
      rinshan?: boolean;
      chankan?: boolean;
      ippatsu?: boolean;
      tenhou?: boolean;
      chiihou?: boolean;
    },
  ): ScoreContext {
    const r = this.round!;
    const p = r.players[seat];
    let pao = r.pao[seat];
    if (pao && opts.tsumo && opts.rinshan && pao.viaMinkan && pao.kanCount === r.kanCount) {
      // Mahjong Soul: a rinshan win immediately after the pao-triggering daiminkan is paid as a normal tsumo.
      pao = null;
    }
    return {
      rules: this.rules,
      concealedWithWin: opts.concealedWithWin,
      melds: p.melds,
      kita: p.kita,
      winTile,
      tsumo: opts.tsumo,
      winnerSeat: seat,
      loserSeat: opts.loserSeat,
      dealerSeat: this.dealer,
      seatWind: this.playerSeatWind(seat),
      roundWind: r.roundWind,
      riichi: p.riichi,
      doubleRiichi: p.doubleRiichi,
      ippatsu: opts.ippatsu ?? p.ippatsu,
      haitei: opts.haitei ?? false,
      houtei: opts.houtei ?? false,
      rinshan: opts.rinshan ?? false,
      chankan: opts.chankan ?? false,
      tenhou: opts.tenhou ?? false,
      chiihou: opts.chiihou ?? false,
      doraIndicators: r.doraIndicators,
      uraIndicators: r.uraIndicators.slice(0, r.doraIndicators.length),
      honba: r.honba,
      pao: pao ? { from: pao.from, yaku: pao.yaku } : null,
    };
  }

  private buildTsumoContext(seat: number, drawn: DrawnState): ScoreContext {
    const r = this.round!;
    const p = r.players[seat];
    const isDealer = seat === this.dealer;
    const allNoDiscards = r.players.every((pl) => pl.discards.length === 0);
    const tenhou = isDealer && r.noCallsYet && allNoDiscards && drawn.tile != null && !drawn.rinshan;
    const chiihou = !isDealer && r.noCallsYet && p.discards.length === 0 && p.drawCount === 1 && !drawn.rinshan;
    return this.buildScoreContext(seat, drawn.tile, {
      tsumo: true,
      concealedWithWin: p.concealed,
      loserSeat: null,
      haitei: drawn.haitei,
      rinshan: drawn.rinshan,
      tenhou,
      chiihou,
    });
  }

  private evaluateRonOption(
    seat: number,
    tile: Tile,
    opts: {
      from: number;
      houtei: boolean;
      chankan: boolean;
      ippatsu?: boolean;
      onlyKokushi?: boolean;
    },
  ): ScoreResult | null {
    const r = this.round!;
    const p = r.players[seat];
    if (p.riichiFuriten || p.tempFuriten) return null;
    const waits = this.getPlayerWaits(seat);
    if (!waits.includes(kindOf(tile))) return null;
    if (this.hasDiscardFuriten(seat, waits)) return null;
    const ctx = this.buildScoreContext(seat, tile, {
      tsumo: false,
      concealedWithWin: [...p.concealed, tile],
      loserSeat: opts.from,
      houtei: opts.houtei,
      chankan: opts.chankan,
      ippatsu: opts.ippatsu ?? p.ippatsu,
    });
    const score = scoreHand(ctx);
    if (!score.valid) return null;
    if (opts.onlyKokushi && !isKokushi(score)) return null;
    return score;
  }

  // ------------------------------------------------------------------
  // Drawing / discarding
  // ------------------------------------------------------------------

  private drawFor(seat: number, rinshan: boolean): void {
    const r = this.round!;
    const p = r.players[seat];
    let tile: Tile;
    if (rinshan) {
      if (r.rinshan.length === 0) {
        this.exhaustiveDraw();
        return;
      }
      tile = r.rinshan.pop()!;
      r.drawn = { tile, rinshan: true, haitei: false };
    } else {
      if (r.liveWall.length === 0) {
        this.exhaustiveDraw();
        return;
      }
      tile = r.liveWall.pop()!;
      r.drawn = { tile, rinshan: false, haitei: r.liveWall.length === 0 };
    }
    r.turn = seat;
    r.phase = 'discard';
    r.pending = null;
    p.concealed.push(tile);
    p.concealed = sortTiles(p.concealed);
    p.tempFuriten = false;
    p.drawCount += 1;
  }

  private doDiscard(seat: number, tile: Tile, declareRiichi: boolean): ActResult {
    const r = this.round!;
    const p = r.players[seat];
    if (!p.concealed.includes(tile)) return { ok: false, error: '手牌中没有这张牌' };

    if (p.riichi) {
      if (declareRiichi) return { ok: false, error: '已经立直' };
      if (!r.drawn || tile !== r.drawn.tile) return { ok: false, error: '立直后只能摸切' };
    }
    if (p.kuikaeForbidden && p.kuikaeForbidden.includes(kindOf(tile))) {
      return { ok: false, error: '食替禁止：不能打出该牌' };
    }

    if (declareRiichi) {
      if (p.riichi || p.doubleRiichi) return { ok: false, error: '已经立直' };
      if (!r.drawn) return { ok: false, error: '鸣牌后不能立直' };
      if (!p.melds.every((m) => m.type === 'ankan')) return { ok: false, error: '副露后不能立直' };
      if (this.players[seat].points < 1000) return { ok: false, error: '点数不足 1000，不能立直' };
      const minWall = this.riichiWallMinimum();
      if (r.liveWall.length < minWall) return { ok: false, error: `牌山剩余不足 ${minWall} 枚，不能立直` };
      const rest = removeOne(p.concealed, tile);
      if (!rest) return { ok: false, error: '手牌中没有这张牌' };
      const waits = getWaitsForTiles(rest, p.melds.length, this.constants.sanma);
      if (waits.length === 0) return { ok: false, error: '打出此牌后未听牌，不能立直' };
    }

    const tsumogiri = r.drawn != null && r.drawn.tile === tile;
    const houteiDraw = (r.drawn?.haitei ?? false) || r.liveWall.length === 0;
    p.concealed = removeOne(p.concealed, tile)!;
    p.kuikaeForbidden = null;

    if (p.riichi && p.ippatsu) p.ippatsu = false;

    if (declareRiichi) {
      this.players[seat].points -= 1000;
      this.riichiSticks += 1;
      p.riichi = true;
      p.doubleRiichi = r.noCallsYet && p.discards.length === 0;
      p.ippatsu = true;
      this.pushLog(`${this.seatLabel(seat)} 立直${p.doubleRiichi ? '（两立直）' : ''}，打出 ${tileLabel(tile)}`);
    } else {
      this.pushLog(
        `${this.seatLabel(seat)} 打出 ${tileLabel(tile)}${tsumogiri ? '（摸切）' : ''}${p.riichi ? '（立直中）' : ''}`,
      );
    }

    p.discards.push({ tile, tsumogiri, riichi: declareRiichi, called: false });
    r.lastDiscard = { seat, tile };
    r.lastDiscardHoutei = houteiDraw;
    r.drawn = null;

    const options = this.buildDiscardOptions(seat, tile);
    const seats = Object.keys(options).map(Number);
    if (seats.length > 0) {
      r.pending = {
        kind: 'discard',
        tile,
        from: seat,
        options,
        responses: {},
        riichiDeclaration: declareRiichi,
        houtei: r.lastDiscardHoutei,
      };
      r.phase = 'calls';
      return { ok: true, changed: true };
    }

    this.afterDiscardPassed();
    return { ok: true, changed: true };
  }

  // ------------------------------------------------------------------
  // Call windows
  // ------------------------------------------------------------------

  private chiOptionsFor(seat: number, tile: Tile): Tile[][] {
    if (this.playerCount !== 4) return [];
    const k = kindOf(tile);
    if (k >= 27) return [];
    const r = this.round!;
    const p = r.players[seat];
    const suitStart = Math.floor(k / 9) * 9;
    const rankIdx = k % 9;
    const out: Tile[][] = [];
    for (let start = rankIdx - 2; start <= rankIdx; start++) {
      if (start < 0 || start > 6) continue;
      const startKind = suitStart + start;
      const needKinds = [startKind, startKind + 1, startKind + 2].filter((x) => x !== k);
      if (needKinds.every((nk) => countKind(p.concealed, nk) >= 1)) {
        const tiles: Tile[] = [];
        const used = new Set<number>();
        let ok = true;
        for (const nk of needKinds) {
          const idx = p.concealed.findIndex((t, i) => !used.has(i) && kindOf(t) === nk);
          if (idx < 0) {
            ok = false;
            break;
          }
          used.add(idx);
          tiles.push(p.concealed[idx]);
        }
        if (ok) out.push(sortTiles(tiles));
      }
    }
    return out;
  }

  private buildDiscardOptions(discarder: number, tile: Tile): Record<number, CallOption[]> {
    const r = this.round!;
    const n = this.playerCount;
    const k = kindOf(tile);
    const options: Record<number, CallOption[]> = {};
    const nextSeat = (discarder + 1) % n;

    for (let offset = 1; offset < n; offset++) {
      const seat = (discarder + offset) % n;
      const p = r.players[seat];
      const opts: CallOption[] = [];

      const ron = this.evaluateRonOption(seat, tile, {
        from: discarder,
        houtei: r.lastDiscardHoutei,
        chankan: false,
      });
      if (ron) opts.push({ id: 'ron', type: 'ron', tile, preview: ron });

      if (!p.riichi && !r.lastDiscardHoutei) {
        if (countKind(p.concealed, k) >= 2) {
          opts.push({ id: 'pon', type: 'pon', tile });
        }
        if (countKind(p.concealed, k) >= 3 && this.canUseKanResource()) {
          opts.push({ id: 'kan', type: 'kan', tile });
        }
        if (seat === nextSeat) {
          for (const chiTiles of this.chiOptionsFor(seat, tile)) {
            opts.push({ id: `chi:${chiTiles.join(',')}`, type: 'chi', tile, chiTiles });
          }
        }
      }

      if (opts.length > 0) options[seat] = opts;
    }
    return options;
  }

  private respondCall(seat: number, action: { type: 'call'; optionId: string } | { type: 'pass' }): ActResult {
    const r = this.round!;
    const pending = r.pending;
    if (!pending) return { ok: false, error: '当前没有需要回应的操作' };
    const opts = pending.options[seat];
    if (!opts || opts.length === 0) return { ok: false, error: '你没有可执行的鸣牌/荣和' };
    if (Object.prototype.hasOwnProperty.call(pending.responses, seat)) {
      return { ok: false, error: '已经回应过了' };
    }
    if (action.type === 'call') {
      const found = opts.find((o) => o.id === action.optionId);
      if (!found) return { ok: false, error: '无效的鸣牌选项' };
      pending.responses[seat] = found.id;
    } else {
      pending.responses[seat] = 'pass';
    }

    const allDone = Object.keys(pending.options).every((key) =>
      Object.prototype.hasOwnProperty.call(pending.responses, Number(key)),
    );
    if (!allDone) return { ok: true, changed: false };

    this.resolvePending();
    return { ok: true, changed: true };
  }

  private resolvePending(): void {
    const r = this.round!;
    const window = r.pending!;
    const chosenBySeat = new Map<number, CallOption>();
    for (const key of Object.keys(window.options)) {
      const seat = Number(key);
      const resp = window.responses[seat];
      if (!resp || resp === 'pass') continue;
      const opt = window.options[seat]?.find((o) => o.id === resp);
      if (opt) chosenBySeat.set(seat, opt);
    }

    // Anyone who could have ron'd but didn't (passed, or called something else) becomes furiten.
    for (const key of Object.keys(window.options)) {
      const seat = Number(key);
      const p = r.players[seat];
      const hadRon = window.options[seat]?.some((o) => o.type === 'ron') ?? false;
      if (!hadRon) continue;
      const chosen = chosenBySeat.get(seat);
      if (chosen?.type === 'ron') continue;
      p.tempFuriten = true;
      if (p.riichi) p.riichiFuriten = true;
    }

    const chosen = [...chosenBySeat.entries()].map(([seat, option]) => ({ seat, option }));
    const ronChosen = chosen.filter((c) => c.option.type === 'ron');

    if (window.kind === 'discard') {
      if (ronChosen.length > 0) {
        if (window.riichiDeclaration) this.cancelRiichiOnDeclarationRon(window.from);
        const via: RonVia = 'discard';
        this.settleRonWins(
          ronChosen.map((c) => ({ seat: c.seat, tile: window.tile, score: c.option.preview! })),
          window.from,
          via,
        );
        return;
      }
      if (chosen.length > 0) {
        this.revealPendingKanDora();
        const n = this.playerCount;
        const priority = (type: CallOption['type']) => (type === 'chi' ? 1 : 2);
        chosen.sort((a, b) => {
          const pa = priority(a.option.type);
          const pb = priority(b.option.type);
          if (pa !== pb) return pb - pa;
          const da = (a.seat - window.from + n) % n;
          const db = (b.seat - window.from + n) % n;
          return da - db;
        });
        const pick = chosen[0];
        this.executeCall(pick.seat, pick.option, window.from);
        return;
      }
      this.afterDiscardPassed();
      return;
    }

    // Rob windows: kakan / kita / ankan
    const via: Exclude<RonVia, 'discard'> =
      window.kind === 'kakan' ? 'chankan' : window.kind === 'kita' ? 'robbing-kita' : 'robbing-ankan';
    if (ronChosen.length > 0) {
      this.settleRonWins(
        ronChosen.map((c) => ({ seat: c.seat, tile: window.tile, score: c.option.preview! })),
        window.from,
        via,
      );
      return;
    }

    const decl = window.declaration;
    if (window.kind === 'kakan') {
      this.completeKakan(window.from, decl!.kind, decl!.addedTile!);
    } else if (window.kind === 'kita') {
      this.completeKita(window.from);
    } else {
      this.completeAnkan(window.from, decl!.kind);
    }
  }

  private executeCall(caller: number, option: CallOption, from: number): void {
    const r = this.round!;
    r.pending = null;
    const p = r.players[caller];
    const tile = option.tile;
    const k = kindOf(tile);

    const markCalled = () => {
      const list = r.players[from].discards;
      for (let i = list.length - 1; i >= 0; i--) {
        if (!list[i].called) {
          list[i].called = true;
          list[i].calledBy = caller;
          break;
        }
      }
    };

    this.breakIppatsu();
    r.noCallsYet = false;

    if (option.type === 'chi') {
      const chiTiles = option.chiTiles!;
      let concealed = [...p.concealed];
      for (const ct of chiTiles) {
        const rest = removeOne(concealed, ct);
        if (!rest) return;
        concealed = rest;
      }
      p.concealed = sortTiles(concealed);
      p.melds.push({
        type: 'chi',
        tiles: sortTiles([tile, ...chiTiles]),
        kind: Math.min(k, ...chiTiles.map(kindOf)),
        from,
        calledTile: tile,
      });
      p.kuikaeForbidden = computeKuikae(k, chiTiles.map(kindOf));
      markCalled();
      r.turn = caller;
      r.drawn = null;
      r.phase = 'discard';
      this.pushLog(`${this.seatLabel(caller)} 吃 ${tileLabel(tile)}（${chiTiles.map(tileLabel).join(' ')}）`);
      return;
    }

    if (option.type === 'pon') {
      const { removed, rest } = removeTilesOfKind(p.concealed, k, 2);
      p.concealed = sortTiles(rest);
      p.melds.push({
        type: 'pon',
        tiles: sortTiles([...removed, tile]),
        kind: k,
        from,
        calledTile: tile,
      });
      p.kuikaeForbidden = null;
      markCalled();
      r.turn = caller;
      r.drawn = null;
      r.phase = 'discard';
      this.pushLog(`${this.seatLabel(caller)} 碰 ${tileLabel(tile)}`);
      this.recordPaoIfTriggered(caller, from, 'pon');
      return;
    }

    if (option.type === 'kan') {
      const { removed, rest } = removeTilesOfKind(p.concealed, k, 3);
      p.concealed = sortTiles(rest);
      p.melds.push({
        type: 'minkan',
        tiles: sortTiles([...removed, tile]),
        kind: k,
        from,
        calledTile: tile,
      });
      p.kuikaeForbidden = null;
      markCalled();
      r.turn = caller;
      r.drawn = null;
      this.pushLog(`${this.seatLabel(caller)} 明杠 ${tileLabel(tile)}`);
      if (r.kanCount === 3 && r.kansBySeat.some((count, s) => s !== caller && count > 0)) {
        this.abortiveDraw('four-kans');
        return;
      }
      r.kanCount += 1;
      r.kansBySeat[caller] += 1;
      this.shiftLiveTileToDead();
      r.pendingKanDora += 1;
      this.recordPaoIfTriggered(caller, from, 'kan');
      this.drawFor(caller, true);
      r.phase = 'discard';
    }
  }

  private cancelRiichiOnDeclarationRon(seat: number): void {
    const r = this.round!;
    const p = r.players[seat];
    if (!p.riichi) return;
    this.players[seat].points += 1000;
    this.riichiSticks = Math.max(0, this.riichiSticks - 1);
    p.riichi = false;
    p.doubleRiichi = false;
    p.ippatsu = false;
    const last = p.discards[p.discards.length - 1];
    if (last) last.riichi = false;
    this.pushLog(`${this.seatLabel(seat)} 立直宣言牌放铳，立直不成立`);
  }

  private shiftLiveTileToDead(): void {
    const r = this.round!;
    const tile = r.liveWall.pop();
    if (tile !== undefined && this.constants.sanma) r.shiftedDead.push(tile);
  }

  private recordPaoIfTriggered(caller: number, from: number, via: 'pon' | 'kan'): void {
    const r = this.round!;
    if (r.pao[caller]) return;
    const p = r.players[caller];
    const openKinds = new Set<number>();
    for (const m of p.melds) {
      if (m.type === 'pon' || m.type === 'minkan' || m.type === 'kakan') openKinds.add(m.kind);
    }
    if (DRAGON_KINDS.every((k) => openKinds.has(k))) {
      r.pao[caller] = { seat: caller, from, yaku: 'daisangen', viaMinkan: via === 'kan', kanCount: r.kanCount };
      this.pushLog(`${this.seatLabel(from)} 对大三元包牌（${this.seatLabel(caller)}）`);
    } else if (WIND_KINDS.every((k) => openKinds.has(k))) {
      r.pao[caller] = { seat: caller, from, yaku: 'daisuushii', viaMinkan: via === 'kan', kanCount: r.kanCount };
      this.pushLog(`${this.seatLabel(from)} 对大四喜包牌（${this.seatLabel(caller)}）`);
    }
  }

  private revealNextDora(): void {
    const r = this.round!;
    const pairNo = r.doraRevealed + 1;
    if (pairNo > 4) return;
    const idx = pairNo * 2;
    let indicator: Tile | undefined;
    let ura: Tile | undefined;
    if (idx + 1 < r.doraTiles.length) {
      indicator = r.doraTiles[idx];
      ura = r.doraTiles[idx + 1];
    } else if (r.shiftedDead.length >= 2) {
      indicator = r.shiftedDead.shift();
      ura = r.shiftedDead.shift();
    }
    if (indicator === undefined || ura === undefined) return;
    r.doraIndicators.push(indicator);
    r.uraIndicators.push(ura);
    r.doraRevealed += 1;
  }

  private revealPendingKanDora(): void {
    const r = this.round!;
    while (r.pendingKanDora > 0) {
      r.pendingKanDora -= 1;
      this.revealNextDora();
    }
  }

  private afterDiscardPassed(): void {
    const r = this.round!;
    r.pending = null;
    this.revealPendingKanDora();
    const n = this.playerCount;

    if (n === 4 && r.noCallsYet) {
      const firsts = r.players.map((p) => p.discards[0]);
      if (
        firsts.every((d) => d && isWind(kindOf(d.tile))) &&
        firsts.every((d) => kindOf(d!.tile) === kindOf(firsts[0]!.tile))
      ) {
        this.abortiveDraw('four-winds');
        return;
      }
      if (r.players.every((p) => p.riichi)) {
        this.abortiveDraw('four-riichi');
        return;
      }
    }

    const next = (r.turn + 1) % n;
    if (r.liveWall.length === 0) {
      this.exhaustiveDraw();
      return;
    }
    this.drawFor(next, false);
  }

  // ------------------------------------------------------------------
  // Tsumo / wins
  // ------------------------------------------------------------------

  private doTsumo(seat: number): ActResult {
    const r = this.round!;
    const p = r.players[seat];
    if (!r.drawn) return { ok: false, error: '当前不能自摸' };
    const ctx = this.buildTsumoContext(seat, r.drawn);
    const score = scoreHand(ctx);
    if (!score.valid) return { ok: false, error: score.error ?? '无役，不能和牌' };

    const delta = new Array<number>(this.playerCount).fill(0);
    for (const pay of score.payments) {
      this.players[pay.from].points -= pay.amount;
      this.players[seat].points += pay.amount;
      delta[pay.from] -= pay.amount;
      delta[seat] += pay.amount;
    }

    let sticksAwarded: { seat: number; amount: number } | null = null;
    if (this.riichiSticks > 0) {
      const amount = this.riichiSticks * 1000;
      this.players[seat].points += amount;
      delta[seat] += amount;
      sticksAwarded = { seat, amount };
      this.riichiSticks = 0;
    }

    const winner: WinnerInfo = {
      seat,
      from: null,
      winningTile: r.drawn.tile,
      tsumo: true,
      score,
      hand: sortTiles(p.concealed),
      melds: p.melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
      kita: [...p.kita],
    };
    const revealed = this.revealAll([seat], [winner]);
    const dealerContinues = seat === this.dealer;
    const nextHonba = dealerContinues ? r.honba + 1 : 0;
    const message = `${this.seatLabel(seat)} 自摸 ${describeScore(score)}`;
    this.pushLog(message);

    const result: RoundResultView = {
      reason: 'tsumo',
      winners: [winner],
      loserSeat: null,
      delta,
      tenpaiSeats: [],
      notenSeats: [],
      revealed,
      honbaBefore: r.honba,
      sticksAwarded,
      next: null,
      message,
    };
    this.commitRoundEnd(result, 'win', dealerContinues, nextHonba);
    return { ok: true, changed: true };
  }

  private settleRonWins(
    wins: { seat: number; tile: Tile; score: ScoreResult }[],
    loserSeat: number,
    via: RonVia,
  ): void {
    const r = this.round!;
    const n = this.playerCount;
    const sorted = [...wins].sort(
      (a, b) => ((a.seat - loserSeat + n) % n) - ((b.seat - loserSeat + n) % n),
    );
    const delta = new Array<number>(n).fill(0);
    const winnerInfos: WinnerInfo[] = [];

    for (const w of sorted) {
      const p = r.players[w.seat];
      for (const pay of w.score.payments) {
        this.players[pay.from].points -= pay.amount;
        this.players[w.seat].points += pay.amount;
        delta[pay.from] -= pay.amount;
        delta[w.seat] += pay.amount;
      }
      winnerInfos.push({
        seat: w.seat,
        from: loserSeat,
        winningTile: w.tile,
        tsumo: false,
        score: w.score,
        hand: sortTiles([...p.concealed, w.tile]),
        melds: p.melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
        kita: [...p.kita],
      });
    }

    let sticksAwarded: { seat: number; amount: number } | null = null;
    if (this.riichiSticks > 0) {
      const amount = this.riichiSticks * 1000;
      const receiver = sorted[0].seat;
      this.players[receiver].points += amount;
      delta[receiver] += amount;
      sticksAwarded = { seat: receiver, amount };
      this.riichiSticks = 0;
    }

    const winnerSeats = sorted.map((w) => w.seat);
    const revealed = this.revealAll(winnerSeats, winnerInfos);
    const dealerContinues = winnerSeats.includes(this.dealer);
    const nextHonba = dealerContinues ? r.honba + 1 : 0;
    const methodText =
      via === 'chankan' ? '抢杠' : via === 'robbing-kita' ? '抢北' : via === 'robbing-ankan' ? '抢暗杠' : '荣和';
    const summary = winnerInfos
      .map((w) => `${this.seatLabel(w.seat)} ${methodText} ${describeScore(w.score)}`)
      .join(' / ');
    const message = via === 'discard' ? summary : `${methodText}！${summary}`;
    this.pushLog(message);

    const result: RoundResultView = {
      reason: 'ron',
      winners: winnerInfos,
      loserSeat,
      via: via === 'discard' ? undefined : via,
      delta,
      tenpaiSeats: [],
      notenSeats: [],
      revealed,
      honbaBefore: r.honba,
      sticksAwarded,
      next: null,
      message,
    };
    this.commitRoundEnd(result, 'win', dealerContinues, nextHonba);
  }

  // ------------------------------------------------------------------
  // Kan / kita / kyushu
  // ------------------------------------------------------------------

  private declareKyushu(seat: number): ActResult {
    const r = this.round!;
    const p = r.players[seat];
    const ok =
      r.noCallsYet &&
      p.discards.length === 0 &&
      p.drawCount <= 1 &&
      r.drawn != null &&
      !r.drawn.rinshan &&
      this.countDistinctOrphans(p.concealed) >= 9;
    if (!ok) return { ok: false, error: '不满足九种九牌条件' };
    this.pushLog(`${this.seatLabel(seat)} 宣告九种九牌`);
    this.abortiveDraw('nine-terminals');
    return { ok: true, changed: true };
  }

  private declareAnkan(seat: number, kind: number): ActResult {
    const r = this.round!;
    const p = r.players[seat];
    if (!r.drawn) return { ok: false, error: '当前不能暗杠' };
    if (!this.canAnkanKind(seat, kind)) return { ok: false, error: '当前不能暗杠此牌' };

    const tileForRob = tileCode(kind, false);
    const options = this.buildRobOptions(seat, tileForRob, 'ankan');
    if (Object.keys(options).length > 0) {
      r.pending = {
        kind: 'ankan',
        tile: tileForRob,
        from: seat,
        options,
        responses: {},
        declaration: { kind },
      };
      r.phase = 'calls';
      return { ok: true, changed: true };
    }
    this.completeAnkan(seat, kind);
    return { ok: true, changed: true };
  }

  private completeAnkan(seat: number, kind: number): void {
    const r = this.round!;
    r.pending = null;
    const p = r.players[seat];
    if (r.kanCount === 3 && r.kansBySeat.some((count, s) => s !== seat && count > 0)) {
      this.abortiveDraw('four-kans');
      return;
    }
    const { removed, rest } = removeTilesOfKind(p.concealed, kind, 4);
    p.concealed = sortTiles(rest);
    p.melds.push({ type: 'ankan', tiles: sortTiles(removed), kind, from: seat });
    p.tempFuriten = false;
    r.kanCount += 1;
    r.kansBySeat[seat] += 1;
    this.shiftLiveTileToDead();
    this.revealNextDora();
    this.breakIppatsu();
    r.noCallsYet = false;
    this.pushLog(`${this.seatLabel(seat)} 暗杠 ${kindLabel(kind)}`);
    this.drawFor(seat, true);
  }

  private declareKakan(seat: number, kind: number): ActResult {
    const r = this.round!;
    const p = r.players[seat];
    if (!r.drawn) return { ok: false, error: '当前不能加杠' };
    if (!this.canKakanKind(seat, kind)) return { ok: false, error: '当前不能加杠此牌' };

    let addedTile: Tile;
    if (kindOf(r.drawn.tile) === kind) {
      addedTile = r.drawn.tile;
      p.concealed = removeOne(p.concealed, addedTile)!;
    } else {
      const res = removeTilesOfKind(p.concealed, kind, 1);
      if (res.removed.length === 0) return { ok: false, error: '手牌中没有可以加杠的牌' };
      addedTile = res.removed[0];
      p.concealed = sortTiles(res.rest);
    }
    r.drawn = null;

    const options = this.buildRobOptions(seat, addedTile, 'kakan');
    if (Object.keys(options).length > 0) {
      r.pending = {
        kind: 'kakan',
        tile: addedTile,
        from: seat,
        options,
        responses: {},
        declaration: { kind, addedTile },
      };
      r.phase = 'calls';
      return { ok: true, changed: true };
    }
    this.completeKakan(seat, kind, addedTile);
    return { ok: true, changed: true };
  }

  private completeKakan(seat: number, kind: number, addedTile: Tile): void {
    const r = this.round!;
    r.pending = null;
    const p = r.players[seat];
    if (r.kanCount === 3 && r.kansBySeat.some((count, s) => s !== seat && count > 0)) {
      this.abortiveDraw('four-kans');
      return;
    }
    const meld = p.melds.find((m) => m.type === 'pon' && m.kind === kind);
    if (meld) {
      meld.type = 'kakan';
      meld.tiles = sortTiles([...meld.tiles, addedTile]);
    }
    r.kanCount += 1;
    r.kansBySeat[seat] += 1;
    this.shiftLiveTileToDead();
    r.pendingKanDora += 1;
    this.breakIppatsu();
    r.noCallsYet = false;
    this.pushLog(`${this.seatLabel(seat)} 加杠 ${tileLabel(addedTile)}`);
    this.drawFor(seat, true);
  }

  private declareKita(seat: number): ActResult {
    const r = this.round!;
    const p = r.players[seat];
    if (!this.canKitaNow(seat)) return { ok: false, error: '当前不能拔北' };
    const idx = p.concealed.findIndex((t) => kindOf(t) === NORTH_KIND);
    p.concealed.splice(idx, 1);
    r.drawn = null;

    const options = this.buildRobOptions(seat, 'N', 'kita');
    if (Object.keys(options).length > 0) {
      r.pending = {
        kind: 'kita',
        tile: 'N',
        from: seat,
        options,
        responses: {},
      };
      r.phase = 'calls';
      return { ok: true, changed: true };
    }
    this.completeKita(seat);
    return { ok: true, changed: true };
  }

  private completeKita(seat: number): void {
    const r = this.round!;
    r.pending = null;
    const p = r.players[seat];
    p.kita.push('N');
    this.breakIppatsu();
    r.noCallsYet = false;
    this.shiftLiveTileToDead();
    this.pushLog(`${this.seatLabel(seat)} 拔北（累计 ${p.kita.length} 枚）`);
    this.drawFor(seat, true);
  }

  private buildRobOptions(from: number, tile: Tile, kind: 'kakan' | 'kita' | 'ankan'): Record<number, CallOption[]> {
    const r = this.round!;
    const n = this.playerCount;
    const options: Record<number, CallOption[]> = {};
    for (let offset = 1; offset < n; offset++) {
      const seat = (from + offset) % n;
      const score = this.evaluateRonOption(seat, tile, {
        from,
        houtei: false,
        chankan: kind === 'kakan' || kind === 'ankan',
        // Robbing a kakan happens before that kan is established, so ippatsu still applies.
        ippatsu: kind === 'kakan' ? undefined : false,
        onlyKokushi: kind === 'ankan',
      });
      if (score) {
        options[seat] = [{ id: 'ron', type: 'ron', tile, preview: score }];
      }
    }
    return options;
  }

  // ------------------------------------------------------------------
  // Round endings
  // ------------------------------------------------------------------

  private isNagashiEligible(seat: number): boolean {
    const r = this.round!;
    const p = r.players[seat];
    if (p.discards.length === 0) return false;
    return p.discards.every((d) => !d.called && isOrphan(kindOf(d.tile)));
  }

  private exhaustiveDraw(): void {
    const r = this.round!;
    const n = this.playerCount;
    const c = this.constants;
    const delta = new Array<number>(n).fill(0);
    const waitsMap = new Map<number, number[]>();
    const tenpaiSeats: number[] = [];
    const notenSeats: number[] = [];

    for (const p of r.players) {
      const waits = this.getPlayerWaits(p.seat);
      waitsMap.set(p.seat, waits);
      if (waits.length > 0) tenpaiSeats.push(p.seat);
      else notenSeats.push(p.seat);
    }

    const revealed: RevealedHand[] = r.players.map((p) => ({
      seat: p.seat,
      hand: sortTiles(p.concealed),
      melds: p.melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
      kita: [...p.kita],
      waits: waitsMap.get(p.seat) ?? [],
      tenpai: (waitsMap.get(p.seat)?.length ?? 0) > 0,
    }));

    const dealerContinues = tenpaiSeats.includes(this.dealer);
    const honbaNext = r.honba + 1;

    const nagashiSeats = r.players.map((p) => p.seat).filter((seat) => this.isNagashiEligible(seat));
    if (nagashiSeats.length > 0) {
      // 雀魂规则：流局满贯按流局处理——替代不听罚符，不收本场费 / 立直棒，
      // 本场 +1，是否连庄仍由庄家是否听牌决定。多名达成者各按满贯自摸分别结算。
      const winners: WinnerInfo[] = [];
      for (const seat of nagashiSeats) {
        const score = scoreNagashiMangan(this.rules, seat, this.dealer);
        for (const pay of score.payments) {
          this.players[pay.from].points -= pay.amount;
          this.players[seat].points += pay.amount;
          delta[pay.from] -= pay.amount;
          delta[seat] += pay.amount;
        }
        const p = r.players[seat];
        winners.push({
          seat,
          from: null,
          winningTile: '',
          tsumo: true,
          score,
          hand: sortTiles(p.concealed),
          melds: p.melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
          kita: [...p.kita],
        });
      }
      const winnerBySeat = new Map(winners.map((w) => [w.seat, w]));
      const nagashiRevealed: RevealedHand[] = r.players.map((p) => {
        const w = winnerBySeat.get(p.seat);
        if (w) return this.revealForWinner(w);
        return revealed.find((rv) => rv.seat === p.seat)!;
      });
      const message = `流局满贯：${nagashiSeats
        .map((s) => this.seatLabel(s))
        .join('、')}（按满贯自摸结算，不适用不听罚符；本局按流局处理）`;
      this.pushLog(message);
      const result: RoundResultView = {
        reason: 'nagashi',
        winners,
        loserSeat: null,
        delta,
        tenpaiSeats,
        notenSeats,
        nagashiSeats,
        revealed: nagashiRevealed,
        honbaBefore: r.honba,
        sticksAwarded: null,
        next: null,
        message,
      };
      this.commitRoundEnd(result, 'draw', dealerContinues, honbaNext);
      return;
    }

    if (tenpaiSeats.length > 0 && notenSeats.length > 0) {
      const perNoten = c.notenPenalty / notenSeats.length;
      const perTenpai = c.notenPenalty / tenpaiSeats.length;
      for (const s of notenSeats) {
        this.players[s].points -= perNoten;
        delta[s] -= perNoten;
      }
      for (const s of tenpaiSeats) {
        this.players[s].points += perTenpai;
        delta[s] += perTenpai;
      }
    }

    const penaltyText =
      tenpaiSeats.length > 0 && notenSeats.length > 0
        ? `不听罚符 ${c.notenPenalty} 点`
        : '全员同听/同不听，无罚符';
    const message = `流局：听牌 ${tenpaiSeats.map((s) => this.seatLabel(s)).join('、') || '无'}，不听 ${
      notenSeats.map((s) => this.seatLabel(s)).join('、') || '无'
    }（${penaltyText}）`;
    this.pushLog(message);

    const result: RoundResultView = {
      reason: 'draw',
      winners: [],
      loserSeat: null,
      delta,
      tenpaiSeats,
      notenSeats,
      revealed,
      honbaBefore: r.honba,
      sticksAwarded: null,
      next: null,
      message,
    };
    this.commitRoundEnd(result, 'draw', dealerContinues, honbaNext);
  }

  private abortiveDraw(reason: AbortiveReason): void {
    const r = this.round!;
    const message = `途中流局：${ABORT_NAMES[reason]}（庄家连庄）`;
    this.pushLog(message);
    const result: RoundResultView = {
      reason: 'abortive',
      winners: [],
      loserSeat: null,
      delta: new Array<number>(this.playerCount).fill(0),
      tenpaiSeats: [],
      notenSeats: [],
      abortiveReason: reason,
      revealed: [],
      honbaBefore: r.honba,
      sticksAwarded: null,
      next: null,
      message,
    };
    this.commitRoundEnd(result, 'abortive', true, r.honba);
  }

  private commitRoundEnd(
    result: RoundResultView,
    outcome: 'win' | 'draw' | 'abortive',
    dealerContinues: boolean,
    nextHonba: number,
  ): void {
    const r = this.round!;
    r.phase = 'ended';
    r.pending = null;
    r.drawn = null;
    r.result = result;
    this.readySeats = new Set(this.players.filter((p) => p.isBot).map((p) => p.seat));
    this.settleRoundEnd(outcome, dealerContinues, nextHonba);
    if (!this.finalResult) {
      result.next = {
        roundWind: this.roundWind,
        handNumber: this.handNumber,
        honba: this.honba,
        dealer: this.dealer,
        renchan: outcome === 'abortive' ? true : dealerContinues,
      };
    } else {
      result.next = null;
    }
  }

  private rankSeatsByPoints(): number[] {
    return this.players
      .map((p) => p.seat)
      .sort((a, b) => {
        const diff = this.players[b].points - this.players[a].points;
        if (diff !== 0) return diff;
        return a - b;
      });
  }

  private settleRoundEnd(outcome: 'win' | 'draw' | 'abortive', dealerContinues: boolean, nextHonba: number): void {
    const c = this.constants;
    const n = this.playerCount;
    const schedLast = this.rules.length === 'east' ? 0 : 1;
    const maxWind = schedLast + 1;
    const curRoundWind = this.roundWind;
    const curHandNumber = this.handNumber;
    const handLabel = roundLabel(curRoundWind, curHandNumber);
    const isAllLast = curRoundWind === schedLast && curHandNumber === 4;
    const isExtension = curRoundWind > schedLast;
    const isMaxFinal = curRoundWind === maxWind && curHandNumber === 4;

    if (outcome !== 'abortive' && this.players.some((p) => p.points < 0)) {
      this.endMatch('tobi', handLabel);
      return;
    }

    let endCode: EndReasonCode | null = null;
    if (outcome === 'abortive') {
      if (isMaxFinal) endCode = 'max-extension';
    } else if (isAllLast) {
      if (dealerContinues) {
        const top = this.rankSeatsByPoints()[0];
        if (top === this.dealer && this.players[this.dealer].points >= c.returnPoints) {
          endCode = 'agari-yame';
        }
      } else if (this.players.some((p) => p.points >= c.returnPoints)) {
        endCode = 'scheduled';
      }
    } else if (isExtension) {
      if (this.players.some((p) => p.points >= c.returnPoints)) {
        endCode = 'extension';
      } else if (isMaxFinal) {
        endCode = 'max-extension';
      }
    }

    if (endCode) {
      this.endMatch(endCode, handLabel);
      return;
    }

    if (outcome === 'abortive') return;

    this.honba = nextHonba;
    if (!dealerContinues) {
      this.dealer = (this.dealer + 1) % n;
      this.handNumber += 1;
      if (this.handNumber > 4) {
        this.handNumber = 1;
        this.roundWind += 1;
      }
      if (this.roundWind > maxWind) {
        this.endMatch('max-extension', handLabel);
      }
    }
  }

  private endMatch(code: EndReasonCode, finalRoundLabel: string): void {
    let sticksAwardedTo: number | null = null;
    if (this.riichiSticks > 0) {
      const top = this.rankSeatsByPoints()[0];
      this.players[top].points += this.riichiSticks * 1000;
      sticksAwardedTo = top;
      this.riichiSticks = 0;
    }
    const order = this.rankSeatsByPoints();
    const standings: FinalStanding[] = order.map((seat, idx) => {
      const p = this.players[seat];
      const uma = this.constants.uma[idx];
      const finalScore = Math.round(((p.points - this.constants.returnPoints) / 1000 + uma) * 10) / 10;
      return {
        rank: idx + 1,
        seat,
        name: p.name,
        isBot: p.isBot,
        points: p.points,
        uma,
        finalScore,
      };
    });
    this.finalResult = {
      reasonCode: code,
      reason: END_REASONS[code],
      finalRoundLabel,
      standings,
      sticksAwardedTo,
    };
    this.pushLog(`对局结束：${END_REASONS[code]}`);
  }
}
