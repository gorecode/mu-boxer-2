import '../../src/fight/style.css';
import { i18n } from '../../src/i18n/index.ts';
import { createFightApp, type FightApp } from '../../src/fight/app.ts';
import { mountPractice, practiceCard, practiceDemo, practiceDemoToggle } from '../../src/fight/practice.ts';
import { fightShell } from '../../src/fight/shell.ts';
import { installProofNames, proofRegistry, SCOUT_ID } from './proof-fighters.ts';

/**
 * The registration-proof practice host (#517): the real practice harness —
 * the same `mountPractice` the practice page mounts — on an app driven by the
 * proof registry. The seat pickers, lesson eligibility and the dummy recipes
 * derive from the passed registry; nothing here is curated per fixture.
 */

installProofNames();
i18n.changeLanguage('ru');

const params = new URLSearchParams(location.search);
const registry = proofRegistry(params.get('walk') === '1' ? 'walk' : 'idle');
const page = document.getElementById('fight-page')!;
const log = document.getElementById('host-log')!;

function note(message: string): void {
  log.textContent = `${log.textContent ? `${log.textContent}\n` : ''}${message}`;
}

page.classList.add('practice-page');
page.innerHTML = fightShell({
  masthead: '',
  intro: '',
  arena: {
    label: 'Арена практического упражнения',
    ariaKey: 'practice:aria.shell',
    canvasLabel: 'Практическое упражнение. Задание в карточке рядом с ареной.',
    canvasAriaKey: 'practice:aria.canvas',
  },
  roundClock: `<div class="round-clock" aria-hidden="true"></div>`,
  afterArena: practiceCard({ href: '#', labelKey: 'practice:exit.menu', home: undefined }),
});
page.querySelector('.arena-shell')?.insertAdjacentHTML('beforeend', practiceDemoToggle);
page.insertAdjacentHTML('beforeend', practiceDemo);

const begin = page.querySelector<HTMLElement>('#practice-begin');
for (const id of ['start', 'load-status']) {
  const node = page.querySelector<HTMLElement>(`#${id}`);
  if (begin && node) begin.append(node);
}

const app: FightApp = createFightApp({
  root: page,
  page: true,
  // The real harness mount; the app hands it the proof registry (#517).
  practice: mountPractice,
  cameraEnabled: false,
  startLabelKey: 'practice:start',
  fighters: registry,
  // The proof lesson: the walk-variant registry keeps the walk-capable scout.
  difficulty: 'street',
  renderScale: Number(params.get('renderScale')) || 0.25,
  soundEnabled: false,
  onReady() {
    page.dataset.ready = 'true';
    note('ready');
    app.start();
  },
  onError(message) { note(`error ${message}`); },
});
void SCOUT_ID;

const api = {
  pickFree: (group: 'player' | 'dummy' | 'mode', value: string): void => {
    page.querySelector<HTMLElement>(`#practice-free-setup`)?.classList.remove('hidden');
    const button = page.querySelector<HTMLButtonElement>(`#practice-free-setup [data-${group}="${value}"]`);
    button?.click();
  },
  openPause: (): void => page.querySelector<HTMLButtonElement>('#pause')?.click(),
  playerPick: (): string => document.querySelector<HTMLButtonElement>('#practice-free-setup [data-player].selected')?.dataset.player ?? '',
  freePlayer: (): string => document.querySelector('#practice-free-setup')?.getAttribute('data-free-player') ?? '',
  arenaData: (name: string): string => page.querySelector<HTMLElement>('#arena')?.getAttribute(`data-${name}`) ?? '',
  hudName: (seat: 'left' | 'right'): string => page.querySelector(`.fighter-hud.${seat === 'left' ? 'player' : 'worker'}-hud strong`)?.textContent ?? '',
  seatOptions: (): string[] => [...page.querySelectorAll<HTMLButtonElement>('#practice-free-setup [data-player]')].map(b => b.dataset.player ?? ''),
};
(window as unknown as { proofPractice: typeof api }).proofPractice = api;
