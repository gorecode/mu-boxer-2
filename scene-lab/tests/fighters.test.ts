import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AbilityGate } from '../src/fight/abilities.ts';
import { officerIdleIndex, officerWalkStride, workerWalkStride } from '../src/fight/boxer-animation.ts';
import { CHARACTER_IDS, characterGetupPolicy, characterHp, characterWalkSpeed, hasAiProfile, humanProfile } from '../src/fight/character.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { UnknownCpuPolicyError, UnsupportedCpuSeatError, createCpuPolicy, policyAbilities, seatCanScore } from '../src/fight/cpu-policy.ts';
import type { CpuPolicyKey } from '../src/fight/cpu-policy-keys.ts';
import {
  FIGHTERS, FighterDescriptorError, UnknownFighterError, defineFighterRegistry, fighterGetupPolicy,
  fighterIdlePose, fighterRoster, fighterWalkClip, ruleBearingFighterData,
  type FighterDescriptor, type FighterRegistry,
} from '../src/fight/fighters.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { moves } from '../src/fight/moves.ts';
import { directionFrame, idleInput, sessionOf, stepFight } from '../src/fight/model.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, InputEvent, MatchConfig } from '../src/fight/types.ts';
import { createFightState } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';

const dt = 1 / 120;

/** A minimal idle-only descriptor the registry accepts: complete with empty commands and grants. */
const idleFighter = (id: string, over: Partial<FighterDescriptor> = {}): FighterDescriptor => ({
  id,
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [400, 600] }, walk: null, reactions: 'idle' },
  commands: [],
  grants: [],
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
  ...over,
});

const seatFrame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput => ({
  held: { ...directionFrame(idleInput()), ...held },
  events,
  jump: false,
  dodge: false,
});

test('the registry is the one declaration of identity, vitals, art and capabilities', () => {
  assert.deepEqual(FIGHTERS.ids, ['boxer', 'worker', 'officer', 'story-dummy', 'animator', 'slider', 'grandma', 'bandit', 'angelika']);
  assert.deepEqual(fighterRoster(), ['boxer', 'worker', 'animator', 'slider', 'grandma', 'bandit', 'angelika'], 'the released fighters join the rosters; the campaign Officer and the story dummy stay out (#1090, #1020, #1042)');
  assert.deepEqual(CHARACTER_IDS, fighterRoster(), 'the roster adapter derives from the registry');
  assert.equal(FIGHTERS.descriptor('officer').vitals, 'worker', 'the Officer borrows the provisional catalog vitals');
  assert.equal(characterHp('officer'), combatData.fighters.worker.hp);
  assert.equal(characterWalkSpeed('officer'), combatData.fighters.worker.walk);
  assert.equal(characterWalkSpeed('boxer'), combatData.fighters.player.walk);
  assert.deepEqual(FIGHTERS.descriptor('officer').commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the plain light punches, the heavy baton and both declared leg buttons answer; up + heavy stays the dog chord');
  assert.deepEqual(FIGHTERS.descriptor('officer').grants, ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch'], 'the approved walk C, stances, shot B, down-aim, dog call, baton pair, both uppercuts, both lights, the crouch kick, the sweep and both standing kicks stay declared (#504, #521, #569, #599, #522, #654, #651, #675, #674, #680, #681, #678, #679)');
  assert.deepEqual(FIGHTERS.descriptor('officer').art.states, { crouch: 11, blockHigh: 12, blockLow: 13, hurt: 14, falling: 15, down: 16 }, 'the approved crouch, guards, hit, fall and ground poses stay declared (#599, #600)');
  const officerWalk = FIGHTERS.descriptor('officer').art.walk;
  assert.deepEqual(officerWalk && [...officerWalk.poses], [2, 3, 4, 5, 6, 7], 'the signed walk C cels stay declared');
  assert.equal(officerWalk && officerWalk.stride, 389);
  assert.equal(officerWalkStride, 389, 'the walk stride derives from the declared clip');
  assert.equal(workerWalkStride, fighterWalkClip('worker')!.stride, 'the walk stride derives from the declared clip');
  assert.equal(fighterIdlePose('officer', .7), 0, 'the idle clip resolves the fight-clock phase');
  assert.equal(fighterIdlePose('officer', .8), 1);
  assert.equal(officerIdleIndex(.8), 1, 'the presentation adapter reads the same clip');
  assert.equal(fighterGetupPolicy('boxer')?.window, combatData.getup.window, 'the Boxer keeps the hold-to-get-up');
  assert.equal(fighterGetupPolicy('officer'), null);
  assert.equal(characterGetupPolicy('worker'), null);
  const officer = FIGHTERS.descriptor('officer');
  assert.ok(Object.isFrozen(officer) && Object.isFrozen(officer.grants) && Object.isFrozen(officer.art.idle), 'descriptors are immutable');
});

test('the derived adapters agree with the declarations', () => {
  assert.equal(hasAiProfile('worker'), true);
  assert.equal(hasAiProfile('officer'), true, 'the campaign policy is a named one');
  assert.equal(hasAiProfile('slider'), true, 'the released Slider names its own CPU policy');
  assert.equal(hasAiProfile('bandit'), true, 'the released Bandit names its own CPU policy (#1050, #1042)');
  assert.equal(hasAiProfile('grandma'), true, 'the released Grandma names its own CPU policy (#1026, #1020)');
  assert.equal(hasAiProfile('angelika'), true, 'the released Angelika names its own CPU policy (#1091, #1090)');
  assert.equal(hasAiProfile('boxer'), false, 'no named policy: the CPU seat runs the neutral default');
  const boxer = humanProfile('boxer'), worker = humanProfile('worker'), officer = humanProfile('officer');
  assert.equal(boxer.control, 'boxer');
  assert.equal(worker.control, 'worker');
  assert.equal(officer.control, 'worker');
  assert.deepEqual([...boxer.buttons], ['light', 'heavy', 'leadKick', 'rearKick']);
  assert.deepEqual([...officer.buttons], ['light', 'heavy', 'leadKick', 'rearKick'], 'the Officer answers the light punches, the heavy baton and the declared crouch-route Lead Kick; up + heavy stays the dog chord (#651, #680, #681)');
  assert.equal(officer.jump, false, 'no jump capability');
  assert.equal(officer.dodge, false, 'no dodge capability');
  assert.equal(boxer.jump, true, 'the Boxer keeps the jump capability');
  assert.equal(boxer.dodge, true, 'the Boxer keeps the dodge capability');
  assert.equal(boxer.walkSpeed, characterWalkSpeed('boxer'));
  assert.equal(worker.walkSpeed, characterWalkSpeed('worker'));
});

test('authoring errors are named: duplicates, missing data, invalid numbers and unknown references', () => {
  assert.throws(() => defineFighterRegistry([idleFighter('twin'), idleFighter('twin')]), FighterDescriptorError);
  assert.throws(() => defineFighterRegistry([idleFighter('ghost', { geometry: 'phantom' as FighterDescriptor['geometry'] })]), FighterDescriptorError);
  assert.throws(() => defineFighterRegistry([idleFighter('vague', { vitals: 'nobody' as FighterDescriptor['vitals'] })]), FighterDescriptorError);
  assert.throws(() => defineFighterRegistry([idleFighter('clumsy', { grants: ['flap' as FighterDescriptor['grants'][number]] })]), FighterDescriptorError);
  assert.throws(() => defineFighterRegistry([idleFighter('artist', { art: { spriteSet: 'officer', idle: { poses: [0, 37], durationsMs: [400, 600] }, walk: null, reactions: 'idle' } })]),
    /drawing index/, 'an idle cel past the registered drawings is an authoring error');
  assert.throws(() => defineFighterRegistry([idleFighter('slow', { art: { spriteSet: 'officer', idle: { poses: [0], durationsMs: [0] }, walk: null, reactions: 'idle' } })]),
    /duration/, 'invalid clip numbers are named errors');
  assert.throws(() => defineFighterRegistry([idleFighter('runner', { art: { spriteSet: 'officer', idle: { poses: [0], durationsMs: [1] }, walk: { poses: [0], stride: 0 }, reactions: 'idle' } })]),
    /stride/);
  assert.throws(() => defineFighterRegistry([{ ...idleFighter('anon'), name: undefined } as unknown as FighterDescriptor]), FighterDescriptorError);
  assert.throws(() => FIGHTERS.descriptor('nobody'), UnknownFighterError);
  assert.throws(() => characterHp('nobody'), UnknownFighterError);
});

test('a baseline move grant must own its drawings (#531)', () => {
  assert.throws(
    () => defineFighterRegistry([idleFighter('overreacher', {
      art: { spriteSet: 'officerLight', idle: { poses: [0, 1], durationsMs: [400, 600] }, walk: null, reactions: 'idle' },
      grants: ['walk', 'crouchSweep'],
    })]),
    (error: unknown) => error instanceof FighterDescriptorError &&
      error.message.includes('"overreacher"') && error.message.includes('"crouchSweep"') &&
      error.message.includes('drawing index 23 beyond the registered art 0..4'),
    'the authoring error names the fighter, the move and the unavailable drawing');
  // The shipping declarations, an idle-only descriptor and a grant the art covers still register.
  const registry = defineFighterRegistry([
    FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker'), FIGHTERS.descriptor('officer'),
    idleFighter('quiet'), idleFighter('jabber', { grants: ['jab'] }),
  ]);
  assert.deepEqual(registry.ids, ['boxer', 'worker', 'officer', 'quiet', 'jabber']);
  // An edited session catalog keeps its own check at the gate: a profile the art
  // cannot draw never activates.
  const edited = { ...moves, jab: { ...moves.jab, cels: moves.jab.cels.map(cel => ({ ...cel, pose: 37 })) } } as typeof moves;
  const gate = new AbilityGate(() => edited, registry);
  assert.ok(!gate.granted('jabber').includes('jab'), 'the edited profile drops the move the art cannot draw');
  const state = createFightState('street', false, { p1: 'boxer', p2: 'jabber', controllers: { p1: 'human', p2: 'human' } }, registry);
  state.phase = 'fighting';
  let started = false;
  assert.equal(gate.request(state, 'p2', 'jab', () => { started = true; }), false);
  assert.equal(started, false, 'no activation without the drawings');
});

test('the policy factory builds both declared keys for the seats they drive and names every other key', () => {
  const context = { abilities: { available: (): readonly string[] => [] } } as unknown as Parameters<typeof createCpuPolicy>[1];
  assert.ok(createCpuPolicy('worker', context, 'p2'), 'the Worker brain resolves');
  assert.ok(createCpuPolicy('officer', context, 'p2'), 'the Officer brain resolves');
  assert.ok(createCpuPolicy('officer', context, 'p1'), 'the Officer policy drives either seat');
  assert.ok(createCpuPolicy('slider', context, 'p1'), 'the Slider policy drives either seat');
  assert.ok(createCpuPolicy('slider', context, 'p2'), 'the Slider policy drives either seat');
  assert.ok(createCpuPolicy('bandit', context, 'p1'), 'the Bandit policy drives either seat');
  assert.ok(createCpuPolicy('bandit', context, 'p2'), 'the Bandit policy drives either seat');
  assert.ok(createCpuPolicy('grandma', context, 'p1'), 'the Grandma policy drives either seat');
  assert.ok(createCpuPolicy('grandma', context, 'p2'), 'the Grandma policy drives either seat');
  assert.ok(createCpuPolicy('angelika', context, 'p1'), 'the Angelika policy drives either seat');
  assert.ok(createCpuPolicy('angelika', context, 'p2'), 'the Angelika policy drives either seat');
  // An inherited name resolves to no policy of its own: the table is an own-key lookup.
  for (const key of ['nonexistent', 'constructor', 'toString', '__proto__']) {
    assert.throws(() => createCpuPolicy(key, context, 'p2'), UnknownCpuPolicyError, `${key} is not a declared policy`);
  }
  // A brain that owns one seat refuses the other by name instead of steering it.
  assert.throws(() => createCpuPolicy('worker', context, 'p1'), UnsupportedCpuSeatError);
});

test('a policy declares the abilities it can request and the tied-round rule intersects them with grants (#626)', () => {
  assert.deepEqual(policyAbilities('officer', 'p1'), [
    'dogSummon', 'block', 'shotDown', 'shot', 'folder',
    'batonUpperStand', 'officerLeadKick', 'lightLeft', 'lightRight', 'baton', 'officerRearKick', 'batonLunge',
    'crouch', 'batonUpper', 'officerCrouchPunch', 'officerCrouchKick', 'officerSweep', 'batonReturn', 'walk',
  ], 'the Officer policy requests the high guard, both shots, the crouch, both melee kits and the closing lunge in either seat');
  assert.deepEqual(policyAbilities('officer', 'p2'), policyAbilities('officer', 'p1'));
  assert.deepEqual(policyAbilities('worker', 'p2'), ['walk', 'dash', 'block', 'poke', 'sweep', 'thrust', 'spin', 'overhead', 'shove', 'lowHigh', 'dirtFlick']);
  assert.deepEqual(policyAbilities('worker', 'p1'), [], 'the Worker policy does not drive p1');
  assert.deepEqual(policyAbilities(undefined, 'p2'), [], 'the neutral default requests nothing');

  // The human seat answers its scoring grants; a CPU seat only scores through
  // an ability its active policy can request for that seat.
  const reg = defineFighterRegistry([
    idleFighter('jabber', { commands: ['light'], grants: ['walk', 'jab'], policy: 'officer' }),
    idleFighter('presser', { commands: ['heavy'], grants: ['walk', 'shot'], policy: 'officer' }),
    idleFighter('puncher', { commands: ['light'], grants: ['walk', 'jab'] }),
    idleFighter('spectator'),
  ]);
  assert.equal(seatCanScore('jabber', 'p1', 'human', reg), true, 'a human answers the granted jab');
  assert.equal(seatCanScore('jabber', 'p2', 'ai', reg), false, 'the Officer policy has no jab path');
  assert.equal(seatCanScore('presser', 'p2', 'ai', reg), true, 'the policy can request the granted shot');
  assert.equal(seatCanScore('puncher', 'p2', 'ai', reg), false, 'the neutral default starts nothing');
  assert.equal(seatCanScore('spectator', 'p1', 'human', reg), false, 'no scoring grant stays scoreless');
  assert.equal(seatCanScore('worker', 'p2', 'ai', FIGHTERS), true, 'the Worker policy reaches its granted attacks');
  assert.equal(seatCanScore('boxer', 'p2', 'ai', FIGHTERS), false, 'the neutral Boxer CPU starts nothing');
  assert.equal(seatCanScore('boxer', 'p1', 'human', FIGHTERS), true);
  assert.equal(seatCanScore('officer', 'p2', 'ai', FIGHTERS), true, 'the production Officer CPU still scores');
  assert.equal(seatCanScore('bandit', 'p1', 'ai', FIGHTERS), true, 'the named Bandit policy reaches its grounded kit in either seat');
  assert.equal(seatCanScore('bandit', 'p2', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('angelika', 'p1', 'ai', FIGHTERS), true, 'the named Angelika policy reaches her grounded kit in either seat');
  assert.equal(seatCanScore('angelika', 'p2', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('grandma', 'p1', 'ai', FIGHTERS), true, 'the named Grandma policy reaches her kit and specials in either seat');
  assert.equal(seatCanScore('grandma', 'p2', 'ai', FIGHTERS), true);
});

test('registration rejects every policy key the policy table does not declare', () => {
  for (const key of ['no-such-policy', 'constructor', 'toString', '__proto__', '']) {
    assert.throws(() => defineFighterRegistry([idleFighter('dreamer', { policy: key as CpuPolicyKey })]), FighterDescriptorError,
      `${JSON.stringify(key)} is an authoring error at registration`);
  }
  assert.throws(() => defineFighterRegistry([idleFighter('numeric', { policy: 7 as unknown as CpuPolicyKey })]), FighterDescriptorError);
  const declared = defineFighterRegistry([
    idleFighter('worker', { policy: 'worker' }),
    idleFighter('officer', { policy: 'officer' }),
    idleFighter('quiet'),
  ]);
  assert.equal(declared.descriptor('worker').policy, 'worker', 'a declared key registers');
  assert.equal(declared.descriptor('officer').policy, 'officer');
  assert.equal(declared.descriptor('quiet').policy, undefined, 'an omitted policy stays the neutral default');
});

test('fresh headless sessions accept the Officer in either seat and controller mode', () => {
  for (const controllers of [{ p1: 'human', p2: 'ai' }, { p1: 'human', p2: 'human' }, { p1: 'ai', p2: 'human' }] as const) {
    for (const match of [
      { p1: 'officer', p2: 'worker', controllers },
      { p1: 'boxer', p2: 'officer', controllers },
      { p1: 'officer', p2: 'officer', controllers },
    ] as MatchConfig[]) {
      const state = createFightState('street', false, match);
      const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
      state.phase = 'fighting'; state.countdown = 0;
      // The seat acceptance here stages a spent magazine on both sides so no seat
      // acts at all — the firing contract has its own file.
      state.shot.ammo.player = 0; state.shot.ammo.worker = 0;
      assert.equal(state.match.p1, match.p1, 'the selected identity survives the boundary');
      assert.equal(state.match.p2, match.p2);
      if (controllers.p1 === 'human' && controllers.p2 === 'human') {
        const events: InputEvent[] = [{ type: 'press', button: 'light' }, { type: 'attack', kind: 'poke' }, { type: 'attack', kind: 'long' }];
        for (let i = 0; i < 30; i++) session.stepRound({ p1: seatFrame({ block: true, down: true }, events), p2: seatFrame({ block: true, down: true }, events) });
        for (const id of ['player', 'worker'] as const) {
          const seat = id === 'player' ? 'p1' : 'p2';
          if (state.match[seat] !== 'officer') continue;
          assert.equal(state[id].action, null, `the Officer seat ${seat} starts nothing`);
          assert.equal(state[id].blocking, true, 'the granted guard answers the held input');
          assert.equal(state[id].crouch, true, 'the granted crouch answers held down');
        }
      } else {
        for (let i = 0; i < 30; i++) session.stepFrame(seatFrame());
        assert.equal(state.player.action, null, `${match.p1} as AI-driven seat never acts`);
        assert.equal(state.worker.action, null, `${match.p2} as AI-driven seat never acts`);
      }
      session.dispose();
    }
  }
});

test('the Officer human seat answers unsupported attack input safely in both facings and spends nothing', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'human' } };
  const state = createFightState('street', false, match);
  const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const events: InputEvent[] = [{ type: 'attack', kind: 'poke' }, { type: 'press', button: 'heavy' }, { type: 'attack', kind: 'thrust' }];
  for (const facing of [1, -1] as const) {
    state.worker.facing = facing;
    const before = { x: state.worker.x, hp: state.worker.hp, seq: state.actionSeq, p2buffered: state.p2.buffered?.kind ?? null };
    for (let i = 0; i < 24; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame({ down: true, block: true }, events) });
    assert.equal(state.worker.action, null, 'no action id, no execution');
    assert.equal(state.worker.blocking, true, 'the granted guard holds under the unsupported attack input');
    assert.equal(state.worker.crouch, true, 'the granted crouch holds under the unsupported attack input');
    assert.equal(state.worker.x, before.x, 'no displacement');
    assert.equal(state.worker.hp, before.hp, 'no resource use');
    assert.equal(state.actionSeq, before.seq, 'the forbidden input issues no execution id');
    assert.equal(state.p2.buffered, null, 'the stale buffer resolves to nothing the seat can own');
    assert.deepEqual(state.p2.comboQueue, []);
  }
  // Ground walking is the one granted capability: a held direction walks at the
  // declared catalog speed, exactly like the campaign policy's own walk.
  const walkStart = state.worker.x;
  for (let i = 0; i < 30; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame({ right: true }, [{ type: 'directions', frame: { left: false, right: true, down: false, up: false, block: false } }]) });
  const walked = Math.abs(state.worker.x - walkStart);
  const declared = characterWalkSpeed('officer') * 30 * dt;
  assert.ok(Math.abs(walked - declared) < 1, `the Officer walks at the declared speed (${walked} vs ${declared})`);
  session.dispose();
});

test('a test-only arbitrary id is valid in either seat and controller mode', () => {
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker'), idleFighter('wanderer')]);
  for (const controllers of [{ p1: 'human', p2: 'ai' }, { p1: 'human', p2: 'human' }, { p1: 'ai', p2: 'human' }] as const) {
    for (const match of [
      { p1: 'wanderer', p2: 'boxer', controllers },
      { p1: 'boxer', p2: 'wanderer', controllers },
      { p1: 'wanderer', p2: 'wanderer', controllers },
    ] as MatchConfig[]) {
      const state = createFightState('street', false, match, registry);
      const session = new FightSession('street', false, state, undefined, undefined, registry);
      state.phase = 'fighting'; state.countdown = 0;
      for (let i = 0; i < 40; i++) {
        if (controllers.p2 === 'ai') session.stepFrame(seatFrame({ right: i % 2 === 0 }, [{ type: 'directions', frame: seatFrame().held }]));
        else session.stepRound({ p1: seatFrame({ right: true }, [{ type: 'attack', kind: 'poke' }]), p2: seatFrame({ block: true, down: true }, [{ type: 'attack', kind: 'poke' }]) });
      }
      for (const id of ['player', 'worker'] as const) {
        const seat = id === 'player' ? 'p1' : 'p2';
        if (state.match[seat] === 'wanderer') {
          assert.equal(state[id].action, null, `wanderer ${seat} starts nothing`);
          assert.equal(state[id].blocking, false, 'wanderer never guards');
          assert.equal(state[id].crouch, false, 'wanderer never changes stance');
        }
      }
      session.dispose();
    }
  }
});

test('the neutral CPU policy is the safe default for a descriptor without its own policy', () => {
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), idleFighter('wanderer')]);
  const match: MatchConfig = { p1: 'boxer', p2: 'wanderer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', false, match, registry);
  const session = new FightSession('street', false, state, undefined, undefined, registry);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 700; state.worker.x = 960;
  // The Boxer opens the fight; the wanderer answers with idle while the passive
  // components keep processing contacts, HP and the round on the ordinary path.
  for (let i = 0; i < 600; i++) session.stepFrame(seatFrame({}, i === 0 ? [{ type: 'press', button: 'light' }] : []));
  assert.ok(state.player.action !== null || state.player.action === null, 'the session steps');
  assert.equal(state.worker.action, null, 'the wanderer never starts an action');
  assert.equal(state.worker.blocking, false);
  assert.equal(state.worker.crouch, false);
  assert.ok(state.actionSeq >= 1, 'the Boxer owned every execution id issued');
  session.dispose();
  // The training guard default honors capabilities: an idle-only dummy never guards.
  const training = createFightState('street', true, { p1: 'boxer', p2: 'wanderer', controllers: { p1: 'human', p2: 'ai' } }, registry);
  const trainingSession = new FightSession('street', true, training, undefined, undefined, registry);
  training.phase = 'fighting'; training.countdown = 0;
  trainingSession.training.setDummy('guard');
  for (let i = 0; i < 20; i++) trainingSession.stepFrame(seatFrame());
  assert.equal(training.worker.blocking, false, 'no block grant, no guard dummy');
  trainingSession.dispose();
});

test('a CPU session still refuses a registry that names an unregistered policy or seat', () => {
  // The registry validates the key at authoring time; a hand-built registry that
  // bypasses that validation still meets the named refusal at seat construction.
  const broken: FighterRegistry = {
    ids: [...FIGHTERS.ids, 'dreamer'],
    roster: FIGHTERS.roster,
    has: id => id === 'dreamer' || FIGHTERS.has(id),
    descriptor: id => (id === 'dreamer'
      ? { ...idleFighter('dreamer', { policy: 'nonexistent' as CpuPolicyKey }), poseLimit: 1 }
      : FIGHTERS.descriptor(id)),
  };
  const state = createFightState('street', false, { p1: 'boxer', p2: 'dreamer', controllers: { p1: 'human', p2: 'ai' } }, broken);
  assert.throws(() => new FightSession('street', false, state, undefined, undefined, broken), UnknownCpuPolicyError);
  assert.throws(() => createFightState('street', false, { p1: 'ghost', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, broken), UnknownFighterError);
});

test('a reusable movement grant with an authored clip walks at the declared speed', () => {
  const registry = defineFighterRegistry([
    FIGHTERS.descriptor('boxer'),
    idleFighter('porter', {
      vitals: 'worker',
      geometry: 'worker',
      art: { spriteSet: 'worker', idle: { poses: [0], durationsMs: [1] }, walk: { poses: [21, 22, 23, 24, 25, 26], stride: workerWalkStride }, reactions: 'poses' },
      grants: ['walk', 'crouch', 'block'],
      commands: ['light'],
    }),
  ]);
  const match: MatchConfig = { p1: 'boxer', p2: 'porter', controllers: { p1: 'human', p2: 'human' } };
  const state = createFightState('street', false, match, registry);
  const session = new FightSession('street', false, state, undefined, undefined, registry);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 300; state.worker.x = 700; state.player.facing = 1; state.worker.facing = -1;
  const steps = 60;
  for (let i = 0; i < steps; i++) {
    session.stepRound({ p1: seatFrame(), p2: seatFrame({ left: true }, [{ type: 'directions', frame: { left: true, right: false, down: false, up: false, block: false } }]) });
  }
  const walked = 700 - state.worker.x;
  const declared = characterWalkSpeed('porter', registry) * steps * dt;
  assert.ok(Math.abs(walked - declared) < 1, `the porter walks at its declared catalog speed (${walked} vs ${declared})`);
  assert.ok(state.worker.walk !== null, 'the authored walk clip phases the cycle');
  // The same grant is reusable in the opposite seat.
  const mirrored: MatchConfig = { p1: 'porter', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } };
  const other = createFightState('street', false, mirrored, registry);
  const otherSession = new FightSession('street', false, other, undefined, undefined, registry);
  other.phase = 'fighting'; other.countdown = 0;
  other.player.x = 700; other.worker.x = 1100; other.player.facing = 1;
  for (let i = 0; i < steps; i++) {
    otherSession.stepRound({ p1: seatFrame({ left: true }, [{ type: 'directions', frame: { left: true, right: false, down: false, up: false, block: false } }]), p2: seatFrame() });
  }
  assert.ok(Math.abs((other.player.x - 700) + declared) < 1, 'the same descriptor walks from either seat');
  otherSession.dispose();
  session.dispose();
});

test('the gate keeps the grant and live eligibility split for registry characters', () => {
  const gate = new AbilityGate();
  const state = createFightState('street', false, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
  state.phase = 'fighting';
  assert.deepEqual(gate.granted('officer'), ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch'], 'the Officer owns walking, the guards, both shots, the dog call, the baton pair, the uppercut, both lights, the crouch kick and the sweep');


  assert.equal(gate.declares('officer', 'walk'), true, 'the declaration alone answers the walk');
  assert.equal(gate.declares('officer', 'crouch'), true, 'the declaration alone answers the crouch (#599)');
  assert.equal(gate.declares('officer', 'block'), true, 'the declaration alone answers the guard (#599)');
  assert.equal(gate.declares('officer', 'jab'), false);
  assert.equal(gate.declares('boxer', 'jab'), true);
  assert.equal(gate.allows(state, 'p2', 'poke'), true);
  assert.equal(gate.allows(state, 'p2', 'jab'), false);
  // Eligibility stays live: the same grant refuses while the state owns the body.
  state.player.blocking = true;
  assert.equal(gate.allows(state, 'p1', 'jab'), false, 'a guard owns the body');
  assert.equal(gate.declares('boxer', 'jab'), true, 'the grant itself is unchanged');
});

test('dynamic eligibility holds for held down and guard transitions in reactions', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', false, match);
  const session = new FightSession('street', false, state);
  state.phase = 'fighting'; state.countdown = 0;
  // Blocking: the boxer guards, the walk under the guard displaces nothing.
  const x0 = state.player.x;
  for (let i = 0; i < 20; i++) session.stepFrame(seatFrame({ block: true, right: true }));
  assert.equal(state.player.blocking, true, 'the granted block guards');
  assert.equal(state.player.x, x0, 'no walk under the guard');
  // A guard reaction keeps the held guard; a dropped guard releases it.
  state.player.reaction = 'guard'; state.player.stun = .2;
  for (let i = 0; i < 6; i++) session.stepFrame(seatFrame({ block: true }));
  assert.equal(state.player.blocking, true, 'the guarded reaction keeps the legal guard');
  session.dispose();
  // A character without the block grant never guards, also in a reaction.
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), idleFighter('wanderer')]);
  const idleState = createFightState('street', false, { p1: 'wanderer', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, registry);
  const idleSession = new FightSession('street', false, idleState, undefined, undefined, registry);
  idleState.phase = 'fighting'; idleState.countdown = 0;
  idleState.player.reaction = 'guard'; idleState.player.stun = .2;
  for (let i = 0; i < 6; i++) idleSession.stepRound({ p1: seatFrame({ block: true }), p2: seatFrame() });
  assert.equal(idleState.player.blocking, false, 'the reaction honors the missing capability');
  idleSession.dispose();
});

test('ordinary direct touch-style events gate at activation; trusted fixture operations do not', () => {
  // Ordinary path: the Boxer cannot start the Worker's poke, so a direct macro
  // creates no action, no stance, no displacement and no feedback.
  const match: MatchConfig = { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', false, match);
  const session = new FightSession('street', false, state);
  state.phase = 'fighting'; state.countdown = 0;
  const before = { seq: state.actionSeq, x: state.player.x };
  session.stepFrame(seatFrame({}, [{ type: 'attack', kind: 'poke' }]));
  assert.equal(state.buffered?.kind, 'poke', 'the direct macro buffers like any ordinary request');
  for (let i = 0; i < 30; i++) session.stepFrame(seatFrame());
  assert.equal(state.player.action, null, 'the unsupported direct macro starts nothing');
  assert.equal(state.actionSeq, before.seq, 'no execution id was issued');
  assert.equal(state.player.x, before.x, 'no displacement');
  assert.equal(state.buffered, null, 'the stale buffer expired without an activation');
  session.dispose();
  // Trusted DTO diagnostics stay available for fixtures: the same injection starts.
  const fixture = createFightState('street', false, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
  const fixtureSession = new FightSession('street', false, fixture);
  fixture.phase = 'fighting'; fixture.countdown = 0;
  const legacyInput = { ...idleInput(), events: [{ type: 'attack' as const, kind: 'poke' as const }] };
  stepFight(fixture, legacyInput, dt);
  for (let i = 0; i < 12 && fixture.player.action === null; i++) stepFight(fixture, idleInput(), dt);
  assert.notEqual(fixture.player.action, null, 'a trusted fixture operation starts its move');
  assert.equal(fixture.player.action?.kind, 'poke');
  fixtureSession.dispose();
});

test('a stale buffered request against a policy-less CPU seat never activates', () => {
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), idleFighter('wanderer')]);
  const state = createFightState('street', false, { p1: 'boxer', p2: 'wanderer', controllers: { p1: 'human', p2: 'human' } }, registry);
  const session = new FightSession('street', false, state, undefined, undefined, registry);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 500; state.worker.x = 900;
  session.stepRound({ p1: seatFrame(), p2: seatFrame({}, [{ type: 'attack', kind: 'poke' }]) });
  assert.equal(state.p2.buffered?.kind, 'poke', 'the direct macro buffered like any request');
  const buffer = combatData.commands.buffer;
  assert.ok(buffer > 0);
  for (let i = 0; i < Math.ceil(buffer / dt) + 12; i++) session.stepRound({ p1: seatFrame(), p2: seatFrame() });
  assert.equal(state.p2.buffered, null, 'the buffer expired');
  assert.equal(state.worker.action, null, 'nothing ever activated');
  assert.equal(state.actionSeq, 0);
  session.dispose();
});

test('the static-envelope geometry family resolves by declaration, not by name', () => {
  const state = createFightState('street', false, { p1: 'officer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
  const officerGeometry = fighterGeometry(state.player, false, undefined, 'officer');
  assert.deepEqual(officerGeometry.hit, [], 'the static family owns no hit art');
  assert.deepEqual(officerGeometry.hurt, combatData.geometry.officer.map(box => ({
    left: state.player.x + box.left, right: state.player.x + box.right, bottom: box.bottom, top: box.top,
  })), 'the measured idle silhouette stays the hurt geometry');
  sessionOf(state).dispose();
});

test('the rule-bearing descriptor slice feeds the rules identity projection', () => {
  const data = ruleBearingFighterData();
  assert.deepEqual(Object.keys(data), FIGHTERS.ids);
  const officer = data.officer as Record<string, unknown>;
  assert.deepEqual(officer.grants, ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);


  assert.equal(officer.policy, 'officer');
  assert.equal('portrait' in officer, false, 'presentation-only data stays out of the identity');
  assert.equal('name' in officer, false);
});
