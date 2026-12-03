/**
 * Техник — сценарный исполнитель ботов проверки боя.
 *
 * Прогоняет упражнения модельного боя обычным вводом: логические кнопки
 * проходят production-распознаватель (`readEvents` → `commandFor`), а не
 * прямую установку `attackPressed`. Ведёт упорядоченную трассу ввода,
 * воспроизводимую повтором на той же ревизии.
 */
import { strikeAt, type Attack } from '../../src/fight/moves.ts';
import { combatData } from '../../src/fight/combat-data.ts';
import {
  createFight, idleInput, pauseFight, resumeFight, startFight, stepFight,
  type DirectionFrame, type Fight, type Input, type InputEvent, type PressButton,
} from '../../src/fight/model.ts';
import { STEP_SECONDS } from '../../src/fight/time.ts';
import { Judge, type JudgeViolation } from './judge.ts';
import type { SparringStats } from './sparring.ts';

/** The bot executes the model at the catalog rate; expected trace numbers stay literal in tests. */
export const STEP = STEP_SECONDS;

/** Стартовая дистанция обычного боя из `createFight`: позиции не переписываются. */
export const NATURAL_DISTANCE = combatData.fighters.worker.x - combatData.fighters.player.x;

export interface FixtureSpec {
  /**
   * `duel` — обычный бой из production-каталога; остальные id — явно
   * обозначенные fixture. Только id из `LEGACY_GETUP_FIXTURES` получают
   * исторический подъём до #143, нужный замороженному эталону.
   */
  id: 'training-idle' | 'duel-frozen' | 'guard-dummy' | 'worker-attack' | 'duel';
  /** Дистанция до Рабочего вперёд по взгляду. */
  distance: number;
  facing: 1 | -1;
  /** Явная привязка к стене: «far» — Рабочий у дальней стены, «near» — Боксёр у своей. */
  wall?: 'far' | 'near';
  /** Приём Рабочего для fixture worker-attack. */
  attack?: Attack;
  /** Сложность боя для duel-frozen, worker-attack и duel. */
  difficulty?: 'street' | 'warmup';
  /**
   * duel: начальные HP для отдельно обозначенной редкой фазы Рабочего.
   * Обычный natural-эпизод HP не меняет.
   */
  hp?: { player?: number; worker?: number };
}

export interface TraceInput { id: number; step: number; events: InputEvent[] }

/** Переход сессии (старт отсчёта, пауза, продолжение), воспроизводимый повтором. */
export interface TraceTransition { step: number; type: 'start' | 'pause' | 'resume' }

export interface TraceCommand { inputId: number | null; kind: string; hand: string | null; started: number }

export interface TraceContact {
  time: number; type: string; target: 'player' | 'worker'; attack?: string; power: number; strike?: number;
}

export interface TraceResult {
  phase: string; playerX: number; workerX: number; playerHp: number; workerHp: number; hits: number; time: number;
  remaining: number;
  /** Число модельных шагов живого прогона; повтор идёт по нему же. */
  steps: number;
}

export interface Trace {
  /** ordinary/current vs explicitly labelled fixture; absent in the frozen historical records. */
  category?: 'natural' | 'fixture';
  fixture: FixtureSpec;
  inputs: TraceInput[];
  commands: TraceCommand[];
  contacts: TraceContact[];
  transitions: TraceTransition[];
  result: TraceResult;
}

export interface FilmstripFrame {
  step: number; time: number; phase: string;
  playerX: number; playerY: number; playerAction: string; playerReaction: string;
  workerX: number; workerY: number; workerAction: string; workerReaction: string;
  events: string[];
}

/** Структурная проверка трассы: неполные данные отвергаются, а не дают ложный pass. */
export function verifyTrace(value: unknown): Trace {
  const trace = value as Trace;
  if (!trace || typeof trace !== 'object') throw new Error('trace is not an object');
  if (trace.category !== undefined && trace.category !== 'natural' && trace.category !== 'fixture') {
    throw new Error('trace: invalid category');
  }
  if (!trace.fixture || !trace.fixture.id || typeof trace.fixture.distance !== 'number') throw new Error('trace: missing fixture');
  if (!Array.isArray(trace.inputs)) throw new Error('trace: missing inputs');
  if (!Array.isArray(trace.contacts)) throw new Error('trace: missing contacts');
  if (!Array.isArray(trace.commands)) throw new Error('trace: missing commands');
  if (!Array.isArray(trace.transitions)) throw new Error('trace: missing transitions');
  if (!trace.result || typeof trace.result.phase !== 'string' || !Number.isFinite(trace.result.workerHp)
    || !Number.isFinite(trace.result.remaining)
    || !Number.isInteger(trace.result.steps) || trace.result.steps < 0) {
    throw new Error('trace: missing result');
  }
  for (const input of trace.inputs) {
    if (typeof input.step !== 'number' || input.step < 0 || !Array.isArray(input.events)) {
      throw new Error('trace: incomplete input entry');
    }
  }
  for (const transition of trace.transitions) {
    if (typeof transition.step !== 'number' || transition.step < 0
      || !['start', 'pause', 'resume'].includes(transition.type)) {
      throw new Error('trace: incomplete transition entry');
    }
  }
  if (trace.contacts.length > 0 && trace.inputs.length === 0 && !trace.fixture.id.startsWith('duel')) {
    throw new Error('trace: contacts without inputs');
  }
  return trace;
}

/** Повтор записанного ввода на той же ревизии; сверяет контакты и итог. */
export function replayTrace(trace: Trace): { matches: boolean; mismatches: string[] } {
  verifyTrace(trace);
  const fight = buildFixture(trace.fixture);
  const held: DirectionFrame = { left: false, right: false, down: false, up: false, block: false };
  const byStep = new Map<number, InputEvent[]>();
  let maxStep = 0;
  for (const input of trace.inputs) {
    byStep.set(input.step, input.events);
    maxStep = Math.max(maxStep, input.step);
  }
  const contacts: TraceContact[] = [];
  const transitions = trace.transitions ?? [];
  const applyTransitions = (step: number) => {
    for (const transition of transitions) {
      if (transition.step !== step) continue;
      if (transition.type === 'start') startFight(fight);
      else if (transition.type === 'pause') pauseFight(fight);
      else resumeFight(fight);
    }
  };
  applyTransitions(0);
  let step = 0;
  for (; step < trace.result.steps; step++) {
    if (step > 0) applyTransitions(step);
    const events = byStep.get(step);
    if (events) {
      for (const event of events) if (event.type === 'directions') Object.assign(held, event.frame);
    }
    const input: Input = { ...idleInput(), left: held.left, right: held.right, down: held.down, up: held.up, block: held.block };
    if (events) input.events = events;
    stepFight(fight, input, STEP);
    for (const event of fight.events) {
      contacts.push({ time: fight.time, type: event.type, target: event.target, attack: event.attack, power: event.power, strike: event.strike });
    }
  }
  const mismatches: string[] = [];
  const limit = Math.max(contacts.length, trace.contacts.length);
  for (let index = 0; index < limit; index++) {
    const a = contacts[index], b = trace.contacts[index];
    if (!a || !b) { mismatches.push(`contact ${index}: missing on one side`); continue; }
    const same = a.type === b.type && a.target === b.target && a.attack === b.attack
      && a.strike === b.strike && Math.abs(a.power - b.power) < 1e-9 && Math.abs(a.time - b.time) < 1e-6;
    if (!same) mismatches.push(`contact ${index}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
  }
  const result = snapshot(fight, trace.result.steps);
  for (const [key, value] of Object.entries(trace.result) as [keyof TraceResult, number | string][]) {
    const actual = result[key];
    const equal = typeof value === 'number' && typeof actual === 'number'
      ? Math.abs(value - actual) < 1e-6 : value === actual;
    if (!equal) mismatches.push(`result.${String(key)}: ${String(actual)} != ${String(value)}`);
  }
  return { matches: mismatches.length === 0, mismatches };
}

function snapshot(fight: Fight, steps: number): TraceResult {
  return {
    phase: fight.phase, playerX: fight.player.x, workerX: fight.worker.x,
    playerHp: fight.player.hp, workerHp: fight.worker.hp, hits: fight.hits, time: fight.time,
    remaining: fight.remaining, steps,
  };
}

/** Результат прогона для сценария, чья fixture не построилась: запуск не удался. */
function failedResult(scenario: Scenario, error: unknown, wallMs: number): ScenarioResult {
  return {
    id: scenario.id, group: scenario.group, title: scenario.title, device: 'model',
    category: scenario.category ?? 'fixture',
    fixture: scenario.fixture, seconds: 0, wallMs, samples: 0, checked: 0, contacts: 0, inputs: 0,
    violations: [{ code: 'load-error', message: error instanceof Error ? error.message : String(error) }],
    latencies: [], result: 'violation',
    trace: {
      fixture: scenario.fixture, inputs: [], commands: [], contacts: [], transitions: [],
      result: { phase: 'menu', playerX: 0, workerX: 0, playerHp: 0, workerHp: 0, hits: 0, time: 0, remaining: 0, steps: 0 },
    },
    filmstrip: [],
  };
}

/**
 * Fixture ids pinned by `fixtures/combat-before-components.json` and the historical
 * bot contracts keep the pre-#143 wake-up. The ordinary `duel` fixture follows the
 * live catalog, like a real `createFight`: it is the only natural fight start here.
 */
export const LEGACY_GETUP_FIXTURES: ReadonlySet<FixtureSpec['id']> = new Set([
  'training-idle', 'guard-dummy', 'worker-attack', 'duel-frozen',
]);

/** Явные fixture начального состояния; помечены в отчёте и трассе. */
export function buildFixture(spec: FixtureSpec): Fight {
  const duel = spec.id === 'duel';
  const training = spec.id !== 'duel-frozen' && spec.id !== 'worker-attack' && !duel;
  const difficulty = spec.difficulty ?? 'street';
  const fight = createFight(difficulty, training);
  if (LEGACY_GETUP_FIXTURES.has(spec.id)) fight.getup.policy = null;
  // Обычный бой начинается из меню: production countdown, полный HP, живой AI.
  if (!duel) fight.phase = 'fighting';
  if (spec.id === 'duel-frozen' || spec.id === 'worker-attack') {
    fight.brain.timer = 999;
    fight.aiWait = 999;
  }
  if (spec.id === 'guard-dummy') fight.training.dummy = 'guard';
  if (spec.id === 'worker-attack') {
    if (!spec.attack) throw new Error(`fixture worker-attack requires an attack kind`);
    fight.worker.action = { kind: spec.attack, time: 0, connected: false };
  }
  if (duel && spec.hp) {
    if (spec.hp.player !== undefined) fight.player.hp = spec.hp.player;
    if (spec.hp.worker !== undefined) fight.worker.hp = spec.hp.worker;
  }
  if (spec.wall === 'far') {
    fight.worker.x = spec.facing === 1 ? 1385 : 215;
    fight.player.x = fight.worker.x - spec.facing * spec.distance;
    fight.player.facing = spec.facing;
    fight.worker.facing = spec.facing === 1 ? -1 : 1;
  } else if (spec.wall === 'near') {
    fight.player.x = spec.facing === 1 ? 215 : 1385;
    fight.worker.x = fight.player.x + spec.facing * spec.distance;
    fight.player.facing = spec.facing;
    fight.worker.facing = spec.facing === 1 ? -1 : 1;
  } else if (duel && spec.distance === NATURAL_DISTANCE) {
    // Позиции createFight не переписываются; вторая сторона — только зеркало.
    fight.player.x = spec.facing === 1 ? 430 : 1170;
    fight.worker.x = spec.facing === 1 ? 1170 : 430;
    fight.player.facing = spec.facing;
    fight.worker.facing = spec.facing === 1 ? -1 : 1;
  } else {
    fight.player.x = 800;
    fight.worker.x = 800 + spec.facing * spec.distance;
    fight.player.facing = spec.facing;
    fight.worker.facing = spec.facing === 1 ? -1 : 1;
  }
  return fight;
}

class DeadlineError extends Error {
  constructor() { super('scenario exceeded its total time budget'); }
}

export interface CommandOptions {
  within?: number;
  recognitionBudgetMs?: number;
  activeBudgetMs?: number;
}

export interface ContactOptions {
  target?: 'player' | 'worker';
  within?: number;
}

export interface Scenario {
  id: string;
  group: 'commands' | 'timing' | 'exercises' | 'side-swap' | 'sparring';
  title: string;
  fixture: FixtureSpec;
  /** natural — обычный бой из меню без переписанных HP/позиций; fixture — отдельно обозначенная граница. */
  category?: 'natural' | 'fixture';
  /** Общий бюджет сценария в модельных секундах. */
  timeout: number;
  script: (t: Technician) => void;
}

export interface ScenarioResult {
  id: string;
  group: Scenario['group'];
  title: string;
  device: 'model';
  category: 'natural' | 'fixture';
  fixture: FixtureSpec;
  seconds: number;
  wallMs: number;
  samples: number;
  checked: number;
  contacts: number;
  inputs: number;
  violations: JudgeViolation[];
  latencies: { kind: string; recognitionMs: number; activeMs?: number }[];
  result: 'pass' | 'violation';
  trace: Trace;
  filmstrip: FilmstripFrame[];
  /** Диагностика спарринга: политика, seed, задержка наблюдения, метрики и результат боя. */
  sparring?: SparringStats;
}

const FILMSTRIP_LIMIT = 240;

export class Technician {
  readonly judge: Judge;
  readonly fight: Fight;
  readonly actions: TraceCommand[] = [];
  private held: DirectionFrame = { left: false, right: false, down: false, up: false, block: false };
  private pending: InputEvent[] = [];
  private inputSeq = 0;
  private stepIndex = 0;
  private traceInputs: TraceInput[] = [];
  private traceContacts: TraceContact[] = [];
  private traceTransitions: TraceTransition[] = [];
  private expectationSeq = 0;
  private lastAction: Fight['player']['action'] = null;
  private activeRecorded = false;
  private filmstrip: FilmstripFrame[] = [];
  private budget: number;
  private source: string;

  readonly scenario: Scenario;
  sparring?: SparringStats;

  constructor(scenario: Scenario) {
    this.scenario = scenario;
    this.fight = buildFixture(scenario.fixture);
    this.judge = new Judge({ playerMaxHp: this.fight.player.maxHp, workerMaxHp: this.fight.worker.maxHp });
    this.budget = scenario.timeout / STEP;
    this.source = `${scenario.id} [model]`;
    this.judge.phase(this.fight.phase);
  }

  get now(): number { return this.fight.time; }

  hold(directions: Partial<DirectionFrame>): void {
    this.held = { ...this.held, ...directions };
    this.pending.push({ type: 'directions', frame: { ...this.held } });
  }

  release(directions: Partial<DirectionFrame>): void {
    const cleared: Partial<DirectionFrame> = {};
    for (const key of Object.keys(directions) as (keyof DirectionFrame)[]) {
      if (!directions[key]) continue;
      this.held[key] = false;
      cleared[key] = false;
    }
    if (Object.keys(cleared).length) this.pending.push({ type: 'directions', frame: { ...this.held } });
  }

  /** Направления вперёд/назад относительно текущего взгляда игрока. */
  holdRelative(directions: { forward?: boolean; back?: boolean; down?: boolean; up?: boolean; block?: boolean }): void {
    const facing = this.fight.player.facing;
    const mapped: Partial<DirectionFrame> = {};
    if (directions.forward !== undefined) mapped[facing === 1 ? 'right' : 'left'] = directions.forward;
    if (directions.back !== undefined) mapped[facing === 1 ? 'left' : 'right'] = directions.back;
    if (directions.down !== undefined) mapped.down = directions.down;
    if (directions.up !== undefined) mapped.up = directions.up;
    if (directions.block !== undefined) mapped.block = directions.block;
    this.hold(mapped);
  }

  tap(button: PressButton): void {
    this.pending.push({ type: 'directions', frame: { ...this.held } });
    this.pending.push({ type: 'press', button });
  }

  /** Нажатие с объявленным ожиданием распознанной команды и ограниченным ожиданием. */
  press(button: PressButton, kind: string, options: CommandOptions = {}): void {
    const id = this.expectCommand(kind, options);
    this.tap(button);
    this.until(() => this.judge.isResolved(id), `command ${kind} resolved`, (options.within ?? 0.2) + 0.3);
  }

  /** Нажатие, после которого команда обязана не возникнуть (механический отказ). */
  pressRefusal(button: PressButton, label: string, window: number): void {
    const id = ++this.expectationSeq;
    this.judge.expectRefusal(id, label, window);
    this.tap(button);
    this.until(() => this.judge.isResolved(id), `refusal ${label} window elapsed`, window + 0.3);
  }

  expectCommand(kind: string, options: CommandOptions = {}): number {
    const id = ++this.expectationSeq;
    this.judge.expectCommand(id, kind, options);
    return id;
  }

  /** Объявленный конечный результат боя за ограниченное модельное время. */
  expectTerminal(label: string, within: number): number {
    const id = ++this.expectationSeq;
    this.judge.expectTerminal(id, label, within);
    return id;
  }

  /** Объявленный контракт контактов: тип события, цель, число. */
  contacts(type: 'hit' | 'block' | 'break' | 'miss' | 'land' | 'finish', count: number, attack?: string, options: ContactOptions = {}): void {
    const id = ++this.expectationSeq;
    this.judge.expectContacts(id, type, count, attack, options);
    this.until(() => this.judge.isResolved(id), `${type} ${attack ?? ''} x${count} resolved`, (options.within ?? 1.5) + 0.3);
  }

  /** Регистрация ожидания события без блокирующего ожидания; resolving проверяется сценарием. */
  expectEvent(type: 'hit' | 'block' | 'break' | 'miss' | 'land' | 'finish', count: number, attack?: string, options: ContactOptions = {}): number {
    const id = ++this.expectationSeq;
    this.judge.expectContacts(id, type, count, attack, options);
    return id;
  }

  /** Объявленный пропуск ожидаемых встречных атак противника. */
  allow(target: 'player' | 'worker', attack: string): void {
    this.judge.allow(target, attack);
  }

  /** Ограниченное ожидание условия; тайм-аут — нарушение Судьи. */
  until(predicate: () => boolean, label: string, timeout = 2): boolean {
    const limit = Math.round(timeout / STEP);
    for (let i = 0; i < limit; i++) {
      if (predicate()) return true;
      this.step();
    }
    return predicate() || (this.judge.violations.push({ code: 'timeout', message: label, time: this.now }), false);
  }

  /** Мгновенная проверка состояния без шага модели; входит в знаменатель checked. */
  expectState(label: string, predicate: () => boolean): void {
    this.judge.check(label, predicate(), this.now);
  }

  /** Старт обычного боя из меню: production countdown. */
  start(): void {
    startFight(this.fight);
    this.traceTransitions.push({ step: this.stepIndex, type: 'start' });
    this.judge.phase(this.fight.phase);
  }

  pause(): void {
    pauseFight(this.fight);
    this.traceTransitions.push({ step: this.stepIndex, type: 'pause' });
    this.judge.phase(this.fight.phase);
  }

  resume(): void {
    resumeFight(this.fight);
    this.traceTransitions.push({ step: this.stepIndex, type: 'resume' });
    this.judge.phase(this.fight.phase);
  }

  /** Один шаг модели с доставкой отложенного ввода через production-путь. */
  step(): void {
    if (this.stepIndex >= this.budget) throw new DeadlineError();
    const input: Input = { ...idleInput(), left: this.held.left, right: this.held.right, down: this.held.down, up: this.held.up, block: this.held.block };
    if (this.pending.length) {
      input.events = this.pending;
      this.traceInputs.push({ id: ++this.inputSeq, step: this.stepIndex, events: this.pending });
      this.judge.input(this.inputSeq, this.now, 'model', this.pending.map(event =>
        event.type === 'press' ? `press:${event.button}` : 'directions'));
      this.pending = [];
    }
    const before = this.fight.player.action;
    const beforeWorker = this.fight.worker.action;
    this.judge.phase(this.fight.phase);
    stepFight(this.fight, input, STEP);
    const after = this.fight.player.action;
    if (after && after !== before) {
      this.activeRecorded = false;
      this.actions.push({ inputId: null, kind: after.kind, hand: after.hand ?? null, started: this.now });
      this.judge.action(this.now, after.kind);
    }
    const afterWorker = this.fight.worker.action;
    if (afterWorker && afterWorker !== beforeWorker) this.judge.action(this.now, afterWorker.kind, 'worker');
    if (after && after === before && !this.activeRecorded && strikeAt(after.kind, after.time) >= 0) {
      this.activeRecorded = true;
      this.judge.active(after.kind, this.now);
    }
    for (const event of this.fight.events) {
      this.traceContacts.push({
        time: this.now, type: event.type, target: event.target, attack: event.attack, power: event.power, strike: event.strike,
      });
      if (event.type === 'hit' || event.type === 'block' || event.type === 'break' || event.type === 'miss'
        || event.type === 'land' || event.type === 'finish') {
        this.judge.contact({
          time: this.now, type: event.type, target: event.target, attack: event.attack, power: event.power, strike: event.strike,
        });
      }
    }
    this.judge.sample({
      time: this.now, phase: this.fight.phase,
      playerX: this.fight.player.x, playerY: this.fight.player.y,
      workerX: this.fight.worker.x, workerY: this.fight.worker.y,
      playerFacing: this.fight.player.facing, workerFacing: this.fight.worker.facing,
      playerHp: this.fight.player.hp, workerHp: this.fight.worker.hp,
      playerGuard: this.fight.player.guard, workerGuard: this.fight.worker.guard,
      playerReaction: this.fight.player.reaction ?? '', playerGetup: this.fight.getup.state?.phase ?? '',
    });
    this.judge.tick(this.now);
    this.pushFilmstrip();
    this.stepIndex++;
  }

  run(seconds: number): void {
    for (let i = 0; i < Math.round(seconds / STEP); i++) this.step();
  }

  private pushFilmstrip(): void {
    const fight = this.fight;
    const frame: FilmstripFrame = {
      step: this.stepIndex, time: fight.time, phase: fight.phase,
      playerX: fight.player.x, playerY: fight.player.y,
      playerAction: fight.player.action?.kind ?? '', playerReaction: fight.player.reaction ?? '',
      workerX: fight.worker.x, workerY: fight.worker.y,
      workerAction: fight.worker.action?.kind ?? '', workerReaction: fight.worker.reaction ?? '',
      events: fight.events.map(event => `${event.type}:${event.target}:${event.attack ?? ''}`),
    };
    this.filmstrip.push(frame);
    if (this.filmstrip.length > FILMSTRIP_LIMIT) this.filmstrip.shift();
  }

  finish(): ScenarioResult {
    let violations: JudgeViolation[];
    try {
      if (this.pending.length) {
        this.judge.violations.push({ code: 'stuck-input', message: 'undelivered input left in the queue', time: this.now });
      }
      this.judge.phase(this.fight.phase);
      violations = this.judge.finish(this.source);
    } catch (error) {
      violations = [{ code: 'load-error', message: error instanceof Error ? error.message : String(error) }];
    }
    return {
      id: this.scenario.id,
      group: this.scenario.group,
      title: this.scenario.title,
      device: 'model',
      category: this.scenario.category ?? 'fixture',
      fixture: this.scenario.fixture,
      seconds: this.now,
      wallMs: 0,
      samples: this.judge.sampleCount,
      checked: this.judge.checkedCount,
      contacts: this.traceContacts.length,
      inputs: this.traceInputs.length,
      violations,
      latencies: this.judge.latencies.map(latency => ({
        kind: latency.kind,
        recognitionMs: Number(latency.recognitionMs.toFixed(2)),
        ...(latency.activeMs !== undefined ? { activeMs: Number(latency.activeMs.toFixed(2)) } : {}),
      })),
      result: violations.length ? 'violation' : 'pass',
      trace: {
        ...(this.scenario.category ? { category: this.scenario.category } : {}),
        fixture: this.scenario.fixture,
        inputs: this.traceInputs,
        commands: this.actions,
        contacts: this.traceContacts,
        transitions: this.traceTransitions,
        result: snapshot(this.fight, this.stepIndex),
      },
      filmstrip: this.filmstrip,
      ...(this.sparring ? { sparring: this.sparring } : {}),
    };
  }
}

/** Прогон одного сценария: ошибка драйвера или fixture — ошибка запуска, а не успешный конец. */
export function runScenario(scenario: Scenario): ScenarioResult {
  const started = performance.now();
  let technician: Technician;
  try {
    technician = new Technician(scenario);
  } catch (error) {
    return failedResult(scenario, error, Math.round(performance.now() - started));
  }
  try {
    scenario.script(technician);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    technician.judge.violations.push({ code: 'load-error', message, time: technician.now });
  }
  const result = technician.finish();
  result.wallMs = Math.round(performance.now() - started);
  return result;
}
