import { describe, expect, it } from 'vitest';
import { MahjongGame } from '../src/game';
import { scoreHand, type ScoreContext } from '../src/scoring';
import type { GameRules, Meld, Tile } from '../src/types';
import { kindOf, mulberry32, sortTiles } from '../src/tiles';

const R4: GameRules = { playerCount: 4, length: 'east' };
const R3: GameRules = { playerCount: 3, length: 'east' };
const JUNK_A: Tile[] = ['1p', '2p', '3p', '4p', '5p', '6p', '7s', '8s', '9s', 'P', 'P', 'F', 'F'];
const JUNK_B: Tile[] = ['1m', '1m', '4m', '4m', '6m', '6m', '8p', '8p', 'S', 'S', 'W', 'W', 'N'];
const SAFE_JUNK: Tile[] = ['1m', '3m', '5m', '7m', '9m', '1p', '3p', '5p', '7p', '9p', '1s', '3s', '5s'];

function makeGame(rules: GameRules = R4, seed = 1): MahjongGame {
  const g = new MahjongGame(
    rules,
    Array.from({ length: rules.playerCount }, (_, i) => ({ name: `P${i}`, isBot: true })),
    mulberry32(seed),
  );
  g.startMatch();
  return g;
}

function rig(
  g: MahjongGame,
  hands: Tile[][],
  opts: { dealer?: number; drawn?: Tile; liveWall?: Tile[]; rinshanTop?: Tile; melds?: Meld[][] } = {},
): void {
  const r = g.round!;
  const dealer = opts.dealer ?? 0;
  g.dealer = dealer;
  r.dealer = dealer;
  r.turn = dealer;
  r.phase = 'discard';
  r.pending = null;
  r.result = null;
  r.lastDiscard = null;
  r.lastDiscardHoutei = false;
  r.kanCount = 0;
  r.kansBySeat = new Array<number>(g.playerCount).fill(0);
  r.pendingKanDora = 0;
  r.doraRevealed = 0;
  r.shiftedDead = [];
  r.pao = new Array(g.playerCount).fill(null);
  r.doraIndicators = [r.doraTiles[0]];
  r.uraIndicators = [r.doraTiles[1]];
  r.noCallsYet = true;
  for (let s = 0; s < g.playerCount; s++) {
    const p = r.players[s];
    p.concealed = sortTiles([...hands[s]]);
    p.melds = opts.melds?.[s] ? opts.melds[s].map((m) => ({ ...m, tiles: [...m.tiles] })) : [];
    p.discards = [];
    p.kita = [];
    p.riichi = false;
    p.doubleRiichi = false;
    p.ippatsu = false;
    p.tempFuriten = false;
    p.riichiFuriten = false;
    p.kuikaeForbidden = null;
    p.drawCount = 0;
  }
  const drawn = opts.drawn ?? r.players[dealer].concealed[r.players[dealer].concealed.length - 1];
  r.drawn = { tile: drawn, rinshan: false, haitei: false };
  if (opts.liveWall) r.liveWall = [...opts.liveWall];
  if (opts.rinshanTop) r.rinshan[r.rinshan.length - 1] = opts.rinshanTop;
  g.riichiSticks = 0;
  g.honba = 0;
  r.honba = 0;
  for (const p of g.players) p.points = g.constants.startPoints;
}

function pendingSeats(g: MahjongGame): number[] {
  return g.round!.pending ? Object.keys(g.round!.pending.options).map(Number) : [];
}

function respondAll(g: MahjongGame, chooser?: { seat: number; optionId: string }): void {
  const r = g.round!;
  if (!r.pending) return;
  const seats = pendingSeats(g);
  if (chooser) {
    expect(seats).toContain(chooser.seat);
    const res = g.act(chooser.seat, { type: 'call', optionId: chooser.optionId });
    expect(res.ok, res.error).toBe(true);
  }
  for (const s of seats) {
    if (chooser && s === chooser.seat) continue;
    if (!g.round!.pending) break;
    if (Object.prototype.hasOwnProperty.call(g.round!.pending.responses, s)) continue;
    const res = g.act(s, { type: 'pass' });
    expect(res.ok, res.error).toBe(true);
  }
}

function scoreCtx(p: Partial<ScoreContext> & { hand: Tile[]; winTile: Tile }): ScoreContext {
  const { hand, winTile, ...rest } = p;
  return {
    rules: R4,
    concealedWithWin: hand,
    melds: [],
    kita: [],
    winTile,
    tsumo: false,
    winnerSeat: 1,
    loserSeat: 0,
    dealerSeat: 0,
    seatWind: 1,
    roundWind: 0,
    riichi: false,
    doubleRiichi: false,
    ippatsu: false,
    haitei: false,
    houtei: false,
    rinshan: false,
    chankan: false,
    tenhou: false,
    chiihou: false,
    doraIndicators: [],
    uraIndicators: [],
    honba: 0,
    ...rest,
  };
}

function openMeld(type: Meld['type'], tile: Tile, from = 0): Meld {
  return { type, tiles: [tile, tile, tile], kind: kindOf(tile), from, calledTile: tile };
}

describe('audit fixes: sanma wall & dora indicators', () => {
  it('uses the 94-live / 14-dead sanma wall with 54 draws after dealing', () => {
    const g3 = makeGame(R3, 101);
    const r3 = g3.round!;
    expect(g3.constants.liveWallSize).toBe(94);
    expect(g3.constants.deadWallSize).toBe(14);
    expect(r3.liveWall).toHaveLength(54);
    expect(r3.rinshan).toHaveLength(8);
    expect(r3.doraTiles).toHaveLength(6);
    expect(r3.doraIndicators).toHaveLength(1);
    const physical = [
      ...r3.liveWall,
      ...r3.rinshan,
      ...r3.doraTiles,
      ...r3.players.flatMap((p) => p.concealed),
    ];
    expect(physical).toHaveLength(108);

    const g4 = makeGame(R4, 102);
    const r4 = g4.round!;
    expect(r4.liveWall).toHaveLength(69);
    expect(r4.rinshan).toHaveLength(4);
    expect(r4.doraTiles).toHaveLength(10);
  });

  it('draws sanma kan-dora pairs 3 and 4 from live tiles shifted into the dead wall', () => {
    const g = makeGame(R3, 105);
    const r = g.round!;
    const hidden = g as unknown as { shiftLiveTileToDead: () => void; revealNextDora: () => void };
    r.doraTiles = ['1p', '2p', '3p', '4p', '5p', '6p'];
    r.doraIndicators = ['1p'];
    r.uraIndicators = ['2p'];
    r.doraRevealed = 0;
    r.shiftedDead = [];
    const liveBefore = r.liveWall.length;
    const shifted: Tile[] = [];
    for (let i = 0; i < 4; i++) {
      shifted.push(r.liveWall[r.liveWall.length - 1]);
      hidden.shiftLiveTileToDead();
      hidden.revealNextDora();
    }
    expect(r.liveWall).toHaveLength(liveBefore - 4);
    expect(r.shiftedDead).toHaveLength(0);
    expect(r.doraIndicators).toEqual(['1p', '3p', '5p', shifted[0], shifted[2]]);
    expect(r.uraIndicators).toEqual(['2p', '4p', '6p', shifted[1], shifted[3]]);
  });

  it('allows sanma riichi with 3 live tiles left but not with 2; 4p still requires 4', () => {
    const hand14: Tile[] = ['1p', '2p', '3p', '4s', '5s', '6s', '7s', '8s', '9s', '5p', '5p', '2s', '3s', 'E'];
    const others: Tile[] = ['1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'P', 'F', 'C', '2p'];
    const g1 = makeGame(R3, 111);
    rig(g1, [hand14, others, others], { drawn: 'E', liveWall: ['1m', '9m', '1p'] });
    expect(g1.getActions(0).canRiichi).toBe(true);
    expect(g1.act(0, { type: 'discard', tile: 'E', riichi: true }).ok).toBe(true);
    expect(g1.round!.players[0].riichi).toBe(true);

    const g2 = makeGame(R3, 112);
    rig(g2, [hand14, others, others], { drawn: 'E', liveWall: ['1m', '9m'] });
    expect(g2.getActions(0).canRiichi).toBe(false);
    const rejected = g2.act(0, { type: 'discard', tile: 'E', riichi: true });
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toContain('3');

    const g3 = makeGame(R4, 113);
    rig(
      g3,
      [
        ['2m', '3m', '4m', '9m', '3p', '4p', '5p', '6s', '7s', '8s', '2s', '3s', '2p', '2p'],
        others,
        others,
        others,
      ],
      { drawn: '9m', liveWall: ['1p', '2p', '3p'] },
    );
    expect(g3.getActions(0).canRiichi).toBe(false);
  });
});

describe('audit fixes: riichi declaration discard & last discard', () => {
  const RIICHI_HAND: Tile[] = ['2m', '3m', '4m', '9m', '3p', '4p', '5p', '6s', '7s', '8s', '2s', '3s', '2p', '2p'];

  it('allows pon on a riichi declaration tile, keeps riichi, and breaks ippatsu', () => {
    const g = makeGame(R4, 121);
    rig(
      g,
      [
        RIICHI_HAND,
        ['9m', '9m', '1m', '1m', '3m', '5p', '5p', '7p', '7p', '1s', '1s', 'E', 'E'],
        JUNK_A,
        JUNK_B,
      ],
      { drawn: '9m' },
    );
    const r = g.round!;
    expect(g.act(0, { type: 'discard', tile: '9m', riichi: true }).ok).toBe(true);
    expect(r.players[0].riichi).toBe(true);
    expect(r.players[0].doubleRiichi).toBe(true);
    expect(r.players[0].ippatsu).toBe(true);
    expect(r.pending?.options[1]?.some((o) => o.type === 'pon')).toBe(true);

    respondAll(g, { seat: 1, optionId: 'pon' });
    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(1);
    expect(r.players[1].melds[0]?.type).toBe('pon');
    expect(r.players[0].riichi).toBe(true);
    expect(r.players[0].doubleRiichi).toBe(true);
    expect(r.players[0].ippatsu).toBe(false);
    expect(g.players[0].points).toBe(24000);
    expect(g.riichiSticks).toBe(1);
  });

  it('cancels riichi and refunds the 1000 stick when the declaration tile deals in', () => {
    const g = makeGame(R4, 122);
    rig(
      g,
      [
        RIICHI_HAND,
        ['1m', '2m', '3m', '4m', '5m', '6m', '7p', '8p', '9p', '1s', '2s', '3s', '9m'],
        JUNK_A,
        JUNK_B,
      ],
      { drawn: '9m' },
    );
    const r = g.round!;
    r.doraIndicators = ['N'];
    r.uraIndicators = ['N'];
    r.players[1].riichi = true;
    expect(g.act(0, { type: 'discard', tile: '9m', riichi: true }).ok).toBe(true);
    expect(r.pending?.options[1]?.some((o) => o.type === 'ron')).toBe(true);
    expect(g.players[0].points).toBe(24000);
    expect(g.riichiSticks).toBe(1);

    respondAll(g, { seat: 1, optionId: 'ron' });
    expect(r.phase).toBe('ended');
    expect(r.result?.reason).toBe('ron');
    expect(r.players[0].riichi).toBe(false);
    expect(r.players[0].doubleRiichi).toBe(false);
    expect(r.players[0].ippatsu).toBe(false);
    expect(r.players[0].discards[r.players[0].discards.length - 1].riichi).toBe(false);
    expect(g.riichiSticks).toBe(0);
    expect(r.result?.sticksAwarded).toBeNull();
    // 1000 stick refunded, then only the actual ron value is paid: 1 han 40 fu = 1300.
    expect(g.players[0].points).toBe(25000 - 1300);
    expect(r.result?.delta[0]).toBe(-1300);
    expect(r.result?.winners[0].seat).toBe(1);
  });

  it('forbids pon/chi on the final discard but still allows houtei ron', () => {
    const g = makeGame(R4, 123);
    rig(
      g,
      [
        ['5p', '1m', '9m', '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'P'],
        ['1m', '2m', '3m', '4m', '5m', '6m', '7s', '8s', '9s', '5p', '5p', '9s', '9s'],
        JUNK_A,
        JUNK_B,
      ],
      { drawn: '5p', liveWall: [] },
    );
    const r = g.round!;
    r.players[1].riichi = true;
    expect(g.act(0, { type: 'discard', tile: '5p' }).ok).toBe(true);
    expect(r.phase).toBe('calls');
    const optionTypes = r.pending?.options[1]?.map((o) => o.type) ?? [];
    expect(optionTypes).toEqual(['ron']);
    expect(r.pending?.options[1]?.some((o) => o.type === 'pon' || o.type === 'chi' || o.type === 'kan')).toBe(false);

    respondAll(g, { seat: 1, optionId: 'ron' });
    expect(r.result?.reason).toBe('ron');
    expect(r.result?.winners[0].score.yaku.map((y) => y.name)).toEqual(expect.arrayContaining(['立直', '河底捞鱼']));

    // A chi-only hand cannot act on the last discard either.
    const g2 = makeGame(R4, 124);
    rig(
      g2,
      [
        ['5p', '1m', '9m', '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'P'],
        ['3p', '4p', '1m', '1m', '3m', '7p', '7p', '1s', '1s', 'E', 'E', 'W', 'W'],
        JUNK_A,
        JUNK_B,
      ],
      { drawn: '5p', liveWall: [] },
    );
    const r2 = g2.round!;
    expect(g2.act(0, { type: 'discard', tile: '5p' }).ok).toBe(true);
    expect(r2.pending).toBeNull();
    expect(r2.phase).toBe('ended');
    expect(r2.players[1].melds).toHaveLength(0);
  });
});

describe('audit fixes: kan dora timing, kokushi ankan rob, chankan ippatsu', () => {
  it('defers daiminkan kan-dora until after discard and excludes it from a rinshan tsumo', () => {
    const g = makeGame(R4, 131);
    rig(
      g,
      [
        ['E', 'E', 'E', '1m', '2m', '3m', '4m', '5m', '6m', '7p', '8p', '9p', '5s'],
        ['E', '1m', '1m', '1m', '9m', '9m', '1p', '1p', '1p', '9p', '9p', '9p', '2s', '2s'],
        JUNK_A,
        JUNK_B,
      ],
      { dealer: 1, drawn: '2s', rinshanTop: '5s' },
    );
    const r = g.round!;
    r.doraTiles[0] = '9p';
    r.doraIndicators = ['9p'];
    r.doraTiles[1] = '9p';
    r.uraIndicators = ['9p'];
    r.doraTiles[2] = '4s'; // would make 5s the kan dora
    r.doraTiles[3] = '4s';

    expect(g.act(1, { type: 'discard', tile: 'E' }).ok).toBe(true);
    expect(r.pending?.options[0]?.some((o) => o.type === 'kan')).toBe(true);
    respondAll(g, { seat: 0, optionId: 'kan' });
    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(0);
    expect(r.kanCount).toBe(1);
    expect(r.pendingKanDora).toBe(1);
    expect(r.drawn?.tile).toBe('5s');
    expect(r.drawn?.rinshan).toBe(true);
    expect(r.doraIndicators).toHaveLength(1);

    const actions = g.getActions(0);
    expect(actions.canTsumo).toBe(true);
    expect(actions.tsumoPreview?.yaku.some((y) => y.name === '岭上开花')).toBe(true);
    expect(actions.tsumoPreview?.yaku.some((y) => y.name === '宝牌')).toBe(false);
    expect(actions.tsumoPreview?.han).toBe(2);

    expect(g.act(0, { type: 'tsumo' }).ok).toBe(true);
    const winner = r.result?.winners[0];
    expect(r.result?.reason).toBe('tsumo');
    expect(winner?.score.yakuman).toEqual([]);
    expect(winner?.score.han).toBe(2);
    expect(winner?.score.yaku.some((y) => y.name === '宝牌')).toBe(false);
    expect(r.doraIndicators).toHaveLength(1);
  });

  it('reveals kakan kan-dora after the rinshan discard', () => {
    const g = makeGame(R4, 132);
    rig(
      g,
      [
        ['P', '1m', '3m', '5m', '7m', '9m', '1p', '3p', '5p', '7p', '9p'],
        SAFE_JUNK,
        SAFE_JUNK,
        SAFE_JUNK,
      ],
      {
        drawn: 'P',
        rinshanTop: '2p',
        melds: [[openMeld('pon', 'P', 1)], [], [], []],
      },
    );
    const r = g.round!;
    expect(g.act(0, { type: 'kakan', kind: kindOf('P') }).ok).toBe(true);
    expect(r.phase).toBe('discard');
    expect(r.players[0].melds[0].type).toBe('kakan');
    expect(r.kanCount).toBe(1);
    expect(r.pendingKanDora).toBe(1);
    expect(r.doraIndicators).toHaveLength(1);

    expect(g.act(0, { type: 'discard', tile: r.drawn!.tile }).ok).toBe(true);
    if (r.pending) respondAll(g);
    expect(r.pendingKanDora).toBe(0);
    expect(r.doraIndicators).toHaveLength(2);
    expect(r.uraIndicators).toHaveLength(2);
  });

  it('allows kokushi 13-sided wait to rob an ankan as double yakuman', () => {
    const g = makeGame(R4, 141);
    const kokushi13: Tile[] = ['1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'P', 'F', 'C'];
    rig(
      g,
      [
        kokushi13,
        ['1m', '1m', '9m', '9m', '1p', '1p', '9p', '9p', '1s', '1s', '9s', '9s', 'P'],
        ['E', 'E', 'E', 'E', '2m', '4m', '6m', '2p', '4p', '6p', '2s', '4s', '6s', '8s'],
        ['1m', '1m', '9m', '9m', '1p', '1p', '9p', '9p', '1s', '1s', '9s', '9s', 'F'],
      ],
      { dealer: 2, drawn: '8s' },
    );
    const r = g.round!;
    expect(g.act(2, { type: 'ankan', kind: kindOf('E') }).ok).toBe(true);
    expect(r.phase).toBe('calls');
    expect(r.pending?.kind).toBe('ankan');
    const ron = r.pending?.options[0]?.find((o) => o.type === 'ron');
    expect(ron).toBeTruthy();
    expect(ron!.preview?.yakuman).toEqual([{ name: '国士无双十三面', yakuman: 2 }]);
    respondAll(g, { seat: 0, optionId: 'ron' });
    expect(r.result?.via).toBe('robbing-ankan');
    expect(r.result?.message).toContain('抢暗杠');
    expect(r.result?.winners[0].score.yakuman).toEqual([{ name: '国士无双十三面', yakuman: 2 }]);
  });

  it('allows a single-wait kokushi to rob an ankan', () => {
    const g = makeGame(R4, 142);
    const kokushiSingle: Tile[] = ['1m', '1m', '9m', '1p', '9p', '1s', '9s', 'S', 'W', 'N', 'P', 'F', 'C'];
    rig(
      g,
      [
        kokushiSingle,
        ['1m', '1m', '9m', '9m', '1p', '1p', '9p', '9p', '1s', '1s', '9s', '9s', 'P'],
        ['E', 'E', 'E', 'E', '2m', '4m', '6m', '2p', '4p', '6p', '2s', '4s', '6s', '8s'],
        ['1m', '1m', '9m', '9m', '1p', '1p', '9p', '9p', '1s', '1s', '9s', '9s', 'F'],
      ],
      { dealer: 2, drawn: '8s' },
    );
    const r = g.round!;
    expect(g.act(2, { type: 'ankan', kind: kindOf('E') }).ok).toBe(true);
    const ron = r.pending?.options[0]?.find((o) => o.type === 'ron');
    expect(ron).toBeTruthy();
    expect(ron!.preview?.yakuman).toEqual([{ name: '国士无双', yakuman: 1 }]);
    respondAll(g, { seat: 0, optionId: 'ron' });
    expect(r.result?.via).toBe('robbing-ankan');
    expect(r.result?.winners[0].seat).toBe(0);
  });

  it('keeps ippatsu when robbing a kakan during the ippatsu window', () => {
    const g = makeGame(R4, 151);
    rig(
      g,
      [
        ['C', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', 'E'],
        ['2m', '3m', '4m', '3p', '4p', '5p', '6s', '7s', '8s', '2s', '3s', '4s', 'C'],
        ['1p', '1p', '6m', '6m', '9s', '9s', 'P', 'P', 'F', 'F', 'N', 'N', 'E'],
        ['1m', '1m', '9m', '9m', '4m', '4m', '8p', '8p', 'W', 'W', 'S', 'S', '9p'],
      ],
      { drawn: 'E', melds: [[openMeld('pon', 'C', 1)], [], [], []] },
    );
    const r = g.round!;
    r.players[0].concealed = sortTiles(['C', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', 'E']);
    r.players[1].riichi = true;
    r.players[1].ippatsu = true;
    expect(g.act(0, { type: 'kakan', kind: kindOf('C') }).ok).toBe(true);
    expect(r.phase).toBe('calls');
    const ron = r.pending?.options[1]?.find((o) => o.type === 'ron');
    expect(ron).toBeTruthy();
    expect(ron!.preview?.yaku.map((y) => y.name)).toEqual(expect.arrayContaining(['立直', '一发', '抢杠']));
    respondAll(g, { seat: 1, optionId: 'ron' });
    expect(r.result?.via).toBe('chankan');
    expect(r.result?.winners[0].score.yaku.map((y) => y.name)).toEqual(expect.arrayContaining(['一发', '抢杠']));
  });
});

describe('audit fixes: pao (responsibility payment) for daisangen / daisuushii', () => {
  it('splits daisangen ron between pao player and discarder, and full-pays pao tsumo', () => {
    const melds: Meld[] = [openMeld('pon', 'P', 1), openMeld('pon', 'F', 2), openMeld('pon', 'C', 3)];
    const hand: Tile[] = ['1m', '2m', '3m', '5p', '5p'];

    const ronSplit = scoreHand(
      scoreCtx({ hand, winTile: '3m', melds, pao: { from: 2, yaku: 'daisangen' }, loserSeat: 3 }),
    );
    expect(ronSplit.yakuman).toEqual([{ name: '大三元', yakuman: 1 }]);
    expect(ronSplit.payments).toEqual([
      { from: 2, amount: 16000 },
      { from: 3, amount: 16000 },
    ]);
    expect(ronSplit.total).toBe(32000);
    expect(ronSplit.pointsLabel).toBe('包牌 32000');

    const ronPaoPayer = scoreHand(
      scoreCtx({ hand, winTile: '3m', melds, pao: { from: 2, yaku: 'daisangen' }, loserSeat: 2 }),
    );
    expect(ronPaoPayer.payments).toEqual([{ from: 2, amount: 32000 }]);

    const tsumoPao = scoreHand(
      scoreCtx({ hand, winTile: '3m', melds, tsumo: true, loserSeat: null, pao: { from: 2, yaku: 'daisangen' } }),
    );
    expect(tsumoPao.payments).toEqual([{ from: 2, amount: 32000 }]);
    expect(tsumoPao.total).toBe(32000);
  });

  it('applies pao only to the pao yakuman portion of a compound hand and charges honba to the pao payer', () => {
    const melds: Meld[] = [openMeld('pon', 'P', 1), openMeld('pon', 'F', 2), openMeld('pon', 'C', 3)];
    const hand: Tile[] = ['E', 'E', 'E', 'S', 'S'];
    const tsumo = scoreHand(
      scoreCtx({
        hand,
        winTile: 'E',
        melds,
        tsumo: true,
        loserSeat: null,
        pao: { from: 2, yaku: 'daisangen' },
      }),
    );
    expect(tsumo.yakuman.map((y) => y.name)).toEqual(expect.arrayContaining(['大三元', '字一色']));
    expect(tsumo.yakumanUnits).toBe(2);
    // Pao unit: 1x yakuman tsumo full = 32000 (pao seat 2) + its normal 1x share 8000.
    // Normal unit tsumo shares: dealer seat 0 16000, seat 2 8000, seat 3 8000.
    expect(tsumo.payments).toEqual([
      { from: 0, amount: 16000 },
      { from: 2, amount: 40000 },
      { from: 3, amount: 8000 },
    ]);
    expect(tsumo.total).toBe(64000);

    const ron = scoreHand(
      scoreCtx({
        hand,
        winTile: 'E',
        melds,
        loserSeat: 3,
        honba: 1,
        pao: { from: 2, yaku: 'daisangen' },
      }),
    );
    // Pao unit ron = 32000 split 16000/16000; normal unit ron = 32000 by discarder; honba 300 by pao payer.
    expect(ron.payments).toEqual([
      { from: 2, amount: 16300 },
      { from: 3, amount: 48000 },
    ]);
    expect(ron.baseTotal).toBe(64000);
    expect(ron.honbaBonus).toBe(300);
    expect(ron.total).toBe(64300);
  });

  it('applies pao to the double-yakuman daisuushii value', () => {
    const melds: Meld[] = [
      openMeld('pon', 'E', 1),
      openMeld('pon', 'S', 2),
      openMeld('pon', 'W', 3),
      openMeld('pon', 'N', 0),
    ];
    const hand: Tile[] = ['5p', '5p'];
    const ron = scoreHand(
      scoreCtx({ hand, winTile: '5p', melds, pao: { from: 2, yaku: 'daisuushii' }, loserSeat: 3 }),
    );
    expect(ron.yakuman).toEqual([{ name: '大四喜', yakuman: 2 }]);
    expect(ron.total).toBe(64000);
    expect(ron.payments).toEqual([
      { from: 2, amount: 32000 },
      { from: 3, amount: 32000 },
    ]);
  });

  it('records pao when the third dragon is called and splits payment with a different discarder', () => {
    const g = makeGame(R4, 161);
    rig(
      g,
      [
        ['C', 'C', '1m', '2m', '3m', '5p', '9s'],
        ['1m', '1m', '9m', '9m', '1p', '1p', '9p', '9p', '1s', '1s', '9s', '9s', '5p'],
        ['C', '2p', '2p', '4p', '4p', '6p', '6p', '8p', '8p', '2s', '2s', '4s', '6s', '8s'],
        JUNK_B,
      ],
      {
        dealer: 2,
        drawn: 'C',
        melds: [
          [openMeld('pon', 'P', 1), openMeld('pon', 'F', 3)],
          [],
          [],
          [],
        ],
      },
    );
    const r = g.round!;
    expect(g.act(2, { type: 'discard', tile: 'C' }).ok).toBe(true);
    expect(r.pending?.options[0]?.some((o) => o.type === 'pon')).toBe(true);
    respondAll(g, { seat: 0, optionId: 'pon' });
    expect(r.pao[0]).toMatchObject({ seat: 0, from: 2, yaku: 'daisangen', viaMinkan: false });
    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(0);
    expect(g.act(0, { type: 'discard', tile: '9s' }).ok).toBe(true);
    if (r.pending) respondAll(g);
    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(1);
    expect(g.act(1, { type: 'discard', tile: '5p' }).ok).toBe(true);
    const ron = r.pending?.options[0]?.find((o) => o.type === 'ron');
    expect(ron).toBeTruthy();
    expect(ron!.preview?.yakuman).toEqual([{ name: '大三元', yakuman: 1 }]);
    respondAll(g, { seat: 0, optionId: 'ron' });
    expect(r.result?.reason).toBe('ron');
    expect(r.result?.winners[0].score.payments).toEqual([
      { from: 1, amount: 16000 },
      { from: 2, amount: 16000 },
    ]);
    expect(r.result?.delta).toEqual([32000, -16000, -16000, 0]);
    expect(g.players.map((p) => p.points)).toEqual([57000, 9000, 9000, 25000]);
  });

  it('does not apply pao to a rinshan win immediately after the pao-triggering daiminkan', () => {
    const g = makeGame(R4, 162);
    rig(
      g,
      [
        ['C', 'C', 'C', '1m', '2m', '3m', '5p'],
        ['1m', '1m', '9m', '9m', '1p', '1p', '9p', '9p', '1s', '1s', '9s', '9s', 'P'],
        ['C', '2p', '2p', '4p', '4p', '6p', '6p', '8p', '8p', '2s', '2s', '4s', '6s', '8s'],
        JUNK_B,
      ],
      {
        dealer: 2,
        drawn: 'C',
        rinshanTop: '5p',
        melds: [
          [openMeld('pon', 'P', 1), openMeld('pon', 'F', 3)],
          [],
          [],
          [],
        ],
      },
    );
    const r = g.round!;
    expect(g.act(2, { type: 'discard', tile: 'C' }).ok).toBe(true);
    expect(r.pending?.options[0]?.some((o) => o.type === 'kan')).toBe(true);
    respondAll(g, { seat: 0, optionId: 'kan' });
    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(0);
    expect(r.pao[0]).toMatchObject({ from: 2, yaku: 'daisangen', viaMinkan: true, kanCount: 1 });
    expect(r.drawn?.tile).toBe('5p');
    expect(r.drawn?.rinshan).toBe(true);
    expect(g.getActions(0).canTsumo).toBe(true);
    expect(g.act(0, { type: 'tsumo' }).ok).toBe(true);
    const w = r.result?.winners[0];
    expect(w?.score.yakuman).toEqual([{ name: '大三元', yakuman: 1 }]);
    expect(w?.score.payments).toEqual([
      { from: 1, amount: 8000 },
      { from: 2, amount: 16000 },
      { from: 3, amount: 8000 },
    ]);
    expect(w?.score.total).toBe(32000);
  });
});
