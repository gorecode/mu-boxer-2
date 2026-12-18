import { combatData, freeze, type DogSummonTuning } from './combat-data.ts';
/** The two existing levels; the Worker's personality and the approved HP phases are shared by both. */
export type Difficulty = 'warmup' | 'street';

/**
 * Readable Warmup call timing of the story CPU's shepherd (#713). Only the
 * visible fingers-to-lips cue and the dog's run speed differ: the whistle keeps
 * its committed 160 ms boundary, Street keeps the base catalog schedule, and a
 * human caller keeps the base schedule on both difficulties.
 */
export interface DogCallTimingOverride {
  /** Seconds the visible turn to camera holds before the whistle. */
  turn: number;
  /** Dog run speed in px/s from the screen edge; slower widens entry-to-contact. */
  runSpeed: number;
}

/**
 * Readable Warmup gun timing of the story CPU (#712). The aimed pose holds
 * before the shared release, and the committed cooldown after either aim is
 * longer. Street and every human shot keep the catalog release and the 2.2 s wait.
 */
export interface ShotPressureOverride {
  /** Extra seconds the aimed cel holds before the catalog release. */
  aimHold: number;
  /** Seconds after a committed release before either aim may start again. */
  recover: number;
  /**
   * Combat seconds the seat's own shepherd keeps either aim waiting after it
   * starts leaving (#825). While the call, the run, the snap or the hold is
   * live the wait is total; the leaving tail is the readable gap.
   */
  afterDog: number;
}

/**
 * Pacing contract of the named Animator CPU (#899) for one difficulty, calibrated
 * for Warmup and Street (#902). Every timing is combat time in seconds: paused
 * and hitstop steps never spend it.
 * The profile is shared by both supported CPU seats and every session that
 * selects the difficulty — Story, PvCPU and active CPU Practice.
 */
export interface AnimatorPacingProfile {
  /** Combat seconds from the first public cue of an eligible threat episode to the earliest response decision. */
  cueReactionDelay: number;
  /** Every Nth decided episode deliberately skips its defensive response (reactive guard, stance answer or punish). */
  responseSkipEvery: number;
  /** Combat seconds of neutral wait charged when an offensive action completes or is interrupted. */
  neutralGap: number;
  /** Maximum accepted new offensive starts per pressure burst before the yield. */
  burstMax: number;
  /** Combat seconds of player-actionable yield charged at the end of a full burst; never shorter than `neutralGap`. */
  burstYield: number;
  /** Data-driven weights of the shared weighted offensive decision (#931). */
  offense: AnimatorOffenseWeights;
}

/**
 * The starting weight set of the shared weighted offensive decision (#931), per
 * route role plus the walk approach. The recency penalty charges each earlier
 * committed attack of the same family inside the window and is bounded: the
 * drawn weight never falls below a quarter of the base, so a penalized choice
 * stays in the draw. The approach timeout bounds one committed walk-in in
 * combat seconds; paused and hitstop steps spend none of it.
 */
export interface AnimatorOffenseWeights {
  /** The long-range brick setup. */
  rangedSetup: number;
  /** The advancing openers: claw pounce, high kick, Air Wheel, forward hop dart. */
  opening: number;
  /** The close-band attacks: swipes, both Light bites, the rising hop snap. */
  close: number;
  /** The decided crouch-stance answers: crouching bite and crouch kick. */
  stanceAnswer: number;
  /** The finite walk-in approach that closes on foot into a valid attack band. */
  approach: number;
  /** Weight charged per earlier committed attack of the same family inside the window. */
  recencyPenalty: number;
  /** How many of the last committed attack families carry the recency penalty. */
  recencyWindow: number;
  /** Combat seconds one committed approach may run before a fresh decision. */
  approachTimeout: number;
  /**
   * The bounded outcome feedback of the same decision (#932): how a small
   * round-local history of resolved offensive attempts reweights the draw.
   * Comparable guards on one family in one setup lower the family's drawn
   * weight after `guardAfter` samples; comparable contactless whiffs lower it
   * mildly after `whiffAfter`; repeated comparable clean hits raise it
   * modestly after `hitAfter`. Every multiplier is applied through the
   * selection surface's clamp, so no candidate ever leaves the draw, and the
   * independent recency penalty, response window and burst budget still apply.
   */
  feedback: AnimatorOutcomeFeedback;
}

/**
 * The bounded outcome feedback of the shared weighted offensive decision
 * (#932): how a small round-local history of resolved offensive attempts
 * reweights the same draw. Comparable guards on one family in one setup lower
 * the family's drawn weight after `guardAfter` samples; comparable
 * contactless whiffs lower it mildly after `whiffAfter`; repeated comparable
 * clean hits raise it modestly after `hitAfter`. Every multiplier is applied
 * through the selection surface's clamp, so no candidate ever leaves the
 * draw, and the independent recency penalty, response window and burst budget
 * still apply.
 */
export interface AnimatorOutcomeFeedback {
  /** Resolved attempts kept in the round-local history; older evidence leaves with it. */
  history: number;
  /** Comparable guarded starts before the family's drawn weight is lowered. */
  guardAfter: number;
  /** Multiplier step charged per guard sample from the threshold. */
  guardStep: number;
  /** Comparable clean hits before the family's drawn weight rises modestly. */
  hitAfter: number;
  /** The bounded multiplier applied once the hit threshold is reached. */
  hitBonus: number;
  /** Comparable contactless whiffs before the family's drawn weight is lowered mildly. */
  whiffAfter: number;
  /** Multiplier step charged per whiff sample from the threshold. */
  whiffStep: number;
}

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
  /**
   * Warmup-only readable timing of the story CPU's shepherd call (#713). Absent
   * on Street and on every human caller, which keep the base catalog schedule.
   */
  dogSummon?: DogCallTimingOverride;
  /**
   * Warmup-only readable timing of the story CPU's gun (#712). Absent on Street
   * and on every human shot, which keep the catalog release and shared wait.
   */
  shot?: ShotPressureOverride;
  /** Observation and attack pacing of the named Animator CPU (#899); the first policy consuming this contract. */
  animator: AnimatorPacingProfile;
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

/** One call timeline per difficulty with its Warmup override laid over the base catalog. */
const dogCallTimelines = Object.fromEntries((Object.keys(difficultyProfiles) as Difficulty[]).map(id => {
  const override = difficultyProfiles[id].dogSummon;
  return [id, override ? freeze({ ...combatData.dogSummon, turn: override.turn, runSpeed: override.runSpeed }) : combatData.dogSummon];
})) as Record<Difficulty, DogSummonTuning>;

/**
 * The shepherd call timeline of one caller (#713): the Warmup profile applies to
 * the story CPU only, so a human call and every Street call keep the base schedule.
 */
export function dogCallTiming(difficulty: Difficulty, cpuCaller: boolean): DogSummonTuning {
  return cpuCaller ? dogCallTimelines[difficulty] : combatData.dogSummon;
}

/** Catalog gun timing: the release boundary and the committed wait shared by both aims. */
export interface ShotPressure { aimHold: number; recover: number }

/**
 * The gun timeline of one shooter (#712). The Warmup profile applies to the story
 * CPU only, so a human shot and every Street shot keep the catalog release and wait.
 * Both aims read this one pair: swapping aims cannot skip the hold or the wait.
 */
export function shotPressure(difficulty: Difficulty, cpuShooter: boolean): ShotPressure {
  const base = { aimHold: 0, recover: combatData.cooldowns.shot };
  if (!cpuShooter) return base;
  const override = difficultyProfiles[difficulty].shot;
  return override ? { aimHold: override.aimHold, recover: override.recover } : base;
}

/**
 * The readable Warmup spacing between the story CPU's own shepherd and either
 * gun aim (#825). A human seat and every Street seat keep 0: the gun never
 * waits for the dog. Both rules of the spacing read this one value — the total
 * wait while the shepherd attacks and the leaving tail the Boxer gets.
 */
export function dogGunGap(difficulty: Difficulty, cpuSeat: boolean): number {
  if (!cpuSeat) return 0;
  const override = difficultyProfiles[difficulty].shot;
  return override ? override.afterDog : 0;
}
