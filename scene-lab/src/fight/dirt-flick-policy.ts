import type { DirtFlickPolicyParams } from './difficulty.ts';

/**
 * Dirt-flick choice prepared for WorkerBrain. The live step does not call it yet.
 * Integration calls it once per decision, with the previous observation only,
 * and stores `memory` on the brain (snapshot/replay). `defer` leaves thrust,
 * sweep, spin and guard to the existing brain. `approachSpeed` is only for
 * `approach`; it must not replace the profile's normal approach speed.
 */
export type DirtFlickIntent = 'defer' | 'wait' | 'throw' | 'approach' | 'attack';
export type DirtFlickMode = 'idle' | 'awaiting' | 'pursue';
export type DirtFlickPhase = 'countdown' | 'fight' | 'pause' | 'ending' | 'transition';
export type DirtFlickOutcomeKind = 'face' | 'body' | 'blocked' | 'miss';

export interface DirtFlickOutcome {
  id: string;
  owner: 'self' | 'other';
  kind: DirtFlickOutcomeKind;
  /** Remaining face-stun seconds. Zero unless this is an active face hit. */
  remaining: number;
}

export interface DirtFlickObservation {
  time: number;
  distance: number;
  /** Sign from the worker toward the current opponent. A change is a side switch. */
  facingSign: 1 | -1;
  opponentWaiting: boolean;
  opponentRetreating: boolean;
  /** False in stun, startup, recovery, or while a hitstop/hurt reaction owns the body. */
  selfCanAct: boolean;
  ownProjectileAlive: boolean;
  phase: DirtFlickPhase;
  hpPhase: 1 | 2 | 3;
  threatened: boolean;
  wallBlocksApproach: boolean;
  targetVisible: boolean;
  outcome: DirtFlickOutcome | null;
}

export interface DirtFlickMemory {
  cooldownUntil: number;
  consumedOutcomeId: string | null;
  mode: DirtFlickMode;
  pursueUntil: number;
  opportunities: number;
  confirms: number;
  windowLatched: boolean;
  facingSign: 1 | -1;
  hpPhase: 1 | 2 | 3;
}

export interface DirtFlickDecision {
  intent: DirtFlickIntent;
  approachSpeed: number;
  memory: DirtFlickMemory;
}

export function initialDirtFlickMemory(facingSign: 1 | -1 = 1, hpPhase: 1 | 2 | 3 = 1): DirtFlickMemory {
  return {
    cooldownUntil: 0, consumedOutcomeId: null, mode: 'idle', pursueUntil: 0, opportunities: 0, confirms: 0,
    windowLatched: false, facingSign, hpPhase,
  };
}

function scrub(memory: DirtFlickMemory, observation: DirtFlickObservation): DirtFlickMemory {
  return {
    ...memory, mode: 'idle', pursueUntil: 0, confirms: 0, windowLatched: false,
    facingSign: observation.facingSign, hpPhase: observation.hpPhase,
  };
}

function decide(intent: DirtFlickIntent, approachSpeed: number, memory: DirtFlickMemory): DirtFlickDecision {
  return { intent, approachSpeed: intent === 'approach' ? approachSpeed : 0, memory };
}

function consume(memory: DirtFlickMemory, observation: DirtFlickObservation): DirtFlickMemory {
  const outcome = observation.outcome;
  const consumedOutcomeId = outcome && outcome.owner === 'self' ? outcome.id : memory.consumedOutcomeId;
  return { ...scrub(memory, observation), consumedOutcomeId };
}

export function decideDirtFlick(
  params: DirtFlickPolicyParams,
  observation: DirtFlickObservation,
  previous: DirtFlickMemory,
): DirtFlickDecision {
  const interrupted = !observation.targetVisible || observation.threatened || observation.phase !== 'fight'
    || observation.facingSign !== previous.facingSign || observation.hpPhase !== previous.hpPhase;
  if (interrupted) return decide('defer', params.approachSpeed, scrub(previous, observation));

  if (previous.mode === 'pursue') {
    const open = observation.selfCanAct && !observation.wallBlocksApproach
      && observation.time < previous.pursueUntil
      && observation.outcome?.owner === 'self' && observation.outcome.kind === 'face'
      && observation.outcome.remaining > 0 && observation.outcome.id === previous.consumedOutcomeId;
    if (!open) return decide('defer', params.approachSpeed, consume(previous, observation));
    if (observation.distance > params.engageRange) return decide('approach', params.approachSpeed, previous);
    return decide('attack', params.approachSpeed, previous);
  }

  const outcome = observation.outcome;
  const ownFresh = !!outcome && outcome.owner === 'self' && outcome.id !== previous.consumedOutcomeId;
  if (previous.mode === 'awaiting' || ownFresh) {
    if (ownFresh && outcome.kind === 'face' && outcome.remaining > 0) {
      const memory: DirtFlickMemory = {
        ...previous, mode: 'pursue', consumedOutcomeId: outcome.id, pursueUntil: observation.time + outcome.remaining,
        confirms: 0, windowLatched: false,
      };
      if (!observation.selfCanAct || observation.wallBlocksApproach) return decide('defer', params.approachSpeed, scrub(memory, observation));
      if (observation.distance > params.engageRange) return decide('approach', params.approachSpeed, memory);
      return decide('attack', params.approachSpeed, memory);
    }
    if (ownFresh) return decide('defer', params.approachSpeed, consume(previous, observation));
    if (observation.ownProjectileAlive) return decide('wait', params.approachSpeed, previous);
    return decide('defer', params.approachSpeed, scrub(previous, observation));
  }

  const window = observation.selfCanAct && !observation.ownProjectileAlive
    && observation.distance >= params.minRange && observation.distance <= params.maxRange
    && (observation.opponentWaiting || observation.opponentRetreating)
    && observation.time >= previous.cooldownUntil;
  if (!window) {
    return decide('defer', params.approachSpeed, { ...previous, confirms: 0, windowLatched: false });
  }
  if (previous.windowLatched) return decide('defer', params.approachSpeed, previous);
  const confirms = previous.confirms + 1;
  if (confirms < params.confirmObservations) {
    return decide('defer', params.approachSpeed, { ...previous, confirms });
  }
  const opportunities = previous.opportunities + 1;
  const memory: DirtFlickMemory = { ...previous, confirms: 0, windowLatched: true, opportunities };
  if (opportunities % params.throwEvery !== 0) return decide('defer', params.approachSpeed, memory);
  return decide('throw', params.approachSpeed, { ...memory, mode: 'awaiting', cooldownUntil: observation.time + params.cooldown });
}
