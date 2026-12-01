import { combatData } from '../fight/combat-data.ts';

/**
 * Arena pixels: x to the right, y down; the fighters' feet stand on `ground`.
 * The frame comes from the catalog; the wall seam, shadow line and its shape are lighting-scene settings.
 */
export const ARENA = {
  width: combatData.arena.width, height: combatData.arena.height, ground: combatData.arena.ground,
  wallBase: 500, shadowY: 823, shadowRadius: 145, shadowSquash: .19,
} as const;
/** World depth px per screen px below the wall base: the floor recedes from the wall towards the camera. */
export const DEPTH_PER_PX = 1.6;
/** Half-height of the band where the back wall turns into the floor; wide enough to hide the seam under a grazing key. */
export const BLEND = 60;
/** World px of the inflated rim of a fighter: torso and limbs read as volumes, thin props stay flat. */
export const NORMAL_RADIUS = 70;

export type Vec3 = readonly [number, number, number];
export interface Surface { position: Vec3; normal: Vec3 }

export const floorDepth = (y: number): number => (y - ARENA.wallBase) * DEPTH_PER_PX;
export const FIGHTER_DEPTH = floorDepth(ARENA.ground);
export const MAX_DEPTH = floorDepth(ARENA.height);

export const clamp = (n: number, a: number, b: number): number => Math.max(a, Math.min(b, n));
export const smoothstep = (from: number, to: number, x: number): number => {
  const t = clamp((x - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};
export const mix3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const normalize = (v: Vec3): Vec3 => {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
};
/** Depth of a light given as a 0..1 share of the floor, from the wall to the bottom of the frame. */
export const lightDepth = (share: number): number => share * MAX_DEPTH;
/** Screen y of the floor point at a light depth share; the marker of the light source. */
export const lightFloorY = (share: number): number => ARENA.wallBase + share * (ARENA.height - ARENA.wallBase);

/**
 * 2.5D approximation of the painted arena: a back wall facing the camera above `wallBase`
 * and a floor below it. World axes: x right, y up from the floor, z towards the camera.
 */
export function arenaSurface(x: number, y: number): Surface {
  const t = smoothstep(ARENA.wallBase - BLEND, ARENA.wallBase + BLEND, y);
  return {
    position: mix3([x, ARENA.wallBase - y, 0], [x, 0, floorDepth(y)], t),
    normal: normalize(mix3([0, 0, 1], [0, 1, 0], t)),
  };
}

/** A sprite pixel stands at the fighter depth; source normals point x right, y down, z out of the screen. */
export function fighterSurface(x: number, y: number, sourceNormal: Vec3, mirror: number): Surface {
  return { position: [x, ARENA.ground - y, FIGHTER_DEPTH], normal: [mirror * sourceNormal[0], -sourceNormal[1], sourceNormal[2]] };
}
