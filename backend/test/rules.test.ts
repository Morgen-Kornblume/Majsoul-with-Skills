import { describe, expect, it } from 'vitest';
import { MahjongGame } from '../src/game';
import type { GameRules, Tile } from '../src/types';
import { kindOf, mulberry32, sortTiles } from '../src/tiles';

const R4: GameRules = { playerCount: 4, length: 'east' };
const R3: GameRules = { playerCount: 3, length: 'east' };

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
  opts: { dealer?: number; drawn?: Tile; liveWall?: Tile[] } = {},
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
  r.kanCount = 0;
  r.kansBySeat = new Array<number>(g.playerCount).fill(0);
  r.pendingKanDora = 0;
  r.doraRevealed = 0;
  r.shiftedDead = [];
  r.pao = new Array(g.playerCount).fill(null);
  r.noCallsYet = true;
  for (let s = 0; s < g.playerCount; s++) {
    const p = r.players[s];
    p.concealed = sortTiles([...hands[s]]);
    p.discards = [];
    p.melds = [];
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
  g.riichiSticks = 0;
  g.honba = 0;
  r.honba = 0;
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

const JUNK_13: Tile[] = ['1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'P', 'F', 'C'];

describe('directed rules: calls & furiten', () => {
  it('sanma never offers chi, even to the next player with the right tiles', () => {
    const g = makeGame(R3, 3);
    rig(
      g,
      [
        ['4p', ...JUNK_13], // 14 for dealer
        ['2p', '3p', '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'P'],
        ['5p', '5p', '6p', '6p', '7p', '7p', '8p', '8p', '9p', '9p', 'E', 'E', 'F'],
      ],
      { drawn: '4p' },
    );
    const res = g.act(0, { type: 'discard', tile: '4p' });
    expect(res.ok).toBe(true);
    const opts = g.round!.pending?.options[1] ?? [];
    expect(opts.some((o) => o.type === 'chi')).toBe(false);
  });

  it('blocks ron when any wait is in the player own discards (permanent furiten)', () => {
    const hands = (): Tile[][] => [
      ['6p', '1m', '9m', '1s', '1s', '9s', 'E', 'E', 'S', 'S', 'W', 'W', 'N', 'N'],
      ['4p', '5p', '2m', '3m', '4m', '3s', '4s', '5s', '6s', '7s', '8s', '5m', '5m'],
      ['1p', '1p', '7p', '7p', '9p', '9p', 'P', 'P', 'F', 'F', 'C', 'C', '9s'],
      ['1m', '1m', '4m', '4m', '6m', '6m', '3p', '3p', '8s', '8s', 'N', 'N', 'E'],
    ];

    // Case 1: seat 1 previously discarded 3p; waits are 3p/6p, so 6p is furiten.
    const g1 = makeGame(R4, 11);
    rig(g1, hands(), { drawn: '6p' });
    g1.round!.players[1].discards.push({ tile: '3p', tsumogiri: false, riichi: false, called: false });
    g1.act(0, { type: 'discard', tile: '6p' });
    expect(g1.round!.pending?.options[1]?.some((o) => o.type === 'ron') ?? false).toBe(false);

    // Case 2: same hand without the 3p discard -> ron is offered with a valid score.
    const g2 = makeGame(R4, 11);
    rig(g2, hands(), { drawn: '6p' });
    g2.act(0, { type: 'discard', tile: '6p' });
    const ron = g2.round!.pending?.options[1]?.find((o) => o.type === 'ron');
    expect(ron).toBeTruthy();
    expect(ron!.preview?.valid).toBe(true);
    expect(ron!.preview?.yaku.some((y) => y.name === '断幺九')).toBe(true);
  });

  it('resolves double ron in turn order, with honba and riichi sticks going to the closest winner', () => {
    const g = makeGame(R4, 5);
    rig(
      g,
      [
        ['5p', ...JUNK_13],
        ['2m', '3m', '4m', '3s', '4s', '5s', '6s', '7s', '8s', '2p', '3p', '4p', '5p'],
        ['1p', '1p', '6m', '6m', '9s', '9s', 'P', 'P', 'F', 'F', 'C', 'C', 'E'],
        ['3m', '4m', '5m', '6p', '7p', '8p', '2s', '3s', '4s', '3s', '4s', '5s', '5p'],
      ],
      { drawn: '5p' },
    );
    g.honba = 1;
    g.round!.honba = 1;
    g.riichiSticks = 2;
    g.players[0].points = 25000;

    g.act(0, { type: 'discard', tile: '5p' });
    const seats = pendingSeats(g);
    expect(seats).toContain(1);
    expect(seats).toContain(3);
    expect(g.round!.pending!.options[1].some((o) => o.type === 'ron')).toBe(true);
    expect(g.round!.pending!.options[3].some((o) => o.type === 'ron')).toBe(true);

    const res1 = g.act(1, { type: 'call', optionId: 'ron' });
    expect(res1.ok).toBe(true);
    // seat 1 choosing ron must not resolve before seat 3 responds.
    expect(g.round!.pending).not.toBeNull();
    const res3 = g.act(3, { type: 'call', optionId: 'ron' });
    expect(res3.ok).toBe(true);
    // Pass for any remaining eligible seats (if any) so the window resolves.
    if (g.round!.pending) {
      for (const s of pendingSeats(g)) {
        if (!Object.prototype.hasOwnProperty.call(g.round!.pending.responses, s)) {
          expect(g.act(s, { type: 'pass' }).ok).toBe(true);
        }
      }
    }

    const r = g.round!;
    expect(r.result?.reason).toBe('ron');
    expect(r.result?.winners.map((w) => w.seat)).toEqual([1, 3]);
    expect(r.result?.message).toContain('荣和');
    expect(r.result?.message).not.toContain('discard');
    expect(r.result?.sticksAwarded).toEqual({ seat: 1, amount: 2000 });
    expect(g.riichiSticks).toBe(0);
    // Each winner: tanyao 1 han 40 fu (tanki wait) = 1300 + 1 honba (300) = 1600
    for (const w of r.result!.winners) {
      expect(w.score.baseTotal).toBe(1300);
      expect(w.score.honbaBonus).toBe(300);
      expect(w.score.total).toBe(1600);
    }
    expect(g.players[0].points).toBe(25000 - 3200);
    expect(g.players[1].points).toBe(25000 + 1600 + 2000);
    expect(g.players[3].points).toBe(25000 + 1600);
    expect(r.result?.delta[0]).toBe(-3200);
    expect(r.result?.delta[1]).toBe(3600);
    expect(r.result?.delta[3]).toBe(1600);
    // Non-dealer winners: dealer (seat 0) steps down; honba resets.
    expect(g.dealer).toBe(1);
    expect(g.handNumber).toBe(2);
    expect(g.honba).toBe(0);
  });
});

describe('directed rules: riichi, ankan, kita, chankan', () => {
  it('declares double riichi, wins with ippatsu/pinfu/dora/ura on the next discard', () => {
    const g = makeGame(R4, 21);
    rig(
      g,
      [
        ['2m', '3m', '4m', '9m', '3p', '4p', '5p', '6s', '7s', '8s', '2s', '3s', '2p', '2p'],
        ['1s', '2m', '2m', '3m', '4m', '6p', '7p', '8p', 'E', 'E', 'S', 'S', 'W'],
        ['5m', '5m', '6p', '6p', '7p', '7p', '9s', '9s', 'E', 'E', 'N', 'N', 'P'],
        ['1m', '1m', '4m', '4m', '6m', '6m', '8p', '8p', 'S', 'S', 'W', 'W', 'F'],
      ],
      { drawn: '9m' },
    );
    const r = g.round!;
    r.liveWall[r.liveWall.length - 1] = '9p'; // seat 1's next draw
    r.doraTiles[0] = '1m'; // dora 2m
    r.doraIndicators[0] = '1m';
    r.doraTiles[1] = '9s'; // ura dora 1s
    r.uraIndicators[0] = '9s';

    const actions0 = g.getActions(0);
    expect(actions0.canRiichi).toBe(true);
    expect(actions0.riichiDiscardKinds).toContain(kindOf('9m'));

    const resRiichi = g.act(0, { type: 'discard', tile: '9m', riichi: true });
    expect(resRiichi.ok).toBe(true);
    expect(g.players[0].points).toBe(24000);
    expect(g.riichiSticks).toBe(1);
    expect(r.players[0].riichi).toBe(true);
    expect(r.players[0].doubleRiichi).toBe(true);
    expect(r.players[0].ippatsu).toBe(true);
    if (r.phase === 'calls') respondAll(g);

    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(1);
    expect(r.drawn?.tile).toBe('9p');
    expect(r.noCallsYet).toBe(true);

    const resDiscard = g.act(1, { type: 'discard', tile: '1s' });
    expect(resDiscard.ok).toBe(true);
    expect(r.phase).toBe('calls');
    const ron = r.pending!.options[0]?.find((o) => o.type === 'ron');
    expect(ron).toBeTruthy();
    const preview = ron!.preview!;
    expect(preview.valid).toBe(true);
    expect(preview.limitLabel).toBe('跳满');
    expect(preview.han).toBe(6);
    const names = preview.yaku.map((y) => y.name);
    expect(names).toEqual(expect.arrayContaining(['两立直', '一发', '平和', '宝牌', '里宝牌']));
    expect(names).not.toContain('断幺九');

    // Other players pass; seat 0 rons.
    respondAll(g, { seat: 0, optionId: 'ron' });
    expect(r.phase).toBe('ended');
    expect(r.result?.reason).toBe('ron');
    expect(r.result?.via).toBeUndefined();
    const w = r.result!.winners[0];
    expect(w.seat).toBe(0);
    expect(w.tsumo).toBe(false);
    expect(w.score.baseTotal).toBe(18000); // dealer haneman
    expect(w.score.total).toBe(18000);
    expect(r.result?.sticksAwarded).toEqual({ seat: 0, amount: 1000 });
    expect(g.players[0].points).toBe(24000 + 18000 + 1000);
    expect(g.players[1].points).toBe(25000 - 18000);
    // Dealer win: renchan, honba 1.
    expect(g.dealer).toBe(0);
    expect(g.handNumber).toBe(1);
    expect(g.honba).toBe(1);
    expect(g.riichiSticks).toBe(0);
  });

  it('ankan removes four tiles, reveals kan dora, and draws from the dead wall', () => {
    const g = makeGame(R4, 31);
    rig(
      g,
      [
        ['E', 'E', 'E', 'E', '1m', '2m', '3m', '3p', '4p', '5p', '6s', '7s', '8s', '9s'],
        ['1p', '2p', '3p', '4p', '5p', '6p', '7s', '8s', '9s', 'P', 'P', 'F', 'F'],
        ['1p', '1p', '4p', '4p', '7p', '7p', '1s', '1s', '6s', '6s', 'F', 'F', 'C'],
        ['9m', '9m', '5m', '5m', '5s', '5s', '8p', '8p', 'E', 'E', 'S', 'S', 'P'],
      ],
      { drawn: 'E' },
    );
    const r = g.round!;
    const liveBefore = r.liveWall.length;
    const rinshanBefore = r.rinshan.length;
    const actions = g.getActions(0);
    expect(actions.ankanKinds).toContain(kindOf('E'));
    const res = g.act(0, { type: 'ankan', kind: kindOf('E') });
    expect(res.ok).toBe(true);
    // Nobody can rob this ankan; it completes immediately.
    const p = r.players[0];
    expect(p.melds).toHaveLength(1);
    expect(p.melds[0].type).toBe('ankan');
    expect(p.melds[0].tiles).toHaveLength(4);
    expect(p.concealed).toHaveLength(11); // 14 - 4 + 1 rinshan draw
    expect(r.drawn?.rinshan).toBe(true);
    expect(r.kanCount).toBe(1);
    expect(r.doraIndicators).toHaveLength(2);
    expect(r.uraIndicators).toHaveLength(2);
    expect(r.liveWall.length).toBe(liveBefore - 1);
    expect(r.rinshan.length).toBe(rinshanBefore - 1);
    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(0);
  });

  it('sanma kita adds a north dora, draws rinshan, and keeps dora indicator count', () => {
    const g = makeGame(R3, 41);
    rig(
      g,
      [
        ['N', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1p', '1p', '9m', '9p'],
        ['1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'P', 'F', 'C', '2p'],
        ['4m', '4m', '6p', '6p', '8p', '8p', '2s', '2s', '6s', '6s', 'E', 'E', 'F'],
      ],
      { drawn: '9p' },
    );
    const r = g.round!;
    const liveBefore = r.liveWall.length;
    const rinshanBefore = r.rinshan.length;
    r.rinshan[r.rinshan.length - 1] = '2p';
    const actions = g.getActions(0);
    expect(actions.canKita).toBe(true);
    const res = g.act(0, { type: 'kita' });
    expect(res.ok).toBe(true);
    const p = r.players[0];
    expect(p.kita).toEqual(['N']);
    expect(p.concealed.filter((t) => t === 'N')).toHaveLength(0);
    expect(p.concealed).toHaveLength(14); // 14 - N + rinshan draw
    expect(r.drawn?.rinshan).toBe(true);
    expect(r.kanCount).toBe(0);
    expect(r.doraIndicators).toHaveLength(1);
    expect(r.liveWall.length).toBe(liveBefore - 1);
    expect(r.rinshan.length).toBe(rinshanBefore - 1);
    expect(r.turn).toBe(0);
  });

  it('allows robbing a kita with a valid hand, without counting chankan', () => {
    const g = makeGame(R3, 43);
    rig(
      g,
      [
        ['N', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1p', '1p', '9m', '9p'],
        ['1m', '1m', '1m', '9m', '9m', '9m', '1p', '1p', '1p', '9p', '9p', 'N', 'N'],
        ['2p', '2p', '4p', '4p', '6p', '6p', '8s', '8s', 'E', 'E', 'S', 'S', 'P'],
      ],
      { drawn: '9p' },
    );
    const r = g.round!;
    g.act(0, { type: 'kita' });
    expect(r.phase).toBe('calls');
    expect(r.pending?.kind).toBe('kita');
    const ron = r.pending!.options[1]?.find((o) => o.type === 'ron');
    expect(ron).toBeTruthy();
    expect(ron!.preview?.yaku.map((y) => y.name)).not.toContain('抢杠');
    expect(ron!.preview?.yaku.map((y) => y.name)).toEqual(expect.arrayContaining(['三暗刻', '对对和', '混老头']));
    respondAll(g, { seat: 1, optionId: 'ron' });
    expect(r.result?.reason).toBe('ron');
    expect(r.result?.via).toBe('robbing-kita');
    expect(r.result?.winners[0].seat).toBe(1);
    expect(r.result?.message).toContain('抢北');
    expect(r.players[0].kita).toHaveLength(0); // robbed north is not counted as kita
    expect(g.dealer).toBe(1);
    expect(g.handNumber).toBe(2);
  });

  it('allows robbing a kakan (chankan) and adds the chankan yaku', () => {
    const g = makeGame(R4, 47);
    rig(
      g,
      [
        ['C', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', 'E'],
        ['2m', '3m', '4m', '3p', '4p', '5p', '6s', '7s', '8s', '2s', '3s', '4s', 'C'],
        ['1p', '1p', '6m', '6m', '9s', '9s', 'P', 'P', 'F', 'F', 'N', 'N', 'E'],
        ['1m', '1m', '9m', '9m', '4m', '4m', '8p', '8p', 'W', 'W', 'S', 'S', '9p'],
      ],
      { drawn: 'E' },
    );
    const r = g.round!;
    const p0 = r.players[0];
    p0.melds = [{ type: 'pon', tiles: ['C', 'C', 'C'], kind: kindOf('C'), from: 1, calledTile: 'C' }];
    p0.concealed = sortTiles(['C', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', 'E']);
    const p1 = r.players[1];
    p1.riichi = true; // closed tenpai on C (tanki), riichi supplies a yaku
    p1.ippatsu = false;

    const actions0 = g.getActions(0);
    expect(actions0.kakanKinds).toContain(kindOf('C'));
    const res = g.act(0, { type: 'kakan', kind: kindOf('C') });
    expect(res.ok).toBe(true);
    expect(r.phase).toBe('calls');
    expect(r.pending?.kind).toBe('kakan');
    const ron = r.pending!.options[1]?.find((o) => o.type === 'ron');
    expect(ron).toBeTruthy();
    expect(ron!.preview?.yaku.map((y) => y.name)).toEqual(expect.arrayContaining(['立直', '抢杠']));
    respondAll(g, { seat: 1, optionId: 'ron' });
    expect(r.result?.via).toBe('chankan');
    expect(r.result?.message).toContain('抢杠');
    expect(r.result?.winners[0].score.yaku.map((y) => y.name)).toContain('抢杠');
    // The pon never became a kakan.
    expect(p0.melds[0].type).toBe('pon');
  });
});

describe('directed rules: nagashi mangan (流局满贯)', () => {
  const NOTEN_HANDS_4: Tile[][] = [
    ['1m', '3m', '5m', '7m', '9m', '1p', '3p', '5p', '7p', '9p', 'E', 'S', 'W'],
    ['2m', '4m', '6m', '8m', '2p', '4p', '6p', '8p', '2s', '4s', '6s', '8s', 'N'],
    ['1m', '1s', '3s', '5s', '7s', '9s', 'E', 'E', 'S', 'S', 'P', 'F', 'C'],
    ['9m', '9m', '1p', '1p', '9p', '9p', '1s', '1s', '9s', '9s', 'E', 'S', 'P'],
  ];
  const throwOrphans = (g: MahjongGame, seat: number, called = false): void => {
    const tiles: Tile[] = ['E', '1m', '9m', '1p', '9p', '1s', '9s', 'S', 'W', 'N', 'P'];
    g.round!.players[seat].discards = tiles.map((tile, i) => ({
      tile,
      tsumogiri: false,
      riichi: false,
      called: called && i === 2,
    }));
  };
  const throwSimples = (g: MahjongGame, seat: number): void => {
    g.round!.players[seat].discards = ['2m', '3m', '4p', '5s'].map((tile) => ({
      tile,
      tsumogiri: false,
      riichi: false,
      called: false,
    }));
  };

  it('pays a non-dealer like a mangan tsumo, replaces noten payment, and keeps draw-style progression', () => {
    const g = makeGame(R4, 71);
    rig(g, NOTEN_HANDS_4, { liveWall: [] });
    throwSimples(g, 0);
    throwOrphans(g, 1);
    throwSimples(g, 2);
    throwSimples(g, 3);
    g.honba = 1;
    g.round!.honba = 1;
    g.riichiSticks = 2;
    g.players[0].points = 25000;
    g.players[1].points = 25000;
    g.players[2].points = 25000;
    g.players[3].points = 25000;

    (g as unknown as { exhaustiveDraw: () => void }).exhaustiveDraw();
    const r = g.round!;
    const res = r.result!;
    expect(res.reason).toBe('nagashi');
    expect(res.nagashiSeats).toEqual([1]);
    expect(res.winners).toHaveLength(1);
    const w = res.winners[0];
    expect(w.seat).toBe(1);
    expect(w.tsumo).toBe(true);
    expect(w.winningTile).toBe('');
    expect(w.score.yaku).toEqual([{ name: '流局满贯', han: 5 }]);
    expect(w.score.limitLabel).toBe('满贯');
    expect(w.score.han).toBe(5);
    expect(w.score.basePayments).toEqual([
      { from: 0, amount: 4000 },
      { from: 2, amount: 2000 },
      { from: 3, amount: 2000 },
    ]);
    expect(w.score.baseTotal).toBe(8000);
    expect(w.score.honbaBonus).toBe(0);
    expect(w.score.total).toBe(8000);
    expect(w.score.pointsLabel).toBe('2000-4000');
    // No noten penalty; only mangan tsumo payments.
    expect(res.delta).toEqual([-4000, 8000, -2000, -2000]);
    expect(g.players.map((p) => p.points)).toEqual([21000, 33000, 23000, 23000]);
    // Draw-style progression: honba +1, dealer tenpai decides renchan, sticks stay on table.
    expect(g.riichiSticks).toBe(2);
    expect(res.sticksAwarded).toBeNull();
    expect(g.dealer).toBe(1); // dealer was noten -> steps down
    expect(g.handNumber).toBe(2);
    expect(g.honba).toBe(2); // 1 before + 1; honba is not reset by nagashi
    expect(res.next).toEqual({ roundWind: 0, handNumber: 2, honba: 2, dealer: 1, renchan: false });
    expect(res.tenpaiSeats).toEqual([]);
    expect(res.notenSeats).toEqual([0, 1, 2, 3]);
    expect(res.revealed.find((x) => x.seat === 1)?.hand.length).toBe(13);
  });

  it('lets the dealer renchan on nagashi only because the dealer is tenpai', () => {
    const g = makeGame(R4, 72);
    const tenpaiDealer: Tile[] = ['2m', '3m', '4m', '3p', '4p', '5p', '6s', '7s', '8s', '2s', '3s', '2p', '2p'];
    rig(
      g,
      [tenpaiDealer, NOTEN_HANDS_4[1], NOTEN_HANDS_4[2], NOTEN_HANDS_4[3]],
      { liveWall: [] },
    );
    throwOrphans(g, 0);
    throwSimples(g, 1);
    throwSimples(g, 2);
    throwSimples(g, 3);
    g.honba = 0;
    g.round!.honba = 0;
    g.riichiSticks = 1;

    (g as unknown as { exhaustiveDraw: () => void }).exhaustiveDraw();
    const res = g.round!.result!;
    expect(res.reason).toBe('nagashi');
    expect(res.nagashiSeats).toEqual([0]);
    const w = res.winners[0];
    expect(w.score.basePayments).toEqual([
      { from: 1, amount: 4000 },
      { from: 2, amount: 4000 },
      { from: 3, amount: 4000 },
    ]);
    expect(w.score.baseTotal).toBe(12000);
    expect(w.score.pointsLabel).toBe('4000 all');
    expect(res.delta).toEqual([12000, -4000, -4000, -4000]);
    expect(g.riichiSticks).toBe(1);
    expect(g.dealer).toBe(0);
    expect(g.handNumber).toBe(1);
    expect(g.honba).toBe(1);
    expect(res.next).toEqual({ roundWind: 0, handNumber: 1, honba: 1, dealer: 0, renchan: true });
  });

  it('settles multiple nagashi mangan independently like separate mangan tsumo wins', () => {
    const g = makeGame(R4, 73);
    rig(g, NOTEN_HANDS_4, { liveWall: [] });
    throwOrphans(g, 0);
    throwOrphans(g, 1);
    throwSimples(g, 2);
    throwSimples(g, 3);
    g.players[0].points = 25000;
    g.players[1].points = 25000;
    g.players[2].points = 25000;
    g.players[3].points = 25000;

    (g as unknown as { exhaustiveDraw: () => void }).exhaustiveDraw();
    const res = g.round!.result!;
    expect(res.reason).toBe('nagashi');
    expect(res.nagashiSeats).toEqual([0, 1]);
    expect(res.winners.map((w) => w.seat)).toEqual([0, 1]);
    // Example: dealer (East) and South both achieve nagashi.
    // East +12000-4000, South -4000+8000, West/North -4000-2000 each.
    expect(res.delta).toEqual([8000, 4000, -6000, -6000]);
    expect(g.players.map((p) => p.points)).toEqual([33000, 29000, 19000, 19000]);
    expect(res.winners[0].score.total).toBe(12000);
    expect(res.winners[1].score.total).toBe(8000);
  });

  it('disqualifies a player whose river tile was called by someone else', () => {
    const g = makeGame(R4, 74);
    const tenpaiDealer: Tile[] = ['2m', '3m', '4m', '3p', '4p', '5p', '6s', '7s', '8s', '2s', '3s', '2p', '2p'];
    rig(
      g,
      [tenpaiDealer, NOTEN_HANDS_4[1], NOTEN_HANDS_4[2], NOTEN_HANDS_4[3]],
      { liveWall: [] },
    );
    throwSimples(g, 0);
    throwOrphans(g, 1, true); // one discard was called
    throwSimples(g, 2);
    throwSimples(g, 3);

    (g as unknown as { exhaustiveDraw: () => void }).exhaustiveDraw();
    const res = g.round!.result!;
    expect(res.reason).toBe('draw');
    expect(res.nagashiSeats).toBeUndefined();
    expect(res.winners).toHaveLength(0);
    expect(res.tenpaiSeats).toEqual([0]);
    expect(res.delta).toEqual([3000, -1000, -1000, -1000]);
  });

  it('uses sanma tsumo-loss payments for nagashi mangan (non-dealer gets 6000)', () => {
    const g = makeGame(R3, 75);
    rig(
      g,
      [
        ['1m', '3m', '5m', '7m', '9m', '1p', '3p', '5p', '7p', '9p', 'E', 'S', 'W'],
        ['2p', '4p', '6p', '8p', '2s', '4s', '6s', '8s', '1s', '9s', 'E', 'S', 'N'],
        ['4m', '4m', '6p', '6p', '8s', '8s', 'P', 'P', 'F', 'F', 'E', 'N', '9p'],
      ],
      { liveWall: [] },
    );
    throwSimples(g, 0);
    throwOrphans(g, 1);
    throwSimples(g, 2);
    g.players[0].points = 35000;
    g.players[1].points = 35000;
    g.players[2].points = 35000;

    (g as unknown as { exhaustiveDraw: () => void }).exhaustiveDraw();
    const res = g.round!.result!;
    expect(res.reason).toBe('nagashi');
    expect(res.winners[0].score.basePayments).toEqual([
      { from: 0, amount: 4000 },
      { from: 2, amount: 2000 },
    ]);
    expect(res.winners[0].score.total).toBe(6000);
    expect(res.delta).toEqual([-4000, 6000, -2000]);
    expect(g.players.map((p) => p.points)).toEqual([31000, 41000, 33000]);
  });
});

describe('directed rules: exhaustive draw and match end', () => {
  it('applies noten penalty, keeps dealer with tenpai, and increments honba', () => {
    const g = makeGame(R4, 51);
    rig(
      g,
      [
        ['2m', '3m', '4m', '9m', '3p', '4p', '5p', '6s', '7s', '8s', '2s', '3s', '2p', '2p'],
        ['1s', '2m', '2m', '3m', '4m', '6p', '7p', '8p', 'E', 'E', 'S', 'S', 'W'],
        ['1m', '3m', '5m', '7m', '9m', '1p', '3p', '5p', '7p', '9p', 'E', 'S', 'W'],
        ['2m', '4m', '6m', '8m', '2p', '4p', '6p', '8p', '2s', '4s', '6s', '8s', 'N'],
      ],
      { drawn: '9m', liveWall: [] },
    );
    const r = g.round!;
    // A prior simple discard keeps the dealer from qualifying for nagashi mangan.
    r.players[0].discards.push({ tile: '2p', tsumogiri: false, riichi: false, called: false });
    const res = g.act(0, { type: 'discard', tile: '9m' });
    expect(res.ok).toBe(true);
    expect(r.phase).toBe('ended');
    expect(r.result?.reason).toBe('draw');
    expect(r.result?.tenpaiSeats).toEqual([0]);
    expect(r.result?.notenSeats).toEqual([1, 2, 3]);
    expect(r.result?.delta).toEqual([3000, -1000, -1000, -1000]);
    expect(g.players.map((p) => p.points)).toEqual([28000, 24000, 24000, 24000]);
    expect(r.result?.revealed.find((x) => x.seat === 0)?.tenpai).toBe(true);
    expect(r.result?.revealed.find((x) => x.seat === 0)?.waits).toEqual([kindOf('1s'), kindOf('4s')]);
    expect(r.result?.next).toEqual({
      roundWind: 0,
      handNumber: 1,
      honba: 1,
      dealer: 0,
      renchan: true,
    });
    expect(g.dealer).toBe(0);
    expect(g.handNumber).toBe(1);
    expect(g.honba).toBe(1);
    expect(g.finalResult).toBeNull();
  });

  it('ends with agari-yame when the All Last dealer is first and above the return point', () => {
    const g = makeGame(R4, 61);
    g.roundWind = 0;
    g.handNumber = 4;
    g.dealer = 1;
    g.players[0].points = 28000;
    g.players[1].points = 31000;
    g.players[2].points = 22000;
    g.players[3].points = 19000;
    (g as unknown as { settleRoundEnd: (o: string, c: boolean, h: number) => void }).settleRoundEnd('win', true, 1);
    expect(g.finalResult?.reasonCode).toBe('agari-yame');
    expect(g.finalResult?.standings.map((s) => s.seat)).toEqual([1, 0, 2, 3]);
  });

  it('ends normally at All Last when someone is at/above return and dealer steps down', () => {
    const g = makeGame(R4, 62);
    g.roundWind = 0;
    g.handNumber = 4;
    g.dealer = 1;
    g.players[0].points = 31000;
    g.players[1].points = 28000;
    g.players[2].points = 22000;
    g.players[3].points = 19000;
    (g as unknown as { settleRoundEnd: (o: string, c: boolean, h: number) => void }).settleRoundEnd('win', false, 0);
    expect(g.finalResult?.reasonCode).toBe('scheduled');
    const s = g.finalResult!.standings;
    expect(s[0].seat).toBe(0);
    expect(s[0].finalScore).toBe(16); // (31-30) + 15
    expect(s[1].finalScore).toBe(3); // 28 -> -2 + 5 = 3
    expect(s[2].finalScore).toBe(-13); // -8 -5
    expect(s[3].finalScore).toBe(-26); // -11 -15
  });

  it('enters South extension when All Last concludes with nobody at 30000', () => {
    const g = makeGame(R4, 63);
    g.roundWind = 0;
    g.handNumber = 4;
    g.dealer = 1;
    g.players[0].points = 29000;
    g.players[1].points = 28000;
    g.players[2].points = 22000;
    g.players[3].points = 21000;
    (g as unknown as { settleRoundEnd: (o: string, c: boolean, h: number) => void }).settleRoundEnd('win', false, 0);
    expect(g.finalResult).toBeNull();
    expect(g.roundWind).toBe(1);
    expect(g.handNumber).toBe(1);
    expect(g.dealer).toBe(2);
    expect(g.honba).toBe(0);
  });

  it('ends the extension as soon as someone reaches the return point', () => {
    const g = makeGame(R4, 64);
    g.roundWind = 1;
    g.handNumber = 1;
    g.dealer = 2;
    g.players[0].points = 31000;
    g.players[1].points = 30000;
    g.players[2].points = 21000;
    g.players[3].points = 18000;
    (g as unknown as { settleRoundEnd: (o: string, c: boolean, h: number) => void }).settleRoundEnd('win', false, 0);
    expect(g.finalResult?.reasonCode).toBe('extension');
    expect(g.finalResult?.finalRoundLabel).toBe('南1局');
    expect(g.finalResult?.standings[0].seat).toBe(0);
  });

  it('force-settles at the max extension hand for sanma', () => {
    const g = makeGame(R3, 65);
    g.roundWind = 1; // South 4 is the max extension in an East-only game
    g.handNumber = 4;
    g.dealer = 0;
    g.players[0].points = 36000;
    g.players[1].points = 35000;
    g.players[2].points = 34000;
    (g as unknown as { settleRoundEnd: (o: string, c: boolean, h: number) => void }).settleRoundEnd('draw', true, 1);
    expect(g.finalResult?.reasonCode).toBe('max-extension');
    expect(g.finalResult?.finalRoundLabel).toBe('南4局');
    expect(g.finalResult?.standings.reduce((s, x) => s + x.points, 0)).toBe(105000);
    expect(g.finalResult?.standings.map((s) => s.finalScore)).toEqual([11, -5, -21]);
  });

  it('ends by tobi, awards remaining sticks to first, and breaks ties by initial seat order', () => {
    const g = makeGame(R4, 66);
    g.players[0].points = 40000;
    g.players[1].points = 40000;
    g.players[2].points = 20000;
    g.players[3].points = -1000;
    g.riichiSticks = 2;
    (g as unknown as { endMatch: (c: string, label: string) => void }).endMatch('tobi', '东4局');
    const f = g.finalResult!;
    expect(f.reasonCode).toBe('tobi');
    expect(f.sticksAwardedTo).toBe(0); // tied top: seat 0 wins tie-break and receives the 2000 sticks
    expect(f.standings.map((s) => s.seat)).toEqual([0, 1, 2, 3]);
    expect(f.standings[0].points).toBe(42000);
    expect(f.standings[0].finalScore).toBe(27); // 12 + 15
    expect(f.standings[1].points).toBe(40000);
    expect(f.standings[1].finalScore).toBe(15); // 10 + 5
    expect(f.standings[2].points).toBe(20000);
    expect(f.standings[2].finalScore).toBe(-15); // -10 - 5
    expect(f.standings[3].points).toBe(-1000);
    expect(f.standings[3].finalScore).toBe(-46); // -31 - 15
    expect(g.riichiSticks).toBe(0);
  });
});
