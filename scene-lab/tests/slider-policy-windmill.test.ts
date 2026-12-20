import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import {
  SLIDER_MANE_WINDMILL_CONTACT_GAP, SLIDER_POLICY_ABILITIES, SLIDER_POLICY_PATHS,
  sliderManeWindmillReach, sliderPacing,
} from '../src/fight/slider-brain.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { createFightState, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { moves } from '../src/fight/moves.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

/**
 * Named `slider` policy selection of Mane Windmill (#978). Each witness enters a
 * live fixed-step fight under the production policy and observes the policy
 * itself choose and start the registered three-swing action. Direct `attack`
 * injection is refused as evidence.
 */
const dt = 1 / 120;
const CLOSE = 230;
const BAND = 360;
const OUT = 520;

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

function pinBoth(f: Fixture, leftX: number, gap: number): void {
  const sliderX = f.slider.facing === 1 ? leftX : leftX + gap;
  f.slider.x = sliderX;
  f.target.x = sliderX + (f.slider.facing === 1 ? gap : -gap);
  f.target.facing = f.slider.facing === 1 ? -1 : 1;
}

function keepAlive(f: Fixture): void {
  f.target.hp = f.target.maxHp;
  f.slider.hp = f.slider.maxHp;
}

function withoutWindmill(): FighterRegistry {
  const base = FIGHTERS.descriptor('slider');
  const descriptor: FighterDescriptor = { ...base, id: 'slider-no-windmill', grants: base.grants.filter(entry => entry !== 'sliderManeWindmill') };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

function recoverPress(): FightInput {
  return idle({}, [{ type: 'press', button: 'light' }]);
}

/** Re-open a recovering window whenever the target is free and the series has not started. */
function openRecover(target: Fighter, started: boolean): FightInput {
  return !started && target.action === null ? recoverPress() : idle();
}

function recovering(target: Fighter): boolean {
  const action = target.action;
  if (!action) return false;
  const move = moves[action.kind];
  return action.time > move.windup + move.active + 1e-9;
}

function windmillHits(events: readonly FightEvent[]): FightEvent[] {
  return events.filter(event => event.type === 'hit' && event.attack === 'sliderManeWindmill');
}

test('the named Slider policy declares the Mane Windmill path on both seats', () => {
  assert.deepEqual(policyPaths('slider', 'p1'), SLIDER_POLICY_PATHS);
  assert.deepEqual(policyPaths('slider', 'p2'), SLIDER_POLICY_PATHS);
  assert.ok(SLIDER_POLICY_PATHS.some(path => path.join('>') === 'sliderManeWindmill'),
    'the Mane Windmill path is a standing standalone start');
  assert.ok(policyAbilities('slider', 'p1').includes('sliderManeWindmill'));
  assert.ok(policyAbilities('slider', 'p2').includes('sliderManeWindmill'));
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderManeWindmill'));
  assert.ok(sliderManeWindmillReach() > moves.sliderEncore.range - 18, 'the mane band reaches past the Encore');
  assert.equal(SLIDER_MANE_WINDMILL_CONTACT_GAP, 474, 'the measured corridor keeps the probed contact boundary');
  assert.ok(SLIDER_MANE_WINDMILL_CONTACT_GAP > moves.sliderManeWindmill.range - 1,
    'the measured gap stays at the genuine last contact');
});

test('the production policy starts Mane Windmill on a recovering opening and finishes the three-swing series', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const f = sliderFight(seat, BAND, onLeft, { difficulty: 'street', training: true });
      if (f.slider.action !== null || f.state.actionSeq !== 0) {
        throw new Error('a hand-staged start cannot satisfy the production-policy witness');
      }
      // The spend run (#1006): the priority gives the recovering opening to
      // Underfoot first, so the witness spends the slide with a stepped-out
      // whiff and observes the charged pause yield the next opening to the
      // committed series.
      let slideStarted = false, slideSpent = false;
      for (let i = 0; i < 120 && !slideStarted; i++) {
        pinBoth(f, 400, BAND);
        keepAlive(f);
        stepFight(f);
        slideStarted = actionOf(f.slider)?.kind === 'sliderKneeSlide';
      }
      assert.equal(slideStarted, true, `${seat} ${onLeft}: the priority starts Underfoot on the first recovering opening`);
      f.target.x += f.slider.facing === 1 ? 280 : -280;
      for (let i = 0; i < 240 && !slideSpent; i++) {
        keepAlive(f);
        stepFight(f);
        slideSpent = !f.slider.action && f.state.slider[f.seat].slidePause > 0;
      }
      assert.equal(slideSpent, true, `${seat} ${onLeft}: the stepped-out slide whiffs and charges its reuse pause`);
      let started = false, startGap = NaN, lashes = 0, recovered = false, nextChoice = false;
      const strikes = new Set<number>();
      for (let i = 0; i < 2400 && !nextChoice; i++) {
        keepAlive(f);
        if (!started) pinBoth(f, 400, BAND);
        const events = stepFight(f, openRecover(f.target, started));
        const action = actionOf(f.slider);
        if (!started && action?.kind === 'sliderManeWindmill') {
          started = true;
          startGap = Math.abs(f.target.x - f.slider.x);
          assert.equal(recovering(f.target), true, `${seat} ${onLeft}: the series starts on the live recovery window`);
          assert.ok(f.state.slider[f.seat].slidePause > 0, `${seat} ${onLeft}: the spent slide yields the window to the signature`);
        }
        if (started && action?.kind === 'sliderManeWindmill') {
          for (const hit of windmillHits(events)) {
            lashes += 1;
            if (hit.strike !== undefined) strikes.add(hit.strike);
          }
        }
        if (started && !action) recovered = true;
        if (recovered && action) nextChoice = true;
      }
      assert.equal(started, true, `${seat} ${onLeft}: the named policy starts Mane Windmill in range`);
      assert.ok(startGap <= sliderManeWindmillReach(), `${seat} ${onLeft}: the series opens inside the measured mane reach`);
      assert.equal(lashes, 3, `${seat} ${onLeft}: the committed series resolves three lashes`);
      assert.deepEqual([...strikes].sort(), [0, 1, 2], `${seat} ${onLeft}: each lash keeps its own window`);
      assert.equal(recovered, true, `${seat} ${onLeft}: the finite series returns to idle`);
      assert.equal(nextChoice, true, `${seat} ${onLeft}: the next legal choice waits for recovery`);
      f.session.dispose();
    }
  }
});

test('Mane Windmill is refused out of range, without the grant, and while crouched', () => {
  // The overlapping mane band opens with Underfoot under the priority
  // (#1006), so the series refusals carry this witness.
  const idleBand = sliderFight('p2', BAND, true, { difficulty: 'street', training: true });
  for (let i = 0; i < 240; i++) {
    pinBoth(idleBand, 400, BAND);
    keepAlive(idleBand);
    stepFight(idleBand);
    assert.notEqual(idleBand.slider.action?.kind, 'sliderManeWindmill', 'an idle in-range target keeps the authored openers');
  }
  idleBand.session.dispose();

  const far = sliderFight('p2', OUT, true, { difficulty: 'street', training: true });
  for (let i = 0; i < 360; i++) {
    pinBoth(far, 400, OUT);
    keepAlive(far);
    stepFight(far, openRecover(far.target, false));
    assert.ok(Math.abs(far.target.x - far.slider.x) > sliderManeWindmillReach(), 'the pinned gap stays outside genuine mane contact');
    assert.notEqual(far.slider.action?.kind, 'sliderManeWindmill', 'an out-of-range seat never starts Mane Windmill');
  }
  far.session.dispose();

  const missing = sliderFight('p2', BAND, true, { difficulty: 'street', training: true, registry: withoutWindmill(), sliderId: 'slider-no-windmill' });
  for (let i = 0; i < 480; i++) {
    pinBoth(missing, 400, BAND);
    keepAlive(missing);
    stepFight(missing, openRecover(missing.target, false));
    assert.notEqual(missing.slider.action?.kind, 'sliderManeWindmill', 'a missing grant never invents Mane Windmill');
  }
  missing.session.dispose();

  const crouched = sliderFight('p2', BAND, true, { difficulty: 'street', training: true });
  let pressedCrouch = false;
  for (let i = 0; i < 360; i++) {
    pinBoth(crouched, 400, BAND);
    keepAlive(crouched);
    const sample = pressedCrouch ? idle({ down: true }) : idle({ down: true }, [{ type: 'press', button: 'light' }]);
    pressedCrouch = true;
    stepFight(crouched, sample);
    assert.notEqual(crouched.slider.action?.kind, 'sliderManeWindmill', 'a crouched defender refuses the standing series');
  }
  crouched.session.dispose();
});

test('Warmup and Street mix Mane Windmill with the other authored moves and leave a response window after block and miss', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = sliderPacing(difficulty);
    // The priority gives recovering openings to Underfoot while it is ready,
    // so every windmill witness below runs on a spent slide (#1006).
    const f = sliderFight('p2', BAND, true, { difficulty, training: true });
    f.state.slider.p2.slidePause = 99;
    const started = new Set<string>();
    let sawWindmill = false, recovered = false, idleAfterWindmill = 0, playerActed = false;
    for (let i = 0; i < 9600; i++) {
      keepAlive(f);
      if (!sawWindmill) pinBoth(f, 400, BAND);
      const sample = !sawWindmill ? openRecover(f.target, false)
        : recovered && !playerActed ? idle({}, [{ type: 'press', button: 'light' }]) : idle();
      stepFight(f, sample);
      if (f.slider.action) started.add(f.slider.action.kind);
      if (f.slider.action?.kind === 'sliderManeWindmill') sawWindmill = true;
      if (sawWindmill && !f.slider.action) {
        recovered = true;
        idleAfterWindmill += dt;
      }
      if (recovered && f.target.action?.kind === 'jab') playerActed = true;
      if (sawWindmill && recovered && playerActed && (started.has('sliderJabLeft') || started.has('sliderJabRight')
        || started.has('sliderEncore') || started.has('sliderScream') || started.has('sliderKneeSlide')
        || started.has('sliderHairWhirl') || started.has('sliderCrouchJab') || started.has('sliderKnee'))) break;
    }
    assert.equal(sawWindmill, true, `${difficulty}: Mane Windmill occurs`);
    assert.equal(recovered, true, `${difficulty}: the series returns to idle`);
    assert.equal(playerActed, true, `${difficulty}: the defender can answer after recovery`);
    assert.ok(idleAfterWindmill >= pacing.neutralGap - 0.02, `${difficulty}: the finished series leaves a readable pause`);
    assert.equal(started.has('sliderJabLeft') || started.has('sliderJabRight') || started.has('sliderEncore')
      || started.has('sliderScream') || started.has('sliderKneeSlide') || started.has('sliderHairWhirl')
      || started.has('sliderCrouchJab') || started.has('sliderKnee'), true,
      `${difficulty}: another authored option remains available`);
    f.session.dispose();

    const blocked = sliderFight('p2', BAND, true, { difficulty, training: true });
    blocked.state.slider.p2.slidePause = 99;
    let windmillStarted = false, sawBlock = false, recoveredBlock = false, idleFor = 0, restarted = false;
    for (let i = 0; i < 2400; i++) {
      if (!windmillStarted) pinBoth(blocked, 400, BAND);
      keepAlive(blocked);
      const sample = !windmillStarted ? openRecover(blocked.target, false)
        : !blocked.target.action ? idle({ block: true }) : idle();
      stepFight(blocked, sample);
      if (blocked.slider.action?.kind === 'sliderManeWindmill') windmillStarted = true;
      sawBlock ||= blocked.slider.action?.result === 'block';
      if (windmillStarted && !blocked.slider.action) recoveredBlock = true;
      if (recoveredBlock) idleFor += dt;
      if (recoveredBlock && blocked.slider.action) { restarted = true; break; }
    }
    assert.equal(windmillStarted, true, `${difficulty}: the recovering opening starts Mane Windmill into the guard`);
    assert.equal(sawBlock, true, `${difficulty}: the standing guard blocks a lash`);
    assert.equal(recoveredBlock, true, `${difficulty}: the blocked series recovers`);
    assert.ok(idleFor >= pacing.neutralGap - 0.02, `${difficulty}: the block leaves a usable response interval`);
    assert.equal(restarted, true, `${difficulty}: the next action waits for that interval`);
    blocked.session.dispose();

    const whiff = sliderFight('p2', BAND, true, { difficulty, training: true });
    whiff.state.slider.p2.slidePause = 99;
    let startedWhiff = false, recoveredWhiff = false, idleWhiff = 0;
    for (let i = 0; i < 1200 && !startedWhiff; i++) {
      pinBoth(whiff, 400, BAND);
      keepAlive(whiff);
      stepFight(whiff, openRecover(whiff.target, false));
      startedWhiff = whiff.slider.action?.kind === 'sliderManeWindmill';
    }
    assert.equal(startedWhiff, true, `${difficulty}: the recovering opening starts Mane Windmill`);
    whiff.target.x += whiff.slider.facing === 1 ? 280 : -280;
    for (let i = 0; i < 360; i++) {
      stepFight(whiff);
      if (!whiff.slider.action && startedWhiff) { recoveredWhiff = true; break; }
    }
    assert.equal(whiff.state.slider.p2.lastResult, 'whiff', `${difficulty}: the stepped-out series records a miss`);
    assert.equal(recoveredWhiff, true, `${difficulty}: the missed series recovers`);
    for (let i = 0; i < 480 && idleWhiff < pacing.windmillYield; i++) {
      stepFight(whiff);
      if (!whiff.slider.action) idleWhiff += dt;
      else break;
    }
    assert.ok(idleWhiff >= pacing.neutralGap - 0.02, `${difficulty}: the miss leaves a usable response interval`);
    whiff.session.dispose();
  }
});

test('an interrupted windup ends the series and the recovered seat makes its next legal choice', () => {
  const f = sliderFight('p2', BAND, true, { difficulty: 'street', training: true });
  f.state.slider.p2.slidePause = 99;
  let started = false, interrupted = false, recovered = false, nextChoice = false, countered = false;
  for (let i = 0; i < 1200 && !nextChoice; i++) {
    keepAlive(f);
    if (!started) pinBoth(f, 400, BAND);
    else if (!interrupted) pinGap(f, CLOSE);
    let sample = openRecover(f.target, started);
    if (started && f.slider.action?.kind === 'sliderManeWindmill'
      && (f.slider.action.time ?? 0) < moves.sliderManeWindmill.windup
      && f.target.action === null && !countered) {
      sample = recoverPress();
      countered = true;
    }
    stepFight(f, sample);
    started ||= f.slider.action?.kind === 'sliderManeWindmill';
    if (started && (f.slider.reaction === 'light' || f.slider.reaction === 'heavy' || f.slider.hurt > 0)) interrupted = true;
    if (interrupted && !f.slider.action && f.slider.reaction === null) recovered = true;
    if (recovered && f.slider.action) nextChoice = true;
  }
  assert.equal(started, true, 'the recovering opening starts Mane Windmill');
  assert.equal(interrupted, true, 'a hit during the windup interrupts the committed series');
  assert.equal(recovered, true, 'the interrupted seat returns to idle');
  assert.equal(nextChoice, true, 'the recovered seat makes its next legal choice');
  f.session.dispose();
});

test('Versus against CPU, active Practice and the DEV Slider seats inherit the named Mane Windmill policy', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'slider', p2Controller: 'ai' });
  round.start();
  const versus = round.state as unknown as Fight;
  for (let i = 0; i < 200 && versus.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  versus.player.x = 400; versus.worker.x = 400 + BAND;
  // The priority gives recovering openings to Underfoot while it is ready,
  // so the inheritance witnesses run on a spent slide (#1006).
  versus.slider.p2.slidePause = 99;
  let versusStarted = false;
  for (let i = 0; i < 1200 && !versusStarted; i++) {
    versus.worker.x = 400 + BAND; versus.player.x = 400;
    const sample = versus.player.action === null
      ? { ...idleFightInput(), events: [{ type: 'press' as const, button: 'light' as const }] }
      : idleFightInput();
    round.stepCpuRound(sample);
    versusStarted = versus.worker.action?.kind === 'sliderManeWindmill';
    versus.player.hp = versus.player.maxHp;
    versus.worker.hp = versus.worker.maxHp;
  }
  assert.equal(versusStarted, true, 'Versus CPU starts Mane Windmill on the recovering opening');
  round.dispose();

  const practice = prepareFreePractice({ player: 'boxer', dummy: 'slider' }, 'cpu');
  practice.player.x = 400; practice.worker.x = 400 + BAND;
  practice.slider.p2.slidePause = 99;
  const practiceSession = new FightSession('street', true, practice, undefined, undefined, FIGHTERS);
  let practiceStarted = false;
  for (let i = 0; i < 1200 && !practiceStarted; i++) {
    practice.worker.x = 400 + BAND; practice.player.x = 400;
    const sample = practice.player.action === null
      ? { ...idleFightInput(), events: [{ type: 'press' as const, button: 'light' as const }] }
      : idleFightInput();
    practiceSession.stepFrame(sample);
    practiceStarted = practice.worker.action?.kind === 'sliderManeWindmill';
    practice.player.hp = practice.player.maxHp;
    practice.worker.hp = practice.worker.maxHp;
  }
  assert.equal(practiceStarted, true, 'active Practice CPU starts Mane Windmill on the recovering opening');
  practiceSession.dispose();

  assert.equal(FIGHTERS.descriptor('slider').policy, 'slider', 'the DEV Slider seat names the production policy');
  for (const seat of ['p1', 'p2'] as const) {
    const dev = sliderFight(seat, BAND, true, { difficulty: 'street' });
    dev.state.slider[seat].slidePause = 99;
    let devStarted = false;
    for (let i = 0; i < 1200 && !devStarted; i++) {
      pinBoth(dev, 400, BAND);
      keepAlive(dev);
      stepFight(dev, openRecover(dev.target, false));
      devStarted = dev.slider.action?.kind === 'sliderManeWindmill';
    }
    assert.equal(devStarted, true, `the DEV match under the named policy starts Mane Windmill on ${seat}`);
    dev.session.dispose();
  }
});
