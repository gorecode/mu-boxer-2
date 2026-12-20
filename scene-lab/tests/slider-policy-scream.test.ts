import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { SLIDER_POLICY_ABILITIES, SLIDER_POLICY_PATHS, SLIDER_SCREAM_CONTACT_GAP, sliderPacing, sliderScreamReach } from '../src/fight/slider-brain.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { createFightState, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { moves } from '../src/fight/moves.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

/**
 * Named `slider` policy selection of the Normie Nightmare scream (#971). Each
 * witness enters a live fixed-step fight under the production policy and
 * observes the policy itself choose and start the registered wave under legal
 * conditions: a grounded advance into the band or a recovering standing
 * mistake inside the measured reach. Direct `attack` injection is refused as
 * evidence.
 */
const dt = 1 / 120;
const CLOSE = 230;
const CLOSER = 400;
const MID = 470;
const OUT = 560;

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

function walkStep(f: Fixture): FightInput {
  // The human walk input toward the staged Slider seat (screen directions):
  // the grounded advance the wave is sized to catch.
  return f.target.x > f.slider.x ? idle({ left: true }) : idle({ right: true });
}

function pinGap(f: Fixture, gap: number): void {
  f.target.x = f.slider.x + (f.slider.facing === 1 ? gap : -gap);
  f.target.facing = f.slider.facing === 1 ? -1 : 1;
}

function keepAlive(f: Fixture): void {
  f.target.hp = f.target.maxHp;
}

function withoutScream(): FighterRegistry {
  const base = FIGHTERS.descriptor('slider');
  const descriptor: FighterDescriptor = { ...base, id: 'slider-no-scream', grants: base.grants.filter(entry => entry !== 'sliderScream') };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

test('the named Slider policy declares the scream path on both seats', () => {
  assert.deepEqual(policyPaths('slider', 'p1'), SLIDER_POLICY_PATHS);
  assert.deepEqual(policyPaths('slider', 'p2'), SLIDER_POLICY_PATHS);
  assert.ok(SLIDER_POLICY_PATHS.some(path => path.join('>') === 'sliderScream'),
    'the scream path is a standing standalone start');
  assert.ok(policyAbilities('slider', 'p1').includes('sliderScream'));
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderScream'));
  assert.ok(sliderScreamReach() > moves.sliderEncore.range - 18, 'the wave band reaches past the Encore');
  assert.ok(SLIDER_SCREAM_CONTACT_GAP < moves.sliderScream.range, 'the staged gap stays inside the declared reach');
});

test('the production policy catches a grounded advance with the scream on both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      // The approach starts beyond the band, so the brain sees the walk before
      // band entry: the wave claim runs ahead of the closer blocks.
      const f = sliderFight(seat, OUT, onLeft, { difficulty: 'street', training: true });
      if (f.slider.action !== null || f.state.actionSeq !== 0) {
        throw new Error('a hand-staged start cannot satisfy the production-policy witness');
      }
      let started = false, crouchedAtStart = false, startGap = NaN, landed = false;
      for (let i = 0; i < 900 && !landed; i++) {
        keepAlive(f);
        const events = stepFight(f, started ? idle() : walkStep(f));
        const action = actionOf(f.slider);
        if (!started && action?.kind === 'sliderScream') {
          started = true;
          startGap = Math.abs(f.target.x - f.slider.x);
          crouchedAtStart = f.slider.crouch;
        }
        if (started && events.some(event => event.type === 'hit' && event.target === (f.seat === 'p2' ? 'player' : 'worker'))) landed = true;
      }
      assert.equal(started, true, `${seat} ${onLeft}: the named policy starts the scream against the advance`);
      assert.equal(crouchedAtStart, false, `${seat} ${onLeft}: the wave starts from the standing stance gate`);
      assert.ok(startGap > 262, `${seat} ${onLeft}: the wave opens beyond the jab variety`);
      assert.ok(startGap <= sliderScreamReach(), `${seat} ${onLeft}: the wave opens inside the measured reach`);
      assert.equal(landed, true, `${seat} ${onLeft}: the released wave staggers the grounded advance`);
      f.session.dispose();
    }
  }
});

test('the production policy punishes a recovering standing mistake at wave reach while Underfoot pauses', () => {
  const f = sliderFight('p2', CLOSER, true, { difficulty: 'street', training: true });
  // The real setup run: the named policy closes with Underfoot against the
  // quiet mid-band target, and the stepped-out target makes that slide whiff,
  // which charges the slide's reuse pause. The scream then becomes the ready
  // long answer and punishes the next recoverable mistake at wave reach.
  let slideStarted = false, slideDone = false;
  for (let i = 0; i < 120 && !slideStarted; i++) {
    pinGap(f, CLOSER);
    keepAlive(f);
    stepFight(f);
    slideStarted = actionOf(f.slider)?.kind === 'sliderKneeSlide';
  }
  assert.equal(slideStarted, true, 'the closer starts Underfoot against the quiet band');
  f.target.x += 280;
  for (let i = 0; i < 240 && !slideDone; i++) {
    keepAlive(f);
    stepFight(f);
    slideDone = !f.slider.action && f.state.slider.p2.slidePause > 0;
  }
  assert.equal(slideDone, true, 'the stepped-out slide whiffs and charges its reuse pause');

  // The punish run: a whiffed standing heavy leaves a readable recovery in
  // the band while the slide is still paused. Both roots stay pinned at the
  // staged band gap, the shared fixture practice, so the whiff stays clean and
  // the policy reads the live recovery window.
  let recovering = false, screamStarted = false, recoveringAtStart = false, landed = false;
  let pressed = false;
  for (let i = 0; i < 900 && !landed; i++) {
    keepAlive(f);
    f.slider.x = 800; f.target.x = 800 + MID;
    f.slider.facing = 1; f.target.facing = -1;
    const sample = pressed ? idle() : idle({}, [{ type: 'press', button: 'heavy' }]);
    pressed = true;
    const events = stepFight(f, sample);
    const target = f.target.action;
    recovering ||= target?.kind === 'heavy' && target.time > moves.heavy.windup + moves.heavy.active + 1e-9;
    if (recovering && !screamStarted && actionOf(f.slider)?.kind === 'sliderScream') {
      screamStarted = true;
      recoveringAtStart = (target?.time ?? 0) > moves.heavy.windup + moves.heavy.active + 1e-9;
      assert.ok(f.state.slider.p2.slidePause > 0, 'the scream punishes while Underfoot is still paused');
      assert.ok(Math.abs(f.target.x - f.slider.x) <= sliderScreamReach(), 'the punishing wave opens inside the measured reach');
    }
    if (screamStarted && events.some(event => event.type === 'hit' && event.target === 'player')) landed = true;
  }
  assert.equal(recovering, true, 'the whiffed heavy leaves a readable recovery inside the band');
  assert.equal(screamStarted, true, 'the named policy starts the scream on the recovering mistake');
  assert.equal(recoveringAtStart, true, 'the scream start reads the live recovery window');
  assert.equal(landed, true, 'the punishing wave staggers the standing target');
  f.session.dispose();
});

test('the scream is refused out of range, without the grant, and the recovery returns legal choices', () => {
  // The overlapping close band opens with Underfoot under the priority
  // (#1006): the standing jab variety is no longer the guaranteed first
  // answer, the committed low is.
  const close = sliderFight('p2', CLOSE, true, { difficulty: 'street', training: true });
  let opener: string | null = null;
  for (let i = 0; i < 120 && opener === null; i++) {
    pinGap(close, CLOSE);
    keepAlive(close);
    stepFight(close);
    opener = close.slider.action?.kind ?? null;
  }
  assert.equal(opener, 'sliderKneeSlide', 'the overlapping close band opens with Underfoot');
  close.session.dispose();

  const far = sliderFight('p2', OUT, true, { difficulty: 'street', training: true });
  for (let i = 0; i < 300; i++) {
    far.slider.x = 400;
    pinGap(far, OUT);
    keepAlive(far);
    stepFight(far, walkStep(far));
    assert.ok(Math.abs(far.target.x - far.slider.x) > sliderScreamReach(), 'the pinned gap stays outside the measured wave reach');
    assert.notEqual(far.slider.action?.kind, 'sliderScream', 'an out-of-range seat never starts the scream');
  }
  far.session.dispose();

  const missing = sliderFight('p2', MID, true, { difficulty: 'street', training: true, registry: withoutScream(), sliderId: 'slider-no-scream' });
  let answered: string | null = null;
  for (let i = 0; i < 900 && answered === null; i++) {
    keepAlive(missing);
    stepFight(missing, walkStep(missing));
    assert.notEqual(missing.slider.action?.kind, 'sliderScream', 'a missing grant never invents the wave');
    answered = missing.slider.action?.kind ?? null;
  }
  assert.ok(answered !== null && answered !== 'sliderScream', 'the seat answers with another legal choice instead');
  missing.session.dispose();
});

test('Warmup and Street mix the scream with the other authored moves and keep the response windows', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = sliderPacing(difficulty);
    const f = sliderFight('p2', OUT, true, { difficulty, training: true });
    const started = new Set<string>();
    let screams = 0, screamGap = NaN, screamCrouched = false;
    let screamWasLive = false, screamFinishAt: number | null = null, measuredWait: number | null = null;
    for (let i = 0; i < 12000 && !(screams >= 2 && measuredWait !== null); i++) {
      keepAlive(f);
      const gapBefore = Math.abs(f.target.x - f.slider.x);
      // A fresh engagement: the previous exchange settled at close range and
      // the reuse pauses decayed, so the human walks in from beyond the band
      // again — the seeded harness of multiple engagements.
      if (gapBefore < 305 && !f.slider.action && f.target.reaction === null && !f.target.action
        && f.state.slider.p2.screamPause <= 0 && f.state.slider.p2.attackPause <= 0.05) {
        f.target.x = f.slider.x + (f.slider.facing === 1 ? OUT : -OUT);
        f.target.facing = f.slider.facing === 1 ? -1 : 1;
      }
      stepFight(f, walkStep(f));
      const live = f.slider.action;
      if (live?.kind === 'sliderScream') {
        screams += screamWasLive ? 0 : 1;
        screamWasLive = true;
        if (screams >= 2) { screamGap = Math.abs(f.target.x - f.slider.x); screamCrouched = f.slider.crouch; }
        started.add('sliderScream');
      } else if (live) {
        started.add(live.kind);
      }
      if (screamWasLive && live?.kind !== 'sliderScream') { screamFinishAt = i; screamWasLive = false; }
      if (screamFinishAt !== null && live) measuredWait = (i - screamFinishAt) * dt;
    }
    assert.ok(screams >= 2, `${difficulty}: the scream recurs across engagements`);
    assert.equal(screamCrouched, false, `${difficulty}: the stance gate holds at the repeated scream start`);
    assert.ok(screamGap > 262 && screamGap <= sliderScreamReach(), `${difficulty}: the repeated wave starts inside the shared active band`);
    assert.ok(measuredWait !== null && measuredWait >= pacing.screamYield - 0.02, `${difficulty}: the finished scream leaves the full reuse pause before the next committed option`);
    f.session.dispose();
  }
});


test('a blocked scream and a wall stagger keep the legal response windows', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = sliderPacing(difficulty);
    // The approach starts beyond the band and the defender closes into the
    // standing guard: the wave resolves as a block and the reuse pause leaves
    // a usable interval.
    const blocked = sliderFight('p2', OUT, true, { difficulty, training: true });
    let screamStarted = false, sawBlock = false, recovered = false, idleFor = 0, restarted = false;
    for (let i = 0; i < 900 && !screamStarted; i++) {
      keepAlive(blocked);
      stepFight(blocked, walkStep(blocked));
      screamStarted = blocked.slider.action?.kind === 'sliderScream';
    }
    assert.equal(screamStarted, true, `${difficulty}: the advance is caught`);
    for (let i = 0; i < 2400 && !restarted; i++) {
      keepAlive(blocked);
      stepFight(blocked, idle({ block: true }));
      const action = blocked.slider.action;
      sawBlock ||= action?.kind === 'sliderScream' && action.result === 'block';
      if (sawBlock && !action) recovered = true;
      if (recovered) idleFor += dt;
      if (recovered && action) { restarted = true; break; }
    }
    assert.equal(sawBlock, true, `${difficulty}: the standing guard blocks the wave`);
    assert.equal(recovered, true, `${difficulty}: the blocked scream recovers`);
    assert.ok(idleFor >= pacing.screamYield - 0.02, `${difficulty}: the block leaves the readable response interval`);
    assert.equal(restarted, true, `${difficulty}: the next action waits for that interval`);
    blocked.session.dispose();

    // The defender approaches pinned at their own back wall: the push cannot
    // clear, the stagger ends with no second scream, and the regained control
    // keeps a long guarded window that no repeat wave can stagger again.
    const wall = sliderFight('p2', OUT, true, { difficulty, training: true });
    let firstHit = false, sawWave = false;
    for (let i = 0; i < 900 && !firstHit; i++) {
      keepAlive(wall);
      wall.target.x = Math.min(wall.target.x, 1385 - 2);
      stepFight(wall, walkStep(wall));
      sawWave ||= wall.slider.action?.kind === 'sliderScream';
      firstHit = wall.target.reaction === 'heavy';
    }
    assert.equal(firstHit, true, `${difficulty}: the first wave staggers the pinned defender`);
    let regained = false, secondScreamDuringWindow = false;
    const guardHp = wall.target.hp;
    // The reuse pause expires at the scream finish + screamYield, which sits
    // ~0.36 s after the hit; the window covers the stagger end and stays inside.
    const window = pacing.screamYield + 0.2;
    let waveWasLive = wall.slider.action?.kind === 'sliderScream';
    for (let i = 0; i * dt < window; i++) {
      wall.target.x = 1385 - 2;
      stepFight(wall, idle({ block: true }));
      const live = wall.slider.action?.kind === 'sliderScream';
      secondScreamDuringWindow ||= live && !waveWasLive;
      waveWasLive = live;
      if (!regained && wall.target.reaction === null && wall.target.stun <= 0 && !wall.target.action) regained = true;
    }
    assert.equal(regained, true, `${difficulty}: the stagger ends and the defender controls again`);
    assert.equal(secondScreamDuringWindow, false, `${difficulty}: no second scream starts inside the reuse window`);
    assert.equal(wall.target.hp, guardHp, `${difficulty}: the regained guard holds without health damage`);
    wall.session.dispose();
  }
});

test('Versus against CPU, active Practice and the DEV Slider seats inherit the named scream policy', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'slider', p2Controller: 'ai' });
  round.start();
  const versus = round.state as unknown as Fight;
  for (let i = 0; i < 200 && versus.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  versus.player.x = 430; versus.worker.x = 430 + OUT;
  let versusStarted = false;
  for (let i = 0; i < 900 && !versusStarted; i++) {
    round.stepCpuRound(idle({ right: true }));
    versusStarted = versus.worker.action?.kind === 'sliderScream';
  }
  assert.equal(versusStarted, true, 'Versus CPU catches the advance with the scream');
  round.dispose();

  const practice = prepareFreePractice({ player: 'boxer', dummy: 'slider' }, 'cpu');
  practice.player.x = 430; practice.worker.x = 430 + OUT;
  const practiceSession = new FightSession('street', true, practice, undefined, undefined, FIGHTERS);
  let practiceStarted = false;
  for (let i = 0; i < 900 && !practiceStarted; i++) {
    practiceSession.stepFrame(idle({ right: true }));
    practiceStarted = practice.worker.action?.kind === 'sliderScream';
  }
  assert.equal(practiceStarted, true, 'active Practice CPU catches the advance with the scream');
  practiceSession.dispose();

  assert.equal(FIGHTERS.descriptor('slider').policy, 'slider', 'the DEV Slider seat names the production policy');
  for (const seat of ['p1', 'p2'] as const) {
    const dev = sliderFight(seat, OUT, true, { difficulty: 'street' });
    let devStarted = false;
    for (let i = 0; i < 900 && !devStarted; i++) {
      stepFight(dev, walkStep(dev));
      devStarted = dev.slider.action?.kind === 'sliderScream';
    }
    assert.equal(devStarted, true, `the DEV match under the named policy starts the scream on ${seat}`);
    dev.session.dispose();
  }
});
