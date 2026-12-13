import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AbilityGate } from '../src/fight/abilities.ts';
import { policyAbilities } from '../src/fight/cpu-policy.ts';
import { type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import type { Fight, MatchConfig } from '../src/fight/types.ts';
import { JABBER_ID, tiedProofRegistry } from './fixtures/proof-fighters.ts';

/**
 * The #697 acceptance example for the move-controller checklist. It is not a
 * rule that every grant must be reachable: it shows the evidence shape a
 * CPU-facing move needs and why human coverage alone does not close it.
 *
 * The human slice starts the granted Boxer jab. The CPU slice stages the
 * existing #633 fixture — a granted, art-complete and currently eligible jab
 * behind the named `officer` policy — and observes that the policy never
 * chooses it. A task that intends this move for the CPU must add the policy
 * path and an observed-start case, or record the owner's explicit decision
 * that the CPU will not use it.
 */
const idle: FightInput = {
  held: { left: false, right: false, down: false, up: false, block: false },
  events: [],
  jump: false,
  dodge: false,
};
const pressLight: FightInput = { ...idle, events: [{ type: 'press', button: 'light' }] };

function staged(match: MatchConfig, fighters = FIGHTERS): { session: FightSession; s: Fight } {
  const s = createFightState('street', false, match, fighters);
  const session = new FightSession('street', false, s, undefined, undefined, fighters);
  s.phase = 'fighting';
  s.countdown = 0;
  return { session, s };
}

test('the #697 human-only case starts the granted jab from human input', () => {
  const { session, s } = staged({ p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'human' } });
  s.player.x = 650;
  s.worker.x = 900;
  session.stepRound({ p1: pressLight, p2: idle });
  for (let i = 0; i < 12 && s.player.action === null; i++) session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.player.action?.kind, 'jab', 'the human light press starts the granted jab');
  session.dispose();
});

test('the #697 CPU case: a granted, eligible jab stays unstarted behind a policy with no decision path', () => {
  const registry = tiedProofRegistry();
  const { session, s } = staged({ p1: 'boxer', p2: JABBER_ID, controllers: { p1: 'human', p2: 'ai' } }, registry);
  s.player.x = 900;
  s.worker.x = 650;
  const gate = new AbilityGate(undefined, registry);

  assert.ok(gate.granted(JABBER_ID).includes('jab'), 'the fixture owns the art-complete jab grant');
  assert.equal(gate.eligible(s, 'p2', 'jab'), true, 'the jab is legal at entry');
  assert.ok(!policyAbilities('officer', 'p2').includes('jab'), 'the named policy declares no jab path');

  for (let i = 0; i < 240; i++) session.stepFrame(idle);
  assert.equal(s.worker.action, null, 'the policy never chooses the granted, eligible jab');
  assert.equal(s.actionSeq, 0, 'no execution id was issued for the unused move');
  session.dispose();
});
