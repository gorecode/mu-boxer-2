import { combatData, freeze, WORKER_ATTACK_IDS, type Attack } from './combat-data.ts';
import { scaleFighterDistance } from './fighter-scale.ts';
import { CPU_POLICY_KEYS, isCpuPolicyKey, type CpuPolicyKey } from './cpu-policy-keys.ts';
import {
  ANIMATOR_POSE_REGISTRATION, ANGELIKA_POSE_REGISTRATION, BANDIT_POSE_REGISTRATION, GRANDMA_POSE_REGISTRATION, OFFICER_POSE_REGISTRATION, PoseRegistrationError, SLIDER_POSE_REGISTRATION, STORY_DUMMY_POSE_REGISTRATION, registeredClip, registeredPose,
  validatePoseRegistration, type PoseRegistration,
} from './pose-registration.ts';
import { spriteCategories, spriteSets, type SpriteCategory } from './sprite-sets.ts';
import { isUmbrellaAction } from './umbrella.ts';
import { isTrolleyAction } from './trolley.ts';
import type { CharacterId, GetupPolicy, MatchConfig, PressButton, Seat } from './types.ts';

/**
 * The fighter declarations: one validated, immutable registry that drives
 * identity, combat composition and capability discovery for every character
 * (#510). A fighter built from existing mechanics registers exactly once, here,
 * and every consumer derives its view from the same descriptor: the seat
 * resolves by character identity, the gate reads the declared grants, the
 * session picks the declared CPU policy, the presentation resolves art, idle
 * clip timing, name key and portrait. The declarations import nothing but the
 * catalog data, the art counts and the shared CPU policy key list, so the
 * boundary stays acyclic: descriptors (this file) are data, implementations
 * (abilities, brains, controllers) read them, never the other way around.
 */
export type VoluntaryAbility =
  | 'walk' | 'crouch' | 'block' | 'jump' | 'dodge' | 'dash'
  | 'jab' | 'cross' | 'heavy' | 'low' | 'upper'
  | 'leadKick' | 'rearKick' | 'crouchKick' | 'crouchSweep' | 'doublePiston' | 'heelSlide' | 'rising' | 'long'
  | 'overhand' | 'backfist' | 'ram' | 'counter'
  | 'poke' | 'sweep' | 'thrust' | 'spin' | 'overhead' | 'shove' | 'lowHigh' | 'dirtFlick' | 'shot' | 'shotDown' | 'folder' | 'baton' | 'batonReturn' | 'batonUpper' | 'batonUpperStand' | 'batonLunge'
  | 'dogSummon' | 'lightLeft' | 'lightRight' | 'officerCrouchKick' | 'officerSweep' | 'officerRearKick' | 'officerLeadKick' | 'officerCrouchPunch'
  | 'animatorLightLeft' | 'animatorLightRight' | 'animatorCrouchKick' | 'animatorHighKick' | 'animatorAirWheel' | 'animatorClawPounce' | 'animatorBrickPocket' | 'animatorEdgeReturn' | 'animatorStandingBite' | 'animatorCrouchingBite' | 'animatorHopDart' | 'animatorHopRise'
  | 'sliderJabLeft' | 'sliderJabRight' | 'sliderEncore' | 'sliderCrouchJab' | 'sliderScream' | 'sliderKneeSlide' | 'sliderHairWhirl' | 'sliderKnee' | 'sliderKneeJump' | 'sliderDoublePlunge' | 'sliderManeWindmill'
  | 'grandmaNearPalm' | 'grandmaFarPalm' | 'grandmaDoublePalm' | 'grandmaScuff' | 'grandmaBoot' | 'grandmaLowPalm' | 'grandmaLowNudge' | 'grandmaLowRise' | 'grandmaTicket' | 'grandmaQueue' | 'grandmaLowSweep' | 'grandmaUmbrellaPop'
  | 'grandmaStoolBackflip' | 'grandmaTrolleyRide' | 'grandmaLowTumble' | 'grandmaTrolleyWrap' | 'grandmaUmbrellaFlight' | 'grandmaUmbrellaPoke' | 'grandmaUmbrellaBoomerang'
  | 'banditNearStraight' | 'banditFarStraight' | 'banditHeavyDrop' | 'banditShoeNudge' | 'banditShoePress' | 'banditLowStraight' | 'banditLowRising'
  | 'banditLowShoe' | 'banditLowSweep' | 'banditBellyShove' | 'banditHeadlong' | 'banditGroundWave' | 'banditSkyBelly' | 'banditTumble'
  | 'banditFloorTile' | 'banditNineCan' | 'banditSideThrow' | 'angelikaNearPalm' | 'angelikaFarBackhand' | 'angelikaToeNudge' | 'angelikaCrouchShoo'
  | 'angelikaShoulderBump' | 'angelikaCrouchElbow' | 'angelikaCrouchSlipNudge' | 'angelikaRehearsalKick' | 'angelikaCrouchSweep' | 'angelikaHotSet' | 'angelikaBackToMark' | 'angelikaStartAgain' | 'angelikaStarlight' | 'angelikaOverheadCrack' | 'angelikaLashBackhand' | 'angelikaLastDance'
/** Authoring a descriptor failed validation; the message names the descriptor and the field. */
export class FighterDescriptorError extends Error {}
/** A seat, consumer or lookup asked for a character no registry declares. */
export class UnknownFighterError extends Error {}

/** The neutral idle presentation: poses of the base set over one cycle of durations, in ms. */
export interface IdleClip { readonly poses: readonly number[]; readonly durationsMs: readonly number[] }
/**
 * The approved walk clip: drawing indices over one stride of directed ground in
 * pixels. `set` names a different sprite category when the walk drawings live
 * outside the base set (the Boxer's four-frame strip). The Officer's walk C
 * (#504) is declared here: its signed cycle, availability through the walk
 * grant and the registered scale stay intact.
 */
export interface WalkClip { readonly set?: SpriteCategory; readonly poses: readonly number[]; readonly stride: number }
/**
 * The approved single-frame state poses, declared as drawing indices of the
 * fighter's base set (#599). Every key is optional: a state the fighter has no
 * approved art for stays undeclared and keeps the fighter's own fallback, so
 * an art set that is still incomplete never borrows another fighter's
 * drawings. `hurt`, `falling` and `down` are the follow-up handoff's states
 * (#600) and ride the same declaration.
 */
export interface StatePoses {
  readonly crouch?: number;
  readonly blockHigh?: number;
  readonly blockLow?: number;
  readonly hurt?: number;
  /** The dedicated hit drawing of a reaction that began against a grounded crouched defender (#833). */
  readonly hurtLow?: number;
  readonly falling?: number;
  readonly down?: number;
}

/**
 * The publication state of an authored production fighter declaration (#876).
 * `released` — promoted into ordinary public play, so the public versus select,
 * free-practice and campaign pickers may offer it under its own `picker` and
 * `roster` settings. `staged` — authored ahead of an intended release: it names
 * the promotion issue that tracks the release work, stays out of every public
 * picker regardless of the flags, and can carry a named CPU policy for DEV
 * staging before that release. `placeholder` — an intentional passive stand-in
 * identity (the story dummy): never publicly pickable, and a live Story chapter
 * stages it only through the explicit `temporary` encounter flag.
 */
export type FighterPublication =
  | { readonly state: 'released'; readonly issue?: never }
  | { readonly state: 'staged'; readonly issue: number }
  | { readonly state: 'placeholder'; readonly issue?: never };

/**
 * One fighter of the roster. Every field is either a reference into existing
 * combat data (vitals slot, geometry family, art sets) or the capability
 * declaration itself (commands, grants, policy). Character-specific assets,
 * strings and mechanics stay content linked by the descriptor: the i18n key and
 * the portrait path are presentation-only and never enter the rules identity.
 */
export interface FighterDescriptor {
  /** Stable unique registry id; seats resolve their fighter by this identity. */
  readonly id: string;
  /** The combat-catalog fighter slot that supplies hp and walk speed. */
  readonly vitals: 'player' | 'worker' | 'dummy';
  /** Which existing human control path the seat rides: command recognizer and movement branch. */
  readonly control: 'boxer' | 'worker';
  /** The pose-indexed hurt/face geometry family in `combatData.geometry`. */
  readonly geometry: 'boxer' | 'worker' | 'officer' | 'storyDummy' | 'animator' | 'slider' | 'grandma' | 'bandit' | 'angelika';
  /** Approved art references: base set, idle clip, optional walk clip, optional state poses and the reaction fallback. */
  readonly art: {
    /** The base sprite set that owns pose indices and pose hurt geometry. */
    readonly spriteSet: SpriteCategory;
    readonly idle: IdleClip;
    readonly walk: WalkClip | null;
    /** `poses` plays the ordinary pose selection; `idle` keeps the idle cels under every reaction and the ending. */
    readonly reactions: 'poses' | 'idle';
    /** Approved state poses by live stance; absent or partial maps keep the fighter's own fallback per state. */
    readonly states?: StatePoses;
    /**
     * The explicit pose registration (#722). When declared, every drawing of the
     * fighter resolves through it: the idle cels, the walk clip, the state poses
     * and every granted attack's cels bind their frame set, frame and measured
     * contact geometry once, and presentation and geometry read the same result.
     * Absent keeps the control-family pose fallback for fighters not yet migrated.
     */
    readonly poses?: PoseRegistration;
    /**
     * The native facing of the approved source art. Absent keeps the control
     * family's convention: the worker family ships left-facing kits, so its
     * drawings mirror when the model faces right. A right-facing kit — the
     * Slider — declares `false`, so its silhouette faces the model's own
     * direction on both seats and the measured front stays on the contact side.
     */
    readonly facesLeft?: boolean;
  };
  /** Buttons the seat's human command recognizer answers; empty is a complete idle-only fighter. */
  readonly commands: readonly PressButton[];
  /** Voluntary abilities the character owns; an empty list keeps every request safely idle. */
  readonly grants: readonly VoluntaryAbility[];
  /** Named CPU policy, validated against the shared policy key list; absent means the generic neutral policy, a safe always-idle default. */
  readonly policy?: CpuPolicyKey;
  /** Knockdown wake-up: `delay` reads the catalog hold-to-get-up policy, `natural` rises at once. */
  readonly getup: 'delay' | 'natural';
  /**
   * The explicit publication state of the authored declaration (#876): where the
   * fighter stands between staging and ordinary public play. The public versus
   * select, free-practice and campaign pickers derive their eligibility from it
   * through `fighterPubliclyPickable` and the registry's roster, so an omitted
   * flag can never expose a staged fighter; DEV surfaces that enumerate the
   * registry keep discovering every declared identity.
   */
  readonly publication: FighterPublication;
  /**
   * Whether the released fighter stays in the public versus select and
   * free-practice pickers; absent keeps it offered. A fighter a dedicated host
   * supplies explicitly (the campaign story dummy, #791) stays out of those
   * public pickers, while every surface that stages the whole registry — the
   * stand's lineup selector, the lighting lab, the viewer — keeps discovering
   * it through its id. A declaration that is not released cannot opt itself in:
   * the pickers derive eligibility from the publication state (#876).
   */
  readonly picker?: boolean;
  /** Selectable in the player-facing campaign rosters; campaign-only fighters stay out of the pickers. */
  readonly roster: boolean;
  /** Presentation-only name reference: the suffix of the `hud:names.` i18n key. */
  readonly name: { readonly key: string };
  /** Presentation-only public portrait path, resolved through the host's asset base. */
  readonly portrait: string;
}
/** The frozen registry entry: the validated descriptor plus its derived pose bound. */
export type RegisteredFighter = FighterDescriptor & { readonly poseLimit: number };

/**
 * Effect sprites a granted ability draws outside the fighter's own frame sets
 * (#940): the dirt clod, the brick and the shepherd are standalone prop sprites
 * no pose geometry follows, so no pose registration names them.
 */
const ABILITY_EFFECT_SETS: Readonly<Partial<Record<VoluntaryAbility, SpriteCategory>>> = {
  dirtFlick: 'dirtClod',
  dogSummon: 'dog',
  grandmaTicket: 'ticketProjectile',
  grandmaStoolBackflip: 'stoolProjectile',
  animatorBrickPocket: 'animatorBrick',
  sliderJabLeft: 'sliderJabReact',
  sliderJabRight: 'sliderJabReact',
  sliderScream: 'sliderScreamCross',
  sliderHairWhirl: 'sliderHairWhirlHair',
  banditGroundWave: 'banditWaveFx',
  banditSkyBelly: 'banditDustFx',
  banditFloorTile: 'banditFloorTileFx',
  // Angelika's Hot Set (#1180) draws its three tapered spike prop silhouettes beside the four-cel clip.
  angelikaHotSet: 'angelikaHotSetSpikes',
  // Preloads the left-facing unmirrored can set alongside the registered `banditNineCan` clip (#1130).
  banditNineCan: 'banditNineCanLeft',
};
/** The frame sets the shared control-family pose selection can draw (#940). */
const FALLBACK_SPRITE_SETS: Readonly<Record<'boxer' | 'worker', readonly SpriteCategory[]>> = {
  boxer: ['boxer', 'jab', 'cross', 'walk', 'sliderJabReact', 'sliderHairWhirlSpin'],
  worker: ['worker'],
};

const ABILITY_IDS: readonly VoluntaryAbility[] = ['walk', 'crouch', 'block', 'jump', 'dodge', 'dash',
  'jab', 'cross', 'heavy', 'low', 'upper', 'leadKick', 'rearKick', 'crouchKick', 'crouchSweep',
  'doublePiston', 'heelSlide', 'rising', 'long', 'overhand', 'backfist', 'ram', 'counter',
  'poke', 'sweep', 'thrust', 'spin', 'overhead', 'shove', 'lowHigh', 'dirtFlick', 'shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper',
  'batonUpperStand', 'batonLunge', 'dogSummon', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch', 'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick',
  'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise', 'sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide',
  'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill', 'grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue',
  'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang', 'banditNearStraight', 'grandmaLowNudge', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge',
  'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge',
  'angelikaCrouchShoo', 'angelikaShoulderBump',
  'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'];
/** Grants that never score: ground movement and defense. Everything else is an attack, except the dog call. */
const NON_SCORING_ABILITIES: readonly VoluntaryAbility[] = ['walk', 'crouch', 'block', 'jump', 'dodge', 'dash'];
/** Grants that are not a catalog action: movement and defense plus the timed dog call (#568). */
const NON_ATTACK_ABILITIES: readonly VoluntaryAbility[] = [...NON_SCORING_ABILITIES, 'dogSummon'];
const COMMAND_BUTTONS: readonly PressButton[] = ['light', 'heavy', 'leadKick', 'rearKick'];
const GEOMETRY_FAMILIES: readonly string[] = ['boxer', 'worker', 'officer', 'storyDummy', 'animator', 'slider', 'grandma', 'bandit', 'angelika'];
const CONTROL_FAMILIES: readonly string[] = ['boxer', 'worker'];
const STATE_POSE_KEYS: readonly string[] = ['crouch', 'blockHigh', 'blockLow', 'hurt', 'hurtLow', 'falling', 'down'];

const fail = (id: string, field: string, why: string): never => {
  throw new FighterDescriptorError(`Invalid fighter descriptor ${JSON.stringify(id)}: ${field} — ${why}`);
};
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const poseIndices = (id: string, field: string, value: unknown, limit: number, unique: boolean): number[] => {
  if (!Array.isArray(value) || !value.length || value.length > 64) return fail(id, field, 'must be a non-empty drawing index list');
  const poses = value.map(entry => {
    if (!Number.isInteger(entry) || (entry as number) < 0 || (entry as number) > limit) return fail(id, field, `drawing index must be an integer of 0..${limit}`);
    return entry as number;
  });
  if (unique && new Set(poses).size !== poses.length) return fail(id, field, 'repeats a drawing index');
  return poses;
};
const durations = (id: string, value: unknown, count: number): number[] => {
  if (!Array.isArray(value) || value.length !== count) return fail(id, 'art.idle.durationsMs', 'must name one duration per idle pose');
  const values = value.map(entry => {
    if (!finite(entry) || (entry as number) <= 0 || (entry as number) > 60000) return fail(id, 'art.idle.durationsMs', 'each duration must be a finite ms value of 0..60000');
    return entry as number;
  });
  return values;
};
const strings = (id: string, field: string, value: unknown, allowed: readonly string[]): string => {
  if (typeof value !== 'string' || !allowed.includes(value)) return fail(id, field, `must be one of ${allowed.join(', ')}`);
  return value;
};

const poseLimitOf = (set: string): number => spriteSets[set as SpriteCategory].count - 1;
/** Validates one descriptor against the catalog and the registered art; the result is frozen. */
function validateFighterDescriptor(value: FighterDescriptor): RegisteredFighter {
  const d = value as unknown as Record<string, unknown>;
  if (!d || typeof d !== 'object') throw new FighterDescriptorError('Invalid fighter descriptor: a descriptor object is required');
  if (typeof d.id !== 'string' || !d.id.length || d.id.length > 64) {
    throw new FighterDescriptorError('Invalid fighter descriptor: id must be a non-empty string of at most 64 characters');
  }
  const id = d.id;
  strings(id, 'vitals', d.vitals, Object.keys(combatData.fighters));
  strings(id, 'control', d.control, CONTROL_FAMILIES);
  strings(id, 'geometry', d.geometry, GEOMETRY_FAMILIES);
  const art = d.art as unknown as Record<string, unknown>;
  if (!art || typeof art !== 'object') return fail(id, 'art', 'must declare the approved art references');
  const set = strings(id, 'art.spriteSet', art.spriteSet, spriteCategories);
  const poseLimit = poseLimitOf(set);
  const idleRaw = art.idle as unknown as Record<string, unknown>;
  if (!idleRaw || typeof idleRaw !== 'object') return fail(id, 'art.idle', 'must declare the idle clip');
  const idlePoses = poseIndices(id, 'art.idle.poses', idleRaw.poses, poseLimit, true);
  const idle = freeze({ poses: idlePoses, durationsMs: durations(id, idleRaw.durationsMs, idlePoses.length) });
  let walk: WalkClip | null = null;
  if (art.walk !== null && art.walk !== undefined) {
    const raw = art.walk as unknown as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') return fail(id, 'art.walk', 'must be a walk clip or null');
    const walkSet = raw.set === undefined ? set : strings(id, 'art.walk.set', raw.set, spriteCategories);
    const walkLimit = poseLimitOf(walkSet);
    walk = freeze({ set: walkSet as SpriteCategory, poses: poseIndices(id, 'art.walk.poses', raw.poses, walkLimit, false),
      stride: !finite(raw.stride) || (raw.stride as number) <= 0 || (raw.stride as number) > 10000
        ? fail(id, 'art.walk.stride', 'must be a finite positive px value') : raw.stride as number });
  }
  strings(id, 'art.reactions', art.reactions, ['poses', 'idle']);
  let states: StatePoses | undefined;
  if (art.states !== undefined && art.states !== null) {
    const raw = art.states as unknown as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail(id, 'art.states', 'must be a state-to-drawing map');
    for (const [key, value] of Object.entries(raw)) {
      if (!STATE_POSE_KEYS.includes(key)) return fail(id, 'art.states', `names an unknown state ${JSON.stringify(key)}`);
      if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > poseLimit) {
        return fail(id, `art.states.${key}`, `drawing index must be an integer of 0..${poseLimit}`);
      }
    }
    states = freeze({ ...raw }) as StatePoses;
  }
  // The explicit pose registration (#722) is validated before the descriptor is
  // accepted: a missing binding, a frame outside its set, a missing measured
  // zone or a cross-set walk/state/clip drawing is an authoring error, so a live
  // actor can never draw one pose and collide with another.
  let poses: PoseRegistration | undefined;
  if (art.poses !== undefined) {
    try {
      poses = validatePoseRegistration(art.poses as PoseRegistration);
      const idleBindings = idlePoses.map(pose => registeredPose(poses!, pose));
      const idleContact = JSON.stringify(idleBindings[0]!.contact);
      if (idleBindings.some(binding => binding.set !== set || JSON.stringify(binding.contact) !== idleContact)) {
        return fail(id, 'art.poses', 'the idle clip drawings must register one shared base-set contact envelope');
      }
      if (walk) {
        for (const pose of walk.poses) {
          const binding = registeredPose(poses, pose);
          if (binding.set !== walk.set) return fail(id, 'art.poses', `walk pose ${pose} draws ${binding.set} but the clip declares ${walk.set}`);
        }
      }
      for (const [state, pose] of Object.entries(states ?? {})) {
        if (registeredPose(poses, pose).set !== set) return fail(id, 'art.poses', `state ${state} draws outside the base set ${set}`);
      }
      for (const ability of d.grants as readonly VoluntaryAbility[]) {
        if (NON_ATTACK_ABILITIES.includes(ability)) continue;
        const clip = registeredClip(poses, ability);
        for (const cel of combatData.moves[ability as Attack].cels) {
          if (!clip.poses.some(binding => binding.pose === cel.pose)) {
            return fail(id, 'art.poses', `move ${JSON.stringify(ability)} draws pose ${cel.pose} outside its registered ${clip.set} set`);
          }
        }
      }
    } catch (error) {
      if (!(error instanceof PoseRegistrationError)) throw error;
      return fail(id, 'art.poses', error.message);
    }
  }
  if (art.facesLeft !== undefined && typeof art.facesLeft !== 'boolean') {
    return fail(id, 'art.facesLeft', 'must state the source art facing explicitly as a boolean');
  }
  if (!Array.isArray(d.commands) || d.commands.some(entry => !COMMAND_BUTTONS.includes(entry as PressButton))) {
    return fail(id, 'commands', `must list the answered buttons of ${COMMAND_BUTTONS.join(', ')}`);
  }
  if (new Set(d.commands).size !== d.commands.length) return fail(id, 'commands', 'repeats a button');
  if (!Array.isArray(d.grants) || d.grants.some(entry => !ABILITY_IDS.includes(entry as VoluntaryAbility))) {
    return fail(id, 'grants', 'must list known voluntary abilities');
  }
  if (new Set(d.grants).size !== d.grants.length) return fail(id, 'grants', 'repeats an ability');
  // A granted attack must own the baseline drawings it plays. The gate drops such a
  // grant for an edited session catalog; an authoring declaration is a named error instead.
  for (const ability of d.grants as readonly VoluntaryAbility[]) {
    if (NON_ATTACK_ABILITIES.includes(ability)) continue;
    const unavailable = combatData.moves[ability as Attack].cels.find(cel => cel.pose > poseLimit);
    if (unavailable) {
      return fail(id, 'grants', `move ${JSON.stringify(ability)} references drawing index ${unavailable.pose} beyond the registered art 0..${poseLimit}`);
    }
  }
  if (d.policy !== undefined && !isCpuPolicyKey(d.policy)) {
    return fail(id, 'policy', `must name a registered CPU policy (${CPU_POLICY_KEYS.join(', ')}) or stay absent`);
  }
  strings(id, 'getup', d.getup, ['delay', 'natural']);
  if (d.picker !== undefined && typeof d.picker !== 'boolean') return fail(id, 'picker', 'must state public picker inclusion explicitly as a boolean');
  if (typeof d.roster !== 'boolean') return fail(id, 'roster', 'must state the roster selection explicitly');
  const publication = d.publication as unknown as Record<string, unknown>;
  if (!publication || typeof publication !== 'object' || Array.isArray(publication)) {
    return fail(id, 'publication', 'must declare the publication state explicitly: released, staged with its promotion issue, or placeholder');
  }
  if (publication.state === 'staged') {
    const issue = publication.issue;
    if (typeof issue !== 'number' || !Number.isSafeInteger(issue) || issue < 1) {
      return fail(id, 'publication.issue', 'must be a positive safe-integer promotion issue number');
    }
  } else if (publication.state === 'released' || publication.state === 'placeholder') {
    if (publication.issue !== undefined) return fail(id, 'publication.issue', 'requires staged publication');
  } else {
    return fail(id, 'publication.state', 'must be released, staged or placeholder');
  }
  if (publication.state === 'placeholder' && d.policy !== undefined) {
    return fail(id, 'policy', 'a passive placeholder uses the neutral default');
  }
  if (publication.state !== 'released' && (d.picker === true || d.roster === true)) {
    return fail(id, 'publication', `a ${JSON.stringify(publication.state)} declaration stays out of the public pickers and rosters: it cannot declare picker: true or roster: true`);
  }
  const name = d.name as unknown as Record<string, unknown>;
  if (!name || typeof name !== 'object' || typeof name.key !== 'string' || !name.key.length) return fail(id, 'name.key', 'must name the i18n key suffix');
  if (typeof d.portrait !== 'string' || !d.portrait.length || !d.portrait.startsWith('art/')) return fail(id, 'portrait', 'must be the public art path');
  // The registry entry carries the validated, normalized art references, not the raw input.
  return freeze({
    ...(value as FighterDescriptor),
    art: { spriteSet: set as SpriteCategory, idle, walk, reactions: art.reactions as 'poses' | 'idle', states, poses, facesLeft: art.facesLeft as boolean | undefined },
    poseLimit,
  });
}

/** One validated, immutable lookup of fighter descriptors; duplicate ids are an authoring error. */
export interface FighterRegistry {
  /** Every registered id in declaration order. */
  readonly ids: readonly string[];
  /** Ids the player-facing rosters may offer, in declaration order. */
  readonly roster: readonly string[];
  has(id: string): boolean;
  /** The frozen descriptor; an unknown id is a named error, never a silent fallback. */
  descriptor(id: string): RegisteredFighter;
}

export function defineFighterRegistry(descriptors: readonly FighterDescriptor[]): FighterRegistry {
  const byId = new Map<string, RegisteredFighter>();
  for (const descriptor of descriptors) {
    const fighter = validateFighterDescriptor(descriptor);
    if (byId.has(fighter.id)) {
      throw new FighterDescriptorError(`Invalid fighter descriptor ${JSON.stringify(fighter.id)}: duplicate registry id`);
    }
    byId.set(fighter.id, fighter);
  }
  return freeze({
    ids: [...byId.keys()],
    // Player-facing rosters offer released declarations only (#876): a staged or
    // placeholder identity never reaches the campaign pickers, flag or not.
    roster: [...byId.values()].filter(entry => entry.roster && entry.publication.state === 'released').map(entry => entry.id),
    has: (id: string): boolean => byId.has(id),
    descriptor(id: string): RegisteredFighter {
      const fighter = byId.get(id);
      if (!fighter) throw new UnknownFighterError(`Unknown fighter ${JSON.stringify(id)}: the descriptor registry does not declare this character`);
      return fighter;
    },
  });
}

/** The one descriptor registry of the game; tests may define their own with `defineFighterRegistry`. */
const BOXER = {
  id: 'boxer',
  vitals: 'player',
  control: 'boxer',
  geometry: 'boxer',
  art: {
    spriteSet: 'boxer',
    idle: { poses: [0], durationsMs: [1] },
    walk: { set: 'walk', poses: [0, 1, 2, 3], stride: 134 },
    reactions: 'poses',
  },
  commands: ['light', 'heavy', 'leadKick', 'rearKick'],
  grants: ['walk', 'crouch', 'block', 'jump', 'dodge', 'dash',
    'jab', 'cross', 'heavy', 'low', 'upper', 'leadKick', 'rearKick', 'crouchKick', 'crouchSweep',
    'doublePiston', 'heelSlide', 'rising', 'long', 'overhand', 'backfist', 'ram', 'counter'],
  policy: undefined,
  getup: 'delay',
  publication: { state: 'released' },
  roster: true,
  name: { key: 'boxer' },
  portrait: 'art/fight/boxer-0.webp',
} as const satisfies FighterDescriptor;
const WORKER = {
  id: 'worker',
  vitals: 'worker',
  control: 'worker',
  geometry: 'worker',
  art: {
    spriteSet: 'worker',
    idle: { poses: [0], durationsMs: [1] },
    walk: { poses: [21, 22, 23, 24, 25, 26], stride: 376 },
    reactions: 'poses',
  },
  commands: ['light', 'heavy', 'leadKick', 'rearKick'],
  grants: ['walk', 'crouch', 'block', 'dash',
    'poke', 'sweep', 'thrust', 'spin', 'overhead', 'shove', 'lowHigh', 'dirtFlick'],
  policy: 'worker',
  getup: 'natural',
  publication: { state: 'released' },
  roster: true,
  name: { key: 'worker' },
  portrait: 'art/fight/worker-0.webp',
} as const satisfies FighterDescriptor;
/**
 * The campaign Officer: walking with the approved shot (#504, #521), crouching
 * and guarding with the approved base state poses (#599), reacting with the
 * approved hit, fall and ground poses (#600) and calling the shepherd (#569).
 * His approved idle, walk C, shot B, down-aim (#522), state and summon cels
 * carry his whole art; both shots ride the shared gate and the per-seat
 * magazine, the crouch, guard and reaction poses ride the shared inputs, rules
 * and round flow, and the dog call rides the shared gate with the per-seat
 * calls — every other request resolves to idle in either seat. The campaign
 * fight keeps his own named policy; every other policy-less descriptor takes
 * the generic neutral default. His walk C is the declared clip: the signed
 * cycle, its availability through the walk grant and the registered scale stay
 * intact. The heavy button starts the approved baton single (#654) from a
 * stance and the return link (#655) continues a landed single; with down held it
 * starts the approved crouching launcher (#675) instead, so the crouch entry
 * rises through the baton uppercut and finishes standing. The light button
 * starts the approved standalone left and right (#651) through the shared
 * hand alternation; with up held Heavy stays the dog chord's press on every device
 * and the light button takes the approved standing launcher (#674).
 * The declared Lead Kick button answers the grounded crouching routes (#680,
 * #681) and the standing press (#678): Down without relative Back starts the
 * approved short low kick, Down with relative Back keeps the more specific
 * approved sweep route, and the plain standing press starts the approved
 * standing front-leg kick. The declared Rear Kick button starts the approved
 * standing rear-leg straight (#679) with its stronger contact and longer
 * recovery than the front-leg kick; the two leg buttons reach their own moves
 * and neither depends on the other's grant. The light button keeps the standing
 * alternation from a stance and takes the approved crouch punch (#677) while
 * down is held, without advancing that alternation. The forward → forward chord
 * with the heavy button closes distance with the approved sliding baton lunge
 * (#734) while the plain heavy press keeps the baton single and its landed return
 * link; the chord is answered only by a seat that owns the lunge.
 */
const OFFICER = {
  id: 'officer',
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: {
    spriteSet: 'officer',
    idle: { poses: [0, 1], durationsMs: [730, 590] },
    walk: { poses: [2, 3, 4, 5, 6, 7], stride: 389 },
    reactions: 'idle',
    states: { crouch: 11, blockHigh: 12, blockLow: 13, hurt: 14, falling: 15, down: 16 },
    poses: OFFICER_POSE_REGISTRATION,
  },
  commands: ['light', 'heavy', 'leadKick', 'rearKick'],
  grants: ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch'],
  policy: 'officer',
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
} as const satisfies FighterDescriptor;

/**
 * The passive story dummy (#791): the owner-selected burlap mannequin (variant A
 * with the dedicated taking-hit pose) the remaining campaign chapters stage as a
 * strictly passive opponent. It declares no command and no grant — an empty grant
 * set keeps every request safely idle — and names no policy, so a CPU seat runs
 * the generic neutral default that starts nothing: it waits with its arms
 * lowered and answers only ordinary contact through the shared reaction,
 * knockback, knockdown and grounded-KO paths. The rest pose draws while it
 * waits and the dedicated hurt drawing answers ordinary hits; the authored
 * falling cel rides the airborne or tipping knockdown window and the grounded
 * cel holds from landing through the KO and the round ending (#860), all
 * through the shared reaction state resolver and visible-bounds placement. The
 * `worker` control family mirrors the seat's
 * facing so the drawn reaction bends away from the attacker in both seats. Its
 * vitals live in the catalog's `dummy` slot: a short path to KO under a few
 * ordinary Boxer hits. The identity stays opt-in for campaign: the public
 * versus and free-practice pickers keep their existing choices, and the
 * campaign routing belongs to the separate integration issue.
 */
const STORY_DUMMY = {
  id: 'story-dummy',
  vitals: 'dummy',
  control: 'worker',
  geometry: 'storyDummy',
  art: {
    spriteSet: 'storyDummy',
    idle: { poses: [0], durationsMs: [1] },
    walk: null,
    reactions: 'idle',
    states: { hurt: 1, falling: 2, down: 3 },
    poses: STORY_DUMMY_POSE_REGISTRATION,
  },
  commands: [],
  grants: [],
  policy: undefined,
  getup: 'natural',
  publication: { state: 'placeholder' },
  picker: false,
  roster: false,
  name: { key: 'storyDummy' },
  portrait: 'art/fight/story-dummy-0.webp',
} as const satisfies FighterDescriptor;

/**
 * The Animator (#830, #832): the owner-approved feral mockup staged as a
 * distinct work-in-progress fighter on the fight stand. The base drawings are
 * two idle cels breathing as a 430 ms then 330 ms loop on one shared standing
 * envelope, the four-point crouch, the airborne fall and the grounded side pose.
 * Seven approved upright-strut cels follow them, including the final
 * weight-transfer drawing, over a signed 570 px voluntary-displacement cycle.
 * The guards and the dedicated crouched hit (#833) follow the walk cels: the
 * standing guard and crouching guard ride the shared guard control as declared
 * state poses, and the low hurt cel answers only an ordinary damage hit that
 * began against a grounded crouched Animator — every standing hit, guarded hit
 * and guard break keeps the shared idle-under-reaction fallback. The Heavy
 * button answers the plain neutral standing press through the shared hand
 * alternation with two standalone, grounded claw swipes (#843, #894), whose
 * four approved cels follow the defense set and whose recovery reuses the
 * registered strut and idle; held directions and every other state of that
 * button answer nothing, and the Light button keeps only the held-Up claw
 * pounce. The declared Lead
 * Kick button (#842) answers the grounded crouch + Lead Kick convention with
 * the approved four-cel two-foot push — the same chord the Boxer's and the
 * Officer's crouch kicks answer — and every other state of the button keeps
 * the plain Worker mapping, whose kick kinds the gate refuses while no
 * standing kick is granted. The Rear Kick button answers only a legal standing
 * grounded start with the approved grounded high two-foot kick (#849), whose
 * own five-cel registered set stages lean -> load -> press -> rise -> extend
 * and recovers back through the same cels, planted with both palms supporting
 * the contact. No combo is added: the swipes and kicks stay standalone routes
 * without a recipe. The declared Heavy button (#891) answers the grounded
 * held-Back + Heavy chord with the approved six-cel brick-pocket clip: the
 * covered-pocket search, the one-brick reveal, the overhead windup, the empty
 * release and the follow-through settle; the release spawns one independent,
 * tumbling brick from the registered launch origin on a fixed shallow arc, and
 * the plain standing Heavy stays reserved for the claw swipes (#894) — the
 * chord is answered first on every device, so both routes keep their own
 * bindings. The throw rides the shared one-live-brick limit and its own
 * release-keyed reuse cooldown, and the named `animator` CPU policy opens the
 * range beyond the advancing Air Wheel band with it through the same gate,
 * handing the engagement to the pounce once the ranged opener is spent.
 * The declared Light button (#908) answers the plain neutral standing press
 * with the approved standing bite and the held-Down press with the approved
 * crouching bite, both on the #907 three-cel registrations: the open jaw is
 * the visible preparation, the snapped jaw is the one contact, and the
 * crouching clip holds its stance through the snap and the recovery. Held Up
 * keeps the claw pounce, and a Light press under a held side direction answers
 * nothing, so the reserved chords keep their own commands. The named
 * `animator` CPU policy answers a standing or crouching target inside each
 * bite's own close band with that bite and chooses a different legal action
 * rather than chaining identical bites under an unchanged setup. The declared
 * Rear Kick button (#917) keeps the approved standing high kick on the plain
 * press and answers the held-Down chords with the two approved crouch-jump
 * bites on their #916 four-cel registrations: Down + relative Forward starts
 * the forward dart, Down with horizontal neutral the rising snap, and the
 * ambiguous chords answer nothing. The named `animator` CPU policy covers the
 * horizontal gap with the dart when the Air Wheel cannot start and punishes a
 * recovering close target with the rising snap, both bounded by their own
 * reuse memory.
 * The named `animator` CPU policy (#857) drives both CPU
 * seats through the shared gate with this registered kit alone — it closes on
 * foot, alternates the swipes at legal range, extends the standing band with
 * the high kick, answers a grounded crouching target with the crouch kick from
 * the band its zone reaches, guards a live threat (low against a low strike)
 * or backs off a spent one, and paces every offensive start with the existing
 * difficulty profiles. The release (#858) promotes the identity into ordinary
 * play: the vitals move from the stand-only `dummy` slot to the catalog's
 * combat `worker` slot, the opponent slot the campaign Officer already
 * borrows, with the same walk speed and spawn as the stand staging, and the
 * public versus select, free-practice seats and campaign rosters offer it like
 * every other released fighter, while the stand's lineup selector and every
 * other DEV surface that stages the whole registry keeps discovering it
 * through the same declaration. The Animator chapter stages this descriptor as
 * the real Story opponent; the remaining mannequin chapters keep their story
 * dummy. Dedicated standing hurt art and further attacks are later milestones;
 * every
 * approved drawing joins this set, its declared state or clip and its measured
 * envelope, with no renderer branch.
 */
const ANIMATOR = {
  id: 'animator',
  vitals: 'worker',
  control: 'worker',
  geometry: 'animator',
  art: {
    spriteSet: 'animator',
    idle: { poses: [0, 1], durationsMs: [430, 330] },
    walk: { poses: [5, 6, 7, 8, 9, 10, 11], stride: 570 },
    reactions: 'idle',
    states: { crouch: 2, falling: 3, down: 4, blockHigh: 12, blockLow: 13, hurtLow: 14 },
    poses: ANIMATOR_POSE_REGISTRATION,
  },
  commands: ['light', 'heavy', 'leadKick', 'rearKick'],
  grants: ['walk', 'crouch', 'block', 'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise'],
  policy: 'animator',
  getup: 'natural',
  publication: { state: 'released' },
  roster: true,
  name: { key: 'animator' },
  portrait: 'art/fight/animator-0.webp',
} as const satisfies FighterDescriptor;

/**
 * The Slider (Неформал) (#943): the owner-approved base kit v2 released as the
 * distinct identity slider. The eleven approved drawings (handoff
 * fighters/slider/base-kit-v2, pinned at 65dff32) stay the base art: the
 * stance-A idle holds the fighting stance on one measured standing envelope,
 * the four ordered walking cels play forward on advance and rewind on retreat
 * over a 150 px stride, the crouch and both rock-horns guards ride the shared
 * crouch and guard controls as declared state poses, and the dedicated hurt,
 * the airborne falling and the grounded side pose answer ordinary contact
 * through the shared reaction, knockdown and ending paths. Every drawing
 * keeps the handoff's own anchor and scale, so the approved floor alignment
 * and the preflight-checked apparent scale ride the frames unchanged. Jumping
 * stays outside the initial kit. Health stays in the catalog's `dummy` slot:
 * the promotion issue does not change vitals, and the slot's walk speed
 * drives the declared cycle. `publication` is released and `roster: true`, so
 * the public versus select, free-practice seats and campaign rosters offer
 * the identity like every other released fighter, while the stand's lineup
 * selector, the Animation Viewer, the Camera, Lighting and Get-up labs and
 * every other DEV surface that stages the whole registry keep discovering it
 * through the same declaration. The Slider chapter stages this descriptor as
 * the real Story opponent on the Underpass. The standing rock-horns jabs
 * (#948) answer the shared Light button and chain in either order. The
 * standing Heavy Punch answers the approved double-palm Encore (#962): the
 * plain neutral standing press starts the registered five-cel heavy through
 * the shared command and ability gates, with its listening windup, committed
 * step and one palm-merged contact. The standing Normie Nightmare scream
 * (#970) rides the shared back → forward chord with the Heavy button: the
 * registered three-cel special resolves one finite forward wave from the
 * measured mouth to its final visible reach — a short standing stagger on a
 * clean hit, an ordinary standing guard on a block, a crouch under the band,
 * an interruptible windup and a punishable recovery — and the release emits
 * the three inverted-cross crescents the wave visualizes. The standing Mane
 * Windmill (#977) rides the shared double-forward chord with the Heavy
 * button: the registered four-cel special plays three complete headbang
 * cycles with the boots planted, each forward mane lash resolving one
 * blockable mid strike of its own — three hit, block or miss outcomes per
 * execution through the shared multi-strike contract — while the downward
 * passes, the backswings and the long settle stay inactive. The named
 * `slider` policy (#978) commits that same three-swing action as a
 * situational close-range punish of a recovering grounded opponent. The named
 * `slider` CPU policy (#949) walks into jab reach, starts both standing
 * singles through the shared hand resolver and sometimes spends the legal
 * second-jab window after a confirmed first hit, and from the Encore's own
 * reach band it occasionally commits the heavy under its reuse pause. The
 * held-Down Light answers the approved crouching rock-horns jab (#964): the
 * shared crouched route starts the registered four-cel clip from the crouch
 * through the shared command and ability gates, with the held crouch kept
 * through the recovery. The plain neutral standing Lead Kick answers the
 * approved standing knee normal (#981): the shared standing route starts the
 * registered three-cel clip — the dip preparation, the one raised-knee
 * contact on the drawn drawing's measured zone and the stand-down recovery —
 * in place, through the same command and ability gates, while the reserved
 * Back → Forward Underfoot chord keeps its precedence on the same button. A
 * press under a held direction, the crouch, the guard or the air answers
 * nothing. The plain neutral standing Rear Kick answers the approved jumping
 * knee normal (#982): the shared standing route starts the registered
 * airborne clip — the dip preparation, the takeoff, the one airborne knee
 * contact on the drawn drawing's measured zone and the grounded landing
 * recovery — on its own short forward arc through the same command and
 * ability gates, without expanding the general jump grant, while the
 * standing knee's Lead Kick binding and the reserved directional chords keep
 * their own commands. The kit draws right-facing — the opposite of the
 * worker family's left-facing source art — so `facesLeft: false` declares
 * the art facing explicitly: the drawn silhouette faces the model's own
 * direction on both seats and the measured front stays on the contact side.
 * Double Plunge (#979) is the grounded Forward → Forward + Lead Kick
 * airborne special; the named slider policy selects it under #980.
 */
const SLIDER = {
  id: 'slider',
  vitals: 'dummy',
  control: 'worker',
  geometry: 'slider',
  art: {
    spriteSet: 'slider',
    idle: { poses: [0], durationsMs: [1] },
    walk: { poses: [1, 2, 3, 4], stride: 150 },
    reactions: 'idle',
    states: { crouch: 5, blockHigh: 6, blockLow: 7, hurt: 8, falling: 9, down: 10 },
    poses: SLIDER_POSE_REGISTRATION,
    facesLeft: false,
  },
  commands: ['light', 'heavy', 'leadKick', 'rearKick'],
  grants: ['walk', 'crouch', 'block', 'sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill'],
  policy: 'slider',
  getup: 'natural',
  publication: { state: 'released' },
  roster: true,
  name: { key: 'slider' },
  portrait: 'art/fight/slider-0.webp',
} as const satisfies FighterDescriptor;

/**
 * Grandma (#1021, #1020): the owner-approved base kit released as the distinct
 * identity grandma in Story, Versus and Free Practice. The twelve approved drawings (handoff
 * fighters/grandma/base-v1, pinned at 293eca0) stay the base art: the two idle
 * cels breathe as a 500 ms then 360 ms loop on one shared standing envelope,
 * the four ordered walking cels play forward on advance and rewind on retreat
 * over a 160 px stride, the crouch and both guards ride the shared crouch and
 * guard controls as declared state poses, and the dedicated hurt, the airborne
 * falling and the grounded/KO pose answer ordinary contact through the shared
 * reaction, knockdown and ending paths. Every drawing keeps the handoff's own
 * anchor; the runtime applies the #1134 scale calibration around that anchor
 * (draw scale, stride, hurt envelopes, attack zones and advances together).
 * Jump stays absent. The two standing Light palms (#1027,
 * #1028) answer through the shared hand alternation, and the #1030 standing
 * lead-kick scuff answers the declared neutral Lead Kick press. Health lives
 * in the catalog's `dummy` slot. `publication` is released and `roster: true`,
 * so the public versus select, free-practice seats and campaign rosters offer
 * the identity like every other released fighter, while the stand's lineup
 * selector, the Animation Viewer, the Camera, Lighting and Get-up labs and
 * every other DEV surface that stages the whole registry discover it through
 * the same declaration. The Story `queue` chapter stages this descriptor as
 * the real opponent in the MFC Queue arena before the Bandit chapter. The kit draws right-facing, so
 * `facesLeft: false` declares the art facing explicitly. The named `grandma`
 * CPU policy (#1026) drives either CPU seat with the complete authored kit:
 * the standing palms, kicks and committed double palm, the crouching palm,
 * nudge, rise and knockdown sweep, and both specials in their real threat
 * corridors, paced by the seeded opening draw and readable recovery windows.
 * The #1027 standing near-hand light palm joins the staged kit as its first
 * catalog attack: the declared Light button resolves through the shared hand
 * alternation to the approved `grandmaNearPalm` clip from the pinned attack
 * package (handoff fighters/grandma/attacks-v1, pinned at bc6fa9c) — the
 * reused idle-a opens, the open preparation stays inactive and the crossed
 * near sleeve carries the one close-range mid contact before the return
 * replays the same registration. The far-hand palm (#1028) holds the
 * alternation's other side. The #1029 standing heavy double-palm joins the
 * same kit: the declared Heavy button answers the plain neutral standing
 * press with the approved `grandmaDoublePalm` clip from the same pinned
 * package — the shared open preparation, the one together-opening palm-pair
 * contact on its calibrated zone, the recoil on the same drawing and the
 * return. The move is the more committed mid with the longer windup and the
 * small forward body shift the package stages; the shift rides the shared
 * advance accounting, and a Heavy press never touches the Light hand
 * alternation. The #1030 standing lead-kick scuff answers the declared
 * neutral Lead Kick press with the registered two-cel kick-open and scuff
 * clip. The #1031 standing rear-kick boot answers the declared neutral Rear
 * Kick press with the registered two-cel kick-open and boot clip. The #1032
 * crouching light palm answers the held Down + Light press with the
 * registered two-cel low-open and low-palm clip on the shared crouched route,
 * and the #1033 crouching heavy palm answers the held Down + Heavy press with
 * the registered two-cel low-open and low-rise clip on the same route, and
 * the #1034 crouching Lead Kick answers the held Down + Lead Kick press the
 * same way with the registered two-cel low-kick-open and low-nudge clip,
 * one calibrated low shoe that a crouching guard holds: the
 * preparations and the recoveries stay inactive, each one calibrated contact
 * resolves through the ordinary contact, guard and reaction systems, and the
 * held crouch carries the whole clip before the stance reads the live input
 * again. Every other button, the jump and all directional specials stay
 * absent, so the human slice answers only the neutral standing Light, Heavy,
 * Lead Kick and Rear Kick plus the crouching Down + Light, Down + Lead Kick and Down + Heavy
 * through the normal keyboard, pad and touch routes, and the #1036 Ticket
 * No. 111 special answers the relative Back → Forward + Light chord with the
 * registered two-cel call and point clip: the cast deals nothing itself, and
 * the one blockable contact belongs to the flying ticket the point gesture
 * releases. Every other button, the jump and all directional specials stay
 * absent, so the human slice answers only those routes. Public release ships
 * in #1020 with the named `grandma` policy and no rule-bearing change.
 */
const GRANDMA = {
  id: 'grandma',
  vitals: 'dummy',
  control: 'worker',
  geometry: 'grandma',
  art: {
    spriteSet: 'grandma',
    idle: { poses: [0, 1], durationsMs: [500, 360] },
    walk: { poses: [2, 3, 4, 5], stride: scaleFighterDistance('grandma', 160) },
    reactions: 'idle',
    states: { crouch: 6, blockHigh: 7, blockLow: 8, hurt: 9, falling: 10, down: 11 },
    poses: GRANDMA_POSE_REGISTRATION,
    facesLeft: false,
  },
  commands: ['light', 'heavy', 'leadKick', 'rearKick'],
  grants: ['walk', 'crouch', 'block', 'grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'],
  policy: 'grandma',
  getup: 'natural',
  publication: { state: 'released' },
  roster: true,
  name: { key: 'grandma' },
  portrait: 'art/fight/grandma-0.webp',
} as const satisfies FighterDescriptor;

/**
 * The Bandit (Бандит) (#1043): the owner-approved base kit v1 staged as a
 * distinct defensive fighter on the DEV fight stand ahead of promotion #1042.
 * The twelve approved drawings (handoff fighters/bandit/base-v1, pinned at
 * ad48f3a) are the whole art: the two idle cels breathe as a 500 ms then
 * 360 ms loop on one shared standing envelope, the four ordered walking cels
 * play forward on advance and rewind on retreat over a 144 px stride (the
 * registered 104 scene-px cycle at camera 0.72), the crouch and both guards
 * ride the shared crouch and guard controls as declared state poses, and the
 * dedicated hurt, the airborne falling and the grounded/KO pose answer
 * ordinary contact through the shared reaction, knockdown and ending paths.
 * Every drawing keeps the handoff's own anchor; the runtime applies the #1134
 * scale calibration around that anchor (draw scale, stride, hurt envelopes,
 * attack zones and advances together). Jump stays absent and health and walk
 * speed live in the catalog's `dummy` slot. `publication`
 * is released and `roster: true`, so the public versus select, free-practice
 * seats and campaign rosters offer the identity like every other released
 * fighter, while the stand lineup selector, the Animation Viewer, the Camera,
 * Lighting and Get-up labs and every other DEV surface that stages the whole
 * registry discover it through the same declaration. The public `bandit`
 * Story chapter stages this descriptor as the real opponent in the manager's
 * office before the epilogue. The kit draws right-facing, so `facesLeft:
 * false` declares the art facing explicitly. The #1051 standing near-hand light
 * straight joins as its first catalog attack and the #1052 standing far-hand
 * light straight as its second, and the #1053 standing downward heavy joins
 * as its first Heavy: the declared Light button resolves through the shared
 * hand alternation and standing melee route to the approved
 * `banditNearStraight` and `banditFarStraight` clips from the pinned normals
 * package (handoff fighters/bandit/normals-v1, pinned at 69755112), and the
 * declared Heavy button answers the plain neutral standing press with the
 * approved `banditHeavyDrop` clip from that package — the reused idle-a
 * opens, the hand-load preparation stays inactive, the working sleeve or
 * lowered arm meets one calibrated mid contact, and the same registration
 * returns through hand-load and idle-a. The downward heavy commits the
 * longer startup and recovery, carries the authored shoulder tilt and
 * planted partner foot, spends the 5 px authored follow-through and never
 * touches the Light hand alternation. The #1054 standing Lead Kick joins as
 * the declared Lead Kick button's plain neutral grounded press with the
 * approved `banditShoeNudge` clip from the same package — the reused idle-a
 * opens, the kick-load preparation stays inactive, the raised shoe meets one
 * calibrated blockable mid at low-body height while the supporting sole stays
 * grounded and the root stays fixed, and the same registration returns through
 * kick-load and idle-a. The #1055 standing Rear Kick joins as the declared Rear
 * Kick button's plain neutral grounded press with the approved
 * `banditShoePress` clip from the same package — the reused idle-a opens, the
 * kick-load preparation stays inactive, the committed high-silhouette shoe
 * meets one calibrated blockable mid at raised mid-band height while the
 * supporting sole stays grounded and the staged 5 px follow-through stays
 * inside normal body separation, and the same registration returns through
 * kick-load and idle-a. The #1056 crouching light straight joins as the
 * held-Down Light route from the ground with the approved `banditLowStraight`
 * clip from the same package — the reused crouch opens, the low-hand-load
 * preparation stays inactive, the extended far sleeve meets one calibrated
 * blockable mid while both soles stay on the crouch ground line, and the same
 * registration returns through low-hand-load and crouch while the stance
 * stays held until the recovery ends; it never moves the standing Light side
 * selector. The #1057 crouching rising heavy joins as the held-Down Heavy
 * route from the ground with the approved `banditLowRising` clip from the same
 * package — the reused crouch opens, the low-hand-load preparation stays
 * inactive, the raised fist meets one calibrated blockable mid while the
 * knees stay bent and both soles stay on the crouch ground line, and the same
 * registration returns through low-hand-load and crouch while the stance
 * stays held until the recovery ends; the neutral standing Heavy keeps its
 * own `banditHeavyDrop` route. The #1058 crouching Lead Kick joins as the
 * held-Down Lead Kick route from the ground with the approved
 * `banditLowShoe` clip from the same package — the reused crouch opens, the
 * low-kick-load preparation stays inactive, the working shoe meets one
 * calibrated blockable low near the floor while the supporting foot stays on
 * the crouch ground line, and the same registration returns through
 * low-kick-load and crouch while the stance stays held until the recovery
 * ends; the neutral standing Lead Kick keeps its own `banditShoeNudge` route.
 * The #1059 crouching Rear Kick sweep joins as the held-Down Rear Kick route
 * from the ground with the approved `banditLowSweep` clip from the same
 * package — the reused crouch opens, the low-kick-load preparation stays
 * inactive, the working leg sweeps one calibrated blockable low near the
 * floor for the ordinary knockdown and wake-up while the measured 4 -> 16 px
 * whole-body advance stays bounded by body separation and the arena wall, and
 * the same registration returns through low-kick-load and crouch while the
 * stance stays held until the recovery ends; the neutral standing Rear Kick
 * keeps its own `banditShoePress` route. The #1123 Belly Shove special joins
 * as the standing relative Back → Forward + Light route from the specials-v1
 * package (pinned at 8e40da65): the belly-load plant and puff-up opens the
 * interruptible close startup, the shirted belly meets one blockable mid
 * contact with a small root step bounded by body separation and the wall, a
 * clean hit deals modest damage with moderate pushback while guard yields a
 * smaller pushback and no crossing or knockdown, and the belly-out return
 * keeps its punishable recovery. The #1125 Running Headbutt special («С разбега»)
 * joins on the standing relative Forward → Forward + Heavy route from the
 * same pinned specials-v1 package: the planted run-load coil opens the
 * interruptible startup, the committed stride/pass/stride run spends one
 * bounded 222 px travel budget with no early hit zone, and the terminal run-hit
 * cel delivers one blockable mid forehead contact that pushes away on clean
 * hit with no side swap or knockdown; a wall or forced body separation stops
 * the run into explicit braking recovery, and blocking or an early interrupt
 * opens a punish. The #1128 Rolling knockdown and side transfer («Кувырком»)
 * joins on the standing relative Forward → Forward + Lead Kick route from
 * the same pinned specials-v1 package: deep tuck, one shared forward
 * travel/rotation roll with calibrated world scale, one blockable mid body hit
 * across the active roll frames into bounded side transfer and ordinary
 * knockdown (same-side knockdown when both landing slots cannot fit near a
 * wall), stopping in front on block into planted crouch recovery. The jump
 * and all other directional chords stay absent.
 * The named `bandit` CPU policy (#1050) drives
 * either CPU seat through the shared gate with the complete grounded normal
 * kit: the closing straights through the shared hand alternation, the downward
 * heavy, both standing kicks and the crouching straight, rising heavy, low kick
 * and sweep, paced by the seeded opening draw and the readable recovery
 * windows. The released descriptor serves the public pickers, the manager's
 * office Story chapter, Versus and Free Practice.
 */
const BANDIT = {
  id: 'bandit',
  vitals: 'dummy',
  control: 'worker',
  geometry: 'bandit',
  art: {
    spriteSet: 'bandit',
    idle: { poses: [0, 1], durationsMs: [500, 360] },
    walk: { poses: [2, 3, 4, 5], stride: scaleFighterDistance('bandit', 144) },
    reactions: 'idle',
    states: { crouch: 6, blockHigh: 7, blockLow: 8, hurt: 9, falling: 10, down: 11 },
    poses: BANDIT_POSE_REGISTRATION,
    facesLeft: false,
  },
  commands: ['light', 'heavy', 'leadKick', 'rearKick'],
  grants: ['walk', 'crouch', 'block', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'],
  policy: 'bandit',
  getup: 'natural',
  publication: { state: 'released' },
  roster: true,
  name: { key: 'bandit' },
  portrait: 'art/fight/bandit-0.webp',
} as const satisfies FighterDescriptor;

/**
 * Angelika (Анжелика) (#1090): the owner-approved base kit v1 released as the
 * distinct identity angelika. The twelve approved drawings (handoff
 * fighters/angelika/base-v1, pinned at b531642) are the whole art: the two
 * idle cels breathe as a 480 ms then 360 ms loop on one shared standing
 * envelope, the four ordered walking cels play forward on advance and rewind
 * on retreat over a calibrated 112 px stride (the registered 81 scene-px cycle
 * at camera 0.72 scaled by the runtime horizontal multiplier), the crouch and both
 * guards ride the shared crouch and guard controls as declared state poses, and
 * the dedicated hurt, the airborne falling and the grounded/KO pose answer
 * ordinary contact through the shared reaction, knockdown and ending paths.
 * Every drawing keeps the handoff's own anchor; the runtime applies the #1171
 * cutscene segment calibration around that anchor (horizontal scale, segment
 * vertical curves for stand/crouch poses, matching hurt envelopes, attack
 * zones, strides and advances), and the gameplay facing mirrors the
 * canonical right-facing art, so
 * `facesLeft: false` declares the art facing explicitly. Walk, crouch and
 * block answer the shared controls; jump stays absent. The #1094 far-hand
 * backhand joins as the declared Light button's plain neutral grounded press
 * through the shared hand alternation and standing melee route to the
 * approved `angelikaFarBackhand` clip from the pinned normals package
 * (handoff fighters/angelika/normals-v1, pinned at 296c881d) — the reused
 * idle-a opens, the light-load preparation stays inactive, the far sleeve
 * crosses the front of the robe through the opposing torso turn with the near
 * hand held back at the waist through the one calibrated chest-high contact,
 * and the same registration returns through light-load and idle-a. Until the
 * near-hand slap (#1093) is granted, the eligible installed far side repeats.
 * The #1096 standing Lead Kick «Подвинься» joins as the declared Lead Kick
 * button's plain neutral grounded press with the approved `angelikaToeNudge`
 * clip of the same pinned package — the toe-load preparation stays inactive,
 * the raised front slipper meets one calibrated blockable low at shin height
 * while the rear slipper keeps the weight and the root stays fixed, and the
 * same registration returns through toe-load and idle-a. The #1098 crouching
 * light palm shove joins as the held Down + Light route with the approved
 * `angelikaCrouchShoo` clip: the reused crouch opens, the low-hand-load
 * preparation stays inactive, the outstretched open hand meets one blockable
 * mid at the marked contact while both anchored slippers keep the ground line,
 * and the same registration returns through low-hand-load and crouch while the
 * held crouch carries the whole clip. The #1100 crouching Lead Kick «Ноги
 * убери» joins as the held Down + Lead Kick route with the approved
 * `angelikaCrouchSlipNudge` clip: the reused crouch opens, the low-kick-load
 * preparation stays inactive, the short working slipper flicks forward near
 * the floor for one blockable low at the marked contact while the visible
 * rear slipper keeps the ground line and the root stays planted, and the same
 * registration returns through low-kick-load and crouch while the held crouch
 * carries the whole clip. The #1095 standing Heavy shoulder bump
 * joins as the plain neutral grounded Heavy route with the approved
 * `angelikaShoulderBump` clip: the reused idle-a opens, the heavy-load
 * preparation stays inactive, the front shoulder meets one blockable mid at
 * the marked contact while the torso takes its short committed advance, and
 * the same registration returns through heavy-load and idle-a. The Light
 * routes keep their own grants and the generic heavy hand stays untouched.
 * The #1099 crouching rising elbow joins as the held Down + Heavy route with
 * the approved `angelikaCrouchElbow` clip: the reused crouch opens, the
 * low-hand-load preparation stays inactive, the folded arm's outer elbow
 * meets one blockable mid at the marked contact while the other hand stays
 * below the attack and both anchored slippers keep the ground line, and the
 * same registration returns through low-hand-load and crouch with the longer
 * heavy recovery while the held crouch carries the whole clip; the plain
 * neutral Heavy keeps the standing shoulder bump route.
 * The #1093 near-hand shooing slap joins
 * as the declared Light button's standing catalog attack: it resolves through
 * the shared hand alternation and standing melee route to the approved
 * `angelikaNearPalm` clip from the same pinned normals package — the reused
 * idle-a opens, the light-load preparation stays inactive, the palm crosses
 * the chest from the near sleeve through the one calibrated close mid contact
 * while the far hand stays tucked, and the same registration returns through
 * light-load and idle-a. With the far-hand backhand (#1094) granted beside
 * it, the shared hand alternation offers the near and far sides in turn.
 * The #1097 standing Rear Kick «Раз, два!» joins as the declared Rear Kick
 * button's plain neutral grounded press with the approved
 * `angelikaRehearsalKick` clip of the same pinned package — the reused
 * idle-a opens, the rear-load preparation stays inactive, the waist-height
 * slipper meets one calibrated blockable mid while the front supporting
 * slipper keeps the ground line and the root stays planted, and the same
 * registration returns through rear-load and idle-a. The #1101 crouching
 * rear-kick sweep joins as the held Down + Rear Kick route with the approved
 * `angelikaCrouchSweep` clip: the reused crouch opens, the sweep-load
 * preparation stays inactive and twists the weight over the rear support,
 * the sweeping rear slipper passes near the floor and meets one blockable
 * low at the marked contact with the ordinary knockdown on a clean hit while
 * the support stays under the folded knee and both anchored slippers keep
 * the ground line, and the same registration returns through sweep-load and
 * crouch with the long sweep recovery while the held crouch carries the
 * whole clip; the plain neutral Rear Kick takes the rehearsal kick route
 * above. The named `angelika` CPU policy (#1091) drives either CPU seat
 * through the shared gate with the complete grounded kit: the near and far
 * shoos through the shared hand alternation, the standing shoulder bump, low
 * toe nudge and committed rehearsal kick, and the crouching palm shove, rising
 * elbow, low slipper nudge and knockdown sweep. The declared attacks serve the
 * public pickers, the Story service encounter, the DEV controls, the Animation
 * Viewer and the human Versus and Free Practice seats. Jump stays absent, the
 * combat keys remain empty-handed shared controls, and the approved kit keeps
 * its release balance/profile and named difficulty pacing.
 * `publication` is released and `roster: true`, so the public versus select,
 * free-practice seats and campaign rosters offer the identity like every
 * other released fighter, while the stand's lineup selector, the Animation
 * Viewer, the Camera, Lighting and Get-up labs and every other DEV surface
 * that stages the whole registry discover it through the same declaration.
 * The public `service` chapter stages this descriptor as the real opponent in
 * the dressing room after the Slider fight.
 */
const ANGELIKA = {
  id: 'angelika',
  vitals: 'dummy',
  control: 'worker',
  geometry: 'angelika',
  art: {
    spriteSet: 'angelika',
    idle: { poses: [0, 1], durationsMs: [480, 360] },
    walk: { poses: [2, 3, 4, 5], stride: scaleFighterDistance('angelika', 112) },
    reactions: 'idle',
    states: { crouch: 6, blockHigh: 7, blockLow: 8, hurt: 9, falling: 10, down: 11 },
    poses: ANGELIKA_POSE_REGISTRATION,
    facesLeft: false,
  },
  commands: ['light', 'heavy', 'leadKick', 'rearKick'],
  grants: ['walk', 'crouch', 'block', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'],
  policy: 'angelika',
  getup: 'natural',
  publication: { state: 'released' },
  roster: true,
  name: { key: 'angelika' },
  portrait: 'art/fight/angelika-0.webp',
} as const satisfies FighterDescriptor;

/**
 * The authored production declarations, kept as literal types so the static
 * Story authoring contract derives from exactly this list (#876): the registry
 * is built from these entries and nothing else.
 */
const FIGHTER_DECLARATIONS = [BOXER, WORKER, OFFICER, STORY_DUMMY, ANIMATOR, SLIDER, GRANDMA, BANDIT, ANGELIKA] as const;

type AuthoredFighter = (typeof FIGHTER_DECLARATIONS)[number];

/**
 * The ids of a declaration union whose fighters are released and name a real
 * CPU policy — the identities a live (non-temporary) Story encounter may stage
 * as the CPU opponent (#876). A declaration without its own policy answers the
 * neutral default and starts nothing, so a route pointing at it can never play
 * the authored fight.
 */
export type LiveStoryOpponentIdsOf<Declarations> = Declarations extends
  { readonly id: infer Id; readonly publication: { readonly state: 'released' }; readonly policy: CpuPolicyKey } ? Id : never;
/** The ids of a declaration union's intentional passive stand-ins (#876). */
export type TemporaryStandInIdsOf<Declarations> = Declarations extends
  { readonly id: infer Id; readonly publication: { readonly state: 'placeholder' }; readonly policy?: undefined } ? Id : never;

/** Ids a live authored Story encounter may stage: released, policy-bearing fighters (#876). */
export type LiveStoryOpponentId = LiveStoryOpponentIdsOf<AuthoredFighter>;
/** Ids reserved for explicit temporary Story stand-ins: the passive placeholders (#876). */
export type TemporaryStandInId = TemporaryStandInIdsOf<AuthoredFighter>;

/** The one descriptor registry of the game; tests may define their own with `defineFighterRegistry`. */
export const FIGHTERS: FighterRegistry = defineFighterRegistry(FIGHTER_DECLARATIONS);

/** Roster characters in declaration order; the pickers derive their options from this. */
export function fighterRoster(source: FighterRegistry = FIGHTERS): readonly string[] { return source.roster; }

/**
 * Whether the public versus select and free-practice pickers offer the fighter
 * (#876): only a released declaration can be public, and its own `picker` flag
 * still opts it out. Omitting the flag cannot expose a staged or placeholder
 * identity — eligibility derives from the publication state, not from the flag
 * alone.
 */
export function fighterPubliclyPickable(id: CharacterId, source: FighterRegistry = FIGHTERS): boolean {
  const descriptor = source.descriptor(id);
  return descriptor.publication.state === 'released' && descriptor.picker !== false;
}

/** Every registered character in declaration order; the practice seats stage each of them (#513). */
export function fighterIds(source: FighterRegistry = FIGHTERS): readonly string[] { return source.ids; }

/** Catalog vitals of a fighter: hp and walk speed in arena units, identical rules in either seat. */
export function fighterVitals(id: CharacterId, source: FighterRegistry = FIGHTERS): { hp: number; walkSpeed: number } {
  const slot = combatData.fighters[source.descriptor(id).vitals];
  return { hp: slot.hp, walkSpeed: slot.walk };
}

/**
 * The attack moves the declaration grants: every scored ability is a catalog
 * move kind, so the moment and replay codecs validate stored actions against
 * this exact set (#516) instead of guessing a family from the seat's name. An
 * idle-only fighter grants none, and no stored action can name a move its
 * seat's occupant does not own.
 */
export function fighterAttackGrants(id: CharacterId, source: FighterRegistry = FIGHTERS): readonly Attack[] {
  return source.descriptor(id).grants.filter(grant => !NON_ATTACK_ABILITIES.includes(grant)) as readonly Attack[];
}

/**
 * The walk stride the seat's walk phase is bounded by: the declared clip's, or
 * the control family's shipped default while no clip is approved. The session's
 * cycle bookkeeping and the persistence codecs read the same rule (#516).
 */
export function fighterWalkStride(id: CharacterId, source: FighterRegistry = FIGHTERS): number {
  const d = source.descriptor(id);
  return d.art.walk?.stride ?? fighterWalkClip(d.control === 'boxer' ? 'boxer' : 'worker', FIGHTERS)!.stride;
}

/** The declared wake-up: the catalog hold-to-get-up policy for `delay`, none for `natural`. */
export function fighterGetupPolicy(id: CharacterId, source: FighterRegistry = FIGHTERS): GetupPolicy | null {
  if (source.descriptor(id).getup !== 'delay') return null;
  const { enabled, window, max, getup } = combatData.getup;
  return enabled ? { window, max, getup } : null;
}

/** Whether the character owns a named CPU policy; the generic neutral policy is not a named one. */
export function hasNamedPolicy(id: CharacterId, source: FighterRegistry = FIGHTERS): boolean {
  return source.descriptor(id).policy !== undefined;
}

/** Which existing human control path the seat rides. */
export function fighterControlFamily(id: CharacterId, source: FighterRegistry = FIGHTERS): 'boxer' | 'worker' {
  return source.descriptor(id).control;
}

/**
 * Whether the approved source art faces left: left-facing kits mirror when the
 * model faces right, right-facing kits mirror when he faces left. Absent keeps
 * the control family's shipped convention (the worker family draws left-facing
 * source art), and the right-facing Slider declares the opposite explicitly.
 */
export function fighterArtFacesLeft(id: CharacterId, source: FighterRegistry = FIGHTERS): boolean {
  const d = source.descriptor(id);
  return d.art.facesLeft ?? d.control === 'worker';
}

/** The grants beyond movement and defense that can score, including the dog call. */
export function fighterScoringGrants(id: CharacterId, source: FighterRegistry = FIGHTERS): readonly VoluntaryAbility[] {
  return source.descriptor(id).grants.filter(grant => !NON_SCORING_ABILITIES.includes(grant));
}

/** Whether the character owns a way to score: at least one grant beyond movement and defense. */
export function fighterCanScore(id: CharacterId, source: FighterRegistry = FIGHTERS): boolean {
  return fighterScoringGrants(id, source).length > 0;
}

/** The hurt/face geometry family of the character. */
export function fighterGeometryFamily(id: CharacterId, source: FighterRegistry = FIGHTERS): 'boxer' | 'worker' | 'officer' | 'storyDummy' | 'animator' | 'slider' | 'grandma' | 'bandit' | 'angelika' {
  return source.descriptor(id).geometry;
}

/**
 * The seat whose occupant owns a move kind, or `null` when nobody in the lineup
 * executes it. Ownership reads the occupants' declared grants, so the training
 * preview and the cel editor stage a move on a fighter that actually owns it,
 * never on a slot picked by the move family. When both occupants own the kind,
 * the move family's own seat keeps the stage (Boxer moves left, worker moves
 * right), which is exactly where the preview has always put them.
 */
export function fighterMoveSeat(match: MatchConfig, kind: Attack, source: FighterRegistry = FIGHTERS): Seat | null {
  const owns = (seat: Seat): boolean => source.descriptor(match[seat]).grants.includes(kind as VoluntaryAbility);
  const p1 = owns('p1'), p2 = owns('p2');
  if (p1 && p2) return WORKER_ATTACK_IDS.includes(kind) ? 'p2' : 'p1';
  return p1 ? 'p1' : p2 ? 'p2' : null;
}

/** The idle clip reference: poses of the base set over one cycle of durations. */
export function fighterIdleClip(id: CharacterId, source: FighterRegistry = FIGHTERS): IdleClip {
  return source.descriptor(id).art.idle;
}

/** The walk clip reference, or null while the fighter owns no approved walk cycle. */
export function fighterWalkClip(id: CharacterId, source: FighterRegistry = FIGHTERS): WalkClip | null {
  return source.descriptor(id).art.walk;
}

/** The idle drawing of the fight-clock phase: a single-pose clip is static, a longer one breathes. */
export function fighterIdlePose(id: CharacterId, time: number, source: FighterRegistry = FIGHTERS): number {
  const clip = fighterIdleClip(id, source);
  if (clip.poses.length === 1) return clip.poses[0]!;
  const cycle = clip.durationsMs.reduce((sum, entry) => sum + entry, 0);
  let phase = ((time * 1000) % cycle + cycle) % cycle;
  for (let index = 0; index < clip.poses.length; index++) {
    if (phase < clip.durationsMs[index]!) return clip.poses[index]!;
    phase -= clip.durationsMs[index]!;
  }
  return clip.poses[clip.poses.length - 1]!;
}

/**
 * Every sprite category one registered fighter can draw (#940): its declared
 * art, the frame sets of its registered clips, the control-family selection
 * while the fighter still draws through it, and the effect sprites its grants
 * own. The order follows the registered composition, so the list is stable.
 */
export function fighterSpriteCategories(id: CharacterId, source: FighterRegistry = FIGHTERS): readonly SpriteCategory[] {
  const d = source.descriptor(id);
  const sets = new Set<SpriteCategory>([d.art.spriteSet]);
  if (d.art.walk) sets.add(d.art.walk.set ?? d.art.spriteSet);
  const registration = d.art.poses;
  if (registration) {
    sets.add(registration.baseSet);
    for (const kind of Object.keys(registration.clips)) sets.add(registeredClip(registration, kind).set);
  }
  // `fighterSprites` keeps a fighter on its registered art only while the
  // descriptor declares idle reactions and registers its poses; every other
  // descriptor draws through the control-family selection.
  if (d.art.reactions !== 'idle' || !registration) {
    for (const category of FALLBACK_SPRITE_SETS[d.control]) sets.add(category);
  }
  for (const grant of d.grants) {
    const effect = ABILITY_EFFECT_SETS[grant];
    if (effect) sets.add(effect);
    // Umbrella actions draw the shared closed/open prop pair (#1139).
    if (isUmbrellaAction(grant)) { sets.add('umbrellaClosed'); sets.add('umbrellaOpen'); }
    // Trolley actions draw the shared tartan trolley prop (#1137).
    if (isTrolleyAction(grant)) sets.add('trolley');
  }
  return spriteCategories.filter(category => sets.has(category));
}

/** The deduplicated sprite categories both seats of a lineup can draw (#940); a mirror matchup loads each set once. */
export function lineupSpriteCategories(lineup: { p1: CharacterId; p2: CharacterId }, source: FighterRegistry = FIGHTERS): readonly SpriteCategory[] {
  const sets = new Set<SpriteCategory>([...fighterSpriteCategories(lineup.p1, source), ...fighterSpriteCategories(lineup.p2, source)]);
  return spriteCategories.filter(category => sets.has(category));
}

/**
 * The rule-bearing slice of the registry for the rules identity: capabilities,
 * vitals and geometry references, the policy keys, the declared walk clip
 * (#533) and the pose-dependent art declarations (#722) — the state poses and
 * the explicit pose registration bind a live pose to the hurt/contact geometry
 * it collides with, so a registration change replays another contact.
 * Presentation-only data (roster flag, name key, portrait, idle clip timing,
 * idle drawing indices) stays out.
 */
export function ruleBearingFighterData(source: FighterRegistry = FIGHTERS): Record<string, unknown> {
  return Object.fromEntries(source.ids.map(id => {
    const d = source.descriptor(id);
    return [id, {
      vitals: d.vitals,
      control: d.control,
      geometry: d.geometry,
      spriteSet: d.art.spriteSet,
      walk: d.art.walk ? { set: d.art.walk.set, poses: d.art.walk.poses, stride: d.art.walk.stride } : null,
      states: d.art.states ?? null,
      poses: d.art.poses ? { baseSet: d.art.poses.baseSet, base: d.art.poses.base, clips: d.art.poses.clips } : null,
      commands: d.commands,
      grants: d.grants,
      policy: d.policy ?? null,
      getup: d.getup,
    }];
  }));
}
