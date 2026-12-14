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
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { referenceTarget } from '../src/animation-viewer/reference.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';

const dt = 1 / 120;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
/** One standing launcher: up stays held with the light press, so the launcher route resolves. */
const upLight = (): FightInput => frame({ up: true }, [press('light')]);
const light = (): FightInput => frame({}, [press('light')]);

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
function branch(seat: 'p1' | 'p2', gap = 400): Branch {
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
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat };
}

/** Steps the round once with the named seat's sample and the other seat's sample. */
function step(b: Branch, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

test('the standing uppercut is one authored five-key clip with one active contact and the production grant', () => {
  assert.ok(ATTACK_IDS.includes('batonUpperStand'));
  assert.ok(OFFICER_ATTACK_IDS.includes('batonUpperStand'), 'the Officer move stays outside the Boxer art family');
  const m = moves.batonUpperStand;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.09, 32], ['active', 0.07, 33], ['settle', 0.07, 34],
    ['recovery', 0.06, 35], ['recovery', 0.18, 36],
  ], 'draw 90 ms, the ascending stand-sweep 70 ms, stand-finish 70 ms, stow 60 ms and the idle recovery');
  assert.ok(Math.abs(m.windup - .09) < 1e-9);
  assert.ok(Math.abs(m.active - .07) < 1e-9);
  assert.ok(Math.abs(m.recovery - .31) < 1e-9);
  // The standing uppercut's guard and launch conventions, on Officer geometry.
  assert.equal(m.damage, 25);
  assert.equal(m.level, 'high');
  assert.equal(m.reaction, 'launch');
  assert.equal(m.lift, 620);
  assert.equal(m.push, 160);
  assert.equal(m.hitstun, 0.6);
  assert.deepEqual(m.stop, [0.07, 0.1]);
  for (const cel of m.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'the rest of the animation is inactive');
  const active = m.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1, 'stand-sweep is the only contact window');
  assert.equal(active[0]!.hit.length, 1, 'one melee contact');
  // The measured sweep silhouette bounds the zone: its drawn baton tip reaches
  // 239.7 forward at 505.0 up, and the pose's crown is 552.1.
  const measured = combatData.geometry.officerBatonUpperStand;
  assert.equal(measured.length, 5);
  assert.equal(measured[1]![2]!.right, 239.7, 'the tip measurement is the registered geometry');
  assert.equal(measured[1]![2]!.top, 552.1, 'the sweep crown is the registered geometry');
  const hit = active[0]!.hit[0]!;
  assert.equal(hit.right, measured[1]![2]!.right, 'the active zone ends on the measured baton tip');
  assert.equal(hit.top, measured[1]![2]!.top, 'the active zone reaches the measured pose crown');
  assert.ok(hit.bottom <= 505 && hit.top >= 505, 'the measured tip height sits inside the zone');
  // The standing uppercut's high band: the swing floors above the crouching
  // silhouette, so a held crouch (hurt top 265) ducks under the contact.
  assert.equal(hit.bottom, 400);
  assert.ok(hit.bottom > combatData.geometry.crouching[1]!.top, 'the high band clears the crouching hurt top');
  // The hurt envelopes are the measured per-key tables, not a second copy.
  for (const cel of m.cels) assert.deepEqual(cel.hurt, measured[cel.pose - 32]);
  // The production grant list keeps the standing pair, both shots, the dog call and the lights.
  assert.deepEqual(FIGHTERS.descriptor('officer').grants,
    ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.deepEqual(fighterAttackGrants('officer'), ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.equal(FIGHTERS.descriptor('officer').poseLimit, 36, 'the approved standing uppercut keys end the officer set');
  const manifest = validateSpriteManifest(manifestJson);
  for (const [index, id] of [[32, 'draw'], [33, 'stand-sweep'], [34, 'stand-finish'], [35, 'stow'], [36, 'idle']] as const) {
    assert.deepEqual(manifest.officer[index], { width: 692, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 }, id);
  }
  assert.equal(RULES_IDENTITY_VERSION, 63, 'the current rules identity version is pinned');
});

test('the runtime assets are certified: five sources, lossless WebP, SHA-256, the planted footprint and the ledger', () => {
  type Record = {
    index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; rgba_matches_source: boolean; sole_above_anchor: number;
    sole_footprint: number[][]; measured_crown: number; envelopes: { left: number; bottom: number; right: number; top: number }[];
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/baton-upper-stand-integration/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [32, 33, 34, 35, 36]);
  assert.deepEqual(records.map(record => record.id), ['baton-upper-stand-draw', 'baton-upper-stand-sweep', 'baton-upper-stand-finish', 'baton-upper-stand-stow', 'baton-upper-stand-idle']);
  const manifest = validateSpriteManifest(manifestJson);
  const sums = new Map(readFileSync(new URL('../../handoff/precinct-graphics/baton-uppercuts/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  const frames = ['draw', 'sweep', 'finish', 'stow', 'idle'];
  // Both planted feet keep one footprint through every cel of the action, so
  // the whole launcher is drawn on the same registered footholds.
  assert.deepEqual(records.map(record => record.sole_footprint), records.map(() => records[0]!.sole_footprint), 'both soles stay planted');
  for (const [position, record] of records.entries()) {
    assert.equal(record.source_revision, 'ce9a12bd7a9211bc329ba1531eaff6ae007d0088');
    assert.deepEqual(manifest.officer[record.index], { width: 692, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 });
    assert.equal(record.rgba_matches_source, true);
    assert.ok(record.sole_above_anchor >= -4 && record.sole_above_anchor <= 1, `${record.id} sole registered`);
    assert.deepEqual(record.envelopes, combatData.geometry.officerBatonUpperStand[position], `${record.id} measured envelopes`);
    assert.equal(record.measured_crown, record.envelopes.at(-1)!.top, `${record.id} crown`);
    const bytes = readFileSync(new URL(`../${record.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    const path = `./${record.source.replace('handoff/precinct-graphics/baton-uppercuts/', '')}`;
    assert.equal(record.source_sha256, sums.get(path), `${record.source} must match the pinned sums`);
    assert.ok(frames.includes(record.id.replace('baton-upper-stand-', '')));
  }
});

test('up + Light starts the standing launcher in both seats and facings, and the other Officer routes keep their mapping', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, frame({ up: true }));
    const events = step(b, upLight());
    assert.equal(b.me.action?.kind, 'batonUpperStand', `${seat}: up + Light starts the standing launcher`);
    assert.equal(b.me.action?.exec, 1, `${seat}: one execution id`);
    assert.deepEqual(events.filter(event => event.type === 'hit'), [], 'a start is not a contact');
    assert.equal(b.other.hp, 200);
    b.round.dispose();
  }
  // Plain Light keeps the shared alternation; down + Light and down + Heavy keep
  // their crouching routes; the up + Heavy dog chord and the baton pair stay.
  const plain = branch('p1');
  step(plain, light());
  assert.equal(plain.me.action?.kind, 'lightLeft', 'the plain light keeps the left hand');
  plain.round.dispose();
  const crouch = branch('p1');
  step(crouch, frame({ down: true }, [press('light')]));
  assert.equal(crouch.me.action?.kind, 'officerCrouchPunch', 'down + Light keeps the crouch punch');
  crouch.round.dispose();
  const crouchHeavy = branch('p1');
  step(crouchHeavy, frame({ down: true }, [press('heavy')]));
  assert.equal(crouchHeavy.me.action?.kind, 'batonUpper', 'down + Heavy keeps the crouching launcher');
  crouchHeavy.round.dispose();
  // The direct Officer mapping answers up + Heavy with the dog, never a launcher.
  const dogMatch = legacyMatch();
  dogMatch.p1 = 'officer';
  const dogState = createFightState('street', false, dogMatch, FIGHTERS);
  dogState.phase = 'fighting'; dogState.countdown = 0;
  const dogSession = new FightSession('street', false, dogState, undefined, undefined, FIGHTERS);
  dogSession.stepFrame(frame({ up: true }, [press('heavy')]));
  assert.equal(dogState.player.action, null, 'the dog chord starts no launcher');
  assert.equal(dogState.dogSummon.active.player?.phase, 'call', 'up + Heavy stays the dog call');
  dogSession.dispose();
  // Both firearm chords still resolve their aims ahead of the plain buttons.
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
  const workerMatch = legacyMatch();
  workerMatch.p1 = 'worker';
  const worker = createFightState('street', false, workerMatch, FIGHTERS);
  worker.phase = 'fighting'; worker.countdown = 0;
  const workerSession = new FightSession('street', false, worker, undefined, undefined, FIGHTERS);
  workerSession.stepFrame(frame({ up: true }, [press('light')]));
  assert.equal(worker.player.action?.kind, 'poke', 'another fighter keeps its own plain Light route');
  workerSession.dispose();
});

test('the standing launcher lands one launch, keeps the root planted and completes through the idle stance', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 300);
    const start = b.me.x;
    step(b, frame({ up: true }));
    step(b, upLight());
    const poses: number[] = [];
    let hits = 0, finish = -1, launched = false;
    for (let i = 1; i <= 160; i++) {
      const events = step(b, frame({ up: true }));
      poses.push(actorSprite(b.me, false, 'officer', b.s.time).index);
      if (events.some(event => event.type === 'hit')) launched = b.other.reaction === 'launch' && b.other.y > 0;
      hits += events.filter(event => event.type === 'hit').length;
      if (finish < 0 && b.me.action === null) finish = i;
    }
    assert.equal(hits, 1, `${seat}: exactly one contact`);
    assert.equal(b.other.hp, 175, `${seat}: the launcher deals the standing uppercut's 25`);
    assert.equal(launched, true, `${seat}: the valid hit launches the target off the ground`);
    assert.ok(finish > 0 && finish <= 90, `${seat}: the move completes on time (${finish} steps)`);
    const order = poses.filter((pose, index) => index === 0 || pose !== poses[index - 1]);
    assert.deepEqual(order.slice(0, 5), [32, 33, 34, 35, 36], `${seat}: draw → stand-sweep → stand-finish → stow → idle stance`);
    assert.ok([0, 1].includes(order[5]!), `${seat}: the approved idle clip resumes after the launcher`);
    assert.equal(b.me.action, null);
    assert.equal(b.me.x, start, `${seat}: the whole launcher stays stationary`);
    b.round.dispose();
  }
});

test('a standing guard stops the launcher without damage, a crouch ducks under it, and a whiff resolves once', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // The held standing guard guards the high line without health damage.
    const guarded = branch(seat, 300);
    step(guarded, frame({ up: true }), frame({ block: true }));
    step(guarded, upLight(), frame({ block: true }));
    const blocked: FightEvent[] = [];
    for (let i = 0; i < 160; i++) {
      blocked.push(...step(guarded, frame({}), frame({ block: true })));
      if (!guarded.me.action && i > 1) break;
    }
    assert.equal(blocked.filter(event => event.type === 'block').length, 1, `${seat}: one held-guard contact`);
    assert.equal(blocked.filter(event => event.type === 'hit').length, 0, `${seat}: a standing guard takes no health damage`);
    assert.equal(guarded.other.hp, 200, `${seat}: the standing guard keeps full health`);
    guarded.round.dispose();
    // The standing uppercut's convention: a crouch ducks under the high band.
    const duck = branch(seat, 300);
    step(duck, frame({ up: true }));
    step(duck, upLight());
    const ducked: FightEvent[] = [];
    for (let i = 0; i < 160; i++) {
      ducked.push(...step(duck, frame({}), frame({ down: true, block: true })));
      if (!duck.me.action && i > 1) break;
    }
    assert.equal(ducked.filter(event => event.type === 'hit').length, 0, `${seat}: the crouching guard is under the swing`);
    assert.equal(ducked.filter(event => event.type === 'block').length, 0, `${seat}: the swing passes over the crouch`);
    assert.equal(ducked.filter(event => event.type === 'miss').length, 1, `${seat}: the swing resolves its whiff once`);
    assert.equal(duck.other.hp, 200, `${seat}: the crouching target takes nothing`);
    duck.round.dispose();
  }
  // The hit-range boundary: the boxer target is reached at the catalog range and not one px further.
  for (const gap of [moves.batonUpperStand.range, moves.batonUpperStand.range + 1]) {
    const b = branch('p1', gap);
    step(b, frame({ up: true }));
    step(b, upLight());
    const events: FightEvent[] = [];
    for (let i = 0; i < 160; i++) {
      events.push(...step(b, idleFightInput()));
      if (!b.me.action && i > 1) break;
    }
    const reached = events.some(event => event.type === 'hit');
    assert.equal(reached, gap === moves.batonUpperStand.range, `gap ${gap}: the launcher ${reached ? 'reaches' : 'misses'}`);
    if (!reached) {
      assert.equal(events.filter(event => event.type === 'miss').length, 1, `gap ${gap}: the whiff resolves once`);
      assert.equal(b.other.hp, 200);
      assert.equal(b.me.action, null, 'the whiff completes through the idle stance');
    }
    b.round.dispose();
  }
});

test('hitstop holds the ascending contact pose and pause freezes the launcher', () => {
  const b = branch('p1', 300);
  step(b, frame({ up: true }));
  step(b, upLight());
  let contactTime = -1;
  for (let i = 0; i < 40 && contactTime < 0; i++) {
    const events = step(b, frame({ up: true }));
    if (events.some(event => event.type === 'hit')) contactTime = b.me.action!.time;
  }
  assert.ok(contactTime > 0, 'the contact happens inside stand-sweep');
  const frozenPose = actorSprite(b.me, false, 'officer', b.s.time).index;
  assert.equal(frozenPose, 33, 'the contact drawing is stand-sweep');
  const before = b.me.action!.time;
  for (let i = 0; i < 3; i++) step(b, frame({ up: true }));
  assert.equal(b.me.action!.time, before, 'the hitstop holds the action clock on the contact pose');
  assert.equal(actorSprite(b.me, false, 'officer', b.s.time).index, 33, 'the hitstop keeps the contact drawing');
  // Pause freezes the action and the pose until resume.
  b.round.pause();
  const pausedTime = b.me.action?.time ?? -1;
  for (let i = 0; i < 3; i++) step(b, frame({ up: true }));
  assert.equal(b.me.action?.time, pausedTime, 'pause holds the action clock');
  b.round.resume();
  for (let i = 0; i < 60; i++) {
    step(b, frame({ up: true }));
    if (!b.me.action) break;
  }
  assert.equal(b.me.action, null, 'the resumed launcher completes');
  assert.equal(b.me.x, 430, 'the launcher never moved the root');
  b.round.dispose();
});

test('a moment saved inside the standing launcher restores the same move and lands once', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 730; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(frame({ up: true }));
  session.stepFrame(upLight());
  for (let i = 0; i < 4; i++) session.stepFrame(frame({ up: true }));
  assert.equal(state.player.action?.kind, 'batonUpperStand', 'the saved moment sits inside the draw');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'batonUpperStand', 'the file carries the live launcher');
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  assert.equal(restored.player.action?.kind, 'batonUpperStand', 'the restored moment keeps the same launcher');
  let hits = 0;
  for (let i = 0; i < 160; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored launcher lands exactly once');
  assert.equal(restored.worker.hp, 175, 'the restored contact keeps the 25 damage');
  session.dispose();
});

test('the Officer practice seat and the discovery paths offer the standing launcher', () => {
  // The free-practice staging accepts the real up + Light route on the Officer seat.
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(frame({ up: true }));
  session.stepFrame(upLight());
  assert.equal(state.player.action?.kind, 'batonUpperStand', 'the practice seat plays the granted launcher');
  session.dispose();
  // The pause guide keeps one Officer row with the up + Light recipe.
  const guide = versusGuideEntries('officer', FIGHTERS);
  const row = guide.find(entry => entry.move === 'batonUpperStand');
  assert.ok(row, 'the pause guide lists the standing launcher');
  assert.deepEqual(row!.steps, [{ hold: ['up'], button: 'light' }]);
  assert.ok(!versusGuideEntries('boxer', FIGHTERS).some(entry => entry.move === 'batonUpperStand'), 'the Boxer keeps no standing launcher row');
  // The DEV viewer card carries the approved copy.
  const card = referenceTarget('officer', 'batonUpperStand');
  assert.equal(card?.scene.move, 'batonUpperStand');
  assert.ok(card!.label.length > 0 && card!.use.length > 0 && card!.limit.length > 0);
  // The catalog resolves the same five cels at their real times.
  for (const [time, pose] of [[0, 32], [0.09, 33], [0.16, 34], [0.23, 35], [0.29, 36]] as const) {
    assert.equal(celAt('batonUpperStand', time, moves).cel.pose, pose, `t=${time}s draws pose ${pose}`);
  }
  assert.equal(strikeAt('batonUpperStand', 0.05, moves), -1, 'the draw has no contact');
  assert.equal(strikeAt('batonUpperStand', 0.09, moves), 0, 'the ascending swing is the one contact window');
  assert.equal(strikeAt('batonUpperStand', 0.2, moves), -1, 'the follow-through and stow are inactive');
  // The live geometry reads the measured sweep hit zone.
  const probe = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, REGISTRY);
  probe.player.facing = 1;
  probe.player.action = { kind: 'batonUpperStand', time: 0.12, connected: false };
  const geometry = fighterGeometry(probe.player, false, moves, 'officer');
  assert.equal(geometry.hit.length, 1, 'the active sweep carries the measured zone');
  assert.equal(geometry.hit[0]!.right, probe.player.x + 239.7);
  assert.deepEqual(geometry.hurt, combatData.geometry.officerBatonUpperStand[1]!.map(box => ({
    left: probe.player.x + box.left, right: probe.player.x + box.right, bottom: box.bottom, top: box.top,
  })));
});
