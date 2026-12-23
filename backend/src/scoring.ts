import type {
  GameRules,
  Meld,
  Payment,
  ScoreGroup,
  ScoreResult,
  SkillId,
  Tile,
  WinCandidate,
  YakuItem,
  YakumanItem,
} from './types';
import { wildcardAssignments, wildcardNote } from './wildcards';
import { ruleConstants } from './types';
import {
  DRAGON_KINDS,
  GREEN_KINDS,
  HAKU,
  HATSU,
  CHUN,
  WIND_KINDS,
  isDragon,
  isHonor,
  isOrphan,
  isRed,
  isSimple,
  isTerminal,
  isWind,
  kindOf,
  nextDoraKind,
  suitOf,
  tileCode,
  windName,
} from './tiles';
import {
  countsFromTiles,
  getWinningShapes,
  isChiitoiCounts,
  isKokushi13Wait,
  isKokushiCounts,
  type HandShape,
  type SetShape,
} from './hand';

export interface ScoreContext {
  rules: GameRules;
  // For tsumo this is the full concealed hand (win tile already included).
  // For ron this must be the 13-tile concealed hand plus the winning tile.
  concealedWithWin: Tile[];
  melds: Meld[];
  kita: Tile[];
  winTile: Tile;
  tsumo: boolean;
  winnerSeat: number;
  loserSeat: number | null;
  dealerSeat: number;
  seatWind: number;
  roundWind: number;
  riichi: boolean;
  doubleRiichi: boolean;
  ippatsu: boolean;
  haitei: boolean;
  houtei: boolean;
  rinshan: boolean;
  chankan: boolean;
  tenhou: boolean;
  chiihou: boolean;
  doraIndicators: Tile[];
  uraIndicators: Tile[];
  honba: number;
  pao?: { from: number; yaku: 'daisangen' | 'daisuushii' } | null;
  skill?: SkillId | null;
  logicalConcealed?: Tile[];
  logicalWinTile?: Tile;
}

function logicalHand(ctx: ScoreContext): Tile[] {
  return ctx.logicalConcealed ?? ctx.concealedWithWin;
}

function logicalWin(ctx: ScoreContext): Tile {
  return ctx.logicalWinTile ?? ctx.winTile;
}

type WaitType = 'tanki' | 'shanpon' | 'ryanmen' | 'kanchan' | 'penchan';

interface Variant {
  waitType: WaitType;
  winSetIndex: number | null;
}

interface EvalSet {
  type: 'sequence' | 'triplet' | 'kan';
  kind: number;
  concealed: boolean;
  kan: boolean;
}

const DRAGON_NAMES: Record<number, string> = { [HAKU]: '白', [HATSU]: '发', [CHUN]: '中' };
const WIND_NAMES: Record<number, string> = { 27: '东', 28: '南', 29: '西', 30: '北' };

export function ceil100(n: number): number {
  return Math.ceil(n / 100) * 100;
}

function invalidResult(error = '无役'): ScoreResult {
  return {
    valid: false,
    han: 0,
    fu: 0,
    yaku: [],
    yakuman: [],
    yakumanUnits: 0,
    limitLabel: '',
    basePoints: 0,
    basePayments: [],
    payments: [],
    baseTotal: 0,
    honbaBonus: 0,
    total: 0,
    pointsLabel: '',
    error,
  };
}

function limitLabelForYakuman(units: number): string {
  if (units === 1) return '役满';
  if (units === 2) return '双倍役满';
  if (units === 3) return '三倍役满';
  if (units === 4) return '四倍役满';
  return `${units}倍役满`;
}

function finalizeResult(
  ctx: ScoreContext,
  yaku: YakuItem[],
  yakuman: YakumanItem[],
  fu: number,
  groups?: ScoreGroup[],
): ScoreResult {
  const constants = ruleConstants(ctx.rules);
  const winnerSeat = ctx.winnerSeat;
  const isDealer = winnerSeat === ctx.dealerSeat;
  const yakumanUnits = yakuman.reduce((sum, y) => sum + y.yakuman, 0);
  const han = yaku.reduce((sum, y) => sum + y.han, 0);

  let basePoints: number;
  let limitLabel: string;
  if (yakumanUnits > 0) {
    basePoints = 8000 * yakumanUnits;
    limitLabel = limitLabelForYakuman(yakumanUnits);
  } else if (han >= 13) {
    basePoints = 8000;
    limitLabel = '累计役满';
  } else if (han >= 11) {
    basePoints = 6000;
    limitLabel = '三倍满';
  } else if (han >= 8) {
    basePoints = 4000;
    limitLabel = '倍满';
  } else if (han >= 6) {
    basePoints = 3000;
    limitLabel = '跳满';
  } else if (han >= 5) {
    basePoints = 2000;
    limitLabel = '满贯';
  } else {
    const raw = fu * 2 ** (han + 2);
    if (raw >= 2000) {
      basePoints = 2000;
      limitLabel = '满贯';
    } else {
      basePoints = raw;
      limitLabel = '';
    }
  }

  const n = ctx.rules.playerCount;
  const tsumoPaymentsFor = (base: number): Payment[] => {
    if (base <= 0) return [];
    const out: Payment[] = [];
    for (let s = 0; s < n; s++) {
      if (s === winnerSeat) continue;
      const mult = isDealer ? 2 : s === ctx.dealerSeat ? 2 : 1;
      out.push({ from: s, amount: ceil100(base * mult) });
    }
    return out;
  };
  const ronAmountFor = (base: number): number => (base <= 0 ? 0 : ceil100(base * (isDealer ? 6 : 4)));

  let paoUnits = 0;
  if (ctx.pao && yakumanUnits > 0) {
    const paoName = ctx.pao.yaku === 'daisangen' ? '大三元' : '大四喜';
    for (const y of yakuman) {
      if (y.name === paoName) paoUnits += y.yakuman;
    }
  }
  const hasPao = Boolean(ctx.pao && paoUnits > 0);
  const paoFrom = ctx.pao?.from ?? -1;

  let basePayments: Payment[];
  if (!hasPao) {
    basePayments = ctx.tsumo
      ? tsumoPaymentsFor(basePoints)
      : [{ from: ctx.loserSeat ?? -1, amount: ronAmountFor(basePoints) }];
  } else {
    const paoBase = 8000 * paoUnits;
    const normalBase = Math.max(0, basePoints - paoBase);
    const acc = new Map<number, number>();
    const add = (from: number, amount: number) => {
      if (amount > 0) acc.set(from, (acc.get(from) ?? 0) + amount);
    };
    if (ctx.tsumo) {
      const paoFull = tsumoPaymentsFor(paoBase).reduce((sum, p) => sum + p.amount, 0);
      add(paoFrom, paoFull);
      for (const p of tsumoPaymentsFor(normalBase)) add(p.from, p.amount);
    } else {
      const loser = ctx.loserSeat ?? -1;
      const normalRon = ronAmountFor(normalBase);
      const paoRon = ronAmountFor(paoBase);
      if (loser === paoFrom) {
        add(loser, paoRon + normalRon);
      } else {
        const paoShare = Math.ceil(paoRon / 2 / 100) * 100;
        add(paoFrom, paoShare);
        add(loser, paoRon - paoShare + normalRon);
      }
    }
    basePayments = [...acc.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([from, amount]) => ({ from, amount }));
  }

  let payments: Payment[];
  if (!hasPao) {
    payments = basePayments.map((p) => ({
      from: p.from,
      amount: p.amount + (ctx.tsumo ? ctx.honba * constants.honbaPerPayer : ctx.honba * constants.honbaUnit),
    }));
  } else {
    const acc = new Map<number, number>();
    for (const p of basePayments) acc.set(p.from, p.amount);
    const honbaTotal = ctx.honba * (ctx.tsumo ? constants.honbaPerPayer * (n - 1) : constants.honbaUnit);
    if (honbaTotal > 0) acc.set(paoFrom, (acc.get(paoFrom) ?? 0) + honbaTotal);
    payments = [...acc.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([from, amount]) => ({ from, amount }));
  }
  const baseTotal = basePayments.reduce((s, p) => s + p.amount, 0);
  const total = payments.reduce((s, p) => s + p.amount, 0);

  let pointsLabel: string;
  if (hasPao) {
    pointsLabel = `包牌 ${baseTotal}`;
  } else if (ctx.tsumo) {
    if (isDealer) {
      pointsLabel = `${basePayments[0]?.amount ?? 0} all`;
    } else {
      const dealerPay = basePayments.find((p) => p.from === ctx.dealerSeat)?.amount ?? 0;
      const otherPay = basePayments.find((p) => p.from !== ctx.dealerSeat)?.amount ?? 0;
      pointsLabel = `${otherPay}-${dealerPay}`;
    }
  } else {
    pointsLabel = `${basePayments[0]?.amount ?? 0}`;
  }

  return {
    valid: true,
    groups,
    han: yakumanUnits > 0 ? 0 : han,
    fu: yakumanUnits > 0 ? 0 : fu,
    yaku: yakumanUnits > 0 ? [] : yaku,
    yakuman,
    yakumanUnits,
    limitLabel,
    basePoints,
    basePayments,
    payments,
    baseTotal,
    honbaBonus: total - baseTotal,
    total,
    pointsLabel,
  };
}

function yakumanScore(ctx: ScoreContext, yakuman: YakumanItem[], groups?: ScoreGroup[]): ScoreResult {
  return finalizeResult(ctx, [], yakuman, 0, groups);
}

function seatWindKind(ctx: ScoreContext): number {
  return 27 + ctx.seatWind;
}

function roundWindKind(ctx: ScoreContext): number {
  return 27 + ctx.roundWind;
}

function isValuePair(kind: number, ctx: ScoreContext): boolean {
  return isDragon(kind) || kind === seatWindKind(ctx) || kind === roundWindKind(ctx);
}

function pairFu(kind: number, ctx: ScoreContext): number {
  let fu = 0;
  if (isDragon(kind)) fu += 2;
  if (kind === seatWindKind(ctx)) fu += 2;
  if (kind === roundWindKind(ctx)) fu += 2;
  return fu;
}

function commonYaku(ctx: ScoreContext, closed: boolean): YakuItem[] {
  const yaku: YakuItem[] = [];
  if (ctx.doubleRiichi) yaku.push({ name: '两立直', han: 2 });
  else if (ctx.riichi) yaku.push({ name: '立直', han: 1 });
  if (ctx.riichi && ctx.ippatsu) yaku.push({ name: '一发', han: 1 });
  if (ctx.tsumo && closed) yaku.push({ name: '门前清自摸和', han: 1 });
  if (ctx.tsumo && ctx.haitei) yaku.push({ name: '海底摸月', han: 1 });
  if (!ctx.tsumo && ctx.houtei) yaku.push({ name: '河底捞鱼', han: 1 });
  if (ctx.tsumo && ctx.rinshan) yaku.push({ name: '岭上开花', han: 1 });
  if (!ctx.tsumo && ctx.chankan) yaku.push({ name: '抢杠', han: 1 });
  return yaku;
}

function firstTurnYakuman(ctx: ScoreContext): YakumanItem[] {
  const out: YakumanItem[] = [];
  if (!ctx.tsumo) return out;
  if (ctx.tenhou) out.push({ name: '天和', yakuman: 1 });
  if (ctx.chiihou) out.push({ name: '地和', yakuman: 1 });
  return out;
}

function doraYaku(ctx: ScoreContext): YakuItem[] {
  const constants = ruleConstants(ctx.rules);
  const sanma = constants.sanma;
  // Use logical tiles for hand wildcards so a substituted wildcard becoming a dora tile counts as dora.
  // Non-wildcard tiles keep their physical red-five codes; kan melds use their actual physical tiles.
  const allPhysical: Tile[] = [...logicalHand(ctx)];
  for (const m of ctx.melds) allPhysical.push(...(m.actualTiles ?? m.tiles));
  allPhysical.push(...ctx.kita);

  const items: YakuItem[] = [];
  let dora = 0;
  for (const ind of ctx.doraIndicators) {
    const target = nextDoraKind(kindOf(ind), sanma);
    for (const t of allPhysical) if (kindOf(t) === target) dora++;
  }
  if (dora > 0) items.push({ name: '宝牌', han: dora });

  const red = allPhysical.filter(isRed).length;
  if (red > 0) items.push({ name: '赤宝牌', han: red });

  if (ctx.kita.length > 0) items.push({ name: '拔北宝牌', han: ctx.kita.length });

  if (ctx.riichi || ctx.doubleRiichi) {
    let ura = 0;
    for (const ind of ctx.uraIndicators) {
      const target = nextDoraKind(kindOf(ind), sanma);
      for (const t of allPhysical) if (kindOf(t) === target) ura++;
    }
    if (ura > 0) items.push({ name: '里宝牌', han: ura });
  }
  return items;
}

function fixedEvalSets(melds: Meld[]): EvalSet[] {
  return melds.map((m) => {
    if (m.type === 'chi') {
      const kinds = m.tiles.map(kindOf).sort((a, b) => a - b);
      return { type: 'sequence', kind: kinds[0], concealed: false, kan: false };
    }
    if (m.type === 'pon') return { type: 'triplet', kind: m.kind, concealed: false, kan: false };
    if (m.type === 'ankan') return { type: 'kan', kind: m.kind, concealed: true, kan: true };
    return { type: 'kan', kind: m.kind, concealed: false, kan: true };
  });
}

function variantsForShape(shape: HandShape, winKind: number): Variant[] {
  const variants: Variant[] = [];
  const seen = new Set<string>();
  const add = (waitType: WaitType, winSetIndex: number | null) => {
    const key = `${waitType}:${winSetIndex}`;
    if (seen.has(key)) return;
    seen.add(key);
    variants.push({ waitType, winSetIndex });
  };

  if (shape.pair === winKind) add('tanki', null);

  shape.sets.forEach((s, idx) => {
    if (s.type === 'triplet') {
      if (s.kind === winKind) add('shanpon', idx);
      return;
    }
    const pos = winKind - s.kind;
    if (pos < 0 || pos > 2) return;
    const rankIdx = s.kind % 9;
    if (pos === 1) {
      add('kanchan', idx);
    } else if (pos === 0) {
      add(rankIdx === 6 ? 'penchan' : 'ryanmen', idx);
    } else {
      add(rankIdx === 0 ? 'penchan' : 'ryanmen', idx);
    }
  });
  return variants;
}

function setAllTilesSimple(s: EvalSet): boolean {
  if (s.type === 'sequence') {
    const rankIdx = s.kind % 9;
    return rankIdx >= 1 && rankIdx <= 5;
  }
  return isSimple(s.kind);
}

function setAllTilesOrphan(s: EvalSet): boolean {
  if (s.type === 'sequence') {
    const rankIdx = s.kind % 9;
    return rankIdx === 0 || rankIdx === 6;
  }
  return isTerminal(s.kind) || isHonor(s.kind);
}

function setAllTilesGreen(s: EvalSet): boolean {
  if (s.type === 'sequence') {
    return [s.kind, s.kind + 1, s.kind + 2].every((k) => GREEN_KINDS.has(k));
  }
  return GREEN_KINDS.has(s.kind);
}

function buildGroups(sets: EvalSet[], pairKind: number): ScoreGroup[] {
  const groups: ScoreGroup[] = [];
  for (const s of sets) {
    if (s.type === 'sequence') {
      groups.push({ type: 'sequence', tiles: [tileCode(s.kind), tileCode(s.kind + 1), tileCode(s.kind + 2)] });
    } else if (s.type === 'triplet') {
      groups.push({ type: 'triplet', tiles: [tileCode(s.kind), tileCode(s.kind), tileCode(s.kind)] });
    } else {
      groups.push({
        type: 'kan',
        tiles: [tileCode(s.kind), tileCode(s.kind), tileCode(s.kind), tileCode(s.kind)],
      });
    }
  }
  groups.push({ type: 'pair', tiles: [tileCode(pairKind), tileCode(pairKind)] });
  return groups;
}

function evaluateStandardVariant(
  ctx: ScoreContext,
  shape: HandShape,
  variant: Variant,
  fixedSets: EvalSet[],
  closed: boolean,
): ScoreResult | null {
  const winKind = kindOf(logicalWin(ctx));
  const sets: EvalSet[] = [...fixedSets];
  shape.sets.forEach((s: SetShape, idx) => {
    if (s.type === 'sequence') {
      sets.push({ type: 'sequence', kind: s.kind, concealed: true, kan: false });
      return;
    }
    const ronCompleted = variant.waitType === 'shanpon' && variant.winSetIndex === idx && !ctx.tsumo;
    sets.push({ type: 'triplet', kind: s.kind, concealed: !ronCompleted, kan: false });
  });
  const pairKind = shape.pair;
  const hasSequence = sets.some((s) => s.type === 'sequence');
  const allTriplets = sets.every((s) => s.type !== 'sequence');
  const tripletKinds = sets.filter((s) => s.type !== 'sequence').map((s) => s.kind);
  const seqKinds = sets.filter((s) => s.type === 'sequence').map((s) => s.kind);
  const kanCount = sets.filter((s) => s.type === 'kan').length;
  const concealedTriplets = sets.filter((s) => s.type !== 'sequence' && s.concealed);
  const allSimple = sets.every(setAllTilesSimple) && isSimple(pairKind);
  const allOrphan = sets.every(setAllTilesOrphan) && isOrphan(pairKind);
  const allHonor = sets.every((s) => s.type !== 'sequence' && isHonor(s.kind)) && isHonor(pairKind);
  const allTerminal = sets.every((s) => s.type !== 'sequence' && isTerminal(s.kind)) && isTerminal(pairKind);
  const allGreen = sets.every(setAllTilesGreen) && GREEN_KINDS.has(pairKind);
  const anyHonor = sets.some((s) => s.type !== 'sequence' && isHonor(s.kind)) || isHonor(pairKind);

  // ---------- Yakuman ----------
  const yakuman: YakumanItem[] = firstTurnYakuman(ctx);

  if (allTriplets && concealedTriplets.length === 4) {
    if (variant.waitType === 'tanki') yakuman.push({ name: '四暗刻单骑', yakuman: 2 });
    else yakuman.push({ name: '四暗刻', yakuman: 1 });
  }

  if (DRAGON_KINDS.every((k) => tripletKinds.includes(k))) {
    yakuman.push({ name: '大三元', yakuman: 1 });
  }

  const windTriplets = WIND_KINDS.filter((k) => tripletKinds.includes(k));
  if (windTriplets.length === 4) {
    yakuman.push({ name: '大四喜', yakuman: 2 });
  } else if (windTriplets.length === 3 && isWind(pairKind)) {
    yakuman.push({ name: '小四喜', yakuman: 1 });
  }

  if (allHonor) yakuman.push({ name: '字一色', yakuman: 1 });
  if (allTerminal) yakuman.push({ name: '清老头', yakuman: 1 });
  if (allGreen) yakuman.push({ name: '绿一色', yakuman: 1 });
  if (kanCount >= 4) yakuman.push({ name: '四杠子', yakuman: 1 });

  if (ctx.melds.length === 0) {
    const counts = countsFromTiles(logicalHand(ctx));
    let suit = -1;
    let validSuit = true;
    for (let k = 0; k < 34; k++) {
      if (counts[k] === 0) continue;
      if (k >= 27) {
        validSuit = false;
        break;
      }
      const s = Math.floor(k / 9);
      if (suit === -1) suit = s;
      else if (suit !== s) {
        validSuit = false;
        break;
      }
    }
    if (validSuit && suit >= 0) {
      const base = suit * 9;
      let ok = true;
      for (let r = 0; r < 9; r++) {
        const need = r === 0 || r === 8 ? 3 : 1;
        if (counts[base + r] < need) {
          ok = false;
          break;
        }
      }
      if (ok) {
        const pre = counts.slice();
        pre[winKind]--;
        let junsei = true;
        for (let r = 0; r < 9; r++) {
          const need = r === 0 || r === 8 ? 3 : 1;
          if (pre[base + r] !== need) {
            junsei = false;
            break;
          }
        }
        yakuman.push(junsei ? { name: '纯正九莲宝灯', yakuman: 2 } : { name: '九莲宝灯', yakuman: 1 });
      }
    }
  }

  const groups = buildGroups(sets, pairKind);
  if (yakuman.length > 0) return yakumanScore(ctx, yakuman, groups);

  // ---------- Regular yaku ----------
  const yaku: YakuItem[] = commonYaku(ctx, closed);

  if (allSimple) yaku.push({ name: '断幺九', han: 1 });

  const pinfu =
    closed &&
    sets.every((s) => s.type === 'sequence') &&
    !isValuePair(pairKind, ctx) &&
    variant.waitType === 'ryanmen';
  if (pinfu) yaku.push({ name: '平和', han: 1 });

  if (closed) {
    const seqCounts = new Map<number, number>();
    for (const k of seqKinds) seqCounts.set(k, (seqCounts.get(k) ?? 0) + 1);
    let pairs = 0;
    for (const c of seqCounts.values()) pairs += Math.floor(c / 2);
    if (pairs >= 2) yaku.push({ name: '二杯口', han: 3 });
    else if (pairs === 1) yaku.push({ name: '一杯口', han: 1 });
  }

  for (const k of tripletKinds) {
    if (isDragon(k)) {
      yaku.push({ name: `役牌 ${DRAGON_NAMES[k]}`, han: 1 });
    }
    if (k === seatWindKind(ctx)) {
      yaku.push({ name: `自风牌 ${windName(ctx.seatWind)}`, han: 1 });
    }
    if (k === roundWindKind(ctx)) {
      yaku.push({ name: `场风牌 ${windName(ctx.roundWind)}`, han: 1 });
    }
  }

  if (hasSequence && sets.every(setAllTilesOrphan) && isOrphan(pairKind)) {
    if (anyHonor) yaku.push({ name: '混全带幺九', han: closed ? 2 : 1 });
    else yaku.push({ name: '纯全带幺九', han: closed ? 3 : 2 });
  }

  for (let s = 0; s < 3; s++) {
    const base = s * 9;
    if (seqKinds.includes(base) && seqKinds.includes(base + 3) && seqKinds.includes(base + 6)) {
      yaku.push({ name: '一气通贯', han: closed ? 2 : 1 });
      break;
    }
  }

  for (let r = 0; r < 7; r++) {
    if (seqKinds.includes(r) && seqKinds.includes(9 + r) && seqKinds.includes(18 + r)) {
      yaku.push({ name: '三色同顺', han: closed ? 2 : 1 });
      break;
    }
  }

  for (let r = 0; r < 9; r++) {
    if (tripletKinds.includes(r) && tripletKinds.includes(9 + r) && tripletKinds.includes(18 + r)) {
      yaku.push({ name: '三色同刻', han: 2 });
      break;
    }
  }

  if (allTriplets) yaku.push({ name: '对对和', han: 2 });
  if (concealedTriplets.length >= 3) yaku.push({ name: '三暗刻', han: 2 });
  if (kanCount >= 3) yaku.push({ name: '三杠子', han: 2 });

  const dragonTriplets = tripletKinds.filter(isDragon);
  if (dragonTriplets.length === 2 && isDragon(pairKind)) {
    yaku.push({ name: '小三元', han: 2 });
  }

  if (!hasSequence && allOrphan) yaku.push({ name: '混老头', han: 2 });

  const suits = new Set<number>();
  for (const s of sets) {
    if (s.type === 'sequence') suits.add(suitOf(s.kind));
    else if (s.kind < 27) suits.add(suitOf(s.kind));
  }
  if (pairKind < 27) suits.add(suitOf(pairKind));
  if (suits.size === 1) {
    if (anyHonor) yaku.push({ name: '混一色', han: closed ? 3 : 2 });
    else yaku.push({ name: '清一色', han: closed ? 6 : 5 });
  }

  let fu: number;
  if (pinfu && ctx.tsumo) {
    fu = 20;
  } else {
    fu = 20;
    if (ctx.tsumo) {
      fu += 2;
      if (closed) fu += 0;
    } else if (closed) {
      fu += 10;
    }
    if (variant.waitType === 'tanki' || variant.waitType === 'kanchan' || variant.waitType === 'penchan') {
      fu += 2;
    }
    fu += pairFu(pairKind, ctx);
    for (const s of sets) {
      if (s.type === 'sequence') continue;
      let add = isSimple(s.kind) ? 2 : 4;
      if (s.concealed) add *= 2;
      if (s.type === 'kan') add *= 4;
      fu += add;
    }
    if (fu === 20) fu = 30;
    fu = Math.ceil(fu / 10) * 10;
  }

  const realYakuCount = yaku.length;
  if (realYakuCount === 0) return null;
  const allYaku = [...yaku, ...doraYaku(ctx)];
  return finalizeResult(ctx, allYaku, [], fu, groups);
}

function evaluateChiitoi(ctx: ScoreContext): ScoreResult | null {
  const counts = countsFromTiles(logicalHand(ctx));
  if (!isChiitoiCounts(counts)) return null;
  const closed = ctx.melds.length === 0;
  const pairKinds: number[] = [];
  for (let k = 0; k < 34; k++) if (counts[k] === 2) pairKinds.push(k);
  const groups: ScoreGroup[] = pairKinds.map((k) => ({ type: 'pair', tiles: [tileCode(k), tileCode(k)] }));

  const yakuman: YakumanItem[] = firstTurnYakuman(ctx);
  if (pairKinds.every(isHonor)) yakuman.push({ name: '字一色', yakuman: 1 });
  if (yakuman.length > 0) return yakumanScore(ctx, yakuman, groups);

  const yaku = commonYaku(ctx, closed);
  yaku.push({ name: '七对子', han: 2 });
  if (pairKinds.every(isSimple)) yaku.push({ name: '断幺九', han: 1 });
  if (pairKinds.every(isOrphan)) yaku.push({ name: '混老头', han: 2 });

  const suits = new Set<number>();
  let hasHonor = false;
  for (const k of pairKinds) {
    if (k < 27) suits.add(suitOf(k));
    else hasHonor = true;
  }
  if (suits.size === 1) {
    if (hasHonor) yaku.push({ name: '混一色', han: closed ? 3 : 2 });
    else yaku.push({ name: '清一色', han: closed ? 6 : 5 });
  }

  if (yaku.length === 0) return null;
  const allYaku = [...yaku, ...doraYaku(ctx)];
  return finalizeResult(ctx, allYaku, [], 25, groups);
}

function evaluateKokushi(ctx: ScoreContext): ScoreResult | null {
  const counts = countsFromTiles(logicalHand(ctx));
  if (!isKokushiCounts(counts)) return null;
  const pre = counts.slice();
  pre[kindOf(logicalWin(ctx))]--;
  const thirteen = isKokushi13Wait(pre);
  const yakuman: YakumanItem[] = [
    thirteen ? { name: '国士无双十三面', yakuman: 2 } : { name: '国士无双', yakuman: 1 },
    ...firstTurnYakuman(ctx),
  ];
  return yakumanScore(ctx, yakuman, [{ type: 'kokushi', tiles: [...logicalHand(ctx)] }]);
}

function compareScore(a: ScoreResult, b: ScoreResult): number {
  if (a.total !== b.total) return a.total - b.total;
  if (a.yakumanUnits !== b.yakumanUnits) return a.yakumanUnits - b.yakumanUnits;
  if (a.han !== b.han) return a.han - b.han;
  return a.fu - b.fu;
}

function scoreHandCore(ctx: ScoreContext): ScoreResult {
  const winKind = kindOf(logicalWin(ctx));
  const counts = countsFromTiles(logicalHand(ctx));
  const meldCount = ctx.melds.length;
  const shapes = getWinningShapes(counts, meldCount);
  const closed = ctx.melds.every((m) => m.type === 'ankan');
  const fixedSets = fixedEvalSets(ctx.melds);

  let best: ScoreResult | null = null;
  const consider = (r: ScoreResult | null) => {
    if (!r || !r.valid) return;
    if (!best || compareScore(r, best) > 0) best = r;
  };

  for (const shape of shapes.standard) {
    const variants = variantsForShape(shape, winKind);
    for (const variant of variants) {
      consider(evaluateStandardVariant(ctx, shape, variant, fixedSets, closed));
    }
  }
  if (shapes.chiitoi) consider(evaluateChiitoi(ctx));
  if (shapes.kokushi) consider(evaluateKokushi(ctx));

  return best ?? invalidResult();
}

export function scoreHandCandidates(ctx: ScoreContext): WinCandidate[] {
  if (ctx.skill === 'blank' || ctx.skill === 'zhong') {
    const out: WinCandidate[] = [];
    for (const a of wildcardAssignments(ctx.concealedWithWin, ctx.winTile, ctx.skill)) {
      const sub: ScoreContext = { ...ctx, logicalConcealed: a.logical, logicalWinTile: a.logicalWinTile };
      const score = scoreHandCore(sub);
      if (!score.valid) continue;
      const note = wildcardNote(ctx.concealedWithWin, a.logical, ctx.skill);
      if (note) score.skillNote = note;
      else delete score.skillNote;
      out.push({
        id: 0,
        score,
        logicalHand: [...a.logical],
        logicalWinTile: a.logicalWinTile,
        note,
      });
    }
    out.sort((a, b) => compareScore(b.score, a.score));
    out.forEach((c, i) => {
      c.id = i;
    });
    return out;
  }
  const score = scoreHandCore(ctx);
  if (!score.valid) return [];
  return [
    {
      id: 0,
      score,
      logicalHand: [...logicalHand(ctx)],
      logicalWinTile: logicalWin(ctx),
      note: score.skillNote,
    },
  ];
}

export function scoreHand(ctx: ScoreContext): ScoreResult {
  const candidates = scoreHandCandidates(ctx);
  return candidates[0]?.score ?? invalidResult();
}

export function describeScore(score: ScoreResult): string {
  if (!score.valid) return '无役';
  const parts: string[] = [];
  if (score.yakuman.length > 0) {
    parts.push(score.yakuman.map((y) => y.name).join('·'));
  } else {
    parts.push(score.yaku.map((y) => `${y.name}${y.han > 1 ? ` ${y.han}番` : ''}`).join('·'));
    parts.push(`${score.han}番${score.fu}符`);
    if (score.limitLabel) parts.push(score.limitLabel);
  }
  parts.push(`${score.pointsLabel}点`);
  return parts.join(' ');
}

export function isKokushi(score: ScoreResult): boolean {
  return score.valid && score.yakuman.some((y) => y.name === '国士无双' || y.name === '国士无双十三面');
}

/**
 * Nagashi mangan (流局满贯): treated as a mangan tsumo for payment,
 * but as an exhaustive draw for progression (dealer tenpai decides renchan,
 * honba +1, no honba fee / riichi sticks are collected this hand).
 */
export function scoreNagashiMangan(rules: GameRules, winnerSeat: number, dealerSeat: number): ScoreResult {
  const n = rules.playerCount;
  const isDealer = winnerSeat === dealerSeat;
  const basePoints = 2000;
  const basePayments: Payment[] = [];
  for (let s = 0; s < n; s++) {
    if (s === winnerSeat) continue;
    const mult = isDealer ? 2 : s === dealerSeat ? 2 : 1;
    basePayments.push({ from: s, amount: ceil100(basePoints * mult) });
  }
  const baseTotal = basePayments.reduce((sum, p) => sum + p.amount, 0);
  let pointsLabel: string;
  if (isDealer) {
    pointsLabel = `${basePayments[0]?.amount ?? 0} all`;
  } else {
    const dealerPay = basePayments.find((p) => p.from === dealerSeat)?.amount ?? 0;
    const otherPay = basePayments.find((p) => p.from !== dealerSeat)?.amount ?? 0;
    pointsLabel = `${otherPay}-${dealerPay}`;
  }
  return {
    valid: true,
    han: 5,
    fu: 20,
    yaku: [{ name: '流局满贯', han: 5 }],
    yakuman: [],
    yakumanUnits: 0,
    limitLabel: '满贯',
    basePoints,
    basePayments,
    payments: basePayments.map((p) => ({ ...p })),
    baseTotal,
    honbaBonus: 0,
    total: baseTotal,
    pointsLabel,
  };
}
