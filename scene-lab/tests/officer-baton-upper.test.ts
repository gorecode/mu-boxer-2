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
import { actorSprite, officerIdleIndex } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import type { DirectionFrame, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { FIGHTERS as REGISTRY } from '../src/fight/fighters.ts';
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
/** One crouching Heavy: down stays held with the press, so the crouch route resolves. */
const crouchHeavy = (): FightInput => frame({ down: true }, [press('heavy')]);
const heavy = (): FightInput => frame({}, [press('heavy')]);

/** Starts the round and steps past the countdown; the returned state is the mutable fixture. */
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
  other: Fight['player'];
  seat: 'p1' | 'p2';
}

/** A two-human round with the Officer on the named seat and the Boxer opposite at `gap`. */
function branch(seat: 'p1' | 'p2', gap = 400, partner: 'boxer' | 'officer' = 'boxer'): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'officer', p2: partner, p2Controller: 'human' }
    : { p1: partner, p2: 'officer', p2Controller: 'human' });
  const s = begin(round);
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 830; s.worker.facing = -1;
    s.player.x = 830 - gap; s.player.facing = 1;
  }
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat };
}

/** Steps the round once with the named seat's sample and the other seat's sample. */
function step(b: Branch, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

test('the crouching uppercut is one authored five-key clip with one active contact and the production grant', () => {
  assert.ok(ATTACK_IDS.includes('batonUpper'));
  assert.ok(OFFICER_ATTACK_IDS.includes('batonUpper'), 'the Officer move stays outside the Boxer art family');
  const m = moves.batonUpper;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.09, 27], ['active', 0.07, 28], ['settle', 0.07, 29],
    ['recovery', 0.06, 30], ['recovery', 0.18, 31],
  ], 'rise 90 ms, the ascending rise-sweep 70 ms, rise-finish 70 ms, rise-stow 60 ms and the upright finish');
  assert.ok(Math.abs(m.windup - .09) < 1e-9);
  assert.ok(Math.abs(m.active - .07) < 1e-9);
  assert.ok(Math.abs(m.recovery - .31) < 1e-9);
  // The existing crouching uppercut's guard and launch conventions, on Officer geometry.
  assert.equal(m.damage, 25);
  assert.equal(m.level, 'overhead');
  assert.equal(m.reaction, 'launch');
  assert.equal(m.lift, 620);
  assert.equal(m.push, 160);
  assert.equal(m.hitstun, 0.6);
  assert.deepEqual(m.stop, [0.07, 0.1]);
  for (const cel of m.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'the rest of the animation is inactive');
  const active = m.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1, 'rise-sweep is the only contact window');
  assert.equal(active[0]!.hit.length, 1, 'one melee contact');
  // The measured rise-sweep silhouette bounds the zone: its upper band reaches the
  // drawn baton tip at 264.3 forward and 425.9 up from the registered anchor.
  const measured = combatData.geometry.officerBatonUpper;
  assert.equal(measured.length, 5);
  assert.equal(measured[1]![1]!.right, 264.3, 'the tip measurement is the registered geometry');
  const hit = active[0]!.hit[0]!;
  assert.equal(hit.right, measured[1]![1]!.right, 'the active zone ends on the measured baton tip');
  assert.ok(hit.bottom <= 425.9 && hit.top >= 425.9, 'the measured tip height sits inside the zone');
  assert.ok(hit.top >= measured[1]![1]!.top - 1e-9 && hit.left >= 55, 'the zone stays on the drawn silhouette');
  // The hurt envelopes are the measured per-key tables, not a second copy.
  for (const cel of m.cels) assert.deepEqual(cel.hurt, measured[cel.pose - 27]);
  // The production grant list keeps the standing pair, both shots, the dog call and the lights.
  assert.deepEqual(FIGHTERS.descriptor('officer').grants,
    ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.deepEqual(fighterAttackGrants('officer'), ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);

  assert.equal(FIGHTERS.descriptor('officer').poseLimit, 36, 'the approved standing uppercut keys end the officer set');
  const manifest = validateSpriteManifest(manifestJson);
  for (const [index, id] of [[27, 'rise'], [28, 'rise-sweep'], [29, 'rise-finish'], [30, 'rise-stow'], [31, 'upright']] as const) {
    assert.deepEqual(manifest.officer[index], { width: 692, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 }, id);
  }
});

test('the runtime assets are certified: five sources, lossless WebP, SHA-256 and the registered ledger', () => {
  type Record = {
    index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; rgba_matches_source: boolean; sole_above_anchor: number;
    measured_crown: number; envelopes: { left: number; bottom: number; right: number; top: number }[];
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/baton-uppercut-integration/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [27, 28, 29, 30, 31]);
  assert.deepEqual(records.map(record => record.id), ['baton-upper-rise', 'baton-upper-rise-sweep', 'baton-upper-rise-finish', 'baton-upper-rise-stow', 'baton-upper-upright']);
  const manifest = validateSpriteManifest(manifestJson);
  const sums = new Map(readFileSync(new URL('../../handoff/precinct-graphics/baton-uppercuts/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  const frames = ['rise', 'rise-sweep', 'rise-finish', 'rise-stow', 'upright'];
  for (const [position, record] of records.entries()) {
    assert.equal(record.source_revision, 'ce9a12bd7a9211bc329ba1531eaff6ae007d0088');
    assert.deepEqual(manifest.officer[record.index], { width: 692, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 });
    assert.equal(record.rgba_matches_source, true);
    assert.ok(record.sole_above_anchor >= -4 && record.sole_above_anchor <= 1, `${record.id} sole registered`);
    assert.deepEqual(record.envelopes, combatData.geometry.officerBatonUpper[position], `${record.id} measured envelopes`);
    const bytes = readFileSync(new URL(`../${record.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    const path = record.source.replace('handoff/precinct-graphics/baton-uppercuts/', './').replace('frames/', 'frames/');
    assert.equal(record.source_sha256, sums.get(path) ?? sums.get(`./${record.source.replace('handoff/precinct-graphics/baton-uppercuts/', '')}`), `${record.source} must match the pinned sums`);
    assert.ok(frames.includes(record.id.replace('baton-upper-', '')));
  }
});

test('down + Heavy starts the rise from the crouch in both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, frame({ down: true }));
    assert.equal(b.me.crouch, true, `${seat}: the held crouch is live`);
    const events = step(b, crouchHeavy());
    assert.equal(b.me.action?.kind, 'batonUpper', `${seat}: down + Heavy starts the crouching launcher`);
    assert.equal(b.me.action?.exec, 1, `${seat}: one execution id`);
    assert.deepEqual(events.filter(event => event.type === 'hit'), [], 'a start is not a contact');
    assert.equal(b.other.hp, 200);
    b.round.dispose();
  }
});

test('the standing routes, the firearm chords and the dog call keep their mapping', () => {
  // Plain Heavy still starts the standing single from the stance.
  const plain = branch('p1');
  step(plain, heavy());
  assert.equal(plain.me.action?.kind, 'baton', 'the standing heavy keeps the baton single');
  plain.round.dispose();
  // The direct Officer mapping answers down + Heavy with the launcher, up + Heavy with the dog.
  const dogMatch = legacyMatch();
  dogMatch.p1 = 'officer';
  const dogState = createFightState('street', false, dogMatch, FIGHTERS);
  dogState.phase = 'fighting'; dogState.countdown = 0;
  const dogSession = new FightSession('street', false, dogState, undefined, undefined, FIGHTERS);
  dogSession.stepFrame(frame({ up: true }, [press('heavy')]));
  assert.equal(dogState.player.action, null, 'the dog chord starts no launcher');
  assert.equal(dogState.dogSummon.active.player?.phase, 'call', 'up + Heavy stays the dog call');
  dogSession.dispose();
  // Both firearm chords still resolve their aims.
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
  // The other fighters keep their own Heavy behaviour.
  const workerMatch = legacyMatch();
  workerMatch.p1 = 'worker';
  const worker = createFightState('street', false, workerMatch, FIGHTERS);
  worker.phase = 'fighting'; worker.countdown = 0;
  const workerSession = new FightSession('street', false, worker, undefined, undefined, FIGHTERS);
  workerSession.stepFrame(frame({ down: true }, [press('heavy')]));
  assert.equal(worker.player.action?.kind, 'lowHigh', 'the Worker keeps the low-high pair on down + Heavy');
  workerSession.dispose();
});

test('the rise lands one launch, keeps both footholds planted and completes through the upright finish', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 300);
    const start = b.me.x;
    step(b, frame({ down: true }));
    step(b, crouchHeavy());
    const poses: number[] = [];
    let hits = 0, finish = -1, launched = false;
    for (let i = 1; i <= 160; i++) {
      const events = step(b, frame({ down: true }));
      poses.push(actorSprite(b.me, false, 'officer', b.s.time).index);
      if (events.some(event => event.type === 'hit')) launched = b.other.reaction === 'launch' && b.other.y > 0;
      hits += events.filter(event => event.type === 'hit').length;
      if (finish < 0 && b.me.action === null) finish = i;
    }
    assert.equal(hits, 1, `${seat}: exactly one contact`);
    assert.equal(b.other.hp, 175, `${seat}: the launcher deals the crouching uppercut's 25`);
    assert.equal(launched, true, `${seat}: the valid hit launches the target off the ground`);
    assert.ok(finish > 0 && finish <= 120, `${seat}: the move completes on time (${finish} steps)`);
    const order = poses.filter((pose, index) => index === 0 || pose !== poses[index - 1]);
    assert.deepEqual(order, [27, 28, 29, 30, 31, 11], `${seat}: rise → rise-sweep → rise-finish → rise-stow → upright, then the held crouch`);
    assert.equal(b.me.action, null);
    assert.equal(b.me.x, start, `${seat}: the whole rise stays stationary`);
    assert.equal(b.me.crouch, true, `${seat}: the held crouch resumes after recovery`);
    b.round.dispose();
  }
});

test('releasing or holding down through the rise never skips the finish and normal control resumes', () => {
  for (const releaseAt of [0, 6, 20]) {
    const b = branch('p1', 320);
    step(b, frame({ down: true }));
    step(b, crouchHeavy());
    const poses: number[] = [];
    let hits = 0;
    for (let i = 0; i < 160; i++) {
      const down = i < releaseAt;
      const events = step(b, frame(down ? { down: true } : {}));
      poses.push(actorSprite(b.me, false, 'officer', b.s.time).index);
      hits += events.filter(event => event.type === 'hit').length;
      if (!b.me.action && i > 1) break;
    }
    const order = poses.filter((pose, index) => index === 0 || pose !== poses[index - 1]);
    assert.deepEqual(order.slice(0, 5), [27, 28, 29, 30, 31], `release at ${releaseAt}: the same rise ends on the upright finish`);
    assert.equal(order[5], officerIdleIndex(b.s.time), `release at ${releaseAt}: the idle follows the upright finish`);
    assert.equal(hits, 1, `release at ${releaseAt}: the released crouch never arms a second contact`);
    assert.equal(b.me.crouch, false, `release at ${releaseAt}: the released crouch does not resume`);
    // Normal held input returns: a standing Heavy starts the standing single, not the launcher.
    step(b, heavy());
    assert.equal(b.me.action?.kind, 'baton', `release at ${releaseAt}: the standing route resumes`);
    b.round.dispose();
  }
});

test('a facing standing guard stops the launcher once, a crouching guard does not, and a whiff resolves once', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // The held standing guard guards the overhead level without health damage.
    const guarded = branch(seat, 300);
    step(guarded, frame({ down: true }), frame({ block: true }));
    step(guarded, crouchHeavy(), frame({ block: true }));
    const blocked: FightEvent[] = [];
    for (let i = 0; i < 160; i++) {
      blocked.push(...step(guarded, frame({}), frame({ block: true })));
      if (!guarded.me.action && i > 1) break;
    }
    assert.equal(blocked.filter(event => event.type === 'block').length, 1, `${seat}: one held-guard contact`);
    assert.equal(blocked.filter(event => event.type === 'hit').length, 0, `${seat}: a standing guard takes no health damage`);
    assert.equal(guarded.other.hp, 200, `${seat}: the standing guard keeps full health`);
    guarded.round.dispose();
    // The low guard belongs to the low level: the overhead launcher beats it.
    const low = branch(seat, 300);
    step(low, frame({ down: true }));
    step(low, crouchHeavy());
    let lowHits = 0;
    for (let i = 0; i < 160; i++) {
      lowHits += step(low, frame({}), frame({ block: true, down: true })).filter(event => event.type === 'hit').length;
      if (!low.me.action && i > 1) break;
    }
    assert.equal(lowHits, 1, `${seat}: a crouching guard does not guard the overhead rise`);
    low.round.dispose();
  }
  // The hit-range boundary: the boxer target is reached at the catalog range and not one px further.
  for (const gap of [moves.batonUpper.range, moves.batonUpper.range + 1]) {
    const b = branch('p1', gap);
    step(b, frame({ down: true }));
    step(b, crouchHeavy());
    const events: FightEvent[] = [];
    for (let i = 0; i < 160; i++) {
      events.push(...step(b, idleFightInput()));
      if (!b.me.action && i > 1) break;
    }
    const reached = events.some(event => event.type === 'hit');
    assert.equal(reached, gap === moves.batonUpper.range, `gap ${gap}: the launcher ${reached ? 'reaches' : 'misses'}`);
    if (!reached) {
      assert.equal(events.filter(event => event.type === 'miss').length, 1, `gap ${gap}: the whiff resolves once`);
      assert.equal(b.other.hp, 200);
      assert.equal(b.me.action, null, 'the whiff completes through the upright finish');
    }
    b.round.dispose();
  }
});

test('hitstop holds the ascending contact pose and pause freezes the rise', () => {
  const b = branch('p1', 300);
  step(b, frame({ down: true }));
  step(b, crouchHeavy());
  let contactTime = -1;
  for (let i = 0; i < 40 && contactTime < 0; i++) {
    const events = step(b, frame({ down: true }));
    if (events.some(event => event.type === 'hit')) contactTime = b.me.action!.time;
  }
  assert.ok(contactTime > 0, 'the contact happens inside rise-sweep');
  const frozenPose = actorSprite(b.me, false, 'officer', b.s.time).index;
  assert.equal(frozenPose, 28, 'the contact drawing is rise-sweep');
  const before = b.me.action!.time;
  for (let i = 0; i < 3; i++) step(b, frame({ down: true }));
  assert.equal(b.me.action!.time, before, 'the hitstop holds the action clock on the contact pose');
  assert.equal(actorSprite(b.me, false, 'officer', b.s.time).index, 28, 'the hitstop keeps the contact drawing');
  // Pause freezes the action and the pose until resume.
  b.round.pause();
  const pausedTime = b.me.action?.time ?? -1;
  for (let i = 0; i < 3; i++) step(b, frame({ down: true }));
  assert.equal(b.me.action?.time, pausedTime, 'pause holds the action clock');
  b.round.resume();
  for (let i = 0; i < 160; i++) {
    step(b, frame({ down: true }));
    if (!b.me.action) break;
  }
  assert.equal(b.me.action, null, 'the resumed rise completes');
  assert.equal(b.me.x, 430, 'the rise never moved the root');
  b.round.dispose();
});

test('a moment saved inside the rise restores the same launcher and lands once', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 730; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(frame({ down: true }));
  session.stepFrame(crouchHeavy());
  for (let i = 0; i < 4; i++) session.stepFrame(frame({ down: true }));
  assert.equal(state.player.action?.kind, 'batonUpper', 'the saved moment sits inside the rise windup');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'batonUpper', 'the file carries the live launcher');
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.player.action?.kind, 'batonUpper', 'the restored moment keeps the same rise');
  let hits = 0;
  for (let i = 0; i < 160; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored rise lands exactly once');
  assert.equal(restored.worker.hp, 175, 'the restored contact keeps the 25 damage');
  session.dispose();
});

test('the Officer practice seat and the discovery paths offer the crouching launcher', () => {
  // The free-practice staging accepts the real crouch route on the Officer seat.
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(frame({ down: true }));
  session.stepFrame(crouchHeavy());
  assert.equal(state.player.action?.kind, 'batonUpper', 'the practice seat plays the granted rise');
  session.dispose();
  // The pause guide keeps one Officer row with the down + Heavy recipe.
  const guide = versusGuideEntries('officer', FIGHTERS);
  const row = guide.find(entry => entry.move === 'batonUpper');
  assert.ok(row, 'the pause guide lists the crouching launcher');
  assert.deepEqual(row!.steps, [{ hold: ['down'], button: 'heavy' }]);
  assert.ok(!versusGuideEntries('worker', FIGHTERS).some(entry => entry.move === 'batonUpper'), 'the Worker keeps no launcher row');
  // The DEV viewer card carries the approved copy.
  const card = referenceTarget('officer', 'batonUpper');
  assert.equal(card?.scene.move, 'batonUpper');
  assert.ok(card!.label.length > 0 && card!.use.length > 0 && card!.limit.length > 0);
  // The catalog resolves the same five cels at their real times.
  for (const [time, pose] of [[0, 27], [0.09, 28], [0.16, 29], [0.23, 30], [0.29, 31]] as const) {
    assert.equal(celAt('batonUpper', time, moves).cel.pose, pose, `t=${time}s draws pose ${pose}`);
  }
  assert.equal(strikeAt('batonUpper', 0.05, moves), -1, 'the rise windup has no contact');
  assert.equal(strikeAt('batonUpper', 0.09, moves), 0, 'the ascending swing is the one contact window');
  assert.equal(strikeAt('batonUpper', 0.2, moves), -1, 'the follow-through and return are inactive');
  // The live geometry reads the measured rise-sweep hit zone.
  const probe = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, REGISTRY);
  probe.player.facing = 1;
  probe.player.action = { kind: 'batonUpper', time: 0.12, connected: false };
  const geometry = fighterGeometry(probe.player, false, moves, 'officer');
  assert.equal(geometry.hit.length, 1, 'the active rise-sweep carries the measured zone');
  assert.equal(geometry.hit[0]!.right, probe.player.x + 264.3);
  assert.deepEqual(geometry.hurt, combatData.geometry.officerBatonUpper[1]!.map(box => ({
    left: probe.player.x + box.left, right: probe.player.x + box.right, bottom: box.bottom, top: box.top,
  })));
});
