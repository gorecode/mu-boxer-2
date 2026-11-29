import { useEffect, useReducer } from 'react';
import { stageById, stubMessage, type StageId } from './route.ts';
import { createFlowState, reduceFlow, type FlowAction } from './flow.ts';
import { CutsceneScreen } from './cutscene-screen.tsx';
import { FightScreen } from './fight-screen.tsx';
import { pad, padStatusText } from '../input/gamepad.ts';
import { createPadNavigation, visibleFocusables } from '../input/pad-nav.ts';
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
        const hint = snapshot.status === 'ready'
          ? ' · СТРЕЛКИ — ВЫБОР · SOUTH — ПОДТВЕРДИТЬ · EAST — НАЗАД'
          : '';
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

const Header = ({ soundEnabled, dispatch }: { soundEnabled: boolean; dispatch: Dispatch }) => (
  <header className="game-header">
    <span className="game-wordmark">
      МЕСТЬ БОКСЁРА <span>II</span>
    </span>
    <button
      className="text-button game-sound"
      id="game-sound"
      aria-pressed={soundEnabled}
      onClick={() => dispatch({ type: 'set-sound', enabled: !soundEnabled })}
    >
      ЗВУК {soundEnabled ? 'ВКЛ' : 'ВЫКЛ'}
    </button>
  </header>
);

const MenuScreen = ({ dispatch }: { dispatch: Dispatch }) => (
  <main className="game-menu" id="menu">
    <img className="game-menu-art" src={menuArt} alt="" />
    <div className="game-menu-scrim" />
    <div className="game-menu-card">
      <p className="eyebrow">МОСКВА. ДО ТУРНИРА — ОДИН ДЕНЬ</p>
      <p className="game-menu-title">
        МЕСТЬ БОКСЁРА <span>II</span>
      </p>
      <div className="game-menu-actions">
        <button className="primary" id="new-game" data-pad-default onClick={() => dispatch({ type: 'new-game' })}>
          Начать игру
        </button>
        <button className="text-button" id="watch-intro" onClick={() => dispatch({ type: 'watch-intro' })}>
          Посмотреть интро
        </button>
      </div>
    </div>
  </main>
);

const StubScreen = ({ screen, dispatch }: { screen: { stage: StageId }; dispatch: Dispatch }) => (
  <main className="game-stub" id="stub">
    <p className="eyebrow">БОЙ ПОКА ЕЩЁ ВПЕРЕДИ</p>
    <p className="game-stub-name" id="stub-opponent">
      {stageById(screen.stage).encounter?.opponent}
    </p>
    <p className="game-stub-text" id="stub-text">
      {stubMessage(screen.stage)}
    </p>
    <button className="primary" id="stub-continue" data-pad-default onClick={() => dispatch({ type: 'stub-continue' })}>
      Продолжить историю
    </button>
  </main>
);

const CompletedScreen = ({ dispatch }: { dispatch: Dispatch }) => (
  <main className="game-completed" id="completed">
    <p className="eyebrow">ИСТОРИЯ ПРОЙДЕНА</p>
    <button className="primary" id="back-to-menu" data-pad-default onClick={() => dispatch({ type: 'back-to-menu' })}>
      В главное меню
    </button>
  </main>
);

/**
 * The game page shell: intro → menu → story stages → completed. Screens mount
 * per flow state; the menu, stub and completed screens need no adapter. The
 * page starts a fresh intro on every load and ignores the stand's `#scene=`
 * links: only this shell moves the story.
 */
export function GameApp() {
  const [state, dispatch] = useReducer(reduceFlow, undefined, createFlowState);
  const { screen, soundEnabled } = state;
  useFlowDiagnostics(state);
  const padActive = screen.kind !== 'fight' || screen.load === 'error';
  const padKey = `${screen.kind}:${'token' in screen ? screen.token : ''}:${'stage' in screen ? screen.stage : ''}`;
  usePadNavigation(padActive, padKey);
  return (
    <>
      <Header soundEnabled={soundEnabled} dispatch={dispatch} />
      {padActive && (
        <p className="game-pad-status" id="game-pad-status" aria-live="polite" data-state="waiting">
          ГЕЙМПАД НЕ ВИДЕН · НАЖМИ КНОПКУ НА КОНТРОЛЛЕРЕ
        </p>
      )}
      {screen.kind === 'intro' || screen.kind === 'cutscene' ? (
        <CutsceneScreen screen={screen} soundEnabled={soundEnabled} dispatch={dispatch} />
      ) : screen.kind === 'fight' ? (
        <FightScreen screen={screen} soundEnabled={soundEnabled} dispatch={dispatch} />
      ) : screen.kind === 'menu' ? (
        <MenuScreen dispatch={dispatch} />
      ) : screen.kind === 'stub' ? (
        <StubScreen screen={screen} dispatch={dispatch} />
      ) : (
        <CompletedScreen dispatch={dispatch} />
      )}
    </>
  );
}
