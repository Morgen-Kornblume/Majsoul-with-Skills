import type { CallOption, Tile } from './types';
import { MahjongGame, type AvailableActions, type GameAction } from './game';
import {
  DRAGON_KINDS,
  isDragon,
  isHonor,
  isOrphan,
  isRed,
  isSimple,
  isTerminal,
  kindOf,
  nextDoraKind,
  suitOf,
  validKinds,
} from './tiles';
import { computeShanten, countsFromTiles, getWaitsFromCounts } from './hand';

function handShanten(concealed: Tile[], meldCount: number, sanma: boolean): number {
  return computeShanten(countsFromTiles(concealed), meldCount, sanma);
}

function ukeireOfCounts(counts: number[], meldCount: number, sanma: boolean, baseShanten: number): number {
  let total = 0;
  for (const k of validKinds(sanma)) {
    if (counts[k] >= 4) continue;
    counts[k]++;
    if (computeShanten(counts, meldCount, sanma) < baseShanten) {
      total += 4 - (counts[k] - 1);
    }
    counts[k]--;
  }
  return total;
}

function countKeptDora(
  game: MahjongGame,
  concealed: Tile[],
  seat: number,
): number {
  const r = game.round!;
  const p = r.players[seat];
  const sanma = game.constants.sanma;
  const physical: Tile[] = [...concealed, ...p.kita];
  for (const m of p.melds) physical.push(...m.tiles);
  let count = physical.filter(isRed).length;
  for (const ind of r.doraIndicators) {
    const target = nextDoraKind(kindOf(ind), sanma);
    for (const t of physical) if (kindOf(t) === target) count++;
  }
  return count;
}

interface DiscardEval {
  tile: Tile;
  shanten: number;
  ukeire: number;
  waiteCount: number;
  keepDora: number;
  badness: number;
}

function evaluateDiscard(
  game: MahjongGame,
  seat: number,
  tile: Tile,
  requireTenpai: boolean,
): DiscardEval | null {
  const r = game.round!;
  const p = r.players[seat];
  const sanma = game.constants.sanma;
  const idx = p.concealed.indexOf(tile);
  if (idx < 0) return null;
  const rest = [...p.concealed];
  rest.splice(idx, 1);
  const counts = countsFromTiles(rest);
  const meldCount = p.melds.length;
  const shanten = computeShanten(counts, meldCount, sanma);
  const waitKinds = getWaitsFromCounts(counts, meldCount, sanma);
  let ukeire = 0;
  if (shanten <= 0) {
    for (const k of waitKinds) ukeire += Math.max(0, 4 - counts[k]);
  } else if (shanten <= 2) {
    ukeire = ukeireOfCounts(counts, meldCount, sanma, shanten);
  } else {
    // For far-away hands, prefer keeping more connected tiles via a cheap proxy.
    ukeire = ukeireOfCounts(counts, meldCount, sanma, shanten);
  }
  if (requireTenpai && waitKinds.length === 0) return null;
  const keepDora = countKeptDora(game, rest, seat);
  const k = kindOf(tile);
  const badness = isHonor(k) ? 3 : isTerminal(k) ? 2 : k === 4 || k === 13 || k === 22 ? -2 : 0;
  return { tile, shanten, ukeire, waiteCount: waitKinds.length, keepDora, badness };
}

function betterDiscard(a: DiscardEval, b: DiscardEval): boolean {
  if (a.shanten !== b.shanten) return a.shanten < b.shanten;
  if (a.ukeire !== b.ukeire) return a.ukeire > b.ukeire;
  if (a.keepDora !== b.keepDora) return a.keepDora > b.keepDora;
  if (a.badness !== b.badness) return a.badness > b.badness;
  return a.tile < b.tile;
}

function pickBestDiscard(
  game: MahjongGame,
  seat: number,
  allowedKinds: number[] | null,
): DiscardEval | null {
  const r = game.round!;
  const p = r.players[seat];
  const seen = new Set<Tile>();
  let best: DiscardEval | null = null;
  for (const tile of p.concealed) {
    if (seen.has(tile)) continue;
    seen.add(tile);
    if (allowedKinds && !allowedKinds.includes(kindOf(tile))) continue;
    const ev = evaluateDiscard(game, seat, tile, allowedKinds != null);
    if (!ev) continue;
    if (!best || betterDiscard(ev, best)) best = ev;
  }
  return best;
}

function isYakuhai(kind: number, seatWind: number, roundWind: number): boolean {
  return isDragon(kind) || kind === 27 + seatWind || kind === 27 + roundWind;
}

function hasOpenYakuPotential(
  game: MahjongGame,
  seat: number,
  concealedAfter: Tile[],
  newMeldTiles: Tile[],
): boolean {
  const r = game.round!;
  const p = r.players[seat];
  const n = game.playerCount;
  const seatWind = (seat - game.dealer + n) % n;
  const roundWind = r.roundWind;

  const physical: Tile[] = [...concealedAfter];
  for (const m of p.melds) physical.push(...m.tiles);
  physical.push(...newMeldTiles);

  // Yakuhai already established or an existing honor triplet.
  const counts = countsFromTiles(physical);
  for (const dk of DRAGON_KINDS) if (counts[dk] >= 3) return true;
  if (counts[27 + seatWind] >= 3) return true;
  if (counts[27 + roundWind] >= 3) return true;

  // Tanyao: every tile is a simple.
  if (physical.every((t) => isSimple(kindOf(t)))) return true;

  // Honitsu / chinitsu direction: at most one numbered suit.
  const suits = new Set<number>();
  for (const t of physical) {
    const k = kindOf(t);
    if (k < 27) suits.add(suitOf(k));
  }
  if (suits.size <= 1) return true;

  // Toitoi direction.
  let tripletLike = 0;
  for (const m of p.melds) if (m.type !== 'chi') tripletLike++;
  if (newMeldTiles.length >= 3) tripletLike++;
  for (let k = 0; k < 34; k++) {
    if (counts[k] >= 3) tripletLike++;
    else if (counts[k] === 2) tripletLike += 0.5;
  }
  if (tripletLike >= 4) return true;
  return false;
}

interface CallSimulation {
  shanten: number;
  ukeire: number;
  potential: boolean;
  kind: number;
}

function simulateCall(game: MahjongGame, seat: number, opt: CallOption): CallSimulation | null {
  const r = game.round!;
  const p = r.players[seat];
  const sanma = game.constants.sanma;
  const k = kindOf(opt.tile);
  let concealedAfter = [...p.concealed];
  let newMeldTiles: Tile[] = [];

  if (opt.type === 'chi') {
    const chiTiles = opt.chiTiles ?? [];
    for (const ct of chiTiles) {
      const idx = concealedAfter.indexOf(ct);
      if (idx < 0) return null;
      concealedAfter.splice(idx, 1);
    }
    newMeldTiles = [opt.tile, ...chiTiles];
  } else if (opt.type === 'pon') {
    const matching = concealedAfter.filter((t) => kindOf(t) === k);
    if (matching.length < 2) return null;
    removeKinds(concealedAfter, k, 2);
    newMeldTiles = [opt.tile, opt.tile, opt.tile];
  } else if (opt.type === 'kan') {
    const matching = concealedAfter.filter((t) => kindOf(t) === k);
    if (matching.length < 3) return null;
    removeKinds(concealedAfter, k, 3);
    newMeldTiles = [opt.tile, opt.tile, opt.tile, opt.tile];
  } else {
    return null;
  }

  const meldCountAfter = p.melds.length + 1;
  const potential = hasOpenYakuPotential(game, seat, concealedAfter, newMeldTiles);
  if (!potential) return { shanten: 99, ukeire: 0, potential: false, kind: k };

  const equiv = concealedAfter.length + 3 * meldCountAfter;
  if (equiv === 14) {
    // Must discard one tile after chi/pon: pick the best resulting 13-tile hand.
    const seen = new Set<Tile>();
    let bestShanten = 99;
    let bestUkeire = 0;
    for (const tile of concealedAfter) {
      if (seen.has(tile)) continue;
      seen.add(tile);
      const rest = [...concealedAfter];
      rest.splice(rest.indexOf(tile), 1);
      const counts = countsFromTiles(rest);
      const sh = computeShanten(counts, meldCountAfter, sanma);
      let uk = 0;
      if (sh <= 2) {
        const waits = getWaitsFromCounts(counts, meldCountAfter, sanma);
        if (sh <= 0) {
          for (const wk of waits) uk += Math.max(0, 4 - counts[wk]);
        } else {
          uk = ukeireOfCounts(counts, meldCountAfter, sanma, sh);
        }
      }
      if (sh < bestShanten || (sh === bestShanten && uk > bestUkeire)) {
        bestShanten = sh;
        bestUkeire = uk;
      }
    }
    return { shanten: bestShanten, ukeire: bestUkeire, potential: true, kind: k };
  }

  // Daiminkan: hand is 13-equivalent before rinshan draw.
  const counts = countsFromTiles(concealedAfter);
  const sh = computeShanten(counts, meldCountAfter, sanma);
  const uk = ukeireOfCounts(counts, meldCountAfter, sanma, sh);
  return { shanten: sh, ukeire: uk, potential: true, kind: k };
}

function removeKinds(tiles: Tile[], kind: number, count: number): void {
  let left = count;
  for (let i = tiles.length - 1; i >= 0 && left > 0; i--) {
    if (kindOf(tiles[i]) === kind) {
      tiles.splice(i, 1);
      left--;
    }
  }
}

function chooseCall(game: MahjongGame, seat: number, actions: AvailableActions): GameAction {
  const r = game.round!;
  const p = r.players[seat];
  const calls = actions.calls;
  const ron = calls.find((c) => c.type === 'ron');
  if (ron) return { type: 'call', optionId: ron.id, winCandidate: 0 };

  const sanma = game.constants.sanma;
  const seatWind = (seat - game.dealer + game.playerCount) % game.playerCount;
  const shantenBefore = handShanten(p.concealed, p.melds.length, sanma);

  let best: { opt: CallOption; sim: CallSimulation } | null = null;
  for (const opt of calls) {
    if (opt.type === 'ron') continue;
    const k = kindOf(opt.tile);
    const sim = simulateCall(game, seat, opt);
    if (!sim || !sim.potential) continue;
    if (sim.shanten > shantenBefore) continue;

    const yakuTile = isYakuhai(k, seatWind, r.roundWind);
    const helps = sim.shanten < shantenBefore;
    const keepsTenpaiWithYaku = sim.shanten === 0 && (yakuTile || shantenBefore > 0);
    if (!helps && !keepsTenpaiWithYaku) continue;

    // Avoid opening a hand that is already tenpai and closed unless it's a yakuhai pon/kan.
    const closedTenpai = shantenBefore === 0 && p.melds.every((m) => m.type === 'ankan');
    if (closedTenpai && !(yakuTile && (opt.type === 'pon' || opt.type === 'kan'))) continue;

    if (!best) {
      best = { opt, sim };
      continue;
    }
    const a = sim;
    const b = best.sim;
    if (
      a.shanten < b.shanten ||
      (a.shanten === b.shanten && a.ukeire > b.ukeire) ||
      (a.shanten === b.shanten && a.ukeire === b.ukeire && (opt.type === 'pon' || opt.type === 'kan') && best.opt.type === 'chi')
    ) {
      best = { opt, sim };
    }
  }

  if (best) return { type: 'call', optionId: best.opt.id };
  return { type: 'pass' };
}

function choosePromptAction(game: MahjongGame, seat: number): GameAction {
  const r = game.round!;
  const prompt = r.prompt!;
  const fallback = game.getTimeoutSkillAction(seat);
  if (prompt.kind === 'tiles') {
    const candidates = prompt.tiles ?? [];
    if (prompt.skill === 'gift' && prompt.originalTile) {
      if (candidates.some((c) => c.tile === prompt.originalTile)) {
        return { type: 'skillChoice', promptId: prompt.id, tiles: [prompt.originalTile] };
      }
      return {
        type: 'skillChoice',
        promptId: prompt.id,
        tiles: candidates.length > 0 ? [candidates[0].tile] : [],
      };
    }
    const need = prompt.selectCount ?? 1;
    if (prompt.skill === 'copy') {
      const p = r.players[seat];
      const counts = new Map<Tile, number>();
      for (const t of p.concealed) counts.set(t, (counts.get(t) ?? 0) + 1);
      const ranked = [...candidates].sort((a, b) => {
        const red = (t: Tile) => (isRed(t) ? 1 : 0);
        const ca = counts.get(a.tile) ?? 0;
        const cb = counts.get(b.tile) ?? 0;
        return red(b.tile) - red(a.tile) || cb - ca;
      });
      return {
        type: 'skillChoice',
        promptId: prompt.id,
        tiles: ranked.slice(0, need).map((c) => c.tile),
      };
    }
    // 礼尚往来送牌 / 瞒天过海藏牌：选择候选中的前 N 张。
    return {
      type: 'skillChoice',
      promptId: prompt.id,
      tiles: candidates.slice(0, need).map((c) => c.tile),
    };
  }
  const choices = (prompt.choices ?? []).map((c) => c.id);
  if (prompt.kind === 'confirm') {
    const yes = choices.find((id) => id === 'yes' || id === 'win');
    return { type: 'skillChoice', promptId: prompt.id, choice: yes ?? choices[0] ?? '' };
  }
  if (prompt.skill === 'peek' && choices.includes('win')) {
    return { type: 'skillChoice', promptId: prompt.id, choice: 'win' };
  }
  if (prompt.skill === 'rotate' && choices.includes('cw')) {
    return { type: 'skillChoice', promptId: prompt.id, choice: 'cw' };
  }
  if (prompt.skill === 'fakekan') {
    const bestK = choices.includes('k:2') ? 'k:2' : choices.includes('k:1') ? 'k:1' : choices[0];
    return { type: 'skillChoice', promptId: prompt.id, choice: bestK ?? 'k:0' };
  }
  if (prompt.skill === 'chain') {
    const p = r.players[seat];
    let best: string | undefined;
    let bestCount = -1;
    for (const c of prompt.choices ?? []) {
      const kind = Number(c.id.split(':')[1]);
      if (!Number.isFinite(kind)) continue;
      const count = p.concealed.filter((t) => kindOf(t) === kind).length;
      if (count > bestCount) {
        best = c.id;
        bestCount = count;
      }
    }
    return { type: 'skillChoice', promptId: prompt.id, choice: best ?? choices[0] };
  }
  if (fallback?.type === 'skillChoice') return fallback;
  return {
    type: 'skillChoice',
    promptId: prompt.id,
    choice: choices[0] ?? '',
  };
}

export function chooseBotAction(game: MahjongGame, seat: number): GameAction {
  const r = game.round!;
  if (r.phase === 'prompt') return choosePromptAction(game, seat);
  const actions = game.getActions(seat);
  const p = r.players[seat];

  if (r.phase === 'calls') {
    if (actions.calls.length === 0) return { type: 'pass' };
    return chooseCall(game, seat, actions);
  }

  if (actions.canTsumo) return { type: 'tsumo', winCandidate: 0 };

  if (actions.canPlaceWall) {
    if (p.riichi && r.drawn) return { type: 'placeWall', tile: r.drawn.tile };
    const tile = [...p.concealed]
      .reverse()
      .find((t) => (p.skillState.lockedCounts?.[kindOf(t)] ?? 0) === 0);
    if (tile) return { type: 'placeWall', tile };
  }

  if (actions.canKita) return { type: 'kita' };
  if (actions.ankanKinds.length > 0) return { type: 'ankan', kind: actions.ankanKinds[0] };
  if (actions.kakanKinds.length > 0) return { type: 'kakan', kind: actions.kakanKinds[0] };

  if (actions.canKyushu) {
    const drawn = r.drawn;
    const base = drawn ? p.concealed.filter((_, i) => i !== p.concealed.indexOf(drawn.tile)) : p.concealed;
    const sh = handShanten(base, p.melds.length, game.constants.sanma);
    if (sh >= 4 || (sh >= 3 && p.concealed.every((t) => isOrphan(kindOf(t))))) {
      return { type: 'kyushu' };
    }
  }

  if (p.riichi) {
    if (r.drawn) return { type: 'discard', tile: r.drawn.tile };
    return { type: 'pass' };
  }

  if (actions.canRiichi) {
    const ev = pickBestDiscard(game, seat, actions.riichiDiscardKinds);
    if (ev) return { type: 'discard', tile: ev.tile, riichi: true };
  }

  const ev = pickBestDiscard(game, seat, null);
  if (ev) return { type: 'discard', tile: ev.tile };
  if (r.drawn) return { type: 'discard', tile: r.drawn.tile };
  return { type: 'discard', tile: p.concealed[p.concealed.length - 1] };
}
