import assert from 'node:assert/strict';
import { test } from 'node:test';
import { difficultyProfiles } from '../src/fight/difficulty.ts';
import { createFight, idleInput, moves, startFight, stepFight, type Difficulty, type Fight, type Input } from '../src/fight/model.ts';
import { parseTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';

const dt = 1 / 120;
function ready(difficulty: Difficulty, distance = 300, facing: 1 | -1 = 1): Fight {
  const s = createFight(difficulty, true); s.training.dummy = 'cpu'; startFight(s);
  for (let i = 0; i < Math.round(1.7 / dt); i++) stepFight(s, idleInput(), dt);
  s.worker.x = 800; s.player.x = s.worker.x - facing * distance;
  s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1;
  s.brain.observedDistance = distance; s.aiWait = 0;
  return s;
}
function advance(s: Fight, seconds: number, input: Partial<Input> = {}): void {
  for (let i = 0; i < Math.round(seconds / dt); i++) stepFight(s, { ...idleInput(), ...input }, dt);
}
function until(s: Fight, done: () => boolean, input: Partial<Input> = {}, seconds = 6): void {
  for (let i = 0; i < Math.round(seconds / dt) && !done(); i++) stepFight(s, { ...idleInput(), ...input }, dt);
  assert.ok(done(), 'expected a combat transition within the bounded wait');
}
const workerKind = (s: Fight): string => s.worker.action?.kind ?? 'none';
/** Runs a scripted scenario and reports when the worker first answered remembered jabs. */
function jabScenario(difficulty: Difficulty, facing: 1 | -1): { kind: string | undefined; delay: number } {
  const s = ready(difficulty, 400, facing);
  let delay = -1;
  for (let i = 0; i < Math.round(6 / dt); i++) {
    stepFight(s, { ...idleInput(), ...(!s.player.action ? { attackPressed: 'jab' as const } : {}) }, dt);
    if (s.worker.action) { delay = s.time - .1; break; }
  }
  return { kind: s.worker.action?.kind, delay };
}

test('difficulty profiles pin the behavior table and a fresh fight starts with empty memory', () => {
  const flick = { minRange: 520, maxRange: 950, cooldown: 3, approachSpeed: 540, engageRange: 320 };
  const band = { minGap: 320, maxGap: 600, closeMin: 320, closeMax: 600, retreatSpeed: 80 };
  // The named Animator's pacing contract, kept after the #902 calibration,
  // with the weighted offensive decision's data-driven weights (#931).
  const animatorWarmup = { cueReactionDelay: .26, responseSkipEvery: 3, neutralGap: .32, burstMax: 2, burstYield: .4, offense: { rangedSetup: 3, opening: 5, close: 6, stanceAnswer: 6, approach: 2, recencyPenalty: 2, recencyWindow: 3, approachTimeout: 2.0, feedback: { history: 5, guardAfter: 3, guardStep: 0.5, hitAfter: 2, hitBonus: 1.25, whiffAfter: 3, whiffStep: 0.25 } } };
  const animatorStreet = { cueReactionDelay: .15, responseSkipEvery: 5, neutralGap: .2, burstMax: 3, burstYield: .25, offense: { rangedSetup: 3, opening: 5, close: 6, stanceAnswer: 6, approach: 2, recencyPenalty: 2, recencyWindow: 3, approachTimeout: 2.0, feedback: { history: 5, guardAfter: 2, guardStep: 0.5, hitAfter: 2, hitBonus: 1.25, whiffAfter: 2, whiffStep: 0.25 } } };
  assert.deepEqual(difficultyProfiles.warmup, { decideEvery: .24, mistakeEvery: 3, punishAfter: 2, jabPatience: 4, actDelay: [1.2, 1.2, 1.2], counterDelay: .65, approachSpeed: 0, damageScale: .65, passivePoseWaiting: true, dogSummon: { turn: .6, runSpeed: 600 }, shot: { aimHold: 0.25, recover: 2.5, afterDog: 0.6 }, dirtFlick: { ...flick, throwEvery: 4, confirmObservations: 2 }, thrust: { ...band, pressure: 1.2, recoverAfter: 2, retreat: 1.44, cooldown: 3.6 }, hitMemory: { repeatHits: 3, window: .3 }, dash: { closeGap: 260, clamp: 3, repeatBonus: 1 }, animator: animatorWarmup });
  assert.deepEqual(difficultyProfiles.street, { decideEvery: .10, mistakeEvery: 5, punishAfter: 1, jabPatience: 2, actDelay: [.32, .18, .65], counterDelay: .3, approachSpeed: 170, damageScale: 1, passivePoseWaiting: false, dirtFlick: { ...flick, throwEvery: 2, confirmObservations: 1 }, thrust: { ...band, pressure: .85, recoverAfter: 1, retreat: .4, cooldown: 2.2 }, hitMemory: { repeatHits: 2, window: .3 }, dash: { closeGap: 260, clamp: 2, repeatBonus: 1 }, animator: animatorStreet });
  for (const difficulty of ['warmup', 'street'] as const) {
    const s = createFight(difficulty);
    assert.equal(s.brain.timer, difficultyProfiles[difficulty].decideEvery);
    assert.equal(s.brain.jabStreak, 0); assert.equal(s.brain.recoverStreak, 0); assert.equal(s.brain.decisions, 0);
    assert.equal(s.brain.thrustCooldown, 0); assert.equal(s.brain.retreatMemory, 0); assert.equal(s.brain.observedRetreat, false);
    assert.deepEqual(s.brain.history, []); assert.equal(s.brain.prepared, null); assert.equal(s.brain.hitSeq, 0);
    assert.deepEqual(s.brain.dash, { clamp: 0, intent: false });
  }
});

test('guard answers come only from the previous observation: one decision interval after the attack is visible', () => {
  for (const [difficulty, firstDecision, secondDecision] of [['street', .10, .20], ['warmup', .24, .48]] as const) {
    const s = ready(difficulty);
    stepFight(s, { ...idleInput(), heavy: true }, dt);
    advance(s, firstDecision + .03);
    assert.equal(s.worker.blocking, false, `${difficulty}: the press itself must not be readable before the first decision`);
    until(s, () => s.worker.blocking);
    assert.ok(s.time >= secondDecision - 1e-9, `${difficulty}: guard needs the follow-up decision at ${secondDecision}s, got ${s.time.toFixed(3)}`);
  }
});

test('repeated observed jabs earn an in-range answer exactly at the profile patience, and the answer spends the memory', () => {
  for (const [difficulty, patience] of [['street', 2], ['warmup', 4]] as const) {
    const s = ready(difficulty, 400);
    s.brain.decisions = 4; s.brain.timer = 99;
    s.brain.jabStreak = patience - 1;
    advance(s, .3);
    assert.ok(!s.worker.action, `${difficulty}: one observation short of patience ${patience} must not answer`);
    s.brain.jabStreak = patience;
    stepFight(s, idleInput(), dt);
    assert.equal(workerKind(s), 'spin', `${difficulty}: spin is the only in-range answer at 400px`);
    assert.equal(s.brain.jabStreak, 0);
  }
});

test('a punish intent waits for repeated recovery observations: street at the first, warmup only at the second', () => {
  for (const [difficulty, notYet, atLast] of [['street', .15, .25], ['warmup', .55, 1.0]] as const) {
    const s = ready(difficulty, 330);
    s.brain.timer = difficultyProfiles[difficulty].decideEvery; s.brain.decisions = 0; s.aiWait = 99;
    // A whiffed spin keeps its recovery observable for .65s; nothing else observes it.
    s.player.action = { kind: 'spin', time: moves.spin.windup + moves.spin.active, connected: false };
    advance(s, notYet);
    assert.notEqual(s.brain.intent, 'punish', `${difficulty}: the first recovery observation alone must not punish yet`);
    advance(s, atLast - notYet);
    assert.equal(s.brain.intent, 'punish', `${difficulty}: repeated recovery observations must earn the punish intent`);
  }
});

test('the mistake cadence skips one guard deterministically on each level', () => {
  for (const [difficulty, every] of [['warmup', 3], ['street', 5]] as const) {
    const s = ready(difficulty, 360);
    s.brain.decisions = every - 2; s.brain.timer = difficultyProfiles[difficulty].decideEvery; s.aiWait = 99;
    s.player.action = { kind: 'long', time: 0, connected: false };
    advance(s, difficultyProfiles[difficulty].decideEvery * 2 + .05);
    assert.equal(s.brain.decisions, every);
    assert.equal(s.worker.blocking, false, `${difficulty}: decision ${every} must skip the guard`);
    s.player.action = { kind: 'long', time: 0, connected: false };
    s.brain.timer = difficultyProfiles[difficulty].decideEvery;
    advance(s, difficultyProfiles[difficulty].decideEvery * 2.5);
    assert.equal(s.worker.blocking, true, `${difficulty}: the next non-mistake decision must guard again`);
  }
});

test('the worker never chooses an action while stunned or airborne', () => {
  const s = ready('street', 250);
  s.brain.decisions = 99; s.brain.jabStreak = 99; s.brain.recoverStreak = 99; s.aiWait = 0;
  const stunned = structuredClone(s); stunned.worker.stun = 1.2;
  advance(stunned, 1);
  assert.equal(stunned.worker.action, null);
  const air = structuredClone(s); air.worker.y = 60; air.worker.vy = 100;
  for (let i = 0; i < Math.round(.15 / dt); i++) {
    stepFight(air, idleInput(), dt);
    if (air.worker.y > 0) assert.equal(air.worker.action, null);
  }
});

test('the jab answer is mirrored and follows the profile delay on both facings', () => {
  for (const [difficulty, latest] of [['street', 1.0], ['warmup', 3.0]] as const) {
    const answers = ([1, -1] as const).map(facing => jabScenario(difficulty, facing));
    for (const answer of answers) {
      assert.equal(answer.kind, 'spin');
      assert.ok(answer.delay > 0 && answer.delay < latest, `${difficulty}: answer at ${answer.delay.toFixed(2)}s, expected under ${latest}s`);
    }
    assert.equal(answers[0].delay, answers[1].delay);
  }
});

test('HP phases keep their own pauses on both levels', () => {
  const sMax = createFight().worker.maxHp;
  const cadence = (difficulty: Difficulty, hp: number) => {
    const s = ready(difficulty, 250);
    s.worker.hp = hp;
    s.brain.stage = hp <= s.worker.maxHp / 3 ? 3 : hp <= s.worker.maxHp * 2 / 3 ? 2 : 1;
    s.brain.decisions = 4; s.brain.timer = 99; s.aiWait = 0;
    stepFight(s, idleInput(), dt);
    return { stage: s.brain.stage, wait: Math.round(s.aiWait * 100) / 100, kind: s.worker.action?.kind };
  };
  assert.deepEqual(cadence('street', sMax), { stage: 1, wait: .32, kind: 'poke' });
  assert.deepEqual(cadence('street', Math.round(sMax * 2 / 3)), { stage: 2, wait: .18, kind: 'poke' });
  assert.deepEqual(cadence('street', Math.round(sMax / 3)), { stage: 3, wait: .65, kind: 'poke' });
  assert.deepEqual(cadence('warmup', sMax), { stage: 1, wait: 1.2, kind: 'poke' });
  assert.deepEqual(cadence('warmup', Math.round(sMax / 3)), { stage: 3, wait: 1.2, kind: 'poke' });
});

test('profile matrix on shared inputs: street answers jabs and punishes baits, warmup misses most of them', () => {
  const punish = (difficulty: Difficulty) => {
    const s = ready(difficulty, 300);
    let hits = 0;
    for (let i = 0; i < Math.round(6 / dt); i++) {
      stepFight(s, { ...idleInput(), ...(!s.player.action && s.player.stun <= 0 ? { attackPressed: 'overhand' as const } : {}) }, dt);
      hits += s.events.filter(e => e.type === 'hit' && e.target === 'player').length;
    }
    return { hits, hp: s.player.hp };
  };
  // Street still punishes the baits more than warmup; the walk A pose zones (#434)
  // let a well-timed overhand interrupt the approach one time sooner.
  assert.equal(punish('street').hits, 3);
  // Warmup still misses most baits; one of the two hits is the slower sliding thrust.
  assert.equal(punish('warmup').hits, 2);
  assert.equal(jabScenario('street', 1).delay < .5, true);
  assert.equal(jabScenario('warmup', 1).delay > 2, true);
  const passive = (difficulty: Difficulty) => {
    const s = ready(difficulty, 740);
    advance(s, 10);
    return s.player.hp;
  };
  // Measured AI damage over ten seconds against a passive dummy at spawn distance.
  assert.equal(passive('street'), 118);
  assert.equal(passive('warmup'), 172);
});

test('training snapshots carry the adaptation memory and files written before #53 load with empty streaks', () => {
  const s = ready('street', 300);
  s.brain.jabStreak = 3; s.brain.recoverStreak = 1;
  const options = { speed: 1 as const, hitboxes: false };
  const parsed = parseTrainingSnapshot(serializeTrainingSnapshot(s, options));
  assert.equal(parsed.state.brain.jabStreak, 3); assert.equal(parsed.state.brain.recoverStreak, 1);
  const file = JSON.parse(serializeTrainingSnapshot(s, options)) as { state: { brain: Record<string, unknown> } };
  delete file.state.brain.jabStreak; delete file.state.brain.recoverStreak;
  const legacy = parseTrainingSnapshot(JSON.stringify(file));
  assert.equal(legacy.state.brain.jabStreak, 0); assert.equal(legacy.state.brain.recoverStreak, 0);
  file.state.brain.jabStreak = 100;
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), /jabStreak/);
});

test('the same trace produces the same decisions on every run', () => {
  const trace = (difficulty: Difficulty) => {
    const s = ready(difficulty, 300);
    const begins: string[] = [];
    for (let i = 0; i < Math.round(5 / dt); i++) {
      stepFight(s, { ...idleInput(), ...(!s.player.action ? { attackPressed: 'jab' as const } : {}) }, dt);
      if (s.worker.action && !s.worker.action.time) begins.push(`${s.time.toFixed(2)}:${s.worker.action.kind}`);
    }
    return { begins, brain: { ...s.brain } };
  };
  for (const difficulty of ['warmup', 'street'] as const) {
    const first = trace(difficulty), second = trace(difficulty);
    assert.deepEqual(second, first, difficulty);
  }
});
