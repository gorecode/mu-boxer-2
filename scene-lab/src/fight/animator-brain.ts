import type { VoluntaryAbility } from './abilities.ts';
import { edgeReturnPlan, requestMelee } from './abilities.ts';
import { characterWalkSpeed } from './character.ts';
import { combatData, RANGED_ATTACK_IDS } from './combat-data.ts';
import { meleeRoute, type LightHand } from './commands.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy } from './cpu-policy.ts';
import { difficultyProfiles } from './difficulty.ts';
import { fighterGeometry, overlaps } from './geometry.ts';
import { hopPlan, type Attack } from './moves.ts';
import { brickReach } from './bricks.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { AnimatorPolicyMemory, Seat } from './types.ts';
import { advanceWorkerTravel } from './worker-motion.ts';

/**
 * The named CPU policy of the Animator (#857). It drives either CPU seat through
 * the shared gate with the registered kit alone: close the distance on foot,
 * alternate the approved claw swipes — the Heavy hand attacks (#894) — at legal
 * range, extend the standing band with the approved high kick beyond the swipes'
 * reach, hop forward with the Air Wheel from just beyond the high-kick band on
 * a bounded reuse interval, open the mid and long range beyond the melee bands
 * with the approved brick throw and hand the engagement to the pounce once the
 * ranged opener is spent, answer a grounded crouching target with the crouching
 * two-foot kick from the band its zone reaches, guard a live contact-capable
 * threat (low against a low strike) or back off a spent one, and pace every
 * offensive start with the existing difficulty profiles. The off-screen edge
 * return (#896) covers the same standing band as the brick when that opener is
 * on its own reuse: the corridor check gates it, and the bounded reuse interval
 * paces the side switches so an unchanged setup never repeats it every turn.
 * Selection and the tied-round reachability read one
 * installed route set; each start is the one authorized melee start or the
 * shared voluntary request, so a CPU decision obeys exactly the contract of a
 * human button.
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

/** The closest gap at which a kick's active zone can still touch the opposing body. */
function kickMinGap(context: CombatContext, kind: Attack): number {
  const left = Math.min(...context.moves[kind].cels
    .filter(cel => cel.phase === 'active')
    .flatMap(cel => cel.hit.map(box => box.left)));
  return (Number.isFinite(left) ? left : 0) - BODY_HALF;
}

/** The live view one route's tactical window reads; computed once per policy step. */
export interface AnimatorView {
  readonly gap: number;
  /** Sign of the opponent's displacement: +1 when the opponent is to the right. */
  readonly toward: number;
  /** The current hand of the shared light alternation. */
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
  readonly leftReach: number;
  readonly rightReach: number;
  readonly kickReach: number;
  readonly highKickReach: number;
  readonly airWheelReach: number;
  readonly kickMin: number;
  readonly pounceMin: number;
  readonly pounceReach: number;
  /** The far band the brick throw commits to: beyond it the walk owns the step. */
  readonly brickReach: number;
  /** The off-screen edge return's corridor exists right now: the departure edge and the landing behind the target both check out (#896). */
  readonly edgeCorridor: boolean;
  /** Legal distance behind this seat before the arena wall in its current facing. */
  readonly retreatRoom: number;
  readonly walkDirection: number;
}

/**
 * Whether the opponent's live action is a melee strike that can still connect on
 * this seat's current hurt envelope. The route reads only the real action state,
 * live geometry and facing; a ranged action and an already-resolved single
 * contact are not threats.
 */
function incomingThreat(context: CombatContext, seat: Seat): { low: boolean } | null {
  const s = context.state, slot = seatSlot[seat];
  const me = s[slot], p = s[seatSlot[opponentSeat(seat)]], action = p.action;
  if (!action || me.hp <= 0 || p.hp <= 0) return null;
  if (RANGED_ATTACK_IDS.includes(action.kind)) return null;
  const move = context.moves[action.kind];
  if (action.time > move.windup + move.active + 1e-9) return null;
  if (action.connected && !move.strikes) return null;
  const hurt = fighterGeometry(me, false, context.moves, s.match[seat], context.fighters).hurt;
  const connects = move.cels.some(cel => cel.phase === 'active' && cel.hit.some(box => {
    const world = {
      left: p.x + (p.facing === 1 ? box.left : -box.right),
      right: p.x + (p.facing === 1 ? box.right : -box.left),
      bottom: p.y + box.bottom,
      top: p.y + box.top,
    };
    return hurt.some(part => overlaps(world, part));
  }));
  return connects ? { low: move.level === 'low' } : null;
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

/** The Animator's walking direction: reopen the kick band, back off a spent threat or close on foot. */
function walkDirection(view: AnimatorView): number {
  if (view.threatRecovering && view.retreatRoom > 0) return -view.toward;
  if (view.targetCrouching) {
    if (view.gap < view.kickMin) {
      const missingRoom = view.kickMin - view.gap;
      return view.retreatRoom + 1e-9 < missingRoom ? view.toward : -view.toward;
    }
    return view.gap <= view.kickReach - BODY_HALF ? 0 : view.toward;
  }
  if (view.threatRecovering) return 0;
  const reach = Math.max(view.hand === 'jab' ? view.leftReach : view.rightReach, view.highKickReach - BODY_HALF);
  return view.gap > reach ? view.toward : 0;
}

/** The live view of one seat; the route windows read only this. */
export function animatorView(context: CombatContext, seat: Seat): AnimatorView {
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
  const view: AnimatorView = {
    gap: Math.abs(p.x - me.x),
    toward,
    hand: rt.lightHand,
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
    leftReach: animatorReach(context, 'animatorLightLeft'),
    rightReach: animatorReach(context, 'animatorLightRight'),
    kickReach: animatorReach(context, 'animatorCrouchKick'),
    highKickReach,
    airWheelReach: animatorAirWheelReach(context),
    kickMin: kickMinGap(context, 'animatorCrouchKick'),
    pounceMin: POUNCE_MIN_GAP,
    pounceReach,
    brickReach,
    edgeCorridor: edgeReturnPlan(s, seat) !== null,
    retreatRoom: toward > 0 ? me.x - combatData.arena.minX : toward < 0 ? combatData.arena.maxX - me.x : 0,
    walkDirection: 0,
  };
  return { ...view, walkDirection: walkDirection(view) };
}

/** How one executable route starts; the brain owns the dispatch of the shared start. */
export type AnimatorRouteStart = 'melee' | 'block' | 'walk';

export interface AnimatorRoute {
  readonly id: string;
  readonly start: AnimatorRouteStart;
  /** Lower runs first; an incomplete higher route never blocks a lower one. */
  readonly priority: number;
  /** Every request this route can start; the static path set is compiled from it. */
  readonly abilities: readonly VoluntaryAbility[];
  /** The tactical candidates in preference order, empty while the window is closed. */
  readonly candidates: (view: AnimatorView) => readonly VoluntaryAbility[];
}

const guardRoute = (id: string, priority: number, open: (view: AnimatorView) => boolean): AnimatorRoute => ({
  id, start: 'block', priority, abilities: ['block'],
  candidates: view => open(view) ? ['block'] : [],
});

/**
 * The installed Animator route set, ordered for selection: the low guard, the
 * standing guard, the brick throw against a standing target beyond the melee
 * bands and inside the arc's own reach — the long-range opener — the pounce
 * against a standing target in its approach band or recovery punish reach once
 * the ranged opener is spent, the crouching kick against a grounded crouching
 * target inside its zone band, the alternating swipes against a standing
 * target inside the current hand's reach, the high kick, the forward-hop Air
 * Wheel against a standing target just beyond the high-kick band inside its
 * measured hop contact reach, the off-screen edge return against a standing
 * target in that same band when the brick opener is on its own reuse and the
 * departure/landing corridor checks out — the cornered escape that jumps past
 * the target and strikes from behind its starting side (#896) — and the shared
 * walk. The Air
 * Wheel is a bounded advancing alternative: it never opens inside the high-kick
 * band, never starts consecutively and respects its reuse interval. The edge
 * return is a bounded side-switching alternative with the same kind of reuse
 * pacing. Every melee candidate is filtered by its owned static path and live
 * eligibility before the first one is taken — the brick's one-live limit and
 * release cooldown refuse through that same filter.
 */
export const ANIMATOR_ROUTES: readonly AnimatorRoute[] = [
  guardRoute('lowGuard', 0, view => view.incomingThreat && view.threatLow && view.canBlock),
  guardRoute('highGuard', 1, view => view.incomingThreat && !view.threatLow && view.canBlock),
  {
    id: 'brickToss', start: 'melee', priority: 8, abilities: ['animatorBrickPocket'],
    candidates: view => {
      if (!view.targetStanding) return [];
      // The advancing Air Wheel keeps its own measured hop band: the brick
      // opens beyond it, so the two ranged routes never compete at one gap.
      const edge = Math.max(view.leftReach, view.rightReach, view.highKickReach - BODY_HALF, view.airWheelReach);
      return view.gap > edge && view.gap <= view.brickReach ? ['animatorBrickPocket'] : [];
    },
  },
  {
    id: 'clawPounce', start: 'melee', priority: 9, abilities: ['animatorClawPounce'],
    candidates: view => {
      if (!view.targetStanding) return [];
      const band = view.gap > view.pounceMin && view.gap <= view.pounceReach;
      const approach = band && !view.targetRecovering;
      const punish = band && view.targetRecovering;
      return approach || punish ? ['animatorClawPounce'] : [];
    },
  },
  {
    id: 'crouchKick', start: 'melee', priority: 10, abilities: ['animatorCrouchKick'],
    candidates: view => view.targetCrouching && view.gap >= view.kickMin && view.gap <= view.kickReach - BODY_HALF
      ? ['animatorCrouchKick'] : [],
  },
  {
    id: 'edgeReturn', start: 'melee', priority: 10.5, abilities: ['animatorEdgeReturn'],
    candidates: view => view.targetStanding && view.edgeCorridor && view.gap <= view.brickReach
      ? ['animatorEdgeReturn'] : [],
  },
  {
    id: 'swipes', start: 'melee', priority: 11, abilities: ['animatorLightLeft', 'animatorLightRight'],
    candidates: view => {
      if (!view.targetStanding) return [];
      const preferred = view.hand === 'jab' ? 'animatorLightLeft' : 'animatorLightRight';
      const other = view.hand === 'jab' ? 'animatorLightRight' : 'animatorLightLeft';
      const reachOf = (kind: Attack): number => kind === 'animatorLightLeft' ? view.leftReach : view.rightReach;
      if (view.gap <= reachOf(preferred)) return [preferred];
      return view.gap <= reachOf(other) ? [other] : [];
    },
  },
  {
    id: 'highKick', start: 'melee', priority: 12, abilities: ['animatorHighKick'],
    candidates: view => view.targetStanding && view.gap > Math.max(view.leftReach, view.rightReach)
      && view.gap <= view.highKickReach - BODY_HALF ? ['animatorHighKick'] : [],
  },
  {
    id: 'airWheel', start: 'melee', priority: 13, abilities: ['animatorAirWheel'],
    candidates: view => view.targetFree && view.targetFreeSteps >= 2
      && view.gap > view.highKickReach - BODY_HALF && view.gap <= view.airWheelReach ? ['animatorAirWheel'] : [],
  },
  { id: 'walk', start: 'walk', priority: 900, abilities: ['walk'], candidates: view => view.walkDirection !== 0 ? ['walk'] : [] },
];

const isAttackAbility = (ability: VoluntaryAbility): ability is Attack =>
  ability !== 'walk' && ability !== 'crouch' && ability !== 'block';

/**
 * The static prerequisites of one request, compiled from the existing melee
 * route table: the crouching kick needs the held crouch, every other route
 * starts from neutral. Nothing here is a second hand-written path list.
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
  /** Seconds before the next offensive start; the existing difficulty profiles pace it. */
  private pause = 0;
  /** The Air Wheel never starts consecutively and respects its bounded reuse interval. */
  private lastWasAirWheel = false;
  private airWheelPause = 0;
  /** The edge return never starts consecutively and paces its side switches on a bounded reuse interval (#896). */
  private lastWasEdgeReturn = false;
  private edgeReturnPause = 0;
  /** Consecutive free-control fixed steps; the Air Wheel leaves one actionless step first. */
  private targetFreeSteps = 0;
  constructor(context: CombatContext, seat: Seat) { this.context = context; this.seat = seat; }

  /** This seat's own repeat-guard memory in the shared DTO (#906); a restored moment carries it. */
  private get memory(): AnimatorPolicyMemory { return this.context.state.animator[this.seat]; }

  /** Every grant on the request's static path is owned, including the stance entry. */
  private complete(ability: VoluntaryAbility): boolean {
    const granted = this.context.abilities.granted(this.context.state.match[this.seat]);
    return animatorPath(ability).every(prerequisite => granted.includes(prerequisite));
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
   * and the series — performs exactly this kind. A started action opens the
   * difficulty-paced wait before the next offensive start.
   */
  private start(kind: Attack): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], memory = this.memory;
    if (kind === 'animatorClawPounce' && memory.lastWasPounce) return false;
    if (kind === 'animatorAirWheel' && (this.lastWasAirWheel || this.airWheelPause > 0)) return false;
    if (kind === 'animatorEdgeReturn' && (this.lastWasEdgeReturn || this.edgeReturnPause > 0)) return false;
    const edge = kind === 'animatorEdgeReturn' ? edgeReturnPlan(s, this.seat) : undefined;
    if (!requestMelee(this.context, this.seat, kind, edge ? { edge } : {})) return false;
    memory.lastWasPounce = kind === 'animatorClawPounce';
    memory.lastWasBrick = kind === 'animatorBrickPocket';
    this.lastWasAirWheel = kind === 'animatorAirWheel';
    if (this.lastWasAirWheel) this.airWheelPause = AIR_WHEEL_REUSE_SECONDS;
    this.lastWasEdgeReturn = kind === 'animatorEdgeReturn';
    if (this.lastWasEdgeReturn) this.edgeReturnPause = EDGE_RETURN_REUSE_SECONDS;
    const stage = me.hp <= me.maxHp / 3 ? 3 : me.hp <= me.maxHp * 2 / 3 ? 2 : 1;
    this.pause = difficultyProfiles[s.difficulty].actDelay[stage - 1];
    return true;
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

  step(dt: number): void {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    this.pause = Math.max(0, this.pause - dt);
    this.airWheelPause = Math.max(0, this.airWheelPause - dt);
    this.edgeReturnPause = Math.max(0, this.edgeReturnPause - dt);
    // The held guard is this step's choice; the guard reaction keeps its pose until stun ends.
    if (me.reaction !== 'guard' || me.stun <= 0) me.blocking = false;
    // A live action owns the body: the approved clip plays out on the shared motion rule.
    if (me.action) {
      this.targetFreeSteps = 0;
      advanceWorkerTravel(this.context, slot, dt);
      return;
    }
    const baseView = animatorView(this.context, this.seat);
    const ownFree = me.y === 0 && me.reaction === null && me.stun <= 0 && me.stop <= 0 && me.dodge <= 0 && !me.dash;
    this.targetFreeSteps = ownFree && baseView.targetFree ? this.targetFreeSteps + 1 : 0;
    const view: AnimatorView = { ...baseView, targetFreeSteps: this.targetFreeSteps };
    // The installed route set, in priority order. Candidates are filtered for
    // the whole static path and live eligibility before the first one is taken;
    // the difficulty-paced wait defers every offensive start, never the defense.
    for (const route of ANIMATOR_ROUTES) {
      if (route.id === 'clawPounce' && this.memory.lastWasPounce) continue;
      if (route.id === 'brickToss' && this.memory.lastWasBrick) continue;
      if (route.id === 'airWheel' && (this.lastWasAirWheel || this.airWheelPause > 0)) continue;
      if (route.id === 'edgeReturn' && (this.lastWasEdgeReturn || this.edgeReturnPause > 0)) continue;
      const candidates = route.candidates(view)
        .filter(ability => route.abilities.includes(ability) && this.complete(ability))
        .filter(ability => route.start !== 'melee' || (this.pause <= 0 && this.live(ability, view)));
      const ability = candidates[0];
      if (ability === undefined) continue;
      if (route.start === 'block') {
        if (this.context.abilities.request(s, this.seat, 'block', () => { me.blocking = true; me.crouch = view.threatLow; })) return;
        continue;
      }
      if (route.start === 'melee') {
        if (!isAttackAbility(ability)) continue;
        // The declared stance is the route contract: the crouching kick needs
        // the real held-crouch transition before its clip can start (#716).
        if (meleeRoute(ability)?.stance === 'crouched' && !me.crouch) {
          if (this.enterCrouch(dt)) return;
          this.plant(dt);
          return;
        }
        if (this.start(ability)) return;
        this.plant(dt);
        return;
      }
      if (route.start === 'walk') {
        // The held crouch belongs to its situation: when no crouching route owns
        // the step, the seat releases Down exactly like a human.
        if (me.crouch) me.crouch = false;
        const walk = view.walkDirection * characterWalkSpeed(s.match[this.seat], this.context.fighters);
        if (walk !== 0 && this.context.abilities.request(s, this.seat, 'walk',
          () => this.context.fighter(slot).motion.move(walk, dt))) return;
      }
    }
    if (me.crouch) me.crouch = false;
    this.plant(dt);
  }
}
