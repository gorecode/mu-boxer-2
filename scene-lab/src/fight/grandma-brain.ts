import type { VoluntaryAbility } from './abilities.ts';
import { requestMelee } from './abilities.ts';
import { characterWalkSpeed } from './character.ts';
import { RANGED_ATTACK_IDS, combatData } from './combat-data.ts';
import { lightKindOf } from './commands.ts';
import { answerPressure, GRANDMA_SPACING, resetDistance } from './cpu-tactics.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy, PolicyPath } from './cpu-policy.ts';
import type { Difficulty } from './difficulty.ts';
import { idleInput, opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { GrandmaPolicyMemory, Seat } from './types.ts';
import { advanceWorkerTravel } from './worker-motion.ts';
import { isUmbrellaAction, umbrellaReady } from './umbrella.ts';
import { grandmaFlightDestinationX, umbrellaFlightBoundaries } from './umbrella-flight.ts';
import { trolleyReady } from './trolley.ts';

/**
 * The named CPU policy of the staged Grandma (#1026). It drives either CPU
 * seat through the shared gate with the complete authored kit: the standing
 * near/far palms through the shared hand alternation, the committed double
 * palm, the standing low scuff and mid boot, the crouching palm, nudge, rise
 * and knockdown sweep, and its specials in their real corridors — Ticket
 * No. 111 as the ranged answer against a standing opponent, The Queue
 * Starts Here as the short committed spacing barrier, Stool Backflip as the
 * boxed-in near-range retreat-and-throw, Trolley Ride as the mounted low
 * answer to a retreating or exposed challenger and Trolley Wrap as the independent
 * throw into a grounded approach band. The seat walks into genuine reach on
 * foot, raises the standing guard or the crouching low guard for a readable
 * incoming strike, and answers a recovering mistake inside reach even while
 * its neutral response window is still running.
 *
 * A standing target faces the standing palms and kicks; a crouching target
 * or a held standing high guard opens the low kit, with the standing low scuff,
 * the low nudge and the low sweep going under a standing guard. The specials
 * keep their own threat corridors: the barrier answers a standing or crouching
 * target in its short mid band, the ticket covers a standing target past the
 * standing melee reach, the stool answers near approach range only when
 * boxed against her rear wall, the trolley rides down a retreating or exposed
 * target inside its approach band and the wrap throws the same trolley into a
 * grounded approach band at a standstill. They share one special reuse pause, so they
 * cannot cycle to lock an idle or guarding defender. Each neutral opener is
 * drawn by a per-round seeded weighted draw with a recency penalty on the same
 * kind; heavy commitments, the low sweep and the specials charge their own
 * reuse pauses, and every finished action leaves a readable response window
 * that difficulty only tunes. The per-seat memory (`Fight.grandma`) rides saved
 * moments and live replays.
 */

export const GRANDMA_ATTACKS = [
  'grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot',
  'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep',
  'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang',
] as const;
export type GrandmaAttack = (typeof GRANDMA_ATTACKS)[number];
export const GRANDMA_STANDING_ATTACKS: readonly GrandmaAttack[] = ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot'];
export const GRANDMA_CROUCH_ATTACKS: readonly GrandmaAttack[] = ['grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaLowSweep'];
export const GRANDMA_LOW_ATTACKS: readonly GrandmaAttack[] = ['grandmaScuff', 'grandmaLowNudge', 'grandmaLowSweep'];

export const GRANDMA_POLICY_PATHS: readonly PolicyPath[] = [
  ['walk'], ['block'], ['crouch'],
  ['grandmaNearPalm'], ['grandmaFarPalm'], ['grandmaDoublePalm'], ['grandmaScuff'], ['grandmaBoot'],
  ['crouch', 'grandmaLowPalm'], ['crouch', 'grandmaLowNudge'], ['crouch', 'grandmaLowRise'], ['crouch', 'grandmaLowSweep'],
  ['grandmaTicket'], ['grandmaQueue'], ['grandmaUmbrellaPop'], ['grandmaStoolBackflip'], ['grandmaTrolleyRide'], ['grandmaTrolleyWrap'], ['grandmaLowTumble'], ['grandmaUmbrellaFlight'], ['grandmaUmbrellaPoke'], ['grandmaUmbrellaBoomerang'],
];
export const GRANDMA_POLICY_ABILITIES: readonly VoluntaryAbility[] = [...new Set(GRANDMA_POLICY_PATHS.flat())];

/** Reach margin inside which a live or spent enemy action reads as a threat (the shared CPU margin). */
const THREAT_MARGIN = 60;
/** Safety margin kept inside each move's measured catalog contact reach, including its declared advance. */
export const GRANDMA_CONTACT_SLACK = 12;
/** Short clearance band of The Queue Starts Here's stationary barrier, inside its measured overlap. */
export const GRANDMA_QUEUE_MIN_GAP = 190;
export const GRANDMA_QUEUE_MAX_GAP = 370;
/** Measured range of Ticket No. 111 from its 150 px launch point over its 1.5 s flight. */
export const GRANDMA_TICKET_MIN_GAP = 180;
export const GRANDMA_TICKET_MAX_GAP = 1040;
/** Short canopy band of Umbrella Pop: from the close canopy edge through the measured reach. */
export const GRANDMA_UMBRELLA_MIN_GAP = 150;
export const GRANDMA_UMBRELLA_MAX_GAP = 440;
/** Committed approach band of Trolley Ride: from the short mounted approach through the measured ride reach. */
export const GRANDMA_TROLLEY_MIN_GAP = 220;
/** Committed grounded approach band of Trolley Wrap (#1138): mid-range where the owned cart's outbound leg is a real threat. */
export const GRANDMA_TROLLEY_WRAP_MIN_GAP = 460;
export const GRANDMA_TROLLEY_WRAP_MAX_GAP = 700;
/** Stool Backflip (#1142) retreat-and-throw corridor inside its measured connecting band, from near approach range. */
export const GRANDMA_STOOL_MIN_GAP = 340;
export const GRANDMA_STOOL_MAX_GAP = 560;
/** Maximum distance (world px) from Grandma to her rear arena wall for her to read herself as boxed in. */
export const GRANDMA_STOOL_BOXED_WALL_MAX = 150;
/** Umbrella Flight (#1143): grounded standing pressure inside the mid-range relocation band. */
export const GRANDMA_FLIGHT_MIN_GAP = 580;
export const GRANDMA_FLIGHT_MAX_GAP = 660;
/** Umbrella Poke (#1140): tip-only medium-range band above the short Pop corridor inside its measured clean-contact interval. */
export const GRANDMA_POKE_MIN_GAP = 450;
export const GRANDMA_POKE_MAX_GAP = 580;
/** Umbrella Boomerang (#1141): medium-far standing band above the 740 px default round-opening gap where the shallow outbound arc offers a real opening, keeping the deterministic Ticket opening corridor and the Trolley Wrap corridor intact. */
export const GRANDMA_BOOMERANG_MIN_GAP = 760;
export const GRANDMA_BOOMERANG_MAX_GAP = 920;
/** Low Tumble (#1144) short-range corridor inside its measured clean-contact interval [140..790] and clear of Stool Backflip's [340..560] band. */
export const GRANDMA_TUMBLE_MIN_GAP = 150;
export const GRANDMA_TUMBLE_MAX_GAP = 210;
export interface GrandmaPacingProfile {
  /** Combat seconds of neutral wait after an ordinary finished action. */
  readonly neutralGap: number;
  /** Maximum accepted new offensive starts per pressure burst before the longer yield. */
  readonly burstMax: number;
  /** Combat seconds of the longer yield after a full burst or a repeatedly guarded route. */
  readonly burstYield: number;
  /** Consecutive blocked starts that charge the longer yield. */
  readonly guardYieldAfter: number;
  /** Combat seconds of the committed heavy's response window and reuse pause. */
  readonly heavyYield: number;
  /** Combat seconds of the low sweep's knockdown response window and reuse pause. */
  readonly sweepYield: number;
  /** Combat seconds of the specials' shared committed response window and reuse pause. */
  readonly specialYield: number;
}

const PACING: Readonly<Record<Difficulty, GrandmaPacingProfile>> = {
  warmup: { neutralGap: 0.5, burstMax: 2, burstYield: 0.8, guardYieldAfter: 2, heavyYield: 1.5, sweepYield: 2.6, specialYield: 2.4 },
  street: { neutralGap: 0.28, burstMax: 3, burstYield: 0.45, guardYieldAfter: 2, heavyYield: 1.0, sweepYield: 1.8, specialYield: 1.6 },
};

export function grandmaPacing(difficulty: Difficulty): GrandmaPacingProfile {
  return PACING[difficulty];
}

/** Genuine policy reach of one melee move: its measured catalog reach plus declared advance, less the safety margin. */
export function grandmaReach(context: CombatContext, kind: Exclude<GrandmaAttack, 'grandmaTicket' | 'grandmaQueue' | 'grandmaStoolBackflip' | 'grandmaUmbrellaFlight' | 'grandmaUmbrellaBoomerang'>): number {
  const move = context.moves[kind];
  const advance = move.advance?.length ? Math.max(...move.advance) : 0;
  const slide = move.slide?.distance ?? 0;
  return move.range + advance + slide - GRANDMA_CONTACT_SLACK;
}

export interface GrandmaReaches {
  readonly nearPalm: number;
  readonly farPalm: number;
  readonly doublePalm: number;
  readonly scuff: number;
  readonly boot: number;
  readonly lowPalm: number;
  readonly lowNudge: number;
  readonly lowRise: number;
  readonly lowSweep: number;
  readonly umbrellaPop: number;
  readonly umbrellaPoke: number;
  readonly trolleyRide: number;
}

export function grandmaReaches(context: CombatContext): GrandmaReaches {
  return {
    nearPalm: grandmaReach(context, 'grandmaNearPalm'),
    farPalm: grandmaReach(context, 'grandmaFarPalm'),
    doublePalm: grandmaReach(context, 'grandmaDoublePalm'),
    scuff: grandmaReach(context, 'grandmaScuff'),
    boot: grandmaReach(context, 'grandmaBoot'),
    lowPalm: grandmaReach(context, 'grandmaLowPalm'),
    lowNudge: grandmaReach(context, 'grandmaLowNudge'),
    lowRise: grandmaReach(context, 'grandmaLowRise'),
    lowSweep: grandmaReach(context, 'grandmaLowSweep'),
    umbrellaPop: grandmaReach(context, 'grandmaUmbrellaPop'),
    umbrellaPoke: grandmaReach(context, 'grandmaUmbrellaPoke'),
    trolleyRide: grandmaReach(context, 'grandmaTrolleyRide'),
  };
}

interface Candidate {
  readonly kind: GrandmaAttack;
  readonly weight: number;
}

/** One deterministic mulberry32 step: the uint32 output and the next uint32 state. */
function nextRandom(state: number): { value: number; state: number } {
  let a = state | 0;
  a = a + 0x6D2B79F5 | 0;
  let t = Math.imul(a ^ a >>> 15, 1 | a);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return { value: (t ^ t >>> 14) >>> 0, state: a >>> 0 };
}

interface IncomingThreat { readonly level: 'high' | 'mid' | 'low' | 'overhead' }

/** A live incoming strike that can still connect on this seat and faces it. */
function incomingThreat(context: CombatContext, seat: Seat): IncomingThreat | null {
  const s = context.state, me = s[seatSlot[seat]], p = s[seatSlot[opponentSeat(seat)]], action = p.action;
  if (!action || me.hp <= 0 || p.hp <= 0) return null;
  if (RANGED_ATTACK_IDS.includes(action.kind)) return null;
  const move = context.moves[action.kind];
  if (action.time > move.windup + move.active + 1e-9) return null;
  if (action.connected && !move.strikes && action.kind !== 'spin') return null;
  if ((me.x - p.x) * p.facing <= 0) return null;
  if (Math.abs(p.x - me.x) > move.range + THREAT_MARGIN) return null;
  return { level: move.level };
}

function isHeavyCommitment(kind: GrandmaAttack | null): boolean {
  return kind === 'grandmaDoublePalm' || kind === 'grandmaLowRise';
}

function isSpecial(kind: GrandmaAttack | null): boolean {
  return kind === 'grandmaTicket' || kind === 'grandmaQueue' || kind === 'grandmaUmbrellaPop' || kind === 'grandmaUmbrellaPoke' || kind === 'grandmaUmbrellaBoomerang' || kind === 'grandmaStoolBackflip' || kind === 'grandmaTrolleyRide' || kind === 'grandmaTrolleyWrap' || kind === 'grandmaLowTumble' || kind === 'grandmaUmbrellaFlight';
}

export class GrandmaBrain implements CpuPolicy {
  private readonly context: CombatContext;
  readonly seat: Seat;
  constructor(context: CombatContext, seat: Seat) { this.context = context; this.seat = seat; }

  private get memory(): GrandmaPolicyMemory { return this.context.state.grandma[this.seat]; }

  private complete(kind: GrandmaAttack): boolean {
    return this.context.abilities.granted(this.context.state.match[this.seat]).includes(kind);
  }

  private plant(dt: number): void {
    this.context.fighter(seatSlot[this.seat]).motion.move(0, dt);
  }

  /** Enters the held crouch through the shared gate: one visible stance step before the crouching clip. */
  private enterCrouch(dt: number): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    if (!this.context.abilities.request(s, this.seat, 'crouch', () => { me.crouch = true; })) return false;
    this.context.fighter(slot).motion.move(0, dt);
    return true;
  }

  private walk(dt: number, target: { x: number }, step: 'in' | 'out' = 'in'): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    if (!this.context.abilities.declares(s.match[this.seat], 'walk')) return false;
    const direction = Math.sign(target.x - me.x) || me.facing;
    const speed = characterWalkSpeed(s.match[this.seat], this.context.fighters);
    if (!direction || !(speed > 0)) return false;
    return this.context.abilities.request(s, this.seat, 'walk', () => {
      this.context.fighter(slot).motion.move((step === 'out' ? -direction : direction) * speed, dt);
    });
  }

  /**
   * Raises the shared guard for a readable incoming strike: the standing guard
   * for every non-low level, the held crouching low guard for a low strike.
   */
  private guard(level: IncomingThreat['level']): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], abilities = this.context.abilities;
    if (level === 'low') {
      if (!abilities.allows(s, this.seat, 'block')) return false;
      if (!me.crouch) {
        if (!abilities.allows(s, this.seat, 'crouch')) return false;
        if (!abilities.request(s, this.seat, 'crouch', () => { me.crouch = true; })) return false;
      }
      return abilities.request(s, this.seat, 'block', () => { me.blocking = true; });
    }
    if (!abilities.allows(s, this.seat, 'block')) return false;
    return abilities.request(s, this.seat, 'block', () => { me.blocking = true; me.crouch = false; });
  }

  /** The target walks toward this seat right now; the short queue barrier is the spacing answer inside its band. */
  private targetAdvancing(): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    return p.walk !== null && Math.abs(p.velocity) > 1
      && Math.sign(p.velocity) === Math.sign(me.x - p.x);
  }

  /** The target walks away from this seat right now; the mounted ride answers a retreat. */
  private targetRetreating(): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    return p.walk !== null && Math.abs(p.velocity) > 1
      && Math.sign(p.velocity) === Math.sign(p.x - me.x);
  }

  private ticketClear(): boolean {
    const t = this.context.state.ticket;
    return t.pending[seatSlot[this.seat]] === null && !t.active.some(flight => flight.owner === seatSlot[this.seat]);
  }

  private queueClear(): boolean {
    const q = this.context.state.queue;
    return q.pending[seatSlot[this.seat]] === null && !q.active.some(barrier => barrier.owner === seatSlot[this.seat]);
  }

  private stoolClear(): boolean {
    const st = this.context.state.stool, slot = seatSlot[this.seat];
    return st.ground[slot] === null && !st.active.some(flight => flight.owner === slot);
  }

  private readySoon(kind: GrandmaAttack, gap: number, reach: number): boolean {
    if (!this.complete(kind) || gap > reach) return false;
    if (isUmbrellaAction(kind) && !umbrellaReady(this.context.state, this.seat)) return false;
    if ((kind === 'grandmaTrolleyRide' || kind === 'grandmaTrolleyWrap') && !trolleyReady(this.context.state, this.seat)) return false;
    if (isHeavyCommitment(kind) && this.memory.heavyPause > 0) return false;
    if (kind === 'grandmaLowSweep' && this.memory.sweepPause > 0) return false;
    return true;
  }

  private penalty(kind: GrandmaAttack): number {
    return kind === this.memory.lastKind ? 0.35 : 1;
  }

  private standingCandidates(gap: number): Candidate[] {
    const rt = seatRuntime(this.context.state, this.seat), reach = grandmaReaches(this.context);
    const out: Candidate[] = [];
    const light = lightKindOf(rt.lightHand, false, false, true) as GrandmaAttack;
    if (this.readySoon(light, gap, reach[light === 'grandmaNearPalm' ? 'nearPalm' : 'farPalm'])) {
      const base = light === 'grandmaNearPalm' ? 6 : 4;
      out.push({ kind: light, weight: base * this.penalty(light) });
    }
    if (this.readySoon('grandmaScuff', gap, reach.scuff)) {
      const base = 3.5 * (gap > reach.scuff * 0.8 ? 1.2 : 1);
      out.push({ kind: 'grandmaScuff', weight: base * this.penalty('grandmaScuff') });
    }
    if (this.readySoon('grandmaBoot', gap, reach.boot)) {
      const base = 3.5 * (gap > reach.scuff ? 1.5 : 1);
      out.push({ kind: 'grandmaBoot', weight: base * this.penalty('grandmaBoot') });
    }
    if (this.readySoon('grandmaDoublePalm', gap, reach.doublePalm)) {
      const base = 2.5 * (gap > reach.boot || gap > reach.farPalm ? 1.8 : 1);
      out.push({ kind: 'grandmaDoublePalm', weight: base * this.penalty('grandmaDoublePalm') });
    }
    return out;
  }

  private crouchingCandidates(gap: number, highGuard: boolean): Candidate[] {
    const reach = grandmaReaches(this.context);
    const all: Candidate[] = [];
    const push = (kind: GrandmaAttack, limit: number, base: number): void => {
      if (this.readySoon(kind, gap, limit)) all.push({ kind, weight: base * this.penalty(kind) });
    };
    push('grandmaLowRise', reach.lowRise, 3 * (gap <= 155 ? 1.5 : 1));
    push('grandmaLowSweep', reach.lowSweep, 2.5 * (gap > 160 ? 1.5 : 1));
    push('grandmaLowNudge', reach.lowNudge, 4 * (gap > 165 ? 1.5 : 1));
    push('grandmaLowPalm', reach.lowPalm, 5 * (gap > 185 ? 2 : 1));
    if (!highGuard) return all;
    const low = all.filter(candidate => this.context.moves[candidate.kind].level === 'low');
    if (low.length) return low;
    // A held high guard owns the low-level mixup: when the low moves are not
    // granted at all the crouching mid kit stays the fallback; when they are
    // granted but merely out of reach or spent the policy closes in or waits.
    const grantedLow = GRANDMA_LOW_ATTACKS.some(kind => this.complete(kind));
    return grantedLow ? [] : all;
  }

  private select(candidates: readonly Candidate[]): GrandmaAttack {
    const memory = this.memory;
    const total = candidates.reduce((sum, candidate) => sum + candidate.weight, 0);
    const { value, state } = nextRandom(memory.rngState);
    memory.rngState = state;
    if (!(total > 0)) return candidates[0]!.kind;
    let threshold = (value / 0x100000000) * total;
    for (const candidate of candidates) {
      threshold -= candidate.weight;
      if (threshold < 0) return candidate.kind;
    }
    return candidates[candidates.length - 1]!.kind;
  }

  /** Starts one chosen move through the shared gate and records its execution. */
  private start(kind: GrandmaAttack): boolean {
    if (!requestMelee(this.context, this.seat, kind)) return false;
    const action = this.context.state[seatSlot[this.seat]].action, memory = this.memory;
    memory.lastKind = kind;
    memory.lastResult = null;
    memory.liveExec = action?.exec ?? 0;
    memory.burstUsed += 1;
    return true;
  }

  /** Reads the live execution's contact and charges the response window and reuse pauses when it ends. */
  private observeAction(): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], memory = this.memory, action = me.action;
    if (memory.liveExec === 0) return false;
    if (action && action.exec === memory.liveExec) {
      if (action.result === 'hit' || action.result === 'block') memory.lastResult = action.result;
      return false;
    }
    const pacing = grandmaPacing(s.difficulty), kind = memory.lastKind;
    const outcome = memory.lastResult ?? 'whiff';
    if (outcome === 'block') memory.guardedStreak += 1;
    else memory.guardedStreak = 0;
    const heavy = kind !== null && isHeavyCommitment(kind), sweep = kind === 'grandmaLowSweep', special = isSpecial(kind);
    if (heavy) memory.heavyPause = Math.max(memory.heavyPause, pacing.heavyYield);
    if (sweep) memory.sweepPause = Math.max(memory.sweepPause, pacing.sweepYield);
    if (special) memory.specialPause = Math.max(memory.specialPause, pacing.specialYield);
    if (heavy || sweep || special) {
      memory.attackPause = special ? pacing.specialYield : sweep ? pacing.sweepYield : pacing.heavyYield;
      memory.burstUsed = 0;
    } else {
      const yielded = memory.burstUsed >= pacing.burstMax || memory.guardedStreak >= pacing.guardYieldAfter;
      memory.attackPause = yielded ? pacing.burstYield : pacing.neutralGap;
      if (yielded) memory.burstUsed = 0;
    }
    memory.liveExec = 0;
    memory.lastResult = outcome;
    return true;
  }

  /** Drives one CPU-owned Umbrella Flight step: climb and fly to the chosen legal point, then release to land. */
  private fly(): void {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], rt = seatRuntime(s, this.seat);
    const action = me.action;
    if (!action || action.kind !== 'grandmaUmbrellaFlight') return;
    const live = s.umbrellaFlight.slots[slot];
    if (!live) return;
    if (live.targetX === null) live.targetX = grandmaFlightDestinationX(s, this.seat);
    const held = idleInput();
    const bounds = umbrellaFlightBoundaries(this.context.moves);
    const tuning = combatData.umbrellaFlight;
    if (action.time < bounds.startup) {
      held.rearKick = true;
      rt.held = held;
      return;
    }
    if (action.time < bounds.steerEnd && !live.descending) {
      const dx = live.targetX - me.x;
      const horizontal = dx > 8 ? 1 : dx < -8 ? -1 : 0;
      const climbing = me.y < tuning.ceiling - 4;
      const arrived = horizontal === 0 && me.y >= tuning.ceiling - 8;
      held.right = horizontal > 0;
      held.left = horizontal < 0;
      held.up = climbing;
      held.rearKick = !arrived;
      rt.held = held;
      return;
    }
    rt.held = held;
  }

  step(dt: number): void {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], p = s[seatSlot[opponentSeat(this.seat)]];
    const rt = seatRuntime(s, this.seat), memory = this.memory;
    rt.linkDelay = Math.max(0, rt.linkDelay - dt);
    memory.heavyPause = Math.max(0, memory.heavyPause - dt);
    memory.sweepPause = Math.max(0, memory.sweepPause - dt);
    memory.specialPause = Math.max(0, memory.specialPause - dt);
    if (me.reaction !== 'guard' || me.stun <= 0) me.blocking = false;
    const charged = this.observeAction();
    if (me.action) {
      if (me.action.kind === 'grandmaUmbrellaFlight') this.fly();
      advanceWorkerTravel(this.context, slot, dt);
      return;
    }
    rt.series = [];
    // The finishing step charged the pause; later idle steps spend it, so the
    // readable recovery interval keeps its full declared length.
    if (!charged && memory.attackPause > 0) memory.attackPause = Math.max(0, memory.attackPause - dt);
    if (me.hp <= 0 || p.hp <= 0 || me.stun > 0 || me.reaction || me.y > 0 || me.dash || s.phase !== 'fighting') {
      this.plant(dt);
      return;
    }
    if (answerPressure(this.context, this.seat, dt, gap =>
      memory.attackPause <= 0 && gap <= grandmaReach(this.context, 'grandmaFarPalm') && this.start('grandmaFarPalm'))) return;
    if (resetDistance(this.context, this.seat, 'grandma', dt)) return;
    const threat = incomingThreat(this.context, this.seat);
    if (threat && this.guard(threat.level)) {
      this.plant(dt);
      return;
    }
    const gap = Math.abs(p.x - me.x);
    const targetReady = p.hp > 0 && p.y === 0 && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0;
    if (!targetReady) {
      me.crouch = false;
      this.plant(dt);
      return;
    }
    const targetCrouching = !!p.crouch, targetStanding = !p.crouch;
    const highGuard = targetStanding && !!p.blocking;
    const targetGuarding = !!p.blocking;
    const targetAction = p.action;
    const targetRecovering = !!targetAction
      && targetAction.time > this.context.moves[targetAction.kind].windup + this.context.moves[targetAction.kind].active + 1e-9;
    const canStart = memory.attackPause <= 0 || targetRecovering;
    const granted = this.context.abilities.granted(s.match[this.seat]);
    const canCrouch = granted.includes('crouch') && GRANDMA_CROUCH_ATTACKS.some(kind => granted.includes(kind));
    const reach = grandmaReaches(this.context);
    const quickStandingReach = Math.max(reach.nearPalm, reach.farPalm, reach.scuff, reach.boot);
    const crouchMaxReach = Math.max(reach.lowPalm, reach.lowNudge, reach.lowRise, reach.lowSweep);
    const specialReady = memory.specialPause <= 0;
    const inQueueBand = gap >= GRANDMA_QUEUE_MIN_GAP && gap <= GRANDMA_QUEUE_MAX_GAP;
    const inTicketBand = gap >= GRANDMA_TICKET_MIN_GAP && gap <= GRANDMA_TICKET_MAX_GAP;
    const inUmbrellaBand = gap >= GRANDMA_UMBRELLA_MIN_GAP && gap <= GRANDMA_UMBRELLA_MAX_GAP && gap <= reach.umbrellaPop;
    const lowGuard = targetCrouching && targetGuarding;
    const retreating = this.targetRetreating();
    const advancing = this.targetAdvancing();
    // Exposed means whiff recovery or hitstun; a connected hit's recovery is not this route's trigger.
    const exposed = (targetRecovering && targetAction !== null && !targetAction.connected) || p.stun > 0;
    const inTrolleyBand = gap >= GRANDMA_TROLLEY_MIN_GAP && gap <= reach.trolleyRide;
    const inTrolleyWrapBand = gap >= GRANDMA_TROLLEY_WRAP_MIN_GAP && gap <= GRANDMA_TROLLEY_WRAP_MAX_GAP;
    const inBoomerangBand = gap >= GRANDMA_BOOMERANG_MIN_GAP && gap <= GRANDMA_BOOMERANG_MAX_GAP;

    const read = s.tactics[this.seat];
    const variation = (read.plan + read.turn) % 3;
    // Only the rear kick has enough recovery left for the tip to reach a blocked attacker.
    const kickRead = s.difficulty === 'street' && me.blind <= 0 && s.time < read.expires && read.family === 'rearKick';
    const reply = kickRead && s.time < read.replyUntil;
    const blockedKick = reply && targetRecovering && targetAction?.result === 'block'
      && targetAction.exec === read.incoming && targetAction.kind === read.family;
    const whiffRecovering = targetRecovering && targetAction !== null && !targetAction.connected;
    const pokeLine = targetStanding && !targetGuarding && (p.x - me.x) * me.facing > 0;
    const inPokeBand = gap >= GRANDMA_POKE_MIN_GAP && gap <= GRANDMA_POKE_MAX_GAP;
    const pokeReady = specialReady && inPokeBand;
    const pokeOpening = blockedKick || whiffRecovering;
    const rearWallGap = me.facing === 1 ? me.x - combatData.arena.minX : combatData.arena.maxX - me.x;

    // Walking in during the shared cooldown leaves the tip behind the next kick.
    const keepDistance = kickRead && (read.streak >= 2 || reply
      || (memory.lastKind === 'grandmaUmbrellaPoke' && memory.lastResult === 'hit'));
    if (keepDistance && pokeLine && !retreating && !(pokeReady && pokeOpening) && (!targetAction || targetAction.kind === read.family)
      && gap > quickStandingReach && gap <= GRANDMA_POKE_MAX_GAP && this.readySoon('grandmaUmbrellaPoke', gap, reach.umbrellaPoke)) {
      if (gap < GRANDMA_SPACING && rearWallGap > 0 && this.walk(dt, p, 'out')) return;
      this.plant(dt);
      return;
    }

    if (!targetGuarding && targetStanding && this.targetAdvancing() && inUmbrellaBand
      && specialReady && canStart && this.readySoon('grandmaUmbrellaPop', gap, reach.umbrellaPop)
      && umbrellaReady(s, this.seat)) {
      if (me.crouch) { me.crouch = false; this.plant(dt); return; }
      if (this.start('grandmaUmbrellaPop')) return;
      this.plant(dt);
      return;
    }


    // Stool Backflip (#1142) retreat-and-throw: only when boxed into near approach
    // range (the challenger in its measured connecting band, facing her and with a
    // clear line — not holding a guard into which the stool would walk) and with
    // little room left to her own rear wall. A commitment, never a universal escape:
    // it shares the specials' reuse pause and pays its long landing recovery.
    const targetFacingLine = Math.sign(p.x - me.x) === me.facing && (p.x - me.x) * me.facing > 0;
    const inStoolBand = gap >= GRANDMA_STOOL_MIN_GAP && gap <= GRANDMA_STOOL_MAX_GAP;
    if (targetStanding && !targetGuarding && targetFacingLine && inStoolBand
      && rearWallGap >= 0 && rearWallGap <= GRANDMA_STOOL_BOXED_WALL_MAX
      && specialReady && canStart && this.complete('grandmaStoolBackflip') && this.stoolClear()) {
      if (me.crouch) { me.crouch = false; this.plant(dt); return; }
      if (this.start('grandmaStoolBackflip')) return;
      this.plant(dt);
      return;
    }

    // Umbrella Flight (#1143): under mid-range pressure from a grounded standing
    // challenger inside the band — advancing, or pinned against an arena wall with
    // no commit live — relocate over them to a legal point behind the rival or on
    // the open side. Placed after the short-range Umbrella Pop and Stool Backflip
    // corridors and gated off stationary/retreating free targets so the existing
    // Ticket, Trolley Ride and Trolley Wrap openings keep their priorities; the
    // lift-off tell and landing recovery hand the player a real window, and the
    // shared special pause keeps a ranged follow-up from chaining instantly.
    const wallPinned = Math.abs(p.x - combatData.arena.minX) < 1e-6 || Math.abs(p.x - combatData.arena.maxX) < 1e-6;
    const inFlightBand = gap >= GRANDMA_FLIGHT_MIN_GAP && gap <= GRANDMA_FLIGHT_MAX_GAP;
    if ((advancing || (wallPinned && !targetAction)) && targetStanding && !targetGuarding
      && inFlightBand && specialReady && canStart
      && this.complete('grandmaUmbrellaFlight') && umbrellaReady(s, this.seat)) {
      if (me.crouch) { me.crouch = false; this.plant(dt); return; }
      if (this.start('grandmaUmbrellaFlight')) return;
      this.plant(dt);
      return;
    }

    if (!targetAction && targetStanding && !targetGuarding && specialReady && canStart && !me.crouch
      && inUmbrellaBand && variation === 2 && memory.lastKind !== 'grandmaUmbrellaPop'
      && umbrellaReady(s, this.seat) && this.start('grandmaUmbrellaPop')) return;
    if (!targetAction && targetStanding && !targetGuarding && specialReady && canStart && !me.crouch
      && !advancing && inTrolleyWrapBand && variation === 1 && memory.lastKind !== 'grandmaTrolleyWrap'
      && trolleyReady(s, this.seat) && this.start('grandmaTrolleyWrap')) return;

    if (pokeLine && pokeReady && (advancing || pokeOpening)
      && canStart && this.readySoon('grandmaUmbrellaPoke', gap, reach.umbrellaPoke)) {
      if (me.crouch) { me.crouch = false; this.plant(dt); return; }
      if (this.start('grandmaUmbrellaPoke')) return;
      this.plant(dt);
      return;
    }

    // A grounded retreating or exposed challenger inside the committed approach
    // band is answered by the mounted ride: the shared reusable slot keeps it
    // legal, the shared special pause prevents cycling, and a demonstrated low
    // guard stops the policy selecting into its guard answer.
    if (!lowGuard && (retreating || exposed) && inTrolleyBand
      && specialReady && canStart && this.readySoon('grandmaTrolleyRide', gap, reach.trolleyRide)) {
      if (me.crouch) { me.crouch = false; this.plant(dt); return; }
      if (this.start('grandmaTrolleyRide')) return;
      this.plant(dt);
      return;
    }

    // Low Tumble (#1144) short-range roll: its own short [150, 210] px band inside
    // its measured clean-contact interval, strictly below Trolley Ride's [220..]
    // approach start and Stool Backflip's [340, 560] retreat band. Inside that band
    // it rolls under a held standing high guard to the feet. It refuses a held low
    // guard, never repeats after a blocked roll and never attacks wake-up
    // (`targetReady` above); `canStart` also answers a high-guarding target inside
    // its recovery window. It shares `specialPause` / `specialYield` for response.
    const inTumbleBand = gap >= GRANDMA_TUMBLE_MIN_GAP && gap <= GRANDMA_TUMBLE_MAX_GAP;
    const tumbleLine = Math.sign(p.x - me.x) === me.facing && (p.x - me.x) * me.facing > 0;
    const tumbleLowGuard = targetCrouching && targetGuarding;
    const tumbleBlockedRepeat = memory.lastKind === 'grandmaLowTumble' && memory.lastResult === 'block';
    if (inTumbleBand && highGuard && tumbleLine && !tumbleLowGuard && !tumbleBlockedRepeat
      && specialReady && canStart && this.complete('grandmaLowTumble')) {
      if (me.crouch) { me.crouch = false; this.plant(dt); return; }
      if (this.start('grandmaLowTumble')) return;
      this.plant(dt);
      return;
    }

    // The specials claim their own real corridors beyond the quick standing
    // reach: The Queue Starts Here in its short clearance band of a standing or
    // crouching unguarded target, Umbrella Pop in the short canopy band when a
    // grounded challenger closes in, Ticket No. 111 as the ranged answer to a
    // standing unguarded target. They share one reuse pause and draw against
    // each other by seed, so they never cycle to lock an idle or guarding seat.
    if (!targetGuarding && (me.crouch || gap > quickStandingReach)) {
      if (targetStanding && gap > quickStandingReach) {
        const specials: Candidate[] = [];
        if (specialReady && inQueueBand && this.complete('grandmaQueue') && this.queueClear()) {
          specials.push({ kind: 'grandmaQueue', weight: 3.5 * (this.targetAdvancing() ? 2.2 : 1) * this.penalty('grandmaQueue') });
        }
        if (specialReady && inTicketBand && (variation === 0 || !this.complete('grandmaTrolleyWrap') || gap <= GRANDMA_TROLLEY_WRAP_MAX_GAP)
          && this.complete('grandmaTicket') && this.ticketClear()) {
          specials.push({ kind: 'grandmaTicket', weight: 3 * (targetRecovering ? 1.5 : 1) * this.penalty('grandmaTicket') });
        }
        // Trolley Wrap (#1138): the shared owned trolley thrown into a grounded
        // approach band at a standstill. A busy cart (including its returning
        // route) refuses it through the same slot; it competes by seed with the
        // existing standing specials and never starts because a returning cart
        // happens to be near the target.
        if (specialReady && targetStanding && !targetCrouching && !advancing && inTrolleyWrapBand
          && this.complete('grandmaTrolleyWrap') && trolleyReady(s, this.seat)) {
          specials.push({ kind: 'grandmaTrolleyWrap', weight: 4 * this.penalty('grandmaTrolleyWrap') });
        }
        // Umbrella Boomerang (#1141): a standing unguarded target inside the
        // outbound opening band competes by seed with the normal standing
        // specials; it never waits for a guaranteed return and keeps the trolley
        // and ordinary alternatives reachable. The shared umbrella slot stays
        // held until the release spawns the route and returns only at the catch.
        if (specialReady && targetStanding && !targetCrouching && inBoomerangBand
          && this.complete('grandmaUmbrellaBoomerang') && umbrellaReady(s, this.seat)) {
          specials.push({ kind: 'grandmaUmbrellaBoomerang', weight: 4 * this.penalty('grandmaUmbrellaBoomerang') });
        }
        if (specials.length > 0 && canStart) {
          if (me.crouch) { me.crouch = false; this.plant(dt); return; }
          const kind = this.select(specials);
          if (this.start(kind)) return;
          this.plant(dt);
          return;
        }
      } else if (targetCrouching && gap > crouchMaxReach) {
        const specials: Candidate[] = [];
        if (specialReady && inQueueBand && this.complete('grandmaQueue') && this.queueClear()) {
          specials.push({ kind: 'grandmaQueue', weight: 3.5 * this.penalty('grandmaQueue') });
        }
        if (specials.length > 0 && canStart) {
          if (me.crouch) { me.crouch = false; this.plant(dt); return; }
          const kind = this.select(specials);
          if (this.start(kind)) return;
          this.plant(dt);
          return;
        }
      }
    }
    // A recovering mistake just outside the quick standing reach is punished by
    // the committed double palm when it still reaches.
    if (targetStanding && !targetGuarding && targetRecovering && !me.crouch
      && gap > quickStandingReach && this.readySoon('grandmaDoublePalm', gap, reach.doublePalm)) {
      if (canStart && this.start('grandmaDoublePalm')) return;
      this.plant(dt);
      return;
    }
    // The standing low scuff goes under a held high guard before the crouch entry.
    if (highGuard && !me.crouch && (memory.lastKind !== 'grandmaScuff' || !canCrouch) && this.readySoon('grandmaScuff', gap, reach.scuff)) {
      if (canStart && this.start('grandmaScuff')) return;
      this.plant(dt);
      return;
    }
    const crouchPool = canCrouch ? this.crouchingCandidates(gap, highGuard) : [];
    const useCrouch = canCrouch && (highGuard || targetCrouching) && crouchPool.length > 0;
    if (useCrouch) {
      if (!me.crouch) {
        if (canStart && this.enterCrouch(dt)) return;
        this.plant(dt);
        return;
      }
      if (!canStart) { this.plant(dt); return; }
      const kind = this.select(crouchPool);
      if (this.start(kind)) return;
      this.plant(dt);
      return;
    }
    if (me.crouch) me.crouch = false;
    if (highGuard) {
      // A held standing guard blocks the mid lines: close in for the low scuff
      // or the crouching lows. With no low attack granted the standing kit
      // still answers, otherwise the seat waits or steps in on foot.
      const lowGranted = this.complete('grandmaScuff')
        || (canCrouch && GRANDMA_LOW_ATTACKS.some(kind => kind !== 'grandmaScuff' && this.complete(kind)));
      if (lowGranted) {
        if (gap > reach.scuff && this.walk(dt, p)) return;
        this.plant(dt);
        return;
      }
    }
    // Ordinary close kit: the quick palms and kicks answer inside their reach,
    // with the committed double palm as the heavy mixup; outside the quick
    // reach the seat closes in on foot unless the recovering double palm above
    // or a special already owned the step.
    const standingPool = gap <= quickStandingReach ? this.standingCandidates(gap) : [];
    if (canStart && standingPool.length > 0) {
      const kind = this.select(standingPool);
      if (this.start(kind)) return;
      this.plant(dt);
      return;
    }
    if (standingPool.length > 0) { this.plant(dt); return; }
    if (this.walk(dt, p)) return;
    this.plant(dt);
  }
}
