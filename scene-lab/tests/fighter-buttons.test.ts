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
  publication: { state: 'released' },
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

test('the campaign Officer answers his chord, the plain light punches and the plain heavy baton', () => {
  const officerRound = (): { session: FightSession; s: Fight } => {
    const match = legacyMatch();
    match.p1 = 'officer';
    const s = createFightState('street', false, match, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    s.aiWait = 999; s.brain.timer = 999; // the Worker CPU stays out of the exchange
    return { session: new FightSession('street', false, s), s };
  };

  const declared = FIGHTERS.descriptor('officer').commands;
  assert.deepEqual(declared, ['light', 'heavy', 'leadKick', 'rearKick'], 'the leg buttons are declared before their grants gate them');

  // Both declared leg buttons answer their own granted standing kick: the Lead
  // Kick starts the approved front-leg kick (#678), the Rear Kick the approved
  // rear-leg straight (#679); neither borrows the other's move.
  const lead = officerRound();
  lead.session.stepFrame(frame({}, [...dirs(), press('leadKick')]));
  assert.equal(kindOf(lead.s.player), 'officerLeadKick', 'a plain leadKick press starts the standing front kick (#678)');
  assert.equal(lead.s.actionSeq, 1);
  lead.session.dispose();
  const rear = officerRound();
  rear.session.stepFrame(frame({}, [...dirs(), press('rearKick')]));
  assert.equal(kindOf(rear.s.player), 'officerRearKick', 'the granted Rear Kick starts its standing kick');
  assert.equal(rear.s.actionSeq, 1);
  rear.session.dispose();

  // Plain Heavy starts the granted baton.
  const quiet = officerRound();
  quiet.session.stepFrame(frame({}, [...dirs(), press('heavy')]));
  assert.equal(kindOf(quiet.s.player), 'baton', 'plain Heavy starts the granted baton single (#654)');
  assert.equal(quiet.s.actionSeq, 1);
  quiet.session.dispose();

  // Plain Light starts the approved left light from a fresh stance (#651); the
  // next isolated press takes the other hand through the shared alternation.
  const lights = officerRound();
  lights.session.stepFrame(frame({}, [...dirs(), press('light')]));
  assert.equal(kindOf(lights.s.player), 'lightLeft', 'plain Light starts the approved left');
  for (let i = 0; i < 80 && lights.s.player.action; i++) lights.session.stepFrame(frame());
  assert.equal(lights.s.player.action, null, 'the 180 ms light recovers');
  lights.session.stepFrame(frame({}, [...dirs(), press('light')]));
  assert.equal(kindOf(lights.s.player), 'lightRight', 'the next isolated press takes the right');
  lights.session.dispose();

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

/** Officer-profile shooters with exactly the given shot grants and declared buttons: the #627 chord-gate family. */
const shooter = (grants: FighterDescriptor['grants'], commands: readonly PressButton[] = []): FighterDescriptor => ({
  id: 'shooter',
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [730, 590] }, walk: { poses: [2, 3, 4, 5, 6, 7], stride: 389 }, reactions: 'idle' },
  commands,
  grants,
  policy: 'officer',
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
});

/** A live round with `fighter` on `seat` and the Boxer seated on the side `facing` looks at; both controllers stay quiet. */
function beginWith(fighter: FighterDescriptor, seat: Seat, facing: 1 | -1): Fixture {
  const registry: FighterRegistry = defineFighterRegistry([fighter, FIGHTERS.descriptor('boxer')]);
  const match: MatchConfig = seat === 'p1'
    ? { p1: fighter.id, p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }
    : { p1: 'boxer', p2: fighter.id, controllers: { p1: 'human', p2: 'human' } };
  const s = createFightState('street', false, match, registry);
  s.phase = 'fighting'; s.countdown = 0;
  const me = seat === 'p1' ? s.player : s.worker, other = seat === 'p1' ? s.worker : s.player;
  me.x = 700; other.x = me.x + facing * 500; // the pair auto-faces while free: the side stages the facing
  const session = new FightSession('street', false, s, undefined, undefined, registry);
  const step = seat === 'p1'
    ? (sample: FightInput): void => session.stepFrame(sample)
    : (sample: FightInput): void => session.stepRound({ p1: frame(), p2: sample });
  return { session, s, me, rt: seat === 'p1' ? s : s.p2, step };
}

/** A live round with the shooter on `seat` and the Boxer seated on the side `facing` looks at. */
function beginShot(seat: Seat, grants: FighterDescriptor['grants'], facing: 1 | -1, commands: readonly PressButton[] = []): Fixture {
  return beginWith(shooter(grants, commands), seat, facing);
}

/** Feeds one chord gesture — `down` is forward → back, `straight` is back → forward — ending with a button press, or with directions alone. */
function feedChord(fx: Fixture, chord: 'down' | 'straight', button?: PressButton): void {
  // Two idle observes first: the first anchors a fresh seat's stale facing, the second
  // absorbs the rebase the settled facing triggers, so the gesture keeps its press edge.
  fx.step(frame({}, dirs()));
  fx.step(frame({}, dirs()));
  const facing = fx.me.facing;
  const forward = facing === 1 ? { right: true } : { left: true };
  const back = facing === 1 ? { left: true } : { right: true };
  const first = chord === 'down' ? forward : back, second = chord === 'down' ? back : forward;
  fx.step(frame(first, dirs(first)));
  fx.step(frame({}, dirs()));
  fx.step(frame(second, button === undefined ? dirs(second) : [...dirs(second), press(button)]));
}

test('each chord aim is authorized by its own grant, in both seats and facings (#627)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      // The down-only descriptor answers the mirrored forward → back chord with its aim;
      // the shipped gate demanded the horizontal grant and started nothing instead.
      const downOnly = beginShot(seat, ['shotDown'], facing);
      feedChord(downOnly, 'down', 'light');
      assert.equal(kindOf(downOnly.me), 'shotDown', `${seat} facing ${facing}: the declared down chord starts the downward aim`);
      assert.equal(downOnly.s.actionSeq, 1, `${seat} facing ${facing}: one execution id`);
      downOnly.session.dispose();

      const downOnlyQuiet = beginShot(seat, ['shotDown'], facing);
      feedChord(downOnlyQuiet, 'straight', 'light');
      assert.equal(kindOf(downOnlyQuiet.me), null, `${seat} facing ${facing}: the undeclared straight chord starts nothing`);
      assert.equal(downOnlyQuiet.s.actionSeq, 0, `${seat} facing ${facing}: the refused chord issues no execution id`);
      assert.equal(downOnlyQuiet.rt.buffered, null, `${seat} facing ${facing}: the refused chord is never buffered`);
      // An ordinary undeclared button stays silent next to the refused chord.
      downOnlyQuiet.step(frame({}, [...dirs(), press('heavy')]));
      assert.equal(kindOf(downOnlyQuiet.me), null, `${seat} facing ${facing}: an undeclared plain button starts nothing`);
      assert.equal(downOnlyQuiet.rt.buffered, null, `${seat} facing ${facing}: an undeclared plain button is never buffered`);
      downOnlyQuiet.session.dispose();

      // The straight-only descriptor mirrors the split for the horizontal aim.
      const straightOnly = beginShot(seat, ['shot'], facing);
      feedChord(straightOnly, 'straight', 'light');
      assert.equal(kindOf(straightOnly.me), 'shot', `${seat} facing ${facing}: the declared straight chord starts the shot`);
      straightOnly.session.dispose();

      const straightOnlyQuiet = beginShot(seat, ['shot'], facing);
      feedChord(straightOnlyQuiet, 'down', 'light');
      assert.equal(kindOf(straightOnlyQuiet.me), null, `${seat} facing ${facing}: the undeclared down chord starts nothing`);
      assert.equal(straightOnlyQuiet.s.actionSeq, 0, `${seat} facing ${facing}: the refused chord issues no execution id`);
      assert.equal(straightOnlyQuiet.rt.buffered, null, `${seat} facing ${facing}: the refused chord is never buffered`);
      straightOnlyQuiet.session.dispose();

      // The both-aims descriptor starts each chord's own aim from one magazine; the
      // shared cooldown between releases runs out before the second chord.
      const both = beginShot(seat, ['shot', 'shotDown'], facing);
      feedChord(both, 'down', 'light');
      assert.equal(kindOf(both.me), 'shotDown', `${seat} facing ${facing}: the down chord starts its own aim`);
      for (let i = 0; i < 300 && (both.me.action !== null || !both.session.shotOf(seat).available); i++) both.step(frame({}, dirs()));
      assert.equal(both.me.action, null, `${seat} facing ${facing}: the downward aim holsters before the second chord`);
      feedChord(both, 'straight', 'light');
      assert.equal(kindOf(both.me), 'shot', `${seat} facing ${facing}: the straight chord starts its own aim`);
      both.session.dispose();
    }
  }
});

test('a chord for an undeclared aim neither starts an action nor replaces a valid pending request (#627)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const fx = beginShot(seat, ['shot'], 1);
    fx.me.stun = 0.14; // both chords complete inside the stun; the declared press waits in the buffer
    feedChord(fx, 'straight', 'light');
    assert.equal((fx.rt.buffered?.kind ?? null), 'shot', `${seat}: the declared chord is pending through the stun`);
    feedChord(fx, 'down', 'light');
    assert.equal(kindOf(fx.me), null, `${seat}: the undeclared down chord starts nothing`);
    assert.equal((fx.rt.buffered?.kind ?? null), 'shot', `${seat}: the undeclared chord replaces nothing`);
    assert.equal(fx.s.actionSeq, 0, `${seat}: the refused chord issues no execution id`);
    fx.me.stun = 0;
    for (let i = 0; i < 30 && fx.me.action === null; i++) fx.step(frame({}, dirs()));
    assert.equal(fx.me.action?.kind, 'shot', `${seat}: the pending straight shot still starts once the stun ends`);
    fx.session.dispose();
  }
});

/** Feeds one plain press from neutral, after the two idle observes that anchor a fresh seat's facing. */
function feedPlain(fx: Fixture, button: PressButton, held: Partial<DirectionFrame> = {}): void {
  fx.step(frame(held, dirs(held)));
  fx.step(frame(held, dirs(held)));
  fx.step(frame(held, [...dirs(held), press(button)]));
}

test('a declared Light with a jab grant starts jab from neutral for a shot-declaring Officer profile (#636)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      const fx = beginShot(seat, ['shot', 'jab'], facing, ['light']);
      feedPlain(fx, 'light');
      assert.equal(kindOf(fx.me), 'jab', `${seat} facing ${facing}: the declared Light starts the granted jab`);
      assert.equal(fx.s.actionSeq, 1, `${seat} facing ${facing}: exactly one execution id`);
      for (let i = 0; i < 30; i++) fx.step(frame({}, dirs()));
      assert.equal(fx.s.actionSeq, 1, `${seat} facing ${facing}: the single press starts nothing a second time`);
      fx.session.dispose();
    }
  }
});

test('the same Officer profile keeps an undeclared Light silent (#636)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      const fx = beginShot(seat, ['shot', 'jab'], facing);
      feedPlain(fx, 'light');
      assert.equal(kindOf(fx.me), null, `${seat} facing ${facing}: the undeclared Light starts nothing`);
      assert.equal(fx.s.actionSeq, 0, `${seat} facing ${facing}: the undeclared press issues no execution id`);
      assert.equal(fx.rt.buffered, null, `${seat} facing ${facing}: the undeclared press is never buffered`);
      fx.session.dispose();
    }
  }
});

test('plain Light stays the Worker poke outside the shot-declaring profile (#636)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // The shipped Worker declares no shot: his plain Light keeps the poke of his own profile.
    const worker = beginWith(FIGHTERS.descriptor('worker'), seat, 1);
    feedPlain(worker, 'light');
    assert.equal(kindOf(worker.me), 'poke', `${seat}: the Worker still answers plain Light with the poke`);
    assert.equal(worker.s.actionSeq, 1, `${seat}: one execution id`);
    worker.session.dispose();

    // A shooter that never used the Officer plain mapping keeps the Worker one too.
    const downOnly = beginShot(seat, ['shotDown', 'poke'], 1, ['light']);
    feedPlain(downOnly, 'light');
    assert.equal(kindOf(downOnly.me), 'poke', `${seat}: a down-aim shooter answers plain Light with the poke`);
    downOnly.session.dispose();
  }
});

test('a declared Light keeps per-aim chord authorization (#636)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      // The declared aim still wins over the plain button inside its own chord window.
      const authorized = beginShot(seat, ['shot', 'jab'], facing, ['light']);
      feedChord(authorized, 'straight', 'light');
      assert.equal(kindOf(authorized.me), 'shot', `${seat} facing ${facing}: the declared chord still starts its own aim`);
      assert.equal(authorized.s.actionSeq, 1, `${seat} facing ${facing}: one execution id`);
      authorized.session.dispose();

      // The undeclared aim stays unauthorized: the gate refuses the press, so the plain
      // mapping of the declared button never answers it either (#635).
      const refused = beginShot(seat, ['shot', 'jab'], facing, ['light']);
      feedChord(refused, 'down', 'light');
      assert.equal(kindOf(refused.me), null, `${seat} facing ${facing}: the undeclared aim starts nothing`);
      assert.equal(refused.s.actionSeq, 0, `${seat} facing ${facing}: the refused chord issues no execution id`);
      assert.equal(refused.rt.buffered, null, `${seat} facing ${facing}: the refused chord creates no buffer entry`);
      refused.session.dispose();
    }
  }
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

test('a chord for an ungranted aim is refused even when its button is declared (#635)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      for (const [granted, missing] of [['shot', 'down'], ['shotDown', 'straight']] as const) {
        const refused = beginShot(seat, [granted, 'poke'], facing, ['light']);
        feedChord(refused, missing, 'light');
        const where = `${seat} facing ${facing} with ${granted}: the ungranted ${missing} chord`;
        assert.equal(kindOf(refused.me), null, `${where} starts nothing`);
        assert.equal(refused.s.actionSeq, 0, `${where} issues no execution id`);
        assert.equal(refused.rt.buffered, null, `${where} creates no buffer entry`);

        // The refused press consumed nothing: the command history equals the one the
        // very same gesture leaves without any press at all.
        const quiet = beginShot(seat, [granted, 'poke'], facing, ['light']);
        feedChord(quiet, missing);
        assert.deepEqual(refused.rt.commands, quiet.rt.commands, `${where} leaves the command history intact`);
        quiet.session.dispose();

        for (let i = 0; i < 40; i++) refused.step(frame({}, dirs()));
        assert.equal(kindOf(refused.me), null, `${where} starts nothing later either`);
        assert.equal(refused.s.actionSeq, 0, `${where} issues no execution id later either`);
        refused.session.dispose();
      }
    }
  }
});

test('a granted chord and a valid plain melee press still work beside the refusal (#635)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      for (const [granted, chord] of [['shot', 'straight'], ['shotDown', 'down']] as const) {
        const shooterRound = beginShot(seat, [granted, 'poke'], facing, ['light']);
        feedChord(shooterRound, chord, 'light');
        assert.equal(kindOf(shooterRound.me), granted, `${seat} facing ${facing}: the granted ${chord} chord still starts its own aim`);
        assert.equal(shooterRound.s.actionSeq, 1, `${seat} facing ${facing}: one execution id`);
        shooterRound.session.dispose();
      }

      // The plain press of a shot-declaring seat answers through the Officer mapping
      // again (#636), so the melee it grants is the jab.
      const plain = beginShot(seat, ['shot', 'jab'], facing, ['light']);
      plain.step(frame({}, dirs()));
      plain.step(frame({}, dirs()));
      plain.step(frame({}, [...dirs(), press('light')]));
      assert.equal(kindOf(plain.me), 'jab', `${seat} facing ${facing}: a plain declared Light still starts the granted melee`);
      assert.equal(plain.s.actionSeq, 1);
      plain.session.dispose();
    }
  }
});

/** An Officer-profile shooter granting exactly the named standing kicks on the declared Lead Kick button (#694). */
const kickShooter = (kicks: readonly ('leadKick' | 'officerLeadKick')[]): FighterDescriptor => shooter(['shot', ...kicks], ['leadKick']);

test('the standing Lead Kick plays the kick the seat grants, the Officer kick first (#694)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      const where = `${seat} facing ${facing}`;

      // A registered shooter that grants only the generic standing kick starts it once.
      // The regression buffered the Officer kick the seat never owned; the buffer expired
      // and the execution sequence stayed at zero.
      const generic = beginWith(kickShooter(['leadKick']), seat, facing);
      feedPlain(generic, 'leadKick');
      assert.equal(kindOf(generic.me), 'leadKick', `${where}: the granted generic kick starts`);
      assert.equal(generic.s.actionSeq, 1, `${where}: exactly one execution id`);
      assert.equal(generic.rt.buffered, null, `${where}: the press left no pending Officer kick`);
      for (let i = 0; i < 80 && generic.me.action; i++) generic.step(frame({}, dirs()));
      assert.equal(generic.me.action, null, `${where}: the generic kick completes`);
      for (let i = 0; i < 20; i++) generic.step(frame({}, dirs()));
      assert.equal(generic.s.actionSeq, 1, `${where}: the single press starts nothing a second time`);
      generic.session.dispose();

      // The stock Officer keeps his approved standing kick.
      const officer = beginWith(FIGHTERS.descriptor('officer'), seat, facing);
      feedPlain(officer, 'leadKick');
      assert.equal(kindOf(officer.me), 'officerLeadKick', `${where}: the stock Officer starts the approved kick`);
      assert.equal(officer.s.actionSeq, 1, `${where}: one execution id`);
      officer.session.dispose();

      // Both kicks declared: the Officer's kick keeps priority.
      const both = beginWith(kickShooter(['leadKick', 'officerLeadKick']), seat, facing);
      feedPlain(both, 'leadKick');
      assert.equal(kindOf(both.me), 'officerLeadKick', `${where}: the declared Officer kick wins over the generic one`);
      assert.equal(both.s.actionSeq, 1, `${where}: one execution id`);
      both.session.dispose();

      // Neither kick declared: the shared gate refuses the press and nothing starts.
      const neither = beginWith(kickShooter([]), seat, facing);
      feedPlain(neither, 'leadKick');
      assert.equal(neither.me.action, null, `${where}: a seat granting neither kick starts nothing`);
      assert.equal(neither.s.actionSeq, 0, `${where}: the refused press issues no execution id`);
      for (let i = 0; i < 40; i++) neither.step(frame({}, dirs()));
      assert.equal(neither.me.action, null, `${where}: nothing starts later either`);
      assert.equal(neither.s.actionSeq, 0);
      assert.equal(neither.rt.buffered, null, `${where}: the refused request expires without an activation`);
      neither.session.dispose();
    }
  }
});

test('the modified Down routes keep the granted crouch kick and sweep beside the standing resolution (#694)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      const where = `${seat} facing ${facing}`;

      const down = beginWith(FIGHTERS.descriptor('officer'), seat, facing);
      feedPlain(down, 'leadKick', { down: true });
      assert.equal(kindOf(down.me), 'officerCrouchKick', `${where}: Down keeps the granted crouch kick`);
      assert.notEqual(kindOf(down.me), 'officerLeadKick', `${where}: the Down press never starts the standing kick`);
      assert.equal(down.s.actionSeq, 1);
      down.session.dispose();

      const back = beginWith(FIGHTERS.descriptor('officer'), seat, facing);
      feedPlain(back, 'leadKick', { down: true, ...(facing === 1 ? { left: true } : { right: true }) });
      assert.equal(kindOf(back.me), 'officerSweep', `${where}: Down + Back keeps the granted sweep`);
      assert.notEqual(kindOf(back.me), 'officerLeadKick', `${where}: the sweep press never starts the standing kick`);
      assert.equal(back.s.actionSeq, 1);
      back.session.dispose();
    }
  }
});

test('both firearm chords keep their aim priority over the standing kick (#694)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      const where = `${seat} facing ${facing}`;
      for (const [chord, aim] of [['straight', 'shot'], ['down', 'shotDown']] as const) {
        const fx = beginShot(seat, ['shot', 'shotDown', 'leadKick'], facing, ['leadKick']);
        feedChord(fx, chord, 'leadKick');
        assert.equal(kindOf(fx.me), aim, `${where}: the ${chord} chord keeps its aim over the declared Lead Kick button`);
        assert.equal(fx.s.actionSeq, 1, `${where}: one execution id`);
        fx.session.dispose();
      }
    }
  }
});

test('a refused chord for an ungranted aim keeps a buffered valid shot (#635)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const fx = beginShot(seat, ['shot', 'poke'], 1, ['light']);
    fx.me.stun = 0.14; // both chords complete inside the stun; the granted press waits in the buffer
    feedChord(fx, 'straight', 'leadKick');
    assert.equal((fx.rt.buffered?.kind ?? null), 'shot', `${seat}: the granted chord is pending through the stun`);
    feedChord(fx, 'down', 'light');
    assert.equal(kindOf(fx.me), null, `${seat}: the ungranted down chord starts nothing`);
    assert.equal((fx.rt.buffered?.kind ?? null), 'shot', `${seat}: the ungranted chord replaces nothing`);
    assert.equal(fx.s.actionSeq, 0, `${seat}: the refused chord issues no execution id`);
    fx.me.stun = 0;
    for (let i = 0; i < 30 && fx.me.action === null; i++) fx.step(frame({}, dirs()));
    assert.equal(fx.me.action?.kind, 'shot', `${seat}: the pending straight shot still starts once the stun ends`);
    fx.session.dispose();
  }
});

test('a seat without any shot grant keeps the Worker chord grammar (#635)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const worker = beginShot(seat, ['poke', 'dirtFlick'], 1, ['light']);
    feedChord(worker, 'straight', 'light');
    assert.equal(kindOf(worker.me), 'dirtFlick', `${seat}: a shot-less seat still answers back → forward with its own special`);
    worker.session.dispose();
  }
});

test('a traced chord for an ungranted aim is reported as dropped (#635)', () => {
  const { session, s, step } = beginShot('p1', ['shot', 'poke'], 1, ['light']);
  step(frame({}, dirs()));
  step(frame({}, dirs()));
  const forward = s.player.facing === 1 ? { right: true } : { left: true }, back = s.player.facing === 1 ? { left: true } : { right: true };
  step(frame(forward, dirs(forward)));
  step(frame({}, dirs()));
  step(frame(back, [...dirs(back), press('light', 9)]));
  assert.deepEqual(session.inputTrace?.dropped, [{ trace: 9, reason: 'ungranted-aim' }]);
  assert.equal(session.inputTrace?.buffered, null);
  session.dispose();
});
