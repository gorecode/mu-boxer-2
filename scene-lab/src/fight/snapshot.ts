import { FightSession, sessionOf } from './session.ts';
import { checkSharedActionFacts, pendingShotFault, type ActionFactFault } from './action-facts.ts';
import { baselineCelsSnapshot, createMoveCatalog, EDGE_RETURN_HIDDEN_END, EDGE_RETURN_LANDING_OFFSET, EDGE_RETURN_REENTRY_END, EDGE_RETURN_TOUCHDOWN, edgeReturnExitEnd, edgeReturnTravel } from './moves.ts';
import { commandState, startsRecipe } from './commands.ts';
import { ATTACK_IDS, combatData, type DogSummonTuning } from './combat-data.ts';
import { dogCallTiming, shotPressure } from './difficulty.ts';
import { copyTraining, idleInput, moves, type AngelikaPolicyMemory, type AnimatorPolicyMemory, type Attack, type BanditPolicyMemory, type GrandmaPolicyMemory, type Difficulty, type Fight, type FightView, type Fighter, type Getup, type MatchConfig, type Transfer, type DirtFlick, type DirtFlickPending, type DirtFlickState, type DirtFlickStun, type UmbrellaState, type UmbrellaFlightState, type UmbrellaBoomerangState, type TrolleyState, type TicketFlight, type TicketState, type QueueBarrier, type QueueState, type StoolState, type BanditWaveState, type ShotPending, type ShotState, type ShotFlight, type FolderFlight, type FolderPending, type FolderState, type Brick, type BrickPending, type BrickState, type ScreamState, type ScreamWave, type CooldownState, type DogSummon, type DogSummonState, type SliderPolicyMemory, type BanditTileState, type BanditNineCanState, type BanditNineCanSeatState, type HotSetState } from './model.ts';
import { initialBanditNineCanState } from './bandit-nine-can.ts';
import { initialScreamState, MAX_SCREAM_WAVES } from './scream.ts';
import { type CelsSnapshot } from './moves.ts';
import { initialDirtFlickMemory } from './dirt-flick-policy.ts';
import { DASH_CLAMP_LIMIT, initialDashMemory } from './dash-policy.ts';
import { HIT_HISTORY_LIMIT, type HitLevel } from './hit-memory.ts';
import { serializeMovesProfile, validateMovesProfile, type MovesProfile } from './profile.ts';
import { FIGHTERS, fighterAttackGrants, fighterVitals, fighterWalkStride, ruleBearingFighterData, type FighterRegistry, type VoluntaryAbility } from './fighters.ts';
import { createFightState, initialTactics, initialAngelikaMemory, initialAnimatorMemory, initialBanditMemory, initialGrandmaMemory, initialDogSummonState, initialSliderMemory, legacyMatch } from './state.ts';
import { initialHairWhirlState } from './hair-whirl.ts';
import { initialSideThrowState } from './bandit-side-throw.ts';
import { initialBackToMarkState } from './angelika-back-to-mark.ts';
import { STARLIGHT_BLIND_SECONDS } from './angelika-starlight.ts';
import { initialLastDanceState, lastDanceBoundaries } from './angelika-last-dance.ts';
import { initialUmbrellaState } from './umbrella.ts';
import { initialUmbrellaFlightState } from './umbrella-flight.ts';
import { initialUmbrellaBoomerangState } from './umbrella-boomerang.ts';
import { HOT_SET_TRACKS, initialHotSetState } from './hot-set.ts';
import { initialTrolleyState } from './trolley.ts';
import { AIRBORNE_CONTACTS, freshSequence } from './sequence.ts';
import { folderFlightSeconds, initialFolderState } from './folder.ts';
import { initialBrickState } from './bricks.ts';
import { SCREAM_WAVE_SECONDS } from './scream-wave.ts';
import { initialShotState } from './shot.ts';
import { RULES_IDENTITY_VERSION, canonicalRulesText, currentRulesIdentity, momentRulesIdentity, type RulesIdentity } from './rules-identity.ts';

/**
 * Training snapshot codec: one training moment as a portable JSON file.
 *
 * Version 1 has its own kind and version, the page options that change how the moment
 * is run or shown (speed, hitboxes), the complete move profile the moment was captured
 * with (the same schema as the profile export, so the file replays the moment with the
 * editor settings it was made with) and the gameplay state.
 *
 * Model compatibility is checked before anything is applied: the embedded profile must
 * match the current move topology (profile codec rules) and every state enum, number
 * range and action/contact/transfer relation must match the current model. A file of
 * another schema is rejected as a whole, never loaded partially.
 *
 * The moment also carries the identity of the simulation rules it was captured with
 * (`rules-identity.ts`): the mechanics version plus a digest of the rules the two
 * recorded seats actually ran — the catalog, their policy, commands, grants, movement
 * and contact-bearing pose bindings, and the validated move profile (#719). Import
 * checks that digest in the registry it was given and builds the restore candidate
 * there. Restore uses that bound registry and no other. A different policy, a
 * contact-bearing stance pose or a different profile refuses the whole file. A label,
 * a portrait or an unused registered fighter does not. A stock moment recorded before
 * seat binding still carries the full-registry token of this mechanics version and
 * loads when the recorded seats still match that token. A custom moment that only
 * carries the token cannot prove its rules and is refused with that reason. An old
 * file without an identity is refused too: its balance is unconfirmed and no silent
 * migration is attempted. Re-export such a moment on the current build. Replay keeps
 * its own build check and is not part of this identity.
 *
 * Never stored: held/pressed input, command history, the input buffer, the queued chain
 * and events. They are reset on restore, so the restored moment has no ghost press,
 * sound or repeated contact. `contacts` keeps the strikes a multi-hit move already
 * landed, so the remaining ones happen once when the fight continues.
 *
 * The series (#183) is stored with the moment: the landed kinds of the current
 * hero action, the damage already removed by that series and the action's chain
 * index. A restored action can only continue a recipe prefix that the file names;
 * files written before #183 carry no `series` field and keep only chains whose
 * prefix is the same in every recipe that reaches that link.
 *
 * The getup (#52, adopted in #143) is stored with the moment: its policy and the phase,
 * armed flag, landing time, forced deadline and rise progress. A restored hero stays
 * lying or rising exactly where the file was taken; the held down input is not restored.
 * Files written before #52 carry no field and keep the pre-#143 wake-up.
 *
 * The seat composition (#516) is stored with the moment: `match` names the registered
 * fighter in each DTO slot and the controllers the moment ran with. Validation never
 * guesses a move family, a vital range or a walk bound from the slot's name — every
 * seat is checked against its occupant's own descriptor: the vitals slot's hp, the
 * attack kinds among the real grants (an idle-only fighter such as the Officer names
 * no action at all) and the declared walk stride. A file without `match` predates the
 * field and keeps the legacy default composition under the same version 1. Import
 * refuses, before any live state changes: an unregistered id, a controller pair other
 * than the supported «human p1 against AI p2», and any seat state the named fighters
 * cannot produce — an active voluntary state (block, crouch, dodge, dash, walk phase)
 * or action outside that seat's grants included (#555), and a live dog summon whose
 * owner seat does not grant the call (#602). Passive reactions and
 * hit-driven movement stay legal without a grant. Files already rejected by the rules
 * identity or the profile codec stay rejected — no archived fixture becomes compatible
 * through this field.
 */
export const SNAPSHOT_KIND = 'mu-boxer-training-snapshot';
export const SNAPSHOT_VERSION = 1;
/** Text limit for the file input and the codec; the embedded profile alone may reach 256 KB. */
export const MAX_SNAPSHOT_BYTES = 512 * 1024;

export type SnapshotSpeed = 1 | 0.25;
export interface SnapshotOptions { speed: SnapshotSpeed; hitboxes: boolean }
export type SnapshotAction = NonNullable<Fighter['action']>;
export type SnapshotFighter = Omit<Fighter, 'action'> & { action: SnapshotAction | null };
export interface SnapshotState {
  tactics?: Fight['tactics'];
  difficulty: Difficulty; time: number; remaining: number; hitstop: number;
  aiWait: number; aiTurn: number; combo: number; comboTime: number; comboDamage: number; linkDelay: number; hits: number; blocked: number;
  lightHand: Fight['lightHand']; heavyHand: Fight['heavyHand']; comboActive: boolean; series: Attack[];
  training: { dummy: Fight['training']['dummy']; firstHit: boolean; gap: boolean };
  brain: Fight['brain']; player: SnapshotFighter; worker: SnapshotFighter; transfer: Transfer | null; getup: Getup;
  /** Last move-execution id issued to an attacking action (#410); a file before #410 carries no field and derives it. */
  actionSeq?: number;
  /** The pair still separating a dash's leftover overlap (#461); a file written before #461 carries no field and loads without one. */
  dashResidual?: boolean;
  /** Seat-p2 landed-hit bookkeeping (the AI worker); a file written before #249 carries no field and loads it zeroed. */
  p2?: SnapshotSeatRuntime;
  /** Flying dirt clods and the confirmed face stun (#259); a file written before #259 carries no field and loads them empty. */
  dirtFlick: DirtFlickState;
  /** Grandma's flying Ticket No. 111 flights and windows (#1036); a file written before it loads them empty. */
  ticket: TicketState;
  /** Grandma's Queue Starts Here windows and barriers (#1037); a file written before it loads them empty. */
  queue: QueueState;
  /** Grandma's placed and flying stools (#1142). */
  stool: StoolState;
  /** Bandit's released floor shockwave hazards (#1126); a file written before it loads them empty. */
  banditWave?: BanditWaveState;
  /** Per-seat live Umbrella Flight control (#1143). */
  umbrellaFlight?: UmbrellaFlightState;
  /** Per-seat independent Umbrella Boomerang routes (#1141); a file written before it loads no route. */
  umbrellaBoomerang?: UmbrellaBoomerangState;
  /** Bandit's Floor slab projectiles (#1129); a file written before it loads them empty. */
  banditTile?: BanditTileState;
  /** Angelika's Hot Set spike fans (#1180); a file written before it loads none live. */
  hotSet?: HotSetState;
  sideThrow?: Fight['sideThrow'];
  /** Angelika's Back to Your Mark link/release (#1178); a file written before it loads no link. */
  backToMark?: Fight['backToMark'];
  lastDance?: Fight['lastDance'];
  /** Bandit's Red '9' can charge and pending heal (#1130); a file written before it loads one fresh charge per seat. */
  banditNineCan?: BanditNineCanState;
  /** Per-seat shared umbrella availability (#1139); a file written before it loads every umbrella held. */
  umbrella?: UmbrellaState;
  /** Per-seat shared trolley availability (#1137); a file written before it loads every trolley ready. */
  trolley?: TrolleyState;
  /**
   * Per-seat shot magazine and armed release windows (#520); a file written before the
   * shot loads full and unarmed.
   */
  shot: ShotState;
  /** Armed folder windows and live folder passes (#733); a file written before the throw loads idle. */
  folder: FolderState;
  /**
   * Armed brick windows and live brick flights (#891); a file written before the
   * toss loads idle.
   */
  brickToss?: BrickState;
  /** Released scream waves still expanding (#970); a file written before the scream loads idle. */
  scream?: ScreamState;
  /** Live dog summons of each seat (#568); a file written before the dog loads idle. */
  dogSummon: DogSummonState;
  /**
   * Per-seat readiness of the shared special cooldowns (#641); a file written before the
   * field loads every seat ready, keeping the restore a pre-cooldown moment was recorded with.
   */
  cooldowns: CooldownState;
  /**
   * Defender-side sequence budget of the p1 seat (#818); a file written before the
   * budget loads the seat fresh. The p2 budget rides in its own runtime.
   */
  sequence?: SnapshotSequence;
  /**
   * Per-seat repeat-guard memory of the named Animator CPU policy (#906); a file written
   * before the field loads with the guard off, the state a moment recorded without it had.
   */
  animator: Fight['animator'];
  /**
   * Per-seat decision memory of the named Slider CPU policy (#949); a file written
   * before the field loads empty, the state a moment recorded without it had.
   */
  slider: Fight['slider'];
  /**
   * Per-seat decision memory of the named Bandit CPU policy (#1050); a file written
   * before the field loads empty, the state a moment recorded without it had.
   */
  bandit: Fight['bandit'];
  /**
   * Per-seat decision memory of the named Grandma CPU policy (#1026); a file written
   * before the field loads empty, the state a moment recorded without it had.
   */
  grandma: Fight['grandma'];
  /**
   * Per-seat decision memory of the named Angelika CPU policy (#1091); a file written
   * before the field loads empty, the state a moment recorded without it had.
   */
  angelika: Fight['angelika'];
  /**
   * Live Hair Whirl capture and re-grab lock (#975); a file written before the
   * field loads idle, the state a moment recorded without it had.
   */
  hairWhirl?: Fight['hairWhirl'];
}
/** The stored defender-side sequence budget (#818): accepted contacts, their airborne portion and the hand-back flag. */
export interface SnapshotSequence { total: number; airborne: number; handback: boolean }
/** The part of the second seat's runtime a moment carries; its input artifacts stay reset-on-restore. */
export interface SnapshotSeatRuntime { combo: number; comboTime: number; comboDamage: number; comboActive: boolean; hits: number; blocked: number; linkDelay: number; lightHand: Fight['lightHand']; sequence?: SnapshotSequence; getup?: Getup }
/**
 * A parsed and fully validated snapshot; nothing is applied until the caller does it.
 * `fighters` is the registry the rules were checked against. Restore consumes this
 * candidate and does not take another registry (#719).
 */
export interface TrainingSnapshot {
  options: SnapshotOptions; state: SnapshotState; profile: CelsSnapshot; rules: RulesIdentity; match: MatchConfig;
  fighters: FighterRegistry;
}
/** Registry the stored composition and seat contracts resolve against; the built-in one by default (#517). */
export interface ParseSnapshotOptions { fighters?: FighterRegistry }

export class SnapshotError extends Error {}

type Data = Record<string, unknown>;
type Scope = ReturnType<typeof scope>;
const record = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);
const REACTIONS = ['light', 'heavy', 'launch', 'down', 'guard', 'getup'] as const;
const INTENTS = ['retreat', 'guard', 'attack', 'punish', 'wait'] as const;
const RESPONSES = ['thrust', 'sweep', 'spin'] as const;
const DUMMIES = ['idle', 'guard', 'after-hit', 'cpu'] as const;
const DIFFICULTIES = ['warmup', 'street'] as const;
const CONTROLLERS = ['human', 'ai'] as const;
const HANDS = { lightHand: ['jab', 'cross'], heavyHand: ['left', 'right'], hand: ['left', 'right'] } as const;
const FIGHTER_FIELDS = ['x', 'y', 'vy', 'velocity', 'facing', 'hp', 'maxHp', 'guard', 'crouch', 'blocking', 'guardDelay', 'dodge', 'dodgeCooldown',
  'dodgeDirection', 'stun', 'invulnerable', 'travel', 'walk', 'hurt', 'stop', 'knockback', 'reaction', 'lowHurt', 'sliderJabReact', 'interruptedKickPose', 'hairWhirlSpin', 'blind', 'action', 'dash', 'dashCooldown'] as const;
const ACTION_FIELDS = ['kind', 'time', 'connected', 'contacts', 'result', 'opening', 'chain', 'lunge', 'hand', 'slide', 'exec', 'launched', 'aimHold', 'edge', 'sky'] as const;
const BRAIN_FIELDS = ['timer', 'decisions', 'intent', 'defendUntil', 'counter', 'stage', 'stageTime', 'pressure', 'crouching', 'waiting',
  'observedCrouch', 'observedClosing', 'observedIdle', 'observedRetreat', 'response', 'low', 'observedAttack', 'observedDistance', 'recovering',
  'observedOutcome', 'observedExec', 'punishUntil', 'jabStreak', 'recoverStreak', 'thrustCooldown', 'retreatMemory', 'dirt', 'history', 'prepared', 'hitSeq', 'dash'] as const;
const DIRT_INTENTS = ['defer', 'wait', 'throw', 'approach', 'attack'] as const;
const DIRT_MODES = ['idle', 'awaiting', 'pursue'] as const;
const STATE_FIELDS = ['tactics', 'difficulty', 'time', 'remaining', 'hitstop', 'aiWait', 'aiTurn', 'combo', 'comboTime', 'comboDamage', 'linkDelay', 'hits', 'blocked', 'lightHand',
  'heavyHand', 'comboActive', 'series', 'training', 'brain', 'player', 'worker', 'transfer', 'getup', 'p2', 'dirtFlick', 'ticket', 'queue', 'umbrella', 'umbrellaFlight', 'trolley', 'stool', 'banditWave', 'banditTile', 'banditNineCan', 'sideThrow', 'backToMark', 'lastDance', 'shot', 'folder', 'brickToss', 'scream', 'dogSummon', 'cooldowns', 'actionSeq', 'dashResidual', 'sequence', 'animator', 'slider', 'bandit', 'grandma', 'angelika', 'hairWhirl', 'umbrellaBoomerang', 'hotSet'] as const;
const TRANSFER_FIELDS = ['victim', 'time', 'duration', 'startX', 'startY', 'endX', 'peak', 'shift'] as const;
const GETUP_PHASES = ['airborne', 'down', 'delay', 'getup'] as const;
/** Ranges of the getup parameters; the rise lasts at least one model step. */
const GETUP_POLICY_RANGE = { window: [0, 2], max: [0, 3], getup: [1 / 120, 2] } as const;
const CONTROLLER_PAIR: MatchConfig['controllers'] = { p1: 'human', p2: 'ai' };

/**
 * What one seat's occupant really allows in a stored moment: the vitals slot's hp,
 * the attack kinds and the voluntary abilities among the occupant's own grants and
 * the declared walk stride. Nothing is derived from the DTO slot's legacy name (#516).
 */
interface SeatContract { id: string; maxHp: number; attacks: readonly Attack[]; walkBound: number; grants: readonly VoluntaryAbility[] }
const seatContract = (character: string, fighters: FighterRegistry): SeatContract => ({
  id: character,
  maxHp: fighterVitals(character, fighters).hp,
  attacks: fighterAttackGrants(character, fighters),
  walkBound: fighterWalkStride(character, fighters),
  grants: fighters.descriptor(character).grants,
});
/**
 * The stored seat composition: stable registry ids and the controllers the moment
 * ran with. The format carries one supported composition — a human seat p1 against
 * an AI seat p2; anything else is refused before a live session changes (#516).
 */
function parseMatch(raw: unknown, fighters: FighterRegistry): MatchConfig {
  const s = scope('Снимок: состав'), v = s.object(raw, 'состав');
  s.keys(v, ['p1', 'p2', 'controllers']);
  const seat = (value: unknown, field: string): string => {
    if (typeof value !== 'string' || !value.length || value.length > 64) {
      throw new SnapshotError(`Снимок: состав: недопустимое поле «${field}».`);
    }
    if (!fighters.has(value)) throw new SnapshotError(`Снимок: состав называет незарегистрированного бойца ${JSON.stringify(value)}.`);
    return value;
  };
  const c = s.object(v.controllers, 'controllers'), cs = scope('Снимок: состав: контроллеры');
  cs.keys(c, ['p1', 'p2']);
  const controllers: MatchConfig['controllers'] = { p1: cs.oneOf(c.p1, CONTROLLERS, 'p1'), p2: cs.oneOf(c.p2, CONTROLLERS, 'p2') };
  if (controllers.p1 !== CONTROLLER_PAIR.p1 || controllers.p2 !== CONTROLLER_PAIR.p2) {
    throw new SnapshotError('Снимок: момент поддерживает только состав «человек за Боксёра против AI».');
  }
  return { p1: seat(v.p1, 'p1'), p2: seat(v.p2, 'p2'), controllers };
}

/** Field readers bound to one place; every failure names the place and the field. */
function scope(where: string) {
  const bad = (field: string): never => { throw new SnapshotError(`${where}: недопустимое поле «${field}».`); };
  return {
    bad,
    object: (value: unknown, field: string): Data => record(value) ? value : bad(field),
    keys: (value: Data, allowed: readonly string[]): void => {
      const extra = Object.keys(value).find(key => !allowed.includes(key));
      if (extra !== undefined) throw new SnapshotError(`${where}: неизвестное поле «${extra}».`);
    },
    num: (value: unknown, min: number, max: number, field: string): number =>
      typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : bad(field),
    int: (value: unknown, min: number, max: number, field: string): number =>
      typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : bad(field),
    bool: (value: unknown, field: string): boolean => typeof value === 'boolean' ? value : bad(field),
    string: (value: unknown, field: string): string => typeof value === 'string' && value.length > 0 && value.length <= 64 ? value : bad(field),
    oneOf: <T extends string | number>(value: unknown, allowed: readonly T[], field: string): T =>
      allowed.includes(value as T) ? value as T : bad(field),
    nullable: <T>(value: unknown, parse: (value: unknown) => T): T | null => value === null ? null : parse(value),
  };
}
function parseAttack(s: Scope, value: unknown, allowed: readonly Attack[]): Attack {
  if (typeof value !== 'string' || !allowed.includes(value as Attack)) throw new SnapshotError('Снимок: неизвестный или чужой приём в состоянии.');
  return value as Attack;
}
function rejectActionFact(s: Scope, fault: ActionFactFault): never {
  if (fault.field === 'contacts' && fault.relation) throw new SnapshotError('Снимок: выполненные контакты не соответствуют моменту приёма.');
  if (fault.field === 'hand') throw new SnapshotError('Снимок: рука указана у приёма без смены рук.');
  if (fault.field === 'connected' || fault.field === 'result' || fault.field === 'opening') {
    throw new SnapshotError('Снимок: результат приёма не соответствует выполненным контактам.');
  }
  return s.bad(fault.field);
}
function parseAction(s: Scope, v: Data, allowed: readonly Attack[], profile: CelsSnapshot, aimHoldMax: number): SnapshotAction {
  s.keys(v, ACTION_FIELDS);
  const kind = parseAttack(s, v.kind, allowed), cels = profile[kind];
  const time = s.num(v.time, 0, Number.MAX_SAFE_INTEGER, 'time');
  const contacts = v.contacts === undefined ? undefined : (Array.isArray(v.contacts) ? v.contacts : [undefined]).map(strike => {
    if (typeof strike !== 'number' || !Number.isInteger(strike)) s.bad('contacts');
    return strike;
  });
  const connected = s.bool(v.connected, 'connected');
  const result = v.result === undefined ? undefined : s.oneOf(v.result, ['hit', 'block'], 'result');
  const opening = v.opening === undefined ? undefined : s.oneOf(v.opening, ['hit', 'block'], 'opening');
  const launched = v.launched === undefined ? undefined : s.bool(v.launched, 'launched');
  if (launched !== undefined && kind !== 'shot' && kind !== 'shotDown') {
    throw new SnapshotError('Снимок: запущенный снаряд указан у приёма, который его не выпускает.');
  }
  // Files written before the Warmup gun hold (#712) carry no aimHold. A hold is
  // legal only on a story-CPU shot whose difficulty actually arms one, and only
  // for the seconds that profile still has left.
  const aimHold = v.aimHold === undefined ? undefined : s.num(v.aimHold, 0, Math.max(aimHoldMax, 0), 'aimHold');
  if (aimHold !== undefined && (aimHold <= 0 || aimHold > aimHoldMax || (kind !== 'shot' && kind !== 'shotDown'))) s.bad('aimHold');
  const hand = v.hand === undefined ? undefined : s.oneOf(v.hand, HANDS.hand, 'hand');
  const fault = checkSharedActionFacts({ kind, time, connected, contacts, result, opening, hand, clip: 'inclusive' }, cels, moves[kind].recoveryExtensions);
  if (fault) rejectActionFact(s, fault);
  // The off-screen edge return (#896) carries its committed flight plan: the
  // departure direction, the launch root and the landing behind the target's
  // starting side. Only that kind stores one, and only inside the wall bounds
  // the gate validated at the request itself; any other kind with the field is
  // refused before a live session changes.
  let edge: SnapshotAction['edge'] | undefined;
  if (kind === 'animatorEdgeReturn') {
    if (v.edge === undefined) s.bad('edge');
    const raw = s.object(v.edge, 'edge');
    const d = s.oneOf(raw.d, [1, -1] as const, 'd');
    const x0 = s.num(raw.x0, combatData.arena.minX, combatData.arena.maxX, 'x0');
    const landing = s.num(raw.landing, combatData.arena.minX, combatData.arena.maxX, 'landing');
    // Only a plan the departure gate could have committed (#896, #930): the
    // launch root can reach its world-edge exit, and the landing sits one
    // authored offset behind an opposing root that is itself inside the walls.
    // Any other plan is impossible and refuses the whole file. Older moments
    // recorded under the previous rules identity stay refused rather than
    // replaying a different arc.
    if (!(edgeReturnTravel({ d, x0, landing }) > 0)) s.bad('edge');
    if (d === 1 ? edgeReturnExitEnd(d) <= combatData.arena.width : edgeReturnExitEnd(d) >= 0) s.bad('edge');
    if (d === 1 ? landing > combatData.arena.maxX - EDGE_RETURN_LANDING_OFFSET : landing < combatData.arena.minX + EDGE_RETURN_LANDING_OFFSET) s.bad('edge');
    edge = { d, x0, landing };
  } else if (v.edge !== undefined) {
    s.bad('edge');
  }
  // Sky Belly (#1127) carries its launch root and the landing X snapshotted at exit
  // (null before exit), all inside the arena wall bounds. Other kinds never carry it.
  let sky: SnapshotAction['sky'] | undefined;
  if (kind === 'banditSkyBelly') {
    if (v.sky === undefined) s.bad('sky');
    const raw = s.object(v.sky, 'sky');
    sky = {
      x0: s.num(raw.x0, combatData.arena.minX, combatData.arena.maxX, 'x0'),
      landing: s.nullable(raw.landing, value => s.num(value, combatData.arena.minX, combatData.arena.maxX, 'landing')),
    };
  } else if (v.sky !== undefined) {
    s.bad('sky');
  }
  return {
    kind, time, connected,
    ...(v.chain === undefined ? {} : { chain: s.int(v.chain, 0, combatData.commands.maxChain, 'chain') }),
    ...(v.lunge === undefined ? {} : { lunge: s.num(v.lunge, 0, 120, 'lunge') }),
    ...(hand === undefined ? {} : { hand }),
    ...(contacts ? { contacts: [...contacts] } : {}), ...(result ? { result } : {}), ...(opening ? { opening } : {}),
    ...(v.exec === undefined ? {} : { exec: s.int(v.exec, 1, 1e9, 'exec') }),
    ...(v.slide === undefined ? {} : { slide: s.num(v.slide, 0, 600, 'slide') }),
    ...(launched === undefined ? {} : { launched }),
    ...(aimHold === undefined ? {} : { aimHold }),
    ...(edge === undefined ? {} : { edge }),
    ...(sky === undefined ? {} : { sky }),
  };
}
/**
 * Rejects active voluntary state the seat's occupant cannot produce: a held block,
 * a crouch, a dodge, a dash, a walk phase or an action needs its grant. Crouch carried
 * by a crouching move or a low guard is that mechanic's posture, and passive reactions
 * and hit-driven movement (stun, launch, knockback) stay legal without a grant (#555).
 */
function checkVoluntaryState(where: string, f: SnapshotFighter, seat: SeatContract): void {
  const fail = (ability: VoluntaryAbility, state: string): never => {
    throw new SnapshotError(`${where}: у бойца «${seat.id}» нет способности «${ability}», поэтому ${state} невозможно.`);
  };
  if (f.blocking && !seat.grants.includes('block')) fail('block', 'состояние блокировки');
  const actionCrouch = f.action?.kind === 'crouchKick' || f.action?.kind === 'crouchSweep' || f.action?.kind === 'heelSlide';
  if (f.crouch && !seat.grants.includes('crouch') && !f.blocking && !actionCrouch) fail('crouch', 'состояние приседа');
  if (f.dodge > 0 && !seat.grants.includes('dodge')) fail('dodge', 'активное уклонение');
  if (f.dash && !seat.grants.includes('dash')) fail('dash', 'активный рывок');
  if (f.walk !== null && !seat.grants.includes('walk')) fail('walk', 'состояние ходьбы');
}
function parseFighter(where: string, v: Data, seat: SeatContract, profile: CelsSnapshot, aimHoldMax: number): SnapshotFighter {
  const s = scope(where);
  s.keys(v, FIGHTER_FIELDS);
  if (v.maxHp !== seat.maxHp) s.bad('maxHp');
  // The action parses before the root: a live off-screen edge return (#896) lifts
  // the stored root and its speed out of the ordinary wall bounds onto the corridor
  // and per-step speed of the committed flight plan it carries. Any other moment
  // keeps the ordinary bounds.
  const action = v.action === null ? null : parseAction(scope(`${where}: действие`), s.object(v.action, 'action'), seat.attacks, profile, aimHoldMax);
  const plan = action !== null && action.kind === 'animatorEdgeReturn' && action.time < EDGE_RETURN_TOUCHDOWN ? action.edge : undefined;
  const flight = plan ? edgeReturnBounds(plan) : null;
  const xMin = flight ? flight.xMin : combatData.arena.minX;
  const xMax = flight ? flight.xMax : combatData.arena.maxX;
  const vBound = flight ? flight.velocityBound : ORDINARY_VELOCITY_BOUND;
  const f: SnapshotFighter = {
    x: s.num(v.x, xMin, xMax, 'x'), y: s.num(v.y, 0, 1000, 'y'), vy: s.num(v.vy, -5000, 5000, 'vy'), velocity: s.num(v.velocity, -vBound, vBound, 'velocity'),
    facing: s.oneOf(v.facing, [1, -1] as const, 'facing'), hp: s.int(v.hp, 1, seat.maxHp, 'hp'), maxHp: seat.maxHp, guard: s.num(v.guard, 0, 100, 'guard'),
    crouch: s.bool(v.crouch, 'crouch'), blocking: s.bool(v.blocking, 'blocking'), guardDelay: s.num(v.guardDelay, 0, 1, 'guardDelay'),
    dodge: s.num(v.dodge, 0, 1, 'dodge'), dodgeCooldown: s.num(v.dodgeCooldown, 0, 1, 'dodgeCooldown'),
    dodgeDirection: s.oneOf(v.dodgeDirection, [-1, 0, 1] as const, 'dodgeDirection'), stun: s.num(v.stun, 0, 5, 'stun'),
    invulnerable: s.num(v.invulnerable, 0, 5, 'invulnerable'),
    // The dash in flight (#441); a file written before it carries no field and loads without one.
    dash: v.dash === undefined || v.dash === null ? null : parseDash(v.dash, s),
    dashCooldown: v.dashCooldown === undefined ? 0 : s.num(v.dashCooldown, 0, combatData.dash.cooldown, 'dashCooldown'),
    travel: s.num(v.travel, 0, 1e9, 'travel'), walk: s.nullable(v.walk, walk => s.num(walk, 0, seat.walkBound, 'walk')), hurt: s.num(v.hurt, 0, 5, 'hurt'),
    stop: s.num(v.stop, 0, 5, 'stop'), knockback: s.num(v.knockback, -20000, 20000, 'knockback'),
    reaction: s.nullable(v.reaction, value => s.oneOf(value, REACTIONS, 'reaction')),
    // The crouched-hit pose context (#833): a file written before it carries no field and loads without one.
    lowHurt: v.lowHurt === undefined ? false : s.bool(v.lowHurt, 'lowHurt'),
    // The Slider jab comic-recoil context (#948): a file written before it carries no field and loads without one.
    sliderJabReact: v.sliderJabReact === undefined ? false : s.bool(v.sliderJabReact, 'sliderJabReact'),
    // The Hair Whirl spin clock (#975): a file written before it carries no field and loads idle.
    hairWhirlSpin: v.hairWhirlSpin === undefined ? 0 : s.num(v.hairWhirlSpin, 0, 5, 'hairWhirlSpin'),
    // Starlight blindness (#1184): a file written before it carries no field and loads sighted.
    blind: v.blind === undefined ? 0 : s.num(v.blind, 0, STARLIGHT_BLIND_SECONDS, 'blind'),
    action,
  };
  if (v.interruptedKickPose !== undefined) {
    if (!seat.attacks.includes('animatorCrouchKick') || action || !f.stop || f.y
      || (f.reaction !== 'light' && f.reaction !== 'heavy')) s.bad('interruptedKickPose');
    f.interruptedKickPose = s.oneOf(v.interruptedKickPose, profile.animatorCrouchKick.map(cel => cel.pose), 'interruptedKickPose');
  }
  checkVoluntaryState(where, f, seat);
  return f;
}
/** Ordinary fighters never keep a per-step root speed beyond this bound; a live flight carries its own plan-derived one. */
const ORDINARY_VELOCITY_BOUND = 20000;
/** Float dust of one serialized root coordinate or speed; the authored arc reproduces to well within it. */
const FLIGHT_DUST = 1e-6;
/**
 * The stored root corridor and per-step speed bound of one committed edge-return
 * flight (#896), derived from the plan the departure gate validated. The root rides
 * the authored arc — piecewise-linear between the launch root, the exit end past
 * the world edge, that end mirrored across the arena width and the landing — so its
 * extremes are those four corners. The stored speed is one fixed step of the arc:
 * the widest such step is the wrap itself, the span between the held exit end and
 * its mirror (the human path measures it from the wall the ordinary clamp held the
 * root at, the CPU path from the held root — both inside the same span), plus one
 * step of the reentry drift.
 */
function edgeReturnBounds(plan: { d: 1 | -1; x0: number; landing: number }): { xMin: number; xMax: number; velocityBound: number } {
  const exitEnd = edgeReturnExitEnd(plan.d);
  const wrapX = combatData.arena.width - exitEnd;
  const step = 1 / combatData.simulationHz;
  const drift = Math.abs(plan.landing - wrapX) * step / (EDGE_RETURN_REENTRY_END - EDGE_RETURN_HIDDEN_END);
  return {
    xMin: Math.min(plan.x0, exitEnd, wrapX, plan.landing) - FLIGHT_DUST,
    xMax: Math.max(plan.x0, exitEnd, wrapX, plan.landing) + FLIGHT_DUST,
    velocityBound: (Math.abs(wrapX - exitEnd) + drift) / step + FLIGHT_DUST,
  };
}
/** One dash in flight (#441): its elapsed time, the committed travel window and the direction it moves in. */
function parseDash(raw: unknown, s: Scope): NonNullable<Fighter['dash']> {
  const d = s.object(raw, 'dash'), inner = scope('Снимок: рывок');
  inner.keys(d, ['time', 'travel', 'direction']);
  const tuning = combatData.dash;
  const time = inner.num(d.time, 0, tuning.startup + 5, 'time');
  const travel = inner.num(d.travel, 1 / combatData.simulationHz, (tuning.maxGap + tuning.clearance) / tuning.speed + 1e-6, 'travel');
  return { time, travel, direction: inner.oneOf(d.direction, [1, -1] as const, 'direction') };
}
function parseTransfer(v: Data): Transfer {  const s = scope('Снимок: перелёт');
  s.keys(v, TRANSFER_FIELDS);
  const duration = s.num(v.duration, 1e-6, 5, 'duration');
  return {
    victim: s.oneOf(v.victim, ['player', 'worker'] as const, 'victim'), time: s.num(v.time, 0, duration, 'time'), duration,
    startX: s.num(v.startX, 215, 1385, 'startX'), startY: s.num(v.startY, 0, 1000, 'startY'), endX: s.num(v.endX, 350, 1250, 'endX'),
    peak: s.num(v.peak, 0, 1000, 'peak'), shift: s.num(v.shift, -1000, 1000, 'shift'),
  };
}
/** The getup: a policy without a state is a setting; a state must agree with the hero's reaction, height and the fight clock. */
function parseGetup(raw: unknown, fighter: SnapshotFighter, time: number): Getup {
  const s = scope('Снимок: подъём'), g = s.object(raw, 'подъём');
  s.keys(g, ['policy', 'state']);
  if (g.policy === null) {
    if (g.state !== null) throw new SnapshotError('Снимок: состояние подъёма без экспериментального правила.');
    return { policy: null, state: null };
  }
  const p = s.object(g.policy, 'policy');
  s.keys(p, ['window', 'max', 'getup']);
  const policy = {
    window: s.num(p.window, GETUP_POLICY_RANGE.window[0], GETUP_POLICY_RANGE.window[1], 'window'),
    max: s.num(p.max, GETUP_POLICY_RANGE.max[0], GETUP_POLICY_RANGE.max[1], 'max'),
    getup: s.num(p.getup, GETUP_POLICY_RANGE.getup[0], GETUP_POLICY_RANGE.getup[1], 'getup'),
  };
  if (g.state === null) return { policy, state: null };
  const t = s.object(g.state, 'state');
  s.keys(t, ['phase', 'armed', 'landing', 'deadline', 'progress']);
  const phase = s.oneOf(t.phase, GETUP_PHASES, 'phase');
  const armed = s.bool(t.armed, 'armed');
  const landing = s.nullable(t.landing, value => s.num(value, 0, 1e7, 'landing'));
  const deadline = s.nullable(t.deadline, value => s.num(value, 0, 1e7, 'deadline'));
  const progress = s.num(t.progress, 0, 1, 'progress');
  const grounded = landing !== null && landing <= time && fighter.y === 0;
  const consistent = fighter.reaction === (phase === 'getup' ? 'getup' : 'down') && (phase === 'airborne') === (fighter.y > 0)
    && (phase === 'airborne' ? landing === null && deadline === null && progress === 0
      : phase === 'down' ? grounded && deadline === null && progress === 0
        : phase === 'delay' ? grounded && armed && deadline !== null && deadline > time && progress === 0
          : grounded && progress < 1);
  if (!consistent) throw new SnapshotError('Снимок: состояние подъёма не соответствует Боксёру.');
  return { policy, state: { phase, armed, landing, deadline, progress } };
}
/** Landed kinds of the current hero series; an old file has no field and keeps only an unambiguous prefix. */
function parseSeries(value: unknown, action: SnapshotAction | null, where: Scope, allowed: readonly Attack[]): Attack[] {
  const chain = action?.chain ?? 0;
  if (value === undefined) {
    if (!action) return [];
    if (chain === 0) return startsRecipe([action.kind]) ? [action.kind] : [];
    const prefixes = combatData.commands.combo.recipes
      .filter(recipe => recipe.moves.length > chain && recipe.moves[chain] === action.kind)
      .map(recipe => recipe.moves.slice(0, chain + 1) as Attack[]);
    const first = prefixes[0];
    if (!first || prefixes.some(prefix => prefix.join('\u0000') !== first.join('\u0000'))) {
      throw new SnapshotError('Снимок: цепочка без поля «series» не восстановима.');
    }
    return first;
  }
  if (!Array.isArray(value) || value.length > combatData.commands.maxChain + 1) where.bad('series');
  const series = (value as unknown[]).map(kind => parseAttack(where, kind, allowed));
  if (series.length && !startsRecipe(series)) throw new SnapshotError('Снимок: серия не является началом известного рецепта.');
  if (!action) {
    if (series.length) throw new SnapshotError('Снимок: серия без действия Боксёра.');
    return series;
  }
  if (chain === 0) {
    if (series.length > 1 || series.length === 1 && series[0] !== action.kind) throw new SnapshotError('Снимок: серия не соответствует действию Боксёра.');
    return series;
  }
  if (series.length !== chain + 1 || series[chain] !== action.kind) throw new SnapshotError('Снимок: индекс звена серии не соответствует действию Боксёра.');
  return series;
}
function parseState(raw: unknown, profile: CelsSnapshot, match: MatchConfig, fighters: FighterRegistry): SnapshotState {
  const s = scope('Снимок'), v = s.object(raw, 'Снимок');
  s.keys(v, STATE_FIELDS);
  // The seats validate against the fighters the file names, not the legacy defaults:
  // the reference state supplies only match-independent bounds (the round seconds).
  const difficulty = s.oneOf(v.difficulty, DIFFICULTIES, 'difficulty');
  const time = s.num(v.time, 0, 1e7, 'time');
  const model = createFightState('street', true, match, fighters);
  const hero = seatContract(match.p1, fighters), dummy = seatContract(match.p2, fighters);
  const aimHoldMax = (seat: 'p1' | 'p2'): number => shotPressure(difficulty, match.controllers[seat] === 'ai').aimHold;
  const player = parseFighter('Снимок: Боксёр', s.object(v.player, 'Боксёр'), hero, profile, aimHoldMax('p1'));
  const worker = parseFighter('Снимок: Рабочий', s.object(v.worker, 'Рабочий'), dummy, profile, aimHoldMax('p2'));
  const transfer = v.transfer === null ? null : parseTransfer(s.object(v.transfer, 'перелёт'));
  const victim = transfer?.victim === 'player' ? player : transfer ? worker : null;
  if (victim && (victim.action !== null || victim.reaction !== 'down')) throw new SnapshotError('Снимок: состояние жертвы перелёта противоречит полёту.');
  const t = s.object(v.training, 'training');
  s.keys(t, ['dummy', 'firstHit', 'gap']);
  const training = { dummy: s.oneOf(t.dummy, DUMMIES, 'dummy'), firstHit: s.bool(t.firstHit, 'firstHit'), gap: s.bool(t.gap, 'gap') };
  if (training.gap && !training.firstHit) throw new SnapshotError('Снимок: разрыв серии без первого попадания.');
  const b = s.object(v.brain, 'brain');
  s.keys(b, BRAIN_FIELDS);
  const brainHistory = parseHitHistory(b.history, s);
  const brain = {
    timer: s.num(b.timer, -1e4, 1e4, 'timer'), decisions: s.int(b.decisions, 0, 1e9, 'decisions'), intent: s.oneOf(b.intent, INTENTS, 'intent'),
    defendUntil: s.num(b.defendUntil, 0, 1e8, 'defendUntil'), counter: s.bool(b.counter, 'counter'), stage: s.oneOf(b.stage, [1, 2, 3] as const, 'stage'),
    stageTime: s.num(b.stageTime, 0, 1, 'stageTime'), pressure: s.num(b.pressure, 0, 2, 'pressure'), crouching: s.num(b.crouching, 0, 2, 'crouching'),
    waiting: s.num(b.waiting, 0, 2, 'waiting'), observedCrouch: s.bool(b.observedCrouch, 'observedCrouch'), observedClosing: s.bool(b.observedClosing, 'observedClosing'),
    observedIdle: s.bool(b.observedIdle, 'observedIdle'),
    observedRetreat: b.observedRetreat === undefined ? false : s.bool(b.observedRetreat, 'observedRetreat'),
    response: s.nullable(b.response, value => s.oneOf(value, RESPONSES, 'response')),
    // The observed attack is whatever the opposing seat really ran (#410 probe): any catalog move, not only the legacy boxer's.
    low: s.bool(b.low, 'low'), observedAttack: s.nullable(b.observedAttack, value => parseAttack(s, value, (Object.keys(moves) as Attack[]))),
    observedDistance: s.num(b.observedDistance, 0, 1170, 'observedDistance'), recovering: s.bool(b.recovering, 'recovering'),
    // Files written before #412 carry no observed outcome: it loads as "nothing connected".
    observedOutcome: b.observedOutcome === undefined ? null : s.nullable(b.observedOutcome, value => s.oneOf(value, ['hit', 'block'] as const, 'observedOutcome')),
    // Files written before #446 carry no observed execution id: it loads unknown, so an armed
    // window can only be answered by a fresh observation.
    observedExec: b.observedExec === undefined ? null : s.nullable(b.observedExec, value => s.int(value, 1, 1e9, 'observedExec')),
    // Files written before #428 carry no whiff-punish deadline: it loads disarmed until the next observation.
    punishUntil: b.punishUntil === undefined ? 0 : s.num(b.punishUntil, 0, 1e8, 'punishUntil'),
    // Files written before #53 carry no adaptation memory: they load with both streaks empty.
    jabStreak: b.jabStreak === undefined ? 0 : s.int(b.jabStreak, 0, 99, 'jabStreak'),
    recoverStreak: b.recoverStreak === undefined ? 0 : s.int(b.recoverStreak, 0, 99, 'recoverStreak'),
    // Files written before the sliding-thrust policy carry no repeat clock.
    thrustCooldown: b.thrustCooldown === undefined ? 0 : s.num(b.thrustCooldown, 0, 30, 'thrustCooldown'),
    retreatMemory: b.retreatMemory === undefined ? 0 : s.num(b.retreatMemory, 0, 2, 'retreatMemory'),
    // Files written before #261 carry no dirt-flick policy state: it loads fresh.
    dirt: parseDirtMemory(b.dirt, s),
    // Files written before #407 carry no hit-history memory: it loads empty.
    history: brainHistory,
    prepared: b.prepared === undefined ? null : s.nullable(b.prepared, value => parsePreparedDefense(value, s)),
    hitSeq: b.hitSeq === undefined ? Math.max(0, ...brainHistory.map(r => r.application)) : s.int(b.hitSeq, 0, 1e9, 'hitSeq'),
    // Files written before #441 carry no escape memory: it loads unpinned and without an attempt.
    dash: b.dash === undefined ? initialDashMemory() : parseDashMemory(b.dash, s),
  };
  if (brain.hitSeq < Math.max(0, ...brain.history.map(r => r.application))) s.bad('hitSeq');
  // The execution counter (#410) never runs behind an id the moment still carries.
  // The observed execution is one of those ids after the action that wore it has left
  // the seats and the hit history (#773): a missing counter derives from that mark, and
  // an explicit counter below it is rejected before the snapshot is applied. A file
  // written before #410 has no counter and derives it from whatever it still carries;
  // a file written before #446 has no observed execution, so that id does not raise the mark.
  const issued = Math.max(0, player.action?.exec ?? 0, worker.action?.exec ?? 0, brain.observedExec ?? 0, ...brainHistory.map(r => r.exec ?? 0));
  const actionSeq = v.actionSeq === undefined ? issued : s.int(v.actionSeq, issued, 1e9, 'actionSeq');
  // Files written before #461 carry no leftover-overlap marker: the pair loads as already apart.
  const dashResidual = v.dashResidual === undefined ? false : s.bool(v.dashResidual, 'dashResidual');
  const umbrellaParsed = parseUmbrella(v.umbrella);
  return {
    difficulty, time, remaining: s.num(v.remaining, 0, model.remaining, 'remaining'),
    hitstop: s.num(v.hitstop, 0, 5, 'hitstop'), aiWait: s.num(v.aiWait, -1e6, 1e6, 'aiWait'), aiTurn: s.int(v.aiTurn, 0, 1e9, 'aiTurn'),
    combo: s.int(v.combo, 0, 1e9, 'combo'), comboTime: s.num(v.comboTime, 0, 1.05, 'comboTime'),
    // Files written before #183 carry no series damage or link pause: they load with zero.
    comboDamage: v.comboDamage === undefined ? 0 : s.num(v.comboDamage, 0, worker.maxHp, 'comboDamage'),
    linkDelay: v.linkDelay === undefined ? 0 : s.num(v.linkDelay, 0, 2, 'linkDelay'),
    series: parseSeries(v.series, player.action, s, hero.attacks),
    hits: s.int(v.hits, 0, 1e9, 'hits'), blocked: s.int(v.blocked, 0, 1e9, 'blocked'),
    lightHand: s.oneOf(v.lightHand, HANDS.lightHand, 'lightHand'), heavyHand: s.oneOf(v.heavyHand, HANDS.heavyHand, 'heavyHand'), comboActive: s.bool(v.comboActive, 'comboActive'),
    // Files written before #52 carry no getup field: they load as the pre-#143 wake-up.
    training, brain, player, worker, transfer, getup: v.getup === undefined ? { policy: null, state: null } : parseGetup(v.getup, player, time),
    // Files written before #249 carry no seat-p2 field: the AI worker's bookkeeping loads zeroed.
    p2: v.p2 === undefined ? undefined : parseSeatRuntime(s.object(v.p2, 'p2'), worker.maxHp, worker, time),
    // Files written before #259 carry no dirt-clod field: the clods and face stun load empty.
    dirtFlick: parseDirtFlick(v.dirtFlick),
    // Files written before the Ticket No. 111 (#1036) carry no ticket field: no window and no flight are live.
    ticket: parseTicket(v.ticket),
    // Files written before the Queue Starts Here (#1037) carry no queue field: no window and no barrier are live.
    queue: parseQueue(v.queue, { player: hero, worker: dummy }),
    // Files written before Grandma's Umbrella Pop (#1139) carry no umbrella field: both slots load held.
    umbrella: umbrellaParsed,
    // Files written before Grandma's Umbrella Flight (#1143) carry no live flight record.
    umbrellaFlight: parseUmbrellaFlight(v.umbrellaFlight, { player: hero, worker: dummy }, player, worker),
    // Files written before Grandma's Umbrella Boomerang (#1141) carry no live route.
    umbrellaBoomerang: parseUmbrellaBoomerang(v.umbrellaBoomerang, { player: hero, worker: dummy }, umbrellaParsed),
    hotSet: parseHotSet(v.hotSet, { player: hero, worker: dummy }),
    // Files written before Grandma's Trolley Ride (#1137) carry no trolley field: both slots load ready.
    trolley: parseTrolley(v.trolley, { player: hero, worker: dummy }),
    // Stool Backflip stools (#1142): placed pre-launch and flying stools carry their exact owner and execution.
    stool: parseStool(v.stool, { player: hero, worker: dummy }, player, worker),
    banditWave: parseBanditWave(v.banditWave, { player: hero, worker: dummy }),
    banditTile: parseBanditTile(v.banditTile, { player: hero, worker: dummy }),
    sideThrow: parseSideThrow(v.sideThrow, player, worker, time),
    backToMark: parseBackToMark(v.backToMark, player, worker, time),
    lastDance: parseLastDance(v.lastDance, player, worker, time),
    banditNineCan: parseBanditNineCan(v.banditNineCan, player, worker),
    // Files written before the shot (#520) carry no shot field: the magazines load full and unarmed.
    // A window that still names a live aim must match that execution; a released aim cannot rearm (#721).
    shot: bindShotWindows(player, worker, hero, dummy, parseShot(v.shot, { player: hero, worker: dummy })),
    // Files written before Case Closed (#733) carry no folder field: no window and no pass are live.
    folder: parseFolder(v.folder, { player: hero, worker: dummy }),
    // Files written before the brick toss (#891) carry no field: no window and no flight are live.
    brickToss: parseBrick(v.brickToss, { player: hero, worker: dummy }),
    // Files written before the scream (#970) carry no field: no released wave is live.
    scream: parseScream(v.scream, { player: hero, worker: dummy }),
    // Files written before the dog (#568) carry no field: no dog is live.
    dogSummon: parseDogSummon(v.dogSummon, { player: hero, worker: dummy }, owner =>
      dogCallTiming(difficulty, match.controllers[owner === 'player' ? 'p1' : 'p2'] === 'ai')),
    // Files written before #641 carry no cooldown field: every seat loads ready.
    cooldowns: parseCooldowns(v.cooldowns),
    // Files written before the defender-side budget (#818) carry no sequence: the p1 seat loads fresh.
    sequence: v.sequence === undefined ? undefined : parseSequence(s.object(v.sequence, 'sequence'), 'sequence'),
    // Files written before #906 carry no Animator repeat-guard memory: both seats load without a guard.
    animator: parseAnimatorMemory(v.animator, time),
    tactics: parseTactics(v.tactics, time),
    // Files written before #949 carry no Slider policy memory: both seats load empty.
    slider: parseSliderMemory(v.slider),
    // Files written before #1050 carry no Bandit policy memory: both seats load empty.
    bandit: parseBanditMemory(v.bandit),
    // Files written before #1026 carry no Grandma policy memory: both seats load empty.
    grandma: parseGrandmaMemory(v.grandma),
    // Files written before #1091 carry no Angelika policy memory: both seats load empty.
    angelika: parseAngelikaMemory(v.angelika, time),
    // Files written before #975 carry no Hair Whirl field: no grab is live.
    hairWhirl: parseHairWhirl(v.hairWhirl),
    actionSeq, dashResidual,
  };
}
function parseSideThrow(raw: unknown, player: SnapshotFighter, worker: SnapshotFighter, time: number): Fight['sideThrow'] {
  if (raw === undefined) return initialSideThrowState();
  const s = scope('Снимок: бросок в сторону'), v = s.object(raw, 'sideThrow');
  s.keys(v, ['live']);
  if (v.live === null) return { live: null };
  const liveRaw = s.object(v.live, 'live');
  s.keys(liveRaw, ['owner', 'target', 'exec', 'released', 'facing', 'swap', 'landingX']);
  const owner = s.oneOf(liveRaw.owner, ['player', 'worker'] as const, 'owner');
  const target = s.oneOf(liveRaw.target, ['player', 'worker'] as const, 'target');
  if (owner === target) s.bad('target');
  const exec = s.int(liveRaw.exec, 0, 1e9, 'exec');
  const released = s.bool(liveRaw.released, 'released');
  const facing = s.oneOf(liveRaw.facing, [1, -1] as const, 'facing');
  const swap = s.bool(liveRaw.swap, 'swap');
  const landingX = s.num(liveRaw.landingX, 350, 1250, 'landingX');
  const ownerFighter = owner === 'player' ? player : worker;
  const targetFighter = target === 'player' ? player : worker;
  const action = ownerFighter.action;
  if (!action || action.kind !== 'banditSideThrow' || (action.exec ?? 0) !== exec) {
    s.bad('exec');
    return initialSideThrowState();
  }
  const releaseTime = 0.45, landingTime = 0.64;
  if (released ? action.time < releaseTime - 1e-6 : action.time >= releaseTime + 1e-6) s.bad('released');
  if (released && action.time >= landingTime + 1e-6) s.bad('released');
  if (swap && Math.abs(landingX - (ownerFighter.x - facing * 200)) > 1e-3) s.bad('swap');
  if (!released && (targetFighter.reaction !== 'heavy' || targetFighter.action !== null)) s.bad('target');
  if (time < 0) s.bad('time');
  return { live: { owner, target, exec, released, facing, swap, landingX } };
}
function parseHairWhirl(raw: unknown): Fight['hairWhirl'] {
  if (raw === undefined) return initialHairWhirlState();
  const s = scope('Снимок: захват волос'), v = s.object(raw, 'hairWhirl');
  s.keys(v, ['live', 'locked']);
  const lockedRaw = s.object(v.locked, 'locked');
  s.keys(lockedRaw, ['player', 'worker']);
  const locked = { player: s.bool(lockedRaw.player, 'player'), worker: s.bool(lockedRaw.worker, 'worker') };
  if (v.live === null) return { live: null, locked };
  const liveRaw = s.object(v.live, 'live');
  s.keys(liveRaw, ['owner', 'target', 'phase', 'time', 'pullFrom', 'pullTo', 'facing']);
  const owner = s.oneOf(liveRaw.owner, ['player', 'worker'] as const, 'owner');
  const target = s.oneOf(liveRaw.target, ['player', 'worker'] as const, 'target');
  if (owner === target) s.bad('target');
  return {
    live: {
      owner, target,
      phase: s.oneOf(liveRaw.phase, ['pull', 'spin'] as const, 'phase'),
      time: s.num(liveRaw.time, 0, 5, 'time'),
      pullFrom: s.num(liveRaw.pullFrom, combatData.arena.minX, combatData.arena.maxX, 'pullFrom'),
      pullTo: s.num(liveRaw.pullTo, combatData.arena.minX, combatData.arena.maxX, 'pullTo'),
      facing: s.oneOf(liveRaw.facing, [1, -1] as const, 'facing'),
    },
    locked,
  };
}
function parseTactics(raw: unknown, time: number): Fight['tactics'] {
  if (raw === undefined) return initialTactics();
  const s = scope('Снимок: тактика'), pair = s.object(raw, 'tactics');
  s.keys(pair, ['p1', 'p2']);
  const seat = (id: 'p1' | 'p2') => {
    const m = s.object(pair[id], id);
    s.keys(m, ['plan', 'turn', 'live', 'last', 'resetUntil', 'incoming', 'family', 'low', 'streak', 'expires', 'guardUntil', 'replyUntil']);
    return {
      plan: s.int(m.plan, 0, 5, 'plan'),
      turn: s.int(m.turn, 0, 1e9, 'turn'),
      live: s.int(m.live, 0, 1e9, 'live'),
      last: s.nullable(m.last, value => s.oneOf(value, ATTACK_IDS, 'last')),
      resetUntil: s.num(m.resetUntil, 0, time + .6, 'resetUntil'),
      incoming: s.int(m.incoming, 0, 1e9, 'incoming'),
      family: s.nullable(m.family, value => s.oneOf(value, ATTACK_IDS, 'family')),
      low: s.bool(m.low, 'low'),
      streak: s.int(m.streak, 0, 8, 'streak'),
      expires: s.num(m.expires, 0, time + 1.65, 'expires'),
      guardUntil: s.num(m.guardUntil, 0, time + .85, 'guardUntil'),
      replyUntil: s.num(m.replyUntil, 0, time + .46, 'replyUntil'),
    };
  };
  return { p1: seat('p1'), p2: seat('p2') };
}
function parseSliderMemory(raw: unknown): Fight['slider'] {
  if (raw === undefined) return initialSliderMemory();
  const s = scope('Снимок: память Слайдера'), a = s.object(raw, 'slider');
  s.keys(a, ['p1', 'p2']);
  const seat = (value: unknown, name: string): SliderPolicyMemory => {
    const m = s.object(value, name);
    s.keys(m, ['attackPause', 'burstUsed', 'confirmedHits', 'guardedStreak', 'liveExec', 'liveChain', 'countedExec', 'lastKind', 'lastResult', 'encorePause', 'slidePause', 'slideCrossed', 'screamPause', 'whirlPause', 'plungePause', 'windmillPause']);
    return {
      attackPause: s.num(m.attackPause, 0, 10, 'attackPause'),
      burstUsed: s.int(m.burstUsed, 0, 64, 'burstUsed'),
      confirmedHits: s.int(m.confirmedHits, 0, 1e9, 'confirmedHits'),
      guardedStreak: s.int(m.guardedStreak, 0, 64, 'guardedStreak'),
      liveExec: s.int(m.liveExec, 0, 1e9, 'liveExec'),
      liveChain: s.int(m.liveChain, 0, 8, 'liveChain'),
      countedExec: s.int(m.countedExec, 0, 1e9, 'countedExec'),
      lastKind: s.nullable(m.lastKind, value => s.oneOf(value, ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderKneeSlide', 'sliderScream', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill'] as const, 'lastKind')),
      lastResult: s.nullable(m.lastResult, value => s.oneOf(value, ['hit', 'block', 'whiff'] as const, 'lastResult')),
      // Files written before #962 carry no Encore reuse pause: the seat loads without one.
      encorePause: m.encorePause === undefined ? 0 : s.num(m.encorePause, 0, 10, 'encorePause'),
      // Files written before #974 carry no Underfoot reuse pause: the seat loads without one.
      slidePause: m.slidePause === undefined ? 0 : s.num(m.slidePause, 0, 10, 'slidePause'),
      // Files written before #974 carry no crossover flag: the seat loads without a pending return.
      slideCrossed: m.slideCrossed === undefined ? false : s.bool(m.slideCrossed, 'slideCrossed'),
      // Files written before #971 carry no scream reuse pause: the seat loads without one.
      screamPause: m.screamPause === undefined ? 0 : s.num(m.screamPause, 0, 10, 'screamPause'),
      // Files written before #976 carry no Hair Whirl reuse pause: the seat loads without one.
      whirlPause: m.whirlPause === undefined ? 0 : s.num(m.whirlPause, 0, 10, 'whirlPause'),
      // Files written before #980 carry no Double Plunge reuse pause: the seat loads without one.
      plungePause: m.plungePause === undefined ? 0 : s.num(m.plungePause, 0, 10, 'plungePause'),
      // Files written before #978 carry no Mane Windmill reuse pause: the seat loads without one.
      windmillPause: m.windmillPause === undefined ? 0 : s.num(m.windmillPause, 0, 10, 'windmillPause'),
    };
  };
  return { p1: seat(a.p1, 'p1'), p2: seat(a.p2, 'p2') };
}
function parseBanditMemory(raw: unknown): Fight['bandit'] {
  if (raw === undefined) return initialBanditMemory();
  const s = scope('Снимок: память Бандита'), a = s.object(raw, 'bandit');
  s.keys(a, ['p1', 'p2']);
  const seat = (value: unknown, name: string): BanditPolicyMemory => {
    const m = s.object(value, name);
    s.keys(m, ['duckCounter', 'duckResponse', 'attackPause', 'burstUsed', 'guardedStreak', 'liveExec', 'lastKind', 'lastResult', 'heavyPause', 'sweepPause', 'shovePause', 'shoveResponse', 'crowdTime', 'lightPresses', 'lightExchange', 'lastLightExec', 'headlongPause', 'headlongResponse', 'retreatTime', 'wavePause', 'waveResponse', 'waveStandoff', 'waveDefeats', 'waveThink', 'skyPause', 'skyResponse', 'skyLull', 'skyStill', 'skyDefeats', 'skyThink', 'tumblePause', 'tumbleResponse', 'tumbleValue', 'tumbleThink', 'tumbleDefeats', 'approachPause', 'approachUses', 'tilePause', 'tileResponse', 'tileStandoff', 'tileDefeats', 'tileThink', 'canStandoff', 'canThink', 'canResponse', 'throwPause', 'throwResponse', 'throwRead', 'throwThink', 'throwDefeats', 'throwSeenAction', 'specialUses', 'specialResponse', 'jumpReads', 'jumpWindow', 'jumpAirborne', 'seed', 'rngState']);
    return {
      duckCounter: m.duckCounter === undefined ? 0 : s.num(m.duckCounter, 0, 10, 'duckCounter'),
      duckResponse: m.duckResponse === undefined ? 0 : s.num(m.duckResponse, 0, 10, 'duckResponse'),
      attackPause: s.num(m.attackPause, 0, 10, 'attackPause'),
      burstUsed: s.int(m.burstUsed, 0, 64, 'burstUsed'),
      guardedStreak: s.int(m.guardedStreak, 0, 64, 'guardedStreak'),
      liveExec: s.int(m.liveExec, 0, 1e9, 'liveExec'),
      lastKind: s.nullable(m.lastKind, value => s.oneOf(value, ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'] as const, 'lastKind')),
      lastResult: s.nullable(m.lastResult, value => s.oneOf(value, ['hit', 'block', 'whiff'] as const, 'lastResult')),
      heavyPause: s.num(m.heavyPause, 0, 10, 'heavyPause'),
      sweepPause: s.num(m.sweepPause, 0, 10, 'sweepPause'),
      shovePause: s.num(m.shovePause, 0, 10, 'shovePause'),
      shoveResponse: s.num(m.shoveResponse, 0, 10, 'shoveResponse'),
      crowdTime: s.num(m.crowdTime, 0, 10, 'crowdTime'),
      lightPresses: s.int(m.lightPresses, 0, 64, 'lightPresses'),
      lightExchange: s.num(m.lightExchange, 0, 10, 'lightExchange'),
      lastLightExec: s.int(m.lastLightExec, 0, 1e9, 'lastLightExec'),
      headlongPause: s.num(m.headlongPause, 0, 10, 'headlongPause'),
      headlongResponse: s.num(m.headlongResponse, 0, 10, 'headlongResponse'),
      retreatTime: s.num(m.retreatTime, 0, 10, 'retreatTime'),
      wavePause: m.wavePause === undefined ? 0 : s.num(m.wavePause, 0, 10, 'wavePause'),
      waveResponse: m.waveResponse === undefined ? 0 : s.num(m.waveResponse, 0, 10, 'waveResponse'),
      waveStandoff: m.waveStandoff === undefined ? 0 : s.num(m.waveStandoff, 0, 10, 'waveStandoff'),
      waveDefeats: m.waveDefeats === undefined ? 0 : s.int(m.waveDefeats, 0, 64, 'waveDefeats'),
      waveThink: m.waveThink === undefined ? 0 : s.num(m.waveThink, 0, 10, 'waveThink'),
      skyPause: m.skyPause === undefined ? 0 : s.num(m.skyPause, 0, 10, 'skyPause'),
      skyResponse: m.skyResponse === undefined ? 0 : s.num(m.skyResponse, 0, 10, 'skyResponse'),
      skyLull: m.skyLull === undefined ? 0 : s.num(m.skyLull, 0, 10, 'skyLull'),
      skyStill: m.skyStill === undefined ? 0 : s.num(m.skyStill, 0, 10, 'skyStill'),
      skyDefeats: m.skyDefeats === undefined ? 0 : s.int(m.skyDefeats, 0, 64, 'skyDefeats'),
      skyThink: m.skyThink === undefined ? 0 : s.num(m.skyThink, 0, 10, 'skyThink'),
      tumblePause: m.tumblePause === undefined ? 0 : s.num(m.tumblePause, 0, 10, 'tumblePause'),
      tumbleResponse: m.tumbleResponse === undefined ? 0 : s.num(m.tumbleResponse, 0, 10, 'tumbleResponse'),
      tumbleValue: m.tumbleValue === undefined ? 0 : s.num(m.tumbleValue, 0, 10, 'tumbleValue'),
      tumbleThink: m.tumbleThink === undefined ? 0 : s.num(m.tumbleThink, 0, 10, 'tumbleThink'),
      tumbleDefeats: m.tumbleDefeats === undefined ? 0 : s.int(m.tumbleDefeats, 0, 64, 'tumbleDefeats'),
      approachPause: m.approachPause === undefined ? 0 : s.num(m.approachPause, 0, 10, 'approachPause'),
      approachUses: m.approachUses === undefined ? 0 : s.int(m.approachUses, 0, 64, 'approachUses'),
      tilePause: m.tilePause === undefined ? 0 : s.num(m.tilePause, 0, 10, 'tilePause'),
      tileResponse: m.tileResponse === undefined ? 0 : s.num(m.tileResponse, 0, 10, 'tileResponse'),
      tileStandoff: m.tileStandoff === undefined ? 0 : s.num(m.tileStandoff, 0, 10, 'tileStandoff'),
      tileDefeats: m.tileDefeats === undefined ? 0 : s.int(m.tileDefeats, 0, 64, 'tileDefeats'),
      tileThink: m.tileThink === undefined ? 0 : s.num(m.tileThink, 0, 10, 'tileThink'),
      canStandoff: m.canStandoff === undefined ? 0 : s.num(m.canStandoff, 0, 10, 'canStandoff'),
      canThink: m.canThink === undefined ? 0 : s.num(m.canThink, 0, 10, 'canThink'),
      canResponse: m.canResponse === undefined ? 0 : s.num(m.canResponse, 0, 10, 'canResponse'),
      throwPause: m.throwPause === undefined ? 0 : s.num(m.throwPause, 0, 10, 'throwPause'),
      throwResponse: m.throwResponse === undefined ? 0 : s.num(m.throwResponse, 0, 10, 'throwResponse'),
      throwRead: m.throwRead === undefined ? 0 : s.num(m.throwRead, 0, 10, 'throwRead'),
      throwThink: m.throwThink === undefined ? 0 : s.num(m.throwThink, 0, 10, 'throwThink'),
      throwDefeats: m.throwDefeats === undefined ? 0 : s.int(m.throwDefeats, 0, 64, 'throwDefeats'),
      throwSeenAction: m.throwSeenAction === undefined ? false : s.bool(m.throwSeenAction, 'throwSeenAction'),
      specialUses: m.specialUses === undefined ? 0 : s.int(m.specialUses, 0, 64, 'specialUses'),
      specialResponse: m.specialResponse === undefined ? 0 : s.num(m.specialResponse, 0, 10, 'specialResponse'),
      jumpReads: m.jumpReads === undefined ? 0 : s.int(m.jumpReads, 0, 64, 'jumpReads'),
      jumpWindow: m.jumpWindow === undefined ? 0 : s.num(m.jumpWindow, 0, 10, 'jumpWindow'),
      jumpAirborne: m.jumpAirborne === undefined ? false : s.bool(m.jumpAirborne, 'jumpAirborne'),
      seed: s.int(m.seed, 0, 0xffffffff, 'seed'),
      rngState: s.int(m.rngState, 0, 0xffffffff, 'rngState'),
    };
  };
  return { p1: seat(a.p1, 'p1'), p2: seat(a.p2, 'p2') };
}
function parseGrandmaMemory(raw: unknown): Fight['grandma'] {
  if (raw === undefined) return initialGrandmaMemory();
  const s = scope('Снимок: память Бабки'), a = s.object(raw, 'grandma');
  s.keys(a, ['p1', 'p2']);
  const seat = (value: unknown, name: string): GrandmaPolicyMemory => {
    const m = s.object(value, name);
    s.keys(m, ['attackPause', 'burstUsed', 'guardedStreak', 'liveExec', 'lastKind', 'lastResult', 'heavyPause', 'sweepPause', 'specialPause', 'seed', 'rngState']);
    return {
      attackPause: s.num(m.attackPause, 0, 10, 'attackPause'),
      burstUsed: s.int(m.burstUsed, 0, 64, 'burstUsed'),
      guardedStreak: s.int(m.guardedStreak, 0, 64, 'guardedStreak'),
      liveExec: s.int(m.liveExec, 0, 1e9, 'liveExec'),
      lastKind: s.nullable(m.lastKind, value => s.oneOf(value, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaLowSweep', 'grandmaTicket', 'grandmaQueue', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'] as const, 'lastKind')),
      lastResult: s.nullable(m.lastResult, value => s.oneOf(value, ['hit', 'block', 'whiff'] as const, 'lastResult')),
      heavyPause: s.num(m.heavyPause, 0, 10, 'heavyPause'),
      sweepPause: s.num(m.sweepPause, 0, 10, 'sweepPause'),
      specialPause: s.num(m.specialPause, 0, 10, 'specialPause'),
      seed: s.int(m.seed, 0, 0xffffffff, 'seed'),
      rngState: s.int(m.rngState, 0, 0xffffffff, 'rngState'),
    };
  };
  return { p1: seat(a.p1, 'p1'), p2: seat(a.p2, 'p2') };
}
function parseBackToMark(raw: unknown, player: SnapshotFighter, worker: SnapshotFighter, time: number): Fight['backToMark'] {
  if (raw === undefined) return initialBackToMarkState();
  const s = scope('Снимок: на своё место'), v = s.object(raw, 'backToMark');
  s.keys(v, ['live']);
  if (v.live === null) return { live: null };
  const liveRaw = s.object(v.live, 'live');
  s.keys(liveRaw, ['owner', 'target', 'exec', 'released', 'facing', 'swap', 'catchX', 'releaseX']);
  const owner = s.oneOf(liveRaw.owner, ['player', 'worker'] as const, 'owner');
  const target = s.oneOf(liveRaw.target, ['player', 'worker'] as const, 'target');
  if (owner === target) s.bad('target');
  const exec = s.int(liveRaw.exec, 0, 1e9, 'exec');
  const released = s.bool(liveRaw.released, 'released');
  const facing = s.oneOf(liveRaw.facing, [1, -1] as const, 'facing');
  const swap = s.bool(liveRaw.swap, 'swap');
  const catchX = s.num(liveRaw.catchX, combatData.arena.minX, combatData.arena.maxX, 'catchX');
  const releaseX = s.num(liveRaw.releaseX, combatData.arena.minX, combatData.arena.maxX, 'releaseX');
  const ownerFighter = owner === 'player' ? player : worker;
  const targetFighter = target === 'player' ? player : worker;
  const action = ownerFighter.action;
  if (!action || action.kind !== 'angelikaBackToMark' || (action.exec ?? 0) !== exec) {
    s.bad('exec');
    return initialBackToMarkState();
  }
  const releaseTime = 0.74, recoveryTime = 1.04;
  if (released ? action.time < releaseTime - 1e-6 || action.time >= recoveryTime + 1e-6 : action.time >= releaseTime + 1e-6) s.bad('released');
  if (!released && (targetFighter.reaction !== 'heavy' || targetFighter.action !== null)) s.bad('target');
  if (time < 0) s.bad('time');
  return { live: { owner, target, exec, released, facing, swap, catchX, releaseX } };
}
function parseLastDance(raw: unknown, player: SnapshotFighter, worker: SnapshotFighter, time: number): Fight['lastDance'] {
  if (raw === undefined) return initialLastDanceState();
  const s = scope('Снимок: последний танец'), v = s.object(raw, 'lastDance');
  s.keys(v, ['live']);
  if (v.live === null) return { live: null };
  const liveRaw = s.object(v.live, 'live');
  s.keys(liveRaw, ['owner', 'target', 'exec', 'stage', 'facing', 'catchX', 'ankleDx', 'ankleHeight']);
  const owner = s.oneOf(liveRaw.owner, ['player', 'worker'] as const, 'owner');
  const target = s.oneOf(liveRaw.target, ['player', 'worker'] as const, 'target');
  if (owner === target) s.bad('target');
  const exec = s.int(liveRaw.exec, 0, 1e9, 'exec');
  const stage = s.oneOf(liveRaw.stage, ['latched', 'tugging', 'released'] as const, 'stage');
  const facing = s.oneOf(liveRaw.facing, [1, -1] as const, 'facing');
  const catchX = s.num(liveRaw.catchX, combatData.arena.minX, combatData.arena.maxX, 'catchX');
  const ankleDx = s.num(liveRaw.ankleDx, 0, 400, 'ankleDx');
  const ankleHeight = s.num(liveRaw.ankleHeight, 0, 400, 'ankleHeight');
  const ownerFighter = owner === 'player' ? player : worker;
  const targetFighter = target === 'player' ? player : worker;
  const action = ownerFighter.action;
  if (!action || action.kind !== 'angelikaLastDance' || (action.exec ?? 0) !== exec) {
    s.bad('exec');
    return initialLastDanceState();
  }
  const bnd = lastDanceBoundaries();
  if (stage === 'released' ? action.time < bnd.release - 1e-6 : action.time >= bnd.release + 1e-6) s.bad('stage');
  if (stage !== 'released' && (targetFighter.reaction !== 'heavy' || targetFighter.action !== null)) s.bad('target');
  if (time < 0) s.bad('time');
  return { live: { owner, target, exec, stage, facing, catchX, ankleDx, ankleHeight } };
}
function parseAngelikaMemory(raw: unknown, time: number): Fight['angelika'] {
  if (raw === undefined) return initialAngelikaMemory();
  const s = scope('Снимок: память Анжелики'), a = s.object(raw, 'angelika');
  s.keys(a, ['p1', 'p2']);
  const seat = (value: unknown, name: string): AngelikaPolicyMemory => {
    const m = s.object(value, name);
    s.keys(m, ['attackPause', 'burstUsed', 'guardedStreak', 'liveExec', 'lastKind', 'lastResult', 'heavyPause', 'sweepPause', 'hotSetPause', 'hotSetResponse', 'hotSetDefeats', 'shooStreak', 'seed', 'rngState', 'threatExec', 'threatLevel', 'threatSince', 'threatDecided', 'threatRespond', 'cueDecisions', 'markPause', 'markGuardTime', 'lastDancePause', 'lastDanceRead', 'markUses', 'markLastAt', 'markExec', 'markCaught', 'startAgainPause', 'startAgainResponse', 'rushCount', 'rushWindow', 'rushReleaseLeft', 'approachTime', 'approachLullLeft', 'starlightPause', 'starlightUses']);
    const threatExec = s.int(m.threatExec, 0, 1e9, 'threatExec');
    const threatLevel = s.nullable(m.threatLevel, value => s.oneOf(value, ['high', 'mid', 'low', 'overhead'] as const, 'threatLevel'));
    const threatSince = s.num(m.threatSince, 0, time, 'threatSince');
    const threatDecided = s.bool(m.threatDecided, 'threatDecided');
    const threatRespond = s.bool(m.threatRespond, 'threatRespond');
    if (threatRespond && !threatDecided) s.bad('threatRespond');
    if (threatExec === 0 && (threatLevel !== null || threatSince !== 0 || threatDecided || threatRespond)) s.bad('threatExec');
    if (threatExec !== 0 && threatLevel === null) s.bad('threatLevel');
    return {
      attackPause: s.num(m.attackPause, 0, 10, 'attackPause'),
      burstUsed: s.int(m.burstUsed, 0, 64, 'burstUsed'),
      guardedStreak: s.int(m.guardedStreak, 0, 64, 'guardedStreak'),
      liveExec: s.int(m.liveExec, 0, 1e9, 'liveExec'),
      lastKind: s.nullable(m.lastKind, value => s.oneOf(value, ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaShoulderBump', 'angelikaToeNudge', 'angelikaRehearsalKick', 'angelikaCrouchShoo', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'] as const, 'lastKind')),
      lastResult: s.nullable(m.lastResult, value => s.oneOf(value, ['hit', 'block', 'whiff'] as const, 'lastResult')),
      heavyPause: s.num(m.heavyPause, 0, 10, 'heavyPause'),
      sweepPause: s.num(m.sweepPause, 0, 10, 'sweepPause'),
      hotSetPause: s.num(m.hotSetPause, 0, 10, 'hotSetPause'),
      hotSetResponse: s.num(m.hotSetResponse, 0, 10, 'hotSetResponse'),
      hotSetDefeats: s.int(m.hotSetDefeats, 0, 64, 'hotSetDefeats'),
      shooStreak: s.int(m.shooStreak, 0, 64, 'shooStreak'),
      seed: s.int(m.seed, 0, 0xffffffff, 'seed'),
      rngState: s.int(m.rngState, 0, 0xffffffff, 'rngState'),
      threatExec, threatLevel, threatSince, threatDecided, threatRespond,
      cueDecisions: s.int(m.cueDecisions, 0, 1e6, 'cueDecisions'),
      // Moments recorded before Back to Your Mark (#1178) carry no special memory.
      markPause: m.markPause === undefined ? 0 : s.num(m.markPause, 0, 10, 'markPause'),
      markGuardTime: m.markGuardTime === undefined ? 0 : s.num(m.markGuardTime, 0, 60, 'markGuardTime'),
      lastDancePause: m.lastDancePause === undefined ? 0 : s.num(m.lastDancePause, 0, 30, 'lastDancePause'),
      lastDanceRead: m.lastDanceRead === undefined ? 0 : s.num(m.lastDanceRead, 0, 10, 'lastDanceRead'),
      markUses: m.markUses === undefined ? 0 : s.int(m.markUses, 0, 64, 'markUses'),
      markLastAt: m.markLastAt === undefined ? -1 : s.num(m.markLastAt, -1, time, 'markLastAt'),
      markExec: m.markExec === undefined ? 0 : s.int(m.markExec, 0, 1e9, 'markExec'),
      markCaught: m.markCaught === undefined ? null : (m.markCaught === null ? null : s.bool(m.markCaught, 'markCaught')),
      startAgainPause: s.num(m.startAgainPause, 0, 10, 'startAgainPause'),
      startAgainResponse: s.num(m.startAgainResponse, 0, 10, 'startAgainResponse'),
      rushCount: s.int(m.rushCount, 0, 64, 'rushCount'),
      rushWindow: s.num(m.rushWindow, 0, 30, 'rushWindow'),
      rushReleaseLeft: s.num(m.rushReleaseLeft, 0, 10, 'rushReleaseLeft'),
      approachTime: s.num(m.approachTime, 0, 10, 'approachTime'),
      approachLullLeft: s.num(m.approachLullLeft, 0, 10, 'approachLullLeft'),
      // Moments recorded before Starlight Entrance (#1184) carry no special memory.
      starlightPause: m.starlightPause === undefined ? 0 : s.num(m.starlightPause, 0, 60, 'starlightPause'),
      starlightUses: m.starlightUses === undefined ? 0 : s.int(m.starlightUses, 0, 64, 'starlightUses'),
    };
  };
  return { p1: seat(a.p1, 'p1'), p2: seat(a.p2, 'p2') };
}
/**
 * Older moments without Animator exchange, burst or special pacing state start
 * from neutral, an empty budget and no Air Wheel, edge-return or hop-bite
 * guard. Moments recorded before the weighted offensive selector (#931) also
 * start with an unset seed, an unseeded draw state, no recency families and no
 * committed approach — the live round boundary seeds them deterministically on
 * their next fresh round. Moments recorded before the adaptive outcome
 * feedback (#932) start with an empty round-local history, no unresolved
 * attribution and a neutral walk-in, so the old-save behavior stays stable. A
 * malformed selector or feedback field rejects the whole file.
 */
function parseAnimatorMemory(raw: unknown, time: number): Fight['animator'] {
  if (raw === undefined) return initialAnimatorMemory();
  const s = scope('Снимок: память Аниматора'), a = s.object(raw, 'animator');
  s.keys(a, ['p1', 'p2']);
  const seat = (value: unknown, name: string): AnimatorPolicyMemory => {
    const m = s.object(value, name);
    s.keys(m, ['lastWasPounce', 'lastWasBrick', 'lastBite', 'lastBiteSetup', 'exchange', 'attackPause', 'burstUsed', 'lastWasAirWheel', 'airWheelPause', 'lastWasEdgeReturn', 'edgeReturnPause', 'lastWasHopDart', 'lastWasHopRise', 'hopPause', 'targetFreeSteps', 'seed', 'rngState', 'recentFamilies', 'approach', 'outcomes', 'pending', 'threatEpisode', 'recoverEpisode', 'crouchEpisode', 'episodeDecisions', 'wasActing']);
    const episode = (key: 'threatEpisode' | 'recoverEpisode' | 'crouchEpisode') => {
      if (m[key] === undefined || m[key] === null) return null;
      const e = s.object(m[key], key);
      s.keys(e, ['key', 'since', 'decided', 'respond']);
      const id = typeof e.key === 'string' && e.key.length > 0 && e.key.length <= 32 ? e.key : s.bad(key);
      const decided = s.bool(e.decided, key), respond = s.bool(e.respond, key);
      if (respond && !decided) s.bad(key);
      return { key: id, since: s.num(e.since, 0, time, key), decided, respond };
    };
    const approach = m.approach === undefined ? null : s.nullable(m.approach, raw => {
      const p = s.object(raw, 'approach');
      s.keys(p, ['id', 'role', 'until', 'adaptive']);
      const id = typeof p.id === 'string' && p.id.length > 0 && p.id.length <= 32 ? p.id : s.bad('approach.id');
      const role = s.oneOf(p.role, ['ranged-setup', 'opening', 'close', 'stance-answer', 'walk'] as const, 'approach.role');
      return {
        id, role, until: s.num(p.until, 0, 1e6, 'approach.until'),
        adaptive: p.adaptive === undefined ? false : s.bool(p.adaptive, 'approach.adaptive'),
      };
    });
    const families = m.recentFamilies === undefined ? [] : (() => {
      if (!Array.isArray(m.recentFamilies) || m.recentFamilies.length > 8) return s.bad('recentFamilies');
      return m.recentFamilies.map(entry => typeof entry === 'string' && entry.length > 0 && entry.length <= 32 ? entry : s.bad('recentFamilies'));
    })();
    const outcomes = m.outcomes === undefined ? [] : (() => {
      if (!Array.isArray(m.outcomes) || m.outcomes.length > 8) return s.bad('outcomes');
      return m.outcomes.map(entry => {
        const o = s.object(entry, 'outcome'), inner = scope('Снимок: попытка наступления');
        inner.keys(o, ['family', 'setup', 'result']);
        const text = (key: string): string => typeof o[key] === 'string' && (o[key] as string).length > 0 && (o[key] as string).length <= 32 ? o[key] as string : inner.bad(key);
        return {
          family: text('family'), setup: text('setup'),
          result: inner.oneOf(o.result, ['hit', 'guard', 'whiff'] as const, 'result'),
        };
      });
    })();
    const pending = m.pending === undefined ? [] : (() => {
      if (!Array.isArray(m.pending) || m.pending.length > 4) return s.bad('pending');
      return m.pending.map(entry => {
        const p = s.object(entry, 'pending'), inner = scope('Снимок: ожидание исхода');
        inner.keys(p, ['exec', 'kind', 'family', 'setup', 'sawHit', 'sawGuard', 'reached', 'thrown', 'hits', 'blocked']);
        const text = (key: string): string => typeof p[key] === 'string' && (p[key] as string).length > 0 && (p[key] as string).length <= 32 ? p[key] as string : inner.bad(key);
        return {
          exec: inner.int(p.exec, 0, 1e9, 'exec'), kind: text('kind'), family: text('family'), setup: text('setup'),
          sawHit: inner.bool(p.sawHit, 'sawHit'), sawGuard: inner.bool(p.sawGuard, 'sawGuard'),
          reached: inner.bool(p.reached, 'reached'), thrown: inner.bool(p.thrown, 'thrown'),
          hits: inner.int(p.hits, 0, 1e9, 'hits'), blocked: inner.int(p.blocked, 0, 1e9, 'blocked'),
        };
      });
    })();
    return {
      threatEpisode: episode('threatEpisode'),
      recoverEpisode: episode('recoverEpisode'),
      crouchEpisode: episode('crouchEpisode'),
      episodeDecisions: m.episodeDecisions === undefined ? 0 : s.int(m.episodeDecisions, 0, 1e9, 'episodeDecisions'),
      wasActing: m.wasActing === undefined ? false : s.bool(m.wasActing, 'wasActing'),
      lastWasPounce: s.bool(m.lastWasPounce, 'lastWasPounce'),
      lastWasBrick: m.lastWasBrick === undefined ? false : s.bool(m.lastWasBrick, 'lastWasBrick'),
      lastBite: m.lastBite === undefined ? null : s.nullable(m.lastBite, value => s.oneOf(value, ['animatorStandingBite', 'animatorCrouchingBite'] as const, 'lastBite')),
      lastBiteSetup: m.lastBiteSetup === undefined ? null : s.nullable(m.lastBiteSetup, value => typeof value === 'string' && value.length <= 32 ? value : s.bad('lastBiteSetup')),
      exchange: m.exchange === undefined ? 'neutral' : s.oneOf(m.exchange, ['neutral', 'after-opening', 'closing', 'after-close'] as const, 'exchange'),
      attackPause: m.attackPause === undefined ? 0 : s.num(m.attackPause, 0, 10, 'attackPause'),
      burstUsed: m.burstUsed === undefined ? 0 : s.int(m.burstUsed, 0, 64, 'burstUsed'),
      lastWasAirWheel: m.lastWasAirWheel === undefined ? false : s.bool(m.lastWasAirWheel, 'lastWasAirWheel'),
      airWheelPause: m.airWheelPause === undefined ? 0 : s.num(m.airWheelPause, 0, 10, 'airWheelPause'),
      lastWasEdgeReturn: m.lastWasEdgeReturn === undefined ? false : s.bool(m.lastWasEdgeReturn, 'lastWasEdgeReturn'),
      edgeReturnPause: m.edgeReturnPause === undefined ? 0 : s.num(m.edgeReturnPause, 0, 10, 'edgeReturnPause'),
      lastWasHopDart: m.lastWasHopDart === undefined ? false : s.bool(m.lastWasHopDart, 'lastWasHopDart'),
      lastWasHopRise: m.lastWasHopRise === undefined ? false : s.bool(m.lastWasHopRise, 'lastWasHopRise'),
      hopPause: m.hopPause === undefined ? 0 : s.num(m.hopPause, 0, 10, 'hopPause'),
      targetFreeSteps: m.targetFreeSteps === undefined ? 0 : s.int(m.targetFreeSteps, 0, 1e9, 'targetFreeSteps'),
      seed: m.seed === undefined ? 0 : s.int(m.seed, 0, 0xffffffff, 'seed'),
      rngState: m.rngState === undefined ? 0 : s.int(m.rngState, 0, 0xffffffff, 'rngState'),
      recentFamilies: families,
      approach,
      outcomes,
      pending,
    };
  };
  return { p1: seat(a.p1, 'p1'), p2: seat(a.p2, 'p2') };
}
function parseOptions(raw: unknown): SnapshotOptions {
  const s = scope('Снимок'), v = s.object(raw, 'options'), inner = scope('Снимок: настройки');
  inner.keys(v, ['speed', 'hitboxes']);
  return { speed: inner.oneOf(v.speed, [1, 0.25] as const, 'speed'), hitboxes: inner.bool(v.hitboxes, 'hitboxes') };
}
/** Seat-p2 landed-hit bookkeeping and the claw alternation hand; the fields mirror the hero's own ranges. */
/**
 * One stored defender-side sequence budget (#818). Guard refreshes may carry the
 * total beyond the clean-hit cap; airborne contacts use the combat model's limit.
 * A protected hand-back has the zeroed counters written by the terminal contact.
 */
function parseSequence(v: Data, name: string): SnapshotSequence {
  const s = scope(`Снимок: ${name}`);
  s.keys(v, ['total', 'airborne', 'handback']);
  const total = s.int(v.total, 0, 64, 'total');
  const airborne = s.int(v.airborne, 0, AIRBORNE_CONTACTS, 'airborne');
  const handback = s.bool(v.handback, 'handback');
  if (airborne > total) s.bad('airborne');
  if (handback && (total !== 0 || airborne !== 0)) s.bad('handback');
  return { total, airborne, handback };
}

function parseSeatRuntime(v: Data, maxHp: number, worker: SnapshotFighter, time: number): SnapshotSeatRuntime {
  const s = scope('Снимок: место p2');
  s.keys(v, ['combo', 'comboTime', 'comboDamage', 'comboActive', 'hits', 'blocked', 'linkDelay', 'lightHand', 'sequence', 'getup']);
  return {
    combo: s.int(v.combo, 0, 1e9, 'combo'), comboTime: s.num(v.comboTime, 0, 1.05, 'comboTime'),
    comboDamage: s.num(v.comboDamage, 0, maxHp, 'comboDamage'), comboActive: s.bool(v.comboActive, 'comboActive'),
    hits: s.int(v.hits, 0, 1e9, 'hits'), blocked: s.int(v.blocked, 0, 1e9, 'blocked'), linkDelay: s.num(v.linkDelay, 0, 2, 'linkDelay'),
    // Files written before #923 carry no swipe hand: the seat loads with the fresh hand.
    lightHand: v.lightHand === undefined ? 'jab' : s.oneOf(v.lightHand, HANDS.lightHand, 'lightHand'),
    // Files written before the defender-side budget (#818) carry no sequence: the seat loads fresh.
    sequence: v.sequence === undefined ? undefined : parseSequence(s.object(v.sequence, 'p2 sequence'), 'p2 sequence'),
    ...(v.getup === undefined ? {} : { getup: parseGetup(v.getup, worker, time) }),
  };
}
const HIT_LEVELS: readonly HitLevel[] = ['high', 'mid', 'low', 'overhead'];
/** Strike indices of one catalog move: multi-contact moves count their phases, `spin` its two windows. */
function maxStrike(kind: Attack): number {
  return moves[kind].strikes ? moves[kind].strikes.length - 1 : kind === 'spin' ? 1 : 0;
}
/**
 * The hit-history memory (#407): at most six cells of real catalog kinds with their contact
 * levels and application ids inside the seq. A file written before #407 carries no field and
 * loads empty; wrong volume or content rejects the whole file.
 */
function parseHitHistory(raw: unknown, s: Scope): Fight['brain']['history'] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > HIT_HISTORY_LIMIT) s.bad('history');
  return (raw as unknown[]).map(entry => {
    const r = s.object(entry, 'history'), inner = scope('Снимок: память попаданий');
    inner.keys(r, ['kind', 'level', 'strike', 'application', 'exec']);
    const kind = parseAttack(inner, r.kind, (Object.keys(moves) as Attack[]));
    return {
      kind,
      level: inner.oneOf(r.level, HIT_LEVELS, 'level'),
      strike: inner.int(r.strike, 0, maxStrike(kind), 'strike'),
      application: inner.int(r.application, 1, 1e9, 'application'),
      // The delivering execution id (#410); a file written before #410 carries none and keeps projectile semantics.
      exec: r.exec === undefined ? null : inner.int(r.exec, 1, 1e9, 'exec'),
    };
  });
}
/** The escape memory of the CPU Worker (#441): the pinned meter and one attempt marker of a decision interval. */
function parseDashMemory(raw: unknown, s: Scope): Fight['brain']['dash'] {
  const d = s.object(raw, 'dash'), inner = scope('Снимок: память рывка');
  inner.keys(d, ['clamp', 'intent']);
  return { clamp: inner.int(d.clamp, 0, DASH_CLAMP_LIMIT, 'clamp'), intent: inner.bool(d.intent, 'intent') };
}
/** The prepared defense (#407): a real catalog kind, a real level and a fight-time deadline. */
function parsePreparedDefense(raw: unknown, s: Scope): Fight['brain']['prepared'] {
  const p = s.object(raw, 'prepared'), inner = scope('Снимок: подготовленная защита');
  inner.keys(p, ['kind', 'level', 'until']);
  return {
    kind: parseAttack(inner, p.kind, (Object.keys(moves) as Attack[])),
    level: inner.oneOf(p.level, HIT_LEVELS, 'level'),
    until: inner.num(p.until, 0, 1e7, 'until'),
  };
}
/**
 * The dirt-flick policy state (#261): decision memory plus the current decision interval's intent.
 * A file written before #261 carries no field and loads fresh. The memory's cooldown and pursue
 * deadlines are fight-time values, so a restored moment keeps its throw cooldown without a new
 * launch; the pending action marker survives only inside one step, and a restored `throw` intent
 * re-fires at most once against the strict single-window rule of `Projectiles`.
 */function parseDirtMemory(raw: unknown, s: Scope): Fight['brain']['dirt'] {
  if (raw === undefined) return { memory: initialDirtFlickMemory(), intent: 'defer', approachSpeed: 0, pendingAction: null };
  const d = s.object(raw, 'dirt'), inner = scope('Снимок: память подброса');
  inner.keys(d, ['memory', 'intent', 'approachSpeed', 'pendingAction']);
  const m = inner.object(d.memory, 'memory'), mem = scope('Снимок: память подброса: решение');
  mem.keys(m, ['cooldownUntil', 'consumedOutcomeId', 'mode', 'pursueUntil', 'opportunities', 'confirms', 'windowLatched', 'facingSign', 'hpPhase']);
  return {
    memory: {
      cooldownUntil: mem.num(m.cooldownUntil, 0, 1e7, 'cooldownUntil'),
      consumedOutcomeId: m.consumedOutcomeId === null ? null
        : typeof m.consumedOutcomeId === 'string' && m.consumedOutcomeId.length <= 32 ? m.consumedOutcomeId : mem.bad('consumedOutcomeId'),
      mode: mem.oneOf(m.mode, DIRT_MODES, 'mode'),
      pursueUntil: mem.num(m.pursueUntil, 0, 1e7, 'pursueUntil'),
      opportunities: mem.int(m.opportunities, 0, 1e9, 'opportunities'),
      confirms: mem.int(m.confirms, 0, 8, 'confirms'),
      windowLatched: mem.bool(m.windowLatched, 'windowLatched'),
      facingSign: mem.oneOf(m.facingSign, [1, -1] as const, 'facingSign'),
      hpPhase: mem.oneOf(m.hpPhase, [1, 2, 3] as const, 'hpPhase'),
    },
    intent: inner.oneOf(d.intent, DIRT_INTENTS, 'intent'),
    approachSpeed: inner.num(d.approachSpeed, 0, 2000, 'approachSpeed'),
    pendingAction: inner.nullable(d.pendingAction, value => inner.oneOf(value, ['dirtFlick', 'strike'] as const, 'pendingAction')),
  };
}
/**
 * The dirt clod state (#259): one release window per owner (#284), at most one flying clod per owner
 * and one face-stun confirmation per fighter. Files written before #259 carry no field and load them
 * empty; files of the old single shared window are rejected whole by the rules identity, because its
 * mechanics version predates per-owner windows (#284). Bad data — unknown fields, non-finite numbers,
 * duplicate or per-owner excess clods, a pending window above the owner's own clod, a window whose
 * owner disagrees with its slot, a stun naming the victim as its source — rejects the whole file.
 */
function parseDirtFlick(raw: unknown): DirtFlickState {
  if (raw === undefined) return { pending: { player: null, worker: null }, active: [], faceStun: { player: null, worker: null } };
  const s = scope('Снимок: комок'), d = s.object(raw, 'dirtFlick');
  s.keys(d, ['pending', 'active', 'faceStun']);
  const tuning = combatData.projectile.dirtFlick;
  const windows = s.object(d.pending, 'pending'), windowScope = scope('Снимок: комок: окно выпуска');
  windowScope.keys(windows, ['player', 'worker']);
  const window = (value: unknown, owner: 'player' | 'worker'): DirtFlickPending | null => {
    if (value === null) return null;
    const p = windowScope.object(value, owner), inner = scope(`Снимок: комок: окно выпуска ${owner}`);
    inner.keys(p, ['owner', 'remaining']);
    const named = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (named !== owner) inner.bad('owner');
    return { owner: named, remaining: inner.num(p.remaining, 0, tuning.startup, 'remaining') };
  };
  const pending = { player: window(windows.player, 'player'), worker: window(windows.worker, 'worker') };
  if (!Array.isArray(d.active) || d.active.length > tuning.maxActivePerOwner * 2) s.bad('active');
  const active = (d.active as unknown[]).map(entry => {
    const p = s.object(entry, 'active'), inner = scope('Снимок: комок: полёт');
    inner.keys(p, ['id', 'owner', 'facing', 'x', 'y', 'vx', 'vy', 'age']);
    return {
      id: inner.int(p.id, 1, 1e9, 'id'), owner: inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner'),
      facing: inner.oneOf(p.facing, [1, -1] as const, 'facing'),
      x: inner.num(p.x, combatData.arena.minX - 200, combatData.arena.maxX + 200, 'x'), y: inner.num(p.y, 0, 2000, 'y'),
      vx: inner.num(p.vx, -5000, 5000, 'vx'), vy: inner.num(p.vy, -5000, 5000, 'vy'),
      age: inner.num(p.age, 0, tuning.ttl, 'age'),
    } satisfies DirtFlick;
  });
  const ids = active.map(clod => clod.id);
  if (new Set(ids).size !== ids.length) s.bad('active');
  const perOwner = (owner: 'player' | 'worker') => active.filter(clod => clod.owner === owner).length;
  if ((['player', 'worker'] as const).some(owner => pending[owner] && perOwner(owner) > 0 || perOwner(owner) > tuning.maxActivePerOwner)) s.bad('active');
  const stunRaw = s.object(d.faceStun, 'faceStun'), stunScope = scope('Снимок: комок: оглушение');
  stunScope.keys(stunRaw, ['player', 'worker']);
  const slot = (value: unknown, victim: 'player' | 'worker'): DirtFlickStun | null => {
    if (value === null) return null;
    const p = stunScope.object(value, victim), inner = scope(`Снимок: комок: оглушение ${victim}`);
    inner.keys(p, ['owner', 'projectileId', 'remaining']);
    const owner = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (owner === victim) inner.bad('owner');
    return { owner, projectileId: inner.int(p.projectileId, 1, 1e9, 'projectileId'), remaining: inner.num(p.remaining, 0, tuning.faceStun, 'remaining') };
  };
  return { pending, active, faceStun: { player: slot(stunRaw.player, 'player'), worker: slot(stunRaw.worker, 'worker') } };
}
/**
 * The per-seat shot state (#520): the cartridges left in each magazine, the armed
 * release windows, each tied to the execution id that opened it (#575), and the
 * released flights of the visible projectile (#732). Files written before the shot
 * carry no field and load full and unarmed, so a pre-shot moment stays compatible
 * through the established optional-field path. A moment taken before its release
 * restores the armed window with its execution, so the boundary fires exactly once —
 * never refunded, never duplicated; a moment taken after it restores the already
 * spent magazine. A moment inside a flight restores the same position, distance and
 * originating execution, so the bullet continues to the same contact or miss without
 * spending or flashing again. A restored window whose execution is gone disarms on
 * the next step without a spend. The shared cooldown readiness (#641) rides in its
 * own `cooldowns` section, not here. Wrong volumes, owners, ids, aims, positions,
 * distances or remaining times reject the whole file, and so does a live window or
 * flight of a seat that does not grant the aim.
 */
function bindShotWindows(
  player: SnapshotFighter, worker: SnapshotFighter, hero: SeatContract, dummy: SeatContract, shot: ShotState,
): ShotState {
  for (const owner of ['player', 'worker'] as const) {
    const fighter = owner === 'player' ? player : worker;
    const seat = owner === 'player' ? hero : dummy;
    const fault = pendingShotFault({ owner, action: fighter.action, pending: shot.pending[owner], grants: seat.grants });
    if (fault) throw new SnapshotError(fault);
  }
  return shot;
}
function parseShot(raw: unknown, seats: { player: SeatContract; worker: SeatContract }): ShotState {
  const grants = (owner: 'player' | 'worker', kind: 'shot' | 'shotDown'): void => {
    if (!seats[owner].grants.includes(kind)) {
      throw new SnapshotError(`Снимок: выстрел: ${owner}: у бойца «${seats[owner].id}» нет способности «${kind}», поэтому выстрел невозможен.`);
    }
  };
  if (raw === undefined) return initialShotState();
  const s = scope('Снимок: выстрел'), d = s.object(raw, 'shot');
  s.keys(d, ['ammo', 'pending', 'active']);
  const ammoRaw = s.object(d.ammo, 'ammo'), ammoScope = scope('Снимок: выстрел: магазин');
  ammoScope.keys(ammoRaw, ['player', 'worker']);
  const ammo = {
    player: ammoScope.int(ammoRaw.player, 0, combatData.shot.magazine, 'player'),
    worker: ammoScope.int(ammoRaw.worker, 0, combatData.shot.magazine, 'worker'),
  };
  const pendingRaw = s.object(d.pending, 'pending'), pendingScope = scope('Снимок: выстрел: окно выпуска');
  pendingScope.keys(pendingRaw, ['player', 'worker']);
  const window = (value: unknown, owner: 'player' | 'worker'): ShotPending | null => {
    if (value === null) return null;
    const p = pendingScope.object(value, owner), inner = scope(`Снимок: выстрел: окно выпуска ${owner}`);
    inner.keys(p, ['owner', 'exec', 'remaining']);
    const named = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (named !== owner) inner.bad('owner');
    return { owner: named, exec: inner.int(p.exec, 1, 1e9, 'exec'), remaining: inner.num(p.remaining, 0, Math.max(combatData.shot.release, combatData.shot.down.release), 'remaining') };
  };
  const pending = { player: window(pendingRaw.player, 'player'), worker: window(pendingRaw.worker, 'worker') };
  const activeRaw = d.active === undefined ? [] : d.active;
  if (!Array.isArray(activeRaw) || activeRaw.length > 2) s.bad('active');
  const active = (activeRaw as unknown[]).map(entry => {
    const p = s.object(entry, 'active'), inner = scope('Снимок: выстрел: полёт');
    inner.keys(p, ['id', 'owner', 'exec', 'kind', 'facing', 'x', 'y', 'distance']);
    const owner = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    const kind = inner.oneOf(p.kind, ['shot', 'shotDown'] as const, 'kind');
    grants(owner, kind);
    const x = inner.num(p.x, 0, combatData.arena.width, 'x');
    const y = inner.num(p.y, 0, combatData.arena.height, 'y');
    const distance = inner.num(p.distance, 0, combatData.shot.range, 'distance');
    return {
      id: inner.int(p.id, 1, 1e9, 'id'), owner, exec: inner.int(p.exec, 1, 1e9, 'exec'), kind,
      facing: inner.oneOf(p.facing, [1, -1] as const, 'facing'), x, y, distance,
    } satisfies ShotFlight;
  });
  const ids = active.map(flight => flight.id);
  if (new Set(ids).size !== ids.length) s.bad('active');
  const perOwner = (owner: 'player' | 'worker') => active.filter(flight => flight.owner === owner).length;
  if ((['player', 'worker'] as const).some(owner => pending[owner] && perOwner(owner) > 0 || perOwner(owner) > 1)) s.bad('active');
  return {
    ammo, pending, active,
  };
}
/**
 * The per-seat readiness of the shared special cooldowns (#641): the fight-clock second
 * each seat's shot timer and dog timer expire, so a saved moment waits out the same
 * remaining wait as the uninterrupted session. A file written before the field loads
 * every seat ready — the restore a pre-cooldown moment was recorded with. A negative,
 * non-numeric, non-finite or unknown-seat deadline rejects the whole file.
 */
function parseCooldowns(raw: unknown): CooldownState {
  if (raw === undefined) return { shot: { player: 0, worker: 0 }, dogSummon: { player: 0, worker: 0 }, brickToss: { player: 0, worker: 0 }, starlight: { player: 0, worker: 0 } };
  const s = scope('Снимок: перезарядка'), d = s.object(raw, 'cooldowns');
  s.keys(d, ['shot', 'dogSummon', 'brickToss', 'starlight']);
  const timer = (value: unknown, name: string): { player: number; worker: number } => {
    const t = s.object(value, name), inner = scope(`Снимок: перезарядка: ${name}`);
    inner.keys(t, ['player', 'worker']);
    return { player: inner.num(t.player, 0, 1e8, 'player'), worker: inner.num(t.worker, 0, 1e8, 'worker') };
  };
  return {
    shot: timer(d.shot, 'shot'),
    dogSummon: timer(d.dogSummon, 'dogSummon'),
    // Files written before the brick toss (#891) carry no timer: every seat loads ready.
    brickToss: d.brickToss === undefined ? { player: 0, worker: 0 } : timer(d.brickToss, 'brickToss'),
    // Files written before Starlight Entrance (#1184) carry no timer: every seat loads ready.
    starlight: d.starlight === undefined ? { player: 0, worker: 0 } : timer(d.starlight, 'starlight'),
  };
}
/**
 * The per-seat Case Closed state (#733): armed release windows tied to the execution
 * that opened them and at most one live folder per seat with its world position and
 * flight age. A file written before the throw carries no field and loads idle. A
 * moment inside the windup restores the armed window, so the boundary fires exactly
 * once; a moment inside the flight keeps the same position, so the pass continues on
 * the same clock. Impossible states — a window or folder of a seat that does not
 * grant the throw, a duplicate seat, an out-of-range age or position, or a window
 * and a live folder of the same seat — reject the whole file.
 */
function parseFolder(raw: unknown, seats: { player: SeatContract; worker: SeatContract }): FolderState {
  if (raw === undefined) return initialFolderState();
  const s = scope('Снимок: папка'), d = s.object(raw, 'folder');
  s.keys(d, ['pending', 'active']);
  const pendingRaw = s.object(d.pending, 'pending'), pendingScope = scope('Снимок: папка: окно выпуска');
  pendingScope.keys(pendingRaw, ['player', 'worker']);
  const window = (value: unknown, owner: 'player' | 'worker'): FolderPending | null => {
    if (value === null) return null;
    const p = pendingScope.object(value, owner), inner = scope(`Снимок: папка: окно выпуска ${owner}`);
    inner.keys(p, ['owner', 'exec', 'remaining']);
    const named = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (named !== owner) inner.bad('owner');
    if (!seats[owner].grants.includes('folder')) {
      throw new SnapshotError(`Снимок: папка: окно ${owner}: у бойца «${seats[owner].id}» нет способности «folder», поэтому бросок невозможен.`);
    }
    return { owner: named, exec: inner.int(p.exec, 1, 1e9, 'exec'), remaining: inner.num(p.remaining, 0, combatData.folder.release, 'remaining') };
  };
  const pending = { player: window(pendingRaw.player, 'player'), worker: window(pendingRaw.worker, 'worker') };
  if (!Array.isArray(d.active) || d.active.length > combatData.folder.maxActivePerOwner * 2) s.bad('active');
  const active = (d.active as unknown[]).map(entry => {
    const p = s.object(entry, 'active'), inner = scope('Снимок: папка: полёт');
    inner.keys(p, ['id', 'owner', 'exec', 'facing', 'x', 'y', 'age']);
    const owner = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (!seats[owner].grants.includes('folder')) {
      throw new SnapshotError(`Снимок: папка: полёт ${owner}: у бойца «${seats[owner].id}» нет способности «folder», поэтому летящая папка невозможна.`);
    }
    return {
      id: inner.int(p.id, 1, 1e9, 'id'), owner, exec: inner.int(p.exec, 1, 1e9, 'exec'),
      facing: inner.oneOf(p.facing, [1, -1] as const, 'facing'),
      x: inner.num(p.x, 0, combatData.arena.width, 'x'), y: inner.num(p.y, 0, combatData.arena.height, 'y'),
      age: inner.num(p.age, 0, folderFlightSeconds, 'age'),
    } satisfies FolderFlight;
  });
  const ids = active.map(flight => flight.id);
  if (new Set(ids).size !== ids.length) s.bad('active');
  const perOwner = (owner: 'player' | 'worker') => active.filter(flight => flight.owner === owner).length;
  if ((['player', 'worker'] as const).some(owner => pending[owner] && perOwner(owner) > 0 || perOwner(owner) > combatData.folder.maxActivePerOwner)) s.bad('active');
  return { pending, active };
}
/**
 * The per-seat brick toss state (#891): armed release windows tied to the
 * execution that opened them and at most one live brick per seat with its
 * world position and flight age. A file written before the toss carries no
 * field and loads idle. A moment inside the windup restores the armed window,
 * so the boundary fires exactly once; a moment inside the flight keeps the
 * same position and velocity, so the arc continues on the same clock.
 * Impossible states — a window or brick of a seat that does not grant the
 * throw, a duplicate seat, an out-of-range age or position, or a window and a
 * live brick of the same seat — reject the whole file.
 */
function parseBrick(raw: unknown, seats: { player: SeatContract; worker: SeatContract }): BrickState {
  if (raw === undefined) return initialBrickState();
  const s = scope('Снимок: кирпич'), d = s.object(raw, 'brickToss');
  s.keys(d, ['pending', 'active']);
  const tuning = combatData.brickToss;
  const pendingRaw = s.object(d.pending, 'pending'), pendingScope = scope('Снимок: кирпич: окно выпуска');
  pendingScope.keys(pendingRaw, ['player', 'worker']);
  const window = (value: unknown, owner: 'player' | 'worker'): BrickPending | null => {
    if (value === null) return null;
    const p = pendingScope.object(value, owner), inner = scope(`Снимок: кирпич: окно выпуска ${owner}`);
    inner.keys(p, ['owner', 'exec', 'remaining']);
    const named = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (named !== owner) inner.bad('owner');
    if (!seats[owner].grants.includes('animatorBrickPocket')) {
      throw new SnapshotError(`Снимок: кирпич: окно ${owner}: у бойца «${seats[owner].id}» нет способности «animatorBrickPocket», поэтому бросок невозможен.`);
    }
    return { owner: named, exec: inner.int(p.exec, 1, 1e9, 'exec'), remaining: inner.num(p.remaining, 0, tuning.release, 'remaining') };
  };
  const pending = { player: window(pendingRaw.player, 'player'), worker: window(pendingRaw.worker, 'worker') };
  if (!Array.isArray(d.active) || d.active.length > tuning.maxActivePerOwner * 2) s.bad('active');
  const active = (d.active as unknown[]).map(entry => {
    const p = s.object(entry, 'active'), inner = scope('Снимок: кирпич: полёт');
    inner.keys(p, ['id', 'owner', 'exec', 'facing', 'x', 'y', 'vx', 'vy', 'age']);
    const owner = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (!seats[owner].grants.includes('animatorBrickPocket')) {
      throw new SnapshotError(`Снимок: кирпич: полёт ${owner}: у бойца «${seats[owner].id}» нет способности «animatorBrickPocket», поэтому летящий кирпич невозможен.`);
    }
    return {
      id: inner.int(p.id, 1, 1e9, 'id'), owner, exec: inner.int(p.exec, 1, 1e9, 'exec'),
      facing: inner.oneOf(p.facing, [1, -1] as const, 'facing'),
      x: inner.num(p.x, combatData.arena.minX - 200, combatData.arena.maxX + 200, 'x'), y: inner.num(p.y, 0, 2000, 'y'),
      vx: inner.num(p.vx, -5000, 5000, 'vx'), vy: inner.num(p.vy, -5000, 5000, 'vy'),
      age: inner.num(p.age, 0, tuning.ttl, 'age'),
    } satisfies Brick;
  });
  const ids = active.map(brick => brick.id);
  if (new Set(ids).size !== ids.length) s.bad('active');
  const perOwner = (owner: 'player' | 'worker') => active.filter(brick => brick.owner === owner).length;
  if ((['player', 'worker'] as const).some(owner => pending[owner] && perOwner(owner) > 0 || perOwner(owner) > tuning.maxActivePerOwner)) s.bad('active');
  return { pending, active };
}
/**
 * The released scream waves (#970): the visual record of each release, keyed
 * by its execution so a restored moment never voices a second cue. Files
 * written before the scream carry no field and load idle. Impossible states —
 * a wave of a seat that does not grant the scream, a duplicate id or
 * execution, or an age past the wave life — reject the whole file.
 */
function parseScream(raw: unknown, seats: { player: SeatContract; worker: SeatContract }): ScreamState {
  if (raw === undefined) return initialScreamState();
  const s = scope('Снимок: крик'), d = s.object(raw, 'scream');
  s.keys(d, ['waves', 'seq']);
  if (!Array.isArray(d.waves) || d.waves.length > MAX_SCREAM_WAVES) s.bad('waves');
  const waves = (d.waves as unknown[]).map(entry => {
    const p = s.object(entry, 'wave'), inner = scope('Снимок: крик: волна');
    inner.keys(p, ['id', 'owner', 'exec', 'facing', 'x', 'age']);
    const owner = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (!seats[owner].grants.includes('sliderScream')) {
      throw new SnapshotError(`Снимок: крик: волна ${owner}: у бойца «${seats[owner].id}» нет способности «sliderScream», поэтому волна невозможна.`);
    }
    return {
      id: inner.int(p.id, 1, 1e9, 'id'), owner, exec: inner.int(p.exec, 1, 1e9, 'exec'),
      facing: inner.oneOf(p.facing, [1, -1] as const, 'facing'),
      x: inner.num(p.x, combatData.arena.minX, combatData.arena.maxX, 'x'),
      age: inner.num(p.age, 0, SCREAM_WAVE_SECONDS, 'age'),
    } satisfies ScreamWave;
  });
  const ids = waves.map(wave => wave.id);
  if (new Set(ids).size !== ids.length) s.bad('waves');
  const execs = waves.map(wave => wave.exec);
  if (new Set(execs).size !== execs.length) s.bad('waves');
  const seq = s.int(d.seq, 0, 1e9, 'seq');
  if (seq < Math.max(...ids, 0)) s.bad('seq');
  return { waves, seq };
}
const DOG_PHASES = ['call', 'run', 'snap', 'hold', 'leave'] as const;
const DOG_OUTCOMES = ['guard', 'bite', 'cleared'] as const;
/**
 * The per-seat dog state (#568): the live summon of each seat; the call is
 * repeatable (#644), so the file carries no call count. Files written before the
 * dog carry no field and load idle. A saved moment keeps the call phase, the
 * committed whistle, the dog's world position and the tug clock, so a restore
 * never starts a second dog. Impossible states — an owner/target mismatch, an
 * uncommitted dog past the whistle, or a phase without its outcome — reject the
 * whole file. A live summon also needs the call among its own seat's declared
 * grants (#602): a fighter without `dogSummon` can never have a dog on the
 * field, so such a file is refused before anything is adopted. The call clocks
 * validate against the timeline its own caller runs (#713): the readable Warmup
 * CPU profile or the base schedule, chosen by the stored difficulty and controller.
 */
function parseDogSummon(raw: unknown, seats: { player: SeatContract; worker: SeatContract },
  timingOf: (owner: 'player' | 'worker') => DogSummonTuning): DogSummonState {
  if (raw === undefined) return initialDogSummonState();
  const s = scope('Снимок: собака'), d = s.object(raw, 'dogSummon');
  s.keys(d, ['active']);
  const activeRaw = s.object(d.active, 'active'), activeScope = scope('Снимок: собака: вызов');
  activeScope.keys(activeRaw, ['player', 'worker']);
  const parseOne = (value: unknown, owner: 'player' | 'worker'): DogSummon | null => {
    if (value === null) return null;
    const seat = seats[owner];
    if (!seat.grants.includes('dogSummon')) {
      throw new SnapshotError(`Снимок: собака: вызов ${owner}: у бойца «${seat.id}» нет способности «dogSummon», поэтому живой вызов невозможен.`);
    }
    const p = activeScope.object(value, owner), inner = scope(`Снимок: собака: вызов ${owner}`);
    inner.keys(p, ['owner', 'target', 'phase', 'time', 'callTime', 'x', 'facing', 'committed', 'outcome']);
    const named = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (named !== owner) inner.bad('owner');
    const target = inner.oneOf(p.target, ['player', 'worker'] as const, 'target');
    if (target === owner) inner.bad('target');
    const phase = inner.oneOf(p.phase, DOG_PHASES, 'phase');
    const committed = inner.bool(p.committed, 'committed');
    const outcome = p.outcome === null ? null : inner.oneOf(p.outcome, DOG_OUTCOMES, 'outcome');
    const timing = timingOf(owner);
    const callTime = inner.num(p.callTime, 0, timing.turn + timing.whistle + timing.return, 'callTime');
    const entered = phase !== 'call';
    if (entered !== (callTime >= timing.turn + timing.whistle) || entered && !committed) inner.bad('phase');
    const outcomeFits = phase === 'call' || phase === 'run' ? outcome === null
      : phase === 'snap' ? outcome === 'guard'
        : phase === 'hold' ? outcome === 'bite'
          : outcome !== null;
    if (!outcomeFits) inner.bad('outcome');
    return {
      owner, target, phase, time: inner.num(p.time, 0, 10, 'time'), callTime,
      x: inner.num(p.x, -combatData.dogSummon.entry, combatData.arena.width + combatData.dogSummon.entry, 'x'),
      facing: inner.oneOf(p.facing, [1, -1] as const, 'facing'), committed, outcome,
    };
  };
  return { active: { player: parseOne(activeRaw.player, 'player'), worker: parseOne(activeRaw.worker, 'worker') } };
}
const copyDogSummon = (dog: DogSummonState): DogSummonState => ({
  active: {
    player: dog.active.player ? { ...dog.active.player } : null,
    worker: dog.active.worker ? { ...dog.active.worker } : null,
  },
});
const copyDirtFlick = (d: DirtFlickState): DirtFlickState => ({
  pending: {
    player: d.pending.player ? { ...d.pending.player } : null,
    worker: d.pending.worker ? { ...d.pending.worker } : null,
  },
  active: d.active.map(clod => ({ ...clod })),
  faceStun: { player: d.faceStun.player ? { ...d.faceStun.player } : null, worker: d.faceStun.worker ? { ...d.faceStun.worker } : null },
});
const copyTicket = (t: TicketState): TicketState => ({
  pending: {
    player: t.pending.player ? { ...t.pending.player } : null,
    worker: t.pending.worker ? { ...t.pending.worker } : null,
  },
  active: t.active.map(flight => ({ ...flight })),
});
const copyQueue = (q: QueueState): QueueState => ({
  pending: {
    player: q.pending.player ? { ...q.pending.player } : null,
    worker: q.pending.worker ? { ...q.pending.worker } : null,
  },
  active: q.active.map(barrier => ({ ...barrier })),
});
/**
 * Grandma's Queue Starts Here windows and barriers (#1037): pending windows keep
 * their remaining startup, live barriers their world point, age, resolved flag and
 * resolve stamp, so a restored moment materializes, contacts or expires at the same
 * fixed step and a resolved barrier cannot deal damage again (#1080). A resolved
 * barrier is only a fading visual and may overlap the same owner's next pending
 * window or live barrier (#1112); contact-capable barriers keep the per-owner cap
 * and never coexist with a pending window. Files written before the field carry no
 * queue and load empty. Impossible states — an owner mismatch, more than one
 * contact-capable barrier per owner, a pending window beside its own
 * contact-capable barrier, duplicate ids, a point or age outside the queue tuning,
 * or a live window/barrier on a seat without the queue grant — reject the whole
 * file.
 */
function parseQueue(raw: unknown, seats: { player: SeatContract; worker: SeatContract }): QueueState {
  if (raw === undefined) return { pending: { player: null, worker: null }, active: [] };
  const s = scope('Снимок: очередь'), q = s.object(raw, 'queue');
  s.keys(q, ['pending', 'active']);
  const tuning = combatData.projectile.queue;
  const windows = s.object(q.pending, 'pending'), windowScope = scope('Снимок: очередь: окно');
  windowScope.keys(windows, ['player', 'worker']);
  const pending = { player: null, worker: null } as QueueState['pending'];
  for (const owner of ['player', 'worker'] as const) {
    const value = windows[owner];
    if (value === null || value === undefined) continue;
    const p = windowScope.object(value, owner), inner = scope(`Снимок: очередь: окно ${owner}`);
    inner.keys(p, ['owner', 'remaining']);
    const named = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (named !== owner) inner.bad('owner');
    const remaining = inner.num(p.remaining, 0, tuning.startup, 'remaining');
    if (!seats[owner].grants.includes('grandmaQueue')) {
      throw new SnapshotError(`Снимок: очередь: окно ${owner}: у бойца «${seats[owner].id}» нет способности «grandmaQueue», поэтому окно барьера невозможно.`);
    }
    pending[owner] = { owner: named, remaining };
  }
  if (!Array.isArray(q.active) || q.active.length > tuning.maxActivePerOwner * 4) s.bad('active');
  const active = (q.active as unknown[]).map(entry => {
    const p = s.object(entry, 'active'), inner = scope('Снимок: очередь: барьер');
    inner.keys(p, ['id', 'owner', 'facing', 'x', 'age', 'resolved', 'resolvedAt']);
    const owner = inner.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (!seats[owner].grants.includes('grandmaQueue')) {
      throw new SnapshotError(`Снимок: очередь: барьер ${owner}: у бойца «${seats[owner].id}» нет способности «grandmaQueue», поэтому барьер невозможен.`);
    }
    const resolved = inner.bool(p.resolved, 'resolved');
    // The fade tail's stamp (#1080): files written before it carry no stamp and
    // load as unresolved-or-ttl-expiry state; a stamped barrier must agree with
    // its resolved flag and the stamp cannot sit in the future.
    const resolvedAt = p.resolvedAt === undefined || p.resolvedAt === null ? null : inner.num(p.resolvedAt, 0, tuning.ttl, 'resolvedAt');
    if (resolved !== (resolvedAt !== null)) inner.bad('resolvedAt');
    const age = inner.num(p.age, 0, tuning.ttl, 'age');
    if (resolvedAt !== null && resolvedAt > age) inner.bad('resolvedAt');
    return {
      id: inner.int(p.id, 1, 1e9, 'id'), owner,
      facing: inner.oneOf(p.facing, [1, -1] as const, 'facing'),
      x: inner.num(p.x, combatData.arena.minX - tuning.launchAhead, combatData.arena.maxX + tuning.launchAhead, 'x'),
      age,
      resolved,
      resolvedAt,
    } satisfies QueueBarrier;
  });
  const ids = active.map(barrier => barrier.id);
  if (new Set(ids).size !== ids.length) s.bad('active');
  for (const owner of ['player', 'worker'] as const) {
    const own = active.filter(barrier => barrier.owner === owner);
    const contactCapable = own.filter(barrier => !barrier.resolved).length;
    if (contactCapable > tuning.maxActivePerOwner || (pending[owner] !== null && contactCapable > 0) || own.length > tuning.maxActivePerOwner * 2) s.bad('active');
  }
  return { pending, active };
}
/** Shared umbrella availability of both seats (#1139); a file before the field loads every umbrella held. */
function parseUmbrella(raw: unknown): UmbrellaState {
  if (raw === undefined) return initialUmbrellaState();
  const s = scope('Снимок: зонт'), v = s.object(raw, 'umbrella');
  s.keys(v, ['slots']);
  const slots = s.object(v.slots, 'slots');
  s.keys(slots, ['player', 'worker']);
  const slot = (value: unknown, seat: 'player' | 'worker'): UmbrellaState['slots']['player'] => {
    const inner = scope(`Снимок: зонт: ${seat}`), entry = inner.object(value, seat);
    inner.keys(entry, ['availability']);
    return { availability: inner.oneOf(entry.availability, ['held', 'away'] as const, 'availability') };
  };
  return { slots: { player: slot(slots.player, 'player'), worker: slot(slots.worker, 'worker') } };
}
const copyUmbrella = (umbrella: UmbrellaState): UmbrellaState => ({
  slots: { player: { ...umbrella.slots.player }, worker: { ...umbrella.slots.worker } },
});
/** Independent Umbrella Boomerang routes of both seats (#1141); a file before the field loads no route. */
function parseUmbrellaBoomerang(raw: unknown, seats: { player: SeatContract; worker: SeatContract }, umbrella: UmbrellaState): UmbrellaBoomerangState {
  if (raw === undefined) return initialUmbrellaBoomerangState();
  const s = scope('Снимок: зонт-бумеранг'), v = s.object(raw, 'umbrellaBoomerang');
  s.keys(v, ['routes']);
  const routesRaw = s.object(v.routes, 'routes');
  s.keys(routesRaw, ['player', 'worker']);
  const tuning = combatData.projectile.umbrellaBoomerang;
  const routes: UmbrellaBoomerangState['routes'] = { player: null, worker: null };
  for (const owner of ['player', 'worker'] as const) {
    const value = routesRaw[owner];
    if (value === null || value === undefined) continue;
    if (!seats[owner].grants.includes('grandmaUmbrellaBoomerang')) {
      throw new SnapshotError(`Снимок: зонт-бумеранг: маршрут ${owner}: у бойца «${seats[owner].id}» нет способности «grandmaUmbrellaBoomerang».`);
    }
    if (umbrella.slots[owner].availability !== 'away') {
      throw new SnapshotError(`Снимок: зонт-бумеранг: маршрут ${owner} без изъятого из руки зонта.`);
    }
    const inner = scope(`Снимок: зонт-бумеранг: маршрут ${owner}`), r = inner.object(value, owner);
    inner.keys(r, ['id', 'owner', 'facing', 'phase', 'x', 'y', 'angle', 'time', 'age', 'launchX', 'turnX', 'outboundContacted', 'inboundContacted']);
    const named = inner.oneOf(r.owner, ['player', 'worker'] as const, 'owner');
    if (named !== owner) inner.bad('owner');
    const phase = inner.oneOf(r.phase, ['outbound', 'inbound', 'catch'] as const, 'phase');
    const time = inner.num(r.time, 0, tuning.ttl, 'time');
    const age = inner.num(r.age, 0, tuning.ttl, 'age');
    if (time > age + 1e-9) inner.bad('time');
    if (phase === 'outbound' && time > tuning.outboundTime + 1e-9) inner.bad('time');
    if (phase === 'catch' && time > tuning.catchPrep + tuning.catchStop + 1e-6) inner.bad('time');
    routes[owner] = {
      id: inner.int(r.id, 1, 1e9, 'id'), owner: named,
      facing: inner.oneOf(r.facing, [1, -1] as const, 'facing'), phase,
      x: inner.num(r.x, -1000, 2600, 'x'), y: inner.num(r.y, 0, 2000, 'y'),
      angle: inner.num(r.angle, -1e6, 1e6, 'angle'), time, age,
      launchX: inner.num(r.launchX, combatData.arena.minX - 1e-6, combatData.arena.maxX + 1e-6, 'launchX'),
      turnX: inner.num(r.turnX, combatData.arena.minX - 1e-6, combatData.arena.maxX + 1e-6, 'turnX'),
      outboundContacted: inner.bool(r.outboundContacted, 'outboundContacted'),
      inboundContacted: inner.bool(r.inboundContacted, 'inboundContacted'),
    };
  }
  if (routes.player && routes.worker && routes.player.id === routes.worker.id) s.bad('routes');
  return { routes };
}
const copyUmbrellaBoomerang = (state: UmbrellaBoomerangState): UmbrellaBoomerangState => ({
  routes: {
    player: state.routes.player ? { ...state.routes.player } : null,
    worker: state.routes.worker ? { ...state.routes.worker } : null,
  },
});
/** Live Umbrella Flight control records of both seats (#1143); a file before the field loads idle. */
function parseUmbrellaFlight(raw: unknown, seats: { player: SeatContract; worker: SeatContract }, player: SnapshotFighter, worker: SnapshotFighter): UmbrellaFlightState {
  if (raw === undefined) return initialUmbrellaFlightState();
  const s = scope('Снимок: перелёт'), v = s.object(raw, 'umbrellaFlight');
  s.keys(v, ['slots']);
  const slotsRaw = s.object(v.slots, 'slots');
  s.keys(slotsRaw, ['player', 'worker']);
  const tuning = combatData.umbrellaFlight;
  const slots: UmbrellaFlightState['slots'] = { player: null, worker: null };
  for (const owner of ['player', 'worker'] as const) {
    const value = slotsRaw[owner];
    if (value === null || value === undefined) continue;
    if (!seats[owner].grants.includes('grandmaUmbrellaFlight')) {
      throw new SnapshotError(`Снимок: перелёт: ${owner}: у бойца «${seats[owner].id}» нет способности «grandmaUmbrellaFlight», поэтому полёт невозможен.`);
    }
    const fighter = owner === 'player' ? player : worker;
    if (!fighter.action || fighter.action.kind !== 'grandmaUmbrellaFlight') {
      throw new SnapshotError(`Снимок: перелёт: ${owner}: запись полёта без живого действия grandmaUmbrellaFlight.`);
    }
    const inner = scope(`Снимок: перелёт: ${owner}`), r = inner.object(value, owner);
    inner.keys(r, ['owner', 'holdArmed', 'latched', 'descending', 'descendFrom', 'targetX']);
    const named = inner.oneOf(r.owner, ['player', 'worker'] as const, 'owner');
    if (named !== owner) inner.bad('owner');
    const targetX = r.targetX === null ? null : inner.num(r.targetX, combatData.arena.minX, combatData.arena.maxX, 'targetX');
    slots[owner] = {
      owner: named,
      holdArmed: inner.bool(r.holdArmed, 'holdArmed'),
      latched: inner.bool(r.latched, 'latched'),
      descending: inner.bool(r.descending, 'descending'),
      descendFrom: inner.num(r.descendFrom, 0, tuning.ceiling, 'descendFrom'),
      targetX,
    };
  }
  return { slots };
}
const copyUmbrellaFlight = (flight: UmbrellaFlightState): UmbrellaFlightState => ({
  slots: {
    player: flight.slots.player ? { ...flight.slots.player } : null,
    worker: flight.slots.worker ? { ...flight.slots.worker } : null,
  },
});
/** Shared trolley availability and independent Trolley Wrap routes of both seats (#1137, #1138); a file before the fields loads every trolley ready with no route. */
function parseTrolley(raw: unknown, seats: { player: SeatContract; worker: SeatContract }): TrolleyState {
  if (raw === undefined) return initialTrolleyState();
  const s = scope('Снимок: тележка'), v = s.object(raw, 'trolley');
  s.keys(v, ['slots', 'wraps']);
  const slotsRaw = s.object(v.slots, 'slots');
  s.keys(slotsRaw, ['player', 'worker']);
  const slot = (value: unknown, seat: 'player' | 'worker'): TrolleyState['slots']['player'] => {
    const inner = scope(`Снимок: тележка: ${seat}`), entry = inner.object(value, seat);
    inner.keys(entry, ['availability']);
    return { availability: inner.oneOf(entry.availability, ['ready', 'busy'] as const, 'availability') };
  };
  const slots = { player: slot(slotsRaw.player, 'player'), worker: slot(slotsRaw.worker, 'worker') };
  const wraps: TrolleyState['wraps'] = { player: null, worker: null };
  if (v.wraps !== undefined) {
    const wrapsRaw = s.object(v.wraps, 'wraps');
    s.keys(wrapsRaw, ['player', 'worker']);
    const tuning = combatData.projectile.trolleyWrap;
    for (const owner of ['player', 'worker'] as const) {
      const value = wrapsRaw[owner];
      if (value === null || value === undefined) continue;
      if (!seats[owner].grants.includes('grandmaTrolleyWrap')) {
        throw new SnapshotError(`Снимок: тележка: маршрут ${owner}: у бойца «${seats[owner].id}» нет способности «grandmaTrolleyWrap».`);
      }
      const inner = scope(`Снимок: тележка: маршрут ${owner}`), r = inner.object(value, owner);
      inner.keys(r, ['id', 'owner', 'facing', 'phase', 'x', 'time', 'age', 'contacted']);
      const named = inner.oneOf(r.owner, ['player', 'worker'] as const, 'owner');
      if (named !== owner) inner.bad('owner');
      const phase = inner.oneOf(r.phase, ['outbound', 'transit', 'return', 'catch'] as const, 'phase');
      const time = inner.num(r.time, 0, tuning.ttl, 'time');
      const age = inner.num(r.age, 0, tuning.ttl, 'age');
      if (time > age + 1e-9) inner.bad('time');
      if (phase === 'transit' && time > tuning.transitDelay + 1e-9) inner.bad('time');
      if (phase === 'catch' && time > tuning.catchPrep + tuning.catchStop + 1e-6) inner.bad('time');
      if (slots[owner].availability !== 'busy') inner.bad('owner');
      wraps[owner] = {
        id: inner.int(r.id, 1, 1e9, 'id'), owner: named,
        facing: inner.oneOf(r.facing, [1, -1] as const, 'facing'), phase,
        x: inner.num(r.x, -1000, 2600, 'x'), time, age,
        contacted: inner.bool(r.contacted, 'contacted'),
      };
    }
  }
  if (wraps.player && wraps.worker && wraps.player.id === wraps.worker.id) s.bad('wraps');
  return { slots, wraps };
}
const copyTrolley = (trolley: TrolleyState): TrolleyState => ({
  slots: { player: { ...trolley.slots.player }, worker: { ...trolley.slots.worker } },
  wraps: {
    player: trolley.wraps.player ? { ...trolley.wraps.player } : null,
    worker: trolley.wraps.worker ? { ...trolley.wraps.worker } : null,
  },
});
const copyBanditWave = (bw: BanditWaveState): BanditWaveState => ({
  active: bw.active.map(wave => ({ ...wave })),
  seq: bw.seq,
  lastExec: { ...bw.lastExec },
});
/** Released Ground Wave floor hazards (#1126): committed origin and heading, single resolved outcome and bounded fade tail. */
function parseBanditWave(raw: unknown, seats: { player: SeatContract; worker: SeatContract }): BanditWaveState {
  if (raw === undefined) return { active: [], seq: 0, lastExec: { player: 0, worker: 0 } };
  const s = scope('Снимок: взрывная волна'), st = s.object(raw, 'banditWave');
  s.keys(st, ['active', 'seq', 'lastExec']);
  const tuning = combatData.projectile.banditWave;
  if (!Array.isArray(st.active) || st.active.length > 16) s.bad('active');
  const active = (st.active as unknown[]).map(entry => {
    const p = s.object(entry, 'active');
    s.keys(p, ['id', 'owner', 'exec', 'facing', 'originX', 'x', 'age', 'resolved', 'resolvedAt', 'outcome']);
    const owner = s.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (!seats[owner].grants.includes('banditGroundWave')) {
      throw new SnapshotError(`Снимок: взрывная волна: ${owner}: у бойца «${seats[owner].id}» нет способности «banditGroundWave».`);
    }
    const age = s.num(p.age, 0, tuning.ttl, 'age');
    const resolved = s.bool(p.resolved, 'resolved');
    const resolvedAt = p.resolvedAt === undefined || p.resolvedAt === null ? null : s.num(p.resolvedAt, 0, tuning.ttl, 'resolvedAt');
    const outcome = p.outcome === undefined || p.outcome === null ? null : s.oneOf(p.outcome, ['hit', 'block'] as const, 'outcome');
    if (resolved !== (resolvedAt !== null) || (resolvedAt !== null && resolvedAt > age + 1e-6) || (!resolved && outcome !== null)) s.bad('resolvedAt');
    return {
      id: s.int(p.id, 1, 1e9, 'id'), owner,
      exec: s.int(p.exec, 1, 1e9, 'exec'),
      facing: s.oneOf(p.facing, [1, -1] as const, 'facing'),
      originX: s.num(p.originX, combatData.arena.minX - 1000, combatData.arena.maxX + 1000, 'originX'),
      x: s.num(p.x, combatData.arena.minX - 1000, combatData.arena.maxX + 1000, 'x'),
      age, resolved, resolvedAt, outcome,
    };
  });
  const ids = active.map(wave => wave.id);
  if (new Set(ids).size !== ids.length) s.bad('active');
  const maxId = ids.length ? Math.max(...ids) : 0;
  const seq = s.int(st.seq, maxId, 1e9, 'seq');
  const lastRaw = st.lastExec === undefined ? undefined : s.object(st.lastExec, 'lastExec');
  const lastExec = {
    player: lastRaw ? s.int(lastRaw.player, 0, 1e9, 'lastExec.player') : 0,
    worker: lastRaw ? s.int(lastRaw.worker, 0, 1e9, 'lastExec.worker') : 0,
  };
  for (const wave of active) lastExec[wave.owner] = Math.max(lastExec[wave.owner], wave.exec);
  return { active, seq, lastExec };
}

const emptyBanditTile = (): BanditTileState => ({ active: [], seq: 0, lastExec: { player: 0, worker: 0 }, cooldownUntil: { player: 0, worker: 0 } });
const copyBanditTile = (bt: BanditTileState): BanditTileState => ({
  active: bt.active.map(tile => ({ ...tile })),
  seq: bt.seq,
  lastExec: { ...bt.lastExec },
  cooldownUntil: { ...bt.cooldownUntil },
});
function parseBanditTile(raw: unknown, seats: { player: SeatContract; worker: SeatContract }): BanditTileState {
  if (raw === undefined) return emptyBanditTile();
  const s = scope('Снимок: кусок пола'), st = s.object(raw, 'banditTile');
  s.keys(st, ['active', 'seq', 'lastExec', 'cooldownUntil']);
  const tuning = combatData.projectile.banditTile;
  if (!Array.isArray(st.active) || st.active.length > 16) s.bad('active');
  const active = (st.active as unknown[]).map(entry => {
    const p = s.object(entry, 'active');
    s.keys(p, ['id', 'owner', 'exec', 'facing', 'originX', 'x', 'y', 'vx', 'vy', 'age', 'resolved', 'resolvedAt', 'outcome']);
    const owner = s.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (!seats[owner].grants.includes('banditFloorTile')) {
      throw new SnapshotError(`Снимок: кусок пола: ${owner}: у бойца «${seats[owner].id}» нет способности «banditFloorTile».`);
    }
    const age = s.num(p.age, 0, tuning.ttl, 'age');
    const resolved = s.bool(p.resolved, 'resolved');
    const resolvedAt = p.resolvedAt === undefined || p.resolvedAt === null ? null : s.num(p.resolvedAt, 0, tuning.ttl, 'resolvedAt');
    const outcome = p.outcome === undefined || p.outcome === null ? null : s.oneOf(p.outcome, ['hit', 'block'] as const, 'outcome');
    if (resolved !== (resolvedAt !== null) || (resolvedAt !== null && resolvedAt > age + 1e-6) || (!resolved && outcome !== null)) s.bad('resolvedAt');
    if (resolvedAt !== null && age - resolvedAt > tuning.fade + 1e-6) s.bad('resolvedAt');
    return {
      id: s.int(p.id, 1, 1e9, 'id'), owner,
      exec: s.int(p.exec, 1, 1e9, 'exec'),
      facing: s.oneOf(p.facing, [1, -1] as const, 'facing'),
      originX: s.num(p.originX, combatData.arena.minX - 1000, combatData.arena.maxX + 1000, 'originX'),
      x: s.num(p.x, combatData.arena.minX - 1000, combatData.arena.maxX + 1000, 'x'),
      y: s.num(p.y, 0, 2000, 'y'),
      vx: s.num(p.vx, -tuning.forwardSpeed - 1, tuning.forwardSpeed + 1, 'vx'),
      vy: s.num(p.vy, -5000, 5000, 'vy'),
      age, resolved, resolvedAt, outcome,
    };
  });
  const ids = active.map(tile => tile.id);
  if (new Set(ids).size !== ids.length) s.bad('active');
  for (const owner of ['player', 'worker'] as const) {
    if (active.filter(tile => tile.owner === owner && !tile.resolved).length > tuning.maxActivePerOwner) s.bad('active');
  }
  const maxId = ids.length ? Math.max(...ids) : 0;
  const seq = s.int(st.seq, maxId, 1e9, 'seq');
  const lastRaw = s.object(st.lastExec, 'lastExec');
  const cdRaw = s.object(st.cooldownUntil, 'cooldownUntil');
  s.keys(lastRaw, ['player', 'worker']);
  s.keys(cdRaw, ['player', 'worker']);
  const lastExec = {
    player: s.int(lastRaw.player, 0, 1e9, 'lastExec.player'),
    worker: s.int(lastRaw.worker, 0, 1e9, 'lastExec.worker'),
  };
  for (const tile of active) lastExec[tile.owner] = Math.max(lastExec[tile.owner], tile.exec);
  return {
    active, seq, lastExec,
    cooldownUntil: {
      player: s.num(cdRaw.player, 0, 1e9, 'cooldownUntil.player'),
      worker: s.num(cdRaw.worker, 0, 1e9, 'cooldownUntil.worker'),
    },
  };
}

const copyHotSet = (state: HotSetState): HotSetState => ({
  groups: {
    player: state.groups.player ? { ...state.groups.player, spikes: state.groups.player.spikes.map(spike => ({ ...spike })) } : null,
    worker: state.groups.worker ? { ...state.groups.worker, spikes: state.groups.worker.spikes.map(spike => ({ ...spike })) } : null,
  },
  seq: state.seq,
  lastExec: { ...state.lastExec },
  lastResult: {
    player: state.lastResult.player ? { ...state.lastResult.player } : null,
    worker: state.lastResult.worker ? { ...state.lastResult.worker } : null,
  },
});
function parseHotSet(raw: unknown, seats: { player: SeatContract; worker: SeatContract }): HotSetState {
  if (raw === undefined) return initialHotSetState();
  const s = scope('Снимок: горячая укладка'), st = s.object(raw, 'hotSet');
  s.keys(st, ['groups', 'seq', 'lastExec', 'lastResult']);
  const groupsRaw = s.object(st.groups, 'groups');
  s.keys(groupsRaw, ['player', 'worker']);
  const tuning = combatData.projectile.hotSet;
  const groups: HotSetState['groups'] = { player: null, worker: null };
  const allIds = new Set<number>();
  for (const owner of ['player', 'worker'] as const) {
    const value = groupsRaw[owner];
    if (value === null || value === undefined) continue;
    if (!seats[owner].grants.includes('angelikaHotSet')) {
      throw new SnapshotError(`Снимок: горячая укладка: ${owner}: у бойца «${seats[owner].id}» нет способности «angelikaHotSet».`);
    }
    const inner = scope(`Снимок: горячая укладка: ${owner}`), g = inner.object(value, owner);
    inner.keys(g, ['id', 'owner', 'exec', 'facing', 'age', 'hits', 'blocks', 'suppressed', 'spikes']);
    const named = inner.oneOf(g.owner, ['player', 'worker'] as const, 'owner');
    if (named !== owner) inner.bad('owner');
    const age = inner.num(g.age, 0, tuning.ttl, 'age');
    const hits = inner.int(g.hits, 0, 12, 'hits');
    const blocks = inner.int(g.blocks, 0, 12, 'blocks');
    const suppressed = inner.int(g.suppressed, 0, 12, 'suppressed');
    if (hits + blocks + suppressed > 12) inner.bad('contacts');
    if (!Array.isArray(g.spikes) || g.spikes.length > 12) inner.bad('spikes');
    const spikes = (g.spikes as unknown[]).map(entry => {
      const sp = inner.object(entry, 'spike');
      inner.keys(sp, ['id', 'trackId', 'variant', 'x', 'y', 'vx', 'vy', 'angle', 'length', 'age']);
      const id = inner.int(sp.id, 1, 1e9, 'id');
      const trackId = inner.string(sp.trackId, 'trackId');
      const track = HOT_SET_TRACKS.find(entry => entry.id === trackId);
      if (!track) inner.bad('trackId');
      const variant = inner.oneOf(sp.variant, ['short', 'silver', 'warm'] as const, 'variant');
      if (variant !== track!.variant) inner.bad('variant');
      const spikeAge = inner.num(sp.age, 0, tuning.ttl, 'age');
      if (spikeAge > age + 1e-6) inner.bad('age');
      return {
        id, trackId, variant,
        x: inner.num(sp.x, combatData.arena.minX - 500, combatData.arena.maxX + 500, 'x'),
        y: inner.num(sp.y, -500, 2000, 'y'),
        vx: inner.num(sp.vx, -tuning.forwardSpeed * 1.5, tuning.forwardSpeed * 1.5, 'vx'),
        vy: inner.num(sp.vy, -tuning.forwardSpeed * 0.5, tuning.forwardSpeed * 0.5, 'vy'),
        angle: inner.num(sp.angle, -90, 90, 'angle'),
        length: inner.num(sp.length, 10, 200, 'length'),
        age: spikeAge,
      };
    });
    if (new Set(spikes.map(spike => spike.id)).size !== spikes.length) inner.bad('spikes');
    if (new Set(spikes.map(spike => spike.trackId)).size !== spikes.length) inner.bad('spikes');
    const groupId = inner.int(g.id, 1, 1e9, 'id');
    for (const id of [groupId, ...spikes.map(spike => spike.id)]) {
      if (allIds.has(id)) inner.bad('id');
      allIds.add(id);
    }
    groups[owner] = {
      id: groupId, owner: named,
      exec: inner.int(g.exec, 1, 1e9, 'exec'),
      facing: inner.oneOf(g.facing, [1, -1] as const, 'facing'),
      age, hits, blocks, suppressed, spikes,
    };
  }
  const lastRaw = s.object(st.lastExec, 'lastExec');
  s.keys(lastRaw, ['player', 'worker']);
  const lastExec = {
    player: s.int(lastRaw.player, 0, 1e9, 'lastExec.player'),
    worker: s.int(lastRaw.worker, 0, 1e9, 'lastExec.worker'),
  };
  const lastResultRaw = s.object(st.lastResult, 'lastResult');
  s.keys(lastResultRaw, ['player', 'worker']);
  const lastResult: HotSetState['lastResult'] = { player: null, worker: null };
  for (const owner of ['player', 'worker'] as const) {
    const value = lastResultRaw[owner];
    if (value === null || value === undefined) continue;
    const inner = scope(`Снимок: горячая укладка: ${owner}: результат`), r = inner.object(value, owner);
    inner.keys(r, ['exec', 'result', 'hits', 'blocks', 'suppressed']);
    const exec = inner.int(r.exec, 1, 1e9, 'exec');
    const result = inner.oneOf(r.result, ['hit', 'block', 'whiff'] as const, 'result');
    const hits = inner.int(r.hits, 0, 12, 'hits');
    const blocks = inner.int(r.blocks, 0, 12, 'blocks');
    const suppressed = inner.int(r.suppressed, 0, 12, 'suppressed');
    if (hits + blocks + suppressed > 12) inner.bad('contacts');
    if ((result === 'hit' && hits === 0) || (result === 'block' && (hits > 0 || blocks === 0)) || (result === 'whiff' && (hits > 0 || blocks > 0))) inner.bad('result');
    lastResult[owner] = { exec, result, hits, blocks, suppressed };
  }
  for (const owner of ['player', 'worker'] as const) {
    const group = groups[owner];
    if (group) lastExec[owner] = Math.max(lastExec[owner], group.exec);
    const previous = lastResult[owner];
    if (previous) lastExec[owner] = Math.max(lastExec[owner], previous.exec);
    if (group && previous && previous.exec === group.exec) s.bad('lastResult');
  }
  const maxId = Math.max(0, ...allIds);
  const seq = s.int(st.seq, maxId, 1e9, 'seq');
  return { groups, seq, lastExec, lastResult };
}

const emptyBanditNineCan = (): BanditNineCanState => initialBanditNineCanState();
const copyBanditNineCan = (cn: BanditNineCanState): BanditNineCanState => ({
  seats: { player: { ...cn.seats.player }, worker: { ...cn.seats.worker } },
});
function parseBanditNineCan(raw: unknown, player: SnapshotFighter, worker: SnapshotFighter): BanditNineCanState {
  if (raw === undefined) return emptyBanditNineCan();
  const s = scope('Снимок: красная девятка'), st = s.object(raw, 'banditNineCan');
  s.keys(st, ['seats']);
  const seatsRaw = s.object(st.seats, 'seats');
  s.keys(seatsRaw, ['player', 'worker']);
  const tuning = combatData.banditNineCan;
  const seatOf = (value: unknown, owner: 'player' | 'worker', f: SnapshotFighter): BanditNineCanSeatState => {
    const m = s.object(value, owner);
    s.keys(m, ['charge', 'pendingExec', 'healedExec', 'lastHeal', 'lastHealAt']);
    const charge = s.int(m.charge, 0, tuning.chargesPerRound, `${owner}.charge`);
    const pendingExec = s.int(m.pendingExec, 0, 1e9, `${owner}.pendingExec`);
    const healedExec = s.int(m.healedExec, 0, 1e9, `${owner}.healedExec`);
    const lastHeal = s.num(m.lastHeal, 0, f.maxHp, `${owner}.lastHeal`);
    const lastHealAt = s.num(m.lastHealAt, -1, 1e7, `${owner}.lastHealAt`);
    if (lastHeal > 0 && lastHealAt < 0) s.bad(`${owner}.lastHealAt`);
    if (pendingExec !== 0) {
      // A pending heal belongs to a live, not-yet-healed can execution of this owner whose charge was spent.
      if (charge !== 0 || healedExec === pendingExec) s.bad(`${owner}.pendingExec`);
      const action = f.action;
      if (!action || action.kind !== 'banditNineCan' || action.exec !== pendingExec) s.bad(`${owner}.pendingExec`);
    }
    return { charge, pendingExec, healedExec, lastHeal, lastHealAt };
  };
  return {
    seats: {
      player: seatOf(seatsRaw.player, 'player', player),
      worker: seatOf(seatsRaw.worker, 'worker', worker),
    },
  };
}

const copyStool = (st: StoolState): StoolState => ({
  ground: {
    player: st.ground.player ? { ...st.ground.player } : null,
    worker: st.ground.worker ? { ...st.ground.worker } : null,
  },
  active: st.active.map(flight => ({ ...flight })),
});
/**
 * Stool Backflip stools (#1142): a placed pre-launch stool on the floor must belong
 * to the same owner's live pre-separation `grandmaStoolBackflip` execution and share
 * its `exec`; a flying stool carries its ballistic and tumble state and never
 * coexists with that owner's placed stool or a second flying stool. Grants are
 * checked per seat so a fighter without the move can never hold one.
 */
function parseStool(raw: unknown, seats: { player: SeatContract; worker: SeatContract }, player: SnapshotFighter, worker: SnapshotFighter): StoolState {
  if (raw === undefined) return { ground: { player: null, worker: null }, active: [] };
  const s = scope('Снимок: табуретка'), st = s.object(raw, 'stool');
  s.keys(st, ['ground', 'active']);
  const groundRaw = s.object(st.ground, 'ground');
  s.keys(groundRaw, ['player', 'worker']);
  const tuning = combatData.projectile.stool;
  const ground = { player: null, worker: null } as StoolState['ground'];
  const fighters = { player, worker };
  for (const owner of ['player', 'worker'] as const) {
    const value = groundRaw[owner];
    if (value === null || value === undefined) continue;
    if (!seats[owner].grants.includes('grandmaStoolBackflip')) {
      throw new SnapshotError(`Снимок: табуретка: на полу ${owner}: у бойца «${seats[owner].id}» нет способности «grandmaStoolBackflip».`);
    }
    const p = scope(`Снимок: табуретка на полу ${owner}`).object(value, owner);
    s.keys(p, ['id', 'owner', 'exec', 'facing', 'x', 'y']);
    const named = s.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (named !== owner) s.bad('owner');
    const id = s.int(p.id, 1, 1e9, 'id'), exec = s.int(p.exec, 1, 1e9, 'exec');
    const x = s.num(p.x, combatData.arena.minX - tuning.launchAhead, combatData.arena.maxX + tuning.launchAhead, 'x');
    const y = s.num(p.y, tuning.launchHeight - 1e-3, tuning.launchHeight + 1e-3, 'y');
    const ownerAction = fighters[owner].action;
    if (!ownerAction || ownerAction.kind !== 'grandmaStoolBackflip' || ownerAction.exec !== exec
      || !(ownerAction.time < tuning.startup - 1e-6)) {
      throw new SnapshotError(`Снимок: табуретка: табуретка на полу ${owner} не совпадает с незавершённым замахом исполнения «exec».`);
    }
    ground[owner] = { id, owner, exec, facing: s.oneOf(p.facing, [1, -1] as const, 'facing'), x, y };
  }
  if (!Array.isArray(st.active) || st.active.length > tuning.maxActivePerOwner * 2) s.bad('active');
  const active = (st.active as unknown[]).map(entry => {
    const p = s.object(entry, 'active');
    s.keys(p, ['id', 'owner', 'facing', 'x', 'y', 'vx', 'vy', 'angle', 'spin', 'age']);
    const owner = s.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (!seats[owner].grants.includes('grandmaStoolBackflip')) {
      throw new SnapshotError(`Снимок: табуретка: полёт ${owner}: у бойца «${seats[owner].id}» нет способности «grandmaStoolBackflip».`);
    }
    return {
      id: s.int(p.id, 1, 1e9, 'id'), owner,
      facing: s.oneOf(p.facing, [1, -1] as const, 'facing'),
      x: s.num(p.x, combatData.arena.minX - tuning.radius - 50, combatData.arena.maxX + tuning.radius + 50, 'x'),
      y: s.num(p.y, 0, 2000, 'y'), vx: s.num(p.vx, -5000, 5000, 'vx'), vy: s.num(p.vy, -5000, 5000, 'vy'),
      angle: s.num(p.angle, 0, 1000, 'angle'), spin: s.num(p.spin, 0, 50, 'spin'), age: s.num(p.age, 0, tuning.ttl, 'age'),
    };
  });
  const ids = [...active.map(f => f.id), ...(['player', 'worker'] as const).map(o => ground[o]?.id ?? 0).filter(Boolean)];
  if (new Set(ids).size !== ids.length) s.bad('active');
  for (const owner of ['player', 'worker'] as const) {
    const own = active.filter(f => f.owner === owner);
    if (own.length > tuning.maxActivePerOwner || (ground[owner] && own.length > 0)) s.bad('active');
  }
  return { ground, active };
}
/** One flying ticket of a stored file: the straight flight is validated against the ticket tuning (#1036). */
function parseTicket(raw: unknown): TicketState {
  if (raw === undefined) return { pending: { player: null, worker: null }, active: [] };
  const s = scope('Снимок: талон'), t = s.object(raw, 'ticket');
  s.keys(t, ['pending', 'active']);
  const tuning = combatData.projectile.ticket;
  const windows = s.object(t.pending, 'pending');
  const pending = { player: null, worker: null } as TicketState['pending'];
  for (const owner of ['player', 'worker'] as const) {
    const value = windows[owner];
    if (value === null || value === undefined) continue;
    const p = s.object(value, owner);
    s.keys(p, ['owner', 'remaining']);
    const named = s.oneOf(p.owner, ['player', 'worker'] as const, 'owner');
    if (named !== owner) s.bad('owner');
    pending[owner] = { owner: named, remaining: s.num(p.remaining, 0, tuning.startup, 'remaining') };
  }
  if (!Array.isArray(t.active) || t.active.length > tuning.maxActivePerOwner * 2) s.bad('active');
  const active = (t.active as unknown[]).map(entry => {
    const p = s.object(entry, 'active');
    s.keys(p, ['id', 'owner', 'facing', 'x', 'y', 'vx', 'age']);
    return {
      id: s.int(p.id, 1, 1e9, 'id'), owner: s.oneOf(p.owner, ['player', 'worker'] as const, 'owner'),
      facing: s.oneOf(p.facing, [1, -1] as const, 'facing'),
      x: s.num(p.x, combatData.arena.minX - 200, combatData.arena.maxX + 200, 'x'), y: s.num(p.y, 0, 2000, 'y'),
      vx: s.num(p.vx, -5000, 5000, 'vx'),
      age: s.num(p.age, 0, tuning.ttl, 'age'),
    } satisfies TicketFlight;
  });
  const perOwner = (owner: 'player' | 'worker') => active.filter(flight => flight.owner === owner).length;
  if ((['player', 'worker'] as const).some(owner => pending[owner] && perOwner(owner) > 0 || perOwner(owner) > tuning.maxActivePerOwner)) s.bad('active');
  return { pending, active };
}
/** The stored identity must be present and well formed. Compatibility is decided once the seats and profile are known. */
function readRulesIdentity(raw: unknown): RulesIdentity {
  if (raw === undefined) {
    throw new SnapshotError('Снимок: в файле нет идентификатора правил; файл создан до проверки совместимости, его баланс не подтверждён. Экспортируйте момент заново на текущей сборке.');
  }
  const s = scope('Снимок: правила'), v = s.object(raw, 'идентификатор');
  s.keys(v, ['version', 'digest']);
  const version = s.int(v.version, 1, 1e9, 'version');
  const digest = v.digest;
  if (typeof digest !== 'string' || !/^[0-9a-f]{16}$/.test(digest)) {
    throw new SnapshotError('Снимок: правила: недопустимое поле «digest».');
  }
  return { version, digest };
}
/** The recorded seats still carry the stock descriptors the full-registry token was taken over. */
function seatsMatchStock(fighters: FighterRegistry, match: MatchConfig): boolean {
  const stock = ruleBearingFighterData(FIGHTERS);
  const bound = ruleBearingFighterData(fighters);
  return [match.p1, match.p2].every(id => FIGHTERS.has(id) && canonicalRulesText(bound[id]) === canonicalRulesText(stock[id]));
}
/**
 * Accepts the file only when its digest names the rules of these seats and this profile.
 * A stock file from before seat binding may still carry the full-registry token. Anything
 * else — another policy, another contact pose, another profile, another mechanics version —
 * refuses the file before a live session changes.
 */
function assertBoundRules(rules: RulesIdentity, match: MatchConfig, fighters: FighterRegistry, profile: CelsSnapshot): void {
  const bound = momentRulesIdentity(fighters, match, profile);
  if (rules.version === bound.version && rules.digest === bound.digest) return;
  const legacy = currentRulesIdentity();
  if (rules.version === legacy.version && rules.digest === legacy.digest) {
    if (seatsMatchStock(fighters, match)) return;
    throw new SnapshotError('Снимок: момент записан до привязки правил к составу; правила этого состава нельзя подтвердить. Экспортируйте момент заново на текущей сборке.');
  }
  if (rules.version !== bound.version) {
    throw new SnapshotError(`Снимок: момент записан другими правилами боя — версия механики ${rules.version} вместо ${bound.version}.`);
  }
  const baseline = momentRulesIdentity(fighters, match, baselineCelsSnapshot());
  if (rules.digest === baseline.digest) {
    throw new SnapshotError('Снимок: профиль приёмов в файле не совпадает с правилами, под которыми момент записан.');
  }
  throw new SnapshotError('Снимок: момент записан другими правилами боя — урон, приёмы, команды, сложность или геометрия изменились после записи.');
}

const copyAction = (action: SnapshotAction): SnapshotAction => ({ ...action, ...(action.contacts ? { contacts: [...action.contacts] } : {}), ...(action.sky ? { sky: { ...action.sky } } : {}) });
const fighterData = (f: Fighter): SnapshotFighter => ({ ...f, action: f.action ? copyAction(f.action) : null });
const copyGetup = (getup: Getup): Getup => ({ policy: getup.policy ? { ...getup.policy } : null, state: getup.state ? { ...getup.state } : null });
const copyShot = (shot: ShotState): ShotState => ({
  ammo: { ...shot.ammo },
  pending: { player: shot.pending.player ? { ...shot.pending.player } : null, worker: shot.pending.worker ? { ...shot.pending.worker } : null },
  active: shot.active.map(flight => ({ ...flight })),
});
const copyFolder = (folder: FolderState): FolderState => ({
  pending: { player: folder.pending.player ? { ...folder.pending.player } : null, worker: folder.pending.worker ? { ...folder.pending.worker } : null },
  active: folder.active.map(flight => ({ ...flight })),
});
const copyBrick = (brick: BrickState): BrickState => ({
  pending: { player: brick.pending.player ? { ...brick.pending.player } : null, worker: brick.pending.worker ? { ...brick.pending.worker } : null },
  active: brick.active.map(flight => ({ ...flight })),
});
const copyScream = (scream: ScreamState): ScreamState => ({
  waves: scream.waves.map(wave => ({ ...wave })),
  seq: scream.seq,
});
const copyCooldowns = (cooldowns: CooldownState): CooldownState => ({
  shot: { ...cooldowns.shot },
  dogSummon: { ...cooldowns.dogSummon },
  brickToss: { ...cooldowns.brickToss },
  starlight: { ...cooldowns.starlight },
});
/** Serializes the current training moment with the current move profile; the fight itself is not changed. */
export function serializeTrainingSnapshot(s: FightView, options: SnapshotOptions): string {
  const copy = copyTraining(s);
  const p2: SnapshotSeatRuntime = { combo: copy.p2.combo, comboTime: copy.p2.comboTime, comboDamage: copy.p2.comboDamage,
    comboActive: copy.p2.comboActive, hits: copy.p2.hits, blocked: copy.p2.blocked, linkDelay: copy.p2.linkDelay,
    lightHand: copy.p2.lightHand,
    sequence: { total: copy.p2.sequence.total, airborne: copy.p2.sequence.airborne, handback: copy.p2.sequence.handback },
    getup: copyGetup(copy.p2.getup) };
  const state: SnapshotState = {
    difficulty: copy.difficulty, time: copy.time, remaining: copy.remaining, hitstop: copy.hitstop, aiWait: copy.aiWait, aiTurn: copy.aiTurn,
    combo: copy.combo, comboTime: copy.comboTime, comboDamage: copy.comboDamage, linkDelay: copy.linkDelay, hits: copy.hits, blocked: copy.blocked, lightHand: copy.lightHand, heavyHand: copy.heavyHand,
    comboActive: copy.comboActive, series: copy.series, training: { dummy: copy.training.dummy, firstHit: copy.training.firstHit, gap: copy.training.gap },
    brain: { ...copy.brain }, player: fighterData(copy.player), worker: fighterData(copy.worker), transfer: copy.transfer ? { ...copy.transfer } : null,
    getup: copyGetup(copy.getup), p2, dirtFlick: copyDirtFlick(copy.dirtFlick), ticket: copyTicket(copy.ticket), queue: copyQueue(copy.queue), stool: copyStool(copy.stool), banditWave: copyBanditWave(copy.banditWave ?? { active: [], seq: 0, lastExec: { player: 0, worker: 0 } }), banditTile: copyBanditTile(copy.banditTile ?? emptyBanditTile()), banditNineCan: copyBanditNineCan(copy.banditNineCan ?? emptyBanditNineCan()), sideThrow: copy.sideThrow?.live ? { live: { ...copy.sideThrow.live } } : initialSideThrowState(), backToMark: copy.backToMark?.live ? { live: { ...copy.backToMark.live } } : initialBackToMarkState(), lastDance: copy.lastDance?.live ? { live: { ...copy.lastDance.live } } : initialLastDanceState(), umbrella: copyUmbrella(copy.umbrella), umbrellaFlight: copyUmbrellaFlight(copy.umbrellaFlight), umbrellaBoomerang: copyUmbrellaBoomerang(copy.umbrellaBoomerang), hotSet: copyHotSet(copy.hotSet), trolley: copyTrolley(copy.trolley), shot: copyShot(copy.shot), folder: copyFolder(copy.folder), brickToss: copyBrick(copy.brickToss), scream: copyScream(copy.scream), dogSummon: copyDogSummon(copy.dogSummon), cooldowns: copyCooldowns(copy.cooldowns), actionSeq: copy.actionSeq,
    dashResidual: copy.dashResidual,
    animator: { p1: { ...copy.animator.p1 }, p2: { ...copy.animator.p2 } },
    tactics: structuredClone(copy.tactics),
    slider: { p1: { ...copy.slider.p1 }, p2: { ...copy.slider.p2 } },
    bandit: { p1: { ...copy.bandit.p1 }, p2: { ...copy.bandit.p2 } },
    grandma: { p1: { ...copy.grandma.p1 }, p2: { ...copy.grandma.p2 } },
    angelika: { p1: { ...copy.angelika.p1 }, p2: { ...copy.angelika.p2 } },
    hairWhirl: { live: copy.hairWhirl.live ? { ...copy.hairWhirl.live } : null, locked: { ...copy.hairWhirl.locked } },
    sequence: { total: copy.sequence.total, airborne: copy.sequence.airborne, handback: copy.sequence.handback },
  };
  const session = sessionOf(s);
  const profile = JSON.parse(serializeMovesProfile(session.profile())) as MovesProfile;
  return JSON.stringify({ kind: SNAPSHOT_KIND, version: SNAPSHOT_VERSION,
    rules: momentRulesIdentity(session.fighters, copy.match, session.profile()),
    match: { p1: copy.match.p1, p2: copy.match.p2, controllers: { ...copy.match.controllers } },
    options: { ...options }, profile, state }, null, 2);
}
/** File name with the moment context (difficulty, dummy, fight time) and no paths. */
export function trainingSnapshotFileName(s: FightView): string {
  return `mu-boxer-moment-${s.difficulty}-${s.training.dummy}-${s.time.toFixed(1)}s.json`;
}
/** Parses and validates the whole file together with its embedded profile; nothing is applied. */
export function parseTrainingSnapshot(text: string, options: ParseSnapshotOptions = {}): TrainingSnapshot {
  const fighters = options.fighters ?? FIGHTERS;
  if (text.length > MAX_SNAPSHOT_BYTES) throw new SnapshotError('Файл момента больше 512 КБ.');
  let root: unknown;
  try { root = JSON.parse(text); } catch { throw new SnapshotError('Файл не содержит корректный JSON.'); }
  const s = scope('Снимок'), v = s.object(root, 'Снимок');
  s.keys(v, ['kind', 'version', 'rules', 'match', 'options', 'profile', 'state']);
  if (v.kind !== SNAPSHOT_KIND) throw new SnapshotError('Это не файл момента тренировки.');
  if (v.version !== SNAPSHOT_VERSION) throw new SnapshotError(`Неподдерживаемая версия снимка: ${String(v.version)}.`);
  const rules = readRulesIdentity(v.rules);
  // An older mechanics version is refused before the profile. Those files predate moves the
  // current profile requires, and the refusal names the two versions.
  if (rules.version !== RULES_IDENTITY_VERSION) {
    throw new SnapshotError(`Снимок: момент записан другими правилами боя — версия механики ${rules.version} вместо ${RULES_IDENTITY_VERSION}.`);
  }
  const profile = validateMovesProfile(v.profile);
  // A file before #516 carries no composition: it predates registered lineups and
  // keeps the legacy default pair under the same version and rules checks.
  const match = v.match === undefined ? legacyMatch() : parseMatch(v.match, fighters);
  // The candidate is sealed to this registry. A later restore cannot swap the policy
  // or the contact geometry in through another registry argument.
  assertBoundRules(rules, match, fighters, profile);
  return { options: parseOptions(v.options), state: parseState(v.state, profile, match, fighters), profile, rules, match, fighters };
}
/** Builds a training fight in the fighting phase from a validated snapshot; input, buffer, chain queue, commands and events start empty. */
export function restoreTrainingSnapshot(snapshot: TrainingSnapshot): Fight {
  const { state, match, fighters } = snapshot;
  // The seats rebuild by the recorded identities: the same fighters sit in the same
  // slots, with the vitals, policies and wake-up their descriptors declare (#516).
  const s = createFightState(state.difficulty, true, match, fighters);
  const fighter = (f: SnapshotFighter): Fighter => ({ ...f, action: f.action ? copyAction(f.action) : null });
  const restored: Fight = {
    ...s, phase: 'fighting', resume: 'fighting', ending: null, countdown: 0,
    time: state.time, remaining: state.remaining, hitstop: state.hitstop, aiWait: state.aiWait, aiTurn: state.aiTurn, combo: state.combo,
    comboTime: state.comboTime, comboDamage: state.comboDamage, linkDelay: state.linkDelay, hits: state.hits, blocked: state.blocked, lightHand: state.lightHand, heavyHand: state.heavyHand, comboActive: state.comboActive,
    training: { enabled: true, ...state.training },
    // The hit history (#407) is copied cell by cell: a restored moment keeps its memory and two restores of one file never share it.
    brain: { ...state.brain, history: state.brain.history.map(r => ({ ...r })), prepared: state.brain.prepared ? { ...state.brain.prepared } : null },
    actionSeq: state.actionSeq ?? 0,
    player: fighter(state.player), worker: fighter(state.worker),
    transfer: state.transfer ? { ...state.transfer } : null, getup: copyGetup(state.getup), dirtFlick: copyDirtFlick(state.dirtFlick), ticket: copyTicket(state.ticket), queue: copyQueue(state.queue), stool: copyStool(state.stool ?? { ground: { player: null, worker: null }, active: [] }), banditWave: copyBanditWave(state.banditWave ?? { active: [], seq: 0, lastExec: { player: 0, worker: 0 } }), banditTile: copyBanditTile(state.banditTile ?? emptyBanditTile()), banditNineCan: copyBanditNineCan(state.banditNineCan ?? emptyBanditNineCan()),
    sideThrow: state.sideThrow?.live ? { live: { ...state.sideThrow.live } } : initialSideThrowState(),
    backToMark: state.backToMark?.live ? { live: { ...state.backToMark.live } } : initialBackToMarkState(),
    lastDance: state.lastDance?.live ? { live: { ...state.lastDance.live } } : initialLastDanceState(),
    umbrella: copyUmbrella(state.umbrella ?? initialUmbrellaState()),
    umbrellaFlight: copyUmbrellaFlight(state.umbrellaFlight ?? initialUmbrellaFlightState()),
    umbrellaBoomerang: copyUmbrellaBoomerang(state.umbrellaBoomerang ?? initialUmbrellaBoomerangState()),
    hotSet: copyHotSet(state.hotSet ?? initialHotSetState()),
    trolley: copyTrolley(state.trolley ?? initialTrolleyState()),
    shot: copyShot(state.shot),
    folder: copyFolder(state.folder),
    brickToss: copyBrick(state.brickToss ?? initialBrickState()),
    scream: copyScream(state.scream ?? initialScreamState()),
    dogSummon: copyDogSummon(state.dogSummon),
    cooldowns: copyCooldowns(state.cooldowns),
    // The Animator's repeat guard (#906) rides in the file: the restored seat keeps the choice
    // the uninterrupted session had and never opens a second pounce the original would not start.
    animator: structuredClone(state.animator),
    tactics: structuredClone(state.tactics ?? initialTactics()),
    slider: { p1: { ...state.slider.p1 }, p2: { ...state.slider.p2 } },
    bandit: { p1: { ...(state.bandit ?? initialBanditMemory()).p1 }, p2: { ...(state.bandit ?? initialBanditMemory()).p2 } },
    grandma: { p1: { ...(state.grandma ?? initialGrandmaMemory()).p1 }, p2: { ...(state.grandma ?? initialGrandmaMemory()).p2 } },
    angelika: { p1: { ...(state.angelika ?? initialAngelikaMemory()).p1 }, p2: { ...(state.angelika ?? initialAngelikaMemory()).p2 } },
    hairWhirl: state.hairWhirl
      ? { live: state.hairWhirl.live ? { ...state.hairWhirl.live } : null, locked: { ...state.hairWhirl.locked } }
      : initialHairWhirlState(),
    dashResidual: state.dashResidual ?? false,
    events: [], comboQueue: [], commands: commandState(), held: idleInput(), buffered: null, series: [...state.series],
  };
  // The defender-side sequence budgets (#818) ride in the file; a file before them keeps both seats fresh.
  if (state.sequence) restored.sequence = { ...state.sequence };
  // The AI seat's landed-hit bookkeeping rides in the file; its input artifacts stay freshly empty.
  if (state.p2) Object.assign(restored.p2, state.p2);
  if (state.p2?.sequence) restored.p2.sequence = { ...state.p2.sequence };
  if (state.p2?.getup) restored.p2.getup = copyGetup(state.p2.getup);
  else restored.p2.sequence = freshSequence();
  new FightSession(state.difficulty, true, restored, createMoveCatalog(snapshot.profile), match, fighters);
  return restored;
}
