import type { CombatContext } from './context.ts';
import { moves } from './moves.ts';
import { WorkerBrain } from './worker-brain.ts';
import { OfficerBrain } from './officer-brain.ts';

/**
 * The CPU policy layer (#510): the narrow contract every AI seat implements and
 * the named policy table the descriptor registry points at. A descriptor names
 * its policy by key; the generic neutral policy below is the safe default for
 * every descriptor without one, so any registered fighter is valid in a CPU
 * seat even while it owns no brain of its own.
 */
export interface CpuPolicy {
  step(dt: number): void;
}

/** Requesting a named policy the table does not declare is an authoring error, never a fallback. */
export class UnknownCpuPolicyError extends Error {}

/**
 * The generic neutral CPU policy. Within training it plays the safe dummy
 * default every seat always had: the guard and after-hit modes hold the block
 * behind the seat's own block capability, a low incoming attack crouches under
 * the guard where the character owns a crouch, and idle does nothing. Outside
 * training it starts nothing: it reads its available set and stays idle, while
 * the passive components still process damage, hitstop, displacement, HP and
 * the round result on the ordinary path.
 */
export class NeutralCpuPolicy implements CpuPolicy {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  step(): void {
    const s = this.context.state, w = s.worker, gate = this.context.abilities;
    if (s.training.enabled && s.training.dummy !== 'cpu') {
      const guard = s.training.dummy === 'guard' || s.training.dummy === 'after-hit' && s.training.firstHit;
      w.blocking = guard && gate.declares(s.match.p2, 'block');
      w.crouch = w.blocking && !!s.player.action && moves[s.player.action.kind].level === 'low' && gate.declares(s.match.p2, 'crouch');
    }
    // Read-only decision input, like every other policy: the neutral seat acts by no one.
    gate.available(s, 'p2');
  }
}

const POLICIES: Readonly<Record<string, (context: CombatContext) => CpuPolicy>> = {
  worker: context => new WorkerBrain(context),
  officer: context => new OfficerBrain(context),
};

/** The registered policy keys; descriptor authoring validates its `policy` reference against them. */
export function cpuPolicyKeys(): readonly string[] { return Object.keys(POLICIES); }

/** Creates the named policy of a descriptor; an unknown key is a named error. */
export function createCpuPolicy(key: string, context: CombatContext): CpuPolicy {
  const create = POLICIES[key];
  if (!create) throw new UnknownCpuPolicyError(`Unknown CPU policy ${JSON.stringify(key)}: the policy table declares ${cpuPolicyKeys().join(', ')}`);
  return create(context);
}
