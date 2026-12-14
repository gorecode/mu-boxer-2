import { combatData } from './combat-data.ts';
import { shotPressure } from './difficulty.ts';
import { seatSlot } from './state.ts';
import type { Fight, Seat } from './types.ts';

/**
 * The opt-in shared special cooldowns (#641): one readiness rule for the human and the
 * CPU, read by the same ability gate. Each special keeps its own timer per seat on the
 * unfrozen fight clock — pause and hitstop freeze the wait together with the world, and
 * a saved or restored moment keeps the same remaining wait. A special becomes ready the
 * way its commit is defined: both shot aims share the `shot` timer that a confirmed
 * release starts (hit, block or miss alike), and the dog call starts the independent
 * `dogSummon` timer at its whistle, so a canceled start spends nothing. Abilities
 * outside this mapping carry no cooldown at all.
 */
export type CooldownSpecial = 'shot' | 'dogSummon';

/** The cooldown special a voluntary ability belongs to; null for every ungated ability. */
export const cooldownSpecialOf = (ability: string): CooldownSpecial | null =>
  ability === 'shot' || ability === 'shotDown' ? 'shot'
  : ability === 'dogSummon' ? 'dogSummon'
  : null;

/** Whether the seat's special is ready now: no configured wait, or its deadline has passed. */
export function specialReady(s: Fight, seat: Seat, special: CooldownSpecial): boolean {
  return s.time >= s.cooldowns[special][seatSlot[seat]];
}

/**
 * Starts the seat's special cooldown at the caller's own commit point.
 * Both shot aims share the `shot` timer. A Warmup story CPU waits the longer
 * readable recover; a human shot and every Street shot keep the catalog wait (#712).
 */
export function startSpecialCooldown(s: Fight, seat: Seat, special: CooldownSpecial): void {
  const wait = special === 'shot'
    ? shotPressure(s.difficulty, s.match.controllers[seat] === 'ai').recover
    : combatData.cooldowns[special];
  s.cooldowns[special][seatSlot[seat]] = s.time + wait;
}

/** Fresh cooldown state: both specials of both seats ready (#641). */
export function initialCooldownState(): Fight['cooldowns'] {
  return {
    shot: { player: 0, worker: 0 },
    dogSummon: { player: 0, worker: 0 },
  };
}

/** Makes both specials of both seats ready again; the explicit practice round reset reads this. */
export function resetCooldownState(s: Fight): void {
  s.cooldowns.shot.player = 0;
  s.cooldowns.shot.worker = 0;
  s.cooldowns.dogSummon.player = 0;
  s.cooldowns.dogSummon.worker = 0;
}
