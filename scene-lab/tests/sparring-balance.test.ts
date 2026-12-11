/**
 * Проверки инструмента сводки спарринга: чистая агрегация на независимо
 * заданных эпизодах, явные отказы на пустых/повреждённых данных, план
 * policy × difficulty × facing × seed и ограниченный smoke существующего
 * runner через collectEpisode и CLI.
 *
 * Запуск: `node --test tests/sparring-balance.test.ts` (входит в `npm test`).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runScenario } from './bots/technician.ts';
import { sparringScenario } from './bots/sparring.ts';
import {
  buildBalanceReport, buildPlan, collectEpisode, formatBalanceMarkdown, median,
  parseDifficulties, parseEpisodes, parseFacings, parsePolicies, parseSeeds,
  summarizeEpisodes, validateEpisodes,
  type BalanceMeta, type SparringEpisode, type SparringSummary,
} from './bots/sparring-balance.ts';
import type { SparringMetrics } from './bots/sparring.ts';
import { combatData } from '../src/fight/combat-data.ts';

let sequence = 0;

function metrics(overrides: Partial<SparringMetrics> = {}): SparringMetrics {
  return {
    playerHits: 3, workerHits: 5, playerBlocks: 2, workerBlocks: 4, playerBreaks: 1, workerBreaks: 0,
    playerStunSeconds: 1.5, workerStunSeconds: 2.5, playerDownSeconds: .5, workerDownSeconds: 1.5,
    knockdowns: 1, wakeups: 1, transfers: 0,
    distanceSum: 1000, distanceSamples: 100, averageDistance: 10, minDistance: 4, maxDistance: 20,
    wallSamples: 0, maxCombo: 3, idleSeconds: 2,
    playerGuardMin: 30, playerGuardMaxAfterBreak: 80,
    actionsByKind: { jab: 6, heavy: 2 }, actionsByWorkerStage: { 'stage-1': 8 }, contactsByWorkerStage: { 'stage-1': 8 },
    workerStages: [1], longestRepeat: { kind: 'jab', length: 2 }, firstContactSeconds: null,
    ...overrides,
  };
}

/** Независимо заданная запись эпизода, не полученная от проверяемого runner. */
function episode(overrides: Partial<SparringEpisode> = {}): SparringEpisode {
  sequence += 1;
  return {
    id: `hand-${String(sequence).padStart(3, '0')}`,
    commit: '9c612ee',
    rules: { kind: 'mu-boxer-combat', version: 1, difficulty: 'street', playerMaxHp: 200, workerMaxHp: 240 },
    policy: 'mixed', difficulty: 'street', facing: 1, seed: 11,
    observation: { delayMs: 150, decisionIntervalMs: 100 },
    category: 'natural',
    outcome: 'win', outcomeReason: null,
    terminal: { phase: 'win', reason: 'ko', at: 20 },
    activeFightingSeconds: 20, countdownSeconds: 1.7, wallMs: 50,
    hp: {
      playerStart: 200, playerFinal: 150, workerStart: 240, workerFinal: 0,
      playerDamageDealt: 240, workerDamageDealt: 50,
    },
    metrics: metrics(),
    violations: [],
    ...overrides,
  };
}

test('medians handle odd and even samples and p90 follows the shared rank rule', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  const sample = Array.from({ length: 10 }, (_, index) =>
    episode({ activeFightingSeconds: 10 + index, terminal: { phase: 'win', reason: 'ko', at: 10 + index }, metrics: null }));
  const summary = summarizeEpisodes(sample);
  assert.deepEqual(summary.total.duration, { count: 10, min: 10, median: 14.5, p90: 18, max: 19 });
});

test('aggregation groups by category, policy, difficulty and facing with explicit denominators', () => {
  const sample = [
    episode({ id: 'a-win', policy: 'mixed', difficulty: 'street', facing: 1, outcome: 'win', activeFightingSeconds: 10 }),
    episode({ id: 'a-loss', policy: 'mixed', difficulty: 'street', facing: 1, outcome: 'loss', terminal: { phase: 'loss', reason: 'ko', at: 30 }, activeFightingSeconds: 30 }),
    episode({ id: 'a-timeout', policy: 'mixed', difficulty: 'street', facing: 1, outcome: 'timeout', outcomeReason: 'missing-result: no terminal result', terminal: null, activeFightingSeconds: 100 }),
    episode({ id: 'b-draw', policy: 'guard', difficulty: 'warmup', facing: -1, outcome: 'draw', terminal: { phase: 'draw', reason: 'time', at: 20 } }),
    episode({ id: 'a-fixture', policy: 'mixed', difficulty: 'street', facing: 1, outcome: 'loss', terminal: { phase: 'loss', reason: 'ko', at: 20 }, category: 'fixture' }),
  ];
  const summary = summarizeEpisodes(sample);
  assert.deepEqual(summary.groups.map(group => `${group.policy}/${group.difficulty}/${group.facing}/${group.category}`), [
    'guard/warmup/-1/natural', 'mixed/street/1/natural', 'mixed/street/1/fixture',
  ]);
  const natural = summary.groups.find(group => group.policy === 'mixed' && group.category === 'natural')!.summary;
  assert.equal(natural.episodes, 3);
  assert.deepEqual(natural.outcomes, { win: 1, loss: 1, draw: 0, timeout: 1, invalid: 0 });
  // Тайм-аут донёс метрики: он в знаменателе метрик, но не в длительности боя.
  assert.equal(natural.metricEpisodes, 3);
  assert.equal(natural.activeSeconds, 140);
  assert.equal(natural.duration!.count, 2);
  assert.equal(natural.duration!.min, 10);
  assert.equal(natural.duration!.max, 30);
  assert.equal(summary.total.episodes, 5);
  assert.deepEqual(summary.total.outcomes, { win: 1, loss: 2, draw: 1, timeout: 1, invalid: 0 });
});

test('missing metrics stay missing: invalid episodes never turn into zero contacts', () => {
  const broken = episode({
    id: 'broken', outcome: 'invalid', outcomeReason: 'load-error: bad fixture',
    metrics: null, hp: null, activeFightingSeconds: null, countdownSeconds: null,
    terminal: null, violations: [{ code: 'load-error', message: 'bad fixture' }],
  });
  const summary = summarizeEpisodes([broken]);
  assert.equal(summary.total.episodes, 1);
  assert.equal(summary.total.metricEpisodes, 0);
  assert.equal(summary.total.outcomes.invalid, 1);
  assert.equal(summary.total.hits.player, null);
  assert.equal(summary.total.hits.playerPerActiveSecond, null);
  assert.equal(summary.total.activeSeconds, null);
  assert.equal(summary.total.duration, null);
  // В смешанной группе суммы покрывают только измеренные эпизоды, знаменатель виден.
  const mixed = summarizeEpisodes([broken, episode({ id: 'ok', activeFightingSeconds: 10 })]);
  assert.equal(mixed.total.metricEpisodes, 1);
  assert.equal(mixed.total.hits.player, 3);
  assert.equal(mixed.total.outcomes.invalid, 1);
});

test('shares divide by the recorded active seconds denominator, kinds union and repeats maximize', () => {
  const sample = [
    episode({ id: 's1', activeFightingSeconds: 10, metrics: metrics({ playerStunSeconds: 1, playerHits: 2, actionsByKind: { jab: 4 }, longestRepeat: { kind: 'jab', length: 3 } }) }),
    episode({ id: 's2', activeFightingSeconds: 30, metrics: metrics({ playerStunSeconds: 2, playerHits: 4, actionsByKind: { heavy: 5 }, longestRepeat: { kind: 'heavy', length: 2 } }) }),
  ];
  const total = summarizeEpisodes(sample).total;
  assert.equal(total.stun.playerShare, 3 / 40);
  assert.equal(total.hits.playerPerActiveSecond, 6 / 40);
  assert.deepEqual(total.attacks.distinctKinds, ['heavy', 'jab']);
  assert.equal(total.attacks.total, 9);
  assert.deepEqual(total.longestRepeat, { kind: 'jab', length: 3 });
  // Нулевой знаменатель — отсутствие доли, а не ноль процентов.
  const zero = summarizeEpisodes([episode({ id: 'zero', activeFightingSeconds: 0 })]).total;
  assert.equal(zero.activeSeconds, 0);
  assert.equal(zero.stun.playerShare, null);
});

test('damaged samples are rejected explicitly: duplicates, unknown values and non-finite numbers', () => {
  const sample = [episode({ id: 'x' })];
  assert.throws(() => validateEpisodes([]), /sample is empty/);
  assert.throws(() => validateEpisodes([episode({ id: 'x' }), episode({ id: 'x', seed: 12 })]), /duplicate episode id x/);
  assert.throws(() => validateEpisodes([episode({ policy: 'sniper' as never })]), /unknown policy "sniper"/);
  assert.throws(() => validateEpisodes([episode({ outcome: 'flawless' as never })]), /unknown outcome "flawless"/);
  assert.throws(() => validateEpisodes([episode({ facing: 0 as never })]), /facing must be 1 or -1/);
  assert.throws(() => validateEpisodes([episode({ seed: 1.5 })]), /seed must be a non-negative integer/);
  // NaN у финального исхода сообщает более точную причину (#483); общий
  // конечный guard остаётся для timeout/invalid-строк и вложенных метрик.
  assert.throws(() => validateEpisodes([episode({ activeFightingSeconds: Number.NaN })]), /activeFightingSeconds null is not a non-negative number for a finished outcome/);
  assert.throws(() => validateEpisodes([episode({ outcome: 'timeout', outcomeReason: 'no terminal result within the model budget', terminal: null, activeFightingSeconds: Number.NaN })]), /must be finite/);
  assert.throws(() => validateEpisodes([episode({ metrics: metrics({ playerHits: Number.POSITIVE_INFINITY }) })]), /must be finite/);
  assert.throws(() => parseEpisodes({}), /episodes must be an array/);
  assert.throws(() => parseEpisodes([{}]), /must be a non-empty string/);
  const stripped = structuredClone(sample) as unknown[];
  delete (stripped[0] as Record<string, unknown>).metrics;
  assert.throws(() => parseEpisodes(stripped), /missing metrics \(use null, not absence\)/);
  const parsed = parseEpisodes(JSON.parse(JSON.stringify(sample)));
  assert.deepEqual(parsed, sample);
});

test('a finished episode must carry a finite non-negative active duration (#483)', () => {
  // win/loss/draw без конечного неотрицательного числа — повреждённые данные:
  // строка выпадала из замера, а отчёт проходил как полный baseline.
  for (const outcome of ['win', 'loss', 'draw'] as const) {
    const erased = [episode({ id: `d-${outcome}`, outcome })];
    erased[0]!.activeFightingSeconds = null;
    assert.throws(() => validateEpisodes(erased),
      new RegExp(`episode d-${outcome}: activeFightingSeconds null is not a non-negative number for a finished outcome`));
    assert.throws(() => parseEpisodes(JSON.parse(JSON.stringify(erased))),
      new RegExp(`episode d-${outcome}: activeFightingSeconds null is not a non-negative number`));
    const stringy = [episode({ id: `d-${outcome}`, outcome })];
    stringy[0]!.activeFightingSeconds = '34' as unknown as number;
    assert.throws(() => validateEpisodes(stringy), /activeFightingSeconds "34" is not a non-negative number/);
    const negative = [episode({ id: `d-${outcome}`, outcome })];
    negative[0]!.activeFightingSeconds = -1;
    assert.throws(() => validateEpisodes(negative), /activeFightingSeconds -1 is not a non-negative number/);
  }

  // Честная диагностическая неполнота сохранена: timeout и invalid без
  // измерений — валидные строки неполного отчёта, а не повреждённые данные.
  const incomplete = [
    episode({
      id: 'd-timeout', outcome: 'timeout', outcomeReason: 'no terminal result within the model budget',
      terminal: null, activeFightingSeconds: null, countdownSeconds: null, hp: null, metrics: null,
      violations: [{ code: 'timeout', message: 'budget' }],
    }),
    episode({
      id: 'd-invalid', outcome: 'invalid', outcomeReason: 'missing sparring stats',
      terminal: null, activeFightingSeconds: null, countdownSeconds: null, hp: null, metrics: null,
      violations: [{ code: 'load-error', message: 'bad fixture' }],
    }),
  ];
  const summary = summarizeEpisodes(parseEpisodes(JSON.parse(JSON.stringify(incomplete))));
  assert.equal(summary.total.metricEpisodes, 0);
  assert.equal(summary.total.duration, null);
  assert.deepEqual(summary.total.outcomes, { win: 0, loss: 0, draw: 0, timeout: 1, invalid: 1 });
});

test('a supplied active duration on a diagnostic row must be a non-negative number (#501)', () => {
  // timeout/invalid не обязаны нести длительность, но указанное значение
  // обязано быть числом: строка проходила в сумму как есть ("034" в JSON).
  for (const outcome of ['timeout', 'invalid'] as const) {
    const diagnosticRow = (): SparringEpisode => episode({
      id: `s-${outcome}`, outcome, outcomeReason: outcome === 'timeout' ? 'budget' : 'load-error',
      terminal: null, activeFightingSeconds: 34, countdownSeconds: 1.7, hp: null,
      metrics: metrics(), violations: [{ code: outcome, message: 'incomplete' }],
    });

    // Числовая длительность диагностической строки остаётся измеримой.
    const numeric = [diagnosticRow()];
    assert.doesNotThrow(() => validateEpisodes(numeric));
    const numericSummary = summarizeEpisodes(numeric).total;
    assert.equal(numericSummary.activeSeconds, 34);
    assert.ok(formatBalanceMarkdown(buildBalanceReport(numeric, {
      command: 'node tests/bots/sparring-balance-cli.ts', commit: '9c612ee',
      rules: { kind: 'mu-boxer-combat', version: 1, playerMaxHp: 200, workerMaxHp: 240 },
      observation: { delayMs: 150, decisionIntervalMs: 100 },
      plan: { policies: ['mixed'], difficulties: ['street'], facings: [1], seeds: [11], timeoutSeconds: 100, requested: 1, episodes: 1 },
      diagnostic: true,
    })).includes('34.00'));

    const stringy = [diagnosticRow()];
    stringy[0]!.activeFightingSeconds = '34' as unknown as number;
    const stringMessage = new RegExp(`episode s-${outcome}: activeFightingSeconds "34" is not a non-negative number`);
    assert.throws(() => validateEpisodes(stringy), stringMessage);
    assert.throws(() => parseEpisodes(JSON.parse(JSON.stringify(stringy))), stringMessage);

    const negative = [diagnosticRow()];
    negative[0]!.activeFightingSeconds = -1;
    const negativeMessage = new RegExp(`episode s-${outcome}: activeFightingSeconds -1 is not a non-negative number`);
    assert.throws(() => validateEpisodes(negative), negativeMessage);
    assert.throws(() => parseEpisodes(JSON.parse(JSON.stringify(negative))), negativeMessage);

    // Явный null остаётся честной неполнотой.
    const erased = [diagnosticRow()];
    erased[0]!.activeFightingSeconds = null;
    assert.doesNotThrow(() => validateEpisodes(erased));
    assert.equal(summarizeEpisodes(erased).total.activeSeconds, null);
  }
});

test('a finished episode must carry a terminal record matching its outcome (#502)', () => {
  for (const outcome of ['win', 'loss', 'draw'] as const) {
    const matched = [episode({ id: `t-${outcome}`, outcome, terminal: { phase: outcome, reason: 'ko', at: 20 } })];
    assert.doesNotThrow(() => validateEpisodes(matched));

    const missing = [episode({ id: `t-${outcome}`, outcome })];
    missing[0]!.terminal = null;
    const missingMessage = new RegExp(`episode t-${outcome}: terminal is null for the finished outcome "${outcome}"`);
    assert.throws(() => validateEpisodes(missing), missingMessage);
    assert.throws(() => parseEpisodes(JSON.parse(JSON.stringify(missing))), missingMessage);

    const contradiction = outcome === 'win' ? 'loss' : 'win';
    const mismatched = [episode({ id: `t-${outcome}`, outcome, terminal: { phase: contradiction, reason: 'ko', at: 20 } })];
    const mismatchMessage = new RegExp(`episode t-${outcome}: terminal\\.phase "${contradiction}" does not match the outcome "${outcome}"`);
    assert.throws(() => validateEpisodes(mismatched), mismatchMessage);
    assert.throws(() => parseEpisodes(JSON.parse(JSON.stringify(mismatched))), mismatchMessage);
  }

  // Явный null terminal остаётся честной диагностической неполнотой timeout/invalid.
  for (const outcome of ['timeout', 'invalid'] as const) {
    const incomplete = [episode({
      id: `t-${outcome}`, outcome, outcomeReason: outcome === 'timeout' ? 'budget' : 'load-error',
      terminal: null, activeFightingSeconds: null, countdownSeconds: null, hp: null, metrics: null,
      violations: [{ code: outcome, message: 'incomplete' }],
    })];
    assert.doesNotThrow(() => validateEpisodes(incomplete));
    assert.doesNotThrow(() => parseEpisodes(JSON.parse(JSON.stringify(incomplete))));
  }
});

test('a finished episode must carry a finite non-negative terminal time (#527)', () => {
  const meta: Omit<BalanceMeta, 'complete'> = {
    command: 'node tests/bots/sparring-balance-cli.ts', commit: '9c612ee',
    rules: { kind: 'mu-boxer-combat', version: 1, playerMaxHp: 200, workerMaxHp: 240 },
    observation: { delayMs: 150, decisionIntervalMs: 100 },
    plan: { policies: ['mixed'], difficulties: ['street'], facings: [1], seeds: [11], timeoutSeconds: 100, requested: 1, episodes: 1 },
    diagnostic: false,
  };
  for (const outcome of ['win', 'loss', 'draw'] as const) {
    // Штатное время финала агрегируется; ноль — тоже неотрицательное число.
    for (const at of [0, 20]) {
      const valid = [episode({ id: `a-${outcome}`, outcome, terminal: { phase: outcome, reason: 'ko', at } })];
      assert.doesNotThrow(() => validateEpisodes(valid));
      assert.equal(buildBalanceReport(valid, meta).meta.complete, true);
    }

    const damaged = (mutate: (terminal: Record<string, unknown>) => void): SparringEpisode[] => {
      const rows = [episode({ id: `a-${outcome}`, outcome, terminal: { phase: outcome, reason: 'ko', at: 20 } })];
      mutate(rows[0]!.terminal as unknown as Record<string, unknown>);
      return rows;
    };
    const rejected = (rows: SparringEpisode[], shown: string): void => {
      const message = new RegExp(`episode a-${outcome}: terminal\\.at ${shown} is not a non-negative number for the finished outcome "${outcome}"`);
      // Отказ до агрегации и форматирования: ни сводка, ни Markdown не получают значение.
      assert.throws(() => validateEpisodes(rows), message);
      assert.throws(() => summarizeEpisodes(rows), message);
      assert.throws(() => buildBalanceReport(rows, meta), message);
    };

    rejected(damaged(terminal => { delete terminal.at; }), 'undefined');
    rejected(damaged(terminal => { terminal.at = '34'; }), '"34"');
    rejected(damaged(terminal => { terminal.at = -1; }), '-1');
    rejected(damaged(terminal => { terminal.at = Number.NaN; }), 'NaN');
    rejected(damaged(terminal => { terminal.at = Number.POSITIVE_INFINITY; }), 'Infinity');

    // Разобранный JSON: удалённое, строковое и отрицательное значения сохраняются,
    // а 1e999 разбирается в Infinity.
    const removed = damaged(terminal => { delete terminal.at; });
    assert.throws(() => parseEpisodes(JSON.parse(JSON.stringify(removed))),
      new RegExp(`episode a-${outcome}: terminal\\.at undefined is not a non-negative number for the finished outcome "${outcome}"`));
    const stringy = damaged(terminal => { terminal.at = '34'; });
    assert.throws(() => parseEpisodes(JSON.parse(JSON.stringify(stringy))),
      new RegExp(`episode a-${outcome}: terminal\\.at "34" is not a non-negative number for the finished outcome "${outcome}"`));
    const negative = damaged(terminal => { terminal.at = -1; });
    assert.throws(() => parseEpisodes(JSON.parse(JSON.stringify(negative))),
      new RegExp(`episode a-${outcome}: terminal\\.at -1 is not a non-negative number for the finished outcome "${outcome}"`));
    const overflow = JSON.stringify(damaged(() => {})).replace('"at":20', '"at":1e999');
    assert.notEqual(overflow, JSON.stringify(damaged(() => {})), 'the terminal time must be present in the report text');
    assert.throws(() => parseEpisodes(JSON.parse(overflow)),
      new RegExp(`episode a-${outcome}: terminal\\.at Infinity is not a non-negative number for the finished outcome "${outcome}"`));
  }

  // Диагностические timeout/invalid по-прежнему принимают явный terminal: null.
  for (const outcome of ['timeout', 'invalid'] as const) {
    const incomplete = [episode({
      id: `a-${outcome}`, outcome, outcomeReason: outcome === 'timeout' ? 'budget' : 'load-error',
      terminal: null, activeFightingSeconds: null, countdownSeconds: null, hp: null, metrics: null,
      violations: [{ code: outcome, message: 'incomplete' }],
    })];
    assert.doesNotThrow(() => validateEpisodes(incomplete));
    assert.doesNotThrow(() => parseEpisodes(JSON.parse(JSON.stringify(incomplete))));
    assert.equal(buildBalanceReport(incomplete, meta).meta.complete, false);
  }
});

test('plan parsing is explicit about unknown, duplicate and invalid facets', () => {
  assert.deepEqual(parsePolicies('mixed,guard'), ['mixed', 'guard']);
  assert.deepEqual(parseDifficulties('warmup'), ['warmup']);
  assert.deepEqual(parseFacings('1,-1'), [1, -1]);
  assert.deepEqual(parseSeeds('11,23'), [11, 23]);
  assert.throws(() => parsePolicies('mixed,sniper'), /unknown value "sniper"/);
  assert.throws(() => parsePolicies('mixed,mixed'), /duplicate value/);
  assert.throws(() => parsePolicies('  '), /must list at least one/);
  assert.throws(() => parseSeeds('11,11'), /duplicate seed/);
  assert.throws(() => parseSeeds('11.5'), /not a non-negative integer seed/);
  assert.throws(() => parseFacings('0'), /unknown value "0"/);
  assert.throws(() => buildPlan({ policies: [], difficulties: ['street'], facings: [1], seeds: [11], timeoutSeconds: 100 }), /plan is empty/);
  assert.throws(() => buildPlan({ policies: ['mixed'], difficulties: ['street'], facings: [1], seeds: [11], timeoutSeconds: 0 }), /--timeout must be a positive number/);
  assert.throws(() => buildPlan({ policies: ['mixed'], difficulties: ['street'], facings: [1], seeds: [11], timeoutSeconds: 100, maxEpisodes: 0 }), /--max-episodes must be a positive integer/);
});

test('the plan is truly cartesian, deterministic and bounded by max-episodes', () => {
  const full = buildPlan({
    policies: parsePolicies('idle,jab-pressure,guard,mixed,combo'),
    difficulties: parseDifficulties('street,warmup'),
    facings: parseFacings('1,-1'),
    seeds: parseSeeds('11,23'),
    timeoutSeconds: 100,
  });
  assert.equal(full.length, 5 * 2 * 2 * 2);
  assert.deepEqual(
    new Set(full.map(entry => entry.id)).size, full.length, 'cartesian ids must be unique');
  assert.ok(full.every(entry => entry.id.startsWith('bal-') && entry.timeoutSeconds === 100));
  assert.deepEqual(full.map(entry => entry.id).slice(0, 3), [
    'bal-idle-street-fr-s11', 'bal-idle-street-fr-s23', 'bal-idle-street-fl-s11',
  ]);
  const capped = buildPlan({
    policies: parsePolicies('mixed'), difficulties: parseDifficulties('street'), facings: parseFacings('1'),
    seeds: parseSeeds('11'), timeoutSeconds: 100,
  });
  assert.equal(capped.length, 1);
  assert.equal(capped[0]!.id, 'bal-mixed-street-fr-s11');
});

test('collectEpisode turns a real runner pass into a provenance-complete record', () => {
  const entry = buildPlan({
    policies: parsePolicies('mixed'), difficulties: parseDifficulties('street'), facings: parseFacings('1'),
    seeds: parseSeeds('11'), timeoutSeconds: 100,
  })[0]!;
  const run = runScenario(sparringScenario({
    id: entry.id, policy: entry.policy, seed: entry.seed, difficulty: entry.difficulty,
    facing: entry.facing, timeoutSeconds: entry.timeoutSeconds,
  }));
  assert.equal(run.result, 'pass', JSON.stringify(run.violations));
  const record = collectEpisode(run, entry, 'testrev');
  assert.equal(record.id, 'bal-mixed-street-fr-s11');
  assert.equal(record.commit, 'testrev');
  assert.deepEqual(record.rules, {
    kind: 'mu-boxer-combat', version: combatData.version, difficulty: 'street',
    playerMaxHp: combatData.fighters.player.hp, workerMaxHp: combatData.fighters.worker.hp,
  });
  assert.deepEqual(record.observation, { delayMs: 150, decisionIntervalMs: 100 });
  assert.equal(record.category, 'natural');
  assert.ok(['win', 'loss', 'draw'].includes(record.outcome), record.outcome);
  assert.ok(record.terminal, 'the smoke episode must finish');
  assert.ok(record.activeFightingSeconds! > 0);
  assert.equal(record.hp!.playerDamageDealt, record.hp!.workerStart - record.hp!.workerFinal);
  assert.equal(record.hp!.workerDamageDealt, record.hp!.playerStart - record.hp!.playerFinal);
  assert.ok(record.metrics, 'a finished natural episode carries metrics');
  assert.deepEqual(record.violations, []);
});

test('the same seed reproduces the same recorded episode except wall time', () => {
  const entry = buildPlan({
    policies: parsePolicies('mixed'), difficulties: parseDifficulties('street'), facings: parseFacings('1'),
    seeds: parseSeeds('11'), timeoutSeconds: 100,
  })[0]!;
  const collect = (): SparringEpisode => collectEpisode(
    runScenario(sparringScenario({
      id: entry.id, policy: entry.policy, seed: entry.seed, difficulty: entry.difficulty,
      facing: entry.facing, timeoutSeconds: entry.timeoutSeconds,
    })), entry, 'testrev');
  const first = collect();
  const second = collect();
  const stripWall = (record: SparringEpisode): SparringEpisode => ({ ...record, wallMs: null });
  assert.deepEqual(stripWall(first), stripWall(second), 'deterministic settings must give the same outcomes and aggregates');
});

test('reports round-trip through JSON and recompute completeness themselves', () => {
  const sample = [
    episode({ id: 'r1', policy: 'mixed', difficulty: 'street', facing: 1 }),
    episode({ id: 'r2', policy: 'guard', difficulty: 'warmup', facing: -1, outcome: 'draw', terminal: { phase: 'draw', reason: 'time', at: 20 } }),
  ];
  const meta: Omit<BalanceMeta, 'complete'> = {
    command: 'node tests/bots/sparring-balance-cli.ts --seeds 11',
    commit: '9c612ee',
    rules: { kind: 'mu-boxer-combat', version: 1, playerMaxHp: 200, workerMaxHp: 240 },
    observation: { delayMs: 150, decisionIntervalMs: 100 },
    plan: {
      policies: ['mixed', 'guard'], difficulties: ['street', 'warmup'], facings: [1, -1],
      seeds: [11], timeoutSeconds: 100, requested: 4, episodes: 2,
    },
    diagnostic: false,
  };
  const report = buildBalanceReport(sample, meta);
  assert.equal(report.meta.complete, true);
  const parsed = parseEpisodes(JSON.parse(JSON.stringify(report.episodes)));
  const reparsed: SparringSummary = summarizeEpisodes(parsed);
  assert.deepEqual(reparsed, report.summary, 'aggregation must be a pure function of the records');
  const incomplete = buildBalanceReport([...sample, episode({
    id: 'r3', outcome: 'timeout', outcomeReason: 'missing-result', terminal: null,
  })], meta);
  assert.equal(incomplete.meta.complete, false);
});

test('markdown shows group coverage, episode provenance and incomplete-sample warnings', () => {
  const complete = buildBalanceReport([episode({ id: 'm1' })], {
    command: 'node tests/bots/sparring-balance-cli.ts', commit: '9c612ee',
    rules: { kind: 'mu-boxer-combat', version: 1, playerMaxHp: 200, workerMaxHp: 240 },
    observation: { delayMs: 150, decisionIntervalMs: 100 },
    plan: { policies: ['mixed'], difficulties: ['street'], facings: [1], seeds: [11], timeoutSeconds: 100, requested: 1, episodes: 1 },
    diagnostic: false,
  });
  const markdown = formatBalanceMarkdown(complete);
  assert.ok(markdown.includes('mixed · street · fr · natural'), markdown);
  assert.ok(markdown.includes('bal-') || markdown.includes('m1'), markdown);
  assert.ok(markdown.includes('не production baseline') === false);
  const broken = buildBalanceReport([episode({
    id: 'm-bad', outcome: 'invalid', outcomeReason: 'load-error: x', terminal: null,
    metrics: null, hp: null, activeFightingSeconds: null, countdownSeconds: null,
    violations: [{ code: 'load-error', message: 'x' }],
  })], complete.meta);
  const brokenMarkdown = formatBalanceMarkdown(broken);
  assert.ok(brokenMarkdown.includes('НЕПОЛНАЯ'), brokenMarkdown);
  assert.ok(brokenMarkdown.includes('m-bad'), brokenMarkdown);
});

test('CLI collects a bounded plan, aggregates it back and rejects damaged files', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'sparring-balance-cli.ts');
  const artifactDir = join(import.meta.dirname, '../test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  const outPath = join(artifactDir, 'sparring-balance-smoke.json');
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  const collectRun = run([
    '--policies', 'mixed', '--difficulties', 'street', '--facings', '1', '--seeds', '11',
    '--out', outPath,
  ]);
  assert.equal(collectRun.status, 0, collectRun.stderr);
  const report = JSON.parse(readFileSync(outPath, 'utf8')) as { meta: BalanceMeta; episodes: SparringEpisode[] };
  assert.equal(report.meta.plan.requested, 1);
  assert.equal(report.meta.complete, true);
  assert.equal(report.episodes[0]!.id, 'bal-mixed-street-fr-s11');

  const aggregateRun = run(['--aggregate', outPath]);
  assert.equal(aggregateRun.status, 0, aggregateRun.stderr);
  assert.ok(aggregateRun.stdout.includes('## Группы'), aggregateRun.stdout);
  assert.ok(aggregateRun.stdout.includes('bal-mixed-street-fr-s11'));

  const tampered = JSON.parse(readFileSync(outPath, 'utf8')) as {
    meta: BalanceMeta;
    episodes: SparringEpisode[];
    summary: SparringSummary;
  };
  tampered.summary = structuredClone(tampered.summary);
  tampered.summary.total.episodes += 1;
  const tamperedPath = join(artifactDir, 'sparring-balance-smoke-tampered.json');
  writeFileSync(tamperedPath, JSON.stringify(tampered, null, 1));
  const tamperedRun = run(['--aggregate', tamperedPath]);
  assert.equal(tamperedRun.status, 2, tamperedRun.stderr);
  assert.ok(tamperedRun.stderr.includes('does not match the recomputed aggregation'), tamperedRun.stderr);

  const damaged = structuredClone(report);
  damaged.episodes.push(structuredClone(damaged.episodes[0]!));
  const damagedPath = join(artifactDir, 'sparring-balance-smoke-damaged.json');
  writeFileSync(damagedPath, JSON.stringify({ ...damaged, summary: undefined }, null, 1));
  const damagedRun = run(['--aggregate', damagedPath]);
  assert.equal(damagedRun.status, 2, damagedRun.stderr);
  assert.ok(damagedRun.stderr.includes('duplicate episode id'), damagedRun.stderr);

  const badUsage = run(['--policies', 'sniper']);
  assert.equal(badUsage.status, 2, badUsage.stderr);
  assert.ok(badUsage.stderr.includes('unknown value "sniper"'), badUsage.stderr);
});

test('CLI rejects a finished episode whose active fight duration is damaged (#483)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'sparring-balance-cli.ts');
  const artifactDir = join(import.meta.dirname, '../test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Контроль и воспроизводимость #483: подлинный отчёт агрегируется как полный
  // прогон и сохраняет измеренный эпизод с его длительностью.
  const collectRun = run([
    '--policies', 'jab-pressure', '--difficulties', 'street', '--facings', '1', '--seeds', '11',
    '--out', join(artifactDir, 'sparring-balance-smoke483.json'),
  ]);
  assert.equal(collectRun.status, 0, collectRun.stderr);
  const controlRun = run(['--aggregate', join(artifactDir, 'sparring-balance-smoke483.json'), '--format', 'json']);
  assert.equal(controlRun.status, 0, controlRun.stderr);
  const control = JSON.parse(controlRun.stdout) as {
    meta: BalanceMeta;
    episodes: Array<{ id: string; outcome: string; activeFightingSeconds: number | null }>;
    summary: { total: { metricEpisodes: number; activeSeconds: number | null; duration: { count: number } | null } };
  };
  assert.equal(control.meta.complete, true);
  assert.equal(control.episodes[0]!.id, 'bal-jab-pressure-street-fr-s11');
  assert.equal(control.episodes[0]!.outcome, 'win');
  assert.ok(control.episodes[0]!.activeFightingSeconds! > 0);
  assert.equal(control.summary.total.metricEpisodes, 1);
  assert.equal(control.summary.total.duration!.count, 1);
  assert.ok(control.summary.total.activeSeconds! > 0);

  interface Smoke483 {
    meta: { diagnostic: boolean };
    episodes: Array<{
      id: string; outcome: string; outcomeReason: string | null;
      activeFightingSeconds: number | null;
      terminal: unknown; countdownSeconds: unknown; hp: unknown; metrics: unknown;
      violations: Array<{ code: string; message: string }>;
    }>;
    summary?: unknown;
  }
  const readReport = (): Smoke483 =>
    JSON.parse(readFileSync(join(artifactDir, 'sparring-balance-smoke483.json'), 'utf8')) as Smoke483;
  const aggregateMutated = (name: string, report: Smoke483): CliRun => {
    delete report.summary;
    const path = join(artifactDir, `sparring-balance-smoke483-${name}.json`);
    writeFileSync(path, JSON.stringify(report, null, 1));
    return run(['--aggregate', path]);
  };

  // Наблюдение #483: у win-строки стёрта длительность активного боя — строка
  // выпадала из замера, а отчёт проходил как полный baseline. Теперь exit 2
  // с id эпизода и полем.
  const erased = readReport();
  erased.episodes[0]!.activeFightingSeconds = null;
  const erasedRun = aggregateMutated('duration-null', erased);
  assert.equal(erasedRun.status, 2, erasedRun.stderr);
  assert.ok(erasedRun.stderr.includes('bal-jab-pressure-street-fr-s11'), erasedRun.stderr);
  assert.ok(erasedRun.stderr.includes('activeFightingSeconds null is not a non-negative number for a finished outcome'), erasedRun.stderr);

  // Нечисловая и отрицательная длительность — те же повреждённые данные.
  const stringy = readReport();
  stringy.episodes[0]!.activeFightingSeconds = '34' as unknown as number;
  const stringyRun = aggregateMutated('duration-string', stringy);
  assert.equal(stringyRun.status, 2, stringyRun.stderr);
  assert.ok(stringyRun.stderr.includes('bal-jab-pressure-street-fr-s11'), stringyRun.stderr);
  assert.ok(stringyRun.stderr.includes('activeFightingSeconds "34" is not a non-negative number'), stringyRun.stderr);
  const negative = readReport();
  negative.episodes[0]!.activeFightingSeconds = -1;
  const negativeRun = aggregateMutated('duration-negative', negative);
  assert.equal(negativeRun.status, 2, negativeRun.stderr);
  assert.ok(negativeRun.stderr.includes('activeFightingSeconds -1 is not a non-negative number'), negativeRun.stderr);

  // Честная диагностическая неполнота сохранена: timeout-строка без измерений
  // агрегируется как неполный отчёт (exit 1), а с меткой --diagnostic — exit 0.
  const honestTimeout = readReport();
  const timeoutRow = honestTimeout.episodes[0]!;
  timeoutRow.outcome = 'timeout';
  timeoutRow.outcomeReason = 'no terminal result within the model budget';
  timeoutRow.terminal = null;
  timeoutRow.activeFightingSeconds = null;
  timeoutRow.countdownSeconds = null;
  timeoutRow.hp = null;
  timeoutRow.metrics = null;
  timeoutRow.violations = [{ code: 'timeout', message: 'budget' }];
  const honestRun = aggregateMutated('honest-timeout', honestTimeout);
  assert.equal(honestRun.status, 1, honestRun.stderr);
  assert.ok(honestRun.stdout.includes('НЕПОЛНАЯ'), honestRun.stdout);
  const flagged = structuredClone(honestTimeout) as Smoke483;
  flagged.meta.diagnostic = true;
  const flaggedRun = aggregateMutated('honest-timeout-diagnostic', flagged);
  assert.equal(flaggedRun.status, 0, flaggedRun.stderr);
  assert.ok(flaggedRun.stdout.includes('НЕПОЛНАЯ'), flaggedRun.stdout);
});

test('CLI rejects a finished episode whose terminal is missing or contradicts the outcome (#502)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'sparring-balance-cli.ts');
  const artifactDir = join(import.meta.dirname, '../test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  const reportPath = join(artifactDir, 'sparring-balance-smoke502.json');
  const collectRun = run([
    '--policies', 'jab-pressure', '--difficulties', 'street', '--facings', '1', '--seeds', '11',
    '--out', reportPath,
  ]);
  assert.equal(collectRun.status, 0, collectRun.stderr);

  // Подлинный отчёт по-прежнему агрегируется как полный и сохраняет win и duration.
  const controlRun = run(['--aggregate', reportPath, '--format', 'json']);
  assert.equal(controlRun.status, 0, controlRun.stderr);
  const control = JSON.parse(controlRun.stdout) as {
    meta: BalanceMeta;
    episodes: Array<{ id: string; outcome: string; terminal: { phase: string } | null; activeFightingSeconds: number | null }>;
    summary: { total: { duration: { count: number } | null; activeSeconds: number | null } };
  };
  assert.equal(control.meta.complete, true);
  assert.equal(control.episodes[0]!.id, 'bal-jab-pressure-street-fr-s11');
  assert.equal(control.episodes[0]!.outcome, 'win');
  assert.equal(control.episodes[0]!.terminal!.phase, 'win');
  assert.ok(control.episodes[0]!.activeFightingSeconds! > 0);
  assert.equal(control.summary.total.duration!.count, 1);
  assert.ok(control.summary.total.activeSeconds! > 0);

  interface Smoke502 {
    meta: { diagnostic: boolean };
    episodes: Array<{
      id: string; outcome: string;
      terminal: { phase: string; reason?: string; at: number } | null;
      activeFightingSeconds: number | null;
    }>;
    summary?: unknown;
  }
  const readReport = (): Smoke502 => JSON.parse(readFileSync(reportPath, 'utf8')) as Smoke502;
  const aggregateMutated = (name: string, report: Smoke502): CliRun => {
    delete report.summary;
    const path = join(artifactDir, `sparring-balance-smoke502-${name}.json`);
    writeFileSync(path, JSON.stringify(report, null, 1));
    return run(['--aggregate', path]);
  };

  const cases = [
    { outcome: 'win', contradiction: 'loss' },
    { outcome: 'loss', contradiction: 'draw' },
    { outcome: 'draw', contradiction: 'win' },
  ] as const;
  for (const { outcome, contradiction } of cases) {
    // Совпадающая фаза для каждого исхода остаётся валидной и полной.
    const matched = readReport();
    matched.episodes[0]!.outcome = outcome;
    matched.episodes[0]!.terminal = { phase: outcome, at: 20 };
    const matchedRun = aggregateMutated(`terminal-${outcome}-matched`, matched);
    assert.equal(matchedRun.status, 0, matchedRun.stderr);
    assert.ok(matchedRun.stdout.includes('## Группы'), matchedRun.stdout);

    // Наблюдение #502: null terminal у finished-строки агрегировался с exit 0.
    const missing = readReport();
    missing.episodes[0]!.outcome = outcome;
    missing.episodes[0]!.terminal = null;
    const missingRun = aggregateMutated(`terminal-${outcome}-null`, missing);
    assert.equal(missingRun.status, 2, missingRun.stderr);
    assert.ok(missingRun.stderr.includes('bal-jab-pressure-street-fr-s11'), missingRun.stderr);
    assert.ok(missingRun.stderr.includes(`terminal is null for the finished outcome "${outcome}"`), missingRun.stderr);
    assert.equal(missingRun.stdout.trim(), '', 'a rejected report must not print a summary');

    // Противоречивая фаза при заявленном исходе — те же повреждённые данные.
    const mismatched = readReport();
    mismatched.episodes[0]!.outcome = outcome;
    mismatched.episodes[0]!.terminal = { phase: contradiction, at: 20 };
    const mismatchedRun = aggregateMutated(`terminal-${outcome}-contradictory`, mismatched);
    assert.equal(mismatchedRun.status, 2, mismatchedRun.stderr);
    assert.ok(mismatchedRun.stderr.includes('bal-jab-pressure-street-fr-s11'), mismatchedRun.stderr);
    assert.ok(mismatchedRun.stderr.includes(`terminal.phase "${contradiction}" does not match the outcome "${outcome}"`), mismatchedRun.stderr);
    assert.equal(mismatchedRun.stdout.trim(), '', 'a rejected report must not print a summary');
  }
});

test('CLI rejects malformed active durations on timeout and invalid rows in both formats (#501)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'sparring-balance-cli.ts');
  const artifactDir = join(import.meta.dirname, '../test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Подлинный timeout из CLI: строка несёт метрики и нулевую длительность,
  // отчёт неполный (exit 1), а не повреждённый.
  const reportPath = join(artifactDir, 'sparring-balance-smoke501.json');
  const collectRun = run([
    '--policies', 'jab-pressure', '--difficulties', 'street', '--facings', '1', '--seeds', '11',
    '--timeout', '1', '--out', reportPath,
  ]);
  assert.equal(collectRun.status, 1, collectRun.stderr);
  const controlRun = run(['--aggregate', reportPath, '--format', 'json']);
  assert.equal(controlRun.status, 1, controlRun.stderr);
  const control = JSON.parse(controlRun.stdout) as {
    episodes: Array<{ id: string; outcome: string; activeFightingSeconds: number | null }>;
    summary: { total: { activeSeconds: number | null } };
  };
  assert.equal(control.episodes[0]!.id, 'bal-jab-pressure-street-fr-s11');
  assert.equal(control.episodes[0]!.outcome, 'timeout');
  assert.equal(control.episodes[0]!.activeFightingSeconds, 0);
  assert.equal(control.summary.total.activeSeconds, 0);

  interface Smoke501 {
    meta: { diagnostic: boolean };
    episodes: Array<{
      id: string; outcome: string; outcomeReason: string | null; activeFightingSeconds: unknown;
      terminal: unknown; countdownSeconds: unknown; hp: unknown; metrics: unknown;
      violations: Array<{ code: string; message: string }>;
    }>;
    summary?: unknown;
  }
  const readReport = (): Smoke501 => JSON.parse(readFileSync(reportPath, 'utf8')) as Smoke501;
  const aggregateMutated = (name: string, report: Smoke501, format = 'json'): CliRun => {
    delete report.summary;
    const path = join(artifactDir, `sparring-balance-smoke501-${name}.json`);
    writeFileSync(path, JSON.stringify(report, null, 1));
    return run(['--aggregate', path, '--format', format]);
  };

  for (const outcome of ['timeout', 'invalid'] as const) {
    const prepare = (): Smoke501 => {
      const report = readReport();
      const row = report.episodes[0]!;
      row.outcome = outcome;
      if (outcome === 'invalid') {
        row.outcomeReason = 'load-error: bad fixture';
        row.metrics = null;
        row.hp = null;
        row.countdownSeconds = null;
        row.violations = [{ code: 'load-error', message: 'bad fixture' }];
      }
      return report;
    };

    // Числовая длительность остаётся валидной: у timeout с метриками входит
    // в сумму, у invalid без метрик сохраняется в записи и не даёт долю.
    const numeric = prepare();
    numeric.episodes[0]!.activeFightingSeconds = 34;
    const numericRun = aggregateMutated(`${outcome}-numeric`, numeric);
    assert.equal(numericRun.status, 1, numericRun.stderr);
    const numericReport = JSON.parse(numericRun.stdout) as {
      episodes: Array<{ id: string; activeFightingSeconds: number | null }>;
      summary: { total: { activeSeconds: number | null } };
    };
    assert.equal(numericReport.episodes[0]!.activeFightingSeconds, 34);
    assert.equal(numericReport.summary.total.activeSeconds, outcome === 'timeout' ? 34 : null);

    // Явный null остаётся штатной диагностической неполнотой.
    const erased = prepare();
    erased.episodes[0]!.activeFightingSeconds = null;
    assert.equal(aggregateMutated(`${outcome}-null`, erased).status, 1);
    const flagged = prepare();
    flagged.episodes[0]!.activeFightingSeconds = null;
    flagged.meta.diagnostic = true;
    assert.equal(aggregateMutated(`${outcome}-null-diagnostic`, flagged).status, 0);

    // Строка и отрицательное значение — повреждённые данные в обоих форматах.
    for (const format of ['json', 'markdown'] as const) {
      for (const [label, value, shown] of [
        ['string', '34', 'activeFightingSeconds "34" is not a non-negative number'],
        ['negative', -1, 'activeFightingSeconds -1 is not a non-negative number'],
      ] as const) {
        const damaged = prepare();
        damaged.episodes[0]!.activeFightingSeconds = value;
        const damagedRun = aggregateMutated(`${outcome}-${label}-${format}`, damaged, format);
        assert.equal(damagedRun.status, 2, damagedRun.stderr);
        assert.ok(damagedRun.stderr.includes('bal-jab-pressure-street-fr-s11'), damagedRun.stderr);
        assert.ok(damagedRun.stderr.includes(shown), damagedRun.stderr);
        assert.equal(damagedRun.stdout.trim(), '', 'a rejected report must not print a summary');
      }
    }
  }
});

test('CLI rejects a finished episode whose terminal time is damaged (#527)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'sparring-balance-cli.ts');
  const artifactDir = join(import.meta.dirname, '../test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  const reportPath = join(artifactDir, 'sparring-balance-smoke527.json');
  const collectRun = run([
    '--policies', 'jab-pressure', '--difficulties', 'street', '--facings', '1', '--seeds', '11',
    '--out', reportPath,
  ]);
  assert.equal(collectRun.status, 0, collectRun.stderr);

  // Подлинный отчёт агрегируется как полный и сохраняет время финала.
  const controlRun = run(['--aggregate', reportPath, '--format', 'json']);
  assert.equal(controlRun.status, 0, controlRun.stderr);
  const control = JSON.parse(controlRun.stdout) as {
    meta: BalanceMeta;
    episodes: Array<{ id: string; outcome: string; terminal: { phase: string; at: number } | null }>;
  };
  assert.equal(control.meta.complete, true);
  assert.equal(control.episodes[0]!.id, 'bal-jab-pressure-street-fr-s11');
  assert.equal(control.episodes[0]!.outcome, 'win');
  assert.ok(control.episodes[0]!.terminal!.at >= 0);

  interface Smoke527 {
    meta: { diagnostic: boolean };
    episodes: Array<{
      id: string; outcome: string; outcomeReason: string | null;
      terminal: { phase: string; reason?: string; at: number } | null;
      activeFightingSeconds: number | null;
      countdownSeconds: unknown; hp: unknown; metrics: unknown;
      violations: Array<{ code: string; message: string }>;
    }>;
    summary?: unknown;
  }
  const readReport = (): Smoke527 => JSON.parse(readFileSync(reportPath, 'utf8')) as Smoke527;
  const aggregateMutated = (name: string, report: Smoke527, format: string, rewrite?: (text: string) => string): CliRun => {
    delete report.summary;
    const text = JSON.stringify(report, null, 1);
    const path = join(artifactDir, `sparring-balance-smoke527-${name}.json`);
    writeFileSync(path, rewrite ? rewrite(text) : text);
    return run(['--aggregate', path, '--format', format]);
  };
  const toInfinity = (text: string): string => {
    const rewritten = text.replace(/"at": [\d.eE+-]+/, '"at": 1e999');
    assert.notEqual(rewritten, text, 'the terminal time must be present in the report text');
    return rewritten;
  };
  const expectRejected = (result: CliRun, outcome: string, shown: string): void => {
    assert.equal(result.status, 2, result.stderr);
    assert.ok(result.stderr.includes('bal-jab-pressure-street-fr-s11'), result.stderr);
    assert.ok(result.stderr.includes(`terminal.at ${shown} is not a non-negative number for the finished outcome "${outcome}"`), result.stderr);
    assert.equal(result.stdout.trim(), '', 'a rejected report must not print a summary');
  };

  for (const outcome of ['win', 'loss', 'draw'] as const) {
    const prepare = (): Smoke527 => {
      const report = readReport();
      report.episodes[0]!.outcome = outcome;
      report.episodes[0]!.terminal = { phase: outcome, reason: 'ko', at: 20 };
      return report;
    };

    // Штатный финал с валидным временем агрегируется как полный отчёт.
    const valid = aggregateMutated(`${outcome}-valid`, prepare(), 'markdown');
    assert.equal(valid.status, 0, valid.stderr);
    assert.ok(valid.stdout.includes('## Группы'), valid.stdout);

    // Наблюдение #527: удалённое и строковое время проходили с exit 0 в JSON и
    // роняли toFixed в Markdown без указания эпизода; отрицательное печаталось
    // как время финала; неконечное время доходит только через текст JSON.
    for (const format of ['json', 'markdown'] as const) {
      const removed = prepare();
      delete (removed.episodes[0]!.terminal as unknown as Record<string, unknown>).at;
      expectRejected(aggregateMutated(`${outcome}-removed-${format}`, removed, format), outcome, 'undefined');

      const stringy = prepare();
      (stringy.episodes[0]!.terminal as unknown as Record<string, unknown>).at = '34';
      expectRejected(aggregateMutated(`${outcome}-string-${format}`, stringy, format), outcome, '"34"');

      const negative = prepare();
      negative.episodes[0]!.terminal!.at = -1;
      expectRejected(aggregateMutated(`${outcome}-negative-${format}`, negative, format), outcome, '-1');

      expectRejected(aggregateMutated(`${outcome}-nonfinite-${format}`, prepare(), format, toInfinity), outcome, 'Infinity');
    }
  }

  // Диагностические timeout/invalid по-прежнему принимают явный terminal: null:
  // это неполный отчёт (exit 1), а с меткой --diagnostic — exit 0.
  for (const outcome of ['timeout', 'invalid'] as const) {
    const prepare = (): Smoke527 => {
      const report = readReport();
      const row = report.episodes[0]!;
      row.outcome = outcome;
      row.outcomeReason = outcome === 'timeout' ? 'no terminal result within the model budget' : 'load-error: bad fixture';
      row.terminal = null;
      row.activeFightingSeconds = null;
      row.countdownSeconds = null;
      row.hp = null;
      row.metrics = null;
      row.violations = [{ code: outcome === 'timeout' ? 'timeout' : 'load-error', message: 'incomplete' }];
      return report;
    };
    const honest = aggregateMutated(`${outcome}-null`, prepare(), 'markdown');
    assert.equal(honest.status, 1, honest.stderr);
    assert.ok(honest.stdout.includes('НЕПОЛНАЯ'), honest.stdout);
    const flagged = prepare();
    flagged.meta.diagnostic = true;
    const flaggedRun = aggregateMutated(`${outcome}-null-diagnostic`, flagged, 'markdown');
    assert.equal(flaggedRun.status, 0, flaggedRun.stderr);
  }
});
