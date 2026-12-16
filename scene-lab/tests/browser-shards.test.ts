import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  applyShardSelection,
  CI_SHARDS,
  CI_WORKERS,
  defaultTimingsPath,
  formatPartitionSummary,
  loadPlaywrightList,
  parsePlaywrightList,
  parseShardSelection,
  partitionBrowserShards,
  readTimingManifest,
  readTimingManifestText,
  sceneLabRoot,
  selectShard,
  testId,
  type ListedTest,
  type TimingManifest,
} from '../scripts/ci/browser-shards.ts';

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

test('the checked-in timings cover the current playwright list without dropping a test', () => {
  const manifest = readTimingManifest(JSON.parse(readFileSync(defaultTimingsPath, 'utf8')));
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
