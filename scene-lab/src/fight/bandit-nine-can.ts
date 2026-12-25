import { combatData } from './combat-data.ts';
import type { CombatContext } from './context.ts';
import type { DeepReadonly, Fight } from './types.ts';

/**
 * Bandit's Red '9' can and small recovery («Красная девятка», #1130): pure readiness,
 * charge/pending-heal state helpers and left-facing prop drawing mapping.
 *
 * One can charge per round is spent when the can is revealed (the legal start that
 * opens on `can-draw`). At the named completion frame — the start of the `can-heal`
 * active cel (`action.time >= combatData.banditNineCan.completion`) — an unbroken,
 * unfrozen cast pays one heal of 8% max HP capped at max HP, exactly once per
 * execution (`healedExec` and `pendingExec` guard repeats). A hit before completion
 * clears `f.action` through the shared reaction component and cancels `pendingExec`
 * without refunding the revealed charge. Charge and pending heal live on `Fight`
 * so snapshots, `copyTraining` and replays carry them.
 */

const EPS = 1e-9;
export type CanOwner = 'player' | 'worker';
export const CAN_OWNERS: readonly CanOwner[] = ['player', 'worker'];

export function initialBanditNineCanSeat(): Fight['banditNineCan']['seats']['player'] {
  return {
    charge: combatData.banditNineCan.chargesPerRound,
    pendingExec: 0, healedExec: 0, lastHeal: 0, lastHealAt: -1,
  };
}

export function initialBanditNineCanState(): Fight['banditNineCan'] {
  return { seats: { player: initialBanditNineCanSeat(), worker: initialBanditNineCanSeat() } };
}

/** Whether an owner (`player`/`worker` slot) may legally start Red '9' can beyond stance/grant gates: HP below max and an unspent charge. */
export function banditNineCanReady(s: DeepReadonly<Fight>, owner: CanOwner): boolean {
  const f = s[owner], seat = s.banditNineCan.seats[owner];
  return f.hp > 0 && f.hp < f.maxHp && seat.charge > 0 && seat.pendingExec === 0;
}

/**
 * Commits a started `banditNineCan` execution from `playMelee` (the single start
 * path of human, CPU and authorized macro starts): spends the revealed charge and
 * marks its pending heal. Non-eligible calls spend nothing and schedule no heal.
 */
export function beginBanditNineCan(s: Fight, owner: CanOwner): void {
  const f = s[owner], action = f.action, seat = s.banditNineCan.seats[owner];
  if (!action || action.kind !== 'banditNineCan' || action.exec === undefined) return;
  if (seat.charge <= 0 || seat.pendingExec !== 0 || f.hp <= 0 || f.hp >= f.maxHp) return;
  seat.charge -= 1;
  seat.pendingExec = action.exec;
}

/** Fresh round / practice mark reset: both seats receive one new can charge and no pending heal. */
export function resetBanditNineCanState(s: Fight): void {
  for (const owner of CAN_OWNERS) {
    const fresh = initialBanditNineCanSeat(), seat = s.banditNineCan.seats[owner];
    seat.charge = fresh.charge; seat.pendingExec = fresh.pendingExec;
    seat.healedExec = fresh.healedExec; seat.lastHeal = fresh.lastHeal; seat.lastHealAt = fresh.lastHealAt;
  }
}

/** Clears uncompleted pending heals without refilling spent charges (round end / KO). */
export function clearBanditNineCanPending(s: Fight): void {
  for (const owner of CAN_OWNERS) s.banditNineCan.seats[owner].pendingExec = 0;
}

/**
 * Post-contact heal settlement inside `FightSession`'s fixed step, after both
 * sides' gathered contacts have applied and before round finish: an opponent hit
 * on the completion step interrupts the cast first, so only an uninterrupted
 * sequence heals. Hitstop, fighter stop, stun, reactions and non-fighting phases
 * never pay heal. `pendingExec` also clears whenever its execution is no longer
 * the seat's live action.
 */
export function advanceBanditNineCan(context: CombatContext): void {
  const s = context.state, tuning = combatData.banditNineCan;
  for (const owner of CAN_OWNERS) {
    const seat = s.banditNineCan.seats[owner];
    if (seat.pendingExec === 0) continue;
    const f = s[owner], action = f.action;
    if (f.hp <= 0 || !action || action.kind !== 'banditNineCan' || action.exec !== seat.pendingExec) seat.pendingExec = 0;
  }
  if (s.phase !== 'fighting' || s.ending || s.hitstop > 0) return;
  for (const owner of CAN_OWNERS) {
    const seat = s.banditNineCan.seats[owner], f = s[owner], action = f.action;
    if (seat.pendingExec === 0 || !action || action.kind !== 'banditNineCan') continue;
    if (f.stun > 0 || f.reaction !== null || f.stop > 0 || f.y !== 0 || f.dash) continue;
    if (action.time < tuning.completion - EPS) continue;
    const raw = Math.max(1, Math.round(f.maxHp * tuning.healShare));
    const amount = Math.max(0, Math.min(f.maxHp - f.hp, raw));
    if (amount > 0) context.fighter(owner).vitality.heal(amount);
    seat.healedExec = seat.pendingExec;
    seat.pendingExec = 0;
    seat.lastHeal = amount;
    seat.lastHealAt = s.time;
  }
}

/** Seconds of the pure-state `+N` float cue after a completed can heal on the fight clock. */
export const NINE_CAN_HEAL_CUE_SECONDS = 0.75;

/**
 * Left-facing `banditNineCanLeft` frame index for a `banditNineCan` cel `pose`:
 * poses 0 (`can-draw`), 1 (`can-tear`) and 2 (`can-heal`) own supplied left-facing
 * drawings; every other pose keeps the ordinary mirrored base/clip drawing.
 */
export function banditNineCanLeftIndex(pose: number): number | null {
  return pose === 0 || pose === 1 || pose === 2 ? pose : null;
}

/** Pure-state floating `+N` cue after a completed heal: `y` is height above the arena floor in world px. */
export function banditNineCanHealCue(
  s: Pick<DeepReadonly<Fight>, 'player' | 'worker' | 'banditNineCan' | 'time'>, owner: CanOwner,
): { x: number; y: number; text: string; alpha: number } | null {
  const f = s[owner], seat = s.banditNineCan.seats[owner];
  if (seat.lastHeal <= 0 || seat.lastHealAt < 0 || f.hp <= 0) return null;
  const elapsed = s.time - seat.lastHealAt;
  if (elapsed < -EPS || elapsed >= NINE_CAN_HEAL_CUE_SECONDS) return null;
  const alpha = Math.max(0, Math.min(1, 1 - elapsed / NINE_CAN_HEAL_CUE_SECONDS));
  const label = Number.isInteger(seat.lastHeal) ? String(seat.lastHeal) : seat.lastHeal.toFixed(1);
  return { x: f.x, y: 392, text: `+${label}`, alpha };
}
