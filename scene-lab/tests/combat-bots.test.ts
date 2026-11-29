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
import { buildReport, currentCommit, exitCode, validateReport } from './bots/report.ts';
import { replayTrace, runScenario, verifyTrace, type Scenario, type ScenarioResult, type Trace } from './bots/technician.ts';
import { scenarios } from './bots/scenarios.ts';

const artifactDir = join(import.meta.dirname, '../test-results/combat-bots');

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
