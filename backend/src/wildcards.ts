import type { Tile } from './types';
import { countsFromTiles, getWinningShapes } from './hand';
import { CHUN, HAKU, kindOf, tileCode, tileLabel, validKinds } from './tiles';

export type WildcardSkill = 'blank' | 'zhong';

export interface WildcardAssignment {
  logical: Tile[];
  logicalWinTile: Tile;
}

const WILD_KIND: Record<WildcardSkill, number> = { blank: HAKU, zhong: CHUN };
const BLANK_SUIT_OPTIONS: Tile[][] = [
  ['P', '1m', '9m'],
  ['P', '1p', '9p'],
  ['P', '1s', '9s'],
];
const ZHONG_OPTIONS: Tile[] = ['C', 'E', 'S', 'W', 'N'];

const assignmentCache = new Map<string, WildcardAssignment[]>();

function optionsFor(skill: WildcardSkill): Tile[][] {
  if (skill === 'zhong') return [ZHONG_OPTIONS];
  return BLANK_SUIT_OPTIONS;
}

/** Enumerates unique logical substitutions for 一张白纸 / 天下归中 using only concealed hand tiles. */
export function wildcardAssignments(
  physical: Tile[],
  winTile: Tile,
  skill: WildcardSkill,
  maxCache = 50000,
): WildcardAssignment[] {
  const wildKind = WILD_KIND[skill];
  const wildIndices: number[] = [];
  for (let i = 0; i < physical.length; i++) {
    if (kindOf(physical[i]) === wildKind) wildIndices.push(i);
  }
  if (wildIndices.length === 0) {
    return [{ logical: [...physical], logicalWinTile: winTile }];
  }
  const cacheKey = `${skill}|${physical.join(',')}|${winTile}`;
  const cached = assignmentCache.get(cacheKey);
  if (cached) return cached;

  const winKind = kindOf(winTile);
  const winIsWild = winKind === wildKind;
  const winIndexPhysical = winIsWild ? physical.lastIndexOf(winTile) : physical.indexOf(winTile);
  const seen = new Set<string>();
  const results: WildcardAssignment[] = [];

  for (const options of optionsFor(skill)) {
    const n = wildIndices.length;
    const total = Math.pow(options.length, n);
    for (let mask = 0; mask < total; mask++) {
      const logical = [...physical];
      let rem = mask;
      for (let j = 0; j < n; j++) {
        const opt = options[rem % options.length];
        rem = Math.floor(rem / options.length);
        logical[wildIndices[j]] = opt;
      }
      const winOptionIndices: number[] = [];
      if (winIsWild) {
        for (let j = 0; j < n; j++) {
          if (wildIndices[j] === winIndexPhysical) winOptionIndices.push(j);
        }
        // Any identical copy can be treated as the winning physical tile.
        for (let j = 0; j < n; j++) if (!winOptionIndices.includes(j)) winOptionIndices.push(j);
      }
      const logicalWins = winIsWild
        ? [...new Set(winOptionIndices.map((j) => logical[wildIndices[j]]))]
        : [winTile];
      for (const logicalWinTile of logicalWins) {
        const key = `${logical.join(',')}|${logicalWinTile}`;
        if (seen.has(key)) continue;
        seen.add(key);
        // Non-wildcard tiles keep their physical code (including red fives) so dora/red counting is preserved.
        results.push({ logical: [...logical], logicalWinTile });
      }
    }
  }
  if (assignmentCache.size > maxCache) assignmentCache.clear();
  assignmentCache.set(cacheKey, results);
  return results;
}

export function isWildcardComplete(
  physicalWithWin: Tile[],
  winTile: Tile,
  meldCount: number,
  skill: WildcardSkill,
): boolean {
  for (const a of wildcardAssignments(physicalWithWin, winTile, skill)) {
    const shapes = getWinningShapes(countsFromTiles(a.logical), meldCount);
    if (shapes.standard.length > 0 || shapes.chiitoi || shapes.kokushi) return true;
  }
  return false;
}

const waitCache = new Map<string, number[]>();

export function getWildcardWaits(
  concealed: Tile[],
  meldCount: number,
  sanma: boolean,
  skill: WildcardSkill,
  maxCounts?: number[],
): number[] {
  const key = `${skill}|${concealed.slice().sort().join(',')}|${meldCount}|${sanma}|${maxCounts?.join('') ?? ''}`;
  const cached = waitCache.get(key);
  if (cached) return [...cached];
  const counts = countsFromTiles(concealed);
  const waits: number[] = [];
  for (const k of validKinds(sanma)) {
    if (counts[k] >= (maxCounts?.[k] ?? 4)) continue;
    const added = tileCode(k);
    if (isWildcardComplete([...concealed, added], added, meldCount, skill)) waits.push(k);
  }
  if (waitCache.size > 50000) waitCache.clear();
  waitCache.set(key, waits);
  return [...waits];
}

/** Helpers used by UI/log summaries to describe substituted wildcard tiles. */
export function wildcardNote(physical: Tile[], logical: Tile[], skill: WildcardSkill): string | undefined {
  const pairs: string[] = [];
  for (let i = 0; i < physical.length; i++) {
    const pk = kindOf(physical[i]);
    const lk = kindOf(logical[i]);
    if (pk === WILD_KIND[skill] && lk !== pk) pairs.push(`${tileLabel(tileCode(pk))}→${tileLabel(tileCode(lk))}`);
  }
  if (pairs.length === 0) return undefined;
  return `${skill === 'blank' ? '一张白纸' : '天下归中'}：${pairs.join(' ')}`;
}
