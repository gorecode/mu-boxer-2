import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData, ATTACK_IDS, OFFICER_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterAttackGrants, defineFighterRegistry } from '../src/fight/fighters.ts';
import { celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, legacyMatch, seatRuntime } from '../src/fight/state.ts';
import { stepFight, type Fight } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { actorSprite } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import type { DirectionFrame, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { FIGHTERS as REGISTRY } from '../src/fight/fighters.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { referenceTarget } from '../src/animation-viewer/reference.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';

const dt = 1 / 120;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
/** The standing rear-kick command: the declared Rear Kick button alone (#679). */
const kick = (): FightInput => frame({}, [press('rearKick')]);
const idle = (): FightInput => idleFightInput();
/** The live action kind of a fighter, read without the assert narrowing the property. */
const kindOf = (f: Fight['player']): string | null => f.action?.kind ?? null;

/** Starts the round and steps past the countdown; the returned state is the mutable fixture. */
function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(s.phase, 'fighting');
  return s;
}

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
  facing: 1 | -1;
}

/** A two-human round with the Officer on the named seat and the Boxer opposite at `gap`. */
function branch(seat: 'p1' | 'p2', gap = 340): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'officer', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'officer', p2Controller: 'human' });
  const s = begin(round);
  const facing: 1 | -1 = seat === 'p1' ? 1 : -1;
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 830; s.worker.facing = -1;
    s.player.x = 830 - gap; s.player.facing = 1;
  }
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat, facing };
}

/** Steps the round once with the named seat's sample and the other seat's sample. */
function step(b: Branch, sample: FightInput, other: FightInput = idle()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

/** Steps until the seat's action clears; returns every collected event and the finish step count. */
function finish(b: Branch, other: FightInput = idle(), hold: FightInput = idle()): { events: FightEvent[]; steps: number } {
  const events: FightEvent[] = [];
  let steps = 0;
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    events.push(...step(b, hold, other));
    steps = i + 1;
  }
  assert.equal(b.me.action, null, 'the rear kick completes');
  return { events, steps };
}

test('the rear kick is one authored two-cel clip with one mid contact and the production grant', () => {
  assert.ok(ATTACK_IDS.includes('officerRearKick'));
  assert.ok(OFFICER_ATTACK_IDS.includes('officerRearKick'), 'the Officer move stays outside the Boxer art family');
  const m = moves.officerRearKick;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.11, 0], ['active', 0.11, 1], ['recovery', 0.07, 0],
  ], 'prepare 110 ms, the one contact 110 ms and the prepare retract 70 ms');
  assert.ok(Math.abs(m.windup - .11) < 1e-9);
  assert.ok(Math.abs(m.active - .11) < 1e-9);
  assert.ok(Math.abs(m.recovery - .07) < 1e-9);
  // The existing standing rear kick's ordinary outcome, on Officer geometry: the
  // stronger initial impact and the longer recovery than the front-leg kick.
  assert.equal(m.damage, 21);
  assert.equal(m.level, 'mid');
  assert.equal(m.reaction, 'heavy');
  assert.equal(m.lift, 0);
  assert.equal(m.push, 95);
  assert.equal(m.hitstun, 0.42);
  assert.deepEqual(m.stop, [0.065, 0.09]);
  // The approved art cadence is the longer one: the rear kick's 70 ms retract
  // follows its 110/110 ms prepare and contact, against the front kick's 80/90/60 ms.
  const registration = JSON.parse(readFileSync(new URL('../../handoff/precinct-graphics/grounded-normals/registration.json', import.meta.url), 'utf8')) as {
    timelines: Record<string, [string, number][]>;
  };
  const rear = registration.timelines['rear-kick']!.map(([, ms]) => ms);
  const front = registration.timelines['lead-kick']!.map(([, ms]) => ms);
  assert.equal(m.recovery, 0.07, 'the approved rear-kick retract is the 70 ms cel');
  assert.ok(m.recovery > front[3]! / 1000, 'the rear kick retracts slower than the approved front kick');
  assert.ok(m.windup + m.active + m.recovery > (front[1]! + front[2]! + front[3]!) / 1000,
    'the approved rear-kick clip is longer than the front kick');
  assert.deepEqual([rear[1], rear[2], rear[3]], [110, 110, 70], 'the registered rear-kick cadence');
  for (const cel of m.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'the rest of the animation is inactive');
  const active = m.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1, 'the contact cel is the only contact window');
  assert.equal(active[0]!.hit.length, 1, 'one melee contact');
  // The measured extended boot bounds the zone: the drawn tip is 434.4 forward
  // over the 261.1..338.1 boot band.
  const measured = combatData.geometry.officerRearKick;
  assert.equal(measured.length, 2);
  assert.equal(measured[1]![1]!.right, 434.4, 'the extended boot tip measurement is the registered geometry');
  const hit = active[0]!.hit[0]!;
  assert.equal(hit.right, measured[1]![1]!.right, 'the active zone ends on the measured boot tip');
  assert.ok(hit.bottom <= 261.1 && hit.top >= 338.1, 'the measured extended boot sits inside the zone');
  assert.equal(hit.left, 55, 'the zone starts at the shared melee body edge');
  assert.equal(m.range, 434.4 + 65, 'the catalog reach follows the measured zone');
  // The hurt envelopes are the measured per-key tables, not a second copy.
  for (const cel of m.cels) assert.deepEqual(cel.hurt, measured[cel.pose]);
  // The production grant list keeps the standing pair, both shots, the dog call,
  // the crouching launcher, the lights, the crouch kick and the grounded sweep.
  assert.deepEqual(FIGHTERS.descriptor('officer').grants,
    ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.deepEqual(fighterAttackGrants('officer'),
    ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);

  assert.deepEqual(FIGHTERS.descriptor('officer').commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Rear Kick button is declared');
  assert.ok(!FIGHTERS.descriptor('officer').grants.includes('leadKick'), 'the standing front kick stays ungranted');
  const manifest = validateSpriteManifest(manifestJson);
  assert.deepEqual(manifest.officerRearKick, [
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
  ]);
});

test('the runtime assets are certified: two sources, lossless WebP, SHA-256, planted front support and the ledger', () => {
  type Record = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; support: { front?: number[] }; rgba_matches_source: boolean; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/rear-kick-integration/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [0, 1]);
  assert.deepEqual(records.map(record => record.id), ['officer-rear-kick-rear-kick-prepare', 'officer-rear-kick-rear-kick-contact']);
  const manifest = validateSpriteManifest(manifestJson);
  const sums = new Map(readFileSync(new URL('../../handoff/precinct-graphics/grounded-normals/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path.replace(/^\.\//, ''), hash];
    }));
  for (const [position, record] of records.entries()) {
    assert.equal(record.key, 'officerRearKick');
    assert.equal(record.source_revision, '795199eb7bc21d71647e1e83cc6110f95dcfbafb');
    assert.deepEqual(record.support, { front: [343, 570] }, `${record.id}: the front support stays planted`);
    assert.deepEqual(manifest.officerRearKick[record.index], { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 });
    assert.equal(record.rgba_matches_source, true);
    assert.ok(record.sole_above_anchor >= 0 && record.sole_above_anchor <= 3, `${record.id} sole registered`);
    const bytes = readFileSync(new URL(`../${record.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    assert.equal(record.source_sha256, sums.get(record.source.replace('handoff/precinct-graphics/grounded-normals/', '')),
      `${record.source} must match the pinned sums`);
    assert.deepEqual(record.runtime, `public/art/fight/officer-rear-kick-${position}.webp`);
  }
  assert.deepEqual(combatData.geometry.officerRearKick, [[
    { left: 57.8, bottom: 0, right: 250.4, top: 192.6 },
    { left: -50.3, bottom: 192.6, right: 233.3, top: 481.5 },
    { left: 52.4, bottom: 481.5, right: 141.2, top: 547.8 },
  ], [
    { left: 71.7, bottom: 0, right: 185.1, top: 192.6 },
    { left: -83.5, bottom: 192.6, right: 434.4, top: 481.5 },
    { left: -27.8, bottom: 481.5, right: 61.0, top: 548.9 },
  ]], 'the measured per-cel envelopes are the shipped geometry');
});

test('the Rear Kick button starts the standing kick in both seats and facings with the planted front foothold', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const start = b.me.x, startFacing = b.me.facing;
    const events = step(b, kick());
    assert.equal(b.me.action?.kind, 'officerRearKick', `${seat}: the Rear Kick button starts the approved standing kick`);
    assert.equal(b.me.action?.exec, 1, `${seat}: one execution id`);
    assert.deepEqual(events.filter(event => event.type === 'hit'), [], 'a start is not a contact');
    const done = finish(b);
    const hits = done.events.filter(event => event.type === 'hit');
    assert.equal(hits.length, 1, `${seat}: exactly one contact`);
    assert.equal(hits[0]!.attack, 'officerRearKick');
    assert.equal(hits[0]!.power, 21, `${seat}: the existing standing rear-kick damage`);
    assert.equal(b.other.hp, 200 - 21, `${seat}: one clean hit takes 21`);
    assert.equal(b.other.reaction, 'heavy', `${seat}: the ordinary heavy reaction`);
    assert.ok(b.other.y === 0, `${seat}: the target stays on the ground`);
    assert.equal(b.other.hp > 0, true);
    assert.ok(done.steps <= 130, `${seat}: the 290 ms kick plus its own hitstop finishes on time (${done.steps} steps)`);
    assert.equal(b.me.x, start, `${seat}: the root stays planted`);
    assert.equal(b.me.facing, startFacing, `${seat}: no side swap`);
    assert.equal(b.me.crouch, false, `${seat}: the standing kick leaves the stance standing`);
    b.round.dispose();
  }
});

test('the contact boundary follows the measured boot: the catalog range lands, one tenth further misses', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const inside = branch(seat, moves.officerRearKick.range);
    step(inside, kick());
    const landed = finish(inside);
    assert.equal(landed.events.filter(event => event.type === 'hit').length, 1, `${seat}: the boot reaches the catalog range`);
    assert.equal(inside.other.reaction, 'heavy', `${seat}: the reach hit is the ordinary heavy hit`);
    inside.round.dispose();

    const outside = branch(seat, moves.officerRearKick.range + 0.1);
    step(outside, kick());
    const whiffed = finish(outside);
    assert.equal(whiffed.events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the boot stops just short`);
    assert.equal(whiffed.events.filter(event => event.type === 'miss').length, 1, `${seat}: the ordinary whiff resolves once`);
    assert.equal(outside.other.hp, 200, `${seat}: a whiff deals no damage`);
    assert.equal(outside.other.reaction, null, `${seat}: a whiff never reacts`);
    outside.round.dispose();
  }
});

test('a held mid guard blocks the rear kick without health damage, and a clean hit is not a knockdown', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // A standing guard stops the mid line.
    const stand = branch(seat, 340);
    const highGuard = frame({ block: true });
    step(stand, kick(), highGuard);
    const blocked = finish(stand, highGuard);
    assert.equal(blocked.events.filter(event => event.type === 'block').length, 1, `${seat}: the mid guard keeps the kick out`);
    assert.equal(blocked.events.filter(event => event.type === 'hit').length, 0, `${seat}: a guarded kick lands no contact`);
    assert.equal(stand.other.hp, 200, `${seat}: the guard keeps full health`);
    stand.round.dispose();

    // The crouching guard is still a guard: the mid line is blocked the same way.
    const low = branch(seat, 340);
    const lowGuard = frame({ block: true, down: true });
    step(low, kick(), lowGuard);
    const lowBlocked = finish(low, lowGuard);
    assert.equal(lowBlocked.events.filter(event => event.type === 'block').length, 1, `${seat}: the held low guard also stops the mid line`);
    assert.equal(low.other.hp, 200, `${seat}: the held low guard keeps full health`);
    low.round.dispose();
  }
});

test('the rear kick works beside the granted front kick, and a seat without the grant stays harmless', () => {
  // The production Officer owns both standing kicks; the rear kick still starts
  // with the front kick granted, and the plain Lead Kick press keeps its own
  // standing front kick instead of the rear route.
  const b = branch('p1', 340);
  step(b, frame({}, [press('leadKick')]));
  assert.equal(kindOf(b.me), 'officerLeadKick', 'the granted standing front kick starts its own kick');
  for (let i = 0; i < 80 && b.me.action; i++) step(b, idle());
  step(b, kick());
  assert.equal(kindOf(b.me), 'officerRearKick', 'the rear kick still starts beside the front-kick grant');
  const done = finish(b);
  assert.equal(done.events.filter(event => event.type === 'hit').length, 1, 'the sibling kick never blocks the rear kick');
  b.round.dispose();

  // A staged descriptor without the rear-kick grant refuses the same button with
  // no action, no execution id and no buffered request left behind.
  const base = FIGHTERS.descriptor('officer');
  const staged = defineFighterRegistry([
    FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker'),
    { ...base, grants: base.grants.filter(grant => grant !== 'officerRearKick') },
  ]);
  const match = legacyMatch();
  match.p1 = 'officer';
  const state = createFightState('street', false, match, staged);
  state.phase = 'fighting'; state.countdown = 0;
  const session = new FightSession('street', false, state, undefined, undefined, staged);
  session.stepFrame(kick());
  assert.equal(state.player.action, null, 'an ungranted rear kick starts nothing');
  assert.equal(state.actionSeq, 0, 'no execution id');
  session.dispose();
});

test('the firearm chords, the dog chord, the baton, the crouching launcher, the lights and the crouch kick keep their precedence', () => {
  // Both shot chords still resolve their aims with the declared Rear Kick button.
  for (const [chord, aim] of [['straight', 'shot'], ['down', 'shotDown']] as const) {
    const match = legacyMatch();
    match.p1 = 'officer';
    const state = createFightState('street', false, match, FIGHTERS);
    state.phase = 'fighting'; state.countdown = 0;
    const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
    const back = state.player.facing === 1 ? { left: true } : { right: true };
    const forward = state.player.facing === 1 ? { right: true } : { left: true };
    const first = chord === 'straight' ? back : forward, second = chord === 'straight' ? forward : back;
    session.stepFrame(frame(first, [{ type: 'directions', frame: { ...neutral(), ...first } }]));
    session.stepFrame(frame({}, [{ type: 'directions', frame: neutral() }]));
    session.stepFrame(frame(second, [{ type: 'directions', frame: { ...neutral(), ...second } }, press('rearKick')]));
    assert.equal(state.player.action?.kind, aim, `the ${chord} chord keeps its firearm aim over the rear-kick button`);
    session.dispose();
  }
  // Up + Heavy stays the dog chord; plain Heavy the baton; Down + Heavy the
  // crouching launcher; plain Light the left punch; Down + Lead Kick the crouch kick.
  const cases: [FightInput, string | null][] = [
    [frame({ up: true }, [press('heavy')]), null],
    [frame({}, [press('heavy')]), 'baton'],
    [frame({ down: true }, [press('heavy')]), 'batonUpper'],
    [frame({}, [press('light')]), 'lightLeft'],
    [frame({ down: true }, [press('leadKick')]), 'officerCrouchKick'],
    [frame({ down: true, left: true }, [press('leadKick')]), 'officerSweep'],
  ];
  for (const [sample, kind] of cases) {
    const match = legacyMatch();
    match.p1 = 'officer';
    const state = createFightState('street', false, match, FIGHTERS);
    state.phase = 'fighting'; state.countdown = 0;
    const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
    session.stepFrame(sample);
    assert.equal(state.player.action?.kind ?? null, kind, `${JSON.stringify(sample.held)} keeps its own officer action`);
    if (sample.held.up) assert.equal(state.dogSummon.active.player?.phase, 'call', 'the dog call still owns the up + heavy press');
    session.dispose();
  }
  // The rear kick owns the Rear Kick button only: the Lead Kick press keeps its own
  // routes and the two leg buttons never borrow each other's action.
  const standing = branch('p1');
  step(standing, kick());
  assert.equal(standing.me.action?.kind, 'officerRearKick', 'the Rear Kick button starts the rear kick');
  finish(standing);
  step(standing, frame({}, [press('leadKick')]));
  assert.equal(standing.me.action?.kind, 'officerLeadKick', 'the standing Lead Kick keeps its own front kick');
  for (let i = 0; i < 80 && standing.me.action; i++) step(standing, idle());
  step(standing, frame({ down: true }, [press('leadKick')]));
  assert.equal(kindOf(standing.me), 'officerCrouchKick', 'Down + Lead Kick keeps the crouch kick');
  standing.round.dispose();
});

test('a held crouch refuses the rear kick in both seats and leaves no buffered kick', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const crouch = frame({ down: true });
    step(b, crouch);
    assert.equal(b.me.crouch, true, `${seat}: Down holds the Officer in the crouch stance`);
    const seq = b.s.actionSeq;
    const pressed = step(b, frame({ down: true }, [press('rearKick')]));
    assert.equal(b.me.action, null, `${seat}: a Rear Kick press held Down starts no action`);
    assert.equal(b.s.actionSeq, seq, `${seat}: the refused press issues no execution id`);
    assert.equal(seatRuntime(b.s, seat).buffered, null, `${seat}: the refused press leaves no buffered kick`);
    assert.deepEqual(pressed.filter(event => event.type === 'hit' || event.type === 'miss'), [], `${seat}: the refused press resolves no contact`);
    // Releasing Down without a fresh press starts nothing, even after the
    // buffered-request window has passed.
    for (let i = 0; i < 30; i++) step(b, idle());
    assert.equal(b.me.crouch, false, `${seat}: releasing Down stands the Officer back up`);
    assert.equal(b.me.action, null, `${seat}: the release never starts a stored kick`);
    assert.equal(b.s.actionSeq, seq, `${seat}: the release still issues no execution id`);
    // The very same button from the stance starts the kick and lands one 21-HP mid hit.
    step(b, kick());
    assert.equal(kindOf(b.me), 'officerRearKick', `${seat}: a fresh standing press starts the rear kick`);
    const done = finish(b);
    const hits = done.events.filter(event => event.type === 'hit');
    assert.equal(hits.length, 1, `${seat}: the fresh standing press lands exactly one hit`);
    assert.equal(hits[0]!.attack, 'officerRearKick');
    assert.equal(hits[0]!.power, 21, `${seat}: the clean hit keeps the 21-HP mid damage`);
    assert.equal(b.other.hp, 200 - 21, `${seat}: one fresh hit takes 21`);
    assert.equal(b.me.crouch, false, `${seat}: the standing kick finishes in the stance`);
    b.round.dispose();
  }
});

test('the held crouch keeps its own Lead Kick routes while the gate refuses the standing pair', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const crouchKick = branch(seat);
    step(crouchKick, frame({ down: true }, [press('leadKick')]));
    assert.equal(crouchKick.me.action?.kind, 'officerCrouchKick', `${seat}: Down + Lead Kick keeps the crouch kick`);
    for (let i = 0; i < 80 && crouchKick.me.action; i++) step(crouchKick, frame({ down: true }));
    crouchKick.round.dispose();

    const sweep = branch(seat);
    step(sweep, frame(sweep.facing === 1 ? { down: true, left: true } : { down: true, right: true }, [press('leadKick')]));
    assert.equal(sweep.me.action?.kind, 'officerSweep', `${seat}: Down + Back + Lead Kick keeps the sweep`);
    for (let i = 0; i < 80 && sweep.me.action; i++) step(sweep, frame({ down: true }));
    sweep.round.dispose();
  }
});

test('the shared gate refuses the standing rear kick out of a held crouch', () => {
  const gate = new AbilityGate();
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.crouch = true;
  assert.equal(gate.declares('officer', 'officerRearKick'), true, 'the Officer declares the rear kick');
  assert.equal(gate.eligible(state, 'p1', 'officerRearKick'), false, 'a held crouch is not a standing stance');
  assert.equal(gate.allows(state, 'p1', 'officerRearKick'), false, 'the crouched seat cannot start the standing kick');
  let started = 0;
  assert.equal(gate.request(state, 'p1', 'officerRearKick', () => { started++; }), false, 'the refused request runs no activation');
  assert.equal(started, 0, 'no start happens behind the refusal');
  state.player.crouch = false;
  assert.equal(gate.allows(state, 'p1', 'officerRearKick'), true, 'the stance restores the standing kick');
});

test('hitstop holds the contact drawing and pause freezes the kick', () => {
  const b = branch('p1', 340);
  step(b, kick());
  let contactTime = -1;
  for (let i = 0; i < 40 && contactTime < 0; i++) {
    const events = step(b, idle());
    if (events.some(event => event.type === 'hit')) contactTime = b.me.action!.time;
  }
  assert.ok(contactTime > 0, 'the contact happens inside the active cel');
  const sprite = actorSprite(b.me, false, 'officer', b.s.time);
  assert.equal(sprite.category, 'officerRearKick', 'the contact drawing comes from the registered set');
  assert.equal(sprite.index, 1, 'the active cel is the contact drawing');
  const before = b.me.action!.time;
  for (let i = 0; i < 3; i++) step(b, idle());
  assert.equal(b.me.action!.time, before, 'the hitstop holds the action clock on the contact pose');
  assert.equal(actorSprite(b.me, false, 'officer', b.s.time).index, 1, 'the hitstop keeps the contact drawing');
  // Pause freezes the action and the pose until resume.
  b.round.pause();
  const pausedTime = b.me.action?.time ?? -1;
  for (let i = 0; i < 3; i++) step(b, idle());
  assert.equal(b.me.action?.time, pausedTime, 'pause holds the action clock');
  b.round.resume();
  for (let i = 0; i < 80; i++) {
    step(b, idle());
    if (!b.me.action) break;
  }
  assert.equal(b.me.action, null, 'the resumed kick completes');
  assert.equal(b.me.x, 430, 'the kick never moved the root');
  b.round.dispose();
});

test('a moment saved inside the rear kick restores the same action and lands once', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 730; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(kick());
  for (let i = 0; i < 4; i++) session.stepFrame(idle());
  assert.equal(state.player.action?.kind, 'officerRearKick', 'the saved moment sits inside the kick windup');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'officerRearKick', 'the file carries the live rear kick');
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  assert.equal(restored.player.action?.kind, 'officerRearKick', 'the restored moment keeps the same kick');
  let hits = 0;
  for (let i = 0; i < 160; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored kick lands exactly once');
  assert.equal(restored.worker.hp, 200 - 21, 'the restored contact keeps the 21 damage');
  assert.equal(restored.worker.reaction, 'heavy', 'the restored contact stays a heavy reaction');
  session.dispose();
});

test('the Officer practice seat, the pause guide and the DEV viewer offer the rear kick', () => {
  // The free-practice staging accepts the real rear-kick route on the Officer seat.
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(kick());
  assert.equal(state.player.action?.kind, 'officerRearKick', 'the practice seat plays the granted kick');
  session.dispose();
  // The pause guide keeps one Officer row with the plain Rear Kick button.
  const guide = versusGuideEntries('officer', FIGHTERS);
  const row = guide.find(entry => entry.move === 'officerRearKick');
  assert.ok(row, 'the pause guide lists the rear kick');
  assert.deepEqual(row!.steps, [{ button: 'rearKick' }]);
  for (const character of ['worker', 'boxer'] as const) {
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'officerRearKick'), `${character} keeps no rear-kick row`);
  }
  // The touch panel reaches the declared Rear Kick button on the Officer row.
  const panel = fighterTouchInputs('officer');
  assert.ok(panel.includes('rearKick'), 'the Officer panel prints the Rear Kick button');
  // The DEV viewer card carries the approved copy and the real scene.
  const card = referenceTarget('officer', 'officerRearKick');
  assert.equal(card?.scene.move, 'officerRearKick');
  assert.ok(card!.label.length > 0 && card!.use.length > 0 && card!.limit.length > 0);
  // The catalog resolves the same two cels at their real times.
  for (const [time, pose] of [[0, 0], [0.109, 0], [0.11, 1], [0.219, 1], [0.22, 0], [0.29, 0]] as const) {
    assert.equal(celAt('officerRearKick', time, moves).cel.pose, pose, `t=${time}s draws pose ${pose}`);
  }
  assert.equal(strikeAt('officerRearKick', 0.05, moves), -1, 'the prepare windup has no contact');
  assert.equal(strikeAt('officerRearKick', 0.12, moves), 0, 'the contact cel is the one contact window');
  assert.equal(strikeAt('officerRearKick', 0.23, moves), -1, 'the retract is inactive');
  // The live geometry reads the measured contact zone and per-cel hurt envelope.
  const probe = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, REGISTRY);
  probe.player.facing = 1;
  probe.player.action = { kind: 'officerRearKick', time: 0.12, connected: false };
  const geometry = fighterGeometry(probe.player, false, moves, 'officer');
  assert.equal(geometry.hit.length, 1, 'the active contact carries the measured zone');
  assert.equal(geometry.hit[0]!.right, probe.player.x + 434.4);
  assert.equal(geometry.hit[0]!.bottom, 250);
  assert.equal(geometry.hit[0]!.top, 350);
  assert.deepEqual(geometry.hurt, combatData.geometry.officerRearKick[1]!.map(box => ({
    left: probe.player.x + box.left, right: probe.player.x + box.right, bottom: box.bottom, top: box.top,
  })));
});

test('the rear kick integration moves the rules identity', () => {
  assert.equal(RULES_IDENTITY_VERSION, 61, 'the standing requirement of the rear kick moves the rules identity (#688)');
});
