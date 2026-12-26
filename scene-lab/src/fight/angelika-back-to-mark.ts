import { combatData } from './combat-data.ts';
import { difficultyProfiles } from './difficulty.ts';
import { clamp } from './math.ts';
import { celAt, moves as baselineMoves, type MoveCatalog } from './moves.ts';
import { acceptContact, planContact } from './sequence.ts';
import { seatRuntime } from './state.ts';
import type { CombatContext } from './context.ts';
import type { AngelikaMarkLive, BackToMarkState, Fight, Seat } from './types.ts';

/**
 * Angelika's Back to Your Mark («На своё место», #1178): one standing command
 * catch on relative Forward → Forward + Light. The two open hands telegraph an
 * inactive invitation (`mark-invite`, windup); one short front-only catch window
 * (`mark-hold`, active) takes a grounded reachable rival through either held
 * guard. At a legal catch both figures are linked through the pivot
 * (`mark-turn-front`, `mark-turn-back`) while the attacker's committed turn
 * drawing starts, and the release (`mark-release`) applies light damage once,
 * places the rival on the opposite side and hands control back after a brief
 * grounded standing stumble. When a legal side swap cannot fit inside the arena
 * walls the same release stays on the same side in open space with readable
 * facing and the same hand-back. Nothing is launched, knocked down or looped:
 * withdrawal before the catch and an intercepting legal attack stop it, and a
 * missed invitation plays its hands-extended whiff tail before the stance
 * recovery.
 */

export type FighterId = 'player' | 'worker';

/** Distance a legal side swap puts between the two roots at release, in arena px. */
export const BACK_TO_MARK_CLEARANCE = 230;
/** Shared body gap the separation keeps between two grounded fighters. */
export const BACK_TO_MARK_BODY_GAP = 140;

/**
 * Authored source orientation of each `angelikaBackToMark` slot (`specials-v1`
 * `registration.json` `nativeFacing`): `1` faces right in source pixels
 * (`mark-invite`, `mark-hold`, `mark-turn-front`, reused `idle-a`), `-1` faces
 * left (`mark-turn-back`, `mark-release`, `mark-point`).
 */
export const BACK_TO_MARK_NATIVE_FACINGS: readonly (1 | -1)[] = [1, 1, 1, -1, -1, -1, 1];

export function backToMarkNativeFacing(index: number): 1 | -1 {
  return BACK_TO_MARK_NATIVE_FACINGS[index] ?? 1;
}

/** Canvas horizontal scale (`SpriteDraw.facing`) that draws Mark slot `index` facing world direction `modelFacing`. */
export function backToMarkDrawFacing(index: number, modelFacing: number): 1 | -1 {
  return (modelFacing < 0 ? -1 : 1) === backToMarkNativeFacing(index) ? 1 : -1;
}

export interface BackToMarkBoundaries {
  /** Start of the `mark-invite` windup. */
  readonly start: number;
  /** Start of the active `mark-hold` catch window. */
  readonly catchStart: number;
  /** End of the active catch window. */
  readonly catchEnd: number;
  /** End of the hands-extended whiff tail. */
  readonly whiffEnd: number;
  /** Start of the linked pivot; a catch jumps here. */
  readonly pivot: number;
  /** Start of `mark-turn-back`: the attacker's committed turn drawing begins. */
  readonly turn: number;
  /** Release boundary: the rival leaves the link, damage applies once. */
  readonly release: number;
  /** Start of `mark-point`. */
  readonly point: number;
  /** Start of the reused idle stance recovery. */
  readonly recoveryStart: number;
  /** Total authored clip length. */
  readonly total: number;
}

export function backToMarkBoundaries(catalog: MoveCatalog = baselineMoves): BackToMarkBoundaries {
  const cels = catalog.angelikaBackToMark.cels;
  if (cels.length !== 8) throw new RangeError('Back to Your Mark requires the registered eight-cel clip');
  const phases = cels.map(cel => cel.phase).join(',');
  const poses = cels.map(cel => cel.pose).join(',');
  if (phases !== 'windup,active,settle,settle,settle,settle,settle,recovery'
    || poses !== '0,1,0,2,3,4,5,6') {
    throw new RangeError('Back to Your Mark requires the registered invite/hold/whiff/turn/turn/release/point/idle clip');
  }
  const sum = (from: number, to: number): number => cels.slice(from, to).reduce((total, cel) => total + cel.duration, 0);
  const round = (value: number): number => Math.round(value * 1e9) / 1e9;
  return {
    start: 0,
    catchStart: round(sum(0, 1)),
    catchEnd: round(sum(0, 2)),
    whiffEnd: round(sum(0, 3)),
    pivot: round(sum(0, 3)),
    turn: round(sum(0, 4)),
    release: round(sum(0, 5)),
    point: round(sum(0, 6)),
    recoveryStart: round(sum(0, 7)),
    total: round(sum(0, cels.length)),
  };
}

export interface BackToMarkReleasePlan {
  readonly swap: boolean;
  readonly releaseX: number;
}

function legalSlot(attackerX: number, x: number): boolean {
  return x >= combatData.arena.minX && x <= combatData.arena.maxX
    && Math.abs(x - attackerX) >= BACK_TO_MARK_BODY_GAP;
}

/**
 * Committed release slot computed at catch time: the opposite side when that
 * slot fits inside the arena walls, otherwise the short same-side release that
 * keeps the rival in the open space it already stands in.
 */
export function backToMarkReleasePlan(attackerX: number, facing: 1 | -1, victimX: number): BackToMarkReleasePlan {
  const swapX = attackerX - facing * BACK_TO_MARK_CLEARANCE;
  if (legalSlot(attackerX, swapX)) return { swap: true, releaseX: swapX };
  const low = combatData.arena.minX, high = combatData.arena.maxX;
  const open = attackerX + facing * BACK_TO_MARK_BODY_GAP;
  const same = facing === 1 ? Math.max(victimX, open) : Math.min(victimX, open);
  return { swap: false, releaseX: clamp(same, low, high) };
}

export function initialBackToMarkState(): BackToMarkState {
  return { live: null };
}

/** Clears a live link and frees a held rival when the release has not happened yet. */
export function resetBackToMarkState(s: Fight): void {
  const live = s.backToMark.live;
  if (live && !live.released) freeHeldVictim(s, live.target);
  s.backToMark.live = null;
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

/** Grounded active opponents only: stand or crouch (including either held guard), never air/down/getup/stun/protected. */
export function canBackToMarkCatch(state: Fight, owner: FighterId, target: FighterId): boolean {
  if (state.phase !== 'fighting' || state.ending) return false;
  if (state.backToMark.live || state.sideThrow?.live || state.transfer) return false;
  if (state.hairWhirl?.live) return false;
  const a = state[owner], b = state[target];
  if (a.hp <= 0 || b.hp <= 0) return false;
  if (a.y !== 0 || b.y !== 0) return false;
  if (b.stun > 0 || b.reaction !== null) return false;
  if (b.invulnerable > 0 || b.dodge > 0) return false;
  if ((b.x - a.x) * a.facing <= 0) return false;
  // An active step away leaves the short front catch even if a trailing
  // drawing still overlaps the hand zone: the rival is withdrawing.
  if (b.walk !== null && b.velocity * (b.x - a.x) > 1) return false;
  if (seatRuntime(state, seatOf(target)).getup.state !== null) return false;
  return true;
}

/**
 * Links both figures through the pivot: the rival root rides the committed
 * grounded path from its catch position to the release slot while its own
 * control stays cleared and its upright response keeps facing the attacker.
 */
function alignLink(context: CombatContext, live: AngelikaMarkLive, time: number): void {
  const s = context.state, a = s[live.owner], b = s[live.target], bnd = backToMarkBoundaries(context.moves);
  const span = bnd.release - bnd.pivot;
  const progress = span > 0 ? clamp((time - bnd.pivot) / span, 0, 1) : 1;
  b.x = live.catchX + (live.releaseX - live.catchX) * progress;
  b.y = 0; b.vy = 0; b.velocity = 0; b.knockback = 0; b.walk = null;
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false;
  b.reaction = 'heavy'; b.hurt = 0; b.lowHurt = false; b.sliderJabReact = false;
  b.facing = (a.x - b.x) >= 0 ? 1 : -1;
  const remaining = Math.max(0, bnd.release - time) + context.moves.angelikaBackToMark.hitstun;
  b.stun = Math.max(b.stun, remaining);
  b.invulnerable = Math.max(b.invulnerable, remaining);
  // The committed turn drawing starts one cel before the release so a legal
  // swap already reads as a pivot; the final orientation resolves at release.
  if (live.swap && time >= bnd.turn - 1e-9) a.facing = live.facing === 1 ? -1 : 1;
}

/**
 * Starts the linked pivot from a valid active contact: validates the catch
 * (grounded active rival in front, no live link/transfer), commits the release
 * slot, clears the rival's control and jumps the action onto the pivot. The
 * action becomes connected with result `hit` at catch, while damage is deferred
 * to the release boundary.
 */
export function startBackToMarkCatch(context: CombatContext, owner: FighterId, target: FighterId): boolean {
  const s = context.state, a = s[owner], action = a.action, b = s[target];
  const bnd = backToMarkBoundaries(context.moves);
  if (!action || action.kind !== 'angelikaBackToMark' || action.connected) return false;
  if (action.time < bnd.catchStart - 1e-9 || action.time >= bnd.catchEnd - 1e-9) return false;
  if (!canBackToMarkCatch(s, owner, target)) return false;
  const plan = backToMarkReleasePlan(a.x, a.facing, b.x);
  const live: AngelikaMarkLive = {
    owner, target, exec: action.exec ?? 0, released: false,
    facing: a.facing, swap: plan.swap, catchX: b.x, releaseX: plan.releaseX,
  };
  s.backToMark.live = live;
  a.velocity = 0; a.knockback = 0; a.walk = null; a.blocking = false; a.crouch = false;
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false; b.hurt = 0;
  b.knockback = 0; b.velocity = 0; b.walk = null; b.vy = 0; b.dodge = 0;
  b.lowHurt = false; b.sliderJabReact = false; b.reaction = 'heavy';
  const rt = seatRuntime(s, seatOf(target));
  rt.comboQueue = []; rt.series = []; rt.buffered = null; rt.linkDelay = 0;
  rt.combo = 0; rt.comboTime = 0; rt.comboDamage = 0; rt.comboActive = false;
  rt.dashRequested = false; rt.dogRequested = false; rt.getup.state = null;
  context.fighter(owner).action.connect(0, false);
  // The catch commits the pivot: the invitation's remaining catch window and
  // the whiff tail are skipped, never replayed after the release.
  action.time = Math.max(action.time, bnd.pivot);
  alignLink(context, live, action.time);
  return true;
}

function releaseBackToMark(context: CombatContext, live: AngelikaMarkLive): void {
  const s = context.state, a = s[live.owner], b = s[live.target];
  const m = context.moves.angelikaBackToMark;
  const fromSeat = seatOf(live.owner), toSeat = seatOf(live.target);
  const scale = s.match.controllers[fromSeat] === 'ai' ? difficultyProfiles[s.difficulty].damageScale : 1;
  const damage = Math.ceil(m.damage * scale);
  context.fighter(live.target).vitality.damage(damage, s.training.enabled);
  const sequence = seatRuntime(s, toSeat).sequence;
  const plan = planContact(sequence, m.lift);
  acceptContact(sequence, plan, m.lift);
  b.action = null; b.dash = null; b.blocking = false; b.crouch = false; b.lowHurt = false;
  b.sliderJabReact = false; b.knockback = 0; b.velocity = 0; b.walk = null; b.vy = 0; b.dodge = 0;
  b.x = live.releaseX; b.y = 0;
  // A brief grounded standing stumble: no launch, no knockdown, and the
  // protected interval ends exactly where control returns.
  b.reaction = 'heavy';
  b.hurt = 0.28;
  b.stun = m.hitstun;
  b.invulnerable = m.hitstun;
  const rt = seatRuntime(s, toSeat);
  rt.comboQueue = []; rt.series = []; rt.buffered = null; rt.linkDelay = 0;
  rt.combo = 0; rt.comboTime = 0; rt.comboDamage = 0; rt.comboActive = false;
  rt.dashRequested = false; rt.dogRequested = false; rt.getup.state = null;
  a.facing = (b.x - a.x) >= 0 ? 1 : -1;
  b.facing = (a.x - b.x) >= 0 ? 1 : -1;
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
  live.released = true;
  s.events.push({
    type: 'hit', target: live.target, x: b.x, y: b.y, power: damage,
    attack: 'angelikaBackToMark', direction: live.facing, strike: 0,
  } as Fight['events'][number]);
}

/** Steps the live link/release state on the unfrozen fight clock; frozen steps keep positions and never release. */
export class BackToMarks {
  private readonly context: CombatContext;
  constructor(context: CombatContext) { this.context = context; }

  step(dt: number): void {
    const s = this.context.state;
    if (!s.backToMark) s.backToMark = initialBackToMarkState();
    const bnd = backToMarkBoundaries(this.context.moves);
    const live = s.backToMark.live;
    if (live) {
      const owner = s[live.owner], action = owner.action;
      if (!action || action.kind !== 'angelikaBackToMark' || (action.exec ?? 0) !== live.exec) {
        if (!live.released) freeHeldVictim(s, live.target);
        s.backToMark.live = null;
      } else if (!live.released) {
        if (action.time >= bnd.release - 1e-9) {
          if (dt > 0) releaseBackToMark(this.context, live);
          else alignLink(this.context, live, Math.min(action.time, bnd.release - 1e-9));
        } else {
          alignLink(this.context, live, action.time);
        }
      } else if (action.time >= bnd.recoveryStart - 1e-9) {
        s.backToMark.live = null;
      }
    }
    // An unconnected action branches on its own clock: a closed catch window
    // plays the hands-extended whiff tail and then jumps to the stance
    // recovery, so a missed invitation never reaches the pivot or the release.
    for (const slot of ['player', 'worker'] as const) {
      const action = s[slot].action;
      if (!action || action.kind !== 'angelikaBackToMark' || action.connected) continue;
      if (s.backToMark.live && s.backToMark.live.owner === slot) continue;
      if (action.time >= bnd.whiffEnd - 1e-9 && action.time < bnd.recoveryStart - 1e-9) {
        action.time = bnd.recoveryStart;
      }
    }
  }

  clearForRound(): void {
    resetBackToMarkState(this.context.state);
  }
}

/** Healthy rival action helper for tests/exports: whether a seat is currently linked by the mark. */
export function backToMarkHeldVictim(s: Fight): FighterId | null {
  const live = s.backToMark?.live;
  return live && !live.released ? live.target : null;
}

/** The drawing the live action shows at one time; exported for the guide and the viewer. */
export function backToMarkPoseAt(time: number, catalog: MoveCatalog = baselineMoves): number {
  return celAt('angelikaBackToMark', time, catalog).cel.pose;
}
