import type { AbilityGate } from './abilities.ts';
import { FIGHTERS, type FighterRegistry, type VoluntaryAbility } from './fighters.ts';
import type { MoveCatalog } from './moves.ts';
import type { Fight } from './types.ts';

/**
 * The training dummy recipes (#513): the seat behaviors the practice and
 * training hosts stage, with the abilities each one needs declared here and
 * verified at execution. The recipes are training semantics, not combat AI:
 * the session applies this module for every AI dummy seat outside CPU mode,
 * so a bespoke brain never decides in the quiet, guard or after-hit modes and
 * an unsupported choice resolves to the shared idle fallback instead of a
 * foreign action.
 */
export type DummyRecipe = Fight['training']['dummy'];

/** The defensive recipes and the dummy-seat declaration each one stands behind. */
const RECIPE_REQUIREMENTS: Readonly<Record<'guard' | 'after-hit', readonly VoluntaryAbility[]>> = {
  guard: ['block'],
  'after-hit': ['block'],
};

/** The abilities the dummy seat must declare for a recipe; `idle` and `cpu` declare none. */
export function dummyRecipeRequirements(recipe: DummyRecipe): readonly VoluntaryAbility[] {
  return recipe === 'guard' || recipe === 'after-hit' ? RECIPE_REQUIREMENTS[recipe] : [];
}

/** The recipe's requirements the character does not declare, in requirement order. */
export function missingDummyRecipeAbilities(recipe: DummyRecipe, character: string, source: FighterRegistry = FIGHTERS): readonly VoluntaryAbility[] {
  const grants = source.descriptor(character).grants;
  return dummyRecipeRequirements(recipe).filter(ability => !grants.includes(ability));
}

/** Whether the character can hold the recipe; an unsupported one stays refused by the hosts. */
export function dummyRecipeSupported(recipe: DummyRecipe, character: string, source: FighterRegistry = FIGHTERS): boolean {
  return missingDummyRecipeAbilities(recipe, character, source).length === 0;
}

/**
 * The dummy seat's stance for one step: the recipe's defensive hold is checked
 * against the seat's own declaration at the moment it applies, a low incoming
 * attack crouches the guard only under a declared crouch, and every unsupported
 * choice keeps the seat plain idle. The hold keeps the seat's acting contract:
 * it resets outside a live guard reaction, waits out stun, hurt reactions and
 * air time, and resumes only when the seat holds agency again. This is the
 * single home of the old inline dummy branches: the neutral policy and every
 * bespoke brain read their seat through the same verified rule.
 */
export function applyTrainingDummyRecipe(s: Fight, gate: AbilityGate, catalog: MoveCatalog): void {
  const w = s.worker, dummy = s.match.p2;
  if (w.reaction !== 'guard' || w.stun <= 0) { w.blocking = false; w.crouch = false; }
  if (w.action || w.stun > 0 || w.reaction || w.y > 0) return;
  const hold = (s.training.dummy === 'guard' || s.training.dummy === 'after-hit' && s.training.firstHit)
    && gate.declares(dummy, 'block');
  w.blocking = hold;
  w.crouch = hold && !!s.player.action && catalog[s.player.action.kind].level === 'low' && gate.declares(dummy, 'crouch');
}
