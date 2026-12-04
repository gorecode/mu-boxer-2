/**
 * Контракт безбраузерной части lifecycle-проверок: чтение плана из окружения,
 * разбор аргументов long-run команды, бюджет между циклами и честная сводка
 * «завершённый / частичный / error» по записям маршрутов.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  buildRunRecord,
  CycleBudget,
  DEFAULT_LIFECYCLE_CYCLES,
  parseLifecyclePlan,
  parseLifecycleSoakArgs,
  summarizeSoakRun,
  writeLifecycleRunReport,
  type LifecycleRunRecord,
} from './lifecycle-soak.ts';

test('lifecycle plan: short CI defaults, explicit cycles and rejected junk', () => {
  assert.deepEqual(parseLifecyclePlan({}), { cycles: DEFAULT_LIFECYCLE_CYCLES, budgetMs: null });
  assert.deepEqual(
    parseLifecyclePlan({ GAME_LIFECYCLE_CYCLES: '5', GAME_LIFECYCLE_BUDGET_MS: '60000' }),
    { cycles: 5, budgetMs: 60_000 },
  );
  for (const [env, name] of [
    [{ GAME_LIFECYCLE_CYCLES: '0' }, 'GAME_LIFECYCLE_CYCLES'],
    [{ GAME_LIFECYCLE_CYCLES: '-2' }, 'GAME_LIFECYCLE_CYCLES'],
    [{ GAME_LIFECYCLE_CYCLES: 'many' }, 'GAME_LIFECYCLE_CYCLES'],
    [{ GAME_LIFECYCLE_BUDGET_MS: 'soon' }, 'GAME_LIFECYCLE_BUDGET_MS'],
  ] as const) {
    assert.throws(() => parseLifecyclePlan(env), new RegExp(`${name} must be a positive integer`));
  }
});

test('soak args: reproducible defaults and rejected duplicates or empty values', () => {
  assert.deepEqual(parseLifecycleSoakArgs([]), {
    cycles: 12,
    budgetMinutes: null,
    out: 'test-results/game-lifecycle',
  });
  assert.deepEqual(
    parseLifecycleSoakArgs(['--cycles', '3', '--budget-minutes', '1.5', '--out', '/tmp/lifecycle']),
    { cycles: 3, budgetMinutes: 1.5, out: '/tmp/lifecycle' },
  );
  for (const argv of [
    ['--cycles'],
    ['--cycles', '0'],
    ['--cycles', 'x'],
    ['--cycles', '2', '--cycles', '3'],
    ['--budget-minutes'],
    ['--budget-minutes', '0'],
    ['--budget-minutes', '-1'],
    ['--out'],
    ['--wat', '1'],
  ]) {
    assert.throws(() => parseLifecycleSoakArgs(argv), Error, `rejects ${argv.join(' ')}`);
  }
});

test('cycle budget: a started cycle is never interrupted, the stop lands between cycles', () => {
  let now = 0;
  const budget = new CycleBudget(100, () => now);
  assert.equal(budget.start(), true);
  now = 99;
  assert.equal(budget.start(), true);
  now = 100;
  assert.equal(budget.start(), false);
  assert.equal(new CycleBudget(null, () => now).start(), true);
});

test('run record: completed only when every planned cycle actually ran', () => {
  const plan = { cycles: 2, budgetMs: null };
  assert.equal(buildRunRecord('route', plan, ['a', 'b']).status, 'completed');
  assert.equal(buildRunRecord('route', plan, ['a']).status, 'partial');
  const withBudget = buildRunRecord('route', { cycles: 3, budgetMs: 1000 }, ['a']);
  assert.deepEqual(withBudget, {
    route: 'route', planned: 3, executed: 1, budgetMs: 1000, status: 'partial', cycles: ['a'],
  });
  // Фиксированный сценарий сверх циклов входит и в план, и в исполнение.
  assert.deepEqual(buildRunRecord('route', plan, ['a', 'b', 'c'], 1), {
    route: 'route', planned: 3, executed: 3, budgetMs: null, status: 'completed',
    cycles: ['a', 'b', 'c'],
  });
});

function record(route: string, executed: number, planned?: number): LifecycleRunRecord {
  const total = planned ?? executed;
  return {
    route, planned: total, executed, budgetMs: null,
    status: executed >= total ? 'completed' : 'partial',
    cycles: Array.from({ length: executed }, (_, index) => `#${index + 1}`),
  };
}

test('soak summary: error outranks partial, partial is never reported as completed', () => {
  const plan = { cycles: 2, budgetMs: null };
  const completed = summarizeSoakRun(plan, [record('a', 2), record('b', 2), record('c', 3, 3)], true);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.planned, 7);
  assert.equal(completed.executed, 7);

  const partial = summarizeSoakRun(plan, [record('a', 2), record('b', 1, 2), record('c', 2)], true);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.executed, 5);
  assert.equal(partial.planned, 6);

  const browserFailed = summarizeSoakRun(plan, [record('a', 2), record('b', 2), record('c', 2)], false);
  assert.equal(browserFailed.status, 'error');

  const noRecords = summarizeSoakRun(plan, [], true);
  assert.equal(noRecords.status, 'partial');
});

test('run report: writes readable JSON that survives a round trip', () => {
  const dir = join(import.meta.dirname, '../test-results/lifecycle-soak-test');
  const path = writeLifecycleRunReport(dir, 'sample-route.json', record('sample-route', 1, 2));
  assert.equal(existsSync(path), true);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), record('sample-route', 1, 2));
  rmSync(dir, { recursive: true, force: true });
});
