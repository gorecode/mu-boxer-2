import { ANGELIKA_X_SCALE, scaleAngelikaHeight } from './fighter-scale.ts';
import { moves as baselineMoves, type MoveCatalog } from './moves.ts';
import type { Fight } from './types.ts';

/**
 * Angelika's Starlight Entrance («Звёздный выход», #1184): one standing grounded
 * special on relative Back → Forward + Rear Kick. The lapel grip is a readable,
 * interruptible cue (`ready`, windup); the robe opens on an opaque lining
 * (`open`), the stars spin up, and one forward flash is released on the single
 * active cel. A vulnerable rival in front and inside the flash volume receives
 * one timed blind status at that contact and zero direct damage; a legal guard
 * at the same contact takes only the visual block response. The flash misses
 * outside its volume and behind her, and an interruption before the release
 * cancels it.
 *
 * Blindness costs automatic opponent tracking and, for a CPU seat, new
 * opponent-reactive decisions; manual movement, attack and guard stay, and the
 * status rides the unfrozen simulation clock, so pause and hitstop hold it.
 */

/** Seconds of blindness one clean contact applies; re-application refreshes to this value and never stacks. */
export const STARLIGHT_BLIND_SECONDS = 0.9;

export interface StarlightBoundaries {
  /** End of the lapel-grip cue: the interruptible part of the clip. */
  readonly gripEnd: number;
  /** Start of the robe opening and the star spin-up. */
  readonly revealStart: number;
  /** Start of the released forward flash: the one active cel. */
  readonly flashStart: number;
  /** End of the flash window: the contact beat begins. */
  readonly flashEnd: number;
  /** Start of the closing grip. */
  readonly closeStart: number;
  /** Start of the reused idle stance recovery. */
  readonly recoveryStart: number;
  /** Total authored clip length. */
  readonly total: number;
}

export function starlightBoundaries(catalog: MoveCatalog = baselineMoves): StarlightBoundaries {
  const cels = catalog.angelikaStarlight.cels;
  if (cels.length !== 10) throw new RangeError('Starlight Entrance requires the registered ten-cel clip');
  const phases = cels.map(cel => cel.phase).join(',');
  const poses = cels.map(cel => cel.pose).join(',');
  if (phases !== 'windup,windup,settle,settle,active,settle,settle,settle,settle,recovery'
    || poses !== '0,0,1,1,1,1,1,1,0,2') {
    throw new RangeError('Starlight Entrance requires the registered grip/open/flash/close/idle clip');
  }
  const sum = (from: number, to: number): number => cels.slice(from, to).reduce((total, cel) => total + cel.duration, 0);
  const round = (value: number): number => Math.round(value * 1e9) / 1e9;
  return {
    gripEnd: round(sum(0, 2)),
    revealStart: round(sum(0, 2)),
    flashStart: round(sum(0, 4)),
    flashEnd: round(sum(0, 5)),
    closeStart: round(sum(0, 8)),
    recoveryStart: round(sum(0, 9)),
    total: round(sum(0, cels.length)),
  };
}

/**
 * The opaque lining of the `open` drawing in uncalibrated handoff world pixels
 * (`[forward, height above the floor anchor]`), straight from the pinned
 * starlight-v1 registration. The star layer clips to this polygon, so the
 * lining stays opaque on every open frame, including the dim ones.
 */
export const STARLIGHT_LINING: readonly (readonly [number, number])[] = [
  [-37.18, 234.234], [-11.154, 240.183], [12.455, 231.26], [26.212, 230.33], [43.129, 231.26], [73.059, 222.336],
  [62.648, 194.637], [45.36, 143.515], [34.949, 80.309], [-12.269, 79.751], [-23.238, 126.97], [-32.161, 173.073],
];

/** The registered flash origin of the `open` drawing, in the same uncalibrated convention. */
export const STARLIGHT_FLASH_ORIGIN: readonly [number, number] = [14.5, 217.503];

/** One effect anchor in runtime arena pixels, through the same Angelika segment calibration the pose art uses. */
export function starlightWorldPoint(point: readonly [number, number]): [number, number] {
  return [point[0] * ANGELIKA_X_SCALE, scaleAngelikaHeight(point[1], 'stand')];
}

/**
 * Pinned preview beats of the reveal and the flash, `[action time, night, wave]`:
 * `night` is the lining/star brightness and `wave` the forward travel of the
 * flash, linear between the beats of the approved timeline. The merged flash
 * window keeps both source beats, so the visual timing is the pinned one.
 */
const REVEAL_BEATS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0], [0.14, 0.12, 0], [0.27, 0.5, 0], [0.34, 0.93, 0.16], [0.41, 1, 0.44],
  [0.47, 0.91, 0.75], [0.53, 0.72, 1], [0.63, 0.54, 1.08], [0.71, 0.3, 0], [0.79, 0, 0],
];

export interface StarlightReveal { readonly night: number; readonly wave: number; readonly open: boolean }

/** The `open` pose is displayed only between the end of the `ready` windup and the closing `ready` cel. */
const OPEN_POSE = starlightBoundaries();

/** Reveal state of one live Starlight Entrance action at `time`; `open` is false outside the robe-open cels. */
export function starlightReveal(time: number): StarlightReveal {
  const beats = REVEAL_BEATS;
  if (time <= beats[0]![0]!) return { night: 0, wave: 0, open: false };
  const open = time >= OPEN_POSE.gripEnd && time < OPEN_POSE.closeStart;
  for (let index = 1; index < beats.length; index++) {
    const [from, fromNight, fromWave] = beats[index - 1]!, [to, toNight, toWave] = beats[index]!;
    if (time <= to) {
      const u = (time - from) / (to - from);
      return { night: fromNight + (toNight - fromNight) * u, wave: fromWave + (toWave - fromWave) * u, open };
    }
  }
  return { night: 0, wave: 0, open: false };
}

/** Applies one clean contact: a fresh 0.9 s window that never stacks on a longer one. */
export function applyBlindness(s: Fight, target: 'player' | 'worker'): void {
  s[target].blind = Math.max(s[target].blind, STARLIGHT_BLIND_SECONDS);
}

/** Whether the fighter is blind right now. */
export function isBlind(f: { readonly blind: number }): boolean {
  return f.blind > 0;
}

/** Advances both seats' blindness on the unfrozen simulation clock; a frozen step passes 0. */
export function advanceBlindness(s: Fight, dt: number): void {
  if (!(dt > 0)) return;
  s.player.blind = Math.max(0, s.player.blind - dt);
  s.worker.blind = Math.max(0, s.worker.blind - dt);
}

/** Clears the status of both seats: a round transition and every explicit practice reset start sighted. */
export function clearBlindness(s: Fight): void {
  s.player.blind = 0;
  s.worker.blind = 0;
}
