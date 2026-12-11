import type { Fight, Input, PressButton } from './types.ts';
import type { Attack } from './moves.ts';

type Request = Attack | 'light' | 'jump' | 'dodge';

/** Preserves the old fixture API's precedence; devices use FightInput instead. `null` is a button the seat's character does not answer. */
export function legacyRequests(s: Fight, input: Input, resolve: (button: PressButton) => Attack | 'light' | null): Request[] {
  let kind: Request | undefined;
  if (input.jump && !s.held.jump) kind = 'jump';
  if (input.light && !s.held.light) {
    const command = resolve('light');
    if (command !== null) kind = command === 'light' ? s.lightHand : command;
  }
  if (input.heavy && !s.held.heavy) {
    const command = resolve('heavy');
    if (command !== null) kind = command;
  }
  if (input.leadKick && !s.held.leadKick) {
    const command = resolve('leadKick');
    if (command !== null) kind = command;
  }
  if (input.rearKick && !s.held.rearKick) {
    const command = resolve('rearKick');
    if (command !== null) kind = command;
  }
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
