import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setupProblems, type LaunchedLineup } from './dash-setup.ts';

const expected: LaunchedLineup = { p1: 'boxer', p2: 'worker', p2Controller: 'ai' };

describe('capture setup lineup', () => {
  it('accepts the launched match the drive measures', () => {
    assert.deepEqual(setupProblems({ p1: 'boxer', p2: 'worker', p2Controller: 'ai' }, expected), []);
  });

  it('names the seat that launched another fighter', () => {
    assert.deepEqual(setupProblems({ p1: 'boxer', p2: 'boxer', p2Controller: 'ai' }, expected), [
      'seat p2 launched "boxer", expected "worker"',
    ]);
    assert.deepEqual(setupProblems({ p1: 'officer', p2: 'worker', p2Controller: 'ai' }, expected), [
      'seat p1 launched "officer", expected "boxer"',
    ]);
  });

  it('names a second seat that is not the CPU', () => {
    assert.deepEqual(setupProblems({ p1: 'boxer', p2: 'worker', p2Controller: 'human' }, expected), [
      'seat p2 controller is "human", expected "ai"',
    ]);
  });

  it('reports every difference at once and an unreadable observable as unknown', () => {
    assert.deepEqual(setupProblems({ p1: '', p2: 'boxer', p2Controller: '' }, expected), [
      'seat p1 launched "unknown", expected "boxer"',
      'seat p2 launched "boxer", expected "worker"',
      'seat p2 controller is "unknown", expected "ai"',
    ]);
  });
});
