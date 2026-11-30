import type { DeepReadonly } from './types.ts';
export type Attack = 'jab' | 'cross' | 'heavy' | 'low' | 'upper' | 'poke' | 'sweep' | 'overhead' | 'thrust' | 'spin' | 'shove' | 'lowHigh' | 'long' | 'overhand' | 'backfist' | 'ram' | 'counter' | 'rising' | 'leadKick' | 'rearKick' | 'doublePiston' | 'heelSlide' | 'crouchKick' | 'crouchSweep';
export const workerAttacks: Attack[] = ['poke', 'sweep', 'overhead', 'thrust', 'spin', 'shove', 'lowHigh'];
export interface Box { left: number; bottom: number; right: number; top: number }
export type CelPhase = 'windup' | 'active' | 'settle' | 'recovery';
export interface Cel { phase: CelPhase; duration: number; pose: number; hurt: Box[]; hit: Box[] }
export interface Move { cels: Cel[]; readonly windup: number; readonly active: number; readonly recovery: number; readonly range: number; damage: number; level: 'high' | 'mid' | 'low' | 'overhead'; push: number; hitstun: number; stop: [number, number]; reaction: 'light' | 'heavy' | 'launch' | 'down'; lift: number; strikes?: Partial<Pick<Move, 'damage' | 'level' | 'push' | 'hitstun' | 'stop' | 'reaction' | 'lift'>>[] }
export type EditableMoveCatalog = Record<Attack, Move>;
export type MoveCatalog = DeepReadonly<EditableMoveCatalog>;
export type MoveDefinition = DeepReadonly<Move>;
export type CelsSnapshot = Record<Attack, Cel[]>;
/** Limits shared by the cel editor and the move profile codec. */
export const celLimits = { minDuration: 1 / 120, maxDuration: 2, minX: -600, maxX: 600, minY: 0, maxY: 800 } as const;
export function poseLimit(kind: Attack): number {
  return workerAttacks.includes(kind) ? 12 : 27;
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
const box = (left: number, bottom: number, right: number, top: number): Box => ({ left, bottom, right, top });
export const standing = [box(-65, 0, 65, 180), box(-65, 180, 65, 450), box(-45, 450, 50, 570)];
export const crouching = [box(-65, 0, 65, 155), box(-55, 155, 75, 265)];
function move(timing: number[], poses: number[], height: number[], low: boolean, data: Omit<Move, 'cels' | 'windup' | 'active' | 'recovery'>): Move {
  const phases: CelPhase[] = ['windup', 'active', 'settle', 'recovery'];
  const cels = phases.map((phase, i): Cel => ({ phase, duration: timing[i], pose: poses[i], hurt: structuredClone(low ? crouching : standing), hit: [] }));
  cels[1].hit.push(box(55, height[0], data.range - 65, height[1]));
  return sequence(cels, data);
}
function sequence(cels: Cel[], data: Omit<Move, 'cels' | 'windup' | 'active' | 'recovery'>): Move {
  const sum = (from: number, to = cels.length) => cels.slice(from, to).reduce((n, c) => n + c.duration, 0);
  const first = () => cels.findIndex(c => c.phase === 'active'), last = () => cels.findLastIndex(c => c.phase === 'active');
  return { ...data, cels, get range() { return Math.max(0, ...cels.flatMap(c => c.hit.map(b => b.right))) + 65; },
    get windup() { return sum(0, first()); }, get active() { return sum(first(), last() + 1); }, get recovery() { return sum(last() + 1); } };
}
function cel(phase: CelPhase, duration: number, pose: number, hit: Box[] = []): Cel {
  return { phase, duration, pose, hit, hurt: structuredClone(standing) };
}
const initialMoves: EditableMoveCatalog = {
  jab: move([.08, .08, .08, .10], [0, 2, 0, 0], [420, 493], false, { range: 338, damage: 8, level: 'mid', push: 18, hitstun: .32, stop: [.04, .065], reaction: 'light', lift: 0 }),
  cross: move([.11, .12, .08, .12], [0, 3, 0, 0], [397, 469], false, { range: 310, damage: 9, level: 'mid', push: 22, hitstun: .32, stop: [.04, .065], reaction: 'light', lift: 0 }),
  heavy: move([.25, .12, .09, .19], [0, 12, 0, 0], [397, 525], false, { range: 243, damage: 20, level: 'mid', push: 60, hitstun: .42, stop: [.065, .09], reaction: 'heavy', lift: 0 }),
  low: move([.17, .1, .09, .15], [5, 8, 5, 5], [153, 223], true, { range: 403, damage: 10, level: 'low', push: 25, hitstun: .38, stop: [.04, .065], reaction: 'light', lift: 0 }),
  upper: move([.2, .12, .09, 0.31], [5, 9, 9, 0], [210, 548], true, { range: 288, damage: 23, level: 'overhead', push: 160, hitstun: .6, stop: [.07, .10], reaction: 'launch', lift: 620 }),
  leadKick: move([.08, .12, .04, .20], [16, 17, 16, 0], [285, 420], false, { range: 283, damage: 14, level: 'mid', push: 45, hitstun: .34, stop: [.045, .07], reaction: 'heavy', lift: 0 }),
  rearKick: move([.08, .12, .04, .32], [18, 19, 18, 0], [280, 418], false, { range: 431, damage: 20, level: 'mid', push: 95, hitstun: .42, stop: [.065, .09], reaction: 'heavy', lift: 0 }),
  crouchKick: move([.08, .12, .04, .20], [21, 22, 21, 5], [60, 170], true,
    { range: 321, damage: 12, level: 'low', push: 35, hitstun: .34, stop: [.045, .07], reaction: 'light', lift: 0 }),
  crouchSweep: sequence([
    cel('windup', .05, 23), cel('windup', .06, 26), cel('windup', .04, 27),
    cel('active', .10, 24, [box(55, 5, 379, 95)]), cel('settle', .06, 23), cel('recovery', .31, 5),
  ], { range: 444, damage: 17, level: 'low', push: 65, hitstun: .65, stop: [.055, .085], reaction: 'down', lift: 0 }),
  doublePiston: sequence([
    cel('windup', .08, 16), cel('active', .12, 17, [box(55, 285, 218, 420)]),
    cel('settle', .04, 16), cel('settle', .04, 0), cel('settle', .08, 18),
    cel('active', .16, 19, [box(55, 280, 366, 418)]), cel('settle', .04, 18), cel('recovery', .28, 0),
  ], { range: 431, damage: 10, level: 'mid', push: 120, hitstun: .42, stop: [.045, .07], reaction: 'heavy', lift: 0,
    strikes: [{}, { damage: 18, push: 180, hitstun: .5, stop: [.065, .09] }] }),
  heelSlide: move([.08, .48, .16, .30], [5, 20, 5, 0], [0, 104], true,
    { range: 397, damage: 19, level: 'low', push: 110, hitstun: .85, stop: [.055, .085], reaction: 'down', lift: 300 }),
  rising: sequence([
    cel('windup', .04, 0), cel('windup', .04, 14), cel('active', .14, 15, [box(55, 400, 175, 540)]),
    cel('settle', .02, 14), cel('recovery', .30, 0),
  ], { range: 240, damage: 23, level: 'high', push: 160, hitstun: .6, stop: [.07, .10], reaction: 'launch', lift: 620 }),
  long: move([.23, .09, .1, .27], [0, 2, 0, 0], [435, 493], false, { range: 338, damage: 14, level: 'mid', push: 45, hitstun: .36, stop: [.05, .075], reaction: 'heavy', lift: 0 }),
  overhand: move([.38, .12, .12, .34], [4, 3, 0, 0], [205, 490], false, { range: 310, damage: 22, level: 'overhead', push: 45, hitstun: .65, stop: [.075, .10], reaction: 'down', lift: 0 }),
  backfist: move([.2, .1, .1, .32], [0, 3, 0, 0], [397, 469], false, { range: 310, damage: 18, level: 'high', push: 85, hitstun: .4, stop: [.065, .09], reaction: 'heavy', lift: 0 }),
  ram: sequence([
    cel('windup', .04, 0), cel('active', .32, 2, [box(55, 420, 273, 493)]),
    cel('settle', .06, 2), cel('settle', .04, 0), cel('active', .12, 3, [box(55, 397, 251, 469)]),
    cel('settle', .12, 3), cel('recovery', .26, 0),
  ], { range: 338, damage: 10, level: 'mid', push: 0, hitstun: .38, stop: [.02, .03], reaction: 'light', lift: 0,
    strikes: [{}, { damage: 18, push: 150, hitstun: .85, stop: [.065, .09], reaction: 'down', lift: 300 }] }),
  counter: sequence([
    cel('windup', .1, 0), cel('windup', .2, 0), cel('windup', .02, 3),
    cel('active', .08, 3, [box(55, 397, 245, 469)]), cel('settle', .02, 3), cel('settle', .04, 0),
    cel('settle', .02, 12), cel('active', .12, 12, [box(55, 397, 178, 525)]),
    cel('settle', .06, 12), cel('recovery', .24, 0),
  ], { range: 310, damage: 9, level: 'mid', push: 10, hitstun: .38, stop: [.025, .04], reaction: 'light', lift: 0,
    strikes: [{}, { damage: 16, push: 24, hitstun: .38, stop: [.045, .06], reaction: 'heavy' }] }),
  poke: move([.22, .12, .09, .21], [1, 2, 2, 7], [330, 410], false, { range: 320, damage: 12, level: 'high', push: 38, hitstun: .36, stop: [.045, .07], reaction: 'light', lift: 0 }),
  sweep: move([.5, .14, .09, .37], [7, 9, 9, 7], [0, 65], false, { range: 497, damage: 17, level: 'low', push: 65, hitstun: .65, stop: [.055, .085], reaction: 'down', lift: 0 }),
  thrust: move([.42, .13, .12, .65], [1, 2, 2, 7], [290, 420], false, { range: 340, damage: 14, level: 'mid', push: 55, hitstun: .38, stop: [.05, .075], reaction: 'heavy', lift: 0 }),
  spin: move([.65, .9, .16, .65], [3, 4, 1, 7], [125, 400], false, { range: 320, damage: 16, level: 'mid', push: 35, hitstun: .25, stop: [.035, .055], reaction: 'light', lift: 0 }),
  overhead: move([.6, .12, .09, .41], [3, 8, 8, 7], [0, 490], false, { range: 421, damage: 22, level: 'overhead', push: 65, hitstun: .5, stop: [.075, .1], reaction: 'heavy', lift: 0 }),
  shove: move([.24, .16, .08, .20], [5, 12, 5, 0], [230, 440], false,
    { range: 215, damage: 8, level: 'mid', push: 200, hitstun: .38, stop: [.065, .08], reaction: 'heavy', lift: 0 }),
  lowHigh: sequence([
    cel('windup', .32, 7), cel('active', .16, 9, [box(55, 0, 432, 65)]),
    cel('settle', .08, 7), cel('windup', .28, 3), cel('active', .16, 8, [box(55, 0, 356, 490)]),
    cel('settle', .16, 7), cel('recovery', .28, 0),
  ], { range: 497, damage: 8, level: 'low', push: 12, hitstun: .26, stop: [.04, .06], reaction: 'light', lift: 0,
    strikes: [{}, { damage: 16, level: 'overhead', push: 75, hitstun: .45, stop: [.065, .085], reaction: 'heavy' }] }),
};
export function risingHop(time: number, catalog: MoveCatalog = moves): number {
  const start = catalog.rising.cels[0].duration;
  const end = catalog.rising.cels.slice(0, -1).reduce((sum, c) => sum + c.duration, 0);
  if (time <= start || time >= end - 1e-9) return 0;
  const u = (time - start) / (end - start);
  return 48 * 4 * u * (1 - u);
}
export function heelSlideOffset(time: number, catalog: MoveCatalog = moves): number {
  const cels = catalog.heelSlide.cels, start = cels[0].duration, end = start + cels[1].duration;
  const ease = (from: number, to: number) => 1 - (1 - Math.max(0, Math.min(1, (time - from) / (to - from)))) ** 2;
  return 160 * ease(start, start + cels[1].duration * 5 / 12) + 60 * ease(start + cels[1].duration / 2, end);
}
export const boxerHurtByPose: Partial<Record<number, Box[]>> = {
  25: crouching,
  2: [box(-175, 0, -55, 220), box(45, 0, 170, 220), box(-80, 180, 55, 455), box(-10, 480, 60, 565), box(35, 430, 240, 480)],
  3: [box(-65, 0, 90, 180), box(-60, 180, 90, 450), box(15, 465, 95, 550), box(45, 410, 215, 450)],
  8: [box(-100, 0, 80, 110), box(-100, 100, 50, 275), box(20, 285, 100, 355), box(50, 160, 305, 210)],
  9: [box(-100, 0, 100, 150), box(-80, 170, 60, 345), box(-25, 345, 60, 480), box(40, 430, 190, 520)],
  12: [box(-245, 0, -120, 250), box(-50, 0, 145, 270), box(-160, 260, 50, 480), box(-100, 470, 10, 585), box(-100, 385, -20, 480), box(0, 435, 130, 525)],
  14: [box(-185, 0, -40, 270), box(-20, 0, 140, 270), box(-88, 270, 28, 480), box(-50, 470, 55, 585), box(15, 430, 60, 480), box(-10, 380, 75, 445), box(60, 400, 125, 520)],
  15: [box(-185, 0, -40, 270), box(-20, 0, 140, 270), box(-95, 270, 20, 480), box(-70, 470, 35, 585), box(0, 440, 55, 490), box(-10, 395, 75, 455), box(55, 415, 120, 540)],
  16: [box(-195, 5, -90, 260), box(-160, 250, -75, 355), box(-190, 350, -65, 510), box(-120, 510, -30, 620), box(-110, 390, 20, 515), box(-95, 300, 60, 400), box(-30, 190, 55, 300)],
  17: [box(-195, 5, -100, 270), box(-150, 270, -75, 360), box(-245, 345, -95, 505), box(-215, 505, -120, 610), box(-175, 365, -65, 510), box(-115, 320, 70, 395), box(60, 300, 190, 405)],
  18: [box(30, 15, 130, 225), box(5, 225, 100, 330), box(-45, 350, 65, 510), box(10, 510, 100, 610), box(30, 365, 150, 510), box(35, 300, 185, 400), box(100, 190, 165, 315)],
  19: [box(30, 15, 130, 225), box(5, 225, 100, 330), box(-50, 350, 65, 510), box(0, 510, 95, 610), box(30, 365, 145, 510), box(40, 300, 220, 370), box(205, 290, 335, 400)],
  21: [box(-155, 0, -55, 155), box(-140, 150, 30, 305), box(-40, 300, 60, 420), box(0, 65, 100, 190)],
  22: [box(-165, 0, -60, 150), box(-145, 145, 15, 300), box(-45, 290, 60, 415), box(-30, 65, 170, 160), box(170, 65, 240, 170)],
  23: [box(-65, 0, 155, 140), box(-60, 100, 135, 230), box(35, 225, 120, 335), box(-85, 0, -30, 155)],
  24: [box(-40, 0, 155, 130), box(-35, 100, 130, 230), box(35, 225, 130, 335), box(-85, 0, -30, 155), box(90, 15, 300, 105), box(300, 10, 365, 95)],
  26: [box(-195, 0, -85, 100), box(-80, 0, 120, 140), box(-150, 130, 75, 270), box(-35, 265, 70, 360), box(-85, 0, -30, 155)],
  27: [box(-430, 0, -330, 115), box(-340, 40, -100, 150), box(-130, 0, 45, 160), box(-230, 150, -30, 280), box(-165, 270, -65, 360), box(-45, 0, 45, 170)],
  20: [box(-190, 0, -95, 130), box(-115, 55, 60, 200), box(-85, 200, 25, 300), box(0, 100, 65, 210), box(-95, 0, 105, 85), box(80, 5, 300, 95)],
  13: [box(-255, 0, -120, 250), box(-50, 0, 145, 270), box(-145, 260, 40, 480), box(-90, 470, 25, 585), box(-55, 355, 55, 475), box(0, 440, 145, 515)],
};
const workerHurtByPose: Partial<Record<number, Box[]>> = {
  12: [box(-105, 0, 100, 165), box(-70, 160, 65, 385), box(-10, 385, 65, 520), box(45, 285, 130, 420)],
  2: [...standing, box(55, 335, 165, 400)],
  4: [box(-65, 0, 65, 180), box(-60, 180, 85, 405), box(-40, 405, 65, 480)],
  7: [box(-70, 0, 80, 150), box(-35, 140, 70, 340), box(45, 340, 110, 425)],
  8: [box(-65, 0, 65, 180), box(80, 0, 170, 180), box(-40, 180, 140, 380), box(105, 380, 175, 455)],
  9: [box(-140, 0, 120, 135), box(-20, 135, 185, 270), box(175, 270, 245, 335)],
};
function hurtForPose(kind: string, pose: number): Box[] {
  const worker = workerAttacks.includes(kind as Attack);
  return (worker ? workerHurtByPose : boxerHurtByPose)[pose] ?? (!worker && pose === 5 ? crouching : standing);
}
for (const [kind, m] of Object.entries(initialMoves)) {
  for (const cel of m.cels) {
    cel.hurt = structuredClone(hurtForPose(kind, cel.pose));
  }
}
export const jabHurtByFrame: Box[][] = [
  [203.33, 122.58, 256.13, 156.01, 103.97, 184.45],
  [201.6, 124.75, 251.09, 161.82, 106.74, 164.22],
].map(([sx, sy, ex, ey, wy, tip]) => {
  const shoulder = [(sx - 164) * 1.19, (495 - sy) * 1.19];
  const elbow = [(ex - 164) * 1.19, (495 - ey) * 1.19];
  const wristY = (495 - wy) * 1.19;
  return [
    box(-175, 0, -25, 220), box(15, 0, 120, 225), box(-100, 220, 45, 450), box(-30, 470, 52, 575),
    box(35, 385, 95, 465),
    box(shoulder[0] - 10, Math.min(shoulder[1], elbow[1]) - 10, elbow[0] + 10, Math.max(shoulder[1], elbow[1]) + 10),
    box(elbow[0] - 10, Math.min(elbow[1], wristY) - 10, tip - 12, Math.max(elbow[1], wristY) + 14),
  ];
});
export const crossHurt = [
  box(-175, 0, -25, 220), box(15, 0, 120, 225), box(-110, 220, 40, 450), box(-35, 465, 65, 585),
  box(20, 345, 85, 405), box(-80, 385, 5, 460), box(-35, 390, 125, 470),
];
export const walkHurtByFrame: Box[][] = [
  [0, 0, 0, 0], [33.5, 4.76, 7.14, 0], [67, 9.52, 0, 0], [33.5, 4.76, 0, 5.95],
].map(([spread, drop, frontLift, rearLift]) => [
  box(-175 - spread, rearLift, -25 - spread / 2, 220 - drop / 2),
  box(15 + spread / 2, frontLift, 120 + spread, 225 - drop / 2),
  box(-65, 180 - drop, 65, 450 - drop), box(-45, 450 - drop, 50, 570 - drop),
]);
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
  if (!cel || (patch.duration !== undefined && !durationValid(patch.duration)) ||
    (patch.pose !== undefined && !poseValid(kind, patch.pose)) ||
    (patch.hit !== undefined && (cel.phase !== 'active' || patch.hit.length !== 1 || !patch.hit.every(boxValid)))) {
    throw new RangeError('Недопустимые параметры фазы.');
  }
  Object.assign(cel, structuredClone(patch));
  if (patch.pose !== undefined) cel.hurt = structuredClone(hurtForPose(kind, patch.pose));
}
export function deriveHurt(kind: Attack, pose: number): Box[] {
  return structuredClone(hurtForPose(kind, pose));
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
      ...(data.strikes ? { strikes: structuredClone(data.strikes) as Move['strikes'] } : {}), range: data.range,
    })];
  })) as EditableMoveCatalog;
}
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
export const moves: MoveCatalog = freeze(initialMoves);
