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
import { fighterGeometry } from '../src/fight/geometry.ts';
import type { DirectionFrame, Fight, Fighter, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { ANGELIKA_X_SCALE, scaleAngelikaBoxes } from '../src/fight/fighter-scale.ts';

/**
 * Angelika's crouching rear-kick sweep «Сцена закрыта» (#1101): the three-cel
 * `angelikaCrouchSweep` clip of the pinned normals package answers the held
 * Down + Rear Kick press through the shared crouched melee route. The reused
 * base crouch opens, the sweep-load preparation stays inactive and twists the
 * weight over the rear support, the sweeping rear slipper passes near the
 * floor and meets one blockable low at the marked contact with the ordinary
 * knockdown on a clean hit while the support stays under the folded knee and
 * both anchored slippers keep the ground line, and the return replays
 * sweep-load then crouch with the long sweep recovery; the crouched route
 * holds the stance through its recovery and never moves the standing Light
 * hand selector. The neutral Rear Kick is refused on this slice: no standing
 * rear kick is staged yet. The named CPU proof stays #1091 and public release
 * #1090.
 */
const CLOSE = 140;
const FAR = 420;
const STANDING_CROWN = 313.7;
const STANDING_SHOULDER_EDGE = 235.4;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string;
  decoded_rgba_sha256: string; decoded_alpha_sha256: string; decoded_opaque_rgba_sha256: string;
  rgba_matches_source: boolean; bbox: number[]; transparent: number; sole_above_anchor: number; crown: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale: number;
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  pose_bounds: { facingRight: { front: number; back: number; top: number; bottom: number }; facingLeft: { front: number; back: number; top: number; bottom: number } };
  contact_scene?: { x: number; height: number };
  slipper_box?: { left: number; bottom: number; right: number; top: number };
  hit?: Array<{ left: number; bottom: number; right: number; top: number }>;
}

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-crouch-sweep-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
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
  frames: Record<string, {
    file: string; anchor: number[]; scale: number; contact?: number[]; stanceReference?: string; reuse?: string;
    projectedSupport?: string; floorSoleOffsetsPreviewPx?: number[];
  }>;
  moves: Record<string, { titleRu: string; inputStance: string; previewTimeline: Array<{ pose: string; ms: number; phase: string }> }>;
};
const baseLedger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as
  Array<{ id: string; source_sha256: string; runtime_sha256: string }>;
const move = moves.angelikaCrouchSweep;
const CROUCH = combatData.geometry.angelikaStates[6]!;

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
const downKick = (): FightInput => frame({ down: true }, [press('rearKick')]);
const holdDown = (): FightInput => frame({ down: true });
const standKick = (): FightInput => frame({}, [press('rearKick')]);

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

const otherSeat = (seat: 'p1' | 'p2'): 'p1' | 'p2' => seat === 'p1' ? 'p2' : 'p1';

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

/** Steps the clip to its end on the held Down sample and returns every event it produced. */
function playOutHeld(b: Branch, first: FightEvent[] = [], other: FightInput = idleFightInput()): FightEvent[] {
  const events = [...first];
  for (let i = 0; i < 200 && b.me.action !== null; i++) events.push(...step(b, holdDown(), other));
  assert.equal(b.me.action, null, 'the crouching rear-kick sweep returns Angelika to the held crouch');
  return events;
}

const handOf = (b: Branch): 'jab' | 'cross' => seatRuntime(b.s, b.seat).lightHand;
const forceHand = (b: Branch, hand: 'jab' | 'cross'): void => { (seatRuntime(b.s, b.seat) as unknown as { lightHand: 'jab' | 'cross' }).lightHand = hand; };
const actionKind = (b: Branch): string | undefined => b.me.action?.kind;

test('the crouching rear-kick sweep joins the catalog on the shared crouched route with the measured low-sweep tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 177, 'the crouching rear-kick sweep moves the rules identity');
  assert.equal((ATTACK_IDS as readonly string[]).includes('angelikaCrouchSweep'), true, 'the crouching rear-kick sweep is a catalog attack');
  assert.deepEqual(ANGELIKA_ATTACK_IDS, ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'],
    'the staged Angelika names the near-hand shooing slap, the far-hand backhand, the standing Lead Kick, the crouching light palm shove, the standing shoulder bump, the crouching rising elbow, the crouching Lead Kick, the rehearsal standing Rear Kick and the crouching rear-kick sweep');
  assert.deepEqual(fighterAttackGrants('angelika'), ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'],
    'Angelika owns the sixteen staged attacks');
  assert.deepEqual(meleeRoute('angelikaCrouchSweep'), { stance: 'crouched', entry: 'standalone', transition: 'hold' },
    'the crouching rear-kick sweep is one standalone crouched route that holds its stance');
  assert.equal(lightHandOf('angelikaCrouchSweep'), null, 'the kick takes no standing Light hand slot');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('angelikaCrouchSweep')), false,
    'the crouching rear-kick sweep joins no recipe');
  assert.equal(spriteSets.angelikaCrouchSweep.count, 3, 'the registered set carries the reused crouch, sweep-load and crouch-sweep');
  const clip = registeredClip(ANGELIKA_POSE_REGISTRATION, 'angelikaCrouchSweep');
  assert.equal(clip.set, 'angelikaCrouchSweep');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds crouch, sweep-load and the crouch-sweep contact');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length === 2, `cel ${binding.frame}: the measured crouch envelope has two bands`);
    assert.deepEqual(boxes, combatData.geometry.angelikaCrouchSweep[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  assert.equal(manifest.angelikaCrouchSweep[0], manifest.angelika[6], 'the clip opens with the exact base crouch registration');
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 1, 0], 'the rhythm: sweep-load, contact, recoil, return, crouch');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.14, 0.09, 0.10, 0.14, 0.10], 'the visible windup and the long sweep recovery follow the pinned preview rhythm');
  assert.equal(move.windup, 0.14);
  assert.equal(move.active, 0.09);
  assert.ok(Math.abs(move.recovery - 0.34) < 1e-9, `the recoil and return sum to the tuned recovery (${move.recovery})`);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.damage, 18, 'the sweep joins the shared low-sweep damage row');
  assert.equal(move.level, 'low', 'the sweeping slipper is one blockable low');
  assert.equal(move.push, 65);
  assert.equal(move.hitstun, 0.65);
  assert.deepEqual(move.stop, [0.055, 0.085]);
  assert.equal(move.reaction, 'down', 'a clean hit resolves the ordinary knockdown');
  assert.equal(move.lift, 0);
  assert.equal('advance' in combatData.moves.angelikaCrouchSweep, false, 'no step advance is declared');
  assert.equal('slide' in combatData.moves.angelikaCrouchSweep, false, 'no slide travel is declared');
  assert.equal(move.range, 79.3 * ANGELIKA_X_SCALE + 65, 'the catalog reach follows the active slipper zone');
  assert.deepEqual(move.cels[1]!.hit, scaleAngelikaBoxes(ledger[2]!.hit!, 'crouch'), 'the calibrated slipper zone rides the active cel');
  for (const index of [0, 2, 3, 4]) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: preparation, recoil and recovery carry no active box`);
});

test('the approved cels are certified against the pinned normals package, checksums and the lossless ledger', () => {
  assert.deepEqual(ledger.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(ledger.map(entry => entry.pose), ['crouch', 'sweep-load', 'crouch-sweep']);
  assert.deepEqual(ledger.map(entry => entry.id),
    ['angelika-crouch-sweep-crouch', 'angelika-crouch-sweep-sweep-load', 'angelika-crouch-sweep-crouch-sweep']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'angelikaCrouchSweep');
    assert.equal(entry.source_revision, '296c881d02e91ff0226b3594fd10f9af1b8e09d4', `${entry.id}: the pinned normals revision`);
    assert.equal(entry.rgba_matches_source, true, `${entry.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${entry.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${entry.id}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/angelika/normals-v1/', '')), `${entry.id}: matches the pinned checksum`);
    const frame = manifest.angelikaCrouchSweep[entry.index]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: entry.registration.width, height: entry.registration.height, anchorX: entry.registration.anchorX, anchorY: entry.registration.anchorY, scale: entry.registration.scale },
      `${entry.id}: runtime manifest registration`,
    );
    const sourceFrame = pinned.frames[entry.pose]!;
    assert.deepEqual([frame.anchorX, frame.anchorY, frame.scale], sourceFrame.anchor.concat(sourceFrame.scale), `${entry.id}: keeps the pinned handoff anchor and scale verbatim`);
    if (entry.pose === 'crouch') {
      assert.equal(sourceFrame.reuse, 'crouch');
      assert.equal(entry.source_sha256, baseSums.get('poses/crouch.png'), 'the opening cel is the base-kit crouch drawing');
      assert.equal(entry.source_sha256, baseLedger[6]!.source_sha256, 'the opening cel matches the base ledger source hash');
      assert.equal(entry.runtime_sha256, baseLedger[6]!.runtime_sha256, 'the reused crouch runtime stays byte-identical to the base export');
    } else {
      assert.equal(sourceFrame.stanceReference, 'crouch', `${entry.id}: the kit crouch stance reference`);
      assert.equal(sourceFrame.projectedSupport, 'rear', `${entry.id}: the rear support keeps its weight`);
      const soleOffsets = sourceFrame.floorSoleOffsetsPreviewPx!;
      assert.equal(soleOffsets.length, 1);
      assert.ok(soleOffsets[0]! < 0, `${entry.id}: the registered support sole stays behind the anchor on the ground line`);
    }
    const bytes = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${entry.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256, `${entry.id}: runtime hash`);
    assert.deepEqual(combatData.geometry.angelikaCrouchSweep[entry.index], scaleAngelikaBoxes(entry.hurt, 'crouch'), `${entry.id}: geometry table matches the ledger`);
    assert.equal(Math.abs(entry.sole_above_anchor) <= 8, true, `${entry.id}: anchor keeps the soles on the ground line`);
    assert.ok(entry.crown <= ledger[0]!.crown, `${entry.id}: the crouched attack stays at or below the base crouch crown`);
    assert.ok(entry.crown < STANDING_SHOULDER_EDGE, `${entry.id}: the crouched silhouette stays below the standing shoulder band`);
  }
  const crouch = ledger[0]!;
  assert.equal(crouch.source_sha256, 'ffc043664e693eeeaf4d12339a3ac129c1ca2bfae9052a0e254bc203fcdbd17a', 'the opening cel is the base kit crouch drawing');
  assert.deepEqual(scaleAngelikaBoxes(crouch.hurt, 'crouch'), CROUCH, 'the reused crouch cel keeps the base crouch envelope');
  assert.deepEqual(manifest.angelikaCrouchSweep[0], manifest.angelika[6], 'the runtime manifest reuses the base crouch frame exactly');
  assert.equal(ledger[1]!.source_sha256, '0171d29191b163b863ae87bf4fad965cc284396bde6c5db38ec391b5228ce98e', 'the preparation is the pinned sweep-load cel');
  assert.equal(ledger[2]!.source_sha256, '881bd941c0c1532a8ced94dd0a3250c41188f2b48a2d2381d0b345e3287e5ec9', 'the contact is the pinned crouch-sweep cel');
});

test('the active zone follows the sweeping slipper at the marked floor-level contact inside the low band', () => {
  const contact = ledger[2]!;
  const sourceContact = pinned.frames['crouch-sweep']!.contact!;
  assert.deepEqual(sourceContact, [1066, 1197], 'the pinned registration names the slipper contact point');
  const expectedX = Number(((sourceContact[0]! - 600.048) * 0.167).toFixed(1));
  const expectedHeight = Number(((1284 - sourceContact[1]!) * 0.167).toFixed(1));
  assert.deepEqual(contact.contact_scene, { x: expectedX, height: expectedHeight }, 'the scene contact maps the pinned anchor and scale');
  assert.equal(expectedX, 77.8);
  assert.equal(expectedHeight, 14.5);
  const zone = ledger[2]!.hit![0]!;
  assert.deepEqual(zone, { left: 73.1, bottom: 13.0, right: 79.3, top: 19.2 }, 'the measured sweeping-slipper contact zone');
  assert.deepEqual(contact.slipper_box, zone, 'the slipper zone is the measured contact window at the marked point');
  assert.ok(zone.left <= expectedX && expectedX <= zone.right && zone.bottom <= expectedHeight && expectedHeight <= zone.top,
    'the active zone covers the drawn contact point');
  assert.ok(zone.right > 65, 'the slipper tip reaches forward of the root, in front of her');
  assert.ok(zone.top <= 115.2, 'the zone stays inside the low band under the crouch band edge');
  assert.ok(zone.bottom >= 0, 'the zone rides near the kit ground line');
  const envelope = contact.hurt;
  for (let i = 1; i < envelope.length; i++) assert.equal(envelope[i]!.bottom, envelope[i - 1]!.top, `band ${i} continues the envelope`);
  assert.equal(envelope[0]!.bottom, 0, 'the envelope starts at the ground line');
  const idleEnvelope = CROUCH;
  const prepEnvelope = combatData.geometry.angelikaCrouchSweep[1]!;
  const strikeEnvelope = combatData.geometry.angelikaCrouchSweep[2]!;
  const widestRight = (boxes: readonly { right: number }[]) => Math.max(...boxes.map(box => box.right));
  const widestBack = (boxes: readonly { left: number }[]) => Math.min(...boxes.map(box => box.left));
  assert.ok(widestBack(strikeEnvelope) < widestBack(idleEnvelope) - 5 * ANGELIKA_X_SCALE, 'the torso twist loads the weight over the rear support');
  assert.ok(widestRight(strikeEnvelope) < widestRight(idleEnvelope), 'the sweep keeps the torso folded instead of lunging forward');
  assert.ok(widestRight(strikeEnvelope) - widestRight(prepEnvelope) > 40 * ANGELIKA_X_SCALE, 'the contact unfolds the sweeping leg past the preparation');
  for (const entry of ledger) {
    assert.ok(entry.crown < STANDING_CROWN - 80, `${entry.pose}: the crouched silhouette stays well below the standing crown`);
    assert.ok(entry.crown <= ledger[0]!.crown, `${entry.pose}: the low crouch height stays at or below the base crouch`);
    assert.ok(entry.pose_bounds.facingRight.back > 80, `${entry.pose}: the coat keeps its back extent, the root stays planted`);
    assert.ok(Math.abs(entry.sole_above_anchor) <= 1, `${entry.pose}: the anchor keeps both soles on the ground line`);
  }
  const timeline = pinned.moves['crouch-sweep']!;
  assert.equal(timeline.titleRu, 'Сцена закрыта');
  assert.equal(timeline.inputStance, 'crouch');
  assert.deepEqual(timeline.previewTimeline.map(step => [step.pose, step.ms, step.phase]), [
    ['crouch', 350, 'Стойка'], ['sweep-load', 150, 'Подготовка'], ['crouch-sweep', 100, 'Контакт'],
    ['sweep-load', 160, 'Возврат'], ['crouch', 400, 'Стойка'],
  ]);
});

test('the staged descriptor answers the crouching Rear Kick and the viewer and guide list the sweep', () => {
  const d = FIGHTERS.descriptor('angelika');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy, Lead Kick and Rear Kick buttons answer the staged attacks');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'], 'the base controls and all sixteen staged attacks are granted');
  assert.equal(d.policy, 'angelika', 'the named CPU policy drives the staged identity (#1091)');
  assert.equal(fighterPubliclyPickable('angelika'), true, 'the released identity joins the public pickers (#1090)');
  const profile = humanProfile('angelika');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Light, Heavy, Lead Kick and Rear Kick buttons are the declared attack commands');
  assert.equal(profile.jump, false);
  assert.equal(profile.dodge, false);
  const route = versusGuideEntries('angelika', FIGHTERS).filter(entry => entry.move === 'angelikaCrouchSweep');
  assert.equal(route.length, 1, 'the seat guide lists exactly one crouching rear-kick sweep');
  assert.deepEqual(route[0]!.steps, [{ hold: ['down'], button: 'rearKick' }], 'the guide route is the held Down + Rear Kick press');
  assert.equal(route[0]!.copy.ru.label, 'Сцена закрыта');
  assert.equal(route[0]!.copy.en.label, 'Scene Closed');
  const viewer = characterById('angelika');
  const scene = viewer.scenes.find(entry => entry.id === 'angelikaCrouchSweep');
  assert.ok(scene, 'the Animation Viewer stages the crouching rear-kick sweep scene');
  assert.equal(scene!.label, 'Сцена закрыта', 'the viewer card carries the pinned move name');
  assert.equal(scene!.kind, 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff'], 'the staged opponent declares the guard outcomes');
  assert.deepEqual(viewer.scenes.map(entry => entry.id),
    ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaCrouchElbow', 'angelikaShoulderBump', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko'],    'the viewer exposes the staged attacks and every base state');
});

test('the held Down + Rear Kick press starts the crouching sweep in both seats and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, downKick());
    assert.equal(actionKind(b), 'angelikaCrouchSweep', `${seat}: the Down + Rear Kick press starts the crouching sweep`);
    assert.equal(b.me.action?.time, 0, `${seat}: the action starts at its first step`);
    assert.equal(b.me.crouch, true, `${seat}: the sweep plays inside the held crouch`);
    const sprite = idleFallbackSprite('angelika', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, 'angelikaCrouchSweep', `${seat}: the crouching clip draws its own registered set`);
    assert.equal(sprite.index, 1, `${seat}: the windup draws the sweep-load preparation`);
    const rootX = b.me.x;
    const events: FightEvent[] = [];
    for (let i = 0; i < 200 && b.me.action !== null; i++) {
      assert.equal(b.me.crouch, true, `${seat}: the held crouch carries every phase`);
      assert.equal(b.me.x, rootX, `${seat}: the anchored root stays fixed through the clip`);
      events.push(...step(b, holdDown()));
    }
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSweep').length, 1, `${seat}: exactly one contact per execution`);
    assert.equal(events.find(event => event.type === 'hit' && event.attack === 'angelikaCrouchSweep')!.power, 18, `${seat}: the sweep keeps its sweep damage`);
    assert.equal(b.other.maxHp - b.other.hp, 18, `${seat}: the damage applies once`);
    assert.equal(b.other.reaction, 'down', `${seat}: the clean sweep hit knocks the defender down`);
    assert.equal(b.me.action, null, `${seat}: the move completes into the held crouch`);
    assert.equal(b.me.crouch, true, `${seat}: the held Down keeps the stance after the move`);
    b.round.dispose();
  }
});

test('the contact lives exactly inside the active window, resolves one knockdown and wakes the defender up', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const events = step(b, downKick());
    assert.equal(actionKind(b), 'angelikaCrouchSweep');
    const windup = move.windup, active = move.active;
    let sawHit = false;
    let downAtHit = false;
    let sawGetup = false;
    let time = 0;
    while (b.me.action !== null) {
      time = b.me.action.time;
      const inWindow = time > windup - 1e-9 && time <= windup + active + 1e-9;
      for (const event of events.splice(0)) {
        if (event.type !== 'hit') continue;
        sawHit = true;
        assert.equal(event.attack, 'angelikaCrouchSweep');
        assert.ok(inWindow, `${seat}: the contact lands inside the active window (t=${time.toFixed(4)})`);
        downAtHit = b.other.reaction === 'down';
      }
      if (b.other.reaction === 'down' || b.other.reaction === 'getup') {
        const phase = seatRuntime(b.s, otherSeat(b.seat)).getup.state?.phase;
        if (phase === 'getup') sawGetup = true;
      }
      events.push(...step(b, holdDown()));
      assert.equal(b.me.x, seat === 'p1' ? 430 : 830, `${seat}: the fixed crouch root does not move (t=${time.toFixed(4)})`);
    }
    assert.ok(sawHit, `${seat}: the crouching rear-kick sweep connects`);
    assert.equal(downAtHit, true, `${seat}: the clean grounded hit starts the ordinary knockdown`);
    assert.equal(b.other.maxHp - b.other.hp, 18, `${seat}: the single contact applies once`);
    const other = b.other;
    for (let i = 0; i < 300 && (other.reaction === 'down' || other.reaction === 'getup'); i++) {
      const phase = seatRuntime(b.s, otherSeat(b.seat)).getup.state?.phase;
      if (phase === 'getup') sawGetup = true;
      step(b, idleFightInput());
    }
    assert.equal(sawGetup, true, `${seat}: the knockdown reaches the ordinary get-up`);
    assert.equal(other.reaction, null, `${seat}: the defender wakes up`);
    assert.equal(seatRuntime(b.s, otherSeat(b.seat)).getup.state, null, `${seat}: the wake-up clears the getup state`);
    b.round.dispose();
  }
  assert.equal(strikeAt('angelikaCrouchSweep', 0), -1);
  assert.equal(strikeAt('angelikaCrouchSweep', move.windup - 1 / 120), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('angelikaCrouchSweep', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('angelikaCrouchSweep', move.windup + move.active - 1 / 120), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('angelikaCrouchSweep', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('angelikaCrouchSweep', move.windup + move.active + move.recovery - 1 / 120), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('angelikaCrouchSweep', time, moves).cel;
  assert.equal(cel(0).pose, 1, 'the preparation draws sweep-load');
  assert.equal(cel(move.windup).pose, 2, 'the contact draws the crouch-sweep cel');
  assert.equal(cel(move.windup + move.active).pose, 2, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.10 + 0.01).pose, 1, 'the return replays sweep-load');
  assert.equal(cel(move.windup + move.active + move.recovery - 0.01).pose, 0, 'the finish settles into the crouch');
});

test('the sweeping slipper reaches the normal body gap and misses a far target cleanly', () => {
  // Both facings resolve the measured slipper zone against the normal 140 px body gap.
  for (const seat of ['p1', 'p2'] as const) {
    const normal = branch(seat, 140);
    const before = normal.other.hp;
    const first = step(normal, downKick());
    assert.equal(actionKind(normal), 'angelikaCrouchSweep', `${seat}: the normal-gap press starts the sweep`);
    const events = [first, ...playOutHeld(normal)].flat();
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSweep').length, 1, `${seat}: the sweep reaches the normal 140 px body gap once`);
    assert.equal(normal.other.hp, before - 18, `${seat}: the normal-gap hit applies the sweep damage`);
    normal.round.dispose();
  }
  const far = branch('p1', FAR);
  const farHp = far.other.hp;
  step(far, downKick());
  assert.equal(actionKind(far), 'angelikaCrouchSweep', 'the whiff press still starts the crouching sweep');
  const whiff = playOutHeld(far);
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the sweep cannot reach the far target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.other.hp, farHp, 'the whiff scores nothing');
  assert.equal(far.other.reaction, null, 'the whiff never knocks down');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.me.crouch, true, 'the held Down keeps the crouch through the whiff');
  // The recovery is usable: a fresh held Down + Rear Kick press lands after the whiff.
  far.other.x = far.me.x + far.me.facing * CLOSE;
  step(far, downKick());
  assert.equal(actionKind(far), 'angelikaCrouchSweep', 'the recovered seat can start the crouching sweep again');
  assert.equal(playOutHeld(far).filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSweep').length, 1, 'the second press lands');
  assert.equal(far.other.maxHp - far.other.hp, 18, 'the recovered sweep applies its one hit');
  far.round.dispose();
});

test('the crouching guard holds the sweep, the standing guard does not, and neither moves the root', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const crouched = branch(seat);
    const lowGuard = frame({ block: true, down: true });
    step(crouched, downKick(), lowGuard);
    assert.equal(actionKind(crouched), 'angelikaCrouchSweep');
    const lowEvents = playOutHeld(crouched, [], lowGuard);
    assert.equal(lowEvents.filter(event => event.type === 'block' && event.attack === 'angelikaCrouchSweep').length, 1,
      `${seat}: the held crouching guard holds the low sweep once`);
    assert.equal(lowEvents.filter(event => event.type === 'hit').length, 0, `${seat}: the low guard takes no hit`);
    assert.equal(crouched.other.hp, combatData.fighters.player.hp, `${seat}: a blocked sweep scores no damage`);
    assert.equal(crouched.other.reaction, null, `${seat}: the guard never knocks down`);
    crouched.round.dispose();

    const standing = branch(seat);
    const standGuard = frame({ block: true });
    step(standing, downKick(), standGuard);
    assert.equal(actionKind(standing), 'angelikaCrouchSweep');
    const standEvents = playOutHeld(standing, [], standGuard);
    assert.equal(standEvents.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSweep').length, 1,
      `${seat}: the held standing guard cannot hold the low sweep`);
    assert.equal(standEvents.filter(event => event.type === 'block').length, 0, `${seat}: the standing guard blocks no low contact`);
    assert.equal(standing.other.hp, combatData.fighters.player.hp - 18, `${seat}: the sweep scores through the standing guard`);
    assert.equal(standing.other.reaction, 'down', `${seat}: the standing guard still falls`);
    standing.round.dispose();
  }
});

test('the standing Light side selection is preserved and the stance follows the live Down input after the clip', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    assert.equal(handOf(b), 'jab', `${seat}: a fresh round starts on the near slot`);
    // Neutral Light takes the installed standing far backhand through the
    // shared alternation (its own suite covers the clip), so the selector
    // moves with that real start; Down + Rear Kick still takes the crouched
    // route and never moves the standing selector.
    step(b, frame({}, [press('light')]));
    assert.equal(actionKind(b), 'angelikaNearPalm', `${seat}: neutral Light takes the installed standing route`);
    assert.equal(handOf(b), 'cross', `${seat}: the standing start stores the next hand exactly once`);
    playOutHeld(b);
    step(b, idleFightInput());
    step(b, downKick());
    assert.equal(actionKind(b), 'angelikaCrouchSweep', `${seat}: Down + Rear Kick takes the crouching route`);
    assert.equal(handOf(b), 'cross', `${seat}: the crouching start leaves the standing selector untouched`);
    playOutHeld(b);
    step(b, idleFightInput());
    assert.equal(b.me.crouch, false, `${seat}: releasing Down after the recovery leaves the crouch`);
    assert.equal(handOf(b), 'cross', `${seat}: the crouching clip leaves the standing selector untouched through recovery`);
    b.round.dispose();
  }

  const b = branch('p1');
  forceHand(b, 'cross');
  step(b, downKick());
  assert.equal(actionKind(b), 'angelikaCrouchSweep');  // Ride past the active window with Down held, hitstop included, then release inside the recovery.
  let landed = 0;
  for (let i = 0; i < 120 && b.me.action !== null && b.me.action.time < move.windup + move.active; i++) {
    landed += step(b, holdDown()).filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSweep').length;
  }
  if (b.me.action !== null) assert.ok(b.me.action.time >= move.windup + move.active, 'the hold reaches the recovery');
  assert.equal(b.me.crouch, true, 'the held crouch carries the whole clip');
  // Release Down during recovery: the committed clip finishes and the stance follows input after it.
  const rest: FightEvent[] = [];
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    rest.push(...step(b, idleFightInput()));
    if (b.me.action !== null) assert.equal(b.me.crouch, true, 'the committed clip keeps the crouch while it is live');
  }
  assert.equal(b.me.action, null, 'the release never interrupts the committed recovery');
  assert.equal(landed + rest.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSweep').length, 1, 'the sweep landed its one contact');
  assert.equal(b.me.crouch, false, 'with Down released the stance leaves the crouch after the move');
  assert.equal(handOf(b), 'cross', 'the selector stayed on the far slot throughout the crouching sweep');
  b.round.dispose();
});

test('releasing Down before the command prevents the crouching sweep; a held Rear Kick never repeats it', () => {
  const b = branch('p1');
  step(b, holdDown());
  assert.equal(b.me.crouch, true, 'holding Down enters the crouch');
  // Release Down and press Rear Kick in the same frame: the press refuses cleanly.
  step(b, frame({}, [press('rearKick')]));
  assert.equal(b.me.action, null, 'releasing Down before the command refuses the crouching sweep');
  assert.equal(b.s.buffered ?? null, null, 'the neutral press buffers nothing');
  step(b, idleFightInput());
  assert.equal(b.me.crouch, false, 'the released Down leaves the crouch');
  b.round.dispose();

  const held = branch('p1');
  step(held, downKick());
  assert.equal(actionKind(held), 'angelikaCrouchSweep', 'the crouching sweep starts');
  const events: FightEvent[] = [];
  for (let i = 0; i < 200 && held.me.action !== null; i++) {
    // No new press events after the opening Down + Rear Kick edge: holding the buttons never repeats.
    events.push(...step(held, holdDown()));
  }
  assert.equal(held.me.action, null, 'no second execution follows the held buttons');
  assert.equal(events.filter(event => event.type === 'hit').length, 1, 'the first execution lands once');
  for (let i = 0; i < 30; i++) step(held, holdDown());
  assert.equal(held.me.action, null, 'holding the Rear Kick button without a fresh press never restarts');
  held.round.dispose();
});

test('refused stances and commands leave the buffer and the standing side selector untouched', () => {
  const b = branch('p1');
  forceHand(b, 'cross');
  const hand0 = handOf(b);
  // The plain neutral Rear Kick press takes the #1097 rehearsal kick route
  // (its own spec); the crouching sweep still needs its held Down.
  step(b, standKick());
  assert.equal((b.me.action as { kind?: string } | null)?.kind, 'angelikaRehearsalKick', 'the neutral Rear Kick press takes the rehearsal kick route');
  for (let i = 0; i < 160 && b.me.action !== null; i++) step(b, idleFightInput());
  assert.equal(b.me.action, null, 'the rehearsal kick returns to idle');
  assert.equal(handOf(b), hand0, 'the rehearsal kick never advances the side selector');
  for (const [label, sample] of [
    ['held guard with Down', frame({ block: true, down: true }, [press('rearKick')])],
    ['held guard', frame({ block: true }, [press('rearKick')])],
  ] as const) {
    step(b, sample);
    assert.equal(b.me.action, null, `${label}: the press starts nothing`);
    assert.equal(b.s.buffered ?? null, null, `${label}: the refused press buffers nothing`);
    assert.equal(handOf(b), hand0, `${label}: the refused press leaves the selector untouched`);
    step(b, idleFightInput());
  }
  // Releasing Down and pressing Rear Kick on the same transition still refuses
  // until the held stance has released on a later step.
  step(b, holdDown());
  assert.equal(b.me.crouch, true, 'the held Down enters the declared crouch');
  step(b, frame({}, [press('rearKick')]));
  assert.equal(b.me.action, null, 'the press on the release transition answers nothing');
  assert.equal(b.s.buffered ?? null, null, 'the release-transition press buffers nothing');
  assert.equal(handOf(b), hand0, 'the refused press leaves the selector untouched');
  step(b, idleFightInput());
  assert.equal(b.me.crouch, false, 'the released Down leaves the crouch');
  b.round.dispose();

  const airborne = createFightState('street', false, {
    p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'human' },
  }, FIGHTERS);
  airborne.phase = 'fighting';
  airborne.countdown = 0;
  airborne.player.y = 200;
  const air = new FightSession('street', false, airborne, undefined, undefined, FIGHTERS);
  air.stepFrame(downKick());
  assert.equal(air.state.player.action, null, 'an airborne Down + Rear Kick press starts nothing');
  assert.equal(seatRuntime(air.state as unknown as Fight, 'p1').lightHand, 'jab', 'the air press leaves the side selector untouched');
  air.dispose();
});

test('partial installation keeps the crouched route owned by its grant', () => {
  const base = FIGHTERS.descriptor('angelika');
  // Without the crouching grant or its declared Rear Kick button, Down + Rear Kick refuses before the buffer.
  const noLow = { ...base, id: 'angelika-no-sweep', commands: [] as const, grants: base.grants.filter(grant => grant !== 'angelikaCrouchSweep') as readonly VoluntaryAbility[] };
  const noLowRegistry = defineFighterRegistry([noLow, FIGHTERS.descriptor('boxer')]);
  const a = branch('p1', CLOSE, { id: noLow.id, registry: noLowRegistry });
  step(a, downKick());
  assert.equal(a.me.action, null, 'Down + Rear Kick starts nothing without the crouching grant');
  assert.equal(a.s.buffered ?? null, null, 'the refused press buffers nothing');
  assert.equal(handOf(a), 'jab', 'the refused press leaves the standing selector untouched');
  a.round.dispose();

  // The full kit answers Down + Rear Kick with the crouched route while neutral
  // Light takes the installed standing far backhand (its own suite covers it).
  const c = branch('p1', CLOSE);
  step(c, frame({}, [press('light')]));
  assert.equal(actionKind(c), 'angelikaNearPalm', 'neutral Light takes the installed standing route');
  playOutHeld(c);
  step(c, idleFightInput());
  // The backhand's push moved the target; the sweep reaches at the body gap.
  c.other.x = c.me.x + c.me.facing * CLOSE;
  step(c, downKick());
  assert.equal(actionKind(c), 'angelikaCrouchSweep', 'the crouching grant answers Down + Rear Kick on its own');
  assert.equal(playOutHeld(c).filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSweep').length, 1, 'the crouching move lands its one contact');
  c.round.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event and mirrors across facings', () => {
  const b = branch('p1');
  step(b, downKick());
  const first = playOutHeld(b);
  assert.equal(first.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSweep').length, 1, 'the first round lands once');
  assert.equal(b.other.maxHp - b.other.hp, 18, 'the first round applies its one damage');
  b.round.dispose();
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  assert.equal(retry.me.crouch, false, 'the rebuilt round starts upright');
  assert.equal(handOf(retry), 'jab', 'the rebuilt round restores the shared hand selector');
  step(retry, downKick());
  const events = playOutHeld(retry);
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSweep').length, 1, 'the retry lands exactly once');
  assert.equal(retry.other.maxHp - retry.other.hp, 18, 'the retry scores the same single damage');
  retry.round.dispose();

  for (const seat of ['p1', 'p2'] as const) {
    const f = branch(seat);
    step(f, downKick());
    const firstSprite = idleFallbackSprite('angelika', f.me, 0.01, FIGHTERS, moves);
    assert.equal(firstSprite.category, 'angelikaCrouchSweep');
    assert.equal(firstSprite.index, 1);
    const geometry = fighterGeometry(f.me, false, undefined, 'angelika');
    assert.ok(geometry.hurt.length === 2, `${seat}: the live cel exposes its measured crouched envelope`);
    if (seat === 'p1') {
      assert.equal(f.me.facing, 1);
      assert.equal(geometry.hurt[0]!.left, f.me.x - 116.7 * ANGELIKA_X_SCALE, 'the right-facing seat keeps the unmirrored measured left');
    } else {
      assert.equal(f.me.facing, -1);
      assert.equal(geometry.hurt[0]!.right, f.me.x + 116.7 * ANGELIKA_X_SCALE, 'the second seat mirrors the same registered envelope');
    }
    f.round.dispose();
  }
});

test('the registered clip binds its exact pose set and the crouch/recoil envelopes', () => {
  for (const pose of [0, 1, 2]) {
    const binding = registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaCrouchSweep', pose);
    assert.equal(binding.set, 'angelikaCrouchSweep');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'angelikaCrouchSweep', entry: pose });
  }
  assert.throws(() => registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaCrouchSweep', 3), /outside its registered/,
    'the three-cel clip draws no pose beyond its own set');
  const recoil = celAt('angelikaCrouchSweep', move.windup + move.active + 0.001, moves).cel;
  assert.equal(recoil.pose, 2, 'the recoil reuses the contact drawing');
  assert.deepEqual(recoil.hurt, combatData.geometry.angelikaCrouchSweep[2], 'the recoil collides with the same measured envelope');
  const returnCel = celAt('angelikaCrouchSweep', move.windup + move.active + 0.10 + 0.01, moves).cel;
  assert.equal(returnCel.pose, 1, 'the return redraws sweep-load');
  assert.deepEqual(returnCel.hurt, combatData.geometry.angelikaCrouchSweep[1], 'the return collides with the preparation envelope');
  const crouchCel = celAt('angelikaCrouchSweep', move.windup + move.active + move.recovery - 0.01, moves).cel;
  assert.equal(crouchCel.pose, 0, 'the last recovery step returns to the reused crouch');
  assert.deepEqual(crouchCel.hurt, CROUCH, 'the final crouch cel collides with the base crouch envelope');
});
