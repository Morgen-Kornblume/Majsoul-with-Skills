import { describe, expect, it } from 'vitest';
import type { GameRules, Meld, Tile } from '../src/types';
import { scoreHand, type ScoreContext } from '../src/scoring';
import { buildWall, kindOf, mulberry32, nextDoraKind, shuffle } from '../src/tiles';

const rules4: GameRules = { playerCount: 4, length: 'east' };
const rules3: GameRules = { playerCount: 3, length: 'east' };

type CtxPartial = Partial<ScoreContext> & {
  hand: Tile[];
  winTile: Tile;
  tsumo?: boolean;
};

function ctx4(p: CtxPartial): ScoreContext {
  const { hand, winTile, tsumo = false, ...rest } = p;
  const base: ScoreContext = {
    rules: rules4,
    concealedWithWin: hand,
    melds: [],
    kita: [],
    winTile,
    tsumo,
    winnerSeat: 1,
    loserSeat: tsumo ? null : 0,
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
  };
  return { ...base, ...rest };
}

function ctx3(p: CtxPartial): ScoreContext {
  return { ...ctx4(p), rules: rules3, loserSeat: p.tsumo ? null : (p.loserSeat ?? 0) };
}

function meld(type: Meld['type'], kind: number, tiles: Tile[], from = 0): Meld {
  return { type, kind, tiles, from };
}

const PINFU_HAND: Tile[] = ['2m', '3m', '4m', '2p', '2p', '3p', '4p', '5p', '2s', '3s', '4s', '6s', '7s', '8s'];

describe('tiles', () => {
  it('builds 136 tiles for 4p and 108 for sanma with red fives', () => {
    const w4 = buildWall(4);
    const w3 = buildWall(3);
    expect(w4).toHaveLength(136);
    expect(w3).toHaveLength(108);
    expect(w4.filter((t) => t === '0m')).toHaveLength(1);
    expect(w4.filter((t) => t === '0p')).toHaveLength(1);
    expect(w4.filter((t) => t === '0s')).toHaveLength(1);
    expect(w3.filter((t) => t === '0m')).toHaveLength(0);
    expect(w3.filter((t) => t === '0p')).toHaveLength(1);
    expect(w3.filter((t) => t === '0s')).toHaveLength(1);
    for (const t of ['2m', '3m', '4m', '5m', '6m', '7m', '8m']) {
      expect(w3.includes(t)).toBe(false);
    }
    expect(w3.includes('1m')).toBe(true);
    expect(w3.includes('9m')).toBe(true);
  });

  it('uses sanma dora mapping 1m <-> 9m', () => {
    expect(nextDoraKind(kindOf('1m'), true)).toBe(kindOf('9m'));
    expect(nextDoraKind(kindOf('9m'), true)).toBe(kindOf('1m'));
    expect(nextDoraKind(kindOf('1p'), true)).toBe(kindOf('2p'));
    expect(nextDoraKind(kindOf('9p'), true)).toBe(kindOf('1p'));
    expect(nextDoraKind(kindOf('1m'), false)).toBe(kindOf('2m'));
    expect(nextDoraKind(kindOf('9m'), false)).toBe(kindOf('1m'));
    expect(nextDoraKind(kindOf('N'), true)).toBe(kindOf('E'));
    expect(nextDoraKind(kindOf('C'), true)).toBe(kindOf('P'));
  });

  it('shuffles without losing tiles', () => {
    const original = buildWall(4);
    const shuffled = shuffle(original, mulberry32(42));
    expect([...shuffled].sort()).toEqual([...original].sort());
    expect(shuffled).not.toEqual(original);
  });
});

describe('scoring: basics', () => {
  it('scores closed pinfu tanyao tsumo (3 han 20 fu)', () => {
    const r = scoreHand(ctx4({ hand: PINFU_HAND, winTile: '2m', tsumo: true }));
    expect(r.valid).toBe(true);
    expect(r.han).toBe(3);
    expect(r.fu).toBe(20);
    expect(r.yaku.map((y) => y.name)).toEqual(expect.arrayContaining(['门前清自摸和', '平和', '断幺九']));
    expect(r.payments).toEqual([
      { from: 0, amount: 1300 },
      { from: 2, amount: 700 },
      { from: 3, amount: 700 },
    ]);
    expect(r.total).toBe(2700);
    expect(r.pointsLabel).toBe('700-1300');
  });

  it('scores pinfu ron as 30 fu and nondealer 2000', () => {
    const r = scoreHand(ctx4({ hand: PINFU_HAND, winTile: '2m', tsumo: false }));
    expect(r.valid).toBe(true);
    expect(r.han).toBe(2); // pinfu + tanyao
    expect(r.fu).toBe(30);
    expect(r.basePayments).toEqual([{ from: 0, amount: 2000 }]);
    expect(r.pointsLabel).toBe('2000');

    const dealer = scoreHand(ctx4({ hand: PINFU_HAND, winTile: '2m', tsumo: false, dealerSeat: 1, winnerSeat: 1, loserSeat: 0 }));
    expect(dealer.total).toBe(2900);
  });

  it('scores chiitoitsu tsumo (3 han 25 fu)', () => {
    const hand = ['1m', '1m', '3m', '3m', '5p', '5p', '7p', '7p', '2s', '2s', '4s', '4s', '9s', '9s'];
    const r = scoreHand(ctx4({ hand, winTile: '9s', tsumo: true }));
    expect(r.valid).toBe(true);
    expect(r.han).toBe(3);
    expect(r.fu).toBe(25);
    expect(r.yaku.map((y) => y.name)).toEqual(expect.arrayContaining(['七对子', '门前清自摸和']));
    expect(r.payments).toEqual([
      { from: 0, amount: 1600 },
      { from: 2, amount: 800 },
      { from: 3, amount: 800 },
    ]);
    expect(r.total).toBe(3200);
  });

  it('scores open yakuhai ron as 1 han 30 fu', () => {
    const melds = [meld('pon', kindOf('C'), ['C', 'C', 'C'])];
    const hand = ['2m', '3m', '4m', '2p', '2p', '3p', '4p', '5p', '6s', '7s', '8s'];
    const r = scoreHand(ctx4({ hand, melds, winTile: '4m', tsumo: false }));
    expect(r.valid).toBe(true);
    expect(r.han).toBe(1);
    expect(r.fu).toBe(30);
    expect(r.yaku).toEqual([{ name: '役牌 中', han: 1 }]);
    expect(r.pointsLabel).toBe('1000');
  });

  it('does not allow a win with only dora and no yaku', () => {
    const melds = [
      meld('chi', kindOf('1m'), ['1m', '2m', '3m']),
      meld('chi', kindOf('2p'), ['2p', '3p', '4p']),
      meld('pon', kindOf('W'), ['W', 'W', 'W']),
    ];
    // 567s + 99p, open, guest wind pon, terminal in meld: no yaku at all.
    const hand = ['5s', '6s', '7s', '9p', '9p'];
    const r = scoreHand(ctx4({ hand, melds, winTile: '7s', tsumo: false, doraIndicators: ['6s'] }));
    expect(r.valid).toBe(false);
    expect(r.error).toBe('无役');
  });

  it('adds honba to every payer', () => {
    const r = scoreHand(ctx4({ hand: PINFU_HAND, winTile: '2m', tsumo: true, honba: 2 }));
    expect(r.baseTotal).toBe(2700);
    expect(r.honbaBonus).toBe(600);
    expect(r.total).toBe(3300);
    expect(r.payments).toEqual([
      { from: 0, amount: 1500 },
      { from: 2, amount: 900 },
      { from: 3, amount: 900 },
    ]);
  });
});

describe('scoring: sanma and limits', () => {
  it('applies tsumo loss for nondealer and dealer mangan', () => {
    const ko = scoreHand(ctx3({ hand: PINFU_HAND, winTile: '2m', tsumo: true, winnerSeat: 1, doraIndicators: ['1s', '1s'] }));
    expect(ko.valid).toBe(true);
    expect(ko.han).toBe(5);
    expect(ko.limitLabel).toBe('满贯');
    expect(ko.payments).toEqual([
      { from: 0, amount: 4000 },
      { from: 2, amount: 2000 },
    ]);
    expect(ko.total).toBe(6000);

    const oya = scoreHand(
      ctx3({ hand: PINFU_HAND, winTile: '2m', tsumo: true, winnerSeat: 0, dealerSeat: 0, doraIndicators: ['1s', '1s'] }),
    );
    expect(oya.limitLabel).toBe('满贯');
    expect(oya.payments).toEqual([
      { from: 1, amount: 4000 },
      { from: 2, amount: 4000 },
    ]);
    expect(oya.total).toBe(8000);
  });

  it('uses sanma honba 200 on ron', () => {
    const r = scoreHand(ctx3({ hand: PINFU_HAND, winTile: '2m', tsumo: false, honba: 2, doraIndicators: ['1s', '1s', '1s'] }));
    expect(r.limitLabel).toBe('满贯');
    expect(r.baseTotal).toBe(8000);
    expect(r.honbaBonus).toBe(400);
    expect(r.total).toBe(8400);
  });

  it('scores yakuman properly', () => {
    const kokushi = ['1m', '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'P', 'F', 'C'];
    const rk = scoreHand(ctx3({ hand: kokushi, winTile: '1m', tsumo: true }));
    expect(rk.valid).toBe(true);
    expect(rk.yakuman).toEqual([{ name: '国士无双十三面', yakuman: 2 }]);
    expect(rk.limitLabel).toBe('双倍役满');
    expect(rk.payments).toEqual([
      { from: 0, amount: 32000 },
      { from: 2, amount: 16000 },
    ]);
    expect(rk.total).toBe(48000);

    const suu = ['1m', '1m', '1m', '2m', '2m', '2m', '3p', '3p', '3p', '4s', '4s', '4s', '5s', '5s'];
    const rs = scoreHand(ctx4({ hand: suu, winTile: '5s', tsumo: false }));
    expect(rs.yakuman).toEqual([{ name: '四暗刻单骑', yakuman: 2 }]);
    expect(rs.total).toBe(64000);

    const suu2 = ['1m', '1m', '1m', '2m', '2m', '2m', '3p', '3p', '3p', '4s', '4s', '5s', '5s', '5s'];
    const rs2 = scoreHand(ctx4({ hand: suu2, winTile: '5s', tsumo: true }));
    expect(rs2.yakuman).toEqual([{ name: '四暗刻', yakuman: 1 }]);

    const dsg = ['1m', '2m', '3m', 'P', 'P', 'P', 'F', 'F', 'F', 'C', 'C', 'C', '9s', '9s'];
    const rd = scoreHand(ctx4({ hand: dsg, winTile: '3m', tsumo: false }));
    expect(rd.yakuman.map((y) => y.name)).toContain('大三元');

    const chuuren = ['1m', '1m', '1m', '2m', '3m', '4m', '5m', '5m', '6m', '7m', '8m', '9m', '9m', '9m'];
    const rc = scoreHand(ctx4({ hand: chuuren, winTile: '5m', tsumo: false }));
    expect(rc.yakuman).toEqual([{ name: '纯正九莲宝灯', yakuman: 2 }]);
  });

  it('distinguishes ron-completed triplet from concealed triplet (sanankou)', () => {
    const hand = ['1m', '1m', '1m', '2m', '2m', '2m', '3p', '3p', '3p', '4s', '4s', '5s', '5s', '5s'];
    const ron = scoreHand(ctx4({ hand, winTile: '5s', tsumo: false }));
    expect(ron.valid).toBe(true);
    expect(ron.yakuman).toEqual([]);
    expect(ron.yaku.map((y) => y.name)).toEqual(expect.arrayContaining(['三暗刻', '对对和']));
    expect(ron.han).toBe(4);
    expect(ron.fu).toBe(50);
    expect(ron.total).toBe(8000);
  });

  it('counts dora, ura and kita', () => {
    const hand = ['2p', '3p', '4p', '3p', '4p', '5p', '6s', '7s', '8s', '2s', '3s', '4s', '9p', '9p'];
    const r = scoreHand(
      ctx3({
        hand,
        winTile: '4p',
        tsumo: true,
        riichi: true,
        ippatsu: true,
        doraIndicators: ['1p'], // dora 2p (one in hand)
        uraIndicators: ['2s'], // ura dora 3s (one in hand)
        kita: ['N'],
      }),
    );
    expect(r.valid).toBe(true);
    const names = r.yaku.map((y) => y.name);
    expect(names).toEqual(expect.arrayContaining(['立直', '一发', '门前清自摸和', '平和', '拔北宝牌', '宝牌', '里宝牌']));
    expect(r.han).toBe(7);
    expect(r.limitLabel).toBe('跳满');
  });

  it('uses 4 han 30 fu = 7700 (no kiriage mangan) and counts kazoe yakuman at 13+ han', () => {
    const fourHan = scoreHand(ctx4({ hand: PINFU_HAND, winTile: '2m', tsumo: false, doraIndicators: ['1s', '1s'] }));
    expect(fourHan.valid).toBe(true);
    expect(fourHan.han).toBe(4);
    expect(fourHan.fu).toBe(30);
    expect(fourHan.limitLabel).toBe('');
    expect(fourHan.baseTotal).toBe(7700);

    // 2 real han (pinfu + tanyao) + 12 dora = 14 han -> counted yakuman.
    const indicators = ['1m', '1p', '2p', '3p', '4p', '1s', '2s', '3s', '5s', '6s', '7s'];
    const kazoe = scoreHand(ctx4({ hand: PINFU_HAND, winTile: '2m', tsumo: false, doraIndicators: indicators }));
    expect(kazoe.han).toBe(14);
    expect(kazoe.limitLabel).toBe('累计役满');
    expect(kazoe.baseTotal).toBe(32000);
  });

  it('maps sanma dora indicator 1m to 9m', () => {
    const hand = ['1m', '1m', '1m', '9m', '9m', '9m', '1p', '2p', '3p', '4p', '5p', '6p', '7s', '7s'];
    const r = scoreHand(ctx3({ hand, winTile: '9m', tsumo: true, doraIndicators: ['1m'] }));
    expect(r.valid).toBe(true);
    expect(r.yaku).toEqual(
      expect.arrayContaining([
        { name: '门前清自摸和', han: 1 },
        { name: '宝牌', han: 3 },
      ]),
    );
    expect(r.han).toBe(4);

    // The same indicator in 4p points at 2m, which is not in this hand.
    const r4 = scoreHand(ctx4({ hand, winTile: '9m', tsumo: true, doraIndicators: ['1m'] }));
    expect(r4.yaku.some((y) => y.name === '宝牌')).toBe(false);
  });

  it('stacks tenhou with a pattern yakuman', () => {
    const kokushi = ['1m', '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'P', 'F', 'C'];
    const r = scoreHand(
      ctx4({ hand: kokushi, winTile: '1m', tsumo: true, winnerSeat: 0, dealerSeat: 0, seatWind: 0, tenhou: true, rules: rules4 }),
    );
    expect(r.yakuman).toEqual([
      { name: '国士无双十三面', yakuman: 2 },
      { name: '天和', yakuman: 1 },
    ]);
    expect(r.yakumanUnits).toBe(3);
    expect(r.total).toBe(144000);
  });
});
