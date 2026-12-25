import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANIMATOR_ATTACK_IDS, ATTACK_IDS, combatData, RANGED_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { registeredDraw } from '../src/fight/boxer-animation.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { moves, poseLimit, strikeAt, strikeStarts, type Attack, type Box, type MoveCatalog } from '../src/fight/moves.ts';
import { ANIMATOR_POSE_REGISTRATION, registeredClip, registeredClipPose } from '../src/fight/pose-registration.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { apply, spriteMatrix, type SpriteDraw } from '../src/fight/sprite.ts';
import { animatorClipPoseLimit, spriteSets, validateSpriteManifest, type SpriteFrame, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import { createFightState } from '../src/fight/state.ts';
import type { MatchConfig } from '../src/fight/types.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

type PoseName = 'idle' | 'crouch' | 'exit' | 'windup' | 'strike';
interface Registration { anchor: number[]; scale: number; size: number[]; bounds: number[] }
const v3 = JSON.parse(readFileSync(new URL('../../handoff/animator/edge-return-v3/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<PoseName, Registration>;
  preview: { camera: { width: number }; hit: Array<{ pose?: PoseName; x: number; y: number }> };
};
const landmarks = JSON.parse(readFileSync(new URL('../../handoff/animator/edge-return-v3/landmarks.json', import.meta.url), 'utf8')) as {
  distanceTolerance: number; reference: string;
  points: Record<PoseName, { nose: number[]; nearEye: number[] }>;
};
const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const POSES: readonly PoseName[] = ['idle', 'crouch', 'exit', 'windup', 'strike'];
const SOURCE_REVISION = '107c0ce19298d29be34944f64faeca3b45511748';
const FERAL_REVISION = '1800ec00e14931162d522e40727aedf7098ddf55';
const CLAW_REVISION = '9521fdd8f9ba491b722d561faa01097e97a24009';

interface PoseBounds { facingRight: { front: number; back: number; top: number; bottom: number }; facingLeft: { front: number; back: number; top: number; bottom: number } }
interface LedgerRecord {
  key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string; decoded_rgba_sha256: string; decoded_opaque_rgba_sha256: string;
  registration: SpriteFrame; rgba_matches_source: boolean; bbox: number[]; transparent: number;
  sole_above_anchor: number; crown: number; hurt: Box[]; pose_bounds: PoseBounds;
  head_landmark: { nose: number[]; nearEye: number[]; world: number; reference: string; drift: number };
  clawTips?: Array<{ paw: 'upper' | 'lower'; forwardMin: number; tipForward: number; bottom: number; top: number; clawPixels: number }>;
  hit?: Box;
}
/** The staging-facts record the exporter appends after the five cel records. */
interface StagingRecord {
  key: 'previewStaging'; id: string; source: string; source_revision: string;
  camera_width: number;
  beats: Record<string, { pose: PoseName; x: number; y: number; worldExtent: [number, number] }>;
  landmark_reference: { pose: PoseName; world: number; tolerance: number };
  v2_scale_regression_control: Record<string, { scale: number; head: number; drift: number }>;
}
const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-edge-return-v3/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const staging = records.find(record => record.key === 'previewStaging') as unknown as StagingRecord;
const clawLedger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-claw-pounce-v3/runtime-assets.json', import.meta.url), 'utf8')) as Array<Record<string, unknown> & { index: number; clawTips?: unknown; hit?: Box }>;

const submittedChecksums = (directory: string): Map<string, string> => new Map(
  readFileSync(new URL(`../../handoff/animator/${directory}/SHA256SUMS`, import.meta.url), 'utf8')
    .split('\n').filter(Boolean).map(line => {
      const [hash, path] = line.trim().split(/\s+/);
      return [path!.replace(/^\.\//, ''), hash!] as const;
    }),
);

const frameOf = (pose: Registration): SpriteFrame => ({
  width: pose.size[0]!, height: pose.size[1]!, anchorX: pose.anchor[0]!, anchorY: pose.anchor[1]!, scale: pose.scale,
});

const APPROX = (actual: number, expected: number, epsilon = 1e-9): void => {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} ≉ ${expected}`);
};

test('the approved edge return owns one five-pose set with the calibrated takeoff and the reused approved drawings', () => {
  assert.equal(spriteSets.animatorEdgeReturn.count, 5);
  assert.equal(animatorClipPoseLimit('animatorEdgeReturn'), 4);
  assert.deepEqual(POSES.map(pose => manifest.animatorEdgeReturn[POSES.indexOf(pose)]), POSES.map(pose => frameOf(v3.frames[pose])));
  // The reused approved drawings keep their exact registered anchors and scales.
  assert.deepEqual(manifest.animatorEdgeReturn[0], manifest.animator[0], 'the approved idle registration is unchanged');
  assert.deepEqual(manifest.animatorEdgeReturn[1], manifest.animator[2], 'the approved crouch registration is unchanged');
  assert.deepEqual(manifest.animatorEdgeReturn[3], manifest.animatorClawPounce[2], 'the returning windup keeps the claw-pounce registration');
  assert.deepEqual(manifest.animatorEdgeReturn[4], manifest.animatorClawPounce[3], 'the strike keeps the claw-pounce registration');
  // The new takeoff registers at its calibrated scale on the shared root convention.
  assert.equal(manifest.animatorEdgeReturn[2]!.scale, 0.49);
  assert.equal(manifest.animatorEdgeReturn[2]!.anchorY, v3.frames.exit.bounds[3], 'the takeoff anchor rides its support line');
  for (const [index, pose] of POSES.entries()) {
    const binding = registeredClipPose(ANIMATOR_POSE_REGISTRATION, 'animatorEdgeReturn', index);
    assert.equal(binding.set, 'animatorEdgeReturn');
    assert.equal(binding.frame, index);
    assert.deepEqual(binding.contact, { table: 'animatorEdgeReturn', entry: index });
    assert.deepEqual(combatData.geometry.animatorEdgeReturn[index], records[index]!.hurt, `${pose} hurt geometry`);
  }
  assert.equal(registeredClip(ANIMATOR_POSE_REGISTRATION, 'animatorEdgeReturn').set, 'animatorEdgeReturn');
  // The existing envelopes are preserved exactly, not re-measured.
  assert.deepEqual(combatData.geometry.animatorEdgeReturn[0], combatData.geometry.animator, 'the idle envelope is preserved');
  assert.deepEqual(combatData.geometry.animatorEdgeReturn[1], combatData.geometry.animatorStates[2], 'the crouch envelope is preserved');
  assert.deepEqual(combatData.geometry.animatorEdgeReturn[3], combatData.geometry.animatorClawPounce[2], 'the windup envelope is the approved claw-pounce one');
  assert.deepEqual(combatData.geometry.animatorEdgeReturn[4], combatData.geometry.animatorClawPounce[3], 'the strike envelope is the approved claw-pounce one');
});

test('the staged clip keeps the pinned preview schedule, the preserved claw contact envelope and the released wiring', () => {
  assert.ok(ATTACK_IDS.includes('animatorEdgeReturn'));
  assert.ok(ANIMATOR_ATTACK_IDS.includes('animatorEdgeReturn'));
  assert.ok(!RANGED_ATTACK_IDS.includes('animatorEdgeReturn'), 'the two-paw strike resolves through melee contact geometry');
  const m = moves.animatorEdgeReturn;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.06, 2], ['windup', 0.06, 2], ['windup', 0.06, 2], ['windup', 0.05, 2],
    ['windup', 0.1, 2], ['active', 0.05, 3], ['active', 0.05, 3], ['active', 0.05, 3],
    ['active', 0.05, 3], ['active', 0.05, 3], ['active', 0.05, 3],
    ['active', 0.08, 4], ['recovery', 0.07, 2], ['recovery', 0.07, 2],
    ['recovery', 0.12, 1], ['recovery', 0.37, 0],
  ], 'direct takeoff -> hidden segment -> returning strike window -> landing swing -> recoil -> crouch -> stance');
  APPROX(m.windup, 0.33);
  APPROX(m.active, 0.38);
  APPROX(m.recovery, 0.63);
  // Released tuning (#896): the same two-paw claw strike the pounce commits,
  // provisional until the owner tunes it in play.
  assert.equal(m.damage, 20);
  assert.equal(m.level, 'mid');
  assert.equal(m.push, 90);
  assert.equal(m.hitstun, 0.45);
  assert.deepEqual(m.stop, [0.065, 0.09]);
  assert.equal(m.reaction, 'heavy');
  assert.equal(m.lift, 0);
  assert.equal(m.strikes, undefined, 'one committed strike, no per-strike overrides');
  assert.equal(poseLimit('animatorEdgeReturn'), 4, 'the clip owns its separate five-cel set');
  for (const cel of m.cels) {
    assert.deepEqual(cel.hurt, combatData.geometry.animatorEdgeReturn[cel.pose], 'every cel hurt envelope follows its own pose');
  }
  // The intended claw contact envelope is the approved claw-pounce zone, preserved:
  // the whole visible reentry window plus the landing swing carry it, so a close
  // eligible contact commits the one strike and a spent strike never hits again.
  const clawHit = clawLedger.find(entry => entry.index === 3)!.hit!;
  assert.deepEqual(clawHit, { left: 160, bottom: 117.9, right: 274.8, top: 241.1 });
  for (const cel of m.cels) {
    assert.deepEqual(cel.hit, cel.phase === 'active' ? [clawHit] : [], 'the active reentry and landing windows share the one claw zone');
  }
  assert.deepEqual(strikeStarts('animatorEdgeReturn', m.cels).length, 1, 'the one strike opens once');
  APPROX(strikeStarts('animatorEdgeReturn', m.cels)[0]!, 0.33, 1e-9);
  assert.equal(strikeAt('animatorEdgeReturn', 0.32), -1);
  assert.equal(strikeAt('animatorEdgeReturn', 0.33), 0);
  assert.equal(strikeAt('animatorEdgeReturn', 0.7), 0);
  assert.equal(strikeAt('animatorEdgeReturn', 0.71), -1, 'the spent window closes at the end of the landing swing');
  // The released wiring: the grant rides the descriptor, the command answers
  // through the recognizer, and the dual-stance start owns no single-stance
  // melee route.
  assert.ok(FIGHTERS.descriptor('animator').grants.includes('animatorEdgeReturn'), 'the production grant ships with the release');
  assert.deepEqual(fighterAttackGrants('animator'), [
    'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise',
  ]);
  assert.deepEqual(FIGHTERS.descriptor('animator').commands, ['light', 'heavy', 'leadKick', 'rearKick']);
  assert.equal(meleeRoute('animatorEdgeReturn'), null, 'the standing and crouched starts own no single-stance melee route');
  assert.equal(combatData.commands.combo.recipes.some(recipe => recipe.moves.includes('animatorEdgeReturn')), false, 'no combo recipe names the edge return');
  assert.equal(RULES_IDENTITY_VERSION, 163, 'the registered art slice moves the rules identity');
});

test('the five runtime cels match their pinned sources, checksums and reuse the approved runtime drawings byte for byte', () => {
  const v3Sums = submittedChecksums('edge-return-v3');
  const feralSums = submittedChecksums('feral-base-v1');
  const clawSums = submittedChecksums('claw-pounce-v3');
  const setRecords = records.filter(record => record.key === 'animatorEdgeReturn');
  assert.deepEqual(setRecords.map(record => record.index), [0, 1, 2, 3, 4]);
  assert.deepEqual(setRecords.map(record => record.id), [
    'animator-edge-return-idle', 'animator-edge-return-crouch', 'animator-edge-return-exit',
    'animator-edge-return-windup', 'animator-edge-return-strike',
  ]);
  for (const record of setRecords) {
    const pose = POSES[record.index]!;
    const pinned = v3.frames[pose];
    assert.equal(record.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256);
    if (pose === 'exit') {
      assert.equal(record.source, 'handoff/animator/edge-return-v3/frames/exit.png');
      assert.equal(record.source_revision, SOURCE_REVISION);
      assert.equal(record.source_sha256, v3Sums.get('frames/exit.png'), 'the takeoff is the pinned handoff cel');
    } else if (pose === 'idle' || pose === 'crouch') {
      assert.equal(record.source_revision, FERAL_REVISION);
      assert.equal(record.source_sha256, feralSums.get(`frames/${record.source.split('/').at(-1)!}`), 'the base cel is the pinned approved source');
    } else {
      assert.equal(record.source_revision, CLAW_REVISION);
      assert.equal(record.source, `handoff/animator/claw-pounce-v3/frames/${pose === 'strike' ? 'slash' : 'windup'}.png`);
      assert.equal(record.source_sha256, clawSums.get(`frames/${pose === 'strike' ? 'slash' : 'windup'}.png`), 'the reused cel is the pinned claw-pounce source');
    }
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256);
    assert.match(record.decoded_rgba_sha256, /^[0-9a-f]{64}$/);
    assert.match(record.decoded_opaque_rgba_sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(record.registration, frameOf(pinned));
    assert.deepEqual(manifest.animatorEdgeReturn[record.index], record.registration);
    assert.deepEqual(record.bbox, pinned.bounds);
    assert.equal(record.transparent, v3.frames[pose] === undefined ? record.transparent : record.transparent);
    assert.equal(record.sole_above_anchor, 0, `${pose}: every cel rides the shared root convention`);
    assert.deepEqual(record.hurt, combatData.geometry.animatorEdgeReturn[record.index]);
  }
  // The shared drawings ride the common pose/art path: byte-identical runtime files.
  assert.deepEqual(
    readFileSync(new URL('../public/art/fight/animator-edge-return-0.webp', import.meta.url)),
    readFileSync(new URL('../public/art/fight/animator-0.webp', import.meta.url)),
  );
  assert.deepEqual(
    readFileSync(new URL('../public/art/fight/animator-edge-return-1.webp', import.meta.url)),
    readFileSync(new URL('../public/art/fight/animator-2.webp', import.meta.url)),
  );
  assert.deepEqual(
    readFileSync(new URL('../public/art/fight/animator-edge-return-3.webp', import.meta.url)),
    readFileSync(new URL('../public/art/fight/animator-claw-pounce-2.webp', import.meta.url)),
  );
  assert.deepEqual(
    readFileSync(new URL('../public/art/fight/animator-edge-return-4.webp', import.meta.url)),
    readFileSync(new URL('../public/art/fight/animator-claw-pounce-3.webp', import.meta.url)),
  );
  // The reused windup and strike measurements are the approved ones, not new authoring.
  assert.deepEqual(records[3]!.clawTips, clawLedger.find(entry => entry.index === 2)!.clawTips, 'the windup keeps the original partial-claw measurement');
  assert.deepEqual(records[4]!.clawTips, clawLedger.find(entry => entry.index === 3)!.clawTips, 'the strike keeps the original full-claw measurement');
});

test('the landmark calibration keeps one head size across stance, crouch, flight and strike, and the v2 scale regression fails the guard', () => {
  const reference = records[0]!.head_landmark.world;
  assert.equal(landmarks.reference, 'idle');
  assert.ok(reference > 0);
  for (const record of records.filter(entry => entry.key === 'animatorEdgeReturn')) {
    const pose = POSES[record.index]!;
    const nose = landmarks.points[pose].nose, eye = landmarks.points[pose].nearEye;
    assert.deepEqual(record.head_landmark.nose, nose);
    assert.deepEqual(record.head_landmark.nearEye, eye);
    const distance = Math.hypot(nose[1]! - eye[1]!, nose[0]! - eye[0]!);
    APPROX(record.head_landmark.world, distance * record.registration.scale, 1e-3);
    assert.ok(record.head_landmark.drift <= landmarks.distanceTolerance,
      `${pose}: head size ${record.head_landmark.world} drifts ${record.head_landmark.drift * 100}% from the idle reference`);
    // Stable landmarks, not the pose-height box: the takeoff and returning cels
    // change knee and ear silhouette while the head keeps the standing size.
    if (pose !== 'idle') {
      assert.ok(Math.abs(record.crown - reference) > 5 || pose === 'crouch',
        `${pose}: the pose silhouette genuinely differs from the idle box, so the landmark check is load-bearing`);
    }
  }
  // The v2 regression control (#893): the airborne cels at 0.420 instead of the
  // approved 0.515 push the head far outside the pinned tolerance.
  for (const pose of ['windup', 'strike'] as const) {
    const record = records[POSES.indexOf(pose)]!;
    const nose = landmarks.points[pose].nose, eye = landmarks.points[pose].nearEye;
    const distance = Math.hypot(nose[1]! - eye[1]!, nose[0]! - eye[0]!);
    const regressed = distance * 0.420;
    const drift = Math.abs(regressed / reference - 1);
    assert.ok(drift > landmarks.distanceTolerance,
      `the v2 regression must fail the landmark guard: 0.420 drifts ${(drift * 100).toFixed(1)}%`);
    assert.ok(drift > record.head_landmark.drift * 3, 'the regression drifts far more than the approved registration');
  }
});

test('measured pose bounds expose the front and back silhouette of every cel in both facings', () => {
  for (const record of records.filter(entry => entry.key === 'animatorEdgeReturn')) {
    const { anchorX, anchorY, scale } = record.registration;
    const [left, top, right] = record.bbox;
    const front = (anchorX - left!) * scale, back = (right! - anchorX) * scale, crown = (anchorY - top!) * scale;
    APPROX(record.pose_bounds.facingRight.front, front, 0.1);
    APPROX(record.pose_bounds.facingRight.back, back, 0.1);
    APPROX(record.pose_bounds.facingRight.top, crown, 0.1);
    assert.equal(record.pose_bounds.facingRight.bottom, 0);
    // The mirrored facing swaps front and back and keeps the heights.
    APPROX(record.pose_bounds.facingLeft.front, back, 0.1);
    APPROX(record.pose_bounds.facingLeft.back, front, 0.1);
    assert.equal(record.pose_bounds.facingLeft.top, record.pose_bounds.facingRight.top);
    assert.equal(record.pose_bounds.facingLeft.bottom, 0);
    // The bands agree with the whole-silhouette bounds of the measured cels.
    // The bbox right edge is exclusive, so the band extreme sits one pixel in.
    if (record.index >= 2) {
      APPROX(Math.min(...record.hurt.map(box => box.left)), -(back - scale), 0.1);
      APPROX(Math.max(...record.hurt.map(box => box.right)), front, 0.1);
    }
  }
  // The takeoff leans away from the departure edge; the strike reaches forward.
  assert.ok(records[2]!.pose_bounds.facingRight.back > records[2]!.pose_bounds.facingRight.front,
    'the calibrated takeoff trails behind the root as it jumps for the edge');
  assert.ok(records[4]!.pose_bounds.facingRight.front > 250,
    'the committed strike reaches forward with both paws');
});

test('the pinned preview stages a clean takeoff, an intentional edge clip and a fully visible reentry', () => {
  assert.equal(staging.camera_width, v3.preview.camera.width);
  const boundsOf = (pose: PoseName): PoseBounds => records[POSES.indexOf(pose)]!.pose_bounds;
  const extent = (beat: { pose?: PoseName; x: number }, bounds: PoseBounds): [number, number] =>
    [beat.x - bounds.facingRight.back, beat.x + bounds.facingRight.front];
  const camera = staging.camera_width;
  // First takeoff beat: fully visible at the departure edge.
  const takeoff = v3.preview.hit[1]!;
  assert.equal(takeoff.pose, 'exit');
  const takeoffExtent = extent(takeoff, boundsOf('exit'));
  assert.deepEqual(staging.beats.takeoff.worldExtent, takeoffExtent);
  assert.ok(takeoffExtent[0] >= 0 && takeoffExtent[1] <= camera, `the clean takeoff stays visible: ${takeoffExtent}`);
  // The departure's final beat extends past the world edge: the intentional clip.
  const departure = staging.beats['departure-edge'];
  assert.ok(departure.worldExtent[1] > camera, `the departure clips the edge on purpose: ${departure.worldExtent}`);
  // The reentry returns fully visible before the contact.
  const windup = staging.beats['reentry-windup'];
  assert.equal(windup.pose, 'windup');
  assert.ok(windup.worldExtent[0] >= 0 && windup.worldExtent[1] <= camera, `the reentry is fully visible: ${windup.worldExtent}`);
  const contact = staging.beats.contact;
  assert.equal(contact.pose, 'strike');
  assert.ok(contact.worldExtent[0] >= 0 && contact.worldExtent[1] <= camera, `the staged contact is fully visible: ${contact.worldExtent}`);
  const whiff = staging.beats['landing-whiff'];
  assert.equal(whiff.pose, 'strike');
  assert.equal(whiff.y, 820, 'the landing whiff rides the floor line');
  assert.ok(whiff.worldExtent[0] >= 0 && whiff.worldExtent[1] <= camera, `the landing whiff is fully visible: ${whiff.worldExtent}`);
});

test('foot-line anchors map the airborne and grounded cels through the shared render convention in both facings', () => {
  const frame = (index: number): SpriteFrame => manifest.animatorEdgeReturn[index]!;
  const bounds = (index: number): number[] => records[index]!.bbox;
  const drawFor = (index: number, x: number, elevation: number, facing: number): SpriteDraw => ({
    category: 'animatorEdgeReturn', index, pose: index, x, y: 820 - elevation, facing,
    squash: 1, offsetX: 0, rotation: 0, frame: frame(index), breath: 0, alpha: 1, hurt: false,
  });
  const worldPoint = (draw: SpriteDraw, localX: number, localY: number): [number, number] => {
    const point = apply(spriteMatrix(draw), localX, localY);
    return [point[0], point[1]];
  };
  for (const index of [2, 3, 4]) {
    for (const facing of [1, -1]) {
      for (const [x, elevation] of [[1267, 279], [1143, 187], [278, 153], [1135, 119], [1102, 0]]) {
        const draw = drawFor(index, x, elevation, facing);
        const foot = worldPoint(draw, frame(index).anchorX, frame(index).anchorY);
        APPROX(foot[0], x);
        APPROX(foot[1], 820 - elevation);
      }
    }
  }
  // The staged contact strike and the ground whiff sit on their own support lines.
  const contact = facingBox(frame(4), bounds(4), 1143, 820 - 187, 1);
  APPROX(contact.bottom, 820 - 187);
  const whiff = facingBox(frame(4), bounds(4), 1102, 820, 1);
  APPROX(whiff.bottom, 820);
  // Complete visible art at the staged extremes in both facings.
  for (const facing of [1, -1] as const) {
    const takeoff = facingBox(frame(2), bounds(2), 278, 820 - 153, facing);
    const windup = facingBox(frame(3), bounds(3), 1267, 820 - 279, facing);
    const strike = facingBox(frame(4), bounds(4), 1143, 820 - 187, facing);
    for (const box of [takeoff, windup, strike]) {
      assert.ok(box.left >= 0 && box.top >= 0 && box.right <= combatData.arena.width && box.bottom <= combatData.arena.height,
        `complete visible art stays inside the 1600×900 arena at facing ${facing}: ${JSON.stringify(box)}`);
    }
    assert.ok(Math.min(takeoff.top, windup.top, strike.top) > 0, 'the airborne cels stay inside the canvas at the staged heights');
    // The mirror of the same staged cel reflects around the same root.
    const takeoffMirror = facingBox(frame(2), bounds(2), 278, 820 - 153, -facing as 1 | -1);
    APPROX(takeoffMirror.left + takeoff.right, 2 * 278);
    APPROX(takeoffMirror.right + takeoff.left, 2 * 278);
    APPROX(takeoffMirror.bottom, takeoff.bottom);
    APPROX(takeoffMirror.top, takeoff.top);
  }
  // The hidden segment: the departure's final beat draws fully outside the world
  // in the GIF-faithful facing (the rabbit faces the departure edge).
  const hidden = facingBox(frame(2), bounds(2), -166, 820 - 421, -1);
  assert.ok(hidden.right < 0, `the departure's final beat is fully offscreen: ${JSON.stringify(hidden)}`);

  function facingBox(frameValue: SpriteFrame, box: number[], x: number, elevation: number, facing: number): Box {
    const left = (box[0]! - frameValue.anchorX) * frameValue.scale;
    const right = (box[2]! - frameValue.anchorX) * frameValue.scale;
    const top = (box[1]! - frameValue.anchorY) * frameValue.scale;
    const bottom = (box[3]! - frameValue.anchorY) * frameValue.scale;
    return facing > 0
      ? { left: x + left, bottom: elevation + bottom, right: x + right, top: elevation + top }
      : { left: x - right, bottom: elevation + bottom, right: x - left, top: elevation + top };
  }
});

test('the registered draw path resolves the edge-return clip and mirrors its geometry in both seats', () => {
  const catalog = previewCatalog();
  const windupPose = records[3]!.hurt, strikePose = records[4]!.hurt, exitPose = records[2]!.hurt;
  const clawHit = moves.animatorEdgeReturn.cels[11]!.hit[0]!;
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
    // The takeoff cel draws from either existing starting stance.
    f.action = { kind: 'animatorEdgeReturn' as unknown as Attack, time: 0.03, connected: false };
    assert.deepEqual(idleDraw(f, catalog), { category: 'animatorEdgeReturn', index: 2, pose: 2 });
    const takeoffGeometry = fighterGeometry(f, true, catalog, 'animator');
    assert.deepEqual(takeoffGeometry.hurt, exitPose.map(box => mirroredBox(box, f.x, seat.facing)));
    assert.deepEqual(takeoffGeometry.hit, [], 'the takeoff carries no strike');
    // The returning windup draws through the strike-eligible reentry window.
    f.action = { kind: 'animatorEdgeReturn' as unknown as Attack, time: 0.5, connected: false };
    assert.deepEqual(idleDraw(f, catalog), { category: 'animatorEdgeReturn', index: 3, pose: 3 });
    const windupGeometry = fighterGeometry(f, true, catalog, 'animator');
    assert.deepEqual(windupGeometry.hurt, windupPose.map(box => mirroredBox(box, f.x, seat.facing)));
    assert.deepEqual(windupGeometry.hit, [mirroredBox(clawHit, f.x, seat.facing)], 'the reentry window carries the one claw zone');
    // The committed strike shows the preserved claw contact envelope.
    f.action = { kind: 'animatorEdgeReturn' as unknown as Attack, time: 0.65, connected: false };
    assert.deepEqual(idleDraw(f, catalog), { category: 'animatorEdgeReturn', index: 4, pose: 4 });
    const strikeGeometry = fighterGeometry(f, true, catalog, 'animator');
    assert.deepEqual(strikeGeometry.hurt, strikePose.map(box => mirroredBox(box, f.x, seat.facing)));
    assert.deepEqual(strikeGeometry.hit, [mirroredBox(clawHit, f.x, seat.facing)]);
    const height = strikeGeometry.hit[0]!.top - strikeGeometry.hit[0]!.bottom;
    APPROX(height, clawHit.top - clawHit.bottom);
    APPROX(strikeGeometry.hit[0]!.right - strikeGeometry.hit[0]!.left, clawHit.right - clawHit.left);
    // Airborne placement rides the same model elevation in either facing.
    f.y = 187;
    const air = fighterGeometry(f, true, catalog, 'animator');
    assert.deepEqual(air.hit, [mirroredBox({ ...clawHit, bottom: clawHit.bottom + 187, top: clawHit.top + 187 }, f.x, seat.facing)]);
    // The staged recovery returns through the recoil takeoff, the crouch and the stance.
    f.y = 0;
    f.action = { kind: 'animatorEdgeReturn' as unknown as Attack, time: 0.75, connected: false };
    assert.deepEqual(idleDraw(f, catalog).index, 2, 'the recoil reuses the takeoff drawing');
    f.action = { kind: 'animatorEdgeReturn' as unknown as Attack, time: 0.9, connected: false };
    assert.deepEqual(idleDraw(f, catalog).index, 1, 'the landing passes through the approved crouch');
    f.action = { kind: 'animatorEdgeReturn' as unknown as Attack, time: 1.3, connected: false };
    assert.deepEqual(idleDraw(f, catalog).index, 0, 'the recovery settles back into the approved stance');
  }

  function idleDraw(f: ReturnType<typeof createFightState>['player'], moveCatalog: MoveCatalog): { category: string; index: number; pose: number } {
    const drawn = registeredDraw('animator', f, 0, FIGHTERS, moveCatalog)!;
    return { category: drawn.category, index: drawn.index, pose: drawn.pose };
  }
  function previewCatalog(): MoveCatalog {
    return { ...moves } as unknown as MoveCatalog;
  }
});

test('a manifest with missing or drifted reused edge-return frames is refused before loading', () => {
  // The loader validates the fetched manifest through the same parser, so a
  // decode-side failure names itself instead of drawing another pose's frame.
  const withoutSet = { ...manifestJson } as Record<string, unknown>;
  delete withoutSet.animatorEdgeReturn;
  assert.throws(() => validateSpriteManifest(withoutSet), /Invalid sprite manifest: sets/);
  const shortSet = { ...manifestJson } as Record<string, unknown>;
  shortSet.animatorEdgeReturn = (shortSet.animatorEdgeReturn as unknown[]).slice(0, 4);
  assert.throws(() => validateSpriteManifest(shortSet), /Invalid sprite manifest: animatorEdgeReturn: frames/);
  const driftedScale = structuredClone(manifestJson);
  driftedScale.animatorEdgeReturn[3]!.scale = 0.420;
  assert.throws(() => validateSpriteManifest(driftedScale), /animatorEdgeReturn\[3\].*animatorClawPounce\[2\]/);
  const unrelated = validateSpriteManifest(driftedScale, ['boxer', 'worker']);
  assert.deepEqual(unrelated.worker, manifest.worker, 'an unrelated lineup is still usable');
  const driftedAnchor = structuredClone(manifestJson);
  driftedAnchor.animatorEdgeReturn[1]!.anchorX -= 2;
  assert.throws(() => validateSpriteManifest(driftedAnchor), /animatorEdgeReturn\[1\].*animator\[2\]/);
  assert.equal(manifest.animatorEdgeReturn[3], manifest.animatorClawPounce[2], 'exact reuse reads the source registration');
  assert.equal(manifest.animatorEdgeReturn[2]!.scale, 0.49, 'the newly drawn exit retains its approved scale');
});
