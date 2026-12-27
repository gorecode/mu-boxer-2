import { ARENAS, type ArenaId, type ArenaRegistry } from '../fight/arenas.ts';
import { cpuPolicyDrivesSeat, seatCanScore } from '../fight/cpu-policy.ts';
import type { RoundOutcome } from '../fight/pvp.ts';
import type { FighterRegistry } from '../fight/fighters.ts';
import type { CharacterId, ControllerKind, Seat } from '../fight/types.ts';

/** MK3-style match length for the first local versus. */
export const VERSUS_TARGET_WINS = 2;

export interface VersusLineup {
  p1: CharacterId;
  p2: CharacterId;
}

/**
 * One resolved Versus matchup (#715): the immutable context a whole match binds
 * to once at its combat entry. It owns both registered seats, the resolved
 * controller of seat p2 and the source registry — the effective rule references
 * the round, scoring, HUD and guide read. The entry adapter owns the stock
 * registry default; a rematch and every internal event reuse this context, and
 * only a new accepted selection resolves a new one.
 */
export interface VersusMatchup {
  readonly lineup: VersusLineup;
  readonly p1Controller: ControllerKind;
  readonly p2Controller: ControllerKind;
  readonly fighters: FighterRegistry;
  /** The resolved arena identity bound for the whole match; independent of the seated fighters. */
  readonly arena: ArenaId;
  /** Shared arena catalog that validated the selected location and the mode eligibility. */
  readonly arenas: ArenaRegistry;
}

export interface VersusMatchupSource {
  lineup: VersusLineup;
  /** Controller of seat p1; a missing answer is human. */
  p1Controller?: ControllerKind;
  /** Controller of seat p2; a missing answer is the two-human game. */
  p2Controller?: ControllerKind;
  /** The descriptor registry both seats resolve by. Required: no internal Versus call may fall back to a fresh default (#715). */
  fighters: FighterRegistry;
  /** Arena identity for the match; absent keeps the explicit default courtyard. */
  arena?: ArenaId;
  /** Shared arena catalog; defaults to the shipped one. */
  arenas?: ArenaRegistry;
}

/** The arena availability controller of a match: AI when either seat is CPU. */
export function versusArenaController(p1Controller: ControllerKind, p2Controller: ControllerKind): ControllerKind {
  return p1Controller === 'ai' || p2Controller === 'ai' ? 'ai' : 'human';
}

/**
 * Resolves the matchup once: both seats are registered names, each seat's
 * controller is resolved (one CPU seat at most, on its policy's supported
 * seat), the arena is eligible for Versus under that controller, and the whole
 * context is frozen — a later mutation of the registration input cannot change
 * the active match.
 */
export function resolveVersusMatchup(source: VersusMatchupSource): VersusMatchup {
  const lineup = assertLineup(source.lineup, source.fighters);
  const p1Controller = controllerOf(source.p1Controller, 'p1');
  const p2Controller = controllerOf(source.p2Controller, 'p2');
  if (p1Controller === 'ai' && p2Controller === 'ai') {
    throw new RangeError('Invalid versus controllers: only one seat may be CPU');
  }
  for (const [seat, controller, character] of [
    ['p1', p1Controller, lineup.p1],
    ['p2', p2Controller, lineup.p2],
  ] as const) {
    if (controller !== 'ai') continue;
    const policy = source.fighters.descriptor(character).policy;
    if (!cpuPolicyDrivesSeat(policy, seat)) {
      throw new RangeError(`CPU policy ${JSON.stringify(policy)} does not drive seat ${seat}`);
    }
  }
  const arenas = source.arenas ?? ARENAS;
  const arena = arenas.resolveFor('versus', source.arena, versusArenaController(p1Controller, p2Controller));
  return Object.freeze({
    lineup: Object.freeze(lineup),
    p1Controller,
    p2Controller,
    fighters: source.fighters,
    arena: arena.id,
    arenas,
  });
}

/** Device labels remembered across a fighter change; the reducer never reads them as input. */
export interface VersusDevices {
  p1: string | null;
  p2: string | null;
}

export type VersusMatchPhase = 'between' | 'round' | 'result' | 'select' | 'exited';

export interface VersusMatchState {
  lineup: VersusLineup;
  /** Who drives seat p1 for the whole match. */
  p1Controller: ControllerKind;
  /** Who drives seat p2 for the whole match. */
  p2Controller: ControllerKind;
  /** Arena identity bound to the live match; rematch and later rounds keep it. */
  arena: ArenaId;
  score: Record<Seat, number>;
  targetWins: number;
  phase: VersusMatchPhase;
  /** Token of the round allowed to report. Null when no round is live. */
  launchId: number | null;
  nextLaunchId: number;
  ready: boolean;
  devices: VersusDevices;
  /** Pause, focus loss or a dropped pad. Blocks scoring and the next launch. */
  suspended: null | 'pause' | 'focus' | 'disconnect';
  disconnected: Seat | null;
}

export type VersusRoundStage = 'fall' | 'ko' | 'fade';

export type VersusMatchEvent =
  | { type: 'start' }
  | { type: 'presented'; launchId: number; stage: VersusRoundStage; outcome: RoundOutcome }
  | { type: 'pause' }
  | { type: 'focus' }
  | { type: 'disconnect'; seat: Seat }
  | { type: 'resume' }
  | { type: 'quit' }
  | { type: 'rematch' }
  | { type: 'reselect' }
  | { type: 'confirm'; lineup: VersusLineup; p1Controller?: ControllerKind; p2Controller?: ControllerKind; arena?: ArenaId };

export type VersusMatchIntent =
  | { type: 'launch'; launchId: number; matchup: VersusMatchup; releaseHeld: true }
  | { type: 'exit' }
  | { type: 'select' };

export interface VersusMatchStep {
  state: VersusMatchState;
  intent: VersusMatchIntent | null;
}

const SEATS: readonly Seat[] = ['p1', 'p2'];
const REASONS = new Set(['ko', 'time']);
const STAGES = new Set<VersusRoundStage>(['fall', 'ko', 'fade']);

function lineupError(lineup: VersusLineup | undefined, fighters: FighterRegistry): string | null {
  if (!lineup || !fighters.has(lineup.p1) || !fighters.has(lineup.p2)) {
    return `Unknown versus lineup: ${JSON.stringify(lineup)}`;
  }
  return null;
}

function assertLineup(lineup: VersusLineup | undefined, fighters: FighterRegistry): VersusLineup {
  const error = lineupError(lineup, fighters);
  if (error) throw new RangeError(error);
  return { p1: lineup!.p1, p2: lineup!.p2 };
}

function emptyScore(): Record<Seat, number> {
  return { p1: 0, p2: 0 };
}

function devicesOf(devices: Partial<VersusDevices> | undefined): VersusDevices {
  return { p1: devices?.p1 ?? null, p2: devices?.p2 ?? null };
}

/**
 * Resolves one seat's controller of a matchup: a missing answer is human and
 * an unknown kind is a clear rejection. Every registered fighter may sit the
 * device-free CPU seat its policy drives: the session starts the seat
 * character's named policy, or the generic neutral policy for a fighter
 * without one (#510/#512).
 */
function controllerOf(kind: ControllerKind | undefined, seat: Seat): ControllerKind {
  const resolved = kind ?? 'human';
  if (resolved !== 'human' && resolved !== 'ai') {
    throw new RangeError(`Unknown versus ${seat} controller: ${JSON.stringify(kind)}`);
  }
  return resolved;
}

/** Opens the match from the one resolved context; the state mirrors it as plain data. */
export function createVersusMatch(matchup: VersusMatchup, devices?: Partial<VersusDevices>): VersusMatchState {
  return {
    lineup: matchup.lineup,
    p1Controller: matchup.p1Controller,
    p2Controller: matchup.p2Controller,
    arena: matchup.arena,
    score: emptyScore(),
    targetWins: VERSUS_TARGET_WINS,
    phase: 'between',
    launchId: null,
    nextLaunchId: 1,
    ready: true,
    devices: devicesOf(devices),
    suspended: null,
    disconnected: null,
  };
}

function idle(state: VersusMatchState): VersusMatchStep {
  return { state, intent: null };
}

function launch(state: VersusMatchState, matchup: VersusMatchup, score: Record<Seat, number>): VersusMatchStep {
  const launchId = state.nextLaunchId;
  return {
    state: {
      ...state,
      lineup: matchup.lineup,
      p1Controller: matchup.p1Controller,
      p2Controller: matchup.p2Controller,
      arena: matchup.arena,
      score,
      phase: 'round',
      launchId,
      nextLaunchId: launchId + 1,
      ready: true,
      suspended: null,
      disconnected: null,
    },
    intent: { type: 'launch', launchId, matchup, releaseHeld: true },
  };
}

function outcomeError(outcome: RoundOutcome | undefined): string | null {
  if (!outcome || !REASONS.has(outcome.reason) || outcome.winner !== null && !SEATS.includes(outcome.winner)) {
    return `Invalid round outcome: ${JSON.stringify(outcome)}`;
  }
  return null;
}

function applyPresented(state: VersusMatchState, event: Extract<VersusMatchEvent, { type: 'presented' }>, matchup: VersusMatchup): VersusMatchStep {
  if (state.phase !== 'round' || state.suspended || event.launchId !== state.launchId) return idle(state);
  if (!STAGES.has(event.stage)) throw new RangeError(`Invalid ending stage: ${JSON.stringify(event.stage)}`);
  // Raw KO and the fall/KO poses are not a match point. The host reports fade
  // only after fall → KO → fade, matching the round that actually finished.
  if (event.stage !== 'fade') return idle(state);
  const error = outcomeError(event.outcome);
  if (error) throw new RangeError(error);
  const { winner } = event.outcome;
  if (winner === null) {
    // A drawn round repeats without a point. A pair that cannot score draws
    // every round forever, so its tied round ends the match on the result
    // board — the same retry, reselect and exit the score draw offers (#512).
    // Capability is read per seat under its controller (#537): the human p1
    // answers its granted attacks, while a CPU seat scores only through an
    // ability its active policy can request for that seat (#626); the neutral
    // default requests nothing. Capable pairs keep the ordinary repeat: they
    // can still settle it.
    const p1CanScore = seatCanScore(state.lineup.p1, 'p1', state.p1Controller, matchup.fighters);
    const p2CanScore = seatCanScore(state.lineup.p2, 'p2', state.p2Controller, matchup.fighters);
    if (!p1CanScore && !p2CanScore) {
      return { state: { ...state, phase: 'result', launchId: null }, intent: null };
    }
    return launch(state, matchup, state.score);
  }
  const score = { ...state.score, [winner]: state.score[winner] + 1 };
  if (score[winner] < state.targetWins) return launch(state, matchup, score);
  return {
    state: { ...state, score, phase: 'result', launchId: null },
    intent: null,
  };
}

function suspend(state: VersusMatchState, kind: 'pause' | 'focus' | 'disconnect', seat: Seat | null): VersusMatchStep {
  if (state.phase === 'exited') return idle(state);
  return {
    state: { ...state, suspended: kind, disconnected: kind === 'disconnect' ? seat : state.disconnected },
    intent: null,
  };
}

/**
 * Reduces one Versus match event under the live matchup context. The context is
 * required explicitly: an internal call without it is a type error, never a
 * silent fresh default (#715). The bound registry answers lineup validation and
 * tied-round scoring, and a stale round result is ignored by the current
 * launch identity.
 */
export function reduceVersusMatch(state: VersusMatchState, event: VersusMatchEvent, matchup: VersusMatchup): VersusMatchStep {
  switch (event.type) {
    case 'start':
      if (state.phase !== 'between' || !state.ready || state.suspended) return idle(state);
      return launch(state, matchup, state.score);
    case 'presented':
      return applyPresented(state, event, matchup);
    case 'pause':
      return suspend(state, 'pause', null);
    case 'focus':
      return suspend(state, 'focus', null);
    case 'disconnect':
      if (!SEATS.includes(event.seat)) throw new RangeError(`Invalid seat: ${JSON.stringify(event.seat)}`);
      return suspend(state, 'disconnect', event.seat);
    case 'resume':
      if (state.phase === 'exited' || !state.suspended) return idle(state);
      return { state: { ...state, suspended: null, disconnected: null }, intent: null };
    case 'quit':
      if (state.phase === 'exited') return idle(state);
      return {
        state: {
          ...state,
          phase: 'exited',
          launchId: null,
          ready: false,
          suspended: null,
          disconnected: null,
          devices: { p1: null, p2: null },
        },
        intent: { type: 'exit' },
      };
    case 'rematch':
      if (state.phase !== 'result') return idle(state);
      return launch(state, matchup, emptyScore());
    case 'reselect':
      if (state.phase !== 'result') return idle(state);
      return {
        state: { ...state, phase: 'select', launchId: null, ready: false, suspended: null, disconnected: null },
        intent: { type: 'select' },
      };
    case 'confirm': {
      if (state.phase !== 'select' || state.suspended) return idle(state);
      // A new accepted selection resolves a new context under the same source
      // registry and catalog: no internal event reaches for a fresh default (#715).
      const next = resolveVersusMatchup({
        lineup: event.lineup,
        p1Controller: event.p1Controller,
        p2Controller: event.p2Controller,
        fighters: matchup.fighters,
        arena: event.arena ?? matchup.arena,
        arenas: matchup.arenas,
      });
      return launch(state, next, emptyScore());
    }
    default: {
      const unexpected: never = event;
      throw new RangeError(`Unknown versus match event: ${JSON.stringify(unexpected)}`);
    }
  }
}
