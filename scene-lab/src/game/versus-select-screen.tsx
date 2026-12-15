import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { typingTarget } from '../fight/device-input.ts';
import type { CharacterId, Seat } from '../fight/types.ts';
import { ARENAS, type ArenaId, type ArenaRegistry } from '../fight/arenas.ts';
import { FIGHTERS, fighterControlFamily } from '../fight/fighters.ts';
import { arenaName, arenaThumbnailUrl, fighterPortraitUrl } from '../fight/presentation.ts';
import { settleMenuPulses, type PairInputAdapter, type PairMenuPulse } from '../input/pair-input.ts';
import { deviceKey } from '../input/pair-seats.ts';
import {
  VERSUS_ROSTER,
  VERSUS_SEATS,
  createVersusSelectState,
  reduceVersusSelect,
  versusCharacter,
  type VersusLaunch,
  type VersusMode,
  type VersusSelectEvent,
  type VersusSelectOptions,
  type VersusSelectState,
} from './versus-select.ts';

/** Portraits are descriptor data: every registered fighter names its own public art path (#510). */
const portraits: Record<CharacterId, string> = Object.fromEntries(
  FIGHTERS.ids.map(id => [id, fighterPortraitUrl(id)]),
);

const defaultRandom = (): number => Math.random();

export interface VersusSelectScreenProps {
  onLaunch?: (launch: VersusLaunch) => void;
  onExit?: () => void;
  /** Shared with the fight. Absent on the standalone roster fixture. */
  adapter?: PairInputAdapter;
  /** Shared arena catalog; production uses the shipped one. */
  arenas?: ArenaRegistry;
  /** Injectable source for the Random arena row; production uses Math.random. */
  random?: () => number;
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

export function VersusSelectScreen({ onLaunch, onExit, adapter, arenas, random }: VersusSelectScreenProps) {
  const { t } = useTranslation();
  const catalog = arenas ?? ARENAS;
  const randomSource = random ?? defaultRandom;
  const optionsRef = useRef<VersusSelectOptions>({ arenas: catalog, random: randomSource });
  useEffect(() => {
    optionsRef.current = { arenas: catalog, random: randomSource };
  }, [catalog, randomSource]);
  const [state, setState] = useState<VersusSelectState>(createVersusSelectState);
  const stateRef = useRef(state);
  const send = useCallback((event: VersusSelectEvent): void => {
    const next = reduceVersusSelect(stateRef.current, event, VERSUS_ROSTER, optionsRef.current);
    if (next.state === stateRef.current) return;
    stateRef.current = next.state;
    setState(next.state);
  }, []);
  const [pointerSeat, setPointerSeat] = useState<Seat>('p1');
  const [lost, setLost] = useState<Record<Seat, boolean>>({ p1: false, p2: false });
  const [brokenThumbs, setBrokenThumbs] = useState<ReadonlySet<string>>(() => new Set());
  const tokens = useRef<Record<Seat, number | null>>({ p1: null, p2: null });
  const launchSeen = useRef<number | null>(null);
  const rosterRef = useRef<HTMLDivElement | null>(null);
  const choicesRef = useRef<HTMLDivElement | null>(null);
  const takeRef = useRef<() => void>(() => {});
  const stepBackRef = useRef<() => void>(() => {});
  /** Pointer kind of the answer that is about to click a seat button; a key clears it. */
  const pointerKind = useRef('');
  /** Pointer kind for the arena list, Start and unavailable controls. */
  const arenaPointerKind = useRef('');
  /** The mode row hands the focus back to the button that answered last. */
  const returnMode = useRef<VersusMode | null>(null);
  /** A Back from the CPU pick hands the keyboard to the human's own confirm. */
  const returnPick = useRef(false);
  /** A Back from the arena step returns focus to the reopened fighter or CPU pick. */
  const returnFromArena = useRef(false);
  /** A required device lost on the arena step returns focus to its seat recovery. */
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
          if (event.seat === 'p2' && stateRef.current.mode === 'cpu') continue;
          const sourceId = deviceKey(event.device);
          const seatState = stateRef.current.seats[event.seat];
          if (seatState.joined && seatState.sourceId === sourceId) continue;
          const token = (tokens.current[event.seat] ?? 0) + 1;
          tokens.current[event.seat] = token;
          setLost(current => ({ ...current, [event.seat]: false }));
          send({ type: 'join', seat: event.seat, token, sourceId });
        } else if (event.type === 'seatLost') {
          const wasArena = stateRef.current.arena !== null;
          const token = tokens.current[event.seat];
          if (token !== null) send({ type: 'disconnect', seat: event.seat, token });
          tokens.current[event.seat] = null;
          setLost(current => ({ ...current, [event.seat]: true }));
          if (wasArena && (stateRef.current.mode !== 'cpu' || event.seat === 'p1')) {
            returnLost.current = event.seat;
          }
        }
      }
      const pulses = adapter.drainMenu();
      if (stateRef.current.mode === null) {
        modeMenu(pulses);
        return;
      }
      for (const pulse of pulses) {
        arenaPointerKind.current = '';
        const current = stateRef.current;
        if (current.arena) {
          // The arena step is P1's: other seats may only Back out one level.
          if (pulse.cancel) {
            stepBackRef.current();
            continue;
          }
          if (pulse.seat !== 'p1') continue;
          const token = tokens.current.p1;
          if (token === null || !current.seats.p1.joined) continue;
          const forward = (pulse.right || pulse.down) && !(pulse.left || pulse.up);
          const back = (pulse.left || pulse.up) && !(pulse.right || pulse.down);
          if (forward) send({ type: 'arena-move', seat: 'p1', token, delta: 1 });
          if (back) send({ type: 'arena-move', seat: 'p1', token, delta: -1 });
          if (pulse.confirm) send({ type: 'arena-confirm', seat: 'p1', token });
          continue;
        }
        // The CPU pick is the human's second answer: their own device moves the
        // device-free seat's cursor and arms the launch with its confirm.
        const cpuPickOpen = current.mode === 'cpu'
          && current.cpuPick && current.seats.p1.ready;
        if (cpuPickOpen && pulse.seat === 'p1') {
          const token = tokens.current.p1;
          if (token === null) {
            if (pulse.cancel) stepBackRef.current();
            continue;
          }
          const forward = (pulse.right || pulse.down) && !(pulse.left || pulse.up);
          const back = (pulse.left || pulse.up) && !(pulse.right || pulse.down);
          if (forward) send({ type: 'move', seat: 'p2', token, delta: 1 });
          if (back) send({ type: 'move', seat: 'p2', token, delta: -1 });
          if (pulse.cancel) stepBackRef.current();
          if (pulse.confirm) send({ type: 'confirm', seat: 'p2', token });
          continue;
        }
        if (pulse.seat === 'p2' && current.mode === 'cpu') continue;
        const token = tokens.current[pulse.seat];
        const seatState = current.seats[pulse.seat];
        if (token === null || !seatState.joined) {
          // A device without a live seat still owes one Back: the level closes.
          if (pulse.cancel) stepBackRef.current();
          continue;
        }
        const forward = (pulse.right || pulse.down) && !(pulse.left || pulse.up);
        const back = (pulse.left || pulse.up) && !(pulse.right || pulse.down);
        if (forward) send({ type: 'move', seat: pulse.seat, token, delta: 1 });
        if (back) send({ type: 'move', seat: pulse.seat, token, delta: -1 });
        // One Back closes one level whatever the seat answered (#348): East/B
        // re-opens the mode row joined, ready or empty, and the stale confirm
        // that shares the pulse dies on the reset token.
        if (pulse.cancel) stepBackRef.current();
        if (pulse.confirm) send({ type: 'confirm', seat: pulse.seat, token });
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
      send({ type: 'join', seat: status.seat, token, sourceId });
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
    // The CPU visit keeps every device off seat p2; leaving the screen hands the
    // seat back (the fight host sets its own mark from the launch).
    adapter.setCpuSeat(state.mode === 'cpu' ? 'p2' : null);
  }, [adapter, state.mode]);

  const join = (seat: Seat, sourceId: string): void => {
    const token = (tokens.current[seat] ?? 0) + 1;
    tokens.current[seat] = token;
    setPointerSeat(seat);
    setLost(current => ({ ...current, [seat]: false }));
    send({ type: 'join', seat, token, sourceId });
  };

  const joinSeat = (seat: Seat, kind: string): void => {
    setPointerSeat(seat);
    if (stateRef.current.seats[seat].joined) return;
    if (stateRef.current.mode === null) return;
    if (seat === 'p2' && stateRef.current.mode === 'cpu') return;
    // A finger answers the CPU seat with the screen's own controls; every other
    // answer keeps that seat's keyboard group (#455).
    const touch = stateRef.current.mode === 'cpu' && touchPointer(kind);
    if (adapter) {
      if (touch) adapter.claimTouch(seat);
      else adapter.claimKeyboard(seat);
      takeRef.current();
      return;
    }
    join(seat, touch ? 'touch' : seat === 'p1' ? 'keys-p1' : 'keys-p2');
  };

  const chooseMode = (mode: VersusMode): void => {
    if (stateRef.current.mode === mode) return;
    send({ type: 'mode', mode });
  };

  // A fresh mode hands the keyboard to the seat the human answers.
  useEffect(() => {
    if (state.mode === null || state.launch || state.arena) return;
    if (state.seats.p1.joined) return;
    document.getElementById('versus-seat-p1')?.focus({ preventScroll: true });
  }, [state.mode, state.launch, state.arena, state.seats.p1.joined]);

  // The CPU visit's second answer belongs to the device-free seat: opening the
  // CPU pick hands the keyboard to its confirm button.
  useEffect(() => {
    if (state.mode !== 'cpu' || !state.cpuPick || state.launch || state.arena) return;
    document.getElementById('versus-ready-p2')?.focus({ preventScroll: true });
  }, [state.mode, state.cpuPick, state.launch, state.arena]);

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
    if (state.cpuPick || state.arena || !returnPick.current) return;
    returnPick.current = false;
    document.getElementById('versus-ready-p1')?.focus({ preventScroll: true });
  }, [state.cpuPick, state.arena]);

  // Entering the arena step highlights and reveals the selected row; every
  // keyboard/pad or pointer highlight keeps the list's own scroll area current.
  useEffect(() => {
    const arena = state.arena;
    if (!arena) return;
    if (arena.options.length === 0) {
      document.getElementById('arena-back')?.focus({ preventScroll: true });
      return;
    }
    const id = arena.cursor < arena.options.length
      ? `arena-option-${arena.options[arena.cursor]}`
      : 'arena-option-random';
    const node = document.getElementById(id);
    if (!node) return;
    node.focus({ preventScroll: true });
    const list = choicesRef.current;
    if (!list) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = node.getBoundingClientRect();
    const pad = 4;
    if (itemRect.top < listRect.top + pad) list.scrollTop -= listRect.top + pad - itemRect.top;
    else if (itemRect.bottom > listRect.bottom - pad) list.scrollTop += itemRect.bottom - listRect.bottom + pad;
  }, [state.arena]);

  // Back from the arena step restores focus to the reopened fighter pick or
  // the CPU opponent pick; a lost required device restores focus to its seat.
  useEffect(() => {
    if (state.arena) return;
    if (returnFromArena.current) {
      returnFromArena.current = false;
      const target = state.mode === 'cpu' ? 'versus-ready-p2' : `versus-ready-${state.lastConfirmed ?? 'p2'}`;
      document.getElementById(target)?.focus({ preventScroll: true });
      return;
    }
    if (returnLost.current) {
      const seat = returnLost.current;
      returnLost.current = null;
      document.getElementById(`versus-seat-${seat}`)?.focus({ preventScroll: true });
    }
  }, [state.arena, state.mode, state.lastConfirmed]);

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
    for (const seat of answered) reveal(indexes[seat]);
  }, [state.seats.p1.index, state.seats.p2.index]);

  const exit = useCallback((): void => {
    send({ type: 'exit' });
    onExit?.();
  }, [onExit, send]);

  /** One Back closes one level: the arena step reopens the last confirmed pick
   * keeping devices and fighter choices, the CPU pick returns to the human's
   * joined fighter with its ready lock dropped, the seats answer re-opens the
   * mode row — joined, ready or empty — and the mode row itself exits like the
   * «Меню» button. An armed launch is not ours to cancel. */
  const stepBack = useCallback((): void => {
    const current = stateRef.current;
    if (current.launch) return;
    if (current.arena) {
      returnFromArena.current = true;
      send({ type: 'arena-back' });
      return;
    }
    if (current.mode === null) {
      exit();
      return;
    }
    // The CPU opponent is a level of its own: Cancel, Escape and East/B all
    // keep the joined device and the chosen fighter, drop the ready lock and
    // close the pick.
    if (current.cpuPick && current.seats.p1.ready) {
      const token = tokens.current.p1;
      if (token !== null) {
        returnPick.current = true;
        send({ type: 'cancel', seat: 'p1', token });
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
  }, [adapter, exit, send]);

  useEffect(() => {
    stepBackRef.current = stepBack;
  });

  useEffect(() => {
    // Escape is the keyboard form of Back and follows the screen levels: the
    // arena step returns to fighter selection, the CPU pick closes into the
    // joined fighter, the seats answer closes into the mode row whatever is
    // joined or ready, and the mode row exits like the «Меню» button. A held
    // key acts once and so closes one level, and Escape never confirms a seat
    // or starts the match.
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
    const token = tokens.current[seat];
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (token === null) return;
      send({ type: 'move', seat, token, delta: event.key === 'ArrowLeft' ? -1 : 1 });
    }
  };

  /** Arrows over the CPU pick's confirm move the device-free seat's cursor. */
  const onCpuPickKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    pointerKind.current = '';
    if (event.repeat) {
      event.preventDefault();
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const token = tokens.current.p1;
    if (token === null) return;
    send({ type: 'move', seat: 'p2', token, delta: event.key === 'ArrowLeft' ? -1 : 1 });
  };

  const pointAt = (index: number): void => {
    // The CPU pick's pointer answers the device-free seat through the human's token.
    const current = stateRef.current;
    const cpuPickOpen = current.mode === 'cpu' && current.cpuPick && current.seats.p1.ready;
    const seat: Seat = cpuPickOpen ? 'p2' : pointerSeat;
    const token = cpuPickOpen ? tokens.current.p1 : tokens.current[seat];
    if (token === null) return;
    send({ type: 'point', seat, token, index });
  };

  /** Pointer/touch on the arena step is P1's; P2's touch-seat cannot take it over. */
  const arenaPointerAllowed = (kind: string): boolean => {
    if (!touchPointer(kind)) return true;
    return adapter?.touchSeat() !== 'p2';
  };

  const pointArena = (index: number, kind: string): void => {
    if (!arenaPointerAllowed(kind)) return;
    const current = stateRef.current;
    if (!current.arena) return;
    const token = tokens.current.p1;
    if (token === null) return;
    send({ type: 'arena-point', seat: 'p1', token, index });
  };

  const confirmArena = (kind: string): void => {
    if (!arenaPointerAllowed(kind)) return;
    const current = stateRef.current;
    if (!current.arena) return;
    const token = tokens.current.p1;
    if (token === null) return;
    send({ type: 'arena-confirm', seat: 'p1', token });
  };

  // The mode row is the unanswered door: once a mode answers, the seats open.
  const arenaStep = state.arena;
  const arenaActive = arenaStep !== null;
  const modeOpen = state.mode === null && !arenaActive;
  const cpuSeat = (seat: Seat): boolean => seat === 'p2' && state.mode === 'cpu';
  const cpuVisit = state.mode === 'cpu';
  const cpuPickOpen = !arenaActive && cpuVisit && state.cpuPick && state.seats.p1.ready;
  const seatStatus = (seat: Seat): string => {
    const cursor = state.seats[seat];
    // The CPU slot names itself in the source line: «CPU · Участковый» must survive any width.
    if (cpuSeat(seat)) {
      if (cursor.ready) return t('game:versus.ready');
      return cpuPickOpen ? t('game:versus.choosing') : '';
    }
    if (lost[seat] && !cursor.joined) return t('game:versus.lost');
    if (!cursor.joined) return t('game:versus.join');
    if (cursor.ready) return t('game:versus.ready');
    return t('game:versus.choosing');
  };

  const lineup = {
    p1: versusCharacter(state, 'p1'),
    p2: versusCharacter(state, 'p2'),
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

  return (
    <main
      className={`versus-select${arenaActive ? ' versus-select-arena-phase' : ''}`}
      id="versus-select"
      data-exited={state.exited ? 'true' : 'false'}
      data-launch-id={state.launch?.id ?? ''}
      data-mode={state.mode ?? ''}
      data-phase={state.phase}
      data-cpu-pick={!arenaActive && cpuVisit && state.cpuPick ? 'true' : 'false'}
      data-controller={state.launch?.p2Controller ?? ''}
      data-pointer={cpuPickOpen ? 'p2' : pointerSeat}
      data-lineup={arenaActive ? `${lineup.p1}-${lineup.p2}` : undefined}
      data-arena-cursor={arenaStep && arenaStep.options.length > 0 ? String(arenaStep.cursor) : ''}
      data-arena-preview={arenaPreview}
    >
      <header className="versus-select-head">
        {(!arenaActive || (arenaStep!.options.length > 0)) && (
          <button type="button" id="versus-exit" className="versus-select-exit" data-pad-back onClick={exit}>
            {t('game:versus.exit')}
          </button>
        )}
        <div className="versus-select-banner">
          <p className="versus-select-kicker">{t('game:settings.kicker')}</p>
          <h1 className="versus-select-title">{t(arenaActive ? 'game:versus.arenaTitle' : 'game:versus.title')}</h1>
        </div>
        {arenaActive && (
          <p className="versus-arena-lineup" id="arena-lineup">
            <span>{t(`game:versus.characters.${lineup.p1}`)}</span>
            <span aria-hidden="true">·</span>
            <span>{t(`game:versus.characters.${lineup.p2}`)}</span>
          </p>
        )}
      </header>
      {arenaActive ? (
        <>
          {arenaStep!.options.length === 0 ? (
            <section className="versus-arena-unavailable" id="arena-unavailable" role="status">
              <p className="versus-arena-unavailable-title">{t('game:versus.arenaUnavailable')}</p>
              <p className="versus-arena-unavailable-help">{t('game:versus.arenaUnavailableHelp')}</p>
            </section>
          ) : (
            <div className="versus-arena-layout">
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
                <figcaption className="versus-arena-caption" id="arena-preview-name" aria-live="polite">
                  {arenaPreviewLabel}
                </figcaption>
              </figure>
              <div
                ref={choicesRef}
                className="versus-arena-choices"
                id="arena-choices"
                role="group"
                aria-label={t('game:versus.arenaList')}
              >
                {arenaStep!.options.map((id, index) => {
                  const highlighted = arenaStep!.cursor === index;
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
                      disabled={state.launch !== null || state.exited}
                      onPointerDown={event => { arenaPointerKind.current = event.pointerType; }}
                      onClick={() => {
                        const kind = arenaPointerKind.current;
                        arenaPointerKind.current = '';
                        pointArena(index, kind);
                      }}
                    >
                      {arenaName(id, catalog)}
                    </button>
                  );
                })}
                <button
                  type="button"
                  id="arena-option-random"
                  className="versus-arena-choice versus-arena-choice-random"
                  aria-pressed={arenaStep!.cursor === arenaStep!.options.length}
                  data-index={arenaStep!.options.length}
                  data-highlighted={arenaStep!.cursor === arenaStep!.options.length ? 'true' : 'false'}
                  data-random="true"
                  disabled={state.launch !== null || state.exited}
                  onPointerDown={event => { arenaPointerKind.current = event.pointerType; }}
                  onClick={() => {
                    const kind = arenaPointerKind.current;
                    arenaPointerKind.current = '';
                    pointArena(arenaStep!.options.length, kind);
                  }}
                >
                  {t('game:versus.arenaRandom')}
                </button>
              </div>
            </div>
          )}
          <footer className="versus-arena-actions">
            <button
              type="button"
              id="arena-back"
              className="versus-arena-back"
              data-pad-back
              disabled={state.launch !== null || state.exited}
              onClick={stepBack}
            >
              {t('game:versus.arenaBack')}
            </button>
            {arenaStep!.options.length === 0 ? (
              <button
                type="button"
                id="arena-exit"
                className="versus-arena-back"
                disabled={state.launch !== null || state.exited}
                onClick={exit}
              >
                {t('game:versus.exit')}
              </button>
            ) : (
              <button
                type="button"
                id="arena-start"
                className="versus-arena-start"
                disabled={state.launch !== null || state.exited}
                onPointerDown={event => { arenaPointerKind.current = event.pointerType; }}
                onClick={() => {
                  const kind = arenaPointerKind.current;
                  arenaPointerKind.current = '';
                  confirmArena(kind);
                }}
              >
                {t('game:versus.arenaStart')}
              </button>
            )}
          </footer>
        </>
      ) : (
        <>
          <div className="versus-select-stage">
            {VERSUS_SEATS.map(seat => {
              const character = versusCharacter(state, seat);
              return (
                <figure key={seat} className={`versus-select-portrait versus-select-portrait-${seat}`} data-character={character}>
                  <div className="versus-select-art">
                    <img data-character={character} data-family={fighterControlFamily(character)} src={portraits[character]} alt="" />
                  </div>
                  <figcaption className={`versus-select-plate versus-select-plate-${seat}`}>
                    <span className={`versus-select-mark versus-select-mark-${seat}`}>{seat.toUpperCase()}</span>
                    <span className="versus-select-plate-name">{t(`game:versus.characters.${character}`)}</span>
                  </figcaption>
                </figure>
              );
            })}
            <p className="versus-select-vs" aria-hidden="true"><span>VS</span></p>
          </div>
          <div className="versus-select-dock">
            {VERSUS_SEATS.map(seat => {
              const cursor = state.seats[seat];
              const cpu = cpuSeat(seat);
              const pick = cpu && cpuPickOpen;
              const cpuToken = tokens.current.p1;
              const name = t(`game:versus.characters.${versusCharacter(state, seat)}`);
              return (
                <section key={seat} className={`versus-select-seat versus-select-seat-${seat}`} data-status={cpu ? (cursor.ready ? 'ready' : pick ? 'choosing' : 'cpu') : lost[seat] && !cursor.joined ? 'lost' : cursor.ready ? 'ready' : cursor.joined ? 'choosing' : 'waiting'} data-cpu={cpu ? 'true' : 'false'} aria-label={seat.toUpperCase()}>
                  <button
                    type="button"
                    id={`versus-seat-${seat}`}
                    className="versus-select-seat-button"
                    aria-pressed={!cpu && pointerSeat === seat}
                    disabled={modeOpen || cpu}
                    data-joined={cursor.joined ? 'true' : 'false'}
                    data-ready={cursor.ready ? 'true' : 'false'}
                    data-character={cursor.joined ? versusCharacter(state, seat) : ''}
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
                      <span className="versus-select-seat-name">{name}</span>
                      <span className="versus-select-source">{cpu ? t('game:versus.cpuSeat', { name }) : t(sourceKey(cursor.sourceId))}</span>
                    </span>
                    <span className="versus-select-status">{seatStatus(seat)}</span>
                  </button>
                  <div className="versus-select-seat-actions">
                    <button
                      type="button"
                      id={`versus-ready-${seat}`}
                      className="versus-select-ready"
                      disabled={modeOpen || state.exited || state.launch !== null
                        || (cpu ? !pick || cursor.ready : !cursor.joined || cursor.ready)}
                      data-ready={cursor.ready ? 'true' : 'false'}
                      onKeyDown={event => { if (pick) onCpuPickKeyDown(event); else if (event.repeat) event.preventDefault(); }}
                      onClick={() => {
                        if (cpu) {
                          // The pick confirm rides the human's own token.
                          if (!pick || cpuToken === null) return;
                          send({ type: 'confirm', seat: 'p2', token: cpuToken });
                          return;
                        }
                        const token = tokens.current[seat];
                        if (token === null) return;
                        send({ type: 'confirm', seat, token });
                      }}
                    >
                      {cursor.ready ? `✓ ${t('game:versus.ready')}` : t('game:versus.confirm')}
                    </button>
                    <button
                      type="button"
                      id={`versus-cancel-${seat}`}
                      className="versus-select-cancel"
                      disabled={modeOpen || state.exited || state.launch !== null || (cpu ? !pick : !cursor.joined)}
                      onClick={() => {
                        if (cpu) {
                          // The shared Back of the CPU pick level keeps the human's
                          // joined device and fighter, dropping only the readiness.
                          if (!pick) return;
                          stepBack();
                          return;
                        }
                        // The human's own Cancel at the CPU pick level is that same
                        // Back, not the per-seat cancel of a two-human answer.
                        if (cpuVisit && state.cpuPick) {
                          stepBack();
                          return;
                        }
                        const token = tokens.current[seat];
                        if (token === null) return;
                        if (!cursor.ready) {
                          adapter?.releaseSeat(seat);
                          tokens.current[seat] = null;
                        }
                        send({ type: 'cancel', seat, token });
                      }}
                    >
                      {t('game:versus.cancel')}
                    </button>
                  </div>
                </section>
              );
            })}
            <div ref={rosterRef} className="versus-select-roster" role="list" aria-label={t('game:versus.roster')}>
              {VERSUS_ROSTER.map((character, index) => {
                const marked = VERSUS_SEATS.filter(seat => state.seats[seat].joined && state.seats[seat].index === index);
                // In the CPU visit the device-free seat's cursor is the CPU pick.
                const cpuMark = cpuVisit && state.seats.p2.index === index;
                const p2Cursor = cpuMark || (state.seats.p2.joined && state.seats.p2.index === index);
                return (
                  <button
                    key={character}
                    type="button"
                    role="listitem"
                    id={`versus-card-${character}`}
                    className="versus-select-card"
                    data-p1={state.seats.p1.joined && state.seats.p1.index === index ? 'cursor' : ''}
                    data-p2={p2Cursor ? 'cursor' : ''}
                    aria-label={t('game:versus.characters.' + character)}
                    disabled={modeOpen}
                    onClick={() => pointAt(index)}
                  >
                    <div className="versus-select-art versus-select-card-art">
                      <img data-character={character} src={portraits[character]} alt="" />
                    </div>
                    <span className="versus-select-name">{t(`game:versus.characters.${character}`)}</span>
                    <span className="versus-select-marks">
                      {cpuMark && <span className="versus-select-mark versus-select-mark-p2">CPU</span>}
                      {marked.map(seat => (
                        <span key={seat} className={`versus-select-mark versus-select-mark-${seat}`}>
                          {seat.toUpperCase()}
                        </span>
                      ))}
                    </span>
                  </button>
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
                  {t('game:versus.modeTwo')}
                </button>
                <button
                  type="button"
                  id="versus-mode-cpu"
                  className="versus-select-mode"
                  aria-pressed={state.mode === 'cpu'}
                  onClick={() => chooseMode('cpu')}
                >
                  {t('game:versus.modeCpu')}
                </button>
              </div>
            )}
          </div>
          <p
            className="versus-select-help"
            hidden={state.launch !== null || state.mode === null
              || !(cpuVisit || VERSUS_SEATS.some(seat => !state.seats[seat].joined))}
          >
            {cpuVisit ? t(cpuPickOpen ? 'game:versus.cpuPickHelp' : 'game:versus.cpuHelp') : t('game:versus.help')}
          </p>
        </>
      )}
      {arenaActive && (
        <p className="versus-select-help" hidden>{t('game:versus.arenaHelp')}</p>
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
