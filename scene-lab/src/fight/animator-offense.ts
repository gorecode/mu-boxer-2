import type { Attack } from './combat-data.ts';
import type { AnimatorOutcomeFeedback } from './difficulty.ts';
import type { AnimatorOutcomeRecord } from './types.ts';

/**
 * The shared weighted offensive decision of the named Animator CPU (#931).
 *
 * The installed route set stays the source of truth: at one offensive decision
 * the brain collects the offensively eligible route candidates and hands their
 * competitively scored weights to the one selection surface below. The draw is
 * seed-backed and deterministic — the same rng state and candidate list pick the
 * same candidate — and it runs once per committed tactical decision, never at
 * simulation frequency. `outcome` is the bounded per-candidate multiplier the
 * outcome-feedback follow-up (#932) supplies; absent it is neutral, so this
 * surface needs no rework when feedback arrives.
 *
 * The draw state rides the per-seat Animator policy memory like the rest of the
 * decision state, so a copy, a saved moment or a replay continues the same
 * sequence of draws.
 */

/** The two Heavy claw swipes are one recency family (#931): variety across the family while the shared hand state keeps their legal alternation. */
export const ANIMATOR_SWIPE_FAMILY = 'animatorClawSwipe';

/** Every other attack kind is its own family. */
export function animatorAttackFamily(kind: Attack): string {
  return kind === 'animatorLightLeft' || kind === 'animatorLightRight' ? ANIMATOR_SWIPE_FAMILY : kind;
}

/** One deterministic mulberry32 step: the uint32 output and the next uint32 state. */
export function nextRandom(state: number): { value: number; state: number } {
  let a = state | 0;
  a = a + 0x6D2B79F5 | 0;
  let t = Math.imul(a ^ a >>> 15, 1 | a);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return { value: (t ^ t >>> 14) >>> 0, state: a >>> 0 };
}

/**
 * The contextual weight of one candidate: the data-driven base weight minus the
 * bounded recency penalty of its family, floored at a quarter of the base so a
 * penalty never removes a candidate from the draw. `recentFamilies` holds the
 * families of the last committed attacks, newest last, already trimmed to the
 * profile's window.
 */
export function scoredOffenseWeight(base: number, family: string, recentFamilies: readonly string[], penaltyStep: number): number {
  let occurrences = 0;
  for (const recent of recentFamilies) if (recent === family) occurrences += 1;
  return Math.max(base * 0.25, base - occurrences * penaltyStep);
}

/** One competitively scored candidate of the selection surface. */
export interface OffenseCandidate {
  /** The stable candidate id: the attack kind or the walk approach. */
  readonly id: string;
  /** The contextually scored weight, always positive. */
  readonly weight: number;
}

/** The bounded per-candidate outcome multiplier (#932): neutral when absent, clamped to [0.25, 4]. */
export type OutcomeMultiplier = (id: string) => number | undefined;

const clampOutcome = (value: number): number => Math.min(4, Math.max(0.25, value));

/**
 * The one selection surface (#931, #932): a seed-backed weighted draw over the
 * scored candidates. Returns the drawn index and the advanced rng state, or
 * null for an empty candidate list. The optional bounded outcome multiplier
 * scales each candidate's weight; without it every candidate competes at its
 * scored weight.
 */
export function drawOffense(candidates: readonly OffenseCandidate[], rngState: number, outcome?: OutcomeMultiplier): { index: number; rngState: number } | null {
  if (candidates.length === 0) return null;
  const { value, state } = nextRandom(rngState);
  let total = 0;
  for (const candidate of candidates) {
    const scale = outcome === undefined ? 1 : clampOutcome(outcome(candidate.id) ?? 1);
    total += candidate.weight * scale;
  }
  let threshold = (value / 0x100000000) * total;
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index]!;
    const scale = outcome === undefined ? 1 : clampOutcome(outcome(candidate.id) ?? 1);
    threshold -= candidate.weight * scale;
    if (threshold < 0) return { index, rngState: state };
  }
  return { index: candidates.length - 1, rngState: state };
}

/**
 * The public setup one offensive attempt committed under (#932): the coarse
 * near/mid/far band relative to the attack's own reach, the target's grounded
 * stance and the wall context. A guard, hit or miss adjusts a family only in
 * this comparable situation — a stance change, a band change or a cornered
 * spacing starts a different key, so an isolated result never blacklists a
 * move globally.
 */
export function animatorOutcomeSetup(gap: number, reach: number, targetCrouching: boolean, retreatRoom: number): string {
  const band = gap <= reach / 2 ? 'near' : gap <= reach ? 'mid' : 'far';
  return `${targetCrouching ? 'crouch' : 'stand'}:${band}:${retreatRoom < 60 ? 'wall' : 'open'}`;
}

/**
 * The bounded outcome multiplier of one candidate family in one setup (#932),
 * read from the round-local history of resolved attempts. Comparable guards
 * lower the family's weight from `guardAfter` samples on, comparable
 * contactless whiffs lower it mildly from `whiffAfter`, and repeated
 * comparable clean hits raise it modestly from `hitAfter`; a reached guard
 * threshold dominates a whiff one, and both dominate the hit bonus. Guards
 * and whiffs charge their step per sample beyond the threshold, so the
 * multiplier keeps falling while the defense keeps working, and every result
 * stays inside the selection surface's clamp. `undefined` is the neutral
 * feedback: no comparable evidence, no reweighting.
 */
export function offenseOutcomeMultiplier(records: readonly AnimatorOutcomeRecord[], family: string, setup: string, feedback: AnimatorOutcomeFeedback): number | undefined {
  let guards = 0, hits = 0, whiffs = 0;
  for (const record of records) {
    if (record.family !== family || record.setup !== setup) continue;
    if (record.result === 'guard') guards += 1;
    else if (record.result === 'hit') hits += 1;
    else whiffs += 1;
  }
  if (guards >= feedback.guardAfter) return Math.max(0.25, 1 - feedback.guardStep * (guards - feedback.guardAfter + 1));
  if (whiffs >= feedback.whiffAfter) return Math.max(0.25, 1 - feedback.whiffStep * (whiffs - feedback.whiffAfter + 1));
  if (hits >= feedback.hitAfter) return feedback.hitBonus;
  return undefined;
}
