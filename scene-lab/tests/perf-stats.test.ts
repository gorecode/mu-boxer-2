import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aggregateSessions, frameIntervals, hasTakenDamage, percentile, summarize, summarizeSession, validateLoad, validateSession } from '../scripts/perf/stats.ts';
import type { LoadMeasurement, Session } from '../scripts/perf/stats.ts';

const revision = 'a'.repeat(40);
const frames = [0, 16, 32, 49, 65, 81, 97, 113, 129, 145, 161];

function session(overrides: Partial<Session> = {}): Session {
  return {
    scenario: 'exchange', repeat: 1,
    meta: {
      revision, startedAt: new Date('2026-11-29T10:00:00.000Z').toISOString(), chrome: 'Chrome 143.0.0.0',
      platform: 'linux', viewport: { width: 1600, height: 900 }, gpu: 'software', jsHeapBytes: 1,
    },
    frames: [...frames], longTasks: [], longTasksSupported: true,
    ...overrides,
  };
}

function load(overrides: Partial<LoadMeasurement> = {}): LoadMeasurement {
  return {
    profile: 'cold', readyMs: 1200, domContentLoadedMs: 800, loadMs: 1300, totalRequests: 49,
    resources: [{ name: 'arena.webp', transferSize: 1000, encodedBodySize: 900, decodedBodySize: 1000, duration: 10, startTime: 5 }],
    rgbEstimateBytes: 52_000_000, jsHeapBytes: 20_000_000,
    ...overrides,
  };
}

test('damage is relative to the maximum reported by the HUD', () => {
  assert.equal(hasTakenDamage('240 / 240'), false);
  assert.equal(hasTakenDamage('239 / 240'), true);
  assert.equal(hasTakenDamage('182 / 240'), true);
  assert.equal(hasTakenDamage('80 / 80'), false);
  assert.equal(hasTakenDamage('0/80'), true);
});

test('missing or inconsistent HUD values cannot confirm a hit', () => {
  for (const health of [undefined, null, '', '0', ' / 240', '0 / 0', '-1 / 240', '81 / 80', '10 / 80 / 100']) {
    assert.equal(hasTakenDamage(health), false, String(health));
  }
});

test('nearest-rank percentiles match hand-computed values', () => {
  const sorted = [4, 8, 15, 16, 23, 42];
  assert.equal(percentile(sorted, 25), 8);
  assert.equal(percentile(sorted, 50), 15);
  assert.equal(percentile(sorted, 95), 42);
  assert.equal(percentile(sorted, 99), 42);
  assert.equal(percentile(sorted, 100), 42);
  assert.equal(percentile(sorted, 0), 4);
});

test('summarize reports count, mean and nearest-rank percentiles for a known sample', () => {
  const summary = summarize([16, 16, 17, 16, 16, 16, 16, 16, 16, 16]);
  assert.deepEqual(summary, { count: 10, min: 16, mean: 16.1, p50: 16, p95: 17, p99: 17, max: 17 });
  assert.throws(() => summarize([]), RangeError);
  assert.throws(() => summarize([16, Number.NaN]), TypeError);
  assert.throws(() => summarize([16, Number.POSITIVE_INFINITY]), TypeError);
});

test('frame intervals are derived from callback timestamps and respect a measurement window', () => {
  assert.deepEqual(frameIntervals([0, 10, 20, 30, 40]), [10, 10, 10, 10]);
  assert.deepEqual(frameIntervals([0, 10, 20, 30, 40], 10, 30), [10, 10]);
  assert.throws(() => frameIntervals([0]), RangeError);
  assert.throws(() => frameIntervals([0, 10, 10, 20]), RangeError);
  assert.throws(() => frameIntervals([0, 10, 5]), RangeError);
  assert.throws(() => frameIntervals([0, Number.NaN]), TypeError);
  assert.throws(() => frameIntervals([0, 10], 10, 10), RangeError);
});

test('a complete session validates and summarizes without dropping samples', () => {
  const value = session();
  validateSession(value);
  const summary = summarizeSession(value);
  assert.equal(summary.frames, 10);
  assert.equal(summary.frame.p95, 17);
  assert.throws(() => summarizeSession(session({ frames: [] })), RangeError);
  assert.throws(() => summarizeSession(session({ frames: [0, 16] })), RangeError);
});

test('missing browser APIs stay null, but incomplete or invalid metadata is rejected', () => {
  const value = session({ meta: { ...session().meta, gpu: null, jsHeapBytes: null } });
  validateSession(value);
  assert.equal(value.meta.gpu, null);
  assert.equal(value.meta.jsHeapBytes, null);

  assert.throws(() => validateSession(session({ meta: { ...session().meta, revision: 'abc' } })), TypeError);
  assert.throws(() => validateSession(session({ meta: { ...session().meta, startedAt: 'not-a-date' } })), TypeError);
  assert.throws(() => validateSession(session({ meta: { ...session().meta, chrome: '' } })), TypeError);
  assert.throws(() => validateSession(session({ meta: { ...session().meta, viewport: { width: 0, height: 900 } } })), RangeError);
  assert.throws(() => validateSession(session({ scenario: '' })), TypeError);
  assert.throws(() => validateSession(session({ repeat: 0 })), RangeError);
});

test('long-task samples are validated and cannot appear when the API is unavailable', () => {
  const value = session({ longTasks: [{ start: 10, duration: 55 }] });
  validateSession(value);
  assert.throws(() => validateSession(session({ longTasks: [{ start: 10, duration: Number.NaN }] })), TypeError);
  assert.throws(() => validateSession(session({ longTasks: [{ start: -1, duration: 10 }] })), RangeError);
  assert.throws(() => validateSession(session({ longTasks: [{ start: 10, duration: 55 }], longTasksSupported: false })), TypeError);
  validateSession(session({ longTasks: [], longTasksSupported: false }));
});

test('load measurement rejects empty or incomplete captures but accepts unmeasured optional values', () => {
  validateLoad(load());
  validateLoad(load({ rgbEstimateBytes: null, jsHeapBytes: null }));
  assert.throws(() => validateLoad(load({ resources: [] })), RangeError);
  assert.throws(() => validateLoad(load({ readyMs: 0 })), RangeError);
  assert.throws(() => validateLoad(load({ totalRequests: 0 })), RangeError);
  assert.throws(() => validateLoad(load({ profile: 'lukewarm' as LoadMeasurement['profile'] })), TypeError);
  assert.throws(() => validateLoad(load({ resources: [{ ...load().resources[0], transferSize: -1 }] })), RangeError);
});

test('aggregate keeps repeats per scenario and computes median percentiles across them', () => {
  const sessions = [
    session({ scenario: 'exchange', repeat: 1 }),
    session({ scenario: 'exchange', repeat: 2, frames: [0, 20, 40, 60, 80, 100, 120, 140, 160, 180, 200] }),
    session({ scenario: 'ko', repeat: 1 }),
  ];
  const aggregate = aggregateSessions(sessions);
  assert.equal(aggregate.length, 2);
  const exchange = aggregate.find(value => value.scenario === 'exchange')!;
  assert.equal(exchange.repeats, 2);
  assert.equal(exchange.frames, 20);
  assert.deepEqual(exchange.byRepeat.map(repeat => repeat.repeat), [1, 2]);
  assert.equal(exchange.p95Median, 17);
  assert.equal(exchange.p95Min, 17);
  assert.equal(exchange.p95Max, 20);
  assert.throws(() => aggregateSessions([]), RangeError);
});
