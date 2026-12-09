/**
 * Проверки инструмента баланса PvP-ботов: полнота отчёта пересчитывается по
 * покрытию заявленной матрицы плана и допустимым исходам, а не по количеству
 * переданных эпизодов. Усечённый `--max-episodes` план, пропуск или чужая
 * ячейка, подменённые счётчики плана, timeout/invalid и пустая выборка не
 * выдают полный успех; диагностический прогон остаётся удобным, но помечен
 * и в meta, и в читаемой сводке. Строка с id ячейки плана обязана нести
 * параметры этой ячейки: подмена seed/состава/стратегий/расположения при
 * прежнем id — повреждённые данные, а не полный baseline (#352), как и
 * переклейка категории natural/fixture вопреки каноническим условиям
 * ячейки (#375). Отчёт подписан одной ревизией: строки с чужим commit или
 * смесь ревизий — не baseline (#376), единообразный локальный `unknown`
 * остаётся допустимым. Строка, заявляющая финальный исход, обязана донести
 * согласующийся финал: без terminal или с другим победителем — повреждённые
 * данные (#392), а timeout/invalid остаются штатной неполной диагностикой.
 * Сам финал отвечает производственному контракту (#416): фаза — исход раунда,
 * согласованная с победителем, причина ko|time и неотрицательное время,
 * иначе строка отвергается с id и полем. Финал обязан быть достижимым из
 * произведённого раунда (#429): KO — только при нулёвом HP одного из мест,
 * time — при двух живых, исход — по доле HP от максимума каталога, тайм-аут
 * не несёт финала, а время финала укладывается в бюджет плана и длительность
 * активного боя с допуском шага симуляции, и time-финал обязан совпадать
 * с таймером раунда каталога (#437). Продублированные общие условия — режим наблюдения
 * и идентификатор правил — сверяются каждой строкой с meta: расходящаяся
 * строка или лживая общая метаинформация отвергается с id и полем (#391).
 *
 * Запуск: `node --test tests/pvp-balance.test.ts` (входит в `npm test`).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { characterHp } from '../src/fight/character.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { runPvPScenario, SEAT_SEED_OFFSET, STEP, type PvPArrangement } from './bots/pvp.ts';
import {
  buildPvPPlan, buildPvPReport, catalogPvPRules, collectEpisode, formatPvPMarkdown,
  parsePairings, PVP_BASELINE_PAIRINGS,
  type PvPEpisode, type PvPMeta,
} from './bots/pvp-balance.ts';

type ReportMeta = Omit<PvPMeta, 'complete' | 'coverage'>;

const jabAxes = {
  matchups: ['bb'], pairings: ['jab-pressure+jab-pressure'],
  arrangements: ['p1-left', 'p1-right'] as PvPArrangement[], seeds: [9011], timeoutSeconds: 100,
};

const meta = (planOverrides: Partial<PvPMeta['plan']> = {}, diagnostic = false): ReportMeta => ({
  command: 'node tests/bots/pvp-balance-cli.ts (regression)',
  commit: 'testrev',
  rules: catalogPvPRules(),
  observation: { delayMs: 150, decisionIntervalMs: 100, seatSeedOffset: SEAT_SEED_OFFSET },
  plan: { ...jabAxes, requested: 2, episodes: 2, ...planOverrides },
  diagnostic,
});

let jabCache: PvPEpisode[] | null = null;

/** Два реальных завершённых эпизода плана bb · jab-jab (детерминированный взаимный KO). */
function realJabEpisodes(): PvPEpisode[] {
  if (!jabCache) {
    const plan = buildPvPPlan({
      matchups: [{ p1: 'boxer', p2: 'boxer' }],
      pairings: [{ p1: 'jab-pressure', p2: 'jab-pressure' }],
      arrangements: ['p1-left', 'p1-right'], seeds: [9011], timeoutSeconds: 100,
    });
    jabCache = plan.map(entry => collectEpisode(runPvPScenario({
      id: entry.id,
      title: `balance regression ${entry.pair.p1} vs ${entry.pair.p2} (${entry.arrangement}, seed ${entry.seed})`,
      timeout: entry.timeoutSeconds + 15,
      options: {
        matchup: entry.matchup, strategies: entry.pair, seed: entry.seed,
        arrangement: entry.arrangement, timeoutSeconds: entry.timeoutSeconds,
      },
    }), entry, 'testrev'));
  }
  return jabCache;
}

test('pvp balance: a full plan of finished episodes is a complete run', () => {
  const report = buildPvPReport(realJabEpisodes(), meta());
  assert.equal(report.meta.complete, true, JSON.stringify(report.meta.coverage));
  assert.deepEqual(report.meta.coverage, { requested: 2, covered: 2, missing: [], foreign: [] });
  assert.ok(report.episodes.every(episode => ['p1', 'p2', 'draw'].includes(episode.outcome)));
  const markdown = formatPvPMarkdown(report);
  assert.ok(markdown.includes('полный прогон (2/2 ячеек плана, все исходы финальные)'), markdown);
  assert.ok(!markdown.includes('НЕПОЛНАЯ'), markdown);
});

test('pvp balance: a truncated plan is a diagnostic subsample, never a complete run', () => {
  const [only] = realJabEpisodes();
  // Стиль collect при --max-episodes 1: счётчик плана честно уменьшен, матрица урезана.
  const truncated = buildPvPReport([only!], meta({ requested: 2, episodes: 1 }));
  assert.equal(truncated.meta.complete, false);
  assert.deepEqual(truncated.meta.coverage.missing, ['pvp-bb-jab-pressure+jab-pressure-R-s9011']);
  const truncatedMarkdown = formatPvPMarkdown(truncated);
  assert.ok(truncatedMarkdown.includes('НЕПОЛНАЯ (1/2 ячеек плана; нет ячеек: 1)'), truncatedMarkdown);
  assert.ok(truncatedMarkdown.includes('диагностическая подвыборка, не production baseline'), truncatedMarkdown);

  // Стиль подменённого файла: полный meta утверждает обе ячейки, донесена одна.
  const substituted = buildPvPReport([only!], meta());
  assert.equal(substituted.meta.complete, false, 'a lost episode must not pass as a full run');
  assert.ok(substituted.meta.coverage.missing.length === 1);

  // Развёрнутый диагностический прогон остаётся удобным: неполный, но помеченный.
  const diagnosticMarkdown = formatPvPMarkdown(buildPvPReport([only!], meta({ episodes: 1 }, true)));
  assert.ok(diagnosticMarkdown.includes('прогон помечен --diagnostic'), diagnosticMarkdown);

  // Полное покрытие, но солгавший счётчик requested — тоже не полный прогон.
  const staleRequested = buildPvPReport(realJabEpisodes(), meta({ requested: 4 }));
  assert.equal(staleRequested.meta.complete, false);
});

test('pvp balance: a foreign cell, a timeout and an empty sample are not a full success', () => {
  const episodes = realJabEpisodes();
  const foreignCell = structuredClone(episodes[1]!);
  foreignCell.id = 'pvp-bb-jab-pressure+jab-pressure-R-s7777';
  foreignCell.seed = 7777;
  const withForeign = buildPvPReport([episodes[0]!, foreignCell], meta());
  assert.equal(withForeign.meta.complete, false);
  assert.deepEqual(withForeign.meta.coverage.foreign, ['pvp-bb-jab-pressure+jab-pressure-R-s7777']);
  assert.deepEqual(withForeign.meta.coverage.missing, ['pvp-bb-jab-pressure+jab-pressure-R-s9011']);
  assert.ok(formatPvPMarkdown(withForeign).includes('чужих эпизодов: 1'));

  // Реальный тайм-аут: покрытие полное, но исход не финальный — отчёт неполный.
  const idleEntry = buildPvPPlan({
    matchups: [{ p1: 'boxer', p2: 'boxer' }],
    pairings: [{ p1: 'idle', p2: 'idle' }],
    arrangements: ['p1-left'], seeds: [9011], timeoutSeconds: 2,
  })[0]!;
  const timedOut = collectEpisode(runPvPScenario({
    id: idleEntry.id, title: 'balance regression idle timeout', timeout: idleEntry.timeoutSeconds + 15,
    options: {
      matchup: idleEntry.matchup, strategies: idleEntry.pair, seed: idleEntry.seed,
      arrangement: idleEntry.arrangement, timeoutSeconds: idleEntry.timeoutSeconds,
    },
  }), idleEntry, 'testrev');
  assert.equal(timedOut.outcome, 'timeout', timedOut.outcomeReason ?? '');
  const timeoutReport = buildPvPReport([timedOut], meta({
    matchups: ['bb'], pairings: ['idle+idle'], arrangements: ['p1-left'], requested: 1, episodes: 1,
  }));
  assert.equal(timeoutReport.meta.complete, false);
  assert.deepEqual(timeoutReport.meta.coverage, { requested: 1, covered: 1, missing: [], foreign: [] });
  assert.ok(formatPvPMarkdown(timeoutReport).includes('1 timeout'));

  assert.throws(() => buildPvPReport([], meta()), /sample is empty/);
});

test('pvp balance: unknown plan axes are damaged meta, not silent incompleteness', () => {
  assert.throws(() => buildPvPReport(realJabEpisodes(), meta({ pairings: ['sniper+guard'] })), /unknown value "sniper\+guard"/);
  assert.throws(() => buildPvPReport(realJabEpisodes(), meta({ matchups: ['bx', 'bb'] })), /unknown value "bx"/);
  assert.throws(() => buildPvPReport(realJabEpisodes(), meta({ arrangements: ['p1-top'] as unknown as PvPArrangement[] })), /arrangements has unknown value "p1-top"/);
});

test('pvp balance: a plan id carrying foreign parameters is damaged data (#352)', () => {
  const episodes = realJabEpisodes();

  // Подменённый seed при прежнем id (наблюдение #352): план знает только 9011.
  const reseeded = structuredClone(episodes[0]!);
  reseeded.seed = 42;
  assert.throws(() => buildPvPReport([reseeded, episodes[1]!], meta()),
    /pvp-bb-jab-pressure\+jab-pressure-L-s9011: seed 42 does not match the plan cell \(seed 9011\)/);

  // Неверное расположение при прежнем id: правая ячейка несёт левое.
  const moved = structuredClone(episodes[1]!);
  moved.arrangement = 'p1-left';
  assert.throws(() => buildPvPReport([episodes[0]!, moved], meta()),
    /-R-s9011: arrangement "p1-left" does not match the plan cell \("p1-right"\)/);

  // Неверные стратегии при прежнем id.
  const respair = structuredClone(episodes[0]!);
  respair.pair = { p1: 'guard', p2: 'jab-pressure' };
  assert.throws(() => buildPvPReport([respair, episodes[1]!], meta()),
    /strategies guard\+jab-pressure do not match the plan cell \(jab-pressure\+jab-pressure\)/);

  // Неверный состав при прежнем id: правила согласованы с подменой, так что
  // доходит именно клеточная сверка с планом, а не проверка записи.
  const rematched = structuredClone(episodes[0]!);
  rematched.matchup = { p1: 'worker', p2: 'boxer' };
  rematched.rules = {
    ...rematched.rules,
    p1Character: 'worker', p2Character: 'boxer',
    p1MaxHp: characterHp('worker'), p2MaxHp: characterHp('boxer'),
  };
  assert.throws(() => buildPvPReport([rematched, episodes[1]!], meta()),
    /-L-s9011: matchup wb does not match the plan cell \(bb\)/);

  // Различие прогона и зеркального fixture сохраняется: у правой ячейки
  // fixture-категория канонична для p1-right, честные категории сверку проходят.
  assert.equal(episodes[1]!.category, 'fixture');
  assert.equal(episodes[0]!.category, 'natural');
  assert.equal(buildPvPReport(episodes, meta()).meta.complete, true);
});

test('pvp balance: a relabeled category contradicts the canonical plan cell conditions (#375)', () => {
  const episodes = realJabEpisodes();

  // Одна переклеенная категория (наблюдение #375): зеркальная ячейка, названная natural.
  const relabeled = structuredClone(episodes);
  relabeled[1]!.category = 'natural';
  assert.throws(() => buildPvPReport(relabeled, meta()),
    /pvp-bb-jab-pressure\+jab-pressure-R-s9011: category "natural" does not match the plan cell conditions \("fixture"\)/);

  // Обратная переклейка: production-старт, названный fixture.
  const demoted = structuredClone(episodes);
  demoted[0]!.category = 'fixture';
  assert.throws(() => buildPvPReport(demoted, meta()),
    /pvp-bb-jab-pressure\+jab-pressure-L-s9011: category "fixture" does not match the plan cell conditions \("natural"\)/);

  // Полная переустановка fixture→natural не проходит как полный baseline.
  const allNatural = structuredClone(episodes);
  for (const episode of allNatural) episode.category = 'natural';
  assert.throws(() => buildPvPReport(allNatural, meta()),
    /pvp-bb-jab-pressure\+jab-pressure-R-s9011: category "natural" does not match the plan cell conditions \("fixture"\)/);
});

test('pvp balance: episodes mixing revisions are not one baseline (#376)', () => {
  const episodes = realJabEpisodes();

  // Одна строка с чужим commit при общем meta.commit (наблюдение #376).
  const mixed = structuredClone(episodes);
  mixed[1]!.commit = 'ffffff7';
  assert.throws(() => buildPvPReport(mixed, meta()),
    /pvp-bb-jab-pressure\+jab-pressure-R-s9011: commit "ffffff7" does not match the report revision \("testrev"\)/);

  // Ревизия отчёта не совпадает ни с одной строкой: подпись лжива.
  assert.throws(() => buildPvPReport(structuredClone(episodes), { ...meta(), commit: 'deadbee' }),
    /-L-s9011: commit "testrev" does not match the report revision \("deadbee"\)/);

  // Локальный прогон без Git: единообразный явный `unknown` остаётся допустимым.
  const local = structuredClone(episodes);
  for (const episode of local) episode.commit = 'unknown';
  assert.equal(buildPvPReport(local, { ...meta(), commit: 'unknown' }).meta.complete, true);

  // Смесь `unknown` и подписанных строк не проходит.
  const halfLocal = structuredClone(episodes);
  halfLocal[0]!.commit = 'unknown';
  assert.throws(() => buildPvPReport(halfLocal, meta()),
    /-L-s9011: commit "unknown" does not match the report revision \("testrev"\)/);
});

test('pvp balance: a claimed final outcome must agree with the delivered terminal (#392)', () => {
  const episodes = realJabEpisodes();
  assert.ok(episodes.every(episode => episode.terminal !== null), 'the fixture must carry terminals');
  // Причина отвержения обязана называть id строки; id ищется как подстрока,
  // потому что знак `+` в id не должен превращаться в квантор RegExp.
  const rejects = (damaged: PvPEpisode[], id: string, fragment: RegExp): void => {
    assert.throws(() => buildPvPReport(damaged, meta()), (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      return message.includes(id) && fragment.test(message);
    }, `expected a rejection naming ${id}`);
  };

  // Наблюдение #392, случай 1: у строки с финальным исходом стёрт terminal.
  const noFinal = structuredClone(episodes);
  const erased = noFinal[0]!;
  erased.terminal = null;
  rejects(noFinal, erased.id, new RegExp(`outcome "${erased.outcome}" claims a final result without a terminal state`));

  // Наблюдение #392, случай 2: заявлен победой p1, а финал отдаёт победу p2.
  const swapped = structuredClone(episodes);
  const conflicted = swapped[1]!;
  conflicted.outcome = 'p1';
  conflicted.outcomeReason = null;
  conflicted.terminal!.winner = 'p2';
  rejects(swapped, conflicted.id, /outcome "p1" contradicts the terminal winner "p2"/);

  // Ничья с победителем в финале противоречива, а согласованная ничья
  // (финал без победителя, двойной KO или по времени) остаётся валидной.
  const claimedDraw = structuredClone(episodes);
  const drawRow = claimedDraw[0]!;
  drawRow.outcome = 'draw';
  drawRow.outcomeReason = null;
  drawRow.terminal!.winner = 'p1';
  rejects(claimedDraw, drawRow.id, /outcome "draw" contradicts the terminal winner "p1"/);
  const honestDraw = structuredClone(episodes);
  for (const episode of honestDraw) {
    episode.outcome = 'draw';
    episode.outcomeReason = null;
    episode.terminal!.winner = null;
  }
  assert.equal(buildPvPReport(honestDraw, meta()).meta.complete, true);

  // Штатная частичная диагностика сохранена: timeout без финала (бюджет) и
  // invalid в доигранном раунде (нарушение судьи) не отвергаются записью.
  const timedOut = structuredClone(episodes);
  for (const [index, episode] of timedOut.entries()) {
    episode.outcome = 'timeout';
    episode.outcomeReason = 'no round result within the model budget';
    episode.terminal = null;
    episode.violations = [{ code: 'timeout', message: `budget ${index}` }];
  }
  assert.equal(buildPvPReport(timedOut, meta()).meta.complete, false);
  const invalidFinished = structuredClone(episodes);
  for (const episode of invalidFinished) {
    episode.outcome = 'invalid';
    episode.outcomeReason = 'failed-expectation: judge violation in a finished round';
    episode.violations = [{ code: 'failed-expectation', message: 'judge violation in a finished round' }];
  }
  assert.doesNotThrow(() => buildPvPReport(invalidFinished, meta()));
  assert.equal(buildPvPReport(invalidFinished, meta()).meta.complete, false);
});

test('pvp balance: terminal must satisfy the production final contract (#416)', () => {
  const episodes = realJabEpisodes();
  assert.ok(episodes.every(episode => episode.terminal !== null), 'the fixture must carry terminals');
  const rejects = (damaged: PvPEpisode[], id: string, fragment: RegExp): void => {
    assert.throws(() => buildPvPReport(damaged, meta()), (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      return message.includes(id) && fragment.test(message);
    }, `expected a rejection naming ${id}`);
  };
  const rewrite = (mutate: (episode: PvPEpisode) => void): PvPEpisode[] => {
    const local = structuredClone(episodes);
    for (const episode of local) mutate(episode);
    return local;
  };

  // Валидные финалы по производственному контракту: win/loss/draw по KO —
  // фаза сходится с исходом и победителем, время допустимо, а HP согласованы
  // с победой (выживший победитель, оба нуля в двойном KO). Причина "time"
  // при обнулённом HP противоречит произведённому раунду и отвергается (#429).
  for (const [outcome, phase, winner] of [
    ['p1', 'win', 'p1'], ['p2', 'loss', 'p2'], ['draw', 'draw', null],
  ] as const) {
    const valid = rewrite(episode => {
      episode.outcome = outcome;
      episode.outcomeReason = null;
      episode.terminal!.phase = phase;
      episode.terminal!.winner = winner;
      episode.terminal!.reason = 'ko';
      episode.hp!.p1Final = winner === 'p1' ? episode.hp!.p1Start : 0;
      episode.hp!.p2Final = winner === 'p2' ? episode.hp!.p2Start : 0;
      episode.hp!.p1Dealt = episode.hp!.p2Start - episode.hp!.p2Final;
      episode.hp!.p2Dealt = episode.hp!.p1Start - episode.hp!.p1Final;
    });
    assert.equal(buildPvPReport(valid, meta()).meta.complete, true, `${phase} by ko must stay a full run`);
  }

  // Наблюдение #416, случай 1: финальная фаза, не являющаяся исходом раунда.
  const fighting = rewrite(episode => { episode.terminal!.phase = 'fighting'; });
  rejects(fighting, fighting[0]!.id, /terminal\.phase "fighting" is not a final outcome phase \(win\|loss\|draw\)/);

  // Наблюдение #416, случай 2: противоположная финальная фаза при верном
  // winner — исход p1 и победитель p1, но фаза loss.
  const flipped = rewrite(episode => {
    episode.outcome = 'p1';
    episode.outcomeReason = null;
    episode.terminal!.phase = 'loss';
    episode.terminal!.winner = 'p1';
  });
  rejects(flipped, flipped[0]!.id, /terminal\.phase "loss" contradicts the terminal winner "p1"/);

  // Наблюдение #416, случай 3: чужая причина финала — разрешены ko и time.
  const unknownReason = rewrite(episode => { episode.terminal!.reason = 'unknown' as unknown as 'ko' | 'time'; });
  rejects(unknownReason, unknownReason[0]!.id, /terminal\.reason "unknown" is not a final reason \(ko\|time\)/);

  // Отрицательное и нечисловое время финала.
  const negativeAt = rewrite(episode => { episode.terminal!.at = -10; });
  rejects(negativeAt, negativeAt[0]!.id, /terminal\.at -10 is not a non-negative number/);
  const stringAt = rewrite(episode => { episode.terminal!.at = '12' as unknown as number; });
  rejects(stringAt, stringAt[0]!.id, /terminal\.at "12" is not a non-negative number/);

  // Штатная частичная диагностика сохранена: timeout без финала и invalid
  // с честным доигранным финалом контрактом terminal не отвергаются.
  const timedOut = rewrite(episode => {
    episode.outcome = 'timeout';
    episode.outcomeReason = 'no round result within the model budget';
    episode.terminal = null;
    episode.violations = [{ code: 'timeout', message: 'budget' }];
  });
  assert.equal(buildPvPReport(timedOut, meta()).meta.complete, false);
  const invalidFinished = rewrite(episode => {
    episode.outcome = 'invalid';
    episode.outcomeReason = 'failed-expectation: judge violation in a finished round';
    episode.violations = [{ code: 'failed-expectation', message: 'judge violation in a finished round' }];
  });
  assert.doesNotThrow(() => buildPvPReport(invalidFinished, meta()));
});

test('pvp balance: the final must be reachable from the delivered HP and time (#429)', () => {
  const episodes = realJabEpisodes();
  assert.ok(episodes.every(episode => episode.hp !== null), 'the fixture must carry HP');
  const rejects = (damaged: PvPEpisode[], id: string, fragment: RegExp): void => {
    assert.throws(() => buildPvPReport(damaged, meta()), (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      return message.includes(id) && fragment.test(message);
    }, `expected a rejection naming ${id}`);
  };
  const rewrite = (mutate: (episode: PvPEpisode) => void): PvPEpisode[] => {
    const local = structuredClone(episodes);
    for (const episode of local) mutate(episode);
    return local;
  };

  // Наблюдение #429, случай 1: KO при двух положительных HP (ничья без победителя).
  const phantomKo = rewrite(episode => {
    episode.terminal!.reason = 'ko';
    episode.hp!.p1Final = episode.hp!.p1Start;
    episode.hp!.p2Final = episode.hp!.p2Start;
    episode.hp!.p1Dealt = 0;
    episode.hp!.p2Dealt = 0;
  });
  rejects(phantomKo, phantomKo[0]!.id, /terminal\.reason "ko" without a winner contradicts the final HP/);

  // KO-победа с выжившим проигравшим: winner p1 при положительных HP обоих мест.
  const standingLoser = rewrite(episode => {
    episode.outcome = 'p1';
    episode.outcomeReason = null;
    episode.terminal!.phase = 'win';
    episode.terminal!.winner = 'p1';
    episode.terminal!.reason = 'ko';
    episode.hp!.p1Final = episode.hp!.p1Start;
    episode.hp!.p2Final = episode.hp!.p2Start;
    episode.hp!.p1Dealt = 0;
    episode.hp!.p2Dealt = 0;
  });
  rejects(standingLoser, standingLoser[0]!.id, /terminal\.reason "ko" with winner p1 contradicts the final HP/);

  // time при обнулённом HP: производство ставит ko при любом нулевом HP.
  // Честный таймер оставлен на месте, чтобы сработала именно HP-граница.
  const timeAtZeroHp = rewrite(episode => {
    episode.terminal!.reason = 'time';
    episode.terminal!.at = combatData.round.seconds;
    episode.activeFightingSeconds = combatData.round.seconds;
  });
  rejects(timeAtZeroHp, timeAtZeroHp[0]!.id, /terminal\.reason "time" contradicts the final HP/);

  // Исход, недостижимый из долей HP при честном time: победа места с меньшей долей.
  const losingWinner = rewrite(episode => {
    episode.outcome = 'p2';
    episode.outcomeReason = null;
    episode.terminal!.phase = 'loss';
    episode.terminal!.winner = 'p2';
    episode.terminal!.reason = 'time';
    episode.terminal!.at = combatData.round.seconds;
    episode.activeFightingSeconds = combatData.round.seconds;
    episode.hp!.p1Final = 160;
    episode.hp!.p2Final = 120;
  });
  rejects(losingWinner, losingWinner[0]!.id, /outcome "p2" contradicts the HP shares/);

  // Тайм-аут с донесённым финалом: утверждение «результата нет» против конечных данных.
  const timeoutWithFinal = rewrite(episode => {
    episode.outcome = 'timeout';
    episode.outcomeReason = 'no round result within the model budget';
    episode.violations = [{ code: 'timeout', message: 'budget' }];
  });
  rejects(timeoutWithFinal, timeoutWithFinal[0]!.id, /outcome "timeout" claims no round result but carries a terminal state/);

  // Наблюдение #429, случай 2: время финала за бюджетом плана.
  const overdue = rewrite(episode => { episode.terminal!.at = 1000000; });
  rejects(overdue, overdue[0]!.id, /terminal\.at 1000000 exceeds the plan budget 100s/);

  // Время в бюджете, но за длительностью активного боя эпизода.
  const stretched = rewrite(episode => { episode.terminal!.at = 95; });
  rejects(stretched, stretched[0]!.id, /terminal\.at 95 exceeds the episode fighting duration/);

  // Штатные данные проходят: честная ничья по времени с двумя живыми местами
  // и равными долями HP остаётся полным прогоном. Честный time-финал стоит
  // на истёкшем таймере каталога (#437): часы боя вровень с временем финала.
  const timeDraw = rewrite(episode => {
    episode.terminal!.reason = 'time';
    episode.terminal!.at = combatData.round.seconds;
    episode.activeFightingSeconds = combatData.round.seconds;
    episode.hp!.p1Final = episode.hp!.p1Start;
    episode.hp!.p2Final = episode.hp!.p2Start;
    episode.hp!.p1Dealt = 0;
    episode.hp!.p2Dealt = 0;
  });
  assert.equal(buildPvPReport(timeDraw, meta()).meta.complete, true);

  // Диагностика без метрик сохранена: timeout без финала и HP — неполный, но валидный.
  const diagnostic = rewrite(episode => {
    episode.outcome = 'timeout';
    episode.outcomeReason = 'no round result within the model budget';
    episode.terminal = null;
    episode.hp = null;
    episode.metrics = null;
    episode.violations = [{ code: 'timeout', message: 'budget' }];
  });
  assert.equal(buildPvPReport(diagnostic, meta()).meta.complete, false);
});

test('pvp balance: a time final must sit at the catalog round clock (#437)', () => {
  // Наблюдение #437: в производстве причина time ставится только истечением
  // таймера (`RoundLifecycle.finish` при `remaining === 0`), поэтому time-финал
  // обязан стоять на длительности раунда каталога с допуском в один шаг.
  const base = structuredClone(realJabEpisodes());
  for (const episode of base) {
    episode.terminal!.reason = 'time';
    episode.terminal!.at = combatData.round.seconds;
    episode.activeFightingSeconds = combatData.round.seconds;
    episode.hp!.p1Final = episode.hp!.p1Start;
    episode.hp!.p2Final = episode.hp!.p2Start;
    episode.hp!.p1Dealt = 0;
    episode.hp!.p2Dealt = 0;
  }
  assert.equal(buildPvPReport(base, meta()).meta.complete, true);

  // Контроль: штатный KO-финал привязан к HP, а не к таймеру, и не сверяется.
  assert.equal(buildPvPReport(structuredClone(realJabEpisodes()), meta()).meta.complete, true);

  const rewrite = (at: number): PvPEpisode[] => {
    const local = structuredClone(base);
    for (const episode of local) episode.terminal!.at = at;
    return local;
  };
  // Край допуска в один шаг с обеих сторон остаётся честным time-финалом.
  assert.equal(buildPvPReport(rewrite(combatData.round.seconds - STEP), meta()).meta.complete, true);
  assert.equal(buildPvPReport(rewrite(combatData.round.seconds + STEP), meta()).meta.complete, true);

  const rejects = (at: number): void => {
    const damaged = rewrite(at);
    assert.throws(() => buildPvPReport(damaged, meta()), (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      return message.includes(damaged[0]!.id)
        && message.includes(`terminal.at ${at} does not match the round duration ${combatData.round.seconds}s for reason "time"`);
    }, `expected a rejection naming terminal.at ${at}`);
  };
  // Шаг за допуском в обе стороны и наблюдение #437 (time-финал на 1-й секунде).
  rejects(combatData.round.seconds - 2 * STEP);
  rejects(combatData.round.seconds + 2 * STEP);
  rejects(1);
});

test('pvp balance: a finished episode must carry a valid active fighting duration (#475)', () => {
  const episodes = realJabEpisodes();
  assert.ok(episodes.every(episode => episode.terminal !== null), 'the fixture must carry terminals');
  const rejects = (damaged: PvPEpisode[], id: string, fragment: RegExp): void => {
    assert.throws(() => buildPvPReport(damaged, meta()), (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      return message.includes(id) && fragment.test(message);
    }, `expected a rejection naming ${id}`);
  };
  const rewrite = (mutate: (episode: PvPEpisode) => void): PvPEpisode[] => {
    const local = structuredClone(episodes);
    for (const episode of local) mutate(episode);
    return local;
  };

  // Наблюдение #475: у KO-строки стёрта длительность активного боя — строка
  // выпадала из замера, а отчёт проходил как полный baseline.
  const erasedKo = structuredClone(episodes);
  erasedKo[0]!.activeFightingSeconds = null;
  rejects(erasedKo, erasedKo[0]!.id, /activeFightingSeconds null is not a non-negative number for a finished outcome/);

  // Час-исход (ничья по таймеру каталога) подчиняется тому же требованию.
  const timeDraw = rewrite(episode => {
    episode.outcome = 'draw';
    episode.outcomeReason = null;
    episode.terminal!.phase = 'draw';
    episode.terminal!.winner = null;
    episode.terminal!.reason = 'time';
    episode.terminal!.at = combatData.round.seconds;
    episode.activeFightingSeconds = combatData.round.seconds;
    episode.hp!.p1Final = episode.hp!.p1Start;
    episode.hp!.p2Final = episode.hp!.p2Start;
    episode.hp!.p1Dealt = 0;
    episode.hp!.p2Dealt = 0;
  });
  assert.equal(buildPvPReport(timeDraw, meta()).meta.complete, true);
  const erasedDraw = structuredClone(timeDraw);
  for (const episode of erasedDraw) episode.activeFightingSeconds = null;
  rejects(erasedDraw, erasedDraw[0]!.id, /activeFightingSeconds null is not a non-negative number/);

  // Нечисловая и отрицательная длительность — повреждённые данные: нечисловое
  // значение раньше проходило молча, отрицательное падало чужой причиной.
  const stringy = rewrite(episode => { episode.activeFightingSeconds = '12' as unknown as number; });
  rejects(stringy, stringy[0]!.id, /activeFightingSeconds "12" is not a non-negative number/);
  const negative = rewrite(episode => { episode.activeFightingSeconds = -1; });
  rejects(negative, negative[0]!.id, /activeFightingSeconds -1 is not a non-negative number/);

  // Диагностическая неполнота сохранена: timeout и invalid без измерений —
  // валидные строки неполного отчёта, а не повреждённые данные.
  const timedOut = rewrite(episode => {
    episode.outcome = 'timeout';
    episode.outcomeReason = 'no round result within the model budget';
    episode.terminal = null;
    episode.activeFightingSeconds = null;
    episode.hp = null;
    episode.metrics = null;
    episode.violations = [{ code: 'timeout', message: 'budget' }];
  });
  assert.equal(buildPvPReport(timedOut, meta()).meta.complete, false);
  const invalidNoMeasure = rewrite(episode => {
    episode.outcome = 'invalid';
    episode.outcomeReason = 'missing pvp stats';
    episode.terminal = null;
    episode.activeFightingSeconds = null;
    episode.hp = null;
    episode.metrics = null;
  });
  assert.doesNotThrow(() => buildPvPReport(invalidNoMeasure, meta()));
  assert.equal(buildPvPReport(invalidNoMeasure, meta()).meta.complete, false);
});

test('pvp balance: rows contradicting the report observation or rules id are damaged data (#391)', () => {
  const episodes = realJabEpisodes();

  // Одна строка с чужой задержкой наблюдения при общих meta (наблюдение #391).
  const delayed = structuredClone(episodes);
  delayed[1]!.observation.delayMs = 999;
  assert.throws(() => buildPvPReport(delayed, meta()),
    /pvp-bb-jab-pressure\+jab-pressure-R-s9011: observation\.delayMs 999 does not match the report observation \(150\)/);

  // Интервал решений и смещение seed места — те же продублированные условия.
  const offset = structuredClone(episodes);
  offset[0]!.observation.seatSeedOffset = 7;
  assert.throws(() => buildPvPReport(offset, meta()),
    /-L-s9011: observation\.seatSeedOffset 7 does not match the report observation \(/);
  const interval = structuredClone(episodes);
  interval[1]!.observation.decisionIntervalMs = 50;
  assert.throws(() => buildPvPReport(interval, meta()),
    /-R-s9011: observation\.decisionIntervalMs 50 does not match the report observation \(100\)/);

  // Чужой идентификатор правил: версия и kind при прежнем составе мест.
  const reversioned = structuredClone(episodes);
  reversioned[1]!.rules.version = 999;
  assert.throws(() => buildPvPReport(reversioned, meta()),
    /-R-s9011: rules\.version 999 does not match the report rules \(1\)/);
  const rekinded = structuredClone(episodes);
  rekinded[0]!.rules.kind = 'other-combat';
  assert.throws(() => buildPvPReport(rekinded, meta()),
    /-L-s9011: rules\.kind "other-combat" does not match the report rules \("mu-boxer-combat"\)/);

  // Порча общей метаинформации при честных строках: подпись отчёта лжива.
  assert.throws(() => buildPvPReport(structuredClone(episodes), { ...meta(), observation: { ...meta().observation, delayMs: 999 } }),
    /-L-s9011: observation\.delayMs 150 does not match the report observation \(999\)/);
  assert.throws(() => buildPvPReport(structuredClone(episodes), { ...meta(), rules: { ...meta().rules, version: 999 } }),
    /-L-s9011: rules\.version 1 does not match the report rules \(999\)/);

  // Проверка — согласованность, а не конкретные значения: согласованный
  // нестандартный режим наблюдения остаётся полным baseline.
  const custom = structuredClone(episodes);
  for (const episode of custom) episode.observation.delayMs = 250;
  const customReport = buildPvPReport(custom, { ...meta(), observation: { ...meta().observation, delayMs: 250 } });
  assert.equal(customReport.meta.complete, true);
});

test('pvp balance: the baseline plan keeps both cross permutations and the whiff pair (#308)', () => {
  // Штатные оси baseline-сбора: обе перестановки jab/guard и обе перестановки
  // пары «давление/промах→ответ» обязаны быть ячейками плана, а не чужими эпизодами.
  const pairings = parsePairings(PVP_BASELINE_PAIRINGS.join(','));
  const keys = pairings.map(pair => `${pair.p1}+${pair.p2}`);
  assert.ok(keys.includes('jab-pressure+guard') && keys.includes('guard+jab-pressure'),
    `both jab/guard permutations must be in the baseline plan: ${keys.join(', ')}`);
  assert.ok(keys.includes('jab-pressure+whiff-punish') && keys.includes('whiff-punish+jab-pressure'),
    `both whiff-punish permutations must be in the baseline plan: ${keys.join(', ')}`);
  const plan = buildPvPPlan({
    matchups: [{ p1: 'boxer', p2: 'boxer' }],
    pairings, arrangements: ['p1-left', 'p1-right'], seeds: [9011], timeoutSeconds: 100,
  });
  const ids = new Set(plan.map(entry => entry.id));
  for (const pair of ['jab-pressure+guard', 'guard+jab-pressure', 'jab-pressure+whiff-punish', 'whiff-punish+jab-pressure']) {
    for (const side of ['L', 'R']) {
      assert.ok(ids.has(`pvp-bb-${pair}-${side}-s9011`), `missing plan cell pvp-bb-${pair}-${side}-s9011`);
    }
  }
});

test('pvp balance: the whiff-punish pair runs as a complete small matrix', () => {
  // Профильная регрессия (#308): маленькая полная матрица новой пары в обоих
  // расположениях сходится в coverage и играет до финальных исходов.
  const plan = buildPvPPlan({
    matchups: [{ p1: 'boxer', p2: 'boxer' }],
    pairings: [{ p1: 'jab-pressure', p2: 'whiff-punish' }, { p1: 'whiff-punish', p2: 'jab-pressure' }],
    arrangements: ['p1-left', 'p1-right'], seeds: [9011], timeoutSeconds: 100,
  });
  const episodes = plan.map(entry => collectEpisode(runPvPScenario({
    id: entry.id,
    title: `whiff pair regression ${entry.pair.p1} vs ${entry.pair.p2} (${entry.arrangement}, seed ${entry.seed})`,
    timeout: entry.timeoutSeconds + 15,
    options: {
      matchup: entry.matchup, strategies: entry.pair, seed: entry.seed,
      arrangement: entry.arrangement, timeoutSeconds: entry.timeoutSeconds,
    },
  }), entry, 'testrev'));
  const whiffMeta: ReportMeta = {
    command: 'node tests/bots/pvp-balance-cli.ts (whiff regression)',
    commit: 'testrev',
    rules: catalogPvPRules(),
    observation: { delayMs: 150, decisionIntervalMs: 100, seatSeedOffset: SEAT_SEED_OFFSET },
    plan: {
      matchups: ['bb'],
      pairings: ['jab-pressure+whiff-punish', 'whiff-punish+jab-pressure'],
      arrangements: ['p1-left', 'p1-right'],
      seeds: [9011], timeoutSeconds: 100, requested: 4, episodes: 4,
    },
    diagnostic: false,
  };
  const report = buildPvPReport(episodes, whiffMeta);
  assert.equal(report.meta.complete, true, JSON.stringify(report.meta.coverage));
  // Сценарий промаха реально сыгран: у наказующей стороны есть свои попадания,
  // у давления — свои промахи, в обеих перестановках мест.
  for (const episode of episodes) {
    const punisher = episode.pair.p1 === 'whiff-punish' ? episode.metrics!.p1 : episode.metrics!.p2;
    const jabber = episode.pair.p1 === 'jab-pressure' ? episode.metrics!.p1 : episode.metrics!.p2;
    assert.ok(jabber.misses >= 1, `${episode.id}: the jabber must whiff (got ${jabber.misses})`);
    assert.ok(punisher.hits >= 1, `${episode.id}: the punisher must land an answer (got ${punisher.hits})`);
  }
  // Перестановка мест остаётся точным зеркалом: пары L/R совпадают по метрикам.
  const bySide = (side: string) => episodes.filter(episode => episode.id.endsWith(side));
  const [left, right] = [bySide('-L'), bySide('-R')];
  assert.equal(left.length, right.length);
  for (const episode of left) {
    const mirror = right.find(candidate => candidate.pair.p1 === episode.pair.p1)!;
    assert.equal(mirror.metrics!.p1.hits, episode.metrics!.p1.hits, `${episode.id}: L/R hits must mirror`);
    assert.equal(mirror.metrics!.p2.hits, episode.metrics!.p2.hits, `${episode.id}: L/R hits must mirror`);
    assert.equal(mirror.outcome, episode.outcome, `${episode.id}: L/R outcomes must mirror`);
  }
});

test('pvp balance CLI: full run aggregates back, truncated and damaged reports never pass as complete', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Полный штатный прогон маленькой матрицы: exit 0, coverage сходится, агрегация согласна.
  const fullRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure',
    '--arrangements', 'p1-left,p1-right', '--seeds', '9011',
    '--out', join(artifactDir, 'pvp-balance-smoke.json'),
  ]);
  assert.equal(fullRun.status, 0, fullRun.stderr);
  const full = JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke.json'), 'utf8')) as { meta: PvPMeta };
  assert.equal(full.meta.complete, true);
  assert.deepEqual(full.meta.coverage, { requested: 2, covered: 2, missing: [], foreign: [] });
  const aggregateRun = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke.json')]);
  assert.equal(aggregateRun.status, 0, aggregateRun.stderr);
  assert.ok(aggregateRun.stdout.includes('полный прогон (2/2 ячеек плана'), aggregateRun.stdout);

  // Обрезка до одного эпизода без диагностики: не полный успех, отчёт написан для разбора.
  const shortRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure,guard+guard',
    '--arrangements', 'p1-left', '--seeds', '9011', '--max-episodes', '1',
    '--out', join(artifactDir, 'pvp-balance-smoke-short.json'),
  ]);
  assert.equal(shortRun.status, 1, shortRun.stderr);
  assert.ok(shortRun.stderr.includes('sample is incomplete: 1/2 plan cells'), shortRun.stderr);
  const short = JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke-short.json'), 'utf8')) as { meta: PvPMeta };
  assert.equal(short.meta.complete, false);
  assert.equal(short.meta.plan.episodes, 1);

  // Та же обрезка с --diagnostic: удобный диагностический режим сохранён.
  const diagnosticRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure,guard+guard',
    '--arrangements', 'p1-left', '--seeds', '9011', '--max-episodes', '1', '--diagnostic',
    '--out', join(artifactDir, 'pvp-balance-smoke-short-diagnostic.json'),
  ]);
  assert.equal(diagnosticRun.status, 0, diagnosticRun.stderr);
  const diagnostic = JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke-short-diagnostic.json'), 'utf8')) as { meta: PvPMeta };
  assert.equal(diagnostic.meta.diagnostic, true);
  assert.equal(diagnostic.meta.complete, false);

  // Подменённый отчёт (наблюдение issue #307): полный meta + один эпизод, без summary/seats.
  // Хранимое покрытие полного прогона расходится с пересчётом по донесённым эпизодам —
  // файл повреждён и отвергается явно, как и расходящиеся summary/seats.
  const substituted = JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke.json'), 'utf8')) as Record<string, unknown>;
  substituted.episodes = (substituted.episodes as unknown[]).slice(0, 1);
  delete substituted.summary;
  delete substituted.seats;
  const substitutedPath = join(artifactDir, 'pvp-balance-smoke-substituted.json');
  writeFileSync(substitutedPath, JSON.stringify(substituted, null, 1));
  const substitutedRun = run(['--aggregate', substitutedPath]);
  assert.equal(substitutedRun.status, 2, substitutedRun.stderr);
  assert.ok(substitutedRun.stderr.includes('stored coverage does not match the recomputed plan coverage'), substitutedRun.stderr);

  // Подмена с подогнанным coverage, но без диагностической метки: неполная выборка, exit 1.
  const adjusted = structuredClone(substituted) as { meta: PvPMeta };
  adjusted.meta = structuredClone(full).meta;
  adjusted.meta.plan.episodes = 1;
  adjusted.meta.coverage = { requested: 2, covered: 1, missing: ['pvp-bb-jab-pressure+jab-pressure-R-s9011'], foreign: [] };
  const adjustedPath = join(artifactDir, 'pvp-balance-smoke-adjusted.json');
  writeFileSync(adjustedPath, JSON.stringify(adjusted, null, 1));
  const adjustedRun = run(['--aggregate', adjustedPath]);
  assert.equal(adjustedRun.status, 1, adjustedRun.stderr);
  assert.ok(adjustedRun.stdout.includes('НЕПОЛНАЯ (1/2 ячеек плана'), adjustedRun.stdout);

  // Пустая и повреждённая выборка, тайм-аут: явные отказы, а не успех.
  const emptyPath = join(artifactDir, 'pvp-balance-smoke-empty.json');
  writeFileSync(emptyPath, JSON.stringify({ ...substituted, episodes: [] }, null, 1));
  const emptyRun = run(['--aggregate', emptyPath]);
  assert.equal(emptyRun.status, 2, emptyRun.stderr);
  assert.ok(emptyRun.stderr.includes('sample is empty'), emptyRun.stderr);

  const foreignAxes = structuredClone(full);
  foreignAxes.meta = { ...foreignAxes.meta, plan: { ...foreignAxes.meta.plan, pairings: ['sniper+guard'] } };
  const foreignAxesPath = join(artifactDir, 'pvp-balance-smoke-bad-axes.json');
  writeFileSync(foreignAxesPath, JSON.stringify(foreignAxes, null, 1));
  const foreignAxesRun = run(['--aggregate', foreignAxesPath]);
  assert.equal(foreignAxesRun.status, 2, foreignAxesRun.stderr);
  assert.ok(foreignAxesRun.stderr.includes('unknown value "sniper+guard"'), foreignAxesRun.stderr);

  const timeoutRun = run([
    '--matchups', 'bb', '--pairings', 'idle+idle',
    '--arrangements', 'p1-left', '--seeds', '9011', '--timeout', '2',
    '--out', join(artifactDir, 'pvp-balance-smoke-timeout.json'),
  ]);
  assert.equal(timeoutRun.status, 1, timeoutRun.stderr);
  assert.ok(timeoutRun.stderr.includes('1 timeout'), timeoutRun.stderr);
});

test('pvp balance CLI: a plan id with foreign parameters is damaged data, not a baseline (#352)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Контроль: полный штатный прогон маленькой матрицы агрегируется как полный.
  const fullRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure',
    '--arrangements', 'p1-left,p1-right', '--seeds', '9011',
    '--out', join(artifactDir, 'pvp-balance-smoke352.json'),
  ]);
  assert.equal(fullRun.status, 0, fullRun.stderr);
  const aggregateRun = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke352.json'), '--format', 'json']);
  assert.equal(aggregateRun.status, 0, aggregateRun.stderr);

  interface SmokeReport { episodes: Array<{ id: string; arrangement: string; pair: { p1: string; p2: string }; seed: number }> }
  const readReport = (): SmokeReport =>
    JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke352.json'), 'utf8')) as SmokeReport;

  // Подменённый seed при прежнем id (наблюдение #352): meta и episodes нетронуты,
  // exit 2 и причина с параметрами без --diagnostic.
  const reseeded = readReport();
  reseeded.episodes[0]!.seed = 42;
  const reseededPath = join(artifactDir, 'pvp-balance-smoke352-seed.json');
  writeFileSync(reseededPath, JSON.stringify(reseeded, null, 1));
  const reseededRun = run(['--aggregate', reseededPath]);
  assert.equal(reseededRun.status, 2, reseededRun.stderr);
  assert.ok(reseededRun.stderr.includes('pvp-bb-jab-pressure+jab-pressure-L-s9011: seed 42 does not match the plan cell (seed 9011)'), reseededRun.stderr);

  // Неверное расположение при прежнем id.
  const moved = readReport();
  moved.episodes[1]!.arrangement = 'p1-left';
  const movedPath = join(artifactDir, 'pvp-balance-smoke352-arrangement.json');
  writeFileSync(movedPath, JSON.stringify(moved, null, 1));
  const movedRun = run(['--aggregate', movedPath]);
  assert.equal(movedRun.status, 2, movedRun.stderr);
  assert.ok(movedRun.stderr.includes('arrangement "p1-left" does not match the plan cell ("p1-right")'), movedRun.stderr);

  // Неверные стратегии при прежнем id.
  const respair = readReport();
  respair.episodes[0]!.pair = { p1: 'guard', p2: 'jab-pressure' };
  const respairPath = join(artifactDir, 'pvp-balance-smoke352-pair.json');
  writeFileSync(respairPath, JSON.stringify(respair, null, 1));
  const respairRun = run(['--aggregate', respairPath]);
  assert.equal(respairRun.status, 2, respairRun.stderr);
  assert.ok(respairRun.stderr.includes('strategies guard+jab-pressure do not match the plan cell (jab-pressure+jab-pressure)'), respairRun.stderr);
});

test('pvp balance CLI: relabeled categories are damaged data, honest diagnostic fixtures aggregate (#375)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Контроль: валидный исходный baseline с честными категориями агрегируется как полный.
  const fullRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure',
    '--arrangements', 'p1-left,p1-right', '--seeds', '9011',
    '--out', join(artifactDir, 'pvp-balance-smoke375.json'),
  ]);
  assert.equal(fullRun.status, 0, fullRun.stderr);
  const aggregateRun = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke375.json')]);
  assert.equal(aggregateRun.status, 0, aggregateRun.stderr);
  assert.ok(aggregateRun.stdout.includes('полный прогон (2/2 ячеек плана'), aggregateRun.stdout);

  interface SmokeReport { episodes: Array<{ id: string; category: string }> }
  const readReport = (): SmokeReport =>
    JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke375.json'), 'utf8')) as SmokeReport;

  // Одна неверная категория при прежнем id: явная причина, exit 2.
  const relabeled = readReport();
  relabeled.episodes.find(episode => episode.id.includes('-R-'))!.category = 'natural';
  const relabeledPath = join(artifactDir, 'pvp-balance-smoke375-category.json');
  writeFileSync(relabeledPath, JSON.stringify(relabeled, null, 1));
  const relabeledRun = run(['--aggregate', relabeledPath]);
  assert.equal(relabeledRun.status, 2, relabeledRun.stderr);
  assert.ok(relabeledRun.stderr.includes(
    'pvp-bb-jab-pressure+jab-pressure-R-s9011: category "natural" does not match the plan cell conditions ("fixture")',
  ), relabeledRun.stderr);

  // Полная переустановка fixture→natural (наблюдение #375): не полный baseline, exit 2.
  const allNatural = readReport();
  for (const episode of allNatural.episodes) episode.category = 'natural';
  const allNaturalPath = join(artifactDir, 'pvp-balance-smoke375-all-natural.json');
  writeFileSync(allNaturalPath, JSON.stringify(allNatural, null, 1));
  const allNaturalRun = run(['--aggregate', allNaturalPath]);
  assert.equal(allNaturalRun.status, 2, allNaturalRun.stderr);
  assert.ok(allNaturalRun.stderr.includes(
    'pvp-bb-jab-pressure+jab-pressure-R-s9011: category "natural" does not match the plan cell conditions ("fixture")',
  ), allNaturalRun.stderr);

  // Валидный диагностический fixture-прогон: зеркальная матрица с честными
  // категориями собирается и агрегируется как полный помеченный прогон.
  const diagnosticRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure',
    '--arrangements', 'p1-right', '--seeds', '9011', '--diagnostic',
    '--out', join(artifactDir, 'pvp-balance-smoke375-diagnostic.json'),
  ]);
  assert.equal(diagnosticRun.status, 0, diagnosticRun.stderr);
  const diagnostic = JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke375-diagnostic.json'), 'utf8')) as
    { meta: PvPMeta; episodes: Array<{ category: string }> };
  assert.equal(diagnostic.meta.diagnostic, true);
  assert.equal(diagnostic.meta.complete, true);
  assert.ok(diagnostic.episodes.every(episode => episode.category === 'fixture'));
  const diagnosticAggregate = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke375-diagnostic.json')]);
  assert.equal(diagnosticAggregate.status, 0, diagnosticAggregate.stderr);
});

test('pvp balance CLI: a mixed-revision report is damaged data, uniform local unknown aggregates (#376)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Контроль: штатный сохранённый отчёт агрегируется как полный.
  const fullRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure',
    '--arrangements', 'p1-left,p1-right', '--seeds', '9011',
    '--out', join(artifactDir, 'pvp-balance-smoke376.json'),
  ]);
  assert.equal(fullRun.status, 0, fullRun.stderr);
  const aggregateRun = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke376.json')]);
  assert.equal(aggregateRun.status, 0, aggregateRun.stderr);
  assert.ok(aggregateRun.stdout.includes('полный прогон (2/2 ячеек плана'), aggregateRun.stdout);

  interface SmokeReport { meta: { commit: string }; episodes: Array<{ id: string; commit: string }> }
  const readReport = (): SmokeReport =>
    JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke376.json'), 'utf8')) as SmokeReport;
  const rowCommit = readReport().episodes[0]!.commit;

  // Смешанная ревизия (наблюдение #376): у одной строки другой непустой commit
  // при прежнем составе, ID и результатах — exit 2 с id строки и причиной.
  const mixed = readReport();
  mixed.episodes[1]!.commit = `${rowCommit}-previous`;
  const mixedPath = join(artifactDir, 'pvp-balance-smoke376-mixed.json');
  writeFileSync(mixedPath, JSON.stringify(mixed, null, 1));
  const mixedRun = run(['--aggregate', mixedPath]);
  assert.equal(mixedRun.status, 2, mixedRun.stderr);
  assert.ok(mixedRun.stderr.includes(
    `pvp-bb-jab-pressure+jab-pressure-R-s9011: commit "${rowCommit}-previous" does not match the report revision ("${rowCommit}")`,
  ), mixedRun.stderr);

  // Локальный прогон без Git: единообразный явный `unknown` агрегируется как полный.
  const local = readReport();
  local.meta.commit = 'unknown';
  for (const episode of local.episodes) episode.commit = 'unknown';
  const localPath = join(artifactDir, 'pvp-balance-smoke376-local-unknown.json');
  writeFileSync(localPath, JSON.stringify(local, null, 1));
  const localRun = run(['--aggregate', localPath]);
  assert.equal(localRun.status, 0, localRun.stderr);
  assert.ok(localRun.stdout.includes('полный прогон (2/2 ячеек плана'), localRun.stdout);

  // Общая ревизия не совпадает со всеми строками: подпись отчёта лжива — exit 2.
  const resigned = readReport();
  resigned.meta.commit = 'deadbee';
  const resignedPath = join(artifactDir, 'pvp-balance-smoke376-resigned.json');
  writeFileSync(resignedPath, JSON.stringify(resigned, null, 1));
  const resignedRun = run(['--aggregate', resignedPath]);
  assert.equal(resignedRun.status, 2, resignedRun.stderr);
  assert.ok(resignedRun.stderr.includes(
    `commit "${rowCommit}" does not match the report revision ("deadbee")`,
  ), resignedRun.stderr);
});

test('pvp balance CLI: a final outcome without an agreeing terminal is damaged data (#392)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Контроль: валидный полный отчёт агрегируется как полный, диагностическая
  // усечённая выборка остаётся штатной (exit 0 с меткой).
  const fullRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure',
    '--arrangements', 'p1-left,p1-right', '--seeds', '9011',
    '--out', join(artifactDir, 'pvp-balance-smoke392.json'),
  ]);
  assert.equal(fullRun.status, 0, fullRun.stderr);
  const controlRun = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke392.json')]);
  assert.equal(controlRun.status, 0, controlRun.stderr);
  assert.ok(controlRun.stdout.includes('полный прогон (2/2 ячеек плана'), controlRun.stdout);
  const truncatedRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure,guard+guard',
    '--arrangements', 'p1-left', '--seeds', '9011', '--max-episodes', '1', '--diagnostic',
    '--out', join(artifactDir, 'pvp-balance-smoke392-diagnostic.json'),
  ]);
  assert.equal(truncatedRun.status, 0, truncatedRun.stderr);
  const truncatedAggregate = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke392-diagnostic.json')]);
  assert.equal(truncatedAggregate.status, 0, truncatedAggregate.stderr);

  interface Smoke392 {
    episodes: Array<{
      id: string; outcome: string; outcomeReason: string | null;
      terminal: { winner: string | null } | null;
    }>;
    summary?: unknown;
    seats?: unknown;
  }
  const readReport = (): Smoke392 =>
    JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke392.json'), 'utf8')) as Smoke392;
  const aggregateDamaged = (name: string, report: Smoke392): CliRun => {
    const path = join(artifactDir, `pvp-balance-smoke392-${name}.json`);
    writeFileSync(path, JSON.stringify(report, null, 1));
    return run(['--aggregate', path]);
  };

  // Наблюдение #392, случай 1: у строки с финальным исходом стёрт terminal —
  // exit 2 с id строки.
  const noFinal = readReport();
  const erased = noFinal.episodes[0]!;
  erased.terminal = null;
  const noFinalRun = aggregateDamaged('no-final', noFinal);
  assert.equal(noFinalRun.status, 2, noFinalRun.stderr);
  assert.ok(noFinalRun.stderr.includes(erased.id), noFinalRun.stderr);
  assert.ok(noFinalRun.stderr.includes(`outcome "${erased.outcome}" claims a final result without a terminal state`), noFinalRun.stderr);

  // Наблюдение #392, случай 2: заявлен победой p1, а финал отдаёт победу p2 —
  // exit 2 с id строки и причиной.
  const swapped = readReport();
  const conflicted = swapped.episodes[0]!;
  conflicted.outcome = 'p1';
  conflicted.outcomeReason = null;
  conflicted.terminal!.winner = 'p2';
  const swappedRun = aggregateDamaged('winner-conflict', swapped);
  assert.equal(swappedRun.status, 2, swappedRun.stderr);
  assert.ok(swappedRun.stderr.includes(conflicted.id), swappedRun.stderr);
  assert.ok(swappedRun.stderr.includes('outcome "p1" contradicts the terminal winner "p2"'), swappedRun.stderr);

  // Ничья с победителем в финале: тоже противоречие, exit 2.
  const claimedDraw = readReport();
  const drawRow = claimedDraw.episodes[1]!;
  drawRow.outcome = 'draw';
  drawRow.outcomeReason = null;
  drawRow.terminal!.winner = 'p1';
  const claimedDrawRun = aggregateDamaged('draw-conflict', claimedDraw);
  assert.equal(claimedDrawRun.status, 2, claimedDrawRun.stderr);
  assert.ok(claimedDrawRun.stderr.includes(drawRow.id), claimedDrawRun.stderr);
  assert.ok(claimedDrawRun.stderr.includes('outcome "draw" contradicts the terminal winner "p1"'), claimedDrawRun.stderr);

  // Согласованная ничья (финал без победителя) валидна: отчёт остаётся полным.
  const honestDraw = readReport();
  delete honestDraw.summary;
  delete honestDraw.seats;
  for (const episode of honestDraw.episodes) {
    episode.outcome = 'draw';
    episode.outcomeReason = null;
    episode.terminal!.winner = null;
  }
  const honestDrawRun = aggregateDamaged('honest-draw', honestDraw);
  assert.equal(honestDrawRun.status, 0, honestDrawRun.stderr);
  assert.ok(honestDrawRun.stdout.includes('полный прогон (2/2 ячеек плана, все исходы финальные)'), honestDrawRun.stdout);
});

test('pvp balance CLI: a terminal contradicting the production final contract is damaged data (#416)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Контроль: валидный полный отчёт агрегируется как полный, диагностическая
  // усечённая выборка остаётся штатной (exit 0 с меткой).
  const fullRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure',
    '--arrangements', 'p1-left,p1-right', '--seeds', '9011',
    '--out', join(artifactDir, 'pvp-balance-smoke416.json'),
  ]);
  assert.equal(fullRun.status, 0, fullRun.stderr);
  const controlRun = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke416.json')]);
  assert.equal(controlRun.status, 0, controlRun.stderr);
  assert.ok(controlRun.stdout.includes('полный прогон (2/2 ячеек плана'), controlRun.stdout);
  const truncatedRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure,guard+guard',
    '--arrangements', 'p1-left', '--seeds', '9011', '--max-episodes', '1', '--diagnostic',
    '--out', join(artifactDir, 'pvp-balance-smoke416-diagnostic.json'),
  ]);
  assert.equal(truncatedRun.status, 0, truncatedRun.stderr);
  const truncatedAggregate = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke416-diagnostic.json')]);
  assert.equal(truncatedAggregate.status, 0, truncatedAggregate.stderr);

  interface Smoke416 {
    episodes: Array<{
      id: string; outcome: string;
      terminal: { phase: string; winner: string | null; reason: string; at: number } | null;
    }>;
  }
  const readReport = (): Smoke416 =>
    JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke416.json'), 'utf8')) as Smoke416;
  const aggregateDamaged = (name: string, report: Smoke416): CliRun => {
    const path = join(artifactDir, `pvp-balance-smoke416-${name}.json`);
    writeFileSync(path, JSON.stringify(report, null, 1));
    return run(['--aggregate', path]);
  };

  // Наблюдение #416, случай 1: финальная фаза «fighting» при верном победителе —
  // exit 2 с id строки и полем.
  const fighting = readReport();
  const fightingRow = fighting.episodes[0]!;
  fightingRow.terminal!.phase = 'fighting';
  const fightingRun = aggregateDamaged('phase-fighting', fighting);
  assert.equal(fightingRun.status, 2, fightingRun.stderr);
  assert.ok(fightingRun.stderr.includes(fightingRow.id), fightingRun.stderr);
  assert.ok(fightingRun.stderr.includes('terminal.phase "fighting" is not a final outcome phase'), fightingRun.stderr);

  // Наблюдение #416, случай 2: противоположная финальная фаза при верном
  // winner (исход p1, победитель p1, фаза loss) — exit 2.
  const flipped = readReport();
  const flippedRow = flipped.episodes[0]!;
  flippedRow.outcome = 'p1';
  flippedRow.terminal!.winner = 'p1';
  flippedRow.terminal!.phase = 'loss';
  const flippedRun = aggregateDamaged('phase-flipped', flipped);
  assert.equal(flippedRun.status, 2, flippedRun.stderr);
  assert.ok(flippedRun.stderr.includes(flippedRow.id), flippedRun.stderr);
  assert.ok(flippedRun.stderr.includes('terminal.phase "loss" contradicts the terminal winner "p1"'), flippedRun.stderr);

  // Наблюдение #416, случай 3: чужая причина финала — exit 2 с полем.
  const unknownReason = readReport();
  const reasonRow = unknownReason.episodes[0]!;
  reasonRow.terminal!.reason = 'unknown';
  const reasonRun = aggregateDamaged('reason-unknown', unknownReason);
  assert.equal(reasonRun.status, 2, reasonRun.stderr);
  assert.ok(reasonRun.stderr.includes(reasonRow.id), reasonRun.stderr);
  assert.ok(reasonRun.stderr.includes('terminal.reason "unknown" is not a final reason'), reasonRun.stderr);

  // Отрицательное время финала — exit 2 с полем.
  const negativeAt = readReport();
  const negativeRow = negativeAt.episodes[0]!;
  negativeRow.terminal!.at = -10;
  const negativeRun = aggregateDamaged('at-negative', negativeAt);
  assert.equal(negativeRun.status, 2, negativeRun.stderr);
  assert.ok(negativeRun.stderr.includes(negativeRow.id), negativeRun.stderr);
  assert.ok(negativeRun.stderr.includes('terminal.at -10 is not a non-negative number'), negativeRun.stderr);

  // Нечисловое время финала — exit 2 с полем.
  const stringAt = readReport();
  const stringRow = stringAt.episodes[0]!;
  (stringRow.terminal!.at as unknown) = '12';
  const stringRun = aggregateDamaged('at-string', stringAt);
  assert.equal(stringRun.status, 2, stringRun.stderr);
  assert.ok(stringRun.stderr.includes(stringRow.id), stringRun.stderr);
  assert.ok(stringRun.stderr.includes('terminal.at "12" is not a non-negative number'), stringRun.stderr);
});

test('pvp balance CLI: an unreachable KO or completion time is damaged data (#429)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Контроль: штатный прогон (реальные KO-ничьи) собирается и агрегируется.
  const fullRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure',
    '--arrangements', 'p1-left,p1-right', '--seeds', '9011',
    '--out', join(artifactDir, 'pvp-balance-smoke429.json'),
  ]);
  assert.equal(fullRun.status, 0, fullRun.stderr);

  interface Smoke429 {
    episodes: Array<{
      id: string; outcome: string;
      terminal: { phase: string; winner: string | null; reason: string; at: number } | null;
      hp: { p1Start: number; p1Final: number; p2Start: number; p2Final: number; p1Dealt: number; p2Dealt: number } | null;
    }>;
  }
  const readReport = (): Smoke429 =>
    JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke429.json'), 'utf8')) as Smoke429;
  const aggregateDamaged = (name: string, report: Smoke429): CliRun => {
    const path = join(artifactDir, `pvp-balance-smoke429-${name}.json`);
    writeFileSync(path, JSON.stringify(report, null, 1));
    return run(['--aggregate', path]);
  };

  // Наблюдение #429, случай 1: KO при двух положительных HP — exit 2 с id строки.
  const phantomKo = readReport();
  const koRow = phantomKo.episodes[0]!;
  koRow.terminal!.reason = 'ko';
  koRow.hp!.p1Final = koRow.hp!.p1Start;
  koRow.hp!.p2Final = koRow.hp!.p2Start;
  const koRun = aggregateDamaged('ko-phantom', phantomKo);
  assert.equal(koRun.status, 2, koRun.stderr);
  assert.ok(koRun.stderr.includes(koRow.id), koRun.stderr);
  assert.ok(koRun.stderr.includes('terminal.reason "ko" without a winner contradicts the final HP'), koRun.stderr);

  // Наблюдение #429, случай 2: время финала за бюджетом плана — exit 2 с id.
  const overdue = readReport();
  const overdueRow = overdue.episodes[0]!;
  overdueRow.terminal!.at = 1000000;
  const overdueRun = aggregateDamaged('at-over-budget', overdue);
  assert.equal(overdueRun.status, 2, overdueRun.stderr);
  assert.ok(overdueRun.stderr.includes(overdueRow.id), overdueRun.stderr);
  assert.ok(overdueRun.stderr.includes('exceeds the plan budget 100s'), overdueRun.stderr);

  // Тайм-аут с донесённым финалом — конечные данные противоречат тайм-ауту: exit 2.
  const timeoutWithFinal = readReport();
  const timeoutRow = timeoutWithFinal.episodes[0]!;
  timeoutRow.outcome = 'timeout';
  const timeoutRun = aggregateDamaged('timeout-with-final', timeoutWithFinal);
  assert.equal(timeoutRun.status, 2, timeoutRun.stderr);
  assert.ok(timeoutRun.stderr.includes(timeoutRow.id), timeoutRun.stderr);
  assert.ok(timeoutRun.stderr.includes('outcome "timeout" claims no round result but carries a terminal state'), timeoutRun.stderr);

  // Контроль: неизменённый отчёт агрегируется как полный прогон (exit 0).
  const controlRun = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke429.json')]);
  assert.equal(controlRun.status, 0, controlRun.stderr);
  assert.ok(controlRun.stdout.includes('полный прогон (2/2 ячеек плана'), controlRun.stdout);
});

test('pvp balance CLI: a time final away from the round clock is damaged data (#437)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Контроль: штатные финалы собираются и агрегируются как полный прогон —
  // KO-пара, не привязанная к таймеру, и ничья по времени на истёкшем таймере.
  const fullRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure,guard+guard',
    '--arrangements', 'p1-left', '--seeds', '9011',
    '--out', join(artifactDir, 'pvp-balance-smoke437.json'),
  ]);
  assert.equal(fullRun.status, 0, fullRun.stderr);
  const controlRun = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke437.json')]);
  assert.equal(controlRun.status, 0, controlRun.stderr);
  assert.ok(controlRun.stdout.includes('полный прогон (2/2 ячеек плана'), controlRun.stdout);

  interface Smoke437 {
    episodes: Array<{
      id: string; outcome: string; outcomeReason: string | null;
      terminal: { phase: string; winner: string | null; reason: string; at: number } | null;
      violations: Array<{ code: string; message: string }>;
    }>;
    summary?: unknown;
    seats?: unknown;
  }
  const readReport = (): Smoke437 =>
    JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke437.json'), 'utf8')) as Smoke437;
  const aggregateMutated = (name: string, report: Smoke437): CliRun => {
    const path = join(artifactDir, `pvp-balance-smoke437-${name}.json`);
    writeFileSync(path, JSON.stringify(report, null, 1));
    return run(['--aggregate', path]);
  };
  const clockRow = (report: Smoke437): Smoke437['episodes'][number] =>
    report.episodes.find(episode => episode.id === 'pvp-bb-guard+guard-L-s9011')!;
  const defect = (at: number): string =>
    `terminal.at ${at} does not match the round duration ${combatData.round.seconds}s for reason "time"`;

  // Наблюдение #437: time-финал на 1-й секунде раунда — exit 2 с id строки.
  const early = readReport();
  clockRow(early)!.terminal!.at = 1;
  const earlyRun = aggregateMutated('time-early', early);
  assert.equal(earlyRun.status, 2, earlyRun.stderr);
  assert.ok(earlyRun.stderr.includes('pvp-bb-guard+guard-L-s9011'), earlyRun.stderr);
  assert.ok(earlyRun.stderr.includes(defect(1)), earlyRun.stderr);

  // Край допуска в один шаг с обеих сторон остаётся честным time-финалом (exit 0).
  const edgeLow = readReport();
  clockRow(edgeLow)!.terminal!.at = combatData.round.seconds - STEP;
  const edgeLowRun = aggregateMutated('time-edge-low', edgeLow);
  assert.equal(edgeLowRun.status, 0, edgeLowRun.stderr);
  const edgeHigh = readReport();
  clockRow(edgeHigh)!.terminal!.at = combatData.round.seconds + STEP;
  const edgeHighRun = aggregateMutated('time-edge-high', edgeHigh);
  assert.equal(edgeHighRun.status, 0, edgeHighRun.stderr);

  // Шаг за допуском в обе стороны — повреждённые данные, exit 2 с id строки.
  const lateLow = readReport();
  clockRow(lateLow)!.terminal!.at = combatData.round.seconds - 2 * STEP;
  const lateLowRun = aggregateMutated('time-late-low', lateLow);
  assert.equal(lateLowRun.status, 2, lateLowRun.stderr);
  assert.ok(lateLowRun.stderr.includes(clockRow(lateLow)!.id), lateLowRun.stderr);
  assert.ok(lateLowRun.stderr.includes(defect(combatData.round.seconds - 2 * STEP)), lateLowRun.stderr);
  const lateHigh = readReport();
  clockRow(lateHigh)!.terminal!.at = combatData.round.seconds + 2 * STEP;
  const lateHighRun = aggregateMutated('time-late-high', lateHigh);
  assert.equal(lateHighRun.status, 2, lateHighRun.stderr);
  assert.ok(lateHighRun.stderr.includes(clockRow(lateHigh)!.id), lateHighRun.stderr);
  assert.ok(lateHighRun.stderr.includes(defect(combatData.round.seconds + 2 * STEP)), lateHighRun.stderr);

  // Диагностика без terminal остаётся штатной: timeout-строка агрегируется
  // как неполный отчёт (exit 1), а не повреждённые данные.
  const diagnostic = readReport();
  delete diagnostic.summary;
  delete diagnostic.seats;
  const timeoutRow = diagnostic.episodes.find(episode => episode.id.includes('jab-pressure'))!;
  timeoutRow.outcome = 'timeout';
  timeoutRow.outcomeReason = 'no round result within the model budget';
  timeoutRow.terminal = null;
  timeoutRow.violations = [{ code: 'timeout', message: 'budget' }];
  const diagnosticRun = aggregateMutated('time-diagnostic', diagnostic);
  assert.equal(diagnosticRun.status, 1, diagnosticRun.stderr);
  assert.ok(diagnosticRun.stdout.includes('НЕПОЛНАЯ'), diagnosticRun.stdout);
});

test('pvp balance CLI: a finished episode without an active fight duration is damaged data (#475)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Контроль и воспроизведение #475: штатный отчёт с ничьёй по таймеру
  // (guard+guard) и KO (jab-pressure) агрегируется как полный прогон,
  // duration-статистика считает обе строки.
  const fullRun = run([
    '--matchups', 'bb', '--pairings', 'guard+guard,jab-pressure+jab-pressure',
    '--arrangements', 'p1-left', '--seeds', '9011',
    '--out', join(artifactDir, 'pvp-balance-smoke475.json'),
  ]);
  assert.equal(fullRun.status, 0, fullRun.stderr);
  const controlRun = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke475.json'), '--format', 'json']);
  assert.equal(controlRun.status, 0, controlRun.stderr);
  const control = JSON.parse(controlRun.stdout) as {
    meta: PvPMeta; summary: { total: { duration: { count: number } } };
  };
  assert.equal(control.meta.complete, true);
  assert.equal(control.summary.total.duration.count, 2);

  interface Smoke475 {
    meta: { diagnostic: boolean };
    episodes: Array<{
      id: string; outcome: string; outcomeReason: string | null;
      activeFightingSeconds: number | null;
      terminal: unknown; hp: unknown; metrics: unknown;
      violations: Array<{ code: string; message: string }>;
    }>;
    summary?: unknown;
    seats?: unknown;
  }
  const readReport = (): Smoke475 =>
    JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke475.json'), 'utf8')) as Smoke475;
  const aggregateMutated = (name: string, report: Smoke475): CliRun => {
    const path = join(artifactDir, `pvp-balance-smoke475-${name}.json`);
    writeFileSync(path, JSON.stringify(report, null, 1));
    return run(['--aggregate', path]);
  };
  const rowById = (report: Smoke475, id: string): Smoke475['episodes'][number] =>
    report.episodes.find(episode => episode.id === id)!;
  const rowWithNullDuration = (report: Smoke475): CliRun => {
    delete report.summary;
    delete report.seats;
    return aggregateMutated('duration-null', report);
  };

  // Наблюдение #475 на ничьей по таймеру: длительность стёрта — exit 2
  // с id строки и полем, отчёт не проходит как полный baseline.
  const erasedDraw = readReport();
  assert.equal(rowById(erasedDraw, 'pvp-bb-guard+guard-L-s9011')!.outcome, 'draw');
  rowById(erasedDraw, 'pvp-bb-guard+guard-L-s9011')!.activeFightingSeconds = null;
  const erasedDrawRun = rowWithNullDuration(erasedDraw);
  assert.equal(erasedDrawRun.status, 2, erasedDrawRun.stderr);
  assert.ok(erasedDrawRun.stderr.includes('pvp-bb-guard+guard-L-s9011'), erasedDrawRun.stderr);
  assert.ok(erasedDrawRun.stderr.includes('activeFightingSeconds null is not a non-negative number for a finished outcome'), erasedDrawRun.stderr);

  // Тот же отказ на KO-строке (взаимный KO — финальная ничья с причиной ko).
  const erasedKo = readReport();
  const koRow = rowById(erasedKo, 'pvp-bb-jab-pressure+jab-pressure-L-s9011')!;
  assert.equal(koRow.outcome, 'draw');
  assert.equal((koRow.terminal as { reason: string }).reason, 'ko');
  koRow.activeFightingSeconds = null;
  const erasedKoRun = rowWithNullDuration(erasedKo);
  assert.equal(erasedKoRun.status, 2, erasedKoRun.stderr);
  assert.ok(erasedKoRun.stderr.includes('pvp-bb-jab-pressure+jab-pressure-L-s9011'), erasedKoRun.stderr);

  // Нечисловая и отрицательная длительность — повреждённые данные, exit 2.
  const stringy = readReport();
  rowById(stringy, 'pvp-bb-guard+guard-L-s9011')!.activeFightingSeconds = '90' as unknown as number;
  const stringyRun = rowWithNullDuration(stringy);
  assert.equal(stringyRun.status, 2, stringyRun.stderr);
  assert.ok(stringyRun.stderr.includes('activeFightingSeconds "90" is not a non-negative number'), stringyRun.stderr);
  const negative = readReport();
  rowById(negative, 'pvp-bb-jab-pressure+jab-pressure-L-s9011')!.activeFightingSeconds = -1;
  const negativeRun = rowWithNullDuration(negative);
  assert.equal(negativeRun.status, 2, negativeRun.stderr);
  assert.ok(negativeRun.stderr.includes('activeFightingSeconds -1 is not a non-negative number'), negativeRun.stderr);

  // Честная диагностическая неполнота сохранена: timeout-строка без измерений
  // агрегируется как неполный отчёт (exit 1), а с меткой --diagnostic — exit 0.
  const honestTimeout = readReport();
  delete honestTimeout.summary;
  delete honestTimeout.seats;
  const timeoutRow = rowById(honestTimeout, 'pvp-bb-jab-pressure+jab-pressure-L-s9011')!;
  timeoutRow.outcome = 'timeout';
  timeoutRow.outcomeReason = 'no round result within the model budget';
  timeoutRow.terminal = null;
  timeoutRow.activeFightingSeconds = null;
  timeoutRow.hp = null;
  timeoutRow.metrics = null;
  timeoutRow.violations = [{ code: 'timeout', message: 'budget' }];
  const honestRun = aggregateMutated('honest-timeout', honestTimeout);
  assert.equal(honestRun.status, 1, honestRun.stderr);
  assert.ok(honestRun.stdout.includes('НЕПОЛНАЯ'), honestRun.stdout);
  const flagged = structuredClone(honestTimeout) as Smoke475;
  flagged.meta.diagnostic = true;
  const flaggedRun = aggregateMutated('honest-timeout-diagnostic', flagged);
  assert.equal(flaggedRun.status, 0, flaggedRun.stderr);
  assert.ok(flaggedRun.stdout.includes('НЕПОЛНАЯ'), flaggedRun.stdout);
});

test('pvp balance CLI: an inconsistent observation row is damaged data, a consistent custom delay aggregates (#391)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Контроль: полный baseline разных составов (правила мест различаются,
  // общие условия — нет) агрегируется как полный.
  const fullRun = run([
    '--matchups', 'bb,ww', '--pairings', 'jab-pressure+jab-pressure',
    '--arrangements', 'p1-left,p1-right', '--seeds', '9011',
    '--out', join(artifactDir, 'pvp-balance-smoke391.json'),
  ]);
  assert.equal(fullRun.status, 0, fullRun.stderr);
  const aggregateRun = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke391.json')]);
  assert.equal(aggregateRun.status, 0, aggregateRun.stderr);
  assert.ok(aggregateRun.stdout.includes('полный прогон (4/4 ячеек плана'), aggregateRun.stdout);

  interface SmokeReport {
    meta: { observation: { delayMs: number; decisionIntervalMs: number } };
    episodes: Array<{ id: string; observation: { delayMs: number; decisionIntervalMs: number } }>;
  }
  const readReport = (): SmokeReport =>
    JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke391.json'), 'utf8')) as SmokeReport;

  // Одна строка с чужой задержкой наблюдения: exit 2 с id и полем.
  const delayed = readReport();
  delayed.episodes.find(episode => episode.id.includes('-R-'))!.observation.delayMs = 999;
  const delayedPath = join(artifactDir, 'pvp-balance-smoke391-delay.json');
  writeFileSync(delayedPath, JSON.stringify(delayed, null, 1));
  const delayedRun = run(['--aggregate', delayedPath]);
  assert.equal(delayedRun.status, 2, delayedRun.stderr);
  assert.ok(delayedRun.stderr.includes(
    'pvp-bb-jab-pressure+jab-pressure-R-s9011: observation.delayMs 999 does not match the report observation (150)',
  ), delayedRun.stderr);

  // Порча общей метаинформации при честных строках: exit 2.
  const resigned = readReport();
  resigned.meta.observation.delayMs = 999;
  const resignedPath = join(artifactDir, 'pvp-balance-smoke391-meta-delay.json');
  writeFileSync(resignedPath, JSON.stringify(resigned, null, 1));
  const resignedRun = run(['--aggregate', resignedPath]);
  assert.equal(resignedRun.status, 2, resignedRun.stderr);
  assert.ok(resignedRun.stderr.includes(
    'observation.delayMs 150 does not match the report observation (999)',
  ), resignedRun.stderr);

  // Согласованный нестандартный режим наблюдения везде — допустимый полный baseline.
  const custom = readReport();
  custom.meta.observation.delayMs = 250;
  for (const episode of custom.episodes) episode.observation.delayMs = 250;
  const customPath = join(artifactDir, 'pvp-balance-smoke391-custom-delay.json');
  writeFileSync(customPath, JSON.stringify(custom, null, 1));
  const customRun = run(['--aggregate', customPath]);
  assert.equal(customRun.status, 0, customRun.stderr);
});

test('pvp balance CLI: inconsistent rules id is damaged data, local unknown and diagnostic runs aggregate (#391)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: sceneRoot, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  const fullRun = run([
    '--matchups', 'bb,ww', '--pairings', 'guard+guard',
    '--arrangements', 'p1-left,p1-right', '--seeds', '9011',
    '--out', join(artifactDir, 'pvp-balance-smoke391-rules.json'),
  ]);
  assert.equal(fullRun.status, 0, fullRun.stderr);

  interface SmokeReport { meta: { rules: { kind: string; version: number } }; episodes: Array<{ id: string; rules: { kind: string; version: number } }> }
  const readReport = (): SmokeReport =>
    JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke391-rules.json'), 'utf8')) as SmokeReport;

  // Одна строка с чужой версией правил: exit 2 с id и полем.
  const reversioned = readReport();
  reversioned.episodes.find(episode => episode.id.includes('-R-'))!.rules.version = 999;
  const reversionedPath = join(artifactDir, 'pvp-balance-smoke391-version.json');
  writeFileSync(reversionedPath, JSON.stringify(reversioned, null, 1));
  const reversionedRun = run(['--aggregate', reversionedPath]);
  assert.equal(reversionedRun.status, 2, reversionedRun.stderr);
  assert.ok(reversionedRun.stderr.includes(
    'pvp-bb-guard+guard-R-s9011: rules.version 999 does not match the report rules (1)',
  ), reversionedRun.stderr);

  // Одна строка с чужим kind правил: exit 2.
  const rekinded = readReport();
  rekinded.episodes[0]!.rules.kind = 'other-combat';
  const rekindedPath = join(artifactDir, 'pvp-balance-smoke391-kind.json');
  writeFileSync(rekindedPath, JSON.stringify(rekinded, null, 1));
  const rekindedRun = run(['--aggregate', rekindedPath]);
  assert.equal(rekindedRun.status, 2, rekindedRun.stderr);
  assert.ok(rekindedRun.stderr.includes(
    'rules.kind "other-combat" does not match the report rules ("mu-boxer-combat")',
  ), rekindedRun.stderr);

  // Порченная общая метаинформация правил при честных строках: exit 2.
  const resigned = readReport();
  resigned.meta.rules.version = 999;
  const resignedPath = join(artifactDir, 'pvp-balance-smoke391-meta-version.json');
  writeFileSync(resignedPath, JSON.stringify(resigned, null, 1));
  const resignedRun = run(['--aggregate', resignedPath]);
  assert.equal(resignedRun.status, 2, resignedRun.stderr);
  assert.ok(resignedRun.stderr.includes(
    'rules.version 1 does not match the report rules (999)',
  ), resignedRun.stderr);

  // Локальный прогон без Git: единообразный `unknown` агрегируется как полный.
  const local = JSON.parse(readFileSync(join(artifactDir, 'pvp-balance-smoke391-rules.json'), 'utf8')) as
    { meta: { commit: string }; episodes: Array<{ commit: string }> };
  local.meta.commit = 'unknown';
  for (const episode of local.episodes) episode.commit = 'unknown';
  const localPath = join(artifactDir, 'pvp-balance-smoke391-local-unknown.json');
  writeFileSync(localPath, JSON.stringify(local, null, 1));
  const localRun = run(['--aggregate', localPath]);
  assert.equal(localRun.status, 0, localRun.stderr);
  assert.ok(localRun.stdout.includes('полный прогон (4/4 ячеек плана'), localRun.stdout);

  // Корректный диагностический fixture-прогон собирается и агрегируется.
  const diagnosticRun = run([
    '--matchups', 'ww', '--pairings', 'guard+guard',
    '--arrangements', 'p1-right', '--seeds', '9011', '--diagnostic',
    '--out', join(artifactDir, 'pvp-balance-smoke391-diagnostic.json'),
  ]);
  assert.equal(diagnosticRun.status, 0, diagnosticRun.stderr);
  const diagnosticAggregate = run(['--aggregate', join(artifactDir, 'pvp-balance-smoke391-diagnostic.json')]);
  assert.equal(diagnosticAggregate.status, 0, diagnosticAggregate.stderr);
  assert.ok(diagnosticAggregate.stdout.includes('полный прогон (1/1 ячеек плана'), diagnosticAggregate.stdout);
});

test('pvp balance CLI: the machine report arrives intact through a piped stdout (#393)', () => {
  const sceneRoot = join(import.meta.dirname, '..');
  const cli = join(sceneRoot, 'tests', 'bots', 'pvp-balance-cli.ts');
  const artifactDir = join(sceneRoot, 'test-results/combat-bots');
  mkdirSync(artifactDir, { recursive: true });
  interface CliRun { status: number | null; stdout: string; stderr: string }
  const run = (cliArgs: string[]): CliRun => {
    const result = spawnSync(process.execPath, [cli, ...cliArgs], {
      cwd: sceneRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    });
    return { status: result.status, stdout: result.stdout?.toString() ?? '', stderr: result.stderr?.toString() ?? '' };
  };

  // Baseline крупнее трубы stdout: полный план на 192 ячейки собирается без
  // запуска модели — две реальные строки размножаются по seed-оси плана,
  // каждая ячейка получает честные параметры (id, seed, категорию места).
  const seeds = Array.from({ length: 96 }, (_, index) => 9011 + index * 2);
  const plan = buildPvPPlan({
    matchups: [{ p1: 'boxer', p2: 'boxer' }],
    pairings: [{ p1: 'jab-pressure', p2: 'jab-pressure' }],
    arrangements: ['p1-left', 'p1-right'],
    seeds, timeoutSeconds: 100,
  });
  assert.equal(plan.length, 192);
  const prototypes = new Map(realJabEpisodes().map(episode => [episode.arrangement, episode]));
  const episodes = plan.map(entry => {
    const prototype = prototypes.get(entry.arrangement)!;
    return { ...structuredClone(prototype), id: entry.id, seed: entry.seed };
  });
  const large = buildPvPReport(episodes, meta({ seeds, requested: 192, episodes: 192 }));
  assert.equal(large.meta.complete, true, JSON.stringify(large.meta.coverage));
  const largePath = join(artifactDir, 'pvp-balance-smoke393.json');
  writeFileSync(largePath, JSON.stringify(large, null, 1));

  // Машинный отчёт через pipe stdout: дочерний процесс дописывает весь JSON,
  // парсинг даёт все 192 эпизода и код 0 (наблюдение #393: обрыв на 65 536 байтах).
  const jsonRun = run(['--aggregate', largePath, '--format', 'json']);
  assert.equal(jsonRun.status, 0, jsonRun.stderr);
  const jsonBytes = Buffer.byteLength(jsonRun.stdout);
  assert.ok(jsonBytes > 128 * 1024, `report via pipe is ${jsonBytes} bytes, must exceed 128 KiB`);
  const piped = JSON.parse(jsonRun.stdout) as { meta: PvPMeta; episodes: Array<{ id: string }> };
  assert.equal(piped.meta.complete, true);
  assert.deepEqual(piped.meta.coverage, { requested: 192, covered: 192, missing: [], foreign: [] });
  assert.equal(piped.episodes.length, 192);
  assert.equal(new Set(piped.episodes.map(episode => episode.id)).size, 192);

  // Читаемая сводка через pipe: тот же полный прогон, без потерь.
  const markdownRun = run(['--aggregate', largePath]);
  assert.equal(markdownRun.status, 0, markdownRun.stderr);
  assert.ok(markdownRun.stdout.includes('полный прогон (192/192 ячеек плана'), markdownRun.stdout.slice(0, 400));

  // Перенаправление stdout прямо в файл: сборка маленькой матрицы с --format json.
  const redirectedPath = join(artifactDir, 'pvp-balance-smoke393-stdout.json');
  const fd = openSync(redirectedPath, 'w');
  const fileRun = spawnSync(process.execPath, [cli,
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure',
    '--arrangements', 'p1-left,p1-right', '--seeds', '9011',
    '--format', 'json',
    '--out', join(artifactDir, 'pvp-balance-smoke393-out.json'),
  ], { cwd: sceneRoot, stdio: ['ignore', fd, 'pipe'] });
  closeSync(fd);
  assert.equal(fileRun.status, 0, fileRun.stderr?.toString() ?? '');
  const redirected = JSON.parse(readFileSync(redirectedPath, 'utf8')) as { meta: PvPMeta; episodes: unknown[] };
  assert.equal(redirected.meta.complete, true);
  assert.equal(redirected.meta.plan.episodes, 2);
  assert.equal(redirected.episodes.length, 2);

  // Усечённый прогон через pipe: код 1, читаемая причина в stderr,
  // донесённый JSON остаётся пригодным для парсинга.
  const truncatedRun = run([
    '--matchups', 'bb', '--pairings', 'jab-pressure+jab-pressure,guard+guard',
    '--arrangements', 'p1-left', '--seeds', '9011', '--max-episodes', '1',
    '--format', 'json',
    '--out', join(artifactDir, 'pvp-balance-smoke393-short.json'),
  ]);
  assert.equal(truncatedRun.status, 1, truncatedRun.stderr);
  assert.ok(truncatedRun.stderr.includes('sample is incomplete: 1/2 plan cells'), truncatedRun.stderr);
  const truncated = JSON.parse(truncatedRun.stdout) as { meta: PvPMeta };
  assert.equal(truncated.meta.complete, false);
  assert.equal(truncated.meta.plan.episodes, 1);

  // Ошибка валидации через pipe: хранимое покрытие расходится с пересчётом —
  // код 2 и читаемое сообщение, а не усечённый «успешный» отчёт.
  const damaged = structuredClone(large) as unknown as { episodes: unknown[]; summary?: unknown; seats?: unknown };
  damaged.episodes = damaged.episodes.slice(0, 100);
  delete damaged.summary;
  delete damaged.seats;
  const damagedPath = join(artifactDir, 'pvp-balance-smoke393-damaged.json');
  writeFileSync(damagedPath, JSON.stringify(damaged, null, 1));
  const damagedRun = run(['--aggregate', damagedPath, '--format', 'json']);
  assert.equal(damagedRun.status, 2, damagedRun.stderr);
  assert.ok(damagedRun.stderr.includes('stored coverage does not match the recomputed plan coverage'), damagedRun.stderr);
});
