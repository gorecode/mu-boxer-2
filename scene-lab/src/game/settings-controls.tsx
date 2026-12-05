import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  applyKeyboardAssignment,
  assignmentConflict,
  DEFAULT_KEYBOARD_P1,
  DEFAULT_KEYBOARD_P2,
  isReservedCode,
  KEYBOARD_ACTIONS,
  keyLabel,
  type AssignmentConflict,
  type KeyboardAction,
  type KeyboardSeat,
} from './controls.ts';
import { useGameSettings } from './settings-react.ts';
import { updateSettings } from './settings-store.ts';

interface Capture { seat: KeyboardSeat; action: KeyboardAction }
/** A captured code that ran into an existing assignment and waits for the explicit override. */
interface Pending extends Capture { code: string; conflict: AssignmentConflict }

const DEFAULT_PROFILES = { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 };

/**
 * The keyboard section of the settings screen: one P1/P2 profile chooser, the
 * action keycaps, next-press capture with cancel, explicit conflict override
 * and a per-profile restore. Everything writes the shared versioned snapshot
 * through the narrow controls patch. While the capture waits for a press, the
 * document-level listener swallows every key so nothing behind attacks or
 * navigates; system keys keep their cancel path. The chosen seat lives in the
 * parent screen, so a visit to another tab keeps the profile in view.
 */
export function SettingsControlsPanel({ seat, onSeatChange }: {
  seat: KeyboardSeat;
  onSeatChange: (seat: KeyboardSeat) => void;
}) {
  const { t } = useTranslation();
  const snapshot = useGameSettings();
  const [capture, setCapture] = useState<Capture | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState('');

  const profile = snapshot.controls.keyboard[seat];
  const actionName = (action: KeyboardAction): string => t(`game:settings.controls.actions.${action}`);

  /** One armed press: system keys keep their path, conflicts wait for an explicit override. */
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
      const conflict = assignmentConflict(snapshot.controls, capture.seat, capture.action, event.code);
      setCapture(null);
      if (conflict) setPending({ ...capture, code: event.code, conflict });
      else {
        updateSettings({ controls: applyKeyboardAssignment(snapshot.controls, capture.seat, capture.action, event.code) });
        setNotice(t('game:settings.controls.saved', { action: t(`game:settings.controls.actions.${capture.action}`), code: keyLabel(event.code) }));
      }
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
  }, [capture, snapshot, t]);

  const arm = (action: KeyboardAction): void => {
    setNotice('');
    setPending(null);
    if (capture?.action === action) setCapture(null);
    else setCapture({ seat, action });
  };

  const switchSeat = (next: KeyboardSeat): void => {
    if (next === seat) return;
    setCapture(null);
    setPending(null);
    setNotice('');
    onSeatChange(next);
  };

  const restoreProfile = (): void => {
    setCapture(null);
    setPending(null);
    updateSettings({ controls: { keyboard: { [seat]: DEFAULT_PROFILES[seat] } } });
    setNotice(t('game:settings.controls.resetDone', { seat: t(`game:settings.controls.seatLabel.${seat}`) }));
  };

  const conflictText = (): string => {
    if (!pending) return '';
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
  };

  return (
    <section
      className="game-settings-panel"
      id="settings-panel-controls"
      role="tabpanel"
      aria-labelledby="settings-tab-controls"
      data-seat={seat}
    >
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
      <p className="game-settings-note" id="settings-controls-hint">{t('game:settings.controls.hint')}</p>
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
      <p className="game-settings-error" id="settings-controls-conflict" role="alert">{conflictText()}</p>
      {pending && (
        <div className="game-settings-keys-actions">
          <button
            id="settings-controls-override"
            type="button"
            className="game-settings-switch"
            hidden={pending.conflict.empties}
            onClick={() => {
              const { seat: targetSeat, action, code } = pending;
              setPending(null);
              updateSettings({ controls: applyKeyboardAssignment(snapshot.controls, targetSeat, action, code) });
              setNotice(t('game:settings.controls.saved', { action: actionName(action), code: keyLabel(code) }));
            }}
          >
            {t('game:settings.controls.override')}
          </button>
          <button
            id="settings-controls-cancel"
            type="button"
            className="game-settings-switch"
            onClick={() => setPending(null)}
          >
            {t('game:settings.controls.cancel')}
          </button>
        </div>
      )}
      <button
        id="settings-controls-reset"
        type="button"
        className="game-settings-reset"
        onClick={restoreProfile}
      >
        {t('game:settings.controls.reset')}
      </button>
      <p className="game-settings-status" id="settings-controls-status" role="status" aria-live="polite">{notice}</p>
    </section>
  );
}
