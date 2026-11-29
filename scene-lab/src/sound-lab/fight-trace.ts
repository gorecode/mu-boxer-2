// Сгенерировано командой `node src/sound-lab/record-fight-trace.ts` (Node 24).
// Источник: реальная симуляция createFight('street', true), манекен 'cpu', шаг 1/120 с;
// расписание нажатий и блоков — в record-fight-trace.ts. 10 событий за 9 с.
// Файл данные, не редактировать вручную — перегенерировать скриптом.
import type { LabEvent } from './synth.ts';

export interface TraceEntry { t: number; event: LabEvent }

export const combatTrace: TraceEntry[] = [
  { t: 1.6000, event: {"type":"start","target":"player","power":0} },
  { t: 2.7833, event: {"type":"hit","target":"player","power":14,"attack":"thrust","direction":-1} },
  { t: 3.3333, event: {"type":"hit","target":"worker","power":8,"attack":"jab","direction":1} },
  { t: 4.3833, event: {"type":"hit","target":"worker","power":20,"attack":"rearKick","direction":1} },
  { t: 5.1833, event: {"type":"block","target":"worker","power":14,"attack":"leadKick","direction":1} },
  { t: 5.5750, event: {"type":"hit","target":"player","power":12,"attack":"poke","direction":-1} },
  { t: 6.3000, event: {"type":"jump","target":"player","power":0} },
  { t: 6.9333, event: {"type":"hit","target":"player","power":22,"attack":"overhead","direction":-1} },
  { t: 7.4917, event: {"type":"land","target":"player","power":0} },
  { t: 7.9833, event: {"type":"hit","target":"worker","power":8,"attack":"jab","direction":1} },
];
