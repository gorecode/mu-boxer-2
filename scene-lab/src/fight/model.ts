import { FightSession, sessionOf } from './session.ts';
import type { Difficulty } from './difficulty.ts';
import type { Fight, FightView, Input } from './types.ts';
import { commandState } from './commands.ts';
import { idleInput, createFightState } from './state.ts';
import { type MoveCatalog } from './moves.ts';

export type * from './types.ts';
export { moves, type Attack, type Move } from './moves.ts';
export { difficultyProfiles, type Difficulty } from './difficulty.ts';
export { endingTiming, idleInput, directionFrame } from './state.ts';
export { FightSession, roundSeed, sessionOf } from './session.ts';

/** Compatibility for scripts and fixtures; runtime hosts can own FightSession directly. */
export function createFight(difficulty: Difficulty = 'street', training = false, catalog?: MoveCatalog): Fight {
  const state = createFightState(difficulty, training);
  new FightSession(difficulty, training, state, catalog);
  return state;
}
export function startFight(s: Fight): void { sessionOf(s).start(); }
export function pauseFight(s: Fight): void { sessionOf(s).pause(); }
export function resumeFight(s: Fight): void { sessionOf(s).resume(); }
export function stepFight(s: Fight, input: Input, dt: number): void { sessionOf(s).step(input, dt); }
export function copyTraining(s: FightView): Fight {
  if (!s.training.enabled || s.phase !== 'fighting') throw new Error('Сохранение доступно только в активной тренировке.');
  const copy = structuredClone(s) as Fight;
  copy.comboQueue = []; copy.commands = commandState(); copy.held = idleInput(); copy.buffered = null; copy.events = [];
  const owner = sessionOf(s);
  new FightSession(copy.difficulty, true, copy, owner.moves, undefined, owner.fighters);
  return copy;
}
