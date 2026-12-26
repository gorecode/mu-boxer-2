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
import { GRANDMA_SCALE, scaleBox, scaleBoxes } from '../src/fight/grandma-scale.ts';

/**
 * Grandma's crouching heavy palm «Кто последний?» (#1033): the registered
 * two-cel clip answers the held Down + Heavy press through the shared
 * crouched route. The contract this file pins: the preparation and the
 * recovery stay inactive, the one contact cel owns the measured raised-palm
 * mid zone for exactly its active window, the mid resolves against any held
 * guard, a whiff leaves the ordinary recovery, the root stays planted with
 * both boots as the floor support, the move is grounded and never launches
 * its target, the rise spends no hand-alternation slot, the crouch carries
 * the whole clip and the stance follows the live input again only after the
 * move ends, and a fresh round carries neither the action nor a duplicate
 * damage event. The plain standing Heavy keeps the double palm; the guard
 * and the air refuse the crouched press before the buffer. The named CPU
 * proof (#1026) and the public release (#1020) stay their own tasks.
 */
const dt = 1 / 120;
const neutral = (): ReturnType<typeof directionFrame> => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof directionFrame>> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const downHeavy = (): FightInput => frame({ down: true }, [press('heavy')]);
const standHeavy = (): FightInput => frame({}, [press('heavy')]);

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

const records = (JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-low-rise-v1/runtime-assets.json', import.meta.url), 'utf8')) as (LedgerRecord | { key: 'previewStaging' })[])
  .filter((entry): entry is LedgerRecord => entry.key === 'grandmaLowRise');
const sums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { anchor: number[]; scale: number; file: string; contact?: number[]; stanceReference: string }>;
};
const manifest = combatData.geometry.grandmaLowRise;
const move = moves.grandmaLowRise;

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
function branch(seat: 'p1' | 'p2', gap = 220): Round {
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
  for (let i = 0; i < 300 && (b.other.reaction !== null || b.other.hurt > 0 || b.other.stun > 0 || b.me.action !== null); i++) {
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

test('the rise joins the catalog once, granted to Grandma on the shared crouched route, outside every recipe', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaLowRise'), true, 'the rise is a catalog attack');
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'],
    'the staged kit names the three palms, the scuff, the boot and both crouching palms');
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'],    'Grandma owns the three palms, the scuff, the boot and both crouching palms');
  assert.deepEqual(FIGHTERS.descriptor('grandma').commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared buttons keep the boot Rear Kick; the rise rides Heavy');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaLowRise')),
    false, 'the rise joins no recipe');
  assert.deepEqual(meleeRoute('grandmaLowRise'), { stance: 'crouched', entry: 'standalone', transition: 'hold' },
    'the rise is one standalone crouched route that holds its stance');
  assert.equal('advance' in combatData.moves.grandmaLowRise, false, 'no step advance is declared');
  assert.equal('slide' in combatData.moves.grandmaLowRise, false, 'no slide travel is declared');
  assert.equal(RULES_IDENTITY_VERSION, 177, 'the crouching-heavy catalog moves the rules identity');
});

test('the two runtime cels match the pinned handoff sources, checksums, registration and lossless ledger', () => {
  assert.deepEqual(records.map(entry => entry.index), [0, 1]);
  assert.deepEqual(records.map(entry => entry.id), ['grandma-low-rise-low-open', 'grandma-low-rise-low-rise']);
  for (const entry of records) {
    const name = entry.pose;
    const pinned = registration.frames[name]!;
    assert.equal(entry.key, 'grandmaLowRise');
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
  // The contact cel carries the one measured palm zone; the preparation stays zone-free.
  const contact = record('low-rise').contact!;
  const crouchTop = Math.max(...combatData.geometry.crouching.map(box => box.top));
  assert.deepEqual(move.cels[1]!.hit, [{ ...scaleBox({ left: contact.left, bottom: contact.bottom, right: contact.right, top: contact.top }), bottom: crouchTop - 5 }],
    'the calibrated raised-palm zone reaches the crouching silhouette top within the drawn hand');
  assert.equal(move.cels[0]!.hit.length, 0, 'the low-open preparation carries no zone');
  assert.equal(move.cels[2]!.hit.length, 0, 'the recoil holds no second zone');
  assert.equal(move.cels[3]!.hit.length, 0, 'the return carries no zone');
  for (const cel of move.cels) {
    assert.deepEqual(cel.hurt, manifest[cel.pose], `pose ${cel.pose} carries its own measured envelope`);
  }
});

test('the clip plays the preview rhythm: one preparation, one active contact, a recoil and the return', () => {
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 1, 0], 'the contact drawing holds through the recoil, the return redraws the preparation');
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.12, 0.09, 0.09, 0.12], 'the pinned preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.12);
  assert.equal(move.active, 0.09);
  assert.equal(move.damage, 14, 'the heavy-class rise keeps the ordinary heavy damage');
  assert.equal(move.level, 'mid', 'one blockable mid');
  assert.equal(move.push, 36);
  assert.equal(move.hitstun, 0.42);
  assert.deepEqual(move.stop, [0.055, 0.085]);
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.lift, 0, 'the grounded rule never launches the target');
  assert.ok(Math.abs(move.recovery - 0.21) < 1e-9, `the recoil and return sum to the pinned recovery (${move.recovery})`);
  // The strike exists exactly inside the active window; the preparation and every recovery step strike nothing.
  assert.equal(strikeAt('grandmaLowRise', 0), -1);
  assert.equal(strikeAt('grandmaLowRise', move.windup - dt), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('grandmaLowRise', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('grandmaLowRise', move.windup + move.active - dt), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('grandmaLowRise', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('grandmaLowRise', move.windup + move.active + move.recovery - dt), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('grandmaLowRise', time).cel;
  assert.equal(cel(0).pose, 0, 'the preparation draws the low-open');
  assert.equal(cel(move.windup).pose, 1, 'the contact draws the raised palm');
  assert.equal(cel(move.windup + move.active).pose, 1, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.09).pose, 0, 'the return redraws the low-open');
});

test('the raised zone stays a short committed mid, forward of the planted root and above the crouching light palm', () => {
  const zone = move.cels[1]!.hit[0]!;
  assert.ok(zone.right > 60 * GRANDMA_SCALE, `the raised palm reaches forward of the root (${zone.right})`);
  assert.ok(zone.right < 120 * GRANDMA_SCALE, `the palm stays a short close-range rising poke (${zone.right})`);
  assert.ok(zone.left > 0, 'the zone stays in front of the root');
  assert.ok(zone.bottom >= 133.6 * GRANDMA_SCALE, `the zone rides in the crouch kit upper band (${zone.bottom})`);
  assert.ok(zone.bottom > 168.9 * GRANDMA_SCALE, `the raised palm rides above the standing mid band edge (${zone.bottom})`);
  assert.ok(zone.top <= 269.2 * GRANDMA_SCALE, `the raised palm stays below the crouch kit crown edge (${zone.top})`);
  for (const entry of records) {
    assert.ok(entry.crown < 339.2, `${entry.pose}: every phase keeps the crouched silhouette below the standing idle crown (${entry.crown})`);
    assert.ok(entry.pose_bounds.facingRight.back > 60, `${entry.pose}: the coat keeps its back extent, the root stays planted`);
  }
});

test('the held Down + Heavy press starts the rise on both seats, and the window is the contract', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 130);
    const events = step(b, downHeavy());
    assert.equal(b.me.action?.kind, 'grandmaLowRise', `${seat}: the Down + Heavy press starts the rise`);
    assert.equal(b.me.action?.time, 0, `${seat}: the action starts at its first step`);
    assert.equal(b.me.crouch, true, `${seat}: the rise plays inside the held crouch`);
    // The whole clip plays inside the held crouch.
    const hold = frame({ down: true });
    let launches = 0;
    for (let i = 0; i < 120 && b.me.action !== null; i++) {
      events.push(...step(b, hold));
      assert.equal(b.me.crouch, true, `${seat}: the held crouch carries every phase`);
      assert.equal(b.other.y, 0, `${seat}: the target never leaves the floor`);
    }
    launches = events.filter(event => event.type === 'hit' && event.attack === 'grandmaLowRise').length;
    assert.equal(launches, 1, `${seat}: exactly one contact per execution`);
    assert.equal(events.find(event => event.type === 'hit' && event.attack === 'grandmaLowRise')!.power, 14, `${seat}: the rise keeps its heavy damage`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 14, `${seat}: the damage applies once`);
    assert.equal(b.me.action, null, `${seat}: the move completes into the held crouch`);
    assert.equal(b.me.crouch, true, `${seat}: the held Down keeps the stance after the move`);
    b.round.dispose();
  }
});

test('the standing-vs-crouch precedence hands the Down press to the rise and keeps the double palm neutral', () => {
  const b = branch('p1', 160);
  // The plain neutral standing Heavy press starts the standing double palm.
  const standing = step(b, standHeavy());
  assert.equal(b.me.action?.kind, 'grandmaDoublePalm', 'the standing press keeps the double palm');
  playOut(b, standing);
  assert.equal(b.me.action, null, 'the completed double palm leaves no action');
  b.round.dispose();
  // The same button under the held crouch starts the rise instead: a fresh
  // branch keeps the pressed-seat read out of the completed double palm's
  // narrowed action.
  const rise = branch('p1', 160);
  step(rise, downHeavy());
  assert.equal(rise.me.action?.kind, 'grandmaLowRise', 'the held crouch hands the Heavy press to the rise');
  rise.round.dispose();
});

test('the guard and the air refuse the crouched press before the buffer', () => {
  const b = branch('p1', 220);
  // A press under the held guard answers nothing at all.
  step(b, frame({ block: true, down: true }, [press('heavy')]));
  assert.equal(b.me.action, null, 'a press under the held guard answers nothing');
  assert.equal(b.s.buffered ?? null, null, 'the refused press buffers nothing');
  b.round.dispose();

  const airborneState = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  airborneState.phase = 'fighting'; airborneState.countdown = 0;
  airborneState.player.y = 200;
  const air = new FightSession('street', false, airborneState, undefined, undefined, FIGHTERS);
  air.stepFrame(downHeavy());
  assert.equal(air.state.player.action, null, 'an airborne press starts nothing');
  air.dispose();
});

test('either held guard holds the mid rise; a far press whiffs', () => {
  const standing = branch('p1', 130);
  const standGuard = frame({ block: true });
  step(standing, downHeavy(), standGuard);
  const standEvents = playOut(standing, [], standGuard);
  assert.equal(standEvents.filter(event => event.type === 'block' && event.attack === 'grandmaLowRise').length, 1,
    'the held standing guard holds the mid rise');
  assert.equal(standing.other.hp, combatData.fighters.player.hp, 'a blocked rise scores no damage');
  standing.round.dispose();

  const crouched = branch('p1', 130);
  const lowGuard = frame({ block: true, down: true });
  step(crouched, downHeavy(), lowGuard);
  const lowEvents = playOut(crouched, [], lowGuard);
  assert.equal(lowEvents.filter(event => event.type === 'block' && event.attack === 'grandmaLowRise').length, 1,
    'the held crouching guard holds the mid rise too');
  assert.equal(lowEvents.filter(event => event.type === 'hit').length, 0, 'the low guard takes no hit');
  crouched.round.dispose();

  const far = branch('p1', 420);
  const whiff = playOut(far, step(far, downHeavy()));
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the rise cannot reach the far target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.other.hp, combatData.fighters.player.hp, 'the whiff scores nothing');
  far.round.dispose();
});

test('the root stays planted from the first step to the last, in both facings, and the rise spends no hand slot', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // 150 keeps the two body envelopes clear of the touching distance, so the
    // standing separation never nudges the root during the measurement.
    const b = branch(seat, 150);
    const start = b.me.x, otherStart = b.other.x;
    const hand = () => (b.s as unknown as { lightHand: 'jab' | 'cross' }).lightHand;
    const handBefore = hand();
    const events = playOut(b, step(b, downHeavy()));
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: the rise lands`);
    events.push(...settle(b));
    assert.equal(b.me.action, null, `${seat}: the move completes`);
    assert.equal(Math.abs(b.me.x - start), 0, `${seat}: the root never leaves its footprint`);
    assert.equal(hand(), handBefore, `${seat}: the rise never advances the shared hand alternation`);
    const away = (b.other.x - otherStart) * (seat === 'p1' ? 1 : -1);
    assert.ok(away > 0 && away < 45, `${seat}: the target only rides the ordinary heavy push (${away.toFixed(2)})`);
    b.round.dispose();
  }
});

test('releasing Down during the recovery finishes the move, and the stance follows the input after it', () => {
  const b = branch('p1', 130);
  step(b, downHeavy());
  assert.equal(b.me.action?.kind, 'grandmaLowRise', 'the rise starts');
  // Ride past the active window with Down held, hitstop included, then release inside the recovery.
  const hold: FightInput = frame({ down: true });
  let landed = 0;
  for (let i = 0; i < 120 && b.me.action !== null && b.me.action.time < move.windup + move.active; i++) {
    landed += step(b, hold).filter(event => event.type === 'hit' && event.attack === 'grandmaLowRise').length;
  }
  if (b.me.action !== null) assert.ok(b.me.action.time >= move.windup + move.active, 'the hold reaches the recovery');
  assert.equal(b.me.crouch, true, 'the held crouch carries the whole clip');
  playOut(b, step(b, frame({}, [])));
  assert.equal(b.me.action, null, 'the release never interrupts the committed recovery');
  assert.equal(landed, 1, 'the rise still landed its one contact');
  assert.equal(b.me.crouch, false, 'with Down released the stance leaves the crouch after the move');
  b.round.dispose();
});

test('a held Heavy across the recovery never starts a second rise', () => {
  const b = branch('p1', 130);
  step(b, downHeavy());
  assert.equal(b.me.action?.kind, 'grandmaLowRise', 'the rise starts');
  const held: FightInput = frame({ down: true }, [press('heavy')]);
  const during = playOut(b, step(b, held), frame({ down: true }));
  assert.equal(during.filter(event => event.type === 'hit').length, 1, 'the first execution lands once');
  assert.equal(b.me.action, null, 'no second execution follows the held button');
  b.round.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1', 130);
  const first = playOut(b, step(b, downHeavy()));
  assert.equal(first.filter(event => event.type === 'hit').length, 1, 'the first round lands the rise once');
  const hpAfter = b.other.hp;
  assert.equal(hpAfter, combatData.fighters.player.hp - 14, 'the rise applied its one damage');
  b.round.dispose();
  // The practice retry rebuilds the round: the same press plays the same single contact, nothing stale.
  const retry = branch('p1', 130);
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  const events = playOut(retry, step(retry, downHeavy()));
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'grandmaLowRise').length, 1,
    'the retry lands the rise exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 14, 'the retry scores the same single damage');
  retry.round.dispose();
});

test('the registration binds both clip poses to their own set drawings and measured envelopes', () => {
  for (const pose of [0, 1]) {
    const binding = registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaLowRise', pose);
    assert.equal(binding.set, 'grandmaLowRise');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'grandmaLowRise', entry: pose });
  }
  assert.throws(() => registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaLowRise', 2), /outside its registered/,
    'the two-cel clip draws no pose beyond its own set');
});
