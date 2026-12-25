import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, BANDIT_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterPubliclyPickable, type VoluntaryAbility } from '../src/fight/fighters.ts';
import { humanProfile } from '../src/fight/character.ts';
import { celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { lightHandOf, lightKindOf, meleeRoute } from '../src/fight/commands.ts';
import { registeredClip, registeredClipPose, BANDIT_POSE_REGISTRATION, poseContactBoxes } from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import type { DirectionFrame, Fight, Fighter, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { BANDIT_SCALE, scaleBoxesBy } from '../src/fight/fighter-scale.ts';

/**
 * Bandit's standing far-hand light straight «Ответный прямой» (#1052): the
 * three-cel `banditFarStraight` clip of the pinned normals package answers the
 * plain neutral grounded Light press through the shared hand alternation and
 * the standing melee route. The reused idle-a opens, the hand-load preparation
 * stays inactive, the far sleeve and fist extend from the turned far shoulder
 * through one active mid contact while the ring hand stays close to the coat,
 * and the return replays hand-load then idle-a; the root stays planted. Both
 * granted straights alternate on the shared hand selector; a partial
 * installation repeats its installed side, and a refused press never advances
 * the selector. The named CPU proof stays #1050 and public release #1042.
 */
const CLOSE = 150;
const FAR = 420;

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
  hand_box?: { left: number; bottom: number; right: number; top: number };
  hit?: Array<{ left: number; bottom: number; right: number; top: number }>;
}

const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-far-straight-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/bandit/normals-v1/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const pinned = JSON.parse(readFileSync(new URL('../../handoff/fighters/bandit/normals-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { file: string; anchor: number[]; scale: number; contact?: number[] }>;
};
const move = moves.banditFarStraight;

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
const lightPress = (): FightInput => frame({}, [press('light')]);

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

/** Bandit in either seat against a human-driven standing Boxer, at one gap. */
function branch(seat: 'p1' | 'p2', gap = CLOSE, options: { id?: string; registry?: typeof FIGHTERS } = {}): Branch {
  const id = options.id ?? 'bandit';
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
  for (let i = 0; i < 160 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the straight returns Bandit to the idle stance');
  return events;
}

const handOf = (b: Branch): 'jab' | 'cross' => seatRuntime(b.s, b.seat).lightHand;
const forceHand = (b: Branch, hand: 'jab' | 'cross'): void => { (seatRuntime(b.s, b.seat) as unknown as { lightHand: 'jab' | 'cross' }).lightHand = hand; };
const actionKind = (b: Branch): string | undefined => b.me.action?.kind;

test('the far straight joins the catalog, the shared light slots and the measured light tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 169, 'the far-hand straight moves the rules identity');
  assert.equal((ATTACK_IDS as readonly string[]).includes('banditFarStraight'), true, 'the far straight is a catalog attack');
  assert.deepEqual(BANDIT_ATTACK_IDS, ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'], 'the released kit names both standing light straights, the downward heavy, the standing Lead Kick and the standing Rear Kick');
  assert.deepEqual(fighterAttackGrants('bandit'), ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'], 'Bandit owns both standing straights, the downward heavy, the standing Lead Kick and the standing Rear Kick');
  assert.deepEqual(meleeRoute('banditFarStraight'), { stance: 'standing', entry: 'standalone', transition: 'hold' },
    'the far straight is one standalone standing route');
  assert.equal(lightHandOf('banditNearStraight'), 'jab', 'the near straight takes the near-hand jab slot');
  assert.equal(lightHandOf('banditFarStraight'), 'cross', 'the far straight takes the far-hand cross slot');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('banditFarStraight')), false,
    'the far straight joins no recipe');
  assert.equal(spriteSets.banditFarStraight.count, 3, 'the registered set carries the reused idle, the hand-load prep and the far-straight contact');
  const clip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditFarStraight');
  assert.equal(clip.set, 'banditFarStraight');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds idle-a, hand-load and the far-straight contact');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.banditFarStraight[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  assert.equal(manifest.banditFarStraight[0], manifest.bandit[0], 'the clip opens with the exact idle-a registration');
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 1, 0], 'the GIF rhythm: hand-load, contact, recoil on the same drawing, return, idle');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.07, 0.07, 0.07, 0.09, 0.10], 'the pinned preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.07);
  assert.equal(move.active, 0.07);
  assert.equal(move.recovery, 0.26);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.damage, 9, 'the standing light joins the shared light damage row');
  assert.equal(move.level, 'mid', 'the straight is a mid');
  assert.equal(move.push, 18);
  assert.equal(move.hitstun, 0.32);
  assert.deepEqual(move.stop, [0.04, 0.065]);
  assert.equal(move.reaction, 'light');
  assert.equal(move.lift, 0);
  assert.equal('advance' in combatData.moves.banditFarStraight, false, 'no step advance is declared');
  assert.equal('slide' in combatData.moves.banditFarStraight, false, 'no slide travel is declared');
  assert.equal(move.range, 169 * BANDIT_SCALE + 65, 'the catalog reach follows the active zone');
  assert.deepEqual(move.cels[1]!.hit, scaleBoxesBy(ledger[2]!.hit!, BANDIT_SCALE), 'the calibrated far-sleeve zone rides the active cel');
  for (const index of [0, 2, 3, 4]) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: preparation, recoil and recovery carry no active box`);
});

test('the approved cels are certified against the pinned normals package, checksums and the lossless ledger', () => {
  assert.deepEqual(ledger.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(ledger.map(entry => entry.pose), ['idle-a', 'hand-load', 'far-straight']);
  assert.deepEqual(ledger.map(entry => entry.id),
    ['bandit-far-straight-idle-a', 'bandit-far-straight-hand-load', 'bandit-far-straight-far-straight']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'banditFarStraight');
    assert.equal(entry.source_revision, '69755112d93e1d72bb2740d94f828925953de324', `${entry.id}: the pinned normals revision`);
    assert.equal(entry.rgba_matches_source, true, `${entry.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${entry.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${entry.id}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/bandit/normals-v1/', '')), `${entry.id}: matches the pinned checksum`);
    const frame = manifest.banditFarStraight[entry.index]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: entry.registration.width, height: entry.registration.height, anchorX: entry.registration.anchorX, anchorY: entry.registration.anchorY, scale: entry.registration.scale },
      `${entry.id}: runtime manifest registration`,
    );
    const sourceFrame = pinned.frames[entry.pose]!;
    assert.deepEqual([frame.anchorX, frame.anchorY, frame.scale], sourceFrame.anchor.concat(sourceFrame.scale) as unknown as number[],
      `${entry.id}: keeps the pinned handoff anchor and scale verbatim`);
    const bytes = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${entry.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256, `${entry.id}: runtime hash`);
    assert.deepEqual(combatData.geometry.banditFarStraight[entry.index], scaleBoxesBy(entry.hurt, BANDIT_SCALE), `${entry.id}: geometry table matches the ledger`);
    assert.equal(Math.abs(entry.sole_above_anchor) <= 8, true, `${entry.id}: anchor keeps the boots on the ground line`);
  }
  const idle = ledger[0]!;
  assert.equal(idle.source_sha256, '3413cd206639697589bae117de75e28714b1cc39503176fef58185865c9fbac7', 'the opening cel is the base kit idle-a drawing');
  assert.deepEqual(scaleBoxesBy(idle.hurt, BANDIT_SCALE), combatData.geometry.bandit, 'the reused idle cel keeps the base standing envelope');
  for (const entry of ledger.slice(1)) {
    assert.ok(entry.crown > idle.crown - 2 && entry.crown < idle.crown + 2, `${entry.pose}: the standing scale stays close to the kit`);
  }
  assert.deepEqual(manifest.banditFarStraight[0], manifest.bandit[0], 'the runtime manifest reuses the base idle frame exactly');
  assert.equal(ledger[2]!.source_sha256, 'ca0b92eda664f3971c0fc471c83c33ca3aa617ddce903d3ab355ef5f1c48f470', 'the contact drawing is the pinned far-straight cel');
});

test('the active zone follows the visible far sleeve and contact point in the mid band', () => {
  const contact = ledger[2]!;
  const sourceContact = pinned.frames['far-straight']!.contact!;
  assert.deepEqual(sourceContact, [490, 157], 'the pinned registration names the far-sleeve contact point');
  const expectedX = Number(((sourceContact[0]! - 206.279) * 0.522).toFixed(1));
  const expectedHeight = Number(((711 - sourceContact[1]!) * 0.522).toFixed(1));
  assert.deepEqual(contact.contact_scene, { x: expectedX, height: expectedHeight }, 'the scene contact point maps the pinned anchor and scale');
  assert.ok(expectedX > 140, 'the far straight reaches measurably farther forward than the near straight');
  const zone = ledger[2]!.hit![0]!;
  assert.deepEqual(zone, { left: 60, bottom: 262, right: 169, top: 312 }, 'the calibrated far-sleeve zone');
  assert.ok(zone.left <= expectedX && expectedX <= zone.right && zone.bottom <= expectedHeight && expectedHeight <= zone.top,
    'the active zone covers the drawn contact point');
  assert.ok(contact.hand_box!.right > expectedX, 'the drawn fist extends past the pinned contact point');
  assert.ok(zone.right > contact.hand_box!.right + 10, 'the active zone carries the forward reach margin');
  assert.ok(zone.bottom >= 240 && zone.top <= 320, 'the zone stays in the standing mid band');
  const envelope = contact.hurt;
  for (let i = 1; i < envelope.length; i++) assert.equal(envelope[i]!.bottom, envelope[i - 1]!.top, `band ${i} continues the envelope`);
  assert.equal(envelope[0]!.bottom, 0, 'the envelope starts at the ground line');
  const idleEnvelope = combatData.geometry.bandit;
  const prepEnvelope = combatData.geometry.banditFarStraight[1]!;
  const strikeEnvelope = combatData.geometry.banditFarStraight[2]!;
  const widestRight = (envelope: typeof idleEnvelope) => Math.max(...envelope.map(box => box.right));
  const widestBack = (envelope: typeof idleEnvelope) => Math.min(...envelope.map(box => box.left));
  assert.ok(widestRight(prepEnvelope) > widestRight(idleEnvelope) + 8, 'the hand-load prep opens the stance wider than the idle silhouette');
  assert.ok(widestBack(prepEnvelope) < widestBack(idleEnvelope) - 2, 'the prep opens the back edge of the stance');
  assert.ok(widestRight(strikeEnvelope) > widestRight(prepEnvelope) + 30, 'the far sleeve extends well beyond the preparation silhouette');
  assert.equal(contact.hurt[0]!.bottom, 0, 'the strike cel keeps the grounded envelope');
});

test('the released descriptor answers both standing Lights and the Animation Viewer and guide list the far straight', () => {
  const d = FIGHTERS.descriptor('bandit');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy, Lead Kick and Rear Kick buttons answer the straights, the downward heavy and both standing kicks');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'], 'the base controls and the released attacks are granted');
  assert.equal(fighterPubliclyPickable('bandit'), true, 'the released identity joins the public pickers (#1042)');
  const profile = humanProfile('bandit');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Light, Heavy, Lead Kick and Rear Kick buttons are the declared attack commands');
  const route = versusGuideEntries('bandit', FIGHTERS).filter(entry => entry.move === 'banditFarStraight');
  assert.equal(route.length, 1, 'the seat guide lists exactly one far-hand straight');
  assert.equal(route[0]!.steps.length, 1, 'the guide route is the plain Light press');
  assert.deepEqual(route[0]!.steps[0], { button: 'light' });
  assert.equal(route[0]!.copy.ru.label, 'Ответный прямой');
  const viewer = characterById('bandit');
  const scene = viewer.scenes.find(entry => entry.id === 'banditFarStraight');
  assert.ok(scene, 'the Animation Viewer stages the far-straight scene');
  assert.equal(scene!.label, 'Ответный прямой', 'the viewer card carries the pinned move name');
  assert.equal(scene!.kind, 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff'], 'the released opponent declares the guard outcomes');
});

test('two fresh Light presses alternate the near and far straights and match their visible poses', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    assert.equal(handOf(b), 'jab', `${seat}: a fresh round starts on the near slot`);
    step(b, lightPress());
    assert.equal(actionKind(b), 'banditNearStraight', `${seat}: the first press answers the near straight`);
    let sprite = idleFallbackSprite('bandit', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, 'banditNearStraight', `${seat}: the near clip draws its own registered set`);
    assert.equal(sprite.index, 1, `${seat}: the near windup draws the hand-load preparation`);
    assert.equal(handOf(b), 'cross', `${seat}: the near start flips the shared selector to the far slot`);
    const first = drain(b);
    assert.equal(first.filter(event => event.type === 'hit' && event.attack === 'banditNearStraight').length, 1, `${seat}: the near straight lands once`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 9, `${seat}: the near straight scores its own light damage once`);
    for (let i = 0; i < 12; i++) step(b, idleFightInput());

    b.other.x = b.me.x + b.me.facing * CLOSE;
    step(b, lightPress());
    assert.equal(actionKind(b), 'banditFarStraight', `${seat}: the second fresh press answers the far straight`);
    sprite = idleFallbackSprite('bandit', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, 'banditFarStraight', `${seat}: the far clip draws its own registered set`);
    assert.equal(sprite.index, 1, `${seat}: the far windup draws the shared hand-load preparation`);
    assert.equal(handOf(b), 'jab', `${seat}: the far start flips the shared selector back to the near slot`);
    const second = drain(b);
    assert.equal(second.filter(event => event.type === 'hit' && event.attack === 'banditFarStraight').length, 1, `${seat}: the far straight lands once`);
    assert.equal(second.filter(event => event.type === 'hit' && event.attack === 'banditNearStraight').length, 0, `${seat}: the far press never replays the near straight`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 18, `${seat}: the far straight scores exactly one more light hit`);
    assert.equal(b.me.action, null, `${seat}: both straights complete into the idle stance`);
    b.round.dispose();
  }
});

test('the far straight reaches the far-only gap that the near straight cannot reach', () => {
  const farOnly = branch('p1', 210);
  forceHand(farOnly, 'cross');
  step(farOnly, lightPress());
  assert.equal(actionKind(farOnly), 'banditFarStraight');
  const farEvents = drain(farOnly);
  assert.equal(farEvents.filter(event => event.type === 'hit' && event.attack === 'banditFarStraight').length, 1,
    'the far sleeve reaches the target at 210 px');
  assert.equal(farOnly.other.hp, combatData.fighters.player.hp - 9, 'the far hit applies its single light damage');
  farOnly.round.dispose();

  const nearOnly = branch('p1', 210);
  step(nearOnly, lightPress());
  assert.equal(actionKind(nearOnly), 'banditNearStraight');
  const nearEvents = drain(nearOnly);
  assert.equal(nearEvents.filter(event => event.type === 'miss').length, 1, 'the near straight whiffs at 210 px');
  assert.equal(nearOnly.other.hp, combatData.fighters.player.hp, 'the out-of-range near straight scores nothing');
  nearOnly.round.dispose();
});

test('a partial installation accepts its one installed straight side', () => {
  assert.equal(lightKindOf('cross', false, false, false, 'near'), 'banditNearStraight', 'near-only repeats the near straight on the cross slot');
  assert.equal(lightKindOf('jab', false, false, false, 'far'), 'banditFarStraight', 'far-only answers the jab slot with the far straight');
  assert.equal(lightKindOf('jab', false, false, false, 'both'), 'banditNearStraight');
  assert.equal(lightKindOf('cross', false, false, false, 'both'), 'banditFarStraight');
  const base = FIGHTERS.descriptor('bandit');
  for (const installed of ['banditNearStraight', 'banditFarStraight'] as const) {
    const other = installed === 'banditNearStraight' ? 'banditFarStraight' : 'banditNearStraight';
    const descriptor = {
      ...base,
      id: `bandit-${installed === 'banditNearStraight' ? 'near' : 'far'}-only`,
      grants: base.grants.filter(grant => grant !== other) as readonly VoluntaryAbility[],
    };
    const registry = defineFighterRegistry([descriptor, FIGHTERS.descriptor('boxer')]);
    const b = branch('p1', CLOSE, { id: descriptor.id, registry });
    for (let pressIndex = 0; pressIndex < 2; pressIndex++) {
      b.other.x = b.me.x + b.me.facing * CLOSE;
      const handBefore = handOf(b);
      step(b, lightPress());
      assert.equal(actionKind(b), installed, `${descriptor.id}: press ${pressIndex + 1} accepts the installed ${installed} side from ${handBefore}`);
      assert.equal(handOf(b), installed === 'banditNearStraight' ? 'cross' : 'jab', `${descriptor.id}: the actual start points the shared selector at the opposite side`);
      const events = drain(b);
      assert.equal(events.filter(event => event.type === 'hit' && event.attack === installed).length, 1, `${descriptor.id}: the installed straight lands once`);
      for (let i = 0; i < 12; i++) step(b, idleFightInput());
    }
    b.round.dispose();
  }
});

test('the contact lives exactly inside the active window, the root stays planted and the light tuning applies once', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    forceHand(b, 'cross');
    const rootX = b.me.x, otherX = b.other.x;
    const events = step(b, lightPress());
    assert.equal(actionKind(b), 'banditFarStraight');
    const windup = move.windup, active = move.active;
    let sawHit = false;
    let time = 0;
    while (b.me.action !== null) {
      time = b.me.action.time;
      const inWindow = time > windup && time <= windup + active;
      for (const event of events.splice(0)) {
        if (event.type !== 'hit') continue;
        sawHit = true;
        assert.ok(inWindow, `${seat}: the contact lands inside the active window (t=${time.toFixed(4)})`);
      }
      events.push(...step(b, idleFightInput()));
      assert.equal(b.me.x, rootX, `${seat}: the fixed root does not move (t=${time.toFixed(4)})`);
    }
    assert.ok(sawHit, `${seat}: the far straight connects`);
    assert.equal(b.other.maxHp - b.other.hp, 9, `${seat}: the single contact applies once`);
    assert.equal(b.other.y, 0, `${seat}: the light mid keeps the target grounded`);
    const away = (b.other.x - otherX) * b.me.facing;
    assert.ok(away > 0 && away < 40, `${seat}: the push moves the target away (${away.toFixed(2)})`);
    b.round.dispose();
  }
  assert.equal(strikeAt('banditFarStraight', 0), -1);
  assert.equal(strikeAt('banditFarStraight', move.windup - 1 / 120), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('banditFarStraight', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('banditFarStraight', move.windup + move.active - 1 / 120), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('banditFarStraight', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('banditFarStraight', move.windup + move.active + move.recovery - 1 / 120), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('banditFarStraight', time, moves).cel;
  assert.equal(cel(0).pose, 1, 'the preparation draws hand-load');
  assert.equal(cel(move.windup).pose, 2, 'the contact draws the far straighter');
  assert.equal(cel(move.windup + move.active).pose, 2, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.07).pose, 1, 'the return replays hand-load');
  assert.equal(cel(move.windup + move.active + move.recovery - 0.01).pose, 0, 'the finish settles into idle-a');
});

test('the standing guard holds the far straight and a whiff leaves a reusable recovery', () => {
  const b = branch('p1');
  forceHand(b, 'cross');
  for (let i = 0; i < 12; i++) step(b, idleFightInput(), frame({ block: true }));
  assert.equal(b.other.blocking, true, 'the Boxer holds the standing guard');
  const hp0 = b.other.hp, guard0 = b.other.guard, facing = b.other.facing;
  step(b, lightPress(), frame({ block: true }));
  assert.equal(actionKind(b), 'banditFarStraight');
  const events = drain(b, frame({ block: true }));
  assert.equal(events.filter(event => event.type === 'block' && event.attack === 'banditFarStraight').length, 1,
    'the held standing guard resolves the mid far straight once');
  assert.equal(events.filter(event => event.type === 'hit').length, 0, 'the guard takes no hit');
  assert.equal(b.other.hp, hp0, 'a blocked far straight scores no health');
  assert.ok(b.other.guard < guard0, 'the guard meter pays');
  assert.equal(b.other.facing, facing, 'the block never swaps sides');
  b.round.dispose();

  const far = branch('p1', FAR);
  forceHand(far, 'cross');
  step(far, lightPress());
  assert.equal(actionKind(far), 'banditFarStraight', 'the whiff press still starts the far straight');
  const whiff = drain(far);
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the far straight cannot reach the out-of-range target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.other.hp, combatData.fighters.player.hp, 'the whiff scores nothing');
  // A fresh press after the recovery answers again, proving the recovery is usable.
  far.other.x = far.me.x + far.me.facing * CLOSE;
  forceHand(far, 'cross');
  step(far, lightPress());
  assert.equal(actionKind(far), 'banditFarStraight', 'the recovered seat can start the far straight again');
  assert.equal(drain(far).filter(event => event.type === 'hit' && event.attack === 'banditFarStraight').length, 1, 'the second far press lands');
  far.round.dispose();
});

test('every refused stance or button leaves the buffer and the side selector untouched', () => {
  const b = branch('p1');
  forceHand(b, 'cross');
  const hand0 = handOf(b);
  for (const [label, sample] of [
    ['held guard', frame({ block: true }, [press('light')])],
    ['held down+guard', frame({ down: true, block: true }, [press('light')])],
    ['heavy under guard', frame({ block: true }, [press('heavy')])],
    ['rear kick under guard', frame({ block: true }, [press('rearKick')])],
  ] as const) {
    step(b, sample);
    assert.equal(b.me.action, null, `${label}: the press starts nothing`);
    assert.equal(b.s.buffered ?? null, null, `${label}: the refused press buffers nothing`);
    assert.equal(handOf(b), hand0, `${label}: the refused press never advances the side selector`);
    step(b, idleFightInput());
  }
  // The held Down + Light press now belongs to the declared crouching straight
  // (#1056) and still leaves the standing side selector untouched.
  step(b, frame({ down: true }, [press('light')]));
  assert.equal(actionKind(b), 'banditLowStraight', 'the held crouch hands Light to the crouching straight');
  assert.equal(handOf(b), hand0, 'the crouching straight never advances the standing side selector');
  for (let i = 0; i < 160 && b.me.action !== null; i++) step(b, frame({ down: true }));
  assert.equal(b.me.action, null, 'the crouching straight completes into the held crouch');
  step(b, idleFightInput());
  const airborne = createFightState('street', false, {
    p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' },
  }, FIGHTERS);
  airborne.phase = 'fighting';
  airborne.countdown = 0;
  airborne.player.y = 200;
  const air = new FightSession('street', false, airborne, undefined, undefined, FIGHTERS);
  air.stepFrame(frame({}, [press('light')]));
  assert.equal(air.state.player.action, null, 'an airborne Light press starts nothing');
  assert.equal(seatRuntime(air.state as unknown as Fight, 'p1').lightHand, 'jab', 'the air press leaves the side selector untouched');
  air.dispose();
  b.round.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1');
  forceHand(b, 'cross');
  step(b, lightPress());
  const first = drain(b);
  assert.equal(first.filter(event => event.type === 'hit' && event.attack === 'banditFarStraight').length, 1, 'the first round lands once');
  assert.equal(b.other.hp, combatData.fighters.player.hp - 9, 'the first round applies its one damage');
  b.round.dispose();
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  assert.equal(handOf(retry), 'jab', 'the rebuilt round restores the shared hand selector');
  assert.equal(retry.other.hp, retry.other.maxHp, 'the rebuilt round restores health');
  forceHand(retry, 'cross');
  step(retry, lightPress());
  const events = drain(retry);
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'banditFarStraight').length, 1, 'the retry lands exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 9, 'the retry scores the same single damage');
  retry.round.dispose();
});

test('the registered clip binds its exact pose set and the recoil envelope of the same drawing', () => {
  for (const pose of [0, 1, 2]) {
    const binding = registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditFarStraight', pose);
    assert.equal(binding.set, 'banditFarStraight');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'banditFarStraight', entry: pose });
  }
  assert.throws(() => registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditFarStraight', 3), /outside its registered/,
    'the three-cel clip draws no pose beyond its own set');
  const recoil = celAt('banditFarStraight', move.windup + move.active + 0.001, moves).cel;
  assert.equal(recoil.pose, 2, 'the recoil reuses the contact drawing');
  assert.deepEqual(recoil.hurt, combatData.geometry.banditFarStraight[2], 'the recoil collides with the same measured envelope');
});
