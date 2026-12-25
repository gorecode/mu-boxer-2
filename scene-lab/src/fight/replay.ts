import { checkSharedActionFacts, type ActionFactFault } from './action-facts.ts';
import { createMoveCatalog, moves, type Attack, type CelsSnapshot, type MoveCatalog } from './moves.ts';
import { maxChain } from './commands.ts';
import { serializeMovesProfile, validateMovesProfile, type MovesProfile } from './profile.ts';
import { FightSession, type RoundSeeds } from './session.ts';
import { createFightState, legacyMatch } from './state.ts';
import { FIGHTERS, fighterAttackGrants, fighterVitals, type FighterRegistry } from './fighters.ts';
import { STEP_SECONDS } from './time.ts';
import { ARENAS, DEFAULT_ARENA_ID, type ArenaId, type ArenaRegistry } from './arenas.ts';
import type { FightInput } from './control-input.ts';
import type { Difficulty } from './difficulty.ts';
import type { DirectionFrame, FightEvent, FightView, InputEvent, MatchConfig, Phase, PressButton } from './types.ts';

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
 * The initial fight state is rebuilt from `difficulty`/`training`/`dummy`, the
 * embedded move profile and the recorded seat composition; files of another
 * format version or another build are rejected as a whole before a session is
 * created. A recorded action checkpoint must fit the embedded profile's move
 * duration, strike windows and the model's connection bookkeeping. Those shared
 * facts are decided once in `action-facts.ts` and reused by the moment codec.
 *
 * The seat composition (#516) rides in `config.match`: the registered fighter in
 * each DTO slot and the controllers the fight ran with. Validation derives every
 * seat's answerable attack kinds from that occupant's own grants — an idle-only
 * fighter such as the Officer names no attack anywhere in the file — and both
 * final-state hp ceilings from the occupants' vitals slots; nothing is guessed
 * from the slot names. A file without `match` predates the field and keeps the
 * legacy default composition under the same version and build checks. Import
 * refuses an unregistered id and a controller pair other than the supported
 * «human p1 against AI p2» before a session exists; already-rejected fixtures
 * stay rejected.
 */
export const REPLAY_KIND = 'mu-boxer-fight-replay';
export const REPLAY_VERSION = 1;
/** Fixed model step; the recorder never stores wall-clock frames. */
export const REPLAY_STEP = STEP_SECONDS;
/** Text limit for the file input and the codec. */
export const MAX_REPLAY_BYTES = 8 * 1024 * 1024;
/** Five model minutes: the ordinary fight is 90 s plus countdown and ending. */
export const MAX_REPLAY_STEPS = 120 * 300;
/** Local builds have no commit SHA; the file says so instead of inventing one. */
export const LOCAL_BUILD = 'local';

export type ReplayTransitionType = 'start' | 'pause' | 'resume';

export interface ReplayInputStep {
  step: number;
  /** Held frame when it changed at this step; otherwise the previous frame continues. */
  held?: DirectionFrame;
  /** Held attack buttons when they changed at this step (empty array records a release). */
  buttons?: PressButton[];
  /** One-shot movement requests of this step; recorded only when true. */
  jump?: boolean;
  dodge?: boolean;
  /** The directions the fresh dodge press captured at its edge (#770); recorded only beside `dodge`. */
  dodgeContext?: DirectionFrame;
  /** Ordered device events of this step. */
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
  reaction: FightView['player']['reaction']; action: ReplayActionState | null;
}
export interface ReplayFinalState {
  phase: Phase; time: number; remaining: number; hitstop: number;
  combo: number; comboTime: number; hits: number; blocked: number;
  player: ReplayFighterState; worker: ReplayFighterState;
}
export interface ReplayConfig {
  difficulty: Difficulty;
  training: boolean;
  dummy: FightView['training']['dummy'];
  /** The recorded seat composition: registry ids plus controllers (#516); every file names one. */
  match: MatchConfig;
  /** Absent in older files, which ran with the default seed zero. */
  seeds?: RoundSeeds;
}
/** Presentation-only identity of a recording: it never enters the simulation config or replay checks. */
export interface ReplayPresentation {
  readonly arena: ArenaId;
}
/** What a recording caller names up front; the composition defaults to the legacy pair. */
export type ReplayRecordingConfig = Omit<ReplayConfig, 'match' | 'seeds'> & { match?: MatchConfig };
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
  /** Optional presentation identity; legacy files without it resolve the explicit courtyard. */
  presentation?: ReplayPresentation;
}

export class ReplayError extends Error {}

const ATTACKS = Object.keys(moves) as Attack[];
const PRESS_BUTTONS: readonly PressButton[] = ['light', 'heavy', 'leadKick', 'rearKick'];
const EVENT_TYPES: readonly ReplayContact['type'][] = ['hit', 'block', 'break', 'miss', 'jump', 'land', 'start', 'finish'];
const PHASES: readonly Phase[] = ['menu', 'countdown', 'fighting', 'ending', 'paused', 'win', 'loss', 'draw'];
const REACTIONS = ['light', 'heavy', 'launch', 'down', 'guard', 'getup'] as const;
const DUMMIES: readonly FightView['training']['dummy'][] = ['idle', 'guard', 'after-hit', 'cpu'];
const DIFFICULTIES: readonly Difficulty[] = ['street', 'warmup'];
const CONTROLLERS: readonly MatchConfig['controllers']['p1'][] = ['human', 'ai'];
const SUPPORTED_CONTROLLERS: MatchConfig['controllers'] = { p1: 'human', p2: 'ai' };
const DIRECTIONS_FIELDS = ['left', 'right', 'down', 'up', 'block'] as const;
const ACTION_FIELDS = ['kind', 'time', 'connected', 'contacts', 'result', 'opening', 'chain', 'hand'] as const;
const FIGHTER_FIELDS = ['x', 'y', 'facing', 'hp', 'maxHp', 'guard', 'crouch', 'blocking', 'stun', 'stop', 'reaction', 'action'] as const;

type Data = Record<string, unknown>;
const isRecord = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The DTO slot's occupant: the identity every seat check derives from (#516). */
const seatCharacter = (match: MatchConfig, actor: 'player' | 'worker'): string => actor === 'player' ? match.p1 : match.p2;
/** The attack kinds the seat's occupant really grants; an idle-only fighter grants none. */
const seatAttacks = (match: MatchConfig, actor: 'player' | 'worker', fighters: FighterRegistry): readonly Attack[] => fighterAttackGrants(seatCharacter(match, actor), fighters);
/** The vitals ceiling of the seat's occupant. */
const seatMaxHp = (match: MatchConfig, actor: 'player' | 'worker', fighters: FighterRegistry): number => fighterVitals(seatCharacter(match, actor), fighters).hp;

/**
 * The stored seat composition: stable registry ids and the controllers the fight
 * ran with. The format carries one supported composition — a human seat p1
 * against an AI seat p2; anything else is refused before a session exists (#516).
 */
function parseMatchField(raw: unknown, s: ReturnType<typeof scope>, fighters: FighterRegistry): MatchConfig {
  const v = s.object(raw, 'состав');
  s.keys(v, ['p1', 'p2', 'controllers']);
  const seat = (value: unknown, field: 'p1' | 'p2'): string => {
    if (typeof value !== 'string' || !value.length || value.length > 64) {
      throw new ReplayError(`Файл боя: состав: недопустимое поле «${field}».`);
    }
    if (!fighters.has(value)) throw new ReplayError(`Файл боя: состав называет незарегистрированного бойца ${JSON.stringify(value)}.`);
    return value;
  };
  const c = s.object(v.controllers, 'controllers'), cs = scope('Файл боя: состав: контроллеры');
  cs.keys(c, ['p1', 'p2']);
  const controllers: MatchConfig['controllers'] = { p1: cs.oneOf(c.p1, CONTROLLERS, 'p1'), p2: cs.oneOf(c.p2, CONTROLLERS, 'p2') };
  if (controllers.p1 !== SUPPORTED_CONTROLLERS.p1 || controllers.p2 !== SUPPORTED_CONTROLLERS.p2) {
    throw new ReplayError('Файл боя: запись поддерживает только состав «человек против AI».');
  }
  return { p1: seat(v.p1, 'p1'), p2: seat(v.p2, 'p2'), controllers };
}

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

function attackOf(actor: 'player' | 'worker', match: MatchConfig, value: unknown, fighters: FighterRegistry): Attack {
  if (typeof value !== 'string' || !ATTACKS.includes(value as Attack)) throw new ReplayError('Файл боя: неизвестный приём.');
  if (!seatAttacks(match, actor, fighters).includes(value as Attack)) throw new ReplayError('Файл боя: приём принадлежит другому бойцу.');
  return value as Attack;
}

/** Clones one input event for the file; the diagnostic latency trace stays out of the replay format. */
function cloneEvent(event: InputEvent): InputEvent {
  if (event.type === 'directions') return { type: 'directions', frame: { ...event.frame } };
  return event.type === 'press' ? { type: 'press', button: event.button } : { type: 'attack', kind: event.kind };
}

const idleHeld = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });
function sameHeld(a: DirectionFrame, b: DirectionFrame): boolean {
  return a.left === b.left && a.right === b.right && a.down === b.down && a.up === b.up && a.block === b.block;
}
function sameButtons(a: readonly PressButton[], b: readonly PressButton[]): boolean {
  return a.length === b.length && a.every((button, index) => button === b[index]);
}

function cloneAction(action: FightView['player']['action']): ReplayActionState | null {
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
function fighterFinal(f: FightView['player']): ReplayFighterState {
  return {
    x: f.x, y: f.y, facing: f.facing, hp: f.hp, maxHp: f.maxHp, guard: f.guard,
    crouch: f.crouch, blocking: f.blocking, stun: f.stun, stop: f.stop,
    reaction: f.reaction, action: cloneAction(f.action),
  };
}
/** Diagnostic checkpoint: the whole comparable model state, not a rendered frame. */
export function fightReplayFinal(fight: FightView): ReplayFinalState {
  return {
    phase: fight.phase, time: fight.time, remaining: fight.remaining, hitstop: fight.hitstop,
    combo: fight.combo, comboTime: fight.comboTime, hits: fight.hits, blocked: fight.blocked,
    player: fighterFinal(fight.player), worker: fighterFinal(fight.worker),
  };
}
function eventRecords(fight: FightView, step: number): ReplayContact[] {
  // Dirt-clod events (#259) stay out of the melee contact trace; the replay format evolves in #107.
  const isContact = (event: FightEvent): event is FightEvent & { type: ReplayContact['type'] } =>
    EVENT_TYPES.includes(event.type as ReplayContact['type']);
  return fight.events.filter(isContact).map(event => ({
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
  private held: DirectionFrame = idleHeld();
  private buttons: PressButton[] = [];
  private lastPlayerAction: FightView['player']['action'] = null;
  private lastWorkerAction: FightView['player']['action'] = null;
  private readonly transitions: ReplayTransition[] = [];
  private readonly inputs: ReplayInputStep[] = [];
  private readonly commands: ReplayCommand[] = [];
  private readonly contacts: ReplayContact[] = [];

  readonly presentation: ReplayPresentation;
  constructor(config: ReplayRecordingConfig & {
    build: string;
    fighters?: FighterRegistry;
    /** Recorded presentation identity; absent writes the explicit default courtyard. */
    presentation?: ReplayPresentation;
    /** Shared arena catalog used to validate an explicit presentation arena; defaults to the shipped one. */
    arenas?: ArenaRegistry;
  }, profile: CelsSnapshot) {
    // The composition is stored as named: unknown ids fail here, and only the
    // supported human-against-AI pair may be recorded (#516).
    const fighters = config.fighters ?? FIGHTERS;
    const match = config.match ?? legacyMatch();
    for (const id of [match.p1, match.p2]) fighters.descriptor(id);
    if (match.controllers.p1 !== SUPPORTED_CONTROLLERS.p1 || match.controllers.p2 !== SUPPORTED_CONTROLLERS.p2) {
      throw new ReplayError('Запись боя поддерживает только состав «человек против AI».');
    }
    const arenas = config.arenas ?? ARENAS;
    const arena = arenas.resolve(config.presentation?.arena);
    this.presentation = { arena: arena.id };
    this.config = { difficulty: config.difficulty, training: config.training, dummy: config.dummy,
      match: { p1: match.p1, p2: match.p2, controllers: { ...match.controllers } } };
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

  /** Call immediately after one `FightSession.stepFrame(input)`; only reads the state and events. */
  record(fight: FightView, input: FightInput): void {
    if (this.truncated) return;
    if (this.steps >= MAX_REPLAY_STEPS) { this.truncated = true; return; }

    const held = { ...input.held }, buttons = [...(input.buttons ?? [])], events = input.events.map(cloneEvent), jump = !!input.jump, dodge = !!input.dodge;
    const dodgeContext = dodge && input.dodgeContext ? { ...input.dodgeContext } : null;
    const changed = !sameHeld(held, this.held), buttonsChanged = !sameButtons(buttons, this.buttons);
    if (changed || buttonsChanged || jump || dodge || events.length) {
      this.inputs.push({
        step: this.steps,
        ...(changed ? { held } : {}),
        ...(buttonsChanged ? { buttons } : {}),
        ...(jump ? { jump: true } : {}),
        ...(dodge ? { dodge: true } : {}),
        ...(dodgeContext ? { dodgeContext } : {}),
        ...(events.length ? { events } : {}),
      });
      this.held = held;
      this.buttons = buttons;
    }

    const player = fight.player.action, worker = fight.worker.action;
    if (player && player !== this.lastPlayerAction) this.commands.push({ step: this.steps, actor: 'player', kind: player.kind, hand: player.hand ?? null });
    if (worker && worker !== this.lastWorkerAction) this.commands.push({ step: this.steps, actor: 'worker', kind: worker.kind, hand: worker.hand ?? null });
    this.lastPlayerAction = player; this.lastWorkerAction = worker;
    this.contacts.push(...eventRecords(fight, this.steps));
    this.steps++;
    if (this.steps >= MAX_REPLAY_STEPS) { this.truncated = true; this.frozenFinal = fightReplayFinal(fight); }
  }

  /** A complete, still unvalidated file object; recording of another build, a changed profile or another lineup is refused. */
  snapshot(fight: FightView, profile: CelsSnapshot): FightReplay {
    if (serializeMovesProfile(profile) !== this.profileText) {
      throw new ReplayError('Профиль приёмов изменился во время записи боя; такой файл не воспроизводится.');
    }
    // A file must never name a lineup other than the one the session actually ran (#516).
    const same = (seat: 'p1' | 'p2'): boolean =>
      fight.match[seat] === this.config.match[seat] && fight.match.controllers[seat] === this.config.match.controllers[seat];
    if (!same('p1') || !same('p2')) {
      throw new ReplayError('Запись называет другой состав, чем тот, с которым шёл бой; такой файл не воспроизводится.');
    }
    if (!this.transitions.some(transition => transition.type === 'start')) throw new ReplayError('Бой ещё не начинался: в записи нет старта.');
    const final = this.truncated && this.frozenFinal ? this.frozenFinal : fightReplayFinal(fight);
    return {
      kind: REPLAY_KIND, version: REPLAY_VERSION, build: this.build, step: REPLAY_STEP,
      config: { ...this.config, seeds: { p1: fight.animator.p1.seed, p2: fight.animator.p2.seed } }, profile: this.profile, steps: this.steps, truncated: this.truncated,
      transitions: this.transitions.map(transition => ({ ...transition })),
      inputs: this.inputs.map(entry => ({
        step: entry.step,
        ...(entry.held ? { held: { ...entry.held } } : {}),
        ...(entry.buttons ? { buttons: [...entry.buttons] } : {}),
        ...(entry.jump ? { jump: true } : {}),
        ...(entry.dodge ? { dodge: true } : {}),
        ...(entry.dodgeContext ? { dodgeContext: { ...entry.dodgeContext } } : {}),
        ...(entry.events ? { events: entry.events.map(cloneEvent) } : {}),
      })),
      commands: this.commands.map(command => ({ ...command })),
      contacts: this.contacts.map(contact => ({ ...contact })),
      final,
      presentation: { arena: this.presentation.arena },
    };
  }
}

/** The presentation arena of a replay; a legacy file without the field resolves the explicit courtyard. */
export function replayArenaId(replay: FightReplay): ArenaId {
  return replay.presentation?.arena ?? DEFAULT_ARENA_ID;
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

function parseDirectionFrame(raw: unknown, where: string): DirectionFrame {
  const s = scope(where), v = s.object(raw, 'frame');
  s.keys(v, DIRECTIONS_FIELDS);
  return {
    left: s.bool(v.left, 'left'), right: s.bool(v.right, 'right'), down: s.bool(v.down, 'down'),
    up: s.bool(v.up, 'up'), block: s.bool(v.block, 'block'),
  };
}
function parseInputEvent(raw: unknown, where: string, humanAttacks: readonly Attack[]): InputEvent {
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
  return { type, kind: s.oneOf(v.kind, humanAttacks, 'kind') };
}
function rejectReplayAction(s: ReturnType<typeof scope>, fault: ActionFactFault): never {
  if (fault.field === 'hand') throw new ReplayError('Файл боя: рука указана у приёма без смены рук.');
  return s.bad(fault.field);
}
function parseAction(raw: unknown, actor: 'player' | 'worker', match: MatchConfig, fighters: FighterRegistry, catalog: MoveCatalog): ReplayActionState {
  const s = scope(`Файл боя: действие ${actor}`), v = s.object(raw, 'action');
  s.keys(v, ACTION_FIELDS);
  const kind = attackOf(actor, match, v.kind, fighters);
  const move = catalog[kind];
  const time = s.num(v.time, 0, Number.MAX_SAFE_INTEGER, 'time');
  const contacts = v.contacts === undefined ? undefined : (s.array(v.contacts, 'contacts', 8) as unknown[]).map((strike): number => {
    if (typeof strike !== 'number' || !Number.isInteger(strike)) return s.bad('contacts');
    return strike;
  });
  const chain = v.chain === undefined ? undefined : s.int(v.chain, 0, maxChain, 'chain');
  const hand = v.hand === undefined ? undefined : s.oneOf(v.hand, ['left', 'right'] as const, 'hand');
  const connected = s.bool(v.connected, 'connected');
  const result = v.result === undefined ? undefined : s.oneOf(v.result, ['hit', 'block'] as const, 'result');
  const opening = v.opening === undefined ? undefined : s.oneOf(v.opening, ['hit', 'block'] as const, 'opening');
  const fault = checkSharedActionFacts({ kind, time, connected, contacts, result, opening, hand, clip: 'open' }, move.cels, move.recoveryExtensions);
  if (fault) rejectReplayAction(s, fault);
  return {
    kind, time, connected,
    ...(contacts ? { contacts } : {}),
    ...(result === undefined ? {} : { result }),
    ...(opening === undefined ? {} : { opening }),
    ...(chain === undefined ? {} : { chain }),
    ...(hand === undefined ? {} : { hand }),
  };
}
function parseFighter(raw: unknown, actor: 'player' | 'worker', match: MatchConfig, fighters: FighterRegistry, catalog: MoveCatalog): ReplayFighterState {
  const maxHp = seatMaxHp(match, actor, fighters);
  const where = `Файл боя: ${actor === 'player' ? 'Боксёр' : 'Рабочий'}`, s = scope(where), v = s.object(raw, 'fighter');
  s.keys(v, FIGHTER_FIELDS);
  if (v.maxHp !== maxHp) s.bad('maxHp');
  return {
    x: s.num(v.x, 215, 1385, 'x'), y: s.num(v.y, 0, 1000, 'y'), facing: s.oneOf(v.facing, [1, -1] as const, 'facing'),
    hp: s.int(v.hp, 0, maxHp, 'hp'), maxHp, guard: s.num(v.guard, 0, 100, 'guard'),
    crouch: s.bool(v.crouch, 'crouch'), blocking: s.bool(v.blocking, 'blocking'),
    stun: s.num(v.stun, 0, 10, 'stun'), stop: s.num(v.stop, 0, 10, 'stop'),
    reaction: s.nullable(v.reaction, value => s.oneOf(value, REACTIONS, 'reaction')),
    action: v.action === null ? null : parseAction(v.action, actor, match, fighters, catalog),
  };
}
function parseFinal(raw: unknown, match: MatchConfig, fighters: FighterRegistry, catalog: MoveCatalog): ReplayFinalState {
  const s = scope('Файл боя: итог'), v = s.object(raw, 'final');
  s.keys(v, ['phase', 'time', 'remaining', 'hitstop', 'combo', 'comboTime', 'hits', 'blocked', 'player', 'worker']);
  const model = createFightState('street');
  return {
    phase: s.oneOf(v.phase, PHASES, 'phase'), time: s.num(v.time, 0, 1e7, 'time'),
    remaining: s.num(v.remaining, 0, model.remaining, 'remaining'), hitstop: s.num(v.hitstop, 0, 10, 'hitstop'),
    combo: s.int(v.combo, 0, 1e9, 'combo'), comboTime: s.num(v.comboTime, 0, 2, 'comboTime'),
    hits: s.int(v.hits, 0, 1e9, 'hits'), blocked: s.int(v.blocked, 0, 1e9, 'blocked'),
    player: parseFighter(v.player, 'player', match, fighters, catalog),
    worker: parseFighter(v.worker, 'worker', match, fighters, catalog),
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
function parseInputs(raw: unknown, steps: number, match: MatchConfig, fighters: FighterRegistry): ReplayInputStep[] {
  const s = scope('Файл боя: ввод'), list = s.array(raw, 'inputs', steps);
  let previous = -1;
  return list.map((entry, index) => {
    const t = scope(`Файл боя: ввод ${index + 1}`), v = t.object(entry, 'input');
    t.keys(v, ['step', 'held', 'buttons', 'jump', 'dodge', 'dodgeContext', 'events']);
    const step = t.int(v.step, 0, steps - 1, 'step');
    if (step <= previous) throw new ReplayError('Файл боя: шаги ввода идут не по порядку.');
    previous = step;
    const held = v.held === undefined ? undefined : parseDirectionFrame(v.held, `Файл боя: ввод ${index + 1}: удержания`);
    let buttons: PressButton[] | undefined;
    if (v.buttons !== undefined) {
      if (!Array.isArray(v.buttons) || v.buttons.length > PRESS_BUTTONS.length
        || !v.buttons.every(button => typeof button === 'string' && PRESS_BUTTONS.includes(button as PressButton))
        || new Set(v.buttons).size !== v.buttons.length) throw new ReplayError(`Файл боя: ввод ${index + 1}: кнопки`);
      buttons = [...v.buttons] as PressButton[];
    }
    const jump = v.jump === undefined ? undefined : t.bool(v.jump, 'jump');
    const dodge = v.dodge === undefined ? undefined : t.bool(v.dodge, 'dodge');
    // The dodge press context (#770) rides only beside its press: a lone frame is meaningless.
    const dodgeContext = v.dodgeContext === undefined ? undefined
      : parseDirectionFrame(v.dodgeContext, `Файл боя: ввод ${index + 1}: направление нажатия уклонения`);
    if (dodgeContext && dodge !== true) throw new ReplayError('Файл боя: направление нажатия уклонения без нажатия уклонения.');
    // The human stream is seat p1: an attack macro must name a move its occupant grants.
    const events = v.events === undefined ? undefined : (t.array(v.events, 'events', 16) as unknown[]).map((event, eventIndex) =>
      parseInputEvent(event, `Файл боя: ввод ${index + 1}, событие ${eventIndex + 1}`, seatAttacks(match, 'player', fighters)));
    if (!held && !buttons && !jump && !dodge && !events?.length) throw new ReplayError('Файл боя: пустой шаг ввода.');
    return {
      step,
      ...(held ? { held } : {}),
      ...(buttons ? { buttons } : {}),
      ...(jump ? { jump: true } : {}),
      ...(dodge ? { dodge: true } : {}),
      ...(dodgeContext ? { dodgeContext } : {}),
      ...(events?.length ? { events } : {}),
    };
  });
}
function parseCommands(raw: unknown, steps: number, match: MatchConfig, fighters: FighterRegistry): ReplayCommand[] {
  const s = scope('Файл боя: команды'), list = s.array(raw, 'commands', steps * 2);
  let previous = -1;
  return list.map((entry, index) => {
    const t = scope(`Файл боя: команда ${index + 1}`), v = t.object(entry, 'command');
    t.keys(v, ['step', 'actor', 'kind', 'hand']);
    const step = t.int(v.step, 0, steps - 1, 'step');
    if (step < previous) throw new ReplayError('Файл боя: команды идут не по порядку.');
    previous = step;
    const actor = t.oneOf(v.actor, ['player', 'worker'] as const, 'actor');
    return { step, actor, kind: attackOf(actor, match, v.kind, fighters), hand: v.hand === null ? null : t.oneOf(v.hand, ['left', 'right'] as const, 'hand') };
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

function parsePresentation(raw: unknown, arenas: ArenaRegistry): ReplayPresentation | undefined {
  if (raw === undefined) return undefined;
  const s = scope('Файл боя: представление'), v = s.object(raw, 'presentation');
  s.keys(v, ['arena']);
  const arena = s.str(v.arena, 'arena', 64);
  if (!arenas.has(arena)) throw new ReplayError(`Файл боя: неизвестная арена ${JSON.stringify(arena)}.`);
  return { arena };
}

function validateReplay(raw: unknown, fighters: FighterRegistry, arenas: ArenaRegistry): FightReplay {
  const s = scope('Файл боя'), v = s.object(raw, 'Файл боя');
  s.keys(v, ['kind', 'version', 'build', 'step', 'config', 'profile', 'steps', 'truncated', 'transitions', 'inputs', 'commands', 'contacts', 'final', 'presentation']);
  if (v.kind !== REPLAY_KIND) throw new ReplayError('Это не файл записи боя.');
  if (v.version !== REPLAY_VERSION) throw new ReplayError(`Неподдерживаемая версия записи боя: ${String(v.version)}.`);
  const build = s.str(v.build, 'build', 128);
  if (Math.abs(s.num(v.step, 0, 1, 'step') - REPLAY_STEP) > 1e-12) throw new ReplayError('Файл боя записан с другим шагом симуляции.');
  const steps = s.int(v.steps, 0, MAX_REPLAY_STEPS, 'steps');
  const truncated = s.bool(v.truncated, 'truncated');
  if (truncated && steps < MAX_REPLAY_STEPS) throw new ReplayError('Файл боя: отметка ограничения без достигнутого предела.');
  const c = s.object(v.config, 'config'), configScope = scope('Файл боя: конфигурация');
  configScope.keys(c, ['difficulty', 'training', 'dummy', 'match', 'seeds']);
  const seeds = c.seeds === undefined ? undefined : configScope.object(c.seeds, 'seeds');
  if (seeds) configScope.keys(seeds, ['p1', 'p2']);
  const config: ReplayConfig = {
    difficulty: configScope.oneOf(c.difficulty, DIFFICULTIES, 'difficulty'),
    training: configScope.bool(c.training, 'training'),
    dummy: configScope.oneOf(c.dummy, DUMMIES, 'dummy'),
    // A file before #516 carries no composition: it predates registered lineups
    // and keeps the legacy default pair under the same version and build checks.
    match: c.match === undefined ? legacyMatch() : parseMatchField(c.match, configScope, fighters),
    ...(seeds ? { seeds: { p1: configScope.int(seeds.p1, 0, 0xffffffff, 'seeds.p1'), p2: configScope.int(seeds.p2, 0, 0xffffffff, 'seeds.p2') } } : {}),
  };
  let catalog: MoveCatalog;
  try {
    catalog = createMoveCatalog(validateMovesProfile(v.profile));
  } catch (error) {
    throw new ReplayError(`Файл боя: профиль несовместим (${error instanceof Error ? error.message : String(error)}).`);
  }
  const presentation = parsePresentation(v.presentation, arenas);
  return {
    kind: REPLAY_KIND, version: REPLAY_VERSION, build, step: REPLAY_STEP, config,
    profile: v.profile as MovesProfile, steps, truncated,
    transitions: parseTransitions(v.transitions, steps),
    inputs: parseInputs(v.inputs, steps, config.match, fighters),
    commands: parseCommands(v.commands, steps, config.match, fighters),
    contacts: parseContacts(v.contacts, steps),
    final: parseFinal(v.final, config.match, fighters, catalog),
    // A legacy payload predates presentation identity and keeps the explicit courtyard.
    presentation: presentation ?? { arena: DEFAULT_ARENA_ID },
  };
}

export interface ParseReplayOptions { build?: string; fighters?: FighterRegistry; arenas?: ArenaRegistry }
/** Validates the whole file, including the embedded profile, before anything is applied. */
export function parseFightReplay(text: string, options: ParseReplayOptions = {}): FightReplay {
  if (text.length > MAX_REPLAY_BYTES) throw new ReplayError(`Файл боя больше ${MAX_REPLAY_BYTES / 1024 / 1024} МБ.`);
  let root: unknown;
  try { root = JSON.parse(text); } catch { throw new ReplayError('Файл не содержит корректный JSON.'); }
  const replay = validateReplay(root, options.fighters ?? FIGHTERS, options.arenas ?? ARENAS);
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
  private held: DirectionFrame = idleHeld();
  private buttons: PressButton[] = [];
  private lastPlayerAction: FightView['player']['action'] = null;
  private lastWorkerAction: FightView['player']['action'] = null;

  constructor(replay: FightReplay, fighters: FighterRegistry = FIGHTERS) {
    this.replay = replay;
    this.inputs = new Map(replay.inputs.map(entry => [entry.step, entry]));
    this.transitions = replay.transitions;
    // The recorded lineup rebuilds the session: the same registered fighters sit
    // in the same seats, with their own vitals, policies and wake-up (#516).
    this.session = new FightSession(replay.config.difficulty, replay.config.training, undefined,
      createMoveCatalog(validateMovesProfile(replay.profile)), replay.config.match, fighters, replay.config.seeds);
    if (replay.config.training) this.session.training.setDummy(replay.config.dummy);
  }

  get fight(): FightView { return this.session.state; }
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

  private inputFor(step: number): FightInput {
    // A sparse entry means the previous held frame and no device events; the initial frame is idle.
    const entry = this.inputs.get(step);
    if (entry?.held) this.held = { ...entry.held };
    if (entry?.buttons) this.buttons = [...entry.buttons];
    return {
      held: { ...this.held },
      ...(this.buttons.length ? { buttons: [...this.buttons] } : {}),
      events: (entry?.events ?? []).map(cloneEvent),
      jump: entry?.jump === true,
      dodge: entry?.dodge === true,
      ...(entry?.dodgeContext ? { dodgeContext: { ...entry.dodgeContext } } : {}),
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

  /**
   * Reconstructs the recorded position: steps the file forward until `step` (or its end)
   * and calls `onStep` after every executed model step, so a host can replay the same
   * effect stream as sequential playback. A target behind the current index is a no-op.
   */
  runTo(step: number, onStep?: () => void): void {
    while (this.index < step && this.step()) onStep?.();
  }

  /** One fixed model step; false when the recording and its final transitions are exhausted. */
  step(): boolean {
    if (this.finished) return false;
    this.applyTransitions(this.index);
    if (this.index >= this.replay.steps) { this.finished = true; return false; }
    this.session.stepFrame(this.inputFor(this.index));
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

export interface ReplayCheckOptions { build?: string; maxMismatches?: number; fighters?: FighterRegistry }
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
  const runner = new FightReplayRunner(replay, options.fighters ?? FIGHTERS);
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
