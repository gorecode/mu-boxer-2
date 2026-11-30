import type { Fight, Input, PressButton } from './types.ts';
import type { Attack } from './moves.ts';

type Request = Attack | 'light' | 'jump' | 'dodge';

/** Preserves the old fixture API's precedence; devices use FightInput instead. */
export function legacyRequests(s: Fight, input: Input, resolve: (button: PressButton) => Attack | 'light'): Request[] {
  let kind: Request | undefined;
  if (input.jump && !s.held.jump) kind = 'jump';
  if (input.light && !s.held.light) {
    const command = resolve('light'); kind = command === 'light' ? s.lightHand : command;
  }
  if (input.heavy && !s.held.heavy) kind = resolve('heavy');
  if (input.leadKick && !s.held.leadKick) kind = resolve('leadKick');
  if (input.rearKick && !s.held.rearKick) kind = resolve('rearKick');
  for (const move of ['long', 'overhand', 'backfist', 'ram', 'counter', 'doublePiston', 'heelSlide', 'crouchKick', 'crouchSweep'] as const) {
    if (input[move] && !s.held[move]) kind = move;
  }
  if (input.attackPressed) kind = input.attackPressed;
  if (input.dodge && !s.held.dodge) kind = 'dodge';
  if (kind === 'dodge') return [kind];
  const presses = input.attackPresses?.slice(0, 3);
  if (presses?.length) return presses;
  if (kind === 'jump' || kind && !input.block) return [kind];
  return [];
}
