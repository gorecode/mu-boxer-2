import '../../src/fight/style.css';
import '../../src/game/style.css';
import { createElement, useReducer } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '../../src/i18n/index.ts';
import { FightScreen } from '../../src/game/fight-screen.tsx';
import type { FlowAction, FightScreen as FightState } from '../../src/game/flow.ts';
import { fightArena, stageById, type Stage } from '../../src/game/route.ts';

/**
 * Public-services queue story-host proof (#787): while the shipped `queue`
 * encounter is still a stub, this fixture upgrades only its encounter kind and
 * registered opponent. The arena still comes from the authored route entry
 * through the production `FightScreen` binding, resolved by the shipped
 * catalog and loader.
 */
const params = new URLSearchParams(location.search);
i18n.changeLanguage(params.get('lang') === 'en' ? 'en' : 'ru');

const authored = stageById('queue');
const stage: Stage = {
  id: authored.id,
  scene: authored.scene,
  encounter: {
    kind: 'fight',
    opponent: 'Участковый',
    character: 'officer',
    arena: fightArena(authored.id),
  },
  next: authored.next,
};

const initial: FightState = { kind: 'fight', stage: stage.id, token: 1, load: 'loading', paused: false, result: null };

function reducer(screen: FightState, action: FlowAction): FightState {
  switch (action.type) {
    case 'stage-ready':
      return screen.token === action.token && screen.load === 'loading' ? { ...screen, load: 'ready' } : screen;
    case 'stage-error':
      return screen.token === action.token ? { ...screen, load: 'error', paused: false } : screen;
    case 'stage-retry':
      return screen.load === 'error'
        ? { ...screen, token: screen.token + 1, load: 'loading', paused: false, result: null }
        : screen;
    case 'stage-pause':
      return screen.token === action.token && screen.load === 'ready' && !screen.paused && screen.result === null
        ? { ...screen, paused: true } : screen;
    case 'stage-resume':
      return screen.token === action.token && screen.paused ? { ...screen, paused: false } : screen;
    case 'fight-result':
      return screen.token === action.token && screen.load === 'ready' && !screen.paused && screen.result === null
        ? { ...screen, result: action.outcome } : screen;
    case 'fight-retry':
      return screen.token === action.token && screen.load === 'ready' && !screen.paused
        && (screen.result === 'loss' || screen.result === 'draw')
        ? { ...screen, token: screen.token + 1, load: 'loading', paused: false, result: null }
        : screen;
    case 'fight-continue':
    case 'quit-to-menu':
      return screen;
    default:
      return screen;
  }
}

function App() {
  const [screen, dispatch] = useReducer(reducer, initial);
  return createElement(I18nextProvider, { i18n }, createElement(FightScreen, {
    screen,
    stage,
    soundEnabled: false,
    showHitboxes: false,
    cameraEnabled: params.get('camera') !== '0',
    difficulty: params.get('difficulty') === 'street' ? 'street' : 'warmup',
    renderScale: params.get('renderScale') === '0.25' ? 0.25 : 1,
    dispatch,
  }));
}

createRoot(document.getElementById('game-root')!).render(createElement(App));

const api = {
  /** The upgraded stage the host resolved, and the identities its encounter names. */
  stage: (): { id: string; character: string | null; arena: string | null } => ({
    id: stage.id,
    character: stage.encounter?.kind === 'fight' ? stage.encounter.character : null,
    arena: stage.encounter?.kind === 'fight' ? stage.encounter.arena : null,
  }),
};
(window as unknown as { queueStory: typeof api }).queueStory = api;
