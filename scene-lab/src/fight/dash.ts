import { combatData } from './combat-data.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { Fight, Fighter, FightView, Seat } from './types.ts';

/**
 * The side-change dash (#441): one shared rule every playable character and both seats run.
 *
 * The request is a fresh press of «dodge» while the direction toward the opponent is held.
 * It is never buffered: an unavailable attempt is dropped in the step it arrived, so it can
 * never start later in an unexpected state. The dash itself has three readable phases —
 * a short vulnerable startup, a committed travel past the opponent's body and a vulnerable
 * recovery in which the fighter has already turned to the new side. It deals no damage and
 * grants no invulnerability: an ordinary strike still catches a wrong moment at the start,
 * during the crossing and on the exit.
 */

/** Phase of a dash in flight; `null` while the fighter is not dashing. */
export type DashPhase = 'startup' | 'travel' | 'recovery';

/** The phase of a dash in flight from its elapsed time and committed travel window. */
export function dashPhase(dash: Fighter['dash']): DashPhase | null {
  if (!dash) return null;
  const tuning = combatData.dash;
  if (dash.time < tuning.startup - 1e-9) return 'startup';
  return dash.time < tuning.startup + dash.travel - 1e-9 ? 'travel' : 'recovery';
}

/** Seconds of travel a start at this distance commits to: the body must land `clearance` behind the opponent. */
export function dashTravelSeconds(distance: number): number {
  const tuning = combatData.dash;
  return (Math.max(0, distance) + tuning.clearance) / tuning.speed;
}

/** Progress 0 → 1 inside one phase; used by the drawings and by nothing in the rules. */
export function dashProgress(dash: NonNullable<Fighter['dash']>): number {
  const tuning = combatData.dash, phase = dashPhase(dash);
  if (phase === 'startup') return Math.min(1, dash.time / tuning.startup);
  if (phase === 'travel') return Math.min(1, Math.max(0, (dash.time - tuning.startup) / Math.max(1e-9, dash.travel)));
  return Math.min(1, Math.max(0, (dash.time - tuning.startup - dash.travel) / tuning.recovery));
}

/**
 * Whether this seat may start a dash right now: a free ground state, a close opponent
 * ahead, room to land behind it and no dash or back-dodge in flight. A taken hit, a
 * knockdown, the rise, a stun, an own move and a running series all keep it unavailable.
 */
export function dashAvailable(s: FightView, seat: Seat): boolean {
  const p = s[seatSlot[seat]], o = s[seatSlot[opponentSeat(seat)]], tuning = combatData.dash;
  if (s.phase !== 'fighting' || s.transfer || s.ending) return false;
  if (p.hp <= 0 || p.dash || p.dashCooldown > 0 || p.y !== 0 || p.action || p.reaction || p.stun > 0 || p.dodge > 0) return false;
  if (o.hp <= 0 || o.reaction === 'down' || o.reaction === 'getup') return false;
  const ahead = (o.x - p.x) * p.facing;
  if (!(ahead > 0) || ahead > tuning.maxGap) return false;
  const landing = o.x + p.facing * tuning.clearance;
  return landing >= combatData.arena.minX && landing <= combatData.arena.maxX;
}

/**
 * Starts the dash of one seat when it is available right now; false leaves the world untouched.
 * The seat's planned links and buffered request die with the start: a dash continues nothing.
 */
export function startDash(s: Fight, seat: Seat): boolean {
  if (!dashAvailable(s, seat)) return false;
  const p = s[seatSlot[seat]], o = s[seatSlot[opponentSeat(seat)]], tuning = combatData.dash;
  p.dash = { time: 0, travel: dashTravelSeconds(Math.abs(o.x - p.x)), direction: p.facing };
  p.dashCooldown = tuning.cooldown;
  p.blocking = false; p.crouch = false; p.velocity = 0;
  const rt = seatRuntime(s, seat);
  rt.comboQueue = []; rt.buffered = null; rt.series = []; rt.linkDelay = 0;
  return true;
}
