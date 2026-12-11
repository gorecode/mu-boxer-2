import { characterById, type OutcomeId } from './catalog.ts';
import { FIGHTERS, type FighterRegistry } from '../fight/fighters.ts';
import type { CharacterId } from '../fight/types.ts';

export interface ViewState {
  char: CharacterId;
  sceneId: string;
  outcome: OutcomeId;
  side: 1 | -1;
  speed: number;
  zoom: number;
  t: number;
}

export const speeds = [.25, .5, 1, 2] as const;
export const zooms = [1, 1.5, 2, 3] as const;

/** Registry lookup instead of a binary check: an unknown name resolves to the first registered fighter (#514). */
const asCharacter = (value: string | null, fighters: FighterRegistry): CharacterId =>
  value !== null && fighters.has(value) ? value : fighters.ids[0]!;
const outcomeIds: readonly OutcomeId[] = ['hit', 'block', 'whiff'];
const isOutcome = (value: unknown): value is OutcomeId =>
  outcomeIds.includes(value as OutcomeId);
const asOutcome = (value: string | null): OutcomeId => isOutcome(value) ? value : 'hit';
const asSide = (value: string | null): 1 | -1 => value === '-1' ? -1 : 1;
const asChoice = <T extends number>(value: string | null, choices: readonly T[], fallback: T): T =>
  choices.includes(Number(value) as T) ? Number(value) as T : fallback;
const asTime = (value: string | null): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

/** Разбор адреса; невалидные значения дают безопасный просмотр с первой сцены первого бойца. */
export function parseView(params: URLSearchParams, fighters: FighterRegistry = FIGHTERS): ViewState {
  const char = asCharacter(params.get('char'), fighters);
  const character = characterById(char, fighters);
  const requested = params.get('id') ?? '';
  const sceneId = character.scenes.some(scene => scene.id === requested) ? requested : character.scenes[0]!.id;
  return {
    char, sceneId,
    outcome: asOutcome(params.get('out')),
    side: asSide(params.get('side')),
    speed: asChoice(params.get('speed'), speeds, 1),
    zoom: asChoice(params.get('zoom'), zooms, 1.5),
    t: asTime(params.get('t')),
  };
}

/** Serializes only a valid outcome; a missing one stays absent instead of becoming `out=undefined`. */
export function serializeView(state: ViewState): string {
  const params = new URLSearchParams({
    char: state.char, id: state.sceneId,
    side: String(state.side), speed: String(state.speed), zoom: String(state.zoom),
  });
  if (isOutcome(state.outcome)) params.set('out', state.outcome);
  if (state.t > 0) params.set('t', (Math.round(state.t * 1000) / 1000).toString());
  return `?${params.toString()}`;
}
