import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkFightClock, type SampledFrame } from './dash-clock.ts';

const frame = (phase: string, t?: number, clock?: unknown): SampledFrame => ({ phase, ...(t === undefined ? {} : { t }), ...(clock === undefined ? {} : { clock }) });

describe('dash capture fight clock', () => {
  it('accepts finite times and allows repeats during hitstop', () => {
    const check = checkFightClock([
      frame('countdown'), frame('fighting', 0), frame('fighting', 0.4), frame('fighting', 0.4),
      frame('fighting', 1.2), frame('ending', 1.2), frame('paused'), frame('fighting', 1.6),
    ]);
    assert.deepEqual(check.problems, []);
    assert.equal(check.frames, 5);
    assert.deepEqual(check.segments, [{ round: 1, frames: 5, startTime: 0, endTime: 1.6 }]);
  });

  it('resets the clock at a new round but not at a pause', () => {
    const check = checkFightClock([
      frame('fighting', 8), frame('win', 8), frame('countdown'), frame('fighting', 0), frame('fighting', 0.5),
    ]);
    assert.deepEqual(check.problems, []);
    assert.deepEqual(check.segments, [
      { round: 1, frames: 1, startTime: 8, endTime: 8 },
      { round: 2, frames: 2, startTime: 0, endTime: 0.5 },
    ]);
    const paused = checkFightClock([
      frame('fighting', 1), frame('paused'), frame('fighting', 0.9),
    ]);
    assert.deepEqual(paused.problems.map(problem => problem.reason), ['decreased']);
  });

  it('reports a missing clock on a fighting frame explicitly', () => {
    const check = checkFightClock([frame('fighting', 1), frame('fighting'), frame('fighting', 1.2)]);
    assert.equal(check.problems.length, 1);
    assert.equal(check.problems[0]?.reason, 'missing');
    assert.equal(check.problems[0]?.index, 1);
    assert.equal(check.problems[0]?.round, 1);
  });

  it('reports an invalid clock and names the raw value', () => {
    const check = checkFightClock([frame('fighting', 1), frame('fighting', undefined, 'nope')]);
    assert.deepEqual(check.problems.map(problem => [problem.reason, problem.clock]), [['invalid', 'nope']]);
  });

  it('reports a clock that goes backwards inside a round', () => {
    const check = checkFightClock([frame('fighting', 2), frame('fighting', 1.5)]);
    assert.deepEqual(check.problems, [{ reason: 'decreased', index: 1, phase: 'fighting', round: 1, value: 1.5, previous: 2 }]);
  });
});
