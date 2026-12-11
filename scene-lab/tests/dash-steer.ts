/**
 * Steering plan of the #481 bait drive (#524): which walk keys the drive holds on
 * one poll and whether it may tap the bait kick.
 *
 * The drive baits from the 292–318 px band and repairs the gain half of the arena
 * with a pure walk. A wall behind the Boxer kills the crossing: the Worker would
 * land outside the arena, so the drive leads the Boxer back inside instead of
 * baiting there. Walking away from the Worker is walking into that wall, so the
 * escape holds the inward key and releases the wall key; ordinary bait steering
 * returns as soon as the landing has room again.
 */
import { DASH_ARENA } from './dash-evidence.ts';

/** Band, margins and wall buffer of the drive; kept next to the plan it feeds. */
export const STEER = {
  baitMin: 292,
  baitMax: 318,
  closeGap: 260,
  holdGap: 230,
  wallMargin: 20,
  sumHigh: 1745,
  sumLow: 1400,
} as const;

export interface SteerInput {
  readonly px: number;
  readonly wx: number;
  /** The Boxer is free of its own action and of a reaction, so a kick can start. */
  readonly free: boolean;
  /** The drive's bait throttle allows another tap on this poll. */
  readonly tapDue: boolean;
}

export type SteerReason = 'wall-escape' | 'build-margin' | 'open-gap' | 'hold';

export interface SteerPlan {
  /** `KeyA`: walk toward smaller x. */
  readonly left: boolean;
  /** `KeyD`: walk toward larger x. */
  readonly right: boolean;
  /** The bait kick may be tapped on this poll. */
  readonly bait: boolean;
  readonly reason: SteerReason;
}

/** The Boxer's side of the pair: `1` when it stands to the right of the Worker. */
export function steerDir(px: number, wx: number): number {
  return Math.sign(px - wx) || 1;
}

/** The wall behind the Boxer leaves no room for the crossing's landing. */
export function wallHazard(px: number, wx: number): boolean {
  const limit = DASH_ARENA.clearance + STEER.wallMargin;
  return steerDir(px, wx) > 0 ? px > DASH_ARENA.maxX - limit : px < DASH_ARENA.minX + limit;
}

function keys(direction: 'toward' | 'away' | 'none', dir: number): { left: boolean; right: boolean } {
  if (direction === 'none') return { left: false, right: false };
  // Toward the Worker is smaller x when the Boxer stands to the right of it.
  const left = direction === 'toward' ? dir > 0 : dir < 0;
  return { left, right: !left };
}

/**
 * One poll of the drive: the walk keys to hold and whether a bait kick may start.
 * A wall behind the Boxer outranks the margin and band repairs, and no kick is
 * tapped while it lasts: a kick halts the walk for its whole animation.
 */
export function planSteering(input: SteerInput): SteerPlan {
  const dir = steerDir(input.px, input.wx);
  const gap = Math.abs(input.px - input.wx);
  const sum = input.px + input.wx;
  const wantHigh = dir < 0; // dir < 0: gain needs sum > 1750; dir > 0: sum < 1450
  const marginOk = wantHigh ? sum > STEER.sumHigh : sum < STEER.sumLow;
  const hazard = wallHazard(input.px, input.wx);
  const inBand = gap >= STEER.baitMin && gap <= STEER.baitMax;
  const bait = inBand && input.free && input.tapDue && !hazard;

  if (hazard) return { ...keys('toward', dir), bait, reason: 'wall-escape' };
  if (!marginOk) {
    // Build the margin with a pure walk toward the Worker: the player's own walk is
    // faster than the Worker's chase, so the pair as a whole drifts into the half the
    // crossing gains. Below the close band the Worker's arms wake up, so the walk out
    // of that zone outranks the build.
    if (gap < STEER.closeGap) {
      if (!wantHigh && gap < STEER.holdGap) return { ...keys('none', dir), bait, reason: 'hold' };
      return { ...keys('away', dir), bait, reason: 'open-gap' };
    }
    return { ...keys('toward', dir), bait, reason: 'build-margin' };
  }
  if (gap < STEER.baitMin) return { ...keys('away', dir), bait, reason: 'open-gap' };
  return { ...keys('none', dir), bait, reason: 'hold' };
}
