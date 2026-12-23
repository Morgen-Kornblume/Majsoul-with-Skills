export type Tile = string;
export type PlayerCount = 3 | 4;
export type MatchLength = 'east' | 'south';

export interface GameRules {
  playerCount: PlayerCount;
  length: MatchLength;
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
}

export type RoundPhase = 'discard' | 'calls' | 'ended';

export interface Discard {
  tile: Tile;
  tsumogiri: boolean;
  riichi: boolean;
  called: boolean;
  calledBy?: number;
}

export type CallType = 'ron' | 'pon' | 'chi' | 'kan';

export interface CallOption {
  id: string;
  type: CallType;
  tile: Tile;
  chiTiles?: Tile[];
  preview?: ScoreResult;
}

export type WindowKind = 'discard' | 'kakan' | 'kita' | 'ankan';

export interface PendingWindow {
  kind: WindowKind;
  tile: Tile;
  from: number;
  options: Record<number, CallOption[]>;
  responses: Record<number, string>;
  riichiDeclaration?: boolean;
  houtei?: boolean;
  declaration?: { kind: number; addedTile?: Tile };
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

export interface ScoreResult {
  valid: boolean;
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
  error?: string;
}
