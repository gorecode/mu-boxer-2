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
 * Grandma's standing rear-kick boot «Освободите проход» (#1031): the
 * registered two-cel clip answers the plain standing Rear Kick press. The
 * contract this file pins: the preparation and the return stay inactive, the
 * one contact cel owns the measured raised-shoe zone for exactly its active
 * window, the mid band resolves against the guard stance — a standing guard
 * holds it, unlike the low scuff — a whiff leaves the ordinary recovery, the
 * root stays planted with the supporting boot as the floor support, the kick
 * spends no hand-alternation slot, and a fresh round carries neither the
 * action nor a duplicate damage event. The contact sits visibly higher than
 * the #1030 scuff and the recovery outlasts it under the shared game timing.
 * The crouch and the air refuse the standing press before the buffer. The
 * named CPU proof (#1026) and the public release (#1020) stay their own
 * tasks.
 */
const dt = 1 / 120;
const neutral = (): ReturnType<typeof directionFrame> => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof directionFrame>> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const rearKick = (): FightInput => frame({}, [press('rearKick')]);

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

const records = (JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-boot-v1/runtime-assets.json', import.meta.url), 'utf8')) as (LedgerRecord | { key: 'previewStaging' })[])
  .filter((entry): entry is LedgerRecord => entry.key === 'grandmaBoot');
const sums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { anchor: number[]; scale: number; file: string; contact?: number[] }>;
};
const manifest = combatData.geometry.grandmaBoot;
const move = moves.grandmaBoot;
const scuff = moves.grandmaScuff;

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
function branch(seat: 'p1' | 'p2', gap = 140): Round {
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

test('the boot joins the catalog once, granted to Grandma on the declared Rear Kick button, outside every recipe', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaBoot'), true, 'the boot is a catalog attack');
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'], 'the staged kit names the three palms, the scuff, the boot and the crouching palm');
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'], 'Grandma owns the three palms, the scuff, the boot and the crouching palm');  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaBoot')),
    false, 'the boot joins no recipe');
  assert.deepEqual(meleeRoute('grandmaBoot'), { stance: 'standing', entry: 'standalone', transition: 'hold' },
    'the boot is one standalone standing route');
  assert.equal('advance' in combatData.moves.grandmaBoot, false, 'no step advance is declared');
  assert.equal('slide' in combatData.moves.grandmaBoot, false, 'no slide travel is declared');
  assert.equal(RULES_IDENTITY_VERSION, 169, 'the rear-kick catalog moves the rules identity');
});

test('the two runtime cels match the pinned handoff sources, checksums, registration and lossless ledger', () => {
  assert.deepEqual(records.map(entry => entry.index), [0, 1]);
  assert.deepEqual(records.map(entry => entry.id), ['grandma-boot-kick-open', 'grandma-boot-boot']);
  for (const entry of records) {
    const name = entry.pose;
    const pinned = registration.frames[name]!;
    assert.equal(entry.key, 'grandmaBoot');
    assert.equal(entry.source_revision, 'bc6fa9cd40412de6399416dc78620cad6d9c4939');
    assert.equal(entry.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${name}: the pinned source`);
    assert.equal(entry.source_sha256, sums.get(`poses/${name}.png`), `${name}: the handoff checksum`);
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
  // The contact cel carries the one measured raised-shoe zone; the preparation stays zone-free.
  const contact = record('boot').contact!;
  assert.deepEqual(move.cels[1]!.hit, [scaleBox({ left: contact.left, bottom: contact.bottom, right: contact.right, top: contact.top })]);
  assert.equal(move.cels[0]!.hit.length, 0, 'the kick-open preparation carries no zone');
  assert.equal(move.cels[2]!.hit.length, 0, 'the recoil holds no second zone');
  assert.equal(move.cels[3]!.hit.length, 0, 'the return carries no zone');
  for (const cel of move.cels) {
    assert.deepEqual(cel.hurt, manifest[cel.pose], `pose ${cel.pose} carries its own measured envelope`);
  }
});

test('the clip plays the preview rhythm: a slower kick with one active contact and a longer recovery than the scuff', () => {
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 1, 0], 'the contact drawing holds through the recoil, the return redraws the preparation');
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.13, 0.09, 0.10, 0.13], 'the pinned preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.13);
  assert.equal(move.active, 0.09);
  assert.equal(move.recovery, 0.23);
  assert.equal(move.windup + move.active + move.recovery > scuff.windup + scuff.active + scuff.recovery,
    true, 'the boot is the slower, slightly longer kick under the shared game timing');
  assert.equal(move.recovery > scuff.recovery, true, 'the recovery outlasts the scuff recovery');
  assert.equal(move.damage, 12, 'the boot keeps its own damage between the scuff and the double palm');
  assert.equal(move.level, 'mid', 'the raised shoe is the blockable mid band');
  assert.equal(move.push, 40);
  assert.equal(move.hitstun, 0.4);
  assert.deepEqual(move.stop, [0.05, 0.075]);
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.lift, 0);
  // The strike exists exactly inside the active window; the preparation and every recovery step strike nothing.
  assert.equal(strikeAt('grandmaBoot', 0), -1);
  assert.equal(strikeAt('grandmaBoot', move.windup - dt), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('grandmaBoot', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('grandmaBoot', move.windup + move.active - dt), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('grandmaBoot', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('grandmaBoot', move.windup + move.active + move.recovery - dt), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('grandmaBoot', time).cel;
  assert.equal(cel(0).pose, 0, 'the preparation draws the kick-open');
  assert.equal(cel(move.windup).pose, 1, 'the contact draws the boot');
  assert.equal(cel(move.windup + move.active).pose, 1, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.10).pose, 0, 'the return redraws the kick-open');
});

test('the raised shoe zone stays a mid kick above the low band, further forward than the scuff poke', () => {
  const zone = move.cels[1]!.hit[0]!;
  const scuffZone = scuff.cels[1]!.hit[0]!;
  assert.ok(zone.right > 100 * GRANDMA_SCALE, `the boot reaches forward of the root (${zone.right})`);
  assert.ok(zone.right > scuffZone.right, `the boot is the slightly longer kick (${zone.right} vs ${scuffZone.right})`);
  assert.ok(zone.left > 0, 'the zone stays in front of the root');
  assert.ok(zone.bottom >= 83.7 * GRANDMA_SCALE, `the zone stays above the kit low-band edge (${zone.bottom})`);
  assert.ok(zone.bottom > scuffZone.top, `the contact sits visibly higher than the scuff (${zone.bottom} vs top ${scuffZone.top})`);
  assert.ok(zone.top <= 168.9 * GRANDMA_SCALE, `the zone stays a mid kick below the kit mid-band edge (${zone.top})`);
  for (const entry of records) {
    assert.ok(entry.pose_bounds.facingRight.back > 80, `${entry.pose}: the coat keeps its back extent, the root stays planted`);
  }
});

test('the neutral standing Rear Kick press starts the boot on both seats, and the window is the contract', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const events = step(b, rearKick());
    assert.equal(b.me.action?.kind, 'grandmaBoot', `${seat}: the plain Rear Kick press starts the boot`);
    assert.equal(b.me.action?.time, 0, `${seat}: the action starts at its first step`);
    const contactEvents = playOut(b, events);
    const hits = contactEvents.filter(event => event.type === 'hit' && event.attack === 'grandmaBoot');
    assert.equal(hits.length, 1, `${seat}: exactly one contact per execution`);
    assert.equal(hits[0]!.power, 12, `${seat}: the boot keeps its damage`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 12, `${seat}: the damage applies once`);
    assert.equal(b.me.action, null, `${seat}: the move completes into the idle`);
    b.round.dispose();
  }
});

test('the held crouch and the guard refuse the standing press before the buffer, and the air refuses too', () => {
  const b = branch('p1', 140);
  // The held crouch now hands the Rear Kick press to the registered crouching
  // sweep (#1035), covered by its own contract; the guard keeps its refusal.
  for (const held of [{ block: true }] as const) {
    step(b, frame(held, [press('rearKick')]));
    assert.equal(b.me.action, null, `${JSON.stringify(held)}: the standing press answers nothing`);
    assert.equal(b.s.buffered ?? null, null, 'the refused press buffers nothing');
  }
  b.round.dispose();

  const airborneState = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  airborneState.phase = 'fighting'; airborneState.countdown = 0;
  airborneState.player.y = 200;
  const air = new FightSession('street', false, airborneState, undefined, undefined, FIGHTERS);
  air.stepFrame(frame({}, [press('rearKick')]));
  assert.equal(air.state.player.action, null, 'an airborne press starts nothing');
  air.dispose();
});

test('the standing guard holds the mid band, the crouching guard holds it too, and a far press whiffs', () => {
  const standing = branch('p1');
  const standGuard = frame({ block: true });
  step(standing, rearKick(), standGuard);
  const standEvents = playOut(standing, [], standGuard);
  assert.equal(standEvents.filter(event => event.type === 'block' && event.attack === 'grandmaBoot').length, 1,
    'the held standing guard resolves the mid boot as a block');
  assert.equal(standEvents.filter(event => event.type === 'hit').length, 0, 'the standing guard takes no hit');
  assert.equal(standing.other.hp, combatData.fighters.player.hp, 'a blocked boot scores no damage');
  standing.round.dispose();

  const crouched = branch('p1');
  const lowGuard = frame({ block: true, down: true });
  step(crouched, rearKick(), lowGuard);
  const lowEvents = playOut(crouched, [], lowGuard);
  assert.equal(lowEvents.filter(event => event.type === 'block' && event.attack === 'grandmaBoot').length, 1,
    'the held crouching guard also resolves the mid boot as a block');
  assert.equal(lowEvents.filter(event => event.type === 'hit').length, 0, 'the crouching guard takes no hit');
  assert.equal(crouched.other.hp, combatData.fighters.player.hp, 'a blocked boot scores no damage');
  crouched.round.dispose();

  const unguarded = branch('p1');
  step(unguarded, rearKick());
  const hitEvents = playOut(unguarded);
  assert.equal(hitEvents.filter(event => event.type === 'hit' && event.attack === 'grandmaBoot').length, 1,
    'an unguarded standing target takes the mid boot');
  assert.equal(unguarded.other.hp, combatData.fighters.player.hp - 12, 'the unguarded target takes the damage');
  unguarded.round.dispose();

  const far = branch('p1', 420);
  const whiff = playOut(far, step(far, rearKick()));
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the boot cannot reach the far target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.other.hp, combatData.fighters.player.hp, 'the whiff scores nothing');
  far.round.dispose();
});

test('the root stays planted from the first step to the last, in both facings, and the kick spends no hand slot', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const start = b.me.x, otherStart = b.other.x;
    const hand = () => (b.s as unknown as { lightHand: 'jab' | 'cross' }).lightHand;
    const handBefore = hand();
    const events = playOut(b, step(b, rearKick()));
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: the boot lands`);
    events.push(...settle(b));
    assert.equal(b.me.action, null, `${seat}: the move completes`);
    assert.equal(Math.abs(b.me.x - start), 0, `${seat}: the root never leaves its footprint`);
    assert.equal(hand(), handBefore, `${seat}: the kick never advances the shared hand alternation`);
    const away = (b.other.x - otherStart) * (seat === 'p1' ? 1 : -1);
    assert.ok(away > 0 && away < 60, `${seat}: the target only rides the ordinary push (${away.toFixed(2)})`);
    b.round.dispose();
  }
});

test('a press during the recovery never queues a second boot', () => {
  const b = branch('p1');
  step(b, rearKick());
  assert.equal(b.me.action?.kind, 'grandmaBoot', 'the boot starts');
  const during = playOut(b, step(b, rearKick()));
  assert.equal(during.filter(event => event.type === 'hit').length, 1, 'the first execution lands once');
  assert.equal(b.me.action, null, 'no second execution follows');
  b.round.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1');
  const first = playOut(b, step(b, rearKick()));
  assert.equal(first.filter(event => event.type === 'hit').length, 1, 'the first round lands the boot once');
  const hpAfter = b.other.hp;
  assert.equal(hpAfter, combatData.fighters.player.hp - 12, 'the boot applied its one damage');
  b.round.dispose();
  // The practice retry rebuilds the round: the same press plays the same single contact, nothing stale.
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  const events = playOut(retry, step(retry, rearKick()));
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'grandmaBoot').length, 1,
    'the retry lands the boot exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 12, 'the retry scores the same single damage');
  retry.round.dispose();
});

test('a wall case: the boot lands and the corner holds the ordinary separation', () => {
  const b = branch('p1');
  // Pin the target against the right arena wall so the push cannot carry it further.
  const arenaRight = combatData.arena.maxX;
  b.me.x = arenaRight - 140; b.me.facing = 1;
  b.other.x = arenaRight; b.other.facing = -1;
  const start = b.me.x;
  const events = playOut(b, step(b, rearKick()));
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'grandmaBoot').length, 1,
    'the boot lands against the wall');
  events.push(...settle(b));
  assert.equal(b.me.action, null, 'the wall case completes its recovery');
  assert.equal(b.other.x, arenaRight, 'the wall stops the pushed target at its pinned spot');
  assert.equal(Math.abs(b.me.x - start), 0, 'the root never leaves its footprint at the wall');
  b.round.dispose();
});

test('the registration binds both clip poses to their own set drawings and measured envelopes', () => {
  for (const pose of [0, 1]) {
    const binding = registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaBoot', pose);
    assert.equal(binding.set, 'grandmaBoot');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'grandmaBoot', entry: pose });
  }
  assert.throws(() => registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaBoot', 2), /outside its registered/,
    'the two-cel clip draws no pose beyond its own set');
});
