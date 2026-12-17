import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyTrainingDummyRecipe, dummyRecipeRequirements, dummyRecipeSupported, missingDummyRecipeAbilities,
} from '../src/fight/dummy-recipe.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { sessionOf, type Fight } from '../src/fight/model.ts';

/** Stages one live free session with the given dummy recipe. */
function staged(player: string, dummy: string, mode: Fight['training']['dummy'], source: FighterRegistry = FIGHTERS): Fight {
  const fight = prepareFreePractice({ player, dummy }, mode, source);
  fight.phase = 'fighting';
  return fight;
}

/** A minimal descriptor without the block grant: the unsupported-recipe subject. */
const quietFighter = (id: string): FighterDescriptor => ({
  id,
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [400, 600] }, walk: null, reactions: 'idle' },
  commands: [],
  grants: [],
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
});

const withQuiet = defineFighterRegistry([FIGHTERS.descriptor('boxer'), quietFighter('quiet')]);

const blocking = (): FightInput => ({ ...idleFightInput(), held: { ...idleFightInput().held, block: true } });

test('recipes declare their requirements: defense needs the block, quiet and cpu need nothing', () => {
  assert.deepEqual(dummyRecipeRequirements('idle'), []);
  assert.deepEqual(dummyRecipeRequirements('cpu'), []);
  assert.deepEqual(dummyRecipeRequirements('guard'), ['block']);
  assert.deepEqual(dummyRecipeRequirements('after-hit'), ['block']);
  assert.equal(dummyRecipeSupported('guard', 'boxer'), true);
  assert.equal(dummyRecipeSupported('guard', 'worker'), true);
  assert.equal(dummyRecipeSupported('guard', 'officer'), true, 'the approved guards declare the block (#599)');
  assert.equal(dummyRecipeSupported('after-hit', 'officer'), true);
  assert.deepEqual(missingDummyRecipeAbilities('guard', 'officer'), []);
  assert.deepEqual(missingDummyRecipeAbilities('idle', 'officer'), []);
  assert.equal(dummyRecipeSupported('guard', 'quiet', withQuiet), false, 'a fighter without the block stays unsupported');
  assert.deepEqual(missingDummyRecipeAbilities('guard', 'quiet', withQuiet), ['block']);
});

test('the recipe verifies its requirements at execution and resolves unsupported choices to idle', () => {
  // The quiet fighter stages in the guard recipe: the declaration check keeps the
  // seat plain idle instead of holding a foreign guard, even with an earned
  // after-hit hold and a low incoming attack on the clock (#513).
  const fight = staged('boxer', 'quiet', 'guard', withQuiet);
  fight.training.firstHit = true;
  fight.player.action = { kind: 'lowHigh', time: .2, connected: false };
  const gate = new AbilityGate(undefined, withQuiet);
  applyTrainingDummyRecipe(fight, gate, sessionOf(fight).moves);
  assert.equal(fight.worker.blocking, false, 'the quiet fighter never holds a block he does not declare');
  assert.equal(fight.worker.crouch, false);
  sessionOf(fight).dispose();
});

test('the live session drives the dummy seat through the shared recipe, not the brains', () => {
  // Guard with a blocking dummy holds the block; the Officer dummy now owns the
  // approved guards and holds his own guard the same way, and idle never does
  // for anyone (#599).
  const guarded = staged('boxer', 'worker', 'guard');
  sessionOf(guarded).stepFrame(blocking());
  assert.equal(guarded.worker.blocking, true, 'the worker dummy declares block and holds the guard');
  sessionOf(guarded).dispose();
  const officer = staged('boxer', 'officer', 'guard');
  sessionOf(officer).stepFrame(blocking());
  assert.equal(officer.worker.blocking, true, 'the officer dummy declares block and holds his own guard');
  assert.equal(officer.worker.action, null, 'the dummy recipe starts no action');
  sessionOf(officer).dispose();
  const quiet = staged('boxer', 'worker', 'idle');
  sessionOf(quiet).stepFrame(blocking());
  assert.equal(quiet.worker.blocking, false);
  assert.equal(quiet.worker.crouch, false);
  sessionOf(quiet).dispose();
  const unsupported = staged('boxer', 'quiet', 'guard', withQuiet);
  sessionOf(unsupported).stepFrame(blocking());
  assert.equal(unsupported.worker.blocking, false, 'the unsupported recipe resolves to the idle fallback');
  assert.equal(unsupported.worker.action, null);
  sessionOf(unsupported).dispose();
});
