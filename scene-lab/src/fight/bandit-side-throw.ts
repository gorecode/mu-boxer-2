import { combatData } from './combat-data.ts';
import { difficultyProfiles } from './difficulty.ts';
import { BANDIT_SCALE } from './fighter-scale.ts';
import { clamp } from './math.ts';
import { celAt, moves as baselineMoves, type MoveCatalog } from './moves.ts';
import { acceptContact, planContact } from './sequence.ts';
import { seatRuntime } from './state.ts';
import type { CombatContext } from './context.ts';
import type { BanditThrowLive, Fight, Seat, SideThrowState } from './types.ts';

/**
 * Bandit's Close grab and side throw («На другую сторону», #1124): one
 * standing command throw on relative Forward → Back + Light. An open-arms tell
 * leads to one short front-only catch (`grab-hold`, active cel); a valid catch
 * aligns the victim to the registered hand socket through the attached hold
 * and turn (`grab-turn`), then the release arc throws the victim to the
 * opposite side into an ordinary knockdown and wake-up. Near a wall where the
 * fair side swap landing cannot fit, the same release lands on a bounded
 * same-side knockdown. Damage is applied once at the release boundary; facing
 * resolves only after the release when the victim lands.
 */

export type FighterId = 'player' | 'worker';

/** Handoff-registration grip/release sockets in world px (CALIBRATION = 1.0). */
export const SIDE_THROW_SOCKETS = {
  hold: { x: 103.95, height: 215.82 },
  turn: { x: 56.916, height: 293.454 },
  release: { x: -98.739, height: 162.18 },
} as const;

/** Runtime scale of the approved Bandit drawings (#1160). */
export const SIDE_THROW_SCALE = BANDIT_SCALE;
/** Victim torso reference used to align the victim root to the hand socket. */
export const SIDE_THROW_HOLD_BODY_CENTER = 270;
/** Shared fair side-swap clearance and landing composition band. */
export const SIDE_THROW_CLEARANCE = 200;
export const SIDE_THROW_BAND_LOW = 350;
export const SIDE_THROW_BAND_HIGH = 1250;
export const SIDE_THROW_BODY_GAP = 140;
/** Peak of the release arc added over the straight line from hold to landing. */
export const SIDE_THROW_ARC_PEAK = 125;

export interface SideThrowBoundaries {
  /** Start of `grab-open` windup. */
  readonly start: number;
  /** Start of the active `grab-hold` catch window. */
  readonly catchStart: number;
  /** End of the active catch window. */
  readonly catchEnd: number;
  /** Start of `grab-turn` hold. */
  readonly turn: number;
  /** Release boundary: victim leaves the hands, damage applies once. */
  readonly release: number;
  /** Victim landing and start of the idle-a recovery; facing resolves here. */
  readonly landing: number;
  /** Same as `landing`; the stance recovery begins here. */
  readonly recoveryStart: number;
  /** Total authored clip length. */
  readonly total: number;
}

export function sideThrowBoundaries(catalog: MoveCatalog = baselineMoves): SideThrowBoundaries {
  const cels = catalog.banditSideThrow.cels;
  if (cels.length !== 6) throw new RangeError('Side throw requires the registered six-cel clip');
  const phases = cels.map(cel => cel.phase).join(',');
  const poses = cels.map(cel => cel.pose).join(',');
  if (phases !== 'windup,active,settle,settle,settle,recovery' || poses !== '0,1,2,3,3,4') {
    throw new RangeError('Side throw requires the registered six-cel grab-open/grab-hold/grab-turn/grab-release/idle clip');
  }
  const sum = (from: number, to: number): number => cels.slice(from, to).reduce((total, cel) => total + cel.duration, 0);
  const round = (value: number): number => Math.round(value * 1e9) / 1e9;
  const catchStart = round(sum(0, 1)), catchEnd = round(sum(0, 2)), turn = catchEnd;
  const release = round(sum(0, 3)), landing = round(sum(0, 5));
  return {
    start: 0, catchStart, catchEnd, turn, release, landing, recoveryStart: landing, total: round(sum(0, cels.length)),
  };
}

export interface SideThrowSocket {
  readonly x: number;
  readonly height: number;
}

/** Calibrated world socket of the pose slot (0/1 hold grip, 2 turn grip, 3 release point). */
export function sideThrowSocket(pose: number, scale: number = SIDE_THROW_SCALE): SideThrowSocket {
  const raw = pose <= 1 ? SIDE_THROW_SOCKETS.hold
    : pose === 2 ? SIDE_THROW_SOCKETS.turn
      : SIDE_THROW_SOCKETS.release;
  return { x: raw.x * scale, height: raw.height * scale };
}

/** Victim root aligned to the hand socket of the live hold/turn pose. */
export function sideThrowHoldPosition(attackerX: number, facing: 1 | -1, pose: number, scale: number = SIDE_THROW_SCALE): { x: number; y: number } {
  const socket = sideThrowSocket(pose, scale);
  return {
    x: attackerX + facing * socket.x,
    y: Math.max(0, socket.height - SIDE_THROW_HOLD_BODY_CENTER),
  };
}

export interface SideThrowLanding {
  readonly swap: boolean;
  readonly landingX: number;
}

function legalLanding(attackerX: number, facing: 1 | -1, x: number): boolean {
  return x >= SIDE_THROW_BAND_LOW && x <= SIDE_THROW_BAND_HIGH
    && x >= combatData.arena.minX && x <= combatData.arena.maxX
    && Math.abs(x - attackerX) >= SIDE_THROW_BODY_GAP;
}

/**
 * Committed landing plan computed at catch time: a fair side swap when the
 * opposite-side slot fits inside the arena walls and shared composition band,
 * otherwise a bounded same-side landing clamped into the same band.
 */
export function sideThrowLandingPlan(attackerX: number, facing: 1 | -1): SideThrowLanding {
  const swapX = attackerX - facing * SIDE_THROW_CLEARANCE;
  if (legalLanding(attackerX, facing, swapX)) return { swap: true, landingX: swapX };
  const low = Math.max(SIDE_THROW_BAND_LOW, combatData.arena.minX);
  const high = Math.min(SIDE_THROW_BAND_HIGH, combatData.arena.maxX);
  let sameX = clamp(attackerX + facing * SIDE_THROW_CLEARANCE, low, high);
  if (Math.abs(sameX - attackerX) < SIDE_THROW_BODY_GAP) {
    const pushed = clamp(attackerX + facing * SIDE_THROW_BODY_GAP, low, high);
    if (Math.abs(pushed - attackerX) >= Math.abs(sameX - attackerX)) sameX = pushed;
  }
  return { swap: false, landingX: sameX };
}

export function initialSideThrowState(): SideThrowState {
  return { live: null };
}

/** Clears a live hold/release and frees a held victim when it was not yet thrown. */
export function resetSideThrowState(s: Fight): void {
  const live = s.sideThrow.live;
  if (live && !live.released) {
    const victim = s[live.target];
    if (victim.reaction === 'heavy' && victim.stun > 0) {
      victim.reaction = null;
      victim.stun = 0;
      victim.invulnerable = 0;
    }
  }
  s.sideThrow.live = null;
}

const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';

/** Grounded active opponents only: stand or crouch (including held guards), never air/down/getup/stun/invulnerable. */
export function canSideThrowCatch(state: Fight, owner: FighterId, target: FighterId): boolean {
  if (state.phase !== 'fighting' || state.ending) return false;
  if (state.sideThrow.live || state.transfer) return false;
  if (state.hairWhirl?.live) return false;
  const a = state[owner], b = state[target];
  if (a.hp <= 0 || b.hp <= 0) return false;
  if (a.y !== 0 || b.y !== 0) return false;
  if (b.stun > 0 || b.reaction !== null) return false;
  if (b.invulnerable > 0 || b.dodge > 0) return false;
  if ((b.x - a.x) * a.facing <= 0) return false;
  // An active back step (walking away) leaves the short front catch even if a
  // trailing boot drawing still overlaps the hand zone: the target is no
  // longer a grounded stationary/advancing victim.
  if (b.walk !== null && b.velocity * (b.x - a.x) > 1) return false;
  if (seatRuntime(state, seatOf(target)).getup.state !== null) return false;
  return true;
}

function alignHold(context: CombatContext, live: BanditThrowLive, time: number): void {
  const s = context.state, a = s[live.owner], b = s[live.target], bnd = sideThrowBoundaries(context.moves);
  const pose = celAt('banditSideThrow', time, context.moves).cel.pose;
  const hold = sideThrowHoldPosition(a.x, live.facing, pose);
  b.x = hold.x;
  b.y = hold.y;
  b.vy = 0; b.velocity = 0; b.knockback = 0; b.walk = null;
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false;
  b.reaction = 'heavy'; b.hurt = 0; b.lowHurt = false; b.sliderJabReact = false;
  const remaining = Math.max(0, bnd.release - time) + (bnd.landing - bnd.release) + 0.05;
  b.stun = Math.max(b.stun, remaining);
  b.invulnerable = Math.max(b.invulnerable, remaining);
}

/**
 * Starts the attached hold from a valid active contact: validates the catch
 * (grounded active target in front, no live hold/transfer), plans the landing
 * slot, clears the victim's control and aligns the body to the hand socket.
 * The action becomes connected with result `hit` at catch, while damage is
 * deferred to the release boundary.
 */
export function startSideThrowCatch(context: CombatContext, owner: FighterId, target: FighterId): boolean {
  const s = context.state, a = s[owner], action = a.action, b = s[target];
  const bnd = sideThrowBoundaries(context.moves);
  if (!action || action.kind !== 'banditSideThrow' || action.connected) return false;
  if (action.time < bnd.catchStart - 1e-9 || action.time >= bnd.catchEnd - 1e-9) return false;
  if (!canSideThrowCatch(s, owner, target)) return false;
  const plan = sideThrowLandingPlan(a.x, a.facing);
  const live: BanditThrowLive = {
    owner, target, exec: action.exec ?? 0, released: false,
    facing: a.facing, swap: plan.swap, landingX: plan.landingX,
  };
  s.sideThrow.live = live;
  a.velocity = 0; a.knockback = 0; a.walk = null; a.blocking = false; a.crouch = false;
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false; b.hurt = 0;
  b.knockback = 0; b.velocity = 0; b.walk = null; b.vy = 0; b.dodge = 0;
  b.lowHurt = false; b.sliderJabReact = false; b.reaction = 'heavy';
  const rt = seatRuntime(s, seatOf(target));
  rt.comboQueue = []; rt.series = []; rt.buffered = null; rt.linkDelay = 0;
  rt.combo = 0; rt.comboTime = 0; rt.comboDamage = 0; rt.comboActive = false;
  rt.dashRequested = false; rt.dogRequested = false; rt.getup.state = null;
  context.fighter(owner).action.connect(0, false);
  alignHold(context, live, action.time);
  return true;
}

function releaseSideThrow(context: CombatContext, live: BanditThrowLive, bnd: SideThrowBoundaries): void {
  const s = context.state, a = s[live.owner], b = s[live.target];
  const m = context.moves.banditSideThrow;
  const fromSeat = seatOf(live.owner), toSeat = seatOf(live.target);
  const scale = s.match.controllers[fromSeat] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
  const damage = Math.ceil(m.damage * scale);
  context.fighter(live.target).vitality.damage(damage, s.training.enabled);
  const sequence = seatRuntime(s, toSeat).sequence;
  const plan = planContact(sequence, m.lift);
  acceptContact(sequence, plan, m.lift);
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false; b.lowHurt = false;
  b.sliderJabReact = false; b.knockback = 0; b.velocity = 0; b.walk = null; b.vy = 0;
  b.reaction = 'down';
  b.stun = m.hitstun;
  const arc = bnd.landing - bnd.release;
  b.invulnerable = Math.max(b.invulnerable, arc);
  const rt = seatRuntime(s, toSeat);
  rt.comboQueue = []; rt.series = []; rt.comboActive = false; rt.combo = 0; rt.comboDamage = 0;
  rt.getup.state = rt.getup.policy !== null && b.hp > 0
    ? { phase: b.y > 0 ? 'airborne' : 'down', armed: false, landing: b.y > 0 ? null : s.time, deadline: null, progress: 0 }
    : null;
  s.transfer = {
    victim: live.target, time: 0, duration: arc,
    startX: b.x, startY: Math.max(0, b.y), endX: live.landingX,
    peak: SIDE_THROW_ARC_PEAK, shift: 0,
  };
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
  live.released = true;
  s.events.push({
    type: 'hit', target: live.target, x: b.x, y: b.y, power: damage,
    attack: 'banditSideThrow', direction: live.facing, strike: 0,
  } as Fight['events'][number]);
}

/** Steps the live hold/release state on the unfrozen fight clock; frozen steps keep positions and never release. */
export class SideThrows {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }

  step(dt: number): void {
    const s = this.context.state;
    if (!s.sideThrow) s.sideThrow = initialSideThrowState();
    const bnd = sideThrowBoundaries(this.context.moves);
    const live = s.sideThrow.live;
    if (live) {
      const owner = s[live.owner], action = owner.action;
      if (!action || action.kind !== 'banditSideThrow' || (action.exec ?? 0) !== live.exec) {
        if (!live.released) {
          const victim = s[live.target];
          if (victim.reaction === 'heavy' && victim.stun > 0) {
            victim.reaction = null; victim.stun = 0; victim.invulnerable = 0;
          }
        } else {
          owner.facing = live.swap ? (live.facing === 1 ? -1 : 1) : live.facing;
        }
        s.sideThrow.live = null;
      } else if (!live.released) {
        if (action.time >= bnd.release - 1e-9) {
          if (dt > 0) releaseSideThrow(this.context, live, bnd);
          else alignHold(this.context, live, Math.min(action.time, bnd.release - 1e-9));
        } else {
          alignHold(this.context, live, action.time);
        }
      } else if (action.time >= bnd.landing - 1e-9) {
        owner.facing = live.swap ? (live.facing === 1 ? -1 : 1) : live.facing;
        s.sideThrow.live = null;
      }
    }
    for (const slot of ['player', 'worker'] as const) {
      const action = s[slot].action;
      if (!action || action.kind !== 'banditSideThrow' || action.connected) continue;
      if (s.sideThrow.live && s.sideThrow.live.owner === slot) continue;
      if (action.time >= bnd.catchEnd - 1e-9 && action.time < bnd.landing - 1e-9) action.time = bnd.landing;
    }
  }

  clearForRound(): void {
    resetSideThrowState(this.context.state);
  }
}

/** Healthy victim action helper for tests/exports: whether a seat is currently held by the throw. */
export function sideThrowHeldVictim(s: Fight): FighterId | null {
  const live = s.sideThrow?.live;
  return live && !live.released ? live.target : null;
}
