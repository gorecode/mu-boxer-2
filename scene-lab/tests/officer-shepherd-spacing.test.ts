import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData, validateCombatData, type CombatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { dogBlocksGun } from '../src/fight/dog.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import { dogCallTiming, type Difficulty } from '../src/fight/difficulty.ts';
import type { DogSummon, Fight, FightEvent, MatchConfig } from '../src/fight/types.ts';

const idle = (): FightInput => idleFightInput();
const holdBlock = (): FightInput => ({ ...idle(), held: { left: false, right: false, down: false, up: false, block: true } });
const pressLight = (): FightInput => ({ ...idle(), events: [{ type: 'press', button: 'light' }] });
const STORY: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
const TICK = 1 / combatData.simulationHz;
/** The catalog's readable leaving tail (#825). */
const GAP = combatData.difficulties.warmup.shot!.afterDog;
const gapTicks = Math.round(GAP / TICK);
/** The warmup story gun timeline the spacing rides on (#712). */
const AIM_HOLD = combatData.difficulties.warmup.shot!.aimHold;

interface PacedRun {
  session: FightSession;
  s: Fight;
  /** First step of each dog phase. */
  dog: Partial<Record<'call' | 'whistle' | 'enter' | 'contact' | 'release' | 'leave', number>>;
  /** First step the seat's gun aim started, with the summon's phase and leave time there. */
  aim: number | null;
  aimPhase: string | null;
  aimLeaveTime: number | null;
  /** The spacing read one tick before and at the aim step. */
  blocksAtAimMinusOne: boolean | null;
  blocksAtAim: boolean | null;
  /** The Boxer's health at the aim step. */
  hpAtAim: number | null;
  releases: number[];
  contacts: Array<{ step: number; outcome: string | null; kind: string }>;
}

/** A story fight past its countdown at the issue's spacing, driven by the production Officer policy. */
function pacedStory(difficulty: Difficulty, input: (step: number, s: Fight) => FightInput, ticks: number,
  mutate?: (step: number, s: Fight) => void): PacedRun {
  const session = new FightSession(difficulty, false, createFightState(difficulty, false, STORY));
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  assert.equal(s.phase, 'fighting');
  s.player.x = 430; s.worker.x = 1170;
  s.player.facing = 1; s.worker.facing = -1;
  s.player.knockback = 0; s.worker.knockback = 0; s.player.velocity = 0; s.worker.velocity = 0;
  const run: PacedRun = {
    session, s, dog: {}, aim: null, aimPhase: null, aimLeaveTime: null,
    blocksAtAimMinusOne: null, blocksAtAim: null, hpAtAim: null, releases: [], contacts: [],
  };
  let tailHeld: boolean | null = null;
  for (let step = 0; step < ticks && s.phase === 'fighting'; step++) {
    mutate?.(step, s);
    session.stepFrame(input(step, s));
    const summon = s.dogSummon.active.worker;
    for (const event of s.events as FightEvent[]) {
      if (event.type === 'dog' && event.dog) {
        const phase = event.dog.phase;
        if (phase === 'call' || phase === 'whistle' || phase === 'enter' || phase === 'contact' || phase === 'release' || phase === 'leave') {
          run.dog[phase] ??= step;
        }
      }
      if (event.type === 'shot' && event.shot?.owner === 'worker') {
        if (event.shot.phase === 'release') run.releases.push(step);
        if (event.shot.phase === 'contact') run.contacts.push({ step, outcome: event.shot.outcome ?? null, kind: event.shot.kind });
      }
    }
    const aiming = s.worker.action?.kind === 'shot' || s.worker.action?.kind === 'shotDown';
    if (aiming && run.aim === null) {
      run.aim = step;
      run.aimPhase = summon?.phase ?? null;
      run.aimLeaveTime = summon?.phase === 'leave' ? summon.time : null;
      run.blocksAtAimMinusOne = tailHeld;
      run.blocksAtAim = dogBlocksGun(s, 'p2');
      run.hpAtAim = s.player.hp;
    }
    if (summon?.phase === 'leave' && summon.time < GAP - 1e-9) tailHeld = dogBlocksGun(s, 'p2');
  }
  return run;
}

test('a blocked snap keeps the gun through the attack and the tail, and the aim opens while the dog is leaving', () => {
  const run = pacedStory('warmup', () => holdBlock(), 700);
  // The blocked snap: the dog meets the facing guard, snaps and starts leaving at 351.
  assert.equal(run.dog.contact, 331);
  assert.equal(run.dog.release, 351);
  assert.equal(run.dog.leave, 496);
  assert.equal(run.aim, run.dog.release! + gapTicks + 1, 'the aim opens one tick after the tail is spent');
  assert.equal(run.aimPhase, 'leave', 'the dog is still on screen when the aim opens');
  assert.ok(run.aimLeaveTime! >= GAP - 1e-9, 'the leaving tail is fully spent before the aim');
  assert.equal(run.blocksAtAimMinusOne, true, 'inside the unspent tail the gun was still held');
  assert.equal(run.blocksAtAim, false, 'the spent tail frees the gun');
  assert.equal(run.releases.length, 1);
  assert.equal(run.releases[0]! - run.aim!, Math.round((combatData.shot.release + AIM_HOLD) / TICK),
    'one release, on the aimed hold after the window');
  assert.equal(run.contacts[0]?.outcome, 'blocked', 'the blocked target keeps the ordinary blocked outcome');
  assert.equal(run.hpAtAim, run.s.player.maxHp, 'the snap and the blocked shot cost no health before the aim');
  run.session.dispose();
});

test('a bite release holds the gun through the hold and the tail, and the bite keeps its share', () => {
  const run = pacedStory('warmup', () => idle(), 700);
  // The bite: contact 331, the hold releases the Boxer at 403, the tail runs to 475.
  assert.equal(run.dog.contact, 331);
  assert.equal(run.dog.release, 403);
  assert.equal(run.dog.leave, 548);
  assert.equal(run.aim, run.dog.release! + gapTicks + 1);
  assert.equal(run.aimPhase, 'leave', 'the aim opens while the dog is still leaving');
  assert.ok(run.aim! < run.dog.leave!, 'the leaving tail ends before the dog is off screen');
  const biteShare = run.s.player.maxHp * combatData.dogSummon.hitShare;
  assert.ok(run.s.player.hp < run.s.player.maxHp - biteShare + 1e-6, 'the bite share landed before the aim');
  assert.deepEqual(run.contacts.map(contact => contact.step), [550], 'the first bullet arrives only after the spaced release');
  assert.equal(run.contacts[0]?.outcome, 'hit');
  run.session.dispose();
});

test('a missed call still owes the tail from its own leave', () => {
  // The Boxer is airborne while the dog arrives, so the contact clears and the
  // leave starts at the contact itself; the tail then runs from that step.
  let airborne = false;
  const run = pacedStory('warmup', () => idle(), 700, (step, s) => {
    if (step >= 300 && step < 331) { s.player.y = 100; airborne = true; }
  });
  assert.equal(airborne, true, 'the Boxer really was airborne at the contact');
  assert.equal(run.dog.contact, 331);
  assert.equal(run.dog.release, undefined, 'a cleared contact releases no held victim');
  assert.equal(run.aim, run.dog.contact! + gapTicks + 1, 'the tail is measured from the missed leave');
  assert.equal(run.aimPhase, 'leave');
  run.session.dispose();
});

test('a call interrupted before the whistle owes no window: the aim matches a run that never called', () => {
  // Both runs take the same jab at the same step. The control never calls, so the
  // jab interrupts its own first aim; the interrupted run's call is canceled by
  // the very same jab. The first aim after the jab must be the same step in both:
  // a call canceled before its whistle can owe no window of its own.
  const aimStep = (callThenCancel: boolean): number => {
    const session = new FightSession('warmup', false, createFightState('warmup', false, STORY));
    session.start();
    const s = session.state as unknown as Fight;
    for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
    s.player.x = 600; s.worker.x = 900;
    s.player.facing = 1; s.worker.facing = -1;
    if (!callThenCancel) s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
    session.stepFrame(pressLight());
    let cancel = false, whistle = false, hit = -1, aim = -1;
    for (let step = 1; step < 600 && aim < 0; step++) {
      if (cancel) s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
      session.stepFrame(idle());
      for (const event of s.events as FightEvent[]) {
        if (event.type === 'dog' && event.dog?.phase === 'cancel') cancel = true;
        if (event.type === 'dog' && event.dog?.phase === 'whistle') whistle = true;
        if (hit < 0 && event.type === 'hit' && event.target === 'worker') hit = step;
      }
      const aiming = s.worker.action?.kind === 'shot' || s.worker.action?.kind === 'shotDown';
      if (aiming && hit >= 0 && aim < 0) aim = step;
    }
    session.dispose();
    assert.ok(hit > 0, 'the jab really landed');
    if (callThenCancel) {
      assert.equal(cancel, true, 'the jab interrupted the call before the whistle');
      assert.equal(whistle, false, 'the whistle never began');
      assert.notEqual(s.cooldowns.dogSummon.worker, 0, 'the canceled call armed no seat wait');
    }
    assert.ok(aim > hit, 'the officer answered with the gun after the jab');
    return aim;
  };
  const control = aimStep(false);
  const interrupted = aimStep(true);
  assert.equal(interrupted, control, 'the canceled call added no gun wait beyond the interruption itself');
});

test('a live bullet defers the call, resolves normally, and the dog can be called after it', () => {
  const session = new FightSession('warmup', false, createFightState('warmup', false, STORY));
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  s.player.x = 430; s.worker.x = 1170;
  s.player.facing = 1; s.worker.facing = -1;
  // The call wait is pinned off so the gun comes first; the Boxer's facing guard
  // turns the flight into a blocked contact that leaves him a legal call target.
  s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  let release = -1, resolved = -1, call = -1, whistle = -1, readyMidFlight = false;
  let callTime = 0, whistleTime = 0;
  for (let step = 0; step < 1200 && whistle < 0; step++) {
    session.stepFrame(holdBlock());
    for (const event of s.events as FightEvent[]) {
      if (event.type === 'shot' && event.shot?.phase === 'release' && release < 0) {
        release = step;
        // The call becomes ready while this bullet is still in the air.
        s.cooldowns.dogSummon.worker = s.time + 0.1;
      }
      if (event.type === 'shot' && event.shot?.phase === 'contact' && resolved < 0) {
        resolved = step;
        assert.equal(event.shot.outcome, 'blocked');
      }
      if (event.type === 'dog' && event.dog?.phase === 'call' && call < 0) {
        call = step;
        callTime = s.time;
      }
      if (event.type === 'dog' && event.dog?.phase === 'whistle' && whistle < 0) {
        whistle = step;
        whistleTime = s.time;
      }
    }
    if (release >= 0 && resolved < 0 && s.cooldowns.dogSummon.worker <= s.time) readyMidFlight = true;
  }
  assert.ok(release > 0, 'the pinned story gun released first');
  assert.ok(resolved > release, 'the flight resolved on its own step');
  assert.equal(readyMidFlight, true, 'the call was ready while the bullet was still travelling');
  assert.ok(call > resolved, 'the deferred call started only after the flight resolved');
  assert.ok(whistle > call, 'the call reached its committed cue');
  const warmupTurn = dogCallTiming('warmup', true).turn;
  assert.ok(Math.abs(whistleTime - callTime - warmupTurn) <= TICK + 1e-9, 'the cue follows the unfrozen Warmup clock');
  session.dispose();
});

test('pause and hitstop consume no part of the leaving tail', () => {
  const session = new FightSession('warmup', false, createFightState('warmup', false, STORY));
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  s.player.x = 430; s.worker.x = 1170;
  s.player.facing = 1; s.worker.facing = -1;
  let world = 0, leave = -1, leaveTime = -1, aim = -1, aimTailTime = -1, frozen = 0;
  const tick = (): void => {
    session.stepFrame(idle());
    world++;
    for (const event of s.events as FightEvent[]) {
      if (event.type === 'dog' && event.dog?.phase === 'release' && leave < 0) leave = world;
    }
    const aiming = s.worker.action?.kind === 'shot' || s.worker.action?.kind === 'shotDown';
    if (aiming && aim < 0) { aim = world; aimTailTime = s.dogSummon.active.worker?.time ?? -1; }
  };
  for (; aim < 0 && world < 1200;) {
    tick();
    // Freeze the world right after the leave starts: 80 paused steps, then 12 hitstop steps.
    if (leave >= 0 && frozen === 0 && world > leave) {
      const summon = s.dogSummon.active.worker!;
      assert.equal(summon.phase, 'leave');
      leaveTime = summon.time;
      session.pause();
      for (let i = 0; i < 80; i++) {
        tick();
        assert.equal(s.dogSummon.active.worker!.time, leaveTime, 'a paused tail does not advance');
      }
      session.resume();
      for (let i = 0; i < 12; i++) {
        s.hitstop = .1;
        tick();
        assert.equal(s.dogSummon.active.worker!.time, leaveTime, 'hitstop passes zero to the tail');
        frozen++;
      }
    }
  }
  assert.equal(frozen, 12, 'the hitstop steps really ran');
  assert.ok(aim > 0, 'the aim eventually opened');
  assert.equal(aim - leave, gapTicks + 1 + 80 + 12,
    'only the frozen steps shifted the aim; the tail itself stayed the catalog gap');
  assert.ok(aimTailTime >= GAP - 1e-9, 'the unfrozen tail clock was fully spent at the aim');
  session.dispose();
});

test('the round lifecycle clears the spacing together with the summon', () => {
  const session = new FightSession('warmup', false, createFightState('warmup', false, STORY));
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  s.player.x = 430; s.worker.x = 1170;
  s.player.facing = 1; s.worker.facing = -1;
  let sawWindow = false;
  for (let step = 0; step < 900 && !sawWindow; step++) {
    session.stepFrame(idle());
    const summon = s.dogSummon.active.worker;
    if (summon?.phase === 'leave' && summon.time > 0.2) {
      sawWindow = true;
      assert.equal(dogBlocksGun(s, 'p2'), true, 'the tail holds the gun mid-window');
      // Ending the round runs the same lifecycle a new round starts from.
      s.player.hp = 0;
      session.stepFrame(idle());
      assert.notEqual(s.phase, 'fighting', 'the round ended');
      assert.equal(s.dogSummon.active.worker, null, 'the summon was cleared for the round');
      assert.equal(dogBlocksGun(s, 'p2'), false, 'the cleared summon leaves no gun wait');
    }
  }
  assert.equal(sawWindow, true, 'the run reached the leaving tail');
  session.dispose();
});

test('the spacing reads the controller and the difficulty: human seats and Street keep the gun free', () => {
  const summon = (): Partial<DogSummon> & { phase: 'run' } => ({
    owner: 'worker', target: 'player', phase: 'run', time: 1, callTime: 2, x: 800, facing: -1, committed: true, outcome: null,
  });
  const story = createFightState('warmup', false, STORY);
  story.phase = 'fighting'; story.countdown = 0;
  story.dogSummon.active.worker = summon() as DogSummon;
  assert.equal(dogBlocksGun(story as unknown as Fight, 'p2'), true, 'the story CPU waits for its running shepherd');
  story.dogSummon.active.worker = null;
  story.match.controllers.p2 = 'human';
  story.dogSummon.active.worker = summon() as DogSummon;
  assert.equal(dogBlocksGun(story as unknown as Fight, 'p2'), false, 'a human seat never waits for its own dog');
  const street = createFightState('street', false, STORY);
  street.phase = 'fighting'; street.countdown = 0;
  street.dogSummon.active.worker = summon() as DogSummon;
  assert.equal(dogBlocksGun(street as unknown as Fight, 'p2'), false, 'the Street CPU keeps its shipped overlap');
});

test('the catalog keeps the spacing Warmup-only and validated', () => {
  assert.equal(combatData.difficulties.warmup.shot!.afterDog, GAP);
  assert.equal(combatData.difficulties.street.shot, undefined);
  const missing = structuredClone(combatData) as unknown as CombatData;
  delete (missing.difficulties.warmup.shot as unknown as Record<string, number>).afterDog;
  assert.throws(() => validateCombatData(missing), /afterDog/);
  const long = structuredClone(combatData) as unknown as CombatData;
  long.difficulties.warmup.shot!.afterDog = 4.5;
  assert.throws(() => validateCombatData(long), /afterDog/);
  const street = structuredClone(combatData) as unknown as CombatData;
  street.difficulties.street.shot = { aimHold: AIM_HOLD, recover: 2.5, afterDog: GAP };
  assert.throws(() => validateCombatData(street), /street\.shot/);
});
