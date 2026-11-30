import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CUTSCENE_HOLD_MS,
  createHold,
  holdCancel,
  holdPress,
  holdProgress,
  holdRelease,
  holdSample,
} from '../src/game/cutscene-hold.ts';

test('a press only arms the gesture; a repeat does not advance or restart it', () => {
  const armed = holdPress(createHold(), 1_000, 4, 'line');
  assert.equal(armed.phase, 'holding');
  assert.equal(armed.startedAt, 1_000);
  const repeat = holdPress(armed, 1_200, 4, 'other');
  assert.equal(repeat, armed);
  assert.equal(holdSample(repeat, 1_200, 4).effect, 'none');
});

test('progress follows held time and stops at the threshold', () => {
  const armed = holdPress(createHold(), 0, 1, 'line');
  assert.equal(holdProgress(armed, 0), 0);
  assert.equal(holdProgress(armed, 400), 0.5);
  assert.equal(holdProgress(createHold(), 400), 0);
  assert.equal(holdProgress(armed, CUTSCENE_HOLD_MS), 1);
  assert.equal(holdProgress(armed, CUTSCENE_HOLD_MS + 50), 1);
  assert.equal(holdProgress(armed, -10), 0);
});

test('799ms releases one advance, 800 and 801 skip, and a later release does not advance', () => {
  const press = () => holdPress(createHold(), 0, 1, 'line');
  assert.deepEqual(holdRelease(press(), 799, 'line'), { state: createHold(), effect: 'advance' });
  assert.equal(holdSample(press(), 799, 1).effect, 'none');

  const at800 = holdSample(press(), 800, 1);
  assert.equal(at800.effect, 'skip');
  assert.equal(at800.state.phase, 'consumed');
  assert.deepEqual(holdRelease(at800.state, 850, 'line'), { state: createHold(), effect: 'none' });
  assert.equal(holdSample(at800.state, 900, 1).effect, 'none');
  assert.equal(holdPress(at800.state, 860, 1, 'line'), at800.state);

  assert.equal(holdRelease(press(), 801, 'line').effect, 'skip');
  assert.equal(holdSample(press(), 801, 1).effect, 'skip');
});

test('a cue that moved on its own is not advanced again, but a finished hold still skips', () => {
  const armed = holdPress(createHold(), 0, 2, 'line');
  assert.equal(holdRelease(armed, 100, 'next').effect, 'none');
  assert.equal(holdRelease(armed, 800, 'next').effect, 'skip');
});

test('cancel rearms a hold and drops a late sample; a consumed skip stays latched until release', () => {
  const armed = holdPress(createHold(), 0, 3, 'line');
  const cancelled = holdCancel(armed);
  assert.equal(cancelled.phase, 'idle');
  assert.equal(holdSample(cancelled, 5_000, 3).effect, 'none');
  const again = holdPress(cancelled, 5_100, 3, 'line');
  assert.equal(again.phase, 'holding');

  const skipped = holdSample(armed, 800, 3);
  assert.equal(holdCancel(skipped.state), skipped.state);
  assert.equal(holdRelease(holdCancel(skipped.state), 900, 'line').effect, 'none');
  assert.equal(holdPress(holdRelease(skipped.state, 900, 'line').state, 1_000, 3, 'line').phase, 'holding');
});

test('a token change drops the hold without skipping or carrying it forward', () => {
  const armed = holdPress(createHold(), 0, 7, 'line');
  const moved = holdSample(armed, 900, 8);
  assert.equal(moved.effect, 'none');
  assert.equal(moved.state.phase, 'idle');
  assert.equal(holdRelease(moved.state, 950, 'line').effect, 'none');
});
