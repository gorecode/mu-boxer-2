import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moves, workerAttacks, type Attack } from '../src/fight/moves.ts';
import { characters, characterById, copyFor, sceneById, supportsOutcome } from '../src/animation-viewer/catalog.ts';
import { buildScene, resolveScene, STEP } from '../src/animation-viewer/scenarios.ts';
import { PreviewPlayer } from '../src/animation-viewer/player.ts';
import { parseView, serializeView } from '../src/animation-viewer/url.ts';

const boxerScenes = characterById('boxer').scenes;
const attackScenes = boxerScenes.filter(scene => scene.kind === 'attack');

function replay(player: PreviewPlayer, steps: number): void {
  for (let index = 0; index < steps && player.currentStep < player.totalSteps; index++) {
    player.seek(player.currentStep + 1);
  }
}

test('catalog covers every real move definition of both characters', () => {
  const covered = new Set(characters.flatMap(character => character.scenes.map(scene => scene.move)));
  for (const move of Object.keys(moves) as Attack[]) assert.ok(covered.has(move), `missing scene for ${move}`);
  const workerSceneIds = new Set(characters[1].scenes.map(scene => scene.id));
  for (const move of workerAttacks) assert.ok(workerSceneIds.has(move));
  for (const scene of attackScenes) {
    assert.ok(scene.move && moves[scene.move], `scene ${scene.id} references a real move`);
    assert.ok(supportsOutcome(scene));
    assert.ok(copyFor(characters[0], scene), `missing reference copy for ${scene.id}`);
  }
  assert.equal(attackScenes.filter(scene => scene.move === 'heavy').length, 2, 'both heavy hands are listed');
});

test('attack scenes cover the move duration, stay deterministic and split outcomes', () => {
  for (const scene of attackScenes) {
    const move = moves[scene.move!];
    const total = move.windup + move.active + move.recovery;
    for (const outcome of ['hit', 'block', 'whiff'] as const) {
      const built = buildScene('boxer', scene, outcome);
      assert.ok(built.steps * STEP >= total + .3, `${scene.id}/${outcome}: timeline too short`);
      const twin = new PreviewPlayer(buildScene('boxer', scene, outcome));
      const other = new PreviewPlayer(buildScene('boxer', scene, outcome));
      replay(twin, 40);
      replay(other, 40);
      assert.ok(Math.abs(twin.state.player.x - other.state.player.x) < 1e-9, `${scene.id}/${outcome}: not deterministic`);
    }
    const contact = Math.ceil((move.windup + move.active * .2 + .02) / STEP);
    const hit = new PreviewPlayer(buildScene('boxer', scene, 'hit'));
    const whiff = new PreviewPlayer(buildScene('boxer', scene, 'whiff'));
    replay(hit, Math.min(contact, hit.totalSteps));
    replay(whiff, Math.min(contact, whiff.totalSteps));
    assert.notEqual(hit.state.worker.reaction, whiff.state.worker.reaction, `${scene.id}: outcomes do not differ`);
  }
});

test('heavy punch shows a different approved key per hand at contact', () => {
  const left = new PreviewPlayer(buildScene('boxer', sceneById(characters[0], 'heavy-left'), 'hit'));
  const right = new PreviewPlayer(buildScene('boxer', sceneById(characters[0], 'heavy-right'), 'hit'));
  const contact = Math.ceil((moves.heavy.windup + moves.heavy.active / 2) / STEP);
  replay(left, contact); replay(right, contact);
  assert.equal(`${left.selection().category}-${left.selection().index}`, 'boxer-12');
  assert.equal(`${right.selection().category}-${right.selection().index}`, 'boxer-13');
});

test('ram hit branch lands both strikes, whiff branch skips the second one', () => {
  const move = moves.ram;
  const hit = new PreviewPlayer(buildScene('boxer', sceneById(characters[0], 'ram'), 'hit'));
  const whiff = new PreviewPlayer(buildScene('boxer', sceneById(characters[0], 'ram'), 'whiff'));
  replay(hit, Math.ceil((move.windup + move.active + .1) / STEP));
  assert.deepEqual(hit.state.player.action?.contacts, [0, 1]);
  assert.equal(hit.state.player.action?.opening, 'hit');
  replay(whiff, Math.ceil((move.windup + move.active + .1) / STEP));
  assert.ok(!whiff.state.player.action?.contacts?.length, 'no contacts on whiff');
});

test('lowHigh versus a held low block: standing up in time blocks both strikes', () => {
  const player = new PreviewPlayer(buildScene('worker', sceneById(characters[1], 'lowHigh'), 'block'));
  let contacts: number[] = [], minGuard = 100, minHp = player.state.player.maxHp;
  for (let step = 0; step <= player.totalSteps; step++) {
    player.seek(step);
    const worker = player.state.worker.action, defender = player.state.player;
    if (worker?.contacts?.length) contacts = [...worker.contacts];
    minGuard = Math.min(minGuard, defender.guard);
    minHp = Math.min(minHp, defender.hp);
  }
  assert.deepEqual(contacts, [0, 1]);
  assert.ok(minGuard < 100, 'both strikes consumed guard');
  assert.equal(minHp, player.state.player.maxHp, 'correct stand-up timing keeps health');
});

test('seek backward and forward restore the exact same state', () => {
  const player = new PreviewPlayer(buildScene('boxer', sceneById(characters[0], 'heelSlide'), 'hit'));
  const target = Math.floor(player.totalSteps / 2);
  replay(player, target);
  const forwardX = player.state.player.x, forwardStep = player.currentStep;
  player.seek(forwardStep - 20);
  player.seek(forwardStep);
  assert.equal(player.state.player.x, forwardX);
  assert.equal(player.currentStep, forwardStep);
});

test('marks are ordered and include a strike window for attacks', () => {
  const player = new PreviewPlayer(buildScene('boxer', sceneById(characters[0], 'jab'), 'hit'));
  const marks = player.marks();
  assert.ok(marks.some(mark => mark.kind === 'strike'), 'strike window not found');
  for (let index = 1; index < marks.length; index++) assert.ok(marks[index].step >= marks[index - 1].step);
  assert.ok(marks.every(mark => mark.step >= 0 && mark.step <= player.totalSteps));
});

test('walk moves the root through the model, KO replays the real ending stages', () => {
  const walk = new PreviewPlayer(resolveScene('boxer', 'walkFwd', null));
  replay(walk, Math.floor(walk.totalSteps / 2));
  assert.ok(Math.abs(walk.state.player.velocity) > 50, 'walking must run through the model');
  assert.notEqual(walk.state.player.walk, null, 'walk cycle is active');
  const ko = new PreviewPlayer(resolveScene('boxer', 'ko', null));
  replay(ko, ko.totalSteps);
  assert.equal(ko.state.phase, 'loss');
  assert.equal(ko.state.ending?.stage, 'fade');
  const workerKo = new PreviewPlayer(resolveScene('worker', 'ko', null));
  replay(workerKo, workerKo.totalSteps);
  assert.equal(workerKo.state.phase, 'win');
});

test('worker approach and retreat run the real AI branches', () => {
  const approach = new PreviewPlayer(resolveScene('worker', 'walkFwd', null));
  replay(approach, Math.floor(approach.totalSteps / 2));
  assert.equal(approach.state.brain.intent, 'wait');
  assert.ok(Math.abs(approach.state.worker.velocity) > 50);
  const retreat = new PreviewPlayer(resolveScene('worker', 'walkBack', null));
  replay(retreat, retreat.totalSteps);
  assert.ok(retreat.state.worker.x > 1020, 'worker retreated away');
});

test('invalid address falls back to a safe default view', () => {
  const view = parseView(new URLSearchParams('?char=bandit&id=nope&out=sideways&side=7&speed=99&zoom=42&t=-3'));
  assert.equal(view.char, 'boxer');
  assert.equal(view.sceneId, 'jab');
  assert.equal(view.outcome, 'hit');
  assert.equal(view.side, 1);
  assert.equal(view.speed, 1);
  assert.equal(view.zoom, 1.5);
  assert.equal(view.t, 0);
  const worker = parseView(new URLSearchParams('?char=worker&id=spin'));
  assert.equal(worker.char, 'worker');
  assert.equal(worker.sceneId, 'spin');
});

test('address round-trip keeps the selection', () => {
  const view = parseView(new URLSearchParams('?char=worker&id=sweep&out=block&side=-1&speed=0.5&zoom=2&t=1.25'));
  const back = parseView(new URLSearchParams(serializeView(view).slice(1)));
  assert.deepEqual(back, view);
});

test('switching scenes resets playback without stale state', () => {
  const player = new PreviewPlayer(resolveScene('boxer', 'jab', 'hit'));
  replay(player, Math.floor(player.totalSteps / 2));
  player.setScene('boxer', sceneById(characters[0], 'cross'), 'hit');
  assert.equal(player.currentStep, 0);
  assert.equal(player.state.player.action?.kind, 'cross');
  assert.ok(!player.state.player.action?.contacts?.length);
});
