import type { DeepReadonly, ScreamState, ScreamWave } from './types.ts';

/**
 * The Normie Nightmare wave (#970): the three expanding sound-wave crescents
 * one scream release emits from the measured mouth. The layout is a pure
 * function of the wave's age, its committed facing and the release root — no
 * randomness and no actor state — so a live frame, a paused frame, a restored
 * moment and a replay all draw the same crosses at the same ages. The three
 * arcs keep the approved `)))` profile: each crescent bends around the
 * screamer with the middle crosses forward-most and largest, the arcs spread
 * apart and grow while they travel to the strike zone's final reach, and they
 * fade as they spread. The crosses stay the approved inverted shape in both
 * facings: only the wave direction mirrors.
 *
 * The numbers ride the export ledger of the pinned handoff
 * (`assets/prototypes/gameplay/slider-scream-v4/runtime-assets.json`); the
 * strike zone they visualize is the catalog move's own contact.
 */

/** One wave lives for this long after its release, on the unfrozen fight clock. */
export const SCREAM_WAVE_SECONDS = 1.05;
/** The arcs reach their full spread at this age share and hold while they fade. */
export const SCREAM_SPREAD_AT = 0.72;
/** The measured mouth the release emits from, forward of the root and above the ground. */
export const SCREAM_MOUTH = { ahead: 178.9, height: 544.1 } as const;
/** Middle-cross forward offsets from the release root: birth, then the full spread. */
const ARC_BIRTH_FRONTS = [188, 202, 216] as const;
const ARC_SPREAD_FRONTS = [282, 376, 470] as const;
/** The crescent's vertical half-span: birth, then the full spread. */
const ARC_BIRTH_RADIUS = 30;
const ARC_SPREAD_RADIUS = 130;
/** The crosses of one crescent and the angular span they keep. */
const CROSSES_PER_ARC = 7;
const CROSS_SPAN = 128 * Math.PI / 180;
/** World size of the base cross at the manifest scale: the bulge factor scales around it. */
const CROSS_BASE = 1;
/** The middle cross grows past the base, the end crosses shrink under it. */
const CROSS_END_FACTOR = 0.5;
const CROSS_BULGE_FACTOR = 1.35;
/** Birth shrink and the alpha the fade keeps. */
const BIRTH_GROWTH = 0.5;
const WAVE_ALPHA = 0.95;

const arcs = Math.min(ARC_BIRTH_FRONTS.length, ARC_SPREAD_FRONTS.length);

/** The eased growth share of one arc: linear to the spread mark, held after it. */
function spreadShare(age: number, lag: number): number {
  return Math.min(1, Math.max(0, (age / SCREAM_WAVE_SECONDS) * (1 + lag) / SCREAM_SPREAD_AT));
}

/** One cross the renderer draws: the world point, the draw size relative to the base cross and the alpha. */
export interface ScreamCross {
  readonly x: number;
  readonly height: number;
  readonly size: number;
  readonly alpha: number;
}

/**
 * The crosses of one released wave at its current age. Positions mirror with
 * the committed facing; the crescents bend away from the screamer and the
 * inverted crosses never flip.
 */
export function screamWaveCrosses(wave: DeepReadonly<ScreamWave>): readonly ScreamCross[] {
  const crosses: ScreamCross[] = [];
  const life = Math.min(Math.max(wave.age / SCREAM_WAVE_SECONDS, 0), 1);
  const alpha = life <= SCREAM_SPREAD_AT ? WAVE_ALPHA : Math.max(0, WAVE_ALPHA * (1 - (life - SCREAM_SPREAD_AT) / (1 - SCREAM_SPREAD_AT)));
  if (alpha <= 0) return crosses;
  for (let arc = 0; arc < arcs; arc++) {
    const share = spreadShare(wave.age, arc * 0.12);
    const birth = ARC_BIRTH_FRONTS[arc]!, spread = ARC_SPREAD_FRONTS[arc]!;
    const front = birth + (spread - birth) * share;
    const radius = ARC_BIRTH_RADIUS + (ARC_SPREAD_RADIUS - ARC_BIRTH_RADIUS) * share;
    for (let index = 0; index < CROSSES_PER_ARC; index++) {
      const angle = -CROSS_SPAN / 2 + CROSS_SPAN * (index / (CROSSES_PER_ARC - 1));
      const bulge = Math.cos(angle);
      const size = CROSS_END_FACTOR + (CROSS_BULGE_FACTOR - CROSS_END_FACTOR) * bulge;
      crosses.push({
        x: wave.x + wave.facing * (front - radius + radius * bulge),
        height: SCREAM_MOUTH.height + radius * Math.sin(angle),
        size: CROSS_BASE + (size - CROSS_BASE) * (BIRTH_GROWTH + (1 - BIRTH_GROWTH) * share),
        alpha,
      });
    }
  }
  return crosses;
}

/** Fresh scream state: no released wave on either side (#970). */
export function initialScreamState(): ScreamState {
  return { waves: [], seq: 0 };
}
