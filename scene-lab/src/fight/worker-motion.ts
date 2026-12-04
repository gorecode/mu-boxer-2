import type { CombatContext, FighterId } from './context.ts';
import type { Fight } from './types.ts';

/**
 * Physical approach of the Worker's thrust and spin, shared by every controller of a
 * worker seat. It moves the attacker during the travel window of the running action;
 * without it a human Worker could never close the distance. The velocities and windows
 * are the brain's approved numbers, not new ones.
 */
export function advanceWorkerTravel(context: CombatContext, id: FighterId, dt: number): void {
  const s: Fight = context.state, moves = context.moves;
  const w = s[id];
  if (w.action?.kind === 'thrust') {
    const t = w.action.time, end = moves.thrust.windup;
    const travelTime = Math.max(0, Math.min(t, end) - Math.max(t - dt, end - .22));
    if (travelTime > 0) context.fighter(id).motion.move(w.facing * 500, travelTime);
  }
  if (w.action?.kind === 'spin') {
    const t = w.action.time, m = moves.spin;
    const travelTime = Math.max(0, Math.min(t, m.windup + m.active) - Math.max(t - dt, m.windup));
    if (travelTime > 0) context.fighter(id).motion.move(w.facing * 720, travelTime);
  }
}
