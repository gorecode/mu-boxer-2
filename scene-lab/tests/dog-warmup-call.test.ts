import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData, CombatDataError, validateCombatData, type CombatData } from '../src/fight/combat-data.ts';
import { difficultyProfiles, dogCallTiming } from '../src/fight/difficulty.ts';
import { dogSummonCalling } from '../src/fight/dog.ts';
import { officerSummonCel } from '../src/fight/dog-animation.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { officerSummonBase } from '../src/fight/sprite-sets.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { DogSummonState, Fight, FightEvent, MatchConfig } from '../src/fight/types.ts';

const idle = (): FightInput => idleFightInput();
const pressLight = (): FightInput => ({ ...idle(), events: [{ type: 'press', button: 'light' }] });
const holdBlock = (): FightInput => ({ ...idle(), held: { left: false, right: false, down: false, up: false, block: true } });
const STORY: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
const TICK = 1 / combatData.simulationHz;
const ticks = (seconds: number): number => Math.round(seconds / TICK);
type Marks = { call?: number; whistle?: number; enter?: number; contact?: number };
interface ContactRun { session: FightSession; s: Fight; marks: Marks; outcome: string; contact: FightEvent }

/** A story fight past its countdown; the issue's isolated staging leaves the gun empty. */
function storySession(difficulty: Difficulty): { session: FightSession; s: Fight } {
  const session = new FightSession(difficulty, false, createFightState(difficulty, false, STORY));
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  assert.equal(s.phase, 'fighting');
  stage(s, 430, 1170);
  s.shot.ammo.worker = 0;
  return { session, s };
}
/** Places the pair at the issue's xs and clears passive motion. */
function stage(s: Fight, p1X: number, p2X: number): void {
  s.player.x = p1X; s.worker.x = p2X;
  s.player.facing = p2X >= p1X ? 1 : -1; s.worker.facing = p1X >= p2X ? 1 : -1;
  s.player.knockback = 0; s.worker.knockback = 0; s.player.velocity = 0; s.worker.velocity = 0;
}
/** Steps the story CPU call and records the first step of each contract phase until contact. */
function runStoryCall(difficulty: Difficulty, input: FightInput): ContactRun {
  const { session, s } = storySession(difficulty);
  const marks: Marks = {};
  let contact: FightEvent | null = null;
  for (let step = 0; step < 600 && contact === null; step++) {
    session.stepFrame(input);
    for (const event of s.events as FightEvent[]) {
      if (event.type !== 'dog' || !event.dog) continue;
      const phase = event.dog.phase;
      if (phase === 'call' || phase === 'whistle' || phase === 'enter' || phase === 'contact') marks[phase] ??= step;
      if (phase === 'contact') contact = event;
    }
  }
  assert.ok(contact, `${difficulty} dog never contacted`);
  return { session, s, marks, outcome: contact.dog?.outcome ?? '', contact };
}

test('the isolated fixed-step scenario records a wider Warmup window and the unchanged Street timeline', () => {
  const street = runStoryCall('street', idle());
  const warmup = runStoryCall('warmup', idle());
  // 120 Hz steps: Street is the committed schedule (issue evidence), Warmup holds
  // the readable turn for 600 ms and runs the dog at 600 px/s.
  assert.deepEqual(street.marks, { call: 0, whistle: 12, enter: 31, contact: 181 }, 'Street keeps its exact schedule');
  assert.deepEqual(warmup.marks, { call: 0, whistle: 71, enter: 91, contact: 331 }, 'Warmup records the chosen readable timing');
  assert.equal(warmup.marks.whistle! - warmup.marks.call!, 71, 'the visible Warmup cue holds 600 ms (72 ticks, first at step 0)');
  assert.ok(Math.abs((warmup.marks.enter! - warmup.marks.whistle!) - (street.marks.enter! - street.marks.whistle!)) <= 1,
    'the committed 160 ms whistle is unchanged up to the step boundary');
  assert.equal(warmup.marks.contact! - warmup.marks.enter!, ticks((combatData.arena.width + combatData.dogSummon.entry - (430 + combatData.dogSummon.reach)) / 600),
    'the Warmup dog runs the entry-to-contact span at 600 px/s');
  assert.ok(warmup.marks.contact! - warmup.marks.whistle! > street.marks.contact! - street.marks.whistle!, 'Warmup adds reaction time after the whistle');
  assert.ok(warmup.marks.contact! - warmup.marks.call! > street.marks.contact! - street.marks.call! + 120, 'Warmup is at least a second wider from the cue');
  assert.equal(street.outcome, 'bite');
  assert.equal(warmup.outcome, 'bite');
  street.session.dispose(); warmup.session.dispose();
});

test('both difficulties keep the normal bite and guard outcomes and the whistle-armed wait', () => {
  for (const difficulty of ['street', 'warmup'] as const) {
    const bite = runStoryCall(difficulty, idle());
    assert.equal(bite.outcome, 'bite', difficulty);
    assert.equal(bite.s.player.hp, bite.s.player.maxHp - bite.s.player.maxHp * combatData.dogSummon.hitShare, `${difficulty} bite share`);
    assert.ok(bite.s.cooldowns.dogSummon.worker > bite.s.time, `${difficulty} whistle arms the seat wait`);
    assert.equal(bite.s.dogSummon.active.worker?.owner, 'worker', 'one live dog on the CPU seat');
    assert.equal(bite.s.dogSummon.active.player, null, 'the other seat owns no dog');
    bite.session.dispose();
    const guard = runStoryCall(difficulty, holdBlock());
    assert.equal(guard.outcome, 'guard', difficulty);
    assert.equal(guard.s.player.hp, guard.s.player.maxHp, `${difficulty} guard keeps full health`);
    guard.session.dispose();
  }
});

test('a hit before the Warmup whistle cancels the call and spends no wait', () => {
  const { session, s } = storySession('warmup');
  stage(s, 600, 900);
  session.stepFrame(pressLight());
  const events: FightEvent[] = [...(s.events as FightEvent[])];
  for (let step = 0; step < 60; step++) {
    session.stepFrame(idle());
    events.push(...(s.events as FightEvent[]));
    if (events.some(event => event.type === 'hit')) break;
  }
  assert.ok(events.some(event => event.type === 'hit'), 'the Boxer really interrupted the caller');
  assert.equal(events.filter(event => event.type === 'dog' && event.dog?.phase === 'cancel').length, 1, 'the call was canceled');
  assert.equal(events.filter(event => event.type === 'dog' && event.dog?.phase === 'whistle').length, 0, 'the Warmup whistle never began');
  assert.equal(s.cooldowns.dogSummon.worker, 0, 'an interrupted call arms no wait');
  assert.equal(s.dogSummon.active.worker, null);
  // The spend happens only at the long Warmup cue's end: the same interrupted call
  // becomes legal again after the caller recovers.
  let calls = 0;
  for (let i = 0; i < 240 && calls === 0; i++) {
    session.stepFrame(idle());
    calls += (s.events as FightEvent[]).filter(event => event.type === 'dog' && event.dog?.phase === 'call').length;
  }
  assert.equal(calls, 1, 'the seat may call again after the interruption');
  session.dispose();
});

test('a human caller on Warmup keeps the base Street call schedule', () => {
  const match: MatchConfig = { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const session = new FightSession('warmup', true, createFightState('warmup', true, match));
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  assert.equal(s.phase, 'fighting');
  stage(s, 430, 1170);
  assert.equal(session.requestDogSummon('p1'), true);
  const marks: Marks = { call: 0 };
  let contact = false;
  for (let step = 0; step < 600 && !contact; step++) {
    session.stepFrame(idle());
    for (const event of s.events as FightEvent[]) {
      if (event.type !== 'dog' || !event.dog) continue;
      const phase = event.dog.phase;
      if (phase === 'call' || phase === 'whistle' || phase === 'enter' || phase === 'contact') marks[phase] ??= step;
      if (phase === 'contact') contact = true;
    }
  }
  assert.deepEqual(marks, { call: 0, whistle: 12, enter: 31, contact: 181 }, 'human summon timing is preserved');
  assert.equal(dogCallTiming('warmup', false), combatData.dogSummon);
  assert.equal(dogCallTiming('street', true), combatData.dogSummon);
  session.dispose();
});

test('pause and hitstop freeze the Warmup call clock; the relative timeline survives both', () => {
  const { session, s } = storySession('warmup');
  const marks: Marks = {};
  let steps = 0;
  const tick = (): void => {
    session.stepFrame(idle());
    for (const event of s.events as FightEvent[]) {
      if (event.type !== 'dog' || !event.dog) continue;
      const phase = event.dog.phase;
      if (phase === 'call' || phase === 'whistle' || phase === 'enter' || phase === 'contact') marks[phase] ??= steps;
    }
    steps += 1;
  };
  for (let i = 0; i < 5; i++) tick();
  const beforePause = s.dogSummon.active.worker!.callTime;
  session.pause();
  for (let i = 0; i < 80; i++) tick();
  assert.equal(s.dogSummon.active.worker?.callTime, beforePause, 'a paused Warmup call does not advance');
  session.resume();
  for (let i = 0; i < 10; i++) tick();
  const beforeHitstop = s.dogSummon.active.worker!.callTime;
  for (let i = 0; i < 12; i++) { s.hitstop = .1; tick(); }
  assert.equal(s.dogSummon.active.worker?.callTime, beforeHitstop, 'hitstop passes zero to the dog clock');
  for (let i = 0; i < 500 && marks.contact === undefined; i++) tick();
  assert.equal(marks.contact! - marks.whistle!, 331 - 71, 'the whistle-to-contact window is unchanged');
  assert.equal(marks.whistle! - marks.call!, 71 + 80 + 12, 'only the frozen steps shift the cue, not its 600 ms clock');
  assert.equal(marks.enter! - marks.whistle!, 20, 'the committed whistle is unchanged');
  session.dispose();
});

test('a Warmup call moment restores mid-cue and resolves the same dog once', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  const session = new FightSession('warmup', true, createFightState('warmup', true, match));
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  stage(s, 430, 1170);
  assert.equal(session.requestDogSummon('p2'), true);
  for (let i = 0; i < 50; i++) session.stepFrame(idle());
  const callTime = s.dogSummon.active.worker!.callTime;
  assert.ok(callTime > combatData.dogSummon.turn + combatData.dogSummon.whistle, 'the saved cue is past the base entry boundary');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false }));
  assert.equal(snapshot.state.difficulty, 'warmup');
  assert.equal(snapshot.state.dogSummon.active.worker?.callTime, callTime, 'the readable call clock is a valid moment');
  const restored = restoreTrainingSnapshot(snapshot) as unknown as Fight;
  assert.deepEqual(restored.dogSummon, s.dogSummon);
  assert.equal(s.dogSummon.active.worker?.phase, 'call');
  assert.equal(sessionOf(restored).requestDogSummon('p2'), false, 'the live restored call refuses a second dog');
  let originalContact = -1, restoredContact = -1;
  for (let step = 0; step < 500 && (originalContact < 0 || restoredContact < 0); step++) {
    session.stepFrame(idle()); sessionOf(restored).stepFrame(idle());
    if (originalContact < 0 && (s.events as FightEvent[]).some(event => event.type === 'dog' && event.dog?.phase === 'contact')) originalContact = step;
    if (restoredContact < 0 && (restored.events as FightEvent[]).some(event => event.type === 'dog' && event.dog?.phase === 'contact')) restoredContact = step;
  }
  assert.equal(restoredContact, originalContact, 'the restored call resolves on the same step');
  assert.equal(restored.player.hp, s.player.hp, 'the restored call takes the same single bite share');
  assert.equal(restored.player.hp, restored.player.maxHp - restored.player.maxHp * combatData.dogSummon.hitShare);
  session.dispose(); sessionOf(restored).dispose();
});

test('the Warmup cue drawing holds the turn and whistle boundaries of its own timeline', () => {
  const state = (callTime: number): DogSummonState => ({
    active: {
      player: { owner: 'player', target: 'worker', phase: 'call', time: 0, callTime, x: 0, facing: 1, committed: callTime >= .6, outcome: null },
      worker: null,
    },
  });
  const warmup = dogCallTiming('warmup', true);
  assert.equal(officerSummonCel(state(.3), 'player', warmup), officerSummonBase, 'the Warmup turn cue still reads at 300 ms');
  assert.equal(officerSummonCel(state(.6 - 1e-9), 'player', warmup), officerSummonBase);
  assert.equal(officerSummonCel(state(.6 + 1e-9), 'player', warmup), officerSummonBase + 1, 'fingers reach the lips at 600 ms');
  assert.equal(officerSummonCel(state(.76 - 1e-9), 'player', warmup), officerSummonBase + 1, 'the whistle cel keeps its 160 ms');
  assert.equal(officerSummonCel(state(.76 + 1e-9), 'player', warmup), officerSummonBase, 'the turn back after the whistle');
  assert.equal(officerSummonCel(state(.84), 'player', warmup), null, 'the call ends at 840 ms');
  assert.equal(officerSummonCel(state(.34), 'player'), null, 'the two-argument call keeps the base schedule');
  const { session, s } = storySession('warmup');
  for (let i = 0; i < 70; i++) session.stepFrame(idle());
  assert.equal(dogSummonCalling(s, 'p2'), true, 'the readable Warmup call still owns its caller past the base call end');
  for (let i = 0; i < 40; i++) session.stepFrame(idle());
  assert.equal(dogSummonCalling(s, 'p2'), false, 'the caller is released after the Warmup call end');
  session.dispose();
});

test('the catalog accepts the Warmup override only on Warmup and never changes the committed whistle', () => {
  assert.deepEqual(difficultyProfiles.warmup.dogSummon, { turn: .6, runSpeed: 600 });
  assert.equal(difficultyProfiles.street.dogSummon, undefined);
  assert.equal(combatData.dogSummon.turn, .1);
  assert.equal(combatData.dogSummon.whistle, .16);
  assert.equal(combatData.dogSummon.runSpeed, 960);
  const streetOverride = structuredClone(combatData) as unknown as CombatData;
  streetOverride.difficulties.street.dogSummon = { turn: .6, runSpeed: 600 };
  assert.throws(() => validateCombatData(streetOverride), CombatDataError, 'Street may not carry the readable override');
  const changedWhistle = structuredClone(combatData) as unknown as { difficulties: { warmup: { dogSummon: Record<string, number> } } };
  changedWhistle.difficulties.warmup.dogSummon.whistle = .3;
  assert.throws(() => validateCombatData(changedWhistle), CombatDataError, 'the committed whistle is not an override field');
  const zeroCue = structuredClone(combatData) as unknown as CombatData;
  zeroCue.difficulties.warmup.dogSummon!.turn = 0;
  assert.throws(() => validateCombatData(zeroCue), CombatDataError);
  assert.deepEqual(validateCombatData(JSON.parse(JSON.stringify(combatData))), combatData, 'the chosen catalog round-trips');
});

test('a repeated Warmup call and a fresh round use the same readable timeline', () => {
  const first = runStoryCall('warmup', idle());
  const marks = first.marks;
  const second: Marks = {};
  let callStep: number | null = null;
  // Between the two calls the spent Officer answers on the ground and moves the
  // trainee; the repeated call is compared on the same spacing as the first, so
  // re-stage the pair once the seat's wait has run out and nothing owns the body.
  for (let step = 0; step < 1800 && !(first.s.cooldowns.dogSummon.worker <= first.s.time && first.s.worker.action === null); step++) {
    first.session.stepFrame(idle());
  }
  stage(first.s, 430, 1170);
  for (let step = first.marks.contact! + 1; step < 1800 && second.contact === undefined; step++) {
    first.session.stepFrame(idle());
    for (const event of first.s.events as FightEvent[]) {
      if (event.type !== 'dog' || !event.dog) continue;
      const phase = event.dog.phase;
      if (phase === 'call' && callStep === null) { callStep = step; second.call = 0; continue; }
      if (callStep === null) continue;
      if (phase === 'whistle' || phase === 'enter' || phase === 'contact') second[phase] ??= step - callStep;
    }
  }
  // The recorded phases are relative to the second call and must repeat the first schedule.
  assert.ok(second.contact !== undefined, 'the same seat calls again after the wait');
  assert.equal(second.call, 0);
  assert.equal(second.whistle, marks.whistle, 'the repeat call keeps the Warmup cue');
  assert.equal(second.enter, marks.enter, 'the repeat call keeps the whistle boundary');
  assert.equal(second.contact, marks.contact, 'the repeat call keeps the reaction window');
  assert.ok(first.s.cooldowns.dogSummon.worker > first.s.time, 'the repeat waited for the whistle-armed cooldown');
  first.session.dispose();
  const fresh = runStoryCall('warmup', idle());
  assert.deepEqual(fresh.marks, marks, 'a fresh round starts from the same readable timeline');
  fresh.session.dispose();
});
