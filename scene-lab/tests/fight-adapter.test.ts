import assert from 'node:assert/strict';
import test from 'node:test';
import { resultActions } from '../src/fight/result.ts';

test('an embedded win advances only through the continue action', () => {
  assert.deepEqual(resultActions('win', false), { continue: true, retry: false, quit: false, nextScene: false });
});
test('an embedded loss or draw offers retry and menu but no story advance', () => {
  for (const outcome of ['loss', 'draw'] as const) {
    assert.deepEqual(resultActions(outcome, false), { continue: false, retry: true, quit: true, nextScene: false });
  }
});
test('the standalone page keeps retry and opens the next scene only after a win', () => {
  assert.deepEqual(resultActions('win', true), { continue: false, retry: true, quit: false, nextScene: true });
  for (const outcome of ['loss', 'draw'] as const) {
    assert.deepEqual(resultActions(outcome, true), { continue: false, retry: true, quit: false, nextScene: false });
  }
});
