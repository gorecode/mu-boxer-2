import { createFight, type Attack, type Fight, type FightView, type FightEvent } from './model.ts';
import { combatData } from './combat-data.ts';
import { moves } from './moves.ts';
import { STEP_SECONDS } from './time.ts';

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
  | 'guard-missed' | 'out-of-range' | 'series-broken' | 'early-window' | 'late-window' | 'wakeup' | 'deadline';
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
  /** Simulation seconds before the attempt is reported as time-out. */
  deadline: number;
  gap: number;
  worker?: LessonWorkerScript;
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
  combo: { id: 'combo', deadline: 10, gap: 230 },
  mixed: { id: 'mixed', deadline: 10, gap: 230 },
  ram: { id: 'ram', deadline: 10, gap: 450 },
  lowHigh: { id: 'lowHigh', deadline: 12, gap: 300, worker: { at: 1.2, kind: 'lowHigh' } },
  punish: { id: 'punish', deadline: 12, gap: 470, worker: { at: 1.2, kind: 'thrust' } },
  heelSwap: { id: 'heelSwap', deadline: 12, gap: 350 },
};
/** Fresh deterministic setup: safe distance and HP, ordinary model, no AI decisions. */
export function prepareLesson(id: LessonId): Fight {
  const fight = createFight('street', true);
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
  private slideHit = false;
  private thrustSeen = false;
  private seen = new Set<string>();
  private cause: LessonDiagnosis | undefined;

  constructor(id: LessonId) { this.id = id; }

  get definition(): LessonDefinition { return lessons[this.id]; }

  /** Failed attempt only; the pass algorithm stays untouched by this view. */
  get diagnosis(): LessonDiagnosis | undefined { return this.finished && !this.succeeded ? this.cause : undefined; }

  get progress(): LessonProgress {
    return { state: this.succeeded ? 'success' : this.finished ? 'failure' : 'running', reason: this.reason, code: this.code, step: this.step, total: this.total() };
  }

  get done(): boolean { return this.finished; }

  private total(): number {
    const series = lessonSeries[this.id];
    if (series) return series.length;
    return this.id === 'lowHigh' || this.id === 'ram' || this.id === 'heelSwap' ? 2 : 1;
  }

  /** Starts the harness-only Worker scenario and snapshots its action before the model step. */
  beforeStep(fight: Fight): void {
    if (this.finished || fight.phase !== 'fighting') return;
    const script = this.definition.worker;
    if (script && !this.scripted && fight.time >= script.at && !fight.worker.action && fight.worker.stun <= 0 && !fight.worker.reaction) {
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
    if (!this.finished && fight.time >= this.definition.deadline) this.fail('time', 'deadline');
    this.lastAction = fight.player.action;
    this.lastWorker = fight.worker.action;
    return this.progress;
  }

  private start(kind: Attack, fight: FightView): void {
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
    if (this.id === 'punish' && kind === 'thrust') this.fail('time', 'late-window');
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
