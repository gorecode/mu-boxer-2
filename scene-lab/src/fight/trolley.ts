import { combatData } from './combat-data.ts';
import { celAt, type MoveCatalog } from './moves.ts';
import { scaleGrandmaDistance } from './fighter-scale.ts';
import type { Attack } from './moves.ts';
import type { Fight, FighterView, Seat, TrolleyState, TrolleyWrapRoute } from './types.ts';

/**
 * Grandma's single tartan trolley and its shared prop/availability contract
 * (#1137, #1138). Every trolley action of one seat draws from the same approved
 * cart prop sprite and requires the seat's trolley slot to be ready, not busy
 * with another committed trolley route. The slot belongs to the seat, not to
 * one clip: the mounted ride owns it through the approach, braking and step-off,
 * and Trolley Wrap owns the same slot while the independent cart travels out,
 * waits off-screen and returns to a catch near its owner. The active
 * `grandmaTrolleyRide` clip mirrors the handoff timeline; Trolley Wrap's short
 * push clip uses the pinned cart-mount/cart-release drawings and the catch
 * gesture uses the pinned catch-ready drawing.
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
export const TROLLEY_ACTION_IDS = ['grandmaTrolleyRide', 'grandmaTrolleyWrap'] as const satisfies readonly Attack[];

export function isTrolleyAction(ability: string): boolean {
  return (TROLLEY_ACTION_IDS as readonly string[]).includes(ability);
}

/** Fresh trolley slots: both seats hold their own ready trolley and no independent route. */
export function initialTrolleyState(): TrolleyState {
  return {
    slots: { player: { availability: 'ready' }, worker: { availability: 'ready' } },
    wraps: { player: null, worker: null },
  };
}

/** Restores both shared trolley slots and clears any independent wrap route; the round end and practice boundary read this. */
export function resetTrolleyState(s: Fight): void {
  s.trolley.slots.player.availability = 'ready';
  s.trolley.slots.worker.availability = 'ready';
  s.trolley.wraps.player = null;
  s.trolley.wraps.worker = null;
}

const slotOf = (seat: Seat): 'player' | 'worker' => seat === 'p1' ? 'player' : 'worker';

/** Whether the seat's one trolley is currently free for a trolley action. */
export function trolleyReady(s: Fight, seat: Seat): boolean {
  const slot = slotOf(seat);
  return s.trolley.slots[slot].availability === 'ready' && s.trolley.wraps[slot] === null;
}

/** Sets the shared slot; a committed trolley route keeps it busy for later trolley actions. */
export function setTrolleyAvailability(s: Fight, seat: Seat, availability: 'ready' | 'busy'): void {
  s.trolley.slots[slotOf(seat)].availability = availability;
}

/**
 * Keeps each slot busy while its seat runs a trolley action or owns an
 * independent Trolley Wrap route, and releases it once both end. A manually
 * busy slot with no live action or route stays busy until its owner releases it.
 */
export function syncTrolleyState(s: Fight, activeBefore: { player: boolean; worker: boolean }): void {
  for (const seat of ['p1', 'p2'] as const) {
    const slot = seatSlotOf(seat), active = s[slot].action, route = s.trolley.wraps[slot];
    const owns = active !== null && isTrolleyAction(active.kind);
    if (owns || route !== null) setTrolleyAvailability(s, seat, 'busy');
    else if (activeBefore[slot]) setTrolleyAvailability(s, seat, 'ready');
  }
}

function seatSlotOf(seat: Seat): 'player' | 'worker' {
  return seat === 'p1' ? 'player' : 'worker';
}

export interface TrolleyPropView {
  readonly prop: TrolleyPropId;
  /** Current action pose index inside the clip. */
  readonly pose: number;
  readonly gear: TrolleyGear;
  /** Calibrated world-pixel offset ahead of the rider root where the prop floor socket sits. */
  readonly offsetX: number;
}

/**
 * The prop a live trolley action draws at this instant, or null outside one.
 * Trolley Ride follows the live cel through mount/ride/parked offsets; the
 * short Trolley Wrap push draws the same cart ahead at its launch offset until
 * the independent route takes ownership of its world position. Pure state read:
 * pause, hitstop, a restored moment and an interrupted action show exactly the
 * prop the model keeps (none after an interruption clears the action).
 */
export function trolleyPropForFighter(f: FighterView, catalog: MoveCatalog): TrolleyPropView | null {
  const action = f.action;
  if (!action || f.hp <= 0) return null;
  if (action.kind === 'grandmaTrolleyWrap') {
    const { cel } = celAt(action.kind, action.time, catalog);
    return {
      prop: 'cart',
      pose: cel.pose,
      gear: 'free',
      offsetX: combatData.projectile.trolleyWrap.launchAhead,
    };
  }
  if (action.kind !== 'grandmaTrolleyRide') return null;
  const { cel, index } = celAt(action.kind, action.time, catalog);
  const track = TROLLEY_RIDE_TRACK[Math.min(index, TROLLEY_RIDE_TRACK.length - 1)] ?? TROLLEY_RIDE_TRACK[0]!;
  return {
    prop: 'cart',
    pose: cel.pose,
    gear: track.gear,
    offsetX: scaleGrandmaDistance(TROLLEY_GEAR_OFFSET[track.gear]),
  };
}

/**
 * The pinned catch gesture cell of a returning Trolley Wrap route, or null
 * while the owner is moving, acting, downed, dead or facing away from the
 * committed bearing. The catch is presentation-only: input and knockdown
 * behavior stay untouched, and the route still completes when the gesture is
 * suppressed.
 */
export function trolleyWrapCatchPose(f: FighterView, route: TrolleyWrapRoute | null): number | null {
  if (!route || route.phase !== 'catch') return null;
  if (f.hp <= 0 || f.action || f.reaction || f.stun > 0 || f.y > 0 || f.crouch || f.blocking || f.dodge > 0 || f.dash || f.walk !== null) return null;
  if (f.facing !== route.facing) return null;
  const tuning = combatData.projectile.trolleyWrap;
  return route.time < tuning.catchPrep - 1e-9 ? 2 : 1;
}

/** The grounded prop view of an independent Trolley Wrap route: shared cart sprite at its world socket. */
export interface TrolleyWrapPropView {
  readonly prop: TrolleyPropId;
  readonly x: number;
  readonly facing: 1 | -1;
  readonly phase: TrolleyWrapRoute['phase'];
}

export function trolleyWrapPropForRoute(route: TrolleyWrapRoute): TrolleyWrapPropView {
  return { prop: 'cart', x: route.x, facing: route.facing, phase: route.phase };
}
