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
  /**
   * When the sliding thrust is a fair mid-range answer.
   * Gaps are arena pixels and must stay inside the live poke reach and the thrust's
   * static reach plus slide; both difficulties share those gaps and differ only in timing.
   */
  thrust: ThrustPolicyParams;
  /** Hit-history memory (#407): how many distinct applications confirm a repeated threat and how long its answer may hold. */
  hitMemory: HitMemoryPolicyParams;
  /** Escape choice of the CPU Worker (#441): when being pinned makes it try the shared side-change dash. */
  dash: DashPolicyParams;
}

/** Repeat recognition of the confirmed hit history (#407). */
export interface HitMemoryPolicyParams {
  /** Distinct applications of one base command inside the history that confirm the repeat. */
  repeatHits: number;
  /** Seconds of model time one prepared-defense window may hold the stance once the Worker may act. */
  window: number;
}

/** Escape choice of the CPU Worker (#441); the dash itself is one shared catalog rule. */
export interface DashPolicyParams {
  /** Gap inside which the Worker counts as pinned next to the opponent. */
  closeGap: number;
  /** Pinned observations required before an escape attempt. */
  clamp: number;
  /** How many of them a confirmed repeat of one command forgives. */
  repeatBonus: number;
}

/** Mid-range sliding thrust. Reach limits are shared; the timers are per difficulty. */
export interface ThrustPolicyParams {
  /** Exclusive lower bound. At or inside it the melee arsenal stays in charge. */
  minGap: number;
  /** Inclusive upper bound of a start the current slide can still reach. */
  maxGap: number;
  /** Closing observations build pressure only inside this band. */
  closeMin: number;
  closeMax: number;
  /** Pressure memory required before a closing thrust. */
  pressure: number;
  /** Previous recovery observations required before a punish thrust. */
  recoverAfter: number;
  /** Opponent speed away from the Worker, in px/s, that counts as a retreat. */
  retreatSpeed: number;
  /** Retreat memory required before an occasional retreat thrust. */
  retreat: number;
  /** Sim-clock seconds before another thrust may start. Pause and hitstop do not spend it. */
  cooldown: number;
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
