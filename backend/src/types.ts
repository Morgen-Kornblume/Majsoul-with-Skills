export type Tile = string;
export type PlayerCount = 3 | 4;
export type MatchLength = 'east' | 'south';

export const SKILL_IDS = [
  'blank',
  'reverse',
  'absorb',
  'copy',
  'zhong',
  'watch',
  'fa',
  'rotate',
  'last',
  'fakekan',
  'gift',
  'peek',
  'chain',
  'throne',
] as const;

export type SkillId = (typeof SKILL_IDS)[number];

export const SKILL_NAMES: Record<SkillId, string> = {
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
  /** Whether skills are visible from the start of a skill-mode match (default true). */
  showSkillsAtStart?: boolean;
}

export const SKILL_ANIMATION_MS = 1600;

export interface SkillActivationView {
  id: number;
  seat: number;
  skill: SkillId;
  name: string;
  at: number;
  durationMs: number;
}

export interface RuleConstants {
  sanma: boolean;
  startPoints: number;
  returnPoints: number;
  uma: number[];
  honbaUnit: number;
  honbaPerPayer: number;
  notenPenalty: number;
  liveWallSize: number;
  deadWallSize: number;
  rinshanCount: number;
  redFiveKinds: number[];
  roundWindNames: string[];
}

export function ruleConstants(rules: GameRules): RuleConstants {
  if (rules.playerCount === 3) {
    return {
      sanma: true,
      startPoints: 35000,
      returnPoints: 40000,
      uma: [15, 0, -15],
      honbaUnit: 200,
      honbaPerPayer: 100,
      notenPenalty: 2000,
      liveWallSize: 94,
      deadWallSize: 14,
      rinshanCount: 8,
      redFiveKinds: [13, 22],
      roundWindNames: ['东', '南', '西', '北'],
    };
  }
  return {
    sanma: false,
    startPoints: 25000,
    returnPoints: 30000,
    uma: [15, 5, -5, -15],
    honbaUnit: 300,
    honbaPerPayer: 100,
    notenPenalty: 3000,
    liveWallSize: 122,
    deadWallSize: 14,
    rinshanCount: 4,
    redFiveKinds: [4, 13, 22],
    roundWindNames: ['东', '南', '西', '北'],
  };
}

export type MeldType = 'chi' | 'pon' | 'ankan' | 'minkan' | 'kakan';

export interface Meld {
  type: MeldType;
  tiles: Tile[];
  kind: number;
  from: number;
  calledTile?: Tile;
  /** Physical tiles concealed under a fake ankan (瞒天过海). */
  actualTiles?: Tile[];
}

export type RoundPhase = 'prompt' | 'discard' | 'calls' | 'ended';

export interface Discard {
  tile: Tile;
  tsumogiri: boolean;
  riichi: boolean;
  called: boolean;
  calledBy?: number;
  skillBlocked?: boolean;
}

export type CallType = 'ron' | 'pon' | 'chi' | 'kan';

export interface CallOption {
  id: string;
  type: CallType;
  tile: Tile;
  chiTiles?: Tile[];
  preview?: ScoreResult;
  winCandidates?: WinCandidate[];
}

export type WindowKind = 'discard' | 'kakan' | 'kita' | 'ankan';

export interface PendingWindow {
  kind: WindowKind;
  tile: Tile;
  from: number;
  options: Record<number, CallOption[]>;
  responses: Record<number, string>;
  winCandidateSelections?: Record<number, number>;
  riichiDeclaration?: boolean;
  houtei?: boolean;
  declaration?: { kind: number; addedTile?: Tile; fakeTiles?: Tile[] };
}

export interface YakuItem {
  name: string;
  han: number;
}

export interface YakumanItem {
  name: string;
  yakuman: number;
}

export type ScoreGroupType = 'sequence' | 'triplet' | 'kan' | 'pair' | 'kokushi';

export interface ScoreGroup {
  type: ScoreGroupType;
  tiles: Tile[];
}

export interface WinCandidate {
  id: number;
  score: ScoreResult;
  logicalHand: Tile[];
  logicalWinTile: Tile;
  note?: string;
}

export interface Payment {
  from: number;
  amount: number;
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
  skill: SkillId;
  kind: 'confirm' | 'options' | 'tiles';
  title: string;
  message?: string;
  choices?: SkillPromptChoice[];
  tiles?: SkillPromptTile[];
  selectCount?: number;
  /** For target return prompts: the tile originally gifted (AI can return it directly). */
  originalTile?: Tile;
}
