import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { ArenaRegistry } from '../fight/arenas.ts';
import { stageArena, stageById, stageOpponent, temporaryEncounter, firstStageId, upcomingFightStage, type StageId } from './route.ts';
import { createFlowState, reduceFlow, type FlowAction, type MenuFocus, type Screen } from './flow.ts';
import { campaignSaveSnapshot, publishCampaignSave, readStoredCampaign, subscribeCampaignSave, writeStoredCampaign, type CampaignSaveResult } from './campaign-store.ts';
import { practiceEntryHref } from './navigation.ts';
import { devPortraits, devTools, type DevTool } from './dev-tools.ts';
import { createGridKeyboard, gridStep, moveGridFocus } from './dev-grid.ts';
import { createMenuKeyboard } from './menu-nav.ts';
import { CutsceneScreen } from './cutscene-screen.tsx';
import { warmUpcomingFight } from './fight-warmup.ts';
import { FightScreen } from './fight-screen.tsx';
import { VersusScreen } from './versus-screen.tsx';
import { VersusSelectScreen } from './versus-select-screen.tsx';
import { createVersusSession } from './versus-session.ts';
import { SettingsScreen } from './settings-screen.tsx';
import { useGameSettings } from './settings-react.ts';
import { useGameFullscreen, type GameFullscreen } from './fullscreen.ts';
import { pad, padStatusText } from '../input/gamepad.ts';
import { padCaptureActive } from '../input/pad-capture.ts';
import { createPadNavigation, visibleFocusables } from '../input/pad-nav.ts';
import { MENU_PAD_PROFILE } from './controls.ts';
import { cutscenePadBound, feedCutscenePad } from './cutscene-hold.ts';
import './style.css';

type Dispatch = (action: FlowAction) => void;
type MenuState = Extract<Screen, { kind: 'menu' }>;

const menuArt = `${import.meta.env?.BASE_URL ?? './'}art/worker-wide-v2.webp`;
const publicAsset = (path: string): string => `${import.meta.env?.BASE_URL ?? './'}${path}`;

/** The title screen selection is the focused action <button> or page link, in list order, plus the corner fullscreen control. */
const menuItems = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('.game-menu-actions button, .game-menu-actions a[href], #game-fullscreen'));

/**
 * The fight owns its pad polling; every other screen uses this menu navigator.
 * The title screen and the DEV submenu navigate their own items only, so the
 * visible selection stays on the active layer instead of the whole document.
 */
function usePadNavigation(active: boolean, key: string, layer: 'menu' | 'dev' | 'page'): void {
  useEffect(() => {
    if (!active) return;
    pad.suppressHeld();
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
      // The fixed physical menu layout feeds every poll: confirm and back stay
      // on South/East whatever the combat profiles assign. A settings capture
      // pauses the menu handling so nothing behind the settings clicks or pages.
      pad.mapping = MENU_PAD_PROFILE;
      const snapshot = pad.poll();
      const status = document.getElementById('game-pad-status');
      if (status) {
        status.dataset.state = snapshot.status;
        const text = snapshot.status === 'waiting' ? '' : padStatusText(snapshot);
        if (status.textContent !== text) status.textContent = text;
      }
      // South pages the cutscene. The same poller still moves focus and confirms every other screen.
      const focused = document.activeElement;
      const onControl =
        focused instanceof HTMLElement &&
        !!focused.closest('button, a[href], input, textarea, select, [contenteditable="true"]');
      if (padCaptureActive()) { frame = requestAnimationFrame(loop); return; }
      if (cutscenePadBound() && !onControl) {
        feedCutscenePad(snapshot, now);
        navigation.handle({ ...snapshot, pressed: snapshot.pressed.filter((action) => action !== 'light') }, now);
      } else navigation.handle(snapshot, now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [active, key, layer]);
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
    body.lineup = screen.kind === 'versus' ? `${screen.lineup.p1}-${screen.lineup.p2}` : '';
    body.arena = screen.kind === 'versus' ? screen.arena : screen.kind === 'fight' ? (stageArena(stageById(screen.stage)) ?? '') : '';
    const storyStage = screen.kind === 'cutscene' || screen.kind === 'fight' ? stageById(screen.stage) : null;
    body.opponent = storyStage ? (stageOpponent(storyStage) ?? '') : '';
    body.temporary = storyStage && screen.kind === 'fight' && temporaryEncounter(storyStage) ? 'true' : '';
  }, [state]);
}

/** Outer corner brackets when windowed; inward brackets when the root is fullscreen. */
const FullscreenIcon = ({ expanded }: { expanded: boolean }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {expanded ? (
      <path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5" />
    ) : (
      <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" />
    )}
  </svg>
);

/**
 * The one quick system action left on the shell: a YouTube-like corner icon.
 * Tooltips, state, pending and failure repeat the existing fullscreen hook.
 */
const QuickFullscreen = ({ fullscreen }: { fullscreen: GameFullscreen }) => {
  const { t } = useTranslation();
  const label = t(fullscreen.expanded ? 'game:system.exitFullscreenAria' : 'game:system.fullscreenAria');
  return (
    <div className="game-quick-system" id="game-quick-system">
      {fullscreen.failed && (
        <p className="game-fullscreen-error" role="status">{t('game:system.fullscreenError')}</p>
      )}
      <button
        type="button"
        className="game-fullscreen-toggle"
        id="game-fullscreen"
        aria-pressed={fullscreen.expanded}
        aria-busy={fullscreen.pending || undefined}
        aria-label={label}
        data-tip={label}
        data-expanded={fullscreen.expanded ? 'true' : 'false'}
        onClick={fullscreen.toggle}
      >
        <FullscreenIcon expanded={fullscreen.expanded} />
      </button>
    </div>
  );
};

/**
 * The title screen: a scenic art background, the big wordmark and the menu
 * items with one clearly selected at all times. Selection is focus, shared by
 * keyboard, pad, mouse and touch; arrows move it, Enter confirms once.
 * A saved chapter adds Continue, and New Game then confirms before it
 * replaces the one save slot.
 */
const MenuScreen = ({
  screen,
  dispatch,
  savedChapter,
}: { screen: MenuState; dispatch: Dispatch; savedChapter: StageId | null }) => {
  const { t } = useTranslation();
  const [confirmNewGame, setConfirmNewGame] = useState(false);
  const confirmRef = useRef(false);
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
            : screen.focus === 'versus'
              ? items.find(item => item.id === 'versus')
              : items[0];
    initial?.focus({ preventScroll: true });
    return () => keyboard.reset();
  }, [screen.focus, keyboard]);
  const cancelConfirm = () => setConfirmNewGame(false);
  useEffect(() => {
    // Focus follows the layer: the confirm answer while it is open, New Game
    // once it closes. The list only exists after the re-render, so both run
    // in an effect instead of the event handlers.
    if (confirmNewGame) document.getElementById('confirm-new-game')?.focus({ preventScroll: true });
    else if (confirmRef.current) document.getElementById('new-game')?.focus({ preventScroll: true });
    confirmRef.current = confirmNewGame;
  }, [confirmNewGame]);
  // The corner fullscreen control is a sibling of the menu, so the selection
  // handler listens on the document instead of only on the menu element.
  // While the New Game confirmation is open, Escape cancels it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (confirmNewGame && event.key === 'Escape') {
        event.preventDefault();
        if (!event.repeat) cancelConfirm();
        return;
      }
      keyboard.handle(event);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [keyboard, confirmNewGame]);
  return (
    <main className="game-menu" id="menu">
      <img className="game-menu-art" src={menuArt} alt="" />
      <div className="game-menu-scrim" />
      <div className="game-menu-card">
        <h1 className="game-menu-title" lang="ru">
          МЕСТЬ БОКСЁРА <span>II</span>
        </h1>
        <nav className="game-menu-actions" aria-label={t('game:menu.label')}>
          {confirmNewGame ? (
            <div className="game-menu-confirm" role="group" aria-label={t('game:menu.newGameConfirm')}>
              <p className="game-menu-confirm-text" id="new-game-confirm-text">{t('game:menu.newGameConfirm')}</p>
              <button className="game-menu-item" id="confirm-new-game" data-pad-default onClick={() => dispatch({ type: 'new-game' })}>
                {t('game:menu.newGameConfirmAccept')}
              </button>
              <button className="game-menu-item" id="cancel-new-game" data-pad-back onClick={cancelConfirm}>
                {t('game:menu.newGameConfirmCancel')}
              </button>
            </div>
          ) : (
            <>
              {savedChapter && (
                <button
                  className="game-menu-item"
                  id="continue"
                  data-pad-default
                  onClick={() => dispatch({ type: 'resume-chapter', stage: savedChapter })}
                >
                  {t('game:menu.continue')}
                </button>
              )}
              <button
                className="game-menu-item"
                id="new-game"
                {...(savedChapter ? {} : { 'data-pad-default': true })}
                onClick={() => (savedChapter ? setConfirmNewGame(true) : dispatch({ type: 'new-game' }))}
              >
                {t('game:menu.newGame')}
              </button>
              <button className="game-menu-item" id="versus" onClick={() => dispatch({ type: 'open-versus' })}>
                {t('game:menu.versus')}
              </button>
              <a className="game-menu-item" id="practice" href={practiceEntryHref('menu')}>
                <span className="game-menu-item-label">{t('game:menu.practice')}</span>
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
            </>
          )}
        </nav>
      </div>
    </main>
  );
};

/**
 * The checkpoint write that did not reach the slot. The game keeps running;
 * the strip under the screen says what a reload will resume instead.
 */
const CampaignSaveNotice = ({ result }: { result: CampaignSaveResult }) => {
  const { t } = useTranslation();
  const reason = result.status === 'stale'
    ? t('game:campaign.saveStale')
    : result.status === 'unavailable'
      ? t('game:campaign.saveUnavailable')
      : t('game:campaign.saveFailed');
  const chapter = result.stored === null
    ? null
    : result.stored === 'prologue'
      ? t('game:campaign.prologue')
      : result.stored === 'epilogue'
        ? t('game:campaign.epilogue')
        : t(`game:opponents.${result.stored}`);
  return (
    <p className="game-save-notice" id="game-save-notice" role="status" aria-live="polite">
      {reason}{' '}
      {chapter === null ? t('game:campaign.survivesNothing') : t('game:campaign.survives', { chapter })}
    </p>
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
        <h1 className="game-dev-title" id="dev-title">{t('game:dev.title')}</h1>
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
            >
              <WorkshopPicture tool={tool} missing={missing.has(tool.key)} onMissing={() => markMissing(tool.key)} />
              <span className="game-dev-label">{t(`game:dev.tools.${tool.key}`)}</span>
            </a>
          ))}
        </div>
      </div>
      <div className="game-dev-footer">
        <button className="game-dev-back" id="dev-back" type="button" data-pad-back onClick={() => dispatch({ type: 'dev-back' })}>
          {t('game:dev.back')}
        </button>
      </div>
      </div>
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
 * per flow state; the menu, dev and completed screens need no adapter.
 * The page starts at the menu on every ordinary load and ignores the stand's
 * `#scene=` links: only this shell moves the story. The persisted chapter
 * checkpoint seeds the menu with Continue; a named return entry opens
 * the menu with that item focused.
 */
export function GameApp({
  initialMenuFocus,
  renderScale,
  arenas,
  random,
}: {
  initialMenuFocus?: MenuFocus;
  renderScale?: number;
  /** Shared arena catalog for fixture hosts; production uses the shipped one. */
  arenas?: ArenaRegistry;
  /** Injectable random source for the Versus arena Random row; production uses Math.random. */
  random?: () => number;
} = {}) {
  const [state, dispatch] = useReducer(
    (current: ReturnType<typeof createFlowState>, action: FlowAction) => reduceFlow(current, action, arenas),
    initialMenuFocus,
    (focus) => createFlowState(focus ?? undefined, readStoredCampaign()),
  );
  const saveNotice = useSyncExternalStore(subscribeCampaignSave, campaignSaveSnapshot);
  const lastCampaign = useRef(state.campaign);
  // Every flow-level chapter change lands in the one save slot; `null` clears it.
  // A write another caller already superseded, or one storage refused, keeps the
  // run playable and reports what a reload will resume.
  useEffect(() => {
    if (lastCampaign.current === state.campaign) return;
    lastCampaign.current = state.campaign;
    let current = true;
    void writeStoredCampaign(state.campaign).then(result => {
      if (current) publishCampaignSave(result.status === 'saved' || result.status === 'unchanged' ? null : result);
    });
    return () => { current = false; };
  }, [state.campaign]);
  const { screen } = state;
  const settings = useGameSettings();
  const soundEnabled = settings.soundEnabled;
  const root = useRef<HTMLDivElement>(null);
  const fullscreen = useGameFullscreen(root);
  const versusLive = screen.kind === 'versus' || screen.kind === 'versus-select';
  const versusSession = useMemo(() => (versusLive ? createVersusSession() : null), [versusLive]);
  useEffect(() => () => { versusSession?.dispose(); }, [versusSession]);
  useFlowDiagnostics(state);
  // The story knows which fight comes next. Its art warms up behind a cutscene
  // that has nothing left to download, so the launch finds it in place instead
  // of competing with the scene the player is watching.
  const storyStage = screen.kind === 'intro' ? firstStageId : screen.kind === 'cutscene' ? screen.stage : null;
  const warmTarget = storyStage ? upcomingFightStage(storyStage) : null;
  const warming = useRef<{ target: StageId; cancel: () => void } | null>(null);
  const warmNextFight = useCallback(() => {
    if (!warmTarget || warming.current?.target === warmTarget) return;
    warming.current?.cancel();
    warming.current = { target: warmTarget, cancel: warmUpcomingFight(warmTarget, arenas) };
  }, [warmTarget, arenas]);
  useEffect(() => {
    if (warmTarget) return;
    warming.current?.cancel();
    warming.current = null;
  }, [warmTarget]);
  useEffect(() => () => warming.current?.cancel(), []);
  const padActive = (screen.kind !== 'fight' && screen.kind !== 'versus' && screen.kind !== 'versus-select') || ('load' in screen && screen.load === 'error');
  const padKey = `${screen.kind}:${'token' in screen ? screen.token : ''}:${'stage' in screen ? screen.stage : ''}`;
  const padLayer = screen.kind === 'menu' ? 'menu' : screen.kind === 'dev' ? 'dev' : 'page';
  usePadNavigation(padActive, padKey, padLayer);
  const systemVisible =
    screen.kind !== 'cutscene' &&
    screen.kind !== 'settings' &&
    screen.kind !== 'versus-select' &&
    (screen.kind !== 'fight' || screen.paused || screen.load === 'error');
  return (
    <div className="game-root" id="game-root" ref={root}>
      {screen.kind === 'intro' || screen.kind === 'cutscene' ? (
        <CutsceneScreen screen={screen} soundEnabled={soundEnabled} dispatch={dispatch} onArtIdle={warmNextFight} />
      ) : screen.kind === 'versus' ? (
        <VersusScreen
          screen={screen}
          soundEnabled={soundEnabled}
          showHitboxes={settings.dev.showHitboxes}
          cameraEnabled={settings.dev.combatCameraEnabled}
          renderScale={renderScale}
          dispatch={dispatch}
          adapter={versusSession?.adapter}
          arenas={arenas}
        />
      ) : screen.kind === 'versus-select' ? (
        versusSession && (
          <VersusSelectScreen
            adapter={versusSession.adapter}
            arenas={arenas}
            random={random}
            onLaunch={launch => dispatch({
              type: 'versus-launch',
              lineup: launch.lineup,
              p2Controller: launch.p2Controller,
              arena: launch.arena,
            })}
            onExit={() => dispatch({ type: 'versus-exit' })}
          />
        )
      ) : screen.kind === 'fight' ? (
        <FightScreen
          screen={screen}
          soundEnabled={soundEnabled}
          showHitboxes={settings.dev.showHitboxes}
          cameraEnabled={settings.dev.combatCameraEnabled}
          difficulty={settings.difficulty}
          renderScale={renderScale}
          dispatch={dispatch}
        />
      ) : screen.kind === 'menu' ? (
        <MenuScreen screen={screen} dispatch={dispatch} savedChapter={state.campaign} />
      ) : screen.kind === 'dev' ? (
        <DevScreen dispatch={dispatch} />
      ) : screen.kind === 'settings' ? (
        <SettingsScreen dispatch={dispatch} fullscreen={fullscreen} />
      ) : (
        <CompletedScreen dispatch={dispatch} />
      )}
      {saveNotice && <CampaignSaveNotice result={saveNotice} />}
      {systemVisible && (
        <>
          {padActive && screen.kind !== 'intro' && (
            <p className="game-pad-status" id="game-pad-status" aria-live="polite" data-state="waiting" />
          )}
          {fullscreen.supported && <QuickFullscreen fullscreen={fullscreen} />}
        </>
      )}
    </div>
  );
}
