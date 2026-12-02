import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, idleInput, pauseFight, resumeFight, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { moves, type Attack } from '../src/fight/moves.ts';
import { combatData } from '../src/fight/combat-data.ts';

const dt = 1 / 120;
/** One key of the ground series: J, K, N, M and the down + K uppercut. */
type Key = 'J' | 'K' | 'N' | 'M' | 'dK';
const patch = (key: Key): Partial<Input> => key === 'J' ? { attackPressed: 'light' as never }
  : key === 'K' ? { attackPressed: 'heavy' }
    : key === 'N' ? { attackPressed: 'leadKick' }
      : key === 'M' ? { attackPressed: 'rearKick' }
        : { down: true, heavy: true };

function ready(lightHand: 'jab' | 'cross' = 'jab', distance = 240, facing: 1 | -1 = 1, wall = false): Fight {
  const s = createFight('street', true); s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0; s.training.dummy = 'after-hit';
  s.worker.x = wall ? facing === 1 ? 1385 : 215 : 1000; s.player.x = s.worker.x - facing * distance;
  s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1; s.lightHand = lightHand;
  return s;
}
function drain(s: Fight, log: string[]): void {
  for (const event of s.events) if (event.attack) log.push(`${event.type}:${event.attack}`);
}
/** Presses the keys with a fixed rhythm and returns the action/contact log plus the final state. */
function series(s: Fight, keys: Key[], gapMs = 100): { log: string[]; hits: number; hp: number; combo: number } {
  const log: string[] = [];
  const gap = Math.max(1, Math.round(gapMs / 1000 / dt));
  for (const [index, key] of keys.entries()) {
    stepFight(s, { ...idleInput(), ...patch(key) }, dt); drain(s, log);
    for (let i = 0; i < gap; i++) { stepFight(s, idleInput(), dt); drain(s, log); }
    if (keys[index + 1] === undefined) { for (let i = 0; i < 200; i++) { stepFight(s, idleInput(), dt); drain(s, log); } }
  }
  return { log, hits: s.hits, hp: s.worker.hp, combo: s.combo };
}
const hits = (log: string[]): string[] => log.filter(event => event.startsWith('hit:')).map(event => event.slice(4));

const recipes: [string, Key[], number, Attack[]][] = [
  ['JJK jab', ['J', 'J', 'K'], 204, ['jab', 'cross', 'heavy']],
  ['JJK cross', ['J', 'J', 'K'], 204, ['cross', 'jab', 'heavy']],
  ['JNM', ['J', 'N', 'M'], 199, ['jab', 'leadKick', 'rearKick']],
  ['JNM cross', ['J', 'N', 'M'], 198, ['cross', 'leadKick', 'rearKick']],
  ['JJNM', ['J', 'J', 'N', 'M'], 190, ['jab', 'cross', 'leadKick', 'rearKick']],
  ['JJNM cross', ['J', 'J', 'N', 'M'], 190, ['cross', 'jab', 'leadKick', 'rearKick']],
  ['JKdK', ['J', 'K', 'dK'], 191, ['jab', 'heavy', 'upper']],
  ['JKdK cross', ['J', 'K', 'dK'], 190, ['cross', 'heavy', 'upper']],
];

test('all four ground recipes connect from both starting hands, facings, distances and walls', () => {
  for (const [label, keys, hp, expected] of recipes) {
    for (const facing of [1, -1] as const) for (const distance of [200, 305]) for (const wall of [false, true]) {
      const s = ready(label.endsWith('cross') ? 'cross' : 'jab', distance, facing, wall);
      const run = series(s, keys);
      assert.deepEqual(hits(run.log), expected, `${label} facing=${facing} distance=${distance} wall=${wall}`);
      assert.equal(run.hp, hp, `${label} damage`);
      assert.equal(run.combo, expected.length);
      assert.equal(s.training.gap, false);
      assert.equal(s.player.action, null, 'control returns after the series');
      assert.equal(s.worker.hp, hp);
    }
  }
});

test('rhythmic presses between 60 and 220 ms still form the series; a single early press batch works too', () => {
  for (const gap of [60, 100, 160, 220]) {
    assert.equal(series(ready(), ['J', 'J', 'K'], gap).hits, 3, `JJK gap ${gap}`);
    assert.equal(series(ready(), ['J', 'J', 'N', 'M'], gap).hits, 4, `JJNM gap ${gap}`);
  }
  // Four device presses inside one model step keep order through the same command path.
  const s = ready();
  stepFight(s, { ...idleInput(), events: [
    { type: 'press', button: 'light' }, { type: 'press', button: 'light' },
    { type: 'press', button: 'leadKick' }, { type: 'press', button: 'rearKick' },
  ] }, dt);
  for (let i = 0; i < 240; i++) stepFight(s, idleInput(), dt);
  assert.equal(s.hits, 4); assert.equal(s.worker.hp, 190); assert.equal(s.combo, 4);
});

test('holding a button never repeats a link and an extra button after the ending starts nothing', () => {
  const held = ready(); for (let i = 0; i < 120; i++) stepFight(held, { ...idleInput(), light: true }, dt);
  assert.equal(held.hits, 1); assert.equal(held.comboQueue.length, 0);
  const extra = series(ready(), ['J', 'J', 'K', 'dK']);
  assert.deepEqual(hits(extra.log), ['jab', 'cross', 'heavy']);
  assert.equal(extra.hp, 204);
  const extraMixed = series(ready(), ['J', 'J', 'N', 'M', 'K']);
  assert.deepEqual(hits(extraMixed.log), ['jab', 'cross', 'leadKick', 'rearKick']);
});

test('the first block or whiff drops the tail instead of firing delayed follow-ups', () => {
  const blocked = ready(); blocked.training.dummy = 'guard';
  series(blocked, ['J', 'J', 'K']);
  assert.equal(blocked.hits, 0); assert.equal(blocked.worker.hp, 240); assert.deepEqual(blocked.comboQueue, []);
  const whiff = ready('jab', 600); whiff.training.dummy = 'idle';
  const run = series(whiff, ['J', 'J', 'K']);
  assert.deepEqual(hits(run.log), []); assert.deepEqual(whiff.comboQueue, []); assert.equal(whiff.hits, 0);
});

test('pausing, taking a hit or a side change different from the recipe tail clears the planned follow-ups', () => {
  const paused = ready(); stepFight(paused, { ...idleInput(), attackPressed: 'light' as never }, dt); paused.phase = 'fighting';
  stepFight(paused, { ...idleInput(), attackPressed: 'light' as never }, dt);
  stepFight(paused, { ...idleInput(), attackPressed: 'heavy' }, dt);
  assert.ok(paused.comboQueue.length > 0);
  pauseFight(paused); stepFight(paused, idleInput(), dt); resumeFight(paused);
  for (let i = 0; i < 120; i++) stepFight(paused, idleInput(), dt);
  // The first press still lands on its own; the queued links that pause cleared never fire.
  assert.equal(paused.hits, 1); assert.deepEqual(paused.comboQueue, []);

  const hit = ready(); stepFight(hit, { ...idleInput(), attackPressed: 'light' as never }, dt);
  for (let i = 0; i < 12; i++) stepFight(hit, idleInput(), dt);
  assert.equal(hit.hits, 1);
  stepFight(hit, { ...idleInput(), attackPressed: 'light' as never }, dt);
  stepFight(hit, { ...idleInput(), attackPressed: 'heavy' }, dt);
  assert.ok(hit.comboQueue.length > 0);
  hit.worker.action = { kind: 'sweep', time: moves.sweep.windup - .005, connected: false };
  for (let i = 0; i < 40; i++) stepFight(hit, idleInput(), dt);
  assert.equal(hit.hits, 1, 'no queued link fires after the player is hit');
  assert.deepEqual(hit.comboQueue, []);

  const swap = ready(); stepFight(swap, { ...idleInput(), attackPressed: 'light' as never }, dt);
  for (let i = 0; i < 12; i++) stepFight(swap, idleInput(), dt);
  stepFight(swap, { ...idleInput(), attackPressed: 'light' as never }, dt);
  stepFight(swap, { ...idleInput(), attackPressed: 'heavy' }, dt);
  assert.ok(swap.comboQueue.length > 0);
  // The target crosses to the other side while the hero is free: the relative command tail is dropped.
  swap.worker.x = swap.player.x - 200; swap.player.action = null; swap.player.stop = 0;
  stepFight(swap, idleInput(), dt);
  assert.equal(swap.player.facing, -1); assert.deepEqual(swap.comboQueue, []); assert.equal(swap.buffered, null);
});

test('a finished fight keeps its last contact and a restart starts from a clean series', () => {
  // Training floors the dummy at 1 HP, so the third contact ends the series without a KO or a delayed link.
  const s = ready(); s.worker.hp = 30;
  const run = series(s, ['J', 'J', 'K']);
  assert.equal(run.hp, 1); assert.equal(s.phase, 'fighting');
  const before = s.hits; for (let i = 0; i < 60; i++) stepFight(s, idleInput(), dt);
  assert.equal(s.hits, before); assert.deepEqual(s.comboQueue, []);

  // A real fight ends at zero and emits no contact after the result.
  const ko = createFight('street', false); ko.phase = 'fighting'; ko.worker.x = 1000; ko.player.x = 760;
  ko.player.facing = 1; ko.worker.facing = -1; ko.worker.hp = 8; ko.brain.timer = 1e9; ko.aiWait = 1e9;
  series(ko, ['J', 'J', 'K']);
  const phase = ko.phase as Fight['phase'];
  assert.equal(ko.worker.hp, 0); assert.ok(phase === 'ending' || phase === 'win');
  const contacts = ko.hits; for (let i = 0; i < 120; i++) stepFight(ko, idleInput(), dt);
  assert.equal(ko.hits, contacts);

  const fresh = createFight('street', true); fresh.phase = 'fighting';
  assert.deepEqual(fresh.comboQueue, []); assert.deepEqual(fresh.series, []); assert.equal(fresh.linkDelay, 0);
});

test('damage comes from the data table, stays inside the declared budgets and rewards the fourth press', () => {
  const workerHp = createFight('street', true).worker.maxHp;
  const percent = (damage: number): number => damage / workerHp * 100;
  const jjk = series(ready(), ['J', 'J', 'K']);
  const jnm = series(ready(), ['J', 'N', 'M']);
  const jjnm = series(ready(), ['J', 'J', 'N', 'M']);
  const jkdk = series(ready(), ['J', 'K', 'dK']);
  const damage = (hp: number): number => workerHp - hp;
  // The #183 budgets were authored against the 120 HP bars; the #182 pools doubled, so the series
  // shares halve with them while each link stays below its own solo hit (90%).
  assert.ok(percent(damage(jjk.hp)) >= 14 && percent(damage(jjk.hp)) <= 16.5, `JJK ${percent(damage(jjk.hp))}%`);
  assert.ok(percent(damage(jnm.hp)) >= 16 && percent(damage(jnm.hp)) <= 18.5, `JNM ${percent(damage(jnm.hp))}%`);
  assert.ok(percent(damage(jjnm.hp)) >= 19.5 && percent(damage(jjnm.hp)) <= 22, `JJNM ${percent(damage(jjnm.hp))}%`);
  assert.ok(percent(damage(jkdk.hp)) >= 19 && percent(damage(jkdk.hp)) <= 21.5, `JKdK ${percent(damage(jkdk.hp))}%`);
  assert.ok(damage(jjnm.hp) > damage(jjk.hp), 'the fourth press of the same two-light start rewards more');
  assert.ok(damage(jjnm.hp) < 4 * moves.heavy.damage, 'a four-hit series is not four full heavy hits');
  assert.deepEqual(combatData.commands.combo.damage.cross, 9);
});

test('a series started after a previous confirmed series and a single whiff still uses the next hands', () => {
  const s = ready();
  assert.equal(series(s, ['J', 'J', 'K']).hits, 3);
  // The after-hit dummy keeps its guard after a series; the next series runs against a passive dummy.
  for (let i = 0; i < 120; i++) stepFight(s, idleInput(), dt);
  assert.equal(s.player.action, null);
  s.training.dummy = 'idle';
  // The heavy hand toggles but the light hand is back on the jab; the next series starts clean.
  const next = series(s, ['J', 'N', 'M']);
  assert.deepEqual(hits(next.log.slice(-6)), ['jab', 'leadKick', 'rearKick']);
  assert.equal(s.hits, 6);

  const whiff = ready(); whiff.training.dummy = 'idle'; whiff.worker.x = whiff.player.x + 600;
  stepFight(whiff, { ...idleInput(), attackPressed: 'light' as never }, dt);
  for (let i = 0; i < 120; i++) stepFight(whiff, idleInput(), dt);
  assert.equal(whiff.hits, 0); assert.equal(whiff.lightHand, 'cross');
  whiff.worker.x = whiff.player.x + 240; whiff.training.dummy = 'after-hit';
  const recovered = series(whiff, ['J', 'J', 'K']);
  assert.deepEqual(hits(recovered.log), ['cross', 'jab', 'heavy']);
  assert.equal(whiff.worker.hp, 204);
});

test('a link after the hit uses its own startup, not a restarted idle, and the uppercut stays in place', () => {
  const s = ready();
  let first = 0, last = 0, steps = 0, upperX: number | null = null;
  for (const key of ['J', 'K', 'dK'] as Key[]) {
    stepFight(s, { ...idleInput(), ...patch(key) }, dt); steps++;
    for (const event of s.events) if (event.type === 'hit' && event.attack) { if (!first) first = steps; last = steps; }
    for (let i = 0; i < 12; i++) {
      stepFight(s, idleInput(), dt); steps++;
      for (const event of s.events) if (event.type === 'hit' && event.attack) { if (!first) first = steps; last = steps; }
    }
  }
  for (let i = 0; i < 120; i++) {
    stepFight(s, idleInput(), dt); steps++;
    if (upperX === null && s.player.action?.kind === 'upper') upperX = s.player.x;
    for (const event of s.events) if (event.type === 'hit' && event.attack) { if (!first) first = steps; last = steps; }
  }
  assert.equal(s.hits, 3);
  assert.notEqual(upperX, null);
  assert.equal(s.player.x, upperX, 'the uppercut transition does not shift the hero');
  // The early JJK series lands its last contact within the declared window, hitstop included.
  const early = ready(); first = 0; last = 0; steps = 0;
  for (const key of ['J', 'J', 'K'] as Key[]) {
    stepFight(early, { ...idleInput(), ...patch(key) }, dt); steps++;
    for (const event of early.events) if (event.type === 'hit' && event.attack) { if (!first) first = steps; last = steps; }
    for (let i = 0; i < 4; i++) {
      stepFight(early, idleInput(), dt); steps++;
      for (const event of early.events) if (event.type === 'hit' && event.attack) { if (!first) first = steps; last = steps; }
    }
  }
  for (let i = 0; i < 120; i++) {
    stepFight(early, idleInput(), dt); steps++;
    for (const event of early.events) if (event.type === 'hit' && event.attack) { last = steps; }
  }
  assert.ok((last - first) / 120 >= .3 && (last - first) / 120 <= .5, `JJK span ${((last - first) / 120).toFixed(3)}s`);

  // The four-hit mixed series lands inside its own declared window, early input and hitstop included.
  const mixed = ready(); first = 0; last = 0; steps = 0;
  for (const key of ['J', 'J', 'N', 'M'] as Key[]) {
    stepFight(mixed, { ...idleInput(), ...patch(key) }, dt); steps++;
    for (const event of mixed.events) if (event.type === 'hit' && event.attack) { if (!first) first = steps; last = steps; }
    for (let i = 0; i < 4; i++) {
      stepFight(mixed, idleInput(), dt); steps++;
      for (const event of mixed.events) if (event.type === 'hit' && event.attack) { if (!first) first = steps; last = steps; }
    }
  }
  for (let i = 0; i < 120; i++) {
    stepFight(mixed, idleInput(), dt); steps++;
    for (const event of mixed.events) if (event.type === 'hit' && event.attack) { last = steps; }
  }
  assert.equal(mixed.hits, 4);
  const span = (last - first) / 120;
  assert.ok(span >= .5 && span <= .75, `JJNM span ${span.toFixed(3)}s`);
});
