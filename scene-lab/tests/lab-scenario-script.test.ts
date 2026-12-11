import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createFight, idleInput, stepFight, type Fight } from '../src/fight/model.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { missingRequirements, appliesAt, createScenarioFight, durationTicks, place, resetPair, scriptedInput, STEP, type ScenarioScript, type ScriptBeat } from '../src/lab-common/scenario-script.ts';
import { scenarios as cameraScenarios } from '../src/camera-lab/scenarios.ts';
import { scenarios as lightingScenarios } from '../src/lighting-lab/scenarios.ts';

const script = (beats: ScriptBeat[], duration = 2, setup: ScenarioScript['setup'] = () => {}): ScenarioScript =>
  ({ id: 'probe', label: 'probe', note: 'probe', duration, requires: {}, setup, beats });

const runTo = (scenario: ScenarioScript, ticks: number): ReturnType<typeof createScenarioFight> => {
  const fight = createScenarioFight(scenario);
  for (let tick = 0; tick < ticks; tick++) {
    for (const beat of appliesAt(scenario, tick)) beat.apply?.(fight);
    stepFight(fight, scriptedInput(scenario, tick), STEP);
  }
  return fight;
};

test('an empty schedule yields idle input, no applies and at least one tick', () => {
  const empty = script([]);
  assert.deepEqual(appliesAt(empty, 0), []);
  for (const tick of [0, 36, 240]) assert.deepEqual(scriptedInput(empty, tick), idleInput());
  assert.equal(durationTicks(empty), 240);
  const fight = createScenarioFight(empty);
  assert.equal(fight.phase, 'fighting');
  assert.equal(fight.training.enabled, true, 'a scripted lab fight runs against the idle dummy by default');
  assert.equal(createScenarioFight({ ...empty, training: false }).training.enabled, false, 'a finishing scenario disables training');
  stepFight(fight, scriptedInput(empty, 0), STEP);
});

test('beats map seconds to ticks: a short press fires on exactly one tick, a hold covers at..to exclusively', () => {
  const press = script([{ at: .3, input: { attackPressed: 'jab' } }]);
  const pressTick = Math.round(.3 / STEP);
  assert.equal(scriptedInput(press, pressTick).attackPressed, 'jab');
  assert.equal(scriptedInput(press, pressTick - 1).attackPressed, undefined);
  assert.equal(scriptedInput(press, pressTick + 1).attackPressed, undefined);
  const hold = script([{ at: .3, to: 1.5, input: { right: true } }]);
  assert.equal(scriptedInput(hold, pressTick - 1).right, false);
  assert.equal(scriptedInput(hold, pressTick).right, true);
  assert.equal(scriptedInput(hold, Math.round(1.5 / STEP) - 1).right, true);
  assert.equal(scriptedInput(hold, Math.round(1.5 / STEP)).right, false);
  assert.deepEqual(scriptedInput(hold, Math.round(1.5 / STEP)), idleInput());
});

test('several beats on one tick keep declaration order for applies and later inputs win', () => {
  const ordered = script([
    { at: .2, apply: fight => { fight.hits = 1; } },
    { at: .2, apply: fight => { fight.hits = fight.hits * 10; } },
  ]);
  const found = appliesAt(ordered, Math.round(.2 / STEP));
  assert.deepEqual(found, [ordered.beats[0], ordered.beats[1]]);
  const fight = createScenarioFight(ordered);
  for (const beat of found) beat.apply?.(fight);
  assert.equal(fight.hits, 10);
  const inputs = script([
    { at: .3, input: { right: true } },
    { at: .3, input: { right: false, left: true } },
  ]);
  const input = scriptedInput(inputs, Math.round(.3 / STEP));
  assert.equal(input.right, false);
  assert.equal(input.left, true);
});

test('place faces the pair towards each other in both orientations and at equal x', () => {
  for (const [playerX, workerX, playerFacing] of [[300, 1300, 1], [1300, 300, -1], [800, 800, 1]] as const) {
    const fight = createFight('street', true);
    place(fight, playerX, workerX);
    assert.equal(fight.player.x, playerX);
    assert.equal(fight.worker.x, workerX);
    assert.equal(fight.player.facing, playerFacing);
    assert.equal(fight.worker.facing, playerFacing === 1 ? -1 : 1);
  }
});

test('resetPair clears dirty transient state and restores the placed pair', () => {
  const dirty = script([{ at: .1, input: { attackPressed: 'jab' } }], 1.2, fight => place(fight, 720, 900));
  const fight = runTo(dirty, 60);
  assert.ok(fight.hits >= 1, 'the probe jab really connected');
  assert.ok(fight.player.action !== null || fight.worker.reaction !== null || fight.hitstop > 0, 'the fight carries transient state');
  fight.combo = 2; fight.comboTime = .4; fight.comboActive = true;
  resetPair(600, 900)(fight);
  assert.equal(fight.player.x, 600); assert.equal(fight.worker.x, 900);
  assert.equal(fight.player.facing, 1); assert.equal(fight.worker.facing, -1);
  assert.equal(fight.player.hp, fight.player.maxHp); assert.equal(fight.worker.hp, fight.worker.maxHp);
  assert.equal(fight.player.guard, 100); assert.equal(fight.worker.guard, 100);
  assert.equal(fight.hitstop, 0);
  assert.deepEqual(fight.comboQueue, []);
  assert.equal(fight.buffered, null);
  assert.deepEqual(fight.held, idleInput());
  for (const f of [fight.player, fight.worker]) {
    assert.equal(f.action, null); assert.equal(f.reaction, null);
    assert.equal(f.stun, 0); assert.equal(f.hurt, 0); assert.equal(f.stop, 0); assert.equal(f.knockback, 0);
    assert.equal(f.y, 0); assert.equal(f.vy, 0); assert.equal(f.velocity, 0);
    assert.equal(f.blocking, false); assert.equal(f.crouch, false); assert.equal(f.dodge, 0);
    assert.equal(f.invulnerable, 0); assert.equal(f.travel, 0); assert.equal(f.walk, null);
  }
});

test('the reset combo policy is explicit: the camera lab keeps counters, the lighting lab clears them', () => {
  const dirt = (fight: ReturnType<typeof createScenarioFight>): void => {
    fight.combo = 3; fight.comboTime = .5; fight.comboActive = true;
    fight.comboQueue.push('jab'); fight.buffered = { kind: 'jab', remaining: 1 }; fight.hitstop = .2;
  };
  const kept = createScenarioFight(script([]));
  dirt(kept);
  resetPair(600, 900)(kept);
  assert.deepEqual([kept.combo, kept.comboTime, kept.comboActive], [3, .5, true], 'the default policy keeps the combo counters');
  assert.deepEqual(kept.comboQueue, []);
  assert.equal(kept.hitstop, 0);
  const cleared = createScenarioFight(script([]));
  dirt(cleared);
  resetPair(600, 900, { clearCombo: true })(cleared);
  assert.deepEqual([cleared.combo, cleared.comboTime, cleared.comboActive], [0, 0, false], 'clearCombo matches the lighting lab reset');
});

test('re-running and seeking a scenario reproduces the same state, and instances stay independent', () => {
  const strikes = script([{ at: .2, input: { attackPressed: 'ram' } }, { at: 1, apply: resetPair(600, 830) }, { at: 1.1, input: { attackPressed: 'counter' } }], 2.4, fight => place(fight, 600, 830));
  const full = durationTicks(strikes);
  const a = runTo(strikes, full), b = runTo(strikes, full);
  assert.deepEqual(a, b, 'a repeated full run is identical');
  const seek = 300;
  const fresh = runTo(strikes, seek);
  assert.deepEqual(fresh, runTo(strikes, seek), 'seeking twice lands on the same state');
  assert.ok(seek > 120, 'the seek point crosses the reset beat');
  const c = runTo(strikes, full);
  assert.deepEqual(c, a, 'a third instance matches the first run');
  const untouched = createScenarioFight(strikes);
  const untouchedBefore = structuredClone(untouched);
  assert.notDeepEqual(a, untouched);
  assert.deepEqual(untouched, untouchedBefore, 'stepping one instance leaves a second fresh instance untouched');
  const other = createScenarioFight(strikes);
  assert.notEqual(a.comboQueue, other.comboQueue, 'fresh instances do not share mutable arrays');
  assert.notEqual(a.held, other.held, 'fresh instances do not share the held input');
});

test('invalid beat times and durations fail predictably at the shared API boundary', () => {
  const never = script([
    { at: -5, input: { right: true } },
    { at: Number.NaN, apply: fight => { fight.hits = 99; } },
    { at: 99, input: { left: true } },
  ], 1);
  const full = durationTicks(never);
  assert.equal(full, 120);
  for (let tick = 0; tick < full; tick++) {
    assert.deepEqual(scriptedInput(never, tick), idleInput(), `tick ${tick}`);
    assert.deepEqual(appliesAt(never, tick), [], `tick ${tick}`);
  }
  assert.equal(durationTicks({ ...never, duration: 0 }), 1, 'a zero duration normalizes to one tick');
  assert.equal(durationTicks({ ...never, duration: -4 }), 1, 'a negative duration normalizes to one tick');
  assert.equal(durationTicks({ ...never, duration: Number.NaN }), Number.NaN, 'a non-finite duration propagates (existing normalization)');
});

test('a declared lineup stages both seats: the default reproduces the shipped matchup exactly', () => {
  const probe = script([], 2, fight => place(fight, 600, 900));
  const legacy = createScenarioFight(probe);
  assert.equal(legacy.match.p1, 'boxer');
  assert.equal(legacy.match.p2, 'worker');
  assert.equal(legacy.match.controllers.p1, 'human');
  assert.equal(legacy.match.controllers.p2, 'ai');
  const officer = createScenarioFight(probe, { p1: 'officer', p2: 'officer' });
  assert.equal(officer.match.p1, 'officer');
  assert.equal(officer.match.p2, 'officer');
  assert.equal(officer.player.maxHp, officer.worker.maxHp, 'the Officer rides the worker vitals in either seat');
  assert.equal(officer.getup.policy, null, 'the Officer wakes naturally in the hero seat');
  assert.equal(legacy.getup.policy?.window, combatData.getup.window, 'the Boxer keeps the catalog hold-to-get-up policy');
  stepFight(officer, scriptedInput(probe, 0), STEP);
});

test('missingRequirements resolves declared capabilities per seat before activation', () => {
  const strikes = script([]); strikes.requires = { p1: ['jab', 'cross'], p2: ['spin'] };
  assert.deepEqual(missingRequirements({ p1: 'boxer', p2: 'worker' }, strikes.requires), [], 'the shipped lineup stages it');
  assert.deepEqual(
    missingRequirements({ p1: 'officer', p2: 'worker' }, strikes.requires),
    [{ seat: 'p1', ability: 'jab' }, { seat: 'p1', ability: 'cross' }],
    'the idle-only hero misses every declared strike in order',
  );
  assert.deepEqual(
    missingRequirements({ p1: 'boxer', p2: 'boxer' }, strikes.requires),
    [{ seat: 'p2', ability: 'spin' }],
    'the opponent seat is resolved on its own occupant',
  );
  const finishing = script([]); finishing.requires = { scoring: true };
  assert.deepEqual(missingRequirements({ p1: 'boxer', p2: 'worker' }, finishing.requires), []);
  assert.deepEqual(
    missingRequirements({ p1: 'boxer', p2: 'officer' }, finishing.requires),
    [],
    "the Officer's granted shot is a scoring capability",
  );
  assert.deepEqual(missingRequirements({ p1: 'officer', p2: 'worker' }, finishing.requires), []);
});

test('every authored camera and lighting scenario declares its conditions and the shipped lineup satisfies them', () => {
  const authored = [...cameraScenarios, ...lightingScenarios];
  const neutral = new Set(['preview', 'idle']);
  for (const scenario of authored) {
    assert.ok(scenario.requires !== undefined, `${scenario.id} declares its requirements`);
    if (!neutral.has(scenario.id)) {
      assert.ok(
        (scenario.requires.p1?.length ?? 0) + (scenario.requires.p2?.length ?? 0) + (scenario.requires.scoring ? 1 : 0) > 0,
        `${scenario.id} names at least one capability or stays a declared neutral scenario`,
      );
    }
    assert.deepEqual(missingRequirements({ p1: 'boxer', p2: 'worker' }, scenario.requires), [], `${scenario.id} runs on the default matchup`);
  }
  const cameraNeutral = cameraScenarios.find(s => s.id === 'preview')!;
  const lightingNeutral = lightingScenarios.find(s => s.id === 'idle')!;
  assert.deepEqual(cameraNeutral.requires, {}, 'the camera lab keeps a requirement-free neutral scenario');
  assert.deepEqual(lightingNeutral.requires, {}, 'the lighting lab keeps a requirement-free neutral scenario');
  for (const lineup of [{ p1: 'officer', p2: 'officer' }, { p1: 'worker', p2: 'boxer' }, { p1: 'officer', p2: 'boxer' }] as const) {
    assert.deepEqual(missingRequirements(lineup, cameraNeutral.requires), []);
    assert.deepEqual(missingRequirements(lineup, lightingNeutral.requires), []);
  }
});

// Projections captured from main@a3558ee before extracting the shared helpers.
// The expectations come from the pre-refactor per-lab implementations, not from this module.
// Re-captured for the #182 balance catalog from the same pre-refactor implementations
// with the new combat-data numbers; only hp/maxHp/power values changed.
const BASELINE_FIXED: Record<string, number[]> = { approach: [120, 336], strikes: [120], specials: [120], ko: [300], walk: [120, 336], jabs: [120], worker: [120] };
const baseline = JSON.parse(readFileSync(new URL('./fixtures/lab-scenarios-baseline.json', import.meta.url), 'utf8')) as {
  base: string;
  camera: Record<string, LabFixture>;
  lighting: Record<string, LabFixture>;
};
interface LabFixture { durationTicks: number; init: unknown; ticks: Record<string, unknown>; finalTick: number; final: unknown }

const project = (fight: Fight, events: unknown): unknown => ({
  phase: fight.phase, time: fight.time, remaining: fight.remaining, countdown: fight.countdown,
  hitstop: fight.hitstop, hits: fight.hits, blocked: fight.blocked,
  combo: fight.combo, comboTime: fight.comboTime, comboActive: fight.comboActive,
  aiWait: fight.aiWait, comboQueue: JSON.parse(JSON.stringify(fight.comboQueue)), held: JSON.parse(JSON.stringify(fight.held)), buffered: JSON.parse(JSON.stringify(fight.buffered)),
  training: JSON.parse(JSON.stringify(fight.training)), ending: JSON.parse(JSON.stringify(fight.ending)),
  player: JSON.parse(JSON.stringify(fight.player)), worker: JSON.parse(JSON.stringify(fight.worker)),
  events: JSON.parse(JSON.stringify(events)),
});

function runScenario(scenario: ScenarioScript, fixtureScenario: LabFixture): void {
  const full = durationTicks(scenario);
  assert.equal(full, fixtureScenario.durationTicks, scenario.id);
  const fight = createScenarioFight(scenario);
  assert.deepEqual(JSON.parse(JSON.stringify(project(fight, []))), fixtureScenario.init, `${scenario.id} initial state`);
  const recorded = new Set<number>();
  let eventTicks = 0;
  const ticks: Record<string, unknown> = {};
  for (let tick = 0; tick < full; tick++) {
    const appliesHere = appliesAt(scenario, tick);
    for (const beat of appliesHere) beat.apply?.(fight);
    stepFight(fight, scriptedInput(scenario, tick), STEP);
    const isContact = fight.events.length > 0 && eventTicks < 2;
    const isFixed = (BASELINE_FIXED[scenario.id] ?? []).includes(tick);
    if (isContact) eventTicks++;
    if ((isContact || appliesHere.length > 0 || isFixed) && !recorded.has(tick)) {
      ticks[String(tick)] = project(fight, fight.events);
      recorded.add(tick);
    }
  }
  assert.deepEqual(Object.keys(ticks), Object.keys(fixtureScenario.ticks), `${scenario.id} recorded ticks`);
  for (const [tick, expected] of Object.entries(fixtureScenario.ticks)) {
    assert.ok(tick in ticks, `${scenario.id} tick ${tick}`);
    assert.deepEqual(JSON.parse(JSON.stringify(ticks[tick])), expected, `${scenario.id} tick ${tick}`);
  }
  assert.equal(full - 1, fixtureScenario.finalTick, scenario.id);
  assert.deepEqual(JSON.parse(JSON.stringify(project(fight, []))), fixtureScenario.final, `${scenario.id} final state`);
}

test('camera and lighting scenarios reproduce their pre-refactor per-lab projections', () => {
  assert.equal(baseline.base, 'main@a3558ee5bebfb47e4e2acd9cfcb22939f9bf5e92');
  for (const [id, fixtureScenario] of Object.entries(baseline.camera)) {
    runScenario(cameraScenarios.find(s => s.id === id)!, fixtureScenario);
  }
  for (const [id, fixtureScenario] of Object.entries(baseline.lighting)) {
    runScenario(lightingScenarios.find(s => s.id === id)!, fixtureScenario);
  }
});
