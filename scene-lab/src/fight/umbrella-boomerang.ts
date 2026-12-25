import { combatData } from './combat-data.ts';
import type { Fight, FighterView, Seat, UmbrellaBoomerangRoute, UmbrellaBoomerangState } from './types.ts';

/**
 * Grandma's Umbrella Boomerang («Зонт-бумеранг», #1141).
 *
 * The pinned specials-v2 drawings register the throw windup, the release
 * drawing, the catch-ready drawing and the caught drawing as one clip set.
 * The folded umbrella is the shared closed prop from #1139: while the throw
 * cels hold it, the same prop follows the hand; at the release boundary it
 * becomes the independent returning route and leaves the shared umbrella slot
 * away until the catch; the catch pair draws the same prop back in the hand.
 * The shallow outbound arc rises into a visibly higher return lane before it
 * reaches the target and descends to the owner's current hand point.
 */
export const UMBRELLA_BOOMERANG_POSE_GRIPS: readonly (readonly [number, number])[] = [
  [145, 157], // 0 umb-throw-load
  [581, 188], // 1 umb-throw-send
  [499, 223], // 2 umb-throw-catch
  [553, 214], // 3 umb-press
];

export interface UmbrellaBoomerangCelProp {
  readonly prop: 'closed';
  readonly rotation: number;
  readonly bloom: number;
}

/** Prop track of the three `grandmaUmbrellaBoomerang` action cels: held through the release, then in flight. */
export const UMBRELLA_BOOMERANG_TRACK: readonly (UmbrellaBoomerangCelProp | null)[] = [
  { prop: 'closed', rotation: 158, bloom: 1 }, // throw windup
  { prop: 'closed', rotation: 16, bloom: 1 }, // release drawing
  null, // release follow-through: the independent route owns the prop
];

/** Normalized spatial return fractions matching the pinned staging points from turn to hand. */
export const UMBRELLA_BOOMERANG_RETURN_FRACTIONS: readonly number[] = [0, 0.1326, 0.4834, 0.8253, 1];
/** Seconds before the catch where the extended-arm drawing begins. */
export const UMBRELLA_BOOMERANG_CATCH_REACH_SECONDS = 0.08;

export function initialUmbrellaBoomerangState(): UmbrellaBoomerangState {
  return { routes: { player: null, worker: null } };
}

export function resetUmbrellaBoomerangState(s: Fight): void {
  s.umbrellaBoomerang.routes.player = null;
  s.umbrellaBoomerang.routes.worker = null;
}

const slotOf = (seat: Seat): 'player' | 'worker' => seat === 'p1' ? 'player' : 'worker';
const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/** Height of the shallow outbound arc at a normalized 0..1 progress. */
export function umbrellaBoomerangOutboundHeight(progress: number): number {
  const tuning = combatData.projectile.umbrellaBoomerang;
  const u = clamp01(progress);
  return tuning.launchHeight + (tuning.turnHeight - tuning.launchHeight) * u
    + tuning.outboundBow * 4 * u * (1 - u);
}

/** Height of the visibly higher return lane at a normalized 0..1 progress. */
export function umbrellaBoomerangReturnHeight(progress: number): number {
  const tuning = combatData.projectile.umbrellaBoomerang;
  const p = clamp01(progress);
  const heights = [tuning.turnHeight, tuning.returnLaneHeight, tuning.returnMidHeight, tuning.returnApproachHeight, tuning.catchHeight];
  const fractions = UMBRELLA_BOOMERANG_RETURN_FRACTIONS;
  for (let index = 1; index < fractions.length; index++) {
    if (p <= fractions[index]!) {
      const from = fractions[index - 1]!, to = fractions[index]!;
      const t = to > from ? (p - from) / (to - from) : 1;
      return heights[index - 1]! + (heights[index]! - heights[index - 1]!) * t;
    }
  }
  return tuning.catchHeight;
}

/** World X of the owner's current catch center socket. */
export function umbrellaBoomerangCatchX(owner: FighterView | Fight['player']): number {
  const tuning = combatData.projectile.umbrellaBoomerang, arena = combatData.arena;
  return Math.max(arena.minX, Math.min(arena.maxX, owner.x + owner.facing * tuning.catchAhead));
}

/**
 * The pinned catch drawing of a returning Umbrella Boomerang route, or null
 * while the owner is moving, acting, downed, dead or in another stance. The
 * presentation never changes input, damage or the route's completion: pose 2
 * is the extended catch arm, pose 3 the caught press drawing.
 */
export function umbrellaBoomerangCatchPose(f: FighterView, route: UmbrellaBoomerangRoute | null): number | null {
  if (!route) return null;
  if (f.hp <= 0 || f.action || f.reaction || f.stun > 0 || f.y > 0 || f.crouch || f.blocking || f.dodge > 0 || f.dash || f.walk !== null) return null;
  const tuning = combatData.projectile.umbrellaBoomerang;
  if (route.phase === 'catch') return route.time < tuning.catchPrep - 1e-9 ? 2 : 3;
  if (route.phase === 'inbound') {
    const handX = umbrellaBoomerangCatchX(f);
    const reach = tuning.returnSpeed * UMBRELLA_BOOMERANG_CATCH_REACH_SECONDS;
    if (Math.abs(route.x - handX) <= reach) return 2;
  }
  return null;
}

/** The seat's boomerang route, or null; the wrapper keeps the seat-to-slot mapping in one place. */
export function umbrellaBoomerangRouteOf(s: Fight, seat: Seat): UmbrellaBoomerangRoute | null {
  return s.umbrellaBoomerang.routes[slotOf(seat)];
}
