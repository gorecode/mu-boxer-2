import { combatData } from './combat-data.ts';
import { moves as baselineMoves, workerAttacks, type MoveCatalog } from './moves.ts';
import { celAt, strikeAt, crouching, standing, jabHurtByFrame, crossHurt, walkHurtByFrame, boxerHurtByPose, type Box } from './moves.ts';
import { boxerPose, jabFrame, crossFrame, walkFrame, workerWalkFrame } from './boxer-animation.ts';
import { FIGHTERS, fighterGeometryFamily, type FighterRegistry } from './fighters.ts';
import type { CharacterId, FighterView as Fighter } from './types.ts';
export type { Box } from './moves.ts';
export interface Geometry { hurt: Box[]; hit: Box[] }
export function overlaps(a: Box, b: Box): boolean {
  const epsilon = 1e-9;
  return a.left <= b.right + epsilon && a.right + epsilon >= b.left && a.bottom <= b.top + epsilon && a.top + epsilon >= b.bottom;
}
/**
 * Small semantic face zones of the current pose, in the same local convention and world mapping as the
 * hurt boxes they refine. A pose without an entry has no face: the clod then reads as a body hit instead
 * of inventing a face above the drawn figure. Hair, the back of the head and raised arms stay outside.
 */
export function fighterFaceZones(f: Fighter, worker: boolean, catalog: MoveCatalog = baselineMoves, character: CharacterId = worker ? 'worker' : 'boxer', fighters: FighterRegistry = FIGHTERS): Box[] {
  if (fighterGeometryFamily(character, fighters) === 'officer') return [];
  const face = combatData.geometry.face;
  const cel = f.action ? celAt(f.action.kind, f.action.time, catalog).cel : null;
  const frame = worker ? null : jabFrame(f, catalog), step = worker ? null : walkFrame(f, catalog);
  const workerStep = worker ? workerWalkFrame(f) : null;
  const local = f.reaction === 'down' ? []
    : f.reaction === 'getup' ? face.crouching
    : frame !== null ? face.jab[frame]
    : crossFrame(f, catalog) !== null ? face.cross
    : step !== null ? face.walk[step]
    : workerStep !== null ? face.worker[workerStep] ?? []
    : f.action?.kind === 'heavy' && cel?.pose === 12 ? face.boxer[boxerPose(f, catalog)] ?? []
    : f.action?.kind === 'jab' && cel?.phase === 'recovery' && f.crouch ? face.crouching
    : cel ? (workerAttacks.includes(f.action!.kind) ? face.worker[cel.pose] : face.boxer[cel.pose]) ?? []
    : f.crouch ? face.crouching : face.standing;
  const world = (b: Box): Box => ({
    left: f.x + (f.facing === 1 ? b.left : -b.right), right: f.x + (f.facing === 1 ? b.right : -b.left),
    bottom: f.y + b.bottom, top: f.y + b.top,
  });
  return local.map(world);
}
export function fighterGeometry(f: Fighter, worker: boolean, catalog: MoveCatalog = baselineMoves, character: CharacterId = worker ? 'worker' : 'boxer', fighters: FighterRegistry = FIGHTERS): Geometry {
  const world = (b: Box): Box => ({
    left: f.x + (f.facing === 1 ? b.left : -b.right), right: f.x + (f.facing === 1 ? b.right : -b.left),
    bottom: f.y + b.bottom, top: f.y + b.top,
  });
  // A static-envelope family (the Officer's approved idle cels never change pose): one measured
  // silhouette envelope stays the hurt geometry through passive reactions and the ending. The
  // family owns no hit art or voluntary move, so its strike side is always empty.
  if (fighterGeometryFamily(character, fighters) === 'officer') return { hurt: combatData.geometry.officer.map(world), hit: [] };
  const cel = f.action ? celAt(f.action.kind, f.action.time, catalog).cel : null;
  const frame = worker ? null : jabFrame(f, catalog);
  const step = worker ? null : walkFrame(f, catalog);
  const workerStep = worker ? workerWalkFrame(f) : null;
  const hurt = f.reaction === 'down' && f.y === 0 ? [{ left: -105, bottom: 0, right: 105, top: 85 }]
    : f.reaction === 'getup' ? crouching
    : frame !== null ? jabHurtByFrame[frame]
    : crossFrame(f, catalog) !== null ? crossHurt
    : step !== null ? walkHurtByFrame[step]
    : workerStep !== null ? combatData.geometry.worker[workerStep] ?? standing
    : f.action?.kind === 'heavy' && cel?.pose === 12 ? boxerHurtByPose[boxerPose(f, catalog)] ?? cel.hurt
    : f.action?.kind === 'jab' && cel?.phase === 'recovery' && f.crouch ? crouching
    : cel?.hurt ?? (f.crouch ? crouching : standing);
  return { hurt: hurt.map(world), hit: (f.action && strikeAt(f.action.kind, f.action.time, catalog) >= 0 ? cel?.hit ?? [] : []).map(world) };
}
