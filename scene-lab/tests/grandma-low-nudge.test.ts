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
 * Grandma's crouching Lead Kick «Ногу уберите» (#1034): the registered
 * two-cel clip answers the held Down + Lead Kick press through the shared
 * crouched route. The contract this file pins: the preparation and the
 * recovery stay inactive, the one contact cel owns the measured raised-shoe
 * low zone for exactly its active window, a crouching guard holds the low
 * band while a standing guard does not, a whiff leaves the ordinary
 * recovery, the root stays planted with the supporting boot as the floor
 * support, the kick spends no hand-alternation slot, the crouch carries the
 * whole clip and the stance follows the live input again only after the move
 * ends, and a fresh round carries neither the action nor a duplicate damage
 * event. The plain neutral standing Lead Kick keeps the scuff; the guard and
 * the air refuse the crouched press before the buffer. The named CPU proof
 * (#1026) and the public release (#1020) stay their own tasks.
 */
const dt = 1 / 120;
const neutral = (): ReturnType<typeof directionFrame> => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof directionFrame>> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const downKick = (): FightInput => frame({ down: true }, [press('leadKick')]);
const standKick = (): FightInput => frame({}, [press('leadKick')]);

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

const records = (JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-low-nudge-v1/runtime-assets.json', import.meta.url), 'utf8')) as (LedgerRecord | { key: 'previewStaging' })[])
  .filter((entry): entry is LedgerRecord => entry.key === 'grandmaLowNudge');
const sums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { anchor: number[]; scale: number; file: string; contact?: number[]; stanceReference: string }>;
};
const manifest = combatData.geometry.grandmaLowNudge;
const move = moves.grandmaLowNudge;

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

test('the crouching kick joins the catalog once, granted to Grandma on the shared crouched route, outside every recipe', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaLowNudge'), true, 'the crouching kick is a catalog attack');
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'],
    'the staged kit names the three palms, the scuff, the boot, the crouching palm and the crouching kick');
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'],    'Grandma owns the three palms, the scuff, the boot, the crouching palm and the crouching kick');
  assert.deepEqual(FIGHTERS.descriptor('grandma').commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared buttons stay the standing four; the kick rides Lead Kick');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaLowNudge')),
    false, 'the crouching kick joins no recipe');
  assert.deepEqual(meleeRoute('grandmaLowNudge'), { stance: 'crouched', entry: 'standalone', transition: 'hold' },
    'the crouching kick is one standalone crouched route that holds its stance');
  assert.equal('advance' in combatData.moves.grandmaLowNudge, false, 'no step advance is declared');
  assert.equal('slide' in combatData.moves.grandmaLowNudge, false, 'no slide travel is declared');
  assert.equal(RULES_IDENTITY_VERSION, 167, 'the crouching-kick catalog moves the rules identity');
});

test('the two runtime cels match the pinned handoff sources, checksums, registration and lossless ledger', () => {
  assert.deepEqual(records.map(entry => entry.index), [0, 1]);
  assert.deepEqual(records.map(entry => entry.id), ['grandma-low-nudge-low-kick-open', 'grandma-low-nudge-low-nudge']);
  for (const entry of records) {
    const name = entry.pose;
    const pinned = registration.frames[name]!;
    assert.equal(entry.key, 'grandmaLowNudge');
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
  // The contact cel carries the one measured shoe zone; the preparation stays zone-free.
  const contact = record('low-nudge').contact!;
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
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.07, 0.07, 0.09, 0.10], 'the pinned preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.07);
  assert.equal(move.active, 0.07);
  assert.equal(move.damage, 9, 'the light-class kick keeps the ordinary light damage');
  assert.equal(move.level, 'low', 'one blockable low under the coat');
  assert.equal(move.push, 18);
  assert.equal(move.hitstun, 0.32);
  assert.deepEqual(move.stop, [0.04, 0.065]);
  assert.equal(move.reaction, 'light');
  assert.equal(move.lift, 0);
  assert.ok(Math.abs(move.recovery - 0.19) < 1e-9, `the recoil and return sum to the pinned recovery (${move.recovery})`);
  // The strike exists exactly inside the active window; the preparation and every recovery step strike nothing.
  assert.equal(strikeAt('grandmaLowNudge', 0), -1);
  assert.equal(strikeAt('grandmaLowNudge', move.windup - dt), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('grandmaLowNudge', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('grandmaLowNudge', move.windup + move.active - dt), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('grandmaLowNudge', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('grandmaLowNudge', move.windup + move.active + move.recovery - dt), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('grandmaLowNudge', time).cel;
  assert.equal(cel(0).pose, 0, 'the preparation draws the low-kick-open');
  assert.equal(cel(move.windup).pose, 1, 'the contact draws the low nudge');
  assert.equal(cel(move.windup + move.active).pose, 1, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.08).pose, 1, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + move.cels[2]!.duration + 0.01).pose, 0, 'the return redraws the low-kick-open');
});

test('the kick zone stays a short low nudge, forward of the planted root and under the coat', () => {
  const zone = move.cels[1]!.hit[0]!;
  assert.ok(zone.right > 60 * GRANDMA_SCALE, `the shoe reaches forward of the root (${zone.right})`);
  assert.ok(zone.right < 200 * GRANDMA_SCALE, `the nudge stays a short close-range kick (${zone.right})`);
  assert.ok(zone.left > 0, 'the zone stays in front of the root');
  assert.ok(zone.top <= 133.6 * GRANDMA_SCALE, `the zone stays under the crouch low band edge (${zone.top})`);
  assert.ok(zone.bottom > 0, `the zone rides above the floor (${zone.bottom})`);
  for (const entry of records) {
    assert.ok(entry.crown < 339.2, `${entry.pose}: every phase keeps the crouched silhouette below the standing idle crown (${entry.crown})`);
    assert.ok(entry.pose_bounds.facingRight.back > 60, `${entry.pose}: the coat keeps its back extent, the root stays planted`);
  }
});

test('the held Down + Lead Kick press starts the kick on both seats, and the window is the contract', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const events = step(b, downKick());
    assert.equal(b.me.action?.kind, 'grandmaLowNudge', `${seat}: the Down + Lead Kick press starts the kick`);
    assert.equal(b.me.action?.time, 0, `${seat}: the action starts at its first step`);
    assert.equal(b.me.crouch, true, `${seat}: the kick plays inside the held crouch`);
    // The whole clip plays low under the held Down.
    const hold = frame({ down: true });
    for (let i = 0; i < 120 && b.me.action !== null; i++) {
      events.push(...step(b, hold));
      assert.equal(b.me.crouch, true, `${seat}: the held crouch carries every phase`);
    }
    const hits = events.filter(event => event.type === 'hit' && event.attack === 'grandmaLowNudge').length;
    assert.equal(hits, 1, `${seat}: exactly one contact per execution`);
    assert.equal(events.find(event => event.type === 'hit' && event.attack === 'grandmaLowNudge')!.power, 9, `${seat}: the kick keeps its light damage`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 9, `${seat}: the damage applies once`);
    assert.equal(b.me.action, null, `${seat}: the move completes into the held crouch`);
    assert.equal(b.me.crouch, true, `${seat}: the held Down keeps the stance after the move`);
    b.round.dispose();
  }
});

test('the crouching and standing Lead Kick routes stay separated on the same button', () => {
  const b = branch('p1', 220);
  const actionOf = (): Fight['player']['action'] => b.me.action;
  // The plain neutral standing press keeps the scuff, never the crouched kick.
  const standing = step(b, standKick());
  assert.equal(actionOf()?.kind, 'grandmaScuff', 'the neutral standing press starts the scuff');
  playOut(b, standing);
  assert.equal(b.me.action, null, 'the completed scuff leaves no action');
  // The held-Down press starts the crouching kick, never the scuff.
  const crouched = step(b, downKick());
  assert.equal(actionOf()?.kind, 'grandmaLowNudge', 'the held-Down press starts the crouching kick');
  playOut(b, crouched);
  assert.equal(b.me.action, null, 'the completed kick leaves no action');
  b.round.dispose();
});

test('the guard and the air refuse the crouched press before the buffer', () => {
  const b = branch('p1', 220);
  // A press under the held guard answers nothing at all.
  step(b, frame({ block: true, down: true }, [press('leadKick')]));
  assert.equal(b.me.action, null, 'a press under the held guard answers nothing');
  assert.equal(b.s.buffered ?? null, null, 'the refused press buffers nothing');
  b.round.dispose();

  const airborneState = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  airborneState.phase = 'fighting'; airborneState.countdown = 0;
  airborneState.player.y = 200;
  const air = new FightSession('street', false, airborneState, undefined, undefined, FIGHTERS);
  air.stepFrame(downKick());
  assert.equal(air.state.player.action, null, 'an airborne press starts nothing');
  air.dispose();
});

test('the crouching guard holds the low kick; a standing guard does not; a far press whiffs', () => {
  const crouched = branch('p1');
  const lowGuard = frame({ block: true, down: true });
  step(crouched, downKick(), lowGuard);
  const lowEvents = playOut(crouched, [], lowGuard);
  assert.equal(lowEvents.filter(event => event.type === 'block' && event.attack === 'grandmaLowNudge').length, 1,
    'the held crouching guard holds the low kick');
  assert.equal(lowEvents.filter(event => event.type === 'hit').length, 0, 'the low guard takes no hit');
  assert.equal(crouched.other.hp, combatData.fighters.player.hp, 'a blocked kick scores no damage');
  crouched.round.dispose();

  const standing = branch('p1');
  const standGuard = frame({ block: true });
  step(standing, downKick(), standGuard);
  const standEvents = playOut(standing, [], standGuard);
  assert.equal(standEvents.filter(event => event.type === 'hit' && event.attack === 'grandmaLowNudge').length, 1,
    'the held standing guard cannot hold the low kick');
  assert.equal(standing.other.hp, combatData.fighters.player.hp - 9, 'the low kick scores through the standing guard');
  standing.round.dispose();

  const far = branch('p1', 420);
  const whiff = playOut(far, step(far, downKick()));
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the kick cannot reach the far target');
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
    const events = playOut(b, step(b, downKick()));
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: the kick lands`);
    events.push(...settle(b));
    assert.equal(b.me.action, null, `${seat}: the move completes`);
    assert.equal(Math.abs(b.me.x - start), 0, `${seat}: the root never leaves its footprint`);
    assert.equal(hand(), handBefore, `${seat}: the kick never advances the shared hand alternation`);
    const away = (b.other.x - otherStart) * (seat === 'p1' ? 1 : -1);
    assert.ok(away > 0 && away < 20, `${seat}: the target only rides the ordinary push (${away.toFixed(2)})`);
    b.round.dispose();
  }
});

test('releasing Down during the recovery finishes the move, and the stance follows the input after it', () => {
  const b = branch('p1');
  step(b, downKick());
  assert.equal(b.me.action?.kind, 'grandmaLowNudge', 'the kick starts');
  // Ride past the active window with Down held, hitstop included, then release inside the recovery.
  const hold: FightInput = frame({ down: true });
  let landed = 0;
  for (let i = 0; i < 120 && b.me.action !== null && b.me.action.time < move.windup + move.active; i++) {
    landed += step(b, hold).filter(event => event.type === 'hit' && event.attack === 'grandmaLowNudge').length;
  }
  if (b.me.action !== null) assert.ok(b.me.action.time >= move.windup + move.active, 'the hold reaches the recovery');
  assert.equal(b.me.crouch, true, 'the held crouch carries the whole clip');
  playOut(b, step(b, frame({}, [])));
  assert.equal(b.me.action, null, 'the release never interrupts the committed recovery');
  assert.equal(landed, 1, 'the kick still landed its one contact');
  assert.equal(b.me.crouch, false, 'with Down released the stance leaves the crouch after the move');
  b.round.dispose();
});

test('a held Lead Kick across the recovery never starts a second kick', () => {
  const b = branch('p1');
  step(b, downKick());
  assert.equal(b.me.action?.kind, 'grandmaLowNudge', 'the kick starts');
  const held: FightInput = frame({ down: true }, [press('leadKick')]);
  const during = playOut(b, step(b, held), frame({ down: true }));
  assert.equal(during.filter(event => event.type === 'hit').length, 1, 'the first execution lands once');
  assert.equal(b.me.action, null, 'no second execution follows the held button');
  b.round.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1');
  const first = playOut(b, step(b, downKick()));
  assert.equal(first.filter(event => event.type === 'hit').length, 1, 'the first round lands the kick once');
  const hpAfter = b.other.hp;
  assert.equal(hpAfter, combatData.fighters.player.hp - 9, 'the kick applied its one damage');
  b.round.dispose();
  // The practice retry rebuilds the round: the same press plays the same single contact, nothing stale.
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  const events = playOut(retry, step(retry, downKick()));
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'grandmaLowNudge').length, 1,
    'the retry lands the kick exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 9, 'the retry scores the same single damage');
  retry.round.dispose();
});

test('the registration binds both clip poses to their own set drawings and measured envelopes', () => {
  for (const pose of [0, 1]) {
    const binding = registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaLowNudge', pose);
    assert.equal(binding.set, 'grandmaLowNudge');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'grandmaLowNudge', entry: pose });
  }
  assert.throws(() => registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaLowNudge', 2), /outside its registered/,
    'the two-cel clip draws no pose beyond its own set');
});
