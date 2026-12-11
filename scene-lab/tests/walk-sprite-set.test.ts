import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actorSprite, idleFallbackSprite, idleFallbackWalkDraw } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { apply, fighterSprites, spriteMatrix, type SpriteDraw } from '../src/fight/sprite.ts';
import { validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import { createFightState, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';
import { moves } from '../src/fight/moves.ts';
import { previewDrawBounds, previewFighterDraws, guidePreviewCrop } from '../src/fight/guide-frame.ts';
import { resolveScene, sceneMarks } from '../src/animation-viewer/scenarios.ts';
import type { Fight, Fighter } from '../src/fight/types.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { walkSetRegistry, WALKER_ID, WALKER_WALK_STRIDE } from './fixtures/walk-set-fighter.ts';

const registry = walkSetRegistry();
const manifest: SpriteManifest = validateSpriteManifest(manifestJson);
const dt = STEP_SECONDS;

/**
 * The #543 fixture: idle cels and state poses from the Officer set, the walk
 * clip from the separate `walk` set (the Boxer strip). A live walk drawing
 * must resolve its sprite set and frame index together — the drawing, the
 * frame registration, the hurt envelope and the preview crop follow one
 * resolution.
 */

/** The declared clip position of a walked phase: an even division of the stride, as the resolver computes it. */
const expectedWalkDraw = (walk: number): number => {
  const phase = ((walk % WALKER_WALK_STRIDE) + WALKER_WALK_STRIDE) % WALKER_WALK_STRIDE;
  return Math.min(3, Math.floor(phase / (WALKER_WALK_STRIDE / 4)));
};

interface WalkerHost { session: FightSession; s: Fight; walker: Fighter; walkerSeat: 'player' | 'worker' }

/** A fighting-phase session with the walker seated where the test needs him. */
function host(walkerSeat: 'player' | 'worker', walkerX: number, facing: 1 | -1): WalkerHost {
  const p1 = walkerSeat === 'player' ? WALKER_ID : 'boxer';
  const p2 = walkerSeat === 'player' ? 'boxer' : WALKER_ID;
  const s = createFightState('street', false, { p1, p2, controllers: { p1: 'human', p2: 'ai' } }, registry);
  const session = new FightSession('street', false, s, undefined, undefined, registry);
  s.phase = 'fighting'; s.countdown = 0;
  s[walkerSeat].x = walkerX;
  s[walkerSeat === 'player' ? 'worker' : 'player'].x = walkerX < 800 ? 1300 : 300;
  s.player.facing = 1; s.worker.facing = -1;
  s[walkerSeat].facing = facing;
  return { session, s, walker: s[walkerSeat], walkerSeat };
}

const dispose = (h: WalkerHost): void => h.session.dispose();

/** The walker seat's draw list, through the renderer's own call shape. */
const walkerSprites = (h: WalkerHost): SpriteDraw[] => fighterSprites(
  h.walker, h.walkerSeat === 'worker', manifest, h.s.time, null, false, false, undefined, undefined, moves, WALKER_ID, registry);

test('the fixture registers an idle-fallback fighter with distinct idle and walk sets', () => {
  const d = registry.descriptor(WALKER_ID);
  assert.equal(d.art.spriteSet, 'officer');
  assert.equal(d.art.reactions, 'idle');
  assert.deepEqual([...d.art.idle.poses], [1]);
  assert.deepEqual([...d.art.walk!.poses], [0, 1, 2, 3]);
  assert.equal(d.art.walk!.set, 'walk', 'the walk clip declares its own sprite set');
  assert.equal(d.art.walk!.stride, WALKER_WALK_STRIDE);
  assert.equal(WALKER_WALK_STRIDE, registry.descriptor('boxer').art.walk!.stride, 'the strip rides the Boxer walk set\'s registered stride');
});

test('a live walk drawing resolves its sprite set and frame index together, in either seat and facing', () => {
  for (const walkerSeat of ['player', 'worker'] as const) {
    for (const facing of [1, -1] as const) {
      const h = host(walkerSeat, facing === 1 ? 500 : 1100, facing);
      const where = `${walkerSeat} seat facing ${facing}`;
      // Idle: the declared idle cel of the base set.
      assert.deepEqual(idleFallbackSprite(WALKER_ID, h.walker, h.s.time, registry),
        { category: 'officer', index: 1 }, `${where}: idle`);
      let [sprite] = walkerSprites(h);
      assert.deepEqual(sprite, { ...sprite, category: 'officer', index: 1, frame: manifest.officer[1], facing });
      // Each drawing of the declared strip at a phase inside its band: the
      // audited defect selected the drawing from the idle set instead.
      for (const phase of [10, 45, 80, 115, 134 + 10]) {
        h.walker.walk = phase;
        const draw = idleFallbackWalkDraw(WALKER_ID, h.walker, registry);
        assert.equal(draw, expectedWalkDraw(phase), `${where}: walk ${phase}`);
        const selection = actorSprite(h.walker, walkerSeat === 'worker', WALKER_ID, h.s.time, registry);
        assert.deepEqual(selection, { category: 'walk', index: draw }, `${where}: resolver at walk ${phase}`);
        [sprite] = walkerSprites(h);
        assert.equal(sprite!.category, 'walk', `${where}: draw list at walk ${phase}`);
        assert.equal(sprite!.index, draw);
        assert.deepEqual(sprite!.frame, manifest.walk[draw!], `${where}: the frame comes from the walk set`);
        assert.notDeepEqual(sprite!.frame, manifest.officer[sprite!.index], `${where}: not the idle set registration`);
        assert.equal(sprite!.facing, facing, `${where}: the boxer-family mirror follows facing in either seat`);
      }
      h.walker.walk = null;
      assert.deepEqual(idleFallbackSprite(WALKER_ID, h.walker, h.s.time, registry), { category: 'officer', index: 1 }, `${where}: idle again`);
      [sprite] = walkerSprites(h);
      assert.equal(sprite!.category, 'officer');
      assert.equal(sprite!.index, 1);
      dispose(h);
    }
  }
});

test('the walk cycle engages and clears through the real input path', () => {
  const h = host('player', 500, 1);
  for (let i = 0; i < 90 && h.walker.walk === null; i++) h.session.step({ ...idleInput(), right: true }, dt);
  assert.ok(h.walker.walk !== null, 'holding right engages the declared walk cycle');
  const selection = actorSprite(h.walker, false, WALKER_ID, h.s.time, registry);
  assert.equal(selection.category, 'walk', 'the live cycle resolves from the walk set');
  for (let i = 0; i < 30; i++) h.session.step(idleInput(), dt);
  assert.equal(h.walker.walk, null, 'releasing the direction clears the cycle');
  assert.deepEqual(idleFallbackSprite(WALKER_ID, h.walker, h.s.time, registry), { category: 'officer', index: 1 });
  dispose(h);
});

test('stationary and passive reaction art resolves from the declared idle set', () => {
  const h = host('player', 500, 1);
  const walker = h.walker;
  const reset = (): void => {
    walker.crouch = false; walker.blocking = false; walker.hurt = 0;
    walker.reaction = null; walker.y = 0; walker.walk = null;
  };
  const states: readonly [string, () => void, number][] = [
    ['crouch', () => { walker.crouch = true; }, 11],
    ['block high', () => { walker.blocking = true; }, 12],
    ['block low', () => { walker.crouch = true; walker.blocking = true; }, 13],
    ['hurt', () => { walker.hurt = .5; }, 14],
    ['falling', () => { walker.reaction = 'down'; walker.y = 10; }, 15],
    ['grounded', () => { walker.reaction = 'down'; }, 16],
  ];
  for (const [name, apply, cel] of states) {
    reset();
    apply();
    assert.deepEqual(idleFallbackSprite(WALKER_ID, walker, h.s.time, registry),
      { category: 'officer', index: cel }, `${name}: the declared state cel of the idle set`);
    const [sprite] = walkerSprites(h);
    assert.equal(sprite!.category, 'officer', `${name}: the Canvas draw stays in the idle set`);
    assert.deepEqual(sprite!.frame, manifest.officer[cel], `${name}: the idle set frame registration`);
  }
  reset();
  dispose(h);
});

test('the walk hurt envelope follows the same resolution as the drawing', () => {
  const h = host('player', 500, 1);
  const world = (x: number, facing: number) => (b: { left: number; right: number; bottom: number; top: number }) => ({
    left: x + (facing === 1 ? b.left : -b.right), right: x + (facing === 1 ? b.right : -b.left),
    bottom: b.bottom, top: b.top,
  });
  h.walker.walk = 60;
  const hurt = fighterGeometry(h.walker, false, moves, WALKER_ID, registry).hurt;
  assert.deepEqual(hurt, combatData.geometry.officer.map(world(h.walker.x, h.walker.facing)),
    'a walk set outside the officer art keeps the idle envelope, mirrored with facing');
  assert.equal(hurt[0]!.bottom, 0, 'the envelope starts on the ground');
  h.walker.facing = -1;
  const mirrored = fighterGeometry(h.walker, false, moves, WALKER_ID, registry).hurt;
  assert.deepEqual(mirrored, combatData.geometry.officer.map(world(h.walker.x, -1)), 'mirrored with facing');
  // The shipped Officer keeps his measured walk C boxes through the same declared clip.
  const officer = host('worker', 1100, -1);
  officer.walker.walk = (60.5 + 134) / 2;
  const officerHurt = fighterGeometry(officer.walker, true, moves, 'officer', registry).hurt;
  assert.deepEqual(officerHurt, combatData.geometry.officerWalk[1]!.map(b => ({
    left: officer.walker.x + (officer.walker.facing === 1 ? b.left : -b.right),
    right: officer.walker.x + (officer.walker.facing === 1 ? b.right : -b.left),
    bottom: b.bottom, top: b.top,
  })), 'the approved walk C boxes stay registered for the shipped clip');
  dispose(officer);
  dispose(h);
});

test('the preview crop follows the walk-set frame registration', () => {
  const h = host('player', 500, 1);
  h.walker.walk = 80;
  const draws = previewFighterDraws(h.s, manifest, false, registry);
  const walkerDraw = draws.find(draw => draw.category === 'walk');
  assert.ok(walkerDraw, 'the preview draws the walking seat from the walk set');
  assert.deepEqual(walkerDraw!.frame, manifest.walk[walkerDraw!.index], 'the crop input carries the walk-set registration');
  // The transformed silhouette spans the walk-set frame: 500 px at scale 1.19,
  // not the officer idle cel's 452 px at 1.07.
  const walkerBounds = previewDrawBounds([walkerDraw!]);
  assert.ok(walkerBounds);
  assert.ok(Math.abs((walkerBounds.maxX - walkerBounds.minX) - manifest.walk[walkerDraw!.index].width * manifest.walk[walkerDraw!.index].scale) < 1e-9,
    'the silhouette width matches the walk-set frame at its registered scale');
  // The crop computed from the same draws keeps the whole silhouette inside the window.
  const crop = guidePreviewCrop(h.s, manifest, false, registry);
  for (const [x, y] of [[0, 0], [walkerDraw!.frame.width, 0], [0, walkerDraw!.frame.height], [walkerDraw!.frame.width, walkerDraw!.frame.height]] as const) {
    const [ax, ay] = apply(spriteMatrix(walkerDraw!), x, y);
    assert.ok(ax >= crop.sx - 1e-9 && ax <= crop.sx + crop.sw + 1e-9, `silhouette x ${ax.toFixed(1)} inside crop x ${crop.sx.toFixed(1)}..${(crop.sx + crop.sw).toFixed(1)}`);
    assert.ok(ay >= crop.sy - 1e-9 && ay <= crop.sy + crop.sh + 1e-9, `silhouette y ${ay.toFixed(1)} inside crop y ${crop.sy.toFixed(1)}..${(crop.sy + crop.sh).toFixed(1)}`);
  }
  dispose(h);
});

test('the animation viewer marks the walker\'s walk scenes from the walk set', () => {
  for (const stateId of ['walkFwd', 'walkBack'] as const) {
    const scene = resolveScene(WALKER_ID, stateId, null, registry);
    const marks = sceneMarks(scene).filter(mark => mark.kind === 'sprite');
    assert.ok(marks.some(mark => /^walk-\d$/.test(mark.label)),
      `${stateId} marks the walk-set drawings, got: ${marks.map(mark => mark.label).join(', ')}`);
  }
});
