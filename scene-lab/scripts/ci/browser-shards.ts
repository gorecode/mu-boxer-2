// The six CI shards plan their project/file groups against two timing-map
// slots, while each public 4-vCPU runner executes Playwright with three
// browser workers so the suite stays inside the 35-minute job limit even on
// slower runners. A spec missing from the timing map still runs with
// fallbackMs; the map cannot drop a listed test.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appendStepSummary,
  collectBrowserTestResults,
  readBrowserTestResults,
  readBrowserTestResultsText,
  summarize,
  testId,
  writeBrowserTestResults,
  type BrowserTestResults,
} from './browser-report.ts';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
export const sceneLabRoot = path.resolve(scriptDir, '../..');
export const defaultTimingsPath = path.join(scriptDir, 'browser-timings.json');
export const REQUIRED_PROJECTS = ['desktop', 'mobile'];
export const CI_SHARDS = 6;
/** Planner slots required by the workflow contract; also used for conservative wall estimates. */
export const CI_WORKERS = 2;
/** Actual Playwright workers used by each shard on the public 4-vCPU runner. */
export const CI_EXECUTION_WORKERS = 3;

export type ListedTest = {
  id: string;
  project: string;
  file: string;
  title: string;
};

export type TimingManifest = {
  version: 1;
  fallbackMs: number;
  tests: Record<string, number>;
};

export type ShardAssignment = {
  shard: number;
  testIds: string[];
  filesByProject: Record<string, string[]>;
  estimatedTestMs: number;
  estimatedWallMs: number;
};

/** One sequential workflow step of a shard. The union of all chunks is the shard. */
export type ShardChunk = {
  shard: number;
  chunk: number;
  chunks: number;
  testIds: string[];
  filesByProject: Record<string, string[]>;
  estimatedTestMs: number;
  estimatedWallMs: number;
};

export type Partition = {
  shards: number;
  workers: number;
  assignments: ShardAssignment[];
  fallbackTestIds: string[];
  staleTimingIds: string[];
};

export type ProjectLike = {
  name?: string;
  testMatch?: string | RegExp | Array<string | RegExp>;
};

export { testId };

export function readTimingManifestText(text: string): TimingManifest {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'parse error';
    throw new Error(`timing manifest is not valid JSON: ${message}`);
  }
  return readTimingManifest(value);
}

export function readTimingManifest(value: unknown): TimingManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('timing manifest must be an object');
  }
  const record = value as Record<string, unknown>;
  if (record.version !== 1) throw new Error('timing manifest version must be 1');
  if (typeof record.fallbackMs !== 'number' || !Number.isFinite(record.fallbackMs) || record.fallbackMs <= 0) {
    throw new Error('timing manifest fallbackMs must be a positive number');
  }
  if (!record.tests || typeof record.tests !== 'object' || Array.isArray(record.tests)) {
    throw new Error('timing manifest tests must be an object');
  }
  const tests: Record<string, number> = {};
  for (const [id, duration] of Object.entries(record.tests as Record<string, unknown>)) {
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0) {
      throw new Error(`timing manifest duration for "${id}" must be a non-negative number`);
    }
    tests[id] = duration;
  }
  return { version: 1, fallbackMs: record.fallbackMs, tests };
}

export function parsePlaywrightList(text: string): ListedTest[] {
  const tests: ListedTest[] = [];
  let total: number | undefined;
  let fileTotal: number | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (line === '' || line === 'Listing tests:') continue;
    const totalMatch = /^Total:\s+(\d+)\s+tests?\s+in\s+(\d+)\s+files?\s*$/.exec(line);
    if (totalMatch) {
      total = Number(totalMatch[1]);
      fileTotal = Number(totalMatch[2]);
      continue;
    }
    const match = /^\s*\[([^\]]+)\] \u203A (\S+):\d+:\d+ \u203A (.+?)\s*$/.exec(line);
    if (!match) throw new Error(`unparsed playwright list line: ${line}`);
    const project = match[1] ?? '';
    const file = match[2] ?? '';
    const title = match[3] ?? '';
    if (!project || !file || !title) throw new Error(`incomplete playwright list line: ${line}`);
    tests.push({ id: testId(project, file, title), project, file, title });
  }
  if (total === undefined || fileTotal === undefined) throw new Error('playwright list is missing its Total line');
  if (tests.length !== total) throw new Error(`playwright list parsed ${tests.length} tests but Total says ${total}`);
  const files = new Set(tests.map(test => test.file));
  if (files.size !== fileTotal) throw new Error(`playwright list parsed ${files.size} files but Total says ${fileTotal}`);
  return tests;
}

export function partitionBrowserShards(input: {
  tests: ListedTest[];
  manifest: TimingManifest;
  shards: number;
  workers: number;
  requiredProjects: string[];
}): Partition {
  const { tests, manifest, shards, workers, requiredProjects } = input;
  if (!Number.isInteger(shards) || shards < 1) throw new Error('shards must be a positive integer');
  if (!Number.isInteger(workers) || workers < 1) throw new Error('workers must be a positive integer');
  if (tests.length === 0) throw new Error('browser test list is empty');
  const seen = new Set<string>();
  for (const test of tests) {
    if (!test.project || !test.file || !test.title) throw new Error('listed test is missing project, file or title');
    if (test.id !== testId(test.project, test.file, test.title)) {
      throw new Error(`test id does not match its project, file and title: ${test.id}`);
    }
    if (seen.has(test.id)) throw new Error(`duplicate test id "${test.id}"`);
    seen.add(test.id);
  }
  const present = new Set(tests.map(test => test.project));
  for (const project of requiredProjects) {
    if (!present.has(project)) throw new Error(`required project "${project}" has no tests`);
  }

  const fallbackTestIds: string[] = [];
  const groups = new Map<string, { project: string; file: string; tests: ListedTest[]; ms: number }>();
  for (const test of tests) {
    const known = Object.hasOwn(manifest.tests, test.id);
    const ms = known ? manifest.tests[test.id] ?? 0 : manifest.fallbackMs;
    if (!known) fallbackTestIds.push(test.id);
    const key = `${test.project}\0${test.file}`;
    const group = groups.get(key) ?? { project: test.project, file: test.file, tests: [], ms: 0 };
    group.tests.push(test);
    group.ms += ms;
    groups.set(key, group);
  }
  const ordered = [...groups.values()].sort((a, b) => b.ms - a.ms || a.project.localeCompare(b.project) || a.file.localeCompare(b.file));
  if (ordered.length < shards) throw new Error(`not enough project files (${ordered.length}) to fill ${shards} shards`);

  const states = Array.from({ length: shards }, () => ({ loads: Array<number>(workers).fill(0), groups: [] as typeof ordered }));
  for (const group of ordered) {
    let best = 0;
    let bestLoads = place(states[0]?.loads ?? [], group.ms);
    let bestSpan = span(bestLoads);
    for (let index = 1; index < shards; index += 1) {
      const loads = place(states[index]?.loads ?? [], group.ms);
      const nextSpan = span(loads);
      const currentSpan = span(states[index]?.loads ?? []);
      if (nextSpan < bestSpan || (nextSpan === bestSpan && currentSpan < span(states[best]?.loads ?? []))) {
        best = index;
        bestLoads = loads;
        bestSpan = nextSpan;
      }
    }
    const chosen = states[best];
    if (!chosen) throw new Error(`shard ${best + 1} is missing`);
    chosen.loads = bestLoads;
    chosen.groups.push(group);
  }

  const listedIds = new Set(tests.map(test => test.id));
  const staleTimingIds = Object.keys(manifest.tests).filter(id => !listedIds.has(id)).sort();
  const assignments: ShardAssignment[] = states.map((state, index) => {
    const filesByProject: Record<string, string[]> = {};
    for (const group of state.groups) {
      const files = filesByProject[group.project] ?? [];
      files.push(group.file);
      filesByProject[group.project] = files;
    }
    for (const name of Object.keys(filesByProject)) filesByProject[name]?.sort();
    const testIds = state.groups.flatMap(group => group.tests.map(test => test.id)).sort();
    if (testIds.length === 0) throw new Error(`shard ${index + 1} has no tests`);
    return {
      shard: index + 1,
      testIds,
      filesByProject,
      estimatedTestMs: state.groups.reduce((sum, group) => sum + group.ms, 0),
      estimatedWallMs: span(state.loads),
    };
  });

  const assigned = assignments.flatMap(assignment => assignment.testIds);
  if (assigned.length !== tests.length || new Set(assigned).size !== tests.length) {
    throw new Error('shard union does not match the browser test list');
  }
  return {
    shards,
    workers,
    assignments,
    fallbackTestIds: fallbackTestIds.sort(),
    staleTimingIds,
  };
}

export function selectShard(partition: Partition, shard: number): ShardAssignment {
  if (!Number.isInteger(shard) || shard < 1 || shard > partition.shards) {
    throw new Error(`shard ${shard} is outside 1..${partition.shards}`);
  }
  const assignment = partition.assignments[shard - 1];
  if (!assignment || assignment.testIds.length === 0) throw new Error(`shard ${shard} has no tests`);
  return assignment;
}

/** Groups one shard's listed tests by project and file, heaviest first, with timing-map weights. */
export function shardGroups(input: {
  tests: ListedTest[];
  assignment: ShardAssignment;
  manifest: TimingManifest;
}): Array<{ project: string; file: string; testIds: string[]; ms: number }> {
  const { tests, assignment, manifest } = input;
  const shardIds = new Set(assignment.testIds);
  const groups = new Map<string, { project: string; file: string; testIds: string[]; ms: number }>();
  for (const test of tests) {
    if (!shardIds.has(test.id)) continue;
    const ms = Object.hasOwn(manifest.tests, test.id) ? manifest.tests[test.id] ?? 0 : manifest.fallbackMs;
    const key = `${test.project}\0${test.file}`;
    const group = groups.get(key) ?? { project: test.project, file: test.file, testIds: [], ms: 0 };
    group.testIds.push(test.id);
    group.ms += ms;
    groups.set(key, group);
  }
  if (groups.size === 0) throw new Error('the shard has no listed tests');
  return [...groups.values()]
    .map(group => ({ ...group, testIds: group.testIds.sort() }))
    .sort((a, b) => b.ms - a.ms || a.project.localeCompare(b.project) || a.file.localeCompare(b.file));
}

/** Splits a shard into balanced sequential chunks with the same packing rule the shards use. */
export function splitShardChunks(input: {
  tests: ListedTest[];
  assignment: ShardAssignment;
  manifest: TimingManifest;
  chunks: number;
  workers: number;
}): ShardChunk[] {
  const { tests, assignment, manifest, chunks, workers } = input;
  if (!Number.isInteger(chunks) || chunks < 1) throw new Error('chunks must be a positive integer');
  const groups = shardGroups({ tests, assignment, manifest });
  if (groups.length < chunks) throw new Error(`not enough project files (${groups.length}) to fill ${chunks} chunks`);
  const states = Array.from({ length: chunks }, () => ({ loads: Array<number>(workers).fill(0), groups: [] as typeof groups }));
  const loadsOf = (items: typeof groups): number[] =>
    items.slice().sort((a, b) => b.ms - a.ms).reduce((loads, group) => place(loads, group.ms), Array<number>(workers).fill(0));
  for (const group of groups) {
    let best = 0;
    let bestLoads = place(states[0]?.loads ?? [], group.ms);
    let bestSpan = span(bestLoads);
    for (let index = 1; index < chunks; index += 1) {
      const loads = place(states[index]?.loads ?? [], group.ms);
      const nextSpan = span(loads);
      const currentSpan = span(states[index]?.loads ?? []);
      if (nextSpan < bestSpan || (nextSpan === bestSpan && currentSpan < span(states[best]?.loads ?? []))) {
        best = index;
        bestLoads = loads;
        bestSpan = nextSpan;
      }
    }
    const chosen = states[best];
    if (!chosen) throw new Error(`chunk ${best + 1} is missing`);
    chosen.loads = bestLoads;
    chosen.groups.push(group);
  }
  // The greedy pass gives the largest file its own chunk and leaves the other
  // worker idle. Move whole file groups between chunks while that lowers the
  // sum of sequential chunk spans, keeping every chunk non-empty and the result
  // deterministic.
  let cost = states.reduce((sum, state) => sum + span(state.loads), 0);
  for (let pass = 0; pass < groups.length; pass += 1) {
    let improved = false;
    for (let from = 0; from < chunks && !improved; from += 1) {
      const source = states[from];
      if (!source || source.groups.length <= 1) continue;
      for (let gi = 0; gi < source.groups.length && !improved; gi += 1) {
        const moved = source.groups[gi]!;
        const remaining = source.groups.filter((_, index) => index !== gi);
        const remainingLoads = loadsOf(remaining);
        const baseCost = cost - span(source.loads) + span(remainingLoads);
        let bestTarget = -1, bestCost = cost;
        for (let to = 0; to < chunks; to += 1) {
          if (to === from) continue;
          const target = states[to]!;
          const targetLoads = place(target.loads, moved.ms);
          const nextCost = baseCost - span(target.loads) + span(targetLoads);
          if (nextCost < bestCost - 1e-6) {
            bestTarget = to;
            bestCost = nextCost;
          }
        }
        if (bestTarget < 0) continue;
        source.groups = remaining;
        source.loads = remainingLoads;
        const target = states[bestTarget]!;
        target.groups.push(moved);
        target.groups.sort((a, b) => b.ms - a.ms || a.project.localeCompare(b.project) || a.file.localeCompare(b.file));
        target.loads = loadsOf(target.groups);
        cost = states.reduce((sum, state) => sum + span(state.loads), 0);
        improved = true;
      }
    }
    if (!improved) break;
  }
  return states.map((state, index) => {
    const filesByProject: Record<string, string[]> = {};
    for (const group of state.groups) {
      const files = filesByProject[group.project] ?? [];
      files.push(group.file);
      filesByProject[group.project] = files;
    }
    for (const name of Object.keys(filesByProject)) filesByProject[name]?.sort();
    const testIds = state.groups.flatMap(group => group.testIds).sort();
    if (testIds.length === 0) throw new Error(`chunk ${index + 1} has no tests`);
    return {
      shard: assignment.shard,
      chunk: index + 1,
      chunks,
      testIds,
      filesByProject,
      estimatedTestMs: state.groups.reduce((sum, group) => sum + group.ms, 0),
      estimatedWallMs: span(state.loads),
    };
  });
}

export function formatPartitionSummary(partition: Partition): string {
  const testCount = partition.assignments.reduce((sum, assignment) => sum + assignment.testIds.length, 0);
  const lines = [
    `shards ${partition.shards}, workers ${partition.workers}, tests ${testCount}`,
    `fallback ${partition.fallbackTestIds.length}, stale timings ${partition.staleTimingIds.length}`,
  ];
  for (const assignment of partition.assignments) {
    const projects = Object.entries(assignment.filesByProject).map(([name, files]) => `${name}:${files.length}`).join(' ');
    lines.push(`shard ${assignment.shard}: ${assignment.testIds.length} tests, ${projects}, estimated ${Math.round(assignment.estimatedTestMs / 1000)}s test / ${Math.round(assignment.estimatedWallMs / 1000)}s wall`);
  }
  return lines.join('\n');
}

export function parseShardSelection(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('shard selection must be an object');
  const selection: Record<string, string[]> = {};
  for (const [project, files] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(files) || files.some(file => typeof file !== 'string' || file === '')) {
      throw new Error(`shard selection for "${project}" must be a list of files`);
    }
    selection[project] = files;
  }
  return selection;
}

export function applyShardSelection<T extends { projects?: ProjectLike[] }>(
  config: T,
  selection: Record<string, string[]>,
): Omit<T, 'projects'> & { projects: Array<NonNullable<T['projects']>[number] & { testMatch: string[] }> } {
  const projects = config.projects;
  if (!projects?.length) throw new Error('playwright config has no projects');
  const names = new Set(projects.flatMap(project => project.name ? [project.name] : []));
  for (const name of Object.keys(selection)) {
    if (!names.has(name)) throw new Error(`shard selection names unknown project "${name}"`);
  }
  return {
    ...config,
    projects: projects.map(project => ({
      ...project,
      testMatch: project.name ? selection[project.name] ?? [] : [],
    })),
  };
}

export function loadPlaywrightList(root = sceneLabRoot): ListedTest[] {
  return playwrightList(root, [], process.env);
}

function span(loads: number[]): number {
  return loads.reduce((max, load) => Math.max(max, load), 0);
}

function place(loads: number[], weight: number): number[] {
  let index = 0;
  for (let cursor = 1; cursor < loads.length; cursor += 1) {
    const load = loads[cursor] ?? 0;
    const best = loads[index] ?? 0;
    if (load < best) index = cursor;
  }
  const next = loads.slice();
  next[index] = (next[index] ?? 0) + weight;
  return next;
}

function playwrightList(root: string, extraArgs: string[], env: NodeJS.ProcessEnv): ListedTest[] {
  const result = runPlaywright(root, ['test', '--list', ...extraArgs], env, true);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout).slice(-2000);
    throw new Error(`playwright --list failed (${result.status}): ${detail}`);
  }
  return parsePlaywrightList(result.stdout);
}

function runPlaywright(root: string, args: string[], env: NodeJS.ProcessEnv, capture: boolean): { status: number; stdout: string; stderr: string } {
  const bin = path.join(root, 'node_modules', '.bin', 'playwright');
  const result = spawnSync(bin, args, {
    cwd: root,
    env,
    encoding: 'utf8',
    stdio: capture ? 'pipe' : 'inherit',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function sameTests(expected: string[], actual: ListedTest[]): string | undefined {
  const want = new Set(expected);
  const got = new Set(actual.map(test => test.id));
  const missing = [...want].filter(id => !got.has(id));
  const extra = [...got].filter(id => !want.has(id));
  if (missing.length === 0 && extra.length === 0 && want.size === got.size) return undefined;
  return `missing ${missing.length} (${missing.slice(0, 3).join(' | ')}), extra ${extra.length} (${extra.slice(0, 3).join(' | ')})`;
}

function writeReport(root: string, report: Record<string, unknown>): void {
  const dir = path.join(root, 'test-results');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'browser-shard-report.json'), `${JSON.stringify(report, null, 2)}\n`);
}

function writeChunkEvidence(root: string, results: BrowserTestResults, chunk: ShardChunk, status: number, resultsError: string | undefined): void {
  // Playwright cleans its own output directory when the next chunk starts, so
  // the chunk evidence lives outside test-results and survives every chunk.
  const dir = chunkEvidenceDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, chunkResultsFile(chunk)), `${JSON.stringify(results, null, 2)}\n`);
  if (resultsError) {
    appendFileSync(path.join(dir, `browser-shard-${chunk.shard}-chunk-${chunk.chunk}-error.txt`), `${resultsError}\n`);
  }
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    const lines = [
      `### Browser shard ${chunk.shard}/${chunk.chunks} — chunk ${chunk.chunk}/${chunk.chunks}`,
      `- result: ${status === 0 ? 'passed' : `failed (exit ${status})`}${resultsError ? ` — ${resultsError}` : ''}`,
      `- planned: ${chunk.testIds.length} tests, estimated ${Math.round(chunk.estimatedTestMs / 1000)}s test / ${Math.round(chunk.estimatedWallMs / 1000)}s wall`,
      `- files: ${Object.entries(chunk.filesByProject).map(([project, files]) => `${project}: ${files.join(', ')}`).join(' | ')}`,
      '',
    ];
    appendFileSync(summary, lines.join('\n'));
  }
}

function chunkResultsFile(chunk: ShardChunk): string {
  return `browser-shard-${chunk.shard}-chunk-${chunk.chunk}-results.json`;
}

function chunkEvidenceDir(root: string): string {
  return path.join(root, 'artifacts', 'browser-chunks');
}

export function mergeChunkResults(input: {
  partition: Partition;
  assignment: ShardAssignment;
  chunks: ShardChunk[];
  files: Array<BrowserTestResults>;
}): BrowserTestResults {
  const { partition, assignment, chunks, files } = input;
  if (files.length !== chunks.length) throw new Error(`expected ${chunks.length} chunk result files, found ${files.length}`);
  const status = files.reduce((max, file) => Math.max(max, file.summary.status), 0);
  const tests = files.flatMap(file => file.tests).sort((a, b) => a.id.localeCompare(b.id));
  const ids = new Set(tests.map(test => test.id));
  if (ids.size !== tests.length) throw new Error('chunk results contain duplicate test ids');
  const expectedSet = new Set(assignment.testIds);
  const missingTestIds = assignment.testIds.filter(id => !ids.has(id)).sort();
  const extraTestIds = [...ids].filter(id => !expectedSet.has(id)).sort();
  const generatedAt = files.reduce((latest, file) => (file.generatedAt > latest ? file.generatedAt : latest), files[0]?.generatedAt ?? '');
  const merged: BrowserTestResults = {
    version: 2,
    kind: 'browser-test-results',
    generatedAt,
    run: { ...files[0]?.run, shard: assignment.shard, shards: partition.shards, workers: files[0]?.run.workers ?? partition.workers },
    plan: {
      expectedTests: assignment.testIds.length,
      expectedTestIds: [...assignment.testIds].sort(),
      fallbackTests: assignment.testIds.filter(id => partition.fallbackTestIds.includes(id)).length,
      staleTimings: partition.staleTimingIds.length,
      staleTimingIds: [...partition.staleTimingIds].sort(),
    },
    summary: summarize(tests, { durationMs: files.reduce((sum, file) => sum + file.summary.wallMs, 0) }, status, missingTestIds.length, extraTestIds.length),
    tests,
    missingTestIds,
    extraTestIds,
  };
  return readBrowserTestResults(JSON.parse(JSON.stringify(merged)));
}

function runReport(args: { shard: number | 'all'; shards: number; workers: number; chunks: number }, partition: Partition, manifest: TimingManifest, listed: ListedTest[]): void {
  if (typeof args.shard !== 'number') throw new Error('report executes one shard');
  const { shard } = args;
  const assignment = selectShard(partition, shard);
  const chunks = splitShardChunks({ tests: listed, assignment, manifest, chunks: args.chunks, workers: args.workers });
  const files = chunks.map((chunk) => {
    const file = path.join(chunkEvidenceDir(sceneLabRoot), chunkResultsFile(chunk));
    if (!existsSync(file)) throw new Error(`chunk ${chunk.chunk} evidence is missing: ${path.relative(sceneLabRoot, file)} was not written`);
    const results = readBrowserTestResultsText(readFileSync(file, 'utf8'));
    if (results.run.shard !== args.shard || results.run.shards !== args.shards || results.run.workers !== CI_EXECUTION_WORKERS) {
      throw new Error(`chunk ${chunk.chunk} evidence ran with shard ${results.run.shard}/${results.run.shards} on ${results.run.workers} workers`);
    }
    const mismatch = sameTests(chunk.testIds, results.tests.map(test => ({ id: test.id, project: test.project, file: test.file, title: test.title })));
    if (mismatch) throw new Error(`chunk ${chunk.chunk} evidence does not match its plan: ${mismatch}`);
    return results;
  });
  const merged = mergeChunkResults({ partition, assignment, chunks, files });
  const fallbackTests = assignment.testIds.filter(id => partition.fallbackTestIds.includes(id)).length;
  writeReport(sceneLabRoot, {
    version: 2,
    generatedAt: merged.generatedAt,
    sha: merged.run.sha,
    runId: merged.run.runId,
    runAttempt: merged.run.runAttempt,
    job: merged.run.job,
    shard: assignment.shard,
    shards: partition.shards,
    workers: merged.run.workers,
    tests: assignment.testIds.length,
    planTests: listed.length,
    estimatedTestMs: assignment.estimatedTestMs,
    estimatedWallMs: assignment.estimatedWallMs,
    filesByProject: assignment.filesByProject,
    fallbackTests,
    staleTimings: partition.staleTimingIds.length,
    status: merged.summary.status,
    resultsError: null,
    summary: merged.summary,
    actual: {
      durationMs: merged.summary.wallMs,
      expected: merged.summary.passed,
      unexpected: merged.summary.failed,
      flaky: merged.summary.flaky,
      skipped: merged.summary.skipped,
      retries: merged.summary.retries,
      testMs: merged.summary.testMs,
    },
    chunks: args.chunks,
  });
  writeBrowserTestResults(sceneLabRoot, merged);
  appendStepSummary(merged);
  if (merged.summary.status !== 0 || merged.missingTestIds.length > 0 || merged.extraTestIds.length > 0) {
    process.exit(1);
  }
}

function main(): void {
  const args = parseCli(process.argv.slice(2));
  const manifest = readTimingManifestText(readFileSync(defaultTimingsPath, 'utf8'));
  const listed = loadPlaywrightList(sceneLabRoot);
  const partition = partitionBrowserShards({
    tests: listed,
    manifest,
    shards: args.shards,
    workers: args.workers,
    requiredProjects: REQUIRED_PROJECTS,
  });
  console.log(formatPartitionSummary(partition));
  if (args.command === 'report') {
    if (typeof args.shard !== 'number' || args.chunks === undefined) throw new Error('report needs --shard N and --chunks N');
    runReport({ shard: args.shard, shards: args.shards, workers: args.workers, chunks: args.chunks }, partition, manifest, listed);
    return;
  }
  const shardNumbers = args.shard === 'all' ? partition.assignments.map(assignment => assignment.shard) : [args.shard];
  if (args.command === 'run' && shardNumbers.length !== 1) throw new Error('run executes one shard');
  for (const shard of shardNumbers) {
    const assignment = selectShard(partition, shard);
    const chunks = args.chunks === undefined
      ? undefined
      : splitShardChunks({ tests: listed, assignment, manifest, chunks: args.chunks, workers: args.workers });
    const chunk = chunks?.find(candidate => candidate.chunk === args.chunk);
    if (args.chunks !== undefined && !chunk) throw new Error(`chunk ${args.chunk} is outside 1..${args.chunks}`);
    const target = chunk ?? assignment;
    const scratch = mkdtempSync(path.join(tmpdir(), 'browser-shard-'));
    const selectionPath = path.join(scratch, 'selection.json');
    writeFileSync(selectionPath, JSON.stringify(target.filesByProject));
    const env = { ...process.env, BROWSER_SHARD_SELECTION: selectionPath };
    const fallbackTests = target.testIds.filter(id => partition.fallbackTestIds.includes(id)).length;
    let results: BrowserTestResults | undefined;
    let resultsError: string | undefined;
    let status = 0;
    try {
      const filtered = playwrightList(sceneLabRoot, ['--config=browser-shard.config.ts'], env);
      const mismatch = sameTests(target.testIds, filtered);
      if (mismatch) {
        status = 1;
        throw new Error(`${chunk ? `shard ${shard} chunk ${chunk.chunk}` : `shard ${shard}`} file filter does not match the plan: ${mismatch}`);
      }
      if (args.command === 'plan') continue;
      const resultsPath = path.join(sceneLabRoot, 'test-results', chunk ? `browser-shard-results-chunk-${chunk.chunk}.json` : 'browser-shard-results.json');
      const run = runPlaywright(sceneLabRoot, ['test', '--config=browser-shard.config.ts', `--workers=${CI_EXECUTION_WORKERS}`, '--reporter=list', '--reporter=json'], {
        ...env,
        PLAYWRIGHT_JSON_OUTPUT_FILE: resultsPath,
      }, false);
      status = run.status;
      try {
        results = collectBrowserTestResults(JSON.parse(readFileSync(resultsPath, 'utf8')), {
          shard,
          shards: partition.shards,
          workers: CI_EXECUTION_WORKERS,
          expectedTestIds: target.testIds,
          fallbackTests,
          staleTimingIds: partition.staleTimingIds,
          status,
          sha: process.env.GITHUB_SHA,
          runId: process.env.GITHUB_RUN_ID,
          runAttempt: process.env.GITHUB_RUN_ATTEMPT,
          job: process.env.GITHUB_JOB,
        });
      } catch (error) {
        resultsError = error instanceof Error ? error.message : String(error);
        status = status === 0 ? 1 : status;
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
      if (args.command === 'run') {
        if (results && chunk) {
          writeChunkEvidence(sceneLabRoot, results, chunk, status, resultsError);
        } else if (chunk) {
          writeChunkEvidence(sceneLabRoot, {
            version: 2,
            kind: 'browser-test-results',
            generatedAt: new Date().toISOString(),
            run: {
              sha: process.env.GITHUB_SHA ?? null,
              runId: process.env.GITHUB_RUN_ID ?? null,
              runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
              job: process.env.GITHUB_JOB ?? null,
              shard,
              shards: partition.shards,
              workers: CI_EXECUTION_WORKERS,
            },
            plan: {
              expectedTests: target.testIds.length,
              expectedTestIds: [...target.testIds].sort(),
              fallbackTests,
              staleTimings: partition.staleTimingIds.length,
              staleTimingIds: [...partition.staleTimingIds].sort(),
            },
            summary: summarize([], { durationMs: 0 }, status, target.testIds.length, 0),
            tests: [],
            missingTestIds: [...target.testIds].sort(),
            extraTestIds: [],
          }, chunk, status, resultsError);
        } else {
          writeReport(sceneLabRoot, {
            version: 2,
            generatedAt: new Date().toISOString(),
            sha: process.env.GITHUB_SHA ?? null,
            runId: process.env.GITHUB_RUN_ID ?? null,
            runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
            job: process.env.GITHUB_JOB ?? null,
            shard,
            shards: partition.shards,
            workers: CI_EXECUTION_WORKERS,
            tests: assignment.testIds.length,
            planTests: listed.length,
            estimatedTestMs: assignment.estimatedTestMs,
            estimatedWallMs: assignment.estimatedWallMs,
            filesByProject: assignment.filesByProject,
            fallbackTests,
            staleTimings: partition.staleTimingIds.length,
            status,
            resultsError: resultsError ?? null,
            summary: results?.summary ?? null,
            actual: results ? {
              durationMs: results.summary.wallMs,
              expected: results.summary.passed,
              unexpected: results.summary.failed,
              flaky: results.summary.flaky,
              skipped: results.summary.skipped,
              retries: results.summary.retries,
              testMs: results.summary.testMs,
            } : null,
          });
        }
        if (results && !chunk) {
          writeBrowserTestResults(sceneLabRoot, results);
          appendStepSummary(results);
        } else if (results && chunk) {
          appendStepSummary(results);
        } else {
          appendMissingResultsSummary(shard, partition.shards, status, resultsError);
        }
      }
    }
    if (args.command === 'run' && status !== 0) process.exit(status);
  }
}

function appendMissingResultsSummary(shard: number, shards: number, status: number, error: string | undefined): void {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  appendFileSync(file, `### Browser shard ${shard}/${shards}\n- result: failed (exit ${status})\n- per-test results unavailable: ${error ?? 'playwright json report was not written'}\n\n`);
}

function parseCli(argv: string[]): {
  command: 'plan' | 'run' | 'report';
  shard: number | 'all';
  shards: number;
  workers: number;
  chunks?: number;
  chunk?: number;
} {
  const [command, ...rest] = argv;
  if (command !== 'plan' && command !== 'run' && command !== 'report') {
    throw new Error(`usage: browser-shards.ts <plan|run|report> (--shard N | --all) --shards ${CI_SHARDS} --workers ${CI_WORKERS} [--chunks N --chunk K]`);
  }
  let shard: number | 'all' | undefined;
  let shards: number | undefined;
  let workers: number | undefined;
  let chunks: number | undefined;
  let chunk: number | undefined;
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === '--all') {
      shard = 'all';
      continue;
    }
    const value = rest[index + 1];
    index += 1;
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--shard') shard = Number(value);
    else if (flag === '--shards') shards = Number(value);
    else if (flag === '--workers') workers = Number(value);
    else if (flag === '--chunks') chunks = Number(value);
    else if (flag === '--chunk') chunk = Number(value);
    else throw new Error(`unknown argument ${flag}`);
  }
  if (shards !== CI_SHARDS) throw new Error(`CI keeps ${CI_SHARDS} shards`);
  if (workers !== CI_WORKERS) throw new Error(`CI keeps ${CI_WORKERS} workers`);
  if (shard === undefined) throw new Error('pass --shard N or --all');
  if (chunks !== undefined && (!Number.isInteger(chunks) || chunks < 1)) throw new Error('chunks must be a positive integer');
  if (chunk !== undefined && chunks === undefined) throw new Error('--chunk needs --chunks');
  if (chunk !== undefined && chunks !== undefined && (!Number.isInteger(chunk) || chunk < 1 || chunk > chunks)) {
    throw new Error(`chunk ${chunk} is outside 1..${chunks}`);
  }
  if (command === 'report') {
    if (chunks === undefined) throw new Error('report needs --chunks N');
    if (shard === 'all') throw new Error('report executes one shard');
    if (!Number.isInteger(shard) || shard < 1 || shard > shards) throw new Error(`shard ${shard} is outside 1..${shards}`);
    return { command, shard, shards, workers, chunks };
  }
  if (command === 'run' && shard === 'all' && chunks !== undefined) throw new Error('chunked runs execute one shard');
  if (command === 'run' && shard === 'all') throw new Error('run executes one shard');
  if (shard !== 'all' && (!Number.isInteger(shard) || shard < 1 || shard > shards)) {
    throw new Error(`shard ${shard} is outside 1..${shards}`);
  }
  return { command, shard, shards, workers, chunks, chunk };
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
