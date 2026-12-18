import type { CharacterId, ControllerKind, Seat } from '../fight/types.ts';
import { ARENAS, DEFAULT_ARENA_ID, type ArenaId, type ArenaRegistry } from '../fight/arenas.ts';
import { FIGHTERS, fighterPubliclyPickable, type FighterRegistry } from '../fight/fighters.ts';

/**
 * Playable roster of one registry: every registered fighter the public picker
 * offers, declaration order, same list on both seats and the CPU pick (#512).
 * Eligibility derives from the declaration's publication state (#876): only
 * released fighters are offered, so a staged identity never reaches the picker
 * by an omitted or forgotten flag — while the campaign-only Officer keeps his
 * released public availability and every DEV surface that enumerates the
 * registry still offers all of it.
 */
export function versusRoster(source: FighterRegistry = FIGHTERS): readonly CharacterId[] {
  return source.ids.filter(id => fighterPubliclyPickable(id, source));
}

/** The roster of the shipped registry. */
export const VERSUS_ROSTER: readonly CharacterId[] = versusRoster();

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

/** The unified visit's arena choices: eligible catalog entries in catalog order plus the final Random row. */
export interface VersusArenaStep {
  /** Versus-eligible arena ids for the chosen p2 controller, in catalog order. */
  readonly options: readonly ArenaId[];
  /** Highlighted row; `options.length` is the final Random row. */
  readonly cursor: number;
}

/** `arena` means the required fighter picks are ready (multi or zero choices); single-choice launches directly. */
export type VersusSelectPhase = 'select' | 'arena';

export interface VersusSelectState {
  /** Chosen visit kind; `null` until the mode row answers. Launch waits for it. */
  mode: VersusMode | null;
  seats: Record<Seat, VersusSeat>;
  /**
   * CPU visit opponent edit: the displayed default (or last chosen) CPU fighter
   * is already a valid pick once the human is ready. Opening Change sends the
   * roster to the device-free seat; one card click or confirm applies the
   * replacement. Closing without a choice restores `cpuRestoreIndex`.
   */
  cpuPick: boolean;
  /** Opponent index saved when a CPU edit opens; `null` while the pick is locked. */
  cpuRestoreIndex: number | null;
  /** Ready once required picks are complete; arena choices exist from mode selection on. */
  phase: VersusSelectPhase;
  /** Eligible catalog choices and their highlight; built as soon as the mode is known. */
  arena: VersusArenaStep | null;
  /** Seat whose ready lock opens when Back reopens a confirmed fighter. */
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
  | { type: 'commit'; seat: Seat; token: number; index: number }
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
const noStep = (state: VersusSelectState): VersusSelectStep => ({ state, launched: null });

export function createVersusSelectState(): VersusSelectState {
  return {
    mode: null,
    cpuPick: false,
    cpuRestoreIndex: null,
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

/** True once every joined required pick is confirmed; the displayed CPU fighter is valid unless an edit is open. */
export function versusPicksReady(state: VersusSelectState): boolean {
  if (state.mode === null) return false;
  // Against CPU the one human confirms their own fighter; the shown opponent
  // stays valid until Change opens an edit. Two players need both seats.
  const humanSeats: readonly Seat[] = state.mode === 'cpu' ? ['p1'] : VERSUS_SEATS;
  const ready = humanSeats.every(seat => {
    const cursor = state.seats[seat];
    return cursor.joined && cursor.ready && cursor.token !== null && cursor.sourceId !== null;
  });
  const cpuAnswered = state.mode !== 'cpu' || (state.seats.p2.ready && !state.cpuPick);
  return ready && cpuAnswered;
}

function acceptCpuDefault(state: VersusSelectState): VersusSelectState {
  return {
    ...state,
    cpuPick: false,
    cpuRestoreIndex: null,
    // Back from the ready arena reopens the default opponent first; a later
    // Back after closing that edit reopens the human fighter.
    lastConfirmed: 'p2',
    seats: { ...state.seats, p2: { ...state.seats.p2, ready: true } },
  };
}

function openCpuEdit(state: VersusSelectState): VersusSelectState {
  return {
    ...state,
    cpuPick: true,
    cpuRestoreIndex: state.seats.p2.index,
    phase: 'select',
    lastConfirmed: 'p2',
    seats: { ...state.seats, p2: { ...state.seats.p2, ready: false } },
  };
}

function closeCpuEdit(state: VersusSelectState, restore: boolean): VersusSelectState {
  const index = restore && state.cpuRestoreIndex !== null ? state.cpuRestoreIndex : state.seats.p2.index;
  return {
    ...state,
    cpuPick: false,
    cpuRestoreIndex: null,
    lastConfirmed: restore ? 'p1' : 'p2',
    seats: { ...state.seats, p2: { ...state.seats.p2, index, ready: true } },
  };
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

function defaultCursor(options: readonly ArenaId[]): number {
  if (options.length === 0) return 0;
  const preferred = options.indexOf(DEFAULT_ARENA_ID);
  return preferred >= 0 ? preferred : 0;
}

function initialArena(mode: VersusMode, options: VersusSelectOptions): VersusArenaStep {
  const arenas: ArenaRegistry = options.arenas ?? ARENAS;
  const controller: ControllerKind = mode === 'cpu' ? 'ai' : 'human';
  const eligible = arenas.availableIn('versus', controller).map(entry => entry.id);
  return { options: eligible, cursor: defaultCursor(eligible) };
}

function armLaunch(state: VersusSelectState, arena: ArenaId, roster: readonly CharacterId[]): VersusSelectStep {
  if (state.launch || state.exited || state.mode === null) return noStep(state);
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
 * Both required picks are ready. The arena choices were already built from the
 * mode's catalog, so re-confirm or highlight changes keep their cursor. One
 * eligible arena launches immediately like before the catalog grew; zero or
 * several eligible arenas enable the unified Start action. The confirm that
 * finishes the last fighter stops here and never doubles as Start.
 */
function afterPicks(
  state: VersusSelectState,
  roster: readonly CharacterId[],
  options: VersusSelectOptions,
  skipAutoLaunch = false,
): VersusSelectStep {
  if (!versusPicksReady(state) || state.mode === null) return noStep(state);
  const arena = state.arena ?? initialArena(state.mode, options);
  const eligible = arena.options;
  if (eligible.length === 1 && !skipAutoLaunch) {
    return armLaunch({ ...state, phase: 'select', arena: { options: eligible, cursor: 0 } }, eligible[0]!, roster);
  }
  const cursor = eligible.length === 0
    ? 0
    : arena.cursor >= 0 && arena.cursor <= eligible.length ? arena.cursor : defaultCursor(eligible);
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
 * Pure local-versus selection with unified fighter and arena choices (#822).
 * The mode row answers «Вдвоём» or «Против компьютера»; that answer immediately
 * builds the Versus-eligible arena catalog for the match controller and keeps
 * it throughout the visit. P1's joined token selects or highlights arenas on
 * screen as soon as they join, while keyboard/pad directional navigation
 * stays on the outstanding fighter pick(s) first — in Two Players P1's own
 * confirm hands P1 directions to the arena while P2 keeps picking; Against CPU
 * directions serve the own fighter and then the device-free CPU pick before
 * the arena row. P2's token and stale tokens never move the arena or Start.
 *
 * Required picks gate Start; an explicit fresh P1 arena-confirm (or the Start
 * button) arms exactly one launch with the highlighted arena, or resolves one
 * eligible arena for the final Random row and freezes it. The last fighter
 * confirm, a held/repeated confirm, an arena highlight or a ready lock never
 * arm a multi-arena launch; one eligible arena still auto-launches after the
 * existing two-player confirmations. Against CPU the displayed default opponent
 * is valid as soon as the human seat is ready, Start stays explicit, and a
 * fighter click never launches. Back reopens the last confirmed human fighter
 * or CPU opponent while preserving the other valid pick and the highlighted
 * arena; a required disconnect returns to seat recovery, clears pending
 * confirmations and restores the default highlight; exit and launch freeze
 * seat changes. `reset` opens a new selection.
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
    if (state.exited) return noStep(state);
    return { state: { ...state, exited: true }, launched: null };
  }
  if (state.exited || state.launch) return noStep(state);

  if (event.type === 'arena-back') {
    if (!versusPicksReady(state) || !state.arena) return noStep(state);
    if (state.mode === 'cpu') {
      if (state.lastConfirmed === 'p2') {
        return { state: openCpuEdit(state), launched: null };
      }
      return {
        state: {
          ...replaceSeat(state, 'p1', { ...state.seats.p1, ready: false }),
          phase: 'select',
        },
        launched: null,
      };
    }
    const reopen: Seat = state.lastConfirmed ?? 'p2';
    return {
      state: {
        ...replaceSeat(state, reopen, { ...state.seats[reopen], ready: false }),
        phase: 'select',
      },
      launched: null,
    };
  }

  if (event.type === 'mode') {
    // A confirmed seat has already answered; a mode switch would strand it.
    const humanReady = state.mode === 'cpu'
      ? state.seats.p1.ready
      : VERSUS_SEATS.some(seat => state.seats[seat].ready);
    if ((event.mode !== 'two' && event.mode !== 'cpu') || humanReady) {
      return noStep(state);
    }
    if (state.mode === event.mode) return noStep(state);
    // The human seat keeps its presence and cursor; the CPU pick never outlives
    // the mode switch, and a half-joined p2 leaves when the CPU takes the seat.
    const p2 = event.mode === 'cpu'
      ? { ...state.seats.p2, joined: false, token: null, sourceId: null, ready: false }
      : { ...state.seats.p2, index: 0, ready: false };
    return {
      state: {
        ...state,
        mode: event.mode,
        cpuPick: false,
        cpuRestoreIndex: null,
        phase: 'select',
        arena: initialArena(event.mode, options),
        lastConfirmed: null,
        seats: { p1: state.seats.p1, p2 },
      },
      launched: null,
    };
  }

  if (event.type === 'join') {
    // No device claims the CPU seat — a second pad or keyboard group stays out.
    if (event.seat === 'p2' && state.mode === 'cpu') return noStep(state);
    const sourceId = event.sourceId.trim();
    if (!Number.isSafeInteger(event.token) || sourceId === '') return noStep(state);
    const seat = state.seats[event.seat];
    if (seat.joined && seat.token === event.token) return noStep(state);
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
        phase: 'select',
        lastConfirmed: state.lastConfirmed === event.seat ? null : state.lastConfirmed,
      },
      launched: null,
    };
  }

  if (event.type === 'disconnect') {
    const seat = state.seats[event.seat];
    if (!liveToken(seat, event.token)) return noStep(state);
    // A required seat leaves closes the CPU pick and any pending arena
    // confirmation, returning to seat recovery with the default arena
    // highlight. Losing the CPU visit's only human device also drops the
    // device-free seat's ready lock while its fighter cursor stays, so both
    // fighters confirm again before the arena step returns (#803).
    const unwound = state.mode === 'cpu' && event.seat === 'p1';
    const left = { ...seat, joined: false, token: null, sourceId: null, ready: false };
    const restoredIndex = unwound && state.cpuRestoreIndex !== null ? state.cpuRestoreIndex : state.seats.p2.index;
    const seats: Record<Seat, VersusSeat> = unwound
      ? { p1: left, p2: { ...state.seats.p2, index: restoredIndex, ready: false } }
      : { ...state.seats, [event.seat]: left };
    const arena = state.arena
      ? { ...state.arena, cursor: defaultCursor(state.arena.options) }
      : null;
    return {
      state: {
        ...state,
        seats,
        cpuPick: unwound ? false : state.cpuPick,
        cpuRestoreIndex: unwound ? null : state.cpuRestoreIndex,
        phase: 'select',
        arena,
        lastConfirmed: state.lastConfirmed === event.seat || (unwound && state.lastConfirmed === 'p2')
          ? null
          : state.lastConfirmed,
      },
      launched: null,
    };
  }

  // The device-free CPU seat has no live token of its own: the confirmed human
  // drives an open opponent edit — move, point, one-click commit, confirm and
  // cancel — with the token of the seat they do own (#512, #933).
  if (event.seat === 'p2' && state.mode === 'cpu') {
    const human = state.seats.p1;
    if (!liveToken(human, event.token) || !human.ready) return noStep(state);
    const cpuSeat = state.seats.p2;
    if (event.type === 'confirm') {
      if (!state.cpuPick) return noStep(state);
      return afterPicks(closeCpuEdit(state, false), roster, options, true);
    }
    if (event.type === 'cancel') {
      if (state.cpuPick) {
        return afterPicks(closeCpuEdit(state, true), roster, options, true);
      }
      if (!cpuSeat.ready) return noStep(state);
      return { state: openCpuEdit(state), launched: null };
    }
    // A locked CPU pick ignores roster motion until Change reopens the edit.
    if (!state.cpuPick || cpuSeat.ready) return noStep(state);
    if (event.type === 'move') {
      if (event.delta !== -1 && event.delta !== 1 || roster.length === 0) return noStep(state);
      const index = (cpuSeat.index + event.delta + roster.length) % roster.length;
      return { state: replaceSeat(state, 'p2', { ...cpuSeat, index }), launched: null };
    }
    if (event.type === 'point') {
      if (!Number.isInteger(event.index) || event.index < 0 || event.index >= roster.length) {
        return noStep(state);
      }
      if (event.index === cpuSeat.index) return noStep(state);
      return { state: replaceSeat(state, 'p2', { ...cpuSeat, index: event.index }), launched: null };
    }
    if (event.type === 'commit') {
      if (!Number.isInteger(event.index) || event.index < 0 || event.index >= roster.length) {
        return noStep(state);
      }
      const pointed = event.index === cpuSeat.index
        ? state
        : replaceSeat(state, 'p2', { ...cpuSeat, index: event.index });
      return afterPicks(closeCpuEdit(pointed, false), roster, options, true);
    }
    return noStep(state);
  }

  if (event.type === 'arena-move' || event.type === 'arena-point' || event.type === 'arena-confirm') {
    const arena = state.arena;
    if (event.seat !== 'p1' || state.mode === null || !arena || !liveToken(state.seats.p1, event.token)) {
      return noStep(state);
    }
    if (event.type === 'arena-point') {
      if (arena.options.length === 0) return noStep(state);
      if (!Number.isInteger(event.index) || event.index < 0 || event.index > arena.options.length) {
        return noStep(state);
      }
      if (event.index === arena.cursor) return noStep(state);
      return { state: { ...state, arena: { ...arena, cursor: event.index } }, launched: null };
    }
    if (event.type === 'arena-move') {
      if (arena.options.length === 0) return noStep(state);
      // P1 directions reach the arena after their own fighter is locked; the
      // CPU visit finishes both picks first because directions serve the
      // outstanding fighter pick before the arena row.
      const navigating = state.mode === 'two' ? state.seats.p1.ready : versusPicksReady(state);
      if (!navigating) return noStep(state);
      if (event.delta !== -1 && event.delta !== 1) return noStep(state);
      const total = arena.options.length + 1;
      const cursor = (arena.cursor + event.delta + total) % total;
      return { state: { ...state, arena: { ...arena, cursor } }, launched: null };
    }
    if (event.type === 'arena-confirm') {
      if (!versusPicksReady(state) || arena.options.length === 0) return noStep(state);
      const chosen = arena.cursor < arena.options.length
        ? arena.options[arena.cursor]!
        : arena.options[randomIndex(arena.options.length, options.random)]!;
      return armLaunch(state, chosen, roster);
    }
    return noStep(state);
  }

  const seat = state.seats[event.seat];
  if (!liveToken(seat, event.token)) return noStep(state);

  if (event.type === 'cancel') {
    if (seat.ready) {
      // Dropping a ready lock reopens that fighter while keeping the other
      // valid pick and the highlighted arena. In the CPU visit reopening the
      // human closes any opponent edit and restores the previous opponent.
      const restored = state.mode === 'cpu' && event.seat === 'p1' && state.cpuPick
        ? closeCpuEdit(state, true)
        : state;
      return {
        state: {
          ...replaceSeat(restored, event.seat, { ...restored.seats[event.seat], ready: false }),
          cpuPick: state.mode === 'cpu' && event.seat === 'p1' ? false : restored.cpuPick,
          cpuRestoreIndex: state.mode === 'cpu' && event.seat === 'p1' ? null : restored.cpuRestoreIndex,
          phase: 'select',
          lastConfirmed: restored.lastConfirmed === event.seat ? null : restored.lastConfirmed,
        },
        launched: null,
      };
    }
    return {
      state: {
        ...replaceSeat(state, event.seat, { ...seat, joined: false, token: null, sourceId: null, ready: false }),
        phase: 'select',
        lastConfirmed: state.lastConfirmed === event.seat ? null : state.lastConfirmed,
      },
      launched: null,
    };
  }

  if (seat.ready) return noStep(state);

  if (event.type === 'move') {
    if (event.delta !== -1 && event.delta !== 1 || roster.length === 0) return noStep(state);
    const index = (seat.index + event.delta + roster.length) % roster.length;
    return { state: replaceSeat(state, event.seat, { ...seat, index }), launched: null };
  }

  if (event.type === 'point') {
    if (!Number.isInteger(event.index) || event.index < 0 || event.index >= roster.length) {
      return noStep(state);
    }
    if (event.index === seat.index) return noStep(state);
    return { state: replaceSeat(state, event.seat, { ...seat, index: event.index }), launched: null };
  }

  if (event.type === 'commit') {
    if (!Number.isInteger(event.index) || event.index < 0 || event.index >= roster.length) {
      return noStep(state);
    }
    const pointed = event.index === seat.index ? state : replaceSeat(state, event.seat, { ...seat, index: event.index });
    const confirmed = {
      ...replaceSeat(pointed, event.seat, { ...pointed.seats[event.seat], ready: true }),
      lastConfirmed: event.seat,
    };
    // A mouse commit locks the pick and never arms a launch, including the
    // one-eligible-arena branch that a keyboard/pad confirm still resolves.
    if (state.mode === 'cpu' && event.seat === 'p1') {
      return afterPicks(acceptCpuDefault(confirmed), roster, options, true);
    }
    return afterPicks(confirmed, roster, options, true);
  }

  if (event.type !== 'confirm') return noStep(state);
  const confirmed = {
    ...replaceSeat(state, event.seat, { ...seat, ready: true }),
    lastConfirmed: event.seat,
  };
  // The CPU visit's own-fighter confirm accepts the displayed opponent and
  // waits for an explicit Start; a held confirm cannot launch.
  if (state.mode === 'cpu' && event.seat === 'p1') {
    return afterPicks(acceptCpuDefault(confirmed), roster, options, true);
  }
  return afterPicks(confirmed, roster, options);
}
