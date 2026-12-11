import type { CombatContext } from './context.ts';
import { CPU_POLICY_KEYS, type CpuPolicyKey } from './cpu-policy-keys.ts';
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
 * The generic neutral CPU policy. Outside training it starts nothing: it reads
 * its available set and stays idle, while the passive components still process
 * damage, hitstop, displacement, HP and the round result on the ordinary path.
 * Training dummy seats never reach it — the session applies the shared dummy
 * recipe there (#513) — so a policy-less fighter is a valid quiet, guard or
 * after-hit dummy and a valid, always-idle CPU opponent.
 */
export class NeutralCpuPolicy implements CpuPolicy {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }
  step(): void {
    // Read-only decision input, like every other policy: the neutral seat acts by no one.
    this.context.abilities.available(this.context.state, 'p2');
  }
}

type CpuPolicyFactory = (context: CombatContext) => CpuPolicy;

/** The named policy table, typed by the shared key list: a key without a factory fails the type. */
const FACTORIES: Readonly<Record<CpuPolicyKey, CpuPolicyFactory>> = {
  worker: context => new WorkerBrain(context),
  officer: context => new OfficerBrain(context),
};
/** Own keys only: an inherited name (`constructor`, `toString`, `__proto__`) resolves to no policy. */
const POLICIES = new Map<string, CpuPolicyFactory>(Object.entries(FACTORIES));

/** The registered policy keys; descriptor authoring validates its `policy` reference against them. */
export function cpuPolicyKeys(): readonly string[] { return CPU_POLICY_KEYS; }

/** Creates the named policy of a descriptor; an unknown key is a named error. */
export function createCpuPolicy(key: string, context: CombatContext): CpuPolicy {
  const create = POLICIES.get(key);
  if (!create) throw new UnknownCpuPolicyError(`Unknown CPU policy ${JSON.stringify(key)}: the policy table declares ${cpuPolicyKeys().join(', ')}`);
  return create(context);
}
