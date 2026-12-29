import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fightHost, fightShell, fighterTouchInputs } from '../src/fight/shell.ts';
import { trainingPanelMarkup } from '../src/fight/training.ts';
import { practiceCard, practiceDemo } from '../src/fight/practice-markup.ts';
import { hud as hudRu, game as gameRu } from '../src/i18n/resources.ts';
import { hud as hudEn, game as gameEn } from '../src/i18n/resources.en.ts';

const root = path.join(import.meta.dirname, '..');
const ids = (markup: string): string[] => [...markup.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
const duplicates = (markup: string): string[] => {
  const all = ids(markup);
  return all.filter((id, index) => all.indexOf(id) !== index);
};

// The three production hosts compose the same shell; only these options differ.
const fight = fightShell({ ...fightHost(), intro: '', beforeTouch: trainingPanelMarkup() });
const game = fightShell({ ...fightHost(), intro: '' });
const practice = fightShell({
  masthead: '<header class="masthead"></header>',
  intro: '',
  arena: { label: 'Арена практического упражнения', ariaKey: 'practice:aria.shell', canvasLabel: 'Практическое упражнение.', canvasAriaKey: 'practice:aria.canvas' },
  roundClock: '<div class="round-clock" aria-hidden="true"></div>',
  afterArena: practiceCard({ href: './index.html?focus=practice', labelKey: 'practice:exit.menu' }),
});

// Arena, HUD, pause and shared controls that every host must get from one source.
const sharedIds = [
  'arena', 'callout', 'fight-hint', 'fight-lang-en', 'fight-lang-ru', 'finish-fade', 'fullscreen',
  'gamepad-state', 'guard-state', 'intro-card', 'ko-callout',
  'load-status', 'overlay', 'pause', 'pause-card', 'pause-restart', 'player-guard', 'player-guard-value',
  'player-health', 'player-hp', 'player-technique', 'resume', 'sound', 'start', 'state-label', 'timer',
  'worker-guard', 'worker-guard-value', 'worker-health', 'worker-hp',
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
  // The shared pause exit stays hidden in the markup; story and standalone-page
  // hosts reveal it (#318, #319), the practice page keeps its own exits.
  for (const [name, markup] of [['fight', fight], ['practice', practice], ['game', game]] as const) {
    assert.match(markup, /<button id="pause-quit" class="text-button" data-pad-back hidden data-i18n="hud:pause\.toMenu">/, `${name} carries the hidden pause exit`);
  }
  for (const [locale, labels] of [['ru', hudRu.pause], ['en', hudEn.pause]] as const) {
    assert.ok(labels.toMenu, `${locale} names the pause menu exit`);
  }
  for (const text of ['Дверь рядом', 'ПРИДЁТСЯ', 'ПЕРЕДЫШКА', 'НЕ РАСХОДИТЬСЯ', 'ГЕЙМПАД НЕ ВИДЕН', 'ПРИЁМ: СТОЙКА']) {
    assert.ok(!game.includes(text) && !fight.includes(text), `the shell no longer carries the static text ${text}`);
  }
  assert.ok(!game.includes('class="masthead"') && !game.includes('<footer'), 'the game host has no page chrome');
});

test('practice keeps its lesson card and never gets fight-only or DEV sections', () => {
  const practiceIds = new Set(ids(practice));
  for (const id of ['practice-card', 'practice-lesson', 'practice-reason', 'practice-tally', 'practice-steps']) {
    assert.ok(practiceIds.has(id), `practice element #${id}`);
  }
  for (const id of ['practice-retry', 'practice-next', 'practice-timer']) assert.ok(!practiceIds.has(id), `practice must not render #${id}`);
  for (const id of ['guide-card', 'result-card', 'pause-guide', 'fight-export', 'training-panel', 'training-mode', 'hitboxes', 'load-quit']) {
    assert.ok(!practiceIds.has(id), `practice must not render #${id}`);
  }
  assert.ok(!practice.includes('class="instructions"'), 'practice has no fight instructions');
  for (const text of ['НЕПРЕРЫВНАЯ ТРЕНИРОВКА', 'БЕЗ ЭКЗАМЕНА', 'ПРАКТИКА ДЕЛАЕТ', 'Непрерывная тренировка без прогресса']) {
    assert.ok(!practice.includes(text), `practice no longer repeats ${text}`);
  }
});

test('the lesson example opens from the practice actions and has a separate dialog', () => {
  const actions = practice.slice(practice.indexOf('class="practice-actions"'), practice.indexOf('</section>', practice.indexOf('class="practice-actions"')));
  assert.deepEqual(ids(actions).filter(id => id === 'practice-demo-toggle'), ['practice-demo-toggle']);
  assert.match(actions, /<button id="practice-demo-toggle"[^>]+aria-controls="practice-demo"/);
  for (const other of [fight, game]) assert.ok(!ids(other).includes('practice-demo-toggle'));
  const demoIds = ids(practiceDemo);
  assert.deepEqual(duplicates(practiceDemo), [], 'the example dialog repeats an id');
  for (const id of ['practice-demo', 'practice-demo-title', 'practice-demo-canvas', 'practice-demo-command', 'practice-demo-verdict', 'practice-demo-error', 'practice-demo-play', 'practice-demo-replay', 'practice-demo-close']) {
    assert.ok(demoIds.includes(id), `example dialog element #${id}`);
  }
  assert.ok(practiceDemo.includes('role="dialog"'), 'the example is a dialog');
  assert.ok(practiceDemo.includes('data-pad-back'), 'the example keeps the pad back target');
});

test('the practice card exit is the fixed target and label the host passes', () => {
  const fightCard = practiceCard({ href: './fight.html', labelKey: 'practice:exit.fight', home: { href: './index.html?focus=practice', labelKey: 'practice:exit.menu' } });
  assert.match(fightCard, /<a class="text-button" href="\.\/fight\.html" data-practice-exit data-pad-back data-i18n="practice:exit\.fight">/);
  // The fight entry adds the home action after its own exit; the pad back target stays the exit.
  const exits = [...fightCard.matchAll(/<a class="text-button" href="([^"]+)"([^>]*)>/g)].map(match => ({ href: match[1]!, attrs: match[2]! }));
  assert.deepEqual(exits.map(exit => exit.href), ['./fight.html', './index.html?focus=practice'], 'the home action follows the entry exit');
  assert.equal(exits.filter(exit => exit.attrs.includes('data-pad-back')).length, 1, 'only the entry exit answers the pad back');
  const menuCard = practiceCard({ href: './index.html?focus=practice', labelKey: 'practice:exit.menu' });
  assert.match(menuCard, /href="\.\/index\.html\?focus=practice"/);
  assert.ok(!menuCard.includes('practice:exit.fight'));
  assert.ok(!menuCard.includes('data-practice-home'), 'the menu entry keeps one exit');
});

test('the page documents hold only the mount point, not copies of the shared shell', () => {
  for (const page of ['fight.html', 'practice.html']) {
    const html = readFileSync(path.join(root, page), 'utf8');
    assert.match(html, /<main class="fight-page" id="fight-page"><\/main>/, page);
    for (const id of sharedIds) assert.ok(!html.includes(`id="${id}"`), `${page} still copies #${id}`);
    assert.ok(!html.includes('data-input='), `${page} still copies the touch controls`);
  }
});

test('the HUD seat labels are keyed per character so the practice host can reseat them (#302)', () => {
  for (const [name, markup] of [['fight', fight], ['practice', practice], ['game', game]] as const) {
    assert.match(markup, /fighter-hud player-hud".*?data-i18n="hud:names\.boxer"/s, `${name} player seat name key`);
    assert.match(markup, /fighter-hud worker-hud".*?data-i18n="hud:names\.worker"/s, `${name} worker seat name key`);
    assert.match(markup, /id="player-health"[^>]*data-i18n-aria="hud:aria\.health\.boxer"/, `${name} player health key`);
    assert.match(markup, /id="player-guard"[^>]*data-i18n-aria="hud:aria\.guard\.boxer"/, `${name} player guard key`);
    assert.match(markup, /id="worker-health"[^>]*data-i18n-aria="hud:aria\.health\.worker"/, `${name} worker health key`);
    assert.match(markup, /id="worker-guard"[^>]*data-i18n-aria="hud:aria\.guard\.worker"/, `${name} worker guard key`);
    assert.ok(!markup.includes('hud:aria.playerHealth') && !markup.includes('hud:aria.workerGuard'), `${name} keeps no seat-fixed aria keys`);
  }
  for (const [locale, aria] of [['ru', hudRu.aria], ['en', hudEn.aria]] as const) {
    for (const track of ['health', 'guard'] as const) {
      assert.ok(aria[track].boxer && aria[track].worker, `${locale} ${track} names both characters`);
      assert.notEqual(aria[track].boxer, aria[track].worker, `${locale} ${track} distinguishes the characters`);
    }
  }
});

test('the solo hosts keep the single-game arena name; versus paints the lineup one (#417)', () => {
  // Story and standalone fight stay «Бой с Рабочим.» in the markup; the app
  // rewrites the canvas only when a different lineup is staged (#511).
  for (const [name, markup] of [['fight', fight], ['game', game]] as const) {
    assert.match(markup, /id="arena"[^>]*data-i18n-aria="hud:aria\.arena"/, `${name} canvas keeps the single-game key`);
    assert.match(markup, /id="arena"[^>]*aria-label="Бой с Рабочим\."/, `${name} canvas keeps the single-game label`);
    assert.ok(!markup.includes('hud:aria.arenaMatchup'), `${name} canvas carries no matchup key`);
    assert.ok(!markup.includes('hud:aria.arenaOfficer'), `${name} markup carries no per-character branch`);
  }
  assert.match(practice, /id="arena"[^>]*data-i18n-aria="practice:aria\.canvas"/, 'practice canvas keeps its own key');
  // One matchup template names every lineup: the declined second fighter comes
  // from the per-character genitive table, not from per-pair keys (#511).
  for (const [locale, aria] of [['ru', hudRu.aria], ['en', hudEn.aria]] as const) {
    assert.match(aria.arenaMatchup, /\{\{p1\}\}/, `${locale} matchup template takes the first fighter`);
    assert.match(aria.arenaMatchup, /\{\{p2\}\}/, `${locale} matchup template takes the declined second fighter`);
  }
  const ruNames = gameRu.versus.characters, ruGenitive = gameRu.versus.charactersGenitive;
  const enNames = gameEn.versus.characters, enGenitive = gameEn.versus.charactersGenitive;
  for (const key of Object.keys(ruNames)) {
    assert.ok(ruGenitive[key as keyof typeof ruGenitive], `ru genitive covers ${key}`);
    assert.ok(enGenitive[key as keyof typeof enGenitive], `en genitive covers ${key}`);
  }
  assert.equal(hudRu.aria.arenaMatchup.replace('{{p1}}', ruNames.worker).replace('{{p2}}', ruGenitive.boxer),
    'Бой: Рабочий против Боксёра.');
  assert.equal(hudEn.aria.arenaMatchup.replace('{{p1}}', enNames.worker).replace('{{p2}}', enGenitive.boxer),
    'Fight: Worker versus Boxer.');
});

test('the touch technique panel is owned per fighter so practice follows the driven seat (#303)', () => {
  const touch = fight.slice(fight.indexOf('<section class="touch-controls"'));
  const buttons = [...touch.matchAll(/<button data-input="([^"]+)"([^>]*)>/g)].map(match => ({
    input: match[1],
    owner: /data-fighter="([^"]+)"/.exec(match[2])?.[1] ?? '',
  }));
  const byInput = new Map(buttons.map(button => [button.input, button.owner]));
  assert.equal(byInput.size, buttons.length, 'the touch panel repeats a data-input value');
  // The shared semantic buttons stay unowned: both panels relabel and reuse them.
  for (const input of ['left', 'down', 'right', 'up', 'dodge', 'block', 'light', 'heavy', 'leadKick', 'rearKick']) {
    assert.equal(byInput.get(input), '', `${input} stays shared`);
  }
  for (const input of ['crouchKick', 'crouchSweep', 'doublePiston', 'heelSlide', 'ram', 'counter', 'long', 'overhand', 'backfist']) {
    assert.equal(byInput.get(input), 'boxer', `${input} belongs to the Boxer panel`);
  }
  for (const input of ['lowHigh', 'thrust', 'spin', 'dirtFlick']) {
    assert.equal(byInput.get(input), 'worker', `${input} belongs to the Worker panel`);
  }
  assert.equal(byInput.get('shot'), 'officer', 'the shot belongs to the Officer panel');
  // The per-fighter sets cover the whole markup: no orphan button, no missing arsenal.
  const boxer = fighterTouchInputs('boxer'), worker = fighterTouchInputs('worker'), officer = fighterTouchInputs('officer');
  assert.deepEqual([...byInput.keys()].sort(), [...new Set([...boxer, ...worker, ...officer])].sort());
  assert.deepEqual([...officer], ['left', 'right', 'down', 'up', 'block', 'light', 'heavy', 'leadKick', 'rearKick', 'shot', 'shotDown', 'dogSummon'], 'the Officer panel owns walking with the up direction of the standing launcher, the stances, the light punches, the heavy baton, both declared kick buttons, both shots and the dog call (#569, #599, #522, #654, #651, #680, #681, #679, #674)');
  for (const input of ['dodge']) {
    assert.ok(!officer.includes(input), `the Officer panel drops the ungranted ${input}`);
  }
  for (const set of [boxer, worker]) {
    for (const input of ['left', 'right', 'down', 'block', 'light', 'heavy', 'leadKick', 'rearKick', 'dodge']) {
      assert.ok(set.includes(input), `the shared ${input} stays in every panel`);
    }
  }
  for (const input of ['up', ...buttons.filter(button => button.owner === 'boxer').map(button => button.input)]) {
    assert.ok(!worker.includes(input), `the Worker panel drops the Boxer-only ${input}`);
  }
  for (const input of buttons.filter(button => button.owner === 'worker').map(button => button.input)) {
    assert.ok(!boxer.includes(input), `the Boxer panel drops the Worker-only ${input}`);
  }
  // The leg buttons relabel per fighter through keys both locales spell out.
  const locales = [['ru', hudRu.touch], ['en', hudEn.touch]] as const;
  for (const [locale, labels] of locales) {
    for (const key of ['workerSweep', 'workerOverhead', 'workerLowHigh', 'workerThrust', 'workerSpin', 'workerDirtFlick']) {
      assert.ok(labels[key as keyof typeof labels], `${locale} labels the Worker touch macro ${key}`);
    }
    assert.ok(labels.officerShot?.includes('{{light}}'), `${locale} labels the Officer shot with the chord keycap`);
  }
});

test('the first-fight controls hint is an opt-in toolbar strip bound to the live profile (#1008)', () => {
  // Hosts that do not opt in carry no hint markup at all.
  for (const [name, markup] of [['fight', fight], ['practice', practice], ['game', game]] as const) {
    assert.ok(!markup.includes('controls-hint'), `${name} shell stays without the hint`);
  }
  const hinted = fightShell({ ...fightHost(), intro: '', controlsHint: true });
  const hintedIds = new Set(ids(hinted));
  for (const id of ['controls-hint', 'controls-hint-close', 'controls-hint-open']) {
    assert.ok(hintedIds.has(id), `the hinted shell renders #${id}`);
  }
  // Every keycap letter is a live-profile binding, not a shipped default;
  // Escape stays a reserved literal and never carries a binding key.
  for (const key of ['left', 'right', 'light', 'block']) {
    assert.match(hinted, new RegExp(`<kbd data-hint-key="${key}">`), `hint keycap ${key}`);
  }
  assert.ok(!hinted.includes('data-hint-key="esc"'), 'Escape keeps no hint binding');
  // The strip starts hidden: the fight app unhides it while the fight runs,
  // and the reopen chip starts hidden behind it.
  assert.match(hinted, /id="controls-hint"[^>]*hidden/, 'the hint strip starts hidden');
  assert.match(hinted, /id="controls-hint-open"[^>]*hidden/, 'the reopen chip starts hidden');
  // Both locales name the words, the aria label, the dismissal and the chip.
  for (const [locale, hud] of [['ru', hudRu], ['en', hudEn]] as const) {
    for (const key of ['aria', 'move', 'hit', 'block', 'guide', 'dismiss', 'reopen']) {
      assert.ok(hud.controlsHint[key as keyof typeof hud.controlsHint], `${locale} controlsHint names ${key}`);
    }
  }
  for (const match of hinted.matchAll(/data-i18n="(hud:controlsHint\.[a-zA-Z]+)"/g)) {
    const key = match[1].split('.')[1] as keyof typeof hudRu.controlsHint;
    assert.ok(hudRu.controlsHint[key] && hudEn.controlsHint[key], `hint key ${key} exists in both locales`);
  }
});

test('touch keycap hints resolve through the live profile placeholders (#305)', () => {
  // Every hinted label ends in one placeholder naming the semantic action the
  // resolver (#297) prints; no default keycap letter survives in the string.
  const hintAction: Record<string, string> = {
    leadKick: 'leadKick', rearKick: 'rearKick', crouchKick: 'leadKick', crouchSweep: 'leadKick',
    doublePiston: 'leadKick', heelSlide: 'leadKick', ram: 'light', counter: 'light',
    workerSweep: 'leadKick', workerOverhead: 'rearKick', workerLowHigh: 'heavy',
    workerThrust: 'light', workerSpin: 'heavy', workerDirtFlick: 'light', officerShot: 'light',
  };
  const plain = ['dodge', 'block', 'light', 'heavy', 'long', 'overhand', 'backfist', 'moreMoves'];
  for (const [locale, labels] of [['ru', hudRu.touch], ['en', hudEn.touch]] as const) {
    for (const [key, action] of Object.entries(hintAction)) {
      const text = labels[key as keyof typeof labels];
      assert.ok(typeof text === 'string' && text.endsWith(`{{${action}}}`), `${locale} ${key} ends in the {{${action}}} placeholder, got "${text}"`);
    }
    for (const key of plain) {
      const text = labels[key as keyof typeof labels];
      assert.ok(typeof text === 'string' && !text.includes('{{'), `${locale} ${key} carries no placeholder`);
    }
  }
  // Every touch button keeps its label key, so the DOM translator and the hint
  // bind (#305) can re-apply it; the keys exist in both catalogs.
  for (const [name, markup] of [['fight', fight], ['practice', practice], ['game', game]] as const) {
    for (const match of markup.matchAll(/<button data-input="[^"]+"[^>]*data-i18n="(hud:touch\.[a-zA-Z]+)"/g)) {
      const key = match[1].split('.')[1] as keyof typeof hudRu.touch;
      assert.ok(hudRu.touch[key] && hudEn.touch[key], `${name} touch key ${key} exists in both locales`);
    }
  }
});
