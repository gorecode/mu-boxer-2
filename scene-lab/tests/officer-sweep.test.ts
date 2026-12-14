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
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';

const dt = 1 / 120;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
/** The grounded sweep command: Down + relative Back + the Lead Kick button (#681). */
const sweepPress = (facing: 1 | -1): FightInput =>
  frame(facing === 1 ? { down: true, left: true } : { down: true, right: true }, [press('leadKick')]);
const idle = (): FightInput => idleFightInput();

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

/** The live action kind of a fighter, read without the assert narrowing the property. */
const kindOf = (f: Fight['player']): string | null => f.action?.kind ?? null;

/** Steps the round once with the named seat's sample and the other seat's sample. */
function step(b: Branch, sample: FightInput, other: FightInput = idle()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

/** Steps until the seat's action clears; returns every collected event and the finish step count. */
function finish(b: Branch, other: FightInput = idle()): { events: FightEvent[]; steps: number } {
  const events: FightEvent[] = [];
  let steps = 0;
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    events.push(...step(b, idle(), other));
    steps = i + 1;
  }
  assert.equal(b.me.action, null, 'the sweep completes');
  return { events, steps };
}

test('the grounded sweep is one approved two-cel clip, one contact, and the production declaration', () => {
  assert.ok(ATTACK_IDS.includes('officerSweep'));
  assert.ok(OFFICER_ATTACK_IDS.includes('officerSweep'));
  const sweep = moves.officerSweep;
  assert.deepEqual(sweep.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.11, 0], ['active', 0.1, 1], ['recovery', 0.09, 0],
  ], 'the sweep plays the approved prepare 110 ms, contact 100 ms and the prepare retract 90 ms');
  assert.ok(Math.abs(sweep.windup - 0.11) < 1e-9 && Math.abs(sweep.active - 0.1) < 1e-9 && Math.abs(sweep.recovery - 0.09) < 1e-9);
  // The corresponding existing ground sweep stays the tuning baseline: one
  // grounded contact, the low line, the ordinary knockdown, no lift.
  assert.equal(sweep.damage, 18);
  assert.equal(sweep.level, 'low');
  assert.equal(sweep.push, 65);
  assert.equal(sweep.hitstun, 0.65);
  assert.deepEqual(sweep.stop, [0.055, 0.085]);
  assert.equal(sweep.reaction, 'down');
  assert.equal(sweep.lift, 0);
  assert.equal('advance' in sweep, false, 'the registered rear support keeps the root planted');
  for (const cel of sweep.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'only the contact carries a zone');
  const active = sweep.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1, 'exactly one active window');
  assert.equal(active[0]!.hit.length, 1, 'at most one resolution per action');
  // The drawn extended foot: the measured tip 286.8 forward covers the floor
  // band of the existing ground sweep, 5..95 arena pixels.
  const hit = active[0]!.hit[0]!;
  assert.ok(Math.abs(hit.right - 286.8) <= 0.2, 'the zone follows the drawn foot');
  assert.ok(hit.bottom <= 40.7 && hit.top >= 89.9, 'the zone covers the contact height');
  assert.equal(hit.left, 55, 'the zone starts at the shared melee body edge');
  // The per-cel envelopes are the registered table, not a second copy.
  assert.equal(combatData.geometry.officerSweep.length, 2);
  for (const cel of sweep.cels) assert.deepEqual(cel.hurt, combatData.geometry.officerSweep[cel.pose]);
  // The production declaration: the semantic Lead Kick button and the sweep grant.
  assert.deepEqual(FIGHTERS.descriptor('officer').commands, ['light', 'heavy', 'leadKick', 'rearKick']);
  assert.deepEqual(FIGHTERS.descriptor('officer').grants, ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.deepEqual(fighterAttackGrants('officer'), ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);

  assert.ok(fighterTouchInputs('officer').includes('leadKick'), 'the Officer touch panel keeps the shared Lead Kick button');
  assert.ok(fighterTouchInputs('officer').includes('rearKick'), 'the separately granted rear kick prints its own panel button (#679)');
  const manifest = validateSpriteManifest(manifestJson);
  assert.deepEqual(manifest.officerSweep.map(entry => entry.anchorX), [466, 466]);
  for (const entry of manifest.officerSweep) assert.deepEqual({ width: entry.width, height: entry.height, anchorX: entry.anchorX, anchorY: entry.anchorY, scale: entry.scale },
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 });
});

test('the runtime assets are certified: two sources, lossless WebP, SHA-256 and the registered ledger', () => {
  type Record = {
    index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; rgba_matches_source: boolean; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/officer-sweep-integration/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [0, 1]);
  assert.deepEqual(records.map(record => record.id), ['officer-sweep-sweep-prepare', 'officer-sweep-sweep-contact']);
  const manifest = validateSpriteManifest(manifestJson);
  const sums = new Map(readFileSync(new URL('../../handoff/precinct-graphics/grounded-normals/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path.replace(/^\.\//, ''), hash];
    }));
  for (const record of records) {
    assert.equal(record.source_revision, '795199eb7bc21d71647e1e83cc6110f95dcfbafb');
    assert.equal(record.rgba_matches_source, true);
    assert.ok(record.sole_above_anchor >= 3 && record.sole_above_anchor <= 8, `${record.id} sits on the registered rear support`);
    const bytes = readFileSync(new URL(`../${record.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    assert.equal(record.source_sha256, sums.get(record.source.replace('handoff/precinct-graphics/grounded-normals/', '')),
      `${record.source} must match the pinned sums`);
    assert.deepEqual(manifest.officerSweep[record.index]!.anchorX, 466);
  }
});

test('Down + relative Back + Lead Kick starts the sweep in both facings, planted on the spot', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 340);
    const start = b.me.x, startFacing = b.me.facing;
    step(b, sweepPress(b.facing));
    assert.equal(b.me.action?.kind, 'officerSweep', `${seat}: ↓ + back + N starts the approved sweep`);
    assert.equal(b.me.crouch, true, `${seat}: the grounded route holds the crouch`);
    assert.equal(b.s.actionSeq, 1, `${seat}: one execution id`);
    const done = finish(b);
    const hits = done.events.filter(event => event.type === 'hit');
    assert.equal(hits.length, 1, `${seat}: the sweep resolves exactly one contact`);
    assert.equal(hits[0]!.attack, 'officerSweep');
    assert.equal(hits[0]!.power, 18);
    assert.equal(b.other.hp, 200 - 18, `${seat}: the grounded hit takes the existing sweep damage`);
    assert.equal(b.other.reaction, 'down', `${seat}: the ordinary sweep knockdown`);
    assert.ok(done.steps <= 60, `${seat}: the 300 ms sweep plus its own hitstop finishes on time (${done.steps} steps)`);
    assert.equal(b.me.x, start, `${seat}: the root stays planted`);
    assert.equal(b.me.facing, startFacing, `${seat}: no side swap`);
    b.round.dispose();
  }
});

test('the contact boundary follows the measured foot: just inside lands, just outside misses', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const inside = branch(seat, 348);
    step(inside, sweepPress(inside.facing));
    const landed = finish(inside);
    assert.equal(landed.events.filter(event => event.type === 'hit').length, 1, `${seat}: the foot reaches 348 px`);
    assert.equal(inside.other.reaction, 'down', `${seat}: the reach hit knocks down`);
    inside.round.dispose();

    const outside = branch(seat, 356);
    step(outside, sweepPress(outside.facing));
    const whiffed = finish(outside);
    assert.equal(whiffed.events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the foot stops before 356 px`);
    assert.equal(whiffed.events.filter(event => event.type === 'miss').length, 1, `${seat}: the ordinary whiff resolves once`);
    assert.equal(outside.other.hp, 200, `${seat}: a whiff deals no damage`);
    assert.equal(outside.other.reaction, null, `${seat}: a whiff never knocks down`);
    outside.round.dispose();
  }
});

test('the low guard blocks the sweep; a standing guard does not', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Held Down + block is the low guard the sweep must not pass.
    const low = branch(seat, 340);
    const lowGuard = low.facing === 1
      ? frame({ block: true, down: true })
      : frame({ block: true, down: true });
    step(low, sweepPress(low.facing), lowGuard);
    const blocked = finish(low, lowGuard);
    assert.equal(blocked.events.filter(event => event.type === 'block').length, 1, `${seat}: the low guard keeps the sweep out`);
    assert.equal(blocked.events.filter(event => event.type === 'hit').length, 0, `${seat}: a guarded sweep lands no contact`);
    assert.equal(low.other.hp, 200, `${seat}: the low guard keeps full health`);
    assert.equal(low.other.reaction, null, `${seat}: the guard never knocks down`);
    low.round.dispose();

    // A standing guard stops highs only: the low sweep knocks down through it.
    const stand = branch(seat, 340);
    const highGuard = frame({ block: true });
    step(stand, sweepPress(stand.facing), highGuard);
    const passed = finish(stand, highGuard);
    assert.equal(passed.events.filter(event => event.type === 'hit').length, 1, `${seat}: the standing guard cannot stop the low line`);
    assert.equal(stand.other.reaction, 'down', `${seat}: the standing guard still falls`);
    stand.round.dispose();
  }
});

test('the sibling routes stay distinct and the earlier Officer inputs keep their moves', () => {
  // A plain standing Lead Kick starts its own standing kick (#678): distinct
  // from both grounded crouching routes, which keep their Down modifiers.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 340);
    step(b, frame({}, [press('leadKick')]));
    assert.equal(b.me.action?.kind, 'officerLeadKick', `${seat}: a standing N starts the standing kick`);
    for (let i = 0; i < 60 && b.me.action; i++) step(b, idle());
    b.round.dispose();
  }
  // The plain Down + Lead Kick keeps its own crouch-kick route (#680): distinct
  // from the sweep, which keeps the specific Down + relative Back press even
  // now that both grounded kicks are granted.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 340);
    step(b, frame({ down: true }, [press('leadKick')]));
    assert.equal(b.me.action?.kind, 'officerCrouchKick', `${seat}: plain Down + N keeps the ordinary crouch kick`);
    assert.notEqual(b.me.action?.kind, 'officerSweep', `${seat}: the sweep needs the relative Back`);
    for (let i = 0; i < 60 && b.me.action; i++) step(b, idle());
    b.round.dispose();
  }
  // The separately granted rear kick answers its own button from the stance in
  // both facings (#679); a press held Down starts nothing and never resolves the
  // grounded sweep route (#688).
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 340);
    step(b, frame({ down: true }, [press('rearKick')]));
    assert.equal(b.me.action, null, `${seat}: the held crouch refuses the standing rear kick`);
    assert.notEqual(kindOf(b.me), 'officerSweep', `${seat}: the rear kick never resolves the sweep`);
    for (let i = 0; i < 20; i++) step(b, idle());
    step(b, frame({}, [press('rearKick')]));
    assert.equal(kindOf(b.me), 'officerRearKick', `${seat}: the standing press starts the rear kick`);
    b.round.dispose();
  }
});

test('the firearm chords, the dog chord, the baton and the lights keep their precedence', () => {
  // A Down + Back press is no chord: down clears the chord windows, so the sweep
  // route answers the kick without ever opening an aim.
  const plain = legacyMatch();
  plain.p1 = 'officer';
  const plainState = createFightState('street', false, plain, FIGHTERS);
  plainState.phase = 'fighting'; plainState.countdown = 0;
  const plainSession = new FightSession('street', false, plainState, undefined, undefined, FIGHTERS);
  plainSession.stepFrame(sweepPress(1));
  assert.equal(plainState.player.action?.kind, 'officerSweep', 'the sweep answers its own route');
  for (let i = 0; i < 60 && plainState.player.action; i++) plainSession.stepFrame(idle());
  plainSession.dispose();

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

  // Up + Heavy stays the dog chord; plain Heavy stays the baton; a plain Light
  // from the stance still starts the left punch.
  const dogMatch = legacyMatch();
  dogMatch.p1 = 'officer';
  const dogState = createFightState('street', false, dogMatch, FIGHTERS);
  dogState.phase = 'fighting'; dogState.countdown = 0;
  const dogSession = new FightSession('street', false, dogState, undefined, undefined, FIGHTERS);
  dogSession.stepFrame(frame({ up: true }, [press('heavy')]));
  assert.equal(dogState.player.action, null, 'the dog chord starts no melee');
  assert.equal(dogState.dogSummon.active.player?.phase, 'call', 'the dog call still owns the heavy press with up held');
  dogSession.dispose();

  const batonMatch = legacyMatch();
  batonMatch.p1 = 'officer';
  const batonState = createFightState('street', false, batonMatch, FIGHTERS);
  batonState.phase = 'fighting'; batonState.countdown = 0;
  const batonSession = new FightSession('street', false, batonState, undefined, undefined, FIGHTERS);
  batonSession.stepFrame(frame({}, [press('heavy')]));
  assert.equal(batonState.player.action?.kind, 'baton', 'plain Heavy keeps the baton');
  for (let i = 0; i < 80 && batonState.player.action; i++) batonSession.stepFrame(idle());
  batonSession.stepFrame(frame({}, [press('light')]));
  assert.equal(batonState.player.action?.kind, 'lightLeft', 'plain Light keeps the left punch');
  batonSession.dispose();
});

test('released versus held Down: the running sweep stays crouched, then returns to the chosen stance', () => {
  // Held Down: the sweep finishes crouched and the stance stays crouched.
  const held = branch('p1', 340);
  const heldDirs = frame({ down: true, left: true }, [press('leadKick')]);
  step(held, heldDirs);
  for (let i = 0; i < 8 && held.me.action; i++) step(held, frame({ down: true }));
  assert.ok(held.me.action, 'the sweep is still running');
  const heldEvents: FightEvent[] = [];
  for (let i = 0; i < 200 && held.me.action; i++) heldEvents.push(...step(held, frame({ down: true })));
  assert.equal(held.me.action, null, 'the held sweep completes');
  assert.equal(heldEvents.filter(event => event.type === 'hit').length, 1, 'the held Down sweep lands once');
  assert.equal(held.me.crouch, true, 'holding Down keeps the crouch after the sweep');
  held.round.dispose();

  // Released Down after the start: the sweep still runs to its crouched end,
  // and the next step stands the Officer back up.
  const released = branch('p1', 340);
  step(released, sweepPress(1));
  for (let i = 0; i < 8 && released.me.action; i++) step(released, idle());
  assert.ok(released.me.action, 'releasing Down does not cancel the running sweep');
  const releasedDone = finish(released);
  assert.equal(releasedDone.events.filter(event => event.type === 'hit').length, 1, 'the released sweep lands once');
  step(released, idle());
  assert.equal(released.me.crouch, false, 'the released Down stands the Officer back up');
  released.round.dispose();
});

test('a moment saved inside the sweep restores the same knockdown and lands it once', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + 340; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(sweepPress(1));
  for (let i = 0; i < 8; i++) session.stepFrame(idle());
  assert.equal(state.player.action?.kind, 'officerSweep', 'the saved moment sits inside the sweep');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'officerSweep', 'the file carries the live sweep');
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  let hits = 0;
  for (let i = 0; i < 120; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored sweep lands exactly once');
  assert.equal(restored.worker.hp, 200 - 18, 'the restored contact keeps the existing sweep damage');
  assert.equal(restored.worker.reaction, 'down', 'the restored contact keeps the knockdown');
  session.dispose();
});

test('the sweep integration moves the rules identity', () => {
  assert.equal(RULES_IDENTITY_VERSION, 61, 'the current rules identity version is pinned');
});
