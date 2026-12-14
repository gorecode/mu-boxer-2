import assert from 'node:assert/strict';
import { test } from 'node:test';
import { viewerCharacters, characterById } from '../src/animation-viewer/catalog.ts';
import { referenceEntries, referenceTarget } from '../src/animation-viewer/reference.ts';

const attackScenes = (characterId: string) =>
  characterById(characterId).scenes.filter(scene => scene.kind === 'attack');

test('every attack scene becomes one card with its own character, scene and heavy hand', () => {
  for (const character of viewerCharacters()) {
    const entries = referenceEntries(character);
    assert.deepEqual(entries.map(entry => entry.scene.id), attackScenes(character.id).map(scene => scene.id),
      `${character.id}: cards must follow the catalog order`);
    for (const entry of entries) {
      assert.equal(entry.character, character.id);
      assert.equal(entry.scene.kind, 'attack');
      assert.ok(entry.label.length > 0, `${character.id}/${entry.scene.id}: card needs a label`);
    }
  }
  const boxer = referenceEntries(characterById('boxer'));
  assert.equal(boxer.length, 18);
  const heavy = boxer.filter(entry => entry.scene.move === 'heavy');
  assert.deepEqual(heavy.map(entry => [entry.scene.id, entry.scene.hand]), [
    ['heavy-left', 'left'],
    ['heavy-right', 'right'],
  ]);
  assert.equal(boxer.filter(entry => entry.scene.id === 'heavy').length, 0, 'both hands stay separate cards');
});

test('worker cards select the existing worker move, not the boxer scene with the same id', () => {
  const worker = referenceEntries(characterById('worker'));
  assert.equal(worker.length, 8);
  for (const entry of worker) assert.equal(entry.character, 'worker');
  const target = referenceTarget('worker', 'sweep');
  assert.equal(target?.character, 'worker');
  assert.equal(target?.scene.move, 'sweep');
  assert.ok(target!.use.length > 0 && target!.limit.length > 0, 'worker card keeps threat and answer copy');
});

test(`the officer's owned moves yield exactly their cards`, () => {
  const officer = referenceEntries(characterById('officer'));
  assert.equal(officer.length, 16);
  assert.deepEqual(officer.map(entry => entry.scene.id),
    ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch', 'light-double']);

  assert.equal(referenceTarget('officer', 'shot')?.scene.move, 'shot');
  assert.equal(referenceTarget('officer', 'shotDown')?.scene.move, 'shotDown');
  assert.equal(referenceTarget('officer', 'folder')?.scene.move, 'folder');
  assert.ok(referenceTarget('officer', 'folder')!.use.length > 0 && referenceTarget('officer', 'folder')!.limit.length > 0, 'the folder card explains its use and counterplay');
  assert.equal(referenceTarget('officer', 'baton')?.scene.move, 'baton');
  assert.equal(referenceTarget('officer', 'batonReturn')?.scene.move, 'batonReturn');
  assert.equal(referenceTarget('officer', 'batonUpper')?.scene.move, 'batonUpper');
  assert.equal(referenceTarget('officer', 'batonUpperStand')?.scene.move, 'batonUpperStand');
  assert.equal(referenceTarget('officer', 'batonLunge')?.scene.move, 'batonLunge');
  assert.equal(referenceTarget('officer', 'lightLeft')?.scene.move, 'lightLeft');
  assert.equal(referenceTarget('officer', 'lightRight')?.scene.move, 'lightRight');
  assert.equal(referenceTarget('officer', 'officerSweep')?.scene.move, 'officerSweep');
  assert.equal(referenceTarget('officer', 'officerLeadKick')?.scene.move, 'officerLeadKick');
  assert.deepEqual(referenceTarget('officer', 'light-double')?.scene.series, ['lightLeft', 'lightRight'],
    'the JJ card previews the real double');
  assert.ok(referenceTarget('officer', 'baton')!.use.length > 0, 'the baton card explains its use');
  assert.ok(referenceTarget('officer', 'batonUpper')!.use.length > 0, 'the crouching uppercut card explains its use');
  assert.ok(referenceTarget('officer', 'batonLunge')!.use.length > 0, 'the closing lunge card explains its use');
  assert.ok(referenceTarget('officer', 'officerCrouchKick')!.use.length > 0, 'the crouch kick card explains its use');
  assert.ok(referenceTarget('officer', 'lightLeft')!.use.length > 0, 'the left light card explains its use');
  assert.ok(referenceTarget('officer', 'officerSweep')!.use.length > 0, 'the sweep card explains its use');
  assert.ok(referenceTarget('officer', 'officerLeadKick')!.use.length > 0, 'the standing kick card explains its use');
  assert.ok(referenceTarget('officer', 'officerRearKick')!.use.length > 0, 'the rear kick card explains its use');
  assert.ok(referenceTarget('officer', 'officerCrouchPunch')!.use.length > 0, 'the crouch punch card explains its use');
  assert.ok(referenceTarget('officer', 'light-double')!.use.length > 0, 'the double card explains the transition');
  assert.equal(referenceTarget('officer', 'idle'), null, 'state scenes are not cards');
});

test('stale, unknown and non-attack card ids select nothing', () => {
  assert.equal(referenceTarget('boxer', 'jab')?.scene.move, 'jab');
  assert.equal(referenceTarget('boxer', 'removed-move'), null);
  assert.equal(referenceTarget('worker', 'heavy-left'), null);
  assert.equal(referenceTarget('bandit', 'jab'), null);
  assert.equal(referenceTarget('boxer', 'idle'), null, 'state scenes are not cards');
});
