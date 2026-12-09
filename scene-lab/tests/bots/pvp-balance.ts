/**
 * Сбор и сводка PvP-эпизодов: детерминированный план состав × пара стратегий ×
 * расположение × seed и чистая агрегация готовых эпизодов поверх production
 * `PvPRound`. Сбор эпизода отделён от агрегации: `summarizePvPEpisodes`
 * работает только с записями и не запускает модель. Инструмент — измерение,
 * а не балансировка: без порогов win-rate и без автотюнинга. Отсутствие
 * данных остаётся отсутствием (null), а не нулём.
 *
 * Сравнение мест (p1 против p2) одинаковых бойцов — отдельная агрегация
 * (`seatSplit`); сравнение Боксёр/Рабочий живёт в обычных группах составов.
 */
import { percentile } from '../../scripts/perf/stats.ts';
import { combatData, WORKER_ATTACK_IDS } from '../../src/fight/combat-data.ts';
import { characterHp } from '../../src/fight/character.ts';
import type { CharacterId, Seat } from '../../src/fight/types.ts';
import type { RoundMatchup } from '../../src/fight/pvp.ts';
import { SEAT_SEED_OFFSET, STEP, categoryOf, type PvPArrangement, type PvPStats, type PvPTrace, type PvPTraceContact, type PvPResult, type PvPSeatMetrics } from './pvp.ts';
import { currentCommit } from './report.ts';
import type { SparringPolicyId } from './sparring.ts';

export const PVP_MATCHUPS: readonly RoundMatchup[] = [
  { p1: 'boxer', p2: 'boxer' },
  { p1: 'boxer', p2: 'worker' },
  { p1: 'worker', p2: 'boxer' },
  { p1: 'worker', p2: 'worker' },
];
export const PVP_ARRANGEMENTS: readonly PvPArrangement[] = ['p1-left', 'p1-right'];
export const PVP_STRATEGIES: readonly SparringPolicyId[] = ['idle', 'jab-pressure', 'guard', 'mixed', 'combo', 'whiff-punish'];
export const PVP_OUTCOMES: readonly PvPOutcome[] = ['p1', 'p2', 'draw', 'timeout', 'invalid'];

export type PvPOutcome = 'p1' | 'p2' | 'draw' | 'timeout' | 'invalid';
export interface StrategyPair { p1: SparringPolicyId; p2: SparringPolicyId }

/**
 * Штатный план baseline-сбора (#288, #308): однотипные стратегии, обе
 * перестановки перекрёстной пары давления/защиты и обе перестановки пары
 * «давление/промах→ответ». Строка — аргумент `--pairings`.
 */
export const PVP_BASELINE_PAIRINGS: readonly string[] = [
  'jab-pressure+jab-pressure', 'guard+guard', 'mixed+mixed', 'combo+combo',
  'jab-pressure+guard', 'guard+jab-pressure',
  'jab-pressure+whiff-punish', 'whiff-punish+jab-pressure',
];

/** Коды Судьи, означающие «бюджет закончился без результата», а не сломанный прогон. */
const BUDGET_CODES: ReadonlySet<string> = new Set(['missing-result', 'timeout', 'budget']);

const matchupKey = (matchup: RoundMatchup): string => `${matchup.p1[0]}${matchup.p2[0]}`;
const pairKey = (pair: StrategyPair): string => `${pair.p1}+${pair.p2}`;

export function parseMatchups(raw: string): RoundMatchup[] {
  const byKey = new Map(PVP_MATCHUPS.map(matchup => [matchupKey(matchup), matchup]));
  return parseList(raw, [...byKey.keys()], '--matchups').map(key => byKey.get(key)!);
}

export function parseArrangements(raw: string): PvPArrangement[] {
  return parseList(raw, [...PVP_ARRANGEMENTS], '--arrangements') as PvPArrangement[];
}

export function parsePairings(raw: string): StrategyPair[] {
  const parts = raw.split(',').map(part => part.trim()).filter(part => part.length > 0);
  if (!parts.length) throw new Error('--pairings must list at least one p1+p2 pair');
  const pairs: StrategyPair[] = [];
  for (const part of parts) {
    const halves = part.split('+').map(half => half.trim());
    if (halves.length !== 2) throw new Error(`--pairings: "${part}" is not a p1+p2 strategy pair`);
    for (const half of halves) {
      if (!PVP_STRATEGIES.includes(half as SparringPolicyId)) {
        throw new Error(`--pairings: unknown strategy "${half}", allowed: ${PVP_STRATEGIES.join(', ')}`);
      }
    }
    const pair = { p1: halves[0] as SparringPolicyId, p2: halves[1] as SparringPolicyId };
    if (pairs.some(existing => pairKey(existing) === pairKey(pair))) {
      throw new Error(`--pairings: duplicate pair "${part}"`);
    }
    pairs.push(pair);
  }
  return pairs;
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

function parseList(raw: string, allowed: readonly string[], flag: string): string[] {
  const parts = raw.split(',').map(part => part.trim()).filter(part => part.length > 0);
  if (!parts.length) throw new Error(`${flag} must list at least one of: ${allowed.join(', ')}`);
  const values: string[] = [];
  for (const part of parts) {
    if (!allowed.includes(part)) throw new Error(`${flag}: unknown value "${part}", allowed: ${allowed.join(', ')}`);
    if (values.includes(part)) throw new Error(`${flag}: duplicate value "${part}"`);
    values.push(part);
  }
  return values;
}

export interface PvPEpisodeRules {
  kind: string;
  version: number;
  p1Character: CharacterId;
  p2Character: CharacterId;
  p1MaxHp: number;
  p2MaxHp: number;
}

export interface EpisodeHp {
  p1Start: number;
  p1Final: number;
  p2Start: number;
  p2Final: number;
  p1Dealt: number;
  p2Dealt: number;
}

export interface EpisodeMetrics {
  p1: CompactSeatMetrics;
  p2: CompactSeatMetrics;
  firstContactSeconds: number | null;
  averageDistance: number;
  wallSamples: number;
  clodsLaunched: number;
}

/** The transient accumulator is stripped; only durable per-seat numbers travel in the record. */
type CompactSeatMetrics = Omit<PvPSeatMetrics, 'unansweredSeconds'>;

const compactSeat = (metrics: PvPSeatMetrics): CompactSeatMetrics => ({
  hits: metrics.hits,
  blocks: metrics.blocks,
  guardBreaks: metrics.guardBreaks,
  misses: metrics.misses,
  stunSeconds: metrics.stunSeconds,
  downSeconds: metrics.downSeconds,
  maxUnansweredSeconds: metrics.maxUnansweredSeconds,
  knockdowns: metrics.knockdowns,
  wakeups: metrics.wakeups,
  transfers: metrics.transfers,
  maxCombo: metrics.maxCombo,
  clodContacts: metrics.clodContacts,
  actionsByKind: { ...metrics.actionsByKind },
  longestRepeat: metrics.longestRepeat ? { ...metrics.longestRepeat } : null,
  guardMin: metrics.guardMin,
});

/** Компактная запись одного эпизода: provenance + исход + метрики, без трассы. */
export interface PvPEpisode {
  id: string;
  commit: string;
  rules: PvPEpisodeRules;
  matchup: RoundMatchup;
  arrangement: PvPArrangement;
  pair: StrategyPair;
  seed: number;
  observation: { delayMs: number; decisionIntervalMs: number; seatSeedOffset: number };
  category: 'natural' | 'fixture';
  outcome: PvPOutcome;
  outcomeReason: string | null;
  terminal: { phase: string; winner: Seat | null; reason: 'ko' | 'time'; at: number } | null;
  activeFightingSeconds: number | null;
  countdownSeconds: number | null;
  wallMs: number | null;
  hp: EpisodeHp | null;
  metrics: EpisodeMetrics | null;
  violations: Array<{ code: string; message: string }>;
}

/** Точка плана: состав × пара стратегий × расположение × seed с бюджетом модельных секунд. */
export interface PvPPlanEntry {
  id: string;
  matchup: RoundMatchup;
  pair: StrategyPair;
  arrangement: PvPArrangement;
  seed: number;
  timeoutSeconds: number;
}

export interface PvPPlanSpec {
  matchups: readonly RoundMatchup[];
  pairings: readonly StrategyPair[];
  arrangements: readonly PvPArrangement[];
  seeds: readonly number[];
  timeoutSeconds: number;
  /** Детерминированная отсечка плана до первых N точек; без неё план полный. */
  maxEpisodes?: number;
}

export function catalogPvPRules(): PvPEpisodeRules {
  return {
    kind: combatData.kind,
    version: combatData.version,
    p1Character: 'boxer',
    p2Character: 'boxer',
    p1MaxHp: characterHp('boxer'),
    p2MaxHp: characterHp('boxer'),
  };
}

export function episodeRules(matchup: RoundMatchup): PvPEpisodeRules {
  return {
    kind: combatData.kind,
    version: combatData.version,
    p1Character: matchup.p1,
    p2Character: matchup.p2,
    p1MaxHp: characterHp(matchup.p1),
    p2MaxHp: characterHp(matchup.p2),
  };
}

function outcomeOf(stats: PvPStats | null, violations: Array<{ code: string; message: string }>): {
  outcome: PvPOutcome;
  outcomeReason: string | null;
} {
  const hard = violations.filter(violation => !BUDGET_CODES.has(violation.code));
  if (hard.length) return { outcome: 'invalid', outcomeReason: `${hard[0]!.code}: ${hard[0]!.message}` };
  if (violations.length) return { outcome: 'timeout', outcomeReason: `${violations[0]!.code}: ${violations[0]!.message}` };
  if (!stats) return { outcome: 'invalid', outcomeReason: 'missing pvp stats' };
  if (!stats.terminal) return { outcome: 'timeout', outcomeReason: 'no round result within the model budget' };
  const winner = stats.terminal.winner;
  if (winner === 'p1' || winner === 'p2') return { outcome: winner, outcomeReason: null };
  return { outcome: 'draw', outcomeReason: null };
}

/** Компактная запись результата прогона: только provenance и метрики, без трассы. */
export function collectEpisode(result: PvPResult, entry: PvPPlanEntry, commit: string = currentCommit()): PvPEpisode {
  const stats: PvPStats | null = result.pvp ?? null;
  const violations = result.violations.map(violation => ({ code: violation.code, message: violation.message }));
  const { outcome, outcomeReason } = outcomeOf(stats, violations);
  return {
    id: entry.id,
    commit,
    rules: episodeRules(entry.matchup),
    matchup: entry.matchup,
    arrangement: entry.arrangement,
    pair: entry.pair,
    seed: entry.seed,
    observation: {
      delayMs: stats?.observation.delayMs ?? 150,
      decisionIntervalMs: stats?.observation.decisionIntervalMs ?? 100,
      seatSeedOffset: SEAT_SEED_OFFSET,
    },
    category: result.category,
    outcome,
    outcomeReason,
    terminal: stats?.terminal ? { ...stats.terminal } : null,
    activeFightingSeconds: stats?.activeFightingSeconds ?? null,
    countdownSeconds: stats?.countdownSeconds ?? null,
    wallMs: result.wallMs,
    hp: stats ? {
      p1Start: stats.start.p1Hp,
      p1Final: result.trace.result.p1Hp,
      p2Start: stats.start.p2Hp,
      p2Final: result.trace.result.p2Hp,
      p1Dealt: stats.start.p2Hp - result.trace.result.p2Hp,
      p2Dealt: stats.start.p1Hp - result.trace.result.p1Hp,
    } : null,
    metrics: stats ? {
      p1: compactSeat(stats.seats.p1),
      p2: compactSeat(stats.seats.p2),
      firstContactSeconds: stats.firstContactSeconds,
      averageDistance: stats.distance.average,
      wallSamples: stats.wallSamples,
      clodsLaunched: stats.clodsLaunched,
    } : null,
    violations,
  };
}

function fail(message: string): never {
  throw new Error(`pvp sample: ${message}`);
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

const isCharacter = (value: unknown): value is CharacterId => value === 'boxer' || value === 'worker';
const isSeatOrNull = (value: unknown): value is Seat | null => value === null || value === 'p1' || value === 'p2';

/**
 * Производственный контракт финала (#416): финальная фаза — исход раунда
 * `win|loss|draw` из `Phase`, причина финала — `ko|time` из `Ending`
 * (`src/fight/round.ts`: ko при обнулении HP, иначе time), время — конечное
 * неотрицательное число (`fight.time` стартует с нуля и только растёт).
 * Фаза и победитель согласуются, как их доносит `PvPRound.outcome()`:
 * win→p1, loss→p2, draw→null.
 */
const TERMINAL_PHASE_WINNER: Readonly<Record<string, Seat | null>> = { win: 'p1', loss: 'p2', draw: null };

/**
 * Контракт самого terminal: фаза исхода, причина финала и допустимое время
 * (#416). Причина time достижима только истечением таймера (#437): с двумя
 * живыми бойцами `RoundLifecycle.finish` вызывается лишь при `remaining === 0`,
 * а часы `fight.time` идут вровень с таймером (оба шагают одной `dt` и вместе
 * заморожены в hitstop), поэтому время time-финала совпадает с длительностью
 * раунда каталога `round.seconds` с допуском в один шаг симуляции.
 */
function terminalContractDefect(episode: PvPEpisode): string | null {
  if (episode.terminal === null) return null;
  const terminal = episode.terminal;
  if (typeof terminal.phase !== 'string' || !Object.hasOwn(TERMINAL_PHASE_WINNER, terminal.phase)) {
    return `terminal.phase ${JSON.stringify(terminal.phase)} is not a final outcome phase (win|loss|draw)`;
  }
  if (terminal.reason !== 'ko' && terminal.reason !== 'time') {
    return `terminal.reason ${JSON.stringify(terminal.reason)} is not a final reason (ko|time)`;
  }
  if (typeof terminal.at !== 'number' || !Number.isFinite(terminal.at) || terminal.at < 0) {
    return `terminal.at ${JSON.stringify(terminal.at)} is not a non-negative number`;
  }
  if (terminal.reason === 'time' && Math.abs(terminal.at - combatData.round.seconds) > STEP + 1e-9) {
    return `terminal.at ${terminal.at} does not match the round duration ${combatData.round.seconds}s for reason "time"`;
  }
  if (terminal.winner !== TERMINAL_PHASE_WINNER[terminal.phase]) {
    return `terminal.phase "${terminal.phase}" contradicts the terminal winner "${terminal.winner ?? 'null'}"`;
  }
  return null;
}

/**
 * Финальный исход обязан сходиться с донесённым финалом (#392): победа места —
 * с тем же победителем в terminal, ничья — с финалом без победителя. Сборщик
 * выводит исход из terminal, поэтому расхождение — повреждённая запись, а не
 * данные прогона. Тайм-аут утверждает «результата в бюджете нет» (#429),
 * поэтому донесённый terminal противоречит ему. invalid остаётся штатной
 * неполнотой: нарушения судьи возможны и в доигранном раунде, поэтому при
 * таком исходе финал не сверяется.
 */
function outcomeTerminalDefect(episode: PvPEpisode): string | null {
  if (episode.outcome === 'invalid') return null;
  if (episode.outcome === 'timeout') {
    if (episode.terminal !== null) {
      return 'outcome "timeout" claims no round result but carries a terminal state';
    }
    return null;
  }
  if (episode.terminal === null) {
    return `outcome "${episode.outcome}" claims a final result without a terminal state`;
  }
  const expectedWinner = episode.outcome === 'draw' ? null : episode.outcome;
  if (episode.terminal.winner !== expectedWinner) {
    return `outcome "${episode.outcome}" contradicts the terminal winner "${episode.terminal.winner ?? 'null'}"`;
  }
  return null;
}

/**
 * Причина финала и исход обязаны быть достижимы из конечных HP произведённого
 * раунда (#429). Производство (`RoundLifecycle.finish`): причина ko — только
 * при обнулённом HP одного из мест, иначе time; исход — по доле HP от
 * максимума каталога. KO при двух положительных HP, выживший проигравший или
 * time при нулевом HP противоречат сыгранному раунду, а не описывают его.
 * timeout не имеет финала, invalid доносит честные HP доигранного раунда,
 * поэтому оба не сверяются.
 */
function finalHpDefect(episode: PvPEpisode): string | null {
  if (episode.outcome === 'timeout' || episode.outcome === 'invalid') return null;
  if (episode.terminal === null || episode.hp === null) return null;
  const { p1Final, p2Final } = episode.hp;
  const hp = `final HP p1 ${p1Final}, p2 ${p2Final}`;
  if (episode.terminal.reason === 'ko') {
    const standing = (winner: Seat): string =>
      `terminal.reason "ko" with winner ${winner} contradicts the ${hp}`;
    if (episode.terminal.winner === 'p1' && !(p1Final > 0 && p2Final === 0)) return standing('p1');
    if (episode.terminal.winner === 'p2' && !(p2Final > 0 && p1Final === 0)) return standing('p2');
    if (episode.terminal.winner === null && !(p1Final === 0 && p2Final === 0)) {
      return `terminal.reason "ko" without a winner contradicts the ${hp}`;
    }
    return null;
  }
  // Производство ставит ko при любом нулевом HP, поэтому time означает двух живых.
  if (p1Final <= 0 || p2Final <= 0) return `terminal.reason "time" contradicts the ${hp}`;
  const p1Share = p1Final / episode.rules.p1MaxHp;
  const p2Share = p2Final / episode.rules.p2MaxHp;
  const shares = `HP shares p1 ${p1Share}, p2 ${p2Share}`;
  if (episode.terminal.winner === 'p1' && !(p1Share > p2Share)) return `outcome "p1" contradicts the ${shares}`;
  if (episode.terminal.winner === 'p2' && !(p2Share > p1Share)) return `outcome "p2" contradicts the ${shares}`;
  if (episode.terminal.winner === null && p1Share !== p2Share) return `outcome "draw" contradicts the ${shares}`;
  return null;
}

/**
 * Финальный исход обязан донести длительность активного боя (#475): она —
 * знаменатель duration-статистики сводки и верхняя граница времени финала,
 * поэтому finished-строка без конечного неотрицательного числа выпадает
 * из замера и проводит неполный baseline как полный. timeout/invalid остаются
 * штатной неполнотой: у диагностической строки измерений может не быть.
 */
function finishedDurationDefect(episode: PvPEpisode): string | null {
  if (episode.outcome === 'timeout' || episode.outcome === 'invalid') return null;
  const value = episode.activeFightingSeconds;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return `activeFightingSeconds ${JSON.stringify(value)} is not a non-negative number for a finished outcome`;
  }
  return null;
}

/** Явная проверка готовой выборки: пустота, дубликаты ID, неизвестные значения, нечисловые числа, согласованность исхода с финалом (#392), контракт terminal с time-финалом у таймера каталога (#416, #437), достижимость финала из HP (#429) и длительность активного боя у финального исхода (#475). */
export function validatePvPEpisodes(episodes: readonly PvPEpisode[]): void {
  if (!episodes.length) fail('sample is empty');
  const seen = new Set<string>();
  for (const episode of episodes) {
    if (!PVP_MATCHUPS.some(matchup => matchupKey(matchup) === matchupKey(episode.matchup))) {
      fail(`episode ${String(episode.id)}: unknown matchup ${JSON.stringify(episode.matchup)}`);
    }
    if (!isCharacter(episode.matchup.p1) || !isCharacter(episode.matchup.p2)) {
      fail(`episode ${String(episode.id)}: matchup characters must be boxer|worker`);
    }
    if (!PVP_ARRANGEMENTS.includes(episode.arrangement)) {
      fail(`episode ${String(episode.id)}: unknown arrangement "${String(episode.arrangement)}"`);
    }
    for (const seat of ['p1', 'p2'] as const) {
      if (!PVP_STRATEGIES.includes(episode.pair[seat])) {
        fail(`episode ${String(episode.id)}: unknown ${seat} strategy "${String(episode.pair[seat])}"`);
      }
    }
    if (!PVP_OUTCOMES.includes(episode.outcome)) {
      fail(`episode ${String(episode.id)}: unknown outcome "${String(episode.outcome)}"`);
    }
    if (episode.category !== 'natural' && episode.category !== 'fixture') {
      fail(`episode ${String(episode.id)}: category must be natural or fixture`);
    }
    if (!Number.isInteger(episode.seed) || episode.seed < 0) {
      fail(`episode ${String(episode.id)}: seed must be a non-negative integer`);
    }
    if (episode.terminal !== null && !isSeatOrNull(episode.terminal.winner)) {
      fail(`episode ${String(episode.id)}: terminal winner must be p1, p2 or null`);
    }
    // Заявленный итог сверяется с финальным состоянием и победителем (#392).
    const terminalDefect = outcomeTerminalDefect(episode);
    if (terminalDefect) fail(`episode ${String(episode.id)}: ${terminalDefect}`);
    // terminal обязан отвечать производственному контракту финала (#416):
    // фаза исхода, причина ko|time, неотрицательное время и их согласованность.
    const contractDefect = terminalContractDefect(episode);
    if (contractDefect) fail(`episode ${String(episode.id)}: ${contractDefect}`);
    // Причина и исход обязаны сходиться с конечными HP раунда (#429):
    // KO только при нулевом HP, время — при двух живых, исход — по доле HP.
    const hpDefect = finalHpDefect(episode);
    if (hpDefect) fail(`episode ${String(episode.id)}: ${hpDefect}`);
    // Финальный исход обязан донести длительность активного боя (#475):
    // finished-строка без конечного неотрицательного числа отвергается.
    const durationDefect = finishedDurationDefect(episode);
    if (durationDefect) fail(`episode ${String(episode.id)}: ${durationDefect}`);
    // Правила записи обязаны совпадать с составом: персонаж и HP каждого места из каталога.
    if (episode.rules.p1Character !== episode.matchup.p1 || episode.rules.p2Character !== episode.matchup.p2) {
      fail(`episode ${String(episode.id)}: rules characters must match the matchup seats`);
    }
    if (episode.rules.p1MaxHp !== characterHp(episode.matchup.p1)
      || episode.rules.p2MaxHp !== characterHp(episode.matchup.p2)) {
      fail(`episode ${String(episode.id)}: rules max HP must come from the catalog per character`);
    }
    if (seen.has(episode.id)) fail(`duplicate episode id ${episode.id}`);
    seen.add(episode.id);
    assertFiniteDeep(episode, `episode ${episode.id}`);
  }
}

/** Разбор готового JSON: повреждённая или неполная запись отвергается явно. */
export function parsePvPEpisodes(value: unknown): PvPEpisode[] {
  if (!Array.isArray(value)) fail('episodes must be an array');
  const episodes: PvPEpisode[] = [];
  for (const [index, entry] of value.entries()) {
    if (!isObject(entry)) fail(`episode #${index} is not an object`);
    for (const key of ['id', 'commit'] as const) {
      const text = entry[key];
      if (typeof text !== 'string' || !text.trim()) fail(`episode #${index}: ${key} must be a non-empty string`);
    }
    for (const key of ['rules', 'matchup', 'pair', 'observation', 'violations', 'arrangement', 'seed', 'category', 'outcome'] as const) {
      if (!(key in entry)) fail(`episode #${index}: missing ${key}`);
    }
    if (!isObject(entry.rules) || !isObject(entry.matchup) || !isObject(entry.pair) || !isObject(entry.observation)) {
      fail(`episode #${index}: rules/matchup/pair/observation must be objects`);
    }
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
    episodes.push(entry as unknown as PvPEpisode);
  }
  validatePvPEpisodes(episodes);
  return episodes;
}

/** Полный Cartesian план без пропусков и дублей; порядок стабилен. */
export function buildPvPPlan(spec: PvPPlanSpec): PvPPlanEntry[] {
  if (!spec.matchups.length || !spec.pairings.length || !spec.arrangements.length || !spec.seeds.length) {
    throw new Error('plan is empty: matchups, pairings, arrangements and seeds must all be non-empty');
  }
  if (!Number.isFinite(spec.timeoutSeconds) || spec.timeoutSeconds <= 0) {
    throw new Error(`--timeout must be a positive number, got ${spec.timeoutSeconds}`);
  }
  for (const matchup of spec.matchups) {
    if (!PVP_MATCHUPS.some(known => matchupKey(known) === matchupKey(matchup))) {
      throw new Error(`unknown matchup ${JSON.stringify(matchup)}`);
    }
  }
  for (const pair of spec.pairings) {
    for (const seat of ['p1', 'p2'] as const) {
      if (!PVP_STRATEGIES.includes(pair[seat])) {
        throw new Error(`unknown strategy "${pair[seat]}", allowed: ${PVP_STRATEGIES.join(', ')}`);
      }
    }
  }
  for (const arrangement of spec.arrangements) {
    if (!PVP_ARRANGEMENTS.includes(arrangement)) throw new Error(`unknown arrangement "${String(arrangement)}"`);
  }
  for (const seed of spec.seeds) {
    if (!Number.isInteger(seed) || seed < 0) throw new Error(`invalid seed ${seed}`);
  }
  if (new Set(spec.pairings.map(pairKey)).size !== spec.pairings.length) throw new Error('duplicate pair in the plan');
  if (new Set(spec.matchups.map(matchupKey)).size !== spec.matchups.length) throw new Error('duplicate matchup in the plan');
  if (new Set(spec.arrangements).size !== spec.arrangements.length) throw new Error('duplicate arrangement in the plan');
  if (new Set(spec.seeds).size !== spec.seeds.length) throw new Error('duplicate seed in the plan');
  if (spec.maxEpisodes !== undefined && (!Number.isInteger(spec.maxEpisodes) || spec.maxEpisodes <= 0)) {
    throw new Error(`--max-episodes must be a positive integer, got ${spec.maxEpisodes}`);
  }
  const entries: PvPPlanEntry[] = [];
  for (const matchup of spec.matchups) {
    for (const pair of spec.pairings) {
      for (const arrangement of spec.arrangements) {
        for (const seed of spec.seeds) {
          entries.push({
            id: `pvp-${matchupKey(matchup)}-${pairKey(pair)}-${arrangement === 'p1-left' ? 'L' : 'R'}-s${seed}`,
            matchup, pair, arrangement, seed, timeoutSeconds: spec.timeoutSeconds,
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

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

export interface PvPGroupSummary {
  /** Знаменатель группы: все эпизоды, включая timeout/invalid. */
  episodes: number;
  outcomes: Record<PvPOutcome, number>;
  /** Знаменатель метрик: эпизоды, донёсшие метрики; суммы покрывают только их. */
  metricEpisodes: number;
  activeSeconds: number | null;
  duration: DurationStats | null;
  hits: { p1: number | null; p2: number | null; p1PerActiveSecond: number | null; p2PerActiveSecond: number | null };
  damage: { p1Median: number | null; p2Median: number | null };
  blocks: { p1: number | null; p2: number | null };
  guardBreaks: { p1: number | null; p2: number | null };
  stun: { p1Share: number | null; p2Share: number | null };
  knockdowns: { p1: number | null; p2: number | null };
  transfers: { p1: number | null; p2: number | null };
  combos: { p1Max: number; p2Max: number };
  longestRepeat: { p1: { kind: string; length: number } | null; p2: { kind: string; length: number } | null };
  maxUnanswered: { p1: number | null; p2: number | null };
  firstContactMedian: number | null;
}

export interface PvPGroupKey {
  category: 'natural' | 'fixture';
  matchup: RoundMatchup;
  pair: StrategyPair;
  arrangement: PvPArrangement;
}

export interface PvPSummary {
  groups: Array<PvPGroupKey & { summary: PvPGroupSummary }>;
  total: PvPGroupSummary;
}

function summarizeGroup(list: readonly PvPEpisode[]): PvPGroupSummary {
  const outcomes: Record<PvPOutcome, number> = { p1: 0, p2: 0, draw: 0, timeout: 0, invalid: 0 };
  for (const episode of list) outcomes[episode.outcome]++;
  const measured = list.filter(episode => episode.metrics !== null && episode.activeFightingSeconds !== null);
  const metric = (pick: (metrics: EpisodeMetrics) => number): number | null =>
    measured.length ? sum(measured.map(episode => pick(episode.metrics!))) : null;
  const share = (pick: (metrics: EpisodeMetrics) => number, denominator: number | null): number | null =>
    denominator !== null && denominator > 0 ? sum(measured.map(episode => pick(episode.metrics!))) / denominator : null;
  const totalActive = measured.length ? sum(measured.map(episode => episode.activeFightingSeconds!)) : null;
  const finished = list.filter(episode => episode.outcome === 'p1' || episode.outcome === 'p2' || episode.outcome === 'draw');
  const combos = { p1Max: 0, p2Max: 0 };
  let repeatP1: { kind: string; length: number } | null = null;
  let repeatP2: { kind: string; length: number } | null = null;
  for (const episode of measured) {
    combos.p1Max = Math.max(combos.p1Max, episode.metrics!.p1.maxCombo);
    combos.p2Max = Math.max(combos.p2Max, episode.metrics!.p2.maxCombo);
    if (episode.metrics!.p1.longestRepeat && (!repeatP1 || episode.metrics!.p1.longestRepeat.length > repeatP1.length)) {
      repeatP1 = { ...episode.metrics!.p1.longestRepeat };
    }
    if (episode.metrics!.p2.longestRepeat && (!repeatP2 || episode.metrics!.p2.longestRepeat.length > repeatP2.length)) {
      repeatP2 = { ...episode.metrics!.p2.longestRepeat };
    }
  }
  const firstContacts = measured.map(episode => episode.metrics!.firstContactSeconds).filter((value): value is number => value !== null);
  return {
    episodes: list.length,
    outcomes,
    metricEpisodes: measured.length,
    activeSeconds: totalActive,
    duration: finished.length ? durationStats(finished.map(episode => episode.activeFightingSeconds!)) : null,
    hits: {
      p1: metric(metrics => metrics.p1.hits),
      p2: metric(metrics => metrics.p2.hits),
      p1PerActiveSecond: share(metrics => metrics.p1.hits, totalActive),
      p2PerActiveSecond: share(metrics => metrics.p2.hits, totalActive),
    },
    damage: {
      p1Median: measured.length ? median(measured.map(episode => episode.hp!.p1Dealt)) : null,
      p2Median: measured.length ? median(measured.map(episode => episode.hp!.p2Dealt)) : null,
    },
    blocks: { p1: metric(metrics => metrics.p1.blocks), p2: metric(metrics => metrics.p2.blocks) },
    guardBreaks: { p1: metric(metrics => metrics.p1.guardBreaks), p2: metric(metrics => metrics.p2.guardBreaks) },
    stun: {
      p1Share: share(metrics => metrics.p1.stunSeconds, totalActive),
      p2Share: share(metrics => metrics.p2.stunSeconds, totalActive),
    },
    knockdowns: { p1: metric(metrics => metrics.p1.knockdowns), p2: metric(metrics => metrics.p2.knockdowns) },
    transfers: { p1: metric(metrics => metrics.p1.transfers), p2: metric(metrics => metrics.p2.transfers) },
    combos,
    longestRepeat: { p1: repeatP1, p2: repeatP2 },
    maxUnanswered: {
      p1: measured.length ? Math.max(...measured.map(episode => episode.metrics!.p1.maxUnansweredSeconds)) : null,
      p2: measured.length ? Math.max(...measured.map(episode => episode.metrics!.p2.maxUnansweredSeconds)) : null,
    },
    firstContactMedian: firstContacts.length ? median(firstContacts) : null,
  };
}

/** Сводка по группам состав × пара × расположение (с категорией в ключе, чтобы не смешивать). */
export function summarizePvPEpisodes(episodes: readonly PvPEpisode[]): PvPSummary {
  validatePvPEpisodes(episodes);
  const ordered = [...episodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const groups = new Map<string, PvPGroupKey>();
  for (const episode of ordered) {
    const key = `${episode.category}|${matchupKey(episode.matchup)}|${pairKey(episode.pair)}|${episode.arrangement}`;
    if (!groups.has(key)) {
      groups.set(key, {
        category: episode.category, matchup: episode.matchup,
        pair: episode.pair, arrangement: episode.arrangement,
      });
    }
  }
  const categoryOrder: Record<PvPGroupKey['category'], number> = { natural: 0, fixture: 1 };
  const keys = [...groups.values()].sort((a, b) =>
    categoryOrder[a.category] - categoryOrder[b.category]
    || PVP_MATCHUPS.findIndex(matchup => matchupKey(matchup) === matchupKey(a.matchup))
      - PVP_MATCHUPS.findIndex(matchup => matchupKey(matchup) === matchupKey(b.matchup))
    || pairKey(a.pair).localeCompare(pairKey(b.pair))
    || PVP_ARRANGEMENTS.indexOf(a.arrangement) - PVP_ARRANGEMENTS.indexOf(b.arrangement));
  const sameCell = (key: PvPGroupKey, episode: PvPEpisode): boolean =>
    episode.category === key.category && matchupKey(episode.matchup) === matchupKey(key.matchup)
    && pairKey(episode.pair) === pairKey(key.pair) && episode.arrangement === key.arrangement;
  return {
    groups: keys.map(key => ({
      ...key,
      summary: summarizeGroup(ordered.filter(episode => sameCell(key, episode))),
    })),
    total: summarizeGroup(ordered),
  };
}

export interface SeatSplit {
  /** Одинаковые бойцы, одинаковые стратегии на обоих местах, оба расположения вместе. */
  matchup: RoundMatchup;
  pair: StrategyPair;
  episodes: number;
  p1Wins: number;
  p2Wins: number;
  draws: number;
  /** Только полные (не timeout/invalid) эпизоды попадают в раскладку мест. */
  timeouts: number;
  invalid: number;
}

/**
 * Раскладка исходов по местам для одинаковых бойцов с одинаковыми стратегиями:
 * seat-нейтральность видна как сбалансированные p1/p2 победы. Сравнение
 * Боксёр/Рабочий — это обычные группы составов, не эта агрегация.
 */
export function seatSplits(episodes: readonly PvPEpisode[]): SeatSplit[] {
  const eligible = episodes.filter(episode =>
    episode.matchup.p1 === episode.matchup.p2 && episode.pair.p1 === episode.pair.p2
    && episode.category === 'natural');
  const keys = new Map<string, { matchup: RoundMatchup; pair: StrategyPair }>();
  for (const episode of eligible) {
    keys.set(`${matchupKey(episode.matchup)}|${pairKey(episode.pair)}`,
      { matchup: episode.matchup, pair: episode.pair });
  }
  const splits: SeatSplit[] = [];
  for (const { matchup, pair } of keys.values()) {
    const cell = eligible.filter(episode =>
      matchupKey(episode.matchup) === matchupKey(matchup) && pairKey(episode.pair) === pairKey(pair));
    splits.push({
      matchup, pair,
      episodes: cell.length,
      p1Wins: cell.filter(episode => episode.outcome === 'p1').length,
      p2Wins: cell.filter(episode => episode.outcome === 'p2').length,
      draws: cell.filter(episode => episode.outcome === 'draw').length,
      timeouts: cell.filter(episode => episode.outcome === 'timeout').length,
      invalid: cell.filter(episode => episode.outcome === 'invalid').length,
    });
  }
  return splits.sort((a, b) =>
    matchupKey(a.matchup).localeCompare(matchupKey(b.matchup)) || pairKey(a.pair).localeCompare(pairKey(b.pair)));
}

/** Пересчитанное покрытие заявленной матрицы плана эпизодами отчёта. */
export interface PvPCoverage {
  /** Ячеек в полной матрице плана: произведение осей, без усечения max-episodes. */
  requested: number;
  /** Ячеек, представленных эпизодами. */
  covered: number;
  /** Заявленные, но не донесённые ячейки. */
  missing: string[];
  /** Эпизоды вне заявленной матрицы. */
  foreign: string[];
}

export interface PvPMeta {
  /** Точная команда сбора; восстанавливает план и seed любого эпизода. */
  command: string;
  /** Ревизия сбора; каждая строка обязана нести тот же commit (вне Git — единообразный `unknown`). */
  commit: string;
  rules: PvPEpisodeRules;
  observation: { delayMs: number; decisionIntervalMs: number; seatSeedOffset: number };
  plan: {
    matchups: string[];
    pairings: string[];
    arrangements: PvPArrangement[];
    seeds: number[];
    timeoutSeconds: number;
    requested: number;
    episodes: number;
  };
  /** Диагностический прогон помечен явно и за итоговый baseline не проходит. */
  diagnostic: boolean;
  /** Покрытие заявленной матрицы: пересчитывается при каждой сборке отчёта. */
  coverage: PvPCoverage;
  /**
   * Полный прогон: матрица плана покрыта точно (без пропусков и чужих ячеек,
   * счётчики плана сходятся) и каждый эпизод донёс финальный исход.
   */
  complete: boolean;
}

export interface PvPBalanceReport {
  meta: PvPMeta;
  episodes: PvPEpisode[];
  summary: PvPSummary;
  seats: SeatSplit[];
}

const isFinished = (episode: PvPEpisode): boolean =>
  episode.outcome === 'p1' || episode.outcome === 'p2' || episode.outcome === 'draw';

const matchupByAxis = new Map(PVP_MATCHUPS.map(matchup => [matchupKey(matchup), matchup]));
const pairByAxis = new Map(PVP_STRATEGIES.flatMap(p1 => PVP_STRATEGIES.map(p2 => [pairKey({ p1, p2 }), { p1, p2 } as StrategyPair])));

/**
 * Заявленная матрица из осей `meta.plan`: всегда полная, усечение max-episodes
 * сюда не входит. Неизвестное значение оси — повреждение meta, а не пустая
 * ячейка, поэтому отвергается явно.
 */
function expectedPlanCells(plan: PvPMeta['plan']): PvPPlanEntry[] {
  const matchups = plan.matchups.map(axis => {
    const matchup = matchupByAxis.get(axis);
    if (!matchup) throw new Error(`pvp sample: meta.plan.matchups has unknown value "${axis}"`);
    return matchup;
  });
  const pairings = plan.pairings.map(axis => {
    const pair = pairByAxis.get(axis);
    if (!pair) throw new Error(`pvp sample: meta.plan.pairings has unknown value "${axis}"`);
    return pair;
  });
  const arrangements = plan.arrangements.map(axis => {
    if (!PVP_ARRANGEMENTS.includes(axis)) throw new Error(`pvp sample: meta.plan.arrangements has unknown value "${axis}"`);
    return axis;
  });
  return buildPvPPlan({ matchups, pairings, arrangements, seeds: plan.seeds, timeoutSeconds: plan.timeoutSeconds });
}

/**
 * Отчёт = meta + эпизоды + сводка; полнота пересчитывается, а не принимается
 * на слово. Полный прогон — это точное покрытие заявленной матрицы плана
 * (без пропусков и чужих ячеек, сходящиеся счётчики плана) и финальный исход
 * каждого эпизода. Усечённый параметром план, потерянная или подменённая
 * ячейка и timeout/invalid дают неполный отчёт, а не успех. Эпизод с id
 * ячейки плана обязан нести параметры этой ячейки: seed, состав, стратегии,
 * расположение и категория сверяются с каноническими условиями ячейки
 * (`categoryOf`: natural — только production-старт без переписанной геометрии,
 * зеркальная расстановка и прочие явные условия — fixture). Подмена параметров
 * при прежнем id, включая переклейку категории, — повреждённые данные
 * и отвергается явно. Ревизия каждой строки обязана сходиться с общей
 * ревизией отчёта `meta.commit` (вне Git — единообразный явный `unknown`):
 * смесь ревизий — не один baseline и отвергается с id конфликтных строк.
 * Строка, заявляющая финальный исход, обязана донести согласующийся финал:
 * без terminal или с другим победителем запись повреждена (#392), а
 * timeout/invalid остаются штатной неполной диагностикой. Сам донесённый
 * финал отвечает производственному контракту (#416): фаза — исход раунда
 * win|loss|draw, согласованная с победителем, причина ko|time и конечное
 * неотрицательное время; отказ называет поле и id строки. Продублированные
 * общие условия — режим наблюдения (задержка, интервал решений, смещение
 * seed места) и идентификатор правил (kind/version) — сверяются в каждой
 * строке с `meta`: расходящаяся строка или лживая общая метаинформация
 * означают смешанный прогон и отвергаются с id и полем (#391), тогда как
 * состав и HP правил остаются по-местными и проверяются записью. Причина и
 * исход финала достигаемы из конечных HP строки (#429): ko — только при
 * нулёвом HP, время — при двух живых, исход — по доле HP, тайм-аут не несёт
 * финала, а время финала укладывается в бюджет плана и длительность активного
 * боя с допуском шага симуляции; time-финал, помимо этого, обязан совпадать
 * с таймером раунда каталога (#437).
 */
export function buildPvPReport(
  episodes: readonly PvPEpisode[],
  meta: Omit<PvPMeta, 'complete' | 'coverage'>,
): PvPBalanceReport {
  validatePvPEpisodes(episodes);
  const expected = expectedPlanCells(meta.plan);
  const cellById = new Map(expected.map(entry => [entry.id, entry]));
  const substituted: string[] = [];
  for (const episode of episodes) {
    const cell = cellById.get(episode.id);
    if (!cell) continue; // чужой id ловит coverage.foreign
    const wrong: string[] = [];
    if (episode.seed !== cell.seed) wrong.push(`seed ${episode.seed} does not match the plan cell (seed ${cell.seed})`);
    if (matchupKey(episode.matchup) !== matchupKey(cell.matchup)) {
      wrong.push(`matchup ${matchupKey(episode.matchup)} does not match the plan cell (${matchupKey(cell.matchup)})`);
    }
    if (pairKey(episode.pair) !== pairKey(cell.pair)) {
      wrong.push(`strategies ${pairKey(episode.pair)} do not match the plan cell (${pairKey(cell.pair)})`);
    }
    if (episode.arrangement !== cell.arrangement) {
      wrong.push(`arrangement "${episode.arrangement}" does not match the plan cell ("${cell.arrangement}")`);
    }
    const canonicalCategory = categoryOf({
      matchup: cell.matchup, strategies: cell.pair, seed: cell.seed, arrangement: cell.arrangement,
    });
    if (episode.category !== canonicalCategory) {
      wrong.push(`category "${episode.category}" does not match the plan cell conditions ("${canonicalCategory}")`);
    }
    if (wrong.length) substituted.push(`${episode.id}: ${wrong.join(', ')}`);
  }
  if (substituted.length) fail(`episode parameters contradict the plan cells: ${substituted.join('; ')}`);
  const revised: string[] = [];
  for (const episode of episodes) {
    if (episode.commit !== meta.commit) {
      revised.push(`${episode.id}: commit "${episode.commit}" does not match the report revision ("${meta.commit}")`);
    }
  }
  if (revised.length) fail(`episodes mix revisions and are not one baseline: ${revised.join('; ')}`);
  const mismatched: string[] = [];
  for (const episode of episodes) {
    const wrong: string[] = [];
    for (const field of ['delayMs', 'decisionIntervalMs', 'seatSeedOffset'] as const) {
      if (episode.observation[field] !== meta.observation[field]) {
        wrong.push(`observation.${field} ${episode.observation[field]} does not match the report observation (${meta.observation[field]})`);
      }
    }
    if (episode.rules.kind !== meta.rules.kind) {
      wrong.push(`rules.kind "${episode.rules.kind}" does not match the report rules ("${meta.rules.kind}")`);
    }
    if (episode.rules.version !== meta.rules.version) {
      wrong.push(`rules.version ${episode.rules.version} does not match the report rules (${meta.rules.version})`);
    }
    if (wrong.length) mismatched.push(`${episode.id}: ${wrong.join(', ')}`);
  }
  if (mismatched.length) fail(`episodes contradict the report conditions: ${mismatched.join('; ')}`);
  // Время финала обязано быть достижимо в произведённом раунде (#429): шаг
  // модели укладывается в бюджет плана (цикл ограничен `round(timeout/STEP)`
  // шагами), а часы боя не идут в countdown/ending и заморожены в hitstop,
  // поэтому terminal.at не превышает и длительности активного боя. Допуск —
  // один шаг симуляции на округление предела цикла и ошибку float.
  const budgetBound = meta.plan.timeoutSeconds + STEP;
  const overdues: string[] = [];
  for (const episode of episodes) {
    if (episode.terminal === null) continue;
    if (episode.terminal.at > budgetBound) {
      overdues.push(`${episode.id}: terminal.at ${episode.terminal.at} exceeds the plan budget ${meta.plan.timeoutSeconds}s`);
    }
    if (episode.activeFightingSeconds !== null && episode.terminal.at > episode.activeFightingSeconds + STEP) {
      overdues.push(`${episode.id}: terminal.at ${episode.terminal.at} exceeds the episode fighting duration ${episode.activeFightingSeconds}s`);
    }
  }
  if (overdues.length) fail(`terminal time exceeds the produced round: ${overdues.join('; ')}`);
  const presentIds = new Set(episodes.map(episode => episode.id));
  const missing = expected.filter(entry => !presentIds.has(entry.id)).map(entry => entry.id);
  const foreign = episodes.filter(episode => !cellById.has(episode.id)).map(episode => episode.id);
  const coverage: PvPCoverage = {
    requested: expected.length,
    covered: expected.length - missing.length,
    missing, foreign,
  };
  const planCountsHonest = meta.plan.requested === coverage.requested && meta.plan.episodes === episodes.length;
  const complete = !missing.length && !foreign.length && planCountsHonest && episodes.every(isFinished);
  return {
    meta: { ...meta, coverage, complete },
    episodes: [...episodes],
    summary: summarizePvPEpisodes(episodes),
    seats: seatSplits(episodes),
  };
}

const dash = '—';
const fixed = (value: number | null, digits = 2): string => (value === null ? dash : value.toFixed(digits));
const percent = (share: number | null): string => (share === null ? dash : `${(share * 100).toFixed(1)}%`);
const seatLabel = (arrangement: PvPArrangement): string => (arrangement === 'p1-left' ? 'p1 слева' : 'p1 справа');

/** Читаемая сводка: покрытие групп, исходы по местам и восстановление эпизода по id/seed. */
export function formatPvPMarkdown(report: PvPBalanceReport): string {
  const { meta, summary, seats } = report;
  const lines: string[] = [];
  lines.push('# PvP-боты: сводка метрик');
  lines.push('');
  lines.push(`- Ревизия: \`${meta.commit}\` · правила \`${meta.rules.kind}@${meta.rules.version}\``);
  lines.push(`- Наблюдение: ${meta.observation.delayMs} мс · решения раз в ${meta.observation.decisionIntervalMs} мс · seed места p2 = seed + ${meta.observation.seatSeedOffset}`);
  lines.push(`- Команда: \`${meta.command}\``);
  lines.push(`- План: ${meta.plan.episodes} из ${meta.plan.requested} · составы ${meta.plan.matchups.join(',')} · пары ${meta.plan.pairings.join(', ')} · расположения ${meta.plan.arrangements.join(', ')} · seed: ${meta.plan.seeds.join(', ')} · бюджет ${meta.plan.timeoutSeconds} c`);
  const { coverage } = meta;
  const defects: string[] = [];
  if (coverage.missing.length) defects.push(`нет ячеек: ${coverage.missing.length}`);
  if (coverage.foreign.length) defects.push(`чужих эпизодов: ${coverage.foreign.length}`);
  if (summary.total.outcomes.timeout) defects.push(`${summary.total.outcomes.timeout} timeout`);
  if (summary.total.outcomes.invalid) defects.push(`${summary.total.outcomes.invalid} invalid`);
  const coverageNote = `${coverage.covered}/${coverage.requested} ячеек плана`;
  const state = meta.complete
    ? `полный прогон (${coverageNote}, все исходы финальные)${meta.diagnostic ? ', диагностический запуск' : ''}`
    : `НЕПОЛНАЯ (${coverageNote}${defects.length ? `; ${defects.join(', ')}` : ''}) — диагностическая подвыборка, не production baseline${meta.diagnostic ? ', прогон помечен --diagnostic' : ''}`;
  lines.push(`- Выборка: ${state}`);
  lines.push('');
  lines.push('## Группы');
  lines.push('');
  lines.push('| группа | эпизоды | p1 | p2 | ничья | timeout | invalid | метрики | акт. c | длительность min/med/p90/max | удары p1 (/c) | удары p2 (/c) | урон p1/p2 med | блоки p1/p2 | пробития p1/p2 | stun p1/p2 | нокдауны p1/p2 | переносы p1/p2 | серии p1/p2 | макс. безответ p1/p2, с | первый контакт med, с |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const groupCell = (key: PvPGroupKey): string =>
    `${matchupKey(key.matchup)} (${key.matchup.p1}/${key.matchup.p2}) · ${pairKey(key.pair)} · ${seatLabel(key.arrangement)} · ${key.category}`;
  const repeatCell = (repeat: { kind: string; length: number } | null): string =>
    repeat ? `${repeat.kind}×${repeat.length}` : dash;
  const row = (key: PvPGroupKey | null, group: PvPGroupSummary): string => {
    const duration = group.duration
      ? `${fixed(group.duration.min)}/${fixed(group.duration.median)}/${fixed(group.duration.p90)}/${fixed(group.duration.max)}`
      : dash;
    return [
      key ? groupCell(key) : 'все',
      String(group.episodes),
      String(group.outcomes.p1), String(group.outcomes.p2), String(group.outcomes.draw),
      String(group.outcomes.timeout), String(group.outcomes.invalid),
      String(group.metricEpisodes),
      fixed(group.activeSeconds), duration,
      `${fixed(group.hits.p1)} (${fixed(group.hits.p1PerActiveSecond)})`,
      `${fixed(group.hits.p2)} (${fixed(group.hits.p2PerActiveSecond)})`,
      `${fixed(group.damage.p1Median)}/${fixed(group.damage.p2Median)}`,
      `${fixed(group.blocks.p1)}/${fixed(group.blocks.p2)}`,
      `${fixed(group.guardBreaks.p1)}/${fixed(group.guardBreaks.p2)}`,
      `${percent(group.stun.p1Share)}/${percent(group.stun.p2Share)}`,
      `${fixed(group.knockdowns.p1, 0)}/${fixed(group.knockdowns.p2, 0)}`,
      `${fixed(group.transfers.p1, 0)}/${fixed(group.transfers.p2, 0)}`,
      `${fixed(group.combos.p1Max, 0)}/${fixed(group.combos.p2Max, 0)}`,
      `${repeatCell(group.longestRepeat.p1)} / ${repeatCell(group.longestRepeat.p2)}`,
      `${fixed(group.maxUnanswered.p1)}/${fixed(group.maxUnanswered.p2)}`,
      fixed(group.firstContactMedian),
    ].join(' | ');
  };
  lines.push(`| ${row(null, summary.total)} |`);
  for (const group of summary.groups) lines.push(`| ${row(group, group.summary)} |`);
  if (seats.length) {
    lines.push('');
    lines.push('## Одинаковые бойцы: раскладка по местам');
    lines.push('');
    lines.push('| состав | пара | эпизоды | побед p1 | побед p2 | ничьи | timeout | invalid |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const split of seats) {
      lines.push(`| ${[
        matchupKey(split.matchup), pairKey(split.pair), String(split.episodes),
        String(split.p1Wins), String(split.p2Wins), String(split.draws),
        String(split.timeouts), String(split.invalid),
      ].join(' | ')} |`);
    }
  }
  lines.push('');
  lines.push('## Эпизоды');
  lines.push('');
  lines.push('| id | состав | пара | расположение | seed | исход | причина | терминал | акт. c | HP p1 | HP p2 | wall мс | нарушения |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const episode of report.episodes) {
    const terminal = episode.terminal
      ? `${episode.terminal.phase}/${episode.terminal.reason} @${fixed(episode.terminal.at)} победа: ${episode.terminal.winner ?? 'ничья'}`
      : dash;
    lines.push(`| ${[
      episode.id, matchupKey(episode.matchup), pairKey(episode.pair), seatLabel(episode.arrangement), String(episode.seed),
      episode.outcome, episode.outcomeReason ?? dash, terminal,
      fixed(episode.activeFightingSeconds),
      episode.hp ? `${fixed(episode.hp.p1Start, 0)}→${fixed(episode.hp.p1Final, 0)}` : dash,
      episode.hp ? `${fixed(episode.hp.p2Start, 0)}→${fixed(episode.hp.p2Final, 0)}` : dash,
      episode.wallMs === null ? dash : String(episode.wallMs),
      episode.violations.length ? episode.violations.map(violation => violation.code).join(',') : dash,
    ].join(' | ')} |`);
  }
  lines.push('');
  return lines.join('\n');
}

const mirrorX = (x: number): number => combatData.arena.width - x;
const mirrorTarget = (target: 'player' | 'worker'): 'player' | 'worker' => (target === 'player' ? 'worker' : 'player');
const contactKey = (contact: PvPTraceContact): string =>
  `${contact.type}:${mirrorTarget(contact.target)}:${contact.attack ?? ''}:${contact.strike ?? ''}:${contact.power}`;

/**
 * Две симметрии мест для одинаковых составов:
 * - `mirror` — обмен мест с зеркалированием экрана (новый p1 = зеркало старого
 *   p2). Каталожный старт симметричен относительно центра, поэтому такой
 *   реплей идёт на том же расположении p1-слева: мир = зеркало старого мира с
 *   обменом ролей (позиции зеркально, исходы мест наоборот).
 * - `swap` — обмен мест без зеркалирования (новый p1 = старый p2 на его
 *   позиции, расположение p1-справа): мир = перестановка мест старого мира.
 * В обоих случаях контакты сравниваются как мультимножества одного момента с
 * отражённой целью: порядок событий внутри шага — фиксированный порядок
 * слотов модели, а не свойство места. Возвращает список расхождений.
 */
export function mirrorMismatch(
  origin: PvPTrace,
  mirrored: PvPTrace,
  mode: 'mirror' | 'swap' = 'mirror',
): string[] {
  const mismatches: string[] = [];
  if (origin.contacts.length !== mirrored.contacts.length) {
    mismatches.push(`contacts: ${origin.contacts.length} vs ${mirrored.contacts.length}`);
  }
  const bucketOf = (trace: PvPTrace): Map<string, string[]> => {
    const buckets = new Map<string, string[]>();
    for (const contact of trace.contacts) {
      const time = contact.time.toFixed(6);
      const bucket = buckets.get(time) ?? [];
      bucket.push(contactKey(contact));
      buckets.set(time, bucket);
    }
    for (const bucket of buckets.values()) bucket.sort();
    return buckets;
  };
  const a = bucketOf(origin), b = bucketOf(mirrored);
  for (const [time, keys] of a) {
    const otherKeys = b.get(time);
    if (!otherKeys) { mismatches.push(`contacts @${time}: missing in the mirrored trace`); continue; }
    if (keys.join('|') !== otherKeys.join('|')) {
      mismatches.push(`contacts @${time}: [${keys.join(', ')}] vs [${otherKeys.join(', ')}]`);
    }
  }
  for (const [time] of b) {
    if (!a.has(time)) mismatches.push(`contacts @${time}: missing in the origin trace`);
  }
  const ra = origin.result, rb = mirrored.result;
  const hpSame = ra.p1Hp === rb.p2Hp && ra.p2Hp === rb.p1Hp;
  if (!hpSame) mismatches.push(`hp: origin ${ra.p1Hp}/${ra.p2Hp} vs mirrored ${rb.p1Hp}/${rb.p2Hp}`);
  if (Math.abs(ra.time - rb.time) > 1e-6) mismatches.push(`time: ${ra.time} vs ${rb.time}`);
  if (ra.steps !== rb.steps) mismatches.push(`steps: ${ra.steps} vs ${rb.steps}`);
  const p1Expected = mode === 'mirror' ? mirrorX(ra.p2X) : ra.p2X;
  const p2Expected = mode === 'mirror' ? mirrorX(ra.p1X) : ra.p1X;
  const xSame = Math.abs(rb.p1X - p1Expected) < 1e-6 && Math.abs(rb.p2X - p2Expected) < 1e-6;
  if (!xSame) {
    mismatches.push(`positions: expected ${p1Expected}/${p2Expected}, got ${rb.p1X}/${rb.p2X}`);
  }
  const phaseMirror = (phase: string): string => phase === 'win' ? 'loss' : phase === 'loss' ? 'win' : phase;
  if (phaseMirror(ra.phase) !== rb.phase) mismatches.push(`phase: ${ra.phase} vs mirrored ${rb.phase}`);
  return mismatches;
}

/** Kinds a worker character may produce; used by the character/seat separation checks. */
export const WORKER_KINDS: readonly string[] = [...WORKER_ATTACK_IDS];
