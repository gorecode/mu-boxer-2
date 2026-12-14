import { createMoveCatalog } from '../src/fight/moves.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { commandState } from '../src/fight/commands.ts';
import { copyTraining, createFight, idleInput, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { applyCels, baselineCelsSnapshot, editCel, resetCels, snapshotCels, strikeMove } from '../src/fight/moves.ts';
import { recordOpponentHit } from '../src/fight/hit-memory.ts';
import { ProfileError } from '../src/fight/profile.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { FIGHTERS, defineFighterRegistry, fighterVitals, type FighterDescriptor } from '../src/fight/fighters.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, legacyMatch } from '../src/fight/state.ts';
import { currentRulesData, currentRulesIdentity, momentRulesIdentity, rulesDigest, RULES_IDENTITY_VERSION, type RulesIdentity } from '../src/fight/rules-identity.ts';
import type { MatchConfig } from '../src/fight/types.ts';
import {
  MAX_SNAPSHOT_BYTES, SNAPSHOT_KIND, SNAPSHOT_VERSION, SnapshotError, parseTrainingSnapshot, restoreTrainingSnapshot,
  serializeTrainingSnapshot, trainingSnapshotFileName,
} from '../src/fight/snapshot.ts';

const moves = createMoveCatalog();

const dt = 1 / 120, options = { speed: 1 as const, hitboxes: false };
function training(dummy: Fight['training']['dummy'] = 'idle', gap = 260): Fight {
  const s = createFight('street', true, moves);
  s.phase = 'fighting'; s.training.dummy = dummy; s.player.x = 600; s.worker.x = 600 + gap;
  return s;
}
function advance(s: Fight, seconds: number, input: Partial<Input> = {}): Fight['events'] {
  const events: Fight['events'] = [];
  for (let i = 0; i < Math.round(seconds / dt); i++) { stepFight(s, { ...idleInput(), ...input }, dt); events.push(...s.events); }
  return events;
}
function until(s: Fight, predicate: () => boolean, limit = 600): boolean {
  for (let i = 0; i < limit && !predicate(); i++) stepFight(s, idleInput(), dt);
  return predicate();
}
/** The in-memory copy of the same moment: the reference the file roundtrip must reproduce. */
const reference = (s: Fight): Fight => { const copy = copyTraining(s); copy.resume = 'fighting'; copy.countdown = 0; return copy; };
const roundtrip = (s: Fight): Fight => restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, options)));
/** Steps the reference and the restored fight side by side and checks they stay identical at every checkpoint. */
function replay(s: Fight, checkpoints: number[], input: Partial<Input> = {}): [Fight, Fight] {
  const expected = reference(s), actual = roundtrip(s);
  assert.deepEqual(actual, expected);
  let done = 0;
  for (const target of checkpoints) {
    for (; done < target; done++) { stepFight(expected, { ...idleInput(), ...input }, dt); stepFight(actual, { ...idleInput(), ...input }, dt); }
    assert.deepEqual(actual, expected);
  }
  return [actual, expected];
}
type Data = Record<string, unknown>;
type SnapshotData = { kind?: unknown; version?: unknown; extra?: unknown; options: Data;
  profile: { kind?: string; moves: Record<string, { topology: Data & { phases: string[] }; cels: Array<Data & { hit: Data[] }> }> };
  state: Data & { player: Data; worker: Data; brain: Data; training: Data; transfer: Data } };

test('a hitstop moment roundtrips every gameplay field and replays the same jab contact', () => {
  const s = training();
  advance(s, .12, { light: true });
  assert.equal(s.worker.hp, s.worker.maxHp - moves.jab.damage); assert.ok(s.hitstop > 0); assert.equal(s.player.action?.contacts?.join(), '0');
  const [actual, expected] = replay(s, [1, 12, 60]);
  assert.equal(actual.hitstop, 0); assert.equal(actual.player.action, null); assert.equal(actual.worker.hp, actual.worker.maxHp - moves.jab.damage); assert.equal(actual.hits, 1);
  assert.deepEqual(actual.events, expected.events);
});

test('the codec stores every gameplay field of the current model and nothing transient', () => {
  const s = training();
  stepFight(s, { ...idleInput(), attackPressed: 'heelSlide' }, dt);
  assert.equal(until(s, () => s.transfer !== null && s.transfer.time > .3), true);
  const restored = roundtrip(s), text = serializeTrainingSnapshot(s, options), state = (JSON.parse(text) as SnapshotData).state;
  const sorted = (value: object) => Object.keys(value).sort();
  for (const key of ['player', 'worker'] as const) {
    assert.deepEqual(sorted(restored[key]), sorted(s[key]));
    if (s[key].action) assert.deepEqual(sorted(restored[key].action!), sorted(s[key].action!)); else assert.equal(restored[key].action, null);
  }
  for (const key of ['brain', 'training', 'transfer'] as const) assert.deepEqual(sorted(restored[key]!), sorted(s[key]!));
  assert.deepEqual(sorted(restored), sorted(s));
  for (const field of ['held', 'buffered', 'comboQueue', 'commands', 'events', 'phase', 'ending', 'resume', 'countdown']) assert.equal(field in state, false, field);
  const data = JSON.parse(text) as SnapshotData;
  assert.equal(data.kind, SNAPSHOT_KIND); assert.equal(data.version, SNAPSHOT_VERSION);
  assert.equal(data.profile.moves.jab.topology.phases.join(), 'windup,active,settle,recovery');
});

test('between the first and the second hit of a ram the remaining strike lands once after restore', () => {
  const s = training();
  stepFight(s, { ...idleInput(), attackPressed: 'ram' }, dt);
  assert.equal(until(s, () => s.player.action?.contacts?.includes(0) === true && s.hitstop === 0), true);
  assert.equal(s.player.action?.opening, 'hit'); assert.equal(s.worker.hp, s.worker.maxHp - moves.ram.damage); assert.equal(s.hits, 1);
  const restored = roundtrip(s);
  assert.deepEqual(restored.player.action?.contacts, [0]);
  const [actual] = replay(s, [6, 30, 90]);
  assert.equal(actual.hits, 2); assert.equal(actual.worker.hp, actual.worker.maxHp - (moves.ram.damage + strikeMove('ram', 1, moves).damage)); assert.equal(actual.worker.reaction, 'down');
  assert.equal(actual.player.action, null);
});

test('a launch, a knockdown and the heel-slide flight land the same way after restore, with the new side', () => {
  const launch = training();
  advance(launch, .02, { attackPressed: 'upper' });
  assert.equal(until(launch, () => launch.worker.y > 50), true); assert.equal(launch.worker.reaction, 'launch');
  const [airborne, airReference] = replay(launch, [30, 90]);
  assert.equal(airborne.worker.y, 0); assert.equal(airborne.worker.reaction, null); assert.equal(airborne.worker.hp, airborne.worker.maxHp - moves.upper.damage);
  assert.deepEqual(airborne.events, airReference.events);

  const knockdown = training();
  knockdown.worker.action = { kind: 'sweep', time: moves.sweep.windup - .01, connected: false };
  advance(knockdown, .1);
  assert.equal(knockdown.player.reaction, 'down'); assert.equal(knockdown.player.hp, knockdown.player.maxHp - moves.sweep.damage);
  const [downed] = replay(knockdown, [60, 150]);
  assert.equal(downed.player.reaction, null); assert.equal(downed.player.hp, downed.player.maxHp - moves.sweep.damage); assert.equal(downed.worker.hp, downed.worker.maxHp);

  for (const gap of [260, 440]) {
    const s = training('idle', gap);
    stepFight(s, { ...idleInput(), attackPressed: 'heelSlide' }, dt);
    assert.equal(until(s, () => s.transfer !== null && s.transfer.time > .3), true, `gap ${gap}`);
    assert.equal(s.worker.hp, s.worker.maxHp - moves.heelSlide.damage); assert.equal(s.transfer?.victim, 'worker');
    const [landed] = replay(s, [24, 48, 120, 200]);
    assert.equal(landed.transfer, null); assert.equal(landed.worker.y, 0); assert.equal(landed.worker.hp, landed.worker.maxHp - moves.heelSlide.damage); assert.equal(landed.hits, 1);
    assert.ok(landed.worker.x < landed.player.x, `sides swap at gap ${gap}`);
    assert.equal(landed.player.facing, -1); assert.equal(landed.worker.facing, 1); assert.equal(landed.worker.reaction, null);
  }
});

test('hitstop freezes time, the AI phase keeps its clocks and edited move settings travel inside the file', () => {
  const hitstop = training();
  advance(hitstop, .12, { light: true });
  const [frozen] = replay(hitstop, [1]);
  assert.ok(hitstop.hitstop > 0); assert.equal(frozen.time, hitstop.time, 'the first step still freezes the clocks');
  assert.ok(frozen.hitstop < hitstop.hitstop);

  const cpu = training('cpu');
  cpu.worker.hp = Math.round(cpu.worker.maxHp * 2 / 3);
  assert.equal(until(cpu, () => cpu.brain.stage === 2 && cpu.brain.stageTime > 0, 1200), true);
  const [phase] = replay(cpu, [30, 120, 400]);
  assert.equal(phase.brain.stage, 2); assert.equal(phase.brain.stageTime, 0); assert.ok(phase.brain.decisions > cpu.brain.decisions); assert.equal(phase.training.dummy, 'cpu');

  try {
    editCel('jab', 0, { duration: .2, pose: 12 }, moves);
    editCel('jab', 1, { hit: [{ left: 60, right: 300, bottom: 420, top: 510 }] }, moves);
    const s = training();
    advance(s, .12, { light: true });
    assert.equal(s.worker.hp, s.worker.maxHp, 'the longer windup has not landed yet');
    const parsed = parseTrainingSnapshot(serializeTrainingSnapshot(s, options));
    resetCels(moves);
    assert.equal(moves.jab.windup, .08);
    applyCels(parsed.profile, moves);
    assert.equal(moves.jab.windup, .2); assert.equal(moves.jab.range, 365); assert.equal(moves.jab.cels[0].pose, 12);
    const restored = restoreTrainingSnapshot(parsed), expected = reference(s);
    const hits = [0, 0];
    for (let i = 0; i < 48; i++) {
      stepFight(restored, idleInput(), dt); stepFight(expected, idleInput(), dt);
      hits[0] += restored.events.filter(event => event.type === 'hit').length; hits[1] += expected.events.filter(event => event.type === 'hit').length;
    }
    assert.deepEqual(hits, [1, 1]); assert.deepEqual(restored, expected); assert.equal(restored.worker.hp, restored.worker.maxHp - moves.jab.damage);
  } finally { resetCels(moves); }
});

test('walk phase, guard impact, dodge, buffered chain and hands restore without ghost input or direction history', () => {
  const walk = training();
  advance(walk, .2, { right: true });
  assert.ok(walk.player.walk !== null && walk.player.walk > 0);
  const [walked] = replay(walk, [24, 60], { right: true });
  assert.ok(walked.player.x > walk.player.x);

  const guard = training();
  guard.worker.action = { kind: 'poke', time: moves.poke.windup - .005, connected: false };
  advance(guard, .04, { block: true });
  assert.equal(guard.player.reaction, 'guard'); assert.ok(guard.player.guardDelay > 0); assert.equal(guard.player.guard, 100 - (moves.poke.damage + 13));
  assert.equal(replay(guard, [30])[0].player.guard, 100 - (moves.poke.damage + 13), 'no regeneration during the guard delay');
  assert.ok(replay(guard, [150])[0].player.guard > 100 - (moves.poke.damage + 13));

  const dodge = training();
  advance(dodge, .02, { dodge: true });
  assert.ok(dodge.player.dodge > 0);
  const [dodged] = replay(dodge, [10, 90]);
  assert.ok(dodged.player.x < dodge.player.x); assert.equal(dodged.player.dodge, 0); assert.equal(dodged.player.dodgeCooldown, 0);

  const s = training();
  advance(s, .12, { light: true }); advance(s, .02, { heavy: true });
  s.held = { ...idleInput(), heavy: true, events: undefined }; s.buffered = { kind: 'upper', remaining: .12 }; s.comboQueue = ['heavy'];
  Object.assign(s.commands, { facing: 1, forward: true, forwardTap: s.time, forwardDouble: s.time, modifier: 'upper', modifierUntil: s.time + .1 });
  s.events.push({ type: 'hit', target: 'worker', x: 1, y: 2, power: 3 });
  const restored = roundtrip(s);
  assert.deepEqual(restored.held, idleInput()); assert.equal('events' in restored.held, false);
  assert.equal(restored.buffered, null); assert.deepEqual(restored.comboQueue, []); assert.deepEqual(restored.events, []); assert.deepEqual(restored.commands, commandState());
  const kinds = new Set();
  for (let i = 0; i < 90; i++) { stepFight(restored, idleInput(), dt); if (restored.player.action) kinds.add(restored.player.action.kind); }
  assert.deepEqual([...kinds], ['jab'], 'no queued heavy, buffered upper or ram appears');
  stepFight(restored, { ...idleInput(), light: true }, dt);
  assert.equal(restored.player.action?.kind, 'cross', 'the stored hand alternation survives while the double-tap history does not');
});

test('a landed series travels with the moment: a fresh press may extend it, the queued tail does not', () => {
  const s = training('after-hit', 240);
  stepFight(s, { ...idleInput(), attackPressed: 'light' as never }, dt);
  advance(s, .1);
  assert.equal(s.hits, 1);
  stepFight(s, { ...idleInput(), attackPressed: 'light' as never }, dt);
  assert.deepEqual(s.comboQueue, ['cross']);
  assert.equal(until(s, () => s.player.action?.kind === 'cross' && (s.player.action.chain ?? 0) === 1, 60), true);
  const data = JSON.parse(serializeTrainingSnapshot(s, options)) as SnapshotData;
  assert.deepEqual(data.state.series, ['jab', 'cross']);
  const restored = roundtrip(s);
  assert.deepEqual(restored.series, ['jab', 'cross']); assert.deepEqual(restored.comboQueue, []);
  stepFight(restored, { ...idleInput(), heavy: true }, dt);
  assert.deepEqual(restored.comboQueue, ['heavy']);
  assert.equal(until(restored, () => restored.hits === 3, 120), true);
  assert.equal(restored.worker.hp, 204);

  // A file written before #183 keeps a prefix that is the same in every recipe; an ambiguous one is refused.
  delete data.state.series;
  const legacy = restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify(data)));
  assert.deepEqual(legacy.series, ['jab', 'cross']);
  data.state.player.action = { kind: 'heavy', time: .1, connected: false, chain: 1 };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(data)), /series|серия/);
});

test('invalid numbers, versions, relations and oversized files are rejected before anything changes', () => {
  const s = training('after-hit');
  advance(s, .12, { light: true });
  const before = JSON.stringify(snapshotCels(moves)), text = serializeTrainingSnapshot(s, options);
  const cases: Array<(data: SnapshotData) => void> = [
    data => { data.version = 2; }, data => { data.kind = 'mu-boxer-moves'; }, data => { delete data.kind; }, data => { data.extra = 1; },
    data => { data.options.speed = 2; }, data => { data.options.speed = '1'; }, data => { data.options.hitboxes = 'yes'; }, data => { data.options.extra = 1; },
    data => { data.state.phase = 'win'; }, data => { data.state.ending = { result: 'win' }; }, data => { data.state.events = []; }, data => { data.state.held = {}; },
    data => { data.state.difficulty = 'hard'; }, data => { data.state.time = -1; }, data => { data.state.time = 1e309; }, data => { data.state.remaining = 91; },
    data => { data.state.hitstop = -1; }, data => { data.state.combo = 1.5; }, data => { data.state.comboTime = 2; }, data => { data.state.hits = -1; },
    data => { data.state.lightHand = 'left'; }, data => { data.state.heavyHand = 'jab'; }, data => { data.state.comboActive = 'yes'; },
    data => { data.state.training.dummy = 'none'; }, data => { data.state.training.enabled = false; }, data => { data.state.training.gap = true; data.state.training.firstHit = false; },
    data => { data.state.brain.intent = 'x'; }, data => { data.state.brain.stage = 4; }, data => { data.state.brain.observedAttack = 'notAMove'; },
    // The observed attack may be any catalog move since #410: the opposing seat can run either character.
    data => { data.state.brain.response = 'jab'; }, data => { data.state.brain.pressure = 3; }, data => { data.state.brain.stageTime = 2; }, data => { data.state.brain.decisions = .5; },
    data => { data.state.player.hp = 0; }, data => { data.state.player.hp = 201; }, data => { data.state.player.hp = 50.5; }, data => { data.state.player.maxHp = 201; },
    data => { data.state.worker.hp = 0; }, data => { data.state.worker.hp = 241; },
    data => { data.state.player.x = 100; }, data => { data.state.player.x = '600'; }, data => { data.state.player.x = 1e309; }, data => { data.state.player.y = -1; },
    data => { data.state.player.facing = 0; }, data => { data.state.player.guard = 101; }, data => { data.state.player.reaction = 'x'; }, data => { data.state.player.walk = 500; },
    data => { data.state.player.stop = 99; }, data => { data.state.player.dodgeDirection = 2; }, data => { data.state.player.crouch = 1; }, data => { data.state.player.extra = 1; },
    data => { data.state.player.action = { kind: 'poke', time: 0, connected: false }; },
    data => { data.state.worker.action = { kind: 'jab', time: 0, connected: false }; },
    data => { data.state.worker.action = { kind: 'unknown', time: 0, connected: false }; },
    data => { data.state.worker.action = { kind: 'shove', time: 99, connected: false }; },
    data => { data.state.worker.action = { kind: 'shove', time: .5, connected: false, contacts: [0] }; },
    data => { data.state.worker.action = { kind: 'shove', time: .5, connected: true }; },
    data => { data.state.worker.action = { kind: 'shove', time: .5, connected: true, contacts: [] }; },
    data => { data.state.worker.action = { kind: 'shove', time: .5, connected: true, contacts: [1] }; },
    data => { data.state.worker.action = { kind: 'shove', time: .5, connected: true, contacts: [0], result: 'miss' }; },
    data => { data.state.worker.action = { kind: 'shove', time: .5, connected: true, contacts: [0], opening: 'hit' }; },
    data => { data.state.worker.action = { kind: 'lowHigh', time: .5, connected: true, contacts: [0, 0] }; },
    data => { data.state.worker.action = { kind: 'lowHigh', time: .3, connected: true, contacts: [1] }; },
    data => { data.state.comboDamage = -1; }, data => { data.state.linkDelay = -1; }, data => { data.state.linkDelay = 3; },
    data => { data.state.series = ['jab', 'rising']; }, data => { data.state.series = ['heavy', 'jab']; },
    data => { data.state.series = ['jab', 'cross', 'heavy', 'upper', 'jab']; },
    data => { data.state.series = ['jab']; data.state.player.action = { kind: 'jab', time: .1, connected: false, chain: 1 }; },
    data => { data.state.player.action = { kind: 'jab', time: .1, connected: false, chain: 3 }; },
    data => { data.state.player.action = { kind: 'jab', time: .1, connected: false, lunge: -1 }; },
    data => { data.state.player.action = { kind: 'jab', time: .1, connected: false, hand: 'right' }; },
    data => { data.state.player.action = { kind: 'heavy', time: 0, connected: false, hand: 'left', damage: 3 }; },
    data => { data.state.transfer = { victim: 'worker', time: .1, duration: .62, startX: 860, startY: 0, endX: 620, peak: 190, shift: 0 }; },
  ];
  for (const mutate of cases) {
    const data = JSON.parse(text) as SnapshotData;
    mutate(data);
    const serialized = JSON.stringify(data);
    assert.throws(() => parseTrainingSnapshot(serialized), SnapshotError, serialized.slice(serialized.indexOf('"state"'), serialized.indexOf('"state"') + 160));
  }
  const flying = training();
  stepFight(flying, { ...idleInput(), attackPressed: 'heelSlide' }, dt);
  until(flying, () => flying.transfer !== null);
  const flight = JSON.parse(serializeTrainingSnapshot(flying, options)) as SnapshotData;
  flight.state.worker.reaction = 'light';
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(flight)), /жертвы перелёта/);
  flight.state.worker.reaction = 'down'; flight.state.worker.action = { kind: 'poke', time: 0, connected: false };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(flight)), /жертвы перелёта/);
  flight.state.worker.action = null; flight.state.transfer.endX = 100;
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(flight)), /endX/);
  flight.state.transfer.endX = 620; flight.state.transfer.time = .7;
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(flight)), /«time»/);
  assert.throws(() => parseTrainingSnapshot('{'), SnapshotError);
  assert.throws(() => parseTrainingSnapshot('[]'), SnapshotError);
  assert.throws(() => parseTrainingSnapshot(JSON.stringify({ kind: SNAPSHOT_KIND, version: SNAPSHOT_VERSION, moves: {} })), SnapshotError);
  assert.throws(() => parseTrainingSnapshot(' '.repeat(MAX_SNAPSHOT_BYTES + 1)), /512 КБ/);
  assert.equal(JSON.stringify(snapshotCels(moves)), before);
  assert.deepEqual(roundtrip(s), reference(s), 'a correct file still loads after the failures');
});

test('an incompatible embedded profile rejects the whole file, even when it fails at its last cel', () => {
  const before = JSON.stringify(snapshotCels(moves)), text = serializeTrainingSnapshot(training(), options);
  const cases: Array<(data: SnapshotData) => void> = [
    data => { data.profile.kind = 'other'; }, data => { data.profile = null as unknown as SnapshotData['profile']; }, data => { data.profile.moves.jab.cels[1].hit[0] = { damage: 2 }; },
    data => { data.profile.moves.jab.cels[0].duration = 0; }, data => { delete data.profile.moves.jab; },
    data => { data.profile.moves.jab.topology.phases[0] = 'active'; },
    data => { data.profile.moves.shot.cels[0]!.pose = 10; data.profile.moves.shot.cels[0]!.duration = .4; },
  ];
  for (const mutate of cases) {
    const data = JSON.parse(text) as SnapshotData;
    mutate(data);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(data)), ProfileError);
  }
  const last = JSON.parse(text) as SnapshotData, kinds = Object.keys(last.profile.moves), kind = kinds[kinds.length - 1]!;
  last.profile.moves[kind]!.cels.at(-1)!.duration = 0;
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(last)), ProfileError);
  assert.equal(JSON.stringify(snapshotCels(moves)), before);
  assert.deepEqual(parseTrainingSnapshot(text).profile, snapshotCels(moves));
});

test('copies are independent, export does not change the fight and the name carries the moment context', () => {
  const s = training('after-hit');
  advance(s, .12, { light: true }); s.time = 12.34;
  const before = JSON.stringify(s), text = serializeTrainingSnapshot(s, { speed: 0.25, hitboxes: true });
  assert.equal(JSON.stringify(s), before);
  assert.equal(trainingSnapshotFileName(s), 'mu-boxer-moment-street-after-hit-12.3s.json');
  assert.equal(trainingSnapshotFileName({ ...createFight('warmup', true, moves), time: 3 }), 'mu-boxer-moment-warmup-idle-3.0s.json');
  const parsed = parseTrainingSnapshot(text);
  assert.deepEqual(parsed.options, { speed: 0.25, hitboxes: true });
  const a = restoreTrainingSnapshot(parsed), b = restoreTrainingSnapshot(parsed);
  a.player.x = 1; a.player.action!.contacts!.push(9); a.brain.intent = 'wait'; a.training.dummy = 'cpu'; a.lightHand = 'cross';
  assert.equal(b.player.x, 600); assert.deepEqual(b.player.action!.contacts, [0]); assert.equal(b.brain.intent, s.brain.intent); assert.equal(b.training.dummy, 'after-hit');
  assert.equal(b.lightHand, s.lightHand); assert.equal(parsed.state.player.x, 600); assert.deepEqual(parsed.state.player.action?.contacts, [0]);
  applyCels(parsed.profile, moves);
  parsed.profile.jab[0].duration = 9;
  assert.equal(moves.jab.cels[0].duration, .08);
  s.player.x = 1300; s.worker.hp = 1;
  const reparsed = parseTrainingSnapshot(text);
  assert.equal(reparsed.state.player.x, 600); assert.equal(reparsed.state.worker.hp, reparsed.state.worker.maxHp - moves.jab.damage);
  for (const fight of [createFight(undefined, undefined, moves), createFight('street', true, moves), { ...training(), phase: 'win' as const }, { ...training(), phase: 'ending' as const }]) {
    assert.throws(() => serializeTrainingSnapshot(fight, options), /активной тренировке/);
  }
});

test('the stored rules identity matches the current build and rejects other rules before anything is applied', () => {
  const s = training('after-hit');
  advance(s, .12, { light: true });
  const text = serializeTrainingSnapshot(s, options);
  const data = JSON.parse(text) as SnapshotData & { rules: { version: number; digest: string } };
  const recorded = momentRulesIdentity(sessionOf(s).fighters, s.match, sessionOf(s).profile());
  assert.deepEqual(data.rules, recorded);
  assert.notEqual(data.rules.digest, currentRulesIdentity().digest, 'a new moment seals the recorded seats, not the whole registry');
  assert.deepEqual(parseTrainingSnapshot(text).rules, recorded);
  const before = JSON.stringify(snapshotCels(moves));
  const catalog = () => JSON.parse(JSON.stringify(combatData)) as Record<string, unknown>;
  const cases: Array<[string, (file: typeof data) => void]> = [
    ['other jab damage with the same topology', file => {
      const data = catalog(); (data.moves as Record<string, { damage: number }>).jab.damage = 16; file.rules.digest = rulesDigest(data);
    }],
    ['other strike damage with the same topology', file => {
      const data = catalog(); ((data.moves as Record<string, { strikes: { damage: number }[] }>).ram).strikes[1]!.damage = 30; file.rules.digest = rulesDigest(data);
    }],
    ['other commands', file => {
      const data = catalog(); (data.commands as { maxChain: number }).maxChain = 4; file.rules.digest = rulesDigest(data);
    }],
    ['other combo recipes', file => {
      const data = catalog(); ((data.commands as { combo: { recipes: { moves: string[] }[] } }).combo).recipes[0]!.moves[0] = 'heavy'; file.rules.digest = rulesDigest(data);
    }],
    ['other difficulty', file => {
      const data = catalog(); ((data.difficulties as Record<string, { damageScale: number }>).street).damageScale = 2; file.rules.digest = rulesDigest(data);
    }],
    ['other geometry', file => {
      const data = catalog(); ((data.geometry as { standing: { top: number }[] }).standing)[0]!.top = 100; file.rules.digest = rulesDigest(data);
    }],
    ['other movement', file => {
      const data = catalog(); data.simulationHz = 60; file.rules.digest = rulesDigest(data);
    }],
    ['other getup policy', file => {
      const data = catalog(); (data.getup as { window: number }).window = 0.4; file.rules.digest = rulesDigest(data);
    }],
    ['other mechanics version', file => { file.rules.version = RULES_IDENTITY_VERSION + 1; }],
    ['missing identity', file => { delete (file as { rules?: unknown }).rules; }],
    ['malformed identity', file => { file.rules = 1 as unknown as typeof file.rules; }],
    ['identity without digest', file => { file.rules = { version: 1 } as unknown as typeof file.rules; }],
    ['identity with a broken digest', file => { file.rules = { version: 1, digest: 'nothex' } as unknown as typeof file.rules; }],
    ['identity with an extra field', file => { file.rules = { ...file.rules, extra: 1 } as unknown as typeof file.rules; }],
  ];
  for (const [name, mutate] of cases) {
    const file = JSON.parse(text) as typeof data;
    mutate(file);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), SnapshotError, name);
  }
  assert.equal(JSON.stringify(snapshotCels(moves)), before, 'the profile is untouched by the rejected imports');
  assert.deepEqual(roundtrip(s), reference(s), 'a correct file still loads after the failures');
});

test('a moment recorded before the walk data joined the rules identity is refused (#533)', () => {
  // The identity the previous build stored: mechanics version 27 over the descriptor
  // slice without the walk clip. #522's catalog change moved the digest on top of the
  // #599 grant drift, so the exact historical digest is no longer derivable from the
  // current build; the projection below stands for the stored file and the refusal
  // names the mechanics versions.
  const legacyFighters = Object.fromEntries(Object.entries(currentRulesData().fighters as Record<string, Record<string, unknown>>).map(([id, fighter]) => {
    const rest = { ...fighter };
    delete rest.walk;
    if (id === 'officer') {
      rest.commands = [];
      if (Array.isArray(rest.grants)) rest.grants = (rest.grants as string[]).filter(grant => grant !== 'dogSummon' && grant !== 'shotDown');
    }
    return [id, rest];
  }));
  const previous: RulesIdentity = { version: 27, digest: rulesDigest({ catalog: combatData, fighters: legacyFighters }) };
  const s = training('after-hit');
  advance(s, .12, { light: true });
  const text = serializeTrainingSnapshot(s, options);
  const file = JSON.parse(text) as { rules: RulesIdentity };
  assert.notDeepEqual(file.rules, previous);
  file.rules = previous;
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)),
    new RegExp(`версия механики 27 вместо ${RULES_IDENTITY_VERSION}`), 'the refusal names both mechanics versions');
  assert.deepEqual(parseTrainingSnapshot(text).rules, momentRulesIdentity(sessionOf(s).fighters, s.match, sessionOf(s).profile()), 'the same moment on the current build still loads');
});

test('edited cels travel with the moment and the rules identity follows that profile', () => {
  try {
    const stockText = serializeTrainingSnapshot(training(), options);
    editCel('jab', 0, { duration: .2, pose: 12 }, moves);
    const s = training();
    advance(s, .35, { light: true });
    assert.equal(s.worker.hp, s.worker.maxHp - moves.jab.damage, 'the long jab has landed');
    const text = serializeTrainingSnapshot(s, options);
    const parsed = parseTrainingSnapshot(text);
    const edited = momentRulesIdentity(sessionOf(s).fighters, s.match, sessionOf(s).profile());
    assert.deepEqual(parsed.rules, edited);
    assert.notEqual(edited.digest, momentRulesIdentity(FIGHTERS, s.match, baselineCelsSnapshot()).digest, 'the edited profile is part of the identity');
    assert.equal(parsed.profile.jab[0].duration, .2);
    assert.deepEqual(roundtrip(s), reference(s));
    // The stock digest kept beside the edited profile names a different contact.
    const mismatched = JSON.parse(stockText) as { profile: unknown };
    mismatched.profile = (JSON.parse(text) as { profile: unknown }).profile;
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(mismatched)), /профиль приёмов/);
    resetCels(moves);
    const again = parseTrainingSnapshot(text);
    assert.deepEqual(again.rules, edited, 'the file keeps the profile it was recorded with');
    applyCels(again.profile, moves);
    assert.equal(moves.jab.cels[0].duration, .2);
    assert.equal(moves.jab.windup, .2);
  } finally { resetCels(moves); }
});

test('the genuine pre-#426 moment is refused by its rules identity while a current moment keeps its memory (#426)', () => {
  // The moment the 4002417 build really wrote: two overhead lowHigh contacts and the armed
  // window ride in the state, and the identity names the rules before the hit-memory fixes
  // changed the brain's answers without touching the catalog digest.
  const legacy = JSON.parse(readFileSync(new URL('./fixtures/issue-426-moment-4002417.json', import.meta.url), 'utf8')) as {
    rules: { version: number; digest: string };
    state: { brain: { history: Array<{ kind: string; level: string; strike: number }>; prepared: { kind: string; level: string } | null } };
  };
  assert.deepEqual(legacy.rules, { version: 7, digest: '7a57360a8a50c51d' });
  assert.deepEqual(legacy.state.brain.history.map(r => [r.kind, r.level, r.strike]),
    [['lowHigh', 'overhead', 1], ['lowHigh', 'overhead', 1]]);
  assert.equal(legacy.state.brain.prepared?.kind, 'lowHigh', 'the saved moment carries the armed prepared defense');
  assert.equal(legacy.state.brain.prepared?.level, 'overhead');
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(legacy)),
    new RegExp(`версия механики 7 вместо ${RULES_IDENTITY_VERSION}`), 'the explicit refusal names both mechanics versions');

  // The same scenario written by the current build: the import keeps the hit memory and the armed window.
  const s = training('cpu');
  advance(s, .3);
  recordOpponentHit(s, 'lowHigh', 'overhead', 1, 1);
  recordOpponentHit(s, 'lowHigh', 'overhead', 1, 2);
  assert.deepEqual(s.brain.history.map(r => [r.kind, r.level, r.strike, r.exec]),
    [['lowHigh', 'overhead', 1, 1], ['lowHigh', 'overhead', 1, 2]]);
  assert.equal(s.brain.prepared?.kind, 'lowHigh');
  assert.equal(s.brain.prepared?.level, 'overhead');
  const text = serializeTrainingSnapshot(s, options);
  assert.deepEqual((JSON.parse(text) as { rules: RulesIdentity }).rules, momentRulesIdentity(sessionOf(s).fighters, s.match, sessionOf(s).profile()), 'the export names the rules of the recorded seats');
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(text));
  assert.deepEqual(restored.brain.history, s.brain.history);
  assert.deepEqual(restored.brain.prepared, s.brain.prepared, 'the armed prepared defense survives the import');
});

test('a selected Officer lineup round trips identity, phase and vitals and replays the same walk (#516)', () => {
  const officer: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', true, officer);
  new FightSession('street', true, s, moves);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0; s.training.dummy = 'cpu';
  s.player.x = 600; s.worker.x = 1240;
  // The walk-phase subject runs on a spent magazine; the CPU shot has its own coverage.
  s.shot.ammo.worker = 0;
  advance(s, .4);
  assert.ok(s.worker.x < 1240, 'the Officer CPU policy walks him toward the hero');
  const [actual] = replay(s, [12, 60, 150]);
  assert.deepEqual(actual.match, officer);
  assert.equal(actual.worker.maxHp, fighterVitals('officer').hp);
  assert.equal(actual.hits, s.hits);
  const data = JSON.parse(serializeTrainingSnapshot(s, options)) as { match: MatchConfig };
  assert.deepEqual(data.match, officer, 'the file names the recorded composition');
  // The same lineup restored twice never shares state and both stay identical to the source fight.
  const first = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, options)));
  const second = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, options)));
  assert.deepEqual(first, second);
  assert.deepEqual(first.match, officer);
});

test('a legacy file without the match field keeps the default composition and version (#516)', () => {
  const s = training();
  advance(s, .12, { light: true });
  const text = serializeTrainingSnapshot(s, options);
  const file = JSON.parse(text) as Record<string, unknown>;
  assert.deepEqual(file.match, legacyMatch(), 'the default lineup is written explicitly');
  delete file.match;
  const parsed = parseTrainingSnapshot(JSON.stringify(file));
  assert.deepEqual(parsed.match, legacyMatch());
  const restored = restoreTrainingSnapshot(parsed);
  assert.deepEqual(restored, reference(s), 'the default-composition restore stays byte-identical to the #515 behavior');
});

test('alien identities, unsupported controllers and seat-impossible states are refused before any restore (#516)', () => {
  const officer: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', true, officer);
  new FightSession('street', true, s, moves);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0; s.training.dummy = 'idle';
  s.player.x = 600; s.worker.x = 900;
  const text = serializeTrainingSnapshot(s, options);
  const source = (): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;
  const cases: Array<[string, (file: Record<string, unknown>) => void, RegExp]> = [
    ['an unregistered p2 id', file => { (file.match as MatchConfig).p2 = 'bandit'; }, /незарегистрированного бойца "bandit"/],
    ['an unregistered p1 id', file => { (file.match as MatchConfig).p1 = 'cop'; }, /незарегистрированного бойца "cop"/],
    ['a malformed p1 id', file => { (file.match as MatchConfig).p1 = 7 as unknown as string; }, /недопустимое поле «p1»/],
    ['a human dummy seat', file => { (file.match as MatchConfig).controllers.p2 = 'human'; }, /только состав/],
    ['an ai hero seat', file => { (file.match as MatchConfig).controllers.p1 = 'ai'; }, /только состав/],
    ['an extra controllers field', file => { ((file.match as MatchConfig).controllers as Record<string, unknown>).p3 = 'ai'; }, /неизвестное поле «p3»/],
    // The Officer grants no attack: a stored worker strike cannot ride an officer seat.
    ['an attack the officer does not grant', file => {
      (file.match as MatchConfig).p2 = 'officer';
      (file.state as { worker: { action: unknown } }).worker.action = { kind: 'poke', time: 0.05, connected: false };
    }, /чужой приём/],
    // The vitals come from the named fighter, not from the stored state. Swapping the
    // occupant would already fail the seat digest, so this case keeps the officer and
    // lies about his max health.
    ['a seat whose vitals disagree', file => { (file.state as { worker: { maxHp: number } }).worker.maxHp = 1; }, /maxHp/],
  ];
  for (const [name, mutate, expected] of cases) {
    const file = source();
    mutate(file);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), expected, name);
  }
  // The real file still restores after every refusal.
  const parsed = parseTrainingSnapshot(text);
  assert.deepEqual(restoreTrainingSnapshot(parsed).match, officer);
});

test('an idle-only hero records his walk phase and the declared stride bounds the stored value (#516)', () => {
  const officerHero: MatchConfig = { p1: 'officer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', true, officerHero);
  new FightSession('street', true, s, moves);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
  s.player.x = 600; s.worker.x = 600 + 260;
  advance(s, .25, { right: true });
  assert.ok(s.player.walk !== null, 'the Officer hero walks when the input asks');
  const [actual] = replay(s, [10, 40]);
  assert.deepEqual(actual.match, officerHero);
  assert.equal(actual.player.maxHp, fighterVitals('officer').hp);
  // The hero seat's own grants bound its stored action: no move may ride the idle-only Officer.
  const alien = JSON.parse(serializeTrainingSnapshot(s, options)) as { state: { player: { action: unknown } } };
  alien.state.player.action = { kind: 'poke', time: 0.05, connected: false };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(alien)), /чужой приём/);
  // A stored walk phase above the officer's own declared stride is refused.
  const file = JSON.parse(serializeTrainingSnapshot(s, options)) as { state: { player: { walk: number | null } } };
  file.state.player.walk = 389.5;
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), /walk/);
  file.state.player.walk = 389;
  assert.equal(parseTrainingSnapshot(JSON.stringify(file)).match.p1, 'officer');
});

test('an Officer moment refuses active states the seat cannot produce while real reactions round-trip (#555)', () => {
  const officer: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', true, officer);
  new FightSession('street', true, s, moves);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0; s.training.dummy = 'idle';
  s.player.x = 600; s.worker.x = 860; s.shot.ammo.worker = 0;
  advance(s, .12, { light: true });
  assert.equal(s.worker.reaction, 'light', 'the real hit reaction is the moment under test');
  const text = serializeTrainingSnapshot(s, options);
  type File = { state: { worker: Record<string, unknown> } };
  const source = (): File => JSON.parse(text) as File;
  const cases: Array<[string, (worker: Record<string, unknown>) => void, RegExp]> = [
    ['dodge', worker => { worker.dodge = .15; }, /нет способности «dodge»/],
    ['dash', worker => { worker.dash = { time: 0, travel: .1, direction: 1 }; }, /нет способности «dash»/],
  ];
  for (const [name, mutate, expected] of cases) {
    const file = source();
    mutate(file.state.worker);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), expected, name);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), /«officer»/, `${name} names the occupant`);
  }
  // The granted crouch and guard are producible active states: a moment taken
  // inside them round-trips like any other (#599).
  const guarded = source();
  guarded.state.worker.blocking = true;
  guarded.state.worker.crouch = true;
  const guardMoment = parseTrainingSnapshot(JSON.stringify(guarded));
  assert.equal(guardMoment.state.worker.blocking, true, 'the guard is a legal Officer moment state');
  assert.equal(guardMoment.state.worker.crouch, true, 'the crouch is a legal Officer moment state');
  const restored = roundtrip(s);
  assert.equal(restored.match.p2, 'officer');
  assert.equal(restored.worker.reaction, 'light');
  assert.equal(restored.worker.hp, s.worker.hp);
  assert.deepEqual(restored, reference(s), 'the untouched Officer reaction moment still round-trips');
});

test('one contact cannot record two outcomes, while a two-contact checkpoint still loads (#721)', () => {
  const text = serializeTrainingSnapshot(training(), options);
  const mismatched = JSON.parse(text) as SnapshotData;
  mismatched.state.player.action = { kind: 'counter', time: 0.35, connected: true, contacts: [0], opening: 'block', result: 'hit' };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(mismatched)), /результат приёма не соответствует/);
  const both = JSON.parse(text) as SnapshotData;
  both.state.player.action = { kind: 'counter', time: 0.5, connected: true, contacts: [0, 1], opening: 'block', result: 'hit' };
  const parsed = parseTrainingSnapshot(JSON.stringify(both));
  assert.deepEqual(parsed.state.player.action?.contacts, [0, 1]);
  assert.equal(parsed.state.player.action?.opening, 'block');
  assert.equal(parsed.state.player.action?.result, 'hit');
});

/** Stock fighters with one patched officer, plus any extra unused descriptors. */
function officerRegistry(patch: (descriptor: FighterDescriptor) => FighterDescriptor, extra: FighterDescriptor[] = []) {
  return defineFighterRegistry([
    ...FIGHTERS.ids.map(id => id === 'officer' ? patch(FIGHTERS.descriptor(id)) : FIGHTERS.descriptor(id)),
    ...extra,
  ]);
}

test('a custom opponent moment replays only under the recorded seats (#719)', () => {
  const recorded = officerRegistry(descriptor => descriptor);
  const match: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', true, match, recorded);
  new FightSession('street', true, s, moves, undefined, recorded);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0; s.training.dummy = 'cpu';
  s.player.x = 600; s.worker.x = 980;
  assert.equal(until(s, () => s.worker.action !== null || s.cooldowns.shot.worker > s.time, 2400), true, 'the recorded policy reaches an action or a cooldown');
  const savedAction = structuredClone(s.worker.action);
  const savedCooldowns = structuredClone(s.cooldowns);
  const text = serializeTrainingSnapshot(s, options);
  const same = officerRegistry(descriptor => descriptor);
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(text, { fighters: same }));
  assert.equal(sessionOf(restored).fighters, same, 'restore keeps the registry the file was validated against');
  const steps = 40;
  for (let i = 0; i < steps; i++) { stepFight(s, idleInput(), dt); stepFight(restored, idleInput(), dt); }
  assert.deepEqual(restored.worker.action, s.worker.action, 'the same rules keep the active action');
  assert.deepEqual(restored.cooldowns, s.cooldowns, 'the same rules keep the cooldown');
  assert.equal(restored.player.hp, s.player.hp);
  const hp = s.player.hp;

  const neutral = officerRegistry(descriptor => ({ ...descriptor, policy: undefined }));
  assert.throws(() => parseTrainingSnapshot(text, { fighters: neutral }), /изменились после записи/);
  assert.equal(s.player.hp, hp, 'a rejected policy does not touch the live moment');

  const crouched = officerRegistry(descriptor => ({
    ...descriptor,
    art: { ...descriptor.art, states: { ...descriptor.art.states, crouch: 0 } },
  }));
  assert.throws(() => parseTrainingSnapshot(text, { fighters: crouched }), /изменились после записи/);
  assert.equal(s.player.hp, hp, 'a rejected stance pose does not touch the live moment');

  const boxer = FIGHTERS.descriptor('boxer');
  const spare: FighterDescriptor = { ...boxer, id: 'spare', roster: false, policy: 'officer', name: { key: 'spare' } };
  const cosmetic = officerRegistry(descriptor => ({
    ...descriptor,
    roster: !descriptor.roster,
    name: { key: 'renamed-officer' },
    portrait: 'art/fight/officer-1.webp',
    art: {
      ...descriptor.art,
      idle: { poses: [...descriptor.art.idle.poses].reverse(), durationsMs: descriptor.art.idle.durationsMs.map(() => 400) },
    },
  }), [spare]);
  const displayed = restoreTrainingSnapshot(parseTrainingSnapshot(text, { fighters: cosmetic }));
  for (let i = 0; i < steps; i++) stepFight(displayed, idleInput(), dt);
  assert.deepEqual(displayed.worker.action, s.worker.action, 'a label, a portrait and an unused fighter stay outside the identity');
  assert.deepEqual(displayed.cooldowns, s.cooldowns);
  assert.equal(displayed.player.hp, s.player.hp);

  const legacyStock = JSON.parse(text) as { rules: RulesIdentity };
  legacyStock.rules = currentRulesIdentity();
  const loaded = restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify(legacyStock), { fighters: recorded }));
  assert.deepEqual(loaded.worker.action, savedAction, 'a stock moment that still carries the full-registry token loads');
  assert.deepEqual(loaded.cooldowns, savedCooldowns);

  const legacyCustom = JSON.parse(text) as { rules: RulesIdentity };
  legacyCustom.rules = currentRulesIdentity();
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(legacyCustom), { fighters: neutral }), /нельзя подтвердить/);
  assert.equal(s.player.hp, hp, 'an unverifiable custom moment does not touch the live moment');
});
