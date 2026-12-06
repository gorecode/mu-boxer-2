/**
 * PvP-боты проверки локального раунда: два бот-места p1/p2 играют друг против
 * друга теми же политиками, что и PvE-спарринг, поверх production `PvPRound`
 * (одна симуляция, семантический `FightInput` на место, фиксированный шаг
 * 120 Гц через `session.stepRound`). Персонаж, контроллер и место не
 * смешиваются: состав задаёт персонажа каждого места, оба места — human
 * контроллеры, стратегии назначаются местам явно.
 *
 * Natural-эпизод начинается с production-входа в раунд: menu → `start()` →
 * честный countdown, полные HP каталога по персонажу, каталожные позиции
 * (p1 слева). Зеркальное расположение (p1 справа), привязка к стене,
 * host-пауза и scripted-прогонки (два комка, зеркало-реплей) — явно
 * помеченные fixture с категорией `fixture` в отчёте.
 *
 * Политика каждого места видит только задержанное наблюдение доступного
 * игроку состояния со своей перспективы (позиции, поза/действие, HP,
 * защита — своё и чужое) и подаёт реальные semantic directions/press через
 * `FightInput`; инъекции `{type:'attack'}` и правки HP в natural-наборе
 * запрещены. Задержка наблюдения 150 мс и решения раз в 100 мс — те же
 * объявленные границы, что у PvE-спарринга; каждое место получает
 * собственный seeded RNG: `seed` (p1) и `seed + SEAT_SEED_OFFSET` (p2),
 * поэтому обмен стратегиями между местами не меняет поток места.
 */
import { characterHp } from '../../src/fight/character.ts';
import { combatData } from '../../src/fight/combat-data.ts';
import type { FightInput } from '../../src/fight/control-input.ts';
import { createPvPRound, type PvPRound, type RoundMatchup } from '../../src/fight/pvp.ts';
import { STEP_SECONDS } from '../../src/fight/time.ts';
import type { DirectionFrame, Fight, FightEvent, Fighter, InputEvent, Seat } from '../../src/fight/types.ts';
import { Judge, type JudgeViolation } from './judge.ts';
import type { TraceTransition } from './technician.ts';
import {
  createPolicy, DECISION_INTERVAL_MS, mulberry32, OBSERVATION_DELAY_MS,
  type MacroStep, type SparringDirections, type SparringInput, type SparringObservation,
  type SparringPolicyId,
} from './sparring.ts';

export const STEP = STEP_SECONDS;

/** Per-seat RNG derivation: the seat keeps its stream when strategies exchange seats. */
export const SEAT_SEED_OFFSET = 777;

export type PvPArrangement = 'p1-left' | 'p1-right';

const SEATS: readonly Seat[] = ['p1', 'p2'];
/** Model slot name of a seat: p1 lives in the legacy player fields, p2 in the worker fields. */
const slotOf = (seat: Seat): 'player' | 'worker' => (seat === 'p1' ? 'player' : 'worker');
const other = (seat: Seat): Seat => (seat === 'p1' ? 'p2' : 'p1');

export interface PvPSeatMetrics {
  /** Contacts this seat landed on the opponent. */
  hits: number;
  /** Blocks this seat made. */
  blocks: number;
  /** Guard breaks this seat suffered. */
  guardBreaks: number;
  /** Whiffs owned by this seat (a miss targets the attacker). */
  misses: number;
  stunSeconds: number;
  downSeconds: number;
  /** Longest continuous window (model seconds) where the seat could not act: stun or a hurt/getup reaction. */
  maxUnansweredSeconds: number;
  unansweredSeconds: number;
  knockdowns: number;
  wakeups: number;
  /** Heel-slide throws this seat suffered. */
  transfers: number;
  maxCombo: number;
  /** Dirt-clod contacts this seat suffered. */
  clodContacts: number;
  actionsByKind: Record<string, number>;
  longestRepeat: { kind: string; length: number } | null;
  guardMin: number;
}

export interface PvPStats {
  matchup: RoundMatchup;
  strategies: { p1: SparringPolicyId; p2: SparringPolicyId };
  seed: number;
  arrangement: PvPArrangement;
  category: 'natural' | 'fixture';
  observation: { delayMs: number; decisionIntervalMs: number };
  /** Production entry snapshot before `start()`: honest positions/HP per character, both controllers human. */
  start: {
    phase: string;
    p1Hp: number; p2Hp: number;
    p1MaxHp: number; p2MaxHp: number;
    p1X: number; p2X: number;
    p1Facing: 1 | -1; p2Facing: 1 | -1;
    controllers: { p1: 'human'; p2: 'human' };
    training: boolean;
  };
  terminal: { phase: string; winner: Seat | null; reason: 'ko' | 'time'; at: number } | null;
  countdownSeconds: number;
  activeFightingSeconds: number;
  endingStages: string[];
  pauses: number;
  stepsAfterTerminal: number;
  contactsAfterTerminal: number;
  firstContactSeconds: number | null;
  distance: { average: number; min: number; max: number };
  wallSamples: number;
  clodsLaunched: number;
  seats: { p1: PvPSeatMetrics; p2: PvPSeatMetrics };
}

/** Labelled fixture descriptor of a PvP episode; natural episodes carry only the base fields. */
export interface PvPFixture {
  kind: 'pvp';
  matchup: RoundMatchup;
  arrangement: PvPArrangement;
  strategies: { p1: SparringPolicyId; p2: SparringPolicyId };
  seed: number;
  /** Present only on labelled fixtures. */
  wall?: 'left' | 'right';
  distance?: number;
  hp?: { p1?: number; p2?: number };
  scripted?: string;
  pauseAt?: number[];
}

export interface PvPTraceInput { id: number; step: number; seat: Seat; events: string[] }
export interface PvPTraceContact { time: number; type: string; target: 'player' | 'worker'; attack?: string; power: number; strike?: number }
export interface PvPTraceSample { step: number; p1: FightInput; p2: FightInput }
export interface PvPTraceResult { phase: string; p1Hp: number; p2Hp: number; p1X: number; p2X: number; time: number; remaining: number; steps: number }

export interface PvPTrace {
  fixture: PvPFixture;
  inputs: PvPTraceInput[];
  contacts: PvPTraceContact[];
  transitions: TraceTransition[];
  /** Full per-step FightInput samples; present only when the episode records them (mirror drills). */
  samples?: PvPTraceSample[];
  result: PvPTraceResult;
}

/** Same reporting denominators as the PvE bots; `fixture` describes the PvP matchup. */
export interface PvPResult {
  id: string;
  group: 'pvp';
  title: string;
  device: 'model';
  category: 'natural' | 'fixture';
  fixture: PvPFixture;
  seconds: number;
  wallMs: number;
  samples: number;
  checked: number;
  contacts: number;
  inputs: number;
  /** Free sparring declares no per-command budgets; kept for report shape parity. */
  latencies: [];
  violations: JudgeViolation[];
  result: 'pass' | 'violation';
  pvp?: PvPStats;
  trace: PvPTrace;
}

export interface PvPEpisodeOptions {
  matchup: RoundMatchup;
  strategies: { p1: SparringPolicyId; p2: SparringPolicyId };
  seed: number;
  /** `p1-right` mirrors the catalog arrangement; it is always a labelled fixture. */
  arrangement?: PvPArrangement;
  /** Labelled fixture: pin one seat to its nearest wall at the given start distance. */
  wall?: 'left' | 'right';
  /** Labelled fixture: rewrite the start distance between the seats. */
  distance?: number;
  /** Labelled fixture: rewrite the starting HP of a seat (rare-phase/KO drills, never natural). */
  hp?: { p1?: number; p2?: number };
  /** Labelled fixture: host pause/resume at these fighting seconds. */
  pauseAt?: number[];
  /** Labelled fixture: scripted per-step semantic input instead of policies (macro drills). */
  scripted?: (step: number, seat: Seat) => SparringInput;
  /** Labelled fixture: scripted per-step raw FightInput pass-through (mirror replay drills). */
  scriptedInputs?: (step: number, seat: Seat) => FightInput;
  scriptedLabel?: string;
  /** Record full per-step FightInput samples (mirror replay drills). */
  recordSamples?: boolean;
  /** Budget of model seconds; the round timer is 90 s, so 100 s leaves room for the ending. */
  timeoutSeconds?: number;
}

export interface PvPScenario {
  id: string;
  title: string;
  options: PvPEpisodeOptions;
  timeout: number;
  /** Declared expectations evaluated during/after the drive; Judge violations are red. */
  declare?: (t: PvPTechnician) => void;
  check?: (t: PvPTechnician, stats: PvPStats) => void;
}

const emptyFrame = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });
const emptyDirections = (): SparringDirections => ({ forward: false, back: false, down: false, up: false, block: false });

const combatDataStart = { p1: combatData.fighters.player.x, p2: combatData.fighters.worker.x };
const combatWallLeft = combatData.arena.minX;
const combatWallRight = combatData.arena.maxX;

function relativeToScreen(directions: SparringDirections, facing: 1 | -1): DirectionFrame {
  return {
    left: facing === 1 ? directions.back : directions.forward,
    right: facing === 1 ? directions.forward : directions.back,
    down: directions.down,
    up: directions.up,
    block: directions.block,
  };
}

const frameChanged = (a: DirectionFrame, b: DirectionFrame): boolean =>
  a.left !== b.left || a.right !== b.right || a.down !== b.down || a.up !== b.up || a.block !== b.block;

/** Screen-mirror of one input sample: horizontal directions flip, buttons stay. */
export function mirrorInput(sample: FightInput): FightInput {
  const flip = (frame: DirectionFrame): DirectionFrame => ({ ...frame, left: frame.right, right: frame.left });
  return {
    held: flip(sample.held),
    events: sample.events.map(event => event.type === 'directions' ? { type: 'directions' as const, frame: flip({ ...event.frame }) } : event),
    jump: sample.jump,
    dodge: sample.dodge,
  };
}

/** Mirrored copy of a recorded episode: seats swap, every sample is screen-mirrored. */
export function mirrorSamples(samples: readonly PvPTraceSample[]): PvPTraceSample[] {
  return samples.map(sample => ({ step: sample.step, p1: mirrorInput(sample.p2), p2: mirrorInput(sample.p1) }));
}

function readFighter(fighter: Fighter): {
  x: number; y: number; hp: number; guard: number; action: string; reaction: string; blocking: boolean; crouch: boolean; facing: 1 | -1;
} {
  return {
    x: fighter.x, y: fighter.y, hp: fighter.hp, guard: fighter.guard,
    action: fighter.action?.kind ?? '', reaction: fighter.reaction ?? '',
    blocking: fighter.blocking, crouch: fighter.crouch, facing: fighter.facing,
  };
}

/** Delayed per-seat observation: the seat sees itself as `player` and the opponent as `worker`. */
function seatObservation(fight: Fight, seat: Seat): SparringObservation {
  const self = seat === 'p1' ? fight.player : fight.worker;
  const opponent = seat === 'p1' ? fight.worker : fight.player;
  return { time: fight.time, phase: fight.phase, player: readFighter(self), worker: readFighter(opponent) };
}

/**
 * A deterministic macro player for scripted drills: expands a human recipe
 * into per-step semantic input, looping the recipe while `loop` holds.
 * Every step states the full direction set (the established macro contract):
 * a released direction must actually release, or a stale back/forward pair
 * poisons the tap history.
 */
export function macroPlayer(macro: readonly MacroStep[], loop: boolean): (step: number) => SparringInput {
  const timeline: SparringInput[] = [];
  let fresh = true;
  for (const step of macro) {
    for (let i = 0; i < step.steps; i++) {
      timeline.push({
        directions: { forward: false, back: false, down: false, up: false, block: false, ...step.directions },
        ...(step.press && fresh ? { press: step.press } : {}),
      });
      fresh = false;
    }
    fresh = true;
  }
  return (modelStep: number) => {
    if (modelStep < timeline.length) return timeline[modelStep]!;
    if (!loop) return { directions: emptyDirections() };
    return timeline[(modelStep - timeline.length) % timeline.length]!;
  };
}

/** The dirt-flick human recipe (back → forward + light), reused by the two-clod fixture. */
export const DIRT_FLICK_MACRO: readonly MacroStep[] = [
  { steps: 4, directions: { back: true } },
  { steps: 4, directions: {} },
  { steps: 4, directions: { forward: true } },
  { steps: 1, directions: { forward: true }, press: 'light' },
  { steps: 4, directions: {} },
];

function newSeatMetrics(): PvPSeatMetrics {
  return {
    hits: 0, blocks: 0, guardBreaks: 0, misses: 0,
    stunSeconds: 0, downSeconds: 0, maxUnansweredSeconds: 0, unansweredSeconds: 0,
    knockdowns: 0, wakeups: 0, transfers: 0, maxCombo: 0, clodContacts: 0,
    actionsByKind: {}, longestRepeat: null, guardMin: 100,
  };
}

export function categoryOf(options: PvPEpisodeOptions): 'natural' | 'fixture' {
  const plain = options.arrangement === undefined || options.arrangement === 'p1-left';
  return plain && !options.wall && options.distance === undefined && !options.hp
    && !options.pauseAt?.length && !options.scripted && !options.scriptedInputs ? 'natural' : 'fixture';
}

interface SeatRuntimeState { held: SparringDirections; screen: DirectionFrame; facing: 1 | -1; lastActionKind: string | null }

/**
 * PvP-Техник: ведёт два места через production `PvPRound`, собирает трассу
 * и метрики, сверяет контракт Судьёй. Политики получают только задержанные
 * наблюдения; диагностические метрики читают модель отдельно и на решения
 * не влияют. Атрибуция урона проверяется по действию атакующего места
 * (до и после шага, чтобы размен не терял владельца).
 */
export class PvPTechnician {
  readonly judge: Judge;
  readonly round: PvPRound;
  readonly fight: Fight;
  readonly options: PvPEpisodeOptions;
  readonly scenario: PvPScenario;
  readonly actions: { seat: Seat; kind: string; started: number }[] = [];
  private readonly seats = new Map<Seat, SeatRuntimeState>();
  private readonly pending = new Map<Seat, InputEvent[]>();
  private readonly policies = new Map<Seat, ReturnType<typeof createPolicy>>();
  private readonly rngs = new Map<Seat, () => number>();
  private readonly observations = new Map<Seat, SparringObservation[]>();
  private readonly actionsByKind = new Map<Seat, { last: string | null; repeatKind: string | null; repeat: number }>();
  private traceInputs: PvPTraceInput[] = [];
  private traceContacts: PvPTraceContact[] = [];
  private traceTransitions: TraceTransition[] = [];
  private samples: PvPTraceSample[] = [];
  private inputSeq = 0;
  private stepIndex = 0;
  private expectationSeq = 0;
  private stats: PvPStats;
  private terminal = false;
  private heldDownBy: { player: boolean; worker: boolean } = { player: false, worker: false };
  private transferPrev: Record<Seat, boolean> = { p1: false, p2: false };

  constructor(scenario: PvPScenario) {
    this.scenario = scenario;
    this.options = scenario.options;
    const matchup = this.options.matchup;
    this.round = createPvPRound(matchup);
    this.fight = this.round.view() as unknown as Fight;
    this.judge = new Judge({
      playerMaxHp: characterHp(matchup.p1),
      workerMaxHp: characterHp(matchup.p2),
    });
    const arrangement = this.options.arrangement ?? 'p1-left';
    if (arrangement === 'p1-right' || this.options.wall || this.options.distance !== undefined || this.options.hp) {
      // Labelled fixture: honest countdown/getup stay untouched, only the start geometry/vitals are rewritten.
      const gap = this.options.distance ?? Number.NaN;
      if (this.options.hp?.p1 !== undefined) this.fight.player.hp = this.options.hp.p1;
      if (this.options.hp?.p2 !== undefined) this.fight.worker.hp = this.options.hp.p2;
      if (arrangement === 'p1-right') {
        const p1 = this.fight.player, p2 = this.fight.worker;
        const x1 = p1.x, x2 = p2.x;
        p1.x = x2; p2.x = x1;
        p1.facing = -1; p2.facing = 1;
      }
      if (this.options.wall) {
        const wallX = this.options.wall === 'left' ? combatWallLeft : combatWallRight;
        const near = this.options.wall === 'left' ? 'p1' : 'p2';
        const far = other(near);
        this.fight[slotOf(near)].x = wallX;
        this.fight[slotOf(far)].x = wallX + (near === 'p1' ? 1 : -1) * (Number.isFinite(gap) ? gap : 280);
        this.fight[slotOf(near)].facing = near === 'p1' ? 1 : -1;
        this.fight[slotOf(far)].facing = near === 'p1' ? -1 : 1;
      } else if (Number.isFinite(gap)) {
        const middle = 800;
        this.fight.player.x = middle - gap / 2;
        this.fight.worker.x = middle + gap / 2;
        this.fight.player.facing = 1;
        this.fight.worker.facing = -1;
      }
    }
    for (const seat of SEATS) {
      this.seats.set(seat, {
        held: emptyDirections(),
        screen: emptyFrame(),
        facing: this.fight[slotOf(seat)].facing,
        lastActionKind: null,
      });
      this.pending.set(seat, []);
      this.observations.set(seat, []);
      this.actionsByKind.set(seat, { last: null, repeatKind: null, repeat: 0 });
      if (!this.options.scripted) {
        const strategy = seat === 'p1' ? this.options.strategies.p1 : this.options.strategies.p2;
        this.policies.set(seat, createPolicy(strategy));
        this.rngs.set(seat, mulberry32(seat === 'p1' ? this.options.seed : this.options.seed + SEAT_SEED_OFFSET));
      }
    }
    this.stats = this.buildStats(arrangement);
    this.checkStartState(arrangement);
    this.judge.phase(this.fight.phase);
  }

  private buildStats(arrangement: PvPArrangement): PvPStats {
    const start: PvPStats['start'] = {
      phase: this.fight.phase,
      p1Hp: this.fight.player.hp, p2Hp: this.fight.worker.hp,
      p1MaxHp: this.fight.player.maxHp, p2MaxHp: this.fight.worker.maxHp,
      p1X: this.fight.player.x, p2X: this.fight.worker.x,
      p1Facing: this.fight.player.facing, p2Facing: this.fight.worker.facing,
      controllers: { p1: this.fight.match.controllers.p1 as 'human', p2: this.fight.match.controllers.p2 as 'human' },
      training: this.fight.training.enabled,
    };
    return {
      matchup: this.options.matchup,
      strategies: this.options.strategies,
      seed: this.options.seed,
      arrangement,
      category: categoryOf(this.options),
      observation: { delayMs: OBSERVATION_DELAY_MS, decisionIntervalMs: DECISION_INTERVAL_MS },
      start,
      terminal: null,
      countdownSeconds: 0,
      activeFightingSeconds: 0,
      endingStages: [],
      pauses: 0,
      stepsAfterTerminal: 0,
      contactsAfterTerminal: 0,
      firstContactSeconds: null,
      distance: { average: 0, min: Number.POSITIVE_INFINITY, max: 0 },
      wallSamples: 0,
      clodsLaunched: 0,
      seats: { p1: newSeatMetrics(), p2: newSeatMetrics() },
    };
  }

  /** Production entry contract: honest positions/HP per character, human controllers, clean instance. */
  private checkStartState(arrangement: PvPArrangement): void {
    const s = this.fight, options = this.options;
    this.check('fresh instance starts in menu', () => s.phase === 'menu');
    this.check('both seats are human controllers', () =>
      s.match.controllers.p1 === 'human' && s.match.controllers.p2 === 'human');
    this.check('match composition matches the requested matchup', () =>
      s.match.p1 === options.matchup.p1 && s.match.p2 === options.matchup.p2);
    const p1ExpectedHp = options.hp?.p1 ?? characterHp(options.matchup.p1);
    const p2ExpectedHp = options.hp?.p2 ?? characterHp(options.matchup.p2);
    this.check('p1 HP starts at the declared fixture/catalog value of its character', () =>
      s.player.hp === p1ExpectedHp && s.player.maxHp === characterHp(options.matchup.p1));
    this.check('p2 HP starts at the declared fixture/catalog value of its character', () =>
      s.worker.hp === p2ExpectedHp && s.worker.maxHp === characterHp(options.matchup.p2));
    this.check('training is off', () => !s.training.enabled);
    if (categoryOf(options) === 'natural') {
      this.check('natural arrangement keeps the catalog positions', () =>
        s.player.x === combatDataStart.p1 && s.worker.x === combatDataStart.p2
        && s.player.facing === 1 && s.worker.facing === -1);
    } else if (arrangement === 'p1-right') {
      this.check('mirrored fixture swaps the catalog positions', () =>
        s.player.x === combatDataStart.p2 && s.worker.x === combatDataStart.p1
        && s.player.facing === -1 && s.worker.facing === 1);
    }
  }

  get now(): number { return this.fight.time; }

  /** Successful/failed state check; counted in the Judge denominator. */
  check(label: string, passed: boolean | (() => boolean)): void {
    this.judge.check(label, typeof passed === 'function' ? passed() : passed, this.now);
  }

  /** Immediate red violation (structural contract breach found by the driver). */
  failed(message: string): void {
    this.judge.violations.push({ code: 'failed-expectation', message, time: this.now });
  }

  /** A declared round result within the model budget; timeout is red, not "a long fight". */
  expectResult(label: string, within: number): number {
    const id = ++this.expectationSeq;
    this.judge.expectTerminal(id, label, within);
    return id;
  }

  /** Bounded wait for a condition; a timeout is a Judge violation. */
  until(predicate: () => boolean, label: string, timeout = 2): boolean {
    const limit = Math.round(timeout / STEP);
    for (let i = 0; i < limit; i++) {
      if (predicate()) return true;
      this.stepOnce();
    }
    return predicate() || (this.judge.violations.push({ code: 'timeout', message: label, time: this.now }), false);
  }

  start(): void {
    this.round.start();
    this.traceTransitions.push({ step: this.stepIndex, type: 'start' });
    this.judge.phase(this.fight.phase);
  }

  pause(): void {
    this.round.pause();
    this.traceTransitions.push({ step: this.stepIndex, type: 'pause' });
    this.judge.phase(this.fight.phase);
  }

  resume(): void {
    this.round.resume();
    this.traceTransitions.push({ step: this.stepIndex, type: 'resume' });
    this.judge.phase(this.fight.phase);
  }

  /** One model step with both seats' prepared samples through the production two-seat path. */
  stepOnce(): void {
    const p1 = this.consumeSeatInput('p1');
    const p2 = this.consumeSeatInput('p2');
    this.step(p1, p2);
  }

  /** One model step with explicit samples; used by scripted drills and the mirror replay. */
  step(p1: FightInput, p2: FightInput): void {
    const before: Record<Seat, string | null> = {
      p1: this.fight.player.action?.kind ?? null,
      p2: this.fight.worker.action?.kind ?? null,
    };
    this.judge.phase(this.fight.phase);
    for (const seat of SEATS) {
      const events = this.pending.get(seat)!;
      if (events.length) {
        this.traceInputs.push({
          id: ++this.inputSeq, step: this.stepIndex, seat,
          events: events.map(event => event.type === 'press' ? `press:${event.button}` : 'directions'),
        });
        this.judge.input(this.inputSeq, this.now, seat, events.map(event =>
          event.type === 'press' ? `press:${event.button}` : 'directions'));
        events.length = 0;
      }
    }
    this.round.stepFrame({ p1, p2 });
    this.stepIndex++;
    if (this.options.recordSamples) {
      this.samples.push({ step: this.stepIndex - 1, p1: structuredClone(p1), p2: structuredClone(p2) });
    }
    // Delayed observation buffers: each seat keeps its own perspective history.
    const delaySteps = Math.max(0, Math.round(OBSERVATION_DELAY_MS / 1000 / STEP));
    for (const seat of SEATS) {
      const buffer = this.observations.get(seat)!;
      buffer.push(seatObservation(this.fight, seat));
      if (buffer.length > delaySteps + 2) buffer.shift();
    }
    // New actions of both seats feed the Judge's per-seat attribution memory.
    for (const seat of SEATS) {
      const fighter = this.fight[slotOf(seat)];
      const kind = fighter.action?.kind ?? null;
      const state = this.actionsByKind.get(seat)!;
      if (kind && kind !== before[seat]) {
        this.actions.push({ seat, kind, started: this.now });
        this.judge.action(this.now, kind, slotOf(seat));
        state.repeat = kind === state.repeatKind ? state.repeat + 1 : 1;
        state.repeatKind = kind;
        const metrics = this.stats.seats[seat];
        metrics.actionsByKind[kind] = (metrics.actionsByKind[kind] ?? 0) + 1;
        if (!metrics.longestRepeat || state.repeat > metrics.longestRepeat.length) {
          metrics.longestRepeat = { kind, length: state.repeat };
        }
      }
      this.seats.get(seat)!.lastActionKind = kind ?? this.seats.get(seat)!.lastActionKind;
    }
    for (const event of this.fight.events) this.processEvent(event);
    this.collectSampleMetrics();
    // Judge samples use the model slots: p1 = player fields, p2 = worker fields.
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
  }

  /** seat input path for the policy loop; scripted episodes call step() directly. */
  private consumeSeatInput(seat: Seat): FightInput {
    const policy = this.policies.get(seat);
    if (!policy) return { held: emptyFrame(), events: [], jump: false, dodge: false };
    const delaySteps = Math.max(0, Math.round(OBSERVATION_DELAY_MS / 1000 / STEP));
    const decisionSteps = Math.max(1, Math.round(DECISION_INTERVAL_MS / 1000 / STEP));
    const buffer = this.observations.get(seat)!;
    if (this.stepIndex % decisionSteps === 0 && buffer.length) {
      policy.decide(buffer[Math.max(0, buffer.length - 1 - delaySteps)]!, this.rngs.get(seat)!);
    }
    return this.applySeatInput(seat, policy.input());
  }

  /** Semantic relative directions + press of the policy → a real FightInput of the seat. */
  private applySeatInput(seat: Seat, out: SparringInput): FightInput {
    const state = this.seats.get(seat)!;
    const fighter = this.fight[slotOf(seat)];
    const events: InputEvent[] = [];
    if (fighter.facing !== state.facing) {
      // Side swap: the held relative directions release and re-anchor from the new facing.
      if (frameChanged(emptyFrame(), state.screen)) events.push({ type: 'directions', frame: emptyFrame() });
      state.held = emptyDirections();
      state.screen = emptyFrame();
      state.facing = fighter.facing;
    }
    const next = { ...state.held, ...out.directions };
    const screen = relativeToScreen(next, state.facing);
    if (out.press) events.push({ type: 'directions', frame: { ...screen } });
    else if (frameChanged(screen, state.screen)) events.push({ type: 'directions', frame: { ...screen } });
    state.held = next;
    state.screen = screen;
    if (out.press) events.push({ type: 'press', button: out.press });
    // The pending queue keeps its own copy: step() flushes and clears it before stepFrame,
    // and the frame must still carry the same events into the recognizer.
    this.pending.set(seat, events);
    return { held: { ...screen }, events: [...events], jump: false, dodge: false };
  }

  private processEvent(event: FightEvent): void {
    const stats = this.stats;
    const targetSeat: Seat = event.target === 'player' ? 'p1' : 'p2';
    if (event.type === 'hit' || event.type === 'block') {
      if (stats.firstContactSeconds === null) stats.firstContactSeconds = this.fight.time;
    }
    if (event.type === 'projectile') {
      const clod = event.projectile!;
      const ownerSeat: Seat = clod.owner === 'player' ? 'p1' : 'p2';
      if (clod.phase === 'spawn') {
        stats.clodsLaunched++;
        // Only the worker character owns the dirt recipe; a clod from any other seat is a profile leak.
        this.check(`clod ${clod.id} spawn owner is the worker character`, () =>
          this.fight.match[ownerSeat] === 'worker');
      } else if (clod.phase === 'contact') {
        // The clod names its owner explicitly; the victim is the opposite slot.
        this.check(`clod contact victim ${event.target} is opposite of owner ${clod.owner}`, () =>
          (event.target === 'player') === (clod.owner === 'worker'));
        stats.seats[targetSeat].clodContacts++;
        if (clod.outcome === 'blocked') stats.seats[targetSeat].blocks++;
      }
      return;
    }
    if (event.type === 'hit' || event.type === 'block' || event.type === 'break'
      || event.type === 'miss' || event.type === 'land' || event.type === 'finish') {
      this.traceContacts.push({
        time: this.fight.time, type: event.type, target: event.target,
        attack: event.attack, power: event.power, strike: event.strike,
      });
      this.judge.contact({
        time: this.fight.time, type: event.type, target: event.target,
        attack: event.attack, power: event.power, strike: event.strike,
      });
    }
    const attacker = other(targetSeat);
    const metrics = stats.seats;
    switch (event.type) {
      case 'hit': {
        // Damage ownership: the hit must come from the opposite seat's own action.
        const kindNow = this.fight[slotOf(attacker)].action?.kind ?? null;
        const kindBefore = this.seats.get(attacker)!.lastActionKind;
        if (event.attack !== kindNow && event.attack !== kindBefore) {
          this.failed(`hit ${event.attack} on ${event.target} has no matching action of seat ${attacker}`);
        }
        metrics[attacker].hits++;
        break;
      }
      case 'block':
        metrics[targetSeat].blocks++;
        break;
      case 'break':
        metrics[targetSeat].guardBreaks++;
        break;
      case 'miss':
        // A miss targets the attacker: the whiff belongs to its own seat.
        metrics[targetSeat].misses++;
        break;
      default:
        break;
    }
  }

  private collectSampleMetrics(): void {
    const s = this.fight, stats = this.stats;
    if (s.phase === 'countdown') stats.countdownSeconds += STEP;
    if (s.phase === 'fighting') stats.activeFightingSeconds += STEP;
    if (s.phase === 'ending') {
      const stage = s.ending?.stage;
      if (stage && !stats.endingStages.includes(stage)) stats.endingStages.push(stage);
    }
    if (s.phase === 'fighting') {
      const range = Math.abs(s.worker.x - s.player.x);
      stats.distance.average += range;
      stats.distance.min = Math.min(stats.distance.min, range);
      stats.distance.max = Math.max(stats.distance.max, range);
      if (s.player.x <= 235 || s.player.x >= 1365 || s.worker.x <= 235 || s.worker.x >= 1365) stats.wallSamples++;
    }
    for (const seat of SEATS) {
      const fighter = s[slotOf(seat)];
      const metrics = stats.seats[seat];
      if (s.phase === 'fighting') {
        if (fighter.stun > 0) metrics.stunSeconds += STEP;
        if (fighter.reaction === 'down') {
          metrics.downSeconds += STEP;
          if (!this.heldDownBy[slotOf(seat)]) metrics.knockdowns++;
          this.heldDownBy[slotOf(seat)] = true;
        } else {
          if (this.heldDownBy[slotOf(seat)]) metrics.wakeups++;
          this.heldDownBy[slotOf(seat)] = false;
        }
        const cannotAct = fighter.stun > 0 || fighter.reaction !== null;
        metrics.unansweredSeconds = cannotAct ? metrics.unansweredSeconds + STEP : 0;
        metrics.maxUnansweredSeconds = Math.max(metrics.maxUnansweredSeconds, metrics.unansweredSeconds);
        metrics.guardMin = Math.min(metrics.guardMin, fighter.guard);
        metrics.maxCombo = Math.max(metrics.maxCombo, seat === 'p1' ? s.combo : s.p2.combo);
      }
      // Count a throw once per flight, not per step of the flight.
      const transfer = s.transfer?.victim === slotOf(seat);
      if (transfer && !this.transferPrev[seat]) metrics.transfers++;
      this.transferPrev[seat] = transfer;
    }
  }

  /** The full episode loop: production entry, delayed policy decisions, terminal bookkeeping. */
  drive(): PvPStats {
    const stats = this.stats;
    const options = this.options;
    const limit = Math.round((options.timeoutSeconds ?? 100) / STEP);
    const pauseAt = [...(options.pauseAt ?? [])];
    if (this.fight.phase === 'menu') this.start();
    const scripted = options.scripted;
    const scriptedInputs = options.scriptedInputs;
    while (this.stepIndex < limit && !this.terminal) {
      if (scriptedInputs) {
        this.step(scriptedInputs(this.stepIndex, 'p1'), scriptedInputs(this.stepIndex, 'p2'));
      } else if (scripted) {
        this.step(
          this.toFightInput(scripted(this.stepIndex, 'p1'), 'p1'),
          this.toFightInput(scripted(this.stepIndex, 'p2'), 'p2'),
        );
      } else {
        this.stepOnce();
      }
      if (this.fight.phase === 'fighting' && pauseAt.length && this.fight.time >= pauseAt[0]) {
        pauseAt.shift();
        stats.pauses++;
        this.pause();
        const heldAfterPause = [this.fight.held, this.fight.p2.held];
        this.check('pause clears both seats held buttons', () =>
          !heldAfterPause.some(held => held.light || held.heavy || held.leadKick || held.rearKick));
        for (let i = 0; i < Math.round(.5 / STEP); i++) this.stepOnce();
        this.resume();
      }
      const phase = this.fight.phase;
      if (!this.terminal && (phase === 'win' || phase === 'loss' || phase === 'draw')) {
        const outcome = this.round.outcome();
        this.terminal = true;
        stats.terminal = {
          phase,
          winner: outcome?.winner ?? null,
          reason: outcome?.reason ?? 'time',
          at: this.fight.time,
        };
      }
    }
    if (this.terminal) {
      for (let i = 0; i < Math.round(.25 / STEP); i++) {
        this.stepOnce();
        stats.stepsAfterTerminal++;
        stats.contactsAfterTerminal += this.fight.events.filter(event => event.type === 'hit').length;
      }
      if (stats.contactsAfterTerminal > 0) this.failed('closed round emitted hits after the result');
    }
    this.finishStats();
    return stats;
  }

  /** FightInput of a scripted semantic recipe for one seat, through the same seat path as policies. */
  private toFightInput(out: SparringInput, seat: Seat): FightInput {
    return this.applySeatInput(seat, out);
  }

  private finishStats(): void {
    const stats = this.stats;
    if (!Number.isFinite(stats.distance.min)) stats.distance.min = 0;
    // distance.average accumulated the per-step range sum; divide by the fighting steps.
    const fightingSteps = Math.max(1, Math.round(stats.activeFightingSeconds / STEP));
    stats.distance.average = stats.distance.average / fightingSteps;
  }

  finish(): PvPResult {
    let violations: JudgeViolation[];
    try {
      if ([...this.pending.values()].some(events => events.length)) {
        this.judge.violations.push({ code: 'stuck-input', message: 'undelivered input left in a seat queue', time: this.now });
      }
      this.judge.phase(this.fight.phase);
      violations = this.judge.finish(`${this.scenario.id} [pvp]`);
    } catch (error) {
      violations = [{ code: 'load-error', message: error instanceof Error ? error.message : String(error) }];
    }
    const round = this.round;
    try { round.dispose(); } catch { /* dispose twice is fine, keep the result */ }
    return {
      id: this.scenario.id,
      group: 'pvp',
      title: this.scenario.title,
      device: 'model',
      category: categoryOf(this.options),
      fixture: {
        kind: 'pvp',
        matchup: this.options.matchup,
        arrangement: this.options.arrangement ?? 'p1-left',
        strategies: this.options.strategies,
        seed: this.options.seed,
        ...(this.options.wall ? { wall: this.options.wall } : {}),
        ...(this.options.distance !== undefined ? { distance: this.options.distance } : {}),
        ...(this.options.hp ? { hp: { ...this.options.hp } } : {}),
        ...(this.options.scripted ? { scripted: this.options.scriptedLabel ?? 'scripted' } : {}),
        ...(this.options.pauseAt?.length ? { pauseAt: [...this.options.pauseAt] } : {}),
      },
      seconds: this.now,
      wallMs: 0,
      samples: this.judge.sampleCount,
      checked: this.judge.checkedCount,
      contacts: this.traceContacts.length,
      inputs: this.traceInputs.length,
      latencies: [],
      violations,
      result: violations.length ? 'violation' : 'pass',
      pvp: this.stats,
      trace: {
        fixture: {
          kind: 'pvp',
          matchup: this.options.matchup,
          arrangement: this.options.arrangement ?? 'p1-left',
          strategies: this.options.strategies,
          seed: this.options.seed,
          ...(this.options.wall ? { wall: this.options.wall } : {}),
          ...(this.options.distance !== undefined ? { distance: this.options.distance } : {}),
          ...(this.options.hp ? { hp: { ...this.options.hp } } : {}),
          ...(this.options.scripted ? { scripted: this.options.scriptedLabel ?? 'scripted' } : {}),
          ...(this.options.pauseAt?.length ? { pauseAt: [...this.options.pauseAt] } : {}),
        },
        inputs: this.traceInputs,
        contacts: this.traceContacts,
        transitions: this.traceTransitions,
        ...(this.options.recordSamples ? { samples: this.samples } : {}),
        result: {
          phase: this.fight.phase,
          p1Hp: this.fight.player.hp, p2Hp: this.fight.worker.hp,
          p1X: this.fight.player.x, p2X: this.fight.worker.x,
          time: this.fight.time, remaining: this.fight.remaining, steps: this.stepIndex,
        },
      },
    };
  }
}

/** Failed scenario result when the fixture/driver could not even start. */
function failedResult(scenario: PvPScenario, error: unknown, wallMs: number): PvPResult {
  return {
    id: scenario.id,
    group: 'pvp',
    title: scenario.title,
    device: 'model',
    category: categoryOf(scenario.options),
    fixture: {
      kind: 'pvp',
      matchup: scenario.options.matchup,
      arrangement: scenario.options.arrangement ?? 'p1-left',
      strategies: scenario.options.strategies,
      seed: scenario.options.seed,
    },
    seconds: 0,
    wallMs,
    samples: 0,
    checked: 0,
    contacts: 0,
    inputs: 0,
    latencies: [],
    violations: [{ code: 'load-error', message: error instanceof Error ? error.message : String(error) }],
    result: 'violation',
    trace: {
      fixture: {
        kind: 'pvp',
        matchup: scenario.options.matchup,
        arrangement: scenario.options.arrangement ?? 'p1-left',
        strategies: scenario.options.strategies,
        seed: scenario.options.seed,
      },
      inputs: [], contacts: [], transitions: [],
      result: { phase: 'menu', p1Hp: 0, p2Hp: 0, p1X: 0, p2X: 0, time: 0, remaining: 0, steps: 0 },
    },
  };
}

/** One PvP scenario run: a driver or fixture error is a run error, not a green end. */
export function runPvPScenario(scenario: PvPScenario): PvPResult {
  const started = performance.now();
  let technician: PvPTechnician;
  try {
    technician = new PvPTechnician(scenario);
  } catch (error) {
    return failedResult(scenario, error, Math.round(performance.now() - started));
  }
  try {
    scenario.declare?.(technician);
    const stats = technician.drive();
    scenario.check?.(technician, stats);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    technician.judge.violations.push({ code: 'load-error', message, time: technician.now });
  }
  const result = technician.finish();
  result.wallMs = Math.round(performance.now() - started);
  return result;
}
