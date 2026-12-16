import { combatData } from './combat-data.ts';
import { shotPressure } from './difficulty.ts';
import { fighterGeometry } from './geometry.ts';
import { entryT } from './projectiles.ts';
import { opponentSeat, seatController, seatRuntime, seatSlot } from './state.ts';
import { startSpecialCooldown } from './cooldowns.ts';
import { acceptContact, acceptGuardRefresh, handback, planContact } from './sequence.ts';
import { releaseHeldVictim } from './dog.ts';
import type { CombatContext, FighterId } from './context.ts';
import type { Fight, FightEvent, Seat, ShotFlight, ShotOutcome } from './types.ts';
import type { Attack } from './moves.ts';
import { aiWorkerControlled, clearPreparedDefense, recordOpponentHit } from './hit-memory.ts';

/**
 * The limited-ammo Officer shots (#520, #522, #732): standing, grounded releases
 * through the shared ability gate in either seat, under any controller. A started
 * `shot` or `shotDown` action arms one release window per owner, keyed by that
 * execution; the release fires exactly once at the catalog boundary of unfrozen
 * simulation time, spends one cartridge of the seat's shared magazine (contact,
 * guard or expiry alike) and spawns one visible projectile at the aim's own
 * registered muzzle — B straight forward, the down aim along its data-defined
 * descending line. The flight is fixed at the release and advances on the fight
 * clock, independent of any later facing, action or movement, and resolves at most
 * one contact against the victim's current world-space hurt geometry and guard
 * through the same swept math as the dirt clod. A cleared or replaced execution
 * disarms its window before the boundary and spawns nothing; contacts gather
 * before any damage applies, so simultaneous releases trade.
 */
export type ShotKind = 'shot' | 'shotDown';
export interface ShotContact {
  owner: FighterId; victim: FighterId; outcome: 'hit' | 'blocked'; kind: ShotKind;
  /** The execution that released the flight; it identifies the hit for the AI history. */
  exec: number;
  x: number; y: number; direction: 1 | -1;
}

const OWNERS = ['player', 'worker'] as const;
const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';
const other = (id: FighterId): FighterId => id === 'player' ? 'worker' : 'player';
const shotKindOf = (kind: Attack): ShotKind | null =>
  kind === 'shot' || kind === 'shotDown' ? kind : null;

/** The aim's launch profile: its pose-relative muzzle and its drop per forward world pixel. */
const aimProfile = (kind: ShotKind): { ahead: number; height: number; drop: number } => kind === 'shot'
  ? { ...combatData.shot.muzzle, drop: 0 }
  : { ...combatData.shot.down.muzzle, drop: combatData.shot.down.slope };

/** Remaining cartridges of a seat's shared magazine. */
export const shotAmmo = (s: Fight, seat: Seat): number => s.shot.ammo[seatSlot[seat]];
/** Whether one of this seat's released shots is still travelling: the readable story call defers to it (#825). */
export const shotInFlight = (s: Fight, seat: Seat): boolean =>
  s.shot.active.some(shot => shot.owner === seatSlot[seat]);
/** Damage of a clean hit: an exact share of the defender's max health, identical everywhere and for both aims. */
export const shotHitDamage = (victimMaxHp: number): number => victimMaxHp * combatData.shot.hitShare;

/**
 * The farthest forward travel of one released aim from its current point: the
 * authored range, the floor for the descending line, or the arena edge ahead of
 * the fixed launch facing — whichever comes first. A flight that uses it up
 * without contact expires for that reason (#732).
 */
const flightLimit = (shot: ShotFlight): { limit: number; reason: 'range' | 'floor' | 'arena' } => {
  const aim = aimProfile(shot.kind);
  let limit = Math.max(0, combatData.shot.range - shot.distance), reason: 'range' | 'floor' | 'arena' = 'range';
  if (aim.drop > 0 && shot.y > 0) {
    const floor = shot.y / aim.drop;
    if (floor < limit) { limit = floor; reason = 'floor'; }
  }
  const wall = shot.facing === 1 ? combatData.arena.maxX : combatData.arena.minX;
  const toWall = (wall - shot.x) * shot.facing;
  if (toWall < limit) { limit = Math.max(0, toWall); reason = 'arena'; }
  return { limit, reason };
};

/**
 * The swept contact of one flight segment against the victim in the given slot:
 * the earliest physical overlap with its current world-space hurt geometry, with
 * the ordinary facing guard and the aim's own height rule resolved where the
 * projectile arrives. A downed, dying or invulnerable victim is not touched at
 * all and the flight keeps travelling.
 */
const sweepContact = (context: CombatContext, shot: ShotFlight,
  fromX: number, fromY: number, toX: number, toY: number): ShotContact | null => {
  const s = context.state, victimId = other(shot.owner), victim = s[victimId];
  if (victim.hp <= 0 || victim.reaction === 'down' || victim.invulnerable > 0) return null;
  const character = s.match[seatOf(victimId)];
  const hurt = fighterGeometry(victim, character === 'worker', context.moves, character, context.fighters).hurt;
  let best: number | null = null;
  for (const box of hurt) {
    const t = entryT({ fromX, fromY, toX, toY }, box, 0);
    if (t !== null && (best === null || t < best)) best = t;
  }
  if (best === null) return null;
  // The guard faces the incoming line by the flight's fixed travel direction,
  // not by where the swept segment starts: a close release with the muzzle
  // inside the far half of the hurtbox begins past the defender's center and
  // must not reverse the facing test there (#762). B's high line is covered by
  // a standing facing guard and slips under a crouch, the descending line is
  // covered by a crouching facing guard and drops over a standing one
  // (#522, #642).
  const guarded = victim.blocking && victim.facing === -shot.facing
    && (shot.kind === 'shot' ? !victim.crouch : !!victim.crouch);
  return {
    owner: shot.owner, victim: victimId, outcome: guarded ? 'blocked' : 'hit', kind: shot.kind, exec: shot.exec,
    x: fromX + (toX - fromX) * best, y: fromY + (toY - fromY) * best, direction: shot.facing,
  };
};

/**
 * The full predicted query of one aim from the shooter's current pose against the
 * opposing body's current hurt geometry: the bounded reach from its own muzzle,
 * clipped at the floor, the arena edge ahead and the authored range, resolved by
 * the same guard rule the flight applies at arrival. Out of range, behind, off the
 * line, downed or invulnerable victims take nothing. A policy read and a diagnostic
 * prediction; the released flight alone decides a real contact (#732).
 */
export function shotContact(context: CombatContext, owner: FighterId, kind: ShotKind = 'shot'): { outcome: ShotOutcome; x: number; y: number } {
  const s = context.state, f = s[owner], aim = aimProfile(kind);
  const x0 = f.x + f.facing * aim.ahead, y0 = f.y + aim.height;
  const { limit } = flightLimit({ id: 0, owner, exec: 0, kind, facing: f.facing, x: x0, y: y0, distance: 0 });
  const shot: ShotFlight = { id: 0, owner, exec: 0, kind, facing: f.facing, x: x0, y: y0, distance: 0 };
  const contact = sweepContact(context, shot, x0, y0, x0 + f.facing * limit, y0 - aim.drop * limit);
  if (contact) return { outcome: contact.outcome, x: contact.x, y: contact.y };
  return { outcome: 'miss', x: x0 + f.facing * limit, y: Math.max(0, y0 - aim.drop * limit) };
}

/**
 * Whether the opposing body stands inside the straight shot's forward band from this
 * seat's muzzle. A policy read, not a gate rule: firing out of range stays legal and misses.
 */
export function shotInRange(s: Fight, seat: Seat): boolean {
  const f = s[seatSlot[seat]], v = s[seatSlot[opponentSeat(seat)]], tuning = combatData.shot;
  const gap = (v.x - f.x) * f.facing;
  return f.y === 0 && v.y === 0 && gap >= tuning.muzzle.ahead && gap <= tuning.muzzle.ahead + tuning.range;
}

/**
 * Whether the descending query of the downward aim reaches the opposing body's current
 * hurt geometry (#522). The same policy read as `shotInRange`: a policy may still fire
 * and miss; this only chooses the aim against the target it can see.
 */
export function shotDownInRange(context: CombatContext, seat: Seat): boolean {
  const owner = seat === 'p1' ? 'player' as FighterId : 'worker' as FighterId;
  return shotContact(context, owner, 'shotDown').outcome !== 'miss';
}

/** The seat's voluntary shot request: the shared gate revalidates grant and live state, then the action starts. */
export function startShot(context: CombatContext, seat: Seat, kind: ShotKind = 'shot'): boolean {
  const s = context.state;
  return context.abilities.request(s, seat, kind, () => {
    seatRuntime(s, seat).series = [];
    context.fighter(seatSlot[seat]).action.play(kind);
  });
}

/**
 * Per-seat magazine bookkeeping of one session: full cartridges, no armed windows
 * and no flights — a fresh round starts every seat ready (#641).
 */
export function initialShotState(): Fight['shot'] {
  return {
    ammo: { player: combatData.shot.magazine, worker: combatData.shot.magazine },
    pending: { player: null, worker: null },
    active: [],
  };
}

/**
 * Refills both magazines and disarms every window; the explicit practice round reset
 * reads this. The shared cooldowns re-arm through `resetCooldownState` (#641).
 */
export function resetShotState(s: Fight): void {
  s.shot.ammo.player = combatData.shot.magazine;
  s.shot.ammo.worker = combatData.shot.magazine;
  s.shot.pending.player = null;
  s.shot.pending.worker = null;
  s.shot.active.length = 0;
}

/**
 * Session-owned shot state: one armed release window per owner, the flights of
 * released shots and the gathered contacts of this step. Releases happen in `step`
 * on the unfrozen clock; the contacts wait in the same pre-damage list as melee,
 * clod and folder contacts, so a simultaneous pair resolves as one trade.
 */
export class Shots {
  private readonly context: CombatContext;
  /** Last issued flight id of this session; derived from the restored state so ids never repeat. */
  private seq: number;
  private gathered: ShotContact[] = [];
  constructor(context: CombatContext) {
    this.context = context;
    const ids = context.state.shot.active.map(shot => shot.id);
    this.seq = ids.length ? Math.max(...ids) : 0;
  }
  /** Action hook (#520/#575): a started shot action arms its window under that execution's id, offset by the time the action already spent; the live action's aim names the boundary it waits on (#522). */
  arm(owner: FighterId, startedAt: number, exec: number): void {
    if (!OWNERS.includes(owner)) throw new RangeError(`Unknown shot owner: ${String(owner)}`);
    const kind = shotKindOf(this.context.state[owner].action?.kind ?? 'shot') ?? 'shot';
    const boundary = kind === 'shot' ? combatData.shot.release : combatData.shot.down.release;
    const s = this.context.state;
    const remaining = Math.max(0, boundary - Math.max(0, startedAt));
    s.shot.pending[owner] = { owner, exec, remaining };
    // The readable Warmup aim (#712) is armed with the action. The pose clock
    // spends it on the aimed cel; this window follows that clock, so the bullet
    // still leaves on the catalog release. Human and Street shots arm none.
    const hold = shotPressure(s.difficulty, seatController(s, seatOf(owner)) === 'ai').aimHold;
    const action = s[owner].action;
    if (hold > 0 && action && (action.kind === 'shot' || action.kind === 'shotDown')) action.aimHold = hold;
  }
  /**
   * One world step on the fight clock; the host passes 0 while hitstop freezes the
   * world, so windows and flights never move on wall-clock time. Each flight sweeps
   * the segment of this step against the victim's current pose, going the full
   * distance in one step instead of tunnelling; an interrupted owner, or an owner
   * whose arming execution was cleared or replaced, loses its window before the
   * boundary: only a release by the very execution that started the move spends a
   * cartridge. The live action names the aim (#522): a replaced execution cannot
   * switch the launched query, because its new id never matches the armed window.
   */
  step(dt: number): void {
    // A frozen fight (pause is a host stop, hitstop passes 0) moves nothing: no
    // flight step, no arrival check and no expiry spend a frozen step (#732).
    if (!(dt > 0)) return;
    const s = this.context.state, speed = combatData.shot.speed;
    const active: ShotFlight[] = [];
    for (const shot of s.shot.active) {
      const aim = aimProfile(shot.kind), { limit, reason } = flightLimit(shot);
      const forward = Math.min(Math.max(0, speed * dt), limit);
      const nextX = shot.x + shot.facing * forward, nextY = shot.y - aim.drop * forward;
      const contact = sweepContact(this.context, shot, shot.x, shot.y, nextX, nextY);
      if (contact) {
        this.gathered.push(contact);
        s.events.push({
          type: 'shot', target: contact.victim, x: contact.x, y: contact.y, power: 0,
          shot: { phase: 'contact', owner: shot.owner, kind: shot.kind, ammo: s.shot.ammo[shot.owner], id: shot.id, outcome: contact.outcome, facing: shot.facing },
        });
        continue;
      }
      shot.x = nextX; shot.y = nextY; shot.distance += forward;
      if (forward >= limit - 1e-9) { this.expire(shot, reason); continue; }
      active.push(shot);
    }
    s.shot.active = active;
    for (const owner of OWNERS) {
      const pending = s.shot.pending[owner];
      if (!pending) continue;
      const f = s[owner], action = f.action;
      if (!action) { s.shot.pending[owner] = null; continue; }
      const kind = shotKindOf(action.kind);
      if (f.hp <= 0 || f.stun > 0 || f.reaction !== null
        || kind === null || action.exec !== pending.exec) {
        s.shot.pending[owner] = null; continue;
      }
      // The window is the catalog release minus the pose clock. A Warmup aim
      // hold freezes that clock, so pause, hitstop and the hold all keep the
      // muzzle on the aimed cel (#712). A frozen step passes dt 0 and stays put.
      const boundary = kind === 'shot' ? combatData.shot.release : combatData.shot.down.release;
      pending.remaining = Math.max(0, boundary - action.time);
      if (pending.remaining <= 0) {
        s.shot.pending[owner] = null;
        this.release(owner, kind, pending.exec);
      }
    }
  }
  /** The contacts of this step, gathered before any damage of the step applies. */
  collect(): ShotContact[] { const out = this.gathered; this.gathered = []; return out; }
  /** Round end keeps the magazines, disarms every window and drops the flights and unapplied contacts. */
  clearForRound(): void {
    const s = this.context.state;
    s.shot.pending.player = null; s.shot.pending.worker = null;
    s.shot.active.length = 0;
    this.gathered.length = 0;
  }
  private release(owner: FighterId, kind: ShotKind, exec: number): void {
    const s = this.context.state, f = s[owner], aim = aimProfile(kind);
    // The shared magazine is spent exactly here — contact, guard, expiry and miss
    // cost one cartridge alike, from either aim. The voluntary gate refuses an
    // empty one; a scripted diagnostic floors at zero. The same commit starts the
    // seat's shared shot cooldown (#641): both aims pay one wait. The committed
    // execution carries the launch so its own clip completion never reports a
    // whiff while the released flight is still travelling (#732).
    s.shot.ammo[owner] = Math.max(0, s.shot.ammo[owner] - 1);
    startSpecialCooldown(s, seatOf(owner), 'shot');
    const action = f.action;
    if (action && action.kind === kind && action.exec === exec) action.launched = true;
    const x = f.x + f.facing * aim.ahead, y = f.y + aim.height;
    const flight: ShotFlight = { id: ++this.seq, owner, exec, kind, facing: f.facing, x, y, distance: 0 };
    s.shot.active.push(flight);
    s.events.push({
      type: 'shot', target: owner, x, y, power: 0,
      shot: { phase: 'release', owner, kind, ammo: s.shot.ammo[owner], id: flight.id, facing: f.facing },
    });
  }
  /**
   * Unhit end of one flight at its range, the floor or the arena edge: the outcome
   * is a miss on its own step — the ordinary miss feedback belongs here, not to the
   * clip that released the projectile.
   */
  private expire(shot: ShotFlight, reason: 'range' | 'floor' | 'arena'): void {
    const s = this.context.state, x = shot.x, y = Math.max(0, shot.y);
    s.events.push({
      type: 'shot', target: shot.owner, x, y, power: 0,
      shot: { phase: 'expire', owner: shot.owner, kind: shot.kind, ammo: s.shot.ammo[shot.owner], id: shot.id, outcome: 'miss', reason, facing: shot.facing },
    });
    s.events.push({ type: 'miss', target: shot.owner, x, y, power: 0, attack: shot.kind });
  }
  /** Applies one gathered contact: a clean hit costs the shared vitality once, a guarded shot breaks the guard; both keep the ordinary feedback paths. */
  apply(contact: ShotContact): void {
    const s = this.context.state, victim = s[contact.victim], move = this.context.moves[contact.kind];
    const ownerSeat = seatOf(contact.owner), victimSeat = seatOf(contact.victim);
    const emit = (type: FightEvent['type'], power: number) => s.events.push({
      type, target: contact.victim, x: contact.x, y: contact.y, power, attack: contact.kind, direction: contact.direction,
    });
    // The delivering execution keeps the same connected/result identity a melee strike
    // carries when its clip is still live at the arrival; a bullet that outlives the
    // holster is identified by its own recorded execution instead (#732).
    const action = s[contact.owner].action;
    if (action?.kind === contact.kind && action.exec === contact.exec) this.context.fighter(contact.owner).action.connect(0, contact.outcome === 'blocked');
    const sequence = seatRuntime(s, victimSeat).sequence;
    // A defender inside the protected hand-back of a terminal knockdown (#818) takes no
    // damage and no control change: the flight is already spent, its contact event stands,
    // and the pending source state cannot retry the same contact forever.
    if (handback(sequence)) return;
    if (contact.outcome === 'blocked') {
      if (victimSeat === 'p2' && aiWorkerControlled(s)) clearPreparedDefense(s);
      seatRuntime(s, victimSeat).blocked++;
      // A guarded shot breaks the facing guard outright (#642): the ordinary break
      // reaction from a full meter or an empty one, with zero HP damage — the
      // cartridge is already spent and the break feedback carries no number.
      this.context.fighter(contact.victim).defense.breakGuard();
      victim.stop = Math.max(victim.stop, .04);
      victim.knockback = contact.direction * 140;
      s[contact.owner].stop = Math.max(s[contact.owner].stop, .025);
      emit('break', 0);
      // A no-gap guard-break refresh denies the defensive turn the same way a hit does (#818).
      acceptGuardRefresh(sequence);
      return;
    }
    if (victimSeat === 'p2' && aiWorkerControlled(s)) {
      // The damaging contact joins the hit history under the flight's own execution.
      recordOpponentHit(s, contact.kind, move.level, 0, contact.exec);
      s.brain.defendUntil = s.time + .85; s.brain.intent = 'guard'; s.brain.observedAttack = contact.kind;
      s.brain.observedOutcome = 'hit'; s.brain.observedExec = contact.exec; s.brain.low = false;
    }
    const damage = shotHitDamage(victim.maxHp);
    this.context.fighter(contact.victim).vitality.damage(damage, s.training.enabled);
    // The gun hit joins the same defender-side budget (#818): a contact that fills it is
    // the terminal one and sends a surviving defender into the shared knockdown.
    const plan = planContact(sequence, move.lift);
    const victimRuntime = seatRuntime(s, victimSeat);
    if (plan.terminal) {
      this.context.fighter(contact.victim).reaction.terminal({ stun: move.hitstun, push: move.push }, contact.direction, .19);
      const knockdown = victimRuntime.getup.policy !== null && victim.hp > 0;
      victimRuntime.getup.state = knockdown ? { phase: victim.y > 0 ? 'airborne' : 'down', armed: false, landing: victim.y > 0 ? null : s.time, deadline: null, progress: 0 } : null;
      releaseHeldVictim(s, contact.victim);
    } else {
      this.context.fighter(contact.victim).reaction.hit(move, contact.direction, .19);
    }
    acceptContact(sequence, plan, move.lift);
    victim.stop = Math.max(victim.stop, move.stop[1]);
    s[contact.owner].stop = Math.max(s[contact.owner].stop, move.stop[0]);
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
