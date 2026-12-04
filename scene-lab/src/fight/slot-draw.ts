import type { FightView as Fight, MatchConfig } from './types.ts';

export type ArenaSlot = 'player' | 'worker';

/** How one simulation slot is drawn: sprites follow the character, flight follows the slot. */
export interface ArenaSlotDraw {
  slot: ArenaSlot;
  worker: boolean;
  /** AI worker pose-change flourish. A human worker never borrows the brain timer. */
  changing: boolean;
  rise?: number;
}

export interface ArenaSlotPlan {
  /** Back-to-front. The thrown fighter is last so the flight stays readable. */
  order: ArenaSlotDraw[];
  /** Worker-character slots that may show the shovel telegraph. */
  cues: ArenaSlot[];
}

/**
 * Drawing order for the current view. Story (boxer p1, worker p2) keeps the
 * previous order, worker sprites and the single worker cue. A swapped or
 * mirrored versus lineup follows `match`, not the slot name.
 */
export function arenaSlotPlan(s: {
  match: MatchConfig;
  brain: { stageTime: number };
  getup: Fight['getup'];
  p2: { getup: Fight['getup'] };
  transfer: { victim: ArenaSlot } | null;
}): ArenaSlotPlan {
  const flight = s.transfer?.victim ?? null;
  const orderSlots: ArenaSlot[] = flight === 'worker' ? ['player', 'worker'] : ['worker', 'player'];
  const cues: ArenaSlot[] = [];
  const order = orderSlots.map((slot): ArenaSlotDraw => {
    const seat = slot === 'player' ? 'p1' : 'p2';
    const worker = s.match[seat] === 'worker';
    if (worker) cues.push(slot);
    const getup = slot === 'player' ? s.getup : s.p2.getup;
    const rise = !worker && getup.state?.phase === 'getup' ? getup.state.progress : undefined;
    const changing = worker && s.match.controllers[seat] === 'ai' && s.brain.stageTime > 0;
    return { slot, worker, changing, rise };
  });
  return { order, cues };
}
