import '../fight/style.css';
import { i18n } from '../i18n/index.ts';
import { createFightApp } from '../fight/app.ts';
import { mountPractice, practiceCard, practiceDemo, practiceDemoToggle, practiceIntro, practiceNote } from '../fight/practice.ts';
import { fightShell } from '../fight/shell.ts';

const masthead = `  <header class="masthead" lang="ru"><a href="./index.html" class="wordmark">МЕСТЬ БОКСЁРА <span>II</span></a><span class="chapter">ТРЕНИРОВКА <i></i> КОРОТКИЕ УПРАЖНЕНИЯ</span><a href="./fight.html" class="prototype" data-i18n="practice:back">К БОЮ ↗</a></header>`;
const footer = `  <footer lang="ru"><span>ТРЕНИРОВКА ДЕЛАЕТ БОКСЁРА.</span><span>ЧЕСТНАЯ ПРОВЕРКА / 01</span></footer>`;

const page = document.getElementById('fight-page');
if (!page) throw new Error('Missing practice page');
page.classList.add('practice-page');
page.innerHTML = fightShell({
  masthead,
  intro: practiceIntro,
  arena: {
    label: 'Арена тренировочного упражнения',
    ariaKey: 'practice:aria.shell',
    canvasLabel: 'Тренировочное упражнение. Задание и управление в карточке рядом с ареной.',
    canvasAriaKey: 'practice:aria.canvas',
  },
  caption: `<span lang="ru">ТРЕНИРОВКА · ЧЕСТНАЯ ПРОВЕРКА</span>`,
  roundClock: `<div class="round-clock"><span id="timer">10</span><small id="round-note" data-i18n="practice:roundNote">ПОПЫТКА</small></div>`,
  liveState: 'Тренировка',
  afterArena: practiceCard,
  afterTouch: practiceNote,
  footer,
});

// The shared start control and load note belong to the lesson card: the entry
// state then shows the arena, the chosen exercise and the explicit start on one
// screen instead of an intro card over the fighters.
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

createFightApp({
  page: true,
  // This page owns the lesson harness; the game host never mounts it.
  practice: mountPractice,
  // Lessons keep the baseline view their poses and attempt frames were checked against.
  cameraEnabled: false,
  startLabel: i18n.t('practice:start'),
  onReady: () => { page.dataset.ready = 'true'; },
});
