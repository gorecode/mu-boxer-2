import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { typingTarget } from '../fight/device-input.ts';
import type { CharacterId, Seat } from '../fight/types.ts';
import { ARENAS, type ArenaId, type ArenaRegistry } from '../fight/arenas.ts';
import { FIGHTERS, fighterControlFamily, type FighterRegistry } from '../fight/fighters.ts';
import { arenaName, arenaThumbnailUrl, fighterPortraitUrl } from '../fight/presentation.ts';
import { settleMenuPulses, type PairInputAdapter, type PairMenuPulse } from '../input/pair-input.ts';
import { keyboardButtonLabels } from './controls.ts';
import { settings } from './settings-store.ts';
import { deviceKey } from '../input/pair-seats.ts';
import {
  VERSUS_SEATS,
  createVersusSelectState,
  otherSeat,
  reduceVersusSelect,
  versusCharacter,
  versusCpuSeatAllows,
  versusCpuSeatCanFight,
  versusCpuSeatRoster,
  versusHumanSeat,
  versusPicksReady,
  versusRoster,
  type VersusLaunch,
  type VersusMode,
  type VersusSelectEvent,
  type VersusSelectOptions,
  type VersusSelectPhase,
  type VersusSelectState,
} from './versus-select.ts';

const defaultRandom = (): number => Math.random();

export interface VersusSelectScreenProps {
  onLaunch?: (launch: VersusLaunch) => void;
  onExit?: () => void;
  /** Shared with the fight. Absent on the standalone roster fixture. */
  adapter?: PairInputAdapter;
  /** Shared arena catalog; production uses the shipped one. */
  arenas?: ArenaRegistry;
  /** Shared fighter registry; production uses the shipped one. */
  fighters?: FighterRegistry;
  /** Injectable source for the Random arena row; production uses Math.random. */
  random?: () => number;
}

/** Live scroll affordances of one horizontal strip. */
interface StripNav {
  /** The strip's content is wider than its own view. */
  overflow: boolean;
  canBack: boolean;
  canForward: boolean;
}

const NO_STRIP_NAV: StripNav = { overflow: false, canBack: false, canForward: false };

/**
 * Measures one strip's overflow and end states (#900). The strip stays the only
 * scroll container; its first observation, a new box, a scroll and changed
 * content all re-measure, so the flanking buttons exist only while the content
 * really overflows and each end reads as reached. Showing the buttons narrows
 * the strip, which can only keep it overflowing, and hiding them widens it,
 * which can only keep it fitting — the two states never oscillate.
 */
function useStripNav(strip: HTMLElement | null): StripNav {
  const [nav, setNav] = useState<StripNav>(NO_STRIP_NAV);
  useEffect(() => {
    if (!strip) return;
    const measure = (): void => {
      const room = strip.scrollWidth - strip.clientWidth;
      const next: StripNav = {
        overflow: room > 1,
        canBack: strip.scrollLeft > 1,
        canForward: strip.scrollLeft < room - 1,
      };
      setNav(current => (
        current.overflow === next.overflow && current.canBack === next.canBack && current.canForward === next.canForward
          ? current
          : next
      ));
    };
    const box = new ResizeObserver(measure);
    box.observe(strip);
    if (strip.parentElement) box.observe(strip.parentElement);
    const content = new MutationObserver(measure);
    content.observe(strip, { childList: true, subtree: true, characterData: true });
    strip.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      box.disconnect();
      content.disconnect();
      strip.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [strip]);
  return nav;
}

/** One page of the strip in the asked direction, clamped to its own scroll range. */
function pageStrip(strip: HTMLElement | null, direction: -1 | 1): void {
  if (!strip || strip.clientWidth < 1) return;
  const room = Math.max(0, strip.scrollWidth - strip.clientWidth);
  strip.scrollLeft = Math.max(0, Math.min(strip.scrollLeft + direction * strip.clientWidth, room));
}

/** A visible mouse control beside a strip; it scrolls the strip and never changes a pick. */
function StripNavButton({ id, direction, label, disabled, onClick }: {
  id: string;
  direction: -1 | 1;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      id={id}
      className={`versus-strip-nav versus-strip-nav-${direction < 0 ? 'back' : 'forward'}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <span aria-hidden="true">{direction < 0 ? '◄' : '►'}</span>
    </button>
  );
}

/** Label key for the device that actually owns the seat. */
function sourceKey(sourceId: string | null): string {
  if (sourceId === 'keys-p1') return 'game:versus.source.keysP1';
  if (sourceId === 'keys-p2') return 'game:versus.source.keysP2';
  if (sourceId === 'touch') return 'game:versus.source.touch';
  if (sourceId?.startsWith('pad:')) return 'game:versus.source.pad';
  return 'game:versus.source.waiting';
}

/** A finger or a pen answers with the screen's own controls; a mouse or a key keeps the keyboard group. */
function touchPointer(kind: string): boolean {
  return kind === 'touch' || kind === 'pen';
}

export function VersusSelectScreen({ onLaunch, onExit, adapter, arenas, fighters, random }: VersusSelectScreenProps) {
  const { t } = useTranslation();
  const catalog = arenas ?? ARENAS;
  const registry = fighters ?? FIGHTERS;
  const randomSource = random ?? defaultRandom;
  /** The registry's own public roster; the shipped registry keeps the shipped list. */
  const roster = useMemo(() => versusRoster(registry), [registry]);
  const cpuRosters = useMemo<Record<Seat, readonly CharacterId[]>>(
    () => ({
      p1: versusCpuSeatRoster('p1', registry),
      p2: versusCpuSeatRoster('p2', registry),
    }),
    [registry],
  );
  const selectOptions = useMemo<VersusSelectOptions>(() => ({
    arenas: catalog, random: randomSource, cpuSeatRoster: seat => cpuRosters[seat],
    cpuCanFight: (character, seat) => versusCpuSeatCanFight(character, seat, registry),
  }), [catalog, randomSource, cpuRosters, registry]);
  const optionsRef = useRef(selectOptions);
  useEffect(() => {
    optionsRef.current = selectOptions;
  }, [selectOptions]);
  /** Portraits are descriptor data: every registered fighter names its own public art path (#510). */
  const portraits = useMemo<Record<CharacterId, string>>(
    () => Object.fromEntries(roster.map(id => [id, fighterPortraitUrl(id, registry)])),
    [roster, registry],
  );
  const [state, setState] = useState<VersusSelectState>(createVersusSelectState);
  const stateRef = useRef(state);
  const picksReady = versusPicksReady(state);
  const humanSeatNow = versusHumanSeat(state);
  const humanJoinedNow = state.seats[humanSeatNow].joined;
  const humanReadyNow = state.seats[humanSeatNow].ready;
  const send = useCallback((event: VersusSelectEvent): void => {
    const next = reduceVersusSelect(stateRef.current, event, roster, optionsRef.current);
    if (next.state === stateRef.current) return;
    stateRef.current = next.state;
    setState(next.state);
  }, [roster]);
  const [pointerSeat, setPointerSeat] = useState<Seat>('p1');
  const [ownerPrompt, setOwnerPrompt] = useState<Seat | null>(null);
  const [lost, setLost] = useState<Record<Seat, boolean>>({ p1: false, p2: false });
  const [brokenThumbs, setBrokenThumbs] = useState<ReadonlySet<string>>(() => new Set());
  const tokens = useRef<Record<Seat, number | null>>({ p1: null, p2: null });
  const launchSeen = useRef<number | null>(null);
  const rosterRef = useRef<HTMLDivElement | null>(null);
  const choicesRef = useRef<HTMLDivElement | null>(null);
  /** The live strips as state, so their navigation follows a strip that mounts later. */
  const [rosterNode, setRosterNode] = useState<HTMLDivElement | null>(null);
  const [choicesNode, setChoicesNode] = useState<HTMLDivElement | null>(null);
  const attachRoster = useCallback((node: HTMLDivElement | null): void => {
    rosterRef.current = node;
    setRosterNode(node);
  }, []);
  const attachChoices = useCallback((node: HTMLDivElement | null): void => {
    choicesRef.current = node;
    setChoicesNode(node);
  }, []);
  const rosterNav = useStripNav(rosterNode);
  const arenaNav = useStripNav(choicesNode);
  const takeRef = useRef<() => void>(() => {});
  const stepBackRef = useRef<() => void>(() => {});
  /** Pointer kind of the answer that is about to click a seat button; a key clears it. */
  const pointerKind = useRef('');
  /** Pointer kind of the roster card click that is about to land. */
  const cardPointerKind = useRef('');
  /** Pointer kind for the arena list, Start and unavailable controls. */
  const arenaPointerKind = useRef('');
  /** The mode row hands the focus back to the button that answered last. */
  const returnMode = useRef<VersusMode | null>(null);
  /** A Back from the CPU pick hands the keyboard to the human's own confirm. */
  const returnPick = useRef(false);
  /** A Back from the ready arena state returns focus to the reopened fighter or CPU pick. */
  const returnFromArena = useRef(false);
  /** A lost seat returns focus to its seat recovery. */
  const returnLost = useRef<Seat | null>(null);

  const markBroken = useCallback((url: string): void => {
    setBrokenThumbs(current => {
      if (current.has(url)) return current;
      const next = new Set(current);
      next.add(url);
      return next;
    });
  }, []);

  useEffect(() => {
    // The game flow owns body.screen. The standalone fixture has no host callbacks.
    if (onLaunch || onExit) return;
    const body = document.body.dataset;
    body.screen = 'versus-select';
    body.exited = String(state.exited);
    body.launch = state.launch ? String(state.launch.id) : '';
    return () => {
      delete body.screen;
      delete body.exited;
      delete body.launch;
    };
  }, [state.exited, state.launch, onLaunch, onExit]);

  useEffect(() => {
    if (!state.launch || launchSeen.current === state.launch.id) return;
    launchSeen.current = state.launch.id;
    onLaunch?.(state.launch);
  }, [state.launch, onLaunch]);

  useEffect(() => {
    const onHide = (): void => {
      if (document.visibilityState !== 'hidden') return;
      adapter?.clear();
      for (const seat of VERSUS_SEATS) {
        adapter?.releaseSeat(seat);
        const token = tokens.current[seat];
        if (token === null) continue;
        send({ type: 'disconnect', seat, token });
        tokens.current[seat] = null;
        setLost(current => ({ ...current, [seat]: true }));
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [adapter, send]);

  useEffect(() => {
    if (!adapter) return;
    adapter.setCombat(false);
    adapter.setMenu(true);
    const take = (): void => {
      for (const event of adapter.drainEvents()) {
        if (event.type === 'join') {
          // The CPU seat is no device slot; a stray join stays a no-op.
          if (stateRef.current.mode === 'cpu' && event.seat === stateRef.current.cpuSeat) continue;
          const sourceId = deviceKey(event.device);
          const seatState = stateRef.current.seats[event.seat];
          if (seatState.joined && seatState.sourceId === sourceId) continue;
          const token = (tokens.current[event.seat] ?? 0) + 1;
          tokens.current[event.seat] = token;
          setLost(current => ({ ...current, [event.seat]: false }));
          send({ type: 'join', seat: event.seat, token, sourceId });
        } else if (event.type === 'seatLost') {
          const token = tokens.current[event.seat];
          if (token !== null) send({ type: 'disconnect', seat: event.seat, token });
          tokens.current[event.seat] = null;
          setLost(current => ({ ...current, [event.seat]: true }));
          if (stateRef.current.mode !== null
            && (stateRef.current.mode !== 'cpu' || event.seat === otherSeat(stateRef.current.cpuSeat))) {
            returnLost.current = event.seat;
          }
        }
      }
      const pulses = adapter.drainMenu();
      if (stateRef.current.mode === null) {
        modeMenu(pulses);
        return;
      }
      const currentMode = stateRef.current.mode;
      const cpuSeat = currentMode === 'cpu' ? stateRef.current.cpuSeat : null;
      const activePulses = pulses.filter(pulse => pulse.seat !== cpuSeat);
      // Back wins any shared input batch: no confirm, move or Start in the same
      // poll can ride the pulse that asked to leave the level.
      if (activePulses.some(pulse => pulse.cancel)) {
        stepBackRef.current();
        return;
      }
      let fighterConfirmed = false;
      for (const pulse of activePulses) {
        arenaPointerKind.current = '';
        const before = stateRef.current;
        if (before.launch || before.exited) continue;
        const token = tokens.current[pulse.seat];
        const seatState = before.seats[pulse.seat];
        if (token === null || !seatState.joined) continue;
        const forward = (pulse.right || pulse.down) && !(pulse.left || pulse.up);
        const back = (pulse.left || pulse.up) && !(pulse.right || pulse.down);
        const delta: -1 | 0 | 1 = forward ? 1 : back ? -1 : 0;
        if (before.mode === 'cpu') {
          const humanSeat = otherSeat(before.cpuSeat);
          if (pulse.seat !== humanSeat) continue;
          // Against CPU: directions serve the outstanding fighter pick — own
          // fighter first, then an open opponent edit — before the arena.
          if (!seatState.ready) {
            if (delta !== 0) send({ type: 'move', seat: humanSeat, token, delta });
            if (pulse.confirm) {
              send({ type: 'confirm', seat: humanSeat, token });
              fighterConfirmed = true;
            }
          } else if (before.cpuPick) {
            if (delta !== 0) send({ type: 'move', seat: before.cpuSeat, token, delta });
            if (pulse.confirm) {
              send({ type: 'confirm', seat: before.cpuSeat, token });
              fighterConfirmed = true;
            }
          } else if (versusPicksReady(before)) {
            if (delta !== 0) send({ type: 'arena-move', seat: humanSeat, token, delta });
            if (pulse.confirm && !fighterConfirmed && versusPicksReady(stateRef.current)) {
              send({ type: 'arena-confirm', seat: humanSeat, token });
            }
          }
          continue;
        }
        if (pulse.seat === 'p2') {
          // P2 keeps navigating and confirming their own roster pick, never the arena.
          if (!seatState.ready) {
            if (delta !== 0) send({ type: 'move', seat: 'p2', token, delta });
            if (pulse.confirm) {
              send({ type: 'confirm', seat: 'p2', token });
              fighterConfirmed = true;
            }
          }
          continue;
        }
        if (!seatState.ready) {
          if (delta !== 0) send({ type: 'move', seat: 'p1', token, delta });
          if (pulse.confirm) {
            send({ type: 'confirm', seat: 'p1', token });
            fighterConfirmed = true;
          }
          continue;
        }
        // P1's own confirmation shifted their directions to the arena while
        // P2 can still finish the roster pick.
        if (delta !== 0) send({ type: 'arena-move', seat: 'p1', token, delta });
        if (pulse.confirm && !fighterConfirmed && versusPicksReady(stateRef.current)) {
          send({ type: 'arena-confirm', seat: 'p1', token });
        }
      }
    };
    /** Pad edges on the mode row: East/B backs out like Esc, left/right move
     * the focus, confirm answers. */
    const modeMenu = (pulses: readonly PairMenuPulse[]): void => {
      const settled = settleMenuPulses(pulses);
      if (settled.cancel) {
        stepBackRef.current();
        return;
      }
      if (!settled.move && !settled.confirm) return;
      const buttons = ['versus-mode-two', 'versus-mode-cpu']
        .map(id => document.getElementById(id))
        .filter((node): node is HTMLElement => node !== null);
      if (!buttons.length) return;
      const active = document.activeElement instanceof HTMLElement && buttons.includes(document.activeElement)
        ? document.activeElement
        : null;
      const index = active ? buttons.indexOf(active) : -1;
      const next = index < 0
        ? buttons[settled.move < 0 ? buttons.length - 1 : 0]!
        : buttons[(index + settled.move + buttons.length) % buttons.length]!;
      next.focus({ preventScroll: true });
      if (settled.confirm) next.click();
    };
    takeRef.current = take;
    for (const status of adapter.seatStatuses()) {
      if (!status.device) continue;
      const sourceId = deviceKey(status.device);
      const token = (tokens.current[status.seat] ?? 0) + 1;
      tokens.current[status.seat] = token;
      send({ type: 'join', seat: status.seat, token, sourceId, restored: true });
    }
    let frame = 0;
    const loop = (): void => {
      adapter.pollPads();
      take();
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      adapter.setMenu(false);
      takeRef.current = () => {};
    };
  }, [adapter, send]);

  useEffect(() => {
    if (!adapter) return;
    // The CPU visit keeps every device off the assigned CPU seat; leaving the
    // screen hands the seat back (the fight host sets its own mark from the launch).
    adapter.setCpuSeat(state.mode === 'cpu' ? state.cpuSeat : null);
  }, [adapter, state.mode, state.cpuSeat]);

  const chooseCpuSeat = (seat: Seat): void => {
    const current = stateRef.current;
    if (current.mode !== 'cpu' || current.cpuSeat === seat || current.launch || current.exited) return;
    for (const joined of VERSUS_SEATS) {
      adapter?.releaseSeat(joined);
      tokens.current[joined] = null;
    }
    setLost({ p1: false, p2: false });
    setOwnerPrompt(null);
    setPointerSeat(otherSeat(seat));
    // Release synchronously so a click that immediately follows cannot claim
    // the old human seat as the new CPU seat.
    adapter?.setCpuSeat(seat);
    send({ type: 'cpu-seat', seat });
  };

  const join = (seat: Seat, sourceId: string): void => {
    const token = (tokens.current[seat] ?? 0) + 1;
    tokens.current[seat] = token;
    setPointerSeat(seat);
    setLost(current => ({ ...current, [seat]: false }));
    send({ type: 'join', seat, token, sourceId });
  };

  const joinSeat = (seat: Seat, kind: string): boolean => {
    setPointerSeat(seat);
    setOwnerPrompt(null);
    if (stateRef.current.seats[seat].joined) return true;
    if (stateRef.current.mode === null) return false;
    if (stateRef.current.mode === 'cpu' && seat === stateRef.current.cpuSeat) return false;
    // A finger answers the CPU seat with the screen's own controls; every other
    // answer keeps that seat's keyboard group (#455).
    const touch = stateRef.current.mode === 'cpu' && touchPointer(kind);
    if (adapter) {
      const claimed = touch ? adapter.claimTouch(seat) : adapter.claimKeyboard(seat);
      takeRef.current();
      if (!claimed || !stateRef.current.seats[seat].joined) {
        setOwnerPrompt(seat);
        return false;
      }
      return true;
    }
    join(seat, touch ? 'touch' : seat === 'p1' ? 'keys-p1' : 'keys-p2');
    return true;
  };

  /** Reopens one ready pick so the shared mouse can edit that seat only. The
   * CPU opponent edit is its own level: it never moves the shared pointer off
   * the human seat, the open pick states its own target (#1213). */
  const editSeat = (seat: Seat): void => {
    const current = stateRef.current;
    if (current.mode === null || current.launch || current.exited) return;
    if (current.mode === 'cpu' && seat === current.cpuSeat) {
      const humanSeat = otherSeat(current.cpuSeat);
      const token = tokens.current[humanSeat];
      if (token === null || !current.seats[humanSeat].ready) return;
      setOwnerPrompt(null);
      if (!current.cpuPick) send({ type: 'cancel', seat, token });
      return;
    }
    const cursor = current.seats[seat];
    const token = tokens.current[seat];
    setPointerSeat(seat);
    setOwnerPrompt(null);
    if (!cursor.joined || token === null) {
      joinSeat(seat, 'mouse');
      return;
    }
    if (cursor.ready) send({ type: 'cancel', seat, token });
  };

  const chooseMode = (mode: VersusMode): void => {
    if (stateRef.current.mode === mode) return;
    send({ type: 'mode', mode });
    if (mode === 'cpu') setPointerSeat(versusHumanSeat(stateRef.current));
  };

  // A fresh mode hands the keyboard to the seat the human answers.
  useEffect(() => {
    if (state.mode === null || state.launch) return;
    if (humanJoinedNow) return;
    document.getElementById(`versus-seat-${humanSeatNow}`)?.focus({ preventScroll: true });
  }, [state.mode, state.cpuSeat, state.launch, humanSeatNow, humanJoinedNow]);

  // Opening the CPU opponent edit hands the keyboard to its confirm button.
  useEffect(() => {
    if (state.mode !== 'cpu' || !state.cpuPick || !humanReadyNow || state.launch) return;
    document.getElementById(`versus-ready-${state.cpuSeat}`)?.focus({ preventScroll: true });
  }, [state.mode, state.cpuSeat, state.cpuPick, humanReadyNow, state.launch]);

  // Returning to the mode row puts the selection back on the answered button.
  useEffect(() => {
    if (state.mode !== null) return;
    const wanted = returnMode.current;
    if (wanted === null) return;
    returnMode.current = null;
    document.getElementById(wanted === 'cpu' ? 'versus-mode-cpu' : 'versus-mode-two')
      ?.focus({ preventScroll: true });
  }, [state.mode]);

  // A Back from the CPU pick closes only that level, so the human's joined
  // fighter gets the focus back on its own confirm.
  useEffect(() => {
    if (state.launch || !returnPick.current) return;
    if (state.mode !== 'cpu' || state.cpuPick) return;
    returnPick.current = false;
    document.getElementById(`versus-ready-${humanSeatNow}`)?.focus({ preventScroll: true });
  }, [state.cpuPick, state.mode, humanSeatNow, state.launch]);

  // A lost seat hands focus back to its recovery button once the reducer has
  // dropped the stale connection.
  useEffect(() => {
    const seat = returnLost.current;
    if (!seat) return;
    const joined = seat === 'p1' ? state.seats.p1.joined : state.seats.p2.joined;
    if (joined) return;
    returnLost.current = null;
    document.getElementById(`versus-seat-${seat}`)?.focus({ preventScroll: true });
  }, [state.seats.p1.joined, state.seats.p2.joined]);

  // Back from a ready arena state returns focus to the reopened fighter or the
  // CPU opponent pick.
  useEffect(() => {
    if (state.mode === null || state.phase === 'arena' || state.launch) return;
    if (!returnFromArena.current) return;
    returnFromArena.current = false;
    const target = state.mode === 'cpu' && state.cpuPick
      ? `versus-ready-${state.cpuSeat}`
      : `versus-ready-${state.lastConfirmed ?? (state.mode === 'cpu' ? humanSeatNow : 'p2')}`;
    document.getElementById(target)?.focus({ preventScroll: true });
  }, [state.mode, state.phase, state.lastConfirmed, state.cpuPick, state.cpuSeat, state.launch, humanSeatNow]);

  const revealArenaSelection = useCallback((focus: boolean): void => {
    const arena = stateRef.current.arena;
    if (!arena) return;
    if (arena.options.length === 0) {
      if (focus) document.getElementById('arena-back')?.focus({ preventScroll: true });
      return;
    }
    const id = arena.cursor < arena.options.length
      ? `arena-option-${arena.options[arena.cursor]}`
      : 'arena-option-random';
    const node = document.getElementById(id);
    if (!node) return;
    if (focus) node.focus({ preventScroll: true });
    const list = choicesRef.current;
    if (!list) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = node.getBoundingClientRect();
    const pad = 4;
    if (itemRect.left < listRect.left + pad) list.scrollLeft -= listRect.left + pad - itemRect.left;
    else if (itemRect.right > listRect.right - pad) list.scrollLeft += itemRect.right - listRect.right + pad;
    if (itemRect.top < listRect.top + pad) list.scrollTop -= listRect.top + pad - itemRect.top;
    else if (itemRect.bottom > listRect.bottom - pad) list.scrollTop += itemRect.bottom - listRect.bottom + pad;
  }, []);

  // Entering the ready arena state highlights and focuses its selected row;
  // every keyboard/pad/pointer highlight keeps the list's own scroll area
  // current without stealing focus when the mode row first builds the choices.
  const previousArena = useRef<{
    mode: VersusMode | null;
    options: readonly ArenaId[];
    cursor: number;
    phase: VersusSelectPhase;
  }>({ mode: null, options: [], cursor: 0, phase: 'select' });
  useEffect(() => {
    const arena = state.arena;
    const previous = previousArena.current;
    previousArena.current = {
      mode: state.mode,
      options: arena?.options ?? [],
      cursor: arena?.cursor ?? 0,
      phase: state.phase,
    };
    if (state.mode === null || !arena || state.launch || state.exited) return;
    const modeChanged = previous.mode !== state.mode;
    const enteredArena = previous.phase !== 'arena' && state.phase === 'arena';
    const cursorChanged = !modeChanged && previous.cursor !== arena.cursor;
    if (enteredArena || cursorChanged) revealArenaSelection(true);
  }, [state.mode, state.arena, state.phase, state.launch, state.exited, revealArenaSelection]);

  // A strip that gains or loses its navigation changes its own width; the
  // highlighted row stays revealed without taking the focus.
  useEffect(() => {
    revealArenaSelection(false);
  }, [arenaNav.overflow, revealArenaSelection]);

  // A keyboard or pad move answers without a pointer over the strip: scroll the
  // roster's own area just far enough to reveal the answered card whole — art,
  // name and seat marks included (#541). Only the seat that just answered is
  // revealed: one narrow strip cannot hold both cursors at once, and the idle
  // seat's card must not steal the scroll back. The scroll touches the strip
  // alone, so the page stays put, the answering control keeps the focus and a
  // finger or a wheel keeps scrolling the strip by hand.
  const revealed = useRef<Record<Seat, number>>({ p1: state.seats.p1.index, p2: state.seats.p2.index });
  useEffect(() => {
    const strip = rosterRef.current;
    if (!strip) return;
    const indexes: Record<Seat, number> = { p1: state.seats.p1.index, p2: state.seats.p2.index };
    const answered = VERSUS_SEATS.filter(seat => revealed.current[seat] !== indexes[seat]);
    revealed.current = indexes;
    const reveal = (index: number): void => {
      const card = strip.children[index];
      if (!(card instanceof HTMLElement)) return;
      const stripRect = strip.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const pad = 4;
      let next = strip.scrollLeft;
      if (cardRect.left < stripRect.left + pad) next = strip.scrollLeft + cardRect.left - stripRect.left - pad;
      else if (cardRect.right > stripRect.right - pad) next = strip.scrollLeft + cardRect.right - stripRect.right + pad;
      strip.scrollLeft = Math.max(0, Math.min(next, strip.scrollWidth - strip.clientWidth));
    };
    // On reselect the default opponent can move while the human cursor stays put.
    // Keep the player's card in view until they confirm it.
    const picking = state.mode === 'cpu' && humanJoinedNow && !humanReadyNow;
    for (const seat of answered) reveal(indexes[picking ? humanSeatNow : seat]);
  }, [state.seats.p1.index, state.seats.p2.index, state.mode, humanJoinedNow, humanReadyNow, humanSeatNow]);

  const exit = useCallback((): void => {
    send({ type: 'exit' });
    onExit?.();
  }, [onExit, send]);

  /** One Back closes one level: the ready arena state reopens the last confirmed
   * fighter or CPU opponent keeping the other valid pick and highlighted arena,
   * the CPU pick returns to the human's joined fighter with its ready lock
   * dropped, the seats answer re-opens the mode row — joined, ready or empty —
   * and the mode row itself exits like the «Меню» button. An armed launch is not
   * ours to cancel. */
  const stepBack = useCallback((): void => {
    const current = stateRef.current;
    if (current.launch) return;
    // A Back pressed while another queued menu edge is still waiting in the
    // adapter owns the transition; the stale edge cannot replay on the level
    // this Back just opened.
    adapter?.drainMenu();
    if (current.mode === null) {
      exit();
      return;
    }
    if (versusPicksReady(current)) {
      returnFromArena.current = true;
      send({ type: 'arena-back' });
      return;
    }
    // An open CPU opponent edit is a level of its own: Cancel, Escape and
    // East/B close it, restore the previous opponent and keep the human lock.
    if (current.mode === 'cpu' && current.cpuPick && current.seats[versusHumanSeat(current)].ready) {
      const token = tokens.current[versusHumanSeat(current)];
      if (token !== null) {
        send({ type: 'cancel', seat: current.cpuSeat, token });
        return;
      }
    }
    returnMode.current = current.mode;
    for (const seat of VERSUS_SEATS) {
      if (!current.seats[seat].joined) continue;
      const token = tokens.current[seat];
      if (token !== null) send({ type: 'disconnect', seat, token });
      adapter?.releaseSeat(seat);
      tokens.current[seat] = null;
    }
    send({ type: 'reset' });
    setLost({ p1: false, p2: false });
    setOwnerPrompt(null);
    setPointerSeat('p1');
  }, [adapter, exit, send]);

  useEffect(() => {
    stepBackRef.current = stepBack;
  });

  useEffect(() => {
    // Escape is the keyboard form of Back and follows the screen levels: the
    // ready arena state returns to the last confirmed fighter or CPU pick, the
    // CPU pick closes into the joined fighter, the seats answer closes into the
    // mode row whatever is joined or ready, and the mode row exits like the
    // «Меню» button. A held key acts once and so closes one level, and Escape
    // never confirms a seat or starts the match.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || typingTarget(event.target)) return;
      arenaPointerKind.current = '';
      event.preventDefault();
      if (event.repeat) return;
      if (stateRef.current.launch) return;
      stepBackRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const onSeatKeyDown = (seat: Seat, event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    // A key answers through the keyboard group whatever a pointer left behind.
    pointerKind.current = '';
    if (event.repeat) {
      event.preventDefault();
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const token = tokens.current[seat];
    if (token === null) return;
    const delta: -1 | 1 = event.key === 'ArrowLeft' ? -1 : 1;
    const current = stateRef.current;
    const cursor = current.seats[seat];
    if (current.mode === 'two') {
      if (seat === 'p2') {
        // P2 keyboard groups navigate their own unlocked roster pick; a locked
        // P2 seat never moves the arena.
        if (cursor.joined && !cursor.ready) send({ type: 'move', seat: 'p2', token, delta });
        return;
      }
      if (cursor.ready) send({ type: 'arena-move', seat: 'p1', token, delta });
      else send({ type: 'move', seat: 'p1', token, delta });
      return;
    }
    if (current.mode === 'cpu') {
      const humanSeat = versusHumanSeat(current);
      if (seat !== humanSeat) return;
      if (!cursor.ready) {
        send({ type: 'move', seat: humanSeat, token, delta });
      } else if (current.cpuPick) {
        send({ type: 'move', seat: current.cpuSeat, token, delta });
      } else if (versusPicksReady(current)) {
        send({ type: 'arena-move', seat: humanSeat, token, delta });
      }
    }
  };

  /** Arrows over the CPU pick's confirm move the device-free seat's cursor;
   * once both picks are ready they serve the arena row. */
  const onCpuPickKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    pointerKind.current = '';
    if (event.repeat) {
      event.preventDefault();
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const current = stateRef.current;
    const humanSeat = versusHumanSeat(current);
    const token = tokens.current[humanSeat];
    if (token === null) return;
    const delta: -1 | 1 = event.key === 'ArrowLeft' ? -1 : 1;
    if (current.mode === 'cpu' && current.cpuPick && current.seats[humanSeat].ready) {
      send({ type: 'move', seat: current.cpuSeat, token, delta });
    }
  };

  const pointAt = (index: number, kind: string): void => {
    // The CPU pick's pointer answers the device-free seat through the human's
    // token; with the edit closed the visit's human seat is the only target.
    const current = stateRef.current;
    const humanSeat = versusHumanSeat(current);
    const pick = current.mode === 'cpu' && current.cpuPick && current.seats[humanSeat].ready;
    const seat: Seat = pick ? current.cpuSeat : current.mode === 'cpu' ? humanSeat : pointerSeat;
    // Join on a completed tap so swiping the roster never claims a seat.
    if (current.mode === 'cpu' && !pick && touchPointer(kind) && !current.seats[seat].joined) {
      if (!joinSeat(seat, kind)) return;
    }
    const token = pick ? tokens.current[humanSeat] : tokens.current[seat];
    if (token === null) return;
    send({ type: 'point', seat, token, index });
  };

  /** Mouse roster click: claim an unowned default keyboard seat, then lock that pick. */
  const commitMousePick = (index: number): void => {
    const current = stateRef.current;
    if (current.mode === null || current.launch || current.exited) return;
    const humanSeat = versusHumanSeat(current);
    const pick = current.mode === 'cpu' && current.cpuPick && current.seats[humanSeat].ready;
    if (pick) {
      const token = tokens.current[humanSeat];
      if (token === null) return;
      send({ type: 'commit', seat: current.cpuSeat, token, index });
      return;
    }
    const seat: Seat = current.mode === 'cpu' ? humanSeat : pointerSeat;
    if (current.seats[seat].ready) return;
    if (!current.seats[seat].joined && !joinSeat(seat, 'mouse')) return;
    const token = tokens.current[seat];
    if (token === null) {
      setOwnerPrompt(seat);
      return;
    }
    send({ type: 'commit', seat, token, index });
    const next = stateRef.current;
    if (next.mode === 'two' && seat === 'p1' && next.seats.p1.ready && !next.seats.p2.ready) {
      setPointerSeat('p2');
    }
  };

  /** The arena belongs to the human seat; the other seat's touch panel cannot take it over. */
  const arenaSeatOf = (state: VersusSelectState): Seat => (state.mode === 'cpu' ? versusHumanSeat(state) : 'p1');
  const arenaPointerAllowed = (kind: string): boolean => {
    if (!touchPointer(kind)) return true;
    const touchSeat = adapter?.touchSeat();
    return touchSeat === null || touchSeat === undefined || touchSeat === arenaSeatOf(stateRef.current);
  };

  const pointArena = (index: number, kind: string): void => {
    if (!arenaPointerAllowed(kind)) return;
    const current = stateRef.current;
    if (!current.arena) return;
    const seat = arenaSeatOf(current);
    const token = tokens.current[seat];
    if (token === null) return;
    send({ type: 'arena-point', seat, token, index });
  };

  const confirmArena = (kind: string): void => {
    if (!arenaPointerAllowed(kind)) return;
    const current = stateRef.current;
    if (!current.arena) return;
    const seat = arenaSeatOf(current);
    const token = tokens.current[seat];
    if (token === null) return;
    send({ type: 'arena-confirm', seat, token });
  };

  const modeKnown = state.mode !== null;
  const arenaStep = state.arena;
  const arenaActive = state.phase === 'arena';
  const modeOpen = state.mode === null;
  const cpuVisit = state.mode === 'cpu';
  const arenaControlSeat: Seat = cpuVisit ? humanSeatNow : 'p1';
  const cpuPickOpen = !modeOpen && cpuVisit && state.cpuPick && state.seats[humanSeatNow].ready;
  const isCpuSeat = (seat: Seat): boolean => seat === state.cpuSeat && cpuVisit;
  const pointerOnCpuPick = cpuPickOpen;
  // The shared mouse answers the open opponent pick; once the edit closes, the
  // visit's human seat is the only roster target the hint can name (#1213).
  const mouseTarget: Seat = pointerOnCpuPick ? state.cpuSeat : cpuVisit ? humanSeatNow : pointerSeat;
  const seatStatus = (seat: Seat): string => {
    const cursor = state.seats[seat];
    // The CPU slot names itself in the source line: «CPU · Участковый» must survive any width.
    if (isCpuSeat(seat)) {
      if (cursor.ready) return t('game:versus.ready');
      return cpuPickOpen ? t('game:versus.choosing') : t('game:versus.source.cpu');
    }
    if (lost[seat] && !cursor.joined) return t('game:versus.lost');
    if (!cursor.joined) return t('game:versus.join');
    if (cursor.ready) return t('game:versus.ready');
    return t('game:versus.choosing');
  };
  const seatStateFor = (seat: Seat): string => {
    const cursor = state.seats[seat];
    if (isCpuSeat(seat)) return cursor.ready ? 'ready' : cpuPickOpen ? 'choosing' : 'cpu';
    if (lost[seat] && !cursor.joined) return 'lost';
    if (cursor.ready) return 'ready';
    return cursor.joined ? 'choosing' : 'waiting';
  };

  const lineup = {
    p1: versusCharacter(state, 'p1', roster),
    p2: versusCharacter(state, 'p2', roster),
  };
  const arenaPreview: ArenaId | 'random' | '' = arenaStep && arenaStep.options.length > 0
    ? arenaStep.cursor < arenaStep.options.length
      ? arenaStep.options[arenaStep.cursor]!
      : 'random'
    : '';
  const arenaPreviewLabel = arenaPreview === 'random'
    ? t('game:versus.arenaRandom')
    : arenaPreview ? arenaName(arenaPreview, catalog) : '';
  const randomSamples = arenaPreview === 'random' ? arenaStep!.options.slice(0, 2) : [];
  const previewUrls = arenaPreview === 'random'
    ? randomSamples.map(id => arenaThumbnailUrl(id, catalog))
    : arenaPreview ? [arenaThumbnailUrl(arenaPreview, catalog)] : [];
  const previewMissing = previewUrls.length > 0 && previewUrls.every(url => brokenThumbs.has(url));
  const stageHasArena = modeKnown && !!arenaStep && arenaStep.options.length > 0;
  const helpHidden = state.launch !== null || state.mode === null || arenaActive
    || !(cpuVisit || VERSUS_SEATS.some(seat => !state.seats[seat].joined));
  const helpText = arenaActive
    ? t('game:versus.arenaHelp')
    : cpuVisit
      ? t(cpuPickOpen ? 'game:versus.cpuPickHelp' : 'game:versus.cpuHelp')
      : t('game:versus.help');
  const instruction = arenaActive
    ? t('game:versus.readyHint')
    : cpuVisit
      ? cpuPickOpen ? t('game:versus.cpuOpponentHint') : t('game:versus.cpuOwnHint', { seat: humanSeatNow.toUpperCase() })
      : state.seats.p1.ready && !state.seats.p2.ready
        ? t('game:versus.waitP2')
        : state.seats.p2.ready && !state.seats.p1.ready
          ? t('game:versus.waitP1')
          : t('game:versus.pickHint');
  const hasArenas = !!arenaStep && arenaStep.options.length > 0;
  const startEnabled = hasArenas && picksReady && state.launch === null && !state.exited;
  const launchCopy = state.launch
    ? t('game:versus.launch', {
      p1: t(`game:versus.characters.${state.launch.lineup.p1}`),
      p2: t(`game:versus.characters.${state.launch.lineup.p2}`),
    })
    : '';
  const needsPlayer = cpuVisit && !humanJoinedNow;
  const keys = startEnabled && state.seats[arenaControlSeat].sourceId === `keys-${arenaControlSeat}`
    ? keyboardButtonLabels(settings().controls.keyboard[arenaControlSeat])
    : null;
  // Start stays in the last footer column. The venue sits in the column beside
  // it, and the wait copy fills the flexible column only while Start is held.
  const waitReason = !hasArenas || startEnabled || needsPlayer ? '' : (state.launch ? launchCopy : instruction);
  const cancelDisabled = (seat: Seat, cpu: boolean, pick: boolean, ready: boolean, joined: boolean): boolean => {
    if (modeOpen || state.exited || state.launch !== null) return true;
    if (cpu) return !(pick || (ready && state.seats[humanSeatNow].ready));
    return !joined;
  };

  const seatPanel = (seat: Seat) => {
    const character = versusCharacter(state, seat, roster);
    const cursor = state.seats[seat];
    const cpu = isCpuSeat(seat);
    const name = t(`game:versus.characters.${character}`);
    const joinHere = state.mode === 'two' && !cursor.joined;
    const source = joinHere || (lost[seat] && !cursor.joined) ? seatStatus(seat)
      : needsPlayer ? t('game:versus.human') : t(sourceKey(cursor.sourceId));
    const cpuLabel = cpu && t(versusCpuSeatCanFight(character, seat, registry)
      ? 'game:versus.cpuSeat' : 'game:versus.cpuPassiveSeat', { name });
    const portraitUrl = portraits[character];
    const portraitBroken = brokenThumbs.has(portraitUrl);
    const status = seatStateFor(seat);
    return (
      <figure
        key={seat}
        className={`versus-select-portrait versus-select-portrait-${seat}`}
        data-character={character}
        data-status={status}
        data-role={cpuVisit ? (cpu ? 'cpu' : 'human') : ''}
      >
        <div className="versus-select-art" data-art={portraitBroken ? 'missing' : 'ready'}>
          {portraitBroken ? (
            <span className="versus-select-art-fallback">{t('game:versus.artUnavailable')}</span>
          ) : (
            <img
              data-character={character}
              data-family={fighterControlFamily(character, registry)}
              src={portraitUrl}
              alt=""
              draggable={false}
              onError={() => markBroken(portraitUrl)}
            />
          )}
          {(!cpu || versusCpuSeatCanFight(character, seat, registry)) && (
            <span className="versus-style">{t(`game:versus.style.${character}`)}</span>
          )}
        </div>
        {(cpu || cursor.joined) && (
          <span className={`versus-select-status versus-select-status-${seat}`}>
            {cursor.ready ? '✓ ' : ''}{seatStatus(seat)}
          </span>
        )}
        <button
          type="button"
          id={`versus-seat-${seat}`}
          className={`versus-select-seat-button versus-select-plate versus-select-plate-${seat}`}
          aria-pressed={!cpu && mouseTarget === seat}
          disabled={modeOpen || cpu}
          data-joined={cursor.joined ? 'true' : 'false'}
          data-ready={cursor.ready ? 'true' : 'false'}
          data-character={cursor.joined || cpu ? versusCharacter(state, seat, roster) : ''}
          data-source={cursor.sourceId ?? ''}
          onPointerDown={event => { pointerKind.current = event.pointerType; }}
          onClick={() => {
            const kind = pointerKind.current;
            pointerKind.current = '';
            joinSeat(seat, kind);
          }}
          onKeyDown={event => onSeatKeyDown(seat, event)}
        >
          <span className={`versus-select-mark versus-select-mark-${seat}`}>{seat.toUpperCase()}</span>
          <span className="versus-select-seat-copy">
            <span className="versus-select-seat-name versus-select-plate-name">{name}</span>
            <span className="versus-select-source" id={joinHere ? `versus-join-${seat}` : undefined}>
              {cpuLabel || source}
            </span>
          </span>
        </button>
        {((!cpu && cursor.ready) || (cpu && cursor.ready && state.seats[humanSeatNow].ready && !cpuPickOpen)) && (
          <button
            type="button"
            id={`versus-edit-${seat}`}
            className="versus-select-edit"
            aria-label={`${seat.toUpperCase()} · ${t('game:versus.change')}`}
            onClick={() => editSeat(seat)}
          >
            <span className="versus-select-cancel-label">{t('game:versus.change')}</span>
            <span className="versus-select-cancel-icon" aria-hidden="true">✎</span>
          </button>
        )}
      </figure>
    );
  };

  return (
    <main
      className={`versus-select${modeKnown ? ' versus-select-unified' : ''}`}
      id="versus-select"
      data-exited={state.exited ? 'true' : 'false'}
      data-launch-id={state.launch?.id ?? ''}
      data-mode={state.mode ?? ''}
      data-phase={state.phase}
      data-cpu-pick={pointerOnCpuPick ? 'true' : 'false'}
      data-controller={state.launch?.p2Controller ?? ''}
      data-p1-controller={state.launch?.p1Controller ?? ''}
      data-p2-controller={state.launch?.p2Controller ?? ''}
      data-cpu-seat={cpuVisit ? state.cpuSeat : ''}
      data-human-seat={cpuVisit ? humanSeatNow : ''}
      data-pointer={mouseTarget}
      data-awaiting-player={needsPlayer ? 'true' : undefined}
      data-owner-prompt={ownerPrompt ?? ''}
      data-lineup={modeKnown ? `${lineup.p1}-${lineup.p2}` : undefined}
      data-arena-cursor={arenaStep && arenaStep.options.length > 0 ? String(arenaStep.cursor) : ''}
      data-arena-preview={arenaPreview}
      data-arena-focus={modeKnown && state.seats[arenaControlSeat].ready ? 'true' : 'false'}
    >
      <header className="versus-select-head">
        <button type="button" id="versus-exit" className="versus-select-exit" data-pad-back onClick={exit}>
          {t('game:versus.exit')}
        </button>
        <div className="versus-select-banner">
          <h1 className="versus-select-title">
            {t(modeOpen ? 'game:versus.modeTitle' : 'game:versus.title')}
          </h1>
        </div>
        <div className="versus-select-head-meta">
          <p className="versus-select-kicker">{t('game:settings.kicker')}</p>
          {modeKnown && (
            <p className="versus-arena-lineup" id="arena-lineup">
              <span>{t(`game:versus.characters.${lineup.p1}`)}</span>
              <span aria-hidden="true">·</span>
              <span>{t(`game:versus.characters.${lineup.p2}`)}</span>
            </p>
          )}
        </div>
        {cpuVisit && (
          <button
            type="button"
            id="versus-cpu-seat-toggle"
            className="versus-select-cpu-swap"
            disabled={state.launch !== null || state.exited}
            title={t('game:versus.cpuSwapAria', { seat: humanSeatNow.toUpperCase() })}
            onClick={() => chooseCpuSeat(humanSeatNow)}
          >
            {t('game:versus.cpuSwap', { seat: humanSeatNow.toUpperCase() })}
          </button>
        )}
      </header>

      <div className={`versus-select-stage${stageHasArena ? '' : ' versus-select-stage-split'}`}>
        {seatPanel('p1')}
        {stageHasArena && (
          <figure
            className="versus-arena-preview"
            id="arena-preview"
            data-preview={arenaPreview}
            data-art={previewMissing ? 'missing' : 'ready'}
          >
            {arenaPreview === 'random' ? (
              <div className="versus-arena-random-art" id="arena-random-art">
                {randomSamples.map(id => {
                  const url = arenaThumbnailUrl(id, catalog);
                  if (brokenThumbs.has(url)) return null;
                  return <img key={id} src={url} alt="" draggable={false} onError={() => markBroken(url)} />;
                })}
              </div>
            ) : arenaPreview ? (
              brokenThumbs.has(arenaThumbnailUrl(arenaPreview, catalog)) ? null : (
                <img
                  src={arenaThumbnailUrl(arenaPreview, catalog)}
                  alt=""
                  draggable={false}
                  onError={() => markBroken(arenaThumbnailUrl(arenaPreview, catalog))}
                />
              )
            ) : null}
            {previewMissing && (
              <span className="versus-arena-fallback">{t('game:versus.artUnavailable')}</span>
            )}
            <figcaption className="versus-arena-caption">
              <span className="versus-arena-caption-label">{t('game:versus.arenaLabel')}</span>
              <span className="versus-arena-caption-name" id="arena-preview-name" aria-live="polite">
                {arenaPreviewLabel}
              </span>
            </figcaption>
          </figure>
        )}
        {seatPanel('p2')}
      </div>

      <div className="versus-select-dock">
        <h2 className="versus-select-section-title versus-select-fighter-title">
          {t('game:versus.roster')}
          {modeKnown && (
            <span className="versus-select-section-seat" id="versus-roster-target">
              {' · '}
              {pointerOnCpuPick
                ? t('game:versus.opponent')
                : mouseTarget.toUpperCase()}
            </span>
          )}
        </h2>
        <div className="versus-strip-row versus-select-roster-row">
          {rosterNav.overflow && (
            <StripNavButton
              id="versus-roster-prev"
              direction={-1}
              label={t('game:versus.rosterPrev')}
              disabled={!rosterNav.canBack}
              onClick={() => pageStrip(rosterNode, -1)}
            />
          )}
          <div ref={attachRoster} className="versus-select-roster" role="group" aria-label={t('game:versus.roster')}>
            {roster.map((character, index) => {
              const marked = VERSUS_SEATS.filter(seat => state.seats[seat].joined && state.seats[seat].index === index);
              // In the CPU visit the device-free seat's cursor is the CPU pick.
              const cpuMark = cpuVisit && state.seats[state.cpuSeat].index === index;
              const seatCursor = (seat: Seat): boolean => cpuVisit && state.cpuSeat === seat
                ? state.seats[seat].index === index
                : state.seats[seat].joined && state.seats[seat].index === index;
              const cpuExcluded = cpuPickOpen && !versusCpuSeatAllows(character, state.cpuSeat, registry);
              const portraitUrl = portraits[character];
              const cardBroken = brokenThumbs.has(portraitUrl);
              return (
                <button
                  key={character}
                  type="button"
                  id={`versus-card-${character}`}
                  className="versus-select-card"
                  data-p1={seatCursor('p1') ? 'cursor' : ''}
                  data-p2={seatCursor('p2') ? 'cursor' : ''}
                  data-cpu-unavailable={cpuExcluded ? 'true' : ''}
                  aria-description={cpuPickOpen && !cpuExcluded && !versusCpuSeatCanFight(character, state.cpuSeat, registry)
                    ? t('game:versus.cpuPassive') : undefined}
                  disabled={modeOpen || cpuExcluded}
                  onPointerDown={event => { cardPointerKind.current = event.pointerType; }}
                  onPointerCancel={() => { cardPointerKind.current = ''; }}
                  onClick={() => {
                    const kind = cardPointerKind.current;
                    cardPointerKind.current = '';
                    if (kind === 'mouse' || (cpuPickOpen && touchPointer(kind))) commitMousePick(index);
                    else pointAt(index, kind);
                  }}
                >
                  <span className="versus-select-art versus-select-card-art" data-art={cardBroken ? 'missing' : 'ready'}>
                    {cardBroken ? (
                      <span className="versus-select-card-fallback" aria-hidden="true">{t('game:versus.noImage')}</span>
                    ) : (
                      <img
                        data-character={character}
                        src={portraitUrl}
                        alt=""
                        draggable={false}
                        onError={() => markBroken(portraitUrl)}
                      />
                    )}
                  </span>
                  <span className="versus-select-name">{t(`game:versus.characters.${character}`)}</span>
                  <span className="versus-select-marks">
                    {cpuMark && (
                      <span className={`versus-select-mark versus-select-mark-${state.cpuSeat}`}>
                        {t('game:versus.source.cpu')}{state.seats[state.cpuSeat].ready ? ' ✓' : ''}
                      </span>
                    )}
                    {marked.map(seat => (
                      <span key={seat} className={`versus-select-mark versus-select-mark-${seat}`}>
                        {seat.toUpperCase()}{state.seats[seat].ready ? ' ✓' : ''}
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
          {rosterNav.overflow && (
            <StripNavButton
              id="versus-roster-next"
              direction={1}
              label={t('game:versus.rosterNext')}
              disabled={!rosterNav.canForward}
              onClick={() => pageStrip(rosterNode, 1)}
            />
          )}
        </div>
        <div className="versus-select-players">
          {needsPlayer && (
            <button
              type="button"
              className="versus-play-as"
              id={`versus-join-${humanSeatNow}`}
              onPointerDown={event => { pointerKind.current = event.pointerType; }}
              onClick={() => {
                const kind = pointerKind.current;
                pointerKind.current = '';
                joinSeat(humanSeatNow, kind);
              }}
            >
              {t('game:versus.playAs', { seat: humanSeatNow.toUpperCase() })}
            </button>
          )}
          {VERSUS_SEATS.map(seat => {
            const cursor = state.seats[seat];
            const cpu = isCpuSeat(seat);
            const pick = cpu && cpuPickOpen;
            const cpuToken = tokens.current[humanSeatNow];
            const seatLabel = cpu ? t('game:versus.source.cpu') : seat.toUpperCase();
            const cancelLabel = cursor.ready ? t('game:versus.change') : t('game:versus.cancel');
            return (
              <section
                key={seat}
                className={`versus-select-seat versus-select-seat-${seat}`}
                data-status={seatStateFor(seat)}
                data-cpu={cpu ? 'true' : 'false'}
                data-role={cpuVisit ? (cpu ? 'cpu' : 'human') : ''}
                aria-label={seat.toUpperCase()}
              >
                <div className="versus-select-seat-actions">
                  <button
                    type="button"
                    id={`versus-ready-${seat}`}
                    className="versus-select-ready"
                    disabled={modeOpen || state.exited || state.launch !== null
                      || (cpu ? !pick : !cursor.joined)}
                    data-ready={cursor.ready ? 'true' : 'false'}
                    onKeyDown={event => { if (pick) onCpuPickKeyDown(event); else if (event.repeat) event.preventDefault(); }}
                    onClick={() => {
                      if (cpu) {
                        // The pick confirm rides the human's own token.
                        if (!pick || cpuToken === null) return;
                        send({ type: 'confirm', seat: state.cpuSeat, token: cpuToken });
                        return;
                      }
                      const token = tokens.current[seat];
                      if (token === null) return;
                      send({ type: 'confirm', seat, token });
                    }}
                  >
                    {cursor.ready
                      ? <span className="versus-select-ready-check">✓ </span>
                      : <span className="versus-select-ready-seat">{seatLabel} · </span>}
                    {cursor.ready ? t('game:versus.ready')
                      : cpuVisit && !cpu ? t('game:versus.confirmFighter') : t('game:versus.confirm')}
                  </button>
                  <button
                    type="button"
                    id={`versus-cancel-${seat}`}
                    className="versus-select-cancel"
                    aria-label={`${seatLabel} · ${cancelLabel}`}
                    title={cancelLabel}
                    disabled={cancelDisabled(seat, cpu, pick, cursor.ready, cursor.joined)}
                    onClick={() => {
                      if (cpu) {
                        // During the CPU pick, Cancel is the shared Back of that
                        // level. Once the CPU opponent is confirmed it reopens just
                        // that pick while the human fighter and arena stay valid.
                        if (pick) {
                          const token = tokens.current[humanSeatNow];
                          if (token !== null) send({ type: 'cancel', seat: state.cpuSeat, token });
                          return;
                        }
                        if (cursor.ready) {
                          const token = tokens.current[humanSeatNow];
                          if (token !== null) send({ type: 'cancel', seat: state.cpuSeat, token });
                        }
                        return;
                      }
                      const token = tokens.current[seat];
                      if (token === null) return;
                      // The human's own Cancel at the CPU pick level is that same
                      // Back, not the per-seat cancel of a two-human answer.
                      if (cpuVisit && cpuPickOpen && seat === humanSeatNow) {
                        const cpuToken = tokens.current[humanSeatNow];
                        if (cpuToken !== null) send({ type: 'cancel', seat: state.cpuSeat, token: cpuToken });
                        return;
                      }
                      if (!cursor.ready) {
                        adapter?.releaseSeat(seat);
                        tokens.current[seat] = null;
                      }
                      send({ type: 'cancel', seat, token });
                    }}
                  >
                    <span className="versus-select-cancel-label">{cancelLabel}</span>
                    <span className="versus-select-cancel-icon" aria-hidden="true">✎</span>
                  </button>
                </div>
              </section>
            );
          })}
        </div>
        {modeOpen && (
          <div className="versus-select-modes" id="versus-modes" role="group" aria-label={t('game:versus.modeTitle')}>
            <button
              type="button"
              id="versus-mode-two"
              className="versus-select-mode"
              aria-pressed={state.mode === 'two'}
              onClick={() => chooseMode('two')}
            >
              <span>{t('game:versus.modeTwo')}</span>
            </button>
            <button
              type="button"
              id="versus-mode-cpu"
              className="versus-select-mode"
              aria-pressed={state.mode === 'cpu'}
              onClick={() => chooseMode('cpu')}
            >
              <span>{t('game:versus.modeCpu')}</span>
            </button>
          </div>
        )}
      </div>

      {modeKnown && arenaStep && (
        <section className="versus-select-arena" id="versus-arena-section" data-arena-focus={state.seats[arenaControlSeat].ready ? 'true' : 'false'}>
          <h2 className="versus-select-section-title versus-select-arena-title">
            {t('game:versus.arenaLabel')} <span className="versus-select-section-seat">· {arenaControlSeat.toUpperCase()}</span>
          </h2>
          {arenaStep.options.length === 0 ? (
            <section className="versus-arena-unavailable" id="arena-unavailable" role="status">
              <p className="versus-arena-unavailable-title">{t('game:versus.arenaUnavailable')}</p>
              <p className="versus-arena-unavailable-help">{t('game:versus.arenaUnavailableHelp')}</p>
            </section>
          ) : (
            <div className="versus-strip-row versus-arena-choices-row">
              {arenaNav.overflow && (
                <StripNavButton
                  id="arena-choices-prev"
                  direction={-1}
                  label={t('game:versus.arenaPrev')}
                  disabled={!arenaNav.canBack}
                  onClick={() => pageStrip(choicesNode, -1)}
                />
              )}
              <div
                ref={attachChoices}
                className="versus-arena-choices"
                id="arena-choices"
                role="group"
                aria-label={t('game:versus.arenaList')}
              >
                {arenaStep.options.map((id, index) => {
                  const highlighted = arenaStep.cursor === index;
                  const pickDisabled = !state.seats[arenaControlSeat].joined || state.launch !== null || state.exited;
                  const thumbUrl = arenaThumbnailUrl(id, catalog);
                  const thumbBroken = brokenThumbs.has(thumbUrl);
                  const label = arenaName(id, catalog);
                  return (
                    <button
                      key={id}
                      type="button"
                      id={`arena-option-${id}`}
                      className="versus-arena-choice"
                      aria-pressed={highlighted}
                      data-arena-id={id}
                      data-index={index}
                      data-highlighted={highlighted ? 'true' : 'false'}
                      data-art={thumbBroken ? 'missing' : 'ready'}
                      disabled={pickDisabled}
                      title={label}
                      onPointerDown={event => { arenaPointerKind.current = event.pointerType; }}
                      onClick={() => {
                        const kind = arenaPointerKind.current;
                        arenaPointerKind.current = '';
                        pointArena(index, kind);
                      }}
                    >
                      <span className="versus-arena-choice-art">
                        {thumbBroken ? (
                          <span className="versus-arena-choice-fallback">{t('game:versus.noImage')}</span>
                        ) : (
                          <img src={thumbUrl} alt="" draggable={false} onError={() => markBroken(thumbUrl)} />
                        )}
                      </span>
                      <span className="versus-arena-choice-label">{label}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  id="arena-option-random"
                  className="versus-arena-choice versus-arena-choice-random"
                  aria-pressed={arenaStep.cursor === arenaStep.options.length}
                  data-index={arenaStep.options.length}
                  data-highlighted={arenaStep.cursor === arenaStep.options.length ? 'true' : 'false'}
                  data-random="true"
                  disabled={!state.seats[arenaControlSeat].joined || state.launch !== null || state.exited}
                  title={t('game:versus.arenaRandom')}
                  onPointerDown={event => { arenaPointerKind.current = event.pointerType; }}
                  onClick={() => {
                    const kind = arenaPointerKind.current;
                    arenaPointerKind.current = '';
                    pointArena(arenaStep.options.length, kind);
                  }}
                >
                  <span className="versus-arena-choice-art versus-arena-choice-question" aria-hidden="true">?</span>
                  <span className="versus-arena-choice-label">{t('game:versus.arenaRandom')}</span>
                </button>
              </div>
              {arenaNav.overflow && (
                <StripNavButton
                  id="arena-choices-next"
                  direction={1}
                  label={t('game:versus.arenaNext')}
                  disabled={!arenaNav.canForward}
                  onClick={() => pageStrip(choicesNode, 1)}
                />
              )}
            </div>
          )}
          <footer className="versus-arena-actions" data-start-state={state.launch ? 'pending' : startEnabled ? 'ready' : 'choosing'}>
            <p className="versus-select-instruction" id="arena-start-reason" aria-live="polite">{waitReason}</p>
            {keys && (
              <p className="versus-keys" aria-label={t('hud:controlsHint.aria')}>
                <span><kbd>{keys.light}</kbd> {t('hud:controlsHint.hit')}</span>
                <span><kbd>{keys.block}</kbd> {t('hud:controlsHint.block')}</span>
              </p>
            )}
            {hasArenas ? (
              <p className="versus-arena-venue" id="arena-start-venue">
                <span className="versus-arena-venue-kicker">{t('game:versus.arenaLabel')}</span>
                <span className="versus-arena-venue-name">{arenaPreviewLabel}</span>
              </p>
            ) : (
              <button
                type="button"
                id="arena-back"
                className="versus-arena-back"
                disabled={state.launch !== null || state.exited}
                onClick={stepBack}
              >
                {t('game:versus.arenaBack')}
              </button>
            )}
            {hasArenas ? (
              <button
                type="button"
                id="arena-start"
                className="versus-arena-start"
                disabled={!startEnabled}
                aria-describedby={waitReason ? 'arena-start-reason' : undefined}
                onPointerDown={event => { arenaPointerKind.current = event.pointerType; }}
                onClick={() => {
                  const kind = arenaPointerKind.current;
                  arenaPointerKind.current = '';
                  confirmArena(kind);
                }}
              >
                {t('game:versus.arenaStart')}
              </button>
            ) : (
              <button
                type="button"
                id="arena-exit"
                className="versus-arena-back"
                disabled={state.launch !== null || state.exited}
                onClick={exit}
              >
                {t('game:versus.exit')}
              </button>
            )}
          </footer>
        </section>
      )}

      <p
        className="versus-select-help"
        hidden={helpHidden}
      >
        {helpText}
      </p>
      {ownerPrompt && (
        <p className="versus-select-owner-prompt" id="versus-owner-prompt" role="status">
          {t('game:versus.ownerPrompt', { seat: ownerPrompt.toUpperCase() })}
        </p>
      )}
      <p
        id="versus-launch"
        className="versus-select-launch"
        role="status"
        data-count={state.launch ? '1' : '0'}
        data-arena={state.launch?.arena ?? ''}
      >
        {state.launch
          ? t('game:versus.launch', {
            p1: t(`game:versus.characters.${state.launch.lineup.p1}`),
            p2: t(`game:versus.characters.${state.launch.lineup.p2}`),
          })
          : ''}
      </p>
    </main>
  );
}
