import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { difficultyProfiles } from '../src/fight/difficulty.ts';
import { AIR_WHEEL_REUSE_SECONDS, ANIMATOR_POLICY_ABILITIES, ANIMATOR_POLICY_PATHS, animatorAirWheelReach } from '../src/fight/animator-brain.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, type FighterDescriptor, type FighterRegistry, type VoluntaryAbility } from '../src/fight/fighters.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, type HumanOnlyException } from '../src/fight/officer-routes.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { createFightState, idleInput, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { freePracticeBoundary, prepareFreePractice } from '../src/fight/free-practice.ts';
import { moves } from '../src/fight/moves.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

const dt = 1 / 120;
const SCORING = ['animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise'] as const;
const CROUCHED_ROUTES = ['animatorCrouchKick', 'animatorCrouchingBite', 'animatorHopDart', 'animatorHopRise'] as const;
const WITNESS = {
  animatorLightLeft: { gap: 300, stance: 'stand', loss: 9 },
  animatorLightRight: { gap: 300, stance: 'stand', loss: 19 },
  animatorCrouchKick: { gap: 550, stance: 'crouch', loss: 13 },
  animatorHighKick: { gap: 450, stance: 'stand', loss: 18 },
  animatorAirWheel: { gap: 500, stance: 'stand', loss: 14 },
  animatorClawPounce: { gap: 570, stance: 'stand', loss: 20 },
  // The brick resolves through its own flight after the throw clip ends, so the
  // witness reads the contact from the shared hit/block events, not the action.
  // Its long band is staged against the walls: the plain centre staging would
  // push the target outside the arena.
  animatorBrickPocket: { gap: 1100, stance: 'stand', loss: 12, ranged: true, walls: true },
  // The edge return is the open-space side switch once both ranged openers
  // are on their own reuse (#930): the witness stages that legal mid-arena
  // situation, inside the shared corridor and beyond the close melee band.
  animatorEdgeReturn: { gap: 500, stance: 'stand', loss: 20, open: true, skipBrick: true, skipPounce: true, skipAirWheel: true },
  // Both Light bites own the close band inside the swipes' reach: a standing
  // target answers the standing bite, a crouching target the crouching bite.
  animatorStandingBite: { gap: 250, stance: 'stand', loss: 9 },
  animatorCrouchingBite: { gap: 250, stance: 'crouch', loss: 10 },
  // The forward dart covers the horizontal gap in the advancing band once the
  // Air Wheel is on its own guard (#917): the staged memory records that legal
  // situation, and the witness stages the free standing target the route needs.
  animatorHopDart: { gap: 500, stance: 'stand', loss: 14, skipAirWheel: true },
  // The rising snap answers a standing target from the held crouch (#917): the
  // witness stages a live low jab whose long windup lets the delayed low guard
  // rise before the active window, so the blocked cue arms the crouched close
  // answer and the snap fires the way the production policy reaches it.
  animatorHopRise: { gap: 320, stance: 'stand', loss: 16, lowThreat: true },
} as const;

interface Fixture {
  state: Fight;
  session: FightSession;
  seat: Seat;
  animator: Fighter;
  target: Fighter;
}

/**
 * A close fight under the production Animator policy in the requested seat and
 * facing. The opponent is a human Boxer that receives only idle input; staging
 * puts the bodies wherever the case needs them.
 */
function animatorFight(seat: Seat, gap: number, animatorOnLeft = true, options: { difficulty?: 'warmup' | 'street'; registry?: FighterRegistry; id?: string } = {}): Fixture {
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'animator';
  const match: MatchConfig = seat === 'p1'
    ? { p1: id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(options.difficulty ?? 'street', false, match, registry);
  state.phase = 'fighting'; state.countdown = 0;
  const animator = state[seatSlot[seat]], target = state[seatSlot[opponentSeat(seat)]];
  animator.x = 800; target.x = animatorOnLeft ? 800 + gap : 800 - gap;
  animator.facing = animatorOnLeft ? 1 : -1; target.facing = animatorOnLeft ? -1 : 1;
  const session = new FightSession(options.difficulty ?? 'street', false, state, undefined, undefined, registry);
  return { state, session, seat, animator, target };
}

/** One fixed step of the human seat through its own command path; the CPU seat runs its policy. */
function stepFight(f: Fixture, boxer: ReturnType<typeof idleInput> = idleInput()): readonly FightEvent[] {
  f.session.step(boxer, dt);
  return [...(f.state.events as FightEvent[])];
}

/** One fixed step of a CPU seat p1 against a human seat p2, both seats through the round contract. */
function stepRoundIdle(f: Fixture): readonly FightEvent[] {
  f.session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  return [...(f.state.events as FightEvent[])];
}

/** Re-assert the staged target stance through the target's own declared control. */
function stepStance(f: Fixture, stance: 'stand' | 'crouch'): readonly FightEvent[] {
  if (f.seat === 'p2') return stepFight(f, stance === 'crouch' ? { ...idleInput(), down: true } : idleInput());
  f.session.stepRound({
    p1: idleFightInput(),
    p2: { held: { left: false, right: false, down: stance === 'crouch', up: false, block: false }, events: [], jump: false, dodge: false },
  });
  return [...(f.state.events as FightEvent[])];
}

/** One fixed step with the target's own held directions, through its declared control. */
function stepHeld(f: Fixture, held: { down?: boolean; block?: boolean }): readonly FightEvent[] {
  const frame = { left: false, right: false, down: held.down === true, up: false, block: held.block === true };
  if (f.seat === 'p2') return stepFight(f, { ...idleInput(), ...frame });
  f.session.stepRound({ p1: idleFightInput(), p2: { held: frame, events: [], jump: false, dodge: false } });
  return [...(f.state.events as FightEvent[])];
}

/** Keeps the target at one fixed gap in front of the Animator, so a staged setup stays unchanged. */
function pinGap(f: Fixture, gap: number): void {
  f.target.x = f.animator.x + (f.animator.facing === 1 ? gap : -gap);
  f.target.facing = f.animator.facing === 1 ? -1 : 1;
}

/** The first action the production policy starts, or null within the limit. */
function firstAction(f: Fixture, stance: 'stand' | 'crouch' = 'stand', limit = 900): string | null {
  for (let i = 0; i < limit; i++) {
    stepStance(f, stance);
    if (f.animator.action) return f.animator.action.kind;
  }
  return null;
}

/** Every action start the policy makes, in order, until `count` starts or the step budget ends. */
function startedKinds(f: Fixture, stance: 'stand' | 'crouch', count: number, limit = 1800): string[] {
  const kinds: string[] = [];
  let live: string | null = null;
  for (let i = 0; i < limit && kinds.length < count; i++) {
    stepStance(f, stance);
    const action = f.animator.action;
    if (!action) { live = null; continue; }
    if (live === null || action.kind !== live) kinds.push(action.kind);
    live = action.kind;
  }
  return kinds;
}

/**
 * The one CPU-route witness of a shipped action: it stages only legal
 * preconditions, enters a fresh fixed-step fight under the actual production
 * policy and observes that policy choose and start the named action and land
 * its contact. It refuses a state that already owns an action, so a
 * hand-staged start can never satisfy the witness.
 */
function witness(ability: (typeof SCORING)[number], seat: Seat, onLeft: boolean): { started: string | null; outcome: string | null; crouchEntered: boolean } {
  const scenario = WITNESS[ability];
  const actionOf = (f: Fixture): Fighter['action'] => f.animator.action;
  const f = animatorFight(seat, scenario.gap, onLeft);
  if ('walls' in scenario && scenario.walls) {
    f.animator.x = onLeft ? combatData.arena.minX : combatData.arena.maxX;
    f.target.x = onLeft ? combatData.arena.minX + scenario.gap : combatData.arena.maxX - scenario.gap;
    f.animator.facing = onLeft ? 1 : -1;
    f.target.facing = onLeft ? -1 : 1;
  }
  if ('open' in scenario && scenario.open) {
    f.animator.x = onLeft ? 480 : 1120;
    f.target.x = onLeft ? 480 + scenario.gap : 1120 - scenario.gap;
    f.animator.facing = onLeft ? 1 : -1;
    f.target.facing = onLeft ? -1 : 1;
  }
  assert.equal(actionOf(f), null, 'a hand-staged start cannot satisfy the witness');
  assert.equal(f.state.actionSeq, 0, 'the witness stages no action');
  // The edge return is the alternative answer once the ranged openers are on
  // their own reuse (#896): the staged memory records exactly that situation.
  if ('skipBrick' in scenario && scenario.skipBrick) f.state.animator[seat].lastWasBrick = true;
  if ('skipPounce' in scenario && scenario.skipPounce) f.state.animator[seat].lastWasPounce = true;
  if ('skipAirWheel' in scenario && scenario.skipAirWheel) f.state.animator[seat].lastWasAirWheel = true;
  // The rising bite answers from the held crouch (#917): the staged execution
  // is a live low jab, so the delayed low guard arms the crouched answer.
  if ('lowThreat' in scenario && scenario.lowThreat) {
    f.target.action = { kind: 'low', time: 0.01, connected: false };
  }
  // Seat p1 decides before the human seat applies its held stance in the same
  // round step: a crouching target is already staged as the legal precondition.
  if (scenario.stance === 'crouch' && seat === 'p1') f.target.crouch = true;
  let started: string | null = null;
  let outcome: string | null = null;
  let crouchEntered = false;
  for (let i = 0; i < 1200 && outcome === null; i++) {
    const crouchedBefore = f.animator.crouch;
    const stepEvents = stepStance(f, scenario.stance);
    if (f.animator.crouch && f.animator.action === null) crouchEntered = true;
    if (started === null && actionOf(f)?.kind === ability) {
      started = ability;
      if ((CROUCHED_ROUTES as readonly string[]).includes(ability)) assert.equal(crouchedBefore, true, 'the crouching route traversed the held crouch first');
    }
    // The ranged throw resolves through its flight: the shared hit event of the
    // brick's swept contact carries the outcome the melee actions carry as
    // their action result.
    if (started !== null && 'ranged' in scenario && scenario.ranged) {
      const contact = stepEvents.find(event => (event.type === 'hit' || event.type === 'block') && event.attack === ability);
      if (contact) outcome = contact.type;
    } else if (started !== null && actionOf(f)?.result) {
      outcome = actionOf(f)!.result!;
      assert.equal(f.target.maxHp - f.target.hp, scenario.loss,
        `${ability} resolves exactly its shipped damage in ${seat} ${onLeft ? 'left' : 'right'}`);
    }
  }
  assert.equal(started, ability, `${ability} is chosen and started by the production policy in ${seat} ${onLeft ? 'left' : 'right'}`);
  assert.equal(outcome, 'hit', `${ability} lands its contact in ${seat} ${onLeft ? 'left' : 'right'}`);
  if (started !== null && 'ranged' in scenario && scenario.ranged) {
    assert.equal(f.target.maxHp - f.target.hp, scenario.loss,
      `${ability} resolves exactly its shipped damage in ${seat} ${onLeft ? 'left' : 'right'}`);
  }
  f.session.dispose();
  return { started, outcome, crouchEntered };
}

test('every registered Animator scoring grant has a fixed-step production-policy witness in both seats and facings', () => {
  assert.deepEqual([...fighterAttackGrants('animator')], [...SCORING], 'the registered fighting repertoire owns exactly the CPU-facing attacks');
  for (const ability of SCORING) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const result = witness(ability, seat, onLeft);
        assert.equal(result.started, ability);
        assert.equal(result.outcome, 'hit');
        if ((CROUCHED_ROUTES as readonly string[]).includes(ability)) assert.equal(result.crouchEntered, true, 'the crouching route starts through the visible crouch entry');
      }
    }
  }
});

test('the brick opens the long range and the walk closes to the pounce', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const f = animatorFight(seat, 1000, onLeft);
      // Keep both staged bodies inside the arena so the walk leg is a legal route.
      f.animator.x = onLeft ? 215 : 1215;
      f.target.x = onLeft ? 1215 : 215;
      f.animator.facing = onLeft ? 1 : -1;
      f.target.facing = onLeft ? -1 : 1;
      // Beyond the pounce reach the long-range opener is the brick throw.
      const staged = f.animator.action;
      assert.ok(staged === null, 'no hand-staged start');
      let opened: string | null = null;
      for (let i = 0; i < 300 && opened === null; i++) {
        stepStance(f, 'stand');
        opened = f.animator.action?.kind ?? null;
      }
      assert.equal(opened, 'animatorBrickPocket', 'beyond the pounce band the CPU opens with the brick throw');
      // The throw resolves, then the spent route hands the step to the walk.
      for (let i = 0; i < 300 && f.animator.action !== null; i++) stepStance(f, 'stand');
      const settled = f.animator.action;
      assert.ok(settled === null, 'the throw clip completes');
      const startX = f.animator.x;
      let moved = false;
      let walkedIntoPounce: string | null = null;
      for (let i = 0; i < 900 && walkedIntoPounce === null; i++) {
        stepStance(f, 'stand');
        moved ||= Math.abs(f.animator.x - startX) > 30;
        const started = f.animator.action;
        if (moved && started) walkedIntoPounce = started.kind;
      }
      assert.ok(moved, 'while the throw is spent the CPU closes the distance on the walk');
      assert.equal(walkedIntoPounce, 'animatorClawPounce', 'the approach inside the pounce band opens with the two-paw claw pounce');
      f.session.dispose();
    }
  }
});

test('a close crouching opponent cannot pin the production policy into a wall retreat', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const wall of ['left', 'right'] as const) {
      const onLeft = wall === 'left';
      const f = animatorFight(seat, 220, onLeft);
      f.animator.x = onLeft ? combatData.arena.minX : combatData.arena.maxX;
      f.target.x = f.animator.x + (onLeft ? 220 : -220);
      f.animator.facing = onLeft ? 1 : -1;
      f.target.facing = onLeft ? -1 : 1;
      // The held crouch is the staged precondition, applied before the first
      // policy decision reads the target (the same staging the witness uses).
      f.target.crouch = true;
      const startX = f.animator.x;
      let moved = false;
      let started = false;
      let landed = false;
      for (let i = 0; i < 600 && !landed; i++) {
        const events = stepStance(f, 'crouch');
        moved ||= Math.abs(f.animator.x - startX) > 1;
        started ||= f.animator.action?.kind === 'animatorCrouchKick';
        landed ||= events.some(event => event.type === 'hit' && event.attack === 'animatorCrouchKick');
        const edgeFlight = f.animator.action?.kind === 'animatorEdgeReturn';
        assert.ok(f.animator.x >= (edgeFlight ? -300 : combatData.arena.minX) && f.animator.x <= (edgeFlight ? 1900 : combatData.arena.maxX),
          `${seat} ${wall}: the fallback stays inside the arena`);
      }
      assert.ok(moved || started, `${seat} ${wall}: five seconds produce a legal displacement or a contact route`);
      assert.equal(started, true, `${seat} ${wall}: the escape reopens the installed crouch-kick route`);
      assert.equal(landed, true, `${seat} ${wall}: the crouch kick reaches the held-down target`);
      f.session.dispose();

      // The close band belongs to the crouching Light bite (#908): it answers
      // and lands inside the arena, where the kick's own band is out of reach.
      const close = animatorFight(seat, 220, onLeft);
      close.animator.x = onLeft ? combatData.arena.minX : combatData.arena.maxX;
      close.target.x = close.animator.x + (onLeft ? 220 : -220);
      close.animator.facing = onLeft ? 1 : -1;
      close.target.facing = onLeft ? -1 : 1;
      // Seat p1 decides before the human seat applies its held stance.
      if (seat === 'p1') close.target.crouch = true;
      let bitten = false, biteLanded = false;
      for (let i = 0; i < 600 && !biteLanded; i++) {
        const events = stepStance(close, 'crouch');
        bitten ||= close.animator.action?.kind === 'animatorCrouchingBite';
        biteLanded ||= events.some(event => event.type === 'hit' && event.attack === 'animatorCrouchingBite');
        const closeEdge = close.animator.action?.kind === 'animatorEdgeReturn';
        assert.ok(close.animator.x >= (closeEdge ? -300 : combatData.arena.minX) && close.animator.x <= (closeEdge ? 1900 : combatData.arena.maxX),
          `${seat} ${wall}: the close answer stays inside the arena`);
      }
      assert.equal(bitten, true, `${seat} ${wall}: the close band answers with the crouching bite`);
      assert.equal(biteLanded, true, `${seat} ${wall}: the crouching bite reaches the held-down target`);
      close.session.dispose();

      // The kick band keeps its own installed route at the same wall.
      const far = animatorFight(seat, 550, onLeft);
      far.animator.x = onLeft ? combatData.arena.minX : combatData.arena.maxX;
      far.target.x = far.animator.x + (onLeft ? 550 : -550);
      far.animator.facing = onLeft ? 1 : -1;
      far.target.facing = onLeft ? -1 : 1;
      if (seat === 'p1') far.target.crouch = true;
      let kicked = false, kickLanded = false;
      for (let i = 0; i < 600 && !kickLanded; i++) {
        const events = stepStance(far, 'crouch');
        kicked ||= far.animator.action?.kind === 'animatorCrouchKick';
        kickLanded ||= events.some(event => event.type === 'hit' && event.attack === 'animatorCrouchKick');
      }
      assert.equal(kicked, true, `${seat} ${wall}: the installed crouch-kick route still answers its own band`);
      assert.equal(kickLanded, true, `${seat} ${wall}: the crouch kick reaches the held-down target`);
      far.session.dispose();
    }
  }
});

test('a whiffed swipe deals nothing and the alternation continues with a fresh action', () => {
  const f = animatorFight('p2', 300);
  assert.equal(firstAction(f), 'animatorLightLeft');
  // The target steps out during the windup: the committed swipe whiffs. The
  // target returns inside the recovery, before the paced wait expires, so the
  // close band answers with the other hand.
  f.target.x += 100;
  let hit = false;
  let result: string | null = null;
  for (let i = 0; i < 120 && f.animator.action?.kind === 'animatorLightLeft'; i++) {
    const events = stepFight(f);
    hit ||= events.some(event => event.type === 'hit');
    result = f.animator.action?.result ?? result;
    if (i === 30) f.target.x -= 100;
  }
  assert.equal(hit, false, 'the whiffed swipe deals no damage');
  assert.notEqual(result, 'hit', 'the committed swipe resolved without a contact');
  for (let i = 0; i < 900; i++) {
    stepStance(f, 'stand');
    if (f.animator.action?.kind === 'animatorLightRight') break;
  }
  assert.equal(f.animator.action?.kind, 'animatorLightRight', 'the whiff does not loop the same hand');
  assert.equal(f.animator.action?.chain ?? -1, 0, 'a fresh swipe starts from chain zero');
  f.session.dispose();
});

test('a fresh jab draws no immediate guard and the delayed guard answers eligible long cues', () => {
  const press = (f: Fixture, input: { down: boolean; button: 'light' | 'heavy' }): void => {
    if (f.seat === 'p2') f.session.step({ ...idleInput(), down: input.down, [input.button]: true }, dt);
    else f.session.stepRound({
      p1: idleFightInput(),
      p2: { held: { left: false, right: false, down: input.down, up: false, block: false }, events: [{ type: 'press', button: input.button }], jump: false, dodge: false },
    });
  };
  // The fresh near-range jab is the measured defect: no tier guards it on the
  // step it starts, and with the profile's reaction delay no tier guards the
  // fast jab at all — the observation delay is real pressure (#899).
  for (const difficulty of ['warmup', 'street'] as const) {
    const jab = animatorFight('p2', 300, true, { difficulty });
    press(jab, { down: false, button: 'light' });
    let landed = false;
    let guarded = false;
    for (let i = 0; i < 40 && !landed; i++) {
      const events = stepFight(jab);
      guarded ||= jab.animator.blocking;
      landed ||= events.some(event => event.type === 'hit');
    }
    assert.equal(guarded, false, `${difficulty}: the fresh near-range jab triggers no immediate new guard`);
    assert.equal(landed, true, `${difficulty}: the unanswered fast jab lands`);
    jab.session.dispose();
  }

  // An eligible long high cue is answered after the observation delay: the
  // standing guard raises between the delay and the contact and costs nothing.
  const heavy = animatorFight('p2', 200);
  press(heavy, { down: false, button: 'heavy' });
  let guardTick = -1;
  const heavyHp = heavy.animator.hp;
  for (let i = 0; i < 60 && guardTick < 0; i++) {
    stepFight(heavy);
    if (heavy.animator.blocking) guardTick = i;
  }
  assert.equal(guardTick >= Math.ceil(difficultyProfiles.street.animator.cueReactionDelay * 120) - 1, true,
    `the standing guard waits for the observation delay (tick ${guardTick})`);
  for (let i = 0; i < 120 && heavy.target.action; i++) stepFight(heavy);
  assert.equal(heavy.animator.hp, heavyHp, 'the delayed standing guard blocks the heavy');
  heavy.session.dispose();

  // The eligible long low cue takes the crouching guard the same way.
  const low = animatorFight('p2', 400);
  press(low, { down: true, button: 'light' });
  let lowGuardTick = -1;
  const lowHp = low.animator.hp;
  for (let i = 0; i < 60 && lowGuardTick < 0; i++) {
    stepFight(low);
    if (low.animator.blocking && low.animator.crouch) lowGuardTick = i;
  }
  assert.equal(lowGuardTick >= Math.ceil(difficultyProfiles.street.animator.cueReactionDelay * 120) - 1, true,
    `the crouching guard waits for the observation delay (tick ${lowGuardTick})`);
  for (let i = 0; i < 120 && low.target.action; i++) stepFight(low);
  assert.equal(low.animator.hp, lowHp, 'the delayed crouching guard blocks the low strike');
  low.session.dispose();

  // A cue that expires before the delay elapses is never answered: on Warmup
  // the heavy's whole life is shorter than the reaction delay, so it lands.
  const warmupHeavy = animatorFight('p2', 200, true, { difficulty: 'warmup' });
  press(warmupHeavy, { down: false, button: 'heavy' });
  let warmupGuarded = false;
  let warmupLanded = false;
  for (let i = 0; i < 90 && !(warmupGuarded && warmupLanded); i++) {
    const events = stepFight(warmupHeavy);
    warmupGuarded ||= warmupHeavy.animator.blocking;
    warmupLanded ||= events.some(event => event.type === 'hit');
  }
  assert.equal(warmupGuarded, false, 'Warmup does not guard the cue that expired inside the reaction delay');
  assert.equal(warmupLanded, true, 'the expired cue lands unanswered');
  warmupHeavy.session.dispose();

  // Seat p1 decides before the Boxer's same-step press: while the seat walks
  // without a pounce grant, the live low threat crossing its reach still arms
  // the episode, and the delayed crouching guard answers it there.
  const noRanged = defineFighterRegistry([
    FIGHTERS.descriptor('boxer'),
    { ...FIGHTERS.descriptor('animator'), id: 'animator-no-ranged', grants: FIGHTERS.descriptor('animator').grants.filter(grant => grant !== 'animatorClawPounce' && grant !== 'animatorAirWheel' && grant !== 'animatorHopDart') },
  ]);
  const walking = animatorFight('p1', 700, true, { registry: noRanged, id: 'animator-no-ranged' });
  for (let i = 0; i < 600 && Math.abs(walking.animator.x - walking.target.x) > 420; i++) stepFight(walking);
  press(walking, { down: true, button: 'light' });
  let walkedGuard = false;
  for (let i = 0; i < 90 && !walkedGuard; i++) {
    stepRoundIdle(walking);
    walkedGuard = walking.animator.blocking && walking.animator.crouch;
  }
  assert.equal(walkedGuard, true, 'the walking seat answers the live low threat inside its reach after the delay');
  for (let i = 0; i < 90 && walking.target.action; i++) stepRoundIdle(walking);
  assert.equal(walking.animator.hp, walking.animator.maxHp, 'the delayed low guard costs no health in the mirrored seat');
  walking.session.dispose();
});

test('the difficulty pacing keeps the existing settings meaningful without looping one action', () => {
  // The staged gap re-closes every cycle so the counts read the profiles' own
  // offensive pacing, not the trade pushback.
  const run = (difficulty: 'warmup' | 'street'): number => {
    const f = animatorFight('p2', 300, true, { difficulty });
    const kinds: string[] = [];
    let live: string | null = null;
    for (let i = 0; i < 1200; i++) {
      if (i > 0 && i % 100 === 0) { f.target.x = f.animator.x + 300; f.target.facing = -1; }
      stepStance(f, 'stand');
      const action = f.animator.action;
      if (!action) { live = null; continue; }
      if (live === null || action.kind !== live) kinds.push(action.kind);
      live = action.kind;
    }
    f.session.dispose();
    return kinds.length;
  };
  const street = run('street');
  const warmup = run('warmup');
  assert.ok(street > warmup, `Street presses harder than Warmup: ${street} starts vs ${warmup}`);
  assert.ok(street >= 4, `Street keeps pressure: ${street} starts in ten seconds`);
  const f = animatorFight('p2', 300);
  assert.deepEqual(startedKinds(f, 'stand', 3), ['animatorLightLeft', 'animatorLightRight', 'animatorLightLeft'],
    'the swipes alternate through the shared hand state instead of looping one action');
  f.session.dispose();
});

test('hitstop, pause and recovery respect the policy and the next start is fresh', () => {
  const f = animatorFight('p2', 300);
  assert.equal(firstAction(f), 'animatorLightLeft');
  f.state.hitstop = 0.12;
  const time = f.state.time;
  stepFight(f);
  assert.equal(f.state.time, time, 'hitstop freezes the fight clock');
  // Recovery completes and the difficulty-paced wait passes before the other hand starts.
  let resumed = false;
  for (let i = 0; i < 900 && !resumed; i++) {
    stepStance(f, 'stand');
    resumed = f.animator.action?.kind === 'animatorLightRight';
  }
  assert.equal(resumed, true, 'the landed left is followed by the other hand after recovery');
  assert.equal(f.animator.action?.chain ?? -1, 0, 'the resumed swipe starts from chain zero');
  f.session.dispose();

  const paused = animatorFight('p2', 300);
  paused.session.pause();
  for (let i = 0; i < 60; i++) stepFight(paused);
  assert.equal(paused.animator.action, null, 'a paused fight starts nothing');
  paused.session.resume();
  assert.equal(firstAction(paused), 'animatorLightLeft', 'the resumed close Animator starts the standing answer');
  paused.session.dispose();
});

test('the same fixed inputs reproduce the same decisions', () => {
  const run = (): string[] => startedKinds(animatorFight('p1', 900, false), 'stand', 3);
  assert.deepEqual(run(), run(), 'the same staged fight starts the same actions');
});

test('the policy declaration covers both seats and the tied round can score', () => {
  assert.deepEqual(policyPaths('animator', 'p1'), ANIMATOR_POLICY_PATHS);
  assert.deepEqual(policyPaths('animator', 'p2'), ANIMATOR_POLICY_PATHS);
  assert.deepEqual(policyAbilities('animator', 'p1'), ANIMATOR_POLICY_ABILITIES);
  assert.deepEqual(policyAbilities('animator', 'p2'), ANIMATOR_POLICY_ABILITIES);
  for (const ability of SCORING) assert.ok(ANIMATOR_POLICY_ABILITIES.includes(ability), `${ability} is reachable by the policy`);
  assert.equal(ANIMATOR_POLICY_PATHS.length, new Set(ANIMATOR_POLICY_PATHS.map(path => path.join('>'))).size,
    'the installed route set compiles one path per unique prerequisite chain');
  assert.equal(seatCanScore('animator', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('animator', 'p2', 'ai', FIGHTERS), true);
  // The Slider's crouching rock-horns jab (#964) ships human-only until #965
  // wires the named CPU selection; the explicit exception keeps the audit
  // scoped to the routes a policy really owns.
  const crouchJabPendingCpu: readonly HumanOnlyException[] = [{ fighter: 'slider', action: 'sliderCrouchJab', mode: 'ai' }];
  assert.deepEqual(policyRouteAudit(FIGHTERS, crouchJabPendingCpu, policyPaths), [], 'every scoring grant of every registered policy has a complete route');
});

test('an absent required grant falls back without inventing the missing start', () => {
  const base = FIGHTERS.descriptor('animator');
  const NO_GUARD: FighterDescriptor = { ...base, id: 'animator-no-guard', grants: base.grants.filter(grant => grant !== 'block') };
  const NO_KICK: FighterDescriptor = { ...base, id: 'animator-no-kick', grants: base.grants.filter(grant => grant !== 'animatorCrouchKick') };
  const noGuardRegistry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), NO_GUARD]);
  const noKickRegistry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), NO_KICK]);
  assert.deepEqual(policyRouteAudit(noGuardRegistry, [], policyPaths), [], 'a missing grant is not a route finding');
  assert.equal(seatCanScore(NO_GUARD.id, 'p2', 'ai', noGuardRegistry), true, 'the swipes still score without the guard');

  // No block grant: a live threat never raises a guard and the exchange lands.
  const unguarded = animatorFight('p2', 300, true, { registry: noGuardRegistry, id: NO_GUARD.id });
  unguarded.session.step({ ...idleInput(), light: true }, dt);
  let sawGuard = false;
  for (let i = 0; i < 90; i++) {
    stepFight(unguarded);
    sawGuard ||= unguarded.animator.blocking;
  }
  assert.equal(sawGuard, false, 'the policy never requests an ungranted guard');
  assert.ok(unguarded.animator.hp < unguarded.animator.maxHp, 'the ungranted guard lets the exchange land');
  unguarded.session.dispose();

  // No crouch kick grant: a crouching target in the kick band never sees the kick or the stance.
  const kickless = animatorFight('p2', 550, true, { registry: noKickRegistry, id: NO_KICK.id });
  let kicked = false;
  let crouched = false;
  for (let i = 0; i < 300; i++) {
    stepStance(kickless, 'crouch');
    kicked ||= kickless.animator.action?.kind === 'animatorCrouchKick';
    crouched ||= kickless.animator.crouch;
  }
  assert.equal(kicked, false, 'the policy never requests an ungranted kick');
  assert.equal(crouched, false, 'the policy never enters a stance it cannot use');
  assert.equal(seatCanScore(NO_KICK.id, 'p2', 'ai', noKickRegistry), true, 'the remaining swipes keep the seat scoring');
  kickless.session.dispose();
});

test('changing the named policy or removing its route fails the reachable-action check', () => {
  const base = FIGHTERS.descriptor('animator');
  const MISPOLICED: FighterDescriptor = { ...base, id: 'animator-mispolicy', policy: 'worker' };
  const mispolicyRegistry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), MISPOLICED]);
  assert.deepEqual(policyRouteAudit(mispolicyRegistry, [], policyPaths), SCORING.map(action => ({
    fighter: MISPOLICED.id, action, mode: 'ai', reason: 'missing-route', missing: [action],
  })), 'another policy names no Animator route, so every scoring grant becomes a finding');

  // Removing a route from the installed path set is a named finding. The
  // Slider's crouch jab (#964) stays the explicit human-only exception until
  // #965 wires its CPU selection.
  const crouchJabPendingCpu: readonly HumanOnlyException[] = [{ fighter: 'slider', action: 'sliderCrouchJab', mode: 'ai' }];
  const withoutRoute = (removed: VoluntaryAbility) => (policy: string | undefined, seat: Seat): readonly (readonly VoluntaryAbility[])[] =>
    policy === 'animator'
      ? ANIMATOR_POLICY_PATHS.filter(path => !path.includes(removed))
      : policyPaths(policy, seat);
  assert.deepEqual(policyRouteAudit(FIGHTERS, crouchJabPendingCpu, withoutRoute('animatorCrouchKick')), [{
    fighter: 'animator', action: 'animatorCrouchKick', mode: 'ai', reason: 'missing-route', missing: ['animatorCrouchKick'],
  }], 'a removed route is a named reachable-action finding');
  assert.deepEqual(policyRouteAudit(FIGHTERS, crouchJabPendingCpu, withoutRoute('animatorHighKick')), [{
    fighter: 'animator', action: 'animatorHighKick', mode: 'ai', reason: 'missing-route', missing: ['animatorHighKick'],
  }], 'the standing band route is reachable-action checked the same way');
  assert.deepEqual(policyRouteAudit(FIGHTERS, crouchJabPendingCpu, withoutRoute('animatorClawPounce')), [{
    fighter: 'animator', action: 'animatorClawPounce', mode: 'ai', reason: 'missing-route', missing: ['animatorClawPounce'],
  }], 'the pounce route joins the same reachable-action declaration');
  assert.deepEqual(policyRouteAudit(FIGHTERS, crouchJabPendingCpu, withoutRoute('animatorAirWheel')), [{
    fighter: 'animator', action: 'animatorAirWheel', mode: 'ai', reason: 'missing-route', missing: ['animatorAirWheel'],
  }], 'the Air Wheel route joins the same reachable-action declaration');
});

test('the pounce is chosen for a legal approach or punish opportunity, and refused for negative setups', () => {
  // A recovering opponent inside the pounce band is a punish opportunity in
  // either seat: the recovery episode is decided after the observation delay
  // and the walk holds inside the band until the answer fires (#899).
  for (const seat of ['p1', 'p2'] as const) {
    const punish = animatorFight(seat, 570);
    punish.target.action = { kind: 'jab', time: moves.jab.windup + moves.jab.active + 0.01, connected: false };
    let kind: string | null = null;
    for (let i = 0; i < 60 && kind === null; i++) {
      if (seat === 'p2') stepFight(punish); else stepRoundIdle(punish);
      kind = punish.animator.action?.kind ?? null;
    }
    assert.equal(kind, 'animatorClawPounce', `${seat}: a recovering target in the pounce band is punished with the pounce`);
    punish.session.dispose();

    // Close range stays with the ordinary normals: the pounce is not a close-range lock.
    const close = animatorFight(seat, 300);
    close.target.action = { kind: 'jab', time: moves.jab.windup + moves.jab.active + 0.01, connected: false };
    const closeKind = seat === 'p2' ? (stepFight(close), close.animator.action?.kind) : (stepRoundIdle(close), close.animator.action?.kind);
    assert.notEqual(closeKind, 'animatorClawPounce', `${seat}: a close recovery is not answered with the pounce`);
    assert.equal(closeKind, 'animatorLightLeft', `${seat}: the close recovery keeps the normal swipe answer`);
    close.session.dispose();
  }

  // A crouching target is not a standing pounce target: the existing crouch-kick answer keeps its route.
  for (const seat of ['p1', 'p2'] as const) {
    const crouching = animatorFight(seat, 520);
    if (seat === 'p1') crouching.target.crouch = true;
    let pounced = false, kicked = false;
    for (let i = 0; i < 500 && !kicked; i++) {
      stepStance(crouching, 'crouch');
      pounced ||= crouching.animator.action?.kind === 'animatorClawPounce';
      kicked ||= crouching.animator.action?.kind === 'animatorCrouchKick';
    }
    assert.equal(pounced, false, `${seat}: a crouching target is a negative choice for the standing pounce`);
    assert.equal(kicked, true, `${seat}: the installed crouch-kick route still answers`);
    crouching.session.dispose();
  }

  // A target far outside the pounce reach does not draw it while the walk closes the band.
  for (const seat of ['p1', 'p2'] as const) {
    const far = animatorFight(seat, 1000);
    far.animator.x = seat === 'p1' ? 215 : 1215;
    far.target.x = seat === 'p1' ? 1215 : 215;
    far.animator.facing = seat === 'p1' ? 1 : -1;
    far.target.facing = seat === 'p1' ? -1 : 1;
    let pounced = false;
    for (let i = 0; i < 10; i++) {
      stepStance(far, 'stand');
      pounced ||= far.animator.action?.kind === 'animatorClawPounce';
    }
    assert.equal(pounced, false, `${seat}: beyond the authored pounce reach the policy walks first`);
    far.session.dispose();
  }

  // Removing the grant removes the route rather than inventing a start.
  const base = FIGHTERS.descriptor('animator');
  const withoutGrant = { ...base, id: 'animator-no-pounce', grants: base.grants.filter(grant => grant !== 'animatorClawPounce') };
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), withoutGrant]);
  const noGrant = animatorFight('p2', 520, true, { registry, id: withoutGrant.id });
  let pounced = false;
  for (let i = 0; i < 600; i++) {
    stepFight(noGrant);
    pounced ||= noGrant.animator.action?.kind === 'animatorClawPounce';
  }
  assert.equal(pounced, false, 'a missing pounce grant never produces the start');
  noGrant.session.dispose();
});

test('sustained Warmup and Street encounters keep one bounded pounce with a readable response in both seats', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const response of ['idle', 'block'] as const) {
        const match: MatchConfig = seat === 'p1'
          ? { p1: 'animator', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
          : { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'ai' } };
        const state = createFightState(difficulty, false, match);
        state.phase = 'fighting'; state.countdown = 0;
        const animator = state[seatSlot[seat]], boxer = state[seatSlot[opponentSeat(seat)]];
        animator.x = seat === 'p1' ? 430 : 1170; boxer.x = seat === 'p1' ? 1170 : 430;
        animator.facing = seat === 'p1' ? 1 : -1; boxer.facing = seat === 'p1' ? -1 : 1;
        const session = new FightSession(difficulty, false, state);
        const held = idleFightInput();
        const boxerInput: FightInput = response === 'block'
          ? { ...held, held: { ...held.held, block: true } }
          : held;
        const step = (): FightEvent[] => {
          if (seat === 'p2') session.stepFrame(boxerInput);
          else session.stepRound({ p1: idleFightInput(), p2: boxerInput });
          return [...(state.events as FightEvent[])];
        };
        let lastExec: number | undefined;
        const starts: string[] = [];
        let pounceStartedAt = -1, pounceContactAt = -1, pounces = 0, consecutive = 0, maxConsecutive = 0;
        let pounceHit = false, pounceBlocked = false;
        const events: FightEvent[] = [];
        for (let tick = 0; tick < 120 * 8 && state.phase === 'fighting'; tick++) {
          const stepEvents = step();
          events.push(...stepEvents);
          const action = animator.action;
          if (action && action.exec !== lastExec) {
            lastExec = action.exec;
            starts.push(action.kind);
            if (action.kind === 'animatorClawPounce') {
              pounces++;
              pounceStartedAt = tick;
              consecutive++;
              maxConsecutive = Math.max(maxConsecutive, consecutive);
            } else {
              consecutive = 0;
            }
          }
          for (const event of stepEvents) {
            if ((event.type === 'hit' || event.type === 'block') && event.attack === 'animatorClawPounce') {
              if (pounceContactAt < 0) pounceContactAt = tick;
              if (event.type === 'hit') pounceHit = true;
              else pounceBlocked = true;
            }
          }
        }
        assert.ok(pounces >= 1, `${difficulty} ${seat} ${response}: the production CPU uses the pounce`);
        assert.ok(pounces <= 2, `${difficulty} ${seat} ${response}: the unchanged setup does not loop the pounce (${pounces})`);
        assert.equal(maxConsecutive, 1, `${difficulty} ${seat} ${response}: the pounce never starts consecutively`);
        assert.ok(starts.includes('animatorClawPounce'));
        assert.ok(pounceContactAt - pounceStartedAt >= 30, `${difficulty} ${seat} ${response}: the windup leaves a readable response window (${pounceContactAt - pounceStartedAt} ticks)`);
        if (response === 'block') {
          assert.equal(pounceBlocked, true, `${difficulty} ${seat}: the held guard blocks the pounce`);
          assert.equal(pounceHit, false, `${difficulty} ${seat}: the blocked pounce deals no HP damage`);
        } else {
          assert.equal(pounceHit, true, `${difficulty} ${seat}: the idle player is struck by the approach`);
          assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'animatorClawPounce').length, 1, `${difficulty} ${seat}: the pounce lands once`);
        }
        session.dispose();
      }
    }
  }
});

test('the Air Wheel is chosen for its legal advancing band and refused for negative setups', () => {
  assert.ok(Math.abs(animatorAirWheelReach({ moves } as unknown as Parameters<typeof animatorAirWheelReach>[0]) - 593.1) < 1e-9, 'the route budget is the measured far-boot contact reach');
  for (const seat of ['p1', 'p2'] as const) {
    const legal = animatorFight(seat, 500);
    assert.equal(firstAction(legal), 'animatorAirWheel', `${seat}: the production policy starts the Air Wheel in its advancing band`);
    assert.equal(legal.animator.action?.exec, 1, `${seat}: the start is a real execution id`);
    legal.session.dispose();

    // The route waits one free step, leaving a boundary when an exchange ends.
    const gated = animatorFight(seat, 500);
    stepStance(gated, 'stand');
    const waited = gated.animator.action;
    assert.equal(waited, null, `${seat}: the Air Wheel waits one free step`);
    stepStance(gated, 'stand');
    const started = gated.animator.action;
    assert.equal(started?.kind, 'animatorAirWheel', `${seat}: the next free step starts the Air Wheel`);
    gated.session.dispose();

    // A target still committed to its own recovery is not a free advancing opportunity.
    const reeling = animatorFight(seat, 500);
    reeling.target.action = { kind: 'jab', time: moves.jab.windup + moves.jab.active + 0.01, connected: false };
    for (let i = 0; i < 2; i++) {
      if (seat === 'p1') stepRoundIdle(reeling); else stepFight(reeling);
    }
    assert.notEqual(reeling.animator.action?.kind, 'animatorAirWheel', `${seat}: a recovering target is not an Air Wheel target`);
    reeling.session.dispose();

    // The high-kick band stays the high kick's own route, so the Air Wheel does not replace it.
    const high = animatorFight(seat, 450);
    assert.equal(firstAction(high), 'animatorHighKick', `${seat}: the high-kick band still starts the high kick`);
    high.session.dispose();

    // A crouching target keeps the crouch kick route; the Air Wheel is a standing answer.
    const crouching = animatorFight(seat, 500);
    if (seat === 'p1') crouching.target.crouch = true;
    let wheel = false, kick = false;
    for (let i = 0; i < 500 && !kick; i++) {
      stepStance(crouching, 'crouch');
      wheel ||= crouching.animator.action?.kind === 'animatorAirWheel';
      kick ||= crouching.animator.action?.kind === 'animatorCrouchKick';
    }
    assert.equal(wheel, false, `${seat}: a crouching target is not an Air Wheel target`);
    assert.equal(kick, true, `${seat}: the crouch-kick route still answers`);
    crouching.session.dispose();

    // An airborne target is outside the grounded advancing opportunity.
    const airborne = animatorFight(seat, 500);
    let airborneWheel = false;
    for (let i = 0; i < 80; i++) {
      airborne.target.y = 120; airborne.target.vy = 0;
      stepStance(airborne, 'stand');
      airborneWheel ||= airborne.animator.action?.kind === 'animatorAirWheel';
    }
    assert.equal(airborneWheel, false, `${seat}: an airborne target never draws the Air Wheel`);
    airborne.session.dispose();

    // A missing Air Wheel grant never produces the start.
    const base = FIGHTERS.descriptor('animator');
    const withoutGrant = { ...base, id: 'animator-no-air-wheel', grants: base.grants.filter(grant => grant !== 'animatorAirWheel') };
    const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), withoutGrant]);
    const missing = animatorFight(seat, 500, true, { registry, id: withoutGrant.id });
    let missingWheel = false;
    for (let i = 0; i < 600; i++) {
      stepFight(missing);
      missingWheel ||= missing.animator.action?.kind === 'animatorAirWheel';
    }
    assert.equal(missingWheel, false, `${seat}: a missing Air Wheel grant never produces the start`);
    missing.session.dispose();
  }

  // Out of range: without the pounce and walk grants, the policy never invents an Air Wheel beyond 593.1.
  const base = FIGHTERS.descriptor('animator');
  const fixed = { ...base, id: 'animator-air-wheel-far', grants: base.grants.filter(grant => grant !== 'animatorClawPounce' && grant !== 'walk') };
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), fixed]);
  const far = animatorFight('p2', 650, true, { registry, id: fixed.id });
  far.animator.x = 400; far.target.x = 1050; far.animator.facing = 1; far.target.facing = -1;
  for (let i = 0; i < 180; i++) stepFight(far);
  assert.notEqual(far.animator.action?.kind, 'animatorAirWheel', 'a target beyond the hop contact reach draws no Air Wheel');
  far.session.dispose();
});

test('Air Wheel pressure is bounded on Warmup and Street and answers to a real block or punish', () => {
  const humanInput = (block: boolean, button?: PressButton): FightInput => ({
    held: { left: false, right: false, down: false, up: false, block },
    events: button ? [{ type: 'press', button }] : [],
    jump: false, dodge: false,
  });
  const release = (f: Fixture, input: FightInput): readonly FightEvent[] => {
    if (f.seat === 'p2') f.session.stepFrame(input);
    else f.session.stepRound({ p1: idleFightInput(), p2: input });
    return [...(f.state.events as FightEvent[])];
  };

  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const response of ['block', 'punish'] as const) {
        const f = animatorFight(seat, 550, true, { difficulty });
        const animatorSlot = seat === 'p1' ? 'player' : 'worker';
        let lastExec: number | undefined;
        let phase: 'guard' | 'wait' | 'press' | 'after' = 'guard';
        let airWheels = 0, consecutive = 0, maxConsecutive = 0;
        let airBlocks = 0, airHits = 0, airStartedAt = -1, airContactAt = -1;
        let lastAirStart = -Infinity, minGap = Infinity;
        let punished = false;
        const starts: string[] = [];
        const events: FightEvent[] = [];
        for (let tick = 0; tick < 120 * 8 && f.state.phase === 'fighting'; tick++) {
          let input: FightInput;
          if (response === 'punish' && phase === 'wait') {
            input = humanInput(false);
            const humanSeat = seat === 'p1' ? f.state.worker : f.state.player;
            if (humanSeat.stun <= 0 && !humanSeat.reaction && !humanSeat.action) phase = 'press';
          } else if (response === 'punish' && phase === 'press') {
            input = humanInput(false, 'rearKick'); phase = 'after';
          } else {
            input = humanInput(response === 'block' || response === 'punish');
          }
          const stepEvents = release(f, input);
          events.push(...stepEvents);
          const action = f.animator.action;
          if (action && action.exec !== lastExec) {
            lastExec = action.exec;
            starts.push(action.kind);
            if (action.kind === 'animatorAirWheel') {
              airWheels++; consecutive++; maxConsecutive = Math.max(maxConsecutive, consecutive);
              airStartedAt = tick;
              if (lastAirStart > 0) minGap = Math.min(minGap, tick - lastAirStart);
              lastAirStart = tick;
            } else consecutive = 0;
          }
          for (const event of stepEvents) {
            if (event.attack === 'animatorAirWheel' && (event.type === 'hit' || event.type === 'block')) {
              if (airContactAt < 0) airContactAt = tick;
              if (event.type === 'hit') airHits++; else airBlocks++;
              if (response === 'punish' && event.type === 'block' && phase === 'guard') phase = 'wait';
            }
            if (response === 'punish' && !punished && event.type === 'hit' && event.attack === 'rearKick' && event.target === animatorSlot) {
              punished = true;
            }
          }
        }
        assert.ok(airWheels >= 1, `${difficulty} ${seat} ${response}: the production CPU uses the Air Wheel`);
        assert.ok(airWheels <= 2, `${difficulty} ${seat} ${response}: the unchanged setup does not loop the Air Wheel (${airWheels})`);
        assert.equal(maxConsecutive, 1, `${difficulty} ${seat} ${response}: the Air Wheel never starts consecutively`);
        assert.ok(starts.some(kind => kind !== 'animatorAirWheel'), `${difficulty} ${seat} ${response}: ordinary routes remain in the policy`);
        assert.ok(airContactAt - airStartedAt >= 30, `${difficulty} ${seat} ${response}: the windup leaves a readable answer window (${airContactAt - airStartedAt} ticks)`);
        if (airWheels > 1) assert.ok(minGap >= AIR_WHEEL_REUSE_SECONDS * 120 - 1, `${difficulty} ${seat} ${response}: reuse is bounded by the interval (${minGap} ticks)`);
        if (response === 'block') {
          assert.ok(airBlocks >= 1, `${difficulty} ${seat}: the held guard blocks the Air Wheel`);
          assert.equal(airHits, 0, `${difficulty} ${seat}: the blocked Air Wheel deals no damage`);
        } else {
          assert.ok(airBlocks >= 1, `${difficulty} ${seat}: the held guard answers the approach before the punish`);
          assert.equal(airHits, 0, `${difficulty} ${seat}: the defended Air Wheel deals no direct damage`);
          assert.equal(punished, true, `${difficulty} ${seat}: the Boxer lands its punishing rear kick on the recovery`);
          assert.equal(f.animator.hp, f.animator.maxHp - moves.rearKick.damage, `${difficulty} ${seat}: the punish removes Animator HP`);
        }
        assert.ok(events.some(event => event.attack === 'animatorAirWheel' && event.type === (response === 'block' || response === 'punish' ? 'block' : 'hit')));
        f.session.dispose();
      }
    }
  }
});

test('the named Animator policy starts the Air Wheel on Story P2, the Versus CPU seat and Practice CPU', () => {
  // Story P2: the authored chapter's p2 opponent is the named Animator policy.
  const story = animatorFight('p2', 500);
  assert.equal(story.session.matchup.controllers.p2, 'ai');
  assert.equal(story.session.matchup.p2, 'animator');
  stepFight(story);
  stepFight(story);
  assert.equal(story.animator.action?.kind, 'animatorAirWheel', 'Story P2 CPU chooses the Air Wheel in its advancing band');
  story.session.dispose();

  // The supported Versus CPU seat: p2 behind the shared round contract. The
  // live round boundary keeps a seed the memory already carries (#931), so the
  // witness pins one documented seed and the drawn opening is exact.
  const round = createPvPRound({ p1: 'boxer', p2: 'animator', p2Controller: 'ai' });
  round.start();
  const s = round.state as unknown as Fight;
  s.animator.p2.seed = 7;
  s.animator.p2.rngState = 7;
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  assert.equal(s.phase, 'fighting');
  s.player.x = 600; s.player.facing = 1; s.worker.x = 1100; s.worker.facing = -1;
  round.stepCpuRound(idleFightInput());
  round.stepCpuRound(idleFightInput());
  assert.equal(s.worker.action?.kind, 'animatorAirWheel', 'Versus CPU seat starts the Air Wheel through the shared round');
  round.dispose();

  // The Practice CPU dummy seat p2 stages the same named audience policy.
  const practice = prepareFreePractice({ player: 'boxer', dummy: 'animator' }, 'cpu');
  practice.player.x = 430; practice.player.facing = 1;
  practice.worker.x = 930; practice.worker.facing = -1;
  const practiceSession = sessionOf(practice);
  practiceSession.stepFrame(idleFightInput());
  practiceSession.stepFrame(idleFightInput());
  assert.equal(practice.worker.action?.kind, 'animatorAirWheel', 'Practice CPU starts the Air Wheel in its advancing band');
  practiceSession.dispose();

  // The policy declaration itself exposes the Air Wheel route for both CPU seats.
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('animator', seat).some(path => path.length === 1 && path[0] === 'animatorAirWheel'),
      `${seat}: the installed route set declares the Air Wheel path`);
    assert.ok(policyAbilities('animator', seat).includes('animatorAirWheel'), `${seat}: the policy ability list includes the Air Wheel`);
  }
});

test('the Animator CPU keeps a free-practice safe boundary after its exchange', () => {
  const fight = prepareFreePractice({ player: 'animator', dummy: 'animator' }, 'cpu');
  const session = sessionOf(fight);
  let boundary = false;
  for (let tick = 0; tick < 120 * 7 && !boundary; tick++) {
    const input = tick === 0
      ? { ...idleFightInput(), events: [{ type: 'press' as const, button: 'light' as const }] }
      : idleFightInput();
    session.stepFrame(input);
    boundary = freePracticeBoundary(fight);
  }
  assert.equal(boundary, true, 'waiting one free step leaves a real boundary for free-practice swap');
  session.dispose();
});

/** One started action of the production policy with the bite setup its start recorded. */
interface PolicyStart { kind: string; setup: string | null }

/** Every action the production policy starts while the target holds its own directions and optional pinned gap. */
function collectStarts(f: Fixture, held: { down?: boolean; block?: boolean }, pin: number | null, ticks: number): PolicyStart[] {
  const starts: PolicyStart[] = [];
  // An action already live when the window opens belongs to the previous window.
  let lastExec = f.animator.action?.exec;
  for (let i = 0; i < ticks && f.state.phase === 'fighting'; i++) {
    if (pin !== null) pinGap(f, pin);
    stepHeld(f, held);
    const action = f.animator.action;
    if (action && action.exec !== lastExec) {
      lastExec = action.exec;
      starts.push({ kind: action.kind, setup: f.state.animator[f.seat].lastBiteSetup });
    }
  }
  return starts;
}

/** No two consecutive starts are the same bite kind; identical bites may only follow a changed setup. */
function assertNoIdenticalChain(starts: readonly PolicyStart[], label: string): void {
  for (let i = 1; i < starts.length; i++) {
    const same = starts[i]!.kind === starts[i - 1]!.kind && (starts[i]!.kind === 'animatorStandingBite' || starts[i]!.kind === 'animatorCrouchingBite');
    if (same) assert.notEqual(starts[i]!.setup, starts[i - 1]!.setup, `${label}: an identical bite chains only under a changed setup`);
  }
}

test('the named policy answers each close band with its own Light bite and never chains identical bites under an unchanged setup', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // A standing target pinned inside the bite's band: the bite opens the
    // exchange, and under the unchanged setup the next start is a different
    // legal action, so the bite returns only after the swipes answered.
    const standing = animatorFight(seat, 250);
    const starts = collectStarts(standing, {}, 250, 120 * 10);
    standing.session.dispose();
    assert.equal(starts[0]?.kind, 'animatorStandingBite', `${seat}: the close standing band opens with the standing bite`);
    assert.ok(starts.filter(start => start.kind === 'animatorStandingBite').length >= 2,
      `${seat}: the bite returns after a different legal action (${starts.map(start => start.kind).join(', ')})`);
    assert.ok(starts.some(start => start.kind === 'animatorLightLeft' || start.kind === 'animatorLightRight'),
      `${seat}: the swipes answer between the bites`);
    assertNoIdenticalChain(starts, `${seat} standing`);

    // A changed spacing inside the same band lets the same bite return at once:
    // the bite opens at 250, the target then stands at 142, and the next start
    // is the same bite again with no other action in between.
    const changed = animatorFight(seat, 250);
    assert.equal(firstAction(changed), 'animatorStandingBite', `${seat}: the close standing band opens with the standing bite`);
    assert.equal(changed.state.animator[seat].lastBiteSetup, 'stand:outer', `${seat}: the first bite records its own setup`);
    const after = collectStarts(changed, {}, 142, 600);
    changed.session.dispose();
    assert.equal(after[0]?.kind, 'animatorStandingBite', `${seat}: a changed spacing lets the same bite return`);
    assert.equal(after[0]?.setup, 'stand:inner', `${seat}: the returned bite records its own setup`);

    // A crouching target that keeps its low guard: the crouching bite opens,
    // and the unchanged setup hands the next start to another legal action.
    const crouching = animatorFight(seat, 250);
    if (seat === 'p1') crouching.target.crouch = true;
    const lowStarts = collectStarts(crouching, { down: true, block: true }, null, 120 * 10);
    crouching.session.dispose();
    assert.equal(lowStarts[0]?.kind, 'animatorCrouchingBite', `${seat}: the close crouching band opens with the crouching bite`);
    assert.ok(lowStarts.some(start => start.kind === 'animatorCrouchKick'),
      `${seat}: a different legal action answers after the crouching bite (${lowStarts.map(start => start.kind).join(', ')})`);
    assertNoIdenticalChain(lowStarts, `${seat} crouching`);

    // Without the grant the route is absent rather than invented.
    const base = FIGHTERS.descriptor('animator');
    const without = { ...base, id: 'animator-no-bites', grants: base.grants.filter(grant => grant !== 'animatorStandingBite' && grant !== 'animatorCrouchingBite') };
    const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), without]);
    const noGrant = animatorFight(seat, 250, true, { registry, id: without.id });
    const kinds = collectStarts(noGrant, {}, 250, 600).map(start => start.kind);
    noGrant.session.dispose();
    assert.equal(kinds.includes('animatorStandingBite') || kinds.includes('animatorCrouchingBite'), false, `${seat}: a missing bite grant never produces a bite`);
    assert.ok(kinds.length > 0, `${seat}: the remaining routes still answer`);
  }
});

test('the named Animator policy starts both Light bites on Story P2, the Versus CPU seat and Practice CPU', () => {
  const held = idleFightInput();
  // Story P2: the authored chapter's p2 opponent is the named Animator policy.
  const story = animatorFight('p2', 250);
  assert.equal(story.session.matchup.controllers.p2, 'ai');
  assert.equal(story.session.matchup.p2, 'animator');
  stepFight(story);
  assert.equal(story.animator.action?.kind, 'animatorStandingBite', 'Story P2 CPU chooses the standing bite in its close band');
  story.session.dispose();
  const storyLow = animatorFight('p2', 250);
  stepStance(storyLow, 'crouch');
  stepStance(storyLow, 'crouch');
  assert.equal(storyLow.animator.action, null, 'the crouching answer waits for the observation delay (#899)');
  let lowBite: string | null = null;
  for (let i = 0; i < 120 && lowBite === null; i++) {
    stepStance(storyLow, 'crouch');
    const live = storyLow.animator.action as Fighter['action'];
    lowBite = live?.kind ?? null;
  }
  assert.equal(lowBite, 'animatorCrouchingBite', 'Story P2 CPU chooses the crouching bite against a crouching target after the delay');
  assert.equal(storyLow.animator.crouch, true, 'the crouching bite keeps the held crouch');
  storyLow.session.dispose();

  // The supported Versus CPU seat: p2 behind the shared round contract. The
  // live round boundary keeps a seed the memory already carries (#931), so each
  // staged stance pins one documented seed and the drawn close answer is exact.
  for (const [stance, expected] of [['stand', 'animatorStandingBite'], ['crouch', 'animatorCrouchingBite']] as const) {
    const round = createPvPRound({ p1: 'boxer', p2: 'animator', p2Controller: 'ai' });
    round.start();
    const s = round.state as unknown as Fight;
    s.animator.p2.seed = 7;
    s.animator.p2.rngState = 7;
    for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) round.stepCpuRound(held);
    assert.equal(s.phase, 'fighting');
    s.player.x = 600; s.player.facing = 1; s.worker.x = 850; s.worker.facing = -1;
    const input: FightInput = stance === 'crouch' ? { ...held, held: { ...held.held, down: true } } : held;
    round.stepCpuRound(input);
    round.stepCpuRound(input);
    let started: string | null = null;
    for (let i = 0; i < 160 && started === null; i++) {
      round.stepCpuRound(input);
      started = s.worker.action?.kind ?? null;
    }
    assert.equal(started, expected, `Versus CPU seat starts ${expected} through the shared round`);
    round.dispose();
  }

  // The Practice CPU dummy seat p2 stages the same named audience policy.
  for (const [stance, expected] of [['stand', 'animatorStandingBite'], ['crouch', 'animatorCrouchingBite']] as const) {
    const practice = prepareFreePractice({ player: 'boxer', dummy: 'animator' }, 'cpu');
    practice.player.x = 430; practice.player.facing = 1;
    practice.worker.x = 680; practice.worker.facing = -1;
    const practiceSession = sessionOf(practice);
    const input: FightInput = stance === 'crouch' ? { ...held, held: { ...held.held, down: true } } : held;
    practiceSession.stepFrame(input);
    practiceSession.stepFrame(input);
    let started: string | null = null;
    for (let i = 0; i < 160 && started === null; i++) {
      practiceSession.stepFrame(input);
      started = practice.worker.action?.kind ?? null;
    }
    assert.equal(started, expected, `Practice CPU starts ${expected} in its close band`);
    practiceSession.dispose();
  }

  // The policy declaration itself exposes both bite routes for both CPU seats.
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('animator', seat).some(path => path.length === 1 && path[0] === 'animatorStandingBite'),
      `${seat}: the installed route set declares the standing bite path`);
    assert.ok(policyPaths('animator', seat).some(path => path.join('>') === 'crouch>animatorCrouchingBite'),
      `${seat}: the installed route set declares the crouching bite path through the held crouch`);
    for (const ability of ['animatorStandingBite', 'animatorCrouchingBite'] as const) {
      assert.ok(policyAbilities('animator', seat).includes(ability), `${seat}: the policy ability list includes ${ability}`);
    }
  }
});

test('sustained pressure keeps both Light bites bounded and a real guard answers them', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const response of ['idle', 'block'] as const) {
        const label = `${difficulty} ${seat} ${response}`;
        const f = animatorFight(seat, 250, true, { difficulty });
        const starts: PolicyStart[] = [];
        let lastExec: number | undefined;
        let firstContact: { type: string; hp: number } | null = null;
        let hits = 0, blocks = 0;
        for (let tick = 0; tick < 120 * 8 && f.state.phase === 'fighting'; tick++) {
          const stepEvents = stepHeld(f, { block: response === 'block' });
          for (const event of stepEvents) {
            if (event.attack !== 'animatorStandingBite') continue;
            if (event.type === 'hit') hits++;
            if (event.type === 'block') blocks++;
            if (firstContact === null && (event.type === 'hit' || event.type === 'block' || event.type === 'break')) {
              firstContact = { type: event.type, hp: f.target.hp };
            }
          }
          const action = f.animator.action;
          if (action && action.exec !== lastExec) {
            lastExec = action.exec;
            starts.push({ kind: action.kind, setup: f.state.animator[seat].lastBiteSetup });
          }
        }
        f.session.dispose();
        const bites = starts.filter(start => start.kind === 'animatorStandingBite').length;
        assert.ok(bites >= 1, `${label}: the production CPU uses the standing bite (${starts.map(start => start.kind).join(', ')})`);
        assert.ok(bites <= 8, `${label}: the sustained pressure keeps the bite bounded (${bites})`);
        assertNoIdenticalChain(starts, label);
        assert.ok(firstContact, `${label}: the bite resolves a contact`);
        if (response === 'block') {
          assert.equal(firstContact!.type, 'block', `${label}: the held guard blocks the standing bite`);
          assert.equal(firstContact!.hp, f.target.maxHp, `${label}: the blocked bite deals no HP damage`);
          assert.ok(blocks >= 1, `${label}: a real block answers the bite`);
        } else {
          assert.equal(firstContact!.type, 'hit', `${label}: the idle player is bitten`);
          assert.ok(hits >= 1, `${label}: the bite lands`);
        }
      }
    }
  }
  // A crouching target under sustained pressure: the crouching bite is used and stays bounded.
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const label = `${difficulty} ${seat} crouch`;
      const f = animatorFight(seat, 250, true, { difficulty });
      // Seat p1 decides before the human seat applies its held stance in the
      // same round step: the crouching target is already staged as the legal
      // precondition.
      if (seat === 'p1') f.target.crouch = true;
      const starts: PolicyStart[] = [];
      const events: FightEvent[] = [];
      let lastExec: number | undefined;
      for (let tick = 0; tick < 120 * 8 && f.state.phase === 'fighting'; tick++) {
        const stepEvents = stepHeld(f, { down: true });
        events.push(...stepEvents);
        const action = f.animator.action;
        if (action && action.exec !== lastExec) {
          lastExec = action.exec;
          starts.push({ kind: action.kind, setup: f.state.animator[seat].lastBiteSetup });
        }
      }
      f.session.dispose();
      const bites = starts.filter(start => start.kind === 'animatorCrouchingBite').length;
      assert.ok(bites >= 1, `${label}: the production CPU uses the crouching bite (${starts.map(start => start.kind).join(', ')})`);
      assert.ok(bites <= 8, `${label}: the sustained pressure keeps the crouching bite bounded (${bites})`);
      assertNoIdenticalChain(starts, label);
      assert.ok(events.some(event => event.type === 'hit' && event.attack === 'animatorCrouchingBite'), `${label}: the low bite lands`);
    }
  }
});
