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
 * Angelika's crouching Lead Kick «Ноги убери» (#1100): the three-cel
 * `angelikaCrouchSlipNudge` clip of the pinned normals package answers the
 * held Down + Lead Kick press through the shared crouched melee route. The
 * reused base crouch opens, the low-kick-load preparation stays inactive, the
 * short working slipper flicks forward near the floor for one blockable low at
 * the marked contact while the visible rear slipper keeps the ground line and
 * the root stays planted, and the return replays low-kick-load then crouch;
 * the crouched route holds the stance through its recovery. The standing toe
 * nudge keeps its own neutral Lead Kick grant and the swept knockdown stays
 * absent. The named CPU proof stays #1091 and public release #1090.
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
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-crouch-slip-nudge-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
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
    projectedSupport?: string; registeredSolePreviewPx?: number; floorSoleOffsetsPreviewPx?: number[];
  }>;
  moves: Record<string, { titleRu: string; inputStance: string; previewTimeline: Array<{ pose: string; ms: number; phase: string }> }>;
};
const baseLedger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as
  Array<{ id: string; source_sha256: string; runtime_sha256: string }>;
const move = moves.angelikaCrouchSlipNudge;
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
const downKick = (): FightInput => frame({ down: true }, [press('leadKick')]);
const holdDown = (): FightInput => frame({ down: true });
const standKick = (): FightInput => frame({}, [press('leadKick')]);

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

/** Steps the clip to its end on the held Down sample and returns every event it produced. */
function playOutHeld(b: Branch, first: FightEvent[] = [], other: FightInput = idleFightInput()): FightEvent[] {
  const events = [...first];
  for (let i = 0; i < 200 && b.me.action !== null; i++) events.push(...step(b, holdDown(), other));
  assert.equal(b.me.action, null, 'the crouching slipper nudge returns Angelika to the held crouch');
  return events;
}

/** Steps the move to its end on idle samples and returns every event it produced. */
function drainIdle(b: Branch, first: FightEvent[] = [], other: FightInput = idleFightInput()): FightEvent[] {
  const events = [...first];
  for (let i = 0; i < 200 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the move completes on the ordinary recovery');
  return events;
}

const handOf = (b: Branch): 'jab' | 'cross' => seatRuntime(b.s, b.seat).lightHand;
const forceHand = (b: Branch, hand: 'jab' | 'cross'): void => { (seatRuntime(b.s, b.seat) as unknown as { lightHand: 'jab' | 'cross' }).lightHand = hand; };
const actionKind = (b: Branch): string | undefined => b.me.action?.kind;

test('the crouching Lead Kick joins the catalog on the shared crouched route with the measured low tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 177, 'the crouching Lead Kick moves the rules identity');
  assert.equal((ATTACK_IDS as readonly string[]).includes('angelikaCrouchSlipNudge'), true, 'the crouching Lead Kick is a catalog attack');
  assert.deepEqual(ANGELIKA_ATTACK_IDS, ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'], 'the staged kit names all sixteen staged attacks');
  assert.deepEqual(fighterAttackGrants('angelika'), ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'], 'Angelika owns the sixteen staged attacks');
  assert.equal((fighterAttackGrants('angelika') as readonly string[]).includes('crouchSweep'), false, 'the swept knockdown stays absent from the staged kit');
  assert.deepEqual(meleeRoute('angelikaCrouchSlipNudge'), { stance: 'crouched', entry: 'standalone', transition: 'hold' },
    'the crouching Lead Kick is one standalone crouched route that holds its stance');
  assert.equal(lightHandOf('angelikaCrouchSlipNudge'), null, 'the crouching Lead Kick takes no standing Light hand slot');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('angelikaCrouchSlipNudge')), false,
    'the crouching Lead Kick joins no recipe');
  assert.equal(spriteSets.angelikaCrouchSlipNudge.count, 3, 'the registered set carries the reused crouch, low-kick-load and crouch-slip-nudge');
  const clip = registeredClip(ANGELIKA_POSE_REGISTRATION, 'angelikaCrouchSlipNudge');
  assert.equal(clip.set, 'angelikaCrouchSlipNudge');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds crouch, low-kick-load and the crouch-slip-nudge contact');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length === 2, `cel ${binding.frame}: the measured crouch envelope has two bands`);
    assert.deepEqual(boxes, combatData.geometry.angelikaCrouchSlipNudge[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  assert.equal(manifest.angelikaCrouchSlipNudge[0], manifest.angelika[6], 'the clip opens with the exact base crouch registration');
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 1, 0], 'the rhythm: low-kick-load, contact, recoil, return, crouch');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.07, 0.07, 0.09, 0.09, 0.10], 'the pinned preview rhythm is the runtime timeline');
  assert.equal(move.windup, 0.07);
  assert.equal(move.active, 0.07);
  assert.ok(Math.abs(move.recovery - 0.28) < 1e-9, `the recoil, return and crouch sum to the tuned recovery (${move.recovery})`);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.damage, 9, 'the crouching light joins the shared light damage row');
  assert.equal(move.level, 'low', 'the crouching slipper nudge is one blockable low');
  assert.equal(move.push, 18);
  assert.equal(move.hitstun, 0.32);
  assert.deepEqual(move.stop, [0.04, 0.065]);
  assert.equal(move.reaction, 'light', 'the slipper nudge never knocks the target down');
  assert.equal(move.lift, 0);
  assert.equal('advance' in combatData.moves.angelikaCrouchSlipNudge, false, 'no step advance is declared');
  assert.equal('slide' in combatData.moves.angelikaCrouchSlipNudge, false, 'no slide travel is declared');
  assert.equal(move.range, 89.3 * ANGELIKA_X_SCALE + 65, 'the catalog reach follows the active slipper zone');
  assert.deepEqual(move.cels[1]!.hit, scaleAngelikaBoxes(ledger[2]!.hit!, 'crouch'), 'the calibrated slipper zone rides the active cel');
  for (const index of [0, 2, 3, 4]) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: preparation, recoil and recovery carry no active box`);
});

test('the approved cels are certified against the pinned normals package, checksums and the lossless ledger', () => {
  assert.deepEqual(ledger.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(ledger.map(entry => entry.pose), ['crouch', 'low-kick-load', 'crouch-slip-nudge']);
  assert.deepEqual(ledger.map(entry => entry.id),
    ['angelika-crouch-slip-nudge-crouch', 'angelika-crouch-slip-nudge-low-kick-load', 'angelika-crouch-slip-nudge-crouch-slip-nudge']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'angelikaCrouchSlipNudge');
    assert.equal(entry.source_revision, '296c881d02e91ff0226b3594fd10f9af1b8e09d4', `${entry.id}: the pinned normals revision`);
    assert.equal(entry.rgba_matches_source, true, `${entry.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${entry.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${entry.id}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/angelika/normals-v1/', '')), `${entry.id}: matches the pinned checksum`);
    const frame = manifest.angelikaCrouchSlipNudge[entry.index]!;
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
      assert.equal(sourceFrame.projectedSupport, 'rear', `${entry.id}: the weight projects onto the rear support`);
      const soleOffsets = sourceFrame.floorSoleOffsetsPreviewPx!;
      if (entry.pose === 'low-kick-load') assert.equal(soleOffsets.length, 2, 'the preparation opens both soles');
      else {
        assert.deepEqual(soleOffsets, [-37.22], 'the contact keeps only the planted rear sole on the floor');
        assert.equal(sourceFrame.registeredSolePreviewPx, -37.22);
      }
    }
    const bytes = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${entry.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256, `${entry.id}: runtime hash`);
    assert.deepEqual(combatData.geometry.angelikaCrouchSlipNudge[entry.index], scaleAngelikaBoxes(entry.hurt, 'crouch'), `${entry.id}: geometry table matches the ledger`);
    assert.equal(Math.abs(entry.sole_above_anchor) <= 8, true, `${entry.id}: anchor keeps the soles on the ground line`);
    assert.ok(entry.crown <= ledger[0]!.crown, `${entry.id}: the crouched kick stays at or below the base crouch crown`);
    assert.ok(entry.crown < STANDING_SHOULDER_EDGE, `${entry.id}: the crouched silhouette stays below the standing shoulder band`);
  }
  const crouch = ledger[0]!;
  assert.equal(crouch.source_sha256, 'ffc043664e693eeeaf4d12339a3ac129c1ca2bfae9052a0e254bc203fcdbd17a', 'the opening cel is the base kit crouch drawing');
  assert.deepEqual(scaleAngelikaBoxes(crouch.hurt, 'crouch'), CROUCH, 'the reused crouch cel keeps the base crouch envelope');
  assert.deepEqual(manifest.angelikaCrouchSlipNudge[0], manifest.angelika[6], 'the runtime manifest reuses the base crouch frame exactly');
  assert.equal(ledger[1]!.source_sha256, '8af0ecac04168dafffa0cdbd641042877451ecee4c71a3c28da541c9deb819f9', 'the preparation is the pinned low-kick-load cel');
  assert.equal(ledger[2]!.source_sha256, '46e2746400e9e8c620a3799f81f9e2bb0a76b0cdc67caecfa533d9ef2bc2fd7c', 'the contact is the pinned crouch-slip-nudge cel');
});

test('the active zone follows the flicked slipper near the floor at the marked contact inside the low band', () => {
  const contact = ledger[2]!;
  const sourceContact = pinned.frames['crouch-slip-nudge']!.contact!;
  assert.deepEqual(sourceContact, [654, 601], 'the pinned registration names the slipper contact point');
  const expectedX = Number(((sourceContact[0]! - 381.545) * 0.323).toFixed(1));
  const expectedHeight = Number(((661 - sourceContact[1]!) * 0.323).toFixed(1));
  assert.deepEqual(contact.contact_scene, { x: expectedX, height: expectedHeight }, 'the scene contact maps the pinned anchor and scale');
  assert.equal(expectedX, 88);
  assert.equal(expectedHeight, 19.4);
  const zone = ledger[2]!.hit![0]!;
  assert.deepEqual(zone, { left: 79.0, bottom: 18.4, right: 89.3, top: 28.4 }, 'the measured front-slipper low zone');
  assert.deepEqual(contact.slipper_box, zone, 'the slipper zone is the measured contact window at the marked point');
  assert.ok(zone.left <= expectedX && expectedX <= zone.right && zone.bottom <= expectedHeight && expectedHeight <= zone.top,
    'the active zone covers the drawn contact point');
  assert.ok(zone.left > 0 && zone.right < 120, 'the nudge reaches forward of the root and stays short-range');
  assert.ok(zone.bottom > 0, 'the slipper zone rides above the ground line');
  assert.ok(zone.top <= 60 && zone.top <= 115.2, 'the slipper zone stays a low floor-height contact under the crouch band edge');
  const envelope = contact.hurt;
  for (let i = 1; i < envelope.length; i++) assert.equal(envelope[i]!.bottom, envelope[i - 1]!.top, `band ${i} continues the envelope`);
  assert.equal(envelope[0]!.bottom, 0, 'the envelope starts at the ground line');
  const prepEnvelope = combatData.geometry.angelikaCrouchSlipNudge[1]!;
  const strikeEnvelope = combatData.geometry.angelikaCrouchSlipNudge[2]!;
  const widestRight = (boxes: readonly { right: number }[]) => Math.max(...boxes.map(box => box.right));
  const widestBack = (boxes: readonly { left: number }[]) => Math.min(...boxes.map(box => box.left));
  assert.ok(widestRight(strikeEnvelope) > widestRight(CROUCH), 'the flicked slipper projects past the crouch silhouette');
  assert.ok(widestRight(strikeEnvelope) - widestRight(prepEnvelope) <= 30 * ANGELIKA_X_SCALE, 'the short nudge over the preparation stays compact');
  assert.ok(widestBack(strikeEnvelope) > widestBack(prepEnvelope), 'the working leg leaves the back extent while the support stays planted');
  for (const entry of ledger) {
    assert.ok(entry.crown < STANDING_CROWN - 80, `${entry.pose}: the crouched silhouette stays well below the standing crown`);
    assert.ok(entry.crown <= ledger[0]!.crown, `${entry.pose}: the low crouch height stays at or below the base crouch`);
    assert.ok(entry.pose_bounds.facingRight.back > 80, `${entry.pose}: the coat keeps its back extent, the root stays planted`);
    assert.ok(Math.abs(entry.sole_above_anchor) <= 1, `${entry.pose}: the anchor keeps the supporting sole on the ground line`);
  }
  const timeline = pinned.moves['crouch-slip-nudge']!;
  assert.equal(timeline.titleRu, 'Ноги убери');
  assert.equal(timeline.inputStance, 'crouch');
  assert.deepEqual(timeline.previewTimeline.map(step => [step.pose, step.ms, step.phase]), [
    ['crouch', 350, 'Стойка'], ['low-kick-load', 70, 'Подготовка'], ['crouch-slip-nudge', 70, 'Контакт'],
    ['low-kick-load', 90, 'Возврат'], ['crouch', 350, 'Стойка'],
  ]);
});

test('the staged descriptor answers the crouching Lead Kick and the viewer and guide list the slipper nudge', () => {
  const d = FIGHTERS.descriptor('angelika');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy and Lead Kick buttons answer the staged attacks');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance'], 'the base controls and all sixteen staged attacks are granted');
  assert.equal(d.policy, 'angelika', 'the named CPU policy drives the staged identity (#1091)');
  assert.equal(fighterPubliclyPickable('angelika'), true, 'the released identity joins the public pickers (#1090)');
  const profile = humanProfile('angelika');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Light, Heavy and Lead Kick buttons are the declared attack commands');
  assert.equal(profile.jump, false);
  assert.equal(profile.dodge, false);
  const route = versusGuideEntries('angelika', FIGHTERS).filter(entry => entry.move === 'angelikaCrouchSlipNudge');
  assert.equal(route.length, 1, 'the seat guide lists exactly one crouching slipper nudge');
  assert.deepEqual(route[0]!.steps, [{ hold: ['down'], button: 'leadKick' }], 'the guide route is the held Down + Lead Kick press');
  assert.equal(route[0]!.copy.ru.label, 'Ноги убери');
  assert.equal(route[0]!.copy.en.label, 'Move Your Legs');
  const viewer = characterById('angelika');
  const scene = viewer.scenes.find(entry => entry.id === 'angelikaCrouchSlipNudge');
  assert.ok(scene, 'the Animation Viewer stages the crouching slipper nudge scene');
  assert.equal(scene!.label, 'Ноги убери', 'the viewer card carries the pinned move name');
  assert.equal(scene!.kind, 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff'], 'the staged opponent declares the guard outcomes');
  assert.deepEqual(viewer.scenes.map(entry => entry.id),
    ['angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaCrouchElbow', 'angelikaShoulderBump', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'angelikaStarlight', 'angelikaOverheadCrack', 'angelikaLashBackhand', 'angelikaLastDance', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko'],
    'the viewer exposes the staged attacks and every base state');
});

test('the held Down + Lead Kick press starts the crouching slipper nudge in both seats and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, downKick());
    assert.equal(actionKind(b), 'angelikaCrouchSlipNudge', `${seat}: the Down + Lead Kick press starts the crouching slipper nudge`);
    assert.equal(b.me.action?.time, 0, `${seat}: the action starts at its first step`);
    assert.equal(b.me.crouch, true, `${seat}: the nudge plays inside the held crouch`);
    const sprite = idleFallbackSprite('angelika', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, 'angelikaCrouchSlipNudge', `${seat}: the crouching clip draws its own registered set`);
    assert.equal(sprite.index, 1, `${seat}: the windup draws the low-kick-load preparation`);
    const rootX = b.me.x;
    const events: FightEvent[] = [];
    for (let i = 0; i < 200 && b.me.action !== null; i++) {
      assert.equal(b.me.crouch, true, `${seat}: the held crouch carries every phase`);
      assert.equal(b.me.x, rootX, `${seat}: the anchored root stays fixed through the clip`);
      events.push(...step(b, holdDown()));
    }
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSlipNudge').length, 1, `${seat}: exactly one contact per execution`);
    assert.equal(events.find(event => event.type === 'hit' && event.attack === 'angelikaCrouchSlipNudge')!.power, 9, `${seat}: the slipper keeps its light damage`);
    assert.equal(b.other.maxHp - b.other.hp, 9, `${seat}: the damage applies once`);
    assert.equal(b.me.action, null, `${seat}: the move completes into the held crouch`);
    assert.equal(b.me.crouch, true, `${seat}: the held Down keeps the stance after the move`);
    assert.notEqual(b.other.reaction, 'down', `${seat}: the low contact uses the ordinary light hit, never a knockdown`);
    const away = (b.other.x - (seat === 'p1' ? 430 + CLOSE : 830 - CLOSE)) * b.me.facing;
    assert.ok(away > 0 && away < 40, `${seat}: the light push moves the target away (${away.toFixed(2)})`);
    b.round.dispose();
  }
});

test('the contact lives exactly inside the active window and the root stays planted in both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const rootX = b.me.x;
    const events = step(b, downKick());
    assert.equal(actionKind(b), 'angelikaCrouchSlipNudge');
    const windup = move.windup, active = move.active;
    let sawHit = false;
    let time = 0;
    while (b.me.action !== null) {
      time = b.me.action.time;
      const inWindow = time > windup - 1e-9 && time <= windup + active + 1e-9;
      for (const event of events.splice(0)) {
        if (event.type !== 'hit') continue;
        sawHit = true;
        assert.equal(event.attack, 'angelikaCrouchSlipNudge');
        assert.ok(inWindow, `${seat}: the contact lands inside the active window (t=${time.toFixed(4)})`);
      }
      events.push(...step(b, holdDown()));
      assert.equal(b.me.x, rootX, `${seat}: the fixed crouch root does not move (t=${time.toFixed(4)})`);
    }
    assert.ok(sawHit, `${seat}: the crouching slipper nudge connects`);
    assert.equal(b.other.maxHp - b.other.hp, 9, `${seat}: the single contact applies once`);
    assert.equal(b.other.y, 0, `${seat}: the low nudge keeps the target grounded`);
    assert.notEqual(b.other.reaction, 'down', `${seat}: the low nudge never knocks the target down`);
    b.round.dispose();
  }
  assert.equal(strikeAt('angelikaCrouchSlipNudge', 0), -1);
  assert.equal(strikeAt('angelikaCrouchSlipNudge', move.windup - 1 / 120), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('angelikaCrouchSlipNudge', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('angelikaCrouchSlipNudge', move.windup + move.active - 1 / 120), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('angelikaCrouchSlipNudge', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('angelikaCrouchSlipNudge', move.windup + move.active + move.recovery - 1 / 120), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('angelikaCrouchSlipNudge', time, moves).cel;
  assert.equal(cel(0).pose, 1, 'the preparation draws low-kick-load');
  assert.equal(cel(move.windup).pose, 2, 'the contact draws the crouch-slip-nudge cel');
  assert.equal(cel(move.windup + move.active).pose, 2, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.08).pose, 2, 'the recoil holds the contact drawing through its settle');
  assert.equal(cel(move.windup + move.active + 0.09 + 0.01).pose, 1, 'the return replays low-kick-load');
  assert.equal(cel(move.windup + move.active + move.recovery - 0.01).pose, 0, 'the finish settles into the crouch');
});

test('the crouching slipper nudge holds the short-range boundary and misses cleanly beyond it', () => {
  const reach = move.range;
  assert.equal(reach, 89.3 * ANGELIKA_X_SCALE + 65);
  // A gap inside the measured reach lands once on both seats.
  for (const seat of ['p1', 'p2'] as const) {
    const inside = branch(seat, reach - 2);
    const before = inside.other.hp;
    const events = [...step(inside, downKick()), ...playOutHeld(inside)];
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSlipNudge').length, 1,
      `${seat}: the slipper nudge reaches the measured short-range boundary once`);
    assert.equal(inside.other.hp, before - 9, `${seat}: the boundary hit applies the light damage`);
    inside.round.dispose();
  }
  // A target just beyond the measured reach is a lateral whiff and keeps a usable recovery.
  const outside = branch('p1', reach + 2);
  const farHp = outside.other.hp;
  step(outside, downKick());
  assert.equal(actionKind(outside), 'angelikaCrouchSlipNudge', 'the whiff press still starts the crouching slipper nudge');
  const whiff = playOutHeld(outside);
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the short nudge cannot reach beyond its measured boundary');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(outside.other.hp, farHp, 'the whiff scores nothing');
  assert.equal(outside.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(outside.me.crouch, true, 'the held Down keeps the crouch through the whiff');
  // The recovery is usable: a fresh held Down + Lead Kick press lands after the whiff.
  outside.other.x = outside.me.x + outside.me.facing * CLOSE;
  step(outside, downKick());
  assert.equal(actionKind(outside), 'angelikaCrouchSlipNudge', 'the recovered seat can start the crouching slipper nudge again');
  assert.equal(playOutHeld(outside).filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSlipNudge').length, 1, 'the second press lands');
  assert.equal(outside.other.maxHp - outside.other.hp, 9, 'the recovered nudge applies its one light hit');
  outside.round.dispose();

  const far = branch('p1', FAR);
  step(far, downKick());
  const farMiss = playOutHeld(far);
  assert.equal(farMiss.filter(event => event.type === 'hit').length, 0, 'the far target is out of the short slipper reach');
  assert.equal(far.other.hp, far.other.maxHp, 'the far whiff scores nothing');
  far.round.dispose();
});

test('only the crouching guard holds the low slipper nudge; the standing guard takes the hit', () => {
  const standing = branch('p1');
  const standGuard = frame({ block: true });
  step(standing, downKick(), standGuard);
  assert.equal(actionKind(standing), 'angelikaCrouchSlipNudge');
  const standEvents = playOutHeld(standing, [], standGuard);
  assert.equal(standEvents.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSlipNudge').length, 1,
    'the standing guard cannot hold the low slipper nudge');
  assert.equal(standEvents.filter(event => event.type === 'block').length, 0, 'the standing guard blocks no low contact');
  assert.equal(standing.other.hp, combatData.fighters.player.hp - 9, 'the low nudge scores through the standing guard');
  standing.round.dispose();

  const crouched = branch('p1');
  const lowGuard = frame({ block: true, down: true });
  step(crouched, downKick(), lowGuard);
  assert.equal(actionKind(crouched), 'angelikaCrouchSlipNudge');
  const lowEvents = playOutHeld(crouched, [], lowGuard);
  assert.equal(lowEvents.filter(event => event.type === 'block' && event.attack === 'angelikaCrouchSlipNudge').length, 1,
    'the held crouching guard holds the low slipper nudge');
  assert.equal(lowEvents.filter(event => event.type === 'hit').length, 0, 'the low guard takes no hit');
  assert.equal(crouched.other.hp, combatData.fighters.player.hp, 'a blocked slipper nudge scores no damage');
  assert.equal(crouched.me.action, null, 'the blocked nudge completes its ordinary recovery');
  assert.equal(crouched.me.crouch, true, 'the held guard and Down keep the crouch after the block');
  crouched.round.dispose();
});

test('the crouching Lead Kick stays distinct from the standing toe nudge and the swept knockdown', () => {
  const standing = branch('p1');
  // The plain neutral Lead Kick keeps the approved standing toe nudge grant.
  step(standing, standKick());
  assert.equal(actionKind(standing), 'angelikaToeNudge', 'the neutral Lead Kick press starts the standing toe nudge, never the crouching route');
  drainIdle(standing);
  standing.round.dispose();

  const b = branch('p1');
  // The same button under held Down starts the separate crouching slipper nudge.
  step(b, downKick());
  assert.equal(actionKind(b), 'angelikaCrouchSlipNudge', 'the held Down + Lead Kick press starts the crouching route, never the standing toe nudge');
  const events = playOutHeld(b);
  assert.equal(events.some(event => event.type === 'hit' && event.attack === 'angelikaToeNudge'), false, 'the crouching press never spends the standing toe nudge');
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSlipNudge').length, 1, 'the crouching route lands its own one contact');
  // The crouching route is the shared low light, never the downing crouch sweep.
  assert.equal(events.some(event => event.type === 'hit' && event.attack === 'crouchSweep'), false, 'the crouching Lead Kick never resolves the swept knockdown');
  assert.notEqual(b.other.reaction, 'down', 'the target takes the ordinary light hit, not the sweep knockdown');
  assert.equal(b.other.y, 0, 'the target stays grounded on the low nudge');
  b.round.dispose();

  // The swept knockdown is a different grant: removing the crouching Lead Kick
  // leaves the standing toe nudge and refuses the held-Down route.
  const base = FIGHTERS.descriptor('angelika');
  const noLow = { ...base, id: 'angelika-no-low-kick', grants: base.grants.filter(grant => grant !== 'angelikaCrouchSlipNudge') as readonly VoluntaryAbility[] };
  const noLowRegistry = defineFighterRegistry([noLow, FIGHTERS.descriptor('boxer')]);
  const partial = branch('p1', CLOSE, { id: noLow.id, registry: noLowRegistry });
  step(partial, standKick());
  assert.equal(actionKind(partial), 'angelikaToeNudge', 'neutral Lead Kick keeps the standing route without the crouching grant');
  drainIdle(partial);
  step(partial, downKick());
  assert.equal(partial.me.action, null, 'Down + Lead Kick starts nothing without the crouching grant');
  assert.equal(partial.s.buffered ?? null, null, 'the refused press buffers nothing');
  partial.round.dispose();
});

test('the crouching Lead Kick preserves the Light hand selection and the stance follows live Down after the clip', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    assert.equal(handOf(b), 'jab', `${seat}: a fresh round starts on the near slot`);
    step(b, downKick());
    assert.equal(actionKind(b), 'angelikaCrouchSlipNudge', `${seat}: Down + Lead Kick takes the crouching route`);
    assert.equal(handOf(b), 'jab', `${seat}: the crouching start leaves the standing Light selector untouched`);
    playOutHeld(b);
    step(b, idleFightInput());
    assert.equal(b.me.crouch, false, `${seat}: releasing Down after the recovery leaves the crouch`);
    assert.equal(handOf(b), 'jab', `${seat}: the crouching clip leaves the standing selector untouched through recovery`);
    b.round.dispose();
  }

  const b = branch('p1');
  forceHand(b, 'cross');
  step(b, downKick());
  assert.equal(actionKind(b), 'angelikaCrouchSlipNudge');
  // Ride past the active window with Down held, hitstop included, then release inside the recovery.
  let landed = 0;
  for (let i = 0; i < 160 && b.me.action !== null && b.me.action.time < move.windup + move.active; i++) {
    landed += step(b, holdDown()).filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSlipNudge').length;
  }
  if (b.me.action !== null) assert.ok(b.me.action.time >= move.windup + move.active, 'the hold reaches the recovery');
  assert.equal(b.me.crouch, true, 'the held crouch carries the whole clip');
  const rest: FightEvent[] = [];
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    rest.push(...step(b, idleFightInput()));
    if (b.me.action !== null) assert.equal(b.me.crouch, true, 'the committed clip keeps the crouch while it is live');
  }
  assert.equal(b.me.action, null, 'the release never interrupts the committed recovery');
  assert.equal(landed + rest.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSlipNudge').length, 1, 'the slipper nudge landed its one contact');
  assert.equal(b.me.crouch, false, 'with Down released the stance leaves the crouch after the move');
  assert.equal(handOf(b), 'cross', 'the selector stayed on the far slot throughout the crouching slipper nudge');
  b.round.dispose();
});

test('refused stances, release boundary and held buttons leave the buffer and the selector untouched', () => {
  const b = branch('p1');
  forceHand(b, 'cross');
  const hand0 = handOf(b);
  for (const [label, sample] of [
    ['held guard with Down', frame({ block: true, down: true }, [press('leadKick')])],
    ['held guard', frame({ block: true }, [press('leadKick')])],
    ['Up + Lead Kick', frame({ up: true }, [press('leadKick')])],
    ['Left + Lead Kick', frame({ left: true }, [press('leadKick')])],
    ['Right + Up + Lead Kick', frame({ right: true, up: true }, [press('leadKick')])],
  ] as const) {
    step(b, sample);
    assert.equal(b.me.action, null, `${label}: the press starts nothing`);
    assert.equal(b.s.buffered ?? null, null, `${label}: the refused press buffers nothing`);
    assert.equal(handOf(b), hand0, `${label}: the refused press never advances the side selector`);
    step(b, idleFightInput());
  }
  // Releasing Down and pressing Lead Kick on the same transition still refuses
  // until the held stance has released on a later step.
  step(b, holdDown());
  assert.equal(b.me.crouch, true, 'the held Down enters the declared crouch');
  step(b, standKick());
  assert.equal(b.me.action, null, 'the standing press on the release transition answers nothing');
  assert.equal(b.s.buffered ?? null, null, 'the release-transition press buffers nothing');
  assert.equal(handOf(b), hand0, 'the refused press leaves the selector untouched');
  step(b, idleFightInput());
  assert.equal(b.me.crouch, false, 'the released Down leaves the crouch');
  step(b, standKick());
  assert.equal(actionKind(b), 'angelikaToeNudge', 'the plain standing press answers the toe nudge on the next step');
  drainIdle(b);
  b.round.dispose();

  const held = branch('p1');
  step(held, downKick());
  assert.equal(actionKind(held), 'angelikaCrouchSlipNudge', 'the crouching slipper nudge starts');
  const events: FightEvent[] = [];
  for (let i = 0; i < 200 && held.me.action !== null; i++) {
    events.push(...step(held, holdDown()));
  }
  assert.equal(held.me.action, null, 'no second execution follows the held buttons');
  assert.equal(events.filter(event => event.type === 'hit').length, 1, 'the first execution lands once');
  for (let i = 0; i < 30; i++) step(held, holdDown());
  assert.equal(held.me.action, null, 'holding Lead Kick without a fresh press never restarts');
  held.round.dispose();

  const airborne = createFightState('street', false, {
    p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'human' },
  }, FIGHTERS);
  airborne.phase = 'fighting';
  airborne.countdown = 0;
  airborne.player.y = 200;
  const air = new FightSession('street', false, airborne, undefined, undefined, FIGHTERS);
  air.stepFrame(downKick());
  assert.equal(air.state.player.action, null, 'an airborne Down + Lead Kick press starts nothing');
  assert.equal(seatRuntime(air.state as unknown as Fight, 'p1').lightHand, 'jab', 'the air press leaves the side selector untouched');
  air.dispose();
});

test('partial installation keeps both Lead Kick grants on their own routes', () => {
  // Without the crouching grant, neutral Lead Kick keeps the toe nudge while Down + Lead Kick refuses.
  const base = FIGHTERS.descriptor('angelika');
  const noLow = { ...base, id: 'angelika-no-low-nudge', grants: base.grants.filter(grant => grant !== 'angelikaCrouchSlipNudge') as readonly VoluntaryAbility[] };
  const noLowRegistry = defineFighterRegistry([noLow, FIGHTERS.descriptor('boxer')]);
  const a = branch('p1', CLOSE, { id: noLow.id, registry: noLowRegistry });
  step(a, standKick());
  assert.equal(actionKind(a), 'angelikaToeNudge', 'neutral Lead Kick still takes its own standing grant');
  drainIdle(a);
  step(a, downKick());
  assert.equal(a.me.action, null, 'Down + Lead Kick starts nothing without the crouching grant');
  assert.equal(a.s.buffered ?? null, null, 'the refused press buffers nothing');
  a.round.dispose();

  // Without the standing grant, neutral Lead Kick refuses while Down + Lead Kick keeps the crouching nudge.
  const noStand = { ...base, id: 'angelika-no-toe-nudge', grants: base.grants.filter(grant => grant !== 'angelikaToeNudge') as readonly VoluntaryAbility[] };
  const noStandRegistry = defineFighterRegistry([noStand, FIGHTERS.descriptor('boxer')]);
  const c = branch('p1', CLOSE, { id: noStand.id, registry: noStandRegistry });
  step(c, standKick());
  assert.equal(c.me.action, null, 'neutral Lead Kick starts nothing without the standing grant');
  step(c, downKick());
  assert.equal(actionKind(c), 'angelikaCrouchSlipNudge', 'the crouching grant answers Down + Lead Kick on its own');
  assert.equal(playOutHeld(c).filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSlipNudge').length, 1, 'the crouching move lands its one contact');
  c.round.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event and mirrors across facings', () => {
  const b = branch('p1');
  step(b, downKick());
  const first = playOutHeld(b);
  assert.equal(first.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSlipNudge').length, 1, 'the first round lands once');
  assert.equal(b.other.hp, combatData.fighters.player.hp - 9, 'the first round applies its one damage');
  b.round.dispose();
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  assert.equal(retry.me.crouch, false, 'the rebuilt round starts upright');
  assert.equal(handOf(retry), 'jab', 'the rebuilt round restores the shared hand selector');
  step(retry, downKick());
  const events = playOutHeld(retry);
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'angelikaCrouchSlipNudge').length, 1, 'the retry lands exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 9, 'the retry scores the same single damage');
  retry.round.dispose();

  for (const seat of ['p1', 'p2'] as const) {
    const f = branch(seat);
    step(f, downKick());
    const first = idleFallbackSprite('angelika', f.me, 0.01, FIGHTERS, moves);
    assert.equal(first.category, 'angelikaCrouchSlipNudge');
    assert.equal(first.index, 1);
    const geometry = fighterGeometry(f.me, false, undefined, 'angelika');
    assert.ok(geometry.hurt.length === 2, `${seat}: the live cel exposes its measured crouched envelope`);
    if (seat === 'p1') {
      assert.equal(f.me.facing, 1);
      assert.equal(geometry.hurt[0]!.left, f.me.x - 131.6 * ANGELIKA_X_SCALE, 'the right-facing seat keeps the unmirrored measured left');
    } else {
      assert.equal(f.me.facing, -1);
      assert.equal(geometry.hurt[0]!.right, f.me.x + 131.6 * ANGELIKA_X_SCALE, 'the second seat mirrors the same registered envelope');
    }
    f.round.dispose();
  }
});

test('the registered clip binds its exact pose set and the crouch/contact/return envelopes', () => {
  for (const pose of [0, 1, 2]) {
    const binding = registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaCrouchSlipNudge', pose);
    assert.equal(binding.set, 'angelikaCrouchSlipNudge');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'angelikaCrouchSlipNudge', entry: pose });
  }
  assert.throws(() => registeredClipPose(ANGELIKA_POSE_REGISTRATION, 'angelikaCrouchSlipNudge', 3), /outside its registered/,
    'the three-cel clip draws no pose beyond its own set');
  const recoil = celAt('angelikaCrouchSlipNudge', move.windup + move.active + 0.001, moves).cel;
  assert.equal(recoil.pose, 2, 'the recoil reuses the contact drawing');
  assert.deepEqual(recoil.hurt, combatData.geometry.angelikaCrouchSlipNudge[2], 'the recoil collides with the same measured envelope');
  const returnCel = celAt('angelikaCrouchSlipNudge', move.windup + move.active + 0.09 + 0.01, moves).cel;
  assert.equal(returnCel.pose, 1, 'the return redraws low-kick-load');
  assert.deepEqual(returnCel.hurt, combatData.geometry.angelikaCrouchSlipNudge[1], 'the return collides with the preparation envelope');
  const crouchCel = celAt('angelikaCrouchSlipNudge', move.windup + move.active + move.recovery - 0.01, moves).cel;
  assert.equal(crouchCel.pose, 0, 'the last recovery step returns to the reused crouch');
  assert.deepEqual(crouchCel.hurt, CROUCH, 'the final crouch cel collides with the base crouch envelope');
});
