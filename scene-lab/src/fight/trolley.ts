import { celAt, type MoveCatalog } from './moves.ts';
import { scaleGrandmaDistance } from './grandma-scale.ts';
import type { Attack } from './moves.ts';
import type { Fight, FighterView, Seat, TrolleyState } from './types.ts';

/**
 * Grandma's single tartan trolley and its shared prop/availability contract
 * (#1137). Every trolley action of one seat draws from the same approved cart
 * prop sprite and requires the seat's trolley slot to be ready, not busy with
 * another committed trolley route. The slot belongs to the seat, not to one
 * clip: the mounted ride owns it through the approach, braking and step-off,
 * and the later Trolley Wrap shares the same slot while the independent trolley
 * is away. The active `grandmaTrolleyRide` clip mirrors the handoff timeline:
 * one foot on the chassis, both feet on the deck, the accelerated ride, the
 * low front contact, the braking hold, the distinct step off and the parked
 * cart beside the returned stance.
 */
export type TrolleyPropId = 'cart';
export type TrolleyGear = 'mount' | 'ride' | 'free';

export interface TrolleyPropRegistration {
  /** Sprite category carrying the standalone prop image. */
  readonly set: 'trolley';
  /** Prop floor socket in source pixels; the manifest anchors on this point too. */
  readonly floor: readonly [number, number];
  /** Remaining handoff sockets used by the mounted staging and later trolley actions. */
  readonly sockets: Readonly<Record<string, readonly [number, number]>>;
}

/** Shared trolley prop registration from the specials-v2 handoff (#1137). */
export const TROLLEY_PROPS: Readonly<Record<TrolleyPropId, TrolleyPropRegistration>> = {
  cart: {
    set: 'trolley',
    floor: [457, 999],
    sockets: { floor: [457, 999], deck: [457, 783], grip: [698, 33], front: [1431, 724] },
  },
};

/** Authored preview-camera offsets (uncalibrated world pixels) ahead of the rider root per gear. */
export const TROLLEY_GEAR_OFFSET: Readonly<Record<TrolleyGear, number>> = {
  mount: 30.1,
  ride: 12.9,
  free: 57.7,
};

export interface TrolleyRideCelProp {
  readonly gear: TrolleyGear;
}

/** Prop track of the nine `grandmaTrolleyRide` cels, mirrored from the handoff timeline. */
export const TROLLEY_RIDE_TRACK: readonly TrolleyRideCelProp[] = [
  { gear: 'mount' },
  { gear: 'ride' },
  { gear: 'ride' },
  { gear: 'ride' },
  { gear: 'ride' },
  { gear: 'ride' },
  { gear: 'ride' },
  { gear: 'mount' },
  { gear: 'free' },
];

/** The trolley actions that share the one owned slot and prop registration. */
export const TROLLEY_ACTION_IDS = ['grandmaTrolleyRide'] as const satisfies readonly Attack[];

export function isTrolleyAction(ability: string): boolean {
  return (TROLLEY_ACTION_IDS as readonly string[]).includes(ability);
}

/** Fresh trolley slots: both seats hold their own ready trolley. */
export function initialTrolleyState(): TrolleyState {
  return { slots: { player: { availability: 'ready' }, worker: { availability: 'ready' } } };
}

/** Restores both shared trolley slots to ready; the round end and the practice boundary read this. */
export function resetTrolleyState(s: Fight): void {
  s.trolley.slots.player.availability = 'ready';
  s.trolley.slots.worker.availability = 'ready';
}

const slotOf = (seat: Seat): 'player' | 'worker' => seat === 'p1' ? 'player' : 'worker';

/** Whether the seat's one trolley is currently free for a trolley action. */
export function trolleyReady(s: Fight, seat: Seat): boolean {
  return s.trolley.slots[slotOf(seat)].availability === 'ready';
}

/** Sets the shared slot; a committed trolley route keeps it busy for later trolley actions. */
export function setTrolleyAvailability(s: Fight, seat: Seat, availability: 'ready' | 'busy'): void {
  s.trolley.slots[slotOf(seat)].availability = availability;
}

/**
 * Keeps each slot busy while its seat rides and releases it once that ride ends
 * or is interrupted. A manually busy slot with no live ride (a future
 * independent trolley route) stays busy until its owner releases it.
 */
export function syncTrolleyState(s: Fight, ridingBefore: { player: boolean; worker: boolean }): void {
  for (const seat of ['p1', 'p2'] as const) {
    const slot = seatSlotOf(seat), active = s[slot].action;
    if (active && isTrolleyAction(active.kind)) setTrolleyAvailability(s, seat, 'busy');
    else if (ridingBefore[slot]) setTrolleyAvailability(s, seat, 'ready');
  }
}

function seatSlotOf(seat: Seat): 'player' | 'worker' {
  return seat === 'p1' ? 'player' : 'worker';
}

export interface TrolleyPropView {
  readonly prop: TrolleyPropId;
  /** Current action pose index inside `grandmaTrolleyRide`. */
  readonly pose: number;
  readonly gear: TrolleyGear;
  /** Calibrated world-pixel offset ahead of the rider root where the prop floor socket sits. */
  readonly offsetX: number;
}

/**
 * The prop a live `grandmaTrolleyRide` draws at this instant, or null outside
 * that action. Pure state read: pause, hitstop, a restored moment and an
 * interrupted action show exactly the prop the model keeps (none after an
 * interruption clears the action).
 */
export function trolleyPropForFighter(f: FighterView, catalog: MoveCatalog): TrolleyPropView | null {
  const action = f.action;
  if (!action || action.kind !== 'grandmaTrolleyRide' || f.hp <= 0) return null;
  const { cel, index } = celAt(action.kind, action.time, catalog);
  const track = TROLLEY_RIDE_TRACK[Math.min(index, TROLLEY_RIDE_TRACK.length - 1)] ?? TROLLEY_RIDE_TRACK[0]!;
  return {
    prop: 'cart',
    pose: cel.pose,
    gear: track.gear,
    offsetX: scaleGrandmaDistance(TROLLEY_GEAR_OFFSET[track.gear]),
  };
}
