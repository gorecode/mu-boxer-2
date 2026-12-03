/**
 * Боты проверки боя (модель): Техник исполняет фиксированный набор упражнений
 * обычным вводом через production-распознаватель, Судья сверяет контракт.
 *
 * Запуск: `npm run test:combat-bots` из `scene-lab/`. Нарушение — ненулевой
 * код выхода и артефакты (компактный отчёт, трасса ввода, filmstrip) в
 * `test-results/combat-bots/`. Одна команда replay воспроизводит трассу
 * на той же ревизии.
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createFight } from '../src/fight/model.ts';
import {
  buildReport, currentCommit, exitCode, validateReport, validateSparringReport,
} from './bots/report.ts';
import {
  buildFixture, LEGACY_GETUP_FIXTURES, NATURAL_DISTANCE, replayTrace, runScenario, verifyTrace,
  type Scenario, type ScenarioResult, type Trace,
} from './bots/technician.ts';
import { scenarios } from './bots/scenarios.ts';
import { sparringScenario } from './bots/sparring.ts';
import { sparringExercises, sparringScenarios } from './bots/sparring-scenarios.ts';

const artifactDir = join(import.meta.dirname, '../test-results/combat-bots');
/** Independent catalog contract for a fresh ordinary fight. */
const catalogGetup = combatData.getup.enabled
  ? { window: combatData.getup.window, max: combatData.getup.max, getup: combatData.getup.getup }
  : null;

function saveArtifacts(run: ScenarioResult): void {
  mkdirSync(artifactDir, { recursive: true });
  writeFileSync(join(artifactDir, `trace-${run.id}.json`), JSON.stringify(run.trace, null, 1));
  writeFileSync(join(artifactDir, `filmstrip-${run.id}.json`), JSON.stringify(run.filmstrip, null, 1));
}

test('combat bots: the fixed model set passes the Judge', () => {
  const runs = scenarios().map(runScenario);
  const report = buildReport(runs);
  validateReport(report);
  mkdirSync(artifactDir, { recursive: true });
  writeFileSync(join(artifactDir, 'report.json'), JSON.stringify(report, null, 1));
  const broken = runs.filter(run => run.result === 'violation');
  for (const run of broken) saveArtifacts(run);
  const details = broken.map(run =>
    `${run.id}: ${run.violations.map(v => `${v.code} ${v.message}${v.time !== undefined ? ` @${v.time.toFixed(3)}s` : ''}`).join('; ')}`);
  assert.equal(report.build.commit, currentCommit());
  assert.deepEqual(broken.map(run => run.id), [], `Judge violations:\n${details.join('\n')}`);
  assert.equal(exitCode(report), 0);
});

test('tool self-check: a wrong declared expectation is a wrong-command violation with a saved trace', () => {
  const scenario: Scenario = {
    id: 'selfcheck-wrong-command', group: 'commands', title: 'declares heavy but taps light',
    fixture: { id: 'training-idle', distance: 260, facing: 1 }, timeout: 4,
    script: t => {
      t.press('light', 'heavy', { within: .1 });
      t.run(.3);
    },
  };
  const run = runScenario(scenario);
  assert.equal(run.result, 'violation');
  assert.ok(run.violations.some(v => v.code === 'wrong-command'), JSON.stringify(run.violations));
  assert.ok(run.violations.every(v => v.code !== 'load-error'), JSON.stringify(run.violations));
  saveArtifacts(run);
  const report = buildReport([run]);
  assert.equal(exitCode(report), 1);
});

test('tool self-check: an unsatisfiable command expectation times out', () => {
  const scenario: Scenario = {
    id: 'selfcheck-lost-command', group: 'timing', title: 'registers a command that is never pressed',
    fixture: { id: 'training-idle', distance: 260, facing: 1 }, timeout: 4,
    script: t => {
      t.expectCommand('jab', { within: .1 });
      t.run(1);
    },
  };
  const run = runScenario(scenario);
  assert.equal(run.result, 'violation');
  assert.ok(run.violations.some(v => v.code === 'timeout'), JSON.stringify(run.violations));
});

test('tool self-check: a broken fixture is a run error, not a finished bot', () => {
  const scenario: Scenario = {
    id: 'selfcheck-load-error', group: 'exercises', title: 'worker-attack fixture without an attack kind',
    fixture: { id: 'worker-attack', distance: 260, facing: 1 }, timeout: 4,
    script: () => undefined,
  };
  const run = runScenario(scenario);
  assert.equal(run.result, 'violation');
  assert.ok(run.violations.some(v => v.code === 'load-error'), JSON.stringify(run.violations));
});

test('tool self-check: a run without samples or checks is rejected', () => {
  const scenario: Scenario = {
    id: 'selfcheck-empty', group: 'timing', title: 'runs without declaring any expectation',
    fixture: { id: 'training-idle', distance: 260, facing: 1 }, timeout: 4,
    script: t => { t.run(.5); },
  };
  const run = runScenario(scenario);
  assert.equal(run.result, 'violation');
  assert.ok(run.violations.some(v => v.code === 'empty-samples'), JSON.stringify(run.violations));
  assert.throws(() => validateReport(buildReport([])), /0 scenarios/);
});

test('tool self-check: incomplete traces are rejected and replay reproduces real ones', () => {
  const run = runScenario({
    id: 'selfcheck-replay-source', group: 'commands', title: 'jab used as the replay fixture',
    fixture: { id: 'training-idle', distance: 260, facing: 1 }, timeout: 4,
    script: t => {
      t.press('light', 'jab', { within: .1 });
      t.contacts('hit', 1, 'jab', { within: .5 });
      t.run(.4);
    },
  });
  assert.equal(run.result, 'pass', JSON.stringify(run.violations));

  const incomplete: Record<string, unknown> = { ...run.trace };
  delete incomplete.inputs;
  assert.throws(() => verifyTrace(incomplete), /missing inputs/);
  const noInputsButContacts: Trace = { ...run.trace, inputs: [] };
  assert.throws(() => verifyTrace(noInputsButContacts), /contacts without inputs/);

  const replay = replayTrace(run.trace);
  assert.deepEqual(replay.mismatches, [], 'same revision must reproduce contacts and result');
  assert.equal(replay.matches, true);

  const corrupted: Trace = structuredClone(run.trace);
  corrupted.contacts[0]!.power = 999;
  const bad = replayTrace(corrupted);
  assert.equal(bad.matches, false, 'bad data must not pass silently');
  assert.ok(bad.mismatches.some(line => line.includes('power')), bad.mismatches.join('\n'));
});

function sparringArtifactDir(): string {
  const dir = join(import.meta.dirname, '../test-results/combat-bots');
  mkdirSync(dir, { recursive: true });
  return dir;
}

test('combat bots: the sparring fast set plays 16 natural episodes plus labelled fixtures', () => {
  const runs = [...sparringScenarios(), ...sparringExercises()].map(runScenario);
  const report = buildReport(runs);
  validateReport(report);
  validateSparringReport(report);
  const dir = sparringArtifactDir();
  writeFileSync(join(dir, 'sparring-report.json'), JSON.stringify(report, null, 1));

  const broken = runs.filter(run => run.result === 'violation');
  for (const run of broken) saveArtifacts(run);
  const details = broken.map(run =>
    `${run.id}: ${run.violations.map(v => `${v.code} ${v.message}${v.time !== undefined ? ` @${v.time.toFixed(3)}s` : ''}`).join('; ')}`);
  assert.deepEqual(broken.map(run => run.id), [], `sparring Judge violations:\n${details.join('\n')}`);
  assert.equal(exitCode(report), 0);

  const natural = runs.filter(run => run.category === 'natural');
  assert.equal(natural.length, 16);
  assert.equal(report.totals.fixtures, runs.length - 16);
  const combos = new Set(natural.map(run => `${run.sparring!.policy}:${run.fixture.difficulty}:${run.fixture.facing}`));
  for (const policy of ['idle', 'jab-pressure', 'guard', 'mixed']) {
    for (const difficulty of ['street', 'warmup']) {
      for (const facing of [1, -1]) {
        assert.ok(combos.has(`${policy}:${difficulty}:${facing}`), `missing natural episode ${policy}/${difficulty}/${facing}`);
      }
    }
  }
  for (const run of natural) {
    const sparring = run.sparring!;
    assert.equal(sparring.category, 'natural', `${run.id}: natural stats must be labelled ordinary/current`);
    assert.equal(run.trace.category, 'natural', `${run.id}: natural traces must be labelled ordinary/current`);
    assert.equal(sparring.start.phase, 'menu', `${run.id}: a natural episode must start as a fresh fight`);
    assert.equal(sparring.start.playerHp, combatData.fighters.player.hp, `${run.id}: player HP must start full`);
    assert.equal(sparring.start.playerMaxHp, combatData.fighters.player.hp, `${run.id}: player maxHP must be full`);
    assert.equal(sparring.start.workerHp, combatData.fighters.worker.hp, `${run.id}: worker HP must start full`);
    assert.equal(sparring.start.workerMaxHp, combatData.fighters.worker.hp, `${run.id}: worker maxHP must be full`);
    assert.equal(sparring.start.difficulty, run.fixture.difficulty, `${run.id}: difficulty must match the requested profile`);
    assert.equal(sparring.start.training, false, `${run.id}: a natural episode is not a training drill`);
    assert.deepEqual(sparring.start.getup, catalogGetup, `${run.id}: the production getup must be active`);
    assert.deepEqual(
      [sparring.start.playerX, sparring.start.workerX],
      run.fixture.facing === 1
        ? [combatData.fighters.player.x, combatData.fighters.worker.x]
        : [combatData.fighters.worker.x, combatData.fighters.player.x],
      `${run.id}: natural positions must be the createFight pair, mirrored for the other side`,
    );
    assert.ok(sparring.terminal, `${run.id}: no natural result`);
    assert.ok(sparring.countdownSeconds >= 1.5, `${run.id}: countdown did not run`);
    assert.ok(sparring.activeFightingSeconds > 0, `${run.id}: no active fighting time`);
    assert.ok(sparring.stepsAfterTerminal > 0, `${run.id}: result was not held/observed`);
    assert.equal(sparring.contactsAfterTerminal, 0, `${run.id}: contacts after the closed result`);
  }
  // Оба естественных исхода: KO со всеми стадиями и таймер без KO.
  const ko = natural.find(run => run.sparring!.terminal!.reason === 'ko');
  assert.ok(ko, 'the fast set must reach a natural K.O.');
  assert.deepEqual(ko.sparring!.endingStages, ['fall', 'ko', 'fade'], `${ko.id}: K.O. must show fall → KO → fade`);
  const time = natural.find(run => run.sparring!.terminal!.reason === 'time');
  assert.ok(time, 'the fast set must reach the natural timer result');
  // Заявленное покрытие не пустое.
  for (const run of natural.filter(item => item.sparring!.policy === 'idle' && item.fixture.difficulty === 'street')) {
    assert.ok(run.sparring!.metrics.workerHits > 0, `${run.id}: Street must reach and hit the idle player`);
  }
  const guard = natural.find(run => run.sparring!.policy === 'guard' && run.fixture.difficulty === 'street' && run.fixture.facing === 1)!;
  assert.ok(guard.sparring!.metrics.playerBreaks > 0, 'guard episodes must observe a real guard break');
  assert.ok(guard.sparring!.metrics.playerGuardMaxAfterBreak > 0, 'guard must recover after the break');
  const mixed = natural.find(run => run.sparring!.policy === 'mixed' && run.fixture.difficulty === 'street' && run.fixture.facing === 1)!;
  assert.ok(Object.keys(mixed.sparring!.metrics.actionsByKind).length >= 2, 'mixed policy must use several real attacks');

  const fixtures = runs.filter(run => run.category === 'fixture');
  for (const stage of [1, 2, 3]) {
    const run = fixtures.find(item => item.id.includes(`worker-stage-${stage}`))!;
    assert.equal(run.sparring!.category, 'fixture', `${run.id}: fixture stats must stay labelled`);
    assert.equal(run.trace.category, 'fixture', `${run.id}: fixture traces must stay labelled`);
    assert.ok(run.sparring!.metrics.workerStages.includes(stage), `${run.id}: labelled phase ${stage} not observed`);
  }
  for (const wall of ['far', 'near']) {
    const run = fixtures.find(item => item.id === `sparring-fixture-wall-${wall}`)!;
    assert.ok(run.sparring!.metrics.wallSamples > 0, `${run.id}: wall fixture was not at a wall`);
  }
  const drill = fixtures.find(item => item.id === 'sparring-exercise-jab-answer')!;
  assert.ok(drill.sparring!.metrics.workerBlocks > 0, 'the jab drill must meet a real block');
  assert.ok(drill.sparring!.metrics.workerHits > 0, 'the jab drill must meet a lawful worker answer');
  assert.ok(drill.checked >= 3, 'the drill checks must count as real expectations');
});

test('combat bots: the natural duel fixture matches live createFight, legacy fixtures keep the old wake-up', () => {
  const live = createFight('street');
  const natural = buildFixture({ id: 'duel', distance: NATURAL_DISTANCE, facing: 1, difficulty: 'street' });
  assert.equal(natural.phase, live.phase);
  assert.equal(natural.training.enabled, live.training.enabled);
  assert.deepEqual(
    [natural.player.hp, natural.player.maxHp, natural.worker.hp, natural.worker.maxHp],
    [live.player.hp, live.player.maxHp, live.worker.hp, live.worker.maxHp],
    'the natural fixture must not rewrite HP or maxHP',
  );
  assert.deepEqual(natural.getup.policy, live.getup.policy, 'the natural fixture must keep the live getup policy');
  assert.deepEqual([natural.player.x, natural.worker.x], [live.player.x, live.worker.x]);
  assert.deepEqual([natural.player.facing, natural.worker.facing], [live.player.facing, live.worker.facing]);

  for (const id of LEGACY_GETUP_FIXTURES) {
    const fixture = id === 'worker-attack'
      ? { id, attack: 'poke' as const, distance: 260, facing: 1 as const }
      : { id, distance: 260, facing: 1 as const };
    const fight = buildFixture(fixture);
    assert.equal(fight.getup.policy, null, `${id} must stay explicitly legacy`);
    assert.equal(fight.player.maxHp, combatData.fighters.player.hp, `${id}: legacy still starts from full catalog HP`);
  }
});

test('combat bots: sparring traces replay on the same revision, including pause/resume', () => {
  const natural = sparringScenarios().filter(run =>
    (run.id === 'sparring-idle-street-fr' || run.id === 'sparring-mixed-warmup-fl')).map(runScenario);
  const paused = runScenario(sparringScenario({
    id: 'selfcheck-sparring-paused', policy: 'mixed', seed: 909, difficulty: 'street', facing: 1,
    timeoutSeconds: 40, pauseAt: [2, 5],
    check: (t, stats) => t.expectState('two deliberate pauses ran', () => stats.pauses === 2),
  }));
  const combo = runScenario(sparringExercises().find(scenario => scenario.id === 'sparring-exercise-combo-series')!);
  assert.equal(combo.result, 'pass', JSON.stringify(combo.violations));
  for (const run of [...natural, paused, combo]) {
    assert.equal(run.result, 'pass', JSON.stringify(run.violations));
    const replay = replayTrace(run.trace);
    assert.deepEqual(replay.mismatches, [], `${run.id}: replay must reproduce contacts and result`);
    assert.ok(run.trace.transitions.some(transition => transition.type === 'start'), `${run.id}: missing start transition`);
  }
  assert.deepEqual(paused.trace.transitions.filter(transition => transition.type === 'pause').length, 2);
  const corrupted = structuredClone(natural[0]!.trace);
  corrupted.contacts[0]!.time += 1;
  const bad = replayTrace(corrupted);
  assert.equal(bad.matches, false, 'a corrupted sparring trace must not pass');
  assert.ok(bad.mismatches.some(line => line.includes('time')), bad.mismatches.join('\n'));
});

test('combat bots: policy seed is recorded, same seed replays, another seed varies bounded decisions', () => {
  const base = { policy: 'mixed' as const, difficulty: 'warmup' as const, facing: 1 as const, timeoutSeconds: 100 };
  const first = runScenario(sparringScenario({ ...base, seed: 1234, id: 'seed-same-a' }));
  const same = runScenario(sparringScenario({ ...base, seed: 1234, id: 'seed-same-b' }));
  const other = runScenario(sparringScenario({ ...base, seed: 1235, id: 'seed-other' }));
  for (const run of [first, same, other]) assert.equal(run.result, 'pass', JSON.stringify(run.violations));
  assert.deepEqual(first.trace.inputs, same.trace.inputs, 'the same seed must reproduce the same input trace');
  assert.notDeepEqual(first.trace.inputs, other.trace.inputs, 'a different seed must vary allowed decisions');
  for (const run of [first, other]) {
    assert.equal(run.sparring!.seed, run.id === 'seed-other' ? 1235 : 1234);
    assert.equal(run.sparring!.observationDelayMs, 150);
    assert.equal(run.sparring!.decisionIntervalMs, 100);
  }
});

test('tool self-check: a sparring episode without a bounded result is red', () => {
  const run = runScenario(sparringScenario({
    id: 'selfcheck-sparring-no-result', policy: 'mixed', seed: 5, facing: 1, difficulty: 'street',
    fixture: { id: 'training-idle', distance: 260, facing: 1 }, timeoutSeconds: 5,
  }));
  assert.equal(run.result, 'violation');
  assert.equal(run.category, 'fixture');
  assert.ok(run.violations.some(v => v.code === 'missing-result'), JSON.stringify(run.violations));
});
