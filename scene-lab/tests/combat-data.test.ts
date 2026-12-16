import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTACK_IDS, combatData, CombatDataError, validateCombatData } from '../src/fight/combat-data.ts';
import { createFight, sessionOf } from '../src/fight/model.ts';
import { moves } from '../src/fight/moves.ts';
import { difficultyProfiles } from '../src/fight/difficulty.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';
import { validateCelsSnapshot } from '../src/fight/profile.ts';

test('the versioned JSON catalog is the runtime source of moves, clocks, starting fighters and difficulty', () => {
  const parsed = validateCombatData(JSON.parse(JSON.stringify(combatData)));
  assert.deepEqual(parsed, combatData);
  assert.equal(parsed.version, 1); assert.equal(parsed.units.time, 'seconds'); assert.equal(parsed.simulationHz, 120);
  assert.equal(STEP_SECONDS, 1 / parsed.simulationHz);
  assert.deepEqual(Object.keys(moves), ATTACK_IDS);
  for (const id of ATTACK_IDS) {
    const actual = moves[id], source = parsed.moves[id];
    assert.deepEqual(actual.cels, source.cels);
    for (const field of ['damage', 'level', 'push', 'hitstun', 'stop', 'reaction', 'lift', 'strikes'] as const) assert.deepEqual(actual[field], source[field], `${id}.${field}`);
  }
  assert.deepEqual(difficultyProfiles, parsed.difficulties);
  const s = createFight();
  assert.equal(s.player.hp, parsed.fighters.player.hp); assert.equal(s.worker.hp, parsed.fighters.worker.hp);
  assert.equal(s.player.maxHp, parsed.fighters.player.hp); assert.equal(s.worker.maxHp, parsed.fighters.worker.hp);
  assert.equal(s.remaining, parsed.round.seconds); assert.equal(s.countdown, parsed.round.countdown);
  assert.equal(s.player.x, parsed.fighters.player.x); assert.equal(s.worker.x, parsed.fighters.worker.x);
  assert.deepEqual(parsed.commands.combo.recipes.find(recipe => recipe.id === 'jab-cross-heavy')?.moves, ['jab', 'cross', 'heavy']);
  assert.equal(parsed.commands.combo.damage.cross, 9);
  assert.deepEqual(parsed.getup, { enabled: true, window: .5, max: .8, getup: .25 });
  assert.deepEqual(s.getup.policy, { window: .5, max: .8, getup: .25 }, 'the runtime default comes from the catalog');
});

test('validated definitions own their nested arrays; defaults are deeply frozen and editor timing stays derived', () => {
  const raw = structuredClone(combatData), parsed = validateCombatData(raw);
  Reflect.set(raw.moves.jab.cels[1].hit[0], 'right', 500);
  assert.equal(parsed.moves.jab.cels[1].hit[0].right, 273);
  assert.ok(Object.isFrozen(combatData.moves.ram.strikes![1]));
  assert.ok(Object.isFrozen(difficultyProfiles.street.actDelay));
  assert.equal(Reflect.set(combatData.moves.jab, 'damage', 100), false);
  const s = createFight('street', true), session = sessionOf(s);
  session.editCel('jab', 0, { duration: .2 });
  assert.equal(session.moves.jab.windup, .2); assert.equal(moves.jab.windup, .08);
  session.editCel('jab', 1, { hit: [{ left: 55, bottom: 420, right: 300, top: 493 }] });
  assert.equal(session.moves.jab.range, 365); assert.equal(moves.jab.range, 338);
});

test('definition validation rejects incompatible versions, missing IDs, malformed geometry and non-finite values', () => {
  const cases: [string, unknown][] = [
    ['version', 2], ['units.time', 'milliseconds'], ['simulationHz', 60], ['extra', true],
    ['moves.ram', undefined], ['moves.unknown', combatData.moves.jab], ['moves.jab.damage', NaN],
    ['moves.jab.cels.0.duration', Infinity], ['moves.jab.cels.0.duration', 0],
    ['moves.jab.cels.1.hit.0.right', 50], ['moves.jab.cels.0.hit', combatData.moves.jab.cels[1].hit],
    ['moves.poke.cels.0.pose', 27], ['moves.ram.strikes', [{}]], ['moves.ram.strikes.1.unknown', 1],
    ['moves.jab.cels', []], ['arena.minX', combatData.arena.maxX], ['fighters.player.facing', 0],
    ['difficulties.street.actDelay', [0]], ['commands.combo.recipes.0.moves', ['jab']], ['commands.combo.recipes', []],
    ['commands.combo.recipes.0.id', combatData.commands.combo.recipes[1].id], ['commands.combo.recipes.0.moves', ['jab', 'unknown']],
    ['commands.combo.recipes.0.moves', ['jab', 'cross', 'heavy', 'jab']], ['commands.combo.damage.cross', -1],
    ['commands.combo.windup.heavy', 3], ['commands.combo.damage.unknown', 5], ['commands.maxChain', 1.5],
    ['getup', undefined], ['getup.enabled', 'yes'], ['getup.window', -1], ['getup.max', Infinity],
    ['getup.getup', 0], ['getup.extra', 1],
    ['shot.guardCost', undefined], ['shot.guardCost', -1], ['shot.guardCost', 101], ['shot.guardCost', 35.5],
    ['difficulties.street.dirtFlick', undefined], ['difficulties.street.dirtFlick.minRange', NaN],
    ['difficulties.street.dirtFlick.maxRange', 520], ['difficulties.street.dirtFlick.engageRange', 600],
    ['difficulties.street.dirtFlick.throwEvery', 1.5], ['difficulties.warmup.dirtFlick.extra', 1],
  ];
  for (const [path, value] of cases) {
    const raw = structuredClone(combatData), parts = path.split('.'), key = parts.pop()!;
    let target: object = raw;
    for (const part of parts) target = Reflect.get(target, part);
    if (value === undefined) Reflect.deleteProperty(target, key); else Reflect.set(target, key, value);
    assert.throws(() => validateCombatData(raw), CombatDataError, path);
  }
  for (const invalid of [null, [], 1]) assert.throws(() => validateCombatData(invalid), CombatDataError);
});

test('in-memory profile validation rejects non-JSON numbers atomically and never trusts supplied hurt boxes', () => {
  const s = createFight('street', true), session = sessionOf(s), before = session.profile();
  for (const invalid of [NaN, Infinity, -Infinity]) {
    const profile = session.profile(); profile.lowHigh.at(-1)!.duration = invalid;
    assert.throws(() => session.applyProfile(profile)); assert.deepEqual(session.profile(), before);
  }
  const candidate = session.profile(); candidate.jab[0].hurt = [];
  const parsed = validateCelsSnapshot(candidate);
  assert.ok(parsed.jab[0].hurt.length); assert.deepEqual(candidate.jab[0].hurt, []);
  parsed.jab[0].duration = .4;
  assert.equal(candidate.jab[0].duration, .08);
});
