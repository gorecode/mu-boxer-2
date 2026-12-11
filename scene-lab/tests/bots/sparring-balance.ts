/**
 * Сбор и сводка метрик спарринг-ботов: детерминированный план
 * policy × difficulty × facing × seed и чистая агрегация готовых эпизодов.
 *
 * Сбор эпизода (результат Техника → компактная запись) отделён от агрегации:
 * `summarizeEpisodes` работает только с записями и не запускает модель, поэтому
 * готовый JSON пересобирается без прогона боя. Инструмент — подготовка данных
 * для будущего исследования баланса, а не сам отчёт: без порогов «доля побед
 * должна быть X», без автотюнинга и без правки политик. Wall time пишется
 * отдельно и в агрегаты не входит; отсутствие данных остаётся отсутствием
 * (null), а не нулём.
 */
import { percentile } from '../../scripts/perf/stats.ts';
import { combatData } from '../../src/fight/combat-data.ts';
import type { Difficulty } from '../../src/fight/difficulty.ts';
import { currentCommit } from './report.ts';
import type { ScenarioResult } from './technician.ts';
import type { SparringMetrics, SparringPolicyId, SparringStats } from './sparring.ts';

export const SPARRING_POLICIES: readonly SparringPolicyId[] = ['idle', 'jab-pressure', 'guard', 'mixed', 'combo'];
export const SPARRING_DIFFICULTIES: readonly Difficulty[] = ['street', 'warmup'];
export const SPARRING_OUTCOMES: readonly SparringOutcome[] = ['win', 'loss', 'draw', 'timeout', 'invalid'];

export type SparringOutcome = 'win' | 'loss' | 'draw' | 'timeout' | 'invalid';

/** Коды Судьи, означающие «бюджет закончился без результата», а не сломанный прогон. */
const BUDGET_CODES: ReadonlySet<string> = new Set(['missing-result', 'timeout', 'budget']);

const isFinished = (episode: SparringEpisode): boolean =>
  episode.outcome === 'win' || episode.outcome === 'loss' || episode.outcome === 'draw';

export interface CatalogRules { kind: string; version: number; playerMaxHp: number; workerMaxHp: number }

export interface EpisodeRules extends CatalogRules { difficulty: Difficulty }

export interface EpisodeHp {
  playerStart: number;
  playerFinal: number;
  workerStart: number;
  workerFinal: number;
  playerDamageDealt: number;
  workerDamageDealt: number;
}

/** Компактная запись одного эпизода: provenance + исход + метрики, без трассы. */
export interface SparringEpisode {
  id: string;
  commit: string;
  rules: EpisodeRules;
  policy: SparringPolicyId;
  difficulty: Difficulty;
  facing: 1 | -1;
  seed: number;
  observation: { delayMs: number; decisionIntervalMs: number };
  category: 'natural' | 'fixture';
  outcome: SparringOutcome;
  outcomeReason: string | null;
  terminal: { phase: string; reason?: string; at: number } | null;
  activeFightingSeconds: number | null;
  countdownSeconds: number | null;
  wallMs: number | null;
  hp: EpisodeHp | null;
  metrics: SparringMetrics | null;
  violations: Array<{ code: string; message: string }>;
}

/** Точка плана: политика × сложность × сторона × seed с бюджетом модельных секунд. */
export interface PlanEntry {
  id: string;
  policy: SparringPolicyId;
  difficulty: Difficulty;
  facing: 1 | -1;
  seed: number;
  timeoutSeconds: number;
}

export function catalogRules(): CatalogRules {
  return {
    kind: combatData.kind,
    version: combatData.version,
    playerMaxHp: combatData.fighters.player.hp,
    workerMaxHp: combatData.fighters.worker.hp,
  };
}

export function combatRules(difficulty: Difficulty): EpisodeRules {
  return { ...catalogRules(), difficulty };
}

function outcomeOf(stats: SparringStats | null, violations: Array<{ code: string; message: string }>): {
  outcome: SparringOutcome;
  outcomeReason: string | null;
} {
  const hard = violations.filter(violation => !BUDGET_CODES.has(violation.code));
  if (hard.length) return { outcome: 'invalid', outcomeReason: `${hard[0]!.code}: ${hard[0]!.message}` };
  if (violations.length) return { outcome: 'timeout', outcomeReason: `${violations[0]!.code}: ${violations[0]!.message}` };
  if (!stats) return { outcome: 'invalid', outcomeReason: 'missing sparring stats' };
  if (!stats.terminal) return { outcome: 'timeout', outcomeReason: 'no terminal result within the model budget' };
  const phase = stats.terminal.phase;
  if (phase === 'win' || phase === 'loss' || phase === 'draw') return { outcome: phase, outcomeReason: null };
  return { outcome: 'invalid', outcomeReason: `unknown terminal phase ${phase}` };
}

/** Компактная запись результата прогона: только provenance и метрики, без трассы и filmstrip. */
export function collectEpisode(run: ScenarioResult, entry: PlanEntry, commit: string = currentCommit()): SparringEpisode {
  const stats: SparringStats | null = run.sparring ?? null;
  const violations = run.violations.map(violation => ({ code: violation.code, message: violation.message }));
  const { outcome, outcomeReason } = outcomeOf(stats, violations);
  return {
    id: entry.id,
    commit,
    rules: combatRules(entry.difficulty),
    policy: entry.policy,
    difficulty: entry.difficulty,
    facing: entry.facing,
    seed: entry.seed,
    observation: {
      delayMs: stats?.observationDelayMs ?? 150,
      decisionIntervalMs: stats?.decisionIntervalMs ?? 100,
    },
    category: run.category,
    outcome,
    outcomeReason,
    terminal: stats?.terminal ? { ...stats.terminal } : null,
    activeFightingSeconds: stats?.activeFightingSeconds ?? null,
    countdownSeconds: stats?.countdownSeconds ?? null,
    wallMs: run.wallMs,
    hp: stats ? {
      playerStart: stats.start.playerHp,
      playerFinal: run.trace.result.playerHp,
      workerStart: stats.start.workerHp,
      workerFinal: run.trace.result.workerHp,
      playerDamageDealt: stats.start.workerHp - run.trace.result.workerHp,
      workerDamageDealt: stats.start.playerHp - run.trace.result.playerHp,
    } : null,
    metrics: stats ? structuredClone(stats.metrics) : null,
    violations,
  };
}

function fail(message: string): never {
  throw new Error(`sparring sample: ${message}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Любое число в записи обязано быть конечным: NaN/Infinity — повреждение, а не данные. */
function assertFiniteDeep(value: unknown, path: string): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail(`${path} must be finite, got ${value}`);
    return;
  }
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) assertFiniteDeep(item, `${path}[${index}]`);
    return;
  }
  if (isObject(value)) for (const [key, item] of Object.entries(value)) assertFiniteDeep(item, `${path}.${key}`);
}

/**
 * Финальный исход обязан донести длительность активного боя (#483): она —
 * знаменатель duration-статистики сводки, поэтому finished-строка без конечного
 * неотрицательного числа выпадает из замера и проводит неполный baseline как
 * полный. timeout/invalid остаются штатной неполнотой: у диагностической строки
 * измерений может не быть.
 */
function finishedDurationDefect(episode: SparringEpisode): string | null {
  if (episode.outcome === 'timeout' || episode.outcome === 'invalid') return null;
  const value = episode.activeFightingSeconds;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return `activeFightingSeconds ${JSON.stringify(value)} is not a non-negative number for a finished outcome`;
  }
  return null;
}

/**
 * Указанная длительность обязана быть неотрицательным числом независимо от
 * исхода (#501): строка `"34"` у timeout-строки проходила в сумму как есть и
 * давала `"034"` в JSON и `toFixed` на строке в Markdown. Явный null остаётся
 * штатной неполнотой диагностической строки; NaN/Infinity отвергает общий
 * конечный guard с более точным сообщением.
 */
function suppliedDurationDefect(episode: SparringEpisode): string | null {
  const value = episode.activeFightingSeconds;
  if (value === null) return null;
  if (typeof value !== 'number' || value < 0) {
    return `activeFightingSeconds ${JSON.stringify(value)} is not a non-negative number`;
  }
  return null;
}

/**
 * Финальный исход обязан донести terminal с той же фазой (#502): в спарринге
 * `terminal.phase` — сам исход боя (win/loss/draw), и rollup считал строку по
 * заявленному outcome. Finished-строка без terminal или с чужой фазой —
 * повреждённая запись. timeout/invalid остаются штатной неполнотой с явным null.
 */
function finishedTerminalDefect(episode: SparringEpisode): string | null {
  if (!isFinished(episode)) return null;
  if (episode.terminal === null) {
    return `terminal is null for the finished outcome "${episode.outcome}"`;
  }
  if (episode.terminal.phase !== episode.outcome) {
    return `terminal.phase ${JSON.stringify(episode.terminal.phase)} does not match the outcome "${episode.outcome}"`;
  }
  return null;
}

/**
 * Время финального исхода обязано быть конечным неотрицательным числом (#527):
 * Markdown форматирует `terminal.at` через `toFixed`, поэтому удалённое или
 * строковое значение роняло вывод без указания эпизода, а отрицательное
 * печаталось как время финала. timeout/invalid остаются штатной неполнотой.
 */
function finishedTerminalTimeDefect(episode: SparringEpisode): string | null {
  if (!isFinished(episode) || episode.terminal === null) return null;
  const value: unknown = (episode.terminal as Record<string, unknown>).at;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    const shown = typeof value === 'number' ? String(value) : JSON.stringify(value);
    return `terminal.at ${shown} is not a non-negative number for the finished outcome "${episode.outcome}"`;
  }
  return null;
}

/** Явная проверка готовой выборки: пустота, дубликаты ID, неизвестные значения, нечисловые числа, длительность активного боя (#483) и terminal финального исхода (#502, #527). */
export function validateEpisodes(episodes: readonly SparringEpisode[]): void {
  if (!episodes.length) fail('sample is empty');
  const seen = new Set<string>();
  for (const episode of episodes) {
    if (!SPARRING_POLICIES.includes(episode.policy)) {
      fail(`episode ${String(episode.id)}: unknown policy "${String(episode.policy)}", allowed: ${SPARRING_POLICIES.join(', ')}`);
    }
    if (!SPARRING_DIFFICULTIES.includes(episode.difficulty)) {
      fail(`episode ${String(episode.id)}: unknown difficulty "${String(episode.difficulty)}"`);
    }
    if (episode.facing !== 1 && episode.facing !== -1) fail(`episode ${String(episode.id)}: facing must be 1 or -1`);
    if (!SPARRING_OUTCOMES.includes(episode.outcome)) {
      fail(`episode ${String(episode.id)}: unknown outcome "${String(episode.outcome)}"`);
    }
    if (episode.category !== 'natural' && episode.category !== 'fixture') {
      fail(`episode ${String(episode.id)}: category must be natural or fixture`);
    }
    if (!Number.isInteger(episode.seed) || episode.seed < 0) {
      fail(`episode ${String(episode.id)}: seed must be a non-negative integer`);
    }
    // Финальный исход обязан донести длительность активного боя (#483):
    // finished-строка без конечного неотрицательного числа отвергается.
    const durationDefect = finishedDurationDefect(episode);
    if (durationDefect) fail(`episode ${String(episode.id)}: ${durationDefect}`);
    // Отдельная проверка для диагностических строк (#501): исход не обязывает
    // их нести число, но указанное значение не должно попадать в сумму как есть.
    const suppliedDefect = suppliedDurationDefect(episode);
    if (suppliedDefect) fail(`episode ${String(episode.id)}: ${suppliedDefect}`);
    // Finished-строка обязана донести terminal с той же фазой, что заявленный
    // исход: rollup не должен считать исход по неподтверждённой метке (#502).
    const terminalDefect = finishedTerminalDefect(episode);
    if (terminalDefect) fail(`episode ${String(episode.id)}: ${terminalDefect}`);
    // Время terminal.at проверяется до агрегации и форматирования: иначе
    // повреждённое значение доходит до toFixed в Markdown (#527).
    const terminalTimeDefect = finishedTerminalTimeDefect(episode);
    if (terminalTimeDefect) fail(`episode ${String(episode.id)}: ${terminalTimeDefect}`);
    if (seen.has(episode.id)) fail(`duplicate episode id ${episode.id}`);
    seen.add(episode.id);
    assertFiniteDeep(episode, `episode ${episode.id}`);
  }
}

/** Разбор готового JSON: повреждённая или неполная запись отвергается явно. */
export function parseEpisodes(value: unknown): SparringEpisode[] {
  if (!Array.isArray(value)) fail('episodes must be an array');
  const episodes: SparringEpisode[] = [];
  for (const [index, entry] of value.entries()) {
    if (!isObject(entry)) fail(`episode #${index} is not an object`);
    for (const key of ['id', 'commit'] as const) {
      const text = entry[key];
      if (typeof text !== 'string' || !text.trim()) fail(`episode #${index}: ${key} must be a non-empty string`);
    }
    for (const key of ['rules', 'observation', 'violations', 'policy', 'difficulty', 'facing', 'seed', 'category', 'outcome'] as const) {
      if (!(key in entry)) fail(`episode #${index}: missing ${key}`);
    }
    if (!isObject(entry.rules)) fail(`episode #${index}: rules must be an object`);
    if (!isObject(entry.observation)) fail(`episode #${index}: observation must be an object`);
    if (!Array.isArray(entry.violations)) fail(`episode #${index}: violations must be an array`);
    for (const violation of entry.violations) {
      if (!isObject(violation) || typeof violation.code !== 'string' || typeof violation.message !== 'string') {
        fail(`episode #${index}: each violation must carry code and message`);
      }
    }
    // Поля «нет данных» обязаны присутствовать явно (null), а не отсутствовать.
    for (const key of ['outcomeReason', 'terminal', 'activeFightingSeconds', 'countdownSeconds', 'wallMs', 'hp', 'metrics'] as const) {
      if (!(key in entry)) fail(`episode #${index}: missing ${key} (use null, not absence)`);
    }
    if (entry.metrics !== null && !isObject(entry.metrics)) fail(`episode #${index}: metrics must be an object or null`);
    if (entry.hp !== null && !isObject(entry.hp)) fail(`episode #${index}: hp must be an object or null`);
    if (entry.terminal !== null && !isObject(entry.terminal)) fail(`episode #${index}: terminal must be an object or null`);
    episodes.push(entry as unknown as SparringEpisode);
  }
  validateEpisodes(episodes);
  return episodes;
}

function parseList<T extends string>(raw: string, allowed: readonly T[], flag: string): T[] {
  const parts = raw.split(',').map(part => part.trim()).filter(part => part.length > 0);
  if (!parts.length) throw new Error(`${flag} must list at least one of: ${allowed.join(', ')}`);
  const values: T[] = [];
  for (const part of parts) {
    if (!allowed.includes(part as T)) throw new Error(`${flag}: unknown value "${part}", allowed: ${allowed.join(', ')}`);
    if (values.includes(part as T)) throw new Error(`${flag}: duplicate value "${part}"`);
    values.push(part as T);
  }
  return values;
}

export function parsePolicies(raw: string): SparringPolicyId[] {
  return parseList(raw, SPARRING_POLICIES, '--policies');
}

export function parseDifficulties(raw: string): Difficulty[] {
  return parseList(raw, SPARRING_DIFFICULTIES, '--difficulties');
}

export function parseFacings(raw: string): (1 | -1)[] {
  return parseList(raw, ['1', '-1'] as const, '--facings').map(Number) as (1 | -1)[];
}

export function parseSeeds(raw: string): number[] {
  const parts = raw.split(',').map(part => part.trim()).filter(part => part.length > 0);
  if (!parts.length) throw new Error('--seeds must list at least one non-negative integer seed');
  const seeds: number[] = [];
  for (const part of parts) {
    const seed = Number(part);
    if (!Number.isInteger(seed) || seed < 0) throw new Error(`--seeds: "${part}" is not a non-negative integer seed`);
    if (seeds.includes(seed)) throw new Error(`--seeds: duplicate seed ${seed}`);
    seeds.push(seed);
  }
  return seeds;
}

export interface PlanSpec {
  policies: readonly SparringPolicyId[];
  difficulties: readonly Difficulty[];
  facings: readonly (1 | -1)[];
  seeds: readonly number[];
  timeoutSeconds: number;
  /** Детерминированная отсечка плана до первых N точек; без неё план полный. */
  maxEpisodes?: number;
}

/** Полный Cartesian план без пропусков и дублей; порядок стабилен. */
export function buildPlan(spec: PlanSpec): PlanEntry[] {
  if (!spec.policies.length || !spec.difficulties.length || !spec.facings.length || !spec.seeds.length) {
    throw new Error('plan is empty: policies, difficulties, facings and seeds must all be non-empty');
  }
  if (!Number.isFinite(spec.timeoutSeconds) || spec.timeoutSeconds <= 0) {
    throw new Error(`--timeout must be a positive number, got ${spec.timeoutSeconds}`);
  }
  for (const policy of spec.policies) {
    if (!SPARRING_POLICIES.includes(policy)) throw new Error(`unknown policy "${policy}", allowed: ${SPARRING_POLICIES.join(', ')}`);
  }
  for (const difficulty of spec.difficulties) {
    if (!SPARRING_DIFFICULTIES.includes(difficulty)) throw new Error(`unknown difficulty "${difficulty}"`);
  }
  for (const facing of spec.facings) {
    if (facing !== 1 && facing !== -1) throw new Error(`facing must be 1 or -1, got ${facing}`);
  }
  for (const seed of spec.seeds) {
    if (!Number.isInteger(seed) || seed < 0) throw new Error(`invalid seed ${seed}`);
  }
  if (new Set(spec.policies).size !== spec.policies.length) throw new Error('duplicate policy in the plan');
  if (new Set(spec.difficulties).size !== spec.difficulties.length) throw new Error('duplicate difficulty in the plan');
  if (new Set(spec.facings).size !== spec.facings.length) throw new Error('duplicate facing in the plan');
  if (new Set(spec.seeds).size !== spec.seeds.length) throw new Error('duplicate seed in the plan');
  if (spec.maxEpisodes !== undefined && (!Number.isInteger(spec.maxEpisodes) || spec.maxEpisodes <= 0)) {
    throw new Error(`--max-episodes must be a positive integer, got ${spec.maxEpisodes}`);
  }
  const entries: PlanEntry[] = [];
  for (const policy of spec.policies) {
    for (const difficulty of spec.difficulties) {
      for (const facing of spec.facings) {
        for (const seed of spec.seeds) {
          entries.push({
            id: `bal-${policy}-${difficulty}-${facing === 1 ? 'fr' : 'fl'}-s${seed}`,
            policy, difficulty, facing, seed, timeoutSeconds: spec.timeoutSeconds,
          });
        }
      }
    }
  }
  if (spec.maxEpisodes !== undefined && spec.maxEpisodes < entries.length) return entries.slice(0, spec.maxEpisodes);
  return entries;
}

export interface DurationStats { count: number; min: number; median: number; p90: number; max: number }

/** Чётная выборка — среднее двух средних; p90 — ранговый, как в perf-статистике. */
export function median(values: number[]): number {
  if (!values.length) throw new RangeError('median of an empty sample');
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function durationStats(values: number[]): DurationStats {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length, min: sorted[0]!, median: median(sorted),
    p90: percentile(sorted, 90), max: sorted[sorted.length - 1]!,
  };
}

export interface GroupSummary {
  /** Знаменатель группы: все эпизоды, включая timeout/invalid. */
  episodes: number;
  outcomes: Record<SparringOutcome, number>;
  /** Знаменатель метрик: эпизоды, донёсшие метрики; суммы покрывают только их. */
  metricEpisodes: number;
  activeSeconds: number | null;
  /** Активные модельные секунды боя по валидным конечным эпизодам. */
  duration: DurationStats | null;
  hits: {
    player: number | null;
    worker: number | null;
    playerPerActiveSecond: number | null;
    workerPerActiveSecond: number | null;
  };
  blocks: { player: number | null; worker: number | null };
  guardBreaks: { player: number | null };
  stun: { playerSeconds: number | null; workerSeconds: number | null; playerShare: number | null; workerShare: number | null };
  down: { playerSeconds: number | null; workerSeconds: number | null; playerShare: number | null; workerShare: number | null };
  knockdowns: number | null;
  wakeups: number | null;
  transfers: number | null;
  attacks: { distinctKinds: string[]; total: number | null };
  longestRepeat: { kind: string; length: number } | null;
}

export interface GroupKey {
  category: 'natural' | 'fixture';
  policy: SparringPolicyId;
  difficulty: Difficulty;
  facing: 1 | -1;
}

export interface SparringSummary {
  groups: Array<GroupKey & { summary: GroupSummary }>;
  total: GroupSummary;
}

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

function summarizeGroup(list: readonly SparringEpisode[]): GroupSummary {
  const outcomes: Record<SparringOutcome, number> = { win: 0, loss: 0, draw: 0, timeout: 0, invalid: 0 };
  for (const episode of list) outcomes[episode.outcome]++;
  // Метрики считаются только по эпизодам, которые их донесли; остальные
  // остаются в знаменателе outcomes, но не превращают отсутствие в ноль.
  const measured = list.filter(episode => episode.metrics !== null && episode.activeFightingSeconds !== null);
  const metric = (pick: (metrics: SparringMetrics) => number): number | null =>
    measured.length ? sum(measured.map(episode => pick(episode.metrics!))) : null;
  const share = (pick: (metrics: SparringMetrics) => number, denominator: number | null): number | null =>
    denominator !== null && denominator > 0 ? sum(measured.map(episode => pick(episode.metrics!))) / denominator : null;
  const totalActive = measured.length ? sum(measured.map(episode => episode.activeFightingSeconds!)) : null;
  const finished = list.filter(episode => episode.outcome === 'win' || episode.outcome === 'loss' || episode.outcome === 'draw');
  const kinds = new Set<string>();
  let actions = 0;
  let repeat: { kind: string; length: number } | null = null;
  for (const episode of measured) {
    const metrics = episode.metrics!;
    for (const [kind, count] of Object.entries(metrics.actionsByKind)) {
      kinds.add(kind);
      actions += count;
    }
    if (metrics.longestRepeat && (!repeat || metrics.longestRepeat.length > repeat.length)) {
      repeat = { ...metrics.longestRepeat };
    }
  }
  return {
    episodes: list.length,
    outcomes,
    metricEpisodes: measured.length,
    activeSeconds: totalActive,
    duration: finished.length ? durationStats(finished.map(episode => episode.activeFightingSeconds!)) : null,
    hits: {
      player: metric(metrics => metrics.playerHits),
      worker: metric(metrics => metrics.workerHits),
      playerPerActiveSecond: share(metrics => metrics.playerHits, totalActive),
      workerPerActiveSecond: share(metrics => metrics.workerHits, totalActive),
    },
    blocks: { player: metric(metrics => metrics.playerBlocks), worker: metric(metrics => metrics.workerBlocks) },
    guardBreaks: { player: metric(metrics => metrics.playerBreaks) },
    stun: {
      playerSeconds: metric(metrics => metrics.playerStunSeconds),
      workerSeconds: metric(metrics => metrics.workerStunSeconds),
      playerShare: share(metrics => metrics.playerStunSeconds, totalActive),
      workerShare: share(metrics => metrics.workerStunSeconds, totalActive),
    },
    down: {
      playerSeconds: metric(metrics => metrics.playerDownSeconds),
      workerSeconds: metric(metrics => metrics.workerDownSeconds),
      playerShare: share(metrics => metrics.playerDownSeconds, totalActive),
      workerShare: share(metrics => metrics.workerDownSeconds, totalActive),
    },
    knockdowns: metric(metrics => metrics.knockdowns),
    wakeups: metric(metrics => metrics.wakeups),
    transfers: metric(metrics => metrics.transfers),
    attacks: { distinctKinds: [...kinds].sort(), total: measured.length ? actions : null },
    longestRepeat: repeat,
  };
}

/** Сводка по группам политика × сложность × сторона (с категорией в ключе, чтобы не смешивать). */
export function summarizeEpisodes(episodes: readonly SparringEpisode[]): SparringSummary {
  validateEpisodes(episodes);
  const ordered = [...episodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const groups = new Map<string, GroupKey>();
  for (const episode of ordered) {
    const key = `${episode.category}|${episode.policy}|${episode.difficulty}|${episode.facing}`;
    if (!groups.has(key)) {
      groups.set(key, { category: episode.category, policy: episode.policy, difficulty: episode.difficulty, facing: episode.facing });
    }
  }
  const categoryOrder: Record<GroupKey['category'], number> = { natural: 0, fixture: 1 };
  const keys = [...groups.values()].sort((a, b) =>
    categoryOrder[a.category] - categoryOrder[b.category]
    || SPARRING_POLICIES.indexOf(a.policy) - SPARRING_POLICIES.indexOf(b.policy)
    || SPARRING_DIFFICULTIES.indexOf(a.difficulty) - SPARRING_DIFFICULTIES.indexOf(b.difficulty)
    || (a.facing === b.facing ? 0 : a.facing === 1 ? -1 : 1));
  return {
    groups: keys.map(key => ({
      ...key,
      summary: summarizeGroup(ordered.filter(episode =>
        episode.category === key.category && episode.policy === key.policy
        && episode.difficulty === key.difficulty && episode.facing === key.facing)),
    })),
    total: summarizeGroup(ordered),
  };
}

export interface BalanceMeta {
  /** Точная команда сбора; восстанавливает план и seed любого эпизода. */
  command: string;
  commit: string;
  rules: CatalogRules;
  observation: { delayMs: number; decisionIntervalMs: number };
  plan: {
    policies: SparringPolicyId[];
    difficulties: Difficulty[];
    facings: (1 | -1)[];
    seeds: number[];
    timeoutSeconds: number;
    requested: number;
    episodes: number;
  };
  /** Диагностический прогон помечен явно и за итоговый baseline не проходит. */
  diagnostic: boolean;
  /** false, когда есть timeout/invalid: такой отчёт не считается полным. */
  complete: boolean;
}

export interface BalanceReport {
  meta: BalanceMeta;
  episodes: SparringEpisode[];
  summary: SparringSummary;
}

/** Отчёт = meta + эпизоды + сводка; полнота пересчитывается, а не принимается на слово. */
export function buildBalanceReport(episodes: readonly SparringEpisode[], meta: Omit<BalanceMeta, 'complete'>): BalanceReport {
  validateEpisodes(episodes);
  return {
    meta: { ...meta, complete: episodes.every(isFinished) },
    episodes: [...episodes],
    summary: summarizeEpisodes(episodes),
  };
}

const dash = '—';
const fixed = (value: number | null, digits = 2): string => (value === null ? dash : value.toFixed(digits));
const percent = (share: number | null): string => (share === null ? dash : `${(share * 100).toFixed(1)}%`);
const side = (facing: 1 | -1): string => (facing === 1 ? 'fr' : 'fl');

/** Читаемая сводка: покрытие групп, исходы отдельно и восстановление аномального эпизода по id/seed. */
export function formatBalanceMarkdown(report: BalanceReport): string {
  const { meta, summary } = report;
  const lines: string[] = [];
  lines.push('# Спарринг-боты: сводка метрик');
  lines.push('');
  lines.push(`- Ревизия: \`${meta.commit}\` · правила \`${meta.rules.kind}@${meta.rules.version}\` · HP ${meta.rules.playerMaxHp}/${meta.rules.workerMaxHp}`);
  lines.push(`- Наблюдение: ${meta.observation.delayMs} мс · решения раз в ${meta.observation.decisionIntervalMs} мс`);
  lines.push(`- Команда: \`${meta.command}\``);
  lines.push(`- План: ${meta.plan.episodes} из ${meta.plan.requested} · seed: ${meta.plan.seeds.join(', ')} · бюджет ${meta.plan.timeoutSeconds} c`);
  const state = meta.complete
    ? 'полная'
    : `НЕПОЛНАЯ (${summary.total.outcomes.timeout} timeout, ${summary.total.outcomes.invalid} invalid) — не production baseline`;
  lines.push(`- Выборка: ${meta.diagnostic ? 'диагностическая, ' : ''}${state}`);
  lines.push('');
  lines.push('## Группы');
  lines.push('');
  lines.push('| группа | эпизоды | win | loss | draw | timeout | invalid | метрики | акт. c | длительность min/med/p90/max | удары игрока (/c) | удары Рабочего (/c) | блоки игр/Раб | пробития guard | stun игр/Раб | down игр/Раб | приёмы | макс. повтор |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const groupCell = (key: GroupKey): string =>
    `${key.policy} · ${key.difficulty} · ${side(key.facing)} · ${key.category}`;
  const row = (key: GroupKey | null, group: GroupSummary): string => {
    const duration = group.duration
      ? `${fixed(group.duration.min)}/${fixed(group.duration.median)}/${fixed(group.duration.p90)}/${fixed(group.duration.max)}`
      : dash;
    const attacks = group.attacks.total === null ? dash : `${group.attacks.distinctKinds.length} видов/${group.attacks.total}`;
    return [
      key ? groupCell(key) : 'все',
      String(group.episodes),
      String(group.outcomes.win), String(group.outcomes.loss), String(group.outcomes.draw),
      String(group.outcomes.timeout), String(group.outcomes.invalid),
      String(group.metricEpisodes),
      fixed(group.activeSeconds), duration,
      `${fixed(group.hits.player)} (${fixed(group.hits.playerPerActiveSecond)})`,
      `${fixed(group.hits.worker)} (${fixed(group.hits.workerPerActiveSecond)})`,
      `${fixed(group.blocks.player)}/${fixed(group.blocks.worker)}`,
      fixed(group.guardBreaks.player),
      `${percent(group.stun.playerShare)}/${percent(group.stun.workerShare)}`,
      `${percent(group.down.playerShare)}/${percent(group.down.workerShare)}`,
      attacks,
      group.longestRepeat ? `${group.longestRepeat.kind}×${group.longestRepeat.length}` : dash,
    ].join(' | ');
  };
  lines.push(`| ${row(null, summary.total)} |`);
  for (const group of summary.groups) lines.push(`| ${row(group, group.summary)} |`);
  lines.push('');
  lines.push('## Эпизоды');
  lines.push('');
  lines.push('| id | политика | сложность | сторона | seed | исход | причина | терминал | акт. c | HP игрок | HP Рабочий | wall мс | нарушения |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const episode of report.episodes) {
    const terminal = episode.terminal ? `${episode.terminal.phase}${episode.terminal.reason ? `/${episode.terminal.reason}` : ''} @${fixed(episode.terminal.at)}` : dash;
    lines.push(`| ${[
      episode.id, episode.policy, episode.difficulty, side(episode.facing), String(episode.seed),
      episode.outcome, episode.outcomeReason ?? dash, terminal,
      fixed(episode.activeFightingSeconds),
      episode.hp ? `${fixed(episode.hp.playerStart)}→${fixed(episode.hp.playerFinal)}` : dash,
      episode.hp ? `${fixed(episode.hp.workerStart)}→${fixed(episode.hp.workerFinal)}` : dash,
      episode.wallMs === null ? dash : String(episode.wallMs),
      episode.violations.length ? episode.violations.map(violation => violation.code).join(',') : dash,
    ].join(' | ')} |`);
  }
  lines.push('');
  return lines.join('\n');
}
