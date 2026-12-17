import type { CharacterId } from '../fight/types.ts';
import type { LiveStoryOpponentId, TemporaryStandInId } from '../fight/fighters.ts';
import type { ArenaId } from '../fight/arenas.ts';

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

interface EncounterArena {
  /** Arena identity authored for this story encounter; the fight host binds it from here. */
  arena: ArenaId;
}

/**
 * The dynamic encounter data shape: any registered character id, validated
 * against the registry at staging time. Fixture stages and older authored data
 * ride this shape (#876); the shipped route list is checked against the
 * stricter `AuthoredStage` below.
 */
export interface FightEncounter extends EncounterArena {
  kind: 'fight';
  /** Nominative narrative display name kept by the cutscene and the fight context. */
  opponent: string;
  /** Character identity the fight host runs on seat p2. */
  character: CharacterId;
  /** Set while a temporary stand-in fighter represents the narrative opponent. */
  temporary?: true;
}

export type StageEncounter = FightEncounter;

/**
 * The static Story authoring contract (#876): a live encounter stages a
 * released, policy-bearing authored fighter — the derived `LiveStoryOpponentId`
 * union — while an intentional passive placeholder rides the explicit
 * `temporary` stand-in flag and the derived `TemporaryStandInId` union. An
 * unknown, staged or policy-less fighter, a placeholder without the flag, or a
 * live opponent carrying the flag fails the typecheck at this boundary; the
 * runtime session keeps accepting any registered id through the dynamic shape
 * above.
 */
export type AuthoredStoryEncounter<
  Live extends string = LiveStoryOpponentId,
  StandIn extends string = TemporaryStandInId,
> = EncounterArena & (
  | { kind: 'fight'; opponent: string; character: Live }
  | { kind: 'fight'; opponent: string; character: StandIn; temporary: true }
);

/** One authored production stage: the strict Story authoring boundary (#876). */
export interface AuthoredStage {
  id: StageId;
  /** Scene id in `scenes.ts` that supplies the cutscene for this stage. */
  scene: StageId;
  /** What follows the cutscene. `null` starts the next scene immediately. */
  encounter: AuthoredStoryEncounter | null;
  /** Next story stage; `null` ends the run. */
  next: StageId | null;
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

export const stages: readonly AuthoredStage[] = [
  { id: 'prologue', scene: 'prologue', encounter: null, next: 'worker' },
  { id: 'worker', scene: 'worker', encounter: { kind: 'fight', opponent: 'Рабочий', character: 'worker', arena: 'courtyard' }, next: 'precinct' },
  { id: 'precinct', scene: 'precinct', encounter: { kind: 'fight', opponent: 'Участковый', character: 'officer', arena: 'precinct-office' }, next: 'animator' },
  { id: 'animator', scene: 'animator', encounter: { kind: 'fight', opponent: 'Аниматор', character: 'animator', arena: 'shopfront' }, next: 'slider' },
  { id: 'slider', scene: 'slider', encounter: { kind: 'fight', opponent: 'Неформал', character: 'story-dummy', arena: 'underpass', temporary: true }, next: 'service' },
  { id: 'service', scene: 'service', encounter: { kind: 'fight', opponent: 'Анжелика', character: 'story-dummy', arena: 'dressing-room', temporary: true }, next: 'queue' },
  { id: 'queue', scene: 'queue', encounter: { kind: 'fight', opponent: 'Бабка', character: 'story-dummy', arena: 'mfc-queue', temporary: true }, next: 'bandit' },
  { id: 'bandit', scene: 'bandit', encounter: { kind: 'fight', opponent: 'Бандит', character: 'story-dummy', arena: 'mfc-manager-office', temporary: true }, next: 'epilogue' },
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

/** Arena identity authored on any stage encounter. */
export function encounterArena(encounter: StageEncounter): ArenaId {
  return encounter.arena;
}

/** Narrative opponent name authored on any stage encounter. */
export function encounterOpponent(encounter: StageEncounter): string {
  return encounter.opponent;
}

/** Narrative opponent name of a story stage; a pure scene has none. */
export function stageOpponent(stage: Stage): string | null {
  return stage.encounter ? encounterOpponent(stage.encounter) : null;
}

/** Whether a stage encounter is represented by a temporary stand-in opponent. */
export function temporaryEncounter(stage: Stage): boolean {
  return stage.encounter?.temporary === true;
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

/** Character identity of a real story fight in an authored stage definition; a pure scene has none. */
export function fightOpponent(stage: Stage): CharacterId {
  const encounter = stage.encounter;
  if (encounter?.kind !== 'fight') throw new Error(`Stage ${stage.id} has no real fight`);
  return encounter.character;
}

/** Character identity of a real story fight; a pure scene has none. */
export function fightCharacter(id: StageId): CharacterId {
  return fightOpponent(stageById(id));
}
