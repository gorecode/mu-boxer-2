import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { SLIDER_HAIR_WHIRL_CONTACT_GAP, SLIDER_POLICY_ABILITIES, SLIDER_POLICY_PATHS, sliderHairWhirlReach, sliderPacing, sliderScreamReach } from '../src/fight/slider-brain.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { createFightState, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { moves } from '../src/fight/moves.ts';
import { HAIR_WHIRL_BODY_GAP } from '../src/fight/hair-whirl.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

/**
 * Named `slider` policy selection of Hair Whirl (#976). Each witness enters a
 * live fixed-step fight under the production policy and observes the policy
 * itself choose and start the registered capture. Direct `attack` injection is
 * refused as evidence.
 */
const dt = 1 / 120;
const CLOSE = 230;
const MID = 600;
const OUT = 760;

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
  // Keep the pair inside arena minX 215 / maxX 1385 for both facings.
  const sliderX = f.slider.facing === 1 ? leftX : leftX + gap;
  f.slider.x = sliderX;
  f.target.x = sliderX + (f.slider.facing === 1 ? gap : -gap);
  f.target.facing = f.slider.facing === 1 ? -1 : 1;
}

function keepAlive(f: Fixture): void {
  f.target.hp = f.target.maxHp;
}

function withoutWhirl(): FighterRegistry {
  const base = FIGHTERS.descriptor('slider');
  const descriptor: FighterDescriptor = { ...base, id: 'slider-no-whirl', grants: base.grants.filter(entry => entry !== 'sliderHairWhirl') };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

function recovering(target: Fighter): boolean {
  const action = target.action;
  if (!action) return false;
  const move = moves[action.kind];
  return action.time > move.windup + move.active + 1e-9;
}

test('the named Slider policy declares the Hair Whirl path on both seats', () => {
  assert.deepEqual(policyPaths('slider', 'p1'), SLIDER_POLICY_PATHS);
  assert.deepEqual(policyPaths('slider', 'p2'), SLIDER_POLICY_PATHS);
  assert.ok(SLIDER_POLICY_PATHS.some(path => path.join('>') === 'sliderHairWhirl'),
    'the Hair Whirl path is a standing standalone start');
  assert.ok(policyAbilities('slider', 'p1').includes('sliderHairWhirl'));
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderHairWhirl'));
  assert.ok(sliderHairWhirlReach() > sliderScreamReach(), 'the hair band reaches past the scream');
  assert.ok(SLIDER_HAIR_WHIRL_CONTACT_GAP < moves.sliderHairWhirl.range, 'the staged gap stays inside the declared reach');
});

test('the production policy starts Hair Whirl on a recovering opening and observes the bounded capture and release', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const f = sliderFight(seat, MID, onLeft, { difficulty: 'street', training: true });
      if (f.slider.action !== null || f.state.actionSeq !== 0) {
        throw new Error('a hand-staged start cannot satisfy the production-policy witness');
      }
      let pressed = false, started = false, startGap = NaN, grabbed = false, pulled = false, spun = false, released = false;
      const startOrder = Math.sign(f.target.x - f.slider.x);
      for (let i = 0; i < 1200 && !released; i++) {
        keepAlive(f);
        if (!started) pinBoth(f, 400, MID);
        const sample = pressed ? idle() : idle({}, [{ type: 'press', button: 'heavy' }]);
        pressed = true;
        stepFight(f, sample);
        if (!started && actionOf(f.slider)?.kind === 'sliderHairWhirl') {
          started = true;
          startGap = Math.abs(f.target.x - f.slider.x);
          assert.equal(recovering(f.target), true, `${seat} ${onLeft}: the grab starts on the live recovery window`);
        }
        if (started && f.state.hairWhirl.live) {
          grabbed = true;
          if (f.state.hairWhirl.live.phase === 'spin') {
            spun = true;
            pulled ||= Math.abs(f.target.x - f.slider.x) + 1e-6 >= HAIR_WHIRL_BODY_GAP;
          }
        }
        if (grabbed && f.state.hairWhirl.live === null && f.target.hairWhirlSpin === 0 && f.target.stun <= 0 && f.target.reaction === null) {
          released = true;
        }
      }
      assert.equal(started, true, `${seat} ${onLeft}: the named policy starts Hair Whirl in range`);
      assert.ok(startGap > 262 && startGap <= sliderHairWhirlReach(), `${seat} ${onLeft}: the grab opens inside the measured hair reach`);
      assert.equal(grabbed, true, `${seat} ${onLeft}: the clean hit starts the bounded capture`);
      assert.equal(spun, true, `${seat} ${onLeft}: the pull yields to the defender spin`);
      assert.equal(pulled, true, `${seat} ${onLeft}: the bodies keep a legal gap through the spin`);
      assert.equal(released, true, `${seat} ${onLeft}: control returns after the bounded spin`);
      assert.equal(Math.sign(f.target.x - f.slider.x), startOrder, `${seat} ${onLeft}: the two fighters keep their sides`);
      f.session.dispose();
    }
  }
});

test('Hair Whirl is refused out of range, without the grant, while protected, and the close opener stays a jab', () => {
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

  const far = sliderFight('p2', OUT, true, { difficulty: 'street', training: true });
  let pressedFar = false;
  for (let i = 0; i < 360; i++) {
    pinBoth(far, 400, OUT);
    keepAlive(far);
    const sample = pressedFar ? idle() : idle({}, [{ type: 'press', button: 'heavy' }]);
    pressedFar = true;
    stepFight(far, sample);
    assert.ok(Math.abs(far.target.x - far.slider.x) > sliderHairWhirlReach(), 'the pinned gap stays outside genuine hair contact');
    assert.notEqual(far.slider.action?.kind, 'sliderHairWhirl', 'an out-of-range seat never starts Hair Whirl');
  }
  far.session.dispose();

  const missing = sliderFight('p2', MID, true, { difficulty: 'street', training: true, registry: withoutWhirl(), sliderId: 'slider-no-whirl' });
  let pressedMissing = false, answered: string | null = null;
  for (let i = 0; i < 900 && answered === null; i++) {
    pinBoth(missing, 400, MID);
    keepAlive(missing);
    const sample = pressedMissing ? idle() : idle({}, [{ type: 'press', button: 'heavy' }]);
    pressedMissing = true;
    stepFight(missing, sample);
    assert.notEqual(missing.slider.action?.kind, 'sliderHairWhirl', 'a missing grant never invents Hair Whirl');
    answered = missing.slider.action?.kind ?? null;
  }
  missing.session.dispose();

  const crouched = sliderFight('p2', MID, true, { difficulty: 'street', training: true });
  let pressedCrouch = false;
  for (let i = 0; i < 360; i++) {
    pinBoth(crouched, 400, MID);
    keepAlive(crouched);
    const sample = pressedCrouch ? idle({ down: true }) : idle({ down: true }, [{ type: 'press', button: 'heavy' }]);
    pressedCrouch = true;
    stepFight(crouched, sample);
    assert.notEqual(crouched.slider.action?.kind, 'sliderHairWhirl', 'a crouched defender refuses the standing capture');
  }
  crouched.session.dispose();

  const locked = sliderFight('p2', MID, true, { difficulty: 'street', training: true });
  let pressedLock = false, grabbed = false, regrabWhileLocked = false, released = false;
  for (let i = 0; i < 1200 && !released; i++) {
    keepAlive(locked);
    if (!grabbed) pinBoth(locked, 400, MID);
    const sample = pressedLock ? idle() : idle({}, [{ type: 'press', button: 'heavy' }]);
    pressedLock = true;
    stepFight(locked, sample);
    grabbed ||= locked.state.hairWhirl.live !== null;
    if (grabbed && (locked.state.hairWhirl.locked.player || locked.target.hairWhirlSpin > 0 || locked.state.hairWhirl.live)) {
      regrabWhileLocked ||= locked.slider.action?.kind === 'sliderHairWhirl' && (locked.slider.action.time ?? 0) < dt * 1.5
        && locked.state.hairWhirl.live === null;
    }
    if (grabbed && locked.state.hairWhirl.live === null && locked.target.hairWhirlSpin === 0 && !locked.state.hairWhirl.locked.player) {
      released = true;
    }
  }
  assert.equal(grabbed, true, 'the first legal opening still starts the capture');
  assert.equal(regrabWhileLocked, false, 'the policy never starts a second grab while the defender is protected');
  locked.session.dispose();
});

test('Warmup and Street mix Hair Whirl with the other authored moves and leave a response window after release, block and miss', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = sliderPacing(difficulty);
    const f = sliderFight('p2', MID, true, { difficulty, training: true });
    const started = new Set<string>();
    let sawWhirl = false, released = false, idleAfterRelease = 0, playerActed = false;
    let pressed = false;
    for (let i = 0; i < 9600; i++) {
      keepAlive(f);
      if (!released) pinBoth(f, 400, MID);
      const sample = !pressed ? idle({}, [{ type: 'press', button: 'heavy' }])
        : released && !playerActed ? idle({}, [{ type: 'press', button: 'light' }])
        : idle();
      pressed = true;
      stepFight(f, sample);
      if (f.slider.action) started.add(f.slider.action.kind);
      if (f.slider.action?.kind === 'sliderHairWhirl') sawWhirl = true;
      if (sawWhirl && f.state.hairWhirl.live === null && f.target.hairWhirlSpin === 0 && f.target.reaction === null && f.target.stun <= 0) {
        released = true;
      }
      if (released && !f.slider.action) idleAfterRelease += dt;
      if (released && f.target.action?.kind === 'jab') playerActed = true;
      if (sawWhirl && released && playerActed && (started.has('sliderJabLeft') || started.has('sliderJabRight') || started.has('sliderEncore') || started.has('sliderScream') || started.has('sliderKneeSlide'))) break;
    }
    assert.equal(sawWhirl, true, `${difficulty}: Hair Whirl occurs`);
    assert.equal(released, true, `${difficulty}: the capture returns control`);
    assert.equal(playerActed, true, `${difficulty}: the defender can answer after control returns`);
    assert.ok(idleAfterRelease >= pacing.neutralGap - 0.02, `${difficulty}: the finished grab leaves a readable pause`);
    assert.equal(started.has('sliderJabLeft') || started.has('sliderJabRight') || started.has('sliderEncore')
      || started.has('sliderScream') || started.has('sliderKneeSlide') || started.has('sliderCrouchJab'), true,
      `${difficulty}: another authored option remains available`);
    f.session.dispose();

    const blocked = sliderFight('p2', MID, true, { difficulty, training: true });
    let pressedBlock = false, whirlStarted = false, sawBlock = false, recovered = false, idleFor = 0, restarted = false;
    for (let i = 0; i < 2400; i++) {
      if (!whirlStarted) pinBoth(blocked, 400, MID);
      keepAlive(blocked);
      const sample = !pressedBlock ? idle({}, [{ type: 'press', button: 'light' }])
        : recovered ? idle()
        : whirlStarted && !blocked.target.action ? idle({ block: true })
        : idle();
      pressedBlock = true;
      stepFight(blocked, sample);
      if (blocked.slider.action?.kind === 'sliderHairWhirl') whirlStarted = true;
      sawBlock ||= blocked.slider.action?.result === 'block';
      if (whirlStarted && !blocked.slider.action) recovered = true;
      if (recovered) idleFor += dt;
      if (recovered && blocked.slider.action) { restarted = true; break; }
    }
    assert.equal(whirlStarted, true, `${difficulty}: the recovery opening starts Hair Whirl into the guard`);
    assert.equal(sawBlock, true, `${difficulty}: the standing guard blocks the lock`);
    assert.equal(recovered, true, `${difficulty}: the blocked grab recovers`);
    assert.ok(idleFor >= pacing.neutralGap - 0.02, `${difficulty}: the block leaves a usable response interval`);
    assert.equal(restarted, true, `${difficulty}: the next action waits for that interval`);
    blocked.session.dispose();

    const whiff = sliderFight('p2', MID, true, { difficulty, training: true });
    let pressedWhiff = false, startedWhiff = false, recoveredWhiff = false, idleWhiff = 0;
    for (let i = 0; i < 480 && !startedWhiff; i++) {
      pinBoth(whiff, 400, MID);
      keepAlive(whiff);
      const sample = pressedWhiff ? idle() : idle({}, [{ type: 'press', button: 'heavy' }]);
      pressedWhiff = true;
      stepFight(whiff, sample);
      startedWhiff = whiff.slider.action?.kind === 'sliderHairWhirl';
    }
    assert.equal(startedWhiff, true, `${difficulty}: the recovery opening starts Hair Whirl`);
    whiff.target.x += whiff.slider.facing === 1 ? 360 : -360;
    for (let i = 0; i < 240; i++) {
      stepFight(whiff);
      if (!whiff.slider.action && startedWhiff) { recoveredWhiff = true; break; }
    }
    assert.equal(whiff.state.slider.p2.lastResult, 'whiff', `${difficulty}: the stepped-out lock records a miss`);
    assert.equal(recoveredWhiff, true, `${difficulty}: the missed grab recovers`);
    for (let i = 0; i < 480 && idleWhiff < pacing.whirlYield; i++) {
      stepFight(whiff);
      if (!whiff.slider.action) idleWhiff += dt;
      else break;
    }
    assert.ok(idleWhiff >= pacing.neutralGap - 0.02, `${difficulty}: the miss leaves a usable response interval`);
    whiff.session.dispose();
  }
});

test('Versus against CPU, active Practice and the DEV Slider seats inherit the named Hair Whirl policy', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'slider', p2Controller: 'ai' });
  round.start();
  const versus = round.state as unknown as Fight;
  for (let i = 0; i < 200 && versus.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  versus.player.x = 430; versus.worker.x = 430 + MID;
  let versusPressed = false, versusStarted = false;
  for (let i = 0; i < 900 && !versusStarted; i++) {
    versus.worker.x = 830; versus.player.x = 830 - MID;
    const sample = versusPressed ? idleFightInput() : idle({}, [{ type: 'press', button: 'heavy' }]);
    versusPressed = true;
    round.stepCpuRound(sample);
    versusStarted = versus.worker.action?.kind === 'sliderHairWhirl';
    versus.player.hp = versus.player.maxHp;
  }
  assert.equal(versusStarted, true, 'Versus CPU starts Hair Whirl on the recovering opening');
  round.dispose();

  const practice = prepareFreePractice({ player: 'boxer', dummy: 'slider' }, 'cpu');
  practice.player.x = 430; practice.worker.x = 430 + MID;
  const practiceSession = new FightSession('street', true, practice, undefined, undefined, FIGHTERS);
  let practicePressed = false, practiceStarted = false;
  for (let i = 0; i < 900 && !practiceStarted; i++) {
    practice.worker.x = 830; practice.player.x = 830 - MID;
    const sample = practicePressed ? idleFightInput() : idle({}, [{ type: 'press', button: 'heavy' }]);
    practicePressed = true;
    practiceSession.stepFrame(sample);
    practiceStarted = practice.worker.action?.kind === 'sliderHairWhirl';
    practice.player.hp = practice.player.maxHp;
  }
  assert.equal(practiceStarted, true, 'active Practice CPU starts Hair Whirl on the recovering opening');
  practiceSession.dispose();

  assert.equal(FIGHTERS.descriptor('slider').policy, 'slider', 'the DEV Slider seat names the production policy');
  for (const seat of ['p1', 'p2'] as const) {
    const dev = sliderFight(seat, MID, true, { difficulty: 'street' });
    let pressed = false, devStarted = false;
    for (let i = 0; i < 900 && !devStarted; i++) {
      pinBoth(dev, 400, MID);
      const sample = pressed ? idle() : idle({}, [{ type: 'press', button: 'heavy' }]);
      pressed = true;
      stepFight(dev, sample);
      devStarted = dev.slider.action?.kind === 'sliderHairWhirl';
    }
    assert.equal(devStarted, true, `the DEV match under the named policy starts Hair Whirl on ${seat}`);
    dev.session.dispose();
  }
});
