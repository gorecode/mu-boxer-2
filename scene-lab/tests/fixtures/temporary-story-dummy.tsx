import '../../src/fight/style.css';
import '../../src/game/style.css';
import { createElement, useEffect, useReducer } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '../../src/i18n/index.ts';
import { FightScreen } from '../../src/game/fight-screen.tsx';
import type { FlowAction, FightScreen as FightState } from '../../src/game/flow.ts';
import type { Stage } from '../../src/game/route.ts';

/**
 * The legacy temporary Story stand-in contract (#791, #876): mounts the real
 * production `FightScreen` on an explicit `temporary: true` story-dummy
 * encounter after every authored chapter became a real fight. The fixture
 * preserves the label, retry, art-load and placeholder mechanics for the
 * `story-dummy` descriptor without keeping a placeholder in the shipped route.
 */
const params = new URLSearchParams(location.search);
const locale = params.get('lang') === 'en' ? 'en' : 'ru';
i18n.changeLanguage(locale);
localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'bandit' }));

const stage: Stage = {
  id: 'bandit',
  scene: 'bandit',
  encounter: {
    kind: 'fight', opponent: 'Бандит', character: 'story-dummy',
    arena: 'mfc-manager-office', temporary: true,
  },
  next: 'epilogue',
};

const initialScreen: FightState = {
  kind: 'fight', stage: stage.id, token: 1, load: 'loading', paused: false, result: null,
};

interface FixtureState {
  screen: FightState;
  menu: boolean;
  done: boolean;
}

type FixtureAction = FlowAction | { type: 'start' };

function reduce(state: FixtureState, action: FixtureAction): FixtureState {
  const screen = state.screen;
  switch (action.type) {
    case 'start':
      return state.menu ? { ...state, menu: false, screen: initialScreen } : state;
    case 'stage-ready':
      return screen.token === action.token && screen.load === 'loading'
        ? { ...state, screen: { ...screen, load: 'ready' } } : state;
    case 'stage-error':
      return screen.token === action.token
        ? { ...state, screen: { ...screen, load: 'error', paused: false } } : state;
    case 'stage-retry':
      return screen.load === 'error'
        ? { ...state, screen: { ...screen, token: screen.token + 1, load: 'loading', paused: false, result: null } } : state;
    case 'stage-pause':
      return screen.token === action.token && screen.load === 'ready' && !screen.paused && screen.result === null
        ? { ...state, screen: { ...screen, paused: true } } : state;
    case 'stage-resume':
      return screen.token === action.token && screen.paused
        ? { ...state, screen: { ...screen, paused: false } } : state;
    case 'fight-result':
      return screen.token === action.token && screen.load === 'ready' && !screen.paused && screen.result === null
        ? { ...state, screen: { ...screen, result: action.outcome } } : state;
    case 'fight-retry':
      return screen.token === action.token && screen.load === 'ready' && !screen.paused
        && (screen.result === 'loss' || screen.result === 'draw')
        ? { ...state, screen: { ...screen, token: screen.token + 1, load: 'loading', paused: false, result: null } } : state;
    case 'fight-continue':
      return screen.token === action.token && screen.result === 'win'
        ? { ...state, done: true } : state;
    case 'quit-to-menu':
      return screen.token === action.token
        ? { ...state, menu: true, done: false, screen: initialScreen } : state;
    default:
      return state;
  }
}

function App() {
  const [state, dispatch] = useReducer(reduce, {
    screen: initialScreen, menu: true, done: false,
  });
  useEffect(() => {
    const body = document.body;
    body.dataset.screen = state.menu ? 'menu' : 'fight';
    body.dataset.stage = stage.id;
    body.dataset.load = state.menu ? '' : state.screen.load;
    body.dataset.result = state.menu ? '' : state.screen.result ?? '';
    body.dataset.token = String(state.screen.token);
    body.dataset.arena = 'mfc-manager-office';
    body.dataset.opponent = 'Бандит';
    body.dataset.temporary = state.menu ? '' : 'true';
  }, [state]);
  if (state.menu) {
    return createElement('main', { id: 'menu' }, createElement(
      'button',
      { id: 'continue', type: 'button', onClick: () => dispatch({ type: 'start' }) },
      locale === 'en' ? 'Continue' : 'Продолжить',
    ));
  }
  if (state.done) {
    return createElement('div', { id: 'game-scene', 'data-scene': 'epilogue', 'data-load': 'ready' });
  }
  return createElement(I18nextProvider, { i18n }, createElement(FightScreen, {
    screen: state.screen,
    stage,
    soundEnabled: false,
    showHitboxes: false,
    cameraEnabled: params.get('camera') === '1',
    difficulty: 'warmup',
    renderScale: params.get('renderScale') === '0.25' ? 0.25 : 1,
    dispatch: (action: FlowAction) => dispatch(action),
  }));
}

createRoot(document.getElementById('game-root')!).render(createElement(App));
