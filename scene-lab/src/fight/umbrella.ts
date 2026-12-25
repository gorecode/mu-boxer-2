import { celAt, type MoveCatalog } from './moves.ts';
import type { Attack } from './moves.ts';
import type { Fight, FighterView, Seat, UmbrellaBoomerangRoute, UmbrellaState } from './types.ts';
import { UMBRELLA_BOOMERANG_POSE_GRIPS, UMBRELLA_BOOMERANG_TRACK, umbrellaBoomerangCatchPose } from './umbrella-boomerang.ts';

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

/** Hand grip sockets of the three `grandmaUmbrellaPoke` poses, in source pixels (#1140). */
export const UMBRELLA_POKE_POSE_GRIPS: readonly (readonly [number, number])[] = [
  [398, 335], // umb-ready
  [553, 214], // umb-press
  [748, 202], // umb-thrust
];

export interface UmbrellaPokeCelProp {
  readonly prop: UmbrellaPropId;
  readonly rotation: number;
  readonly bloom: number;
}

/** Prop track of the five `grandmaUmbrellaPoke` cels, mirrored from the handoff timeline (#1140). */
export const UMBRELLA_POKE_TRACK: readonly UmbrellaPokeCelProp[] = [
  { prop: 'closed', rotation: 17, bloom: 1 }, // ready
  { prop: 'closed', rotation: 7, bloom: 1 }, // step
  { prop: 'closed', rotation: 0, bloom: 1 }, // tip thrust
  { prop: 'closed', rotation: 4, bloom: 1 }, // retract
  { prop: 'closed', rotation: 30, bloom: 1 }, // put away
];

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
export const UMBRELLA_ACTION_IDS = ['grandmaUmbrellaPop', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'] as const satisfies readonly Attack[];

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
  /** Frame set owning the character pose the prop follows. */
  readonly clip: 'grandmaUmbrellaPop' | 'grandmaUmbrellaFlight' | 'grandmaUmbrellaPoke' | 'grandmaUmbrellaBoomerang';
  /** The character pose index inside the clip currently drawn. */
  readonly pose: number;
  readonly rotation: number;
  readonly bloom: number;
  readonly grip: readonly [number, number];
}

/** Hand grip sockets of the four `grandmaUmbrellaFlight` poses, in source pixels (#1143). */
export const UMBRELLA_FLIGHT_POSE_GRIPS: readonly (readonly [number, number])[] = [
  [375, 69], // flight-land
  [303, 35], // flight-up
  [398, 335], // umb-ready
  [425, 1357], // idle-a (no prop drawn)
];

export interface UmbrellaFlightCelProp {
  readonly prop: UmbrellaPropId;
  readonly rotation: number;
  readonly bloom: number;
}

/** Prop track of the eight `grandmaUmbrellaFlight` cels, mirrored from the handoff timeline (#1143). */
export const UMBRELLA_FLIGHT_TRACK: readonly (UmbrellaFlightCelProp | null)[] = [
  { prop: 'open', rotation: 0, bloom: 1 }, // open above her head
  { prop: 'open', rotation: 0, bloom: 1 }, // lift-off
  { prop: 'open', rotation: -7, bloom: 1 }, // climb
  { prop: 'open', rotation: -10, bloom: 1 }, // bounded steering
  { prop: 'open', rotation: 6, bloom: 1 }, // descent
  { prop: 'open', rotation: 7, bloom: 1 }, // landing
  { prop: 'closed', rotation: 48, bloom: 1 }, // fold
  null, // stance return
];

/**
 * The prop a live umbrella action draws at this instant, or null outside
 * those actions. Pure state read: pause, hitstop, a restored moment and an
 * interrupted action show exactly the prop the model keeps (none after an
 * interruption clears the action).
 */
export function umbrellaPropForFighter(f: FighterView, catalog: MoveCatalog, boomerang: UmbrellaBoomerangRoute | null = null): UmbrellaPropView | null {
  const action = f.action;
  if (!action || f.hp <= 0) {
    if (f.hp <= 0) return null;
    const catchPose = umbrellaBoomerangCatchPose(f, boomerang);
    if (catchPose === null) return null;
    return {
      prop: 'closed',
      clip: 'grandmaUmbrellaBoomerang',
      pose: catchPose,
      rotation: 12,
      bloom: 1,
      grip: UMBRELLA_BOOMERANG_POSE_GRIPS[catchPose] ?? UMBRELLA_BOOMERANG_POSE_GRIPS[0]!,
    };
  }
  if (action.kind === 'grandmaUmbrellaPop') {
    const { cel, index } = celAt(action.kind, action.time, catalog);
    const track = UMBRELLA_POP_TRACK[Math.min(index, UMBRELLA_POP_TRACK.length - 1)] ?? UMBRELLA_POP_TRACK[0]!;
    return {
      prop: track.prop,
      clip: 'grandmaUmbrellaPop',
      pose: cel.pose,
      rotation: track.rotation,
      bloom: track.bloom,
      grip: UMBRELLA_POP_POSE_GRIPS[cel.pose] ?? UMBRELLA_POP_POSE_GRIPS[0]!,
    };
  }
  if (action.kind === 'grandmaUmbrellaBoomerang') {
    const { cel, index } = celAt(action.kind, action.time, catalog);
    const track = UMBRELLA_BOOMERANG_TRACK[Math.min(index, UMBRELLA_BOOMERANG_TRACK.length - 1)] ?? null;
    if (!track) return null;
    return {
      prop: track.prop,
      clip: 'grandmaUmbrellaBoomerang',
      pose: cel.pose,
      rotation: track.rotation,
      bloom: track.bloom,
      grip: UMBRELLA_BOOMERANG_POSE_GRIPS[cel.pose] ?? UMBRELLA_BOOMERANG_POSE_GRIPS[0]!,
    };
  }
  if (action.kind === 'grandmaUmbrellaPoke') {
    const { cel, index } = celAt(action.kind, action.time, catalog);
    const track = UMBRELLA_POKE_TRACK[Math.min(index, UMBRELLA_POKE_TRACK.length - 1)] ?? UMBRELLA_POKE_TRACK[0]!;
    return {
      prop: track.prop,
      clip: 'grandmaUmbrellaPoke',
      pose: cel.pose,
      rotation: track.rotation,
      bloom: track.bloom,
      grip: UMBRELLA_POKE_POSE_GRIPS[cel.pose] ?? UMBRELLA_POKE_POSE_GRIPS[0]!,
    };
  }
  if (action.kind !== 'grandmaUmbrellaFlight') return null;
  const { cel, index } = celAt(action.kind, action.time, catalog);
  const track = UMBRELLA_FLIGHT_TRACK[Math.min(index, UMBRELLA_FLIGHT_TRACK.length - 1)] ?? null;
  if (!track) return null;
  return {
    prop: track.prop,
    clip: 'grandmaUmbrellaFlight',
    pose: cel.pose,
    rotation: track.rotation,
    bloom: track.bloom,
    grip: UMBRELLA_FLIGHT_POSE_GRIPS[cel.pose] ?? UMBRELLA_FLIGHT_POSE_GRIPS[0]!,
  };
}
