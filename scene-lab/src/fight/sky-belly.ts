import { combatData } from './combat-data.ts';
import { BANDIT_SCALE } from './fighter-scale.ts';
import type { CombatContext, FighterId } from './context.ts';
import { clamp } from './math.ts';
import { moves as baselineMoves, type MoveCatalog } from './moves.ts';
import type { Fight, FightView, SkyBellyPlan } from './types.ts';

/**
 * Bandit's Offscreen belly drop («Пузом с потолка», #1127): an authored grounded
 * preload, a visible ascent in which the sprite leaves the viewport above the
 * arena at unchanged world scale, a locked landing-X snapshot announced by a
 * floor marker before descent, a visible belly-first re-entry and one small
 * overhead landing hit with a clear recovery. Root elevation and horizontal
 * position are pure functions of action time and the committed plan on the
 * action, so pause, hitstop, replay and restored moments place the body and the
 * cues identically. Camera stays on the arena; no general jump grant is added.
 */

/** Root height in arena px above the floor during the hidden hold: full `drop-descent`/`drop-ascent` sprite above the viewport and above camera.top bounds. */
export const SKY_BELLY_HIDDEN_Y = 975;
/** Drawn floor marker radius in arena px; scales with Bandit and stays wider than the calibrated landing impact half-width so outside the ring is outside the hit zone. */
export const SKY_BELLY_MARKER_RADIUS = 124 * BANDIT_SCALE;
/** Seconds of visual landing-dust tail measured from touchdown on the action clock. */
export const SKY_BELLY_DUST_SECONDS = 0.34;

export interface SkyBellyBoundaries {
  /** End of the grounded `crouch` preload; liftoff begins here. */
  readonly preloadEnd: number;
  /** End of push-off ascent cel. */
  readonly pushEnd: number;
  /** End of climb ascent cel. */
  readonly climbEnd: number;
  /** End of the exit ascent cel: sprite is fully above viewport, landing X snapshots and marker starts. */
  readonly ascentEnd: number;
  /** End of the hidden marker hold; visible descent begins here. */
  readonly hiddenEnd: number;
  /** End of the first visible re-entry beat. */
  readonly reentryOneEnd: number;
  /** End of the second visible re-entry beat. */
  readonly reentryTwoEnd: number;
  /** Touchdown time: end of descent and start of the `drop-land` active cel; also the marker end. */
  readonly touchdown: number;
  /** End of the `drop-land` active cel, start of grounded recovery cels. */
  readonly landingEnd: number;
  /** Total live action time of the baseline clip. */
  readonly total: number;
}

export function skyBellyBoundaries(catalog: MoveCatalog = baselineMoves): SkyBellyBoundaries {
  const cels = catalog.banditSkyBelly.cels;
  const activeIndex = cels.findIndex(cel => cel.phase === 'active');
  if (cels.length !== 11 || activeIndex !== 8) throw new RangeError('Sky Belly requires the registered eleven-cel clip');
  const sum = (from: number, to: number): number => cels.slice(from, to).reduce((total, cel) => total + cel.duration, 0);
  return {
    preloadEnd: sum(0, 1),
    pushEnd: sum(0, 2),
    climbEnd: sum(0, 3),
    ascentEnd: sum(0, 4),
    hiddenEnd: sum(0, 5),
    reentryOneEnd: sum(0, 6),
    reentryTwoEnd: sum(0, 7),
    touchdown: sum(0, activeIndex),
    landingEnd: sum(0, activeIndex + 1),
    total: sum(0, cels.length),
  };
}

function piecewise(table: ReadonlyArray<readonly [number, number]>, time: number): number {
  if (time <= table[0]![0]) return table[0]![1];
  for (let index = 1; index < table.length; index++) {
    const [from, fromValue] = table[index - 1]!, [to, toValue] = table[index]!;
    if (time <= to) return fromValue + (toValue - fromValue) * (time - from) / (to - from);
  }
  return table.at(-1)![1];
}

/** Legal landing root X: clamped inside the shared arena wall bounds. */
export function legalSkyLandingX(x: number): number {
  return clamp(x, combatData.arena.minX, combatData.arena.maxX);
}

/**
 * Authored elevation in arena px at one action time. Preload stays on the floor;
 * the three ascent beats climb through full sprite exit (`SKY_BELLY_HIDDEN_Y`)
 * before `ascentEnd`; the hidden hold stays at that altitude; the three visible
 * descent beats bring the horizontal belly-first body down to a zero-pop touchdown
 * at `touchdown`, and landing/recovery stay grounded.
 */
export function skyBellyHeight(time: number, catalog: MoveCatalog = baselineMoves): number {
  const b = skyBellyBoundaries(catalog);
  return piecewise([
    [0, 0],
    [b.preloadEnd, 0],
    [b.pushEnd, 110],
    [b.climbEnd, 430],
    [b.ascentEnd, SKY_BELLY_HIDDEN_Y],
    [b.hiddenEnd, SKY_BELLY_HIDDEN_Y],
    [b.reentryOneEnd, 640],
    [b.reentryTwoEnd, 300],
    [b.touchdown, 0],
    [b.total, 0],
  ], time);
}

/**
 * Root X at one action time: during visible ascent it eases from the launch root
 * `sky.x0` toward the live legal target X (reaching it at `ascentEnd`); from
 * `ascentEnd` onward it holds the snapshotted `sky.landing` without moving.
 */
export function skyBellyRootX(plan: SkyBellyPlan, time: number, otherX: number, catalog: MoveCatalog = baselineMoves): number {
  const b = skyBellyBoundaries(catalog);
  if (time >= b.ascentEnd) return plan.landing ?? legalSkyLandingX(otherX);
  const u = b.ascentEnd > 0 ? clamp(time / b.ascentEnd, 0, 1) : 1;
  const aim = legalSkyLandingX(otherX);
  return plan.x0 + (aim - plan.x0) * u;
}

/** Fixed-step flight update inside the fighter's own step, after `action.time` advanced and outside hitstop. */
export function advanceSkyBelly(context: CombatContext, id: FighterId, dt: number): void {
  const s: Fight = context.state, f = s[id], action = f.action;
  if (!action || action.kind !== 'banditSkyBelly') return;
  const plan = action.sky ?? (action.sky = { x0: f.x, landing: null });
  const b = skyBellyBoundaries(context.moves);
  const t = action.time, other = s[id === 'player' ? 'worker' : 'player'];
  // Snapshot the legal landing X once as the sprite exits above the viewport; never overwrite it afterwards.
  if (plan.landing === null && t >= b.ascentEnd - 1e-9) plan.landing = legalSkyLandingX(other.x);
  const beforeY = f.y;
  if (t < b.touchdown) {
    const nextX = skyBellyRootX(plan, t, other.x, context.moves);
    const nextY = skyBellyHeight(t, context.moves);
    f.velocity = dt > 0 ? (nextX - f.x) / dt : 0;
    f.travel += Math.abs(nextX - f.x);
    f.x = nextX;
    f.y = nextY;
    f.vy = 0;
    if (beforeY === 0 && f.y > 0) context.emit('jump', id);
  } else {
    // Touchdown reached: from here on body separation and ground physics own root X
    // without the flight arc pulling the body back onto the landing coordinate.
    if (f.y !== 0) f.y = 0;
    f.vy = 0;
    f.velocity = 0;
    if (beforeY > 0) context.emit('land', id);
  }
}

/**
 * The locked floor marker cue for a live Sky Belly action, or `null` before the
 * exit snapshot and from touchdown onward. Derived only from readonly action
 * state so interruption, KO and round reset clear it without cleanup bookkeeping.
 */
export function skyBellyMarker(f: FightView['player'], catalog: MoveCatalog = baselineMoves): { x: number; progress: number } | null {
  const action = f.action;
  if (!action || action.kind !== 'banditSkyBelly' || !action.sky || action.sky.landing === null) return null;
  const b = skyBellyBoundaries(catalog), t = action.time;
  if (t < b.ascentEnd - 1e-9 || t >= b.touchdown) return null;
  const span = Math.max(1e-6, b.touchdown - b.ascentEnd);
  return { x: action.sky.landing, progress: clamp((t - b.ascentEnd) / span, 0, 1) };
}

/** The visual landing-dust cue measured from touchdown on the unfrozen action clock. */
export function skyBellyDust(f: FightView['player'], catalog: MoveCatalog = baselineMoves): { x: number; age: number } | null {
  const action = f.action;
  if (!action || action.kind !== 'banditSkyBelly' || f.y !== 0) return null;
  const b = skyBellyBoundaries(catalog), age = action.time - b.touchdown;
  if (age < -1e-9 || age >= SKY_BELLY_DUST_SECONDS) return null;
  return { x: action.sky?.landing ?? f.x, age: Math.max(0, age) };
}

/** Training/viewer cel preview: places root and snapshot plan at a staged cel start time. */
export function previewSkyBelly(s: Fight, owner: FighterId, time: number, catalog: MoveCatalog = baselineMoves): void {
  const f = s[owner], action = f.action, other = s[owner === 'player' ? 'worker' : 'player'];
  if (!action || action.kind !== 'banditSkyBelly') return;
  const b = skyBellyBoundaries(catalog);
  const plan = action.sky ?? (action.sky = { x0: f.x, landing: null });
  if (time >= b.ascentEnd - 1e-9) plan.landing = legalSkyLandingX(other.x);
  f.x = skyBellyRootX(plan, time, other.x, catalog);
  f.y = skyBellyHeight(time, catalog);
  f.vy = 0;
  f.velocity = 0;
}
