/** Maximum screen-space length of the Officer's short bullet trail. */
export const SHOT_TRAIL_MAX = 52;

/**
 * Trail length along the released shot's actual path. `distance` is forward
 * world travel, so the descending aim converts it to its diagonal path length.
 * A new release and reduced motion have no trail; either flight speed uses the
 * same travelled-distance bound.
 */
export function shotTrailLength(distance: number, slope: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  return Math.min(SHOT_TRAIL_MAX, Math.max(0, distance) * Math.hypot(1, slope));
}
