import { moves as baselineMoves, type MoveCatalog } from './moves.ts';
import { celAt, strikeAt } from './moves.ts';
import type { Box } from './moves.ts';
import { dashPhase, dashProgress } from './dash.ts';
import { FIGHTERS, fighterIdleClip, fighterIdlePose, fighterWalkClip, type FighterRegistry, type WalkClip } from './fighters.ts';
import {
  PoseRegistrationError, poseContactBoxes, registeredClipPose, registeredPose, type PoseBinding,
} from './pose-registration.ts';
import { animatorWalkBase, officerWalkBase, type SpriteCategory } from './sprite-sets.ts';
import type { CharacterId, FighterView as Fighter } from './types.ts';
import { BOXER_BODY_JAB_POSE, boxerBodyJabPoseActive } from './matchup-calibration.ts';
import { banditNineCanLeftIndex } from './bandit-nine-can.ts';
export type { SpriteCategory } from './sprite-sets.ts';

/**
 * The approved walk clips are descriptor data (#510): the Boxer's four-frame
 * strip over 134 game pixels, the Worker's six-pose walk A over 376, the
 * Officer's six-cel walk C over 389 and the Animator's seven-cel strut over 570.
 * The constants below derive from the registry so a clip change lands in one
 * place.
 */
export const walkStride = fighterWalkClip('boxer', FIGHTERS)!.stride;
const boxerWalkPoses = fighterWalkClip('boxer', FIGHTERS)!.poses;
export const workerWalkStride = fighterWalkClip('worker', FIGHTERS)!.stride;
const workerWalkPoses = fighterWalkClip('worker', FIGHTERS)!.poses;
/**
 * The approved walk C of the campaign Officer (precinct walk-c @974172c): six drawings
 * over 389 arena pixels of directed ground. The stride is the declared clip's; the
 * registration table is asymmetric — 60.5 / 73.5 / 52 / 67.5 / 82 / 53.5 px — so a
 * retreat rewinds the same cels instead of replaying a mirrored or re-timed cycle.
 * The phase advances on resolved voluntary displacement, exactly like the Worker's
 * walk A, so walls, body push and hit pushback leave the idle drawing in place.
 */
export const officerWalkStride = fighterWalkClip('officer', FIGHTERS)!.stride;
const officerWalkBands = [0, 60.5, 134, 186, 253.5, 335.5, 389] as const;
/** Registration table of walk C: the drawing a walked phase falls into (officer poses 2..7). */
export function officerWalkPose(walk: number): number {
  const phase = ((walk % officerWalkStride) + officerWalkStride) % officerWalkStride;
  return officerWalkBase + officerWalkBands.findIndex((edge, index) => index > 0 && phase < edge) - 1;
}

/**
 * The Animator's upright strut (#832): seven approved drawings over the 570 px
 * between the pinned mockup's first walk anchor and its return to idle. The
 * asymmetric boundaries are the anchor distances at which the reference changes
 * cels, including strut-load at 357 px. Only resolved voluntary ground advances
 * or rewinds this phase; the mockup's display holds and travel speed do not
 * retune the stand's walk.
 */
export const animatorWalkStride = fighterWalkClip('animator', FIGHTERS)!.stride;
const animatorWalkBands = [0, 77, 195, 280, 357, 437, 539, 570] as const;
export function animatorWalkPose(walk: number): number {
  const phase = ((walk % animatorWalkStride) + animatorWalkStride) % animatorWalkStride;
  return animatorWalkBase + animatorWalkBands.findIndex((edge, index) => index > 0 && phase < edge) - 1;
}

/**
 * Approved asymmetric walk registrations, keyed by the character they were
 * measured for. A declared walk clip without a registration here divides its
 * stride evenly over its poses; the shipped Officer and Animator keep their
 * hand-registered bands (#504, #832).
 */
const approvedWalkRegistrations: Partial<Record<CharacterId, readonly number[]>> = { officer: officerWalkBands, animator: animatorWalkBands };

/** Position of a walked phase inside one clip's pose list: the approved registration when one exists, otherwise an even division of the stride. */
function walkClipPosition(character: CharacterId, walk: number, clip: WalkClip): number {
  const bands = approvedWalkRegistrations[character];
  const phase = ((walk % clip.stride) + clip.stride) % clip.stride;
  if (bands) return Math.max(0, Math.min(clip.poses.length - 1, bands.findIndex((edge, index) => index > 0 && phase < edge) - 1));
  return Math.min(clip.poses.length - 1, Math.floor(phase / (clip.stride / clip.poses.length)));
}

/** The walking drawing of an idle-fallback fighter's declared clip, or `null` while no cycle is live. */
export function idleFallbackWalkDraw(character: CharacterId, f: Fighter, fighters: FighterRegistry = FIGHTERS): number | null {
  const clip = fighters.descriptor(character).art.walk;
  if (f.walk === null || !canWalk(f) || !clip) return null;
  return clip.poses[walkClipPosition(character, f.walk, clip)]!;
}

/** Position of the live walk cel inside the declared clip's pose list, or `null`; the diagnostic contract of the fight hosts. */
export function idleFallbackWalkPosition(character: CharacterId, f: Fighter, fighters: FighterRegistry = FIGHTERS): number | null {
  const draw = idleFallbackWalkDraw(character, f, fighters);
  return draw === null ? null : fighters.descriptor(character).art.walk!.poses.indexOf(draw);
}

/**
 * The approved state pose for the live stance or reaction (#599, #600), or
 * `null` while the fighter keeps his own fallback: the declared crouch cel
 * under held down, the declared high or low guard cel while the seat holds
 * guard — including the guard hit reaction, exactly like the shared pose
 * selection keeps the block pose — and the low guard while down is held
 * under a live guard. The declared reaction art rides the shared windows:
 * the hit cel for a light or heavy reaction and the lingering hurt flash,
 * the falling cel while the body is airborne or just knocked, and the
 * grounded cel afterwards — held through the wake-up, the KO and the whole
 * round ending. A state the descriptor does not declare stays undeclared art
 * and falls back to the fighter's own cels.
 */
export function idleFallbackStatePose(character: CharacterId, f: Fighter, fighters: FighterRegistry = FIGHTERS): number | null {
  const states = fighters.descriptor(character).art.states;
  if (!states) return null;
  if (f.hp <= 0 || f.reaction === 'down' || f.reaction === 'getup') {
    const falling = f.y > 0 || (f.reaction !== 'getup' && f.hurt > 0);
    // A fighter without dedicated fall and ground cels keeps its declared hit
    // drawing through the whole knockdown and ending: the source drawing the
    // shared fall transform tips over, so the drawn cel, the diagnostic pose
    // and the registered contact envelope stay one drawing.
    return (falling ? states.falling : states.down) ?? states.hurt ?? null;
  }
  if (f.blocking || f.reaction === 'guard') return (f.crouch ? states.blockLow : states.blockHigh) ?? null;
  if (f.crouch) return states.crouch ?? null;
  // The dedicated low hurt cel (#833) rides only the reaction that began against
  // a grounded crouched defender: the posture-at-impact context the reaction
  // carries, cleared by every recovery, reset and replacement reaction. A
  // standing hit keeps the declared hurt pose — or the fighter's own fallback.
  if (f.reaction || f.hurt > 0) return (f.lowHurt ? states.hurtLow : states.hurt) ?? null;
  return null;
}

/** One registered pose result: the drawing, its pose identity and the same pose's contact geometry. */
export interface RegisteredDraw {
  readonly category: SpriteCategory;
  readonly index: number;
  readonly pose: number;
  readonly hurt: readonly Box[];
  readonly hit: readonly Box[];
}

/**
 * The one pose result of a registered fighter (#722): the frame set and frame
 * the actor presents, the pose identity behind them and the measured contact
 * geometry of that same drawing, plus the live strike zones of the same cel.
 * Actor presentation, the Canvas draw list, preview crops and the geometry
 * query all read this result, so a displayed crouch, guard or launcher frame
 * always collides with its own registered envelope. A fighter without a
 * registration keeps the control-family fallback and returns `null`.
 */
export function registeredDraw(character: CharacterId, f: Fighter, time: number, fighters: FighterRegistry = FIGHTERS, catalog: MoveCatalog = baselineMoves): RegisteredDraw | null {
  const descriptor = fighters.descriptor(character);
  const registration = descriptor.art.poses;
  if (!registration) return null;
  const bind = (binding: PoseBinding, hit: readonly Box[] = []): RegisteredDraw =>
    ({ category: binding.set, index: binding.frame, pose: binding.pose, hurt: poseContactBoxes(binding.contact), hit });
  const action = f.action;
  if (action) {
    const { cel } = celAt(action.kind, action.time, catalog);
    // Red '9' can (#1130): when model faces left, the three can cels draw their supplied
    // left-facing art from `banditNineCanLeft` (unmirrored white 9) and collide with
    // that drawing's own measured envelope (`hurt` stored in local right-facing convention
    // so `geometry.world` restores exact image-space offsets at `f.facing === -1`).
    if (action.kind === 'banditNineCan' && f.facing === -1) {
      const left = banditNineCanLeftIndex(cel.pose);
      if (left !== null) {
        return {
          category: 'banditNineCanLeft', index: left, pose: cel.pose,
          hurt: poseContactBoxes({ table: 'banditNineCanLeft', entry: left }),
          hit: strikeAt(action.kind, action.time, catalog) >= 0 ? cel.hit : [],
        };
      }
    }
    const live = strikeAt(action.kind, action.time, catalog) >= 0;
    // The completed grounded pair (#948) shows the deadpan double-horns finish
    // through the existing recovery: the coda never extends the action, and a
    // lone jab, a block, a whiff or an interrupt keeps the ordinary recovery cel.
    if ((action.kind === 'sliderJabLeft' || action.kind === 'sliderJabRight')
      && (action.chain ?? 0) >= 1 && action.result === 'hit' && cel.phase === 'recovery') {
      return bind(registeredClipPose(registration, 'sliderJabCoda', 0));
    }
    // The pounce holds the exact windup cel through flight until the one committed
    // contact; from that same simulation step the committed slash drawing holds
    // through hitstop and until landing (#887). The edge return (#896) keeps the
    // returning windup until its one close contact commits the strike cel that
    // same way.
    const pose = (action.kind === 'animatorClawPounce' || action.kind === 'animatorEdgeReturn')
      && action.connected && cel.pose === (action.kind === 'animatorClawPounce' ? 2 : 3)
      ? (action.kind === 'animatorClawPounce' ? 3 : 4) : cel.pose;
    return bind(registeredClipPose(registration, action.kind, pose), live ? cel.hit : []);
  }
  const state = idleFallbackStatePose(character, f, fighters);
  if (state !== null) return bind(registeredPose(registration, state));
  const walk = idleFallbackWalkDraw(character, f, fighters);
  if (walk !== null) {
    const binding = registeredPose(registration, walk);
    const walkSet = descriptor.art.walk!.set ?? descriptor.art.spriteSet;
    if (binding.set !== walkSet) {
      throw new PoseRegistrationError(`${character}: walk pose ${walk} draws ${binding.set} but the clip declares ${walkSet}`);
    }
    return bind(binding);
  }
  return bind(registeredPose(registration, fighterIdlePose(character, time, fighters)));
}

/**
 * The live drawing of an idle-fallback fighter, resolved as a sprite set and
 * index together (#543): a walk cycle draws from the declared walk clip's own
 * set, while the shot and baton cels, the declared state poses, the idle cels
 * and every stationary and passive reaction stay in the declared base set. The
 * renderer, the shared transforms and the preview crop read this one resolution,
 * so the drawn image, its frame registration and the silhouette agree.
 */
export function idleFallbackSprite(character: CharacterId, f: Fighter, time: number, fighters: FighterRegistry = FIGHTERS, catalog: MoveCatalog = baselineMoves): SpriteSelection {
  // Keep the struck feet in place for the freeze. Geometry already sees the cancelled action.
  if (character === 'animator' && f.interruptedKickPose !== undefined && f.stop > 0 && !f.action
    && (f.reaction === 'light' || f.reaction === 'heavy')) {
    const poses = fighters.descriptor(character).art.poses;
    if (poses) {
      const binding = registeredClipPose(poses, 'animatorCrouchKick', f.interruptedKickPose);
      return { category: binding.set, index: binding.frame };
    }
  }
  const registered = registeredDraw(character, f, time, fighters, catalog);
  if (registered) return { category: registered.category, index: registered.index };
  const art = fighters.descriptor(character).art;
  const attack = f.action?.kind === 'shot' ? 'shot' as const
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
  if (attack) {
    // The light punches own a separate approved five-cel set (#651); the Case
    // Closed folder throw (#733) reuses that set's approved windup, release and
    // recover keys; the grounded sweep (#681), the crouch kick (#680), the
    // standing kicks (#678, #679) and the crouch punch (#677) own separate
    // two-cel sets; the shot, baton, both baton uppercuts and summon clips draw
    // their registered cels from the base set.
    const category: SpriteCategory = attack === 'lightLeft' || attack === 'lightRight' || attack === 'folder' ? 'officerLight'
      : attack === 'officerCrouchKick' ? 'officerCrouchKick'
      : attack === 'officerSweep' ? 'officerSweep'
      : attack === 'officerLeadKick' ? 'officerLeadKick'
      : attack === 'officerRearKick' ? 'officerRearKick'
      : attack === 'officerCrouchPunch' ? 'officerCrouchPunch'
      : attack === 'animatorHighKick' ? 'animatorHighKick'
      : attack === 'animatorClawPounce' ? 'animatorClawPounce'
      : attack === 'animatorEdgeReturn' ? 'animatorEdgeReturn' : art.spriteSet;

    return { category, index: celAt(attack, f.action!.time, catalog).cel.pose };
  }
  const state = idleFallbackStatePose(character, f, fighters);
  if (state !== null) return { category: art.spriteSet, index: state };
  const walk = idleFallbackWalkDraw(character, f, fighters);
  if (walk !== null) return { category: art.walk!.set ?? art.spriteSet, index: walk };
  return { category: art.spriteSet, index: fighterIdlePose(character, time, fighters) };
}

/** The drawing of an idle-fallback fighter (`art.reactions: 'idle'`): the approved light set while a light runs (#651), the declared walk cel while a cycle is live, the declared idle cel of the fight clock otherwise, the live shot clip's cel while a shot action runs (#521, #522), and the declared state pose of the live stance or reaction (#599, #600) — every clip plays exactly as its approved registration times it, mirrored with the fighter like every other drawing. */
export function idleFallbackPose(character: CharacterId, f: Fighter, time: number, fighters: FighterRegistry = FIGHTERS, catalog: MoveCatalog = baselineMoves): number {
  return idleFallbackSprite(character, f, time, fighters, catalog).index;
}

/** One idle-fallback diagnostic sample: the declared idle cel or the live walk position, and the drawn pose. */
export interface IdleFallbackDraw { idleCel: number | null; walkCel: number | null; stateCel: number | null; pose: number }

/**
 * The diagnostic sample every fight host writes for an idle-fallback seat: the
 * declared idle cel while standing unguarded, the declared walk position while
 * a cycle is live, the declared state pose while a declared stance or reaction
 * draws and the drawing in use. Non-idle-fallback fighters return `null`; their
 * ordinary move cels already report through the action diagnostics.
 */
export function idleFallbackDrawData(character: CharacterId, f: Fighter, time: number, fighters: FighterRegistry = FIGHTERS, catalog: MoveCatalog = baselineMoves): IdleFallbackDraw | null {
  if (fighters.descriptor(character).art.reactions !== 'idle') return null;
  const walk = idleFallbackWalkPosition(character, f, fighters);
  const state = idleFallbackStatePose(character, f, fighters);
  return {
    idleCel: walk === null && state === null ? fighterIdlePose(character, time, fighters) : null,
    walkCel: walk,
    stateCel: state,
    pose: idleFallbackPose(character, f, time, fighters, catalog),
  };
}

/** The Officer's walk cel while the combat model keeps a cycle, otherwise null. */
export function officerWalkFrame(f: Fighter): number | null {
  return f.walk !== null && canWalk(f) ? officerWalkPose(f.walk) : null;
}
/** The Officer's drawing: the approved state pose of a live stance or reaction, the walk C cel while he keeps a cycle, otherwise the idle cel of the fight clock. */
export function officerPose(f: Fighter, time: number): number {
  return idleFallbackStatePose('officer', f) ?? officerWalkFrame(f) ?? officerIdleIndex(time);
}
/**
 * The approved worker walk A «Ровный шаг» (handoff walk-a @6019924): six drawings
 * over 376 game pixels of directed ground. Phases advance on resolved forward
 * displacement and play in reverse on retreat, so the pose index below comes straight
 * from the registration table.
 */
const workerWalkBands = [0, 54, 130, 188, 254, 333, 376] as const;
/** The worker's walk drawings sit right after the last registered attack pose. */
export const workerWalkBase = workerWalkPoses[0]!;
/** Registration table of walk A: the phase band a walked distance falls into. */
export function workerWalkPose(walk: number): number {
  const phase = ((walk % workerWalkStride) + workerWalkStride) % workerWalkStride;
  return workerWalkPoses[workerWalkBands.findIndex((edge, index) => index > 0 && phase < edge) - 1]!;
}
/**
 * The Boxer's walk frame: one of the four strip drawings by the walked distance.
 */
function boxerWalkIndex(walk: number): number {
  return Math.min(boxerWalkPoses.length - 1, Math.floor((walk + 1e-9) / (walkStride / boxerWalkPoses.length)));
}

/**
 * The approved campaign Officer idle: two registered cels over one 1320 ms cycle,
 * 730 ms then 590 ms. The clip timing is descriptor data; the phase comes from
 * the fight clock, so pause and hitstop freeze the breathing exactly like every
 * other simulation clock.
 */
const officerIdleClip = fighterIdleClip('officer', FIGHTERS);
export const officerIdleCycleMs = officerIdleClip.durationsMs.reduce((sum, entry) => sum + entry, 0);
export const officerIdleDurationsMs = officerIdleClip.durationsMs;
export function officerIdleIndex(time: number): 0 | 1 {
  const index = fighterIdlePoseAt(officerIdleClip, time);
  return index === 0 ? 0 : 1;
}
/** The idle drawing of one clip at the fight-clock phase; a single-pose clip is static. */
function fighterIdlePoseAt(clip: { poses: readonly number[]; durationsMs: readonly number[] }, time: number): number {
  if (clip.poses.length === 1) return clip.poses[0]!;
  const cycle = clip.durationsMs.reduce((sum, entry) => sum + entry, 0);
  let phase = ((time * 1000) % cycle + cycle) % cycle;
  for (let index = 0; index < clip.poses.length; index++) {
    if (phase < clip.durationsMs[index]!) return clip.poses[index]!;
    phase -= clip.durationsMs[index]!;
  }
  return clip.poses[clip.poses.length - 1]!;
}

export function canWalk(f: Fighter): boolean {
  return f.hp > 0 && !f.action && !f.reaction && f.hurt <= 0 && f.stun <= 0 && f.dodge <= 0 && !f.dash && !f.blocking && !f.crouch && f.y === 0;
}

export function walkFrame(f: Fighter, catalog: MoveCatalog = baselineMoves): number | null {
  if (f.hp > 0 && !f.reaction && f.hurt <= 0 && f.y === 0 && f.action?.kind === 'counter') {
    const { cel, index, elapsed } = celAt('counter', f.action.time, catalog);
    if (index <= 1 && cel.pose === 0) {
      const frame = Math.min(3, Math.floor((elapsed / cel.duration + 1e-9) * 4));
      return index === 0 ? 3 - frame : frame;
    }
  }
  if (f.walk === null || !canWalk(f)) return null;
  return boxerWalkIndex(f.walk);
}

export function boxerPose(f: Fighter, catalog: MoveCatalog = baselineMoves, bodyJab = false): number {
  if (f.hp === 0 || f.reaction === 'down') return 11;
  if (f.reaction === 'guard') return f.crouch ? 25 : 4;
  if (f.reaction || f.hurt > 0) return 6;
  if (f.action) {
    const cel = celAt(f.action.kind, f.action.time, catalog).cel;
    if (bodyJab && f.action.kind === 'jab' && boxerBodyJabPoseActive(f, catalog)) return BOXER_BODY_JAB_POSE;
    if (f.action.kind === 'heavy' && cel.pose === 12 && f.action.hand === 'right') return 13;
    return cel.phase === 'recovery' && cel.pose === 0 && f.crouch ? 5 : cel.pose;
  }
  // The dash coils in the crouch drawing and stands in the stance drawing once it has turned.
  if (f.dash) return dashPhase(f.dash) === 'startup' ? 5 : 0;
  if (f.dodge > 0) return 1;
  if (f.blocking) return f.crouch ? 25 : 4;
  if (f.crouch) return 5;
  if (f.y > 0) return 7;
  return 0;
}

export function jabFrame(f: Fighter, catalog: MoveCatalog = baselineMoves): number | null {
  if (f.hp > 0 && !f.reaction && f.hurt <= 0 && f.y === 0 && f.action?.kind === 'ram') {
    const { cel, index } = celAt('ram', f.action.time, catalog);
    if (index === 0 && cel.pose === 0) return 0;
  }
  if (f.hp <= 0 || f.reaction || f.hurt > 0 || !f.action || f.action.kind !== 'jab' || f.y > 0) return null;
  const { cel, index, elapsed } = celAt('jab', f.action.time, catalog);
  if (cel.pose !== [0, 2, 0, 0][index] || cel.phase === 'recovery' && f.crouch) return null;
  const progress = cel.duration > 0 ? elapsed / cel.duration : 0;
  if (index === 0 && progress >= .5 - 1e-9) return 0;
  if (index === 2 && progress < .25 - 1e-9) return 1;
  return null;
}

export function crossFrame(f: Fighter, catalog: MoveCatalog = baselineMoves): number | null {
  if (f.hp > 0 && !f.reaction && f.hurt <= 0 && f.y === 0 && (f.action?.kind === 'ram' || f.action?.kind === 'counter')) {
    const { cel, index } = celAt(f.action.kind, f.action.time, catalog);
    if (index === (f.action.kind === 'ram' ? 3 : 5) && cel.pose === 0) return 0;
  }
  if (f.hp <= 0 || f.reaction || f.hurt > 0 || !f.action || f.action.kind !== 'cross' || f.y > 0) return null;
  const { cel, index, elapsed } = celAt('cross', f.action.time, catalog);
  if (cel.pose !== [0, 3, 0, 0][index] || cel.phase === 'recovery' && f.crouch) return null;
  const progress = cel.duration > 0 ? elapsed / cel.duration : 0;
  if (index === 0 && progress >= 5 / 7 - 1e-9 || index === 2 && progress < .25 - 1e-9) return 0;
  return null;
}

/** The worker's walk pose for the current cycle phase, or null while it keeps no walk cycle. */
export function workerWalkFrame(f: Fighter): number | null {
  return f.walk !== null && canWalk(f) ? workerWalkPose(f.walk) : null;
}

export function workerPose(f: Fighter, catalog: MoveCatalog = baselineMoves): number {
  if (f.hp === 0) return 11;
  if (f.reaction === 'guard') return 5;
  if (f.reaction === 'down') return 11;
  if (f.reaction || f.hurt > 0) return 6;
  if (f.action) {
    if (f.action.kind === 'spin') {
      const t = (f.action.time - catalog.spin.windup) / catalog.spin.active;
      if (t >= 0 && t < 1) return strikeAt('spin', f.action.time, catalog) >= 0 ? celAt('spin', f.action.time, catalog).cel.pose : 1;
    }
    return celAt(f.action.kind, f.action.time, catalog).cel.pose;
  }
  // The dash coils in the crouch drawing and stands in the stance drawing once it has turned.
  if (f.dash) return dashPhase(f.dash) === 'startup' ? 7 : 0;
  if (f.dodge > 0) return 7;
  if (f.blocking) return 5;
  if (f.crouch) return 7;
  if (f.y > 0) return 7;
  if (f.walk !== null) return workerWalkPose(f.walk);
  return 0;
}

/**
 * The travel phase of a dash draws the approved walk cycle, rearranged over the committed
 * window: the Boxer's four walk drawings and the Worker's six walk A poses in turn. The
 * startup and the recovery keep the base set, so the whole dash reads on existing frames.
 */
export function dashSprite(f: Fighter, worker: boolean): SpriteSelection | null {
  if (!f.dash || dashPhase(f.dash) !== 'travel') return null;
  const progress = dashProgress(f.dash);
  if (worker) return { category: 'worker', index: workerWalkBase + Math.min(5, Math.floor(progress * 6)) };
  return { category: 'walk', index: Math.min(3, Math.floor(progress * 4)) };
}

export interface SpriteSelection { category: SpriteCategory; index: number }
/** Тот же рисунок, что выбирает рендер боя; общий с просмотрщиком анимаций. */
export function spriteSelection(f: Fighter, worker: boolean, changing = false, catalog: MoveCatalog = baselineMoves, bodyJab = false): SpriteSelection {
  const dash = dashSprite(f, worker);
  if (dash) return dash;
  const index = changing && !f.reaction ? 5 : worker ? workerPose(f, catalog) : boxerPose(f, catalog, bodyJab);
  const clip = worker ? null : jabFrame(f, catalog);
  const cross = worker ? null : crossFrame(f, catalog);
  const step = worker ? null : walkFrame(f, catalog);
  const category: SpriteCategory = clip !== null ? 'jab' : cross !== null ? 'cross' : step !== null ? 'walk' : worker ? 'worker' : 'boxer';
  return { category, index: clip ?? cross ?? step ?? index };
}

/**
 * The drawing a fighter shows right now, resolved for any registered character:
 * idle-fallback descriptors read their declared idle and walk clips, everyone
 * else the shared pose selection. The renderer's draw list and the DEV viewer's
 * sprite marks read this one resolver, so a sprite key always names the
 * drawing actually on screen (#514).
 */
export function actorSprite(f: Fighter, worker: boolean, character?: CharacterId, time = 0, fighters: FighterRegistry = FIGHTERS, catalog: MoveCatalog = baselineMoves, summonCel: number | null = null, bodyJab = false): SpriteSelection {
  const id = character ?? (worker ? 'worker' : 'boxer');
  const descriptor = fighters.descriptor(id);
  if (descriptor.art.reactions === 'idle') {
    // The registered summon call owns the drawn cel while the call runs (#569);
    // it is a base-set cel, so the call never borrows the walk strip's set.
    if (summonCel !== null) return { category: descriptor.art.spriteSet, index: summonCel };
    return idleFallbackSprite(id, f, time, fighters, catalog);
  }
  if (id === 'boxer' && f.sliderJabReact && (f.reaction || f.hurt > 0) && f.hp > 0
    && f.reaction !== 'down' && f.reaction !== 'getup') {
    return { category: 'sliderJabReact', index: 0 };
  }
  if (id === 'boxer' && f.hairWhirlSpin > 0 && f.hp > 0) {
    const elapsed = Math.max(0, 0.92 - f.hairWhirlSpin);
    return { category: 'sliderHairWhirlSpin', index: Math.floor(elapsed / .08) % 2 };
  }
  return spriteSelection(f, worker, false, catalog, bodyJab);
}
