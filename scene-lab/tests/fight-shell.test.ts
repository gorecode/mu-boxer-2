import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fightHost, fightIntro, fightShell } from '../src/fight/shell.ts';
import { trainingPanelMarkup } from '../src/fight/training.ts';
import { practiceCard, practiceDemo, practiceDemoToggle, practiceIntro, practiceNote } from '../src/fight/practice-markup.ts';

const root = path.join(import.meta.dirname, '..');
const ids = (markup: string): string[] => [...markup.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
const duplicates = (markup: string): string[] => {
  const all = ids(markup);
  return all.filter((id, index) => all.indexOf(id) !== index);
};

// The three production hosts compose the same shell; only these options differ.
const fight = fightShell({ ...fightHost(), intro: fightIntro, beforeTouch: trainingPanelMarkup() });
const game = fightShell({ ...fightHost(), intro: fightIntro });
const practice = fightShell({
  masthead: '<header class="masthead"></header>',
  intro: practiceIntro,
  arena: { label: 'Арена практического упражнения', ariaKey: 'practice:aria.shell', canvasLabel: 'Практическое упражнение.' },
  caption: '<span lang="ru">ТРЕНИРОВКА · ЧЕСТНАЯ ПРОВЕРКА</span>',
  roundClock: '<div class="round-clock"><small id="round-note" data-i18n="practice:roundNote">ТРЕНИРОВКА</small></div>',
  liveState: 'Тренировка',
  afterArena: practiceCard({ href: './index.html?focus=practice', labelKey: 'practice:exit.menu' }),
  afterTouch: practiceNote,
  footer: '<footer></footer>',
});

// Arena, HUD, pause and shared controls that every host must get from one source.
const sharedIds = [
  'arena', 'callout', 'fight-hint', 'fight-lang-en', 'fight-lang-ru', 'finish-fade', 'fullscreen',
  'gamepad-layout', 'gamepad-panel', 'gamepad-state', 'guard-state', 'intro-card', 'intro-copy', 'ko-callout',
  'load-status', 'overlay', 'pause', 'pause-card', 'pause-restart', 'player-guard', 'player-guard-value',
  'player-health', 'player-hp', 'player-technique', 'resume', 'sound', 'start', 'state-label', 'timer',
  'worker-guard', 'worker-guard-value', 'worker-health', 'worker-hp', 'worker-state', 'worker-tell',
];

test('the shared arena, HUD and pause skeleton is identical in the three hosts', () => {
  for (const [name, markup] of [['fight', fight], ['practice', practice], ['game', game]] as const) {
    assert.deepEqual(duplicates(markup), [], `${name} shell repeats an id`);
    const present = new Set(ids(markup));
    // Continuous practice has no round clock or timeout counter.
    const expected = name === 'practice' ? sharedIds.filter(id => id !== 'timer') : sharedIds;
    for (const id of expected) assert.ok(present.has(id), `${name} shell is missing #${id}`);
  }
  assert.deepEqual(
    ids(fight).filter(id => !sharedIds.includes(id) && !ids(game).includes(id)).sort(),
    [
      'edit-attack', 'edit-bottom', 'edit-defaults', 'edit-duration', 'edit-export', 'edit-import',
      'edit-import-file', 'edit-left', 'edit-phase', 'edit-pose', 'edit-preview', 'edit-redo', 'edit-right',
      'edit-top', 'edit-undo', 'training-dummy', 'training-export', 'training-freeze', 'training-health',
      'training-import', 'training-import-file', 'training-load', 'training-panel', 'training-save',
      'training-speed', 'training-stats', 'training-status', 'training-step',
    ],
    'only the fight page adds the DEV training editor',
  );
});

test('the fight host keeps its guide, result and pause actions; the game drops the page chrome', () => {
  const fightIds = new Set(ids(fight)), gameIds = new Set(ids(game));
  for (const id of ['guide-card', 'result-card', 'pause-guide', 'load-quit', 'training-mode', 'hitboxes']) {
    assert.ok(fightIds.has(id) && gameIds.has(id), `fight host element #${id}`);
  }
  for (const id of ['fight-export', 'fight-export-status']) {
    assert.ok(!fightIds.has(id) && !gameIds.has(id), `the fight hosts have no #${id}`);
  }
  assert.ok(!fight.includes('СКАЧАТЬ БОЙ') && !game.includes('СКАЧАТЬ БОЙ'), 'no export label in the shared pause card');
  assert.ok(!gameIds.has('training-panel'), 'the game host must not render the DEV editor');
  assert.ok(!game.includes('class="instructions"'), 'the game host must not render the page instructions');
  assert.ok(!game.includes('class="masthead"') && !game.includes('<footer'), 'the game host has no page chrome');
});

test('practice keeps its lesson card and never gets fight-only or DEV sections', () => {
  const practiceIds = new Set(ids(practice));
  for (const id of ['practice-card', 'practice-lesson', 'practice-reason', 'practice-tally', 'practice-goal-toggle', 'round-note', 'practice-steps']) {
    assert.ok(practiceIds.has(id), `practice element #${id}`);
  }
  for (const id of ['practice-retry', 'practice-next', 'practice-timer']) assert.ok(!practiceIds.has(id), `practice must not render #${id}`);
  for (const id of ['guide-card', 'result-card', 'pause-guide', 'fight-export', 'training-panel', 'training-mode', 'hitboxes', 'load-quit']) {
    assert.ok(!practiceIds.has(id), `practice must not render #${id}`);
  }
  assert.ok(!practice.includes('class="instructions"'), 'practice has no fight instructions');
  assert.ok(practice.includes('class="practice-note"'), 'practice keeps its own note');
  assert.ok(!practice.includes('aria-describedby="block-help"'), 'practice has no block-help target');
});

test('the lesson example has its own control over the arena and a dialog outside the shell flow', () => {
  const toggleIds = ids(practiceDemoToggle);
  assert.deepEqual(toggleIds, ['practice-demo-toggle'], 'the example control is a single button');
  assert.ok(practiceDemoToggle.includes('aria-controls="practice-demo"'), 'the control targets the dialog');
  const demoIds = ids(practiceDemo);
  assert.deepEqual(duplicates(practiceDemo), [], 'the example dialog repeats an id');
  for (const id of ['practice-demo', 'practice-demo-title', 'practice-demo-canvas', 'practice-demo-command', 'practice-demo-verdict', 'practice-demo-error', 'practice-demo-play', 'practice-demo-replay', 'practice-demo-close']) {
    assert.ok(demoIds.includes(id), `example dialog element #${id}`);
  }
  assert.ok(practiceDemo.includes('role="dialog"'), 'the example is a dialog');
  assert.ok(practiceDemo.includes('data-pad-back'), 'the example keeps the pad back target');
});

test('the practice card exit is the fixed target and label the host passes', () => {
  const fightCard = practiceCard({ href: './fight.html', labelKey: 'practice:exit.fight' });
  assert.match(fightCard, /<a class="text-button" href="\.\/fight\.html" data-practice-exit data-pad-back data-i18n="practice:exit\.fight">/);
  const menuCard = practiceCard({ href: './index.html?focus=practice', labelKey: 'practice:exit.menu' });
  assert.match(menuCard, /href="\.\/index\.html\?focus=practice"/);
  assert.ok(!menuCard.includes('practice:exit.fight'));
});

test('the page documents hold only the mount point, not copies of the shared shell', () => {
  for (const page of ['fight.html', 'practice.html']) {
    const html = readFileSync(path.join(root, page), 'utf8');
    assert.match(html, /<main class="fight-page" id="fight-page"><\/main>/, page);
    for (const id of sharedIds) assert.ok(!html.includes(`id="${id}"`), `${page} still copies #${id}`);
    assert.ok(!html.includes('data-input='), `${page} still copies the touch controls`);
  }
});
