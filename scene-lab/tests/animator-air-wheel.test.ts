import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANIMATOR_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { registeredDraw } from '../src/fight/boxer-animation.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { celAt, moves, poseLimit, strikeAt } from '../src/fight/moves.ts';
import { ANIMATOR_POSE_REGISTRATION, registeredClipPose } from '../src/fight/pose-registration.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import type { Box } from '../src/fight/moves.ts';
import type { Fighter } from '../src/fight/model.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest = validateSpriteManifest(manifestJson);
const GROUND = combatData.arena.ground;

test('the approved Air Wheel owns one six-cel production clip with two measured strikes and the routed grant', () => {
  assert.ok(ATTACK_IDS.includes('animatorAirWheel'));
  assert.ok(ANIMATOR_ATTACK_IDS.includes('animatorAirWheel'));
  const m = moves.animatorAirWheel;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.07, 0], ['windup', 0.08, 0],
    ['active', 0.15, 1],
    ['settle', 0.08, 2],
    ['active', 0.12, 3],
    ['recovery', 0.08, 4], ['recovery', 0.07, 0], ['recovery', 0.18, 5],
  ], 'spring -> near-kick -> exchange -> far-kick -> retraction -> folded descent -> landing');
  assert.ok(Math.abs(m.windup - 0.15) < 1e-9);
  assert.ok(Math.abs(m.active - 0.35) < 1e-9);
  assert.ok(Math.abs(m.recovery - 0.33) < 1e-9);
  // Provisional production tuning.
  assert.equal(m.damage, 12);
  assert.equal(m.level, 'mid');
  assert.equal(m.push, 60);
  assert.equal(m.hitstun, 0.4);
  assert.deepEqual(m.stop, [0.05, 0.075]);
  assert.equal(m.reaction, 'heavy');
  assert.equal(m.lift, 0, 'the air wheel is not a launcher');
  assert.deepEqual(m.hop, { distance: 420, height: 245 }, 'one bounded forward hop around the approved arc');
  assert.deepEqual(m.strikes, [{}, { damage: 14, level: 'high', push: 90, hitstun: 0.45, stop: [0.06, 0.085] }],
    'two active cels resolve as two strikes; the far boot rides higher and harder');
  assert.equal(m.range, 242.5 + 65, 'reach follows the measured near-boot toe');
  assert.equal(poseLimit('animatorAirWheel'), 5, 'the clip owns its separate six-cel set');
  for (const cel of m.cels) {
    assert.deepEqual(cel.hurt, combatData.geometry.animatorAirWheel[cel.pose], 'every cel hurt envelope follows its own pose');
    assert.equal(cel.hit.length, cel.phase === 'active' ? 1 : 0, 'only the two kick cels carry strike zones');
  }
  assert.ok(FIGHTERS.descriptor('animator').grants.includes('animatorAirWheel'), 'the registered Animator owns the Air Wheel');
  assert.deepEqual(fighterAttackGrants('animator'), [
      'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise',
  ]);
  assert.deepEqual(meleeRoute('animatorAirWheel'), { stance: 'standing', entry: 'standalone', transition: 'hold' },
    'the Air Wheel is a grounded standing standalone route');
  assert.equal(combatData.commands.combo.recipes.some(recipe => recipe.moves.includes('animatorAirWheel')), false, 'no combo recipe names the air wheel');
  assert.equal(strikeAt('animatorAirWheel', 0.2), 0, 'the first strike is the extended near leg');
  assert.equal(strikeAt('animatorAirWheel', 0.45), 1, 'the second strike is the far boot');
  assert.equal(strikeAt('animatorAirWheel', 0.34), -1, 'the exchange cel between the kicks strikes nothing');
  assert.equal(strikeAt('animatorAirWheel', 0.7), -1, 'the landing drawing strikes nothing');
});

test('the six runtime cels match the pinned handoff sources, checksums, converted registration and lossless ledger', () => {
  type LedgerRecord = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; rgba_matches_source: boolean; bbox: number[];
    anchor_source: string; pinned_pelvis_anchor: number[]; sole_above_anchor: number;
    registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
    hit?: { left: number; bottom: number; right: number; top: number };
    landing_floor_contacts?: { limbs_px: Record<string, number>; deepest_px: number; boot_rest_world_px: number };
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-air-wheel-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
  const sums = new Map(readFileSync(new URL('../../handoff/animator/air-wheel-v1/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
  const registration = JSON.parse(readFileSync(new URL('../../handoff/animator/air-wheel-v1/registration.json', import.meta.url), 'utf8')) as {
    groundY: number;
    sprites: Record<string, { anchor: number[]; scale: number; bounds: number[]; sha256: string }>;
    preview: { frameSchedule: Array<{ pose: string; x: number; y: number; air: boolean }> };
  };
  assert.deepEqual(records.map(record => record.index), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(records.map(record => record.id), [
    'animator-air-wheel-spring', 'animator-air-wheel-near-kick', 'animator-air-wheel-rising-far',
    'animator-air-wheel-far-kick', 'animator-air-wheel-return-near', 'animator-air-wheel-landing',
  ]);
  for (const record of records) {
    const name = record.id.replace('animator-air-wheel-', '');
    const pinned = registration.sprites[name]!;
    assert.equal(record.key, 'animatorAirWheel');
    assert.equal(record.source_revision, 'aa8ebc696321ac8eb7361bf6d8bc188cd8d4a0ad');
    assert.equal(record.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256);
    assert.equal(record.source_sha256, pinned.sha256, `${name}: the pinned cel`);
    assert.equal(record.source_sha256, sums.get(`frames/${name}.png`), `${name}: the handoff checksum`);
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256);
    assert.deepEqual(manifest.animatorAirWheel[record.index], record.registration);
    assert.deepEqual(record.bbox, pinned.bounds, `${name}: the registered alpha bounds`);
    assert.equal(record.registration.scale, pinned.scale, `${name}: the pinned scale`);
    assert.equal(record.registration.anchorX, pinned.anchor[0], `${name}: the pinned pelvis x`);
    if (name === 'landing') {
      assert.equal(record.registration.anchorY, pinned.anchor[1], 'the landing keeps its pinned floor anchor');
      assert.equal(record.sole_above_anchor, -0.765, 'the floor anchor sits one source pixel above the extreme silhouette pixel');
    } else {
      assert.equal(record.registration.anchorY, pinned.bounds[3], `${name}: the anchor sits on the cel support line`);
      assert.equal(record.sole_above_anchor, 0, `${name}: the support line carries the root`);
    }
    assert.deepEqual(combatData.geometry.animatorAirWheel[record.index], record.hurt);
  }
  const near = records[1]!, far = records[3]!;

  // The first strike rides the extended patched near leg and clears the tucked far boot.
  assert.deepEqual(near.hit, { left: 58.9, bottom: 29.8, right: 242.5, top: 147.6 });
  assert.deepEqual(moves.animatorAirWheel.cels[2]!.hit, [near.hit]);
  // The second strike rides the higher far boot and clears the folded near leg.
  assert.deepEqual(far.hit, { left: 78, bottom: 144.6, right: 234.1, top: 278.5 });
  assert.deepEqual(moves.animatorAirWheel.cels[4]!.hit, [far.hit]);
  assert.ok(far.hit!.bottom > 130 && far.hit!.top > 260, 'the far boot zone rides high');
  assert.ok(near.hit!.left > 40 && near.hit!.right > 230, 'the near-leg zone reaches far forward');
  // Both zones stay inside their cel's own measured silhouette.
  const inside = (zone: Box, bands: Array<{ left: number; right: number; bottom: number; top: number }>): boolean =>
    zone.right <= Math.max(...bands.map(band => band.right)) + 1e-9 &&
    zone.top <= Math.max(...bands.map(band => band.top)) + 1e-9;
  assert.ok(inside(near.hit!, near.hurt), 'the near-leg zone follows its own silhouette');
  assert.ok(inside(far.hit!, far.hurt), 'the far-boot zone follows its own silhouette');

  // The four-point landing inspection: the second mitten is the deepest floor
  // contact and sits on the pinned anchor line; the folded boots rest above it
  // exactly as drawn.
  const landing = records[5]!;
  const contacts = landing.landing_floor_contacts!;
  assert.deepEqual(contacts.limbs_px, { frontMitten: 447, rearMitten: 463, frontBoot: 447, rearBoot: 450 });
  assert.equal(contacts.deepest_px, landing.bbox[3], 'the deepest contact is the support line');
  assert.equal(contacts.boot_rest_world_px, 11.5, 'the folded boots rest ~12 world px above the mitten contact');
});

test('the converted registration reads the pinned preview staging as one leap arc from takeoff to the landing', () => {
  type ArcRecord = { id: string; pinned_pelvis_anchor: number[]; bbox: number[]; registration: { scale: number; anchorY: number } };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-air-wheel-v1/runtime-assets.json', import.meta.url), 'utf8')) as ArcRecord[];
  const registration = JSON.parse(readFileSync(new URL('../../handoff/animator/air-wheel-v1/registration.json', import.meta.url), 'utf8')) as {
    groundY: number;
    preview: { frameSchedule: Array<{ pose: string; y: number; air: boolean }> };
  };
  const soleOffsets = new Map(records.filter(record => record.id !== 'animator-air-wheel-landing')
    .map(record => [record.id.replace('animator-air-wheel-', ''), (record.bbox[3] - record.pinned_pelvis_anchor[1]) * record.registration.scale]));
  const heights = registration.preview.frameSchedule.map(entry => {
    if (!entry.air) return registration.groundY - entry.y;
    return Math.round(((registration.groundY - entry.y) - soleOffsets.get(entry.pose)!) * 10) / 10;
  });
  const flight = heights.filter((height, index) => registration.preview.frameSchedule[index]!.air);
  assert.equal(heights[0], 0, 'the staged entry pose is grounded');
  assert.equal(heights.at(-1), 0, 'the staged recovery is grounded');
  assert.deepEqual(flight, [80.1, 191.1, 240.5, 245.5, 214.6, 159.8, 131.2, 72.1],
    'the root arc: takeoff -> apex between the kicks -> descent -> floor');
  assert.ok(flight.every(height => height > 0), 'the flight root never dips below the floor');
  assert.ok(flight[3]! > flight[0]! && flight.at(-1)! < flight[0]!, 'the leap rises then descends');
});

test('the shared resolver draws the registered clip through the same pose registration in both facings', () => {
  const action = (time: number): Partial<Fighter> => ({
    action: { kind: 'animatorAirWheel', time, connected: false },
    hp: 100, stun: 0, hurt: 0, y: 0, crouch: false, blocking: false, reaction: null, walk: null,
  } as Partial<Fighter>);
  for (const time of [0.03, 0.22, 0.34, 0.45, 0.55, 0.7]) {
    const { cel } = celAt('animatorAirWheel', time);
    // The resolver itself is facing-independent; the renderer mirrors the same
    // resolved drawing. Both seats therefore resolve the identical source.
    for (const facing of [1, -1] as const) {
      const fighter = { ...action(time), facing } as Fighter;
      const drawn = registeredDraw('animator', fighter, 0, FIGHTERS);
      assert.ok(drawn, `t=${time}: the air wheel resolves through the registration`);
      assert.equal(drawn.pose, cel.pose, `t=${time}: the drawing follows the clip schedule`);
      assert.equal(drawn.category, 'animatorAirWheel');
      assert.deepEqual(drawn.hurt, combatData.geometry.animatorAirWheel[cel.pose]);
      assert.deepEqual(drawn.hit, strikeAt('animatorAirWheel', time) >= 0 ? cel.hit : []);
    }
  }
  for (const pose of [0, 1, 2, 3, 4, 5]) {
    const binding = registeredClipPose(ANIMATOR_POSE_REGISTRATION, 'animatorAirWheel', pose);
    assert.equal(binding.set, 'animatorAirWheel');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'animatorAirWheel', entry: pose });
  }
  // The reused approved idle and crouch keep their registered base bindings.
  for (const pose of [0, 2]) {
    const binding = ANIMATOR_POSE_REGISTRATION.base.find(entry => entry.pose === pose)!;
    assert.equal(binding.set, 'animator');
    assert.deepEqual(manifest.animator[binding.frame],
      { width: pose === 0 ? 1024 : 1536, height: pose === 0 ? 1536 : 1024, anchorX: pose === 0 ? 504.5 : 785, anchorY: pose === 0 ? 1516 : 1005, scale: pose === 0 ? 0.414 : 0.422 });
  }
  assert.ok(GROUND > 0);
});

test('the clip end resolves inside the six registered cels', () => {
  const { cel } = celAt('animatorAirWheel', 0.83);
  assert.equal(cel.pose, 5, 'the final landing cel closes the clip');
  const fighter = {
    action: { kind: 'animatorAirWheel', time: 0.83, connected: false },
    hp: 100, stun: 0, hurt: 0, y: 0, crouch: false, blocking: false, reaction: null, walk: null, facing: 1,
  } as unknown as Fighter;
  const drawn = registeredDraw('animator', fighter, 0, FIGHTERS);
  assert.ok(drawn);
  assert.equal(drawn.pose, 5);
});
