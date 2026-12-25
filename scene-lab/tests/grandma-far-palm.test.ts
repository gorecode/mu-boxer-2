import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, combatData, GRANDMA_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { registeredClipPose } from '../src/fight/pose-registration.ts';
import { GRANDMA_POSE_REGISTRATION } from '../src/fight/pose-registration.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { lightHandOf, meleeRoute } from '../src/fight/commands.ts';
import { celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { Fight, Fighter, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { GRANDMA_SCALE, scaleBox, scaleBoxes } from '../src/fight/grandma-scale.ts';

/**
 * Grandma's far-hand light palm (#1028): the registered two-cel clip answers
 * the plain standing Light press through the shared hand alternation. The
 * contract this file pins: the preparation and the return stay inactive, the
 * one contact cel owns the measured palm zone for exactly its active window,
 * a standing guard holds the mid palm without health damage, a whiff leaves
 * the ordinary recovery, the root stays planted from the first step to the
 * last, the alternation hand advances only on an actual start so the eligible
 * installed palm repeats, and a fresh round carries neither the action nor a
 * duplicate damage event. The near-hand sibling (#1027), the named CPU proof
 * (#1026) and the public release (#1020) stay their own tasks.
 */
const dt = 1 / 120;
const neutral = (): ReturnType<typeof directionFrame> => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof directionFrame>> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const light = (): FightInput => frame({}, [press('light')]);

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

const records = (JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-far-palm-v1/runtime-assets.json', import.meta.url), 'utf8')) as (LedgerRecord | { key: 'previewStaging' })[])
  .filter((entry): entry is LedgerRecord => entry.key === 'grandmaFarPalm');
const sums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { anchor: number[]; scale: number; file: string; contact?: number[] }>;
};
const manifest = combatData.geometry.grandmaFarPalm;
const move = moves.grandmaFarPalm;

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

/** A two-human round with Grandma on the named seat and the Boxer opposite at `gap`; the shared hand starts on the far slot so the presses resolve to the far palm. */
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
  (seatRuntime(s, seat) as unknown as { lightHand: 'jab' | 'cross' }).lightHand = 'cross';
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

test('the far palm joins the catalog once, granted to Grandma beside its near sibling, outside every recipe', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaFarPalm'), true, 'the palm is a catalog attack');
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'], 'the staged kit names the three palms, the lead-kick scuff, the rear-kick boot and both crouching palms');
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'], 'Grandma owns the three standing palms, the lead-kick scuff, the rear-kick boot and both crouching palms');  assert.equal((FIGHTERS.descriptor('grandma').commands as readonly string[]).join(','), 'light,heavy,leadKick,rearKick', 'the standing light, heavy and both kick buttons are declared');  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaFarPalm')),
    false, 'the palm joins no recipe');
  assert.deepEqual(meleeRoute('grandmaFarPalm'), { stance: 'standing', entry: 'standalone', transition: 'hold' },
    'the palm is one standalone standing route');
  assert.equal(lightHandOf('grandmaNearPalm'), 'jab', 'the near palm takes the near-hand jab slot');
  assert.equal(lightHandOf('grandmaFarPalm'), 'cross', 'the far palm takes the far-hand cross slot');
  assert.equal('advance' in combatData.moves.grandmaFarPalm, false, 'no step advance is declared');
  assert.equal('slide' in combatData.moves.grandmaFarPalm, false, 'no slide travel is declared');
  assert.equal(RULES_IDENTITY_VERSION, 165, 'the combined palm catalog moves the rules identity');
});

test('the two runtime cels match the pinned handoff sources, checksums, registration and lossless ledger', () => {
  assert.deepEqual(records.map(entry => entry.index), [0, 1]);
  assert.deepEqual(records.map(entry => entry.id), ['grandma-far-palm-open', 'grandma-far-palm-far-palm']);
  for (const entry of records) {
    const name = entry.pose;
    const pinned = registration.frames[name]!;
    assert.equal(entry.key, 'grandmaFarPalm');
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
  // The contact cel carries the one measured palm zone; the preparation stays zone-free.
  const contact = record('far-palm').contact!;
  assert.deepEqual(move.cels[1]!.hit, [scaleBox({ left: contact.left, bottom: contact.bottom, right: contact.right, top: contact.top })]);
  assert.equal(move.cels[0]!.hit.length, 0, 'the open-hands preparation carries no zone');
  assert.equal(move.cels[2]!.hit.length, 0, 'the recoil holds no second zone');
  assert.equal(move.cels[3]!.hit.length, 0, 'the return carries no zone');
  for (const cel of move.cels) {
    assert.deepEqual(cel.hurt, manifest[cel.pose], `pose ${cel.pose} carries its own measured envelope`);
  }
});

test('the clip plays the preview rhythm: one preparation, one active contact, a recoil and the return', () => {
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 1, 0], 'the contact drawing holds through the recoil, the return redraws the preparation');
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.07, 0.07, 0.07, 0.09], 'the pinned preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.07);
  assert.equal(move.active, 0.07);
  assert.equal(move.recovery, 0.16);
  assert.equal(move.damage, 9, 'the light-class palm keeps the ordinary light damage');
  assert.equal(move.level, 'mid');
  assert.equal(move.push, 18);
  assert.equal(move.hitstun, 0.32);
  assert.deepEqual(move.stop, [0.04, 0.065]);
  assert.equal(move.reaction, 'light');
  assert.equal(move.lift, 0);
  // The strike exists exactly inside the active window; the preparation and every recovery step strike nothing.
  assert.equal(strikeAt('grandmaFarPalm', 0), -1);
  assert.equal(strikeAt('grandmaFarPalm', move.windup - dt), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('grandmaFarPalm', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('grandmaFarPalm', move.windup + move.active - dt), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('grandmaFarPalm', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('grandmaFarPalm', move.windup + move.active + move.recovery - dt), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('grandmaFarPalm', time).cel;
  assert.equal(cel(0).pose, 0, 'the preparation draws the open hands');
  assert.equal(cel(move.windup).pose, 1, 'the contact draws the far palm');
  assert.equal(cel(move.windup + move.active).pose, 1, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.07).pose, 0, 'the return redraws the open hands');
});

test('the palm zone reaches forward of the planted root in the mid band above every crouching silhouette', () => {
  const zone = move.cels[1]!.hit[0]!;
  assert.ok(zone.right > 80 * GRANDMA_SCALE, `the palm reaches forward of the root (${zone.right})`);
  assert.ok(zone.left > 0, 'the zone stays in front of the root');
  assert.ok(zone.bottom >= 200 * GRANDMA_SCALE, `the zone clears the low band (${zone.bottom})`);
  assert.ok(zone.top <= 270 * GRANDMA_SCALE, `the zone stays in the mid band (${zone.top})`);
  for (const entry of records) {
    assert.ok(entry.pose_bounds.facingRight.back > 80, `${entry.pose}: the coat keeps its back extent, the root stays planted`);
  }
});

test('the neutral standing Light press starts the palm on both seats, and the window is the contract', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const events = step(b, light());
    assert.equal(b.me.action?.kind, 'grandmaFarPalm', `${seat}: the plain Light press starts the far palm`);
    assert.equal(b.me.action?.time, 0, `${seat}: the action starts at its first step`);
    // The preparation strikes nothing; the contact lands inside the window.
    const contactEvents = playOut(b, events);
    const hits = contactEvents.filter(event => event.type === 'hit' && event.attack === 'grandmaFarPalm');
    assert.equal(hits.length, 1, `${seat}: exactly one contact per execution`);
    assert.equal(hits[0]!.power, 9, `${seat}: the palm keeps its light damage`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 9, `${seat}: the damage applies once`);
    assert.equal(b.me.action, null, `${seat}: the move completes into the idle`);
    b.round.dispose();
  }
});
test('a standing guard holds the palm without health damage, and a whiff leaves the ordinary recovery', () => {
  const b = branch('p1');
  const guardSample = frame({ block: true });
  step(b, light(), guardSample);
  const guarded = playOut(b, [], guardSample);
  assert.equal(guarded.filter(event => event.type === 'block' && event.attack === 'grandmaFarPalm').length, 1,
    'the held standing guard resolves the mid palm as a block');
  assert.equal(guarded.filter(event => event.type === 'hit').length, 0, 'the guard takes no hit');
  assert.equal(b.other.hp, combatData.fighters.player.hp, 'a blocked palm scores no damage');

  const far = branch('p1', 420);
  const whiff = playOut(far, step(far, light()));
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the far palm cannot reach the far target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.other.hp, combatData.fighters.player.hp, 'the whiff scores nothing');
  far.round.dispose();
  b.round.dispose();
});

test('the root stays planted from the first step to the last, in both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const start = b.me.x, otherStart = b.other.x;
    const events = playOut(b, step(b, light()));
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: the palm lands`);
    events.push(...settle(b));
    assert.equal(b.me.action, null, `${seat}: the move completes`);
    assert.equal(Math.abs(b.me.x - start), 0, `${seat}: the root never leaves its footprint`);
    const away = (b.other.x - otherStart) * (seat === 'p1' ? 1 : -1);
    assert.ok(away > 0 && away < 20, `${seat}: the target only rides the ordinary push (${away.toFixed(2)})`);
    b.round.dispose();
  }
});

test('the shared hand alternation advances only on an actual start and alternates the two palms', () => {
  const b = branch('p1');
  const hand = () => (b.s as unknown as { lightHand: 'jab' | 'cross' }).lightHand;
  const before = hand();
  // A refused press under the held guard starts nothing and spends no hand;
  // the held crouch now owns the crouching palm (#1032) and never spends the hand.
  step(b, frame({ block: true, down: true }, [press('light')]));
  assert.equal(b.me.action, null, 'the guard refuses the standing palm');
  assert.equal(hand(), before, 'a refused press never advances the alternation');
  // The stance takes its own release steps before a standing press answers again.
  step(b, idleFightInput()); step(b, idleFightInput());
  // The first real start answers the far slot and flips the shared hand to the jab slot.
  const first = playOut(b, step(b, light()));
  assert.equal(first.filter(event => event.type === 'hit').length, 1, 'the first press lands the far palm');
  assert.equal(hand(), 'jab', 'the cross-slot start advances the shared hand to the jab slot');
  // The target is back on the marks inside both palms' reach; the next isolated
  // press resolves the near slot to its own palm.
  b.other.x = b.me.x + 150;
  (b.s as unknown as { lightHand: 'jab' | 'cross' }).lightHand = 'jab';
  const second = playOut(b, step(b, light()));
  assert.equal(second.filter(event => event.type === 'hit').length, 1, 'the second press lands the near palm');
  assert.equal(hand(), 'cross', 'the jab-slot start advances the shared hand to the cross slot');
  b.round.dispose();
});

test('a press during the recovery, the guard or the air never queues a second palm', () => {
  const b = branch('p1');
  step(b, light());
  assert.equal(b.me.action?.kind, 'grandmaFarPalm', 'the palm starts');
  // Presses inside the windup and the recovery queue no link: the palm joins no recipe.
  const during = playOut(b, step(b, light()));
  assert.equal(during.filter(event => event.type === 'hit').length, 1, 'the first execution lands once');
  assert.equal(b.me.action, null, 'no second execution follows');
  b.round.dispose();

  const guarded = branch('p1');
  const guardSample = frame({ block: true });
  step(guarded, light(), guardSample);
  assert.equal(guarded.me.action?.kind, 'grandmaFarPalm', 'the palm starts against the held guard');
  const guardedRest = playOut(guarded, step(guarded, idleFightInput(), guardSample), guardSample);
  assert.equal(guardedRest.filter(event => event.type === 'hit' || event.type === 'block').length, 1, 'one resolution per execution');
  guarded.round.dispose();

  const airborneState = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  airborneState.phase = 'fighting'; airborneState.countdown = 0;
  airborneState.player.y = 200;
  const air = new FightSession('street', false, airborneState, undefined, undefined, FIGHTERS);
  air.stepFrame(frame({}, [press('light')]));
  assert.equal(air.state.player.action, null, 'an airborne press starts nothing');
  air.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1');
  const first = playOut(b, step(b, light()));
  assert.equal(first.filter(event => event.type === 'hit').length, 1, 'the first round lands the palm once');
  const hpAfter = b.other.hp;
  assert.equal(hpAfter, combatData.fighters.player.hp - 9, 'the palm applied its one damage');
  b.round.dispose();
  // The practice retry rebuilds the round: the same press plays the same single contact, nothing stale.
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  const events = playOut(retry, step(retry, light()));
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'grandmaFarPalm').length, 1,
    'the retry lands the palm exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 9, 'the retry scores the same single damage');
  retry.round.dispose();
});

test('the registration binds both clip poses to their own set drawings and measured envelopes', () => {
  for (const pose of [0, 1]) {
    const binding = registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaFarPalm', pose);
    assert.equal(binding.set, 'grandmaFarPalm');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'grandmaFarPalm', entry: pose });
  }
  assert.throws(() => registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaFarPalm', 2), /outside its registered/,
    'the two-cel clip draws no pose beyond its own set');
});
