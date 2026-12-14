import type { VoluntaryAbility } from './abilities.ts';
import { characterWalkSpeed } from './character.ts';
import { combatData } from './combat-data.ts';
import { comboWindup, continuesRecipe, lightHandOf, lightKindOf, maxChain, startsRecipe } from './commands.ts';
import type { CombatContext } from './context.ts';
import type { CpuPolicy } from './cpu-policy.ts';
import { startDogSummon } from './dog.ts';
import { folderReady, folderReach, startFolder } from './folder.ts';
import { specialReady } from './cooldowns.ts';
import type { Attack } from './moves.ts';
import { shotAmmo, shotDownInRange, shotInRange, startShot } from './shot.ts';
import { opponentSeat, seatRuntime, seatSlot } from './state.ts';
import type { Seat } from './types.ts';
import { advanceWorkerTravel } from './worker-motion.ts';

/**
 * Provisional distance band of the campaign Officer (#504). Above the outer edge he
 * closes the gap, below the inner edge he backs off, and the wide middle band holds:
 * the band's width is the hysteresis, so the two directions cannot alternate on its
 * boundaries. Both directions stay reachable in play — retreating opens the distance
 * and pressing in closes it.
 */
export const officerApproachAbove = 520;
export const officerRetreatBelow = 300;

/**
 * The request paths of the Officer policy: one route from neutral to a
 * voluntary ability. Every grant on a path is required for the brain to reach
 * its end, so a linked follow-up counts only with its landed starter and a
 * crouching clip only with the held-crouch entry (#709). Single-entry paths
 * start from neutral. The baton return follows the catalog's `baton-return`
 * recipe.
 */
export const OFFICER_POLICY_PATHS: readonly (readonly VoluntaryAbility[])[] = [
  ['walk'], ['crouch'], ['shot'], ['shotDown'], ['folder'], ['dogSummon'],
  ['lightLeft'], ['lightRight'], ['baton'], ['baton', 'batonReturn'],
  ['crouch', 'batonUpper'], ['batonUpperStand'], ['batonLunge'],
  ['crouch', 'officerCrouchPunch'], ['crouch', 'officerCrouchKick'], ['crouch', 'officerSweep'],
  ['officerLeadKick'], ['officerRearKick'],
];

/**
 * Every voluntary ability this policy can request for its seat, derived from
 * its paths: walking, the held crouch of the close melee answer, both approved
 * shots, the Case Closed folder throw, the repeatable shepherd call and the
 * melee kit he owns — the standing kit (#695) and the crouching low/launcher
 * kit (#696). The tied-round rule intersects this declaration with the
 * fighter's grants (#626) and keeps a dependent request reachable only through
 * its whole path (#709).
 */
export const OFFICER_POLICY_ABILITIES: readonly VoluntaryAbility[] = [...new Set(OFFICER_POLICY_PATHS.flat())];

/**
 * Whether the forward situation offers the paced CPU a useful straight shot (#521): the
 * standing opponent inside the authored band, neither crouching under the high
 * line nor down, invulnerable or already beaten. The gate revalidates grant,
 * stance and magazine at the request itself; this read only chooses the moment.
 * The policy reads its own seat and the opposing one (#544).
 */
export function officerShotOpportunity(context: CombatContext, seat: Seat): boolean {
  const s = context.state, p = s[seatSlot[opponentSeat(seat)]];
  if (shotAmmo(s, seat) <= 0 || !shotInRange(s, seat)) return false;
  return p.hp > 0 && p.y === 0 && !p.crouch && p.reaction === null && p.invulnerable <= 0;
}

/**
 * Whether the descending query of the downward aim (#522) reaches the opposing body
 * right now: a grounded crouching target whose hurt geometry the predicted path
 * intersects, neither down, invulnerable nor already beaten. The shared magazine
 * and the live gate are revalidated at the request itself; this read only chooses the aim.
 */
export function officerShotDownOpportunity(context: CombatContext, seat: Seat): boolean {
  const s = context.state, p = s[seatSlot[opponentSeat(seat)]];
  if (shotAmmo(s, seat) <= 0 || !shotDownInRange(context, seat)) return false;
  return p.hp > 0 && p.y === 0 && p.crouch && p.reaction === null && p.invulnerable <= 0;
}

/**
 * Whether the medium band beyond the closing lunge (#733) offers the Case Closed
 * throw: a grounded standing opponent whose center is outside the lunge's authored
 * strike plus slide reach, still inside the folder's own release point plus travel,
 * neither down, invulnerable nor already beaten, and no folder of this very seat in
 * the air. The gun keeps its own priority above this band; the gate revalidates the
 * grant, the stance and the one-live limit at the request itself.
 */
export function officerFolderOpportunity(context: CombatContext, seat: Seat): boolean {
  const s = context.state, f = s[seatSlot[seat]], p = s[seatSlot[opponentSeat(seat)]];
  const lunge = context.moves.batonLunge;
  const lungeReach = lunge.range + (lunge.slide?.distance ?? 0);
  const gap = (p.x - f.x) * f.facing;
  // A live shepherd of this seat owns its own exchange (#713): the folder is not
  // stacked on the same bite, so the approved Warmup timeline keeps its window.
  if (s.dogSummon.active[seatSlot[seat]] !== null) return false;
  if (!folderReady(s, seat) || gap <= lungeReach || gap > folderReach) return false;
  return p.hp > 0 && p.y === 0 && !p.crouch && p.reaction === null && p.invulnerable <= 0;
}

/**
 * The standing melee choice of the close-range fallback, read from real attack
 * reach (#695): close launchers first, alternating standing lights inside their
 * own reach, then the short baton swing, with the rear straight as the long
 * standing kick. The closing baton lunge opens the band beyond the rear kick
 * (#734): its reach is the authored strike plus the declared slide distance, so
 * the policy only commits when the lunge can actually arrive. Each band is
 * inside the chosen move's catalog reach, so the body never commits to a swing
 * that cannot arrive.
 */
function officerMeleeChoice(context: CombatContext, seat: Seat, gap: number): Attack | null {
  const s = context.state, rt = seatRuntime(s, seat);
  const light = lightKindOf(rt.lightHand, true);
  // The one move that declares a slide; every other standing move's reach is
  // its authored zone, so only the lunge gains its closing distance here.
  const reach = (kind: Attack): number => context.moves[kind].range + (context.moves[kind].slide?.distance ?? 0);
  const band = gap <= 240 ? 'batonUpperStand' as const
    : gap <= 265 ? 'officerLeadKick' as const
    : gap <= context.moves.lightRight.range ? light
    : gap <= context.moves.lightLeft.range ? light === 'lightLeft' ? 'lightLeft' as const : 'baton' as const
    : gap <= context.moves.baton.range ? 'baton' as const
    : gap <= context.moves.officerRearKick.range ? 'officerRearKick' as const
    : gap <= reach('batonLunge') ? 'batonLunge' as const
    : null;
  // A band whose move is not granted or live right now falls back to another
  // granted standing option still inside its own reach; a partial kit stays quiet
  // rather than borrowing a move the fighter does not own.
  const available = context.abilities.available(s, seat);
  const order: readonly Attack[] = [band, 'batonUpperStand', 'officerLeadKick', 'lightLeft', 'lightRight', 'baton', 'officerRearKick', 'batonLunge']
    .filter((kind): kind is Attack => kind !== null);
  return order.find(kind => gap <= reach(kind) && available.includes(kind)) ?? null;
}

/** Close crouch bands (#696): each band sits inside the chosen low clip's catalog reach. */
const CROUCH_PUNCH_GAP = 240;
const CROUCH_KICK_GAP = 310;

/**
 * The crouching choice of the close-range answer (#696), read from the
 * crouching target's guard and the same real attack reach as the standing kit.
 * A held low guard covers the low line, so the overhead crouching launcher is
 * the move that beats it; on an unguarded crouching target the three shipped
 * lows split by reach — the fast punch at the closest band, the short low kick
 * in the middle and the sweep at the outer edge, whose existing knockdown ends
 * the exchange. A band the seat does not own (or a guarded target beyond the
 * launcher) starts nothing and leaves the ordinary walk.
 */
function officerCrouchChoice(context: CombatContext, seat: Seat, gap: number): Attack | null {
  const s = context.state, p = s[seatSlot[opponentSeat(seat)]];
  const kind: Attack | null = p.blocking
    ? (gap <= context.moves.batonUpper.range ? 'batonUpper' : null)
    : gap <= CROUCH_PUNCH_GAP ? 'officerCrouchPunch'
    : gap <= CROUCH_KICK_GAP ? 'officerCrouchKick'
    : gap <= context.moves.officerSweep.range ? 'officerSweep'
    : null;
  return kind !== null && context.abilities.declares(s.match[seat], kind) ? kind : null;
}

/**
 * Campaign policy of the District Officer (#497/#504/#521/#522/#695/#696). He
 * owns ground walking, the held crouch, both approved shots, the repeatable
 * shepherd call and both melee kits in the production grant, so the shared gate
 * answers every other request with idle; each step revalidates the request and
 * its live eligibility before the body moves or the gun fires. The shots ride
 * the same gate through the ordinary request path: he asks only while his
 * magazine holds, the shared cooldown allows another attempt and the chosen aim
 * sees its target — the horizontal band for a standing opponent, the descending
 * query for a crouching one — and a refused request never invents an ungranted
 * attack. When every special the fighter owns is unavailable at a reachable
 * standing range, the same gate starts the standing melee chosen from the real
 * reach instead of retreating forever; a special the seated fighter does not own
 * never defers that melee (#708). The landed light and baton single continue
 * through the ordinary hit-confirm and link windows only when the next link
 * still reaches. Beyond the standing kit's close reach the same choice opens
 * the approved sliding baton lunge (#734) inside the authored strike plus slide
 * reach, so a mid-range target meets a grounded closing thrust instead of a
 * forever walk. Beyond the lunge the same spent-specials step opens Case Closed
 * (#733): the folder flies one high forward pass, so the band up to the release
 * point plus its authored travel answers with the throw; farther out the
 * unchanged approach still owns the step. Against a crouching opponent the same
 * fallback deliberately enters the held crouch through that gate first and then
 * plays the crouching low, sweep or launcher chosen by guard and reach (#696);
 * the launcher rises and finishes upright, and every other crouching clip
 * recovers into the held crouch until the crouching situation ends. The
 * repeatable shepherd call (#569, #644) also rides the shared gate: a grounded
 * opponent is the moment, and a live wait simply refuses. The passive components
 * still process damage, hitstop, displacement, HP and the round result on the
 * ordinary path. The policy runs in either seat (#544): body, magazine,
 * cooldown, call, walk, folder and crouch grants are all read by the seat it was
 * built for.
 */
export class OfficerBrain implements CpuPolicy {
  private readonly context: CombatContext;
  readonly seat: Seat;
  constructor(context: CombatContext, seat: Seat) { this.context = context; this.seat = seat; }
  /**
   * Whether every special the fighter actually owns is out of reach this moment:
   * empty/cooldown gun and active dog wait. A special the seated fighter does not
   * declare is no reason to defer the melee it does own (#708), so an unowned
   * magazine or call timer never suppresses the standing or crouching kit.
   */
  private specialsUnavailable(s: CombatContext['state']): boolean {
    const slot = seatSlot[this.seat];
    const declares = (ability: VoluntaryAbility): boolean => this.context.abilities.declares(s.match[this.seat], ability);
    const gunAvailable = (declares('shot') || declares('shotDown'))
      && s.shot.ammo[slot] > 0 && specialReady(s, this.seat, 'shot');
    const dogAvailable = declares('dogSummon') && specialReady(s, this.seat, 'dogSummon');
    return !gunAvailable && !dogAvailable;
  }
  /** Starts one chosen melee move; the first link opens the seat's series for the real follow-up. */
  private start(kind: Attack, chain: number, startedHand?: 'jab' | 'cross'): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], rt = seatRuntime(s, this.seat);
    const lead = chain > 0 ? comboWindup(kind) : undefined;
    const time = lead === undefined ? 0 : Math.max(0, this.context.moves[kind].windup - lead);
    return this.context.abilities.request(s, this.seat, kind, () => {
      // The shared light alternation advances on every started light, exactly like
      // the human command path; a launcher or kick leaves the hand untouched.
      if (startedHand) rt.lightHand = startedHand === 'jab' ? 'cross' : 'jab';
      rt.series = chain === 0
        ? startsRecipe([kind]) ? [kind] : []
        : [...rt.series, kind];
      // The crouching launcher rises out of the held crouch and finishes upright
      // (#675): the seat stops holding the crouch when the rise starts, so the
      // upright recovery and the next decision read the standing stance. The low
      // clips keep the held crouch their last cel recovers into.
      if (kind === 'batonUpper') me.crouch = false;
      this.context.fighter(slot).action.play(kind, { chain, time });
    });
  }
  /** Enters the held crouch through the shared gate: one visible stance step before the crouching clip. */
  private enterCrouch(dt: number): boolean {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot];
    if (!this.context.abilities.request(s, this.seat, 'crouch', () => { me.crouch = true; })) return false;
    this.context.fighter(slot).motion.move(0, dt);
    return true;
  }
  /** The genuine linked follow-up of a landed single, inside the shared hit-confirm window. */
  private followUp(gap: number): boolean {
    const s = this.context.state, me = s[seatSlot[this.seat]], p = s[seatSlot[opponentSeat(this.seat)]];
    const a = me.action;
    if (!a || a.result !== 'hit' || (a.chain ?? 0) >= maxChain) return false;
    const rt = seatRuntime(s, this.seat), move = this.context.moves[a.kind];
    if (rt.linkDelay > 0 || a.time > move.windup + move.active + combatData.commands.cancelWindow) return false;
    const kind: Attack | null = a.kind === 'lightLeft' ? 'lightRight' : a.kind === 'baton' ? 'batonReturn' : null;
    if (!kind || !continuesRecipe(rt.series, kind) || gap > this.context.moves[kind].range) return false;
    if (p.hp <= 0 || p.y !== 0 || p.reaction === 'down' || p.reaction === 'getup') return false;
    return this.start(kind, (a.chain ?? 0) + 1, lightHandOf(kind) ?? undefined);
  }
  step(dt: number): void {
    const s = this.context.state, slot = seatSlot[this.seat], me = s[slot], p = s[seatSlot[opponentSeat(this.seat)]];
    const rt = seatRuntime(s, this.seat);
    rt.linkDelay = Math.max(0, rt.linkDelay - dt);
    // A live action owns the body: a scripted or restored light still travels
    // on the same motion rule, and the landed single may continue through its
    // own link window while the policy starts nothing else.
    if (me.action) {
      if (this.followUp(Math.abs(p.x - me.x))) return;
      advanceWorkerTravel(this.context, slot, dt);
      return;
    }
    rt.series = [];
    // The repeatable shepherd call (#569, #644): the shared gate reads the
    // standing stance, the live dog and the seat's own cooldown; this policy
    // only chooses the moment, and a grounded opponent that is neither down nor
    // invulnerable is the moment. The running wait reads exactly like the gate:
    // a refused wait leaves the shot drill and the walk to the rest of the step.
    // A leftover walk phase from the previous step closes the gate: the Officer
    // plants for one step and asks again, instead of never stopping to whistle.
    const dogReady = this.context.abilities.declares(s.match[this.seat], 'dogSummon') &&
      s.dogSummon.active[slot] === null && specialReady(s, this.seat, 'dogSummon') &&
      me.hp > 0 && me.y === 0 && !me.action && !me.blocking && !me.crouch && me.dodge <= 0 && me.stun <= 0 && !me.reaction && !me.dash;
    // A training dummy keeps its authored shot drill: the campaign brain never
    // calls the dog on the trainee (the human Officer can always call in practice).
    if (!s.training.enabled && dogReady && p.hp > 0 && p.y === 0 && p.reaction === null && p.invulnerable <= 0) {
      if (startDogSummon(this.context, this.seat)) return;
      this.context.fighter(slot).motion.move(0, dt);
      return;
    }
    // The shot (#521, #522): requested only while the grant, the magazine, the live
    // state and the seat's own shared cooldown answer together, and never
    // mid-recovery. A crouching target the descending query reaches gets the downward
    // aim; every ordinary standing target keeps the horizontal choice, at the same
    // spacing. The cooldown is the gate's one readiness rule (#641), the same for the
    // human and this policy: a refused wait invents nothing, and the melee below still
    // answers while the specials are unavailable.
    {
      const down = officerShotDownOpportunity(this.context, this.seat);
      const fired = down
        ? startShot(this.context, this.seat, 'shotDown')
        : officerShotOpportunity(this.context, this.seat) && startShot(this.context, this.seat);
      if (fired) return;
    }
    // Case Closed (#733): with the gun and the call out of the way, the medium band
    // beyond the lunge's own reach opens the folder throw; the close standing kit
    // below keeps every band inside its own reach, so the two openings never
    // overlap. A live folder of this seat keeps its request refused in the gate,
    // and the ordinary walk still answers while the pass travels.
    if (officerFolderOpportunity(this.context, this.seat) && startFolder(this.context, this.seat)) return;
    const gap = Math.abs(p.x - me.x);
    // The close-range standing answer (#695): once neither special can act and
    // the boxes are inside real standing reach, the Officer plants and swings
    // instead of backing off forever. The shared gate revalidates the grant, the
    // stance and the live state at the request itself; the choice only reads the
    // distance and the existing light-hand alternation.
    // A live dog owns its own exchange (#713): while the seat's shepherd works,
    // the Officer holds instead of stacking a closing lunge on the same bite.
    // The standing kit answers a standing opponent; a held crouch keeps the
    // descending shot / retreat branch and belongs to the crouching kit (#696).
    const dogClear = s.dogSummon.active[slot] === null;
    const standingTarget = p.hp > 0 && p.y === 0 && !p.crouch && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0;
    const canStand = me.hp > 0 && me.y === 0 && !me.blocking && !me.crouch && me.dodge <= 0 && me.stun <= 0 && !me.reaction && !me.dash;
    // A landed close exchange re-opens the preferred space before the next one:
    // the seat's own hit memory already tracks it, so no decision state is added.
    if (dogClear && standingTarget && canStand && rt.comboTime <= 0 && this.specialsUnavailable(s)) {
      const kind = officerMeleeChoice(this.context, this.seat, gap);
      if (kind) {
        if (this.start(kind, 0, lightHandOf(kind) ?? undefined)) return;
        this.context.fighter(slot).motion.move(0, dt);
        return;
      }
    }
    // The close crouching answer (#696): a crouching opponent is not the standing
    // kit's target, and his low clips are the shipped answer while both specials
    // are unavailable. The Officer enters the held crouch through the shared gate
    // on an earlier step — never an instant stance change — then plays the low,
    // sweep or launcher chosen by guard and reach. The low guard covers the low
    // line, so the overhead launcher is the choice there; an unguarded crouching
    // target gets the fast punch, the short low kick or the outer sweep.
    const crouchingTarget = p.hp > 0 && p.y === 0 && p.crouch && p.reaction !== 'down' && p.reaction !== 'getup' && p.invulnerable <= 0;
    const crouchReady = me.hp > 0 && me.y === 0 && !me.blocking && me.dodge <= 0 && me.stun <= 0 && !me.reaction && !me.dash;
    const crouchKind = dogClear && crouchingTarget && crouchReady && rt.comboTime <= 0 && this.specialsUnavailable(s)
      ? officerCrouchChoice(this.context, this.seat, gap) : null;
    if (crouchKind) {
      if (!me.crouch) { if (this.enterCrouch(dt)) return; }
      else if (this.start(crouchKind, 0)) return;
      this.context.fighter(slot).motion.move(0, dt);
      return;
    }
    // The held crouch belongs to its situation: when the target stands, leaves
    // the reach or has no crouching answer left, the seat releases Down exactly
    // like a human and the same step returns to the ordinary walk/special flow.
    // The crouching launcher already releases it at its rise, so this only fires
    // after the low clips finish and no crouching moment is left.
    if (me.crouch) me.crouch = false;
    const toward = Math.sign(p.x - me.x);
    const direction = gap > officerApproachAbove ? toward : gap < officerRetreatBelow ? -toward : 0;
    const body = this.context.fighter(slot);
    // The same narrow walk operation the human seats use: a refused request moves nothing,
    // so wall and body checks, hit reactions and the ending never become a hidden step.
    const walk = direction * characterWalkSpeed(s.match[this.seat], this.context.fighters);
    if (walk !== 0 && this.context.abilities.request(s, this.seat, 'walk', () => body.motion.move(walk, dt))) return;
    body.motion.move(0, dt);
  }
}
