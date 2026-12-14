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
import { AbilityGate } from '../src/fight/abilities.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { actorSprite } from '../src/fight/boxer-animation.ts';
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
/** The standing Lead Kick press (#678): no modifier, plain button from the stance. */
const kickPress = (): FightInput => frame({}, [press('leadKick')]);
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
function branch(seat: 'p1' | 'p2', gap = 270): Branch {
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
function finish(b: Branch, other: FightInput = idle()): { events: FightEvent[]; steps: number } {
  const events: FightEvent[] = [];
  let steps = 0;
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    events.push(...step(b, idle(), other));
    steps = i + 1;
  }
  assert.equal(b.me.action, null, 'the kick completes');
  return { events, steps };
}

test('the standing kick is one approved two-cel clip, one mid contact, and the production declaration', () => {
  assert.ok(ATTACK_IDS.includes('officerLeadKick'));
  assert.ok(OFFICER_ATTACK_IDS.includes('officerLeadKick'));
  const kick = moves.officerLeadKick;
  assert.deepEqual(kick.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.08, 0], ['active', 0.09, 1], ['recovery', 0.06, 0],
  ], 'the kick plays the approved prepare 80 ms, contact 90 ms and the prepare retract 60 ms');
  assert.ok(Math.abs(kick.windup - 0.08) < 1e-9 && Math.abs(kick.active - 0.09) < 1e-9 && Math.abs(kick.recovery - 0.06) < 1e-9);
  // The corresponding existing ground move stays the tuning baseline: the Boxer
  // lead kick's one mid contact, the heavy reaction, no lift.
  assert.equal(kick.damage, 15);
  assert.equal(kick.level, 'mid');
  assert.equal(kick.push, 45);
  assert.equal(kick.hitstun, 0.34);
  assert.deepEqual(kick.stop, [0.045, 0.07]);
  assert.equal(kick.reaction, 'heavy');
  assert.equal(kick.lift, 0);
  assert.equal('advance' in kick, false, 'the registered rear support keeps the root planted');
  for (const cel of kick.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'only the contact carries a zone');
  const active = kick.cels.filter(cel => cel.phase === 'active');
  assert.equal(active.length, 1, 'exactly one active window');
  assert.equal(active[0]!.hit.length, 1, 'at most one resolution per action');
  // The drawn extended boot: the measured tip 214 forward covers the drawn
  // mid band, 260..360.6 arena pixels.
  const hit = active[0]!.hit[0]!;
  assert.ok(Math.abs(hit.right - 214.0) <= 0.2, 'the zone follows the drawn boot');
  assert.ok(hit.bottom <= 260 && hit.top >= 360.6, 'the zone covers the contact height');
  assert.equal(hit.left, 55, 'the zone starts at the shared melee body edge');
  // The per-cel envelopes are the registered table, not a second copy.
  assert.equal(combatData.geometry.officerLeadKick.length, 2);
  for (const cel of kick.cels) assert.deepEqual(cel.hurt, combatData.geometry.officerLeadKick[cel.pose]);
  // The production declaration: the semantic Lead Kick button and the kick grant.
  assert.deepEqual(FIGHTERS.descriptor('officer').commands, ['light', 'heavy', 'leadKick', 'rearKick']);
  assert.deepEqual(FIGHTERS.descriptor('officer').grants, ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.deepEqual(fighterAttackGrants('officer'), ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch']);
  assert.ok(fighterTouchInputs('officer').includes('leadKick'), 'the Officer touch panel keeps the shared Lead Kick button');
  assert.ok(fighterTouchInputs('officer').includes('rearKick'), 'the declared Rear Kick button is on the Officer panel for its own kick (#679)');
  const manifest = validateSpriteManifest(manifestJson);
  assert.deepEqual(manifest.officerLeadKick.map(entry => entry.anchorX), [466, 466]);
  for (const entry of manifest.officerLeadKick) assert.deepEqual({ width: entry.width, height: entry.height, anchorX: entry.anchorX, anchorY: entry.anchorY, scale: entry.scale },
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 });
});

test('the runtime assets are certified: two sources, lossless WebP, SHA-256 and the registered ledger', () => {
  type Record = {
    index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; rgba_matches_source: boolean; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/officer-lead-kick-integration/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [0, 1]);
  assert.deepEqual(records.map(record => record.id), ['officer-lead-kick-lead-kick-prepare', 'officer-lead-kick-lead-kick-contact']);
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
    assert.deepEqual(manifest.officerLeadKick[record.index]!.anchorX, 466);
  }
});

test('the plain standing Lead Kick starts the kick in both facings, planted on the spot', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 270);
    const start = b.me.x, startFacing = b.me.facing;
    step(b, kickPress());
    assert.equal(b.me.action?.kind, 'officerLeadKick', `${seat}: a standing N starts the approved kick`);
    assert.equal(b.me.crouch, false, `${seat}: the standing kick never crouches`);
    assert.equal(b.s.actionSeq, 1, `${seat}: one execution id`);
    const done = finish(b);
    const hits = done.events.filter(event => event.type === 'hit');
    assert.equal(hits.length, 1, `${seat}: the kick resolves exactly one contact`);
    assert.equal(hits[0]!.attack, 'officerLeadKick');
    assert.equal(hits[0]!.power, 15);
    assert.equal(b.other.hp, 200 - 15, `${seat}: the clean hit takes the shared lead-kick damage`);
    assert.equal(b.other.reaction, 'heavy', `${seat}: the ordinary heavy reaction, no knockdown`);
    assert.ok(done.steps <= 60, `${seat}: the 230 ms kick plus its own hitstop finishes on time (${done.steps} steps)`);
    assert.equal(b.me.x, start, `${seat}: the root stays planted`);
    assert.equal(b.me.facing, startFacing, `${seat}: no side swap`);
    b.round.dispose();
  }
});

test('the contact boundary follows the measured boot: just inside lands, just outside misses', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const inside = branch(seat, 279);
    step(inside, kickPress());
    const landed = finish(inside);
    assert.equal(landed.events.filter(event => event.type === 'hit').length, 1, `${seat}: the boot reaches 279 px`);
    assert.equal(inside.other.hp, 200 - 15, `${seat}: the tip-range hit keeps the full damage`);
    inside.round.dispose();

    const outside = branch(seat, 280);
    step(outside, kickPress());
    const whiffed = finish(outside);
    assert.equal(whiffed.events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the boot stops before 280 px`);
    assert.equal(whiffed.events.filter(event => event.type === 'miss').length, 1, `${seat}: the ordinary whiff resolves once`);
    assert.equal(outside.other.hp, 200, `${seat}: a whiff deals no damage`);
    assert.equal(outside.other.reaction, null, `${seat}: a whiff never knocks down`);
    outside.round.dispose();
  }
});

test('a mid block holds the kick out; the clean hit and the whiff keep their own outcomes', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Held block is the standing guard a mid kick must not pass.
    const mid = branch(seat, 270);
    const highGuard = frame({ block: true });
    step(mid, kickPress(), highGuard);
    const blocked = finish(mid, highGuard);
    assert.equal(blocked.events.filter(event => event.type === 'block').length, 1, `${seat}: the standing guard keeps the kick out`);
    assert.equal(blocked.events.filter(event => event.type === 'hit').length, 0, `${seat}: a guarded kick lands no contact`);
    assert.equal(mid.other.hp, 200, `${seat}: the guard keeps full health`);
    assert.equal(mid.other.reaction, null, `${seat}: the guard never knocks down`);
    mid.round.dispose();

    // The low guard holds the same mid line.
    const low = branch(seat, 270);
    const lowGuard = frame({ block: true, down: true });
    step(low, kickPress(), lowGuard);
    const held = finish(low, lowGuard);
    assert.equal(held.events.filter(event => event.type === 'block').length, 1, `${seat}: the low guard keeps the kick out`);
    assert.equal(low.other.hp, 200, `${seat}: the low guard keeps full health`);
    low.round.dispose();
  }
});

test('the crouching command and the wrong buttons never trigger the standing kick', () => {
  // Held Down turns the same press into the crouch kick route (#680), and
  // Down + relative Back keeps the sweep (#681); neither is the standing kick.
  for (const seat of ['p1', 'p2'] as const) {
    const down = branch(seat, 270);
    step(down, frame({ down: true }, [press('leadKick')]));
    assert.equal(down.me.action?.kind, 'officerCrouchKick', `${seat}: Down + N keeps the crouch kick`);
    assert.notEqual(down.me.action?.kind, 'officerLeadKick', `${seat}: the crouch press never starts the standing kick`);
    for (let i = 0; i < 80 && down.me.action; i++) step(down, idle());
    down.round.dispose();

    const back = branch(seat, 270);
    step(back, frame(back.facing === 1 ? { down: true, left: true } : { down: true, right: true }, [press('leadKick')]));
    assert.equal(back.me.action?.kind, 'officerSweep', `${seat}: Down + Back + N keeps the sweep`);
    assert.notEqual(back.me.action?.kind, 'officerLeadKick', `${seat}: the sweep press never starts the standing kick`);
    for (let i = 0; i < 80 && back.me.action; i++) step(back, idle());
    back.round.dispose();

    // The rear kick owns its own Rear Kick button (#679); Light and Heavy keep their own moves.
    const wrong = branch(seat, 270);
    step(wrong, frame({}, [press('rearKick')]));
    const rear = wrong.me.action as { kind: string } | null;
    assert.equal(rear?.kind, 'officerRearKick', `${seat}: M starts its own rear kick, never the front kick`);
    for (let i = 0; i < 80 && wrong.me.action; i++) step(wrong, idle());
    step(wrong, frame({}, [press('light')]));
    const left = wrong.me.action as { kind: string } | null;
    assert.equal(left?.kind, 'lightLeft', `${seat}: plain Light keeps the left punch`);
    for (let i = 0; i < 80 && wrong.me.action; i++) step(wrong, idle());
    step(wrong, frame({}, [press('heavy')]));
    const baton = wrong.me.action as { kind: string } | null;
    assert.equal(baton?.kind, 'baton', `${seat}: plain Heavy keeps the baton`);
    wrong.round.dispose();
  }
});

test('the gate refuses the standing kick out of a held crouch', () => {
  const gate = new AbilityGate();
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.crouch = true;
  assert.equal(gate.declares('officer', 'officerLeadKick'), true, 'the Officer declares the standing kick');
  assert.equal(gate.eligible(state, 'p1', 'officerLeadKick'), false, 'a held crouch is not a standing stance');
  assert.equal(gate.allows(state, 'p1', 'officerLeadKick'), false, 'the crouched seat cannot start the standing kick');
  state.player.crouch = false;
  assert.equal(gate.allows(state, 'p1', 'officerLeadKick'), true, 'the stance restores the standing kick');
});

test('hitstop holds the contact drawing and the kick finishes back in the stance', () => {
  const b = branch('p1', 270);
  step(b, kickPress());
  let contactTime = -1, hits = 0;
  for (let i = 0; i < 40 && contactTime < 0; i++) {
    const events = step(b, idle());
    hits += events.filter(event => event.type === 'hit').length;
    if (events.some(event => event.type === 'hit')) contactTime = b.me.action!.time;
  }
  assert.ok(contactTime > 0, 'the contact happens inside the active cel');
  const sprite = actorSprite(b.me, false, 'officer', b.s.time);
  assert.equal(sprite.category, 'officerLeadKick', 'the contact drawing comes from the registered set');
  assert.equal(sprite.index, 1, 'the active cel is the contact drawing');
  const before = b.me.action!.time;
  for (let i = 0; i < 3; i++) step(b, idle());
  assert.equal(b.me.action!.time, before, 'the hitstop holds the action clock on the contact pose');
  assert.equal(actorSprite(b.me, false, 'officer', b.s.time).index, 1, 'the hitstop keeps the contact drawing');
  finish(b);
  assert.equal(hits, 1, 'the kick lands exactly once');
  assert.equal(b.other.hp, 200 - 15, 'the held contact keeps the shared lead-kick damage');
  assert.equal(b.me.crouch, false, 'the kick returns to the stance');
  assert.equal(b.me.x, 430, 'the kick never moved the root');
  b.round.dispose();
});

test('a moment saved inside the kick restores the same action and lands once', () => {
  const state = createFightState('street', true, { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + 270; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(kickPress());
  for (let i = 0; i < 4; i++) session.stepFrame(idle());
  assert.equal(state.player.action?.kind, 'officerLeadKick', 'the saved moment sits inside the kick windup');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'officerLeadKick', 'the file carries the live kick');
  const restored = restoreTrainingSnapshot(snapshot, FIGHTERS);
  let hits = 0;
  for (let i = 0; i < 120; i++) {
    stepFight(restored, idleInput(), dt);
    hits += (restored.events as FightEvent[]).filter(event => event.type === 'hit').length;
    if (restored.player.action === null && i > 0) break;
  }
  assert.equal(hits, 1, 'the restored kick lands exactly once');
  assert.equal(restored.worker.hp, 200 - 15, 'the restored contact keeps the shared lead-kick damage');
  assert.equal(restored.worker.reaction, 'heavy', 'the restored contact keeps the heavy reaction');
  session.dispose();
});

test('the firearm chords, the dog chord and the granted melee buttons keep their precedence beside the kick', () => {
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

  // Up + Heavy stays the dog chord; plain Heavy the baton; a plain Light from
  // the stance still starts the left punch.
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
  for (let i = 0; i < 80 && batonState.player.action; i++) batonSession.stepFrame(idle());
  batonSession.stepFrame(kickPress());
  assert.equal(batonState.player.action?.kind, 'officerLeadKick', 'the plain Lead Kick starts its own kick beside the other buttons');
  batonSession.dispose();
});

test('the lead kick integration moves the rules identity', () => {
  assert.equal(RULES_IDENTITY_VERSION, 62, 'the current rules identity version is pinned');
});
