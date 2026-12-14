import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData, ATTACK_IDS, OFFICER_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterAttackGrants, defineFighterRegistry, type FighterDescriptor } from '../src/fight/fighters.ts';
import { celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, legacyMatch } from '../src/fight/state.ts';
import { stepFight, type Fight } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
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
/** The grounded crouch-punch command: Down + Light (#677). */
const punch = (): FightInput => frame({ down: true }, [press('light')]);
const light = (): FightInput => frame({}, [press('light')]);
const idle = (): FightInput => idleFightInput();
const crouch = (): FightInput => frame({ down: true });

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
function branch(seat: 'p1' | 'p2', gap = 240): Branch {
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
  assert.equal(b.me.action, null, 'the crouch punch completes');
  return { events, steps };
}

test('the crouch punch is one authored two-cel clip with one low contact and the production grant', () => {
  assert.ok(ATTACK_IDS.includes('officerCrouchPunch'));
  assert.ok(OFFICER_ATTACK_IDS.includes('officerCrouchPunch'), 'the Officer move stays outside the Boxer art family');
  const m = moves.officerCrouchPunch;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.06, 0], ['active', 0.07, 1], ['recovery', 0.05, 0],
  ], 'prepare 60 ms, the one contact 70 ms and the prepare retract 50 ms');
  assert.ok(Math.abs(m.windup - .06) < 1e-9);
  assert.ok(Math.abs(m.active - .07) < 1e-9);
  assert.ok(Math.abs(m.recovery - .05) < 1e-9);
  // The existing ground crouch punch's ordinary outcome, on Officer geometry: a
  // clean hit never knocks down.
  assert.equal(m.damage, 11);
  assert.equal(m.level, 'low');
  assert.equal(m.reaction, 'light');
  assert.equal(m.lift, 0);
  assert.equal(m.push, 25);
  assert.equal(m.hitstun, 0.38);
  assert.deepEqual(m.stop, [0.04, 0.065]);
  for (const cel of m.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'the rest of the animation is inactive');
  const active = m.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1, 'the contact cel is the only contact window');
  assert.equal(active[0]!.hit.length, 1, 'one melee contact');
  // The measured fist bounds the zone: the drawn tip is 231.1 forward over the
  // 216.1..260.0 fist band.
  const measured = combatData.geometry.officerCrouchPunch;
  assert.equal(measured.length, 2);
  assert.equal(measured[1]![1]!.right, 231.1, 'the fist tip measurement is the registered geometry');
  const hit = active[0]!.hit[0]!;
  assert.equal(hit.right, measured[1]![1]!.right, 'the active zone ends on the measured fist tip');
  assert.ok(hit.bottom <= 216.1 && hit.top >= 260.0, 'the measured fist sits inside the zone');
  assert.equal(hit.left, 55, 'the zone starts at the shared melee body edge');
  // The hurt envelopes are the measured per-key tables, not a second copy.
  for (const cel of m.cels) assert.deepEqual(cel.hurt, measured[cel.pose]);
  // The production grant list keeps the standing pair, both shots, the dog call,
  // the crouching launcher and the other granted sibling moves.
  assert.deepEqual(FIGHTERS.descriptor('officer').grants,
    ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.deepEqual(fighterAttackGrants('officer'),
    ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  const manifest = validateSpriteManifest(manifestJson);
  assert.deepEqual(manifest.officerCrouchPunch, [
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
  ]);
});

test('the runtime assets are certified: two sources, lossless WebP, SHA-256 and the registered ledger', () => {
  type Record = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; support: { front: number[]; rear: number[] };
    rgba_matches_source: boolean; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/crouch-punch-integration/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [0, 1]);
  assert.deepEqual(records.map(record => record.id), ['officer-crouch-punch-crouch-punch-prepare', 'officer-crouch-punch-crouch-punch-contact']);
  const manifest = validateSpriteManifest(manifestJson);
  const sums = new Map(readFileSync(new URL('../../handoff/precinct-graphics/grounded-normals/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path.replace(/^\.\//, ''), hash];
    }));
  for (const [position, record] of records.entries()) {
    assert.equal(record.key, 'officerCrouchPunch');
    assert.equal(record.source_revision, '795199eb7bc21d71647e1e83cc6110f95dcfbafb');
    assert.deepEqual(manifest.officerCrouchPunch[record.index], { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 });
    assert.deepEqual(record.support, { front: [346, 570], rear: [574, 564] }, `${record.id} keeps both footholds`);
    assert.equal(record.rgba_matches_source, true);
    assert.ok(record.sole_above_anchor >= 0 && record.sole_above_anchor <= 2, `${record.id} sole registered`);
    const bytes = readFileSync(new URL(`../${record.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    assert.equal(record.source_sha256, sums.get(record.source.replace('handoff/precinct-graphics/grounded-normals/', '')),
      `${record.source} must match the pinned sums`);
    assert.deepEqual(record.runtime, `public/art/fight/officer-crouch-punch-${position}.webp`);
  }
  assert.deepEqual(combatData.geometry.officerCrouchPunch, [[
    { left: -157.3, bottom: 0, right: 166.9, top: 192.6 },
    { left: -108.1, bottom: 192.6, right: 171.2, top: 481.5 },
  ], [
    { left: -157.3, bottom: 0, right: 166.9, top: 192.6 },
    { left: -112.4, bottom: 192.6, right: 231.1, top: 481.5 },
  ]], 'the measured per-cel envelopes are the shipped geometry');
});

test('Down + Light starts the crouch punch from the held crouch in both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, crouch());
    assert.equal(b.me.crouch, true, `${seat}: the held crouch is live`);
    const start = b.me.x, startFacing = b.me.facing;
    const events = step(b, punch());
    assert.equal(b.me.action?.kind, 'officerCrouchPunch', `${seat}: down + J starts the approved crouch punch`);
    assert.equal(b.me.action?.exec, 1, `${seat}: one execution id`);
    assert.deepEqual(events.filter(event => event.type === 'hit'), [], 'a start is not a contact');
    const done = finish(b, idle(), crouch());
    const hits = done.events.filter(event => event.type === 'hit');
    assert.equal(hits.length, 1, `${seat}: exactly one contact`);
    assert.equal(hits[0]!.attack, 'officerCrouchPunch');
    assert.equal(hits[0]!.power, 11, `${seat}: the existing ground crouch-punch damage`);
    assert.equal(b.other.hp, 200 - 11, `${seat}: one clean hit takes 11`);
    assert.equal(b.other.reaction, 'light', `${seat}: an ordinary light reaction, never a knockdown`);
    assert.ok(b.other.y === 0, `${seat}: the target stays on the ground`);
    assert.equal(b.other.hp > 0, true);
    assert.ok(done.steps <= 60, `${seat}: the 180 ms punch plus its own hitstop finishes on time (${done.steps} steps)`);
    assert.equal(b.me.x, start, `${seat}: the root stays planted`);
    assert.equal(b.me.facing, startFacing, `${seat}: no side swap`);
    assert.equal(b.me.crouch, true, `${seat}: the held crouch resumes after recovery`);
    b.round.dispose();
  }
});

test('the contact boundary follows the measured fist: the catalog range lands, one pixel further misses', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const inside = branch(seat, moves.officerCrouchPunch.range);
    step(inside, punch());
    const landed = finish(inside);
    assert.equal(landed.events.filter(event => event.type === 'hit').length, 1, `${seat}: the fist reaches the catalog range`);
    assert.equal(inside.other.reaction, 'light', `${seat}: the reach hit is an ordinary light hit`);
    inside.round.dispose();

    const outside = branch(seat, moves.officerCrouchPunch.range + 1);
    step(outside, punch());
    const whiffed = finish(outside);
    assert.equal(whiffed.events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the fist stops one pixel short`);
    assert.equal(whiffed.events.filter(event => event.type === 'miss').length, 1, `${seat}: the ordinary whiff resolves once`);
    assert.equal(outside.other.hp, 200, `${seat}: a whiff deals no damage`);
    assert.equal(outside.other.reaction, null, `${seat}: a whiff never reacts`);
    outside.round.dispose();
  }
});

test('the existing low guard blocks the crouch punch; a standing guard does not', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Held Down + block is the low guard the low line must not pass.
    const low = branch(seat, 240);
    const lowGuard = frame({ block: true, down: true });
    step(low, punch(), lowGuard);
    const blocked = finish(low, lowGuard);
    assert.equal(blocked.events.filter(event => event.type === 'block').length, 1, `${seat}: the low guard keeps the punch out`);
    assert.equal(blocked.events.filter(event => event.type === 'hit').length, 0, `${seat}: a guarded punch lands no contact`);
    assert.equal(low.other.hp, 200, `${seat}: the low guard keeps full health`);
    low.round.dispose();

    // A standing guard stops highs only: the low punch passes it.
    const stand = branch(seat, 240);
    const highGuard = frame({ block: true });
    step(stand, punch(), highGuard);
    const passed = finish(stand, highGuard);
    assert.equal(passed.events.filter(event => event.type === 'hit').length, 1, `${seat}: the standing guard cannot stop the low line`);
    assert.equal(stand.other.reaction, 'light', `${seat}: the passed low punch still does not knock down`);
    stand.round.dispose();
  }
});

test('plain Light keeps the standing alternation on both sides of the crouch punch', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // A fresh round: plain Light is the left, the crouch punch takes no hand,
    // and the following plain Light is the right.
    const b = branch(seat);
    step(b, light());
    assert.equal(b.me.action?.kind, 'lightLeft', `${seat}: the first plain Light is the approved left`);
    finish(b);
    step(b, crouch());
    step(b, punch());
    assert.equal(b.me.action?.kind, 'officerCrouchPunch', `${seat}: the crouch punch runs between the lights`);
    finish(b, idle(), crouch());
    assert.equal(b.me.crouch, true, `${seat}: holding Down keeps the crouch after the punch`);
    step(b, light());
    assert.equal(b.me.action?.kind, 'lightRight', `${seat}: the crouch punch did not advance the alternation`);
    finish(b);
    b.round.dispose();

    // The same route from a fresh round: a crouch punch first leaves the next
    // plain Light on the left hand.
    const fresh = branch(seat);
    step(fresh, crouch());
    step(fresh, punch());
    finish(fresh, idle(), crouch());
    step(fresh, light());
    assert.equal(fresh.me.action?.kind, 'lightLeft', `${seat}: the crouch punch left the alternation untouched`);
    finish(fresh);
    fresh.round.dispose();
  }
});

test('the firearm chords, the dog chord and the other Officer grants keep their precedence', () => {
  // Both shot chords still resolve their aims with the light press.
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
    session.stepFrame(frame(second, [{ type: 'directions', frame: { ...neutral(), ...second } }, press('light')]));
    assert.equal(state.player.action?.kind, aim, `the ${chord} chord keeps its firearm aim`);
    session.dispose();
  }
  // Up + Heavy stays the dog chord; plain Heavy the baton; Down + Heavy the
  // crouching launcher; Down + Light the new crouch punch.
  const cases: [FightInput, string | null][] = [
    [frame({ up: true }, [press('heavy')]), null],
    [frame({}, [press('heavy')]), 'baton'],
    [frame({ down: true }, [press('heavy')]), 'batonUpper'],
    [frame({}, [press('light')]), 'lightLeft'],
    [frame({ down: true }, [press('light')]), 'officerCrouchPunch'],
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
  // The sibling standing kick keeps its own plain route: the Lead Kick press
  // starts the granted front kick (#678), never the crouch punch, and a
  // registry without the crouch-punch grant refuses Down + Light without an
  // action id or side effect.
  const standing = branch('p1');
  step(standing, frame({}, [press('leadKick')]));
  assert.equal(standing.me.action?.kind, 'officerLeadKick', 'the granted standing front kick starts its own kick');
  for (let i = 0; i < 80 && standing.me.action; i++) step(standing, idle());
  standing.round.dispose();

  const base = FIGHTERS.descriptor('officer') as FighterDescriptor;
  const staged = defineFighterRegistry([
    FIGHTERS.descriptor('boxer') as FighterDescriptor,
    FIGHTERS.descriptor('worker') as FighterDescriptor,
    { ...base, grants: base.grants.filter(grant => grant !== 'officerCrouchPunch') },
  ]);
  const state = createFightState('street', false, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, staged);
  state.phase = 'fighting'; state.countdown = 0;
  const session = new FightSession('street', false, state, undefined, undefined, staged);
  session.stepFrame(crouch());
  session.stepFrame(punch());
  assert.equal(state.player.action, null, 'the ungranted crouch punch starts nothing');
  assert.equal(state.actionSeq, 0, 'no execution id');
  assert.equal(state.player.crouch, true, 'the held crouch remains the only effect');
  session.dispose();
});

test('released versus held Down: the running crouch punch completes, then returns to the chosen stance', () => {
  // Held Down: the punch finishes crouched and the stance stays crouched.
  const held = branch('p1', 240);
  step(held, punch());
  for (let i = 0; i < 6 && held.me.action; i++) step(held, crouch());
  assert.ok(held.me.action, 'the punch is still running');
  const heldDone: FightEvent[] = [];
  for (let i = 0; i < 200 && held.me.action; i++) heldDone.push(...step(held, crouch()));
  assert.equal(held.me.action, null, 'the held punch completes');
  assert.equal(heldDone.filter(event => event.type === 'hit').length, 1, 'the held Down punch lands once');
  assert.equal(held.me.crouch, true, 'holding Down keeps the crouch after the punch');
  held.round.dispose();

  // Released Down after the start: the punch still completes and the next step
  // stands the Officer back up.
  const released = branch('p1', 240);
  step(released, punch());
  for (let i = 0; i < 6 && released.me.action; i++) step(released, idle());
  assert.ok(released.me.action, 'releasing Down does not cancel the running punch');
  const releasedDone = finish(released);
  assert.equal(releasedDone.events.filter(event => event.type === 'hit').length, 1, 'the released punch lands once');
  step(released, idle());
  assert.equal(released.me.crouch, false, 'the released Down stands the Officer back up');
  released.round.dispose();
});

test('hitstop holds the contact drawing and pause freezes the punch', () => {
  const b = branch('p1', 240);
  step(b, punch());
  let contactTime = -1;
  for (let i = 0; i < 40 && contactTime < 0; i++) {
    const events = step(b, crouch());
    if (events.some(event => event.type === 'hit')) contactTime = b.me.action!.time;
  }
  assert.ok(contactTime > 0, 'the contact happens inside the active cel');
  const sprite = actorSprite(b.me, false, 'officer', b.s.time);
  assert.equal(sprite.category, 'officerCrouchPunch', 'the contact drawing comes from the registered set');
  assert.equal(sprite.index, 1, 'the active cel is the contact drawing');
  const before = b.me.action!.time;
  for (let i = 0; i < 3; i++) step(b, crouch());
  assert.equal(b.me.action!.time, before, 'the hitstop holds the action clock on the contact pose');
  assert.equal(actorSprite(b.me, false, 'officer', b.s.time).index, 1, 'the hitstop keeps the contact drawing');
  // Pause freezes the action and the pose until resume.
  b.round.pause();
  const pausedTime = b.me.action?.time ?? -1;
  for (let i = 0; i < 3; i++) step(b, crouch());
  assert.equal(b.me.action?.time, pausedTime, 'pause holds the action clock');
  b.round.resume();
  for (let i = 0; i < 60; i++) {
    step(b, crouch());
    if (!b.me.action) break;
  }
  assert.equal(b.me.action, null, 'the resumed punch completes');
  assert.equal(b.me.x, 430, 'the punch never moved the root');
  b.round.dispose();
});

test('a moment saved inside the crouch punch restores the same action and lands once', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 670; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(crouch());
  session.stepFrame(punch());
  for (let i = 0; i < 3; i++) session.stepFrame(crouch());
  assert.equal(state.player.action?.kind, 'officerCrouchPunch', 'the saved moment sits inside the punch windup');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'officerCrouchPunch', 'the file carries the live crouch punch');
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  assert.equal(restored.player.action?.kind, 'officerCrouchPunch', 'the restored moment keeps the same punch');
  let hits = 0;
  for (let i = 0; i < 160; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored punch lands exactly once');
  assert.equal(restored.worker.hp, 200 - 11, 'the restored contact keeps the 11 damage');
  assert.equal(restored.worker.reaction, 'light', 'the restored contact never knocks down');
  session.dispose();
});

test('the Officer practice seat, the pause guide and the DEV viewer offer the crouch punch', () => {
  // The free-practice staging accepts the real crouch route on the Officer seat.
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(crouch());
  session.stepFrame(punch());
  assert.equal(state.player.action?.kind, 'officerCrouchPunch', 'the practice seat plays the granted punch');
  session.dispose();
  // The pause guide keeps one Officer row with the Down + Light recipe.
  const guide = versusGuideEntries('officer', FIGHTERS);
  const row = guide.find(entry => entry.move === 'officerCrouchPunch');
  assert.ok(row, 'the pause guide lists the crouch punch');
  assert.deepEqual(row!.steps, [{ hold: ['down'], button: 'light' }]);
  for (const character of ['worker', 'boxer'] as const) {
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'officerCrouchPunch'), `${character} keeps no crouch-punch row`);
  }
  // The shared touch panel already carries the Light and Down buttons.
  const panel = fighterTouchInputs('officer');
  assert.ok(panel.includes('light') && panel.includes('down'), 'the Officer panel prints the crouch and light buttons');
  // The DEV viewer card carries the approved copy and the real scene.
  const card = referenceTarget('officer', 'officerCrouchPunch');
  assert.equal(card?.scene.move, 'officerCrouchPunch');
  assert.ok(card!.label.length > 0 && card!.use.length > 0 && card!.limit.length > 0);
  // The catalog resolves the same two cels at their real times.
  for (const [time, pose] of [[0, 0], [0.059, 0], [0.06, 1], [0.129, 1], [0.13, 0], [0.18, 0]] as const) {
    assert.equal(celAt('officerCrouchPunch', time, moves).cel.pose, pose, `t=${time}s draws pose ${pose}`);
  }
  assert.equal(strikeAt('officerCrouchPunch', 0.05, moves), -1, 'the prepare windup has no contact');
  assert.equal(strikeAt('officerCrouchPunch', 0.09, moves), 0, 'the contact cel is the one contact window');
  assert.equal(strikeAt('officerCrouchPunch', 0.14, moves), -1, 'the retract is inactive');
  // The live geometry reads the measured contact zone and per-cel hurt envelope.
  const probe = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, REGISTRY);
  probe.player.facing = 1;
  probe.player.action = { kind: 'officerCrouchPunch', time: 0.1, connected: false };
  const geometry = fighterGeometry(probe.player, false, moves, 'officer');
  assert.equal(geometry.hit.length, 1, 'the active contact carries the measured zone');
  assert.equal(geometry.hit[0]!.right, probe.player.x + 231.1);
  assert.deepEqual(geometry.hurt, combatData.geometry.officerCrouchPunch[1]!.map(box => ({
    left: probe.player.x + box.left, right: probe.player.x + box.right, bottom: box.bottom, top: box.top,
  })));
});

test('the crouch punch integration moves the rules identity', () => {
  assert.equal(RULES_IDENTITY_VERSION, 62, 'the current rules identity version is pinned');
});
