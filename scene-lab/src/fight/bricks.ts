import { combatData } from './combat-data.ts';
import { difficultyProfiles } from './difficulty.ts';
import { fighterGeometry } from './geometry.ts';
import { boxerBodyJabForSlot } from './matchup-calibration.ts';
import { entryT } from './projectiles.ts';
import { seatRuntime, seatSlot } from './state.ts';

import { acceptContact, acceptGuardRefresh, handback, planContact } from './sequence.ts';
import { releaseHeldVictim } from './dog.ts';
import { startSpecialCooldown } from './cooldowns.ts';
import type { CombatContext, FighterId } from './context.ts';
import type { Fight, Brick, BrickState, BrickOutcome, FightSignal, Seat } from './types.ts';
import { aiWorkerControlled, clearPreparedDefense, recordOpponentHit } from './hit-memory.ts';

/**
 * The Animator's brick toss (#891): a standing, grounded special that releases
 * one visible, independent, tumbling brick from the registered launch origin
 * (`brickToss.launch`). The release rides the same gate as every voluntary
 * ability in either seat under any controller; a started `animatorBrickPocket`
 * action arms one release window keyed by that execution. The window fires
 * exactly once at the catalog boundary of unfrozen simulation time — the
 * clip's windup->active boundary — and spawns a brick that is independent of
 * its thrower: it commits to the launch facing, never re-aims to follow the
 * target, and flies one fixed shallow ballistic arc that passes through the
 * standing head-height band at the representative range. The first swept
 * contact along the path resolves once — a facing guard takes the ordinary
 * block, a clean hit deals the move's damage through the shared reaction and
 * sequence rules — and the floor, the arena edge or the TTL ends an
 * uncaught flight. Contacts gather before any damage applies, so a
 * simultaneous brick and melee strike trade.
 */
export interface BrickContact {
  owner: FighterId; victim: FighterId; outcome: BrickOutcome;
  /** The execution that armed the throw; it identifies the contact for the AI history. */
  exec: number;
  /** Actual contact point along this step's swept path. */
  x: number; y: number; direction: 1 | -1;
}

const OWNERS = ['player', 'worker'] as const;
const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';
const other = (id: FighterId): FighterId => id === 'player' ? 'worker' : 'player';
const EPS = 1e-9;
/** One full flight: the ballistic time from the launch origin back down to the floor. */
export const brickFlightSeconds = (combatData.brickToss.upSpeed + Math.sqrt(combatData.brickToss.upSpeed ** 2 + 2 * combatData.brickToss.gravity * combatData.brickToss.launch.height)) / combatData.brickToss.gravity;
/** The conservative reach of one throw from the throwing seat: the launch origin plus the flight's horizontal travel. */
export const brickReach = combatData.brickToss.launch.ahead + combatData.brickToss.forwardSpeed * brickFlightSeconds;

/** The seat's live brick, if any; a seat owns at most one. */
export const brickLive = (s: Fight, seat: Seat): Brick | null =>
  s.brickToss.active.find(brick => brick.owner === seatSlot[seat]) ?? null;

/** Whether the seat's brick toss is ready to be asked for: no live brick of that seat. */
export function brickReady(s: Fight, seat: Seat): boolean {
  return brickLive(s, seat) === null;
}

/** World height of the brick at one age of its flight: the launch height plus the shallow ballistic arc. */
export function brickHeight(age: number): number {
  const tuning = combatData.brickToss;
  return Math.max(0, tuning.launch.height + tuning.upSpeed * age - tuning.gravity * age * age / 2);
}

/** Fresh brick state: no armed window and no live brick. */
export function initialBrickState(): BrickState {
  return { pending: { player: null, worker: null }, active: [] };
}

/** Removes every armed window and live brick; the explicit practice round reset reads this. */
export function resetBrickState(s: Fight): void {
  s.brickToss.pending.player = null;
  s.brickToss.pending.worker = null;
  s.brickToss.active.length = 0;
}

/**
 * Session-owned brick state: one armed release window per owner plus the
 * gathered contacts of this step. Releases happen in `step` on the unfrozen
 * clock; the contacts wait in the same pre-damage list as melee, clod, shot
 * and folder contacts, so simultaneous hits resolve as one trade.
 */
export class Bricks {
  private readonly context: CombatContext;
  /** Last issued brick id of this session; derived from the restored state so ids never repeat. */
  private seq: number;
  private gathered: BrickContact[] = [];
  constructor(context: CombatContext) {
    this.context = context;
    const ids = context.state.brickToss.active.map(brick => brick.id);
    this.seq = ids.length ? Math.max(...ids) : 0;
  }
  /**
   * Action hook (#891): a started `animatorBrickPocket` action arms its window
   * under that execution's id, offset by the time the action already spent, so
   * the brick leaves exactly at the catalog boundary — pause and hitstop
   * freeze the wait. An impossible window (the seat's own brick already live)
   * fails safely without a throw: the action stays a visible staged throw.
   */
  arm(owner: FighterId, startedAt: number, exec: number): void {
    if (!OWNERS.includes(owner)) throw new RangeError(`Unknown brick toss owner: ${String(owner)}`);
    if (!brickReady(this.context.state, seatOf(owner))) return;
    const remaining = Math.max(0, combatData.brickToss.release - Math.max(0, startedAt));
    this.context.state.brickToss.pending[owner] = { owner, exec, remaining };
  }
  /**
   * One world step on the fight clock; the host passes 0 while hitstop freezes
   * the world, so the flights and their windows never move on wall-clock time.
   * A frozen step only runs the window bookkeeping below: the live bricks
   * neither move, collide nor expire on the stopped clock, so a brick released
   * on the very step that opened the hitstop waits for the thaw. An interrupted
   * owner, or an owner whose arming execution was cleared or replaced, loses
   * its window before the boundary: a pre-release interruption removes the
   * staged throw and no brick spawns.
   */
  step(dt: number): void {
    const s = this.context.state, tuning = combatData.brickToss;
    // The live bricks first: exactly one ballistic sweep per step, tested
    // against the victim's current world-space hurt geometry. Hitstop passes 0
    // and skips the sweep outright — an age-zero brick overlapping the victim
    // at the freeze must not resolve as a contact through a degenerate
    // standing sweep.
    if (dt > 0) {
      const remaining: Brick[] = [];
      for (const brick of s.brickToss.active) {
        brick.age += dt;
        // The trapezoidal velocity step keeps the sampled flight exactly on the
        // catalog's closed arc (launch height + up*t - gravity*t^2/2), and every
        // per-step sweep is the true chord of that parabola.
        const nextVy = brick.vy - tuning.gravity * dt;
        const sweep = { fromX: brick.x, fromY: brick.y };
        brick.x += brick.vx * dt;
        brick.y += (brick.vy + nextVy) / 2 * dt;
        brick.vy = nextVy;
        const contact = this.contact(brick, { fromX: sweep.fromX, fromY: sweep.fromY, toX: brick.x, toY: brick.y });
        if (contact) {
          this.gathered.push(contact);
          s.events.push({
            type: 'brick', target: contact.victim, x: contact.x, y: contact.y, power: 0, attack: 'animatorBrickPocket',
            direction: contact.direction, brick: { phase: 'contact', owner: contact.owner, outcome: contact.outcome },
          });
          continue;
        }
        if (brick.age >= tuning.ttl - EPS) this.expire(brick, 'ttl');
        else if (brick.y <= 0) this.expire(brick, 'ground');
        else if (brick.x < combatData.arena.minX - tuning.radius || brick.x > combatData.arena.maxX + tuning.radius) this.expire(brick, 'arena');
        else remaining.push(brick);
      }
      s.brickToss.active = remaining;
    }
    // The armed windows after the flight: a brick released at this boundary
    // appears at its registered launch origin and starts travelling on the
    // next step.
    for (const owner of OWNERS) {
      const pending = s.brickToss.pending[owner];
      if (!pending) continue;
      const f = s[owner], action = f.action;
      if (!action) { this.cancel(owner, 'interrupted'); continue; }
      if (f.hp <= 0 || f.stun > 0 || f.reaction !== null || action.kind !== 'animatorBrickPocket' || action.exec !== pending.exec) {
        this.cancel(owner, action.kind !== 'animatorBrickPocket' || action.exec !== pending.exec ? 'replaced' : 'interrupted');
        continue;
      }
      pending.remaining -= dt;
      if (pending.remaining <= 0) {
        s.brickToss.pending[owner] = null;
        this.release(owner, pending.exec);
      }
    }
  }
  /** The contacts of this step, gathered before any damage of the step applies. */
  collect(): BrickContact[] { const out = this.gathered; this.gathered = []; return out; }
  /** Round end keeps no live brick and disarms every window; unapplied contacts drop. */
  clearForRound(): void {
    const s = this.context.state;
    s.brickToss.pending.player = null; s.brickToss.pending.worker = null;
    s.brickToss.active.length = 0;
    this.gathered.length = 0;
  }
  /**
   * First physical overlap of the brick along this step's swept path; the
   * ordinary facing guard resolves the same reached throw as a block. A downed,
   * dying or invulnerable victim takes nothing and the brick keeps flying.
   */
  private contact(brick: Brick, sweep: { fromX: number; fromY: number; toX: number; toY: number }): BrickContact | null {
    const s = this.context.state, victimId = other(brick.owner), victim = s[victimId];
    if (victim.hp <= 0 || victim.reaction === 'down' || victim.invulnerable > 0) return null;
    const character = s.match[seatOf(victimId)];
    const hurt = fighterGeometry(victim, character === 'worker', this.context.moves, character, this.context.fighters, boxerBodyJabForSlot(s, victimId, this.context.moves, this.context.fighters)).hurt;
    let best: number | null = null;
    for (const box of hurt) {
      const t = entryT(sweep, box, combatData.brickToss.radius);
      if (t !== null && (best === null || t < best)) best = t;
    }
    if (best === null) return null;
    const owner = s[brick.owner];
    const facingAttacker = (owner.x - victim.x) * victim.facing > 0;
    const blocked = victim.blocking && facingAttacker;
    return {
      owner: brick.owner, victim: victimId, outcome: blocked ? 'blocked' : 'hit', exec: brick.exec,
      x: sweep.fromX + (sweep.toX - sweep.fromX) * best, y: sweep.fromY + (sweep.toY - sweep.fromY) * best,
      direction: brick.facing,
    };
  }
  private release(owner: FighterId, exec: number): void {
    const s = this.context.state, f = s[owner], tuning = combatData.brickToss;
    const facing = f.facing;
    const brick: Brick = {
      id: ++this.seq, owner, exec, facing,
      x: f.x + facing * tuning.launch.ahead, y: tuning.launch.height,
      vx: facing * tuning.forwardSpeed, vy: tuning.upSpeed, age: 0,
    };
    s.brickToss.active.push(brick);
    // The reuse bound commits at the release: hit, block or miss alike, the
    // seat's own brick-toss cooldown starts here, exactly like the shot (#641).
    startSpecialCooldown(s, seatOf(owner), 'brickToss');
    s.events.push({
      type: 'brick', target: owner, x: brick.x, y: brick.y, power: 0,
      brick: { phase: 'release', owner },
    });
  }
  private expire(brick: Brick, reason: 'ground' | 'arena' | 'ttl'): void {
    const s = this.context.state;
    s.events.push({
      type: 'brick', target: brick.owner, x: brick.x, y: Math.max(0, brick.y), power: 0,
      brick: { phase: 'expire', owner: brick.owner, reason },
    });
  }
  private cancel(owner: FighterId, reason: 'interrupted' | 'replaced'): void {
    const s = this.context.state;
    s.brickToss.pending[owner] = null;
    s.events.push({
      type: 'brick', target: owner, x: s[owner].x, y: combatData.brickToss.launch.height, power: 0,
      brick: { phase: 'expire', owner, interrupted: reason },
    });
  }
  /**
   * Applies one gathered contact: a clean hit deals the catalog damage through
   * the shared vitality, reaction and sequence rules; a reached facing guard
   * takes the ordinary block path with its meter and break, never health. Both
   * keep the ordinary feedback events, and the AI victim records the throw it
   * just met.
   */
  apply(contact: BrickContact): void {
    const s = this.context.state, victim = s[contact.victim], m = this.context.moves.animatorBrickPocket;
    const ownerSeat = seatOf(contact.owner), victimSeat = seatOf(contact.victim);
    if (s[contact.owner].action?.kind === 'animatorBrickPocket') this.context.fighter(contact.owner).action.connect(0, contact.outcome === 'blocked');
    const emit = (type: FightSignal, power: number) => s.events.push({
      type, target: contact.victim, x: contact.x, y: contact.y, power, attack: 'animatorBrickPocket', direction: contact.direction,
    });
    const sequence = seatRuntime(s, victimSeat).sequence;
    // A defender inside the protected hand-back of a terminal knockdown (#818)
    // takes no damage and no control change: the throw is already spent, its
    // contact event stands, and the pending source state cannot retry forever.
    if (handback(sequence)) return;
    if (contact.outcome === 'blocked') {
      if (victimSeat === 'p2' && aiWorkerControlled(s)) clearPreparedDefense(s);
      seatRuntime(s, victimSeat).blocked++;
      const held = this.context.fighter(contact.victim).defense.block(m.damage);
      victim.stop = Math.max(victim.stop, .04);
      victim.knockback = contact.direction * 140;
      s[contact.owner].stop = Math.max(s[contact.owner].stop, .025);
      emit(held ? 'block' : 'break', m.damage);
      // A no-gap blockstun or guard-break refresh denies the defensive turn the same way a hit does (#818).
      acceptGuardRefresh(sequence);
      return;
    }
    // Difficulty damage scaling belongs to the AI controller, never to a human seat.
    const scale = s.match.controllers[ownerSeat] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
    const damage = Math.ceil(m.damage * scale);
    // The throw records its own execution for the AI history, even when the
    // throw clip has already recovered before the brick arrives.
    if (victimSeat === 'p2' && aiWorkerControlled(s)) {
      recordOpponentHit(s, 'animatorBrickPocket', m.level, 0, contact.exec);
      s.brain.defendUntil = s.time + .85; s.brain.intent = 'guard'; s.brain.observedAttack = 'animatorBrickPocket';
      s.brain.observedOutcome = 'hit'; s.brain.observedExec = contact.exec; s.brain.low = false;
    }
    this.context.fighter(contact.victim).vitality.damage(damage, s.training.enabled);
    // The brick hit joins the same defender-side budget (#818): a contact that
    // fills it is the terminal one and sends a surviving defender into the
    // shared knockdown.
    const plan = planContact(sequence, m.lift);
    const victimRuntime = seatRuntime(s, victimSeat);
    if (plan.terminal) {
      this.context.fighter(contact.victim).reaction.terminal({ stun: m.hitstun, push: m.push }, contact.direction, .19);
      const knockdown = victimRuntime.getup.policy !== null && victim.hp > 0;
      victimRuntime.getup.state = knockdown ? { phase: victim.y > 0 ? 'airborne' : 'down', armed: false, landing: victim.y > 0 ? null : s.time, deadline: null, progress: 0 } : null;
      releaseHeldVictim(s, contact.victim);
    } else {
      this.context.fighter(contact.victim).reaction.hit(m, contact.direction, .19);
    }
    acceptContact(sequence, plan, m.lift);
    victim.stop = Math.max(victim.stop, m.stop[1]);
    s[contact.owner].stop = Math.max(s[contact.owner].stop, m.stop[0]);
    const attacker = seatRuntime(s, ownerSeat);
    attacker.hits++;
    attacker.combo = 1; attacker.comboDamage = damage; attacker.comboTime = 1.05; attacker.comboActive = true;
    attacker.linkDelay = combatData.commands.combo.delay;
    victimRuntime.comboQueue = []; victimRuntime.series = []; victimRuntime.comboActive = false;
    victimRuntime.combo = 0; victimRuntime.comboDamage = 0;
    if (s.training.enabled && victimSeat === 'p2') s.training.firstHit = true;
    emit('hit', damage);
  }
}
