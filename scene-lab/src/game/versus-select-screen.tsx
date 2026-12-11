import { useCallback, useEffect, useReducer, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { typingTarget } from '../fight/device-input.ts';
import type { CharacterId, Seat } from '../fight/types.ts';
import { FIGHTERS, fighterControlFamily } from '../fight/fighters.ts';
import { fighterPortraitUrl } from '../fight/presentation.ts';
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
  type VersusSelectState,
} from './versus-select.ts';

/** Portraits are descriptor data: every registered fighter names its own public art path (#510). */
const portraits: Record<CharacterId, string> = Object.fromEntries(
  FIGHTERS.ids.map(id => [id, fighterPortraitUrl(id)]),
);

export interface VersusSelectScreenProps {
  onLaunch?: (launch: VersusLaunch) => void;
  onExit?: () => void;
  /** Shared with the fight. Absent on the standalone roster fixture. */
  adapter?: PairInputAdapter;
}

function step(state: VersusSelectState, event: VersusSelectEvent): VersusSelectState {
  return reduceVersusSelect(state, event).state;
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

export function VersusSelectScreen({ onLaunch, onExit, adapter }: VersusSelectScreenProps) {
  const { t } = useTranslation();
  const [state, dispatch] = useReducer(step, undefined, createVersusSelectState);
  const [pointerSeat, setPointerSeat] = useState<Seat>('p1');
  const [lost, setLost] = useState<Record<Seat, boolean>>({ p1: false, p2: false });
  const tokens = useRef<Record<Seat, number | null>>({ p1: null, p2: null });
  const launchSeen = useRef<number | null>(null);
  const rosterRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef(state);
  const takeRef = useRef<() => void>(() => {});
  const stepBackRef = useRef<() => void>(() => {});
  /** Pointer kind of the answer that is about to click a seat button; a key clears it. */
  const pointerKind = useRef('');
  /** The mode row hands the focus back to the button that answered last. */
  const returnMode = useRef<VersusMode | null>(null);
  /** A Back from the CPU pick hands the keyboard to the human's own confirm. */
  const returnPick = useRef(false);
  useEffect(() => {
    stateRef.current = state;
  });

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
        dispatch({ type: 'disconnect', seat, token });
        tokens.current[seat] = null;
        setLost(current => ({ ...current, [seat]: true }));
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [adapter]);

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
          dispatch({ type: 'join', seat: event.seat, token, sourceId });
        } else if (event.type === 'seatLost') {
          const token = tokens.current[event.seat];
          if (token !== null) dispatch({ type: 'disconnect', seat: event.seat, token });
          tokens.current[event.seat] = null;
          setLost(current => ({ ...current, [event.seat]: true }));
        }
      }
      const pulses = adapter.drainMenu();
      if (stateRef.current.mode === null) {
        modeMenu(pulses);
        return;
      }
      // The CPU pick is the human's second answer: their own device moves the
      // device-free seat's cursor and arms the launch with its confirm.
      const cpuPickOpen = stateRef.current.mode === 'cpu'
        && stateRef.current.cpuPick && stateRef.current.seats.p1.ready;
      for (const pulse of pulses) {
        if (cpuPickOpen && pulse.seat === 'p1') {
          const token = tokens.current.p1;
          if (token === null) {
            if (pulse.cancel) stepBackRef.current();
            continue;
          }
          const forward = (pulse.right || pulse.down) && !(pulse.left || pulse.up);
          const back = (pulse.left || pulse.up) && !(pulse.right || pulse.down);
          if (forward) dispatch({ type: 'move', seat: 'p2', token, delta: 1 });
          if (back) dispatch({ type: 'move', seat: 'p2', token, delta: -1 });
          if (pulse.cancel) stepBackRef.current();
          if (pulse.confirm) dispatch({ type: 'confirm', seat: 'p2', token });
          continue;
        }
        if (pulse.seat === 'p2' && stateRef.current.mode === 'cpu') continue;
        const token = tokens.current[pulse.seat];
        const seatState = stateRef.current.seats[pulse.seat];
        if (token === null || !seatState.joined) {
          // A device without a live seat still owes one Back: the level closes.
          if (pulse.cancel) stepBackRef.current();
          continue;
        }
        const forward = (pulse.right || pulse.down) && !(pulse.left || pulse.up);
        const back = (pulse.left || pulse.up) && !(pulse.right || pulse.down);
        if (forward) dispatch({ type: 'move', seat: pulse.seat, token, delta: 1 });
        if (back) dispatch({ type: 'move', seat: pulse.seat, token, delta: -1 });
        // One Back closes one level whatever the seat answered (#348): East/B
        // re-opens the mode row joined, ready or empty, and the stale confirm
        // that shares the pulse dies on the reset token.
        if (pulse.cancel) stepBackRef.current();
        if (pulse.confirm) dispatch({ type: 'confirm', seat: pulse.seat, token });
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
      dispatch({ type: 'join', seat: status.seat, token, sourceId });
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
  }, [adapter]);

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
    dispatch({ type: 'join', seat, token, sourceId });
  };

  const joinSeat = (seat: Seat, kind: string): void => {
    setPointerSeat(seat);
    if (state.seats[seat].joined) return;
    if (state.mode === null) return;
    if (seat === 'p2' && state.mode === 'cpu') return;
    // A finger answers the CPU seat with the screen's own controls; every other
    // answer keeps that seat's keyboard group (#455).
    const touch = state.mode === 'cpu' && touchPointer(kind);
    if (adapter) {
      if (touch) adapter.claimTouch(seat);
      else adapter.claimKeyboard(seat);
      takeRef.current();
      return;
    }
    join(seat, touch ? 'touch' : seat === 'p1' ? 'keys-p1' : 'keys-p2');
  };

  const chooseMode = (mode: VersusMode): void => {
    if (state.mode === mode) return;
    dispatch({ type: 'mode', mode });
  };

  // A fresh mode hands the keyboard to the seat the human answers.
  useEffect(() => {
    if (state.mode === null || state.launch) return;
    if (state.seats.p1.joined) return;
    document.getElementById('versus-seat-p1')?.focus({ preventScroll: true });
  }, [state.mode, state.launch, state.seats.p1.joined]);

  // The CPU visit's second answer belongs to the device-free seat: opening the
  // CPU pick hands the keyboard to its confirm button.
  useEffect(() => {
    if (state.mode !== 'cpu' || !state.cpuPick || state.launch) return;
    document.getElementById('versus-ready-p2')?.focus({ preventScroll: true });
  }, [state.mode, state.cpuPick, state.launch]);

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
    if (state.cpuPick || !returnPick.current) return;
    returnPick.current = false;
    document.getElementById('versus-ready-p1')?.focus({ preventScroll: true });
  }, [state.cpuPick]);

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
    dispatch({ type: 'exit' });
    onExit?.();
  }, [onExit]);

  /** One Back closes one level: the CPU pick returns to the human's joined
   * fighter with its ready lock dropped, the seats answer re-opens the mode
   * row — joined, ready or empty — and the mode row itself exits like the
   * «Меню» button. An armed launch is not ours to cancel. */
  const stepBack = useCallback((): void => {
    const current = stateRef.current;
    if (current.launch) return;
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
        dispatch({ type: 'cancel', seat: 'p1', token });
        return;
      }
    }
    returnMode.current = current.mode;
    for (const seat of VERSUS_SEATS) {
      if (!current.seats[seat].joined) continue;
      const token = tokens.current[seat];
      if (token !== null) dispatch({ type: 'disconnect', seat, token });
      adapter?.releaseSeat(seat);
      tokens.current[seat] = null;
    }
    dispatch({ type: 'reset' });
    setLost({ p1: false, p2: false });
  }, [adapter, exit]);

  useEffect(() => {
    stepBackRef.current = stepBack;
  });

  useEffect(() => {
    // Escape is the keyboard form of Back and follows the screen levels: the
    // CPU pick closes into the joined fighter, the seats answer closes into the
    // mode row whatever is joined or ready, and the mode row exits like the
    // «Меню» button. A held key acts once and so closes one level, and Escape
    // never confirms a seat or starts the match.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || typingTarget(event.target)) return;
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
      dispatch({ type: 'move', seat, token, delta: event.key === 'ArrowLeft' ? -1 : 1 });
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
    dispatch({ type: 'move', seat: 'p2', token, delta: event.key === 'ArrowLeft' ? -1 : 1 });
  };

  const pointAt = (index: number): void => {
    // The CPU pick's pointer answers the device-free seat through the human's token.
    const seat: Seat = cpuPickOpen ? 'p2' : pointerSeat;
    const token = cpuPickOpen ? tokens.current.p1 : tokens.current[seat];
    if (token === null) return;
    dispatch({ type: 'point', seat, token, index });
  };

  // The mode row is the unanswered door: once a mode answers, the seats open.
  const modeOpen = state.mode === null;
  const cpuSeat = (seat: Seat): boolean => seat === 'p2' && state.mode === 'cpu';
  const cpuVisit = state.mode === 'cpu';
  const cpuPickOpen = cpuVisit && state.cpuPick && state.seats.p1.ready;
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

  return (
    <main
      className="versus-select"
      id="versus-select"
      data-exited={state.exited ? 'true' : 'false'}
      data-launch-id={state.launch?.id ?? ''}
      data-mode={state.mode ?? ''}
      data-cpu-pick={cpuVisit && state.cpuPick ? 'true' : 'false'}
      data-controller={state.launch?.p2Controller ?? ''}
      data-pointer={cpuPickOpen ? 'p2' : pointerSeat}
    >
      <header className="versus-select-head">
        <button type="button" id="versus-exit" className="versus-select-exit" data-pad-back onClick={exit}>
          {t('game:versus.exit')}
        </button>
        <div className="versus-select-banner">
          <p className="versus-select-kicker">{t('game:settings.kicker')}</p>
          <h1 className="versus-select-title">{t('game:versus.title')}</h1>
        </div>
      </header>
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
                      dispatch({ type: 'confirm', seat: 'p2', token: cpuToken });
                      return;
                    }
                    const token = tokens.current[seat];
                    if (token === null) return;
                    dispatch({ type: 'confirm', seat, token });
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
                    dispatch({ type: 'cancel', seat, token });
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
      <p id="versus-launch" className="versus-select-launch" role="status" data-count={state.launch ? '1' : '0'}>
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
