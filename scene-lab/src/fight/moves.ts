import { combatData, freeze, OFFICER_ATTACK_IDS, RANGED_ATTACK_IDS, WORKER_ATTACK_IDS, type Attack } from './combat-data.ts';
export { freeze } from './combat-data.ts';
import { officerBatonBase, officerBatonReturnBase, officerBatonUpperBase, officerBatonUpperStandBase, officerShotBase, officerShotDownBase, poseLimit as fighterPoseLimit, spriteSets } from './sprite-sets.ts';
import type { DeepReadonly } from './types.ts';
export type { Attack } from './combat-data.ts';
export const workerAttacks: readonly Attack[] = WORKER_ATTACK_IDS;
export interface Box { left: number; bottom: number; right: number; top: number }
export type CelPhase = 'windup' | 'active' | 'settle' | 'recovery';
export interface Cel { phase: CelPhase; duration: number; pose: number; hurt: Box[]; hit: Box[] }
/** Ground slide of the worker thrust. Distances are arena pixels; the cel indices are the slide and the post-hit follow. */
export interface ThrustTravel { slide: number; follow: number; slideCel: number; followCel: number }
/** One cumulative forward offset per cel, in arena pixels; the shared controller travel reads it. */
export type MoveAdvance = readonly number[];
/** One continuous grounded root slide: the distance is spent across the named cels, in arena pixels. */
export interface MoveSlide { distance: number; cels: readonly number[] }
export interface Move { cels: Cel[]; readonly windup: number; readonly active: number; readonly recovery: number; readonly range: number; damage: number; level: 'high' | 'mid' | 'low' | 'overhead'; push: number; hitstun: number; stop: [number, number]; reaction: 'light' | 'heavy' | 'launch' | 'down'; lift: number; strikes?: Partial<Pick<Move, 'damage' | 'level' | 'push' | 'hitstun' | 'stop' | 'reaction' | 'lift'>>[]; travel?: ThrustTravel; advance?: MoveAdvance; slide?: MoveSlide }
export type EditableMoveCatalog = Record<Attack, Move>;
export type MoveCatalog = DeepReadonly<EditableMoveCatalog>;
export type MoveDefinition = DeepReadonly<Move>;
export type CelsSnapshot = Record<Attack, Cel[]>;
/** Limits shared by the cel editor and the move profile codec. */
export const celLimits = { minDuration: 1 / combatData.simulationHz, maxDuration: 2, minX: -600, maxX: 600, minY: 0, maxY: 800 } as const;
export function poseLimit(kind: Attack): number {
  // The Officer's moves own the officer set (or their separately registered clips);
  // the Boxer and Worker kinds keep their control family's pose set.
  if (OFFICER_ATTACK_IDS.includes(kind)) return spriteSets.officer.count - 1;
  return fighterPoseLimit(workerAttacks.includes(kind));
}
export function boxValid(b: Box): boolean {
  return [b.left, b.right, b.bottom, b.top].every(Number.isFinite) &&
    b.left >= celLimits.minX && b.right <= celLimits.maxX && b.bottom >= celLimits.minY && b.top <= celLimits.maxY &&
    b.left < b.right && b.bottom < b.top;
}
export function durationValid(value: number): boolean {
  return Number.isFinite(value) && value >= celLimits.minDuration && value <= celLimits.maxDuration;
}
export function poseValid(kind: Attack, value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= poseLimit(kind);
}
export const { standing, crouching } = combatData.geometry;
function sequence(cels: Cel[], data: Omit<Move, 'cels' | 'windup' | 'active' | 'recovery'>): Move {
  const sum = (from: number, to = cels.length) => cels.slice(from, to).reduce((n, c) => n + c.duration, 0);
  const first = () => cels.findIndex(c => c.phase === 'active'), last = () => cels.findLastIndex(c => c.phase === 'active');
  return { ...data, cels, get range() { return Math.max(0, ...cels.flatMap(c => c.hit.map(b => b.right))) + 65; },
    get windup() { return sum(0, first()); }, get active() { return sum(first(), last() + 1); }, get recovery() { return sum(last() + 1); } };
}
const initialMoves = Object.fromEntries(Object.entries(combatData.moves).map(([id, definition]) => {
  const data = structuredClone(definition) as Omit<Move, 'windup' | 'active' | 'recovery' | 'range'>;
  return [id, sequence(data.cels, { ...data, range: 0 })];
})) as EditableMoveCatalog;
export function risingHop(time: number, catalog: MoveCatalog = moves): number {
  const start = catalog.rising.cels[0].duration;
  const end = catalog.rising.cels.slice(0, -1).reduce((sum, c) => sum + c.duration, 0);
  if (time <= start || time >= end - 1e-9) return 0;
  const u = (time - start) / (end - start);
  return 48 * 4 * u * (1 - u);
}
export interface ThrustPlan {
  slide: number; follow: number;
  slideStart: number; slideEnd: number; followStart: number; followEnd: number;
  slideSpan: number; followSpan: number;
}
/** Windows of the worker thrust slide. A non-positive span yields no speed, never NaN. */
export function thrustPlan(move: DeepReadonly<Move> | Move): ThrustPlan | null {
  const travel = move.travel;
  if (!travel) return null;
  const cels = move.cels;
  const slideCel = cels[travel.slideCel], followCel = cels[travel.followCel];
  if (!slideCel || !followCel) return null;
  const start = (index: number) => cels.slice(0, index).reduce((sum, cel) => sum + cel.duration, 0);
  const slideStart = start(travel.slideCel), followStart = start(travel.followCel);
  const slideSpan = slideCel.duration, followSpan = followCel.duration;
  return {
    slide: travel.slide, follow: travel.follow,
    slideStart, slideEnd: slideStart + slideSpan, followStart, followEnd: followStart + followSpan,
    slideSpan, followSpan,
  };
}
export function heelSlideOffset(time: number, catalog: MoveCatalog = moves): number {
  const cels = catalog.heelSlide.cels, start = cels[0].duration, end = start + cels[1].duration;
  const ease = (from: number, to: number) => 1 - (1 - Math.max(0, Math.min(1, (time - from) / (to - from)))) ** 2;
  return 160 * ease(start, start + cels[1].duration * 5 / 12) + 60 * ease(start + cels[1].duration / 2, end);
}
/**
 * Cumulative sliding distance of a move at `time` (#734): one eased slide across
 * the declared cels, matching the approved preview's decelerating 1.37 curve.
 * The slide runs from the start of its first cel through the end of its last;
 * a move without a declared slide never travels.
 */
export function slideTravel(kind: Attack, time: number, catalog: MoveCatalog = moves): number {
  const slide = catalog[kind].slide;
  if (!slide) return 0;
  const cels = catalog[kind].cels;
  const start = cels.slice(0, slide.cels[0]!).reduce((sum, cel) => sum + cel.duration, 0);
  const end = cels.slice(0, slide.cels.at(-1)! + 1).reduce((sum, cel) => sum + cel.duration, 0);
  const span = end - start;
  if (!(span > 0)) return slide.distance;
  const progress = Math.max(0, Math.min(1, (time - start) / span));
  return slide.distance * (1 - (1 - progress) ** 1.37);
}
export const boxerHurtByPose = combatData.geometry.boxer;
const workerHurtByPose = combatData.geometry.worker;
function hurtForPose(kind: string, pose: number): readonly Box[] {
  // The shots' drawing keys are the Officer's approved clips (#521, #522): their
  // pose-derived hurt is the measured per-key envelope, so profile edits and
  // snapshot restores keep the same geometry the live resolver reads.
  if (kind === 'shot') return combatData.geometry.officerShot[pose - officerShotBase] ?? standing;
  // The down clip reuses B's draw and holster keys around its own aim key (#522),
  // so its pose-derived hurt resolves the same way: the down-aim envelope for the
  // aim key, B's measured envelopes for the shared keys.
  if (kind === 'shotDown') {
    return combatData.geometry.officerShotDown[pose - officerShotDownBase]
      ?? combatData.geometry.officerShot[pose - officerShotBase] ?? standing;
  }
  // The baton single (#654) draws its four approved keys from the officer set;
  // each cel has its own measured silhouette envelope. The linked return (#655)
  // continues with its own turn, second-contact and closing-stow envelopes.
  if (kind === 'baton') return combatData.geometry.officerBaton[pose - officerBatonBase] ?? standing;
  if (kind === 'batonReturn') return combatData.geometry.officerBatonReturn[pose - officerBatonReturnBase] ?? standing;
  // The crouching baton uppercut (#675) draws its four action keys and the
  // upright finish from the officer set, each with its own measured envelope.
  if (kind === 'batonUpper') return combatData.geometry.officerBatonUpper[pose - officerBatonUpperBase] ?? standing;
  // The standing baton uppercut (#674) draws its four action keys and the idle
  // stance it recovers into from the officer set, each with its own envelope.
  if (kind === 'batonUpperStand') return combatData.geometry.officerBatonUpperStand[pose - officerBatonUpperStandBase] ?? standing;
  // The closing baton lunge (#734) reuses four approved baton keys around its own
  // low slide key and its idle finish, so each drawn pose keeps the measured
  // envelope of the approved set it comes from.
  if (kind === 'batonLunge') {
    const envelope = pose === 27 ? combatData.geometry.officerBatonUpper[0]
      : pose === 24 ? combatData.geometry.officerBatonReturn[0]
      : pose === 1 ? combatData.geometry.officer
      : combatData.geometry.officerBaton[pose - officerBatonBase];
    return envelope ?? standing;
  }
  // The light punches (#651) draw the approved five-cel set; each pose carries
  // its own measured silhouette relative to that cel's registered anchor.
  if (kind === 'lightLeft' || kind === 'lightRight') return combatData.geometry.officerLight[pose] ?? standing;
  // The Case Closed folder throw (#733) reuses the approved windup, release and
  // recover keys of the same registered light set, so each drawn pose keeps its
  // measured envelope and the thrower's stance never changes set mid-clip.
  if (kind === 'folder') return combatData.geometry.officerLight[pose] ?? standing;
  // The crouch kick (#680), the grounded sweep (#681) and the standing lead
  // and rear kicks (#678, #679) draw their approved two-cel sets on the
  // shared registered origin; each pose carries its own measured envelope.
  if (kind === 'officerCrouchKick') return combatData.geometry.officerCrouchKick[pose] ?? standing;
  if (kind === 'officerSweep') return combatData.geometry.officerSweep[pose] ?? standing;
  if (kind === 'officerLeadKick') return combatData.geometry.officerLeadKick[pose] ?? standing;
  if (kind === 'officerRearKick') return combatData.geometry.officerRearKick[pose] ?? standing;
  // The crouch punch (#677) draws its own approved two-cel set on the shared
  // origin; each pose carries its measured crouched envelope.
  if (kind === 'officerCrouchPunch') return combatData.geometry.officerCrouchPunch[pose] ?? standing;
  const worker = workerAttacks.includes(kind as Attack);
  return (worker ? workerHurtByPose : boxerHurtByPose)[pose] ?? (!worker && pose === 5 ? crouching : standing);
}
export const jabHurtByFrame = combatData.geometry.jab;
export const crossHurt = combatData.geometry.cross;
export const walkHurtByFrame = combatData.geometry.walk;
export function strikeAt(kind: Attack, time: number, catalog: MoveCatalog = moves): number {
  if (catalog[kind].strikes) {
    const { cel, index } = celAt(kind, time, catalog);
    return cel.phase === 'active' ? catalog[kind].cels.slice(0, index).filter(c => c.phase === 'active').length : -1;
  }
  const m = catalog[kind], t = (time - m.windup) / m.active;
  if (t < -1e-9 || t >= 1 - 1e-9) return -1;
  if (kind !== 'spin') return 0;
  return t >= .15 - 1e-9 && t < .35 - 1e-9 ? 0 : t >= .65 - 1e-9 && t < .85 - 1e-9 ? 1 : -1;
}
export function strikeMove(kind: Attack, strike: number, catalog: MoveCatalog = moves): MoveDefinition {
  return { ...catalog[kind], ...catalog[kind].strikes?.[strike] };
}
/**
 * Action times at which each strike of the move can first connect under these cels:
 * one per hit-bearing active cel for a multi-strike move, the two `spin` windows,
 * the fixed shot release, or the first hit-bearing active cel of a single-strike move.
 * A move whose active art carries no hit box has no strike index.
 */
export function strikeStarts(kind: Attack, cels: readonly DeepReadonly<Cel>[]): number[] {
  const start = (index: number): number => cels.slice(0, index).reduce((sum, cel) => sum + cel.duration, 0);
  if (kind === 'shot') return [combatData.shot.release];
  if (kind === 'shotDown') return [combatData.shot.down.release];
  const active = cels.flatMap((cel, index) => cel.phase === 'active' ? [index] : []);
  if (!active.length) return [];
  const windup = start(active[0]!), span = start(active.at(-1)! + 1) - windup;
  if (kind === 'spin') return [windup + span * .15, windup + span * .65];
  if (moves[kind].strikes) return active.map(start);
  const first = active.find(index => cels[index]!.hit.length > 0);
  return first === undefined ? [] : [start(first)];
}
/**
 * Start of the last windup cel: the aimed drawing a Warmup story-CPU shot holds
 * (#712). A catalog whose windup already reaches the release has nothing to hold.
 */
export function shotAimPoseStart(kind: 'shot' | 'shotDown', catalog: MoveCatalog = moves): number {
  const release = kind === 'shot' ? combatData.shot.release : combatData.shot.down.release;
  let time = 0, start = 0;
  for (const cel of catalog[kind].cels) {
    if (cel.phase !== 'windup') break;
    start = time;
    time += cel.duration;
  }
  return start < release ? start : 0;
}
export function celAt(kind: Attack, time: number, catalog: MoveCatalog = moves): { cel: DeepReadonly<Cel>; index: number; elapsed: number } {
  const cels = catalog[kind].cels;
  let elapsed = Math.max(0, time);
  for (let i = 0; i < cels.length; i++) {
    if (elapsed < cels[i].duration - 1e-9 || i === cels.length - 1) return { cel: cels[i], index: i, elapsed };
    elapsed -= cels[i].duration;
  }
  throw new RangeError('Missing move cels');
}
const defaults = Object.fromEntries(Object.entries(initialMoves).map(([kind, m]) => [kind, structuredClone(m.cels)])) as Record<Attack, Cel[]>;
export function resetCels(catalog: EditableMoveCatalog): void {
  for (const kind of Object.keys(catalog) as Attack[]) catalog[kind].cels.splice(0, catalog[kind].cels.length, ...structuredClone(defaults[kind]));
}
export function editCel(kind: Attack, index: number, patch: Partial<Pick<Cel, 'duration' | 'pose' | 'hit'>>, catalog: EditableMoveCatalog): void {
  const cel = catalog[kind]?.cels[index];
  // A strike zone may only be patched on the active cel: melee keeps exactly one, a ranged move (#261) keeps none.
  const hitAllowed = (length: number): boolean => cel.phase === 'active' && (RANGED_ATTACK_IDS.includes(kind) ? length === 0 : length === 1);
  if (!cel || (patch.duration !== undefined && !durationValid(patch.duration)) ||
    (patch.pose !== undefined && !poseValid(kind, patch.pose)) ||
    (patch.hit !== undefined && (!hitAllowed(patch.hit.length) || !patch.hit.every(boxValid)))) {
    throw new RangeError('Недопустимые параметры фазы.');
  }
  Object.assign(cel, structuredClone(patch));
  if (patch.pose !== undefined) cel.hurt = structuredClone(hurtForPose(kind, patch.pose)) as Box[];
}
export function deriveHurt(kind: Attack, pose: number): Box[] {
  return structuredClone(hurtForPose(kind, pose)) as Box[];
}
export function snapshotCels(catalog: MoveCatalog = moves): CelsSnapshot {
  return Object.fromEntries(Object.entries(catalog).map(([kind, move]) => [kind, structuredClone(move.cels) as Cel[]])) as CelsSnapshot;
}
export function applyCels(snapshot: CelsSnapshot, catalog: EditableMoveCatalog): void {
  for (const kind of Object.keys(catalog) as Attack[]) {
    const cels = snapshot[kind];
    if (!cels) throw new RangeError(`Нет фаз приёма ${kind}.`);
    catalog[kind].cels.splice(0, catalog[kind].cels.length, ...structuredClone(cels));
  }
}

/** A private catalog preserves computed timing/range getters over its own cel arrays. */
export function createMoveCatalog(snapshot: CelsSnapshot = defaults): EditableMoveCatalog {
  return Object.fromEntries((Object.keys(moves) as Attack[]).map(kind => {
    const data = moves[kind];
    return [kind, sequence(structuredClone(snapshot[kind]), {
      damage: data.damage, level: data.level, push: data.push, hitstun: data.hitstun,
      stop: [...data.stop], reaction: data.reaction, lift: data.lift,
      ...(data.strikes ? { strikes: structuredClone(data.strikes) as Move['strikes'] } : {}),
      ...(data.travel ? { travel: { ...data.travel } } : {}),
      ...(data.advance ? { advance: [...data.advance] } : {}),
      ...(data.slide ? { slide: { distance: data.slide.distance, cels: [...data.slide.cels] } } : {}), range: data.range,
    })];
  })) as EditableMoveCatalog;
}
export const moves: MoveCatalog = freeze(initialMoves);
