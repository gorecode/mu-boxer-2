import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_KEYBOARD_P1,
  DEFAULT_KEYBOARD_P2,
  DEFAULT_PAD_PROFILE,
  isReservedCode,
  KEYBOARD_ACTIONS,
  PAD_COMBAT_ACTIONS,
  padButtonLabel,
  keyLabel,
  type AssignmentConflict,
  type KeyboardAction,
  type KeyboardSeat,
  type PadAssignmentConflict,
  type PadCombatAction,
} from './controls.ts';
import type { PadSnapshot } from '../input/gamepad.ts';
import { pad, padStatusText } from '../input/gamepad.ts';
import { armPadCapture, cancelPadCapture, type PadCaptureScope } from '../input/pad-capture.ts';
import { useGameSettings } from './settings-react.ts';
import { assignKeyboardBinding, assignPadBinding, updateSettings } from './settings-store.ts';

interface Capture { seat: KeyboardSeat; action: KeyboardAction }
/** A captured code that ran into an existing assignment and waits for the explicit override. */
interface Pending extends Capture { code: string; conflict: AssignmentConflict }
/** A captured pad button that ran into an existing assignment of the same profile. */
interface PendingPad { action: PadCombatAction; button: number; conflict: PadAssignmentConflict }

type ControlsDevice = 'keyboard' | 'gamepad';
const DEVICES: readonly ControlsDevice[] = ['keyboard', 'gamepad'];

const DEFAULT_PROFILES = { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 };

/** Where a pad capture listens: the page pad, or the chosen seat's routed pad. */
export interface SettingsPadCapture {
  scope: 'page' | 'seat';
  /** Latest snapshot of a seat's routed pad (seat scope); `null` while the seat has none. */
  snapshotOf?: (seat: 'p1' | 'p2') => PadSnapshot | null;
}

/**
 * The control section of the settings screen: one P1/P2 profile chooser, a
 * keyboard/gamepad device chooser, the action keycaps, next-press capture with
 * cancel, explicit conflict override and a per-profile restore. Everything
 * writes the shared versioned snapshot through narrow controls patches. While
 * a capture waits, the document-level listener swallows keys and pad menus
 * pause, so nothing behind attacks, navigates or resumes; system keys keep
 * their cancel path. The chosen seat lives in the parent screen, so a visit
 * to another tab keeps the profile in view.
 */
export function SettingsControlsPanel({ seat, onSeatChange, padCapture }: {
  seat: KeyboardSeat;
  onSeatChange: (seat: KeyboardSeat) => void;
  padCapture?: SettingsPadCapture;
}) {
  const { t } = useTranslation();
  const snapshot = useGameSettings();
  const [device, setDevice] = useState<ControlsDevice>('keyboard');
  const [capture, setCapture] = useState<Capture | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [padArmed, setPadArmed] = useState<PadCombatAction | null>(null);
  const [pendingPad, setPendingPad] = useState<PendingPad | null>(null);
  const [padLive, setPadLive] = useState<PadSnapshot | null>(null);
  const [notice, setNotice] = useState('');
  const decisionsRef = useRef<HTMLDivElement | null>(null);

  const profile = snapshot.controls.keyboard[seat];
  const padProfile = snapshot.controls.gamepad[seat];
  const actionName = (action: KeyboardAction): string => t(`game:settings.controls.actions.${action}`);

  /** One armed keyboard press: system keys keep their path, conflicts wait for an explicit override. */
  useEffect(() => {
    if (!capture) return;
    const onKey = (event: KeyboardEvent): void => {
      // Tab keeps the focus path and only closes the capture.
      if (event.code === 'Tab') {
        setCapture(null);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (event.code === 'Escape') {
        setCapture(null);
        return;
      }
      if (isReservedCode(event.code)) {
        setCapture(null);
        setNotice(t('game:settings.controls.reserved', { code: keyLabel(event.code) }));
        return;
      }
      const captured = capture;
      const code = event.code;
      setCapture(null);
      void assignKeyboardBinding({ seat: captured.seat, action: captured.action, code }).then(result => {
        if (result.ok) {
          setPending(null);
          setNotice(t('game:settings.controls.saved', {
            action: t(`game:settings.controls.actions.${captured.action}`),
            code: keyLabel(code),
          }));
          return;
        }
        if (result.conflict) setPending({ ...captured, code, conflict: result.conflict });
        else setNotice(t('game:settings.controls.reserved', { code: keyLabel(code) }));
      });
    };
    const swallow = (event: KeyboardEvent): void => {
      event.preventDefault();
    };
    document.addEventListener('keydown', onKey, { capture: true });
    document.addEventListener('keyup', swallow, { capture: true });
    return () => {
      document.removeEventListener('keydown', onKey, { capture: true });
      document.removeEventListener('keyup', swallow, { capture: true });
    };
  }, [capture, t]);

  const closePadCapture = (): void => {
    cancelPadCapture();
    setPadArmed(null);
  };

  /** One armed pad front: only Esc and Tab leave, the button arrives through the reader. */
  useEffect(() => {
    if (!padArmed) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.code === 'Tab') {
        closePadCapture();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (event.code === 'Escape') closePadCapture();
    };
    const swallow = (event: KeyboardEvent): void => {
      event.preventDefault();
    };
    document.addEventListener('keydown', onKey, { capture: true });
    document.addEventListener('keyup', swallow, { capture: true });
    return () => {
      document.removeEventListener('keydown', onKey, { capture: true });
      document.removeEventListener('keyup', swallow, { capture: true });
    };
  }, [padArmed]);

  // An armed capture never outlives the section: closing the tab, the pause
  // overlay or the whole screen clears the request and every probe tail.
  useEffect(() => () => { cancelPadCapture(); }, []);

  /** Live pad status under an armed capture, read without stealing any edge. */
  useEffect(() => {
    if (!padArmed) return;
    let frame = 0;
    const tick = (): void => {
      const live = padCapture?.scope === 'seat' ? padCapture.snapshotOf?.(seat) ?? null : pad.snapshot;
      setPadLive(live);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [padArmed, padCapture, seat]);

  // A pending decision is the only active input: the panel scrolls it into
  // view on short screens, focus leaves the old binding for the first valid
  // decision, and Escape cancels the decision before any screen-level path.
  // A resize while pending reflows the panel, so the reveal re-runs and the
  // decisions never stay behind the fold.
  useEffect(() => {
    if (!pending && !pendingPad) return;
    const reveal = (): void => {
      const row = decisionsRef.current;
      row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const override = row?.querySelector<HTMLButtonElement>('#settings-controls-override');
      const target = override && !override.hidden
        ? override
        : row?.querySelector<HTMLButtonElement>('#settings-controls-cancel');
      if (target && !row?.contains(document.activeElement)) target.focus();
    };
    reveal();
    window.addEventListener('resize', reveal);
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) {
        setPending(null);
        setPendingPad(null);
      }
    };
    document.addEventListener('keydown', onKey, { capture: true });
    return () => {
      window.removeEventListener('resize', reveal);
      document.removeEventListener('keydown', onKey, { capture: true });
    };
  }, [pending, pendingPad]);

  const arm = (action: KeyboardAction): void => {
    setNotice('');
    setPending(null);
    setPendingPad(null);
    closePadCapture();
    if (capture?.action === action) setCapture(null);
    else setCapture({ seat, action });
  };

  const armPad = (action: PadCombatAction): void => {
    setNotice('');
    setPending(null);
    setPendingPad(null);
    setCapture(null);
    if (padArmed === action) {
      closePadCapture();
      return;
    }
    closePadCapture();
    const scope: PadCaptureScope = padCapture?.scope === 'seat' ? seat : 'page';
    const armed = armPadCapture(scope, button => {
      setPadArmed(null);
      void assignPadBinding(seat, { action, button }).then(result => {
        if (result.ok) {
          setPendingPad(null);
          setNotice(t('game:settings.controls.padSaved', {
            action: t(`game:settings.controls.actions.${action}`),
            button: padButtonLabel(button),
          }));
          return;
        }
        if (result.conflict) setPendingPad({ action, button, conflict: result.conflict });
      });
    });
    setPadArmed(armed ? action : null);
    if (!armed) setNotice(t('game:settings.controls.padBusy'));
  };

  const switchSeat = (next: KeyboardSeat): void => {
    if (next === seat) return;
    setCapture(null);
    setPending(null);
    setPendingPad(null);
    closePadCapture();
    setNotice('');
    onSeatChange(next);
  };

  const switchDevice = (next: ControlsDevice): void => {
    if (next === device) return;
    setCapture(null);
    setPending(null);
    setPendingPad(null);
    closePadCapture();
    setNotice('');
    setDevice(next);
  };

  const restoreProfile = (): void => {
    setCapture(null);
    setPending(null);
    setPendingPad(null);
    closePadCapture();
    if (device === 'gamepad') {
      updateSettings({ controls: { gamepad: { [seat]: DEFAULT_PAD_PROFILE } } });
      setNotice(t('game:settings.controls.padResetDone', { seat: t(`game:settings.controls.seatLabel.${seat}`) }));
    } else {
      updateSettings({ controls: { keyboard: { [seat]: DEFAULT_PROFILES[seat] } } });
      setNotice(t('game:settings.controls.resetDone', { seat: t(`game:settings.controls.seatLabel.${seat}`) }));
    }
  };

  const padStatusLabel = (): string => {
    if (!padArmed) return '';
    if (device !== 'gamepad') return '';
    if (padCapture?.scope === 'seat' && !padLive) return t('game:settings.controls.padAbsent');
    if (padLive && padLive.status !== 'ready') return padStatusText(padLive);
    if (!padLive) return t('game:settings.controls.padAbsent');
    return t('game:settings.controls.padCaptureActive', { action: actionName(padArmed) });
  };

  const conflictText = (): string => {
    if (pending) {
      const { conflict, code } = pending;
      const holder = actionName(conflict.action);
      const base = conflict.kind === 'same'
        ? t('game:settings.controls.conflictSame', { code: keyLabel(code), action: holder })
        : t('game:settings.controls.conflictOther', {
          code: keyLabel(code),
          action: holder,
          seat: t(`game:settings.controls.seatLabel.${conflict.seat}`),
        });
      return conflict.empties ? `${base} ${t('game:settings.controls.conflictEmpty', { action: holder })}` : base;
    }
    if (pendingPad) {
      const { conflict, button } = pendingPad;
      const holder = actionName(conflict.action);
      // Pads always keep a rebind possible: the override moves the button and
      // normalization hands the emptied action a fallback, so no empties refusal here.
      return t('game:settings.controls.padConflictSame', { button: padButtonLabel(button), action: holder });
    }
    return '';
  };

  const padKeycap = (action: PadCombatAction): string => {
    const buttons = padProfile[action];
    return (buttons.length ? buttons : DEFAULT_PAD_PROFILE[action]).map(padButtonLabel).join('/');
  };

  return (
    <section
      className="game-settings-panel"
      id="settings-panel-controls"
      role="tabpanel"
      aria-labelledby="settings-tab-controls"
      data-seat={seat}
      data-device={device}
    >
      <div className="game-settings-body">
        <div className="game-settings-row">
          <span className="game-settings-label" id="settings-controls-seat-label">{t('game:settings.controls.seats')}</span>
          <div className="game-settings-langs" role="group" aria-labelledby="settings-controls-seat-label">
            {(['p1', 'p2'] as const).map(candidate => (
              <button
                key={candidate}
                id={`settings-controls-seat-${candidate}`}
                type="button"
                className="game-settings-lang"
                aria-pressed={seat === candidate}
                aria-label={t(`game:settings.controls.seatLabel.${candidate}`)}
                onClick={() => switchSeat(candidate)}
              >
                {t(`game:settings.controls.seatShort.${candidate}`)}
              </button>
            ))}
          </div>
        </div>
        <div className="game-settings-row">
          <span className="game-settings-label" id="settings-controls-device-label">{t('game:settings.controls.deviceLabel')}</span>
          <div className="game-settings-langs" role="group" aria-labelledby="settings-controls-device-label">
            {DEVICES.map(candidate => (
              <button
                key={candidate}
                id={`settings-controls-device-${candidate}`}
                type="button"
                className="game-settings-lang"
                aria-pressed={device === candidate}
                onClick={() => switchDevice(candidate)}
              >
                {t(`game:settings.controls.device.${candidate}`)}
              </button>
            ))}
          </div>
        </div>
        <p className="game-settings-note" id="settings-controls-hint">
          {device === 'gamepad' ? t('game:settings.controls.padHint') : t('game:settings.controls.hint')}
        </p>
        {device === 'keyboard' ? (
          <div className="game-settings-keys" aria-label={t('game:settings.controls.seats')}>
            {KEYBOARD_ACTIONS.map(action => {
              const armed = capture?.action === action;
              const code = profile[action][0] ?? '';
              return (
                <div key={action} className="game-settings-key" data-action={action}>
                  <span className="game-settings-key-name" id={`settings-key-name-${action}`} aria-hidden="true">
                    {actionName(action)}
                  </span>
                  <button
                    id={`settings-key-${seat}-${action}`}
                    type="button"
                    className="game-settings-keycap"
                    aria-pressed={armed}
                    aria-label={armed
                      ? t('game:settings.controls.captureActive', { action: actionName(action) })
                      : t('game:settings.controls.captureAria', {
                        action: actionName(action),
                        seat: t(`game:settings.controls.seatLabel.${seat}`),
                        code: keyLabel(code),
                      })}
                    onBlur={() => { if (capture?.action === action) setCapture(null); }}
                    onClick={() => arm(action)}
                  >
                    {armed ? '…' : keyLabel(code)}
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="game-settings-keys" aria-label={t('game:settings.controls.seats')}>
            {PAD_COMBAT_ACTIONS.map(action => {
              const armed = padArmed === action;
              const label = padKeycap(action);
              return (
                <div key={action} className="game-settings-key" data-action={action}>
                  <span className="game-settings-key-name" id={`settings-pad-name-${action}`} aria-hidden="true">
                    {actionName(action)}
                  </span>
                  <button
                    id={`settings-pad-${seat}-${action}`}
                    type="button"
                    className="game-settings-keycap"
                    aria-pressed={armed}
                    aria-label={armed
                      ? t('game:settings.controls.padCaptureActive', { action: actionName(action) })
                      : t('game:settings.controls.padCaptureAria', {
                        action: actionName(action),
                        seat: t(`game:settings.controls.seatLabel.${seat}`),
                        button: label,
                      })}
                    onBlur={() => { if (padArmed === action) closePadCapture(); }}
                    onClick={() => armPad(action)}
                  >
                    {armed ? '…' : label}
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <p className="game-settings-error" id="settings-controls-conflict" role="alert">{conflictText()}</p>
        {(pending || pendingPad) && (
          <div className="game-settings-keys-actions" id="settings-controls-decisions" ref={decisionsRef}>
            <button
              id="settings-controls-override"
              type="button"
              className="game-settings-switch"
              hidden={pending ? pending.conflict.empties : false}
              onClick={() => {
                if (pending) {
                  const { seat: targetSeat, action, code, conflict } = pending;
                  void assignKeyboardBinding({
                    seat: targetSeat, action, code, approved: conflict,
                  }).then(result => {
                    if (result.ok) {
                      setPending(null);
                      setNotice(t('game:settings.controls.saved', { action: actionName(action), code: keyLabel(code) }));
                      return;
                    }
                    if (result.conflict) setPending({ seat: targetSeat, action, code, conflict: result.conflict });
                  });
                  return;
                }
                const { action, button, conflict } = pendingPad!;
                void assignPadBinding(seat, { action, button, approved: conflict }).then(result => {
                  if (result.ok) {
                    setPendingPad(null);
                    setNotice(t('game:settings.controls.padSaved', { action: actionName(action), button: padButtonLabel(button) }));
                    return;
                  }
                  if (result.conflict) setPendingPad({ action, button, conflict: result.conflict });
                });
              }}
            >
              {t('game:settings.controls.override')}
            </button>
            <button
              id="settings-controls-cancel"
              type="button"
              className="game-settings-switch"
              onClick={() => {
                setPending(null);
                setPendingPad(null);
              }}
            >
              {t('game:settings.controls.cancel')}
            </button>
          </div>
        )}
      </div>
      <div className="game-settings-tail">
        <button
          id="settings-controls-reset"
          type="button"
          className="game-settings-reset"
          onClick={restoreProfile}
        >
          {t('game:settings.controls.reset')}
        </button>
        <p className="game-settings-status" id="settings-controls-status" role="status" aria-live="polite">
          {padStatusLabel() || notice}
        </p>
      </div>
    </section>
  );
}
