import type { Box } from './moves.ts';
import type { SpriteCategory, SpriteFrame } from './sprite-sets.ts';

/**
 * Runtime rendered-scale calibration for the short released fighters (#1134,
 * #1160) and Angelika's cutscene proportion calibration (#1171).
 *
 * Grandma and Bandit keep their approved source drawings at one uniform runtime
 * multiplier around their registered floor anchor. Angelika (#1171) also keeps
 * every approved drawing file, manifest registration and handoff anchor, but a
 * single uniform multiplier left her at ~84% of Boxer's visible height with the
 * head/coiffure occupying ~a quarter of the silhouette and a compressed body
 * below it, while the cutscene face-off puts her at ~96–97% with a ~1/5
 * head/coiffure and a long robe/legs. Angelika therefore uses a segment-aware
 * vertical calibration around the same floor anchor with one shared horizontal
 * multiplier equal to her uniform head-block vertical scale, and applies the
 * identical coordinate map to every hurt envelope and attack zone.
 */

export const GRANDMA_SCALE = 1.35;
export const BANDIT_SCALE = 1.32;

export type AngelikaSegmentFamily = 'stand' | 'crouch' | 'ground';
export type AngelikaWarpFamily = 'stand' | 'crouch';

/** Source-frame and warp-family parameters a renderer needs to reconstruct the exact warped bitmap of `SpriteDraw.frame`. */
export interface SpriteSegmentWarp {
  readonly family: AngelikaWarpFamily;
  readonly sourceAnchorY: number;
  readonly sourceScale: number;
  readonly sourceHeight: number;
}

/** One integer source rectangle and its matching integer destination rectangle inside the warped bitmap. */
export interface SegmentWarpSlice {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

/**
 * Paired standing reference from the dressing-room face-off
 * (`scene-lab/public/art/service-final-v1.webp`, 1448×1086, cited at #1171's
 * published revision). Both figures are placed on one floor line (`floorY`):
 * Boxer's mean boot sole is at `boxer.soleY` and Angelika's mean slipper sole is
 * at `angelika.soleY`, so Angelika is shifted by `floorY - angelika.soleY` px
 * when drawn on the common floor line. Landmark Y values are raw image rows;
 * heights above the common floor are computed through `landmarkHeightsAboveFloor`.
 */
export const ANGELIKA_CUTSCENE_REFERENCE = {
  file: 'scene-lab/public/art/service-final-v1.webp',
  revision: '80c74c1d88bbfa88686a228a37f6eaea3a8b7fae',
  width: 1448,
  height: 1086,
  floorY: 974,
  boxer: { crownY: 173, chinY: 315, shoulderY: 307, waistY: 560, kneeY: 722, soleY: 974 },
  angelika: { crownY: 194, chinY: 349, shoulderY: 340, waistY: 505, kneeY: 765, hemY: 788, soleY: 968 },
} as const;

/** Source landmarks on approved `handoff/fighters/angelika/base-v1/poses/idle-a.png` (same facing-right stance family). */
export const ANGELIKA_IDLE_SOURCE_LANDMARKS = {
  file: 'handoff/fighters/angelika/base-v1/poses/idle-a.png',
  anchorX: 361,
  anchorY: 1535,
  scale: 0.206,
  crownY: 12,
  chinY: 334,
  shoulderY: 310,
  waistY: 650,
  /** Knees lie under the long robe; anatomical midpoint of hip (~800) and ankle (~1394) rows. */
  kneeY: 1097,
  hemY: 1165,
  soleY: 1523,
} as const;

/** Fight Boxer standing frame registration and visible crown / mean boot-sole rows in `boxer-0` pixels. */
export const ANGELIKA_BOXER_HEIGHT_REFERENCE = {
  anchorY: 495,
  scale: 1.19,
  crownY: 1,
  meanSoleY: 486.75,
} as const;

export interface LandmarkHeights {
  readonly crown: number;
  readonly chin: number;
  readonly shoulder: number;
  readonly waist: number;
  readonly knee: number;
  readonly sole: number;
  readonly hem?: number;
}

/** Heights above the common floor line for a figure placed with its mean sole on the reference floor line. */
export function landmarkHeightsAboveFloor(
  marks: { readonly crownY: number; readonly chinY: number; readonly shoulderY: number; readonly waistY: number; readonly kneeY: number; readonly soleY: number; readonly hemY?: number },
  floorY: number,
): LandmarkHeights {
  const shift = floorY - marks.soleY;
  const above = (y: number): number => floorY - (y + shift);
  return {
    crown: above(marks.crownY), chin: above(marks.chinY), shoulder: above(marks.shoulderY),
    waist: above(marks.waistY), knee: above(marks.kneeY), sole: above(marks.soleY),
    ...(marks.hemY !== undefined ? { hem: above(marks.hemY) } : {}),
  };
}

/** Unscaled world height above the sprite floor anchor for a source pixel row. */
function sourceU(sourceY: number, anchorY = ANGELIKA_IDLE_SOURCE_LANDMARKS.anchorY, scale = ANGELIKA_IDLE_SOURCE_LANDMARKS.scale): number {
  return (anchorY - sourceY) * scale;
}

export interface SegmentCurve {
  /** Strictly ascending interior boundary knots `u` (world above anchor, handoff scale), starting at 0. */
  readonly uKnots: readonly [number, number, number, number];
  /** World heights above anchor at `uKnots`; first entry is 0. */
  readonly hKnots: readonly [number, number, number, number];
  /** Segment slopes on `[0,u1]`, `[u1,u2]`, `[u2,u3]` and above `u3` (`topSlope`). */
  readonly slopes: readonly [number, number, number, number];
}

const STAND_U_NECK = 212;

const cutsceneAngelikaHeights = landmarkHeightsAboveFloor(ANGELIKA_CUTSCENE_REFERENCE.angelika, ANGELIKA_CUTSCENE_REFERENCE.floorY);
const cutsceneBoxerHeights = landmarkHeightsAboveFloor(ANGELIKA_CUTSCENE_REFERENCE.boxer, ANGELIKA_CUTSCENE_REFERENCE.floorY);

/** Boxer drawn hair-crown height above his floor anchor in fight world units (`(495 - 1) × 1.19 = 587.86`). */
export const BOXER_CROWN_ABOVE_FLOOR_WU = (ANGELIKA_BOXER_HEIGHT_REFERENCE.anchorY - ANGELIKA_BOXER_HEIGHT_REFERENCE.crownY) * ANGELIKA_BOXER_HEIGHT_REFERENCE.scale;

/** Measured cutscene ratio of Angelika's height above her mean sole to Boxer's above his mean sole (`774 / 801 ≈ 0.9663`). */
export const CUTSCENE_HEIGHT_RATIO = cutsceneAngelikaHeights.crown / cutsceneBoxerHeights.crown;

/** Target on-screen crown height above the shared floor relative to Boxer's drawn crown height above the floor (96.5%, inside the cutscene's 96–97%). */
export const ANGELIKA_TARGET_CROWN_RATIO = 0.965;

/** Target Angelika crown height above the floor anchor in world units (~567.285; standing hurt top ~567.22 < Boxer 570). */
export const ANGELIKA_TARGET_CROWN_WU = ANGELIKA_TARGET_CROWN_RATIO * BOXER_CROWN_ABOVE_FLOOR_WU;

const csScale = ANGELIKA_TARGET_CROWN_WU / cutsceneAngelikaHeights.crown;
const targetHemAboveFloor = csScale * (cutsceneAngelikaHeights.hem ?? 0);
const targetWaistAboveFloor = csScale * cutsceneAngelikaHeights.waist;
const targetChinAboveFloor = csScale * cutsceneAngelikaHeights.chin;

const U_HEM = sourceU(ANGELIKA_IDLE_SOURCE_LANDMARKS.hemY);
const U_WAIST = sourceU(ANGELIKA_IDLE_SOURCE_LANDMARKS.waistY);
const U_CHIN = sourceU(ANGELIKA_IDLE_SOURCE_LANDMARKS.chinY);
const U_CROWN = sourceU(ANGELIKA_IDLE_SOURCE_LANDMARKS.crownY);

/**
 * Horizontal runtime multiplier of Angelika, equal to the vertical scale of her
 * uniform head/neck/shoulder block above `STAND_U_NECK`: the face and coiffure
 * are scaled uniformly (never squashed or stretched in aspect) while the
 * standing cutscene head share (~20%) sets the head block scale.
 */
export const ANGELIKA_X_SCALE = (ANGELIKA_TARGET_CROWN_WU - targetChinAboveFloor) / (U_CROWN - U_CHIN);

const M_LEG = targetHemAboveFloor / U_HEM;
const M_SKIRT = (targetWaistAboveFloor - targetHemAboveFloor) / (U_WAIST - U_HEM);
const targetNeckAboveFloor = targetChinAboveFloor - (U_CHIN - STAND_U_NECK) * ANGELIKA_X_SCALE;
const M_TORSO = (targetNeckAboveFloor - targetWaistAboveFloor) / (STAND_U_NECK - U_WAIST);

function buildCurve(uKnots: [number, number, number, number], slopes: [number, number, number, number]): SegmentCurve {
  const p1 = uKnots[1] * slopes[0];
  const p2 = p1 + (uKnots[2] - uKnots[1]) * slopes[1];
  const p3 = p2 + (uKnots[3] - uKnots[2]) * slopes[2];
  return { uKnots, hKnots: [0, p1, p2, p3], slopes };
}

export const ANGELIKA_STAND_CURVE: SegmentCurve = buildCurve(
  [0, U_HEM, U_WAIST, STAND_U_NECK],
  [M_LEG, M_SKIRT, M_TORSO, ANGELIKA_X_SCALE],
);

/** Crouch family knots in uncalibrated `u`: lower skirt ~35, lap/belt ~80, lower chest below every crouching chin ~118. */
export const ANGELIKA_CROUCH_U = [0, 35, 80, 118] as const;

export const ANGELIKA_CROUCH_CURVE: SegmentCurve = buildCurve(
  [ANGELIKA_CROUCH_U[0], ANGELIKA_CROUCH_U[1], ANGELIKA_CROUCH_U[2], ANGELIKA_CROUCH_U[3]],
  [1.5, 1.55, 1.65, ANGELIKA_X_SCALE],
);

/** Piecewise-linear world height above the floor anchor for uncalibrated world height `u` above the anchor. */
export function angelikaCurveValue(curve: SegmentCurve, u: number): number {
  const [, u1, u2, u3] = curve.uKnots;
  const [h0, h1, h2, h3] = curve.hKnots;
  const [m0, m1, m2, m3] = curve.slopes;
  if (u <= 0) return u * m0;
  if (u <= u1) return h0 + u * m0;
  if (u <= u2) return h1 + (u - u1) * m1;
  if (u <= u3) return h2 + (u - u2) * m2;
  return h3 + (u - u3) * m3;
}

/** Exact inverse of `angelikaCurveValue` (monotonic with strictly positive slopes). */
export function angelikaCurveInverse(curve: SegmentCurve, h: number): number {
  const [u0, u1, u2, u3] = curve.uKnots;
  const [, h1, h2, h3] = curve.hKnots;
  const [m0, m1, m2, m3] = curve.slopes;
  if (h <= 0) return u0 + h / m0;
  if (h <= h1) return u0 + h / m0;
  if (h <= h2) return u1 + (h - h1) / m1;
  if (h <= h3) return u2 + (h - h2) / m2;
  return u3 + (h - h3) / m3;
}

/** Vertical calibration of uncalibrated world height `u` above the floor anchor for an Angelika family. */
export function scaleAngelikaHeight(u: number, family: AngelikaSegmentFamily): number {
  if (family === 'stand') return angelikaCurveValue(ANGELIKA_STAND_CURVE, u);
  if (family === 'crouch') return angelikaCurveValue(ANGELIKA_CROUCH_CURVE, u);
  return u * ANGELIKA_X_SCALE;
}

const CROUCH_CLIP_SETS: ReadonlySet<string> = new Set([
  'angelikaCrouchShoo', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep',
]);

/** Segment family of one Angelika base-set pose index (6/8 crouching states, 11 grounded body, others standing). */
export function angelikaBasePoseFamily(pose: number): AngelikaSegmentFamily {
  if (pose === 6 || pose === 8) return 'crouch';
  if (pose === 11) return 'ground';
  return 'stand';
}

/** Segment family of one Angelika sprite set frame; non-Angelika categories return undefined. */
export function angelikaSpriteFamily(category: string, index: number): AngelikaSegmentFamily | undefined {
  if (category === 'angelika') return angelikaBasePoseFamily(index);
  if (category === 'angelikaHotSetSpikes') return undefined;
  if (CROUCH_CLIP_SETS.has(category)) return 'crouch';
  if (category.startsWith('angelika')) return 'stand';
  return undefined;
}

/** Segment family of one Angelika geometry table entry (matches `angelikaSpriteFamily` for every PoseBinding). */
export function angelikaGeometryFamily(table: string, entry?: number): AngelikaSegmentFamily {
  if (table === 'angelikaStates') return angelikaBasePoseFamily(entry ?? 0);
  if (table === 'angelika') return 'stand';
  if (CROUCH_CLIP_SETS.has(table)) return 'crouch';
  return 'stand';
}

/** Segment family of an Angelika attack move id (its `hit`/`hurt` boxes and hurt tables share the set family). */
export function angelikaMoveFamily(kind: string): AngelikaSegmentFamily {
  return CROUCH_CLIP_SETS.has(kind) ? 'crouch' : 'stand';
}

/** Scales horizontal extents by `ANGELIKA_X_SCALE` and vertical bands through the family curve around the floor anchor. */
export function scaleAngelikaBoxes(boxes: readonly Box[], family: AngelikaSegmentFamily): Box[] {
  return boxes.map(box => family === 'ground'
    ? scaleBoxBy(box, ANGELIKA_X_SCALE)
    : {
      left: box.left * ANGELIKA_X_SCALE,
      bottom: scaleAngelikaHeight(box.bottom, family),
      right: box.right * ANGELIKA_X_SCALE,
      top: scaleAngelikaHeight(box.top, family),
    });
}

/** Warped bitmap pixel row for a source pixel row `y` under family curve `family` with warped frame `warped`. */
export function angelikaBitmapRowForSourceY(sourceY: number, frame: { readonly anchorY: number; readonly scale: number }, warp: SpriteSegmentWarp): number {
  const u = (warp.sourceAnchorY - sourceY) * warp.sourceScale;
  return frame.anchorY - scaleAngelikaHeight(u, warp.family) / frame.scale;
}

/** Fractional source pixel row corresponding to warped bitmap row `by` of `frame` (top-left of a source strip). */
export function angelikaSourceRowAtBitmapRow(by: number, frame: { readonly anchorY: number; readonly scale: number }, warp: SpriteSegmentWarp): number {
  const wy = (frame.anchorY - by) * frame.scale;
  const u = angelikaCurveInverse(warp.family === 'stand' ? ANGELIKA_STAND_CURVE : ANGELIKA_CROUCH_CURVE, wy);
  return warp.sourceAnchorY - u / warp.sourceScale;
}

/** Segment family warp descriptor for an Angelika sprite slot, or undefined when the slot draws un-warped. */
export function angelikaSpriteSegmentWarp(category: string, index: number, rawFrame: { readonly anchorY: number; readonly scale: number; readonly height: number }): SpriteSegmentWarp | undefined {
  const family = angelikaSpriteFamily(category, index);
  if (family !== 'stand' && family !== 'crouch') return undefined;
  return { family, sourceAnchorY: rawFrame.anchorY, sourceScale: rawFrame.scale, sourceHeight: rawFrame.height };
}

/**
 * Five contiguous integer-aligned segment slices for drawing the warped
 * bitmap in one drawImage per body segment (floor→hem, hem→waist, waist→neck,
 * neck→crown plus transparent floor/padding margins left untouched).
 * Adjacent slices share exact integer destination boundaries so there are no
 * gaps, overlaps or extra per-row draw calls.
 */
export function angelikaWarpSlices(frame: { readonly width: number; readonly anchorY: number; readonly scale: number; readonly height: number }, warp: SpriteSegmentWarp): SegmentWarpSlice[] {
  const curve = warp.family === 'stand' ? ANGELIKA_STAND_CURVE : ANGELIKA_CROUCH_CURVE;
  const [, u1, u2, u3] = curve.uKnots;
  const rawAy = warp.sourceAnchorY;
  const rawS = warp.sourceScale;
  const yTopKnot = Math.round(rawAy - u3 / rawS);
  const yWaistKnot = Math.round(rawAy - u2 / rawS);
  const yHemKnot = Math.round(rawAy - u1 / rawS);
  const sourceEdges = [0, yTopKnot, yWaistKnot, yHemKnot, Math.round(rawAy), warp.sourceHeight];
  const dstEdges = sourceEdges.map(y => Math.round(frame.anchorY - scaleAngelikaHeight((rawAy - y) * rawS, warp.family) / frame.scale));
  const slices: SegmentWarpSlice[] = [];
  for (let i = 0; i < sourceEdges.length - 1; i++) {
    const sy = sourceEdges[i]!, sh = sourceEdges[i + 1]! - sy;
    const dy = dstEdges[i]!, dh = dstEdges[i + 1]! - dy;
    if (sh <= 0 || dh <= 0) continue;
    slices.push({ sx: 0, sy, sw: frame.width, sh, dx: 0, dy, dw: frame.width, dh });
  }
  return slices;
}

const WARP_MARGIN_TOP_PX = 2;
const WARP_MARGIN_BOTTOM_PX = 3;

/** Calibrates one Angelika sprite frame around its floor anchor; non-Angelika frames use their uniform multiplier. */
export function calibrateAngelikaFrame<T extends SpriteFrame>(family: AngelikaSegmentFamily, frame: T): T {
  const scale = frame.scale * ANGELIKA_X_SCALE;
  if (family === 'ground') return { ...frame, scale };
  const warp: SpriteSegmentWarp = { family, sourceAnchorY: frame.anchorY, sourceScale: frame.scale, sourceHeight: frame.height };
  const topHeight = scaleAngelikaHeight(frame.anchorY * frame.scale, family);
  const anchorY = Math.ceil(topHeight / scale) + WARP_MARGIN_TOP_PX;
  const warpedFrame = { anchorY, scale };
  const bottomRow = angelikaBitmapRowForSourceY(frame.height - 1, warpedFrame, warp);
  const height = Math.ceil(bottomRow) + WARP_MARGIN_BOTTOM_PX;
  const out: SpriteFrame = { width: frame.width, height, anchorX: frame.anchorX, anchorY, scale };
  if (frame.visibleBounds) {
    const vb = frame.visibleBounds;
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(angelikaBitmapRowForSourceY(vb[1], warpedFrame, warp))));
    const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil(angelikaBitmapRowForSourceY(vb[3], warpedFrame, warp))));
    out.visibleBounds = [vb[0], y0, vb[2], y1];
  }
  return out as T;
}

const RUNTIME_SCALES: Readonly<Record<string, number>> = {
  grandma: GRANDMA_SCALE,
  angelika: ANGELIKA_X_SCALE,
  bandit: BANDIT_SCALE,
};

/** Horizontal / uniform-block runtime multiplier of one character (Angelika's horizontal scale; 1 for fighters that keep their handoff scale). */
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

/**
 * Scales one sprite frame's draw transform around its registered floor anchor.
 * Angelika frames receive their segment-calibrated warped bitmap registration
 * (`category` and `index` select the standing/crouching/grounded family).
 */
export function calibrateFighterFrame<T extends SpriteFrame>(character: string, frame: T, category?: SpriteCategory | string, index?: number): T {
  if (character === 'angelika') {
    return calibrateAngelikaFrame(angelikaSpriteFamily(category ?? 'angelika', index ?? 0) ?? 'stand', frame);
  }
  const scale = runtimeFighterScale(character);
  return scale === 1 ? frame : { ...frame, scale: frame.scale * scale };
}

/** Scales one Grandma sprite frame's draw transform around its registered anchor. */
export function calibrateGrandmaFrame<T extends { readonly scale: number }>(character: string, frame: T): T {
  return character === 'grandma' ? { ...frame, scale: frame.scale * GRANDMA_SCALE } : frame;
}

/** Scales one cumulative advance, slide or stride authored at the uncalibrated handoff registration by the horizontal runtime multiplier. */
export function scaleFighterDistance(character: string, distance: number): number {
  return distance * runtimeFighterScale(character);
}

/** Scales one cumulative advance or stride authored at Grandma's uncalibrated handoff registration. */
export function scaleGrandmaDistance(distance: number): number {
  return distance * GRANDMA_SCALE;
}
