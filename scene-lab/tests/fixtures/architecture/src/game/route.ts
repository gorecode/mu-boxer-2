import { synth } from '../audio/synth.ts';

export const route = synth;

/**
 * Fixture helpers carrying the exported names an internal Versus caller
 * imports (#715): the versus-context rule keys on the import binding, so the
 * fixture proves the arity boundary without depending on production modules.
 */
export function resolveVersusMatchup(source: unknown): unknown {
  return source;
}

export function createVersusMatch(matchup: unknown, devices?: unknown): unknown {
  return { matchup, devices };
}

export function reduceVersusMatch(state: unknown, event: unknown, matchup: unknown): unknown {
  return { state, event, matchup };
}
