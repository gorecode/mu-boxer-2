import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { stubMessage, type StageId } from './route.ts';
import { createFlowState, reduceFlow, type FlowAction, type MenuFocus, type Screen } from './flow.ts';
import { practiceEntryHref } from './navigation.ts';
import { devPortraits, devTools, type DevTool } from './dev-tools.ts';
import { createGridKeyboard, gridStep, moveGridFocus } from './dev-grid.ts';
import { createMenuKeyboard } from './menu-nav.ts';
import { CutsceneScreen } from './cutscene-screen.tsx';
import { FightScreen } from './fight-screen.tsx';
import { SettingsScreen } from './settings-screen.tsx';
import { useGameSettings } from './settings-react.ts';
import { updateSettings } from './settings-store.ts';
import { useGameFullscreen, type GameFullscreen } from './fullscreen.ts';
import { pad, padStatusText } from '../input/gamepad.ts';
import { createPadNavigation, visibleFocusables } from '../input/pad-nav.ts';
import { cutscenePadBound, feedCutscenePad } from './cutscene-hold.ts';
import { changeLocale, i18n } from '../i18n/index.ts';
import './style.css';

type Dispatch = (action: FlowAction) => void;
type MenuState = Extract<Screen, { kind: 'menu' }>;

const menuArt = `${import.meta.env?.BASE_URL ?? './'}art/worker-wide-v2.webp`;
const publicAsset = (path: string): string => `${import.meta.env?.BASE_URL ?? './'}${path}`;

/** The title screen selection is the focused action <button> or page link, in list order. */
const menuItems = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('.game-menu-actions button, .game-menu-actions a[href]'));

/**
 * The fight owns its pad polling; every other screen uses this menu navigator.
 * The title screen and the DEV submenu navigate their own items only, so the
 * visible selection stays on the active layer instead of the whole document.
 */
function usePadNavigation(active: boolean, key: string, layer: 'menu' | 'dev' | 'page', menuHints: boolean): void {
  useEffect(() => {
    if (!active) return;
    pad.suppressHeld();
    const coarse = matchMedia('(pointer: coarse)').matches;
    const items = (): HTMLElement[] => {
      if (layer === 'menu') return menuItems();
      if (layer === 'dev') return Array.from(document.querySelectorAll<HTMLElement>('.game-dev a[href], .game-dev button'));
      return visibleFocusables(document);
    };
    const navigation = createPadNavigation({
      items,
      back: () => visibleFocusables(document).find(element => element.hasAttribute('data-pad-back')) ?? null,
      ...(layer === 'dev' ? { gridStep } : {}),
    });
    let frame = 0;
    const loop = (now: number): void => {
      const snapshot = pad.poll();
      const status = document.getElementById('game-pad-status');
      if (status) {
        status.dataset.state = snapshot.status;
        let text: string;
        if (snapshot.status === 'ready') text = `${padStatusText(snapshot)}${i18n.t('common:pad.menuHint')}`;
        else if (snapshot.status === 'waiting') text = menuHints && !coarse ? i18n.t('common:pad.keysHint') : '';
        else text = padStatusText(snapshot);
        if (status.textContent !== text) status.textContent = text;
      }
      // South pages the cutscene. The same poller still moves focus and confirms every other screen.
      const focused = document.activeElement;
      const onControl =
        focused instanceof HTMLElement &&
        !!focused.closest('#game-dock, button, a[href], input, textarea, select, [contenteditable="true"]');
      if (cutscenePadBound() && !onControl) {
        feedCutscenePad(snapshot, now);
        navigation.handle({ ...snapshot, pressed: snapshot.pressed.filter((action) => action !== 'light') }, now);
      } else navigation.handle(snapshot, now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [active, key, layer, menuHints]);
}

/** Mirrors the flow state onto the body so tests can read the current screen. */
function useFlowDiagnostics(state: ReturnType<typeof createFlowState>): void {
  useEffect(() => {
    const body = document.body.dataset;
    const { screen } = state;
    body.screen = screen.kind;
    body.token = 'token' in screen ? String(screen.token) : '';
    body.stage = 'stage' in screen ? screen.stage : '';
    body.load = 'load' in screen ? screen.load : '';
    body.context = screen.kind === 'intro' ? screen.context : '';
    body.paused = 'paused' in screen ? String(screen.paused) : '';
    body.result = screen.kind === 'fight' ? (screen.result ?? '') : '';
  }, [state]);
}

const LangToggle = () => {
  const { t } = useTranslation();
  return (
    <div className="game-langs" id="game-langs" role="group" aria-label={t('common:lang.label')}>
      {(['ru', 'en'] as const).map(locale => (
        <button
          key={locale}
          type="button"
          className="game-lang"
          id={`lang-${locale}`}
          aria-pressed={i18n.language === locale}
          aria-label={`${locale.toUpperCase()} — ${i18n.t(`common:lang.${locale}`)}`}
          title={i18n.t(`common:lang.${locale}`)}
          onClick={() => void changeLocale(locale)}
        >
          {locale.toUpperCase()}
        </button>
      ))}
    </div>
  );
};

/** Speaker and display pictograms accompany the visible state text on wide screens. */
const SpeakerIcon = ({ on }: { on: boolean }) => (
  <svg className="game-setting-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M4 9h4l5-4v14l-5-4H4z" />
    {on ? <path d="M17 8q5 4 0 8M19 5q8 7 0 14" /> : <path d="M17 9l5 6m0-6-5 6" />}
  </svg>
);

const DisplayIcon = () => (
  <svg className="game-setting-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6" />
  </svg>
);

/** Compact in-game settings: the only place interface-wide controls live. */
const SystemPanel = ({
  soundEnabled,
  fullscreen,
}: {
  soundEnabled: boolean;
  fullscreen: GameFullscreen;
}) => {
  const { t } = useTranslation();
  const soundState = t(soundEnabled ? 'common:sound.on' : 'common:sound.off');
  const displayState = t(fullscreen.expanded ? 'game:system.full' : 'game:system.window');
  const fullscreenLabel = t(fullscreen.expanded ? 'game:system.exitFullscreenAria' : 'game:system.fullscreenAria');
  return (
    <div className="game-system" id="game-system" role="group" aria-label={t('game:system.label')}>
      <LangToggle />
      <span className="game-divider" aria-hidden="true" />
      <button
        type="button"
        className="game-setting game-sound"
        id="game-sound"
        aria-pressed={soundEnabled}
        aria-label={`${t('game:system.sound')}: ${soundState}`}
        onClick={() => updateSettings({ soundEnabled: !soundEnabled })}
      >
        <SpeakerIcon on={soundEnabled} />
        <span className="game-setting-copy">
          <span className="game-setting-name">{t('game:system.sound')}</span>
          <span className="game-setting-state" id="game-sound-state">{soundState}</span>
        </span>
      </button>
      {fullscreen.supported && <span className="game-divider" aria-hidden="true" />}
      {fullscreen.supported && (
        <button
          type="button"
          className="game-setting game-display"
          id="game-fullscreen"
          aria-pressed={fullscreen.expanded}
          aria-busy={fullscreen.pending || undefined}
          aria-label={fullscreenLabel}
          onClick={fullscreen.toggle}
        >
          <DisplayIcon />
          <span className="game-setting-copy">
            <span className="game-setting-name">{t('game:system.display')}</span>
            <span className="game-setting-state" id="game-display-state">{displayState}</span>
          </span>
        </button>
      )}
      {fullscreen.failed && (
        <p className="game-system-error" role="status">
          {t('game:system.fullscreenError')}
        </p>
      )}
    </div>
  );
};

/**
 * The title screen: a scenic art background, the big wordmark and three menu
 * items with one clearly selected at all times. Selection is focus, shared by
 * keyboard, pad, mouse and touch; arrows move it, Enter confirms once.
 */
const MenuScreen = ({ screen, dispatch }: { screen: MenuState; dispatch: Dispatch }) => {
  const { t } = useTranslation();
  const keyboard = useMemo(() => createMenuKeyboard((delta) => {
    const items = menuItems();
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const index = active ? items.indexOf(active) : -1;
    const next = index < 0 ? 0 : (index + delta + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
  }), []);
  useEffect(() => {
    const items = menuItems();
    const initial = screen.focus === 'dev'
      ? items.find(item => item.id === 'dev-tools')
      : screen.focus === 'settings'
        ? items.find(item => item.id === 'settings')
        : screen.focus === 'practice'
          ? items.find(item => item.id === 'practice')
          : screen.focus === 'backstory'
            ? items.find(item => item.id === 'backstory')
            : items[0];
    initial?.focus({ preventScroll: true });
    return () => keyboard.reset();
  }, [screen.focus, keyboard]);
  return (
    <main className="game-menu" id="menu" onKeyDown={event => keyboard.handle(event.nativeEvent)}>
      <img className="game-menu-art" src={menuArt} alt="" />
      <div className="game-menu-scrim" />
      <div className="game-menu-card">
        <p className="eyebrow" lang="ru">МОСКВА. ДО ТУРНИРА — ОДИН ДЕНЬ</p>
        <h1 className="game-menu-title" lang="ru">
          МЕСТЬ БОКСЁРА <span>II</span>
        </h1>
        <nav className="game-menu-actions" aria-label={t('game:menu.label')}>
          <button className="game-menu-item" id="new-game" data-pad-default onClick={() => dispatch({ type: 'new-game' })}>
            {t('game:menu.newGame')}
          </button>
          <a className="game-menu-item" id="practice" href={practiceEntryHref('menu')}>
            <span className="game-menu-item-label">{t('game:menu.practice')}</span>
            <span className="game-menu-item-note">{t('game:menu.practiceNote')}</span>
          </a>
          <button className="game-menu-item" id="backstory" onClick={() => dispatch({ type: 'backstory' })}>
            {t('game:menu.backstory')}
          </button>
          <button className="game-menu-item" id="dev-tools" onClick={() => dispatch({ type: 'open-dev-tools' })}>
            {t('game:menu.devTools')}
          </button>
          <button className="game-menu-item" id="settings" onClick={() => dispatch({ type: 'open-settings' })}>
            {t('game:menu.settings')}
          </button>
        </nav>
      </div>
    </main>
  );
};

const workshopItems = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('.game-dev-tool, #dev-back'));

const WorkshopPicture = ({
  tool,
  missing,
  onMissing,
}: {
  tool: DevTool;
  missing: boolean;
  onMissing: () => void;
}) => (
  <span className="game-dev-art" data-art={missing ? 'missing' : 'ready'}>
    {!missing && (
      <img src={publicAsset(tool.art)} alt="" style={tool.crop ? { objectPosition: tool.crop } : undefined} onError={onMissing} />
    )}
  </span>
);

const DevScreen = ({ dispatch }: { dispatch: Dispatch }) => {
  const { t } = useTranslation();
  const [caption, setCaption] = useState(devTools[0]!.key);
  const [missing, setMissing] = useState<ReadonlySet<string>>(() => new Set());
  const [hiddenSides, setHiddenSides] = useState<ReadonlySet<string>>(() => new Set());
  const keyboard = useMemo(() => createGridKeyboard((direction) => {
    moveGridFocus(workshopItems(), direction);
  }), []);
  useEffect(() => {
    document.querySelector<HTMLElement>('.game-dev-tool[data-pad-default]')?.focus({ preventScroll: true });
    return () => keyboard.reset();
  }, [keyboard]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (!event.repeat) dispatch({ type: 'dev-back' });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dispatch]);
  const markMissing = (key: string) => setMissing((current) => {
    if (current.has(key)) return current;
    const next = new Set(current);
    next.add(key);
    return next;
  });
  return (
    <main className="game-dev" id="dev-menu" onKeyDown={(event) => keyboard.handle(event.nativeEvent)}>
      <div className="game-dev-side game-dev-side-boxer" hidden={hiddenSides.has('boxer')} aria-hidden="true">
        <img
          src={publicAsset(devPortraits.boxer)}
          alt=""
          onError={() => setHiddenSides((current) => new Set(current).add('boxer'))}
        />
      </div>
      <div className="game-dev-side game-dev-side-worker" hidden={hiddenSides.has('worker')} aria-hidden="true">
        <img
          src={publicAsset(devPortraits.worker)}
          alt=""
          onError={() => setHiddenSides((current) => new Set(current).add('worker'))}
        />
      </div>
      <div className="game-dev-scroll">
      <header className="game-dev-head">
        <p className="game-dev-kicker">{t('game:dev.kicker')}</p>
        <h1 className="game-dev-title" id="dev-title">{t('game:dev.title')}</h1>
        <p className="game-dev-ribbon" id="dev-ribbon">{t('game:dev.ribbon')}</p>
      </header>
      <div className="game-dev-stage">
        <div className="game-dev-grid">
          {devTools.map((tool, index) => (
            <a
              key={tool.href}
              className="game-dev-tool"
              id={`dev-${tool.key}`}
              href={tool.href}
              data-tool={tool.key}
              {...(index === 0 ? { 'data-pad-default': true } : {})}
              onFocus={() => setCaption(tool.key)}
            >
              <WorkshopPicture tool={tool} missing={missing.has(tool.key)} onMissing={() => markMissing(tool.key)} />
              <span className="game-dev-label">{t(`game:dev.tools.${tool.key}`)}</span>
            </a>
          ))}
        </div>
      </div>
      <p className="game-dev-caption" id="dev-caption">{t(`game:dev.captions.${caption}`)}</p>
      <div className="game-dev-footer">
        <button className="game-dev-back" id="dev-back" type="button" data-pad-back onClick={() => dispatch({ type: 'dev-back' })}>
          {t('game:dev.back')}
        </button>
        <div className="game-dev-hints">
          <span className="game-dev-hint"><kbd>↑</kbd><kbd>↓</kbd>{t('game:dev.hints.select')}</span>
          <span className="game-dev-hint"><kbd>ENTER</kbd>{t('game:dev.hints.open')}</span>
          <span className="game-dev-hint"><kbd>ESC</kbd>{t('game:dev.hints.back')}</span>
        </div>
      </div>
      </div>
    </main>
  );
};

const StubScreen = ({ screen, dispatch }: { screen: { stage: StageId }; dispatch: Dispatch }) => {
  const { t } = useTranslation();
  return (
    <main className="game-stub" id="stub">
      <p className="eyebrow">{t('game:stub.eyebrow')}</p>
      <p className="game-stub-name" id="stub-opponent">
        {t(`game:opponents.${screen.stage}`)}
      </p>
      <p className="game-stub-text" id="stub-text" lang="ru">
        {stubMessage(screen.stage)}
      </p>
      <button className="primary" id="stub-continue" data-pad-default onClick={() => dispatch({ type: 'stub-continue' })}>
        {t('game:stub.continue')}
      </button>
    </main>
  );
};

const CompletedScreen = ({ dispatch }: { dispatch: Dispatch }) => {
  const { t } = useTranslation();
  return (
    <main className="game-completed" id="completed">
      <p className="eyebrow">{t('game:completed.eyebrow')}</p>
      <button className="primary" id="back-to-menu" data-pad-default onClick={() => dispatch({ type: 'back-to-menu' })}>
        {t('game:completed.back')}
      </button>
    </main>
  );
};

/**
 * The game page shell: menu → story stages → completed, plus the intro replay
 * (`backstory`), the new-game prologue and the DEV tools submenu. Screens mount
 * per flow state; the menu, dev, stub and completed screens need no adapter.
 * The page starts at the menu on every ordinary load and ignores the stand's
 * `#scene=` links: only this shell moves the story. A named return entry opens
 * the menu with that item focused.
 */
export function GameApp({ initialMenuFocus }: { initialMenuFocus?: MenuFocus } = {}) {
  const [state, dispatch] = useReducer(
    reduceFlow,
    initialMenuFocus,
    (focus) => createFlowState(focus ?? undefined),
  );
  const { screen } = state;
  const settings = useGameSettings();
  const soundEnabled = settings.soundEnabled;
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const fullscreen = useGameFullscreen(root);
  useFlowDiagnostics(state);
  const padActive = screen.kind !== 'fight' || screen.load === 'error';
  const padKey = `${screen.kind}:${'token' in screen ? screen.token : ''}:${'stage' in screen ? screen.stage : ''}`;
  const padLayer = screen.kind === 'menu' ? 'menu' : screen.kind === 'dev' ? 'dev' : 'page';
  usePadNavigation(padActive, padKey, padLayer, screen.kind === 'menu');
  const systemVisible =
    screen.kind !== 'cutscene' &&
    screen.kind !== 'settings' &&
    (screen.kind !== 'fight' || screen.paused || screen.load === 'error');
  return (
    <div className="game-root" id="game-root" ref={root}>
      {screen.kind === 'intro' || screen.kind === 'cutscene' ? (
        <CutsceneScreen screen={screen} soundEnabled={soundEnabled} dispatch={dispatch} />
      ) : screen.kind === 'fight' ? (
        <FightScreen
          screen={screen}
          soundEnabled={soundEnabled}
          showHitboxes={settings.dev.showHitboxes}
          cameraEnabled={settings.dev.combatCameraEnabled}
          dispatch={dispatch}
        />
      ) : screen.kind === 'menu' ? (
        <MenuScreen screen={screen} dispatch={dispatch} />
      ) : screen.kind === 'stub' ? (
        <StubScreen screen={screen} dispatch={dispatch} />
      ) : screen.kind === 'dev' ? (
        <DevScreen dispatch={dispatch} />
      ) : screen.kind === 'settings' ? (
        <SettingsScreen dispatch={dispatch} fullscreen={fullscreen} />
      ) : (
        <CompletedScreen dispatch={dispatch} />
      )}
      {systemVisible && (
        <div className="game-dock" id="game-dock">
          {padActive && screen.kind !== 'intro' && (
            <p className="game-pad-status" id="game-pad-status" aria-live="polite" data-state="waiting">
              {t('common:pad.unseen')}
            </p>
          )}
          <SystemPanel soundEnabled={soundEnabled} fullscreen={fullscreen} />
        </div>
      )}
    </div>
  );
}
