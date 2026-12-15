import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFallbackPose, idleFallbackStatePose } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { FIGHTERS, fighterRoster, fighterVitals, hasNamedPolicy } from '../src/fight/fighters.ts';
import { STORY_DUMMY_POSE_REGISTRATION, registeredPose } from '../src/fight/pose-registration.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

interface Fixture {
  session: FightSession;
  s: Fight;
  /** The human Boxer (seat p1). */
  boxer: Fight['player'];
  /** The CPU dummy (seat p2, neutral policy). */
  dummy: Fight['player'];
}

/**
 * A fresh fighting fixture with the passive dummy as the CPU seat p2 and the
 * Boxer driven by real samples. The Boxer stands `gap` away from the dummy,
 * both facing each other, exactly like the story host stages the pair.
 */
function fixture(difficulty: 'warmup' | 'street', gap: number): Fixture {
  const match: MatchConfig = { p1: 'boxer', p2: 'story-dummy', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState(difficulty, false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.player, dummy: s.worker };
}

/** One production step: the sample reaches seat p1 only, the CPU seat runs the neutral policy. */
function step(f: Fixture, boxer: FightInput = idleFightInput()): FightEvent[] {
  f.session.stepFrame(boxer);
  return [...(f.s.events as FightEvent[])];
}

/** Whether the dummy seat committed any voluntary state right now. */
function voluntary(f: Fixture): boolean {
  const d = f.dummy;
  return d.action !== null || d.walk !== null || d.blocking || d.crouch || d.dash !== null || d.dodge > 0;
}

/** Walks the Boxer until the bodies stand `standoff` apart, with real held input. */
function approach(f: Fixture, standoff = 210, limit = 1500): void {
  for (let i = 0; i < limit && Math.abs(f.dummy.x - f.boxer.x) > standoff; i++) {
    step(f, frame({ right: true }));
  }
}

/** Backs the Boxer away until the bodies stand `standoff` apart. */
function retreat(f: Fixture, standoff: number, limit = 1500): void {
  for (let i = 0; i < limit && Math.abs(f.dummy.x - f.boxer.x) < standoff; i++) {
    step(f, frame({ left: true }));
  }
}

interface HitReport { events: FightEvent[] }

/** Presses one attack button and waits for the action to finish; returns the collected events. */
function strike(f: Fixture, button: PressButton, held: Partial<DirectionFrame> = {}): HitReport {
  const events = step(f, frame(held, [press(button)]));
  for (let i = 0; i < 240 && f.boxer.action !== null; i++) events.push(...step(f, frame(held)));
  return { events };
}

/** Steps until the dummy's reaction, hurt flash and stun clear, or the round leaves the fight. */
function settle(f: Fixture): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 400 && f.s.phase === 'fighting' && (f.dummy.reaction !== null || f.dummy.hurt > 0 || f.dummy.stun > 0); i++) {
    events.push(...step(f));
  }
  return events;
}

test('the story dummy registers as a strictly passive, picker-less identity', () => {
  assert.deepEqual([...FIGHTERS.ids].filter(id => id === 'story-dummy'), ['story-dummy']);
  assert.deepEqual(fighterRoster().filter(id => id === 'story-dummy'), [], 'the dummy stays out of the player-facing rosters');
  const d = FIGHTERS.descriptor('story-dummy');
  assert.deepEqual(d.commands, [], 'no answered buttons: the human contract refuses every press');
  assert.deepEqual(d.grants, [], 'no grants: every voluntary request resolves to idle');
  assert.equal(d.policy, undefined, 'no named policy: the CPU seat runs the generic neutral default');
  assert.equal(hasNamedPolicy('story-dummy'), false);
  assert.equal(d.getup, 'natural', 'a downed dummy takes the shared natural rise');
  assert.equal(d.roster, false);
  assert.equal(d.picker, false, 'the public versus and practice pickers keep their existing choices');
  assert.deepEqual(fighterVitals('story-dummy'), { hp: 90, walkSpeed: 320 }, 'health lives in the normal catalog fighter data');
  assert.equal(d.art.spriteSet, 'storyDummy');
  assert.deepEqual(d.art.idle, { poses: [0], durationsMs: [1] });
  assert.deepEqual(d.art.states, { hurt: 1 }, 'the dedicated taking-hit drawing is the declared reaction pose');
  assert.equal(d.art.reactions, 'idle');
  // The pose registration binds both approved drawings to their measured envelopes.
  const rest = registeredPose(STORY_DUMMY_POSE_REGISTRATION, 0);
  assert.deepEqual(rest.contact, { table: 'storyDummy' });
  const hit = registeredPose(STORY_DUMMY_POSE_REGISTRATION, 1);
  assert.deepEqual(hit.contact, { table: 'storyDummyStates', entry: 1 });
});

test('the dummy keeps the real measured body and leg zones of its approved scale in both facings', () => {
  const legs = combatData.geometry.storyDummy[0]!, body = combatData.geometry.storyDummy[1]!, head = combatData.geometry.storyDummy[2]!;
  assert.equal(legs.bottom, 0, 'the leg zone starts at the ground line');
  assert.ok(legs.top > 150 && legs.top < 300, 'the leg zone covers the real legs band');
  assert.ok(body.bottom === legs.top && head.bottom === body.top, 'the three measured bands stack without gaps');
  assert.ok(legs.right > legs.left && body.right > 80, 'the zones keep the measured silhouette width');
  for (const gap of [430, 1170 - 430]) {
    const f = fixture('street', gap);
    const hurt = fighterGeometry(f.dummy, true, undefined, 'story-dummy');
    assert.equal(hurt.hurt.length, 3);
    const [worldLegs, worldBody, worldHead] = hurt.hurt;
    assert.ok(Math.abs(worldLegs!.bottom - f.dummy.y) < 1e-9 && Math.abs(worldLegs!.top - 235) < 1e-9, 'the leg zone maps to the ground line');
    assert.ok(Math.abs(worldBody!.bottom - 235) < 1e-9 && Math.abs(worldBody!.top - 497) < 1e-9);
    assert.ok(Math.abs(worldHead!.bottom - 497) < 1e-9 && Math.abs(worldHead!.top - 590) < 1e-9);
    const inner = Math.min(worldLegs!.left, worldLegs!.right), outer = Math.max(worldLegs!.left, worldLegs!.right);
    assert.ok(Math.abs((outer - inner) - (84.5 + 78.1)) < 0.2, 'the leg zone keeps the measured width across the anchor');
    assert.ok(hurt.hit.length === 0, 'the passive dummy owns no strike art');
    f.session.dispose();
  }
});

test('the idle dummy starts nothing at far range or on approach, on both difficulties', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = fixture(difficulty, 700);
    const hp = f.dummy.hp;
    const events: FightEvent[] = [];
    // Every ordinary Boxer answer whiffs from out of reach.
    for (const button of ['light', 'heavy', 'leadKick', 'rearKick'] as const) {
      events.push(...strike(f, button).events);
    }
    // The Boxer walks all the way into body contact holding forward: the shared
    // collision response separates the bodies and nothing scores.
    approach(f, 150);
    for (let i = 0; i < 120; i++) events.push(...step(f, frame({ right: true })));
    // A strike from the body-contact range would land, so step back out first and
    // confirm the mid range still whiffs; then wait past any recovery.
    retreat(f, 420);
    events.push(...strike(f, 'heavy').events);
    for (let i = 0; i < 240; i++) events.push(...step(f));
    assert.equal(f.dummy.hp, hp, 'a whiff, an approach or a body contact changes no health');
    assert.equal(idleFallbackStatePose('story-dummy', f.dummy, FIGHTERS), null, 'no declared reaction pose while unhit');
    assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 0, 'the dummy draws its rest pose');
    assert.equal(f.dummy.reaction, null);
    assert.equal(f.dummy.stun, 0);
    assert.equal(voluntary(f), false, 'no voluntary action, walk, guard, crouch, dash or dodge');
    assert.equal(events.filter(event => event.type === 'hit' && event.target === 'player').length, 0,
      'no outgoing hit reaches the Boxer on approach or after recovery');
    f.session.dispose();
  }
});

test('a legal hit spends health on the dedicated hurt drawing and the forced pushback, then returns to idle', () => {
  const f = fixture('street', 240);
  approach(f);
  const before = { hp: f.dummy.hp, x: f.dummy.x };
  const { events } = strike(f, 'light');
  const hits = events.filter(event => event.type === 'hit' && event.target === 'worker');
  assert.equal(hits.length, 1, 'the jab lands exactly once');
  assert.equal(f.dummy.hp, before.hp - 9, 'the ordinary jab damage applies');
  assert.equal(idleFallbackStatePose('story-dummy', f.dummy, FIGHTERS), 1, 'the taking-hit drawing is the live reaction pose');
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 1);
  // Forced movement is physics, not an authored command: the body moves with no
  // walk cycle, action, guard or crouch of its own.
  assert.ok(Math.abs(f.dummy.x - before.x) > 2, 'the contact pushes the dummy back');
  assert.equal(f.dummy.walk, null, 'the displacement carries no walk cycle');
  assert.equal(voluntary(f), false, 'the pushback is the ordinary collision response');
  const pushed = Math.abs(f.dummy.x - before.x);
  settle(f);
  assert.equal(f.dummy.reaction, null, 'the reaction clears');
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 0, 'the dummy returns to its rest pose');
  assert.ok(Math.abs(f.dummy.x - before.x) >= pushed - 1e-9, 'the pushed body never walks back on its own');
  f.session.dispose();
});

test('a whiff out of reach leaves the dummy idle', () => {
  const f = fixture('street', 400);
  const { events } = strike(f, 'heavy');
  assert.equal(events.filter(event => event.type === 'hit').length, 0, 'the heavy whiffs');
  assert.equal(f.dummy.hp, 90);
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 0);
  assert.equal(f.dummy.reaction, null);
  f.session.dispose();
});

test('a knockdown uses the shared down state and the natural rise back to idle', () => {
  const f = fixture('street', 240);
  approach(f);
  // ↓ + back + the front-kick button: the approved grounded sweep knocks down.
  const { events } = strike(f, 'leadKick', { down: true, left: true });
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'worker'), 'the sweep lands');
  assert.equal(f.dummy.reaction, 'down', 'the shared knockdown reaction applies');
  assert.equal(f.dummy.y, 0, 'the sweep keeps the body grounded');
  settle(f);
  assert.equal(f.dummy.reaction, null, 'the natural rise ends the knockdown');
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 0, 'the dummy stands back in its rest pose');
  assert.ok(f.dummy.hp < 90, 'the knockdown carried its ordinary damage');
  f.session.dispose();
});

test('a few ordinary Boxer hits take the dummy through the usual KO to the result', () => {
  const f = fixture('street', 620);
  approach(f);
  const ordinary: readonly PressButton[] = ['light', 'light', 'heavy'];
  let landed = 0;
  for (let round = 0; round < 24 && f.s.phase === 'fighting'; round++) {
    approach(f);
    const hp = f.dummy.hp;
    strike(f, ordinary[round % ordinary.length]!);
    if (f.dummy.hp < hp) landed++;
    settle(f);
  }
  assert.ok(landed >= 4 && landed <= 9, `the placeholder keeps a short path to KO: ${landed} ordinary hits`);
  assert.ok(f.s.ending, 'the finishing hit reaches the shared ending');
  assert.equal(f.s.ending!.reason, 'ko');
  assert.equal(f.dummy.hp, 0);
  for (let i = 0; i < 400 && f.s.phase !== 'win'; i++) step(f);
  assert.equal(f.s.phase, 'win', 'the usual result follows fall → ko → fade');
  assert.equal(f.boxer.hp, 200, 'the passive dummy never scored back');
  f.session.dispose();
});

test('a finishing launch still reaches the same KO through the shared fall', () => {
  const f = fixture('street', 620);
  approach(f);
  for (let round = 0; round < 24 && f.dummy.hp > 25; round++) {
    approach(f);
    strike(f, round % 2 === 0 ? 'light' : 'heavy');
    settle(f);
  }
  // ↑ + light: the standing uppercut launches; the dummy dies from the launch hit.
  strike(f, 'light', { up: true });
  settle(f);
  assert.equal(f.dummy.hp, 0, 'the launch finished the dummy');
  assert.equal(f.s.ending?.reason, 'ko');
  for (let i = 0; i < 400 && f.s.phase !== 'win'; i++) step(f);
  assert.equal(f.s.phase, 'win');
  f.session.dispose();
});

test('pause freezes the whole fight and resume continues the same contact state', () => {
  const f = fixture('street', 240);
  approach(f);
  strike(f, 'light');
  assert.equal(idleFallbackStatePose('story-dummy', f.dummy, FIGHTERS), 1, 'the reaction is live when the pause lands');
  f.session.pause();
  assert.equal(f.s.phase, 'paused');
  const frozen = { time: f.s.time, hurt: f.dummy.hurt, reaction: f.dummy.reaction, hp: f.dummy.hp, x: f.dummy.x };
  for (let i = 0; i < 60; i++) step(f);
  assert.equal(f.s.time, frozen.time, 'the fight clock stays frozen');
  assert.equal(f.dummy.hurt, frozen.hurt);
  assert.equal(f.dummy.reaction, frozen.reaction);
  assert.equal(f.dummy.hp, frozen.hp);
  assert.equal(f.dummy.x, frozen.x);
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 1, 'a paused simulation keeps the current correct state');
  f.session.resume();
  settle(f);
  assert.ok(f.s.time > frozen.time, 'the fight continues after the resume');
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 0, 'the reaction finishes after the resume');
  f.session.dispose();
});

test('the same scripted fight replays identically from the same state', () => {
  const run = (): { hp: number; time: number; landed: number } => {
    const f = fixture('street', 240);
    approach(f);
    let landed = 0;
    for (const button of ['light', 'light', 'heavy'] as const) {
      const hp = f.dummy.hp;
      strike(f, button);
      if (f.dummy.hp < hp) landed++;
      settle(f);
    }
    const out = { hp: f.dummy.hp, time: f.s.time, landed };
    f.session.dispose();
    return out;
  };
  const first = run(), second = run();
  assert.deepEqual(second, first, 'the retry from the same state reproduces the same health, clock and hits');
});

test('the mirrored lineup keeps the dummy passive with the same reaction semantics', () => {
  const match: MatchConfig = { p1: 'story-dummy', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } };
  const s = createFightState('street', false, match);
  s.player.x = 430;
  s.worker.x = 670;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  const hp = s.player.hp;
  // The human Boxer drives seat p2 through the two-seat production path.
  const events: FightEvent[] = [];
  events.push(...(s.events as FightEvent[]));
  session.stepRound({ p1: idleFightInput(), p2: frame({}, [press('light')]) });
  events.push(...(s.events as FightEvent[]));
  for (let i = 0; i < 240 && s.worker.action !== null; i++) {
    session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
    events.push(...(s.events as FightEvent[]));
  }
  const landed = events.filter(event => event.type === 'hit' && event.target === 'player');
  assert.ok(landed.length >= 1, 'the Boxer reaches the mirrored dummy');
  assert.ok(s.player.hp < hp, 'the hit spends health in the mirrored seat');
  assert.equal(idleFallbackStatePose('story-dummy', s.player, FIGHTERS), 1, 'the same dedicated hurt drawing answers');
  assert.equal(s.player.action, null);
  assert.equal(s.player.walk, null, 'the mirrored pushback carries no authored command');
  for (let i = 0; i < 400 && s.phase === 'fighting' && (s.player.reaction !== null || s.player.hurt > 0); i++) {
    session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  }
  assert.equal(idleFallbackPose('story-dummy', s.player, s.time, FIGHTERS), 0, 'the mirrored dummy returns to idle');
  session.dispose();
});
