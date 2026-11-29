/** Компактный JSON-отчёт прогона ботов: сборка, сценарии, знаменатели, нарушения. */
import { spawnSync } from 'node:child_process';
import type { ScenarioResult } from './technician.ts';

export interface BotReport {
  build: { commit: string };
  timeModel: string;
  timeRenderer: string;
  seed: string;
  totals: {
    scenarios: number; checked: number; samples: number; contacts: number; inputs: number; violations: number;
  };
  scenarios: Array<{
    id: string; group: ScenarioResult['group']; title: string; device: string; fixture: ScenarioResult['fixture'];
    result: 'pass' | 'violation'; seconds: number; wallMs: number;
    samples: number; checked: number; contacts: number; inputs: number;
    latencies: Array<{ kind: string; recognitionMs: number; activeMs?: number }>;
    violations: Array<{ code: string; message: string; time?: number }>;
  }>;
}

/** Коммит ревизии для отчёта; вне git-дерева — явная пометка вместо выдумки. */
export function currentCommit(): string {
  const result = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : 'unknown';
}

export function buildReport(runs: ScenarioResult[]): BotReport {
  return {
    build: { commit: currentCommit() },
    timeModel: 'fixed 120 Hz model steps',
    timeRenderer: 'model runs are headless; browser runs use the controlled Playwright clock',
    seed: 'deterministic, no RNG in the fight model',
    totals: {
      scenarios: runs.length,
      checked: runs.reduce((sum, run) => sum + run.checked, 0),
      samples: runs.reduce((sum, run) => sum + run.samples, 0),
      contacts: runs.reduce((sum, run) => sum + run.contacts, 0),
      inputs: runs.reduce((sum, run) => sum + run.inputs, 0),
      violations: runs.reduce((sum, run) => sum + run.violations.length, 0),
    },
    scenarios: runs.map(run => ({
      id: run.id, group: run.group, title: run.title, device: run.device, fixture: run.fixture,
      result: run.result, seconds: Number(run.seconds.toFixed(3)), wallMs: run.wallMs,
      samples: run.samples, checked: run.checked, contacts: run.contacts, inputs: run.inputs,
      latencies: run.latencies,
      violations: run.violations.map(v => ({ code: v.code, message: v.message, time: v.time })),
    })),
  };
}

/** Отчёт без сценариев или с нулевыми знаменателями зелёным не считается. */
export function validateReport(report: BotReport): void {
  if (report.totals.scenarios === 0) throw new Error('report has 0 scenarios');
  if (report.totals.samples === 0) throw new Error('report has 0 state samples');
  if (report.totals.checked === 0) throw new Error('report has 0 checked expectations');
  if (report.totals.inputs === 0) throw new Error('report has 0 recorded inputs');
  for (const scenario of report.scenarios) {
    if (scenario.samples === 0 || scenario.checked === 0 || scenario.inputs === 0) {
      throw new Error(`scenario ${scenario.id}: 0 samples/checked/inputs is not a green denominator`);
    }
  }
}

export function exitCode(report: BotReport): number {
  return report.totals.violations === 0 ? 0 : 1;
}
