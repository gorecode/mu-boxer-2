import { combatData } from './combat-data.ts';
import type { DeepReadonly, Fight } from './types.ts';

/**
 * Pure readiness, reset and cosmetic-dressing helpers of Bandit's Floor slab
 * («Кусок пола», #1129). Presentation and UI read readonly state through these
 * helpers without importing the internal simulation stepper in `projectiles.ts`.
 */

const EPS = 1e-9;

/** Whether an owner (`player`/`worker` slot) may legally start Floor slab beyond grants: reuse timer and one live slab per owner. */
export function banditTileReady(s: Fight, owner: 'player' | 'worker'): boolean {
  const bt = s.banditTile, tuning = combatData.projectile.banditTile;
  if (s[owner].hp <= 0) return false;
  if (s.time < bt.cooldownUntil[owner] - EPS) return false;
  return bt.active.filter(tile => tile.owner === owner && !tile.resolved).length < tuning.maxActivePerOwner;
}

/** Clears live Floor slabs and transient chips fade; also used by training reset and round cleanup. */
export function resetBanditTileState(s: Fight): void {
  s.banditTile.active.length = 0;
  s.banditTile.cooldownUntil.player = 0; s.banditTile.cooldownUntil.worker = 0;
}

/**
 * Pure readonly Floor crack decals of live casts (#1129): drawn on the floor plane
 * only while the cast action is in its lift-through-flight window, so pause,
 * hitstop, moment restore and replay draw the identical mark and an interrupted
 * windup removes the cosmetic dressing with the action. Arena collision never
 * changes; the floor stays flat.
 */
export function banditTileCracks(s: Pick<DeepReadonly<Fight>, 'player' | 'worker'>): { x: number; alpha: number }[] {
  const tuning = combatData.projectile.banditTile, out: { x: number; alpha: number }[] = [];
  for (const f of [s.player, s.worker]) {
    const action = f.action;
    if (!action || action.kind !== 'banditFloorTile' || f.hp <= 0 || f.stun > 0 || f.reaction) continue;
    if (action.time < tuning.crackStart - EPS || action.time >= tuning.crackEnd - EPS) continue;
    const fadeOut = Math.max(0, Math.min(1, (tuning.crackEnd - action.time) / 0.1));
    out.push({ x: f.x + f.facing * tuning.crackAhead, alpha: fadeOut });
  }
  return out;
}

/** Pure readonly floor chips kicked out at the pry/grab beat of a live Floor slab cast (#1129). */
export function banditTileGrabChips(s: Pick<DeepReadonly<Fight>, 'player' | 'worker'>): { x: number; alpha: number }[] {
  const tuning = combatData.projectile.banditTile, out: { x: number; alpha: number }[] = [];
  for (const f of [s.player, s.worker]) {
    const action = f.action;
    if (!action || action.kind !== 'banditFloorTile' || f.hp <= 0 || f.stun > 0 || f.reaction) continue;
    if (action.time >= tuning.crackStart - EPS) continue;
    out.push({ x: f.x + f.facing * tuning.crackAhead, alpha: Math.max(0, Math.min(1, 1 - action.time / Math.max(tuning.crackStart, EPS))) });
  }
  return out;
}
