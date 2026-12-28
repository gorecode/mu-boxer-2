import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ARENA, FightCamera, cameraExtent, defaultCameraSettings, fitCamera, identityCamera, updateCamera, visibleWorld,
  type CameraFraming,
} from '../src/fight/camera.ts';
import { createFight } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { STEP } from '../src/lab-common/scenario-script.ts';

const close = (a: number, b: number, epsilon = 1e-6): void => assert.ok(Math.abs(a - b) <= epsilon, `${a} != ${b}`);

function closePair(): ReturnType<typeof createFight> {
  const fight = createFight();
  fight.player.x = 700; fight.worker.x = 840;
  return fight;
}

function assertWindowInsideArena(state: ReturnType<typeof identityCamera>): void {
  const visible = visibleWorld(state);
  assert.ok(Number.isFinite(state.scale) && state.scale >= 1 - 1e-9);
  assert.ok(visible.left >= -1e-6 && visible.top >= -1e-6);
  assert.ok(visible.right <= ARENA.width + 1e-6 && visible.bottom <= ARENA.height + 1e-6);
}

test('the host camera follows by default, resets to a fresh fit and keeps the baseline when disabled', () => {
  const fight = closePair();
  const follow = new FightCamera();
  assert.equal(follow.active, true);
  follow.reset(fight);
  assert.ok(follow.snapshot.scale > 1.1);
  assert.deepEqual(follow.snapshot, fitCamera(fight, defaultCameraSettings().maxZoom));

  const disabled = new FightCamera({ enabled: false });
  assert.equal(disabled.active, false);
  disabled.reset(fight);
  disabled.update(fight, STEP);
  assert.deepEqual(disabled.snapshot, identityCamera());
  assert.deepEqual(disabled.view(), { scale: 1, x: 0, y: 0 });

  const baseline = new FightCamera();
  baseline.setBaseline(true);
  assert.equal(baseline.active, false);
  baseline.reset(fight);
  assert.deepEqual(baseline.view(), { scale: 1, x: 0, y: 0 });
  baseline.setBaseline(false);
  baseline.reset(fight);
  assert.ok(baseline.snapshot.scale > 1.1);
});

test('reduced motion keeps the prototype baseline view even when the host enables the camera', () => {
  const fight = closePair();
  const camera = new FightCamera({ reducedMotion: true });
  assert.equal(camera.active, false);
  camera.reset(fight);
  camera.update(fight, STEP);
  assert.deepEqual(camera.snapshot, identityCamera());
  assert.deepEqual(camera.view(), { scale: 1, x: 0, y: 0 });
});

test('a restart starts from the new fight fit instead of inheriting the previous frame', () => {
  const far = createFight();
  far.player.x = ARENA.left; far.worker.x = ARENA.right;
  const near = closePair();
  const camera = new FightCamera();
  camera.reset(far);
  assert.deepEqual(camera.snapshot, fitCamera(far, defaultCameraSettings().maxZoom));
  camera.reset(near);
  assert.deepEqual(camera.snapshot, fitCamera(near, defaultCameraSettings().maxZoom));
  assert.ok(camera.snapshot.scale > 1.1);
});

test('camera reads accept the host live view and never mutate the fight', () => {
  const session = new FightSession('street');
  const view = session.view();
  const before = structuredClone(view);
  const camera = new FightCamera();
  camera.reset(view);
  for (let i = 0; i < 120; i++) camera.update(view, STEP);
  assert.deepEqual(view, before);
  assertWindowInsideArena(camera.snapshot);
  session.dispose();
});

test('rising, flight, down and K.O. extents keep both fighters inside the arena window', () => {
  const fight = closePair();
  const settings = defaultCameraSettings();
  const standing = fitCamera(fight, settings.maxZoom);
  assert.ok(standing.scale > 1.1);

  fight.worker.y = 120;
  const rising = fitCamera(fight, settings.maxZoom);
  assert.ok(rising.top <= standing.top);
  assert.ok(visibleWorld(rising).top <= cameraExtent(fight).top + 1e-6);

  fight.worker.y = 0;
  const standingExtent = cameraExtent(fight);
  fight.player.reaction = 'down'; fight.worker.reaction = 'down';
  const downExtent = cameraExtent(fight);
  assert.ok(downExtent.left < standingExtent.left && downExtent.right > standingExtent.right);
  assert.ok(downExtent.top > standingExtent.top);
  assertWindowInsideArena(fitCamera(fight, settings.maxZoom));

  fight.worker.hp = 0; fight.worker.x = ARENA.right; fight.player.x = ARENA.left;
  const ko = fitCamera(fight, settings.maxZoom);
  assert.equal(ko.scale, 1);
  assert.deepEqual(visibleWorld(ko), { left: 0, top: 0, right: ARENA.width, bottom: ARENA.height });

  const midFlight = closePair();
  midFlight.worker.x = 640; midFlight.worker.y = 190;
  const flight = fitCamera(midFlight, settings.maxZoom);
  assert.ok(flight.top < standing.top);
  assertWindowInsideArena(flight);
  for (const f of [midFlight.player, midFlight.worker]) {
    const screenToCentre = (f.x - flight.left) * flight.scale;
    assert.ok(screenToCentre >= 0 && screenToCentre <= ARENA.width);
  }
});

test('both walls clamp the same way and mirrored positions produce mirrored windows', () => {
  const left = closePair();
  left.player.x = ARENA.left; left.worker.x = ARENA.left + 220;
  const leftFit = fitCamera(left);
  assert.equal(leftFit.left, 0);

  const right = closePair();
  right.player.x = ARENA.right - 220; right.worker.x = ARENA.right;
  const rightFit = fitCamera(right);
  close(rightFit.left, ARENA.width - ARENA.width / rightFit.scale, .01);
  assertWindowInsideArena(leftFit);
  assertWindowInsideArena(rightFit);
});

test('non-finite settings and clocks keep the existing safe contract', () => {
  const fight = closePair();
  assert.equal(fitCamera(fight, Number.NaN).scale, 1);
  assert.equal(fitCamera(fight, Infinity).scale, 1);
  assert.equal(fitCamera(fight, -4).scale, 1);

  const start = identityCamera();
  for (const dt of [Number.NaN, Infinity, -1, 0]) {
    const next = updateCamera(start, fight, { maxZoom: Number.NaN, inertia: Number.NaN }, dt);
    assertWindowInsideArena(next);
  }
  const zero = updateCamera({ scale: 1.16, left: 80, top: 130 }, fight, defaultCameraSettings(), 0);
  assertWindowInsideArena(zero);
  const instant = updateCamera(start, fight, { maxZoom: 1.16, inertia: 0 }, STEP);
  assert.deepEqual(instant, fitCamera(fight, 1.16));
});

test('a constrained usable viewport relaxes zoom so drawn heads stay below the HUD band', () => {
  const fight = createFight();
  fight.player.x = 430; fight.worker.x = 1170;
  const framing: CameraFraming = {
    hudInset: 176,
    player: { left: 300, right: 560, top: 231, bottom: 824 },
    worker: { left: 980, right: 1360, top: 154, bottom: 832 },
  };
  const unconstrained = fitCamera(fight, defaultCameraSettings().maxZoom);
  const fitted = fitCamera(fight, defaultCameraSettings().maxZoom, framing);
  assert.ok(unconstrained.scale > 1.1);
  assert.ok(fitted.scale < unconstrained.scale);
  const headScreen = (framing.worker!.top - fitted.top) * fitted.scale;
  const identityHead = framing.worker!.top;
  const safeTop = framing.hudInset + 8;
  // Extra zoom with an unpanned top pushes a grounded head down the canvas.
  // If zoom is feet-capped, a downward pan keeps the head below the HUD band.
  assert.ok(headScreen + 1e-6 >= identityHead);
  assert.ok(headScreen + 1e-6 >= safeTop);
  const feetScreen = (framing.worker!.bottom - fitted.top) * fitted.scale;
  assert.ok(feetScreen <= ARENA.height + 1e-6);
  assert.ok(fitted.top <= unconstrained.top + 1e-6);
  assert.ok(fitted.top + 1e-6 >= -safeTop / fitted.scale);
  const visible = visibleWorld(fitted);
  assert.ok(visible.left >= -1e-6 && visible.right <= ARENA.width + 1e-6);
  assert.ok(visible.bottom <= ARENA.height + 1e-6);

  const camera = new FightCamera();
  camera.setFraming(framing);
  camera.reset(fight);
  assert.deepEqual(camera.snapshot, fitted);
  camera.setFraming(undefined);
  camera.reset(fight);
  assert.deepEqual(camera.snapshot, unconstrained);
});

test('HUD framing eases both zoom and vertical pan before settling at the new fit', () => {
  const fight = closePair();
  const settings = defaultCameraSettings();
  const framing: CameraFraming = {
    hudInset: 120,
    player: { left: 530, right: 790, top: 240, bottom: 810 },
    worker: { left: 700, right: 960, top: 220, bottom: 820 },
  };
  const target = fitCamera(fight, settings.maxZoom, framing);
  const start = { scale: 1, left: 0, top: -30 };
  const first = updateCamera(start, fight, settings, STEP, false, framing);
  assert.ok(first.scale > start.scale && first.scale < target.scale);
  assert.ok(first.top > start.top && first.top < target.top);
  let state = first;
  for (let i = 0; i < 480; i++) state = updateCamera(state, fight, settings, STEP, false, framing);
  close(state.scale, target.scale);
  close(state.left, target.left);
  close(state.top, target.top);
});

test('camera holds standing headroom through a crouch and keeps the following upright pose clear', () => {
  const fight = closePair();
  const settings = defaultCameraSettings();
  const standing: CameraFraming = {
    hudInset: 176,
    standingTop: 164,
    player: { left: 380, right: 700, top: 230, bottom: 820 },
    worker: { left: 800, right: 1290, top: 164, bottom: 824 },
  };
  const crouched = { ...standing, worker: { ...standing.worker!, top: 370 } };
  const before = fitCamera(fight, settings.maxZoom, crouched);
  const after = updateCamera(before, fight, settings, STEP, false, standing);
  assert.deepEqual(after, before);
  assert.ok((standing.worker!.top - after.top) * after.scale >= standing.hudInset + 8);
});

test('a tall fighter recovering over a low pose does not force a one-frame zoom jump', () => {
  const fight = closePair();
  const settings = defaultCameraSettings();
  const low: CameraFraming = {
    hudInset: 141, standingTop: 170,
    player: { left: 460, right: 820, top: 460, bottom: 840 },
    worker: { left: 720, right: 1230, top: 350, bottom: 840 },
  };
  const high = {
    ...low,
    player: { ...low.player!, bottom: 881 },
    worker: { ...low.worker!, top: 143 },
  };
  const before = fitCamera(fight, settings.maxZoom, low);
  const after = updateCamera(before, fight, settings, STEP, false, high);
  assert.ok(before.scale > 1);
  assert.ok(Math.abs(after.scale - before.scale) < .025);
  assert.ok((high.worker.top - after.top) * after.scale >= high.hudInset + 8 - 1e-6);
  assert.ok((high.player.bottom - after.top) * after.scale <= ARENA.height + 1e-6);
});

test('a deep HUD still allows the shorter fighters to zoom when their actual drawings fit', () => {
  const fight = closePair();
  const framing: CameraFraming = {
    hudInset: 250,
    standingTop: 231,
    player: { left: 235, right: 569, top: 231, bottom: 818 },
    worker: { left: 999, right: 1331, top: 254, bottom: 821 },
  };
  const settled = fitCamera(fight, defaultCameraSettings().maxZoom, framing);
  assert.ok(settled.scale > 1.05);
  assert.ok((framing.standingTop! - settled.top) * settled.scale >= framing.hudInset + 8 - 1e-6);
  assert.ok((framing.worker!.bottom - settled.top) * settled.scale <= ARENA.height + 1e-6);
});

test('the camera fits a launched defender in the canvas and keeps the attacker under the HUD', () => {
  const fight = closePair();
  fight.player.reaction = 'down';
  fight.player.y = 200;
  const framing: CameraFraming = {
    hudInset: 176,
    standingTop: 164,
    player: { left: 380, right: 700, top: 110, bottom: 600 },
    worker: { left: 800, right: 1290, top: 170, bottom: 850 },
    cues: [{ left: 700, right: 750, top: 155, bottom: 205 }],
  };
  const start = { scale: 1, left: 0, top: -32 };
  const next = updateCamera(start, fight, defaultCameraSettings(), STEP, false, framing);
  const screenY = (y: number): number => (y - next.top) * next.scale;
  assert.ok(Math.abs(next.top - start.top) < 3);
  assert.ok(screenY(framing.player!.top) >= 0);
  assert.ok(screenY(framing.worker!.top) >= framing.hudInset + 8);
  assert.ok(screenY(framing.cues![0]!.top) >= framing.hudInset + 8);
  assert.ok(screenY(framing.worker!.bottom) <= ARENA.height);
});
