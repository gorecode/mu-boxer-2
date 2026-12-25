import type { Box } from './moves.ts';

/**
 * Runtime rendered-scale calibration for the short released fighters (#1134,
 * #1160).
 *
 * The approved source drawings keep their pinned files, anchors and handoff
 * registrations. The runtime draws every frame of a calibrated fighter at a
 * uniform multiplier around the same registered floor anchor and applies the
 * same multiplier to the measured hurt envelopes, attack zones, root advances,
 * slide distances and walk stride, so the on-screen silhouette, planted feet
 * and collision geometry stay in agreement.
 *
 * The standing silhouette tops against Boxer's 570 world units are:
 * Grandma 339.2 × 1.35 = 457.92 (80.3%);
 * Angelika 313.7 × 1.56 = 489.37 (85.9%);
 * Bandit 370.9 × 1.32 = 489.59 (85.9%).
 */
export const GRANDMA_SCALE = 1.35;
export const ANGELIKA_SCALE = 1.56;
export const BANDIT_SCALE = 1.32;

const RUNTIME_SCALES: Readonly<Record<string, number>> = {
  grandma: GRANDMA_SCALE,
  angelika: ANGELIKA_SCALE,
  bandit: BANDIT_SCALE,
};

/** Uniform runtime multiplier of one character; 1 for fighters that keep their handoff scale. */
export function runtimeFighterScale(character: string): number {
  return RUNTIME_SCALES[character] ?? 1;
}

/** Scales one measured hurt/contact envelope by one explicit multiplier. */
export function scaleBoxBy(box: Box, scale: number): Box {
  return {
    left: box.left * scale,
    bottom: box.bottom * scale,
    right: box.right * scale,
    top: box.top * scale,
  };
}

/** Scales one measured hurt/contact envelope list by one explicit multiplier. */
export function scaleBoxesBy(boxes: readonly Box[], scale: number): Box[] {
  return boxes.map(box => scaleBoxBy(box, scale));
}

/** Scales one measured hurt/contact envelope by Grandma's runtime multiplier. */
export function scaleBox(box: Box): Box {
  return scaleBoxBy(box, GRANDMA_SCALE);
}

/** Scales one measured hurt/contact envelope list by Grandma's runtime multiplier. */
export function scaleBoxes(boxes: readonly Box[]): Box[] {
  return scaleBoxesBy(boxes, GRANDMA_SCALE);
}

/** Scales one sprite frame's draw transform around its registered anchor; dimensions and bounds stay source pixels. */
export function calibrateFighterFrame<T extends { readonly scale: number }>(character: string, frame: T): T {
  const scale = runtimeFighterScale(character);
  return scale === 1 ? frame : { ...frame, scale: frame.scale * scale };
}

/** Scales one Grandma sprite frame's draw transform around its registered anchor. */
export function calibrateGrandmaFrame<T extends { readonly scale: number }>(character: string, frame: T): T {
  return character === 'grandma' ? calibrateFighterFrame(character, frame) : frame;
}

/** Scales one cumulative advance, slide or stride authored at the uncalibrated handoff registration. */
export function scaleFighterDistance(character: string, distance: number): number {
  return distance * runtimeFighterScale(character);
}

/** Scales one cumulative advance or stride authored at Grandma's uncalibrated handoff registration. */
export function scaleGrandmaDistance(distance: number): number {
  return distance * GRANDMA_SCALE;
}
