import { combatData } from './combat-data.ts';
import { fighterGeometry } from './geometry.ts';
import { entryT } from './projectiles.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import { startSpecialCooldown } from './cooldowns.ts';
import type { CombatContext, FighterId } from './context.ts';
import type { Fight, FightEvent, Seat, ShotOutcome } from './types.ts';
import type { Attack } from './moves.ts';
import { aiWorkerControlled, clearPreparedDefense, recordOpponentHit } from './hit-memory.ts';

/**
 * The limited-ammo Officer shots (#520, #522): standing, grounded hitscans resolved
 * through the shared ability gate in either seat, under any controller. A started
 * `shot` or `shotDown` action arms one release window per owner, keyed by that
 * execution; the release fires exactly once at the catalog boundary of unfrozen
 * simulation time, spends one cartridge of the seat's shared magazine (hit, block or
 * miss alike) and resolves a bounded query from the profile's own muzzle — B straight
 * forward, the down aim along its data-defined descending line clipped at the floor
 * or stage edge — against the victim's current world-space hurt geometry. A cleared
 * or replaced execution disarms its window before the boundary. Contacts gather
 * before any damage applies, so simultaneous releases trade.
 */
export type ShotKind = 'shot' | 'shotDown';
export interface ShotContact {
  owner: FighterId; victim: FighterId; outcome: 'hit' | 'blocked'; kind: ShotKind;
  x: number; y: number; direction: 1 | -1;
}

const OWNERS = ['player', 'worker'] as const;
const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';
const shotKindOf = (kind: Attack): ShotKind | null =>
  kind === 'shot' || kind === 'shotDown' ? kind : null;

/** Remaining cartridges of a seat's shared magazine. */
export const shotAmmo = (s: Fight, seat: Seat): number => s.shot.ammo[seatSlot[seat]];
/** Damage of a clean hit: an exact share of the defender's max health, identical everywhere and for both aims. */
export const shotHitDamage = (victimMaxHp: number): number => victimMaxHp * combatData.shot.hitShare;

/** The bounded forward query of one aim profile: origin, clipped end and the outcome of the sweep. */
const aimQuery = (context: CombatContext, owner: FighterId, kind: ShotKind) => {
  const s = context.state, f = s[owner];
  const tuning = kind === 'shot' ? combatData.shot : combatData.shot.down;
  const x0 = f.x + f.facing * tuning.muzzle.ahead, y0 = f.y + tuning.muzzle.height;
  // The straight line runs level and keeps its unclipped B reach; the down aim drops
  // `slope` world pixels per forward world pixel, bounded by the shared range and
  // clipped at the floor or stage edge, so a query that reaches empty air before the
  // target resolves a miss (#522).
  const drop = kind === 'shot' ? 0 : combatData.shot.down.slope;
  const fullRange = combatData.shot.range;
  const y1 = y0 - drop * fullRange;
  const x1 = x0 + f.facing * fullRange;
  let span = 1;
  if (drop > 0 && y1 < 0) span = Math.min(span, y0 / (drop * fullRange));
  if (drop > 0) {
    const wall = f.facing === 1 ? combatData.arena.maxX : combatData.arena.minX;
    const wallSpan = facingSpan(x0, x1, wall);
    if (wallSpan !== null) span = Math.min(span, wallSpan);
  }
  return { x0, y0, x1: x0 + (x1 - x0) * span, y1: y0 + (y1 - y0) * span, span };
};

const facingSpan = (from: number, to: number, wall: number): number | null => {
  const delta = to - from;
  if (!delta) return null;
  const t = (wall - from) / delta;
  return t >= 0 && t <= 1 ? t : null;
};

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

/**
 * The bounded query of one release: from the aim profile's pose-relative muzzle along its
 * own line — B straight forward, the down aim descending — tested against the victim's
 * current world-space hurt geometry. Out of range, behind, off the line, downed or
 * invulnerable victims take nothing; the ordinary facing-guard rule turns a reached
 * guard into the blocked contact, which applies as an outright guard break (#642). B's
 * high line is covered by a standing facing guard and
 * slips under a crouch; the descending line is covered by a crouching facing guard and
 * drops over a standing one (#522).
 */
export function shotContact(context: CombatContext, owner: FighterId, kind: ShotKind = 'shot'): { outcome: ShotOutcome; x: number; y: number } {
  const s = context.state, f = s[owner];
  const victimId: FighterId = owner === 'player' ? 'worker' : 'player';
  const v = s[victimId];
  const aim = aimQuery(context, owner, kind);
  const x0 = aim.x0, y0 = aim.y0;
  const miss = { outcome: 'miss' as ShotOutcome, x: aim.x1, y: aim.y1 };
  if (v.hp <= 0 || v.reaction === 'down' || v.invulnerable > 0) return miss;
  const sweep = { fromX: x0, fromY: y0, toX: aim.x1, toY: aim.y1 };
  const character = s.match[seatOf(victimId)];
  const hurt = fighterGeometry(v, character === 'worker', context.moves, character, context.fighters).hurt;
  let best: number | null = null;
  for (const box of hurt) {
    const t = entryT(sweep, box, 0);
    if (t !== null && (best === null || t < best)) best = t;
  }
  if (best === null) return miss;
  const facingAttacker = (f.x - v.x) * v.facing > 0;
  const guarded = v.blocking && facingAttacker && (kind === 'shot' ? !v.crouch : !!v.crouch);
  return { outcome: guarded ? 'blocked' : 'hit', x: x0 + (sweep.toX - x0) * best, y: y0 + (sweep.toY - y0) * best };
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
 * Per-seat magazine bookkeeping of one session: full cartridges and no armed windows —
 * a fresh round starts every seat ready (#641).
 */
export function initialShotState(): Fight['shot'] {
  return {
    ammo: { player: combatData.shot.magazine, worker: combatData.shot.magazine },
    pending: { player: null, worker: null },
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
  /** Action hook (#520/#575): a started shot action arms its window under that execution's id, offset by the time the action already spent; the live action's aim names the boundary it waits on (#522). */
  arm(owner: FighterId, startedAt: number, exec: number): void {
    if (!OWNERS.includes(owner)) throw new RangeError(`Unknown shot owner: ${String(owner)}`);
    const kind = shotKindOf(this.context.state[owner].action?.kind ?? 'shot') ?? 'shot';
    const boundary = kind === 'shot' ? combatData.shot.release : combatData.shot.down.release;
    const remaining = Math.max(0, boundary - Math.max(0, startedAt));
    this.context.state.shot.pending[owner] = { owner, exec, remaining };
  }
  /**
   * One world step on the fight clock; the host passes 0 while hitstop freezes the world,
   * so windows and releases never move on wall-clock time. An interrupted owner, or an
   * owner whose arming execution was cleared or replaced, loses its window before the
   * boundary: only a release by the very execution that started the move spends a cartridge.
   * The live action names the aim (#522): a replaced execution cannot switch the query,
   * because its new id never matches the armed window.
   */
  step(dt: number): void {
    const s = this.context.state;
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
      pending.remaining -= dt;
      if (pending.remaining <= 0) {
        s.shot.pending[owner] = null;
        this.release(owner, kind);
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
  private release(owner: FighterId, kind: ShotKind): void {
    const s = this.context.state, f = s[owner], tuning = kind === 'shot' ? combatData.shot : combatData.shot.down;
    // The shared magazine is spent exactly here — a hit, a block and a miss cost one
    // cartridge alike, from either aim. The voluntary gate refuses an empty one; a
    // scripted diagnostic floors at zero. The same commit starts the seat's shared
    // shot cooldown (#641): both aims pay one wait, whatever the query resolved.
    s.shot.ammo[owner] = Math.max(0, s.shot.ammo[owner] - 1);
    startSpecialCooldown(s, seatOf(owner), 'shot');
    const contact = shotContact(this.context, owner, kind);
    s.events.push({
      type: 'shot', target: owner, x: f.x + f.facing * tuning.muzzle.ahead,
      y: f.y + tuning.muzzle.height, power: 0,
      shot: { phase: 'release', owner, outcome: contact.outcome, ammo: s.shot.ammo[owner], kind, facing: f.facing },
    });
    if (contact.outcome !== 'miss') {
      this.gathered.push({
        owner, victim: owner === 'player' ? 'worker' : 'player', outcome: contact.outcome, kind,
        x: contact.x, y: contact.y, direction: f.facing,
      });
    }
  }
  /** Applies one gathered contact: a clean hit costs the shared vitality once, a guarded shot breaks the guard; both keep the ordinary feedback paths. */
  apply(contact: ShotContact): void {
    const s = this.context.state, victim = s[contact.victim], move = this.context.moves[contact.kind];
    const ownerSeat = seatOf(contact.owner), victimSeat = seatOf(contact.victim);
    const emit = (type: FightEvent['type'], power: number) => s.events.push({
      type, target: contact.victim, x: contact.x, y: contact.y, power, attack: contact.kind, direction: contact.direction,
    });
    // The delivering execution keeps the same connected/result identity a melee strike carries.
    const action = s[contact.owner].action;
    if (action?.kind === contact.kind) this.context.fighter(contact.owner).action.connect(0, contact.outcome === 'blocked');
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
      return;
    }
    if (victimSeat === 'p2' && aiWorkerControlled(s)) {
      // The damaging contact joins the hit history under the shooting execution's own id.
      const exec = action?.exec ?? ++s.actionSeq;
      if (action) action.exec = exec;
      recordOpponentHit(s, contact.kind, move.level, 0, exec);
      s.brain.defendUntil = s.time + .85; s.brain.intent = 'guard'; s.brain.observedAttack = contact.kind;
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
