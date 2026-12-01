import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, stepFight } from '../src/fight/model.ts';
import { combatData } from '../src/fight/combat-data.ts';
import {
  ARENA, cameraExtent, cameraView, constrainCamera, defaultCameraSettings, fitCamera, identityCamera,
  screenToWorld, updateCamera, visibleWorld, worldToScreen, type CameraSettings, type CameraState,
} from '../src/camera-lab/camera.ts';
import { STEP, appliesAt, createScenarioFight, scriptedInput } from '../src/lab-common/scenario-script.ts';
import { scenarios, type CameraScenario } from '../src/camera-lab/scenarios.ts';

const close = (a: number, b: number, epsilon = 1e-6): void => assert.ok(Math.abs(a - b) <= epsilon, `${a} != ${b}`);

function run(scenario: CameraScenario, ticks: number, cameraUpdates = true): { fight: ReturnType<typeof createScenarioFight>; camera: CameraState } {
  const fight = createScenarioFight(scenario);
  const settings: CameraSettings = defaultCameraSettings();
  let camera = fitCamera(fight, settings.maxZoom);
  for (let tick = 0; tick < ticks; tick++) {
    for (const beat of appliesAt(scenario, tick)) beat.apply?.(fight);
    stepFight(fight, scriptedInput(scenario, tick), STEP);
    if (cameraUpdates) camera = updateCamera(camera, fight, settings, STEP, false);
  }
  return { fight, camera };
}

const full = (scenario: CameraScenario): number => Math.round(scenario.duration / STEP);

function assertSafeView(fight: ReturnType<typeof createScenarioFight>, camera: CameraState): void {
  const visible = visibleWorld(camera), extent = cameraExtent(fight);
  assert.ok(camera.scale >= 1 - 1e-9 && camera.scale <= 1.1600001);
  assert.ok(visible.left >= -1e-6 && visible.right <= ARENA.width + 1e-6, `window ${visible.left}..${visible.right}`);
  assert.ok(visible.top >= -1e-6 && visible.bottom <= ARENA.height + 1e-6, `window ${visible.top}..${visible.bottom}`);
  if (extent.left >= 0) assert.ok(visible.left <= extent.left + 1e-6);
  if (extent.right <= ARENA.width) assert.ok(visible.right >= extent.right - 1e-6);
  if (extent.top >= 0) assert.ok(visible.top <= extent.top + 1e-6);
  if (extent.bottom <= ARENA.height) assert.ok(visible.bottom >= extent.bottom - 1e-6);
}

test('fixed baseline stays at 1600 × 900 and the camera only zooms in when the pair fits', () => {
  const fight = createFight();
  fight.player.x = 215; fight.worker.x = 1385;
  const far = fitCamera(fight, 1.16);
  assert.equal(far.scale, 1); assert.deepEqual(visibleWorld(far), { left: 0, top: 0, right: 1600, bottom: 900 });

  fight.player.x = 700; fight.worker.x = 840;
  const near = fitCamera(fight, 1.16);
  assert.ok(near.scale > 1.1 && near.scale <= 1.16);
  assertSafeView(fight, near);
  const middle = worldToScreen(cameraView(near), 770, 500);
  close(middle.x, 800, .01);
  assert.ok(middle.y > 0 && middle.y < 900);
  const back = screenToWorld(cameraView(near), middle.x, middle.y);
  close(back.x, 770); close(back.y, 500);
});

test('the camera window stays inside the arena and never crops a fighter more than baseline', () => {
  for (const scenario of scenarios) {
    const ticks = full(scenario);
    const fight = createScenarioFight(scenario);
    const settings = defaultCameraSettings();
    let camera = fitCamera(fight, settings.maxZoom);
    for (let tick = 0; tick < ticks; tick++) {
      for (const beat of appliesAt(scenario, tick)) beat.apply?.(fight);
      stepFight(fight, scriptedInput(scenario, tick), STEP);
      camera = updateCamera(camera, fight, settings, STEP, false);
      if (tick % 12 === 0) assertSafeView(fight, camera);
    }
    assertSafeView(fight, camera);
  }
});

test('zoom is clamped between the unchanged baseline and the selected maximum', () => {
  const fight = createFight();
  fight.player.x = 700; fight.worker.x = 840;
  for (const maxZoom of [.5, 1, 1.03, 1.16, 1.5]) {
    const fitted = fitCamera(fight, maxZoom);
    assert.ok(fitted.scale >= 1 - 1e-9);
    assert.ok(fitted.scale <= Math.max(1, maxZoom) + 1e-9);
    assert.deepEqual(fitCamera(fight, maxZoom), fitCamera(fight, maxZoom));
  }
  fight.player.x = 215; fight.worker.x = 1385;
  assert.equal(fitCamera(fight, 1.5).scale, 1);
  const constrained = constrainCamera({ scale: 3, left: -400, top: -200 }, fight, 1.5);
  assert.equal(constrained.scale, 1);
  assert.deepEqual(visibleWorld(constrained), { left: 0, top: 0, right: 1600, bottom: 900 });
});

test('smoothing keeps zero dt stable, converges to the fit and is deterministic', () => {
  const far = createFight(); far.player.x = 215; far.worker.x = 1385;
  const near = createFight(); near.player.x = 700; near.worker.x = 840;
  const settings = defaultCameraSettings();
  const start = fitCamera(far, settings.maxZoom);
  const untouched = updateCamera(start, near, settings, 0);
  assert.deepEqual(untouched, start);
  const first = updateCamera(start, near, settings, STEP);
  assert.ok(first.scale === fitCamera(near, settings.maxZoom).scale);
  assert.notDeepEqual(first, start);
  let settled = first;
  for (let i = 0; i < 600; i++) settled = updateCamera(settled, near, settings, STEP);
  const target = fitCamera(near, settings.maxZoom);
  close(settled.left, target.left, .01); close(settled.top, target.top, .01); close(settled.scale, target.scale, 1e-9);
  const a = run(scenarios[0]!, 180), b = run(scenarios[0]!, 180);
  assert.deepEqual(a.fight, b.fight); assert.deepEqual(a.camera, b.camera);
  assert.deepEqual(updateCamera(start, near, { maxZoom: 1.16, inertia: 0 }, STEP), target);
});

test('reduced motion disables following and keeps the baseline view', () => {
  const fight = createFight(); fight.player.x = 700; fight.worker.x = 840;
  const start = identityCamera(), settings = defaultCameraSettings();
  assert.deepEqual(updateCamera(start, fight, settings, STEP, true), identityCamera());
  assert.deepEqual(updateCamera({ scale: 1.16, left: 80, top: 130 }, fight, settings, STEP, true), identityCamera());
});

test('the camera frames the catalog arena and its fighter bounds', () => {
  const arena = combatData.arena;
  assert.deepEqual(visibleWorld(identityCamera()), { left: 0, top: 0, right: arena.width, bottom: arena.height });
  assert.deepEqual([ARENA.left, ARENA.right, ARENA.ground], [arena.minX, arena.maxX, arena.ground]);
});

test('scenarios are deterministic, contact-driven and cover both walls and orientations', () => {
  const results = new Map(scenarios.map(scenario => [scenario.id, run(scenario, full(scenario))]));
  for (const scenario of scenarios) {
    const a = run(scenario, full(scenario)), b = run(scenario, full(scenario));
    assert.deepEqual(a.fight, b.fight, scenario.id);
    assert.deepEqual(a.camera, b.camera, scenario.id);
    assert.ok(a.fight.player.x >= ARENA.left && a.fight.player.x <= ARENA.right);
    assert.ok(a.fight.worker.x >= ARENA.left && a.fight.worker.x <= ARENA.right);
    assert.ok(scenario.duration > 0 && scenario.note.length > 0);
  }
  assert.equal(new Set(scenarios.map(s => s.id)).size, scenarios.length);
  assert.ok((results.get('strikes')?.fight.hits ?? 0) >= 3);
  assert.ok((results.get('specials')?.fight.hits ?? 0) >= 4);
  assert.ok((results.get('spin')?.fight.player.hp ?? 100) < (results.get('spin')?.fight.player.maxHp ?? 100));
  assert.equal(results.get('ko')?.fight.ending?.result, 'win');
  assert.equal(results.get('wall-left')?.fight.player.facing, 1);
  assert.equal(results.get('wall-right')?.fight.player.facing, -1);
  assert.equal(results.get('wall-left')?.camera.left, 0);
  assert.ok((results.get('wall-right')?.camera.left ?? 0) > 0);
});

test('camera reads do not mutate combat state and A/B contacts stay identical', () => {
  const scenario = scenarios.find(s => s.id === 'specials')!;
  const a = run(scenario, full(scenario), true), b = run(scenario, full(scenario), false);
  assert.deepEqual(a.fight, b.fight);
  const fight = createScenarioFight(scenario);
  const before = structuredClone(fight);
  updateCamera(identityCamera(), fight, defaultCameraSettings(), STEP, false);
  assert.deepEqual(fight, before);
});

test('scripted input presses only on the requested tick and holds movement', () => {
  const scenario = scenarios.find(s => s.id === 'strikes')!;
  const pressTick = Math.round(.3 / STEP);
  assert.equal(scriptedInput(scenario, pressTick).attackPressed, 'jab');
  assert.equal(scriptedInput(scenario, pressTick + 1).attackPressed, undefined);
  const approach = scenarios.find(s => s.id === 'approach')!;
  assert.equal(scriptedInput(approach, Math.round(1 / STEP)).right, true);
  assert.equal(scriptedInput(approach, Math.round(.1 / STEP)).right, false);
});
