import type {
  CallOption,
  GameRules,
  MeldType,
  RoundPhase,
  SkillActivationView,
  SkillId,
  SkillPromptView,
  Tile,
  WinCandidate,
} from './types';
import {
  MahjongGame,
  type AvailableActions,
  type FinalResultView,
  type RevealedHand,
  type RoundResultView,
} from './game';
import { kindOf, roundLabel, sortTiles } from './tiles';

export interface ClientMeldView {
  type: MeldType;
  tiles: Tile[];
  kind: number;
  from: number;
  calledTile?: Tile;
  actualTiles?: Tile[];
}

export interface ClientDiscardView {
  tile: Tile;
  tsumogiri: boolean;
  riichi: boolean;
  called: boolean;
  calledBy?: number;
  skillBlocked?: boolean;
}

export interface ClientPlayerView {
  seat: number;
  name: string;
  isBot: boolean;
  connected: boolean;
  points: number;
  wind: number;
  dealer: boolean;
  riichi: boolean;
  doubleRiichi: boolean;
  ippatsu: boolean;
  tempFuriten: boolean;
  riichiFuriten: boolean;
  concealedCount: number;
  hand: Tile[] | null;
  drawnTile: Tile | null;
  melds: ClientMeldView[];
  discards: ClientDiscardView[];
  kita: Tile[];
  waits: number[] | null;
  tenpai: boolean | null;
  skill: SkillId | null;
  skillRevealed: boolean;
  chainKind?: number | null;
  lockedKinds?: number[] | null;
}

export interface PendingView {
  kind: 'discard' | 'kakan' | 'kita' | 'ankan';
  from: number;
  tile: Tile;
  seats: number[];
  responded: number[];
}

export interface RoundView {
  roundWind: number;
  handNumber: number;
  honba: number;
  riichiSticks: number;
  dealer: number;
  turn: number;
  doraIndicators: Tile[];
  kanCount: number;
  remainingLive: number;
  rinshanRemaining: number;
  players: ClientPlayerView[];
  logs: string[];
  context: RoundPhase;
  pending: PendingView | null;
  lastDiscard: { seat: number; tile: Tile } | null;
  roundLabel: string;
}

export interface ActionsView {
  canDiscard: boolean;
  canTsumo: boolean;
  tsumoPreview?: AvailableActions['tsumoPreview'];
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

export type GameStage = 'prompt' | 'discard' | 'calls' | 'roundEnded' | 'matchEnded';

export interface GameStateView {
  gameId: string;
  rules: GameRules;
  mySeat: number;
  spectator: boolean;
  stage: GameStage;
  round: RoundView | null;
  actions: ActionsView;
  roundResult: RoundResultView | null;
  finalResult: FinalResultView | null;
  readySeats: number[];
  myWaits: number[];
  prompt: SkillPromptView | null;
  promptSeat: number | null;
  skillActivation: SkillActivationView | null;
}

export interface ViewOptions {
  connected?: boolean[];
  gameId?: string;
  spectator?: boolean;
}

function emptyActionsView(): ActionsView {
  return {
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

function toActionsView(a: AvailableActions): ActionsView {
  return {
    canDiscard: a.canDiscard,
    canTsumo: a.canTsumo,
    tsumoPreview: a.tsumoPreview,
    tsumoWinCandidates: a.tsumoWinCandidates,
    canRiichi: a.canRiichi,
    riichiDiscardKinds: [...a.riichiDiscardKinds],
    canKyushu: a.canKyushu,
    ankanKinds: [...a.ankanKinds],
    kakanKinds: [...a.kakanKinds],
    canKita: a.canKita,
    calls: a.calls.map((c) => ({ ...c })),
    waiting: a.waiting,
    riichiOnlyDrawn: a.riichiOnlyDrawn,
    waits: [...a.waits],
    canPlaceWall: a.canPlaceWall,
    winMethod: a.winMethod ?? null,
  };
}

function removeFirst(tiles: Tile[], tile: Tile): Tile[] {
  const idx = tiles.indexOf(tile);
  if (idx < 0) return [...tiles];
  const out = [...tiles];
  out.splice(idx, 1);
  return out;
}

export function getGameStage(game: MahjongGame): GameStage {
  if (game.finalResult) return 'matchEnded';
  const r = game.round;
  if (!r) return 'discard';
  if (r.phase === 'ended') return 'roundEnded';
  return r.phase;
}

export function serializeGame(game: MahjongGame, mySeat: number, opts: ViewOptions = {}): GameStateView {
  const r = game.round;
  const stage = getGameStage(game);
  const ended = !r || r.phase === 'ended';
  const spectator = Boolean(opts.spectator);
  const viewSeat = spectator ? 0 : mySeat;
  const actionsRaw = !ended && r && !spectator ? game.getActions(viewSeat) : null;
  const actions = actionsRaw ? toActionsView(actionsRaw) : emptyActionsView();
  const n = game.playerCount;
  const promptView: SkillPromptView | null =
    r?.prompt && !spectator && r.prompt.seat === viewSeat
      ? {
          id: r.prompt.id,
          seat: r.prompt.seat,
          skill: r.prompt.skill,
          kind: r.prompt.kind,
          title: r.prompt.title,
          message: r.prompt.message,
          choices: r.prompt.choices?.map((c) => ({ ...c })),
          tiles: r.prompt.tiles?.map((t) => ({ ...t })),
          selectCount: r.prompt.selectCount,
          originalTile: r.prompt.originalTile,
        }
      : null;
  const promptSeat = r?.prompt ? r.prompt.seat : null;

  let roundView: RoundView | null = null;
  if (r) {
    const revealedBySeat = new Map<number, { hand: Tile[]; waits: number[]; tenpai: boolean }>();
    if (r.result) {
      for (const rev of r.result.revealed) {
        revealedBySeat.set(rev.seat, { hand: rev.hand, waits: rev.waits, tenpai: rev.tenpai });
      }
    }

    const players: ClientPlayerView[] = r.players.map((p) => {
      const wind = (p.seat - r.dealer + n) % n;
      const rev = revealedBySeat.get(p.seat);
      let hand: Tile[] | null = null;
      let drawnTile: Tile | null = null;
      let waits: number[] | null = null;
      let tenpai: boolean | null = null;

      if (rev) {
        hand = sortTiles(rev.hand);
        waits = [...rev.waits];
        tenpai = rev.tenpai;
      } else if (!spectator && p.seat === viewSeat) {
        const hasDrawn = r.turn === p.seat && r.phase === 'discard' && r.drawn != null ? r.drawn : null;
        if (hasDrawn) {
          hand = sortTiles(removeFirst(p.concealed, hasDrawn.tile));
          drawnTile = hasDrawn.tile;
        } else {
          hand = sortTiles(p.concealed);
        }
        waits = actionsRaw?.waits ?? [];
        tenpai = waits.length > 0;
      }

      return {
        seat: p.seat,
        name: game.players[p.seat].name,
        isBot: game.players[p.seat].isBot,
        connected: opts.connected ? Boolean(opts.connected[p.seat]) : true,
        points: game.players[p.seat].points,
        wind,
        dealer: p.seat === r.dealer,
        riichi: p.riichi,
        doubleRiichi: p.doubleRiichi,
        ippatsu: p.ippatsu,
        tempFuriten: p.tempFuriten,
        riichiFuriten: p.riichiFuriten,
        concealedCount: p.concealed.length,
        hand,
        drawnTile,
        melds: p.melds.map((m) => ({
          type: m.type,
          tiles: [...m.tiles],
          kind: m.kind,
          from: m.from,
          calledTile: m.calledTile,
          actualTiles: r.phase === 'ended' && m.actualTiles ? [...m.actualTiles] : undefined,
        })),
        discards: p.discards.map((d) => ({
          tile: d.tile,
          tsumogiri: d.tsumogiri,
          riichi: d.riichi,
          called: d.called,
          calledBy: d.calledBy,
          skillBlocked: d.skillBlocked,
        })),
        kita: [...p.kita],
        waits,
        tenpai,
        skill: game.players[p.seat].skillRevealed ? p.skill : null,
        skillRevealed: game.players[p.seat].skillRevealed,
        chainKind: game.players[p.seat].skillRevealed ? p.skillState.chainKind ?? null : null,
        lockedKinds:
          !spectator && p.seat === viewSeat && p.skillState.lockedCounts
            ? Object.keys(p.skillState.lockedCounts)
                .map(Number)
                .filter((k) => (p.skillState.lockedCounts?.[k] ?? 0) > 0)
            : null,
      };
    });

    const pending = r.pending && r.phase === 'calls'
      ? {
          kind: r.pending.kind,
          from: r.pending.from,
          tile: r.pending.tile,
          seats: Object.keys(r.pending.options).map(Number),
          responded: Object.keys(r.pending.responses).map(Number),
        }
      : null;

    roundView = {
      roundWind: r.roundWind,
      handNumber: r.handNumber,
      honba: r.honba,
      riichiSticks: game.riichiSticks,
      dealer: r.dealer,
      turn: r.turn,
      doraIndicators: [...r.doraIndicators],
      kanCount: r.kanCount,
      remainingLive: r.liveWall.length,
      rinshanRemaining: r.rinshan.length,
      players,
      logs: [...r.logs],
      context: r.phase,
      pending,
      lastDiscard: r.lastDiscard ? { ...r.lastDiscard } : null,
      roundLabel: roundLabel(r.roundWind, r.handNumber),
    };
  }

  return {
    gameId: opts.gameId ?? 'game',
    rules: { ...game.rules },
    mySeat: viewSeat,
    spectator,
    stage,
    round: roundView,
    actions,
    roundResult: r?.result ?? null,
    finalResult: game.finalResult,
    readySeats: [...game.readySeats].sort((a, b) => a - b),
    myWaits: actions.waits,
    prompt: promptView,
    promptSeat,
    skillActivation: r?.skillActivation ? { ...r.skillActivation } : null,
  };
}

export function kindOfTile(tile: Tile): number {
  return kindOf(tile);
}

// ------------------------------------------------------------------
// Full-information replay snapshots (accessible only via replay API)
// ------------------------------------------------------------------

export interface ReplaySnapshotPlayer {
  seat: number;
  name: string;
  isBot: boolean;
  points: number;
  wind: number;
  dealer: boolean;
  riichi: boolean;
  doubleRiichi: boolean;
  ippatsu: boolean;
  tempFuriten: boolean;
  riichiFuriten: boolean;
  hand: Tile[];
  melds: ClientMeldView[];
  discards: ClientDiscardView[];
  kita: Tile[];
  waits: number[];
  tenpai: boolean;
  skill?: SkillId | null;
  skillRevealed?: boolean;
  chainKind?: number | null;
  copySelection?: Tile[];
  lockedKinds?: number[];
}

export interface ReplaySnapshotRound {
  roundWind: number;
  handNumber: number;
  honba: number;
  riichiSticks: number;
  dealer: number;
  turn: number;
  doraIndicators: Tile[];
  kanCount: number;
  remainingLive: number;
  players: ReplaySnapshotPlayer[];
  lastDiscard: { seat: number; tile: Tile } | null;
  roundLabel: string;
  phase: RoundPhase;
}

export interface ReplaySnapshot {
  stage: GameStage;
  round: ReplaySnapshotRound | null;
  roundResult: RoundResultView | null;
  finalResult: FinalResultView | null;
}

export function serializeReplaySnapshot(game: MahjongGame): ReplaySnapshot {
  const r = game.round;
  const stage = getGameStage(game);
  if (!r) {
    return { stage, round: null, roundResult: null, finalResult: game.finalResult };
  }
  const n = game.playerCount;
  const revealed = new Map<number, RevealedHand>();
  if (r.result) {
    for (const rev of r.result.revealed) revealed.set(rev.seat, rev);
  }

  const players: ReplaySnapshotPlayer[] = r.players.map((p) => {
    const wind = (p.seat - r.dealer + n) % n;
    const rev = revealed.get(p.seat);
    return {
      seat: p.seat,
      name: game.players[p.seat].name,
      isBot: game.players[p.seat].isBot,
      points: game.players[p.seat].points,
      wind,
      dealer: p.seat === r.dealer,
      riichi: p.riichi,
      doubleRiichi: p.doubleRiichi,
      ippatsu: p.ippatsu,
      tempFuriten: p.tempFuriten,
      riichiFuriten: p.riichiFuriten,
      hand: rev ? sortTiles(rev.hand) : sortTiles(p.concealed),
      melds: p.melds.map((m) => ({
        type: m.type,
        tiles: [...m.tiles],
        kind: m.kind,
        from: m.from,
        calledTile: m.calledTile,
        actualTiles: r.phase === 'ended' && m.actualTiles ? [...m.actualTiles] : undefined,
      })),
      discards: p.discards.map((d) => ({
        tile: d.tile,
        tsumogiri: d.tsumogiri,
        riichi: d.riichi,
        called: d.called,
        calledBy: d.calledBy,
        skillBlocked: d.skillBlocked,
      })),
      kita: [...p.kita],
      waits: rev ? [...rev.waits] : [],
      tenpai: rev ? rev.tenpai : false,
      skill: p.skill,
      skillRevealed: game.players[p.seat].skillRevealed,
      chainKind: p.skillState.chainKind ?? null,
      copySelection: p.skillState.copySelection ? [...p.skillState.copySelection] : undefined,
      lockedKinds: p.skillState.lockedCounts
        ? Object.keys(p.skillState.lockedCounts)
            .map(Number)
            .filter((k) => (p.skillState.lockedCounts?.[k] ?? 0) > 0)
        : undefined,
    };
  });

  return {
    stage,
    round: {
      roundWind: r.roundWind,
      handNumber: r.handNumber,
      honba: r.honba,
      riichiSticks: game.riichiSticks,
      dealer: r.dealer,
      turn: r.turn,
      doraIndicators: [...r.doraIndicators],
      kanCount: r.kanCount,
      remainingLive: r.liveWall.length,
      players,
      lastDiscard: r.lastDiscard ? { ...r.lastDiscard } : null,
      roundLabel: roundLabel(r.roundWind, r.handNumber),
      phase: r.phase,
    },
    roundResult: r.result ?? null,
    finalResult: game.finalResult,
  };
}
