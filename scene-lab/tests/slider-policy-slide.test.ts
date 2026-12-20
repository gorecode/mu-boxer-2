import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { SLIDER_POLICY_ABILITIES, SLIDER_POLICY_PATHS, sliderPacing, sliderSlideReach } from '../src/fight/slider-brain.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { createFightState, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { moves } from '../src/fight/moves.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

/**
 * Named `slider` policy selection of Underfoot (#974). Each witness enters a
 * live fixed-step fight under the production policy and observes the policy
 * itself choose and start the registered slide. Direct `attack` injection is
 * refused as evidence.
 */
const dt = 1 / 120;
const CLOSE = 230;
const CLOSER = 400;
const FAR = 640;

/** Read the live action without the narrow control-flow view of one loop. */
const actionOf = (fighter: Fighter): Fighter['action'] => fighter.action;

interface Fixture {
  state: Fight;
  session: FightSession;
  seat: Seat;
  slider: Fighter;
  target: Fighter;
}

function idle(held: Partial<FightInput['held']> = {}, events: FightInput['events'] = []): FightInput {
  return { held: { left: false, right: false, down: false, up: false, block: false, ...held }, events, jump: false, dodge: false };
}

function sliderFight(seat: Seat, gap: number, sliderOnLeft = true, options: {
  difficulty?: 'warmup' | 'street';
  training?: boolean;
  registry?: FighterRegistry;
  sliderId?: string;
} = {}): Fixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const sliderId = options.sliderId ?? 'slider';
  const match: MatchConfig = seat === 'p1'
    ? { p1: sliderId, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: sliderId, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, options.training === true, match, registry);
  if (options.training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const slider = state[seatSlot[seat]], target = state[seatSlot[opponentSeat(seat)]];
  slider.x = 800; target.x = sliderOnLeft ? 800 + gap : 800 - gap;
  slider.facing = sliderOnLeft ? 1 : -1; target.facing = sliderOnLeft ? -1 : 1;
  const session = new FightSession(difficulty, options.training === true, state, undefined, undefined, registry);
  return { state, session, seat, slider, target };
}

function stepFight(f: Fixture, sample: FightInput = idle()): readonly FightEvent[] {
  if (f.seat === 'p2') f.session.stepFrame(sample);
  else f.session.stepRound({ p1: idleFightInput(), p2: sample });
  return [...(f.state.events as FightEvent[])];
}

function pinGap(f: Fixture, gap: number): void {
  f.target.x = f.slider.x + (f.slider.facing === 1 ? gap : -gap);
  f.target.facing = f.slider.facing === 1 ? -1 : 1;
}

function pinBoth(f: Fixture, sliderX: number, gap: number): void {
  f.slider.x = sliderX;
  f.target.x = sliderX + (f.slider.facing === 1 ? gap : -gap);
  f.target.facing = f.slider.facing === 1 ? -1 : 1;
}

function keepAlive(f: Fixture): void {
  f.target.hp = f.target.maxHp;
}

function order(f: Fixture): number {
  return Math.sign(f.target.x - f.slider.x);
}

function withoutSlide(): FighterRegistry {
  const base = FIGHTERS.descriptor('slider');
  const descriptor: FighterDescriptor = { ...base, id: 'slider-no-slide', grants: base.grants.filter(entry => entry !== 'sliderKneeSlide') };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

test('the named Slider policy declares the Underfoot path on both seats', () => {
  assert.deepEqual(policyPaths('slider', 'p1'), SLIDER_POLICY_PATHS);
  assert.deepEqual(policyPaths('slider', 'p2'), SLIDER_POLICY_PATHS);
  assert.ok(SLIDER_POLICY_PATHS.some(path => path.join('>') === 'sliderKneeSlide'));
  assert.ok(policyAbilities('slider', 'p1').includes('sliderKneeSlide'));
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderKneeSlide'));
  assert.ok(sliderSlideReach() > moves.sliderEncore.range - 18, 'the closer band sits beyond the Encore');
});

test('the production policy starts Underfoot from a valid approach, crosses over and later slides back', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const f = sliderFight(seat, CLOSER, onLeft, { difficulty: 'street', training: true });
      if (f.slider.action !== null || f.state.actionSeq !== 0) {
        throw new Error('a hand-staged start cannot satisfy the production-policy witness');
      }
      const startOrder = order(f);
      const startSliderX = f.slider.x, startTargetX = f.target.x;
      let started = false, crossed = false, woke = false, returned = false;
      let firstFacing = f.slider.facing;
      for (let i = 0; i < 7200 && !returned; i++) {
        keepAlive(f);
        stepFight(f);
        if (!started && actionOf(f.slider)?.kind === 'sliderKneeSlide') {
          started = true;
          firstFacing = f.slider.facing;
        }
        if (started && f.state.transfer) crossed ||= order(f) === -startOrder;
        if (crossed && !f.state.transfer && f.target.reaction !== 'down' && f.target.reaction !== 'getup' && f.target.y === 0) {
          woke = true;
          assert.equal(order(f), -startOrder, `${seat} ${onLeft}: the sides stay swapped after wake-up`);
          assert.equal(f.slider.facing, f.target.x >= f.slider.x ? 1 : -1, `${seat} ${onLeft}: the policy resumes with the new facing`);
        }
        if (woke && actionOf(f.slider)?.kind === 'sliderKneeSlide' && f.slider.facing === -firstFacing) returned = true;
      }
      assert.equal(started, true, `${seat} ${onLeft}: the named policy starts Underfoot from the approach`);
      assert.equal(crossed, true, `${seat} ${onLeft}: the clean hit crosses the victim over`);
      assert.equal(woke, true, `${seat} ${onLeft}: the defender wakes without a reset`);
      assert.equal(returned, true, `${seat} ${onLeft}: a later legal slide starts in the opposite direction`);
      assert.notEqual(f.slider.x, startSliderX, `${seat} ${onLeft}: the Slider moved under its own travel`);
      assert.notEqual(f.target.x, startTargetX, `${seat} ${onLeft}: the victim moved under the transfer`);
      f.session.dispose();
    }
  }
});

test('Underfoot is the first choice among overlapping legal options on both seats, facings and difficulties', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const close = sliderFight(seat, CLOSE, onLeft, { difficulty, training: true });
        let opener: string | null = null;
        for (let i = 0; i < 120 && opener === null; i++) {
          pinGap(close, CLOSE);
          keepAlive(close);
          stepFight(close);
          opener = close.slider.action?.kind ?? null;
        }
        assert.equal(opener, 'sliderKneeSlide',
          `${difficulty} ${seat} ${onLeft}: the overlapping legal bands open with Underfoot, ahead of the jab variety and every signature technique`);
        close.session.dispose();
      }
    }
  }
});

test('Underfoot is refused out of range, without the grant, while spent, or while the defender is down', () => {
  const far = sliderFight('p2', FAR, true, { difficulty: 'street', training: true });
  far.slider.facing = 1; far.target.facing = -1;
  for (let i = 0; i < 240; i++) {
    pinBoth(far, 400, FAR);
    keepAlive(far);
    stepFight(far);
    assert.ok(Math.abs(far.target.x - far.slider.x) > sliderSlideReach(), 'the pinned gap stays outside genuine contact');
    assert.notEqual(far.slider.action?.kind, 'sliderKneeSlide', 'an out-of-range seat never starts Underfoot');
  }
  far.session.dispose();

  const beyond = sliderFight('p2', 529, true, { difficulty: 'street', training: true });
  beyond.slider.facing = 1; beyond.target.facing = -1;
  for (let i = 0; i < 240; i++) {
    pinBoth(beyond, 400, 529);
    keepAlive(beyond);
    stepFight(beyond);
    assert.ok(Math.abs(beyond.target.x - beyond.slider.x) > sliderSlideReach(), '529 px stays outside the policy start reach');
    assert.notEqual(beyond.slider.action?.kind, 'sliderKneeSlide', 'the named policy refuses Underfoot just beyond the recalibrated reach');
  }
  beyond.session.dispose();

  const missing = sliderFight('p2', CLOSER, true, { difficulty: 'street', training: true, registry: withoutSlide(), sliderId: 'slider-no-slide' });
  for (let i = 0; i < 480; i++) {
    pinGap(missing, CLOSER);
    keepAlive(missing);
    stepFight(missing);
    assert.notEqual(missing.slider.action?.kind, 'sliderKneeSlide', 'a missing grant never invents Underfoot');
  }
  missing.session.dispose();

  // The spent slide: the reuse pause charged on a finished slide refuses the
  // opener, and the seat yields to the ordinary close answers instead of
  // repeating the committed low.
  const spent = sliderFight('p2', CLOSE, true, { difficulty: 'street', training: true });
  spent.state.slider.p2.slidePause = 99;
  let fallback: string | null = null;
  for (let i = 0; i < 480 && fallback === null; i++) {
    pinGap(spent, CLOSE);
    keepAlive(spent);
    stepFight(spent);
    assert.notEqual(spent.slider.action?.kind, 'sliderKneeSlide', 'a charged reuse pause never starts Underfoot');
    fallback = spent.slider.action?.kind ?? null;
  }
  assert.ok(fallback === 'sliderJabLeft' || fallback === 'sliderJabRight' || fallback === 'sliderCrouchJab',
    `the spent slide yields to an ordinary close attack, got ${fallback}`);
  spent.session.dispose();

  // The airborne target sits outside every grounded opener: the corridor
  // refuses the committed low until the defender is back on the floor.
  const air = sliderFight('p2', CLOSER, true, { difficulty: 'street', training: true });
  for (let i = 0; i < 240; i++) {
    pinGap(air, CLOSER);
    keepAlive(air);
    air.target.y = 120;
    stepFight(air);
    assert.notEqual(air.slider.action?.kind, 'sliderKneeSlide', 'an airborne target never starts Underfoot');
  }
  air.session.dispose();

  const down = sliderFight('p2', CLOSER, true, { difficulty: 'street', training: true });
  let sawSlide = false, sawDown = false, slidWhileDown = false;
  for (let i = 0; i < 2400; i++) {
    keepAlive(down);
    stepFight(down);
    if (down.slider.action?.kind === 'sliderKneeSlide') sawSlide = true;
    if (down.target.reaction === 'down' || down.target.reaction === 'getup' || down.state.transfer) {
      sawDown = true;
      slidWhileDown ||= down.slider.action?.kind === 'sliderKneeSlide' && (down.slider.action.time ?? 0) < dt * 1.5;
    }
    if (sawSlide && sawDown && down.target.reaction !== 'down' && down.target.reaction !== 'getup' && !down.state.transfer) break;
  }
  assert.equal(sawSlide, true, 'the closer still starts Underfoot against a standing target');
  assert.equal(sawDown, true, 'the clean hit puts the defender down');
  assert.equal(slidWhileDown, false, 'the policy never starts Underfoot while the defender is down');
  down.session.dispose();
});

test('Warmup and Street exchange by tier: Underfoot opens, the scream claims a walk-in, and the recorded starts and outcomes stay legal', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = sliderFight('p2', FAR, true, { difficulty, training: true });
    const tierOf = (kind: string): number => kind === 'sliderKneeSlide' ? 1
      : kind === 'sliderEncore' || kind === 'sliderScream' || kind === 'sliderManeWindmill'
        || kind === 'sliderHairWhirl' || kind === 'sliderDoublePlunge' ? 2
      : kind === 'sliderJabLeft' || kind === 'sliderJabRight' || kind === 'sliderCrouchJab'
        || kind === 'sliderKnee' || kind === 'sliderKneeJump' ? 3 : 0;
    const started = new Set<string>();
    const tiers = new Set<number>();
    let hits = 0, engagements = 0, idleAfterSlide = 0;
    // One walk-in engagement at a time: seed the human beyond every band,
    // watch the production policy start exactly one opener, let it finish,
    // then reseed the next walk-in while that opener's reuse pause still
    // runs — so consecutive engagements meet a spent prior tier, like real
    // continuous exchanges do.
    let phase: 'seeded' | 'live' | 'cooling' = 'seeded';
    let coolingFor = 0;
    f.target.x = f.slider.x + (f.slider.facing === 1 ? FAR : -FAR);
    f.target.facing = f.slider.facing === 1 ? -1 : 1;
    for (let i = 0; i < 12000 && !(engagements >= 5 && tiers.has(1) && tiers.has(2)); i++) {
      keepAlive(f);
      if (phase === 'seeded' && f.slider.action) {
        phase = 'live';
        started.add(f.slider.action.kind);
        tiers.add(tierOf(f.slider.action.kind));
      } else if (phase === 'live' && !f.slider.action) {
        phase = 'cooling';
        coolingFor = 0;
      } else if (phase === 'cooling') {
        coolingFor += dt;
        if (coolingFor >= 0.3) {
          f.target.x = f.slider.x + (f.slider.facing === 1 ? FAR : -FAR);
          f.target.facing = f.slider.facing === 1 ? -1 : 1;
          phase = 'seeded';
          engagements += 1;
        }
      }
      const walkIn = f.target.x > f.slider.x;
      const events = stepFight(f, idle(walkIn ? { left: true } : { right: true }));
      hits += events.filter(event => event.type === 'hit'
        && (f.seat === 'p2' ? event.target === 'player' : event.target === 'worker')).length;
      if (phase !== 'live') idleAfterSlide += dt;
    }
    assert.equal(tiers.has(1), true, `${difficulty}: Underfoot opens a corridor engagement (recorded starts: ${[...started].join(', ')})`);
    assert.equal(tiers.has(2), true, `${difficulty}: a signature technique takes a walk-in or a spent-slide opening (recorded starts: ${[...started].join(', ')})`);
    assert.ok(hits >= 2, `${difficulty}: the exchanges resolve real contacts (${hits})`);
    assert.ok(idleAfterSlide >= sliderPacing(difficulty).neutralGap - 0.02, `${difficulty}: the finished openers leave a readable pause`);
    f.session.dispose();

    const blocked = sliderFight('p2', CLOSER, true, { difficulty, training: true });
    let slideStarted = false, sawBlock = false, recovered = false, idleFor = 0, restarted = false;
    for (let i = 0; i < 2400; i++) {
      if (!slideStarted) pinGap(blocked, CLOSER);
      keepAlive(blocked);
      stepFight(blocked, recovered ? idle() : idle({ down: true, block: true }));
      if (blocked.slider.action?.kind === 'sliderKneeSlide') slideStarted = true;
      sawBlock ||= blocked.slider.action?.result === 'block';
      if (slideStarted && !blocked.slider.action) recovered = true;
      if (recovered) idleFor += dt;
      if (recovered && blocked.slider.action) { restarted = true; break; }
    }
    assert.equal(slideStarted, true, `${difficulty}: the closer starts Underfoot into the low guard`);
    assert.equal(sawBlock, true, `${difficulty}: the low guard blocks the slide`);
    assert.equal(recovered, true, `${difficulty}: the blocked slide recovers`);
    assert.ok(idleFor >= sliderPacing(difficulty).neutralGap - 0.02, `${difficulty}: the block leaves a usable response interval`);
    assert.equal(restarted, true, `${difficulty}: the next action waits for that interval`);
    blocked.session.dispose();

    const whiff = sliderFight('p2', CLOSER, true, { difficulty, training: true });
    let startedWhiff = false, missed = false, recoveredWhiff = false, idleWhiff = 0;
    for (let i = 0; i < 240 && !startedWhiff; i++) {
      pinGap(whiff, CLOSER);
      stepFight(whiff);
      startedWhiff = whiff.slider.action?.kind === 'sliderKneeSlide';
    }
    assert.equal(startedWhiff, true, `${difficulty}: the closer starts Underfoot`);
    whiff.target.x += whiff.slider.facing === 1 ? 280 : -280;
    for (let i = 0; i < 240; i++) {
      stepFight(whiff);
      missed ||= whiff.slider.action?.result !== 'hit' && whiff.slider.action?.result !== 'block' && startedWhiff && !whiff.slider.action;
      if (!whiff.slider.action && startedWhiff) { recoveredWhiff = true; break; }
    }
    assert.equal(whiff.state.slider.p2.lastResult, 'whiff', `${difficulty}: the stepped-out slide records a miss`);
    assert.equal(recoveredWhiff, true, `${difficulty}: the missed slide recovers`);
    for (let i = 0; i < 480 && idleWhiff < sliderPacing(difficulty).encoreYield; i++) {
      stepFight(whiff);
      if (!whiff.slider.action) idleWhiff += dt;
      else break;
    }
    assert.ok(idleWhiff >= sliderPacing(difficulty).neutralGap - 0.02, `${difficulty}: the miss leaves a usable response interval`);
    whiff.session.dispose();
  }
});

test('Versus against CPU, active Practice and the DEV Slider seats inherit the named Underfoot policy', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'slider', p2Controller: 'ai' });
  round.start();
  const versus = round.state as unknown as Fight;
  for (let i = 0; i < 200 && versus.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  versus.player.x = 430; versus.worker.x = 430 + CLOSER;
  let versusStarted = false;
  for (let i = 0; i < 480 && !versusStarted; i++) {
    round.stepCpuRound(idleFightInput());
    versusStarted = versus.worker.action?.kind === 'sliderKneeSlide';
  }
  assert.equal(versusStarted, true, 'Versus CPU starts Underfoot from the closer band');
  round.dispose();

  const practice = prepareFreePractice({ player: 'boxer', dummy: 'slider' }, 'cpu');
  practice.player.x = 430; practice.worker.x = 430 + CLOSER;
  const practiceSession = new FightSession('street', true, practice, undefined, undefined, FIGHTERS);
  let practiceStarted = false;
  for (let i = 0; i < 480 && !practiceStarted; i++) {
    practiceSession.stepFrame(idleFightInput());
    practiceStarted = practice.worker.action?.kind === 'sliderKneeSlide';
  }
  assert.equal(practiceStarted, true, 'active Practice CPU starts Underfoot from the closer band');
  practiceSession.dispose();

  assert.equal(FIGHTERS.descriptor('slider').policy, 'slider', 'the DEV Slider seat names the production policy');
  for (const seat of ['p1', 'p2'] as const) {
    const dev = sliderFight(seat, CLOSER, true, { difficulty: 'street' });
    let devStarted = false;
    for (let i = 0; i < 480 && !devStarted; i++) {
      stepFight(dev);
      devStarted = dev.slider.action?.kind === 'sliderKneeSlide';
    }
    assert.equal(devStarted, true, `the DEV match under the named policy starts Underfoot on ${seat}`);
    dev.session.dispose();
  }
});
