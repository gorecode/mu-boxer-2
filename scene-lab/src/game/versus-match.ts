import { FIGHTERS, type FighterRegistry } from '../fight/fighters.ts';
import { seatCanScore } from '../fight/cpu-policy.ts';
import type { RoundOutcome } from '../fight/pvp.ts';
import type { CharacterId, ControllerKind, Seat } from '../fight/types.ts';

/** MK3-style match length for the first local versus. */
export const VERSUS_TARGET_WINS = 2;

export interface VersusLineup {
  p1: CharacterId;
  p2: CharacterId;
}

/** Device labels remembered across a fighter change; the reducer never reads them as input. */
export interface VersusDevices {
  p1: string | null;
  p2: string | null;
}

export type VersusMatchPhase = 'between' | 'round' | 'result' | 'select' | 'exited';

export interface VersusMatchState {
  lineup: VersusLineup;
  /** Who drives seat p2 for the whole match; seat p1 is always human. */
  p2Controller: ControllerKind;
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
  | { type: 'confirm'; lineup: VersusLineup; p2Controller?: ControllerKind };

export type VersusMatchIntent =
  | { type: 'launch'; launchId: number; lineup: VersusLineup; p2Controller: ControllerKind; releaseHeld: true }
  | { type: 'exit' }
  | { type: 'select' };

export interface VersusMatchStep {
  state: VersusMatchState;
  intent: VersusMatchIntent | null;
}

export interface VersusMatchConfig {
  lineup: VersusLineup;
  /** Controller of seat p2; defaults to 'human'. 'ai' requires the seat character's AI profile. */
  p2Controller?: ControllerKind;
  /** The descriptor registry the lineup resolves against; defaults to the built-in one (#517). */
  fighters?: FighterRegistry;
  devices?: Partial<VersusDevices>;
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
 * Resolves the p2 controller of a lineup: a missing answer is the two-human game and
 * an unknown kind is a clear rejection. Every registered fighter may sit the device-free
 * CPU seat: the session starts the seat character's named policy, or the generic neutral
 * policy for a fighter without one (#510/#512).
 */
function controllerOf(kind: ControllerKind | undefined): ControllerKind {
  const resolved = kind ?? 'human';
  if (resolved !== 'human' && resolved !== 'ai') {
    throw new RangeError(`Unknown versus p2 controller: ${JSON.stringify(kind)}`);
  }
  return resolved;
}

export function createVersusMatch(config: VersusMatchConfig): VersusMatchState {
  const fighters = config.fighters ?? FIGHTERS;
  const lineup = assertLineup(config.lineup, fighters);
  return {
    lineup,
    p2Controller: controllerOf(config.p2Controller),
    score: emptyScore(),
    targetWins: VERSUS_TARGET_WINS,
    phase: 'between',
    launchId: null,
    nextLaunchId: 1,
    ready: true,
    devices: devicesOf(config.devices),
    suspended: null,
    disconnected: null,
  };
}

function idle(state: VersusMatchState): VersusMatchStep {
  return { state, intent: null };
}

function launch(state: VersusMatchState, lineup: VersusLineup, score: Record<Seat, number>): VersusMatchStep {
  const launchId = state.nextLaunchId;
  return {
    state: {
      ...state,
      lineup,
      score,
      phase: 'round',
      launchId,
      nextLaunchId: launchId + 1,
      ready: true,
      suspended: null,
      disconnected: null,
    },
    intent: { type: 'launch', launchId, lineup, p2Controller: state.p2Controller, releaseHeld: true },
  };
}

function outcomeError(outcome: RoundOutcome | undefined): string | null {
  if (!outcome || !REASONS.has(outcome.reason) || outcome.winner !== null && !SEATS.includes(outcome.winner)) {
    return `Invalid round outcome: ${JSON.stringify(outcome)}`;
  }
  return null;
}

function applyPresented(state: VersusMatchState, event: Extract<VersusMatchEvent, { type: 'presented' }>, fighters: FighterRegistry): VersusMatchStep {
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
    const p1CanScore = seatCanScore(state.lineup.p1, 'p1', 'human', fighters);
    const p2CanScore = seatCanScore(state.lineup.p2, 'p2', state.p2Controller, fighters);
    if (!p1CanScore && !p2CanScore) {
      return { state: { ...state, phase: 'result', launchId: null }, intent: null };
    }
    return launch(state, state.lineup, state.score);
  }
  const score = { ...state.score, [winner]: state.score[winner] + 1 };
  if (score[winner] < state.targetWins) return launch(state, state.lineup, score);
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

export function reduceVersusMatch(state: VersusMatchState, event: VersusMatchEvent, fighters: FighterRegistry = FIGHTERS): VersusMatchStep {
  switch (event.type) {
    case 'start':
      if (state.phase !== 'between' || !state.ready || state.suspended) return idle(state);
      return launch(state, state.lineup, state.score);
    case 'presented':
      return applyPresented(state, event, fighters);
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
      return launch(state, state.lineup, emptyScore());
    case 'reselect':
      if (state.phase !== 'result') return idle(state);
      return {
        state: { ...state, phase: 'select', launchId: null, ready: false, suspended: null, disconnected: null },
        intent: { type: 'select' },
      };
    case 'confirm': {
      if (state.phase !== 'select' || state.suspended) return idle(state);
      const lineup = assertLineup(event.lineup, fighters);
      return launch({ ...state, p2Controller: controllerOf(event.p2Controller) }, lineup, emptyScore());
    }
    default: {
      const unexpected: never = event;
      throw new RangeError(`Unknown versus match event: ${JSON.stringify(unexpected)}`);
    }
  }
}
