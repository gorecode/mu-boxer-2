import { combatData } from './combat-data.ts';
import { FIGHTERS, fighterControlFamily, type FighterRegistry } from './fighters.ts';
import type { Attack } from './moves.ts';
import type { CharacterId, FightView as Fight, MatchConfig } from './types.ts';

export type ArenaSlot = 'player' | 'worker';

/** How one simulation slot is drawn: sprites follow the character, flight follows the slot. */
export interface ArenaSlotDraw {
  slot: ArenaSlot;
  character: CharacterId;
  /** The occupant's draw family: the mirrored worker-family path of the seated fighter. */
  worker: boolean;
  /** AI worker-family pose-change flourish. A human worker never borrows the brain timer. */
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
export const SEAT_MARKER = { width: 84, height: 40, text: 30, gap: 6, pad: 8 } as const;

/**
 * Readable floor for the seat text (#310): on a narrow portrait viewport the
 * world scale shrinks the world-anchored plates below legibility, so the
 * renderer lifts them until the text renders at least this many CSS px.
 */
export const SEAT_MARKER_MIN_TEXT = 16;

export interface ViewTransform { scale: number; x: number; y: number }
export interface SeatAnchor { x: number; y: number }
export interface SeatMarkerBox { left: number; top: number; width: number; height: number }
export interface SeatMarkerViewport { left: number; right: number; bottom: number }

/**
 * Visible world rect for under-foot overlays, derived from the host view
 * transform: the renderer passes its own view and the logical arena, so the
 * markers share the letterbox/camera window the frame is drawn into.
 */
export function seatMarkerViewport(view: ViewTransform, arena: { width: number; height: number }): SeatMarkerViewport {
  return {
    left: view.x === 0 ? 0 : -view.x / view.scale,
    right: (arena.width - view.x) / view.scale,
    bottom: (arena.height - view.y) / view.scale,
  };
}

/**
 * Screen-size compensation for the plates (#310): CSS px per logical arena px
 * times the camera scale would render the text below `SEAT_MARKER_MIN_TEXT`
 * on small viewports; the returned factor scales a plate up in world space so
 * its on-screen size (text included) never drops under the floor. A laid-out
 * canvas gives `cssPerLogical > 0`; anything else (detached canvas, mocks)
 * keeps the plain logical size.
 */
export function seatMarkerCompensation(viewScale: number, cssPerLogical: number): number {
  const screen = viewScale * cssPerLogical;
  return screen > 0 ? Math.max(1, SEAT_MARKER_MIN_TEXT / (SEAT_MARKER.text * screen)) : 1;
}

export const SEAT_STRIP_HEIGHT = SEAT_MARKER.height + SEAT_MARKER.gap + SEAT_MARKER.pad;

const FOOT_ROOM = 24;
export function seatMarkerInset(cssWidth: number): number {
  const scale = seatMarkerCompensation(1, cssWidth / combatData.arena.width);
  return scale > 1 ? SEAT_STRIP_HEIGHT * scale + FOOT_ROOM : 0;
}

// Enlarged badges need their own floor space even when the camera follows a fall.
export function seatMarkerView(view: ViewTransform, cssWidth: number): ViewTransform {
  const { width, height, ground } = combatData.arena;
  const scale = seatMarkerCompensation(view.scale, cssWidth / width);
  if (scale === 1) return view;
  const lowerEdge = ground + FOOT_ROOM + SEAT_STRIP_HEIGHT * scale;
  return { ...view, y: Math.min(view.y, height - lowerEdge * view.scale) };
}

/**
 * Plate rectangles for both seats (#290): each plate sits under its own seat's
 * anchor — never «left = P1» — near anchors push apart so both stay readable
 * (the leftward seat keeps the left plate), and every plate is clamped into the
 * visible world so the screen edge never cuts it. `scale` carries the screen
 * compensation (#310): every metric grows together, so the compensated plate
 * keeps the same proportions and on-screen margins.
 */
export function arenaSeatMarkers(anchors: { p1: SeatAnchor; p2: SeatAnchor }, visible: SeatMarkerViewport, scale = 1): { p1: SeatMarkerBox; p2: SeatMarkerBox } {
  const width = SEAT_MARKER.width * scale, height = SEAT_MARKER.height * scale;
  const gap = SEAT_MARKER.gap * scale, pad = SEAT_MARKER.pad * scale;
  const half = width / 2;
  const first = anchors.p1.x <= anchors.p2.x;
  const left = first ? anchors.p1 : anchors.p2, right = first ? anchors.p2 : anchors.p1;
  const separation = width + pad * 2;
  const push = Math.max(0, separation - (right.x - left.x)) / 2;
  const min = visible.left + pad + half, max = visible.right - pad - half;
  const leftX = Math.max(min, Math.min(left.x - push, max - separation));
  const rightX = Math.min(max, Math.max(right.x + push, leftX + separation));
  const floor = visible.bottom - pad - height;
  const box = (x: number, anchor: SeatAnchor): SeatMarkerBox =>
    ({ left: x - half, top: scale > 1 ? floor : Math.min(anchor.y + gap, floor), width, height });
  const a = box(leftX, left), b = box(rightX, right);
  return first ? { p1: a, p2: b } : { p1: b, p2: a };
}

/**
 * Drawing order for the current view. Story (boxer p1, worker p2) keeps the
 * previous order, worker-family sprites and the single worker cue. A swapped,
 * mirrored or otherwise mixed lineup follows `match`, not the slot name: the
 * draw family, the telegraph cue, the AI pose-change flourish and the Boxer's
 * rising art all resolve from the seat's own occupant.
 */
export function arenaSlotPlan(s: {
  match: MatchConfig;
  brain: { stageTime: number };
  getup: Fight['getup'];
  p2: { getup: Fight['getup'] };
  transfer: { victim: ArenaSlot } | null;
  worker: { action: { kind: Attack } | null };
}, fighters: FighterRegistry = FIGHTERS): ArenaSlotPlan {
  const flight = s.transfer?.victim ?? null;
  // At close range the Boxer's recoiling knee hides Grandma's face and palm.
  // Keep the entire low hand stroke on one plane, even on a block or miss.
  // P1 is already in front. A throw always keeps its own layering.
  const move = s.worker.action?.kind;
  const palm = s.match.p2 === 'grandma' && s.match.p1 === 'boxer' && (move === 'grandmaLowRise' || move === 'grandmaLowPalm');
  const orderSlots: ArenaSlot[] = flight === 'worker' || (!flight && palm) ? ['player', 'worker'] : ['worker', 'player'];
  const cues: ArenaSlot[] = [];
  const order = orderSlots.map((slot): ArenaSlotDraw => {
    const seat = slot === 'player' ? 'p1' : 'p2';
    const character = s.match[seat], worker = fighterControlFamily(character, fighters) === 'worker';
    if (worker) cues.push(slot);
    const getup = slot === 'player' ? s.getup : s.p2.getup;
    const rise = !worker && getup.state?.phase === 'getup' ? getup.state.progress : undefined;
    const changing = worker && s.match.controllers[seat] === 'ai' && s.brain.stageTime > 0;
    return { slot, character, worker, changing, rise };
  });
  return { order, cues };
}
