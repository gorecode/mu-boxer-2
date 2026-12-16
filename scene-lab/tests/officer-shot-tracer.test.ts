import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { SHOT_TRAIL_MAX, shotTrailLength } from '../src/fight/shot-tracer.ts';

test('a released bullet has no trail until it leaves the muzzle', () => {
  assert.equal(shotTrailLength(0, 0, false), 0);
  assert.equal(shotTrailLength(12, 0, false), 12);
  assert.equal(shotTrailLength(0, combatData.shot.down.slope, false), 0);
});

test('the descending trail follows diagonal travel and both aims share the short cap', () => {
  const slope = combatData.shot.down.slope;
  assert.equal(shotTrailLength(12, slope, false), 12 * Math.hypot(1, slope));
  assert.equal(shotTrailLength(1000, 0, false), SHOT_TRAIL_MAX);
  assert.equal(shotTrailLength(1000, slope, false), SHOT_TRAIL_MAX);
});

test('reduced motion keeps only the head at every flight distance', () => {
  for (const slope of [0, combatData.shot.down.slope]) {
    assert.equal(shotTrailLength(0, slope, true), 0);
    assert.equal(shotTrailLength(25, slope, true), 0);
    assert.equal(shotTrailLength(1000, slope, true), 0);
  }
});
