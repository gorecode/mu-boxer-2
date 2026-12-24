import { combatData, freeze, ANIMATOR_ATTACK_IDS, ANGELIKA_ATTACK_IDS, BANDIT_ATTACK_IDS, GRANDMA_ATTACK_IDS, OFFICER_ATTACK_IDS, RANGED_ATTACK_IDS, SLIDER_ATTACK_IDS, sliderClipPoseLimit, WORKER_ATTACK_IDS, type Attack, type HopTuning, type KneeJumpTuning, type PounceTuning } from './combat-data.ts';
export { freeze } from './combat-data.ts';
import { animatorClipPoseLimit, angelikaClipPoseLimit, banditClipPoseLimit, grandmaClipPoseLimit, officerClipPoseLimit, poseLimit as fighterPoseLimit } from './sprite-sets.ts';
import { ANIMATOR_POSE_REGISTRATION, ANGELIKA_POSE_REGISTRATION, BANDIT_POSE_REGISTRATION, GRANDMA_POSE_REGISTRATION, OFFICER_POSE_REGISTRATION, SLIDER_POSE_REGISTRATION, officerPoseContact, poseContactBoxes, registeredClipPose } from './pose-registration.ts';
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
export type RecoveryOutcome = 'hit' | 'block' | 'miss';
/** Optional outcome-dependent recovery tails, in seconds on top of the authored clip. */
export interface RecoveryExtensions { hit?: number; block?: number; miss?: number }
export type { HopTuning, PounceTuning } from './combat-data.ts';
export type { KneeJumpTuning } from './combat-data.ts';
export interface Move { cels: Cel[]; readonly windup: number; readonly active: number; readonly recovery: number; readonly range: number; damage: number; level: 'high' | 'mid' | 'low' | 'overhead'; push: number; guardPush?: number; hitstun: number; stop: [number, number]; reaction: 'light' | 'heavy' | 'launch' | 'down'; lift: number; recoveryExtensions?: RecoveryExtensions; strikes?: Partial<Pick<Move, 'damage' | 'level' | 'push' | 'hitstun' | 'stop' | 'reaction' | 'lift'>>[]; pounce?: PounceTuning; hop?: HopTuning; kneeJump?: KneeJumpTuning; travel?: ThrustTravel; advance?: MoveAdvance; slide?: MoveSlide }
export type EditableMoveCatalog = Record<Attack, Move>;
export type MoveCatalog = DeepReadonly<EditableMoveCatalog>;
export type MoveDefinition = DeepReadonly<Move>;
export type CelsSnapshot = Record<Attack, Cel[]>;
/** Limits shared by the cel editor and the move profile codec. */
export const celLimits = { minDuration: 1 / combatData.simulationHz, maxDuration: 2, minX: -650, maxX: 650, minY: 0, maxY: 800 } as const;
export function poseLimit(kind: Attack): number {
  // The Officer's move owns the frame set its clip was registered in (#722): the
  // base officer set for the shots, the baton pair, both uppercuts and the
  // lunge, a separately registered two- or five-cel set for the lights, the
  // folder, the kicks, the sweep and the crouch punch. An Animator move owns
  // its registered clip: the base set for the claw swipes and crouching kick
  // (#842), the separately registered five-cel high-kick set (#849), the
  // registered four-cel claw-pounce set (#886/#887), the registered six-cel
  // brick-pocket set (#890) or the registered five-cel edge-return set
  // (#895). A pose
  // beyond that set can never draw, so it is
  // refused by the editor/profile validators.
  if (OFFICER_ATTACK_IDS.includes(kind)) return officerClipPoseLimit(kind);
  if (ANIMATOR_ATTACK_IDS.includes(kind)) return animatorClipPoseLimit(kind);
  if (SLIDER_ATTACK_IDS.includes(kind)) return sliderClipPoseLimit(kind);
  if (GRANDMA_ATTACK_IDS.includes(kind)) return grandmaClipPoseLimit(kind);
  if (BANDIT_ATTACK_IDS.includes(kind)) return banditClipPoseLimit(kind);
  if (ANGELIKA_ATTACK_IDS.includes(kind)) return angelikaClipPoseLimit(kind);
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
export { recoveryExtensionLimit } from './combat-data.ts';
/** The branch selected by a resolved contact; an unconnected action uses the no-contact tail. */
export function recoveryOutcome(result: 'hit' | 'block' | null | undefined): RecoveryOutcome {
  return result === 'hit' ? 'hit' : result === 'block' ? 'block' : 'miss';
}
export function recoveryExtension(
  extensions: { readonly hit?: number; readonly block?: number; readonly miss?: number } | undefined,
  result: 'hit' | 'block' | null | undefined,
): number {
  return extensions?.[recoveryOutcome(result)] ?? 0;
}
/** The one live action lifetime: the authored clip plus the tail its resolved outcome selects. */
export function actionDeadline(move: DeepReadonly<Move> | Move, result: 'hit' | 'block' | null | undefined): number {
  return move.windup + move.active + move.recovery + recoveryExtension(move.recoveryExtensions, result);
}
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
/** Flight timing of the Animator's diagonal pounce: the first active cel is the airborne arc. */
export interface PouncePlan { start: number; duration: number; distance: number; height: number }
export function pouncePlan(move: DeepReadonly<Move> | Move): PouncePlan | null {
  if (!move.pounce) return null;
  const first = move.cels.findIndex(cel => cel.phase === 'active');
  if (first < 0) return null;
  return { start: move.windup, duration: move.cels[first]!.duration, distance: move.pounce.distance, height: move.pounce.height };
}
export function pounceProgress(time: number, move: DeepReadonly<Move> | Move): number {
  const plan = pouncePlan(move);
  if (!plan) return 0;
  if (!(plan.duration > 0)) return time >= plan.start ? 1 : 0;
  return Math.max(0, Math.min(1, (time - plan.start) / plan.duration));
}
export function pounceHeight(time: number, catalog: MoveCatalog = moves): number {
  const move = catalog.animatorClawPounce;
  if (!move) return 0;
  const plan = pouncePlan(move);
  if (!plan) return 0;
  const u = pounceProgress(time, move);
  return plan.height * 4 * u * (1 - u);
}
export function pounceTravel(time: number, catalog: MoveCatalog = moves): number {
  const move = catalog.animatorClawPounce;
  if (!move) return 0;
  const plan = pouncePlan(move);
  return plan ? plan.distance * pounceProgress(time, move) : 0;
}
/**
 * Flight timing of the Animator's forward hop (#885): the grounded windup cel
 * compresses the body, then one parabola carries it through both alternating
 * kick windows and the return until the final grounded landing cel begins.
 * The hop starts at the end of the windup and ends when the landing cel opens.
 */
export interface HopPlan { start: number; duration: number; distance: number; height: number }
export function hopPlan(move: DeepReadonly<Move> | Move): HopPlan | null {
  if (!move.hop) return null;
  const landing = move.cels.at(-1);
  if (!landing) return null;
  const total = move.cels.reduce((sum, cel) => sum + cel.duration, 0);
  const start = move.windup, duration = total - landing.duration - start;
  if (!(duration > 0)) return null;
  return { start, duration, distance: move.hop.distance, height: move.hop.height };
}
export function hopProgress(time: number, move: DeepReadonly<Move> | Move): number {
  const plan = hopPlan(move);
  if (!plan) return 0;
  return Math.max(0, Math.min(1, (time - plan.start) / plan.duration));
}
export function hopHeight(time: number, catalog: MoveCatalog = moves): number {
  const move = catalog.animatorAirWheel;
  if (!move) return 0;
  const plan = hopPlan(move);
  if (!plan) return 0;
  const u = hopProgress(time, move);
  return plan.height * 4 * u * (1 - u);
}
export function hopTravel(time: number, catalog: MoveCatalog = moves): number {
  const move = catalog.animatorAirWheel;
  if (!move) return 0;
  const plan = hopPlan(move);
  return plan ? plan.distance * hopProgress(time, move) : 0;
}
/**
 * Flight timing of the Slider's jumping knee normal (#982): the grounded dip
 * holds the body, then one parabola lifts it off at the end of the dip, carries
 * it through the takeoff, the single airborne knee window near the arc peak,
 * the recoil and the descent, and touches down where the grounded landing cel
 * begins. Unlike the air wheel's plan the takeoff cel is authored windup, so
 * the arc bounds read from the clip: liftoff ends the first cel, touchdown
 * starts the last grounded cel.
 */
export interface KneeJumpPlan { start: number; duration: number; distance: number; height: number }
export function kneeJumpPlan(move: DeepReadonly<Move> | Move): KneeJumpPlan | null {
  if (!move.kneeJump) return null;
  const cels = move.cels;
  const start = cels[0]!.duration;
  const total = cels.reduce((sum, cel) => sum + cel.duration, 0);
  const landing = cels.at(-1)!.duration;
  const duration = total - landing - start;
  if (!(duration > 0)) return null;
  return { start, duration, distance: move.kneeJump.distance, height: move.kneeJump.height };
}
export function kneeJumpProgress(time: number, move: DeepReadonly<Move> | Move): number {
  const plan = kneeJumpPlan(move);
  if (!plan) return 0;
  return Math.max(0, Math.min(1, (time - plan.start) / plan.duration));
}
export function kneeJumpHeight(time: number, catalog: MoveCatalog = moves): number {
  const move = catalog.sliderKneeJump;
  if (!move) return 0;
  const plan = kneeJumpPlan(move);
  if (!plan) return 0;
  const u = kneeJumpProgress(time, move);
  return plan.height * 4 * u * (1 - u);
}
export function kneeJumpTravel(time: number, catalog: MoveCatalog = moves): number {
  const move = catalog.sliderKneeJump;
  if (!move) return 0;
  const plan = kneeJumpPlan(move);
  return plan ? plan.distance * kneeJumpProgress(time, move) : 0;
}
/**
 * Flight timing of the Animator's off-screen edge return (#896, #930): one
 * diagonal departure toward the screen edge the opponent was looking at, one
 * bounded hidden segment past the world edge, and one visible reentry from the
 * opposite edge that ends behind the target's starting side. The horizontal
 * and vertical paths are pure functions of the action time and the activation
 * plan, so a restored moment continues the same arc. The beats follow the
 * pinned v3 preview staging: the calibrated takeoff climbs to 421 arena px
 * through the four exit cels, the hidden segment drifts down to the reentry
 * height, the returning windup descends through its visible window and the
 * committed strike swings across the final drop before the pinned recoil
 * bounce lands.
 *
 * Durations stay at those pinned beats for every legal start, including the
 * open arena (#930): takeoff and visible departure 0.23 s, hidden interval
 * 0.10 s, visible return 0.38 s, recoil to touchdown 0.14 s, then the catalog
 * recovery. Departure travel is the distance from the launch root to the
 * immutable world-edge exit, so the rate is travel / 0.23 s and stays inside
 * the farthest in-wall start (1551 arena px, about 6743 px/s). Camera width,
 * scale and aspect never enter the plan.
 */
/** Pinned reference travel of the original corner clip; live departures use the world-edge exit instead. */
export const EDGE_RETURN_EXIT_TRAVEL = 501;
/** Arena px the departing root still travels past the world edge before the hidden segment holds. */
export const EDGE_RETURN_OVERSHOOT = 166;
/** Arena px between the target's starting root and the reentry landing, on the target's back side. */
export const EDGE_RETURN_LANDING_OFFSET = 215;
/** Action times of the flight beats: departure end, hidden-segment end, the landing swing's end and the touchdown. */
export const EDGE_RETURN_EXIT_END = 0.23;
export const EDGE_RETURN_HIDDEN_END = 0.33;
export const EDGE_RETURN_REENTRY_END = 0.71;
export const EDGE_RETURN_TOUCHDOWN = 0.85;
/** One committed departure: the travel direction, the launch root and the landing root behind the target's starting side. */
export interface EdgeReturnPlan { readonly d: 1 | -1; readonly x0: number; readonly landing: number }
/** The committed hidden hold sits this far past the immutable world edge, independent of the launch root. */
export function edgeReturnExitEnd(d: 1 | -1, width = combatData.arena.width): number {
  return d === 1 ? width + EDGE_RETURN_OVERSHOOT : -EDGE_RETURN_OVERSHOOT;
}
/** Signed departure distance from the launch root to the committed world-edge exit. */
export function edgeReturnTravel(plan: EdgeReturnPlan, width = combatData.arena.width): number {
  return (edgeReturnExitEnd(plan.d, width) - plan.x0) * plan.d;
}
/** Departure elevation: the pinned exit beats, piecewise-linear in time. */
const EDGE_RETURN_EXIT_Y: ReadonlyArray<readonly [number, number]> = [[0, 0], [0.06, 153], [0.12, 259], [0.18, 356], [EDGE_RETURN_EXIT_END, 421]];
/** Departure root displacement fractions of the pinned exit travel. */
const EDGE_RETURN_EXIT_X: ReadonlyArray<readonly [number, number]> = [[0, 0], [0.06, 57 / EDGE_RETURN_EXIT_TRAVEL], [0.12, 195 / EDGE_RETURN_EXIT_TRAVEL], [0.18, 359 / EDGE_RETURN_EXIT_TRAVEL], [EDGE_RETURN_EXIT_END, 1]];
/** The reentry descent and the pinned recoil bounce, piecewise-linear in time. */
const EDGE_RETURN_FALL_Y: ReadonlyArray<readonly [number, number]> = [
  [EDGE_RETURN_HIDDEN_END, 373], [0.38, 362], [0.43, 345], [0.48, 318], [0.53, 279],
  [0.58, 235], [0.63, 187], [0.71, 119], [0.78, 46], [EDGE_RETURN_TOUCHDOWN, 0],
];
function piecewise(table: ReadonlyArray<readonly [number, number]>, time: number): number {
  if (time <= table[0]![0]!) return table[0]![1]!;
  for (let index = 1; index < table.length; index++) {
    const [from, fromValue] = table[index - 1]!, [to, toValue] = table[index]!;
    if (time <= to) return fromValue! + (toValue! - fromValue!) * (time - from) / (to - from);
  }
  return table.at(-1)![1]!;
}
/** The authored elevation of the off-screen claw jump at one action time. */
export function edgeReturnHeight(time: number): number {
  if (time <= EDGE_RETURN_EXIT_END) return piecewise(EDGE_RETURN_EXIT_Y, time);
  if (time <= EDGE_RETURN_TOUCHDOWN) return piecewise(EDGE_RETURN_FALL_Y, time);
  return 0;
}
/**
 * The world root of the flight at one action time: the diagonal departure from
 * the launch root toward the departure edge, the bounded hold past the edge,
 * then the visible reentry that mirrors across the arena centre and runs to the
 * committed landing. Mirroring the exit-end root across the width is the shared
 * edge convention — the fighter reenters from the opposite edge without ever
 * switching its travel direction or facing.
 */
export function edgeReturnX(plan: EdgeReturnPlan, time: number, width = combatData.arena.width): number {
  const exitEnd = edgeReturnExitEnd(plan.d, width);
  const travel = edgeReturnTravel(plan, width);
  if (time <= EDGE_RETURN_EXIT_END) return plan.x0 + plan.d * travel * piecewise(EDGE_RETURN_EXIT_X, time);
  if (time <= EDGE_RETURN_HIDDEN_END) return exitEnd;
  const wrapX = width - exitEnd;
  const progress = Math.max(0, Math.min(1, (time - EDGE_RETURN_HIDDEN_END) / (EDGE_RETURN_REENTRY_END - EDGE_RETURN_HIDDEN_END)));
  return wrapX + (plan.landing - wrapX) * progress;
}
/** Whether the airborne half of the clip is still live: the flight ends at the pinned touchdown. */
export function edgeReturnFlight(time: number): boolean {
  return time < EDGE_RETURN_TOUCHDOWN;
}
/**
 * Flight paths of the Animator's two approved crouch-jump bites (#916, #917).
 * Each variant reuses the pinned preview schedule the approved GIF plays: the
 * canonical crouch launches after the shared 0.42 s ground hold, the pinned
 * beat elevations and root displacements carry the body through the open jaw,
 * the one closed-jaw contact and the shared tuck, and the flight ends at the
 * pinned touchdown where the landing crouch cel begins. The two paths keep the
 * registered contrast: the forward dart closes far forward at its apex, the
 * rising snap closes higher while still moving upward and travels less
 * horizontally, reaching its higher apex only after the bite. Horizontal and
 * vertical positions are pure functions of the action time, so pause, hitstop
 * and a restored moment hold and continue the same arc. The pinned recoil
 * bounce after the bite reads as the small backward drift of the same tables.
 */
export type HopBiteKind = 'animatorHopDart' | 'animatorHopRise';
/** Action time both variants leave the ground: the end of the shared launch crouch cel. */
export const HOP_BITE_TAKEOFF = 0.42;
/** Action time each variant's flight touches down: the start of its landing crouch cel. */
export const HOP_BITE_TOUCHDOWN: Record<HopBiteKind, number> = { animatorHopDart: 1.03, animatorHopRise: 1.1 };
/** Elevation waypoints [time, arena px] of each variant, linear between the pinned beats. */
const HOP_BITE_Y: Record<HopBiteKind, ReadonlyArray<readonly [number, number]>> = {
  animatorHopDart: [[HOP_BITE_TAKEOFF, 0], [0.45, 45], [0.505, 101], [0.555, 150], [0.605, 184], [0.66, 195], [0.735, 198], [0.81, 182], [0.87, 139], [0.93, 92], [0.995, 44], [1.03, 0], [1.49, 0]],
  animatorHopRise: [[HOP_BITE_TAKEOFF, 0], [0.45, 35], [0.505, 72], [0.555, 114], [0.605, 151], [0.66, 170], [0.735, 224], [0.81, 259], [0.87, 239], [0.93, 178], [0.995, 110], [1.065, 47], [1.1, 0], [1.49, 0]],
};
/** Forward root displacements [time, arena px] of each variant, linear between the pinned beats. */
const HOP_BITE_X: Record<HopBiteKind, ReadonlyArray<readonly [number, number]>> = {
  animatorHopDart: [[HOP_BITE_TAKEOFF, 0], [0.45, 37], [0.505, 80], [0.555, 131], [0.605, 168], [0.66, 196], [0.735, 223], [0.81, 234], [0.87, 217], [0.93, 209], [0.995, 193], [1.03, 174], [1.49, 174]],
  animatorHopRise: [[HOP_BITE_TAKEOFF, 0], [0.45, 26], [0.505, 54], [0.555, 97], [0.605, 152], [0.66, 182], [0.735, 188], [0.81, 185], [0.87, 168], [0.93, 140], [0.995, 105], [1.065, 76], [1.1, 46], [1.49, 46]],
};
/** The authored elevation of one crouch-jump bite at one action time. */
export function hopBiteHeight(kind: HopBiteKind, time: number): number {
  if (time <= HOP_BITE_TAKEOFF) return 0;
  return piecewise(HOP_BITE_Y[kind], time);
}
/** The authored forward root displacement of one crouch-jump bite at one action time. */
export function hopBiteTravel(kind: HopBiteKind, time: number): number {
  if (time <= HOP_BITE_TAKEOFF) return 0;
  return piecewise(HOP_BITE_X[kind], time);
}
/** Whether one crouch-jump bite's flight is still live: the shared landing crouch cel begins at the touchdown. */
export function hopBiteFlight(kind: HopBiteKind, time: number): boolean {
  return time < HOP_BITE_TOUCHDOWN[kind];
}
/**
 * Flight path of the Slider's Double Plunge (#979). The grounded reverse-load
 * holds the body on the floor, the reverse-grip takeoff lifts both boots, the
 * aim and the two-dagger thrust stay airborne, and the landing reverse-load
 * plants again at the pinned touchdown. Elevations are the preview boot
 * clearances at the kit x2 calibration; travel is the preview root displacement
 * at that same scale. Both are pure functions of the action time.
 */
export const DOUBLE_PLUNGE_TAKEOFF = 0.31;
export const DOUBLE_PLUNGE_TOUCHDOWN = 0.81;
const DOUBLE_PLUNGE_Y: ReadonlyArray<readonly [number, number]> = [
  [DOUBLE_PLUNGE_TAKEOFF, 128.89], [0.37, 204.67], [0.41, 230.78], [0.46, 266.73],
  [0.51, 269.18], [0.56, 251.67], [0.61, 212.03], [0.69, 167.79], [0.75, 137.39],
  [DOUBLE_PLUNGE_TOUCHDOWN, 0], [1.31, 0],
];
const DOUBLE_PLUNGE_X: ReadonlyArray<readonly [number, number]> = [
  [DOUBLE_PLUNGE_TAKEOFF, 50.24], [0.37, 113.04], [0.41, 188.40], [0.46, 270.04],
  [0.51, 345.40], [0.56, 401.92], [0.61, 458.44], [0.69, 508.68], [0.75, 571.48],
  [DOUBLE_PLUNGE_TOUCHDOWN, 628], [1.31, 628],
];
/** The authored boot clearance of Double Plunge at one action time. */
export function doublePlungeHeight(time: number): number {
  if (time <= DOUBLE_PLUNGE_TAKEOFF) return 0;
  return piecewise(DOUBLE_PLUNGE_Y, time);
}
/** The authored forward root displacement of Double Plunge at one action time. */
export function doublePlungeTravel(time: number): number {
  if (time <= DOUBLE_PLUNGE_TAKEOFF) return 0;
  return piecewise(DOUBLE_PLUNGE_X, time);
}
/** Whether Double Plunge is still airborne: the landing reverse-load begins at the touchdown. */
export function doublePlungeFlight(time: number): boolean {
  return time > DOUBLE_PLUNGE_TAKEOFF && time < DOUBLE_PLUNGE_TOUCHDOWN;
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
  // Every Officer and Animator clip pose derives its hurt from the same
  // explicit pose registration the live actor draws (#722, #842): the
  // Officer's base-set keys and separately registered sets, and the
  // Animator's base-set cels. A pose outside its registered frame set
  // is a PoseRegistrationError, never another drawing's envelope.
  if (OFFICER_ATTACK_IDS.includes(kind as Attack)) return officerPoseContact(OFFICER_POSE_REGISTRATION, kind, pose);
  if (ANIMATOR_ATTACK_IDS.includes(kind as Attack)) return poseContactBoxes(registeredClipPose(ANIMATOR_POSE_REGISTRATION, kind, pose).contact);
  if (SLIDER_ATTACK_IDS.includes(kind as Attack)) return poseContactBoxes(registeredClipPose(SLIDER_POSE_REGISTRATION, kind, pose).contact);
  if (GRANDMA_ATTACK_IDS.includes(kind as Attack)) return poseContactBoxes(registeredClipPose(GRANDMA_POSE_REGISTRATION, kind, pose).contact);
  if (BANDIT_ATTACK_IDS.includes(kind as Attack)) return poseContactBoxes(registeredClipPose(BANDIT_POSE_REGISTRATION, kind, pose).contact);
  if (ANGELIKA_ATTACK_IDS.includes(kind as Attack)) return poseContactBoxes(registeredClipPose(ANGELIKA_POSE_REGISTRATION, kind, pose).contact);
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
/** The shipping cel profile, independent of live editor edits. Moment compatibility compares imports against it. */
export function baselineCelsSnapshot(): CelsSnapshot {
  return Object.fromEntries(Object.entries(defaults).map(([kind, cels]) => [kind, structuredClone(cels) as Cel[]])) as CelsSnapshot;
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
      ...(data.guardPush !== undefined ? { guardPush: data.guardPush } : {}),
      stop: [...data.stop], reaction: data.reaction, lift: data.lift,
      ...(data.recoveryExtensions ? { recoveryExtensions: { ...data.recoveryExtensions } as Move['recoveryExtensions'] } : {}),
      ...(data.strikes ? { strikes: structuredClone(data.strikes) as Move['strikes'] } : {}),
      ...(data.pounce ? { pounce: { ...data.pounce } } : {}),
      ...(data.hop ? { hop: { ...data.hop } } : {}),
      ...(data.kneeJump ? { kneeJump: { ...data.kneeJump } } : {}),
      ...(data.travel ? { travel: { ...data.travel } } : {}),
      ...(data.advance ? { advance: [...data.advance] } : {}),
      ...(data.slide ? { slide: { distance: data.slide.distance, cels: [...data.slide.cels] } } : {}), range: data.range,
    })];
  })) as EditableMoveCatalog;
}
export const moves: MoveCatalog = freeze(initialMoves);
