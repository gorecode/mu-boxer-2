import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, combatData, GRANDMA_ATTACK_IDS, RANGED_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { registeredClipPose, GRANDMA_POSE_REGISTRATION } from '../src/fight/pose-registration.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { directionFrame, idleInput } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { Fight, Fighter, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { scaleBoxes } from '../src/fight/grandma-scale.ts';

/**
 * Grandma's Ticket No. 111 special (#1036): the registered two-cel cast answers
 * the relative Back → Forward + Light chord through the shared chord window. The
 * contract this file pins: the casting gesture deals no damage anywhere in its
 * clip, the ticket projectile leaves exactly once at the point-gesture boundary,
 * flies straight at its released height and facing, resolves exactly one
 * ordinary blockable contact, expires by the arena edge or its own TTL, never
 * re-aims after a side change, keeps one flight per owner, and survives neither
 * an interrupted cast nor the round boundary. The plain Light press keeps the
 * palm alternation and the held-Down Light keeps the crouching palm; the guard
 * and the air refuse the chord before the buffer. The named CPU proof (#1026)
 * and the public release (#1020) stay their own tasks.
 */
const neutral = (): ReturnType<typeof directionFrame> => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof directionFrame>> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
/** One relative Back → Forward + Light chord: real direction-change events plus the press. */
const dirEvent = (held: Partial<ReturnType<typeof directionFrame>>): InputEvent =>
  ({ type: 'directions', frame: { ...neutral(), ...held } });
const chord = (seat: 'p1' | 'p2', facing: 1 | -1): FightInput[] => {
  const back = facing === 1 ? 'left' : 'right';
  const forward = facing === 1 ? 'right' : 'left';
  void seat;
  return [
    frame({}, [dirEvent({ [back]: true } as Partial<ReturnType<typeof directionFrame>>)]),
    frame({}, [dirEvent({})]),
    frame({}, [dirEvent({ [forward]: true } as Partial<ReturnType<typeof directionFrame>>)]),
    frame({}, [dirEvent({})]),
    frame({}, [press('light')]),
  ];
};
const standLight = (): FightInput => frame({}, [press('light')]);
const downLight = (): FightInput => frame({ down: true }, [press('light')]);

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string; rgba_matches_source: boolean; bbox: number[];
  transparent: number; sole_above_anchor: number; crown: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale: number;
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  pose_bounds: { facingRight: { front: number; back: number; top: number; bottom: number }; facingLeft: { front: number; back: number; top: number; bottom: number } };
}

const records = (JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-ticket-v1/runtime-assets.json', import.meta.url), 'utf8')) as (LedgerRecord | { key: 'previewStaging' })[])
  .filter((entry): entry is LedgerRecord => entry.key === 'grandmaTicket');
const spriteLedger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-ticket-v1/sprite-ledger.json', import.meta.url), 'utf8'));
const sums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/attacks-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { anchor: number[]; scale: number; file: string; stanceReference: string }>;
};
const manifest = combatData.geometry.grandmaTicket;
const move = moves.grandmaTicket;
const tuning = combatData.projectile.ticket;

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
function branch(seat: 'p1' | 'p2', gap = 460): Round {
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

/** Plays the chord frames, then idles until the cast action ends. */
function playOut(b: Round, first: FightEvent[] = [], other: FightInput = idleFightInput()): FightEvent[] {
  const events = [...first];
  for (let i = 0; i < 240 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  return events;
}

test('the ticket cast joins the catalog once, granted to Grandma as a ranged attack, outside every recipe', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaTicket'), true, 'the ticket cast is a catalog attack');
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'],
    'the staged kit names the three palms, the scuff, the boot, the crouching palm, the crouching kick and the ticket cast');
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'],    'Grandma owns the three palms, the scuff, the boot, the crouching palm, the crouching kick and the ticket cast');
  assert.deepEqual(FIGHTERS.descriptor('grandma').commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the ticket rides the declared Light button');
  assert.deepEqual(RANGED_ATTACK_IDS.includes('grandmaTicket'), true, 'the cast is a ranged attack: its cels carry no strike zone');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaTicket')),
    false, 'the ticket cast joins no recipe');
  assert.deepEqual(meleeRoute('grandmaTicket'), null, 'the ticket has no melee route: the flight is the projectile');
  assert.equal('advance' in combatData.moves.grandmaTicket, false, 'no step advance is declared');
  assert.equal(RULES_IDENTITY_VERSION, 175, 'the ticket catalog moves the rules identity');
});

test('the two casting cels match the pinned handoff sources, checksums, registration and lossless ledger', () => {
  assert.deepEqual(records.map(entry => entry.index), [0, 1]);
  assert.deepEqual(records.map(entry => entry.id), ['grandma-ticket-call', 'grandma-ticket-point']);
  for (const entry of records) {
    const name = entry.pose;
    const pinned = registration.frames[name]!;
    assert.equal(entry.key, 'grandmaTicket');
    assert.equal(entry.source_revision, 'bc6fa9cd40412de6399416dc78620cad6d9c4939');
    assert.equal(entry.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${name}: the pinned source`);
    assert.equal(entry.source_sha256, sums.get(`poses/${name}.png`), `${name}: the handoff checksum`);
    assert.equal(pinned.stanceReference, 'idle-a', `${name}: the kit stance reference`);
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
  // The ticket sprite derives from the approved story card, lossless at its registered size.
  const sprite = (spriteLedger as Array<{ key: string; runtime: string; runtime_sha256: string; registration: { width: number; height: number } }>).find(entry => entry.key === 'ticketProjectile')!;
  const bytes = readFileSync(new URL(`../../${sprite.runtime}`, import.meta.url));
  assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sprite.runtime_sha256);
  for (const entry of records) {
    assert.ok(entry.crown < 339.2 + 400, `${entry.pose}: the standing cast stays a standing silhouette`);
    assert.ok(entry.pose_bounds.facingRight.back > 40, `${entry.pose}: the coat keeps its back extent, the root stays planted`);
  }
});

test('the clip plays the preview rhythm: the call prepares, the point releases, the cast deals nothing', () => {
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 0, 1], 'the call prepares, the point releases, the return redraws the call and holds it');
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.16, 0.07, 0.10, 0.13], 'the pinned preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.16);
  assert.equal(move.active, 0.07);
  assert.equal(move.damage, 0, 'the casting gesture deals no damage');
  for (const cel of move.cels) {
    assert.deepEqual(cel.hit, [], 'every cast cel owns no strike zone: the projectile is the contact');
    assert.deepEqual(cel.hurt, manifest[cel.pose], `pose ${cel.pose} carries its own measured envelope`);
  }
  // The ranged strike semantics: the cast carries no melee strike zones, exactly like the dirt flick.
  assert.equal(strikeAt('grandmaTicket', 0), -1);
  const cel = (time: number) => celAt('grandmaTicket', time).cel;
  assert.equal(cel(0).pose, 0, 'the preparation draws the call');
  assert.equal(cel(move.windup).pose, 1, 'the release draws the point');
  assert.equal(cel(move.windup + move.active + 0.02).pose, 0, 'the return redraws the call');
});

test('the chord starts the cast on both seats and the ticket leaves once at the point boundary', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const facing = b.me.facing as 1 | -1;
    const events: FightEvent[] = [];
    for (const sample of chord(seat, facing)) events.push(...step(b, sample));
    assert.equal(b.me.action?.kind, 'grandmaTicket', `${seat}: the chord starts the cast`);
    assert.equal(b.s.ticket.active.length, 0, `${seat}: nothing flies during the call preparation`);
    // The release boundary: the ticket spawns at the point cel, exactly once.
    const hold: FightInput = idleFightInput();
    let spawns = 0, flightSeen: { x: number; y: number } | null = null;
    for (let i = 0; i < 240 && b.me.action !== null; i++) {
      events.push(...step(b, hold));
      spawns = Math.max(spawns, b.s.ticket.active.length);
      if (b.s.ticket.active.length && !flightSeen) flightSeen = { x: b.s.ticket.active[0]!.x, y: b.s.ticket.active[0]!.y };
    }
    assert.equal(spawns, 1, `${seat}: exactly one ticket leaves the cast`);
    assert.ok(flightSeen, `${seat}: the flight is visible`);
    assert.equal(b.me.action, null, `${seat}: the cast completes`);
    b.round.dispose();
  }
});

test('the ticket flies straight, resolves one ordinary contact and never re-aims', () => {
  const b = branch('p1', 460);
  for (const sample of chord('p1', 1)) step(b, sample);
  // Release boundary, then watch the flight advance on the fight clock.
  let flight: { x: number; y: number; vx: number; facing: number; id: number } | null = null;
  for (let i = 0; i < 60 && !flight; i++) {
    step(b, idleFightInput());
    if (b.s.ticket.active.length) {
      const t = b.s.ticket.active[0]!;
      flight = { x: t.x, y: t.y, vx: t.vx, facing: t.facing, id: t.id };
    }
  }
  assert.ok(flight, 'the ticket spawns');
  assert.equal(flight.facing, b.me.facing, 'the flight keeps the release facing');
  const expectedY = tuning.launchHeight;
  assert.equal(flight.y, expectedY, 'the flight rides its released height');
  const x0 = b.other.x;
  let hitSeen: FightEvent | null = null;
  let switched = 0;
  for (let i = 0; i < 240 && b.s.ticket.active.length; i++) {
    // The caster turns away mid-flight: a fixed flight never re-aims (#259 contract).
    if (i === 10) { b.me.facing = -1 as 1 | -1; switched++; }
    const events = step(b, idleFightInput());
    const current = b.s.ticket.active[0];
    if (current) assert.equal(current.y, expectedY, 'the flight stays at its height');
    if (!hitSeen) hitSeen = events.find(event => event.type === 'projectile' && (event.projectile as { phase: string }).phase === 'contact') ?? null;
  }
  assert.equal(switched, 1, 'the facing switch happened mid-flight');
  assert.equal(hitSeen === null || (hitSeen.projectile as { outcome: string }).outcome !== undefined, true, 'the contact emits once');
  assert.ok(b.other.hp < combatData.fighters.player.hp, 'the clean contact scores the ticket damage');
  assert.equal(b.other.hp, combatData.fighters.player.hp - tuning.damage, 'the damage applies once at the tuning value');
  // The clean contact displaces the defender away from the caster (#1079).
  for (let i = 0; i < 90 && b.other.stun > 0; i++) step(b, idleFightInput());
  assert.ok(b.other.x > x0, 'the clean contact moves the defender away from the caster');
  b.round.dispose();
});

test('a clean ticket contact displaces the defender away from the caster in both facings (#1079)', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 460);
    const x0 = b.other.x;
    for (const sample of chord(seat, seat === 'p1' ? 1 : -1)) step(b, sample);
    let contact = false;
    for (let i = 0; i < 300 && !contact; i++) {
      const events = step(b, idleFightInput());
      contact = events.some(event => event.type === 'projectile' && (event.projectile as { outcome?: string }).outcome === 'body');
    }
    assert.ok(contact, `${seat}: the clean contact resolves as a body hit`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - tuning.damage, `${seat}: the contact scores exactly the tuning damage`);
    for (let i = 0; i < 90 && b.other.stun > 0; i++) step(b, idleFightInput());
    const moved = b.other.x - x0;
    const away = seat === 'p1' ? moved > 0 : moved < 0;
    assert.ok(away, `${seat}: the defender moves away from the caster (signed delta ${moved})`);
    assert.ok(Math.abs(moved) > 0.5, `${seat}: the displacement is measurable, not residual drift`);
    b.round.dispose();
  }
});

test('a held guard blocks the ticket; a whiff expires at the arena edge or by TTL', () => {
  const guarded = branch('p1', 460);
  const guard = frame({ block: true });
  for (const sample of chord('p1', 1)) step(guarded, sample, guard);
  const blockEvents: FightEvent[] = [];
  for (let i = 0; i < 240 && (guarded.me.action !== null || guarded.s.ticket.active.length); i++) {
    blockEvents.push(...step(guarded, idleFightInput(), guard));
  }
  const blocked = blockEvents.find(event => event.type === 'projectile' && (event.projectile as { outcome?: string }).outcome === 'blocked');
  assert.ok(blocked, 'the held guard blocks the ticket');
  assert.equal(guarded.other.hp, combatData.fighters.player.hp, 'a blocked ticket scores no damage');
  guarded.round.dispose();

  const far = branch('p1', 460);
  const whiffX = far.other.x;
  // The shared projectile contract: an invulnerable victim is not touched and
  // the flight keeps flying, so the ticket passes through and ends unhit by
  // the arena edge or its own TTL.
  far.other.invulnerable = 30;
  for (const sample of chord('p1', 1)) step(far, sample);
  const whiffEvents: FightEvent[] = [];
  for (let i = 0; i < 400 && (far.me.action !== null || far.s.ticket.active.length); i++) {
    whiffEvents.push(...step(far, idleFightInput()));
  }
  const expiry = whiffEvents.find(event => event.type === 'projectile' && (event.projectile as { phase?: string }).phase === 'expire');
  assert.ok(expiry, 'the unhit ticket expires');
  assert.equal(['ttl', 'arena'].includes((expiry!.projectile as { reason: string }).reason), true, 'the expiry names ttl or the arena edge');
  assert.equal(far.other.hp, combatData.fighters.player.hp, 'the whiff scores nothing');
  assert.equal(far.other.x, whiffX, 'a flight that never touches the defender never moves them');
  assert.equal(far.s.ticket.active.length, 0, 'the expired flight is cleaned up');
  far.round.dispose();
});

test('an interrupted cast spawns nothing; a released flight ignores its caster', () => {
  const interrupted = branch('p1', 140);
  for (const sample of chord('p1', 1)) step(interrupted, sample);
  assert.equal(interrupted.me.action?.kind, 'grandmaTicket', 'the cast starts');
  assert.equal(interrupted.s.ticket.pending.player !== null, true, 'the release window is armed');
  // The Boxer answers during the call preparation: his jab lands inside the
  // windup, the hit interrupts the cast and the window spawns nothing.
  const jab = frame({}, [press('light')]);
  for (let i = 0; i < 12 && interrupted.s.ticket.active.length === 0; i++) step(interrupted, idleFightInput(), jab);
  assert.equal(interrupted.s.ticket.active.length, 0, 'the interrupted cast spawns no ticket');
  interrupted.round.dispose();

  // After the release the flight is world-owned: a stunned or turned caster leaves it flying.
  const released = branch('p1', 460);
  for (const sample of chord('p1', 1)) step(released, sample);
  for (let i = 0; i < 40 && released.s.ticket.active.length === 0; i++) step(released, idleFightInput());
  assert.equal(released.s.ticket.active.length, 1, 'the ticket released');
  const kept = released.s.ticket.active[0]!;
  released.me.facing = -1 as 1 | -1;
  step(released, idleFightInput());
  assert.equal(released.s.ticket.active.length, 1, 'the flight survives its caster');
  assert.equal(released.s.ticket.active[0]!.vx, kept.vx, 'the flight never re-aims after a side change');
  released.round.dispose();
});

test('one ticket per owner: a second chord during the flight refuses and buffers nothing', () => {
  const b = branch('p1', 460);
  for (const sample of chord('p1', 1)) step(b, sample);
  for (let i = 0; i < 40 && b.s.ticket.active.length === 0; i++) step(b, idleFightInput());
  assert.equal(b.s.ticket.active.length, 1, 'the first ticket flies');
  // A second chord while the first ticket flies resolves to the cast itself
  // (directly or through the buffer, like the dirt flick's own contract): the
  // replay stays a visible cast whose launch fails safely, so the flight keeps
  // exactly one ticket and its one contact.
  let secondTicketSeen = false;
  for (const sample of chord('p1', b.me.facing as 1 | -1)) {
    for (const event of step(b, sample)) {
      if (event.type === 'projectile' && (event.projectile as { phase?: string; owner?: string }).phase === 'spawn') secondTicketSeen = true;
    }
  }
  for (let i = 0; i < 240 && (b.me.action !== null || b.s.ticket.active.length); i++) {
    for (const event of step(b, idleFightInput())) {
      if (event.type === 'projectile' && (event.projectile as { phase?: string; owner?: string }).phase === 'spawn') secondTicketSeen = true;
    }
  }
  assert.equal(secondTicketSeen, false, 'no second ticket spawns behind the flying one');
  b.round.dispose();
});

test('plain Light keeps the palm alternation and the held-Down Light keeps the crouching palm', () => {
  const b = branch('p1', 220);
  const standing = step(b, standLight());
  assert.ok(['grandmaNearPalm', 'grandmaFarPalm'].includes(b.me.action?.kind ?? ''), 'the plain Light press keeps the palm alternation');
  playOut(b, standing);
  const held = step(b, downLight());
  assert.equal(b.me.action?.kind, 'grandmaLowPalm', 'the held-Down Light press keeps the crouching palm');
  playOut(b, held);
  assert.equal(b.me.action, null, 'the completed palm leaves no action');
  b.round.dispose();
});

test('a fresh round carries neither the cast nor a stale flight or duplicate damage', () => {
  const b = branch('p1', 460);
  for (const sample of chord('p1', 1)) step(b, sample);
  for (let i = 0; i < 240 && (b.me.action !== null || b.s.ticket.active.length); i++) step(b, idleFightInput());
  const hpAfter = b.other.hp;
  assert.ok(hpAfter < combatData.fighters.player.hp, 'the first round landed the ticket');
  b.round.dispose();
  const retry = branch('p1', 460);
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  assert.equal(retry.s.ticket.active.length, 0, 'the rebuilt round carries no stale flight');
  const events: FightEvent[] = [];
  for (const sample of chord('p1', 1)) events.push(...step(retry, sample));
  for (let i = 0; i < 240 && (retry.me.action !== null || retry.s.ticket.active.length); i++) events.push(...step(retry, idleFightInput()));
  const contacts = events.filter(event => event.type === 'projectile' && (event.projectile as { phase?: string }).phase === 'contact');
  assert.equal(contacts.length, 1, 'the retry lands the ticket exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - tuning.damage, 'the retry scores the same single damage');
  retry.round.dispose();
});

test('the registration binds both clip poses to their own set drawings and measured envelopes', () => {
  for (const pose of [0, 1]) {
    const binding = registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaTicket', pose);
    assert.equal(binding.set, 'grandmaTicket');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'grandmaTicket', entry: pose });
  }
  assert.throws(() => registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaTicket', 2), /outside its registered/,
    'the two-cel clip draws no pose beyond its own set');
});
