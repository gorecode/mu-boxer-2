import { useEffect, useReducer, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { CharacterId, Seat } from '../fight/types.ts';
import { changeLocale, type Locale } from '../i18n/index.ts';
import type { PairInputAdapter } from '../input/pair-input.ts';
import { deviceKey } from '../input/pair-seats.ts';
import { devPortraits } from './dev-tools.ts';
import {
  VERSUS_ROSTER,
  VERSUS_SEATS,
  createVersusSelectState,
  reduceVersusSelect,
  versusCharacter,
  type VersusLaunch,
  type VersusSelectEvent,
  type VersusSelectState,
} from './versus-select.ts';

const publicAsset = (path: string): string => `${import.meta.env?.BASE_URL ?? './'}${path}`;

const portrait: Record<CharacterId, string> = {
  boxer: publicAsset(devPortraits.boxer),
  worker: publicAsset(devPortraits.worker),
};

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
  if (sourceId?.startsWith('pad:')) return 'game:versus.source.pad';
  return 'game:versus.source.waiting';
}

export function VersusSelectScreen({ onLaunch, onExit, adapter }: VersusSelectScreenProps) {
  const { t, i18n } = useTranslation();
  const [state, dispatch] = useReducer(step, undefined, createVersusSelectState);
  const [pointerSeat, setPointerSeat] = useState<Seat>('p1');
  const tokens = useRef<Record<Seat, number | null>>({ p1: null, p2: null });
  const launchSeen = useRef<number | null>(null);
  const stateRef = useRef(state);
  const takeRef = useRef<() => void>(() => {});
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
          const sourceId = deviceKey(event.device);
          const seatState = stateRef.current.seats[event.seat];
          if (seatState.joined && seatState.sourceId === sourceId) continue;
          const token = (tokens.current[event.seat] ?? 0) + 1;
          tokens.current[event.seat] = token;
          dispatch({ type: 'join', seat: event.seat, token, sourceId });
        } else if (event.type === 'seatLost') {
          const token = tokens.current[event.seat];
          if (token !== null) dispatch({ type: 'disconnect', seat: event.seat, token });
          tokens.current[event.seat] = null;
        }
      }
      for (const pulse of adapter.drainMenu()) {
        const token = tokens.current[pulse.seat];
        const seatState = stateRef.current.seats[pulse.seat];
        if (token === null || !seatState.joined) continue;
        const forward = (pulse.right || pulse.down) && !(pulse.left || pulse.up);
        const back = (pulse.left || pulse.up) && !(pulse.right || pulse.down);
        if (forward) dispatch({ type: 'move', seat: pulse.seat, token, delta: 1 });
        if (back) dispatch({ type: 'move', seat: pulse.seat, token, delta: -1 });
        if (pulse.cancel) {
          dispatch({ type: 'cancel', seat: pulse.seat, token });
          if (!seatState.ready) {
            adapter.releaseSeat(pulse.seat);
            tokens.current[pulse.seat] = null;
          }
        }
        if (pulse.confirm) dispatch({ type: 'confirm', seat: pulse.seat, token });
      }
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

  const join = (seat: Seat): void => {
    const token = (tokens.current[seat] ?? 0) + 1;
    tokens.current[seat] = token;
    setPointerSeat(seat);
    dispatch({ type: 'join', seat, token, sourceId: seat === 'p1' ? 'keys-p1' : 'keys-p2' });
  };

  const joinSeat = (seat: Seat): void => {
    setPointerSeat(seat);
    if (state.seats[seat].joined) return;
    if (adapter) {
      adapter.claimKeyboard(seat);
      takeRef.current();
      return;
    }
    join(seat);
  };

  const exit = (): void => {
    dispatch({ type: 'exit' });
    onExit?.();
  };

  const onSeatKeyDown = (seat: Seat, event: ReactKeyboardEvent<HTMLButtonElement>): void => {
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

  const pointAt = (index: number): void => {
    const token = tokens.current[pointerSeat];
    if (token === null) return;
    dispatch({ type: 'point', seat: pointerSeat, token, index });
  };

  const locale = (i18n.language === 'en' ? 'en' : 'ru') as Locale;

  return (
    <main className="versus-select" id="versus-select" data-exited={state.exited ? 'true' : 'false'} data-launch-id={state.launch?.id ?? ''} data-pointer={pointerSeat}>
      <header className="versus-select-head">
        <div className="versus-select-titles">
          <p className="versus-select-kicker">{t('game:settings.kicker')}</p>
          <h1 className="versus-select-title">{t('game:versus.title')}</h1>
        </div>
        <div className="versus-select-tools">
          <div className="versus-select-langs" role="group" aria-label={t('common:lang.label')}>
            {(['ru', 'en'] as const).map(code => (
              <button
                key={code}
                type="button"
                id={`versus-lang-${code}`}
                className="versus-select-lang"
                aria-pressed={locale === code}
                onClick={() => { void changeLocale(code); }}
              >
                {code.toUpperCase()}
              </button>
            ))}
          </div>
          <button type="button" id="versus-exit" className="versus-select-exit" data-pad-back onClick={exit}>
            {t('game:versus.exit')}
          </button>
        </div>
      </header>
      <p className="versus-select-help">{t('game:versus.help')}</p>
      <div className="versus-select-body">
        <div className="versus-select-roster" role="list" aria-label={t('game:versus.roster')}>
          {VERSUS_ROSTER.map((character, index) => {
            const marked = VERSUS_SEATS.filter(seat => state.seats[seat].joined && state.seats[seat].index === index);
            return (
              <button
                key={character}
                type="button"
                role="listitem"
                id={`versus-card-${character}`}
                className="versus-select-card"
                data-p1={state.seats.p1.joined && state.seats.p1.index === index ? 'cursor' : ''}
                data-p2={state.seats.p2.joined && state.seats.p2.index === index ? 'cursor' : ''}
                aria-label={t('game:versus.characters.' + character)}
                onClick={() => pointAt(index)}
              >
                <img src={portrait[character]} alt="" />
                <span className="versus-select-name">{t(`game:versus.characters.${character}`)}</span>
                <span className="versus-select-marks">
                  {marked.map(seat => (
                    <span key={seat} className={`versus-select-mark versus-select-mark-${seat}`}>
                      {seat.toUpperCase()}
                      {state.seats[seat].ready ? ` · ${t('game:versus.ready')}` : ''}
                    </span>
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <div className="versus-select-seats">
          {VERSUS_SEATS.map(seat => {
            const cursor = state.seats[seat];
            const name = t(`game:versus.characters.${versusCharacter(state, seat)}`);
            return (
              <section key={seat} className={`versus-select-seat versus-select-seat-${seat}`} aria-label={seat.toUpperCase()}>
                <button
                  type="button"
                  id={`versus-seat-${seat}`}
                  className="versus-select-seat-button"
                  aria-pressed={pointerSeat === seat}
                  data-joined={cursor.joined ? 'true' : 'false'}
                  data-ready={cursor.ready ? 'true' : 'false'}
                  data-character={cursor.joined ? versusCharacter(state, seat) : ''}
                  data-source={cursor.sourceId ?? ''}
                  onClick={() => joinSeat(seat)}
                  onKeyDown={event => onSeatKeyDown(seat, event)}
                >
                  <span className={`versus-select-mark versus-select-mark-${seat}`}>{seat.toUpperCase()}</span>
                  <span>{cursor.joined ? name : t('game:versus.join', { seat: seat.toUpperCase() })}</span>
                  <span className="versus-select-source">{t(sourceKey(cursor.sourceId))}</span>
                </button>
                <div className="versus-select-seat-actions">
                  <button
                    type="button"
                    id={`versus-ready-${seat}`}
                    className="versus-select-ready"
                    disabled={!cursor.joined || cursor.ready || state.exited || state.launch !== null}
                    onKeyDown={event => { if (event.repeat) event.preventDefault(); }}
                    onClick={() => {
                      const token = tokens.current[seat];
                      if (token === null) return;
                      dispatch({ type: 'confirm', seat, token });
                    }}
                  >
                    {t('game:versus.confirm')}
                  </button>
                  <button
                    type="button"
                    id={`versus-cancel-${seat}`}
                    className="versus-select-cancel"
                    disabled={!cursor.joined || state.exited || state.launch !== null}
                    onClick={() => {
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
        </div>
      </div>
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
