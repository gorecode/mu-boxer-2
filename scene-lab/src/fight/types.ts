import type { CommandState } from './commands.ts';
import type { Difficulty } from './difficulty.ts';
import type { DirtFlickIntent, DirtFlickMemory } from './dirt-flick-policy.ts';
import type { HitMemoryRecord, PreparedDefense } from './hit-memory.ts';
import type { Attack, Move } from './moves.ts';
import type { SequenceState } from './sequence.ts';
export type Outcome = 'win' | 'loss' | 'draw';
export type Phase = 'menu' | 'countdown' | 'fighting' | 'ending' | 'paused' | Outcome;
export interface Ending { result: Outcome; reason: 'ko' | 'time'; stage: 'fall' | 'ko' | 'fade'; elapsed: number }
export type PressButton = 'light' | 'heavy' | 'leadKick' | 'rearKick';
/** One player place in a round; a seat owns a controller, not a character. */
export type Seat = 'p1' | 'p2';
/**
 * Which drawn fighter's moves, poses and catalog parameters a seat runs. The id
 * is the stable key of the descriptor registry (`fight/fighters.ts`); the three
 * shipped fighters register there, and validated test descriptors may register
 * any other id in their own registry. Unknown ids are named registry errors,
 * never silent fallbacks.
 */
export type CharacterId = string;
/** Who drives a seat this round; the pair is fixed when the round is created. */
export type ControllerKind = 'human' | 'ai';
export interface MatchConfig {
  p1: CharacterId; p2: CharacterId;
  controllers: { p1: ControllerKind; p2: ControllerKind };
}
/**
 * Command, series, combo and getup runtime of one seat. The p1 runtime stays in the
 * legacy top-level fields of `Fight`; the p2 runtime mirrors them in `Fight.p2`.
 * `seatRuntime()` from `state.ts` is the single accessor: core code never picks fields by seat by hand.
 */
export interface SeatRuntime {
  commands: CommandState; comboQueue: Attack[]; series: Attack[];
  lightHand: 'jab' | 'cross'; heavyHand: 'left' | 'right'; held: Input;
  buffered: { kind: Attack | 'jump' | 'dodge'; remaining: number } | null;
  linkDelay: number; combo: number; comboTime: number; comboDamage: number; comboActive: boolean;
  hits: number; blocked: number; getup: Getup;
  /** One live side-change dash request of this step (#441); it never survives into the next sample. */
  dashRequested: boolean;
  /** One live dog-call request of this step (#569); it never survives into the next sample. */
  dogRequested: boolean;
  /**
   * Defender-side budget of this seat's current uninterrupted forced-reaction
   * sequence (#818): the accepted control-denying contacts, their airborne
   * portion and the protected hand-back after a terminal knockdown. Separate
   * from `combo`, `comboActive` and the HUD.
   */
  sequence: SequenceState;
}
export interface DirectionFrame { left: boolean; right: boolean; down: boolean; up: boolean; block: boolean }
/**
 * Ordered device input since the previous model step. Presses resolve through one command path.
 * The optional diagnostic `trace` id links a press to its latency episode; the model never reads it
 * for behavior, it only echoes consumed traces back through the session's input trace report.
 * The optional `context` of a press or attack is the chord a deferred touch tap captured at its
 * pointerdown (#471): that one strike resolves against it while the command history stays out —
 * a replayed saved frame is not a direction change, so it never counts a second edge (#477).
 */
export type InputEvent =
  | { type: 'directions'; frame: DirectionFrame }
  | { type: 'press'; button: PressButton; trace?: number; context?: DirectionFrame }
  | { type: 'attack'; kind: Attack; trace?: number; context?: DirectionFrame };
export interface Input { left: boolean; right: boolean; down: boolean; block: boolean; jump: boolean; light: boolean; heavy: boolean; up?: boolean; dodge?: boolean; long?: boolean; overhand?: boolean; backfist?: boolean; ram?: boolean; counter?: boolean; leadKick?: boolean; rearKick?: boolean; doublePiston?: boolean; heelSlide?: boolean; crouchKick?: boolean; crouchSweep?: boolean; lowHigh?: boolean; thrust?: boolean; spin?: boolean; dirtFlick?: boolean; shot?: boolean; shotDown?: boolean; dog?: boolean; events?: InputEvent[]; attackPresses?: ('light' | NonNullable<Input['attackPressed']>)[]; attackPressed?: 'cross' | 'jab' | 'heavy' | 'low' | 'upper' | 'long' | 'overhand' | 'backfist' | 'ram' | 'counter' | 'rising' | 'leadKick' | 'rearKick' | 'doublePiston' | 'heelSlide' | 'crouchKick' | 'crouchSweep' }
export interface Fighter {
  x: number; y: number; vy: number; velocity: number; facing: 1 | -1;
  hp: number; maxHp: number; guard: number; crouch: boolean; blocking: boolean;
  // `exec` identifies one started move execution (#446): the id is issued when the action begins,
  // so an execution that never makes contact is one identifiable execution too; the hit history groups by it (#410).
  guardDelay: number; dodge: number; dodgeCooldown: number; dodgeDirection: number; stun: number; invulnerable: number; action: { kind: Attack; time: number; connected: boolean; contacts?: number[]; result?: 'hit' | 'block'; opening?: 'hit' | 'block'; chain?: number; lunge?: number; hand?: 'left' | 'right'; slide?: number; exec?: number; launched?: boolean; aimHold?: number; edge?: { d: 1 | -1; x0: number; landing: number }; sky?: SkyBellyPlan } | null;
  /**
   * The side-change dash in flight (#441): elapsed time, the committed travel window and the
   * direction it moves in. `null` outside the dash; a taken hit, a guard break and the round end clear it.
   */
  dash: { time: number; travel: number; direction: 1 | -1 } | null;
  /** Seconds before this fighter may start another dash; it counts from the start of the last one. */
  dashCooldown: number;
  travel: number; walk: number | null; hurt: number; stop: number; knockback: number; reaction: Move['reaction'] | 'guard' | 'getup' | null;
  /**
   * Pose-selection context of the live hurt reaction (#833): the reaction began
   * against a grounded crouched defender, so a dedicated low hurt drawing may
   * resolve instead of the shared fallback. It changes no gameplay outcome — the
   * established crouch reset, stun, push and recovery all keep running — and
   * every recovery, reset and replacement reaction clears it.
   */
  lowHurt: boolean;
  /**
   * Pose-selection context of a confirmed Slider jab (#948): the Boxer shows
   * the pinned comic recoil drawing for that light reaction. It changes no
   * gameplay outcome and clears with every recovery, reset and replacement.
   */
  sliderJabReact: boolean;
  /** Presentation only. The interrupted kick drawing survives the defender's hitstop. */
  interruptedKickPose?: number;
  /**
   * Remaining seconds of the Hair Whirl defender spin (#975). Zero outside the
   * finite no-control window. Presentation reads it; the fight model owns the clock.
   */
  hairWhirlSpin: number;
  /**
   * Remaining seconds of Starlight Entrance blindness (#1184). Zero while sighted.
   * The blinded fighter loses automatic opponent tracking, a CPU seat starts no new
   * opponent-reactive decision, and manual movement, attack and guard stay. The
   * status rides the unfrozen simulation clock and clears at a round transition.
   */
  blind: number;
}
export type FightSignal = 'hit' | 'block' | 'break' | 'miss' | 'jump' | 'land' | 'start' | 'finish' | 'shot' | 'dog' | 'folder' | 'brick' | 'scream';

interface FightEventData {
  target: 'player' | 'worker'; x: number; y: number; power: number; attack?: Attack; direction?: number; strike?: number;
  /** Present only on the second confirmed hit of a completed Slider jab pair (#948). */
  coda?: boolean;
  timing?: 'counter' | 'punish';
  guardRestored?: number;
  /** Present only on `shot` events: the one release of a seat's magazine (#520). */
  shot?: ShotEvent;
  /** Present only on `dog` events: one step of a seat's shepherd summon (#568). */
  dog?: DogEvent;
  /** Present only on `folder` events: the release, contact, expiry or interruption of one folder pass (#733). */
  folder?: FolderEvent;
  /** Present only on `brick` events: the release, contact or expiry of one brick toss (#891). */
  brick?: BrickEvent;
}
export type FightEvent = FightEventData & (
  | { type: FightSignal; projectile?: never }
  | { type: 'projectile'; projectile: ProjectileEvent }
);

export type DirtFlickOutcome = 'face' | 'body' | 'blocked' | 'suppressed';
/** Readonly event payload of one projectile; `target` is the owner on spawn/expire and the struck fighter on contact. */
export type ProjectileEvent = { id: number; owner: 'player' | 'worker'; trackId?: string } & (
  | { phase: 'spawn'; outcome?: never; reason?: never; stunRemaining?: never }
  | { phase: 'contact'; outcome: DirtFlickOutcome; reason?: never; stunRemaining?: number }
  | { phase: 'expire'; reason: 'ground' | 'arena' | 'ttl'; outcome?: never; stunRemaining?: never }
);
/** One flying dirt clod: a stable per-session id, the launch-time facing and the ballistic state. */
export interface DirtFlick { id: number; owner: 'player' | 'worker'; facing: 1 | -1; x: number; y: number; vx: number; vy: number; age: number }
/** One flying Ticket No. 111 (#1036): a straight, gravity-free flight fixed at the release. */
export interface TicketFlight { id: number; owner: 'player' | 'worker'; facing: 1 | -1; x: number; y: number; vx: number; age: number }
/** One startup window per owner before the release; an interrupted owner spawns nothing, the other owner is untouched. */
export interface TicketPending { owner: 'player' | 'worker'; remaining: number }
/** Session-owned ticket state: one startup window and at most one flying ticket per owner (#1036). */
export interface TicketState {
  pending: { player: TicketPending | null; worker: TicketPending | null };
  active: TicketFlight[];
}

export type HotSetVariant = 'short' | 'silver' | 'warm';
/** One released spike of Angelika's Hot Set fan: independent projectile with fixed heading, size and lifetime. */
export interface HotSetSpike {
  /** Unique per-session projectile id, never reused across volleys. */
  id: number;
  /** Registered handoff track identity (`a1`..`c4`) owning this trajectory and silhouette. */
  trackId: string;
  variant: HotSetVariant;
  /** Spike center in world pixels and center height above the floor. */
  x: number; y: number;
  /** Fixed world velocity in pixels per second (positive y rises). */
  vx: number; vy: number;
  /** Visual tilt in degrees above the facing line. */
  angle: number;
  /** Registered world length; never rescaled in flight. */
  length: number;
  /** Spike's own lifetime clock, advanced on the unfrozen fight clock. */
  age: number;
}
/** One owner's live Hot Set volley (#1180): twelve independent spikes behind one shared recast gate. */
export interface HotSetGroup {
  id: number; owner: 'player' | 'worker'; exec: number; facing: 1 | -1;
  age: number;
  /** Contacts resolved by this volley so far; every spike resolves at most once. */
  hits: number; blocks: number; suppressed: number;
  spikes: HotSetSpike[];
}
/** Final learned result of one completed volley, retained after its last spike leaves. */
export interface HotSetVolleyResult {
  exec: number;
  result: 'hit' | 'block' | 'whiff';
  hits: number; blocks: number; suppressed: number;
}
/** Session-owned Hot Set volleys (#1180): at most one live group per owner. */
export interface HotSetState {
  groups: { player: HotSetGroup | null; worker: HotSetGroup | null };
  seq: number;
  lastExec: { player: number; worker: number };
  lastResult: { player: HotSetVolleyResult | null; worker: HotSetVolleyResult | null };
}
/** One live queue barrier (#1037): a stationary zone effect at a fixed world point. */
export interface QueueBarrier { id: number; owner: 'player' | 'worker'; facing: 1 | -1; x: number; age: number;
  /** The resolved contact; null until the barrier's repulsion resolves. */
  resolved: boolean;
  /** The age at which the contact resolved; the barrier keeps drawing its fade for a short visible tail (#1080). */
  resolvedAt: number | null;
}
/** One startup window per owner before the barrier materializes. */
export interface QueuePending { owner: 'player' | 'worker'; remaining: number }
/** Session-owned queue barrier state: one startup window and at most one barrier per owner (#1037). */
export interface QueueState {
  pending: { player: QueuePending | null; worker: QueuePending | null };
  active: QueueBarrier[];
}
/** One placed stool standing on the floor before separation, anchored by its registered center socket (`y` height above ground). */
export interface StoolGround { id: number; owner: 'player' | 'worker'; exec: number; facing: 1 | -1; x: number; y: number }
/** One kicked stool tumbling forward on its short low arc: `y` height above ground, `angle` forward clockwise tumble in radians. */
export interface StoolFlight { id: number; owner: 'player' | 'worker'; facing: 1 | -1; x: number; y: number; vx: number; vy: number; angle: number; spin: number; age: number }
/** Session-owned stool state (#1142): at most one placed pre-launch stool and at most one live flying stool per owner. */
export interface StoolState {
  ground: { player: StoolGround | null; worker: StoolGround | null };
  active: StoolFlight[];
}
/** One released forward-travelling floor shockwave of Bandit's Ground Wave (#1126): independent of Bandit's later state once emitted. */
export interface BanditWaveFlight {
  id: number; owner: 'player' | 'worker'; exec: number; facing: 1 | -1;
  /** Wave center x at emission (committed origin on the committed heading); never re-aimed. */
  originX: number;
  /** Current wave center x in world pixels along the committed heading. */
  x: number;
  age: number;
  /** Set once on the single contact (hit or low block); contact eligibility ends immediately. */
  resolved: boolean;
  resolvedAt: number | null;
  outcome: 'hit' | 'block' | null;
}
/** Session-owned floor shockwave hazards (#1126); empty until a Ground Wave cast releases one. */
export interface BanditWaveState {
  active: BanditWaveFlight[];
  seq: number;
  /** Last execution id of each owner that already emitted a wave; never re-emits for one execution. */
  lastExec: { player: number; worker: number };
}
/** One released Bandit Floor slab («Кусок пола», #1129): independent low-arc mid projectile once hand-open release commits. */
export interface BanditTileFlight {
  id: number; owner: 'player' | 'worker'; exec: number; facing: 1 | -1;
  /** Slab center x at hand-open release on the committed heading; never re-aimed. */
  originX: number;
  /** Slab center x and center height above ground in world pixels. */
  x: number; y: number;
  vx: number; vy: number; age: number;
  /** Set once on the shattering contact or floor/wall/TTL end; flight eligibility ends immediately. */
  resolved: boolean;
  resolvedAt: number | null;
  outcome: 'hit' | 'block' | null;
}
/** Session-owned Floor slab projectiles (#1129): at most one live slab per owner plus release-keyed reuse deadlines. */
export interface BanditTileState {
  active: BanditTileFlight[];
  seq: number;
  lastExec: { player: number; worker: number };
  /** Unfrozen fight-clock (`s.time`) deadline until which a seat may not start another Floor slab. */
  cooldownUntil: { player: number; worker: number };
}
/** One live Close grab and side throw (#1124): attacker, held victim and the landing plan committed at catch. */
export interface BanditThrowLive {
  owner: 'player' | 'worker';
  target: 'player' | 'worker';
  /** Execution id of the owning `banditSideThrow` action. */
  exec: number;
  /** Whether the release boundary has applied damage and started the throw arc. */
  released: boolean;
  /** Attacker facing at the catch; facing resolves after release. */
  facing: 1 | -1;
  /** Whether a fair opposite-side landing slot fit at catch; false is the bounded same-side knockdown. */
  swap: boolean;
  /** Committed victim landing X chosen when the catch commits. */
  landingX: number;
}
/** Session-owned Close grab and side throw state (#1124). */
export interface SideThrowState {
  live: BanditThrowLive | null;
}
/** One live Back to Your Mark catch (#1178): attacker, linked rival and the release slot committed at catch. */
export interface AngelikaMarkLive {
  owner: 'player' | 'worker';
  target: 'player' | 'worker';
  /** Execution id of the owning `angelikaBackToMark` action. */
  exec: number;
  /** Whether the release boundary has applied damage and handed control back. */
  released: boolean;
  /** Attacker facing at the catch. */
  facing: 1 | -1;
  /** Whether a legal opposite-side release slot fit at catch; false is the short same-side release. */
  swap: boolean;
  /** Rival root at the catch; the pivot path starts here. */
  catchX: number;
  /** Committed rival release X chosen when the catch commits. */
  releaseX: number;
}
/** Session-owned Back to Your Mark state (#1178). */
export interface BackToMarkState {
  live: AngelikaMarkLive | null;
}
/** One live Last Dance latch (#1188): caster, caught rival and its ankle socket. */
export interface LastDanceLive {
  owner: 'player' | 'worker';
  target: 'player' | 'worker';
  /** Execution id of the owning `angelikaLastDance` action. */
  exec: number;
  /** `latched` before the committed tug, `tugging` after it, `released` once damage and fall resolved. */
  stage: 'latched' | 'tugging' | 'released';
  /** Caster facing at the catch. */
  facing: 1 | -1;
  /** Rival root at the catch; the bounded pull is measured from here. */
  catchX: number;
  /** Distance from the rival root to its posed leading ankle socket on the live drawing, toward the caster. */
  ankleDx: number;
  /** Height of that posed leading ankle socket above the ground. */
  ankleHeight: number;
}
/** Session-owned Last Dance state (#1188). */
export interface LastDanceState {
  live: LastDanceLive | null;
}
/** Per-seat can charge and pending-heal ledger of Bandit's Red '9' can («Красная девятка», #1130). */
export interface BanditNineCanSeatState {
  /** Remaining round charges (1 at a fresh round, 0 once the can is revealed). */
  charge: number;
  /** Live execution id that revealed a can and still owes its completion heal; 0 when none pending. */
  pendingExec: number;
  /** Execution id that already paid its completion heal; 0 before the first heal. */
  healedExec: number;
  /** HP actually restored by the last completed can (0 when none yet). */
  lastHeal: number;
  /** Unfrozen fight-clock (`s.time`) of that completed heal, or -1 before the first heal. */
  lastHealAt: number;
}
/** Session-owned Red '9' can state (#1130): serialized with moments and restored through the codec. */
export interface BanditNineCanState {
  seats: { player: BanditNineCanSeatState; worker: BanditNineCanSeatState };
}

/** One startup window per owner before the release; an interrupted owner spawns nothing, the other owner is untouched. */
export interface DirtFlickPending { owner: 'player' | 'worker'; remaining: number }
/** Confirmed face-stun source, readable by AI after the ephemeral events are cleared. */
export interface DirtFlickStun { owner: 'player' | 'worker'; projectileId: number; remaining: number }
/** Session-owned dirt clod state: one startup window and at most one flying clod per owner. */
export interface DirtFlickState {
  /** Independent release windows keyed by owner; both fighters may charge at once (#284). */
  pending: { player: DirtFlickPending | null; worker: DirtFlickPending | null };
  active: DirtFlick[];
  faceStun: { player: DirtFlickStun | null; worker: DirtFlickStun | null };
}
/** One seat's shared umbrella slot: held in hand or away (e.g. in flight) for every umbrella action (#1139). */
export type UmbrellaAvailability = 'held' | 'away';
export interface UmbrellaSlot { availability: UmbrellaAvailability }
/** Per-seat owned umbrella slots shared by Grandma's umbrella actions (#1139). */
export interface UmbrellaState { slots: { player: UmbrellaSlot; worker: UmbrellaSlot } }
/** One seat's live Umbrella Flight control record (#1143): release arming and the descent start height. */
export interface UmbrellaFlightLive {
  owner: 'player' | 'worker';
  /** The Rear Kick command was held at the lift-off boundary, so releasing it begins the descent early. */
  holdArmed: boolean;
  /** The lift-off boundary was observed and the command hold sampled. */
  latched: boolean;
  /** The bounded steering window ended and the descent owns the altitude. */
  descending: boolean;
  /** Altitude at the descent boundary, interpolated to the floor over the descent cel. */
  descendFrom: number;
  /** Committed horizontal destination of the named CPU policy, or null for human steering. */
  targetX: number | null;
}
/** Per-seat live Umbrella Flight records (#1143); cleared with the action. */
export interface UmbrellaFlightState { slots: { player: UmbrellaFlightLive | null; worker: UmbrellaFlightLive | null } }
/** One seat's shared trolley slot: ready or busy while a trolley route owns the cart (#1137). */
export type TrolleyAvailability = 'ready' | 'busy';
export interface TrolleySlot { availability: TrolleyAvailability }
/** One seat's independent Trolley Wrap route (#1138): outbound, off-screen transit, return and catch. */
export interface TrolleyWrapRoute {
  id: number; owner: 'player' | 'worker';
  /** Committed launch bearing; the cart keeps it through outbound, transit and return. */
  facing: 1 | -1;
  phase: 'outbound' | 'transit' | 'return' | 'catch';
  /** Grounded prop floor socket in world pixels. */
  x: number;
  /** Seconds elapsed in the current phase. */
  time: number;
  /** Seconds elapsed since release, bounded by the tuning TTL. */
  age: number;
  /** Outbound contact resolved once (clean hit or block); return is always harmless. */
  contacted: boolean;
}
/** One seat's independent Umbrella Boomerang route (#1141): outbound arc, higher return lane and catch. */
export interface UmbrellaBoomerangRoute {
  id: number; owner: 'player' | 'worker';
  /** Committed launch bearing; the outbound arc and return direction derive from it. */
  facing: 1 | -1;
  phase: 'outbound' | 'inbound' | 'catch';
  /** Prop center socket in world pixels. */
  x: number;
  /** Prop center height above the floor in world pixels. */
  y: number;
  /** Handoff prop rotation in degrees; spins continuously while flying. */
  angle: number;
  /** Seconds elapsed in the current phase. */
  time: number;
  /** Seconds elapsed since release, bounded by the tuning TTL. */
  age: number;
  /** Root X and turn point captured at release; the route never re-aims outbound. */
  launchX: number; turnX: number;
  /** Each leg offers at most one blockable contact. */
  outboundContacted: boolean; inboundContacted: boolean;
}
/** Per-seat independent Umbrella Boomerang routes (#1141). */
export interface UmbrellaBoomerangState { routes: { player: UmbrellaBoomerangRoute | null; worker: UmbrellaBoomerangRoute | null } }
/** Per-seat owned trolley slots and independent wrap routes shared by Grandma's trolley actions (#1137, #1138). */
export interface TrolleyState {
  slots: { player: TrolleySlot; worker: TrolleySlot };
  wraps: { player: TrolleyWrapRoute | null; worker: TrolleyWrapRoute | null };
}
/** Readonly outcome of one brick contact; the resolved guard or the clean hit. */
export type BrickOutcome = 'hit' | 'blocked';
/** Readonly event payload of the brick toss; `target` is the owner on release/expire and the struck fighter on contact. */
export interface BrickEvent {
  phase: 'release' | 'contact' | 'expire'; owner: 'player' | 'worker';
  outcome?: BrickOutcome; reason?: 'ground' | 'arena' | 'ttl'; interrupted?: 'interrupted' | 'replaced';
}
/**
 * One flying brick (#891): a stable per-session id, the launching execution, the
 * committed launch facing and the ballistic state. It never re-aims after release.
 */
export interface Brick { id: number; owner: 'player' | 'worker'; exec: number; facing: 1 | -1; x: number; y: number; vx: number; vy: number; age: number }
/** One armed release window per owner, keyed by the execution that opened it; an interrupted owner spawns nothing. */
export interface BrickPending { owner: 'player' | 'worker'; exec: number; remaining: number }
/** Session-owned brick state (#891): one armed window and at most one flying brick per owner. */
export interface BrickState {
  pending: { player: BrickPending | null; worker: BrickPending | null };
  active: Brick[];
}
/**
 * Session-owned dog summon (#568): the live summon of each seat. A call is a
 * timed Officer sequence, then the dog runs in from beyond the screen edge behind
 * its caller toward the opposing seat and resolves one of three outcomes. At most
 * one dog per seat is live; the seat's own cooldown (#641) is the one limiter of
 * how often the call may start (#644), and the whistle commits the spend of its
 * wait.
 */
export type DogOutcome = 'guard' | 'bite' | 'cleared';
/** `call` is the officer's turn/whistle/return; `run` the approach; `snap`, `hold` and `leave` the resolved outcome. */
export type DogPhase = 'call' | 'run' | 'snap' | 'hold' | 'leave';
/** Readonly lifecycle payload; `owner` is the calling slot. */
export interface DogEvent {
  phase: 'call' | 'whistle' | 'enter' | 'contact' | 'release' | 'leave' | 'cancel';
  owner: 'player' | 'worker';
  outcome?: DogOutcome;
}
/** One live summon: the caller, the opposing slot it runs at, the phase clock and the dog's world position. */
export interface DogSummon {
  owner: 'player' | 'worker';
  target: 'player' | 'worker';
  phase: DogPhase;
  /** Seconds in the current phase, on the frozen fight clock. */
  time: number;
  /** Seconds of the officer's call sequence; it keeps advancing through the return until the call ends. */
  callTime: number;
  /** World x of the dog; off-screen at its entry until the whistle releases it. */
  x: number;
  facing: 1 | -1;
  /** The whistle has begun: the call is spent and the dog comes even if the caller is hit. */
  committed: boolean;
  /** The resolved contact; null until the dog reaches the target. */
  outcome: DogOutcome | null;
}
export interface DogSummonState {
  /** The live summon of each seat; a seat owns at most one. */
  active: { player: DogSummon | null; worker: DogSummon | null };
}
/** One live Hair Whirl capture (#975): the pull toward the attacker, then the defender spin. */
export interface HairWhirlLive {
  owner: 'player' | 'worker';
  target: 'player' | 'worker';
  phase: 'pull' | 'spin';
  time: number;
  pullFrom: number;
  pullTo: number;
  facing: 1 | -1;
}
/** Session-owned Hair Whirl state (#975): at most one live grab, and a re-grab lock until the defender's next free turn. */
export interface HairWhirlState {
  live: HairWhirlLive | null;
  locked: { player: boolean; worker: boolean };
}
/** Outcome of one shot flight, resolved against the target's pose and guard where it arrived (#520, #732). */
export type ShotOutcome = 'hit' | 'blocked' | 'miss';
/**
 * Readonly lifecycle payload of a shot (#520, #732): `release` at the armed muzzle
 * boundary, `contact` with the resolved outcome where the projectile met the target,
 * and `expire` of a flight that ended unhit at its range, the floor or the arena edge.
 * `target` is the shooting seat's slot on release/expire and the struck fighter on
 * contact; `ammo` is the shared magazine after the spend; `kind` names the aim.
 * `facing` is the shooter's facing at the release, so a later turn cannot move the
 * muzzle flash (#727).
 */
export interface ShotEvent {
  phase: 'release' | 'contact' | 'expire';
  owner: 'player' | 'worker';
  ammo: number;
  kind: 'shot' | 'shotDown';
  /** Stable per-session id of the released flight. */
  id: number;
  /** Launch-time facing of the flight. */
  facing: 1 | -1;
  /** Present on `contact` and on an unhit `expire` (a miss); never known at release. */
  outcome?: ShotOutcome;
  /** Why an unhit flight ended. */
  reason?: 'range' | 'floor' | 'arena';
}
/**
 * One armed release window: the boundary waits on the unfrozen fight clock, frozen by pause and hitstop.
 * `exec` names the shot execution that armed it; clearing or replacing that action before the boundary
 * disarms the window without spending a cartridge (#575).
 */
export interface ShotPending { owner: 'player' | 'worker'; exec: number; remaining: number }
/**
 * One flying shot: a stable per-session id, the launch-time facing and aim, the
 * originating execution and the world position with the forward distance it has
 * travelled. The motion is fixed at the release and never follows the shooter (#732).
 */
export interface ShotFlight {
  id: number; owner: 'player' | 'worker'; exec: number; kind: 'shot' | 'shotDown'; facing: 1 | -1;
  x: number; y: number;
  /** Forward world pixels travelled since the registered muzzle. */
  distance: number;
}
/**
 * Session-owned shot state (#520): a per-seat magazine, at most one armed release
 * window per seat and the flights of released shots. The shared readiness between
 * releases (#641) lives in `Fight.cooldowns`, not here.
 */
export interface ShotState {
  /** Remaining shots of each seat; refilled by a new round and the explicit practice reset. */
  ammo: { player: number; worker: number };
  pending: { player: ShotPending | null; worker: ShotPending | null };
  /** Released shots in flight, in release order; independent of the shooter once launched (#732). */
  active: ShotFlight[];
}
/** Outcome of one folder pass (#733): a clean hit or a facing standing guard meeting the papers. */
export type FolderOutcome = 'hit' | 'blocked';
/**
 * Readonly lifecycle payload of the spinning folder (#733): `release` at the armed
 * boundary, `contact` with the resolved outcome, `expire` of an unhit pass at the
 * authored range or the arena edge, and `cancel` of a window an interruption or a
 * replaced execution disarmed before the throw.
 */
export interface FolderEvent {
  phase: 'release' | 'contact' | 'expire' | 'cancel';
  owner: 'player' | 'worker';
  outcome?: FolderOutcome;
  reason?: 'range' | 'arena' | 'interrupted' | 'replaced';
}
/**
 * One armed folder-release window: the boundary waits on the unfrozen fight clock,
 * frozen by pause and hitstop. `exec` names the folder execution that armed it; a
 * cleared or replaced execution disarms the window without spawning a folder.
 */
export interface FolderPending { owner: 'player' | 'worker'; exec: number; remaining: number }
/** One flying folder: a stable per-session id, the launch-time facing and its world position and age. */
export interface FolderFlight { id: number; owner: 'player' | 'worker'; exec: number; facing: 1 | -1; x: number; y: number; age: number }
/**
 * Session-owned Case Closed state (#733): one armed release window per seat and at
 * most one live folder per seat. A folder is independent of its thrower after the
 * release and is consumed by its single contact, the authored range or the arena edge.
 */
export interface FolderState {
  pending: { player: FolderPending | null; worker: FolderPending | null };
  active: FolderFlight[];
}
/**
 * Session-owned readiness of the opt-in special cooldowns (#641): the fight-clock second
 * when each seat may ask for the special again, disarmed at 0. Both shot aims share the
 * `shot` timer and start it at a confirmed release; the dog call starts its own timer at
 * the whistle; the brick toss starts its own timer at the brick's release (#891). The
 * gate reads the same deadlines for the human and the CPU, and a saved or restored
 * moment keeps the same remaining wait the uninterrupted session had.
 */
export interface CooldownState {
  shot: { player: number; worker: number };
  dogSummon: { player: number; worker: number };
  brickToss: { player: number; worker: number };
  /** Starlight Entrance's own per-seat timer (#1184); it starts at the released flash. */
  starlight: { player: number; worker: number };
}
/**
 * One released scream wave (#970): a stable per-session id, the owning seat, the
 * execution that released it, the committed release facing and the world root
 * position the three crescents expand from. The wave is the release's visual
 * record only — the attack itself resolves through the release cel's strike
 * zone — and it never re-aims or follows its screamer.
 */
export interface ScreamWave { id: number; owner: 'player' | 'worker'; exec: number; facing: 1 | -1; x: number; age: number }
/**
 * Session-owned scream state (#970): the released waves still expanding and
 * fading, oldest first. The wave lives on the unfrozen fight clock, so pause
 * and hitstop hold it; a round restart clears it.
 */
export interface ScreamState {
  /** Released waves in release order; the list is bounded and ages out. */
  waves: ScreamWave[];
  /** Last issued wave id of this session; derived from the restored state so ids never repeat. */
  seq: number;
}
/**
 * Dirt-flick policy state of the Worker brain (#260): the decision memory rides in the DTO
 * (snapshot and replay), while `intent`/`approachSpeed`/`pendingAction` only carry the current
 * decision interval over to the acting part of the same step.
 */
export interface BrainDirt {
  memory: DirtFlickMemory;
  intent: DirtFlickIntent;
  approachSpeed: number;
  pendingAction: 'dirtFlick' | 'strike' | null;
}
/**
 * The live committed tactical decision of the weighted offensive selector
 * (#931): the drawn attack kind or the walk-in approach, the route role it was
 * drawn from and the fight-clock deadline of its bounded timeout. The decision
 * is drawn once and executed on the following steps; the record rides the DTO,
 * so a copy, a saved moment or a replay continues the same committed approach
 * instead of redrawing.
 */
export interface AnimatorApproach {
  /** The attack kind, or `walk` for the committed walk-in approach. */
  id: string;
  /** The route role the decision was drawn from, or `walk` for the walk-in. */
  role: 'ranged-setup' | 'opening' | 'close' | 'stance-answer' | 'walk';
  /** Fight-clock deadline of the bounded approach timeout. */
  until: number;
  /**
   * Whether this walk-in closes on foot under the adaptive outcome feedback
   * (#932): it stands while its own crouch premise holds instead of the
   * standing walk-in's. Absent means the neutral walk-in.
   */
  adaptive?: boolean;
}
/**
 * Repeat-guard memory of the named Animator CPU policy (#906): the pounce does not
 * immediately restart itself while the player setup is unchanged. The flag rides in the
 * DTO, so a saved or restored training moment keeps the guard the uninterrupted session
 * had and a fresh round always starts without one. The Light bites keep the same kind
 * of guard (#908): the kind of the last started bite and the setup it started under.
 * The bounded specials keep their pacing in the same memory (#923): the Air Wheel and
 * the off-screen edge return never start consecutively and respect their reuse
 * intervals, and the Air Wheel leaves two free-control steps first, so a restored
 * moment paces every special exactly like the uninterrupted session. The two
 * crouch-jump hop bites (#917) keep the same kind of bounded reuse in the same
 * memory: neither starts consecutively and both share one reuse interval.
 * The weighted offensive decision keeps its state here too (#931): the per-round
 * seed, the deterministic draw state, the recency families of the last committed
 * attacks and the live committed approach. The adaptive outcome feedback keeps
 * its round-local state here as well (#932): the resolved offensive attempts of
 * this round and the started executions still awaiting their settled outcome.
 */
export interface AnimatorCueEpisode {
  readonly key: string;
  readonly since: number;
  decided: boolean;
  respond: boolean;
}

export interface AnimatorPolicyMemory {
  threatEpisode: AnimatorCueEpisode | null;
  recoverEpisode: AnimatorCueEpisode | null;
  crouchEpisode: AnimatorCueEpisode | null;
  episodeDecisions: number;
  wasActing: boolean;
  lastWasPounce: boolean;
  lastWasBrick: boolean;
  lastBite: 'animatorStandingBite' | 'animatorCrouchingBite' | null;
  lastBiteSetup: string | null;
  exchange: 'neutral' | 'after-opening' | 'closing' | 'after-close';
  attackPause: number;
  /**
   * Accepted new offensive starts of the current pressure burst (#899): the
   * counter rides the DTO like `attackPause`, so a restored moment keeps the
   * budget the uninterrupted session had spent, and a fresh round starts empty.
   */
  burstUsed: number;
  /** The Air Wheel never starts consecutively (#885); the next different attack start clears it. */
  lastWasAirWheel: boolean;
  /** Fight-clock seconds of the Air Wheel's reuse interval still running (#885, #923). */
  airWheelPause: number;
  /** The edge return never starts consecutively (#896); the next different attack start clears it. */
  lastWasEdgeReturn: boolean;
  /** Fight-clock seconds of the edge return's reuse interval still running (#896, #923). */
  edgeReturnPause: number;
  /** The forward hop dart never starts consecutively (#917); the next different attack start clears it. */
  lastWasHopDart: boolean;
  /** The rising hop snap never starts consecutively (#917); the next different attack start clears it. */
  lastWasHopRise: boolean;
  /** Fight-clock seconds of the shared hop bites' reuse interval still running (#917). */
  hopPause: number;
  /** Consecutive free-control fixed steps; the Air Wheel leaves two free steps first (#885, #923). */
  targetFreeSteps: number;
  /** The initialized round seed. Zero is also a valid deterministic seed. */
  seed: number;
  /** The deterministic draw state of the selector (#931); the boundary seeds it from `seed` when unset. */
  rngState: number;
  /** Families of the last committed attacks, newest last, trimmed to the profile's recency window (#931). */
  recentFamilies: string[];
  /** The live committed tactical decision (#931); null while the next decision is free to draw. */
  approach: AnimatorApproach | null;
  /**
   * The resolved offensive attempts of this round, newest last (#932): the
   * bounded adaptive history the outcome multiplier reads. A fresh round starts
   * empty, so player habits are never carried across rounds.
   */
  outcomes: AnimatorOutcomeRecord[];
  /**
   * Started executions still awaiting their settled outcome (#932): the
   * unresolved attribution that lets a copy, a saved moment or a replay settle
   * the same attempts. Pre-release cancellations leave no evidence behind.
   */
  pending: AnimatorPendingOutcome[];
}
/**
 * One resolved offensive attempt of the round-local adaptive history (#932):
 * the attack family, the public setup captured at commitment, and the settled
 * outcome read from the normal resolution events.
 */
/**
 * Per-seat decision memory of the named Slider CPU policy (#949). Restore and
 * replay keep the same pause, burst, pair count and guarded streak the
 * uninterrupted session had; a fresh round starts empty.
 */
export interface SliderPolicyMemory {
  attackPause: number;
  burstUsed: number;
  confirmedHits: number;
  guardedStreak: number;
  liveExec: number;
  liveChain: number;
  countedExec: number;
  lastKind: 'sliderJabLeft' | 'sliderJabRight' | 'sliderEncore' | 'sliderCrouchJab' | 'sliderKneeSlide' | 'sliderScream' | 'sliderHairWhirl' | 'sliderKnee' | 'sliderKneeJump' | 'sliderDoublePlunge' | 'sliderManeWindmill' | null;
  lastResult: 'hit' | 'block' | 'whiff' | null;
  /** Remaining seconds before the named policy may commit the double-palm Encore again (#962). */
  encorePause: number;
  /** Remaining seconds before the named policy may commit Underfoot again (#974). */
  slidePause: number;
  /** A successful Underfoot crossover is recorded for the later return slide (#974, #1006). */
  slideCrossed: boolean;
  /** Remaining seconds before the named policy may commit the scream again (#971). */
  screamPause: number;
  /** Remaining seconds before the named policy may commit Hair Whirl again (#976). */
  whirlPause: number;
  /** Remaining seconds before the named policy may commit Double Plunge again (#980). */
  plungePause: number;
  /** Remaining seconds before the named policy may commit Mane Windmill again (#978). */
  windmillPause: number;
}

/**
 * Per-seat decision memory of the named Bandit CPU policy (#1050). Restore and
 * replay keep the same response window, burst, guarded streak, live execution,
 * reuse pauses and seeded draw state the uninterrupted session had; a fresh
 * round starts empty.
 */
/** Committed flight plan of Bandit's Sky Belly (#1127): launch root and the landing X snapshotted at sprite exit. */
export interface SkyBellyPlan { x0: number; landing: number | null }

export interface BanditPolicyMemory {
  /** Remaining crouch before answering a straight on Street. */
  duckCounter: number;
  /** Unguarded time reserved at counter start and spent only after a block. */
  duckResponse: number;
  attackPause: number;
  burstUsed: number;
  guardedStreak: number;
  liveExec: number;
  lastKind: 'banditNearStraight' | 'banditFarStraight' | 'banditHeavyDrop' | 'banditShoeNudge' | 'banditShoePress' | 'banditLowStraight' | 'banditLowRising' | 'banditLowShoe' | 'banditLowSweep' | 'banditBellyShove' | 'banditHeadlong' | 'banditGroundWave' | 'banditSkyBelly' | 'banditTumble' | 'banditFloorTile' | 'banditNineCan' | 'banditSideThrow' | null;
  lastResult: 'hit' | 'block' | 'whiff' | null;
  /** Remaining seconds before the committed heavy moves may start again. */
  heavyPause: number;
  /** Remaining seconds before the low sweep may start again. */
  sweepPause: number;
  /** Remaining seconds before Belly Shove may be selected again. */
  shovePause: number;
  /** Remaining seconds of the post-shove response interval before another shove. */
  shoveResponse: number;
  /** Observed seconds of continuous close player crowding; stepping out clears it. */
  crowdTime: number;
  /** Observed player light presses after a recent light exchange at close range. */
  lightPresses: number;
  /** Remaining seconds of the recent close light-exchange window. */
  lightExchange: number;
  /** Last observed enemy light execution id already counted. */
  lastLightExec: number;
  /** Remaining seconds before Running Headbutt may be selected again. */
  headlongPause: number;
  /** Remaining seconds of the post-headlong response interval before another special or attack. */
  headlongResponse: number;
  /** Observed backing-away credit from the player, spent or decayed by advance and reused specials. */
  retreatTime: number;
  /** Remaining seconds before Ground Wave may be selected again (#1126). */
  wavePause: number;
  /** Remaining seconds of the post-wave response interval before another special or attack. */
  waveResponse: number;
  /** Observed seconds of sustained mid/far standoff spacing used to gate Ground Wave. */
  waveStandoff: number;
  /** Consecutive wave resolutions that failed to land a clean hit (blocked or missed/jumped over); reset on a clean hit. */
  waveDefeats: number;
  /** Remaining seconds before the next sampled Ground Wave decision draw. */
  waveThink: number;
  /** Remaining seconds before Sky Belly may be selected again (#1127). */
  skyPause: number;
  /** Remaining seconds of the post-drop response interval before another special or attack. */
  skyResponse: number;
  /** Observed seconds of visible mid-range neutral lull with neither fighter attacking. */
  skyLull: number;
  /** Observed seconds of a stationary opponent at mid range without attacking. */
  skyStill: number;
  /** Consecutive Sky Belly resolutions that failed to land a clean hit; reset on a clean hit. */
  skyDefeats: number;
  /** Remaining seconds before the next sampled Sky Belly decision draw. */
  skyThink: number;
  /** Remaining seconds before Tumble may be selected again (#1128). */
  tumblePause: number;
  /** Remaining seconds of the post-Tumble open response interval before another special or attack. */
  tumbleResponse: number;
  /** Observed seconds of Tumble crossing spacing and position-swap value without an incoming strike. */
  tumbleValue: number;
  /** Remaining seconds before the next sampled Tumble decision draw. */
  tumbleThink: number;
  /** Consecutive Tumble resolutions without a clean hit (blocked or missed); reset on a clean hit. */
  tumbleDefeats: number;
  /** Shared Tumble / Running Headbutt repeat-pressure cooldown charged when either approach special resolves. */
  approachPause: number;
  /** Shared Tumble / Running Headbutt approach starts spent inside the current repeat-pressure budget. */
  approachUses: number;
  /** Remaining seconds before Floor slab may be selected again after a release (#1129). */
  tilePause: number;
  /** Readable response window after a Floor slab resolves before Bandit acts again. */
  tileResponse: number;
  /** Observed seconds of genuine long-range separation with a target the slab lane can reach. */
  tileStandoff: number;
  /** Consecutive Floor slab resolutions without a clean hit; reset on a clean hit. */
  tileDefeats: number;
  /** Remaining seconds before the next sampled Floor slab decision draw. */
  tileThink: number;
  /** Remaining seconds before Close grab and side throw may be selected again (#1124). */
  throwPause: number;
  /** Readable response window after a side throw resolves before another special or attack. */
  throwResponse: number;
  /** Observed close guarded or paused seconds used to gate the command throw. */
  throwRead: number;
  /** Remaining seconds before the next sampled side-throw decision draw. */
  throwThink: number;
  /** Consecutive side-throw resolutions without a clean hit (missed); reset on a clean hit. */
  throwDefeats: number;
  /** Whether the opponent has shown an action or guard this round, qualifying a later pause read. */
  throwSeenAction: boolean;
  /** Starts spent inside the shared approach/projectile/transfer/landing special budget since its last open yield (#1131). */
  specialUses: number;
  /** Remaining seconds of the shared planted response yield after the four-role special budget is spent (#1131). */
  specialResponse: number;
  /** Observed player airborne takeoffs inside the current repeat-jump window (#1131). */
  jumpReads: number;
  /** Remaining combat seconds of the current repeat-jump observation window (#1131). */
  jumpWindow: number;
  /** Previous-step target airborne flag so one continuous jump counts as one observed takeoff (#1131). */
  jumpAirborne: boolean;
  /** Observed seconds of uninterrupted separation in the Red '9' can band while below the HP threshold (#1130). */
  canStandoff: number;
  /** Remaining seconds before the next sampled Red '9' can decision draw (#1130). */
  canThink: number;
  /** Readable post-can response window after a completed or interrupted can sequence (#1130). */
  canResponse: number;
  /** Per-round opening seed and its deterministic draw state. */
  seed: number;
  rngState: number;
}

/**
 * Per-seat decision memory of the named Grandma CPU policy (#1026). Restore and
 * replay keep the same response window, burst, guarded streak, live execution,
 * reuse pauses and seeded draw state the uninterrupted session had; a fresh
 * round starts empty.
 */
export interface GrandmaPolicyMemory {
  attackPause: number;
  burstUsed: number;
  guardedStreak: number;
  liveExec: number;
  lastKind: 'grandmaNearPalm' | 'grandmaFarPalm' | 'grandmaDoublePalm' | 'grandmaScuff' | 'grandmaBoot' | 'grandmaLowPalm' | 'grandmaLowNudge' | 'grandmaLowRise' | 'grandmaLowSweep' | 'grandmaTicket' | 'grandmaQueue' | 'grandmaUmbrellaPop' | 'grandmaStoolBackflip' | 'grandmaTrolleyRide' | 'grandmaTrolleyWrap' | 'grandmaLowTumble' | 'grandmaUmbrellaFlight' | 'grandmaUmbrellaPoke' | 'grandmaUmbrellaBoomerang' | null;
  lastResult: 'hit' | 'block' | 'whiff' | null;
  /** Remaining seconds before the committed heavy moves may start again. */
  heavyPause: number;
  /** Remaining seconds before the low sweep may start again. */
  sweepPause: number;
  /** Remaining seconds before either special may start again. */
  specialPause: number;
  /** Per-round opening seed and its deterministic draw state. */
  seed: number;
  rngState: number;
}

/**
 * Per-seat decision memory of the named Angelika CPU policy (#1091). Restore
 * and replay keep the same response window, burst, guarded streak, live
 * execution, reuse pauses, shooing streak, seeded draw state and pending cue
 * observation the uninterrupted session had; a fresh round starts empty.
 */
export interface AngelikaPolicyMemory {
  attackPause: number;
  burstUsed: number;
  guardedStreak: number;
  liveExec: number;
  lastKind: 'angelikaNearPalm' | 'angelikaFarBackhand' | 'angelikaShoulderBump' | 'angelikaToeNudge' | 'angelikaRehearsalKick' | 'angelikaCrouchShoo' | 'angelikaCrouchElbow' | 'angelikaCrouchSlipNudge' | 'angelikaCrouchSweep' | 'angelikaHotSet' | 'angelikaBackToMark' | 'angelikaStartAgain' | 'angelikaStarlight' | 'angelikaOverheadCrack' | 'angelikaLashBackhand' | 'angelikaLastDance' | null;
  lastResult: 'hit' | 'block' | 'whiff' | null;
  /** Remaining seconds before the committed heavy moves may start again. */
  heavyPause: number;
  /** Remaining seconds before the low sweep may start again. */
  sweepPause: number;
  /** Remaining seconds before the Hot Set special may start again. */
  hotSetPause: number;
  /** Post-volley response window where the policy yields to ordinary movement, guard and normals. */
  hotSetResponse: number;
  /** Consecutive Hot Set volleys that failed to land a clean hit. */
  hotSetDefeats: number;
  /** Completed consecutive shooing actions used to break extended poke pressure. */
  shooStreak: number;
  /** Per-round opening seed and its deterministic draw state. */
  seed: number;
  rngState: number;
  /** Execution id of the observed incoming threat; 0 while none is live. */
  threatExec: number;
  /** Level of the observed incoming threat; null while none is live. */
  threatLevel: 'high' | 'mid' | 'low' | 'overhead' | null;
  /** Fight-clock second the current threat episode opened; 0 while none is live. */
  threatSince: number;
  threatDecided: boolean;
  threatRespond: boolean;
  /** Decided cue episodes of the round for the deliberate skip cadence. */
  cueDecisions: number;
  /** Remaining seconds before Back to Your Mark may start again. */
  markPause: number;
  /** Seconds before Last Dance (#1188) may be offered again; Warmup leaves longer gaps than Street. */
  lastDancePause: number;
  /** Observed seconds of a calm standing rival in ankle range for the current Last Dance read. */
  lastDanceRead: number;
  /** Consecutive observed seconds of a sustained held guard at catchable distance. */
  markGuardTime: number;
  /** Completed Back to Your Mark attempts; the next opportunity needs more observed guard. */
  markUses: number;
  /** Fight-clock second the last Back to Your Mark opportunity was offered; -1 before the first. */
  markLastAt: number;
  /** Execution id of the live Back to Your Mark attempt; 0 while none is live. */
  markExec: number;
  /** Whether the live attempt caught its rival; null while none is live. */
  markCaught: boolean | null;
  /** Remaining seconds before the policy offers Take It from the Top again (#1179). */
  startAgainPause: number;
  /** Remaining player-actionable response window after Take It from the Top ends or is interrupted. */
  startAgainResponse: number;
  /** Distinct observed short-range rush episodes inside the current observation window. */
  rushCount: number;
  /** Remaining seconds before unconfirmed short-range rush episodes expire. */
  rushWindow: number;
  /** Remaining grace seconds while the current rush episode stays open; closes an episode at zero. */
  rushReleaseLeft: number;
  /** Accumulated combat seconds of observed continuous closing ground approach. */
  approachTime: number;
  /** Short grace seconds before a break in closing movement resets `approachTime`. */
  approachLullLeft: number;
  /** Remaining seconds before Starlight Entrance (#1184) may start again. */
  starlightPause: number;
  /** Completed Starlight Entrance starts of the round. */
  starlightUses: number;
}

export interface AnimatorOutcomeRecord {
  /** The attack family of the resolved execution (per `animatorAttackFamily`). */
  family: string;
  /** The public setup at commitment: coarse band, grounded stance and wall context. */
  setup: string;
  /** The settled outcome: a meaningful hit, a reached guard or a contactless whiff. */
  result: 'hit' | 'guard' | 'whiff';
}
/**
 * One started execution awaiting its settled outcome (#932). Melee tracking
 * accumulates the live action's own contact results and whether the active
 * window began; the brick tracks its released flight by the production
 * execution id and the landed-hit counters at release.
 */
export interface AnimatorPendingOutcome {
  /** The started action's execution id. */
  exec: number;
  /** The started attack kind. */
  kind: string;
  /** The attack family of the execution (per `animatorAttackFamily`). */
  family: string;
  /** The public setup captured at commitment. */
  setup: string;
  /** A clean contact connected while the clip played. */
  sawHit: boolean;
  /** A reached guard connected while the clip played. */
  sawGuard: boolean;
  /** The clip entered its active window: the attempt became meaningful. */
  reached: boolean;
  /** The brick's release window fired and the flight is tracked (#932). */
  thrown: boolean;
  /** The owner's landed-hit counter at the brick's release. */
  hits: number;
  /** The defender's blocked counter at the brick's release. */
  blocked: number;
}
/** One heel-slide throw: the victim visibly flies over the attacker and lands behind it. */
export interface Transfer {
  victim: 'player' | 'worker'; time: number; duration: number;
  startX: number; startY: number; endX: number; peak: number; shift: number;
}
/**
 * Getup timing of the hero after a non-lethal knockdown; `policy: null` keeps the pre-#143 wake-up.
 * Holding screen-down within `window` seconds after landing arms a delay; the delay lasts while down is held,
 * at most `max` seconds past the natural getup moment, then the rise takes `getup` seconds without control.
 */
export interface GetupPolicy { window: number; max: number; getup: number }
/** `airborne`: falling with a knockdown reaction; `down`: lying until the natural moment; `delay`: lying by choice; `getup`: rising. */
export interface GetupState { phase: 'airborne' | 'down' | 'delay' | 'getup'; armed: boolean; landing: number | null; deadline: number | null; progress: number }
export interface Getup { policy: GetupPolicy | null; state: GetupState | null }
export interface CpuTactics {
  plan: number; turn: number; live: number; last: Attack | null; resetUntil: number;
  incoming: number; family: Attack | null; low: boolean; streak: number;
  expires: number; guardUntil: number; replyUntil: number;
}
export interface Fight {
  tactics: Record<Seat, CpuTactics>;
  phase: Phase; resume: 'countdown' | 'fighting' | 'ending'; difficulty: Difficulty; ending: Ending | null;
  /** Seat composition and controllers; fixed at creation, never changed mid-step. */
  match: MatchConfig;
  player: Fighter; worker: Fighter; time: number; remaining: number; countdown: number;
  hitstop: number; aiWait: number; aiTurn: number; combo: number; comboTime: number; comboDamage: number; linkDelay: number;
  /** Kinds landed by the hero in the current hash-confirmed series; the next link must extend a recipe prefix. */
  series: Attack[];
  hits: number; blocked: number; events: FightEvent[]; transfer: Transfer | null; getup: Getup;
  /**
   * Whether the pair is still separating the overlap a side-change dash left behind (#461):
   * the bounded rule keeps owning that leftover overlap until the bodies are a body gap apart,
   * also after the dash's own recovery timer has expired. Every other overlap is instant.
   */
  dashResidual: boolean;
  /** Scenario-launched dirt clods (#259); empty and inert until a training/scenario operation starts one. */
  dirtFlick: DirtFlickState;
  /** Grandma's flying Ticket No. 111 projectiles (#1036); empty and inert until a started casting action arms one. */
  ticket: TicketState;
  /** Grandma's queue barrier zones and windows (#1037); empty and inert until a started cast arms one. */
  queue: QueueState;
  /** Per-seat shared umbrella availability (#1139): held until a follow-up umbrella action sends it away. */
  umbrella: UmbrellaState;
  /** Per-seat live Umbrella Flight control (#1143); null outside a live flight. */
  umbrellaFlight: UmbrellaFlightState;
  /** Per-seat independent Umbrella Boomerang routes (#1141); null outside a live throw. */
  umbrellaBoomerang: UmbrellaBoomerangState;
  /** Per-seat independent Hot Set spike fans (#1180); null outside a live volley. */
  hotSet: HotSetState;
  /** Per-seat shared trolley availability (#1137): busy while a mounted or independent trolley route owns it. */
  trolley: TrolleyState;
  /** Grandma's placed and flying stools (#1142); empty until a Stool Backflip cast places one. */
  stool: StoolState;
  /** Bandit's released floor shockwave hazards (#1126); independent of the caster once emitted. */
  banditWave: BanditWaveState;
  banditTile: BanditTileState;
  /** Bandit's live Close grab and side throw hold/release (#1124). */
  sideThrow: SideThrowState;
  /** Angelika's live Back to Your Mark catch/release (#1178). */
  backToMark: BackToMarkState;
  /** Angelika's live Last Dance latch/tug/release (#1188). */
  lastDance: LastDanceState;
  /** Bandit's Red '9' can round charge and pending completion heal per owner slot (#1130). */
  banditNineCan: BanditNineCanState;
  /** Per-seat shot magazine and armed release windows (#520); full and inert until a seat owns the shot. */
  shot: ShotState;
  /** Armed folder-release windows and the live spinning folder of each seat (#733). */
  folder: FolderState;
  /** Armed brick-release windows and the live flying brick of each seat (#891). */
  brickToss: BrickState;
  /** Released scream waves still expanding and fading (#970); empty until a seat releases the scream. */
  scream: ScreamState;
  /** Live dog summons of each seat (#568); idle until a seat owns the call. */
  dogSummon: DogSummonState;
  /** Per-seat readiness of the opt-in shared special cooldowns (#641); every seat starts ready. */
  cooldowns: CooldownState;
  /** Per-seat repeat-guard memory of the named Animator CPU policy (#906); every seat starts a round without a guard. */
  animator: { p1: AnimatorPolicyMemory; p2: AnimatorPolicyMemory };
  /** Per-seat decision memory of the named Slider CPU policy (#949); every seat starts a round empty. */
  slider: { p1: SliderPolicyMemory; p2: SliderPolicyMemory };
  /** Per-seat decision memory of the named Bandit CPU policy (#1050); every seat starts a round empty. */
  bandit: { p1: BanditPolicyMemory; p2: BanditPolicyMemory };
  /** Per-seat decision memory of the named Grandma CPU policy (#1026); every seat starts a round empty. */
  grandma: { p1: GrandmaPolicyMemory; p2: GrandmaPolicyMemory };
  /** Per-seat decision memory of the named Angelika CPU policy (#1091); every seat starts a round empty. */
  angelika: { p1: AngelikaPolicyMemory; p2: AngelikaPolicyMemory };
  /** Live Hair Whirl capture and the per-slot re-grab lock (#975). */
  hairWhirl: HairWhirlState;
  training: { enabled: boolean; dummy: 'idle' | 'guard' | 'after-hit' | 'cpu'; firstHit: boolean; gap: boolean };
  brain: {
    timer: number; decisions: number; intent: 'retreat' | 'guard' | 'attack' | 'punish' | 'wait';
    defendUntil: number; counter: boolean; stage: 1 | 2 | 3; stageTime: number; pressure: number; crouching: number; waiting: number;
    observedCrouch: boolean; observedClosing: boolean; observedIdle: boolean; observedRetreat: boolean;
    response: 'thrust' | 'sweep' | 'spin' | null; low: boolean; observedAttack: Attack | null; observedDistance: number; recovering: boolean;
    /** Observed contact result of the observed execution (#412); null while nothing has connected in it. */
    observedOutcome: 'hit' | 'block' | null;
    /** Execution id of the observed attack (#446); null while nothing is observed or the execution carries no id. */
    observedExec: number | null;
    /** Model-time end of the observed contactless execution that may still be punished (#428); 0 while no punish window is armed. */
    punishUntil: number;
    jabStreak: number; recoverStreak: number; thrustCooldown: number; retreatMemory: number;
    /** Dirt-flick policy state (#260): the stored decision memory plus the intent of the current decision interval. */
    dirt: BrainDirt;
    /** Hit-history memory (#407): up to six confirmed unblocked damaging opponent contacts, newest last. */
    history: HitMemoryRecord[];
    /** The one prepared defense (#407) after a confirmed repeat; null while none is armed. */
    prepared: PreparedDefense | null;
    /** Last distinct-application id issued by the hit history; a new application always gets the next one. */
    hitSeq: number;
    /** Escape memory of the CPU Worker (#441): how pinned it is and whether this decision interval asks for the dash. */
    dash: { clamp: number; intent: boolean };
  };
  comboQueue: Attack[]; commands: CommandState; lightHand: 'jab' | 'cross'; heavyHand: 'left' | 'right'; held: Input; buffered: { kind: Attack | 'jump' | 'dodge'; remaining: number } | null; comboActive: boolean;
  /** One live side-change dash request of this step (#441), mirroring `SeatRuntime.dashRequested` of seat p1. */
  dashRequested: boolean;
  /** One live dog-call request of this step (#569), mirroring `SeatRuntime.dogRequested` of seat p1. */
  dogRequested: boolean;
  /** Defender-side sequence budget of seat p1 (#818), mirroring `SeatRuntime.sequence`. */
  sequence: SequenceState;
  /** Last move-execution id issued to an attacking action; the next execution always gets the next one (#410). Lives outside the brain: a memory reset must not reissue ids of in-flight actions. */
  actionSeq: number;
  /** Runtime of seat p2, mirroring the p1 seat fields above; inert while an AI drives p2. */
  p2: SeatRuntime;
}

export type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
export type FightView = DeepReadonly<Fight>;
export type FighterView = DeepReadonly<Fighter>;
