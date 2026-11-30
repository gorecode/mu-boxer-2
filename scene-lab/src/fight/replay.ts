import { createMoveCatalog, moves, workerAttacks, type Attack, type CelsSnapshot } from './moves.ts';
import { serializeMovesProfile, validateMovesProfile, type MovesProfile } from './profile.ts';
import { FightSession } from './session.ts';
import { createFightState, idleInput } from './state.ts';
import type { Difficulty } from './difficulty.ts';
import type { DirectionFrame, Fight, Fighter, Input, InputEvent, Phase, PressButton } from './types.ts';

/**
 * Ordinary-fight recording: the exact ordered device input handed to the model,
 * the lifecycle transitions around it and the move profile of the session, so a
 * later run of the same build can reproduce commands, contacts, positions and
 * the final state without the original keys.
 *
 * A recording is a diagnostic file, not a training moment: held keys, press
 * order, pauses and restarts are replay data. Replay never accepts live combat
 * input. The file carries only data the model consumed; recording itself reads
 * state and does not change timing, commands, AI or the fight result.
 *
 * The initial fight state is rebuilt from `difficulty`/`training`/`dummy` and the
 * embedded move profile; files of another format version or another build are
 * rejected as a whole before a session is created.
 */
export const REPLAY_KIND = 'mu-boxer-fight-replay';
export const REPLAY_VERSION = 1;
/** Fixed model step; the recorder never stores wall-clock frames. */
export const REPLAY_STEP = 1 / 120;
/** Text limit for the file input and the codec. */
export const MAX_REPLAY_BYTES = 8 * 1024 * 1024;
/** Five model minutes: the ordinary fight is 90 s plus countdown and ending. */
export const MAX_REPLAY_STEPS = 120 * 300;
/** Local builds have no commit SHA; the file says so instead of inventing one. */
export const LOCAL_BUILD = 'local';

export type ReplayTransitionType = 'start' | 'pause' | 'resume';

export interface ReplayHeld {
  left: boolean; right: boolean; down: boolean; up: boolean; block: boolean;
  jump: boolean; dodge: boolean; light: boolean; heavy: boolean; leadKick: boolean; rearKick: boolean;
}
export interface ReplayInputStep {
  step: number;
  /** Held frame when it changed at this step; otherwise the previous frame continues. */
  held?: ReplayHeld;
  /** Ordered device events of this step. Every step is replayable as an evented input. */
  events?: InputEvent[];
}
export interface ReplayTransition { step: number; type: ReplayTransitionType }
export interface ReplayCommand { step: number; actor: 'player' | 'worker'; kind: Attack; hand: 'left' | 'right' | null }
export interface ReplayContact {
  step: number; time: number; type: 'hit' | 'block' | 'break' | 'miss' | 'jump' | 'land' | 'start' | 'finish';
  target: 'player' | 'worker'; attack?: Attack; power: number; strike?: number;
}
export interface ReplayActionState {
  kind: Attack; time: number; connected: boolean; contacts?: number[];
  result?: 'hit' | 'block'; opening?: 'hit' | 'block'; chain?: number; hand?: 'left' | 'right';
}
export interface ReplayFighterState {
  x: number; y: number; facing: 1 | -1; hp: number; maxHp: number; guard: number;
  crouch: boolean; blocking: boolean; stun: number; stop: number;
  reaction: Fighter['reaction']; action: ReplayActionState | null;
}
export interface ReplayFinalState {
  phase: Phase; time: number; remaining: number; hitstop: number;
  combo: number; comboTime: number; hits: number; blocked: number;
  player: ReplayFighterState; worker: ReplayFighterState;
}
export interface ReplayConfig {
  difficulty: Difficulty;
  training: boolean;
  dummy: Fight['training']['dummy'];
}
export interface FightReplay {
  kind: typeof REPLAY_KIND;
  version: typeof REPLAY_VERSION;
  build: string;
  step: number;
  config: ReplayConfig;
  profile: MovesProfile;
  steps: number;
  truncated: boolean;
  transitions: ReplayTransition[];
  inputs: ReplayInputStep[];
  commands: ReplayCommand[];
  contacts: ReplayContact[];
  final: ReplayFinalState;
}

export class ReplayError extends Error {}

const ATTACKS = Object.keys(moves) as Attack[];
const BOXER_ATTACKS = ATTACKS.filter(kind => !workerAttacks.includes(kind));
const WORKER_ATTACKS = new Set<Attack>(workerAttacks);
const PRESS_BUTTONS: readonly PressButton[] = ['light', 'heavy', 'leadKick', 'rearKick'];
const EVENT_TYPES: readonly ReplayContact['type'][] = ['hit', 'block', 'break', 'miss', 'jump', 'land', 'start', 'finish'];
const PHASES: readonly Phase[] = ['menu', 'countdown', 'fighting', 'ending', 'paused', 'win', 'loss', 'draw'];
const REACTIONS = ['light', 'heavy', 'launch', 'down', 'guard', 'getup'] as const;
const DUMMIES: readonly Fight['training']['dummy'][] = ['idle', 'guard', 'after-hit', 'cpu'];
const DIFFICULTIES: readonly Difficulty[] = ['street', 'warmup'];
const HELD_FIELDS = ['left', 'right', 'down', 'up', 'block', 'jump', 'dodge', 'light', 'heavy', 'leadKick', 'rearKick'] as const;
const DIRECTIONS_FIELDS = ['left', 'right', 'down', 'up', 'block'] as const;
const ACTION_FIELDS = ['kind', 'time', 'connected', 'contacts', 'result', 'opening', 'chain', 'hand'] as const;
const FIGHTER_FIELDS = ['x', 'y', 'facing', 'hp', 'maxHp', 'guard', 'crouch', 'blocking', 'stun', 'stop', 'reaction', 'action'] as const;

type Data = Record<string, unknown>;
const isRecord = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);

function scope(where: string) {
  const bad = (field: string): never => { throw new ReplayError(`${where}: недопустимое поле «${field}».`); };
  return {
    bad,
    object: (value: unknown, field: string): Data => isRecord(value) ? value : bad(field),
    keys: (value: Data, allowed: readonly string[]): void => {
      const extra = Object.keys(value).find(key => !allowed.includes(key));
      if (extra !== undefined) throw new ReplayError(`${where}: неизвестное поле «${extra}».`);
    },
    array: (value: unknown, field: string, max = Number.POSITIVE_INFINITY): unknown[] =>
      Array.isArray(value) && value.length <= max ? value : bad(field),
    bool: (value: unknown, field: string): boolean => typeof value === 'boolean' ? value : bad(field),
    num: (value: unknown, min: number, max: number, field: string): number =>
      typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : bad(field),
    int: (value: unknown, min: number, max: number, field: string): number =>
      typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : bad(field),
    str: (value: unknown, field: string, max: number): string =>
      typeof value === 'string' && value.length > 0 && value.length <= max ? value : bad(field),
    oneOf: <T extends string | number>(value: unknown, allowed: readonly T[], field: string): T =>
      allowed.includes(value as T) ? value as T : bad(field),
    nullable: <T>(value: unknown, parse: (value: unknown) => T): T | null => value === null ? null : parse(value),
  };
}

function attackOf(actor: 'player' | 'worker', value: unknown): Attack {
  if (typeof value !== 'string' || !ATTACKS.includes(value as Attack)) throw new ReplayError('Файл боя: неизвестный приём.');
  if ((actor === 'worker') !== WORKER_ATTACKS.has(value as Attack)) throw new ReplayError('Файл боя: приём принадлежит другому бойцу.');
  return value as Attack;
}

function cloneEvent(event: InputEvent): InputEvent {
  return event.type === 'directions' ? { type: 'directions', frame: { ...event.frame } } : { ...event };
}

function heldOf(input: Input): ReplayHeld {
  return {
    left: !!input.left, right: !!input.right, down: !!input.down, up: !!input.up, block: !!input.block,
    jump: !!input.jump, dodge: !!input.dodge, light: !!input.light, heavy: !!input.heavy,
    leadKick: !!input.leadKick, rearKick: !!input.rearKick,
  };
}
const idleHeld = (): ReplayHeld => ({ ...heldOf(idleInput()) });
function sameHeld(a: ReplayHeld, b: ReplayHeld): boolean {
  return HELD_FIELDS.every(field => a[field] === b[field]);
}

function cloneAction(action: Fighter['action']): ReplayActionState | null {
  if (!action) return null;
  return {
    kind: action.kind, time: action.time, connected: action.connected,
    ...(action.contacts ? { contacts: [...action.contacts] } : {}),
    ...(action.result ? { result: action.result } : {}),
    ...(action.opening ? { opening: action.opening } : {}),
    ...(action.chain !== undefined ? { chain: action.chain } : {}),
    ...(action.hand ? { hand: action.hand } : {}),
  };
}
function fighterFinal(f: Fighter): ReplayFighterState {
  return {
    x: f.x, y: f.y, facing: f.facing, hp: f.hp, maxHp: f.maxHp, guard: f.guard,
    crouch: f.crouch, blocking: f.blocking, stun: f.stun, stop: f.stop,
    reaction: f.reaction, action: cloneAction(f.action),
  };
}
/** Diagnostic checkpoint: the whole comparable model state, not a rendered frame. */
export function fightReplayFinal(fight: Fight): ReplayFinalState {
  return {
    phase: fight.phase, time: fight.time, remaining: fight.remaining, hitstop: fight.hitstop,
    combo: fight.combo, comboTime: fight.comboTime, hits: fight.hits, blocked: fight.blocked,
    player: fighterFinal(fight.player), worker: fighterFinal(fight.worker),
  };
}
function eventRecords(fight: Fight, step: number): ReplayContact[] {
  return fight.events.map(event => ({
    step, time: fight.time, type: event.type, target: event.target,
    ...(event.attack ? { attack: event.attack } : {}), power: event.power,
    ...(event.strike !== undefined ? { strike: event.strike } : {}),
  }));
}

/** Builds one recording from the session it was created for; the caller discards it on restart. */
export class FightReplayRecorder {
  readonly config: ReplayConfig;
  readonly build: string;
  private readonly profileText: string;
  private readonly profile: MovesProfile;
  private steps = 0;
  private truncated = false;
  private frozenFinal: ReplayFinalState | null = null;
  private held: ReplayHeld = idleHeld();
  private lastPlayerAction: Fighter['action'] = null;
  private lastWorkerAction: Fighter['action'] = null;
  private readonly transitions: ReplayTransition[] = [];
  private readonly inputs: ReplayInputStep[] = [];
  private readonly commands: ReplayCommand[] = [];
  private readonly contacts: ReplayContact[] = [];

  constructor(config: ReplayConfig & { build: string }, profile: CelsSnapshot) {
    this.config = { difficulty: config.difficulty, training: config.training, dummy: config.dummy };
    this.build = config.build;
    this.profileText = serializeMovesProfile(profile);
    this.profile = JSON.parse(this.profileText) as MovesProfile;
  }

  get stepCount(): number { return this.steps; }
  get isTruncated(): boolean { return this.truncated; }

  transition(type: ReplayTransitionType): void {
    if (this.truncated) return;
    this.transitions.push({ step: this.steps, type });
  }

  /** Call immediately after one `FightSession.step(input, REPLAY_STEP)`; only reads the state and events. */
  record(fight: Fight, input: Input): void {
    if (this.truncated) return;
    if (!Array.isArray(input.events)) throw new ReplayError('Запись боя принимает только ввод устройства с упорядоченными событиями.');
    if (this.steps >= MAX_REPLAY_STEPS) { this.truncated = true; return; }

    const held = heldOf(input);
    const events = input.events.map(cloneEvent);
    if (!sameHeld(held, this.held) || events.length) {
      this.inputs.push({ step: this.steps, ...(sameHeld(held, this.held) ? {} : { held: { ...held } }), ...(events.length ? { events } : {}) });
      this.held = held;
    }

    const player = fight.player.action, worker = fight.worker.action;
    if (player && player !== this.lastPlayerAction) this.commands.push({ step: this.steps, actor: 'player', kind: player.kind, hand: player.hand ?? null });
    if (worker && worker !== this.lastWorkerAction) this.commands.push({ step: this.steps, actor: 'worker', kind: worker.kind, hand: worker.hand ?? null });
    this.lastPlayerAction = player; this.lastWorkerAction = worker;
    this.contacts.push(...eventRecords(fight, this.steps));
    this.steps++;
    if (this.steps >= MAX_REPLAY_STEPS) { this.truncated = true; this.frozenFinal = fightReplayFinal(fight); }
  }

  /** A complete, still unvalidated file object; recording of another build or a changed profile is refused. */
  snapshot(fight: Fight, profile: CelsSnapshot): FightReplay {
    if (serializeMovesProfile(profile) !== this.profileText) {
      throw new ReplayError('Профиль приёмов изменился во время записи боя; такой файл не воспроизводится.');
    }
    if (!this.transitions.some(transition => transition.type === 'start')) throw new ReplayError('Бой ещё не начинался: в записи нет старта.');
    const final = this.truncated && this.frozenFinal ? this.frozenFinal : fightReplayFinal(fight);
    return {
      kind: REPLAY_KIND, version: REPLAY_VERSION, build: this.build, step: REPLAY_STEP,
      config: { ...this.config }, profile: this.profile, steps: this.steps, truncated: this.truncated,
      transitions: this.transitions.map(transition => ({ ...transition })),
      inputs: this.inputs.map(entry => ({
        step: entry.step,
        ...(entry.held ? { held: { ...entry.held } } : {}),
        ...(entry.events ? { events: entry.events.map(cloneEvent) } : {}),
      })),
      commands: this.commands.map(command => ({ ...command })),
      contacts: this.contacts.map(contact => ({ ...contact })),
      final,
    };
  }
}

export function fightReplayFileName(fight: Fight): string {
  return `mu-boxer-fight-${fight.difficulty}-${fight.time.toFixed(1)}s.json`;
}

/** Serializes and enforces the file limit; an oversized recording is refused, never silently cut. */
export function serializeFightReplay(replay: FightReplay): string {
  const text = JSON.stringify(replay, null, 2);
  if (text.length > MAX_REPLAY_BYTES) throw new ReplayError(`Файл боя больше ${MAX_REPLAY_BYTES / 1024 / 1024} МБ.`);
  return text;
}

/** The file names the build it was recorded on; another revision is a hard refusal. Local builds match only local builds and are flagged by the checker. */
export function assertReplayBuild(replay: FightReplay, build?: string): void {
  if (build === undefined) return;
  if (replay.build !== build) {
    throw new ReplayError(`Файл боя записан на сборке ${replay.build}, текущая сборка ${build}. Повтор возможен только на той же ревизии.`);
  }
}

function parseHeld(raw: unknown, where: string): ReplayHeld {
  const s = scope(where), v = s.object(raw, 'held');
  s.keys(v, HELD_FIELDS);
  return {
    left: s.bool(v.left, 'left'), right: s.bool(v.right, 'right'), down: s.bool(v.down, 'down'), up: s.bool(v.up, 'up'),
    block: s.bool(v.block, 'block'), jump: s.bool(v.jump, 'jump'), dodge: s.bool(v.dodge, 'dodge'),
    light: s.bool(v.light, 'light'), heavy: s.bool(v.heavy, 'heavy'),
    leadKick: s.bool(v.leadKick, 'leadKick'), rearKick: s.bool(v.rearKick, 'rearKick'),
  };
}
function parseDirectionFrame(raw: unknown, where: string): DirectionFrame {
  const s = scope(where), v = s.object(raw, 'frame');
  s.keys(v, DIRECTIONS_FIELDS);
  return {
    left: s.bool(v.left, 'left'), right: s.bool(v.right, 'right'), down: s.bool(v.down, 'down'),
    up: s.bool(v.up, 'up'), block: s.bool(v.block, 'block'),
  };
}
function parseInputEvent(raw: unknown, where: string): InputEvent {
  const s = scope(where), v = s.object(raw, 'событие'), type = s.oneOf(v.type, ['directions', 'press', 'attack'] as const, 'type');
  if (type === 'directions') {
    s.keys(v, ['type', 'frame']);
    return { type, frame: parseDirectionFrame(v.frame, `${where}: направления`) };
  }
  if (type === 'press') {
    s.keys(v, ['type', 'button']);
    return { type, button: s.oneOf(v.button, PRESS_BUTTONS, 'button') };
  }
  s.keys(v, ['type', 'kind']);
  return { type, kind: s.oneOf(v.kind, BOXER_ATTACKS, 'kind') };
}
function parseAction(raw: unknown, actor: 'player' | 'worker'): ReplayActionState {
  const s = scope(`Файл боя: действие ${actor}`), v = s.object(raw, 'action');
  s.keys(v, ACTION_FIELDS);
  const kind = attackOf(actor, v.kind);
  const contacts = v.contacts === undefined ? undefined : (s.array(v.contacts, 'contacts', 8) as unknown[]).map(strike => s.int(strike, 0, 3, 'contacts'));
  const chain = v.chain === undefined ? undefined : s.int(v.chain, 0, 2, 'chain');
  const hand = v.hand === undefined ? undefined : s.oneOf(v.hand, ['left', 'right'] as const, 'hand');
  if (hand !== undefined && kind !== 'heavy') throw new ReplayError('Файл боя: рука указана у приёма без смены рук.');
  return {
    kind, time: s.num(v.time, 0, 1e7, 'time'), connected: s.bool(v.connected, 'connected'),
    ...(contacts ? { contacts } : {}),
    ...(v.result === undefined ? {} : { result: s.oneOf(v.result, ['hit', 'block'] as const, 'result') }),
    ...(v.opening === undefined ? {} : { opening: s.oneOf(v.opening, ['hit', 'block'] as const, 'opening') }),
    ...(chain === undefined ? {} : { chain }),
    ...(hand === undefined ? {} : { hand }),
  };
}
function parseFighter(raw: unknown, actor: 'player' | 'worker', maxHp: number): ReplayFighterState {
  const where = `Файл боя: ${actor === 'player' ? 'Боксёр' : 'Рабочий'}`, s = scope(where), v = s.object(raw, 'fighter');
  s.keys(v, FIGHTER_FIELDS);
  if (v.maxHp !== maxHp) s.bad('maxHp');
  return {
    x: s.num(v.x, 215, 1385, 'x'), y: s.num(v.y, 0, 1000, 'y'), facing: s.oneOf(v.facing, [1, -1] as const, 'facing'),
    hp: s.int(v.hp, 0, maxHp, 'hp'), maxHp, guard: s.num(v.guard, 0, 100, 'guard'),
    crouch: s.bool(v.crouch, 'crouch'), blocking: s.bool(v.blocking, 'blocking'),
    stun: s.num(v.stun, 0, 10, 'stun'), stop: s.num(v.stop, 0, 10, 'stop'),
    reaction: s.nullable(v.reaction, value => s.oneOf(value, REACTIONS, 'reaction')),
    action: v.action === null ? null : parseAction(v.action, actor),
  };
}
function parseFinal(raw: unknown): ReplayFinalState {
  const s = scope('Файл боя: итог'), v = s.object(raw, 'final');
  s.keys(v, ['phase', 'time', 'remaining', 'hitstop', 'combo', 'comboTime', 'hits', 'blocked', 'player', 'worker']);
  const model = createFightState('street');
  return {
    phase: s.oneOf(v.phase, PHASES, 'phase'), time: s.num(v.time, 0, 1e7, 'time'),
    remaining: s.num(v.remaining, 0, model.remaining, 'remaining'), hitstop: s.num(v.hitstop, 0, 10, 'hitstop'),
    combo: s.int(v.combo, 0, 1e9, 'combo'), comboTime: s.num(v.comboTime, 0, 2, 'comboTime'),
    hits: s.int(v.hits, 0, 1e9, 'hits'), blocked: s.int(v.blocked, 0, 1e9, 'blocked'),
    player: parseFighter(v.player, 'player', model.player.maxHp),
    worker: parseFighter(v.worker, 'worker', model.worker.maxHp),
  };
}
function parseTransitions(raw: unknown, steps: number): ReplayTransition[] {
  const s = scope('Файл боя: переходы'), list = s.array(raw, 'transitions', steps * 2 + 2);
  const transitions: ReplayTransition[] = [];
  let started = false, paused = false, previous = 0;
  for (const [index, entry] of (list as unknown[]).entries()) {
    const t = scope(`Файл боя: переход ${index + 1}`), v = t.object(entry, 'transition');
    t.keys(v, ['step', 'type']);
    const step = t.int(v.step, 0, steps, 'step'), type = t.oneOf(v.type, ['start', 'pause', 'resume'] as const, 'type');
    if (step < previous) throw new ReplayError('Файл боя: переходы идут не по порядку.');
    previous = step;
    if (type === 'start') {
      if (started || step !== 0 || index !== 0) throw new ReplayError('Файл боя: старт должен быть ровно один и в начале.');
      started = true;
    } else if (type === 'pause') {
      if (!started || paused) throw new ReplayError('Файл боя: пауза не следует за активным боем.');
      paused = true;
    } else {
      if (!started || !paused) throw new ReplayError('Файл боя: продолжение без паузы.');
      paused = false;
    }
    transitions.push({ step, type });
  }
  if (!started) throw new ReplayError('Файл боя: нет старта записи.');
  return transitions;
}
function parseInputs(raw: unknown, steps: number): ReplayInputStep[] {
  const s = scope('Файл боя: ввод'), list = s.array(raw, 'inputs', steps);
  let previous = -1;
  return list.map((entry, index) => {
    const t = scope(`Файл боя: ввод ${index + 1}`), v = t.object(entry, 'input');
    t.keys(v, ['step', 'held', 'events']);
    const step = t.int(v.step, 0, steps - 1, 'step');
    if (step <= previous) throw new ReplayError('Файл боя: шаги ввода идут не по порядку.');
    previous = step;
    const held = v.held === undefined ? undefined : parseHeld(v.held, `Файл боя: ввод ${index + 1}: удержания`);
    const events = v.events === undefined ? undefined : (t.array(v.events, 'events', 16) as unknown[]).map((event, eventIndex) =>
      parseInputEvent(event, `Файл боя: ввод ${index + 1}, событие ${eventIndex + 1}`));
    if (!held && !events) throw new ReplayError('Файл боя: пустой шаг ввода.');
    return { step, ...(held ? { held } : {}), ...(events ? { events } : {}) };
  });
}
function parseCommands(raw: unknown, steps: number): ReplayCommand[] {
  const s = scope('Файл боя: команды'), list = s.array(raw, 'commands', steps * 2);
  let previous = -1;
  return list.map((entry, index) => {
    const t = scope(`Файл боя: команда ${index + 1}`), v = t.object(entry, 'command');
    t.keys(v, ['step', 'actor', 'kind', 'hand']);
    const step = t.int(v.step, 0, steps - 1, 'step');
    if (step < previous) throw new ReplayError('Файл боя: команды идут не по порядку.');
    previous = step;
    const actor = t.oneOf(v.actor, ['player', 'worker'] as const, 'actor');
    return { step, actor, kind: attackOf(actor, v.kind), hand: v.hand === null ? null : t.oneOf(v.hand, ['left', 'right'] as const, 'hand') };
  });
}
function parseContacts(raw: unknown, steps: number): ReplayContact[] {
  const s = scope('Файл боя: события'), list = s.array(raw, 'contacts', steps * 8);
  let previous = -1;
  return list.map((entry, index) => {
    const t = scope(`Файл боя: событие ${index + 1}`), v = t.object(entry, 'contact');
    t.keys(v, ['step', 'time', 'type', 'target', 'attack', 'power', 'strike']);
    const step = t.int(v.step, 0, steps - 1, 'step');
    if (step < previous) throw new ReplayError('Файл боя: события идут не по порядку.');
    previous = step;
    return {
      step, time: t.num(v.time, 0, 1e7, 'time'), type: t.oneOf(v.type, EVENT_TYPES, 'type'),
      target: t.oneOf(v.target, ['player', 'worker'] as const, 'target'),
      ...(v.attack === undefined ? {} : { attack: t.oneOf(v.attack, ATTACKS, 'attack') }),
      power: t.num(v.power, -1e6, 1e6, 'power'),
      ...(v.strike === undefined ? {} : { strike: t.int(v.strike, 0, 3, 'strike') }),
    };
  });
}

function validateReplay(raw: unknown): FightReplay {
  const s = scope('Файл боя'), v = s.object(raw, 'Файл боя');
  s.keys(v, ['kind', 'version', 'build', 'step', 'config', 'profile', 'steps', 'truncated', 'transitions', 'inputs', 'commands', 'contacts', 'final']);
  if (v.kind !== REPLAY_KIND) throw new ReplayError('Это не файл записи боя.');
  if (v.version !== REPLAY_VERSION) throw new ReplayError(`Неподдерживаемая версия записи боя: ${String(v.version)}.`);
  const build = s.str(v.build, 'build', 128);
  if (Math.abs(s.num(v.step, 0, 1, 'step') - REPLAY_STEP) > 1e-12) throw new ReplayError('Файл боя записан с другим шагом симуляции.');
  const steps = s.int(v.steps, 0, MAX_REPLAY_STEPS, 'steps');
  const truncated = s.bool(v.truncated, 'truncated');
  if (truncated && steps < MAX_REPLAY_STEPS) throw new ReplayError('Файл боя: отметка ограничения без достигнутого предела.');
  const c = s.object(v.config, 'config'), configScope = scope('Файл боя: конфигурация');
  configScope.keys(c, ['difficulty', 'training', 'dummy']);
  const config: ReplayConfig = {
    difficulty: configScope.oneOf(c.difficulty, DIFFICULTIES, 'difficulty'),
    training: configScope.bool(c.training, 'training'),
    dummy: configScope.oneOf(c.dummy, DUMMIES, 'dummy'),
  };
  try {
    validateMovesProfile(v.profile);
  } catch (error) {
    throw new ReplayError(`Файл боя: профиль несовместим (${error instanceof Error ? error.message : String(error)}).`);
  }
  return {
    kind: REPLAY_KIND, version: REPLAY_VERSION, build, step: REPLAY_STEP, config,
    profile: v.profile as MovesProfile, steps, truncated,
    transitions: parseTransitions(v.transitions, steps),
    inputs: parseInputs(v.inputs, steps),
    commands: parseCommands(v.commands, steps),
    contacts: parseContacts(v.contacts, steps),
    final: parseFinal(v.final),
  };
}

export interface ParseReplayOptions { build?: string }
/** Validates the whole file, including the embedded profile, before anything is applied. */
export function parseFightReplay(text: string, options: ParseReplayOptions = {}): FightReplay {
  if (text.length > MAX_REPLAY_BYTES) throw new ReplayError(`Файл боя больше ${MAX_REPLAY_BYTES / 1024 / 1024} МБ.`);
  let root: unknown;
  try { root = JSON.parse(text); } catch { throw new ReplayError('Файл не содержит корректный JSON.'); }
  const replay = validateReplay(root);
  assertReplayBuild(replay, options.build);
  return replay;
}

/** Rebuilds the recorded session and feeds exactly one recorded input per fixed model step. */
export class FightReplayRunner {
  readonly replay: FightReplay;
  readonly session: FightSession;
  readonly contacts: ReplayContact[] = [];
  readonly commands: ReplayCommand[] = [];
  private readonly inputs: Map<number, ReplayInputStep>;
  private readonly transitions: ReplayTransition[];
  private transitionIndex = 0;
  private index = 0;
  private finished = false;
  private held: ReplayHeld = idleHeld();
  private lastPlayerAction: Fighter['action'] = null;
  private lastWorkerAction: Fighter['action'] = null;

  constructor(replay: FightReplay) {
    this.replay = replay;
    this.inputs = new Map(replay.inputs.map(entry => [entry.step, entry]));
    this.transitions = replay.transitions;
    this.session = new FightSession(replay.config.difficulty, replay.config.training, undefined, createMoveCatalog(validateMovesProfile(replay.profile)));
    this.session.state.training.dummy = replay.config.dummy;
  }

  get fight(): Fight { return this.session.state; }
  get stepIndex(): number { return this.index; }
  get totalSteps(): number { return this.replay.steps; }
  get done(): boolean { return this.finished; }

  private applyTransitions(step: number): void {
    while (this.transitionIndex < this.transitions.length && this.transitions[this.transitionIndex]!.step === step) {
      const type = this.transitions[this.transitionIndex]!.type;
      if (type === 'start') this.session.start();
      else if (type === 'pause') this.session.pause();
      else { this.session.resume(); this.session.clearInput(); }
      this.transitionIndex++;
    }
  }

  private inputFor(step: number): Input {
    // A sparse entry means the previous held frame and no device events; the initial frame is idle.
    const entry = this.inputs.get(step);
    if (entry?.held) this.held = { ...entry.held };
    return {
      left: this.held.left, right: this.held.right, down: this.held.down, up: this.held.up, block: this.held.block,
      jump: this.held.jump, dodge: this.held.dodge, light: this.held.light, heavy: this.held.heavy,
      leadKick: this.held.leadKick, rearKick: this.held.rearKick,
      events: (entry?.events ?? []).map(cloneEvent),
    };
  }

  private track(): void {
    const fight = this.fight, step = this.index;
    const player = fight.player.action, worker = fight.worker.action;
    if (player && player !== this.lastPlayerAction) this.commands.push({ step, actor: 'player', kind: player.kind, hand: player.hand ?? null });
    if (worker && worker !== this.lastWorkerAction) this.commands.push({ step, actor: 'worker', kind: worker.kind, hand: worker.hand ?? null });
    this.lastPlayerAction = player; this.lastWorkerAction = worker;
    this.contacts.push(...eventRecords(fight, step));
  }

  /** One fixed model step; false when the recording and its final transitions are exhausted. */
  step(): boolean {
    if (this.finished) return false;
    this.applyTransitions(this.index);
    if (this.index >= this.replay.steps) { this.finished = true; return false; }
    this.session.step(this.inputFor(this.index), this.replay.step);
    this.track();
    this.index++;
    if (this.index >= this.replay.steps) {
      this.applyTransitions(this.index);
      this.finished = true;
    }
    return true;
  }

  run(): void { while (this.step()) { /* one fixed step per call */ } }
}

export interface ReplayCheckOptions { build?: string; maxMismatches?: number }
export interface ReplayCheck {
  ok: boolean; mismatches: string[]; mismatchCount: number;
  build: string; localBuild: boolean;
  steps: number; contacts: number; commands: number;
  final: ReplayFinalState;
}

const near = (a: number, b: number, tolerance = 1e-6): boolean => Math.abs(a - b) <= tolerance;

function compareFinal(expected: ReplayFinalState, actual: ReplayFinalState, push: (message: string) => void): void {
  if (expected.phase !== actual.phase) push(`final.phase: ${actual.phase} != ${expected.phase}`);
  for (const field of ['time', 'remaining', 'hitstop', 'comboTime'] as const) {
    if (!near(expected[field], actual[field])) push(`final.${field}: ${actual[field]} != ${expected[field]}`);
  }
  for (const field of ['combo', 'hits', 'blocked'] as const) {
    if (expected[field] !== actual[field]) push(`final.${field}: ${actual[field]} != ${expected[field]}`);
  }
  for (const actor of ['player', 'worker'] as const) {
    const e = expected[actor], a = actual[actor];
    for (const field of ['x', 'y', 'guard', 'stun', 'stop'] as const) {
      if (!near(e[field], a[field])) push(`final.${actor}.${field}: ${a[field]} != ${e[field]}`);
    }
    for (const field of ['hp', 'maxHp', 'facing'] as const) {
      if (e[field] !== a[field]) push(`final.${actor}.${field}: ${a[field]} != ${e[field]}`);
    }
    for (const field of ['crouch', 'blocking', 'reaction'] as const) {
      if (e[field] !== a[field]) push(`final.${actor}.${field}: ${String(a[field])} != ${String(e[field])}`);
    }
    const ea = e.action, aa = a.action;
    if ((ea === null) !== (aa === null)) { push(`final.${actor}.action: ${aa ? aa.kind : 'null'} != ${ea ? ea.kind : 'null'}`); continue; }
    if (!ea || !aa) continue;
    if (ea.kind !== aa.kind) push(`final.${actor}.action.kind: ${aa.kind} != ${ea.kind}`);
    if (!near(ea.time, aa.time)) push(`final.${actor}.action.time: ${aa.time} != ${ea.time}`);
    if (ea.connected !== aa.connected) push(`final.${actor}.action.connected: ${aa.connected} != ${ea.connected}`);
    for (const field of ['result', 'opening', 'chain', 'hand'] as const) {
      if (ea[field] !== aa[field]) push(`final.${actor}.action.${field}: ${String(aa[field])} != ${String(ea[field])}`);
    }
    if (JSON.stringify(ea.contacts) !== JSON.stringify(aa.contacts)) {
      push(`final.${actor}.action.contacts: ${JSON.stringify(aa.contacts)} != ${JSON.stringify(ea.contacts)}`);
    }
  }
}

function compareContacts(expected: ReplayContact[], actual: ReplayContact[], push: (message: string) => void): void {
  if (expected.length !== actual.length) push(`contacts: повтор ${actual.length} != запись ${expected.length}`);
  const limit = Math.min(expected.length, actual.length);
  for (let index = 0; index < limit; index++) {
    const e = expected[index]!, a = actual[index]!;
    const same = e.step === a.step && near(e.time, a.time) && e.type === a.type && e.target === a.target
      && e.attack === a.attack && e.strike === a.strike && near(e.power, a.power);
    if (!same) push(`contact ${index}: ${JSON.stringify(a)} != ${JSON.stringify(e)}`);
  }
}
function compareCommands(expected: ReplayCommand[], actual: ReplayCommand[], push: (message: string) => void): void {
  if (expected.length !== actual.length) push(`commands: повтор ${actual.length} != запись ${expected.length}`);
  const limit = Math.min(expected.length, actual.length);
  for (let index = 0; index < limit; index++) {
    const e = expected[index]!, a = actual[index]!;
    if (e.step !== a.step || e.actor !== a.actor || e.kind !== a.kind || e.hand !== a.hand) {
      push(`command ${index}: ${JSON.stringify(a)} != ${JSON.stringify(e)}`);
    }
  }
}

/** Replays the whole file on the current model and compares commands, events and the final state. */
export function checkFightReplay(replay: FightReplay, options: ReplayCheckOptions = {}): ReplayCheck {
  assertReplayBuild(replay, options.build);
  const limit = options.maxMismatches ?? 20;
  const mismatches: string[] = [];
  const push = (message: string): void => { if (mismatches.length < limit) mismatches.push(message); };
  let mismatchCount = 0;
  const count = (message: string): void => { mismatchCount++; push(message); };
  const runner = new FightReplayRunner(replay);
  try {
    runner.run();
  } catch (error) {
    count(`повтор упал: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (runner.stepIndex !== replay.steps) count(`steps: повтор ${runner.stepIndex} != запись ${replay.steps}`);
  compareContacts(replay.contacts, runner.contacts, count);
  compareCommands(replay.commands, runner.commands, count);
  const final = fightReplayFinal(runner.fight);
  compareFinal(replay.final, final, count);
  return {
    ok: mismatchCount === 0, mismatches, mismatchCount,
    build: replay.build, localBuild: replay.build === LOCAL_BUILD,
    steps: runner.stepIndex, contacts: runner.contacts.length, commands: runner.commands.length, final,
  };
}
