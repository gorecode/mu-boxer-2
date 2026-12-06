export type StageId =
  | 'prologue'
  | 'worker'
  | 'precinct'
  | 'animator'
  | 'slider'
  | 'service'
  | 'queue'
  | 'bandit'
  | 'epilogue';

export type EncounterKind = 'fight' | 'stub';

export interface StageEncounter {
  kind: EncounterKind;
  /** Nominative display name used by the game shell. */
  opponent: string;
  /** Approved stub message shown by the game shell; only `kind: 'stub'` has one. */
  message?: string;
}

export interface Stage {
  id: StageId;
  /** Scene id in `scenes.ts` that supplies the cutscene for this stage. */
  scene: StageId;
  /** What follows the cutscene. `null` starts the next scene immediately. */
  encounter: StageEncounter | null;
  /** Next story stage; `null` ends the run. */
  next: StageId | null;
}

export const stages: readonly Stage[] = [
  { id: 'prologue', scene: 'prologue', encounter: null, next: 'worker' },
  { id: 'worker', scene: 'worker', encounter: { kind: 'fight', opponent: 'Рабочий' }, next: 'precinct' },
  { id: 'precinct', scene: 'precinct', encounter: { kind: 'stub', opponent: 'Участковый', message: 'Заглушка боя с Участковым. После победы Боксёр нашёл бы памятку: справки выдают в МФЦ.' }, next: 'animator' },
  { id: 'animator', scene: 'animator', encounter: { kind: 'stub', opponent: 'Аниматор', message: 'Заглушка боя с Аниматором. После победы Боксёр продолжил бы путь к МФЦ.' }, next: 'slider' },
  { id: 'slider', scene: 'slider', encounter: { kind: 'stub', opponent: 'Неформал', message: 'Заглушка боя с Неформалом. После победы Боксёр продолжил бы путь к зданию МФЦ.' }, next: 'service' },
  { id: 'service', scene: 'service', encounter: { kind: 'stub', opponent: 'Анжелика', message: 'Заглушка боя с Анжеликой. После победы Боксёр отправился бы за справкой к другим сотрудникам.' }, next: 'queue' },
  { id: 'queue', scene: 'queue', encounter: { kind: 'stub', opponent: 'Бабка', message: 'Заглушка боя с Бабкой. После победы Боксёр прошёл бы к окошку.' }, next: 'bandit' },
  { id: 'bandit', scene: 'bandit', encounter: { kind: 'stub', opponent: 'Бандит', message: 'Заглушка боя с Бандитом. После победы Боксёр забрал бы пустой бланк справки.' }, next: 'epilogue' },
  { id: 'epilogue', scene: 'epilogue', encounter: null, next: null },
];

export const firstStageId: StageId = 'prologue';

const byId = new Map(stages.map((stage) => [stage.id, stage]));

export function isStageId(value: string | null | undefined): value is StageId {
  return typeof value === 'string' && byId.has(value as StageId);
}

export function stageById(id: StageId): Stage {
  const stage = byId.get(id);
  if (!stage) throw new Error(`Unknown stage: ${id}`);
  return stage;
}

export function nextStage(id: StageId): Stage | null {
  const next = stageById(id).next;
  return next ? stageById(next) : null;
}

/** Approved text for the stub fight of this stage; real fights and pure scenes have none. */
export function stubMessage(id: StageId): string {
  const message = stageById(id).encounter?.message;
  if (stageById(id).encounter?.kind !== 'stub' || !message) throw new Error(`Stage ${id} has no stub fight`);
  return message;
}
