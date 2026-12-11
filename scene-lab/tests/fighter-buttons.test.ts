import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { defineFighterRegistry, FIGHTERS, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { stepFight, type Fight } from '../src/fight/model.ts';
import { createFightState, directionFrame, idleInput, legacyMatch } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { DirectionFrame, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

const dt = 1 / 120;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const dirs = (held: Partial<DirectionFrame> = {}): InputEvent[] => [{ type: 'directions', frame: { ...neutral(), ...held } }];
const press = (button: PressButton, trace?: number): InputEvent => trace === undefined ? { type: 'press', button } : { type: 'press', button, trace };
/** The started move kind of a body; a local read keeps the assertions from narrowing the live state. */
const kindOf = (body: Fight['player']): string | null => body.action?.kind ?? null;

/** A Boxer-derived fighter whose only attack grant is the ordinary jab: the #529 reproduction. */
const jabber = (commands: readonly PressButton[]): FighterDescriptor => ({
  id: 'jabber',
  vitals: 'player',
  control: 'boxer',
  geometry: 'boxer',
  art: { spriteSet: 'boxer', idle: { poses: [0], durationsMs: [1] }, walk: { set: 'walk', poses: [0, 1, 2, 3], stride: 134 }, reactions: 'poses' },
  commands,
  grants: ['jab'],
  getup: 'natural',
  roster: false,
  name: { key: 'boxer' },
  portrait: 'art/fight/boxer-0.webp',
});

interface Fixture {
  session: FightSession;
  s: Fight;
  /** The jabber's body and seat runtime. */
  me: Fight['player'];
  rt: Fight['p2'];
  /** One step that feeds `sample` to the jabber's seat. */
  step: (sample: FightInput) => void;
}

/** A live round in the fighting phase with the jabber on `seat`; the other seat is the Worker CPU or a quiet human Boxer. */
function begin(seat: Seat, commands: readonly PressButton[]): Fixture {
  const registry: FighterRegistry = defineFighterRegistry([jabber(commands), FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker')]);
  const match: MatchConfig = seat === 'p1'
    ? { p1: 'jabber', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } }
    : { p1: 'boxer', p2: 'jabber', controllers: { p1: 'human', p2: 'human' } };
  const s = createFightState('street', false, match, registry);
  s.phase = 'fighting'; s.countdown = 0;
  const session = new FightSession('street', false, s, undefined, undefined, registry);
  const step = seat === 'p1'
    ? (sample: FightInput): void => session.stepFrame(sample)
    : (sample: FightInput): void => session.stepRound({ p1: frame(), p2: sample });
  return { session, s, me: seat === 'p1' ? s.player : s.worker, rt: seat === 'p1' ? s : s.p2, step };
}

test('a granted jab starts from Light only when Light is declared, in both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const declared = begin(seat, ['light']);
    declared.step(frame({}, [press('light')]));
    assert.equal(kindOf(declared.me), 'jab', `${seat}: the declared Light starts the granted jab`);
    assert.equal(declared.s.actionSeq, 1, `${seat}: one execution id`);
    declared.session.dispose();

    const silent = begin(seat, []);
    silent.step(frame({}, [press('light')]));
    assert.equal(silent.me.action, null, `${seat}: the undeclared Light starts nothing`);
    assert.equal(silent.s.actionSeq, 0, `${seat}: the undeclared press issues no execution id`);
    assert.equal(silent.rt.buffered, null, `${seat}: the undeclared press is never buffered`);
    for (let i = 0; i < 40; i++) silent.step(frame());
    assert.equal(silent.me.action, null, `${seat}: nothing starts later either`);
    assert.equal(silent.s.actionSeq, 0);
    silent.session.dispose();
  }
});

test('an undeclared button leaves a valid pending request and the action sequence intact', () => {
  const { session, s, me, rt, step } = begin('p1', ['light']);
  me.stun = 0.05; // the declared press waits out the stun in the buffer
  step(frame({}, [press('light')]));
  assert.equal((rt.buffered?.kind ?? null), 'jab', 'the declared press is pending');
  step(frame({}, [press('heavy')]));
  assert.equal((rt.buffered?.kind ?? null), 'jab', 'the undeclared press replaces nothing');
  assert.ok(Math.abs(rt.buffered!.remaining - (combatData.commands.buffer - dt)) < 1e-9, 'the pending request only aged by one step');
  assert.deepEqual(rt.comboQueue, [], 'no queued link was invented');
  assert.equal(s.actionSeq, 0, 'no execution id');
  for (let i = 0; i < 12 && me.action === null; i++) step(frame());
  assert.equal(me.action?.kind, 'jab', 'the pending request still starts once the stun ends');
  assert.equal(s.actionSeq, 1);
  session.dispose();
});

test('a declared button the fighter does not grant is still recognized and refused by the gate', () => {
  const { session, s, me, rt, step } = begin('p1', ['light', 'heavy']);
  step(frame({}, [press('heavy')]));
  assert.equal((rt.buffered?.kind ?? null), 'heavy', 'a declared button is recognized and buffered');
  assert.equal(me.action, null, 'the gate refuses the ungranted heavy');
  assert.equal(s.actionSeq, 0);
  for (let i = 0; i < 30; i++) step(frame());
  assert.equal(me.action, null);
  assert.equal(rt.buffered, null, 'the refused buffer expired without an activation');
  session.dispose();
});

test('direct macros and trusted fixture attacks keep their own paths', () => {
  // An allowed direct macro starts the granted jab although no button is declared.
  const macro = begin('p1', []);
  macro.step(frame({}, [{ type: 'attack', kind: 'jab' }]));
  assert.equal(kindOf(macro.me), 'jab', 'the direct macro keeps its own path');
  macro.session.dispose();

  // A direct macro the fighter does not grant is still refused at the gate.
  const refused = begin('p1', []);
  refused.step(frame({}, [{ type: 'attack', kind: 'cross' }]));
  assert.equal((refused.rt.buffered?.kind ?? null), 'cross', 'the direct macro buffers like any ordinary request');
  for (let i = 0; i < 30; i++) refused.step(frame());
  assert.equal(refused.me.action, null);
  assert.equal(refused.s.actionSeq, 0);
  assert.equal(refused.rt.buffered, null);
  refused.session.dispose();

  // The trusted DTO injection still bypasses the gate.
  const trusted = begin('p1', []);
  stepFight(trusted.s, { ...idleInput(), events: [{ type: 'attack', kind: 'cross' }] }, dt);
  assert.equal(kindOf(trusted.me), 'cross', 'a trusted fixture attack still uses its path');
  trusted.session.dispose();
});

test('the legacy DTO button flags honor the declaration; direct fixture requests do not', () => {
  const silent = begin('p1', []);
  stepFight(silent.s, { ...idleInput(), light: true }, dt);
  assert.equal(silent.me.action, null, 'the undeclared legacy press starts nothing');
  assert.equal(silent.s.buffered, null, 'and is never buffered');
  assert.equal(silent.s.actionSeq, 0);
  stepFight(silent.s, { ...idleInput(), attackPressed: 'jab' }, dt);
  assert.equal(kindOf(silent.me), 'jab', 'the trusted direct request still starts the granted jab');
  silent.session.dispose();

  const declared = begin('p1', ['light']);
  stepFight(declared.s, { ...idleInput(), light: true }, dt);
  assert.equal(kindOf(declared.me), 'jab', 'the declared legacy press starts the granted jab');
  declared.session.dispose();
});

test('the campaign Officer answers his chord and no plain button', () => {
  const officerRound = (): { session: FightSession; s: Fight } => {
    const match = legacyMatch();
    match.p1 = 'officer';
    const s = createFightState('street', false, match, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    s.aiWait = 999; s.brain.timer = 999; // the Worker CPU stays out of the exchange
    return { session: new FightSession('street', false, s), s };
  };
  const declared = FIGHTERS.descriptor('officer').commands;

  // A plain press starts nothing; a button the descriptor does not list is never buffered.
  const quiet = officerRound();
  for (const button of ['light', 'heavy', 'leadKick', 'rearKick'] as const) {
    for (let i = 0; i < 20; i++) quiet.session.stepFrame(frame());
    quiet.session.stepFrame(frame({}, [...dirs(), press(button)]));
    assert.equal(kindOf(quiet.s.player), null, `a plain ${button} press starts nothing`);
    if (!declared.includes(button)) assert.equal(quiet.s.buffered, null, `a plain ${button} press is never buffered`);
  }
  assert.equal(quiet.s.actionSeq, 0);
  quiet.session.dispose();

  // The chord of #521 still starts the granted shot with a button the descriptor does not list.
  const { session, s } = officerRound();
  const left = s.player.facing === 1;
  const back = left ? { left: true } : { right: true }, forward = left ? { right: true } : { left: true };
  session.stepFrame(frame(back, dirs(back)));
  session.stepFrame(frame({}, dirs()));
  session.stepFrame(frame(forward, [...dirs(forward), press('light')]));
  assert.equal(kindOf(s.player), 'shot', 'the Officer chord of #521 still starts the granted shot');
  session.dispose();
});

test('a traced undeclared press is reported as dropped, never buffered', () => {
  const { session, step } = begin('p1', ['light']);
  step(frame({}, [press('heavy', 7)]));
  assert.deepEqual(session.inputTrace, {
    buffered: null, queue: [], started: null, replaced: [], blocked: [], dropped: [{ trace: 7, reason: 'undeclared-button' }],
  });
  step(frame({}, [press('light', 8)]));
  assert.equal(session.inputTrace?.started, 8, 'the declared traced press still starts its action');
  session.dispose();
});
