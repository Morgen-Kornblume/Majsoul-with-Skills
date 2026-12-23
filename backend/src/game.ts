import type {
  CallOption,
  Discard,
  GameRules,
  Meld,
  PendingWindow,
  RoundPhase,
  RuleConstants,
  ScoreResult,
  SkillActivationView,
  SkillId,
  SkillPromptChoice,
  SkillPromptTile,
  SkillPromptView,
  Tile,
  WinCandidate,
} from './types';
import { SKILL_ANIMATION_MS, SKILL_IDS, SKILL_NAMES, ruleConstants } from './types';
import {
  DRAGON_KINDS,
  NORTH_KIND,
  ORPHAN_KINDS,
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
  scoreHandCandidates,
  scoreNagashiMangan,
  type ScoreContext,
} from './scoring';
import { getWildcardWaits, type WildcardSkill } from './wildcards';

export interface GamePlayerInfo {
  seat: number;
  name: string;
  isBot: boolean;
  points: number;
  skill: SkillId | null;
  skillRevealed: boolean;
}

export interface RoundPlayerSkillState {
  used?: boolean;
  giftUsed?: number;
  giftLastDrawSerial?: number;
  chainKind?: number | null;
  lockedCounts?: Record<number, number>;
  copySelection?: Tile[];
  peekOffered?: boolean;
  blockTsumo?: boolean;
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
  skill: SkillId | null;
  skillState: RoundPlayerSkillState;
}

export interface DrawnState {
  tile: Tile;
  rinshan: boolean;
  haitei: boolean;
  fromRiverSeat?: number | null;
  absorb?: boolean;
}

export interface PendingPrompt extends SkillPromptView {
  defaultChoice?: string;
  defaultTiles?: Tile[];
  resolve: (res: { choice?: string; tiles?: Tile[] }) => void;
}

export interface RinshanLoopState {
  seat: number;
  skill: 'last' | 'fa';
  remaining: number | null;
}

export interface WinnerInfo {
  seat: number;
  from: number | null;
  winningTile: Tile;
  tsumo: boolean;
  score: ScoreResult;
  hand: Tile[];
  logicalHand?: Tile[];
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
export type RonVia = 'discard' | 'chankan' | 'robbing-kita' | 'robbing-ankan' | 'gift' | 'return' | 'absorb';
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
  prompt: PendingPrompt | null;
  promptSeq: number;
  callCount: number;
  drawSerial: number;
  extraCopies: Record<number, number>;
  placeEligibleSeat: number | null;
  rinshanLoop: RinshanLoopState | null;
  absorbLoop: { seat: number; remaining: number } | null;
  wallEndSkillsDone: boolean;
  lastDiscardWasRiichiDeclaration: boolean;
  peekRevealedUra: Tile[];
  skillActivation: SkillActivationView | null;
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
  | { type: 'tsumo'; winCandidate?: number }
  | { type: 'ankan'; kind: number }
  | { type: 'kakan'; kind: number }
  | { type: 'kita' }
  | { type: 'kyushu' }
  | { type: 'call'; optionId: string; winCandidate?: number }
  | { type: 'pass' }
  | { type: 'placeWall'; tile: Tile }
  | { type: 'skillChoice'; promptId: string; choice?: string; tiles?: Tile[] }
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
  tsumoWinCandidates?: WinCandidate[];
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
  canPlaceWall: boolean;
  winMethod: 'tsumo' | 'ron' | null;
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
    canPlaceWall: false,
    winMethod: null,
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
  private fixedSkills?: (SkillId | null)[];
  private skillActivationSeq = 0;

  constructor(
    rules: GameRules,
    players: { name: string; isBot?: boolean }[],
    rng: () => number = Math.random,
    fixedSkills?: (SkillId | null)[],
  ) {
    this.rules = rules;
    this.constants = ruleConstants(rules);
    this.rng = rng;
    this.fixedSkills = fixedSkills;
    if (players.length !== rules.playerCount) {
      throw new Error(`Expected ${rules.playerCount} players`);
    }
    this.players = players.map((p, seat) => ({
      seat,
      name: p.name,
      isBot: Boolean(p.isBot),
      points: this.constants.startPoints,
      skill: null,
      skillRevealed: false,
    }));
  }

  private assignSkills(): void {
    const revealInitially = this.rules.showSkillsAtStart !== false;
    if (this.fixedSkills) {
      for (const p of this.players) {
        p.skill = this.fixedSkills[p.seat] ?? null;
        p.skillRevealed = Boolean(p.skill) && revealInitially;
      }
      return;
    }
    if (!this.rules.skillMode) {
      for (const p of this.players) {
        p.skill = null;
        p.skillRevealed = false;
      }
      return;
    }
    const pool = shuffle([...SKILL_IDS], this.rng);
    for (const p of this.players) {
      p.skill = pool[p.seat] ?? null;
      p.skillRevealed = Boolean(p.skill) && revealInitially;
    }
  }

  private activateSkill(seat: number, skill?: SkillId | null): void {
    const r = this.round;
    if (!r) return;
    const p = r.players[seat];
    const sk = skill ?? p?.skill ?? this.players[seat]?.skill ?? null;
    if (!sk) return;
    this.players[seat].skillRevealed = true;
    r.skillActivation = {
      id: ++this.skillActivationSeq,
      seat,
      skill: sk,
      name: SKILL_NAMES[sk],
      at: Date.now(),
      durationMs: SKILL_ANIMATION_MS,
    };
    this.pushLog(`${this.seatLabel(seat)} 发动技能：${SKILL_NAMES[sk]}`);
  }

  get playerCount(): 3 | 4 {
    return this.rules.playerCount;
  }

  // ------------------------------------------------------------------
  // Match / hand lifecycle
  // ------------------------------------------------------------------

  startMatch(): void {
    for (const p of this.players) p.points = this.constants.startPoints;
    this.skillActivationSeq = 0;
    this.assignSkills();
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
        skill: this.players[seat].skill ?? null,
        skillState: {},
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
      prompt: null,
      promptSeq: 0,
      callCount: 0,
      drawSerial: 0,
      extraCopies: {},
      placeEligibleSeat: null,
      rinshanLoop: null,
      absorbLoop: null,
      wallEndSkillsDone: false,
      lastDiscardWasRiichiDeclaration: false,
      peekRevealedUra: [],
      skillActivation: null,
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
    this.beginSkillSetup();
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
  // Skill prompts / setup
  // ------------------------------------------------------------------

  private beginSkillSetup(): void {
    const r = this.round!;
    const queue = r.players.filter((p) => p.skill === 'copy' || p.skill === 'chain').map((p) => p.seat);
    if (queue.length === 0) {
      r.phase = 'discard';
      return;
    }
    r.phase = 'prompt';
    const run = () => {
      const seat = queue.shift();
      if (seat === undefined) {
        r.phase = 'discard';
        r.turn = r.dealer;
        return;
      }
      const p = r.players[seat];
      if (p.skill === 'chain') {
        const choices: SkillPromptChoice[] = ORPHAN_KINDS.map((k) => ({ id: `kind:${k}`, label: kindLabel(k) }));
        this.askSkill(
          {
            kind: 'options',
            seat,
            skill: 'chain',
            title: '铁索连环：选择本局幺九牌',
            message: '每打出一张所选幺九牌会额外摸一张；选择公开可见',
            choices,
          },
          { defaultChoice: choices[0]?.id },
          (res) => {
            const k = Number((res.choice ?? '').split(':')[1]);
            p.skillState.chainKind = k;
            this.activateSkill(seat);
            this.pushLog(`${this.seatLabel(seat)} 发动铁索连环，选择 ${kindLabel(k)}`);
            run();
          },
        );
      } else if (p.skill === 'copy') {
        const candidates = this.promptCandidates(p, false);
        const n = this.playerCount;
        this.askSkill(
          {
            kind: 'tiles',
            seat,
            skill: 'copy',
            title: `多多益善：选择 ${n} 张手牌复制`,
            message: '复制牌会洗入活牌山，原牌留在手牌；选择仅自己可见',
            tiles: candidates,
            selectCount: n,
          },
          { defaultTiles: candidates.slice(0, n).map((c) => c.tile) },
          (res) => {
            const chosen = res.tiles ?? [];
            p.skillState.copySelection = [...chosen];
            for (const t of chosen) {
              const idx = Math.floor(this.rng() * (r.liveWall.length + 1));
              r.liveWall.splice(idx, 0, t);
              const k = kindOf(t);
              r.extraCopies[k] = (r.extraCopies[k] ?? 0) + 1;
            }
            this.activateSkill(seat);
            this.pushLog(`${this.seatLabel(seat)} 发动多多益善，复制 ${chosen.length} 张牌洗入活牌山`);
            run();
          },
        );
      } else {
        run();
      }
    };
    run();
  }

  private askSkill(
    view: Omit<SkillPromptView, 'id'>,
    opts: { defaultChoice?: string; defaultTiles?: Tile[] },
    resolve: (res: { choice?: string; tiles?: Tile[] }) => void,
  ): void {
    const r = this.round!;
    const id = `sp${++r.promptSeq}`;
    r.prompt = {
      id,
      ...view,
      defaultChoice: opts.defaultChoice,
      defaultTiles: opts.defaultTiles,
      resolve,
    };
    r.phase = 'prompt';
  }

  private handleSkillChoice(
    seat: number,
    action: Extract<GameAction, { type: 'skillChoice' }>,
  ): ActResult {
    const r = this.round!;
    const prompt = r.prompt;
    if (!prompt) return { ok: false, error: '当前没有技能选择' };
    if (seat !== prompt.seat) return { ok: false, error: '还没有轮到你进行技能选择' };
    if (action.promptId !== prompt.id) return { ok: false, error: '技能选择已失效' };
    if (prompt.kind === 'tiles') {
      const chosen = action.tiles ?? [];
      const need = prompt.selectCount ?? 1;
      if (chosen.length !== need) return { ok: false, error: `需要选择 ${need} 张牌` };
      const avail = new Map<string, number>();
      for (const c of prompt.tiles ?? []) avail.set(c.tile, (avail.get(c.tile) ?? 0) + 1);
      for (const t of chosen) {
        const left = avail.get(t) ?? 0;
        if (left <= 0) return { ok: false, error: '选择了不在候选中的牌' };
        avail.set(t, left - 1);
      }
      r.prompt = null;
      r.phase = 'discard';
      prompt.resolve({ tiles: chosen });
      return { ok: true, changed: true };
    }
    const choice = action.choice ?? '';
    if (!(prompt.choices ?? []).some((c) => c.id === choice)) {
      return { ok: false, error: '无效的技能选项' };
    }
    r.prompt = null;
    r.phase = 'discard';
    prompt.resolve({ choice });
    return { ok: true, changed: true };
  }

  getTimeoutSkillAction(seat: number): GameAction | null {
    const r = this.round;
    const prompt = r?.prompt;
    if (!r || !prompt || prompt.seat !== seat) return null;
    if (prompt.kind === 'tiles') {
      const tiles =
        prompt.defaultTiles ??
        (prompt.tiles ?? []).slice(0, prompt.selectCount ?? 1).map((c) => c.tile);
      return { type: 'skillChoice', promptId: prompt.id, tiles };
    }
    return {
      type: 'skillChoice',
      promptId: prompt.id,
      choice: prompt.defaultChoice ?? prompt.choices?.[0]?.id ?? '',
    };
  }

  private promptCandidates(p: RoundPlayerState, excludeLocked: boolean): SkillPromptTile[] {
    const out: SkillPromptTile[] = [];
    p.concealed.forEach((tile, index) => {
      if (excludeLocked && this.isLockedTile(p, tile)) return;
      out.push({ index, tile });
    });
    return out;
  }

  private isLockedTile(p: RoundPlayerState, tile: Tile): boolean {
    return (p.skillState.lockedCounts?.[kindOf(tile)] ?? 0) > 0;
  }

  private maxCounts(): number[] {
    const r = this.round!;
    const out = new Array<number>(34).fill(4);
    for (const [key, extra] of Object.entries(r.extraCopies)) out[Number(key)] = 4 + extra;
    return out;
  }

  private getSkillWaitsForTiles(seat: number, tiles: Tile[], meldCount: number): number[] {
    const skill = this.players[seat]?.skill ?? null;
    const maxCounts = this.maxCounts();
    if (skill === 'blank' || skill === 'zhong') {
      return getWildcardWaits(tiles, meldCount, this.constants.sanma, skill as WildcardSkill, maxCounts);
    }
    return getWaitsFromCounts(countsFromTiles(tiles), meldCount, this.constants.sanma, maxCounts);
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

    if (action.type === 'skillChoice') return this.handleSkillChoice(seat, action);
    if (r.phase === 'prompt') return { ok: false, error: '请先完成技能选择' };

    if (r.phase === 'calls') {
      if (action.type === 'call' || action.type === 'pass') {
        return this.respondCall(seat, action);
      }
      return { ok: false, error: '当前正在等待鸣牌/荣和回应' };
    }

    if (r.turn !== seat) return { ok: false, error: '还没有轮到你' };

    if (action.type === 'placeWall') return this.doPlaceWall(seat, action.tile);

    switch (action.type) {
      case 'discard':
        return this.doDiscard(seat, action.tile, Boolean(action.riichi));
      case 'tsumo':
        return this.doTsumo(seat, action.winCandidate);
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
    if (!r || r.phase === 'ended' || r.phase === 'prompt') return empty;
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
      if (base) waits = this.getSkillWaitsForTiles(seat, base, p.melds.length);
    } else {
      waits = this.getSkillWaitsForTiles(seat, p.concealed, p.melds.length);
    }

    let canTsumo = false;
    let tsumoPreview: ScoreResult | undefined;
    let tsumoWinCandidates: WinCandidate[] | undefined;
    let winMethod: 'tsumo' | 'ron' | null = null;
    if (drawn && !p.skillState.blockTsumo) {
      const absorbRon = drawn.fromRiverSeat != null && drawn.fromRiverSeat !== seat;
      const ctx = absorbRon ? this.buildAbsorbRonContext(seat, drawn) : this.buildTsumoContext(seat, drawn);
      const candidates = scoreHandCandidates(ctx);
      if (candidates.length > 0) {
        canTsumo = true;
        tsumoWinCandidates = candidates;
        tsumoPreview = candidates[0].score;
        winMethod = absorbRon ? 'ron' : 'tsumo';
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
        const w = this.getSkillWaitsForTiles(seat, rest, p.melds.length);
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

    const canPlaceWall =
      p.skill === 'reverse' &&
      r.placeEligibleSeat === seat &&
      p.concealed.some(
        (t) => !this.isLockedTile(p, t) && (!p.riichi || (r.drawn != null && t === r.drawn.tile)),
      );

    return {
      seat,
      canDiscard: true,
      canTsumo,
      tsumoPreview,
      tsumoWinCandidates,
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
      canPlaceWall,
      winMethod,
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
    const beforeWaits = this.getSkillWaitsForTiles(seat, beforeConcealed, p.melds.length);
    const after = removeTilesOfKind(p.concealed, kind, 4).rest;
    const afterWaits = this.getSkillWaitsForTiles(seat, after, p.melds.length + 1);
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
    return this.getSkillWaitsForTiles(seat, p.concealed, p.melds.length);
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
      uraOverride?: Tile[];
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
      uraIndicators: opts.uraOverride ? [...opts.uraOverride] : [...r.uraIndicators],
      honba: r.honba,
      pao: pao ? { from: pao.from, yaku: pao.yaku } : null,
      skill: this.players[seat]?.skill ?? null,
    };
  }

  private buildAbsorbRonContext(seat: number, drawn: DrawnState): ScoreContext {
    const p = this.round!.players[seat];
    return this.buildScoreContext(seat, drawn.tile, {
      tsumo: false,
      concealedWithWin: p.concealed,
      loserSeat: drawn.fromRiverSeat ?? null,
      houtei: false,
      chankan: false,
      ippatsu: p.ippatsu,
    });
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

  private evaluateRonCandidates(
    seat: number,
    tile: Tile,
    opts: {
      from: number;
      houtei: boolean;
      chankan: boolean;
      ippatsu?: boolean;
      onlyKokushi?: boolean;
      uraOverride?: Tile[];
    },
  ): WinCandidate[] | null {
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
      uraOverride: opts.uraOverride,
    });
    let candidates = scoreHandCandidates(ctx);
    if (opts.onlyKokushi) candidates = candidates.filter((c) => isKokushi(c.score));
    return candidates.length > 0 ? candidates : null;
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
      uraOverride?: Tile[];
    },
  ): ScoreResult | null {
    return this.evaluateRonCandidates(seat, tile, opts)?.[0]?.score ?? null;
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
      const reverse = this.players[seat].skill === 'reverse';
      tile = reverse ? r.liveWall.shift()! : r.liveWall.pop()!;
      r.drawn = { tile, rinshan: false, haitei: r.liveWall.length === 0 };
    }
    r.turn = seat;
    r.phase = 'discard';
    r.pending = null;
    p.concealed.push(tile);
    p.concealed = sortTiles(p.concealed);
    p.tempFuriten = false;
    p.skillState.blockTsumo = false;
    p.drawCount += 1;
    r.drawSerial += 1;
    this.maybeOfferGift(seat);
  }

  private doPlaceWall(seat: number, tile: Tile): ActResult {
    const r = this.round!;
    const p = r.players[seat];
    if (p.skill !== 'reverse') return { ok: false, error: '你没有倒反天罡' };
    if (r.phase !== 'discard' || r.turn !== seat || r.placeEligibleSeat !== seat) {
      return { ok: false, error: '当前不能暗置入牌山' };
    }
    if (!p.concealed.includes(tile)) return { ok: false, error: '手牌中没有这张牌' };
    if (this.isLockedTile(p, tile)) return { ok: false, error: '锁牌不能暗置入牌山' };
    if (p.riichi && (!r.drawn || tile !== r.drawn.tile)) return { ok: false, error: '立直后只能暗置摸到的牌' };
    const next = (seat + 1) % this.playerCount;
    p.concealed = removeOne(p.concealed, tile)!;
    if (this.players[next].skill === 'reverse') r.liveWall.unshift(tile);
    else r.liveWall.push(tile);
    r.placeEligibleSeat = null;
    r.drawn = null;
    p.skillState.blockTsumo = false;
    r.lastDiscard = null;
    r.lastDiscardHoutei = false;
    r.lastDiscardWasRiichiDeclaration = false;
    this.pushLog(`${this.seatLabel(seat)} 发动倒反天罡，将一张牌暗置入牌山最前端`);
    this.activateSkill(seat, 'reverse');
    this.afterDiscardPassed();
    return { ok: true, changed: true };
  }

  private maybeOfferGift(seat: number): void {
    const r = this.round!;
    const p = r.players[seat];
    if (p.skill !== 'gift' || p.riichi) return;
    if (p.skillState.giftLastDrawSerial === r.drawSerial) return;
    const used = p.skillState.giftUsed ?? 0;
    if (used >= r.callCount + 3) return;
    if (this.players[seat].isBot && r.drawn) {
      if (scoreHand(this.buildTsumoContext(seat, r.drawn)).valid) return;
    }
    const remaining = r.callCount + 3 - used;
    this.askSkill(
      {
        kind: 'confirm',
        seat,
        skill: 'gift',
        title: '礼尚往来',
        message: `是否发动礼尚往来？本局剩余 ${remaining} 次`,
        choices: [
          { id: 'yes', label: '发动' },
          { id: 'no', label: '不发动' },
        ],
      },
      { defaultChoice: 'no' },
      (res) => {
        p.skillState.giftLastDrawSerial = r.drawSerial;
        if (res.choice !== 'yes') {
          r.phase = 'discard';
          return;
        }
        const targets = r.players.filter((x) => x.seat !== seat);
        this.askSkill(
          {
            kind: 'options',
            seat,
            skill: 'gift',
            title: '礼尚往来：选择目标玩家',
            choices: targets.map((t) => ({
              id: `target:${t.seat}`,
              label: this.seatLabel(t.seat),
              detail: this.players[t.seat].name,
            })),
          },
          { defaultChoice: `target:${targets[0].seat}` },
          (res2) => {
            const targetSeat = Number((res2.choice ?? '').split(':')[1]);
            const targetP = r.players[targetSeat];
            if (!targetP) {
              r.phase = 'discard';
              return;
            }
            const candidates = this.promptCandidates(p, true);
            this.askSkill(
              {
                kind: 'tiles',
                seat,
                skill: 'gift',
                title: `礼尚往来：送给 ${this.seatLabel(targetSeat)} 一张牌`,
                message: '送出的牌只有你和对方可见，不会进入牌河',
                tiles: candidates,
                selectCount: 1,
              },
              { defaultTiles: candidates.length > 0 ? [candidates[candidates.length - 1].tile] : [] },
              (res3) => {
                const giftTile = res3.tiles?.[0];
                if (!giftTile || !p.concealed.includes(giftTile)) {
                  r.phase = 'discard';
                  return;
                }
                p.concealed = removeOne(p.concealed, giftTile)!;
                p.skillState.giftUsed = (p.skillState.giftUsed ?? 0) + 1;
                this.activateSkill(seat, 'gift');
                this.pushLog(`${this.seatLabel(seat)} 对 ${this.seatLabel(targetSeat)} 发动礼尚往来`);

                const giftRon = this.evaluateRonOption(targetSeat, giftTile, {
                  from: seat,
                  houtei: false,
                  chankan: false,
                });
                if (giftRon) {
                  this.pushLog(`${this.seatLabel(targetSeat)} 对送出的牌荣和`);
                  this.settleRonWins([{ seat: targetSeat, tile: giftTile, score: giftRon }], seat, 'gift');
                  return;
                }

                const finishReturn = (retTile: Tile) => {
                  if (retTile === giftTile) {
                    // target returns the gifted tile itself; target hand stays the original 13 tiles.
                  } else {
                    const removed = removeOne(targetP.concealed, retTile);
                    if (!removed) {
                      r.phase = 'discard';
                      p.concealed = sortTiles([...p.concealed, giftTile]);
                      return;
                    }
                    targetP.concealed = sortTiles([...removed, giftTile]);
                  }
                  const returnRon = this.evaluateRonOption(seat, retTile, {
                    from: targetSeat,
                    houtei: false,
                    chankan: false,
                  });
                  if (returnRon) {
                    this.pushLog(`${this.seatLabel(seat)} 对还回的牌荣和`);
                    this.settleRonWins([{ seat, tile: retTile, score: returnRon }], targetSeat, 'return');
                    return;
                  }
                  p.concealed = sortTiles([...p.concealed, retTile]);
                  if (r.drawn && !p.concealed.includes(r.drawn.tile)) {
                    r.drawn = { ...r.drawn, tile: retTile };
                  }
                  p.skillState.blockTsumo = true;
                  r.phase = 'discard';
                  this.pushLog(
                    `${this.seatLabel(targetSeat)} ${retTile === giftTile ? '原样还回' : '留下了送出的牌'}`,
                  );
                };

                if (targetP.riichi) {
                  finishReturn(giftTile);
                  return;
                }
                const retCandidates = this.promptCandidates(targetP, true);
                retCandidates.push({ index: retCandidates.length, tile: giftTile });
                this.askSkill(
                  {
                    kind: 'tiles',
                    seat: targetSeat,
                    skill: 'gift',
                    title: `礼尚往来：${this.players[seat].name} 向你送牌`,
                    message: '请选择要还回的牌（可以原样还回送出的牌）',
                    tiles: retCandidates,
                    selectCount: 1,
                    originalTile: giftTile,
                  },
                  { defaultTiles: [giftTile] },
                  (res4) => {
                    const retTile = res4.tiles?.[0] ?? giftTile;
                    finishReturn(retTile);
                  },
                );
              },
            );
          },
        );
      },
    );
  }

  private doDiscard(seat: number, tile: Tile, declareRiichi: boolean): ActResult {
    const r = this.round!;
    const p = r.players[seat];
    if (!p.concealed.includes(tile)) return { ok: false, error: '手牌中没有这张牌' };
    if (this.isLockedTile(p, tile)) return { ok: false, error: '瞒天过海锁定的牌不能打出' };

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
      const waits = this.getSkillWaitsForTiles(seat, rest, p.melds.length);
      if (waits.length === 0) return { ok: false, error: '打出此牌后未听牌，不能立直' };
    }

    const tsumogiri = r.drawn != null && r.drawn.tile === tile;
    const houteiDraw =
      (r.drawn?.haitei ?? false) ||
      (r.liveWall.length === 0 && !r.rinshanLoop && !r.drawn?.absorb);
    p.concealed = removeOne(p.concealed, tile)!;
    p.kuikaeForbidden = null;
    p.skillState.blockTsumo = false;
    r.placeEligibleSeat = null;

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
    r.lastDiscardWasRiichiDeclaration = declareRiichi;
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
      if (needKinds.some((nk) => (p.skillState.lockedCounts?.[nk] ?? 0) > 0)) continue;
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
    const watchDiscarder = r.players[discarder].skill === 'watch';
    let watchBlocked = false;

    for (let offset = 1; offset < n; offset++) {
      const seat = (discarder + offset) % n;
      const p = r.players[seat];
      const opts: CallOption[] = [];

      const ronCandidates = this.evaluateRonCandidates(seat, tile, {
        from: discarder,
        houtei: r.lastDiscardHoutei,
        chankan: false,
      });
      if (ronCandidates) {
        opts.push({
          id: 'ron',
          type: 'ron',
          tile,
          preview: ronCandidates[0].score,
          winCandidates: ronCandidates,
        });
      }

      const canPon = countKind(p.concealed, k) >= 2;
      const canKan = countKind(p.concealed, k) >= 3 && this.canUseKanResource();
      const chiOpts = seat === nextSeat ? this.chiOptionsFor(seat, tile) : [];

      if (!p.riichi && !r.lastDiscardHoutei) {
        if (watchDiscarder) {
          if (canPon || canKan || chiOpts.length > 0) watchBlocked = true;
        } else {
          if (canPon) opts.push({ id: 'pon', type: 'pon', tile });
          if (canKan) opts.push({ id: 'kan', type: 'kan', tile });
          for (const chiTiles of chiOpts) {
            opts.push({ id: `chi:${chiTiles.join(',')}`, type: 'chi', tile, chiTiles });
          }
        }
      }

      if (opts.length > 0) options[seat] = opts;
    }
    if (watchBlocked) {
      const list = r.players[discarder].discards;
      for (let i = list.length - 1; i >= 0; i--) {
        if (!list[i].called) {
          list[i].skillBlocked = true;
          break;
        }
      }
      this.pushLog(`${this.seatLabel(discarder)} 发动守望莱茵：此弃牌不可被吃、碰或明杠`);
      this.activateSkill(discarder, 'watch');
    }
    return options;
  }

  private respondCall(
    seat: number,
    action: { type: 'call'; optionId: string; winCandidate?: number } | { type: 'pass' },
  ): ActResult {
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
      if (found.type === 'ron' && action.winCandidate !== undefined) {
        const list = found.winCandidates ?? [];
        if (!Number.isInteger(action.winCandidate) || action.winCandidate < 0 || action.winCandidate >= Math.max(1, list.length)) {
          return { ok: false, error: '无效的和牌方案' };
        }
        pending.winCandidateSelections = pending.winCandidateSelections ?? {};
        pending.winCandidateSelections[seat] = action.winCandidate;
      }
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
          ronChosen.map((c) => {
            const candidateIndex = window.winCandidateSelections?.[c.seat] ?? 0;
            const candidate = c.option.winCandidates?.[candidateIndex] ?? c.option.winCandidates?.[0];
            return {
              seat: c.seat,
              tile: window.tile,
              score: candidate?.score ?? c.option.preview!,
              logicalHand: candidate?.logicalHand,
            };
          }),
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
        ronChosen.map((c) => {
          const candidateIndex = window.winCandidateSelections?.[c.seat] ?? 0;
          const candidate = c.option.winCandidates?.[candidateIndex] ?? c.option.winCandidates?.[0];
          return {
            seat: c.seat,
            tile: window.tile,
            score: candidate?.score ?? c.option.preview!,
            logicalHand: candidate?.logicalHand,
          };
        }),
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
      this.completeAnkan(window.from, decl!.kind, decl!.fakeTiles ?? []);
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
    r.callCount += 1;
    if (r.absorbLoop && r.absorbLoop.seat === from) r.absorbLoop = null;
    if (r.rinshanLoop && r.rinshanLoop.seat === from) r.rinshanLoop = null;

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
      r.placeEligibleSeat = caller;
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
      r.placeEligibleSeat = caller;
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
      if (this.round?.phase === 'discard') r.placeEligibleSeat = caller;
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
    const discarder = r.turn;
    if (this.maybeOfferRotate(discarder, () => this.afterRotateCheck())) return;
    this.afterRotateCheck();
  }

  private afterRotateCheck(): void {
    const r = this.round!;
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
    if (this.maybeOfferPeek(() => this.continueAfterDiscardMain())) return;
    this.continueAfterDiscardMain();
  }

  private continueAfterDiscardMain(): void {
    const r = this.round!;
    const n = this.playerCount;
    const discarder = r.turn;

    // 吸星大法：每次弃牌通过后继续下一次吸取。
    if (r.absorbLoop) {
      const loop = r.absorbLoop;
      if (loop.seat === discarder) {
        if (loop.remaining > 0 && this.hasAbsorbableRivers()) {
          this.drawNextAbsorb(loop.seat);
          return;
        }
        r.absorbLoop = null;
        this.pushLog(`${this.seatLabel(loop.seat)} 的吸星大法结束`);
      } else {
        r.absorbLoop = null;
      }
    }

    // 荒牌前的岭上摸打循环（最后一搏 / 恭喜发财）。
    if (r.rinshanLoop) {
      const loop = r.rinshanLoop;
      if (loop.seat === discarder) {
        if (loop.skill === 'last') {
          if (r.rinshan.length > 0) {
            this.drawFor(loop.seat, true);
            return;
          }
        } else if ((loop.remaining ?? 0) > 0 && r.rinshan.length > 0) {
          loop.remaining = (loop.remaining ?? 0) - 1;
          this.drawFor(loop.seat, true);
          return;
        }
        r.rinshanLoop = null;
        this.pushLog(`${this.seatLabel(loop.seat)} 的${loop.skill === 'last' ? '最后一搏' : '恭喜发财'}结束`);
      } else {
        r.rinshanLoop = null;
      }
    }

    // 铁索连环：弃牌通过后额外摸一张。
    const pDiscarder = r.players[discarder];
    if (
      pDiscarder.skill === 'chain' &&
      !pDiscarder.riichi &&
      r.lastDiscard &&
      r.lastDiscard.seat === discarder &&
      pDiscarder.skillState.chainKind === kindOf(r.lastDiscard.tile) &&
      r.liveWall.length > 0
    ) {
      this.activateSkill(discarder, 'chain');
      this.pushLog(`${this.seatLabel(discarder)} 发动铁索连环，额外摸牌`);
      this.drawFor(discarder, false);
      return;
    }

    if (r.liveWall.length === 0) {
      if (this.maybeStartWallEndSkills()) return;
      this.exhaustiveDraw();
      return;
    }

    const next = (discarder + 1) % n;
    const nextP = r.players[next];
    if (nextP.skill === 'absorb' && !nextP.skillState.used) {
      this.maybeOfferAbsorb(next);
      return;
    }
    this.drawFor(next, false);
  }

  private maybeOfferRotate(discarder: number, cont: () => void): boolean {
    const r = this.round!;
    const p = r.players[discarder];
    if (p.skill !== 'rotate' || p.skillState.used) return false;
    if (!r.lastDiscard || r.lastDiscard.seat !== discarder) return false;
    if (r.players.some((pl) => pl.riichi)) return false;
    this.askSkill(
      {
        kind: 'options',
        seat: discarder,
        skill: 'rotate',
        title: '扭转乾坤',
        message: '你的弃牌已通过。是否将全场未鸣牌河整体轮转一格？',
        choices: [
          { id: 'cw', label: '顺时针轮转' },
          { id: 'ccw', label: '逆时针轮转' },
          { id: 'cancel', label: '不发动' },
        ],
      },
      { defaultChoice: 'cancel' },
      (res) => {
        if (res.choice === 'cw' || res.choice === 'ccw') {
          p.skillState.used = true;
          this.rotateRivers(res.choice === 'cw' ? 1 : -1);
          this.activateSkill(discarder, 'rotate');
          this.pushLog(`${this.seatLabel(discarder)} 发动扭转乾坤（${res.choice === 'cw' ? '顺时针' : '逆时针'}）`);
        }
        cont();
      },
    );
    return true;
  }

  private rotateRivers(dir: 1 | -1): void {
    const r = this.round!;
    const n = this.playerCount;
    const uncalled = r.players.map((p) => p.discards.filter((d) => !d.called));
    const called = r.players.map((p) => p.discards.filter((d) => d.called));
    for (let target = 0; target < n; target++) {
      const source = (target - dir + n) % n;
      r.players[target].discards = [...called[target], ...uncalled[source]];
    }
    r.lastDiscard = null;
    r.lastDiscardWasRiichiDeclaration = false;
  }

  private hasAbsorbableRivers(): boolean {
    const r = this.round!;
    return r.players.some((p) => p.discards.some((d) => !d.called));
  }

  private maybeOfferAbsorb(seat: number): void {
    const r = this.round!;
    const p = r.players[seat];
    const count = r.callCount + 3;
    this.askSkill(
      {
        kind: 'confirm',
        seat,
        skill: 'absorb',
        title: '吸星大法',
        message: `是否发动吸星大法？本次将从牌河吸取 ${count} 张牌`,
        choices: [
          { id: 'yes', label: '发动' },
          { id: 'no', label: '不发动' },
        ],
      },
      { defaultChoice: 'no' },
      (res) => {
        if (res.choice !== 'yes') {
          this.drawFor(seat, false);
          return;
        }
        p.skillState.used = true;
        this.activateSkill(seat, 'absorb');
        if (!this.hasAbsorbableRivers()) {
          this.pushLog(`${this.seatLabel(seat)} 发动吸星大法，但牌河为空，改为正常摸牌`);
          this.drawFor(seat, false);
          return;
        }
        r.absorbLoop = { seat, remaining: count };
        this.pushLog(`${this.seatLabel(seat)} 发动吸星大法`);
        this.drawNextAbsorb(seat);
      },
    );
  }

  private drawNextAbsorb(seat: number): void {
    const r = this.round!;
    const loop = r.absorbLoop;
    if (!loop || loop.seat !== seat || loop.remaining <= 0) return;
    const pool: { owner: number; index: number }[] = [];
    for (const p of r.players) {
      p.discards.forEach((d, index) => {
        if (!d.called) pool.push({ owner: p.seat, index });
      });
    }
    if (pool.length === 0) {
      r.absorbLoop = null;
      const next = (seat + 1) % this.playerCount;
      if (r.liveWall.length > 0) this.drawFor(next, false);
      else this.exhaustiveDraw();
      return;
    }
    const pick = pool[Math.floor(this.rng() * pool.length)];
    const ownerP = r.players[pick.owner];
    const removed = ownerP.discards.splice(pick.index, 1)[0];
    loop.remaining -= 1;
    const p = r.players[seat];
    r.turn = seat;
    r.phase = 'discard';
    r.pending = null;
    p.concealed = sortTiles([...p.concealed, removed.tile]);
    r.drawn = {
      tile: removed.tile,
      rinshan: false,
      haitei: false,
      fromRiverSeat: pick.owner,
      absorb: true,
    };
    p.tempFuriten = false;
    p.skillState.blockTsumo = false;
    r.drawSerial += 1;
    this.pushLog(`${this.seatLabel(seat)} 从 ${this.seatLabel(pick.owner)} 的牌河吸取 ${tileLabel(removed.tile)}`);
  }

  private maybeStartWallEndSkills(): boolean {
    const r = this.round!;
    if (r.wallEndSkillsDone) return false;
    const lastOwner = r.players.find((p) => p.skill === 'last');
    if (lastOwner && r.rinshan.length > 0) {
      r.wallEndSkillsDone = true;
      r.rinshanLoop = { seat: lastOwner.seat, skill: 'last', remaining: null };
      this.activateSkill(lastOwner.seat, 'last');
      this.pushLog(`${this.seatLabel(lastOwner.seat)} 发动最后一搏`);
      this.drawFor(lastOwner.seat, true);
      return true;
    }
    const faOwner = r.players.find((p) => p.skill === 'fa' && this.countFa(p) > 0);
    if (faOwner) {
      r.wallEndSkillsDone = true;
      const n = this.countFa(faOwner);
      const m = this.constants.sanma ? n * 2 : n;
      this.askSkill(
        {
          kind: 'confirm',
          seat: faOwner.seat,
          skill: 'fa',
          title: '恭喜发财',
          message: `是否发动恭喜发财？将追加 ${Math.min(m, r.rinshan.length)} 次岭上摸打`,
          choices: [
            { id: 'yes', label: '发动' },
            { id: 'no', label: '不发动' },
          ],
        },
        { defaultChoice: 'no' },
        (res) => {
          if (res.choice === 'yes') {
            const remaining = Math.min(m, r.rinshan.length);
            if (remaining > 0) {
              r.rinshanLoop = { seat: faOwner.seat, skill: 'fa', remaining: remaining - 1 };
              this.activateSkill(faOwner.seat, 'fa');
              this.pushLog(`${this.seatLabel(faOwner.seat)} 发动恭喜发财，追加 ${remaining} 次岭上摸打`);
              this.drawFor(faOwner.seat, true);
              return;
            }
          }
          this.exhaustiveDraw();
        },
      );
      return true;
    }
    if (lastOwner) {
      r.wallEndSkillsDone = true;
      return false;
    }
    r.wallEndSkillsDone = true;
    return false;
  }

  private countFa(p: RoundPlayerState): number {
    const isFa = (t: Tile) => kindOf(t) === 32;
    let count = p.concealed.filter(isFa).length;
    for (const m of p.melds) count += (m.actualTiles ?? m.tiles).filter(isFa).length;
    return count;
  }

  private maybeOfferPeek(cont: () => void): boolean {
    const r = this.round!;
    if (!r.lastDiscardWasRiichiDeclaration || !r.lastDiscard) return false;
    const seat = r.turn;
    const p = r.players[seat];
    if (!p.riichi || p.skill !== 'peek' || p.skillState.used) return false;
    this.askSkill(
      {
        kind: 'confirm',
        seat,
        skill: 'peek',
        title: '窥里知命',
        message: '立直已成立。是否发动窥里知命，依次揭示全部里宝牌指示牌？',
        choices: [
          { id: 'yes', label: '发动' },
          { id: 'no', label: '不发动' },
        ],
      },
      { defaultChoice: 'no' },
      (res) => {
        p.skillState.used = true;
        if (res.choice === 'yes') {
          this.activateSkill(seat, 'peek');
          this.runPeekSequence(seat, cont);
        } else cont();
      },
    );
    return true;
  }

  private peekUraList(): Tile[] {
    const r = this.round!;
    if (!this.constants.sanma) {
      return [r.doraTiles[1], r.doraTiles[3], r.doraTiles[5], r.doraTiles[7], r.doraTiles[9]].filter(
        (t): t is Tile => t !== undefined,
      );
    }
    const list = [r.doraTiles[1], r.doraTiles[3], r.doraTiles[5]].filter((t): t is Tile => t !== undefined);
    while (list.length < 5 && r.shiftedDead.length >= 2) {
      list.push(r.shiftedDead.shift()!, r.shiftedDead.shift()!);
    }
    return list.slice(0, 5);
  }

  private peekWinScore(declarerSeat: number, seat: number, tile: Tile, ura: Tile[]): ScoreResult | null {
    const r = this.round!;
    const p = r.players[seat];
    if (seat === declarerSeat) {
      const ctx = this.buildScoreContext(seat, tile, {
        tsumo: true,
        concealedWithWin: [...p.concealed, tile],
        loserSeat: null,
        ippatsu: p.ippatsu,
        tenhou: seat === this.dealer && r.noCallsYet && p.drawCount === 1 && p.discards.length === 1,
        chiihou: seat !== this.dealer && r.noCallsYet && p.drawCount === 1 && p.discards.length === 1,
        uraOverride: ura,
      });
      const score = scoreHand(ctx);
      return score.valid ? score : null;
    }
    return this.evaluateRonOption(seat, tile, {
      from: declarerSeat,
      houtei: false,
      chankan: false,
      ippatsu: p.ippatsu,
      uraOverride: ura,
    });
  }

  private runPeekSequence(declarerSeat: number, cont: () => void): void {
    const r = this.round!;
    const allUra = this.peekUraList();
    r.peekRevealedUra = [];
    const wins: { seat: number; tile: Tile; score: ScoreResult; self: boolean }[] = [];
    const wonSeats = new Set<number>();
    this.pushLog(`${this.seatLabel(declarerSeat)} 发动窥里知命`);

    const finish = () => {
      r.uraIndicators = [...allUra];
      if (wins.length === 0) {
        this.pushLog('窥里知命：全部未命中，里宝牌指示牌保持公开');
        cont();
        return;
      }
      this.settlePeekWins(declarerSeat, wins);
    };

    const processIndicator = (idx: number) => {
      if (idx >= allUra.length) {
        finish();
        return;
      }
      const ind = allUra[idx];
      r.peekRevealedUra.push(ind);
      this.pushLog(`窥里知命揭示第 ${idx + 1} 张里宝牌指示牌：${tileLabel(ind)}`);
      const revealed = [...r.peekRevealedUra];
      const hits: { seat: number; score: ScoreResult; self: boolean }[] = [];
      for (const p of r.players) {
        if (wonSeats.has(p.seat)) continue;
        const score = this.peekWinScore(declarerSeat, p.seat, ind, revealed);
        if (score) hits.push({ seat: p.seat, score, self: p.seat === declarerSeat });
      }
      const askHit = (pos: number) => {
        if (pos >= hits.length) {
          processIndicator(idx + 1);
          return;
        }
        const hit = hits[pos];
        this.askSkill(
          {
            kind: 'confirm',
            seat: hit.seat,
            skill: 'peek',
            title: '窥里知命：命中',
            message: `${tileLabel(ind)} 可以${hit.self ? '自摸' : '荣和'}，是否和牌？`,
            choices: [
              { id: 'win', label: '和' },
              { id: 'skip', label: '跳过' },
            ],
          },
          { defaultChoice: 'skip' },
          (res) => {
            if (res.choice === 'win') {
              wonSeats.add(hit.seat);
              wins.push({ seat: hit.seat, tile: ind, score: hit.score, self: hit.self });
            }
            askHit(pos + 1);
          },
        );
      };
      askHit(0);
    };
    processIndicator(0);
  }

  private settlePeekWins(
    declarerSeat: number,
    wins: { seat: number; tile: Tile; score: ScoreResult; self: boolean }[],
  ): void {
    const r = this.round!;
    const n = this.playerCount;
    const delta = new Array<number>(n).fill(0);
    const winnerInfos: WinnerInfo[] = [];
    for (const w of wins) {
      const p = r.players[w.seat];
      if (w.score.skillNote) this.activateSkill(w.seat);
      for (const pay of w.score.payments) {
        this.players[pay.from].points -= pay.amount;
        this.players[w.seat].points += pay.amount;
        delta[pay.from] -= pay.amount;
        delta[w.seat] += pay.amount;
      }
      winnerInfos.push({
        seat: w.seat,
        from: w.self ? null : declarerSeat,
        winningTile: w.tile,
        tsumo: w.self,
        score: w.score,
        hand: sortTiles([...p.concealed, w.tile]),
        melds: p.melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
        kita: [...p.kita],
      });
    }
    let sticksAwarded: { seat: number; amount: number } | null = null;
    if (this.riichiSticks > 0) {
      const amount = this.riichiSticks * 1000;
      const sorted = [...wins].sort(
        (a, b) => ((a.seat - declarerSeat + n) % n) - ((b.seat - declarerSeat + n) % n),
      );
      const receiver = sorted[0].seat;
      this.players[receiver].points += amount;
      delta[receiver] += amount;
      sticksAwarded = { seat: receiver, amount };
      this.riichiSticks = 0;
    }
    const winnerSeats = wins.map((w) => w.seat);
    const revealed = this.revealAll(winnerSeats, winnerInfos);
    const dealerContinues = winnerSeats.includes(this.dealer);
    const nextHonba = dealerContinues ? r.honba + 1 : 0;
    const summary = winnerInfos
      .map((w) => `${this.seatLabel(w.seat)} ${w.tsumo ? '自摸' : '荣和'} ${describeScore(w.score)}`)
      .join(' / ');
    const message = `窥里知命：${summary}`;
    this.pushLog(message);
    const result: RoundResultView = {
      reason: wins.some((w) => !w.self) ? 'ron' : 'tsumo',
      winners: winnerInfos,
      loserSeat: wins.some((w) => !w.self) ? declarerSeat : null,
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
  // Tsumo / wins
  // ------------------------------------------------------------------

  private doTsumo(seat: number, winCandidate = 0): ActResult {
    const r = this.round!;
    const p = r.players[seat];
    if (!r.drawn) return { ok: false, error: '当前不能自摸' };
    if (p.skillState.blockTsumo) return { ok: false, error: '礼尚往来换牌后本次不能自摸' };
    const absorbRon = r.drawn.fromRiverSeat != null && r.drawn.fromRiverSeat !== seat;
    const ctx = absorbRon ? this.buildAbsorbRonContext(seat, r.drawn) : this.buildTsumoContext(seat, r.drawn);
    const candidates = scoreHandCandidates(ctx);
    if (candidates.length === 0) return { ok: false, error: '无役，不能和牌' };
    const candidate =
      Number.isInteger(winCandidate) && winCandidate >= 0 && winCandidate < candidates.length
        ? candidates[winCandidate]
        : candidates[0];
    const score = candidate.score;
    if (score.skillNote) this.activateSkill(seat);
    if (absorbRon) {
      const source = r.drawn.fromRiverSeat!;
      this.pushLog(`${this.seatLabel(seat)} 从 ${this.seatLabel(source)} 的牌河吸取并荣和`);
      this.settleRonWins(
        [{ seat, tile: r.drawn.tile, score, tileInHand: true, logicalHand: candidate.logicalHand }],
        source,
        'absorb',
      );
      return { ok: true, changed: true };
    }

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
      logicalHand: candidate.logicalHand,
      melds: p.melds.map((m) => ({ ...m, tiles: [...m.tiles] })),
      kita: [...p.kita],
    };
    const revealed = this.revealAll([seat], [winner]);
    const dealerContinues = seat === this.dealer;
    const nextHonba = dealerContinues ? r.honba + 1 : 0;
    const message = `${this.seatLabel(seat)} 自摸 ${describeScore(score)}${
      score.skillNote ? `（${score.skillNote}）` : ''
    }`;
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

  private matchWouldEnd(outcome: 'win' | 'draw' | 'abortive', dealerContinues: boolean): boolean {
    const c = this.constants;
    if (outcome !== 'abortive' && this.players.some((p) => p.points < 0)) return true;
    const schedLast = this.rules.length === 'east' ? 0 : 1;
    const maxWind = schedLast + 1;
    const isAllLast = this.roundWind === schedLast && this.handNumber === 4;
    const isExtension = this.roundWind > schedLast;
    const isMaxFinal = this.roundWind === maxWind && this.handNumber === 4;
    if (outcome === 'abortive') return isMaxFinal;
    if (isAllLast) {
      if (dealerContinues) {
        const top = this.rankSeatsByPoints()[0];
        if (top === this.dealer && this.players[this.dealer].points >= c.returnPoints) return true;
      } else if (this.players.some((p) => p.points >= c.returnPoints)) {
        return true;
      }
    } else if (isExtension) {
      if (this.players.some((p) => p.points >= c.returnPoints)) return true;
      if (isMaxFinal) return true;
    }
    return false;
  }

  private settleRonWins(
    wins: { seat: number; tile: Tile; score: ScoreResult; tileInHand?: boolean; logicalHand?: Tile[] }[],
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
      if (w.score.skillNote) this.activateSkill(w.seat);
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
        hand: sortTiles(w.tileInHand ? p.concealed : [...p.concealed, w.tile]),
        logicalHand: w.logicalHand,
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
    const methodText =
      via === 'chankan'
        ? '抢杠'
        : via === 'robbing-kita'
          ? '抢北'
          : via === 'robbing-ankan'
            ? '抢暗杠'
            : via === 'gift'
              ? '礼尚往来'
              : via === 'return'
                ? '礼尚往来还牌'
                : via === 'absorb'
                  ? '吸星大法'
                  : '荣和';

    const finalize = (dealerContinues: boolean, nextHonba: number, throneUsed: boolean) => {
      const revealed = this.revealAll(winnerSeats, winnerInfos);
      const baseSummary = winnerInfos
        .map(
          (w) =>
            `${this.seatLabel(w.seat)} ${methodText} ${describeScore(w.score)}${
              w.score.skillNote ? `（${w.score.skillNote}）` : ''
            }`,
        )
        .join(' / ');
      const message = `${via === 'discard' ? '' : `${methodText}！`}${baseSummary}${
        throneUsed ? ' · 黄金王座：庄家支付 1500 点继续坐庄' : ''
      }`;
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
    };

    const normalDealerContinues = winnerSeats.includes(this.dealer);
    const normalNextHonba = normalDealerContinues ? r.honba + 1 : 0;
    const dealerP = r.players[this.dealer];
    const throneEligible =
      dealerP.skill === 'throne' &&
      !winnerSeats.includes(this.dealer) &&
      loserSeat !== this.dealer &&
      this.players[this.dealer].points >= 1500 &&
      !this.matchWouldEnd('win', normalDealerContinues);

    if (throneEligible) {
      this.askSkill(
        {
          kind: 'confirm',
          seat: this.dealer,
          skill: 'throne',
          title: '黄金王座',
          message: '支付 1500 点继续坐庄（保留庄家、本场 +1、计入连庄）？',
          choices: [
            { id: 'yes', label: '发动（支付 1500 点）' },
            { id: 'no', label: '不发动' },
          ],
        },
        { defaultChoice: 'no' },
        (res) => {
          if (res.choice === 'yes') {
            this.players[this.dealer].points -= 1500;
            delta[this.dealer] -= 1500;
            this.activateSkill(this.dealer, 'throne');
            this.pushLog(`${this.seatLabel(this.dealer)} 发动黄金王座，支付 1500 点继续坐庄`);
            finalize(true, r.honba + 1, true);
          } else {
            finalize(normalDealerContinues, normalNextHonba, false);
          }
        },
      );
      return;
    }
    finalize(normalDealerContinues, normalNextHonba, false);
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

    // 立直后禁用瞒天过海；未立直且仍有其他手牌时提供假杠选择。
    if (p.skill === 'fakekan' && !p.riichi) {
      const others = p.concealed.filter((t) => kindOf(t) !== kind && !this.isLockedTile(p, t));
      const choices: SkillPromptChoice[] = [{ id: 'k:0', label: '普通暗杠' }];
      if (others.length >= 1) choices.push({ id: 'k:1', label: '瞒天过海：藏 1 张手牌' });
      if (others.length >= 2) choices.push({ id: 'k:2', label: '瞒天过海：藏 2 张手牌' });
      if (choices.length > 1) {
        this.askSkill(
          {
            kind: 'options',
            seat,
            skill: 'fakekan',
            title: `暗杠 ${kindLabel(kind)}：是否发动瞒天过海？`,
            message: '藏入手牌后留下的真牌会被锁定，不能打出，只能用于最终和牌牌型',
            choices,
          },
          { defaultChoice: 'k:0' },
          (res) => {
            const k = Number((res.choice ?? 'k:0').split(':')[1]);
            if (k <= 0) {
              this.proceedAnkan(seat, kind, []);
              return;
            }
            const fakeCandidates = this.promptCandidates(p, true).filter((c) => kindOf(c.tile) !== kind);
            this.askSkill(
              {
                kind: 'tiles',
                seat,
                skill: 'fakekan',
                title: `瞒天过海：选择 ${k} 张藏入杠中的手牌`,
                message: '这些牌会从手牌移入杠中，其余真牌将作为锁牌留在手里',
                tiles: fakeCandidates,
                selectCount: k,
              },
              { defaultTiles: fakeCandidates.slice(0, k).map((c) => c.tile) },
              (res2) => {
                this.proceedAnkan(seat, kind, res2.tiles ?? []);
              },
            );
          },
        );
        return { ok: true, changed: true };
      }
    }
    this.proceedAnkan(seat, kind, []);
    return { ok: true, changed: true };
  }

  private proceedAnkan(seat: number, kind: number, fakeTiles: Tile[]): void {
    const r = this.round!;
    const p = r.players[seat];
    const tileForRob = tileCode(kind, false);
    const options = this.buildRobOptions(seat, tileForRob, 'ankan');
    if (Object.keys(options).length > 0) {
      r.pending = {
        kind: 'ankan',
        tile: tileForRob,
        from: seat,
        options,
        responses: {},
        declaration: { kind, fakeTiles: fakeTiles.length > 0 ? [...fakeTiles] : undefined },
      };
      r.phase = 'calls';
      return;
    }
    this.completeAnkan(seat, kind, fakeTiles);
  }

  private completeAnkan(seat: number, kind: number, fakeTiles: Tile[] = []): void {
    const r = this.round!;
    r.pending = null;
    const p = r.players[seat];
    if (r.kanCount === 3 && r.kansBySeat.some((count, s) => s !== seat && count > 0)) {
      this.abortiveDraw('four-kans');
      return;
    }
    const k = fakeTiles.length;
    const realInHandBefore = removeTilesOfKind(p.concealed, kind, 4 - k);
    let rest = realInHandBefore.rest;
    for (const ft of fakeTiles) {
      const nextRest = removeOne(rest, ft);
      if (!nextRest) {
        // Should not happen after validation; fall back to normal ankan.
        return this.completeAnkan(seat, kind, []);
      }
      rest = nextRest;
    }
    p.concealed = sortTiles(rest);
    if (k > 0) {
      p.skillState.lockedCounts = p.skillState.lockedCounts ?? {};
      p.skillState.lockedCounts[kind] = (p.skillState.lockedCounts[kind] ?? 0) + k;
    }
    p.melds.push({
      type: 'ankan',
      tiles: k > 0 ? sortTiles([tileCode(kind), tileCode(kind), tileCode(kind), tileCode(kind)]) : sortTiles(realInHandBefore.removed),
      kind,
      from: seat,
      actualTiles: k > 0 ? [...realInHandBefore.removed, ...fakeTiles] : undefined,
    });
    p.tempFuriten = false;
    r.kanCount += 1;
    r.kansBySeat[seat] += 1;
    this.shiftLiveTileToDead();
    this.revealNextDora();
    this.breakIppatsu();
    r.noCallsYet = false;
    if (k > 0) this.activateSkill(seat, 'fakekan');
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
    r.callCount += 1;
    this.shiftLiveTileToDead();
    r.pendingKanDora += 1;
    this.breakIppatsu();
    r.noCallsYet = false;
    r.placeEligibleSeat = null;
    this.pushLog(`${this.seatLabel(seat)} 加杠 ${tileLabel(addedTile)}`);
    this.drawFor(seat, true);
    if (this.round?.phase === 'discard') r.placeEligibleSeat = seat;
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
      const candidates = this.evaluateRonCandidates(seat, tile, {
        from,
        houtei: false,
        chankan: kind === 'kakan' || kind === 'ankan',
        // Robbing a kakan happens before that kan is established, so ippatsu still applies.
        ippatsu: kind === 'kakan' ? undefined : false,
        onlyKokushi: kind === 'ankan',
      });
      if (candidates) {
        options[seat] = [
          { id: 'ron', type: 'ron', tile, preview: candidates[0].score, winCandidates: candidates },
        ];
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

  private revealFakeKans(): void {
    const r = this.round!;
    for (const p of r.players) {
      for (const m of p.melds) {
        if (!m.actualTiles) continue;
        const fake = m.actualTiles.filter((t) => kindOf(t) !== m.kind);
        this.pushLog(
          `瞒天过海揭示：${this.seatLabel(p.seat)} 的 ${kindLabel(m.kind)} 暗杠中藏有 ${fake
            .map(tileLabel)
            .join('、')}；手牌中锁定的 ${kindLabel(m.kind)} 保留`,
        );
      }
    }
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
    this.revealFakeKans();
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
