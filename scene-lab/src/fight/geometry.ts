import { combatData } from './combat-data.ts';
import { moves as baselineMoves, workerAttacks, type MoveCatalog } from './moves.ts';
import { celAt, strikeAt, crouching, standing, jabHurtByFrame, crossHurt, walkHurtByFrame, boxerHurtByPose, type Box } from './moves.ts';
import { boxerPose, jabFrame, crossFrame, officerWalkFrame, walkFrame, workerWalkFrame } from './boxer-animation.ts';
import { FIGHTERS, fighterControlFamily, fighterGeometryFamily, type FighterRegistry } from './fighters.ts';
import { officerShotBase, officerWalkBase } from './sprite-sets.ts';
import type { CharacterId, FighterView as Fighter } from './types.ts';
export type { Box } from './moves.ts';
export interface Geometry { hurt: Box[]; hit: Box[] }
export function overlaps(a: Box, b: Box): boolean {
  const epsilon = 1e-9;
  return a.left <= b.right + epsilon && a.right + epsilon >= b.left && a.bottom <= b.top + epsilon && a.top + epsilon >= b.bottom;
}
/** The pose-indexed art family a fighter draws its hurt and face geometry from; the `worker` flag only picks the default character. */
const drawFamily = (character: CharacterId, fighters: FighterRegistry): boolean => fighterControlFamily(character, fighters) === 'worker';
/**
 * Small semantic face zones of the current pose, in the same local convention and world mapping as the
 * hurt boxes they refine. A pose without an entry has no face: the clod then reads as a body hit instead
 * of inventing a face above the drawn figure. Hair, the back of the head and raised arms stay outside.
 */
export function fighterFaceZones(f: Fighter, worker: boolean, catalog: MoveCatalog = baselineMoves, character: CharacterId = worker ? 'worker' : 'boxer', fighters: FighterRegistry = FIGHTERS): Box[] {
  if (fighterGeometryFamily(character, fighters) === 'officer') return [];
  const family = drawFamily(character, fighters);
  const face = combatData.geometry.face;
  const cel = f.action ? celAt(f.action.kind, f.action.time, catalog).cel : null;
  const frame = family ? null : jabFrame(f, catalog), step = family ? null : walkFrame(f, catalog);
  const workerStep = family ? workerWalkFrame(f) : null;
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
  const family = drawFamily(character, fighters);
  const world = (b: Box): Box => ({
    left: f.x + (f.facing === 1 ? b.left : -b.right), right: f.x + (f.facing === 1 ? b.right : -b.left),
    bottom: f.y + b.bottom, top: f.y + b.top,
  });
  // The Officer's idle cels share one measured silhouette envelope; a live walk C cel
  // carries its own measured boxes, and a live shot B cel (#521) its own per-key
  // envelope. All use the registered anchor, scale and facing, and the same passive
  // reactions and ending keep the idle envelope. His shot carries no melee strike
  // art, so his strike side stays empty. The family — declared in the descriptor
  // registry — selects this resolver.
  if (fighterGeometryFamily(character, fighters) === 'officer') {
    const step = officerWalkFrame(f);
    const shot = f.action?.kind === 'shot'
      ? combatData.geometry.officerShot[celAt('shot', f.action.time, catalog).cel.pose - officerShotBase] : null;
    const boxes = shot ?? (step === null ? combatData.geometry.officer : combatData.geometry.officerWalk[step - officerWalkBase] ?? combatData.geometry.officer);
    return { hurt: boxes.map(world), hit: [] };
  }
  const cel = f.action ? celAt(f.action.kind, f.action.time, catalog).cel : null;
  const frame = family ? null : jabFrame(f, catalog);
  const step = family ? null : walkFrame(f, catalog);
  const workerStep = family ? workerWalkFrame(f) : null;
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
