// Parses the Playwright JSON reporter into stable per-test records. The shard
// runner writes browser-test-results.json from these records, so every CI run
// exposes the same project/file/title ids that browser-timings.json uses.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type TestStatus = 'expected' | 'unexpected' | 'flaky' | 'skipped';

export type AttemptRecord = {
  retry: number;
  status: string;
  durationMs: number;
  workerIndex: number;
  parallelIndex: number;
};

export type TestRecord = {
  id: string;
  project: string;
  file: string;
  title: string;
  status: TestStatus;
  expectedStatus: string;
  attempts: AttemptRecord[];
  durationMs: number;
  retries: number;
  workerIndex: number | null;
  parallelIndex: number | null;
};

export type SlowTest = {
  id: string;
  durationMs: number;
  status: TestStatus;
  retries: number;
};

export type BrowserTestSummary = {
  status: number;
  wallMs: number;
  testMs: number;
  passed: number;
  flaky: number;
  failed: number;
  skipped: number;
  retries: number;
  missing: number;
  extra: number;
  top: SlowTest[];
};

export type BrowserTestResults = {
  version: 2;
  kind: 'browser-test-results';
  generatedAt: string;
  run: {
    sha: string | null;
    runId: string | null;
    runAttempt: string | null;
    job: string | null;
    shard: number;
    shards: number;
    workers: number;
  };
  plan: {
    expectedTests: number;
    expectedTestIds: string[];
    fallbackTests: number;
    staleTimings: number;
    staleTimingIds: string[];
  };
  summary: BrowserTestSummary;
  tests: TestRecord[];
  missingTestIds: string[];
  extraTestIds: string[];
};

export type BrowserReportMetadata = {
  shard: number;
  shards: number;
  workers: number;
  expectedTestIds: string[];
  fallbackTests: number;
  staleTimingIds: string[];
  status: number;
  sha?: string | null;
  runId?: string | null;
  runAttempt?: string | null;
  job?: string | null;
  generatedAt?: string;
};

export function testId(project: string, file: string, title: string): string {
  return `[${project}] ${file} \u203A ${title}`;
}

export function collectBrowserTestResults(value: unknown, metadata: BrowserReportMetadata): BrowserTestResults {
  const stats = readStats(value);
  const suites = readSuites(value);
  const tests: TestRecord[] = [];
  const seen = new Set<string>();
  for (const suite of suites) visitSuite(suite, [], true, tests, seen);

  const expected = [...new Set(metadata.expectedTestIds)];
  if (expected.length !== metadata.expectedTestIds.length) throw new Error('expected test id list contains duplicates');
  const expectedSet = new Set(expected);
  const actualSet = new Set(tests.map(test => test.id));
  const missingTestIds = expected.filter(id => !actualSet.has(id)).sort();
  const extraTestIds = tests.map(test => test.id).filter(id => !expectedSet.has(id)).sort();

  const summary = summarize(tests, stats, metadata.status, missingTestIds.length, extraTestIds.length);
  return {
    version: 2,
    kind: 'browser-test-results',
    generatedAt: metadata.generatedAt ?? new Date().toISOString(),
    run: {
      sha: metadata.sha ?? null,
      runId: metadata.runId ?? null,
      runAttempt: metadata.runAttempt ?? null,
      job: metadata.job ?? null,
      shard: metadata.shard,
      shards: metadata.shards,
      workers: metadata.workers,
    },
    plan: {
      expectedTests: expected.length,
      expectedTestIds: expected.sort(),
      fallbackTests: metadata.fallbackTests,
      staleTimings: metadata.staleTimingIds.length,
      staleTimingIds: [...metadata.staleTimingIds].sort(),
    },
    summary,
    tests: tests.sort((a, b) => a.id.localeCompare(b.id)),
    missingTestIds,
    extraTestIds,
  };
}

export function readBrowserTestResultsText(text: string): BrowserTestResults {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'parse error';
    throw new Error(`browser test results are not valid JSON: ${message}`);
  }
  return readBrowserTestResults(value);
}

export function readBrowserTestResults(value: unknown): BrowserTestResults {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('browser test results must be an object');
  }
  const record = value as Record<string, unknown>;
  if (record.version !== 2) throw new Error('browser test results version must be 2');
  if (record.kind !== 'browser-test-results') throw new Error('browser test results kind must be browser-test-results');
  if (!record.run || typeof record.run !== 'object' || Array.isArray(record.run)) {
    throw new Error('browser test results run must be an object');
  }
  const run = record.run as Record<string, unknown>;
  const shard = run.shard;
  const shards = run.shards;
  if (!Number.isInteger(shard) || (shard as number) < 1) throw new Error('browser test results run.shard must be a positive integer');
  if (!Number.isInteger(shards) || (shards as number) < 1) throw new Error('browser test results run.shards must be a positive integer');
  if ((shard as number) > (shards as number)) throw new Error('browser test results run.shard is outside 1..run.shards');
  if (!Number.isInteger(run.workers) || (run.workers as number) < 1) throw new Error('browser test results run.workers must be a positive integer');
  for (const key of ['sha', 'runId'] as const) {
    if (run[key] !== null && (typeof run[key] !== 'string' || run[key] === '')) {
      throw new Error(`browser test results run.${key} must be a non-empty string or null`);
    }
  }
  if (!record.plan || typeof record.plan !== 'object' || Array.isArray(record.plan)) {
    throw new Error('browser test results plan must be an object');
  }
  const plan = record.plan as Record<string, unknown>;
  if (!Array.isArray(plan.expectedTestIds) || plan.expectedTestIds.some(id => typeof id !== 'string' || id === '')) {
    throw new Error('browser test results plan.expectedTestIds must be a list of test ids');
  }
  if (plan.expectedTests !== plan.expectedTestIds.length) {
    throw new Error('browser test results plan.expectedTests does not match expectedTestIds');
  }
  if (!record.summary || typeof record.summary !== 'object' || Array.isArray(record.summary)) {
    throw new Error('browser test results summary must be an object');
  }
  const summary = record.summary as Record<string, unknown>;
  for (const key of ['status', 'wallMs', 'testMs', 'passed', 'flaky', 'failed', 'skipped', 'retries', 'missing', 'extra']) {
    if (typeof summary[key] !== 'number' || !Number.isFinite(summary[key])) {
      throw new Error(`browser test results summary.${key} must be a number`);
    }
  }
  if (!Array.isArray(record.tests)) throw new Error('browser test results tests must be a list');
  for (const key of ['missingTestIds', 'extraTestIds'] as const) {
    if (!Array.isArray(record[key]) || (record[key] as unknown[]).some(id => typeof id !== 'string')) {
      throw new Error(`browser test results ${key} must be a list of test ids`);
    }
  }
  const ids = new Set<string>();
  for (const test of record.tests) {
    if (!test || typeof test !== 'object' || Array.isArray(test)) throw new Error('browser test results test must be an object');
    const entry = test as Record<string, unknown>;
    for (const key of ['id', 'project', 'file', 'title'] as const) {
      if (typeof entry[key] !== 'string' || entry[key] === '') {
        throw new Error(`browser test results test is missing ${key}`);
      }
    }
    const id = entry.id as string;
    if (id !== testId(entry.project as string, entry.file as string, entry.title as string)) {
      throw new Error(`browser test results id does not match project, file and title: "${id}"`);
    }
    if (!['expected', 'unexpected', 'flaky', 'skipped'].includes(entry.status as string)) {
      throw new Error(`browser test results test "${id}" has unknown status "${String(entry.status)}"`);
    }
    if (!Array.isArray(entry.attempts)) throw new Error(`browser test results test "${id}" is missing attempts`);
    for (const attempt of entry.attempts) {
      if (!attempt || typeof attempt !== 'object' || Array.isArray(attempt)) {
        throw new Error(`browser test results test "${id}" has a malformed attempt`);
      }
      const item = attempt as Record<string, unknown>;
      if (typeof item.status !== 'string' || typeof item.durationMs !== 'number' || !Number.isFinite(item.durationMs) || item.durationMs < 0) {
        throw new Error(`browser test results test "${id}" has a malformed attempt duration or status`);
      }
      if (typeof item.retry !== 'number' || !Number.isInteger(item.retry) || item.retry < 0) {
        throw new Error(`browser test results test "${id}" has a malformed attempt retry`);
      }
    }
    if (typeof entry.durationMs !== 'number' || !Number.isFinite(entry.durationMs) || entry.durationMs < 0) {
      throw new Error(`browser test results test "${id}" has a malformed durationMs`);
    }
    if (typeof entry.retries !== 'number' || !Number.isInteger(entry.retries) || entry.retries < 0) {
      throw new Error(`browser test results test "${id}" has malformed retries`);
    }
    if (ids.has(id)) throw new Error(`browser test results contain duplicate test id "${id}"`);
    ids.add(id);
  }
  return value as BrowserTestResults;
}

export function summarize(
  tests: TestRecord[],
  stats: { durationMs: number },
  status: number,
  missing: number,
  extra: number,
  topLimit = 15,
): BrowserTestSummary {
  let testMs = 0;
  for (const test of tests) for (const attempt of test.attempts) testMs += attempt.durationMs;
  const top = tests
    .filter(test => test.durationMs > 0)
    .sort((a, b) => b.durationMs - a.durationMs || a.id.localeCompare(b.id))
    .slice(0, topLimit)
    .map(test => ({ id: test.id, durationMs: test.durationMs, status: test.status, retries: test.retries }));
  return {
    status,
    wallMs: Math.round(stats.durationMs),
    testMs: Math.round(testMs),
    passed: tests.filter(test => test.status === 'expected').length,
    flaky: tests.filter(test => test.status === 'flaky').length,
    failed: tests.filter(test => test.status === 'unexpected').length,
    skipped: tests.filter(test => test.status === 'skipped').length,
    retries: tests.reduce((sum, test) => sum + test.retries, 0),
    missing,
    extra,
    top,
  };
}

export function formatBrowserSummary(results: BrowserTestResults): string {
  const { run, plan, summary } = results;
  const shardLabel = `Browser shard ${run.shard}/${run.shards}`;
  const runLabel = run.sha
    ? `${run.runId ? `[\`${run.sha.slice(0, 8)}\`](https://github.com/gorecode/mu-boxer-2/actions/runs/${run.runId})` : `\`${run.sha.slice(0, 8)}\``}${run.runAttempt ? ` attempt ${run.runAttempt}` : ''}`
    : 'local run';
  const result = summary.status === 0 ? 'passed' : `failed (exit ${summary.status})`;
  const lines = [
    `### ${shardLabel} — ${results.tests.length} reported tests`,
    `- run: ${runLabel}, ${summary.wallMs > 0 ? `${formatSeconds(summary.wallMs)} wall, ` : ''}${formatSeconds(summary.testMs)} test time (all attempts), ${run.workers} workers`,
    `- result: **${result}** — ${summary.passed} passed, ${summary.flaky} flaky, ${summary.failed} failed, ${summary.skipped} skipped, ${summary.retries} retries`,
    `- completeness: ${results.tests.length}/${plan.expectedTests} planned tests reported, missing ${summary.missing}, extra ${summary.extra}`,
    `- timings: ${plan.fallbackTests} planned tests use fallbackMs, ${plan.staleTimings} stale ids${plan.staleTimingIds.length > 0 ? `: ${plan.staleTimingIds.slice(0, 5).map(id => `\`${id}\``).join(', ')}` : ''}`,
  ];
  if (summary.top.length > 0) {
    lines.push(`- slowest: ${summary.top.slice(0, 10).map(test => `\`${test.id}\` ${formatSeconds(test.durationMs)}${test.retries > 0 ? ` (${test.retries} retries)` : ''}`).join('; ')}`);
  }
  if (results.missingTestIds.length > 0) {
    lines.push(`- missing: ${results.missingTestIds.slice(0, 5).map(id => `\`${id}\``).join(', ')}`);
  }
  if (results.extraTestIds.length > 0) {
    lines.push(`- extra: ${results.extraTestIds.slice(0, 5).map(id => `\`${id}\``).join(', ')}`);
  }
  return lines.join('\n');
}

export function writeBrowserTestResults(root: string, results: BrowserTestResults): string {
  const dir = path.join(root, 'test-results');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'browser-test-results.json');
  writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`);
  return file;
}

export function appendStepSummary(results: BrowserTestResults): string | undefined {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return undefined;
  appendFileSync(file, `${formatBrowserSummary(results)}\n\n`);
  return file;
}

function visitSuite(
  value: unknown,
  nesting: string[],
  topLevel: boolean,
  output: TestRecord[],
  seen: Set<string>,
): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('playwright report suite must be an object');
  const suite = value as Record<string, unknown>;
  if (typeof suite.title !== 'string') throw new Error('playwright report suite is missing title');
  const nextNesting = topLevel ? [] : [...nesting, suite.title];
  if (Array.isArray(suite.specs)) {
    for (const spec of suite.specs) {
      if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('playwright report spec must be an object');
      const item = spec as Record<string, unknown>;
      if (typeof item.title !== 'string' || typeof item.file !== 'string') {
        throw new Error('playwright report spec is missing title or file');
      }
      const title = [...nextNesting, item.title].join(' \u203A ');
      if (!Array.isArray(item.tests)) throw new Error(`playwright report spec "${title}" is missing tests`);
      for (const test of item.tests) {
        const record = readTestRecord(test);
        const project = record.project;
        const id = testId(project, item.file, title);
        if (seen.has(id)) throw new Error(`playwright report contains duplicate test id "${id}"`);
        seen.add(id);
        output.push({
          ...record,
          id,
          file: item.file,
          title,
        });
      }
    }
  }
  if (Array.isArray(suite.suites)) {
    for (const child of suite.suites) visitSuite(child, nextNesting, false, output, seen);
  }
}

function readTestRecord(value: unknown): Omit<TestRecord, 'id' | 'file' | 'title'> & { file?: string; title?: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('playwright report test must be an object');
  const test = value as Record<string, unknown>;
  if (typeof test.projectName !== 'string' || test.projectName === '') throw new Error('playwright report test is missing projectName');
  if (typeof test.status !== 'string') throw new Error(`playwright report test for "${test.projectName}" is missing status`);
  if (!['expected', 'unexpected', 'flaky', 'skipped'].includes(test.status)) {
    throw new Error(`playwright report test for "${test.projectName}" has unknown status "${test.status}"`);
  }
  if (!Array.isArray(test.results)) throw new Error(`playwright report test for "${test.projectName}" is missing results`);
  const attempts: AttemptRecord[] = [];
  for (const result of test.results) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('playwright report result must be an object');
    const item = result as Record<string, unknown>;
    if (typeof item.duration !== 'number' || !Number.isFinite(item.duration) || item.duration < 0) {
      throw new Error('playwright report result duration must be a non-negative number');
    }
    attempts.push({
      retry: typeof item.retry === 'number' ? item.retry : 0,
      status: typeof item.status === 'string' ? item.status : 'unknown',
      durationMs: Math.round(item.duration),
      workerIndex: typeof item.workerIndex === 'number' ? item.workerIndex : -1,
      parallelIndex: typeof item.parallelIndex === 'number' ? item.parallelIndex : -1,
    });
  }
  const last = attempts[attempts.length - 1];
  return {
    project: test.projectName,
    status: test.status as TestStatus,
    expectedStatus: typeof test.expectedStatus === 'string' ? test.expectedStatus : 'passed',
    attempts,
    durationMs: last?.durationMs ?? 0,
    retries: attempts.reduce((max, attempt) => Math.max(max, attempt.retry), 0),
    workerIndex: last?.workerIndex ?? null,
    parallelIndex: last?.parallelIndex ?? null,
  };
}

function readStats(value: unknown): { durationMs: number } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('playwright report must be an object');
  const record = value as Record<string, unknown>;
  if (!record.stats || typeof record.stats !== 'object' || Array.isArray(record.stats)) {
    throw new Error('playwright report is missing stats');
  }
  const stats = record.stats as Record<string, unknown>;
  if (typeof stats.duration !== 'number' || !Number.isFinite(stats.duration) || stats.duration < 0) {
    throw new Error('playwright report stats.duration must be a non-negative number');
  }
  return { durationMs: stats.duration };
}

function readSuites(value: unknown): unknown[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('playwright report must be an object');
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.suites)) throw new Error('playwright report is missing suites');
  return record.suites;
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}
