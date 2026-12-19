import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import {
  SLIDER_DOUBLE_PLUNGE_CONTACT_GAP, SLIDER_POLICY_ABILITIES, SLIDER_POLICY_PATHS,
  sliderDoublePlungeReach, sliderHairWhirlReach, sliderPacing,
} from '../src/fight/slider-brain.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { createFightState, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { doublePlungeFlight, moves } from '../src/fight/moves.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

/**
 * Named `slider` policy selection of Double Plunge (#980). Each witness enters a
 * live fixed-step fight under the production policy and observes the policy
 * itself choose and start the registered airborne special. Direct `attack`
 * injection is refused as evidence.
 */
const dt = 1 / 120;
const CLOSE = 230;
const ARC = 760;
const OUT = 1000;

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
}

function withoutPlunge(): FighterRegistry {
  const base = FIGHTERS.descriptor('slider');
  const descriptor: FighterDescriptor = { ...base, id: 'slider-no-plunge', grants: base.grants.filter(entry => entry !== 'sliderDoublePlunge') };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

function walkToward(f: Fixture): FightInput {
  return f.slider.facing === 1 ? idle({ left: true }) : idle({ right: true });
}

function recoverPress(): FightInput {
  return idle({}, [{ type: 'press', button: 'light' }]);
}

function recovering(target: Fighter): boolean {
  const action = target.action;
  if (!action) return false;
  const move = moves[action.kind];
  return action.time > move.windup + move.active + 1e-9;
}

test('the named Slider policy declares the Double Plunge path on both seats', () => {
  assert.deepEqual(policyPaths('slider', 'p1'), SLIDER_POLICY_PATHS);
  assert.deepEqual(policyPaths('slider', 'p2'), SLIDER_POLICY_PATHS);
  assert.ok(SLIDER_POLICY_PATHS.some(path => path.join('>') === 'sliderDoublePlunge'),
    'the Double Plunge path is a standing standalone start');
  assert.ok(policyAbilities('slider', 'p1').includes('sliderDoublePlunge'));
  assert.ok(policyAbilities('slider', 'p2').includes('sliderDoublePlunge'));
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderDoublePlunge'));
  assert.ok(sliderDoublePlungeReach() > sliderHairWhirlReach(), 'the arc band reaches past Hair Whirl');
  assert.ok(SLIDER_DOUBLE_PLUNGE_CONTACT_GAP > moves.sliderDoublePlunge.range,
    'the measured corridor includes the committed travel past catalog range');
});

test('the production policy starts Double Plunge on a valid opening and observes the airborne thrust and landing', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const f = sliderFight(seat, ARC, onLeft, { difficulty: 'street', training: true });
      if (f.slider.action !== null || f.state.actionSeq !== 0) {
        throw new Error('a hand-staged start cannot satisfy the production-policy witness');
      }
      let pressed = false, started = false, startGap = NaN, airborne = false, thrust = false, landed = false, recovered = false;
      for (let i = 0; i < 900 && !recovered; i++) {
        keepAlive(f);
        if (!started) pinBoth(f, 400, ARC);
        const sample = pressed ? idle() : recoverPress();
        pressed = true;
        stepFight(f, sample);
        const action = actionOf(f.slider);
        if (!started && action?.kind === 'sliderDoublePlunge') {
          started = true;
          startGap = Math.abs(f.target.x - f.slider.x);
          assert.equal(recovering(f.target), true, `${seat} ${onLeft}: the leap starts on the live recovery window`);
        }
        if (started && action?.kind === 'sliderDoublePlunge') {
          airborne ||= f.slider.y > 0 && doublePlungeFlight(action.time);
          thrust ||= airborne && action.time >= moves.sliderDoublePlunge.windup
            && action.time < moves.sliderDoublePlunge.windup + moves.sliderDoublePlunge.active;
        }
        if (started && airborne && f.slider.y === 0) landed = true;
        if (landed && !f.slider.action) recovered = true;
      }
      assert.equal(started, true, `${seat} ${onLeft}: the named policy starts Double Plunge in range`);
      assert.ok(startGap > sliderHairWhirlReach() && startGap <= sliderDoublePlungeReach(),
        `${seat} ${onLeft}: the leap opens inside the measured arc corridor`);
      assert.equal(airborne, true, `${seat} ${onLeft}: the committed arc leaves the floor`);
      assert.equal(thrust, true, `${seat} ${onLeft}: the airborne thrust window is reached`);
      assert.equal(landed, true, `${seat} ${onLeft}: the arc plants on landing`);
      assert.equal(recovered, true, `${seat} ${onLeft}: the landed recovery returns to idle`);
      f.session.dispose();
    }
  }
});

test('a default-spawn walk-in still belongs to the scream, not Double Plunge', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const match: MatchConfig = seat === 'p1'
      ? { p1: 'slider', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
      : { p1: 'boxer', p2: 'slider', controllers: { p1: 'human', p2: 'ai' } };
    const state = createFightState('street', true, match, FIGHTERS);
    state.training.dummy = 'cpu';
    state.phase = 'fighting'; state.countdown = 0;
    const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
    const slider = state[seatSlot[seat]], target = state[seatSlot[opponentSeat(seat)]];
    const walk = seat === 'p2'
      ? idle({ right: target.facing === 1 })
      : idle({ left: target.facing === -1, right: target.facing === 1 });
    let plunged = false, screamed = false;
    for (let i = 0; i < 480 && !screamed; i++) {
      target.hp = target.maxHp;
      if (seat === 'p2') session.stepFrame(walk);
      else session.stepRound({ p1: idleFightInput(), p2: walk });
      plunged ||= slider.action?.kind === 'sliderDoublePlunge';
      screamed = slider.action?.kind === 'sliderScream';
    }
    assert.equal(plunged, false, `${seat}: the spawn walk-in never starts Double Plunge`);
    assert.equal(screamed, true, `${seat}: the scream still catches the grounded advance from spawn`);
    session.dispose();
  }
});

test('Double Plunge is refused out of range, without the grant, while crouched or advancing, and the close opener stays a jab', () => {
  const close = sliderFight('p2', CLOSE, true, { difficulty: 'street', training: true });
  let opener: string | null = null;
  for (let i = 0; i < 120 && opener === null; i++) {
    pinGap(close, CLOSE);
    keepAlive(close);
    stepFight(close);
    opener = close.slider.action?.kind ?? null;
  }
  assert.ok(opener === 'sliderJabLeft' || opener === 'sliderJabRight', 'the close opener stays a standing jab');
  close.session.dispose();

  const idleFar = sliderFight('p2', ARC, true, { difficulty: 'street', training: true });
  for (let i = 0; i < 360; i++) {
    pinBoth(idleFar, 400, ARC);
    keepAlive(idleFar);
    stepFight(idleFar);
    assert.notEqual(idleFar.slider.action?.kind, 'sliderDoublePlunge', 'an idle far target keeps the grounded approach');
  }
  idleFar.session.dispose();

  const far = sliderFight('p2', OUT, true, { difficulty: 'street', training: true });
  for (let i = 0; i < 360; i++) {
    pinBoth(far, 300, OUT);
    keepAlive(far);
    stepFight(far);
    assert.ok(Math.abs(far.target.x - far.slider.x) > sliderDoublePlungeReach(), 'the pinned gap stays outside genuine arc contact');
    assert.notEqual(far.slider.action?.kind, 'sliderDoublePlunge', 'an out-of-range seat never starts Double Plunge');
  }
  far.session.dispose();

  const missing = sliderFight('p2', ARC, true, { difficulty: 'street', training: true, registry: withoutPlunge(), sliderId: 'slider-no-plunge' });
  for (let i = 0; i < 480; i++) {
    pinBoth(missing, 400, ARC);
    keepAlive(missing);
    stepFight(missing);
    assert.notEqual(missing.slider.action?.kind, 'sliderDoublePlunge', 'a missing grant never invents Double Plunge');
  }
  missing.session.dispose();

  const crouched = sliderFight('p2', ARC, true, { difficulty: 'street', training: true });
  for (let i = 0; i < 360; i++) {
    pinBoth(crouched, 400, ARC);
    keepAlive(crouched);
    stepFight(crouched, idle({ down: true }));
    assert.notEqual(crouched.slider.action?.kind, 'sliderDoublePlunge', 'a crouched defender refuses the descending mid thrust');
  }
  crouched.session.dispose();

  const advancing = sliderFight('p2', OUT, true, { difficulty: 'street', training: true });
  pinBoth(advancing, 300, OUT);
  let sawAdvanceInBand = false;
  for (let i = 0; i < 480; i++) {
    keepAlive(advancing);
    stepFight(advancing, walkToward(advancing));
    const gap = Math.abs(advancing.target.x - advancing.slider.x);
    const walkingIn = advancing.target.walk !== null && Math.abs(advancing.target.velocity) > 1
      && Math.sign(advancing.target.velocity) === Math.sign(advancing.slider.x - advancing.target.x);
    if (walkingIn && gap > sliderHairWhirlReach() && gap <= sliderDoublePlungeReach()) {
      sawAdvanceInBand = true;
      assert.notEqual(advancing.slider.action?.kind, 'sliderDoublePlunge', 'an advancing target walks under the long windup');
    }
  }
  assert.equal(sawAdvanceInBand, true, 'the advancing defender enters the arc band while still walking in');
  advancing.session.dispose();
});

test('Warmup and Street mix Double Plunge with the other authored moves and leave a response window after block and miss', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = sliderPacing(difficulty);
    const f = sliderFight('p2', ARC, true, { difficulty, training: true });
    const started = new Set<string>();
    let sawPlunge = false, recovered = false, idleAfterPlunge = 0, playerActed = false, opened = false;
    for (let i = 0; i < 9600; i++) {
      keepAlive(f);
      if (!sawPlunge) pinBoth(f, 400, ARC);
      const sample = !opened ? recoverPress()
        : recovered && !playerActed ? idle({}, [{ type: 'press', button: 'light' }]) : idle();
      opened = true;
      stepFight(f, sample);
      if (f.slider.action) started.add(f.slider.action.kind);
      if (f.slider.action?.kind === 'sliderDoublePlunge') sawPlunge = true;
      if (sawPlunge && !f.slider.action) {
        recovered = true;
        idleAfterPlunge += dt;
      }
      if (recovered && f.target.action?.kind === 'jab') playerActed = true;
      if (sawPlunge && recovered && playerActed && (started.has('sliderJabLeft') || started.has('sliderJabRight')
        || started.has('sliderEncore') || started.has('sliderScream') || started.has('sliderKneeSlide')
        || started.has('sliderHairWhirl') || started.has('sliderCrouchJab') || started.has('sliderKnee'))) break;
    }
    assert.equal(sawPlunge, true, `${difficulty}: Double Plunge occurs`);
    assert.equal(recovered, true, `${difficulty}: the arc returns to idle`);
    assert.equal(playerActed, true, `${difficulty}: the defender can answer after the landing`);
    assert.ok(idleAfterPlunge >= pacing.neutralGap - 0.02, `${difficulty}: the finished leap leaves a readable pause`);
    assert.equal(started.has('sliderJabLeft') || started.has('sliderJabRight') || started.has('sliderEncore')
      || started.has('sliderScream') || started.has('sliderKneeSlide') || started.has('sliderHairWhirl')
      || started.has('sliderCrouchJab') || started.has('sliderKnee'), true,
      `${difficulty}: another authored option remains available`);
    f.session.dispose();

    const blocked = sliderFight('p2', ARC, true, { difficulty, training: true });
    let plungeStarted = false, sawBlock = false, recoveredBlock = false, idleFor = 0, restarted = false, blockOpened = false;
    for (let i = 0; i < 2400; i++) {
      if (!plungeStarted) pinBoth(blocked, 400, ARC);
      keepAlive(blocked);
      const sample = !blockOpened ? recoverPress()
        : plungeStarted && !blocked.target.action ? idle({ block: true }) : idle();
      blockOpened = true;
      stepFight(blocked, sample);
      if (blocked.slider.action?.kind === 'sliderDoublePlunge') plungeStarted = true;
      sawBlock ||= blocked.slider.action?.result === 'block';
      if (plungeStarted && !blocked.slider.action) recoveredBlock = true;
      if (recoveredBlock) idleFor += dt;
      if (recoveredBlock && blocked.slider.action) { restarted = true; break; }
    }
    assert.equal(plungeStarted, true, `${difficulty}: the far opening starts Double Plunge into the guard`);
    assert.equal(sawBlock, true, `${difficulty}: the standing guard blocks the mid thrust`);
    assert.equal(recoveredBlock, true, `${difficulty}: the blocked leap recovers`);
    assert.ok(idleFor >= pacing.neutralGap - 0.02, `${difficulty}: the block leaves a usable response interval`);
    assert.equal(restarted, true, `${difficulty}: the next action waits for that interval`);
    blocked.session.dispose();

    const whiff = sliderFight('p2', ARC, true, { difficulty, training: true });
    let startedWhiff = false, recoveredWhiff = false, idleWhiff = 0, whiffOpened = false;
    for (let i = 0; i < 480 && !startedWhiff; i++) {
      pinBoth(whiff, 400, ARC);
      keepAlive(whiff);
      stepFight(whiff, whiffOpened ? idle() : recoverPress());
      whiffOpened = true;
      startedWhiff = whiff.slider.action?.kind === 'sliderDoublePlunge';
    }
    assert.equal(startedWhiff, true, `${difficulty}: the far opening starts Double Plunge`);
    whiff.target.x += whiff.slider.facing === 1 ? 420 : -420;
    for (let i = 0; i < 360; i++) {
      stepFight(whiff);
      if (!whiff.slider.action && startedWhiff) { recoveredWhiff = true; break; }
    }
    assert.equal(whiff.state.slider.p2.lastResult, 'whiff', `${difficulty}: the stepped-out leap records a miss`);
    assert.equal(recoveredWhiff, true, `${difficulty}: the missed leap recovers`);
    for (let i = 0; i < 480 && idleWhiff < pacing.plungeYield; i++) {
      stepFight(whiff);
      if (!whiff.slider.action) idleWhiff += dt;
      else break;
    }
    assert.ok(idleWhiff >= pacing.neutralGap - 0.02, `${difficulty}: the miss leaves a usable response interval`);
    whiff.session.dispose();
  }
});

test('Versus against CPU, active Practice and the DEV Slider seats inherit the named Double Plunge policy', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'slider', p2Controller: 'ai' });
  round.start();
  const versus = round.state as unknown as Fight;
  for (let i = 0; i < 200 && versus.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  versus.player.x = 400; versus.worker.x = 400 + ARC;
  let versusStarted = false, versusOpened = false;
  for (let i = 0; i < 480 && !versusStarted; i++) {
    versus.worker.x = 400 + ARC; versus.player.x = 400;
    round.stepCpuRound(versusOpened ? idleFightInput() : { ...idleFightInput(), events: [{ type: 'press', button: 'light' }] });
    versusOpened = true;
    versusStarted = versus.worker.action?.kind === 'sliderDoublePlunge';
    versus.player.hp = versus.player.maxHp;
  }
  assert.equal(versusStarted, true, 'Versus CPU starts Double Plunge on the far recovering opening');
  round.dispose();

  const practice = prepareFreePractice({ player: 'boxer', dummy: 'slider' }, 'cpu');
  practice.player.x = 400; practice.worker.x = 400 + ARC;
  const practiceSession = new FightSession('street', true, practice, undefined, undefined, FIGHTERS);
  let practiceStarted = false, practiceOpened = false;
  for (let i = 0; i < 480 && !practiceStarted; i++) {
    practice.worker.x = 400 + ARC; practice.player.x = 400;
    practiceSession.stepFrame(practiceOpened ? idleFightInput() : { ...idleFightInput(), events: [{ type: 'press', button: 'light' }] });
    practiceOpened = true;
    practiceStarted = practice.worker.action?.kind === 'sliderDoublePlunge';
    practice.player.hp = practice.player.maxHp;
  }
  assert.equal(practiceStarted, true, 'active Practice CPU starts Double Plunge on the far recovering opening');
  practiceSession.dispose();

  assert.equal(FIGHTERS.descriptor('slider').policy, 'slider', 'the DEV Slider seat names the production policy');
  for (const seat of ['p1', 'p2'] as const) {
    const dev = sliderFight(seat, ARC, true, { difficulty: 'street' });
    let devStarted = false, devOpened = false;
    for (let i = 0; i < 480 && !devStarted; i++) {
      pinBoth(dev, 400, ARC);
      stepFight(dev, devOpened ? idle() : recoverPress());
      devOpened = true;
      devStarted = dev.slider.action?.kind === 'sliderDoublePlunge';
    }
    assert.equal(devStarted, true, `the DEV match under the named policy starts Double Plunge on ${seat}`);
    dev.session.dispose();
  }
});
