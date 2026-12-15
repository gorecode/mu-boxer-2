import { StrictMode, useEffect, useReducer, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { configure } from 'mobx';
import { I18nextProvider } from 'react-i18next';
import { createFlowState, reduceFlow } from '../../src/game/flow.ts';
import { stageById } from '../../src/game/route.ts';
import { CutsceneScreen } from '../../src/game/cutscene-screen.tsx';
import { i18n } from '../../src/i18n/index.ts';

configure({ enforceActions: 'always' });

/** Test shell around the real flow: menu, stubs and the ending are plain buttons, so a test can walk the route. */
function Harness() {
  const [state, dispatch] = useReducer((current: ReturnType<typeof createFlowState>, action: Parameters<typeof reduceFlow>[1]) => reduceFlow(current, action), undefined, createFlowState);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const { screen } = state;
  useEffect(() => {
    const body = document.body.dataset;
    body.screen = screen.kind;
    body.token = 'token' in screen ? String(screen.token) : '';
    body.stage = 'stage' in screen ? screen.stage : '';
    body.load = 'load' in screen ? screen.load : '';
    body.context = screen.kind === 'intro' ? screen.context : '';
    body.paused = 'paused' in screen ? String(screen.paused) : '';
  }, [screen]);
  const encounter = () => stageById(screen.kind === 'fight' || screen.kind === 'stub' ? screen.stage : 'prologue').encounter?.opponent;
  let content;
  if (screen.kind === 'intro' || screen.kind === 'cutscene') {
    content = <CutsceneScreen screen={screen} soundEnabled={soundEnabled} dispatch={dispatch} />;
  } else if (screen.kind === 'menu') {
    content = (
      <main id="menu">
        <h1>МЕСТЬ БОКСЁРА II</h1>
        <button id="new-game" onClick={() => dispatch({ type: 'new-game' })}>Начать игру</button>
        <button id="backstory" onClick={() => dispatch({ type: 'backstory' })}>Предыстория</button>
      </main>
    );
  } else if (screen.kind === 'fight') {
    const token = screen.token;
    content = (
      <main id="fight-stub">
        <p>БОЙ: {encounter()}</p>
        <button id="fight-win" onClick={() => { dispatch({ type: 'stage-ready', token }); dispatch({ type: 'fight-result', token, outcome: 'win' }); dispatch({ type: 'fight-continue', token }); }}>Победа</button>
        <button id="fight-lose" onClick={() => { dispatch({ type: 'stage-ready', token }); dispatch({ type: 'fight-result', token, outcome: 'loss' }); dispatch({ type: 'fight-retry', token }); }}>Поражение</button>
      </main>
    );
  } else if (screen.kind === 'stub') {
    content = (
      <main id="stub">
        <p>ЗАГЛУШКА: {encounter()}</p>
        <button id="stub-continue" onClick={() => dispatch({ type: 'stub-continue' })}>Дальше</button>
        <button id="stub-back-to-menu" onClick={() => dispatch({ type: 'back-to-menu' })}>В меню</button>
      </main>
    );
  } else {
    content = (
      <main id="completed">
        <p>ПРОХОЖДЕНИЕ ЗАВЕРШЕНО</p>
        <button id="back-to-menu" onClick={() => dispatch({ type: 'back-to-menu' })}>В меню</button>
      </main>
    );
  }
  return (
    <>
      <header className="fixture-header">
        <button id="sound" aria-pressed={soundEnabled} onClick={() => setSoundEnabled(enabled => !enabled)}>
          ЗВУК {soundEnabled ? 'ВКЛ' : 'ВЫКЛ'}
        </button>
        {screen.kind === 'cutscene' && (
          <button id="fixture-end-scene" onClick={() => dispatch({ type: 'scene-end', token: screen.token })}>
            [тест] завершить сцену
          </button>
        )}
      </header>
      {content}
    </>
  );
}

createRoot(document.getElementById('app')!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <Harness />
    </I18nextProvider>
  </StrictMode>,
);
