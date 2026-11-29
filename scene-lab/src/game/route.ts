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
  { id: 'precinct', scene: 'precinct', encounter: { kind: 'stub', opponent: 'Участковый' }, next: 'animator' },
  { id: 'animator', scene: 'animator', encounter: { kind: 'stub', opponent: 'Аниматор' }, next: 'slider' },
  { id: 'slider', scene: 'slider', encounter: { kind: 'stub', opponent: 'Неформал' }, next: 'service' },
  { id: 'service', scene: 'service', encounter: { kind: 'stub', opponent: 'Анжелика' }, next: 'queue' },
  { id: 'queue', scene: 'queue', encounter: { kind: 'stub', opponent: 'Бабка' }, next: 'bandit' },
  { id: 'bandit', scene: 'bandit', encounter: { kind: 'stub', opponent: 'Бандит' }, next: 'epilogue' },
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
