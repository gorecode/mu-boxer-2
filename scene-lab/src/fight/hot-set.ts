import { combatData } from './combat-data.ts';
import { ANGELIKA_X_SCALE, scaleAngelikaHeight } from './fighter-scale.ts';
import type { Fight, FighterView, HotSetGroup, HotSetSpike, HotSetState, HotSetVariant } from './types.ts';

/**
 * Angelika's Hot Set («Горячая укладка», #1180): the revised curlers-v2
 * handoff at bc7ef7db pins four actor cels (reused idle-a, load, release,
 * recover), three tapered spike silhouettes (short, silver, warm) and the
 * twelve registered launch tracks.  The calibration below applies the #1171
 * segment map to the reveal and release sockets exactly as the actor drawings
 * and hurt envelopes use it; the flight keeps each track's own angle, size,
 * horizontal factor and vertical slope fixed at release.
 */
export const HOT_SET_PREVIEW_WORLD_TO_PIXELS = 0.505;
export const HOT_SET_REVEAL_FROM = 0.16;
export const HOT_SET_REVEAL_TO = 0.42;

export interface HotSetTrack {
  readonly id: string;
  readonly variant: HotSetVariant;
  /** Native socket pixels in the load cel. */
  readonly load: readonly [number, number];
  /** Native socket pixels in the release cel. */
  readonly release: readonly [number, number];
  /** Registered spike length in preview pixels. */
  readonly length: number;
  /** Horizontal speed factor against the shared forward speed. */
  readonly factor: number;
  /** Vertical speed slope (height derivative against the shared forward speed). */
  readonly slope: number;
  /** Visual tilt in degrees above the facing line (prop points right by default). */
  readonly angle: number;
}

export const HOT_SET_TRACKS: readonly HotSetTrack[] = [
  { id: 'a1', variant: 'short', load: [140, 26], release: [251, 32], length: 23, factor: 0.72, slope: -0.046, angle: 12 },
  { id: 'a2', variant: 'silver', load: [152, 23], release: [265, 28], length: 28, factor: 0.96, slope: -0.036, angle: 8 },
  { id: 'a3', variant: 'warm', load: [163, 31], release: [280, 38], length: 22, factor: 0.79, slope: -0.009, angle: 3 },
  { id: 'a4', variant: 'silver', load: [170, 29], release: [289, 37], length: 26, factor: 1.1, slope: -0.019, angle: 6 },
  { id: 'b1', variant: 'short', load: [157, 43], release: [270, 49], length: 27, factor: 0.63, slope: -0.009, angle: 3 },
  { id: 'b2', variant: 'silver', load: [168, 47], release: [282, 55], length: 22, factor: 0.85, slope: 0.001, angle: -2 },
  { id: 'b3', variant: 'warm', load: [180, 48], release: [298, 53], length: 30, factor: 1.03, slope: 0.001, angle: -1 },
  { id: 'b4', variant: 'silver', load: [185, 51], release: [307, 56], length: 24, factor: 1.17, slope: 0.021, angle: -7 },
  { id: 'c1', variant: 'short', load: [166, 58], release: [282, 67], length: 21, factor: 0.73, slope: 0.014, angle: -6 },
  { id: 'c2', variant: 'silver', load: [178, 63], release: [299, 72], length: 27, factor: 0.93, slope: 0.034, angle: -12 },
  { id: 'c3', variant: 'warm', load: [187, 67], release: [313, 75], length: 22, factor: 1.09, slope: 0.028, angle: -10 },
  { id: 'c4', variant: 'silver', load: [194, 74], release: [321, 78], length: 28, factor: 1.16, slope: 0.04, angle: -15 },
];

export const HOT_SET_POSE_REGISTRATION = {
  load: { anchor: [161, 717] as const, scale: 0.444 },
  release: { anchor: [201, 714] as const, scale: 0.437 },
} as const;

export interface HotSetSocket { readonly ahead: number; readonly height: number }

/** Calibrated world socket of one native handoff point at its pose anchor/scale. */
export function hotSetCalibratedSocket(pose: 'load' | 'release', point: readonly [number, number]): HotSetSocket {
  const { anchor, scale } = HOT_SET_POSE_REGISTRATION[pose];
  return {
    ahead: (point[0] - anchor[0]) * scale * ANGELIKA_X_SCALE,
    height: scaleAngelikaHeight((anchor[1] - point[1]) * scale, 'stand'),
  };
}

export function hotSetLoadSocket(track: HotSetTrack): HotSetSocket {
  return hotSetCalibratedSocket('load', track.load);
}

export function hotSetReleaseSocket(track: HotSetTrack): HotSetSocket {
  return hotSetCalibratedSocket('release', track.release);
}

/** World length of one registered spike (the pinned preview length converted once). */
export function hotSetSpikeLength(track: HotSetTrack): number {
  return track.length / HOT_SET_PREVIEW_WORLD_TO_PIXELS;
}

/** Protrusion fraction of the reveal spikes at a live action time (0 before the reveal begins). */
export function hotSetRevealFraction(time: number): number {
  const tuning = combatData.projectile.hotSet;
  if (time < tuning.revealStart) return 0;
  if (time >= tuning.revealFull) return HOT_SET_REVEAL_TO;
  const progress = (time - tuning.revealStart) / Math.max(tuning.revealFull - tuning.revealStart, 1e-9);
  return HOT_SET_REVEAL_FROM + (HOT_SET_REVEAL_TO - HOT_SET_REVEAL_FROM) * Math.max(0, Math.min(1, progress));
}

export function initialHotSetState(): HotSetState {
  return { groups: { player: null, worker: null }, seq: 0, lastExec: { player: 0, worker: 0 }, lastResult: { player: null, worker: null } };
}

export function resetHotSetState(s: Fight): void {
  s.hotSet.groups.player = null;
  s.hotSet.groups.worker = null;
  s.hotSet.lastExec.player = 0;
  s.hotSet.lastExec.worker = 0;
  s.hotSet.lastResult.player = null;
  s.hotSet.lastResult.worker = null;
}

/** Whether a seat may start a Hot Set volley: alive and no live spike group of its own. */
export function hotSetReady(s: Fight, owner: 'player' | 'worker'): boolean {
  return s[owner].hp > 0 && s.hotSet.groups[owner] === null;
}

/** Release socket in world coordinates for one track on a facing owner root. */
export function hotSetReleaseWorld(track: HotSetTrack, ownerX: number, ownerY: number, facing: 1 | -1): { baseX: number; baseY: number } {
  const socket = hotSetReleaseSocket(track);
  return { baseX: ownerX + facing * socket.ahead, baseY: ownerY + socket.height };
}

/** One newly released spike centered on its registered socket and fixed heading/size. */
export function hotSetReleaseSpike(track: HotSetTrack, id: number, ownerX: number, ownerY: number, facing: 1 | -1): HotSetSpike {
  const tuning = combatData.projectile.hotSet;
  const length = hotSetSpikeLength(track);
  const rad = track.angle * Math.PI / 180;
  const dx = facing * Math.cos(rad), dy = Math.sin(rad);
  const { baseX, baseY } = hotSetReleaseWorld(track, ownerX, ownerY, facing);
  return {
    id, trackId: track.id, variant: track.variant,
    x: baseX + dx * length / 2, y: baseY + dy * length / 2,
    vx: facing * track.factor * tuning.forwardSpeed,
    vy: -track.slope * tuning.forwardSpeed,
    angle: track.angle, length, age: 0,
  };
}

/** Tail and tip world points of one spike at its current center (height above floor). */
export function hotSetSpikeSegment(spike: Pick<HotSetSpike, 'x' | 'y' | 'angle' | 'length'>, facing: 1 | -1, x = spike.x, y = spike.y): { ax: number; ay: number; bx: number; by: number } {
  const rad = spike.angle * Math.PI / 180;
  const dx = facing * Math.cos(rad) * spike.length / 2;
  const dy = Math.sin(rad) * spike.length / 2;
  return { ax: x - dx, ay: y - dy, bx: x + dx, by: y + dy };
}

/** Pure readonly attached reveal tracks of a live Hot Set action (presentation helper). */
export function hotSetRevealTracks(f: Pick<FighterView, 'action' | 'hp' | 'stun' | 'reaction' | 'facing'>): readonly TrackReveal[] {
  const a = f.action, tuning = combatData.projectile.hotSet;
  if (!a || a.kind !== 'angelikaHotSet' || f.hp <= 0 || f.stun > 0 || f.reaction || a.time >= tuning.release - 1e-9) return [];
  const fraction = hotSetRevealFraction(a.time);
  if (fraction <= 0) return [];
  return HOT_SET_TRACKS.map(track => ({
    track, socket: hotSetLoadSocket(track), length: hotSetSpikeLength(track), fraction,
  }));
}

export interface TrackReveal {
  readonly track: HotSetTrack;
  readonly socket: HotSetSocket;
  readonly length: number;
  readonly fraction: number;
}

/** The live group of one owner slot, or null (presentation and test helper). */
export function hotSetGroupOf(s: Fight, owner: 'player' | 'worker'): HotSetGroup | null {
  return s.hotSet.groups[owner];
}

/** Whether the oriented segment a->b overlaps an axis-aligned world box (slab test). */
export function hotSetSegmentIntersectsBox(ax: number, ay: number, bx: number, by: number, box: { left: number; right: number; bottom: number; top: number }): boolean {
  const dx = bx - ax, dy = by - ay;
  let t0 = 0, t1 = 1;
  for (const [p, d, min, max] of [[ax, dx, box.left, box.right], [ay, dy, box.bottom, box.top]] as const) {
    if (Math.abs(d) < 1e-9) {
      if (p < min || p > max) return false;
      continue;
    }
    const inv = 1 / d;
    let near = (min - p) * inv, far = (max - p) * inv;
    if (near > far) { const swap = near; near = far; far = swap; }
    t0 = Math.max(t0, near);
    t1 = Math.min(t1, far);
    if (t0 > t1) return false;
  }
  return true;
}
