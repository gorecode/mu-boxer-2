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
import { lightHandOf, meleeRoute } from '../src/fight/commands.ts';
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
 * Angelika's standing Heavy shoulder bump «Мы закрыты!» (#1095): the
 * three-cel `angelikaShoulderBump` clip of the pinned normals package answers
 * the plain neutral standing Heavy press through the shared standing melee
 * route. The reused idle-a opens, the heavy-load preparation stays inactive,
 * the front shoulder meets one blockable mid contact at the marked contact
 * while the short 8 preview-px lunge maps to the world advance and the body
 * separation and wall cap every step, and the return replays heavy-load then
 * idle-a. The Heavy leaves the standing Light hand selector and the generic
 * heavy hand untouched; the named CPU proof stays #1091 and public release
 * #1090.
 */
const CLOSE = 150;
const PACKED = 140;
const FAR = 420;
const STANDING_CROWN = 313.7;
const PREVIEW_OFFSET = 8;
const RAW_WORLD_ADVANCE = 11.111;
const WORLD_ADVANCE = RAW_WORLD_ADVANCE * ANGELIKA_X_SCALE;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string;
  decoded_rgba_sha256: string; decoded_alpha_sha256: string; decoded_opaque_rgba_sha256: string;
  rgba_matches_source: boolean; bbox: number[];
  transparent: number; sole_above_anchor: number; crown: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale: number;
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  pose_bounds: { facingRight: { front: number; back: number; top: number; bottom: number }; facingLeft: { front: number; back: number; top: number; bottom: number } };
  contact_scene?: { x: number; height: number };
  shoulder_box?: { left: number; bottom: number; right: number; top: number };
  hit?: Array<{ left: number; bottom: number; right: number; top: number }>;
  preview_offset_px?: number;
  world_advance?: number;
}

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-shoulder-bump-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/angelika/normals-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const baseSums = new Map(readFileSync(new URL('../../handoff/fighters/angelika/base-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const pinned = JSON.parse(readFileSync(new URL('../../handoff/fighters/angelika/normals-v1/registration.json', import.meta.url), 'utf8')) as {
  previewCamera: { worldToPreviewPx: number };
  frames: Record<string, { file: string; anchor: number[]; scale: number; contact?: number[]; stanceReference?: string; reuse?: string }>;
  moves: Record<string, { previewTimeline: Array<{ pose: string; previewOffsetX: number }> }>;
};
const move = moves.angelikaShoulderBump;
const IDLE = combatData.geometry.angelika;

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
const heavyPress = (): FightInput => frame({}, [press('heavy')]);
/** The shoulder bump's own catalog action: the neutral standing Heavy route now belongs to the Overhead Crack (#1185). */
const bumpStart = (): FightInput => frame({}, [{ type: 'attack', kind: 'angelikaShoulderBump' }]);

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
function branch(seat: 'p1' | 'p2', gap = CLOSE, options: { id?: string; registry?: typeof FIGHTERS } = {}): Branch {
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

/** Steps the clip to its end on idle samples and returns every event it produced. */
function drain(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 200 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the shoulder bump ends its clip');
  return events;
}

const actionKind = (b: Branch): string | undefined => b.me.action?.kind;

test('the standing Heavy joins the catalog on the shared standing route with the measured heavy tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 177, 'the standing Heavy shoulder bump moves the rules identity');
  assert.equal((ATTACK_IDS as readonly string[]).includes('angelikaShoulderBump'), true, 'the shoulder bump is a catalog attack');
  assert.deepEqual(ANGELIKA_ATTACK_IDS, ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'], 'the staged kit names all sixteen staged attacks');
  assert.deepEqual(fighterAttackGrants('angelika'), ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'], 'Angelika owns the sixteen staged attacks');
  assert.deepEqual(meleeRoute('angelikaShoulderBump'), { stance: 'standing', entry: 'standalone', transition: 'hold' },
    'the shoulder bump is one standalone standing route that holds its stance');
  assert.equal(lightHandOf('angelikaShoulderBump'), null, 'the heavy shoulder bump takes no standing Light hand slot');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('angelikaShoulderBump')), false,
    'the shoulder bump joins no recipe');
  assert.equal(spriteSets.angelikaShoulderBump.count, 3, 'the registered set carries the reused idle, heavy-load and shoulder-bump contact');
  const clip = registeredClip(ANGELIKA_POSE_REGISTRATION, 'angelikaShoulderBump');
  assert.equal(clip.set, 'angelikaShoulderBump');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds idle-a, heavy-load and the shoulder-bump contact');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length === 4, `cel ${binding.frame}: the measured standing envelope has four bands`);
    assert.deepEqual(boxes, combatData.geometry.angelikaShoulderBump[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  assert.equal(manifest.angelikaShoulderBump[0], manifest.angelika[0], 'the clip opens with the exact base idle-a registration');
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 1, 0], 'the rhythm: heavy-load, contact, recoil on the contact drawing, heavy-load return, idle');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.14, 0.10, 0.10, 0.14, 0.10], 'the pinned preview rhythm and heavy recovery');
  assert.equal(move.windup, 0.14);
  assert.equal(move.active, 0.10);
  assert.ok(Math.abs(move.recovery - 0.34) < 1e-9, `the recoil and return sum to the tuned recovery (${move.recovery})`);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.damage, 14, 'the shoulder bump joins the shared heavy damage row');
  assert.equal(move.level, 'mid', 'the shoulder bump is one blockable mid');
  assert.equal(move.push, 36);
  assert.equal(move.hitstun, 0.42);
  assert.deepEqual(move.stop, [0.055, 0.085]);
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.lift, 0);
  assert.deepEqual(move.advance, [0, WORLD_ADVANCE, WORLD_ADVANCE, WORLD_ADVANCE, WORLD_ADVANCE],
    'the 8 preview-px lunge starts on the active contact cel and holds its world advance');
  assert.equal('slide' in combatData.moves.angelikaShoulderBump, false, 'no slide travel is declared');
  assert.equal(move.range, move.cels[1]!.hit[0]!.right + 65, 'the catalog reach follows the active shoulder zone');
  assert.deepEqual(move.cels[1]!.hit, scaleAngelikaBoxes(ledger[2]!.hit!, 'stand'), 'the calibrated front-shoulder zone rides the active cel');
  for (const index of [0, 2, 3, 4]) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: preparation, recoil and return carry no active box`);
  const light = moves.angelikaToeNudge;
  assert.ok(move.windup > light.windup, 'the standing Heavy commits a longer tell than the standing Lead Kick');
  assert.ok(move.recovery > light.recovery, 'the standing Heavy holds a longer punishable exit than the standing Lead Kick');
  assert.ok(move.windup + move.active + move.recovery > light.windup + light.active + light.recovery,
    'the whole Heavy commits longer than the standing light nudge');
});

test('the approved cels are certified against the pinned normals package, checksums and the lossless ledger', () => {
  assert.deepEqual(ledger.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(ledger.map(entry => entry.pose), ['idle-a', 'heavy-load', 'shoulder-bump']);
  assert.deepEqual(ledger.map(entry => entry.id),
    ['angelika-shoulder-bump-idle-a', 'angelika-shoulder-bump-heavy-load', 'angelika-shoulder-bump-shoulder-bump']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'angelikaShoulderBump');
    assert.equal(entry.source_revision, '296c881d02e91ff0226b3594fd10f9af1b8e09d4', `${entry.id}: the pinned normals revision`);
    assert.equal(entry.rgba_matches_source, true, `${entry.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${entry.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${entry.id}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/angelika/normals-v1/', '')), `${entry.id}: matches the pinned checksum`);
    const frame = manifest.angelikaShoulderBump[entry.index]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: entry.registration.width, height: entry.registration.height, anchorX: entry.registration.anchorX, anchorY: entry.registration.anchorY, scale: entry.registration.scale },
      `${entry.id}: runtime manifest registration`,
    );
    const sourceFrame = pinned.frames[entry.pose]!;
    assert.deepEqual([frame.anchorX, frame.anchorY, frame.scale], sourceFrame.anchor.concat(sourceFrame.scale) as unknown as number[],
      `${entry.id}: keeps the pinned handoff anchor and scale verbatim`);
    if (entry.pose === 'idle-a') {
      assert.equal(sourceFrame.reuse, 'idle-a');
      assert.equal(entry.source_sha256, baseSums.get('poses/idle-a.png'), 'the opening idle cel is the base-kit idle-a drawing');
    } else {
      assert.equal(sourceFrame.stanceReference, 'idle-a', `${entry.id}: the kit standing stance reference`);
    }
    const bytes = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${entry.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256, `${entry.id}: runtime hash`);
    assert.deepEqual(combatData.geometry.angelikaShoulderBump[entry.index], scaleAngelikaBoxes(entry.hurt, 'stand'), `${entry.id}: geometry table matches the ledger`);
    assert.equal(Math.abs(entry.sole_above_anchor) <= 8, true, `${entry.id}: anchor keeps the slippers on the ground line`);
    assert.ok(entry.crown <= STANDING_CROWN, `${entry.id}: the heavy cels stay at or below the standing crown`);
    assert.ok(entry.pose_bounds.facingRight.back > 60, `${entry.id}: the figure keeps its back extent, the root stays planted`);
  }
  const idle = ledger[0]!;
  assert.equal(idle.source_sha256, 'dbb78e822916319a14e0ba14ec393bde9686b86b979d49eec3b0aebdfdd5856e', 'the opening cel is the base kit idle-a drawing');
  assert.deepEqual(scaleAngelikaBoxes(idle.hurt, 'stand'), IDLE, 'the reused idle cel keeps the calibrated base standing envelope');
  assert.equal(idle.runtime_sha256, createHash('sha256').update(readFileSync(new URL('../public/art/fight/angelika-0.webp', import.meta.url))).digest('hex'),
    'the reused idle runtime is byte-identical to the base export');
  assert.deepEqual(manifest.angelikaShoulderBump[0], manifest.angelika[0], 'the runtime manifest reuses the base idle frame exactly');
  const prep = ledger[1]!;
  const contact = ledger[2]!;
  assert.ok(prep.crown <= STANDING_CROWN && contact.crown <= STANDING_CROWN, 'the preparation and contact keep the standing kit height');
  assert.ok(contact.pose_bounds.facingRight.front > prep.pose_bounds.facingRight.front + 4,
    'the shoulder bump drives the front shoulder past the loaded preparation');
  assert.equal(contact.hurt[0]!.bottom, 0, 'the contact envelope starts at the ground line');
});

test('the active zone follows the measured front shoulder at the marked contact and the preview lunge', () => {
  const contact = ledger[2]!;
  const sourceContact = pinned.frames['shoulder-bump']!.contact!;
  assert.deepEqual(sourceContact, [886, 415], 'the pinned registration names the shoulder contact marker');
  const expectedX = Number(((sourceContact[0]! - 418.913) * 0.183).toFixed(1));
  const expectedHeight = Number(((1692 - sourceContact[1]!) * 0.183).toFixed(1));
  assert.deepEqual(contact.contact_scene, { x: expectedX, height: expectedHeight }, 'the scene contact maps the pinned anchor and scale');
  const zone = contact.hit![0]!;
  assert.ok(zone.left <= expectedX && expectedX <= zone.right && zone.bottom <= expectedHeight && expectedHeight <= zone.top,
    'the active zone covers the pinned contact marker');
  assert.deepEqual(zone, contact.shoulder_box, 'the active zone is the measured front shoulder at the contact marker');
  assert.ok(zone.left >= 40 && zone.right <= 100, 'the shoulder zone stays on the front half of the body');
  assert.ok(zone.bottom >= 190 && zone.top <= 270, 'the shoulder zone stays at chest-to-shoulder height');
  assert.ok(zone.top - zone.bottom >= 40 && zone.right - zone.left >= 25, 'the shoulder region spans the visible front shoulder');
  const envelope = contact.hurt;
  for (let i = 1; i < envelope.length; i++) assert.equal(envelope[i]!.bottom, envelope[i - 1]!.top, `band ${i} continues the envelope`);
  assert.equal(envelope[0]!.bottom, 0, 'the envelope starts at the ground line');
  const strikeEnvelope = combatData.geometry.angelikaShoulderBump[2]!;
  assert.ok(Math.max(...strikeEnvelope.map(box => box.right)) > Math.max(...IDLE.map(box => box.right)) - 10 * ANGELIKA_X_SCALE,
    'the leaning shoulder keeps the kit front extent');
  const contactTimeline = pinned.moves['shoulder-bump']!.previewTimeline.find(entry => entry.pose === 'shoulder-bump')!;
  assert.equal(contactTimeline.previewOffsetX, PREVIEW_OFFSET, 'the pinned contact frame carries the 8 preview-px lunge');
  assert.equal(contact.preview_offset_px, PREVIEW_OFFSET);
  assert.equal(contact.world_advance, RAW_WORLD_ADVANCE);
  const expectedAdvance = Number((PREVIEW_OFFSET / pinned.previewCamera.worldToPreviewPx).toFixed(3));
  assert.equal(contact.world_advance, expectedAdvance);
  assert.equal(expectedAdvance, RAW_WORLD_ADVANCE);
  assert.ok(Math.abs(RAW_WORLD_ADVANCE * pinned.previewCamera.worldToPreviewPx - PREVIEW_OFFSET) < 0.01,
    'the world advance maps to the pinned 8 preview-px lunge at the 0.72 camera');
});

test('the staged descriptor, guide and Animation Viewer list the standing Heavy shoulder bump', () => {
  const d = FIGHTERS.descriptor('angelika');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy and Lead Kick buttons answer the staged attacks');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'], 'the base controls and all sixteen staged attacks are granted');
  assert.equal(fighterPubliclyPickable('angelika'), true, 'the released identity joins the public pickers (#1090)');
  const profile = humanProfile('angelika');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Light, Heavy and Lead Kick buttons are the declared attack commands');
  assert.equal(profile.jump, false);
  assert.equal(profile.dodge, false);
  const route = versusGuideEntries('angelika', FIGHTERS).filter(entry => entry.move === 'angelikaShoulderBump');
  assert.equal(route.length, 0, 'the neutral standing Heavy row belongs to the Overhead Crack (#1185), not to the bump');
  const crack = versusGuideEntries('angelika', FIGHTERS).filter(entry => entry.move === 'angelikaOverheadCrack');
  assert.equal(crack.length, 1, 'the seat guide lists exactly one Overhead Crack');
  assert.deepEqual(crack[0]!.steps, [{ button: 'heavy' }], 'the guide route is the plain neutral Heavy press');
  assert.equal(crack[0]!.copy.ru.label, 'Хлопок сверху');
  assert.equal(crack[0]!.copy.en.label, 'Overhead Crack');
  const viewer = characterById('angelika');
  const scene = viewer.scenes.find(entry => entry.id === 'angelikaShoulderBump');
  assert.ok(scene, 'the Animation Viewer stages the shoulder-bump scene');
  assert.equal(scene!.label, 'Мы закрыты!', 'the viewer card carries the pinned move name');
  assert.equal(scene!.kind, 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff'], 'the staged opponent declares the guard outcomes');
  assert.deepEqual(viewer.scenes.map(entry => entry.id),
    ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaCrouchElbow', 'angelikaShoulderBump', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko'],
    'the viewer exposes the staged attacks and every base state');
});

test('the catalog action starts the shoulder bump in both seats and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, heavyPress());
    assert.equal(actionKind(b), 'angelikaOverheadCrack', `${seat}: the plain neutral Heavy now starts the Overhead Crack (#1185)`);
    for (let i = 0; i < 400 && b.me.action !== null; i++) step(b, idleFightInput());
    assert.equal(b.me.action, null, `${seat}: the Overhead Crack completes into the stance`);
    step(b, bumpStart());
    assert.equal(actionKind(b), 'angelikaShoulderBump', `${seat}: the shoulder bump starts from its own catalog action`);
    assert.notEqual(actionKind(b), 'heavy', `${seat}: the generic heavy move is never started beside it`);
    assert.equal((b.me.action as { chain?: number } | null)?.chain, 0, `${seat}: the shoulder bump opens a fresh standalone action`);
    assert.equal(b.me.crouch, false, `${seat}: the Heavy plays from the standing stance`);
    const sprite = idleFallbackSprite('angelika', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, 'angelikaShoulderBump', `${seat}: the clip draws its own registered set`);
    assert.equal(sprite.index, 1, `${seat}: the windup draws the heavy-load preparation`);
    const events = drain(b);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaShoulderBump').length, 1, `${seat}: exactly one contact per execution`);
    assert.equal(events.find(event => event.type === 'hit' && event.attack === 'angelikaShoulderBump')!.power, 14, `${seat}: the bump keeps its heavy damage`);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'heavy').length, 0, `${seat}: no generic heavy contact resolves`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 14, `${seat}: the damage applies once`);
    assert.equal(b.me.action, null, `${seat}: the bump completes into the stance`);
    assert.equal(b.me.crouch, false, `${seat}: the stance stays standing after the move`);
    b.round.dispose();
  }
});

test('the contact lives exactly inside the active window, keeps the target grounded and respects the advance separation', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const rootX = b.me.x, otherX = b.other.x, facing = b.me.facing;
    let batch = step(b, bumpStart());
    assert.equal(actionKind(b), 'angelikaShoulderBump');
    let sawHit = false;
    let forward = 0;
    const batchEvents: FightEvent[] = [];
    while (b.me.action !== null) {
      const time = b.me.action.time;
      const inWindow = time >= move.windup - 1e-9 && time < move.windup + move.active - 1e-9;
      for (const event of batch) {
        if (event.type !== 'hit') continue;
        sawHit = true;
        assert.equal(event.attack, 'angelikaShoulderBump');
        assert.ok(inWindow, `${seat}: the contact lands inside the active window (t=${time.toFixed(4)})`);
      }
      batch = step(b, idleFightInput());
      forward = Math.max(forward, (b.me.x - rootX) * facing);
    }
    for (const event of batch) if (event.type === 'hit') { sawHit = true; batchEvents.push(event); }
    assert.equal(sawHit, true, `${seat}: the shoulder bump connects`);
    assert.equal(batchEvents.filter(event => event.type === 'hit').length, 0, `${seat}: no contact resolves after the clip`);
    assert.equal(b.other.maxHp - b.other.hp, 14, `${seat}: the single contact applies once`);
    assert.equal(b.other.y, 0, `${seat}: the mid keeps the target grounded`);
    for (let i = 0; i < 100 && b.other.reaction !== null; i++) step(b, idleFightInput());
    assert.equal(b.other.reaction, null, `${seat}: the heavy hurt reaction clears`);
    const away = (b.other.x - otherX) * facing;
    assert.ok(away > 0, `${seat}: the push moves the target away (${away.toFixed(2)})`);
    assert.ok(forward > WORLD_ADVANCE - 0.5 && forward <= WORLD_ADVANCE + 0.01,
      `${seat}: the contact lunge advances at the pinned world offset (${forward.toFixed(2)})`);
    assert.ok(Math.abs(b.other.x - b.me.x) >= PACKED - 1e-6,
      `${seat}: the pair ends at or beyond the shared body separation`);
    b.round.dispose();
  }
  assert.equal(strikeAt('angelikaShoulderBump', 0), -1);
  assert.equal(strikeAt('angelikaShoulderBump', move.windup - 1 / 120), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('angelikaShoulderBump', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('angelikaShoulderBump', move.windup + move.active - 1 / 120), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('angelikaShoulderBump', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('angelikaShoulderBump', move.windup + move.active + move.recovery - 1 / 120), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('angelikaShoulderBump', time, moves).cel;
  assert.equal(cel(0).pose, 1, 'the preparation draws heavy-load');
  assert.equal(cel(move.windup).pose, 2, 'the contact draws shoulder-bump');
  assert.equal(cel(move.windup + move.active).pose, 2, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.01).pose, 2, 'the recoil still holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.10 + 0.01).pose, 1, 'the return replays heavy-load');
  assert.equal(cel(move.windup + move.active + move.recovery - 0.01).pose, 0, 'the finish settles into idle-a');
});

test('the committed advance stops at the shared body separation and the arena wall', () => {
  // A packed invulnerable target holds the normal 140 px body separation: the
  // lunge cannot walk through the target and the action still plays its clip.
  const packed = branch('p1', PACKED);
  packed.other.invulnerable = 10;
  const packedX = packed.me.x;
  step(packed, bumpStart());
  assert.equal(actionKind(packed), 'angelikaShoulderBump', 'the packed start still plays');
  let packedForward = 0;
  for (let i = 0; i < 200 && packed.me.action !== null; i++) {
    step(packed, idleFightInput());
    packedForward = Math.max(packedForward, (packed.me.x - packedX) * packed.me.facing);
  }
  assert.ok(packedForward < 0.5, `the advance never crosses the shared body separation (${packedForward.toFixed(2)})`);
  assert.equal(packed.me.action, null, 'the packed bump still ends');
  packed.round.dispose();

  // At a 150 px gap with an invulnerable target the advance caps at 10 px so
  // the pair stays exactly at the shared 140 px separation.
  const capped = branch('p1', 150);
  capped.other.invulnerable = 10;
  const cappedX = capped.me.x;
  step(capped, bumpStart());
  assert.equal(actionKind(capped), 'angelikaShoulderBump');
  let cappedForward = 0;
  for (let i = 0; i < 200 && capped.me.action !== null; i++) {
    step(capped, idleFightInput());
    cappedForward = Math.max(cappedForward, (capped.me.x - cappedX) * capped.me.facing);
  }
  assert.ok(cappedForward > 9.9 && cappedForward <= 10.01,
    `the body separation caps the advance at the remaining 10 px (${cappedForward.toFixed(2)})`);
  assert.equal(capped.me.action, null);
  capped.round.dispose();

  // Against the arena wall the advance clamps at the wall and never pushes past it.
  const wallX = combatData.arena.maxX;
  const walled = branch('p1', FAR);
  walled.me.x = wallX; walled.me.facing = 1;
  walled.other.x = wallX - 260; walled.other.facing = -1;
  walled.other.invulnerable = 10;
  step(walled, bumpStart());
  assert.equal(actionKind(walled), 'angelikaShoulderBump', 'the wall keeps the start');
  let maxX = walled.me.x;
  for (let i = 0; i < 200 && walled.me.action !== null; i++) {
    step(walled, idleFightInput());
    maxX = Math.max(maxX, walled.me.x);
  }
  assert.ok(maxX <= wallX + 1e-9, 'the lunge never pushes through the arena wall');
  assert.equal(walled.me.action, null, 'the walled bump still ends');
  walled.round.dispose();
});

test('the standing guard holds the single mid contact and the whiff leaves a usable recovery', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const blocked = branch(seat);
    const facingBefore = blocked.other.facing;
    const guardFrame = frame({ block: true });
    for (let i = 0; i < 12; i++) step(blocked, idleFightInput(), guardFrame);
    assert.equal(blocked.other.blocking, true, `${seat}: the Boxer holds the standing guard`);
    const hp0 = blocked.other.hp;
    const guard0 = blocked.other.guard;
    step(blocked, bumpStart(), guardFrame);
    assert.equal(actionKind(blocked), 'angelikaShoulderBump');
    const events = drain(blocked, guardFrame);
    assert.equal(events.filter(event => event.type === 'block' && event.attack === 'angelikaShoulderBump').length, 1, `${seat}: the mid is blocked once`);
    assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat}: the blocked bump takes no hit`);
    assert.equal(blocked.other.hp, hp0, `${seat}: a blocked bump scores no health damage`);
    assert.ok(blocked.other.guard < guard0, `${seat}: the guard meter pays for the block`);
    assert.equal(blocked.other.facing, facingBefore, `${seat}: the block never swaps sides`);
    blocked.round.dispose();

    const lowBlocked = branch(seat);
    const lowGuard = frame({ block: true, down: true });
    for (let i = 0; i < 12; i++) step(lowBlocked, idleFightInput(), lowGuard);
    const lowHp = lowBlocked.other.hp;
    step(lowBlocked, bumpStart(), lowGuard);
    assert.equal(actionKind(lowBlocked), 'angelikaShoulderBump');
    const lowEvents = drain(lowBlocked, lowGuard);
    assert.equal(lowEvents.filter(event => event.type === 'block' && event.attack === 'angelikaShoulderBump').length, 0,
      `${seat}: the calibrated high shoulder passes over a crouching guard`);
    assert.equal(lowEvents.filter(event => event.type === 'hit' && event.attack === 'angelikaShoulderBump').length, 0,
      `${seat}: the crouching guard takes no shoulder contact`);
    assert.equal(lowBlocked.other.hp, lowHp, `${seat}: the low guard takes no damage from the high shoulder`);
    lowBlocked.round.dispose();
  }

  const far = branch('p1', FAR);
  const hp0 = far.other.hp, farX = far.other.x;
  step(far, bumpStart());
  assert.equal(actionKind(far), 'angelikaShoulderBump', 'the whiff start still plays the shoulder bump');
  const whiff = drain(far);
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the bump cannot reach the far target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.other.hp, hp0, 'the whiff scores nothing');
  assert.equal(far.other.x, farX, 'the whiff displaces nobody');
  assert.equal(far.me.action, null, 'the whiff completes its real recovery');
  // The recovery is usable: a fresh Heavy press from the recovered seat lands.
  far.other.x = far.me.x + far.me.facing * CLOSE;
  step(far, bumpStart());
  assert.equal(actionKind(far), 'angelikaShoulderBump', 'the recovered seat can start the shoulder bump again');
  assert.equal(drain(far).filter(event => event.type === 'hit' && event.attack === 'angelikaShoulderBump').length, 1, 'the recovered press lands once');
  far.round.dispose();
});

test('refused stances and directions leave the buffer untouched, and a denied press never advances the Light selector', () => {
  const b = branch('p1');
  const handBefore = seatRuntime(b.s, b.seat).lightHand;
  const buffer = () => seatRuntime(b.s, b.seat).buffered;
  // The held-Down Heavy press belongs to Crouch Elbow and relative Left
  // (Back) + Heavy to Lash Backhand (#1186), so the refusals here cover the
  // remaining non-route directions, both sides and the guard.
  for (const [label, sample] of [
    ['held guard + Heavy', frame({ block: true }, [press('heavy')])],
    ['Up + Heavy', frame({ up: true }, [press('heavy')])],
    ['Right + Heavy', frame({ right: true }, [press('heavy')])],
    ['Both sides + Heavy', frame({ left: true, right: true }, [press('heavy')])],
  ] as const) {
    const one = branch('p1');
    step(one, sample);
    assert.equal(one.me.action, null, `${label}: the press starts nothing`);
    assert.equal(seatRuntime(one.s, one.seat).buffered, null, `${label}: the refused press buffers nothing`);
    step(one, idleFightInput());
    one.round.dispose();
  }
  // Releasing the crouch and pressing Heavy on the same transition still
  // refuses until the held stance has released on a later step.
  step(b, frame({ down: true }));
  assert.equal(b.me.crouch, true, 'the held Down enters the declared crouch');
  step(b, heavyPress());
  assert.equal(b.me.action, null, 'the standing press on the release transition answers nothing');
  assert.equal(buffer(), null, 'the release-transition press buffers nothing');
  step(b, idleFightInput());
  assert.equal(b.me.crouch, false, 'the released Down leaves the crouch');
  assert.equal(seatRuntime(b.s, b.seat).lightHand, handBefore,
    'the refused presses never move the standing Light selector');
  step(b, bumpStart());
  assert.equal(actionKind(b), 'angelikaShoulderBump', 'the catalog action answers the shoulder bump on the next step');
  drain(b);
  assert.equal(seatRuntime(b.s, b.seat).lightHand, handBefore,
    'the completed Heavy leaves the standing Light selector untouched');
  b.round.dispose();

  const airborne = createFightState('street', false, {
    p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'human' },
  }, FIGHTERS);
  airborne.phase = 'fighting';
  airborne.countdown = 0;
  airborne.player.y = 200;
  const air = new FightSession('street', false, airborne, undefined, undefined, FIGHTERS);
  air.stepFrame(heavyPress());
  assert.equal(air.state.player.action, null, 'an airborne Heavy press starts nothing');
  air.dispose();
});

test('the Heavy leaves the Light hand alternation untouched and the crouching Light still answers', () => {
  const b = branch('p1', CLOSE);
  const runtime = seatRuntime(b.s, b.seat).lightHand;
  step(b, bumpStart());
  assert.equal(actionKind(b), 'angelikaShoulderBump');
  assert.equal(seatRuntime(b.s, b.seat).lightHand, runtime, 'the Heavy start leaves the Light selector alone');
  drain(b);
  assert.equal(seatRuntime(b.s, b.seat).lightHand, runtime, 'the Heavy recovery leaves the Light selector alone');
  const downLight = frame({ down: true }, [press('light')]);
  step(b, downLight);
  assert.equal(actionKind(b), 'angelikaCrouchShoo', 'the held-Down Light still starts the crouching palm shove');
  for (let i = 0; i < 200 && b.me.action !== null; i++) step(b, frame({ down: true }));
  b.round.dispose();
});

test('a partial installation keeps the kit self-contained', () => {
  const base = FIGHTERS.descriptor('angelika');
  const noBump = { ...base, id: 'angelika-no-bump', grants: base.grants.filter(grant => grant !== 'angelikaShoulderBump' && grant !== 'angelikaOverheadCrack') as readonly VoluntaryAbility[] };
  const noBumpRegistry = defineFighterRegistry([noBump, FIGHTERS.descriptor('boxer')]);
  const a = branch('p1', CLOSE, { id: noBump.id, registry: noBumpRegistry });
  const hp0 = a.other.hp;
  step(a, heavyPress());
  assert.equal(a.me.action, null, 'the plain Heavy press starts nothing without the grant');
  for (let i = 0; i < 30; i++) step(a, idleFightInput());
  assert.equal(a.other.hp, hp0, 'the refused press scores nothing');
  assert.equal(a.me.action, null, 'no stale action follows the refused press');
  a.round.dispose();
});

test('a fresh round carries neither the action nor duplicate damage', () => {
  const b = branch('p1');
  step(b, bumpStart());
  const first = drain(b);
  assert.equal(first.filter(event => event.type === 'hit' && event.attack === 'angelikaShoulderBump').length, 1, 'the first round lands once');
  assert.equal(b.other.hp, combatData.fighters.player.hp - 14, 'the first round applies its one heavy damage');
  b.round.dispose();
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  assert.equal(retry.me.crouch, false, 'the rebuilt round starts upright');
  step(retry, bumpStart());
  const events = drain(retry);
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaShoulderBump').length, 1, 'the retry lands exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 14, 'the retry scores the same single heavy damage');
  retry.round.dispose();
});

test('the registered clip binds its exact pose set and the contact/return envelopes', () => {
  for (const pose of [0, 1, 2]) {
    const binding = registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaShoulderBump', pose);
    assert.equal(binding.set, 'angelikaShoulderBump');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'angelikaShoulderBump', entry: pose });
  }
  assert.throws(() => registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaShoulderBump', 3), /outside its registered/,
    'the three-cel clip draws no pose beyond its own set');
  const windupCel = celAt('angelikaShoulderBump', move.windup - 0.05, moves).cel;
  assert.equal(windupCel.pose, 1, 'the preparation draws heavy-load');
  assert.deepEqual(windupCel.hurt, combatData.geometry.angelikaShoulderBump[1], 'the preparation collides with the heavy-load envelope');
  const contactCel = celAt('angelikaShoulderBump', move.windup + 0.01, moves).cel;
  assert.equal(contactCel.pose, 2, 'the active cel draws the shoulder-bump contact');
  assert.deepEqual(contactCel.hurt, combatData.geometry.angelikaShoulderBump[2], 'the contact collides with the shoulder-bump envelope');
  const settleCel = celAt('angelikaShoulderBump', move.windup + move.active + 0.01, moves).cel;
  assert.equal(settleCel.pose, 2, 'the recoil holds the contact drawing');
  const returnCel = celAt('angelikaShoulderBump', move.windup + move.active + 0.10 + 0.01, moves).cel;
  assert.equal(returnCel.pose, 1, 'the return redraws heavy-load');
  assert.deepEqual(returnCel.hurt, combatData.geometry.angelikaShoulderBump[1], 'the return collides with the preparation envelope');
  const idleCel = celAt('angelikaShoulderBump', move.windup + move.active + move.recovery - 0.01, moves).cel;
  assert.equal(idleCel.pose, 0, 'the last recovery step returns to the reused idle');
  assert.deepEqual(idleCel.hurt, IDLE, 'the final cel collides with the base standing envelope');
});
