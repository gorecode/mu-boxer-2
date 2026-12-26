import { combatData } from './combat-data.ts';
import { difficultyProfiles } from './difficulty.ts';
import { fighterGeometry } from './geometry.ts';
import { clamp } from './math.ts';
import { celAt, moves as baselineMoves, type MoveCatalog } from './moves.ts';
import { acceptContact, planContact } from './sequence.ts';
import { seatRuntime } from './state.ts';
import { LAST_DANCE_ANKLES } from './angelika-last-dance-paths.ts';
import { WHIP_CLIPS } from './angelika-whip.ts';
import type { CombatContext } from './context.ts';
import type { Fight, FightView, LastDanceLive, LastDanceState, Seat } from './types.ts';

/**
 * Angelika's Last Dance («Последний танец», #1188): one standing command catch
 * on relative Down → Back + Heavy. The low cast travels from the closed fist
 * (`draw` → `cast`, interruptible windup), one short ground-level window
 * (`latch`, the single active cel) takes an eligible grounded rival in forward
 * ankle range, the loop tightens (`cinch`, brief latch), one committed backward
 * tug pulls the caught foot toward Angelika by the authored rope travel
 * (`pull`), the release clears the loop before floor impact and hands the rival
 * into an ordinary same-side knockdown and wake-up. A legal low guard takes the
 * normal block response and never starts the latch; a jump, a downed, a
 * protected, an invulnerable or an out-of-range rival is not caught at all, and
 * a whiff or a block retracts the lash into a punishable recovery.
 *
 * The caught rival rides the authored rope: its leading ankle socket is aligned
 * to the calibrated ankle point of the live cel, so the fixed-length lash, the
 * closed loop and the drawn foot stay one picture. The travel is bounded by the
 * authored retraction, by the arena walls, by the body gap to Angelika and by
 * `LAST_DANCE_MAX_PULL`, so no side switch, no crossing and no wall clip is
 * possible. Damage and the fall resolve exactly once at the release boundary.
 */

export type FighterId = 'player' | 'worker';

/** Body gap the caught rival keeps from Angelika's root; the pull never closes it. */
export const LAST_DANCE_BODY_GAP = 140;
/** Largest distance the tug may move the caught rival from its catch position, in arena px. */
export const LAST_DANCE_MAX_PULL = 220;
/** Authored backward fall of the released rival, in arena px; clamped by the arena walls. */
export const LAST_DANCE_FALL_BACK = 57;
/** Upward velocity of the released rival's standard ballistic knockdown hop, in px/s; the loop has already cleared before floor impact. */
export const LAST_DANCE_FALL_LIFT = 230;

export interface LastDanceBoundaries {
  /** Start of the interruptible windup. */
  readonly start: number;
  /** Start of the single active low catch window. */
  readonly catchStart: number;
  /** End of the active catch window. */
  readonly catchEnd: number;
  /** Start of the committed tug; an interruption before it clears the latch. */
  readonly tug: number;
  /** Release boundary: the loop clears, damage and the fall resolve once. */
  readonly release: number;
  /** Where an unconnected action retracts: the lash folds back without a rival. */
  readonly retract: number;
  /** Rival landing and start of the stance recovery. */
  readonly landing: number;
  /** Start of the reused idle stance recovery. */
  readonly recovery: number;
  /** Total authored clip length. */
  readonly total: number;
}

export function lastDanceBoundaries(catalog: MoveCatalog = baselineMoves): LastDanceBoundaries {
  const cels = catalog.angelikaLastDance.cels;
  if (cels.length !== 9) throw new RangeError('Last Dance requires the registered nine-cel clip');
  const phases = cels.map(cel => cel.phase).join(',');
  const poses = cels.map(cel => cel.pose).join(',');
  if (phases !== 'windup,windup,active,settle,settle,settle,settle,recovery,recovery'
    || poses !== '2,1,1,1,2,2,2,0,0') {
    throw new RangeError('Last Dance requires the registered draw/cast/latch/cinch/pull/release/fold/idle clip');
  }
  const sum = (from: number, to: number): number => cels.slice(from, to).reduce((total, cel) => total + cel.duration, 0);
  const round = (value: number): number => Math.round(value * 1e9) / 1e9;
  return {
    start: 0,
    catchStart: round(sum(0, 2)),
    catchEnd: round(sum(0, 3)),
    tug: round(sum(0, 4)),
    release: round(sum(0, 5)),
    retract: round(sum(0, 5)),
    landing: round(sum(0, 7)),
    recovery: round(sum(0, 7)),
    total: round(sum(0, cels.length)),
  };
}

export function initialLastDanceState(): LastDanceState {
  return { live: null };
}

/** Clears a live latch and frees a held rival when the release has not happened yet. */
export function resetLastDanceState(s: Fight): void {
  const live = s.lastDance?.live;
  if (live && live.stage !== 'released') freeHeldVictim(s, live.target);
  if (s.lastDance) s.lastDance.live = null;
}

function freeHeldVictim(s: Fight, target: FighterId): void {
  const victim = s[target];
  if (victim.reaction === 'heavy' && victim.stun > 0) {
    victim.reaction = null;
    victim.stun = 0;
    victim.invulnerable = 0;
  }
}

const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';

/** Grounded active opponents only: never air/down/getup/stun/protected and never behind the caster. */
export function canLastDanceCatch(state: Fight, owner: FighterId, target: FighterId): boolean {
  if (state.phase !== 'fighting' || state.ending) return false;
  if (state.lastDance?.live || state.sideThrow?.live || state.backToMark?.live || state.transfer) return false;
  if (state.hairWhirl?.live) return false;
  const a = state[owner], b = state[target];
  if (a.hp <= 0 || b.hp <= 0) return false;
  if (a.y !== 0 || b.y !== 0) return false;
  if (b.stun > 0 || b.reaction !== null) return false;
  if (b.invulnerable > 0 || b.dodge > 0) return false;
  if ((b.x - a.x) * a.facing <= 0) return false;
  // An active step away leaves the short forward ankle range: the rival is withdrawing.
  if (b.walk !== null && b.velocity * (b.x - a.x) > 1) return false;
  if (seatRuntime(state, seatOf(target)).getup.state !== null) return false;
  return true;
}

/**
 * The leading ankle socket of the caught rival, read from its own registered
 * contact geometry: the front edge of its lowest envelope band at that band's
 * mid height. Every roster fighter answers with its own proportions.
 */
export function lastDanceAnkleSocket(context: CombatContext, target: FighterId): { dx: number; height: number } {
  const s = context.state, b = s[target], a = s[target === 'player' ? 'worker' : 'player'];
  const character = s.match[seatOf(target)];
  const geometry = fighterGeometry(b, character === 'worker', context.moves, character, context.fighters);
  const lowest = geometry.hurt.reduce((lowest, box) => (box.bottom < lowest.bottom ? box : lowest));
  const front = a.x >= b.x ? lowest.right : lowest.left;
  return { dx: Math.abs(front - b.x), height: (lowest.bottom + lowest.top) / 2 };
}

/** The calibrated ankle point of the live cel, or `null` while the cel carries no caught loop. */
function ankleAt(time: number, catalog: MoveCatalog): readonly [number, number] | null {
  const { index } = celAt('angelikaLastDance', time, catalog);
  const step = WHIP_CLIPS.angelikaLastDance!.celSteps[index];
  if (step === null || step === undefined) return null;
  return LAST_DANCE_ANKLES[step] ?? null;
}

/**
 * Aligns the caught rival to the authored rope: its leading ankle socket sits
 * on the calibrated ankle point of the live cel. The travel is clamped by the
 * arena walls, by the body gap to Angelika and by the bounded pull, so a wall,
 * a corner or a short gap limits the displacement instead of clipping.
 */
function alignLink(context: CombatContext, live: LastDanceLive, time: number): void {
  const s = context.state, a = s[live.owner], b = s[live.target];
  const bnd = lastDanceBoundaries(context.moves);
  const ankle = ankleAt(Math.min(time, bnd.release - 1e-9), context.moves);
  if (ankle) {
    const low = combatData.arena.minX, high = combatData.arena.maxX;
    let x = clamp(a.x + a.facing * (ankle[0] + live.ankleDx), low, high);
    if ((x - a.x) * a.facing < LAST_DANCE_BODY_GAP) x = clamp(a.x + a.facing * LAST_DANCE_BODY_GAP, low, high);
    const delta = x - live.catchX;
    if (Math.abs(delta) > LAST_DANCE_MAX_PULL) x = clamp(live.catchX + Math.sign(delta) * LAST_DANCE_MAX_PULL, low, high);
    b.x = x;
  }
  b.y = 0; b.vy = 0; b.velocity = 0; b.knockback = 0; b.walk = null;
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false;
  b.reaction = 'heavy'; b.hurt = 0; b.lowHurt = false; b.sliderJabReact = false;
  b.facing = (a.x - b.x) >= 0 ? 1 : -1;
  const remaining = Math.max(0, bnd.release - time) + (bnd.landing - bnd.release) + 0.05;
  b.stun = Math.max(b.stun, remaining);
  b.invulnerable = Math.max(b.invulnerable, remaining);
}

/**
 * Starts the latch from a valid active contact: validates the catch (grounded
 * active rival in forward ankle range, no live link/transfer), reads the
 * rival's ankle socket and clears its control. The action becomes connected
 * with result `hit` at the catch, while damage and the fall are deferred to the
 * release boundary.
 */
export function startLastDanceCatch(context: CombatContext, owner: FighterId, target: FighterId): boolean {
  const s = context.state, a = s[owner], action = a.action, b = s[target];
  const bnd = lastDanceBoundaries(context.moves);
  if (!action || action.kind !== 'angelikaLastDance' || action.connected) return false;
  if (action.time < bnd.catchStart - 1e-9 || action.time >= bnd.catchEnd - 1e-9) return false;
  if (!canLastDanceCatch(s, owner, target)) return false;
  const socket = lastDanceAnkleSocket(context, target);
  const live: LastDanceLive = {
    owner, target, exec: action.exec ?? 0, stage: 'latched', facing: a.facing,
    catchX: b.x, ankleDx: socket.dx, ankleHeight: socket.height,
  };
  s.lastDance.live = live;
  a.velocity = 0; a.knockback = 0; a.walk = null; a.blocking = false; a.crouch = false;
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false; b.hurt = 0;
  b.knockback = 0; b.velocity = 0; b.walk = null; b.vy = 0; b.dodge = 0;
  b.lowHurt = false; b.sliderJabReact = false; b.reaction = 'heavy';
  const rt = seatRuntime(s, seatOf(target));
  rt.comboQueue = []; rt.series = []; rt.buffered = null; rt.linkDelay = 0;
  rt.combo = 0; rt.comboTime = 0; rt.comboDamage = 0; rt.comboActive = false;
  rt.dashRequested = false; rt.dogRequested = false; rt.getup.state = null;
  context.fighter(owner).action.connect(0, false);
  alignLink(context, live, action.time);
  return true;
}

/** The confirmed tug resolves damage and the same-side fall exactly once. */
function releaseLastDance(context: CombatContext, live: LastDanceLive): void {
  const s = context.state, a = s[live.owner], b = s[live.target];
  const m = context.moves.angelikaLastDance;
  const fromSeat = seatOf(live.owner), toSeat = seatOf(live.target);
  const scale = s.match.controllers[fromSeat] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
  const damage = Math.ceil(m.damage * scale);
  context.fighter(live.target).vitality.damage(damage, s.training.enabled);
  const sequence = seatRuntime(s, toSeat).sequence;
  const plan = planContact(sequence, m.lift);
  acceptContact(sequence, plan, m.lift);
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false; b.lowHurt = false;
  b.sliderJabReact = false; b.knockback = 0; b.velocity = 0; b.walk = null; b.vy = 0; b.dodge = 0;
  // Standard knockdown fall and landing/get-up path (same fields and flight owner as an ordinary `down` contact):
  // the rival leaves the ground with a bounded backward fall velocity and a modest hop, and `motion.flight`
  // lands the body on the floor before `stepSeatGetup` starts the down hold and get-up.
  b.y = Math.max(0.1, b.y);
  b.vy = LAST_DANCE_FALL_LIFT;
  b.knockback = a.facing * LAST_DANCE_FALL_BACK * 12;
  b.reaction = 'down';
  b.stun = m.hitstun;
  b.hurt = 0.28;
  b.invulnerable = 0.19;
  const rt = seatRuntime(s, toSeat);
  rt.comboQueue = []; rt.series = []; rt.comboActive = false; rt.combo = 0; rt.comboDamage = 0;
  rt.getup.state = rt.getup.policy !== null && b.hp > 0
    ? { phase: 'airborne', armed: false, landing: null, deadline: null, progress: 0 }
    : null;
  const attacker = seatRuntime(s, fromSeat);
  attacker.hits++;
  attacker.combo = 1;
  attacker.comboDamage = damage;
  attacker.comboTime = 1.05;
  attacker.comboActive = true;
  attacker.linkDelay = combatData.commands.combo.delay;
  if (s.training.enabled && live.target === 'worker') s.training.firstHit = true;
  a.stop = Math.max(a.stop, m.stop[0]);
  b.stop = Math.max(b.stop, m.stop[1]);
  live.stage = 'released';
  s.events.push({
    type: 'hit', target: live.target, x: b.x, y: b.y, power: damage,
    attack: 'angelikaLastDance', direction: live.facing, strike: 0,
  } as Fight['events'][number]);
}

/** Steps the live latch/tug/release state on the unfrozen fight clock; frozen steps keep positions and never release. */
export class LastDances {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }

  step(dt: number): void {
    const s = this.context.state;
    if (!s.lastDance) s.lastDance = initialLastDanceState();
    const bnd = lastDanceBoundaries(this.context.moves);
    const live = s.lastDance.live;
    if (live) {
      const owner = s[live.owner], action = owner.action;
      const active = !!action && action.kind === 'angelikaLastDance' && (action.exec ?? 0) === live.exec;
      if (!active) {
        // An interruption before the committed tug clears the latch and releases
        // the rival; a committed tug still resolves its one damage and fall.
        if (live.stage === 'latched') freeHeldVictim(s, live.target);
        else if (live.stage === 'tugging' && dt > 0) releaseLastDance(this.context, live);
        s.lastDance.live = null;
      } else if (live.stage !== 'released') {
        if (action.time >= bnd.release - 1e-9) {
          if (dt > 0) releaseLastDance(this.context, live);
          else alignLink(this.context, live, Math.min(action.time, bnd.release - 1e-9));
        } else {
          if (action.time >= bnd.tug - 1e-9) live.stage = 'tugging';
          alignLink(this.context, live, action.time);
        }
      } else if (action.time >= bnd.recovery - 1e-9) {
        s.lastDance.live = null;
      }
    }
    // A whiff that caught nobody retracts on the unfrozen clock: the closed catch
    // window jumps to the release cel, so a whiff never plays the tug. A blocked
    // cast keeps its ordinary block response and hitstop clock untouched.
    for (const slot of ['player', 'worker'] as const) {
      const action = s[slot].action;
      if (dt <= 0 || !action || action.kind !== 'angelikaLastDance' || action.connected) continue;
      if (s.lastDance.live && s.lastDance.live.owner === slot) continue;
      if (action.time >= bnd.catchEnd - 1e-9 && action.time < bnd.retract - 1e-9) action.time = bnd.retract;
    }
  }

  clearForRound(): void {
    resetLastDanceState(this.context.state);
  }
}

/** Healthy rival action helper for tests/exports: whether a seat is currently latched by Last Dance. */
export function lastDanceHeldVictim(s: FightView): FighterId | null {
  const live = s.lastDance?.live;
  return live && live.stage !== 'released' ? live.target : null;
}
