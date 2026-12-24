import type { Box } from './moves.ts';

/**
 * Grandma's runtime scale calibration (#1134).
 *
 * The approved base and attack drawings keep their pinned source files,
 * anchors and registration; the runtime draws every Grandma frame at this
 * uniform multiplier around the same floor anchor and applies the same
 * multiplier to her measured hurt envelopes, attack zones, root advance and
 * walk stride, so the on-screen silhouette, grounded feet and collision
 * geometry stay in agreement. The calibrated standing hurt top is 457.92
 * world units beside Boxer's 570 instead of the former 339.2 waist-high
 * silhouette, reading as a short adult while keeping the approved art.
 */
export const GRANDMA_SCALE = 1.35;

/** Scales one measured hurt/contact envelope into calibrated world units. */
export function scaleBox(box: Box): Box {
  return {
    left: box.left * GRANDMA_SCALE,
    bottom: box.bottom * GRANDMA_SCALE,
    right: box.right * GRANDMA_SCALE,
    top: box.top * GRANDMA_SCALE,
  };
}

/** Scales one measured hurt/contact envelope list into calibrated world units. */
export function scaleBoxes(boxes: readonly Box[]): Box[] {
  return boxes.map(scaleBox);
}

/** Scales one sprite frame's draw transform around its registered anchor; dimensions and bounds stay source pixels. */
export function calibrateGrandmaFrame<T extends { readonly scale: number }>(character: string, frame: T): T {
  return character === 'grandma' ? { ...frame, scale: frame.scale * GRANDMA_SCALE } : frame;
}

/** Scales one cumulative advance or stride authored at the uncalibrated handoff registration. */
export function scaleGrandmaDistance(distance: number): number {
  return distance * GRANDMA_SCALE;
}
