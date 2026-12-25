import type { VoluntaryAbility } from './abilities.ts';
import { requestMelee } from './abilities.ts';
import { characterWalkSpeed } from './character.ts';
import { RANGED_ATTACK_IDS } from './combat-data.ts';
import { lightKindOf } from './commands.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy, PolicyPath } from './cpu-policy.ts';
import type { Difficulty } from './difficulty.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { AngelikaPolicyMemory, Seat } from './types.ts';
import { advanceWorkerTravel } from './worker-motion.ts';

/**
 * The named CPU policy of the staged Angelika (#1091). It drives either CPU
 * seat through the shared gate with the complete verified grounded kit: the
 * near and far shoos through the shared Light hand alternation, the shoulder
 * bump, the standing low toe nudge, the committed rehearsal kick, and the
 * crouching palm shove, rising elbow, low slipper nudge and knockdown sweep.
 *
 * Distance and visible stance choose the attack family. A standing target
 * faces the standing kit; a crouching target or a held high guard opens the
 * crouching kit, with the standing low toe nudge going under a held high guard
 * before the crouch entry. The seat measures its walk-in on foot at the shared
 * walk speed into the closest genuine contact range of its granted kit, so
 * every move of the chosen stance is a legal alternative instead of opening
 * from one fixed edge. It uses the short palm shoos as its ordinary pressure,
 * keeps the committed heel-and-elbow heavy moves and the long rehearsal kick
 * as occasional drawn alternatives, and lifts the kick when a prior shooing
 * streak or a recovering mistake calls for a commitment. The committed
 * shoulder bump, elbow, rehearsal kick and sweep charge their own reuse pauses;
 * ordinary shoos pay the neutral gap, and a full burst, a repeatedly guarded
 * route or a third consecutive shoo leaves the longer player-actionable yield.
 * The seeded weighted draw penalizes the repeated kind and breaks long shooing
 * streaks, so openers vary across rounds and poke pressure stays occasional.
 *
 * Defense observes public cues through a visible reaction delay tuned by the
 * existing difficulty preset and deliberately skips some decided responses,
 * so reactions are readable rather than frame-perfect. The per-seat memory
 * (`Fight.angelika`) rides copies, saved moments and live replays.
 */

export const ANGELIKA_ATTACKS = [
  'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaShoulderBump', 'angelikaToeNudge', 'angelikaRehearsalKick',
  'angelikaCrouchShoo', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep',
] as const;
export type AngelikaAttack = (typeof ANGELIKA_ATTACKS)[number];
export const ANGELIKA_STANDING_ATTACKS: readonly AngelikaAttack[] = [
  'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaShoulderBump', 'angelikaToeNudge', 'angelikaRehearsalKick',
];
export const ANGELIKA_CROUCH_ATTACKS: readonly AngelikaAttack[] = [
  'angelikaCrouchShoo', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep',
];
export const ANGELIKA_LOW_ATTACKS: readonly AngelikaAttack[] = [
  'angelikaToeNudge', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep',
];
export const ANGELIKA_CROUCH_LOW_ATTACKS: readonly AngelikaAttack[] = ['angelikaCrouchSlipNudge', 'angelikaCrouchSweep'];
export const ANGELIKA_SHOO_ATTACKS: readonly AngelikaAttack[] = ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaCrouchShoo'];

export const ANGELIKA_POLICY_PATHS: readonly PolicyPath[] = [
  ['walk'], ['block'], ['crouch'],
  ['angelikaNearPalm'], ['angelikaFarBackhand'], ['angelikaShoulderBump'], ['angelikaToeNudge'], ['angelikaRehearsalKick'],
  ['crouch', 'angelikaCrouchShoo'], ['crouch', 'angelikaCrouchElbow'], ['crouch', 'angelikaCrouchSlipNudge'], ['crouch', 'angelikaCrouchSweep'],
];
export const ANGELIKA_POLICY_ABILITIES: readonly VoluntaryAbility[] = [...new Set(ANGELIKA_POLICY_PATHS.flat())];

/** Reach margin inside which a live or spent enemy action reads as a threat (the shared CPU margin). */
const THREAT_MARGIN = 60;
/** Safety margin kept inside each move's measured catalog contact reach, including its declared advance. */
export const ANGELIKA_CONTACT_SLACK = 2;

export interface AngelikaPacingProfile {
  /** Combat seconds of neutral wait after an ordinary finished action. */
  readonly neutralGap: number;
  /** Maximum accepted new offensive starts per pressure burst before the longer yield. */
  readonly burstMax: number;
  /** Combat seconds of the longer yield after a full burst, a third shoo or a repeatedly guarded route. */
  readonly burstYield: number;
  /** Consecutive blocked starts that charge the longer yield. */
  readonly guardYieldAfter: number;
  /** Combat seconds of the committed standing bump/kick and crouching elbow response window and reuse pause. */
  readonly heavyYield: number;
  /** Combat seconds of the low sweep knockdown response window and reuse pause. */
  readonly sweepYield: number;
  /** Combat seconds of public cue observation before a defensive decision matures. */
  readonly reactionDelay: number;
  /** Every Nth decided cue episode deliberately skips its defensive response. */
  readonly responseSkipEvery: number;
}

const PACING: Readonly<Record<Difficulty, AngelikaPacingProfile>> = {
  warmup: { neutralGap: 0.55, burstMax: 2, burstYield: 0.9, guardYieldAfter: 2, heavyYield: 1.5, sweepYield: 2.4, reactionDelay: 0.05, responseSkipEvery: 4 },
  street: { neutralGap: 0.32, burstMax: 2, burstYield: 0.55, guardYieldAfter: 2, heavyYield: 1, sweepYield: 1.8, reactionDelay: 0.03, responseSkipEvery: 5 },
};

export function angelikaPacing(difficulty: Difficulty): AngelikaPacingProfile {
  return PACING[difficulty];
}

/** Genuine policy reach of one move: its measured catalog reach plus declared advance, less the safety margin. */
export function angelikaReach(context: CombatContext, kind: AngelikaAttack): number {
  const move = context.moves[kind];
  const advance = move.advance?.length ? Math.max(...move.advance) : 0;
  return move.range + advance - ANGELIKA_CONTACT_SLACK;
}

/** Closest gap at which one move's active strike still overlaps the standing target's shared body half-width. */
export function angelikaMinReach(context: CombatContext, kind: AngelikaAttack): number {
  const move = context.moves[kind];
  const index = move.cels.findIndex(cel => cel.phase === 'active');
  const cel = move.cels[index];
  if (!cel || !cel.hit.length) return 0;
  const left = Math.min(...cel.hit.map(box => box.left));
  const advance = move.advance?.[Math.min(index, move.advance.length - 1)] ?? 0;
  return Math.max(0, left + advance - 65 + ANGELIKA_CONTACT_SLACK);
}

export interface AngelikaReaches {
  readonly nearPalm: number;
  readonly farBackhand: number;
  readonly shoulderBump: number;
  readonly toeNudge: number;
  readonly rehearsalKick: number;
  readonly crouchShoo: number;
  readonly crouchElbow: number;
  readonly crouchSlipNudge: number;
  readonly crouchSweep: number;
}

export function angelikaReaches(context: CombatContext): AngelikaReaches {
  return {
    nearPalm: angelikaReach(context, 'angelikaNearPalm'),
    farBackhand: angelikaReach(context, 'angelikaFarBackhand'),
    shoulderBump: angelikaReach(context, 'angelikaShoulderBump'),
    toeNudge: angelikaReach(context, 'angelikaToeNudge'),
    rehearsalKick: angelikaReach(context, 'angelikaRehearsalKick'),
    crouchShoo: angelikaReach(context, 'angelikaCrouchShoo'),
    crouchElbow: angelikaReach(context, 'angelikaCrouchElbow'),
    crouchSlipNudge: angelikaReach(context, 'angelikaCrouchSlipNudge'),
    crouchSweep: angelikaReach(context, 'angelikaCrouchSweep'),
  };
}

interface Candidate {
  readonly kind: AngelikaAttack;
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
type ThreatResponse = 'none' | 'pending' | 'guard' | 'skip';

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

function isHeavyCommitment(kind: AngelikaAttack | null): boolean {
  return kind === 'angelikaShoulderBump' || kind === 'angelikaRehearsalKick' || kind === 'angelikaCrouchElbow';
}

function isShoo(kind: AngelikaAttack | null): boolean {
  return kind !== null && ANGELIKA_SHOO_ATTACKS.includes(kind);
}

export class AngelikaBrain implements CpuPolicy {
  private readonly context: CombatContext;
  readonly seat: Seat;
  constructor(context: CombatContext, seat: Seat) { this.context = context; this.seat = seat; }

  private get memory(): AngelikaPolicyMemory { return this.context.state.angelika[this.seat]; }

  private complete(kind: AngelikaAttack): boolean {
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

  private walk(dt: number, target: { x: number }): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    if (!this.context.abilities.declares(s.match[this.seat], 'walk')) return false;
    const direction = Math.sign(target.x - me.x) || me.facing;
    const speed = characterWalkSpeed(s.match[this.seat], this.context.fighters);
    if (!direction || !(speed > 0)) return false;
    return this.context.abilities.request(s, this.seat, 'walk', () => {
      this.context.fighter(slot).motion.move(direction * speed, dt);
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

  /**
   * Observes a public incoming cue on the fight clock: a distinct execution
   * opens a fresh episode, its decision matures after the difficulty's reaction
   * delay, and every Nth decided cue deliberately skips its response so the
   * defense stays readable instead of frame-perfect. The episode and its
   * pending decision ride the per-seat policy memory.
   */
  private observeThreat(threat: IncomingThreat | null, pacing: AngelikaPacingProfile): ThreatResponse {
    const s = this.context.state, memory = this.memory;
    if (!threat) {
      memory.threatExec = 0;
      memory.threatLevel = null;
      memory.threatSince = 0;
      memory.threatDecided = false;
      memory.threatRespond = false;
      return 'none';
    }
    const action = s[seatSlot[opponentSeat(this.seat)]].action;
    const exec = action?.exec ?? 0;
    if (memory.threatExec !== exec || memory.threatLevel !== threat.level) {
      memory.threatExec = exec;
      memory.threatLevel = threat.level;
      memory.threatSince = s.time;
      memory.threatDecided = false;
      memory.threatRespond = false;
    }
    if (!memory.threatDecided) {
      if (s.time - memory.threatSince < pacing.reactionDelay) return 'pending';
      memory.threatDecided = true;
      memory.cueDecisions += 1;
      memory.threatRespond = memory.cueDecisions % pacing.responseSkipEvery !== 0;
      return memory.threatRespond ? 'guard' : 'skip';
    }
    return memory.threatRespond ? 'guard' : 'skip';
  }

  private readySoon(kind: AngelikaAttack, gap: number, reach: number): boolean {
    if (!this.complete(kind) || gap > reach || gap < angelikaMinReach(this.context, kind)) return false;
    if (isHeavyCommitment(kind) && this.memory.heavyPause > 0) return false;
    if (kind === 'angelikaCrouchSweep' && this.memory.sweepPause > 0) return false;
    return true;
  }

  private penalty(kind: AngelikaAttack): number {
    return kind === this.memory.lastKind ? 0.35 : 1;
  }

  /** After three consecutive shoos the next legal choice prefers a real kick or heavy over another poke. */
  private breakPoke(candidates: readonly Candidate[]): Candidate[] {
    if (this.memory.shooStreak < 3) return [...candidates];
    const other = candidates.filter(candidate => !isShoo(candidate.kind));
    return other.length > 0 ? other : [...candidates];
  }

  private standingCandidates(gap: number, targetRecovering: boolean): Candidate[] {
    const rt = seatRuntime(this.context.state, this.seat), reach = angelikaReaches(this.context);
    const out: Candidate[] = [];
    const light = lightKindOf(rt.lightHand, false, false, false, false, 'both') as AngelikaAttack;
    const near = light === 'angelikaNearPalm';
    const handReach = near ? reach.nearPalm : reach.farBackhand;
    const shooWeight = this.memory.shooStreak >= 2 ? 0.7 : 1;
    const kickBoost = this.memory.shooStreak >= 2 || targetRecovering ? 1.9 : 1;
    if (this.readySoon(light, gap, handReach)) {
      const base = near ? 6 : 5;
      out.push({ kind: light, weight: base * shooWeight * this.penalty(light) });
    }
    if (this.readySoon('angelikaToeNudge', gap, reach.toeNudge)) {
      const base = 3.2 * (gap > reach.shoulderBump ? 1.2 : 1) * (this.memory.shooStreak >= 2 ? 1.3 : 1);
      out.push({ kind: 'angelikaToeNudge', weight: base * this.penalty('angelikaToeNudge') });
    }
    if (this.readySoon('angelikaShoulderBump', gap, reach.shoulderBump)) {
      const base = 2.8 * (gap <= reach.toeNudge ? 1.2 : 1) * (this.memory.shooStreak >= 2 ? 1.3 : 1);
      out.push({ kind: 'angelikaShoulderBump', weight: base * this.penalty('angelikaShoulderBump') });
    }
    if (this.readySoon('angelikaRehearsalKick', gap, reach.rehearsalKick)) {
      const base = (targetRecovering ? 4.5 : 2.4) * (gap > handReach ? 1.5 : 1) * kickBoost;
      out.push({ kind: 'angelikaRehearsalKick', weight: base * this.penalty('angelikaRehearsalKick') });
    }
    return this.breakPoke(out);
  }

  private crouchingCandidates(gap: number, highGuard: boolean, targetRecovering: boolean): Candidate[] {
    const reach = angelikaReaches(this.context);
    const all: Candidate[] = [];
    const shooWeight = this.memory.shooStreak >= 2 ? 0.7 : 1;
    const kickBoost = this.memory.shooStreak >= 2 || targetRecovering ? 1.9 : 1;
    const push = (kind: AngelikaAttack, limit: number, base: number): void => {
      if (this.readySoon(kind, gap, limit)) all.push({ kind, weight: base * this.penalty(kind) });
    };
    push('angelikaCrouchShoo', reach.crouchShoo, 5 * shooWeight);
    push('angelikaCrouchElbow', reach.crouchElbow, 2.8 * kickBoost * (gap <= 155 ? 1.4 : 1));
    push('angelikaCrouchSlipNudge', reach.crouchSlipNudge, 3.2 * (gap > reach.crouchSweep ? 1.3 : 1) * (this.memory.shooStreak >= 2 ? 1.2 : 1));
    push('angelikaCrouchSweep', reach.crouchSweep, 2.3 * (targetRecovering ? 1.6 : 1) * (gap > reach.crouchElbow ? 1.4 : 1) * (this.memory.shooStreak >= 2 ? 1.3 : 1));
    const pool = this.breakPoke(all);
    if (!highGuard) return pool;
    const low = pool.filter(candidate => this.context.moves[candidate.kind].level === 'low');
    if (low.length) return low;
    // A held high guard owns the low-level mixup: when the low moves are not
    // granted at all the crouching mid kit stays the fallback; when they are
    // granted but merely out of reach or spent the policy closes in or waits.
    const grantedLow = ANGELIKA_CROUCH_LOW_ATTACKS.some(kind => this.complete(kind));
    return grantedLow ? [] : pool;
  }

  private select(candidates: readonly Candidate[]): AngelikaAttack {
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

  /** Starts one chosen grounded normal through the shared gate and records its execution. */
  private start(kind: AngelikaAttack): boolean {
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
    const pacing = angelikaPacing(s.difficulty), kind = memory.lastKind;
    const outcome = memory.lastResult ?? 'whiff';
    if (outcome === 'block') memory.guardedStreak += 1;
    else memory.guardedStreak = 0;
    const shoo = isShoo(kind);
    if (shoo) memory.shooStreak += 1;
    else memory.shooStreak = 0;
    const heavy = isHeavyCommitment(kind), sweep = kind === 'angelikaCrouchSweep';
    if (heavy) memory.heavyPause = Math.max(memory.heavyPause, pacing.heavyYield);
    if (sweep) memory.sweepPause = Math.max(memory.sweepPause, pacing.sweepYield);
    if (heavy || sweep) {
      memory.attackPause = sweep ? pacing.sweepYield : pacing.heavyYield;
      memory.burstUsed = 0;
    } else {
      const yielded = memory.burstUsed >= pacing.burstMax
        || memory.guardedStreak >= pacing.guardYieldAfter
        || (shoo && memory.shooStreak >= 2);
      memory.attackPause = yielded ? pacing.burstYield : pacing.neutralGap;
      if (yielded) memory.burstUsed = 0;
    }
    memory.liveExec = 0;
    memory.lastResult = outcome;
    return true;
  }

  step(dt: number): void {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], p = s[seatSlot[opponentSeat(this.seat)]];
    const rt = seatRuntime(s, this.seat), memory = this.memory, pacing = angelikaPacing(s.difficulty);
    rt.linkDelay = Math.max(0, rt.linkDelay - dt);
    memory.heavyPause = Math.max(0, memory.heavyPause - dt);
    memory.sweepPause = Math.max(0, memory.sweepPause - dt);
    if (me.reaction !== 'guard' || me.stun <= 0) me.blocking = false;
    const threat = s.phase === 'fighting' ? incomingThreat(this.context, this.seat) : null;
    const response = this.observeThreat(threat, pacing);
    const charged = this.observeAction();
    if (me.action) {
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
    if (threat) {
      if (response === 'pending') { this.plant(dt); return; }
      if (response === 'guard' && this.guard(threat.level)) { this.plant(dt); return; }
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
    const targetAction = p.action;
    const targetRecovering = !!targetAction
      && targetAction.time > this.context.moves[targetAction.kind].windup + this.context.moves[targetAction.kind].active + 1e-9;
    const canStart = memory.attackPause <= 0 || targetRecovering;
    const granted = this.context.abilities.granted(s.match[this.seat]);
    const canCrouch = granted.includes('crouch') && ANGELIKA_CROUCH_ATTACKS.some(kind => granted.includes(kind));
    const reach = angelikaReaches(this.context);
    const reachOf = (kind: AngelikaAttack): number => kind === 'angelikaNearPalm' ? reach.nearPalm
      : kind === 'angelikaFarBackhand' ? reach.farBackhand
      : kind === 'angelikaShoulderBump' ? reach.shoulderBump
      : kind === 'angelikaToeNudge' ? reach.toeNudge
      : kind === 'angelikaRehearsalKick' ? reach.rehearsalKick
      : kind === 'angelikaCrouchShoo' ? reach.crouchShoo
      : kind === 'angelikaCrouchElbow' ? reach.crouchElbow
      : kind === 'angelikaCrouchSlipNudge' ? reach.crouchSlipNudge
      : reach.crouchSweep;
    const canWalk = this.context.abilities.declares(s.match[this.seat], 'walk');
    const crouchGranted = ANGELIKA_CROUCH_ATTACKS.filter(kind => granted.includes(kind));
    const crouchMeasure = canCrouch && crouchGranted.length > 0
      ? Math.min(...crouchGranted.map(kind => reachOf(kind)))
      : 0;
    const crouchLowGranted = ANGELIKA_CROUCH_LOW_ATTACKS.filter(kind => granted.includes(kind));
    const hasCrouchLow = canCrouch && crouchLowGranted.length > 0;
    const crouchLowReach = hasCrouchLow ? Math.max(...crouchLowGranted.map(kind => reachOf(kind))) : 0;
    const crouchPool = canCrouch ? this.crouchingCandidates(gap, highGuard, targetRecovering) : [];
    if (highGuard) {
      // The standing low toe nudge goes under a held high guard first; after a
      // toe nudge the crouching low kit takes the next guarded answer, so the
      // mixup alternates instead of repeating one poke frame after frame.
      const toeAvailable = !me.crouch && this.readySoon('angelikaToeNudge', gap, reach.toeNudge);
      if (toeAvailable && (!hasCrouchLow || memory.lastKind !== 'angelikaToeNudge')) {
        if (canStart && this.start('angelikaToeNudge')) return;
        this.plant(dt);
        return;
      }
      if (hasCrouchLow) {
        if (gap > crouchLowReach) {
          if (me.crouch) me.crouch = false;
          if (this.walk(dt, p)) return;
        } else if (crouchPool.length > 0) {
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
        } else if (toeAvailable) {
          if (canStart && this.start('angelikaToeNudge')) return;
        }
        this.plant(dt);
        return;
      }
      if (toeAvailable) {
        if (canStart && this.start('angelikaToeNudge')) return;
        this.plant(dt);
        return;
      }
    }
    if (canCrouch && canWalk && targetCrouching && !highGuard && gap > crouchMeasure
      && !targetRecovering && memory.shooStreak < 2) {
      if (me.crouch) me.crouch = false;
      if (this.walk(dt, p)) return;
    }
    if (canCrouch && !highGuard && targetCrouching && crouchPool.length > 0) {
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
    if (canCrouch && targetCrouching) {
      // The crouching kit's own measure: walk or wait inside its closest granted
      // reach before releasing the stance instead of settling for an outer poke.
      if (gap > crouchMeasure && this.walk(dt, p)) return;
      this.plant(dt);
      return;
    }
    const standingGranted = ANGELIKA_STANDING_ATTACKS.filter(kind => granted.includes(kind));
    const standingMeasure = standingGranted.length > 0
      ? Math.min(...standingGranted.map(kind => reachOf(kind)))
      : 0;
    if (canWalk && gap > standingMeasure && !targetRecovering && memory.shooStreak < 2) {
      if (this.walk(dt, p)) return;
    }
    const standingPool = this.standingCandidates(gap, targetRecovering);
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
