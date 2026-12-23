export type Tile = string;
export type PlayerCount = 3 | 4;
export type MatchLength = 'east' | 'south';

export const SKILL_NAMES: Record<string, string> = {
  blank: '一张白纸',
  reverse: '倒反天罡',
  absorb: '吸星大法',
  copy: '多多益善',
  zhong: '天下归中',
  watch: '守望莱茵',
  fa: '恭喜发财',
  rotate: '扭转乾坤',
  last: '最后一搏',
  fakekan: '瞒天过海',
  gift: '礼尚往来',
  peek: '窥里知命',
  chain: '铁索连环',
  throne: '黄金王座',
};

export interface GameRules {
  playerCount: PlayerCount;
  length: MatchLength;
  skillMode?: boolean;
  showSkillsAtStart?: boolean;
}

export interface SkillActivationView {
  id: number;
  seat: number;
  skill: string;
  name: string;
  at: number;
  durationMs: number;
}

export interface YakuItem {
  name: string;
  han: number;
}

export interface YakumanItem {
  name: string;
  yakuman: number;
}

export interface Payment {
  from: number;
  amount: number;
}

export interface ScoreGroup {
  type: 'sequence' | 'triplet' | 'kan' | 'pair' | 'kokushi';
  tiles: Tile[];
}

export interface WinCandidate {
  id: number;
  score: ScoreResult;
  logicalHand: Tile[];
  logicalWinTile: Tile;
  note?: string;
}

export interface ScoreResult {
  valid: boolean;
  groups?: ScoreGroup[];
  han: number;
  fu: number;
  yaku: YakuItem[];
  yakuman: YakumanItem[];
  yakumanUnits: number;
  limitLabel: string;
  basePoints: number;
  basePayments: Payment[];
  payments: Payment[];
  baseTotal: number;
  honbaBonus: number;
  total: number;
  pointsLabel: string;
  skillNote?: string;
  error?: string;
}

export type CallType = 'ron' | 'pon' | 'chi' | 'kan';
export type MeldType = 'chi' | 'pon' | 'ankan' | 'minkan' | 'kakan';

export interface CallOption {
  id: string;
  type: CallType;
  tile: Tile;
  chiTiles?: Tile[];
  preview?: ScoreResult;
  winCandidates?: WinCandidate[];
}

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
  skill: string | null;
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
  context: 'prompt' | 'discard' | 'calls' | 'ended';
  pending: PendingView | null;
  lastDiscard: { seat: number; tile: Tile } | null;
  roundLabel: string;
}

export interface ActionsView {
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

export interface SkillPromptChoice {
  id: string;
  label: string;
  detail?: string;
}

export interface SkillPromptTile {
  index: number;
  tile: Tile;
}

export interface SkillPromptView {
  id: string;
  seat: number;
  skill: string;
  kind: 'confirm' | 'options' | 'tiles';
  title: string;
  message?: string;
  choices?: SkillPromptChoice[];
  tiles?: SkillPromptTile[];
  selectCount?: number;
  originalTile?: Tile;
}

export interface WinnerInfo {
  seat: number;
  from: number | null;
  winningTile: Tile;
  tsumo: boolean;
  score: ScoreResult;
  hand: Tile[];
  logicalHand?: Tile[];
  melds: ClientMeldView[];
  kita: Tile[];
}

export interface RevealedHand {
  seat: number;
  hand: Tile[];
  melds: ClientMeldView[];
  kita: Tile[];
  waits: number[];
  tenpai: boolean;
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
  via?: 'chankan' | 'robbing-kita' | 'robbing-ankan' | 'gift' | 'return' | 'absorb';
  delta: number[];
  tenpaiSeats: number[];
  notenSeats: number[];
  nagashiSeats?: number[];
  abortiveReason?: 'nine-terminals' | 'four-winds' | 'four-riichi' | 'four-kans';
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
  reasonCode: 'tobi' | 'agari-yame' | 'scheduled' | 'extension' | 'max-extension';
  reason: string;
  finalRoundLabel: string;
  standings: FinalStanding[];
  sticksAwardedTo: number | null;
}

export type GameStage = 'prompt' | 'discard' | 'calls' | 'roundEnded' | 'matchEnded';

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

export interface GamePush {
  gameId: string;
  roomId: string;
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
  advanceAt: number | null;
  version: number;
  timeControl: TimeControlView;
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
  phase: 'waiting' | 'playing' | 'finished';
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

export interface AuthUser {
  id: number;
  username: string;
  nickname: string;
  role: 'user' | 'admin';
  isGuest: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface UserStats {
  matches: number;
  wins: number;
  winRate: number;
  avgRank: number | null;
  bestScore: number | null;
}

export interface BehaviorLogView {
  id: number;
  userId: number | null;
  username: string | null;
  action: string;
  detail: string | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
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
  payload?: any;
  createdAt: string;
}

export interface MatchDetail extends MatchSummary {
  finalResult: FinalResultView;
  events: MatchEventView[];
}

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
  skill?: string | null;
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
  phase: 'prompt' | 'discard' | 'calls' | 'ended';
}

export interface ReplaySnapshot {
  stage: GameStage;
  round: ReplaySnapshotRound | null;
  roundResult: RoundResultView | null;
  finalResult: FinalResultView | null;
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

export interface AckResult {
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}
