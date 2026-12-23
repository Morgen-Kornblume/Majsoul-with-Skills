import type { Tile } from './types';

export const EAST = 27;
export const SOUTH = 28;
export const WEST = 29;
export const NORTH = 30;
export const NORTH_KIND = 30;
export const HAKU = 31;
export const HATSU = 32;
export const CHUN = 33;

export const WIND_KINDS = [27, 28, 29, 30];
export const DRAGON_KINDS = [31, 32, 33];
export const ORPHAN_KINDS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
export const GREEN_KINDS = new Set([19, 20, 21, 23, 25, 32]);
export const RED_FIVE_KINDS = [4, 13, 22];

export const KIND_CODES: string[] = [
  '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
  '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
  '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
  'E', 'S', 'W', 'N', 'P', 'F', 'C',
];

const WIND_NAMES: Record<string, string> = { E: '东', S: '南', W: '西', N: '北' };
const DRAGON_NAMES: Record<string, string> = { P: '白', F: '发', C: '中' };
const SUIT_NAMES: Record<string, string> = { m: '万', p: '筒', s: '索' };

export function kindOf(tile: Tile): number {
  if (tile === '0m') return 4;
  if (tile === '0p') return 13;
  if (tile === '0s') return 22;
  const idx = KIND_CODES.indexOf(tile);
  if (idx < 0) throw new Error(`Unknown tile: ${tile}`);
  return idx;
}

export function isRed(tile: Tile): boolean {
  return tile === '0m' || tile === '0p' || tile === '0s';
}

export function isRedKind(kind: number): boolean {
  return RED_FIVE_KINDS.includes(kind);
}

export function tileCode(kind: number, red = false): Tile {
  if (red) {
    if (kind === 4) return '0m';
    if (kind === 13) return '0p';
    if (kind === 22) return '0s';
  }
  return KIND_CODES[kind];
}

export function sortTiles(tiles: Tile[]): Tile[] {
  return [...tiles].sort((a, b) => {
    const ka = kindOf(a);
    const kb = kindOf(b);
    if (ka !== kb) return ka - kb;
    return (isRed(a) ? 0 : 1) - (isRed(b) ? 0 : 1);
  });
}

export function suitOf(kind: number): number {
  return kind < 27 ? Math.floor(kind / 9) : -1;
}

export function rankOf(kind: number): number {
  return kind < 27 ? (kind % 9) + 1 : 0;
}

export function isNumbered(kind: number): boolean {
  return kind >= 0 && kind < 27;
}

export function isHonor(kind: number): boolean {
  return kind >= 27 && kind <= 33;
}

export function isWind(kind: number): boolean {
  return kind >= 27 && kind <= 30;
}

export function isDragon(kind: number): boolean {
  return kind >= 31 && kind <= 33;
}

export function isTerminal(kind: number): boolean {
  return isNumbered(kind) && (rankOf(kind) === 1 || rankOf(kind) === 9);
}

export function isSimple(kind: number): boolean {
  return isNumbered(kind) && rankOf(kind) >= 2 && rankOf(kind) <= 8;
}

export function isOrphan(kind: number): boolean {
  return isTerminal(kind) || isHonor(kind);
}

export function isSanmaKind(kind: number): boolean {
  // 2m..8m are removed in sanma (kinds 1..7)
  return kind < 1 || kind > 7;
}

export function validKinds(sanma: boolean): number[] {
  const out: number[] = [];
  for (let k = 0; k < 34; k++) {
    if (sanma && !isSanmaKind(k)) continue;
    out.push(k);
  }
  return out;
}

export function nextDoraKind(kind: number, sanma: boolean): number {
  if (kind < 27) {
    const suit = Math.floor(kind / 9);
    const rankIdx = kind % 9;
    if (sanma && suit === 0) {
      // In sanma 1m and 9m point at each other.
      return kind === 0 ? 8 : 0;
    }
    return suit * 9 + ((rankIdx + 1) % 9);
  }
  if (kind <= 30) {
    return 27 + ((kind - 27 + 1) % 4);
  }
  return 31 + ((kind - 31 + 1) % 3);
}

export function buildWall(playerCount: 3 | 4): Tile[] {
  const sanma = playerCount === 3;
  const tiles: Tile[] = [];
  for (let k = 0; k < 34; k++) {
    if (sanma && !isSanmaKind(k)) continue;
    for (let c = 0; c < 4; c++) tiles.push(KIND_CODES[k]);
  }
  const redKinds = sanma ? [13, 22] : [4, 13, 22];
  for (const rk of redKinds) {
    const idx = tiles.indexOf(KIND_CODES[rk]);
    if (idx >= 0) tiles[idx] = tileCode(rk, true);
  }
  return tiles;
}

export function shuffle<T>(arr: T[], rng: () => number = Math.random): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function tileLabel(tile: Tile): string {
  if (tile === '0m') return '赤5万';
  if (tile === '0p') return '赤5筒';
  if (tile === '0s') return '赤5索';
  if (WIND_NAMES[tile]) return WIND_NAMES[tile];
  if (DRAGON_NAMES[tile]) return DRAGON_NAMES[tile];
  const digit = tile[0];
  const suit = tile[1];
  return `${digit}${SUIT_NAMES[suit] ?? suit}`;
}

export function kindLabel(kind: number): string {
  return tileLabel(tileCode(kind));
}

export function windName(relativeWind: number): string {
  return ['东', '南', '西', '北'][relativeWind] ?? '?';
}

export function roundWindName(roundWind: number): string {
  return ['东', '南', '西', '北'][roundWind] ?? '?';
}

export function roundLabel(roundWind: number, handNumber: number): string {
  return `${roundWindName(roundWind)}${handNumber}局`;
}

export function countKinds(tiles: Tile[]): number[] {
  const counts = new Array<number>(34).fill(0);
  for (const t of tiles) counts[kindOf(t)]++;
  return counts;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
