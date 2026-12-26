import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANGELIKA_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterPubliclyPickable, type VoluntaryAbility } from '../src/fight/fighters.ts';
import { humanProfile } from '../src/fight/character.ts';
import { celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { ANGELIKA_POSE_REGISTRATION, poseContactBoxes, registeredClip, registeredClipPose } from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import type { DirectionFrame, Fight, Fighter, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { ANGELIKA_X_SCALE, scaleAngelikaBoxes } from '../src/fight/fighter-scale.ts';

/**
 * Angelika's standing Rear Kick «Раз, два!» (#1097): the three-cel
 * `angelikaRehearsalKick` clip of the pinned normals package answers the plain
 * neutral grounded Rear Kick press through the shared standing melee route.
 * The reused idle-a opens, the bent-knee rear-load preparation stays inactive,
 * the committed waist-height kick slipper meets one blockable mid while the
 * front supporting slipper holds the ground line on a fixed root, and the
 * return replays rear-load then idle-a. The named CPU proof stays #1091 and
 * public release stays #1090.
 */
const WALL_X = combatData.arena.maxX;

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string; rgba_matches_source: boolean; bbox: number[];
  transparent: number; sole_above_anchor: number; crown: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale: number;
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  pose_bounds: { facingRight: { front: number; back: number; top: number; bottom: number }; facingLeft: { front: number; back: number; top: number; bottom: number } };
  contact_scene?: { x: number; height: number };
  kick_box?: { left: number; bottom: number; right: number; top: number };
  hit?: Array<{ left: number; bottom: number; right: number; top: number }>;
}

const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-rehearsal-kick-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/angelika/normals-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const pinned = JSON.parse(readFileSync(new URL('../../handoff/fighters/angelika/normals-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, {
    file: string; anchor: number[]; scale: number; contact?: number[];
    segments: Record<string, [number[], number[]]>;
    projectedSupport?: string; floorSoleOffsetsPreviewPx?: number[]; registeredSolePreviewPx?: number;
  }>;
  moves: Record<string, { titleRu: string; previewTimeline: Array<{ pose: string; ms: number; phase: string }> }>;
};
const baseLedger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as
  Array<{ id: string; source_sha256: string; runtime_sha256: string }>;
const move = moves.angelikaRehearsalKick;

const neutral = (): DirectionFrame => directionFrame(idleInput());
function dir(held: Partial<DirectionFrame> = {}): InputEvent {
  return { type: 'directions', frame: { ...neutral(), ...held } };
}
function frame(held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  return { held: { ...neutral(), ...held }, events: [dir(held), ...events], jump: false, dodge: false };
}
function press(button: PressButton): InputEvent {
  return { type: 'press', button };
}
const rearKickPress = (): FightInput => frame({}, [press('rearKick')]);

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
  me: Fighter;
  other: Fighter;
  seat: 'p1' | 'p2';
}

/** Angelika in either seat against a human-driven standing Boxer, at one gap. */
function branch(seat: 'p1' | 'p2', gap = 280, options: { id?: string; registry?: typeof FIGHTERS } = {}): Branch {
  const id = options.id ?? 'angelika';
  const registry = options.registry ?? FIGHTERS;
  const round = createPvPRound(seat === 'p1'
    ? { p1: id, p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: id, p2Controller: 'human' }, registry);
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

function step(b: Branch, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function drain(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 240 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the rehearsal kick returns Angelika to the idle stance');
  return events;
}

const handOf = (b: Branch): 'jab' | 'cross' => seatRuntime(b.s, b.seat).lightHand;
const actionKind = (b: Branch): string | undefined => b.me.action?.kind;

test('the rehearsal kick joins the catalog, the standing Rear Kick route and the shared kick tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 177, 'the standing Rear Kick joins the combined rules identity');
  assert.equal((ATTACK_IDS as readonly string[]).includes('angelikaRehearsalKick'), true, 'the rehearsal kick is a catalog attack');
  assert.deepEqual(ANGELIKA_ATTACK_IDS, ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'], 'the staged Angelika names all sixteen staged attacks');
  assert.deepEqual(fighterAttackGrants('angelika'), ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'], 'Angelika owns all sixteen staged attacks');
  assert.deepEqual(meleeRoute('angelikaRehearsalKick'), { stance: 'standing', entry: 'standalone', transition: 'hold' },
    'the rehearsal kick is one standalone standing route');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('angelikaRehearsalKick')), false,
    'the rehearsal kick joins no chain');
  assert.equal(spriteSets.angelikaRehearsalKick.count, 3, 'the registered set carries the reused idle, rear-load prep and rehearsal-kick contact');
  const clip = registeredClip(ANGELIKA_POSE_REGISTRATION, 'angelikaRehearsalKick');
  assert.equal(clip.set, 'angelikaRehearsalKick');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds idle-a, rear-load and the rehearsal-kick contact');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.angelikaRehearsalKick[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  assert.equal(manifest.angelikaRehearsalKick[0], manifest.angelika[0], 'the clip opens with the exact idle-a registration');
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 1, 0], 'the GIF rhythm: rear-load, contact, recoil on the same drawing, return, idle');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.15, 0.09, 0.1, 0.14, 0.1], 'the pinned preview rhythm plus the held recoil and idle settle is the runtime timeline');
  assert.equal(move.windup, 0.15);
  assert.equal(move.active, 0.09);
  assert.equal(move.recovery, 0.34);
  assert.ok(Math.abs(move.windup + move.active + move.recovery - 0.58) < 1e-9, 'the committed kick lasts 0.58 s');
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.damage, 12, 'the rehearsal kick joins the shared kick damage row');
  assert.equal(move.level, 'mid', 'the waist-height kick is one blockable mid');
  assert.equal(move.push, 40);
  assert.equal(move.hitstun, 0.4);
  assert.deepEqual(move.stop, [0.05, 0.075]);
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.lift, 0);
  assert.equal('advance' in combatData.moves.angelikaRehearsalKick, false, 'the planted-root kick declares no step advance');
  assert.equal('slide' in combatData.moves.angelikaRehearsalKick, false, 'no slide travel is declared');
  assert.equal(move.range, 227.3 * ANGELIKA_X_SCALE + 65, 'the catalog reach follows the active kick zone');
  assert.deepEqual(move.cels[1]!.hit, scaleAngelikaBoxes(ledger[2]!.hit!, 'stand'), 'the calibrated kick zone rides the active cel');
  for (const index of [0, 2, 3, 4]) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: preparation, recoil and recovery carry no active box`);
});

test('the approved cels are certified against the pinned normals package, checksums and the lossless ledger', () => {
  assert.deepEqual(ledger.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(ledger.map(entry => entry.pose), ['idle-a', 'rear-load', 'rehearsal-kick']);
  assert.deepEqual(ledger.map(entry => entry.id),
    ['angelika-rehearsal-kick-idle-a', 'angelika-rehearsal-kick-rear-load', 'angelika-rehearsal-kick-rehearsal-kick']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'angelikaRehearsalKick');
    assert.equal(entry.source_revision, '296c881d02e91ff0226b3594fd10f9af1b8e09d4', `${entry.id}: the pinned normals revision`);
    assert.equal(entry.rgba_matches_source, true, `${entry.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${entry.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${entry.id}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/angelika/normals-v1/', '')), `${entry.id}: matches the pinned checksum`);
    const frame = manifest.angelikaRehearsalKick[entry.index]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: entry.registration.width, height: entry.registration.height, anchorX: entry.registration.anchorX, anchorY: entry.registration.anchorY, scale: entry.registration.scale },
      `${entry.id}: runtime manifest registration`,
    );
    const sourceFrame = pinned.frames[entry.pose]!;
    assert.deepEqual([frame.anchorX, frame.anchorY, frame.scale], sourceFrame.anchor.concat(sourceFrame.scale), `${entry.id}: keeps the pinned handoff anchor and scale verbatim`);
    const bytes = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${entry.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256, `${entry.id}: runtime hash`);
    assert.deepEqual(combatData.geometry.angelikaRehearsalKick[entry.index], scaleAngelikaBoxes(entry.hurt, 'stand'), `${entry.id}: geometry table matches the ledger`);
    assert.equal(Math.abs(entry.sole_above_anchor) <= 8, true, `${entry.id}: anchor keeps the supporting slipper on the ground line`);
  }
  const idle = ledger[0]!;
  assert.equal(idle.source_sha256, baseLedger[0]!.source_sha256, 'the opening cel is the exact approved base idle-a drawing');
  assert.equal(idle.runtime_sha256, baseLedger[0]!.runtime_sha256, 'the reused runtime idle-a stays byte-identical to the base kit export');
  assert.deepEqual(scaleAngelikaBoxes(idle.hurt, 'stand'), combatData.geometry.angelika, 'the reused idle cel keeps the base standing envelope');
  assert.deepEqual(manifest.angelikaRehearsalKick[0], manifest.angelika[0], 'the runtime manifest reuses the base idle frame exactly');
  const expected = {
    'rear-load': { face: [23.64, 17.91, 28.61], hair: [58.8, 48.02, 74.96], slipper: [53.35, 38.47, 60.77] },
    'rehearsal-kick': { face: [25.59, 17.91, 28.61], hair: [68.25, 48.02, 74.96], slipper: [52.62, 38.47, 60.77] },
  } as const;
  for (const pose of ['rear-load', 'rehearsal-kick'] as const) {
    const sourceFrame = pinned.frames[pose]!;
    assert.equal(sourceFrame.projectedSupport, 'front', `${pose}: the front slipper is the projected support`);
    assert.deepEqual(sourceFrame.floorSoleOffsetsPreviewPx, [sourceFrame.registeredSolePreviewPx], `${pose}: the supporting slipper keeps its registered floor offset`);
    for (const segment of ['face', 'hair', 'slipper'] as const) {
      const [a, b] = sourceFrame.segments[segment]!;
      const world = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!) * sourceFrame.scale;
      const [expectedWorld, low, high] = expected[pose][segment];
      assert.ok(Math.abs(world - expectedWorld) < 0.02, `${pose}: ${segment} keeps the preflight world length`);
      assert.ok(world >= low && world <= high, `${pose}: ${segment} stays inside the pinned identity tolerance`);
    }
  }
  assert.equal(ledger[1]!.crown <= idle.crown, true, 'the bent-knee preparation stays at or below the standing kit height');
  assert.equal(ledger[2]!.crown <= idle.crown, true, 'the contact keeps the standing kit physical scale');
  assert.ok(ledger[1]!.pose_bounds.facingRight.front < ledger[2]!.pose_bounds.facingRight.front, 'the preparation stays chambered behind the contact extension');
  assert.ok(ledger[2]!.pose_bounds.facingRight.front - ledger[1]!.pose_bounds.facingRight.front >= 10
    && ledger[2]!.pose_bounds.facingRight.front - ledger[1]!.pose_bounds.facingRight.front <= 40, 'the extension over the preparation stays short');
  for (const entry of ledger) assert.equal(entry.hurt[0]!.bottom, 0, `${entry.pose}: the silhouette stays grounded at the anchor`);
});

test('the active zone follows the kicking leg at the marked waist-height contact and covers close bodies', () => {
  const contact = ledger[2]!;
  const sourceContact = pinned.frames['rehearsal-kick']!.contact!;
  assert.deepEqual(sourceContact, [952, 496], 'the pinned registration names the kick contact point');
  const expectedX = Number(((sourceContact[0]! - 122.01499999999999) * 0.269).toFixed(1));
  const expectedHeight = Number(((1161 - sourceContact[1]!) * 0.269).toFixed(1));
  assert.deepEqual(contact.contact_scene, { x: expectedX, height: expectedHeight }, 'the scene contact point maps the pinned anchor and scale');
  assert.equal(expectedX, 223.3);
  assert.equal(expectedHeight, 178.9);
  const zone = ledger[2]!.hit![0]!;
  assert.deepEqual(zone, { left: 193.7, bottom: 149.0, right: 227.3, top: 193.1 }, 'the measured kick slipper/ankle zone');
  assert.deepEqual(contact.kick_box, zone, 'the active zone is the measured kick region at the contact window');
  assert.ok(zone.left <= expectedX && expectedX <= zone.right && zone.bottom <= expectedHeight && expectedHeight <= zone.top,
    'the active zone covers the drawn contact point');
  assert.ok(zone.bottom >= 140 && zone.top <= 235.4, 'the zone stays at the waist-height mid band');
  assert.ok(zone.left * ANGELIKA_X_SCALE <= 280 + 65 && zone.right * ANGELIKA_X_SCALE >= 280 - 65, 'the calibrated zone reaches a body at its close contact gap');
  const envelope = contact.hurt;
  for (let i = 1; i < envelope.length; i++) assert.equal(envelope[i]!.bottom, envelope[i - 1]!.top, `band ${i} continues the envelope`);
  assert.equal(envelope[0]!.bottom, 0, 'the envelope starts at the ground line');
  assert.ok(zone.right > envelope[2]!.right - 60, 'the active zone sits at the forward end of its waist band');
  const prepEnvelope = combatData.geometry.angelikaRehearsalKick[1]!;
  const strikeEnvelope = combatData.geometry.angelikaRehearsalKick[2]!;
  const widestRight = (boxes: readonly { left: number; right: number; top: number; bottom: number }[]) => Math.max(...boxes.map(box => box.right));
  const widestBack = (boxes: readonly { left: number; right: number; top: number; bottom: number }[]) => Math.min(...boxes.map(box => box.left));
  assert.ok(widestRight(strikeEnvelope) > widestRight(combatData.geometry.angelika) + 100 * ANGELIKA_X_SCALE, 'the kick slipper extends past the standing silhouette');
  assert.ok(widestRight(prepEnvelope) < widestRight(strikeEnvelope), 'the prep stays chambered behind the contact extension');
  assert.ok(widestBack(strikeEnvelope) > widestBack(prepEnvelope), 'the contact pulls the back silhouette inside the loaded preparation');
  assert.equal(contact.hurt[0]!.bottom, 0, 'the strike cel keeps the grounded envelope');
});

test('the staged descriptor answers the standing Rear Kick and the Animation Viewer and guide list the rehearsal kick', () => {
  const d = FIGHTERS.descriptor('angelika');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy, Lead Kick and Rear Kick buttons answer the staged attacks');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'], 'the base controls and all sixteen staged attacks are granted');
  assert.equal(fighterPubliclyPickable('angelika'), true, 'the released identity joins the public pickers (#1090)');
  const profile = humanProfile('angelika');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Light, Heavy, Lead Kick and Rear Kick buttons are the declared attack commands');
  assert.equal(profile.jump, false);
  assert.equal(profile.dodge, false);
  const route = versusGuideEntries('angelika', FIGHTERS).filter(entry => entry.move === 'angelikaRehearsalKick');
  assert.equal(route.length, 1, 'the seat guide lists exactly one rehearsal kick');
  assert.deepEqual(route[0]!.steps, [{ button: 'rearKick' }], 'the guide route is the plain Rear Kick press');
  assert.equal(route[0]!.copy.ru.label, 'Раз, два!');
  assert.equal(route[0]!.copy.en.label, 'One, Two!');
  const viewer = characterById('angelika');
  const scene = viewer.scenes.find(entry => entry.id === 'angelikaRehearsalKick');
  assert.ok(scene, 'the Animation Viewer stages the rehearsal-kick scene');
  assert.equal(scene!.label, 'Раз, два!', 'the viewer card carries the pinned move name');
  assert.equal(scene!.kind, 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff'], 'the staged opponent declares the guard outcomes');
});

test('the plain standing Rear Kick starts the rehearsal kick in both seats and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, rearKickPress());
    assert.equal(actionKind(b), 'angelikaRehearsalKick', `${seat}: the rehearsal kick starts`);
    assert.notEqual(actionKind(b), 'rearKick', `${seat}: the generic kick is never started beside it`);
    assert.equal(b.me.action?.chain, 0);
    const sprite = idleFallbackSprite('angelika', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, 'angelikaRehearsalKick', `${seat}: the kick clip draws its own registered set`);
    assert.equal(sprite.index, 1, `${seat}: the windup draws the rear-load preparation`);
    const events = drain(b);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaRehearsalKick').length, 1, `${seat}: the kick lands once`);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'rearKick').length, 0, `${seat}: no generic kick contact is resolved`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 12, `${seat}: one rehearsal kick scores its single kick damage`);
    assert.equal(b.other.y, 0, `${seat}: the mid keeps the target grounded`);
    b.round.dispose();
  }
});

test('the contact lives exactly inside the active window, resolves once and leaves the root planted', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const rootX = b.me.x, otherX = b.other.x;
    let batch = step(b, rearKickPress());
    assert.equal(actionKind(b), 'angelikaRehearsalKick');
    const all: FightEvent[] = [];
    let hitSeen = 0;
    let maxShift = 0;
    while (b.me.action !== null) {
      const time = b.me.action.time;
      const inWindow = time > move.windup - 1e-6 && time <= move.windup + move.active + 1e-6;
      for (const event of batch) {
        all.push(event);
        if (event.type !== 'hit') continue;
        hitSeen++;
        assert.equal(event.attack, 'angelikaRehearsalKick');
        assert.ok(inWindow, `${seat}: the contact lands inside the active window (t=${time.toFixed(4)})`);
      }
      batch = step(b, idleFightInput());
      maxShift = Math.max(maxShift, Math.abs(b.me.x - rootX));
    }
    for (const event of batch) {
      all.push(event);
      if (event.type === 'hit') {
        hitSeen++;
        assert.equal(event.attack, 'angelikaRehearsalKick');
      }
    }
    assert.equal(hitSeen, 1, `${seat}: the single kick contact is evaluated once`);
    assert.equal(all.filter(event => event.type === 'hit' && event.attack === 'angelikaRehearsalKick').length, 1,
      `${seat}: every hit event belongs to the one kick contact`);
    assert.equal(b.other.maxHp - b.other.hp, 12, `${seat}: the single contact applies its damage once`);
    assert.equal(b.other.y, 0, `${seat}: the mid keeps the target grounded`);
    assert.ok(maxShift < 1e-9, `${seat}: the planted root never moves during the kick (${maxShift})`);
    const away = (b.other.x - otherX) * b.me.facing;
    assert.ok(away > 0, `${seat}: the push moves the target away (${away.toFixed(2)})`);
    b.round.dispose();
  }
  assert.equal(strikeAt('angelikaRehearsalKick', 0), -1);
  assert.equal(strikeAt('angelikaRehearsalKick', move.windup - 1 / 120), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('angelikaRehearsalKick', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('angelikaRehearsalKick', move.windup + move.active - 1 / 120), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('angelikaRehearsalKick', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('angelikaRehearsalKick', move.windup + move.active + move.recovery - 1 / 120), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('angelikaRehearsalKick', time, moves).cel;
  assert.equal(cel(0).pose, 1, 'the preparation draws rear-load');
  assert.equal(cel(move.windup).pose, 2, 'the contact draws the rehearsal-kick cel');
  assert.equal(cel(move.windup + move.active + 0.10 - 0.01).pose, 2, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.10 + 0.14 - 0.01).pose, 1, 'the return replays rear-load');
  assert.equal(cel(move.windup + move.active + 0.10 + 0.14 + 0.01).pose, 0, 'the finish settles into idle-a');
});

test('the planted kick starts at the arena wall and lands at its calibrated close contact gap', () => {
  const walled = branch('p1', 140);
  walled.me.x = WALL_X;
  walled.me.facing = 1;
  walled.other.x = WALL_X - 140;
  walled.other.facing = -1;
  step(walled, rearKickPress());
  assert.equal(actionKind(walled), 'angelikaRehearsalKick', 'the wall keeps the start');
  let maxX = walled.me.x;
  for (let i = 0; i < 240 && walled.me.action !== null; i++) {
    step(walled, idleFightInput());
    maxX = Math.max(maxX, walled.me.x);
  }
  assert.ok(maxX <= WALL_X + 1e-9, 'the planted root never pushes through the wall');
  assert.equal(walled.me.action, null, 'the walled kick still ends');
  walled.round.dispose();

  const close = branch('p1', 280);
  const hp0 = close.other.hp;
  const events = [step(close, rearKickPress()), ...drain(close)].flat();
  assert.equal(actionKind(close), undefined);
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaRehearsalKick').length, 1,
    'the calibrated zone reaches a body at its close contact gap');
  assert.equal(close.other.hp, hp0 - 12, 'the close contact applies its single damage');
  close.round.dispose();
});

test('the standing guard blocks the mid kick and a whiff leaves a reusable recovery', () => {
  const b = branch('p1');
  for (let i = 0; i < 12; i++) step(b, idleFightInput(), frame({ block: true }));
  assert.equal(b.other.blocking, true, 'the Boxer holds the standing guard');
  const hp0 = b.other.hp, guard0 = b.other.guard, facing = b.other.facing;
  step(b, rearKickPress(), frame({ block: true }));
  assert.equal(actionKind(b), 'angelikaRehearsalKick');
  const events = drain(b, frame({ block: true }));
  assert.equal(events.filter(event => event.type === 'block' && event.attack === 'angelikaRehearsalKick').length, 1,
    'the held standing guard resolves the mid kick once');
  assert.equal(events.filter(event => event.type === 'hit').length, 0, 'the guard takes no hit');
  assert.equal(b.other.hp, hp0, 'a blocked rehearsal kick scores no health');
  assert.ok(b.other.guard < guard0, 'the guard meter pays');
  assert.equal(b.other.facing, facing, 'the block never swaps sides');
  b.round.dispose();

  const far = branch('p1', 520);
  const farHp = far.other.hp;
  step(far, rearKickPress());
  assert.equal(actionKind(far), 'angelikaRehearsalKick', 'the whiff press still starts the rehearsal kick');
  const whiff = drain(far);
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the rehearsal kick cannot reach the out-of-range target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.other.hp, farHp, 'the whiff scores nothing');
  far.other.x = far.me.x + far.me.facing * 280;
  step(far, rearKickPress());
  assert.equal(actionKind(far), 'angelikaRehearsalKick', 'the recovered seat can start the rehearsal kick again');
  assert.equal(drain(far).filter(event => event.type === 'hit' && event.attack === 'angelikaRehearsalKick').length, 1, 'the second kick press lands');
  far.round.dispose();
});

test('every refused stance, direction and button leaves the buffer and side selector untouched', () => {
  const b = branch('p1');
  const hand0 = handOf(b);
  const heavy0 = seatRuntime(b.s, b.seat).heavyHand;
  for (const [label, sample] of [
    // The held-Down Rear Kick press now takes the #1101 crouched sweep
    // route (its own spec), so the held-crouch case below keeps the guard
    // alongside the kick.
    ['held guard', frame({ block: true }, [press('rearKick')])],
    ['held down+guard', frame({ down: true, block: true }, [press('rearKick')])],
    ['held left', frame({ left: true }, [press('rearKick')])],
    ['held right', frame({ right: true }, [press('rearKick')])],
    ['held up', frame({ up: true }, [press('rearKick')])],
    ['lead kick under guard', frame({ block: true }, [press('leadKick')])],
    // The plain Light press starts the staged far-hand backhand (#1094) and
    // the plain Heavy press the standing shoulder bump (#1095), so the
    // refused Light and Heavy cases keep the guard: the plain presses have
    // their own specs.
    ['light under guard', frame({ block: true }, [press('light')])],
    ['heavy under guard', frame({ block: true }, [press('heavy')])],
  ] as const) {
    step(b, sample);
    assert.equal(b.me.action, null, `${label}: the press starts nothing`);
    assert.equal(b.s.buffered ?? null, null, `${label}: the refused press buffers nothing`);
    assert.equal(handOf(b), hand0, `${label}: the refused press never advances the side selector`);
    assert.equal(seatRuntime(b.s, b.seat).heavyHand, heavy0, `${label}: the refused press never changes the heavy hand`);
    // Flush the directional-history window between isolated refusal cases so
    // a Back case followed by a Forward case never forms a special chord.
    for (let i = 0; i < 60; i++) step(b, idleFightInput());
  }
  // The airborne Rear Kick press never leaks into the standing kick.
  const airborne = createFightState('street', false, {
    p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'human' },
  }, FIGHTERS);
  airborne.phase = 'fighting';
  airborne.countdown = 0;
  airborne.player.y = 200;
  const air = new FightSession('street', false, airborne, undefined, undefined, FIGHTERS);
  air.stepFrame(frame({}, [press('rearKick')]));
  assert.equal(air.state.player.action, null, 'an airborne Rear Kick press starts nothing');
  assert.equal(seatRuntime(air.state as unknown as Fight, 'p1').lightHand, 'jab', 'the air press leaves the side selector untouched');
  air.dispose();
  b.round.dispose();
});

test('the rehearsal kick never moves the Light hand selector or the generic heavy hand', () => {
  for (const [startingHand, startingHeavy] of [['jab', 'left'], ['cross', 'right']] as const) {
    const b = branch('p1');
    (seatRuntime(b.s, b.seat) as unknown as { lightHand: 'jab' | 'cross' }).lightHand = startingHand;
    (seatRuntime(b.s, b.seat) as unknown as { heavyHand: 'left' | 'right' }).heavyHand = startingHeavy;
    step(b, rearKickPress());
    assert.equal(actionKind(b), 'angelikaRehearsalKick');
    assert.equal(handOf(b), startingHand, `${startingHand}: the kick start leaves the light hand where it was`);
    assert.equal(seatRuntime(b.s, b.seat).heavyHand, startingHeavy, `${startingHand}: the generic heavy hand stays untouched`);
    const events = drain(b);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${startingHand}: the kick lands once`);
    assert.equal(handOf(b), startingHand, `${startingHand}: the recovery still leaves the light side selector alone`);
    assert.equal(seatRuntime(b.s, b.seat).heavyHand, startingHeavy, `${startingHand}: the recovery leaves the heavy hand alone`);
    b.round.dispose();
  }
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1');
  step(b, rearKickPress());
  const first = drain(b);
  assert.equal(first.filter(event => event.type === 'hit' && event.attack === 'angelikaRehearsalKick').length, 1, 'the first round lands once');
  assert.equal(b.other.hp, combatData.fighters.player.hp - 12, 'the first round applies its one damage');
  b.round.dispose();
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  assert.equal(handOf(retry), 'jab', 'the rebuilt round restores the shared hand selector');
  assert.equal(retry.other.hp, retry.other.maxHp, 'the rebuilt round restores health');
  step(retry, rearKickPress());
  const events = drain(retry);
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaRehearsalKick').length, 1, 'the retry lands exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 12, 'the retry scores the same single damage');
  retry.other.x = retry.me.x + retry.me.facing * 280;
  step(retry, rearKickPress());
  assert.equal(actionKind(retry), 'angelikaRehearsalKick', 'the recovered kick starts again');
  assert.equal(drain(retry).filter(event => event.type === 'hit' && event.attack === 'angelikaRehearsalKick').length, 1, 'the repeated kick lands once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 24, 'both kicks apply their single damage');
  retry.round.dispose();
});

test('the registered clip binds its exact pose set and the recoil envelope of the same drawing', () => {
  for (const pose of [0, 1, 2]) {
    const binding = registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaRehearsalKick', pose);
    assert.equal(binding.set, 'angelikaRehearsalKick');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'angelikaRehearsalKick', entry: pose });
  }
  assert.throws(() => registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaRehearsalKick', 3), /outside its registered/,
    'the three-cel clip draws no pose beyond its own set');
  const recoil = celAt('angelikaRehearsalKick', move.windup + move.active + 0.001, moves).cel;
  assert.equal(recoil.pose, 2, 'the recoil reuses the contact drawing');
  assert.deepEqual(recoil.hurt, combatData.geometry.angelikaRehearsalKick[2], 'the recoil collides with the same measured envelope');
});

test('partial installations keep the Rear Kick refused and the base controls answer', () => {
  const base = FIGHTERS.descriptor('angelika');
  const withoutKick = {
    ...base,
    id: 'angelika-no-rear-kick',
    commands: [] as const,
    grants: base.grants.filter(grant => grant !== 'angelikaRehearsalKick') as readonly VoluntaryAbility[],
  };
  const registry = defineFighterRegistry([withoutKick, FIGHTERS.descriptor('boxer')]);
  const b = branch('p1', 150, { id: 'angelika-no-rear-kick', registry });
  step(b, rearKickPress());
  assert.equal(b.me.action, null, 'a seat without the grant refuses the Rear Kick press');
  for (let i = 0; i < 12; i++) step(b, frame({ block: true }));
  assert.equal(b.me.blocking, true, 'the base block still answers on the partial installation');
  b.round.dispose();
});
