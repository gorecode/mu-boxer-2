/**
 * Судья-регистратор: общий read-only наблюдатель боя для ботов проверки.
 *
 * Судья получает поток наблюдений (ввод, распознанные команды, контакты,
 * сэмплы состояния) от драйвера и сверяет его с ожиданиями сценария.
 * Ожидания объявлены сценарием; Судья не вычисляет их из той же таблицы
 * приёмов, чей дефект должна ловить проверка.
 */

export type ViolationCode =
  | 'lost-command'
  | 'wrong-command'
  | 'unexpected-command'
  | 'missing-contact'
  | 'extra-contact'
  | 'damage-outside-fighting'
  | 'invalid-state'
  | 'failed-expectation'
  | 'budget'
  | 'timeout'
  | 'stuck-input'
  | 'empty-samples'
  | 'load-error'
  | 'missing-result'
  | 'duplicate-contact';

export interface JudgeViolation {
  code: ViolationCode;
  message: string;
  time?: number;
}

export interface Latency {
  id: number;
  kind: string;
  pressAt: number;
  recognitionMs: number;
  budgetMs?: number;
  recognitionBudgetMs?: number;
  activeMs?: number;
}

export interface JudgeInputRecord {
  id: number;
  time: number;
  source: string;
  events: string[];
}

export type ContactType = 'hit' | 'block' | 'break' | 'miss' | 'land' | 'finish';

export interface JudgeContactRecord {
  time: number;
  type: ContactType;
  target: 'player' | 'worker';
  attack?: string;
  power: number;
  /** Индекс контакта внутри приёма: повтор того же индекса — дефект модели. */
  strike?: number;
}

export interface JudgeSampleRecord {
  time: number;
  phase: string;
  playerX: number;
  playerY: number;
  workerX: number;
  workerY: number;
  playerFacing: number;
  workerFacing: number;
  playerHp: number;
  workerHp: number;
  playerGuard: number;
  workerGuard: number;
  /** Hero's reaction and experimental getup phase (#52); absent in hand-written records of the self-checks. */
  playerReaction?: string;
  playerGetup?: string;
}

export interface CommandExpectationOptions {
  /** Граница распознавания в модельных секундах от нажатия (окно ожидания). */
  within?: number;
  /** Бюджет распознавания в миллисекундах (транспорт + старт распознавания). */
  recognitionBudgetMs?: number;
  /** Одобренный бюджет «нажатие → active» в миллисекундах (из #35). */
  activeBudgetMs?: number;
}

export interface ContactExpectationOptions {
  target?: 'player' | 'worker';
  within?: number;
}

interface Waiting {
  id: number;
  label: string;
  resolved: boolean;
}

/** Порядок строгий: каждое ожидание ждёт следующее наблюдение в очереди. */
export class Judge {
  readonly violations: JudgeViolation[] = [];
  readonly latencies: Latency[] = [];
  readonly inputs: JudgeInputRecord[] = [];
  readonly contacts: JudgeContactRecord[] = [];
  private readonly playerMaxHp: number;
  private readonly workerMaxHp: number;
  private commandQueue: (Waiting & { kind: string; within: number; activeBudgetMs?: number; recognitionBudgetMs?: number; from: number; pressAt?: number })[] = [];
  private refusalQueue: (Waiting & { from: number; until: number })[] = [];
  private contactQueue: (Waiting & { type: ContactType; count: number; attacks?: string[]; target: 'player' | 'worker'; within: number; from: number; observed: number })[] = [];
  private terminalQueue: (Waiting & { within: number; from: number })[] = [];
  private result: { phase: string; time: number } | null = null;
  private actorActions = new Map<'player' | 'worker', { kind: string; strikes: Set<number> }>();
  private samples = 0;
  private checked = 0;
  private pressAt: number | null = null;
  private phaseGuard: string | null = null;
  private allowed = new Set<string>();
  private clock = 0;

  /** Границы HP берутся у сессии боя: превышение собственного maxHp — нарушение, чужой потолок не подставляется. */
  constructor(hpBounds: { playerMaxHp: number; workerMaxHp: number }) {
    if (!Number.isFinite(hpBounds.playerMaxHp) || hpBounds.playerMaxHp < 1
      || !Number.isFinite(hpBounds.workerMaxHp) || hpBounds.workerMaxHp < 1) {
      throw new RangeError('judge hp bounds must be finite positive numbers');
    }
    this.playerMaxHp = hpBounds.playerMaxHp;
    this.workerMaxHp = hpBounds.workerMaxHp;
  }

  get sampleCount(): number { return this.samples; }
  get checkedCount(): number { return this.checked; }

  input(id: number, time: number, source: string, events: string[]): void {
    this.clock = time;
    this.inputs.push({ id, time, source, events });
    if (!events.some(event => event.startsWith('press:'))) return;
    this.pressAt = time;
    const pending = this.commandQueue.find(item => !item.resolved);
    if (pending && pending.pressAt === undefined && time >= pending.from) pending.pressAt = time;
  }

  expectCommand(id: number, kind: string, options: CommandExpectationOptions = {}): void {
    this.commandQueue.push({
      id, label: `command ${kind}`, resolved: false, kind, within: options.within ?? 0.2,
      activeBudgetMs: options.activeBudgetMs, recognitionBudgetMs: options.recognitionBudgetMs, from: this.clock,
    });
  }

  expectRefusal(id: number, label: string, window: number): void {
    this.refusalQueue.push({ id, label: `refusal ${label}`, resolved: false, from: this.clock, until: this.clock + window });
  }

  expectContacts(id: number, type: ContactType, count: number, attack: string | string[] | undefined, options: ContactExpectationOptions = {}): void {
    const attacks = attack === undefined ? undefined : Array.isArray(attack) ? attack : [attack];
    this.contactQueue.push({
      id, label: `${type} ${attacks?.join('|') ?? ''} on ${options.target ?? 'worker'}`, resolved: false, type, count, attacks,
      target: options.target ?? 'worker', within: options.within ?? 1.5, from: this.clock, observed: 0,
    });
  }

  /**
   * Конечный результат боя (win/loss/draw) обязан наступить за отведённое
   * модельное время; тайм-аут — красный, а не «долгий бой».
   */
  expectTerminal(id: number, label: string, within: number): void {
    this.terminalQueue.push({ id, label: `result ${label}`, resolved: false, within, from: this.clock });
  }

  /** Новое действие игрока, начатое production-моделью. */
  action(time: number, kind: string, actor: 'player' | 'worker' = 'player'): void {
    this.clock = time;
    this.actorActions.set(actor, { kind, strikes: new Set() });
    if (actor === 'worker') return;
    const refusal = this.refusalQueue.find(item => !item.resolved);
    if (refusal && time <= refusal.until) {
      refusal.resolved = true;
      this.violations.push({ code: 'unexpected-command', message: `${refusal.label}: started ${kind}`, time });
      this.checked++;
      return;
    }
    const expected = this.commandQueue.find(item => !item.resolved);
    if (!expected) return;
    expected.resolved = true;
    this.checked++;
    if (expected.kind !== kind) {
      this.violations.push({ code: 'wrong-command', message: `expected ${expected.kind}, recognized ${kind}`, time });
      return;
    }
    const press = expected.pressAt ?? this.pressAt ?? time;
    const recognitionMs = Math.max(0, (time - press) * 1000);
    this.latencies.push({
      id: expected.id, kind, pressAt: press, recognitionMs,
      budgetMs: expected.activeBudgetMs,
      recognitionBudgetMs: expected.recognitionBudgetMs,
    });
    if (expected.recognitionBudgetMs !== undefined && recognitionMs > expected.recognitionBudgetMs + 1000 / 120 + 2) {
      this.violations.push({
        code: 'budget', time,
        message: `${kind}: recognition ${recognitionMs.toFixed(1)} ms exceeds budget ${expected.recognitionBudgetMs} ms`,
      });
    }
  }

  /** Первый шаг active-окна распознанного действия: замер «нажатие → active». */
  active(kind: string, time: number): void {
    const latency = [...this.latencies].reverse().find(item => item.kind === kind && item.activeMs === undefined);
    if (!latency) return;
    latency.activeMs = Math.max(0, (time - latency.pressAt) * 1000);
    // Допуск в два шага: нажатие попадает внутрь шага, active отсчитывается по сетке модели.
    if (latency.budgetMs !== undefined && latency.activeMs > latency.budgetMs + 2000 / 120 + 2) {
      this.violations.push({
        code: 'budget', time,
        message: `${kind}: press → active ${latency.activeMs.toFixed(1)} ms exceeds budget ${latency.budgetMs} ms`,
      });
    }
  }

  /** Провал объявленной проверки состояния сценария. */
  failed(message: string, time?: number): void {
    this.violations.push({ code: 'failed-expectation', message, time });
  }

  /** Успешная/провальная проверка состояния: учитывается в знаменателе checked. */
  check(label: string, passed: boolean, time?: number): void {
    this.checked++;
    if (!passed) this.violations.push({ code: 'failed-expectation', message: label, time });
  }

  contact(record: JudgeContactRecord): void {
    this.clock = record.time;
    this.contacts.push(record);
    if (record.type === 'hit' && this.phaseGuard && this.phaseGuard !== 'fighting') {
      this.violations.push({ code: 'damage-outside-fighting', message: `hit during ${this.phaseGuard}`, time: record.time });
    }
    const source = record.target === 'worker' ? 'player' : 'worker';
    const action = this.actorActions.get(source);
    if (record.strike !== undefined && action && action.kind === record.attack) {
      if (action.strikes.has(record.strike)) {
        this.violations.push({
          code: 'duplicate-contact', time: record.time,
          message: `${record.attack}[${record.strike}] on ${record.target} contacts twice in one action`,
        });
      }
      action.strikes.add(record.strike);
    }
    if (this.allowed.has(`${record.attack}:${record.target}`)) return;
    const expected = this.contactQueue.find(item => !item.resolved);
    if (!expected) return;
    const matches = record.type === expected.type && record.target === expected.target
      && (expected.attacks === undefined || (record.attack !== undefined && expected.attacks.includes(record.attack)));
    if (!matches) {
      if (record.type === 'hit') {
        expected.resolved = true;
        this.violations.push({
          code: 'extra-contact', time: record.time,
          message: `${expected.label} expected, got ${record.attack} on ${record.target}`,
        });
        this.checked++;
      }
      return;
    }
    expected.observed++;
    if (expected.observed === expected.count) {
      expected.resolved = true;
      this.checked++;
    } else if (expected.observed > expected.count) {
      expected.resolved = true;
      this.violations.push({
        code: 'extra-contact', time: record.time,
        message: `${expected.attacks?.join('|') ?? 'contact'}: ${expected.observed} contacts exceed contract ${expected.count}`,
      });
      this.checked++;
    }
  }

  /** Фаза боя для правила «урон только в fighting»; драйвер обновляет каждый шаг. */
  phase(phase: string): void {
    this.phaseGuard = phase;
    if ((phase === 'win' || phase === 'loss' || phase === 'draw') && !this.result) {
      this.result = { phase, time: this.clock };
      for (const item of this.terminalQueue) {
        if (item.resolved) continue;
        item.resolved = true;
        this.checked++;
      }
    }
  }

  /** Записанный конечный результат боя: ровно один на сессию. */
  get terminalResult(): { phase: string; time: number } | null { return this.result; }

  /**
   * Объявленный пропуск контактов: ожидаемые встречные атаки противника
   * записываются, но не нарушают активный контракт упражнения.
   */
  allow(target: 'player' | 'worker', attack: string): void {
    this.allowed.add(`${attack}:${target}`);
  }

  sample(record: JudgeSampleRecord): void {
    this.clock = record.time;
    this.samples++;
    const invalid: string[] = [];
    for (const [label, value] of Object.entries(record)) {
      if (typeof value === 'number' && !Number.isFinite(value)) invalid.push(label);
    }
    if (![1, -1].includes(record.playerFacing)) invalid.push('playerFacing');
    if (![1, -1].includes(record.workerFacing)) invalid.push('workerFacing');
    if (record.playerX < 215 || record.playerX > 1385) invalid.push('playerX-walls');
    if (record.workerX < 215 || record.workerX > 1385) invalid.push('workerX-walls');
    if (record.playerY < 0 || record.playerY > 700) invalid.push('playerY-range');
    if (record.workerY < 0 || record.workerY > 700) invalid.push('workerY-range');
    if (record.playerHp < 0 || record.playerHp > this.playerMaxHp) invalid.push('playerHp-range');
    if (record.workerHp < 0 || record.workerHp > this.workerMaxHp) invalid.push('workerHp-range');
    if (record.playerGuard < 0 || record.playerGuard > 100) invalid.push('playerGuard-range');
    if (record.workerGuard < 0 || record.workerGuard > 100) invalid.push('workerGuard-range');
    // The knockdown/getup bookkeeping of the hero must agree with its reaction at every sampled step.
    if (record.playerGetup !== undefined || record.playerReaction !== undefined) {
      const phase = record.playerGetup ?? '', reaction = record.playerReaction ?? '';
      if (!['', 'airborne', 'down', 'delay', 'getup'].includes(phase)) invalid.push('playerGetup-phase');
      if ((phase === 'getup') !== (reaction === 'getup')) invalid.push('playerGetup-reaction');
      if (phase === 'airborne' && record.playerY <= 0) invalid.push('playerGetup-airborne');
      if ((phase === 'down' || phase === 'delay') && reaction !== 'down') invalid.push('playerGetup-lying');
    }
    if (invalid.length) {
      this.violations.push({ code: 'invalid-state', message: invalid.join(','), time: record.time });
    }
  }

  /** Ежешаговая сверка окон: тайм-ауты ожиданий и завершившиеся отказы. */
  tick(time: number): void {
    this.clock = time;
    for (const refusal of this.refusalQueue) {
      if (!refusal.resolved && time >= refusal.until) { refusal.resolved = true; this.checked++; }
    }
    for (const command of this.commandQueue) {
      if (!command.resolved && command.pressAt !== undefined && time - command.pressAt > command.within) {
        command.resolved = true;
        this.violations.push({ code: 'lost-command', message: `${command.label} not recognized within ${command.within}s`, time });
        this.checked++;
      }
    }
    for (const terminal of this.terminalQueue) {
      if (terminal.resolved) continue;
      if (this.result) { terminal.resolved = true; this.checked++; continue; }
      if (time - terminal.from > terminal.within) {
        terminal.resolved = true;
        this.violations.push({
          code: 'missing-result', time,
          message: `${terminal.label} not reached within ${terminal.within}s (still ${this.phaseGuard})`,
        });
        this.checked++;
      }
    }
    for (const contact of this.contactQueue) {
      if (!contact.resolved && time - contact.from > contact.within) {
        contact.resolved = true;
        if (contact.observed === contact.count) { this.checked++; continue; }
        this.violations.push({
          code: 'missing-contact', time,
          message: `${contact.label}: ${contact.observed}/${contact.count} within ${contact.within}s`,
        });
        this.checked++;
      }
    }
  }

  isResolved(id: number): boolean {
    return [...this.commandQueue, ...this.refusalQueue, ...this.contactQueue, ...this.terminalQueue]
      .some(item => item.id === id && item.resolved);
  }

  /** Итог: нарушения, включая «пустые» прогоны без сэмплов или проверок. */
  finish(source: string): JudgeViolation[] {
    for (const queue of [this.commandQueue, this.refusalQueue, this.contactQueue]) {
      for (const item of queue) if (!item.resolved) {
        this.violations.push({ code: 'timeout', message: `${item.label}: never resolved` });
      }
    }
    for (const item of this.terminalQueue) if (!item.resolved) {
      this.violations.push({ code: 'missing-result', message: `${item.label}: never resolved` });
    }
    if (this.samples === 0) this.violations.push({ code: 'empty-samples', message: `${source}: 0 state samples` });
    if (this.checked === 0) this.violations.push({ code: 'empty-samples', message: `${source}: 0 checked expectations` });
    return this.violations;
  }
}
