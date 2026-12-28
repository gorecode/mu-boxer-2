/**
 * Длительный локальный прогон lifecycle-маршрутов: повторяет короткий
 * lifecycle-smoke больше раз под бюджетом времени и пишет сводку
 * «завершённый / частичный / error». В CI не входит, расписаний не создаёт.
 *
 * Запуск из `scene-lab/`:
 *   npm run soak:game-lifecycle [-- --cycles 12 --budget-minutes 30 --out dir]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseLifecyclePlan,
  parseLifecycleSoakArgs,
  summarizeSoakRun,
  writeJsonReport,
  type LifecycleRunRecord,
} from './lifecycle-soak.ts';

const options = parseLifecycleSoakArgs(process.argv.slice(2));
const playwrightBin = join(import.meta.dirname, '../node_modules/.bin/playwright');
const routes = ['game-session-routes', 'delayed-launches', 'practice-routes'] as const;

// Прошлые записи этого прогона не должны смешиваться с новыми.
for (const route of routes) {
  rmSync(join(options.out, `${route}.json`), { force: true });
}

const budgetMs = options.budgetMinutes === null ? null : Math.round(options.budgetMinutes * 60_000);
const run = spawnSync(playwrightBin, [
  'test', 'tests/game-lifecycle.spec.ts',
  '--project=desktop', '--workers=1', '--retries=0', '--reporter=list',
  '--output', join(options.out, 'browser-results'),
], {
  cwd: join(import.meta.dirname, '..'),
  env: {
    ...process.env,
    GAME_LIFECYCLE_CYCLES: String(options.cycles),
    ...(budgetMs === null ? {} : { GAME_LIFECYCLE_BUDGET_MS: String(budgetMs) }),
    GAME_LIFECYCLE_REPORT: options.out,
  },
  stdio: 'inherit',
});

const runs: LifecycleRunRecord[] = [];
for (const route of routes) {
  const path = join(options.out, `${route}.json`);
  if (!existsSync(path)) continue;
  runs.push(JSON.parse(readFileSync(path, 'utf8')) as LifecycleRunRecord);
}
const plan = parseLifecyclePlan({ GAME_LIFECYCLE_CYCLES: String(options.cycles) });
// Запись каждого маршрута обязательна: пропавший файл — ошибка прогона,
// а не молчаливое «успешно» по оставшимся.
const summary = summarizeSoakRun(plan, runs, run.status === 0 && runs.length === routes.length);

const reportPath = writeJsonReport(options.out, 'soak-report.json', {
  ...summary,
  params: {
    cycles: options.cycles,
    budgetMinutes: options.budgetMinutes,
    out: options.out,
  },
  browserExitCode: run.status,
});

console.log(`soak: ${summary.executed}/${summary.planned} cycles (${summary.status})`);
for (const record of summary.runs) {
  console.log(`soak: ${record.route} — ${record.executed}/${record.planned} (${record.status})`);
}
if (summary.status === 'partial') console.log('soak: budget or cycles ended early; this run is not full coverage');
if (summary.status === 'error') console.log(`soak: the browser run failed with exit code ${run.status}`);
console.log(`soak: report ${reportPath}`);
if (summary.status === 'error') process.exit(1);
