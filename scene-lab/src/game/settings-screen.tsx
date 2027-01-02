import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { FlowAction } from './flow.ts';
import type { GameFullscreen } from './fullscreen.ts';
import type { KeyboardSeat } from './controls.ts';
import type { SettingsLocale } from './settings.ts';
import { SettingsControlsPanel, type SettingsPadCapture } from './settings-controls.tsx';
import { useGameSettings } from './settings-react.ts';
import { resetSettings, updateSettings } from './settings-store.ts';

type SettingsTab = 'game' | 'controls' | 'dev';
const tabs: readonly SettingsTab[] = ['game', 'controls', 'dev'];

export interface SettingsScreenProps {
  dispatch: (action: FlowAction) => void;
  fullscreen: GameFullscreen;
  /** Pause overlay returns to the fight instead of leaving for the title menu. */
  onBack?: () => void;
  backLabel?: string;
  /**
   * Where a pad-button capture listens: the page pad on the title screen or
   * the chosen seat's routed pad in the versus pause. Without it the pad
   * section still edits stored profiles but cannot record a capture.
   */
  padCapture?: SettingsPadCapture;
}

/**
 * The title-screen settings page. One screen owns the basics and the DEV
 * switches; both tabs read and write the same versioned snapshot the fight and
 * cutscene adapters consume. The inactive tab is not rendered, so its controls
 * cannot take focus or input, and the menu behind this screen is unmounted.
 */
export function SettingsScreen({ dispatch, fullscreen, onBack, backLabel, padCapture }: SettingsScreenProps) {
  const { t } = useTranslation();
  const settings = useGameSettings();
  const [tab, setTab] = useState<SettingsTab>('game');
  const [notice, setNotice] = useState('');
  const [controlsSeat, setControlsSeat] = useState<KeyboardSeat>('p1');

  const selectTab = (next: SettingsTab): void => {
    setTab(next);
    requestAnimationFrame(() => document.getElementById(`settings-tab-${next}`)?.focus({ preventScroll: true }));
  };

  useEffect(() => {
    document.getElementById('settings-tab-game')?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (!event.repeat) {
        if (onBack) onBack();
        else dispatch({ type: 'settings-back' });
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dispatch, onBack]);

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const current = tabs.indexOf(tab);
    let next: SettingsTab | undefined;
    if (event.key === 'ArrowRight') next = tabs[(current + 1) % tabs.length];
    else if (event.key === 'ArrowLeft') next = tabs[(current - 1 + tabs.length) % tabs.length];
    else if (event.key === 'Home') next = tabs[0];
    else if (event.key === 'End') next = tabs[tabs.length - 1];
    if (!next) return;
    event.preventDefault();
    if (next !== tab) selectTab(next);
  };

  const change = (action: () => void): void => {
    setNotice('');
    action();
  };

  const soundText = settings.soundEnabled ? t('common:sound.on') : t('common:sound.off');
  const hitboxesText = settings.dev.showHitboxes ? t('common:sound.on') : t('common:sound.off');
  const cameraText = settings.dev.combatCameraEnabled ? t('common:sound.on') : t('common:sound.off');
  const fullscreenLabel = fullscreen.expanded
    ? t('game:settings.game.fullscreenOn')
    : t('game:settings.game.fullscreenOff');

  return (
    <main className="game-settings" id="settings-screen" data-tab={tab}>
      <div className="game-settings-scroll">
        <header className="game-settings-head">
          <p className="game-settings-kicker">{t('game:settings.kicker')}</p>
          <h1 className="game-settings-title">{t('game:settings.title')}</h1>
        </header>
        <div
          className="game-settings-tabs"
          role="tablist"
          aria-label={t('game:settings.tabsLabel')}
          onKeyDown={onTabKeyDown}
        >
          {tabs.map((name) => (
            <button
              key={name}
              id={`settings-tab-${name}`}
              type="button"
              role="tab"
              className="game-settings-tab"
              aria-selected={tab === name}
              aria-controls={`settings-panel-${name}`}
              tabIndex={tab === name ? 0 : -1}
              onClick={() => setTab(name)}
            >
              {t(`game:settings.tabs.${name}`)}
            </button>
          ))}
        </div>

        {tab === 'game' ? (
          <section
            className="game-settings-panel"
            id="settings-panel-game"
            role="tabpanel"
            aria-labelledby="settings-tab-game"
          >
            <div className="game-settings-body">
              <div className="game-settings-row">
                <span className="game-settings-label" id="settings-sound-label">{t('game:settings.game.sound')}</span>
                <button
                  id="settings-sound"
                  type="button"
                  className="game-settings-switch"
                  aria-pressed={settings.soundEnabled}
                  aria-label={`${t('game:settings.game.sound')}: ${soundText}`}
                  onClick={() => change(() => updateSettings({ soundEnabled: !settings.soundEnabled }))}
                >
                  {soundText}
                </button>
              </div>
              <div className="game-settings-row">
                <span className="game-settings-label" id="settings-lang-label">{t('game:settings.game.language')}</span>
                <div className="game-settings-langs" role="group" aria-labelledby="settings-lang-label">
                  {(['ru', 'en'] as const).map((locale) => (
                    <button
                      key={locale}
                      id={`settings-lang-${locale}`}
                      type="button"
                      className="game-settings-lang"
                      aria-pressed={settings.locale === locale}
                      onClick={() => change(() => updateSettings({ locale: locale as SettingsLocale }))}
                    >
                      {locale.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
              <div className="game-settings-row">
                <span className="game-settings-copy">
                  <span className="game-settings-label" id="settings-difficulty-label">
                    {t('game:settings.game.difficulty')}
                  </span>
                  <span className="game-settings-note">{t('game:settings.game.difficultyNote')}</span>
                </span>
                <div className="game-settings-langs" role="group" aria-labelledby="settings-difficulty-label">
                  {(['street', 'warmup'] as const).map((level) => (
                    <button
                      key={level}
                      id={`settings-difficulty-${level}`}
                      type="button"
                      className="game-settings-lang"
                      aria-pressed={settings.difficulty === level}
                      onClick={() => change(() => updateSettings({ difficulty: level }))}
                    >
                      {t(`hud:difficulty.${level}`)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="game-settings-row">
                <span className="game-settings-label" id="settings-fullscreen-label">
                  {t('game:settings.game.fullscreen')}
                </span>
                {fullscreen.supported ? (
                  <button
                    id="settings-fullscreen"
                    type="button"
                    className="game-settings-switch"
                    aria-pressed={fullscreen.expanded}
                    aria-busy={fullscreen.pending || undefined}
                    aria-label={`${t('game:settings.game.fullscreen')}: ${fullscreenLabel}`}
                    onClick={() => fullscreen.toggle()}
                  >
                    {fullscreenLabel}
                  </button>
                ) : (
                  <span className="game-settings-note" id="settings-fullscreen-note">
                    {t('game:settings.game.fullscreenUnsupported')}
                  </span>
                )}
              </div>
              {fullscreen.failed && fullscreen.supported && (
                <p className="game-settings-error" role="status">
                  {t('game:system.fullscreenError')}
                </p>
              )}
            </div>
            <div className="game-settings-tail">
              <button
                id="settings-reset"
                type="button"
                className="game-settings-reset"
                onClick={() => change(() => {
                  resetSettings();
                  setNotice(t('game:settings.game.resetDone'));
                })}
              >
                {t('game:settings.game.reset')}
              </button>
              <p className="game-settings-status" id="settings-status" role="status" aria-live="polite">{notice}</p>
            </div>
          </section>
        ) : tab === 'controls' ? (
          <SettingsControlsPanel seat={controlsSeat} onSeatChange={setControlsSeat} padCapture={padCapture} />
        ) : (
          <section
            className="game-settings-panel"
            id="settings-panel-dev"
            role="tabpanel"
            aria-labelledby="settings-tab-dev"
          >
            <div className="game-settings-body">
              <div className="game-settings-row">
                <span className="game-settings-copy">
                  <span className="game-settings-label" id="settings-hitboxes-label">{t('game:settings.dev.hitboxes')}</span>
                  <span className="game-settings-note">{t('game:settings.dev.hitboxesNote')}</span>
                </span>
                <button
                  id="settings-hitboxes"
                  type="button"
                  role="switch"
                  className="game-settings-switch"
                  aria-checked={settings.dev.showHitboxes}
                  aria-label={`${t('game:settings.dev.hitboxes')}: ${hitboxesText}`}
                  onClick={() => change(() => updateSettings({ dev: { showHitboxes: !settings.dev.showHitboxes } }))}
                >
                  {hitboxesText}
                </button>
              </div>
              <div className="game-settings-row">
                <span className="game-settings-copy">
                  <span className="game-settings-label" id="settings-camera-label">{t('game:settings.dev.camera')}</span>
                  <span className="game-settings-note">{t('game:settings.dev.cameraNote')}</span>
                </span>
                <button
                  id="settings-camera"
                  type="button"
                  role="switch"
                  className="game-settings-switch"
                  aria-checked={settings.dev.combatCameraEnabled}
                  aria-label={`${t('game:settings.dev.camera')}: ${cameraText}`}
                  onClick={() => change(() => updateSettings({ dev: { combatCameraEnabled: !settings.dev.combatCameraEnabled } }))}
                >
                  {cameraText}
                </button>
              </div>
            </div>
          </section>
        )}

        <div className="game-settings-footer">
          <button
            id="settings-back"
            type="button"
            className="game-settings-back"
            data-pad-back
            onClick={() => { if (onBack) onBack(); else dispatch({ type: 'settings-back' }); }}
          >
            {backLabel ?? t('game:settings.back')}
          </button>
        </div>
      </div>
    </main>
  );
}
