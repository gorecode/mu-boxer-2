import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, legacyMatch } from '../src/fight/state.ts';
import { stepFight, type Fight } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, FightEvent, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

/**
 * The Officer melee route contract (#716): the declared routes carry their
 * stance, entry and rise; the human resolver, a direct macro and a CPU request
 * answer one authorized start; a neutral direct macro carries no crouch intent,
 * the committed touch chord does through the real crouch rules, and the trusted
 * fixture staging keeps its own diagnostic path. The rejected downward shot
 * stays a shot, saved direction context buys no Officer edge, and the accepted
 * Warmup and Street grammar keeps its routes.
 */
const dt = 1 / 120;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton, trace?: number): InputEvent =>
  trace === undefined ? { type: 'press', button } : { type: 'press', button, trace };
/** The started move kind of a body; a local read keeps the assertions from narrowing the live state. */
const kindOf = (body: Fight['player']): string | null => body.action?.kind ?? null;
const macro = (kind: InputEvent & { type: 'attack' }): InputEvent => kind;
/** One crouching Heavy: down stays held with the press, so the crouch route resolves. */
const crouchHeavy = (): FightInput => frame({ down: true }, [press('heavy')]);
const heavy = (): FightInput => frame({}, [press('heavy')]);
const chordFrame = (down: boolean): DirectionFrame => ({ left: false, right: false, down, up: false, block: false });
/** A deferred tap commits its captured chord: the strike resolves against it, not the live frame (#471). */
const committedHeavy = (down: boolean): FightInput => frame({}, [{ type: 'press', button: 'heavy', context: chordFrame(down) }]);

function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return s;
}

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  rt: Fight | Fight['p2'];
  seat: 'p1' | 'p2';
  /** One step that feeds this seat's sample and keeps the other seat quiet. */
  step: (sample: FightInput) => FightEvent[];
}

/** A two-human round with the Officer on the named seat and the Boxer opposite at `gap`. */
function branch(seat: 'p1' | 'p2', gap = 340): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'officer', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'officer', p2Controller: 'human' });
  const s = begin(round);
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 830; s.worker.facing = -1;
    s.player.x = 830 - gap; s.player.facing = 1;
  }
  const sampleOf = (sample: FightInput): { p1: FightInput; p2: FightInput } =>
    seat === 'p1' ? { p1: sample, p2: idleFightInput() } : { p1: idleFightInput(), p2: sample };
  return {
    round, s, me: seat === 'p1' ? s.player : s.worker, rt: seat === 'p1' ? s : s.p2, seat,
    step: sample => { round.stepFrame(sampleOf(sample)); return [...(s.events as FightEvent[])]; },
  };
}

/** Steps until the seat's action clears; returns everything the steps emitted. */
function finish(b: Branch, sample: FightInput = idleFightInput(), limit = 160): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < limit && b.me.action; i++) events.push(...b.step(sample));
  return events;
}

/** The buffered request kind of the seat under test, or null. */
const bufferedOf = (b: Branch): string | null => (b.rt as Fight)['buffered']?.kind ?? null;

/** A live round with `fighter` on the named human seat and a quiet Boxer opposite. */
function sessionFor(fighter: FighterDescriptor, seat: Seat, registry?: FighterRegistry): { session: FightSession; s: Fight; step: (sample: FightInput) => void } {
  const fighters = registry ?? defineFighterRegistry([fighter, FIGHTERS.descriptor('boxer')]);
  const match: MatchConfig = seat === 'p1'
    ? { p1: fighter.id, p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }
    : { p1: 'boxer', p2: fighter.id, controllers: { p1: 'ai', p2: 'human' } };
  const s = createFightState('street', false, match, fighters);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = 430; s.player.facing = 1;
  s.worker.x = 770; s.worker.facing = -1;
  const session = new FightSession('street', false, s, undefined, undefined, fighters);
  const step = seat === 'p1'
    ? (sample: FightInput): void => session.stepFrame(sample)
    : (sample: FightInput): void => session.stepRound({ p1: idleFightInput(), p2: sample });
  return { session, s, step };
}

/** An Officer-profile fighter with exactly the named grants and declared buttons (#627 fixture family). */
const officerProfile = (id: string, grants: FighterDescriptor['grants'], commands: readonly PressButton[] = []): FighterDescriptor => ({
  id,
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [730, 590] }, walk: { poses: [2, 3, 4, 5, 6, 7], stride: 389 }, reactions: 'idle' },
  commands: [...commands],
  grants,
  policy: 'officer',
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
});

/** One device-style directions event: the real devices always report the held frame. */
const dirs = (held: Partial<DirectionFrame> = {}): InputEvent[] => [{ type: 'directions', frame: { ...neutral(), ...held } }];

test('a neutral direct batonUpper macro is refused without side effects, in both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    b.step(idleFightInput()); // the facing anchor step; the refusal itself consumes nothing
    const before = JSON.stringify((b.rt as Fight).commands);
    const events = b.step(frame({}, [macro({ type: 'attack', kind: 'batonUpper', trace: 9 })]));
    assert.equal(b.me.action, null, `${seat}: the neutral macro starts nothing`);
    assert.equal(b.s.actionSeq, 0, `${seat}: no execution id`);
    assert.equal(bufferedOf(b), null, `${seat}: the macro is refused before the buffer`);
    assert.equal(b.me.crouch, false, `${seat}: the macro carries no implicit crouch`);
    assert.equal(JSON.stringify((b.rt as Fight).commands), before, `${seat}: the command history stays untouched`);
    for (let i = 0; i < 30; i++) b.step(idleFightInput());
    assert.equal(b.me.action, null, `${seat}: nothing starts later either`);
    assert.equal(b.s.actionSeq, 0, `${seat}: the refusal stays side-effect free`);
    b.round.dispose();
    void events;
  }
});

/** The traced neutral macro reports the dropped stance intent (#716). */
const tracedMacro = (kind: InputEvent & { type: 'attack' }, trace: number): InputEvent => ({ ...kind, trace });

test('the traced neutral macro is reported dropped before the buffer', () => {
  const match = legacyMatch();
  match.p1 = 'officer';
  const s = createFightState('street', false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  session.stepFrame(frame({}, [tracedMacro({ type: 'attack', kind: 'batonUpper' }, 9)]));
  assert.deepEqual(session.inputTrace, {
    buffered: null, queue: [], started: null, replaced: [], blocked: [], dropped: [{ trace: 9, reason: 'crouching-only' }],
  });
  session.stepFrame(frame({}, [press('heavy', 10)]));
  assert.equal(session.inputTrace?.started, 10, 'the declared traced press still starts its action');
  session.dispose();
});

test('a neutral direct crouching macro stays refused while a held crouch would start it only from the real stance', () => {
  const b = branch('p1');
  // The same neutral macro answered from the genuinely held crouch starts: the
  // stance is real, the macro invents none.
  b.step(frame({ down: true }));
  assert.equal(b.me.crouch, true, 'the held input crouches the Officer');
  b.step(frame({ down: true }, [macro({ type: 'attack', kind: 'batonUpper' })]));
  assert.equal(b.me.action?.kind, 'batonUpper', 'the real held stance answers the crouched route');
  assert.equal(b.s.actionSeq, 1, 'one execution id');
  b.round.dispose();

  // Without the stance the same macro refuses again: no stored launcher.
  const quiet = branch('p1');
  quiet.step(frame({}, [macro({ type: 'attack', kind: 'batonUpper' })]));
  quiet.step(frame({ down: true }));
  assert.equal(quiet.me.action, null, 'a later held crouch starts no stored macro');
  assert.equal(quiet.s.actionSeq, 0, 'no execution id either');
  quiet.round.dispose();
});

test('legitimate Down + Heavy launches through the actual controller in both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 300);
    b.step(frame({ down: true }));
    assert.equal(b.me.crouch, true, `${seat}: the held crouch is live`);
    const events = b.step(crouchHeavy());
    assert.equal(b.me.action?.kind, 'batonUpper', `${seat}: the crouching launcher starts`);
    assert.equal(b.me.action?.exec, 1, `${seat}: one execution id`);
    assert.deepEqual(events.filter(event => event.type === 'hit'), [], `${seat}: a start is not a contact`);
    const rise = finish(b, frame({ down: true }));
    assert.equal(rise.filter(event => event.type === 'hit').length, 1, `${seat}: the rise lands once`);
    assert.equal(b.me.crouch, true, `${seat}: the held crouch resumes after recovery`);
    b.round.dispose();
  }
});

test('the committed touch chord launches in every release order (#471, #716)', () => {
  // Down released before the tap commits: the captured chord still decides, and
  // the required crouch is authorized through the real crouch rules.
  const releasedFirst = branch('p1', 300);
  releasedFirst.step(committedHeavy(true));
  assert.equal(releasedFirst.me.action?.kind, 'batonUpper', 'the committed chord launches without a live Down');
  assert.equal(releasedFirst.me.crouch, false, 'the rise releases the authorized crouch at once');
  assert.equal(releasedFirst.s.actionSeq, 1, 'one execution id');
  finish(releasedFirst);
  releasedFirst.round.dispose();

  // Simultaneous release commits the same captured chord.
  const together = branch('p1', 300);
  together.step(frame({ down: true }, [{ type: 'press', button: 'heavy', context: chordFrame(true) }]));
  assert.equal(together.me.action?.kind, 'batonUpper', 'the simultaneous release launches');
  finish(together);
  together.round.dispose();

  // The mirror order: the tap commits while Down is still held, the later
  // release rewrites nothing.
  const mirror = branch('p1', 300);
  mirror.step(frame({ down: true }, [{ type: 'press', button: 'heavy', context: chordFrame(true) }]));
  assert.equal(mirror.me.action?.kind, 'batonUpper', 'the mirrored order launches');
  finish(mirror, frame({}));
  assert.equal(mirror.me.crouch, false, 'the released Down does not resume the crouch');
  mirror.round.dispose();

  // The technique-first order (#689): the tap commits while the stance is held
  // and the same sample releases Down; the committed chord still launches.
  const techniqueFirst = branch('p1', 300);
  techniqueFirst.step(frame({ down: true }));
  assert.equal(techniqueFirst.me.crouch, true, 'the held stance is live before the commit');
  techniqueFirst.step(frame({}, [{ type: 'press', button: 'heavy', context: chordFrame(true) }]));
  assert.equal(techniqueFirst.me.action?.kind, 'batonUpper', 'the committed chord survives the same-step release');
  finish(techniqueFirst, frame({}));
  techniqueFirst.round.dispose();

  // The same committed order for the crouch kick keeps its Lead Kick route (#477).
  const kickRoute = branch('p1', 340);
  kickRoute.step(frame({ down: true }));
  kickRoute.step(frame({}, [{ type: 'press', button: 'leadKick', context: chordFrame(true) }]));
  assert.equal(kickRoute.me.action?.kind, 'officerCrouchKick', 'the committed Lead Kick chord keeps its crouch route');
  kickRoute.round.dispose();
});

test('a committed chord the body cannot honor right now starts nothing', () => {
  const b = branch('p1', 300);
  b.step(heavy());
  assert.equal(b.me.action?.kind, 'baton', 'the plain heavy starts the standing single');
  // The committed Down chord lands mid-swing: the crouch rules refuse the
  // authorization, the launcher never starts and the stance never flickers.
  b.step(committedHeavy(true));
  assert.equal(b.me.action?.kind, 'baton', 'the running single keeps the body');
  assert.equal(b.me.crouch, false, 'the refused authorization leaves no crouch');
  const drained = finish(b);
  assert.equal(drained.filter(event => event.type === 'hit').length, 1, 'only the single lands');
  assert.equal(b.me.action, null);
  assert.equal(b.s.actionSeq, 1, 'no second execution id');
  for (let i = 0; i < 20; i++) b.step(idleFightInput());
  assert.equal(b.me.action, null, 'the stored launcher never starts');
  assert.equal(b.s.actionSeq, 1);
  b.round.dispose();
});

test('a legal CPU request uses the same activation validation, with the crouch prepared first', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = 600; s.player.facing = 1;
  s.worker.x = 840; s.worker.facing = -1;
  s.shot.ammo.worker = 0; s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  const holdLowGuard = (): FightInput => frame({ down: true, block: true });
  const timeline: string[] = [];
  let launcherStarted = -1;
  for (let i = 0; i < 120 && launcherStarted < 0; i++) {
    const crouched = s.worker.crouch;
    session.stepFrame(holdLowGuard());
    if (s.worker.action?.kind === 'batonUpper') launcherStarted = i;
    if (s.worker.crouch !== crouched || s.worker.action) timeline.push(`${i}:${s.worker.crouch ? 'crouch' : 'stand'}${s.worker.action ? `:${s.worker.action.kind}` : ''}`);
  }
  assert.ok(launcherStarted > 0, 'the policy starts the crouching launcher against the low guard');
  // The held crouch was entered through the shared gate on an earlier step and
  // was still held at the start; the rise released it.
  const before = timeline.filter(entry => entry.endsWith('crouch'));
  assert.ok(before.length >= 1 && Number(before.at(-1)!.split(':')[0]!) < launcherStarted,
    `the crouch preparation precedes the launcher (${timeline.join(', ')})`);
  assert.equal(s.worker.crouch, false, 'the rise stands the CPU out of the held crouch (#675)');
  assert.equal(s.worker.action?.kind, 'batonUpper');
  session.dispose();
});

test('a CPU without the crouch entry never starts the launcher it cannot prepare', () => {
  const fighters = defineFighterRegistry([
    officerProfile('launcherless', ['walk', 'block', 'shot', 'shotDown', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']),
    FIGHTERS.descriptor('boxer'),
  ]);
  const match: MatchConfig = { p1: 'boxer', p2: 'launcherless', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', false, match, fighters);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = 600; s.player.facing = 1;
  s.worker.x = 840; s.worker.facing = -1;
  s.shot.ammo.worker = 0; s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  const session = new FightSession('street', false, s, undefined, undefined, fighters);
  const kinds = new Set<string>();
  for (let i = 0; i < 240; i++) {
    session.stepFrame(frame({ down: true, block: true }));
    if (s.worker.action) kinds.add(s.worker.action.kind);
  }
  assert.ok(!kinds.has('batonUpper'), 'the launcher without its stance entry never starts');
  assert.ok(!kinds.has('officerCrouchKick') && !kinds.has('officerSweep') && !kinds.has('officerCrouchPunch'),
    'no crouched clip starts without the crouch entry');
  assert.ok(!kinds.has('baton') && !kinds.has('batonUpperStand'), 'the standing kit stays quiet against its non-target');
  session.dispose();
});

test('the rejected downward shot neither becomes melee nor rewrites the buffer', () => {
  const match = legacyMatch();
  match.p1 = 'officer';
  const s = createFightState('street', false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.shot.ammo.player = 0;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  const left = s.player.facing === 1;
  const back = left ? { left: true } : { right: true }, forward = left ? { right: true } : { left: true };
  // The granted down chord resolves its aim; the empty magazine rejects the start.
  session.stepFrame(frame(forward, [{ type: 'directions', frame: { ...neutral(), ...forward } }]));
  session.stepFrame(frame({}, [{ type: 'directions', frame: neutral() }]));
  session.stepFrame(frame(back, [{ type: 'directions', frame: { ...neutral(), ...back } }, press('light')]));
  assert.equal(s.player.action, null, 'the rejected aim starts no action');
  assert.equal(s.actionSeq, 0, 'no execution id');
  assert.equal(s.buffered?.kind, 'shotDown', 'the request stays the shot it asked for');
  assert.ok(!['baton', 'batonUpper'].includes(s.buffered?.kind ?? ''), 'the rejection never becomes melee');
  // The buffered shot expires; a plain heavy afterwards starts the standing single.
  for (let i = 0; i < 20 && s.buffered; i++) session.stepFrame(frame());
  assert.equal(s.buffered, null, 'the rejected request expires without an activation');
  session.stepFrame(heavy());
  assert.equal(kindOf(s.player), 'baton', 'the plain heavy keeps its registered binding');
  assert.equal(s.actionSeq, 1, 'one execution id for the single');
  session.dispose();
});

test('a shot-capable fixture still starts generic granted Lead Kick and Light', () => {
  // The #694 shooter grants the generic standing kick only, on its declared button.
  const kicker = sessionFor(officerProfile('genericKicker', ['shot', 'leadKick'], ['leadKick']), 'p1');
  kicker.step(frame({}, [...dirs(), press('leadKick')]));
  assert.equal(kicker.s.player.action?.kind, 'leadKick', 'the granted generic kick starts');
  assert.equal(kicker.s.actionSeq, 1, 'one execution id');
  kicker.session.dispose();

  // The #636 shooter answers plain Light with the granted jab.
  const jabber = sessionFor(officerProfile('genericJabber', ['shot', 'jab'], ['light']), 'p1');
  jabber.step(frame({}, [...dirs(), press('light')]));
  assert.equal(jabber.s.player.action?.kind, 'jab', 'the granted jab starts');
  assert.equal(jabber.s.actionSeq, 1);
  jabber.session.dispose();
});

test('recovery buffering stores the launcher and the released crouch never starts it', () => {
  const total = moves.baton.windup + moves.baton.active + moves.baton.recovery;
  const pressWindow = combatData.commands.buffer - 2 * dt;
  /** Steps the single down to the last buffer window, collecting everything emitted. */
  const runToWindow = (b: Branch, track: FightEvent[]): void => {
    b.step(heavy());
    assert.equal(b.me.action?.kind, 'baton', 'the single is live');
    for (let i = 0; i < 60 && b.s.hitstop > 0; i++) track.push(...b.step(idleFightInput()));
    for (let i = 0; i < 60 && total - (b.me.action?.time ?? total) > pressWindow; i++) track.push(...b.step(frame({ down: true })));
  };

  // Down + Heavy inside the single's last buffer window waits; holding Down starts it after.
  const held = branch('p1', 300);
  const heldEvents: FightEvent[] = [];
  const heldKinds: string[] = [];
  runToWindow(held, heldEvents);
  held.step(crouchHeavy());
  assert.equal(bufferedOf(held), 'batonUpper', 'the crouched press waits in the buffer');
  assert.equal(held.me.action?.kind, 'baton', 'the single keeps running');
  for (let i = 0; i < 160 && held.me.action; i++) {
    heldEvents.push(...held.step(frame({ down: true })));
    if (held.me.action && held.me.action.kind !== heldKinds.at(-1)) heldKinds.push(held.me.action.kind);
  }
  assert.deepEqual(heldKinds, ['baton', 'batonUpper'], 'the buffered launcher starts after the single');
  assert.equal(heldEvents.filter(event => event.type === 'hit').length, 1, 'the single lands once');
  assert.equal(held.s.actionSeq, 2, 'one execution id per started move');
  assert.equal(held.me.action, null);
  held.round.dispose();

  // The same buffered launcher with Down released mid-wait starts nothing.
  const released = branch('p1', 300);
  const releasedEvents: FightEvent[] = [];
  runToWindow(released, releasedEvents);
  released.step(crouchHeavy());
  assert.equal(bufferedOf(released), 'batonUpper', 'the launcher is buffered');
  const releasedKinds = new Set<string>();
  for (let i = 0; i < 160 && released.me.action; i++) {
    releasedEvents.push(...released.step(frame({})));
    if (released.me.action) releasedKinds.add(released.me.action.kind);
  }
  assert.equal(released.me.action?.kind ?? null, null, 'the released crouch starts no stored launcher');
  assert.ok(!releasedKinds.has('batonUpper'), 'no launcher start ever happened');
  assert.equal(released.s.actionSeq, 1, 'only the single ever issued an id');
  assert.equal(released.me.crouch, false, 'no hidden crouch either');
  released.round.dispose();
});

test('the permitted whiff resolves once and the allowed and refused links split at the entry', () => {
  // The whiff: outside the launcher reach the rise resolves exactly one miss.
  const whiff = branch('p1', 500);
  whiff.step(frame({ down: true }));
  whiff.step(crouchHeavy());
  const events = finish(whiff, frame({ down: true }));
  assert.equal(events.filter(event => event.type === 'miss').length, 1, 'the whiff resolves once');
  assert.equal(events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, 'no contact');
  assert.equal(whiff.me.action, null, 'the whiff completes through the upright finish');
  whiff.round.dispose();

  // The allowed link: the landed single continues into the return.
  const linked = branch('p1', 340);
  linked.step(heavy());
  let landed = false;
  for (let i = 0; i < 60 && !landed; i++) landed = linked.step(idleFightInput()).some(event => event.type === 'hit');
  assert.ok(landed, 'the single lands inside the link band');
  linked.step(heavy());
  for (let i = 0; i < 40 && linked.me.action?.kind !== 'batonReturn'; i++) linked.step(idleFightInput());
  assert.equal(linked.me.action?.kind, 'batonReturn', 'the landed starter opens its link');
  assert.equal(linked.me.action?.chain, 1, 'the return is a continuation');
  finish(linked);
  linked.round.dispose();

  // The refused link: a direct return macro without its landed starter buffers
  // like any request and the gate refuses the activation.
  for (const seat of ['p1', 'p2'] as const) {
    const refused = branch(seat);
    refused.step(frame({}, [macro({ type: 'attack', kind: 'batonReturn' })]));
    assert.equal(refused.me.action, null, `${seat}: the lone return starts nothing`);
    assert.equal(refused.s.actionSeq, 0, `${seat}: no execution id`);
    assert.equal(bufferedOf(refused), 'batonReturn', `${seat}: the request buffered like any ordinary one`);
    for (let i = 0; i < 30; i++) refused.step(idleFightInput());
    assert.equal(refused.me.action, null, `${seat}: the refused link expires without an activation`);
    assert.equal(bufferedOf(refused), null, `${seat}: the buffer cleared`);
    assert.equal(refused.s.actionSeq, 0);
    refused.round.dispose();
  }
});

test('saved direction context buys the Officer no extra edge and the Boxer keeps his', () => {
  // The Officer: a Down release followed by a plain Heavy within the modifier
  // window starts the standing single, never the crouching launcher.
  const officer = branch('p1', 300);
  officer.step(frame({ down: true }, dirs({ down: true })));
  assert.equal(officer.me.crouch, true, 'the held crouch is live');
  officer.step(frame({}, dirs()));
  officer.step(frame({}, [...dirs(), press('heavy')]));
  assert.equal(officer.me.action?.kind, 'baton', 'the saved Down context never starts the launcher');
  assert.equal(officer.s.actionSeq, 1);
  finish(officer);
  officer.round.dispose();

  // The Boxer: the same saved context keeps the accepted uppercut grammar.
  const match = legacyMatch();
  const s = createFightState('warmup', false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  const session = new FightSession('warmup', false, s, undefined, undefined, FIGHTERS);
  session.stepFrame(frame({ down: true }, dirs({ down: true })));
  session.stepFrame(frame({}, dirs()));
  session.stepFrame(frame({}, [...dirs(), press('heavy')]));
  assert.equal(s.player.action?.kind, 'upper', 'the Boxer keeps his saved-modifier uppercut');
  session.dispose();
});

test('trusted fixture staging keeps its own path beside the refused voluntary macro', () => {
  const match = legacyMatch();
  match.p1 = 'officer';
  const s = createFightState('street', false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  // The voluntary neutral macro refuses.
  session.stepFrame(frame({}, [macro({ type: 'attack', kind: 'batonUpper' })]));
  assert.equal(s.player.action, null, 'the voluntary macro refuses');
  // The trusted diagnostic injection of the very same kind still stages the move.
  stepFight(s, { ...idleInput(), events: [{ type: 'attack', kind: 'batonUpper' }] }, dt);
  assert.equal(kindOf(s.player), 'batonUpper', 'the trusted fixture staging starts its own kind');
  session.dispose();
});
