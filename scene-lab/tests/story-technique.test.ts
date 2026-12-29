import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, idleInput, moves, pauseFight, resumeFight, stepFight, type Input } from '../src/fight/model.ts';
import { StoryTechnique } from '../src/fight/presentation.ts';

// Use the real action, reaction and contact components against a stationary target.
function duel(distance = 740) {
  const fight = createFight('street', true);
  fight.phase = 'fighting';
  fight.worker.x = fight.player.x + distance;
  const label = new StoryTechnique();
  const outcome = () => label.outcome(fight);
  const step = (input: Partial<Input> = {}) => {
    stepFight(fight, { ...idleInput(), ...input }, 1 / 120);
    label.step(fight);
  };
  return { fight, step, outcome };
}

test('a completed whiff survives a batch of steps but never appears in the gap between piston strikes', () => {
  const { fight, step, outcome } = duel();
  assert.equal(outcome(), undefined);
  step({ attackPressed: 'doublePiston' });
  let between = false;
  for (let i = 0; i < 130 && fight.player.action; i++) {
    const time = fight.player.action.time;
    if (time > .21 && time < .35) between = true;
    assert.equal(outcome(), undefined);
    step();
  }
  assert.ok(between);
  assert.equal(fight.player.action, null);
  assert.ok(fight.events.some(e => e.type === 'miss' && e.target === 'player'));
  for (let i = 0; i < 12; i++) {
    assert.equal(outcome(), undefined);
    step();
  }
  for (let i = 0; i < 4; i++) step();
  assert.equal(outcome(), 'miss');
  for (let i = 0; i < 54; i++) step();
  assert.equal(outcome(), 'miss');
  for (let i = 0; i < 4; i++) step();
  assert.equal(outcome(), undefined);
});

test('an accepted series reports actual contacts, including defense, and never a miss on a cancelled link', () => {
  for (const guard of [true, false]) {
    const { fight, step, outcome } = duel(220);
    if (guard) fight.training.dummy = 'guard';
    step({ attackPresses: ['light', 'light', 'heavy'] });
    assert.deepEqual(fight.comboQueue, ['cross', 'heavy']);
    assert.equal(outcome(), undefined);
    const seen = new Set<string>();
    for (let i = 0; i < 240; i++) {
      step();
      const action = fight.player.action;
      if (!action?.connected) assert.equal(outcome(), undefined);
      else {
        assert.equal(outcome(), guard ? 'block' : 'hit');
        seen.add(action.kind);
      }
    }
    assert.deepEqual([...seen], guard ? ['jab'] : ['jab', 'cross', 'heavy']);
    assert.equal(fight.worker.hp === fight.worker.maxHp, guard);
  }
});

test('an interrupted startup and an enemy miss are not player misses', () => {
  for (const interrupted of [true, false]) {
    const { fight, step, outcome } = duel(interrupted ? 220 : 740);
    if (interrupted) step({ attackPressed: 'heavy' });
    fight.worker.action = { kind: 'poke', time: moves.poke.windup - .01, connected: false };
    let enemyMiss = false;
    for (let i = 0; i < 180; i++) {
      step();
      enemyMiss ||= fight.events.some(e => e.type === 'miss' && e.target === 'worker');
      assert.equal(outcome(), undefined);
    }
    assert.equal(enemyMiss, !interrupted);
    assert.equal(fight.player.hp < fight.player.maxHp, interrupted);
  }
});

test('follow-ups, guard, pause and the end of the round retire a pending or visible miss', () => {
  for (const delay of [1, 21]) for (const reason of ['follow-up', 'guard', 'pause', 'end']) {
    const { fight, step, outcome } = duel();
    step({ attackPressed: 'jab' });
    for (let i = 0; i < 60 && fight.player.action; i++) step();
    for (let i = 0; i < delay; i++) step();
    assert.equal(outcome(), delay === 1 ? undefined : 'miss');
    if (reason === 'follow-up') {
      step({ attackPressed: 'heavy' });
      assert.equal(fight.player.action?.kind, 'heavy');
    } else if (reason === 'guard') {
      step({ block: true });
      assert.ok(fight.player.blocking);
    } else if (reason === 'pause') {
      pauseFight(fight);
      assert.equal(outcome(), undefined);
      resumeFight(fight);
    } else {
      fight.phase = 'ending';
      assert.equal(outcome(), undefined);
      fight.phase = 'countdown';
      fight.time = 0;
    }
    for (let i = 0; i < 20; i++) {
      step();
      assert.equal(outcome(), undefined, reason);
    }
  }
});
