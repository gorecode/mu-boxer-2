import type { Outcome } from './model.ts';

export interface ResultActions {
  /** Win only: continue the story from the result screen. */
  continue: boolean;
  /** Loss or draw: start a fresh fight. */
  retry: boolean;
  /** Loss or draw: leave the fight to the menu. */
  quit: boolean;
  /** Standalone page: open the next story scene. */
  nextScene: boolean;
}

/**
 * Result screen actions. A win advances only through the explicit continue button;
 * loss and draw never expose story advance.
 */
export function resultActions(outcome: Outcome, page: boolean): ResultActions {
  if (page) return { continue: false, retry: true, quit: false, nextScene: outcome === 'win' };
  return {
    continue: outcome === 'win',
    retry: outcome !== 'win',
    quit: outcome !== 'win',
    nextScene: false,
  };
}
