import type { CharacterId, ControllerKind, Seat } from '../fight/types.ts';
import { ARENAS, DEFAULT_ARENA_ID, type ArenaId, type ArenaRegistry } from '../fight/arenas.ts';
import { FIGHTERS } from '../fight/fighters.ts';

/**
 * Playable roster of the local versus: every registered fighter the public
 * picker offers, declaration order, same list on both seats and the CPU pick
 * (#512). The roster flag stays a campaign picker concern; versus is the mode
 * where the whole registry is playable, including the campaign-only idle-only
 * fighters — except the identities a dedicated host supplies explicitly
 * (#791), which keep their staging out of the public picker while every DEV
 * surface that enumerates the registry still offers them.
 */
export const VERSUS_ROSTER: readonly CharacterId[] = FIGHTERS.ids.filter(id => FIGHTERS.descriptor(id).picker !== false);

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
  /** Resolved arena identity sent through the shared launch path (#781). */
  arena: ArenaId;
}

export interface VersusSeat {
  joined: boolean;
  token: number | null;
  sourceId: string | null;
  index: number;
  ready: boolean;
}

/** The post-lineup arena step: eligible catalog entries in catalog order plus the final Random row. */
export interface VersusArenaStep {
  /** Versus-eligible arena ids for the chosen p2 controller, in catalog order. */
  readonly options: readonly ArenaId[];
  /** Highlighted row; `options.length` is the final Random row. */
  readonly cursor: number;
}

export type VersusSelectPhase = 'select' | 'arena';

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
  /** Present once both picks are ready and the catalog offers a choice or none. */
  phase: VersusSelectPhase;
  arena: VersusArenaStep | null;
  /** Seat whose ready lock opens when Back returns from the arena step. */
  lastConfirmed: Seat | null;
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
  | { type: 'arena-move'; seat: Seat; token: number; delta: -1 | 1 }
  | { type: 'arena-point'; seat: Seat; token: number; index: number }
  | { type: 'arena-confirm'; seat: Seat; token: number }
  | { type: 'arena-back' }
  | { type: 'reset' }
  | { type: 'exit' };

export interface VersusSelectStep {
  state: VersusSelectState;
  /** Set only on the transition that arms a launch. Repeats stay null. */
  launched: VersusLaunch | null;
}

/** Injectable catalog and random source; defaults keep the shipped catalog and pure core. */
export interface VersusSelectOptions {
  arenas?: ArenaRegistry;
  random?: () => number;
}

const emptySeat = (): VersusSeat => ({ joined: false, token: null, sourceId: null, index: 0, ready: false });

export function createVersusSelectState(): VersusSelectState {
  return {
    mode: null,
    cpuPick: false,
    seats: { p1: emptySeat(), p2: emptySeat() },
    phase: 'select',
    arena: null,
    lastConfirmed: null,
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

function picksReady(state: VersusSelectState): boolean {
  if (state.mode === null) return false;
  // The CPU seat asks its one human twice — own fighter, then the CPU pick;
  // the two-human game needs both seats joined and confirmed.
  const humanSeats: readonly Seat[] = state.mode === 'cpu' ? ['p1'] : VERSUS_SEATS;
  const ready = humanSeats.every(seat => {
    const cursor = state.seats[seat];
    return cursor.joined && cursor.ready && cursor.token !== null && cursor.sourceId !== null;
  });
  const cpuAnswered = state.mode !== 'cpu' || (state.cpuPick && state.seats.p2.ready);
  return ready && cpuAnswered;
}

function armLaunch(state: VersusSelectState, arena: ArenaId, roster: readonly CharacterId[]): VersusSelectStep {
  if (state.launch || state.exited || state.mode === null) return { state, launched: null };
  const cpu = state.mode === 'cpu';
  const launched: VersusLaunch = {
    id: state.nextLaunchId,
    lineup: lineupOf(state, roster),
    p2Controller: cpu ? 'ai' : 'human',
    arena,
  };
  return {
    state: { ...state, launch: launched, nextLaunchId: state.nextLaunchId + 1 },
    launched,
  };
}

/**
 * Both picks are ready. One eligible arena is used immediately, as the visit
 * did before the catalogue grew; a real choice or an empty catalogue opens the
 * P1-operated arena step. The press that confirmed the last fighter stops
 * here and never doubles as an arena confirmation.
 */
function afterPicks(
  state: VersusSelectState,
  roster: readonly CharacterId[],
  options: VersusSelectOptions,
): VersusSelectStep {
  if (!picksReady(state)) return { state, launched: null };
  const controller: ControllerKind = state.mode === 'cpu' ? 'ai' : 'human';
  const arenas = options.arenas ?? ARENAS;
  const eligible = arenas.availableIn('versus', controller).map(entry => entry.id);
  if (eligible.length === 1) return armLaunch(state, eligible[0]!, roster);
  const cursor = eligible.length === 0 ? 0
    : eligible.includes(DEFAULT_ARENA_ID) ? eligible.indexOf(DEFAULT_ARENA_ID) : 0;
  return {
    state: {
      ...state,
      phase: 'arena',
      arena: { options: eligible, cursor },
    },
    launched: null,
  };
}

function randomIndex(length: number, random: (() => number) | undefined): number {
  const raw = random ? random() : 0;
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
  const clamped = Math.min(Math.max(value, 0), 0.9999999999999999);
  return Math.min(length - 1, Math.floor(clamped * length));
}

/**
 * Pure local-versus character select with the post-lineup arena step (#781).
 * The mode row answers «Два игрока» or «Против CPU» before the launch; the
 * CPU seat stays device-free: joins for p2 are rejected there, and the visit's
 * one human answers twice — their own fighter, then the CPU opponent through
 * the p2 cursor, moved and confirmed with the human's own token.
 *
 * Once both picks are ready, a catalog with one eligible arena launches it
 * immediately; two or more open a P1-only chooser whose final Random row
 * resolves one eligible id once through the injected source. Zero eligible
 * arenas open the same step without a choice so the screen can show the
 * unavailable state. Join never confirms, a held confirm does not emit a
 * second launch, stale tokens cannot act, a required disconnect returns the
 * visit to seat recovery, Back reopens the last confirmed pick, and exit or
 * the single launch freezes seat changes. `reset` opens a new selection.
 */
export function reduceVersusSelect(
  state: VersusSelectState,
  event: VersusSelectEvent,
  roster: readonly CharacterId[] = VERSUS_ROSTER,
  options: VersusSelectOptions = {},
): VersusSelectStep {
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

  if (event.type === 'arena-back') {
    if (!state.arena) return { state, launched: null };
    if (state.mode === 'cpu') {
      return {
        state: {
          ...replaceSeat(state, 'p2', { ...state.seats.p2, ready: false }),
          cpuPick: true,
          phase: 'select',
          arena: null,
          lastConfirmed: 'p2',
        },
        launched: null,
      };
    }
    const reopen: Seat = state.lastConfirmed ?? 'p2';
    return {
      state: {
        ...replaceSeat(state, reopen, { ...state.seats[reopen], ready: false }),
        phase: 'select',
        arena: null,
      },
      launched: null,
    };
  }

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
    return {
      state: { ...state, mode: event.mode, cpuPick: false, lastConfirmed: null, seats: { p1: state.seats.p1, p2 } },
      launched: null,
    };
  }

  const seat = state.seats[event.seat];
  if (event.type === 'join') {
    // No device claims the CPU seat — a second pad or keyboard group stays out.
    if (event.seat === 'p2' && state.mode === 'cpu') return { state, launched: null };
    const sourceId = event.sourceId.trim();
    if (!Number.isSafeInteger(event.token) || sourceId === '') return { state, launched: null };
    if (seat.joined && seat.token === event.token) return { state, launched: null };
    const next = replaceSeat(state, event.seat, {
      joined: true,
      token: event.token,
      sourceId,
      index: seat.index,
      ready: false,
    });
    return {
      state: {
        ...next,
        ...(state.arena ? { phase: 'select' as const, arena: null } : {}),
        lastConfirmed: state.lastConfirmed === event.seat ? null : state.lastConfirmed,
      },
      launched: null,
    };
  }
  if (event.type === 'disconnect') {
    if (!liveToken(seat, event.token)) return { state, launched: null };
    // A seat that leaves closes the CPU pick and any open arena step, so the
    // next Start needs a fresh seat recovery and no pending confirmation survives.
    // Losing the CPU visit's only human device also drops the device-free
    // seat's ready lock while its fighter cursor stays, so both fighters
    // confirm again before the arena step returns (#803).
    const unwound = state.mode === 'cpu' && event.seat === 'p1';
    const cpuPick = unwound ? false : state.cpuPick;
    const left = { ...seat, joined: false, token: null, sourceId: null, ready: false };
    const seats: Record<Seat, VersusSeat> = unwound
      ? { p1: left, p2: { ...state.seats.p2, ready: false } }
      : { ...state.seats, [event.seat]: left };
    const next = {
      ...state,
      seats,
      cpuPick,
      ...(state.arena ? { phase: 'select' as const, arena: null } : {}),
      lastConfirmed: state.lastConfirmed === event.seat ? null : state.lastConfirmed,
    };
    return { state: next, launched: null };
  }

  if (state.arena) {
    const arena = state.arena;
    if (event.seat !== 'p1' || !liveToken(state.seats.p1, event.token)) {
      return { state, launched: null };
    }
    if (event.type === 'arena-move') {
      if (event.delta !== -1 && event.delta !== 1 || arena.options.length === 0) {
        return { state, launched: null };
      }
      const total = arena.options.length + 1;
      const cursor = (arena.cursor + event.delta + total) % total;
      return { state: { ...state, arena: { ...arena, cursor } }, launched: null };
    }
    if (event.type === 'arena-point') {
      if (!Number.isInteger(event.index) || arena.options.length === 0
        || event.index < 0 || event.index > arena.options.length) {
        return { state, launched: null };
      }
      if (event.index === arena.cursor) return { state, launched: null };
      return { state: { ...state, arena: { ...arena, cursor: event.index } }, launched: null };
    }
    if (event.type === 'arena-confirm') {
      if (arena.options.length === 0) return { state, launched: null };
      const chosen = arena.cursor < arena.options.length
        ? arena.options[arena.cursor]!
        : arena.options[randomIndex(arena.options.length, options.random)]!;
      return armLaunch(state, chosen, roster);
    }
    return { state, launched: null };
  }

  // The device-free CPU seat has no live token of its own: the confirmed human
  // drives the CPU pick — move, point and the arming confirm — with the token
  // of the seat they do own (#512).
  if (event.seat === 'p2' && state.mode === 'cpu') {
    const human = state.seats.p1;
    if (!state.cpuPick || human.token !== event.token) return { state, launched: null };
    const cpuSeat = state.seats.p2;
    if (event.type === 'confirm') {
      return afterPicks({ ...replaceSeat(state, 'p2', { ...cpuSeat, ready: true }), lastConfirmed: 'p2' }, roster, options);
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

  if (event.type === 'cancel') {
    if (seat.ready) {
      // Dropping the ready lock closes the CPU pick level it opened.
      const cpuPick = state.mode === 'cpu' && event.seat === 'p1' ? false : state.cpuPick;
      return {
        state: {
          ...replaceSeat(state, event.seat, { ...seat, ready: false }),
          cpuPick,
          lastConfirmed: state.lastConfirmed === event.seat ? null : state.lastConfirmed,
        },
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

  if (event.type !== 'confirm') return { state, launched: null };
  const confirmed = { ...replaceSeat(state, event.seat, { ...seat, ready: true }), lastConfirmed: event.seat };
  // The CPU visit's own-fighter confirm opens the CPU pick instead of arming
  // the launch; the same device answers the CPU seat next.
  if (state.mode === 'cpu' && event.seat === 'p1') {
    return { state: { ...confirmed, cpuPick: true }, launched: null };
  }
  return afterPicks(confirmed, roster, options);
}
