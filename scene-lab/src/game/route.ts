import type { CharacterId } from '../fight/types.ts';
import { DEFAULT_ARENA_ID, type ArenaId } from '../fight/arenas.ts';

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

interface EncounterArena {
  /** Arena identity authored for this story encounter; a future fight host binds it from here. */
  arena: ArenaId;
}

export interface FightEncounter extends EncounterArena {
  kind: 'fight';
  /** Nominative display name used by the game shell. */
  opponent: string;
  /** Character identity the fight host runs on seat p2. */
  character: CharacterId;
}

export interface StubEncounter extends EncounterArena {
  kind: 'stub';
  /** Nominative display name used by the game shell. */
  opponent: string;
  /** Approved stub message shown by the game shell. */
  message: string;
}

export type StageEncounter = FightEncounter | StubEncounter;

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
  { id: 'worker', scene: 'worker', encounter: { kind: 'fight', opponent: 'Рабочий', character: 'worker', arena: DEFAULT_ARENA_ID }, next: 'precinct' },
  { id: 'precinct', scene: 'precinct', encounter: { kind: 'fight', opponent: 'Участковый', character: 'officer', arena: 'precinct-office' }, next: 'animator' },
  { id: 'animator', scene: 'animator', encounter: { kind: 'stub', opponent: 'Аниматор', message: 'Заглушка боя с Аниматором. После победы Боксёр продолжил бы путь к МФЦ.', arena: DEFAULT_ARENA_ID }, next: 'slider' },
  { id: 'slider', scene: 'slider', encounter: { kind: 'stub', opponent: 'Неформал', message: 'Заглушка боя с Неформалом. После победы Боксёр продолжил бы путь к зданию МФЦ.', arena: DEFAULT_ARENA_ID }, next: 'service' },
  { id: 'service', scene: 'service', encounter: { kind: 'stub', opponent: 'Анжелика', message: 'Заглушка боя с Анжеликой. После победы Боксёр отправился бы за справкой к другим сотрудникам.', arena: DEFAULT_ARENA_ID }, next: 'queue' },
  { id: 'queue', scene: 'queue', encounter: { kind: 'stub', opponent: 'Бабка', message: 'Заглушка боя с Бабкой. После победы Боксёр прошёл бы к окошку.', arena: DEFAULT_ARENA_ID }, next: 'bandit' },
  { id: 'bandit', scene: 'bandit', encounter: { kind: 'stub', opponent: 'Бандит', message: 'Заглушка боя с Бандитом. После победы Боксёр забрал бы пустой бланк справки.', arena: DEFAULT_ARENA_ID }, next: 'epilogue' },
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
  const encounter = stageById(id).encounter;
  if (encounter?.kind !== 'stub') throw new Error(`Stage ${id} has no stub fight`);
  return encounter.message;
}

/** Arena identity authored on any stage encounter, real fight or future stub upgrade. */
export function encounterArena(encounter: StageEncounter): ArenaId {
  return encounter.arena;
}

/** Arena identity of an authored stage; null for a pure scene with no encounter. */
export function stageArena(stage: Stage): ArenaId | null {
  return stage.encounter ? encounterArena(stage.encounter) : null;
}

/** Arena identity of a story stage; a pure scene or a stage without an encounter is a named error. */
export function fightArena(id: StageId): ArenaId {
  const arena = stageArena(stageById(id));
  if (!arena) throw new Error(`Stage ${id} has no encounter arena`);
  return arena;
}

/** Character identity of a real story fight in an authored stage definition; a stub or a pure scene has none. */
export function fightOpponent(stage: Stage): CharacterId {
  const encounter = stage.encounter;
  if (encounter?.kind !== 'fight') throw new Error(`Stage ${stage.id} has no real fight`);
  return encounter.character;
}

/** Character identity of a real story fight; a stub or a pure scene has none. */
export function fightCharacter(id: StageId): CharacterId {
  return fightOpponent(stageById(id));
}
