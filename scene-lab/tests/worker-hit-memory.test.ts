import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, idleInput, moves, pauseFight, resumeFight, sessionOf, stepFight, type Fight, type FightEvent, type Input } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { difficultyProfiles } from '../src/fight/difficulty.ts';
import { HIT_HISTORY_LIMIT, hitBaseCommand, inboundDirtThreat, recordOpponentHit, type HitLevel } from '../src/fight/hit-memory.ts';
import { stageFreePracticeMarks } from '../src/fight/training-controls.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError } from '../src/fight/snapshot.ts';
import type { Attack } from '../src/fight/moves.ts';
const dt = 1 / 120;
/** A street (unless said otherwise) training fight with a CPU worker on the issue's repro positions. */
function cpuFight(difficulty: 'street' | 'warmup' = 'street', mirror = false): Fight {
  const s = createFight(difficulty, true);
  s.phase = 'fighting'; s.training.dummy = 'cpu';
  s.worker.x = mirror ? 675 : 900; s.player.x = mirror ? 900 : 675;
  s.player.facing = mirror ? -1 : 1; s.worker.facing = mirror ? 1 : -1;
  s.aiWait = 0;
  return s;
}
/** A street training fight whose human p1 seat runs the worker: the issue's lowHigh probe (#410). */
function workerProbeFight(): Fight {
  const state = createFightState('street', true, { p1: 'worker', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
  state.phase = 'fighting'; state.training.dummy = 'cpu';
  state.player.x = 675; state.worker.x = 900; state.player.facing = 1; state.worker.facing = -1;
  state.aiWait = 0;
  new FightSession('street', true, state);
  return state;
}
/** One single-contact execution of a move: every call carries its own fresh execution id (#410). */
let execSeq = 0;
const hit = (s: Fight, kind: Attack, level: HitLevel, strike: number): void => { recordOpponentHit(s, kind, level, strike, ++execSeq); };
/** A direct lowHigh attack event: works from any seat, including the boxer's legacy snapshot probe. */
const injectedLowHigh = (): Partial<Input> => ({ events: [{ type: 'attack', kind: 'lowHigh' }] });
/** The real human worker profile command: held down plus the heavy press resolves to lowHigh. */
const workerLowHighPress = (): Partial<Input> => ({ down: true, heavy: true });
/** Freezes the brain on one guard stance: `low` picks the crouching or the standing block. Values stay inside the snapshot ranges. */
const forceGuard = (s: Fight, low: boolean): void => {
  s.brain.defendUntil = s.time + 6; s.brain.intent = 'guard'; s.brain.low = low;
  s.brain.counter = false; s.brain.response = null; s.brain.timer = 1e4; s.aiWait = 9e5;
};
/** Pins the probe marks so both lowHigh phases stay in reach after knockback. */
const pinProbe = (s: Fight): void => { s.player.x = 675; s.worker.x = 900; s.aiWait = 9e5; };
/** Advances until the first hit or block contact of the given attack, or times out. */
function untilContact(s: Fight, kind: string): { stepEvents: FightEvent[]; timedOut: boolean } {
  for (let i = 0; i < 400; i++) {
    stepFight(s, { ...idleInput() }, dt);
    const stepEvents: FightEvent[] = [...s.events];
    if (stepEvents.some(e => (e.type === 'hit' || e.type === 'block') && e.attack === kind)) return { stepEvents, timedOut: false };
  }
  return { stepEvents: [], timedOut: true };
}
function advance(s: Fight, seconds: number, input: Partial<Input> = {}): FightEvent[] {
  const collected: FightEvent[] = [];
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    stepFight(s, { ...idleInput(), ...input }, dt);
    collected.push(...s.events);
  }
  return collected;
}
/** One real crouchSweep press of the boxer: down + back + the kick button (the command path resolves the sweep). */
const sweepPress = (s: Fight): Partial<Input> => ({ down: true, left: s.player.facing === 1, right: s.player.facing === -1, leadKick: true });
const jabPress = (): Partial<Input> => ({ attackPressed: 'jab' });
/** One exact step with the given press: `attackPressed` has no edge detection, so the press must not ride a longer window. */
function stepPress(s: Fight, input: Partial<Input>): FightEvent[] {
  stepFight(s, { ...idleInput(), ...input }, dt);
  return [...s.events];
}
const melee = (events: FightEvent[], type: 'hit' | 'block' | 'break', attack?: string): number =>
  events.filter(e => e.type === type && (!attack || e.attack === attack)).length;
const clod = (events: FightEvent[], outcome: string): number => events.filter(e => e.type === 'projectile' && e.projectile?.outcome === outcome).length;
/** Fresh read of the prepared window: keeps assertions free of control-flow narrowing across mutations. */
const preparedOf = (s: Fight): Fight['brain']['prepared'] => s.brain.prepared;
/** A street training fight where the human seat is a worker too, so the press path can drive lowHigh (#411). */
function mirrorCpuFight(): Fight {
  const s = createFightState('street', true, { p1: 'worker', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
  new FightSession('street', true, s);
  s.phase = 'fighting'; s.training.dummy = 'cpu';
  s.worker.x = 900; s.player.x = 675;
  s.player.facing = 1; s.worker.facing = -1;
  s.aiWait = 0;
  return s;
}
/** One real worker heavy press with the down direction: the command path resolves lowHigh. */
const lowHighPress = (): Partial<Input> => ({ down: true, heavy: true });
/** A street training fight parked on the ranged marks: the frozen CPU worker stands `distance` away and never walks, attacks or throws back. */
function dirtFight(distance: number, mirror = false): Fight {
  const s = cpuFight('street', mirror);
  s.player.x = mirror ? s.worker.x + distance : s.worker.x - distance;
  s.brain.timer = 1e4; s.aiWait = 9e5;
  return s;
}
/** Arms the dirtFlick application the way a real clod contact records it: no execution id. */
const clodHit = (s: Fight): void => { recordOpponentHit(s, 'dirtFlick', combatData.projectile.dirtFlick.level, 0, null); };
/** Launches one real dirt throw and steps until the clod contacts something; that step's events. */
function throwUntilContact(s: Fight): { events: FightEvent[]; landed: boolean } {
  sessionOf(s).training.launchDirtFlick('player');
  for (let i = 0; i < 400; i++) {
    stepFight(s, { ...idleInput() }, dt);
    const stepEvents: FightEvent[] = [...s.events];
    if (stepEvents.some(e => e.type === 'projectile' && e.projectile?.phase === 'contact')) return { events: stepEvents, landed: true };
  }
  return { events: [], landed: false };
}

test('history keeps six cells, groups a move application, and displaces the oldest contact', () => {
  const s = cpuFight();
  for (let i = 0; i < 7; i++) hit(s, 'jab', 'mid', 0);
  assert.equal(s.brain.history.length, HIT_HISTORY_LIMIT);
  assert.deepEqual(s.brain.history.map(r => r.application), [2, 3, 4, 5, 6, 7]);
  assert.equal(s.brain.hitSeq, 7);
  assert.equal(s.brain.prepared?.kind, 'jab');
  // Two contacts of one lowHigh execution stay one application: a multi-contact move alone never reaches the street threshold.
  const single = cpuFight();
  recordOpponentHit(single, 'lowHigh', 'low', 0, 1);
  recordOpponentHit(single, 'lowHigh', 'overhead', 1, 1);
  assert.equal(single.brain.history.length, 2);
  assert.equal(preparedOf(single), null);
  // The same move executed again is a new execution: a new application, whatever phase lands.
  recordOpponentHit(single, 'lowHigh', 'low', 0, 2);
  assert.equal(preparedOf(single)?.kind, 'lowHigh');
  // A new application of a multi-contact move starts when its first contact lands again.
  const grouped = cpuFight();
  recordOpponentHit(grouped, 'lowHigh', 'low', 0, 3);
  recordOpponentHit(grouped, 'lowHigh', 'overhead', 1, 3);
  recordOpponentHit(grouped, 'lowHigh', 'low', 0, 4);
  assert.deepEqual(grouped.brain.history.map(r => r.application), [1, 1, 2]);
});

test('two separate lowHigh executions stay two applications when only the second phase of the second lands (#410)', () => {
  const s = cpuFight();
  // First execution: the low lands, the overhead misses.
  recordOpponentHit(s, 'lowHigh', 'low', 0, 1);
  assert.equal(preparedOf(s), null, 'one application stays below the street threshold');
  // Second execution: its blocked low records nothing, so the overhead is the first recorded
  // contact. A higher strike index of the previous cell must not merge the two executions.
  recordOpponentHit(s, 'lowHigh', 'overhead', 1, 2);
  assert.deepEqual(s.brain.history.map(r => [r.strike, r.application, r.exec]), [[0, 1, 1], [1, 2, 2]]);
  assert.equal(s.brain.hitSeq, 2);
  assert.equal(preparedOf(s)?.kind, 'lowHigh');
  assert.equal(preparedOf(s)?.level, 'overhead');
});

test('a projectile hit between the contacts of one execution keeps it one application (#410)', () => {
  const s = cpuFight();
  recordOpponentHit(s, 'lowHigh', 'low', 0, 1);
  // An independent clod lands while the lowHigh execution continues: its application is its own.
  recordOpponentHit(s, 'dirtFlick', combatData.projectile.dirtFlick.level, 0, null);
  recordOpponentHit(s, 'lowHigh', 'overhead', 1, 1);
  assert.deepEqual(s.brain.history.map(r => [r.kind, r.application]), [['lowHigh', 1], ['dirtFlick', 2], ['lowHigh', 1]]);
  assert.equal(preparedOf(s), null, 'one lowHigh and one clod application never reach the street threshold');
});

test('street confirms a repeat from two applications, warmup needs three', () => {
  const street = cpuFight('street');
  hit(street, 'crouchSweep', 'low', 0);
  assert.equal(preparedOf(street), null);
  hit(street, 'crouchSweep', 'low', 0);
  assert.equal(preparedOf(street)?.level, 'low');
  assert.ok(preparedOf(street)!.until > street.time);
  const warmup = cpuFight('warmup');
  for (let i = 0; i < 2; i++) hit(warmup, 'crouchSweep', 'low', 0);
  assert.equal(preparedOf(warmup), null);
  hit(warmup, 'crouchSweep', 'low', 0);
  assert.equal(preparedOf(warmup)?.kind, 'crouchSweep');
  assert.equal(difficultyProfiles.warmup.hitMemory.repeatHits, 3);
});

test('jab and cross share one base command; other techniques count separately', () => {
  assert.equal(hitBaseCommand('cross'), 'jab');
  const merged = cpuFight();
  hit(merged, 'jab', 'mid', 0);
  assert.equal(preparedOf(merged), null);
  hit(merged, 'cross', 'mid', 0);
  assert.equal(preparedOf(merged)?.kind, 'cross');
  const separate = cpuFight();
  const applications = (base: string): number =>
    new Set(separate.brain.history.filter(r => hitBaseCommand(r.kind) === base).map(r => r.application)).size;
  hit(separate, 'upper', 'overhead', 0);
  hit(separate, 'low', 'low', 0);
  hit(separate, 'upper', 'overhead', 0);
  assert.equal(preparedOf(separate)?.kind, 'upper');
  assert.equal(preparedOf(separate)?.level, 'overhead');
  assert.equal(applications('upper'), 2);
  assert.equal(applications('low'), 1);
});

test('alternating two techniques arms on each familiar repeat, and varied single hits never do', () => {
  const s = cpuFight();
  const seen: string[] = [];
  for (const [kind, level] of [['crouchSweep', 'low'], ['upper', 'overhead'], ['crouchSweep', 'low'], ['upper', 'overhead']] as const) {
    hit(s, kind, level, 0);
    seen.push(kind);
    const expected = seen.filter(k => k === kind).length >= difficultyProfiles.street.hitMemory.repeatHits ? kind : null;
    assert.equal(s.brain.prepared?.kind ?? null, expected, kind);
  }
  const varied = cpuFight();
  for (const [kind, level] of [['jab', 'mid'], ['heavy', 'mid'], ['low', 'low'], ['upper', 'overhead'], ['leadKick', 'mid'], ['rearKick', 'mid']] as const) {
    hit(varied, kind, level, 0);
    assert.equal(preparedOf(varied), null, kind);
  }
});

test('blocked and missed contacts record nothing, a real hit does', () => {
  const s = cpuFight();
  s.player.invulnerable = 999;
  // The forced post-hit guard keeps the worker blocking standing, so mid jabs are blocked.
  s.brain.defendUntil = s.time + 5; s.brain.intent = 'guard'; s.brain.low = false;
  const blocked = melee(stepPress(s, jabPress()), 'block', 'jab') + melee(advance(s, .4), 'block', 'jab');
  assert.ok(blocked > 0, 'the standing guard did not block the jab');
  assert.equal(s.brain.history.length, 0);
  // A jab from outside the reach touches nothing and records nothing.
  advance(s, .6);
  const near = s.player.x;
  s.player.x = s.worker.x - s.player.facing * 600;
  assert.equal(melee(stepPress(s, jabPress()), 'hit', 'jab') + melee(advance(s, .4), 'hit', 'jab'), 0);
  assert.equal(s.brain.history.length, 0);
  s.player.x = near;
  // Without the guard the same jab lands and joins the history.
  s.brain.defendUntil = 0;
  const landed = melee(stepPress(s, jabPress()), 'hit', 'jab') + melee(advance(s, .4), 'hit', 'jab');
  assert.equal(landed, 1);
  assert.equal(s.brain.history.at(-1)?.kind, 'jab');
});

test('a damaging clod joins the history with its combat-data level; a blocked clod does not', () => {
  const s = cpuFight();
  const tuning = combatData.projectile.dirtFlick;
  // The clod spawns ahead of the thrower and flies flat enough to meet the worker at this range.
  s.player.x = 250; s.worker.x = 900;
  sessionOf(s).training.launchDirtFlick('player');
  const first = advance(s, 1);
  assert.ok(clod(first, 'face') + clod(first, 'body') > 0, 'the clod did not reach the worker');
  assert.equal(s.brain.history.length, 1);
  assert.equal(s.brain.history.at(-1)?.kind, 'dirtFlick');
  assert.equal(s.brain.history.at(-1)?.level, tuning.level);
  assert.equal(preparedOf(s), null, 'one clod application stays below the street threshold');
  // The second clod is already inbound when its application confirms the repeat: the held
  // standing stance meets it, and a blocked clod records nothing. The brain first drops any
  // answer it stored while the worker was waiting out the first clod, so the prepared window
  // owns the step.
  sessionOf(s).training.launchDirtFlick('player');
  advance(s, .4);
  s.worker.action = null; s.brain.response = null; s.brain.waiting = 0; s.aiWait = 0;
  recordOpponentHit(s, 'dirtFlick', tuning.level, 0, null);
  assert.equal(preparedOf(s)?.kind, 'dirtFlick');
  const second = advance(s, 1);
  assert.ok(clod(second, 'blocked') > 0, 'the held stance did not block the inbound clod');
  assert.equal(s.brain.history.length, 2);
  assert.equal(preparedOf(s), null, 'the blocked contact ended the window');
});

test('the street lowHigh probe: two separate executions arm the prepared defense (#410)', () => {
  const s = workerProbeFight();
  // First execution: the held standing guard cannot block the low, so strike 0 lands;
  // the overhead after it never connects and records nothing.
  pinProbe(s); forceGuard(s, false);
  stepPress(s, workerLowHighPress());
  const first = untilContact(s, 'lowHigh');
  assert.ok(!first.timedOut, 'the first low strike never landed');
  assert.equal(first.stepEvents.filter(e => e.type === 'hit').length, 1, 'the first contact was not a clean low hit');
  assert.deepEqual(s.brain.history.map(r => [r.kind, r.strike, r.application]), [['lowHigh', 0, 1]]);
  assert.equal(preparedOf(s), null, 'one application stays below the street threshold');
  // The second phase is skipped: nothing else of the execution may join the memory.
  s.brain.counter = false; s.worker.invulnerable = 1;
  const skipped = untilContact(s, 'nothing-lands');
  assert.ok(skipped.timedOut, 'the invulnerable worker took a second contact of the same execution');
  assert.equal(s.brain.history.length, 1);
  s.worker.invulnerable = 0;
  assert.equal(s.worker.hp, 232);
  // Second execution: the forced crouching guard blocks the low and cannot block the
  // overhead, so only strike 1 lands — from a new execution, whatever the strike index says.
  pinProbe(s); forceGuard(s, true);
  stepPress(s, workerLowHighPress());
  const blocked = untilContact(s, 'lowHigh');
  assert.ok(!blocked.timedOut, 'the crouching guard never met the second low');
  assert.equal(blocked.stepEvents.filter(e => e.type === 'block').length, 1, 'the crouching guard did not block the low');
  assert.equal(s.brain.history.length, 1, 'a blocked contact recorded a cell');
  s.brain.counter = false;
  const second = untilContact(s, 'lowHigh');
  assert.ok(!second.timedOut, 'the overhead never landed');
  assert.equal(second.stepEvents.filter(e => e.type === 'hit').length, 1, 'the overhead did not pierce the crouching guard');
  assert.deepEqual(s.brain.history.map(r => [r.strike, r.level, r.application]), [[0, 'low', 1], [1, 'overhead', 2]]);
  const [firstExec, secondExec] = s.brain.history.map(r => r.exec);
  assert.notEqual(firstExec, secondExec, 'two executions shared one id');
  assert.notEqual(secondExec, null);
  // On the street the second application of the familiar move arms the prepared defense;
  // the held stance shows once the heavy reaction of the overhead lets the guard act again.
  assert.equal(preparedOf(s)?.kind, 'lowHigh');
  assert.equal(preparedOf(s)?.level, 'overhead');
  assert.equal(s.worker.hp, 215);
  advance(s, .6);
  assert.equal(preparedOf(s)?.kind, 'lowHigh', 'the window dropped while the worker was still in reach');
  assert.equal(s.worker.blocking, true);
  assert.equal(s.worker.crouch, false);
});

test('a moment carries the probe; the restored fight repeats with the same result (#410)', () => {
  // The legacy training fixture is the snapshot-supported seating: the probe lowHigh enters
  // through the same command path as any press, so the memory contract runs end to end.
  const s = cpuFight();
  pinProbe(s); forceGuard(s, false);
  stepPress(s, injectedLowHigh());
  const first = untilContact(s, 'lowHigh');
  assert.ok(!first.timedOut, 'the first low strike never landed');
  assert.deepEqual(s.brain.history.map(r => [r.strike, r.application]), [[0, 1]]);
  s.brain.counter = false; s.worker.invulnerable = 1;
  untilContact(s, 'nothing-lands');
  s.worker.invulnerable = 0;
  pinProbe(s); forceGuard(s, true);
  stepPress(s, injectedLowHigh());
  const blocked = untilContact(s, 'lowHigh');
  assert.ok(!blocked.timedOut, 'the crouching guard never met the second low');
  s.brain.counter = false;
  const second = untilContact(s, 'lowHigh');
  assert.ok(!second.timedOut, 'the overhead never landed');
  assert.deepEqual(s.brain.history.map(r => r.application), [1, 2]);
  assert.equal(preparedOf(s)?.kind, 'lowHigh');
  const carriedExecs = s.brain.history.map(r => r.exec ?? 0);
  // The moment serializes only between executions: run the lowHigh out and let the
  // armed window expire (it re-arms while the heavy reaction blocks the guard), then
  // the whole carried memory must survive the roundtrip.
  for (let i = 0; i < 400 && (s.player.action || preparedOf(s)); i++) stepFight(s, { ...idleInput() }, dt);
  assert.equal(s.player.action, null, 'the second execution never finished');
  assert.equal(preparedOf(s), null, 'the window did not expire on its own');
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })));
  assert.deepEqual(restored.brain.history, s.brain.history);
  assert.deepEqual(restored.brain.prepared, s.brain.prepared);
  assert.ok(restored.actionSeq >= Math.max(...carriedExecs), 'the restored counter runs behind the carried executions');
  // A repeat on the restored fight opens the next application under a fresh execution id.
  pinProbe(restored); forceGuard(restored, false);
  stepPress(restored, injectedLowHigh());
  const third = untilContact(restored, 'lowHigh');
  assert.ok(!third.timedOut, 'the restored fight never repeated the low');
  const last = restored.brain.history.at(-1);
  assert.deepEqual([last?.strike, last?.application], [0, 3]);
  assert.ok(last!.exec! > Math.max(...carriedExecs), 'the restored counter reissued a carried execution id');
  assert.equal(restored.brain.prepared?.level, 'low');
});
test('the sweep stalling probe breaks: the risen worker blocks a familiar sweep and survives', () => {
  for (const mirror of [false, true]) {
    const s = cpuFight('street', mirror);
    s.player.invulnerable = 999;
    let hits = 0, blocks = 0;
    for (let press = 0; press < 14 && blocks === 0; press++) {
      const first = advance(s, .1, sweepPress(s));
      const rest = advance(s, .62);
      hits += melee(first, 'hit', 'crouchSweep') + melee(rest, 'hit', 'crouchSweep');
      blocks += melee(first, 'block', 'crouchSweep') + melee(rest, 'block', 'crouchSweep')
        + melee(first, 'break', 'crouchSweep') + melee(rest, 'break', 'crouchSweep');
    }
    assert.ok(blocks >= 1, `no sweep was blocked in the probe (hits=${hits})`);
    assert.ok(s.worker.hp > 0, 'the worker was swept through without adaptation');
    assert.equal(s.player.hp, s.player.maxHp, 'the invulnerable probe boxer took damage');
  }
});

test('the prepared stance matches the level, drops on deadline and when the threat leaves', () => {
  const s = cpuFight();
  s.player.invulnerable = 999;
  hit(s, 'crouchSweep', 'low', 0);
  hit(s, 'crouchSweep', 'low', 0);
  advance(s, .05);
  assert.equal(s.worker.blocking, true);
  assert.equal(s.worker.crouch, true);
  assert.ok(preparedOf(s)!.until <= s.time + difficultyProfiles.street.hitMemory.window + dt);
  // In reach and unthreatened the stance holds only for the window: it drops after the deadline.
  advance(s, .4);
  assert.equal(preparedOf(s), null);
  assert.equal(s.worker.blocking, false);
  // A clean stage again: the worker back on the marks, free to act.
  s.worker.action = null; s.worker.reaction = null; s.worker.stun = 0;
  s.player.x = 675; s.worker.x = 900; s.aiWait = 0;
  // A fresh overhead repeat re-arms standing: the stance re-targets across contacts.
  hit(s, 'upper', 'overhead', 0);
  hit(s, 'upper', 'overhead', 0);
  advance(s, .05);
  assert.equal(s.worker.blocking, true);
  assert.equal(s.worker.crouch, false);
  // The threat stepping out of reach ends the window immediately.
  s.player.x = s.worker.x + s.player.facing * 700;
  advance(s, .05);
  assert.equal(preparedOf(s), null);
  assert.equal(s.worker.blocking, false);
});

test('a genuine whiff answers in close while the observed recovery is still unfinished (#412, #428)', () => {
  const s = cpuFight();
  s.worker.invulnerable = 999;
  hit(s, 'jab', 'mid', 0);
  hit(s, 'jab', 'mid', 0);
  assert.ok(preparedOf(s));
  // The poll observes the familiar jab contactless and recovering: the punish window arms
  // to that execution's own end and the close answer starts inside the unfinished recovery.
  s.player.action = { kind: 'jab', time: moves.jab.windup + moves.jab.active + .02, connected: false };
  s.brain.timer = .01;
  advance(s, .04);
  assert.equal(s.brain.observedAttack, 'jab');
  assert.equal(s.brain.observedOutcome, null);
  assert.equal(s.brain.recovering, true);
  assert.ok(s.brain.punishUntil > s.time, 'the poll did not arm the punish window');
  assert.equal(preparedOf(s), null, 'the genuine whiff did not hand the step to the counter');
  assert.ok(s.worker.action?.kind === 'shove' || s.worker.action?.kind === 'poke', 'no close answer after the whiff');
  assert.ok(s.player.action, 'the answer started only after the observed execution had ended');
  // The answer lands as a real contact on the boxer.
  const hp = s.player.hp;
  advance(s, .6);
  assert.ok(s.player.hp < hp, 'the worker made no counter contact after the whiff');
});

test('a next execution begun between polls never inherits the stale whiff punish (#428)', () => {
  for (const follow of ['jab', 'cross'] as const) {
    const s = cpuFight();
    s.player.invulnerable = 999; s.worker.invulnerable = 999;
    hit(s, 'jab', 'mid', 0);
    hit(s, 'jab', 'mid', 0);
    assert.ok(preparedOf(s));
    // The poll observes jab #1 contactless and recovering while the worker is still busy
    // with his own move: the punish window arms to that execution's own model-time end.
    s.player.action = { kind: 'jab', time: moves.jab.windup + moves.jab.active + .02, connected: false };
    s.worker.action = { kind: 'poke', time: moves.poke.windup + moves.poke.active + .04, connected: false };
    s.brain.timer = .01;
    advance(s, .04);
    assert.equal(s.brain.observedAttack, 'jab');
    assert.equal(s.brain.recovering, true);
    assert.equal(s.brain.observedOutcome, null);
    assert.ok(s.brain.punishUntil > s.time, 'the poll did not arm the punish window');
    assert.ok(preparedOf(s), 'the busy worker lost the armed window');
    // No poll may refresh the pair in the tail: acting on the stale observation is the point.
    s.brain.timer = 1e4;
    // Jab #1 runs out and the worker regains agency before the next execution begins;
    // then an independent jab or cross opens inside the same observation gap.
    for (let i = 0; i < 400 && (s.player.action || s.worker.action); i++) stepFight(s, { ...idleInput() }, dt);
    assert.equal(s.player.action, null, 'jab #1 never finished');
    assert.equal(s.worker.action, null, 'the worker never regained agency');
    assert.ok(s.brain.punishUntil <= s.time, 'the punish window outlived the observed execution');
    s.player.action = { kind: follow, time: .0083, connected: false };
    const guard = s.worker.guard;
    advance(s, .06);
    assert.equal(preparedOf(s)?.kind, 'jab', 'the stale whiff spent the prepared window');
    assert.equal(s.worker.action, null, 'the worker answered the stale whiff');
    assert.equal(s.worker.blocking, true, 'the held stance did not keep meeting the fresh threat');
    assert.equal(s.worker.guard, guard, 'the fresh windup reached the worker during the probe');
    // The next observation reads the new execution as a windup: still no punish, the stance holds.
    s.brain.timer = .01;
    advance(s, .04);
    assert.equal(s.brain.observedAttack, follow);
    assert.equal(s.brain.recovering, false, 'the fresh windup was read as a recovery');
    assert.equal(s.brain.punishUntil, 0, 'a windup observation must not arm the punish window');
    assert.equal(s.worker.action, null);
    // The fresh windup is met by the held stance or the escape dash (#447), never by a stale punish.
    assert.ok(s.worker.blocking || s.worker.dash, 'the worker answered neither with the stance nor with the escape');
    assert.equal(s.worker.guard, guard);
  }
});

test('the counter answers before the boundary and on the last live recovery step, never after the execution ends (#438)', () => {
  const end = moves.jab.windup + moves.jab.active + moves.jab.recovery; // .34
  // One situation from the issue repro: the memory is armed, one poll reads a contactless
  // recovering jab (progress 35/120 at step 1) and the busy worker regains agency at one of
  // the three boundary steps. The busy poke is injected past its own strike and both fighters
  // are invulnerable, so nothing contacts and both clocks stay in lockstep throughout.
  const boundary = (agencyStep: number): Fight => {
    const s = cpuFight();
    s.player.invulnerable = 999; s.worker.invulnerable = 999;
    s.player.x = s.worker.x - 315;
    hit(s, 'jab', 'mid', 0);
    hit(s, 'jab', 'mid', 0);
    assert.ok(preparedOf(s));
    s.player.action = { kind: 'jab', time: 34 * dt, connected: false };
    s.worker.action = { kind: 'poke', time: moves.poke.windup + moves.poke.active + moves.poke.recovery - agencyStep * dt + 1e-9, connected: false };
    s.brain.timer = 0;
    for (let i = 0; i < agencyStep; i++) stepFight(s, { ...idleInput() }, dt);
    return s;
  };
  // The step before the boundary: control at progress .325, two live steps remain.
  const before = boundary(5);
  assert.ok(Math.abs(before.player.action!.time - .325) < 1e-9, 'the agency step missed the issue progress');
  assert.equal(before.worker.action?.kind, 'poke', 'the worker did not answer the whiff before the boundary');
  assert.ok(before.worker.action!.time <= dt, 'the close answer was not a fresh poke');
  assert.equal(preparedOf(before), null, 'the answer did not spend the prepared window');
  // The last live recovery step: control at progress .333333, the whiff still unfinished —
  // the step the old deadline dropped (#438).
  const last = boundary(6);
  const remaining = end - last.player.action!.time;
  assert.ok(remaining > 0 && remaining <= dt + 1e-9, 'the answer did not start on the last live recovery step');
  assert.equal(last.worker.action?.kind, 'poke', 'the worker missed the last live recovery step');
  assert.ok(last.worker.action!.time <= dt, 'the close answer was not a fresh poke');
  assert.equal(preparedOf(last), null, 'the answer did not spend the prepared window');
  // The first step after that execution has ended: the window is kept and the old whiff
  // stays unanswered — also when a fresh jab or cross has already begun between polls.
  for (const follow of [null, 'jab', 'cross'] as const) {
    const s = boundary(7);
    assert.equal(s.player.action, null, 'the observed execution was not finished');
    assert.equal(s.worker.action, null, 'the worker answered the finished whiff');
    assert.equal(preparedOf(s)?.kind, 'jab', 'the past-end step consumed the prepared window');
    assert.equal(s.worker.blocking, true, 'the held stance did not keep meeting the threat');
    if (follow) {
      s.player.action = { kind: follow, time: .0083, connected: false };
      advance(s, .06);
      assert.equal(s.worker.action, null, `the worker punished the old whiff under ${follow}`);
      assert.equal(preparedOf(s)?.kind, 'jab', `the old whiff spent the window under ${follow}`);
      assert.equal(s.worker.blocking, true, `the stance did not meet ${follow}`);
      s.brain.timer = .01;
      advance(s, .04);
      assert.equal(s.brain.observedAttack, follow, `the poll did not refresh to ${follow}`);
      assert.equal(s.brain.recovering, false, `${follow} was read as a recovery`);
      assert.equal(s.brain.punishUntil, 0, `a windup observation armed the punish under ${follow}`);
      assert.equal(s.worker.action, null);
      assert.equal(s.worker.blocking, true);
    }
  }
});

test('the heavy window closes on its completion step despite the drifted accumulated clocks (#442)', () => {
  const end = moves.heavy.windup + moves.heavy.active + moves.heavy.recovery; // .65
  // The audited moment (#442): two confirmed heavy hits, the contactless recovering whiff
  // at progress 0.6000000000000003 300px away, the sim clock at 1.7583333333333295 and a
  // Worker busy with an old poke. The poll on the first step arms the deadline from the
  // drifted sums, so on the completion step it still sits 4e-14 ahead of s.time.
  const moment = (agencyStep: number): Fight => {
    const s = cpuFight();
    s.player.invulnerable = 999; s.worker.invulnerable = 999;
    s.player.x = 600; s.worker.x = 900;
    s.time = 1.7583333333333295;
    hit(s, 'heavy', 'mid', 0);
    hit(s, 'heavy', 'mid', 0);
    s.player.action = { kind: 'heavy', time: 0.6000000000000003, connected: false };
    s.worker.action = { kind: 'poke', time: moves.poke.windup + moves.poke.active + moves.poke.recovery - agencyStep * dt + 1e-9, connected: false };
    s.brain.timer = 0;
    return s;
  };
  // Five steps: the poll arms the drifted deadline on the first and the busy Worker keeps
  // the window while the whiff recovers towards its .65s end.
  const s = moment(6);
  for (let i = 0; i < 5; i++) stepFight(s, { ...idleInput() }, dt);
  assert.equal(s.brain.observedAttack, 'heavy', 'the poll missed the whiff');
  assert.equal(s.brain.observedOutcome, null, 'the whiff was not contactless');
  assert.equal(s.brain.recovering, true, 'the whiff was not read as recovering');
  assert.equal(s.worker.action?.kind, 'poke', 'the busy poke ran out early');
  assert.equal(preparedOf(s)?.kind, 'heavy', 'the busy steps lost the window');
  // The sixth step completes the whiff and frees the Worker on the same step: the single
  // action deadline closes exactly at completion, and the fight's own live-execution check
  // still closes the window — no fresh poke, the stance kept for the next observation.
  stepFight(s, { ...idleInput() }, dt);
  assert.equal(s.player.action, null, 'the whiff did not complete on the sixth step');
  assert.ok(s.brain.punishUntil <= s.time + 1e-12, 'the unified deadline outlived completion');
  assert.equal(s.worker.action, null, 'the Worker punished the completed whiff');
  assert.equal(preparedOf(s)?.kind, 'heavy', 'the completion step spent the prepared window');
  // A jab or cross begun on that same completion step is a fresh windup, never the stale
  // whiff: the window survives it too.
  for (const follow of ['jab', 'cross'] as const) {
    const f = moment(6);
    for (let i = 0; i < 5; i++) stepFight(f, { ...idleInput() }, dt);
    f.player.action = { kind: follow, time: .0083, connected: false };
    stepFight(f, { ...idleInput() }, dt);
    assert.equal(f.player.action?.kind, follow, `${follow} did not survive the step`);
    assert.equal(f.worker.action, null, `the Worker answered the stale whiff under ${follow}`);
    assert.equal(preparedOf(f)?.kind, 'heavy', `the completion step spent the window under ${follow}`);
    // One more step: the held stance still does not act on the old observation.
    stepFight(f, { ...idleInput() }, dt);
    assert.equal(f.worker.action, null, `the Worker acted on the stale whiff under ${follow} a step later`);
    assert.equal(preparedOf(f)?.kind, 'heavy', `the window did not hold under ${follow}`);
  }
  // One step earlier the whiff is still live at progress .641667 with under a tick of
  // life: the freed Worker answers there — the boundary the window must not lose (#438).
  const last = moment(5);
  for (let i = 0; i < 4; i++) stepFight(last, { ...idleInput() }, dt);
  assert.equal(last.worker.action?.kind, 'poke', 'the busy poke ran out early');
  stepFight(last, { ...idleInput() }, dt);
  assert.ok(last.player.action, 'the whiff did not stay live into the agency step');
  const remaining = end - last.player.action!.time;
  assert.ok(remaining > 0 && remaining <= dt + 1e-9, 'the answer did not start on the last live recovery step');
  assert.equal(last.worker.action?.kind, 'poke', 'the Worker missed the last live recovery step');
  assert.ok(last.worker.action!.time <= dt, 'the close answer was not a fresh poke');
  assert.equal(preparedOf(last), null, 'the answer did not spend the prepared window');
});

test('a fresh heavy begun on the completion step of the old one never spends the prepared defense (#446)', () => {
  const end = moves.heavy.windup + moves.heavy.active + moves.heavy.recovery; // .65
  // The audited moment of #442 and #446: two confirmed heavy hits, the contactless recovering
  // whiff at progress 0.6000000000000003 300px away, the sim clock at 1.7583333333333295 and a
  // Worker busy with an old poke. The poll on the first step arms the drifted deadline, so on the
  // completion step it still sits ahead of the clock.
  const moment = (agencyStep: number): Fight => {
    const s = cpuFight();
    s.player.invulnerable = 999; s.worker.invulnerable = 999;
    s.player.x = 600; s.worker.x = 900;
    s.time = 1.7583333333333295;
    hit(s, 'heavy', 'mid', 0);
    hit(s, 'heavy', 'mid', 0);
    s.player.action = { kind: 'heavy', time: 0.6000000000000003, connected: false };
    s.worker.action = { kind: 'poke', time: moves.poke.windup + moves.poke.active + moves.poke.recovery - agencyStep * dt + 1e-9, connected: false };
    s.brain.timer = 0;
    return s;
  };
  /** Five idle steps: the poll arms the window and names the observed execution; the Worker stays busy. */
  const armed = (agencyStep = 6): Fight => {
    const s = moment(agencyStep);
    for (let i = 0; i < 5; i++) stepFight(s, { ...idleInput() }, dt);
    assert.equal(s.brain.observedAttack, 'heavy', 'the poll missed the whiff');
    assert.equal(s.brain.observedOutcome, null, 'the whiff was not contactless');
    assert.equal(s.brain.recovering, true, 'the whiff was not read as recovering');
    assert.ok(s.brain.punishUntil > s.time, 'the poll did not arm the punish window');
    assert.equal(preparedOf(s)?.kind, 'heavy', 'the busy steps lost the window');
    return s;
  };
  // The issue's repro: a real heavy press on the very step the old heavy completes. The fresh
  // execution starts at time zero on that step, so the base-command check of #442 still reads it
  // as the old execution — the identity of the observed whiff must decide instead.
  const s = armed();
  const observed = s.brain.observedExec;
  assert.ok(observed !== null, 'the observation did not name the execution it saw');
  assert.equal(s.player.action?.exec, observed, 'the observed id is not the live whiff');
  stepFight(s, { ...idleInput(), heavy: true }, dt);
  assert.equal(s.player.action?.kind, 'heavy', 'the fresh heavy did not start on the completion step');
  assert.equal(s.player.action!.time, 0, 'the fresh heavy did not start at time zero');
  assert.notEqual(s.player.action!.exec, observed, 'the fresh heavy reused the observed execution id');
  assert.ok(s.brain.punishUntil <= s.time + 1e-12, 'the unified deadline outlived the old execution');
  assert.equal(s.worker.action, null, 'the Worker answered the stale whiff under the fresh heavy');
  assert.equal(preparedOf(s)?.kind, 'heavy', 'the completion step spent the prepared defense');
  // The next observation reads the fresh windup: the held stance keeps meeting it, no punish.
  stepFight(s, { ...idleInput() }, dt);
  assert.equal(s.worker.action, null, 'the Worker answered a step later');
  assert.equal(preparedOf(s)?.kind, 'heavy', 'the window did not hold under the fresh heavy');
  // A different move begun on that same completion step is a fresh execution too.
  for (const follow of ['jab', 'cross'] as const) {
    const f = armed();
    stepFight(f, { ...idleInput(), attackPressed: follow }, dt);
    assert.equal(f.player.action?.kind, follow, `${follow} did not start on the completion step`);
    assert.notEqual(f.player.action!.exec, f.brain.observedExec, `${follow} reused the observed execution id`);
    assert.equal(f.worker.action, null, `the Worker answered the stale whiff under ${follow}`);
    assert.equal(preparedOf(f)?.kind, 'heavy', `the completion step spent the window under ${follow}`);
  }
  // One step earlier the original execution is still live and the freed Worker still punishes it:
  // identity must not cost the boundary of #438.
  const last = moment(5);
  for (let i = 0; i < 4; i++) stepFight(last, { ...idleInput() }, dt);
  assert.equal(last.worker.action?.kind, 'poke', 'the busy poke ran out early');
  stepFight(last, { ...idleInput() }, dt);
  assert.ok(last.player.action, 'the whiff did not stay live into the agency step');
  const remaining = end - last.player.action!.time;
  assert.ok(remaining > 0 && remaining <= dt + 1e-9, 'the answer did not start on the last live recovery step');
  assert.equal(last.worker.action?.kind, 'poke', 'the Worker missed the last live recovery step');
  assert.ok(last.worker.action!.time <= dt, 'the close answer was not a fresh poke');
  assert.equal(preparedOf(last), null, 'the answer did not spend the prepared window');
});

test('an imported 5s heavy at 0.6s still answers on the last live recovery step when the deadline has drifted behind the clock (#769)', () => {
  const end = moves.heavy.windup + moves.heavy.active + moves.heavy.recovery; // .65
  // The audited moment (#769): fight time 5s, the Boxer at x=600, the Worker at x=900,
  // two confirmed heavies, a contactless heavy at 0.6s, the brain due on the first tick
  // and an old poke that frees the Worker on `agencyStep`. Imported under current rules.
  const imported = (agencyStep: number): Fight => {
    const s = cpuFight();
    s.player.x = 600; s.worker.x = 900;
    s.time = 5;
    hit(s, 'heavy', 'mid', 0);
    hit(s, 'heavy', 'mid', 0);
    s.player.action = { kind: 'heavy', time: 0.6, connected: false };
    s.worker.action = { kind: 'poke', time: moves.poke.windup + moves.poke.active + moves.poke.recovery - agencyStep * dt + 1e-9, connected: false };
    s.brain.timer = 0;
    return restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })));
  };
  // The step before the boundary: the original heavy is still live and the Worker is still busy.
  const before = imported(6);
  for (let i = 0; i < 5; i++) stepFight(before, { ...idleInput() }, dt);
  assert.equal(before.player.action?.kind, 'heavy', 'the heavy did not survive the steps before the boundary');
  assert.ok(before.player.action!.time < end, 'the heavy ended before the boundary step');
  assert.equal(before.player.action!.exec, before.brain.observedExec, 'the live heavy is not the observed execution');
  assert.equal(before.worker.action?.kind, 'poke', 'the busy poke ran out early');
  assert.ok(before.worker.action!.time > dt, 'the busy poke was replaced before the boundary');
  assert.equal(preparedOf(before)?.kind, 'heavy', 'the busy steps lost the window');
  // Step six frees the Worker while the original heavy is still live below its .65s end.
  // The accumulated deadline is already behind the clock; it must not veto the poke.
  stepFight(before, { ...idleInput() }, dt);
  assert.equal(before.player.action?.kind, 'heavy', 'the original heavy was cleaned up on step six');
  assert.equal(before.player.action!.exec, before.brain.observedExec, 'step six is no longer the observed execution');
  assert.ok(before.player.action!.time < end, 'step six is not inside the live recovery');
  assert.equal(before.player.action!.time, 0.6499999999999998, 'the heavy clock missed the reported live time');
  assert.ok(before.brain.punishUntil - before.time < 0, 'the fixture lost the deadline drift behind the clock');
  assert.equal(before.worker.action?.kind, 'poke', 'the Worker missed the last live recovery step');
  assert.ok(before.worker.action!.time <= dt, 'the close answer was not a fresh poke');
  assert.equal(preparedOf(before), null, 'the answer did not spend the prepared window');
  // The cleanup step clears that heavy. The freed Worker keeps the defense and does not answer.
  const cleanup = imported(7);
  for (let i = 0; i < 6; i++) stepFight(cleanup, { ...idleInput() }, dt);
  assert.equal(cleanup.worker.action?.kind, 'poke', 'the busy poke ran out before cleanup');
  assert.equal(preparedOf(cleanup)?.kind, 'heavy', 'the busy steps lost the window before cleanup');
  stepFight(cleanup, { ...idleInput() }, dt);
  assert.equal(cleanup.player.action, null, 'the heavy did not clear on the cleanup step');
  assert.equal(cleanup.worker.action, null, 'the Worker answered the cleaned-up whiff');
  assert.equal(preparedOf(cleanup)?.kind, 'heavy', 'the cleanup step spent the prepared window');
  // A fresh heavy, jab or cross begun on that cleanup step is not the observed whiff.
  for (const follow of ['heavy', 'jab', 'cross'] as const) {
    const f = imported(7);
    for (let i = 0; i < 6; i++) stepFight(f, { ...idleInput() }, dt);
    stepFight(f, { ...idleInput(), ...(follow === 'heavy' ? { heavy: true } : { attackPressed: follow }) }, dt);
    assert.equal(f.player.action?.kind, follow, `${follow} did not start on the cleanup step`);
    assert.notEqual(f.player.action!.exec, f.brain.observedExec, `${follow} reused the observed execution id`);
    assert.equal(f.worker.action, null, `the Worker answered the stale whiff under ${follow}`);
    assert.equal(preparedOf(f)?.kind, 'heavy', `the cleanup step spent the window under ${follow}`);
  }
});

test('an imported moment derives the counter from the observed execution and refuses a lower one (#773)', () => {
  const time = 1.7583333333333295;
  // The audited moment: Boxer and Worker 300px apart, two confirmed heavies (ids 1 and 2),
  // a contactless heavy (id 3) at 0.6000000000000003s, a poke (id 4) that ends on the sixth
  // step, and an armed heavy observation of execution 5. The brain is not due, and the
  // punish deadline sits 0.06s ahead of the fight clock.
  const s = cpuFight();
  s.player.x = 600; s.worker.x = 900;
  s.time = time;
  recordOpponentHit(s, 'heavy', 'mid', 0, 1);
  recordOpponentHit(s, 'heavy', 'mid', 0, 2);
  s.player.action = { kind: 'heavy', time: 0.6000000000000003, connected: false, exec: 3 };
  s.worker.action = { kind: 'poke', time: moves.poke.windup + moves.poke.active + moves.poke.recovery - 6 * dt + 1e-9, connected: false, exec: 4 };
  s.brain.timer = 0.2;
  s.brain.punishUntil = time + 0.06;
  s.brain.observedAttack = 'heavy';
  s.brain.observedOutcome = null;
  s.brain.observedExec = 5;
  s.brain.recovering = true;
  assert.equal(preparedOf(s)?.kind, 'heavy', 'two confirmed heavies did not arm the defense');
  const base = JSON.parse(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false }));
  const file = (actionSeq: number | undefined): string => {
    const draft = structuredClone(base);
    if (actionSeq === undefined) delete draft.state.actionSeq;
    else draft.state.actionSeq = actionSeq;
    return JSON.stringify(draft);
  };
  const pressHeavy = (fight: Fight): void => {
    for (let i = 0; i < 5; i++) stepFight(fight, { ...idleInput() }, dt);
    stepFight(fight, { ...idleInput(), heavy: true }, dt);
  };
  // A missing counter follows the observed id, so the fresh heavy is a different execution
  // and the Worker keeps the prepared defense instead of answering.
  const omitted = restoreTrainingSnapshot(parseTrainingSnapshot(file(undefined)));
  assert.ok(omitted.actionSeq >= 5, 'a missing counter stayed behind the observed execution');
  assert.equal(omitted.brain.observedExec, 5);
  pressHeavy(omitted);
  assert.equal(omitted.player.action?.kind, 'heavy', 'the fresh heavy did not start');
  assert.equal(omitted.player.action!.time, 0, 'the fresh heavy did not start at time zero');
  assert.notEqual(omitted.player.action!.exec, omitted.brain.observedExec, 'the fresh heavy reused the observed execution id');
  assert.equal(omitted.worker.action, null, 'the Worker started a poke on the reused observation');
  assert.equal(preparedOf(omitted)?.kind, 'heavy', 'the completion step spent the prepared defense');
  // An explicit counter below the observed id is refused before anything is applied.
  const active = cpuFight();
  active.time = 3; active.player.x = 400;
  const intact = { time: active.time, x: active.player.x, seq: active.actionSeq, prepared: active.brain.prepared };
  let message = '';
  try { parseTrainingSnapshot(file(4)); } catch (error) { message = (error as Error).message; }
  assert.match(message, /actionSeq/, 'a counter of 4 was accepted');
  assert.deepEqual({ time: active.time, x: active.player.x, seq: active.actionSeq, prepared: active.brain.prepared }, intact);
  // The same file with the counter at the observed id imports and keeps that behavior.
  const retry = restoreTrainingSnapshot(parseTrainingSnapshot(file(5)));
  assert.equal(retry.actionSeq, 5);
  pressHeavy(retry);
  assert.equal(retry.player.action?.kind, 'heavy');
  assert.equal(retry.player.action!.time, 0);
  assert.equal(retry.player.action!.exec, 6, 'the counter of 5 did not issue the next id');
  assert.notEqual(retry.player.action!.exec, retry.brain.observedExec);
  assert.equal(retry.worker.action, null, 'the valid retry started a poke');
  assert.equal(preparedOf(retry)?.kind, 'heavy', 'the valid retry spent the prepared defense');
});

test('every started execution carries its own id, contact or no contact (#446)', () => {
  const s = cpuFight();
  s.player.invulnerable = 999; s.worker.invulnerable = 999;
  s.player.x = 300; s.worker.x = 900; s.aiWait = 9e5; s.brain.timer = 1e4;
  // A whiff from far outside the reach: the execution never makes contact, yet it is one identity.
  stepPress(s, { heavy: true });
  const first = s.player.action;
  assert.equal(first?.kind, 'heavy');
  assert.ok(first!.exec !== undefined && first!.exec > 0, 'a contactless execution got no id');
  assert.equal(s.actionSeq, first!.exec, 'the counter does not follow the issued id');
  assert.equal(s.brain.history.length, 0, 'a whiff must not join the hit history');
  for (let i = 0; i < 400 && s.player.action; i++) stepFight(s, { ...idleInput() }, dt);
  // The next execution gets the next id, whatever it is.
  stepPress(s, { heavy: true });
  const second = s.player.action;
  assert.equal(second?.kind, 'heavy');
  assert.equal(second!.exec, first!.exec! + 1, 'the second execution reused an id');
  // A hand-authored execution is named before the step observes it, so the window can still answer it.
  const authored = cpuFight();
  authored.player.action = { kind: 'heavy', time: .2, connected: false };
  stepFight(authored, { ...idleInput() }, dt);
  assert.ok(authored.player.action!.exec !== undefined, 'a hand-authored execution stayed anonymous');
  assert.equal(authored.actionSeq, authored.player.action!.exec);
});

test('the issue probe: recovery of a connected familiar strike keeps the window (#412)', () => {
  const s = cpuFight();
  s.player.invulnerable = 999;
  hit(s, 'lowHigh', 'low', 0);
  hit(s, 'lowHigh', 'overhead', 1);
  assert.equal(preparedOf(s)?.kind, 'lowHigh');
  // The issue's model probe: the previous observation carries the familiar lowHigh already
  // recovering, and the action shows a connected hit — the execution that just re-armed
  // the window. A real observation step must read that outcome and keep the stance.
  s.player.action = { kind: 'lowHigh', time: moves.lowHigh.windup + moves.lowHigh.active + .05, connected: true, contacts: [0, 1], result: 'hit' };
  s.brain.timer = .01;
  advance(s, .12);
  assert.equal(s.brain.observedAttack, 'lowHigh');
  assert.equal(s.brain.recovering, true);
  assert.equal(s.brain.observedOutcome, 'hit');
  assert.equal(preparedOf(s)?.kind, 'lowHigh', 'a connected strike must not spend the window on the miss branch');
  assert.equal(s.worker.action, null, 'no miss punish may start against a connected strike');
  assert.equal(s.worker.blocking, true);
});

test('recovery of a blocked familiar strike keeps the window too (#412)', () => {
  const s = cpuFight();
  s.player.invulnerable = 999;
  hit(s, 'jab', 'mid', 0);
  hit(s, 'jab', 'mid', 0);
  assert.ok(preparedOf(s));
  // The observed execution is recovering after a blocked contact: the miss branch must
  // leave the window alone; only a contactless recovery counts as a whiff.
  s.player.action = { kind: 'jab', time: moves.jab.windup + moves.jab.active + .05, connected: true, contacts: [0], result: 'block' };
  s.brain.timer = .01;
  advance(s, .12);
  assert.equal(s.brain.observedAttack, 'jab');
  assert.equal(s.brain.recovering, true);
  assert.equal(s.brain.observedOutcome, 'block');
  assert.equal(preparedOf(s)?.kind, 'jab', 'a blocked strike must not spend the window on the miss branch');
  assert.equal(s.worker.action, null);
  assert.equal(s.worker.blocking, true);
});

test('a familiar strike blocked by the held stance still earns the regular block counter (#412)', () => {
  const s = cpuFight();
  hit(s, 'jab', 'mid', 0);
  hit(s, 'jab', 'mid', 0);
  advance(s, .05);
  assert.ok(preparedOf(s), 'the window did not arm');
  assert.equal(s.worker.blocking, true, 'the held stance must meet the jab');
  stepPress(s, jabPress());
  const contact = untilContact(s, 'jab');
  assert.ok(!contact.timedOut, 'the jab never met the stance');
  assert.equal(melee(contact.stepEvents, 'block', 'jab') + melee(contact.stepEvents, 'break', 'jab'), 1, 'the held stance did not block the jab');
  assert.equal(preparedOf(s), null, 'the first contact ends the window');
  assert.equal(s.brain.counter, true, 'the block did not earn the regular counter');
  const hp = s.player.hp;
  advance(s, .8);
  assert.equal(s.worker.action?.kind, 'poke', 'the regular block counter did not answer');
  assert.ok(s.player.hp < hp, 'the counter made no contact at working distance');
});

test('a stale observation of a connected execution never punishes from old data (#412)', () => {
  const s = cpuFight();
  s.player.invulnerable = 999;
  hit(s, 'jab', 'mid', 0);
  hit(s, 'jab', 'mid', 0);
  assert.ok(preparedOf(s));
  // The previous observation carries a finished, connected execution while the live
  // action is already gone: the punish may only start from a fresh contactless pair.
  s.brain.observedAttack = 'jab'; s.brain.recovering = true; s.brain.observedOutcome = 'hit';
  advance(s, .04);
  assert.equal(preparedOf(s)?.kind, 'jab', 'the stale connected observation spent the window');
  assert.equal(s.worker.action, null);
  advance(s, .12);
  assert.equal(s.brain.observedAttack, null, 'the live action was gone and the pair had to refresh');
  assert.equal(preparedOf(s)?.kind, 'jab', 'the window must hold in reach after the refresh');
  assert.equal(s.worker.action, null);
  assert.equal(s.worker.blocking, true);
});

test('a genuine whiff at mid distance still hands the answer to the thrust (#412)', () => {
  const s = cpuFight();
  hit(s, 'lowHigh', 'overhead', 1);
  hit(s, 'lowHigh', 'overhead', 1);
  assert.ok(preparedOf(s));
  s.player.x = 450;
  s.player.action = { kind: 'lowHigh', time: moves.lowHigh.windup + moves.lowHigh.active + .05, connected: false };
  s.brain.timer = .01;
  advance(s, .12);
  assert.equal(s.brain.observedAttack, 'lowHigh');
  assert.equal(s.brain.observedOutcome, null);
  assert.equal(preparedOf(s), null, 'the contactless recovery must end the window');
  assert.ok(s.worker.action?.kind === 'thrust' || s.brain.response === 'thrust', 'the mid-distance whiff did not store the thrust answer');
  const hp = s.player.hp;
  advance(s, 1);
  assert.ok(s.player.hp < hp, 'the thrust counter made no contact');
});

test('pause preserves the memory, a fresh fight and the practice resets clear it', () => {
  const s = cpuFight();
  hit(s, 'crouchSweep', 'low', 0);
  hit(s, 'crouchSweep', 'low', 0);
  const cells = s.brain.history.length;
  pauseFight(s);
  assert.equal(s.brain.history.length, cells);
  assert.ok(preparedOf(s));
  resumeFight(s);
  assert.equal(s.brain.history.length, cells);
  assert.ok(s.brain.prepared);
  // The mark reset of a training exchange starts the AI memory over.
  sessionOf(s).training.stageExchange(230);
  assert.equal(s.brain.history.length, 0);
  assert.equal(preparedOf(s), null);
  assert.equal(s.brain.hitSeq, 0);
  // Free practice marks and a new fight do the same.
  hit(s, 'jab', 'mid', 0);
  hit(s, 'jab', 'mid', 0);
  stageFreePracticeMarks(s, false);
  assert.equal(s.brain.history.length, 0);
  assert.equal(preparedOf(s), null);
  assert.equal(createFight('street', true).brain.history.length, 0);
});

test('a moment carries the memory; restores of one file never share it', () => {
  const s = cpuFight();
  hit(s, 'crouchSweep', 'low', 0);
  hit(s, 'crouchSweep', 'low', 0);
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })));
  assert.deepEqual(restored.brain.history, s.brain.history);
  assert.deepEqual(restored.brain.prepared, s.brain.prepared);
  assert.equal(restored.brain.hitSeq, s.brain.hitSeq);
  const second = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })));
  hit(restored, 'jab', 'mid', 0);
  assert.equal(restored.brain.history.length, s.brain.history.length + 1);
  assert.equal(second.brain.history.length, s.brain.history.length);
  assert.notEqual(second.brain.prepared, null);
});

test('an armed whiff-punish deadline rides the moment; older files load it disarmed (#428)', () => {
  const s = cpuFight();
  s.worker.invulnerable = 5;
  hit(s, 'jab', 'mid', 0);
  hit(s, 'jab', 'mid', 0);
  // The poll observes the jab contactless and recovering: the deadline is live state.
  s.player.action = { kind: 'jab', time: moves.jab.windup + moves.jab.active + .02, connected: false };
  s.brain.timer = .01;
  advance(s, .03);
  assert.ok(s.brain.punishUntil > s.time, 'the poll did not arm the punish window');
  const text = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(text));
  assert.equal(restored.brain.punishUntil, s.brain.punishUntil);
  // A file written before #428 carries no deadline and loads disarmed.
  const legacy = JSON.parse(text);
  delete (legacy.state.brain as Partial<typeof legacy.state.brain>).punishUntil;
  const carried = restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify(legacy)));
  assert.equal(carried.brain.punishUntil, 0);
});

test('import validates the volume and content of the history', () => {
  const s = cpuFight();
  hit(s, 'jab', 'mid', 0);
  hit(s, 'jab', 'mid', 0);
  const base = JSON.parse(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false }));
  const rejected = (mutate: (draft: typeof base) => void): boolean => {
    const draft = structuredClone(base);
    mutate(draft);
    try { parseTrainingSnapshot(JSON.stringify(draft)); return false; } catch (e) { return e instanceof SnapshotError; }
  };
  assert.equal(rejected(d => { d.state.brain.history = Array.from({ length: 7 }, (_, i) => ({ ...d.state.brain.history[0]!, application: i + 1 })); }), true, 'seven cells must be rejected');
  assert.equal(rejected(d => { d.state.brain.history[0]!.kind = 'nope'; }), true, 'an unknown kind must be rejected');
  assert.equal(rejected(d => { d.state.brain.history[0]!.level = 'sideways'; }), true, 'an unknown level must be rejected');
  assert.equal(rejected(d => { d.state.brain.history[0]!.application = 0; }), true, 'application 0 must be rejected');
  assert.equal(rejected(d => { d.state.brain.hitSeq = 1; }), true, 'an application beyond the seq must be rejected');
  assert.equal(rejected(d => { d.state.brain.history[0]!.exec = 0; }), true, 'a zero execution id must be rejected');
  assert.equal(rejected(d => { d.state.actionSeq = 0; }), true, 'a counter behind a carried execution must be rejected');
  assert.equal(rejected(d => { d.state.brain.prepared = { kind: 'nope', level: 'low', until: 1 }; }), true, 'a prepared defense of an unknown kind must be rejected');
  assert.equal(rejected(d => { d.state.brain.prepared = { kind: 'jab', level: 'low', until: 'soon' }; }), true, 'a non-numeric deadline must be rejected');
  assert.equal(rejected(d => { d.state.brain.observedOutcome = 'miss'; }), true, 'an unknown observed outcome must be rejected');
  assert.equal(rejected(d => { d.state.brain.punishUntil = 'soon'; }), true, 'a non-numeric punish deadline must be rejected');
  // A moment written before the memory carries no fields and loads with an empty history;
  // the execution counter of a pre-#410 moment derives from whatever the file still carries.
  const old = structuredClone(base);
  delete (old.state.brain as Partial<typeof old.state.brain>).history;
  delete (old.state.brain as Partial<typeof old.state.brain>).prepared;
  delete (old.state.brain as Partial<typeof old.state.brain>).hitSeq;
  delete (old.state.brain as Partial<typeof old.state.brain>).observedOutcome;
  delete (old.state.brain as Partial<typeof old.state.brain>).punishUntil;
  delete (old.state as Partial<typeof old.state>).actionSeq;
  const parsed = restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify(old)));
  assert.equal(parsed.brain.history.length, 0);
  assert.equal(parsed.brain.prepared, null);
  assert.equal(parsed.brain.hitSeq, 0);
  assert.equal(parsed.brain.observedOutcome, null);
  assert.equal(parsed.brain.punishUntil, 0);
  assert.equal(parsed.actionSeq, 0);
  // A file written before #410 keeps its records without execution ids and still loads.
  const legacyCells = structuredClone(base);
  delete (legacyCells.state as Partial<typeof legacyCells.state>).actionSeq;
  for (const cell of legacyCells.state.brain.history) delete (cell as Partial<typeof cell>).exec;
  const carried = parseTrainingSnapshot(JSON.stringify(legacyCells));
  assert.deepEqual(carried.state.brain.history.map(r => r.exec), [null, null]);
  assert.equal(carried.state.actionSeq, 0);
});

test('a human seat p2 and non-CPU dummies keep their contract without the memory', () => {
  const human = createFightState('street', true, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'human' } });
  human.phase = 'fighting';
  new FightSession('street', true, human);
  human.worker.x = 900; human.player.x = 800; human.player.facing = 1; human.worker.facing = -1;
  advance(human, .3, jabPress());
  assert.equal(human.brain.history.length, 0);
  const dummy = cpuFight();
  dummy.training.dummy = 'guard';
  advance(dummy, .3, jabPress());
  assert.equal(dummy.brain.history.length, 0);
  assert.equal(preparedOf(dummy), null);
});

test('the held low stance really blocks the next sweep inside the window', () => {
  const s = cpuFight();
  s.player.invulnerable = 999;
  hit(s, 'crouchSweep', 'low', 0);
  hit(s, 'crouchSweep', 'low', 0);
  assert.ok(preparedOf(s), 'two applications arm the window');
  const windup = advance(s, .02, sweepPress(s));
  const active = advance(s, moves.crouchSweep.windup + .1);
  assert.equal(melee(windup, 'hit', 'crouchSweep') + melee(active, 'hit', 'crouchSweep'), 0);
  assert.ok(melee(windup, 'block', 'crouchSweep') + melee(active, 'block', 'crouchSweep') > 0, 'the held stance did not block the sweep');
});

test('the visible low phase of a familiar lowHigh refines the standing answer and really blocks the low', () => {
  const s = mirrorCpuFight();
  s.player.invulnerable = 999;
  // Two upper applications arm the window on the standing stance.
  hit(s, 'lowHigh', 'overhead', 1);
  hit(s, 'lowHigh', 'overhead', 1);
  assert.equal(preparedOf(s)?.level, 'overhead');
  advance(s, .05);
  assert.equal(s.worker.blocking, true);
  assert.equal(s.worker.crouch, false, 'the past upper hits must hold the standing stance');
  // The next execution shows the low windup: the stance reaches the crouch before the low contact.
  const windup = advance(s, .1, lowHighPress());
  const active = advance(s, .4);
  const blocked = melee(windup, 'block', 'lowHigh') + melee(active, 'block', 'lowHigh');
  const taken = melee(windup, 'hit', 'lowHigh') + melee(active, 'hit', 'lowHigh');
  assert.equal(taken, 0, 'the visible low phase did not refine the stance in time');
  assert.ok(blocked > 0, 'the refined stance did not really block the low strike');
  assert.equal(s.worker.hp, s.worker.maxHp, 'a blocked low strike must not cost HP');
  assert.equal(s.worker.guard, 100 - (8 + 13), 'the block consumes the guard');
  assert.equal(preparedOf(s), null, 'the first contact ends the window');
});

test('the low-seeded stance keeps blocking the low phase of the next execution', () => {
  const s = mirrorCpuFight();
  s.player.invulnerable = 999;
  hit(s, 'lowHigh', 'low', 0);
  hit(s, 'lowHigh', 'low', 0);
  assert.equal(preparedOf(s)?.level, 'low');
  advance(s, .05);
  assert.equal(s.worker.crouch, true);
  const windup = advance(s, .1, lowHighPress());
  const active = advance(s, .4);
  assert.equal(melee(windup, 'hit', 'lowHigh') + melee(active, 'hit', 'lowHigh'), 0);
  assert.ok(melee(windup, 'block', 'lowHigh') + melee(active, 'block', 'lowHigh') > 0, 'the low stance did not block the low strike');
  assert.equal(s.worker.hp, s.worker.maxHp);
});

test('the visible upper phase stands the low answer up and really blocks the upper', () => {
  const s = cpuFight();
  s.player.invulnerable = 999;
  hit(s, 'lowHigh', 'low', 0);
  hit(s, 'lowHigh', 'low', 0);
  advance(s, .05);
  assert.equal(s.worker.blocking, true);
  assert.equal(s.worker.crouch, true, 'the past low hits must hold the crouch');
  // A live execution already past the settled low strike: only the upper windup is visible.
  s.player.action = { kind: 'lowHigh', time: .64, connected: false };
  advance(s, .06);
  assert.equal(s.worker.crouch, false, 'the visible upper windup did not stand the stance up');
  const upper = advance(s, .35);
  assert.equal(melee(upper, 'hit', 'lowHigh'), 0);
  assert.ok(melee(upper, 'block', 'lowHigh') > 0, 'the standing stance did not really block the upper strike');
  assert.equal(s.worker.hp, s.worker.maxHp, 'a blocked upper strike must not cost HP');
  assert.equal(s.worker.guard, 100 - (17 + 13), 'the upper block consumes the guard');
});

test('a level change with too little time to observe still beats the prepared stance', () => {
  const s = cpuFight();
  s.player.invulnerable = 999;
  hit(s, 'lowHigh', 'low', 0);
  hit(s, 'lowHigh', 'low', 0);
  advance(s, .05);
  // The upper becomes active within the same observation gap: no decision sees the windup in time.
  s.player.action = { kind: 'lowHigh', time: .8, connected: false };
  advance(s, .01);
  assert.equal(s.worker.crouch, true, 'the stance must hold the last known level while nothing new is observed');
  const upper = advance(s, .03);
  assert.ok(melee(upper, 'hit', 'lowHigh') > 0, 'the unobservable level change must beat the stance');
  assert.equal(s.worker.hp, s.worker.maxHp - 17);
});

test('the issue probe: two real clods teach, the third visible windup keeps the defense (#413)', () => {
  for (const mirror of [false, true]) for (const distance of [540, 570]) {
    const s = dirtFight(distance, mirror);
    // Two real throws at the marks: each releases, flies and lands on the unprepared worker.
    const first = throwUntilContact(s);
    assert.ok(first.landed, `the first clod never reached the worker (mirror=${mirror} distance=${distance})`);
    assert.ok(clod(first.events, 'body') > 0, 'the first contact was not a body hit');
    assert.equal(s.brain.history.length, 1);
    assert.equal(preparedOf(s), null, 'one clod application stays below the street threshold');
    const second = throwUntilContact(s);
    assert.ok(second.landed, 'the second clod never reached the worker');
    assert.equal(s.brain.history.length, 2);
    assert.equal(preparedOf(s)?.kind, 'dirtFlick', 'the repeat did not arm the prepared defense');
    assert.equal(preparedOf(s)?.level, combatData.projectile.dirtFlick.level);
    assert.equal(s.worker.hp, s.worker.maxHp - 8, 'the two hits must be the only damage so far');
    // The third throw opens with a visible windup: the armed defense must survive it,
    // the release and the whole flight, and really meet the clod.
    sessionOf(s).training.launchDirtFlick('player');
    let windupHeld = false, flightHeld = false;
    let stepEvents: FightEvent[] = [], landed = false;
    for (let i = 0; i < 400; i++) {
      stepFight(s, { ...idleInput() }, dt);
      stepEvents = [...s.events];
      if (s.dirtFlick.pending.player) windupHeld ||= preparedOf(s)?.kind === 'dirtFlick' && s.worker.blocking && !s.worker.crouch;
      else if (s.dirtFlick.active.some(clod => clod.owner === 'player')) flightHeld ||= preparedOf(s)?.kind === 'dirtFlick' && s.worker.blocking && !s.worker.crouch;
      if (stepEvents.some(e => e.type === 'projectile' && e.projectile?.phase === 'contact')) { landed = true; break; }
    }
    assert.ok(landed, 'the third clod never flew');
    assert.ok(windupHeld, `the visible windup did not keep the defense (mirror=${mirror} distance=${distance})`);
    assert.ok(flightHeld, `the flying clod did not keep the defense (mirror=${mirror} distance=${distance})`);
    assert.ok(clod(stepEvents, 'blocked') > 0, 'the held stance did not block the third clod');
    assert.equal(s.worker.hp, s.worker.maxHp - 8, 'the third clod was not defended');
    assert.equal(s.worker.guard, 100 - (combatData.projectile.dirtFlick.damage + 13), 'the held block did not consume the guard');
    assert.equal(s.brain.history.length, 2, 'a blocked clod recorded a cell');
    assert.equal(preparedOf(s), null, 'the first contact ends the window');
  }
});

test('a live threat carries the window past its deadline, the empty sky closes it (#413)', () => {
  const s = dirtFight(540);
  clodHit(s); clodHit(s);
  // The third throw starts at once, so its clod is already inbound when the armed
  // deadline (.3 from the arming hit) runs out mid-flight.
  sessionOf(s).training.launchDirtFlick('player');
  advance(s, .35);
  assert.ok(s.dirtFlick.active.some(clod => clod.owner === 'player'), 'the clod did not release');
  assert.ok(preparedOf(s), 'the flying clod did not carry the window past its deadline');
  assert.equal(s.worker.blocking, true);
  // The same deadline closes the window once nothing is inbound anymore.
  advance(s, 1.5);
  assert.equal(preparedOf(s), null);
  assert.equal(s.worker.blocking, false);
});

test('a cancelled windup closes the window within its bound (#413)', () => {
  const s = dirtFight(540);
  clodHit(s); clodHit(s);
  sessionOf(s).training.launchDirtFlick('player');
  advance(s, .1);
  assert.ok(s.dirtFlick.pending.player, 'the windup never opened');
  assert.equal(preparedOf(s)?.kind, 'dirtFlick');
  assert.equal(s.worker.blocking, true);
  // A counter-hit interrupts the thrower: the release window dies with him, no clod ever appears.
  Object.assign(s.player, { reaction: 'light', stun: .3, action: null });
  advance(s, .05);
  assert.equal(s.dirtFlick.pending.player, null, 'the interrupted windup survived');
  advance(s, .4);
  assert.equal(preparedOf(s), null, 'the cancelled threat must not hold the window');
  assert.equal(s.worker.blocking, false);
});

test('a clod flying past the Worker ends the held window without contact (#413)', () => {
  const s = dirtFight(540);
  clodHit(s); clodHit(s);
  assert.equal(preparedOf(s)?.kind, 'dirtFlick');
  // The invulnerable worker lets the clod sail through and past him.
  s.worker.invulnerable = 999;
  sessionOf(s).training.launchDirtFlick('player');
  advance(s, .3);
  assert.equal(preparedOf(s)?.kind, 'dirtFlick', 'the window dropped while the clod was still inbound');
  assert.equal(s.worker.blocking, true);
  let passed = false;
  for (let i = 0; i < 300; i++) {
    stepFight(s, { ...idleInput() }, dt);
    const clods = s.dirtFlick.active.filter(clod => clod.owner === 'player');
    if (clods.length && clods.every(clod => clod.facing * (s.worker.x - clod.x) <= 0)) { passed = true; break; }
  }
  assert.ok(passed, 'the clod never passed the worker');
  advance(s, .05);
  assert.equal(preparedOf(s), null, 'the passing clod must not keep the window');
  assert.equal(s.worker.blocking, false);
  assert.equal(s.brain.history.length, 2, 'a passing clod recorded a cell');
});

test('the ranged threat reads direction, ownership and arena bounds (#413)', () => {
  const s = dirtFight(540);
  const tuning = combatData.projectile.dirtFlick;
  assert.equal(inboundDirtThreat(s), false, 'an empty sky is no threat');
  // An approaching player clod is the threat; the same clod past the Worker, flying away, beyond the arena or thrown by the Worker is none.
  s.dirtFlick.active.push({ id: 1, owner: 'player', facing: 1, x: s.worker.x - 200, y: 500, vx: tuning.forwardSpeed, vy: 0, age: 0 });
  assert.equal(inboundDirtThreat(s), true, 'an approaching clod must threaten');
  s.dirtFlick.active[0]!.x = s.worker.x + 200;
  assert.equal(inboundDirtThreat(s), false, 'a clod flying away must not threaten');
  s.dirtFlick.active[0]!.x = combatData.arena.maxX + tuning.radius + 1;
  assert.equal(inboundDirtThreat(s), false, 'a clod beyond the arena must not threaten');
  s.dirtFlick.active[0]!.owner = 'worker'; s.dirtFlick.active[0]!.x = s.worker.x - 200;
  assert.equal(inboundDirtThreat(s), false, 'a clod thrown by the Worker must not threaten him');
  s.dirtFlick.active.length = 0;
  // The visible windup threatens only while the release would fly toward the Worker.
  s.dirtFlick.pending.player = { owner: 'player', remaining: tuning.startup };
  assert.equal(inboundDirtThreat(s), true, 'a windup toward the Worker must threaten');
  s.player.facing = -1;
  assert.equal(inboundDirtThreat(s), false, 'a windup turned away must not threaten');
  s.player.facing = 1; s.player.x = combatData.arena.maxX - 100; s.worker.x = combatData.arena.maxX - 400;
  assert.equal(inboundDirtThreat(s), false, 'a windup facing the wall must not threaten');
  s.player.facing = -1;
  assert.equal(inboundDirtThreat(s), true, 'the same windup toward the Worker threatens');
  s.dirtFlick.pending.player = null;
  s.dirtFlick.pending.worker = { owner: 'worker', remaining: tuning.startup };
  assert.equal(inboundDirtThreat(s), false, 'the Worker own windup threatens nobody');
  s.dirtFlick.pending.worker = null;
  // With nothing inbound the armed window still ends at its finite deadline.
  clodHit(s); clodHit(s);
  assert.ok(preparedOf(s));
  advance(s, difficultyProfiles.street.hitMemory.window + 2 * dt);
  assert.equal(preparedOf(s), null, 'the bounded window did not expire on the empty sky');
});

test('a flying clod stays the threat under a new opposite windup and its cancellation (#427)', () => {
  for (const mirror of [false, true]) {
    const s = dirtFight(540, mirror);
    const tuning = combatData.projectile.dirtFlick;
    const toward = Math.sign(s.worker.x - s.player.x) as 1 | -1;
    const away: 1 | -1 = toward === 1 ? -1 : 1;
    s.dirtFlick.active.push({ id: 1, owner: 'player', facing: toward, x: s.worker.x - toward * 200, y: 500, vx: toward * tuning.forwardSpeed, vy: 0, age: 0 });
    assert.equal(inboundDirtThreat(s), true, 'an approaching clod must threaten');
    // The new windup turned away from the Worker must not hide the already flying clod.
    s.player.facing = away;
    s.dirtFlick.pending.player = { owner: 'player', remaining: tuning.startup };
    assert.equal(inboundDirtThreat(s), true, `the new opposite windup must not reset the flying clod (mirror=${mirror})`);
    // Cancelling that windup changes nothing about the live clod either.
    s.dirtFlick.pending.player = null;
    assert.equal(inboundDirtThreat(s), true, 'the cancelled windup must not reset the flying clod');
    // Once the clod passes the Worker, the turned-away windup alone is no threat.
    s.dirtFlick.active[0]!.x = s.worker.x + toward * 200;
    s.dirtFlick.pending.player = { owner: 'player', remaining: tuning.startup };
    assert.equal(inboundDirtThreat(s), false, `a clod past the Worker under a turned-away windup is no threat (mirror=${mirror})`);
    // The same windup toward the Worker threatens again.
    s.player.facing = toward;
    assert.equal(inboundDirtThreat(s), true, 'the windup toward the Worker threatens again');
  }
});

test('a new opposite windup holds the prepared defense and really blocks the flying clod (#427)', () => {
  for (const mirror of [false, true]) {
    const s = dirtFight(540, mirror);
    const tuning = combatData.projectile.dirtFlick;
    const toward = Math.sign(s.worker.x - s.player.x) as 1 | -1;
    const away: 1 | -1 = toward === 1 ? -1 : 1;
    clodHit(s); clodHit(s);
    assert.equal(preparedOf(s)?.kind, 'dirtFlick');
    // The third throw releases; mid-flight the player turns away and opens a new windup.
    sessionOf(s).training.launchDirtFlick('player');
    advance(s, tuning.startup + dt);
    assert.ok(s.dirtFlick.active.some(c => c.owner === 'player'), 'the clod did not release');
    assert.equal(s.dirtFlick.pending.player, null);
    s.player.facing = away;
    // A long-held windup: it stays visible through the whole flight without releasing.
    s.dirtFlick.pending.player = { owner: 'player', remaining: 99 };
    assert.equal(inboundDirtThreat(s), true, 'the flying clod must stay the threat under the new opposite windup');
    let held = false, contact: FightEvent[] = [];
    for (let i = 0; i < 400; i++) {
      stepFight(s, { ...idleInput() }, dt);
      if (s.dirtFlick.pending.player && s.dirtFlick.active.some(c => c.owner === 'player'))
        held ||= preparedOf(s)?.kind === 'dirtFlick' && s.worker.blocking && !s.worker.crouch;
      const stepEvents: FightEvent[] = [...s.events];
      if (stepEvents.some(e => e.type === 'projectile' && e.projectile?.phase === 'contact')) { contact = stepEvents; break; }
    }
    assert.ok(held, `the opposite windup dropped the prepared defense (mirror=${mirror})`);
    assert.ok(clod(contact, 'blocked') > 0, `the held stance did not really block the flying clod (mirror=${mirror})`);
    assert.equal(s.worker.hp, s.worker.maxHp, 'the blocked clod must not cost HP');
    assert.equal(s.worker.guard, 100 - (tuning.damage + 13), 'the held block did not consume the guard');
    assert.equal(preparedOf(s), null, 'the first contact ends the window');
  }
});

test('a depleted guard still breaks on the held stance: the regular penetration (#413)', () => {
  const s = dirtFight(540);
  clodHit(s); clodHit(s);
  // The throw starts at once, so the armed stance really meets the clod.
  s.worker.guard = 16;
  const first = throwUntilContact(s);
  assert.ok(clod(first.events, 'blocked') > 0, 'the held stance did not meet the clod');
  assert.equal(s.worker.guard, 0, 'the block did not consume the last guard');
  assert.ok(s.worker.stun >= .79, 'the standard guard-break stun is missing');
  assert.equal(s.worker.hp, s.worker.maxHp, 'a defended clod must not cost HP');
  assert.equal(preparedOf(s), null, 'the contact ended the window');
  // The next clod meets the open worker: the standard hit lands through the broken guard.
  const second = throwUntilContact(s);
  assert.ok(clod(second.events, 'face') + clod(second.events, 'body') > 0, 'the open worker did not take the clod');
  assert.ok(s.worker.hp < s.worker.maxHp, 'the open worker lost no HP to the clod');
});

test('a contactless recovery of the observed throw never reads as a whiff while the clod flies (#413)', () => {
  const s = dirtFight(540);
  clodHit(s); clodHit(s);
  sessionOf(s).training.launchDirtFlick('player');
  advance(s, .3);
  assert.ok(s.dirtFlick.active.some(clod => clod.owner === 'player'), 'the clod did not release');
  // The observation pair carries the familiar dirtFlick execution already recovering, contactless —
  // its clod is still inbound, so this is not the melee whiff of #412.
  s.player.action = { kind: 'dirtFlick', time: moves.dirtFlick.windup + moves.dirtFlick.active + .05, connected: false };
  s.brain.observedAttack = 'dirtFlick'; s.brain.recovering = true; s.brain.observedOutcome = null;
  s.brain.timer = .01;
  advance(s, .05);
  assert.equal(s.brain.observedAttack, 'dirtFlick');
  assert.equal(s.brain.recovering, true);
  assert.equal(preparedOf(s)?.kind, 'dirtFlick', 'the flying clod was spent on the whiff branch');
  assert.equal(s.worker.blocking, true);
});
