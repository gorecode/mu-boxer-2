import type { CharacterId, ControllerKind, Seat } from '../fight/types.ts';
import { FIGHTERS } from '../fight/fighters.ts';

/**
 * Playable roster of the local versus: every registered fighter, declaration
 * order, same list on both seats and the CPU pick (#512). The roster flag stays
 * a campaign picker concern; versus is the mode where the whole registry is
 * playable, including the campaign-only idle-only fighters.
 */
export const VERSUS_ROSTER: readonly CharacterId[] = FIGHTERS.ids;

export const VERSUS_SEATS: readonly Seat[] = ['p1', 'p2'];

export interface VersusLineup {
  p1: CharacterId;
  p2: CharacterId;
}

/** The visit asks for a second human or for the CPU seat (#324). */
export type VersusMode = 'two' | 'cpu';

/** One-shot request produced when the mode's seats confirm. */
export interface VersusLaunch {
  id: number;
  lineup: VersusLineup;
  /** Controller of seat p2 in the launched match; the CPU seat launches the AI. */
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
  /**
   * CPU visit's second stage: the human picked their own fighter and now picks
   * the CPU opponent through the device-free seat's cursor. The seat itself
   * stays joined-free; only the human's own token drives it.
   */
  cpuPick: boolean;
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
    cpuPick: false,
    seats: { p1: emptySeat(), p2: emptySeat() },
    launch: null,
    nextLaunchId: 1,
    exited: false,
  };
}

export function versusCharacter(state: VersusSelectState, seat: Seat, roster: readonly CharacterId[] = VERSUS_ROSTER): CharacterId {
  return roster[state.seats[seat].index] ?? roster[0];
}

function liveToken(seat: VersusSeat, token: number): boolean {
  return seat.joined && seat.token === token && seat.sourceId !== null;
}

function replaceSeat(state: VersusSelectState, seat: Seat, next: VersusSeat): VersusSelectState {
  return { ...state, seats: { ...state.seats, [seat]: next } };
}

function lineupOf(state: VersusSelectState, roster: readonly CharacterId[]): VersusLineup {
  return { p1: versusCharacter(state, 'p1', roster), p2: versusCharacter(state, 'p2', roster) };
}

function tryLaunch(state: VersusSelectState, roster: readonly CharacterId[]): VersusSelectStep {
  if (state.launch || state.exited || state.mode === null) return { state, launched: null };
  // The CPU seat asks its one human twice — own fighter, then the CPU pick;
  // the two-human game needs both seats joined and confirmed.
  const humanSeats: readonly Seat[] = state.mode === 'cpu' ? ['p1'] : VERSUS_SEATS;
  const ready = humanSeats.every(seat => {
    const cursor = state.seats[seat];
    return cursor.joined && cursor.ready && cursor.token !== null && cursor.sourceId !== null;
  });
  const cpuAnswered = state.mode !== 'cpu' || (state.cpuPick && state.seats.p2.ready);
  if (!ready || !cpuAnswered) return { state, launched: null };
  const cpu = state.mode === 'cpu';
  const launched: VersusLaunch = { id: state.nextLaunchId, lineup: lineupOf(state, roster), p2Controller: cpu ? 'ai' : 'human' };
  return {
    state: { ...state, launch: launched, nextLaunchId: state.nextLaunchId + 1 },
    launched,
  };
}

/**
 * Pure local-versus character select. The mode row answers «Два игрока» or
 * «Против CPU» before the launch; the CPU seat stays device-free: joins for p2
 * are rejected there, and the visit's one human answers twice — their own
 * fighter, then the CPU opponent through the p2 cursor, moved and confirmed
 * with the human's own token. Join never confirms, a held confirm does not
 * emit a second launch, and a stale token cannot act for a seat that has
 * already left. Seat changes stop after exit or the single launch; exit itself
 * still applies, and `reset` opens a new selection.
 */
export function reduceVersusSelect(state: VersusSelectState, event: VersusSelectEvent, roster: readonly CharacterId[] = VERSUS_ROSTER): VersusSelectStep {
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
    // The human seat keeps its presence and cursor; the CPU pick never outlives
    // the mode switch, and a half-joined p2 leaves when the CPU takes the seat.
    const p2 = event.mode === 'cpu'
      ? { ...state.seats.p2, joined: false, token: null, sourceId: null, ready: false }
      : { ...state.seats.p2, index: 0 };
    return { state: { ...state, mode: event.mode, cpuPick: false, seats: { p1: state.seats.p1, p2 } }, launched: null };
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

  // The device-free CPU seat has no live token of its own: the confirmed human
  // drives the CPU pick — move, point and the arming confirm — with the token
  // of the seat they do own (#512).
  if (event.seat === 'p2' && state.mode === 'cpu') {
    const human = state.seats.p1;
    if (!state.cpuPick || human.token !== event.token) return { state, launched: null };
    const cpuSeat = state.seats.p2;
    if (event.type === 'confirm') {
      return tryLaunch(replaceSeat(state, 'p2', { ...cpuSeat, ready: true }), roster);
    }
    // A confirmed CPU pick locks its cursor, like every ready seat.
    if (cpuSeat.ready) return { state, launched: null };
    if (event.type === 'move') {
      if (event.delta !== -1 && event.delta !== 1) return { state, launched: null };
      const index = (cpuSeat.index + event.delta + roster.length) % roster.length;
      return { state: replaceSeat(state, 'p2', { ...cpuSeat, index }), launched: null };
    }
    if (event.type === 'point') {
      if (!Number.isInteger(event.index) || event.index < 0 || event.index >= roster.length) {
        return { state, launched: null };
      }
      if (event.index === cpuSeat.index) return { state, launched: null };
      return { state: replaceSeat(state, 'p2', { ...cpuSeat, index: event.index }), launched: null };
    }
    return { state, launched: null };
  }

  if (!liveToken(seat, event.token)) return { state, launched: null };

  if (event.type === 'disconnect') {
    // A seat that leaves closes the CPU pick it may have opened.
    const cpuPick = state.mode === 'cpu' && event.seat === 'p1' ? false : state.cpuPick;
    return {
      state: { ...replaceSeat(state, event.seat, { ...seat, joined: false, token: null, sourceId: null, ready: false }), cpuPick },
      launched: null,
    };
  }

  if (event.type === 'cancel') {
    if (seat.ready) {
      // Dropping the ready lock closes the CPU pick level it opened.
      const cpuPick = state.mode === 'cpu' && event.seat === 'p1' ? false : state.cpuPick;
      return {
        state: { ...replaceSeat(state, event.seat, { ...seat, ready: false }), cpuPick },
        launched: null,
      };
    }
    return {
      state: replaceSeat(state, event.seat, { ...seat, joined: false, token: null, sourceId: null, ready: false }),
      launched: null,
    };
  }

  if (seat.ready) return { state, launched: null };

  if (event.type === 'move') {
    if (event.delta !== -1 && event.delta !== 1) return { state, launched: null };
    const index = (seat.index + event.delta + roster.length) % roster.length;
    return { state: replaceSeat(state, event.seat, { ...seat, index }), launched: null };
  }

  if (event.type === 'point') {
    if (!Number.isInteger(event.index) || event.index < 0 || event.index >= roster.length) {
      return { state, launched: null };
    }
    if (event.index === seat.index) return { state, launched: null };
    return { state: replaceSeat(state, event.seat, { ...seat, index: event.index }), launched: null };
  }

  const confirmed = replaceSeat(state, event.seat, { ...seat, ready: true });
  // The CPU visit's own-fighter confirm opens the CPU pick instead of arming
  // the launch; the same device answers the CPU seat next.
  if (state.mode === 'cpu' && event.seat === 'p1') {
    return { state: { ...confirmed, cpuPick: true }, launched: null };
  }
  return tryLaunch(confirmed, roster);
}
