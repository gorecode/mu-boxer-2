import type { VoluntaryAbility } from './abilities.ts';
import { edgeReturnPlan, requestMelee } from './abilities.ts';
import { animatorAttackFamily, animatorOutcomeSetup, drawOffense, offenseOutcomeMultiplier, scoredOffenseWeight, type OffenseCandidate } from './animator-offense.ts';
import { characterWalkSpeed } from './character.ts';
import { combatData, RANGED_ATTACK_IDS } from './combat-data.ts';
import { meleeRoute, type LightHand } from './commands.ts';
import { answerPressure, resetDistance } from './cpu-tactics.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy } from './cpu-policy.ts';
import { difficultyProfiles, type AnimatorOffenseWeights, type AnimatorOutcomeFeedback, type AnimatorPacingProfile } from './difficulty.ts';
import { hopBiteTravel, hopPlan, type Attack } from './moves.ts';
import { brickReach } from './bricks.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { AnimatorCueEpisode, AnimatorPendingOutcome, AnimatorPolicyMemory, Seat } from './types.ts';
import { advanceWorkerTravel } from './worker-motion.ts';

/**
 * The named CPU policy of the Animator (#857). It drives either CPU seat through
 * the shared gate with the registered kit alone: close the distance on foot,
 * alternate the approved claw swipes — the Heavy hand attacks (#894) — at legal
 * range, extend the standing band with the approved high kick beyond the swipes'
 * reach, hop forward with the Air Wheel from just beyond the high-kick band on
 * a bounded reuse interval, open the mid and long range beyond the melee bands
 * with the approved brick throw and hand the engagement to the open-space edge
 * return or the pounce once the ranged opener is spent, answer a grounded
 * crouching target with the crouching
 * Light bite inside its own close band or the crouching two-foot kick from the
 * band its zone reaches, answer a standing target inside the standing Light
 * bite's close band with that bite, answer a standing target from the held
 * crouch with the rising hop snap (#917), cover the advancing band's horizontal
 * gap with the forward hop dart when the Air Wheel cannot start or when a
 * recovering target offers its punish window, guard a live
 * contact-capable
 * threat (low against a low strike) or back off a spent one, and pace every
 * offensive start with the installed difficulty's pacing profile (#899). After
 * an advancing opening, walk into swipe range and give the player time to
 * answer. The off-screen edge return (#896, #930) is the cornered escape and
 * the open-space side switch: the shared corridor check gates it, and the
 * bounded reuse interval paces the side switches so an unchanged setup never
 * repeats it every turn.
 * Selection and the tied-round reachability read one
 * installed route set; each start is the one authorized melee start or the
 * shared voluntary request, so a CPU decision obeys exactly the contract of a
 * human button.
 *
 * Offense is selected by the shared weighted decision (#931): at one offensive
 * decision the route windows, the grants, the live state, the reuse guards and
 * the burst gate pool every offensively eligible candidate, and a seed-backed
 * weighted draw over their data-driven role weights — minus a bounded recency
 * penalty per attack family — commits one choice. The two Heavy claw swipes are
 * one family for variety while the shared hand state keeps their legal
 * alternation. The committed decision is drawn once, executes on the following
 * steps, and ends on reaching its band, becoming invalid, a decided threat or
 * its bounded timeout; hard refusals and frozen steps spend no draw. The walk
 * into a valid attack band is a choice in the same decision and commits no
 * attack or burst slot. Exactly one useful choice is taken without a draw. The
 * reactive guard, the decided punishes and the cornered edge return stay
 * decided answers outside the draw. The per-round seed is recorded at the live
 * round boundary, and the draw state, recency families and committed approach
 * ride the per-seat policy memory through copies and moments.
 *
 * The same draw carries the bounded outcome feedback (#932): every started
 * attack is attributed to its execution id and to the public setup captured at
 * commitment, and its settled result — a meaningful hit, a reached guard or a
 * contactless whiff, with the brick flight's own contact counting for the
 * throw — joins a small round-local history. The multiplier computed from
 * that history reweights the draw only in comparable situations, so a
 * sustained effective defense lowers the punished family's weight and the
 * bounded walk-in approach into the low bite's band competes against it,
 * while an isolated result, a stance change or new spacing leaves every
 * family neutral again. Decided punishes stay outside the draw, no skill or
 * damage bonus exists, and the recency penalty, response window and burst
 * budget keep applying on top.
 *
 * The pacing contract (#899) separates observation from offense. Defensive
 * answers — the reactive guard, the crouch stance answers and the pounce
 * punish — come from observed combat cues: an eligible cue opens one stable
 * episode, the episode is decided once after the profile's cue reaction delay
 * (every Nth decided episode deliberately skips), and the route that consumes
 * the decision re-reads the live state, so a stale or illegal response is
 * vetoed there. A new action execution is a distinct new threat episode; an
 * ongoing guard sustains the episode it answered, never a new decision.
 * Offense is budgeted per difficulty: every accepted new offensive action —
 * including whiffs, across all route ids, one multi-contact action counting as
 * one commitment — advances the burst; the basic neutral gap starts at the real
 * action completion or interruption; a full burst ends in the longer
 * player-actionable yield. Paused and hitstop steps spend no wait. Approach,
 * repositioning and limited defense stay legal inside the gaps.
 */

/** Reach margin inside which a live or spent enemy action still reads as a threat (#260's worker margin). */
const THREAT_MARGIN = 60;

/** Half of the shared standing body width, the reach bookkeeping the catalog's own `range` uses. */
const BODY_HALF = 65;

/** Closest gap at which the ranged pounce opens, leaving a walking gap beyond the high-kick pushback. */
const POUNCE_MIN_GAP = 550;

/** Fight-clock seconds the installed route skips another Air Wheel after one starts (#885). */
export const AIR_WHEEL_REUSE_SECONDS = 2.5;

/** Fight-clock seconds the installed route skips another edge return, pacing the side switches (#896). */
export const EDGE_RETURN_REUSE_SECONDS = 3.5;

/** Retreat room at or below this keeps the cornered escape even inside the close melee band (#930). */
export const EDGE_RETURN_CORNER_ROOM = 120;

/** Fight-clock seconds the installed route skips another crouch-jump hop bite after one starts (#917). */
export const HOP_REUSE_SECONDS = 2.5;

/** The two Light bites (#908): the standing bite answers a standing target, the crouching bite a crouching one. */
export const ANIMATOR_BITE_KINDS = ['animatorStandingBite', 'animatorCrouchingBite'] as const;
export type AnimatorBiteKind = (typeof ANIMATOR_BITE_KINDS)[number];

/** Whether a kind is one of the two Light bites. */
export const isAnimatorBite = (kind: string): kind is AnimatorBiteKind => (ANIMATOR_BITE_KINDS as readonly string[]).includes(kind);

/**
 * The setup one bite started under: the target stance and which half of the
 * bite's own reach band the target stood in. A bite whose setup is unchanged
 * is not started again, so the policy chooses a different legal action instead
 * of chaining identical bites; a changed stance or a changed spacing lets the
 * bite return.
 */
export function animatorBiteSetup(view: Pick<AnimatorView, 'gap' | 'targetCrouching' | 'standingBiteReach' | 'crouchingBiteReach'>, kind: AnimatorBiteKind): string {
  const reach = kind === 'animatorStandingBite' ? view.standingBiteReach : view.crouchingBiteReach;
  return `${view.targetCrouching ? 'crouch' : 'stand'}:${view.gap <= reach / 2 ? 'inner' : 'outer'}`;
}

/** The authored reach of one kind, including a declared slide, pounce or hop displacement. */
export function animatorReach(context: CombatContext, kind: Attack): number {
  const move = context.moves[kind];
  return move.range + (move.slide?.distance ?? 0) + (move.pounce?.distance ?? 0) + (move.hop?.distance ?? 0);
}

/**
 * Furthest center gap the hopping far-boot window can reach (#885): the shared
 * hop plan's travel at the end of each active cel plus that cel's measured
 * strike reach and the defender's half-body width. The route uses this exact
 * contact budget instead of the full landing displacement.
 */
export function animatorAirWheelReach(context: CombatContext): number {
  const move = context.moves.animatorAirWheel, plan = hopPlan(move);
  if (!plan) return 0;
  let elapsed = 0, furthest = 0;
  for (const cel of move.cels) {
    elapsed += cel.duration;
    if (cel.phase !== 'active' || !cel.hit.length) continue;
    const progress = Math.max(0, Math.min(1, (elapsed - plan.start) / plan.duration));
    furthest = Math.max(furthest, plan.distance * progress + Math.max(...cel.hit.map(box => box.right)) + BODY_HALF);
  }
  return furthest;
}

/**
 * Furthest center gap one approved crouch-jump bite can reach (#917): the
 * pinned path's forward displacement across each bite's own active window plus
 * that window's measured jaw reach and the defender's half-body width. The
 * forward dart closes far past the high-kick band; the rising snap reaches a
 * shorter, higher close band.
 */
export function animatorHopBiteReach(context: CombatContext, kind: 'animatorHopDart' | 'animatorHopRise'): number {
  const move = context.moves[kind];
  let elapsed = 0, furthest = 0;
  for (const cel of move.cels) {
    const start = elapsed;
    elapsed += cel.duration;
    if (cel.phase !== 'active' || !cel.hit.length) continue;
    const reach = Math.max(hopBiteTravel(kind, start), hopBiteTravel(kind, elapsed)) + Math.max(...cel.hit.map(box => box.right));
    furthest = Math.max(furthest, reach);
  }
  return furthest + BODY_HALF;
}

function crouchKickInRange(view: AnimatorView): boolean {
  return view.stanceResponse && view.targetCrouching && view.gap >= view.kickMin && view.gap <= view.kickReach - BODY_HALF;
}

/** The closest gap at which a kick's active zone can still touch the opposing body. */
function kickMinGap(context: CombatContext, kind: Attack): number {
  const left = Math.min(...context.moves[kind].cels
    .filter(cel => cel.phase === 'active')
    .flatMap(cel => cel.hit.map(box => box.left)));
  return (Number.isFinite(left) ? left : 0) - BODY_HALF;
}

/**
 * The closing-exchange reach of one close attack: the crouch-jump hop bites
 * close through their pinned flight, so they read the measured bite contact
 * reach instead of the static catalog range the grounded moves use.
 */
function animatorCloseReach(context: CombatContext, kind: Attack): number {
  return kind === 'animatorHopDart' || kind === 'animatorHopRise'
    ? animatorHopBiteReach(context, kind)
    : animatorReach(context, kind);
}

/** The live view one route's tactical window reads; computed once per policy step. */
export interface AnimatorView {
  readonly gap: number;
  /** Sign of the opponent's displacement: +1 when the opponent is to the right. */
  readonly toward: number;
  /** The next swipe hand in the shared alternation. */
  readonly hand: LightHand;
  readonly targetStanding: boolean;
  readonly targetCrouching: boolean;
  /** A grounded target with no action, reaction, stun or recovery stop. */
  readonly targetFree: boolean;
  /** Consecutive fixed steps both seats were free; the Air Wheel waits one free step. */
  readonly targetFreeSteps: number;
  readonly canBlock: boolean;
  readonly canCrouch: boolean;
  /** A live, contact-capable melee threat and whether it strikes low. */
  readonly incomingThreat: boolean;
  readonly threatLow: boolean;
  /** A live melee action past its active window inside the seat's reach. */
  readonly threatRecovering: boolean;
  /** A live melee action past its active window inside the pounce reach. */
  readonly targetRecovering: boolean;
  /** A live melee action past its active window inside the forward dart's contact reach (#917). */
  readonly targetRecoveringDart: boolean;
  readonly leftReach: number;
  readonly rightReach: number;
  /** The close band of the standing Light bite (#908): a standing target inside it. */
  readonly standingBiteReach: number;
  /** The close band of the crouching Light bite (#908): a crouching target inside it. */
  readonly crouchingBiteReach: number;
  readonly kickReach: number;
  readonly highKickReach: number;
  readonly airWheelReach: number;
  readonly kickMin: number;
  readonly pounceMin: number;
  readonly pounceReach: number;
  /** The far band the brick throw commits to: beyond it the walk owns the step. */
  readonly brickReach: number;
  /** The contact reach of the forward hop dart (#917): the band that covers the horizontal gap. */
  readonly hopDartReach: number;
  /** The contact reach of the rising hop snap (#917): its own higher close band. */
  readonly hopRiseReach: number;
  /** The off-screen edge return's corridor exists right now: the departure edge and the landing behind the target both check out (#896). */
  readonly edgeCorridor: boolean;
  /** The Air Wheel's consecutive guard or reuse interval is still holding (#930). */
  readonly airWheelSpent: boolean;
  /** The brick opener is already spent, so the open-space return may compete in the brick band (#930). */
  readonly brickSpent: boolean;
  /** Legal distance behind this seat before the arena wall in its current facing. */
  readonly retreatRoom: number;
  readonly walkDirection: number;
  /** A decided, non-skipped threat episode is live: the reactive guard may answer the still-live cue (#899). */
  readonly threatResponse: boolean;
  /** A decided, non-skipped crouch episode is live: the stance answers may fire (#899). */
  readonly stanceResponse: boolean;
  /** A decided, non-skipped recovery episode is live: the pounce punish may fire (#899). */
  readonly punishResponse: boolean;
  /** A recovery episode is live and not decided-skipped: the walk holds inside the punish band until the answer resolves (#899). */
  readonly punishPending: boolean;
  /** The crouching bite's route is complete for this seat, so its close band is a real answer. */
  readonly biteOwnsClose: boolean;
  /** The crouching bite may legally start right now: its grant is owned and its repeat guard does not hold. */
  readonly biteAnswerReady: boolean;
  /** This seat holds the crouch right now: the standing routes are gate-refused and the rising hop snap is the crouched close answer (#917). */
  readonly meCrouched: boolean;
  /** The Air Wheel's own route can legally start right now: the forward dart covers the band only when the wheel cannot (#917, #931). */
  readonly airWheelReady: boolean;
}

/**
 * The opponent's live melee action as a public threat cue (#899): an unresolved
 * contact-capable strike that can still reach this seat's body from the current
 * spacing. The cue opens the threat episode at its first observation — during
 * the windup, not only when the active zone already touches — and the guard
 * routes re-read it every step, so an attack that resolves, whiffs or falls out
 * of reach before the delayed decision answers nothing. A ranged action and an
 * already-resolved single contact are not cues.
 */
function incomingThreat(context: CombatContext, seat: Seat): { low: boolean } | null {
  const s = context.state, slot = seatSlot[seat];
  const me = s[slot], p = s[seatSlot[opponentSeat(seat)]], action = p.action;
  if (!action || me.hp <= 0 || p.hp <= 0) return null;
  if (RANGED_ATTACK_IDS.includes(action.kind)) return null;
  const move = context.moves[action.kind];
  if (action.time > move.windup + move.active + 1e-9) return null;
  if (action.connected && !move.strikes) return null;
  if (Math.abs(p.x - me.x) > move.range + THREAT_MARGIN) return null;
  return { low: move.level === 'low' };
}

/** Whether a spent melee action still pins this seat inside its own reach. */
function recoveringThreat(context: CombatContext, seat: Seat): boolean {
  const s = context.state, me = s[seatSlot[seat]], p = s[seatSlot[opponentSeat(seat)]], action = p.action;
  if (!action || me.hp <= 0 || p.hp <= 0) return false;
  if (RANGED_ATTACK_IDS.includes(action.kind)) return false;
  const move = context.moves[action.kind];
  if (action.time <= move.windup + move.active + 1e-9) return false;
  return Math.abs(p.x - me.x) <= move.range + THREAT_MARGIN;
}

/** Whether the opponent's live melee action is past its active window within one punish reach. */
function recoveringTarget(context: CombatContext, seat: Seat, reach: number): boolean {
  const s = context.state, me = s[seatSlot[seat]], p = s[seatSlot[opponentSeat(seat)]], action = p.action;
  if (!action || me.hp <= 0 || p.hp <= 0) return false;
  if (RANGED_ATTACK_IDS.includes(action.kind)) return false;
  const move = context.moves[action.kind];
  if (action.time <= move.windup + move.active + 1e-9) return false;
  return Math.abs(p.x - me.x) <= reach;
}

/** In a close exchange, approach until the shorter swipe can reach. */
function walkDirection(view: AnimatorView, closeReach: number | null): number {
  if (view.threatRecovering && view.retreatRoom > 0) return -view.toward;
  // A live recovery inside the pounce band is the punish window (#899): the
  // observation delay must not walk the seat out of its own answer, so the
  // walk holds there until the episode's decision resolves.
  if (view.punishPending && view.gap > view.pounceMin && view.gap <= view.pounceReach) return 0;
  if (view.targetCrouching) {
    // The crouching bite owns the close band (#908): hold while its route may
    // answer; back out to the kick band when the bite must not repeat; pinned
    // with no room to back out, hold instead of pressing across the bite's own
    // setup boundary — the cornered escape reads the wall corridor from there.
    if (view.biteOwnsClose && view.gap <= view.crouchingBiteReach) {
      if (view.biteAnswerReady) return 0;
      return view.retreatRoom + 1e-9 >= view.kickMin - view.gap ? -view.toward : 0;
    }
    if (view.gap < view.kickMin) {
      const missingRoom = view.kickMin - view.gap;
      return view.retreatRoom + 1e-9 < missingRoom ? view.toward : -view.toward;
    }
    return view.gap <= view.kickReach - BODY_HALF ? 0 : view.toward;
  }
  if (view.threatRecovering) return 0;
  const handReach = view.hand === 'jab' ? view.leftReach : view.rightReach;
  const inSwipeBand = view.targetStanding && view.gap <= Math.max(view.leftReach, view.rightReach);
  const reach = closeReach ?? (inSwipeBand ? handReach : Math.max(handReach, view.highKickReach - BODY_HALF));
  return view.gap > reach ? view.toward : 0;
}

/** The live view inputs the brain contributes: its own close reach and the repeat-guard reads the pure view cannot see. */
export interface AnimatorViewInputs {
  /** The close-band reach limit of the exchange, or null outside the closing exchange. */
  readonly closeReach?: number | null;
  /** The crouching bite's route is complete for this seat, so its close band is a real answer. */
  readonly biteOwnsClose?: boolean;
  /** The crouching bite may legally start right now: its grant is owned and its repeat guard does not hold. */
  readonly biteAnswerReady?: boolean;
  /** A recovery episode is live and not decided-skipped: the walk holds inside the punish band until the answer resolves (#899). */
  readonly punishPending?: boolean;
  /** The Air Wheel's own route can legally start right now; the brain computes it from its memory guards (#917). */
  readonly airWheelReady?: boolean;
}

/** The live view of one seat; the route windows read only this. The brain's inputs carry its own repeat-guard reads. */
export function animatorView(context: CombatContext, seat: Seat, inputs: AnimatorViewInputs = {}): AnimatorView {
  const s = context.state, slot = seatSlot[seat], rt = seatRuntime(s, seat);
  const me = s[slot], p = s[seatSlot[opponentSeat(seat)]];
  const threat = incomingThreat(context, seat);
  const toward = Math.sign(p.x - me.x);
  const targetStanding = p.hp > 0 && p.y === 0 && !p.crouch && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0;
  const targetCrouching = p.hp > 0 && p.y === 0 && !!p.crouch && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0;
  const targetFree = p.hp > 0 && p.y === 0 && !p.crouch && !p.action && p.reaction === null
    && p.stun <= 0 && p.stop <= 0 && p.invulnerable <= 0;
  const highKickReach = animatorReach(context, 'animatorHighKick');
  const pounceReach = animatorReach(context, 'animatorClawPounce');
  const hopRiseReach = animatorHopBiteReach(context, 'animatorHopRise');
  const hopDartReach = animatorHopBiteReach(context, 'animatorHopDart');
  const granted = context.abilities.granted(s.match[seat]);
  const hand = granted.includes(rt.lightHand === 'jab' ? 'animatorLightLeft' : 'animatorLightRight')
    ? rt.lightHand
    : rt.lightHand === 'jab' ? 'cross' : 'jab';
  const view: AnimatorView = {
    gap: Math.abs(p.x - me.x),
    toward,
    hand,
    targetStanding,
    targetCrouching,
    targetFree,
    targetFreeSteps: 0,
    canBlock: context.abilities.declares(s.match[seat], 'block') && context.abilities.eligible(s, seat, 'block'),
    canCrouch: me.hp > 0 && me.y === 0 && !me.blocking && me.dodge <= 0 && me.stun <= 0 && !me.reaction && !me.dash,
    incomingThreat: threat !== null,
    threatLow: threat?.low ?? false,
    threatRecovering: recoveringThreat(context, seat),
    targetRecovering: targetStanding && recoveringTarget(context, seat, pounceReach),
    targetRecoveringDart: targetStanding && recoveringTarget(context, seat, hopDartReach),
    leftReach: animatorReach(context, 'animatorLightLeft'),
    rightReach: animatorReach(context, 'animatorLightRight'),
    standingBiteReach: animatorReach(context, 'animatorStandingBite'),
    crouchingBiteReach: animatorReach(context, 'animatorCrouchingBite'),
    kickReach: animatorReach(context, 'animatorCrouchKick'),
    highKickReach,
    airWheelReach: animatorAirWheelReach(context),
    hopDartReach,
    hopRiseReach,
    kickMin: kickMinGap(context, 'animatorCrouchKick'),
    pounceMin: POUNCE_MIN_GAP,
    pounceReach,
    brickReach,
    edgeCorridor: edgeReturnPlan(s, seat) !== null,
    airWheelSpent: false,
    brickSpent: false,
    retreatRoom: toward > 0 ? me.x - combatData.arena.minX : toward < 0 ? combatData.arena.maxX - me.x : 0,
    walkDirection: 0,
    threatResponse: false,
    stanceResponse: false,
    punishResponse: false,
    punishPending: inputs.punishPending === true,
    biteOwnsClose: inputs.biteOwnsClose === true,
    biteAnswerReady: inputs.biteAnswerReady === true,
    meCrouched: !!me.crouch,
    airWheelReady: inputs.airWheelReady === true,
  };
  return { ...view, walkDirection: walkDirection(view, view.targetStanding ? inputs.closeReach ?? null : null) };
}

type MeleeRole = 'ranged-setup' | 'opening' | 'close' | 'stance-answer';

export type AnimatorRoute = {
  readonly id: string;
  /** Lower runs first; an incomplete higher route never blocks a lower one. */
  readonly priority: number;
  /** Every request this route can start; the static path set is compiled from it. */
  readonly abilities: readonly VoluntaryAbility[];
  /** The tactical candidates in preference order, empty while the window is closed. */
  readonly candidates: (view: AnimatorView) => readonly VoluntaryAbility[];
} & (
  | { readonly start: 'melee'; readonly role: MeleeRole }
  | { readonly start: 'block' | 'walk' }
);

const guardRoute = (id: string, priority: number, open: (view: AnimatorView) => boolean): AnimatorRoute => ({
  id, start: 'block', priority, abilities: ['block'],
  candidates: view => open(view) ? ['block'] : [],
});

/**
 * The installed Animator route set, ordered for selection: the low guard, the
 * standing guard, the brick throw against a standing target beyond the melee
 * bands and inside the arc's own reach — the long-range opener — the pounce
 * against a standing target in its approach band or, once a decided recovery
 * episode answers it, against a recovering one inside the punish reach, the
 * rising hop bite against a recovering standing target inside its own higher
 * close band once the same decided recovery episode answers it (#917), the
 * crouching Light bite against a grounded crouching target inside its own close
 * band, the crouching kick against a grounded crouching target inside its zone
 * band, the off-screen edge return against a standing target whenever its
 * shared corridor checks out — the cornered escape and the open-space side
 * switch that jumps past the target and strikes from behind its starting
 * side (#896, #930) — the standing
 * Light bite against a standing target inside its own close band, the rising
 * hop bite against a standing target inside its higher close reach while this
 * seat holds the crouch — the crouched close answer the standing routes cannot
 * give (#917) — the
 * alternating swipes against a standing target inside the current hand's reach,
 * the high kick, the forward-hop Air Wheel against a standing target just
 * beyond the high-kick band inside its measured hop contact reach, the forward
 * hop dart against a standing free target in the same advancing band — the
 * horizontal-gap cover that starts when the Air Wheel cannot (#917) — and the
 * shared walk. The reactive guard and the crouch stance answers fire only when
 * their observed cue episode was decided and not skipped (#899); the pounce's
 * punish branch consumes the recovery episode the same way.
 * The Air Wheel is a bounded advancing alternative: it never opens inside the
 * high-kick band, never starts consecutively and respects its reuse interval.
 * The hop bites are bounded the same way: neither starts consecutively and
 * both share one reuse interval, so an unchanged setup never repeats a snap
 * every turn. The edge return is a bounded side-switching alternative with the
 * same kind of reuse pacing.
 * Every melee candidate is filtered by its owned static path and live
 * eligibility before the first one is taken — the brick's one-live limit and
 * release cooldown refuse through that same filter — and by the burst-budgeted
 * pacing gate: an offensive start may not begin while the wait charged by the
 * previous action's completion or interruption is still running (#899). A bite
 * whose setup is unchanged since the last one of its kind is skipped before the
 * next route, so the policy answers with a different legal action instead of
 * chaining identical bites.
 */
const edgeReturnCloseBand = (view: AnimatorView): number =>
  Math.max(view.leftReach, view.rightReach, view.standingBiteReach, view.highKickReach - BODY_HALF);
const edgeReturnCornerEscape = (view: AnimatorView): boolean => view.retreatRoom <= EDGE_RETURN_CORNER_ROOM;
const edgeReturnOpenOffense = (view: AnimatorView): boolean => {
  if (!view.targetStanding || !view.edgeCorridor || edgeReturnCornerEscape(view)) return false;
  // Close melee keeps its own band. The advancing hop keeps its first answer
  // until that opener is spent; beyond the hop contact the committed landing
  // can still connect from open space (#930).
  const advancingBand = view.gap > view.highKickReach - BODY_HALF && view.gap <= view.airWheelReach;
  if (!(view.gap > edgeReturnCloseBand(view) && (!advancingBand || view.airWheelSpent))) return false;
  // The brick keeps its own long-range opener while that throw is still the
  // live ranged answer. After the opener is spent, the open-space return can
  // draw against the remaining offense, including after a prior opener (#930).
  const brickEdge = Math.max(view.leftReach, view.rightReach, view.highKickReach - BODY_HALF, view.airWheelReach);
  const brickLive = view.gap > brickEdge && view.gap <= view.brickReach;
  return view.brickSpent || !brickLive;
};

export const ANIMATOR_ROUTES: readonly AnimatorRoute[] = [
  guardRoute('lowGuard', 0, view => view.threatResponse && view.incomingThreat && view.threatLow && view.canBlock),
  guardRoute('highGuard', 1, view => view.threatResponse && view.incomingThreat && !view.threatLow && view.canBlock),
  {
    id: 'brickToss', start: 'melee', role: 'ranged-setup', priority: 8, abilities: ['animatorBrickPocket'],
    candidates: view => {
      if (!view.targetStanding) return [];
      // The advancing Air Wheel keeps its own measured hop band: the brick
      // opens beyond it, so the two ranged routes never compete at one gap.
      const edge = Math.max(view.leftReach, view.rightReach, view.highKickReach - BODY_HALF, view.airWheelReach);
      return view.gap > edge && view.gap <= view.brickReach ? ['animatorBrickPocket'] : [];
    },
  },
  {
    id: 'edgeReturnOpen', start: 'melee', role: 'close', priority: 8.5, abilities: ['animatorEdgeReturn'],
    candidates: view => edgeReturnOpenOffense(view) ? ['animatorEdgeReturn'] : [],
  },
  {
    id: 'clawPounce', start: 'melee', role: 'opening', priority: 9, abilities: ['animatorClawPounce'],
    candidates: view => {
      if (!view.targetStanding) return [];
      const band = view.gap > view.pounceMin && view.gap <= view.pounceReach;
      const approach = band && !view.targetRecovering;
      const punish = band && view.targetRecovering && view.punishResponse;
      return approach || punish ? ['animatorClawPounce'] : [];
    },
  },
  {
    id: 'crouchingBite', start: 'melee', role: 'stance-answer', priority: 10, abilities: ['animatorCrouchingBite'],
    candidates: view => view.stanceResponse && view.targetCrouching && view.gap <= view.crouchingBiteReach ? ['animatorCrouchingBite'] : [],
  },
  {
    id: 'crouchKick', start: 'melee', role: 'stance-answer', priority: 11, abilities: ['animatorCrouchKick'],
    candidates: view => crouchKickInRange(view)
      ? ['animatorCrouchKick'] : [],
  },
  {
    id: 'edgeReturn', start: 'melee', role: 'close', priority: 11.5, abilities: ['animatorEdgeReturn'],
    candidates: view => view.targetStanding && view.edgeCorridor && edgeReturnCornerEscape(view) ? ['animatorEdgeReturn'] : [],
  },
  {
    id: 'hopRise', start: 'melee', role: 'close', priority: 12.5, abilities: ['animatorHopRise'],
    candidates: view => view.meCrouched && view.targetStanding && view.gap <= view.hopRiseReach
      ? ['animatorHopRise'] : [],
  },
  {
    id: 'standingBite', start: 'melee', role: 'close', priority: 12, abilities: ['animatorStandingBite'],
    candidates: view => view.targetStanding && view.gap <= view.standingBiteReach ? ['animatorStandingBite'] : [],
  },
  {
    id: 'swipes', start: 'melee', role: 'close', priority: 13, abilities: ['animatorLightLeft', 'animatorLightRight'],
    candidates: view => {
      if (!view.targetStanding) return [];
      const left = view.hand === 'jab';
      return view.gap <= (left ? view.leftReach : view.rightReach) ? [left ? 'animatorLightLeft' : 'animatorLightRight'] : [];
    },
  },
  {
    id: 'highKick', start: 'melee', role: 'opening', priority: 14, abilities: ['animatorHighKick'],
    candidates: view => view.targetStanding && view.gap > Math.max(view.leftReach, view.rightReach)
      && view.gap <= view.highKickReach - BODY_HALF ? ['animatorHighKick'] : [],
  },
  {
    id: 'airWheel', start: 'melee', role: 'opening', priority: 15, abilities: ['animatorAirWheel'],
    candidates: view => view.targetFree && view.targetFreeSteps >= 2
      && view.gap > view.highKickReach - BODY_HALF && view.gap <= view.airWheelReach ? ['animatorAirWheel'] : [],
  },
  {
    id: 'hopDart', start: 'melee', role: 'opening', priority: 16, abilities: ['animatorHopDart'],
    candidates: view => {
      if (!view.targetStanding) return [];
      const band = view.gap > view.highKickReach - BODY_HALF && view.gap <= view.hopDartReach;
      // The dart covers the horizontal gap when the Air Wheel cannot start
      // (#917): its advancing branch stays shut while the wheel's own route is
      // ready, and the drawn selection keeps that contract (#931).
      const advance = view.targetFree && view.targetFreeSteps >= 2 && band && !view.airWheelReady;
      const punish = band && view.targetRecoveringDart;
      return advance || punish ? ['animatorHopDart'] : [];
    },
  },
  { id: 'walk', start: 'walk', priority: 900, abilities: ['walk'], candidates: view => view.walkDirection !== 0 ? ['walk'] : [] },
];

/** The shared fallback walk route; the drawn walk-in approach executes the same shared movement (#931). */
const walkRoute = ANIMATOR_ROUTES.find(route => route.id === 'walk') as AnimatorRoute;

/**
 * One offensively eligible candidate of the shared weighted decision (#931):
 * its route, the request it starts and the role the start books. The walk-in
 * approach carries the shared walk route and the `walk` role; the adaptive
 * bite approach (#932) marks its walk with `adaptive`.
 */
interface OffenseEntry { route: AnimatorRoute; ability: VoluntaryAbility; role: MeleeRole | 'walk'; adaptive?: boolean }

/** The data-driven base weight of one route role (#931). */
function offenseBaseWeight(role: MeleeRole, offense: AnimatorOffenseWeights): number {
  return role === 'ranged-setup' ? offense.rangedSetup
    : role === 'opening' ? offense.opening
    : role === 'close' ? offense.close
    : offense.stanceAnswer;
}

const isAttackAbility = (ability: VoluntaryAbility): ability is Attack =>
  ability !== 'walk' && ability !== 'crouch' && ability !== 'block';

const CLOSE_ATTACKS = ANIMATOR_ROUTES.flatMap(route =>
  route.start === 'melee' && route.role === 'close' ? route.abilities.filter(isAttackAbility) : []);

/**
 * The static prerequisites of one request, compiled from the existing melee
 * route table: the crouching kick and the crouching bite need the held crouch,
 * every other route starts from neutral. Nothing here is a second hand-written
 * path list.
 */
export function animatorPath(ability: VoluntaryAbility): readonly VoluntaryAbility[] {
  const route = meleeRoute(ability as Attack);
  return route?.stance === 'crouched' ? ['crouch', ability] : [ability];
}

const routePaths: readonly (readonly VoluntaryAbility[])[] = ANIMATOR_ROUTES.flatMap(route =>
  route.abilities.map(ability => animatorPath(ability)));

/** Every request path of the installed route set, deduplicated by its full prerequisite chain. */
export const ANIMATOR_POLICY_PATHS: readonly (readonly VoluntaryAbility[])[] =
  routePaths.filter((path, index) => routePaths.findIndex(candidate => candidate.join('>') === path.join('>')) === index);

/** Every request the installed route set can start, in path order. */
export const ANIMATOR_POLICY_ABILITIES: readonly VoluntaryAbility[] = [...new Set(ANIMATOR_POLICY_PATHS.flat())];

export class AnimatorBrain implements CpuPolicy {
  private readonly context: CombatContext;
  readonly seat: Seat;
  constructor(context: CombatContext, seat: Seat) { this.context = context; this.seat = seat; }

  /** Restore the approach and timing alongside the seat's repeat guards and special pacing. */
  private get memory(): AnimatorPolicyMemory { return this.context.state.animator[this.seat]; }

  /** Every grant on the request's static path is owned, including the stance entry. */
  private complete(ability: VoluntaryAbility): boolean {
    const granted = this.context.abilities.granted(this.context.state.match[this.seat]);
    return animatorPath(ability).every(prerequisite => granted.includes(prerequisite));
  }

  private closeReach(): number | null {
    if (this.memory.exchange !== 'closing' || !this.complete('walk')) return null;
    const reaches = CLOSE_ATTACKS.filter(kind => this.complete(kind)).map(kind => animatorCloseReach(this.context, kind));
    return reaches.length ? Math.min(...reaches) - BODY_HALF : null;
  }

  /** Whether the live state lets this exact request start now. */
  private live(ability: VoluntaryAbility, view: AnimatorView): boolean {
    const s = this.context.state;
    if (!isAttackAbility(ability)) return this.context.abilities.eligible(s, this.seat, ability);
    if (meleeRoute(ability)?.stance === 'crouched' && !s[seatSlot[this.seat]].crouch) {
      return view.canCrouch && this.context.abilities.eligible(s, this.seat, 'crouch');
    }
    return this.context.abilities.eligible(s, this.seat, ability);
  }

  /**
   * Starts one chosen melee move through the one authorized route start (#716):
   * the shared gate revalidates the grant, the route's stance and the live state
   * at the request itself, and the shared bookkeeping — the light alternation
   * and the series — performs exactly this kind. A started action advances the
   * burst budget (#899): the basic gap before the next offensive start is
   * charged when the action really completes or is interrupted, not here. A
   * started bite remembers its kind and the setup it started under (#908), any
   * other start clears that memory. Any started attack consumes the committed
   * approach (#931) and joins its family to the bounded recency window the
   * weighted draw penalizes.
   */
  private start(kind: Attack, role: MeleeRole, view: AnimatorView): boolean {
    const s = this.context.state, memory = this.memory;
    if (kind === 'animatorClawPounce' && memory.lastWasPounce) return false;
    if (kind === 'animatorAirWheel' && (memory.lastWasAirWheel || memory.airWheelPause > 0)) return false;
    if (kind === 'animatorEdgeReturn' && (memory.lastWasEdgeReturn || memory.edgeReturnPause > 0)) return false;
    if (kind === 'animatorHopDart' && (memory.lastWasHopDart || memory.hopPause > 0)) return false;
    if (kind === 'animatorHopRise' && (memory.lastWasHopRise || memory.hopPause > 0)) return false;
    const edge = kind === 'animatorEdgeReturn' ? edgeReturnPlan(s, this.seat) : undefined;
    if (!requestMelee(this.context, this.seat, kind, edge ? { edge } : {})) return false;
    const window = difficultyProfiles[s.difficulty].animator.offense.recencyWindow;
    memory.lastWasPounce = kind === 'animatorClawPounce';
    memory.lastWasBrick = kind === 'animatorBrickPocket';
    memory.lastBite = isAnimatorBite(kind) ? kind : null;
    memory.lastBiteSetup = isAnimatorBite(kind) ? animatorBiteSetup(view, kind) : null;
    memory.lastWasAirWheel = kind === 'animatorAirWheel';
    if (memory.lastWasAirWheel) memory.airWheelPause = AIR_WHEEL_REUSE_SECONDS;
    memory.lastWasEdgeReturn = kind === 'animatorEdgeReturn';
    if (memory.lastWasEdgeReturn) memory.edgeReturnPause = EDGE_RETURN_REUSE_SECONDS;
    memory.lastWasHopDart = kind === 'animatorHopDart';
    memory.lastWasHopRise = kind === 'animatorHopRise';
    if (memory.lastWasHopDart || memory.lastWasHopRise) memory.hopPause = HOP_REUSE_SECONDS;
    memory.exchange = role === 'opening' ? 'after-opening' : role === 'close' ? 'after-close' : 'neutral';
    memory.burstUsed += 1;
    memory.approach = null;
    memory.recentFamilies = [...memory.recentFamilies, animatorAttackFamily(kind)].slice(-window);
    // The outcome feedback attributes the start to its execution id and to the
    // public setup captured at commitment (#932): the settled result adjusts a
    // family only in this comparable situation.
    const started = s[seatSlot[this.seat]].action;
    memory.pending = [...memory.pending, {
      exec: started?.exec ?? 0, kind, family: animatorAttackFamily(kind),
      setup: animatorOutcomeSetup(view.gap, animatorReach(this.context, kind), view.targetCrouching, view.retreatRoom),
      sawHit: false, sawGuard: false, reached: false, thrown: false, hits: 0, blocked: 0,
    }].slice(-4);
    return true;
  }

  /**
   * Observes the public combat cues of one step and keeps at most one episode
   * per kind (#899). An episode opens at the cue's first observation — the
   * opponent's live contact-capable action names its execution, a recovery
   * inside the pounce punish band names the same execution, a sustained crouch
   * names its stance period — and ends when the cue ends, so a skipped episode
   * stays skipped through repeated observations while a distinct new execution
   * is a distinct new episode. The decision is made once per episode, after the
   * profile's cue reaction delay on the fight clock; paused and hitstop steps
   * advance no clock, so they cannot mature an episode.
   */
  private observe(profile: AnimatorPacingProfile): void {
    const s = this.context.state, me = s[seatSlot[this.seat]], memory = this.memory;
    const p = s[seatSlot[opponentSeat(this.seat)]];
    const standing = p.hp > 0 && p.y === 0 && !p.crouch && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0;
    const threat = incomingThreat(this.context, this.seat);
    if (threat && p.action) {
      const key = `threat:${p.action.exec}`;
      if (!memory.threatEpisode || memory.threatEpisode.key !== key) memory.threatEpisode = { key, since: s.time, decided: false, respond: false };
      this.decide(memory.threatEpisode, profile, true);
    } else memory.threatEpisode = null;
    // The punish cue covers the pounce's own band (#899): a recovery inside
    // that band opens the episode as before.
    const recovering = standing && p.action !== null && Math.abs(p.x - me.x) > POUNCE_MIN_GAP
      && recoveringTarget(this.context, this.seat, animatorReach(this.context, 'animatorClawPounce'));
    if (recovering && p.action) {
      const key = `recover:${p.action.exec}`;
      if (!memory.recoverEpisode || memory.recoverEpisode.key !== key) memory.recoverEpisode = { key, since: s.time, decided: false, respond: false };
      this.decide(memory.recoverEpisode, profile, true);
    } else memory.recoverEpisode = null;
    const crouching = p.hp > 0 && p.y === 0 && !!p.crouch && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0;
    if (crouching) {
      memory.crouchEpisode ??= { key: 'crouch', since: s.time, decided: false, respond: false };
      this.decide(memory.crouchEpisode, profile, false);
    } else memory.crouchEpisode = null;
  }

  /** The episode's single decision: due after the reaction delay. A sustained stance always earns its answer; the skip frequency models missed reads of attack and recovery cues (#899). */
  private decide(episode: AnimatorCueEpisode, profile: AnimatorPacingProfile, skippable: boolean): void {
    if (episode.decided) return;
    if (this.context.state.time - episode.since < profile.cueReactionDelay) return;
    episode.decided = true;
    if (!skippable) { episode.respond = true; return; }
    const memory = this.memory;
    memory.episodeDecisions++;
    episode.respond = memory.episodeDecisions % profile.responseSkipEvery !== 0;
  }

  /** Whether this bite would chain the same kind under the setup it last started in (#908). */
  private repeatsBite(kind: AnimatorBiteKind, view: AnimatorView): boolean {
    const memory = this.memory;
    return memory.lastBite === kind && memory.lastBiteSetup === animatorBiteSetup(view, kind);
  }

  /**
   * Whether the budgeted wait lets this route start now (#899). The wait defers
   * every offensive start; the cornered edge return (#896) is the authored way
   * out of the wall, so it starts inside a gap while its own commitment still
   * pays the burst at its completion or interruption. The open-space return
   * keeps the ordinary offensive wait (#930).
   */
  private gateOpen(routeId: string): boolean {
    if (routeId === 'edgeReturn') return true;
    return this.memory.attackPause <= 0;
  }

  /** A threat episode still awaiting its single decision holds new offense until it resolves: the seat has noticed the cue and does not swing into it (#899). */
  private threatPending(): boolean {
    const threat = this.memory.threatEpisode;
    return threat !== null && !threat.decided;
  }

  /**
   * The crouching bite's close-band flags for the walk (#908, #899): the grant
   * owned, and — separately — the bite legally startable right now, which its
   * repeat guard decides. The observation delay must not walk the seat out of
   * its own close-band answer, and a repeated bite hands the step to the kick
   * band's back-out instead of pressing across the bite's own boundary.
   */
  private biteFlags(): { ownsClose: boolean; answerReady: boolean } {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    const reach = animatorReach(this.context, 'animatorCrouchingBite');
    const gap = Math.abs(p.x - me.x);
    const ownsClose = p.crouch && this.complete('animatorCrouchingBite');
    if (!ownsClose) return { ownsClose: false, answerReady: false };
    const memory = this.memory;
    const answerReady = gap <= reach && (memory.lastBite !== 'animatorCrouchingBite'
      || memory.lastBiteSetup !== animatorBiteSetup(
        { gap, targetCrouching: true, standingBiteReach: 0, crouchingBiteReach: reach }, 'animatorCrouchingBite'));
    return { ownsClose: true, answerReady };
  }

  /** Enters the held crouch through the shared gate: one visible stance step before the kick clip. */
  private enterCrouch(dt: number): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    if (!this.context.abilities.request(s, this.seat, 'crouch', () => { me.crouch = true; })) return false;
    this.context.fighter(slot).motion.move(0, dt);
    return true;
  }

  private plant(dt: number): void {
    this.context.fighter(seatSlot[this.seat]).motion.move(0, dt);
  }

  /**
   * The outcome feedback's bookkeeping (#932): keeps every started execution's
   * tracking current and settles each one exactly once from the normal
   * resolution events. A melee clip settles from its own contact results when
   * it ends; the brick settles only when its released flight is spent, so the
   * projectile's hit or guard after the throw counts for the throw's own
   * execution. A pre-release interruption or replaced window supplies no
   * comparable evidence, a vanished target suppresses a bare whiff, rejected
   * requests never start anything here, and frozen steps change nothing the
   * tracking reads.
   */
  private trackOutcomes(): void {
    const s = this.context.state, memory = this.memory;
    if (memory.pending.length === 0) return;
    const slot = seatSlot[this.seat];
    const me = s[slot], opponent = s[seatSlot[opponentSeat(this.seat)]];
    const keep: AnimatorPendingOutcome[] = [];
    for (const pending of memory.pending) {
      const action = me.action;
      if (action && action.exec === pending.exec) {
        if (action.result === 'hit') pending.sawHit = true;
        else if (action.result === 'block') pending.sawGuard = true;
        if (action.time >= this.context.moves[pending.kind as Attack].windup - 1e-9) pending.reached = true;
      }
      if (pending.kind === 'animatorBrickPocket') {
        // The flight rides the production execution id: the contact event names
        // the outcome, and the landed-hit counters taken at the release settle
        // a contact the seat's own getup step could not observe.
        const flight = s.brickToss.active.find(brick => brick.exec === pending.exec);
        if (flight && !pending.thrown) {
          pending.thrown = true;
          pending.hits = seatRuntime(s, this.seat).hits;
          pending.blocked = seatRuntime(s, opponentSeat(this.seat)).blocked;
        }
        for (const event of s.events) {
          if (event.type !== 'brick' || event.brick?.phase !== 'contact' || event.brick.owner !== slot) continue;
          if (event.brick.outcome === 'hit') pending.sawHit = true;
          else if (event.brick.outcome === 'blocked') pending.sawGuard = true;
        }
        const armed = s.brickToss.pending[slot]?.exec === pending.exec;
        if (flight !== undefined || armed) { keep.push(pending); continue; }
        if (!pending.thrown) continue;
        const hit = pending.sawHit || seatRuntime(s, this.seat).hits > pending.hits;
        const guarded = pending.sawGuard || (!hit && seatRuntime(s, opponentSeat(this.seat)).blocked > pending.blocked);
        this.settle(pending.family, pending.setup, hit ? 'hit' : guarded ? 'guard' : 'whiff');
        continue;
      }
      if (action && action.exec === pending.exec) { keep.push(pending); continue; }
      if (pending.sawHit) this.settle(pending.family, pending.setup, 'hit');
      else if (pending.sawGuard) this.settle(pending.family, pending.setup, 'guard');
      else if (pending.reached && opponent.hp > 0) this.settle(pending.family, pending.setup, 'whiff');
    }
    memory.pending = keep;
  }

  /** Joins one settled attempt to the bounded round-local history (#932); older evidence leaves with it. */
  private settle(family: string, setup: string, result: 'hit' | 'guard' | 'whiff'): void {
    const memory = this.memory;
    const history = difficultyProfiles[this.context.state.difficulty].animator.offense.feedback.history;
    memory.outcomes = [...memory.outcomes, { family, setup, result }].slice(-history);
  }

  /** Whether the outcome feedback currently favors closing on foot into the low bite's band (#932): the kick family's comparable guards reached its threshold in this setup. */
  private kickApproachFavored(view: AnimatorView, feedback: AnimatorOutcomeFeedback): boolean {
    const setup = animatorOutcomeSetup(view.gap, animatorReach(this.context, 'animatorCrouchKick'), view.targetCrouching, view.retreatRoom);
    return offenseOutcomeMultiplier(this.memory.outcomes, animatorAttackFamily('animatorCrouchKick'), setup, feedback) !== undefined;
  }

  /** The bounded per-candidate outcome multiplier of the current draw (#932): neutral for the walk approach and without comparable evidence. */
  private outcomeMultiplier(view: AnimatorView, feedback: AnimatorOutcomeFeedback): ((id: string) => number | undefined) | undefined {
    const memory = this.memory;
    if (memory.outcomes.length === 0) return undefined;
    return id => {
      // Candidate ids are attack kinds or the walk approach; only attacks carry a family.
      if (id === 'walk') return undefined;
      const setup = animatorOutcomeSetup(view.gap, animatorReach(this.context, id as Attack), view.targetCrouching, view.retreatRoom);
      return offenseOutcomeMultiplier(memory.outcomes, animatorAttackFamily(id as Attack), setup, feedback);
    };
  }

  /**
   * Executes one committed decision (#931): the declared stance's crouch entry,
   * the one authorized start, or the walk-in movement. Returns true when the
   * step is spent; false leaves the committed decision standing for the next
   * step — a refused request starts nothing and spends no draw.
   */
  private executeApproach(ability: VoluntaryAbility, role: MeleeRole | 'walk', dt: number, view: AnimatorView): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    if (ability === 'walk') {
      // The held crouch belongs to its situation: a walk-in releases Down exactly like a human.
      if (me.crouch) me.crouch = false;
      // The adaptive bite approach closes on foot into the low bite's band
      // (#932); the neutral walk-in keeps its navigation direction.
      const direction = this.memory.approach?.adaptive === true ? view.toward : view.walkDirection;
      const walk = direction * characterWalkSpeed(s.match[this.seat], this.context.fighters);
      return walk !== 0 && this.context.abilities.request(s, this.seat, 'walk',
        () => this.context.fighter(slot).motion.move(walk, dt));
    }
    if (!isAttackAbility(ability)) return false;
    // The declared stance is the route contract: the crouching kick needs
    // the real held-crouch transition before its clip can start (#716).
    if (meleeRoute(ability)?.stance === 'crouched' && !me.crouch) return this.enterCrouch(dt);
    // The walk role never reaches a start: the `walk` ability returned above.
    return this.start(ability, role as MeleeRole, view);
  }

  step(dt: number): void {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    const memory = this.memory;
    const profile = difficultyProfiles[s.difficulty].animator;
    // The pacing timers spend combat time: a paused host never steps at all and
    // a hitstop step advances no fight clock, so neither can pay down a wait (#899).
    const spend = s.hitstop > 0 ? 0 : dt;
    memory.attackPause = Math.max(0, memory.attackPause - spend);
    memory.airWheelPause = Math.max(0, memory.airWheelPause - spend);
    memory.edgeReturnPause = Math.max(0, memory.edgeReturnPause - spend);
    memory.hopPause = Math.max(0, memory.hopPause - spend);
    this.trackOutcomes();
    this.observe(profile);
    // The held guard is this step's choice; the guard reaction keeps its pose until stun ends.
    if (me.reaction !== 'guard' || me.stun <= 0) me.blocking = false;
    // A live action owns the body: the approved clip plays out on the shared motion rule.
    if (me.action) {
      memory.wasActing = true;
      memory.targetFreeSteps = 0;
      advanceWorkerTravel(this.context, slot, dt);
      return;
    }
    // The offensive action just completed or was interrupted: the basic neutral
    // gap starts now, and a full burst ends in the longer player-actionable
    // yield that also empties the budget (#899).
    if (memory.wasActing) {
      memory.wasActing = false;
      if (memory.burstUsed >= profile.burstMax) {
        memory.attackPause = Math.max(memory.attackPause, profile.burstYield);
        memory.burstUsed = 0;
      } else {
        memory.attackPause = Math.max(memory.attackPause, profile.neutralGap);
      }
    }
    if (memory.exchange === 'after-opening') {
      memory.exchange = 'closing';
    } else if (memory.exchange === 'after-close') {
      memory.exchange = 'neutral';
    }
    const reach = this.closeReach();
    const bite = this.biteFlags();
    const baseView = animatorView(this.context, this.seat, {
      closeReach: reach,
      biteOwnsClose: bite.ownsClose,
      biteAnswerReady: bite.answerReady,
      punishPending: memory.recoverEpisode !== null && !(memory.recoverEpisode.decided && !memory.recoverEpisode.respond),
    });
    const closing = reach !== null && baseView.targetStanding;
    const ownFree = me.y === 0 && me.reaction === null && me.stun <= 0 && me.stop <= 0 && me.dodge <= 0 && !me.dash;
    memory.targetFreeSteps = ownFree && baseView.targetFree ? memory.targetFreeSteps + 1 : 0;
    const view: AnimatorView = {
      ...baseView,
      targetFreeSteps: memory.targetFreeSteps,
      airWheelSpent: memory.lastWasAirWheel || memory.airWheelPause > 0,
      brickSpent: memory.lastWasBrick,
      threatResponse: memory.threatEpisode?.respond === true,
      stanceResponse: memory.crouchEpisode?.respond === true,
      punishResponse: memory.recoverEpisode?.respond === true,
      punishPending: memory.recoverEpisode !== null && !(memory.recoverEpisode.decided && !memory.recoverEpisode.respond),
      // The dart's advancing branch covers the band only when the wheel's own
      // route cannot start (#917): the brain computes the wheel's readiness from
      // the same memory guards and live window the wheel route reads.
      airWheelReady: this.complete('animatorAirWheel') && !memory.lastWasAirWheel && memory.airWheelPause <= 0
        && baseView.targetFree && memory.targetFreeSteps >= 2
        && baseView.gap > baseView.highKickReach - BODY_HALF && baseView.gap <= baseView.airWheelReach,
    };
    // A low punch that misses the resting body can still catch the extended feet in startup.
    const exposed = s.tactics[this.seat].family === 'low' && crouchKickInRange(view) && this.complete('animatorCrouchKick');
    // The committed decision survives only while its premise holds (#931): an
    // undecided threat or the bounded timeout ends it, and the walk-in also ends
    // when its forward movement stops being productive or the target leaves its
    // standing stance. The deadline is fight time, so frozen steps spend none of it.
    if (ownFree && answerPressure(this.context, this.seat, dt, gap => {
      const hand = view.hand === 'jab' ? 'animatorLightLeft' : 'animatorLightRight';
      if (this.threatPending() || !this.gateOpen('close')) return false;
      if (exposed) return this.start('animatorCrouchKick', 'stance-answer', view);
      if (gap <= animatorReach(this.context, hand)) return this.start(hand, 'close', view);
      // A blocked long kick leaves the target outside the swipes. Cross that gap in the air.
      return view.targetRecovering && view.targetStanding && gap <= view.airWheelReach
        && this.complete('animatorAirWheel') && this.start('animatorAirWheel', 'opening', view);
    }, exposed)) return;
    if (ownFree && memory.lastBite && memory.attackPause > 0 && memory.approach === null && !closing && !this.threatPending() && resetDistance(this.context, this.seat, 'animator', dt)) return;
    const approach = memory.approach;
    if (approach !== null) {
      if (this.threatPending() || s.time > approach.until) memory.approach = null;
      else if (approach.id === 'walk') {
        if (approach.adaptive === true) {
          // The adaptive bite approach stands while its own premise holds
          // (#932): the target still crouches beyond the low bite's own reach.
          if (!view.targetCrouching || view.gap <= view.crouchingBiteReach) memory.approach = null;
        } else if (!view.targetStanding || view.walkDirection !== view.toward) memory.approach = null;
      }
    }
    // The installed route set, in priority order. The defensive answers — the
    // reactive guard, the decided punishes and the cornered edge return — fire
    // at their installed priority when their conditions apply. Every remaining
    // offensive candidate is pooled for the shared weighted decision (#931):
    // one committed tactical decision is drawn once and executed on the
    // following steps, while a budgeted wait or an undecided threat holds the
    // step instead of drawing.
    const pool: OffenseEntry[] = [];
    let deferred = false;
    for (const route of ANIMATOR_ROUTES) {
      if (closing && route.start === 'melee' && (route.role !== 'close' || view.gap > reach)) continue;
      if (route.id === 'clawPounce' && memory.lastWasPounce) continue;
      if (route.id === 'brickToss' && memory.lastWasBrick) continue;
      if (route.id === 'airWheel' && (memory.lastWasAirWheel || memory.airWheelPause > 0)) continue;
      if (route.id === 'hopDart' && (memory.lastWasHopDart || memory.hopPause > 0)) continue;
      if (route.id === 'hopRise' && (memory.lastWasHopRise || memory.hopPause > 0)) continue;
      if (route.id === 'standingBite' && this.repeatsBite('animatorStandingBite', view)) continue;
      if (route.id === 'crouchingBite' && this.repeatsBite('animatorCrouchingBite', view)) continue;
      if ((route.id === 'edgeReturn' || route.id === 'edgeReturnOpen')
        && (memory.lastWasEdgeReturn || memory.edgeReturnPause > 0)) continue;
      const candidates = route.candidates(view)
        .filter(ability => route.abilities.includes(ability) && this.complete(ability));
      if (route.start === 'melee') {
        // A deferred window owns the step before any later route acts (#899),
        // exactly like the first-legal order the draw replaces.
        if (deferred) { this.plant(dt); return; }
        // The reactive punishes are decided answers, not drawn choices (#931):
        // a decided recovery episode fires the pounce, a recovering target in
        // the dart's band fires the dart, and the cornered escape answers the
        // corridor — each at its installed priority, and each only while no
        // higher-priority route already pooled a candidate, so the draw never
        // reorders the installed route set.
        const punish = route.id === 'clawPounce' ? view.targetRecovering && view.punishResponse
          : route.id === 'hopDart' ? view.targetRecoveringDart : false;
        if (punish || route.id === 'edgeReturn') {
          if (pool.length > 0) continue;
          const ability = candidates.filter(candidate => this.live(candidate, view))[0];
          if (ability === undefined || !isAttackAbility(ability)) continue;
          if (this.start(ability, route.role, view)) return;
          this.plant(dt);
          return;
        }
        for (const ability of candidates) {
          if (!isAttackAbility(ability)) continue;
          if (!this.live(ability, view)) {
            // The seat's own guard reaction holds the armed crouch: the crouched
            // answer starts when the blockstun releases, so that window owns
            // the step instead of releasing the stance mid-reaction (#917).
            if (me.reaction === 'guard' && meleeRoute(ability)?.stance === 'crouched') deferred = true;
            continue;
          }
          if (!this.gateOpen(route.id) || this.threatPending()) { deferred = true; continue; }
          pool.push({ route, ability, role: route.role });
        }
        continue;
      }
      const ability = candidates[0];
      if (ability === undefined) continue;
      if (route.start === 'block') {
        if (this.context.abilities.request(s, this.seat, 'block', () => { me.blocking = true; me.crouch = view.threatLow; })) return;
        continue;
      }
      if (route.start === 'walk') {
        if (deferred) { this.plant(dt); return; }
        if (pool.length > 0) continue;
        // A committed walk approach owns the seat's movement (#931, #932): the
        // route's navigation walk yields to it instead of fighting its
        // direction inside the bands the navigation would leave.
        if (memory.approach !== null && memory.approach.id === 'walk') continue;
        // The held crouch belongs to its situation: when no crouching route owns
        // the step, the seat releases Down exactly like a human.
        if (me.crouch) me.crouch = false;
        const walk = view.walkDirection * characterWalkSpeed(s.match[this.seat], this.context.fighters);
        if (walk !== 0 && this.context.abilities.request(s, this.seat, 'walk',
          () => this.context.fighter(slot).motion.move(walk, dt))) return;
      }
    }
    // A committed attack executes when its route still offers it; a closed
    // window invalidates the decision without a redraw (#931). A refused start
    // keeps the committed decision for the next step: hard refusals spend no
    // draw state.
    if (memory.approach !== null && memory.approach.id !== 'walk') {
      const committed = memory.approach;
      const entry = pool.find(candidate => candidate.ability === committed.id);
      if (entry === undefined) memory.approach = null;
      else if (this.executeApproach(entry.ability, entry.role, dt, view)) return;
      else { this.plant(dt); return; }
    }
    // The committed walk-in owns the step: movement only, no attack or burst slot (#931).
    if (memory.approach !== null && memory.approach.id === 'walk') {
      if (this.executeApproach('walk', 'walk', dt, view)) return;
      memory.approach = null;
      this.plant(dt);
      return;
    }
    if (pool.length === 0) { this.plant(dt); return; }
    // The finite walk-in approach is a choice in the same decision (#931):
    // beyond the close bands, with a productive forward walk toward a band and
    // a real attack alternative, closing on foot competes with the attacks.
    const entries: OffenseEntry[] = [...pool];
    if (view.targetStanding && view.walkDirection === view.toward
      && view.gap > Math.max(view.leftReach, view.rightReach)) {
      entries.push({ route: walkRoute, ability: 'walk', role: 'walk' });
    }
    // The adaptive bite approach (#932): sustained comparable guards on the
    // crouching target's kick answer favor closing on foot into the low bite's
    // own band, while the bite itself stays eligible only once it can reach.
    if (view.targetCrouching && view.gap > view.crouchingBiteReach
      && this.kickApproachFavored(view, profile.offense.feedback)) {
      entries.push({ route: walkRoute, ability: 'walk', role: 'walk', adaptive: true });
    }
    let entry: OffenseEntry;
    if (entries.length === 1) {
      // Exactly one useful choice: take it when the gates permit, spending no draw (#931).
      entry = entries[0];
    } else {
      // Several useful choices compete in the seeded weighted draw (#931). The
      // bounded outcome feedback (#932) scales each candidate by its family's
      // comparable history; without comparable evidence every candidate
      // competes at its scored weight.
      const scored: OffenseCandidate[] = entries.map(candidate => {
        const base = candidate.role === 'walk' ? profile.offense.approach
          : offenseBaseWeight(candidate.role, profile.offense);
        const weight = isAttackAbility(candidate.ability)
          ? scoredOffenseWeight(base, animatorAttackFamily(candidate.ability), memory.recentFamilies, profile.offense.recencyPenalty)
          : base;
        return { id: candidate.ability, weight };
      });
      const drawn = drawOffense(scored, memory.rngState, this.outcomeMultiplier(view, profile.offense.feedback));
      if (drawn === null) { this.plant(dt); return; }
      memory.rngState = drawn.rngState;
      entry = entries[drawn.index];
    }
    memory.approach = entry.adaptive === true
      ? { id: entry.ability, role: entry.role, until: s.time + profile.offense.approachTimeout, adaptive: true }
      : { id: entry.ability, role: entry.role, until: s.time + profile.offense.approachTimeout };
    if (this.executeApproach(entry.ability, entry.role, dt, view)) return;
    if (entry.ability === 'walk') memory.approach = null;
    this.plant(dt);
  }
}
