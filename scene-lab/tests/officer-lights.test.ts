import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, OFFICER_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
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

/** Steps until the seat's action clears; returns every collected event and the finish step. */
function finish(b: Branch, other: FightInput = idleFightInput()): { events: FightEvent[]; steps: number } {
  const events: FightEvent[] = [];
  let steps = 0;
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    events.push(...step(b, idleFightInput(), other));
    steps = i + 1;
  }
  assert.equal(b.me.action, null, 'the light completes');
  return { events, steps };
}

test('the two lights are one approved five-cel set, one contact each, and the production grants', () => {
  assert.ok(ATTACK_IDS.includes('lightLeft') && ATTACK_IDS.includes('lightRight'));
  assert.ok(OFFICER_ATTACK_IDS.includes('lightLeft') && OFFICER_ATTACK_IDS.includes('lightRight'));
  const left = moves.lightLeft, right = moves.lightRight;
  assert.deepEqual(left.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.06, 0], ['active', 0.06, 1], ['recovery', 0.06, 2],
  ], 'the left plays the approved step 60 ms, contact 60 ms and recover 60 ms');
  assert.deepEqual(right.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.06, 3], ['active', 0.06, 4], ['recovery', 0.06, 3],
  ], 'the right plays the planted travel 60 ms, contact 60 ms and the travel as recovery');
  assert.ok(Math.abs(left.windup - 0.06) < 1e-9 && Math.abs(left.active - 0.06) < 1e-9 && Math.abs(left.recovery - 0.06) < 1e-9);
  // The registered 36.38 px settled advance is spread over the left cels and
  // accounted once; the right declares none and starts on the reached stance.
  assert.deepEqual(left.advance, [17.655, 21.935, 36.38]);
  assert.equal('advance' in right, false);
  assert.equal(left.damage, 9);
  assert.equal(right.damage, 10);
  for (const move of [left, right]) {
    assert.equal(move.level, 'mid', 'the lights read the standing line');
    assert.equal(move.reaction, 'light');
    for (const cel of move.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'only the contact carries a zone');
    const active = move.cels.filter(cel => cel.phase === 'active');
    assert.equal(active.length, 1, 'exactly one active window');
    assert.equal(active[0]!.hit.length, 1, 'distinct single-hit contacts');
  }
  // The drawn fists: left tip 268.0, right tip 221.5 forward from the registered anchors.
  assert.ok(Math.abs(left.cels[1]!.hit[0]!.right - 268.0) <= 2.5, 'the left zone follows the drawn fist');
  assert.ok(left.cels[1]!.hit[0]!.bottom <= 408.7 && left.cels[1]!.hit[0]!.top >= 450.5, 'the left zone covers the fist height');
  assert.ok(Math.abs(right.cels[1]!.hit[0]!.right - 221.5) <= 2.5, 'the right zone follows the drawn fist');
  assert.ok(right.cels[1]!.hit[0]!.bottom <= 418.4 && right.cels[1]!.hit[0]!.top >= 459.0, 'the right zone covers the fist height');
  // The per-cel envelopes are the registered table, not a second copy.
  assert.equal(combatData.geometry.officerLight.length, 5);
  for (const cel of left.cels) assert.deepEqual(cel.hurt, combatData.geometry.officerLight[cel.pose]);
  for (const cel of right.cels) assert.deepEqual(cel.hurt, combatData.geometry.officerLight[cel.pose]);
  // The production declaration and the shared Light button.
  assert.deepEqual(FIGHTERS.descriptor('officer').commands, ['light', 'heavy', 'leadKick', 'rearKick']);
  assert.deepEqual(FIGHTERS.descriptor('officer').grants, ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.deepEqual(fighterAttackGrants('officer'), ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);

  assert.ok(fighterTouchInputs('officer').includes('light'), 'the Officer touch panel keeps the plain Light button');
  const manifest = validateSpriteManifest(manifestJson);
  assert.deepEqual(manifest.officerLight.map(entry => entry.anchorX), [309.5, 305.5, 292, 326, 326]);
  for (const entry of manifest.officerLight) assert.deepEqual({ width: entry.width, height: entry.height, anchorY: entry.anchorY, scale: entry.scale },
    { width: 552, height: 590, anchorY: 570, scale: 1.07 });
});

test('the runtime assets are certified: five sources, lossless WebP, SHA-256 and the registered ledger', () => {
  type Record = {
    index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; rgba_matches_source: boolean; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/jabs-integration/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [0, 1, 2, 3, 4]);
  assert.deepEqual(records.map(record => record.id), [
    'officer-light-left-step', 'officer-light-left-contact', 'officer-light-left-recover',
    'officer-light-right-travel', 'officer-light-right-contact',
  ]);
  const manifest = validateSpriteManifest(manifestJson);
  const sums = new Map(readFileSync(new URL('../../handoff/precinct-graphics/jabs/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  for (const record of records) {
    assert.equal(record.source_revision, '64df565887ce59c86eae218ea23c2d8934cffb4f');
    assert.deepEqual(manifest.officerLight[record.index]!.anchorX, [309.5, 305.5, 292, 326, 326][record.index]);
    assert.equal(record.rgba_matches_source, true);
    assert.ok(record.sole_above_anchor >= 0 && record.sole_above_anchor <= (record.index === 0 ? 4 : 1), `${record.id} sole registered`);
    const bytes = readFileSync(new URL(`../${record.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    const path = record.source.replace('handoff/precinct-graphics/jabs/', '');
    assert.equal(record.source_sha256, sums.get(path), `${record.source} must match the pinned sums`);
  }
});

test('a fresh round starts on the left, the isolated next press takes the right, and the left advances once', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 280);
    const start = b.me.x;
    const first = step(b, light());
    assert.equal(b.me.action?.kind, 'lightLeft', `${seat}: plain Light starts the approved left`);
    assert.equal(b.s.actionSeq, 1, `${seat}: one execution id`);
    assert.deepEqual(first.filter(event => event.type === 'hit'), [], 'a start is not a contact');
    const done = finish(b);
    const hits = done.events.filter(event => event.type === 'hit');
    assert.equal(hits.length, 1, `${seat}: the left resolves exactly one contact`);
    assert.equal(hits[0]!.attack, 'lightLeft');
    assert.equal(hits[0]!.power, 9);
    assert.equal(b.other.hp, 200 - 9, `${seat}: the standing Boxer loses the ordinary light damage`);
    assert.ok(done.steps <= 30, `${seat}: the 180 ms light finishes on time (${done.steps} steps)`);
    const advance = (b.me.x - start) * b.me.facing;
    assert.ok(Math.abs(advance - 36.38) < 0.6, `${seat}: the left advances the registered 36.38 px (${advance.toFixed(2)})`);
    const settled = b.me.x;
    // The isolated press after recovery takes the other hand; the right is planted.
    // A short pause lets the target's post-hit invulnerability end before the second contact.
    for (let i = 0; i < 15; i++) step(b, idleFightInput());
    step(b, light());
    assert.equal(b.me.action?.kind, 'lightRight', `${seat}: the next isolated press takes the right`);
    assert.ok(Math.abs(b.me.x - settled) < 1e-6, `${seat}: the right starts on the left stance`);
    const rightDone = finish(b);
    const rightHits = rightDone.events.filter(event => event.type === 'hit');
    assert.equal(rightHits.length, 1, `${seat}: the right resolves exactly one contact`);
    assert.equal(rightHits[0]!.attack, 'lightRight');
    assert.equal(rightHits[0]!.power, 10);
    assert.ok(Math.abs(b.me.x - settled) < 1e-6, `${seat}: the right ends on the same spot`);
    assert.equal(b.other.hp, 200 - 9 - 10, `${seat}: both lights landed once each`);
    // The next isolated press is the left again.
    step(b, light());
    assert.equal(b.me.action?.kind, 'lightLeft', `${seat}: the alternation wraps to the left`);
    b.round.dispose();
  }
});

test('the left keeps its forward footprint on a guard and on a whiff, and the body limit stops it', () => {
  // Guard: the target holds the block from the first step; the left is guarded, not a hit.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 340);
    const start = b.me.x;
    step(b, light(), frame({ block: true }));
    const events = finish(b, frame({ block: true })).events;
    assert.equal(events.filter(event => event.type === 'block').length, 1, `${seat}: one held guard contact`);
    assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat}: a guard takes no health damage`);
    assert.equal(b.other.hp, 200, `${seat}: the standing guard keeps full health`);
    assert.ok(Math.abs((b.me.x - start) * b.me.facing - 36.38) < 0.6, `${seat}: the guard contact keeps the step`);
    b.round.dispose();
  }
  // Whiff: the opening pair's 700 px gap is outside the light's reach.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 700);
    const start = b.me.x;
    step(b, light());
    const events = finish(b).events;
    assert.equal(events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the swing never reaches`);
    assert.equal(events.filter(event => event.type === 'miss').length, 1, `${seat}: the ordinary whiff resolves once`);
    assert.equal(b.other.hp, 200, `${seat}: a whiff deals no damage`);
    assert.ok(Math.abs((b.me.x - start) * b.me.facing - 36.38) < 0.6, `${seat}: the whiff keeps the forward footprint`);
    b.round.dispose();
  }
  // Body limit: the opponent at 150 px leaves only 10 px of legal step on the
  // first frame; the contact's push may open more ground later, but the whole
  // advance never becomes the open-ground step.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 150);
    const start = b.me.x;
    step(b, light());
    const first = (b.me.x - start) * b.me.facing;
    assert.ok(first >= 0 && first <= 10.5, `${seat}: the body limit caps the first step (${first.toFixed(2)})`);
    finish(b);
    const advance = (b.me.x - start) * b.me.facing;
    assert.ok(advance >= 0 && advance < 36.38, `${seat}: the body limit refuses the rest of the step (${advance.toFixed(2)})`);
    b.round.dispose();
  }
  // Wall: a wall-adjacent Officer cannot add the step either.
  const wall = branch('p1', 300);
  wall.s.player.x = combatData.arena.maxX - 4;
  wall.s.worker.x = combatData.arena.maxX;
  wall.s.worker.facing = -1;
  const before = wall.s.player.x;
  step(wall, light());
  const firstWall = wall.s.player.x - before;
  assert.ok(firstWall <= 0.5, `the wall holds the first step (${firstWall.toFixed(2)})`);
  finish(wall);
  assert.ok(wall.s.player.x <= combatData.arena.maxX && wall.s.player.x - before <= 0.5, 'the wall holds the body');
  wall.round.dispose();
});

test('the plain Light leaves both shot chords and the dog chord untouched', () => {
  // Production Officer on p1: up + heavy still calls the dog, not a punch.
  const dogMatch = legacyMatch();
  dogMatch.p1 = 'officer';
  const dogState = createFightState('street', false, dogMatch, FIGHTERS);
  dogState.phase = 'fighting'; dogState.countdown = 0;
  const dogSession = new FightSession('street', false, dogState, undefined, undefined, FIGHTERS);
  dogSession.stepFrame(frame({ up: true }, [press('heavy')]));
  assert.equal(dogState.player.action, null, 'the dog chord starts no light or baton');
  assert.equal(dogState.dogSummon.active.player?.phase, 'call', 'the dog call still owns the heavy press with up held');
  dogSession.dispose();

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

  // A plain press inside no chord starts the left on the same shared press path.
  const plain = legacyMatch();
  plain.p1 = 'officer';
  const plainState = createFightState('street', false, plain, FIGHTERS);
  plainState.phase = 'fighting'; plainState.countdown = 0;
  const plainSession = new FightSession('street', false, plainState, undefined, undefined, FIGHTERS);
  plainSession.stepFrame(light());
  assert.equal(plainState.player.action?.kind, 'lightLeft');
  plainSession.dispose();
});

test('other fighters keep their own Light behaviour', () => {
  // The Boxer's plain light is still the alternating jab/cross.
  const boxer = createFightState('street', false, legacyMatch(), FIGHTERS);
  boxer.phase = 'fighting'; boxer.countdown = 0;
  const boxerSession = new FightSession('street', false, boxer, undefined, undefined, FIGHTERS);
  boxerSession.stepFrame(light());
  assert.equal(boxer.player.action?.kind, 'jab');
  boxerSession.dispose();

  // The Worker's plain light is still the poke.
  const workerMatch = legacyMatch();
  workerMatch.p1 = 'worker';
  const worker = createFightState('street', false, workerMatch, FIGHTERS);
  worker.phase = 'fighting'; worker.countdown = 0;
  const workerSession = new FightSession('street', false, worker, undefined, undefined, FIGHTERS);
  workerSession.stepFrame(light());
  assert.equal(worker.player.action?.kind, 'poke');
  workerSession.dispose();
});

test('a moment saved inside the left restores the same punch and finishes on its forward footprint', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + 340; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(light());
  for (let i = 0; i < 5; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'lightLeft', 'the saved moment sits inside the step');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  const parsed = snapshot.state.player.action;
  assert.equal(parsed?.kind, 'lightLeft', 'the file carries the live left light');
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  const restoredStart = restored.player.x;
  let hits = 0;
  for (let i = 0; i < 120; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored left lands exactly once');
  assert.equal(restored.worker.hp, 200 - 9, 'the restored contact keeps the ordinary light damage');
  assert.ok(Math.abs((restored.player.x - restoredStart) * restored.player.facing - (36.38 - 17.655)) < 1.6,
    'the restored moment only finishes the remaining part of the same advance');
  session.dispose();
});
