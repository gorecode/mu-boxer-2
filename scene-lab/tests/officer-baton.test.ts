import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData, ATTACK_IDS, OFFICER_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, legacyMatch } from '../src/fight/state.ts';
import { stepFight, type Fight } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';

const dt = 1 / 120;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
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

test('the baton single is one authored four-key clip, one active contact and the production grant', () => {
  assert.ok(ATTACK_IDS.includes('baton'));
  assert.ok(OFFICER_ATTACK_IDS.includes('baton'), 'the Officer move stays outside the Boxer art family');
  const m = moves.baton;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.12, 20], ['windup', 0.06, 21], ['active', 0.12, 22], ['recovery', 0.12, 23],
  ], 'hidden draw 120 ms, reveal 60 ms, first contact 120 ms, stow 120 ms');
  assert.ok(Math.abs(m.windup - .18) < 1e-9);
  assert.ok(Math.abs(m.active - .12) < 1e-9);
  assert.ok(Math.abs(m.recovery - .12) < 1e-9);
  assert.equal(m.damage, 20);
  assert.equal(m.level, 'high');
  assert.equal(m.reaction, 'heavy');
  for (const cel of m.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'draw and stow stay inactive');
  const active = m.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1, 'the single resolves exactly one window');
  assert.equal(active[0]!.hit.length, 1, 'one melee contact');
  // The registered first contact tip (132, 121) at anchor (466, 570), scale 1.07.
  const tipForward = (466 - 132) * 1.07, tipHeight = (570 - 121) * 1.07;
  assert.ok(Math.abs(active[0]!.hit[0]!.right - tipForward) <= 2.5, 'the active zone follows the short baton tip');
  assert.ok(active[0]!.hit[0]!.bottom <= tipHeight && active[0]!.hit[0]!.top >= tipHeight, 'the high contact sits inside the zone');
  // The measured envelopes are the registered per-key tables, not a second copy.
  assert.equal(combatData.geometry.officerBaton.length, 4);
  for (const cel of m.cels) assert.deepEqual(cel.hurt, combatData.geometry.officerBaton[cel.pose - 20]);
  // The production grants: plain Heavy plus the unchanged shots and dog call.
  assert.deepEqual(FIGHTERS.descriptor('officer').grants, ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.deepEqual(fighterAttackGrants('officer'), ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);

  assert.ok(fighterTouchInputs('officer').includes('heavy'), 'the touch panel keeps the plain Heavy button');
  assert.ok(fighterTouchInputs('officer').includes('light'), 'the touch panel adds the plain Light button (#651)');
  assert.equal(FIGHTERS.descriptor('officer').poseLimit, 36, 'the approved standing uppercut keys end the officer set');
  const manifest = validateSpriteManifest(manifestJson);
  for (const [index, entry] of [[20, 'hidden-draw'], [21, 'reveal'], [22, 'first'], [23, 'stow']] as const) {
    assert.deepEqual(manifest.officer[index], { width: 692, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 }, entry);
  }
});

test('the runtime assets are certified: seven sources, lossless WebP, SHA-256 and the registered ledger', () => {
  type Record = {
    index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; rgba_matches_source: boolean; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/baton-integration/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [20, 21, 22, 23, 24, 25, 26]);
  assert.deepEqual(records.map(record => record.id), ['baton-hidden-draw', 'baton-reveal', 'baton-first', 'baton-stow', 'baton-turn', 'baton-second', 'baton-return-stow']);
  const manifest = validateSpriteManifest(manifestJson);
  const sums = new Map(readFileSync(new URL('../../handoff/precinct-graphics/baton/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  for (const record of records) {
    assert.equal(record.source_revision, '21e00f3f318dd5100d2625da0b64bd3e1aef1961');
    assert.deepEqual(manifest.officer[record.index], { width: 692, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 });
    assert.equal(record.rgba_matches_source, true);
    assert.ok(record.sole_above_anchor >= -4 && record.sole_above_anchor <= 1, `${record.id} sole registered`);
    const bytes = readFileSync(new URL(`../${record.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    const path = record.source.replace('handoff/precinct-graphics/baton/', '');
    assert.equal(record.source_sha256, sums.get(path), `${record.source} must match the pinned sums`);
  }
});

test('plain Heavy starts the baton on keyboard and touch semantics from both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const events = step(b, heavy());
    assert.equal(b.me.action?.kind, 'baton', `${seat}: the plain Heavy press starts the granted single`);
    assert.equal(b.s.actionSeq, 1, `${seat}: one execution id`);
    assert.equal(b.me.action?.exec, 1);
    assert.deepEqual(events.filter(event => event.type === 'hit'), [], 'a start is not a contact');
    b.round.dispose();
  }
});

test('the swing lands one high hit against a standing target and returns to the stance', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, heavy());
    const hits: FightEvent[] = [];
    let finish = -1;
    for (let i = 1; i <= 120; i++) {
      hits.push(...step(b, idleFightInput()).filter(event => event.type === 'hit'));
      if (finish < 0 && b.me.action === null) finish = i;
    }
    assert.equal(hits.length, 1, `${seat}: exactly one contact`);
    assert.equal(hits[0]!.attack, 'baton');
    assert.equal(hits[0]!.power, 20);
    assert.equal(b.other.hp, 180, `${seat}: the standing Boxer loses the ordinary heavy damage`);
    assert.equal(b.me.action, null, `${seat}: the stow completes`);
    assert.ok(finish > 0 && finish <= 70, `${seat}: the 420 ms single finishes on time (${finish} steps)`);
    assert.equal(b.me.crouch, false, `${seat}: the stun does not leave a crouch behind`);
    assert.equal(b.me.reaction, null, `${seat}: the Officer is back in the stance`);
    b.round.dispose();
  }
});

test('a facing guard stops the swing once without health damage, and the whiff leaves the target whole', () => {
  // Guard: the target holds block from the first step; the high contact is guarded, not a hit.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, heavy(), frame({ block: true }));
    const events: FightEvent[] = [];
    let finish = -1;
    for (let i = 1; i <= 120; i++) {
      events.push(...step(b, idleFightInput(), frame({ block: true })));
      if (finish < 0 && b.me.action === null) finish = i;
    }
    const blocked = events.filter(event => event.type === 'block');
    assert.equal(blocked.length, 1, `${seat}: one held guard contact`);
    assert.equal(blocked[0]!.attack, 'baton');
    assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat}: a guard takes no health damage`);
    assert.equal(b.other.hp, 200, `${seat}: the standing guard keeps full health`);
    assert.equal(b.me.action, null);
    assert.ok(finish > 0 && finish <= 70);
    b.round.dispose();
  }

  // Whiff: the opening pair's 700 px gap is outside the baton's reach.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 700);
    step(b, heavy());
    const events: FightEvent[] = [];
    for (let i = 1; i <= 120; i++) events.push(...step(b, idleFightInput()));
    assert.equal(events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the swing never reaches`);
    assert.equal(events.filter(event => event.type === 'miss').length, 1, `${seat}: the ordinary whiff resolves once`);
    assert.equal(b.other.hp, 200, `${seat}: a whiff deals no damage`);
    assert.equal(b.me.action, null, `${seat}: the whiff returns to the stance`);
    b.round.dispose();
  }
});

test('the plain heavy leaves the dog and both firearm chords untouched', () => {
  // Production Officer on p1: up + heavy still calls the dog, not the baton.
  const dogMatch = legacyMatch();
  dogMatch.p1 = 'officer';
  const dogState = createFightState('street', false, dogMatch, FIGHTERS);
  dogState.phase = 'fighting'; dogState.countdown = 0;
  const dogSession = new FightSession('street', false, dogState, undefined, undefined, FIGHTERS);
  dogSession.stepFrame(frame({ up: true }, [press('heavy')]));
  assert.equal(dogState.player.action, null, 'the dog chord starts no baton');
  assert.equal(dogState.dogSummon.active.player?.phase, 'call', 'the dog call still owns the heavy press with up held');
  dogSession.dispose();

  // The two shot chords still resolve to their aims with a plain light press.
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
});

test('other fighters keep their own Heavy behaviour', () => {
  // The Boxer's plain Heavy is still his hook.
  const boxer = createFightState('street', false, legacyMatch(), FIGHTERS);
  boxer.phase = 'fighting'; boxer.countdown = 0;
  const boxerSession = new FightSession('street', false, boxer, undefined, undefined, FIGHTERS);
  boxerSession.stepFrame(frame({}, [press('heavy')]));
  assert.equal(boxer.player.action?.kind, 'heavy');
  boxerSession.dispose();

  // The Worker's plain Heavy is still the shaft push.
  const workerMatch = legacyMatch();
  workerMatch.p1 = 'worker';
  const worker = createFightState('street', false, workerMatch, FIGHTERS);
  worker.phase = 'fighting'; worker.countdown = 0;
  const workerSession = new FightSession('street', false, worker, undefined, undefined, FIGHTERS);
  workerSession.stepFrame(frame({}, [press('heavy')]));
  assert.equal(worker.player.action?.kind, 'shove');
  workerSession.dispose();
});

test('a moment saved inside the baton windup restores the same single and lands once', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 830; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(heavy());
  for (let i = 0; i < 8; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'baton', 'the saved moment sits inside the hidden draw');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  const parsed = snapshot.state.player.action;
  assert.equal(parsed?.kind, 'baton', 'the file carries the live baton action');
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  assert.equal(restored.player.action?.kind, 'baton', 'the restored moment keeps the same single');
  let hits = 0;
  for (let i = 0; i < 120; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored single lands exactly once');
  assert.equal(restored.worker.hp, 180, 'the restored contact keeps the ordinary damage');
  session.dispose();
});
