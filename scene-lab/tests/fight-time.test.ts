import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FixedStepDriver, STEP_SECONDS, frameSeconds } from '../src/fight/time.ts';
import { createFight, sessionOf, idleInput } from '../src/fight/model.ts';
import { MovePreview, previewScene } from '../src/fight/move-preview.ts';
import { STEP as viewerStep } from '../src/animation-viewer/scenarios.ts';
import { STEP as cameraStep } from '../src/camera-lab/scenarios.ts';
import { STEP as getupStep } from '../src/getup-lab/scenarios.ts';
import { STEP as lightingStep } from '../src/lighting-lab/scenarios.ts';
import { STEP as botStep } from './bots/technician.ts';

test('the host rebases a reset timestamp without sending negative or unbounded time to the driver', () => {
  const driver = new FixedStepDriver();
  let previous = 1500;
  const advance = (now: number) => {
    const elapsed = frameSeconds(now, previous); previous = now;
    return driver.advance(elapsed, () => undefined);
  };
  assert.equal(frameSeconds(1000, 0), 0);
  assert.equal(advance(0), 0); assert.equal(advance(16), 0); assert.equal(advance(32), 1);
  assert.equal(frameSeconds(10, 10), 0); assert.equal(frameSeconds(10000, 10), .1);
  for (const invalid of [NaN, Infinity, -Infinity]) {
    assert.equal(frameSeconds(invalid, 10), 0); assert.equal(frameSeconds(10, invalid), 0);
  }
});

test('driver carries a partial step, numbers ticks and uses identical fixed durations', () => {
  const driver = new FixedStepDriver(), calls: [number, number][] = [];
  const run = (dt: number, tick: number) => { calls.push([dt, tick]); };
  assert.equal(driver.advance(STEP_SECONDS / 2, run), 0);
  assert.equal(driver.advance(STEP_SECONDS / 2, run), 1);
  assert.equal(driver.advance(STEP_SECONDS * 2, run), 2);
  assert.deepEqual(calls, [[STEP_SECONDS, 0], [STEP_SECONDS, 1], [STEP_SECONDS, 2]]);
  assert.equal(driver.ticks, 3); assert.equal(driver.remainder, 0);
});

test('pause discards residue, slowdown affects tick count and long frames have bounded catch-up', () => {
  const driver = new FixedStepDriver();
  driver.advance(STEP_SECONDS / 2, () => undefined);
  assert.equal(driver.advance(10, () => assert.fail('paused'), { active: false }), 0);
  assert.equal(driver.remainder, 0);
  assert.equal(driver.advance(STEP_SECONDS * 4, () => undefined, { speed: .25 }), 1);
  assert.equal(driver.advance(100, () => undefined), 12);
  driver.reset(); assert.equal(driver.remainder, 0); assert.equal(driver.ticks, 13);
});

test('a completed lesson or round stops catch-up immediately; manual stepping uses the same tick sequence', () => {
  const driver = new FixedStepDriver();
  assert.equal(driver.advance(.1, () => false), 1);
  assert.equal(driver.remainder, 0);
  const ticks: number[] = [];
  driver.step((dt, tick) => { assert.equal(dt, STEP_SECONDS); ticks.push(tick); });
  assert.deepEqual(ticks, [1]);
  for (const bad of [NaN, Infinity, -1]) {
    assert.throws(() => driver.advance(bad, () => assert.fail('invalid clock')), RangeError);
  }
  for (const speed of [NaN, Infinity, 0, -1, 2]) {
    assert.throws(() => driver.advance(.1, () => assert.fail('invalid speed'), { speed }), RangeError);
  }
  assert.equal(driver.ticks, 2); assert.equal(driver.remainder, 0);
});

test('DEV scripts, guide previews and the bot step at the catalog rate', () => {
  assert.equal(STEP_SECONDS, 1 / 120);
  for (const step of [viewerStep, cameraStep, getupStep, lightingStep, botStep]) assert.equal(step, STEP_SECONDS);
  const preview = new MovePreview(previewScene('block'));
  preview.advance(STEP_SECONDS * 3);
  assert.equal(preview.currentStep, 3);
  preview.advance(STEP_SECONDS / 2);
  assert.equal(preview.currentStep, 3);
  preview.seek(2);
  assert.equal(preview.currentStep, 2);
  preview.seek(0);
  assert.equal(preview.currentStep, 0);
});

test('simulation ticks continue during hitstop while fight time and command windows remain frozen', () => {
  const s = createFight('street', true), session = sessionOf(s), driver = new FixedStepDriver();
  s.phase = 'fighting'; s.countdown = 0;
  s.hitstop = s.player.stop = s.worker.stop = .05;
  const input = { ...idleInput(), events: [{ type: 'press' as const, button: 'light' as const }] };
  driver.step(dt => { session.step(input, dt); });
  assert.equal(driver.ticks, 1); assert.equal(s.time, 0);
  assert.equal(s.buffered?.kind, 'jab'); assert.equal(s.player.action, null);
  assert.ok(s.hitstop < .05);
  for (let i = 0; i < 10; i++) driver.step(dt => { session.step(idleInput(), dt); });
  assert.equal(session.view().player.action?.kind, 'jab'); assert.ok(s.time > 0);
  session.pause();
  const before = structuredClone(s);
  driver.advance(.1, () => assert.fail('paused'), { active: false });
  assert.deepEqual(s, before);
});
