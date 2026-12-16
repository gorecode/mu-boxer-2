// Rebuilds browser-timings.json from complete CI runs. A baseline only accepts
// clean reports that cover every shard of a run exactly once; the weight of a
// test is the last non-skipped attempt in a run, then the median across runs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readBrowserTestResults,
  readBrowserTestResultsText,
  type BrowserTestResults,
} from './browser-report.ts';
import {
  CI_SHARDS,
  CI_WORKERS,
  defaultTimingsPath,
  loadPlaywrightList,
  parsePlaywrightList,
  partitionBrowserShards,
  readTimingManifestText,
  REQUIRED_PROJECTS,
  sceneLabRoot,
  type ListedTest,
  type Partition,
  type TimingManifest,
} from './browser-shards.ts';

export type TimingRun = { id: string; sha: string };

export type BrowserTimingManifest = TimingManifest & {
  unit: 'ms';
  method: string;
  runs: TimingRun[];
};

export type TimingUpdate = {
  manifest: BrowserTimingManifest;
  runs: TimingRun[];
  measuredTests: number;
  skippedTests: number;
  newListedIds: string[];
  staleTimingIds: string[];
};

export type ComparableRun = {
  runId: string;
  sha: string;
  tests: Map<string, { durationMs: number; skipped: boolean }>;
};

export function buildTimingUpdate(input: {
  reports: BrowserTestResults[];
  listedIds?: string[];
  fallbackMs: number;
}): TimingUpdate {
  if (input.reports.length === 0) throw new Error('at least one browser test report is required');
  if (typeof input.fallbackMs !== 'number' || !Number.isFinite(input.fallbackMs) || input.fallbackMs <= 0) {
    throw new Error('fallbackMs must be a positive number');
  }
  const reports = input.reports.map(report => readBrowserTestResults(report));
  const runs = validateComparableRuns(reports);
  const runIds = [...runs.keys()].sort((a, b) => a.localeCompare(b));
  const signature = [...(runs.get(runIds[0] ?? '')?.tests.keys() ?? [])].sort();
  const listed = input.listedIds ? [...new Set(input.listedIds)].sort() : signature;
  const listedSet = new Set(listed);
  const reportSet = new Set(signature);
  const newListedIds = listed.filter(id => !reportSet.has(id));
  const staleTimingIds = signature.filter(id => !listedSet.has(id));

  const tests: Record<string, number> = {};
  let skippedTests = 0;
  for (const id of listed) {
    if (!reportSet.has(id)) continue;
    const samples: number[] = [];
    for (const runId of runIds) {
      const run = runs.get(runId);
      const test = run?.tests.get(id);
      if (!test) throw new Error(`run ${runId} is missing test "${id}"`);
      if (test.skipped) continue;
      samples.push(test.durationMs);
    }
    if (samples.length === 0) {
      skippedTests += 1;
      tests[id] = 0;
      continue;
    }
    tests[id] = Math.round(median(samples));
  }

  const runList: TimingRun[] = runIds.map(runId => {
    const run = runs.get(runId);
    if (!run) throw new Error(`run ${runId} disappeared`);
    return { id: runId, sha: run.sha };
  });
  const manifest: BrowserTimingManifest = {
    version: 1,
    fallbackMs: input.fallbackMs,
    unit: 'ms',
    method: 'Median milliseconds of the last non-skipped attempt of each test per clean CI run, across complete runs (every shard). 0 means the listed test never reported a duration (typically skipped). A test absent from this map uses fallbackMs.',
    runs: runList,
    tests: sortRecord(tests),
  };
  return {
    manifest,
    runs: runList,
    measuredTests: Object.keys(tests).length,
    skippedTests,
    newListedIds,
    staleTimingIds,
  };
}

export function validateComparableRuns(reports: BrowserTestResults[]): Map<string, ComparableRun> {
  const grouped = new Map<string, BrowserTestResults[]>();
  for (const report of reports) {
    const { runId, sha, shard, shards } = report.run;
    if (!runId) throw new Error('every report used as a baseline needs run.runId');
    if (!sha) throw new Error(`run ${runId} shard ${shard} has no run.sha`);
    if (report.summary.status !== 0 || report.summary.failed !== 0) {
      throw new Error(`run ${runId} shard ${shard} did not pass (exit ${report.summary.status}, ${report.summary.failed} failed)`);
    }
    if (report.summary.missing !== 0 || report.summary.extra !== 0 || report.missingTestIds.length > 0 || report.extraTestIds.length > 0) {
      throw new Error(`run ${runId} shard ${shard} is incomplete (${report.summary.missing} missing, ${report.summary.extra} extra)`);
    }
    if (report.tests.length !== report.plan.expectedTests) {
      throw new Error(`run ${runId} shard ${shard} reported ${report.tests.length} of ${report.plan.expectedTests} planned tests`);
    }
    const ids = new Set(report.tests.map(test => test.id));
    if (ids.size !== report.tests.length) throw new Error(`run ${runId} shard ${shard} has duplicate test ids`);
    for (const id of report.plan.expectedTestIds) {
      if (!ids.has(id)) throw new Error(`run ${runId} shard ${shard} is missing planned test "${id}"`);
    }
    if (shard > shards) throw new Error(`run ${runId} shard ${shard} is outside 1..${shards}`);
    const group = grouped.get(runId) ?? [];
    group.push(report);
    grouped.set(runId, group);
  }

  const result = new Map<string, ComparableRun>();
  let referenceSignature: string[] | undefined;
  let referenceShards: number | undefined;
  let referenceWorkers: number | undefined;
  for (const [runId, runReports] of [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const shards = runReports[0]?.run.shards ?? 0;
    const workers = runReports[0]?.run.workers ?? 0;
    const shas = new Set(runReports.map(report => report.run.sha));
    if (shas.size !== 1) throw new Error(`run ${runId} mixes commits ${[...shas].join(', ')}`);
    if (referenceShards === undefined) referenceShards = shards;
    if (referenceWorkers === undefined) referenceWorkers = workers;
    if (shards !== referenceShards) throw new Error(`run ${runId} has ${shards} shards, comparable runs use ${referenceShards}`);
    if (workers !== referenceWorkers) throw new Error(`run ${runId} has ${workers} workers, comparable runs use ${referenceWorkers}`);
    const seenShards = new Set<number>();
    for (const report of runReports) {
      if (seenShards.has(report.run.shard)) throw new Error(`run ${runId} contains shard ${report.run.shard} twice`);
      seenShards.add(report.run.shard);
    }
    for (let shard = 1; shard <= shards; shard += 1) {
      if (!seenShards.has(shard)) throw new Error(`run ${runId} is missing shard ${shard} of ${shards}`);
    }
    const tests = new Map<string, { durationMs: number; skipped: boolean }>();
    for (const report of runReports) {
      for (const test of report.tests) {
        if (tests.has(test.id)) throw new Error(`run ${runId} contains test "${test.id}" in more than one shard`);
        const attempts = test.attempts.filter(attempt => attempt.status !== 'skipped');
        const last = attempts[attempts.length - 1];
        tests.set(test.id, {
          durationMs: last?.durationMs ?? 0,
          skipped: attempts.length === 0,
        });
      }
    }
    const signature = [...tests.keys()].sort();
    const reference = referenceSignature;
    if (reference === undefined) {
      referenceSignature = signature;
    } else if (signature.length !== reference.length || signature.some((id, index) => id !== reference[index])) {
      const missing = reference.filter(id => !tests.has(id));
      const extra = signature.filter(id => !reference.includes(id));
      throw new Error(`run ${runId} is not comparable: missing ${missing.length} (${missing.slice(0, 3).join(' | ')}), extra ${extra.length} (${extra.slice(0, 3).join(' | ')})`);
    }
    result.set(runId, {
      runId,
      sha: runReports[0]?.run.sha ?? '',
      tests,
    });
  }
  return result;
}

export function formatTimingUpdate(update: TimingUpdate): string {
  const lines = [
    `runs: ${update.runs.length} (${update.runs.map(run => `https://github.com/gorecode/mu-boxer-2/actions/runs/${run.id}`).join(', ')})`,
    `weights: ${update.measuredTests} measured, ${update.skippedTests} never measured (0), ${update.newListedIds.length} listed without a sample (fallback), ${update.staleTimingIds.length} stale report ids`,
  ];
  if (update.staleTimingIds.length > 0) {
    lines.push(`stale: ${update.staleTimingIds.slice(0, 5).join(' | ')}${update.staleTimingIds.length > 5 ? ' ...' : ''}`);
  }
  if (update.newListedIds.length > 0) {
    lines.push(`fallback: ${update.newListedIds.slice(0, 5).join(' | ')}${update.newListedIds.length > 5 ? ' ...' : ''}`);
  }
  return lines.join('\n');
}

export function formatDistributionComparison(before: Partition, after: Partition): string {
  const oldMax = maxEstimatedWall(before);
  const newMax = maxEstimatedWall(after);
  return [
    `distribution on the same ${after.assignments.reduce((sum, shard) => sum + shard.testIds.length, 0)} tests: max estimated wall ${Math.round(oldMax / 1000)}s -> ${Math.round(newMax / 1000)}s`,
    `before: ${before.assignments.map(shard => `${shard.shard}:${Math.round(shard.estimatedWallMs / 1000)}s`).join(' ')}`,
    `after:  ${after.assignments.map(shard => `${shard.shard}:${Math.round(shard.estimatedWallMs / 1000)}s`).join(' ')}`,
  ].join('\n');
}

function maxEstimatedWall(partition: Partition): number {
  return partition.assignments.reduce((max, shard) => Math.max(max, shard.estimatedWallMs), 0);
}

function median(values: number[]): number {
  if (values.length === 0) throw new Error('median needs at least one value');
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? 0;
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function sortRecord(values: Record<string, number>): Record<string, number> {
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(values).sort()) sorted[key] = values[key] ?? 0;
  return sorted;
}

function parseArgs(argv: string[]): { command: 'update'; reports: string[]; out: string; list?: string; fallbackMs?: number; check: boolean } {
  const [command, ...rest] = argv;
  if (command !== 'update') {
    throw new Error('usage: browser-timings.ts update --reports <report...> [--out <path>] [--list <path>] [--fallback-ms N] [--check]');
  }
  const reports: string[] = [];
  let out = defaultTimingsPath;
  let list: string | undefined;
  let fallbackMs: number | undefined;
  let check = false;
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === '--check') {
      check = true;
      continue;
    }
    if (flag === '--reports' || flag === '--out' || flag === '--list' || flag === '--fallback-ms') {
      const values: string[] = [];
      let cursor = index + 1;
      while (cursor < rest.length && !(rest[cursor] ?? '').startsWith('--')) {
        values.push(rest[cursor] as string);
        cursor += 1;
      }
      index = cursor - 1;
      if (flag === '--reports') reports.push(...values);
      else if (values.length !== 1) throw new Error(`${flag} needs exactly one value`);
      else if (flag === '--out') out = values[0] as string;
      else if (flag === '--list') list = values[0];
      else fallbackMs = Number(values[0]);
      continue;
    }
    throw new Error(`unknown argument ${flag ?? ''}`);
  }
  if (reports.length === 0) throw new Error('pass at least one report with --reports');
  if (fallbackMs !== undefined && (!Number.isFinite(fallbackMs) || fallbackMs <= 0)) throw new Error('--fallback-ms must be positive');
  return { command, reports, out, list, fallbackMs, check };
}

function readList(listPath: string | undefined): ListedTest[] {
  if (!listPath) return loadPlaywrightList(sceneLabRoot);
  return parsePlaywrightList(readFileSync(listPath, 'utf8'));
}

function cloneManifest(manifest: TimingManifest): TimingManifest {
  return { version: 1, fallbackMs: manifest.fallbackMs, tests: { ...manifest.tests } };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const previous = existsSync(args.out)
    ? readTimingManifestText(readFileSync(args.out, 'utf8'))
    : { version: 1 as const, fallbackMs: 2450, tests: {} };
  const listed = readList(args.list);
  const reports = args.reports.map(file => readBrowserTestResultsText(readFileSync(file, 'utf8')));
  const update = buildTimingUpdate({
    reports,
    listedIds: listed.map(test => test.id),
    fallbackMs: args.fallbackMs ?? previous.fallbackMs,
  });
  console.log(formatTimingUpdate(update));
  const options = { tests: listed, shards: CI_SHARDS, workers: CI_WORKERS, requiredProjects: REQUIRED_PROJECTS };
  const before = partitionBrowserShards({ ...options, manifest: cloneManifest(previous) });
  const after = partitionBrowserShards({ ...options, manifest: update.manifest });
  console.log(formatDistributionComparison(before, after));
  const text = `${JSON.stringify(update.manifest, null, 2)}\n`;
  if (args.check) {
    const current = readFileSync(args.out, 'utf8');
    if (current !== text) throw new Error(`${path.relative(sceneLabRoot, args.out)} is stale; rerun without --check to update it`);
    console.log(`${path.relative(sceneLabRoot, args.out)} is up to date`);
    return;
  }
  writeFileSync(args.out, text);
  console.log(`updated ${path.relative(sceneLabRoot, args.out)}`);
}

const entry = process.argv[1];
if (entry && path.resolve(entry) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
