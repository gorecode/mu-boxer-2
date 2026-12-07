import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, idleInput, moves, pauseFight, resumeFight, sessionOf, stepFight, type Fight, type FightEvent, type Input } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { difficultyProfiles } from '../src/fight/difficulty.ts';
import { HIT_HISTORY_LIMIT, hitBaseCommand, recordOpponentHit } from '../src/fight/hit-memory.ts';
import { stageFreePracticeMarks } from '../src/fight/training-controls.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError } from '../src/fight/snapshot.ts';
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

test('history keeps six cells, groups a move application, and displaces the oldest contact', () => {
  const s = cpuFight();
  for (let i = 0; i < 7; i++) recordOpponentHit(s, 'jab', 'mid', 0);
  assert.equal(s.brain.history.length, HIT_HISTORY_LIMIT);
  assert.deepEqual(s.brain.history.map(r => r.application), [2, 3, 4, 5, 6, 7]);
  assert.equal(s.brain.hitSeq, 7);
  assert.equal(s.brain.prepared?.kind, 'jab');
  // Two contacts of one lowHigh execution stay one application: a multi-contact move alone never reaches the street threshold.
  const single = cpuFight();
  recordOpponentHit(single, 'lowHigh', 'low', 0);
  recordOpponentHit(single, 'lowHigh', 'mid', 1);
  assert.equal(single.brain.history.length, 2);
  assert.equal(preparedOf(single), null);
  // The same move executed twice is recognized on the street by the second application.
  recordOpponentHit(single, 'lowHigh', 'low', 0);
  assert.equal(preparedOf(single)?.kind, 'lowHigh');
  // A new application of a multi-contact move starts when its first contact lands again.
  const grouped = cpuFight();
  recordOpponentHit(grouped, 'lowHigh', 'low', 0);
  recordOpponentHit(grouped, 'lowHigh', 'mid', 1);
  recordOpponentHit(grouped, 'lowHigh', 'low', 0);
  assert.deepEqual(grouped.brain.history.map(r => r.application), [1, 1, 2]);
});

test('street confirms a repeat from two applications, warmup needs three', () => {
  const street = cpuFight('street');
  recordOpponentHit(street, 'crouchSweep', 'low', 0);
  assert.equal(preparedOf(street), null);
  recordOpponentHit(street, 'crouchSweep', 'low', 0);
  assert.equal(preparedOf(street)?.level, 'low');
  assert.ok(preparedOf(street)!.until > street.time);
  const warmup = cpuFight('warmup');
  for (let i = 0; i < 2; i++) recordOpponentHit(warmup, 'crouchSweep', 'low', 0);
  assert.equal(preparedOf(warmup), null);
  recordOpponentHit(warmup, 'crouchSweep', 'low', 0);
  assert.equal(preparedOf(warmup)?.kind, 'crouchSweep');
  assert.equal(difficultyProfiles.warmup.hitMemory.repeatHits, 3);
});

test('jab and cross share one base command; other techniques count separately', () => {
  assert.equal(hitBaseCommand('cross'), 'jab');
  const merged = cpuFight();
  recordOpponentHit(merged, 'jab', 'mid', 0);
  assert.equal(preparedOf(merged), null);
  recordOpponentHit(merged, 'cross', 'mid', 0);
  assert.equal(preparedOf(merged)?.kind, 'cross');
  const separate = cpuFight();
  const applications = (base: string): number =>
    new Set(separate.brain.history.filter(r => hitBaseCommand(r.kind) === base).map(r => r.application)).size;
  recordOpponentHit(separate, 'upper', 'overhead', 0);
  recordOpponentHit(separate, 'low', 'low', 0);
  recordOpponentHit(separate, 'upper', 'overhead', 0);
  assert.equal(preparedOf(separate)?.kind, 'upper');
  assert.equal(preparedOf(separate)?.level, 'overhead');
  assert.equal(applications('upper'), 2);
  assert.equal(applications('low'), 1);
});

test('alternating two techniques arms on each familiar repeat, and varied single hits never do', () => {
  const s = cpuFight();
  const seen: string[] = [];
  for (const [kind, level] of [['crouchSweep', 'low'], ['upper', 'overhead'], ['crouchSweep', 'low'], ['upper', 'overhead']] as const) {
    recordOpponentHit(s, kind, level, 0);
    seen.push(kind);
    const expected = seen.filter(k => k === kind).length >= difficultyProfiles.street.hitMemory.repeatHits ? kind : null;
    assert.equal(s.brain.prepared?.kind ?? null, expected, kind);
  }
  const varied = cpuFight();
  for (const [kind, level] of [['jab', 'mid'], ['heavy', 'mid'], ['low', 'low'], ['upper', 'overhead'], ['leadKick', 'mid'], ['rearKick', 'mid']] as const) {
    recordOpponentHit(varied, kind, level, 0);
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
  recordOpponentHit(s, 'dirtFlick', tuning.level, 0);
  assert.equal(preparedOf(s)?.kind, 'dirtFlick');
  const second = advance(s, 1);
  assert.ok(clod(second, 'blocked') > 0, 'the held stance did not block the inbound clod');
  assert.equal(s.brain.history.length, 2);
  assert.equal(preparedOf(s), null, 'the blocked contact ended the window');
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
  recordOpponentHit(s, 'crouchSweep', 'low', 0);
  recordOpponentHit(s, 'crouchSweep', 'low', 0);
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
  recordOpponentHit(s, 'upper', 'overhead', 0);
  recordOpponentHit(s, 'upper', 'overhead', 0);
  advance(s, .05);
  assert.equal(s.worker.blocking, true);
  assert.equal(s.worker.crouch, false);
  // The threat stepping out of reach ends the window immediately.
  s.player.x = s.worker.x + s.player.facing * 700;
  advance(s, .05);
  assert.equal(preparedOf(s), null);
  assert.equal(s.worker.blocking, false);
});

test('an observed whiff of the familiar move ends the window and answers in close', () => {
  const s = cpuFight();
  recordOpponentHit(s, 'jab', 'mid', 0);
  recordOpponentHit(s, 'jab', 'mid', 0);
  assert.ok(preparedOf(s));
  // The previous observation carries the familiar jab already recovering: it missed.
  s.brain.observedAttack = 'jab'; s.brain.recovering = true;
  advance(s, .05);
  assert.equal(preparedOf(s), null);
  assert.ok(s.worker.action?.kind === 'shove' || s.worker.action?.kind === 'poke', 'no close answer after the whiff');
  // The answer lands as a real contact on the boxer.
  const hp = s.player.hp;
  advance(s, .6);
  assert.ok(s.player.hp < hp, 'the worker made no counter contact after the whiff');
});

test('pause preserves the memory, a fresh fight and the practice resets clear it', () => {
  const s = cpuFight();
  recordOpponentHit(s, 'crouchSweep', 'low', 0);
  recordOpponentHit(s, 'crouchSweep', 'low', 0);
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
  recordOpponentHit(s, 'jab', 'mid', 0);
  recordOpponentHit(s, 'jab', 'mid', 0);
  stageFreePracticeMarks(s, false);
  assert.equal(s.brain.history.length, 0);
  assert.equal(preparedOf(s), null);
  assert.equal(createFight('street', true).brain.history.length, 0);
});

test('a moment carries the memory; restores of one file never share it', () => {
  const s = cpuFight();
  recordOpponentHit(s, 'crouchSweep', 'low', 0);
  recordOpponentHit(s, 'crouchSweep', 'low', 0);
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })));
  assert.deepEqual(restored.brain.history, s.brain.history);
  assert.deepEqual(restored.brain.prepared, s.brain.prepared);
  assert.equal(restored.brain.hitSeq, s.brain.hitSeq);
  const second = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })));
  recordOpponentHit(restored, 'jab', 'mid', 0);
  assert.equal(restored.brain.history.length, s.brain.history.length + 1);
  assert.equal(second.brain.history.length, s.brain.history.length);
  assert.notEqual(second.brain.prepared, null);
});

test('import validates the volume and content of the history', () => {
  const s = cpuFight();
  recordOpponentHit(s, 'jab', 'mid', 0);
  recordOpponentHit(s, 'jab', 'mid', 0);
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
  assert.equal(rejected(d => { d.state.brain.prepared = { kind: 'nope', level: 'low', until: 1 }; }), true, 'a prepared defense of an unknown kind must be rejected');
  assert.equal(rejected(d => { d.state.brain.prepared = { kind: 'jab', level: 'low', until: 'soon' }; }), true, 'a non-numeric deadline must be rejected');
  // A moment written before the memory carries no fields and loads with an empty history.
  const old = structuredClone(base);
  delete (old.state.brain as Partial<typeof old.state.brain>).history;
  delete (old.state.brain as Partial<typeof old.state.brain>).prepared;
  delete (old.state.brain as Partial<typeof old.state.brain>).hitSeq;
  const parsed = restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify(old)));
  assert.equal(parsed.brain.history.length, 0);
  assert.equal(parsed.brain.prepared, null);
  assert.equal(parsed.brain.hitSeq, 0);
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
  recordOpponentHit(s, 'crouchSweep', 'low', 0);
  recordOpponentHit(s, 'crouchSweep', 'low', 0);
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
  recordOpponentHit(s, 'lowHigh', 'overhead', 1);
  recordOpponentHit(s, 'lowHigh', 'overhead', 1);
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
  recordOpponentHit(s, 'lowHigh', 'low', 0);
  recordOpponentHit(s, 'lowHigh', 'low', 0);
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
  recordOpponentHit(s, 'lowHigh', 'low', 0);
  recordOpponentHit(s, 'lowHigh', 'low', 0);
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
  recordOpponentHit(s, 'lowHigh', 'low', 0);
  recordOpponentHit(s, 'lowHigh', 'low', 0);
  advance(s, .05);
  // The upper becomes active within the same observation gap: no decision sees the windup in time.
  s.player.action = { kind: 'lowHigh', time: .8, connected: false };
  advance(s, .01);
  assert.equal(s.worker.crouch, true, 'the stance must hold the last known level while nothing new is observed');
  const upper = advance(s, .03);
  assert.ok(melee(upper, 'hit', 'lowHigh') > 0, 'the unobservable level change must beat the stance');
  assert.equal(s.worker.hp, s.worker.maxHp - 17);
});
