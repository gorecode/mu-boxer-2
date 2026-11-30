import { useEffect, useReducer, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { stubMessage, type StageId } from './route.ts';
import { createFlowState, reduceFlow, type FlowAction } from './flow.ts';
import { devTools } from './dev-tools.ts';
import { CutsceneScreen } from './cutscene-screen.tsx';
import { FightScreen } from './fight-screen.tsx';
import { useGameFullscreen, type GameFullscreen } from './fullscreen.ts';
import { pad, padStatusText } from '../input/gamepad.ts';
import { createPadNavigation, visibleFocusables } from '../input/pad-nav.ts';
import { changeLocale, i18n } from '../i18n/index.ts';
import './style.css';

type Dispatch = (action: FlowAction) => void;

const menuArt = `${import.meta.env?.BASE_URL ?? './'}art/worker-wide-v2.webp`;

/** The fight owns its pad polling; every other screen uses this menu navigator. */
function usePadNavigation(active: boolean, key: string): void {
  useEffect(() => {
    if (!active) return;
    pad.suppressHeld();
    const navigation = createPadNavigation({
      items: () => visibleFocusables(document),
      back: () => visibleFocusables(document).find(element => element.hasAttribute('data-pad-back')) ?? null,
    });
    let frame = 0;
    const loop = (now: number): void => {
      const snapshot = pad.poll();
      const status = document.getElementById('game-pad-status');
      if (status) {
        status.dataset.state = snapshot.status;
        const hint = snapshot.status === 'ready' ? i18n.t('common:pad.menuHint') : '';
        const text = `${padStatusText(snapshot)}${hint}`;
        if (status.textContent !== text) status.textContent = text;
      }
      navigation.handle(snapshot, now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [active, key]);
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
    body.paused = 'paused' in screen ? String(screen.paused) : '';
    body.result = screen.kind === 'fight' ? (screen.result ?? '') : '';
  }, [state]);
}

const LangToggle = () => (
  <span className="game-langs" id="game-langs">
    {(['ru', 'en'] as const).map(locale => (
      <button
        key={locale}
        className="text-button game-lang"
        id={`lang-${locale}`}
        aria-pressed={i18n.language === locale}
        aria-label={i18n.t(`common:lang.${locale}`)}
        title={i18n.t(`common:lang.${locale}`)}
        onClick={() => changeLocale(locale)}
      >
        {locale.toUpperCase()}
      </button>
    ))}
  </span>
);

/** Compact in-game settings: the only place interface-wide controls live. */
const SystemPanel = ({
  soundEnabled,
  dispatch,
  fullscreen,
}: {
  soundEnabled: boolean;
  dispatch: Dispatch;
  fullscreen: GameFullscreen;
}) => {
  const { t } = useTranslation();
  return (
    <div className="game-system" id="game-system">
      <LangToggle />
      <button
        className="text-button game-sound"
        id="game-sound"
        aria-pressed={soundEnabled}
        onClick={() => dispatch({ type: 'set-sound', enabled: !soundEnabled })}
      >
        {t('common:sound.template', { state: t(soundEnabled ? 'common:sound.on' : 'common:sound.off') })}
      </button>
      {fullscreen.supported && (
        <button
          className="text-button game-fullscreen"
          id="game-fullscreen"
          aria-pressed={fullscreen.expanded}
          onClick={fullscreen.toggle}
        >
          {t(fullscreen.expanded ? 'game:system.exitFullscreen' : 'game:system.fullscreen')}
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

const MenuScreen = ({ dispatch }: { dispatch: Dispatch }) => {
  const { t } = useTranslation();
  return (
    <main className="game-menu" id="menu">
      <img className="game-menu-art" src={menuArt} alt="" />
      <div className="game-menu-scrim" />
      <div className="game-menu-card">
        <p className="eyebrow" lang="ru">МОСКВА. ДО ТУРНИРА — ОДИН ДЕНЬ</p>
        <p className="game-menu-title" lang="ru">
          МЕСТЬ БОКСЁРА <span>II</span>
        </p>
        <div className="game-menu-actions">
          <button className="primary" id="new-game" data-pad-default onClick={() => dispatch({ type: 'new-game' })}>
            {t('game:menu.newGame')}
          </button>
          <button className="text-button" id="watch-intro" onClick={() => dispatch({ type: 'watch-intro' })}>
            {t('game:menu.watchIntro')}
          </button>
          <button className="text-button" id="dev-tools" onClick={() => dispatch({ type: 'open-dev-tools' })}>
            {t('game:menu.devTools')}
          </button>
        </div>
      </div>
    </main>
  );
};

const DevScreen = ({ dispatch }: { dispatch: Dispatch }) => {
  const { t } = useTranslation();
  return (
    <main className="game-dev" id="dev-menu">
      <p className="eyebrow" id="dev-title">{t('game:dev.title')}</p>
      <div className="game-dev-list">
        {devTools.map((tool) => (
          <a
            key={tool.href}
            className="text-button game-dev-tool"
            id={`dev-${tool.key}`}
            href={tool.href}
            {...(tool.href === devTools[0].href ? { 'data-pad-default': true } : {})}
          >
            {t(`game:dev.tools.${tool.key}`)}
          </a>
        ))}
      </div>
      <button className="text-button" id="dev-back" data-pad-back onClick={() => dispatch({ type: 'dev-back' })}>
        {t('game:dev.back')}
      </button>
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
 * The game page shell: intro → menu → story stages → completed, plus the DEV
 * tools submenu reachable from the menu. Screens mount per flow state; the
 * menu, dev, stub and completed screens need no adapter. The page starts a
 * fresh intro on every load and ignores the stand's `#scene=` links: only
 * this shell moves the story.
 */
export function GameApp() {
  const [state, dispatch] = useReducer(reduceFlow, undefined, createFlowState);
  const { screen, soundEnabled } = state;
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const fullscreen = useGameFullscreen(root);
  useFlowDiagnostics(state);
  const padActive = screen.kind !== 'fight' || screen.load === 'error';
  const padKey = `${screen.kind}:${'token' in screen ? screen.token : ''}:${'stage' in screen ? screen.stage : ''}`;
  usePadNavigation(padActive, padKey);
  const systemVisible =
    screen.kind !== 'cutscene' &&
    (screen.kind !== 'fight' || screen.paused || screen.load === 'error');
  return (
    <div className="game-root" id="game-root" ref={root}>
      {screen.kind === 'intro' || screen.kind === 'cutscene' ? (
        <CutsceneScreen screen={screen} soundEnabled={soundEnabled} dispatch={dispatch} />
      ) : screen.kind === 'fight' ? (
        <FightScreen screen={screen} soundEnabled={soundEnabled} dispatch={dispatch} />
      ) : screen.kind === 'menu' ? (
        <MenuScreen dispatch={dispatch} />
      ) : screen.kind === 'stub' ? (
        <StubScreen screen={screen} dispatch={dispatch} />
      ) : screen.kind === 'dev' ? (
        <DevScreen dispatch={dispatch} />
      ) : (
        <CompletedScreen dispatch={dispatch} />
      )}
      {systemVisible && padActive && (
        <p className="game-pad-status" id="game-pad-status" aria-live="polite" data-state="waiting">
          {t('common:pad.unseen')}
        </p>
      )}
      {systemVisible && <SystemPanel soundEnabled={soundEnabled} dispatch={dispatch} fullscreen={fullscreen} />}
    </div>
  );
}
