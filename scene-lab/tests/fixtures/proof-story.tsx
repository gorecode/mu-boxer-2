import '../../src/fight/style.css';
import '../../src/game/style.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { i18n } from '../../src/i18n/index.ts';
import { FightScreen } from '../../src/game/fight-screen.tsx';
import type { FlowAction, FightScreen as FightState } from '../../src/game/flow.ts';
import type { Stage } from '../../src/game/route.ts';
import { installProofNames, proofRegistry, SCOUT_ID } from './proof-fighters.ts';

/**
 * The registration-proof story host (#560): the real `FightScreen` the game
 * page mounts, given one authored stage definition whose fight encounter names
 * the test-only scout. The opponent resolves through `fightOpponent(stage)` —
 * the same story-data path the shipped route table uses — and the app receives
 * the proof registry, so seat identity, labels and drawing all follow it.
 */

installProofNames();
i18n.changeLanguage('ru');

const params = new URLSearchParams(location.search);
const stage: Stage = {
  id: 'precinct',
  scene: 'precinct',
  encounter: { kind: 'fight', opponent: 'Разведчик', character: SCOUT_ID, arena: 'courtyard' },
  next: null,
};
const screen: FightState = { kind: 'fight', stage: stage.id, token: 1, load: 'loading', paused: false, result: null };
const registry = proofRegistry(params.get('walk') === '1' ? 'walk' : 'idle');
const log = document.getElementById('host-log')!;

function note(message: string): void {
  log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${message}`;
}

function dispatch(action: FlowAction): void {
  if (action.type === 'stage-ready') note('ready');
  if (action.type === 'stage-error') note('stage error');
}

const root = createRoot(document.getElementById('game-root')!);
root.render(createElement(I18nextProvider, { i18n }, createElement(FightScreen, {
  screen,
  stage,
  fighters: registry,
  soundEnabled: false,
  showHitboxes: false,
  cameraEnabled: false,
  difficulty: 'street',
  renderScale: Number(params.get('renderScale')) || 0.25,
  dispatch,
})));

const arena = (): HTMLElement | null => document.querySelector<HTMLElement>('#arena');
const api = {
  /** The authored stage the host resolved, and the seat identity its encounter names. */
  stage: (): { id: string; character: string | null } => ({
    id: stage.id,
    character: stage.encounter?.kind === 'fight' ? stage.encounter.character : null,
  }),
  arenaData: (name: string): string => arena()?.getAttribute(`data-${name}`) ?? '',
  hudName: (seat: 'left' | 'right'): string =>
    document.querySelector(`.fighter-hud.${seat === 'left' ? 'player' : 'worker'}-hud strong`)?.textContent ?? '',
};
(window as unknown as { proofStory: typeof api }).proofStory = api;
