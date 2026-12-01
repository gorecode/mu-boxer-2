// Генератор реального боевого фрагмента для сценария звуковой лаборатории.
// Запуск из scene-lab/: `node src/sound-lab/record-fight-trace.ts` (Node 24+).
// Пишет src/sound-lab/fight-trace.ts; файл перегенерируется целиком, вручную не правится.
import { writeFileSync } from 'node:fs';
import { createFight, idleInput, startFight, stepFight, type FightEvent, type Input } from '../fight/model.ts';
import { STEP_SECONDS } from '../fight/time.ts';

const dt = STEP_SECONDS;
const seconds = 9;
interface Cue { t: number; apply: (input: Input) => void }

// Сценарий спарринга: сближение, серия лёгких, тяжёлый, пауза, ответ с блоком, ещё размен.
const cues: Cue[] = [
  { t: 3.15, apply: i => { i.attackPressed = 'jab'; } },
  { t: 3.6, apply: i => { i.attackPressed = 'jab'; } },
  { t: 4.3, apply: i => { i.attackPressed = 'rearKick'; } },
  { t: 5.1, apply: i => { i.attackPressed = 'leadKick'; } },
  { t: 6.3, apply: i => { i.jump = true; } },
  { t: 7.9, apply: i => { i.attackPressed = 'jab'; } },
];

const fight = createFight('street', true);
fight.training.dummy = 'cpu';
startFight(fight);
const trace: Array<{ t: number; event: FightEvent }> = [];
for (let frame = 0; frame < Math.round(seconds / dt); frame++) {
  const t = frame * dt;
  const input = idleInput();
  const distance = Math.abs(fight.worker.x - fight.player.x);
  if (t > 1.55 && distance > 235 && fight.player.y === 0) input.right = true;
  if (t > 3.45 && t < 4.15 && fight.player.stun <= 0) input.block = true;
  if (t > 7.2 && t < 7.85 && fight.player.stun <= 0) input.block = true;
  for (const cue of cues) if (Math.abs(cue.t - t) < dt / 2) cue.apply(input);
  stepFight(fight, input, dt);
  for (const event of fight.events) trace.push({ t, event });
}
const summary = trace.map(entry => `${entry.t.toFixed(3)} ${entry.event.type}${entry.event.attack ? ` ${entry.event.attack}` : ''}${entry.event.power ? ` p${entry.event.power}` : ''} → ${entry.event.target}`);
console.log(`events: ${trace.length}`);
console.log(summary.join('\n'));

const header = `// Сгенерировано командой \`node src/sound-lab/record-fight-trace.ts\` (Node 24).
// Источник: реальная симуляция createFight('street', true), манекен 'cpu', шаг 1/120 с;
// расписание нажатий и блоков — в record-fight-trace.ts. ${trace.length} событий за ${seconds} с.
// Файл данные, не редактировать вручную — перегенерировать скриптом.
import type { LabEvent } from './synth.ts';

export interface TraceEntry { t: number; event: LabEvent }

export const combatTrace: TraceEntry[] = [`;

const body = trace.map(entry => `  { t: ${entry.t.toFixed(4)}, event: ${JSON.stringify({ type: entry.event.type, target: entry.event.target, power: entry.event.power, ...(entry.event.attack ? { attack: entry.event.attack } : {}), ...(entry.event.direction !== undefined ? { direction: entry.event.direction } : {}) })} },`).join('\n');
writeFileSync(new URL('./fight-trace.ts', import.meta.url), `${header}\n${body}\n];\n`);
console.log('written: src/sound-lab/fight-trace.ts');
