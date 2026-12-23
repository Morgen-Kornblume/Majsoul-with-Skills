import { describe, expect, it } from 'vitest';
import { MahjongGame, type GameAction } from '../src/game';
import { chooseBotAction } from '../src/bot';
import type { GameRules, Tile } from '../src/types';
import { kindOf, mulberry32, roundLabel, sortTiles, tileLabel } from '../src/tiles';

interface SimSummary {
  game: MahjongGame;
  hands: number;
  steps: number;
  results: string[];
  aborts: string[];
  riichiCount: number;
  calls: number;
}

function allBotPlayers(n: number) {
  return Array.from({ length: n }, (_, i) => ({ name: `Bot${i + 1}`, isBot: true }));
}

function simulateMatch(rules: GameRules, seed: number, maxSteps = 30000): SimSummary {
  const game = new MahjongGame(rules, allBotPlayers(rules.playerCount), mulberry32(seed));
  game.startMatch();
  let steps = 0;
  let hands = 0;
  const results: string[] = [];
  const aborts: string[] = [];
  let riichiCount = 0;
  let calls = 0;
  let sawResultForHand = false;

  while (!game.finalResult && steps < maxSteps) {
    const r = game.round!;
    if (r.phase === 'ended') {
      if (!sawResultForHand && r.result) {
        sawResultForHand = true;
        results.push(r.result.reason);
        if (r.result.abortiveReason) aborts.push(r.result.abortiveReason);
        hands += 1;
      }
      if (game.finalResult) break;
      const adv = game.forceAdvance();
      if (!adv) throw new Error('forceAdvance failed');
      sawResultForHand = false;
      continue;
    }

    const before = {
      discards: r.players.reduce((s, p) => s + p.discards.length, 0),
      melds: r.players.reduce((s, p) => s + p.melds.length, 0),
      riichi: r.players.filter((p) => p.riichi).length,
    };

    let seat: number;
    let action: GameAction;
    if (r.phase === 'calls') {
      const pending = r.pending!;
      const seatToAct = Object.keys(pending.options)
        .map(Number)
        .find((s) => !Object.prototype.hasOwnProperty.call(pending.responses, s));
      if (seatToAct === undefined) throw new Error('calls phase without pending seat');
      seat = seatToAct;
      action = chooseBotAction(game, seat);
    } else {
      seat = r.turn;
      action = chooseBotAction(game, seat);
    }

    const res = game.act(seat, action);
    if (!res.ok) {
      throw new Error(
        `Seed ${seed} ${roundLabel(r.roundWind, r.handNumber)} step ${steps}: seat ${seat} action ${JSON.stringify(
          action,
        )} failed: ${res.error}; phase=${r.phase} turn=${r.turn} drawn=${JSON.stringify(r.drawn)} hands=${JSON.stringify(
          r.players.map((p) => ({ seat: p.seat, n: p.concealed.length, melds: p.melds.length, riichi: p.riichi })),
        )}`,
      );
    }
    steps += 1;

    const after = game.round!;
    const afterMelds = after.players.reduce((s, p) => s + p.melds.length, 0);
    const afterRiichi = after.players.filter((p) => p.riichi).length;
    if (afterMelds > before.melds) calls += 1;
    if (afterRiichi > before.riichi) riichiCount += 1;

    if (steps > maxSteps) throw new Error(`Seed ${seed} exceeded max steps`);
  }

  if (!game.finalResult) throw new Error(`Seed ${seed} did not finish within ${maxSteps} steps`);
  return { game, hands, steps, results, aborts, riichiCount, calls };
}

describe('game engine: full bot simulations', () => {
  it('finishes 4-player east matches for several seeds without getting stuck', () => {
    const rules: GameRules = { playerCount: 4, length: 'east' };
    let totalHands = 0;
    let totalRiichi = 0;
    let totalCalls = 0;
    for (const seed of [1, 2, 3, 7, 11]) {
      const sim = simulateMatch(rules, seed);
      totalHands += sim.hands;
      totalRiichi += sim.riichiCount;
      totalCalls += sim.calls;
      expect(sim.game.finalResult!.standings).toHaveLength(4);
      const totalPoints = sim.game.finalResult!.standings.reduce((s, x) => s + x.points, 0);
      // Riichi sticks not on table at match end; total points conserved at 100000.
      expect(totalPoints).toBe(100000);
    }
    expect(totalHands).toBeGreaterThanOrEqual(20);
    expect(totalRiichi).toBeGreaterThan(0);
    expect(totalCalls).toBeGreaterThan(0);
  });

  it('finishes 4-player south matches and conserves points', () => {
    const rules: GameRules = { playerCount: 4, length: 'south' };
    for (const seed of [21, 22]) {
      const sim = simulateMatch(rules, seed);
      expect(sim.hands).toBeGreaterThanOrEqual(8);
      const totalPoints = sim.game.finalResult!.standings.reduce((s, x) => s + x.points, 0);
      expect(totalPoints).toBe(100000);
    }
  });

  it('finishes 3-player east and south matches with 105000 total points', () => {
    for (const rules of [
      { playerCount: 3, length: 'east' },
      { playerCount: 3, length: 'south' },
    ] as GameRules[]) {
      for (const seed of [31, 32]) {
        const sim = simulateMatch(rules, seed);
        expect(sim.game.finalResult!.standings).toHaveLength(3);
        const totalPoints = sim.game.finalResult!.standings.reduce((s, x) => s + x.points, 0);
        expect(totalPoints).toBe(105000);
      }
    }
  });

  it('never uses removed manzu tiles in sanma', () => {
    const rules: GameRules = { playerCount: 3, length: 'east' };
    const sim = simulateMatch(rules, 41);
    const bad = ['2m', '3m', '4m', '5m', '6m', '7m', '8m'];
    const allTiles: Tile[] = [];
    for (const p of sim.game.round!.players) {
      allTiles.push(...p.concealed, ...p.kita);
      for (const m of p.melds) allTiles.push(...m.tiles);
      for (const d of p.discards) allTiles.push(d.tile);
    }
    allTiles.push(...sim.game.round!.doraIndicators, ...sim.game.round!.liveWall, ...sim.game.round!.rinshan);
    for (const t of allTiles) expect(bad).not.toContain(t);
  });
});

describe('game engine: turn mechanics', () => {
  function setupGame(rules: GameRules, seed = 123): MahjongGame {
    const g = new MahjongGame(rules, allBotPlayers(rules.playerCount), mulberry32(seed));
    g.startMatch();
    return g;
  }

  function rigHands(g: MahjongGame, hands: Tile[][], opts: { dealer?: number; liveWall?: Tile[] } = {}) {
    const r = g.round!;
    for (let s = 0; s < r.players.length; s++) {
      r.players[s].concealed = sortTiles([...hands[s]]);
    }
    if (opts.dealer !== undefined) {
      g.dealer = opts.dealer;
      r.dealer = opts.dealer;
      r.turn = opts.dealer;
    }
    const d = opts.dealer ?? 0;
    // Dealer is always the one holding the 14th tile / drawn marker.
    const extra = r.players[d].concealed[r.players[d].concealed.length - 1];
    r.drawn = { tile: extra, rinshan: false, haitei: false };
    if (opts.liveWall) r.liveWall = [...opts.liveWall];
    r.phase = 'discard';
    r.pending = null;
    r.turn = d;
  }

  it('draws, discards, and advances turn order', () => {
    const g = setupGame({ playerCount: 4, length: 'east' }, 5);
    const r = g.round!;
    expect(r.turn).toBe(0);
    expect(r.players[0].concealed).toHaveLength(14);
    expect(r.liveWall).toHaveLength(69);
    const tile = g.getActions(0).canTsumo ? r.drawn!.tile : r.players[0].concealed.find((t) => t !== r.drawn!.tile)!;
    const beforeWall = r.liveWall.length;
    const res = g.act(0, { type: 'discard', tile });
    expect(res.ok).toBe(true);
    expect(r.players[0].concealed).toHaveLength(13);
    expect(r.players[0].discards).toHaveLength(1);
    if (r.phase === 'discard') {
      expect(r.turn).toBe(1);
      expect(r.players[1].concealed).toHaveLength(14);
      expect(r.liveWall).toHaveLength(beforeWall - 1);
    }
  });

  it('supports pon, chi and kuikae restriction', () => {
    // Seat 0 discards 5p; seat 1 can pon; also test chi from seat 3? (next after 0 is 1)
    const g = setupGame({ playerCount: 4, length: 'east' }, 9);
    const r = g.round!;
    // Construct: seat0 has 5p to discard. seat1 has 5p,5p and a junk hand; seat0 gets turn.
    rigHands(g, [
      ['5p', '1m', '9m', '1s', '9s', 'E', 'S', 'W', 'N', 'P', 'F', 'C', '2m', '3m'],
      ['5p', '5p', '1m', '2m', '3m', '4m', '6m', '7m', '8m', '2s', '3s', '4s', '6s'],
      ['1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p', 'E', 'E', 'S', 'S'],
      ['2p', '2p', '3p', '3p', '4p', '4p', '6p', '6p', '7p', '7p', '8p', '8p', '9p'],
    ]);
    // Seat 0 discards 5p.
    g.act(0, { type: 'discard', tile: '5p' });
    expect(r.phase).toBe('calls');
    expect(r.pending!.options[1].map((o) => o.type)).toContain('pon');
    // Next seat is 1, so only seat 1 gets chi; non-next seats never do.
    expect(r.pending!.options[1].some((o) => o.type === 'chi')).toBe(false);
    // Seat 1 calls pon; other eligible seats pass.
    g.act(1, { type: 'call', optionId: 'pon' });
    for (const s of [2, 3]) {
      if (r.pending?.options[s] && !Object.prototype.hasOwnProperty.call(r.pending.responses, s)) {
        g.act(s, { type: 'pass' });
      }
    }
    if (r.phase === 'calls') {
      for (const s of Object.keys(r.pending!.options).map(Number)) {
        if (!Object.prototype.hasOwnProperty.call(r.pending!.responses, s)) g.act(s, { type: 'pass' });
      }
    }
    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(1);
    expect(r.players[1].melds[0].type).toBe('pon');
    expect(r.players[1].concealed).toHaveLength(11);
    expect(r.players[0].discards[0].called).toBe(true);
  });

  it('allows chi only for the next player and blocks kuikae', () => {
    const g = setupGame({ playerCount: 4, length: 'east' }, 10);
    const r = g.round!;
    rigHands(g, [
      ['4p', '1m', '9m', '1s', '9s', 'E', 'S', 'W', 'N', 'P', 'F', 'C', '2m', '3m'],
      ['2p', '3p', '1p', '1m', '2m', '3m', '4m', '6m', '7m', '8m', '2s', '3s', '4s'],
      ['1p', '1p', '1p', '9p', '9p', 'E', 'E', 'S', 'S', 'W', 'W', 'N', 'N'],
      ['5s', '5s', '5s', '6s', '6s', '7s', '7s', '8s', '8s', '9s', '9s', 'P', 'F'],
    ]);
    g.act(0, { type: 'discard', tile: '4p' });
    expect(r.pending!.options[1].some((o) => o.type === 'chi')).toBe(true);
    expect(r.pending!.options[2]?.some((o) => o.type === 'chi') ?? false).toBe(false);
    expect(r.pending!.options[3]?.some((o) => o.type === 'chi') ?? false).toBe(false);
    const chiOpt = r.pending!.options[1].find((o) => o.type === 'chi')!;
    g.act(1, { type: 'call', optionId: chiOpt.id });
    // Resolve any other eligible responders (if any) by passing.
    if (r.phase === 'calls') {
      for (const s of Object.keys(r.pending!.options).map(Number)) {
        if (!Object.prototype.hasOwnProperty.call(r.pending!.responses, s)) g.act(s, { type: 'pass' });
      }
    }
    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(1);
    const meld = r.players[1].melds[0];
    expect(meld.type).toBe('chi');
    // 2p3p called 4p: forbidden are 4p (genbutsu) and 1p (suji).
    const forbidden = r.players[1].kuikaeForbidden!;
    expect(forbidden).toContain(kindOf('4p'));
    expect(forbidden).toContain(kindOf('1p'));
    const bad = g.act(1, { type: 'discard', tile: '1p' });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain('食替');
    const ok = g.act(1, { type: 'discard', tile: '8m' });
    expect(ok.ok).toBe(true);
  });
});

describe('game engine: next-hand readiness', () => {
  it('requires every human player to ready up while ignoring bots', () => {
    const game = new MahjongGame(
      { playerCount: 4, length: 'east' },
      [
        { name: 'H1', isBot: false },
        { name: 'H2', isBot: false },
        { name: 'B1', isBot: true },
        { name: 'B2', isBot: true },
      ],
      mulberry32(77),
    );
    game.startMatch();
    const first = game.round!;
    first.phase = 'ended';

    const hostReady = game.markReady(0);
    expect(hostReady).toMatchObject({ ok: true, advanced: false });
    expect(game.round).toBe(first);
    expect(game.readySeats.has(0)).toBe(true);

    const botReady = game.markReady(2);
    expect(botReady.advanced).toBe(false);
    expect(game.round).toBe(first);

    const lastHumanReady = game.markReady(1);
    expect(lastHumanReady).toMatchObject({ ok: true, changed: true, advanced: true });
    expect(game.round).not.toBe(first);
    expect(game.round!.phase).not.toBe('ended');
    expect(game.readySeats.size).toBe(0);
  });
});
