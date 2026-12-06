/**
 * Спарринг-боты проверки боя: один бот за ГГ играет против production AI
 * Рабочего четырьмя политиками — бездействие, давление джебом, защита и
 * смешанная дистанционная игра.
 *
 * Политика видит только задержанное наблюдение доступного игроку состояния
 * (x/y, видимая поза/действие, HP, защита). Она не получает `brain.intent`,
 * будущие кнопки, точный скрытый остаток recovery/invulnerability и RNG модели.
 * Наблюдение отстаёт на 150 мс, решения принимаются раз в 100 мс; seed меняет
 * только допустимые решения и интервалы внутри объявленных границ.
 *
 * Обычный (natural) эпизод стартует из меню production-боя: countdown, полный
 * HP, production getup, живые позиции и AI. Отдельные fixture разрешены для стен,
 * редких HP-фаз и упражнения с блоком/ответом; их отчёт помечен категорией `fixture`.
 */
import type { Fighter, Fight, PressButton } from '../../src/fight/model.ts';
import { NATURAL_DISTANCE, STEP, type FixtureSpec, type Scenario, type Technician } from './technician.ts';

export const OBSERVATION_DELAY_MS = 150;
export const DECISION_INTERVAL_MS = 100;

export type SparringPolicyId = 'idle' | 'jab-pressure' | 'guard' | 'mixed' | 'combo' | 'whiff-punish';

/**
 * Fast-set policies in report order. The soak reuses the same declaration and
 * appends the finite combo series, so neither tool keeps a second policy list.
 */
export const SPARRING_POLICIES = ['idle', 'jab-pressure', 'guard', 'mixed'] as const satisfies readonly SparringPolicyId[];

/** Soak matrix order: the four fast-set policies first, the combo series last. */
export const SOAK_POLICIES = [...SPARRING_POLICIES, 'combo'] as const satisfies readonly SparringPolicyId[];

export interface FighterObservation {
  x: number;
  y: number;
  hp: number;
  guard: number;
  action: string;
  reaction: string;
  blocking: boolean;
  crouch: boolean;
  facing: 1 | -1;
}

/** Только видимое состояние бойцов; никаких intent/таймеров/RNG. */
export interface SparringObservation {
  time: number;
  phase: string;
  player: FighterObservation;
  worker: FighterObservation;
}

export interface SparringDirections {
  forward: boolean;
  back: boolean;
  down: boolean;
  up: boolean;
  block: boolean;
}

export interface SparringInput {
  directions: Partial<SparringDirections>;
  press?: PressButton;
}

export interface SparringPolicy {
  readonly id: SparringPolicyId;
  /** Решение по задержанному наблюдению; вызывается раз в 100 мс. */
  decide(observation: SparringObservation, rng: () => number): void;
  /** Желаемый ввод на текущий модельный шаг. */
  input(): SparringInput;
}

export interface SparringMetrics {
  playerHits: number;
  workerHits: number;
  playerBlocks: number;
  workerBlocks: number;
  playerBreaks: number;
  workerBreaks: number;
  playerStunSeconds: number;
  workerStunSeconds: number;
  playerDownSeconds: number;
  workerDownSeconds: number;
  knockdowns: number;
  wakeups: number;
  transfers: number;
  distanceSum: number;
  distanceSamples: number;
  averageDistance: number;
  minDistance: number;
  maxDistance: number;
  wallSamples: number;
  maxCombo: number;
  idleSeconds: number;
  playerGuardMin: number;
  playerGuardMaxAfterBreak: number;
  actionsByKind: Record<string, number>;
  actionsByWorkerStage: Record<string, number>;
  contactsByWorkerStage: Record<string, number>;
  workerStages: number[];
  longestRepeat: { kind: string; length: number } | null;
  /** Active model seconds of the first legal hit/block contact; null while the episode had none. */
  firstContactSeconds: number | null;
}

export interface SparringStats {
  policy: SparringPolicyId;
  seed: number;
  observationDelayMs: number;
  decisionIntervalMs: number;
  category: 'natural' | 'fixture';
  /**
   * Исходное состояние до старта: свежий бой, полный каталог HP/maxHP,
   * production getup, нужный профиль и режим без переписывания позиций.
   */
  start: {
    phase: string;
    playerHp: number; workerHp: number;
    playerMaxHp: number; workerMaxHp: number;
    playerX: number; workerX: number;
    difficulty: 'street' | 'warmup';
    training: boolean;
    getup: { window: number; max: number; getup: number } | null;
  };
  terminal: { phase: string; reason?: string; at: number } | null;
  countdownSeconds: number;
  activeFightingSeconds: number;
  pauses: number;
  stepsAfterTerminal: number;
  contactsAfterTerminal: number;
  endingStages: string[];
  metrics: SparringMetrics;
}

export interface SparringOptions {
  policy: SparringPolicyId;
  seed: number;
  facing: 1 | -1;
  difficulty: 'street' | 'warmup';
  /** По умолчанию — обычный холодный старт без переписанных HP и позиций. */
  fixture?: FixtureSpec;
  category?: 'natural' | 'fixture';
  id?: string;
  title?: string;
  observationDelayMs?: number;
  decisionIntervalMs?: number;
  /** Бюджет модельного боя в секундах; по истечении бой обязан иметь результат. */
  timeoutSeconds?: number;
  /** false — ограниченное упражнение, которому не нужен конечный результат боя. */
  expectResult?: boolean;
  /** Модельные секунды fighting, на которых soak делает pause/resume. */
  pauseAt?: number[];
  declare?: (t: Technician) => void;
  check?: (t: Technician, stats: SparringStats) => void;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function observe(fight: Fight): SparringObservation {
  const read = (fighter: Fighter): FighterObservation => ({
    x: fighter.x, y: fighter.y, hp: fighter.hp, guard: fighter.guard,
    action: fighter.action?.kind ?? '', reaction: fighter.reaction ?? '',
    blocking: fighter.blocking, crouch: fighter.crouch, facing: fighter.facing,
  });
  return { time: fight.time, phase: fight.phase, player: read(fight.player), worker: read(fight.worker) };
}

const distance = (observation: SparringObservation): number =>
  Math.abs(observation.worker.x - observation.player.x);

const free = (observation: SparringObservation): boolean =>
  observation.phase === 'fighting' && observation.player.action === '' && observation.player.reaction === '';

class IdlePolicy implements SparringPolicy {
  readonly id = 'idle' as const;
  decide(): void { /* бездействие: бот не посылает ввод */ }
  input(): SparringInput { return { directions: {} }; }
}

/** Подход и повторные отдельные J; блоки и ответы Рабочего остаются видимыми. */
class JabPressurePolicy implements SparringPolicy {
  readonly id = 'jab-pressure' as const;
  private forward = false;
  private back = false;
  private pendingPress: PressButton | undefined;
  private cooldown = 0;

  decide(observation: SparringObservation, rng: () => number): void {
    const range = distance(observation);
    this.forward = range > 300;
    this.back = range < 210;
    this.cooldown = Math.max(0, this.cooldown - DECISION_INTERVAL_MS / 1000);
    if (free(observation) && range <= 340 && this.cooldown === 0) {
      this.pendingPress = 'light';
      this.cooldown = .32 + rng() * .12;
    }
  }

  input(): SparringInput {
    const press = this.pendingPress;
    this.pendingPress = undefined;
    return {
      directions: { forward: this.forward, back: this.back, down: false, up: false, block: false },
      ...(press ? { press } : {}),
    };
  }
}

/** Защита/присяд со сменой верхнего и нижнего блока и восстановлением защиты. */
class GuardPolicy implements SparringPolicy {
  readonly id = 'guard' as const;
  private forward = false;
  private back = false;
  private block = true;
  private down = false;
  private recovery = 0;
  private switchIn = .5;

  decide(observation: SparringObservation, rng: () => number): void {
    const range = distance(observation);
    this.forward = range > 340;
    this.back = range < 230;
    if (this.recovery > 0) {
      this.recovery = Math.max(0, this.recovery - DECISION_INTERVAL_MS / 1000);
      this.block = false;
      this.down = false;
      return;
    }
    if (observation.player.guard <= .5) {
      // Видимый guard break: короткий разрыв на восстановление защиты.
      this.recovery = .9;
      this.block = false;
      this.down = false;
      return;
    }
    this.block = true;
    this.switchIn -= DECISION_INTERVAL_MS / 1000;
    if (this.switchIn <= 0) {
      this.down = !this.down;
      this.switchIn = .4 + rng() * .4;
    }
  }

  input(): SparringInput {
    return { directions: { forward: this.forward, back: this.back, down: this.down, up: false, block: this.block } };
  }
}

export interface MacroStep {
  steps: number;
  directions: Partial<SparringDirections>;
  press?: PressButton;
}

function pulse(directions: Partial<SparringDirections>, press?: PressButton): MacroStep[] {
  return [
    { steps: 4, directions },
    { steps: 4, directions, ...(press ? { press } : {}) },
    { steps: 4, directions: {} },
  ];
}

function doubleForward(press: PressButton): MacroStep[] {
  return [
    { steps: 4, directions: { forward: true } },
    { steps: 4, directions: {} },
    { steps: 4, directions: { forward: true } },
    { steps: 4, directions: {} },
    { steps: 1, directions: {}, press },
  ];
}

/** Human command recipes; the PvP fixtures reuse the same table (exported read-only). */
export const MACROS: Record<string, MacroStep[]> = {
  jab: [{ steps: 1, directions: {}, press: 'light' }],
  cross: [{ steps: 1, directions: {}, press: 'light' }],
  heavy: [{ steps: 1, directions: {}, press: 'heavy' }],
  leadKick: [{ steps: 1, directions: {}, press: 'leadKick' }],
  rearKick: [{ steps: 1, directions: {}, press: 'rearKick' }],
  low: pulse({ down: true }, 'light'),
  upper: pulse({ down: true }, 'heavy'),
  overhand: pulse({ up: true }, 'heavy'),
  rising: pulse({ up: true }, 'light'),
  backfist: pulse({ back: true }, 'heavy'),
  long: doubleForward('heavy'),
  ram: doubleForward('light'),
  doublePiston: doubleForward('leadKick'),
  counter: [
    { steps: 4, directions: { back: true } },
    { steps: 4, directions: {} },
    { steps: 4, directions: { forward: true } },
    { steps: 1, directions: { forward: true }, press: 'light' },
    { steps: 4, directions: {} },
  ],
  heelSlide: [
    { steps: 4, directions: { back: true } },
    { steps: 4, directions: {} },
    { steps: 4, directions: { forward: true } },
    { steps: 1, directions: { forward: true }, press: 'leadKick' },
    { steps: 4, directions: {} },
  ],
  crouchKick: pulse({ down: true }, 'leadKick'),
  crouchSweep: pulse({ down: true, back: true }, 'leadKick'),
};

const CLOSE_KINDS = ['heavy', 'upper', 'backfist', 'crouchSweep', 'crouchKick', 'rising', 'counter', 'jab', 'low'];
const MID_KINDS = ['jab', 'cross', 'leadKick', 'low', 'long', 'ram', 'doublePiston', 'heelSlide', 'rearKick'];

/**
 * Ограниченная combo-политика: подходит, затем набирает одну конечную наземную
 * серию теми же кнопками, что и живой игрок (J J K или J J N M). Решение
 * принимается по задержанному наблюдению; политика не читает intent AI и не
 * удерживает противника — она только отправляет нажатия с ритмом ~100 мс.
 */
class ComboPolicy implements SparringPolicy {
  readonly id = 'combo' as const;
  private forward = false;
  private back = false;
  private plan: PressButton[] = [];
  private wait = 0;
  private cooldown = 0;

  decide(observation: SparringObservation, rng: () => number): void {
    if (this.plan.length) return;
    const range = distance(observation);
    this.cooldown = Math.max(0, this.cooldown - DECISION_INTERVAL_MS / 1000);
    this.forward = range > 330;
    this.back = range < 190;
    if (this.cooldown === 0 && free(observation) && range <= 340) {
      this.plan = rng() < .4 ? ['light', 'light', 'leadKick', 'rearKick'] : ['light', 'light', 'heavy'];
      this.wait = 0;
      this.cooldown = 1.2 + rng() * .5;
    }
  }

  input(): SparringInput {
    if (!this.plan.length) return { directions: { forward: this.forward, back: this.back, down: false, up: false, block: false } };
    this.wait--;
    if (this.wait > 0) return { directions: {} };
    const press = this.plan.shift()!;
    this.wait = Math.max(1, Math.round(DECISION_INTERVAL_MS / 1000 / STEP));
    return { directions: {}, press };
  }
}

/** Смешанная дистанционная игра: подход/отход, разные удары, спецприёмы, блок. */
class MixedPolicy implements SparringPolicy {
  readonly id = 'mixed' as const;
  private forward = false;
  private back = false;
  private block = false;
  private macro: MacroStep[] = [];
  private macroIndex = 0;
  private macroLeft = 0;
  private macroFresh = false;
  private cooldown = 0;
  private guardFor = 0;

  decide(observation: SparringObservation, rng: () => number): void {
    if (this.macro.length) return;
    const range = distance(observation);
    this.cooldown = Math.max(0, this.cooldown - DECISION_INTERVAL_MS / 1000);
    this.guardFor = Math.max(0, this.guardFor - DECISION_INTERVAL_MS / 1000);
    const threatened = observation.worker.action !== '' && observation.worker.action !== 'walk' && range <= 360;
    if (this.guardFor > 0 || (threatened && rng() < .55)) {
      this.guardFor = this.guardFor > 0 ? this.guardFor : .3;
      this.block = true;
      this.forward = false;
      this.back = range < 220;
      return;
    }
    this.block = false;
    this.forward = range > 460;
    this.back = range < 210;
    if (free(observation) && this.cooldown === 0 && range <= 430) {
      const list = range <= 300 ? [...CLOSE_KINDS, ...MID_KINDS] : MID_KINDS;
      const kind = list[Math.floor(rng() * list.length) % list.length];
      this.startMacro(kind, rng);
    }
  }

  private startMacro(kind: string, rng: () => number): void {
    const macro = MACROS[kind];
    if (!macro) return;
    this.macro = macro;
    this.macroIndex = 0;
    this.macroLeft = macro[0].steps;
    this.macroFresh = true;
    this.forward = false;
    this.back = false;
    this.block = false;
    this.cooldown = .35 + rng() * .35;
  }

  input(): SparringInput {
    if (!this.macro.length) {
      return { directions: { forward: this.forward, back: this.back, down: false, up: false, block: this.block } };
    }
    const step = this.macro[this.macroIndex];
    const press = this.macroFresh ? step.press : undefined;
    this.macroFresh = false;
    this.macroLeft--;
    if (this.macroLeft <= 0) {
      this.macroIndex++;
      if (this.macroIndex >= this.macro.length) {
        this.macro = [];
        this.macroIndex = 0;
      } else {
        this.macroLeft = this.macro[this.macroIndex].steps;
        this.macroFresh = true;
      }
    }
    // Шаг макроса задаёт полное состояние направлений, иначе отпускание
    // между двумя тапами не доходит и спецприём не распознаётся.
    return {
      directions: { ...emptyDirections(), ...step.directions },
      ...(press ? { press } : {}),
    };
  }
}

/**
 * Дистанция/промах→ответ (#288): держит пояс чуть за досягаемостью чужого
 * быстрого удара и отступает, пока чужой приём виден. Ответ — light-нажатие —
 * только когда отложенное наблюдение показало завершившийся приём без контакта
 * по себе (свой reaction пуст). Своего RNG нет: решение выводится из
 * наблюдения, ввод — обычный семантический directions/press.
 */
class WhiffPunishPolicy implements SparringPolicy {
  readonly id = 'whiff-punish' as const;
  private forward = false;
  private back = false;
  private pendingPress: PressButton | undefined;
  private sawAttack = false;
  /** Окна ответа и перезарядки в модельных секундах; тикают на каждом решении. */
  private punish = 0;
  private cooldown = 0;

  decide(observation: SparringObservation): void {
    const range = distance(observation);
    this.cooldown = Math.max(0, this.cooldown - DECISION_INTERVAL_MS / 1000);
    this.punish = Math.max(0, this.punish - DECISION_INTERVAL_MS / 1000);
    // Отложенное наблюдение: чужой приём виден, пока его action не пуст.
    if (observation.worker.action !== '') {
      this.sawAttack = true;
      this.forward = false;
      this.back = true;
      return;
    }
    if (this.sawAttack) {
      this.sawAttack = false;
      // Приём завершился, а наш reaction пуст — контакта по нам не было: промах.
      if (observation.player.reaction === '') this.punish = 1.6;
    }
    this.forward = this.punish > 0 ? range > 300 : range > 460;
    this.back = this.punish === 0 && range < 345;
    if (this.punish > 0 && range <= 300 && this.cooldown === 0 && free(observation)) {
      this.pendingPress = 'light';
      this.punish = 0;
      this.cooldown = .5;
    }
  }

  input(): SparringInput {
    const press = this.pendingPress;
    this.pendingPress = undefined;
    return {
      directions: { forward: this.forward, back: this.back, down: false, up: false, block: false },
      ...(press ? { press } : {}),
    };
  }
}

export function createPolicy(id: SparringPolicyId): SparringPolicy {
  if (id === 'idle') return new IdlePolicy();
  if (id === 'jab-pressure') return new JabPressurePolicy();
  if (id === 'guard') return new GuardPolicy();
  if (id === 'combo') return new ComboPolicy();
  if (id === 'whiff-punish') return new WhiffPunishPolicy();
  return new MixedPolicy();
}

function emptyDirections(): SparringDirections {
  return { forward: false, back: false, down: false, up: false, block: false };
}

interface MetricState { lastAction: string | null; lastDown: boolean; lastTransfer: boolean; lastStage: number }

function collectMetrics(stats: SparringStats, fight: Fight, previous: MetricState, dt: number): MetricState {
  const m = stats.metrics;
  const range = Math.abs(fight.worker.x - fight.player.x);
  m.distanceSum += range;
  m.distanceSamples++;
  m.minDistance = Math.min(m.minDistance, range);
  m.maxDistance = Math.max(m.maxDistance, range);
  if (fight.player.x <= 235 || fight.player.x >= 1365 || fight.worker.x <= 235 || fight.worker.x >= 1365) m.wallSamples++;
  if (fight.phase === 'fighting') {
    if (fight.player.stun > 0) m.playerStunSeconds += dt;
    if (fight.worker.stun > 0) m.workerStunSeconds += dt;
    if (fight.player.reaction === 'down') m.playerDownSeconds += dt;
    if (fight.worker.reaction === 'down') m.workerDownSeconds += dt;
    if (!fight.player.action && !fight.player.reaction && !fight.player.blocking && fight.player.walk === null) m.idleSeconds += dt;
    m.maxCombo = Math.max(m.maxCombo, fight.combo);
    const guard = fight.player.guard;
    m.playerGuardMin = Math.min(m.playerGuardMin, guard);
    if (m.playerBreaks > 0) m.playerGuardMaxAfterBreak = Math.max(m.playerGuardMaxAfterBreak, guard);
  }
  const down = fight.worker.reaction === 'down';
  if (down && !previous.lastDown) m.knockdowns++;
  if (!down && previous.lastDown) m.wakeups++;
  const transfer = fight.transfer !== null;
  if (transfer && !previous.lastTransfer) m.transfers++;
  const action = fight.player.action?.kind ?? null;
  if (action && action !== previous.lastAction) {
    m.actionsByKind[action] = (m.actionsByKind[action] ?? 0) + 1;
    const stage = `stage-${fight.brain.stage}`;
    m.actionsByWorkerStage[stage] = (m.actionsByWorkerStage[stage] ?? 0) + 1;
  }
  if (fight.brain.stage !== previous.lastStage) {
    if (!m.workerStages.includes(fight.brain.stage)) m.workerStages.push(fight.brain.stage);
  }
  return { lastAction: action, lastDown: down, lastTransfer: transfer, lastStage: fight.brain.stage };
}

function countContact(stats: SparringStats, fight: Fight, event: Fight['events'][number]): void {
  const m = stats.metrics;
  if (event.type === 'hit') {
    if (event.target === 'worker') m.playerHits++; else m.workerHits++;
    const stage = `stage-${fight.brain.stage}`;
    m.contactsByWorkerStage[stage] = (m.contactsByWorkerStage[stage] ?? 0) + 1;
  } else if (event.type === 'block') {
    if (event.target === 'worker') m.workerBlocks++; else m.playerBlocks++;
  } else if (event.type === 'break') {
    if (event.target === 'worker') m.workerBreaks++; else m.playerBreaks++;
  }
  if ((event.type === 'hit' || event.type === 'block') && m.firstContactSeconds === null) {
    m.firstContactSeconds = fight.time;
  }
}

function applyInput(t: Technician, out: SparringInput, held: SparringDirections, lastFacing: 1 | -1): { held: SparringDirections; lastFacing: 1 | -1 } {
  let facing: 1 | -1 = lastFacing;
  if (t.fight.player.facing !== facing) {
    // Смена стороны: относительные направления перевыпускаются от нового взгляда.
    const any = held.forward || held.back || held.down || held.up || held.block;
    if (any) t.holdRelative({ ...emptyDirections() });
    held = emptyDirections();
    facing = t.fight.player.facing;
  }
  const next = { ...held, ...out.directions };
  const patch: Partial<SparringDirections> = {};
  for (const key of Object.keys(next) as (keyof SparringDirections)[]) {
    if (next[key] !== held[key]) patch[key] = next[key];
  }
  if (Object.keys(patch).length) t.holdRelative(patch);
  if (out.press) t.tap(out.press);
  return { held: next, lastFacing: facing };
}

function buildStats(options: SparringOptions): SparringStats {
  return {
    policy: options.policy,
    seed: options.seed,
    observationDelayMs: options.observationDelayMs ?? OBSERVATION_DELAY_MS,
    decisionIntervalMs: options.decisionIntervalMs ?? DECISION_INTERVAL_MS,
    category: options.category ?? 'fixture',
    start: {
      phase: '',
      playerHp: 0, workerHp: 0,
      playerMaxHp: 0, workerMaxHp: 0,
      playerX: Number.NaN, workerX: Number.NaN,
      difficulty: options.difficulty,
      training: false,
      getup: null,
    },
    terminal: null,
    countdownSeconds: 0,
    activeFightingSeconds: 0,
    pauses: 0,
    stepsAfterTerminal: 0,
    contactsAfterTerminal: 0,
    endingStages: [],
    metrics: {
      playerHits: 0, workerHits: 0, playerBlocks: 0, workerBlocks: 0, playerBreaks: 0, workerBreaks: 0,
      playerStunSeconds: 0, workerStunSeconds: 0, playerDownSeconds: 0, workerDownSeconds: 0,
      knockdowns: 0, wakeups: 0, transfers: 0,
      distanceSum: 0, distanceSamples: 0, averageDistance: 0, minDistance: Number.POSITIVE_INFINITY, maxDistance: 0,
      wallSamples: 0, maxCombo: 0, idleSeconds: 0,
      playerGuardMin: 100, playerGuardMaxAfterBreak: 0,
      actionsByKind: {}, actionsByWorkerStage: {}, contactsByWorkerStage: {}, workerStages: [1],
      longestRepeat: null, firstContactSeconds: null,
    },
  };
}

function finishMetrics(stats: SparringStats, t: Technician): void {
  const m = stats.metrics;
  if (!Number.isFinite(m.minDistance)) m.minDistance = 0;
  m.averageDistance = m.distanceSamples ? m.distanceSum / m.distanceSamples : 0;
  let repeatKind: string | null = null, repeat = 0;
  for (const action of t.actions) {
    if (action.kind === repeatKind) repeat++;
    else { repeatKind = action.kind; repeat = 1; }
    if (!m.longestRepeat || repeat > m.longestRepeat.length) m.longestRepeat = { kind: action.kind, length: repeat };
  }
}

/**
 * Прогон одного спарринг-эпизода. Политика получает только буфер задержанных
 * наблюдений; диагностические метрики читают модель отдельно и на решения
 * политики не влияют.
 */
export function driveSparring(t: Technician, options: SparringOptions): SparringStats {
  const stats = buildStats(options);
  stats.start = {
    phase: t.fight.phase,
    playerHp: t.fight.player.hp, workerHp: t.fight.worker.hp,
    playerMaxHp: t.fight.player.maxHp, workerMaxHp: t.fight.worker.maxHp,
    playerX: t.fight.player.x, workerX: t.fight.worker.x,
    difficulty: t.fight.difficulty,
    training: t.fight.training.enabled,
    getup: t.fight.getup.policy ? { ...t.fight.getup.policy } : null,
  };
  const delaySteps = Math.max(0, Math.round(stats.observationDelayMs / 1000 / STEP));
  const decisionSteps = Math.max(1, Math.round(stats.decisionIntervalMs / 1000 / STEP));
  const policy = createPolicy(options.policy);
  const rng = mulberry32(options.seed);
  const observations: SparringObservation[] = [];
  const limit = Math.round((options.timeoutSeconds ?? 100) / STEP);
  const pauseAt = [...(options.pauseAt ?? [])];
  let held = emptyDirections();
  let lastFacing: 1 | -1 = t.fight.player.facing;
  let steps = 0;
  let endingSeconds = 0;
  let terminal = false;
  let state: MetricState = { lastAction: null, lastDown: false, lastTransfer: false, lastStage: t.fight.brain.stage };

  if (t.fight.phase === 'menu') t.start();
  while (steps < limit && !terminal) {
    if (steps % decisionSteps === 0 && observations.length) {
      const index = Math.max(0, observations.length - 1 - delaySteps);
      policy.decide(observations[index], rng);
    }
    const applied = applyInput(t, policy.input(), held, lastFacing);
    held = applied.held;
    lastFacing = applied.lastFacing;
    t.step();
    steps++;

    const observation = observe(t.fight);
    observations.push(observation);
    if (observations.length > delaySteps + 2) observations.shift();

    const dt = STEP;
    if (t.fight.phase === 'countdown') stats.countdownSeconds += dt;
    if (t.fight.phase === 'fighting') stats.activeFightingSeconds += dt;
    if (t.fight.phase === 'ending') {
      const stage = t.fight.ending?.stage;
      if (stage && !stats.endingStages.includes(stage)) stats.endingStages.push(stage);
      endingSeconds += dt;
      if (endingSeconds > 4) {
        t.judge.failed('ending fall/KO/fade did not resolve within 4 s', t.now);
        break;
      }
    }
    state = collectMetrics(stats, t.fight, state, dt);
    for (const event of t.fight.events) countContact(stats, t.fight, event);

    const phase = t.fight.phase;
    if (!stats.terminal && (phase === 'win' || phase === 'loss' || phase === 'draw')) {
      stats.terminal = {
        phase, at: t.fight.time,
        ...(t.fight.ending ? { reason: t.fight.ending.reason } : {}),
      };
      terminal = true;
    }
    if (!terminal && pauseAt.length && t.fight.phase === 'fighting' && t.fight.time >= pauseAt[0]) {
      pauseAt.shift();
      stats.pauses++;
      t.pause();
      const afterPause = t.fight.held;
      if (afterPause.light || afterPause.heavy || afterPause.leadKick || afterPause.rearKick) {
        t.judge.failed('pause keeps a held attack button', t.now);
      }
      for (let i = 0; i < Math.round(.5 / STEP); i++) t.step();
      t.resume();
    }
  }
  if (terminal) {
    for (let i = 0; i < Math.round(.25 / STEP); i++) {
      t.step();
      stats.stepsAfterTerminal++;
      stats.contactsAfterTerminal += t.fight.events.length;
    }
    if (stats.contactsAfterTerminal > 0) {
      t.judge.failed('closed fight emitted contacts after the result', t.now);
    }
  }
  finishMetrics(stats, t);
  t.sparring = stats;
  return stats;
}

export function sparringScenario(options: SparringOptions): Scenario {
  const fixture: FixtureSpec = options.fixture ?? {
    id: 'duel', distance: NATURAL_DISTANCE, facing: options.facing, difficulty: options.difficulty,
  };
  const category = options.category
    ?? (fixture.id === 'duel' && !fixture.hp && !fixture.wall && fixture.distance === NATURAL_DISTANCE ? 'natural' : 'fixture');
  const tag = options.facing === 1 ? 'fr' : 'fl';
  const id = options.id ?? `sparring-${options.policy}-${options.difficulty}-${tag}`;
  const title = options.title ?? `${options.policy} vs production Worker (${options.difficulty}, facing ${tag})`;
  return {
    id, group: 'sparring', title, fixture, category,
    timeout: (options.timeoutSeconds ?? 100) + 15,
    script: t => {
      if (options.expectResult !== false) t.expectTerminal('natural fight result', (options.timeoutSeconds ?? 100) - 3);
      options.declare?.(t);
      // The scenario category resolved above must reach the stats, not default to 'fixture'.
      const stats = driveSparring(t, { ...options, category });
      options.check?.(t, stats);
    },
  };
}
