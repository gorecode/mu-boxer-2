import { combatData } from './combat-data.ts';
/** The two existing levels; the Worker's personality and the approved HP phases are shared by both. */
export type Difficulty = 'warmup' | 'street';

/**
 * Explicit behavior profile of the Worker for one difficulty level.
 *
 * Difficulty changes only these behavior parameters. Damage values, animation speeds,
 * hitboxes, command rules and block rules are shared; the HP phases (`brain.stage`)
 * stay available on both levels. Every decision reads only what the previous
 * observation step saw (`brain.observed*`, `brain.recovering`), never the player's
 * current input or any future state. All selection is deterministic: the same trace
 * produces the same decisions without Math.random or Date.now.
 */
export interface DifficultyProfile {
  /** Seconds between observation/decision steps; the visible reaction delay is this interval plus one step. */
  decideEvery: number;
  /** Every Nth decision deliberately skips a guard or punish reaction. */
  mistakeEvery: number;
  /** Consecutive recovery observations required before a punish intent is allowed. */
  punishAfter: number;
  /** Consecutive observed jab decisions required before the in-range jab answer is allowed. */
  jabPatience: number;
  /** Seconds after a finished attack before the next one, per HP phase 1/2/3. */
  actDelay: readonly [number, number, number];
  /** Seconds between a successful block and the counter answer. */
  counterDelay: number;
  /** Approach speed in px/s toward the working distance; 0 keeps the distance. */
  approachSpeed: number;
  /** Multiplier of the Worker's outgoing damage. */
  damageScale: number;
  /**
   * Whether an alternating defensive pose counts as observed passivity at range.
   * Profiles that cannot close the distance themselves (approachSpeed 0) need it,
   * so a distant high/low blocker cannot stall the waiting response forever.
   */
  passivePoseWaiting: boolean;
  /** Validated dirt-flick choice. The live brain does not read it until the integration task. */
  dirtFlick: DirtFlickPolicyParams;
}

/** Ranges and weights for the prepared dirt-flick policy. Damage and stun are not here. */
export interface DirtFlickPolicyParams {
  minRange: number;
  maxRange: number;
  /** Seconds before another throw window may open. */
  cooldown: number;
  /** Confirmed open windows per throw. 2 throws on the 2nd, 4th, 6th… window. */
  throwEvery: number;
  /** Consecutive open observations required before a window counts. */
  confirmObservations: number;
  /** Pursuit speed in px/s. It does not replace `approachSpeed`. */
  approachSpeed: number;
  /** Stop and request an existing strike at or inside this distance. */
  engageRange: number;
}

export const difficultyProfiles = combatData.difficulties;
