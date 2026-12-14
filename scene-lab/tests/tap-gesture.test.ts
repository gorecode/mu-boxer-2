import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TAP_SLOP_PX, TechniqueTaps } from '../src/input/tap-gesture.ts';

/**
 * The shared deferred-tap layer (#725): both fight hosts commit one intentional
 * tap or chord once, inside the owner scope it was pressed in. These are the
 * event orders Chrome can deliver — two fingers in either order, a drag out and
 * back, a cancellation, a lost capture and a scope change — and the layer, not
 * the host adapter, owns the lifetime.
 */

const fingers = (): TechniqueTaps<string> => new TechniqueTaps<string>();

test('one clean press commits once and every later lift returns null', () => {
  const taps = fingers();
  taps.press(1, 'leadKick', 40, 100);
  const lift = taps.release(1);
  assert.deepEqual(lift, { value: 'leadKick', x: 40, y: 100, clean: true });
  assert.equal(taps.release(1), null, 'a repeated pointerup/lostpointercapture pair completes nothing');
  assert.equal(taps.release(2), null, 'an unknown pointer completes nothing');
  assert.deepEqual(taps.pointerIds(), []);
});

test('two fingers lifted in either order each commit their own value once', () => {
  for (const order of [[1, 2], [2, 1]] as const) {
    const taps = fingers();
    taps.press(1, 'down', 20, 20);
    taps.press(2, 'leadKick', 20, 80);
    assert.equal(taps.release(order[0])?.value, order[0] === 1 ? 'down' : 'leadKick', `finger ${order[0]} first`);
    assert.equal(taps.release(order[1])?.value, order[1] === 1 ? 'down' : 'leadKick', `finger ${order[1]} second`);
    assert.deepEqual(taps.pointerIds(), [], 'both records are consumed');
  }
});

test('a drag past the tap slop cancels for good, and coming back does not re-arm it', () => {
  const taps = fingers();
  taps.press(1, 'crouchKick', 100, 300);

  // Inside the slop the press is still a candidate; exactly at the slop it stays one.
  assert.equal(taps.move(1, 100 + TAP_SLOP_PX, 300), null);
  // One pixel further turns the gesture into a scroll and reports the value once.
  assert.equal(taps.move(1, 100 + TAP_SLOP_PX + 1, 300), 'crouchKick');
  assert.equal(taps.move(1, 100 + TAP_SLOP_PX + 2, 300), null, 'the crossing is reported once');
  assert.equal(taps.move(1, 100, 300), null, 'coming back over the button is still a drag');
  assert.equal(taps.release(1)?.clean, false, 'the dragged lift commits nothing');
  assert.deepEqual(taps.pendingValues(), []);

  // The next ordinary tap in the same scope still commits.
  taps.press(2, 'leadKick', 10, 10);
  assert.equal(taps.release(2)?.clean, true);
});

test('a cancelled press commits nothing and frees its pointer', () => {
  const taps = fingers();
  taps.press(1, 'dogSummon', 0, 0);
  assert.equal(taps.cancel(1), 'dogSummon');
  assert.equal(taps.release(1), null, 'the cancelled pointer cannot complete later');
  assert.deepEqual(taps.pointerIds(), []);
  assert.equal(taps.cancel(1), null, 'cancellation is idempotent');
});

test('a retired scope cannot complete a press recorded before it', () => {
  const taps = fingers();
  taps.press(1, 'leadKick', 0, 0);
  const scope = taps.scope;
  taps.retire();
  assert.notEqual(taps.scope, scope, 'the scope moved on');
  assert.deepEqual(taps.pointerIds(), [1], 'the pointer stays for the release gate until it lifts');
  assert.deepEqual(taps.pendingValues(), [], 'the pressed styling drops with the scope');
  assert.equal(taps.release(1)?.clean, false, 'the old press cannot commit in the new scope');

  // The next press belongs to the new scope and commits once.
  taps.press(2, 'leadKick', 0, 0);
  assert.equal(taps.release(2)?.clean, true);
});

test('a repeated pointer id after the scope change completes the new press only', () => {
  const taps = fingers();
  taps.press(7, 'crouchKick', 0, 0);
  taps.retire();
  taps.press(7, 'leadKick', 0, 0);
  assert.equal(taps.release(7)?.value, 'leadKick');
  assert.equal(taps.release(7), null, 'the old completion cannot replay the new press');
});

test('clear drops every record and pending styling', () => {
  const taps = fingers();
  taps.press(1, 'light', 0, 0);
  taps.press(2, 'heavy', 0, 0);
  taps.clear();
  assert.deepEqual(taps.pointerIds(), []);
  assert.deepEqual(taps.pendingValues(), []);
  assert.equal(taps.release(1), null);
});
