import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANIMATOR_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { ANIMATOR_POSE_REGISTRATION, BASE_CLIP, poseContactBoxes, registeredClip, registeredClipPose, validatePoseRegistration } from '../src/fight/pose-registration.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { animatorClipSets, spriteSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest = validateSpriteManifest(manifestJson);

type LedgerRecord = {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string; rgba_matches_source: boolean; bbox: number[];
  transparent: number; sole_above_anchor: number; crown: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  pose_bounds: { facingRight: { front: number; back: number; top: number; bottom: number }; facingLeft: { front: number; back: number; top: number; bottom: number } };
  head: { skullSpan: number; scale: number; world: number };
  teeth?: { window: number[]; components: number; pixels: number; source_x: number[]; source_y: number[]; forwardMin: number; forwardMax: number; bottom: number; top: number };
  jaw?: { left: number; bottom: number; right: number; top: number };
};

type StagingRecord = {
  key: 'previewStaging'; id: string; source: string; source_revision: string;
  floor: number; shot: number[];
  gif: { game_speed: string; slow: string; frames: number; layout: string; game_speed_sha256: string; slow_sha256: string };
  variants: Array<{ name: string; impact: number; cue: number[]; beats: Array<{ pose: string; x: number; y: number; contact: boolean; ms: number }> }>;
  size_check: {
    canonical: { pose: string; skullSpan: number; scale: number; world: number };
    band: [number, number];
    approved: Record<string, number>;
    negative_control: { factor: number; worlds: number[]; passes: false };
  };
};

const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-hop-bites-v1/runtime-assets.json', import.meta.url), 'utf8')) as (LedgerRecord | StagingRecord)[];
const celRecords = records.filter((record): record is LedgerRecord => record.key !== 'previewStaging');
const staging = records.find(record => (record as StagingRecord).key === 'previewStaging') as StagingRecord;
const sums = new Map(readFileSync(new URL('../../handoff/animator/hop-bites-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
const pinned = JSON.parse(readFileSync(new URL('../../handoff/animator/hop-bites-v1/registration.json', import.meta.url), 'utf8')) as {
  floor: number; shot: number[];
  poses: Record<string, { anchor: number[]; scale: number; skullSpan: number; size: number[] }>;
};

const CHAINS = [
  { kind: 'animatorHopDart', prefix: 'animator-hop-dart', poses: ['crouch', 'dartOpen', 'dartBite', 'tuck'], bitePose: 'dartBite' },
  { kind: 'animatorHopRise', prefix: 'animator-hop-rise', poses: ['crouch', 'riseOpen', 'riseBite', 'tuck'], bitePose: 'riseBite' },
] as const;
const record = (id: string): LedgerRecord => celRecords.find(entry => entry.id === id)!;

test('the two approved hop bites own one four-cel registered set each, and the release wires the runtime', () => {
  assert.equal(RULES_IDENTITY_VERSION, 101, 'the released hop bites move the rules identity past the art slice');
  for (const chain of CHAINS) {
    assert.equal(spriteSets[chain.kind].count, 4);
    assert.equal(animatorClipSets[chain.kind], chain.kind);
    const clip = registeredClip(ANIMATOR_POSE_REGISTRATION, chain.kind);
    assert.equal(clip.set, chain.kind);
    for (const [pose, name] of chain.poses.entries()) {
      const binding = registeredClipPose(ANIMATOR_POSE_REGISTRATION, chain.kind, pose);
      assert.equal(binding.set, chain.kind);
      assert.equal(binding.frame, pose);
      assert.deepEqual(binding.contact, { table: chain.kind, entry: pose });
      assert.deepEqual(poseContactBoxes(binding.contact), combatData.geometry[chain.kind][pose], `${chain.kind} pose ${pose} (${name}) carries its own measured envelope`);
      assert.equal(record(`${chain.prefix}-${name}`).index, pose);
    }
    // The launch pose is the canonical grounded crouch; the recovery is the shared approved tuck.
    assert.deepEqual(manifest[chain.kind][0], manifest.animator[2], `${chain.kind}: the crouch keeps the canonical registration`);
    assert.deepEqual(manifest[chain.kind][3], manifest.animatorEdgeReturn[2], `${chain.kind}: the tuck keeps the edge-return registration`);
    assert.deepEqual(combatData.geometry[chain.kind][0], combatData.geometry.animatorStates['2'], `${chain.kind}: the crouch keeps the canonical envelope`);
    assert.deepEqual(combatData.geometry[chain.kind][3], combatData.geometry.animatorEdgeReturn[2], `${chain.kind}: the tuck keeps the edge-return envelope`);
  }
  // The release (#917) wires the runtime: both bites are catalog attacks the
  // registered Animator grants, with no combo recipe naming either clip.
  const attacks = ATTACK_IDS as readonly string[];
  assert.equal(attacks.includes('animatorHopDart'), true, 'the dart bite joins the catalog');
  assert.equal(attacks.includes('animatorHopRise'), true, 'the rise bite joins the catalog');
  assert.equal((ANIMATOR_ATTACK_IDS as readonly string[]).includes('animatorHopDart'), true);
  assert.equal((ANIMATOR_ATTACK_IDS as readonly string[]).includes('animatorHopRise'), true);
  assert.equal((fighterAttackGrants('animator') as readonly string[]).includes('animatorHopDart'), true);
  assert.equal((fighterAttackGrants('animator') as readonly string[]).includes('animatorHopRise'), true);
  assert.equal((FIGHTERS.descriptor('animator').grants as readonly string[]).includes('animatorHopDart'), true);
  assert.equal((FIGHTERS.descriptor('animator').grants as readonly string[]).includes('animatorHopRise'), true);
  assert.equal(Object.hasOwn(moves as unknown as Record<string, unknown>, 'animatorHopDart'), true, 'the dart bite owns its move catalog entry');
  assert.equal(Object.hasOwn(moves as unknown as Record<string, unknown>, 'animatorHopRise'), true, 'the rise bite owns its move catalog entry');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('animatorHopDart')), false, 'no combo recipe names the dart bite');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('animatorHopRise')), false, 'no combo recipe names the rise bite');
  // The registration itself validates and the base set stays untouched.
  validatePoseRegistration(ANIMATOR_POSE_REGISTRATION);
  assert.equal(registeredClip(ANIMATOR_POSE_REGISTRATION, BASE_CLIP).set, 'animator');
});

test('the eight runtime cels match the pinned handoff, checksums and registration', () => {
  assert.deepEqual(celRecords.map(entry => entry.id), [
    'animator-hop-dart-crouch', 'animator-hop-dart-dartOpen', 'animator-hop-dart-dartBite', 'animator-hop-dart-tuck',
    'animator-hop-rise-crouch', 'animator-hop-rise-riseOpen', 'animator-hop-rise-riseBite', 'animator-hop-rise-tuck',
  ]);
  for (const entry of celRecords) {
    assert.equal(entry.rgba_matches_source, true);
    const pose = pinned.poses[entry.pose === 'crouch' || entry.pose === 'tuck' ? entry.pose : entry.pose]!;
    assert.equal(entry.registration.scale, pose.scale, `${entry.id}: the pinned scale`);
    assert.equal(entry.registration.anchorX, pose.anchor[0], `${entry.id}: the pinned root x`);
    assert.equal(entry.registration.anchorY, pose.anchor[1], `${entry.id}: the pinned support anchor`);
    assert.deepEqual([entry.registration.width, entry.registration.height], pose.size, `${entry.id}: the pinned frame size`);
    assert.deepEqual(entry.head.skullSpan, pose.skullSpan, `${entry.id}: the pinned skull span`);
    assert.deepEqual(manifest[entry.key as 'animatorHopDart'][entry.index], entry.registration, `${entry.id}: the shipped manifest`);
    assert.deepEqual(combatData.geometry[entry.key as 'animatorHopDart'][entry.index], entry.hurt, `${entry.id}: the measured envelopes`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256);
    if (entry.pose === 'crouch') {
      assert.equal(entry.source_revision, '1800ec00e14931162d522e40727aedf7098ddf55');
    } else if (entry.pose === 'tuck') {
      assert.equal(entry.source_revision, '107c0ce19298d29be34944f64faeca3b45511748');
    } else {
      assert.equal(entry.source_revision, 'd33fe3aa025c6743227cf23c35325460c48f26f7');
      const handoffName = entry.source.split('/').at(-1)!;
      assert.equal(entry.source_sha256, sums.get(`frames/${handoffName}`), `${entry.id}: the handoff checksum`);
    }
    const bytes = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256);
    assert.equal(entry.sole_above_anchor, 0, `${entry.id}: the pinned support anchor carries the lowest visible pixel`);
    assert.ok(entry.transparent > 0, `${entry.id}: the airborne cel keeps its transparent background`);
  }
  // The reused cels are the exact approved runtime drawings the base registrations own.
  for (const [id, base] of [['animator-hop-dart-crouch', 'animator-2.webp'], ['animator-hop-dart-tuck', 'animator-edge-return-2.webp']] as const) {
    const entry = record(id);
    const reused = readFileSync(new URL(`../public/art/fight/${base}`, import.meta.url));
    const runtime = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.ok(runtime.equals(reused), `${id} reuses the approved runtime drawing`);
  }
});

test('the head keeps its approved world size without ears or teeth, and an 18% reduction fails the check', () => {
  const canonical = staging.size_check.canonical;
  assert.equal(canonical.pose, 'crouch');
  const band = staging.size_check.band;
  for (const entry of celRecords) {
    const world = entry.head.world;
    assert.equal(world, Math.round(entry.head.skullSpan * entry.registration.scale * 10) / 10, `${entry.id}: the world head width rides the pinned scale`);
    assert.ok(world >= band[0]! && world <= band[1]!, `${entry.id}: head width ${world} inside ${band.join('..')}`);
    assert.equal(staging.size_check.approved[entry.id], world);
  }
  // The canonical crouch itself rides the same band, so the airborne cels match it.
  assert.ok(canonical.world >= band[0]! && canonical.world <= band[1]!);
  for (const chain of CHAINS) {
    const airborne = chain.poses.slice(1, 3).map(name => record(`${chain.prefix}-${name}`));
    for (const entry of airborne) {
      assert.ok(Math.abs(entry.head.world - canonical.world) <= 2.5, `${entry.id}: the airborne head matches the canonical crouch width`);
    }
  }
  // The negative control (#893): an approximately 18% reduction of any airborne source leaves the band.
  const control = staging.size_check.negative_control;
  assert.ok(control.factor > 0.75 && control.factor < 0.85, 'the control shrink is approximately 18%');
  for (const world of control.worlds) {
    assert.ok(world < band[0]!, `the shrunken head width ${world} must fail the band`);
  }
  assert.equal(control.passes, false);
});

test('the jaw contact envelopes ride the correct clip and stay distinct between the two bites', () => {
  for (const chain of CHAINS) {
    const open = record(`${chain.prefix}-${chain.poses[1]}`);
    const bite = record(`${chain.prefix}-${chain.poses[2]}`);
    // Both stages show the enlarged fangs; only the closed jaw owns the mouth envelope.
    for (const entry of [open, bite]) {
      const teeth = entry.teeth!;
      assert.ok(teeth.components >= 4, `${entry.id}: visible fangs`);
      assert.ok(teeth.forwardMax > teeth.forwardMin && teeth.top > teeth.bottom);
      assert.ok(teeth.source_x[0]! >= entry.bbox[0]! && teeth.source_x[1]! <= entry.bbox[2]!, `${entry.id}: the fangs sit inside the silhouette`);
    }
    assert.equal(open.jaw, undefined, `${chain.kind}: the open jaw carries no contact envelope`);
    const jaw = bite.jaw!;
    const teeth = bite.teeth!;
    const round1 = (value: number): number => Math.round(value * 10) / 10;
    assert.deepEqual(jaw, {
      left: round1(teeth.forwardMin),
      bottom: round1(teeth.bottom),
      right: round1(teeth.forwardMax + 8),
      top: round1(teeth.top),
    }, `${chain.kind}: the contact envelope covers the measured fangs and extends 8 world px past the leading tip`);
    // The mirrored facing keeps the same magnitudes with the forward sign flipped.
    const mirror = (box: { left: number; bottom: number; right: number; top: number }) =>
      ({ left: -box.right, bottom: box.bottom, right: -box.left, top: box.top });
    const mirrored = mirror(jaw);
    assert.deepEqual(mirror(mirrored), jaw, `${chain.kind}: the mirrored envelope is the same registration`);
    assert.equal(mirrored.right - mirrored.left, jaw.right - jaw.left);
    assert.ok(mirrored.right < 0 && mirrored.left < mirrored.right, `${chain.kind}: facing away, the whole envelope sits behind the root`);
    // The snap closes past the open jaw of the same clip, along that clip's own arc:
    // the dart bite closes forward, the rise bite closes upward as the muzzle tips up.
    if (chain.kind === 'animatorHopDart') {
      assert.ok(bite.teeth!.forwardMax > open.teeth!.forwardMax, 'the dart snap reaches forward past the open jaw');
    } else {
      assert.ok(bite.teeth!.bottom > open.teeth!.top, 'the rise snap closes above the open jaw');
      assert.ok(bite.teeth!.forwardMax < open.teeth!.forwardMin, 'the rise muzzle tips up instead of reaching forward');
    }
    // The whole silhouette keeps the same magnitudes in both facings.
    assert.equal(bite.pose_bounds.facingLeft.front, bite.pose_bounds.facingRight.back);
    assert.equal(bite.pose_bounds.facingLeft.back, bite.pose_bounds.facingRight.front);
    assert.equal(bite.pose_bounds.facingRight.top, bite.pose_bounds.facingLeft.top);
    assert.equal(bite.pose_bounds.facingRight.bottom, 0);
  }
  // The two contacts are distinct silhouettes: the dart closes far forward at a low crown,
  // the rise closes high with a shorter forward reach.
  const dart = record('animator-hop-dart-dartBite');
  const rise = record('animator-hop-rise-riseBite');
  assert.ok(dart.jaw!.right > dart.jaw!.left && dart.jaw!.top > dart.jaw!.bottom);
  assert.ok(dart.jaw!.right > rise.jaw!.right + 40, 'the dart bite closes clearly further forward than the rise bite');
  assert.ok(rise.jaw!.bottom > dart.jaw!.top, 'the rise bite closes clearly above the dart bite');
  assert.ok(dart.pose_bounds.facingRight.front > rise.pose_bounds.facingRight.front + 40, 'the dart contact leans forward');
  assert.ok(rise.crown > dart.crown + 40, 'the rise contact rides higher');
});

test('the pinned preview schedule stages the exact clip order and the shared recovery tuck', () => {
  assert.equal(staging.source, 'handoff/animator/hop-bites-v1/registration.json');
  assert.equal(staging.source_revision, 'd33fe3aa025c6743227cf23c35325460c48f26f7');
  assert.equal(staging.floor, pinned.floor);
  assert.deepEqual(staging.shot, pinned.shot);
  assert.equal(staging.variants.length, 2);
  const handoffVariants = JSON.parse(readFileSync(new URL('../../handoff/animator/hop-bites-v1/registration.json', import.meta.url), 'utf8')).variants as Array<{ impact: number; timeline: Array<{ pose: string; x: number; y: number; contact: boolean; ms: number }> }>;
  const expected = [
    { prefix: 'animator-hop-dart', name: handoffVariants[0]!, open: 'dartOpen', bite: 'dartBite' },
    { prefix: 'animator-hop-rise', name: handoffVariants[1]!, open: 'riseOpen', bite: 'riseBite' },
  ] as const;
  for (const [index, variant] of staging.variants.entries()) {
    const source = expected[index]!;
    assert.equal(variant.impact, source.name.impact);
    assert.deepEqual(variant.beats, source.name.timeline, 'the staged beats are the pinned choreography');
    // Frame order: the canonical crouch launches, the open jaw rises, the closed jaw is the one
    // contact beat, the shared tuck recovers, and the clip lands back in the crouch.
    const poses = variant.beats.map(beat => beat.pose);
    assert.equal(poses[0], 'crouch', 'the clip begins from the canonical grounded crouch');
    assert.equal(poses[1], source.open, 'the open jaw follows the launch');
    assert.equal(poses[variant.impact], source.bite, 'the closed jaw is the contact beat');
    assert.equal(variant.beats[variant.impact]!.contact, true, 'only the contact beat is marked contact');
    assert.equal(variant.beats.filter(beat => beat.contact).length, 1, 'one contact beat per clip');
    assert.ok(poses.includes('tuck'), 'the recovery rides the shared approved tuck');
    assert.equal(poses.at(-1), 'crouch', 'the clip lands back in the crouch');
    // The exported cels resolve every staged pose of this variant.
    for (const beat of variant.beats) {
      const poseIndex = source.name.timeline.findIndex(entry => entry.pose === beat.pose);
      assert.ok(poseIndex >= 0, `${beat.pose} is one of the exported cels`);
      const chain = CHAINS[index]!;
      const record_ = record(`${chain.prefix}-${beat.pose}`);
      assert.ok(record_, `${chain.kind}: the staged pose ${beat.pose} has a registered cel`);
    }
  }
  // The two pinned GIFs are the fixed-scale comparison of exactly this schedule.
  assert.equal(staging.gif.frames, 13);
  assert.equal(staging.gif.layout, 'variant A left, variant B right');
  assert.equal(staging.gif.game_speed_sha256, sums.get('hop-bites.gif'));
  assert.equal(staging.gif.slow_sha256, sums.get('hop-bites-slow.gif'));
  for (const gif of [staging.gif.game_speed, staging.gif.slow]) {
    const bytes = readFileSync(new URL(`../../${gif}`, import.meta.url));
    assert.equal(bytes.subarray(0, 3).toString('latin1'), 'GIF');
  }
  // The GIF block structure itself: 13 frames at the pinned comparison size, whose
  // per-frame delays are the pinned holds in 10 ms units, and whose frame data the
  // slow encoding reuses byte-identically at four times the delays.
  const gameSpeed = parseGifBlocks(readFileSync(new URL(`../../${staging.gif.game_speed}`, import.meta.url)));
  const slow = parseGifBlocks(readFileSync(new URL(`../../${staging.gif.slow}`, import.meta.url)));
  assert.deepEqual(gameSpeed.screen, [1040, 427]);
  assert.deepEqual(slow.screen, [1040, 427]);
  assert.equal(gameSpeed.images.length, staging.variants[0]!.beats.length, 'one frame per pinned beat');
  assert.equal(slow.images.length, gameSpeed.images.length);
  const holds = staging.variants[0]!.beats.map(beat => beat.ms);
  assert.deepEqual(gameSpeed.delays, holds.map(ms => Math.round(ms / 10)), 'the game-speed delays are the pinned holds');
  assert.deepEqual(slow.delays, holds.map(ms => Math.round(ms / 10) * 4), 'the slow delays are the pinned holds at four times length');
  for (const [index, image] of gameSpeed.images.entries()) {
    assert.deepEqual(image, slow.images[index], `frame ${index}: the slow encoding reuses the same frame data`);
  }
});

/** The block structure of one GIF: logical screen and, per image block, the packed LZW data. */
function parseGifBlocks(bytes: Buffer): { screen: [number, number]; images: number[][]; delays: number[] } {
  assert.equal(bytes.subarray(0, 6).toString('latin1').startsWith('GIF8'), true, 'a GIF signature');
  const screen = [bytes.readUInt16LE(6), bytes.readUInt16LE(8)] as [number, number];
  const globalColorTable = (bytes[10]! & 0x80) !== 0 ? 3 * 2 ** ((bytes[10]! & 7) + 1) : 0;
  let position = 13 + globalColorTable;
  const images: number[][] = [];
  const delays: number[] = [];
  while (position < bytes.length) {
    const block = bytes[position++]!;
    if (block === 0x3b) break;
    if (block === 0x21) {
      const label = bytes[position++]!;
      if (label === 0xf9) {
        const size = bytes[position++]!;
        delays.push(bytes.readUInt16LE(position + 1));
        position += size;
      }
      while (true) {
        const size = bytes[position++]!;
        position += size;
        if (size === 0) break;
      }
    } else if (block === 0x2c) {
      const left = bytes.readUInt16LE(position);
      const top = bytes.readUInt16LE(position + 2);
      const width = bytes.readUInt16LE(position + 4);
      const height = bytes.readUInt16LE(position + 6);
      const flags = bytes[position + 8]!;
      position += 9;
      if ((flags & 0x80) !== 0) position += 3 * 2 ** ((flags & 7) + 1);
      position += 1; // the LZW minimum code size
      const data: number[] = [];
      while (true) {
        const size = bytes[position++]!;
        for (let index = 0; index < size; index++) data.push(bytes[position + index]!);
        position += size;
        if (size === 0) break;
      }
      images.push([left, top, width, height, ...data.slice(0, 16), data.length]);
    } else {
      assert.fail(`unexpected GIF block 0x${block.toString(16)}`);
    }
  }
  return { screen, images, delays };
}
