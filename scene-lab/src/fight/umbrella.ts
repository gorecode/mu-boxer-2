import { celAt, type MoveCatalog } from './moves.ts';
import type { Attack } from './moves.ts';
import type { Fight, FighterView, Seat, UmbrellaState } from './types.ts';

/**
 * Grandma's single umbrella and its shared prop/availability contract (#1139).
 *
 * Every umbrella action of one seat draws from the same two approved prop
 * sprites — the closed umbrella and the open canopy — and every such action
 * requires the seat's shared umbrella slot to be held, not away in flight.
 * The slot belongs to the seat, not to one clip: boomerang flight and the
 * other follow-up umbrella actions flip the same slot to away and back, and
 * the folded/open forms share the one grip socket on the held character
 * drawing. The active `grandmaUmbrellaPop` clip reads the handoff timeline:
 * closed ahead, bloom (the open canopy compressed along its local canopy
 * width), full open pulse, then fold-away closed back to the ready pose.
 */
export type UmbrellaPropId = 'closed' | 'open';

export interface UmbrellaPropRegistration {
  /** Sprite category carrying the standalone prop image. */
  readonly set: 'umbrellaClosed' | 'umbrellaOpen';
  /** Prop grip socket in source pixels; the manifest anchors on this point too. */
  readonly grip: readonly [number, number];
  /** Remaining handoff sockets used by the other umbrella actions. */
  readonly sockets: Readonly<Record<string, readonly [number, number]>>;
}

/** Shared open/closed umbrella prop registration from the specials-v2 handoff (#1139). */
export const UMBRELLA_PROPS: Readonly<Record<UmbrellaPropId, UmbrellaPropRegistration>> = {
  closed: {
    set: 'umbrellaClosed',
    grip: [75, 36],
    sockets: { grip: [75, 36], center: [379, 53], tip: [739, 58] },
  },
  open: {
    set: 'umbrellaOpen',
    grip: [366, 604],
    sockets: { grip: [366, 604], canopy: [366, 117] },
  },
};

/** One pose's hand grip socket in source pixels; the character anchor/scale comes from its frame. */
export const UMBRELLA_POP_POSE_GRIPS: readonly (readonly [number, number])[] = [
  [398, 335], // umb-ready
  [553, 214], // umb-press
];

export interface UmbrellaPopCelProp {
  readonly prop: UmbrellaPropId;
  /** Prop rotation in the handoff convention: positive turns the shaft upward in screen space. */
  readonly rotation: number;
  /** Local canopy-width compression of the 40 ms bloom; 1 on every other cel. */
  readonly bloom: number;
}

/** Prop track of the six `grandmaUmbrellaPop` cels, mirrored from the handoff timeline. */
export const UMBRELLA_POP_TRACK: readonly UmbrellaPopCelProp[] = [
  { prop: 'closed', rotation: 36, bloom: 1 },
  { prop: 'closed', rotation: 1, bloom: 1 },
  { prop: 'open', rotation: -90, bloom: 0.55 },
  { prop: 'open', rotation: -90, bloom: 1 },
  { prop: 'open', rotation: -90, bloom: 1 },
  { prop: 'closed', rotation: 37, bloom: 1 },
];

/** The umbrella actions that share the one owned slot and prop registration. */
export const UMBRELLA_ACTION_IDS = ['grandmaUmbrellaPop'] as const satisfies readonly Attack[];

export function isUmbrellaAction(ability: string): boolean {
  return (UMBRELLA_ACTION_IDS as readonly string[]).includes(ability);
}

/** Fresh umbrella slots: both seats hold their own umbrella. */
export function initialUmbrellaState(): UmbrellaState {
  return { slots: { player: { availability: 'held' }, worker: { availability: 'held' } } };
}

/** Restores both shared slots to held; the round end and the practice boundary read this. */
export function resetUmbrellaState(s: Fight): void {
  s.umbrella.slots.player.availability = 'held';
  s.umbrella.slots.worker.availability = 'held';
}

const slotOf = (seat: Seat): 'player' | 'worker' => seat === 'p1' ? 'player' : 'worker';

/** Whether the seat's one umbrella is currently held and available to its umbrella actions. */
export function umbrellaReady(s: Fight, seat: Seat): boolean {
  return s.umbrella.slots[slotOf(seat)].availability === 'held';
}

/** Sets the shared slot; follow-up umbrella actions move it to away while the umbrella is out. */
export function setUmbrellaAvailability(s: Fight, seat: Seat, availability: 'held' | 'away'): void {
  s.umbrella.slots[slotOf(seat)].availability = availability;
}

export interface UmbrellaPropView {
  readonly prop: UmbrellaPropId;
  /** The character pose index inside `grandmaUmbrellaPop` currently drawn. */
  readonly pose: number;
  readonly rotation: number;
  readonly bloom: number;
  readonly grip: readonly [number, number];
}

/**
 * The prop a live `grandmaUmbrellaPop` draws at this instant, or null outside
 * that action. Pure state read: pause, hitstop, a restored moment and an
 * interrupted action show exactly the prop the model keeps (none after an
 * interruption clears the action).
 */
export function umbrellaPropForFighter(f: FighterView, catalog: MoveCatalog): UmbrellaPropView | null {
  const action = f.action;
  if (!action || action.kind !== 'grandmaUmbrellaPop' || f.hp <= 0) return null;
  const { cel, index } = celAt(action.kind, action.time, catalog);
  const track = UMBRELLA_POP_TRACK[Math.min(index, UMBRELLA_POP_TRACK.length - 1)] ?? UMBRELLA_POP_TRACK[0]!;
  return {
    prop: track.prop,
    pose: cel.pose,
    rotation: track.rotation,
    bloom: track.bloom,
    grip: UMBRELLA_POP_POSE_GRIPS[cel.pose] ?? UMBRELLA_POP_POSE_GRIPS[0]!,
  };
}
