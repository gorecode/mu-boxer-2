import assert from 'node:assert/strict';
import { test } from 'node:test';
import { characterWalkSpeed } from '../src/fight/character.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { type FightInput } from '../src/fight/control-input.ts';
import { UnsupportedCpuSeatError } from '../src/fight/cpu-policy.ts';
import { FIGHTERS, type FighterRegistry } from '../src/fight/fighters.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState, idleInput } from '../src/fight/state.ts';
import type { DirectionFrame, Fight, InputEvent, MatchConfig } from '../src/fight/types.ts';
import { proofRegistry, SCOUT_ID } from './fixtures/proof-fighters.ts';

/**
 * Controller ownership per seat (#544): the model resolves who drives each seat
 * from `match.controllers`, so a CPU seat p1 runs its own character's policy and
 * a human sample addressed to it never reaches the body. Everything here goes
 * through the public fixed-step entries (`stepFrame`, `stepRound`, `step`).
 */
const dt = 1 / 120;

const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput => ({
  held: { left: false, right: false, down: false, up: false, block: false, ...held },
  events,
  jump: false,
  dodge: false,
});
const idle = frame();

/** A live session of one composition, already past the countdown, with the mutable state kept for staging. */
function staged(match: MatchConfig, fighters: FighterRegistry = FIGHTERS, setup?: (s: Fight) => void): { session: FightSession; s: Fight } {
  const s = createFightState('street', false, match, fighters);
  const session = new FightSession('street', false, s, undefined, undefined, fighters);
  s.phase = 'fighting'; s.countdown = 0;
  setup?.(s);
  return { session, s };
}

test('an Officer CPU seat p1 walks on his own policy while the p1 sample is ignored', () => {
  const { session, s } = staged({ p1: 'officer', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS, state => {
    state.player.x = 430; state.worker.x = 1200;
    state.shot.ammo.player = 0; // the walk contract runs on a spent magazine; the shot has its own test below
  });
  const startX = s.player.x;
  let walked = false;
  for (let i = 0; i < 120; i++) {
    // The p1 sample asks for the opposite direction and presses a button: a CPU seat reads neither.
    session.stepRound({ p1: frame({ left: true }, [{ type: 'press', button: 'light' }]), p2: idle });
    if (i === 60) {
      walked = s.player.walk !== null;
      assert.equal(s.player.velocity, characterWalkSpeed('officer'), 'the CPU seat walks at the declared catalog speed');
    }
  }
  assert.ok(s.player.x > startX, 'the CPU Officer closes the distance on his own policy');
  assert.ok(walked, 'the walk cycle of the CPU seat is live');
  assert.equal(s.player.action, null, 'the dropped press starts nothing');
  assert.equal(s.buffered, null, 'the dropped press leaves no buffered request');
  assert.deepEqual(s.comboQueue, []);
  assert.equal(s.actionSeq, 0, 'no execution id was issued for the seat');
  assert.equal(s.worker.x, 1200, 'the human p2 seat stays where its own sample leaves it');
  session.dispose();
});

test('a human Officer seat p1 still answers its own sample and never moves on its own', () => {
  const { session, s } = staged({ p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS, state => {
    state.player.x = 430; state.worker.x = 1200;
  });
  const x0 = s.player.x;
  for (let i = 0; i < 30; i++) session.stepRound({ p1: frame({ right: true }), p2: idle });
  const walked = Math.abs(s.player.x - x0);
  const declared = characterWalkSpeed('officer') * 30 * dt;
  assert.ok(s.player.x > x0, 'the human seat walks by its own sample');
  assert.ok(Math.abs(walked - declared) < 1, `the declared catalog speed drives the walk (${walked} vs ${declared})`);
  const rest = s.player.x;
  for (let i = 0; i < 60; i++) session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.player.x, rest, 'a human seat is never driven by a policy');
  session.dispose();
});

test('a policy-less registry fighter in the CPU seat p1 stays neutral under every p1 command', () => {
  const registry = proofRegistry('walk');
  const { session, s } = staged({ p1: SCOUT_ID, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, registry, state => {
    state.player.x = 430; state.worker.x = 1200;
  });
  for (let i = 0; i < 60; i++) {
    session.stepRound({
      p1: frame({ right: true, down: true, block: true }, [{ type: 'press', button: 'light' }, { type: 'attack', kind: 'jab' }]),
      p2: idle,
    });
  }
  assert.equal(s.player.x, 430, 'the CPU seat does not walk on a human sample');
  assert.equal(s.player.action, null, 'the neutral policy starts nothing');
  assert.equal(s.player.blocking, false);
  assert.equal(s.player.crouch, false);
  assert.equal(s.buffered, null);
  assert.deepEqual(s.comboQueue, []);
  assert.equal(s.actionSeq, 0, 'no execution id was issued');
  assert.equal(session.inputTrace, null, 'a CPU seat consumes no traced presses');
  assert.equal(session.inputTraceOf('p1'), null);
  // The legacy DTO entry isolates the same seat.
  const before = { x: s.player.x, seq: s.actionSeq };
  for (let i = 0; i < 30; i++) session.step({ ...idleInput(), right: true, attackPressed: 'jab' }, dt);
  assert.equal(s.player.x, before.x, 'the legacy step entry drives no CPU seat');
  assert.equal(s.actionSeq, before.seq);
  session.dispose();

  // The same registry and staging with a human p1 walks: the isolation above is the
  // controller, not the declaration.
  const human = staged({ p1: SCOUT_ID, p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, registry, state => {
    state.player.x = 430; state.worker.x = 1200;
  });
  for (let i = 0; i < 60; i++) human.session.stepRound({ p1: frame({ right: true }), p2: idle });
  assert.ok(human.s.player.x > 430, 'a human seat of the same fighter walks on the same sample');
  human.session.dispose();
});

test('the CPU Officer in seat p1 fires from his own magazine on his own cadence', () => {
  const { session, s } = staged({ p1: 'officer', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS, state => {
    state.player.x = 600; state.worker.x = 1000; // inside the hold band and inside the forward shot band
  });
  assert.equal(session.shotOf('p1').ammo, combatData.shot.magazine);
  let released = false;
  for (let i = 0; i < 120 && !released; i++) {
    session.stepRound({ p1: frame({ left: true }, [{ type: 'press', button: 'heavy' }]), p2: idle });
    released = s.events.some(event => event.type === 'shot' && event.shot?.phase === 'release' && event.shot?.owner === 'player');
  }
  assert.ok(released, 'the CPU seat p1 releases its own shot');
  assert.equal(session.shotOf('p1').ammo, combatData.shot.magazine - 1, 'the shot spends the seat\'s own magazine');
  assert.equal(session.shotOf('p2').ammo, combatData.shot.magazine, 'the other seat keeps its cartridges');
  assert.ok(s.cooldowns.shot.player > s.time, 'the release armed the seat\'s own shot cooldown');
  assert.equal(s.cooldowns.shot.worker, 0);
  assert.ok(s.cooldowns.dogSummon.player > s.time, 'the CPU call armed its own dog timer');
  assert.notEqual(s.cooldowns.dogSummon.player, s.cooldowns.shot.player, 'the two timers stay independent');
  for (let i = 0; i < 140 && s.worker.hp === s.worker.maxHp; i++) {
    session.stepRound({ p1: frame({}, []), p2: idle });
  }
  assert.ok(s.worker.hp < s.worker.maxHp, 'the travelled release lands on the opposing body');
  session.dispose();
});

test('a human seat p1 keeps operating against a human and against a CPU opponent', () => {
  for (const p2Controller of ['human', 'ai'] as const) {
    const { session, s } = staged({ p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: p2Controller } }, FIGHTERS, state => {
      state.player.x = 500; state.worker.x = 1200;
      state.shot.ammo.worker = 0; // the opponent's walk contract runs on a spent magazine
    });
    const step = (input: FightInput): void => {
      if (p2Controller === 'human') session.stepRound({ p1: input, p2: idle });
      else session.stepFrame(input);
    };
    for (let i = 0; i < 60; i++) step(frame({ right: true }));
    assert.ok(s.player.x > 500, `the human seat p1 walks on its own sample (${p2Controller} opponent)`);
    if (p2Controller === 'ai') assert.ok(s.worker.x < 1200, 'the CPU opponent approaches on its own policy');
    else assert.equal(s.worker.x, 1200, 'a human opponent stays where its own sample leaves it');
    // The human seat still starts its granted moves from its own presses.
    step(frame({}, [{ type: 'press', button: 'light' }]));
    for (let i = 0; i < 12 && s.player.action === null; i++) step(idle);
    assert.equal(s.player.action?.kind, 'jab', 'the human p1 seat keeps its command path');
    session.dispose();
  }
});

test('a round with two CPU seats advances through the fixed-step entry', () => {
  const { session, s } = staged({ p1: 'officer', p2: 'officer', controllers: { p1: 'ai', p2: 'ai' } }, FIGHTERS, state => {
    state.player.x = 300; state.worker.x = 1400;
    state.shot.ammo.player = 0; state.shot.ammo.worker = 0;
  });
  assert.throws(() => session.stepRound({ p1: idle, p2: idle }), /human seat p2/, 'the two-sample entry still requires a human p2');
  for (let i = 0; i < 120; i++) session.stepFrame(frame({ left: true }));
  assert.ok(s.player.x > 300, 'the p1 policy acts on its own seat');
  assert.ok(s.worker.x < 1400, 'the p2 policy acts on its own seat');
  session.dispose();
});

test('a named policy that does not drive seat p1 is a named refusal, never a brain on the other seat', () => {
  const state = createFightState('street', false, { p1: 'worker', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } });
  assert.throws(() => new FightSession('street', false, state), UnsupportedCpuSeatError,
    'the Worker policy owns the p2 brain state, so a p1 CPU seat is refused by name');
  // The same fighter as the CPU seat p2 keeps building and stepping.
  const { session, s } = staged({ p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS, state => {
    state.player.x = 500; state.worker.x = 1200;
  });
  for (let i = 0; i < 240; i++) session.stepFrame(idle);
  assert.ok(s.worker.x < 1200, 'the campaign Worker policy still drives seat p2');
  session.dispose();
});

test('a CPU seat p1 keeps running its own getup policy after a knockdown', () => {
  const { session, s } = staged({ p1: 'boxer', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS, state => {
    state.player.x = 500; state.worker.x = 900;
  });
  // A hand-staged knockdown of the CPU seat: the body must rise on the seat's own
  // wake-up rule instead of lying forever.
  s.player.reaction = 'down'; s.player.y = 0; s.player.stun = 0;
  s.getup.state = { phase: 'down', armed: false, landing: s.time, deadline: null, progress: 0 };
  for (let i = 0; i < 240 && s.getup.state !== null; i++) session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.getup.state, null, 'the CPU seat p1 rises through its own getup policy');
  assert.equal(s.player.reaction, null);
  assert.equal(s.player.x, 500, 'the neutral policy starts nothing after the rise');
  session.dispose();
});
