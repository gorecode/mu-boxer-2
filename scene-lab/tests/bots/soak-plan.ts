/**
 * Детерминированный план seeded soak: каждая комбинация политика × сложность ×
 * сторона × seed встречается ровно один раз. Парсер аргументов и сводка
 * покрытия живут здесь, чтобы CLI и его regression smoke делили один контракт;
 * боевая модель этим модулем не запускается.
 */
import { SOAK_POLICIES, type SparringPolicyId } from './sparring.ts';

export type SoakDifficulty = 'street' | 'warmup';
export type SoakFacing = 1 | -1;

export interface SoakOptions {
  /**
   * Предел активного модельного времени fighting в минутах. Проверяется между
   * матчами: начатый матч не обрывается посередине.
   */
  minutes: number;
  seeds: number[];
  /** Жёсткий предел числа матчей, проверяется перед каждым матчем. */
  maxMatches: number;
}

export interface SoakCombination {
  key: string;
  policy: SparringPolicyId;
  difficulty: SoakDifficulty;
  facing: SoakFacing;
  seed: number;
}

export type SoakStopReason = 'matrix-complete' | 'match-limit' | 'time-target';
export type SoakCoverageLabel = 'full' | 'partial' | 'smoke';

export interface SoakCoverage {
  planned: number;
  executed: number;
  /** Ключи комбинаций, до которых не дошёл прогон. */
  skipped: string[];
  complete: boolean;
  label: SoakCoverageLabel;
  stopReason: SoakStopReason;
}

const OPTIONS = ['minutes', 'seeds', 'max-matches'] as const;
// 60 minutes cover the 60-combination matrix (~36 active model minutes) without repeating a match.
const defaults: SoakOptions = { minutes: 60, seeds: [11, 23, 37], maxMatches: 400 };

export function buildSoakPlan(seeds: readonly number[]): SoakCombination[] {
  const plan: SoakCombination[] = [];
  for (const policy of SOAK_POLICIES) {
    for (const difficulty of ['street', 'warmup'] as const) {
      for (const facing of [1, -1] as const) {
        for (const seed of seeds) {
          plan.push({
            key: `${policy}/${difficulty}/${facing === 1 ? 'fr' : 'fl'}/s${seed}`,
            policy, difficulty, facing, seed,
          });
        }
      }
    }
  }
  return plan;
}

/** Пустой или неизвестный аргумент — ошибка, а не тихий fallback к умолчанию. */
export function parseSoakArgs(argv: readonly string[]): SoakOptions {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`);
    const name = arg.slice(2);
    if (!(OPTIONS as readonly string[]).includes(name)) throw new Error(`unknown option: ${arg}`);
    if (values.has(name)) throw new Error(`duplicate option: ${arg}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`missing value for ${arg}`);
    values.set(name, value);
    index++;
  }
  const minutesRaw = values.get('minutes') ?? String(defaults.minutes);
  const minutes = Number(minutesRaw);
  if (!Number.isFinite(minutes) || minutes <= 0) throw new Error('--minutes must be a positive number');
  const maxMatchesRaw = values.get('max-matches') ?? String(defaults.maxMatches);
  const maxMatches = Number(maxMatchesRaw);
  if (!Number.isInteger(maxMatches) || maxMatches <= 0) throw new Error('--max-matches must be a positive integer');
  const seedsRaw = values.get('seeds') ?? defaults.seeds.join(',');
  const parts = seedsRaw.split(',').map(part => part.trim());
  if (parts.some(part => part === '')) throw new Error('--seeds must be a comma-separated list of positive integers');
  const seeds = parts.map(Number);
  if (seeds.some(seed => !Number.isInteger(seed) || seed <= 0)) {
    throw new Error('--seeds must be a comma-separated list of positive integers');
  }
  if (new Set(seeds).size !== seeds.length) throw new Error('--seeds must not repeat a seed');
  return { minutes, seeds, maxMatches };
}

/** Одна короткая сводка; полный список пропусков остаётся в JSON-отчёте. */
export function summarizeCoverage(
  plan: readonly SoakCombination[], executed: number, stopReason: SoakStopReason,
): SoakCoverage {
  const done = Math.min(Math.max(0, executed), plan.length);
  const complete = done === plan.length;
  return {
    planned: plan.length,
    executed: done,
    skipped: plan.slice(done).map(combination => combination.key),
    complete,
    label: complete ? 'full' : done === 1 ? 'smoke' : 'partial',
    stopReason: complete ? 'matrix-complete' : stopReason,
  };
}
