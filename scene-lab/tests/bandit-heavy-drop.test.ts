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
 * Bandit's standing downward heavy punch «Сверху вниз» (#1053): the
 * three-cel `banditHeavyDrop` clip of the pinned normals package answers the
 * plain neutral grounded Heavy press through the shared standing melee
 * route. The reused idle-a opens, the hand-load preparation stays inactive,
 * the authored shoulder-tilt contact drops the working arm onto one
 * blockable mid contact while the partner foot stays planted, and the return
 * replays hand-load then idle-a; the 5 px preview follow-through stays within
 * the shared body separation and wall bounds. The Heavy never moves the
 * standing Light hand selector, the named CPU proof stays #1050 and public
 * release stays #1042.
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

const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-heavy-drop-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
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
const move = moves.banditHeavyDrop;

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
  assert.equal(b.me.action, null, 'the heavy returns Bandit to the idle stance');
  return events;
}

const handOf = (b: Branch): 'jab' | 'cross' => seatRuntime(b.s, b.seat).lightHand;
const forceHand = (b: Branch, hand: 'jab' | 'cross'): void => { (seatRuntime(b.s, b.seat) as unknown as { lightHand: 'jab' | 'cross' }).lightHand = hand; };
const actionKind = (b: Branch): string | undefined => b.me.action?.kind;

test('the heavy drop joins the catalog, the standing Heavy route and the measured heavy tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 173, 'the downward heavy moves the rules identity');
  assert.equal((ATTACK_IDS as readonly string[]).includes('banditHeavyDrop'), true, 'the heavy drop is a catalog attack');
  assert.deepEqual(BANDIT_ATTACK_IDS, ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'], 'the released kit names both straights, the downward heavy, the standing Lead Kick and the standing Rear Kick');
  assert.deepEqual(fighterAttackGrants('bandit'), ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'], 'Bandit owns both straights, the downward heavy, the standing Lead Kick and the standing Rear Kick');
  assert.deepEqual(meleeRoute('banditHeavyDrop'), { stance: 'standing', entry: 'standalone', transition: 'hold' },
    'the downward heavy is one standalone standing route');
  assert.equal(lightHandOf('banditHeavyDrop'), null, 'the heavy is no light hand and never moves the light selector');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('banditHeavyDrop')), false,
    'the downward heavy joins no chain');
  assert.equal(spriteSets.banditHeavyDrop.count, 3, 'the registered set carries the reused idle, hand-load prep and heavy-drop contact');
  const clip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditHeavyDrop');
  assert.equal(clip.set, 'banditHeavyDrop');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds idle-a, hand-load and the heavy-drop contact');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.banditHeavyDrop[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  assert.equal(manifest.banditHeavyDrop[0], manifest.bandit[0], 'the clip opens with the exact idle-a registration');
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 1, 0], 'the GIF rhythm: hand-load, contact, recoil on the same drawing, return, idle');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.14, 0.1, 0.1, 0.13, 0.1], 'the pinned preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.14);
  assert.equal(move.active, 0.1);
  assert.equal(move.recovery, 0.33);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.damage, 14, 'the downward heavy joins the shared heavy damage row');
  assert.equal(move.level, 'mid', 'the downward heavy is one blockable mid');
  assert.equal(move.push, 36);
  assert.equal(move.hitstun, 0.42);
  assert.deepEqual(move.stop, [0.055, 0.085]);
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.lift, 0);
  assert.deepEqual(move.advance, [5, 5, 5, 5, 5].map(value => value * BANDIT_SCALE), 'the authored 5 px preview follow-through stays on the shared advance accounting');
  assert.equal('slide' in combatData.moves.banditHeavyDrop, false, 'no slide travel is declared');
  assert.equal(move.range, 164 * BANDIT_SCALE + 65, 'the catalog reach follows the active zone');
  assert.deepEqual(move.cels[1]!.hit, scaleBoxesBy(ledger[2]!.hit!, BANDIT_SCALE), 'the calibrated downward-arm zone rides the active cel');
  for (const index of [0, 2, 3, 4]) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: preparation, recoil and recovery carry no active box`);
  for (const light of [moves.banditNearStraight, moves.banditFarStraight]) {
    assert.ok(move.windup > light.windup, 'the heavy commits a longer startup than the light straights');
    assert.ok(move.recovery > light.recovery, 'the heavy commits a longer recovery than the light straights');
    assert.ok(move.windup + move.active + move.recovery > light.windup + light.active + light.recovery,
      'the whole heavy commits longer than a light straight');
  }
});

test('the approved cels are certified against the pinned normals package, checksums and the lossless ledger', () => {
  assert.deepEqual(ledger.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(ledger.map(entry => entry.pose), ['idle-a', 'hand-load', 'heavy-drop']);
  assert.deepEqual(ledger.map(entry => entry.id),
    ['bandit-heavy-drop-idle-a', 'bandit-heavy-drop-hand-load', 'bandit-heavy-drop-heavy-drop']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'banditHeavyDrop');
    assert.equal(entry.source_revision, '69755112d93e1d72bb2740d94f828925953de324', `${entry.id}: the pinned normals revision`);
    assert.equal(entry.rgba_matches_source, true, `${entry.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${entry.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${entry.id}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/bandit/normals-v1/', '')), `${entry.id}: matches the pinned checksum`);
    const frame = manifest.banditHeavyDrop[entry.index]!;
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
    assert.deepEqual(combatData.geometry.banditHeavyDrop[entry.index], scaleBoxesBy(entry.hurt, BANDIT_SCALE), `${entry.id}: geometry table matches the ledger`);
    assert.equal(Math.abs(entry.sole_above_anchor) <= 8, true, `${entry.id}: anchor keeps the boots on the ground line`);
  }
  const idle = ledger[0]!;
  assert.equal(idle.source_sha256, '3413cd206639697589bae117de75e28714b1cc39503176fef58185865c9fbac7', 'the opening cel is the base kit idle-a drawing');
  assert.deepEqual(scaleBoxesBy(idle.hurt, BANDIT_SCALE), combatData.geometry.bandit, 'the reused idle cel keeps the base standing envelope');
  assert.deepEqual(manifest.banditHeavyDrop[0], manifest.bandit[0], 'the runtime manifest reuses the base idle frame exactly');
  assert.equal(ledger[2]!.source_sha256, 'f8c181ea67228c0dd362acefb5a1327f7ad1a1e4aae4fb40ae255c6336f04f7f', 'the contact drawing is the pinned heavy-drop cel');
  const contactFrame = pinned.frames['heavy-drop']!;
  const worldLength = (segment: [number[], number[]]): number =>
    Math.hypot(segment[1]![0]! - segment[0]![0]!, segment[1]![1]! - segment[0]![1]!) * contactFrame.scale;
  const eyeToChin = worldLength(contactFrame.segments!['eye-to-chin']!);
  const faceWidth = worldLength(contactFrame.segments!['face-width']!);
  assert.ok(eyeToChin > 26.8 && eyeToChin < 44.2, 'the heavy drawing keeps the pinned physical head scale');
  assert.ok(faceWidth > 37.6 && faceWidth < 57.7, 'the heavy drawing keeps the pinned physical face scale');
  assert.ok(ledger[1]!.crown > idle.crown - 2 && ledger[1]!.crown < idle.crown + 2, 'the hand-load prep keeps the standing kit height');
  assert.ok(ledger[2]!.crown < idle.crown - 10 && ledger[2]!.crown > idle.crown - 25,
    'the authored shoulder tilt lowers the crown without changing the physical scale');
  const planted = pinned.plantedSoleAudit['heavy-drop']!.previewSoleDeltaPx;
  assert.ok(planted.every(delta => Math.abs(delta) <= 8), 'the partner foot stays planted within the preview sole tolerance');
  for (const entry of ledger) assert.equal(entry.hurt[0]!.bottom, 0, `${entry.pose}: the silhouette stays grounded at the anchor`);
});

test('the active zone follows the visible downward arm and contact point in the blockable mid band', () => {
  const contact = ledger[2]!;
  const sourceContact = pinned.frames['heavy-drop']!.contact!;
  assert.deepEqual(sourceContact, [491, 374], 'the pinned registration names the downward fist contact point');
  const expectedX = Number(((sourceContact[0]! - 219.029) * 0.522).toFixed(1));
  const expectedHeight = Number(((684 - sourceContact[1]!) * 0.522).toFixed(1));
  assert.deepEqual(contact.contact_scene, { x: expectedX, height: expectedHeight }, 'the scene contact point maps the pinned anchor and scale');
  assert.equal(expectedX, 142);
  assert.equal(expectedHeight, 161.8);
  const zone = ledger[2]!.hit![0]!;
  assert.deepEqual(zone, { left: 60, bottom: 130, right: 164, top: 205 }, 'the calibrated downward-arm zone');
  assert.ok(zone.left <= expectedX && expectedX <= zone.right && zone.bottom <= expectedHeight && expectedHeight <= zone.top,
    'the active zone covers the drawn contact point');
  assert.ok(contact.hand_box!.left >= zone.left && contact.hand_box!.right <= zone.right
    && contact.hand_box!.bottom >= zone.bottom && contact.hand_box!.top <= zone.top,
    'the active zone covers the lowered fist drawing');
  assert.ok(zone.right > contact.hand_box!.right + 10, 'the active zone carries the forward reach margin');
  assert.ok(zone.bottom >= 120 && zone.top <= 220, 'the zone stays in the standing downward mid band');
  const envelope = contact.hurt;
  for (let i = 1; i < envelope.length; i++) assert.equal(envelope[i]!.bottom, envelope[i - 1]!.top, `band ${i} continues the envelope`);
  assert.equal(envelope[0]!.bottom, 0, 'the envelope starts at the ground line');
  const idleEnvelope = combatData.geometry.bandit;
  const prepEnvelope = combatData.geometry.banditHeavyDrop[1]!;
  const strikeEnvelope = combatData.geometry.banditHeavyDrop[2]!;
  const widestRight = (boxes: typeof idleEnvelope) => Math.max(...boxes.map(box => box.right));
  const widestBack = (boxes: typeof idleEnvelope) => Math.min(...boxes.map(box => box.left));
  assert.ok(widestRight(prepEnvelope) > widestRight(idleEnvelope) + 8, 'the hand-load prep opens the stance wider than the idle silhouette');
  assert.ok(widestBack(prepEnvelope) < widestBack(idleEnvelope) - 2, 'the prep opens the back edge of the stance');
  assert.ok(widestRight(strikeEnvelope) > widestRight(prepEnvelope) + 30, 'the downward arm extends well beyond the preparation silhouette');
  assert.ok(widestBack(strikeEnvelope) < widestBack(idleEnvelope) - 8, 'the shoulder tilt pushes the coat back past the idle silhouette');
  assert.equal(contact.hurt[0]!.bottom, 0, 'the strike cel keeps the grounded envelope');
  assert.ok(contact.pose_bounds.facingRight.back > 80, 'the heavier silhouette keeps the coat back extent');
});

test('the released descriptor answers the standing Heavy and the Animation Viewer and guide list the heavy drop', () => {
  const d = FIGHTERS.descriptor('bandit');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy, Lead Kick and Rear Kick buttons answer the released attacks');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'], 'the base controls and the released attacks are granted');
  assert.equal(fighterPubliclyPickable('bandit'), true, 'the released identity joins the public pickers (#1042)');
  const profile = humanProfile('bandit');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Rear Kick button is the fourth declared attack command');
  assert.equal(profile.jump, false);
  assert.equal(profile.dodge, false);
  const route = versusGuideEntries('bandit', FIGHTERS).filter(entry => entry.move === 'banditHeavyDrop');
  assert.equal(route.length, 1, 'the seat guide lists exactly one downward heavy');
  assert.deepEqual(route[0]!.steps, [{ button: 'heavy' }], 'the guide route is the plain Heavy press');
  assert.equal(route[0]!.copy.ru.label, 'Сверху вниз');
  assert.equal(route[0]!.copy.en.label, 'Heavy Drop');
  const viewer = characterById('bandit');
  const scene = viewer.scenes.find(entry => entry.id === 'banditHeavyDrop');
  assert.ok(scene, 'the Animation Viewer stages the heavy-drop scene');
  assert.equal(scene!.label, 'Сверху вниз', 'the viewer card carries the pinned move name');
  assert.equal(scene!.kind, 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff'], 'the released opponent declares the guard outcomes');
});

test('the plain standing Heavy starts the downward heavy in both seats and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, heavyPress());
    assert.equal(actionKind(b), 'banditHeavyDrop', `${seat}: the downward heavy starts`);
    assert.notEqual(actionKind(b), 'heavy', `${seat}: the generic heavy move is never started beside it`);
    assert.equal(b.me.action?.chain, 0);
    const sprite = idleFallbackSprite('bandit', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, 'banditHeavyDrop', `${seat}: the heavy clip draws its own registered set`);
    assert.equal(sprite.index, 1, `${seat}: the windup draws the hand-load preparation`);
    const events = drain(b);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'banditHeavyDrop').length, 1, `${seat}: the heavy lands once`);
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'heavy').length, 0, `${seat}: no generic heavy contact is resolved`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 14, `${seat}: one downward heavy scores its single damage`);
    assert.equal(b.other.y, 0, `${seat}: the mid keeps the target grounded`);
    b.round.dispose();
  }
});

test('the contact lives exactly inside the active window and resolves once, with the authored follow-through', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const rootX = b.me.x, otherX = b.other.x;
    let batch = step(b, heavyPress());
    assert.equal(actionKind(b), 'banditHeavyDrop');
    const all: FightEvent[] = [];
    let forward = 0;
    let hitSeen = 0;
    while (b.me.action !== null) {
      const time = b.me.action.time;
      const inWindow = time > move.windup - 1e-6 && time <= move.windup + move.active + 1e-6;
      for (const event of batch) {
        all.push(event);
        if (event.type !== 'hit') continue;
        hitSeen++;
        assert.equal(event.attack, 'banditHeavyDrop');
        assert.ok(inWindow, `${seat}: the contact lands inside the active window (t=${time.toFixed(4)})`);
      }
      batch = step(b, idleFightInput());
      forward = Math.max(forward, (b.me.x - rootX) * b.me.facing);
    }
    for (const event of batch) {
      all.push(event);
      if (event.type === 'hit') {
        hitSeen++;
        assert.equal(event.attack, 'banditHeavyDrop');
      }
    }
    assert.equal(hitSeen, 1, `${seat}: the ordinary downward heavy contact is evaluated once`);
    assert.equal(all.filter(event => event.type === 'hit' && event.attack === 'banditHeavyDrop').length, 1,
      `${seat}: every hit event belongs to the one downward heavy contact`);
    assert.equal(b.other.maxHp - b.other.hp, 14, `${seat}: the single contact applies its damage once`);
    assert.equal(b.other.y, 0, `${seat}: the mid keeps the target grounded`);
    assert.ok(forward > 5 * BANDIT_SCALE - 0.5 && forward <= 5 * BANDIT_SCALE + 0.5, `${seat}: the authored 5 px follow-through advances the root once (${forward.toFixed(2)})`);
    const away = (b.other.x - otherX) * b.me.facing;
    assert.ok(away > 0, `${seat}: the push moves the target away (${away.toFixed(2)})`);
    b.round.dispose();
  }
  assert.equal(strikeAt('banditHeavyDrop', 0), -1);
  assert.equal(strikeAt('banditHeavyDrop', move.windup - 1 / 120), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('banditHeavyDrop', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('banditHeavyDrop', move.windup + move.active - 1 / 120), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('banditHeavyDrop', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('banditHeavyDrop', move.windup + move.active + move.recovery - 1 / 120), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('banditHeavyDrop', time, moves).cel;
  assert.equal(cel(0).pose, 1, 'the preparation draws hand-load');
  assert.equal(cel(move.windup).pose, 2, 'the contact draws the downward heavy');
  assert.equal(cel(move.windup + move.active).pose, 2, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.1).pose, 1, 'the return replays hand-load');
  assert.equal(cel(move.windup + move.active + move.recovery - 0.01).pose, 0, 'the finish settles into idle-a');
});

test('the authored follow-through respects normal separation and the arena wall', () => {
  const wallX = combatData.arena.maxX;
  const walled = branch('p1', FAR);
  walled.me.x = wallX;
  walled.me.facing = 1;
  walled.other.x = wallX - 140;
  walled.other.facing = -1;
  step(walled, heavyPress());
  assert.equal(actionKind(walled), 'banditHeavyDrop', 'the wall keeps the start');
  let maxX = walled.me.x;
  for (let i = 0; i < 240 && walled.me.action !== null; i++) {
    step(walled, idleFightInput());
    maxX = Math.max(maxX, walled.me.x);
  }
  assert.ok(maxX <= wallX + 1e-9, 'the 5 px follow-through never pushes through the wall');
  assert.equal(walled.me.action, null, 'the walled heavy still ends');
  walled.round.dispose();

  const packed = branch('p1', 140);
  packed.other.invulnerable = 10;
  const packedX = packed.me.x;
  step(packed, heavyPress());
  assert.equal(actionKind(packed), 'banditHeavyDrop');
  let packedForward = 0;
  for (let i = 0; i < 240 && packed.me.action !== null; i++) {
    step(packed, idleFightInput());
    packedForward = Math.max(packedForward, (packed.me.x - packedX) * packed.me.facing);
  }
  assert.ok(packedForward < 0.5, `the follow-through never crosses the shared body separation (${packedForward.toFixed(2)})`);
  packed.round.dispose();
});

test('the Heavy never moves the Light hand selector or the generic heavy hand', () => {
  for (const [startingHand, expectedLight] of [['jab', 'banditNearStraight'], ['cross', 'banditFarStraight']] as const) {
    const b = branch('p1', CLOSE);
    forceHand(b, startingHand);
    const heavyHand = seatRuntime(b.s, b.seat).heavyHand;
    step(b, heavyPress());
    assert.equal(actionKind(b), 'banditHeavyDrop');
    assert.equal(handOf(b), startingHand, `${startingHand}: the heavy start leaves the light hand where it was`);
    assert.equal(seatRuntime(b.s, b.seat).heavyHand, heavyHand, `${startingHand}: the generic heavy hand stays untouched`);
    const events = drain(b);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${startingHand}: the heavy lands once`);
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

test('the standing guard blocks the downward heavy and a whiff leaves a reusable recovery', () => {
  const b = branch('p1');
  for (let i = 0; i < 12; i++) step(b, idleFightInput(), frame({ block: true }));
  assert.equal(b.other.blocking, true, 'the Boxer holds the standing guard');
  const hp0 = b.other.hp, guard0 = b.other.guard, facing = b.other.facing;
  step(b, heavyPress(), frame({ block: true }));
  assert.equal(actionKind(b), 'banditHeavyDrop');
  const events = drain(b, frame({ block: true }));
  assert.equal(events.filter(event => event.type === 'block' && event.attack === 'banditHeavyDrop').length, 1,
    'the held standing guard resolves the mid heavy once');
  assert.equal(events.filter(event => event.type === 'hit').length, 0, 'the guard takes no hit');
  assert.equal(b.other.hp, hp0, 'a blocked downward heavy scores no health');
  assert.ok(b.other.guard < guard0, 'the guard meter pays');
  assert.equal(b.other.facing, facing, 'the block never swaps sides');
  b.round.dispose();

  const far = branch('p1', FAR);
  step(far, heavyPress());
  assert.equal(actionKind(far), 'banditHeavyDrop', 'the whiff press still starts the downward heavy');
  const whiff = drain(far);
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the downward heavy cannot reach the out-of-range target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.other.hp, combatData.fighters.player.hp, 'the whiff scores nothing');
  far.other.x = far.me.x + far.me.facing * CLOSE;
  step(far, heavyPress());
  assert.equal(actionKind(far), 'banditHeavyDrop', 'the recovered seat can start the downward heavy again');
  assert.equal(drain(far).filter(event => event.type === 'hit' && event.attack === 'banditHeavyDrop').length, 1, 'the second heavy press lands');
  far.round.dispose();
});

test('every refused stance, direction and button leaves the buffer and side selector untouched', () => {
  const b = branch('p1');
  const hand0 = handOf(b);
  for (const [label, sample] of [
    ['held guard', frame({ block: true }, [press('heavy')])],
    ['held down+guard', frame({ down: true, block: true }, [press('heavy')])],
    ['held left', frame({ left: true }, [press('heavy')])],
    ['held right', frame({ right: true }, [press('heavy')])],
    ['held up', frame({ up: true }, [press('heavy')])],
    ['rear kick under guard', frame({ block: true }, [press('rearKick')])],
  ] as const) {
    step(b, sample);
    assert.equal(b.me.action, null, `${label}: the press starts nothing`);
    assert.equal(b.s.buffered ?? null, null, `${label}: the refused press buffers nothing`);
    assert.equal(handOf(b), hand0, `${label}: the refused press never advances the side selector`);
    // Let directional tap windows expire so a prior refused side tap cannot pair with the next side press.
    for (let i = 0; i < 40; i++) step(b, idleFightInput());
  }
  const airborne = createFightState('street', false, {
    p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' },
  }, FIGHTERS);
  airborne.phase = 'fighting';
  airborne.countdown = 0;
  airborne.player.y = 200;
  const air = new FightSession('street', false, airborne, undefined, undefined, FIGHTERS);
  air.stepFrame(frame({}, [press('heavy')]));
  assert.equal(air.state.player.action, null, 'an airborne Heavy press starts nothing');
  assert.equal(seatRuntime(air.state as unknown as Fight, 'p1').lightHand, 'jab', 'the air press leaves the side selector untouched');
  air.dispose();
  b.round.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1');
  step(b, heavyPress());
  const first = drain(b);
  assert.equal(first.filter(event => event.type === 'hit' && event.attack === 'banditHeavyDrop').length, 1, 'the first round lands once');
  assert.equal(b.other.hp, combatData.fighters.player.hp - 14, 'the first round applies its one damage');
  assert.equal(b.other.hp, combatData.fighters.player.hp - 14, 'the ordinary downward heavy contact is not evaluated twice');
  b.round.dispose();
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  assert.equal(handOf(retry), 'jab', 'the rebuilt round restores the shared hand selector');
  assert.equal(retry.other.hp, retry.other.maxHp, 'the rebuilt round restores health');
  step(retry, heavyPress());
  const events = drain(retry);
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'banditHeavyDrop').length, 1, 'the retry lands exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 14, 'the retry scores the same single damage');
  // A second heavy after recovery lands its own single contact.
  retry.other.x = retry.me.x + retry.me.facing * CLOSE;
  step(retry, heavyPress());
  assert.equal(actionKind(retry), 'banditHeavyDrop', 'the recovered heavy starts again');
  assert.equal(drain(retry).filter(event => event.type === 'hit' && event.attack === 'banditHeavyDrop').length, 1, 'the repeated heavy lands once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 28, 'both heavies apply their single damage');
  retry.round.dispose();
});

test('the registered clip binds its exact pose set and the recoil envelope of the same drawing', () => {
  for (const pose of [0, 1, 2]) {
    const binding = registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditHeavyDrop', pose);
    assert.equal(binding.set, 'banditHeavyDrop');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'banditHeavyDrop', entry: pose });
  }
  assert.throws(() => registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditHeavyDrop', 3), /outside its registered/,
    'the three-cel clip draws no pose beyond its own set');
  const recoil = celAt('banditHeavyDrop', move.windup + move.active + 0.001, moves).cel;
  assert.equal(recoil.pose, 2, 'the recoil reuses the contact drawing');
  assert.deepEqual(recoil.hurt, combatData.geometry.banditHeavyDrop[2], 'the recoil collides with the same measured envelope');
});

test('partial installations keep the Heavy and rejected grants stay complete in the shared registry', () => {
  const base = FIGHTERS.descriptor('bandit');
  const withoutHeavy = {
    ...base,
    id: 'bandit-no-heavy',
    grants: base.grants.filter(grant => grant !== 'banditHeavyDrop') as readonly VoluntaryAbility[],
  };
  const registry = defineFighterRegistry([withoutHeavy, FIGHTERS.descriptor('boxer')]);
  const b = branch('p1', CLOSE, { id: 'bandit-no-heavy', registry });
  step(b, heavyPress());
  assert.equal(b.me.action, null, 'a seat without the grant refuses the Heavy press');
  step(b, lightPress());
  assert.equal(actionKind(b), 'banditNearStraight', 'the Light route still answers on the partial installation');
  drain(b);
  b.round.dispose();
});
