/**
 * Длительный seeded soak спарринг-ботов: каждая комбинация политика ×
 * сложность × сторона × seed выполняется один раз, с переходами
 * pause/resume/restart. Время — активные модельные секунды fighting, не
 * wall-clock и не FPS; `--minutes` ограничивает их между матчами, начатый
 * матч не обрывается. `--max-matches` — жёсткий предел числа матчей.
 * Остановка по бюджету не считается полным покрытием матрицы: отчёт содержит
 * planned/executed/skipped и причину остановки.
 *
 * Запуск из `scene-lab/`: `npm run soak:combat-bots [-- --minutes 60]
 * [-- --seeds 11,23,37] [-- --max-matches 400]`. Короткий smoke:
 * `--minutes 0.01 --max-matches 1`. В обычные проверки CI входит только
 * smoke-регрессия CLI из `tests/combat-bots-soak.test.ts`, не полный прогон.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { combatData } from '../src/fight/combat-data.ts';
import { runScenario, STEP, type ScenarioResult } from './bots/technician.ts';
import {
  sparringScenario, DECISION_INTERVAL_MS, OBSERVATION_DELAY_MS, type SparringStats,
} from './bots/sparring.ts';
import { buildReport, exitCode, validateReport } from './bots/report.ts';
import {
  buildSoakPlan, parseSoakArgs, summarizeCoverage, type SoakStopReason,
} from './bots/soak-plan.ts';

function readOptions() {
  try {
    return parseSoakArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`soak: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}
const options = readOptions();
const { minutes, seeds, maxMatches } = options;
const targetSeconds = minutes * 60;

const artifactDir = join(import.meta.dirname, '../test-results/combat-bots');
const reportPath = join(artifactDir, 'soak-report.json');
const plan = buildSoakPlan(seeds);

/** Production getup contract from the catalog, not a copy of the numbers in this command. */
const productionGetup = combatData.getup.enabled
  ? { window: combatData.getup.window, max: combatData.getup.max, getup: combatData.getup.getup }
  : null;

function sameGetup(actual: SparringStats['start']['getup']): boolean {
  if (actual === null || productionGetup === null) return actual === productionGetup;
  return actual.window === productionGetup.window
    && actual.max === productionGetup.max
    && actual.getup === productionGetup.getup;
}

function saveArtifacts(run: ScenarioResult): void {
  mkdirSync(artifactDir, { recursive: true });
  writeFileSync(join(artifactDir, `trace-${run.id}.json`), JSON.stringify(run.trace, null, 1));
  writeFileSync(join(artifactDir, `filmstrip-${run.id}.json`), JSON.stringify(run.filmstrip, null, 1));
}

interface SoakSession {
  index: number;
  id: string;
  category: 'natural' | 'fixture';
  seed: number;
  policy: SparringStats['policy'];
  difficulty: 'street' | 'warmup';
  facing: 1 | -1;
  start: SparringStats['start'];
  countdownSeconds: number;
  activeSeconds: number;
  terminal: { phase: string; reason?: string; at: number };
  contacts: number;
  inputs: number;
  pauses: number;
  stepsAfterTerminal: number;
  restartFresh: boolean;
}

const runs: ScenarioResult[] = [];
const sessions: SoakSession[] = [];
let activeSeconds = 0;
let stopReason: SoakStopReason | null = null;

for (const combination of plan) {
  if (sessions.length >= maxMatches) { stopReason = 'match-limit'; break; }
  if (activeSeconds >= targetSeconds) { stopReason = 'time-target'; break; }
  const { policy, difficulty, facing, seed } = combination;
  const index = sessions.length;
  const pauseAt = 2 + index % 3;
  const id = `soak-${String(index).padStart(3, '0')}-${policy}-${difficulty}-${facing === 1 ? 'fr' : 'fl'}-s${seed}`;
  const run = runScenario(sparringScenario({
    id,
    title: `ordinary fight ${combination.key}, pause at ${pauseAt}s`,
    policy, seed, difficulty, facing, timeoutSeconds: 100, pauseAt: [pauseAt],
    check: (t, stats) => {
      t.expectState('soak session is an ordinary fight, not a special fixture', () => stats.category === 'natural');
      t.expectState('soak session records a terminal result', () => stats.terminal !== null);
      t.expectState('soak pause/resume transition ran once', () => stats.pauses === 1);
      t.expectState('closed soak fight emits no late contacts', () => stats.contactsAfterTerminal === 0);
      t.expectState('soak session starts from the production menu with full HP/maxHP', () =>
        stats.start.phase === 'menu'
        && stats.start.playerHp === combatData.fighters.player.hp
        && stats.start.playerMaxHp === combatData.fighters.player.hp
        && stats.start.workerHp === combatData.fighters.worker.hp
        && stats.start.workerMaxHp === combatData.fighters.worker.hp
        && stats.start.training === false
        && stats.countdownSeconds >= combatData.round.countdown - STEP);
      t.expectState('soak session uses the requested difficulty and honest mirrored start', () =>
        stats.start.difficulty === difficulty
        && stats.start.playerX === (facing === 1 ? combatData.fighters.player.x : combatData.fighters.worker.x)
        && stats.start.workerX === (facing === 1 ? combatData.fighters.worker.x : combatData.fighters.player.x));
      t.expectState('soak session keeps the delayed observation profile', () =>
        stats.observationDelayMs === OBSERVATION_DELAY_MS && stats.decisionIntervalMs === DECISION_INTERVAL_MS);
      t.expectState('soak session starts with the production getup rules', () => sameGetup(stats.start.getup));
    },
  }));
  runs.push(run);
  if (run.result !== 'pass') {
    saveArtifacts(run);
    console.error(`soak violation in ${run.id}:`, run.violations);
    process.exit(1);
  }
  const sparring = run.sparring!;
  const startTransition = run.trace.transitions.find(transition => transition.type === 'start');
  const firstInput = run.trace.inputs[0];
  const restartFresh = !startTransition || startTransition.step === 0;
  if (!restartFresh || (firstInput !== undefined && firstInput.id !== 1)) {
    saveArtifacts(run);
    console.error(`soak restart is not a fresh session in ${run.id}:`, startTransition, firstInput);
    process.exit(1);
  }
  activeSeconds += sparring.activeFightingSeconds;
  sessions.push({
    index, id, category: run.category, seed, policy, difficulty, facing,
    start: sparring.start,
    countdownSeconds: sparring.countdownSeconds,
    activeSeconds: sparring.activeFightingSeconds,
    terminal: sparring.terminal!,
    contacts: run.contacts,
    inputs: run.inputs,
    pauses: sparring.pauses,
    stepsAfterTerminal: sparring.stepsAfterTerminal,
    restartFresh,
  });
  if (sessions.length % 10 === 0) {
    console.log(`soak: ${sessions.length}/${plan.length} combinations, ${activeSeconds.toFixed(1)} / ${targetSeconds} active model seconds`);
  }
}

const coverage = summarizeCoverage(plan, sessions.length, stopReason ?? 'matrix-complete');
const report = buildReport(runs);
validateReport(report);
mkdirSync(artifactDir, { recursive: true });
writeFileSync(reportPath, JSON.stringify({
  minutes,
  targetSeconds,
  maxMatches,
  activeSeconds: Number(activeSeconds.toFixed(3)),
  seeds,
  plan: plan.map(combination => combination.key),
  coverage,
  sessions,
  report,
}, null, 1));

const failures = report.totals.violations;
console.log(`soak: ${coverage.executed}/${coverage.planned} combinations (${coverage.label}), ${activeSeconds.toFixed(1)} active model seconds`);
console.log(`soak: stop ${coverage.stopReason}, ${coverage.skipped.length} skipped; report ${reportPath}`);
if (!coverage.complete) console.log('soak: matrix is not complete; this run is not full coverage');
if (failures > 0 || exitCode(report) !== 0) process.exit(1);
