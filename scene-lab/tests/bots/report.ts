/** Компактный JSON-отчёт прогона ботов: сборка, сценарии, знаменатели, нарушения. */
import { spawnSync } from 'node:child_process';
import type { ScenarioResult } from './technician.ts';
import type { PvPResult } from './pvp.ts';

export type BotRun = ScenarioResult | PvPResult;

export interface BotReport {
  build: { commit: string };
  timeModel: string;
  timeRenderer: string;
  seed: string;
  totals: {
    scenarios: number; natural: number; fixtures: number;
    checked: number; samples: number; contacts: number; inputs: number; violations: number;
    activeFightSeconds: number;
  };
  scenarios: Array<{
    id: string; group: string; title: string; device: string;
    fixture: ScenarioResult['fixture'] | PvPResult['fixture'];
    category: ScenarioResult['category'];
    result: 'pass' | 'violation'; seconds: number; wallMs: number;
    samples: number; checked: number; contacts: number; inputs: number;
    latencies: Array<{ kind: string; recognitionMs: number; activeMs?: number }>;
    sparring?: ScenarioResult['sparring'];
    pvp?: PvPResult['pvp'];
    violations: Array<{ code: string; message: string; time?: number }>;
  }>;
}

/** Коммит ревизии для отчёта; вне git-дерева — явная пометка вместо выдумки. */
export function currentCommit(): string {
  const result = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : 'unknown';
}

export function buildReport(runs: readonly BotRun[]): BotReport {
  const sparringOf = (run: BotRun): ScenarioResult['sparring'] => ('sparring' in run ? run.sparring : undefined);
  const pvpOf = (run: BotRun): PvPResult['pvp'] => ('pvp' in run ? run.pvp : undefined);
  return {
    build: { commit: currentCommit() },
    timeModel: 'fixed 120 Hz model steps',
    timeRenderer: 'model runs are headless; browser runs use the controlled Playwright clock',
    seed: 'fight model has no RNG; sparring and pvp policy seeds are recorded per scenario',
    totals: {
      scenarios: runs.length,
      natural: runs.filter(run => run.category === 'natural').length,
      fixtures: runs.filter(run => run.category === 'fixture').length,
      checked: runs.reduce((sum, run) => sum + run.checked, 0),
      samples: runs.reduce((sum, run) => sum + run.samples, 0),
      contacts: runs.reduce((sum, run) => sum + run.contacts, 0),
      inputs: runs.reduce((sum, run) => sum + run.inputs, 0),
      violations: runs.reduce((sum, run) => sum + run.violations.length, 0),
      activeFightSeconds: Number(runs.reduce((sum, run) =>
        sum + (sparringOf(run)?.activeFightingSeconds ?? pvpOf(run)?.activeFightingSeconds ?? 0), 0).toFixed(3)),
    },
    scenarios: runs.map(run => ({
      id: run.id, group: run.group, title: run.title, device: run.device, fixture: run.fixture,
      category: run.category,
      result: run.result, seconds: Number(run.seconds.toFixed(3)), wallMs: run.wallMs,
      samples: run.samples, checked: run.checked, contacts: run.contacts, inputs: run.inputs,
      latencies: run.latencies,
      ...(sparringOf(run) ? { sparring: sparringOf(run) } : {}),
      ...(pvpOf(run) ? { pvp: pvpOf(run) } : {}),
      violations: run.violations.map(v => ({ code: v.code, message: v.message, time: v.time })),
    })),
  };
}

/** Отчёт без сценариев или с нулевыми знаменателями зелёным не считается. */
export function validateReport(report: BotReport): void {
  if (report.totals.scenarios === 0) throw new Error('report has 0 scenarios');
  if (report.totals.samples === 0) throw new Error('report has 0 state samples');
  if (report.totals.checked === 0) throw new Error('report has 0 checked expectations');
  for (const scenario of report.scenarios) {
    if (scenario.samples === 0 || scenario.checked === 0) {
      throw new Error(`scenario ${scenario.id}: 0 samples/checked is not a green denominator`);
    }
    // Бездействие по объявленной политике — не пустая запись; остальные боты обязаны прислать ввод.
    if (scenario.inputs === 0 && scenario.sparring?.policy !== 'idle'
      && !(scenario.pvp && scenario.pvp.strategies.p1 === 'idle' && scenario.pvp.strategies.p2 === 'idle')) {
      throw new Error(`scenario ${scenario.id}: 0 recorded inputs is not a green denominator`);
    }
  }
}

/** Быстрый набор спарринга: ровно 16 natural-эпизодов, каждый с результатом и seed. */
export function validateSparringReport(report: BotReport): void {
  const natural = report.scenarios.filter(scenario => scenario.category === 'natural');
  if (natural.length !== 16) throw new Error(`sparring fast set must have 16 natural episodes, got ${natural.length}`);
  for (const scenario of natural) {
    if (!scenario.sparring) throw new Error(`natural episode ${scenario.id}: missing sparring stats`);
    if (scenario.sparring.category !== 'natural') {
      throw new Error(`natural episode ${scenario.id}: stats category ${scenario.sparring.category} is not natural`);
    }
    if (!scenario.sparring.terminal) throw new Error(`natural episode ${scenario.id}: no terminal result`);
    if (!Number.isFinite(scenario.sparring.seed)) throw new Error(`natural episode ${scenario.id}: missing seed`);
    if (scenario.sparring.observationDelayMs !== 150 || scenario.sparring.decisionIntervalMs !== 100) {
      throw new Error(`natural episode ${scenario.id}: unexpected observation/decision profile`);
    }
  }
}

export function exitCode(report: BotReport): number {
  return report.totals.violations === 0 ? 0 : 1;
}
