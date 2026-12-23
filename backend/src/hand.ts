import type { Tile } from './types';
import { ORPHAN_KINDS, countKinds, kindOf, validKinds } from './tiles';

export interface SetShape {
  type: 'sequence' | 'triplet';
  kind: number; // sequence: lowest tile kind; triplet: tile kind
}

export interface HandShape {
  pair: number;
  sets: SetShape[];
}

export interface WinningShapes {
  standard: HandShape[];
  chiitoi: boolean;
  kokushi: boolean;
}

export function countsFromTiles(tiles: Tile[]): number[] {
  return countKinds(tiles);
}

function sumCounts(counts: number[]): number {
  let s = 0;
  for (let i = 0; i < 34; i++) s += counts[i];
  return s;
}

export function findAllStandardShapes(countsIn: number[], setsNeeded: number): HandShape[] {
  if (setsNeeded < 0 || setsNeeded > 4) return [];
  const counts = [...countsIn];
  if (sumCounts(counts) !== setsNeeded * 3 + 2) return [];
  const results: HandShape[] = [];
  for (let pair = 0; pair < 34; pair++) {
    if (counts[pair] < 2) continue;
    counts[pair] -= 2;
    const work = [...counts];
    const sets: SetShape[] = [];
    const cb = (need: number) => {
      if (need === 0) {
        for (let i = 0; i < 34; i++) if (work[i] !== 0) return;
        results.push({ pair, sets: sets.map((s) => ({ ...s })) });
        return;
      }
      let i = 0;
      while (i < 34 && work[i] === 0) i++;
      if (i >= 34) return;
      if (work[i] >= 3) {
        work[i] -= 3;
        sets.push({ type: 'triplet', kind: i });
        cb(need - 1);
        sets.pop();
        work[i] += 3;
      }
      if (i < 27 && i % 9 <= 6 && work[i + 1] > 0 && work[i + 2] > 0) {
        work[i]--;
        work[i + 1]--;
        work[i + 2]--;
        sets.push({ type: 'sequence', kind: i });
        cb(need - 1);
        sets.pop();
        work[i]++;
        work[i + 1]++;
        work[i + 2]++;
      }
    };
    cb(setsNeeded);
    counts[pair] += 2;
  }
  return results;
}

export function isChiitoiCounts(counts: number[]): boolean {
  if (sumCounts(counts) !== 14) return false;
  let pairs = 0;
  for (let k = 0; k < 34; k++) {
    if (counts[k] === 2) pairs++;
    else if (counts[k] !== 0) return false;
  }
  return pairs === 7;
}

export function isKokushiCounts(counts: number[]): boolean {
  if (sumCounts(counts) !== 14) return false;
  let pair = 0;
  let total = 0;
  for (let k = 0; k < 34; k++) {
    if (!ORPHAN_KINDS.includes(k)) {
      if (counts[k] !== 0) return false;
      continue;
    }
    total += counts[k];
    if (counts[k] === 2) pair++;
    else if (counts[k] !== 1 && counts[k] !== 0) return false;
  }
  return total === 14 && pair === 1;
}

export function isKokushi13Wait(counts: number[]): boolean {
  if (sumCounts(counts) !== 13) return false;
  return ORPHAN_KINDS.every((k) => counts[k] >= 1);
}

export function getWinningShapes(counts: number[], meldCount: number): WinningShapes {
  const expected = 14 - 3 * meldCount;
  if (sumCounts(counts) !== expected) return { standard: [], chiitoi: false, kokushi: false };
  const standard = findAllStandardShapes(counts, 4 - meldCount);
  const chiitoi = meldCount === 0 && isChiitoiCounts(counts);
  const kokushi = meldCount === 0 && isKokushiCounts(counts);
  return { standard, chiitoi, kokushi };
}

export function isCompleteStructure(counts: number[], meldCount: number): boolean {
  const shapes = getWinningShapes(counts, meldCount);
  return shapes.standard.length > 0 || shapes.chiitoi || shapes.kokushi;
}

export function getWaitsFromCounts(
  countsIn: number[],
  meldCount: number,
  sanma: boolean,
  maxCounts?: number[],
): number[] {
  const expected = 13 - 3 * meldCount;
  if (expected < 1 || sumCounts(countsIn) !== expected) return [];
  const counts = [...countsIn];
  const waits: number[] = [];
  for (const k of validKinds(sanma)) {
    if (counts[k] >= (maxCounts?.[k] ?? 4)) continue;
    counts[k]++;
    if (isCompleteStructure(counts, meldCount)) waits.push(k);
    counts[k]--;
  }
  return waits;
}

const shantenCache = new Map<string, number>();

function standardShantenCore(countsIn: number[], fixedMelds: number): number {
  const maxMentsu = 4 - fixedMelds;
  let best = 8;
  const counts = [...countsIn];

  const dfs = (i: number, m: number, t: number, pair: boolean) => {
    while (i < 34 && counts[i] === 0) i++;
    if (i >= 34) {
      const usableT = Math.min(t, 4 - fixedMelds - m);
      const val = 8 - 2 * (fixedMelds + m) - usableT - (pair ? 1 : 0);
      if (val < best) best = val;
      return;
    }
    // Ignore remaining copies of this tile.
    dfs(i + 1, m, t, pair);

    if (m < maxMentsu) {
      if (counts[i] >= 3) {
        counts[i] -= 3;
        dfs(i, m + 1, t, pair);
        counts[i] += 3;
      }
      if (i < 27 && i % 9 <= 6 && counts[i + 1] > 0 && counts[i + 2] > 0) {
        counts[i]--;
        counts[i + 1]--;
        counts[i + 2]--;
        dfs(i, m + 1, t, pair);
        counts[i]++;
        counts[i + 1]++;
        counts[i + 2]++;
      }
    }

    if (!pair && counts[i] >= 2) {
      counts[i] -= 2;
      dfs(i, m, t, true);
      counts[i] += 2;
    }

    if (m + t < maxMentsu && counts[i] >= 2) {
      counts[i] -= 2;
      dfs(i, m, t + 1, pair);
      counts[i] += 2;
    }
    if (m + t < maxMentsu && i < 27 && i % 9 <= 7 && counts[i + 1] > 0) {
      counts[i]--;
      counts[i + 1]--;
      dfs(i, m, t + 1, pair);
      counts[i]++;
      counts[i + 1]++;
    }
    if (m + t < maxMentsu && i < 27 && i % 9 <= 6 && counts[i + 2] > 0) {
      counts[i]--;
      counts[i + 2]--;
      dfs(i, m, t + 1, pair);
      counts[i]++;
      counts[i + 2]++;
    }
  };

  dfs(0, 0, 0, false);
  return best;
}

function chiitoiShanten(counts: number[]): number {
  let pairs = 0;
  let distinct = 0;
  for (let k = 0; k < 34; k++) {
    if (counts[k] >= 2) pairs++;
    if (counts[k] >= 1) distinct++;
  }
  return 6 - pairs + Math.max(0, 7 - distinct);
}

function kokushiShanten(counts: number[]): number {
  let unique = 0;
  let pair = false;
  for (const k of ORPHAN_KINDS) {
    if (counts[k] >= 1) unique++;
    if (counts[k] >= 2) pair = true;
  }
  return 13 - unique - (pair ? 1 : 0);
}

export function computeShanten(countsIn: number[], meldCount: number, sanma: boolean): number {
  const key = `${countsIn.join('')}|${meldCount}`;
  const cached = shantenCache.get(key);
  if (cached !== undefined) return cached;

  let best = standardShantenCore(countsIn, meldCount);
  if (meldCount === 0) {
    best = Math.min(best, chiitoiShanten(countsIn), kokushiShanten(countsIn));
  }
  if (shantenCache.size > 200000) shantenCache.clear();
  shantenCache.set(key, best);
  return best;
}

export function getWaitsForTiles(concealed: Tile[], meldCount: number, sanma: boolean): number[] {
  return getWaitsFromCounts(countsFromTiles(concealed), meldCount, sanma);
}

export function isTenpaiHand(concealed: Tile[], meldCount: number, sanma: boolean): boolean {
  return getWaitsForTiles(concealed, meldCount, sanma).length > 0;
}

export function removeTile(concealed: Tile[], tile: Tile): Tile[] | null {
  const idx = concealed.indexOf(tile);
  if (idx < 0) return null;
  const out = [...concealed];
  out.splice(idx, 1);
  return out;
}

export function kindOfTile(tile: Tile): number {
  return kindOf(tile);
}
