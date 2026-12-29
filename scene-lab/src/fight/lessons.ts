import { type Attack, type Fight, type FightView, type FightEvent, FightSession } from './model.ts';
import { combatData } from './combat-data.ts';
import { FIGHTERS, fighterCanScore, type FighterRegistry, type VoluntaryAbility } from './fighters.ts';
import { createFightState } from './state.ts';
import { moves } from './moves.ts';
import { STEP_SECONDS } from './time.ts';
import type { CharacterId } from './types.ts';

/**
 * Runtime-safe lesson evaluator for the practice page. It watches the real
 * fight event stream and fighter state; it never sets success directly.
 * Browser-only modules and the Playwright/Node test Judge stay out of this file.
 */
export type LessonId = 'combo' | 'mixed' | 'ram' | 'lowHigh' | 'punish' | 'heelSwap';
export type LessonState = 'running' | 'success' | 'failure';
/** The four causes a lesson may report; an unknown cause stays a neutral retry. */
export type LessonFailure = 'command' | 'distance' | 'block' | 'time';
export type LessonCode =
  | 'wrong-command' | 'wrong-technique' | 'whiff' | 'opponent-blocked' | 'blocked-thrust' | 'taken'
  | 'guard-missed' | 'out-of-range' | 'series-broken' | 'early-window' | 'late-window' | 'wakeup';
export interface LessonProgress {
  state: LessonState;
  reason?: LessonFailure;
  code?: LessonCode;
  step: number;
  total: number;
}
/** What the evaluator knew at the failing point; it never changes the verdict. */
export interface LessonDiagnosis {
  /** The move the attempt required, or a guard/wait/recovery-window requirement. */
  expected?: Attack | 'guard' | 'wait' | 'window';
  /** The move the attempt actually recognized. */
  recognized?: Attack;
  /** Guard level a blocked strike demanded. */
  guard?: 'crouch' | 'stand';
}
export interface LessonWorkerScript {
  /** Simulation seconds before the scripted attack starts. */
  at: number;
  kind: Attack;
}
export interface LessonDefinition {
  id: LessonId;
  /** Distance staged between the fighters for the exercise. */
  gap: number;
  /** Per-exchange threat of the scripted defenses; it repeats after recovery. */
  worker?: LessonWorkerScript;
  /**
   * Actor prerequisites (#513): the abilities the exercise judges by name must
   * sit in the trainee seat, and a scripted threat needs a dummy that owns the
   * kind. An exercise whose actors cannot stage it is not offered, and the
   * missing capabilities explain why.
   */
  trainee?: readonly VoluntaryAbility[];
  /** The trainee needs any scoring attack; the recovery window judges whatever strike lands. */
  traineeScoring?: boolean;
}
export const lessonIds: readonly LessonId[] = ['combo', 'mixed', 'ram', 'lowHigh', 'punish', 'heelSwap'];
/** The two finite ground series the practice asks for, read from the recipes the fight executes. */
const recipeMoves = (id: string): readonly Attack[] => {
  const recipe = combatData.commands.combo.recipes.find(candidate => candidate.id === id);
  if (!recipe) throw new RangeError(`Нет рецепта ${id} в данных боя.`);
  return recipe.moves;
};
export const lessonSeries: Partial<Record<LessonId, readonly Attack[]>> = {
  combo: recipeMoves('jab-cross-heavy'),
  mixed: recipeMoves('jab-cross-lead-rear'),
};
export const lessons: Record<LessonId, LessonDefinition> = {
  combo: { id: 'combo', gap: 230, trainee: ['jab', 'cross', 'heavy'] },
  mixed: { id: 'mixed', gap: 230, trainee: ['jab', 'cross', 'leadKick', 'rearKick'] },
  ram: { id: 'ram', gap: 450, trainee: ['ram'] },
  lowHigh: { id: 'lowHigh', gap: 300, worker: { at: 1.2, kind: 'lowHigh' }, trainee: ['block', 'crouch'] },
  punish: { id: 'punish', gap: 720, worker: { at: 1.2, kind: 'thrust' }, traineeScoring: true },
  heelSwap: { id: 'heelSwap', gap: 350, trainee: ['heelSlide', 'ram'] },
};

/** The fighters an exercise stages: the trainee seat and the dummy seat (#513). */
export interface LessonActors { player: CharacterId; dummy: CharacterId }
/** The authored staging of every exercise: the story pair the copy and examples were checked against. */
export const LESSON_ACTORS: LessonActors = { player: 'boxer', dummy: 'worker' };
/** One capability an exercise needs and its staging does not provide. */
export interface MissingLessonCapability { seat: 'player' | 'dummy'; ability: VoluntaryAbility | 'scoring' }

/** The scripted threat rides the dummy seat: only a dummy owning the kind stages the exercise. */
const dummyThreatAbility = (id: LessonId): VoluntaryAbility | null => {
  const kind = lessons[id].worker?.kind;
  return kind ? kind as VoluntaryAbility : null;
};

/**
 * The exercise's actor prerequisites against a staging pair: the trainee's
 * named moves, its scoring ability where the exercise judges any strike, and
 * the dummy's scripted threat. An empty result stages; a non-empty one names
 * exactly what the pair is missing.
 */
export function lessonMissingCapabilities(id: LessonId, actors: LessonActors, source: FighterRegistry = FIGHTERS): readonly MissingLessonCapability[] {
  const definition = lessons[id];
  const missing: MissingLessonCapability[] = [];
  const trainee = source.descriptor(actors.player).grants;
  for (const ability of definition.trainee ?? []) {
    if (!trainee.includes(ability)) missing.push({ seat: 'player', ability });
  }
  if (definition.traineeScoring && !fighterCanScore(actors.player, source)) missing.push({ seat: 'player', ability: 'scoring' });
  const threat = dummyThreatAbility(id);
  if (threat && !source.descriptor(actors.dummy).grants.includes(threat)) missing.push({ seat: 'dummy', ability: threat });
  return missing;
}

/** Whether the pair can stage the exercise at all. */
export function lessonEligible(id: LessonId, actors: LessonActors, source: FighterRegistry = FIGHTERS): boolean {
  return lessonMissingCapabilities(id, actors, source).length === 0;
}

/** Fresh deterministic setup: safe distance and HP, ordinary model, no AI decisions. */
export function prepareLesson(id: LessonId, actors: LessonActors = LESSON_ACTORS, source: FighterRegistry = FIGHTERS): Fight {
  const missing = lessonMissingCapabilities(id, actors, source);
  if (missing.length) {
    const detail = missing.map(entry => `${entry.seat === 'player' ? 'trainee' : 'dummy'} lacks "${entry.ability}"`).join(', ');
    throw new RangeError(`Lesson "${id}" cannot stage this lineup: ${detail}`);
  }
  const fight = createFightState('street', true, {
    p1: actors.player, p2: actors.dummy, controllers: { p1: 'human', p2: 'ai' },
  }, source);
  new FightSession('street', true, fight, undefined, undefined, source);
  fight.phase = 'fighting'; fight.resume = 'fighting'; fight.countdown = 0; fight.time = 0;
  fight.player.x = 600; fight.worker.x = 600 + lessons[id].gap;
  fight.player.facing = 1; fight.worker.facing = -1;
  fight.combo = 0; fight.comboActive = false; fight.hits = 0; fight.blocked = 0;
  fight.training.dummy = 'idle'; fight.training.firstHit = false; fight.training.gap = false;
  return fight;
}

type Action = NonNullable<FightView['player']['action']>;
const hitKey = (event: FightEvent): string => `${event.type}:${event.attack ?? ''}:${event.strike ?? 0}:${event.target}`;

export class LessonAttempt {
  readonly id: LessonId;
  private finished = false;
  private succeeded = false;
  private reason: LessonFailure | undefined;
  private code: LessonCode | undefined;
  private step = 0;
  private inRange = 0;
  private lastAction: Action | null = null;
  private lastWorker: Action | null = null;
  private startedWorker: { kind: Attack; time: number } | null = null;
  private scripted = false;
  /** Absolute simulation second of this exchange's threat; the fresh scenario uses the lesson default. */
  private readonly threatAt: number | undefined;
  private slideHit = false;
  private thrustSeen = false;
  private playerActed = false;
  private expired = false;
  private seen = new Set<string>();
  private cause: LessonDiagnosis | undefined;

  constructor(id: LessonId, threatAt?: number) { this.id = id; this.threatAt = threatAt; }

  get definition(): LessonDefinition { return lessons[this.id]; }

  /** Failed attempt only; the pass algorithm stays untouched by this view. */
  get diagnosis(): LessonDiagnosis | undefined { return this.finished && !this.succeeded ? this.cause : undefined; }

  get progress(): LessonProgress {
    return { state: this.succeeded ? 'success' : this.finished ? 'failure' : 'running', reason: this.reason, code: this.code, step: this.step, total: this.total() };
  }

  get done(): boolean { return this.finished; }
  /** The scripted window passed with no player action; re-arm without a failure hint. */
  get exhausted(): boolean { return this.expired; }

  private total(): number {
    const series = lessonSeries[this.id];
    if (series) return series.length;
    return this.id === 'lowHigh' || this.id === 'ram' || this.id === 'heelSwap' ? 2 : 1;
  }

  /** Starts the harness-only Worker scenario and snapshots its action before the model step. */
  beforeStep(fight: Fight): void {
    if (this.finished || fight.phase !== 'fighting') return;
    const script = this.definition.worker;
    const due = this.threatAt ?? script?.at ?? 0;
    if (script && !this.scripted && fight.time >= due && !fight.worker.action && fight.worker.stun <= 0 && !fight.worker.reaction) {
      fight.worker.blocking = false; fight.worker.crouch = false; fight.worker.velocity = 0;
      fight.worker.action = { kind: script.kind, time: 0, connected: false };
      this.scripted = true;
      if (script.kind === 'thrust') this.thrustSeen = true;
    }
    this.startedWorker = fight.worker.action ? { kind: fight.worker.action.kind, time: fight.worker.action.time } : null;
  }

  /** Reads the post-step state and event stream; a second call in the same attempt is a no-op. */
  observe(fight: FightView, events: readonly FightEvent[]): LessonProgress {
    if (this.finished || fight.phase !== 'fighting') return this.progress;
    const action = fight.player.action;
    for (const event of events) { this.event(event, fight); if (this.finished) break; }
    if (!this.finished && this.lastAction && this.lastAction !== action) this.end(this.lastAction);
    if (!this.finished && action && action !== this.lastAction) this.start(action.kind, fight);
    if (!this.finished && this.lastWorker?.kind === 'lowHigh' && fight.worker.action?.kind !== 'lowHigh') this.workerEnd('lowHigh');
    if (!this.finished && this.lastWorker?.kind === 'thrust' && fight.worker.action?.kind !== 'thrust') this.workerEnd('thrust');
    this.lastAction = fight.player.action;
    this.lastWorker = fight.worker.action;
    return this.progress;
  }

  private start(kind: Attack, fight: FightView): void {
    this.playerActed = true;
    const series = lessonSeries[this.id];
    if (series) {
      if (kind !== series[this.step]) this.fail('command', 'wrong-command', { expected: series[this.step], recognized: kind });
    } else if (this.id === 'ram') {
      if (kind !== 'ram') this.fail('command', 'wrong-command', { expected: 'ram', recognized: kind });
    } else if (this.id === 'lowHigh') {
      this.fail('command', 'wrong-command', { expected: 'guard', recognized: kind });
    } else if (this.id === 'heelSwap') {
      if (!this.slideHit) { if (kind !== 'heelSlide') this.fail('command', 'wrong-command', { expected: 'heelSlide', recognized: kind }); }
      else if (kind !== 'ram') this.fail('command', 'wrong-command', { expected: 'ram', recognized: kind });
      else if (fight.worker.reaction === 'down' || fight.worker.stun > 0 || fight.transfer) this.fail('time', 'wakeup', { expected: 'wait', recognized: 'ram' });
    }
  }

  private event(event: FightEvent, fight: FightView): void {
    const key = hitKey(event);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const series = lessonSeries[this.id];
    if (series) this.series(event, fight, series);
    else if (this.id === 'ram') this.ram(event);
    else if (this.id === 'lowHigh') this.guard(event);
    else if (this.id === 'punish') this.punish(event);
    else this.swap(event);
  }

  private series(event: FightEvent, fight: FightView, expected: readonly Attack[]): void {
    const wanted = expected[this.step];
    if (event.type === 'miss' && event.target === 'player' && this.lastAction?.kind === wanted) { this.fail('distance', 'whiff', { recognized: wanted }); return; }
    if (event.target !== 'worker' || !event.attack) return;
    if (event.type === 'block' && event.attack === wanted) { this.fail('block', 'opponent-blocked', { recognized: event.attack }); return; }
    if (event.type !== 'hit') return;
    if (event.attack !== wanted) { this.fail('command', 'wrong-technique', { expected: wanted, recognized: event.attack }); return; }
    if (this.step > 0 && fight.combo < this.step + 1) { this.fail('time', 'series-broken', { expected: wanted, recognized: event.attack }); return; }
    this.step++;
    if (this.step === expected.length) this.succeed();
  }

  private ram(event: FightEvent): void {
    if (event.target === 'player' && event.type === 'miss' && this.lastAction?.kind === 'ram') { this.fail('distance', 'whiff', { recognized: 'ram' }); return; }
    if (event.target !== 'worker' || event.attack !== 'ram') return;
    if (event.type === 'block') { this.fail('block', 'opponent-blocked', { recognized: 'ram' }); return; }
    if (event.type !== 'hit') return;
    this.inRange = Math.max(this.inRange, (event.strike ?? 0) + 1);
    this.step = this.inRange;
    if (this.inRange === 2) this.succeed();
  }

  private guard(event: FightEvent): void {
    if (event.target !== 'player' || event.attack !== 'lowHigh') return;
    if (event.type === 'hit') {
      this.fail('block', 'guard-missed', { guard: (event.strike ?? 0) === 0 ? 'crouch' : 'stand' });
      return;
    }
    if (event.type !== 'block') return;
    this.inRange = Math.max(this.inRange, (event.strike ?? 0) + 1);
    this.step = this.inRange;
    if (this.inRange === 2) this.succeed();
  }

  private punish(event: FightEvent): void {
    if (event.target === 'player' && event.attack === 'thrust' && (event.type === 'hit' || event.type === 'block')) {
      this.fail(event.type === 'block' ? 'block' : 'distance', event.type === 'block' ? 'blocked-thrust' : 'taken', { recognized: 'thrust' });
      return;
    }
    if (event.target !== 'worker' || event.type !== 'hit') return;
    const before = this.startedWorker;
    const total = moves.thrust.windup + moves.thrust.active + moves.thrust.recovery;
    const open = moves.thrust.windup + moves.thrust.active;
    if (before?.kind === 'thrust') {
      const time = before.time + STEP_SECONDS;
      if (time >= open - 1e-9 && time < total - 1e-9) this.succeed();
      else if (time < open) this.fail('time', 'early-window', { expected: 'window', recognized: event.attack });
      else this.fail('time', 'late-window', { expected: 'window', recognized: event.attack });
      return;
    }
    if (this.thrustSeen) this.fail('time', 'late-window', { expected: 'window', recognized: event.attack });
    else this.fail('time', 'early-window', { expected: 'window', recognized: event.attack });
  }

  private swap(event: FightEvent): void {
    if (!this.slideHit) {
      if (event.target === 'player' && event.type === 'miss' && this.lastAction?.kind === 'heelSlide') { this.fail('distance', 'whiff', { recognized: 'heelSlide' }); return; }
      if (event.target !== 'worker' || event.attack !== 'heelSlide') return;
      if (event.type === 'block') { this.fail('block', 'opponent-blocked', { recognized: 'heelSlide' }); return; }
      if (event.type === 'hit') { this.slideHit = true; this.step = 1; }
      return;
    }
    if (event.target === 'player' && event.type === 'miss' && this.lastAction?.kind === 'ram') { this.fail('distance', 'whiff', { recognized: 'ram' }); return; }
    if (event.target !== 'worker' || event.attack !== 'ram') return;
    if (event.type === 'block') { this.fail('block', 'opponent-blocked', { recognized: 'ram' }); return; }
    if (event.type !== 'hit') return;
    this.inRange = Math.max(this.inRange, (event.strike ?? 0) + 1);
    if (this.inRange === 2) { this.step = 2; this.succeed(); }
  }

  private end(action: Action): void {
    if (this.id === 'ram' && action.kind === 'ram' && this.inRange < 2 && !this.done) this.fail('distance', 'whiff', { recognized: 'ram' });
    if (this.id === 'heelSwap' && action.kind === 'ram' && this.inRange < 2 && !this.done) this.fail('distance', 'whiff', { recognized: 'ram' });
    if (this.id === 'heelSwap' && action.kind === 'heelSlide' && !this.slideHit && !this.done) {
      this.fail('distance', 'whiff', { recognized: 'heelSlide' });
    }
  }

  private workerEnd(kind: Attack): void {
    if (this.id === 'lowHigh' && kind === 'lowHigh') this.fail('distance', 'out-of-range');
    // A whiffed threat nobody answered is not a miss: the next threat re-arms silently.
    if (this.id === 'punish' && kind === 'thrust') {
      if (this.playerActed) this.fail('time', 'late-window');
      else this.expired = true;
    }
  }

  private fail(reason: LessonFailure, code: LessonCode, diagnosis?: LessonDiagnosis): void {
    if (this.finished) return;
    this.finished = true; this.succeeded = false; this.reason = reason; this.code = code; this.cause = diagnosis;
  }

  private succeed(): void {
    if (this.finished) return;
    this.finished = true; this.succeeded = true; this.reason = undefined; this.code = undefined;
    this.step = this.total();
  }
}

/** One judged exchange of the continuous session; the fight itself keeps running. */
export interface LessonResult extends LessonProgress {
  diagnosis?: LessonDiagnosis;
  hits: number;
  damage: number;
  maxHp: number;
  /** The same failure just repeated while idle; the page keeps its hint instead of re-announcing. */
  repeat?: boolean;
}

/** The part of the live session the continuous evaluator needs. */
export interface LessonRuntime {
  readonly state: FightView;
  readonly training: {
    beforeLessonStep(attempt: LessonAttempt): void;
    restoreVitals(): void;
    stageExchange(gap: number, openingHand?: Fight['lightHand']): void;
  };
}

/** Natural exchange boundary: no action, contact, reaction, hitstop or transfer in flight. */
export function trainingBoundary(fight: FightView): boolean {
  return fight.phase === 'fighting' && !fight.ending
    && !fight.player.action && !fight.worker.action
    && !fight.player.reaction && !fight.worker.reaction
    && fight.player.stun <= 0 && fight.worker.stun <= 0
    && fight.player.stop <= 0 && fight.worker.stop <= 0
    && fight.hitstop <= 0 && !fight.transfer && !fight.getup.state
    && fight.player.y <= 0 && fight.worker.y <= 0;
}

/** A full guard bar or the training health floor is restored only between exchanges. */
function vitalsSpent(fight: FightView): boolean {
  return fight.player.guard <= 0 || fight.worker.guard <= 0
    || fight.player.hp <= 1 || fight.worker.hp <= 1;
}

/** Seconds of quiet after an exchange before a scripted threat repeats. */
const threatDelay = 0.9;
/** A repeated identical failure stays one readable hint for this long. */
const repeatHintSeconds = 8;

/**
 * Continuous practice: the same LessonAttempt criteria judge each new exchange
 * and re-arm at the next natural boundary. There is no attempt deadline, no
 * failure lock and no host finish; success and failure only produce a result
 * for the non-blocking hint.
 */
export class LessonTrainer {
  readonly id: LessonId;
  private attempt: LessonAttempt;
  private pending = false;
  private successes = 0;
  private failures = 0;
  private last: LessonResult | null = null;
  private lastFailureAt = -Infinity;
  /** Session hits at the start of this exchange; the hint reports only its own contacts. */
  private hitBase = 0;

  constructor(id: LessonId) {
    this.id = id;
    this.attempt = new LessonAttempt(id);
  }

  get progress(): LessonProgress { return this.attempt.progress; }
  get lastResult(): LessonResult | null { return this.last; }
  get tally(): { success: number; failure: number } { return { success: this.successes, failure: this.failures }; }
  /** The completed exchange waits for its natural boundary before the next one is judged. */
  get ready(): boolean { return !this.pending; }

  canRetry(fight: FightView): boolean {
    if (this.pending || !lessonSeries[this.id] || !fight.training.enabled) return false;
    const { state, step, total } = this.attempt.progress;
    const player = fight.player;
    return state === 'running' && step > 0 && step < total && fight.comboTime <= 0 && !fight.comboActive
      && trainingBoundary(fight) && !player.blocking && !player.crouch && !player.walk && !player.dash && player.dodge <= 0
      && !fight.buffered && !fight.comboQueue.length && !fight.dashRequested && !fight.dogRequested
      && !Object.values(fight.held).some(value => value === true);
  }

  retry(runtime: LessonRuntime & { clearInput(): void }): boolean {
    if (!this.canRetry(runtime.state)) return false;
    runtime.clearInput();
    this.rearm(runtime);
    return true;
  }

  private rearm(runtime: LessonRuntime): void {
    const first = lessonSeries[this.id]?.[0];
    runtime.training.stageExchange(lessons[this.id].gap, first === 'jab' || first === 'cross' ? first : undefined);
    runtime.training.restoreVitals();
    this.hitBase = runtime.state.hits;
    this.attempt = new LessonAttempt(this.id, runtime.state.time + threatDelay);
    this.pending = false;
  }

  beforeStep(runtime: LessonRuntime): void {
    if (!this.pending) runtime.training.beforeLessonStep(this.attempt);
  }

  afterStep(runtime: LessonRuntime): LessonResult | null {
    const fight = runtime.state;
    if (this.pending) {
      // Automatic re-arm preserves player input, including a held button.
      if (trainingBoundary(fight)) this.rearm(runtime);
      return null;
    }
    if (this.attempt.exhausted) { this.pending = true; return null; }
    if (trainingBoundary(fight) && vitalsSpent(fight)) runtime.training.restoreVitals();
    this.attempt.observe(fight, fight.events);
    if (this.attempt.exhausted) { this.pending = true; return null; }
    if (!this.attempt.done) return null;
    const progress = this.attempt.progress;
    const result: LessonResult = {
      ...progress,
      diagnosis: this.attempt.diagnosis,
      hits: Math.max(0, fight.hits - this.hitBase),
      damage: fight.worker.maxHp - fight.worker.hp,
      maxHp: fight.worker.maxHp,
    };
    if (progress.state === 'failure' && progress.code) {
      const previous = this.last;
      result.repeat = previous?.code === progress.code && previous.step === result.step
        && previous.diagnosis?.recognized === result.diagnosis?.recognized
        && previous.diagnosis?.expected === result.diagnosis?.expected
        && previous.diagnosis?.guard === result.diagnosis?.guard
        && fight.time - this.lastFailureAt < repeatHintSeconds;
      this.lastFailureAt = fight.time;
    }
    this.pending = true;
    this.last = result;
    if (progress.state === 'success') this.successes++; else this.failures++;
    return result;
  }
}
