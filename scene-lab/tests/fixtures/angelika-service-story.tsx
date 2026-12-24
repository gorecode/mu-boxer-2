import '../../src/fight/style.css';
import '../../src/game/style.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '../../src/i18n/index.ts';
import { FightScreen } from '../../src/game/fight-screen.tsx';
import type { FlowAction, FightScreen as FightState } from '../../src/game/flow.ts';
import { stageById } from '../../src/game/route.ts';

/**
 * The released service Story host (#1090): the real `FightScreen` the game
 * page mounts, given the shipped `service` stage exactly as authored. The
 * `angelika` opponent, `dressing-room` arena and production catalog resolve
 * from the route data alone with no local upgrade or override.
 */
const params = new URLSearchParams(location.search);
i18n.changeLanguage(params.get('lang') === 'en' ? 'en' : 'ru');

const stage = stageById('service');
const log = document.getElementById('host-log');
const root = createRoot(document.getElementById('game-root')!);

function note(message: string): void {
  if (log) log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${message}`;
}

function render(): void {
  let screen: FightState = { kind: 'fight', stage: stage.id, token: 1, load: 'loading', paused: false, result: null };
  const dispatch = (action: FlowAction): void => {
    if (action.type === 'stage-ready') { note('ready'); screen = { ...screen, load: 'ready' }; }
    if (action.type === 'stage-error') { note('stage error'); screen = { ...screen, load: 'error' }; }
    if (action.type === 'stage-retry') { screen = { ...screen, token: screen.token + 1, load: 'loading', result: null, paused: false }; }
    if (action.type === 'fight-retry' || action.type === 'stage-pause' || action.type === 'stage-resume' || action.type === 'fight-result') {
      // The smoke watches the live policy before any result.
      note(action.type);
    }
  };
  root.render(createElement(I18nextProvider, { i18n }, createElement(FightScreen, {
    screen,
    stage,
    soundEnabled: false,
    showHitboxes: false,
    cameraEnabled: true,
    difficulty: params.get('difficulty') === 'warmup' ? 'warmup' : 'street',
    renderScale: Number(params.get('renderScale')) || 0.25,
    dispatch,
  })));
}

render();

const arena = (): HTMLElement | null => document.querySelector<HTMLElement>('#arena');
const api = {
  /** The upgraded stage the host resolved, and the identities its encounter names. */
  stage: (): { id: string; character: string | null; arena: string | null } => ({
    id: stage.id,
    character: stage.encounter?.kind === 'fight' ? stage.encounter.character : null,
    arena: stage.encounter?.kind === 'fight' ? stage.encounter.arena : null,
  }),
  arenaData: (name: string): string => arena()?.getAttribute(`data-${name}`) ?? '',
  hudName: (seat: 'left' | 'right'): string =>
    document.querySelector(`.fighter-hud.${seat === 'left' ? 'player' : 'worker'}-hud strong`)?.textContent ?? '',
};
(window as unknown as { angelikaServiceStory: typeof api }).angelikaServiceStory = api;
