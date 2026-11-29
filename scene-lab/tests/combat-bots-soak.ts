/**
 * Длительный seeded soak спарринг-ботов: несколько фиксируемых seed, повторы
 * матчей и переходы pause/resume/restart. Время — активные модельные секунды
 * fighting, не wall-clock и не FPS; поэтому 30 минут укладываются в секунды.
 *
 * Запуск из `scene-lab/`: `npm run soak:combat-bots [-- --minutes 30]
 * [-- --seeds 11,23,37] [-- --max-matches 400]`. В обычные проверки CI не входит.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runScenario, type ScenarioResult } from './bots/technician.ts';
import { sparringScenario, type SparringPolicyId } from './bots/sparring.ts';
import { buildReport, exitCode, validateReport } from './bots/report.ts';

const args = process.argv.slice(2);
function option(name: string, fallback: string): string {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback;
}

const minutes = Number(option('minutes', '30'));
const seeds = option('seeds', '11,23,37').split(',').map(Number).filter(Number.isFinite);
const maxMatches = Number(option('max-matches', '400'));
const targetSeconds = minutes * 60;
if (!Number.isFinite(minutes) || minutes <= 0) throw new Error('--minutes must be a positive number');
if (seeds.length === 0) throw new Error('--seeds must list at least one numeric seed');
if (!Number.isFinite(maxMatches) || maxMatches <= 0) throw new Error('--max-matches must be a positive number');

const POLICIES: SparringPolicyId[] = ['idle', 'jab-pressure', 'guard', 'mixed'];
const artifactDir = join(import.meta.dirname, '../test-results/combat-bots');
const reportPath = join(artifactDir, 'soak-report.json');

function saveArtifacts(run: ScenarioResult): void {
  mkdirSync(artifactDir, { recursive: true });
  writeFileSync(join(artifactDir, `trace-${run.id}.json`), JSON.stringify(run.trace, null, 1));
  writeFileSync(join(artifactDir, `filmstrip-${run.id}.json`), JSON.stringify(run.filmstrip, null, 1));
}

interface SoakSession {
  index: number;
  id: string;
  seed: number;
  policy: SparringPolicyId;
  difficulty: 'street' | 'warmup';
  facing: 1 | -1;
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
const combinations = new Map<string, number>();
let activeSeconds = 0;
let index = 0;

while (activeSeconds < targetSeconds && index < maxMatches) {
  const policy = POLICIES[index % POLICIES.length];
  const difficulty: 'street' | 'warmup' = index % 2 === 0 ? 'street' : 'warmup';
  const facing: 1 | -1 = index % 4 < 2 ? 1 : -1;
  const seed = seeds[index % seeds.length]!;
  const pauseAt = 2 + index % 3;
  const id = `soak-${String(index).padStart(3, '0')}-${policy}-${difficulty}-${facing === 1 ? 'fr' : 'fl'}-s${seed}`;
  const combination = `${policy}/${difficulty}/${facing}/s${seed}`;
  combinations.set(combination, (combinations.get(combination) ?? 0) + 1);

  const run = runScenario(sparringScenario({
    id,
    title: `soak ${combination}, pause at ${pauseAt}s`,
    policy, seed, difficulty, facing, timeoutSeconds: 100, pauseAt: [pauseAt],
    check: (t, stats) => {
      t.expectState('soak session records a terminal result', () => stats.terminal !== null);
      t.expectState('soak pause/resume transition ran once', () => stats.pauses === 1);
      t.expectState('closed soak fight emits no late contacts', () => stats.contactsAfterTerminal === 0);
      t.expectState('soak session started as a fresh fight', () =>
        stats.start.phase === 'menu' && stats.start.playerHp === 100 && stats.start.workerHp === 120);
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
    index, id, seed, policy, difficulty, facing,
    activeSeconds: sparring.activeFightingSeconds,
    terminal: sparring.terminal!,
    contacts: run.contacts,
    inputs: run.inputs,
    pauses: sparring.pauses,
    stepsAfterTerminal: sparring.stepsAfterTerminal,
    restartFresh,
  });
  index++;
  if (index % 10 === 0) {
    console.log(`soak: ${index} matches, ${activeSeconds.toFixed(1)} / ${targetSeconds} active model seconds`);
  }
}

const report = buildReport(runs);
validateReport(report);
mkdirSync(artifactDir, { recursive: true });
writeFileSync(reportPath, JSON.stringify({
  minutes,
  targetSeconds,
  activeSeconds: Number(activeSeconds.toFixed(3)),
  matches: sessions.length,
  restarts: sessions.length - 1,
  seeds,
  combinations: Object.fromEntries(combinations),
  sessions,
  report,
}, null, 1));

const failures = report.totals.violations;
console.log(`soak: ${sessions.length} matches, ${activeSeconds.toFixed(1)} active model seconds, ${failures} violations`);
console.log(`soak: report ${reportPath}`);
if (failures > 0 || exitCode(report) !== 0) process.exit(1);
if (activeSeconds < targetSeconds) {
  console.error(`soak did not reach the target: ${activeSeconds.toFixed(1)} < ${targetSeconds} active seconds`);
  process.exit(1);
}
