import '../../src/fight/style.css';
import { createFightApp, type FightApp } from '../../src/fight/app.ts';
import { mountTraining } from '../../src/fight/training.ts';
import fightHtml from '../../fight.html?raw';

interface HostState {
  mounts: number;
  ready: number;
  errors: string[];
  results: string[];
  pauses: number;
  resumes: number;
  continues: number;
  retries: number;
  quits: number;
  sound: boolean;
}

interface HostApi {
  state: HostState;
  phase: () => string | null;
  audioEnabled: () => boolean | null;
  frames: () => number;
  mount: () => void;
  close: () => void;
  start: () => void;
  setSound: (enabled: boolean) => void;
  retryLoad: () => void;
}

const host = document.getElementById('fight-host')!;
const log = document.getElementById('host-log')!;
const state: HostState = {
  mounts: 0, ready: 0, errors: [], results: [], pauses: 0, resumes: 0, continues: 0, retries: 0, quits: 0, sound: true,
};
let app: FightApp | undefined;
let lastFrames = 0;

function note(message: string): void {
  log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${message}`;
}
function view(): HTMLElement {
  const parsed = new DOMParser().parseFromString(fightHtml, 'text/html');
  const main = parsed.querySelector<HTMLElement>('.fight-page')!;
  for (const selector of ['.masthead', '.instructions', 'footer']) main.querySelector(selector)?.remove();
  return main;
}
function close(): void {
  app?.close();
  lastFrames = app?.frames ?? lastFrames;
  app = undefined;
}
function mount(): void {
  close();
  host.replaceChildren(view());
  const root = host.querySelector<HTMLElement>('.fight-page')!;
  state.mounts++;
  app = createFightApp({
    root,
    page: new URLSearchParams(location.search).get('page') === '1',
    // The fixture mirrors the standalone fight page, which owns the DEV panel.
    training: mountTraining,
    difficulty: new URLSearchParams(location.search).get('difficulty') === 'warmup' ? 'warmup' : 'street',
    soundEnabled: state.sound,
    onReady() { state.ready++; note('ready'); app?.start(); },
    onError(message) { state.errors.push(message); note(`error ${message}`); },
    onPause() { state.pauses++; note('pause'); },
    onResume() { state.resumes++; note('resume'); },
    onResult(outcome) { state.results.push(outcome); note(`result ${outcome}`); },
    onContinue() { state.continues++; note('continue'); },
    onRetry() { state.retries++; note('retry'); mount(); },
    onQuit() { state.quits++; note('quit'); close(); },
  });
}
function setSound(enabled: boolean): void {
  state.sound = enabled;
  app?.setSound(enabled);
  note(`sound ${enabled ? 'on' : 'off'}`);
}

const api: HostApi = {
  state,
  phase: () => app?.phase ?? null,
  audioEnabled: () => app?.soundEnabled ?? null,
  frames: () => app?.frames ?? lastFrames,
  mount,
  close,
  start: () => app?.start(),
  setSound,
  retryLoad: () => { void app?.load(); },
};
(window as unknown as { fightHost: HostApi }).fightHost = api;

document.getElementById('host-start')!.addEventListener('click', () => app?.start());
document.getElementById('host-close')!.addEventListener('click', () => { close(); note('closed'); });
document.getElementById('host-mount')!.addEventListener('click', () => { mount(); note('mounted'); });
document.getElementById('host-retry-load')!.addEventListener('click', () => { void app?.load(); });
document.getElementById('host-sound')!.addEventListener('click', () => setSound(!state.sound));

mount();
