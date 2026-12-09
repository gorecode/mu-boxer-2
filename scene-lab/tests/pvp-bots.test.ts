/**
 * PvP-боты проверки локального раунда (модель): два бот-места играют друг
 * против друга теми же политиками, что и PvE-спарринг, поверх production
 * `PvPRound`. Быстрый набор — все четыре состава с одинаковыми стратегиями,
 * перестановка мест реально выполняется, помеченные fixture для стен, двух
 * комков, host-паузы, K.O.-размена и упражнения «дистанция → промах → ответ».
 * Судья сверяет контракт каждого эпизода; инварианты мест проверяются
 * зеркальным и обменным реплеем записанных сэмплов на той же ревизии.
 *
 * Запуск: `node --test tests/pvp-bots.test.ts` (входит в `npm test`).
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { combatData, WORKER_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { characterHp } from '../src/fight/character.ts';
import { runPvPScenario, macroPlayer, mirrorInput, STEP, type PvPResult, type PvPSeatMetrics } from './bots/pvp.ts';
import { mirrorMismatch, validatePvPEpisodes, collectEpisode, type PvPEpisode } from './bots/pvp-balance.ts';
import { pvpScenarios, pvpNaturalScenarios, pvpFixtureScenarios } from './bots/pvp-scenarios.ts';
import { buildReport, exitCode, validateReport } from './bots/report.ts';
import { MACROS, OBSERVATION_DELAY_MS, type MacroStep, type SparringInput } from './bots/sparring.ts';

const artifactDir = join(import.meta.dirname, '../test-results/combat-bots');

function saveArtifacts(run: PvPResult): void {
  mkdirSync(artifactDir, { recursive: true });
  writeFileSync(join(artifactDir, `pvp-trace-${run.id}.json`), JSON.stringify(run.trace, null, 1));
}

test('pvp bots: the fast set plays all four compositions with the Judge clean', () => {
  const runs = pvpScenarios().map(runPvPScenario);
  const report = buildReport(runs);
  validateReport(report);
  mkdirSync(artifactDir, { recursive: true });
  writeFileSync(join(artifactDir, 'pvp-report.json'), JSON.stringify(report, null, 1));
  const broken = runs.filter(run => run.result === 'violation');
  for (const run of broken) saveArtifacts(run);
  const details = broken.map(run =>
    `${run.id}: ${run.violations.map(v => `${v.code} ${v.message}${v.time !== undefined ? ` @${v.time.toFixed(3)}s` : ''}`).join('; ')}`);
  assert.deepEqual(broken.map(run => run.id), [], `pvp Judge violations:\n${details.join('\n')}`);
  assert.equal(exitCode(report), 0);

  const natural = runs.filter(run => run.category === 'natural');
  assert.equal(natural.length, 16, 'the fast set keeps exactly 16 natural episodes');
  const seen = new Set<string>();
  for (const run of natural) {
    const p = run.pvp!;
    seen.add(`${run.fixture.matchup.p1[0]}${run.fixture.matchup.p2[0]}:${p.strategies.p1}`);
    // Production entry: honest positions/HP per character, human controllers, fresh instance.
    assert.equal(p.start.phase, 'menu', `${run.id}: a natural episode must start as a fresh round`);
    assert.equal(p.start.p1Hp, characterHp(run.fixture.matchup.p1), `${run.id}: p1 HP must start at the character catalog value`);
    assert.equal(p.start.p2Hp, characterHp(run.fixture.matchup.p2), `${run.id}: p2 HP must start at the character catalog value`);
    assert.deepEqual(p.start.controllers, { p1: 'human', p2: 'human' }, `${run.id}: both seats stay human`);
    assert.deepEqual([p.start.p1X, p.start.p2X],
      [combatData.fighters.player.x, combatData.fighters.worker.x],
      `${run.id}: natural arrangement must be the production pair`);
    assert.equal(p.observation.delayMs, 150, `${run.id}: the declared observation delay`);
    assert.ok(p.terminal, `${run.id}: no round result`);
    assert.ok(p.countdownSeconds >= 1.5, `${run.id}: countdown did not run`);
    assert.ok(p.activeFightingSeconds > 0, `${run.id}: no active fighting time`);
    assert.ok(p.stepsAfterTerminal > 0, `${run.id}: result was not held/observed`);
    assert.equal(p.contactsAfterTerminal, 0, `${run.id}: hits after the closed result`);
    const ko = natural.find(item => item.pvp!.terminal!.reason === 'ko');
    assert.ok(ko, 'the fast set must reach a natural K.O.');
    assert.deepEqual(ko.pvp!.endingStages, ['fall', 'ko', 'fade'], 'K.O. must show fall → KO → fade');
  }
  // Все четыре состава × все четыре однотипных стратегии реально выполнены.
  for (const composition of ['bb', 'bw', 'wb', 'ww']) {
    for (const strategy of ['jab-pressure', 'guard', 'mixed', 'combo']) {
      assert.ok(seen.has(`${composition}:${strategy}`), `missing natural episode ${composition}/${strategy}`);
    }
  }
  // Перестановка мест реально выполняется на помеченных fixture.
  const permuted = runs.filter(run => run.fixture.arrangement === 'p1-right');
  assert.equal(permuted.length, 2, 'the seat permutation must really run');
  for (const run of permuted) {
    assert.ok(run.pvp!.start.p1X > run.pvp!.start.p2X, `${run.id}: p1 must start on the right`);
    assert.ok(run.pvp!.terminal, `${run.id}: permuted episode must finish`);
  }
  // Помеченные fixture остаются помеченными и выполняют свои редкие границы.
  const fixtures = runs.filter(run => run.category === 'fixture');
  assert.equal(fixtures.length, runs.length - 16);
  const clods = fixtures.find(run => run.id === 'pvp-fixture-two-clods')!;
  assert.ok(clods.pvp!.clodsLaunched >= 2, 'the two-clod fixture must launch both owners');
  assert.ok(clods.pvp!.seats.p1.clodContacts + clods.pvp!.seats.p2.clodContacts > 0, 'clods must reach someone');
  const wall = fixtures.find(run => run.id === 'pvp-fixture-wall-left')!;
  assert.ok(wall.pvp!.wallSamples > 0, 'the wall fixture must observe the wall');
  const pause = fixtures.find(run => run.id === 'pvp-fixture-pause')!;
  assert.equal(pause.pvp!.pauses, 2, 'the pause fixture must run both declared pauses');
  const koExchange = fixtures.find(run => run.id === 'pvp-fixture-ko-exchange')!;
  assert.equal(koExchange.pvp!.terminal?.winner, 'p1', 'the KO exchange must crown p1');
  assert.equal(koExchange.pvp!.terminal?.reason, 'ko', 'the KO exchange must end by K.O.');
  assert.deepEqual(koExchange.pvp!.endingStages, ['fall', 'ko', 'fade']);
  // Разделение персонажа и места: те же нажатия дают руки Боксёра и приёмы Рабочего.
  const profiles = fixtures.find(run => run.id === 'pvp-fixture-profiles-bw-jabs')!;
  const boxerKinds = Object.keys(profiles.pvp!.seats.p1.actionsByKind);
  const workerKinds = Object.keys(profiles.pvp!.seats.p2.actionsByKind);
  assert.ok(boxerKinds.length > 0 && workerKinds.length > 0, 'both seats must really act');
  assert.ok(boxerKinds.every(kind => !WORKER_ATTACK_IDS.includes(kind as never)), 'boxer seat throws no worker move');
  assert.ok(workerKinds.every(kind => WORKER_ATTACK_IDS.includes(kind as never)), 'worker seat throws only worker moves');
});

test('pvp bots: identical fighters duels run both seats with the same seeds', () => {
  const natural = pvpNaturalScenarios().map(runPvPScenario);
  const identical = natural.filter(run =>
    run.fixture.matchup.p1 === run.fixture.matchup.p2 && run.fixture.strategies.p1 === run.fixture.strategies.p2);
  assert.ok(identical.length >= 8, 'identical-fighter duels must exist for bb and ww');
  for (const run of identical) {
    const p = run.pvp!;
    const p1Dealt = p.start.p2Hp - run.trace.result.p2Hp;
    const p2Dealt = p.start.p1Hp - run.trace.result.p1Hp;
    // Без-RNG и RNG-поглощённые политики обязаны играть строго симметрично:
    // места равноправны, модель не даёт p1 преимущества. mixed/combo расходятся
    // законно: у каждого места собственный seeded поток решений (seed + смещение).
    if (['idle', 'jab-pressure', 'guard'].includes(p.strategies.p1)) {
      assert.equal(p.seats.p1.hits, p.seats.p2.hits, `${run.id}: identical duel must keep hit parity`);
      assert.equal(p1Dealt, p2Dealt, `${run.id}: identical duel must keep damage parity`);
    }
  }
  const jab = identical.find(run => run.fixture.strategies.p1 === 'jab-pressure' && run.fixture.matchup.p1 === 'boxer')!;
  assert.ok(jab.pvp!.seats.p1.hits > 0, 'the bb jab duel must contain real hits');
});

test('pvp bots: same seed replays exactly, the outcome and contacts are deterministic', () => {
  const options = {
    matchup: { p1: 'boxer', p2: 'worker' } as const,
    strategies: { p1: 'mixed' as const, p2: 'mixed' as const },
    seed: 4242, timeoutSeconds: 100,
  };
  const first = runPvPScenario({ id: 'pvp-determinism-a', title: 'a', timeout: 115, options });
  const second = runPvPScenario({ id: 'pvp-determinism-b', title: 'b', timeout: 115, options });
  for (const run of [first, second]) assert.equal(run.result, 'pass', JSON.stringify(run.violations));
  const strip = (run: PvPResult): Record<string, unknown> => {
    const copy = structuredClone(run) as unknown as Record<string, unknown>;
    copy.wallMs = 0;
    copy.id = 'normalized';
    copy.title = 'normalized';
    const trace = copy.trace as Record<string, unknown>;
    delete trace.samples;
    return copy;
  };
  assert.deepEqual(strip(first), strip(second), 'same seed and rules must give the same outcome and contacts');
});

const neutralInput = () => ({ held: { left: false, right: false, down: false, up: false, block: false }, events: [], jump: false, dodge: false });

test('pvp bots: mirrored and seat-swapped replays of a recorded drill are exact', () => {
  // Contact-rich drill: approach, then a human recipe chain at close range.
  const recipe: MacroStep[] = [
    { steps: 130, directions: { forward: true } },
    ...[...MACROS['jab']!, ...MACROS['heavy']!, ...MACROS['low']!, ...MACROS['ram']!, ...MACROS['heelSlide']!, ...MACROS['upper']!, ...MACROS['counter']!],
  ];
  const drill = macroPlayer(recipe, true);
  const drillOptions = {
    matchup: { p1: 'boxer', p2: 'boxer' } as const,
    strategies: { p1: 'mixed' as const, p2: 'mixed' as const },
    seed: 1, scripted: (step: number): SparringInput => drill(step),
    recordSamples: true, timeoutSeconds: 12,
  };
  const origin = runPvPScenario({ id: 'pvp-mirror-origin', title: 'origin', timeout: 30, options: drillOptions });
  assert.ok(origin.trace.samples?.length, 'the origin drill must record its samples');
  assert.ok(origin.contacts > 10, `the origin drill must be contact-rich, got ${origin.contacts}`);
  const samples = origin.trace.samples!;
  const neutral = neutralInput;

  // Зеркальный обмен мест: новый p1 = зеркало старого p2, тот же каталожный старт.
  const mirrored = runPvPScenario({
    id: 'pvp-mirror-replay', title: 'mirrored replay', timeout: 30,
    options: {
      ...drillOptions, scripted: undefined,
      scriptedInputs: (step: number, seat: 'p1' | 'p2') => {
        const sample = samples[step];
        if (!sample) return neutral();
        return seat === 'p1' ? mirrorInput(sample.p2) : mirrorInput(sample.p1);
      },
    },
  });
  assert.deepEqual(mirrorMismatch(origin.trace, mirrored.trace, 'mirror'), [],
    'identical composition with mirrored inputs must play the exact mirror');

  // Чистый обмен мест: новый p1 = старый p2 на его позиции (расположение p1-справа).
  const swapped = runPvPScenario({
    id: 'pvp-swap-replay', title: 'swapped replay', timeout: 30,
    options: {
      ...drillOptions, scripted: undefined, arrangement: 'p1-right',
      scriptedInputs: (step: number, seat: 'p1' | 'p2') => {
        const sample = samples[step];
        if (!sample) return neutral();
        return seat === 'p1' ? sample.p2 : sample.p1;
      },
    },
  });
  assert.deepEqual(mirrorMismatch(origin.trace, swapped.trace, 'swap'), [],
    'identical composition with exchanged seats must play the exact swap');

  // Порча трассы обязана быть поймана, а не пройти молча.
  const corrupted = structuredClone(origin.trace);
  corrupted.contacts[0]!.power += 999;
  const key = corrupted.contacts[0]!.time.toFixed(6);
  assert.ok(mirrorMismatch(corrupted, mirrored.trace, 'mirror').length > 0, 'a corrupted trace must not pass the mirror check');
  assert.ok(mirrorMismatch(origin.trace, { ...mirrored.trace, contacts: [{ ...mirrored.trace.contacts[0]!, time: Number(key) + 1 }] }, 'mirror').length > 0);
});

test('pvp bots: a seat input never drives the other seat', () => {
  // p1 жмёт и промахивается на дистанции; p2 без ввода — его мир не меняется.
  const jabSpam = macroPlayer([...MACROS['jab']!, ...MACROS['heavy']!], true);
  const options = {
    matchup: { p1: 'boxer', p2: 'boxer' } as const,
    strategies: { p1: 'idle' as const, p2: 'idle' as const },
    seed: 777, distance: 360, timeoutSeconds: 3,
    scripted: (step: number, seat: 'p1' | 'p2'): SparringInput => seat === 'p1' ? jabSpam(step) : { directions: {} },
  };
  const run = runPvPScenario({ id: 'pvp-input-ownership-p1', title: 'p1 only', timeout: 20, options });
  assert.equal(run.result, 'pass', JSON.stringify(run.violations));
  const thrown = (metrics: PvPSeatMetrics): number =>
    Object.values(metrics.actionsByKind).reduce((total, count) => total + count, 0);
  const p = run.pvp!;
  assert.ok(p.seats.p1.misses + thrown(p.seats.p1) > 0, 'p1 must really act and whiff');
  assert.equal(thrown(p.seats.p2), 0, 'the idle seat must never act from foreign input');
  assert.equal(p.seats.p2.stunSeconds, 0, 'the idle seat must never be stunned by own nothing');
  assert.equal(p.seats.p2.hits, 0, 'the idle seat lands nothing');
  for (const contact of run.trace.contacts) {
    if (contact.type === 'miss') assert.equal(contact.target, 'player', 'a whiff belongs to its own seat');
  }
  // Зеркально: p2 жмёт, p1 без ввода.
  const mirrored = runPvPScenario({
    id: 'pvp-input-ownership-p2', title: 'p2 only', timeout: 20,
    options: { ...options, scripted: (step: number, seat: 'p1' | 'p2'): SparringInput => seat === 'p2' ? jabSpam(step) : { directions: {} } },
  });
  assert.equal(mirrored.result, 'pass', JSON.stringify(mirrored.violations));
  const p2 = mirrored.pvp!;
  assert.ok(p2.seats.p2.misses > 0, 'p2 must really act and whiff');
  assert.equal(thrown(p2.seats.p1), 0, 'the idle seat must never act from foreign input');
  for (const contact of mirrored.trace.contacts) {
    if (contact.type === 'miss') assert.equal(contact.target, 'worker', 'a whiff belongs to its own seat');
  }
});

test('pvp bots: the whiff fixture shows a real whiff answered through delayed observation', () => {
  // Детерминированное покрытие «дистанция → промах → ответ» (#288, #308):
  // наказующая сторона играет политикой whiff-punish — только отложенное
  // наблюдение и семантический ввод, без scripted-подсказок и attack-инъекций.
  const scenario = pvpFixtureScenarios().find(item => item.id === 'pvp-fixture-whiff-punish')!;
  const run = runPvPScenario(scenario);
  assert.equal(run.result, 'pass', JSON.stringify(run.violations));
  assert.equal(run.category, 'fixture', 'the pinned start distance keeps the episode a labelled fixture');
  const p = run.pvp!;
  assert.equal(p.start.phase, 'menu', 'the round entry stays production: menu → countdown');
  assert.ok(p.seats.p1.misses >= 1, 'the jabber must really whiff from the pinned distance');
  assert.ok(p.seats.p2.hits >= 1, 'the punisher must land its own answer');
  assert.equal(p.seats.p2.misses, 0, 'the punisher presses only in its landing band');
  const contacts = run.trace.contacts;
  const whiff = contacts.find(contact => contact.type === 'miss' && contact.target === 'player');
  assert.ok(whiff, 'the trace must carry the jabber miss');
  const answer = contacts.find(contact =>
    contact.type === 'hit' && contact.target === 'player' && contact.time >= whiff.time);
  assert.ok(answer, 'a landed punisher hit must follow the observed whiff');
  // Ответ не бывает прозорливым: до первого промаха наказующая сторона не жмёт
  // атаки, а первый ответ не раньше, чем промах мог стать видимым (150 мс).
  // Hitstop раздвигает шаги относительно времени, поэтому время/STEP — нижняя
  // граница настоящего шага контакта: через неё сравнение звучит в любую сторону.
  const presses = run.trace.inputs.filter(input =>
    input.seat === 'p2' && input.events.some(event => event.startsWith('press:')));
  assert.ok(presses.length >= 1, 'the answer must travel as a semantic press');
  const whiffStepLowerBound = whiff.time / STEP;
  const delaySteps = Math.round(OBSERVATION_DELAY_MS / 1000 / STEP);
  const firstPress = presses[0]!;
  assert.ok(
    firstPress.step >= whiffStepLowerBound + delaySteps,
    `the first answer press (step ${firstPress.step}) must follow the whiff observation window (whiff ≥ step ${whiffStepLowerBound.toFixed(0)}, delay ${delaySteps} steps)`,
  );
  for (const input of run.trace.inputs) {
    assert.ok(input.events.every(event => event === 'directions' || event.startsWith('press:')),
      `${input.seat} input events must stay semantic directions/press`);
  }
});

test('pvp bots: declared-but-false expectations are real violations, not green runs', () => {
  // Объявленный контакт, который не может случиться: нарушение, а не тихий прогон.
  const run = runPvPScenario({
    id: 'pvp-selfcheck-missing-contact', title: 'declares impossible contacts', timeout: 20,
    options: {
      matchup: { p1: 'worker', p2: 'worker' } as const,
      strategies: { p1: 'idle' as const, p2: 'idle' as const },
      seed: 5, timeoutSeconds: 2,
    },
    declare: t => { t.expectResult('never arrives', .5); },
  });
  assert.equal(run.result, 'violation');
  assert.ok(run.violations.some(v => v.code === 'missing-result'), JSON.stringify(run.violations));
  assert.ok(run.violations.every(v => v.code !== 'load-error'), JSON.stringify(run.violations));

  // Атрибуция урона: удар без подходящего действия атакующего места — нарушение.
  const attributed = runPvPScenario({
    id: 'pvp-selfcheck-attribution', title: 'real hits carry their owners', timeout: 40,
    options: {
      matchup: { p1: 'boxer', p2: 'boxer' } as const,
      strategies: { p1: 'jab-pressure' as const, p2: 'jab-pressure' as const },
      seed: 9011, timeoutSeconds: 30,
    },
  });
  assert.equal(attributed.result, 'pass', JSON.stringify(attributed.violations));
  assert.ok(attributed.pvp!.seats.p1.hits > 0, 'the self-check episode must contain real hits');

  // Повреждённая запись выборки отвергается валидатором явно.
  const entry = {
    id: 'pvp-broken', commit: 'test', matchup: { p1: 'boxer', p2: 'boxer' },
    arrangement: 'p1-left', pair: { p1: 'mixed', p2: 'mixed' }, seed: 1,
    observation: { delayMs: 150, decisionIntervalMs: 100, seatSeedOffset: 777 },
    category: 'natural', outcome: 'p1', outcomeReason: null,
    terminal: { phase: 'win', winner: 'p1', reason: 'ko', at: 10 },
    activeFightingSeconds: Number.NaN, countdownSeconds: 1.6, wallMs: 1, hp: null, metrics: null,
    rules: {
      kind: combatData.kind, version: combatData.version,
      p1Character: 'boxer', p2Character: 'boxer',
      p1MaxHp: characterHp('boxer'), p2MaxHp: characterHp('boxer'),
    },
    violations: [],
  } as unknown as PvPEpisode;
  // Финальный исход обязан донести конечную неотрицательную длительность боя (#475).
  assert.throws(() => validatePvPEpisodes([entry]), /activeFightingSeconds null is not a non-negative number/);
  // Любое число в записи обязано быть конечным: NaN — повреждение, а не данные.
  const nonFinite = structuredClone(entry);
  nonFinite.activeFightingSeconds = 1;
  nonFinite.countdownSeconds = Number.NaN;
  assert.throws(() => validatePvPEpisodes([nonFinite]), /must be finite/);
  const duplicated = structuredClone(nonFinite);
  duplicated.countdownSeconds = 1.6;
  assert.throws(() => validatePvPEpisodes([duplicated, duplicated]), /duplicate episode id/);
  const mismatchedRules = structuredClone(duplicated);
  mismatchedRules.id = 'pvp-rules';
  mismatchedRules.rules.p1MaxHp = 999;
  assert.throws(() => validatePvPEpisodes([mismatchedRules]), /rules max HP must come from the catalog/);
});

test('pvp bots: collectEpisode turns a real pass into a provenance-complete record', () => {
  const natural = pvpNaturalScenarios().find(scenario => scenario.id === 'pvp-bw-mixed')!;
  const run = runPvPScenario(natural);
  assert.equal(run.result, 'pass', JSON.stringify(run.violations));
  const episode = collectEpisode(run, {
    id: 'pvp-bw-mixed-mixed+p1-left-s1',
    matchup: run.fixture.matchup,
    pair: run.fixture.strategies,
    arrangement: run.fixture.arrangement,
    seed: run.fixture.seed,
    timeoutSeconds: 100,
  }, 'testrev');
  assert.equal(episode.commit, 'testrev');
  assert.equal(episode.category, 'natural');
  assert.deepEqual(episode.rules, {
    kind: combatData.kind, version: combatData.version,
    p1Character: 'boxer', p2Character: 'worker',
    p1MaxHp: combatData.fighters.player.hp, p2MaxHp: combatData.fighters.worker.hp,
  });
  assert.ok(episode.hp, 'a finished episode carries hp deltas');
  assert.equal(episode.hp.p1Dealt, episode.hp.p2Start - episode.hp.p2Final);
  assert.equal(episode.hp.p2Dealt, episode.hp.p1Start - episode.hp.p1Final);
  assert.ok(episode.metrics, 'a finished episode carries seat metrics');
  assert.ok(['p1', 'p2', 'draw'].includes(episode.outcome), episode.outcome);
  validatePvPEpisodes([episode]);
});
