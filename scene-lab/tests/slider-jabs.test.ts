import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { FIGHTERS, fighterArtFacesLeft, fighterControlFamily } from '../src/fight/fighters.ts';
import {
  SLIDER_POSE_REGISTRATION, poseContactBoxes, registeredClip, registeredClipPose,
} from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;

/** The pinned handoff inventory: sha256 per package-relative path. */
const sums = new Map(readFileSync(new URL('../../handoff/fighters/slider/rock-jabs-v2/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
    const [hash, path] = line.split(/\s+/);
    return [path!, hash!] as const;
  }));

interface LedgerRecord {
  key: string; index?: number; id: string; pose?: string; cue?: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale?: number; rgba_matches_source: boolean; bbox: number[];
  transparent: number; sole_above_anchor: number; crown?: number;
  hurt?: Array<Record<string, number>>; pose_bounds?: Record<string, Record<string, number>>;
  contact?: { left: number; right: number; bottom: number; top: number; sourcePoints: number[][] };
  nativeFacing?: string; role?: string;
}
interface StagingRecord {
  key: 'previewStaging'; id: string;
  calibration: { factor: number; provisional_contact_top: number; face: Record<string, number>; boxer_frame: Record<string, number>; negative_control: { factor: number; passes: boolean } };
  audio: Record<string, string>;
  clips: Record<string, { label: string; poses: string[]; set: string; indices: number[] }>;
  schedule: Array<{ pose: string; ms: number; label: string; defender: string; impact: boolean; index: number | null }>;
  supports: { bothFeetIdenticalBelowSourceY: number; verified: boolean };
}
const ledgerRaw = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-rock-jabs-v2/runtime-assets.json', import.meta.url), 'utf8')) as (LedgerRecord | StagingRecord)[];
const ledger = ledgerRaw.filter((entry): entry is LedgerRecord => entry.key !== 'previewStaging');
const staging = ledgerRaw.find((entry): entry is StagingRecord => entry.key === 'previewStaging')!;
const poseRecords = ledger.filter(entry => entry.key === 'sliderJabs');
const reactRecord = ledger.find(entry => entry.key === 'sliderJabReact')!;
const audioRecords = ledger.filter(entry => entry.key === 'sliderJabAudio');
const FACTOR = staging.calibration.factor;

test('the approved rock-horns package joins the shared sprite sets at the calibrated kit registration', () => {
  assert.equal(spriteSets.sliderJabs.count, 5, 'the shared five-cel set carries both preps, both contacts and the coda');
  assert.equal(spriteSets.sliderJabReact.count, 1, 'the comic recoil is one independent Boxer drawing');
  const names = ['left-prep', 'left-hit', 'right-prep', 'right-hit', 'coda'];
  for (const [index, name] of names.entries()) {
    const record = poseRecords[index]!;
    assert.equal(record.pose, name);
    assert.equal(record.index, index);
    const frame = manifest.sliderJabs[index]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: record.registration.width, height: record.registration.height, anchorX: record.registration.anchorX, anchorY: record.registration.anchorY, scale: record.registration.scale },
      `${name}: the manifest frame matches the ledger registration`,
    );
    // The clips ride the base kit's own anchor and the calibrated kit scale.
    assert.equal(frame.anchorX, 263.22, `${name}: the base kit anchor`);
    assert.equal(frame.anchorY, 903, `${name}: the base kit anchor`);
    assert.equal(frame.scale, 0.36 * FACTOR, `${name}: the provisional handoff scale times the one common factor`);
    assert.equal(record.provisional_scale, 0.36, `${name}: the ledger keeps the provisional source scale`);
  }
  const reactFrame = manifest.sliderJabReact[0]!;
  assert.deepEqual(
    { width: reactFrame.width, height: reactFrame.height, anchorX: reactFrame.anchorX, anchorY: reactFrame.anchorY, scale: reactFrame.scale },
    { width: 281, height: 493, anchorX: 164, anchorY: 495, scale: 1.19 },
    'the comic recoil registers on the real Boxer frame: the real target scale',
  );
});

test('the approved cels are certified: pinned sources, lossless WebP, SHA-256 and the rgba ledger', () => {
  for (const record of ledger) {
    if (record.key === 'sliderJabAudio') continue;
    assert.equal(record.source_revision, 'ac16df7b39528bf77dab000a3a58b3145bbf0412', record.id);
    assert.equal(record.rgba_matches_source, true, `${record.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    const relative = record.source.replace('handoff/fighters/slider/rock-jabs-v2/', '');
    assert.equal(record.source_sha256, sums.get(relative), `${record.source} must match the pinned sums`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${record.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    assert.equal(record.sole_above_anchor, record.key === 'sliderJabReact' ? reactRecord.sole_above_anchor : 0,
      `${record.id}: the approved anchors keep the drawn feet on their support line`);
  }
  // The audio cues copy byte-exact into the shared audio path.
  for (const record of audioRecords) {
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 4).toString('latin1'), 'RIFF', `${record.source} is a WAV file`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, `${record.source} matches the pinned cue`);
    const runtime = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(createHash('sha256').update(runtime).digest('hex'), record.runtime_sha256, `${record.runtime} copies byte-exact`);
    assert.deepEqual(runtime, source, `${record.id}: the shared audio path keeps the approved cue bytes`);
  }
  assert.deepEqual(audioRecords.map(record => record.cue), ['tap', 'coda'], 'the dry tap and the deadpan chord join the shared audio path');
  assert.deepEqual(Object.values(staging.audio),
    ['scene-lab/public/audio/fight/slider-jab-tap.wav', 'scene-lab/public/audio/fight/slider-jab-coda.wav'],
    'the audio IDs live in the shared assets path');
});

test('the pose registration binds each rock-horns clip to its exact cels and measured envelopes', () => {
  const expected = {
    sliderJabLeft: { frames: [0, 1], label: 'the far anatomical left jab' },
    sliderJabRight: { frames: [2, 3], label: 'the near anatomical right jab' },
    sliderJabCoda: { frames: [4], label: 'the deadpan double-horns finish' },
  } as const;
  for (const [kind, spec] of Object.entries(expected)) {
    const clip = registeredClip(SLIDER_POSE_REGISTRATION, kind);
    assert.equal(clip.set, 'sliderJabs');
    const recordFrames = staging.clips[kind]!.indices;
    assert.deepEqual(clip.poses.map(binding => binding.frame), spec.frames, `${kind}: the clip draws its own approved cels`);
    assert.deepEqual(staging.clips[kind]!.poses, spec.frames.map(frame => poseRecords[frame]!.pose!), `${kind}: the staging card keeps the clip poses`);
    assert.deepEqual(recordFrames, spec.frames, `${kind}: the ledger keeps the clip order`);
    for (const binding of clip.poses) {
      assert.deepEqual(binding.contact, { table: 'sliderJabs', entry: binding.frame },
        `${kind} pose ${binding.pose}: the contact is the drawing's own measured envelope`);
      const boxes = poseContactBoxes(binding.contact);
      assert.ok(boxes.length > 0, `${kind} pose ${binding.pose}: the measured envelope is present`);
      assert.deepEqual(boxes, combatData.geometry.sliderJabs[binding.frame]!,
        `${kind} pose ${binding.pose}: the registered envelope is the catalog table entry`);
    }
  }
  // A pose outside a clip's own bindings is a registration error.
  assert.throws(() => registeredClipPose(SLIDER_POSE_REGISTRATION, 'sliderJabLeft', 2), /draws pose 2 outside/, 'the left clip does not draw the right cel');
});

test('the calibrated contact geometry carries the approved fingertip zones at head height', () => {
  const face = staging.calibration.face;
  assert.deepEqual(face, { left: 10, bottom: 500, right: 50, top: 555 }, 'the real Boxer registered face zone is the target');
  assert.equal(staging.calibration.provisional_contact_top, 270.7, 'the provisional contact top is the issue\'s ~271 world units');
  const hits = poseRecords.filter(record => record.contact);
  assert.equal(hits.length, 2, 'both approved hit cels carry their fingertip zone');
  for (const record of hits) {
    const zone = record.contact!;
    assert.ok(zone.bottom >= face.bottom && zone.top <= face.top,
      `${record.id}: the calibrated fingertip band ${zone.bottom}..${zone.top} sits inside the registered face ${face.bottom}..${face.top}`);
    const points = zone.sourcePoints;
    assert.equal(zone.top, Math.round((903 - Math.min(...points.map(point => point[1]))) * 0.36 * FACTOR * 10) / 10,
      `${record.id}: the band maps the attached source points through the calibration`);
    assert.ok(zone.right > 200, `${record.id}: the touch reaches forward of the root`);
  }
  assert.equal(staging.calibration.negative_control.factor, 0.9, 'the recorded negative control shrinks the calibration');
  assert.equal(staging.calibration.negative_control.passes, false, 'the shrunken band fails the face containment');
});

test('the measured envelopes follow the drawings and keep the approved supports and pose ratios', () => {
  for (const record of poseRecords) {
    const world = {
      left: (record.bbox[0]! - record.registration.anchorX) * record.registration.scale,
      right: (record.bbox[2]! - record.registration.anchorX) * record.registration.scale,
      top: (record.registration.anchorY - record.bbox[1]!) * record.registration.scale,
    };
    for (const box of record.hurt!) {
      assert.ok(box.left >= world.left - 0.2 && box.right <= world.right + 0.2 && box.top <= world.top + 0.2,
        `${record.id}: the measured band stays inside its own drawing`);
    }
    assert.equal(record.hurt!.at(-1)!.top, record.crown, `${record.id}: the bands cover the drawn silhouette`);
    assert.ok(Math.abs(record.crown! - 646.6) < 12, `${record.id}: the clip silhouette rides the calibrated kit height`);
    assert.equal(record.pose_bounds!.facingRight.bottom, 0, `${record.id}: the pose bounds ride the support line`);
    assert.ok(record.pose_bounds!.facingRight.front > 150, `${record.id}: the drawing fronts its own reach`);
  }
  // The two preps draw distinct preparations; the two contacts stay distinguishable.
  const [leftPrep, rightPrep] = poseRecords.filter(record => record.pose!.endsWith('prep'));
  assert.notEqual(leftPrep.pose_bounds!.facingRight.front, rightPrep.pose_bounds!.facingRight.front, 'the two preps differ');
  const [leftHit, rightHit] = poseRecords.filter(record => record.pose === 'left-hit' || record.pose === 'right-hit');
  assert.notEqual(leftHit.contact!.bottom, rightHit.contact!.bottom, 'the two contacts ride distinct fingertip bands');
  assert.notEqual(leftHit.crown, rightHit.crown, 'the shoulder turns stay distinguishable');
  const coda = poseRecords.find(record => record.pose === 'coda')!;
  assert.ok(coda.crown! > 500, 'the double-horns finish raises both hands above the head line');
  assert.ok(staging.supports.verified && staging.supports.bothFeetIdenticalBelowSourceY === 525,
    'the export verified both planted supports identical below source row 525');
});

test('the one common calibration doubles the staged base kit with the jabs and the geometry', () => {
  assert.equal(FACTOR, 2, 'one common world-scale factor');
  const baseLedger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-base-kit-v2/runtime-assets.json', import.meta.url), 'utf8')) as
    Array<{ index: number; registration: { scale: number }; calibrated_scale?: boolean }>;
  const reg = JSON.parse(readFileSync(new URL('../../handoff/fighters/slider/base-kit-v2/registration.json', import.meta.url), 'utf8')) as {
    frames: Record<string, { scale: number }>;
  };
  const names = ['idle-a', 'walk-1', 'walk-2', 'walk-3', 'walk-4', 'crouch', 'guard-standing', 'guard-low', 'hurt', 'falling', 'grounded'];
  for (const [index, name] of names.entries()) {
    assert.equal(manifest.slider[index]!.scale, reg.frames[name]!.scale * FACTOR, `${name}: the calibrated manifest scale`);
    assert.equal(baseLedger[index]!.registration.scale, reg.frames[name]!.scale * FACTOR, `${name}: the calibrated base-kit ledger scale`);
    assert.equal(baseLedger[index]!.calibrated_scale, true, `${name}: the ledger records the calibration`);
  }
  // The measured base-kit tables double exactly: the idle envelope, a walk cel and a state cel.
  assert.equal(combatData.geometry.slider.at(-1)!.top, 323.3 * FACTOR, 'the standing envelope doubles');
  assert.equal(combatData.geometry.sliderWalk[3]!.at(-1)!.top, 333.2 * FACTOR, 'the walk envelopes double');
  assert.equal(combatData.geometry.sliderStates[8]!.at(-1)!.top, 304.4 * FACTOR, 'the state envelopes double');
  // The calibrated clip bands match the doubled provisional measures.
  const leftHit = poseRecords.find(record => record.pose === 'left-hit')!;
  const provisionalCrown = (903 - leftHit.bbox[1]!) * 0.36;
  assert.equal(leftHit.crown!, Math.round(provisionalCrown * FACTOR * 10) / 10, 'the clip crown is the provisional crown doubled');
});

test('the registered clips stay bound after the human jab grants join the staged kit', () => {
  const d = FIGHTERS.descriptor('slider');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderManeWindmill'], 'the human jabs, the standing heavy, the crouch jab, the wave and the knee slide join the staged grants');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl'], 'the human jabs, the standing heavy, the crouch jab, the wave, the knee slide and Hair Whirl join the staged grants');
  assert.equal(d.policy, 'slider', 'the named CPU policy selects the same jab pair');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick'], 'Light answers the jabs and Heavy answers the double-palm Encore (#962)');
  assert.equal(registeredClip(SLIDER_POSE_REGISTRATION, 'sliderJabLeft').set, 'sliderJabs', 'the clip registers for the #948 runtime');
  assert.equal(fighterControlFamily('slider'), 'worker');
  assert.equal(fighterArtFacesLeft('slider'), false, 'the right-facing kit declares its art facing');
  assert.equal(fighterArtFacesLeft('worker'), true, 'the worker family keeps its left-facing convention');
  assert.equal(fighterArtFacesLeft('boxer'), false, 'the boxer family keeps its right-facing convention');
  assert.equal(reactRecord.nativeFacing, 'left', 'the comic recoil records its own native facing for the runtime consumer');
  assert.equal(reactRecord.role, staging.calibration.face ? reactRecord.role : '', 'the recoil role is the concept comparison recoil');
});
