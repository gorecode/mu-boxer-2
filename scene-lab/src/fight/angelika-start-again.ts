import type { CombatContext, FighterId } from './context.ts';

/**
 * Pure grounded root path of Angelika's Take It from the Top («Сначала», #1179).
 *
 * One finite backward retreat into the `reset-back` load, then one committed
 * forward return step through `walk-2` into the `reset-slap` palm contact, then a
 * flat hold through settle and recovery (the root never rewinds after contact).
 * Offsets are signed world pixels along `f.facing` relative to the cast-start
 * model root `f.x` in the calibrated standing space of #1171: the model root
 * itself moves, so the drawn bitmap (anchored at `f.x` and warped once by
 * `calibrateAngelikaFrame`) and the ordinary calibrated hurt/hit envelopes
 * (`fighterGeometry` around `f.x`) always share the same world position — no
 * sprite-only offset and no invisible hurt retreat.
 */

/** Deepest backward root displacement at the end of the load (`t = 0.34`). */
export const START_AGAIN_RETREAT_WU = 175;
/** Net forward root offset relative to the cast root from `t = 0.47` through recovery. */
export const START_AGAIN_CONTACT_ADVANCE = 30;
/** Shared standing body separation cap on the forward return step. */
export const START_AGAIN_BODY_GAP = 140;

/** Inclusive CPU start gap band (center-to-center world px) where the retreat clears a short jab and the return palm reaches. */
export const START_AGAIN_MIN_GAP = 215;
export const START_AGAIN_MAX_GAP = 340;

/** Action-time boundaries of the cels (`combat-data.json` `moves.angelikaStartAgain`). */
export const START_AGAIN_STOP_END = 0.12;
export const START_AGAIN_RETREAT_CEL_END = 0.24;
export const START_AGAIN_LOAD_END = 0.34;
export const START_AGAIN_ACTIVE_START = 0.43;
export const START_AGAIN_FOLLOW_THROUGH_END = 0.47;
export const START_AGAIN_TOTAL = 0.96;

/** Signed cumulative forward offset [action seconds, calibrated world px] relative to cast-start root. */
const START_AGAIN_TRAVEL_TABLE: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [START_AGAIN_STOP_END, -29.7],
  [START_AGAIN_RETREAT_CEL_END, -120],
  [START_AGAIN_LOAD_END, -START_AGAIN_RETREAT_WU],
  [START_AGAIN_ACTIVE_START, -40],
  [START_AGAIN_FOLLOW_THROUGH_END, START_AGAIN_CONTACT_ADVANCE],
  [START_AGAIN_TOTAL, START_AGAIN_CONTACT_ADVANCE],
];

function piecewise(table: ReadonlyArray<readonly [number, number]>, time: number): number {
  if (time <= table[0]![0]) return table[0]![1];
  for (let index = 1; index < table.length; index++) {
    const [from, fromValue] = table[index - 1]!, [to, toValue] = table[index]!;
    if (time <= to) return fromValue + (toValue - fromValue) * (time - from) / (to - from);
  }
  return table.at(-1)![1];
}

/** Pure signed root displacement from cast-start root at action time `time` (world px along facing). */
export function startAgainTravel(time: number): number {
  return piecewise(START_AGAIN_TRAVEL_TABLE, Math.max(0, time));
}

/**
 * Fixed-step root travel of a live Take It from the Top action, shared by human
 * and named-policy seats through `advanceWorkerTravel`. Each step spends only
 * its own curve delta, so displacement refused by a rear wall (`motion.move`
 * clamps to arena bounds) or the body separation ahead is never replayed. The
 * root stays grounded (`f.y` untouched at 0) and hittable (no invulnerability).
 */
export function advanceStartAgainTravel(context: CombatContext, id: FighterId, dt: number): void {
  const s = context.state, f = s[id], action = f.action;
  if (!action || action.kind !== 'angelikaStartAgain') return;
  if (dt <= 0 || s.phase !== 'fighting') {
    f.velocity = 0;
    return;
  }
  const delta = startAgainTravel(action.time) - startAgainTravel(Math.max(0, action.time - dt));
  if (!Number.isFinite(delta) || Math.abs(delta) <= 1e-9) {
    f.velocity = 0;
    context.fighter(id).motion.move(0, dt);
    return;
  }
  if (delta < 0) {
    context.fighter(id).motion.move(f.facing * delta / dt, dt);
    return;
  }
  const other = s[id === 'player' ? 'worker' : 'player'];
  const ahead = (other.x - f.x) * f.facing;
  const allowedByBody = ahead > 0 ? Math.max(0, ahead - START_AGAIN_BODY_GAP) : 0;
  const step = Math.min(delta, allowedByBody);
  if (step > 1e-9) context.fighter(id).motion.move(f.facing * step / dt, dt);
  else context.fighter(id).motion.move(0, dt);
}
