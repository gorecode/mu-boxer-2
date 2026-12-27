import { combatData } from './combat-data.ts';
import { difficultyProfiles } from './difficulty.ts';
import { clamp } from './math.ts';
import { banditHurtFrame } from './bandit-proportions.ts';
import { celAt, moves as baselineMoves, type MoveCatalog } from './moves.ts';
import { acceptContact, planContact } from './sequence.ts';
import { seatRuntime } from './state.ts';
import { angelikaBitmapRowForSourceY } from './fighter-scale.ts';
import { FIGHTERS, fighterControlFamily, type FighterRegistry } from './fighters.ts';
import { boxerBodyJabForSlot } from './matchup-calibration.ts';
import { trolleyWrapCatchPose } from './trolley.ts';
import { umbrellaBoomerangCatchPose } from './umbrella-boomerang.ts';
import { apply, fighterSprites, spriteMatrix, type SpriteDraw } from './sprite.ts';
import { WHIP_CLIPS, WHIP_WORLD_UNITS_PER_PREVIEW_PIXEL, fitLastDanceLoopLash, whipDraw } from './angelika-whip.ts';
import type { SpriteCategory, SpriteFrame, SpriteManifest } from './sprite-sets.ts';
import type { CombatContext } from './context.ts';
import type { CharacterId, Fight, FightView, LastDanceLive, LastDanceState, Seat } from './types.ts';

/**
 * Angelika's Last Dance («Последний танец», #1188, ankle alignment #1197): one
 * standing command catch on relative Down → Back + Heavy. The low cast travels
 * from the closed fist (`draw` → `cast`, interruptible windup), one short
 * ground-level window (`latch`, the single active cel) takes an eligible
 * grounded rival in forward ankle range, the loop tightens (`cinch`, brief
 * latch), one committed backward tug pulls the caught foot toward Angelika
 * (`pull`), the release clears the loop before floor impact and hands the rival
 * into an ordinary same-side knockdown and wake-up. A legal low guard takes the
 * normal block response and never starts the latch; a jump, a downed, a
 * protected, an invulnerable or an out-of-range rival is not caught at all, and
 * a whiff or a block retracts the lash into a punishable recovery.
 *
 * The loop is anchored on the caught fighter's posed leading ankle of its live
 * reaction drawing (never a pre-reaction hurt-band edge), and the free lash is
 * fitted from the handle end to that loop within the fixed lash length and
 * floor bounds. The rival's root pull starts at its catch position and moves on
 * the authored tug travel clamped by `LAST_DANCE_BODY_GAP`, `LAST_DANCE_MAX_PULL`
 * and the arena walls, so no side switch, no crossing and no wall clip is
 * possible. Damage and the fall resolve exactly once at the release boundary.
 */

export type FighterId = 'player' | 'worker';

/** Body gap the caught rival keeps from Angelika's root; the pull never closes it. */
export const LAST_DANCE_BODY_GAP = 140;
/** Largest distance the tug may move the caught rival from its catch position, in arena px. */
export const LAST_DANCE_MAX_PULL = 220;
/** Authored backward fall of the released rival, in arena px; clamped by the arena walls. */
export const LAST_DANCE_FALL_BACK = 57;
/** Upward velocity of the released rival's standard ballistic knockdown hop, in px/s; the loop has already cleared before floor impact. */
export const LAST_DANCE_FALL_LIFT = 230;
/** Authored victim root travel of the tug (`timeline.json` latch `x: 526` to pull `x: 451` preview px), in world units. */
export const LAST_DANCE_TUG_TRAVEL = 75 * WHIP_WORLD_UNITS_PER_PREVIEW_PIXEL;
/** Minimum height of the fitted free lash above the arena floor, in world units. */
export const LAST_DANCE_LASH_FLOOR_CLEARANCE = 6;

/** Source-pixel leading ankle landmarks on the sprite drawings shown during the Last Dance latch and tug. */
export const LAST_DANCE_ANKLE_LANDMARKS: Readonly<Record<string, readonly [number, number]>> = {
  'boxer:6': [225, 441],
  'worker:6': [68, 378],
  'officer:14': [125.07, 534.49],
  'storyDummy:1': [418.84, 1410.49],
  'animator:0': [243.63, 1400.06],
  'slider:8': [263.39, 436.16],
  'grandma:9': [362.72, 647.36],
  'bandit:9': [465, 632],
  'angelika:9': [308.85, 654.79],
};

/** Raw manifest registrations of those latch/tug drawings, for simulation-side ankle offsets without a render manifest. */
export const LAST_DANCE_POSE_FRAMES: Readonly<Partial<Record<SpriteCategory, Readonly<Record<number, SpriteFrame>>>>> = {
  boxer: { 6: { width: 310, height: 482, anchorX: 158, anchorY: 482, scale: 1.19 } },
  worker: { 6: { width: 281, height: 446, anchorX: 159, anchorY: 452, scale: 1.22 } },
  officer: { 14: { width: 452, height: 590, anchorX: 226, anchorY: 570, scale: 1.07 } },
  storyDummy: { 1: { width: 1024, height: 1536, anchorX: 473.5, anchorY: 1490, scale: 0.4024556616643929 } },
  animator: { 0: { width: 1024, height: 1536, anchorX: 504.5, anchorY: 1516, scale: 0.414 } },
  slider: { 8: { width: 342, height: 500, anchorX: 174.68, anchorY: 491, scale: 1.24 } },
  grandma: { 9: { width: 495, height: 714, anchorX: 256, anchorY: 707, scale: 0.472 } },
  bandit: { 9: banditHurtFrame },
  angelika: { 9: { width: 453, height: 733, anchorX: 210, anchorY: 720, scale: 0.443 } },
};

let posedManifestCache: SpriteManifest | null = null;

function posedAnkleManifest(): SpriteManifest {
  if (posedManifestCache) return posedManifestCache;
  const entries: Array<[string, SpriteFrame[]]> = [];
  for (const [category, frames] of Object.entries(LAST_DANCE_POSE_FRAMES)) {
    const list: SpriteFrame[] = [];
    for (const [index, frame] of Object.entries(frames)) list[Number(index)] = frame;
    entries.push([category, list]);
  }
  posedManifestCache = Object.fromEntries(entries) as SpriteManifest;
  return posedManifestCache;
}

export interface LastDanceBoundaries {
  /** Start of the interruptible windup. */
  readonly start: number;
  /** Start of the single active low catch window. */
  readonly catchStart: number;
  /** End of the active catch window. */
  readonly catchEnd: number;
  /** Start of the committed tug; an interruption before it clears the latch. */
  readonly tug: number;
  /** Release boundary: the loop clears, damage and the fall resolve once. */
  readonly release: number;
  /** Where an unconnected action retracts: the lash folds back without a rival. */
  readonly retract: number;
  /** Rival landing and start of the stance recovery. */
  readonly landing: number;
  /** Start of the reused idle stance recovery. */
  readonly recovery: number;
  /** Total authored clip length. */
  readonly total: number;
}

export function lastDanceBoundaries(catalog: MoveCatalog = baselineMoves): LastDanceBoundaries {
  const cels = catalog.angelikaLastDance.cels;
  if (cels.length !== 9) throw new RangeError('Last Dance requires the registered nine-cel clip');
  const phases = cels.map(cel => cel.phase).join(',');
  const poses = cels.map(cel => cel.pose).join(',');
  if (phases !== 'windup,windup,active,settle,settle,settle,settle,recovery,recovery'
    || poses !== '2,1,1,1,2,2,2,0,0') {
    throw new RangeError('Last Dance requires the registered draw/cast/latch/cinch/pull/release/fold/idle clip');
  }
  const sum = (from: number, to: number): number => cels.slice(from, to).reduce((total, cel) => total + cel.duration, 0);
  const round = (value: number): number => Math.round(value * 1e9) / 1e9;
  return {
    start: 0,
    catchStart: round(sum(0, 2)),
    catchEnd: round(sum(0, 3)),
    tug: round(sum(0, 4)),
    release: round(sum(0, 5)),
    retract: round(sum(0, 5)),
    landing: round(sum(0, 7)),
    recovery: round(sum(0, 7)),
    total: round(sum(0, cels.length)),
  };
}

export function initialLastDanceState(): LastDanceState {
  return { live: null };
}

/** Clears a live latch and frees a held rival when the release has not happened yet. */
export function resetLastDanceState(s: Fight): void {
  const live = s.lastDance?.live;
  if (live && live.stage !== 'released') freeHeldVictim(s, live.target);
  if (s.lastDance) s.lastDance.live = null;
}

function freeHeldVictim(s: Fight, target: FighterId): void {
  const victim = s[target];
  if (victim.reaction === 'heavy' && victim.stun > 0) {
    victim.reaction = null;
    victim.stun = 0;
    victim.invulnerable = 0;
  }
}

const seatOf = (id: FighterId): Seat => id === 'player' ? 'p1' : 'p2';

/** Grounded active opponents only: never air/down/getup/stun/protected and never behind the caster. */
export function canLastDanceCatch(state: Fight, owner: FighterId, target: FighterId): boolean {
  if (state.phase !== 'fighting' || state.ending) return false;
  if (state.lastDance?.live || state.sideThrow?.live || state.backToMark?.live || state.transfer) return false;
  if (state.hairWhirl?.live) return false;
  const a = state[owner], b = state[target];
  if (a.hp <= 0 || b.hp <= 0) return false;
  if (a.y !== 0 || b.y !== 0) return false;
  if (b.stun > 0 || b.reaction !== null) return false;
  if (b.invulnerable > 0 || b.dodge > 0) return false;
  if ((b.x - a.x) * a.facing <= 0) return false;
  // An active step away leaves the short forward ankle range: the rival is withdrawing.
  if (b.walk !== null && b.velocity * (b.x - a.x) > 1) return false;
  if (seatRuntime(state, seatOf(target)).getup.state !== null) return false;
  return true;
}

/** World arena point of the source-pixel leading ankle landmark on one drawn sprite. */
export function lastDanceAnkleOnSprite(draw: SpriteDraw): { x: number; y: number } {
  const landmark = LAST_DANCE_ANKLE_LANDMARKS[`${draw.category}:${draw.index}`]
    ?? [draw.frame.anchorX, draw.frame.anchorY - 40 / draw.frame.scale];
  const bx = landmark[0];
  const by = draw.warp ? angelikaBitmapRowForSourceY(landmark[1], draw.frame, draw.warp) : landmark[1];
  const [x, y] = apply(spriteMatrix(draw), bx, by);
  return { x, y };
}

/** The exact sprite draw `fighter()` presents for the latched victim under the given motion setting. */
export function lastDanceVictimSprite(
  state: FightView,
  target: FighterId,
  manifest: SpriteManifest,
  reducedMotion: boolean,
  catalog: MoveCatalog = baselineMoves,
  fighters: FighterRegistry = FIGHTERS,
): SpriteDraw {
  const victim = state[target];
  const seat = seatOf(target);
  const character: CharacterId = state.match[seat];
  const catchPose = trolleyWrapCatchPose(victim, state.trolley.wraps[target]);
  const boomerangCatch = umbrellaBoomerangCatchPose(victim, state.umbrellaBoomerang.routes[target]);
  const bodyJab = boxerBodyJabForSlot(state, target, catalog, fighters);
  const draw = fighterSprites(
    victim, fighterControlFamily(character, fighters) === 'worker', manifest, state.time, state.ending,
    reducedMotion, false, undefined, undefined, catalog, character, fighters, null, bodyJab, catchPose, boomerangCatch,
  )[0];
  if (!draw) throw new RangeError(`Last Dance victim ${target} has no drawn sprite`);
  return draw;
}

/** Arena position of the victim's posed leading ankle on its live drawn sprite. */
export function lastDancePosedAnkleWorld(
  state: FightView,
  target: FighterId,
  manifest: SpriteManifest,
  reducedMotion = false,
  catalog: MoveCatalog = baselineMoves,
  fighters: FighterRegistry = FIGHTERS,
): { x: number; y: number } {
  return lastDanceAnkleOnSprite(lastDanceVictimSprite(state, target, manifest, reducedMotion, catalog, fighters));
}

/** Drawn Last Dance loop and fitted free lash in arena coordinates; `null` once the loop is released. */
export interface LastDanceLoopGeometry {
  /** Posed leading ankle of the victim on its live drawing, in arena coordinates. */
  readonly ankle: { readonly x: number; readonly y: number };
  /** Loop centre in arena coordinates (the posed ankle). */
  readonly centre: { readonly x: number; readonly y: number };
  /** Fitted free lash in arena coordinates, from handle end to loop entry. */
  readonly lash: readonly (readonly [number, number])[];
  /** Closed loop in arena coordinates, centred on the posed ankle. */
  readonly ring: readonly (readonly [number, number])[];
}

export function lastDanceLoopGeometry(
  state: FightView,
  owner: FighterId,
  manifest: SpriteManifest,
  options: { readonly reducedMotion?: boolean; readonly catalog?: MoveCatalog; readonly fighters?: FighterRegistry } = {},
): LastDanceLoopGeometry | null {
  const live = state.lastDance?.live;
  if (!live || live.owner !== owner || live.stage === 'released') return null;
  const ownerFighter = state[owner];
  const action = ownerFighter.action;
  if (!action || action.kind !== 'angelikaLastDance') return null;
  const catalog = options.catalog ?? baselineMoves;
  const fighters = options.fighters ?? FIGHTERS;
  const reducedMotion = options.reducedMotion ?? false;
  const clip = WHIP_CLIPS[action.kind];
  if (!clip) return null;
  const { index, cel } = celAt(action.kind, action.time, catalog);
  const frame = manifest[clip.set][cel.pose];
  const draw = frame ? whipDraw(action.kind, index, cel.pose, frame) : null;
  if (!draw || draw.ring.length < 2) return null;

  const ground = combatData.arena.ground;
  const ankle = lastDancePosedAnkleWorld(state, live.target, manifest, reducedMotion, catalog, fighters);
  const attach: readonly [number, number] = [(ankle.x - ownerFighter.x) * ownerFighter.facing, ground - ownerFighter.y - ankle.y];
  const fit = fitLastDanceLoopLash(draw, attach, LAST_DANCE_LASH_FLOOR_CLEARANCE - ownerFighter.y);
  const at = (point: readonly [number, number]): [number, number] =>
    [ownerFighter.x + ownerFighter.facing * point[0], ground - ownerFighter.y - point[1]];
  return {
    ankle,
    centre: { x: ankle.x, y: ankle.y },
    lash: fit.lash.map(at),
    ring: fit.ring.map(at),
  };
}

/**
 * Steps the caught rival along the bounded tug path from its catch root while
 * keeping its control and facing on Angelika and refreshing the posed ankle
 * socket offsets (`ankleDx` toward Angelika, `ankleHeight` above ground). The
 * loop itself is anchored to the rendered posed ankle in `lastDanceLoopGeometry`.
 */
function alignLink(context: CombatContext, live: LastDanceLive, time: number): void {
  const s = context.state, a = s[live.owner], b = s[live.target];
  const bnd = lastDanceBoundaries(context.moves);
  const f = live.facing;
  const uCatch = (live.catchX - a.x) * f;
  const pullSpan = Math.max(1e-9, bnd.release - bnd.tug);
  const pullProgress = clamp((time - bnd.tug) / pullSpan, 0, 1);
  const desiredU = uCatch - LAST_DANCE_TUG_TRAVEL * pullProgress;

  const low = combatData.arena.minX, high = combatData.arena.maxX;
  const arenaLo = f === 1 ? low - a.x : a.x - high;
  const arenaHi = f === 1 ? high - a.x : a.x - low;
  const loU = Math.max(LAST_DANCE_BODY_GAP, uCatch - LAST_DANCE_MAX_PULL, arenaLo);
  const hiU = Math.min(uCatch, uCatch + LAST_DANCE_MAX_PULL, arenaHi);
  const u = loU <= hiU ? clamp(desiredU, loU, hiU) : clamp(uCatch, arenaLo, arenaHi);
  b.x = a.x + f * u;

  b.y = 0; b.vy = 0; b.velocity = 0; b.knockback = 0; b.walk = null;
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false;
  b.reaction = 'heavy'; b.hurt = 0; b.lowHurt = false; b.sliderJabReact = false;
  b.facing = (a.x - b.x) >= 0 ? 1 : -1;
  const remaining = Math.max(0, bnd.release - time) + (bnd.landing - bnd.release) + 0.05;
  b.stun = Math.max(b.stun, remaining);
  b.invulnerable = Math.max(b.invulnerable, remaining);

  const posed = lastDancePosedAnkleWorld(s, live.target, posedAnkleManifest(), false, context.moves, context.fighters);
  live.ankleDx = clamp((posed.x - b.x) * b.facing, 0, 400);
  live.ankleHeight = clamp((combatData.arena.ground - b.y) - posed.y, 0, 400);
}

/**
 * Starts the latch from a valid active contact: validates the catch (grounded
 * active rival in forward ankle range, no live link/transfer), reads the
 * rival's ankle socket and clears its control. The action becomes connected
 * with result `hit` at the catch, while damage and the fall are deferred to the
 * release boundary.
 */
export function startLastDanceCatch(context: CombatContext, owner: FighterId, target: FighterId): boolean {
  const s = context.state, a = s[owner], action = a.action, b = s[target];
  const bnd = lastDanceBoundaries(context.moves);
  if (!action || action.kind !== 'angelikaLastDance' || action.connected) return false;
  if (action.time < bnd.catchStart - 1e-9 || action.time >= bnd.catchEnd - 1e-9) return false;
  if (!canLastDanceCatch(s, owner, target)) return false;
  const live: LastDanceLive = {
    owner, target, exec: action.exec ?? 0, stage: 'latched', facing: a.facing,
    catchX: b.x, ankleDx: 0, ankleHeight: 0,
  };
  s.lastDance.live = live;
  a.velocity = 0; a.knockback = 0; a.walk = null; a.blocking = false; a.crouch = false;
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false; b.hurt = 0;
  b.knockback = 0; b.velocity = 0; b.walk = null; b.vy = 0; b.dodge = 0;
  b.lowHurt = false; b.sliderJabReact = false; b.reaction = 'heavy';
  const rt = seatRuntime(s, seatOf(target));
  rt.comboQueue = []; rt.series = []; rt.buffered = null; rt.linkDelay = 0;
  rt.combo = 0; rt.comboTime = 0; rt.comboDamage = 0; rt.comboActive = false;
  rt.dashRequested = false; rt.dogRequested = false; rt.getup.state = null;
  context.fighter(owner).action.connect(0, false);
  alignLink(context, live, action.time);
  return true;
}

/** The confirmed tug resolves damage and the same-side fall exactly once. */
function releaseLastDance(context: CombatContext, live: LastDanceLive): void {
  const s = context.state, a = s[live.owner], b = s[live.target];
  const m = context.moves.angelikaLastDance;
  const fromSeat = seatOf(live.owner), toSeat = seatOf(live.target);
  const scale = s.match.controllers[fromSeat] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
  const damage = Math.ceil(m.damage * scale);
  context.fighter(live.target).vitality.damage(damage, s.training.enabled);
  const sequence = seatRuntime(s, toSeat).sequence;
  const plan = planContact(sequence, m.lift);
  acceptContact(sequence, plan, m.lift);
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false; b.lowHurt = false;
  b.sliderJabReact = false; b.knockback = 0; b.velocity = 0; b.walk = null; b.vy = 0; b.dodge = 0;
  // Standard knockdown fall and landing/get-up path (same fields and flight owner as an ordinary `down` contact):
  // the rival leaves the ground with a bounded backward fall velocity and a modest hop, and `motion.flight`
  // lands the body on the floor before `stepSeatGetup` starts the down hold and get-up.
  b.y = Math.max(0.1, b.y);
  b.vy = LAST_DANCE_FALL_LIFT;
  b.knockback = a.facing * LAST_DANCE_FALL_BACK * 12;
  b.reaction = 'down';
  b.stun = m.hitstun;
  b.hurt = 0.28;
  b.invulnerable = 0.19;
  const rt = seatRuntime(s, toSeat);
  rt.comboQueue = []; rt.series = []; rt.comboActive = false; rt.combo = 0; rt.comboDamage = 0;
  rt.getup.state = rt.getup.policy !== null && b.hp > 0
    ? { phase: 'airborne', armed: false, landing: null, deadline: null, progress: 0 }
    : null;
  const attacker = seatRuntime(s, fromSeat);
  attacker.hits++;
  attacker.combo = 1;
  attacker.comboDamage = damage;
  attacker.comboTime = 1.05;
  attacker.comboActive = true;
  attacker.linkDelay = combatData.commands.combo.delay;
  if (s.training.enabled && live.target === 'worker') s.training.firstHit = true;
  a.stop = Math.max(a.stop, m.stop[0]);
  b.stop = Math.max(b.stop, m.stop[1]);
  live.stage = 'released';
  s.events.push({
    type: 'hit', target: live.target, x: b.x, y: b.y, power: damage,
    attack: 'angelikaLastDance', direction: live.facing, strike: 0,
  } as Fight['events'][number]);
}

/** Steps the live latch/tug/release state on the unfrozen fight clock; frozen steps keep positions and never release. */
export class LastDances {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }

  step(dt: number): void {
    const s = this.context.state;
    if (!s.lastDance) s.lastDance = initialLastDanceState();
    const bnd = lastDanceBoundaries(this.context.moves);
    const live = s.lastDance.live;
    if (live) {
      const owner = s[live.owner], action = owner.action;
      const active = !!action && action.kind === 'angelikaLastDance' && (action.exec ?? 0) === live.exec;
      if (!active) {
        // An interruption before the committed tug clears the latch and releases
        // the rival; a committed tug still resolves its one damage and fall.
        if (live.stage === 'latched') freeHeldVictim(s, live.target);
        else if (live.stage === 'tugging' && dt > 0) releaseLastDance(this.context, live);
        s.lastDance.live = null;
      } else if (live.stage !== 'released') {
        if (action.time >= bnd.release - 1e-9) {
          if (dt > 0) releaseLastDance(this.context, live);
          else alignLink(this.context, live, Math.min(action.time, bnd.release - 1e-9));
        } else {
          if (action.time >= bnd.tug - 1e-9) live.stage = 'tugging';
          alignLink(this.context, live, action.time);
        }
      } else if (action.time >= bnd.recovery - 1e-9) {
        s.lastDance.live = null;
      }
    }
    // A whiff that caught nobody retracts on the unfrozen clock: the closed catch
    // window jumps to the release cel, so a whiff never plays the tug. A blocked
    // cast keeps its ordinary block response and hitstop clock untouched.
    for (const slot of ['player', 'worker'] as const) {
      const action = s[slot].action;
      if (dt <= 0 || !action || action.kind !== 'angelikaLastDance' || action.connected) continue;
      if (s.lastDance.live && s.lastDance.live.owner === slot) continue;
      if (action.time >= bnd.catchEnd - 1e-9 && action.time < bnd.retract - 1e-9) action.time = bnd.retract;
    }
  }

  clearForRound(): void {
    resetLastDanceState(this.context.state);
  }
}

/** Healthy rival action helper for tests/exports: whether a seat is currently latched by Last Dance. */
export function lastDanceHeldVictim(s: FightView): FighterId | null {
  const live = s.lastDance?.live;
  return live && live.stage !== 'released' ? live.target : null;
}
