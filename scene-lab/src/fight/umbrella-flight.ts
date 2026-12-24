import { combatData } from './combat-data.ts';
import type { CombatContext, FighterId } from './context.ts';
import { clamp } from './math.ts';
import { moves as baselineMoves, type MoveCatalog } from './moves.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { Fight, Seat, UmbrellaFlightLive, UmbrellaFlightState } from './types.ts';

/**
 * Grandma's Umbrella Flight («Перелёт на зонте», #1143): the shared owned
 * umbrella opens above her head, the bounded steering window carries her to a
 * legal arena position (including past the rival), and release or the airtime
 * cap lowers her at the current horizontal destination. The clip's phases are
 * authored in the combat catalog: startup climb (open + lift-off), one bounded
 * steering active cel, one bounded descent active cel, the grounded landing
 * pose and the fold-away/stance return. Flight carries no strike zone and deals
 * no contact damage; startup and landing use the ordinary vulnerable envelopes.
 */
export interface UmbrellaFlightBoundaries {
  /** End of the grounded open cel where lift-off begins. */
  readonly openEnd: number;
  /** End of startup (open + climb): the steering window opens vulnerable-free. */
  readonly startup: number;
  /** End of the bounded steering window; the descent starts here on release or cap. */
  readonly steerEnd: number;
  /** End of the descent active window: ground contact and the landing pose. */
  readonly descentEnd: number;
  /** End of the landing pose, start of the fold-away recoveries. */
  readonly landingEnd: number;
  /** Total live action time (landing, fold and stance return). */
  readonly total: number;
}

export function umbrellaFlightBoundaries(catalog: MoveCatalog = baselineMoves): UmbrellaFlightBoundaries {
  const move = catalog.grandmaUmbrellaFlight;
  const cels = move.cels;
  const windupCount = cels.findIndex(cel => cel.phase === 'active');
  const firstActive = windupCount;
  const secondActive = cels.findIndex((cel, index) => index > firstActive && cel.phase === 'active');
  if (!(windupCount > 0) || secondActive < 0) throw new RangeError('Umbrella Flight requires two active cels');
  const sum = (from: number, to: number): number => cels.slice(from, to).reduce((total, cel) => total + cel.duration, 0);
  const startup = sum(0, windupCount);
  const steerEnd = startup + cels[firstActive]!.duration;
  const descentEnd = steerEnd + cels[secondActive]!.duration;
  const landingEnd = descentEnd + (cels.find((cel, index) => index > secondActive)?.duration ?? 0);
  return { openEnd: cels[0]!.duration, startup, steerEnd, descentEnd, landingEnd, total: sum(0, cels.length) };
}

export function initialUmbrellaFlightState(): UmbrellaFlightState {
  return { slots: { player: null, worker: null } };
}

export function resetUmbrellaFlightState(s: Fight): void {
  s.umbrellaFlight.slots.player = null;
  s.umbrellaFlight.slots.worker = null;
}

function freshLive(owner: 'player' | 'worker'): UmbrellaFlightLive {
  return { owner, holdArmed: false, latched: false, descending: false, descendFrom: 0, targetX: null };
}

/** Arms the live control record when one flight execution starts. */
export function armUmbrellaFlight(s: Fight, owner: FighterId): void {
  s.umbrellaFlight.slots[owner] = freshLive(owner);
}

/** Drops stale flight records once the action ends or is interrupted. */
export function syncUmbrellaFlightState(s: Fight): void {
  for (const owner of ['player', 'worker'] as const) {
    const live = s.umbrellaFlight.slots[owner];
    if (live && s[owner].action?.kind !== 'grandmaUmbrellaFlight') s.umbrellaFlight.slots[owner] = null;
  }
}

/**
 * One fixed-step flight update inside the fighter's own step: startup lift-off,
 * bounded steering (horizontal and vertical directions clamped to the legal
 * arena and the altitude band), release/cap descent at the current horizontal
 * destination, and the facing update toward the rival as she crosses over.
 * `seatRuntime(state, seat).held` carries the steering directions and the
 * `rearKick` hold for both the human command path and the named CPU policy.
 */
export function advanceUmbrellaFlight(context: CombatContext, id: FighterId, dt: number): void {
  const s = context.state, f = s[id], action = f.action;
  const owner: 'player' | 'worker' = id === 'player' ? 'player' : 'worker';
  if (!action || action.kind !== 'grandmaUmbrellaFlight') {
    if (s.umbrellaFlight.slots[owner]) s.umbrellaFlight.slots[owner] = null;
    return;
  }
  let live = s.umbrellaFlight.slots[owner];
  if (!live) { live = freshLive(owner); s.umbrellaFlight.slots[owner] = live; }
  if (!(dt > 0)) return;
  const bounds = umbrellaFlightBoundaries(context.moves);
  const tuning = combatData.umbrellaFlight;
  const seat: Seat = id === 'player' ? 'p1' : 'p2';
  const held = seatRuntime(s, seat).held;
  const other = s[id === 'player' ? 'worker' : 'player'];
  const beforeY = f.y;
  const setGrounded = (): void => { f.y = 0; f.vy = 0; f.velocity = 0; };
  if (action.time < bounds.startup) {
    f.vy = 0; f.velocity = 0;
    if (action.time <= bounds.openEnd) f.y = 0;
    else {
      const u = clamp((action.time - bounds.openEnd) / (bounds.startup - bounds.openEnd), 0, 1);
      f.y = tuning.liftoffAltitude * u;
    }
  } else if (action.time < bounds.steerEnd) {
    if (!live.latched) {
      live.latched = true;
      live.holdArmed = !!held.rearKick;
      f.y = Math.max(f.y, tuning.liftoffAltitude);
    }
    if (live.holdArmed && !held.rearKick) {
      live.descending = true;
      live.descendFrom = f.y;
      action.time = Math.max(action.time, bounds.steerEnd);
      f.vy = 0; f.velocity = 0;
    } else {
      const horizontal = (held.right ? 1 : 0) - (held.left ? 1 : 0);
      const vertical = (held.up ? 1 : 0) - (held.down ? 1 : 0);
      if (horizontal !== 0) context.fighter(id).motion.move(horizontal * tuning.steerSpeed, dt);
      else f.velocity = 0;
      if (vertical !== 0) f.y = clamp(f.y + vertical * tuning.climbSpeed * dt, tuning.floorAltitude, tuning.ceiling);
      f.vy = 0;
    }
  }
  if (action.time >= bounds.steerEnd && action.time < bounds.descentEnd) {
    if (!live.descending) { live.latched = true; live.descending = true; live.descendFrom = f.y; }
    const u = clamp((action.time - bounds.steerEnd) / (bounds.descentEnd - bounds.steerEnd), 0, 1);
    f.y = Math.max(0, live.descendFrom * (1 - u));
    f.vy = 0; f.velocity = 0;
  } else if (action.time >= bounds.descentEnd) {
    if (!live.descending) { live.latched = true; live.descending = true; live.descendFrom = f.y; }
    setGrounded();
  }
  // The airborne and landing drawings face the rival across the crossover; the
  // next ordinary facing update continues from the same side once control returns.
  if (f.y > 0 || action.time >= bounds.openEnd) f.facing = other.x >= f.x ? 1 : -1;
  if (beforeY === 0 && f.y > 0) context.emit('jump', id);
  if (beforeY > 0 && f.y === 0 && action.time >= bounds.steerEnd - 1e-9) context.emit('land', id);
}

/**
 * Staging helper of the training preview: arms the live record at a chosen cel
 * time and puts the root at the matching altitude without moving it.
 */
export function previewUmbrellaFlight(s: Fight, owner: FighterId, time: number, catalog: MoveCatalog): void {
  armUmbrellaFlight(s, owner);
  const live = s.umbrellaFlight.slots[owner]!;
  const bounds = umbrellaFlightBoundaries(catalog);
  const tuning = combatData.umbrellaFlight;
  const f = s[owner];
  live.latched = true;
  if (time <= bounds.openEnd) { f.y = 0; return; }
  if (time < bounds.startup) {
    const u = clamp((time - bounds.openEnd) / (bounds.startup - bounds.openEnd), 0, 1);
    f.y = tuning.liftoffAltitude * u;
    return;
  }
  if (time < bounds.steerEnd) { f.y = tuning.liftoffAltitude; return; }
  const u = clamp((time - bounds.steerEnd) / (bounds.descentEnd - bounds.steerEnd), 0, 1);
  live.descending = true;
  live.descendFrom = tuning.liftoffAltitude;
  f.y = Math.max(0, live.descendFrom * (1 - u));
}

/**
 * One legal, useful CPU relocation point under pressure: the far side of the
 * rival when that landing keeps the shared body gap inside the arena walls,
 * otherwise the open side of the arena.
 */
export function grandmaFlightDestinationX(s: Fight, seat: Seat): number {
  const arena = combatData.arena;
  const me = s[seatSlot[seat]], other = s[seatSlot[opponentSeat(seat)]];
  const side: 1 | -1 = other.x >= me.x ? 1 : -1;
  const clearance = 180;
  const minGap = 165;
  const behind = clamp(other.x + side * clearance, arena.minX, arena.maxX);
  if (Math.abs(behind - other.x) >= minGap) return behind;
  const front = clamp(other.x - side * clearance, arena.minX, arena.maxX);
  if (Math.abs(front - other.x) >= minGap) return front;
  return other.x > (arena.minX + arena.maxX) / 2 ? arena.minX : arena.maxX;
}
