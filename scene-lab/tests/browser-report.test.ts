import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  collectBrowserTestResults,
  formatBrowserSummary,
  readBrowserTestResults,
  testId,
  type BrowserTestResults,
  type TestStatus,
} from '../scripts/ci/browser-report.ts';
import {
  buildTimingUpdate,
  formatDistributionComparison,
  formatTimingUpdate,
} from '../scripts/ci/browser-timings.ts';
import { partitionBrowserShards, type TimingManifest } from '../scripts/ci/browser-shards.ts';

type SampleResult = { retry: number; status: string; duration: number; workerIndex?: number; parallelIndex?: number };
type SampleTest = {
  project: string;
  file?: string;
  title: string;
  describe?: string[];
  status?: TestStatus;
  results?: SampleResult[];
};

function playwrightJson(tests: SampleTest[], durationMs = 5000): unknown {
  const files = new Map<string, SampleTest[]>();
  for (const sample of tests) {
    const file = sample.file ?? 'sample.spec.ts';
    const group = files.get(file) ?? [];
    group.push(sample);
    files.set(file, group);
  }
  const suites = [...files.entries()].map(([file, fileTests]) => ({
    title: file,
    file,
    specs: fileTests.filter(sample => !sample.describe?.length).map(sample => ({
      title: sample.title,
      file,
      tests: [testEntry(sample)],
    })),
    suites: fileTests.filter(sample => sample.describe?.length).map(sample => ({
      title: sample.describe?.join(' \u203A '),
      file,
      specs: [{
        title: sample.title,
        file,
        tests: [testEntry(sample)],
      }],
    })),
  }));
  return { stats: { duration: durationMs }, suites };
}

function testEntry(sample: SampleTest): Record<string, unknown> {
  return {
    projectName: sample.project,
    status: sample.status ?? 'expected',
    expectedStatus: 'passed',
    results: (sample.results ?? [{ retry: 0, status: 'passed', duration: 1000 }]).map(result => ({
      retry: result.retry,
      status: result.status,
      duration: result.duration,
      workerIndex: result.workerIndex ?? 0,
      parallelIndex: result.parallelIndex ?? 0,
    })),
  };
}

function collect(samples: SampleTest[], expected: string[], status = 0): BrowserTestResults {
  return collectBrowserTestResults(playwrightJson(samples), {
    shard: 1,
    shards: 4,
    workers: 2,
    expectedTestIds: expected,
    fallbackTests: 0,
    staleTimingIds: [],
    status,
    sha: '1234567890123456789012345678901234567890',
    runId: '1000',
    runAttempt: '1',
    job: 'check',
  });
}

function parseTestId(id: string): { project: string; file: string; title: string } {
  const match = /^\[([^\]]+)\] (.+?) \u203A (.+)$/.exec(id);
  if (!match) throw new Error(`bad test id ${id}`);
  return { project: match[1] ?? '', file: match[2] ?? '', title: match[3] ?? '' };
}

function storedReport(input: {
  runId?: string | null;
  sha?: string | null;
  shard?: number;
  shards?: number;
  tests: Array<{ id: string; durationMs?: number; skipped?: boolean }>;
  failed?: number;
  status?: number;
  missing?: number;
}): BrowserTestResults {
  const shard = input.shard ?? 1;
  const shards = input.shards ?? 2;
  const tests = input.tests.map(item => {
    const parts = parseTestId(item.id);
    const status: TestStatus = item.skipped ? 'skipped' : 'expected';
    const durationMs = item.durationMs ?? 0;
    return {
      id: item.id,
      project: parts.project,
      file: parts.file,
      title: parts.title,
      status,
      expectedStatus: 'passed',
      attempts: item.skipped ? [] : [{
        retry: 0,
        status: 'passed',
        durationMs,
        workerIndex: 0,
        parallelIndex: 0,
      }],
      durationMs: item.skipped ? 0 : durationMs,
      retries: 0,
      workerIndex: item.skipped ? null : 0,
      parallelIndex: item.skipped ? null : 0,
    };
  });
  return {
    version: 2,
    kind: 'browser-test-results',
    generatedAt: '2026-11-30T00:00:00.000Z',
    run: {
      sha: input.sha === undefined ? 'a'.repeat(40) : input.sha,
      runId: input.runId === undefined ? '1000' : input.runId,
      runAttempt: '1',
      job: 'check',
      shard,
      shards,
      workers: 2,
    },
    plan: {
      expectedTests: tests.length,
      expectedTestIds: tests.map(item => item.id).sort(),
      fallbackTests: 0,
      staleTimings: 0,
      staleTimingIds: [],
    },
    summary: {
      status: input.status ?? 0,
      wallMs: 5000,
      testMs: tests.reduce((sum, item) => sum + item.durationMs, 0),
      passed: tests.filter(item => item.status === 'expected').length,
      flaky: 0,
      failed: input.failed ?? 0,
      skipped: tests.filter(item => item.status === 'skipped').length,
      retries: 0,
      missing: input.missing ?? 0,
      extra: 0,
      top: [],
    },
    tests,
    missingTestIds: [],
    extraTestIds: [],
  };
}

const alpha = testId('desktop', 'sample.spec.ts', 'alpha');
const beta = testId('mobile', 'sample.spec.ts', 'beta');
const gamma = testId('desktop', 'sample.spec.ts', 'gamma');
const delta = testId('mobile', 'other.spec.ts', 'delta');

test('per-test records keep attempts, flaky and skipped separate from passed', () => {
  const results = collect([
    { project: 'desktop', title: 'stable', results: [{ retry: 0, status: 'passed', duration: 1200 }] },
    { project: 'desktop', title: 'retried', status: 'flaky', results: [
      { retry: 0, status: 'failed', duration: 800 },
      { retry: 1, status: 'passed', duration: 900 },
    ] },
    { project: 'mobile', title: 'conditional', status: 'skipped', results: [] },
    { project: 'mobile', title: 'nested', describe: ['group'], results: [{ retry: 0, status: 'passed', duration: 400 }] },
  ], [
    testId('desktop', 'sample.spec.ts', 'stable'),
    testId('desktop', 'sample.spec.ts', 'retried'),
    testId('mobile', 'sample.spec.ts', 'conditional'),
    testId('mobile', 'sample.spec.ts', 'group \u203A nested'),
  ]);

  assert.equal(results.tests.length, 4);
  const retried = results.tests.find(item => item.title === 'retried');
  assert.equal(retried?.id, testId('desktop', 'sample.spec.ts', 'retried'));
  assert.equal(retried?.status, 'flaky');
  assert.equal(retried?.durationMs, 900);
  assert.equal(retried?.retries, 1);
  assert.deepEqual(retried?.attempts.map(attempt => attempt.status), ['failed', 'passed']);
  const skipped = results.tests.find(item => item.title === 'conditional');
  assert.equal(skipped?.durationMs, 0);
  assert.equal(skipped?.attempts.length, 0);
  assert.equal(results.summary.passed, 2);
  assert.equal(results.summary.flaky, 1);
  assert.equal(results.summary.failed, 0);
  assert.equal(results.summary.skipped, 1);
  assert.equal(results.summary.retries, 1);
  assert.equal(results.summary.testMs, 1200 + 800 + 900 + 400);
  assert.equal(results.summary.wallMs, 5000);
  assert.deepEqual(results.missingTestIds, []);
  assert.deepEqual(results.extraTestIds, []);
  const summary = formatBrowserSummary(results);
  assert.match(summary, /2 passed, 1 flaky, 0 failed, 1 skipped, 1 retries/);
  assert.match(summary, /4\/4 planned tests reported/);
});

test('missing and extra test ids are counted instead of silently dropped', () => {
  const results = collect([
    { project: 'desktop', title: 'known' },
    { project: 'desktop', title: 'unexpected' },
  ], [testId('desktop', 'sample.spec.ts', 'known'), testId('mobile', 'sample.spec.ts', 'absent')]);
  assert.deepEqual(results.missingTestIds, [testId('mobile', 'sample.spec.ts', 'absent')]);
  assert.deepEqual(results.extraTestIds, [testId('desktop', 'sample.spec.ts', 'unexpected')]);
  assert.equal(results.summary.missing, 1);
  assert.equal(results.summary.extra, 1);
  assert.match(formatBrowserSummary(results), /missing 1, extra 1/);
});

test('corrupt or ambiguous playwright results fail closed', () => {
  assert.throws(() => collectBrowserTestResults({}, {
    shard: 1, shards: 1, workers: 1, expectedTestIds: [], fallbackTests: 0, staleTimingIds: [], status: 0,
  }), /missing stats/);
  const duplicate = playwrightJson([
    { project: 'desktop', title: 'same' },
    { project: 'desktop', title: 'same' },
  ]);
  assert.throws(() => collectBrowserTestResults(duplicate, {
    shard: 1, shards: 1, workers: 1, expectedTestIds: [], fallbackTests: 0, staleTimingIds: [], status: 0,
  }), /duplicate test id/);
  const invalid = playwrightJson([{ project: 'desktop', title: 'bad', status: 'mystery' as TestStatus }]);
  assert.throws(() => collectBrowserTestResults(invalid, {
    shard: 1, shards: 1, workers: 1, expectedTestIds: [], fallbackTests: 0, staleTimingIds: [], status: 0,
  }), /unknown status/);
});

test('a complete baseline uses the last attempt and the median across runs', () => {
  const first = [
    storedReport({ runId: '100', sha: 'a'.repeat(40), shard: 1, tests: [
      { id: alpha, durationMs: 100 },
      { id: beta, durationMs: 500 },
      { id: gamma, skipped: true },
    ] }),
    storedReport({ runId: '100', sha: 'a'.repeat(40), shard: 2, tests: [
      { id: delta, durationMs: 1000 },
    ] }),
  ];
  const second = [
    storedReport({ runId: '101', sha: 'b'.repeat(40), shard: 1, tests: [
      { id: alpha, durationMs: 300 },
      { id: beta, durationMs: 700 },
      { id: gamma, skipped: true },
    ] }),
    storedReport({ runId: '101', sha: 'b'.repeat(40), shard: 2, tests: [
      { id: delta, durationMs: 1500 },
    ] }),
  ];
  const update = buildTimingUpdate({
    reports: [...first, ...second],
    fallbackMs: 2450,
    listedIds: [alpha, beta, gamma, delta, testId('desktop', 'sample.spec.ts', 'new')],
  });
  assert.equal(update.manifest.version, 1);
  assert.equal(update.manifest.fallbackMs, 2450);
  assert.equal(update.manifest.unit, 'ms');
  assert.match(update.manifest.method, /Median/);
  assert.deepEqual(update.manifest.runs, [
    { id: '100', sha: 'a'.repeat(40) },
    { id: '101', sha: 'b'.repeat(40) },
  ]);
  assert.equal(update.manifest.tests[alpha], 200);
  assert.equal(update.manifest.tests[beta], 600);
  assert.equal(update.manifest.tests[gamma], 0);
  assert.equal(update.manifest.tests[delta], 1250);
  assert.equal(update.manifest.tests[testId('desktop', 'sample.spec.ts', 'new')], undefined);
  assert.equal(update.measuredTests, 4);
  assert.equal(update.skippedTests, 1);
  assert.equal(update.newListedIds.length, 1);
  const formatted = formatTimingUpdate(update);
  assert.match(formatted, /runs: 2/);
  assert.match(formatted, /4 measured, 1 never measured/);
});

test('weights round the median and report stale report ids', () => {
  const one = storedReport({ runId: '1', shard: 1, shards: 1, tests: [
    { id: alpha, durationMs: 100 },
    { id: beta, durationMs: 200 },
  ] });
  const two = storedReport({ runId: '2', sha: 'b'.repeat(40), shard: 1, shards: 1, tests: [
    { id: alpha, durationMs: 201 },
    { id: beta, durationMs: 300 },
  ] });
  const update = buildTimingUpdate({ reports: [one, two], fallbackMs: 1000, listedIds: [alpha] });
  assert.equal(update.manifest.tests[alpha], 151);
  assert.deepEqual(update.staleTimingIds, [beta]);
  assert.deepEqual(update.newListedIds, []);
});

test('an incomplete, failed or duplicated baseline is rejected', () => {
  const complete = [
    storedReport({ runId: '1', shard: 1, tests: [{ id: alpha, durationMs: 100 }] }),
    storedReport({ runId: '1', shard: 2, tests: [{ id: beta, durationMs: 100 }] }),
  ];
  assert.throws(() => buildTimingUpdate({ reports: [complete[0] as BrowserTestResults], fallbackMs: 1000 }), /missing shard 2/);
  const failed = storedReport({ runId: '2', shard: 1, tests: [{ id: alpha, durationMs: 100 }] });
  failed.summary.status = 1;
  assert.throws(() => buildTimingUpdate({ reports: [failed], fallbackMs: 1000 }), /did not pass/);
  const incomplete = storedReport({ runId: '3', shard: 1, tests: [{ id: alpha, durationMs: 100 }] });
  incomplete.summary.missing = 1;
  assert.throws(() => buildTimingUpdate({ reports: [incomplete], fallbackMs: 1000 }), /incomplete/);
  const duplicated = [
    storedReport({ runId: '4', shard: 1, tests: [{ id: alpha, durationMs: 100 }] }),
    storedReport({ runId: '4', shard: 2, tests: [{ id: alpha, durationMs: 100 }] }),
  ];
  assert.throws(() => buildTimingUpdate({ reports: duplicated, fallbackMs: 1000 }), /more than one shard/);
});

test('runs with different test sets or without run metadata are not comparable', () => {
  const first = [
    storedReport({ runId: '1', shard: 1, tests: [{ id: alpha, durationMs: 100 }] }),
    storedReport({ runId: '1', shard: 2, tests: [{ id: beta, durationMs: 100 }] }),
  ];
  const second = [
    storedReport({ runId: '2', shard: 1, tests: [{ id: alpha, durationMs: 100 }] }),
    storedReport({ runId: '2', shard: 2, tests: [{ id: gamma, durationMs: 100 }] }),
  ];
  assert.throws(() => buildTimingUpdate({ reports: [...first, ...second], fallbackMs: 1000 }), /not comparable/);
  const local = [storedReport({ runId: null, shard: 1, tests: [{ id: alpha, durationMs: 100 }] })];
  assert.throws(() => buildTimingUpdate({ reports: local, fallbackMs: 1000 }), /needs run\.runId/);
  assert.throws(() => buildTimingUpdate({ reports: [], fallbackMs: 1000 }), /at least one/);
  assert.throws(() => buildTimingUpdate({ reports: first, fallbackMs: 0 }), /fallbackMs/);
});

test('stored report validation rejects ids that do not match their parts', () => {
  const report = storedReport({ runId: '1', shard: 1, shards: 1, tests: [{ id: alpha, durationMs: 100 }] });
  (report.tests[0] as { id: string }).id = 'not-an-id';
  assert.throws(() => readBrowserTestResults(report), /does not match/);
});

test('distribution comparison prints both manifests on the same tests', () => {
  const oldManifest: TimingManifest = {
    version: 1,
    fallbackMs: 1000,
    tests: { [alpha]: 1000, [beta]: 1000, [gamma]: 1000, [delta]: 1000 },
  };
  const newManifest: TimingManifest = {
    version: 1,
    fallbackMs: 1000,
    tests: { [alpha]: 2000, [beta]: 2000, [gamma]: 100, [delta]: 100 },
  };
  const tests = [alpha, beta, gamma, delta].map(id => ({ id, ...parseTestId(id) }));
  const options = { tests, shards: 2, workers: 2, requiredProjects: ['desktop', 'mobile'] };
  const before = partitionBrowserShards({ ...options, manifest: oldManifest });
  const after = partitionBrowserShards({ ...options, manifest: newManifest });
  const text = formatDistributionComparison(before, after);
  assert.match(text, /same 4 tests/);
  assert.match(text, /max estimated wall/);
  assert.match(text, /before:/);
  assert.match(text, /after:/);
});
