import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  applyShardSelection,
  chunkOutputArgs,
  CI_SHARDS,
  CI_WORKERS,
  defaultTimingsPath,
  formatPartitionSummary,
  loadPlaywrightList,
  mergeChunkResults,
  parsePlaywrightList,
  parseShardSelection,
  partitionBrowserShards,
  readTimingManifest,
  readTimingManifestText,
  sceneLabRoot,
  selectShard,
  splitShardChunks,
  testId,
  type ListedTest,
  type TimingManifest,
} from '../scripts/ci/browser-shards.ts';
import { collectBrowserTestResults, type BrowserTestResults } from '../scripts/ci/browser-report.ts';

const desktopFight = testId('desktop', 'fight.spec.ts', 'standalone fight loads real art');
const mobileFight = testId('mobile', 'fight.spec.ts', 'standalone fight loads real art');
const desktopQueue = testId('desktop', 'queue.spec.ts', 'input queue keeps order');
const mobileQueue = testId('mobile', 'queue.spec.ts', 'input queue keeps order');

const sampleList = `Listing tests:
  [desktop] › fight.spec.ts:15:3 › standalone fight loads real art
  [mobile] › fight.spec.ts:15:3 › standalone fight loads real art
  [desktop] › queue.spec.ts:3:1 › input queue keeps order
  [mobile] › queue.spec.ts:3:1 › input queue keeps order
Total: 4 tests in 2 files
`;

function listed(project: string, file: string, title: string): ListedTest {
  return { id: testId(project, file, title), project, file, title };
}

function manifest(tests: Record<string, number>, fallbackMs = 1000): TimingManifest {
  return { version: 1, fallbackMs, tests };
}

test('a real non-empty list keeps both projects and every test in one shard', () => {
  const tests = parsePlaywrightList(sampleList);
  assert.equal(tests.length, 4);
  assert.deepEqual([...new Set(tests.map(item => item.project))].sort(), ['desktop', 'mobile']);
  const partition = partitionBrowserShards({
    tests,
    manifest: manifest({ [desktopFight]: 50_000, [mobileFight]: 40_000, [desktopQueue]: 5_000, [mobileQueue]: 4_000 }),
    shards: 2,
    workers: 2,
    requiredProjects: ['desktop', 'mobile'],
  });
  const assigned = partition.assignments.flatMap(shard => shard.testIds);
  assert.equal(assigned.length, tests.length);
  assert.deepEqual(new Set(assigned), new Set(tests.map(item => item.id)));
  assert.ok(partition.assignments.every(shard => shard.testIds.length > 0));
  const summary = formatPartitionSummary(partition);
  assert.match(summary, /tests 4/);
  assert.match(summary, /shard 1:/);
  assert.match(summary, /shard 2:/);
});

test('a new spec with no timing is still assigned exactly once', () => {
  const tests = parsePlaywrightList(sampleList);
  const fresh = listed('desktop', 'fresh.spec.ts', 'new behaviour');
  const partition = partitionBrowserShards({
    tests: [...tests, fresh],
    manifest: manifest({ [desktopFight]: 10_000, [mobileFight]: 10_000, [desktopQueue]: 10_000, [mobileQueue]: 10_000 }),
    shards: 2,
    workers: 2,
    requiredProjects: ['desktop', 'mobile'],
  });
  const hits = partition.assignments.filter(shard => shard.testIds.includes(fresh.id));
  assert.deepEqual(partition.fallbackTestIds, [fresh.id]);
  assert.equal(hits.length, 1);
  assert.equal(partition.assignments.reduce((sum, shard) => sum + shard.testIds.length, 0), 5);
});

test('a stale timing id is reported and does not remove a listed test', () => {
  const tests = [listed('desktop', 'fight.spec.ts', 'hit'), listed('mobile', 'fight.spec.ts', 'hit')];
  const partition = partitionBrowserShards({
    tests,
    manifest: manifest({ [tests[0]?.id ?? '']: 1000, 'retired-id': 9999 }),
    shards: 2,
    workers: 1,
    requiredProjects: ['desktop', 'mobile'],
  });
  assert.deepEqual(partition.staleTimingIds, ['retired-id']);
  assert.equal(partition.fallbackTestIds.length, 1);
  assert.equal(partition.assignments.flatMap(shard => shard.testIds).length, 2);
});

test('duplicate ids, an empty list, a missing project and a short group list fail', () => {
  const hit = listed('desktop', 'fight.spec.ts', 'hit');
  assert.throws(() => partitionBrowserShards({
    tests: [hit, { ...hit }],
    manifest: manifest({}),
    shards: 1,
    workers: 1,
    requiredProjects: ['desktop'],
  }), /duplicate test id/);
  assert.throws(() => partitionBrowserShards({
    tests: [],
    manifest: manifest({}),
    shards: 1,
    workers: 1,
    requiredProjects: [],
  }), /empty/);
  assert.throws(() => partitionBrowserShards({
    tests: [hit],
    manifest: manifest({}),
    shards: 1,
    workers: 1,
    requiredProjects: ['desktop', 'mobile'],
  }), /required project "mobile"/);
  assert.throws(() => partitionBrowserShards({
    tests: [hit, listed('mobile', 'fight.spec.ts', 'hit')],
    manifest: manifest({}),
    shards: 4,
    workers: 2,
    requiredProjects: ['desktop', 'mobile'],
  }), /not enough project files/);
});

test('corrupt manifests and a bad shard number fail closed', () => {
  assert.throws(() => readTimingManifestText('{'), /not valid JSON/);
  assert.throws(() => readTimingManifest(null), /must be an object/);
  assert.throws(() => readTimingManifest([]), /must be an object/);
  assert.throws(() => readTimingManifest({ version: 2, fallbackMs: 10, tests: {} }), /version must be 1/);
  assert.throws(() => readTimingManifest({ version: 1, fallbackMs: 0, tests: {} }), /fallbackMs/);
  assert.throws(() => readTimingManifest({ version: 1, fallbackMs: -5, tests: {} }), /fallbackMs/);
  assert.throws(() => readTimingManifest({ version: 1, fallbackMs: '1', tests: {} }), /fallbackMs/);
  assert.throws(() => readTimingManifest({ version: 1, fallbackMs: 1000, tests: null }), /tests must be an object/);
  assert.throws(() => readTimingManifest({ version: 1, fallbackMs: 1000, tests: [] }), /tests must be an object/);
  assert.throws(() => readTimingManifest({ version: 1, fallbackMs: 1000, tests: { a: -1 } }), /non-negative/);
  assert.throws(() => readTimingManifest({ version: 1, fallbackMs: 1000, tests: { a: '1' } }), /non-negative/);
  const tests = parsePlaywrightList(sampleList);
  const partition = partitionBrowserShards({
    tests,
    manifest: manifest({ [desktopFight]: 1, [mobileFight]: 1, [desktopQueue]: 1, [mobileQueue]: 1 }),
    shards: 2,
    workers: 2,
    requiredProjects: ['desktop', 'mobile'],
  });
  assert.throws(() => selectShard(partition, 0), /outside 1\.\.2/);
  assert.throws(() => selectShard(partition, 3), /outside 1\.\.2/);
  assert.throws(() => selectShard(partition, 1.5), /outside 1\.\.2/);
});

test('equal files spread across shards and the same spec can split by project', () => {
  const files = ['a.spec.ts', 'b.spec.ts', 'c.spec.ts', 'd.spec.ts'];
  const tests = files.map(file => listed('desktop', file, 'hit'));
  const timings = Object.fromEntries(tests.map(item => [item.id, 100_000]));
  const partition = partitionBrowserShards({
    tests,
    manifest: manifest(timings),
    shards: 4,
    workers: 2,
    requiredProjects: ['desktop'],
  });
  assert.deepEqual(partition.assignments.map(shard => shard.estimatedTestMs), [100_000, 100_000, 100_000, 100_000]);
  const heavy = [
    listed('desktop', 'heavy.spec.ts', 'hit'),
    listed('mobile', 'heavy.spec.ts', 'hit'),
  ];
  const split = partitionBrowserShards({
    tests: heavy,
    manifest: manifest({ [heavy[0]?.id ?? '']: 100_000, [heavy[1]?.id ?? '']: 100_000 }),
    shards: 2,
    workers: 2,
    requiredProjects: ['desktop', 'mobile'],
  });
  const desktopShard = split.assignments.find(shard => shard.testIds.includes(heavy[0]?.id ?? ''));
  const mobileShard = split.assignments.find(shard => shard.testIds.includes(heavy[1]?.id ?? ''));
  assert.notEqual(desktopShard?.shard, mobileShard?.shard);
});

test('the same inputs produce the same plan', () => {
  const tests = parsePlaywrightList(sampleList);
  const timings = manifest({ [desktopFight]: 80_000, [mobileFight]: 20_000, [desktopQueue]: 3_000 });
  const options = { tests, manifest: timings, shards: 2, workers: 2, requiredProjects: ['desktop', 'mobile'] };
  assert.deepEqual(partitionBrowserShards(options), partitionBrowserShards(options));
});

test('shard file selection cannot fall through to the full suite', () => {
  const config = { retries: 1, projects: [{ name: 'desktop', testDir: './tests' }, { name: 'mobile' }] };
  const selected = applyShardSelection(config, { desktop: ['fight.spec.ts'] });
  assert.deepEqual(selected.projects[0]?.testMatch, ['fight.spec.ts']);
  assert.deepEqual(selected.projects[1]?.testMatch, []);
  assert.equal(selected.retries, 1);
  assert.throws(() => applyShardSelection(config, { other: ['fight.spec.ts'] }), /unknown project/);
  assert.throws(() => parseShardSelection({ desktop: [1] }), /list of files/);
  assert.throws(() => parseShardSelection(['fight.spec.ts']), /must be an object/);
});

test('an unparsed list line and a mismatched total fail', () => {
  assert.throws(() => parsePlaywrightList('Listing tests:\n  not a test\nTotal: 0 tests in 0 files\n'), /unparsed/);
  assert.throws(() => parsePlaywrightList(`${sampleList.replace('Total: 4', 'Total: 3')}`), /Total says 3/);
});

test('the checked-in timings cover the current playwright list without dropping a test', () => {  const manifest = readTimingManifest(JSON.parse(readFileSync(defaultTimingsPath, 'utf8')));
  assert.equal(manifest.version, 1);
  assert.ok(manifest.fallbackMs > 0);
  assert.ok(Object.keys(manifest.tests).length > 100);
  const listed = loadPlaywrightList(sceneLabRoot);
  assert.ok(listed.length > 100);
  assert.ok(listed.some(item => item.project === 'desktop'));
  assert.ok(listed.some(item => item.project === 'mobile'));
  const partition = partitionBrowserShards({
    tests: listed,
    manifest,
    shards: CI_SHARDS,
    workers: CI_WORKERS,
    requiredProjects: ['desktop', 'mobile'],
  });
  const assigned = partition.assignments.flatMap(shard => shard.testIds);
  assert.equal(new Set(assigned).size, listed.length);
  assert.equal(assigned.length, listed.length);
  assert.equal(partition.shards, CI_SHARDS);
  assert.equal(partition.assignments.length, CI_SHARDS);
  assert.ok(partition.assignments.every(shard => shard.testIds.length > 0));
  const summary = formatPartitionSummary(partition);
  assert.match(summary, new RegExp(`shards ${CI_SHARDS}, workers ${CI_WORKERS}, tests ${listed.length}`));
  const root = path.relative(sceneLabRoot, defaultTimingsPath);
  assert.match(root, /browser-timings\.json$/);
});

function chunkFixtureResults(input: {
  chunkIds: string[];
  status?: number;
  wallMs?: number;
}): BrowserTestResults {
  const samples = input.chunkIds.map(id => {
    const separator = id.indexOf('] ');
    const project = id.slice(1, separator);
    const rest = id.slice(separator + 2);
    const file = rest.slice(0, rest.indexOf(' \u203a '));
    return { project, file, title: rest.slice(file.length + 3) };
  });
  return collectBrowserTestResults(
    {
      stats: { duration: input.wallMs ?? 4000 },
      suites: [{
        title: 'root',
        specs: samples.map(sample => ({
          title: sample.title,
          file: sample.file,
          tests: [{
            projectName: sample.project,
            status: 'expected',
            expectedStatus: 'passed',
            results: [{ retry: 0, status: 'passed', duration: 1000, workerIndex: 0, parallelIndex: 0 }],
          }],
        })),
      }],
    },
    {
      shard: 1,
      shards: CI_SHARDS,
      workers: CI_WORKERS,
      expectedTestIds: input.chunkIds,
      fallbackTests: 0,
      staleTimingIds: [],
      status: input.status ?? 0,
    },
  );
}

test('chunk output directories isolate sequential chunks and different shards', () => {
  assert.deepEqual(chunkOutputArgs(), []);
  const outputs = [
    chunkOutputArgs({ shard: 1, chunk: 1 }),
    chunkOutputArgs({ shard: 1, chunk: 2 }),
    chunkOutputArgs({ shard: 2, chunk: 1 }),
  ];
  assert.deepEqual(outputs, [
    ['--output', path.join('test-results', 'shard-1-chunk-1')],
    ['--output', path.join('test-results', 'shard-1-chunk-2')],
    ['--output', path.join('test-results', 'shard-2-chunk-1')],
  ]);
});

test('chunk splitting tiles a shard deterministically and keeps every test exactly once', () => {
  const files = ['a.spec.ts', 'b.spec.ts', 'c.spec.ts', 'd.spec.ts', 'e.spec.ts', 'f.spec.ts'];
  const tests = files.flatMap(file => [listed('desktop', file, 'hit'), listed('mobile', file, 'hit')]);
  const timings = Object.fromEntries(tests.map((item, index) => [item.id, (index + 1) * 10_000]));
  const options = { tests, manifest: manifest(timings), shards: 2, workers: CI_WORKERS, requiredProjects: ['desktop', 'mobile'] };
  const partition = partitionBrowserShards(options);
  const assignment = selectShard(partition, 1);
  const chunks = splitShardChunks({ tests, assignment, manifest: manifest(timings), chunks: 3, workers: CI_WORKERS });
  assert.equal(chunks.length, 3);
  assert.deepEqual(chunks.map(chunk => chunk.chunk), [1, 2, 3]);
  assert.deepEqual(chunks.flatMap(chunk => chunk.testIds).sort(), [...assignment.testIds].sort());
  assert.equal(new Set(chunks.flatMap(chunk => chunk.testIds)).size, assignment.testIds.length, 'chunks do not overlap');
  assert.deepEqual(splitShardChunks({ tests, assignment, manifest: manifest(timings), chunks: 3, workers: CI_WORKERS }), chunks, 'the same inputs produce the same chunks');
  for (const chunk of chunks) {
    assert.ok(Object.values(chunk.filesByProject).every(files => files.length > 0), 'every chunk keeps its file list');
    assert.ok(chunk.estimatedWallMs > 0);
  }
  const single = splitShardChunks({ tests, assignment, manifest: manifest(timings), chunks: 1, workers: CI_WORKERS });
  assert.deepEqual(single[0]?.testIds.sort(), [...assignment.testIds].sort());
  assert.ok(Object.values(single[0]?.filesByProject ?? {}).every(files => files.length > 0));
  assert.throws(
    () => splitShardChunks({ tests: [listed('desktop', 'a.spec.ts', 'hit')], assignment: { shard: 1, testIds: [testId('desktop', 'a.spec.ts', 'hit')], filesByProject: { desktop: ['a.spec.ts'] }, estimatedTestMs: 1, estimatedWallMs: 1 }, manifest: manifest({}), chunks: 4, workers: CI_WORKERS }),
    /not enough project files/,
  );
  assert.throws(
    () => splitShardChunks({ tests, assignment, manifest: manifest(timings), chunks: 0, workers: CI_WORKERS }),
    /chunks must be a positive integer/,
  );
});

test('chunk splitting fills the second worker beside a dominant file instead of idling it', () => {
  const files = ['heavy.spec.ts', 'b.spec.ts', 'c.spec.ts', 'd.spec.ts', 'e.spec.ts'];
  const tests = files.map(file => listed('desktop', file, 'hit'));
  const timings = Object.fromEntries(tests.map(item => [item.id, item.file === 'heavy.spec.ts' ? 100_000 : 20_000]));
  const assignment = { shard: 1, testIds: tests.map(item => item.id), filesByProject: { desktop: [...files] }, estimatedTestMs: 180_000, estimatedWallMs: 100_000 };
  const chunks = splitShardChunks({ tests, assignment, manifest: manifest(timings), chunks: 3, workers: CI_WORKERS });
  assert.ok(chunks.every(chunk => chunk.testIds.length > 0), 'every chunk keeps tests');
  assert.ok(chunks.reduce((sum, chunk) => sum + chunk.estimatedWallMs, 0) <= 140_000,
    `sequential chunk spans fill the spare worker (${chunks.map(chunk => chunk.estimatedWallMs).join(', ')})`);
});

test('merged chunk results restore the full shard contract', () => {
  const files = ['a.spec.ts', 'b.spec.ts', 'c.spec.ts', 'd.spec.ts'];
  const tests = files.flatMap(file => [listed('desktop', file, 'hit'), listed('mobile', file, 'hit')]);
  const timings = Object.fromEntries(tests.map(item => [item.id, 10_000]));
  const partition = partitionBrowserShards({ tests, manifest: manifest(timings), shards: 2, workers: CI_WORKERS, requiredProjects: ['desktop', 'mobile'] });
  const assignment = selectShard(partition, 1);
  const chunks = splitShardChunks({ tests, assignment, manifest: manifest(timings), chunks: 2, workers: CI_WORKERS });
  const results = chunks.map(chunk => chunkFixtureResults({ chunkIds: chunk.testIds, wallMs: 30_000 }));
  const merged = mergeChunkResults({ partition, assignment, chunks, files: results });
  assert.deepEqual(merged.plan.expectedTestIds.sort(), [...assignment.testIds].sort());
  assert.equal(merged.summary.missing, 0);
  assert.equal(merged.summary.extra, 0);
  assert.equal(merged.summary.failed, 0);
  assert.equal(merged.summary.passed, assignment.testIds.length);
  assert.equal(merged.summary.wallMs, 60_000, 'the merged wall adds the sequential chunk walls');
  assert.equal(merged.run.shard, 1);
  assert.equal(merged.run.shards, partition.shards);
  assert.equal(merged.run.workers, CI_WORKERS);
  const failed = mergeChunkResults({
    partition,
    assignment,
    chunks,
    files: [results[0]!, chunkFixtureResults({ chunkIds: chunks[1]!.testIds, status: 1 })],
  });
  assert.equal(failed.summary.status, 1, 'a failed chunk keeps the merged status failed');
  assert.throws(
    () => mergeChunkResults({ partition, assignment, chunks, files: [results[0]!, results[0]!] }),
    /duplicate test ids/,
    'a repeated chunk cannot silently masquerade as the missing chunk',
  );
  assert.throws(
    () => mergeChunkResults({ partition, assignment, chunks, files: [results[0]!] }),
    /expected 2 chunk result files/,
  );
});
