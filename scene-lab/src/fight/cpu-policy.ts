import type { VoluntaryAbility } from './abilities.ts';
import type { CombatContext } from './context.ts';
import { observeExchange } from './cpu-tactics.ts';
import { CPU_POLICY_KEYS, type CpuPolicyKey } from './cpu-policy-keys.ts';
import { fighterScoringGrants, type FighterRegistry } from './fighters.ts';
import type { CharacterId, ControllerKind, Seat } from './types.ts';
import { WORKER_POLICY_PATHS, WorkerBrain } from './worker-brain.ts';
import { OFFICER_POLICY_PATHS, OfficerBrain } from './officer-brain.ts';
import { ANIMATOR_POLICY_PATHS, AnimatorBrain } from './animator-brain.ts';
import { SLIDER_POLICY_PATHS, SliderBrain } from './slider-brain.ts';
import { BANDIT_POLICY_PATHS, BanditBrain } from './bandit-brain.ts';
import { GRANDMA_POLICY_PATHS, GrandmaBrain } from './grandma-brain.ts';
import { ANGELIKA_POLICY_PATHS, AngelikaBrain } from './angelika-brain.ts';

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
/**
 * One route from neutral to a voluntary request: the brain reaches the last
 * ability only while every grant on the path is owned. A linked follow-up
 * therefore needs its landed starter and a crouching clip its held-crouch
 * entry; a single-entry path starts from neutral (#626, #709).
 */
export type PolicyPath = readonly VoluntaryAbility[];
interface PolicyEntry {
  readonly seats: readonly Seat[];
  /** The request paths this policy can take for a seat; the tied-round rule reads them (#626, #709). */
  readonly paths: readonly PolicyPath[];
  readonly create: CpuPolicyFactory;
}

/**
 * The named policy table, typed by the shared key list: a key without a factory
 * fails the type. Each entry declares the seats its brain drives: the Officer
 * policy reads its own seat's body, magazine and walk grant, the Worker
 * policy owns the single AI brain block of the fight state and the p2 hit-memory
 * hooks, so it stays a p2 policy until that state becomes per-seat, and the
 * Animator policy reads its own seat's body and grants in either seat (#857).
 */
const FACTORIES: Readonly<Record<CpuPolicyKey, PolicyEntry>> = {
  worker: { seats: ['p2'], paths: WORKER_POLICY_PATHS, create: context => new WorkerBrain(context) },
  officer: { seats: ['p1', 'p2'], paths: OFFICER_POLICY_PATHS, create: (context, seat) => new OfficerBrain(context, seat) },
  animator: { seats: ['p1', 'p2'], paths: ANIMATOR_POLICY_PATHS, create: (context, seat) => new AnimatorBrain(context, seat) },
  slider: { seats: ['p1', 'p2'], paths: SLIDER_POLICY_PATHS, create: (context, seat) => new SliderBrain(context, seat) },
  bandit: { seats: ['p1', 'p2'], paths: BANDIT_POLICY_PATHS, create: (context, seat) => new BanditBrain(context, seat) },
  grandma: { seats: ['p1', 'p2'], paths: GRANDMA_POLICY_PATHS, create: (context, seat) => new GrandmaBrain(context, seat) },
  angelika: { seats: ['p1', 'p2'], paths: ANGELIKA_POLICY_PATHS, create: (context, seat) => new AngelikaBrain(context, seat) },
};
/** Own keys only: an inherited name (`constructor`, `toString`, `__proto__`) resolves to no policy. */
const POLICIES = new Map<string, PolicyEntry>(Object.entries(FACTORIES));

/** Whether a descriptor's named policy drives one seat; the absent neutral default drives both. */
export function cpuPolicyDrivesSeat(key: string | undefined, seat: Seat): boolean {
  if (key === undefined) return true;
  const entry = POLICIES.get(key);
  return entry !== undefined && entry.seats.includes(seat);
}

/**
 * The request paths a named policy can take for one seat; the generic neutral
 * default and a policy that does not drive the seat request nothing. This is
 * the policy's own declaration, not a per-character table.
 */
export function policyPaths(key: string | undefined, seat: Seat): readonly PolicyPath[] {
  if (key === undefined) return [];
  const entry = POLICIES.get(key);
  return entry && entry.seats.includes(seat) ? entry.paths : [];
}

/**
 * The voluntary abilities a named policy can request for one seat (#626),
 * derived from its declared paths; the generic neutral default and a policy
 * that does not drive the seat request nothing.
 */
export function policyAbilities(key: string | undefined, seat: Seat): readonly VoluntaryAbility[] {
  return [...new Set(policyPaths(key, seat).flat())];
}

/**
 * Whether a seat can still score under its active controller (#537, #626): a
 * human seat answers the character's scoring grants, while a CPU seat scores
 * only through a path its own policy can take for that seat, with every grant
 * the path needs owned. A lone follow-up or crouching clip whose starter or
 * stance grant is missing is no path over the round (#709). The neutral
 * default requests nothing.
 */
export function seatCanScore(id: CharacterId, seat: Seat, controller: ControllerKind, source: FighterRegistry): boolean {
  const scoring = fighterScoringGrants(id, source);
  if (controller === 'human') return scoring.length > 0;
  const descriptor = source.descriptor(id);
  const granted = new Set<VoluntaryAbility>(descriptor.grants);
  return policyPaths(descriptor.policy, seat).some(path =>
    path.some(ability => scoring.includes(ability)) && path.every(ability => granted.has(ability)));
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
  const brain = entry.create(context, seat);
  return {
    step(dt) {
      observeExchange(context.state, seat, key as CpuPolicyKey);
      brain.step(dt);
    },
  };
}
