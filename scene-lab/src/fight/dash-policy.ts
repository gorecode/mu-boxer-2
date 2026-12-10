import type { DashPolicyParams } from './difficulty.ts';

/**
 * Escape choice of the CPU Worker (#441): when being pinned makes it try the shared
 * side-change dash instead of holding its block.
 *
 * The policy reads only what the brain already observes — its own position against the
 * wall and the opponent, the visible action and its recovery, its own defend clock and
 * the history of taken hits — never the player's raw input and never a future state. It is
 * deterministic: the same trace produces the same decisions.
 *
 * `clamp` counts consecutive pinned observations, so one moment of pressure is not an
 * escape. A confirmed repeat of one command (the hit-history prepared defense) forgives
 * part of that count: uniform pressure raises the chance of the answer, while mixed
 * pressure has to pin the Worker for longer. A decision that the difficulty profile marks
 * as a mistake keeps the block, so the Worker can be caught by a changed rhythm.
 *
 * Above the pinned close band (#481) the same dash opens as a space gain: a visible,
 * still-recovering whiff inside the shared reach lets the Worker cross without the pinned
 * meter, but only when the crossing would leave more room behind it than it has now. The
 * close-band contract itself — pressure, meter and the wall escape — is untouched and keeps
 * the previous poll's window (#500); only the medium-range option verifies the observed
 * execution on the decision step (#487).
 */

/** Pinned observations the meter holds at most; it decays by one on every free observation. */
export const DASH_CLAMP_LIMIT = 4;

export interface DashObservation {
  time: number;
  /** Gap to the opponent at this observation, in arena pixels. */
  distance: number;
  /** The Worker's own back is against its wall. */
  atWall: boolean;
  /** Free ground state: no move, no stun, no reaction, no dash in flight. */
  selfCanAct: boolean;
  /** The shared dash rule itself allows the attempt right now. */
  available: boolean;
  /** The previous poll saw a contactless recovering execution: the metered escape's window. */
  whiffWindow: boolean;
  /**
   * The very observed execution is still alive, contactless and recovering on this decision
   * step (#487): the only whiff window the medium-range space gain may answer.
   */
  liveWhiffWindow: boolean;
  /** The Worker's own defend clock still runs: it has just blocked or been hit. */
  defendWindow: boolean;
  /** The hit history confirmed a repeated command. */
  repeatConfirmed: boolean;
  /** Confirmed damaging contacts the Worker has taken. */
  historyHits: number;
  /** The opponent is visibly attacking and not yet recovering. */
  opponentAttacking: boolean;
  /** Crossing now would leave strictly more room behind the Worker than it has at this spot (#481). */
  positionalGain: boolean;
  /** This decision deliberately skips an answer, like the profile's guard and punish mistakes. */
  mistake: boolean;
}

export interface DashMemory {
  /** Consecutive pinned observations, 0..DASH_CLAMP_LIMIT. */
  clamp: number;
  /** This decision interval asks for an escape attempt; the acting half tries it once. */
  intent: boolean;
}

export interface DashDecision { memory: DashMemory }

export function initialDashMemory(): DashMemory { return { clamp: 0, intent: false }; }

export function decideDash(params: DashPolicyParams, observation: DashObservation, previous: DashMemory): DashDecision {
  const pressured = observation.opponentAttacking || observation.defendWindow || observation.repeatConfirmed || observation.historyHits > 0;
  const pinned = (observation.atWall || observation.distance <= params.closeGap) && pressured;
  const clamp = Math.max(0, Math.min(DASH_CLAMP_LIMIT, previous.clamp + (pinned ? 1 : -1)));
  const window = observation.whiffWindow || observation.defendWindow;
  const need = Math.max(1, params.clamp - (observation.repeatConfirmed ? params.repeatBonus : 0));
  // The attempt needs the worker pinned right now: a meter left over from earlier pressure never escapes on its own.
  const attempt = pinned && observation.available && observation.selfCanAct && window && !observation.mistake && clamp >= need;
  // The medium-range space gain (#481): above the pinned band the shared reach opens without
  // the meter, but only on the very observed execution still recovering on this decision step
  // (#487) — the shared rule's own verdict (`available`) already carries the reach boundary,
  // the landing room and the cooldown, and the gain check keeps crossings that would pinch the
  // Worker against a wall out of the answer.
  const spaceGain = observation.distance > params.closeGap && observation.liveWhiffWindow
    && observation.available && observation.selfCanAct && observation.positionalGain && !observation.mistake;
  return { memory: { clamp, intent: attempt || spaceGain } };
}
