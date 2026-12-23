import type { GameRules, Tile } from '../types';

export const KIND_CODES: string[] = [
  '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
  '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
  '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
  'E', 'S', 'W', 'N', 'P', 'F', 'C',
];

export const RED_KINDS = [4, 13, 22];

export function kindOf(tile: Tile): number {
  if (tile === '0m') return 4;
  if (tile === '0p') return 13;
  if (tile === '0s') return 22;
  const idx = KIND_CODES.indexOf(tile);
  return idx < 0 ? 0 : idx;
}

export function isRedTile(tile: Tile): boolean {
  return tile === '0m' || tile === '0p' || tile === '0s';
}

export function tileFromKind(kind: number, red = false): Tile {
  if (red) {
    if (kind === 4) return '0m';
    if (kind === 13) return '0p';
    if (kind === 22) return '0s';
  }
  return KIND_CODES[kind] ?? 'E';
}

const WIND_NAMES: Record<string, string> = { E: '东', S: '南', W: '西', N: '北' };
const DRAGON_NAMES: Record<string, string> = { P: '白', F: '发', C: '中' };
const SUIT_NAMES: Record<string, string> = { m: '万', p: '筒', s: '索' };

export function tileLabel(tile: Tile): string {
  if (tile === '0m') return '赤5万';
  if (tile === '0p') return '赤5筒';
  if (tile === '0s') return '赤5索';
  if (WIND_NAMES[tile]) return WIND_NAMES[tile];
  if (DRAGON_NAMES[tile]) return DRAGON_NAMES[tile];
  if (tile.length < 2) return tile;
  return `${tile[0]}${SUIT_NAMES[tile[1]] ?? tile[1]}`;
}

export function kindLabel(kind: number): string {
  return tileLabel(tileFromKind(kind));
}

export function kindLabels(kinds: number[] | null | undefined): string {
  if (!kinds || kinds.length === 0) return '无';
  return kinds.map(kindLabel).join('、');
}

export function windName(rel: number): string {
  return ['东', '南', '西', '北'][rel] ?? '?';
}

export function roundWindName(roundWind: number): string {
  return ['东', '南', '西', '北'][roundWind] ?? '?';
}

export function roundLabel(roundWind: number, handNumber: number): string {
  return `${roundWindName(roundWind)}${handNumber}局`;
}

export function modeName(rules: GameRules): string {
  const people = rules.playerCount === 4 ? '四人' : '三人';
  const length = rules.length === 'east' ? '东风战' : '半庄战';
  return `${people}${length}`;
}

export function modeShort(rules: GameRules): string {
  return `${rules.playerCount === 4 ? '四麻' : '三麻'}·${rules.length === 'east' ? '东风' : '半庄'}`;
}

export function ruleSummary(rules: GameRules): { start: number; ret: number; uma: string; extra: string }[] {
  if (rules.playerCount === 4) {
    return [
      { start: 25000, ret: 30000, uma: '+15 / +5 / -5 / -15', extra: '赤宝牌 5万·5筒·5索各 1 枚' },
      { start: 0, ret: 0, uma: '', extra: '有食断 · 有后付 · 无食替 · 途中流局连庄' },
    ];
  }
  return [
    { start: 35000, ret: 40000, uma: '+15 / 0 / -15', extra: '赤宝牌 5筒·5索各 1 枚' },
    { start: 0, ret: 0, uma: '', extra: '无吃 · 拔北宝牌 · 自摸损 · 本场 200 点 · 不听罚符 2000 点' },
  ];
}

export function formatPoints(points: number): string {
  return points.toLocaleString('en-US');
}

export function formatScore(n: number): string {
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(1)}`;
}

export function relativeWind(seat: number, dealer: number, playerCount: number): number {
  return (seat - dealer + playerCount) % playerCount;
}

export function seatOrderFrom(dealer: number, playerCount: number): number[] {
  return Array.from({ length: playerCount }, (_, i) => (dealer + i) % playerCount);
}

export function eventNameForAction(action: any): string {
  // Reserved for future animation hooks.
  void action;
  return '';
}
