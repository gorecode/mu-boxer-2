/**
 * Контракт seeded soak: декартов план без пропусков/дублей, строгий разбор
 * аргументов, честная сводка покрытия и ограниченный subprocess smoke самой
 * CLI-команды. Smoke ловит рассинхронизацию soak с текущими правилами боя,
 * которая иначе оставалась незаметной при зелёном CI.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import {
  buildSoakPlan, parseSoakArgs, summarizeCoverage,
} from './bots/soak-plan.ts';
import { sparringScenario, SPARRING_POLICIES } from './bots/sparring.ts';
import { runScenario } from './bots/technician.ts';
import { buildReport, exitCode } from './bots/report.ts';

const sceneLab = join(import.meta.dirname, '..');
const artifactDir = join(sceneLab, 'test-results/combat-bots');

function runCli(argv: string[]) {
  return spawnSync(process.execPath, ['tests/combat-bots-soak.ts', ...argv], {
    cwd: sceneLab, encoding: 'utf8', timeout: 120_000,
  });
}

test('soak plan: every policy, difficulty, side and seed once, in a stable Cartesian order', () => {
  const seeds = [11, 23, 37];
  const plan = buildSoakPlan(seeds);
  assert.equal(plan.length, 60);
  assert.equal(new Set(plan.map(combination => combination.key)).size, plan.length, 'no duplicate combinations');
  assert.deepEqual(plan, buildSoakPlan(seeds), 'the plan order is deterministic');

  const fast = plan.filter(combination => combination.policy !== 'combo');
  assert.equal(fast.length, 48, 'the four fast-set policies × 2 difficulties × 2 sides × 3 seeds');
  assert.equal(new Set(fast.map(combination => combination.key)).size, 48);
  for (const policy of SPARRING_POLICIES) {
    for (const difficulty of ['street', 'warmup']) {
      for (const facing of [1, -1]) {
        for (const seed of seeds) {
          assert.equal(
            fast.filter(combination => combination.policy === policy
              && combination.difficulty === difficulty
              && combination.facing === facing
              && combination.seed === seed).length,
            1,
            `missing combination ${policy}/${difficulty}/${facing}/s${seed}`,
          );
        }
      }
    }
  }
  assert.equal(plan.filter(combination => combination.policy === 'combo').length, 12, 'the expanded matrix includes combo');

  // The previous four-policy matrix is a prefix, so `--max-matches 48` covers it.
  assert.deepEqual(fast.map(combination => combination.key), plan.slice(0, 48).map(combination => combination.key));
  assert.deepEqual(plan.slice(0, 3).map(combination => combination.key), [
    'idle/street/fr/s11', 'idle/street/fr/s23', 'idle/street/fr/s37',
  ]);
});

test('soak args: defaults, explicit values and rejected empty or wrong input', () => {
  assert.deepEqual(parseSoakArgs([]), { minutes: 60, seeds: [11, 23, 37], maxMatches: 400 });
  assert.deepEqual(
    parseSoakArgs(['--minutes', '1.5', '--seeds', '5,9', '--max-matches', '3']),
    { minutes: 1.5, seeds: [5, 9], maxMatches: 3 },
  );
  for (const argv of [
    ['--minutes'],
    ['--minutes', '--seeds', '5'],
    ['--minutes', '0'],
    ['--minutes', 'abc'],
    ['--minutes', '1', '--minutes', '2'],
    ['--seeds'],
    ['--seeds', ''],
    ['--seeds', '1,,2'],
    ['--seeds', '1,1'],
    ['--seeds', '1,x'],
    ['--max-matches', '0'],
    ['--max-matches', '2.5'],
    ['--unknown', '1'],
    ['positional'],
  ]) {
    assert.throws(() => parseSoakArgs(argv), Error, argv.join(' '));
  }
});

test('soak coverage: smoke and partial runs never claim the full matrix', () => {
  const plan = buildSoakPlan([11]);
  assert.equal(plan.length, 20);

  const smoke = summarizeCoverage(plan, 1, 'match-limit');
  assert.equal(smoke.planned, 20);
  assert.equal(smoke.executed, 1);
  assert.equal(smoke.complete, false);
  assert.equal(smoke.label, 'smoke');
  assert.equal(smoke.stopReason, 'match-limit');
  assert.equal(smoke.skipped.length, 19);
  assert.equal(smoke.skipped[0], plan[1]!.key);

  const partial = summarizeCoverage(plan, 5, 'time-target');
  assert.equal(partial.complete, false);
  assert.equal(partial.label, 'partial');
  assert.equal(partial.stopReason, 'time-target');

  const full = summarizeCoverage(plan, plan.length, 'matrix-complete');
  assert.equal(full.complete, true);
  assert.equal(full.label, 'full');
  assert.equal(full.stopReason, 'matrix-complete');
  assert.deepEqual(full.skipped, []);
});

test('soak CLI smoke: a bounded subprocess plays one ordinary fight and reports incomplete coverage', () => {
  const result = runCli(['--minutes', '0.01', '--max-matches', '1', '--seeds', '11']);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);

  const report = JSON.parse(readFileSync(join(artifactDir, 'soak-report.json'), 'utf8')) as {
    minutes: number;
    targetSeconds: number;
    maxMatches: number;
    activeSeconds: number;
    seeds: number[];
    plan: string[];
    coverage: { planned: number; executed: number; skipped: string[]; complete: boolean; label: string; stopReason: string };
    sessions: Array<{
      category: string;
      terminal: { phase: string; reason?: string } | null;
      start: {
        phase: string; playerHp: number; workerHp: number; playerMaxHp: number; workerMaxHp: number;
        difficulty: string; training: boolean; getup: { window: number; max: number; getup: number } | null;
      };
      countdownSeconds: number;
    }>;
    report: { totals: { violations: number; natural: number; fixtures: number } };
  };
  assert.equal(report.minutes, 0.01);
  assert.equal(report.targetSeconds, 0.6);
  assert.equal(report.maxMatches, 1);
  assert.deepEqual(report.seeds, [11]);
  // One seed still plans the whole policy × difficulty × side matrix: 5 × 2 × 2 = 20.
  assert.equal(report.coverage.planned, 20);
  assert.equal(report.coverage.executed, 1);
  assert.equal(report.coverage.complete, false);
  assert.equal(report.coverage.label, 'smoke');
  assert.equal(report.coverage.stopReason, 'match-limit');
  assert.equal(report.coverage.skipped.length, 19);
  assert.equal(report.plan.length, 20);
  assert.ok(report.activeSeconds > 0, 'the smoke must record active model time');
  assert.equal(report.report.totals.violations, 0);
  assert.equal(report.report.totals.natural, 1);

  const session = report.sessions[0]!;
  assert.equal(session.category, 'natural');
  assert.ok(session.terminal, 'the smoke match must reach a natural result');
  assert.equal(session.start.phase, 'menu');
  assert.equal(session.start.playerHp, combatData.fighters.player.hp);
  assert.equal(session.start.playerMaxHp, combatData.fighters.player.hp);
  assert.equal(session.start.workerHp, combatData.fighters.worker.hp);
  assert.equal(session.start.workerMaxHp, combatData.fighters.worker.hp);
  assert.equal(session.start.difficulty, 'street');
  assert.equal(session.start.training, false);
  assert.deepEqual(session.start.getup, combatData.getup.enabled ? {
    window: combatData.getup.window, max: combatData.getup.max, getup: combatData.getup.getup,
  } : null);
  assert.ok(session.countdownSeconds >= combatData.round.countdown - 1 / 120, 'the production countdown must run');
});

test('soak CLI budget: the time target stops between matches and reports partial coverage', () => {
  const result = runCli(['--minutes', '0.01', '--seeds', '11,23,37']);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const report = JSON.parse(readFileSync(join(artifactDir, 'soak-report.json'), 'utf8')) as {
    coverage: { planned: number; executed: number; complete: boolean; label: string; stopReason: string };
  };
  assert.equal(report.coverage.planned, 60);
  assert.equal(report.coverage.executed, 1, 'the first match exceeds the tiny target, but it is not interrupted');
  assert.equal(report.coverage.complete, false);
  assert.equal(report.coverage.label, 'smoke');
  assert.equal(report.coverage.stopReason, 'time-target');
});

test('soak CLI args: wrong input exits non-zero before any match', () => {
  const result = runCli(['--minutes', 'abc']);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--minutes must be a positive number/);
});

test('soak gate: a Judge violation is a non-zero report, so a broken run cannot look green', () => {
  const broken = runScenario(sparringScenario({
    id: 'soak-selfcheck-violation', policy: 'idle', seed: 11, difficulty: 'street', facing: 1,
    timeoutSeconds: 4, expectResult: false,
    check: t => t.expectState('deliberately false soak contract', () => false),
  }));
  assert.equal(broken.result, 'violation');
  assert.equal(exitCode(buildReport([broken])), 1);
});
