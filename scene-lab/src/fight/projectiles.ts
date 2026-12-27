import { combatData } from './combat-data.ts';
import { resetBanditTileState } from './bandit-floor-tile.ts';
import { difficultyProfiles } from './difficulty.ts';
import { aiWorkerControlled, clearPreparedDefense, recordOpponentHit } from './hit-memory.ts';
import { fighterFaceZones, fighterGeometry } from './geometry.ts';
import { boxerBodyJabForSlot } from './matchup-calibration.ts';
import { seatRuntime } from './state.ts';
import { acceptContact, acceptGuardRefresh, handback, planContact } from './sequence.ts';
import { releaseHeldVictim } from './dog.ts';
import { isTrolleyAction, setTrolleyAvailability } from './trolley.ts';
import { HOT_SET_TRACKS, hotSetReleaseSpike, hotSetSegmentIntersectsBox, hotSetSpikeSegment, resetHotSetState } from './hot-set.ts';
import { setUmbrellaAvailability } from './umbrella.ts';
import { umbrellaBoomerangCatchX, umbrellaBoomerangOutboundHeight, umbrellaBoomerangReturnHeight } from './umbrella-boomerang.ts';
import type { MoveDefinition } from './moves.ts';
import type { CombatContext, FighterId } from './context.ts';
import type { Box } from './moves.ts';
import type { BanditWaveFlight, DirtFlick, DirtFlickOutcome, HotSetGroup, ProjectileEvent, QueueBarrier, Seat, StoolFlight, TicketFlight, TrolleyWrapRoute, UmbrellaBoomerangRoute, BanditTileFlight } from './types.ts';

/** One gathered dirt-clod or ticket contact, waiting in the same pre-damage list as the melee contacts of the step. */
export interface DirtFlickContact {
  /** Which projectile kind made the contact; the apply path reads its own tuning by it. */
  kind: 'clod' | 'ticket' | 'queue' | 'stool' | 'trolleyWrap' | 'banditWave' | 'banditTile' | 'umbrellaBoomerang' | 'hotSet';
  projectile: DirtFlick; victim: FighterId; outcome: DirtFlickOutcome;
  /** Actual contact point along this step's swept path. */
  x: number; y: number; direction: 1 | -1;
}
interface Sweep { fromX: number; fromY: number; toX: number; toY: number }

const EPS = 1e-9;
const OWNERS = ['player', 'worker'] as const;
const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';

/** Floor footprint of one released Bandit Ground Wave hazard along its committed heading (#1126). */
export function banditWaveBox(x: number, facing: 1 | -1): Box {
  const t = combatData.projectile.banditWave;
  const left = facing === 1 ? x + t.hitNear : x - t.hitFar;
  const right = facing === 1 ? x + t.hitFar : x - t.hitNear;
  return { left, bottom: 0, right, top: t.hitTop };
}
/** The existing hurt response of a light non-launch hit, carrying the confirmed face stun instead of move data. */
const faceHit = (stun: number, push = 0): MoveDefinition => ({
  cels: [], windup: 0, active: 0, recovery: 0, range: 0,
  damage: 0, level: 'high', push, hitstun: stun, stop: [0, .04], reaction: 'light', lift: 0,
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
  /** Sweeps of the returning umbrella routes tagged with the leg that produced them (#1141). */
  private boomerangSweeps = new Map<number, Sweep & { leg: 'outbound' | 'inbound' }>();
  /** Previous centers of each live Hot Set spike for its current-step swept collision (#1180). */
  private hotSetSweeps = new Map<number, Sweep>();
  private tileContacts: DirtFlickContact[] = [];
  constructor(context: CombatContext) {
    this.context = context;
    const ids = [...context.state.dirtFlick.active.map(clod => clod.id), ...context.state.ticket.active.map(ticket => ticket.id), ...context.state.queue.active.map(barrier => barrier.id),
      ...context.state.stool.active.map(flight => flight.id),
      ...OWNERS.map(owner => context.state.stool.ground[owner]?.id ?? 0),
      ...OWNERS.map(owner => context.state.trolley.wraps[owner]?.id ?? 0),
      ...OWNERS.map(owner => context.state.umbrellaBoomerang.routes[owner]?.id ?? 0)];
    this.seq = ids.length ? Math.max(...ids) : 0;
    const bw = context.state.banditWave;
    if (bw) {
      bw.seq = Math.max(bw.seq, ...bw.active.map(wave => wave.id), 0);
      for (const wave of bw.active) bw.lastExec[wave.owner] = Math.max(bw.lastExec[wave.owner], wave.exec);
    }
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
  /** Whether a new ticket release window may open for this owner right now (#1036). */
  canLaunchTicket(owner: FighterId): boolean {
    const t = this.context.state.ticket;
    return OWNERS.includes(owner) && !t.pending[owner] && !t.active.some(flight => flight.owner === owner) && this.context.state[owner].hp > 0;
  }
  /**
   * Action hook (#1036): a started `grandmaTicket` action arms the ticket window, offset by the
   * time the action already spent, so the ticket leaves exactly once at the point-gesture boundary.
   * An impossible window (the owner's own ticket already in flight) fails safely without a throw:
   * the action stays a visible cast while the strict scenario entry keeps its own contract.
   */
  launchTicketForAction(owner: FighterId, startedAt: number): void {
    if (!this.canLaunchTicket(owner)) return;
    const remaining = Math.max(0, combatData.projectile.ticket.startup - Math.max(0, startedAt));
    this.context.state.ticket.pending[owner] = { owner, remaining };
  }
  /** Whether a new queue barrier window may open for this owner right now (#1037). */
  canLaunchQueue(owner: FighterId): boolean {
    const q = this.context.state.queue;
    // A lingering resolved barrier is visual only: its fade never delays the next window (#1080).
    return OWNERS.includes(owner) && !q.pending[owner] && !q.active.some(b => b.owner === owner && !b.resolved) && this.context.state[owner].hp > 0;
  }
  /** Action hook (#1037): a started `grandmaQueue` action arms the barrier window. */
  launchQueueForAction(owner: FighterId, startedAt: number): void {
    if (!this.canLaunchQueue(owner)) return;
    const remaining = Math.max(0, combatData.projectile.queue.startup - Math.max(0, startedAt));
    this.context.state.queue.pending[owner] = { owner, remaining };
  }
  /** Whether this owner has neither a placed stool nor a flying stool (#1142). */
  canLaunchStool(owner: FighterId): boolean {
    const st = this.context.state.stool;
    return OWNERS.includes(owner) && !st.ground[owner] && !st.active.some(flight => flight.owner === owner) && this.context.state[owner].hp > 0;
  }
  /**
   * Action hook (#1142): a started `grandmaStoolBackflip` places one stool on the
   * floor at its center socket `launchAhead` ahead of the caster, owned by this
   * execution (`exec`). An impossible window fails safely without a throw.
   */
  launchStoolForAction(owner: FighterId, startedAt: number, exec: number): void {
    const tuning = combatData.projectile.stool;
    if (!this.canLaunchStool(owner) || startedAt >= tuning.startup - EPS) return;
    const f = this.context.state[owner];
    this.context.state.stool.ground[owner] = {
      id: ++this.seq, owner, exec, facing: f.facing,
      x: f.x + f.facing * tuning.launchAhead, y: tuning.launchHeight,
    };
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
    // The ticket windows (#1036): the same interruption contract as the clod's —
    // a hit, downed or otherwise committed owner spawns nothing.
    for (const owner of OWNERS) {
      const pending = s.ticket.pending[owner];
      if (!pending) continue;
      const f = s[owner];
      if (f.hp <= 0 || f.stun > 0 || f.reaction !== null) s.ticket.pending[owner] = null;
      else {
        pending.remaining -= dt;
        if (pending.remaining <= 0) {
          s.ticket.pending[owner] = null;
          this.releaseTicket(pending.owner);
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
    this.boomerangSweeps.clear();
    this.hotSetSweeps.clear();
    this.stepUmbrellaBoomerangs(dt);
    this.stepBanditWaves(dt);
    this.stepBanditTiles(dt);
    this.stepHotSet(dt);
    this.stepTrolleyWraps(dt);
    for (const clod of d.active) {
      clod.age += dt;
      clod.vy -= tuning.gravity * dt;
      const sweep = { fromX: clod.x, fromY: clod.y };
      clod.x += clod.vx * dt;
      clod.y += clod.vy * dt;
      this.sweeps.set(clod.id, { ...sweep, toX: clod.x, toY: clod.y });
    }
    // The queue barrier windows (#1037): the same interruption contract.
    for (const owner of OWNERS) {
      const pending = s.queue.pending[owner];
      if (!pending) continue;
      const f = s[owner];
      if (f.hp <= 0 || f.stun > 0 || f.reaction !== null) s.queue.pending[owner] = null;
      else {
        pending.remaining -= dt;
        if (pending.remaining <= 0) {
          s.queue.pending[owner] = null;
          this.releaseQueue(pending.owner);
        }
      }
    }
    // The ticket flights (#1036): straight, gravity-free, fixed at the release.
    for (const ticket of s.ticket.active) {
      ticket.age += dt;
      const sweep = { fromX: ticket.x, fromY: ticket.y };
      ticket.x += ticket.vx * dt;
      this.sweeps.set(ticket.id, { ...sweep, toX: ticket.x, toY: ticket.y });
    }
    // The queue barriers (#1037): stationary, the age advances for TTL and phases.
    for (const barrier of s.queue.active) {
      barrier.age += dt;
    }
    // The kicked stools (#1142): ballistic short low arc and forward tumble on the
    // unfrozen world clock; each flight sweeps from its previous center to its new one.
    const stoolTuning = combatData.projectile.stool;
    for (const flight of s.stool.active) {
      flight.age += dt;
      flight.vy -= stoolTuning.gravity * dt;
      const sweep = { fromX: flight.x, fromY: flight.y };
      flight.x += flight.vx * dt;
      flight.y += flight.vy * dt;
      flight.angle += flight.spin * dt;
      this.sweeps.set(flight.id, { ...sweep, toX: flight.x, toY: flight.y });
    }
    // Placed stools (#1142): separation happens once at the take-off beat of the
    // owning live execution. Before separation an interrupted owner (hit, stun,
    // reaction, down, lost execution or non-fighting phase) loses the floor stool
    // and never spawns its flight; after separation flight is independent.
    for (const owner of OWNERS) {
      const ground = s.stool.ground[owner];
      if (!ground) continue;
      const f = s[owner], action = f.action;
      const ownedLive = !!action && action.kind === 'grandmaStoolBackflip' && (action.exec === undefined || action.exec === ground.exec);
      if (f.hp <= 0 || f.stun > 0 || f.reaction !== null || s.phase !== 'fighting' || !ownedLive) {
        s.stool.ground[owner] = null;
        continue;
      }
      if (action!.time >= stoolTuning.startup - EPS) {
        s.stool.ground[owner] = null;
        const flight: StoolFlight = {
          id: ground.id, owner, facing: ground.facing, x: ground.x, y: ground.y,
          vx: ground.facing * stoolTuning.forwardSpeed, vy: stoolTuning.upSpeed,
          angle: 0, spin: stoolTuning.spin, age: 0,
        };
        s.stool.active.push(flight);
        this.emit(flight.x, flight.y, { phase: 'spawn', id: flight.id, owner: flight.owner });
      }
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
    const ticketTuning = combatData.projectile.ticket;
    const queueTuning = combatData.projectile.queue;
    const contacts: DirtFlickContact[] = [];
    for (const clod of s.dirtFlick.active) {
      const victim: FighterId = clod.owner === 'player' ? 'worker' : 'player';
      const f = s[victim], sweep = this.sweeps.get(clod.id);
      if (!sweep || f.hp <= 0 || f.reaction === 'down' || f.invulnerable > 0) continue;
      const character = s.match[victim === 'player' ? 'p1' : 'p2'], worker = character === 'worker';
      const bodyJab = boxerBodyJabForSlot(s, victim, this.context.moves, this.context.fighters);
      const best = firstContact(sweep, fighterGeometry(f, worker, this.context.moves, character, this.context.fighters, bodyJab).hurt, fighterFaceZones(f, worker, this.context.moves, character, this.context.fighters), tuning.radius);
      if (!best) continue;
      const guarded = f.blocking && (clod.x - f.x) * f.facing > 0 &&
        (tuning.level === 'low' ? f.crouch : tuning.level === 'overhead' ? !f.crouch : true);
      const outcome: DirtFlickOutcome = guarded ? 'blocked' : best.outcome;
      const point = at(sweep, best.t);
      contacts.push({ kind: 'clod', projectile: clod, victim, outcome, x: point.x, y: point.y, direction: clod.facing });
    }
    // The ticket contacts (#1036): the same swept math, one ordinary blockable
    // outcome per flight — the guard rules of the ticket's own level decide.
    for (const ticket of s.ticket.active) {
      const victim: FighterId = ticket.owner === 'player' ? 'worker' : 'player';
      const f = s[victim], sweep = this.sweeps.get(ticket.id);
      if (!sweep || f.hp <= 0 || f.reaction === 'down' || f.invulnerable > 0) continue;
      const character = s.match[victim === 'player' ? 'p1' : 'p2'], worker = character === 'worker';
      const bodyJab = boxerBodyJabForSlot(s, victim, this.context.moves, this.context.fighters);
      const best = firstContact(sweep, fighterGeometry(f, worker, this.context.moves, character, this.context.fighters, bodyJab).hurt, [], ticketTuning.radius);
      if (!best) continue;
      const guarded = f.blocking && (ticket.x - f.x) * f.facing > 0 &&
        (ticketTuning.level === 'low' ? f.crouch : ticketTuning.level === 'overhead' ? !f.crouch : true);
      const point = at(sweep, best.t);
      contacts.push({ kind: 'ticket', projectile: { ...ticket, vy: 0 } as DirtFlick, victim, outcome: guarded ? 'blocked' : 'body', x: point.x, y: point.y, direction: ticket.facing });
    }
    // The queue barrier contacts (#1037): a stationary zone overlap resolves
    // one ordinary blockable repulsion. The barrier checks the opponent's
    // current hurt geometry at its own world point.
    for (const barrier of s.queue.active) {
      if (barrier.resolved) continue;
      const victim: FighterId = barrier.owner === 'player' ? 'worker' : 'player';
      const f = s[victim];
      if (f.hp <= 0 || f.reaction === 'down' || f.invulnerable > 0) continue;
      const character = s.match[victim === 'player' ? 'p1' : 'p2'], worker = character === 'worker';
      const bodyJab = boxerBodyJabForSlot(s, victim, this.context.moves, this.context.fighters);
      const zones = fighterGeometry(f, worker, this.context.moves, character, this.context.fighters, bodyJab).hurt;
      const barrierBox: Box = { left: barrier.x - queueTuning.radius, bottom: 0, right: barrier.x + queueTuning.radius, top: 600 };
      for (const zone of zones) {
        if (zone.left < barrierBox.right && zone.right > barrierBox.left && zone.bottom < barrierBox.top) {
          const guarded = f.blocking && (barrier.x - f.x) * f.facing > 0;
          const point = { x: barrier.x, y: f.y + 200 };
          contacts.push({ kind: 'queue', projectile: { id: barrier.id, owner: barrier.owner, facing: barrier.facing, x: barrier.x, y: 0, vx: 0, vy: 0, age: barrier.age } as DirtFlick,
            victim, outcome: guarded ? 'blocked' : 'body', x: point.x, y: point.y, direction: barrier.facing });
          barrier.resolved = true;
          // Contact eligibility ends here; the barrier keeps drawing its short visible fade (#1080).
          barrier.resolvedAt = barrier.age;
          break;
        }
      }
    }
    const stoolTuning = combatData.projectile.stool;
    // The flying stool contacts (#1142): swept against the opponent's hurt zones on
    // the short low arc; one blockable contact consumes the flight on either guard
    // or clean hit. A low-profile miss continues to floor or arena-edge cleanup.
    for (const flight of s.stool.active) {
      const victim: FighterId = flight.owner === 'player' ? 'worker' : 'player';
      const f = s[victim], sweep = this.sweeps.get(flight.id);
      if (!sweep || f.hp <= 0 || f.reaction === 'down' || f.invulnerable > 0) continue;
      const character = s.match[victim === 'player' ? 'p1' : 'p2'], worker = character === 'worker';
      const bodyJab = boxerBodyJabForSlot(s, victim, this.context.moves, this.context.fighters);
      const best = firstContact(sweep, fighterGeometry(f, worker, this.context.moves, character, this.context.fighters, bodyJab).hurt, [], stoolTuning.radius);
      if (!best) continue;
      const point = at(sweep, best.t);
      const guarded = f.blocking && (point.x - f.x) * f.facing > 0 &&
        (stoolTuning.level === 'low' ? f.crouch : stoolTuning.level === 'overhead' ? !f.crouch : true);
      contacts.push({ kind: 'stool', projectile: flight, victim, outcome: guarded ? 'blocked' : 'body', x: point.x, y: point.y, direction: flight.facing });
    }
    // The independent Trolley Wrap outbound contact (#1138): one blockable low
    // touch, once per use; the cart passes or contacts and keeps its full route.
    const wrapTuning = combatData.projectile.trolleyWrap;
    for (const owner of OWNERS) {
      const route = s.trolley.wraps[owner];
      if (!route || route.phase !== 'outbound' || route.contacted) continue;
      const victim: FighterId = owner === 'player' ? 'worker' : 'player';
      const f = s[victim], sweep = this.sweeps.get(route.id);
      if (!sweep || f.hp <= 0 || f.reaction === 'down' || f.invulnerable > 0) continue;
      const character = s.match[victim === 'player' ? 'p1' : 'p2'], worker = character === 'worker';
      const bodyJab = boxerBodyJabForSlot(s, victim, this.context.moves, this.context.fighters);
      const hurt = fighterGeometry(f, worker, this.context.moves, character, this.context.fighters, bodyJab).hurt;
      const sweptLeft = route.facing === 1 ? sweep.fromX + wrapTuning.hitNear : sweep.toX - wrapTuning.hitFar;
      const sweptRight = route.facing === 1 ? sweep.toX + wrapTuning.hitFar : sweep.fromX - wrapTuning.hitNear;
      let point: { x: number; y: number } | null = null;
      for (const box of hurt) {
        if (box.bottom >= wrapTuning.hitTop || box.top <= 0) continue;
        if (box.right < sweptLeft || box.left > sweptRight) continue;
        const cartLeft = route.facing === 1 ? route.x + wrapTuning.hitNear : route.x - wrapTuning.hitFar;
        const cartRight = route.facing === 1 ? route.x + wrapTuning.hitFar : route.x - wrapTuning.hitNear;
        point = {
          x: (Math.max(cartLeft, box.left) + Math.min(cartRight, box.right)) / 2,
          y: Math.min(wrapTuning.hitTop, box.top) / 2,
        };
        break;
      }
      if (!point) continue;
      const guarded = f.blocking && (route.x - f.x) * f.facing > 0 && f.crouch;
      route.contacted = true;
      contacts.push({
        kind: 'trolleyWrap',
        projectile: { id: route.id, owner: route.owner, facing: route.facing, x: route.x, y: 0, vx: route.facing * wrapTuning.outboundSpeed, vy: 0, age: route.age },
        victim, outcome: guarded ? 'blocked' : 'body', x: point.x, y: point.y, direction: route.facing,
      });
    }
    // The released Ground Wave floor hazards (#1126): one bounded low contact against a grounded,
    // non-downed, non-invulnerable defender outside the wake-up sequence. Airborne targets are
    // crossed harmlessly and the wave keeps travelling its one lifecycle.
    const waveTuning = combatData.projectile.banditWave;
    for (const wave of s.banditWave.active) {
      if (wave.resolved) continue;
      const victim: FighterId = wave.owner === 'player' ? 'worker' : 'player';
      const victimSeat = seatOf(victim), f = s[victim];
      if (f.hp <= 0 || f.y > EPS || f.reaction === 'down' || f.reaction === 'getup' || f.invulnerable > 0) continue;
      if (seatRuntime(s, victimSeat).getup.state) continue;
      const character = s.match[victimSeat], worker = character === 'worker';
      const bodyJab = boxerBodyJabForSlot(s, victim, this.context.moves, this.context.fighters);
      const box = banditWaveBox(wave.x, wave.facing);
      const hurt = fighterGeometry(f, worker, this.context.moves, character, this.context.fighters, bodyJab).hurt;
      const zone = hurt.find(b => b.left < box.right && b.right > box.left && b.bottom < box.top && b.top > box.bottom);
      if (!zone) continue;
      const guarded = f.blocking && (wave.x - f.x) * f.facing > 0 &&
        (waveTuning.level === 'low' ? f.crouch : waveTuning.level === 'overhead' ? !f.crouch : true);
      const pointX = (Math.max(box.left, zone.left) + Math.min(box.right, zone.right)) / 2;
      contacts.push({
        kind: 'banditWave',
        projectile: { id: wave.id, owner: wave.owner, facing: wave.facing, x: wave.x, y: 0, vx: wave.facing * waveTuning.forwardSpeed, vy: 0, age: wave.age },
        victim, outcome: guarded ? 'blocked' : 'body', x: pointX, y: waveTuning.hitTop / 2, direction: wave.facing,
      });
    }
    // Angelika's Hot Set fan (#1180): every spike is an independent projectile with
    // its own swept collision and at most one clean hit or block resolution. Several
    // spikes in one volley may connect in the same or later steps; a spike that
    // resolves is consumed by applyHotSet while the others keep flying.
    const hotTuning = combatData.projectile.hotSet;
    for (const owner of OWNERS) {
      const group = s.hotSet.groups[owner];
      if (!group) continue;
      const victim: FighterId = owner === 'player' ? 'worker' : 'player';
      const f = s[victim], victimSeat = seatOf(victim);
      if (f.hp <= 0 || f.reaction === 'down' || f.reaction === 'getup' || f.invulnerable > 0) continue;
      if (seatRuntime(s, victimSeat).getup.state) continue;
      const character = s.match[victimSeat], worker = character === 'worker';
      const bodyJab = boxerBodyJabForSlot(s, victim, this.context.moves, this.context.fighters);
      const hurt = fighterGeometry(f, worker, this.context.moves, character, this.context.fighters, bodyJab).hurt;
      for (const spike of group.spikes) {
        const sweep = this.hotSetSweeps.get(spike.id);
        const positions: Array<[number, number]> = sweep
          ? [[sweep.fromX, sweep.fromY], [(sweep.fromX + sweep.toX) / 2, (sweep.fromY + sweep.toY) / 2], [spike.x, spike.y]]
          : [[spike.x, spike.y]];
        let hitBox: Box | null = null;
        for (const [x, y] of positions) {
          const segment = hotSetSpikeSegment(spike, group.facing, x, y);
          for (const box of hurt) {
            const expanded: Box = {
              left: box.left - hotTuning.radius, right: box.right + hotTuning.radius,
              bottom: box.bottom - hotTuning.radius, top: box.top + hotTuning.radius,
            };
            if (hotSetSegmentIntersectsBox(segment.ax, segment.ay, segment.bx, segment.by, expanded)) {
              hitBox = box; break;
            }
          }
          if (hitBox) break;
        }
        if (!hitBox) continue;
        const pointX = Math.max(hitBox.left, Math.min(hitBox.right, spike.x));
        const pointY = Math.max(hitBox.bottom, Math.min(hitBox.top, spike.y));
        const guarded = f.blocking && (s[owner].x - f.x) * f.facing > 0 &&
          (hotTuning.level === 'low' ? f.crouch : hotTuning.level === 'overhead' ? !f.crouch : true);
        contacts.push({
          kind: 'hotSet',
          projectile: { id: spike.id, owner, facing: group.facing, x: spike.x, y: spike.y, vx: spike.vx, vy: spike.vy, age: spike.age } as DirtFlick,
          victim, outcome: guarded ? 'blocked' : 'body', x: pointX, y: pointY, direction: group.facing,
        });
      }
    }
    if (this.tileContacts.length) {
      contacts.push(...this.tileContacts);
      this.tileContacts.length = 0;
    }
    // The independent Umbrella Boomerang legs (#1141): each leg offers at most one
    // blockable mid contact on its own swept path; the leg that produced the sweep
    // is read from the tagged sweep so the reversal step never creates an extra hit.
    const boomerangTuning = combatData.projectile.umbrellaBoomerang;
    for (const owner of OWNERS) {
      const route = s.umbrellaBoomerang.routes[owner];
      if (!route) continue;
      const sweep = this.boomerangSweeps.get(route.id);
      if (!sweep) continue;
      if (sweep.leg === 'outbound' ? route.outboundContacted : route.inboundContacted) continue;
      const victim: FighterId = owner === 'player' ? 'worker' : 'player';
      const f = s[victim];
      if (f.hp <= 0 || f.reaction === 'down' || f.reaction === 'getup' || f.invulnerable > 0) continue;
      const character = s.match[victim === 'player' ? 'p1' : 'p2'], worker = character === 'worker';
      const bodyJab = boxerBodyJabForSlot(s, victim, this.context.moves, this.context.fighters);
      const hurt = fighterGeometry(f, worker, this.context.moves, character, this.context.fighters, bodyJab).hurt;
      let best: { t: number; box: Box } | null = null;
      for (const box of hurt) {
        const t = entryT(sweep, box, boomerangTuning.radius);
        if (t !== null && (!best || t < best.t - EPS)) best = { t, box };
      }
      if (!best) continue;
      const point = at(sweep, best.t);
      const ownerF = s[route.owner];
      const guarded = f.blocking && (ownerF.x - f.x) * f.facing > 0 &&
        (boomerangTuning.level === 'low' ? f.crouch : boomerangTuning.level === 'overhead' ? !f.crouch : true);
      if (sweep.leg === 'outbound') route.outboundContacted = true; else route.inboundContacted = true;
      const direction: 1 | -1 = sweep.toX >= sweep.fromX ? 1 : -1;
      contacts.push({
        kind: 'umbrellaBoomerang',
        projectile: { id: route.id, owner: route.owner, facing: route.facing, x: route.x, y: route.y, vx: 0, vy: 0, age: route.age },
        victim, outcome: guarded ? 'blocked' : 'body', x: point.x, y: point.y, direction,
      });
    }
    return contacts;
  }
  /** Applies one gathered contact: damage once per projectile, the face stun only for a clean clod face hit. */
  apply(contact: DirtFlickContact): void {
    if (contact.kind === 'banditTile') return this.applyBanditTile(contact);
    if (contact.kind === 'banditWave') return this.applyBanditWave(contact);
    if (contact.kind === 'ticket') return this.applyTicket(contact);
    if (contact.kind === 'queue') return this.applyQueue(contact);
    if (contact.kind === 'stool') return this.applyStool(contact);
    if (contact.kind === 'trolleyWrap') return this.applyTrolleyWrap(contact);
    if (contact.kind === 'umbrellaBoomerang') return this.applyUmbrellaBoomerang(contact);
    if (contact.kind === 'hotSet') return this.applyHotSet(contact);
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
    // Protection consumes the flight without turning its lifecycle contact into hit or guard feedback.
    if (handback(sequence)) {
      emit('suppressed', 0);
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
  /**
   * Applies one gathered ticket contact (#1036): the ordinary hit response — damage
   * once per flight, the hitstop and the push of the ticket's tuning, and the clean
   * hit's hurt reaction through the shared sequence; a held guard consumes the flight
   * as a block with no damage. Protection hands the flight back unresolved.
   */
  private applyTicket(contact: DirtFlickContact): void {
    const s = this.context.state, tuning = combatData.projectile.ticket;
    const victimId = contact.victim, victim = s[victimId];
    const index = s.ticket.active.findIndex(flight => flight.id === contact.projectile.id);
    if (index >= 0) s.ticket.active.splice(index, 1);
    this.sweeps.delete(contact.projectile.id);
    const emit = (outcome: DirtFlickOutcome, power: number) => s.events.push({
      type: 'projectile', target: victimId, x: contact.x, y: contact.y, power, direction: contact.direction,
      projectile: { phase: 'contact', id: contact.projectile.id, owner: contact.projectile.owner, outcome },
    });
    const sequence = seatRuntime(s, seatOf(victimId)).sequence;
    if (handback(sequence)) {
      emit('suppressed', 0);
      return;
    }
    if (contact.outcome === 'blocked') {
      seatRuntime(s, seatOf(victimId)).blocked++;
      this.context.fighter(victimId).defense.block(tuning.damage);
      victim.stop = Math.max(victim.stop, tuning.stop[0]);
      victim.knockback = contact.direction * tuning.push * 4;
      emit('blocked', tuning.damage);
      acceptGuardRefresh(sequence);
      return;
    }
    const scale = s.match.controllers[seatOf(contact.projectile.owner)] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
    const damage = Math.ceil(tuning.damage * scale);
    this.context.fighter(victimId).vitality.damage(damage, s.training.enabled);
    victim.stop = Math.max(victim.stop, tuning.stop[0]);
    // The clean contact pushes through the shared reaction (#1079): the reaction
    // writes the signed knockback, so the configured push rides the move data
    // instead of a pre-reaction impulse the reaction overwrote.
    this.context.fighter(victimId).reaction.hit(faceHit(tuning.hitstun, tuning.push), contact.direction, .19);
    acceptContact(sequence, planContact(sequence, tuning.damage), tuning.damage);
    emit('body', damage);
  }
  /**
   * Applies one gathered Trolley Wrap outbound contact (#1138): one ordinary
   * blockable low outcome on the shared match state — a clean contact trips
   * into the ordinary knockdown and wake-up with the catalog tuning, a held
   * crouching low guard blocks with no HP damage and the smaller guard push,
   * and protection hand-back suppresses it. The independent route is never
   * consumed or cut short by this contact; its return leg remains harmless.
   */
  private applyTrolleyWrap(contact: DirtFlickContact): void {
    const s = this.context.state, tuning = combatData.projectile.trolleyWrap;
    const victimId = contact.victim, victim = s[victimId];
    const route = s.trolley.wraps[contact.projectile.owner];
    if (!route) return;
    const emit = (outcome: DirtFlickOutcome, power: number) => s.events.push({
      type: 'projectile', target: victimId, x: contact.x, y: contact.y, power, direction: contact.direction,
      projectile: { phase: 'contact', id: route.id, owner: route.owner, outcome },
    });
    const sequence = seatRuntime(s, seatOf(victimId)).sequence;
    if (handback(sequence)) {
      emit('suppressed', 0);
      return;
    }
    if (contact.outcome === 'blocked') {
      seatRuntime(s, seatOf(victimId)).blocked++;
      this.context.fighter(victimId).defense.block(tuning.damage);
      victim.stop = Math.max(victim.stop, tuning.stop[0]);
      victim.knockback = contact.direction * tuning.guardPush * 12;
      emit('blocked', tuning.damage);
      acceptGuardRefresh(sequence);
      return;
    }
    const scale = s.match.controllers[seatOf(route.owner)] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
    const damage = Math.ceil(tuning.damage * scale);
    this.context.fighter(victimId).vitality.damage(damage, s.training.enabled);
    victim.stop = Math.max(victim.stop, tuning.stop[0]);
    const trip: MoveDefinition = {
      cels: [], windup: 0, active: 0, recovery: 0, range: 0,
      damage: tuning.damage, level: tuning.level, push: tuning.push, hitstun: tuning.hitstun,
      stop: tuning.stop, reaction: 'down', lift: 0,
    };
    const plan = planContact(sequence, 0);
    if (plan.terminal) {
      this.context.fighter(victimId).reaction.terminal({ stun: tuning.hitstun, push: tuning.push }, contact.direction, .19);
      releaseHeldVictim(s, victimId);
    } else {
      this.context.fighter(victimId).reaction.hit(trip, contact.direction, .19);
    }
    acceptContact(sequence, plan, 0);
    const runtime = seatRuntime(s, seatOf(victimId));
    const knockdown = runtime.getup.policy !== null && victim.hp > 0;
    runtime.getup.state = knockdown
      ? { phase: victim.y > 0 ? 'airborne' : 'down', armed: false, landing: victim.y > 0 ? null : s.time, deadline: null, progress: 0 }
      : null;
    emit('body', damage);
  }
  /**
   * Applies one gathered stool contact (#1142): one ordinary blockable outcome on
   * the shared match state — clean contact deals its catalog damage, hitstun and
   * push through the shared reaction and sequence, a held guard consumes the stool
   * with 0 HP damage and the shared guard rules, and protection hand-back resolves
   * the flight without damage or hit feedback. Always consumes the stool.
   */
  private applyStool(contact: DirtFlickContact): void {
    const s = this.context.state, tuning = combatData.projectile.stool;
    const victimId = contact.victim, victim = s[victimId];
    const index = s.stool.active.findIndex(flight => flight.id === contact.projectile.id);
    if (index >= 0) s.stool.active.splice(index, 1);
    this.sweeps.delete(contact.projectile.id);
    const emit = (outcome: DirtFlickOutcome, power: number) => s.events.push({
      type: 'projectile', target: victimId, x: contact.x, y: contact.y, power, direction: contact.direction,
      projectile: { phase: 'contact', id: contact.projectile.id, owner: contact.projectile.owner, outcome },
    });
    const sequence = seatRuntime(s, seatOf(victimId)).sequence;
    if (handback(sequence)) {
      emit('suppressed', 0);
      return;
    }
    if (contact.outcome === 'blocked') {
      seatRuntime(s, seatOf(victimId)).blocked++;
      this.context.fighter(victimId).defense.block(tuning.damage);
      victim.stop = Math.max(victim.stop, tuning.stop[0]);
      victim.knockback = contact.direction * tuning.push * 4;
      emit('blocked', tuning.damage);
      acceptGuardRefresh(sequence);
      return;
    }
    const scale = s.match.controllers[seatOf(contact.projectile.owner)] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
    const damage = Math.ceil(tuning.damage * scale);
    this.context.fighter(victimId).vitality.damage(damage, s.training.enabled);
    victim.stop = Math.max(victim.stop, tuning.stop[0]);
    this.context.fighter(victimId).reaction.hit(faceHit(tuning.hitstun, tuning.push), contact.direction, .19);
    acceptContact(sequence, planContact(sequence, tuning.damage), tuning.damage);
    emit('body', damage);
  }
  /**
   * Applies one gathered Ground Wave contact (#1126): consumes contact eligibility once,
   * deals clean catalog damage and light push through the shared sequence on an unguarded
   * target, or the shared low-guard block path (0 HP damage, smaller guard push, meter cost)
   * when the defender crouch-blocks it. Protection hand-back suppresses the contact without
   * damage or feedback. Never touches Bandit's own action result or melee strike counters.
   */
  private applyBanditWave(contact: DirtFlickContact): void {
    const s = this.context.state, tuning = combatData.projectile.banditWave;
    const wave = s.banditWave.active.find(item => item.id === contact.projectile.id);
    if (!wave || wave.resolved) return;
    wave.resolved = true; wave.resolvedAt = wave.age;
    const victimId = contact.victim, victim = s[victimId];
    const emit = (outcome: DirtFlickOutcome, power: number) => s.events.push({
      type: 'projectile', target: victimId, x: contact.x, y: contact.y, power, direction: contact.direction,
      projectile: { phase: 'contact', id: wave.id, owner: wave.owner, outcome },
    });
    const sequence = seatRuntime(s, seatOf(victimId)).sequence;
    if (handback(sequence)) {
      wave.outcome = null;
      emit('suppressed', 0);
      return;
    }
    const ownerFighter = s[wave.owner];
    if (contact.outcome === 'blocked') {
      wave.outcome = 'block';
      seatRuntime(s, seatOf(victimId)).blocked++;
      const held = this.context.fighter(victimId).defense.block(tuning.damage);
      victim.stop = Math.max(victim.stop, tuning.stop[1]);
      victim.knockback = contact.direction * tuning.guardPush * 12;
      if (held) ownerFighter.stop = Math.max(ownerFighter.stop, tuning.stop[0]);
      emit('blocked', tuning.damage);
      acceptGuardRefresh(sequence);
      return;
    }
    wave.outcome = 'hit';
    const scale = s.match.controllers[seatOf(wave.owner)] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
    const damage = Math.ceil(tuning.damage * scale);
    this.context.fighter(victimId).vitality.damage(damage, s.training.enabled);
    victim.stop = Math.max(victim.stop, tuning.stop[1]);
    ownerFighter.stop = Math.max(ownerFighter.stop, tuning.stop[0]);
    const hitMove: MoveDefinition = {
      cels: [], windup: 0, active: 0, recovery: 0, range: 0,
      damage: tuning.damage, level: tuning.level, push: tuning.push, hitstun: tuning.hitstun,
      stop: tuning.stop, reaction: 'light', lift: 0,
    };
    const plan = planContact(sequence, 0);
    if (plan.terminal) {
      this.context.fighter(victimId).reaction.terminal({ stun: tuning.hitstun, push: tuning.push }, contact.direction, .19);
      releaseHeldVictim(s, victimId);
    } else {
      this.context.fighter(victimId).reaction.hit(hitMove, contact.direction, .19);
    }
    acceptContact(sequence, plan, 0);
    const runtime = seatRuntime(s, seatOf(victimId));
    runtime.comboQueue = []; runtime.series = []; runtime.comboActive = false; runtime.combo = 0; runtime.comboDamage = 0;
    if (plan.terminal && runtime.getup.policy !== null && victim.hp > 0) {
      runtime.getup.state = { phase: victim.y > 0 ? 'airborne' : 'down', armed: false, landing: victim.y > 0 ? null : s.time, deadline: null, progress: 0 };
    }
    emit('body', damage);
  }
  /**
   * Applies one gathered Umbrella Boomerang leg contact (#1141): a clean contact
   * deals the catalog damage and ordinary light reaction through the shared
   * sequence, a held guard blocks with no HP damage and the smaller guard push,
   * and protection hand-back suppresses it. The route keeps flying either way,
   * and each leg resolves at most one contact.
   */
  private applyUmbrellaBoomerang(contact: DirtFlickContact): void {
    const s = this.context.state, tuning = combatData.projectile.umbrellaBoomerang;
    const route = s.umbrellaBoomerang.routes[contact.projectile.owner];
    if (!route || route.id !== contact.projectile.id) return;
    const victimId = contact.victim, victim = s[victimId];
    const emit = (outcome: DirtFlickOutcome, power: number) => s.events.push({
      type: 'projectile', target: victimId, x: contact.x, y: contact.y, power, direction: contact.direction,
      projectile: { phase: 'contact', id: route.id, owner: route.owner, outcome },
    });
    const sequence = seatRuntime(s, seatOf(victimId)).sequence;
    if (handback(sequence)) {
      emit('suppressed', 0);
      return;
    }
    if (contact.outcome === 'blocked') {
      seatRuntime(s, seatOf(victimId)).blocked++;
      this.context.fighter(victimId).defense.block(tuning.damage);
      victim.stop = Math.max(victim.stop, tuning.stop[0]);
      victim.knockback = contact.direction * tuning.guardPush * 12;
      emit('blocked', tuning.damage);
      acceptGuardRefresh(sequence);
      return;
    }
    const scale = s.match.controllers[seatOf(route.owner)] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
    const damage = Math.ceil(tuning.damage * scale);
    this.context.fighter(victimId).vitality.damage(damage, s.training.enabled);
    victim.stop = Math.max(victim.stop, tuning.stop[0]);
    const plan = planContact(sequence, 0);
    if (plan.terminal) {
      this.context.fighter(victimId).reaction.terminal({ stun: tuning.hitstun, push: tuning.push }, contact.direction, .19);
      releaseHeldVictim(s, victimId);
    } else {
      this.context.fighter(victimId).reaction.hit(faceHit(tuning.hitstun, tuning.push), contact.direction, .19);
    }
    acceptContact(sequence, plan, 0);
    const runtime = seatRuntime(s, seatOf(victimId));
    runtime.comboQueue = []; runtime.series = []; runtime.comboActive = false; runtime.combo = 0; runtime.comboDamage = 0;
    if (plan.terminal && runtime.getup.policy !== null && victim.hp > 0) {
      runtime.getup.state = { phase: victim.y > 0 ? 'airborne' : 'down', armed: false, landing: victim.y > 0 ? null : s.time, deadline: null, progress: 0 };
    }
    emit('body', damage);
  }
  /** Removes flights and barriers that ended this step without a contact. */
  expire(): void {
    const s = this.context.state;
{ // The queue barriers (#1037): the barrier leaves after its TTL, or after its
      // resolved fade tail has run out — contact eligibility ended at the resolve,
      // so the lingering drawing is visual only (#1080).
      const queueTuning = combatData.projectile.queue;
      for (let i = s.queue.active.length - 1; i >= 0; i--) {
        const barrier = s.queue.active[i]!;
        const faded = barrier.resolvedAt !== null && barrier.age - barrier.resolvedAt >= queueTuning.fade;
        if (barrier.age >= queueTuning.ttl - EPS || faded) {
          s.queue.active.splice(i, 1);
        }
      }
    }
    const tuning = combatData.projectile.dirtFlick;
    for (let i = s.dirtFlick.active.length - 1; i >= 0; i--) {
      const clod = s.dirtFlick.active[i]!;
      const reason = clod.age >= tuning.ttl - EPS ? 'ttl'
        : clod.y <= 0 ? 'ground'
        : clod.x < combatData.arena.minX - tuning.radius || clod.x > combatData.arena.maxX + tuning.radius ? 'arena' : null;
      if (reason) {
        this.emit(clod.x, Math.max(0, clod.y), { phase: 'expire', id: clod.id, owner: clod.owner, reason });
        s.dirtFlick.active.splice(i, 1);
        this.sweeps.delete(clod.id);
      }
    }
    // The ticket expiry (#1036): the flight height is fixed, so only the
    // flight's own TTL and the arena edge end an unhit ticket.
    for (let i = s.ticket.active.length - 1; i >= 0; i--) {
      const ticket = s.ticket.active[i]!;
      const reason = ticket.age >= combatData.projectile.ticket.ttl - EPS ? 'ttl'
        : ticket.x < combatData.arena.minX - combatData.projectile.ticket.radius || ticket.x > combatData.arena.maxX + combatData.projectile.ticket.radius ? 'arena' : null;
      if (reason) {
        this.emit(ticket.x, ticket.y, { phase: 'expire', id: ticket.id, owner: ticket.owner, reason: reason as 'ttl' | 'arena' });
        s.ticket.active.splice(i, 1);
        this.sweeps.delete(ticket.id);
      }
    }
    // The kicked stool cleanup (#1142): after rising off the launch point it ends
    // cleanly on the floor (`ground`), at the arena edges (`arena`) or by its own
    // finite TTL (`ttl`), so a whiff never leaves a lingering projectile.
    const stoolTuning = combatData.projectile.stool;
    for (let i = s.stool.active.length - 1; i >= 0; i--) {
      const flight = s.stool.active[i]!;
      const reason = flight.age >= stoolTuning.ttl - EPS ? 'ttl'
        : flight.age > EPS && flight.y <= stoolTuning.launchHeight ? 'ground'
        : flight.x < combatData.arena.minX - stoolTuning.radius || flight.x > combatData.arena.maxX + stoolTuning.radius ? 'arena' : null;
      if (reason) {
        this.emit(flight.x, Math.max(0, flight.y), { phase: 'expire', id: flight.id, owner: flight.owner, reason });
        s.stool.active.splice(i, 1);
        this.sweeps.delete(flight.id);
      }
    }
    // Ground Wave cleanup (#1126): a resolved wave leaves after its visual fade tail with no
    // further contact eligibility; an unhit wave despawns on wall contact, at its declared
    // travel range, or by TTL backstop — never bouncing off a wall.
    const waveTuning = combatData.projectile.banditWave;
    for (let i = s.banditWave.active.length - 1; i >= 0; i--) {
      const wave = s.banditWave.active[i]!;
      if (wave.resolved) {
        const faded = wave.resolvedAt !== null && wave.age - wave.resolvedAt >= waveTuning.fade - EPS;
        const action = s[wave.owner].action, ownerDone = !action || action.exec !== wave.exec;
        if ((faded && ownerDone) || wave.age >= waveTuning.ttl - EPS) s.banditWave.active.splice(i, 1);
        continue;
      }
      const box = banditWaveBox(wave.x, wave.facing);
      const atWall = wave.facing === 1 ? box.right >= combatData.arena.maxX - EPS : box.left <= combatData.arena.minX + EPS;
      const spentRange = Math.abs(wave.x - wave.originX) >= waveTuning.range - EPS;
      const reason = spentRange || wave.age >= waveTuning.ttl - EPS ? 'ttl' : atWall ? 'arena' : null;
      if (reason) {
        this.emit(wave.x, 0, { phase: 'expire', id: wave.id, owner: wave.owner, reason });
        s.banditWave.active.splice(i, 1);
      }
    }
    this.expireHotSet();
  }
  /**
   * Independent Trolley Wrap route (#1138) on the unfrozen fight clock: the
   * release boundary spawns the shared cart ahead of its owner, the outbound
   * leg keeps its committed bearing to the far screen edge (contacts never cut
   * it short), a readable off-screen delay precedes the re-entry from the
   * opposite edge on the same bearing, and the return catches near the owner's
   * current position. The catch is harmless; the route then clears and releases
   * the shared trolley slot. A finite TTL cleans up an impossible straggler.
   */
  private stepTrolleyWraps(dt: number): void {
    const s = this.context.state, tuning = combatData.projectile.trolleyWrap, arena = combatData.arena;
    if (s.phase !== 'fighting') return;
    for (const owner of OWNERS) {
      const f = s[owner];
      if (f.action?.kind === 'grandmaTrolleyWrap' && !s.trolley.wraps[owner]
        && f.action.time >= tuning.release - EPS && f.hp > 0) {
        const route = {
          id: ++this.seq, owner, facing: f.facing, phase: 'outbound' as const,
          x: f.x + f.facing * tuning.launchAhead, time: 0, age: 0, contacted: false,
        };
        s.trolley.wraps[owner] = route;
        setTrolleyAvailability(s, owner === 'player' ? 'p1' : 'p2', 'busy');
        this.emit(route.x, 0, { phase: 'spawn', id: route.id, owner });
      }
    }
    for (const owner of OWNERS) {
      const route = s.trolley.wraps[owner];
      if (!route) continue;
      if (route.age >= tuning.ttl - EPS) { this.finishTrolleyWrap(route, true); continue; }
      if (dt <= 0) continue;
      route.age += dt;
      route.time += dt;
      if (route.phase === 'outbound') {
        const fromX = route.x;
        const exitX = route.facing === 1 ? arena.width + tuning.cartBehind : -tuning.cartBehind;
        let nextX = route.x + route.facing * tuning.outboundSpeed * dt;
        let exited = false;
        if (route.facing === 1 ? nextX >= exitX : nextX <= exitX) { nextX = exitX; exited = true; }
        route.x = nextX;
        this.sweeps.set(route.id, { fromX, fromY: 0, toX: nextX, toY: 0 });
        if (exited) { route.phase = 'transit'; route.time = 0; }
      } else if (route.phase === 'transit') {
        if (route.time >= tuning.transitDelay - EPS) {
          route.phase = 'return'; route.time = 0;
          route.x = route.facing === 1 ? -tuning.cartAhead : arena.width + tuning.cartAhead;
        }
      } else if (route.phase === 'return') {
        const ownerF = s[owner];
        const nextX = route.x + route.facing * tuning.returnSpeed * dt;
        const catchX = ownerF.x + ownerF.facing * tuning.parkAhead;
        if ((catchX - nextX) * route.facing <= 0) {
          route.x = catchX; route.phase = 'catch'; route.time = 0;
        } else {
          route.x = nextX;
        }
      } else if (route.phase === 'catch') {
        if (route.time >= tuning.catchPrep + tuning.catchStop - EPS) { this.finishTrolleyWrap(route, false); continue; }
      }
      if (route.age >= tuning.ttl - EPS && s.trolley.wraps[owner] === route) this.finishTrolleyWrap(route, true);
    }
  }
  /**
   * Ground Wave hazard step and emission (#1126) on the unfrozen fight clock: hitstop and pause
   * pass `dt = 0` and freeze both travel and age. Emission happens once per execution at the
   * knuckle-floor release boundary while the caster is still legally committed; an interrupted
   * windup spawns nothing. Once spawned a wave lives independently of Bandit's later hits or
   * action state.
   */
  private stepBanditWaves(dt: number): void {
    if (dt <= 0 || this.context.state.phase !== 'fighting') return;
    const s = this.context.state, tuning = combatData.projectile.banditWave, arena = combatData.arena;
    for (const wave of s.banditWave.active) {
      wave.age += dt;
      if (!wave.resolved) {
        const nextX = wave.x + wave.facing * tuning.forwardSpeed * dt;
        const endX = wave.originX + wave.facing * tuning.range;
        wave.x = wave.facing === 1 ? Math.min(endX, nextX) : Math.max(endX, nextX);
      }
    }
    for (const owner of OWNERS) {
      const f = s[owner], action = f.action;
      if (!action || action.kind !== 'banditGroundWave' || action.exec === undefined) continue;
      if (f.hp <= 0 || f.stun > 0 || f.reaction !== null || f.stop > 0 || f.y > EPS) continue;
      if (action.time < tuning.release - EPS || action.exec <= s.banditWave.lastExec[owner]) continue;
      const ownLive = s.banditWave.active.filter(wave => wave.owner === owner && !wave.resolved).length;
      if (ownLive >= tuning.maxActivePerOwner) continue;
      const originX = Math.min(arena.maxX, Math.max(arena.minX, f.x + f.facing * tuning.launchAhead));
      const wave: BanditWaveFlight = {
        id: ++s.banditWave.seq, owner, exec: action.exec, facing: f.facing,
        originX, x: originX, age: 0, resolved: false, resolvedAt: null, outcome: null,
      };
      s.banditWave.lastExec[owner] = action.exec;
      s.banditWave.active.push(wave);
      this.emit(wave.x, 0, { phase: 'spawn', id: wave.id, owner });
    }
  }
  /**
   * Independent Umbrella Boomerang route (#1141) on the unfrozen fight clock:
   * the release boundary spawns the shared closed prop at the throw pose's
   * center socket and marks the shared umbrella slot away; the shallow outbound
   * arc turns at the clamped arena reach into a visibly higher return lane, the
   * return homes to the owner's current catch socket, the catch pair holds the
   * two pinned gestures, and the route clears and returns the umbrella slot to
   * the hand. A finite TTL cleans up any straggler.
   */
  private stepUmbrellaBoomerangs(dt: number): void {
    const s = this.context.state, tuning = combatData.projectile.umbrellaBoomerang, arena = combatData.arena;
    if (s.phase !== 'fighting') return;
    for (const owner of OWNERS) {
      const f = s[owner];
      if (f.action?.kind === 'grandmaUmbrellaBoomerang' && !s.umbrellaBoomerang.routes[owner]
        && f.action.time >= tuning.release - EPS && f.hp > 0) {
        const launchX = Math.min(arena.maxX, Math.max(arena.minX, f.x + f.facing * tuning.launchAhead));
        const turnX = Math.min(arena.maxX, Math.max(arena.minX, f.x + f.facing * tuning.turnAhead));
        const route: UmbrellaBoomerangRoute = {
          id: ++this.seq, owner, facing: f.facing, phase: 'outbound',
          x: launchX, y: tuning.launchHeight, angle: tuning.launchRotation,
          time: 0, age: 0, launchX, turnX, outboundContacted: false, inboundContacted: false,
        };
        s.umbrellaBoomerang.routes[owner] = route;
        setUmbrellaAvailability(s, owner === 'player' ? 'p1' : 'p2', 'away');
        this.boomerangSweeps.set(route.id, { fromX: launchX, fromY: tuning.launchHeight, toX: launchX, toY: tuning.launchHeight, leg: 'outbound' });
        this.emit(launchX, tuning.launchHeight, { phase: 'spawn', id: route.id, owner });
      }
    }
    for (const owner of OWNERS) {
      const route = s.umbrellaBoomerang.routes[owner];
      if (!route) continue;
      if (route.age >= tuning.ttl - EPS) { this.finishUmbrellaBoomerang(route, true); continue; }
      if (dt <= 0) continue;
      route.age += dt; route.time += dt; route.angle -= tuning.spinRate * dt;
      if (route.phase === 'outbound') {
        const fromX = route.x, fromY = route.y;
        const p = Math.min(1, route.time / tuning.outboundTime);
        route.x = route.launchX + (route.turnX - route.launchX) * p;
        route.y = umbrellaBoomerangOutboundHeight(p);
        this.boomerangSweeps.set(route.id, { fromX, fromY, toX: route.x, toY: route.y, leg: 'outbound' });
        if (route.time >= tuning.outboundTime - EPS) {
          route.phase = 'inbound'; route.time = 0; route.x = route.turnX; route.y = tuning.turnHeight;
        }
      } else if (route.phase === 'inbound') {
        const fromX = route.x, fromY = route.y;
        const targetX = umbrellaBoomerangCatchX(s[owner]);
        const dx = targetX - route.x, direction = dx > 0 ? 1 : dx < 0 ? -1 : 0;
        const step = tuning.returnSpeed * dt;
        if (direction === 0 || Math.abs(dx) <= step) {
          route.x = targetX; route.y = tuning.catchHeight; route.phase = 'catch'; route.time = 0;
        } else {
          route.x += direction * step;
          const span = route.turnX - targetX;
          const spatial = Math.abs(span) > 1e-6 ? (route.turnX - route.x) / span : (route.turnX - route.x) / Math.max(EPS, tuning.turnAhead - tuning.catchAhead);
          const progress = spatial >= 0 && spatial <= 1 ? spatial : Math.min(1, route.time / tuning.inboundTime);
          route.y = umbrellaBoomerangReturnHeight(progress);
        }
        this.boomerangSweeps.set(route.id, { fromX, fromY, toX: route.x, toY: route.y, leg: 'inbound' });
      } else if (route.time >= tuning.catchPrep + tuning.catchStop - EPS) {
        this.finishUmbrellaBoomerang(route, false);
        continue;
      }
      if (route.age >= tuning.ttl - EPS && s.umbrellaBoomerang.routes[owner] === route) this.finishUmbrellaBoomerang(route, true);
    }
  }
  private finishUmbrellaBoomerang(route: UmbrellaBoomerangRoute, expired: boolean): void {
    const s = this.context.state;
    if (s.umbrellaBoomerang.routes[route.owner] !== route) return;
    s.umbrellaBoomerang.routes[route.owner] = null;
    this.boomerangSweeps.delete(route.id);
    setUmbrellaAvailability(s, route.owner === 'player' ? 'p1' : 'p2', 'held');
    if (expired) this.emit(route.x, route.y, { phase: 'expire', id: route.id, owner: route.owner, reason: 'ttl' });
  }

  /**
   * Floor slab flight, contact sweep and hand-open release (#1129) on the unfrozen fight clock:
   * hitstop and pause pass `dt = 0` and freeze flight, ages, fade and release boundary. A slab is
   * released once per execution at `release` — the visible `tile-release` open-hand frame — while
   * the caster is still legally committed; an interrupted lift or windup spawns nothing and spends
   * no reuse cooldown. Once released the slab flies one fixed-direction low ballistic arc at its
   * fixed world dimensions, never re-aims and finishes its own lifecycle even if Bandit is hit.
   * Its swept rectangular body (fixed half extents `halfWidth`/`halfHeight`) contacts a non-downed,
   * non-getting-up, non-invulnerable target at most once; floor, arena wall or TTL shatters it into
   * a short visual-only chips tail. Contacts gather into `tileContacts` before any damage applies.
   */
  private stepBanditTiles(dt: number): void {
    if (dt <= 0 || this.context.state.phase !== 'fighting') return;
    const s = this.context.state, tuning = combatData.projectile.banditTile, arena = combatData.arena;
    const keep: BanditTileFlight[] = [];
    for (const tile of s.banditTile.active) {
      tile.age += dt;
      if (tile.resolved) {
        const faded = tile.resolvedAt !== null && tile.age - tile.resolvedAt >= tuning.fade - EPS;
        if (!faded && tile.age < tuning.ttl - EPS) keep.push(tile);
      }
    }
    for (const tile of s.banditTile.active) {
      if (tile.resolved) continue;
      const victim: FighterId = tile.owner === 'player' ? 'worker' : 'player';
      const victimSeat = seatOf(victim), f = s[victim];
      const nextVy = tile.vy - tuning.gravity * dt;
      const sweep = { fromX: tile.x, fromY: tile.y, toX: tile.x + tile.vx * dt, toY: tile.y + (tile.vy + nextVy) / 2 * dt };
      let bestT: number | null = null;
      if (f.hp > 0 && f.reaction !== 'down' && f.reaction !== 'getup' && f.invulnerable <= 0 && !seatRuntime(s, victimSeat).getup.state) {
        const character = s.match[victimSeat], worker = character === 'worker';
        const bodyJab = boxerBodyJabForSlot(s, victim, this.context.moves, this.context.fighters);
        const hurt = fighterGeometry(f, worker, this.context.moves, character, this.context.fighters, bodyJab).hurt;
        for (const box of hurt) {
          const expanded: Box = {
            left: box.left - tuning.halfWidth, right: box.right + tuning.halfWidth,
            bottom: box.bottom - tuning.halfHeight, top: box.top + tuning.halfHeight,
          };
          const t = entryT(sweep, expanded, 0);
          if (t !== null && (bestT === null || t < bestT - EPS)) bestT = t;
        }
      }
      if (bestT !== null) {
        const point = at(sweep, bestT);
        tile.x = point.x; tile.y = Math.max(tuning.halfHeight, point.y); tile.vy = tile.vy - tuning.gravity * dt * bestT;
        const guarded = f.blocking && (point.x - f.x) * f.facing > 0 &&
          (tuning.level === 'low' ? f.crouch : tuning.level === 'overhead' ? !f.crouch : true);
        this.tileContacts.push({
          kind: 'banditTile',
          projectile: { id: tile.id, owner: tile.owner, facing: tile.facing, x: point.x, y: tile.y, vx: tile.vx, vy: tile.vy, age: tile.age },
          victim, outcome: guarded ? 'blocked' : 'body', x: point.x, y: tile.y, direction: tile.facing,
        });
        keep.push(tile);
        continue;
      }
      const nextX = sweep.toX, nextY = sweep.toY;
      const hitGround = nextY - tuning.halfHeight <= 0;
      const atWall = tile.facing === 1 ? nextX + tuning.halfWidth >= arena.maxX - EPS : nextX - tuning.halfWidth <= arena.minX + EPS;
      const reason = tile.age >= tuning.ttl - EPS ? 'ttl' : hitGround ? 'ground' : atWall ? 'arena' : null;
      if (reason) {
        this.emit(tile.x, Math.max(0, tile.y), { phase: 'expire', id: tile.id, owner: tile.owner, reason });
        tile.resolved = true; tile.resolvedAt = tile.age; tile.outcome = null;
        tile.x = atWall ? (tile.facing === 1 ? arena.maxX - tuning.halfWidth : arena.minX + tuning.halfWidth) : nextX;
        tile.y = hitGround ? tuning.halfHeight : Math.max(tuning.halfHeight, nextY);
        keep.push(tile);
        continue;
      }
      tile.x = nextX; tile.y = nextY; tile.vy = nextVy;
      keep.push(tile);
    }
    for (const owner of OWNERS) {
      const f = s[owner], action = f.action;
      if (!action || action.kind !== 'banditFloorTile' || action.exec === undefined) continue;
      if (f.hp <= 0 || f.stun > 0 || f.reaction !== null || f.stop > 0 || f.y > EPS) continue;
      if (action.time < tuning.release - EPS || action.exec <= s.banditTile.lastExec[owner]) continue;
      s.banditTile.lastExec[owner] = action.exec;
      const ownLive = keep.filter(tile => tile.owner === owner && !tile.resolved).length;
      if (ownLive >= tuning.maxActivePerOwner) continue;
      const originX = Math.min(arena.maxX - tuning.halfWidth, Math.max(arena.minX + tuning.halfWidth, f.x + f.facing * tuning.launchAhead));
      const tile: BanditTileFlight = {
        id: ++s.banditTile.seq, owner, exec: action.exec, facing: f.facing,
        originX, x: originX, y: tuning.launchHeight,
        vx: f.facing * tuning.forwardSpeed, vy: tuning.upSpeed, age: 0,
        resolved: false, resolvedAt: null, outcome: null,
      };
      keep.push(tile);
      s.banditTile.cooldownUntil[owner] = s.time + tuning.reuseCooldown;
      this.emit(originX, tuning.launchHeight, { phase: 'spawn', id: tile.id, owner });
    }
    s.banditTile.active = keep;
  }
  /**
   * Applies one gathered Floor slab contact (#1129): consumes and shatters the slab once,
   * deals clean mid catalog damage and push through the shared sequence on an unguarded
   * target, or the shared guard path (0 HP damage, smaller guard push, meter cost) on a
   * reached facing guard (mid level: standing or crouching guard). Protection hand-back
   * suppresses damage and feedback without a hit. Never loops the slab into a combo.
   */
  private applyBanditTile(contact: DirtFlickContact): void {
    const s = this.context.state, tuning = combatData.projectile.banditTile;
    const tile = s.banditTile.active.find(item => item.id === contact.projectile.id && !item.resolved);
    if (!tile) return;
    tile.resolved = true; tile.resolvedAt = tile.age;
    tile.x = contact.x; tile.y = Math.max(tuning.halfHeight, contact.y);
    const victimId = contact.victim, victim = s[victimId];
    const emit = (outcome: DirtFlickOutcome, power: number) => s.events.push({
      type: 'projectile', target: victimId, x: contact.x, y: contact.y, power, direction: contact.direction,
      projectile: { phase: 'contact', id: tile.id, owner: tile.owner, outcome },
    });
    const sequence = seatRuntime(s, seatOf(victimId)).sequence;
    if (handback(sequence)) {
      tile.outcome = null;
      emit('suppressed', 0);
      return;
    }
    const ownerFighter = s[tile.owner];
    if (contact.outcome === 'blocked') {
      tile.outcome = 'block';
      if (victimId === 'worker' && aiWorkerControlled(s)) clearPreparedDefense(s);
      seatRuntime(s, seatOf(victimId)).blocked++;
      const held = this.context.fighter(victimId).defense.block(tuning.damage);
      victim.stop = Math.max(victim.stop, tuning.stop[1]);
      victim.knockback = contact.direction * tuning.guardPush * 12;
      if (held) ownerFighter.stop = Math.max(ownerFighter.stop, tuning.stop[0]);
      emit('blocked', tuning.damage);
      acceptGuardRefresh(sequence);
      return;
    }
    tile.outcome = 'hit';
    const scale = s.match.controllers[seatOf(tile.owner)] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
    const damage = Math.ceil(tuning.damage * scale);
    this.context.fighter(victimId).vitality.damage(damage, s.training.enabled);
    victim.stop = Math.max(victim.stop, tuning.stop[1]);
    ownerFighter.stop = Math.max(ownerFighter.stop, tuning.stop[0]);
    if (victimId === 'worker' && aiWorkerControlled(s)) recordOpponentHit(s, 'banditFloorTile', tuning.level, 0, tile.exec);
    const hitMove: MoveDefinition = {
      cels: [], windup: 0, active: 0, recovery: 0, range: 0,
      damage: tuning.damage, level: tuning.level, push: tuning.push, hitstun: tuning.hitstun,
      stop: tuning.stop, reaction: 'light', lift: 0,
    };
    const plan = planContact(sequence, 0);
    if (plan.terminal) {
      this.context.fighter(victimId).reaction.terminal({ stun: tuning.hitstun, push: tuning.push }, contact.direction, .19);
      releaseHeldVictim(s, victimId);
    } else {
      this.context.fighter(victimId).reaction.hit(hitMove, contact.direction, .19);
    }
    acceptContact(sequence, plan, 0);
    const runtime = seatRuntime(s, seatOf(victimId));
    runtime.comboQueue = []; runtime.series = []; runtime.comboActive = false; runtime.combo = 0; runtime.comboDamage = 0;
    if (plan.terminal && runtime.getup.policy !== null && victim.hp > 0) {
      runtime.getup.state = { phase: victim.y > 0 ? 'airborne' : 'down', armed: false, landing: victim.y > 0 ? null : s.time, deadline: null, progress: 0 };
    }
    emit('body', damage);
  }


  /**
   * Angelika's Hot Set fan release and flight (#1180) on the unfrozen fight clock:
   * hitstop passes `dt = 0` and freezes the release key, flight, ages and lifetimes.
   * Once at `release`, the live action of a standing grounded owner fires one volley
   * of twelve independent registered spikes from its calibrated release sockets with
   * fixed headings and sizes; an interrupted startup fires nothing, and one owner
   * never has a second live volley.
   */
  private stepHotSet(dt: number): void {
    const s = this.context.state, tuning = combatData.projectile.hotSet;
    if (dt <= 0 || s.phase !== 'fighting') return;
    for (const owner of OWNERS) {
      const group = s.hotSet.groups[owner];
      if (!group) continue;
      group.age += dt;
      for (const spike of group.spikes) {
        const fromX = spike.x, fromY = spike.y;
        spike.age += dt;
        spike.x += spike.vx * dt;
        spike.y += spike.vy * dt;
        this.hotSetSweeps.set(spike.id, { fromX, fromY, toX: spike.x, toY: spike.y });
      }
    }
    for (const owner of OWNERS) {
      const f = s[owner], action = f.action;
      if (!action || action.kind !== 'angelikaHotSet' || action.exec === undefined) continue;
      if (f.hp <= 0 || f.stun > 0 || f.reaction !== null || f.stop > 0 || f.y > EPS) continue;
      if (action.time < tuning.release - EPS || action.exec <= s.hotSet.lastExec[owner]) continue;
      if (s.hotSet.groups[owner]) continue;
      s.hotSet.lastExec[owner] = action.exec;
      const groupId = ++s.hotSet.seq;
      const spikes = HOT_SET_TRACKS.map(track => hotSetReleaseSpike(track, ++s.hotSet.seq, f.x, f.y, f.facing));
      const group: HotSetGroup = {
        id: groupId, owner, exec: action.exec, facing: f.facing,
        age: 0, hits: 0, blocks: 0, suppressed: 0, spikes,
      };
      s.hotSet.groups[owner] = group;
      for (const spike of spikes) {
        this.emit(spike.x, spike.y, { phase: 'spawn', id: spike.id, owner, trackId: spike.trackId });
      }
    }
  }
  /**
   * Applies one gathered Hot Set spike contact (#1180): the spike is consumed on
   * collision and resolves at most one clean hit or block response; other spikes
   * keep flying with active collision. Damage and stun go through the shared
   * sequence and finite-combo hand-back; protection hand-back suppresses the spike.
   */
  private applyHotSet(contact: DirtFlickContact): void {
    const s = this.context.state, tuning = combatData.projectile.hotSet;
    const owner = contact.projectile.owner, group = s.hotSet.groups[owner];
    if (!group) return;
    const index = group.spikes.findIndex(spike => spike.id === contact.projectile.id);
    if (index < 0) return;
    const spike = group.spikes[index]!;
    group.spikes.splice(index, 1);
    const victimId = contact.victim, victim = s[victimId];
    const emit = (outcome: DirtFlickOutcome, power: number): void => {
      s.events.push({
        type: 'projectile', target: victimId, x: contact.x, y: contact.y, power, direction: contact.direction,
        projectile: { phase: 'contact', id: spike.id, owner: group.owner, outcome, trackId: spike.trackId },
      });
    };
    const sequence = seatRuntime(s, seatOf(victimId)).sequence;
    if (handback(sequence)) {
      group.suppressed += 1;
      emit('suppressed', 0);
      return;
    }
    const ownerFighter = s[group.owner];
    if (contact.outcome === 'blocked') {
      group.blocks += 1;
      if (victimId === 'worker' && aiWorkerControlled(s)) clearPreparedDefense(s);
      seatRuntime(s, seatOf(victimId)).blocked++;
      const held = this.context.fighter(victimId).defense.blockWithCost(tuning.guardCost);
      victim.stop = Math.max(victim.stop, tuning.stop[1]);
      victim.knockback = contact.direction * tuning.guardPush * 12;
      if (held) ownerFighter.stop = Math.max(ownerFighter.stop, tuning.stop[0]);
      emit('blocked', tuning.damage);
      acceptGuardRefresh(sequence);
      return;
    }
    group.hits += 1;
    const scale = s.match.controllers[seatOf(group.owner)] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
    const damage = Math.ceil(tuning.damage * scale);
    this.context.fighter(victimId).vitality.damage(damage, s.training.enabled);
    victim.stop = Math.max(victim.stop, tuning.stop[1]);
    ownerFighter.stop = Math.max(ownerFighter.stop, tuning.stop[0]);
    if (victimId === 'worker' && aiWorkerControlled(s)) recordOpponentHit(s, 'angelikaHotSet', tuning.level, 0, group.exec);
    const hitMove: MoveDefinition = {
      cels: [], windup: 0, active: 0, recovery: 0, range: 0,
      damage: tuning.damage, level: tuning.level, push: tuning.push, hitstun: tuning.hitstun,
      stop: tuning.stop, reaction: 'light', lift: 0,
    };
    const plan = planContact(sequence, 0);
    if (plan.terminal) {
      this.context.fighter(victimId).reaction.terminal({ stun: tuning.hitstun, push: tuning.push }, contact.direction, .19);
      releaseHeldVictim(s, victimId);
    } else {
      this.context.fighter(victimId).reaction.hit(hitMove, contact.direction, .19);
    }
    acceptContact(sequence, plan, 0);
    const runtime = seatRuntime(s, seatOf(victimId));
    runtime.comboQueue = []; runtime.series = []; runtime.comboActive = false; runtime.combo = 0; runtime.comboDamage = 0;
    if (plan.terminal && runtime.getup.policy !== null && victim.hp > 0) {
      runtime.getup.state = { phase: victim.y > 0 ? 'airborne' : 'down', armed: false, landing: victim.y > 0 ? null : s.time, deadline: null, progress: 0 };
    }
    emit('body', damage);
  }
  /** Removes each Hot Set spike independently at the arena wall or its own TTL and records the completed volley result. */
  private expireHotSet(): void {
    const s = this.context.state, tuning = combatData.projectile.hotSet, arena = combatData.arena;
    for (const owner of OWNERS) {
      const group = s.hotSet.groups[owner];
      if (!group) continue;
      for (let i = group.spikes.length - 1; i >= 0; i--) {
        const spike = group.spikes[i]!;
        const segment = hotSetSpikeSegment(spike, group.facing);
        const tipX = group.facing === 1 ? segment.bx : segment.ax;
        const atWall = group.facing === 1 ? tipX >= arena.maxX - EPS : tipX <= arena.minX + EPS;
        const expired = spike.age >= tuning.ttl - EPS;
        if (!atWall && !expired) continue;
        group.spikes.splice(i, 1);
        this.emit(spike.x, spike.y, { phase: 'expire', id: spike.id, owner, reason: atWall ? 'arena' : 'ttl', trackId: spike.trackId });
      }
      if (group.spikes.length > 0) continue;
      const result = group.hits > 0 ? 'hit' : group.blocks > 0 ? 'block' : 'whiff';
      s.hotSet.lastResult[owner] = { exec: group.exec, result, hits: group.hits, blocks: group.blocks, suppressed: group.suppressed };
      s.hotSet.groups[owner] = null;
    }
  }
  private finishTrolleyWrap(route: TrolleyWrapRoute, expired: boolean): void {
    const s = this.context.state;
    if (s.trolley.wraps[route.owner] !== route) return;
    s.trolley.wraps[route.owner] = null;
    this.sweeps.delete(route.id);
    const active = s[route.owner].action;
    if (!active || !isTrolleyAction(active.kind)) setTrolleyAvailability(s, route.owner === 'player' ? 'p1' : 'p2', 'ready');
    if (expired) this.emit(route.x, 0, { phase: 'expire', id: route.id, owner: route.owner, reason: 'ttl' });
  }
  /** Round end wipes every release window, every flight and both stun confirmations; the winner stays as resolved. */
  clearForRound(): void {
    const d = this.context.state.dirtFlick;
    d.pending.player = null; d.pending.worker = null;
    d.active.length = 0; d.faceStun.player = null; d.faceStun.worker = null;
    const t = this.context.state.ticket;
    t.pending.player = null; t.pending.worker = null;
    t.active.length = 0;
    const q = this.context.state.queue;
    q.pending.player = null; q.pending.worker = null;
    q.active.length = 0;
    const st = this.context.state.stool;
    st.ground.player = null; st.ground.worker = null;
    st.active.length = 0;
    this.context.state.trolley.wraps.player = null;
    this.context.state.trolley.wraps.worker = null;
    this.context.state.banditWave.active.length = 0;
    resetBanditTileState(this.context.state);
    resetHotSetState(this.context.state);
    this.hotSetSweeps.clear();
    this.tileContacts.length = 0;
    this.context.state.umbrellaBoomerang.routes.player = null;
    this.context.state.umbrellaBoomerang.routes.worker = null;
    this.sweeps.clear();
    this.boomerangSweeps.clear();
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
    this.emit(clod.x, clod.y, { phase: 'spawn', id: clod.id, owner: clod.owner });
  }
  /**
   * Applies one queue barrier repulsion (#1037): the ordinary hit response —
   * damage once per barrier, the hitstop and the push of the barrier's tuning,
   * and the clean hit's hurt reaction through the shared sequence; a held guard
   * consumes the barrier as a block with no damage.
   */
  private applyQueue(contact: DirtFlickContact): void {
    const s = this.context.state, queueTuning = combatData.projectile.queue;
    const victimId = contact.victim, victim = s[victimId];
    const emit = (outcome: string, power: number) => s.events.push({
      type: 'projectile', target: victimId, x: contact.x, y: contact.y, power, direction: contact.direction,
      projectile: { phase: 'contact' as const, id: contact.projectile.id, owner: contact.projectile.owner, outcome: outcome as DirtFlickOutcome },
    });
    const sequence = seatRuntime(s, seatOf(victimId)).sequence;
    if (handback(sequence)) {
      emit('suppressed', 0);
      return;
    }
    if (contact.outcome === 'blocked') {
      seatRuntime(s, seatOf(victimId)).blocked++;
      this.context.fighter(victimId).defense.block(queueTuning.damage);
      victim.stop = Math.max(victim.stop, queueTuning.stop[0]);
      emit('blocked', queueTuning.damage);
      acceptGuardRefresh(sequence);
      return;
    }
    const scale = s.match.controllers[seatOf(contact.projectile.owner)] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
    const damage = Math.ceil(queueTuning.damage * scale);
    this.context.fighter(victimId).vitality.damage(damage, s.training.enabled);
    victim.stop = Math.max(victim.stop, queueTuning.stop[0]);
    this.context.fighter(victimId).reaction.hit(faceHit(queueTuning.hitstun, queueTuning.push), contact.direction, .19);
    acceptContact(sequence, planContact(sequence, queueTuning.damage), queueTuning.damage);
    emit('body', damage);
  }
  /** Releases one queue barrier (#1037): a stationary zone at the pointing position. */
  private releaseQueue(owner: FighterId): void {
    const s = this.context.state, f = s[owner], tuning = combatData.projectile.queue;
    const facing = f.facing;
    const barrier: QueueBarrier = {
      id: ++this.seq, owner, facing,
      x: f.x + facing * tuning.launchAhead, age: 0, resolved: false, resolvedAt: null,
    };
    s.queue.active.push(barrier);
    this.emit(barrier.x, 0, { phase: 'spawn' as const, id: barrier.id, owner: barrier.owner });
  }
  /** Releases one ticket (#1036): straight, gravity-free flight from the pointing gesture. */
  private releaseTicket(owner: FighterId): void {
    const s = this.context.state, f = s[owner], tuning = combatData.projectile.ticket;
    const facing = f.facing;
    const ticket: TicketFlight = {
      id: ++this.seq, owner, facing,
      x: f.x + facing * tuning.launchAhead, y: tuning.launchHeight,
      vx: facing * tuning.forwardSpeed, age: 0,
    };
    s.ticket.active.push(ticket);
    this.emit(ticket.x, ticket.y, { phase: 'spawn', id: ticket.id, owner: ticket.owner });
  }
  private emit(x: number, y: number, projectile: ProjectileEvent): void {
    this.context.state.events.push({ type: 'projectile', target: projectile.owner, x, y, power: 0, projectile });
  }
}
