import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { SLIDER_POLICY_ABILITIES, SLIDER_POLICY_PATHS, sliderPacing } from '../src/fight/slider-brain.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { createFightState, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { moves } from '../src/fight/moves.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

/**
 * Named `slider` policy selection of the crouching rock-horns jab (#965).
 * Each witness enters a live fixed-step fight under the production policy and
 * observes the policy itself choose, enter the held crouch and start the
 * registered clip. Direct `attack` injection is refused as evidence.
 */
const dt = 1 / 120;
const CLOSE = 230;
const FAR = 520;
const JABS = ['sliderJabLeft', 'sliderJabRight'] as const;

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

function keepAlive(f: Fixture): void {
  f.target.hp = f.target.maxHp;
}

/**
 * Stage every reuse pause charged: Underfoot and the signature techniques are
 * spent, so these witnesses observe the ordinary close fallback the opener
 * priority yields to (#1006).
 */
function spendUpperTiers(f: Fixture): void {
  const memory = f.state.slider[f.seat];
  memory.encorePause = 99;
  memory.slidePause = 99;
  memory.screamPause = 99;
  memory.whirlPause = 99;
  memory.plungePause = 99;
  memory.windmillPause = 99;
}

function currentAction(f: Fixture): Fighter['action'] {
  return f.slider.action;
}

function withoutGrant(grant: 'crouch' | 'sliderCrouchJab', id: string): FighterRegistry {
  const base = FIGHTERS.descriptor('slider');
  const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(entry => entry !== grant) };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

test('the named Slider policy declares the crouch-jab path on both seats', () => {
  assert.deepEqual(policyPaths('slider', 'p1'), SLIDER_POLICY_PATHS);
  assert.deepEqual(policyPaths('slider', 'p2'), SLIDER_POLICY_PATHS);
  assert.deepEqual(policyAbilities('slider', 'p1'), SLIDER_POLICY_ABILITIES);
  assert.ok(SLIDER_POLICY_PATHS.some(path => path.join('>') === 'crouch>sliderCrouchJab'));
  assert.ok(policyAbilities('slider', 'p2').includes('sliderCrouchJab'));
});

test('the production policy enters crouch and starts the registered crouch jab on both seats and facings', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = sliderFight(seat, CLOSE, onLeft, { difficulty, training: true });
        spendUpperTiers(f);
        if (currentAction(f) !== null || f.state.actionSeq !== 0) {
          throw new Error('a hand-staged start cannot satisfy the production-policy witness');
        }
        let sawStandingJab = false, enteredCrouch = false, started = false, crouchedAtStart = false;
        for (let i = 0; i < 2400 && !started; i++) {
          pinGap(f, CLOSE);
          keepAlive(f);
          stepFight(f);
          const action = currentAction(f);
          if (action && (JABS as readonly string[]).includes(action.kind)) sawStandingJab = true;
          if (!action && f.slider.crouch) enteredCrouch = true;
          if (action?.kind === 'sliderCrouchJab') {
            started = true;
            crouchedAtStart = f.slider.crouch;
          }
        }
        assert.equal(sawStandingJab, true, `${difficulty} ${seat} ${onLeft}: the opener stays a standing jab`);
        assert.equal(enteredCrouch, true, `${difficulty} ${seat} ${onLeft}: the policy enters the held crouch`);
        assert.equal(started, true, `${difficulty} ${seat} ${onLeft}: the named policy starts the registered crouch jab`);
        assert.equal(crouchedAtStart, true, `${difficulty} ${seat} ${onLeft}: the clip starts from the crouched stance`);
        f.session.dispose();
      }
    }
  }
});

test('an already crouched seat starts the crouch jab as its close answer', () => {
  const f = sliderFight('p2', CLOSE, true, { difficulty: 'street', training: true });
  f.slider.crouch = true;
  let started: string | null = null, crouched = false;
  for (let i = 0; i < 120 && started === null; i++) {
    pinGap(f, CLOSE);
    keepAlive(f);
    stepFight(f);
    if (f.slider.action) {
      started = f.slider.action.kind;
      crouched = f.slider.crouch;
    }
  }
  assert.equal(started, 'sliderCrouchJab', 'the already crouched seat answers with the crouch jab');
  assert.equal(crouched, true, 'the useful crouched response keeps the held stance');
  f.session.dispose();
});

test('out of crouch-jab reach the policy does not enter the crouch or start the clip', () => {
  const reach = moves.sliderCrouchJab.range - 18;
  for (const seat of ['p1', 'p2'] as const) {
    const f = sliderFight(seat, FAR, true, { difficulty: 'street' });
    let crouched = false, started = false;
    for (let i = 0; i < 240; i++) {
      const gap = Math.abs(f.target.x - f.slider.x);
      stepFight(f);
      if (gap > reach) {
        crouched ||= f.slider.crouch;
        started ||= f.slider.action?.kind === 'sliderCrouchJab';
      }
    }
    assert.equal(crouched, false, `${seat}: the far seat never ducks for an unreachable crouch jab`);
    assert.equal(started, false, `${seat}: the far seat never starts the crouch jab`);
    f.session.dispose();
  }
});

test('a missing crouch or crouch-jab grant never invents the stance or the clip', () => {
  for (const [grant, id] of [['crouch', 'slider-no-crouch'], ['sliderCrouchJab', 'slider-no-crouch-jab']] as const) {
    const registry = withoutGrant(grant, id);
    const f = sliderFight('p2', CLOSE, true, { difficulty: 'street', training: true, registry, sliderId: id });
    spendUpperTiers(f);
    let crouched = false, started = false, standing = false;
    for (let i = 0; i < 900; i++) {
      pinGap(f, CLOSE);
      keepAlive(f);
      stepFight(f);
      crouched ||= f.slider.crouch;
      started ||= f.slider.action?.kind === 'sliderCrouchJab';
      standing ||= !!(f.slider.action && (JABS as readonly string[]).includes(f.slider.action.kind));
    }
    assert.equal(started, false, `${grant}: the policy never starts an unavailable crouch jab`);
    if (grant === 'crouch') assert.equal(crouched, false, 'the policy never enters a stance it cannot use');
    assert.equal(standing, true, `${grant}: the standing jabs remain available`);
    f.session.dispose();
  }
});

test('a standing request cannot start the crouched clip, and the policy recovers to a legal stance', () => {
  const f = sliderFight('p2', CLOSE, true, { difficulty: 'street', training: true });
  spendUpperTiers(f);
  const gate = new AbilityGate(undefined, FIGHTERS);
  assert.equal(f.slider.crouch, false);
  assert.equal(gate.allows(f.state, 'p2', 'sliderCrouchJab'), false, 'the crouched route refuses a standing start');
  if (currentAction(f) !== null) throw new Error('the refused start leaves the seat idle');

  let sawCrouchJab = false, recovered = false, stood = false, laterLegal = false;
  for (let i = 0; i < 2400; i++) {
    pinGap(f, CLOSE);
    keepAlive(f);
    stepFight(f);
    const action = currentAction(f);
    if (action?.kind === 'sliderCrouchJab') sawCrouchJab = true;
    if (sawCrouchJab && !action) recovered = true;
    if (recovered && !f.slider.crouch) stood = true;
    if (stood && action && ((JABS as readonly string[]).includes(action.kind) || action.kind === 'sliderCrouchJab' || action.kind === 'sliderKneeSlide')) {
      laterLegal = true;
      break;
    }
  }
  assert.equal(sawCrouchJab, true, 'the policy still starts the crouch jab after the refused standing request');
  assert.equal(recovered, true, 'the crouch jab recovers');
  assert.equal(stood, true, 'ordinary stance selection stands the seat back up');
  assert.equal(laterLegal, true, 'the next action is another legal registered start');
  f.session.dispose();
});

test('Warmup and Street keep the crouch jab available without collapsing the standing routes or response windows', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = sliderFight('p2', CLOSE, true, { difficulty, training: true });
    spendUpperTiers(f);
    const started = new Set<string>();
    const idleGaps: number[] = [];
    let idleFor = 0, seenAction = false;
    for (let i = 0; i < 4800; i++) {
      pinGap(f, CLOSE);
      keepAlive(f);
      stepFight(f);
      if (f.slider.action) {
        started.add(f.slider.action.kind);
        if (seenAction && idleFor > 0) idleGaps.push(idleFor);
        idleFor = 0; seenAction = true;
      } else idleFor += dt;
      if (started.has('sliderCrouchJab') && started.has('sliderJabLeft') && started.has('sliderJabRight') && idleGaps.length >= 3) break;
    }
    assert.equal(started.has('sliderCrouchJab'), true, `${difficulty}: the crouch jab occurs`);
    assert.equal(started.has('sliderJabLeft'), true, `${difficulty}: the standing left jab remains available`);
    assert.equal(started.has('sliderJabRight'), true, `${difficulty}: the standing right jab remains available`);
    assert.ok(idleGaps.length >= 3, `${difficulty}: repeated opportunities leave recovery intervals`);
    assert.ok(Math.min(...idleGaps) >= sliderPacing(difficulty).neutralGap - 0.02,
      `${difficulty}: every observed interval stays readable`);
    f.session.dispose();
  }
});

test('Versus against CPU, active Practice and the DEV Slider seat inherit the named crouch-jab policy', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'slider', p2Controller: 'ai' });
  round.start();
  const versus = round.state as unknown as Fight;
  for (let i = 0; i < 200 && versus.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  versus.player.x = 430; versus.worker.x = 430 + CLOSE;
  // The priority gives the close band to Underfoot while it is ready, so the
  // inheritance witnesses run on spent upper tiers (#1006).
  for (const pause of ['encorePause', 'slidePause', 'screamPause', 'whirlPause', 'plungePause', 'windmillPause'] as const) {
    versus.slider.p2[pause] = 99;
  }
  let versusCrouchJab = false;
  for (let i = 0; i < 2400 && !versusCrouchJab; i++) {
    versus.player.x = versus.worker.x - CLOSE;
    versus.player.hp = versus.player.maxHp;
    round.stepCpuRound(idleFightInput());
    versusCrouchJab = versus.worker.action?.kind === 'sliderCrouchJab';
  }
  assert.equal(versusCrouchJab, true, 'Versus CPU starts the registered crouch jab');
  round.dispose();

  const practice = prepareFreePractice({ player: 'boxer', dummy: 'slider' }, 'cpu');
  practice.player.x = 430; practice.worker.x = 430 + CLOSE;
  for (const pause of ['encorePause', 'slidePause', 'screamPause', 'whirlPause', 'plungePause', 'windmillPause'] as const) {
    practice.slider.p2[pause] = 99;
  }
  const practiceSession = new FightSession('street', true, practice, undefined, undefined, FIGHTERS);
  let practiceCrouchJab = false;
  for (let i = 0; i < 2400 && !practiceCrouchJab; i++) {
    practice.player.x = practice.worker.x - CLOSE;
    practice.player.hp = practice.player.maxHp;
    practiceSession.stepFrame(idleFightInput());
    practiceCrouchJab = practice.worker.action?.kind === 'sliderCrouchJab';
  }
  assert.equal(practiceCrouchJab, true, 'active Practice CPU starts the registered crouch jab');
  practiceSession.dispose();

  const dev = sliderFight('p2', CLOSE, true, { difficulty: 'street' });
  spendUpperTiers(dev);
  assert.equal(FIGHTERS.descriptor('slider').policy, 'slider', 'the DEV Slider seat names the production policy');
  let devCrouchJab = false;
  for (let i = 0; i < 2400 && !devCrouchJab; i++) {
    pinGap(dev, CLOSE);
    keepAlive(dev);
    stepFight(dev);
    devCrouchJab = dev.slider.action?.kind === 'sliderCrouchJab';
  }
  assert.equal(devCrouchJab, true, 'the DEV match under the named policy starts the crouch jab');
  dev.session.dispose();
});
