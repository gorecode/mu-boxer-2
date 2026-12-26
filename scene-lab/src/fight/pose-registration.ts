import { combatData } from './combat-data.ts';
import { spriteSets, type SpriteCategory } from './sprite-sets.ts';
import type { Box } from './moves.ts';

/**
 * Explicit pose registration (#722): every drawn pose of a migrated fighter is
 * bound once to its frame set, its frame and the measured contact geometry of
 * that same drawing. Actor presentation and geometry both read this one
 * registration, so a crouch, a guard or a launcher frame can never display one
 * drawing while colliding with another pose's envelope. Authored reuse — a move
 * that redraws an approved set, or a guard that keeps the idle silhouette — is
 * an explicit `alias` or contact reference, never an implicit fallback chain.
 *
 * A pose outside its registered frame set, a frame beyond the set's registered
 * drawings, a missing contact zone and an alias cycle are registration errors:
 * authoring fails at `defineFighterRegistry`, and an edited catalog/profile pose
 * is refused by `poseValid` before any action can draw or collide.
 */

/** The measured contact tables a registered pose may reference. */
export type PoseContactTable =
  | 'officer' | 'officerStates' | 'officerWalk' | 'officerShot' | 'officerShotDown'
  | 'officerBaton' | 'officerBatonReturn' | 'officerBatonUpper' | 'officerBatonUpperStand'
  | 'officerLight' | 'officerCrouchKick' | 'officerSweep' | 'officerLeadKick'
  | 'officerRearKick' | 'officerCrouchPunch'
  | 'storyDummy' | 'storyDummyStates'
  | 'animator' | 'animatorStates' | 'animatorWalk' | 'animatorCrouchKick' | 'animatorHighKick' | 'animatorAirWheel' | 'animatorClawPounce' | 'animatorBrickPocket' | 'animatorEdgeReturn' | 'animatorStandingBite' | 'animatorCrouchingBite' | 'animatorHopDart' | 'animatorHopRise'
  | 'slider' | 'sliderStates' | 'sliderWalk' | 'sliderJabs' | 'sliderEncore' | 'sliderCrouchJab' | 'sliderScream' | 'sliderKneeSlide' | 'sliderHairWhirl'
  | 'sliderDoublePlunge' | 'sliderStandingKnee' | 'sliderJumpingKnee' | 'sliderManeWindmill'
  | 'grandma' | 'grandmaStates' | 'grandmaWalk' | 'grandmaNearPalm' | 'grandmaFarPalm' | 'grandmaDoublePalm' | 'grandmaScuff' | 'grandmaBoot' | 'grandmaLowPalm' | 'grandmaLowNudge' | 'grandmaLowRise' | 'grandmaQueue'
  | 'grandmaTicket' | 'grandmaLowSweep' | 'grandmaUmbrellaPop' | 'grandmaUmbrellaPoke' | 'grandmaUmbrellaBoomerang' | 'grandmaStoolBackflip' | 'grandmaTrolleyRide' | 'grandmaTrolleyWrap' | 'grandmaLowTumble' | 'grandmaUmbrellaFlight'
  | 'bandit' | 'banditStates' | 'banditWalk' | 'banditNearStraight' | 'banditFarStraight' | 'banditHeavyDrop' | 'banditShoeNudge' | 'banditShoePress' | 'banditLowStraight' | 'banditLowRising' | 'banditBellyShove' | 'banditHeadlong'
  | 'banditGroundWave' | 'banditSkyBelly' | 'banditTumble' | 'banditFloorTile' | 'banditNineCan' | 'banditNineCanLeft' | 'banditSideThrow'
  | 'angelika' | 'angelikaStates' | 'angelikaWalk' | 'angelikaNearPalm' | 'angelikaFarBackhand' | 'angelikaToeNudge' | 'angelikaCrouchShoo' | 'angelikaShoulderBump' | 'angelikaCrouchElbow' | 'angelikaCrouchSlipNudge' | 'angelikaRehearsalKick' | 'angelikaCrouchSweep' | 'angelikaHotSet' | 'angelikaBackToMark' | 'angelikaStartAgain' | 'angelikaStarlight' | 'angelikaOverheadCrack' | 'angelikaLashBackhand' | 'angelikaLastDance';
/** One contact geometry reference: a whole flat envelope or one entry of a keyed table. */export interface PoseContactRef { readonly table: PoseContactTable; readonly entry?: number }

/** One registered pose: identity, frame set, frame and the contact geometry of that drawing. */
export interface PoseBinding {
  /** Pose identity: the base-set drawing index, or the clip-local index inside a separately registered set. */
  readonly pose: number;
  /** The frame set that owns the drawing; its manifest frame supplies the registration transform. */
  readonly set: SpriteCategory;
  /** The drawing index inside `set`. */
  readonly frame: number;
  /** The measured contact geometry of that same drawing. */
  readonly contact: PoseContactRef;
}
/** A clip either draws its own registered frame set or explicitly reuses another registration. */
export type ClipPoseRegistration =
  | { readonly alias: string }
  | { readonly set: SpriteCategory; readonly poses: readonly PoseBinding[] };
/** The pose registration of one fighter: base-set poses plus the registered clips addressed by move kind. */
export interface PoseRegistration {
  /** The base set that owns the base-set pose identities and action drawings. */
  readonly baseSet: SpriteCategory;
  /** Bindings of the base-set poses: idle cels, walk drawings, state poses and base-set action keys. */
  readonly base: readonly PoseBinding[];
  /** Registered clips by move kind; `alias: 'base'` draws the base-set bindings. */
  readonly clips: Readonly<Record<string, ClipPoseRegistration>>;
}
/** The reserved alias that makes a clip draw its fighter's base-set registration. */
export const BASE_CLIP = 'base';

export class PoseRegistrationError extends Error {}

type ContactSource = readonly (readonly Box[])[] | Readonly<Partial<Record<number, readonly Box[]>>>;
const contactSource = (table: PoseContactTable): ContactSource => combatData.geometry[table] as ContactSource;
/** The measured whole-silhouette envelopes: one flat table per fighter's rest pose. */
const FLAT_TABLES: readonly PoseContactTable[] = ['officer', 'storyDummy', 'animator', 'slider', 'grandma', 'bandit', 'angelika'];
const entryBoxes = (source: ContactSource, entry: number): readonly Box[] | undefined =>
  (source as Readonly<Record<number, readonly Box[] | undefined>>)[entry];
const entryValid = (source: ContactSource, entry: number): boolean => {
  const boxes = Number.isInteger(entry) ? entryBoxes(source, entry) : undefined;
  return Array.isArray(boxes) && boxes.length > 0;
};

/** The measured contact boxes of one reference; a missing table or entry is a named error. */
export function poseContactBoxes(reference: PoseContactRef): readonly Box[] {
  const source = contactSource(reference.table);
  if (!source) throw new PoseRegistrationError(`Contact table ${JSON.stringify(reference.table)} is not registered`);
  if (FLAT_TABLES.includes(reference.table)) {
    const boxes = source as unknown as readonly Box[];
    if (reference.entry !== undefined) throw new PoseRegistrationError('The flat idle envelope takes no entry');
    if (!boxes.length) throw new PoseRegistrationError('The idle envelope is empty');
    return boxes;
  }
  if (reference.entry === undefined || !entryValid(source, reference.entry)) {
    throw new PoseRegistrationError(`Contact table ${JSON.stringify(reference.table)} has no measured entry ${String(reference.entry)}`);
  }
  return entryBoxes(source, reference.entry)!;
}

function validatedBinding(binding: PoseBinding, where: string): PoseBinding {
  if (!Number.isInteger(binding.pose) || binding.pose < 0) throw new PoseRegistrationError(`${where}: pose identity must be a non-negative integer`);
  if (!Object.hasOwn(spriteSets, binding.set)) throw new PoseRegistrationError(`${where}: unknown frame set ${JSON.stringify(binding.set)}`);
  const count = spriteSets[binding.set].count;
  if (!Number.isInteger(binding.frame) || binding.frame < 0 || binding.frame >= count) {
    throw new PoseRegistrationError(`${where}: frame ${String(binding.frame)} is outside the registered ${binding.set} drawings 0..${count - 1}`);
  }
  poseContactBoxes(binding.contact);
  return binding;
}

/** Validates a registration and returns it unchanged; any missing binding, frame or zone is named. */
export function validatePoseRegistration(registration: PoseRegistration): PoseRegistration {
  if (!Object.hasOwn(spriteSets, registration.baseSet)) throw new PoseRegistrationError(`Unknown base frame set ${JSON.stringify(registration.baseSet)}`);
  const ids = new Set<number>();
  for (const binding of registration.base) {
    validatedBinding(binding, `base pose ${binding.pose}`);
    if (ids.has(binding.pose)) throw new PoseRegistrationError(`base: pose ${binding.pose} is registered twice`);
    ids.add(binding.pose);
    if (binding.set !== registration.baseSet) {
      throw new PoseRegistrationError(`base pose ${binding.pose}: set ${binding.set} does not match the declared base set ${registration.baseSet}`);
    }
  }
  for (const [kind, clip] of Object.entries(registration.clips)) {
    if ('alias' in clip) {
      if (typeof clip.alias !== 'string' || !clip.alias.length) throw new PoseRegistrationError(`${kind}: an alias must name a registered clip`);
      continue;
    }
    const poses = new Set<number>();
    for (const binding of clip.poses) {
      validatedBinding(binding, `${kind} pose ${binding.pose}`);
      if (poses.has(binding.pose)) throw new PoseRegistrationError(`${kind}: pose ${binding.pose} is registered twice`);
      poses.add(binding.pose);
      if (binding.set !== clip.set) throw new PoseRegistrationError(`${kind} pose ${binding.pose}: set ${binding.set} does not match the clip set ${clip.set}`);
    }
  }
  // Every alias must resolve to a real clip or to the base set, and the chain may not loop.
  for (const kind of Object.keys(registration.clips)) registeredClip(registration, kind);
  return registration;
}

/** The bindings a clip draws: its own registered poses, another clip's, or the base-set registration. */
export function registeredClip(registration: PoseRegistration, kind: string): { readonly set: SpriteCategory; readonly poses: readonly PoseBinding[] } {
  let name = kind;
  for (let depth = 0; depth <= Object.keys(registration.clips).length; depth++) {
    if (name === BASE_CLIP) return { set: registration.baseSet, poses: registration.base };
    const clip = registration.clips[name];
    if (!clip) throw new PoseRegistrationError(`No registered clip for ${JSON.stringify(name)}`);
    if (!('alias' in clip)) return clip;
    name = clip.alias;
  }
  throw new PoseRegistrationError(`Alias cycle while resolving ${JSON.stringify(kind)}`);
}

/** The registered binding of one base-set pose identity; an unknown pose is a named error. */
export function registeredPose(registration: PoseRegistration, pose: number): PoseBinding {
  const binding = registration.base.find(entry => entry.pose === pose);
  if (!binding) throw new PoseRegistrationError(`Pose ${pose} has no registered frame and contact geometry`);
  return binding;
}

/** The registered binding of one clip pose; a pose outside the clip's frame set is a named error. */
export function registeredClipPose(registration: PoseRegistration, kind: string, pose: number): PoseBinding {
  const clip = registeredClip(registration, kind);
  const binding = clip.poses.find(entry => entry.pose === pose);
  if (!binding) throw new PoseRegistrationError(`${kind} draws pose ${pose} outside its registered ${clip.set} set`);
  return binding;
}

const officer = (pose: number, table: PoseContactTable, entry?: number): PoseBinding =>
  ({ pose, set: 'officer', frame: pose, contact: entry === undefined ? { table } : { table, entry } });
/** One contiguous approved base-set clip: every drawing keeps its own table entry. */
const span = (from: number, count: number, table: PoseContactTable): PoseBinding[] =>
  Array.from({ length: count }, (_, index) => officer(from + index, table, table === 'officer' ? undefined : index));
/** One approved separately registered clip set: pose identity and frame are the set-local drawing index. */
const clipSet = (set: SpriteCategory): ClipPoseRegistration => ({
  set,
  poses: Array.from({ length: spriteSets[set].count }, (_, pose) => ({ pose, set, frame: pose, contact: { table: set as PoseContactTable, entry: pose } })),
});

/**
 * The pilot registration of the campaign Officer (#722): the standing idle,
 * walk C, both stances, the guards and reactions, the shot B clips, both baton
 * uppercuts, the baton pair, the lunge and the separately registered light,
 * kick, sweep and punch sets. The crouch A and low guard A carry their own
 * measured state envelopes; the high guard, the hit flash, the falling and the
 * grounded drawings, the summon cels and the lunge's idle key explicitly keep
 * the idle envelope instead of inventing a zone. The lunge redraws approved
 * baton and uppercut keys, so it aliases the base set; the folder throw redraws
 * the approved light set, so it aliases the light clip.
 */
export const OFFICER_POSE_REGISTRATION: PoseRegistration = {
  baseSet: 'officer',
  base: [
    ...span(0, 2, 'officer'),
    ...span(2, 6, 'officerWalk'),
    ...span(8, 3, 'officerShot'),
    officer(11, 'officerStates', 11),
    officer(12, 'officer'),
    officer(13, 'officerStates', 13),
    officer(14, 'officer'),
    officer(15, 'officer'),
    officer(16, 'officer'),
    ...span(17, 2, 'officer'),
    ...span(19, 1, 'officerShotDown'),
    ...span(20, 4, 'officerBaton'),
    ...span(24, 3, 'officerBatonReturn'),
    ...span(27, 5, 'officerBatonUpper'),
    ...span(32, 5, 'officerBatonUpperStand'),
  ],
  clips: {
    shot: { alias: BASE_CLIP }, shotDown: { alias: BASE_CLIP },
    baton: { alias: BASE_CLIP }, batonReturn: { alias: BASE_CLIP },
    batonUpper: { alias: BASE_CLIP }, batonUpperStand: { alias: BASE_CLIP },
    batonLunge: { alias: BASE_CLIP },
    lightLeft: clipSet('officerLight'), lightRight: clipSet('officerLight'),
    folder: { alias: 'lightLeft' },
    officerCrouchKick: clipSet('officerCrouchKick'), officerSweep: clipSet('officerSweep'),
    officerLeadKick: clipSet('officerLeadKick'), officerRearKick: clipSet('officerRearKick'),
    officerCrouchPunch: clipSet('officerCrouchPunch'),
  },
};

/**
 * The approved passive story dummy (#791, #860): the resting pose and the
 * dedicated taking-hit pose, each bound to its own measured body-and-legs
 * envelope at the handoff's approved scale and ground anchors, plus the
 * dedicated falling and grounded cels from handoff/story-dummy/fall-v1. The
 * dummy grants no action, so the registration carries no clip; both reaction
 * cels keep the taking-hit envelope explicitly so the downed and ending
 * collision data stays unchanged.
 */
export const STORY_DUMMY_POSE_REGISTRATION: PoseRegistration = {
  baseSet: 'storyDummy',
  base: [
    { pose: 0, set: 'storyDummy', frame: 0, contact: { table: 'storyDummy' } },
    { pose: 1, set: 'storyDummy', frame: 1, contact: { table: 'storyDummyStates', entry: 1 } },
    { pose: 2, set: 'storyDummy', frame: 2, contact: { table: 'storyDummyStates', entry: 1 } },
    { pose: 3, set: 'storyDummy', frame: 3, contact: { table: 'storyDummyStates', entry: 1 } },
  ],
  clips: {},
};

/**
 * The approved Animator work-in-progress art: the two idle cels share one
 * stable measured standing envelope, the four-point crouch, airborne fall and
 * grounded pose bind their measured state envelopes, and each of the seven
 * upright-walk cels binds its own measured envelope (#830, #832). The fall
 * envelope starts at the handoff's 31 px boot clearance so the airborne
 * silhouette hugs the drawn cel while the model rides its real elevation, and
 * its trailing outline is clamped so the wide body stays inside the composition
 * band at the fall-slide targets near either arena boundary. The guards and
 * the dedicated crouched hit (#833) follow the walk cels and bind their own
 * measured envelopes: the standing guard, the crouching guard and the low hurt
 * cel each collide with the silhouette of their own drawing. The four standing
 * claw cels follow them, both Light clips explicitly reusing the base
 * registration so their strut and idle recovery drawings keep the same
 * registered envelopes. The crouching two-foot kick (#842) follows the claw
 * cels: the four approved cels — lean, load, press and the two-boot extend —
 * register at their handoff anchors and scales on the shared root and the
 * normal floor, each bound to its measured silhouette bands, and the extend
 * cel carries the one two-boot contact zone. The high two-foot kick (#849)
 * owns the separately registered five-cel `animatorHighKick` set, so its
 * lean, load, press, rise and extend drawings carry their own measured
 * envelopes without colliding with other milestone asset indices. The airborne
 * Air Wheel (#884) owns the separately registered six-cel `animatorAirWheel`
 * set: each cel keeps the handoff's pinned pelvis anchor x and registers on
 * its own support line — the lowest visible pixel for the airborne drawings,
 * the pinned floor contact for the four-point landing — so the shared root
 * stays consistent from the loaded crouch through the leap to the landing,
 * and the two kicks carry their measured extended-leg strike zones. The
 * two-paw claw pounce (#886) owns the separate four-cel `animatorClawPounce`
 * set: the approved idle and crouch drawings keep their existing envelopes and
 * the airborne windup and committed slash bind their own measured envelopes.
 * The standing and crouching Light bites (#907) own the separate three-cel
 * `animatorStandingBite` and `animatorCrouchingBite` sets: the reused idle and
 * crouch keep their base envelopes and the open-jaw and snapped cels bind their
 * own measured envelopes. Grants, input and the strike zones stay for the
 * companion release task #908.
 * The brick toss (#890) owns the separate six-cel `animatorBrickPocket` set:
 * the approved idle keeps its base envelope and the covered-pocket search, the
 * one-brick reveal, the overhead windup, the empty release and the bent
 * follow-through settle register at their pinned support-line anchors and
 * scales, each bound to its measured silhouette bands; the brick itself is the
 * independent `animatorBrick` prop sprite with no pose geometry. Grants, input
 * and the release launcher stay for the companion release task #891.
 * The off-screen claw jump (#895) owns the separate five-cel
 * `animatorEdgeReturn` set: the approved idle and crouch keep their existing
 * envelopes, the calibrated edge takeoff binds its own measured bands at the
 * pinned 0.49 support-line anchor, and the returning windup and strike reuse
 * the claw-pounce drawings and envelopes #886 registered for the identical
 * pixels and anchors. Each move's timing and geometry stay separately
 * authored; grants, input and the runtime trajectory stay for the companion
 * task #896.
 * The two approved crouch-jump bites (#916) own the separate four-cel
 * `animatorHopDart` and `animatorHopRise` sets: each reuses the canonical
 * grounded crouch as its launch pose and the identical recovery tuck cel
 * #895 registered, and the open-jaw and closed-jaw cels of the forward dart
 * and the rising bite register at their pinned per-source scales and
 * support-line anchors with their own measured envelopes. Both closed jaws
 * carry the measured mouth contact envelope the companion runtime task #917
 * consumes; the art slice grants nothing, so no catalog attack, command route
 * or CPU selection names either clip.
 */
export const ANIMATOR_POSE_REGISTRATION: PoseRegistration = {
  baseSet: 'animator',
  base: [
    { pose: 0, set: 'animator', frame: 0, contact: { table: 'animator' } },
    { pose: 1, set: 'animator', frame: 1, contact: { table: 'animator' } },
    { pose: 2, set: 'animator', frame: 2, contact: { table: 'animatorStates', entry: 2 } },
    { pose: 3, set: 'animator', frame: 3, contact: { table: 'animatorStates', entry: 3 } },
    { pose: 4, set: 'animator', frame: 4, contact: { table: 'animatorStates', entry: 4 } },
    ...Array.from({ length: 7 }, (_, index): PoseBinding => ({
      pose: 5 + index, set: 'animator', frame: 5 + index, contact: { table: 'animatorWalk', entry: index },
    })),
    { pose: 12, set: 'animator', frame: 12, contact: { table: 'animatorStates', entry: 12 } },
    { pose: 13, set: 'animator', frame: 13, contact: { table: 'animatorStates', entry: 13 } },
    { pose: 14, set: 'animator', frame: 14, contact: { table: 'animatorStates', entry: 14 } },
    ...Array.from({ length: 4 }, (_, index): PoseBinding => ({
      pose: 15 + index, set: 'animator', frame: 15 + index, contact: { table: 'animatorStates', entry: 15 + index },
    })),
    { pose: 19, set: 'animator', frame: 19, contact: { table: 'animatorCrouchKick', entry: 19 } },
    { pose: 20, set: 'animator', frame: 20, contact: { table: 'animatorCrouchKick', entry: 20 } },
    { pose: 21, set: 'animator', frame: 21, contact: { table: 'animatorCrouchKick', entry: 21 } },
    { pose: 22, set: 'animator', frame: 22, contact: { table: 'animatorCrouchKick', entry: 22 } },
  ],
  clips: {
    animatorLightLeft: { alias: BASE_CLIP }, animatorLightRight: { alias: BASE_CLIP },
    animatorCrouchKick: { alias: BASE_CLIP },
    animatorHighKick: clipSet('animatorHighKick'),
    animatorAirWheel: clipSet('animatorAirWheel'),
    animatorClawPounce: clipSet('animatorClawPounce'),
    animatorStandingBite: clipSet('animatorStandingBite'),
    animatorCrouchingBite: clipSet('animatorCrouchingBite'),
    animatorHopDart: clipSet('animatorHopDart'),
    animatorHopRise: clipSet('animatorHopRise'),
    animatorBrickPocket: clipSet('animatorBrickPocket'),
    animatorEdgeReturn: clipSet('animatorEdgeReturn'),
  },
};

/**
 * The approved Slider base kit v2 (#944): the stance-A idle keeps the measured
 * standing envelope of the flat `slider` table, each of the four ordered
 * walking cels binds its own measured envelope in `sliderWalk` (the same
 * per-cel registration the Officer walk C and the Animator strut carry), and
 * the crouch, both rock-horns guards, the dedicated hurt, the falling and the
 * grounded/KO poses each bind their measured state envelope in `sliderStates`.
 * Every drawing keeps the handoff's own anchor and scale, so the approved
 * floor alignment and the preflight-checked apparent scale ride the frames
 * unchanged. The #947 rock-horns jab clips join as registered clips of this
 * same registration on the shared five-cel `sliderJabs` set: each clip binds
 * its own clip-local poses — the far anatomical left preparation and contact,
 * the near anatomical right preparation and contact, and the deadpan
 * double-horns finish, plus both approved two-hit recompositions (left → right
 * and right → left) as their own media clips — to their measured envelopes,
 * with the calibrated fingertip zones of both contacts in the ledger for the
 * companion runtime task #948. The art slice grants nothing, so no catalog
 * attack, command route or CPU selection names a clip.
 * The #962 standing double-palm Encore joins as the registered five-cel
 * `sliderEncore` clip of this same registration: the listening windup, the
 * committed drive, the sole double-palm contact, the release and the recoil
 * keep the base kit's own anchor and the calibrated kit scale, and each cel
 * binds its own measured envelope — the sole contact cel carries the one
 * palm-merged strike zone both visible palms share. The drawn step's runtime
 * root travel stays for the companion runtime task #962.
 * The #964 crouching rock-horns jab joins as the registered four-cel
 * `sliderCrouchJab` clip of this same registration: the reused kit crouch,
 * the preparation, the straight rock-horns contact of the anatomical right
 * arm and the recovery keep the base kit's crouch anchor and the calibrated
 * kit scale, and the sole contact cel carries the one merged horn-tip strike
 * zone both visible horns share. The Down + Light route and the grants stay
 * for the runtime task #964; CPU selection stays #965.
 * The #970 standing Normie Nightmare scream joins as the registered three-cel
 * `sliderScream` clip of this same registration: the rock-horns inhale windup
 * re-uses the approved jab coda drawing, the forward scream release keeps its
 * own pinned source scale and anchor, and the recovery re-uses the kit idle —
 * the windup and idle keep the kit's registered envelopes verbatim and the
 * release cel binds its own measured envelope with the sole wave strike zone.
 * The #973 Underfoot knee slide joins as the registered four-cel
 * `sliderKneeSlide` clip of this same registration: the drive, the
 * two-kneepad slide, the leading-knee contact and the planted-boot recovery
 * keep the handoff's own anchors and the calibrated kit scale, and each cel
 * binds its own measured envelope. CPU selection stays #974.
 * The #975 Hair Whirl joins as the registered four-cel `sliderHairWhirl`
 * clip of this same registration: the reused idle, the reach body with the
 * distal lock split off, the pull and the recovered idle keep the handoff's
 * own anchors and the calibrated kit scale. CPU selection stays #976.
 * The #979 Double Plunge joins as the registered four-cel `sliderDoublePlunge`
 * clip of this same registration: the reverse-load, the airborne reverse, the
 * corrected aim and the two-dagger thrust keep the handoff drawings and the
 * calibrated kit scale, with each runtime anchor planted on the lowest boot so
 * the fight-model arc can lift the body. The named slider policy selects it under #980.
 * The #981 standing knee joins as the registered `sliderKnee` clip of this
 * same registration on the three-cel `sliderStandingKnee` set: the dip
 * preparation, the raised-knee contact and the stand-down recovery keep the
 * handoff's own anchors and the calibrated kit scale, each cel binds its own
 * measured envelope, and the sole contact cel carries the one measured knee
 * zone. The clip's recoil and feet-settle cels redraw the contact and dip
 * drawings through the same pose identities, exactly like the Underfoot
 * slide's settle cel.
 * The #982 jumping knee joins as the registered `sliderKneeJump` clip on the
 * four-cel `sliderJumpingKnee` set: the shared dip preparation (the certified
 * exact copy of the standing knee's dip drawing), the takeoff lift, the
 * airborne knee contact and the landing keep the handoff's own anchors and
 * scales, and the sole contact cel carries the one measured airborne knee
 * zone. The recovery returns to the kit idle.
 * The #977 standing Mane Windmill joins as the registered four-cel
 * `sliderManeWindmill` clip of this same registration: the downward pass, the
 * backswing, the forward mane lash and the reused kit idle keep the handoff's
 * own anchors and the calibrated kit scale, each cel binds its own measured
 * envelope, and the lash cel carries the measured extended-mane strike zone
 * the runtime move plays three times. CPU selection stays #978.
 */
/**
 * The approved Grandma base kit v1 (#1021): the two idle cels share the
 * measured standing envelope of the flat `grandma` table, each of the four
 * ordered walking cels binds its own measured envelope in `grandmaWalk`, and
 * the crouch, both guards, the dedicated hurt, the falling and the
 * grounded/KO poses each bind their measured state envelope in
 * `grandmaStates`. Every drawing keeps the handoff's own anchor and scale.
 * The #1027 standing near-hand light palm and the #1029 standing heavy
 * double-palm join as the registered three-cel `grandmaNearPalm` and
 * `grandmaDoublePalm` clips of this same registration: the reused approved
 * idle-a cel keeps the base kit's standing envelope verbatim, and the open
 * preparation and the contact drawings register at their pinned
 * attack-package anchors and scales, each bound to its own measured
 * silhouette bands. The sole contact cel carries the one calibrated strike
 * zone — the crossed near sleeve for the light, the together-opening palm
 * pair for the heavy; the windup and the return stay inactive.
 * The #1028 far-hand light palm joins as the registered two-cel
 * `grandmaFarPalm` clip of this same registration: the open-hands preparation
 * and the far-palm contact keep the kit's own anchors and the standing kit
 * scale, each cel binds its own measured envelope on the kit's standing band
 * edges, and the contact cel carries the measured palm zone the runtime move
 * plays once. The two palms share the one light-side alternation.
 * The #1030 standing lead-kick scuff joins as the registered two-cel
 * `grandmaScuff` clip of this same registration: the kick-open preparation and
 * the scuff contact keep the kit's own anchors and the standing kit scale,
 * each cel binds its own measured envelope on the kit's standing band edges,
 * and the contact cel carries the measured low shoe zone the runtime move
 * plays once. The kicked shoe extends the drawing while the root and the other
 * shoe stay the planted floor support.
 * The #1031 standing rear-kick boot joins as the registered two-cel
 * `grandmaBoot` clip of this same registration: the kick-open preparation and
 * the boot contact keep the kit's own anchors and the standing kit scale,
 * each cel binds its own measured envelope on the kit's standing band edges,
 * and the contact cel carries the measured raised-shoe zone the runtime move
 * plays once. The raised shoe extends the drawing while the root and the
 * supporting boot stay the planted floor support.
 * The #1032 crouching light palm joins as the registered two-cel
 * `grandmaLowPalm` clip of this same registration: the low-open preparation
 * and the low-palm contact keep the kit's own anchors and the crouching kit
 * scale, each cel binds its own measured envelope on the kit's crouch band
 * edges, and the contact cel carries the measured open-palm zone the runtime
 * move plays once. Every phase keeps the crouched silhouette below the
 * standing idle crown while the root and both boots stay the planted floor
 * support.
 * The #1034 crouching Lead Kick joins as the registered two-cel
 * `grandmaLowNudge` clip of this same registration: the low-kick-open
 * preparation and the low-nudge contact keep the kit's own anchors and the
 * crouching kit scale, each cel binds its own measured envelope on the kit's
 * crouch band edges, and the contact cel carries the measured raised-shoe
 * zone the runtime move plays once. Every phase keeps the crouched silhouette
 * below the standing idle crown while the root and the supporting boot stay
 * the planted floor support.
 * The #1033 crouching heavy palm joins as the registered two-cel
 * `grandmaLowRise` clip of this same registration: the low-open preparation
 * and the raised open palm keep the kit's own anchors and crouching kit
 * scales, each cel binds its own measured envelope on the kit's crouch band
 * edges, and the contact cel carries the measured raised-palm zone the
 * runtime move plays once. Every phase keeps the crouched silhouette below
 * the standing idle crown while the root and both boots stay the planted
 * floor support.
 * The #1036 Ticket No. 111 cast joins as the registered two-cel
 * `grandmaTicket` clip of the kit's standing registration: the call
 * preparation and the point gesture keep the kit's own anchors and the
 * standing kit scale, each cel binds its own measured envelope on the kit's
 * standing band edges, and the casting gesture carries no hit zone — the one
 * blockable contact belongs to the flying ticket projectile the point gesture
 * releases.
 * The #1035 crouching sweep joins as the registered two-cel
 * `grandmaLowSweep` clip of this same registration: the low-kick-open
 * preparation and the grounded sweep contact keep the kit's own anchors and
 * crouching kit scales, each cel binds its own measured envelope on the
 * kit's crouch band edges, and the contact cel carries the measured low
 * sweep zone the runtime move plays once with the declared whole-body
 * advance.
 */export const GRANDMA_POSE_REGISTRATION: PoseRegistration = {
  baseSet: 'grandma',
  base: [
    { pose: 0, set: 'grandma', frame: 0, contact: { table: 'grandma' } },
    { pose: 1, set: 'grandma', frame: 1, contact: { table: 'grandma' } },
    ...Array.from({ length: 4 }, (_, index): PoseBinding => ({
      pose: 2 + index, set: 'grandma', frame: 2 + index, contact: { table: 'grandmaWalk', entry: index },
    })),
    ...Array.from({ length: 6 }, (_, index): PoseBinding => ({
      pose: 6 + index, set: 'grandma', frame: 6 + index, contact: { table: 'grandmaStates', entry: 6 + index },
    })),
  ],
  clips: {
    grandmaNearPalm: clipSet('grandmaNearPalm'),
    grandmaFarPalm: clipSet('grandmaFarPalm'),
    grandmaDoublePalm: clipSet('grandmaDoublePalm'),
    grandmaScuff: clipSet('grandmaScuff'),
    grandmaBoot: clipSet('grandmaBoot'),
    grandmaLowPalm: clipSet('grandmaLowPalm'),
    grandmaLowNudge: clipSet('grandmaLowNudge'),
    grandmaLowRise: clipSet('grandmaLowRise'),
    grandmaTicket: clipSet('grandmaTicket'),
    grandmaQueue: clipSet('grandmaQueue'),
    grandmaLowSweep: clipSet('grandmaLowSweep'),
    grandmaUmbrellaPop: clipSet('grandmaUmbrellaPop'),
    grandmaUmbrellaPoke: clipSet('grandmaUmbrellaPoke'),
    grandmaUmbrellaBoomerang: clipSet('grandmaUmbrellaBoomerang'),
    grandmaUmbrellaFlight: clipSet('grandmaUmbrellaFlight'),
    grandmaStoolBackflip: clipSet('grandmaStoolBackflip'),
    grandmaLowTumble: clipSet('grandmaLowTumble'),
    grandmaTrolleyRide: clipSet('grandmaTrolleyRide'),
    grandmaTrolleyWrap: clipSet('grandmaTrolleyWrap'),
  },
};

/**
 * The approved Bandit base kit v1 (#1043): the two idle cels share the
 * measured standing envelope of the flat `bandit` table, each of the four
 * ordered walking cels binds its own measured envelope in `banditWalk`, and
 * the crouch, both guards, the dedicated hurt, the falling and the
 * grounded/KO poses each bind their measured state envelope in `banditStates`.
 * Every drawing keeps the handoff's own anchor and scale. The #1051 standing
 * near-hand light straight joins as the registered three-cel
 * `banditNearStraight` clip of this same registration: the reused approved
 * idle-a cel keeps the base kit's standing envelope verbatim, and the hand-load
 * preparation and the near-straight contact register at their pinned
 * normals-package anchors and scales, each bound to its own measured
 * silhouette bands. The sole contact cel carries the one calibrated near-sleeve
 * mid zone; the windup and the return stay inactive. The #1052 standing
 * far-hand light straight joins as the registered three-cel
 * `banditFarStraight` clip of this same registration: the reused approved
 * idle-a cel keeps the base kit's standing envelope verbatim, and the hand-load
 * preparation and the far-straight contact register at their pinned
 * normals-package anchors and scales, each bound to its own measured
 * silhouette bands. The sole contact cel carries the one calibrated far-sleeve
 * mid zone while the ring hand stays close to the coat; the windup and the
 * return stay inactive. The two straights share the one light-side alternation.
 * The #1053 standing downward heavy joins as the registered three-cel
 * `banditHeavyDrop` clip of this same registration: the reused approved
 * idle-a cel keeps the base kit's standing envelope verbatim, and the hand-load
 * preparation and the heavy-drop contact register at their pinned
 * normals-package anchors and scales, each bound to its own measured
 * silhouette bands. The sole contact cel carries the one calibrated downward
 * mid zone across the lowered working arm while the authored shoulder tilt
 * and planted partner foot stay on the shared ground line; the windup and the
 * return stay inactive. The #1054 standing Lead Kick joins as the registered
 * three-cel `banditShoeNudge` clip of this same registration: the reused
 * approved idle-a cel keeps the base kit's standing envelope verbatim, and the
 * kick-load preparation and the shoe-nudge contact register at their pinned
 * normals-package anchors and scales, each bound to its own measured
 * silhouette bands. The sole contact cel carries the measured shoe zone at
 * visible low-body height while the supporting sole stays on the shared ground
 * line and the root stays fixed; the windup and the return stay inactive. The
 * #1055 standing Rear Kick joins as the registered three-cel `banditShoePress`
 * clip of this same registration: the reused approved idle-a cel keeps the
 * base kit's standing envelope verbatim, and the kick-load preparation and the
 * shoe-press contact register at their pinned normals-package anchors and
 * scales, each bound to its own measured silhouette bands. The sole contact
 * cel carries the measured raised-shoe zone at the higher mid band while the
 * supporting sole stays on the shared ground line; the windup and the return
 * stay inactive. The #1056 crouching light straight joins as the registered
 * three-cel `banditLowStraight` clip of this same registration: the reused
 * approved crouch cel keeps the base kit's crouch envelope verbatim, and the
 * low-hand-load preparation and the low-straight contact register at their
 * pinned normals-package anchors and scales, each bound to its own measured
 * crouched silhouette bands. The sole contact cel carries the measured
 * extended-sleeve mid zone while the crouch silhouette and both soles stay
 * grounded throughout; the windup and the return stay inactive. The #1057
 * crouching rising heavy joins as the registered three-cel `banditLowRising`
 * clip of this same registration: the reused approved crouch cel keeps the
 * base kit's crouch envelope verbatim, and the low-hand-load preparation and
 * the low-rising contact register at their pinned normals-package anchors and
 * scales, each bound to its own measured crouched silhouette bands. The sole
 * contact cel carries the measured raised-fist mid zone while the knees stay
 * bent and both soles stay grounded throughout; the windup and the return
 * stay inactive.
 */
export const BANDIT_POSE_REGISTRATION: PoseRegistration = {
  baseSet: 'bandit',
  base: [
    { pose: 0, set: 'bandit', frame: 0, contact: { table: 'bandit' } },
    { pose: 1, set: 'bandit', frame: 1, contact: { table: 'bandit' } },
    ...Array.from({ length: 4 }, (_, index): PoseBinding => ({
      pose: 2 + index, set: 'bandit', frame: 2 + index, contact: { table: 'banditWalk', entry: index },
    })),
    ...Array.from({ length: 6 }, (_, index): PoseBinding => ({
      pose: 6 + index, set: 'bandit', frame: 6 + index, contact: { table: 'banditStates', entry: 6 + index },
    })),
  ],
  clips: {
    banditNearStraight: clipSet('banditNearStraight'),
    banditFarStraight: clipSet('banditFarStraight'),
    banditHeavyDrop: clipSet('banditHeavyDrop'),
    banditShoeNudge: clipSet('banditShoeNudge'),
    banditShoePress: clipSet('banditShoePress'),
    banditLowStraight: clipSet('banditLowStraight'),
    banditLowRising: clipSet('banditLowRising'),
    banditLowShoe: clipSet('banditLowShoe'),
    banditLowSweep: clipSet('banditLowSweep'),
    banditBellyShove: clipSet('banditBellyShove'),
    banditHeadlong: clipSet('banditHeadlong'),
    banditGroundWave: clipSet('banditGroundWave'),
    banditSkyBelly: clipSet('banditSkyBelly'),
    banditTumble: clipSet('banditTumble'),
    banditFloorTile: clipSet('banditFloorTile'),
    banditNineCan: clipSet('banditNineCan'),
    banditSideThrow: clipSet('banditSideThrow'),
  },
};

/**
 * The approved Angelika base kit v1 (#1092): the two idle cels share the
 * measured standing envelope of the flat `angelika` table, each of the four
 * ordered walking cels binds its own measured envelope in `angelikaWalk`, and
 * the crouch, both guards, the dedicated hurt, the falling and the grounded/KO
 * poses each bind their measured state envelope in `angelikaStates`. Every
 * drawing keeps the handoff's own anchor and scale. The #1094 far-hand
 * backhand joins as the registered three-cel `angelikaFarBackhand` clip of
 * this same registration: the reused approved idle-a cel keeps the base kit's
 * standing envelope verbatim, and the light-load preparation and the
 * far-backhand contact register at their pinned normals-package anchors and
 * scales (0.312 and 0.386), each bound to its own measured standing
 * silhouette bands. The sole contact cel carries the one calibrated far-sleeve
 * chest-high zone while the near hand stays held back and both slippers stay
 * grounded throughout; the windup and the return stay inactive. The #1096
 * standing Lead Kick joins as the registered three-cel `angelikaToeNudge`
 * clip: the toe-load preparation and the toe-nudge contact register at their
 * pinned normals-package anchors and scales, each bound to its own measured
 * silhouette bands, with the measured front-slipper zone at visible shin
 * height while the rear support stays on the shared ground line and the root
 * stays fixed; its preparation and return stay inactive too. The #1098
 * crouching light palm shove joins as the registered three-cel
 * `angelikaCrouchShoo` clip: the reused approved crouch cel keeps the base
 * kit's crouch envelope verbatim, and the low-hand-load preparation and the
 * crouch-shoo contact register at their pinned normals-package anchors and
 * scales, each bound to its own measured crouched silhouette bands. The sole
 * contact cel carries the measured open-hand mid zone at the marked contact
 * while the low stance and both anchored slippers stay grounded; its
 * preparation and return stay inactive too. The #1099 crouching rising elbow
 * joins as the registered three-cel `angelikaCrouchElbow` clip of this same
 * registration: the reused approved crouch cel keeps the base kit's crouch
 * envelope verbatim, and the low-hand-load preparation and the crouch-elbow
 * contact register at their pinned normals-package anchors and scales, each
 * bound to its own measured crouched silhouette bands. The sole contact cel
 * carries the measured folded-arm mid zone at the marked elbow point, with
 * the other hand below the attack, while the low stance and both anchored
 * slippers stay grounded; its preparation and return stay inactive too. The
 * #1101 crouching rear-kick sweep joins as the registered three-cel
 * `angelikaCrouchSweep` clip of this same registration: the reused approved
 * crouch cel keeps the base kit's crouch envelope verbatim, and the
 * sweep-load preparation and the crouch-sweep contact register at their
 * pinned normals-package anchors and scales, each bound to its own measured
 * crouched silhouette bands. The sole contact cel carries the measured
 * sweeping-slipper low zone at the marked floor-level contact while the
 * support stays under the folded knee and both anchored slippers stay
 * grounded; its preparation and return stay inactive too. The
 * #1100 crouching Lead Kick «Ноги убери» joins as the registered
 * three-cel `angelikaCrouchSlipNudge` clip: the reused approved crouch cel
 * keeps the base kit's crouch envelope verbatim, and the low-kick-load
 * preparation and the crouch-slip-nudge contact register at their pinned
 * normals-package anchors and scales, each bound to its own measured
 * crouched silhouette bands. The sole contact cel carries the measured
 * front-slipper low zone at the marked contact near the floor while the
 * visible rear slipper stays on the shared ground line and the root stays
 * planted; its preparation and return stay inactive too. The
 * #1095 standing Heavy shoulder bump joins as the registered three-cel
 * `angelikaShoulderBump` clip of this same registration: the reused approved
 * idle-a cel keeps the base kit's standing envelope verbatim, and the
 * heavy-load preparation and the shoulder-bump contact register at their
 * pinned normals-package anchors and scales, each bound to its own measured
 * standing silhouette bands. The sole contact cel carries the measured
 * front-shoulder zone around the marked contact while the root takes its
 * short committed advance; the preparation, recoil and return stay inactive.
 * The #1097 standing Rear Kick joins as the registered three-cel
 * `angelikaRehearsalKick` clip of this same registration: the reused approved
 * idle-a cel keeps the base kit's standing envelope verbatim, and the
 * rear-load preparation and rehearsal-kick contact register at their pinned
 * normals-package anchors and scales, each bound to its own measured standing
 * silhouette bands. The sole contact cel carries the measured waist-height
 * slipper mid zone at the marked contact while the front supporting slipper
 * stays on the shared ground line and the root stays planted; its preparation
 * and return stay inactive.
 * The #1093 near-hand shooing slap joins as the registered three-cel
 * `angelikaNearPalm` clip of the same registration: the light-load
 * preparation and the near-palm contact register at their pinned
 * normals-package anchors and scales (0.312 and 0.386), each bound to its own
 * measured standing silhouette bands, and the sole contact cel carries the
 * one calibrated near-sleeve close mid zone while the far hand stays tucked
 * and both slippers stay grounded throughout. Every windup and return stays
 * inactive. The shared wake-up route still rises through the declared crouch.
 */
export const ANGELIKA_POSE_REGISTRATION: PoseRegistration = {
  baseSet: 'angelika',
  base: [
    { pose: 0, set: 'angelika', frame: 0, contact: { table: 'angelika' } },
    { pose: 1, set: 'angelika', frame: 1, contact: { table: 'angelika' } },
    ...Array.from({ length: 4 }, (_, index): PoseBinding => ({
      pose: 2 + index, set: 'angelika', frame: 2 + index, contact: { table: 'angelikaWalk', entry: index },
    })),
    ...Array.from({ length: 6 }, (_, index): PoseBinding => ({
      pose: 6 + index, set: 'angelika', frame: 6 + index, contact: { table: 'angelikaStates', entry: 6 + index },
    })),
  ],
  clips: {
    angelikaNearPalm: clipSet('angelikaNearPalm'),
    angelikaFarBackhand: clipSet('angelikaFarBackhand'),
    angelikaToeNudge: clipSet('angelikaToeNudge'),
    angelikaCrouchShoo: clipSet('angelikaCrouchShoo'),
    angelikaShoulderBump: clipSet('angelikaShoulderBump'),
    angelikaCrouchElbow: clipSet('angelikaCrouchElbow'),
    angelikaCrouchSlipNudge: clipSet('angelikaCrouchSlipNudge'),
    angelikaRehearsalKick: clipSet('angelikaRehearsalKick'),
    angelikaCrouchSweep: clipSet('angelikaCrouchSweep'),
    angelikaHotSet: clipSet('angelikaHotSet'),
    angelikaBackToMark: clipSet('angelikaBackToMark'),
    angelikaStartAgain: clipSet('angelikaStartAgain'),
    angelikaStarlight: clipSet('angelikaStarlight'),
    angelikaOverheadCrack: clipSet('angelikaOverheadCrack'),
    angelikaLashBackhand: clipSet('angelikaLashBackhand'),
    angelikaLastDance: clipSet('angelikaLastDance'),
  },
};

export const SLIDER_POSE_REGISTRATION: PoseRegistration = {
  baseSet: 'slider',
  base: [
    { pose: 0, set: 'slider', frame: 0, contact: { table: 'slider' } },
    ...Array.from({ length: 4 }, (_, index): PoseBinding => ({
      pose: 1 + index, set: 'slider', frame: 1 + index, contact: { table: 'sliderWalk', entry: index },
    })),
    ...Array.from({ length: 6 }, (_, index): PoseBinding => ({
      pose: 5 + index, set: 'slider', frame: 5 + index, contact: { table: 'sliderStates', entry: 5 + index },
    })),
  ],
  clips: {
    sliderJabLeft: {
      set: 'sliderJabs',
      poses: [
        { pose: 0, set: 'sliderJabs', frame: 0, contact: { table: 'sliderJabs', entry: 0 } },
        { pose: 1, set: 'sliderJabs', frame: 1, contact: { table: 'sliderJabs', entry: 1 } },
      ],
    },
    sliderJabRight: {
      set: 'sliderJabs',
      poses: [
        { pose: 0, set: 'sliderJabs', frame: 2, contact: { table: 'sliderJabs', entry: 2 } },
        { pose: 1, set: 'sliderJabs', frame: 3, contact: { table: 'sliderJabs', entry: 3 } },
      ],
    },
    sliderJabCoda: {
      set: 'sliderJabs',
      poses: [
        { pose: 0, set: 'sliderJabs', frame: 4, contact: { table: 'sliderJabs', entry: 4 } },
      ],
    },
    sliderJabPairLR: {
      set: 'sliderJabs',
      poses: [
        { pose: 0, set: 'sliderJabs', frame: 0, contact: { table: 'sliderJabs', entry: 0 } },
        { pose: 1, set: 'sliderJabs', frame: 1, contact: { table: 'sliderJabs', entry: 1 } },
        { pose: 2, set: 'sliderJabs', frame: 2, contact: { table: 'sliderJabs', entry: 2 } },
        { pose: 3, set: 'sliderJabs', frame: 3, contact: { table: 'sliderJabs', entry: 3 } },
        { pose: 4, set: 'sliderJabs', frame: 4, contact: { table: 'sliderJabs', entry: 4 } },
      ],
    },
    sliderJabPairRL: {
      set: 'sliderJabs',
      poses: [
        { pose: 0, set: 'sliderJabs', frame: 2, contact: { table: 'sliderJabs', entry: 2 } },
        { pose: 1, set: 'sliderJabs', frame: 3, contact: { table: 'sliderJabs', entry: 3 } },
        { pose: 2, set: 'sliderJabs', frame: 0, contact: { table: 'sliderJabs', entry: 0 } },
        { pose: 3, set: 'sliderJabs', frame: 1, contact: { table: 'sliderJabs', entry: 1 } },
        { pose: 4, set: 'sliderJabs', frame: 4, contact: { table: 'sliderJabs', entry: 4 } },
      ],
    },
    sliderEncore: {
      set: 'sliderEncore',
      poses: [
        { pose: 0, set: 'sliderEncore', frame: 0, contact: { table: 'sliderEncore', entry: 0 } },
        { pose: 1, set: 'sliderEncore', frame: 1, contact: { table: 'sliderEncore', entry: 1 } },
        { pose: 2, set: 'sliderEncore', frame: 2, contact: { table: 'sliderEncore', entry: 2 } },
        { pose: 3, set: 'sliderEncore', frame: 3, contact: { table: 'sliderEncore', entry: 3 } },
        { pose: 4, set: 'sliderEncore', frame: 4, contact: { table: 'sliderEncore', entry: 4 } },
      ],
    },
    sliderCrouchJab: {
      set: 'sliderCrouchJab',
      poses: [
        { pose: 0, set: 'sliderCrouchJab', frame: 0, contact: { table: 'sliderCrouchJab', entry: 0 } },
        { pose: 1, set: 'sliderCrouchJab', frame: 1, contact: { table: 'sliderCrouchJab', entry: 1 } },
        { pose: 2, set: 'sliderCrouchJab', frame: 2, contact: { table: 'sliderCrouchJab', entry: 2 } },
        { pose: 3, set: 'sliderCrouchJab', frame: 3, contact: { table: 'sliderCrouchJab', entry: 3 } },
      ],
    },
    sliderScream: {
      set: 'sliderScream',
      poses: [
        { pose: 0, set: 'sliderScream', frame: 0, contact: { table: 'sliderScream', entry: 0 } },
        { pose: 1, set: 'sliderScream', frame: 1, contact: { table: 'sliderScream', entry: 1 } },
        { pose: 2, set: 'sliderScream', frame: 2, contact: { table: 'sliderScream', entry: 2 } },
      ],
    },
    sliderKneeSlide: {
      set: 'sliderKneeSlide',
      poses: [
        { pose: 0, set: 'sliderKneeSlide', frame: 0, contact: { table: 'sliderKneeSlide', entry: 0 } },
        { pose: 1, set: 'sliderKneeSlide', frame: 1, contact: { table: 'sliderKneeSlide', entry: 1 } },
        { pose: 2, set: 'sliderKneeSlide', frame: 2, contact: { table: 'sliderKneeSlide', entry: 2 } },
        { pose: 3, set: 'sliderKneeSlide', frame: 3, contact: { table: 'sliderKneeSlide', entry: 3 } },
      ],
    },
    sliderHairWhirl: {
      set: 'sliderHairWhirl',
      poses: [
        { pose: 0, set: 'sliderHairWhirl', frame: 0, contact: { table: 'sliderHairWhirl', entry: 0 } },
        { pose: 1, set: 'sliderHairWhirl', frame: 1, contact: { table: 'sliderHairWhirl', entry: 1 } },
        { pose: 2, set: 'sliderHairWhirl', frame: 2, contact: { table: 'sliderHairWhirl', entry: 2 } },
        { pose: 3, set: 'sliderHairWhirl', frame: 3, contact: { table: 'sliderHairWhirl', entry: 3 } },
      ],
    },
    sliderDoublePlunge: {
      set: 'sliderDoublePlunge',
      poses: [
        { pose: 0, set: 'sliderDoublePlunge', frame: 0, contact: { table: 'sliderDoublePlunge', entry: 0 } },
        { pose: 1, set: 'sliderDoublePlunge', frame: 1, contact: { table: 'sliderDoublePlunge', entry: 1 } },
        { pose: 2, set: 'sliderDoublePlunge', frame: 2, contact: { table: 'sliderDoublePlunge', entry: 2 } },
        { pose: 3, set: 'sliderDoublePlunge', frame: 3, contact: { table: 'sliderDoublePlunge', entry: 3 } },
      ],
    },
    sliderKnee: {
      set: 'sliderStandingKnee',
      poses: [
        { pose: 0, set: 'sliderStandingKnee', frame: 0, contact: { table: 'sliderStandingKnee', entry: 0 } },
        { pose: 1, set: 'sliderStandingKnee', frame: 1, contact: { table: 'sliderStandingKnee', entry: 1 } },
        { pose: 2, set: 'sliderStandingKnee', frame: 2, contact: { table: 'sliderStandingKnee', entry: 2 } },
      ],
    },
    sliderKneeJump: {
      set: 'sliderJumpingKnee',
      poses: [
        { pose: 0, set: 'sliderJumpingKnee', frame: 0, contact: { table: 'sliderJumpingKnee', entry: 0 } },
        { pose: 1, set: 'sliderJumpingKnee', frame: 1, contact: { table: 'sliderJumpingKnee', entry: 1 } },
        { pose: 2, set: 'sliderJumpingKnee', frame: 2, contact: { table: 'sliderJumpingKnee', entry: 2 } },
        { pose: 3, set: 'sliderJumpingKnee', frame: 3, contact: { table: 'sliderJumpingKnee', entry: 3 } },
      ],
    },
    sliderManeWindmill: {
      set: 'sliderManeWindmill',
      poses: [
        { pose: 0, set: 'sliderManeWindmill', frame: 0, contact: { table: 'sliderManeWindmill', entry: 0 } },
        { pose: 1, set: 'sliderManeWindmill', frame: 1, contact: { table: 'sliderManeWindmill', entry: 1 } },
        { pose: 2, set: 'sliderManeWindmill', frame: 2, contact: { table: 'sliderManeWindmill', entry: 2 } },
        { pose: 3, set: 'sliderManeWindmill', frame: 3, contact: { table: 'sliderManeWindmill', entry: 3 } },
      ],
    },
  },
};

/**
 * The measured contact geometry of one Officer clip pose: the same registration
 * the actor presentation draws. Used by the editor/profile derivation, so an
 * imported pose can never carry another drawing's envelope.
 */
export function officerPoseContact(registration: PoseRegistration, kind: string, pose: number): readonly Box[] {
  return poseContactBoxes(registeredClipPose(registration, kind, pose).contact);
}
