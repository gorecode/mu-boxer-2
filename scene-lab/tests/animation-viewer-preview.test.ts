import assert from 'node:assert/strict';
import { test } from 'node:test';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { characterById } from '../src/animation-viewer/catalog.ts';
import { buildScene } from '../src/animation-viewer/scenarios.ts';
import { PreviewPlayer } from '../src/animation-viewer/player.ts';
import { scenePreviewBounds, scenePreviewCrop } from '../src/animation-viewer/preview-frame.ts';
import { fitPreviewCrop, previewDrawBounds, previewFighterDraws, type GuideCrop, type PreviewBounds } from '../src/fight/guide-frame.ts';
import { apply, spriteMatrix, type SpriteDraw, type SpriteManifest } from '../src/fight/sprite.ts';
import { stepFight } from '../src/fight/model.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';

const manifest = manifestJson as SpriteManifest;
const ARENA_W = 1600, ARENA_H = 900, ASPECT = 16 / 9;
const attackScenes = characterById('boxer').scenes.filter(scene => scene.kind === 'attack');

function spriteCorners(draws: readonly SpriteDraw[]): [number, number][] {
  return draws.flatMap(draw => {
    const matrix = spriteMatrix(draw);
    const { width, height } = draw.frame;
    return ([[0, 0], [width, 0], [0, height], [width, height]] as const).map(([x, y]) => apply(matrix, x, y));
  });
}

function near(actual: number, expected: number, tolerance = 1.5): boolean {
  return Math.abs(actual - expected) <= tolerance;
}

/** Replays a scene through the real model and hands every state to the check. */
function eachState(meta: (typeof attackScenes)[number], check: (corners: [number, number][]) => void): void {
  const scene = buildScene('boxer', meta, 'hit');
  const fight = scene.setup();
  for (let step = 0; step <= scene.steps; step++) {
    check(spriteCorners(previewFighterDraws(fight, manifest, false)));
    if (step < scene.steps) stepFight(fight, scene.input(step), STEP_SECONDS);
  }
}

function expectInside(crop: GuideCrop, points: readonly [number, number][], where: string): void {
  for (const [x, y] of points) {
    if (x < -1 || y < -1 || x > ARENA_W + 1 || y > ARENA_H + 1) continue;
    assert.ok(x >= crop.sx - 1.5 && x <= crop.sx + crop.sw + 1.5, `${where}: x ${x.toFixed(1)} outside crop`);
    assert.ok(y >= crop.sy - 1.5 && y <= crop.sy + crop.sh + 1.5, `${where}: y ${y.toFixed(1)} outside crop`);
  }
}

test('every reference card frames both fighters over the whole move, with real 16:9 arena bounds', () => {
  for (const meta of attackScenes) {
    const scene = buildScene('boxer', meta, 'hit');
    const crop = scenePreviewCrop(scene, manifest, false);
    assert.ok(Math.abs(crop.sw / crop.sh - ASPECT) < 1e-6, `${meta.id}: crop is not 16:9`);
    assert.ok(crop.sw > 0 && crop.sw <= ARENA_W && crop.sh > 0 && crop.sh <= ARENA_H, `${meta.id}: crop outside the arena`);
    assert.ok(crop.sx >= 0 && crop.sy >= 0 && crop.sx + crop.sw <= ARENA_W + 1e-6 && crop.sy + crop.sh <= ARENA_H + 1e-6,
      `${meta.id}: crop leaves the arena`);
    assert.deepEqual(scenePreviewCrop(scene, manifest, false), crop, `${meta.id}: composition must stay stable`);
    const bounds = scenePreviewBounds(scene, manifest, false);
    assert.ok(bounds && [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite), `${meta.id}: bounds are finite`);

    let tallest = 0;
    eachState(meta, points => {
      expectInside(crop, points, meta.id);
      const top = Math.min(...points.map(([, y]) => y));
      const bottom = Math.max(...points.map(([, y]) => y));
      tallest = Math.max(tallest, bottom - top);
    });
    assert.ok(tallest >= crop.sh * .75, `${meta.id}: the pair is too small in the card (${tallest.toFixed(0)} of ${crop.sh.toFixed(0)})`);
    assert.ok(crop.sy < 470, `${meta.id}: the card no longer uses the old lower band`);
  }
});

test('the card keeps the heel-slide side switch, its fallen victim and the uppercut hop in frame', () => {
  const heelSlide = attackScenes.find(scene => scene.id === 'heelSlide')!;
  const crop = scenePreviewCrop(buildScene('boxer', heelSlide, 'hit'), manifest, false);
  let switched = false, floored = false;
  eachState(heelSlide, points => {
    expectInside(crop, points, 'heelSlide');
  });
  const scene = buildScene('boxer', heelSlide, 'hit');
  const fight = scene.setup();
  for (let step = 0; step <= scene.steps; step++) {
    if (fight.player.x > fight.worker.x) switched = true;
    if (fight.worker.reaction === 'down' || fight.worker.hp === 0 || fight.transfer) floored = true;
    if (step < scene.steps) stepFight(fight, scene.input(step), STEP_SECONDS);
  }
  assert.ok(switched, 'heelSlide must cross to the other side');
  assert.ok(floored, 'heelSlide must knock the worker down');
  assert.ok(crop.sw > 1400, 'the long slide keeps its trajectory in one frame');

  const rising = attackScenes.find(scene => scene.id === 'rising')!;
  const risingCrop = scenePreviewCrop(buildScene('boxer', rising, 'hit'), manifest, false);
  let hop = 0, top = Infinity;
  eachState(rising, points => {
    expectInside(risingCrop, points, 'rising');
    top = Math.min(top, ...points.map(([, y]) => y));
  });
  const risingScene = buildScene('boxer', rising, 'hit');
  const risingFight = risingScene.setup();
  for (let step = 0; step <= risingScene.steps; step++) {
    hop = Math.max(hop, risingFight.player.y);
    if (step < risingScene.steps) stepFight(risingFight, risingScene.input(step), STEP_SECONDS);
  }
  assert.ok(hop > 20, 'rising uppercut leaves the ground');
  assert.ok(risingCrop.sy <= top + 1.5, 'the hop apex stays under the top edge');

  const ram = attackScenes.find(scene => scene.id === 'ram')!;
  const ramCrop = scenePreviewCrop(buildScene('boxer', ram, 'hit'), manifest, false);
  const ramScene = buildScene('boxer', ram, 'hit');
  const ramFight = ramScene.setup();
  let reachPastBody = 0;
  for (let step = 0; step <= ramScene.steps; step++) {
    const points = spriteCorners(previewFighterDraws(ramFight, manifest, false));
    expectInside(ramCrop, points, 'ram');
    reachPastBody = Math.max(reachPastBody, ...points.map(([x]) => x - ramFight.player.x));
    if (step < ramScene.steps) stepFight(ramFight, ramScene.input(step), STEP_SECONDS);
  }
  assert.ok(reachPastBody > 180, 'the ram slide reach stays inside the card');
});

test('a mirrored scene keeps the same card contract, so the frame is not right-side-only', () => {
  const meta = attackScenes.find(scene => scene.id === 'heelSlide')!;
  const standard = buildScene('boxer', meta, 'hit');
  const mirrored = {
    ...standard,
    setup() {
      const fight = standard.setup();
      for (const fighter of [fight.player, fight.worker]) {
        fighter.x = ARENA_W - fighter.x;
        fighter.facing = fighter.facing === 1 ? -1 : 1;
      }
      return fight;
    },
  };
  const crop = scenePreviewCrop(mirrored, manifest, true);
  assert.ok(Math.abs(crop.sw / crop.sh - ASPECT) < 1e-6);
  assert.ok(crop.sx >= 0 && crop.sy >= 0 && crop.sx + crop.sw <= ARENA_W + 1e-6 && crop.sy + crop.sh <= ARENA_H + 1e-6);
  const fight = mirrored.setup();
  for (let step = 0; step <= mirrored.steps; step++) {
    expectInside(crop, spriteCorners(previewFighterDraws(fight, manifest, true)), 'mirrored heelSlide');
    if (step < mirrored.steps) stepFight(fight, mirrored.input(step), STEP_SECONDS);
  }

  const bounds = scenePreviewBounds(standard, manifest, false)!;
  const mirroredBounds: PreviewBounds = { minX: ARENA_W - bounds.maxX, minY: bounds.minY, maxX: ARENA_W - bounds.minX, maxY: bounds.maxY };
  const original = fitPreviewCrop(bounds), flipped = fitPreviewCrop(mirroredBounds);
  assert.ok(near(flipped.sw, original.sw, 1e-6) && near(flipped.sh, original.sh, 1e-6));
  assert.ok(near(flipped.sx, ARENA_W - original.sx - original.sw, 1e-6), 'the window mirrors around the arena centre');
});

test('missing, empty or non-finite transforms degrade to a finite whole-arena frame', () => {
  const full = { sx: 0, sy: 0, sw: ARENA_W, sh: ARENA_H };
  assert.deepEqual(fitPreviewCrop(null), full);
  assert.deepEqual(fitPreviewCrop({ minX: NaN, minY: 0, maxX: 1, maxY: 1 }), full);
  assert.equal(previewDrawBounds([]), null);
  const draw = previewFighterDraws(buildScene('boxer', attackScenes[0], 'hit').setup(), manifest, false)[0];
  assert.equal(previewDrawBounds([{ ...draw, x: NaN }]), null);
  const mixed = previewDrawBounds([{ ...draw, x: NaN }, draw]);
  assert.ok(mixed && [mixed.minX, mixed.minY, mixed.maxX, mixed.maxY].every(Number.isFinite), 'a valid drawing still yields finite bounds');
  const crop = fitPreviewCrop(mixed);
  assert.ok(Number.isFinite(crop.sx) && Number.isFinite(crop.sy) && Number.isFinite(crop.sw) && Number.isFinite(crop.sh));
});

test('the playback still reaches the contact frame used by the static card', () => {
  for (const meta of attackScenes) {
    const player = new PreviewPlayer(buildScene('boxer', meta, 'hit'));
    const strike = player.marks().find(mark => mark.kind === 'strike');
    assert.ok(strike, `${meta.id}: no strike window`);
    player.seek(strike.step + 2);
    assert.ok(player.state.time > 0, `${meta.id}: static card seeks into the move`);
  }
});
