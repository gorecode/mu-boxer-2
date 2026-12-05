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
 * Compact P1/P2 plate of the PvP seat markers (#290) in logical arena pixels;
 * the plan below and the renderer draw from the same constants.
 */
export const SEAT_MARKER = { width: 84, height: 40, gap: 6, pad: 8 } as const;

export interface SeatAnchor { x: number; y: number }
export interface SeatMarkerBox { left: number; top: number; width: number; height: number }
export interface SeatMarkerViewport { left: number; right: number; bottom: number }

/**
 * Visible world rect for under-foot overlays, derived from the host view
 * transform: the renderer passes its own view and the logical arena, so the
 * markers share the letterbox/camera window the frame is drawn into.
 */
export function seatMarkerViewport(view: { scale: number; x: number; y: number }, arena: { width: number; height: number }): SeatMarkerViewport {
  return {
    left: view.x === 0 ? 0 : -view.x / view.scale,
    right: (arena.width - view.x) / view.scale,
    bottom: (arena.height - view.y) / view.scale,
  };
}

/**
 * Plate rectangles for both seats (#290): each plate sits under its own seat's
 * anchor — never «left = P1» — near anchors push apart so both stay readable
 * (the leftward seat keeps the left plate), and every plate is clamped into the
 * visible world so the screen edge never cuts it.
 */
export function arenaSeatMarkers(anchors: { p1: SeatAnchor; p2: SeatAnchor }, visible: SeatMarkerViewport): { p1: SeatMarkerBox; p2: SeatMarkerBox } {
  const { width, height, gap, pad } = SEAT_MARKER;
  const half = width / 2;
  let p1x = anchors.p1.x, p2x = anchors.p2.x;
  const overlap = width + pad * 2 - Math.abs(p2x - p1x);
  if (overlap > 0) {
    const shift = overlap / 2;
    if (anchors.p1.x <= anchors.p2.x) { p1x -= shift; p2x += shift; }
    else { p1x += shift; p2x -= shift; }
  }
  const clampX = (x: number): number => Math.min(Math.max(x, visible.left + pad + half), visible.right - pad - half);
  const clampTop = (anchor: SeatAnchor): number => Math.min(anchor.y + gap, visible.bottom - pad - height);
  const box = (x: number, anchor: SeatAnchor): SeatMarkerBox =>
    ({ left: clampX(x) - half, top: clampTop(anchor), width, height });
  return { p1: box(p1x, anchors.p1), p2: box(p2x, anchors.p2) };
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
