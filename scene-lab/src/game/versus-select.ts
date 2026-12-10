import type { CharacterId, ControllerKind, Seat } from '../fight/types.ts';
import { FIGHTERS } from '../fight/fighters.ts';

/** Playable roster for the first local versus; derived from the descriptor registry (#510). Same order on both seats. */
export const VERSUS_ROSTER: readonly CharacterId[] = FIGHTERS.roster;

export const VERSUS_SEATS: readonly Seat[] = ['p1', 'p2'];

export interface VersusLineup {
  p1: CharacterId;
  p2: CharacterId;
}

/** The visit asks for a second human or for the CPU seat (#324). */
export type VersusMode = 'two' | 'cpu';

/** The CPU seat is a fixed contract: the Worker is the only character with an AI profile. */
export const VERSUS_CPU_CHARACTER: CharacterId = 'worker';

/** One-shot request produced when the mode's seats confirm. */
export interface VersusLaunch {
  id: number;
  lineup: VersusLineup;
  /** Controller of seat p2 in the launched match; the CPU seat launches the AI Worker. */
  p2Controller: ControllerKind;
}

export interface VersusSeat {
  joined: boolean;
  token: number | null;
  sourceId: string | null;
  index: number;
  ready: boolean;
}

export interface VersusSelectState {
  /** Chosen visit kind; `null` until the mode row answers. Launch waits for it. */
  mode: VersusMode | null;
  seats: Record<Seat, VersusSeat>;
  launch: VersusLaunch | null;
  nextLaunchId: number;
  exited: boolean;
}

export type VersusSelectEvent =
  | { type: 'mode'; mode: VersusMode }
  | { type: 'join'; seat: Seat; token: number; sourceId: string }
  | { type: 'move'; seat: Seat; token: number; delta: -1 | 1 }
  | { type: 'point'; seat: Seat; token: number; index: number }
  | { type: 'confirm'; seat: Seat; token: number }
  | { type: 'cancel'; seat: Seat; token: number }
  | { type: 'disconnect'; seat: Seat; token: number }
  | { type: 'reset' }
  | { type: 'exit' };

export interface VersusSelectStep {
  state: VersusSelectState;
  /** Set only on the transition that arms a launch. Repeats stay null. */
  launched: VersusLaunch | null;
}

const emptySeat = (): VersusSeat => ({ joined: false, token: null, sourceId: null, index: 0, ready: false });

export function createVersusSelectState(): VersusSelectState {
  return {
    mode: null,
    seats: { p1: emptySeat(), p2: emptySeat() },
    launch: null,
    nextLaunchId: 1,
    exited: false,
  };
}

export function versusCharacter(state: VersusSelectState, seat: Seat): CharacterId {
  return VERSUS_ROSTER[state.seats[seat].index] ?? VERSUS_ROSTER[0];
}

function liveToken(seat: VersusSeat, token: number): boolean {
  return seat.joined && seat.token === token && seat.sourceId !== null;
}

function replaceSeat(state: VersusSelectState, seat: Seat, next: VersusSeat): VersusSelectState {
  return { ...state, seats: { ...state.seats, [seat]: next } };
}

function lineupOf(state: VersusSelectState): VersusLineup {
  return { p1: versusCharacter(state, 'p1'), p2: versusCharacter(state, 'p2') };
}

function tryLaunch(state: VersusSelectState): VersusSelectStep {
  if (state.launch || state.exited || state.mode === null) return { state, launched: null };
  // The CPU seat asks its one human only; the two-human game still needs both.
  const required: readonly Seat[] = state.mode === 'cpu' ? ['p1'] : VERSUS_SEATS;
  const ready = required.every(seat => {
    const cursor = state.seats[seat];
    return cursor.joined && cursor.ready && cursor.token !== null && cursor.sourceId !== null;
  });
  if (!ready) return { state, launched: null };
  const cpu = state.mode === 'cpu';
  const lineup: VersusLineup = cpu
    ? { p1: versusCharacter(state, 'p1'), p2: VERSUS_CPU_CHARACTER }
    : lineupOf(state);
  const launched: VersusLaunch = { id: state.nextLaunchId, lineup, p2Controller: cpu ? 'ai' : 'human' };
  return {
    state: { ...state, launch: launched, nextLaunchId: state.nextLaunchId + 1 },
    launched,
  };
}

/**
 * Pure local-versus character select. The mode row answers «Два игрока» or
 * «Против CPU» before the launch; the CPU seat stays device-free: joins for p2
 * are rejected there, the p2 cursor sits on the Worker, and only the human seat
 * confirms. Join never confirms, a held confirm does not emit a second launch,
 * and a stale token cannot act for a seat that has already left. Seat changes
 * stop after exit or the single launch; exit itself still applies, and `reset`
 * opens a new selection.
 */
export function reduceVersusSelect(state: VersusSelectState, event: VersusSelectEvent): VersusSelectStep {
  if (event.type === 'reset') {
    const fresh = createVersusSelectState();
    fresh.nextLaunchId = state.nextLaunchId;
    return { state: fresh, launched: null };
  }
  if (event.type === 'exit') {
    if (state.exited) return { state, launched: null };
    return { state: { ...state, exited: true }, launched: null };
  }
  if (state.exited || state.launch) return { state, launched: null };

  if (event.type === 'mode') {
    // A confirmed seat has already answered; a mode switch would strand it.
    if ((event.mode !== 'two' && event.mode !== 'cpu') || VERSUS_SEATS.some(seat => state.seats[seat].ready)) {
      return { state, launched: null };
    }
    if (state.mode === event.mode) return { state, launched: null };
    // The human seat keeps its presence and cursor; the CPU pin on p2 never
    // outlives the CPU mode, and a half-joined p2 leaves when the CPU takes it.
    const p2 = event.mode === 'cpu'
      ? { ...state.seats.p2, joined: false, token: null, sourceId: null, ready: false, index: VERSUS_ROSTER.indexOf(VERSUS_CPU_CHARACTER) }
      : { ...state.seats.p2, index: 0 };
    return { state: { ...state, mode: event.mode, seats: { p1: state.seats.p1, p2 } }, launched: null };
  }

  const seat = state.seats[event.seat];
  if (event.type === 'join') {
    // No device claims the CPU seat — a second pad or keyboard group stays out.
    if (event.seat === 'p2' && state.mode === 'cpu') return { state, launched: null };
    const sourceId = event.sourceId.trim();
    if (!Number.isSafeInteger(event.token) || sourceId === '') return { state, launched: null };
    if (seat.joined && seat.token === event.token) return { state, launched: null };
    return {
      state: replaceSeat(state, event.seat, {
        joined: true,
        token: event.token,
        sourceId,
        index: seat.index,
        ready: false,
      }),
      launched: null,
    };
  }

  if (!liveToken(seat, event.token)) return { state, launched: null };

  if (event.type === 'disconnect') {
    return {
      state: replaceSeat(state, event.seat, { ...seat, joined: false, token: null, sourceId: null, ready: false }),
      launched: null,
    };
  }

  if (event.type === 'cancel') {
    if (seat.ready) {
      return { state: replaceSeat(state, event.seat, { ...seat, ready: false }), launched: null };
    }
    return {
      state: replaceSeat(state, event.seat, { ...seat, joined: false, token: null, sourceId: null, ready: false }),
      launched: null,
    };
  }

  if (seat.ready) return { state, launched: null };

  if (event.type === 'move') {
    if (event.delta !== -1 && event.delta !== 1) return { state, launched: null };
    const index = (seat.index + event.delta + VERSUS_ROSTER.length) % VERSUS_ROSTER.length;
    return { state: replaceSeat(state, event.seat, { ...seat, index }), launched: null };
  }

  if (event.type === 'point') {
    if (!Number.isInteger(event.index) || event.index < 0 || event.index >= VERSUS_ROSTER.length) {
      return { state, launched: null };
    }
    if (event.index === seat.index) return { state, launched: null };
    return { state: replaceSeat(state, event.seat, { ...seat, index: event.index }), launched: null };
  }

  const confirmed = replaceSeat(state, event.seat, { ...seat, ready: true });
  return tryLaunch(confirmed);
}
