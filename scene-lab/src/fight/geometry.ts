import { combatData } from './combat-data.ts';
import { moves as baselineMoves, workerAttacks, type MoveCatalog } from './moves.ts';
import { celAt, strikeAt, crouching, standing, deriveHurt, jabHurtByFrame, crossHurt, walkHurtByFrame, boxerHurtByPose, type Box } from './moves.ts';
import { boxerPose, jabFrame, crossFrame, idleFallbackStatePose, idleFallbackWalkDraw, registeredDraw, walkFrame, workerWalkFrame } from './boxer-animation.ts';
import { BOXER_BODY_JAB_GEOMETRY, boxerBodyJabPoseActive } from './matchup-calibration.ts';
import { FIGHTERS, fighterControlFamily, fighterGeometryFamily, type FighterRegistry } from './fighters.ts';
import { backToMarkDrawFacing } from './angelika-back-to-mark.ts';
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
  const geometryFamily = fighterGeometryFamily(character, fighters);
  if (geometryFamily === 'officer' || geometryFamily === 'storyDummy' || geometryFamily === 'animator' || geometryFamily === 'slider' || geometryFamily === 'grandma' || geometryFamily === 'bandit' || geometryFamily === 'angelika') return [];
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
export function fighterGeometry(f: Fighter, worker: boolean, catalog: MoveCatalog = baselineMoves, character: CharacterId = worker ? 'worker' : 'boxer', fighters: FighterRegistry = FIGHTERS, boxerBodyJab = false): Geometry {
  const family = drawFamily(character, fighters);
  const world = (b: Box): Box => ({
    left: f.x + (f.facing === 1 ? b.left : -b.right), right: f.x + (f.facing === 1 ? b.right : -b.left),
    bottom: f.y + b.bottom, top: f.y + b.top,
  });
  // The Officer's idle cels share one measured silhouette envelope; a live walk C cel
  // carries its own measured boxes, a live shot cel (#521, #522) its own per-key
  // envelope, the baton single (#654) its measured four-key envelope, the linked
  // return (#655) its own three-key envelope, the crouching uppercut (#675) its five
  // measured keys, the standing baton uppercut (#674) its five measured keys, the
  // light punches (#651) their measured five-cel set, the grounded sweep (#681),
  // the standing kicks (#678, #679) and the crouch punch (#677) their two-cel
  // sets. All use the registered anchor, scale and facing, and the same passive
  // reactions and ending keep the idle envelope. The baton is his only melee
  // strike; the shots carry no strike art, so their hit side stays empty. The
  // story dummy (#791, #860) rides the same registered path with its own two
  // measured envelopes: the rest pose and the dedicated taking-hit pose; the
  // dedicated fall and grounded drawings explicitly reuse the taking-hit
  // envelope so collision stays unchanged. The Animator
  // (#830, #832) rides it with its shared idle envelope, measured crouch, fall
  // and grounded state envelopes, and a per-cel upright-walk envelope. The
  // staged Slider (#944) rides it with its shared stance-A idle envelope, the
  // four measured walking cels and the measured crouch, both guards, hurt,
  // falling and grounded state envelopes. The staged Grandma (#1021) rides it
  // with its shared idle envelope, the four measured walking cels and the
  // measured crouch, both guards, hurt, falling and grounded state envelopes.
  // The staged Bandit (#1043) rides it with its shared idle envelope, the four
  // measured walking cels and the measured crouch, both guards, hurt, falling
  // and grounded state envelopes. The staged Angelika (#1092) rides it the same
  // way with its own shared idle envelope, measured walking cels and measured
  // state envelopes.
  // The family — declared in the descriptor registry — selects this resolver.
  // The Officer's registered poses (#722) resolve through one pose result:
  // the drawing (frame set and frame) and the measured contact geometry of
  // that same drawing come from a single registration, so the displayed
  // crouch, low guard, walk, stance and every launcher cel collide with their
  // own envelope. The registered walk C cel, the crouch A and low guard A
  // envelopes and every action's measured keys are read from the registration;
  // the high guard, the reactions and the summon explicitly keep the idle
  // envelope. An officer family without a registration (a test fixture with a
  // foreign walk set) keeps the former control-family fallback below.
  const registeredFamily = fighterGeometryFamily(character, fighters);
  if (registeredFamily === 'officer' || registeredFamily === 'storyDummy' || registeredFamily === 'animator' || registeredFamily === 'slider' || registeredFamily === 'grandma' || registeredFamily === 'bandit' || registeredFamily === 'angelika') {
    const registered = registeredDraw(character, f, 0, fighters, catalog);
    if (registered) {
      if (registered.category === 'angelikaBackToMark') {
        // Mark cels measure bands in source image space, so mirror them by the same canvas scaleX as the drawing.
        const mirror = backToMarkDrawFacing(registered.index, f.facing);
        const markWorld = (b: Box): Box => ({
          left: f.x + (mirror === 1 ? b.left : -b.right), right: f.x + (mirror === 1 ? b.right : -b.left),
          bottom: f.y + b.bottom, top: f.y + b.top,
        });
        return { hurt: registered.hurt.map(markWorld), hit: registered.hit.map(markWorld) };
      }
      return { hurt: registered.hurt.map(world), hit: registered.hit.map(world) };
    }
    const clip = f.action?.kind === 'shot' ? 'shot' as const
      : f.action?.kind === 'shotDown' ? 'shotDown' as const
      : f.action?.kind === 'folder' ? 'folder' as const
      : f.action?.kind === 'baton' ? 'baton' as const
      : f.action?.kind === 'batonReturn' ? 'batonReturn' as const
      : f.action?.kind === 'batonUpper' ? 'batonUpper' as const
      : f.action?.kind === 'batonUpperStand' ? 'batonUpperStand' as const
      : f.action?.kind === 'batonLunge' ? 'batonLunge' as const
      : f.action?.kind === 'lightLeft' ? 'lightLeft' as const
      : f.action?.kind === 'lightRight' ? 'lightRight' as const
      : f.action?.kind === 'animatorLightLeft' ? 'animatorLightLeft' as const
      : f.action?.kind === 'animatorLightRight' ? 'animatorLightRight' as const
      : f.action?.kind === 'animatorHighKick' ? 'animatorHighKick' as const
      : f.action?.kind === 'animatorClawPounce' ? 'animatorClawPounce' as const
      : f.action?.kind === 'animatorEdgeReturn' ? 'animatorEdgeReturn' as const
      : f.action?.kind === 'officerCrouchKick' ? 'officerCrouchKick' as const
      : f.action?.kind === 'officerSweep' ? 'officerSweep' as const
      : f.action?.kind === 'officerLeadKick' ? 'officerLeadKick' as const
      : f.action?.kind === 'officerRearKick' ? 'officerRearKick' as const
      : f.action?.kind === 'officerCrouchPunch' ? 'officerCrouchPunch' as const : null;
    const cel = clip ? celAt(clip, f.action!.time, catalog).cel : null;
    const clipHurt = clip && cel
      ? deriveHurt(clip, cel.pose) : null;
    const hit = f.action && cel && strikeAt(f.action.kind, f.action.time, catalog) >= 0 ? cel.hit : [];
    // The declared walk clip drives the drawing and its hurt boxes together
    // (#543): the measured walk C boxes apply while the live drawing comes
    // from the officer set's own walk cels, any other declared walk set keeps
    // the idle envelope. The position inside the clip's pose list — the same
    // registration the resolver drew — indexes the box table.
    const art = fighters.descriptor(character).art;
    const walk = idleFallbackWalkDraw(character, f, fighters);
    const walkBoxes = walk !== null && art.walk && (art.walk.set ?? art.spriteSet) === 'officer'
      ? combatData.geometry.officerWalk[art.walk.poses.indexOf(walk)] ?? combatData.geometry.officer
      : combatData.geometry.officer;
    // The grounded crouch and low guard draw their own declared state poses (#698):
    // those envelopes follow the displayed crouched silhouette, so the high baton
    // swing passes over the drawing instead of the standing torso. Any other live
    // state pose keeps the idle envelope, and a live action keeps its cel envelope.
    const state = idleFallbackStatePose(character, f, fighters);
    const stateBoxes = state === null ? null : combatData.geometry.officerStates[state] ?? null;
    return { hurt: (clipHurt ?? stateBoxes ?? walkBoxes).map(world), hit: hit.map(world) };
  }
  const cel = f.action ? celAt(f.action.kind, f.action.time, catalog).cel : null;
  const frame = family ? null : jabFrame(f, catalog);
  const step = family ? null : walkFrame(f, catalog);
  const workerStep = family ? workerWalkFrame(f) : null;
  const bodyJab = boxerBodyJab && character === 'boxer' && boxerBodyJabPoseActive(f, catalog);
  const hurt = f.reaction === 'down' && f.y === 0 ? [{ left: -105, bottom: 0, right: 105, top: 85 }]
    : f.reaction === 'getup' ? crouching
    : frame !== null ? jabHurtByFrame[frame]
    : crossFrame(f, catalog) !== null ? crossHurt
    : step !== null ? walkHurtByFrame[step]
    : workerStep !== null ? combatData.geometry.worker[workerStep] ?? standing
    : bodyJab ? BOXER_BODY_JAB_GEOMETRY.hurt
    : f.action?.kind === 'heavy' && cel?.pose === 12 ? boxerHurtByPose[boxerPose(f, catalog)] ?? cel.hurt
    : f.action?.kind === 'jab' && cel?.phase === 'recovery' && f.crouch ? crouching
    : cel?.hurt ?? (f.crouch ? crouching : standing);
  const hit = bodyJab ? BOXER_BODY_JAB_GEOMETRY.hit : cel?.hit ?? [];
  return { hurt: hurt.map(world), hit: (f.action && strikeAt(f.action.kind, f.action.time, catalog) >= 0 ? hit : []).map(world) };
}
