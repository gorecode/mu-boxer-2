/**
 * CLI сбора метрик спарринг-ботов: одна воспроизводимая команда для плана
 * policy × difficulty × facing × seed поверх существующего `sparringScenario`
 * (production модель, фиксированный шаг, только отложенное видимое наблюдение).
 * Компактный JSON с provenance пишется в `--out`, читаемая сводка — в stdout.
 *
 * Запуск из `scene-lab/`: `npm run balance:sparring [-- --seeds 11,23]
 * [-- --policies mixed,guard] [-- --difficulties street] [-- --facings 1]
 * [-- --timeout 100] [-- --max-episodes 8] [-- --out путь]
 * [-- --format markdown|json|both] [-- --diagnostic]`.
 * Чистая агрегация готового файла без прогона боя:
 * `npm run balance:sparring -- --aggregate test-results/combat-bots/sparring-balance.json`.
 *
 * Коды выхода: 0 — полная выборка (или диагностический прогон), 1 — есть
 * timeout/invalid (отчёт неполный и написан для разбора), 2 — неверные
 * аргументы или повреждённые данные. Инструмент собирает данные; выводы о
 * балансе и production baseline делает отдельная задача на исправленных
 * natural-ботах.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DECISION_INTERVAL_MS, OBSERVATION_DELAY_MS, sparringScenario } from './sparring.ts';
import { runScenario } from './technician.ts';
import {
  buildBalanceReport, buildPlan, catalogRules, collectEpisode, formatBalanceMarkdown,
  parseDifficulties, parseEpisodes, parseFacings, parsePolicies, parseSeeds,
  type BalanceMeta, type BalanceReport, type SparringEpisode,
} from './sparring-balance.ts';

const args = process.argv.slice(2);

function option(name: string, fallback: string): string {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1]! : fallback;
}

function flag(name: string): boolean {
  return args.includes(`--${name}`);
}

function print(report: BalanceReport, format: string): void {
  if (format === 'markdown' || format === 'both') console.log(formatBalanceMarkdown(report));
  if (format === 'json' || format === 'both') console.log(JSON.stringify(report, null, 1));
}

function exitCode(report: BalanceMeta): number {
  return report.complete || report.diagnostic ? 0 : 1;
}

/** Чистая агрегация готовых эпизодов: модель не запускается, сводка пересчитывается. */
function aggregate(path: string, format: string): number {
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { meta?: BalanceMeta; episodes?: unknown; summary?: unknown };
  if (!parsed.meta || !Array.isArray(parsed.episodes)) {
    throw new Error(`${path} is not a sparring balance report: meta/episodes missing`);
  }
  const episodes = parseEpisodes(parsed.episodes);
  const report = buildBalanceReport(episodes, parsed.meta);
  if (parsed.summary !== undefined && JSON.stringify(parsed.summary) !== JSON.stringify(report.summary)) {
    throw new Error(`${path}: stored summary does not match the recomputed aggregation`);
  }
  print(report, format);
  return exitCode(report.meta);
}

function collect(format: string): number {
  const policies = parsePolicies(option('policies', 'idle,jab-pressure,guard,mixed,combo'));
  const difficulties = parseDifficulties(option('difficulties', 'street,warmup'));
  const facings = parseFacings(option('facings', '1,-1'));
  const seeds = parseSeeds(option('seeds', '11'));
  const timeoutSeconds = Number(option('timeout', '100'));
  const maxRaw = option('max-episodes', '');
  const maxEpisodes = maxRaw === '' ? undefined : Number(maxRaw);
  const plan = buildPlan({ policies, difficulties, facings, seeds, timeoutSeconds, maxEpisodes });

  const episodes: SparringEpisode[] = [];
  for (const entry of plan) {
    const run = runScenario(sparringScenario({
      id: entry.id,
      title: `balance ${entry.policy} vs production Worker (${entry.difficulty}, facing ${entry.facing === 1 ? 'fr' : 'fl'}, seed ${entry.seed})`,
      policy: entry.policy, seed: entry.seed, difficulty: entry.difficulty, facing: entry.facing,
      timeoutSeconds: entry.timeoutSeconds,
    }));
    episodes.push(collectEpisode(run, entry));
    console.error(`balance: ${episodes.length}/${plan.length} episodes collected (${entry.id})`);
  }

  const meta: Omit<BalanceMeta, 'complete'> = {
    command: `node tests/bots/sparring-balance-cli.ts ${args.join(' ')}`.trim(),
    commit: episodes[0]?.commit ?? 'unknown',
    rules: catalogRules(),
    observation: { delayMs: OBSERVATION_DELAY_MS, decisionIntervalMs: DECISION_INTERVAL_MS },
    plan: {
      policies,
      difficulties,
      facings,
      seeds,
      timeoutSeconds,
      requested: policies.length * difficulties.length * facings.length * seeds.length,
      episodes: plan.length,
    },
    diagnostic: flag('diagnostic'),
  };
  const report = buildBalanceReport(episodes, meta);

  const out = option('out', 'test-results/combat-bots/sparring-balance.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 1));
  print(report, format);
  console.error(`balance: report ${out}`);
  if (!report.meta.complete) {
    console.error(`balance: sample is incomplete (${report.summary.total.outcomes.timeout} timeout, ${report.summary.total.outcomes.invalid} invalid)`);
  }
  return exitCode(report.meta);
}

function main(): number {
  const format = option('format', 'markdown');
  if (format !== 'markdown' && format !== 'json' && format !== 'both') {
    throw new Error(`--format must be markdown|json|both, got ${format}`);
  }
  const aggregatePath = option('aggregate', '');
  if (aggregatePath) return aggregate(aggregatePath, format);
  return collect(format);
}

try {
  process.exit(main());
} catch (error) {
  console.error(`balance: ${error instanceof Error ? error.message : error}`);
  process.exit(2);
}
