import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DASH_ARENA } from './dash-evidence.ts';
import { planSteering, STEER, wallHazard } from './dash-steer.ts';

/** A poll the drive may tap on: the Boxer is free and its throttle allows another kick. */
const free = { free: true, tapDue: true };
const idle = { free: false, tapDue: false };

/** The landing room the drive wants behind the Boxer: one crossing plus the wall buffer. */
const HAZARD = DASH_ARENA.clearance + STEER.wallMargin;

describe('wall escape of the bait drive (#524)', () => {
  it('leads the Boxer off the left wall toward the arena interior', () => {
    const plan = planSteering({ px: DASH_ARENA.minX, wx: DASH_ARENA.minX + 300, ...free });
    assert.equal(plan.reason, 'wall-escape');
    assert.equal(plan.left, false, 'the key into the reached limit is released');
    assert.equal(plan.right, true, 'the walk leads inward');
    assert.equal(plan.bait, false, 'no kick stalls the escape');
  });

  it('leads the Boxer off the right wall toward the arena interior', () => {
    const plan = planSteering({ px: DASH_ARENA.maxX, wx: DASH_ARENA.maxX - 300, ...free });
    assert.equal(plan.reason, 'wall-escape');
    assert.equal(plan.right, false, 'the key into the reached limit is released');
    assert.equal(plan.left, true, 'the walk leads inward');
    assert.equal(plan.bait, false, 'no kick stalls the escape');
  });

  it('holds the inward key while the Boxer cannot move yet', () => {
    // Its own kick or a reaction blocks the walk; the key is already down when the
    // Boxer frees up, so it leaves the limit as soon as movement is available.
    for (const side of ['left', 'right'] as const) {
      const px = side === 'left' ? DASH_ARENA.minX : DASH_ARENA.maxX;
      const wx = side === 'left' ? px + 300 : px - 300;
      const plan = planSteering({ px, wx, ...idle });
      assert.equal(plan.reason, 'wall-escape', `${side}: the escape outranks the band`);
      assert.equal(plan.left, side === 'right', `${side}: inward key held`);
      assert.equal(plan.right, side === 'left', `${side}: inward key held`);
      assert.equal(plan.bait, false);
    }
  });

  it('never walks into the wall behind the Boxer, at any reachable gap', () => {
    // The pair is separated by at least the 140 px body gap, so `dir` is never zero.
    for (let gap = 140; gap <= 900; gap += 10) {
      const left = planSteering({ px: DASH_ARENA.minX + 1, wx: DASH_ARENA.minX + 1 + gap, ...free });
      assert.equal(left.reason, 'wall-escape', `left wall, gap ${gap}`);
      assert.deepEqual([left.left, left.right], [false, true], `left wall, gap ${gap}`);
      const right = planSteering({ px: DASH_ARENA.maxX - 1, wx: DASH_ARENA.maxX - 1 - gap, ...free });
      assert.equal(right.reason, 'wall-escape', `right wall, gap ${gap}`);
      assert.deepEqual([right.left, right.right], [true, false], `right wall, gap ${gap}`);
    }
  });

  it('escapes the whole hazard zone of both walls', () => {
    for (let offset = 0; offset < HAZARD; offset += 5) {
      assert.equal(wallHazard(DASH_ARENA.minX + offset, DASH_ARENA.minX + offset + 300), true, `left ${offset}`);
      assert.equal(wallHazard(DASH_ARENA.maxX - offset, DASH_ARENA.maxX - offset - 300), true, `right ${offset}`);
      assert.equal(planSteering({ px: DASH_ARENA.minX + offset, wx: DASH_ARENA.minX + offset + 300, ...free }).reason, 'wall-escape');
      assert.equal(planSteering({ px: DASH_ARENA.maxX - offset, wx: DASH_ARENA.maxX - offset - 300, ...free }).reason, 'wall-escape');
    }
    // The landing has room again exactly at the buffer.
    assert.equal(wallHazard(DASH_ARENA.minX + HAZARD, DASH_ARENA.minX + HAZARD + 300), false);
    assert.equal(wallHazard(DASH_ARENA.maxX - HAZARD, DASH_ARENA.maxX - HAZARD - 300), false);
  });

  it('baits again once the landing has room', () => {
    // Left wall cleared: the ordinary steering is back and the in-band tap is allowed.
    const left = planSteering({ px: DASH_ARENA.minX + HAZARD, wx: DASH_ARENA.minX + HAZARD + 300, ...free });
    assert.equal(left.reason, 'build-margin');
    assert.equal(left.right, true);
    assert.equal(left.bait, true, 'the drive can bait the dash again');
    // Right wall cleared, mirrored.
    const right = planSteering({ px: DASH_ARENA.maxX - HAZARD, wx: DASH_ARENA.maxX - HAZARD - 300, ...free });
    assert.equal(right.reason, 'build-margin');
    assert.equal(right.left, true);
    assert.equal(right.bait, true);
  });
});

describe('ordinary bait steering', () => {
  /** A pair in the middle of the arena whose sum satisfies the gain margin of its side. */
  const high = { px: 1000, wx: 1300 }; // dir < 0, sum 2300 > 1745
  const low = { px: 500, wx: 200 }; // dir > 0, sum 700 < 1400

  it('holds both keys inside the band and taps the bait when allowed', () => {
    assert.deepEqual(planSteering({ ...high, ...free }), { left: false, right: false, bait: true, reason: 'hold' });
    assert.deepEqual(planSteering({ ...high, ...idle }), { left: false, right: false, bait: false, reason: 'hold' });
    assert.deepEqual(planSteering({ ...high, free: true, tapDue: false }), { left: false, right: false, bait: false, reason: 'hold' });
  });

  it('opens the gap below the band and holds beyond it', () => {
    assert.deepEqual(planSteering({ px: 1000, wx: 1270, ...free }), { left: true, right: false, bait: false, reason: 'open-gap' });
    assert.deepEqual(planSteering({ px: 1000, wx: 1340, ...free }), { left: false, right: false, bait: false, reason: 'hold' });
    assert.deepEqual(planSteering({ px: 500, wx: 230, ...free }), { left: false, right: true, bait: false, reason: 'open-gap' });
  });

  it('builds the gain margin by walking toward the Worker', () => {
    const plan = planSteering({ px: 700, wx: 1000, ...free }); // dir < 0, sum 1700 ≤ 1745
    assert.deepEqual(plan, { left: false, right: true, bait: true, reason: 'build-margin' });
    const mirrored = planSteering({ px: 900, wx: 600, ...free }); // dir > 0, sum 1500 ≥ 1400
    assert.deepEqual(mirrored, { left: true, right: false, bait: true, reason: 'build-margin' });
  });

  it('opens the gap below the close band while the margin is still missing', () => {
    assert.deepEqual(planSteering({ px: 700, wx: 950, ...free }), { left: true, right: false, bait: false, reason: 'open-gap' });
    assert.deepEqual(planSteering({ px: 900, wx: 650, ...free }), { left: false, right: true, bait: false, reason: 'open-gap' });
    // dir > 0 below 230 px: the drive stops instead of backing into the Worker's arms.
    assert.deepEqual(planSteering({ px: 900, wx: 680, ...free }), { left: false, right: false, bait: false, reason: 'hold' });
  });

  it('keeps the gain-positive half untouched by the wall escape', () => {
    assert.equal(wallHazard(low.px, low.wx), false);
    assert.equal(wallHazard(high.px, high.wx), false);
  });
});
