/**
 * The approved Case Closed prop (#733): the warm tabbed file folder with loose
 * pages from the specials-v1 handoff
 * (`handoff/precinct-graphics/specials-v1`, revision 38484317d06f2f52944920af26c6de1246b719ba).
 * The handoff's preview renderer is the accepted drawing, so the runtime keeps
 * the same polygons, palette and timing: pure data and math here, the Canvas
 * host draws the same shapes and the model never reads presentation state.
 */
export interface FolderShape {
  readonly kind: 'polygon' | 'line';
  /** Points in the prop's own 68 × 46 cell, top-left origin. */
  readonly points: readonly (readonly [number, number])[];
  readonly fill?: string;
  readonly stroke?: string;
  readonly width?: number;
}

/** The prop cell of the approved drawing, in arena pixels. */
export const FOLDER_PROP = { width: 68, height: 46 } as const;

/** The accepted palette: warm tabbed cover, cream sheet, ink outline and label. */
export const FOLDER_PALETTE = {
  back: '#9f6946', sheet: '#ead5ae', sheetInk: '#785947', sheetLine: '#a38065',
  front: '#c09565', frontLine: '#9a6c4d', ink: '#352324', label: '#e9cfaa', labelLine: '#8e5743',
} as const;

/** The approved layers in draw order: back tab, the loose sheet, the front flap and its label. */
export const FOLDER_SHAPES: readonly FolderShape[] = [
  { kind: 'polygon', points: [[6, 8], [24, 8], [27, 4], [42, 4], [47, 8], [62, 8], [62, 39], [6, 39]], fill: FOLDER_PALETTE.back, stroke: FOLDER_PALETTE.ink, width: 2 },
  { kind: 'polygon', points: [[10, 11], [58, 11], [57, 34], [11, 34]], fill: FOLDER_PALETTE.sheet, stroke: FOLDER_PALETTE.sheetInk, width: 1 },
  { kind: 'line', points: [[12, 13], [57, 13]], stroke: FOLDER_PALETTE.sheetLine, width: 1 },
  { kind: 'polygon', points: [[8, 19], [62, 17], [61, 40], [7, 42]], fill: FOLDER_PALETTE.front, stroke: FOLDER_PALETTE.ink, width: 2 },
  { kind: 'line', points: [[11, 38], [57, 36]], stroke: FOLDER_PALETTE.frontLine, width: 2 },
  { kind: 'polygon', points: [[18, 23], [36, 22], [37, 28], [18, 29]], fill: FOLDER_PALETTE.label },
  { kind: 'line', points: [[21, 25], [30, 25]], stroke: FOLDER_PALETTE.labelLine, width: 1 },
];

/** One approved paper sheet of the contact scatter: the loose pages leave the folder at contact. */
export const FOLDER_PAPER = { width: 20, height: 15, fill: '#e8d2b1', blockedFill: '#ccb0a0', ink: '#6d4e42', line: '#aa8872' } as const;

/** The approved five-page burst of the contact, in arena pixels per second and gravity. */
export const FOLDER_PAPER_BURST = {
  velocity: [[-0.54, -0.44], [-0.17, -0.73], [0.31, -0.65], [0.57, -0.31], [-0.66, 0.22]] as const,
  gravity: 0.0013,
  seconds: 0.295,
} as const;

const DEG = Math.PI / 180;
const lerp = (from: number, to: number, u: number): number => from + (to - from) * u;
const ease = (u: number): number => u * u * (3 - 2 * u);

/**
 * The approved hand path while the folder is held: the windup carries it from
 * 109 to 138 arena pixels ahead and from 417 to the release height as the arm
 * extends, tilted from −17° to 7° and seen at the accepted 0.87 foreshortening.
 * All values are the specials-v1 preview's, in arena pixels ahead of the root.
 */
export function folderHeldPose(progress: number): { ahead: number; height: number; angle: number; foreshorten: number } {
  const u = Math.max(0, Math.min(1, progress));
  return { ahead: lerp(109, 138, ease(u)), height: lerp(417, 431, ease(u)), angle: (-17 + 24 * ease(u)) * DEG, foreshorten: .87 };
}

/**
 * The approved spin of the one forward pass: the folder tumbles about the
 * view axis while the vertical squash reads the turn about its own hinge. The
 * formulas are the specials-v1 preview's own, sampled by flight progress.
 */
export function folderSpin(progress: number): { angle: number; foreshorten: number } {
  const u = Math.max(0, Math.min(1, progress));
  return {
    angle: (-13 + 19 * Math.sin(5 * Math.PI * u)) * DEG,
    foreshorten: .39 + .61 * Math.abs(Math.cos(3.5 * Math.PI * u)),
  };
}
