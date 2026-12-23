import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANIMATOR_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { moves, type Attack, type Box, type Cel, type Move, type MoveCatalog } from '../src/fight/moves.ts';
import { ANIMATOR_POSE_REGISTRATION, registeredClip, registeredClipPose } from '../src/fight/pose-registration.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { apply, spriteMatrix, type SpriteDraw } from '../src/fight/sprite.ts';
import { animatorClipPoseLimit, spriteSets, validateSpriteManifest, type SpriteFrame, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import { createFightState } from '../src/fight/state.ts';
import type { MatchConfig } from '../src/fight/types.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

type PoseName = 'idle' | 'crouch' | 'windup' | 'slash';
interface PoseRegistration { width: number; height: number; anchor: number[]; scale: number; bounds: number[]; transparent: number; sha256: string; file: string; crop?: number[] }
const v3 = JSON.parse(readFileSync(new URL('../../handoff/animator/claw-pounce-v3/registration.json', import.meta.url), 'utf8')) as {
  poses: Record<PoseName, PoseRegistration>;
  pathGuide: number[][];
  examples: Array<{ id: string; frames: Array<{ pose: PoseName; x: number; y: number }> }>;
};
const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const POSES: readonly PoseName[] = ['idle', 'crouch', 'windup', 'slash'];
const SOURCE_REVISION = '9521fdd8f9ba491b722d561faa01097e97a24009';
const FERAL_REVISION = '1800ec00e14931162d522e40727aedf7098ddf55';

interface ClawTip {
  paw: 'upper' | 'lower'; forwardMin: number; tipForward: number; bottom: number; top: number; clawPixels: number;
  leadingForward?: number; leadingBottom?: number; leadingTop?: number;
}
interface LedgerRecord {
  key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string; decoded_rgba_sha256: string;
  decoded_alpha_sha256: string; decoded_opaque_rgba_sha256: string;
  registration: SpriteFrame; rgba_matches_source: boolean; bbox: number[]; transparent: number;
  sole_above_anchor: number; crown: number; hurt: Box[]; clawTips?: ClawTip[]; hit?: Box;
}
const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-claw-pounce-v3/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];

const submittedChecksums = (directory: string): Map<string, string> => new Map(
  readFileSync(new URL(`../../handoff/animator/${directory}/SHA256SUMS`, import.meta.url), 'utf8')
    .split('\n').filter(Boolean).map(line => {
      const [hash, path] = line.trim().split(/\s+/);
      return [path!.replace(/^\.\//, ''), hash!] as const;
    }),
);

const frameOf = (pose: PoseRegistration): SpriteFrame => ({
  width: pose.width, height: pose.height, anchorX: pose.anchor[0]!, anchorY: pose.anchor[1]!, scale: pose.scale,
});

const APPROX = (actual: number, expected: number, epsilon = 1e-9): void => {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} ≉ ${expected}`);
};

/** Screen-space visible silhouette of a registered frame with its foot-line anchor at (x, y). */
function visibleBounds(frame: SpriteFrame, bounds: readonly number[], x: number, y: number, facing: number): Box {
  const left = (bounds[0]! - frame.anchorX) * frame.scale;
  const right = (bounds[2]! - frame.anchorX) * frame.scale;
  const top = (bounds[1]! - frame.anchorY) * frame.scale;
  const bottom = (bounds[3]! - frame.anchorY) * frame.scale;
  return facing > 0
    ? { left: x + left, bottom: y + bottom, right: x + right, top: y + top }
    : { left: x - right, bottom: y + bottom, right: x - left, top: y + top };
}

function previewCatalog(pose: number, hit: Box[]): MoveCatalog {
  const cel = (index: number): Cel => ({
    phase: index === 3 ? 'active' : 'windup', duration: 1, pose: index,
    hurt: combatData.geometry.animatorClawPounce[index]!.map(box => ({ ...box })), hit: index === pose ? hit : [],
  });
  const preview: Move = {
    damage: 0, level: 'mid', push: 0, hitstun: 0, stop: [0, 0], reaction: 'light', lift: 0,
    windup: 3, active: 1, recovery: 0, range: 0, cels: [0, 1, 2, 3].map(cel),
  };
  return { ...moves, animatorClawPounce: preview } as unknown as MoveCatalog;
}

test('the approved pounce owns one four-pose set alongside the unchanged idle and crouch and the catalog action', () => {
  assert.equal(spriteSets.animatorClawPounce.count, 4);
  assert.equal(animatorClipPoseLimit('animatorClawPounce'), 3);
  assert.deepEqual(POSES.map(pose => manifest.animatorClawPounce[POSES.indexOf(pose)]), POSES.map(pose => frameOf(v3.poses[pose])));
  assert.deepEqual(manifest.animatorClawPounce[0], manifest.animator[0], 'the approved idle registration is unchanged');
  assert.deepEqual(manifest.animatorClawPounce[1], manifest.animator[2], 'the approved crouch registration is unchanged');
  assert.equal(manifest.animatorClawPounce[2]!.scale, manifest.animatorClawPounce[3]!.scale, 'both airborne poses keep the pinned left-facing scale');
  assert.equal(manifest.animatorClawPounce[2]!.scale, 0.515);
  assert.ok(Math.abs(records[2]!.crown - records[3]!.crown) < 10, 'the airborne poses keep one stature');
  for (const [index, pose] of POSES.entries()) {
    const binding = registeredClipPose(ANIMATOR_POSE_REGISTRATION, 'animatorClawPounce', index);
    assert.equal(binding.set, 'animatorClawPounce');
    assert.equal(binding.frame, index);
    assert.deepEqual(binding.contact, { table: 'animatorClawPounce', entry: index });
    assert.deepEqual(combatData.geometry.animatorClawPounce[index], records[index]!.hurt, `${pose} hurt geometry`);
  }
  assert.equal(registeredClip(ANIMATOR_POSE_REGISTRATION, 'animatorClawPounce').set, 'animatorClawPounce');
  assert.deepEqual(combatData.geometry.animatorClawPounce[0], combatData.geometry.animator, 'the existing idle envelope is preserved');
  assert.deepEqual(combatData.geometry.animatorClawPounce[1], combatData.geometry.animatorStates[2], 'the existing crouch envelope is preserved');
  // The release #887 owns action timing, input and policy use.
  assert.equal(ATTACK_IDS.includes('animatorClawPounce'), true);
  assert.equal(ANIMATOR_ATTACK_IDS.includes('animatorClawPounce'), true);
  const pounce = moves.animatorClawPounce;
  assert.deepEqual(pounce.cels.map(cel => [cel.phase, cel.pose]), [
    ['windup', 1], ['active', 2], ['active', 3], ['recovery', 3], ['recovery', 1],
  ], 'the low crouch, held windup flight, touchdown slash and staged recovery');
  assert.deepEqual(pounce.pounce, { distance: 560, height: 420 });
  assert.deepEqual(pounce.cels[1]!.hit, [{ left: 160, bottom: 117.9, right: 274.8, top: 241.1 }]);
  assert.equal(pounce.cels.filter(cel => cel.phase === 'active').length, 2, 'the flight and landing windows share one claw zone');
  for (const cel of pounce.cels) assert.deepEqual(cel.hurt, combatData.geometry.animatorClawPounce[cel.pose]);
  assert.deepEqual(FIGHTERS.descriptor('animator').commands, ['light', 'heavy', 'leadKick', 'rearKick']);
  assert.deepEqual(fighterAttackGrants('animator'), [
    'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise',
  ]);
  assert.equal(RULES_IDENTITY_VERSION, 143, 'the pounce action, input and CPU route move the rules identity');
});

test('all four runtime frames match their pinned sources, checksums, alpha bounds and lossless ledger', () => {
  const v3Sums = submittedChecksums('claw-pounce-v3');
  const feralSums = submittedChecksums('feral-base-v1');
  assert.deepEqual(records.map(record => record.index), [0, 1, 2, 3]);
  assert.deepEqual(records.map(record => record.id), [
    'animator-claw-pounce-idle', 'animator-claw-pounce-crouch', 'animator-claw-pounce-windup', 'animator-claw-pounce-slash',
  ]);
  for (const record of records) {
    const pose = POSES[record.index]!;
    const pinned = v3.poses[pose];
    const sourceName = pose === 'idle' || pose === 'crouch'
      ? `frames/${pinned.file}` : `frames/${pinned.file}`;
    const directory = pose === 'idle' || pose === 'crouch' ? 'feral-base-v1' : 'claw-pounce-v3';
    assert.equal(record.key, 'animatorClawPounce');
    assert.equal(record.source_revision, directory === 'claw-pounce-v3' ? SOURCE_REVISION : FERAL_REVISION);
    assert.equal(record.source, `handoff/animator/${directory}/${sourceName}`);
    assert.equal(record.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256);
    assert.equal(record.source_sha256, pinned.sha256, `${pose}: the v3 registration names the same source`);
    if (directory === 'feral-base-v1') {
      assert.equal(record.source_sha256, feralSums.get(sourceName), `${pose}: pinned base SHA256SUMS`);
    } else {
      assert.equal(record.source_sha256, v3Sums.get(`frames/${pinned.file}`), `${pose}: pinned v3 SHA256SUMS`);
    }
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256);
    assert.match(record.decoded_rgba_sha256, /^[0-9a-f]{64}$/);
    assert.match(record.decoded_alpha_sha256, /^[0-9a-f]{64}$/);
    assert.match(record.decoded_opaque_rgba_sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(record.registration, frameOf(pinned));
    assert.deepEqual(manifest.animatorClawPounce[record.index], record.registration);
    assert.deepEqual(record.bbox, pinned.bounds);
    assert.equal(record.transparent, pinned.transparent);
    assert.equal(record.sole_above_anchor, 0);
    assert.deepEqual(record.hurt, combatData.geometry.animatorClawPounce[record.index]);
  }
  // The idle and crouch set entries reuse the exact approved runtime drawings.
  assert.deepEqual(
    readFileSync(new URL('../public/art/fight/animator-claw-pounce-0.webp', import.meta.url)),
    readFileSync(new URL('../public/art/fight/animator-0.webp', import.meta.url)),
  );
  assert.deepEqual(
    readFileSync(new URL('../public/art/fight/animator-claw-pounce-1.webp', import.meta.url)),
    readFileSync(new URL('../public/art/fight/animator-2.webp', import.meta.url)),
  );
});

test('windup keeps two mittens behind the back with no strike, and slash fits two full claw tips and a grounded silhouette', () => {
  const windup = records[2]!, slash = records[3]!;
  assert.equal('hit' in windup, false, 'the displayed windup is not an active strike');
  const windupTips = windup.clawTips!;
  assert.equal(windupTips.length, 2);
  assert.deepEqual(windupTips.map(tip => tip.paw), ['upper', 'lower']);
  for (const tip of windupTips) {
    assert.ok(tip.tipForward < 0 && tip.forwardMin < tip.tipForward, `${tip.paw} mitten stays behind the root`);
    assert.ok(tip.bottom < tip.top);
    assert.ok(tip.top <= Math.max(...windup.hurt.map(box => box.top)));
    assert.ok(tip.tipForward <= Math.max(...windup.hurt.map(box => box.right)));
    assert.ok(tip.forwardMin >= Math.min(...windup.hurt.map(box => box.left)));
  }
  assert.notDeepEqual([windupTips[0]!.bottom, windupTips[0]!.top], [windupTips[1]!.bottom, windupTips[1]!.top]);

  assert.deepEqual(slash.clawTips!.map(tip => tip.paw), ['upper', 'lower']);
  const [upper, lower] = slash.clawTips! as [ClawTip, ClawTip];
  for (const tip of slash.clawTips!) {
    assert.ok(tip.tipForward > 0 && tip.forwardMin > 0, `${tip.paw} full claws reach forward`);
    assert.ok(tip.leadingForward! > tip.tipForward! - 0.1 && tip.leadingForward! >= tip.tipForward!);
    assert.ok(tip.leadingBottom! <= tip.bottom && tip.leadingTop! >= tip.top);
  }
  assert.ok(upper.leadingForward! > lower.leadingForward! + 30, 'the two paws form distinct upper and lower claw tips');
  assert.ok(slash.clawTips!.reduce((sum, tip) => sum + tip.clawPixels, 0) > windupTips.reduce((sum, tip) => sum + tip.clawPixels, 0) * 4,
    'the committed pose exposes the full claw length while the windup keeps partial tips');
  const hit = slash.hit!;
  const furthest = Math.max(upper.leadingForward!, lower.leadingForward!);
  assert.ok(hit.right - furthest >= 7 && hit.right - furthest <= 9, 'the strike zone follows the furthest full claw tip');
  assert.ok(hit.right >= upper.leadingForward! && hit.right >= lower.leadingForward!);
  assert.ok(hit.left <= Math.min(upper.forwardMin, lower.forwardMin), 'the zone covers both full claw fans');
  assert.ok(hit.bottom <= Math.min(upper.leadingBottom!, lower.leadingBottom!, upper.bottom, lower.bottom));
  assert.ok(hit.top >= Math.max(upper.leadingTop!, lower.leadingTop!, upper.top, lower.top));
  assert.deepEqual(hit, { left: 160, bottom: 117.9, right: 274.8, top: 241.1 });
  assert.ok(hit.bottom >= 0 && hit.top <= Math.max(...slash.hurt.map(box => box.top)));
  assert.ok(hit.left > Math.min(...slash.hurt.map(box => box.left)) && hit.right > Math.max(...slash.hurt.map(box => box.right)));
  // Grounded strike silhouette: the slash foot line is the registered floor line and its lowest hurt band starts at 0.
  assert.equal(slash.registration.anchorY, slash.bbox[3]);
  assert.equal(Math.min(...slash.hurt.map(box => box.bottom)), 0);
  assert.equal(windup.registration.anchorY, windup.bbox[3]);
  assert.equal(Math.min(...windup.hurt.map(box => box.bottom)), 0);
});

test('foot-line anchors map the airborne and grounded slash through the shared render convention in both facings', () => {
  const frame = (index: number): SpriteFrame => manifest.animatorClawPounce[index]!;
  const bounds = (index: number): number[] => records[index]!.bbox;
  const drawFor = (index: number, x: number, elevation: number, facing: number): SpriteDraw => ({
    category: 'animatorClawPounce', index, pose: index, x, y: 820 - elevation, facing,
    squash: 1, offsetX: 0, rotation: 0, frame: frame(index), breath: 0, alpha: 1, hurt: false,
  });
  const worldPoint = (draw: SpriteDraw, localX: number, localY: number): [number, number] => {
    const point = apply(spriteMatrix(draw), localX, localY);
    return [point[0], point[1]];
  };
  for (const index of [2, 3]) {
    for (const facing of [1, -1]) {
      for (const [x, elevation] of [[1070, 420], [1350, 109.37], [790, 0], [1277.2, 190.01], [862.8, 190.01]]) {
        const draw = drawFor(index, x, elevation, facing);
        const foot = worldPoint(draw, frame(index).anchorX, frame(index).anchorY);
        APPROX(foot[0], x);
        APPROX(foot[1], 820 - elevation);
      }
    }
  }
  // The same slash drawing sits in flight at the rise/descent roots and on the floor at touchdown.
  const landing = visibleBounds(frame(3), bounds(3), 790, 820, 1);
  assert.deepEqual(landing, { left: 790 + (62 - 580) * 0.515, bottom: 820, right: 790 + (870 - 580) * 0.515, top: 820 + (84 - 814) * 0.515 });
  APPROX(landing.bottom, 820);
  const airborne = visibleBounds(frame(3), bounds(3), 1277.2, 629.99, 1);
  APPROX(airborne.bottom, 629.99);
  // Complete visible art at the upper and horizontal extremes of the v3 preview in the left-facing source and its mirror.
  const apexWindup = visibleBounds(frame(2), bounds(2), 1070, 400, 1);
  const apexSlash = visibleBounds(frame(3), bounds(3), 1070, 400, 1);
  const rightWindup = visibleBounds(frame(2), bounds(2), 1350, 400, 1);
  const leftLanding = visibleBounds(frame(3), bounds(3), 790, 820, 1);
  for (const box of [apexWindup, apexSlash, rightWindup, leftLanding]) {
    assert.ok(box.left >= 0 && box.top >= 0 && box.right <= combatData.arena.width && box.bottom <= combatData.arena.height,
      `complete visible art stays inside the 1600×900 arena: ${JSON.stringify(box)}`);
  }
  assert.ok(apexWindup.top > 0 && apexSlash.top > 0, 'the top of the airborne poses stays inside the canvas at apex');
  assert.ok(rightWindup.right < combatData.arena.width, 'the right arm/ear silhouette stays inside the canvas at the takeoff extreme');
  assert.ok(leftLanding.left > 0 && leftLanding.bottom <= combatData.arena.height, 'the grounded strike silhouette stays complete at the landing extreme');
  // Both airborne poses at the identical preview root keep their common scale and foot-line baseline.
  APPROX(apexWindup.bottom, 400);
  APPROX(apexSlash.bottom, 400);
  const mirrorWindup = visibleBounds(frame(2), bounds(2), 530, 400, -1);
  const mirrorSlash = visibleBounds(frame(3), bounds(3), 530, 400, -1);
  const unmirroredWindup = visibleBounds(frame(2), bounds(2), 530, 400, 1);
  APPROX(mirrorWindup.left + unmirroredWindup.right, 2 * 530);
  APPROX(mirrorWindup.right + unmirroredWindup.left, 2 * 530);
  APPROX(mirrorWindup.bottom, unmirroredWindup.bottom);
  APPROX(mirrorWindup.top, unmirroredWindup.top);
  APPROX(mirrorSlash.left + visibleBounds(frame(3), bounds(3), 530, 400, 1).right, 2 * 530);
  // The registered draw path resolves the clip's own set and mirrors its hurt/hit geometry normally.
  const clawHit = records[3]!.hit!;
  const windupCatalog = previewCatalog(2, []);
  const slashCatalog = previewCatalog(3, [clawHit]);
  const seats = [
    { match: { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } } as MatchConfig, slot: 'player' as const, facing: 1 as const },
    { match: { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'human' } } as MatchConfig, slot: 'worker' as const, facing: -1 as const },
  ];
  const mirroredBox = (box: Box, x: number, facing: number): Box => facing === 1
    ? { left: x + box.left, right: x + box.right, bottom: box.bottom, top: box.top }
    : { left: x - box.right, right: x - box.left, bottom: box.bottom, top: box.top };
  for (const seat of seats) {
    const s = createFightState('street', false, seat.match);
    s.phase = 'fighting';
    const f = s[seat.slot];
    f.x = 830; f.y = 0; f.facing = seat.facing;
    f.action = { kind: 'animatorClawPounce' as unknown as Attack, time: 2.5, connected: false };
    assert.deepEqual(idleFallbackSprite('animator', f, 0, FIGHTERS, windupCatalog), { category: 'animatorClawPounce', index: 2 });
    const windupGeometry = fighterGeometry(f, true, windupCatalog, 'animator');
    assert.deepEqual(windupGeometry.hurt, records[2]!.hurt.map(box => mirroredBox(box, f.x, seat.facing)));
    assert.deepEqual(windupGeometry.hit, [], 'the windup displays no active strike geometry');
    f.action = { kind: 'animatorClawPounce' as unknown as Attack, time: 3.5, connected: false };
    assert.deepEqual(idleFallbackSprite('animator', f, 0, FIGHTERS, slashCatalog), { category: 'animatorClawPounce', index: 3 });
    const slashGeometry = fighterGeometry(f, true, slashCatalog, 'animator');
    assert.deepEqual(slashGeometry.hurt, records[3]!.hurt.map(box => mirroredBox(box, f.x, seat.facing)));
    assert.deepEqual(slashGeometry.hit, [mirroredBox(clawHit, f.x, seat.facing)]);
    const height = slashGeometry.hit[0]!.top - slashGeometry.hit[0]!.bottom;
    APPROX(height, clawHit.top - clawHit.bottom);
    APPROX(slashGeometry.hit[0]!.right - slashGeometry.hit[0]!.left, clawHit.right - clawHit.left);
    // Airborne placement rides the same model elevation in either facing.
    f.y = 420;
    const air = fighterGeometry(f, true, slashCatalog, 'animator');
    assert.deepEqual(air.hit, [mirroredBox({ ...clawHit, bottom: clawHit.bottom + 420, top: clawHit.top + 420 }, f.x, seat.facing)]);
  }
});
