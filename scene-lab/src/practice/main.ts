import '../fight/style.css';
import { i18n } from '../i18n/index.ts';
import { createFightApp } from '../fight/app.ts';
import { mountPractice, practiceCard, practiceDemo, practiceDemoToggle, practiceIntro, practiceNote } from '../fight/practice.ts';
import { fightShell } from '../fight/shell.ts';
import { parsePracticeEntry, practiceExitHref } from '../game/navigation.ts';

// The page keeps its own entry context: the menu item receives focus back, the
// standalone fight page gets its own return. Direct visits and reloads go to
// the menu; no query string is used as a return URL.
const entry = parsePracticeEntry(location.search);
const exitHref = practiceExitHref(entry);
const exitKey = entry === 'fight' ? 'practice:exit.fight' : 'practice:exit.menu';
const menuHref = practiceExitHref(null);

const masthead = `  <header class="masthead" lang="ru"><a href="${menuHref}" class="wordmark">МЕСТЬ БОКСЁРА <span>II</span></a><span class="chapter">ПРАКТИКА <i></i> НЕПРЕРЫВНАЯ ТРЕНИРОВКА</span><a href="${exitHref}" class="prototype" data-practice-exit data-i18n="${exitKey}">ВЫХОД ↗</a></header>`;
const footer = `  <footer lang="ru"><span>ПРАКТИКА ДЕЛАЕТ БОКСЁРА.</span><span>НЕПРЕРЫВНЫЙ РЕЖИМ / 01</span></footer>`;

const page = document.getElementById('fight-page');
if (!page) throw new Error('Missing practice page');
page.classList.add('practice-page');
page.innerHTML = fightShell({
  masthead,
  intro: practiceIntro,
  arena: {
    label: 'Арена практического упражнения',
    ariaKey: 'practice:aria.shell',
    canvasLabel: 'Практическое упражнение. Задание и управление в карточке рядом с ареной.',
    canvasAriaKey: 'practice:aria.canvas',
  },
  caption: `<span lang="ru">ПРАКТИКА · НЕПРЕРЫВНЫЙ РЕЖИМ</span>`,
  roundClock: `<div class="round-clock"><small id="round-note" data-i18n="practice:roundNote">ТРЕНИРОВКА</small></div>`,
  liveState: 'Практика',
  afterArena: practiceCard({ href: exitHref, labelKey: exitKey }),
  afterTouch: practiceNote,
  footer,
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
  // Lessons keep the baseline view their poses and exchange frames were checked against.
  cameraEnabled: false,
  startLabel: i18n.t('practice:start'),
  onReady: () => {
    page.dataset.ready = 'true';
    // Every entry and reload is a continuous session: the first exchange begins at once.
    if (app.phase === 'menu') app.start();
  },
});
