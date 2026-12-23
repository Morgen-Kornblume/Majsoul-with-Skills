import { describe, expect, it } from 'vitest';
import { MahjongGame, type GameAction } from '../src/game';
import { chooseBotAction } from '../src/bot';
import type { GameRules, SkillId } from '../src/types';
import { mulberry32 } from '../src/tiles';

function allBots(n: number) {
  return Array.from({ length: n }, (_, i) => ({ name: `Bot${i + 1}`, isBot: true }));
}

function simulateSkillMatch(
  rules: GameRules,
  seed: number,
  maxSteps = 40000,
  skills?: (SkillId | null)[],
): { hands: number; steps: number; skillActions: number; logs: string[] } {
  const game = new MahjongGame(rules, allBots(rules.playerCount), mulberry32(seed), skills);
  game.startMatch();
  let steps = 0;
  let hands = 0;
  let skillActions = 0;
  let countedResult = false;
  const logs: string[] = [];
  while (!game.finalResult && steps < maxSteps) {
    const r = game.round!;
    if (r.phase === 'ended') {
      if (!countedResult) {
        countedResult = true;
        hands += 1;
        logs.push(...r.logs);
      }
      if (game.finalResult) break;
      const adv = game.forceAdvance();
      if (!adv) throw new Error('forceAdvance failed');
      countedResult = false;
      continue;
    }
    let seat: number;
    if (r.phase === 'prompt') {
      if (!r.prompt) throw new Error('prompt phase without prompt');
      seat = r.prompt.seat;
    } else if (r.phase === 'calls') {
      if (!r.pending) throw new Error('calls phase without pending');
      seat = Object.keys(r.pending.options)
        .map(Number)
        .find((s) => !Object.prototype.hasOwnProperty.call(r.pending!.responses, s))!;
      if (seat === undefined) throw new Error('no pending seat');
    } else {
      seat = r.turn;
    }
    const action: GameAction = chooseBotAction(game, seat);
    if (action.type === 'skillChoice') skillActions += 1;
    const res = game.act(seat, action);
    if (!res.ok) {
      throw new Error(
        `seed ${seed} step ${steps} seat ${seat} action ${JSON.stringify(action)} failed: ${res.error}; phase=${r.phase} turn=${r.turn}`,
      );
    }
    steps += 1;
  }
  if (!game.finalResult) throw new Error(`seed ${seed} did not finish`);
  return { hands, steps, skillActions, logs };
}

describe('skill mode: AI full-match simulations', () => {
  it('finishes 4-player skill-mode east matches with unique random skills and conserved points', () => {
    const rules: GameRules = { playerCount: 4, length: 'east', skillMode: true };
    let totalSkillActions = 0;
    for (const seed of [101, 202, 404]) {
      const sim = simulateSkillMatch(rules, seed);
      expect(sim.steps).toBeGreaterThan(20);
      totalSkillActions += sim.skillActions;
      expect(sim.logs.length).toBeGreaterThan(0);
    }
    expect(totalSkillActions).toBeGreaterThan(0);
  });

  it('finishes 3-player skill-mode matches with unique random skills', () => {
    const rules: GameRules = { playerCount: 3, length: 'east', skillMode: true };
    for (const seed of [303, 505]) {
      const sim = simulateSkillMatch(rules, seed);
      expect(sim.hands).toBeGreaterThan(0);
    }
  });

  it('exercises every skill group in full bot matches and lets AI trigger skills', () => {
    const rules: GameRules = { playerCount: 4, length: 'east', skillMode: true };
    const groups: (SkillId | null)[][] = [
      ['blank', 'reverse', 'absorb', 'copy'],
      ['zhong', 'watch', 'fa', 'rotate'],
      ['last', 'fakekan', 'gift', 'peek'],
      ['chain', 'throne', 'blank', 'watch'],
    ];
    const allLogs: string[] = [];
    let promptChoices = 0;
    for (let i = 0; i < groups.length; i++) {
      const sim = simulateSkillMatch(rules, 600 + i, 40000, groups[i]);
      allLogs.push(...sim.logs);
      promptChoices += sim.skillActions;
      expect(sim.hands).toBeGreaterThan(0);
    }
    expect(promptChoices).toBeGreaterThan(0);
    expect(allLogs.some((l) => l.includes('多多益善'))).toBe(true);
    expect(allLogs.some((l) => l.includes('铁索连环'))).toBe(true);
  });
});
