import type { VoluntaryAbility } from './abilities.ts';
import type { CombatContext } from './context.ts';
import { CPU_POLICY_KEYS, type CpuPolicyKey } from './cpu-policy-keys.ts';
import { FIGHTERS, fighterScoringGrants, type FighterRegistry } from './fighters.ts';
import type { CharacterId, ControllerKind, Seat } from './types.ts';
import { WORKER_POLICY_ABILITIES, WorkerBrain } from './worker-brain.ts';
import { OFFICER_POLICY_ABILITIES, OfficerBrain } from './officer-brain.ts';

/**
 * The CPU policy layer (#510): the narrow contract every AI seat implements and
 * the named policy table the descriptor registry points at. A descriptor names
 * its policy by key; the generic neutral policy below is the safe default for
 * every descriptor without one, so any registered fighter is valid in a CPU
 * seat even while it owns no brain of its own. Every policy is built for one
 * seat (#544): it acts on that seat's fighter through that seat's grants, so
 * the same key serves either seat wherever the brain supports it.
 */
export interface CpuPolicy {
  step(dt: number): void;
}

/** Requesting a named policy the table does not declare is an authoring error, never a fallback. */
export class UnknownCpuPolicyError extends Error {}

/**
 * A named policy asked to drive a seat it does not declare (#544): the table
 * states which seats each brain owns, so an unsupported pairing is a named
 * error at seat construction instead of a brain steering the other seat.
 */
export class UnsupportedCpuSeatError extends Error {}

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
  readonly seat: Seat;
  constructor(context: CombatContext, seat: Seat) { this.context = context; this.seat = seat; }
  step(): void {
    // Read-only decision input, like every other policy: the neutral seat acts by no one.
    this.context.abilities.available(this.context.state, this.seat);
  }
}

type CpuPolicyFactory = (context: CombatContext, seat: Seat) => CpuPolicy;
interface PolicyEntry {
  readonly seats: readonly Seat[];
  /** The voluntary abilities this policy can request for a seat; the tied-round rule reads it (#626). */
  readonly abilities: readonly VoluntaryAbility[];
  readonly create: CpuPolicyFactory;
}

/**
 * The named policy table, typed by the shared key list: a key without a factory
 * fails the type. Each entry declares the seats its brain drives: the Officer
 * policy reads its own seat's body, magazine and walk grant, while the Worker
 * policy owns the single AI brain block of the fight state and the p2 hit-memory
 * hooks, so it stays a p2 policy until that state becomes per-seat.
 */
const FACTORIES: Readonly<Record<CpuPolicyKey, PolicyEntry>> = {
  worker: { seats: ['p2'], abilities: WORKER_POLICY_ABILITIES, create: context => new WorkerBrain(context) },
  officer: { seats: ['p1', 'p2'], abilities: OFFICER_POLICY_ABILITIES, create: (context, seat) => new OfficerBrain(context, seat) },
};
/** Own keys only: an inherited name (`constructor`, `toString`, `__proto__`) resolves to no policy. */
const POLICIES = new Map<string, PolicyEntry>(Object.entries(FACTORIES));

/**
 * The voluntary abilities a named policy can request for one seat (#626); the
 * generic neutral default and a policy that does not drive the seat request
 * nothing. This is the policy's own declaration, not a per-character table.
 */
export function policyAbilities(key: string | undefined, seat: Seat): readonly VoluntaryAbility[] {
  if (key === undefined) return [];
  const entry = POLICIES.get(key);
  return entry && entry.seats.includes(seat) ? entry.abilities : [];
}

/**
 * Whether a seat can still score under its active controller (#537, #626): a
 * human seat answers the character's scoring grants, while a CPU seat scores
 * only through an ability its own policy can request for that seat, intersected
 * with the character's grants. The neutral default requests nothing.
 */
export function seatCanScore(id: CharacterId, seat: Seat, controller: ControllerKind, source: FighterRegistry = FIGHTERS): boolean {
  const scoring = fighterScoringGrants(id, source);
  if (controller === 'human') return scoring.length > 0;
  const reachable = policyAbilities(source.descriptor(id).policy, seat);
  return scoring.some(ability => reachable.includes(ability));
}

/** The registered policy keys; descriptor authoring validates its `policy` reference against them. */
export function cpuPolicyKeys(): readonly string[] { return CPU_POLICY_KEYS; }

/**
 * Creates the named policy of a descriptor for one seat; an unknown key and a
 * seat the brain does not drive are both named errors, never a fallback.
 */
export function createCpuPolicy(key: string, context: CombatContext, seat: Seat): CpuPolicy {
  const entry = POLICIES.get(key);
  if (!entry) throw new UnknownCpuPolicyError(`Unknown CPU policy ${JSON.stringify(key)}: the policy table declares ${cpuPolicyKeys().join(', ')}`);
  if (!entry.seats.includes(seat)) {
    throw new UnsupportedCpuSeatError(`CPU policy ${JSON.stringify(key)} drives seat ${entry.seats.join(', ')}; it does not drive seat ${JSON.stringify(seat)}`);
  }
  return entry.create(context, seat);
}
