import source from './combat-data.json' with { type: 'json' };
import { ANGELIKA_X_SCALE, BANDIT_SCALE, GRANDMA_SCALE, angelikaGeometryFamily, angelikaMoveFamily, scaleAngelikaBoxes, scaleBoxesBy } from './fighter-scale.ts';
import type { Box, Cel, Move, RecoveryExtensions } from './moves.ts';
import { animatorAirWheelCount, angelikaCount, angelikaNearPalmCount, angelikaRehearsalKickCount, angelikaCrouchElbowCount, angelikaCrouchShooCount, angelikaCrouchSlipNudgeCount, angelikaCrouchSweepCount, angelikaHotSetCount, angelikaBackToMarkCount, angelikaStartAgainCount, angelikaStarlightCount, angelikaOverheadCrackCount, angelikaLashBackhandCount, angelikaLastDanceCount, angelikaFarBackhandCount, angelikaShoulderBumpCount, angelikaToeNudgeCount, angelikaWalkCount, animatorBrickPocketCount, banditBellyShoveCount, banditGroundWaveCount, banditSkyBellyCount, banditTumbleCount, banditHeadlongCount, banditCount, banditLowStraightCount, banditLowRisingCount, banditLowShoeCount, banditLowSweepCount, banditNearStraightCount, banditFarStraightCount, banditHeavyDropCount, banditShoeNudgeCount, banditShoePressCount, banditWalkCount, banditClipPoseLimit, angelikaClipPoseLimit, animatorClipPoseLimit, animatorClawPounceCount, animatorCount, animatorCrouchingBiteCount, animatorEdgeReturnCount, animatorHighKickCount, animatorHopDartCount, animatorHopRiseCount, animatorStandingBiteCount, animatorWalkCount, grandmaClipPoseLimit, grandmaCount, grandmaDoublePalmCount, grandmaFarPalmCount, grandmaLowNudgeCount, grandmaLowPalmCount, grandmaLowRiseCount, grandmaLowSweepCount, grandmaTicketCount, grandmaQueueCount, grandmaUmbrellaPopCount, grandmaUmbrellaPokeCount, grandmaUmbrellaBoomerangCount, grandmaTrolleyRideCount, grandmaTrolleyWrapCount, grandmaStoolBackflipCount, grandmaLowTumbleCount, grandmaUmbrellaFlightCount, grandmaNearPalmCount, grandmaScuffCount, grandmaBootCount, grandmaWalkCount, officerBatonCount, officerBatonReturnCount, officerBatonUpperCount, officerBatonUpperStandCount, officerClipPoseLimit, officerCrouchKickCount, officerCrouchPunchCount, officerLeadKickCount, officerLightCount, officerRearKickCount, officerShotCount, officerShotDownCount, officerStateBase, officerStateCount, officerSweepCount, officerWalkCount, poseLimit, sliderCount, sliderCrouchJabCount, sliderEncoreCount, sliderHairWhirlCount, sliderJabCount, sliderJumpingKneeCount, sliderManeWindmillCount, sliderKneeSlideCount, sliderScreamCount, sliderStandingKneeCount, sliderDoublePlungeCount, sliderWalkCount, spriteSets, storyDummyCount, banditFloorTileCount, banditNineCanCount, banditNineCanLeftCount, banditSideThrowCount } from './sprite-sets.ts';
import type { Difficulty, DifficultyProfile, DirtFlickPolicyParams, DashPolicyParams, HitMemoryPolicyParams, AnimatorOffenseWeights, AnimatorOutcomeFeedback, AnimatorPacingProfile, ThrustPolicyParams } from './difficulty.ts';
import type { DeepReadonly } from './types.ts';

export const ATTACK_IDS = ['jab', 'cross', 'heavy', 'low', 'upper', 'leadKick', 'rearKick', 'crouchKick', 'crouchSweep', 'doublePiston', 'heelSlide', 'rising', 'long', 'overhand', 'backfist', 'ram', 'counter', 'poke', 'sweep', 'thrust', 'spin', 'overhead', 'shove', 'lowHigh', 'dirtFlick', 'shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch', 'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorEdgeReturn', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorHopDart', 'animatorHopRise', 'sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderKneeSlide', 'sliderScream', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill', 'grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaCrouchElbow', 'angelikaShoulderBump', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance', 'banditBellyShove', 'banditHeadlong', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'banditGroundWave', 'banditSkyBelly', 'grandmaUmbrellaFlight', 'banditTumble', 'grandmaUmbrellaPoke', 'banditFloorTile', 'banditNineCan', 'banditSideThrow', 'grandmaUmbrellaBoomerang'] as const;
export type Attack = typeof ATTACK_IDS[number];
/** Moves whose drawings live in the Worker's base pose set; the Officer's moves own their separately registered clips. */export const WORKER_ATTACK_IDS: readonly Attack[] = ['poke', 'sweep', 'overhead', 'thrust', 'spin', 'shove', 'lowHigh', 'dirtFlick'];
/** The Officer's melee and firearm clips, drawn from his own measured art rather than the Worker pose set. */
export const OFFICER_ATTACK_IDS: readonly Attack[] = ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch'];
/** The Animator's approved clips, drawn from his registered base set or his own high-kick, air-wheel, claw-pounce, brick-pocket, bite and edge-return sets rather than the Worker pose set. The air wheel (#885), the claw pounce (#887), the standing and crouching Light bites (#908) and the two crouch-jump hop bites (#917) are released catalog moves; the brick toss stays art/pose-only (#890) until #891 wires its launcher and the edge return stays art/pose-only (#895) until #896 wires its trajectory. */
export const ANIMATOR_ATTACK_IDS: readonly Attack[] = ['animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorEdgeReturn', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorHopDart', 'animatorHopRise'];
/** The Slider's standing rock-horns jabs, drawn from the registered two-pose clips on the shared five-cel jab set (#948), the standing double-palm Encore on its own five-cel set (#962), the crouching rock-horns jab on its own four-cel set (#964), the Underfoot knee slide on its own four-cel set (#973), the standing scream on its own three-cel set (#970), Hair Whirl on its own four-cel set (#975), the standing knee normal on its own three-cel set (#981) the jumping knee normal on its own four-cel set (#982), the airborne Double Plunge special (#979) and the Mane Windmill on its own four-cel set (#977). */
export const SLIDER_ATTACK_IDS: readonly Attack[] = ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderKneeSlide', 'sliderScream', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill'];
/** The Grandma's approved attack clips, drawn from their own registered sets of the pinned attack package: the near-hand palm on its own three-cel set (#1027), the far-hand light palm on its own two-cel set (#1028), the standing heavy double-palm on its own three-cel set (#1029), the standing lead-kick scuff on its own two-cel set (#1030), the standing rear-kick boot on its own two-cel set (#1031), the crouching light palm on its own two-cel set (#1032), the crouching Lead Kick on its own two-cel set (#1034) and the crouching heavy palm on its own two-cel set (#1033) and the Ticket No. 111 cast on its own two-cel set (#1036). */
export const GRANDMA_ATTACK_IDS: readonly Attack[] = ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'];
/** The Bandit's approved attack clips, drawn from their own registered sets of the pinned normals package: the standing near-hand light straight (#1051), the far-hand light straight (#1052), the standing downward heavy (#1053), the standing Lead Kick (#1054), the standing Rear Kick (#1055) and the crouching light straight (#1056) and the crouching rising heavy (#1057), each on its own three-cel set. */
export const BANDIT_ATTACK_IDS: readonly Attack[] = ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'];
/** The Angelika's approved attack clips, drawn from their own registered sets of the pinned normals package: the near-hand shooing slap (#1093) joins first, then the far-hand backhand (#1094), the standing Lead Kick (#1096), the crouching light palm shove (#1098), the standing Heavy shoulder bump (#1095), the crouching rising elbow (#1099), the crouching Lead Kick (#1100), the rehearsal standing Rear Kick (#1097) and the crouching rear-kick sweep (#1101), each on its own three-cel set. */
export const ANGELIKA_ATTACK_IDS: readonly Attack[] = ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'];
/** Highest drawing index a registered Slider clip draws: the two-pose jabs, the five-cel encore or the four-cel crouch-jab, knee-slide, scream, hair-whirl, standing-knee, jumping-knee, double-plunge and mane-windmill sets. */export function sliderClipPoseLimit(kind: Attack): number {
  return kind === 'sliderEncore' ? sliderEncoreCount - 1
    : kind === 'sliderCrouchJab' ? sliderCrouchJabCount - 1
    : kind === 'sliderKneeSlide' ? sliderKneeSlideCount - 1
    : kind === 'sliderScream' ? sliderScreamCount - 1
    : kind === 'sliderHairWhirl' ? sliderHairWhirlCount - 1
    : kind === 'sliderKnee' ? sliderStandingKneeCount - 1
    : kind === 'sliderKneeJump' ? sliderJumpingKneeCount - 1
    : kind === 'sliderDoublePlunge' ? sliderDoublePlungeCount - 1
    : kind === 'sliderManeWindmill' ? sliderManeWindmillCount - 1 : 1;
}
/** Ranged narrow metadata: the launch resolves through the projectile or the hitscan, so an active cel carries no strike zone. The brick toss registers as ranged art (#890): its release cel spawns nothing until #891 wires the launcher. */
export const RANGED_ATTACK_IDS: readonly Attack[] = ['dirtFlick', 'shot', 'shotDown', 'folder', 'animatorBrickPocket', 'grandmaTicket', 'grandmaQueue', 'grandmaStoolBackflip', 'grandmaTrolleyWrap', 'banditGroundWave', 'grandmaUmbrellaFlight', 'banditFloorTile', 'grandmaUmbrellaBoomerang', 'banditNineCan', 'angelikaHotSet'];

export const COMBAT_DATA_KIND = 'mu-boxer-combat';
export const COMBAT_DATA_VERSION = 1;
/** Valid bound of one optional outcome-dependent recovery tail, in seconds. */
export const recoveryExtensionLimit = { min: 0, max: 2 } as const;
export type MoveData = Omit<Move, 'windup' | 'active' | 'recovery' | 'range'>;
/** One finite ground series of the hero: every continuation must extend a recipe prefix. */
export interface ComboRecipe { id: string; moves: readonly Attack[] }
export interface ComboData {
  /** Pause after a landed link before the next one may start, in seconds. */
  delay: number;
  /** Damage of a move when it continues an already landed hit; the first hit of a series keeps the move damage. */
  damage: Partial<Record<Attack, number>>;
  /** Startup of a move when it continues a series, in seconds before its first active cel; `undefined` keeps the full windup. */
  windup: Partial<Record<Attack, number>>;
  recipes: readonly ComboRecipe[];
}
export interface CombatData {
  kind: typeof COMBAT_DATA_KIND;
  version: typeof COMBAT_DATA_VERSION;
  units: { time: 'seconds'; distance: 'arena-pixels'; velocity: 'arena-pixels/second' };
  simulationHz: number;
  arena: { width: number; height: number; ground: number; minX: number; maxX: number };
  fighters: Record<'player' | 'worker' | 'contender' | 'dummy', { x: number; hp: number; facing: 1 | -1; walk: number }>;
  round: { seconds: number; countdown: number; ending: { fall: number; ko: number; fade: number } };
  /** Default delay policy of the hero after a non-lethal knockdown; `enabled: false` keeps the pre-#143 wake-up. */
  getup: { enabled: boolean; window: number; max: number; getup: number };
  /**
   * Side-change dash (#441): the three phases of one escape past a close opponent.
   * `startup` and `recovery` are vulnerable, `speed` moves the body for the committed
   * travel window, `clearance` is the room the landing needs behind the opponent and
   * `maxGap` the reach of the attempt. `cooldown` counts from the start of the dash.
   */
  dash: { startup: number; speed: number; clearance: number; maxGap: number; recovery: number; cooldown: number };
  commands: { directionWindow: number; specialWindow: number; modifierWindow: number; buffer: number; cancelWindow: number; maxChain: number; combo: ComboData };
  difficulties: Record<Difficulty, DifficultyProfile>;
  /** Bounded flight tuning of Grandma's Umbrella Flight (#1143), in arena pixels and pixels per second. */
  umbrellaFlight: UmbrellaFlightTuning;
  /** Red '9' can heal share, round charge count, completion frame and CPU HP threshold (#1130); `completion` equals clip windup. */
  banditNineCan: BanditNineCanTuning;
  /** Ballistic tuning of the dirt clod; the `dirtFlick` action in `moves` releases it through this section. */
  projectile: { dirtFlick: ProjectileTuning; ticket: TicketTuning; queue: QueueTuning; stool: StoolTuning; trolleyWrap: TrolleyWrapTuning; banditWave: BanditWaveTuning; umbrellaBoomerang: UmbrellaBoomerangTuning; banditTile: BanditTileTuning; hotSet: HotSetTuning };
  /**
   * The opt-in shared special cooldowns (#641): fight-clock seconds one seat waits after a
   * special's own commit before the same seat may ask for it again. The gate reads this
   * section for humans and CPU alike; an ability outside the section — and outside the
   * `cooldowns.ts` mapping — carries no cooldown at all. Both shot aims share the `shot`
   * key and the seat's shared magazine; the dog call keeps its own `dogSummon` timer.
   */
  cooldowns: CooldownTuning;
  /**
   * Hitscan tuning of the limited-ammo Officer shot (#520); the `shot` action in `moves`
   * carries the clip, and `release` must equal that clip's windup boundary. Damage shares
   * are exact fractions of the defender's max health; supported vitals keep them integral.
   */
  shot: ShotTuning;
  /** Timing, run and outcome tuning of the Officer's once-per-round shepherd summon (#568). */
  dogSummon: DogSummonTuning;
  /** Flight tuning of the Officer's spinning file folder (#733); the `folder` action in `moves` launches it. */
  folder: FolderTuning;
  /** Flight, damage-adjacent and reuse tuning of the Animator's brick toss (#891) around the registered launch origin. */
  brickToss: BrickTossTuning;
  /** One measured envelope for the idle cels, one per approved walk C cel, one per approved shot B cel, one per approved down-aim cel, one per approved baton single cel, one per approved baton return cel, one per approved crouching-uppercut cel, one per approved standing-uppercut cel, one per approved light-punch cel and one per approved crouch-kick, grounded-sweep and standing front- and rear-kick and crouch-punch cel, plus the pose-indexed crouch and low-guard envelopes of the Officer's declared state poses, the pose-indexed taking-hit envelope of the story dummy and the pose-indexed crouch, fall and grounded envelopes plus per-cel upright-walk envelopes, keyed crouching-kick poses, the five per-cel high-kick frames, the six-cel air-wheel frames, the four-cel claw-pounce set, the six-cel brick-pocket set, the five-cel edge-return set and the two three-cel Light-bite sets of the Animator, at the shared registered anchor and scale. */
  geometry: { standing: Box[]; crouching: Box[]; boxer: Partial<Record<number, Box[]>>; worker: Partial<Record<number, Box[]>>; officer: Box[]; officerStates: Partial<Record<number, Box[]>>; storyDummy: Box[]; storyDummyStates: Partial<Record<number, Box[]>>; animator: Box[]; animatorStates: Partial<Record<number, Box[]>>; animatorWalk: Box[][]; bandit: Box[]; banditStates: Partial<Record<number, Box[]>>; banditWalk: Box[][]; angelika: Box[]; angelikaStates: Partial<Record<number, Box[]>>; angelikaWalk: Box[][]; angelikaNearPalm: Box[][]; angelikaRehearsalKick: Box[][]; angelikaFarBackhand: Box[][]; angelikaToeNudge: Box[][]; angelikaCrouchShoo: Box[][]; angelikaShoulderBump: Box[][]; angelikaCrouchElbow: Box[][]; angelikaCrouchSlipNudge: Box[][]; angelikaCrouchSweep: Box[][]; angelikaHotSet: Box[][]; angelikaBackToMark: Box[][]; angelikaStartAgain: Box[][]; angelikaStarlight: Box[][]; angelikaOverheadCrack: Box[][]; angelikaLashBackhand: Box[][]; angelikaLastDance: Box[][]; banditNearStraight: Box[][]; banditFarStraight: Box[][]; banditHeavyDrop: Box[][]; banditShoeNudge: Box[][]; banditShoePress: Box[][]; banditLowStraight: Box[][]; banditLowRising: Box[][]; banditLowShoe: Box[][]; banditLowSweep: Box[][]; banditBellyShove: Box[][]; banditHeadlong: Box[][]; banditGroundWave: Box[][]; banditSkyBelly: Box[][]; banditTumble: Box[][]; banditFloorTile: Box[][]; banditNineCan: Box[][]; banditNineCanLeft: Box[][]; banditSideThrow: Box[][]; slider: Box[]; sliderStates: Partial<Record<number, Box[]>>; sliderWalk: Box[][]; grandma: Box[]; grandmaStates: Partial<Record<number, Box[]>>; grandmaWalk: Box[][]; grandmaNearPalm: Box[][]; grandmaFarPalm: Box[][]; grandmaDoublePalm: Box[][]; grandmaScuff: Box[][]; grandmaLowPalm: Box[][]; grandmaLowNudge: Box[][]; grandmaBoot: Box[][]; grandmaLowRise: Box[][]; grandmaTicket: Box[][]; grandmaQueue: Box[][]; grandmaLowSweep: Box[][]; grandmaUmbrellaPop: Box[][]; grandmaUmbrellaPoke: Box[][]; grandmaUmbrellaBoomerang: Box[][]; grandmaStoolBackflip: Box[][]; grandmaUmbrellaFlight: Box[][]; grandmaTrolleyRide: Box[][]; grandmaTrolleyWrap: Box[][]; grandmaLowTumble: Box[][]; sliderJabs: Box[][]; sliderEncore: Box[][]; sliderCrouchJab: Box[][]; sliderKneeSlide: Box[][]; sliderScream: Box[][]; sliderHairWhirl: Box[][]; sliderStandingKnee: Box[][]; sliderJumpingKnee: Box[][]; sliderDoublePlunge: Box[][]; sliderManeWindmill: Box[][]; animatorCrouchKick: Partial<Record<number, Box[]>>; animatorHighKick: Box[][]; animatorClawPounce: Box[][]; animatorStandingBite: Box[][]; animatorCrouchingBite: Box[][]; animatorHopDart: Box[][]; animatorHopRise: Box[][]; animatorBrickPocket: Box[][]; animatorEdgeReturn: Box[][]; animatorAirWheel: Box[][]; officerWalk: Box[][]; officerShot: Box[][]; officerShotDown: Box[][]; officerBaton: Box[][]; officerBatonReturn: Box[][]; officerBatonUpper: Box[][]; officerBatonUpperStand: Box[][]; officerLight: Box[][]; officerCrouchKick: Box[][]; officerSweep: Box[][]; officerRearKick: Box[][]; officerLeadKick: Box[][]; officerCrouchPunch: Box[][]; jab: Box[][]; cross: Box[]; walk: Box[][]; face: FaceGeometry; };  moves: Record<Attack, MoveData>;
}

/** Self-heal and CPU HP-share tuning of Bandit's Red '9' can (#1130): non-damaging clip, one round charge, fixed completion boundary. */
export interface BanditNineCanTuning {
  /** Max-health share healed once at `completion` (0.08 = 8%). */
  healShare: number;
  /** Round charges per seat (exactly one per round). */
  chargesPerRound: number;
  /** Named completion frame: action time of the `can-heal` cel start, equal to clip windup. */
  completion: number;
  /** Policy HP share ceiling strictly below which the CPU considers the can (0.5). */
  cpuHpShare: number;
}
/** Bounded steering tuning of Grandma's Umbrella Flight (#1143): safe legal arena relocation, no contact damage. */
export interface UmbrellaFlightTuning {
  /** Horizontal steering speed in arena pixels per second. */
  steerSpeed: number;
  /** Vertical steering/climb speed in arena pixels per second. */
  climbSpeed: number;
  /** Maximum altitude above the floor in arena pixels. */
  ceiling: number;
  /** Minimum altitude kept while steering in arena pixels. */
  floorAltitude: number;
  /** Altitude reached at the end of startup lift-off in arena pixels. */
  liftoffAltitude: number;
}
/** Ballistic and outcome parameters of one projectile; all values are validated catalog data, not code constants. */export interface ProjectileTuning {
  radius: number; forwardSpeed: number; upSpeed: number; gravity: number;
  launchAhead: number; launchHeight: number; startup: number; ttl: number;
  damage: number; faceStun: number; level: Move['level']; maxActivePerOwner: number;
}
/** Ballistic and outcome parameters of the Ticket No. 111 flight (#1036): a straight, gravity-free projectile with one ordinary blockable contact. */
export interface TicketTuning {
  radius: number; forwardSpeed: number; launchAhead: number; launchHeight: number;
  startup: number; ttl: number; damage: number; hitstun: number;
  stop: [number, number]; push: number; level: Move['level']; maxActivePerOwner: number;
}
/** The queue barrier tuning (#1037) plus the visible fade tail after its contact (#1080). */
export interface QueueTuning extends TicketTuning {
  fade: number;
}
/** Ballistic low-arc and tumble tuning of Grandma's kicked stool (#1142): one blockable contact, floor and arena-edge cleanup. */
export interface StoolTuning extends TicketTuning {
  upSpeed: number; gravity: number; spin: number;
}
/** Independent grounded trolley route of Grandma's Trolley Wrap (#1138): outbound contact, off-screen transit, harmless return and catch. */
/** Independent forward-travelling low floor shockwave of Bandit's Ground Wave (#1126): one bounded lifecycle with speed, range, wall/range/TTL despawn and a visual-only fade tail. */
export interface BanditTileTuning {
  release: number; forwardSpeed: number; launchAhead: number; launchHeight: number;
  upSpeed: number; gravity: number; halfWidth: number; halfHeight: number;
  ttl: number; fade: number; crackAhead: number; crackStart: number; crackEnd: number;
  damage: number; hitstun: number; stop: [number, number]; push: number; guardPush: number;
  level: Move['level']; maxActivePerOwner: number; reuseCooldown: number;
}

export interface HotSetTuning {
  release: number; revealStart: number; revealFull: number; forwardSpeed: number;
  ttl: number; radius: number;
  damage: number; guardCost: number; hitstun: number; stop: [number, number]; push: number; guardPush: number;
  level: Move['level']; maxActivePerOwner: number;
}

export interface BanditWaveTuning {
  release: number; forwardSpeed: number; launchAhead: number; range: number;
  ttl: number; fade: number; hitNear: number; hitFar: number; hitTop: number;
  damage: number; hitstun: number; stop: [number, number]; push: number; guardPush: number;
  level: Move['level']; maxActivePerOwner: number;
}

export interface TrolleyWrapTuning {
  release: number; ttl: number; launchAhead: number; parkAhead: number;
  outboundSpeed: number; returnSpeed: number; transitDelay: number;
  catchPrep: number; catchStop: number;
  cartBehind: number; cartAhead: number;
  hitNear: number; hitFar: number; hitTop: number;
  damage: number; hitstun: number; stop: [number, number]; push: number; guardPush: number;
  level: Move['level']; maxActivePerOwner: number;
}
/** Independent returning-route tuning of Grandma's Umbrella Boomerang (#1141): the shared prop's outbound arc, visibly higher return lane and hand catch. */
export interface UmbrellaBoomerangTuning {
  release: number; ttl: number;
  launchAhead: number; launchHeight: number; launchRotation: number; spinRate: number;
  turnAhead: number; turnHeight: number; outboundTime: number; outboundBow: number;
  returnLaneHeight: number; returnMidHeight: number; returnApproachHeight: number;
  inboundTime: number; returnSpeed: number;
  catchAhead: number; catchHeight: number; catchPrep: number; catchStop: number;
  radius: number; damage: number; hitstun: number; stop: [number, number]; push: number; guardPush: number;
  level: Move['level']; maxActivePerOwner: number;
}
/** Open-space envelope of the Animator's diagonal pounce (#887): peak elevation and forward displacement in arena pixels. */
export interface PounceTuning {
  distance: number; height: number;
}
/** Open-space envelope of the Animator's forward hop (#885): peak elevation and forward displacement in arena pixels. */
export interface HopTuning {
  distance: number; height: number;
}
/** Open-space envelope of the Slider's jumping knee normal (#982): peak elevation and forward displacement of the airborne arc, in arena pixels. */
export interface KneeJumpTuning {
  distance: number; height: number;
}
/**
 * The registered launch origin of the brick toss (#890), in arena pixels from
 * the thrower's root: the pinned preview release point on the shared root
 * convention, certified against the release cel's visible glove, with the
 * release's own flight, damage-adjacent and reuse tuning (#891).
 */
export interface BrickTossTuning {
  launch: { ahead: number; height: number };
  /** Contact radius of the swept flight; the drawn brick reads at the same size. */
  radius: number;
  /** Constant horizontal flight speed; the launch facing fixes the sign. */
  forwardSpeed: number;
  /** Initial vertical speed of the shallow arc. */
  upSpeed: number;
  /** Downward acceleration of the arc; the fight clock drives it. */
  gravity: number;
  /** The one release boundary of the unfrozen fight clock: the windup of the `animatorBrickPocket` clip. */
  release: number;
  /** Safety lifetime of one flight; the resolved contact, the floor and the arena end it first. */
  ttl: number;
  maxActivePerOwner: number;
}
/**
 * Tuning of the limited-ammo Officer shot (#520, #732). `release` is the one release boundary
 * of the unfrozen fight clock and the windup of the `shot` clip; `range` is the one authored
 * forward reach from the muzzle; `speed` is the fixed forward flight speed of the visible
 * projectile released there; `muzzle` is the pose-relative origin of the pinned shot-b
 * registration (anchor [364,570], muzzle [188,139], scale 1.07). `down` is the downward aim
 * profile (#522): its own release boundary, authored muzzle (anchor [364,570], muzzle
 * [205,273]) and data-defined drop slope, while range, speed, magazine and damage shares stay
 * shared with B and its `shotDown` clip reuses B's draw and holster cels around the down-aim key.
 */
export interface ShotTuning {
  release: number; range: number; speed: number; magazine: number;
  /** Max-health share of a clean hit. */
  hitShare: number;
  /** Guard meter points spent by either aim on a successful block. */
  guardCost: number;
  muzzle: { ahead: number; height: number };
  /**
   * The downward aim profile (#522): the same clip timing and release boundary as B,
   * a data-defined drop of `slope` world pixels per forward world pixel from its own
   * authored muzzle (anchor [364,570], muzzle [205,273], scale 1.07). The query shares
   * B's `range`, `speed`, magazine and damage shares; only the path and the origin differ.
   */
  down: { release: number; slope: number; muzzle: { ahead: number; height: number } };
}
/**
 * Tuning of the Officer's shepherd summon (#568). `turn`, `whistle` and `return`
 * are the approved preview's call phases in seconds: fingers reach the lips at
 * `turn`, the dog enters after the `whistle`, and the Officer is back in stance
 * `return` later. `hitShare` is the offender's max-health share of the first
 * unblocked bite; `hold` the tug. `entry`, `runSpeed` and `reach` are the
 * playtesting run into the arena; the camera never enters this contract. The
 * summon itself is unlimited (#644): the seat's own `cooldowns.dogSummon` wait
 * is the one limiter, so the catalog carries no call count.
 */
export interface DogSummonTuning {
  turn: number; whistle: number; return: number;
  entry: number; runSpeed: number; reach: number; snap: number; hold: number; hitShare: number;
}
/**
 * Flight tuning of the reusable spinning file folder (#733). `release` is the one
 * release boundary of the unfrozen fight clock and the windup of the `folder` clip;
 * `launch` is the pinned specials-v1 release point relative to the thrower's stance
 * (anchor-relative, ahead and height in arena pixels); `speed` and `range` bound one
 * straight forward pass; `arc` is the gentle rise over the high line and
 * `landingHeight` its end height, so a standing opponent is reached and a crouching
 * one stays below; `radius` is the contact radius of the folder disc.
 */
export interface FolderTuning {
  release: number; speed: number; range: number; arc: number;
  launch: { ahead: number; height: number }; landingHeight: number; radius: number;
  maxActivePerOwner: number;
}
/** Opt-in shared cooldown settings (#641): fight-clock seconds per special, seat-independent. */
export interface CooldownTuning {
  /** The one shared timer of both shot aims; it starts at a confirmed release. */
  shot: number;
  /** The dog call's own timer, independent of the shot; it starts at the whistle. */
  dogSummon: number;
  /** The brick toss's own timer (#891); it starts at the brick's release. */
  brickToss: number;
  /** Starlight Entrance's own timer (#1184); it starts at the released flash, so repeated applications leave a usable defensive turn. */
  starlight: number;
}
/** Small semantic face zones keyed exactly like the hurt geometry they refine; an unlisted pose has no face. */
export interface FaceGeometry {
  standing: Box[]; crouching: Box[];
  boxer: Partial<Record<number, Box[]>>; worker: Partial<Record<number, Box[]>>;
  jab: Box[][]; cross: Box[]; walk: Box[][];
}

export function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}

type Data = Record<string, unknown>;
export class CombatDataError extends Error {}
const fail = (field: string): never => { throw new CombatDataError(`Invalid combat data: ${field}`); };
function object(value: unknown, fields: readonly string[], where: string): Data {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(where);
  const data = value as Data;
  if (Object.keys(data).some(key => !fields.includes(key))) return fail(`${where}: unknown field`);
  return data;
}
function num(value: unknown, field: string, min = 0, max = 10000): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fail(field);
}
function bool(value: unknown, field: string): boolean {
  return typeof value === 'boolean' ? value : fail(field);
}
function integer(value: unknown, field: string, min: number, max: number): number {
  const n = num(value, field, min, max); return Number.isInteger(n) ? n : fail(field);
}
function choice<T extends string | number>(value: unknown, choices: readonly T[], field: string): T {
  return choices.includes(value as T) ? value as T : fail(field);
}
function numbers<T extends string>(value: unknown, fields: readonly T[], where: string, min = 0, max = 10000): Record<T, number> {
  const v = object(value, fields, where);
  return Object.fromEntries(fields.map(key => [key, num(v[key], `${where}.${key}`, min, max)])) as Record<T, number>;
}
function tuple(value: unknown, size: number, field: string, max: number): number[] {
  if (!Array.isArray(value) || value.length !== size) return fail(field);
  return value.map(n => num(n, field, 0, max));
}
function box(value: unknown): Box {
  const b = object(value, ['left', 'bottom', 'right', 'top'], 'box');
  const parsed = { left: num(b.left, 'left', -650, 650), bottom: num(b.bottom, 'bottom', 0, 800), right: num(b.right, 'right', -650, 650), top: num(b.top, 'top', 0, 800) };
  if (parsed.left >= parsed.right || parsed.bottom >= parsed.top) return fail('box bounds');
  return parsed;
}
function cel(value: unknown, limit: number, ranged = false): Cel {
  const v = object(value, ['phase', 'duration', 'pose', 'hit', 'hurt'], 'cel');
  const boxes = (value: unknown, field: string): Box[] => {
    if (!Array.isArray(value) || value.length > 32) return fail(field);
    return value.map(box);
  };
  const result: Cel = { phase: choice(v.phase, ['windup', 'active', 'settle', 'recovery'], 'phase'),
    duration: num(v.duration, 'duration', 1 / 120, 2), pose: integer(v.pose, 'pose', 0, limit),
    hit: boxes(v.hit, 'hit'), hurt: boxes(v.hurt, 'hurt') };
  if (!result.hurt.length || result.hit.length !== (result.phase === 'active' ? (ranged ? 0 : 1) : 0)) return fail('cel contacts');
  return result;
}
const STATS = ['damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift'] as const;
function stats(v: Data): Omit<MoveData, 'cels' | 'strikes'> {
  return { damage: integer(v.damage, 'damage', 0, 1000), level: choice(v.level, ['high', 'mid', 'low', 'overhead'], 'level'),
    push: num(v.push, 'push'), hitstun: num(v.hitstun, 'hitstun', 0, 10), stop: tuple(v.stop, 2, 'stop', 5) as [number, number],
    reaction: choice(v.reaction, ['light', 'heavy', 'launch', 'down'], 'reaction'), lift: num(v.lift, 'lift') };
}
export function validateCombatData(value: unknown): CombatData {
  const v = object(value, ['kind', 'version', 'units', 'simulationHz', 'arena', 'fighters', 'round', 'getup', 'dash', 'commands', 'difficulties', 'geometry', 'umbrellaFlight', 'banditNineCan', 'projectile', 'cooldowns', 'shot', 'folder', 'brickToss', 'dogSummon', 'moves'], 'root');
  if (v.kind !== COMBAT_DATA_KIND || v.version !== COMBAT_DATA_VERSION) return fail('kind/version');
  const units = object(v.units, ['time', 'distance', 'velocity'], 'units');
  if (units.time !== 'seconds' || units.distance !== 'arena-pixels' || units.velocity !== 'arena-pixels/second') return fail('units');
  const simulationHz = integer(v.simulationHz, 'simulationHz', 120, 120);
  const arena = numbers(v.arena, ['width', 'height', 'ground', 'minX', 'maxX'], 'arena');
  if (!arena.width || !arena.height || arena.ground > arena.height || arena.minX >= arena.maxX || arena.maxX > arena.width) return fail('arena bounds');
  const fightersRaw = object(v.fighters, ['player', 'worker', 'contender', 'dummy'], 'fighters');
  const fighters = Object.fromEntries((['player', 'worker', 'contender', 'dummy'] as const).map(id => {
    const f = object(fightersRaw[id], ['x', 'hp', 'facing', 'walk'], id);
    return [id, { x: num(f.x, 'x', arena.minX, arena.maxX), hp: integer(f.hp, 'hp', 1, 10000), facing: choice(f.facing, [1, -1], 'facing'),
      walk: num(f.walk, `${id}.walk`, 1, 1000) }];
  })) as CombatData['fighters'];
  const roundRaw = object(v.round, ['seconds', 'countdown', 'ending'], 'round');
  const round = { seconds: num(roundRaw.seconds, 'seconds', 1, 10000), countdown: num(roundRaw.countdown, 'countdown', 0, 10), ending: numbers(roundRaw.ending, ['fall', 'ko', 'fade'], 'ending', 1 / simulationHz, 10) };
  const getupRaw = object(v.getup, ['enabled', 'window', 'max', 'getup'], 'getup');
  // The rise must last at least one model step, so `getup` never divides by zero.
  const getup = { enabled: bool(getupRaw.enabled, 'enabled'), window: num(getupRaw.window, 'window', 0, 2), max: num(getupRaw.max, 'max', 0, 3), getup: num(getupRaw.getup, 'getup', 1 / simulationHz, 2) };
  const dashRaw = object(v.dash, ['startup', 'speed', 'clearance', 'maxGap', 'recovery', 'cooldown'], 'dash');
  const dash = {
    startup: num(dashRaw.startup, 'dash.startup', 1 / simulationHz, 1),
    speed: num(dashRaw.speed, 'dash.speed', 1, 5000),
    clearance: num(dashRaw.clearance, 'dash.clearance', 140, 600),
    maxGap: num(dashRaw.maxGap, 'dash.maxGap', 1, 1170),
    recovery: num(dashRaw.recovery, 'dash.recovery', 1 / simulationHz, 2),
    cooldown: num(dashRaw.cooldown, 'dash.cooldown', 0, 10),
  };
  const commandFields = ['directionWindow', 'specialWindow', 'modifierWindow', 'buffer', 'cancelWindow', 'maxChain'] as const;
  const commandRaw = object(v.commands, [...commandFields, 'combo'], 'commands');
  const commandNumbers = Object.fromEntries(commandFields.map(key => [key, num(commandRaw[key], key, 0, 10)])) as Omit<CombatData['commands'], 'combo'>;
  const comboRaw = object(commandRaw.combo, ['delay', 'damage', 'windup', 'recipes'], 'combo');
  const comboNumbers = (value: unknown, max: number, where: string): Partial<Record<Attack, number>> => {
    const raw = object(value, ATTACK_IDS, where);
    return Object.fromEntries(Object.entries(raw).map(([id, entry]) => [id, num(entry, `${where}.${id}`, 0, max)]));
  };
  const recipeRaw = comboRaw.recipes;
  if (!Array.isArray(recipeRaw) || !recipeRaw.length || recipeRaw.length > 32) return fail('combo.recipes');
  const seenIds = new Set<string>();
  const recipes = recipeRaw.map((entry, index) => {
    const where = `combo.recipes[${index}]`, r = object(entry, ['id', 'moves'], where);
    if (typeof r.id !== 'string' || !r.id.length || r.id.length > 64 || seenIds.has(r.id)) return fail(`${where}.id`);
    seenIds.add(r.id);
    if (!Array.isArray(r.moves) || r.moves.length < 2 || r.moves.length > commandNumbers.maxChain + 1 ||
      new Set(r.moves).size !== r.moves.length) return fail(`${where}.moves`);
    return { id: r.id, moves: r.moves.map(move => choice(move, ATTACK_IDS, `${where}.moves`)) };
  }) as ComboRecipe[];
  const combo = { delay: num(comboRaw.delay, 'combo.delay', 0, .2), damage: comboNumbers(comboRaw.damage, 1000, 'combo.damage'), windup: comboNumbers(comboRaw.windup, 2, 'combo.windup'), recipes };
  const commands = { ...commandNumbers, combo };
  integer(commands.maxChain, 'maxChain', 0, 10);
  const difficultyRaw = object(v.difficulties, ['warmup', 'street'], 'difficulties');
  const difficulty = (id: Difficulty): DifficultyProfile => {
    const d = object(difficultyRaw[id], ['decideEvery', 'mistakeEvery', 'punishAfter', 'jabPatience', 'actDelay', 'counterDelay', 'approachSpeed', 'damageScale', 'passivePoseWaiting', 'dogSummon', 'shot', 'dirtFlick', 'thrust', 'hitMemory', 'dash', 'animator'], id);
    // The readable Warmup call (#713) belongs to Warmup alone: Street keeps the
    // base schedule, and the whistle stays the catalog's committed boundary.
    const dogRaw = d.dogSummon === undefined ? undefined : object(d.dogSummon, ['turn', 'runSpeed'], `${id}.dogSummon`);
    if (dogRaw && id !== 'warmup') return fail(`${id}.dogSummon`);
    // The readable Warmup gun (#712) belongs to Warmup alone. Both aims share it,
    // and the shepherd spacing (#825) is one field of the same override.
    const shotRaw = d.shot === undefined ? undefined : object(d.shot, ['aimHold', 'recover', 'afterDog'], `${id}.shot`);
    if (shotRaw && id !== 'warmup') return fail(`${id}.shot`);
    const shot = shotRaw && {
      aimHold: num(shotRaw.aimHold, `${id}.shot.aimHold`, 1 / simulationHz, 2),
      recover: num(shotRaw.recover, `${id}.shot.recover`, 1 / simulationHz, 8),
      afterDog: num(shotRaw.afterDog, `${id}.shot.afterDog`, 0, 4),
    };
    const dogSummon = dogRaw && {
      turn: num(dogRaw.turn, `${id}.dogSummon.turn`, 1 / simulationHz, 2),
      runSpeed: num(dogRaw.runSpeed, `${id}.dogSummon.runSpeed`, 1, 5000),
    };
    const thrustRaw = object(d.thrust, ['minGap', 'maxGap', 'closeMin', 'closeMax', 'pressure', 'recoverAfter', 'retreatSpeed', 'retreat', 'cooldown'], `${id}.thrust`);
    const minGap = num(thrustRaw.minGap, `${id}.thrust.minGap`, 100, 2000);
    const maxGap = num(thrustRaw.maxGap, `${id}.thrust.maxGap`, 100, 2000);
    if (maxGap <= minGap) return fail(`${id}.thrust.maxGap`);
    const closeMin = num(thrustRaw.closeMin, `${id}.thrust.closeMin`, minGap, maxGap);
    const closeMax = num(thrustRaw.closeMax, `${id}.thrust.closeMax`, minGap, maxGap);
    if (closeMax <= closeMin) return fail(`${id}.thrust.closeMax`);
    const thrust: ThrustPolicyParams = {
      minGap, maxGap, closeMin, closeMax,
      pressure: num(thrustRaw.pressure, `${id}.thrust.pressure`, 0.05, 2),
      recoverAfter: integer(thrustRaw.recoverAfter, `${id}.thrust.recoverAfter`, 1, 8),
      retreatSpeed: num(thrustRaw.retreatSpeed, `${id}.thrust.retreatSpeed`, 20, 800),
      retreat: num(thrustRaw.retreat, `${id}.thrust.retreat`, 0.05, 2),
      cooldown: num(thrustRaw.cooldown, `${id}.thrust.cooldown`, 0.2, 8),
    };
    const flickRaw = object(d.dirtFlick, ['minRange', 'maxRange', 'cooldown', 'throwEvery', 'confirmObservations', 'approachSpeed', 'engageRange'], `${id}.dirtFlick`);
    const minRange = num(flickRaw.minRange, `${id}.dirtFlick.minRange`, 0, 5000);
    const maxRange = num(flickRaw.maxRange, `${id}.dirtFlick.maxRange`, 0, 5000);
    if (maxRange <= minRange) return fail(`${id}.dirtFlick.maxRange`);
    const engageRange = num(flickRaw.engageRange, `${id}.dirtFlick.engageRange`, 1, 5000);
    if (engageRange > minRange) return fail(`${id}.dirtFlick.engageRange`);
    const dirtFlick: DirtFlickPolicyParams = {
      minRange, maxRange, cooldown: num(flickRaw.cooldown, `${id}.dirtFlick.cooldown`, 1 / simulationHz, 30),
      throwEvery: integer(flickRaw.throwEvery, `${id}.dirtFlick.throwEvery`, 1, 20),
      confirmObservations: integer(flickRaw.confirmObservations, `${id}.dirtFlick.confirmObservations`, 1, 8),
      approachSpeed: num(flickRaw.approachSpeed, `${id}.dirtFlick.approachSpeed`, 1, 2000), engageRange,
    };
    const memoryRaw = object(d.hitMemory, ['repeatHits', 'window'], `${id}.hitMemory`);
    // The repeat bound may not exceed the six-cell history itself (#407).
    const hitMemory: HitMemoryPolicyParams = {
      repeatHits: integer(memoryRaw.repeatHits, `${id}.hitMemory.repeatHits`, 1, 6),
      window: num(memoryRaw.window, `${id}.hitMemory.window`, 1 / simulationHz, 2),
    };
    // The escape policy (#441) only chooses when to try the shared dash; the dash itself keeps one catalog.
    const dashPolicyRaw = object(d.dash, ['closeGap', 'clamp', 'repeatBonus'], `${id}.dash`);
    const dashPolicy: DashPolicyParams = {
      closeGap: num(dashPolicyRaw.closeGap, `${id}.dash.closeGap`, 1, 1170),
      clamp: integer(dashPolicyRaw.clamp, `${id}.dash.clamp`, 1, 4),
      repeatBonus: integer(dashPolicyRaw.repeatBonus, `${id}.dash.repeatBonus`, 0, 3),
    };
    // The named Animator's pacing contract (#899): one reaction, frequency and
    // budget set per difficulty, in combat seconds. The burst's yield is the
    // longer player-actionable window, so it may not be shorter than the basic
    // neutral gap.
    const pacingRaw = object(d.animator, ['cueReactionDelay', 'responseSkipEvery', 'neutralGap', 'burstMax', 'burstYield', 'offense', 'feedback'], `${id}.animator`);
    const neutralGap = num(pacingRaw.neutralGap, `${id}.animator.neutralGap`, 0, 10);
    const burstYield = num(pacingRaw.burstYield, `${id}.animator.burstYield`, 0, 10);
    if (burstYield < neutralGap) return fail(`${id}.animator.burstYield`);
    // The shared weighted offensive decision (#931): one data-driven weight per
    // route role plus the walk approach, the bounded family recency penalty and
    // the bounded committed-approach timeout, all in the same per-difficulty
    // profile the pacing contract uses.
    const offenseRaw = object(pacingRaw.offense, ['rangedSetup', 'opening', 'close', 'stanceAnswer', 'approach', 'recencyPenalty', 'recencyWindow', 'approachTimeout', 'feedback'], `${id}.animator.offense`);
    const offense: AnimatorOffenseWeights = {
      rangedSetup: num(offenseRaw.rangedSetup, `${id}.animator.offense.rangedSetup`, 1, 10),
      opening: num(offenseRaw.opening, `${id}.animator.offense.opening`, 1, 10),
      close: num(offenseRaw.close, `${id}.animator.offense.close`, 1, 10),
      stanceAnswer: num(offenseRaw.stanceAnswer, `${id}.animator.offense.stanceAnswer`, 1, 10),
      approach: num(offenseRaw.approach, `${id}.animator.offense.approach`, 1, 10),
      recencyPenalty: num(offenseRaw.recencyPenalty, `${id}.animator.offense.recencyPenalty`, 0, 10),
      recencyWindow: integer(offenseRaw.recencyWindow, `${id}.animator.offense.recencyWindow`, 1, 8),
      approachTimeout: num(offenseRaw.approachTimeout, `${id}.animator.offense.approachTimeout`, 0.1, 10),
      // The bounded outcome feedback (#932): one threshold set per difficulty in
      // the same weight profile. Steps are fractions of the drawn weight, so a
      // guard penalty can never remove a candidate from the draw.
      feedback: (() => {
        const feedbackRaw = object(offenseRaw.feedback, ['history', 'guardAfter', 'guardStep', 'hitAfter', 'hitBonus', 'whiffAfter', 'whiffStep'], `${id}.animator.offense.feedback`);
        return {
          history: integer(feedbackRaw.history, `${id}.animator.offense.feedback.history`, 1, 8),
          guardAfter: integer(feedbackRaw.guardAfter, `${id}.animator.offense.feedback.guardAfter`, 1, 8),
          guardStep: num(feedbackRaw.guardStep, `${id}.animator.offense.feedback.guardStep`, 0.01, 1),
          hitAfter: integer(feedbackRaw.hitAfter, `${id}.animator.offense.feedback.hitAfter`, 1, 8),
          hitBonus: num(feedbackRaw.hitBonus, `${id}.animator.offense.feedback.hitBonus`, 1, 4),
          whiffAfter: integer(feedbackRaw.whiffAfter, `${id}.animator.offense.feedback.whiffAfter`, 1, 8),
          whiffStep: num(feedbackRaw.whiffStep, `${id}.animator.offense.feedback.whiffStep`, 0.01, 1),
        } satisfies AnimatorOutcomeFeedback;
      })(),
    };
    const animator: AnimatorPacingProfile = {
      cueReactionDelay: num(pacingRaw.cueReactionDelay, `${id}.animator.cueReactionDelay`, 1 / simulationHz, 10),
      responseSkipEvery: integer(pacingRaw.responseSkipEvery, `${id}.animator.responseSkipEvery`, 1, 100),
      neutralGap,
      burstMax: integer(pacingRaw.burstMax, `${id}.animator.burstMax`, 1, 20),
      burstYield,
      offense,
    };
    return { decideEvery: num(d.decideEvery, 'decideEvery', 1 / simulationHz, 10), mistakeEvery: integer(d.mistakeEvery, 'mistakeEvery', 1, 100),
      punishAfter: integer(d.punishAfter, 'punishAfter', 1, 100), jabPatience: integer(d.jabPatience, 'jabPatience', 1, 100),
      actDelay: tuple(d.actDelay, 3, 'actDelay', 10) as [number, number, number], counterDelay: num(d.counterDelay, 'counterDelay', 0, 10),
      approachSpeed: num(d.approachSpeed, 'approachSpeed'), damageScale: num(d.damageScale, 'damageScale', 0, 10),
      passivePoseWaiting: bool(d.passivePoseWaiting, 'passivePoseWaiting'), ...(dogSummon ? { dogSummon } : {}), ...(shot ? { shot } : {}), dirtFlick, thrust, hitMemory, dash: dashPolicy, animator };
  };
  const difficulties = { warmup: difficulty('warmup'), street: difficulty('street') };
  if (difficulties.warmup.thrust.minGap !== difficulties.street.thrust.minGap
    || difficulties.warmup.thrust.maxGap !== difficulties.street.thrust.maxGap) return fail('thrust reach');
  const geometryRaw = object(v.geometry, ['standing', 'crouching', 'boxer', 'worker', 'officer', 'officerStates', 'storyDummy', 'storyDummyStates', 'animator', 'animatorStates', 'animatorWalk', 'bandit', 'banditStates', 'banditWalk', 'angelika', 'angelikaStates', 'angelikaWalk', 'angelikaNearPalm', 'angelikaRehearsalKick', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditNineCanLeft', 'banditSideThrow', 'slider', 'sliderStates', 'sliderWalk', 'grandma', 'grandmaStates', 'grandmaWalk', 'grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang', 'grandmaUmbrellaFlight', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'sliderJabs', 'sliderEncore', 'sliderCrouchJab', 'sliderKneeSlide', 'sliderScream', 'sliderHairWhirl', 'sliderStandingKnee', 'sliderJumpingKnee', 'sliderDoublePlunge', 'sliderManeWindmill', 'animatorCrouchKick', 'animatorHighKick', 'animatorClawPounce', 'animatorBrickPocket', 'animatorEdgeReturn', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorHopDart', 'animatorHopRise', 'animatorAirWheel', 'officerWalk', 'officerShot', 'officerShotDown', 'officerBaton', 'officerBatonReturn', 'officerBatonUpper', 'officerBatonUpperStand', 'officerLight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch', 'jab', 'cross', 'walk', 'face', 'geometry'], 'geometry');
  const boxes = (value: unknown): Box[] => {
    if (!Array.isArray(value) || !value.length || value.length > 32) return fail('hurt boxes');
    return value.map(box);  };
  const poses = (value: unknown, max: number): Partial<Record<number, Box[]>> => {
    const raw = object(value, Array.from({ length: max + 1 }, (_, i) => String(i)), 'poses');
    return Object.fromEntries(Object.entries(raw).map(([id, value]) => [id, boxes(value)]));
  };
  const frames = (value: unknown, count: number): Box[][] => {
    if (!Array.isArray(value) || value.length !== count) return fail('hurt frames');
    return value.map(boxes);
  };
  const faceRaw = object(geometryRaw.face, ['standing', 'crouching', 'boxer', 'worker', 'jab', 'cross', 'walk'], 'face');
  const face = {
    standing: boxes(faceRaw.standing), crouching: boxes(faceRaw.crouching),
    boxer: poses(faceRaw.boxer, poseLimit(false)), worker: poses(faceRaw.worker, poseLimit(true)),
    jab: frames(faceRaw.jab, spriteSets.jab.count), cross: boxes(faceRaw.cross), walk: frames(faceRaw.walk, spriteSets.walk.count),
  };
  const geometry = { standing: boxes(geometryRaw.standing), crouching: boxes(geometryRaw.crouching),
    boxer: poses(geometryRaw.boxer, poseLimit(false)), worker: poses(geometryRaw.worker, poseLimit(true)), officer: boxes(geometryRaw.officer), officerStates: poses(geometryRaw.officerStates, officerStateBase + officerStateCount - 1), storyDummy: boxes(geometryRaw.storyDummy), storyDummyStates: poses(geometryRaw.storyDummyStates, storyDummyCount - 1), animator: boxes(geometryRaw.animator), animatorStates: poses(geometryRaw.animatorStates, animatorCount - 1), animatorWalk: frames(geometryRaw.animatorWalk, animatorWalkCount), bandit: boxes(geometryRaw.bandit), banditStates: poses(geometryRaw.banditStates, banditCount - 1), banditWalk: frames(geometryRaw.banditWalk, banditWalkCount), angelika: boxes(geometryRaw.angelika), angelikaStates: poses(geometryRaw.angelikaStates, angelikaCount - 1), angelikaWalk: frames(geometryRaw.angelikaWalk, angelikaWalkCount), angelikaNearPalm: frames(geometryRaw.angelikaNearPalm, angelikaNearPalmCount), angelikaRehearsalKick: frames(geometryRaw.angelikaRehearsalKick, angelikaRehearsalKickCount), angelikaFarBackhand: frames(geometryRaw.angelikaFarBackhand, angelikaFarBackhandCount), angelikaToeNudge: frames(geometryRaw.angelikaToeNudge, angelikaToeNudgeCount), angelikaCrouchShoo: frames(geometryRaw.angelikaCrouchShoo, angelikaCrouchShooCount), angelikaShoulderBump: frames(geometryRaw.angelikaShoulderBump, angelikaShoulderBumpCount), angelikaCrouchElbow: frames(geometryRaw.angelikaCrouchElbow, angelikaCrouchElbowCount), angelikaCrouchSlipNudge: frames(geometryRaw.angelikaCrouchSlipNudge, angelikaCrouchSlipNudgeCount), angelikaCrouchSweep: frames(geometryRaw.angelikaCrouchSweep, angelikaCrouchSweepCount), angelikaHotSet: frames(geometryRaw.angelikaHotSet, angelikaHotSetCount), angelikaBackToMark: frames(geometryRaw.angelikaBackToMark, angelikaBackToMarkCount), angelikaStartAgain: frames(geometryRaw.angelikaStartAgain, angelikaStartAgainCount), angelikaStarlight: frames(geometryRaw.angelikaStarlight, angelikaStarlightCount), angelikaOverheadCrack: frames(geometryRaw.angelikaOverheadCrack, angelikaOverheadCrackCount), angelikaLashBackhand: frames(geometryRaw.angelikaLashBackhand, angelikaLashBackhandCount), angelikaLastDance: frames(geometryRaw.angelikaLastDance, angelikaLastDanceCount), banditNearStraight: frames(geometryRaw.banditNearStraight, banditNearStraightCount), banditFarStraight: frames(geometryRaw.banditFarStraight, banditFarStraightCount), banditHeavyDrop: frames(geometryRaw.banditHeavyDrop, banditHeavyDropCount), banditShoeNudge: frames(geometryRaw.banditShoeNudge, banditShoeNudgeCount), banditShoePress: frames(geometryRaw.banditShoePress, banditShoePressCount), banditLowStraight: frames(geometryRaw.banditLowStraight, banditLowStraightCount), banditLowRising: frames(geometryRaw.banditLowRising, banditLowRisingCount), banditLowShoe: frames(geometryRaw.banditLowShoe, banditLowShoeCount), banditLowSweep: frames(geometryRaw.banditLowSweep, banditLowSweepCount), banditBellyShove: frames(geometryRaw.banditBellyShove, banditBellyShoveCount), banditHeadlong: frames(geometryRaw.banditHeadlong, banditHeadlongCount), banditGroundWave: frames(geometryRaw.banditGroundWave, banditGroundWaveCount), banditSkyBelly: frames(geometryRaw.banditSkyBelly, banditSkyBellyCount), banditTumble: frames(geometryRaw.banditTumble, banditTumbleCount), banditFloorTile: frames(geometryRaw.banditFloorTile, banditFloorTileCount), banditNineCan: frames(geometryRaw.banditNineCan, banditNineCanCount), banditNineCanLeft: frames(geometryRaw.banditNineCanLeft, banditNineCanLeftCount), banditSideThrow: frames(geometryRaw.banditSideThrow, banditSideThrowCount), slider: boxes(geometryRaw.slider), sliderStates: poses(geometryRaw.sliderStates, sliderCount - 1), sliderWalk: frames(geometryRaw.sliderWalk, sliderWalkCount), grandma: boxes(geometryRaw.grandma), grandmaStates: poses(geometryRaw.grandmaStates, grandmaCount - 1), grandmaWalk: frames(geometryRaw.grandmaWalk, grandmaWalkCount), grandmaNearPalm: frames(geometryRaw.grandmaNearPalm, grandmaNearPalmCount), grandmaFarPalm: frames(geometryRaw.grandmaFarPalm, grandmaFarPalmCount), grandmaDoublePalm: frames(geometryRaw.grandmaDoublePalm, grandmaDoublePalmCount), grandmaScuff: frames(geometryRaw.grandmaScuff, grandmaScuffCount), grandmaBoot: frames(geometryRaw.grandmaBoot, grandmaBootCount), grandmaLowPalm: frames(geometryRaw.grandmaLowPalm, grandmaLowPalmCount), grandmaLowNudge: frames(geometryRaw.grandmaLowNudge, grandmaLowNudgeCount), grandmaLowRise: frames(geometryRaw.grandmaLowRise, grandmaLowRiseCount), grandmaTicket: frames(geometryRaw.grandmaTicket, grandmaTicketCount), grandmaQueue: frames(geometryRaw.grandmaQueue, grandmaQueueCount), grandmaLowSweep: frames(geometryRaw.grandmaLowSweep, grandmaLowSweepCount), grandmaUmbrellaPop: frames(geometryRaw.grandmaUmbrellaPop, grandmaUmbrellaPopCount), grandmaUmbrellaPoke: frames(geometryRaw.grandmaUmbrellaPoke, grandmaUmbrellaPokeCount), grandmaUmbrellaBoomerang: frames(geometryRaw.grandmaUmbrellaBoomerang, grandmaUmbrellaBoomerangCount), grandmaUmbrellaFlight: frames(geometryRaw.grandmaUmbrellaFlight, grandmaUmbrellaFlightCount), grandmaStoolBackflip: frames(geometryRaw.grandmaStoolBackflip, grandmaStoolBackflipCount), grandmaTrolleyRide: frames(geometryRaw.grandmaTrolleyRide, grandmaTrolleyRideCount), grandmaTrolleyWrap: frames(geometryRaw.grandmaTrolleyWrap, grandmaTrolleyWrapCount), grandmaLowTumble: frames(geometryRaw.grandmaLowTumble, grandmaLowTumbleCount), sliderJabs: frames(geometryRaw.sliderJabs, sliderJabCount), sliderEncore: frames(geometryRaw.sliderEncore, sliderEncoreCount), sliderCrouchJab: frames(geometryRaw.sliderCrouchJab, sliderCrouchJabCount), sliderKneeSlide: frames(geometryRaw.sliderKneeSlide, sliderKneeSlideCount), sliderScream: frames(geometryRaw.sliderScream, sliderScreamCount), sliderHairWhirl: frames(geometryRaw.sliderHairWhirl, sliderHairWhirlCount), sliderStandingKnee: frames(geometryRaw.sliderStandingKnee, sliderStandingKneeCount), sliderJumpingKnee: frames(geometryRaw.sliderJumpingKnee, sliderJumpingKneeCount), sliderManeWindmill: frames(geometryRaw.sliderManeWindmill, sliderManeWindmillCount), sliderDoublePlunge: frames(geometryRaw.sliderDoublePlunge, sliderDoublePlungeCount), animatorCrouchKick: poses(geometryRaw.animatorCrouchKick, animatorCount - 1), animatorHighKick: frames(geometryRaw.animatorHighKick, animatorHighKickCount), animatorClawPounce: frames(geometryRaw.animatorClawPounce, animatorClawPounceCount), animatorBrickPocket: frames(geometryRaw.animatorBrickPocket, animatorBrickPocketCount), animatorEdgeReturn: frames(geometryRaw.animatorEdgeReturn, animatorEdgeReturnCount), animatorStandingBite: frames(geometryRaw.animatorStandingBite, animatorStandingBiteCount), animatorCrouchingBite: frames(geometryRaw.animatorCrouchingBite, animatorCrouchingBiteCount), animatorHopDart: frames(geometryRaw.animatorHopDart, animatorHopDartCount), animatorHopRise: frames(geometryRaw.animatorHopRise, animatorHopRiseCount), animatorAirWheel: frames(geometryRaw.animatorAirWheel, animatorAirWheelCount), officerWalk: frames(geometryRaw.officerWalk, officerWalkCount), officerShot: frames(geometryRaw.officerShot, officerShotCount), officerShotDown: frames(geometryRaw.officerShotDown, officerShotDownCount),
    officerBaton: frames(geometryRaw.officerBaton, officerBatonCount),
    officerBatonUpper: frames(geometryRaw.officerBatonUpper, officerBatonUpperCount),    officerBatonUpperStand: frames(geometryRaw.officerBatonUpperStand, officerBatonUpperStandCount),
    officerBatonReturn: frames(geometryRaw.officerBatonReturn, officerBatonReturnCount),
    officerLight: frames(geometryRaw.officerLight, officerLightCount),
    officerCrouchKick: frames(geometryRaw.officerCrouchKick, officerCrouchKickCount),
    officerSweep: frames(geometryRaw.officerSweep, officerSweepCount),
    officerRearKick: frames(geometryRaw.officerRearKick, officerRearKickCount),
    officerLeadKick: frames(geometryRaw.officerLeadKick, officerLeadKickCount),
    officerCrouchPunch: frames(geometryRaw.officerCrouchPunch, officerCrouchPunchCount),

    jab: frames(geometryRaw.jab, spriteSets.jab.count), cross: boxes(geometryRaw.cross), walk: frames(geometryRaw.walk, spriteSets.walk.count), face };
  const flightRaw = object(v.umbrellaFlight, ['steerSpeed', 'climbSpeed', 'ceiling', 'floorAltitude', 'liftoffAltitude'], 'umbrellaFlight');
  const umbrellaFlight: UmbrellaFlightTuning = {
    steerSpeed: num(flightRaw.steerSpeed, 'umbrellaFlight.steerSpeed', 1, 5000),
    climbSpeed: num(flightRaw.climbSpeed, 'umbrellaFlight.climbSpeed', 1, 5000),
    ceiling: num(flightRaw.ceiling, 'umbrellaFlight.ceiling', 1, 2000),
    floorAltitude: num(flightRaw.floorAltitude, 'umbrellaFlight.floorAltitude', 0, 2000),
    liftoffAltitude: num(flightRaw.liftoffAltitude, 'umbrellaFlight.liftoffAltitude', 0, 2000),
  };
  if (!(umbrellaFlight.floorAltitude <= umbrellaFlight.liftoffAltitude && umbrellaFlight.liftoffAltitude <= umbrellaFlight.ceiling)) return fail('umbrellaFlight.altitudes');
  const canRaw = object(v.banditNineCan, ['healShare', 'chargesPerRound', 'completion', 'cpuHpShare'], 'banditNineCan');
  const banditNineCan: BanditNineCanTuning = {
    healShare: num(canRaw.healShare, 'banditNineCan.healShare', 0.01, 0.5),
    chargesPerRound: integer(canRaw.chargesPerRound, 'banditNineCan.chargesPerRound', 1, 1),
    completion: num(canRaw.completion, 'banditNineCan.completion', 1 / simulationHz, 10),
    cpuHpShare: num(canRaw.cpuHpShare, 'banditNineCan.cpuHpShare', 0.1, 0.9),
  };
    const projectileRaw = object(v.projectile, ['dirtFlick', 'ticket', 'queue', 'stool', 'trolleyWrap', 'banditWave', 'umbrellaBoomerang', 'banditTile', 'hotSet'], 'projectile');
  const dirtRaw = object(projectileRaw.dirtFlick, ['radius', 'forwardSpeed', 'upSpeed', 'gravity', 'launchAhead', 'launchHeight', 'startup', 'ttl', 'damage', 'faceStun', 'level', 'maxActivePerOwner'], 'dirtFlick');
  const dirtFlickTuning = {
    radius: num(dirtRaw.radius, 'radius', 1, 100),
    forwardSpeed: num(dirtRaw.forwardSpeed, 'forwardSpeed', 1, 5000),
    upSpeed: num(dirtRaw.upSpeed, 'upSpeed', 0, 5000),
    gravity: num(dirtRaw.gravity, 'gravity', 1, 10000),
    launchAhead: num(dirtRaw.launchAhead, 'launchAhead', 0, 2000),
    launchHeight: num(dirtRaw.launchHeight, 'launchHeight', 0, 2000),
    startup: num(dirtRaw.startup, 'startup', 1 / simulationHz, 10),
    ttl: num(dirtRaw.ttl, 'ttl', 1 / simulationHz, 30),
    damage: integer(dirtRaw.damage, 'damage', 0, 100),
    faceStun: num(dirtRaw.faceStun, 'faceStun', 0, 10),
    level: choice(dirtRaw.level, ['high', 'mid', 'low', 'overhead'], 'level'),
    maxActivePerOwner: integer(dirtRaw.maxActivePerOwner, 'maxActivePerOwner', 1, 4),
  };
  const ticketRaw = object(projectileRaw.ticket, ['radius', 'forwardSpeed', 'launchAhead', 'launchHeight', 'startup', 'ttl', 'damage', 'hitstun', 'stop', 'push', 'level', 'maxActivePerOwner'], 'ticket');
  if (!Array.isArray(ticketRaw.stop) || ticketRaw.stop.length !== 2) return fail('ticket.stop');
  const ticketStop = [num(ticketRaw.stop[0], 'ticket.stop[0]', 0, 10), num(ticketRaw.stop[1], 'ticket.stop[1]', 0, 10)] as [number, number];
  const projectileTicket = {
    radius: num(ticketRaw.radius, 'radius', 1, 100),
    forwardSpeed: num(ticketRaw.forwardSpeed, 'forwardSpeed', 1, 5000),
    launchAhead: num(ticketRaw.launchAhead, 'launchAhead', 0, 2000),
    launchHeight: num(ticketRaw.launchHeight, 'launchHeight', 0, 2000),
    startup: num(ticketRaw.startup, 'startup', 1 / simulationHz, 10),
    ttl: num(ticketRaw.ttl, 'ttl', 1 / simulationHz, 30),
    damage: integer(ticketRaw.damage, 'damage', 0, 100),
    hitstun: num(ticketRaw.hitstun, 'hitstun', 0, 10),
    stop: ticketStop,
    push: integer(ticketRaw.push, 'push', 0, 500),
    level: choice(ticketRaw.level, ['high', 'mid', 'low', 'overhead'], 'level'),
    maxActivePerOwner: integer(ticketRaw.maxActivePerOwner, 'maxActivePerOwner', 1, 4),
  };
  
  const queueTuningRaw = object(projectileRaw.queue, ['radius', 'forwardSpeed', 'launchAhead', 'launchHeight', 'startup', 'ttl', 'fade', 'damage', 'hitstun', 'stop', 'push', 'level', 'maxActivePerOwner'], 'queue');
  const projectileQueue = {
    radius: num(queueTuningRaw.radius, 'radius', 1, 100),
    forwardSpeed: num(queueTuningRaw.forwardSpeed, 'forwardSpeed', 0, 5000),
    launchAhead: num(queueTuningRaw.launchAhead, 'launchAhead', 0, 2000),
    launchHeight: num(queueTuningRaw.launchHeight, 'launchHeight', 0, 2000),
    startup: num(queueTuningRaw.startup, 'startup', 1 / simulationHz, 10),
    ttl: num(queueTuningRaw.ttl, 'ttl', 1 / simulationHz, 30),
    fade: num(queueTuningRaw.fade, 'fade', 1 / simulationHz, 30),
    damage: integer(queueTuningRaw.damage, 'damage', 0, 100),
    hitstun: num(queueTuningRaw.hitstun, 'hitstun', 0, 10),
    stop: [num((queueTuningRaw.stop as [number, number])[0], 'stop[0]', 0, 10), num((queueTuningRaw.stop as [number, number])[1], 'stop[1]', 0, 10)] as [number, number],
    push: integer(queueTuningRaw.push, 'push', 0, 500),
    level: choice(queueTuningRaw.level, ['high', 'mid', 'low', 'overhead'], 'level'),
    maxActivePerOwner: integer(queueTuningRaw.maxActivePerOwner, 'maxActivePerOwner', 1, 4),
  };
  const stoolRaw = object(projectileRaw.stool, ['radius', 'forwardSpeed', 'upSpeed', 'gravity', 'launchAhead', 'launchHeight', 'startup', 'ttl', 'spin', 'damage', 'hitstun', 'stop', 'push', 'level', 'maxActivePerOwner'], 'stool');
  if (!Array.isArray(stoolRaw.stop) || stoolRaw.stop.length !== 2) return fail('stool.stop');
  const projectileStool: StoolTuning = {
    radius: num(stoolRaw.radius, 'stool.radius', 1, 100),
    forwardSpeed: num(stoolRaw.forwardSpeed, 'stool.forwardSpeed', 1, 5000),
    upSpeed: num(stoolRaw.upSpeed, 'stool.upSpeed', 0, 5000),
    gravity: num(stoolRaw.gravity, 'stool.gravity', 1, 10000),
    launchAhead: num(stoolRaw.launchAhead, 'stool.launchAhead', 0, 2000),
    launchHeight: num(stoolRaw.launchHeight, 'stool.launchHeight', 0, 2000),
    startup: num(stoolRaw.startup, 'stool.startup', 1 / simulationHz, 10),
    ttl: num(stoolRaw.ttl, 'stool.ttl', 1 / simulationHz, 30),
    spin: num(stoolRaw.spin, 'stool.spin', 0, 50),
    damage: integer(stoolRaw.damage, 'stool.damage', 0, 100),
    hitstun: num(stoolRaw.hitstun, 'stool.hitstun', 0, 10),
    stop: [num(stoolRaw.stop[0], 'stool.stop[0]', 0, 10), num(stoolRaw.stop[1], 'stool.stop[1]', 0, 10)] as [number, number],
    push: integer(stoolRaw.push, 'stool.push', 0, 500),
    level: choice(stoolRaw.level, ['high', 'mid', 'low', 'overhead'], 'stool.level'),
    maxActivePerOwner: integer(stoolRaw.maxActivePerOwner, 'stool.maxActivePerOwner', 1, 4),
  };
  const wrapRaw = object(projectileRaw.trolleyWrap, ['release', 'ttl', 'launchAhead', 'parkAhead', 'outboundSpeed', 'returnSpeed', 'transitDelay', 'catchPrep', 'catchStop', 'cartBehind', 'cartAhead', 'hitNear', 'hitFar', 'hitTop', 'damage', 'hitstun', 'stop', 'push', 'guardPush', 'level', 'maxActivePerOwner'], 'trolleyWrap');
  if (!Array.isArray(wrapRaw.stop) || wrapRaw.stop.length !== 2) return fail('trolleyWrap.stop');
  const projectileTrolleyWrap: TrolleyWrapTuning = {
    release: num(wrapRaw.release, 'trolleyWrap.release', 1 / simulationHz, 10),
    ttl: num(wrapRaw.ttl, 'trolleyWrap.ttl', 1 / simulationHz, 30),
    launchAhead: num(wrapRaw.launchAhead, 'trolleyWrap.launchAhead', 0, 2000),
    parkAhead: num(wrapRaw.parkAhead, 'trolleyWrap.parkAhead', 0, 2000),
    outboundSpeed: num(wrapRaw.outboundSpeed, 'trolleyWrap.outboundSpeed', 1, 8000),
    returnSpeed: num(wrapRaw.returnSpeed, 'trolleyWrap.returnSpeed', 1, 8000),
    transitDelay: num(wrapRaw.transitDelay, 'trolleyWrap.transitDelay', 0, 5),
    catchPrep: num(wrapRaw.catchPrep, 'trolleyWrap.catchPrep', 0, 2),
    catchStop: num(wrapRaw.catchStop, 'trolleyWrap.catchStop', 1 / simulationHz, 2),
    cartBehind: num(wrapRaw.cartBehind, 'trolleyWrap.cartBehind', 0, 1000),
    cartAhead: num(wrapRaw.cartAhead, 'trolleyWrap.cartAhead', 0, 1000),
    hitNear: num(wrapRaw.hitNear, 'trolleyWrap.hitNear', 0, 1000),
    hitFar: num(wrapRaw.hitFar, 'trolleyWrap.hitFar', 0, 1000),
    hitTop: num(wrapRaw.hitTop, 'trolleyWrap.hitTop', 1, 800),
    damage: integer(wrapRaw.damage, 'trolleyWrap.damage', 0, 100),
    hitstun: num(wrapRaw.hitstun, 'trolleyWrap.hitstun', 0, 10),
    stop: [num((wrapRaw.stop as [number, number])[0], 'trolleyWrap.stop[0]', 0, 10), num((wrapRaw.stop as [number, number])[1], 'trolleyWrap.stop[1]', 0, 10)] as [number, number],
    push: integer(wrapRaw.push, 'trolleyWrap.push', 0, 500),
    guardPush: integer(wrapRaw.guardPush, 'trolleyWrap.guardPush', 0, 500),
    level: choice(wrapRaw.level, ['high', 'mid', 'low', 'overhead'], 'trolleyWrap.level'),
    maxActivePerOwner: integer(wrapRaw.maxActivePerOwner, 'trolleyWrap.maxActivePerOwner', 1, 4),
  };
  if (!(projectileTrolleyWrap.hitNear < projectileTrolleyWrap.hitFar)) return fail('trolleyWrap.hitNear');
  const waveRaw = object(projectileRaw.banditWave, ['release', 'forwardSpeed', 'launchAhead', 'range', 'ttl', 'fade', 'hitNear', 'hitFar', 'hitTop', 'damage', 'hitstun', 'stop', 'push', 'guardPush', 'level', 'maxActivePerOwner'], 'banditWave');
  if (!Array.isArray(waveRaw.stop) || waveRaw.stop.length !== 2) return fail('banditWave.stop');
  const projectileBanditWave: BanditWaveTuning = {
    release: num(waveRaw.release, 'banditWave.release', 1 / simulationHz, 10),
    forwardSpeed: num(waveRaw.forwardSpeed, 'banditWave.forwardSpeed', 1, 8000),
    launchAhead: num(waveRaw.launchAhead, 'banditWave.launchAhead', 0, 2000),
    range: num(waveRaw.range, 'banditWave.range', 1, 4000),
    ttl: num(waveRaw.ttl, 'banditWave.ttl', 1 / simulationHz, 30),
    fade: num(waveRaw.fade, 'banditWave.fade', 0, 2),
    hitNear: num(waveRaw.hitNear, 'banditWave.hitNear', -1000, 1000),
    hitFar: num(waveRaw.hitFar, 'banditWave.hitFar', -1000, 1000),
    hitTop: num(waveRaw.hitTop, 'banditWave.hitTop', 1, 800),
    damage: integer(waveRaw.damage, 'banditWave.damage', 0, 100),
    hitstun: num(waveRaw.hitstun, 'banditWave.hitstun', 0, 10),
    stop: [num(waveRaw.stop[0], 'banditWave.stop[0]', 0, 10), num(waveRaw.stop[1], 'banditWave.stop[1]', 0, 10)] as [number, number],
    push: integer(waveRaw.push, 'banditWave.push', 0, 500),
    guardPush: integer(waveRaw.guardPush, 'banditWave.guardPush', 0, 500),
    level: choice(waveRaw.level, ['high', 'mid', 'low', 'overhead'], 'banditWave.level'),
    maxActivePerOwner: integer(waveRaw.maxActivePerOwner, 'banditWave.maxActivePerOwner', 1, 4),
  };
  if (!(projectileBanditWave.hitNear < projectileBanditWave.hitFar)) return fail('banditWave.hitNear');
  const boomerangRaw = object(projectileRaw.umbrellaBoomerang, ['release', 'ttl', 'launchAhead', 'launchHeight', 'launchRotation', 'spinRate', 'turnAhead', 'turnHeight', 'outboundTime', 'outboundBow', 'returnLaneHeight', 'returnMidHeight', 'returnApproachHeight', 'inboundTime', 'returnSpeed', 'catchAhead', 'catchHeight', 'catchPrep', 'catchStop', 'radius', 'damage', 'hitstun', 'stop', 'push', 'guardPush', 'level', 'maxActivePerOwner'], 'umbrellaBoomerang');
  if (!Array.isArray(boomerangRaw.stop) || boomerangRaw.stop.length !== 2) return fail('umbrellaBoomerang.stop');
  const projectileUmbrellaBoomerang: UmbrellaBoomerangTuning = {
    release: num(boomerangRaw.release, 'umbrellaBoomerang.release', 1 / simulationHz, 10),
    ttl: num(boomerangRaw.ttl, 'umbrellaBoomerang.ttl', 1 / simulationHz, 30),
    launchAhead: num(boomerangRaw.launchAhead, 'umbrellaBoomerang.launchAhead', 0, 2000),
    launchHeight: num(boomerangRaw.launchHeight, 'umbrellaBoomerang.launchHeight', 0, 2000),
    launchRotation: num(boomerangRaw.launchRotation, 'umbrellaBoomerang.launchRotation', -720, 720),
    spinRate: num(boomerangRaw.spinRate, 'umbrellaBoomerang.spinRate', 0, 10000),
    turnAhead: num(boomerangRaw.turnAhead, 'umbrellaBoomerang.turnAhead', 0, 2000),
    turnHeight: num(boomerangRaw.turnHeight, 'umbrellaBoomerang.turnHeight', 0, 2000),
    outboundTime: num(boomerangRaw.outboundTime, 'umbrellaBoomerang.outboundTime', 1 / simulationHz, 10),
    outboundBow: num(boomerangRaw.outboundBow, 'umbrellaBoomerang.outboundBow', -1000, 1000),
    returnLaneHeight: num(boomerangRaw.returnLaneHeight, 'umbrellaBoomerang.returnLaneHeight', 0, 2000),
    returnMidHeight: num(boomerangRaw.returnMidHeight, 'umbrellaBoomerang.returnMidHeight', 0, 2000),
    returnApproachHeight: num(boomerangRaw.returnApproachHeight, 'umbrellaBoomerang.returnApproachHeight', 0, 2000),
    inboundTime: num(boomerangRaw.inboundTime, 'umbrellaBoomerang.inboundTime', 1 / simulationHz, 10),
    returnSpeed: num(boomerangRaw.returnSpeed, 'umbrellaBoomerang.returnSpeed', 1, 8000),
    catchAhead: num(boomerangRaw.catchAhead, 'umbrellaBoomerang.catchAhead', 0, 2000),
    catchHeight: num(boomerangRaw.catchHeight, 'umbrellaBoomerang.catchHeight', 0, 2000),
    catchPrep: num(boomerangRaw.catchPrep, 'umbrellaBoomerang.catchPrep', 0, 2),
    catchStop: num(boomerangRaw.catchStop, 'umbrellaBoomerang.catchStop', 1 / simulationHz, 2),
    radius: num(boomerangRaw.radius, 'umbrellaBoomerang.radius', 1, 200),
    damage: integer(boomerangRaw.damage, 'umbrellaBoomerang.damage', 0, 100),
    hitstun: num(boomerangRaw.hitstun, 'umbrellaBoomerang.hitstun', 0, 10),
    stop: [num(boomerangRaw.stop[0], 'umbrellaBoomerang.stop[0]', 0, 10), num(boomerangRaw.stop[1], 'umbrellaBoomerang.stop[1]', 0, 10)] as [number, number],
    push: integer(boomerangRaw.push, 'umbrellaBoomerang.push', 0, 500),
    guardPush: integer(boomerangRaw.guardPush, 'umbrellaBoomerang.guardPush', 0, 500),
    level: choice(boomerangRaw.level, ['high', 'mid', 'low', 'overhead'], 'umbrellaBoomerang.level'),
    maxActivePerOwner: integer(boomerangRaw.maxActivePerOwner, 'umbrellaBoomerang.maxActivePerOwner', 1, 4),
  };
  if (!(projectileUmbrellaBoomerang.launchAhead < projectileUmbrellaBoomerang.turnAhead)) return fail('umbrellaBoomerang.launchAhead');
  if (projectileUmbrellaBoomerang.catchAhead >= projectileUmbrellaBoomerang.turnAhead) return fail('umbrellaBoomerang.catchAhead');
  if (!(projectileUmbrellaBoomerang.turnAhead - projectileUmbrellaBoomerang.catchAhead < projectileUmbrellaBoomerang.returnSpeed * projectileUmbrellaBoomerang.inboundTime + 1)) return fail('umbrellaBoomerang.returnSpeed');

  const tileRaw = object(projectileRaw.banditTile, ['release', 'forwardSpeed', 'launchAhead', 'launchHeight', 'upSpeed', 'gravity', 'halfWidth', 'halfHeight', 'ttl', 'fade', 'crackAhead', 'crackStart', 'crackEnd', 'damage', 'hitstun', 'stop', 'push', 'guardPush', 'level', 'maxActivePerOwner', 'reuseCooldown'], 'banditTile');
  if (!Array.isArray(tileRaw.stop) || tileRaw.stop.length !== 2) return fail('banditTile.stop');
  const projectileBanditTile: BanditTileTuning = {
    release: num(tileRaw.release, 'banditTile.release', 1 / simulationHz, 10),
    forwardSpeed: num(tileRaw.forwardSpeed, 'banditTile.forwardSpeed', 1, 8000),
    launchAhead: num(tileRaw.launchAhead, 'banditTile.launchAhead', 0, 2000),
    launchHeight: num(tileRaw.launchHeight, 'banditTile.launchHeight', 1, 2000),
    upSpeed: num(tileRaw.upSpeed, 'banditTile.upSpeed', 0, 5000),
    gravity: num(tileRaw.gravity, 'banditTile.gravity', 1, 20000),
    halfWidth: num(tileRaw.halfWidth, 'banditTile.halfWidth', 1, 500),
    halfHeight: num(tileRaw.halfHeight, 'banditTile.halfHeight', 1, 200),
    ttl: num(tileRaw.ttl, 'banditTile.ttl', 1 / simulationHz, 30),
    fade: num(tileRaw.fade, 'banditTile.fade', 0, 2),
    crackAhead: num(tileRaw.crackAhead, 'banditTile.crackAhead', 0, 1000),
    crackStart: num(tileRaw.crackStart, 'banditTile.crackStart', 0, 10),
    crackEnd: num(tileRaw.crackEnd, 'banditTile.crackEnd', 1 / simulationHz, 10),
    damage: integer(tileRaw.damage, 'banditTile.damage', 0, 100),
    hitstun: num(tileRaw.hitstun, 'banditTile.hitstun', 0, 10),
    stop: [num(tileRaw.stop[0], 'banditTile.stop[0]', 0, 10), num(tileRaw.stop[1], 'banditTile.stop[1]', 0, 10)] as [number, number],
    push: integer(tileRaw.push, 'banditTile.push', 0, 500),
    guardPush: integer(tileRaw.guardPush, 'banditTile.guardPush', 0, 500),
    level: choice(tileRaw.level, ['high', 'mid', 'low', 'overhead'], 'banditTile.level'),
    maxActivePerOwner: integer(tileRaw.maxActivePerOwner, 'banditTile.maxActivePerOwner', 1, 4),
    reuseCooldown: num(tileRaw.reuseCooldown, 'banditTile.reuseCooldown', 0, 30),
  };
  if (!(projectileBanditTile.crackStart < projectileBanditTile.crackEnd)) return fail('banditTile.crack');
  const hotSetRaw = object(projectileRaw.hotSet, ['release', 'revealStart', 'revealFull', 'forwardSpeed', 'ttl', 'radius', 'damage', 'guardCost', 'hitstun', 'stop', 'push', 'guardPush', 'level', 'maxActivePerOwner'], 'hotSet');
  if (!Array.isArray(hotSetRaw.stop) || hotSetRaw.stop.length !== 2) return fail('hotSet.stop');
  const projectileHotSet: HotSetTuning = {
    release: num(hotSetRaw.release, 'hotSet.release', 1 / simulationHz, 10),
    revealStart: num(hotSetRaw.revealStart, 'hotSet.revealStart', 0, 10),
    revealFull: num(hotSetRaw.revealFull, 'hotSet.revealFull', 0, 10),
    forwardSpeed: num(hotSetRaw.forwardSpeed, 'hotSet.forwardSpeed', 1, 8000),
    ttl: num(hotSetRaw.ttl, 'hotSet.ttl', 1 / simulationHz, 30),
    radius: num(hotSetRaw.radius, 'hotSet.radius', 1, 100),
    damage: integer(hotSetRaw.damage, 'hotSet.damage', 0, 100),
    guardCost: integer(hotSetRaw.guardCost, 'hotSet.guardCost', 1, 100),
    hitstun: num(hotSetRaw.hitstun, 'hotSet.hitstun', 0, 10),
    stop: [num(hotSetRaw.stop[0], 'hotSet.stop[0]', 0, 10), num(hotSetRaw.stop[1], 'hotSet.stop[1]', 0, 10)] as [number, number],
    push: integer(hotSetRaw.push, 'hotSet.push', 0, 500),
    guardPush: integer(hotSetRaw.guardPush, 'hotSet.guardPush', 0, 500),
    level: choice(hotSetRaw.level, ['high', 'mid', 'low', 'overhead'], 'hotSet.level'),
    maxActivePerOwner: integer(hotSetRaw.maxActivePerOwner, 'hotSet.maxActivePerOwner', 1, 4),
  };
  if (!(projectileHotSet.revealStart < projectileHotSet.revealFull && projectileHotSet.revealFull <= projectileHotSet.release)) return fail('hotSet.reveal');
  if (!(projectileHotSet.ttl > projectileHotSet.release)) return fail('hotSet.ttl');
  const projectile = { dirtFlick: dirtFlickTuning, ticket: projectileTicket, queue: projectileQueue, stool: projectileStool, trolleyWrap: projectileTrolleyWrap, banditWave: projectileBanditWave, umbrellaBoomerang: projectileUmbrellaBoomerang, banditTile: projectileBanditTile, hotSet: projectileHotSet };
  const kinds = ATTACK_IDS;
  const rawMoves = object(v.moves, kinds, 'moves');
  const moves = Object.fromEntries(kinds.map(id => {    const m = object(rawMoves[id], [...STATS, 'guardPush', 'cels', 'strikes', 'advance', 'slide', 'recoveryExtensions', ...(id === 'thrust' ? ['travel'] as const : []), ...(id === 'animatorClawPounce' ? ['pounce'] as const : []), ...(id === 'animatorAirWheel' ? ['hop'] as const : []), ...(id === 'sliderKneeJump' ? ['kneeJump'] as const : [])], id), data = stats(m);
    if (!Array.isArray(m.cels) || !m.cels.length || m.cels.length > 32) return fail('cels');
    if (m.guardPush !== undefined) data.guardPush = num(m.guardPush, `${id}.guardPush`, 0, 1000);
    let pounce: Move['pounce'];
    if (id === 'animatorClawPounce' && m.pounce === undefined) return fail('pounce');
    if (m.pounce !== undefined) {
      const raw = object(m.pounce, ['distance', 'height'], 'pounce');
      pounce = { distance: num(raw.distance, 'pounce.distance', 1, 2000), height: num(raw.height, 'pounce.height', 0, 1000) };
    }
    let hop: Move['hop'];
    if (id === 'animatorAirWheel' && m.hop === undefined) return fail('hop');
    if (m.hop !== undefined) {
      const raw = object(m.hop, ['distance', 'height'], 'hop');
      hop = { distance: num(raw.distance, 'hop.distance', 1, 2000), height: num(raw.height, 'hop.height', 0, 1000) };
    }
    let kneeJump: Move['kneeJump'];
    if (id === 'sliderKneeJump' && m.kneeJump === undefined) return fail('kneeJump');
    if (m.kneeJump !== undefined) {
      const raw = object(m.kneeJump, ['distance', 'height'], 'kneeJump');
      kneeJump = { distance: num(raw.distance, 'kneeJump.distance', 1, 2000), height: num(raw.height, 'kneeJump.height', 0, 1000) };
    }
    let recoveryExtensions: RecoveryExtensions | undefined;
    if (m.recoveryExtensions !== undefined) {
      const raw = object(m.recoveryExtensions, ['hit', 'block', 'miss'], `${id}.recoveryExtensions`);
      recoveryExtensions = {};
      for (const outcome of ['hit', 'block', 'miss'] as const) {
        if (raw[outcome] !== undefined) {
          recoveryExtensions[outcome] = num(raw[outcome], `${id}.recoveryExtensions.${outcome}`, recoveryExtensionLimit.min, recoveryExtensionLimit.max);
        }
      }
    }
    const cels = m.cels.map(c => cel(c, OFFICER_ATTACK_IDS.includes(id) ? officerClipPoseLimit(id) : ANIMATOR_ATTACK_IDS.includes(id) ? animatorClipPoseLimit(id) : SLIDER_ATTACK_IDS.includes(id) ? sliderClipPoseLimit(id) : GRANDMA_ATTACK_IDS.includes(id) ? grandmaClipPoseLimit(id) : BANDIT_ATTACK_IDS.includes(id) ? banditClipPoseLimit(id) : ANGELIKA_ATTACK_IDS.includes(id) ? angelikaClipPoseLimit(id) : poseLimit(WORKER_ATTACK_IDS.includes(id)), RANGED_ATTACK_IDS.includes(id)));
    if (!cels.some(c => c.phase === 'active')) return fail('active phase');
    // Optional cumulative forward step: one arena-pixel offset per cel, never
    // decreasing. The left light uses it to account for its approved advance
    // once; the right stays planted and declares none.
    let advance: Move['advance'];
    if (m.advance !== undefined) {
      if (!Array.isArray(m.advance) || m.advance.length !== cels.length) return fail('advance');
      let previous = 0;
      advance = m.advance.map(entry => {
        const value = num(entry, 'advance', 0, 600);
        if (value < previous - 1e-9) return fail('advance order');
        previous = value; return value;
      });
      if (!advance.some(value => value > 0)) return fail('advance zero');
    }
    // Optional continuous grounded slide (#734): one distance spent evenly across
    // the named cels, which carry the body forward before and through the contact.
    let slide: Move['slide'];
    if (m.slide !== undefined) {
      if (advance) return fail('advance/slide');
      const raw = object(m.slide, ['distance', 'cels'], 'slide');
      if (!Array.isArray(raw.cels) || !raw.cels.length || raw.cels.length > 8) return fail('slide.cels');
      const indices = raw.cels.map(entry => integer(entry, 'slide.cels', 0, cels.length - 1));
      if (indices.some((cel, index) => index > 0 && cel !== indices[index - 1]! + 1)) return fail('slide.cels order');
      if (indices.some(index => cels[index]!.phase === 'recovery')) return fail('slide.cels phase');
      slide = { distance: num(raw.distance, 'slide.distance', 1, 600), cels: indices };
    }
    let travel: Move['travel'];
    if (id === 'thrust') {
      const raw = object(m.travel, ['slide', 'follow', 'slideCel', 'followCel'], 'thrust.travel');
      const slideCel = integer(raw.slideCel, 'thrust.travel.slideCel', 0, cels.length - 1);
      const followCel = integer(raw.followCel, 'thrust.travel.followCel', 0, cels.length - 1);
      if (cels[slideCel]?.phase !== 'active' || cels[followCel]?.phase !== 'active' || followCel <= slideCel) return fail('thrust.travel cel');
      travel = { slide: num(raw.slide, 'thrust.travel.slide', 1, 600), follow: num(raw.follow, 'thrust.travel.follow', 0, 60), slideCel, followCel };
    }
    let strikes: MoveData['strikes'];
    if (m.strikes !== undefined) {
      if (!Array.isArray(m.strikes) || m.strikes.length !== cels.filter(c => c.phase === 'active').length) return fail('strikes');
      strikes = m.strikes.map(raw => {
        const patch = object(raw, STATS, 'strike'), validated = stats({ ...data, ...patch });
        return Object.fromEntries(Object.keys(patch).map(key => [key, validated[key as keyof typeof validated]]));
      });
    }
    return [id, { ...data, cels, ...(recoveryExtensions ? { recoveryExtensions } : {}), ...(strikes ? { strikes } : {}), ...(pounce ? { pounce } : {}), ...(hop ? { hop } : {}), ...(kneeJump ? { kneeJump } : {}), ...(travel ? { travel } : {}), ...(advance ? { advance } : {}), ...(slide ? { slide } : {}) }];
  })) as CombatData['moves'];
  const wrapCels = moves.grandmaTrolleyWrap.cels;
  const wrapWindup = wrapCels.slice(0, wrapCels.findIndex(cel => cel.phase === 'active')).reduce((sum, cel) => sum + cel.duration, 0);
  const wrapActive = wrapCels.filter(cel => cel.phase === 'active').reduce((sum, cel) => sum + cel.duration, 0);
  if (Math.abs(wrapWindup + wrapActive - projectileTrolleyWrap.release) > 1e-9) return fail('trolleyWrap.release');
  const boomerangCels = moves.grandmaUmbrellaBoomerang.cels;
  const boomerangWindup = boomerangCels.slice(0, boomerangCels.findIndex(cel => cel.phase === 'active')).reduce((sum, cel) => sum + cel.duration, 0);
  const boomerangActive = boomerangCels.filter(cel => cel.phase === 'active').reduce((sum, cel) => sum + cel.duration, 0);
  if (Math.abs(boomerangWindup + boomerangActive - projectileUmbrellaBoomerang.release) > 1e-9) return fail('umbrellaBoomerang.release');
  if (projectileUmbrellaBoomerang.ttl <= projectileUmbrellaBoomerang.release + projectileUmbrellaBoomerang.outboundTime + projectileUmbrellaBoomerang.inboundTime + projectileUmbrellaBoomerang.catchPrep + projectileUmbrellaBoomerang.catchStop) return fail('umbrellaBoomerang.ttl');
  const waveCels = moves.banditGroundWave.cels;
  const waveFirstActive = waveCels.findIndex(cel => cel.phase === 'active');
  const waveWindup = waveFirstActive < 0 ? 0 : waveCels.slice(0, waveFirstActive).reduce((sum, cel) => sum + cel.duration, 0);
  const waveClip = waveCels.reduce((sum, cel) => sum + cel.duration, 0);
  if (Math.abs(waveWindup - projectileBanditWave.release) > 1e-9) return fail('banditWave.release');
  if (projectileBanditWave.ttl <= waveClip + 1e-9) return fail('banditWave.ttl');
  if (projectileBanditWave.ttl * projectileBanditWave.forwardSpeed + 1e-6 < projectileBanditWave.range) return fail('banditWave.range');
  const tileCels = moves.banditFloorTile.cels;
  const tileFirstActive = tileCels.findIndex(cel => cel.phase === 'active');
  const tileWindup = tileFirstActive < 0 ? 0 : tileCels.slice(0, tileFirstActive).reduce((sum, cel) => sum + cel.duration, 0);
  if (Math.abs(tileWindup - projectileBanditTile.release) > 1e-9) return fail('banditTile.release');
  if (projectileBanditTile.crackStart >= projectileBanditTile.release) return fail('banditTile.crackStart');
  const canCels = moves.banditNineCan.cels;
  const canFirstActive = canCels.findIndex(cel => cel.phase === 'active');
  const canWindup = canFirstActive < 0 ? 0 : canCels.slice(0, canFirstActive).reduce((sum, cel) => sum + cel.duration, 0);
  if (Math.abs(canWindup - banditNineCan.completion) > 1e-9) return fail('banditNineCan.completion');
  if (moves.banditNineCan.damage !== 0 || canCels.some(cel => cel.hit.length !== 0)) return fail('banditNineCan.strike');
  const hotSetCels = moves.angelikaHotSet.cels;
  const hotSetFirstActive = hotSetCels.findIndex(cel => cel.phase === 'active');
  const hotSetWindup = hotSetFirstActive < 0 ? 0 : hotSetCels.slice(0, hotSetFirstActive).reduce((sum, cel) => sum + cel.duration, 0);
  if (Math.abs(hotSetWindup - projectileHotSet.release) > 1e-9) return fail('hotSet.release');
  if (hotSetCels.some(cel => cel.hit.length !== 0)) return fail('hotSet.strike');

  const reach = (id: Attack) => Math.max(0, ...moves[id].cels.flatMap(cel => cel.hit.map(box => box.right))) + 65;
  const thrustLimit = reach('thrust') + (moves.thrust.travel?.slide ?? 0);
  for (const id of ['warmup', 'street'] as const) {
    const band = difficulties[id].thrust;
    if (band.minGap < reach('poke')) return fail(`${id}.thrust.minGap`);
    if (band.maxGap >= thrustLimit) return fail(`${id}.thrust.maxGap`);
  }
  const shotRaw = object(v.shot, ['release', 'range', 'speed', 'hitShare', 'guardCost', 'magazine', 'muzzle', 'down'], 'shot');
  const muzzleRaw = object(shotRaw.muzzle, ['ahead', 'height'], 'shot.muzzle');
  const shot = {
    release: num(shotRaw.release, 'shot.release', 1 / simulationHz, 10),
    range: num(shotRaw.range, 'shot.range', 1, 2000),
    speed: num(shotRaw.speed, 'shot.speed', 1, 5000),
    hitShare: num(shotRaw.hitShare, 'shot.hitShare', 0, 1),
    guardCost: integer(shotRaw.guardCost, 'shot.guardCost', 0, 100),
    magazine: integer(shotRaw.magazine, 'shot.magazine', 1, 99),
    muzzle: { ahead: num(muzzleRaw.ahead, 'shot.muzzle.ahead', 0, 2000), height: num(muzzleRaw.height, 'shot.muzzle.height', 0, 2000) },
    down: (() => {
      const raw = object(shotRaw.down, ['release', 'slope', 'muzzle'], 'shot.down');
      const downMuzzle = object(raw.muzzle, ['ahead', 'height'], 'shot.down.muzzle');
      return {
        release: num(raw.release, 'shot.down.release', 1 / simulationHz, 10),
        slope: num(raw.slope, 'shot.down.slope', 0.01, 100),
        muzzle: { ahead: num(downMuzzle.ahead, 'shot.down.muzzle.ahead', 0, 2000), height: num(downMuzzle.height, 'shot.down.muzzle.height', 0, 2000) },
      };
    })(),
  };
  // The clip and the clock name one release boundary: the shot's windup must be exactly it.
  const windup = moves.shot.cels.slice(0, moves.shot.cels.findIndex(cel => cel.phase === 'active')).reduce((sum, cel) => sum + cel.duration, 0);
  if (Math.abs(windup - shot.release) > 1e-9) return fail('shot.release');
  // The downward aim shares B's clip phases around its own key: same boundary rule (#522).
  const downWindup = moves.shotDown.cels.slice(0, moves.shotDown.cels.findIndex(cel => cel.phase === 'active')).reduce((sum, cel) => sum + cel.duration, 0);
  if (Math.abs(downWindup - shot.down.release) > 1e-9) return fail('shot.down.release');
  const folderRaw = object(v.folder, ['release', 'speed', 'range', 'arc', 'launch', 'landingHeight', 'radius', 'maxActivePerOwner'], 'folder');
  const folderLaunchRaw = object(folderRaw.launch, ['ahead', 'height'], 'folder.launch');
  const folder = {
    release: num(folderRaw.release, 'folder.release', 1 / simulationHz, 10),
    speed: num(folderRaw.speed, 'folder.speed', 1, 5000),
    range: num(folderRaw.range, 'folder.range', 1, 2000),
    arc: num(folderRaw.arc, 'folder.arc', 0, 500),
    launch: { ahead: num(folderLaunchRaw.ahead, 'folder.launch.ahead', 0, 2000), height: num(folderLaunchRaw.height, 'folder.launch.height', 0, 2000) },
    landingHeight: num(folderRaw.landingHeight, 'folder.landingHeight', 0, 2000),
    radius: num(folderRaw.radius, 'folder.radius', 1, 200),
    maxActivePerOwner: integer(folderRaw.maxActivePerOwner, 'folder.maxActivePerOwner', 1, 4),
  };
  // The folder clip and its release boundary name the same clock, like the shots.
  const folderWindup = moves.folder.cels.slice(0, moves.folder.cels.findIndex(cel => cel.phase === 'active')).reduce((sum, cel) => sum + cel.duration, 0);
  if (Math.abs(folderWindup - folder.release) > 1e-9) return fail('folder.release');
  // The brick toss tuning (#891): the registered launch origin (#890) with the
  // release's own flight and reuse values. The release boundary names the same
  // clock as the clip: the armed window fires exactly at the windup->active
  // boundary of the `animatorBrickPocket` move, like the folder's release.
  const brickRaw = object(v.brickToss, ['launch', 'radius', 'forwardSpeed', 'upSpeed', 'gravity', 'release', 'ttl', 'maxActivePerOwner'], 'brickToss');
  const brickLaunchRaw = object(brickRaw.launch, ['ahead', 'height'], 'brickToss.launch');
  const brickToss: BrickTossTuning = {
    launch: { ahead: num(brickLaunchRaw.ahead, 'brickToss.launch.ahead', 0, 2000), height: num(brickLaunchRaw.height, 'brickToss.launch.height', 0, 2000) },
    radius: num(brickRaw.radius, 'brickToss.radius', 1, 200),
    forwardSpeed: num(brickRaw.forwardSpeed, 'brickToss.forwardSpeed', 1, 5000),
    upSpeed: num(brickRaw.upSpeed, 'brickToss.upSpeed', 0, 5000),
    gravity: num(brickRaw.gravity, 'brickToss.gravity', 0, 10000),
    release: num(brickRaw.release, 'brickToss.release', 0, 10),
    ttl: num(brickRaw.ttl, 'brickToss.ttl', 1 / simulationHz, 30),
    maxActivePerOwner: integer(brickRaw.maxActivePerOwner, 'brickToss.maxActivePerOwner', 1, 2),
  };
  const brickWindup = moves.animatorBrickPocket.cels.slice(0, moves.animatorBrickPocket.cels.findIndex(cel => cel.phase === 'active')).reduce((sum, cel) => sum + cel.duration, 0);
  if (Math.abs(brickWindup - brickToss.release) > 1e-9) return fail('brickToss.release');
  const cooldownRaw = object(v.cooldowns, ['shot', 'dogSummon', 'brickToss', 'starlight'], 'cooldowns');
  const cooldowns: CooldownTuning = {
    shot: num(cooldownRaw.shot, 'cooldowns.shot', 1 / simulationHz, 30),
    dogSummon: num(cooldownRaw.dogSummon, 'cooldowns.dogSummon', 1 / simulationHz, 30),
    brickToss: num(cooldownRaw.brickToss, 'cooldowns.brickToss', 1 / simulationHz, 30),
    starlight: num(cooldownRaw.starlight, 'cooldowns.starlight', 1 / simulationHz, 30),
  };
  // The story CPU's Warmup gun must actually open a larger window than Street (#712).
  const warmupShot = difficulties.warmup.shot;
  if (!warmupShot || warmupShot.recover <= cooldowns.shot) return fail('warmup.shot.recover');
  const dogRaw = object(v.dogSummon, ['turn', 'whistle', 'return', 'entry', 'runSpeed', 'reach', 'snap', 'hold', 'hitShare'], 'dogSummon');
  const dogSummon: DogSummonTuning = {
    turn: num(dogRaw.turn, 'dogSummon.turn', 1 / simulationHz, 2),
    whistle: num(dogRaw.whistle, 'dogSummon.whistle', 1 / simulationHz, 2),
    return: num(dogRaw.return, 'dogSummon.return', 0, 2),
    entry: num(dogRaw.entry, 'dogSummon.entry', 0, 1000),
    runSpeed: num(dogRaw.runSpeed, 'dogSummon.runSpeed', 1, 5000),
    reach: num(dogRaw.reach, 'dogSummon.reach', 1, 500),
    snap: num(dogRaw.snap, 'dogSummon.snap', 0, 2),
    hold: num(dogRaw.hold, 'dogSummon.hold', 0, 2),
    hitShare: num(dogRaw.hitShare, 'dogSummon.hitShare', 0, 1),
  };
  return { kind: COMBAT_DATA_KIND, version: COMBAT_DATA_VERSION, units: { time: 'seconds', distance: 'arena-pixels', velocity: 'arena-pixels/second' }, simulationHz, arena, fighters, round, getup, dash, commands, difficulties, geometry, umbrellaFlight, banditNineCan, projectile, cooldowns, shot, folder, brickToss, dogSummon, moves };
}

/**
 * Runtime scale calibration of the short released fighters (#1134, #1160) and
 * Angelika's segment proportion calibration (#1171): every approved drawing
 * is drawn around its registered floor anchor and its pose hurt tables, attack
 * hurt/hit zones, root advances and slide distances apply the same coordinate
 * map (uniform multiplier for Grandma and Bandit, horizontal scale plus
 * segment vertical curve for Angelika). Walk strides are calibrated in the
 * fighter declarations.
 */
function calibrateFighterData(data: CombatData): CombatData {
  const { geometry, moves } = data;
  const scalePoses = (value: Partial<Record<number, Box[]>>, scale: number): Partial<Record<number, Box[]>> =>
    Object.fromEntries(Object.entries(value).map(([pose, boxes]) => [pose, scaleBoxesBy(boxes!, scale)]));
  const scaleFrames = (frames: Box[][], scale: number): Box[][] => frames.map(boxes => scaleBoxesBy(boxes, scale));
  const scaleMoves = (ids: readonly Attack[], scale: number): void => {
    for (const id of ids) {
      const move = moves[id]!;
      const advance = move.advance;
      const slide = move.slide;
      const cels = move.cels.map(cel => ({ ...cel, hit: scaleBoxesBy(cel.hit, scale), hurt: scaleBoxesBy(cel.hurt, scale) }));
      if (id === 'grandmaLowRise') {
        // The scaled raised palm still spans down through the shared crouching
        // silhouette top (265 world px), so its active contact band reaches
        // below that top instead of passing over a ducking target.
        const crouchTop = Math.max(...geometry.crouching.map(box => box.top));
        for (const cel of cels) for (const box of cel.hit) box.bottom = Math.min(box.bottom, crouchTop - 5);
      }
      moves[id] = {
        ...move,
        cels,
        ...(advance ? { advance: advance.map(value => value * scale) } : {}),
        ...(slide ? { slide: { ...slide, distance: slide.distance * scale } } : {}),
      };
    }
  };

  const grandmaScale = GRANDMA_SCALE;
  geometry.grandma = scaleBoxesBy(geometry.grandma, grandmaScale);
  geometry.grandmaStates = scalePoses(geometry.grandmaStates, grandmaScale);
  geometry.grandmaWalk = scaleFrames(geometry.grandmaWalk, grandmaScale);
  geometry.grandmaNearPalm = scaleFrames(geometry.grandmaNearPalm, grandmaScale);
  geometry.grandmaFarPalm = scaleFrames(geometry.grandmaFarPalm, grandmaScale);
  geometry.grandmaDoublePalm = scaleFrames(geometry.grandmaDoublePalm, grandmaScale);
  geometry.grandmaScuff = scaleFrames(geometry.grandmaScuff, grandmaScale);
  geometry.grandmaBoot = scaleFrames(geometry.grandmaBoot, grandmaScale);
  geometry.grandmaLowPalm = scaleFrames(geometry.grandmaLowPalm, grandmaScale);
  geometry.grandmaLowNudge = scaleFrames(geometry.grandmaLowNudge, grandmaScale);
  geometry.grandmaLowRise = scaleFrames(geometry.grandmaLowRise, grandmaScale);
  geometry.grandmaTicket = scaleFrames(geometry.grandmaTicket, grandmaScale);
  geometry.grandmaQueue = scaleFrames(geometry.grandmaQueue, grandmaScale);
  geometry.grandmaLowSweep = scaleFrames(geometry.grandmaLowSweep, grandmaScale);
  geometry.grandmaUmbrellaPop = scaleFrames(geometry.grandmaUmbrellaPop, grandmaScale);
  geometry.grandmaUmbrellaPoke = scaleFrames(geometry.grandmaUmbrellaPoke, grandmaScale);
  geometry.grandmaUmbrellaBoomerang = scaleFrames(geometry.grandmaUmbrellaBoomerang, grandmaScale);
  geometry.grandmaUmbrellaFlight = scaleFrames(geometry.grandmaUmbrellaFlight, grandmaScale);
  geometry.grandmaStoolBackflip = scaleFrames(geometry.grandmaStoolBackflip, grandmaScale);
  geometry.grandmaLowTumble = scaleFrames(geometry.grandmaLowTumble, grandmaScale);
  geometry.grandmaTrolleyRide = scaleFrames(geometry.grandmaTrolleyRide, grandmaScale);
  geometry.grandmaTrolleyWrap = scaleFrames(geometry.grandmaTrolleyWrap, grandmaScale);
  scaleMoves(GRANDMA_ATTACK_IDS, grandmaScale);

  // Angelika (#1171): one horizontal multiplier and a segment-wise vertical map
  // around the same floor anchor; every hurt envelope and strike zone runs
  // through the exact coordinate map of the drawing it belongs to.
  const scaleAngelikaPoses = (value: Partial<Record<number, Box[]>>): Partial<Record<number, Box[]>> =>
    Object.fromEntries(Object.entries(value).map(([pose, boxes]) => [pose, scaleAngelikaBoxes(boxes!, angelikaGeometryFamily('angelikaStates', Number(pose)))]));
  const scaleAngelikaFrames = (frames: Box[][], family: 'stand' | 'crouch'): Box[][] =>
    frames.map(boxes => scaleAngelikaBoxes(boxes, family));
  geometry.angelika = scaleAngelikaBoxes(geometry.angelika, 'stand');
  geometry.angelikaStates = scaleAngelikaPoses(geometry.angelikaStates);
  geometry.angelikaWalk = scaleAngelikaFrames(geometry.angelikaWalk, 'stand');
  geometry.angelikaNearPalm = scaleAngelikaFrames(geometry.angelikaNearPalm, 'stand');
  geometry.angelikaFarBackhand = scaleAngelikaFrames(geometry.angelikaFarBackhand, 'stand');
  geometry.angelikaToeNudge = scaleAngelikaFrames(geometry.angelikaToeNudge, 'stand');
  geometry.angelikaCrouchShoo = scaleAngelikaFrames(geometry.angelikaCrouchShoo, 'crouch');
  geometry.angelikaShoulderBump = scaleAngelikaFrames(geometry.angelikaShoulderBump, 'stand');
  geometry.angelikaCrouchElbow = scaleAngelikaFrames(geometry.angelikaCrouchElbow, 'crouch');
  geometry.angelikaCrouchSlipNudge = scaleAngelikaFrames(geometry.angelikaCrouchSlipNudge, 'crouch');
  geometry.angelikaRehearsalKick = scaleAngelikaFrames(geometry.angelikaRehearsalKick, 'stand');
  geometry.angelikaCrouchSweep = scaleAngelikaFrames(geometry.angelikaCrouchSweep, 'crouch');
  geometry.angelikaHotSet = scaleAngelikaFrames(geometry.angelikaHotSet, 'stand');
  geometry.angelikaBackToMark = scaleAngelikaFrames(geometry.angelikaBackToMark, 'stand');
  geometry.angelikaStartAgain = scaleAngelikaFrames(geometry.angelikaStartAgain, 'stand');
  geometry.angelikaStarlight = scaleAngelikaFrames(geometry.angelikaStarlight, 'stand');
  geometry.angelikaOverheadCrack = scaleAngelikaFrames(geometry.angelikaOverheadCrack, 'stand');
  geometry.angelikaLashBackhand = scaleAngelikaFrames(geometry.angelikaLashBackhand, 'stand');
  geometry.angelikaLastDance = scaleAngelikaFrames(geometry.angelikaLastDance, 'stand');
  for (const id of ANGELIKA_ATTACK_IDS) {
    const move = moves[id]!, family = angelikaMoveFamily(id);
    const cels = move.cels.map(cel => ({ ...cel, hit: scaleAngelikaBoxes(cel.hit, family), hurt: scaleAngelikaBoxes(cel.hurt, family) }));
    const advance = move.advance;
    moves[id] = { ...move, cels, ...(advance ? { advance: advance.map(value => value * ANGELIKA_X_SCALE) } : {}) };
  }

  const banditScale = BANDIT_SCALE;
  geometry.bandit = scaleBoxesBy(geometry.bandit, banditScale);
  geometry.banditStates = scalePoses(geometry.banditStates, banditScale);
  geometry.banditWalk = scaleFrames(geometry.banditWalk, banditScale);
  geometry.banditNearStraight = scaleFrames(geometry.banditNearStraight, banditScale);
  geometry.banditFarStraight = scaleFrames(geometry.banditFarStraight, banditScale);
  geometry.banditHeavyDrop = scaleFrames(geometry.banditHeavyDrop, banditScale);
  geometry.banditShoeNudge = scaleFrames(geometry.banditShoeNudge, banditScale);
  geometry.banditShoePress = scaleFrames(geometry.banditShoePress, banditScale);
  geometry.banditLowStraight = scaleFrames(geometry.banditLowStraight, banditScale);
  geometry.banditLowRising = scaleFrames(geometry.banditLowRising, banditScale);
  geometry.banditLowShoe = scaleFrames(geometry.banditLowShoe, banditScale);
  geometry.banditLowSweep = scaleFrames(geometry.banditLowSweep, banditScale);
  geometry.banditBellyShove = scaleFrames(geometry.banditBellyShove, banditScale);
  geometry.banditHeadlong = scaleFrames(geometry.banditHeadlong, banditScale);
  geometry.banditGroundWave = scaleFrames(geometry.banditGroundWave, banditScale);
  geometry.banditSkyBelly = scaleFrames(geometry.banditSkyBelly, banditScale);
  geometry.banditTumble = scaleFrames(geometry.banditTumble, banditScale);
  geometry.banditFloorTile = scaleFrames(geometry.banditFloorTile, banditScale);
  geometry.banditSideThrow = scaleFrames(geometry.banditSideThrow, banditScale);
  geometry.banditNineCan = scaleFrames(geometry.banditNineCan, banditScale);
  geometry.banditNineCanLeft = scaleFrames(geometry.banditNineCanLeft, banditScale);
  scaleMoves(BANDIT_ATTACK_IDS, banditScale);
  return data;
}

export const combatData: DeepReadonly<CombatData> = freeze(calibrateFighterData(validateCombatData(source)));
