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
 * Bandit's standing Rear Kick «Тяжёлый удар ногой» (#1055): the three-cel
 * `banditShoePress` clip of the pinned normals package answers the plain
 * neutral grounded Rear Kick press through the shared standing melee route.
 * The reused idle-a opens, the kick-load preparation stays inactive, the
 * committed high-silhouette shoe meets one blockable mid at raised mid-band
 * height while the supporting sole stays grounded and the 5 px follow-through
 * stays inside normal separation, and the return replays kick-load then idle-a.
 * The kick never moves the standing Light hand selector; the crouching Rear
 * Kick sweep lives in its own #1059 task, the named CPU proof stays #1050 and
 * public release stays #1042.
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
  shoe_box?: { left: number; bottom: number; right: number; top: number };
  hit?: Array<{ left: number; bottom: number; right: number; top: number }>;
}

const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-shoe-press-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/bandit/normals-v1/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const pinned = JSON.parse(readFileSync(new URL('../../handoff/fighters/bandit/normals-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, {
    file: string; anchor: number[]; scale: number; contact?: number[];
    segments?: Record<string, [number[], number[]]>;
  }>;
  plantedSoleAudit: Record<string, { previewSoleDeltaPx: number[] }>;
};
const move = moves.banditShoePress;
const leadKick = moves.banditShoeNudge;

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
  for (let i = 0; i < 240 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the heavy kick returns Bandit to the idle stance');
  return events;
}

const handOf = (b: Branch): 'jab' | 'cross' => seatRuntime(b.s, b.seat).lightHand;
const forceHand = (b: Branch, hand: 'jab' | 'cross'): void => { (seatRuntime(b.s, b.seat) as unknown as { lightHand: 'jab' | 'cross' }).lightHand = hand; };
const actionKind = (b: Branch): string | undefined => b.me.action?.kind;

test('the heavy kick joins the catalog, the standing Rear Kick route and the shared kick tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 176, 'the standing Rear Kick moves the rules identity');
  assert.equal((ATTACK_IDS as readonly string[]).includes('banditShoePress'), true, 'the heavy kick is a catalog attack');
  assert.deepEqual(BANDIT_ATTACK_IDS, ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'], 'the released kit names both straights, the downward heavy, the standing Lead Kick and the standing Rear Kick');
  assert.deepEqual(fighterAttackGrants('bandit'), ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'], 'Bandit owns both straights, the downward heavy, the standing Lead Kick and the standing Rear Kick');
  assert.deepEqual(meleeRoute('banditShoePress'), { stance: 'standing', entry: 'standalone', transition: 'hold' },
    'the heavy kick is one standalone standing route');
  assert.equal(lightHandOf('banditShoePress'), null, 'the kick is no light hand and never moves the light selector');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('banditShoePress')), false,
    'the heavy kick joins no chain');
  assert.equal(spriteSets.banditShoePress.count, 3, 'the registered set carries the reused idle, kick-load prep and shoe-press contact');
  const clip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditShoePress');
  assert.equal(clip.set, 'banditShoePress');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds idle-a, kick-load and the shoe-press contact');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.banditShoePress[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  assert.equal(manifest.banditShoePress[0], manifest.bandit[0], 'the clip opens with the exact idle-a registration');
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 1, 0], 'the GIF rhythm: kick-load, contact, recoil on the same drawing, return, idle');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.13, 0.09, 0.1, 0.13, 0.1], 'the pinned preview timeline plus the Bandit idle settle is the runtime timeline');
  assert.equal(move.windup, 0.13);
  assert.equal(move.active, 0.09);
  assert.equal(move.recovery, 0.33);
  assert.ok(Math.abs(move.windup + move.active + move.recovery - 0.55) < 1e-9, 'the heavy kick commits a 0.55 s clip');
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.damage, 12, 'the heavy kick joins the shared kick damage row');
  assert.equal(move.level, 'mid', 'the heavy kick is one blockable mid');
  assert.equal(move.push, 40);
  assert.equal(move.hitstun, 0.4);
  assert.deepEqual(move.stop, [0.05, 0.075]);
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.lift, 0);
  assert.deepEqual(move.advance, [5, 5, 5, 5, 5].map(value => value * BANDIT_SCALE), 'the staged 5 px preview follow-through rides the shared advance accounting');
  assert.equal('slide' in combatData.moves.banditShoePress, false, 'no slide travel is declared');
  assert.equal(move.range, 142.3 * BANDIT_SCALE + 65, 'the catalog reach follows the active shoe zone');
  assert.deepEqual(move.cels[1]!.hit, scaleBoxesBy(ledger[2]!.hit!, BANDIT_SCALE), 'the calibrated raised-shoe zone rides the active cel');
  for (const index of [0, 2, 3, 4]) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: preparation, recoil and recovery carry no active box`);
  assert.ok(move.windup > leadKick.windup && move.recovery > leadKick.recovery, 'the committed rear kick starts and recovers slower than the Lead Kick');
  assert.ok(move.windup + move.active + move.recovery > leadKick.windup + leadKick.active + leadKick.recovery,
    'the whole rear kick commits longer than the short Lead Kick');
  assert.ok(move.range > leadKick.range, 'the rear kick reaches further than the Lead Kick');
  assert.ok(move.cels[1]!.hit[0]!.bottom > leadKick.cels[1]!.hit[0]!.top, 'the rear kick contact sits visibly higher than the Lead Kick');
});

test('the approved cels are certified against the pinned normals package, checksums and the lossless ledger', () => {
  assert.deepEqual(ledger.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(ledger.map(entry => entry.pose), ['idle-a', 'kick-load', 'shoe-press']);
  assert.deepEqual(ledger.map(entry => entry.id),
    ['bandit-shoe-press-idle-a', 'bandit-shoe-press-kick-load', 'bandit-shoe-press-shoe-press']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'banditShoePress');
    assert.equal(entry.source_revision, '69755112d93e1d72bb2740d94f828925953de324', `${entry.id}: the pinned normals revision`);
    assert.equal(entry.rgba_matches_source, true, `${entry.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${entry.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${entry.id}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/bandit/normals-v1/', '')), `${entry.id}: matches the pinned checksum`);
    const frame = manifest.banditShoePress[entry.index]!;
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
    assert.deepEqual(combatData.geometry.banditShoePress[entry.index], scaleBoxesBy(entry.hurt, BANDIT_SCALE), `${entry.id}: geometry table matches the ledger`);
    assert.equal(Math.abs(entry.sole_above_anchor) <= 8, true, `${entry.id}: anchor keeps the supporting sole on the ground line`);
  }
  const idle = ledger[0]!;
  assert.equal(idle.source_sha256, '3413cd206639697589bae117de75e28714b1cc39503176fef58185865c9fbac7', 'the opening cel is the base kit idle-a drawing');
  assert.deepEqual(scaleBoxesBy(idle.hurt, BANDIT_SCALE), combatData.geometry.bandit, 'the reused idle cel keeps the base standing envelope');
  assert.deepEqual(manifest.banditShoePress[0], manifest.bandit[0], 'the runtime manifest reuses the base idle frame exactly');
  for (const pose of ['kick-load', 'shoe-press'] as const) {
    const sourceFrame = pinned.frames[pose]!;
    const worldLength = (segment: [number[], number[]]): number =>
      Math.hypot(segment[1]![0]! - segment[0]![0]!, segment[1]![1]! - segment[0]![1]!) * sourceFrame.scale;
    const eyeToChin = worldLength(sourceFrame.segments!['eye-to-chin']!);
    const faceWidth = worldLength(sourceFrame.segments!['face-width']!);
    assert.ok(eyeToChin > 26.8 && eyeToChin < 44.2, `${pose}: keeps the pinned physical head scale`);
    assert.ok(faceWidth > 37.6 && faceWidth < 57.7, `${pose}: keeps the pinned physical face scale`);
  }
  const planted = pinned.plantedSoleAudit['kick-load']!.previewSoleDeltaPx;
  assert.ok(planted.every(delta => Math.abs(delta) <= 8), 'the kick-load preparation keeps the supporting sole planted within the preview tolerance');
  assert.equal(ledger[1]!.crown <= idle.crown, true, 'the kick-load preparation stays at or below the standing kit height');
  assert.ok(ledger[2]!.crown < idle.crown && ledger[2]!.crown > idle.crown - 15, 'the engaging torso lowers the crown without changing the physical scale');
  for (const entry of ledger) assert.equal(entry.hurt[0]!.bottom, 0, `${entry.pose}: the silhouette stays grounded at the anchor`);
});

test('the active zone follows the visible raised shoe at mid-band height and higher than the Lead Kick', () => {
  const contact = ledger[2]!;
  const sourceContact = pinned.frames['shoe-press']!.contact!;
  assert.deepEqual(sourceContact, [551, 367], 'the pinned registration names the raised shoe contact point');
  const expectedX = Number(((sourceContact[0]! - 292.332) * 0.52).toFixed(1));
  const expectedHeight = Number(((700 - sourceContact[1]!) * 0.52).toFixed(1));
  assert.deepEqual(contact.contact_scene, { x: expectedX, height: expectedHeight }, 'the scene contact point maps the pinned anchor and scale');
  assert.equal(expectedX, 134.5);
  assert.equal(expectedHeight, 173.2);
  const zone = ledger[2]!.hit![0]!;
  assert.deepEqual(zone, { left: 119.9, bottom: 158.1, right: 142.3, top: 180.4 }, 'the calibrated raised-shoe zone');
  assert.deepEqual(contact.shoe_box, zone, 'the active zone is the measured shoe at the contact window');
  assert.ok(zone.left <= expectedX && expectedX <= zone.right && zone.bottom <= expectedHeight && expectedHeight <= zone.top,
    'the active zone covers the drawn contact point');
  assert.ok(zone.bottom >= 120 && zone.top <= 220, 'the zone stays at the committed raised mid-band height');
  assert.ok(zone.bottom * BANDIT_SCALE > leadKick.cels[1]!.hit[0]!.top, 'the raised shoe contact sits visibly higher than the Lead Kick');
  assert.ok(zone.right * BANDIT_SCALE > leadKick.cels[1]!.hit[0]!.right, 'the raised shoe reaches further forward than the Lead Kick');
  const envelope = contact.hurt;
  for (let i = 1; i < envelope.length; i++) assert.equal(envelope[i]!.bottom, envelope[i - 1]!.top, `band ${i} continues the envelope`);
  assert.equal(envelope[0]!.bottom, 0, 'the envelope starts at the ground line');
  const idleEnvelope = combatData.geometry.bandit;
  const prepEnvelope = combatData.geometry.banditShoePress[1]!;
  const strikeEnvelope = combatData.geometry.banditShoePress[2]!;
  const widestRight = (boxes: typeof idleEnvelope) => Math.max(...boxes.map(box => box.right));
  const widestBack = (boxes: typeof idleEnvelope) => Math.min(...boxes.map(box => box.left));
  assert.ok(widestBack(prepEnvelope) < widestBack(idleEnvelope) - 8, 'the kick-load prep opens the back edge of the stance wider than the idle silhouette');
  assert.ok(widestRight(strikeEnvelope) > widestRight(idleEnvelope) + 30, 'the raised shoe extends past the standing silhouette');
  assert.ok(widestBack(strikeEnvelope) < widestBack(idleEnvelope) - 30, 'the engaging torso widens the coat back past the idle silhouette');
  assert.ok(contact.pose_bounds.facingRight.back > 80 && contact.pose_bounds.facingLeft.back > 80,
    'both facings keep the coat back extent and the planted support');
  assert.equal(contact.hurt[0]!.bottom, 0, 'the strike cel keeps the grounded envelope');
});

test('the released descriptor answers the standing Rear Kick and the Animation Viewer and guide list the heavy kick', () => {
  const d = FIGHTERS.descriptor('bandit');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy, Lead Kick and Rear Kick buttons answer the released attacks');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'], 'the base controls and the released attacks are granted');
  assert.equal(fighterPubliclyPickable('bandit'), true, 'the released identity joins the public pickers (#1042)');
  const profile = humanProfile('bandit');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Rear Kick button is the fourth declared attack command');
  assert.equal(profile.jump, false);
  assert.equal(profile.dodge, false);
  const route = versusGuideEntries('bandit', FIGHTERS).filter(entry => entry.move === 'banditShoePress');
  assert.equal(route.length, 1, 'the seat guide lists exactly one standing rear kick');
  assert.deepEqual(route[0]!.steps, [{ button: 'rearKick' }], 'the guide route is the plain Rear Kick press');
  assert.equal(route[0]!.copy.ru.label, 'Тяжёлый удар ногой');
  assert.equal(route[0]!.copy.en.label, 'Heavy Kick');
  const viewer = characterById('bandit');
  const scene = viewer.scenes.find(entry => entry.id === 'banditShoePress');
  assert.ok(scene, 'the Animation Viewer stages the heavy-kick scene');
  assert.equal(scene!.label, 'Тяжёлый удар ногой', 'the viewer card carries the pinned move name');
  assert.equal(scene!.kind, 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff'], 'the released opponent declares the guard outcomes');
});

test('the plain standing Rear Kick starts the heavy kick in both seats and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, rearKickPress());
    assert.equal(actionKind(b), 'banditShoePress', `${seat}: the heavy kick starts`);
    assert.notEqual(actionKind(b), 'rearKick', `${seat}: the generic kick is never started beside it`);
    assert.equal(b.me.action?.chain, 0);
    const sprite = idleFallbackSprite('bandit', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, 'banditShoePress', `${seat}: the kick clip draws its own registered set`);
    assert.equal(sprite.index, 1, `${seat}: the windup draws the kick-load preparation`);
    const events = drain(b);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'banditShoePress').length, 1, `${seat}: the kick lands once`);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'rearKick').length, 0, `${seat}: no generic kick contact is resolved`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 12, `${seat}: one heavy kick scores its single kick damage`);
    assert.equal(b.other.y, 0, `${seat}: the mid keeps the target grounded`);
    b.round.dispose();
  }
});

test('the contact lives exactly inside the active window, resolves once, and spends the authored 5 px follow-through', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const rootX = b.me.x, otherX = b.other.x;
    let batch = step(b, rearKickPress());
    assert.equal(actionKind(b), 'banditShoePress');
    const all: FightEvent[] = [];
    let hitSeen = 0;
    let forward = 0;
    while (b.me.action !== null) {
      const time = b.me.action.time;
      const inWindow = time > move.windup - 1e-6 && time <= move.windup + move.active + 1e-6;
      for (const event of batch) {
        all.push(event);
        if (event.type !== 'hit') continue;
        hitSeen++;
        assert.equal(event.attack, 'banditShoePress');
        assert.ok(inWindow, `${seat}: the contact lands inside the active window (t=${time.toFixed(4)})`);
      }
      batch = step(b, idleFightInput());
      forward = Math.max(forward, (b.me.x - rootX) * b.me.facing);
    }
    for (const event of batch) {
      all.push(event);
      if (event.type === 'hit') {
        hitSeen++;
        assert.equal(event.attack, 'banditShoePress');
      }
    }
    assert.equal(hitSeen, 1, `${seat}: the ordinary heavy-kick contact is evaluated once`);
    assert.equal(all.filter(event => event.type === 'hit' && event.attack === 'banditShoePress').length, 1,
      `${seat}: every hit event belongs to the one heavy-kick contact`);
    assert.equal(b.other.maxHp - b.other.hp, 12, `${seat}: the single contact applies its damage once`);
    assert.equal(b.other.y, 0, `${seat}: the mid keeps the target grounded`);
    assert.ok(forward > 5 * BANDIT_SCALE - 0.5 && forward <= 5 * BANDIT_SCALE + 0.5, `${seat}: the authored 5 px follow-through advances the root once (${forward.toFixed(2)})`);
    const away = (b.other.x - otherX) * b.me.facing;
    assert.ok(away > 0, `${seat}: the push moves the target away (${away.toFixed(2)})`);
    b.round.dispose();
  }
  assert.equal(strikeAt('banditShoePress', 0), -1);
  assert.equal(strikeAt('banditShoePress', move.windup - 1 / 120), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('banditShoePress', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('banditShoePress', move.windup + move.active - 1 / 120), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('banditShoePress', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('banditShoePress', move.windup + move.active + move.recovery - 1 / 120), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('banditShoePress', time, moves).cel;
  assert.equal(cel(0).pose, 1, 'the preparation draws kick-load');
  assert.equal(cel(move.windup).pose, 2, 'the contact draws the shoe-press');
  assert.equal(cel(move.windup + move.active).pose, 2, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.1).pose, 1, 'the return replays kick-load');
  assert.equal(cel(move.windup + move.active + move.recovery - 0.01).pose, 0, 'the finish settles into idle-a');
});

test('the authored follow-through respects normal body separation and the arena wall', () => {
  const wallX = combatData.arena.maxX;
  const walled = branch('p1', FAR);
  walled.me.x = wallX;
  walled.me.facing = 1;
  walled.other.x = wallX - 140;
  walled.other.facing = -1;
  step(walled, rearKickPress());
  assert.equal(actionKind(walled), 'banditShoePress', 'the wall keeps the start');
  let maxX = walled.me.x;
  for (let i = 0; i < 240 && walled.me.action !== null; i++) {
    step(walled, idleFightInput());
    maxX = Math.max(maxX, walled.me.x);
  }
  assert.ok(maxX <= wallX + 1e-9, 'the 5 px follow-through never pushes through the wall');
  assert.equal(walled.me.action, null, 'the walled kick still ends');
  walled.round.dispose();

  const packed = branch('p1', 140);
  packed.other.invulnerable = 10;
  const packedX = packed.me.x;
  step(packed, rearKickPress());
  assert.equal(actionKind(packed), 'banditShoePress');
  let packedForward = 0;
  for (let i = 0; i < 240 && packed.me.action !== null; i++) {
    step(packed, idleFightInput());
    packedForward = Math.max(packedForward, (packed.me.x - packedX) * packed.me.facing);
  }
  assert.ok(packedForward < 0.5, `the follow-through never crosses the shared body separation (${packedForward.toFixed(2)})`);
  packed.round.dispose();
});

test('the standing guard blocks the mid kick and a whiff leaves a reusable recovery', () => {
  const b = branch('p1');
  for (let i = 0; i < 12; i++) step(b, idleFightInput(), frame({ block: true }));
  assert.equal(b.other.blocking, true, 'the Boxer holds the standing guard');
  const hp0 = b.other.hp, guard0 = b.other.guard, facing = b.other.facing;
  step(b, rearKickPress(), frame({ block: true }));
  assert.equal(actionKind(b), 'banditShoePress');
  const events = drain(b, frame({ block: true }));
  assert.equal(events.filter(event => event.type === 'block' && event.attack === 'banditShoePress').length, 1,
    'the held standing guard resolves the mid kick once');
  assert.equal(events.filter(event => event.type === 'hit').length, 0, 'the guard takes no hit');
  assert.equal(b.other.hp, hp0, 'a blocked heavy kick scores no health');
  assert.ok(b.other.guard < guard0, 'the guard meter pays');
  assert.equal(b.other.facing, facing, 'the block never swaps sides');
  b.round.dispose();

  const far = branch('p1', FAR);
  step(far, rearKickPress());
  assert.equal(actionKind(far), 'banditShoePress', 'the whiff press still starts the heavy kick');
  const whiff = drain(far);
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the heavy kick cannot reach the out-of-range target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.other.hp, combatData.fighters.player.hp, 'the whiff scores nothing');
  far.other.x = far.me.x + far.me.facing * CLOSE;
  step(far, rearKickPress());
  assert.equal(actionKind(far), 'banditShoePress', 'the recovered seat can start the heavy kick again');
  assert.equal(drain(far).filter(event => event.type === 'hit' && event.attack === 'banditShoePress').length, 1, 'the second kick press lands');
  far.round.dispose();
});

test('every refused stance, direction and button leaves the buffer and side selector untouched', () => {
  const b = branch('p1');
  const hand0 = handOf(b);
  for (const [label, sample] of [
    ['held guard', frame({ block: true }, [press('rearKick')])],
    ['held down+guard', frame({ down: true, block: true }, [press('rearKick')])],
    ['held left', frame({ left: true }, [press('rearKick')])],
    ['held right', frame({ right: true }, [press('rearKick')])],
    ['held up', frame({ up: true }, [press('rearKick')])],
    ['lead kick under guard', frame({ block: true }, [press('leadKick')])],
  ] as const) {
    step(b, sample);
    assert.equal(b.me.action, null, `${label}: the press starts nothing`);
    assert.equal(b.s.buffered ?? null, null, `${label}: the refused press buffers nothing`);
    assert.equal(handOf(b), hand0, `${label}: the refused press never advances the side selector`);
    for (let i = 0; i < 60; i++) step(b, idleFightInput()); // flush direction tap history between independent refusal samples
  }
  // The airborne Rear Kick press never leaks into the standing heavy kick.
  const airborne = createFightState('street', false, {
    p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' },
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

test('the heavy kick never moves the Light hand selector or the generic heavy hand', () => {
  for (const [startingHand, expectedLight] of [['jab', 'banditNearStraight'], ['cross', 'banditFarStraight']] as const) {
    const b = branch('p1', CLOSE);
    forceHand(b, startingHand);
    const heavyHand = seatRuntime(b.s, b.seat).heavyHand;
    step(b, rearKickPress());
    assert.equal(actionKind(b), 'banditShoePress');
    assert.equal(handOf(b), startingHand, `${startingHand}: the kick start leaves the light hand where it was`);
    assert.equal(seatRuntime(b.s, b.seat).heavyHand, heavyHand, `${startingHand}: the generic heavy hand stays untouched`);
    const events = drain(b);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${startingHand}: the kick lands once`);
    assert.equal(handOf(b), startingHand, `${startingHand}: the recovery still leaves the light side selector alone`);
    for (let i = 0; i < 12; i++) step(b, idleFightInput());
    b.other.x = b.me.x + b.me.facing * CLOSE;
    step(b, lightPress());
    assert.equal(actionKind(b), expectedLight, `${startingHand}: the next standing Light resolves from the unchanged slot`);
    drain(b);
    b.round.dispose();
  }
  assert.equal(lightKindOf('jab', false, false, false, 'both'), 'banditNearStraight');
  assert.equal(lightKindOf('cross', false, false, false, 'both'), 'banditFarStraight');
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1');
  step(b, rearKickPress());
  const first = drain(b);
  assert.equal(first.filter(event => event.type === 'hit' && event.attack === 'banditShoePress').length, 1, 'the first round lands once');
  assert.equal(b.other.hp, combatData.fighters.player.hp - 12, 'the first round applies its one damage');
  b.round.dispose();
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  assert.equal(handOf(retry), 'jab', 'the rebuilt round restores the shared hand selector');
  assert.equal(retry.other.hp, retry.other.maxHp, 'the rebuilt round restores health');
  step(retry, rearKickPress());
  const events = drain(retry);
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'banditShoePress').length, 1, 'the retry lands exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 12, 'the retry scores the same single damage');
  retry.other.x = retry.me.x + retry.me.facing * CLOSE;
  step(retry, rearKickPress());
  assert.equal(actionKind(retry), 'banditShoePress', 'the recovered kick starts again');
  assert.equal(drain(retry).filter(event => event.type === 'hit' && event.attack === 'banditShoePress').length, 1, 'the repeated kick lands once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 24, 'both kicks apply their single damage');
  retry.round.dispose();
});

test('the registered clip binds its exact pose set and the recoil envelope of the same drawing', () => {
  for (const pose of [0, 1, 2]) {
    const binding = registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditShoePress', pose);
    assert.equal(binding.set, 'banditShoePress');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'banditShoePress', entry: pose });
  }
  assert.throws(() => registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditShoePress', 3), /outside its registered/,
    'the three-cel clip draws no pose beyond its own set');
  const recoil = celAt('banditShoePress', move.windup + move.active + 0.001, moves).cel;
  assert.equal(recoil.pose, 2, 'the recoil reuses the contact drawing');
  assert.deepEqual(recoil.hurt, combatData.geometry.banditShoePress[2], 'the recoil collides with the same measured envelope');
});

test('partial installations keep the Rear Kick and rejected grants stay complete in the shared registry', () => {
  const base = FIGHTERS.descriptor('bandit');
  const withoutKick = {
    ...base,
    id: 'bandit-no-rear-kick',
    grants: base.grants.filter(grant => grant !== 'banditShoePress') as readonly VoluntaryAbility[],
  };
  const registry = defineFighterRegistry([withoutKick, FIGHTERS.descriptor('boxer')]);
  const b = branch('p1', CLOSE, { id: 'bandit-no-rear-kick', registry });
  step(b, rearKickPress());
  assert.equal(b.me.action, null, 'a seat without the grant refuses the Rear Kick press');
  step(b, lightPress());
  assert.equal(actionKind(b), 'banditNearStraight', 'the Light route still answers on the partial installation');
  drain(b);
  b.round.dispose();
});
