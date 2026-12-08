import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changeLocale } from '../src/i18n/index.ts';
import { versusCommand, versusGuideEntries } from '../src/game/versus-guide.ts';

/** Command of one move card as a touch seat driving that fighter reads it. */
const touchCommand = (character: 'boxer' | 'worker', move: string, facing: 1 | -1 = 1): string => {
  const entry = versusGuideEntries(character).find(candidate => candidate.id === move);
  assert.ok(entry, `${character} guide has a ${move} card`);
  return versusCommand(entry, { kind: 'touch' }, 'p1', facing, character);
};

test('the touch guide quotes the Worker panel names in Russian (#463)', () => {
  assert.equal(touchCommand('worker', 'sweep'), 'ПОДСЕЧКА');
  assert.equal(touchCommand('worker', 'overhead'), 'СВЕРХУ');
  assert.equal(touchCommand('worker', 'poke'), 'УДАР');
  assert.equal(touchCommand('worker', 'shove'), 'СИЛЬНЫЙ');
  assert.equal(touchCommand('worker', 'lowHigh'), '↓ + СИЛЬНЫЙ');
  assert.equal(touchCommand('worker', 'block'), 'БЛОК');
  assert.equal(touchCommand('worker', 'dash'), '→ + ОТСКОК');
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
    assert.equal(touchCommand('worker', 'block'), 'BLOCK');
    assert.equal(touchCommand('worker', 'dash'), '→ + DODGE');
    assert.equal(touchCommand('boxer', 'jab'), 'STRIKE');
    assert.equal(touchCommand('boxer', 'heavy'), 'HEAVY');
    assert.equal(touchCommand('boxer', 'leadKick'), 'FRONT LEG');
    assert.equal(touchCommand('boxer', 'rearKick'), 'REAR LEG');
  } finally {
    await changeLocale('ru');
  }
});

test('the touch guide arrows keep following the facing (#463)', () => {
  assert.equal(touchCommand('worker', 'dash', -1), '← + ОТСКОК');
  assert.equal(touchCommand('boxer', 'heelSlide', -1), '→ › ← + ПЕРЕДНЯЯ НОГА');
});
