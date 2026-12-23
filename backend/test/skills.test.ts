import { describe, expect, it } from 'vitest';
import { MahjongGame, type GameAction, type PendingPrompt } from '../src/game';
import { chooseBotAction } from '../src/bot';
import { scoreHand, scoreHandCandidates, type ScoreContext } from '../src/scoring';
import { getWildcardWaits } from '../src/wildcards';
import { serializeGame } from '../src/view';
import type { GameRules, SkillId, Tile } from '../src/types';
import { kindOf, mulberry32, sortTiles } from '../src/tiles';

const R4: GameRules = { playerCount: 4, length: 'east', skillMode: true };
const R3: GameRules = { playerCount: 3, length: 'east', skillMode: true };

function makeGame(rules: GameRules = R4, skills?: (SkillId | null)[], seed = 1): MahjongGame {
  const g = new MahjongGame(
    rules,
    Array.from({ length: rules.playerCount }, (_, i) => ({ name: `P${i}`, isBot: true })),
    mulberry32(seed),
    skills,
  );
  g.startMatch();
  return g;
}

function rig(
  g: MahjongGame,
  hands: Tile[][],
  opts: { dealer?: number; turn?: number; drawn?: Tile; liveWall?: Tile[]; rinshan?: Tile[] } = {},
): void {
  const r = g.round!;
  const dealer = opts.dealer ?? 0;
  g.dealer = dealer;
  r.dealer = dealer;
  r.turn = opts.turn ?? dealer;
  r.phase = 'discard';
  r.pending = null;
  r.prompt = null;
  r.result = null;
  r.lastDiscard = null;
  r.lastDiscardHoutei = false;
  r.lastDiscardWasRiichiDeclaration = false;
  r.kanCount = 0;
  r.kansBySeat = new Array<number>(g.playerCount).fill(0);
  r.pendingKanDora = 0;
  r.doraRevealed = 0;
  r.shiftedDead = [];
  r.pao = new Array(g.playerCount).fill(null);
  r.doraIndicators = [r.doraTiles[0]];
  r.uraIndicators = [r.doraTiles[1]];
  r.noCallsYet = true;
  r.callCount = 0;
  r.drawSerial = 0;
  r.extraCopies = {};
  r.placeEligibleSeat = null;
  r.rinshanLoop = null;
  r.absorbLoop = null;
  r.wallEndSkillsDone = false;
  r.peekRevealedUra = [];
  r.promptSeq = 0;
  for (let s = 0; s < g.playerCount; s++) {
    const p = r.players[s];
    p.concealed = sortTiles([...hands[s]]);
    p.melds = [];
    p.discards = [];
    p.kita = [];
    p.riichi = false;
    p.doubleRiichi = false;
    p.ippatsu = false;
    p.tempFuriten = false;
    p.riichiFuriten = false;
    p.kuikaeForbidden = null;
    p.drawCount = 0;
    p.skillState = {};
  }
  const drawn = opts.drawn ?? r.players[r.turn].concealed[r.players[r.turn].concealed.length - 1];
  r.drawn = { tile: drawn, rinshan: false, haitei: false };
  if (opts.liveWall) r.liveWall = [...opts.liveWall];
  if (opts.rinshan) r.rinshan = [...opts.rinshan];
  g.riichiSticks = 0;
  g.honba = 0;
  r.honba = 0;
  for (const p of g.players) p.points = g.constants.startPoints;
}

function promptOf(g: MahjongGame): PendingPrompt {
  expect(g.round!.phase).toBe('prompt');
  expect(g.round!.prompt).not.toBeNull();
  return g.round!.prompt!;
}

function answerChoice(g: MahjongGame, choice: string) {
  const p = promptOf(g);
  return g.act(p.seat, { type: 'skillChoice', promptId: p.id, choice });
}

function answerTiles(g: MahjongGame, tiles: Tile[]) {
  const p = promptOf(g);
  return g.act(p.seat, { type: 'skillChoice', promptId: p.id, tiles });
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

function autoPrompts(g: MahjongGame, max = 30): void {
  for (let i = 0; i < max; i++) {
    const r = g.round!;
    if (r.phase !== 'prompt' || !r.prompt) return;
    const action = chooseBotAction(g, r.prompt.seat);
    const res = g.act(r.prompt.seat, action);
    expect(res.ok, res.error).toBe(true);
  }
  throw new Error('too many prompts');
}

function ctx4(p: Partial<ScoreContext> & { hand: Tile[]; winTile: Tile }): ScoreContext {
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
    riichi: true,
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
    skill: null,
    ...rest,
  };
}

const SAFE13: Tile[] = ['1m', '3m', '5m', '7m', '9m', '1p', '3p', '5p', '7p', '9p', '1s', '3s', '5s'];
const HONOR13: Tile[] = ['2m', '4m', '6m', '8m', '1p', '3p', '5p', '7p', '9p', '2s', '4s', '6s', '8s'];
const JUNK13: Tile[] = ['1p', '2p', '3p', '4p', '5p', '6p', '7s', '8s', '9s', 'P', 'P', 'F', 'F'];

describe('skill mode: assignment, wildcards, watch, chain, copy', () => {
  it('assigns unique random skills in skill mode at match start', () => {
    const g = new MahjongGame(R4, [0, 1, 2, 3].map((i) => ({ name: `P${i}`, isBot: true })), mulberry32(7));
    g.startMatch();
    const skills = g.players.map((p) => p.skill);
    expect(skills.every(Boolean)).toBe(true);
    expect(new Set(skills).size).toBe(4);
    autoPrompts(g);
  });

  it('hidden-start skill mode hides skills until activation and emits a skill animation event', () => {
    const g = makeGame({ ...R4, showSkillsAtStart: false }, ['copy', null, null, null], 77);
    expect(g.players[0].skillRevealed).toBe(false);
    const before = serializeGame(g, 0);
    expect(before.round!.players[0].skill).toBeNull();
    expect(before.round!.players[0].skillRevealed).toBe(false);
    expect(before.skillActivation).toBeNull();

    const prompt = promptOf(g);
    const chosen = (prompt.tiles ?? []).slice(0, prompt.selectCount ?? 1).map((c) => c.tile);
    expect(answerTiles(g, chosen).ok).toBe(true);
    expect(g.players[0].skillRevealed).toBe(true);
    expect(g.round!.skillActivation).toMatchObject({ seat: 0, skill: 'copy', name: '多多益善' });
    expect(g.round!.skillActivation!.durationMs).toBeGreaterThan(0);

    const after = serializeGame(g, 0);
    expect(after.round!.players[0].skill).toBe('copy');
    expect(after.round!.players[0].skillRevealed).toBe(true);
    expect(after.skillActivation).toMatchObject({ seat: 0, skill: 'copy', name: '多多益善' });
  });

  it('AI prompt policy: activates optional skills whenever possible and picks valid selections', () => {
    const g = makeGame(R4, ['gift', null, null, null], 55);
    const r = g.round!;
    const setPrompt = (patch: Partial<PendingPrompt> & Pick<PendingPrompt, 'kind' | 'skill' | 'seat'>) => {
      r.prompt = { id: 'test-prompt', title: 'test', ...patch, resolve: () => {} } as PendingPrompt;
      r.phase = 'prompt';
    };
    const confirmYes = ['gift', 'fa', 'peek', 'throne', 'absorb'] as const;
    for (const skill of confirmYes) {
      setPrompt({
        kind: 'confirm',
        skill,
        seat: 0,
        choices: [{ id: 'no', label: '不发动' }, { id: 'yes', label: '发动' }],
      });
      expect(chooseBotAction(g, 0)).toMatchObject({ type: 'skillChoice', choice: 'yes' });
    }
    setPrompt({
      kind: 'confirm',
      skill: 'peek',
      seat: 0,
      choices: [{ id: 'win', label: '和' }, { id: 'skip', label: '跳过' }],
    });
    expect(chooseBotAction(g, 0)).toMatchObject({ type: 'skillChoice', choice: 'win' });
    setPrompt({
      kind: 'options',
      skill: 'rotate',
      seat: 0,
      choices: [
        { id: 'ccw', label: '逆' },
        { id: 'cw', label: '顺' },
        { id: 'cancel', label: '不发动' },
      ],
    });
    expect(chooseBotAction(g, 0)).toMatchObject({ type: 'skillChoice', choice: 'cw' });
    setPrompt({
      kind: 'options',
      skill: 'fakekan',
      seat: 0,
      choices: [
        { id: 'k:0', label: '普通暗杠' },
        { id: 'k:1', label: '藏 1' },
        { id: 'k:2', label: '藏 2' },
      ],
    });
    expect(chooseBotAction(g, 0)).toMatchObject({ type: 'skillChoice', choice: 'k:2' });
    setPrompt({
      kind: 'options',
      skill: 'chain',
      seat: 0,
      choices: [
        { id: `kind:${kindOf('1m')}`, label: '1万' },
        { id: `kind:${kindOf('E')}`, label: '东' },
      ],
    });
    const chainAction = chooseBotAction(g, 0) as Extract<GameAction, { type: 'skillChoice' }>;
    expect(chainAction.choice === `kind:${kindOf('1m')}` || chainAction.choice === `kind:${kindOf('E')}`).toBe(true);
    setPrompt({
      kind: 'tiles',
      skill: 'copy',
      seat: 0,
      selectCount: 3,
      tiles: [
        { index: 0, tile: '0p' },
        { index: 1, tile: '1m' },
        { index: 2, tile: '1m' },
        { index: 3, tile: '9m' },
      ],
    });
    const copyAction = chooseBotAction(g, 0) as Extract<GameAction, { type: 'skillChoice' }>;
    expect(copyAction.tiles).toHaveLength(3);
    expect(copyAction.tiles?.[0]).toBe('0p');
    setPrompt({
      kind: 'tiles',
      skill: 'gift',
      seat: 0,
      selectCount: 1,
      originalTile: '9m',
      tiles: [
        { index: 0, tile: '1m' },
        { index: 1, tile: '9m' },
      ],
    });
    expect(chooseBotAction(g, 0)).toMatchObject({ type: 'skillChoice', tiles: ['9m'] });
  });

  it('一张白纸: white substitutes a same-suit terminal for scoring, waits and game wait hint', () => {
    const hand13: Tile[] = ['P', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '2s', '3s', '9p', '9p'];
    const waits = getWildcardWaits(hand13, 0, false, 'blank');
    expect(waits).toContain(kindOf('1s'));
    expect(waits).toContain(kindOf('4s'));

    const score = scoreHand(ctx4({ hand: [...hand13, '1s'], winTile: '1s', skill: 'blank' }));
    expect(score.valid).toBe(true);
    expect(score.skillNote).toContain('白→9索');
    expect(score.yaku.map((y) => y.name)).toEqual(expect.arrayContaining(['立直']));

    const impossible: Tile[] = [
      'P', '7m', '8m', 'P', '7p', '8p', '1s', '2s', '3s', '1p', '2p', '3p', '9s', '9s',
    ];
    expect(scoreHand(ctx4({ hand: impossible, winTile: '9s', skill: 'blank' })).valid).toBe(false);

    const g = makeGame(R4, ['blank', null, null, null], 12);
    rig(
      g,
      [[...hand13, 'E'], SAFE13, SAFE13, SAFE13],
      { drawn: 'E' },
    );
    const actionWaits = g.getActions(0).waits;
    expect(actionWaits).toEqual(expect.arrayContaining([kindOf('1s'), kindOf('4s')]));
  });

  it('天下归中: red dragons substitute winds and count as yakuhai', () => {
    const hand: Tile[] = ['C', 'C', 'S', '1m', '2m', '3m', '1p', '2p', '3p', '7s', '8s', '9s', '9p', '9p'];
    const score = scoreHand(ctx4({ hand, winTile: '9p', skill: 'zhong' }));
    expect(score.valid).toBe(true);
    expect(score.skillNote).toContain('中→南');
    expect(score.yaku.map((y) => y.name)).toEqual(expect.arrayContaining(['自风牌 南']));
  });

  it('wildcard candidates: enumerates substitutions, sorts by points desc, and counts logical dora', () => {
    const hand: Tile[] = ['C', '1m', '2m', '3m', '4m', '5m', '6m', '7p', '8p', '9p', 'E', 'E', 'S', 'S'];
    const cands = scoreHandCandidates(
      ctx4({
        hand,
        winTile: 'C',
        skill: 'zhong',
        winnerSeat: 0,
        dealerSeat: 0,
        seatWind: 0,
        roundWind: 0,
        riichi: true,
      }),
    );
    expect(cands).toHaveLength(2);
    expect(cands[0].note).toContain('中→东');
    expect(cands[1].note).toContain('中→南');
    expect(cands[0].id).toBe(0);
    expect(cands[1].id).toBe(1);
    expect(cands[0].score.total).toBeGreaterThan(cands[1].score.total);
    expect(cands[0].score.groups?.some((g) => g.type === 'triplet' && g.tiles[0] === 'E')).toBe(true);
    expect(cands[1].score.groups?.some((g) => g.type === 'triplet' && g.tiles[0] === 'S')).toBe(true);

    // 一张白纸: white becomes 9s while 8s is the dora indicator, so the substituted 9s counts as dora.
    const doraHand: Tile[] = ['P', '7s', '8s', '1m', '2m', '3m', '1p', '2p', '3p', '4p', '5p', '6p', '9p', '9p'];
    const doraScore = scoreHand(
      ctx4({ hand: doraHand, winTile: '6p', skill: 'blank', doraIndicators: ['8s'] }),
    );
    expect(doraScore.valid).toBe(true);
    expect(doraScore.skillNote).toContain('白→9索');
    expect(doraScore.yaku.find((y) => y.name === '宝牌')?.han).toBe(1);
  });

  it('wildcard ron: preview candidates sorted by points, allow choosing one, and AI picks the highest', () => {
    const setup = () => {
      const g = makeGame(R4, ['zhong', null, null, null], 205);
      rig(
        g,
        [
          ['1m', '2m', '3m', '4m', '5m', '6m', '7p', '8p', '9p', 'E', 'E', 'S', 'S'],
          SAFE13,
          SAFE13,
          ['C', '2p', '4p', '6p', '8p', '2s', '4s', '6s', '8s', '1p', '3p', '5p', '7p', '9p'],
        ],
        { dealer: 0, turn: 3, drawn: '9p' },
      );
      const r = g.round!;
      r.players[0].riichi = true;
      expect(g.act(3, { type: 'discard', tile: 'C' }).ok).toBe(true);
      const ron = r.pending?.options[0]?.find((o) => o.type === 'ron');
      expect(ron).toBeTruthy();
      expect(ron!.winCandidates).toHaveLength(2);
      expect(ron!.winCandidates![0].score.total).toBeGreaterThan(ron!.winCandidates![1].score.total);
      return { g, ron: ron! };
    };

    const human = setup();
    const lowerTotal = human.ron.winCandidates![1].score.total;
    expect(human.g.act(0, { type: 'call', optionId: 'ron', winCandidate: 1 }).ok).toBe(true);
    expect(human.g.round!.result?.winners[0].score.total).toBe(lowerTotal);
    expect(human.g.round!.result?.winners[0].logicalHand).toContain('S');

    const ai = setup();
    const aiAction = chooseBotAction(ai.g, 0);
    expect(aiAction).toMatchObject({ type: 'call', optionId: 'ron', winCandidate: 0 });
    expect(ai.g.act(0, aiAction).ok).toBe(true);
    expect(ai.g.round!.result?.winners[0].score.total).toBe(ai.ron.winCandidates![0].score.total);
    expect(ai.g.round!.result?.winners[0].logicalHand).toContain('E');
  });

  it('守望莱茵: blocks pon/chi/kan on owner discard and marks the discard publicly', () => {
    const g = makeGame(R4, ['watch', null, null, null], 21);
    rig(
      g,
      [
        ['5p', '1m', '9m', '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'N', 'P'],
        ['5p', '5p', '3p', '4p', '1m', '1m', '3m', '7p', '7p', '1s', '1s', 'S', 'S'],
        HONOR13,
        HONOR13,
      ],
      { drawn: '5p' },
    );
    const r = g.round!;
    expect(g.act(0, { type: 'discard', tile: '5p' }).ok).toBe(true);
    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(1);
    expect(r.players[1].melds).toHaveLength(0);
    expect(r.players[0].discards[0].skillBlocked).toBe(true);
    expect(r.logs.some((l) => l.includes('守望莱茵'))).toBe(true);
  });

  it('铁索连环: publicly selects an orphan kind and draws an extra tile after discarding it', () => {
    const g = makeGame(R4, ['chain', null, null, null], 31);
    const setup = promptOf(g);
    expect(setup.skill).toBe('chain');
    expect(g.act(0, { type: 'skillChoice', promptId: setup.id, choice: `kind:${kindOf('E')}` }).ok).toBe(true);
    expect(g.round!.players[0].skillState.chainKind).toBe(kindOf('E'));

    rig(
      g,
      [
        ['E', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '9p', '9p', '2s', '3s'],
        HONOR13,
        SAFE13,
        HONOR13,
      ],
      { drawn: 'E', liveWall: ['1p', '2p', '3p', '4p'] },
    );
    const r = g.round!;
    r.players[0].skillState.chainKind = kindOf('E');
    const beforeLive = r.liveWall.length;
    const beforeDraws = r.players[0].drawCount;
    expect(g.act(0, { type: 'discard', tile: 'E' }).ok).toBe(true);
    expect(r.turn).toBe(0);
    expect(r.phase).toBe('discard');
    expect(r.players[0].drawCount).toBe(beforeDraws + 1);
    expect(r.liveWall.length).toBe(beforeLive - 1);
    expect(r.players[0].discards[0].called).toBe(false);
  });

  it('多多益善: mandatory setup copies n physical tiles into the live wall and preserves red five', () => {
    const g = makeGame(R4, ['copy', null, null, null], 41);
    const prompt = promptOf(g);
    expect(prompt.kind).toBe('tiles');
    expect(prompt.selectCount).toBe(4);
    const r = g.round!;
    const p0 = r.players[0];
    const sample: Tile[] = ['0p', '1m', '1m', '9m', '2p', '3p', '4p', '5p', '6p', '7s', '8s', '9s', '2s', '3s'];
    p0.concealed = sortTiles(sample);
    prompt.tiles = p0.concealed.map((tile, index) => ({ index, tile }));
    const before = r.liveWall.length;
    const chosen: Tile[] = ['0p', '1m', '1m', '9m'];
    expect(g.act(0, { type: 'skillChoice', promptId: prompt.id, tiles: chosen }).ok).toBe(true);
    expect(r.liveWall.length).toBe(before + 4);
    expect(r.extraCopies[kindOf('0p')]).toBe(1);
    expect(r.extraCopies[kindOf('1m')]).toBe(2);
    expect(r.extraCopies[kindOf('9m')]).toBe(1);
    expect(r.liveWall.filter((t) => t === '0p').length).toBeGreaterThanOrEqual(1);
  });
});

describe('skill mode: draw, river, call and wall-end skills', () => {
  it('倒反天罡: draws from the opposite wall end; can place a tile face-down into wall after a call', () => {
    const g = makeGame(R4, [null, 'reverse', null, null], 51);
    rig(
      g,
      [
        ['E', '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'P', 'F', 'C', '2p'],
        HONOR13,
        SAFE13,
        HONOR13,
      ],
      { drawn: 'E', liveWall: ['1p', '2p', '3p', '4p'] },
    );
    expect(g.act(0, { type: 'discard', tile: 'E' }).ok).toBe(true);
    const r = g.round!;
    expect(r.turn).toBe(1);
    expect(r.drawn?.tile).toBe('1p');

    rig(
      g,
      [
        SAFE13,
        ['5p', '5p', '1m', '9m', '1p', '9p', '1s', '9s', 'E', 'S', 'W', 'P', 'F'],
        ['5p', '1m', '1m', '3m', '3m', '7m', '7m', '2p', '2p', '4p', '4p', '6p', '8p', '9p'],
        HONOR13,
      ],
      { dealer: 2, drawn: '9p', liveWall: ['1m', '9m', '1p', '9p'] },
    );
    const r2 = g.round!;
    expect(g.act(2, { type: 'discard', tile: '5p' }).ok).toBe(true);
    respondAll(g, { seat: 1, optionId: 'pon' });
    expect(r2.phase).toBe('discard');
    expect(r2.turn).toBe(1);
    expect(g.getActions(1).canPlaceWall).toBe(true);
    const placeTile = r2.players[1].concealed.find((t) => kindOf(t) !== kindOf('5p'))!;
    const beforeWall = r2.liveWall.length;
    expect(beforeWall).toBeGreaterThan(0);
    expect(g.act(1, { type: 'placeWall', tile: placeTile }).ok).toBe(true);
    // The placed tile is immediately drawn by the next player, so wall size returns to its previous net size.
    expect(r2.turn).toBe(2);
    expect(r2.drawn?.tile).toBe(placeTile);
    expect(r2.players[1].discards).toHaveLength(0);
    expect(r2.logs.some((l) => l.includes('倒反天罡'))).toBe(true);
  });

  it('吸星大法: replaces draw with river draws, removes source tiles, and scores river-source win as ron', () => {
    const g = makeGame(R4, ['absorb', null, null, null], 61);
    rig(
      g,
      [
        ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2s', '3s', '9p', '9p'],
        HONOR13,
        HONOR13,
        ['E', '1m', '3m', '5m', '7m', '9m', '1p', '3p', '5p', '7p', '9p', '1s', '9s', '9s'],
      ],
      { dealer: 3, drawn: 'E' },
    );
    const r = g.round!;
    r.players[1].discards = [
      { tile: '1s', tsumogiri: false, riichi: false, called: false },
      { tile: '5m', tsumogiri: false, riichi: false, called: false },
    ];
    (g as unknown as { rng: () => number }).rng = () => 0;
    expect(g.act(3, { type: 'discard', tile: 'E' }).ok).toBe(true);
    const prompt = promptOf(g);
    expect(prompt.skill).toBe('absorb');
    expect(answerChoice(g, 'yes').ok).toBe(true);
    expect(r.turn).toBe(0);
    expect(r.drawn).toMatchObject({ tile: '1s', fromRiverSeat: 1, absorb: true });
    expect(r.players[1].discards.map((d) => d.tile)).toEqual(['5m']);
    expect(r.absorbLoop?.remaining).toBe(2);
    const actions = g.getActions(0);
    expect(actions.canTsumo).toBe(true);
    expect(actions.winMethod).toBe('ron');
    expect(actions.tsumoPreview?.yaku.map((y) => y.name)).toEqual(expect.arrayContaining(['平和']));
    expect(g.act(0, { type: 'tsumo' }).ok).toBe(true);
    expect(r.result?.reason).toBe('ron');
    expect(r.result?.via).toBe('absorb');
    expect(r.result?.winners[0].seat).toBe(0);
    expect(r.result?.winners[0].from).toBe(1);
    expect(r.result?.winners[0].tsumo).toBe(false);
  });

  it('扭转乾坤: rotates only uncalled river tiles and keeps called tiles with their original owner', () => {
    const g = makeGame(R4, ['rotate', null, null, null], 71);
    rig(
      g,
      [
        ['E', '1m', '9m', '1p', '9p', '1s', '9s', 'S', 'W', 'P', 'F', 'C', '2p', '2p'],
        SAFE13,
        SAFE13,
        SAFE13,
      ],
      { drawn: 'E' },
    );
    const r = g.round!;
    r.players[1].discards = [{ tile: '1m', tsumogiri: false, riichi: false, called: false }];
    r.players[2].discards = [{ tile: '9s', tsumogiri: false, riichi: false, called: true, calledBy: 3 }];
    expect(g.act(0, { type: 'discard', tile: 'E' }).ok).toBe(true);
    expect(promptOf(g).skill).toBe('rotate');
    expect(answerChoice(g, 'cw').ok).toBe(true);
    expect(r.players[0].skillState.used).toBe(true);
    expect(r.players[0].discards).toHaveLength(0);
    expect(r.players[1].discards.map((d) => d.tile)).toEqual(['E']);
    expect(r.players[2].discards.map((d) => d.tile)).toEqual(['9s', '1m']);
    expect(r.players[2].discards[0].called).toBe(true);
    expect(r.turn).toBe(1);
  });

  it('最后一搏: locked skill drains all remaining rinshan tiles before exhaustive draw', () => {
    const g = makeGame(R4, ['last', null, null, null], 81);
    rig(
      g,
      [
        ['2m', '4m', '6m', '8m', '1p', '3p', '5p', '7p', '9p', '1s', '3s', '5s', '7s', '9s'],
        HONOR13,
        HONOR13,
        HONOR13,
      ],
      { drawn: '2m', liveWall: [], rinshan: ['E', 'S', 'W', 'N'] },
    );
    const r = g.round!;
    expect(g.act(0, { type: 'discard', tile: '2m' }).ok).toBe(true);
    expect(r.rinshanLoop?.skill).toBe('last');
    let safety = 0;
    while (r.phase === 'discard' && r.rinshanLoop && safety++ < 10) {
      expect(g.act(r.turn, { type: 'discard', tile: r.drawn!.tile }).ok).toBe(true);
      if (r.pending) respondAll(g);
    }
    expect(r.phase).toBe('ended');
    expect(r.result?.reason).toBe('draw');
    expect(r.rinshan).toHaveLength(0);
    expect(r.players[0].drawCount).toBe(4);
    expect(r.lastDiscardHoutei).toBe(false);
  });

  it('恭喜发财: optional wall-end skill draws m=faCount rinshan tiles in 4p and can decline', () => {
    const g = makeGame(R4, ['fa', null, null, null], 91);
    rig(
      g,
      [
        ['F', '2m', '4m', '6m', '8m', '1p', '3p', '5p', '7p', '9p', '1s', '3s', '5s', '9s'],
        HONOR13,
        HONOR13,
        HONOR13,
      ],
      { drawn: '5s', liveWall: [], rinshan: ['E', 'S', 'W', 'N'] },
    );
    const r = g.round!;
    expect(g.act(0, { type: 'discard', tile: '5s' }).ok).toBe(true);
    const prompt = promptOf(g);
    expect(prompt.skill).toBe('fa');
    expect(answerChoice(g, 'yes').ok).toBe(true);
    expect(r.rinshanLoop?.skill).toBe('fa');
    expect(r.rinshanLoop?.remaining).toBe(0); // m=1 already drawn
    expect(r.players[0].drawCount).toBe(1);
    expect(g.act(0, { type: 'discard', tile: r.drawn!.tile }).ok).toBe(true);
    if (r.pending) respondAll(g);
    expect(r.phase).toBe('ended');
    expect(r.result?.reason).toBe('draw');
  });

  it('黄金王座: dealer pays 1500 to continue as dealer after another player rons a third player', () => {
    const g = makeGame(R4, ['throne', null, null, null], 101);
    rig(
      g,
      [
        SAFE13,
        ['1m', '2m', '3m', '4m', '5m', '6m', '7p', '8p', '9p', '1s', '2s', '3s', '5p'],
        HONOR13,
        ['5p', '1m', '1m', '3m', '3m', '7m', '7m', '2p', '2p', '4p', '4p', '6p', '8p', '9p'],
      ],
      { dealer: 0, turn: 3, drawn: '9p' },
    );
    const r = g.round!;
    r.players[1].riichi = true;
    expect(g.act(3, { type: 'discard', tile: '5p' }).ok).toBe(true);
    respondAll(g, { seat: 1, optionId: 'ron' });
    const prompt = promptOf(g);
    expect(prompt.skill).toBe('throne');
    expect(prompt.seat).toBe(0);
    expect(g.players[0].points).toBe(25000);
    expect(answerChoice(g, 'yes').ok).toBe(true);
    expect(r.result?.reason).toBe('ron');
    expect(r.result?.winners[0].seat).toBe(1);
    expect(g.players[0].points).toBe(25000 - 1500);
    expect(g.dealer).toBe(0);
    expect(g.handNumber).toBe(1);
    expect(g.honba).toBe(1);
    expect(r.result?.next).toMatchObject({ dealer: 0, handNumber: 1, honba: 1, renchan: true });
    expect(g.players.reduce((s, p) => s + p.points, 0)).toBe(100000 - 1500);
  });
});

describe('skill mode: prompt-based skills (fakekan, gift, peek)', () => {
  it('瞒天过海: hides fake tiles in an ankan, locks remaining real tiles and forbids discarding them', () => {
    const g = makeGame(R4, ['fakekan', null, null, null], 111);
    rig(
      g,
      [
        ['E', 'E', 'E', 'E', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '9p'],
        HONOR13,
        HONOR13,
        HONOR13,
      ],
      { drawn: '9p', rinshan: ['N', 'E', 'S', 'W'] },
    );
    const r = g.round!;
    expect(g.act(0, { type: 'ankan', kind: kindOf('E') }).ok).toBe(true);
    const kPrompt = promptOf(g);
    expect(kPrompt.skill).toBe('fakekan');
    expect(kPrompt.choices?.map((c) => c.id)).toEqual(['k:0', 'k:1', 'k:2']);
    expect(answerChoice(g, 'k:2').ok).toBe(true);
    const tilePrompt = promptOf(g);
    expect(tilePrompt.kind).toBe('tiles');
    expect(tilePrompt.selectCount).toBe(2);
    expect(answerTiles(g, ['9p', '9s']).ok).toBe(true);
    expect(r.phase).toBe('discard');
    const meld = r.players[0].melds[0];
    expect(meld.type).toBe('ankan');
    expect(meld.kind).toBe(kindOf('E'));
    expect(meld.tiles).toHaveLength(4);
    expect(meld.actualTiles).toEqual(expect.arrayContaining(['E', '9p', '9s']));
    expect(meld.actualTiles).toHaveLength(4);
    expect(r.players[0].concealed.filter((t) => t === 'E')).toHaveLength(2);
    expect(r.players[0].skillState.lockedCounts?.[kindOf('E')]).toBe(2);
    const bad = g.act(0, { type: 'discard', tile: 'E' });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain('锁');
    const okTile = r.players[0].concealed.find((t) => t !== 'E')!;
    expect(g.act(0, { type: 'discard', tile: okTile }).ok).toBe(true);
  });

  it('礼尚往来: swaps a private gift and return without adding to rivers', () => {
    const g = makeGame(R4, ['gift', null, null, null], 121);
    rig(
      g,
      [
        ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2s', '3s', '9p', '9p'],
        SAFE13,
        SAFE13,
        ['E', '1m', '3m', '5m', '7m', '9m', '1p', '3p', '5p', '7p', '9p', '1s', '9s', '9s'],
      ],
      { dealer: 3, drawn: 'E', liveWall: ['1s', '2s', '3s', '5s'] },
    );
    const r = g.round!;
    expect(g.act(3, { type: 'discard', tile: 'E' }).ok).toBe(true);
    const confirm = promptOf(g);
    expect(confirm.skill).toBe('gift');
    expect(confirm.seat).toBe(0);
    expect(answerChoice(g, 'yes').ok).toBe(true);
    expect(answerChoice(g, 'target:1').ok).toBe(true);
    expect(answerTiles(g, ['1m']).ok).toBe(true);
    const targetPrompt = promptOf(g);
    expect(targetPrompt.kind).toBe('tiles');
    expect(targetPrompt.seat).toBe(1);
    expect(targetPrompt.originalTile).toBe('1m');
    expect(answerTiles(g, ['1m']).ok).toBe(true);
    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(0);
    expect(r.players[0].skillState.giftUsed).toBe(1);
    expect(r.players[0].concealed).toHaveLength(14);
    expect(r.players[0].discards).toHaveLength(0);
    expect(r.players[1].discards).toHaveLength(0);
    expect(r.players[0].concealed).toContain('1m');
    expect(r.logs.some((l) => l.includes('礼尚往来'))).toBe(true);
  });

  it('礼尚往来: gifted tile can immediately deal in to the target', () => {
    const g = makeGame(R4, ['gift', null, null, null], 122);
    rig(
      g,
      [
        ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2s', '3s', '9p', '9p'],
        ['2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1s', '2s', '3s', '5s', '5s'],
        SAFE13,
        ['E', '1m', '3m', '5m', '7m', '9m', '1p', '3p', '5p', '7p', '9p', '1s', '9s', '9s'],
      ],
      { dealer: 3, drawn: 'E', liveWall: ['1s', '2s', '3s', '5s'] },
    );
    const r = g.round!;
    r.players[1].riichi = true;
    expect(g.act(3, { type: 'discard', tile: 'E' }).ok).toBe(true);
    expect(answerChoice(g, 'yes').ok).toBe(true);
    expect(answerChoice(g, 'target:1').ok).toBe(true);
    expect(answerTiles(g, ['1m']).ok).toBe(true);
    expect(r.phase).toBe('ended');
    expect(r.result?.via).toBe('gift');
    expect(r.result?.winners[0].seat).toBe(1);
    expect(r.result?.winners[0].tsumo).toBe(false);
    expect(r.result?.loserSeat).toBe(0);
  });

  it('窥里知命: reveals all five ura indicators and lets declarer win on hit as riichi tsumo', () => {
    const g = makeGame(R4, ['peek', null, null, null], 131);
    const riichiHand: Tile[] = [
      '9m', '2m', '3m', '4m', '3p', '4p', '5p', '6s', '7s', '8s', '2s', '3s', '2p', '2p',
    ];
    rig(g, [riichiHand, SAFE13, SAFE13, SAFE13], { drawn: '9m', liveWall: ['1m', '9m', '1p', '9p', '2p', '3p'] });
    const r = g.round!;
    r.doraTiles[0] = 'N';
    r.doraTiles[1] = '1s';
    r.doraTiles[3] = '9p';
    r.doraTiles[5] = '9p';
    r.doraTiles[7] = '9p';
    r.doraTiles[9] = '9p';
    r.doraIndicators = ['N'];
    r.uraIndicators = ['1s'];
    expect(g.act(0, { type: 'discard', tile: '9m', riichi: true }).ok).toBe(true);
    const confirm = promptOf(g);
    expect(confirm.skill).toBe('peek');
    expect(answerChoice(g, 'yes').ok).toBe(true);
    const hit = promptOf(g);
    expect(hit.seat).toBe(0);
    expect(hit.choices?.map((c) => c.id)).toEqual(['win', 'skip']);
    expect(answerChoice(g, 'win').ok).toBe(true);
    expect(r.phase).toBe('ended');
    expect(r.result?.reason).toBe('tsumo');
    expect(r.result?.winners[0].seat).toBe(0);
    expect(r.result?.winners[0].tsumo).toBe(true);
    expect(r.result?.winners[0].score.yaku.map((y) => y.name)).toEqual(
      expect.arrayContaining(['两立直', '一发', '门前清自摸和', '平和']),
    );
    expect(r.result?.message).toContain('窥里知命');
    expect(r.uraIndicators).toHaveLength(5);
    expect(r.logs.filter((l) => l.includes('窥里知命揭示'))).toHaveLength(5);
  });

  it('窥里知命: all five miss reveals ura and resumes the hand normally', () => {
    const g = makeGame(R4, ['peek', null, null, null], 132);
    const riichiHand: Tile[] = [
      '9m', '2m', '3m', '4m', '3p', '4p', '5p', '6s', '7s', '8s', '2s', '3s', '2p', '2p',
    ];
    rig(g, [riichiHand, SAFE13, SAFE13, SAFE13], { drawn: '9m', liveWall: ['1m', '9m', '1p', '9p', '2p', '3p'] });
    const r = g.round!;
    r.doraTiles[0] = 'N';
    r.doraTiles[1] = '9p';
    r.doraTiles[3] = '9p';
    r.doraTiles[5] = '9p';
    r.doraTiles[7] = '9p';
    r.doraTiles[9] = '9p';
    r.doraIndicators = ['N'];
    r.uraIndicators = ['9p'];
    expect(g.act(0, { type: 'discard', tile: '9m', riichi: true }).ok).toBe(true);
    expect(answerChoice(g, 'yes').ok).toBe(true);
    expect(r.phase).toBe('discard');
    expect(r.turn).toBe(1);
    expect(r.uraIndicators).toHaveLength(5);
    expect(r.result).toBeNull();
    expect(r.logs.some((l) => l.includes('全部未命中'))).toBe(true);
  });
});

// Keep unused imports referenced for type-only helper exports used by other suites.
export { makeGame, rig, promptOf, answerChoice, answerTiles, autoPrompts, respondAll, R3 };
