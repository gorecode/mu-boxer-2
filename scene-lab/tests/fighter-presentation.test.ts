import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIGHTERS, defineFighterRegistry, fighterMoveSeat, type FighterDescriptor } from '../src/fight/fighters.ts';
import { idleFallbackPose, officerPose } from '../src/fight/boxer-animation.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { previewFighterDraws } from '../src/fight/guide-frame.ts';
import { fighterName, fighterDisplayNameGenitive, fighterPortraitUrl, matchupCallout } from '../src/fight/presentation.ts';
import { changeLocale } from '../src/i18n/index.ts';
import { createFightState, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import type { Fight, MatchConfig } from '../src/fight/types.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest: SpriteManifest = validateSpriteManifest(manifestJson);
const dt = 1 / 120;

test('countdown uses one article in English and retains the Russian genitive after changing back', async () => {
  assert.equal(matchupCallout('boxer', 'officer'), 'БОКСЁР ПРОТИВ УЧАСТКОВОГО');
  try {
    await changeLocale('en');
    assert.equal(matchupCallout('boxer', 'animator'), 'BOXER VS THE ANIMATOR');
    assert.equal(matchupCallout('animator', 'story-dummy'), 'ANIMATOR VS THE DUMMY');
    assert.equal(matchupCallout('story-dummy', 'worker'), 'DUMMY VS THE WORKER');
    for (const left of FIGHTERS.ids) for (const right of FIGHTERS.ids) {
      assert.equal(matchupCallout(left, right), `${fighterName(left)} VS THE ${fighterName(right)}`);
    }
    // Sentence labels keep their own article outside this particular template.
    assert.equal(fighterDisplayNameGenitive('animator'), 'the Animator');
    assert.equal(fighterDisplayNameGenitive('story-dummy'), 'the Dummy');
  } finally {
    await changeLocale('ru');
  }
  assert.equal(matchupCallout('boxer', 'worker'), 'БОКСЁР ПРОТИВ РАБОЧЕГО');
});

/** A fighting-phase training session over an explicit lineup, the editor's staging ground. */
function trainingSession(match: MatchConfig, registry = FIGHTERS): { session: FightSession; state: Fight } {
  const state = createFightState('street', true, match, registry);
  const session = new FightSession('street', true, state, undefined, match, registry);
  state.phase = 'fighting'; state.resume = 'fighting'; state.countdown = 0;
  state.player.x = 700; state.worker.x = 920;
  state.player.facing = 1; state.worker.facing = -1;
  return { session, state };
}

test('move ownership follows the seated fighters, not the move family or the slot name', () => {
  const story: MatchConfig = { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } };
  assert.equal(fighterMoveSeat(story, 'jab'), 'p1');
  assert.equal(fighterMoveSeat(story, 'poke'), 'p2');
  // The story Officer owns no attack: his seat stages nothing, the Boxer's own moves stay his.
  const precinct: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  assert.equal(fighterMoveSeat(precinct, 'jab'), 'p1');
  assert.equal(fighterMoveSeat(precinct, 'poke'), null);
  assert.equal(fighterMoveSeat(precinct, 'dirtFlick'), null);
  // The Officer in the other seat: the worker-family moves ride the seat that actually holds a worker.
  const swapped: MatchConfig = { p1: 'officer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } };
  assert.equal(fighterMoveSeat(swapped, 'poke'), 'p2');
  assert.equal(fighterMoveSeat(swapped, 'jab'), null);
  // Mirrors: both occupants own the kind, so the family's own seat keeps the stage.
  assert.equal(fighterMoveSeat({ ...story, p1: 'worker', p2: 'worker' }, 'poke'), 'p2');
  assert.equal(fighterMoveSeat({ ...story, p1: 'boxer', p2: 'boxer' }, 'jab'), 'p1');
  // An unknown id is a named registry error, never a silent seat.
  assert.throws(() => fighterMoveSeat({ ...story, p2: 'nobody' as string }, 'jab'),
    (error: unknown): boolean => error instanceof Error && error.message.includes('nobody'));
});

test('the training preview stages an owned move on its owner and refuses one nobody owns', () => {
  const precinct = trainingSession({ p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } });
  assert.throws(() => precinct.session.training.previewAction('poke', 0), /no fighter in the current lineup owns/i);
  assert.equal(precinct.state.worker.action, null, 'the idle-only seat never gets staged');
  assert.equal(precinct.state.player.action, null);
  precinct.session.training.previewAction('jab', 0);
  const staged = precinct.state.player.action as Fight['player']['action'];
  assert.equal(staged?.kind, 'jab', 'the Boxer stages his own move');

  const swapped = trainingSession({ p1: 'officer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
  assert.throws(() => swapped.session.training.previewAction('jab', 0), /no fighter in the current lineup owns/i);
  swapped.session.training.previewAction('poke', 0);
  assert.equal(swapped.state.worker.action?.kind, 'poke', 'the worker seat stages the worker move');
  assert.equal(swapped.state.player.action, null);
});

test('an additional descriptor with valid owned assets needs no name, render or load branch', () => {
  // Two test-only descriptors reusing owned art, clips and name keys: one rides
  // the full worker pose system, one is an idle-fallback like the Officer.
  const trainee = { ...FIGHTERS.descriptor('worker'), id: 'trainee' } as unknown as FighterDescriptor;
  const cadet = { ...FIGHTERS.descriptor('officer'), id: 'cadet' } as unknown as FighterDescriptor;
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker'), trainee, cadet]);
  const match: MatchConfig = { p1: 'trainee', p2: 'cadet', controllers: { p1: 'human', p2: 'ai' } };

  // The session accepts both seats; names, genitive and portrait resolve through the descriptor alone.
  const { state } = trainingSession(match, registry);
  assert.equal(state.player.maxHp, state.worker.maxHp, 'the cloned descriptors keep their catalog vitals');
  assert.equal(fighterName('trainee', registry), 'РАБОЧИЙ');
  assert.equal(fighterName('cadet', registry), 'УЧАСТКОВЫЙ');
  assert.equal(fighterDisplayNameGenitive('cadet', registry), 'Участкового');
  assert.ok(fighterPortraitUrl('cadet', registry).endsWith(FIGHTERS.descriptor('officer').portrait));

  // The render path draws each seat from its own descriptor: the worker-family
  // trainee rides the pose system, the idle-fallback cadet keeps his cels and
  // mirror, in either slot order and with no id checked anywhere.
  const draws = fighterSprites(state.player, false, manifest, 0, null, false, false, undefined, undefined, undefined, 'trainee', registry);
  assert.equal(draws.length, 1);
  assert.equal(draws[0]!.category, 'worker', 'the trainee draws his base set through the worker family');
  assert.equal(draws[0]!.facing, -state.player.facing, 'the worker-family mirror follows the descriptor');
  const mirrored = fighterSprites(state.worker, true, manifest, 0, null, false, false, undefined, undefined, undefined, 'cadet', registry);
  assert.equal(mirrored.length, 1);
  assert.equal(mirrored[0]!.category, FIGHTERS.descriptor('officer').art.spriteSet, 'the cadet draws his declared set');
  assert.equal(mirrored[0]!.facing, -state.worker.facing, 'the idle-fallback family stays mirrored');
  // Slot order never changes the draw: the same fighter in the other seat.
  const flipped = fighterSprites(state.worker, false, manifest, 0, null, false, false, undefined, undefined, undefined, 'cadet', registry);
  assert.equal(flipped[0]!.facing, -state.worker.facing, 'the mirror follows the descriptor, not the slot flag');
  assert.equal(flipped[0]!.category, mirrored[0]!.category);
  // Ownership and the guide crop resolve the same pair.
  assert.equal(fighterMoveSeat(match, 'poke', registry), 'p1', 'the trainee seat owns the worker move');
  assert.equal(fighterMoveSeat(match, 'jab', registry), null, 'neither test descriptor answers a Boxer move');
  const state2 = createFightState('street', false, match, registry);
  const preview = previewFighterDraws(state2, manifest, false, registry);
  assert.ok(preview.some(draw => draw.category === FIGHTERS.descriptor('officer').art.spriteSet),
    'the guide preview draws the idle-fallback seat from the running match');
});

test('the generic idle-fallback resolver reproduces the approved Officer drawing exactly', () => {
  const state = createFightState('street', false, { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } });
  new FightSession('street', false, state);
  state.phase = 'fighting'; state.countdown = 0;
  const officer = state.worker;
  for (const walk of [0, 64, 134.5, 250, 388.9, 777]) {
    officer.walk = walk;
    assert.equal(idleFallbackPose('officer', officer, 0), officerPose(officer, 0), `walk ${walk}`);
  }
  officer.walk = null;
  for (const time of [0, .37, .73, 1.2, 2.9]) {
    assert.equal(idleFallbackPose('officer', officer, time), officerPose(officer, time), `idle time ${time}`);
  }
});

test('the story Officer session still walks on the shared resolver', () => {
  const state = createFightState('street', false, { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } });
  const session = new FightSession('street', false, state);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 400; state.worker.x = 1200;
  state.player.facing = 1; state.worker.facing = -1;
  session.start();
  const startX = state.worker.x;
  for (let i = 0; i < 120; i++) session.step(idleInput(), dt);
  assert.ok(state.worker.x < startX, 'the Officer closes the distance on his declared walk');
  assert.ok(idleFallbackPose('officer', state.worker, state.time) >= 0);
});
