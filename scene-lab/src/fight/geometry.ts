import { moves as baselineMoves, type MoveCatalog } from './moves.ts';
import { celAt, strikeAt, crouching, standing, jabHurtByFrame, crossHurt, walkHurtByFrame, boxerHurtByPose, type Box } from './moves.ts';
import { boxerPose, jabFrame, crossFrame, walkFrame } from './boxer-animation.ts';
import type { FighterView as Fighter } from './types.ts';
export type { Box } from './moves.ts';
export interface Geometry { hurt: Box[]; hit: Box[] }
export function overlaps(a: Box, b: Box): boolean {
  const epsilon = 1e-9;
  return a.left <= b.right + epsilon && a.right + epsilon >= b.left && a.bottom <= b.top + epsilon && a.top + epsilon >= b.bottom;
}
export function fighterGeometry(f: Fighter, catalog: MoveCatalog = baselineMoves): Geometry {
  const cel = f.action ? celAt(f.action.kind, f.action.time, catalog).cel : null;
  const frame = jabFrame(f, catalog);
  const step = walkFrame(f, catalog);
  const hurt = f.reaction === 'down' && f.y === 0 ? [{ left: -105, bottom: 0, right: 105, top: 85 }]
    : f.reaction === 'getup' ? crouching
    : frame !== null ? jabHurtByFrame[frame]
    : crossFrame(f, catalog) !== null ? crossHurt
    : step !== null ? walkHurtByFrame[step]
    : f.action?.kind === 'heavy' && cel?.pose === 12 ? boxerHurtByPose[boxerPose(f, catalog)] ?? cel.hurt
    : f.action?.kind === 'jab' && cel?.phase === 'recovery' && f.crouch ? crouching
    : cel?.hurt ?? (f.crouch ? crouching : standing);
  const world = (b: Box): Box => ({
    left: f.x + (f.facing === 1 ? b.left : -b.right), right: f.x + (f.facing === 1 ? b.right : -b.left),
    bottom: f.y + b.bottom, top: f.y + b.top,
  });
  return { hurt: hurt.map(world), hit: (f.action && strikeAt(f.action.kind, f.action.time, catalog) >= 0 ? cel?.hit ?? [] : []).map(world) };
}
