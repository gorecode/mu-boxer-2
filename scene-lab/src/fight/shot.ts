import { combatData } from './combat-data.ts';
import { fighterGeometry } from './geometry.ts';
import { entryT } from './projectiles.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { CombatContext, FighterId } from './context.ts';
import type { Fight, FightEvent, Seat, ShotOutcome } from './types.ts';
import { aiWorkerControlled, clearPreparedDefense, recordOpponentHit } from './hit-memory.ts';

/**
 * The limited-ammo Officer shot (#520): a standing, grounded, horizontal hitscan
 * resolved through the shared ability gate in either seat, under any controller.
 * A started `shot` action arms one release window per owner, keyed by that
 * execution; the release fires exactly once at the catalog boundary of unfrozen
 * simulation time, spends one cartridge of the seat's magazine (hit, block or
 * miss alike) and resolves a bounded forward query against the victim's current
 * world-space hurt geometry. A cleared or replaced execution disarms its window
 * before the boundary. Contacts gather before any damage applies, so simultaneous
 * releases trade.
 */
export interface ShotContact {
  owner: FighterId; victim: FighterId; outcome: 'hit' | 'blocked';
  x: number; y: number; direction: 1 | -1;
}

const OWNERS = ['player', 'worker'] as const;
const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';

/** Remaining cartridges of a seat's magazine. */
export const shotAmmo = (s: Fight, seat: Seat): number => s.shot.ammo[seatSlot[seat]];
/** Damage of a clean hit: an exact share of the defender's max health, identical everywhere. */
export const shotHitDamage = (victimMaxHp: number): number => victimMaxHp * combatData.shot.hitShare;
/** Chip through a held facing guard: half of the hit share, applied once — a break never passes full damage. */
export const shotBlockedDamage = (victimMaxHp: number): number =>
  victimMaxHp * combatData.shot.hitShare * combatData.shot.blockedShareOfHit;

/**
 * Whether the opposing body stands inside the shot's forward band from this seat's
 * muzzle. A policy read, not a gate rule: firing out of range stays legal and misses.
 */
export function shotInRange(s: Fight, seat: Seat): boolean {
  const f = s[seatSlot[seat]], v = s[seatSlot[opponentSeat(seat)]], tuning = combatData.shot;
  const gap = (v.x - f.x) * f.facing;
  return f.y === 0 && v.y === 0 && gap >= tuning.muzzle.ahead && gap <= tuning.muzzle.ahead + tuning.range;
}

/**
 * The bounded horizontal query of one release: a ray from the pose-relative muzzle
 * straight forward over the authored range, tested against the victim's current
 * world-space hurt geometry. Out of range, behind, invulnerable, downed or
 * geometrically missed victims take nothing; the ordinary facing-guard rule turns
 * a reached standing guard into the blocked chip.
 */
export function shotContact(context: CombatContext, owner: FighterId): { outcome: ShotOutcome; x: number; y: number } {
  const s = context.state, f = s[owner], tuning = combatData.shot;
  const victimId: FighterId = owner === 'player' ? 'worker' : 'player';
  const v = s[victimId];
  const x0 = f.x + f.facing * tuning.muzzle.ahead, y0 = f.y + tuning.muzzle.height;
  const miss = { outcome: 'miss' as ShotOutcome, x: x0 + f.facing * tuning.range, y: y0 };
  if (v.hp <= 0 || v.reaction === 'down' || v.invulnerable > 0) return miss;
  const sweep = { fromX: x0, fromY: y0, toX: x0 + f.facing * tuning.range, toY: y0 };
  const character = s.match[seatOf(victimId)];
  const hurt = fighterGeometry(v, character === 'worker', context.moves, character, context.fighters).hurt;
  let best: number | null = null;
  for (const box of hurt) {
    const t = entryT(sweep, box, 0);
    if (t !== null && (best === null || t < best)) best = t;
  }
  if (best === null) return miss;
  const facingAttacker = (f.x - v.x) * v.facing > 0;
  const guarded = v.blocking && facingAttacker && !v.crouch;
  return { outcome: guarded ? 'blocked' : 'hit', x: x0 + (sweep.toX - sweep.fromX) * best, y: y0 };
}

/** The seat's voluntary shot request: the shared gate revalidates grant and live state, then the action starts. */
export function startShot(context: CombatContext, seat: Seat): boolean {
  const s = context.state;
  return context.abilities.request(s, seat, 'shot', () => {
    seatRuntime(s, seat).series = [];
    context.fighter(seatSlot[seat]).action.play('shot');
  });
}

/**
 * Per-seat magazine bookkeeping of one session: full cartridges, no armed windows and
 * both cadence deadlines disarmed — a fresh round lets the paced CPU ask on its first
 * eligible step (#576).
 */
export function initialShotState(): Fight['shot'] {
  return {
    ammo: { player: combatData.shot.magazine, worker: combatData.shot.magazine },
    pending: { player: null, worker: null },
    nextShotAt: { player: 0, worker: 0 },
  };
}

/**
 * Refills both magazines, disarms every window and re-arms both cadence deadlines at 0;
 * the explicit practice round reset reads this (#576).
 */
export function resetShotState(s: Fight): void {
  s.shot.ammo.player = combatData.shot.magazine;
  s.shot.ammo.worker = combatData.shot.magazine;
  s.shot.pending.player = null;
  s.shot.pending.worker = null;
  s.shot.nextShotAt.player = 0;
  s.shot.nextShotAt.worker = 0;
}

/**
 * Session-owned shot state: one armed release window per owner plus the gathered
 * contacts of this step. Releases happen in `step` on the unfrozen clock; the
 * contacts wait in the same pre-damage list as melee and clod contacts, so a
 * simultaneous pair of releases resolves as one trade.
 */
export class Shots {
  private readonly context: CombatContext;
  private gathered: ShotContact[] = [];
  constructor(context: CombatContext) { this.context = context; }
  /** Action hook (#520/#575): a started `shot` action arms its window under that execution's id, offset by the time the action already spent. */
  arm(owner: FighterId, startedAt: number, exec: number): void {
    if (!OWNERS.includes(owner)) throw new RangeError(`Unknown shot owner: ${String(owner)}`);
    const remaining = Math.max(0, combatData.shot.release - Math.max(0, startedAt));
    this.context.state.shot.pending[owner] = { owner, exec, remaining };
  }
  /**
   * One world step on the fight clock; the host passes 0 while hitstop freezes the world,
   * so windows and releases never move on wall-clock time. An interrupted owner, or an
   * owner whose arming execution was cleared or replaced, loses its window before the
   * boundary: only a release by the very execution that started the move spends a cartridge.
   */
  step(dt: number): void {
    const s = this.context.state;
    for (const owner of OWNERS) {
      const pending = s.shot.pending[owner];
      if (!pending) continue;
      const f = s[owner], action = f.action;
      if (f.hp <= 0 || f.stun > 0 || f.reaction !== null
        || action?.kind !== 'shot' || action.exec !== pending.exec) {
        s.shot.pending[owner] = null; continue;
      }
      pending.remaining -= dt;
      if (pending.remaining <= 0) {
        s.shot.pending[owner] = null;
        this.release(owner);
      }
    }
  }
  /** The releases of this step, gathered before any damage of the step applies. */
  collect(): ShotContact[] { const out = this.gathered; this.gathered = []; return out; }
  /** Round end keeps the magazines, disarms every window and drops unapplied contacts. */
  clearForRound(): void {
    const s = this.context.state;
    s.shot.pending.player = null; s.shot.pending.worker = null;
    this.gathered.length = 0;
  }
  private release(owner: FighterId): void {
    const s = this.context.state, f = s[owner];
    // The magazine is spent exactly here — a hit, a block and a miss cost one cartridge
    // alike. The voluntary gate refuses an empty one; a scripted diagnostic floors at zero.
    s.shot.ammo[owner] = Math.max(0, s.shot.ammo[owner] - 1);
    const contact = shotContact(this.context, owner);
    s.events.push({
      type: 'shot', target: owner, x: f.x + f.facing * combatData.shot.muzzle.ahead,
      y: f.y + combatData.shot.muzzle.height, power: 0,
      shot: { phase: 'release', owner, outcome: contact.outcome, ammo: s.shot.ammo[owner] },
    });
    if (contact.outcome !== 'miss') {
      this.gathered.push({
        owner, victim: owner === 'player' ? 'worker' : 'player', outcome: contact.outcome,
        x: contact.x, y: contact.y, direction: f.facing,
      });
    }
  }
  /** Applies one gathered contact: the shared vitality once, the ordinary reaction and feedback paths. */
  apply(contact: ShotContact): void {
    const s = this.context.state, victim = s[contact.victim], move = this.context.moves.shot;
    const ownerSeat = seatOf(contact.owner), victimSeat = seatOf(contact.victim);
    const emit = (type: FightEvent['type'], power: number) => s.events.push({
      type, target: contact.victim, x: contact.x, y: contact.y, power, attack: 'shot', direction: contact.direction,
    });
    // The delivering execution keeps the same connected/result identity a melee strike carries.
    const action = s[contact.owner].action;
    if (action?.kind === 'shot') this.context.fighter(contact.owner).action.connect(0, contact.outcome === 'blocked');
    if (contact.outcome === 'blocked') {
      if (victimSeat === 'p2' && aiWorkerControlled(s)) clearPreparedDefense(s);
      seatRuntime(s, victimSeat).blocked++;
      const damage = shotBlockedDamage(victim.maxHp);
      const held = this.context.fighter(contact.victim).defense.block(damage);
      this.context.fighter(contact.victim).vitality.damage(damage, s.training.enabled);
      victim.stop = Math.max(victim.stop, .04);
      victim.knockback = contact.direction * 140;
      s[contact.owner].stop = Math.max(s[contact.owner].stop, .025);
      emit(held ? 'block' : 'break', damage);
      return;
    }
    if (victimSeat === 'p2' && aiWorkerControlled(s)) {
      // The damaging contact joins the hit history under the shooting execution's own id.
      const exec = action?.exec ?? ++s.actionSeq;
      if (action) action.exec = exec;
      recordOpponentHit(s, 'shot', move.level, 0, exec);
      s.brain.defendUntil = s.time + .85; s.brain.intent = 'guard'; s.brain.observedAttack = 'shot';
      s.brain.observedOutcome = 'hit'; s.brain.observedExec = exec; s.brain.low = false;
    }
    const damage = shotHitDamage(victim.maxHp);
    this.context.fighter(contact.victim).vitality.damage(damage, s.training.enabled);
    this.context.fighter(contact.victim).reaction.hit(move, contact.direction, .19);
    victim.stop = Math.max(victim.stop, move.stop[1]);
    s[contact.owner].stop = Math.max(s[contact.owner].stop, move.stop[0]);
    const attacker = seatRuntime(s, ownerSeat), victimRuntime = seatRuntime(s, victimSeat);
    attacker.hits++;
    attacker.combo = 1; attacker.comboDamage = damage; attacker.comboTime = 1.05; attacker.comboActive = true;
    attacker.linkDelay = combatData.commands.combo.delay;
    victimRuntime.comboQueue = []; victimRuntime.series = []; victimRuntime.comboActive = false;
    victimRuntime.combo = 0; victimRuntime.comboDamage = 0;
    if (s.training.enabled && victimSeat === 'p2') s.training.firstHit = true;
    emit('hit', damage);
  }
}
