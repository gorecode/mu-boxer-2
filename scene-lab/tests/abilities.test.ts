import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AbilityGate } from '../src/fight/abilities.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { Fight, MatchConfig } from '../src/fight/types.ts';

const gate = new AbilityGate();

function fight(p2: MatchConfig['p2'] = 'worker'): Fight {
  return createFightState('street', false, { p1: 'boxer', p2, controllers: { p1: 'human', p2: 'ai' } });
}

test('grants are explicit per character: the Officer owns walking, the guards, both shots, the dog call, both baton links and both lights, and a defined catalog move grants nothing', () => {
  assert.deepEqual(gate.granted('officer'), ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);

  assert.ok(gate.granted('boxer').includes('jab'));
  assert.ok(!gate.granted('boxer').includes('poke'));
  assert.ok(gate.granted('worker').includes('poke'));
  assert.ok(!gate.granted('worker').includes('jab'));

  const s = fight();
  s.phase = 'fighting';
  assert.equal(gate.allows(s, 'p2', 'poke'), true);
  assert.equal(gate.allows(s, 'p2', 'jab'), false, 'a catalog move outside the Worker declaration is not granted');

  const officer = fight('officer');
  officer.phase = 'fighting';
  assert.equal(gate.allows(officer, 'p2', 'walk'), true, 'the approved walk C grants ground walking');
  assert.equal(gate.allows(officer, 'p2', 'crouch'), true, 'the approved crouch grants the stance (#599)');
  assert.equal(gate.allows(officer, 'p2', 'block'), true, 'the approved guards grant the hold (#599)');
  assert.equal(gate.allows(officer, 'p2', 'shot'), true, 'the default lineup stands inside the shot band');
  assert.equal(gate.allows(officer, 'p2', 'shot'), gate.allows(officer, 'p2', 'walk'), 'both grants read the same live state');
  assert.equal(gate.allows(officer, 'p2', 'shotDown'), true, 'the approved down-aim grants the descending shot (#522)');
  assert.equal(gate.allows(officer, 'p2', 'baton'), true, 'the approved baton single grants the plain heavy (#654)');
  assert.equal(gate.allows(officer, 'p2', 'batonReturn'), false, 'the linked return is granted but never starts alone (#716)');
  assert.equal(gate.allows(officer, 'p2', 'lightLeft'), true, 'the approved left light is a granted standing punch (#651)');
  assert.equal(gate.allows(officer, 'p2', 'lightRight'), true, 'the approved right light is a granted standing punch (#651)');
  for (const ability of ['dash', 'poke', 'jab'] as const) {
    assert.equal(gate.allows(officer, 'p2', ability), false, `${ability} is not granted to the campaign Officer`);
  }
});

test('an incomplete move stays ungranted when its cels reach past the registered drawings', () => {
  const incomplete = {
    ...moves,
    jab: { ...moves.jab, cels: moves.jab.cels.map((cel, index) => index === 0 ? { ...cel, pose: 99 } : cel) },
  } as typeof moves;
  const custom = new AbilityGate(() => incomplete);
  assert.ok(!custom.granted('boxer').includes('jab'));
  assert.ok(custom.granted('boxer').includes('cross'), 'the rest of the declaration stays intact');

  const missing = { ...moves } as Record<string, unknown>;
  delete missing.jab;
  const absent = new AbilityGate(() => missing as unknown as typeof moves);
  assert.ok(!absent.granted('boxer').includes('jab'), 'a missing move definition cannot be granted');
});

test('the Officer reads walking, the guards, the shots and the baton as his available set, and none while hit or down', () => {
  const s = fight('officer');
  s.phase = 'fighting';
  // Range is a policy read, not a gate rule: the shot stays available at every
  // gap and a spent band simply misses (the band itself belongs to the CPU file).
  for (const gap of [100, 320, 700, 1000]) {
    s.worker.x = s.player.x + gap;
    // The neutral stance lists the standing routes only: the crouched kit waits
    // for its held crouch and the linked return for its landed starter (#716).
    assert.deepEqual(gate.available(s, 'p2'), ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerRearKick', 'officerLeadKick'], `gap ${gap}`);

    assert.equal(gate.allows(s, 'p2', 'poke'), false);
    assert.equal(gate.allows(s, 'p2', 'walk'), true);
  }
  // The held crouch opens the crouched kit and closes the standing routes (#716).
  s.worker.x = s.player.x + 320;
  s.worker.crouch = true;
  assert.deepEqual(gate.available(s, 'p2').filter(ability => ability.startsWith('baton') || ability.startsWith('officer')),
    ['batonUpper', 'officerCrouchKick', 'officerSweep', 'officerCrouchPunch'], 'the held crouch answers with the crouched kit');
  s.worker.crouch = false;
  // A landed baton prefix opens the return inside its own link window.
  s.worker.action = { kind: 'baton', time: moves.baton.windup + moves.baton.active - 1e-9, connected: true, result: 'hit', exec: 1 };
  s.p2.series = ['baton'];
  assert.ok(gate.allows(s, 'p2', 'batonReturn'), 'the landed starter opens its link (#716)');
  s.worker.action = null; s.p2.series = [];
  s.worker.x = s.player.x + 320;
  s.worker.stun = .2; s.worker.reaction = 'light';
  assert.deepEqual(gate.available(s, 'p2'), []);
  s.worker.stun = 0; s.worker.reaction = 'down'; s.worker.hp = 0;
  assert.deepEqual(gate.available(s, 'p2'), []);
});

test('a granted action invalidated after selection is refused without an action id or side effects', () => {
  const s = fight();
  s.phase = 'fighting';
  s.player.x = 500; s.worker.x = 800;
  assert.equal(gate.allows(s, 'p1', 'jab'), true, 'the declaration and the neutral state grant the jab');

  // The policy selected the jab, then the authoritative state changed before activation.
  s.player.stun = .25; s.player.reaction = 'heavy';
  let started = false;
  const before = { seq: s.actionSeq, action: s.player.action, x: s.player.x, travel: s.player.travel, hits: s.hits };
  assert.equal(gate.request(s, 'p1', 'jab', () => { started = true; }), false);
  assert.equal(started, false);
  assert.equal(s.actionSeq, before.seq, 'a refused request issues no execution id');
  assert.equal(s.player.action, before.action);
  assert.equal(s.player.x, before.x);
  assert.equal(s.player.travel, before.travel);
  assert.equal(s.hits, before.hits);
});

test('a temporarily blocked granted action becomes available again and starts exactly once', () => {
  const s = fight();
  s.phase = 'fighting';
  s.player.stun = .2; s.player.reaction = 'light';
  assert.equal(gate.allows(s, 'p1', 'jab'), false);
  assert.deepEqual(gate.available(s, 'p1').filter(ability => ability === 'jab'), []);
  s.player.stun = 0; s.player.reaction = null;
  assert.equal(gate.allows(s, 'p1', 'jab'), true);
  let activations = 0;
  assert.equal(gate.request(s, 'p1', 'jab', () => {
    activations++; s.actionSeq++; s.player.action = { kind: 'jab', time: 0, connected: false, exec: s.actionSeq };
  }), true);
  assert.equal(activations, 1);
  assert.equal(s.actionSeq, 1);
  assert.equal(gate.request(s, 'p1', 'jab', () => { activations++; s.actionSeq++; }), false, 'a second request in the same state starts nothing');
  assert.equal(activations, 1);
});

test('available resolves a blocking action into only the legal cancel alternatives', () => {
  const s = fight();
  s.phase = 'fighting';
  s.player.x = 500; s.worker.x = 800;
  s.player.action = { kind: 'jab', time: .1, connected: true, result: 'hit', chain: 0 };
  s.series = ['jab']; s.linkDelay = 0;
  const available = gate.available(s, 'p1');
  assert.ok(available.includes('cross'), 'a recipe continuation stays startable');
  assert.ok(available.includes('leadKick'));
  assert.ok(!available.includes('jab'), 'the same move does not continue its own recipe');
  assert.ok(!available.includes('poke'), 'an ungranted enemy move never appears');
  assert.ok(!available.includes('walk') && !available.includes('block'), 'the action owns the body');
  assert.equal(gate.request(s, 'p1', 'jab', () => { throw new Error('must not activate'); }), false);
});

test('an empty available set is a valid outcome: no activation, no movement, no cooldown', () => {
  const s = fight('officer');
  s.phase = 'fighting';
  s.worker.x = 700;
  const before = { x: s.worker.x, travel: s.worker.travel, dash: s.worker.dashCooldown, action: s.worker.action, seq: s.actionSeq };
  let activations = 0;
  for (const ability of ['dash', 'poke', 'dirtFlick'] as const) {
    assert.equal(gate.request(s, 'p2', ability, () => { activations++; }), false, ability);
  }
  assert.equal(activations, 0);
  assert.deepEqual({ x: s.worker.x, travel: s.worker.travel, dash: s.worker.dashCooldown, action: s.worker.action, seq: s.actionSeq }, before);
});

test('a buffered request refused by a stun starts on the first eligible fixed step, once', () => {
  const s = fight('officer');
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = 760; s.worker.x = 960;
  s.player.facing = 1; s.worker.facing = -1;
  // The subject is the p1 buffer corridor: the Officer's spent magazine and his
  // own close answer stay out of the assertion, which reads the p1 action id.
  s.shot.ammo.worker = 0;
  const session = new FightSession('street', false, s);
  const dt = 1 / 120;
  s.player.stun = 4 * dt; s.player.reaction = 'light';
  s.buffered = { kind: 'jab', remaining: 1 };
  let startedAt = -1;
  for (let step = 0; step < 12; step++) {
    session.step(idleInput(), dt);
    if (s.player.action) { startedAt = step; break; }
    assert.equal(s.actionSeq, 0, 'a refused buffered request issues no action id');
  }
  assert.equal(startedAt, 4, 'the fifth fixed step is the first one without the stun reaction; float residue keeps the fourth blocked');
  assert.equal(s.actionSeq, 1);
  assert.equal(s.player.action?.kind, 'jab');
  assert.equal(s.buffered, null);
});
