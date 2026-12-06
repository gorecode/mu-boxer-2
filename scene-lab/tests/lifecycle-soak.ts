/**
 * Общая, безбраузерная часть lifecycle-проверок: план циклов спека, аргументы
 * и сводка локального длинного прогона. Длинный режим — отдельная локальная
 * команда `npm run soak:game-lifecycle`; сам спек всегда выполняет короткий
 * детерминированный набор циклов, который и входит в CI.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface LifecyclePlan {
  /** Полных циклов маршрута на один lifecycle-тест. */
  cycles: number;
  /** Wall-бюджет одного теста в миллисекундах; проверяется только между циклами. */
  budgetMs: number | null;
}

export const DEFAULT_LIFECYCLE_CYCLES = 2;

function readPositiveInt(value: string | undefined, name: string): number | null {
  if (value === undefined || value === '') return null;
  if (!/^\d+$/.test(value) || Number(value) === 0) {
    throw new Error(`${name} must be a positive integer, got "${value}"`);
  }
  return Number(value);
}

/** Читает план из окружения; без переменных — короткий набор обычного CI. */
export function parseLifecyclePlan(env: Record<string, string | undefined>): LifecyclePlan {
  const cycles = readPositiveInt(env.GAME_LIFECYCLE_CYCLES, 'GAME_LIFECYCLE_CYCLES') ?? DEFAULT_LIFECYCLE_CYCLES;
  const budgetMs = readPositiveInt(env.GAME_LIFECYCLE_BUDGET_MS, 'GAME_LIFECYCLE_BUDGET_MS');
  return { cycles, budgetMs };
}

export type LifecycleRunStatus = 'completed' | 'partial';

export interface LifecycleRunRecord {
  route: string;
  planned: number;
  executed: number;
  budgetMs: number | null;
  status: LifecycleRunStatus;
  /** Завершённые циклы по порядку; каждая запись — цикл с проверками выхода. */
  cycles: string[];
}

/**
 * Бюджет между циклами: начатый цикл всегда доходит до своих проверок выхода,
 * остановка возможна только перед новым циклом — как в soak боевых ботов.
 */
export class CycleBudget {
  private readonly now: () => number;
  private readonly deadline: number | null;

  constructor(budgetMs: number | null, now: () => number = Date.now) {
    this.now = now;
    this.deadline = budgetMs === null ? null : now() + budgetMs;
  }

  /** false только когда бюджет исчерпан до начала очередного цикла. */
  start(): boolean {
    return this.deadline === null || this.now() < this.deadline;
  }
}

export function buildRunRecord(
  route: string,
  plan: LifecyclePlan,
  cycles: string[],
  extraCycles = 0,
): LifecycleRunRecord {
  const executed = cycles.length;
  const planned = plan.cycles + extraCycles;
  return {
    route,
    planned,
    executed,
    budgetMs: plan.budgetMs,
    status: executed >= planned ? 'completed' : 'partial',
    cycles,
  };
}

/** Пишет JSON-файл отчёта в общий каталог long-run прогона. */
export function writeJsonReport(dir: string, name: string, payload: unknown): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name.endsWith('.json') ? name : `${name}.json`);
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`);
  return path;
}

/** Пишет запись одного теста в общий каталог отчёта long-run прогона. */
export function writeLifecycleRunReport(dir: string, name: string, record: LifecycleRunRecord): string {
  return writeJsonReport(dir, name, record);
}

export interface LifecycleSoakOptions {
  cycles: number;
  /** Бюджет всего playwright-вызова в минутах или null, если не задан. */
  budgetMinutes: number | null;
  out: string;
}

export const DEFAULT_SOAK_OUT = 'test-results/game-lifecycle';
export const DEFAULT_SOAK_CYCLES = 12;

export function parseLifecycleSoakArgs(argv: readonly string[]): LifecycleSoakOptions {
  let cycles: number | null = null;
  let budgetMinutes: number | null = null;
  let out: string | null = null;
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag !== '--cycles' && flag !== '--budget-minutes' && flag !== '--out') {
      throw new Error(`unknown argument ${flag}`);
    }
    if (seen.has(flag)) throw new Error(`duplicate ${flag}`);
    seen.add(flag);
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    index += 1;
    if (flag === '--cycles') {
      if (!/^\d+$/.test(value) || Number(value) === 0) {
        throw new Error(`--cycles must be a positive integer, got "${value}"`);
      }
      cycles = Number(value);
    } else if (flag === '--budget-minutes') {
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`--budget-minutes must be a positive number, got "${value}"`);
      }
      budgetMinutes = parsed;
    } else {
      out = value;
    }
  }
  return { cycles: cycles ?? DEFAULT_SOAK_CYCLES, budgetMinutes, out: out ?? DEFAULT_SOAK_OUT };
}

export type SoakStatus = 'completed' | 'partial' | 'error';

export interface SoakSummary {
  status: SoakStatus;
  planned: number;
  executed: number;
  runs: LifecycleRunRecord[];
  params: { cycles: number; budgetMs: number | null };
}

/** Сводка одного вызова long-run команды по записям отдельных тестов. */
export function summarizeSoakRun(plan: LifecyclePlan, runs: LifecycleRunRecord[], browserOk: boolean): SoakSummary {
  const planned = runs.reduce((sum, run) => sum + run.planned, 0);
  const executed = runs.reduce((sum, run) => sum + run.executed, 0);
  const status: SoakStatus = !browserOk
    ? 'error'
    : runs.length > 0 && runs.every(run => run.status === 'completed')
      ? 'completed'
      : 'partial';
  return { status, planned, executed, runs, params: { cycles: plan.cycles, budgetMs: plan.budgetMs } };
}
