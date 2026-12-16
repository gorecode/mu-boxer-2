import { combatData } from './combat-data.ts';
import { difficultyProfiles } from './difficulty.ts';
import { aiWorkerControlled, clearPreparedDefense, recordOpponentHit } from './hit-memory.ts';
import { fighterFaceZones, fighterGeometry } from './geometry.ts';
import { seatRuntime } from './state.ts';
import { acceptContact, acceptGuardRefresh, handback, planContact } from './sequence.ts';
import { releaseHeldVictim } from './dog.ts';
import type { MoveDefinition } from './moves.ts';
import type { CombatContext, FighterId } from './context.ts';
import type { Box } from './moves.ts';
import type { DirtFlick, DirtFlickOutcome, ProjectileEvent, Seat } from './types.ts';

/** One gathered dirt-clod contact, waiting in the same pre-damage list as the melee contacts of the step. */
export interface DirtFlickContact {
  projectile: DirtFlick; victim: FighterId; outcome: DirtFlickOutcome;
  /** Actual contact point along this step's swept path. */
  x: number; y: number; direction: 1 | -1;
}
interface Sweep { fromX: number; fromY: number; toX: number; toY: number }

const EPS = 1e-9;
const OWNERS = ['player', 'worker'] as const;
const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';
/** The existing hurt response of a light non-launch hit, carrying the confirmed face stun instead of move data. */
const faceHit = (stun: number): MoveDefinition => ({
  cels: [], windup: 0, active: 0, recovery: 0, range: 0,
  damage: 0, level: 'high', push: 0, hitstun: stun, stop: [0, .04], reaction: 'light', lift: 0,
});

/**
 * First path parameter t in [0, 1] where the clod center segment, grown by the clod radius,
 * enters the box; null when the swept volume misses. Pure slab test, identical for any motion
 * direction, so mirror, wall and vertical steps resolve the same way.
 */
export function entryT(sweep: Sweep, box: Box, radius: number): number | null {
  let enter = 0, exit = 1;
  for (const [from, to, lo, hi] of [
    [sweep.fromX, sweep.toX, box.left - radius, box.right + radius],
    [sweep.fromY, sweep.toY, box.bottom - radius, box.top + radius],
  ] as const) {
    const delta = to - from;
    if (Math.abs(delta) < EPS) {
      if (from < lo - EPS || from > hi + EPS) return null;
      continue;
    }
    const near = (lo - from) / delta, far = (hi - from) / delta;
    enter = Math.max(enter, Math.min(near, far));
    exit = Math.min(exit, Math.max(near, far));
  }
  if (enter > exit + EPS || enter > 1 + EPS || exit < -EPS) return null;
  return Math.max(0, enter);
}

const at = (sweep: Sweep, t: number): { x: number; y: number } => ({
  x: sweep.fromX + (sweep.toX - sweep.fromX) * t,
  y: sweep.fromY + (sweep.toY - sweep.fromY) * t,
});
/**
 * The single contact rule: the earliest physical overlap along the swept path wins. An exact tie
 * between a face zone and a body box (the face shares its head's entry edge) reads as the face;
 * a strictly earlier hand, arm or torso box shields the face behind it.
 */
export function firstContact(sweep: Sweep, hurt: readonly Box[], faces: readonly Box[], radius: number): { t: number; outcome: DirtFlickOutcome } | null {
  let best: { t: number; outcome: DirtFlickOutcome } | null = null;
  for (const box of hurt) {
    const t = entryT(sweep, box, radius);
    if (t !== null && (!best || t < best.t - EPS)) best = { t, outcome: 'body' };
  }
  for (const box of faces) {
    const t = entryT(sweep, box, radius);
    if (t !== null && (!best || t <= best.t + EPS)) best = { t, outcome: 'face' };
  }
  return best;
}

/**
 * Session-owned dirt clods (#259): one release window per owner plus at most one ballistic clod per
 * owner. Both fighters may charge and release independently (#284); a hit or a KO cancels only the
 * hit fighter's own window. The clod flies in world coordinates on the fight clock, never re-aims
 * after a side change and is consumed by its single contact or removed by ground, arena bounds or
 * TTL. Contact gathering stays inside `ContactResolver.resolve`, so simultaneous melee and clod
 * hits land as one trade.
 */
export class Projectiles {
  private readonly context: CombatContext;
  /** Last issued clod id of this session; derived from the restored state so ids never repeat. */
  private seq: number;
  private sweeps = new Map<number, Sweep>();
  constructor(context: CombatContext) {
    this.context = context;
    const ids = context.state.dirtFlick.active.map(clod => clod.id);
    this.seq = ids.length ? Math.max(...ids) : 0;
  }
  /** Narrow scenario/training entry: starts the release window; an interrupted owner spawns nothing. */
  launch(owner: FighterId): void {
    if (!OWNERS.includes(owner)) throw new RangeError(`Unknown dirt flick owner: ${String(owner)}`);
    if (!this.canLaunch(owner)) throw new RangeError(`Dirt flick already in flight for ${owner}`);
    if (this.context.state[owner].hp <= 0) throw new RangeError(`${owner} cannot launch a dirt flick`);
    this.context.state.dirtFlick.pending[owner] = { owner, remaining: combatData.projectile.dirtFlick.startup };
  }
  /** Whether a new release window may open for this owner right now; other owners' windows are irrelevant. */
  canLaunch(owner: FighterId): boolean {
    const d = this.context.state.dirtFlick;
    return OWNERS.includes(owner) && !d.pending[owner] && !d.active.some(clod => clod.owner === owner) && this.context.state[owner].hp > 0;
  }
  /**
   * Action hook (#261): a started `dirtFlick` action arms the same window, offset by the time the
   * action already spent, so the clod leaves exactly once at the release-key boundary. Impossible
   * windows (the owner's own clod or window already in flight) fail safely without a throw: the
   * action stays a visible dig while `launch` keeps its strict scenario contract.
   */
  launchForAction(owner: FighterId, startedAt: number): void {
    if (!this.canLaunch(owner)) return;
    const remaining = Math.max(0, combatData.projectile.dirtFlick.startup - Math.max(0, startedAt));
    this.context.state.dirtFlick.pending[owner] = { owner, remaining };
  }
  /**
   * One world step on the fight clock; the host passes 0 while hitstop freezes the world, so the
   * clods, their ages and the release windows never move on wall-clock time. Every window is
   * cancelled or released strictly by its own owner's state (#284).
   */
  step(dt: number): void {
    const s = this.context.state, d = s.dirtFlick, tuning = combatData.projectile.dirtFlick;
    for (const owner of OWNERS) {
      const pending = d.pending[owner];
      if (!pending) continue;
      const f = s[owner];
      if (f.hp <= 0 || f.stun > 0 || f.reaction !== null) d.pending[owner] = null;
      else {
        pending.remaining -= dt;
        if (pending.remaining <= 0) {
          d.pending[owner] = null;
          this.release(pending.owner);
        }
      }
    }
    for (const victim of OWNERS) {
      const record = d.faceStun[victim];
      if (record) {
        record.remaining -= dt;
        if (record.remaining <= 0) d.faceStun[victim] = null;
      }
    }
    this.sweeps.clear();
    for (const clod of d.active) {
      clod.age += dt;
      clod.vy -= tuning.gravity * dt;
      const sweep = { fromX: clod.x, fromY: clod.y };
      clod.x += clod.vx * dt;
      clod.y += clod.vy * dt;
      this.sweeps.set(clod.id, { ...sweep, toX: clod.x, toY: clod.y });
    }
  }
  /**
   * Contacts of this step against each clod's non-owner; a downed, dying or invulnerable victim is
   * not touched at all and the clod keeps flying. Among overlapping boxes the first physical contact
   * along the swept path wins — a raised hand or torso shields the face behind it, and an exact tie
   * between a face zone and its own head box reads as the face. A victim guarding into the arrival
   * blocks by the existing level rules, whichever box the clod met first.
   */
  collect(): DirtFlickContact[] {
    const s = this.context.state, tuning = combatData.projectile.dirtFlick;
    const contacts: DirtFlickContact[] = [];
    for (const clod of s.dirtFlick.active) {
      const victim: FighterId = clod.owner === 'player' ? 'worker' : 'player';
      const f = s[victim], sweep = this.sweeps.get(clod.id);
      if (!sweep || f.hp <= 0 || f.reaction === 'down' || f.invulnerable > 0) continue;
      const character = s.match[victim === 'player' ? 'p1' : 'p2'], worker = character === 'worker';
      const best = firstContact(sweep, fighterGeometry(f, worker, this.context.moves, character, this.context.fighters).hurt, fighterFaceZones(f, worker, this.context.moves, character, this.context.fighters), tuning.radius);
      if (!best) continue;
      const guarded = f.blocking && (clod.x - f.x) * f.facing > 0 &&
        (tuning.level === 'low' ? f.crouch : tuning.level === 'overhead' ? !f.crouch : true);
      const outcome: DirtFlickOutcome = guarded ? 'blocked' : best.outcome;
      const point = at(sweep, best.t);
      contacts.push({ projectile: clod, victim, outcome, x: point.x, y: point.y, direction: clod.facing });
    }
    return contacts;
  }
  /** Applies one gathered contact: damage once per clod, the face stun only for a clean face hit. */
  apply(contact: DirtFlickContact): void {
    const s = this.context.state, d = s.dirtFlick, tuning = combatData.projectile.dirtFlick;
    const clod = contact.projectile, victimId = contact.victim, victim = s[victimId];
    const index = d.active.indexOf(clod);
    if (index >= 0) d.active.splice(index, 1);
    this.sweeps.delete(clod.id);
    const emit = (outcome: DirtFlickOutcome, power: number, stunRemaining?: number) => s.events.push({
      type: 'projectile', target: victimId, x: contact.x, y: contact.y, power, direction: clod.facing,
      projectile: { phase: 'contact', id: clod.id, owner: clod.owner, outcome, ...(stunRemaining === undefined ? {} : { stunRemaining }) },
    });
    const sequence = seatRuntime(s, seatOf(victimId)).sequence;
    // A defender inside the protected hand-back of a terminal knockdown (#818) takes no
    // damage and no stun: the clod is spent — its pending source state is released with
    // the outcome it actually reached — and cannot retry the same contact forever.
    if (handback(sequence)) {
      emit(contact.outcome, tuning.damage);
      return;
    }
    // The AI worker records a damaging clod at this contact, apart from the launch and
    // whatever input produced it (#407); a blocked clod only ends a prepared window.
    if (victimId === 'worker' && aiWorkerControlled(s)) {
      if (contact.outcome === 'blocked') clearPreparedDefense(s);
      else recordOpponentHit(s, 'dirtFlick', tuning.level, 0, null);
    }
    if (contact.outcome === 'blocked') {
      seatRuntime(s, seatOf(victimId)).blocked++;
      const held = this.context.fighter(victimId).defense.block(tuning.damage);
      victim.stop = Math.max(victim.stop, .04);
      victim.knockback = clod.facing * 140;
      emit('blocked', tuning.damage);
      if (!held) d.faceStun[victimId] = null;
      // A no-gap blockstun or guard-break refresh denies the defensive turn the same way a hit does (#818).
      acceptGuardRefresh(sequence);
      return;
    }
    const scale = s.match.controllers[seatOf(clod.owner)] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
    const damage = Math.ceil(tuning.damage * scale);
    this.context.fighter(victimId).vitality.damage(damage, s.training.enabled);
    if (contact.outcome === 'face') {
      victim.stop = Math.max(victim.stop, .04);
      // The clod stun joins the same defender-side budget (#818): a contact that fills it
      // is the terminal one and sends a surviving defender into the shared knockdown.
      const plan = planContact(sequence, 0);
      if (plan.terminal) {
        this.context.fighter(victimId).reaction.terminal({ stun: tuning.faceStun, push: 0 }, clod.facing, .19);
        const victimSeat = seatOf(victimId), victimRuntime = seatRuntime(s, victimSeat);
        const knockdown = victimRuntime.getup.policy !== null && victim.hp > 0;
        victimRuntime.getup.state = knockdown ? { phase: victim.y > 0 ? 'airborne' : 'down', armed: false, landing: victim.y > 0 ? null : s.time, deadline: null, progress: 0 } : null;
        releaseHeldVictim(s, victimId);
      } else {
        this.context.fighter(victimId).reaction.hit(faceHit(tuning.faceStun), clod.facing, .19);
      }
      acceptContact(sequence, plan, 0);
      const runtime = seatRuntime(s, seatOf(victimId));
      runtime.comboQueue = []; runtime.series = []; runtime.comboActive = false; runtime.combo = 0; runtime.comboDamage = 0;
      if (!plan.terminal) d.faceStun[victimId] = { owner: clod.owner, projectileId: clod.id, remaining: tuning.faceStun };
      emit('face', damage, tuning.faceStun);
      return;
    }
    // A non-face hit stays small: damage and the hurt flash, no stun, no action loss, no input lock.
    victim.hurt = Math.max(victim.hurt, .28);
    emit('body', damage);
  }
  /** Removes clods that ended this step without a contact: TTL, ground or leaving the arena. */
  expire(): void {
    const s = this.context.state, tuning = combatData.projectile.dirtFlick;
    for (let i = s.dirtFlick.active.length - 1; i >= 0; i--) {
      const clod = s.dirtFlick.active[i]!;
      const reason = clod.age >= tuning.ttl - EPS ? 'ttl'
        : clod.y <= 0 ? 'ground'
        : clod.x < combatData.arena.minX - tuning.radius || clod.x > combatData.arena.maxX + tuning.radius ? 'arena' : null;
      if (reason) {
        this.emit('expire', clod, clod.x, Math.max(0, clod.y), { reason });
        s.dirtFlick.active.splice(i, 1);
        this.sweeps.delete(clod.id);
      }
    }
  }
  /** Round end wipes every release window, every clod and both stun confirmations; the winner stays as resolved. */
  clearForRound(): void {
    const d = this.context.state.dirtFlick;
    d.pending.player = null; d.pending.worker = null;
    d.active.length = 0; d.faceStun.player = null; d.faceStun.worker = null;
    this.sweeps.clear();
  }
  private release(owner: FighterId): void {
    const s = this.context.state, f = s[owner], tuning = combatData.projectile.dirtFlick;
    const facing = f.facing;
    const clod: DirtFlick = {
      id: ++this.seq, owner, facing,
      x: f.x + facing * tuning.launchAhead, y: tuning.launchHeight,
      vx: facing * tuning.forwardSpeed, vy: tuning.upSpeed, age: 0,
    };
    s.dirtFlick.active.push(clod);
    this.emit('spawn', clod, clod.x, clod.y);
  }
  private emit(phase: ProjectileEvent['phase'], clod: DirtFlick, x: number, y: number, extra?: Partial<ProjectileEvent>): void {
    this.context.state.events.push({
      type: 'projectile', target: clod.owner, x, y, power: 0,
      projectile: { phase, id: clod.id, owner: clod.owner, ...extra },
    });
  }
}
