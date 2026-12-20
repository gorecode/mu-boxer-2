import '../fight/style.css';
import { i18n } from '../i18n/index.ts';
import { createFightApp } from '../fight/app.ts';
import { mountPractice, practiceCard, practiceDemo, practiceDemoToggle } from '../fight/practice.ts';
import { fightShell } from '../fight/shell.ts';
import { parsePracticeEntry, practiceExitHref } from '../game/navigation.ts';

// The page keeps its own entry context: the menu item receives focus back, the
// standalone fight page gets its own return. Direct visits and reloads go to
// the menu; no query string is used as a return URL. The fight entry also
// carries the explicit way home (#319): compact layouts hide the masthead
// wordmark, so the menu stays one action away next to «К бою».
const entry = parsePracticeEntry(location.search);
const exitHref = practiceExitHref(entry);
const exitKey = entry === 'fight' ? 'practice:exit.fight' : 'practice:exit.menu';
const menuHref = practiceExitHref(null);
const home = entry === 'fight' ? { href: menuHref, labelKey: 'practice:exit.menu' } : undefined;

const masthead = `  <header class="masthead" lang="ru"><a href="${menuHref}" class="wordmark">МЕСТЬ БОКСЁРА <span>II</span></a><span class="chapter">ПРАКТИКА <i></i> НЕПРЕРЫВНАЯ ТРЕНИРОВКА</span><a href="${exitHref}" class="prototype" data-practice-exit data-i18n="${exitKey}">ВЫХОД ↗</a></header>`;

const page = document.getElementById('fight-page');
if (!page) throw new Error('Missing practice page');
page.classList.add('practice-page');
page.innerHTML = fightShell({
  masthead,
  intro: '',
  arena: {
    label: 'Арена практического упражнения',
    ariaKey: 'practice:aria.shell',
    canvasLabel: 'Практическое упражнение. Задание в карточке рядом с ареной.',
    canvasAriaKey: 'practice:aria.canvas',
  },
  // The exercise has no clock or deadline; an empty middle slot keeps the HUD grid aligned.
  roundClock: `<div class="round-clock" aria-hidden="true"></div>`,
  afterArena: practiceCard({ href: exitHref, labelKey: exitKey, home }),
});

// The load control belongs to the lesson card: after a failed art load it
// retries the load, while a successful load starts the exercise by itself.
const begin = page.querySelector<HTMLElement>('#practice-begin');
for (const id of ['start', 'load-status']) {
  const node = page.querySelector<HTMLElement>(`#${id}`);
  if (begin && node) begin.append(node);
}

// The lesson example is a modal dialog over the whole page, so opening it never
// reflows the arena-card layout on any viewport. Its control floats over the
// arena corner instead of the card, keeping the card at its checked height.
page.querySelector('.arena-shell')?.insertAdjacentHTML('beforeend', practiceDemoToggle);
page.insertAdjacentHTML('beforeend', practiceDemo);

const app = createFightApp({
  page: true,
  // This page owns the lesson harness; the game host never mounts it.
  practice: mountPractice,
  arenaMode: 'practice',
  // Lessons keep the baseline view their poses and exchange frames were checked against.
  cameraEnabled: false,
  startLabelKey: 'practice:start',
  onReady: () => {
    page.dataset.ready = 'true';
    // Every entry and reload is a continuous session: the first exchange begins at once.
    if (app.phase === 'menu') app.start();
  },
});

// The pause layer covers the whole page, so the pause card keeps the same exits
// the masthead and the lesson card offer: picker, resume and exit stay
// reachable inside it on every viewport, by pointer and touch alike. The exits
// join the card's one action row (#1009), so they ride the card's bottom edge
// while the long setup scrolls. The fight entry repeats the home action (#319);
// the menu entry's exit is already home.
const pauseCard = page.querySelector<HTMLElement>('#pause-card');
const pauseActionRow = pauseCard?.querySelector<HTMLElement>('.pause-actions') ?? pauseCard;
if (pauseCard && !pauseCard.querySelector('[data-practice-exit]')) {
  const exit = document.createElement('a');
  exit.className = 'text-button';
  exit.href = exitHref;
  exit.dataset.practiceExit = '';
  exit.setAttribute('data-i18n', exitKey);
  exit.textContent = i18n.t(exitKey);
  pauseActionRow?.append(exit);
}
if (pauseCard && home && !pauseCard.querySelector('[data-practice-home]')) {
  const homeExit = document.createElement('a');
  homeExit.className = 'text-button';
  homeExit.href = home.href;
  homeExit.dataset.practiceHome = '';
  homeExit.setAttribute('data-i18n', home.labelKey);
  homeExit.textContent = i18n.t(home.labelKey);
  pauseActionRow?.append(homeExit);
}
