import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { fighterAttackGrants, FIGHTERS } from '../src/fight/fighters.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { SLIDER_POLICY_ABILITIES, SLIDER_POLICY_PATHS, sliderPacing, sliderSlideReach } from '../src/fight/slider-brain.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { createFightState, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { moves } from '../src/fight/moves.ts';
import { fighterPubliclyPickable, fighterRoster } from '../src/fight/fighters.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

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

/**
 * A live fight under the production Slider policy. The other seat is a human
 * Boxer that receives only the sample the case needs; staging puts the bodies
 * wherever the witness requires.
 */
function sliderFight(seat: Seat, gap: number, sliderOnLeft = true, options: { difficulty?: 'warmup' | 'street'; training?: boolean } = {}): Fixture {
  const difficulty = options.difficulty ?? 'street';
  const match: MatchConfig = seat === 'p1'
    ? { p1: 'slider', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: 'slider', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, options.training === true, match, FIGHTERS);
  if (options.training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const slider = state[seatSlot[seat]], target = state[seatSlot[opponentSeat(seat)]];
  slider.x = 800; target.x = sliderOnLeft ? 800 + gap : 800 - gap;
  slider.facing = sliderOnLeft ? 1 : -1; target.facing = sliderOnLeft ? -1 : 1;
  const session = new FightSession(difficulty, options.training === true, state, undefined, undefined, FIGHTERS);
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
 * spent, so the witnesses below observe the ordinary close fallback the
 * priority yields to (#1006).
 */
function spendUpperTiers(f: Fixture, seconds = 99): void {
  const memory = f.state.slider[f.seat];
  memory.encorePause = seconds;
  memory.slidePause = seconds;
  memory.screamPause = seconds;
  memory.whirlPause = seconds;
  memory.plungePause = seconds;
  memory.windmillPause = seconds;
}

test('the named Slider policy declares both seats, both singles, the Encore, Underfoot and both pair orders', () => {
  assert.deepEqual([...fighterAttackGrants('slider')], ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill']);

  assert.deepEqual(policyPaths('slider', 'p1'), SLIDER_POLICY_PATHS);
  assert.deepEqual(policyAbilities('slider', 'p1'), SLIDER_POLICY_ABILITIES);
  assert.deepEqual(policyAbilities('slider', 'p2'), SLIDER_POLICY_ABILITIES);
  for (const ability of JABS) assert.ok(SLIDER_POLICY_ABILITIES.includes(ability), `${ability} is reachable by the policy`);
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderEncore'), 'the standing heavy is reachable by the policy');
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderCrouchJab'), 'the crouching jab is reachable by the policy');
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderKneeSlide'), 'the Underfoot slide is reachable by the policy');
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderHairWhirl'), 'Hair Whirl is reachable by the policy');
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderDoublePlunge'), 'Double Plunge is reachable by the policy');
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderManeWindmill'), 'Mane Windmill is reachable by the policy');
  assert.ok(SLIDER_POLICY_PATHS.some(path => path.join('>') === 'crouch>sliderCrouchJab'),
    'the crouch jab path declares the held-crouch entry');
  assert.ok(SLIDER_POLICY_PATHS.some(path => path.join('>') === 'sliderKneeSlide'),
    'the Underfoot path is a standing standalone start');
  assert.equal(seatCanScore('slider', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('slider', 'p2', 'ai', FIGHTERS), true);
  assert.equal(fighterPubliclyPickable('slider'), true);
  assert.equal(fighterRoster().includes('slider'), true);
  assert.ok(sliderPacing('warmup').neutralGap > sliderPacing('street').neutralGap, 'Warmup leaves the longer readable pause');
});

test('the production policy starts each jab and completes a legal pair on both seats and facings', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = sliderFight(seat, CLOSE, onLeft, { difficulty, training: true });
        spendUpperTiers(f);
        const started = new Set<string>();
        let pair: string | null = null;
        for (let i = 0; i < 3600 && pair === null; i++) {
          pinGap(f, CLOSE);
          keepAlive(f);
          stepFight(f);
          const action = f.slider.action;
          if (!action) continue;
          started.add(action.kind);
          if ((action.chain ?? 0) === 1 && (JABS as readonly string[]).includes(action.kind)) {
            pair = (seat === 'p1' ? f.state.series : f.state.p2.series).join('>');
          }
        }
        assert.ok(started.has('sliderJabLeft'), `${difficulty} ${seat} ${onLeft}: the policy starts the left jab`);
        assert.ok(started.has('sliderJabRight'), `${difficulty} ${seat} ${onLeft}: the policy starts the right jab`);
        assert.ok(pair === 'sliderJabLeft>sliderJabRight' || pair === 'sliderJabRight>sliderJabLeft',
          `${difficulty} ${seat} ${onLeft}: the policy completes a legal pair, got ${pair}`);
        f.session.dispose();
      }
    }
  }
});

test('outside genuine jab reach the policy walks in before it starts; the Encore band or Underfoot closer may open from their own reach', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const f = sliderFight(seat, 600, true, { difficulty: 'street' });
    const startX = f.slider.x;
    let started: string | null = null;
    const encoreReach = moves.sliderEncore.range - 18;
    const slideReach = sliderSlideReach();
    for (let i = 0; i < 900 && started === null; i++) {
      const gap = Math.abs(f.target.x - f.slider.x);
      stepFight(f);
      if (gap > slideReach) assert.equal(f.slider.action, null, 'no attack starts while the walk is still closing');
      if (f.slider.action) started = f.slider.action.kind;
    }
    assert.ok(Math.abs(f.slider.x - startX) > 40, `${seat}: the CPU closes the staged distance`);
    if (started === 'sliderKneeSlide') {
      assert.ok(Math.abs(f.target.x - f.slider.x) <= slideReach, `${seat}: Underfoot opens inside its genuine contact reach`);
    } else if (started === 'sliderEncore') {
      assert.ok(Math.abs(f.target.x - f.slider.x) <= encoreReach, `${seat}: the Encore opens inside its own reach band`);
    } else {
      assert.ok(started === 'sliderJabLeft' || started === 'sliderJabRight', `${seat}: the walk-in opens with a standing jab`);
      assert.ok(Math.abs(f.target.x - f.slider.x) <= Math.min(moves.sliderJabLeft.range, moves.sliderJabRight.range),
        `${seat}: the first jab starts inside the shared catalog reach`);
    }
    f.session.dispose();
  }
});

test('a blocked first hit, a whiff and recovery never chain the second jab', () => {
  const blocked = sliderFight('p2', CLOSE);
  spendUpperTiers(blocked);
  let first: string | null = null, chained = false, sawBlock = false;
  for (let i = 0; i < 240; i++) {
    pinGap(blocked, CLOSE);
    stepFight(blocked, idle({ block: true }));
    first ??= blocked.slider.action?.kind ?? null;
    sawBlock ||= blocked.slider.action?.result === 'block';
    chained ||= (blocked.slider.action?.chain ?? 0) === 1;
  }
  assert.ok(first === 'sliderJabLeft' || first === 'sliderJabRight');
  assert.equal(sawBlock, true, 'the held guard turns the first jab into a confirmed block');
  assert.equal(chained, false, 'a blocked first never spends the second-jab window');
  blocked.session.dispose();

  const whiff = sliderFight('p2', CLOSE);
  spendUpperTiers(whiff);
  for (let i = 0; i < 80 && !whiff.slider.action; i++) stepFight(whiff);
  assert.ok(whiff.slider.action, 'the close policy starts a jab');
  whiff.target.x += 220;
  let hit = false, chainedWhiff = false;
  for (let i = 0; i < 80 && whiff.slider.action; i++) {
    stepFight(whiff);
    hit ||= whiff.slider.action?.result === 'hit';
    chainedWhiff ||= (whiff.slider.action?.chain ?? 0) === 1;
  }
  assert.equal(hit, false, 'the stepped-out jab deals nothing');
  assert.equal(chainedWhiff, false, 'a whiffed first never chains');
  assert.equal(whiff.state.slider.p2.lastResult, 'whiff');
  whiff.session.dispose();

  const recover = sliderFight('p2', CLOSE, true, { training: true });
  spendUpperTiers(recover);
  let started = false, sawIdle = false, idleSteps = 0, restarted = false;
  for (let i = 0; i < 240; i++) {
    pinGap(recover, CLOSE);
    keepAlive(recover);
    stepFight(recover);
    if (recover.slider.action) {
      if (sawIdle) { restarted = true; break; }
      started = true;
    } else if (started) {
      sawIdle = true;
      idleSteps += 1;
    }
  }
  assert.equal(sawIdle, true, 'the jab recovers to a visible idle');
  assert.ok(idleSteps * dt >= sliderPacing('street').neutralGap - 1e-6, 'the recovery leaves a usable response interval');
  assert.equal(restarted, true, 'the next jab waits for that interval');
  recover.session.dispose();
});

test('the named policy commits the standing Encore from its own reach band on both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // The overlap contract (#1006): Underfoot owns the shared corridor while
    // it is ready, so the band start is witnessed on a spent slide — the
    // yield the priority promises to the signature techniques.
    const f = sliderFight(seat, 310, true, { difficulty: 'street', training: true });
    f.state.slider[seat].slidePause = 99;
    const startGap = Math.abs(f.target.x - f.slider.x);
    let started: string | null = null, scored = false, travel = 0;
    const startRoot = f.slider.x;
    for (let i = 0; i < 300; i++) {
      pinGap(f, startGap);
      keepAlive(f);
      stepFight(f);
      if (!started && f.slider.action) started = f.slider.action.kind;
      if (started === 'sliderEncore') {
        travel = Math.max(travel, Math.abs(f.slider.x - startRoot));
        scored ||= f.target.hp < f.target.maxHp;
      }
    }
    assert.equal(started, 'sliderEncore', `${seat}: the band start commits the double-palm Encore`);
    assert.ok(travel > 40, `${seat}: the committed step carries the root to the drawn distance`);
    assert.equal(scored, true, `${seat}: the double palm scores on the standing target`);
    assert.equal(f.state.slider[seat].encorePause > 0, true, `${seat}: the finished Encore charges the reuse pause`);
    f.session.dispose();
  }
});

test('the finished Encore leaves the readable answer window and cannot repeat inside the reuse pause', () => {
  const f = sliderFight('p2', 310, true, { difficulty: 'street', training: true });
  f.state.slider.p2.slidePause = 99;
  let ended = false, repeat = false, windowSteps = 0, encoreEnds = 0;
  for (let i = 0; i < 400; i++) {
    pinGap(f, 310);
    keepAlive(f);
    stepFight(f);
    if (!f.slider.action && f.state.slider.p2.encorePause > 0) {
      ended = true;
      windowSteps += 1;
      encoreEnds = Math.max(encoreEnds, f.state.slider.p2.encorePause);
    }
    if (ended && f.slider.action?.kind === 'sliderEncore' && windowSteps * dt < sliderPacing('street').encoreYield - 1e-6) {
      repeat = true;
      break;
    }
  }
  assert.equal(ended, true, 'the committed Encore finishes and charges its pause');
  assert.ok(encoreEnds >= sliderPacing('street').encoreYield - 1e-6, 'the charged pause keeps the full declared length');
  assert.equal(repeat, false, 'the heavy never repeats inside the reuse pause');
  f.session.dispose();
});

test('the Encore band stays a refusal while the target is unavailable to the standing blow', () => {
  const f = sliderFight('p2', 310, true, { difficulty: 'street', training: true });
  f.state.slider.p2.slidePause = 99;
  let started: string | null = null, crouchedSteps = 0;
  for (let i = 0; i < 240 && started === null; i++) {
    pinGap(f, 310);
    keepAlive(f);
    stepFight(f, idle({ down: true }));
    crouchedSteps += 1;
    if (f.slider.action) started = f.slider.action.kind;
  }
  assert.equal(started, null, 'a held-crouched target refuses the standing band start');
  assert.ok(crouchedSteps > 60, 'the policy waits rather than committing into the crouch');
  f.session.dispose();
});

test('a sustained witness approaches, scores, yields after repeated guards and punishes a recovering mistake', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const approach = sliderFight('p2', FAR, true, { difficulty, training: true });
    const startX = approach.slider.x;
    let scored = false, approached = false;
    const idleGaps: number[] = [];
    let idleFor = 0, seenAction = false;
    for (let i = 0; i < 4800; i++) {
      keepAlive(approach);
      stepFight(approach);
      approached ||= Math.abs(approach.slider.x - startX) > 40;
      scored ||= approach.target.hp < approach.target.maxHp;
      if (approach.slider.action) {
        if (seenAction && idleFor > 0) idleGaps.push(idleFor);
        idleFor = 0; seenAction = true;
      } else idleFor += dt;
      if (approached && scored && idleGaps.length >= 3) break;
    }
    assert.equal(approached, true, `${difficulty}: the Slider walks into the exchange`);
    assert.equal(scored, true, `${difficulty}: an unchanged standing target can be scored`);
    assert.ok(idleGaps.length >= 3, `${difficulty}: several exchanges leave recovery intervals`);
    assert.ok(Math.min(...idleGaps) >= sliderPacing(difficulty).neutralGap - 0.02,
      `${difficulty}: every observed interval stays readable`);
    approach.session.dispose();

    const guarded = sliderFight('p2', CLOSE, true, { difficulty, training: true });
    const startIdles: number[] = [];
    let lastStart = -1, guardIdle = 0, blocks = 0;
    for (let i = 0; i < 2400; i++) {
      pinGap(guarded, CLOSE);
      keepAlive(guarded);
      // The low guard is the legal answer to the opener priority: the held
      // crouching guard blocks the committed low repeatedly and the charged
      // reuse pause yields longer than the ordinary pause.
      stepFight(guarded, idle({ down: true, block: true }));
      blocks += guarded.state.events.filter(event => event.type === 'block').length;
      if (guarded.slider.action && guarded.slider.action.time < dt * 1.5) {
        if (lastStart >= 0) startIdles.push(guardIdle);
        lastStart = i; guardIdle = 0;
      } else if (!guarded.slider.action) guardIdle += dt;
    }
    assert.ok(blocks >= 2, `${difficulty}: the guarded route records repeated blocks`);
    assert.ok(startIdles.some(gap => gap >= sliderPacing(difficulty).burstYield - 0.02),
      `${difficulty}: a repeatedly guarded route yields longer than the ordinary pause`);
    guarded.session.dispose();
  }

  const punish = sliderFight('p2', CLOSE);
  stepFight(punish, idle({}, [{ type: 'press', button: 'light' }]));
  let blocked = false, answered = false;
  for (let i = 0; i < 240; i++) {
    stepFight(punish);
    blocked ||= punish.slider.blocking || punish.slider.reaction === 'guard';
    const target = punish.target.action;
    if (target && target.time > moves.jab.windup + moves.jab.active && punish.slider.action) answered = true;
  }
  assert.equal(blocked, true, 'the incoming jab raises the shared guard');
  assert.equal(answered, true, 'the recovering mistake is punished in reach');
  punish.session.dispose();
});

test('Warmup and Street keep restore and replay deterministic from the stored decision memory', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = sliderFight('p2', FAR, true, { difficulty, training: true });
    for (let i = 0; i < 240; i++) { keepAlive(f); stepFight(f); }
    assert.ok(f.state.slider.p2.liveExec > 0 || f.state.slider.p2.confirmedHits > 0 || f.slider.x !== 800,
      `${difficulty}: the policy has already stored a decision`);
    const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
    assert.deepEqual(snapshot.state.slider, f.state.slider, `${difficulty}: the file carries the live Slider memory`);
    const restored = restoreTrainingSnapshot(snapshot);
    const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);
    const live: string[] = [], replay: string[] = [];
    for (let i = 0; i < 360; i++) {
      keepAlive(f); f.target.hp = f.target.maxHp;
      restored.player.hp = restored.player.maxHp;
      stepFight(f);
      restoredSession.stepFrame(idleFightInput());
      live.push(`${f.slider.action?.kind ?? ''}:${f.slider.action?.chain ?? ''}:${f.slider.x.toFixed(3)}:${f.state.slider.p2.attackPause.toFixed(4)}`);
      replay.push(`${restored.worker.action?.kind ?? ''}:${restored.worker.action?.chain ?? ''}:${restored.worker.x.toFixed(3)}:${restored.slider.p2.attackPause.toFixed(4)}`);
    }
    assert.deepEqual(replay, live, `${difficulty}: restore continues the same policy decisions`);
    f.session.dispose();
    restoredSession.dispose();
  }
});

test('Versus against CPU and active Practice run the same named policy', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'slider', p2Controller: 'ai' });
  round.start();
  const versus = round.state as unknown as Fight;
  for (let i = 0; i < 200 && versus.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  versus.player.x = 430; versus.worker.x = 430 + CLOSE;
  let versusStarted: string | null = null;
  for (let i = 0; i < 240 && versusStarted === null; i++) {
    round.stepCpuRound(idleFightInput());
    versusStarted = versus.worker.action?.kind ?? null;
  }
  assert.ok(versusStarted === 'sliderKneeSlide', 'Versus CPU opens with the named policy first choice, Underfoot');
  round.dispose();

  const practice = prepareFreePractice({ player: 'boxer', dummy: 'slider' }, 'cpu');
  practice.player.x = 430; practice.worker.x = 430 + CLOSE;
  const practiceSession = new FightSession('street', true, practice, undefined, undefined, FIGHTERS);
  let practiceStarted: string | null = null;
  for (let i = 0; i < 240 && practiceStarted === null; i++) {
    practiceSession.stepFrame(idleFightInput());
    practiceStarted = practice.worker.action?.kind ?? null;
  }
  assert.equal(practiceStarted, 'sliderKneeSlide', 'active Practice CPU opens with Underfoot too');
  practiceSession.dispose();
});
