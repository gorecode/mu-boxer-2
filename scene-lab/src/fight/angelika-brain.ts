import type { VoluntaryAbility } from './abilities.ts';
import { requestMelee } from './abilities.ts';
import { characterWalkSpeed } from './character.ts';
import { RANGED_ATTACK_IDS } from './combat-data.ts';
import { lightKindOf } from './commands.ts';
import { answerPressure, resetDistance } from './cpu-tactics.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy, PolicyPath } from './cpu-policy.ts';
import type { Difficulty } from './difficulty.ts';
import { fighterGeometry, overlaps } from './geometry.ts';
import { actionDeadline, type Attack } from './moves.ts';
import { START_AGAIN_CONTACT_ADVANCE, START_AGAIN_MAX_GAP, START_AGAIN_MIN_GAP } from './angelika-start-again.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { AngelikaPolicyMemory, Fighter, Seat } from './types.ts';
import { advanceWorkerTravel } from './worker-motion.ts';
import { BACK_TO_MARK_BODY_GAP } from './angelika-back-to-mark.ts';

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
 * so reactions are readable rather than frame-perfect. Against a visible
 * crouching launcher family she derives standing guard, a fast windup counter or
 * measured foot spacing from her own guard reserve and live contact geometry,
 * and punishes only non-hit launcher recovery a granted normal genuinely reaches
 * and outlasts; Warmup skips some launcher reads into a fallback step back and
 * keeps longer pauses between answers. The per-seat memory (`Fight.angelika`)
 * rides copies, saved moments and live replays.
 */

export const ANGELIKA_ATTACKS = [
  'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaShoulderBump', 'angelikaToeNudge', 'angelikaRehearsalKick',
  'angelikaCrouchShoo', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep',
  'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance',
] as const;
/** The standing Starlight Entrance special (#1184); it never joins the ordinary weighted pools. */
export const ANGELIKA_SPECIAL_ATTACKS: readonly AngelikaAttack[] = ['angelikaStarlight'];
export type AngelikaAttack = (typeof ANGELIKA_ATTACKS)[number];
export const ANGELIKA_STANDING_ATTACKS: readonly AngelikaAttack[] = [
  'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaShoulderBump', 'angelikaToeNudge', 'angelikaRehearsalKick',
  'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance',
];
export const ANGELIKA_CROUCH_ATTACKS: readonly AngelikaAttack[] = [
  'angelikaCrouchShoo', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep',
];
export const ANGELIKA_LOW_ATTACKS: readonly AngelikaAttack[] = [
  'angelikaToeNudge', 'angelikaCrouchSlipNudge', 'angelikaCrouchSweep',
];
export const ANGELIKA_CROUCH_LOW_ATTACKS: readonly AngelikaAttack[] = ['angelikaCrouchSlipNudge', 'angelikaCrouchSweep'];
export const ANGELIKA_SHOO_ATTACKS: readonly AngelikaAttack[] = ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaCrouchShoo'];
export type AngelikaChoice = AngelikaAttack | 'angelikaHotSet';
/** Medium-range Hot Set corridor: standing opponent closing or recovering; closer prefers normals, farther walks in. */
export const ANGELIKA_HOT_SET_MIN_GAP = 420;
export const ANGELIKA_HOT_SET_MAX_GAP = 780;

export const ANGELIKA_POLICY_PATHS: readonly PolicyPath[] = [
  ['walk'], ['block'], ['crouch'],
  ['angelikaNearPalm'], ['angelikaFarBackhand'], ['angelikaShoulderBump'], ['angelikaToeNudge'], ['angelikaRehearsalKick'], ['angelikaHotSet'],
  ['crouch', 'angelikaCrouchShoo'], ['crouch', 'angelikaCrouchElbow'], ['crouch', 'angelikaCrouchSlipNudge'], ['crouch', 'angelikaCrouchSweep'],
  ['angelikaBackToMark'], ['angelikaStartAgain'], ['angelikaStarlight'], ['angelikaOverheadCrack'], ['angelikaLashBackhand'], ['angelikaLastDance'],
];
export const ANGELIKA_POLICY_ABILITIES: readonly VoluntaryAbility[] = [...new Set(ANGELIKA_POLICY_PATHS.flat())];

/** Reach margin inside which a live or spent enemy action reads as a threat (the shared CPU margin). */
const THREAT_MARGIN = 60;
/** Safety margin kept inside each move's measured catalog contact reach, including its declared advance. */
export const ANGELIKA_CONTACT_SLACK = 2;
/** Torso-line policy start band of Lash Backhand (#1186): inside its measured contact band and below the Overhead Crack's tip band. */
export const BACKHAND_TORSO_POLICY_MIN_GAP = 352;
export const BACKHAND_TORSO_POLICY_MAX_GAP = 470;
/** Ankle-band corridor the policy offers Last Dance from: inside its measured ankle catch band with margin from the inner body edge. */
export const LAST_DANCE_POLICY_MIN_GAP = 310;
export const LAST_DANCE_POLICY_MAX_GAP = 420;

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
  /** Guard-meter reserve at or above which a live launcher meets the standing block instead of a counter or retreat. */
  readonly guardReserve: number;
  /** Combat seconds before a failed Hot Set fan may be tried again. */
  readonly hotSetCooldown: number;
  /** Combat seconds the policy yields to ordinary movement, guard and normals after a Hot Set turn. */
  readonly hotSetYield: number;
  /** Consecutive non-hit Hot Set volleys after which the policy abandons the fan for ordinary tools. */
  readonly hotSetDefeatLimit: number;
  /** Observed seconds of sustained held guard at catchable distance before the first Back to Your Mark opportunity. */
  readonly markGuardRead: number;
  /** Extra observed guard seconds each completed Back to Your Mark attempt asks for. */
  readonly markGuardGrowth: number;
  /** Combat seconds between Back to Your Mark opportunities. */
  readonly markPause: number;
  /** Observed calm standing seconds inside ankle range before the Last Dance cast (#1188). */
  readonly lastDanceRead: number;
  /** Seconds between Last Dance opportunities; longer on Warmup so the cast leaves wider response intervals. */
  readonly lastDancePause: number;
  /** Seconds before the policy may offer Take It from the Top again (#1179). */
  readonly startAgainCooldown: number;
  /** Post-special player response window after a clean palm hit. */
  readonly startAgainYield: number;
  /** Larger post-special player response window after a blocked or whiffed palm. */
  readonly startAgainBlockYield: number;
  /** Observed short-range rush episodes required inside the observation window. */
  readonly startAgainRushes: number;
  /** Observed continuous closing-walk seconds for a credible Street approach pattern (Warmup never uses approach alone). */
  readonly startAgainApproach: number;
  /** Lull seconds closing one observed rush episode before a new rush can count. */
  readonly rushRelease: number;
  /** Window seconds during which observed rush episodes stay countable. */
  readonly startAgainWindow: number;
  /** Combat seconds between two Starlight Entrance opportunities (#1184); Warmup leaves room to learn the tell. */
  readonly starlightYield: number;
}

const PACING: Readonly<Record<Difficulty, AngelikaPacingProfile>> = {
  warmup: { neutralGap: 0.55, burstMax: 2, burstYield: 0.9, guardYieldAfter: 2, heavyYield: 1.5, sweepYield: 2.4, reactionDelay: 0.05, responseSkipEvery: 4, guardReserve: 68, hotSetCooldown: 2.2, hotSetYield: 1.1, hotSetDefeatLimit: 2, markGuardRead: 1.2, markGuardGrowth: 0.6, markPause: 6, lastDanceRead: 0.85, lastDancePause: 6, startAgainCooldown: 5, startAgainYield: 0.6, startAgainBlockYield: 0.85, startAgainRushes: 3, startAgainApproach: 1.2, rushRelease: 0.5, startAgainWindow: 4.5, starlightYield: 6 },
  street: { neutralGap: 0.32, burstMax: 2, burstYield: 0.55, guardYieldAfter: 2, heavyYield: 1, sweepYield: 1.8, reactionDelay: 0.03, responseSkipEvery: 5, guardReserve: 56, hotSetCooldown: 1.3, hotSetYield: 0.65, hotSetDefeatLimit: 3, markGuardRead: 0.8, markGuardGrowth: 0.5, markPause: 3.5, lastDanceRead: 0.45, lastDancePause: 3.5, startAgainCooldown: 2.8, startAgainYield: 0.32, startAgainBlockYield: 0.5, startAgainRushes: 2, startAgainApproach: 0.55, rushRelease: 0.38, startAgainWindow: 3.6, starlightYield: 3.5 },
};

/** Safety margin a counter strike's windup must beat inside the live launcher windup. */
const COUNTER_TIME_SLACK = 0.04;
/** Safety margin a recovery punish's windup must beat inside the opponent's remaining uncancellable recovery. */
const PUNISH_TIME_SLACK = 0.05;

export function angelikaPacing(difficulty: Difficulty): AngelikaPacingProfile {
  return PACING[difficulty];
}

/** Genuine policy reach of one move: its measured catalog reach plus declared advance, less the safety margin. */
export function angelikaReach(context: CombatContext, kind: AngelikaAttack): number {
  const move = context.moves[kind];
  const advance = kind === 'angelikaStartAgain'
    ? START_AGAIN_CONTACT_ADVANCE
    : move.advance?.length ? Math.max(...move.advance) : 0;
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
  readonly starlight: number;
  readonly overheadCrack: number;
  readonly lashBackhand: number;
  readonly lastDance: number;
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
    starlight: angelikaReach(context, 'angelikaStarlight'),
    overheadCrack: angelikaReach(context, 'angelikaOverheadCrack'),
    lashBackhand: angelikaReach(context, 'angelikaLashBackhand'),
    lastDance: angelikaReach(context, 'angelikaLastDance'),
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
  return kind === 'angelikaShoulderBump' || kind === 'angelikaRehearsalKick' || kind === 'angelikaCrouchElbow'
    || kind === 'angelikaOverheadCrack' || kind === 'angelikaLashBackhand' || kind === 'angelikaLastDance';
}

function isShoo(kind: AngelikaAttack | null): boolean {
  return kind !== null && ANGELIKA_SHOO_ATTACKS.includes(kind);
}

/**
 * Outer center-to-center distance at which the Back to Your Mark catch zone
 * still overlaps the opponent's defensive hurt envelope, measured against the
 * real catch boxes of the registered active cel.
 */
export function angelikaMarkCatchGap(context: CombatContext, seat: Seat): number {
  const s = context.state, me = s[seatSlot[seat]], p = s[seatSlot[opponentSeat(seat)]];
  const move = context.moves.angelikaBackToMark;
  if (!move) return 0;
  const cel = move.cels[move.cels.findIndex(entry => entry.phase === 'active')];
  if (!cel || !cel.hit.length) return 0;
  const hurt = defenseHurt(context, opponentSeat(seat));
  const hurtRelL = hurt.map(box => box.left - p.x), hurtRelR = hurt.map(box => box.right - p.x);
  const side = Math.sign(p.x - me.x) || 1;
  const hitsL: number[] = [], hitsR: number[] = [], hitsB: number[] = [], hitsT: number[] = [];
  for (const box of cel.hit) {
    hitsL.push(me.facing === 1 ? box.left : -box.right);
    hitsR.push(me.facing === 1 ? box.right : -box.left);
    hitsB.push(box.bottom);
    hitsT.push(box.top);
  }
  let edge = 0;
  for (let g = BACK_TO_MARK_BODY_GAP; g <= 420; g += 2) {
    const offset = side * g;
    for (let h = 0; h < hurt.length; h++) {
      const hLeft = offset + hurtRelL[h]!, hRight = offset + hurtRelR[h]!;
      for (let b = 0; b < hitsL.length; b++) {
        if (hitsL[b]! <= hRight && hitsR[b]! >= hLeft && hitsB[b]! <= hurt[h]!.top && hitsT[b]! >= hurt[h]!.bottom) {
          if (g > edge) edge = g;
          break;
        }
      }
    }
  }
  return edge;
}

/** A grounded launch strike with upward lift (the crouching uppercut family). */
function isLauncherMove(move: { readonly reaction: string; readonly lift: number; readonly level: string } | undefined): boolean {
  return !!move && move.reaction === 'launch' && move.lift > 0 && move.level !== 'low';
}

interface LauncherCue {
  readonly level: IncomingThreat['level'];
  readonly damage: number;
  /** Combat seconds left before the launcher's first active frame. */
  readonly windupLeft: number;
}

/** Defensive hurt envelope: the union of her live pose and her neutral standing envelope, so walk-cycle frames never hide a threat. */
function defenseHurt(context: CombatContext, seat: Seat) {
  const s = context.state, me = s[seatSlot[seat]];
  const stand: Fighter = { ...me, crouch: false, blocking: false, action: null, reaction: null, y: 0 };
  return [
    ...fighterGeometry(me, s.match[seat] === 'worker', context.moves, s.match[seat], context.fighters).hurt,
    ...fighterGeometry(stand, s.match[seat] === 'worker', context.moves, s.match[seat], context.fighters).hurt,
  ];
}

/** A live visible launcher in windup or active facing this seat within its real reach band and a small margin. */
function liveLauncherCue(context: CombatContext, seat: Seat): LauncherCue | null {
  const s = context.state, me = s[seatSlot[seat]], p = s[seatSlot[opponentSeat(seat)]], action = p.action;
  if (!action || me.hp <= 0 || p.hp <= 0 || RANGED_ATTACK_IDS.includes(action.kind)) return null;
  const move = context.moves[action.kind];
  if (!isLauncherMove(move)) return null;
  if (action.time > move.windup + move.active + 1e-9) return null;
  if (action.connected && !move.strikes && action.kind !== 'spin') return null;
  if ((me.x - p.x) * p.facing <= 0) return null;
  // Observe a visible launcher swing from the first windup frame across its real
  // reach band (plus a small margin), not only once it already overlaps a
  // momentary walk pose — otherwise she walks into an outer windup unseen.
  const reachLimit = launcherEdgeGap(context, seat, action.kind) + 20;
  if (Math.abs(p.x - me.x) > reachLimit) return null;
  return { level: move.level, damage: move.damage, windupLeft: Math.max(0, move.windup - action.time) };
}

/** Remaining combat seconds of an opponent's non-hit launcher recovery that cannot cancel into another start. */
function uncancellableLauncherRecovery(context: CombatContext, seat: Seat): { windup: number; remaining: number } | null {
  const s = context.state, p = s[seatSlot[opponentSeat(seat)]], action = p.action;
  if (!action || action.result === 'hit') return null;
  const move = context.moves[action.kind];
  if (!isLauncherMove(move)) return null;
  if (action.time <= move.windup + move.active + 1e-9) return null;
  const remaining = actionDeadline(move, action.result) - action.time;
  return remaining > 0 ? { windup: move.windup, remaining } : null;
}

/**
 * Outer center-to-center distance at which a launcher kind's active strike zones
 * still overlap this seat's defensive hurt envelope. Measured by placing that
 * envelope at candidate gaps along the facing direction against the real hit boxes.
 */
function launcherEdgeGap(context: CombatContext, seat: Seat, kind: Attack): number {
  const s = context.state, me = s[seatSlot[seat]], p = s[seatSlot[opponentSeat(seat)]];
  const move = context.moves[kind];
  if (!move) return 0;
  const hurt = defenseHurt(context, seat);
  const hurtRelL = hurt.map(box => box.left - me.x), hurtRelR = hurt.map(box => box.right - me.x);
  const side = Math.sign(me.x - p.x) || 1;
  const hitsL: number[] = [], hitsR: number[] = [], hitsB: number[] = [], hitsT: number[] = [];
  for (const cel of move.cels) {
    if (cel.phase !== 'active') continue;
    for (const box of cel.hit) {
      hitsL.push(p.facing === 1 ? box.left : -box.right);
      hitsR.push(p.facing === 1 ? box.right : -box.left);
      hitsB.push(p.y + box.bottom);
      hitsT.push(p.y + box.top);
    }
  }
  let edge = 0;
  for (let g = 130; g <= 650; g += 2) {
    const offset = side * g;
    for (let h = 0; h < hurt.length; h++) {
      const hLeft = offset + hurtRelL[h]!, hRight = offset + hurtRelR[h]!;
      const hBottom = hurt[h]!.bottom, hTop = hurt[h]!.top;
      for (let b = 0; b < hitsL.length; b++) {
        if (hitsL[b]! <= hRight && hitsR[b]! >= hLeft && hitsB[b]! <= hTop && hitsT[b]! >= hBottom) {
          if (g > edge) edge = g;
          break;
        }
      }
    }
  }
  return edge;
}

/** Widest real launcher reach owned by the opponent against this seat's defensive envelope (0 when none is owned). */
function opponentLauncherEdge(context: CombatContext, seat: Seat): number {
  const s = context.state, granted = context.abilities.granted(s.match[opponentSeat(seat)]);
  let edge = 0;
  for (const ability of granted) {
    if (!(ability in context.moves)) continue;
    const kind = ability as Attack;
    if (!isLauncherMove(context.moves[kind])) continue;
    edge = Math.max(edge, launcherEdgeGap(context, seat, kind));
  }
  return edge;
}

export class AngelikaBrain implements CpuPolicy {
  private readonly context: CombatContext;
  readonly seat: Seat;
  constructor(context: CombatContext, seat: Seat) { this.context = context; this.seat = seat; }

  private get memory(): AngelikaPolicyMemory { return this.context.state.angelika[this.seat]; }

  private complete(kind: AngelikaChoice): boolean {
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

  /** Whether the opposing upper line is visibly open: grounded, standing and not guarding. */
  private upperLineClosed(): boolean {
    const p = this.context.state[seatSlot[opponentSeat(this.seat)]];
    return p.crouch || p.blocking || p.y !== 0 || p.invulnerable > 0 || p.reaction === 'down' || p.reaction === 'getup';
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
    // The Overhead Crack (#1185) answers a visible upper-line opening at the
    // spacing its authored tip region reaches: a standing target whose guard is
    // not raised. It is a committed heavy, so the shared heavy reuse pause and
    // the ordinary decision cooldowns still gate it on both difficulties.
    if (this.readySoon('angelikaOverheadCrack', gap, reach.overheadCrack) && !this.upperLineClosed()) {
      const base = 2.6 * (this.memory.shooStreak >= 2 ? 1.3 : 1);
      out.push({ kind: 'angelikaOverheadCrack', weight: base * this.penalty('angelikaOverheadCrack') });
    }
    if (this.readySoon('angelikaRehearsalKick', gap, reach.rehearsalKick)) {
      const base = (targetRecovering ? 4.5 : 2.4) * (gap > handReach ? 1.5 : 1) * kickBoost;
      out.push({ kind: 'angelikaRehearsalKick', weight: base * this.penalty('angelikaRehearsalKick') });
    }
    // Starlight Entrance (#1184) is an occasional standing alternative with its own
    // reuse pause: Warmup draws it less often so the lapel-grip tell stays readable,
    // Street may spend it as an established opening.
    // The flash is an outer-band answer: the close standing field keeps its own
    // ordinary openers, and the special answers where only the long kick reaches.
    if (this.memory.starlightPause <= 0 && gap > reach.nearPalm
      && this.readySoon('angelikaStarlight', gap, reach.starlight)) {
      const base = this.context.state.difficulty === 'street' ? 2.4 : 1.1;
      out.push({ kind: 'angelikaStarlight', weight: base * this.penalty('angelikaStarlight') });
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
  private start(kind: AngelikaChoice): boolean {
    if (!requestMelee(this.context, this.seat, kind)) return false;
    const action = this.context.state[seatSlot[this.seat]].action, memory = this.memory;
    memory.lastKind = kind;
    memory.lastResult = null;
    memory.liveExec = action?.exec ?? 0;
    memory.burstUsed += 1;
    if (kind === 'angelikaStarlight') {
      memory.starlightPause = angelikaPacing(this.context.state.difficulty).starlightYield;
      memory.starlightUses += 1;
    }
    return true;
  }

  /** Aligns the stance through the shared crouch request and then starts the chosen normal through the melee gate. */
  private startInStance(kind: AngelikaAttack, stanceCrouch: boolean): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]];
    if (me.crouch !== stanceCrouch
      && !this.context.abilities.request(s, this.seat, 'crouch', () => { me.crouch = stanceCrouch; })) return false;
    return this.start(kind);
  }

  /**
   * Exact contact check on the move's first active contact step against the
   * opponent's hurt envelope projected to that same instant: both action clocks
   * advance together outside hitstop, so a launcher pose whose hurt envelope
   * retracts (or extends its fist only once it is already active) never fools
   * the reach check into an unreachable poke or a late trade.
   */
  private probeReaches(kind: AngelikaAttack, stanceCrouch: boolean): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    const move = this.context.moves[kind];
    if (!move || (move.advance && move.advance.some(value => value !== 0))) return false;
    const time = move.windup + 1 / 240;
    const pMove = p.action ? this.context.moves[p.action.kind] : null;
    const futureTime = p.action ? p.action.time + time : 0;
    const pDeadline = p.action && pMove ? actionDeadline(pMove, p.action.result) : Infinity;
    const stillActing = !!p.action && futureTime < pDeadline - 1e-9;
    const target = { ...p, action: stillActing && p.action ? { ...p.action, time: futureTime } : null };
    const targetHurt = fighterGeometry(target as Fighter, s.match[opponentSeat(this.seat)] === 'worker', this.context.moves, s.match[opponentSeat(this.seat)], this.context.fighters).hurt;
    const probe = { ...me, crouch: stanceCrouch, blocking: false, action: { kind, time, connected: false, exec: 0, chain: 0 } } as Fighter;
    const hit = fighterGeometry(probe, s.match[this.seat] === 'worker', this.context.moves, s.match[this.seat], this.context.fighters).hit;
    return hit.some(box => targetHurt.some(part => overlaps(box, part)));
  }

  private crouchSwitchAllowed(stanceCrouch: boolean): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]];
    return me.crouch === stanceCrouch || this.context.abilities.allows(s, this.seat, 'crouch');
  }

  /** Steps away from the opponent on foot through the shared walk gate. */
  private walkAway(dt: number): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], p = s[seatSlot[opponentSeat(this.seat)]], abilities = this.context.abilities;
    if (!abilities.declares(s.match[this.seat], 'walk')) return false;
    if (me.crouch) me.crouch = false;
    const away = Math.sign(me.x - p.x) || -me.facing;
    const speed = characterWalkSpeed(s.match[this.seat], this.context.fighters);
    return speed > 0 && abilities.request(s, this.seat, 'walk', () => { this.context.fighter(slot).motion.move(away * speed, dt); });
  }

  /**
   * Answers a matured live launcher from her own guard reserve and real reach:
   * a healthy guard takes the standing block, a lower guard prefers a fast counter
   * poke that genuinely reaches before the launcher turns active, and when no
   * counter fits she still absorbs one block her meter can survive or steps back
   * on foot rather than walking into the launcher.
   */
  private answerLauncher(cue: LauncherCue, dt: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]];
    const pacing = angelikaPacing(s.difficulty);
    if (me.guard >= pacing.guardReserve && this.guard(cue.level)) { this.plant(dt); return true; }
    if (this.counterLauncher(cue, dt)) return true;
    if (me.guard > cue.damage + 14 && this.guard(cue.level)) { this.plant(dt); return true; }
    if (this.walkAway(dt)) return true;
    this.plant(dt);
    return true;
  }

  /** A fast granted counter poke that genuinely reaches the target hurt before the launcher turns active. */
  private counterLauncher(cue: LauncherCue, dt: number): boolean {
    const me = this.context.state[seatSlot[this.seat]], p = this.context.state[seatSlot[opponentSeat(this.seat)]];
    const counterKinds: AngelikaAttack[] = p.crouch
      ? ['angelikaToeNudge', 'angelikaCrouchShoo']
      : ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaCrouchShoo'];
    const counters: Candidate[] = [];
    const stanceOf = (kind: AngelikaAttack): boolean => (ANGELIKA_CROUCH_ATTACKS as readonly string[]).includes(kind);
    for (const kind of counterKinds) {
      const stanceCrouch = stanceOf(kind);
      if (!this.complete(kind) || !this.crouchSwitchAllowed(stanceCrouch)) continue;
      if (this.context.moves[kind].windup + COUNTER_TIME_SLACK > cue.windupLeft) continue;
      if (!this.probeReaches(kind, stanceCrouch)) continue;
      const base = kind === 'angelikaCrouchShoo' ? (me.crouch ? 3.5 : 2) : (me.crouch ? 2.5 : 3.5);
      counters.push({ kind, weight: base });
    }
    if (counters.length === 0) return false;
    const kind = this.select(counters);
    if (!this.startInStance(kind, stanceOf(kind))) this.plant(dt);
    return true;
  }

  /**
   * Punishes a launcher stuck in non-hit recovery only with a granted normal that
   * both overlaps the live target hurt envelope and begins its active window
   * before the uncancellable recovery ends. When no such answer exists she holds
   * position instead of throwing an unreachable poke into the next launcher.
   */
  private punishLauncherRecovery(recovery: { windup: number; remaining: number }, dt: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], memory = this.memory;
    // Warmup keeps her neutral/burst response pause even across the opponent's
    // recovery, leaving a longer readable window between her answers.
    if (s.difficulty === 'warmup' && memory.attackPause > 0) { this.plant(dt); return true; }
    const pool: Candidate[] = [];
    const offer = (kind: AngelikaAttack, base: number, ready = true): void => {
      if (!ready || !this.complete(kind)) return;
      const own = this.context.moves[kind];
      const stanceCrouch = (ANGELIKA_CROUCH_ATTACKS as readonly string[]).includes(kind);
      if (own.windup + PUNISH_TIME_SLACK > recovery.remaining) return;
      // Our hit at windup stuns the target for own.hitstun; we must be free well
      // before the target can start and bring active a fresh launcher after it.
      const bodyFreeBudget = own.windup + own.hitstun + recovery.windup - COUNTER_TIME_SLACK;
      if (actionDeadline(own, 'hit') > bodyFreeBudget) return;
      if (!this.crouchSwitchAllowed(stanceCrouch)) return;
      if (!this.probeReaches(kind, stanceCrouch)) return;
      pool.push({ kind, weight: base });
    };
    offer('angelikaToeNudge', me.crouch ? 2.5 : 4);
    offer('angelikaCrouchShoo', me.crouch ? 4 : 2.5);
    offer('angelikaNearPalm', 2.2);
    offer('angelikaRehearsalKick', 3, memory.heavyPause <= 0);
    offer('angelikaCrouchElbow', 2.5, memory.heavyPause <= 0);
    offer('angelikaCrouchSweep', 2.5, memory.sweepPause <= 0);
    if (pool.length === 0) {
      // Hold measured spacing during a recovery no owned answer reaches instead of walking into the next launcher.
      this.plant(dt);
      return true;
    }
    const kind = this.select(pool);
    const stanceCrouch = (ANGELIKA_CROUCH_ATTACKS as readonly string[]).includes(kind);
    if (!this.startInStance(kind, stanceCrouch)) this.plant(dt);
    return true;
  }

  /** Reads the live execution's contact and charges the response window and reuse pauses when it ends. */
  private observeAction(): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], memory = this.memory, action = me.action;
    if (memory.liveExec === 0) return false;
    if (memory.lastKind === 'angelikaHotSet') {
      // Hot Set outcome rides its live spike volley: wait until every independent
      // spike resolves or expires and the action clip finishes, then charge the
      // reuse pause and readable defensive yield from the completed volley.
      const ownerSlot = seatSlot[this.seat];
      const group = s.hotSet.groups[ownerSlot];
      if (group && group.exec === memory.liveExec) return false;
      if (action && action.exec === memory.liveExec && action.kind === 'angelikaHotSet') return false;
      const result = s.hotSet.lastResult[ownerSlot];
      const outcome = result && result.exec === memory.liveExec ? result.result : 'whiff';
      const pacing = angelikaPacing(s.difficulty);
      memory.hotSetPause = Math.max(memory.hotSetPause, pacing.hotSetCooldown);
      memory.hotSetResponse = Math.max(memory.hotSetResponse, pacing.hotSetYield, pacing.neutralGap);
      memory.attackPause = Math.max(memory.attackPause, memory.hotSetResponse);
      memory.burstUsed = 0;
      memory.hotSetDefeats = outcome === 'hit' ? 0 : Math.min(64, memory.hotSetDefeats + 1);
      memory.liveExec = 0;
      memory.lastResult = outcome;
      return true;
    }
    if (action && action.exec === memory.liveExec) {
      if (action.result === 'hit' || action.result === 'block') memory.lastResult = action.result;
      return false;
    }
    const pacing = angelikaPacing(s.difficulty), kind = memory.lastKind;
    const outcome = memory.lastResult ?? 'whiff';
    if (kind === 'angelikaBackToMark') {
      // The special owns its own reuse interval; it is neither a shoo nor a
      // heavy commitment and never feeds the ordinary streak counters.
      memory.markCaught = outcome === 'hit';
      memory.markExec = 0;
      memory.markPause = pacing.markPause;
      memory.markGuardTime = 0;
      // The release leaves the ordinary neutral gap, so the rival's post-release
      // interval is usable while her own reuse interval keeps the catch rare.
      memory.attackPause = pacing.neutralGap;
      memory.burstUsed = 0;
      memory.liveExec = 0;
      memory.lastResult = outcome;
      return true;
    }
    if (outcome === 'block') memory.guardedStreak += 1;
    else memory.guardedStreak = 0;
    if (kind === 'angelikaStartAgain') {
      const yieldWindow = outcome === 'hit' ? pacing.startAgainYield : pacing.startAgainBlockYield;
      memory.startAgainPause = Math.max(memory.startAgainPause, pacing.startAgainCooldown);
      memory.startAgainResponse = Math.max(memory.startAgainResponse, yieldWindow);
      memory.attackPause = Math.max(memory.attackPause, yieldWindow);
      memory.burstUsed = 0;
      memory.shooStreak = 0;
      memory.liveExec = 0;
      memory.lastResult = outcome;
      return true;
    }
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

  /**
   * Back to Your Mark (#1178) as a planned answer to a public guard read: the
   * seat watches a sustained held guard at catchable distance and offers the
   * invitation only when every legal catch condition holds. It never reads raw
   * input and never starts during opponent protection; when the conditions are
   * absent it returns to ordinary movement, guard and normals. Warmup needs a
   * longer observed guard and leaves more time between opportunities.
   */
  private considerMark(dt: number): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    const p = s[seatSlot[opponentSeat(this.seat)]], memory = this.memory, pacing = angelikaPacing(s.difficulty);
    if (!this.complete('angelikaBackToMark')) { memory.markGuardTime = 0; return false; }
    const gap = Math.abs(p.x - me.x);
    const opponent = seatRuntime(s, opponentSeat(this.seat));
    const legal = s.phase === 'fighting' && !s.ending
      && !s.backToMark.live && !s.sideThrow?.live && !s.transfer && !s.hairWhirl?.live
      && me.hp > 0 && p.hp > 0 && me.y === 0 && p.y === 0
      && p.stun <= 0 && p.reaction === null && p.invulnerable <= 0 && p.dodge <= 0
      && p.walk === null && opponent.getup.state === null
      && (p.x - me.x) * me.facing > 0 && gap >= BACK_TO_MARK_BODY_GAP - 1e-9 && gap <= 420;
    // The only cue is the visible held guard; a withdrawn or protected rival
    // resets the read, and so does the interval between opportunities, so every
    // attempt needs its own fresh observation.
    const guarding = legal && p.blocking && memory.markPause <= 0;
    memory.markGuardTime = guarding ? memory.markGuardTime + dt : 0;
    if (!guarding) return false;
    // Whenever the catch itself is not available she returns to ordinary
    // movement, guard and normals.
    if (!this.context.abilities.allows(s, this.seat, 'angelikaBackToMark')) return false;
    if (gap > angelikaMarkCatchGap(this.context, this.seat)) return false;
    if (me.crouch && !this.crouchSwitchAllowed(false)) return false;
    const needed = pacing.markGuardRead + pacing.markGuardGrowth * memory.markUses;
    if (memory.attackPause <= 0 && memory.markGuardTime >= needed) {
      if (me.crouch) me.crouch = false;
      if (this.start('angelikaBackToMark')) {
        memory.markUses += 1;
        memory.markGuardTime = 0;
        memory.markLastAt = s.time;
        memory.markExec = me.action?.exec ?? 0;
        memory.markCaught = null;
        return true;
      }
    }
    // A legal catch opportunity under a readable held guard: she keeps observing
    // instead of poking the guard away.
    if (me.crouch) me.crouch = false;
    this.plant(dt);
    return true;
  }

  /**
   * Last Dance (#1188) on a calm crouching opening at the authored ankle
   * distance: the seat offers its standing low cast at a grounded rival
   * crouching low without a guard inside the forward ankle corridor, after the
   * configured observation read and once its cooldown, the shared heavy reuse
   * pause and the neutral response interval allow a new heavy start. It never
   * targets a held guard (which blocks the cast) and never loops over a wake-up;
   * while the read or interval is still running she holds her stance and watches
   * instead of walking into the crouching rival's close range, and she returns to
   * her ordinary policy on the next step whenever the stance or spacing cue
   * disappears. Standing rivals keep their ordinary standing and whip openers,
   * so round-start openings stay varied across seeds and spawn approaches close
   * on foot. Warmup reads longer and leaves longer intervals between offers than
   * Street. No round-seed gate is used, so Story, Versus CPU and Free Practice CPU
   * all reach the move through the same policy.
   */
  private considerLastDance(dt: number): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], memory = this.memory;
    const p = s[seatSlot[opponentSeat(this.seat)]], pacing = angelikaPacing(s.difficulty);
    if (!this.complete('angelikaLastDance')) { memory.lastDanceRead = 0; return false; }
    const opponent = seatRuntime(s, opponentSeat(this.seat));
    const gap = Math.abs(p.x - me.x);
    const legal = s.phase === 'fighting' && !s.ending
      && !s.lastDance.live && !s.backToMark.live && !s.sideThrow?.live && !s.transfer && !s.hairWhirl?.live
      && me.hp > 0 && p.hp > 0 && me.y === 0 && p.y === 0 && !me.blocking
      && p.stun <= 0 && p.reaction === null && p.invulnerable <= 0 && p.dodge <= 0
      && p.crouch && !p.blocking && !p.action && p.walk === null
      && opponent.getup.state === null
      && (p.x - me.x) * me.facing > 0
      && gap >= LAST_DANCE_POLICY_MIN_GAP && gap <= LAST_DANCE_POLICY_MAX_GAP;
    memory.lastDanceRead = legal ? memory.lastDanceRead + dt : 0;
    if (!legal) return false;
    const ready = memory.lastDancePause <= 0 && memory.attackPause <= 0 && memory.heavyPause <= 0
      && memory.lastDanceRead >= pacing.lastDanceRead;
    if (!ready) {
      if (me.crouch) me.crouch = false;
      this.plant(dt);
      return true;
    }
    if (!this.context.abilities.allows(s, this.seat, 'angelikaLastDance')) return false;
    if (me.crouch && !this.crouchSwitchAllowed(false)) return false;
    if (me.crouch) me.crouch = false;
    if (this.start('angelikaLastDance')) {
      memory.lastDanceRead = 0;
      memory.lastDancePause = pacing.lastDancePause;
      return true;
    }
    return false;
  }

  /** Observes public closing ground movement of the opponent (never raw player input) for Take It from the Top (#1179). */
  private observeStartAgainPattern(dt: number): void {
    if (dt <= 0) return;
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]], memory = this.memory;
    memory.rushWindow = Math.max(0, memory.rushWindow - dt);
    if (memory.rushWindow <= 0) memory.rushCount = 0;
    if (s.phase !== 'fighting' || me.hp <= 0 || p.hp <= 0) return;
    const pacing = angelikaPacing(s.difficulty);
    const gap = Math.abs(p.x - me.x);
    const closingWalk = p.walk !== null && p.y === 0 && !p.action && p.stun <= 0 && !p.reaction
      && Math.abs(p.velocity) > 1 && Math.sign(p.velocity) === Math.sign(me.x - p.x);
    // Public visible short-range rush cue: closing ground movement into short
    // range or a live startup/active short-range non-launcher strike in front of
    // her (the same observed action state `incomingThreat` already reads).
    const pMove = p.action ? this.context.moves[p.action.kind] : null;
    const shortStrike = !!p.action && !!pMove && !RANGED_ATTACK_IDS.includes(p.action.kind)
      && !isLauncherMove(pMove) && pMove.range <= 360
      && p.action.time <= pMove.windup + pMove.active + 1e-9
      && (me.x - p.x) * p.facing > 0 && gap <= 380;
    const shortRush = (closingWalk && gap <= 340 && (p.x - me.x) * me.facing > 0) || shortStrike;
    const approachWalk = closingWalk && gap <= 560;

    if (shortRush) {
      if (memory.rushReleaseLeft <= 0) memory.rushCount = Math.min(64, memory.rushCount + 1);
      memory.rushReleaseLeft = pacing.rushRelease;
      memory.rushWindow = pacing.startAgainWindow;
    } else {
      memory.rushReleaseLeft = Math.max(0, memory.rushReleaseLeft - dt);
    }

    if (approachWalk) {
      memory.approachTime = Math.min(5, memory.approachTime + dt);
      memory.approachLullLeft = 0.22;
    } else {
      memory.approachLullLeft = Math.max(0, memory.approachLullLeft - dt);
      if (memory.approachLullLeft <= 0) memory.approachTime = 0;
    }
  }

  /** Whether Take It from the Top may be claimed now on the observed approach/rush pattern and legal distance band. */
  private startAgainReady(gap: number, highGuard: boolean, targetRecovering: boolean): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    const memory = this.memory, pacing = angelikaPacing(s.difficulty);
    if (!this.complete('angelikaStartAgain')) return false;
    if (memory.startAgainPause > 0 || memory.startAgainResponse > 0 || memory.attackPause > 0) return false;
    if (me.crouch || highGuard || p.blocking || p.crouch || p.y !== 0 || p.stun > 0 || p.reaction || p.invulnerable > 0) return false;
    if (p.action && !targetRecovering) return false;
    if (gap < START_AGAIN_MIN_GAP || gap > START_AGAIN_MAX_GAP || gap > angelikaReach(this.context, 'angelikaStartAgain')) return false;
    if (s.difficulty === 'warmup') return memory.rushCount >= pacing.startAgainRushes;
    return memory.approachTime >= pacing.startAgainApproach || memory.rushCount >= pacing.startAgainRushes;
  }

  step(dt: number): void {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], p = s[seatSlot[opponentSeat(this.seat)]];
    const rt = seatRuntime(s, this.seat), memory = this.memory, pacing = angelikaPacing(s.difficulty);
    rt.linkDelay = Math.max(0, rt.linkDelay - dt);
    memory.heavyPause = Math.max(0, memory.heavyPause - dt);
    memory.sweepPause = Math.max(0, memory.sweepPause - dt);
    memory.hotSetPause = Math.max(0, memory.hotSetPause - dt);
    memory.hotSetResponse = Math.max(0, memory.hotSetResponse - dt);
    memory.markPause = Math.max(0, memory.markPause - dt);
    memory.lastDancePause = Math.max(0, memory.lastDancePause - dt);
    memory.startAgainPause = Math.max(0, memory.startAgainPause - dt);
    memory.startAgainResponse = Math.max(0, memory.startAgainResponse - dt);
    memory.starlightPause = Math.max(0, memory.starlightPause - dt);
    if (me.reaction !== 'guard' || me.stun <= 0) me.blocking = false;
    const launcherCue = s.phase === 'fighting' ? liveLauncherCue(this.context, this.seat) : null;
    const threat = s.phase === 'fighting' ? incomingThreat(this.context, this.seat) : null;
    // A momentary graze miss on the same live launcher execution must not restart
    // the visible reaction delay while its windup and active window are still live.
    const pAction = p.action;
    const pMove = pAction ? this.context.moves[pAction.kind] : undefined;
    const sameLauncherLive = !launcherCue && pAction && pMove && memory.threatExec !== 0 && memory.threatLevel !== null
      && memory.threatExec === pAction.exec && isLauncherMove(pMove)
      && pAction.time <= pMove.windup + pMove.active + 1e-9 && (me.x - p.x) * p.facing > 0
      ? { level: memory.threatLevel, damage: pMove.damage, windupLeft: Math.max(0, pMove.windup - pAction.time) }
      : null;
    const activeLauncher = launcherCue ?? sameLauncherLive;
    const response = this.observeThreat(activeLauncher ? { level: activeLauncher.level } : threat, pacing);
    const charged = this.observeAction();
    this.observeStartAgainPattern(dt);
    if (me.action) {
      memory.lastDanceRead = 0;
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
    if (memory.startAgainResponse > 0) {
      // The declared post-special response window stays genuinely open: Angelika
      // plants to recover without raising a fresh guard or starting an answer.
      me.crouch = false;
      this.plant(dt);
      return;
    }
    if (activeLauncher) {
      if (response === 'pending') { this.plant(dt); return; }
      // Street reads every repeated launcher episode; Warmup's deliberate skipped
      // read answers with a fallback walk-back instead, leaving a real opening.
      if (response === 'guard' || s.difficulty === 'street') {
        if (this.answerLauncher(activeLauncher, dt)) return;
      }
      if (this.walkAway(dt)) return;
      this.plant(dt);
      return;
    } else if (threat) {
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
    if (memory.attackPause <= 0 && answerPressure(this.context, this.seat, dt, gap =>
      gap <= angelikaReach(this.context, 'angelikaNearPalm') && this.start('angelikaNearPalm'))) return;
    if (memory.attackPause > 0 && (memory.lastKind === 'angelikaStarlight' || memory.lastKind === 'angelikaHotSet')
      && resetDistance(this.context, this.seat, 'angelika', dt)) return;
    if (this.considerMark(dt)) return;
    if (this.considerLastDance(dt)) return;
    const recovery = uncancellableLauncherRecovery(this.context, this.seat);
    if (recovery && this.punishLauncherRecovery(recovery, dt)) return;
    const targetCrouching = !!p.crouch, targetStanding = !p.crouch;
    const highGuard = targetStanding && !!p.blocking;
    const targetAction = p.action;
    const targetRecovering = !!targetAction
      && targetAction.time > this.context.moves[targetAction.kind].windup + this.context.moves[targetAction.kind].active + 1e-9;
    const canStart = memory.attackPause <= 0 || targetRecovering;
    // Hold spacing instead of walking into an opponent's non-recovering action when
    // it is close to that attack's reach; outside the buffer she may keep closing so
    // recovery reads still enter their policy bands. Once the action recovers, ordinary
    // answers can start normally.
    const targetReach = targetAction ? this.context.moves[targetAction.kind]?.range ?? 0 : 0;
    if (targetAction && !targetRecovering && !p.crouch && !highGuard
      && gap <= targetReach + 140) {
      this.plant(dt);
      return;
    }
    // Hot Set (#1180): medium-range fan for a standing opponent closing or recovering.
    // Within the neutral Heavy's authored recovery reach the Overhead Crack (#1185)
    // keeps that opening; a crouching or guarding target, wrong range, a live own
    // volley or a failed-volley memory leaves ordinary movement, guard and normals in charge.
    const read = s.tactics[this.seat];
    const pattern = (read.plan + read.turn) % 3;
    const fanOpening = read.turn === 0 && read.plan === 1 && !p.action && s.time >= .35;
    const approaching = p.walk !== null && Math.abs(p.velocity) > 1 && Math.sign(p.velocity) === Math.sign(me.x - p.x);
    const heavyRecovery = targetRecovering && this.complete('angelikaOverheadCrack')
      && gap <= angelikaReach(this.context, 'angelikaOverheadCrack');
    if (!me.crouch && canStart && !p.crouch && !p.blocking && targetReady
      && !heavyRecovery
      && !memory.hotSetPause && !memory.hotSetResponse
      && memory.hotSetDefeats < pacing.hotSetDefeatLimit
      && gap >= ANGELIKA_HOT_SET_MIN_GAP && gap <= ANGELIKA_HOT_SET_MAX_GAP
      && (p.x - me.x) * me.facing > 0
      && (targetRecovering || fanOpening || approaching)
      && this.complete('angelikaHotSet')
      && this.context.abilities.allows(s, this.seat, 'angelikaHotSet')
      && this.start('angelikaHotSet')) return;
    if (this.startAgainReady(gap, highGuard, targetRecovering)) {
      if (this.start('angelikaStartAgain')) {
        memory.rushCount = 0;
        memory.approachTime = 0;
        return;
      }
    }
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
      : kind === 'angelikaCrouchSweep' ? reach.crouchSweep
      : kind === 'angelikaStarlight' ? reach.starlight
      : kind === 'angelikaOverheadCrack' ? reach.overheadCrack
      : kind === 'angelikaLashBackhand' ? reach.lashBackhand
      : kind === 'angelikaLastDance' ? reach.lastDance
      : angelikaReach(this.context, kind);
    const canWalk = this.context.abilities.declares(s.match[this.seat], 'walk');
    const crouchGranted = ANGELIKA_CROUCH_ATTACKS.filter(kind => granted.includes(kind));
    const crouchMeasure = canCrouch && crouchGranted.length > 0
      ? Math.min(...crouchGranted.map(kind => reachOf(kind)))
      : 0;
    if (canCrouch && targetCrouching && !p.blocking && !highGuard && gap > crouchMeasure && !targetRecovering
      && (memory.attackPause > 0 || me.guard < pacing.guardReserve)) {
      const launcherEdge = opponentLauncherEdge(this.context, this.seat);
      if (launcherEdge > 0 && gap <= launcherEdge + 110) {
        // A crouching non-guarding opponent inside launcher reach is not walked into
        // while she is still in her response pause or short on guard: hold or take
        // measured spacing just outside the launcher's real reach instead.
        const spacingTarget = launcherEdge + 18;
        if (gap < spacingTarget && this.walkAway(dt)) return;
        if (me.crouch) me.crouch = false;
        this.plant(dt);
        return;
      }
    }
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
    if (read.turn >= 2 && memory.rushCount === 0 && memory.heavyPause <= 0 && canStart && !memory.hotSetResponse && !memory.liveExec && !targetAction && !p.reaction && !this.upperLineClosed() && !me.crouch && gap > reach.nearPalm) {
      if (pattern === 0 && memory.starlightPause <= 0 && this.readySoon('angelikaStarlight', gap, reach.starlight)
        && this.start('angelikaStarlight')) return;
    }
    if (canWalk && gap > standingMeasure && !targetRecovering && memory.shooStreak < 2) {
      if (this.walk(dt, p)) return;
    }
    // The Lash Backhand (#1186) answers a visible torso-line opening (a target
    // stuck in strike recovery, standing and unguarded) inside its body-line
    // band before the weighted pool. The shared heavy reuse pause, the policy
    // cooldowns and the explicit last-kind guard prevent repeated heavies.
    if (canStart && targetRecovering && gap >= BACKHAND_TORSO_POLICY_MIN_GAP && gap <= BACKHAND_TORSO_POLICY_MAX_GAP
      && memory.lastKind !== 'angelikaLashBackhand' && this.readySoon('angelikaLashBackhand', gap, reach.lashBackhand)
      && !this.upperLineClosed() && this.start('angelikaLashBackhand')) return;
    // Just outside the authored torso-line band, keep stepping in during a recovery
    // opening when Lash Backhand is ready, so the band is reached instead of spending
    // the shared heavy pause on a farther read first. The neutral Heavy keeps openings
    // at 500+ wu (its authored tip witness) and farther recovery reads.
    if (canWalk && targetRecovering && gap > BACKHAND_TORSO_POLICY_MAX_GAP
      && gap < BACKHAND_TORSO_POLICY_MAX_GAP + 30
      && memory.lastKind !== 'angelikaLashBackhand' && this.readySoon('angelikaLashBackhand', gap, reach.lashBackhand)
      && !this.upperLineClosed() && this.walk(dt, p)) return;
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
