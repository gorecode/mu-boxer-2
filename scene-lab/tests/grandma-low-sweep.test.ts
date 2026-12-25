import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, combatData, GRANDMA_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { registeredClipPose, GRANDMA_POSE_REGISTRATION } from '../src/fight/pose-registration.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { Fight, Fighter, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { GRANDMA_SCALE, scaleBox, scaleBoxes, scaleGrandmaDistance } from '../src/fight/grandma-scale.ts';

/**
 * Grandma's crouching sweep «В хвост» (#1035): the registered two-cel clip
 * answers the held Down + Rear Kick press through the shared crouched route.
 * The contract this file pins: the preparation and the recovery stay
 * inactive, the one contact cel owns the measured low sweep zone for exactly
 * its active window, the declared whole-body advance carries the root
 * forward by the pinned distance inside the arena walls, the low band
 * resolves against the crouching guard while a standing guard takes the
 * clean hit, the clean grounded hit takes the ordinary knockdown, a whiff or
 * a blocked contact preserves position and leaves the punish window, the
 * rise spends no hand-alternation slot, the crouch carries the whole clip
 * and the stance follows the live input again only after the move ends, and
 * a fresh round carries neither the action nor a duplicate damage event.
 * The plain standing Rear Kick keeps the boot; the guard and the air refuse
 * the crouched press before the buffer. The named CPU proof (#1026) and the
 * public release (#1020) stay their own tasks.
 */
const dt = 1 / 120;
const neutral = (): ReturnType<typeof directionFrame> => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof directionFrame>> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const downSweep = (): FightInput => frame({ down: true }, [press('rearKick')]);
const standSweep = (): FightInput => frame({}, [press('rearKick')]);

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string; rgba_matches_source: boolean; bbox: number[];
  transparent: number; sole_above_anchor: number; crown: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale: number;
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  pose_bounds: { facingRight: { front: number; back: number; top: number; bottom: number }; facingLeft: { front: number; back: number; top: number; bottom: number } };
  contact?: { left: number; bottom: number; right: number; top: number; sourcePoint: number[] };
}

const records = (JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-low-sweep-v1/runtime-assets.json', import.meta.url), 'utf8')) as (LedgerRecord | { key: 'previewStaging' })[])
  .filter((entry): entry is LedgerRecord => entry.key === 'grandmaLowSweep');
const sums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { anchor: number[]; scale: number; file: string; contact?: number[]; stanceReference: string }>;
};
const manifest = combatData.geometry.grandmaLowSweep;
const move = moves.grandmaLowSweep;

const record = (pose: string): LedgerRecord => records.find(entry => entry.pose === pose)!;

interface Round {
  round: PvPRound;
  s: Fight;
  me: Fighter;
  other: Fighter;
  seat: 'p1' | 'p2';
}

function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return s;
}

/** A two-human round with Grandma on the named seat and the Boxer opposite at `gap`. */
function branch(seat: 'p1' | 'p2', gap = 170): Round {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'grandma', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'grandma', p2Controller: 'human' });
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

function step(b: Round, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

/** Steps idles until the target's reaction, hurt and stun all clear. */
function settle(b: Round): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 400 && (b.other.reaction !== null || b.other.hurt > 0 || b.other.stun > 0 || b.me.action !== null); i++) {
    events.push(...step(b, idleFightInput()));
  }
  return events;
}

/** Steps the move to its end on idle samples and returns every event it produced. */
function playOut(b: Round, first: FightEvent[] = [], other: FightInput = idleFightInput()): FightEvent[] {
  const events = [...first];
  for (let i = 0; i < 120 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  return events;
}

test('the sweep joins the catalog once, granted to Grandma on the shared crouched route, outside every recipe', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaLowSweep'), true, 'the sweep is a catalog attack');
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'],
    'the staged kit names the three palms, the scuff, the boot, the nudge and the three crouching attacks');
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'],    'Grandma owns the three palms, the scuff, the boot, the nudge and the three crouching attacks');
  assert.deepEqual(FIGHTERS.descriptor('grandma').commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared buttons keep the boot Rear Kick; the sweep rides Rear Kick');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaLowSweep')),
    false, 'the sweep joins no recipe');
  assert.deepEqual(meleeRoute('grandmaLowSweep'), { stance: 'crouched', entry: 'standalone', transition: 'hold' },
    'the sweep is one standalone crouched route that holds its stance');
  assert.equal('slide' in combatData.moves.grandmaLowSweep, false, 'no slide travel is declared');
  assert.equal(RULES_IDENTITY_VERSION, 167, 'the crouching-sweep catalog moves the rules identity');
});

test('the two runtime cels match the pinned handoff sources, checksums, registration and lossless ledger', () => {
  assert.deepEqual(records.map(entry => entry.index), [0, 1]);
  assert.deepEqual(records.map(entry => entry.id), ['grandma-low-sweep-low-kick-open', 'grandma-low-sweep-low-sweep']);
  for (const entry of records) {
    const name = entry.pose;
    const pinned = registration.frames[name]!;
    assert.equal(entry.key, 'grandmaLowSweep');
    assert.equal(entry.source_revision, 'bc6fa9cd40412de6399416dc78620cad6d9c4939');
    assert.equal(entry.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${name}: the pinned source`);
    assert.equal(entry.source_sha256, sums.get(`poses/${name}.png`), `${name}: the handoff checksum`);
    assert.equal(pinned.stanceReference, 'crouch', `${name}: the kit stance reference`);
    assert.deepEqual(entry.contact === undefined ? undefined : entry.contact!.sourcePoint, pinned.contact, `${name}: the pinned contact point`);
    assert.equal(entry.registration.scale, pinned.scale, `${name}: the pinned kit scale rides unchanged`);
    assert.deepEqual(entry.registration.anchorX, pinned.anchor[0], `${name}: the pinned anchor x`);
    assert.deepEqual(entry.registration.anchorY, pinned.anchor[1], `${name}: the pinned anchor y`);
    const bytes = readFileSync(new URL(`../../${entry.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256);
    assert.deepEqual(manifest[entry.index], scaleBoxes(entry.hurt), `${name}: the calibrated geometry table carries the scaled measured envelope`);
    assert.equal(Math.abs(entry.sole_above_anchor) <= 8, true, `${name}: the anchor keeps the boots on the kit ground line`);
  }
  // The contact cel carries the one measured sweep zone; the preparation stays zone-free.
  const contact = record('low-sweep').contact!;
  assert.deepEqual(move.cels[1]!.hit, [scaleBox({ left: contact.left, bottom: contact.bottom, right: contact.right, top: contact.top })]);
  assert.equal(move.cels[0]!.hit.length, 0, 'the low-kick-open preparation carries no zone');
  assert.equal(move.cels[2]!.hit.length, 0, 'the recoil holds no second zone');
  assert.equal(move.cels[3]!.hit.length, 0, 'the return carries no zone');
  for (const cel of move.cels) {
    assert.deepEqual(cel.hurt, manifest[cel.pose], `pose ${cel.pose} carries its own measured envelope`);
  }
});

test('the clip plays the preview rhythm: one preparation, one active contact, a recoil and the return', () => {
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 1, 0], 'the contact drawing holds through the recoil, the return redraws the preparation');
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.14, 0.09, 0.10, 0.14], 'the pinned preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.14);
  assert.equal(move.active, 0.09);
  assert.equal(move.damage, 18, 'the sweep class keeps the ordinary low damage');
  assert.equal(move.level, 'low', 'the broader grounded low');
  assert.equal(move.push, 65);
  assert.equal(move.hitstun, 0.65);
  assert.deepEqual(move.stop, [0.055, 0.085]);
  assert.equal(move.reaction, 'down', 'a clean grounded hit takes the ordinary knockdown');
  assert.equal(move.lift, 0);
  assert.deepEqual(move.advance, [24, 24, 24, 24].map(scaleGrandmaDistance), 'the calibrated whole-body advance rides the registration');
  assert.ok(Math.abs(move.recovery - 0.24) < 1e-9, `the recoil and return sum to the pinned recovery (${move.recovery})`);
  // The strike exists exactly inside the active window; the preparation, the landing and every recovery step strike nothing.
  assert.equal(strikeAt('grandmaLowSweep', 0), -1);
  assert.equal(strikeAt('grandmaLowSweep', move.windup - dt), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('grandmaLowSweep', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('grandmaLowSweep', move.windup + move.active - dt), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('grandmaLowSweep', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('grandmaLowSweep', move.windup + move.active + move.recovery - dt), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('grandmaLowSweep', time).cel;
  assert.equal(cel(0).pose, 0, 'the preparation draws the low-kick-open');
  assert.equal(cel(move.windup).pose, 1, 'the contact draws the sweep');
  assert.equal(cel(move.windup + move.active).pose, 1, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.10).pose, 0, 'the return redraws the low-kick-open');
});

test('the sweep zone stays a short grounded low, forward of the root and inside the low band', () => {
  const zone = move.cels[1]!.hit[0]!;
  assert.ok(zone.right > 60 * GRANDMA_SCALE, `the sweep reaches forward of the root (${zone.right})`);
  assert.ok(zone.right < 120 * GRANDMA_SCALE, `the sweep stays a short grounded poke (${zone.right})`);
  assert.ok(zone.left > 0, 'the zone stays in front of the root');
  assert.ok(zone.top <= 83.7 * GRANDMA_SCALE, `the zone stays inside the low band (${zone.top})`);
  assert.ok(zone.bottom >= 0, `the zone rides on the floor band (${zone.bottom})`);
  for (const entry of records) {
    assert.ok(entry.crown < 339.2, `${entry.pose}: every phase keeps the crouched silhouette below the standing idle crown (${entry.crown})`);
    assert.ok(entry.pose_bounds.facingRight.back > 60, `${entry.pose}: the coat keeps its back extent, the root stays planted`);
  }
});

test('the held Down + Rear Kick press starts the sweep on both seats, and the window is the contract', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const events = step(b, downSweep());
    assert.equal(b.me.action?.kind, 'grandmaLowSweep', `${seat}: the Down + Rear Kick press starts the sweep`);
    assert.equal(b.me.action?.time, 0, `${seat}: the action starts at its first step`);
    assert.equal(b.me.crouch, true, `${seat}: the sweep plays inside the held crouch`);
    // The whole clip plays inside the held crouch.
    const hold = frame({ down: true });
    for (let i = 0; i < 120 && b.me.action !== null; i++) {
      events.push(...step(b, hold));
      assert.equal(b.me.crouch, true, `${seat}: the held crouch carries every phase`);
      assert.equal(b.me.y, 0, `${seat}: the sweep never leaves the floor`);
    }
    const hits = events.filter(event => event.type === 'hit' && event.attack === 'grandmaLowSweep').length;
    assert.equal(hits, 1, `${seat}: exactly one contact per execution`);
    assert.equal(events.find(event => event.type === 'hit' && event.attack === 'grandmaLowSweep')!.power, 18, `${seat}: the sweep keeps its low damage`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 18, `${seat}: the damage applies once`);
    assert.equal(b.me.action, null, `${seat}: the move completes into the held crouch`);
    assert.equal(b.me.crouch, true, `${seat}: the held Down keeps the stance after the move`);
    b.round.dispose();
  }
});

test('the standing-vs-crouch precedence hands the Down press to the sweep and keeps the boot neutral', () => {
  const b = branch('p1', 170);
  // The plain neutral standing Rear Kick press starts the standing boot.
  const standing = step(b, standSweep());
  assert.equal(b.me.action?.kind, 'grandmaBoot', 'the standing press keeps the boot');
  playOut(b, standing);
  assert.equal(b.me.action, null, 'the completed boot leaves no action');
  b.round.dispose();
  // The same button under the held crouch starts the sweep instead: a fresh
  // branch keeps the pressed-seat read out of the completed boot's narrowed
  // action.
  const rise = branch('p1', 170);
  step(rise, downSweep());
  assert.equal(rise.me.action?.kind, 'grandmaLowSweep', 'the held crouch hands the Rear Kick press to the sweep');
  rise.round.dispose();
});

test('the guard and the air refuse the crouched press before the buffer', () => {
  const b = branch('p1', 170);
  // A press under the held guard answers nothing at all.
  step(b, frame({ block: true, down: true }, [press('rearKick')]));
  assert.equal(b.me.action, null, 'a press under the held guard answers nothing');
  assert.equal(b.s.buffered ?? null, null, 'the refused press buffers nothing');
  b.round.dispose();

  const airborneState = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  airborneState.phase = 'fighting'; airborneState.countdown = 0;
  airborneState.player.y = 200;
  const air = new FightSession('street', false, airborneState, undefined, undefined, FIGHTERS);
  air.stepFrame(downSweep());
  assert.equal(air.state.player.action, null, 'an airborne press starts nothing');
  air.dispose();
});

test('the crouching guard holds the low sweep without a knockdown; the standing guard takes the clean hit down', () => {
  const crouched = branch('p1');
  const lowGuard = frame({ block: true, down: true });
  step(crouched, downSweep(), lowGuard);
  const lowEvents = playOut(crouched, [], lowGuard);
  assert.equal(lowEvents.filter(event => event.type === 'block' && event.attack === 'grandmaLowSweep').length, 1,
    'the held crouching guard holds the low sweep');
  assert.equal(lowEvents.filter(event => event.type === 'hit').length, 0, 'the low guard takes no hit');
  assert.equal(crouched.other.reaction, null, 'the blocked contact takes no knockdown');
  assert.equal(crouched.other.hp, combatData.fighters.player.hp, 'a blocked sweep scores no damage');
  crouched.round.dispose();

  const standing = branch('p1');
  const standGuard = frame({ block: true });
  step(standing, downSweep(), standGuard);
  const standEvents = playOut(standing, [], standGuard);
  assert.equal(standEvents.filter(event => event.type === 'hit' && event.attack === 'grandmaLowSweep').length, 1,
    'the standing guard cannot hold the low sweep');
  assert.equal(standing.other.reaction, 'down', 'the clean grounded hit takes the ordinary knockdown');
  assert.equal(standing.other.hp, combatData.fighters.player.hp - 18, 'the clean hit applies its damage');
  standing.round.dispose();
});

test('a far press whiffs without a knockdown and preserves both positions', () => {
  const far = branch('p1', 420);
  const start = far.me.x, otherStart = far.other.x;
  const whiff = playOut(far, step(far, downSweep()));
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the sweep cannot reach the far target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.other.reaction, null, 'the whiff takes no knockdown');
  assert.equal(far.other.hp, combatData.fighters.player.hp, 'the whiff scores nothing');
  assert.equal(far.other.x, otherStart, 'the far target keeps its position');
  assert.ok(Math.abs(far.me.x - start - scaleGrandmaDistance(24)) < 1.5, `the advance still carried the committed body (${(far.me.x - start).toFixed(2)})`);
  far.round.dispose();
});

test('the declared advance carries the root forward by the pinned distance in both facings and spends no hand slot', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const start = b.me.x;
    const hand = () => (b.s as unknown as { lightHand: 'jab' | 'cross' }).lightHand;
    const handBefore = hand();
    const events = playOut(b, step(b, downSweep()));
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: the sweep lands`);
    events.push(...settle(b));
    assert.equal(b.me.action, null, `${seat}: the move completes`);
    const carried = (b.me.x - start) * (seat === 'p1' ? 1 : -1);
    assert.ok(Math.abs(carried - scaleGrandmaDistance(24)) < 1.5, `${seat}: the whole body advances the pinned distance (${carried.toFixed(2)})`);
    assert.ok(carried > 0, `${seat}: the advance never runs backwards`);
    assert.equal(hand(), handBefore, `${seat}: the sweep never advances the shared hand alternation`);
    assert.ok(Math.abs(b.me.y) === 0, `${seat}: the sweep stays grounded`);
    b.round.dispose();
  }
});

test('the advance clamps inside both arena walls', () => {
  for (const [label, x, facing] of [['left wall', combatData.arena.minX + 2, -1], ['right wall', combatData.arena.maxX - 2, 1]] as const) {
    const b = branch('p1');
    b.me.x = x; b.me.facing = facing;
    b.other.x = x + facing * 170; b.other.facing = -facing as -1 | 1;
    const events = playOut(b, step(b, downSweep()));
    events.push(...settle(b));
    assert.ok(b.me.x >= combatData.arena.minX && b.me.x <= combatData.arena.maxX,
      `${label}: the root stays inside the arena (${b.me.x})`);
    assert.ok(b.me.x !== x, `${label}: the sweep still tried its advance against the wall`);
    b.round.dispose();
  }
});

test('releasing Down during the recovery finishes the move, and the stance follows the input after it', () => {
  const b = branch('p1');
  step(b, downSweep());
  assert.equal(b.me.action?.kind, 'grandmaLowSweep', 'the sweep starts');
  // Ride past the active window with Down held, hitstop included, then release inside the recovery.
  const hold: FightInput = frame({ down: true });
  let landed = 0;
  for (let i = 0; i < 120 && b.me.action !== null && b.me.action.time < move.windup + move.active; i++) {
    landed += step(b, hold).filter(event => event.type === 'hit' && event.attack === 'grandmaLowSweep').length;
  }
  if (b.me.action !== null) assert.ok(b.me.action.time >= move.windup + move.active, 'the hold reaches the recovery');
  assert.equal(b.me.crouch, true, 'the held crouch carries the whole clip');
  playOut(b, step(b, frame({}, [])));
  assert.equal(b.me.action, null, 'the release never interrupts the committed recovery');
  assert.equal(landed, 1, 'the sweep still landed its one contact');
  assert.equal(b.me.crouch, false, 'with Down released the stance leaves the crouch after the move');
  b.round.dispose();
});

test('a held Rear Kick across the recovery never starts a second sweep', () => {
  const b = branch('p1');
  step(b, downSweep());
  assert.equal(b.me.action?.kind, 'grandmaLowSweep', 'the sweep starts');
  const held: FightInput = frame({ down: true }, [press('rearKick')]);
  const during = playOut(b, step(b, held), frame({ down: true }));
  assert.equal(during.filter(event => event.type === 'hit').length, 1, 'the first execution lands once');
  assert.equal(b.me.action, null, 'no second execution follows the held button');
  b.round.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1');
  const first = playOut(b, step(b, downSweep()));
  assert.equal(first.filter(event => event.type === 'hit').length, 1, 'the first round lands the sweep once');
  assert.equal(b.other.hp, combatData.fighters.player.hp - 18, 'the sweep applied its one damage');
  b.round.dispose();
  // The practice retry rebuilds the round: the same press plays the same single contact, nothing stale.
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  const events = playOut(retry, step(retry, downSweep()));
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'grandmaLowSweep').length, 1,
    'the retry lands the sweep exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 18, 'the retry scores the same single damage');
  retry.round.dispose();
});

test('the registration binds both clip poses to their own set drawings and measured envelopes', () => {
  for (const pose of [0, 1]) {
    const binding = registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaLowSweep', pose);
    assert.equal(binding.set, 'grandmaLowSweep');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'grandmaLowSweep', entry: pose });
  }
  assert.throws(() => registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaLowSweep', 2), /outside its registered/,
    'the two-cel clip draws no pose beyond its own set');
});
