import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData, ATTACK_IDS, OFFICER_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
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
/** The grounded crouch-kick command: Down + the Lead Kick button without relative Back (#680). */
const kick = (): FightInput => frame({ down: true }, [press('leadKick')]);
/** The more specific sibling route: Down + relative Back + Lead Kick (#681). */
const backKick = (facing: 1 | -1): FightInput =>
  frame(facing === 1 ? { down: true, left: true } : { down: true, right: true }, [press('leadKick')]);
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
  assert.equal(b.me.action, null, 'the crouch kick completes');
  return { events, steps };
}

test('the crouch kick is one authored two-cel clip with one low contact and the production grant', () => {
  assert.ok(ATTACK_IDS.includes('officerCrouchKick'));
  assert.ok(OFFICER_ATTACK_IDS.includes('officerCrouchKick'), 'the Officer move stays outside the Boxer art family');
  const m = moves.officerCrouchKick;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.08, 0], ['active', 0.08, 1], ['recovery', 0.06, 0],
  ], 'prepare 80 ms, the one contact 80 ms and the prepare retract 60 ms');
  assert.ok(Math.abs(m.windup - .08) < 1e-9);
  assert.ok(Math.abs(m.active - .08) < 1e-9);
  assert.ok(Math.abs(m.recovery - .06) < 1e-9);
  // The existing ground crouch kick's ordinary outcome, on Officer geometry: a
  // clean hit never knocks down.
  assert.equal(m.damage, 13);
  assert.equal(m.level, 'low');
  assert.equal(m.reaction, 'light');
  assert.equal(m.lift, 0);
  assert.equal(m.push, 35);
  assert.equal(m.hitstun, 0.34);
  assert.deepEqual(m.stop, [0.045, 0.07]);
  for (const cel of m.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'the rest of the animation is inactive');
  const active = m.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1, 'the contact cel is the only contact window');
  assert.equal(active[0]!.hit.length, 1, 'one melee contact');
  // The measured raised boot bounds the zone: the drawn tip is 298.5 forward
  // over the 63.1..159.4 boot band.
  const measured = combatData.geometry.officerCrouchKick;
  assert.equal(measured.length, 2);
  assert.equal(measured[1]![0]!.right, 298.5, 'the boot tip measurement is the registered geometry');
  const hit = active[0]!.hit[0]!;
  assert.equal(hit.right, measured[1]![0]!.right, 'the active zone ends on the measured boot tip');
  assert.ok(hit.bottom <= 63.1 && hit.top >= 159.4, 'the measured raised boot sits inside the zone');
  assert.equal(hit.left, 55, 'the zone starts at the shared melee body edge');
  // The hurt envelopes are the measured per-key tables, not a second copy.
  for (const cel of m.cels) assert.deepEqual(cel.hurt, measured[cel.pose]);
  // The production grant list keeps the standing pair, both shots, the dog call,
  // the crouching launcher and the lights.
  assert.deepEqual(FIGHTERS.descriptor('officer').grants,
    ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.deepEqual(fighterAttackGrants('officer'),
    ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);

  assert.deepEqual(FIGHTERS.descriptor('officer').commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Lead Kick button is declared');
  const manifest = validateSpriteManifest(manifestJson);
  assert.deepEqual(manifest.officerCrouchKick, [
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
  ]);
});

test('the runtime assets are certified: two sources, lossless WebP, SHA-256 and the registered ledger', () => {
  type Record = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; rgba_matches_source: boolean; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/crouch-kick-integration/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [0, 1]);
  assert.deepEqual(records.map(record => record.id), ['officer-crouch-kick-crouch-kick-prepare', 'officer-crouch-kick-crouch-kick-contact']);
  const manifest = validateSpriteManifest(manifestJson);
  const sums = new Map(readFileSync(new URL('../../handoff/precinct-graphics/grounded-normals/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path.replace(/^\.\//, ''), hash];
    }));
  for (const [position, record] of records.entries()) {
    assert.equal(record.key, 'officerCrouchKick');
    assert.equal(record.source_revision, '795199eb7bc21d71647e1e83cc6110f95dcfbafb');
    assert.deepEqual(manifest.officerCrouchKick[record.index], { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 });
    assert.equal(record.rgba_matches_source, true);
    assert.ok(record.sole_above_anchor >= 3 && record.sole_above_anchor <= 8, `${record.id} sole registered`);
    const bytes = readFileSync(new URL(`../${record.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    assert.equal(record.source_sha256, sums.get(record.source.replace('handoff/precinct-graphics/grounded-normals/', '')),
      `${record.source} must match the pinned sums`);
    assert.deepEqual(record.runtime, `public/art/fight/officer-crouch-kick-${position}.webp`);
  }
  assert.deepEqual(combatData.geometry.officerCrouchKick, [[
    { left: -156.2, bottom: 0, right: 183.0, top: 192.6 },
    { left: -110.2, bottom: 192.6, right: 181.9, top: 481.5 },
  ], [
    { left: -156.2, bottom: 0, right: 298.5, top: 192.6 },
    { left: -115.6, bottom: 192.6, right: 177.6, top: 481.5 },
  ]], 'the measured per-cel envelopes are the shipped geometry');
});

test('Down + Lead Kick starts the crouch kick from the held crouch in both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, crouch());
    assert.equal(b.me.crouch, true, `${seat}: the held crouch is live`);
    const start = b.me.x, startFacing = b.me.facing;
    const events = step(b, kick());
    assert.equal(b.me.action?.kind, 'officerCrouchKick', `${seat}: down + N starts the approved crouch kick`);
    assert.equal(b.me.action?.exec, 1, `${seat}: one execution id`);
    assert.deepEqual(events.filter(event => event.type === 'hit'), [], 'a start is not a contact');
    const done = finish(b, idle(), crouch());
    const hits = done.events.filter(event => event.type === 'hit');
    assert.equal(hits.length, 1, `${seat}: exactly one contact`);
    assert.equal(hits[0]!.attack, 'officerCrouchKick');
    assert.equal(hits[0]!.power, 13, `${seat}: the existing ground crouch kick damage`);
    assert.equal(b.other.hp, 200 - 13, `${seat}: one clean hit takes 13`);
    assert.equal(b.other.reaction, 'light', `${seat}: an ordinary light reaction, never a knockdown`);
    assert.ok(b.other.y === 0, `${seat}: the target stays on the ground`);
    assert.equal(b.other.hp > 0, true);
    assert.ok(done.steps <= 60, `${seat}: the 220 ms kick plus its own hitstop finishes on time (${done.steps} steps)`);
    assert.equal(b.me.x, start, `${seat}: the root stays planted`);
    assert.equal(b.me.facing, startFacing, `${seat}: no side swap`);
    assert.equal(b.me.crouch, true, `${seat}: the held crouch resumes after recovery`);
    b.round.dispose();
  }
});

test('the contact boundary follows the measured boot: the catalog range lands, one pixel further misses', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const inside = branch(seat, moves.officerCrouchKick.range);
    step(inside, kick());
    const landed = finish(inside);
    assert.equal(landed.events.filter(event => event.type === 'hit').length, 1, `${seat}: the boot reaches the catalog range`);
    assert.equal(inside.other.reaction, 'light', `${seat}: the reach hit is an ordinary light hit`);
    inside.round.dispose();

    const outside = branch(seat, moves.officerCrouchKick.range + 1);
    step(outside, kick());
    const whiffed = finish(outside);
    assert.equal(whiffed.events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the boot stops one pixel short`);
    assert.equal(whiffed.events.filter(event => event.type === 'miss').length, 1, `${seat}: the ordinary whiff resolves once`);
    assert.equal(outside.other.hp, 200, `${seat}: a whiff deals no damage`);
    assert.equal(outside.other.reaction, null, `${seat}: a whiff never reacts`);
    outside.round.dispose();
  }
});

test('the existing low guard blocks the crouch kick; a standing guard does not', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Held Down + block is the low guard the low line must not pass.
    const low = branch(seat, 340);
    const lowGuard = frame({ block: true, down: true });
    step(low, kick(), lowGuard);
    const blocked = finish(low, lowGuard);
    assert.equal(blocked.events.filter(event => event.type === 'block').length, 1, `${seat}: the low guard keeps the kick out`);
    assert.equal(blocked.events.filter(event => event.type === 'hit').length, 0, `${seat}: a guarded kick lands no contact`);
    assert.equal(low.other.hp, 200, `${seat}: the low guard keeps full health`);
    low.round.dispose();

    // A standing guard stops highs only: the low kick passes it.
    const stand = branch(seat, 340);
    const highGuard = frame({ block: true });
    step(stand, kick(), highGuard);
    const passed = finish(stand, highGuard);
    assert.equal(passed.events.filter(event => event.type === 'hit').length, 1, `${seat}: the standing guard cannot stop the low line`);
    assert.equal(stand.other.reaction, 'light', `${seat}: the passed low kick still does not knock down`);
    stand.round.dispose();
  }
});

test('the specific Down + Back route stays distinct and the plain standing press starts its own kick', () => {
  // Down + relative Back resolves the specific grounded sweep (#681), never the
  // plain crouch kick.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const events = step(b, backKick(b.facing));
    assert.equal(b.me.action?.kind, 'officerSweep', `${seat}: down + back + N starts the specific sweep`);
    assert.equal(b.s.actionSeq, 1, `${seat}: one execution id`);
    assert.deepEqual(events.filter(event => event.type === 'hit'), [], 'the start is not a contact');
    for (let i = 0; i < 80 && b.me.action; i++) step(b, idle());
    b.round.dispose();
  }
  // The plain standing press starts its own standing kick (#678); the Rear
  // Kick button below starts its own rear kick (#679).
  const plain = branch('p1');
  step(plain, frame({}, [{ type: 'press', button: 'leadKick' }]));
  assert.equal(plain.me.action?.kind, 'officerLeadKick', 'the standing press starts the standing kick');
  for (let i = 0; i < 80 && plain.me.action; i++) step(plain, idle());
  plain.round.dispose();
  const rear = branch('p1');
  step(rear, frame({}, [{ type: 'press', button: 'rearKick' }]));
  assert.equal(rear.me.action?.kind, 'officerRearKick', 'the granted Rear Kick button owns its standing kick');
  rear.round.dispose();
});

test('the firearm chords, the dog chord, the baton, the crouching launcher and the lights keep their precedence', () => {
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
  // crouching launcher; plain Light the left punch.
  const cases: [FightInput, string | null][] = [
    [frame({ up: true }, [press('heavy')]), null],
    [frame({}, [press('heavy')]), 'baton'],
    [frame({ down: true }, [press('heavy')]), 'batonUpper'],
    [frame({}, [press('light')]), 'lightLeft'],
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
  // The crouch kick owns the same Lead Kick button only while Down is held;
  // the plain standing press starts the standing kick (#678), which must
  // finish before the crouch route can answer.
  const standing = branch('p1');
  step(standing, frame({}, [press('leadKick')]));
  assert.equal(standing.me.action?.kind, 'officerLeadKick', 'the plain Lead Kick starts the standing kick, not a crouch route');
  for (let i = 0; i < 80 && standing.me.action; i++) step(standing, idle());
  assert.equal(standing.me.action, null, 'the standing kick returns to idle');
  step(standing, crouch());
  step(standing, kick());
  const kicked = standing.me.action as { kind: string } | null;
  assert.ok(kicked, 'the same button starts the crouch kick from the crouch');
  assert.equal(kicked.kind, 'officerCrouchKick');
  standing.round.dispose();
});

test('released versus held Down: the running crouch kick completes, then returns to the chosen stance', () => {
  // Held Down: the kick finishes crouched and the stance stays crouched.
  const held = branch('p1', 340);
  step(held, kick());
  for (let i = 0; i < 8 && held.me.action; i++) step(held, crouch());
  assert.ok(held.me.action, 'the kick is still running');
  const heldDone: FightEvent[] = [];
  for (let i = 0; i < 200 && held.me.action; i++) heldDone.push(...step(held, crouch()));
  assert.equal(held.me.action, null, 'the held kick completes');
  assert.equal(heldDone.filter(event => event.type === 'hit').length, 1, 'the held Down kick lands once');
  assert.equal(held.me.crouch, true, 'holding Down keeps the crouch after the kick');
  held.round.dispose();

  // Released Down after the start: the kick still completes and the next step
  // stands the Officer back up.
  const released = branch('p1', 340);
  step(released, kick());
  for (let i = 0; i < 8 && released.me.action; i++) step(released, idle());
  assert.ok(released.me.action, 'releasing Down does not cancel the running kick');
  const releasedDone = finish(released);
  assert.equal(releasedDone.events.filter(event => event.type === 'hit').length, 1, 'the released kick lands once');
  step(released, idle());
  assert.equal(released.me.crouch, false, 'the released Down stands the Officer back up');
  released.round.dispose();
});

test('hitstop holds the contact drawing and pause freezes the kick', () => {
  const b = branch('p1', 340);
  step(b, kick());
  let contactTime = -1;
  for (let i = 0; i < 40 && contactTime < 0; i++) {
    const events = step(b, crouch());
    if (events.some(event => event.type === 'hit')) contactTime = b.me.action!.time;
  }
  assert.ok(contactTime > 0, 'the contact happens inside the active cel');
  const sprite = actorSprite(b.me, false, 'officer', b.s.time);
  assert.equal(sprite.category, 'officerCrouchKick', 'the contact drawing comes from the registered set');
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
  assert.equal(b.me.action, null, 'the resumed kick completes');
  assert.equal(b.me.x, 430, 'the kick never moved the root');
  b.round.dispose();
});

test('a moment saved inside the crouch kick restores the same action and lands once', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 730; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(crouch());
  session.stepFrame(kick());
  for (let i = 0; i < 4; i++) session.stepFrame(crouch());
  assert.equal(state.player.action?.kind, 'officerCrouchKick', 'the saved moment sits inside the kick windup');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'officerCrouchKick', 'the file carries the live crouch kick');
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  assert.equal(restored.player.action?.kind, 'officerCrouchKick', 'the restored moment keeps the same kick');
  let hits = 0;
  for (let i = 0; i < 160; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored kick lands exactly once');
  assert.equal(restored.worker.hp, 200 - 13, 'the restored contact keeps the 13 damage');
  assert.equal(restored.worker.reaction, 'light', 'the restored contact never knocks down');
  session.dispose();
});

test('the Officer practice seat, the pause guide and the DEV viewer offer the crouch kick', () => {
  // The free-practice staging accepts the real crouch route on the Officer seat.
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(crouch());
  session.stepFrame(kick());
  assert.equal(state.player.action?.kind, 'officerCrouchKick', 'the practice seat plays the granted kick');
  session.dispose();
  // The pause guide keeps one Officer row with the Down + Lead Kick recipe.
  const guide = versusGuideEntries('officer', FIGHTERS);
  const row = guide.find(entry => entry.move === 'officerCrouchKick');
  assert.ok(row, 'the pause guide lists the crouch kick');
  assert.deepEqual(row!.steps, [{ hold: ['down'], button: 'leadKick' }]);
  for (const character of ['worker', 'boxer'] as const) {
    assert.ok(!versusGuideEntries(character, FIGHTERS).some(entry => entry.move === 'officerCrouchKick'), `${character} keeps no crouch-kick row`);
  }
  // The touch panel reaches the declared Lead Kick button on the Officer row.
  const panel = fighterTouchInputs('officer');
  assert.ok(panel.includes('leadKick'), 'the Officer panel prints the Lead Kick button');
  assert.ok(panel.includes('rearKick'), 'the granted rear kick prints its own button');
  // The DEV viewer card carries the approved copy and the real scene.
  const card = referenceTarget('officer', 'officerCrouchKick');
  assert.equal(card?.scene.move, 'officerCrouchKick');
  assert.ok(card!.label.length > 0 && card!.use.length > 0 && card!.limit.length > 0);
  // The catalog resolves the same two cels at their real times.
  for (const [time, pose] of [[0, 0], [0.079, 0], [0.08, 1], [0.159, 1], [0.16, 0], [0.21, 0]] as const) {
    assert.equal(celAt('officerCrouchKick', time, moves).cel.pose, pose, `t=${time}s draws pose ${pose}`);
  }
  assert.equal(strikeAt('officerCrouchKick', 0.05, moves), -1, 'the prepare windup has no contact');
  assert.equal(strikeAt('officerCrouchKick', 0.09, moves), 0, 'the contact cel is the one contact window');
  assert.equal(strikeAt('officerCrouchKick', 0.17, moves), -1, 'the retract is inactive');
  // The live geometry reads the measured contact zone and per-cel hurt envelope.
  const probe = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, REGISTRY);
  probe.player.facing = 1;
  probe.player.action = { kind: 'officerCrouchKick', time: 0.12, connected: false };
  const geometry = fighterGeometry(probe.player, false, moves, 'officer');
  assert.equal(geometry.hit.length, 1, 'the active contact carries the measured zone');
  assert.equal(geometry.hit[0]!.right, probe.player.x + 298.5);
  assert.deepEqual(geometry.hurt, combatData.geometry.officerCrouchKick[1]!.map(box => ({
    left: probe.player.x + box.left, right: probe.player.x + box.right, bottom: box.bottom, top: box.top,
  })));
});

test('the crouch kick integration moves the rules identity', () => {
  assert.equal(RULES_IDENTITY_VERSION, 60, 'the current rules identity version is pinned');
});
