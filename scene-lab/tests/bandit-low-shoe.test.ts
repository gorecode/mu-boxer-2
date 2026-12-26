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
import { lightHandOf, meleeRoute } from '../src/fight/commands.ts';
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
 * Bandit's crouching Lead Kick «Низкий удар ногой» (#1058): the three-cel
 * `banditLowShoe` clip of the pinned normals package answers the held
 * Down + Lead Kick press through the shared crouched melee route. The reused
 * crouch opens, the low-kick-load preparation stays inactive, the working shoe
 * meets one blockable low contact near floor height while the supporting foot
 * and crouch balance stay planted, and the return replays low-kick-load then
 * crouch; the crouched route holds the stance through its recovery and never
 * moves the standing Lead Kick route. The named CPU proof stays #1050 and
 * public release stays #1042.
 */
const CLOSE = 150;
const FAR = 420;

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
  foot_box?: { left: number; bottom: number; right: number; top: number };
  hit?: Array<{ left: number; bottom: number; right: number; top: number }>;
}

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-low-shoe-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/bandit/normals-v1/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const baseSums = new Map(readFileSync(new URL('../../handoff/fighters/bandit/base-v1/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const pinned = JSON.parse(readFileSync(new URL('../../handoff/fighters/bandit/normals-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { file: string; anchor: number[]; scale: number; contact?: number[]; stanceReference?: string; reuse?: string }>;
  plantedSoleAudit: Record<string, { previewSoleDeltaPx: number[] }>;
};
const move = moves.banditLowShoe;
const CROUCH = combatData.geometry.banditStates[6]!;
const STANDING_CROWN = 370.9;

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
const standLight = (): FightInput => frame({}, [press('light')]);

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

/** Steps the clip to its end on the held Down sample and returns every event it produced. */
function playOutHeld(b: Branch, first: FightEvent[] = [], other: FightInput = idleFightInput()): FightEvent[] {
  const events = [...first];
  for (let i = 0; i < 160 && b.me.action !== null; i++) events.push(...step(b, holdDown(), other));
  assert.equal(b.me.action, null, 'the crouching low kick returns Bandit to the held crouch');
  return events;
}

/** Steps the clip to its end on idle samples and returns every event it produced. */
function drain(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 160 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the crouching low kick ends its clip');
  return events;
}

const handOf = (b: Branch): 'jab' | 'cross' => seatRuntime(b.s, b.seat).lightHand;
const forceHand = (b: Branch, hand: 'jab' | 'cross'): void => { (seatRuntime(b.s, b.seat) as unknown as { lightHand: 'jab' | 'cross' }).lightHand = hand; };
const actionKind = (b: Branch): string | undefined => b.me.action?.kind;

test('the crouching Lead Kick joins the catalog on the shared crouched route with the measured low tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 173, 'the crouching Lead Kick moves the rules identity');
  assert.equal((ATTACK_IDS as readonly string[]).includes('banditLowShoe'), true, 'the crouching Lead Kick is a catalog attack');
  assert.deepEqual(BANDIT_ATTACK_IDS, ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'],
    'the released kit names the standing kit and all three crouching attacks');
  assert.deepEqual(fighterAttackGrants('bandit'), ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'],
    'Bandit owns the standing kit and the three crouching attacks');
  assert.deepEqual(meleeRoute('banditLowShoe'), { stance: 'crouched', entry: 'standalone', transition: 'hold' },
    'the crouching Lead Kick is one standalone crouched route that holds its stance');
  assert.equal(lightHandOf('banditLowShoe'), null, 'the crouching Lead Kick takes no standing Light hand slot');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('banditLowShoe')), false,
    'the crouching Lead Kick joins no recipe');
  assert.equal(spriteSets.banditLowShoe.count, 3, 'the registered set carries the reused crouch, low-kick-load and low-shoe');
  const clip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditLowShoe');
  assert.equal(clip.set, 'banditLowShoe');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds crouch, low-kick-load and the low-shoe contact');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length === 2, `cel ${binding.frame}: the measured crouch envelope has two bands`);
    assert.deepEqual(boxes, combatData.geometry.banditLowShoe[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  assert.equal(manifest.banditLowShoe[0], manifest.bandit[6], 'the clip opens with the exact base crouch registration');
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 1, 0], 'the rhythm: low-kick-load, contact, recoil, return, crouch');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.07, 0.07, 0.09, 0.10, 0.10], 'the pinned preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.07);
  assert.equal(move.active, 0.07);
  assert.ok(Math.abs(move.recovery - 0.29) < 1e-9, `the recoil and return sum to the pinned recovery (${move.recovery})`);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.damage, 9, 'the crouching low kick joins the shared light damage row');
  assert.equal(move.level, 'low', 'the crouching Lead Kick is one blockable low');
  assert.equal(move.push, 18);
  assert.equal(move.hitstun, 0.32);
  assert.deepEqual(move.stop, [0.04, 0.065]);
  assert.equal(move.reaction, 'light');
  assert.equal(move.lift, 0);
  assert.equal('advance' in combatData.moves.banditLowShoe, false, 'no step advance is declared');
  assert.equal('slide' in combatData.moves.banditLowShoe, false, 'no slide travel is declared');
  assert.equal(move.range, 140 * BANDIT_SCALE + 65, 'the catalog reach follows the active low zone');
  assert.deepEqual(move.cels[1]!.hit, scaleBoxesBy(ledger[2]!.hit!, BANDIT_SCALE), 'the calibrated working-shoe low zone rides the active cel');
  for (const index of [0, 2, 3, 4]) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: preparation, recoil and recovery carry no active box`);
});

test('the approved cels are certified against the pinned normals package, checksums and the lossless ledger', () => {
  assert.deepEqual(ledger.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(ledger.map(entry => entry.pose), ['crouch', 'low-kick-load', 'low-shoe']);
  assert.deepEqual(ledger.map(entry => entry.id),
    ['bandit-low-shoe-crouch', 'bandit-low-shoe-low-kick-load', 'bandit-low-shoe-low-shoe']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'banditLowShoe');
    assert.equal(entry.source_revision, '69755112d93e1d72bb2740d94f828925953de324', `${entry.id}: the pinned normals revision`);
    assert.equal(entry.rgba_matches_source, true, `${entry.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${entry.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256, `${entry.id}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/bandit/normals-v1/', '')), `${entry.id}: matches the pinned checksum`);
    const frame = manifest.banditLowShoe[entry.index]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: entry.registration.width, height: entry.registration.height, anchorX: entry.registration.anchorX, anchorY: entry.registration.anchorY, scale: entry.registration.scale },
      `${entry.id}: runtime manifest registration`,
    );
    const sourceFrame = pinned.frames[entry.pose]!;
    assert.deepEqual([frame.anchorX, frame.anchorY, frame.scale], sourceFrame.anchor.concat(sourceFrame.scale) as unknown as number[],
      `${entry.id}: keeps the pinned handoff anchor and scale verbatim`);
    if (entry.pose === 'crouch') {
      assert.equal(sourceFrame.reuse, 'crouch');
      assert.equal(entry.source_sha256, baseSums.get('poses/crouch.png'), 'the opening cel is the base-kit crouch drawing');
    } else {
      assert.equal(sourceFrame.stanceReference, 'crouch', `${entry.id}: the kit crouch stance reference`);
    }
    const bytes = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${entry.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${entry.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256, `${entry.id}: runtime hash`);
    assert.deepEqual(combatData.geometry.banditLowShoe[entry.index], scaleBoxesBy(entry.hurt, BANDIT_SCALE), `${entry.id}: geometry table matches the ledger`);
    assert.equal(Math.abs(entry.sole_above_anchor) <= 8, true, `${entry.id}: anchor keeps the soles on the ground line`);
    assert.ok(entry.crown < 277.8, `${entry.id}: the crouched silhouette stays below the standing shoulder band`);
  }
  const crouch = ledger[0]!;
  assert.equal(crouch.source_sha256, 'c0f25b9e38a1aaeb36123dfc84bbb2ab4b4c6c1da50c8a6052e280e2f774ad4b', 'the opening cel is the base kit crouch drawing');
  assert.deepEqual(scaleBoxesBy(crouch.hurt, BANDIT_SCALE), CROUCH, 'the reused crouch cel keeps the base crouch envelope');
  assert.deepEqual(manifest.banditLowShoe[0], manifest.bandit[6], 'the runtime manifest reuses the base crouch frame exactly');
  assert.equal(ledger[2]!.source_sha256, 'fe27bdd747e1c0abf3ec3c08335453b77fd2196dc7c2a2edde276ef59b367e22', 'the contact drawing is the pinned low-shoe cel');
});

test('the active zone follows the visible working shoe near floor height and keeps the support planted', () => {
  const contact = ledger[2]!;
  const sourceContact = pinned.frames['low-shoe']!.contact!;
  assert.deepEqual(sourceContact, [614, 614], 'the pinned registration names the extended-shoe contact point');
  const expectedX = Number(((sourceContact[0]! - 290.867) * 0.373).toFixed(1));
  const expectedHeight = Number(((690 - sourceContact[1]!) * 0.373).toFixed(1));
  assert.deepEqual(contact.contact_scene, { x: expectedX, height: expectedHeight }, 'the scene contact point maps the pinned anchor and scale');
  assert.ok(expectedX > 100, 'the crouching low kick reaches measurably forward of the root');
  assert.ok(expectedHeight < 60, 'the contact sits near the floor');
  const zone = ledger[2]!.hit![0]!;
  assert.deepEqual(zone, { left: 60, bottom: 8, right: 140, top: 52 }, 'the calibrated working-shoe low zone');
  assert.ok(zone.left <= expectedX && expectedX <= zone.right && zone.bottom <= expectedHeight && expectedHeight <= zone.top,
    'the active zone covers the drawn contact point');
  assert.ok(contact.foot_box!.right > expectedX, 'the drawn shoe extends past the pinned contact point');
  assert.ok(zone.right > contact.foot_box!.right + 10, 'the active zone carries the forward reach margin');
  assert.ok(zone.left < contact.foot_box!.left && zone.bottom < contact.foot_box!.bottom && contact.foot_box!.top < zone.top,
    'the active zone covers the visible working shoe drawing');
  assert.ok(zone.bottom >= 5, 'the low zone stays above the floor');
  assert.ok(zone.top <= 60 && zone.top < 127.9, 'the low zone stays near floor height under the crouch band edge');
  const envelope = contact.hurt;
  for (let i = 1; i < envelope.length; i++) assert.equal(envelope[i]!.bottom, envelope[i - 1]!.top, `band ${i} continues the envelope`);
  assert.equal(envelope[0]!.bottom, 0, 'the envelope starts at the ground line');
  const idleEnvelope = CROUCH;
  const strikeEnvelope = combatData.geometry.banditLowShoe[2]!;
  const widestRight = (boxes: typeof idleEnvelope) => Math.max(...boxes.map(box => box.right));
  assert.ok(widestRight(strikeEnvelope) > widestRight(idleEnvelope) + 25, 'the working shoe projects past the crouch silhouette');
  for (const entry of ledger) {
    assert.ok(entry.crown < STANDING_CROWN - 90, `${entry.pose}: the crouched silhouette stays well below the standing crown`);
    assert.ok(Math.abs(entry.crown - ledger[0]!.crown) <= 10, `${entry.pose}: the crouch height stays close to the base crouch`);
    assert.ok(entry.pose_bounds.facingRight.back > 80, `${entry.pose}: the coat keeps its back extent, the root stays planted`);
    assert.ok(Math.abs(entry.sole_above_anchor) <= 1, `${entry.pose}: the anchor keeps both soles on the ground line`);
  }
  assert.deepEqual(pinned.plantedSoleAudit['low-kick-load']!.previewSoleDeltaPx, [2.36, -2.36], 'the pinned preview sole audit stays tight');
});

test('the released descriptor answers the crouching Lead Kick and the viewer and guide list the low kick', () => {
  const d = FIGHTERS.descriptor('bandit');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy, Lead Kick and Rear Kick buttons answer the released attacks');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'],
    'the base controls, the standing kit and the crouching attacks are granted');
  assert.equal(fighterPubliclyPickable('bandit'), true, 'the released identity joins the public pickers (#1042)');
  const profile = humanProfile('bandit');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the Light, Heavy, Lead Kick and Rear Kick buttons are the declared attack commands');
  assert.equal(profile.jump, false);
  assert.equal(profile.dodge, false);
  const route = versusGuideEntries('bandit', FIGHTERS).filter(entry => entry.move === 'banditLowShoe');
  assert.equal(route.length, 1, 'the seat guide lists exactly one crouching low kick');
  assert.deepEqual(route[0]!.steps, [{ hold: ['down'], button: 'leadKick' }], 'the guide route is the held Down + Lead Kick press');
  assert.equal(route[0]!.copy.ru.label, 'Низкий удар ногой');
  assert.equal(route[0]!.copy.en.label, 'Low Kick');
  const viewer = characterById('bandit');
  const scene = viewer.scenes.find(entry => entry.id === 'banditLowShoe');
  assert.ok(scene, 'the Animation Viewer stages the low-kick scene');
  assert.equal(scene!.label, 'Низкий удар ногой', 'the viewer card carries the pinned move name');
  assert.equal(scene!.kind, 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff'], 'the released opponent declares the guard outcomes');
  assert.deepEqual(viewer.scenes.map(entry => entry.id),
    ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko'],
    'the viewer exposes the base states and every released attack');
});

test('the held Down + Lead Kick press starts the crouching low kick in both seats and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, downKick());
    assert.equal(actionKind(b), 'banditLowShoe', `${seat}: the Down + Lead Kick press starts the crouching low kick`);
    assert.equal(b.me.action?.time, 0, `${seat}: the action starts at its first step`);
    assert.equal(b.me.crouch, true, `${seat}: the low kick plays inside the held crouch`);
    const sprite = idleFallbackSprite('bandit', b.me, 0.01, FIGHTERS, moves);
    assert.equal(sprite.category, 'banditLowShoe', `${seat}: the crouching clip draws its own registered set`);
    assert.equal(sprite.index, 1, `${seat}: the windup draws the low-kick-load preparation`);
    const events: FightEvent[] = [];
    for (let i = 0; i < 160 && b.me.action !== null; i++) {
      assert.equal(b.me.crouch, true, `${seat}: the held crouch carries every phase`);
      events.push(...step(b, holdDown()));
    }
    assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'banditLowShoe').length, 1, `${seat}: exactly one contact per execution`);
    assert.equal(events.find(event => event.type === 'hit' && event.attack === 'banditLowShoe')!.power, 9, `${seat}: the low kick keeps its light damage`);
    assert.equal(b.other.hp, combatData.fighters.player.hp - 9, `${seat}: the damage applies once`);
    assert.equal(b.me.action, null, `${seat}: the move completes into the held crouch`);
    assert.equal(b.me.crouch, true, `${seat}: the held Down keeps the stance after the move`);
    b.round.dispose();
  }
});

test('the contact lives exactly inside the active window, the root stays planted and no sweep knockdown occurs', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    const rootX = b.me.x, otherX = b.other.x;
    const events = step(b, downKick());
    assert.equal(actionKind(b), 'banditLowShoe');
    const windup = move.windup, active = move.active;
    let sawHit = false;
    let time = 0;
    let targetAirborne = false;
    let sawDown = false;
    while (b.me.action !== null) {
      time = b.me.action.time;
      const inWindow = time > windup && time <= windup + active;
      for (const event of events.splice(0)) {
        if (event.type !== 'hit') continue;
        sawHit = true;
        assert.ok(inWindow, `${seat}: the contact lands inside the active window (t=${time.toFixed(4)})`);
      }
      if (b.other.y > 0) targetAirborne = true;
      if (b.other.reaction === 'down') sawDown = true;
      events.push(...step(b, holdDown()));
      assert.equal(b.me.x, rootX, `${seat}: the fixed crouch root does not move (t=${time.toFixed(4)})`);
    }
    assert.ok(sawHit, `${seat}: the crouching low kick connects`);
    assert.equal(b.other.maxHp - b.other.hp, 9, `${seat}: the single contact applies once`);
    assert.equal(b.other.y, 0, `${seat}: the low light keeps the target grounded`);
    assert.equal(targetAirborne, false, `${seat}: the low kick never lifts the target`);
    assert.equal(sawDown, false, `${seat}: the fast low kick is no sweep knockdown`);
    const away = (b.other.x - otherX) * b.me.facing;
    assert.ok(away > 0 && away < 40, `${seat}: the push moves the target away (${away.toFixed(2)})`);
    b.round.dispose();
  }
  assert.equal(strikeAt('banditLowShoe', 0), -1);
  assert.equal(strikeAt('banditLowShoe', move.windup - 1 / 120), -1, 'the last preparation step strikes nothing');
  assert.equal(strikeAt('banditLowShoe', move.windup), 0, 'the active window opens on the contact cel');
  assert.equal(strikeAt('banditLowShoe', move.windup + move.active - 1 / 120), 0, 'the active window stays open to its last step');
  assert.equal(strikeAt('banditLowShoe', move.windup + move.active), -1, 'the recoil strikes nothing');
  assert.equal(strikeAt('banditLowShoe', move.windup + move.active + move.recovery - 1 / 120), -1, 'the return strikes nothing');
  const cel = (time: number) => celAt('banditLowShoe', time, moves).cel;
  assert.equal(cel(0).pose, 1, 'the preparation draws low-kick-load');
  assert.equal(cel(move.windup).pose, 2, 'the contact draws the low-shoe');
  assert.equal(cel(move.windup + move.active).pose, 2, 'the recoil holds the contact drawing');
  assert.equal(cel(move.windup + move.active + 0.09).pose, 1, 'the return replays low-kick-load');
  assert.equal(cel(move.windup + move.active + move.recovery - 0.01).pose, 0, 'the finish settles into the crouch');
});

test('the crouching guard holds the low kick, the standing guard does not, and a whiff leaves a usable recovery', () => {
  const crouched = branch('p1');
  const lowGuard = frame({ block: true, down: true });
  step(crouched, downKick(), lowGuard);
  assert.equal(actionKind(crouched), 'banditLowShoe');
  const lowEvents = playOutHeld(crouched, [], lowGuard);
  assert.equal(lowEvents.filter(event => event.type === 'block' && event.attack === 'banditLowShoe').length, 1,
    'the held crouching guard holds the low crouching kick');
  assert.equal(lowEvents.filter(event => event.type === 'hit').length, 0, 'the low guard takes no hit');
  assert.equal(crouched.other.hp, combatData.fighters.player.hp, 'a blocked low kick scores no damage');
  crouched.round.dispose();

  const standing = branch('p1');
  const standGuard = frame({ block: true });
  step(standing, downKick(), standGuard);
  assert.equal(actionKind(standing), 'banditLowShoe');
  const standEvents = playOutHeld(standing, [], standGuard);
  assert.equal(standEvents.filter(event => event.type === 'hit' && event.attack === 'banditLowShoe').length, 1,
    'the held standing guard cannot hold the low crouching kick');
  assert.equal(standEvents.filter(event => event.type === 'block').length, 0, 'the standing guard blocks no low contact');
  assert.equal(standing.other.hp, combatData.fighters.player.hp - 9, 'the low kick scores through the standing guard');
  standing.round.dispose();

  const far = branch('p1', FAR);
  step(far, downKick());
  assert.equal(actionKind(far), 'banditLowShoe', 'the whiff press still starts the crouching low kick');
  const whiff = playOutHeld(far);
  assert.equal(whiff.filter(event => event.type === 'hit').length, 0, 'the low kick cannot reach the far target');
  assert.equal(whiff.filter(event => event.type === 'miss').length, 1, 'the spent window resolves as one miss');
  assert.equal(far.me.action, null, 'the whiff completes its ordinary recovery');
  assert.equal(far.other.hp, combatData.fighters.player.hp, 'the whiff scores nothing');
  // The recovery is usable: a fresh held Down + Lead Kick press lands after the whiff.
  far.other.x = far.me.x + far.me.facing * CLOSE;
  step(far, downKick());
  assert.equal(actionKind(far), 'banditLowShoe', 'the recovered seat can start the crouching low kick again');
  assert.equal(playOutHeld(far).filter(event => event.type === 'hit' && event.attack === 'banditLowShoe').length, 1, 'the second press lands');
  far.round.dispose();
});

test('the standing and crouched Lead Kick routes stay separated on the same button', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    step(b, standKick());
    assert.equal(actionKind(b), 'banditShoeNudge', `${seat}: the neutral standing press keeps the standing short kick`);
    drain(b);
    b.other.x = b.me.x + b.me.facing * CLOSE;
    step(b, downKick());
    assert.equal(actionKind(b), 'banditLowShoe', `${seat}: the held-Down press starts the crouching low kick`);
    playOutHeld(b);
    step(b, idleFightInput());
    assert.equal(b.me.crouch, false, `${seat}: releasing Down after the move leaves the crouch`);
    b.round.dispose();
  }
});

test('the crouching clip preserves the standing Light hand selection and the stance follows the live Down input', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat);
    assert.equal(handOf(b), 'jab', `${seat}: a fresh round starts on the near slot`);
    step(b, standLight());
    assert.equal(actionKind(b), 'banditNearStraight');
    assert.equal(handOf(b), 'cross', `${seat}: the near start points the standing selector at the far slot`);
    drain(b);
    b.other.x = b.me.x + b.me.facing * CLOSE;
    step(b, downKick());
    assert.equal(actionKind(b), 'banditLowShoe', `${seat}: Down + Lead Kick takes the crouching route`);
    assert.equal(handOf(b), 'cross', `${seat}: the crouching low kick leaves the standing selector untouched`);
    playOutHeld(b);
    assert.equal(handOf(b), 'cross', `${seat}: the crouching clip leaves the standing selector untouched through recovery`);
    b.round.dispose();
  }

  const b = branch('p1');
  forceHand(b, 'cross');
  step(b, downKick());
  assert.equal(actionKind(b), 'banditLowShoe');
  // Ride past the active window with Down held, hitstop included, then release inside the recovery.
  let landed = 0;
  for (let i = 0; i < 120 && b.me.action !== null && b.me.action.time < move.windup + move.active; i++) {
    landed += step(b, holdDown()).filter(event => event.type === 'hit' && event.attack === 'banditLowShoe').length;
  }
  if (b.me.action !== null) assert.ok(b.me.action.time >= move.windup + move.active, 'the hold reaches the recovery');
  assert.equal(b.me.crouch, true, 'the held crouch carries the whole clip');
  // Release Down during recovery: the committed clip finishes and the stance follows input after it.
  const rest: FightEvent[] = [];
  for (let i = 0; i < 160 && b.me.action !== null; i++) {
    rest.push(...step(b, idleFightInput()));
    if (b.me.action !== null) assert.equal(b.me.crouch, true, 'the committed clip keeps the crouch while it is live');
  }
  assert.equal(b.me.action, null, 'the release never interrupts the committed recovery');
  assert.equal(landed + rest.filter(event => event.type === 'hit' && event.attack === 'banditLowShoe').length, 1, 'the low kick landed its one contact');
  assert.equal(b.me.crouch, false, 'with Down released the stance leaves the crouch after the move');
  assert.equal(handOf(b), 'cross', 'the selector stayed on the far slot throughout the crouching clip');
  b.round.dispose();
});

test('a held Lead Kick across the recovery never starts a second crouching low kick', () => {
  const b = branch('p1');
  step(b, downKick());
  assert.equal(actionKind(b), 'banditLowShoe', 'the crouching low kick starts');
  const events: FightEvent[] = [];
  for (let i = 0; i < 160 && b.me.action !== null; i++) {
    // No new press events after the opening Down + Lead Kick edge: holding the buttons never repeats.
    events.push(...step(b, holdDown()));
  }
  assert.equal(b.me.action, null, 'no second execution follows the held buttons');
  assert.equal(events.filter(event => event.type === 'hit').length, 1, 'the first execution lands once');
  // After the clip ends, a held Lead Kick without a fresh press still starts nothing.
  for (let i = 0; i < 30; i++) step(b, holdDown());
  assert.equal(b.me.action, null, 'holding the Lead Kick button without a fresh press never restarts');
  b.round.dispose();
});

test('refused stances and commands leave the buffer and the standing side selector untouched', () => {
  const b = branch('p1');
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
  assert.equal(actionKind(b), 'banditShoeNudge', 'the standing press answers the standing short kick on the next step');
  drain(b);
  b.round.dispose();

  const airborne = createFightState('street', false, {
    p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' },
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

test('partial installations keep the crouched route separate from the standing kick', () => {
  const base = FIGHTERS.descriptor('bandit');
  // Without the crouching grant, the standing kick still answers while Down + Lead Kick refuses before the buffer.
  const noLow = { ...base, id: 'bandit-no-low-kick', grants: base.grants.filter(grant => grant !== 'banditLowShoe') as readonly VoluntaryAbility[] };
  const noLowRegistry = defineFighterRegistry([noLow, FIGHTERS.descriptor('boxer')]);
  const a = branch('p1', CLOSE, { id: noLow.id, registry: noLowRegistry });
  step(a, standKick());
  assert.equal(actionKind(a), 'banditShoeNudge', 'the standing kick still answers without the crouching grant');
  drain(a);
  step(a, downKick());
  assert.equal(a.me.action, null, 'Down + Lead Kick starts nothing without the crouching grant');
  assert.equal(a.s.buffered ?? null, null, 'the refused press buffers nothing');
  assert.equal(handOf(a), 'jab', 'the refused press leaves the standing selector untouched');
  a.round.dispose();
  // With only the crouching grant, Down + Lead Kick still starts it while the standing press refuses cleanly.
  const lowOnly = { ...base, id: 'bandit-low-kick-only', grants: base.grants.filter(grant => grant !== 'banditShoeNudge') as readonly VoluntaryAbility[] };
  const lowOnlyRegistry = defineFighterRegistry([lowOnly, FIGHTERS.descriptor('boxer')]);
  const c = branch('p1', CLOSE, { id: lowOnly.id, registry: lowOnlyRegistry });
  step(c, standKick());
  assert.equal(c.me.action, null, 'the standing press starts nothing without the standing grant');
  assert.equal(c.s.buffered ?? null, null, 'the standing refusal buffers nothing');
  step(c, downKick());
  assert.equal(actionKind(c), 'banditLowShoe', 'the crouching grant answers Down + Lead Kick on its own');
  assert.equal(playOutHeld(c).filter(event => event.type === 'hit' && event.attack === 'banditLowShoe').length, 1, 'the partial installation lands its one contact');
  c.round.dispose();
});

test('a fresh round carries neither the action nor a duplicate damage event', () => {
  const b = branch('p1');
  step(b, downKick());
  const first = playOutHeld(b);
  assert.equal(first.filter(event => event.type === 'hit' && event.attack === 'banditLowShoe').length, 1, 'the first round lands once');
  assert.equal(b.other.hp, combatData.fighters.player.hp - 9, 'the first round applies its one damage');
  b.round.dispose();
  const retry = branch('p1');
  assert.equal(retry.me.action, null, 'the rebuilt round carries no stale action');
  assert.equal(retry.me.crouch, false, 'the rebuilt round starts upright');
  assert.equal(handOf(retry), 'jab', 'the rebuilt round restores the shared hand selector');
  step(retry, downKick());
  const events = playOutHeld(retry);
  assert.equal(events.filter(event => event.type === 'hit' && event.attack === 'banditLowShoe').length, 1, 'the retry lands exactly once');
  assert.equal(retry.other.hp, combatData.fighters.player.hp - 9, 'the retry scores the same single damage');
  retry.round.dispose();
});

test('the registered clip binds its exact pose set and the crouch/recoil envelopes', () => {
  for (const pose of [0, 1, 2]) {
    const binding = registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditLowShoe', pose);
    assert.equal(binding.set, 'banditLowShoe');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'banditLowShoe', entry: pose });
  }
  assert.throws(() => registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditLowShoe', 3), /outside its registered/,
    'the three-cel clip draws no pose beyond its own set');
  const recoil = celAt('banditLowShoe', move.windup + move.active + 0.001, moves).cel;
  assert.equal(recoil.pose, 2, 'the recoil reuses the contact drawing');
  assert.deepEqual(recoil.hurt, combatData.geometry.banditLowShoe[2], 'the recoil collides with the same measured envelope');
  const returnCel = celAt('banditLowShoe', move.windup + move.active + 0.09 + 0.01, moves).cel;
  assert.equal(returnCel.pose, 1, 'the return redraws low-kick-load');
  assert.deepEqual(returnCel.hurt, combatData.geometry.banditLowShoe[1], 'the return collides with the preparation envelope');
  const crouchCel = celAt('banditLowShoe', move.windup + move.active + move.recovery - 0.01, moves).cel;
  assert.equal(crouchCel.pose, 0, 'the last recovery step returns to the reused crouch');
  assert.deepEqual(crouchCel.hurt, CROUCH, 'the final crouch cel collides with the base crouch envelope');
});
