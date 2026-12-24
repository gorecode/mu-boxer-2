/**
 * Pure motion path of Grandma's Stool Backflip («Табуретка и сальто», #1142).
 *
 * Keyframes come from the approved `specials-v2` handoff `stool-backflip` timeline
 * (pinned at `0fd8cedbf271488e547cea79854be5ff28363e0c`), certified by
 * `assets/prototypes/gameplay/grandma-stool-backflip-v1/export_runtime.py` against
 * the decoded handoff GIF and projected into world units at the #1134 calibration
 * (`GRANDMA_SCALE` over the preview `camScale`).
 *
 * The ten pose identities are the ten beat cels of `grandmaStoolBackflip`:
 * placement (`0`), mount (`1`), perch on the seat (`2`), take-off push (`3`),
 * four backward-turn cels (`4..7`, 17° → 326° progressing to the full turn),
 * landing crouch (`8`) and stance return (`9`). Per-pose rotation and anchor
 * offsets stay constant inside the cel so the drawn body and its registered hurt
 * envelope coincide at every instant of that cel; `f.y` and `f.x` carry the smooth
 * world root path, so rear-wall clamping of `f.x` never warps scale or reverses
 * the cel rotation.
 */

/** Take-off launch beat (end of placement + mount + perch on seat): 0.40 s. */
export const STOOL_BACKFLIP_STARTUP = 0.4;
/** Touchdown boundary where the landing crouch begins: 0.78 s. */
export const STOOL_BACKFLIP_TOUCHDOWN = 0.78;
/** Total action lifetime of the ten beat cels: 1.24 s. */
export const STOOL_BACKFLIP_TOTAL = 1.24;

/** Authored backward somersault angle (degrees) of each registered pose identity. */
export const STOOL_POSE_ROT_DEG: readonly number[] = [0, 0, 0, 17, 82, 174, 258, 326, 0, 0];

/** Horizontal offset (calibrated world px, facing direction) of the cel anchor from model root `f.x`. */
const ANCHOR_DX_WORLD: readonly number[] = [-1.164, -0.582, 0.0, 62.263, 164.095, 31.422, -162.931, -71.573, -1.164, -0.582];

/** Vertical offset (calibrated world px) of the cel anchor above model root `f.y` (lowest hurt pixel). */
const ANCHOR_LIFT_WORLD: readonly number[] = [2.608, -0.641, -0.633, 13.498, 115.591, 327.363, 193.155, 51.501, 2.608, 2.025];

const ELEVATION_TABLE: ReadonlyArray<readonly [number, number]> = [
  [0.0, 0.0], [0.14, 0.0], [0.2, 47.19], [0.26, 186.26], [0.4, 186.26],
  [0.47, 244.74], [0.55, 331.62], [0.63, 281.49], [0.71, 147.09], [0.78, 0.0], [1.24, 0.0],
];

const TRAVEL_TABLE: ReadonlyArray<readonly [number, number]> = [
  [0.0, 0.0], [0.14, 0.0], [0.26, 116.379], [0.4, 116.379], [0.47, 33.75],
  [0.55, -58.19], [0.63, -154.784], [0.71, -240.905], [0.78, -309.569], [1.24, -309.569],
];

function piecewise(table: ReadonlyArray<readonly [number, number]>, time: number): number {
  if (time <= table[0]![0]!) return table[0]![1]!;
  for (let index = 1; index < table.length; index++) {
    const [from, fromValue] = table[index - 1]!, [to, toValue] = table[index]!;
    if (time <= to) return fromValue! + (toValue! - fromValue!) * (time - from) / (to - from);
  }
  return table.at(-1)![1]!;
}

const poseSlot = (pose: number): number => Math.max(0, Math.min(STOOL_POSE_ROT_DEG.length - 1, Math.trunc(pose)));

/** Canvas rotation angle (radians) of the stool-backflip cel for a pose identity; negative is backward for a right-facing cel. */
export function stoolBackflipRotation(pose: number): number {
  return -STOOL_POSE_ROT_DEG[poseSlot(pose)]! * Math.PI / 180;
}

/** Signed horizontal anchor offset from `f.x` in the facing-right local frame (multiply by `dir` for screen x). */
export function stoolBackflipAnchorDx(pose: number): number {
  return ANCHOR_DX_WORLD[poseSlot(pose)]!;
}

/** Vertical anchor offset above `f.y` (lowest hurt silhouette height above ground). */
export function stoolBackflipAnchorLift(pose: number): number {
  return ANCHOR_LIFT_WORLD[poseSlot(pose)]!;
}

/** Height above the arena floor of Grandma's lowest hurt silhouette pixel (`f.y`). */
export function stoolBackflipHeight(time: number): number {
  return Math.max(0, piecewise(ELEVATION_TABLE, time));
}

/** Signed root displacement from cast-start root in the committed facing direction (world px). */
export function stoolBackflipTravel(time: number): number {
  return piecewise(TRAVEL_TABLE, time);
}
