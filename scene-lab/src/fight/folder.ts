import { combatData } from './combat-data.ts';
import { fighterGeometry } from './geometry.ts';
import { boxerBodyJabForSlot } from './matchup-calibration.ts';
import { entryT } from './projectiles.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import { acceptContact, acceptGuardRefresh, handback, planContact } from './sequence.ts';
import { releaseHeldVictim } from './dog.ts';
import type { CombatContext, FighterId } from './context.ts';
import type { Fight, FolderFlight, FolderOutcome, FolderState, FightSignal, Seat } from './types.ts';
import { aiWorkerControlled, clearPreparedDefense, recordOpponentHit } from './hit-memory.ts';

/**
 * The Officer's Case Closed folder throw (#733): a standing, grounded special that
 * releases one spinning file folder along a high, slowly travelling forward pass.
 * The release rides the same gate as every voluntary ability in either seat under
 * any controller; a started `folder` action arms one release window keyed by that
 * execution. The window fires exactly once at the catalog boundary of unfrozen
 * simulation time and spawns a folder that is independent of its thrower: it flies
 * a straight, gentle high arc, is consumed by its first contact or the authored
 * range/arena edge, and never returns. A facing standing guard meets it as an
 * ordinary block; a crouching opponent stays below the pass. Contacts gather before
 * any damage applies, so a simultaneous folder and melee strike trade.
 */
export interface FolderContact {
  owner: FighterId; victim: FighterId; outcome: FolderOutcome;
  /** The execution that armed the pass; it identifies the hit for the AI history. */
  exec: number;
  /** Actual contact point along this step's swept path. */
  x: number; y: number; direction: 1 | -1;
}

const OWNERS = ['player', 'worker'] as const;
const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';
const other = (id: FighterId): FighterId => id === 'player' ? 'worker' : 'player';
/** One full forward pass: the authored range at the authored constant speed. */
export const folderFlightSeconds = combatData.folder.range / combatData.folder.speed;
/**
 * The conservative reach of one pass from the throwing seat: the release point
 * plus the authored travel. A target whose center is inside this band is reached
 * by the folder's center, so the policy commits only where the pass can arrive.
 */
export const folderReach = combatData.folder.launch.ahead + combatData.folder.range;

/** The seat's live folder, if any; a seat owns at most one. */
export const folderLive = (s: Fight, seat: Seat): FolderFlight | null =>
  s.folder.active.find(folder => folder.owner === seatSlot[seat]) ?? null;

/** Whether the seat's own Case Closed is ready to be asked for: no live folder of that seat. */
export function folderReady(s: Fight, seat: Seat): boolean {
  return folderLive(s, seat) === null;
}

/**
 * Whether the forward situation is inside the folder's authored reach band from
 * this seat: a grounded standing opponent whose center the one pass can reach.
 * A policy read, not a gate rule: an out-of-band request stays legal and misses.
 */
export function folderInRange(s: Fight, seat: Seat): boolean {
  const f = s[seatSlot[seat]], v = s[seatSlot[opponentSeat(seat)]];
  const gap = (v.x - f.x) * f.facing;
  return folderReady(s, seat) && v.y === 0 && gap > 0 && gap <= folderReach;
}

/** World height of the folder at one age of its flight: the authored rise over the pass. */
export function folderHeight(age: number): number {
  const tuning = combatData.folder, u = Math.max(0, Math.min(1, age / folderFlightSeconds));
  return tuning.launch.height + (tuning.landingHeight - tuning.launch.height) * u + tuning.arc * Math.sin(Math.PI * u);
}

/** The seat's voluntary Case Closed request: the shared gate revalidates grant and live state, then the throw starts. */
export function startFolder(context: CombatContext, seat: Seat): boolean {
  const s = context.state;
  return context.abilities.request(s, seat, 'folder', () => {
    seatRuntime(s, seat).series = [];
    context.fighter(seatSlot[seat]).action.play('folder');
  });
}

/** Fresh folder state: no armed window and no live folder. */
export function initialFolderState(): FolderState {
  return { pending: { player: null, worker: null }, active: [] };
}

/** Removes every armed window and live folder; the explicit practice round reset reads this. */
export function resetFolderState(s: Fight): void {
  s.folder.pending.player = null;
  s.folder.pending.worker = null;
  s.folder.active.length = 0;
}

/**
 * Session-owned Case Closed state: one armed release window per owner plus the
 * gathered contacts of this step. Releases happen in `step` on the unfrozen clock;
 * the contacts wait in the same pre-damage list as melee, clod and shot contacts,
 * so simultaneous hits resolve as one trade.
 */
export class Folders {
  private readonly context: CombatContext;
  /** Last issued folder id of this session; derived from the restored state so ids never repeat. */
  private seq: number;
  private gathered: FolderContact[] = [];
  constructor(context: CombatContext) {
    this.context = context;
    const ids = context.state.folder.active.map(folder => folder.id);
    this.seq = ids.length ? Math.max(...ids) : 0;
  }
  /**
   * Action hook (#733): a started `folder` action arms its window under that
   * execution's id, offset by the time the action already spent, so the folder
   * leaves exactly at the catalog boundary — pause and hitstop freeze the wait.
   */
  arm(owner: FighterId, startedAt: number, exec: number): void {
    if (!OWNERS.includes(owner)) throw new RangeError(`Unknown folder owner: ${String(owner)}`);
    const remaining = Math.max(0, combatData.folder.release - Math.max(0, startedAt));
    this.context.state.folder.pending[owner] = { owner, exec, remaining };
  }
  /**
   * One world step on the fight clock; the host passes 0 while hitstop freezes the
   * world, so the flights and their windows never move on wall-clock time. A frozen
   * step only runs the window bookkeeping below: the live passes neither move,
   * collide nor expire on the stopped clock, so a pass released on the very step
   * that opened the hitstop waits for the thaw. An interrupted owner, or an owner
   * whose arming execution was cleared or replaced, loses its window before the
   * boundary: a pre-release interruption cancels the throw and no folder spawns.
   */
  step(dt: number): void {
    const s = this.context.state, tuning = combatData.folder;
    // The live passes first: exactly one straight forward sweep per step, tested
    // against the victim's current world-space hurt geometry. Hitstop passes 0 and
    // skips the sweep outright — an age-zero pass overlapping the victim at the
    // freeze must not resolve as a contact through a degenerate standing sweep.
    if (dt > 0) {
      const remaining: FolderFlight[] = [];
      for (const folder of s.folder.active) {
        folder.age += dt;
        const fromY = folderHeight(folder.age - dt);
        const nextX = folder.x + folder.facing * tuning.speed * dt;
        const nextY = folderHeight(folder.age);
        const contact = this.contact(folder, { fromX: folder.x, fromY, toX: nextX, toY: nextY });
        if (contact) {
          this.gathered.push(contact);
          s.events.push({
            type: 'folder', target: contact.victim, x: contact.x, y: contact.y, power: 0, attack: 'folder',
            direction: contact.direction, folder: { phase: 'contact', owner: contact.owner, outcome: contact.outcome },
          });
          continue;
        }
        folder.x = nextX; folder.y = nextY;
        if (folder.age >= folderFlightSeconds - 1e-9) {
          this.expire(folder, 'range');
        } else if (folder.x < combatData.arena.minX || folder.x > combatData.arena.maxX) {
          this.expire(folder, 'arena');
        } else {
          remaining.push(folder);
        }
      }
      s.folder.active = remaining;
    }
    // The armed windows after the flight: a folder released at this boundary
    // appears at its approved hand point and starts travelling on the next step.
    for (const owner of OWNERS) {
      const pending = s.folder.pending[owner];
      if (!pending) continue;
      const f = s[owner], action = f.action;
      if (!action) { this.cancel(owner, 'interrupted'); continue; }
      if (f.hp <= 0 || f.stun > 0 || f.reaction !== null || action.kind !== 'folder' || action.exec !== pending.exec) {
        this.cancel(owner, action.kind !== 'folder' || action.exec !== pending.exec ? 'replaced' : 'interrupted');
        continue;
      }
      pending.remaining -= dt;
      if (pending.remaining <= 0) {
        s.folder.pending[owner] = null;
        this.release(owner, pending.exec);
      }
    }
  }
  /** The contacts of this step, gathered before any damage of the step applies. */
  collect(): FolderContact[] { const out = this.gathered; this.gathered = []; return out; }
  /** Round end keeps no live pass and disarms every window; unapplied contacts drop. */
  clearForRound(): void {
    const s = this.context.state;
    s.folder.pending.player = null; s.folder.pending.worker = null;
    s.folder.active.length = 0;
    this.gathered.length = 0;
  }
  /**
   * First physical overlap of the folder disc along this step's swept path; the
   * ordinary facing standing guard resolves the same reached pass as a block.
   * Out of reach, behind, downed or invulnerable victims take nothing.
   */
  private contact(folder: FolderFlight, sweep: { fromX: number; fromY: number; toX: number; toY: number }): FolderContact | null {
    const s = this.context.state, victimId = other(folder.owner), victim = s[victimId];
    if (victim.hp <= 0 || victim.reaction === 'down' || victim.invulnerable > 0) return null;
    const character = s.match[seatOf(victimId)];
    const hurt = fighterGeometry(victim, character === 'worker', this.context.moves, character, this.context.fighters, boxerBodyJabForSlot(s, victimId, this.context.moves, this.context.fighters)).hurt;
    let best: number | null = null;
    for (const box of hurt) {
      const t = entryT(sweep, box, combatData.folder.radius);
      if (t !== null && (best === null || t < best)) best = t;
    }
    if (best === null) return null;
    const owner = s[folder.owner];
    const facingAttacker = (owner.x - victim.x) * victim.facing > 0;
    const blocked = victim.blocking && facingAttacker;
    return {
      owner: folder.owner, victim: victimId, outcome: blocked ? 'blocked' : 'hit', exec: folder.exec,
      x: sweep.fromX + (sweep.toX - sweep.fromX) * best, y: sweep.fromY + (sweep.toY - sweep.fromY) * best,
      direction: folder.facing,
    };
  }
  private release(owner: FighterId, exec: number): void {
    const s = this.context.state, f = s[owner], tuning = combatData.folder;
    const x = f.x + f.facing * tuning.launch.ahead;
    s.folder.active.push({ id: ++this.seq, owner, exec, facing: f.facing, x, y: tuning.launch.height, age: 0 });
    s.events.push({
      type: 'folder', target: owner, x, y: tuning.launch.height, power: 0,
      folder: { phase: 'release', owner },
    });
  }
  private expire(folder: FolderFlight, reason: 'range' | 'arena'): void {
    const s = this.context.state;
    s.events.push({
      type: 'folder', target: folder.owner, x: folder.x, y: folder.y, power: 0,
      folder: { phase: 'expire', owner: folder.owner, reason },
    });
  }
  private cancel(owner: FighterId, reason: 'interrupted' | 'replaced'): void {
    const s = this.context.state;
    s.folder.pending[owner] = null;
    s.events.push({
      type: 'folder', target: owner, x: s[owner].x, y: combatData.folder.launch.height, power: 0,
      folder: { phase: 'cancel', owner, reason },
    });
  }
  /**
   * Applies one gathered contact: a clean hit deals the catalog damage through the
   * shared vitality and light reaction; a reached facing standing guard takes the
   * ordinary block path with its meter and break, never health. Both keep the
   * ordinary feedback events, and the AI victim records the pass it just met.
   */
  apply(contact: FolderContact): void {
    const s = this.context.state, victim = s[contact.victim], m = this.context.moves.folder;
    const ownerSeat = seatOf(contact.owner), victimSeat = seatOf(contact.victim);
    if (s[contact.owner].action?.kind === 'folder') this.context.fighter(contact.owner).action.connect(0, contact.outcome === 'blocked');
    const emit = (type: FightSignal, power: number) => s.events.push({
      type, target: contact.victim, x: contact.x, y: contact.y, power, attack: 'folder', direction: contact.direction,
    });
    const sequence = seatRuntime(s, victimSeat).sequence;
    // A defender inside the protected hand-back of a terminal knockdown (#818) takes no
    // damage and no control change: the pass is already spent, its contact event stands,
    // and the pending source state cannot retry the same contact forever.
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
    // The pass records its own execution for the AI history, even when the throw
    // clip has already recovered before the folder arrives.
    if (victimSeat === 'p2' && aiWorkerControlled(s)) {
      recordOpponentHit(s, 'folder', m.level, 0, contact.exec);
      s.brain.defendUntil = s.time + .85; s.brain.intent = 'guard'; s.brain.observedAttack = 'folder';
      s.brain.observedOutcome = 'hit'; s.brain.observedExec = contact.exec; s.brain.low = false;
    }
    this.context.fighter(contact.victim).vitality.damage(m.damage, s.training.enabled);
    // The folder hit joins the same defender-side budget (#818): a contact that fills it
    // is the terminal one and sends a surviving defender into the shared knockdown.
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
    attacker.combo = 1; attacker.comboDamage = m.damage; attacker.comboTime = 1.05; attacker.comboActive = true;
    attacker.linkDelay = combatData.commands.combo.delay;
    victimRuntime.comboQueue = []; victimRuntime.series = []; victimRuntime.comboActive = false;
    victimRuntime.combo = 0; victimRuntime.comboDamage = 0;
    if (s.training.enabled && victimSeat === 'p2') s.training.firstHit = true;
    emit('hit', m.damage);
  }
}
