import { characterById, copyFor, type CharacterCatalog, type SceneMeta } from './catalog.ts';
import type { CharacterId } from '../fight/types.ts';

/** One selectable reference card: catalog ids plus the guide copy shown on it. */
export interface ReferenceEntry {
  character: CharacterId;
  scene: SceneMeta;
  label: string;
  command: string;
  use: string;
  limit: string;
}

function entryFor(character: CharacterCatalog, scene: SceneMeta): ReferenceEntry {
  const copy = copyFor(character, scene);
  return {
    character: character.id,
    scene,
    label: copy?.label ?? scene.label,
    command: copy?.command ?? '',
    use: copy?.use ?? '',
    limit: copy?.limit ?? '',
  };
}

/** Every attack scene of a registered fighter becomes a card, so new entries need no extra wiring (#514). */
export function referenceEntries(character: CharacterCatalog): ReferenceEntry[] {
  return character.scenes.filter(scene => scene.kind === 'attack').map(scene => entryFor(character, scene));
}

/** A card target is valid only while the character and attack scene still exist in the catalog. */
export function referenceTarget(characterId: string, sceneId: string): ReferenceEntry | null {
  const character = characterById(characterId);
  if (character.id !== characterId) return null;
  const scene = character.scenes.find(candidate => candidate.id === sceneId);
  if (!scene || scene.kind !== 'attack') return null;
  return entryFor(character, scene);
}
