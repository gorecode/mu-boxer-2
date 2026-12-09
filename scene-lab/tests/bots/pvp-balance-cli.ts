/**
 * CLI сбора метрик PvP-ботов: одна воспроизводимая команда для плана
 * состав × пара стратегий × расположение × seed поверх существующего
 * `runPvPScenario` (production `PvPRound`, фиксированный шаг, только
 * отложенное видимое наблюдение). Компактный JSON с provenance пишется
 * в `--out`, читаемая сводка — в stdout.
 *
 * Запуск из `scene-lab/`: `npm run balance:pvp [-- --matchups bb,bw,wb,ww]
 * [-- --pairings jab-pressure+jab-pressure,...] [-- --arrangements p1-left,p1-right]
 * [-- --seeds 11,23] [-- --timeout 100] [-- --max-episodes 8]
 * [-- --out путь] [-- --format markdown|json|both] [-- --diagnostic]`.
 * Чистая агрегация готового файла без прогона боя:
 * `npm run balance:pvp -- --aggregate test-results/combat-bots/pvp-balance.json`.
 *
 * Коды выхода: 0 — полный прогон заявленной матрицы без timeout/invalid
 * (или явно помеченный диагностический прогон), 1 — выборка неполная:
 * усечённый `--max-episodes` план, пропуск или чужая ячейка матрицы,
 * timeout/invalid (отчёт написан для разбора), 2 — неверные аргументы,
 * повреждённые данные, эпизод, чьи параметры не сходятся с его ячейкой
 * плана, строки, чей commit не сходится с ревизией отчёта, строки,
 * чьи режим наблюдения либо идентификатор правил не сходятся с общими
 * условиями отчёта, строки, заявляющие финальный исход без финала
 * либо с другим победителем (#392), строки, чей terminal не отвечает
 * производственному контракту финала — фаза, причина и время (#416),
 * строки, чей time-финал не совпадает с таймером раунда каталога (#437),
 * строки, чей финал недостижим из конечных HP или чьё время финала
 * выходит за бюджет плана либо длительность боя (#429), строки с финальным
 * исходом без длительности активного боя (#475).
 * Инструмент собирает данные; выводы
 * о балансе делает отдельный
 * документ PVP_BALANCE_BASELINE.md.
 *
 * Отчёт дописывается в stdout до завершения процесса: код ставится через
 * `process.exitCode`, и pipe получает весь машинный отчёт, а не обрыв
 * на ёмкости трубы (#393).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { runPvPScenario, SEAT_SEED_OFFSET } from './pvp.ts';
import {
  buildPvPPlan, buildPvPReport, catalogPvPRules, collectEpisode, formatPvPMarkdown,
  parseArrangements, parsePairings, parsePvPEpisodes, parseMatchups, parseSeeds,
  PVP_BASELINE_PAIRINGS,
  type PvPMeta, type PvPBalanceReport, type PvPEpisode,
} from './pvp-balance.ts';

const args = process.argv.slice(2);

function option(name: string, fallback: string): string {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1]! : fallback;
}

function flag(name: string): boolean {
  return args.includes(`--${name}`);
}

function print(report: PvPBalanceReport, format: string): void {
  if (format === 'markdown' || format === 'both') console.log(formatPvPMarkdown(report));
  if (format === 'json' || format === 'both') console.log(JSON.stringify(report, null, 1));
}

function exitCode(meta: PvPMeta): number {
  return meta.complete || meta.diagnostic ? 0 : 1;
}

/** Чистая агрегация готовых эпизодов: модель не запускается, сводка пересчитывается. */
function aggregate(path: string, format: string): number {
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { meta?: PvPMeta; episodes?: unknown; summary?: unknown; seats?: unknown };
  if (!parsed.meta || !Array.isArray(parsed.episodes)) {
    throw new Error(`${path} is not a pvp balance report: meta/episodes missing`);
  }
  const episodes = parsePvPEpisodes(parsed.episodes);
  const report = buildPvPReport(episodes, parsed.meta);
  if (parsed.meta.coverage !== undefined && JSON.stringify(parsed.meta.coverage) !== JSON.stringify(report.meta.coverage)) {
    throw new Error(`${path}: stored coverage does not match the recomputed plan coverage`);
  }
  if (parsed.summary !== undefined && JSON.stringify(parsed.summary) !== JSON.stringify(report.summary)) {
    throw new Error(`${path}: stored summary does not match the recomputed aggregation`);
  }
  if (parsed.seats !== undefined && JSON.stringify(parsed.seats) !== JSON.stringify(report.seats)) {
    throw new Error(`${path}: stored seat split does not match the recomputed aggregation`);
  }
  print(report, format);
  return exitCode(report.meta);
}

function collect(format: string): number {
  const matchups = parseMatchups(option('matchups', 'bb,bw,wb,ww'));
  const pairings = parsePairings(option('pairings', PVP_BASELINE_PAIRINGS.join(',')));
  const arrangements = parseArrangements(option('arrangements', 'p1-left,p1-right'));
  const seeds = parseSeeds(option('seeds', '9011,9023,9037'));
  const timeoutSeconds = Number(option('timeout', '100'));
  const maxRaw = option('max-episodes', '');
  const maxEpisodes = maxRaw === '' ? undefined : Number(maxRaw);
  const plan = buildPvPPlan({ matchups, pairings, arrangements, seeds, timeoutSeconds, maxEpisodes });

  const episodes: PvPEpisode[] = [];
  for (const entry of plan) {
    const run = runPvPScenario({
      id: entry.id,
      title: `balance ${entry.pair.p1} vs ${entry.pair.p2} (${entry.matchup.p1}/${entry.matchup.p2}, ${entry.arrangement}, seed ${entry.seed})`,
      timeout: entry.timeoutSeconds + 15,
      options: {
        matchup: entry.matchup,
        strategies: entry.pair,
        seed: entry.seed,
        arrangement: entry.arrangement,
        timeoutSeconds: entry.timeoutSeconds,
      },
    });
    episodes.push(collectEpisode(run, entry));
    console.error(`pvp balance: ${episodes.length}/${plan.length} episodes collected (${entry.id})`);
  }

  const meta: Omit<PvPMeta, 'complete' | 'coverage'> = {
    command: `node tests/bots/pvp-balance-cli.ts ${args.join(' ')}`.trim(),
    commit: episodes[0]?.commit ?? 'unknown',
    rules: catalogPvPRules(),
    observation: { delayMs: 150, decisionIntervalMs: 100, seatSeedOffset: SEAT_SEED_OFFSET },
    plan: {
      matchups: matchups.map(matchup => `${matchup.p1[0]}${matchup.p2[0]}`),
      pairings: pairings.map(pair => `${pair.p1}+${pair.p2}`),
      arrangements: [...arrangements],
      seeds,
      timeoutSeconds,
      requested: matchups.length * pairings.length * arrangements.length * seeds.length,
      episodes: plan.length,
    },
    diagnostic: flag('diagnostic'),
  };
  const report = buildPvPReport(episodes, meta);

  const out = option('out', 'test-results/combat-bots/pvp-balance.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 1));
  print(report, format);
  console.error(`pvp balance: report ${out}`);
  if (!report.meta.complete) {
    const { coverage } = report.meta;
    const { timeout, invalid } = report.summary.total.outcomes;
    console.error(`pvp balance: sample is incomplete: ${coverage.covered}/${coverage.requested} plan cells`
      + ` (${coverage.missing.length} missing, ${coverage.foreign.length} foreign), ${timeout} timeout, ${invalid} invalid`);
    if (plan.length < meta.plan.requested && !meta.diagnostic) {
      console.error('pvp balance: the plan is truncated by --max-episodes; rerun with --diagnostic for a quick check or drop the flag for the full matrix');
    }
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
  process.exitCode = main();
} catch (error) {
  console.error(`pvp balance: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 2;
}
