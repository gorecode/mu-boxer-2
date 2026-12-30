import { combatData } from './combat-data.ts';
import { EDGE_RETURN_LANDING_OFFSET, edgeReturnExitEnd, edgeReturnTravel, type EdgeReturnPlan } from './moves.ts';
import { continuesRecipe, lightHandOf, maxChain, meleeRoute, startsRecipe } from './commands.ts';
import { dashAvailable } from './dash.ts';
import { specialReady } from './cooldowns.ts';
import { dogSummonCalling } from './dog.ts';
import { folderReady } from './folder.ts';
import { brickReady } from './bricks.ts';
import { banditTileReady } from './bandit-floor-tile.ts';
import { banditNineCanReady, beginBanditNineCan } from './bandit-nine-can.ts';
import { isUmbrellaAction, umbrellaReady } from './umbrella.ts';
import { hotSetReady } from './hot-set.ts';
import { isTrolleyAction, trolleyReady } from './trolley.ts';
import { moves as baselineMoves, type Attack, type MoveCatalog } from './moves.ts';
import { seatRuntime, seatSlot, opponentSeat } from './state.ts';
import { FIGHTERS, type FighterRegistry, type RegisteredFighter, type VoluntaryAbility } from './fighters.ts';
import type { CharacterId, Fight, Fighter, Seat } from './types.ts';
import type { CombatContext } from './context.ts';

export type { VoluntaryAbility } from './fighters.ts';

/** Attacks that may not start while airborne, exactly as the human command path already decides. */
const GROUND_ONLY_ATTACKS: readonly Attack[] = [
  'long', 'overhand', 'backfist', 'ram', 'counter', 'rising', 'leadKick', 'rearKick',
  'doublePiston', 'heelSlide', 'crouchKick', 'crouchSweep', 'shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch', 'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise', 'sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill', 'grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'banditNearStraight', 'grandmaLowRise', 'grandmaLowSweep', 'grandmaLowNudge', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'grandmaTicket', 'banditLowShoe', 'banditLowSweep', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow', 'grandmaUmbrellaPop', 'grandmaUmbrellaPoke', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaBoomerang'];
const isAttack = (ability: VoluntaryAbility): ability is Attack => ability !== 'walk' && ability !== 'crouch' &&
  ability !== 'block' && ability !== 'jump' && ability !== 'dodge' && ability !== 'dash' && ability !== 'dogSummon';

/**
 * The committed flight plan of the Animator's off-screen edge return (#896,
 * #930), or `null` when the corridor does not exist. The departure side is the
 * opponent's facing at the request itself: the direction they are looking is
 * the edge behind the requester's own back. The departure always clears that
 * immutable world edge with the authored overshoot, from a corner or from
 * open space, and the landing root — one authored offset behind the target's
 * starting side — must sit inside the arena walls. Camera width, scale and
 * aspect never enter the plan. A refused corridor moves nothing: the same
 * check runs at the gate and again at the shared start, so a request that
 * lost its corridor in the same step never moves the fighter.
 */
export function edgeReturnPlan(state: Fight, seat: Seat): { d: 1 | -1; x0: number; landing: number } | null {
  const s = state, me = s[seatSlot[seat]], other = s[seatSlot[opponentSeat(seat)]];
  if (me.hp <= 0 || other.hp <= 0) return null;
  const d: 1 | -1 = other.facing === 1 ? 1 : -1;
  const x0 = me.x;
  if (x0 < combatData.arena.minX || x0 > combatData.arena.maxX) return null;
  const plan = { d, x0, landing: other.x - d * EDGE_RETURN_LANDING_OFFSET };
  if (!(edgeReturnTravel(plan) > 0) || (d === 1 ? edgeReturnExitEnd(d) <= combatData.arena.width : edgeReturnExitEnd(d) >= 0)) return null;
  if (plan.landing < combatData.arena.minX || plan.landing > combatData.arena.maxX) return null;
  return plan;
}

/**
 * A declaration is complete only while the character owns the real art for it.
 * A move whose cels reach past the registered drawings (or a missing definition)
 * stays ungranted even if a catalog or a policy mentions it.
 */
function completeGrant(fighter: RegisteredFighter, ability: VoluntaryAbility, catalog: MoveCatalog): boolean {
  if (!isAttack(ability)) return true;
  const move = catalog[ability];
  if (!move) return false;
  return move.cels.every(cel => cel.pose <= fighter.poseLimit);
}

/** Whether a granted attack may legally start now, including the existing cancel/buffer corridor. */
function attackEligible(state: Fight, seat: Seat, ability: Attack, catalog: MoveCatalog): boolean {
  const p = state[seatSlot[seat]], rt = seatRuntime(state, seat);
  if (p.blocking) return false;
  if (GROUND_ONLY_ATTACKS.includes(ability) && p.y !== 0) return false;
  // Both shots are standing, grounded actions funded by the seat's shared magazine (#520, #522):
  // a crouching shooter, an empty magazine or the seat's own shared shot cooldown (#641)
  // keep the common gate refused — the same readiness for the human and the CPU.
  if ((ability === 'shot' || ability === 'shotDown')
    && (p.crouch || state.shot.ammo[seatSlot[seat]] <= 0 || !specialReady(state, seat, 'shot'))) return false;
  // The declared melee routes (#716) own their stance: a crouched route (the
  // crouching launcher #675 and the crouching low kit #677, #680, #681) launches
  // only from the held crouch, and a standing route (the lights #651, the baton
  // single #654 and its return #655, the standing uppercut #674, the lunge #734
  // and the standing kicks #678, #679) only from the stance — the same contract
  // for a button, a direct macro and a CPU request.
  const route = meleeRoute(ability);
  if (route && (route.stance === 'crouched' ? !p.crouch : p.crouch)) return false;
  // Case Closed (#733) is a standing throw with its own one-live-folder limit:
  // the held crouch cannot start it and a folder of this very seat still in the
  // air keeps the next request refused, without touching the gun or the call cadence.
  if (ability === 'folder' && (p.crouch || !folderReady(state, seat))) return false;
  // The brick toss (#891) is a standing throw with its own one-live-brick limit
  // and its own release-keyed reuse cooldown: the held crouch cannot start it,
  // a brick of this very seat still in the air keeps the next request refused,
  // and the spent timer does the same until it runs out — the same readiness
  // for the human and the CPU.
  if (ability === 'animatorBrickPocket' && (p.crouch || !brickReady(state, seat) || !specialReady(state, seat, 'brickToss'))) return false;
  // Grandma's umbrella actions (#1139): each shares the seat's one umbrella slot,
  // so a slot away in flight refuses every umbrella action without spending the
  // request; the umbrella pop itself is a standing grounded route.
  if (isUmbrellaAction(ability) && !umbrellaReady(state, seat)) return false;
  // Grandma's trolley actions (#1137): each shares the seat's one trolley slot,
  // so a busy trolley refuses every trolley action without spending the request.
  if (isTrolleyAction(ability) && !trolleyReady(state, seat)) return false;
  // The off-screen edge return (#896, #930) starts from the standing stance or
  // the held crouch, but only when its own corridor exists: the committed
  // departure clears the intended world edge and the landing behind the
  // target's starting side sits inside the walls. A refused corridor moves
  // nothing. Human commands and the named CPU share this predicate.
  if (ability === 'animatorEdgeReturn' && !edgeReturnPlan(state, seat)) return false;
  // Stool Backflip (#1142) is a standing throw-and-retreat: the held crouch cannot
  // start it and one owner never has two placed or flying stools at once. The same
  // live check serves human commands and the named policy through `allows`.
  if (ability === 'grandmaStoolBackflip'
    && (p.crouch || state.stool.ground[seatSlot[seat]] !== null || state.stool.active.some(flight => flight.owner === seatSlot[seat]))) return false;
  // Trolley Wrap (#1138) is a standing push through the same shared trolley slot:
  // the held crouch cannot start it; the busy-slot refusal above gates both trolley actions.
  if (ability === 'grandmaTrolleyWrap' && p.crouch) return false;
  // Umbrella Boomerang (#1141) is a standing throw through the shared umbrella slot:
  // the held crouch cannot start it; the away-slot refusal above gates every umbrella action.
  if (ability === 'grandmaUmbrellaBoomerang' && p.crouch) return false;
  // Hot Set (#1180) is a standing fan: the held crouch and an already-live own
  // volley refuse the shared gate for human and CPU alike without consuming the request.
  if (ability === 'angelikaHotSet' && (p.crouch || !hotSetReady(state, seatSlot[seat]))) return false;
  // Ground Wave (#1126) is a standing release with one unreleased floor hazard per owner:
  // the held crouch and a second live wave of this owner keep the common gate refused.
  if (ability === 'banditGroundWave'
    && (p.crouch || state.banditWave.active.some(wave => wave.owner === seatSlot[seat] && !wave.resolved))) return false;
  // Floor slab (#1129) is a standing release with one live slab per owner and its own
  // release-keyed reuse cooldown: the held crouch, a second live slab of this owner
  // or the unexpired reuse timer refuse the common gate for human and CPU alike.
  // Close grab and side throw (#1124) is a standing command throw with one live
  // hold at a time: the held crouch and any live hold or release refuse start.
  if (ability === 'banditSideThrow' && (p.crouch || state.sideThrow?.live || state.transfer)) return false;
  // Back to Your Mark (#1178) is a standing command catch with one live link at a time:
  // the held crouch and any live link, release or transfer refuse start.
  if (ability === 'angelikaBackToMark'
    && (p.crouch || state.backToMark?.live || state.sideThrow?.live || state.transfer)) return false;
  // Last Dance (#1188) is a standing command catch with one live latch at a time:
  // the held crouch and any live latch, link, hold or transfer refuse start.
  if (ability === 'angelikaLastDance'
    && (p.crouch || state.lastDance?.live || state.backToMark?.live || state.sideThrow?.live || state.transfer)) return false;
  if (ability === 'banditFloorTile' && (p.crouch || !banditTileReady(state, seatSlot[seat]))) return false;
  // Red '9' can (#1130) is a standing self-heal with one charge per round and HP strictly below
  // max HP: full HP, spent charge, or held crouch refuse the common gate for human and CPU alike
  // without spending charge.
  if (ability === 'banditNineCan' && (p.crouch || !banditNineCanReady(state, seatSlot[seat]))) return false;
  // Starlight Entrance (#1184) is a standing release with its own reuse cooldown
  // that starts at the released flash: the held crouch and an unexpired timer
  // refuse the common gate for human and CPU alike, so repeated applications
  // always leave a usable defensive turn.
  if (ability === 'angelikaStarlight' && (p.crouch || !specialReady(state, seat, 'starlight'))) return false;
  const a = p.action;
  // A link-only route (#716) continues a landed recipe prefix: without a live
  // action there is no prefix, so the link is refused like any unowned start.
  if (!a) return !(route && route.entry === 'link');
  const move = catalog[a.kind];
  return a.result === 'hit'
    && a.time <= move.windup + move.active + combatData.commands.cancelWindow
    && (a.chain ?? 0) < maxChain
    && rt.linkDelay === 0
    && rt.series.length > 0
    && continuesRecipe(rt.series, ability);
}

/**
 * Shared voluntary gate. Policies read `granted`/`available`; every human, AI and
 * scripted-free start passes through `request`, which revalidates the declaration and
 * the live state at the very moment of activation. A refused request runs no
 * activation, so it creates no action id, movement, projectile, cooldown or hit count.
 * Grants come from the fighter descriptor registry; the split between what a
 * character owns (grant) and what may start right now (eligibility) stays intact.
 */
export class AbilityGate {
  private readonly catalog: () => MoveCatalog;
  private readonly fighters: FighterRegistry;
  constructor(catalog: () => MoveCatalog = () => baselineMoves, fighters: FighterRegistry = FIGHTERS) {
    this.catalog = catalog;
    this.fighters = fighters;
  }

  /** Declared and art-complete abilities of one character, in declaration order. */
  granted(character: CharacterId): readonly VoluntaryAbility[] {
    const fighter = this.fighters.descriptor(character);
    return fighter.grants.filter(ability => completeGrant(fighter, ability, this.catalog()));
  }

  /** Whether the character declares the ability at all, regardless of the live state. */
  declares(character: CharacterId, ability: VoluntaryAbility): boolean {
    return this.fighters.descriptor(character).grants.includes(ability);
  }

  /** Live eligibility of one ability for a seat; grants are checked separately. */
  eligible(state: Fight, seat: Seat, ability: VoluntaryAbility): boolean {
    if (state.phase !== 'fighting' || state.ending || state.transfer?.victim === seatSlot[seat]) return false;
    const p: Fighter = state[seatSlot[seat]];
    if (p.hp <= 0 || p.stun > 0 || p.reaction || p.dash) return false;
    // The call sequence owns the caller body: nothing else starts until he is back in stance.
    if (dogSummonCalling(state, seat)) return false;
    // Starlight blindness (#1184): a blinded CPU seat starts no new opponent-reactive
    // attack while it cannot see; its movement, guard and any running action stay,
    // and a human seat keeps every manual attack.
    if (isAttack(ability) && p.blind > 0 && state.match.controllers[seat] === 'ai') return false;
    if (ability === 'walk') return p.y === 0 && !p.action && !p.blocking && !p.crouch && p.dodge <= 0;
    if (ability === 'crouch') return p.y === 0 && !p.action && p.dodge <= 0;
    if (ability === 'block') return p.guard > 0 && p.y === 0 && !p.action && p.dodge <= 0;
    if (ability === 'dash') return dashAvailable(state, seat);
    if (ability === 'jump') return p.y === 0 && !p.action && p.dodge <= 0;
    if (ability === 'dodge') return p.y === 0 && !p.action && p.dodge <= 0 && p.dodgeCooldown <= 0;
    // The call itself starts only from a standing stance, without a live dog of
    // this seat and with the seat's own dog cooldown expired (#641); the call is
    // repeatable within the round (#644), so no count gates it. The dog's
    // grant is what #569 enables for play.
    if (ability === 'dogSummon') {
      return p.y === 0 && !p.action && !p.blocking && !p.crouch && p.walk === null && p.dodge <= 0
        && state.dogSummon.active[seatSlot[seat]] === null
        && specialReady(state, seat, 'dogSummon');
    }
    return attackEligible(state, seat, ability, this.catalog());
  }

  /** Read-only query for a policy: the abilities its own seat may start right now. */
  available(state: Fight, seat: Seat): readonly VoluntaryAbility[] {
    return this.granted(state.match[seat]).filter(ability => this.eligible(state, seat, ability));
  }

  /** Whether this request would start now: the character owns it and the live state permits it. */
  allows(state: Fight, seat: Seat, ability: VoluntaryAbility): boolean {
    return this.granted(state.match[seat]).includes(ability) && this.eligible(state, seat, ability);
  }

  /** Revalidates and then starts exactly one voluntary action; a refusal leaves the world untouched. */
  request(state: Fight, seat: Seat, ability: VoluntaryAbility, activate: () => void): boolean {
    if (!this.allows(state, seat, ability)) return false;
    activate();
    return true;
  }
}

/** Start parameters of one authorized melee activation: the shared bookkeeping input. */
export interface MeleeStart { chain?: number; lunge?: number; time?: number; hand?: 'left' | 'right'; edge?: EdgeReturnPlan }

/**
 * The shared start bookkeeping of every authorized melee activation (#716): the
 * light-hand alternation, the route's own rise out of the held crouch (#675),
 * the series bookkeeping and the one action start. It performs exactly `kind` —
 * a caller never hands it a callback that could begin another action.
 */
export function playMelee(context: CombatContext, seat: Seat, kind: Attack, start: MeleeStart = {}): void {
  const s = context.state, slot = seatSlot[seat], rt = seatRuntime(s, seat);
  const hand = lightHandOf(kind);
  if (hand) rt.lightHand = hand === 'jab' ? 'cross' : 'jab';
  if (meleeRoute(kind)?.transition === 'rise') s[slot].crouch = false;
  rt.series = (start.chain ?? 0) > 0 ? [...rt.series, kind] : startsRecipe([kind]) ? [kind] : [];
  // The edge return (#896) commits its flight plan at the shared start: the
  // gate already validated the corridor, so the plan rides the action from its
  // first step, the fighter turns to face the departure edge it jumps for, and
  // the crouched start releases the held Down like any launch.
  const edge = kind === 'animatorEdgeReturn' ? edgeReturnPlan(s, seat) : undefined;
  if (kind === 'animatorEdgeReturn' && edge) {
    s[slot].crouch = false;
    s[slot].facing = edge.d;
  }
  context.fighter(slot).action.play(kind, {
    chain: start.chain ?? 0,
    ...(start.lunge !== undefined ? { lunge: start.lunge } : {}),
    ...(start.time !== undefined ? { time: start.time } : {}),
    ...(start.hand ? { hand: start.hand } : {}),
    ...(edge ? { edge } : {}),
  });
  // Red '9' can (#1130): revealing the can spends its one round charge and opens the pending heal.
  if (kind === 'banditNineCan') beginBanditNineCan(s, slot);
}

/**
 * The one authorized Officer melee activation path (#716): the shared gate
 * revalidates the grant, the route's stance and entry and the live cancel
 * corridor at the very moment of the start, then the shared bookkeeping begins
 * exactly this action. The human command path and a CPU policy both answer
 * through it, so a button, a direct macro and an AI request obey the same
 * stance and start contract; a refused request runs no activation and leaves
 * the world untouched.
 */
export function requestMelee(context: CombatContext, seat: Seat, kind: Attack, start: MeleeStart = {}): boolean {
  if (!context.abilities.allows(context.state, seat, kind)) return false;
  playMelee(context, seat, kind, start);
  return true;
}
