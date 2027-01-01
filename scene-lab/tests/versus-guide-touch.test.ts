import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changeLocale } from '../src/i18n/index.ts';
import { FIGHTERS, UnknownFighterError, defineFighterRegistry, type FighterDescriptor } from '../src/fight/fighters.ts';
import { versusChordActions, versusCommand, versusGuideEntries, versusRecipeLabels } from '../src/game/versus-guide.ts';

/** Command of one move card as a touch seat driving that fighter reads it. */
const touchCommand = (character: 'boxer' | 'worker' | 'officer', move: string, facing: 1 | -1 = 1): string => {
  const entry = versusGuideEntries(character, FIGHTERS).find(candidate => candidate.id === move);
  assert.ok(entry, `${character} guide has a ${move} card`);
  return versusCommand(entry, { kind: 'touch' }, 'p1', facing, character, FIGHTERS);
};

test('the touch guide quotes the Worker panel names in Russian (#463)', () => {
  assert.equal(touchCommand('worker', 'sweep'), 'ПОДСЕЧКА');
  assert.equal(touchCommand('worker', 'overhead'), 'СВЕРХУ');
  assert.equal(touchCommand('worker', 'poke'), 'УДАР');
  assert.equal(touchCommand('worker', 'shove'), 'СИЛЬНЫЙ');
  assert.equal(touchCommand('worker', 'lowHigh'), '↓ + СИЛЬНЫЙ');
  assert.equal(touchCommand('worker', 'block'), 'БЛОК / ↓ + БЛОК');
  assert.equal(touchCommand('worker', 'dash'), 'РЫВОК');
});

test('the touch guide quotes the Boxer panel names in Russian (#463)', () => {
  assert.equal(touchCommand('boxer', 'jab'), 'УДАР');
  assert.equal(touchCommand('boxer', 'heavy'), 'СИЛЬНЫЙ');
  assert.equal(touchCommand('boxer', 'leadKick'), 'ПЕРЕДНЯЯ НОГА');
  assert.equal(touchCommand('boxer', 'rearKick'), 'ЗАДНЯЯ НОГА');
  assert.equal(touchCommand('boxer', 'crouchSweep'), '↓ + ← + ПЕРЕДНЯЯ НОГА');
});

test('the touch guide quotes the panel names in English for both fighters (#463)', async () => {
  await changeLocale('en');
  try {
    assert.equal(touchCommand('worker', 'sweep'), 'SWEEP');
    assert.equal(touchCommand('worker', 'overhead'), 'OVERHEAD');
    assert.equal(touchCommand('worker', 'poke'), 'STRIKE');
    assert.equal(touchCommand('worker', 'shove'), 'HEAVY');
    assert.equal(touchCommand('worker', 'lowHigh'), '↓ + HEAVY');
    assert.equal(touchCommand('worker', 'block'), 'BLOCK / ↓ + BLOCK');
    assert.equal(touchCommand('worker', 'dash'), 'DASH');
    assert.equal(touchCommand('boxer', 'jab'), 'STRIKE');
    assert.equal(touchCommand('boxer', 'heavy'), 'HEAVY');
    assert.equal(touchCommand('boxer', 'leadKick'), 'FRONT LEG');
    assert.equal(touchCommand('boxer', 'rearKick'), 'REAR LEG');
  } finally {
    await changeLocale('ru');
  }
});

test('the touch guide arrows keep following the facing (#463)', () => {
  assert.equal(touchCommand('worker', 'dash', -1), 'РЫВОК');
  assert.equal(touchCommand('boxer', 'dash', -1), '← + ОТСКОК');
  const dash = versusGuideEntries('worker', FIGHTERS).find(entry => entry.id === 'dash')!;
  assert.equal(versusCommand(dash, { kind: 'keys', group: 'keys-p1' }, 'p1', 1, 'worker', FIGHTERS), '→ + U');
  assert.equal(touchCommand('boxer', 'heelSlide', -1), '→ › ← + ПЕРЕДНЯЯ НОГА');
});

test('the touch guide quotes the direct Shot button for the Officer (#573)', async () => {
  // The Officer panel fires the shot with its own button: the guide quotes it.
  assert.equal(touchCommand('officer', 'shot'), 'ВЫСТРЕЛ');
  await changeLocale('en');
  try {
    assert.equal(touchCommand('officer', 'shot'), 'SHOT');
  } finally {
    await changeLocale('ru');
  }
  // A panel without the direct button keeps the chord and its light label.
  assert.equal(touchCommand('worker', 'dirtFlick'), '← › → + УДАР');
});

test('the touch guide quotes the Officer panel names for the lights, the baton and the call (#652)', async () => {
  assert.equal(touchCommand('officer', 'lightLeft'), 'УДАР');
  assert.equal(touchCommand('officer', 'lightRight'), 'УДАР → УДАР');
  assert.equal(touchCommand('officer', 'baton'), 'СИЛЬНЫЙ');
  assert.equal(touchCommand('officer', 'dogSummon'), 'СОБАКА');
  await changeLocale('en');
  try {
    assert.equal(touchCommand('officer', 'lightLeft'), 'STRIKE');
    assert.equal(touchCommand('officer', 'lightRight'), 'STRIKE → STRIKE');
    assert.equal(touchCommand('officer', 'dogSummon'), 'DOG');
  } finally {
    await changeLocale('ru');
  }
});

/** A minimal fourth-fighter descriptor like the registration proof's scout (#517). */
const fixtureFighter = (id: string, over: Partial<FighterDescriptor> = {}): FighterDescriptor => ({
  id,
  vitals: 'player',
  control: 'boxer',
  geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [1], durationsMs: [1000] }, walk: null, reactions: 'idle' },
  commands: [],
  grants: [],
  getup: 'natural',
  publication: { state: 'released' },
  roster: true,
  name: { key: id },
  portrait: 'art/fight/officer-0.webp',
  ...over,
});

test('the guide resolves a registered fourth fighter against the supplied registry (#580)', () => {
  const registry = defineFighterRegistry([
    FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker'), fixtureFighter('scout'),
  ]);
  // An idle-only registered fighter keeps no rows and no series cards: the
  // empty repertoire renders, not an error.
  assert.deepEqual([...versusGuideEntries('scout', registry)], []);
  // The default registry keeps the built-in fighters' entries.
  assert.ok(versusGuideEntries('boxer', FIGHTERS).some(entry => entry.id === 'jab'));
  assert.equal(
    versusGuideEntries('boxer', FIGHTERS).filter(entry => entry.group === 'series').length, 4,
    'the Boxer grants every series recipe and keeps all cards',
  );
  // A series card stays only while the fighter grants every attack of its recipe.
  // The granted moves declare the art that owns their drawings (#531).
  const puncher = defineFighterRegistry([
    FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker'),
    fixtureFighter('puncher', {
      art: { spriteSet: 'boxer', idle: { poses: [0], durationsMs: [1000] }, walk: null, reactions: 'poses' },
      grants: ['jab', 'cross', 'heavy'],
    }),
  ]);
  assert.deepEqual(
    versusGuideEntries('puncher', puncher).map(entry => entry.id),
    ['jab', 'cross', 'heavy', 'series'],
    'the granted move rows plus the one completable series card',
  );
  // An id the supplied registry does not declare stays the named error, never a built-in fallback.
  assert.throws(() => versusGuideEntries('ghost', registry), UnknownFighterError);
});

test('a touch seat reads the labels of the registered control path (#580)', () => {
  const registry = defineFighterRegistry([
    FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker'),
    fixtureFighter('scout'), fixtureFighter('digger', { control: 'worker' }),
  ]);
  // The shared vocabulary has no row for the fixtures: the worker-control
  // fighter prints the worker panel names, the boxer one keeps the core.
  assert.equal(versusRecipeLabels({ kind: 'touch' }, 'p1', 1, 'digger', registry).buttons.leadKick, 'ПОДСЕЧКА');
  assert.equal(versusRecipeLabels({ kind: 'touch' }, 'p1', 1, 'scout', registry).buttons.leadKick, 'ПЕРЕДНЯЯ НОГА');
});

test('the chord actions name the touch buttons a command holds together (#726)', () => {
  const chords = (character: 'boxer' | 'worker' | 'officer'): ReadonlySet<string> =>
    versusChordActions(versusGuideEntries(character, FIGHTERS), character, FIGHTERS);
  // The Officer sweep holds Down, both side buttons and the lead leg on one
  // row, so all four pins ride the same chord set; the direct shot rows quote
  // a single button and stay free for the independently scrolled techniques.
  const officer = chords('officer');
  for (const action of ['down', 'left', 'right', 'leadKick', 'up', 'light', 'heavy', 'block']) {
    assert.ok(officer.has(action), `the Officer chord set pins ${action}`);
  }
  for (const action of ['shot', 'shotDown', 'dogSummon', 'rearKick', 'dodge']) {
    assert.equal(officer.has(action), false, `the Officer solo row leaves ${action} unpinned`);
  }
  // The Worker's chords pair the shared buttons with the directions: the leg
  // buttons belong to no chord row, so the panel's own leg pair keeps them.
  const worker = chords('worker');
  assert.deepEqual([...worker].sort(), ['block', 'down', 'heavy', 'left', 'light', 'right']);
  assert.equal(worker.has('leadKick'), false);
  assert.equal(worker.has('rearKick'), false);
  // The Boxer's propped sweep needs the lead leg together with the directions.
  assert.ok(chords('boxer').has('leadKick'));
});
