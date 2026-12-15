import '../../src/fight/style.css';
import '../../src/game/style.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '../../src/i18n/index.ts';
import { FightScreen } from '../../src/game/fight-screen.tsx';
import type { FlowAction, FightScreen as FightState } from '../../src/game/flow.ts';
import { stageArena, stageById, type Stage } from '../../src/game/route.ts';

/**
 * The #786 story-binding host: the real `FightScreen` the game page mounts,
 * given the shipped `service` stage upgraded from its stub encounter to a
 * real fight with a known registered opponent. The arena is not restated
 * here: the upgraded encounter carries the same authored `dressing-room` id
 * the shipped route entry declares, and no catalog override is passed, so the
 * production catalog and its shared loader serve the fight.
 */

i18n.changeLanguage('ru');

const shipped = stageById('service');
const stage: Stage = {
  ...shipped,
  encounter: { kind: 'fight', opponent: 'Рабочий', character: 'worker', arena: stageArena(shipped)! },
};
const log = document.getElementById('host-log')!;
const root = createRoot(document.getElementById('game-root')!);

function note(message: string): void {
  log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${message}`;
}

/** Minimal flow reply: a retry remounts the host on a fresh launch token, like the game flow does. */
let screen: FightState = { kind: 'fight', stage: stage.id, token: 1, load: 'loading', paused: false, result: null };

function render(): void {
  root.render(createElement(I18nextProvider, { i18n }, createElement(FightScreen, {
    screen,
    stage,
    soundEnabled: false,
    showHitboxes: false,
    cameraEnabled: true,
    difficulty: 'street',
    renderScale: Number(new URLSearchParams(location.search).get('renderScale')) || 0.25,
    dispatch,
  })));
}

function dispatch(action: FlowAction): void {
  if (action.type === 'stage-ready') note('ready');
  if (action.type === 'stage-error') {
    note('stage error');
    screen = { ...screen, load: 'error' };
    render();
  }
  if (action.type === 'stage-retry') {
    screen = { ...screen, token: screen.token + 1, load: 'loading', result: null, paused: false };
    render();
  }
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
(window as unknown as { dressingRoomStory: typeof api }).dressingRoomStory = api;
