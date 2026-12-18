import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANIMATOR_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { registeredDraw } from '../src/fight/boxer-animation.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { celAt, moves, poseLimit } from '../src/fight/moves.ts';
import { ANIMATOR_POSE_REGISTRATION, registeredClipPose } from '../src/fight/pose-registration.ts';
import { animatorClipSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import type { Fighter } from '../src/fight/model.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest = validateSpriteManifest(manifestJson);
const GROUND = combatData.arena.ground;

test('the approved brick toss owns one six-cel art slice with the independent brick and no production wiring', () => {
  assert.ok(ATTACK_IDS.includes('animatorBrickPocket'));
  assert.ok(ANIMATOR_ATTACK_IDS.includes('animatorBrickPocket'));
  const m = moves.animatorBrickPocket;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', 0.12, 0], ['windup', 0.14, 1], ['windup', 0.13, 2], ['windup', 0.16, 3],
    ['active', 0.17, 4], ['settle', 0.2, 5], ['recovery', 0.26, 0],
  ], 'covered pocket -> search -> one-brick reveal -> windup -> empty release -> settle -> stance');
  assert.ok(Math.abs(m.windup - 0.55) < 1e-9);
  assert.ok(Math.abs(m.active - 0.17) < 1e-9);
  assert.ok(Math.abs(m.recovery - 0.46) < 1e-9, 'settle and the stance return share the recovery window');
  // Released tuning (#891): the projectile owns the contact outcome, and the
  // move carries the impact's own damage-adjacent values the brick apply reads.
  assert.equal(m.damage, 12);
  assert.equal(m.level, 'high');
  assert.equal(m.push, 45);
  assert.equal(m.hitstun, 0.3);
  assert.deepEqual(m.stop, [0.04, 0.085]);
  assert.equal(m.reaction, 'light');
  assert.equal(m.lift, 0);
  assert.equal(m.strikes, undefined, 'a ranged throw resolves no melee strike');
  assert.equal(poseLimit('animatorBrickPocket'), 5, 'the clip owns its separate six-cel set');
  for (const cel of m.cels) {
    assert.deepEqual(cel.hurt, combatData.geometry.animatorBrickPocket[cel.pose], 'every cel hurt envelope follows its own pose');
    assert.deepEqual(cel.hit, [], 'the release resolves through the projectile, so no cel carries a strike zone');
  }
  // Released: the production grant, route and chord ship with #891.
  assert.ok(FIGHTERS.descriptor('animator').grants.includes('animatorBrickPocket'), 'the production grant ships with the release');
  assert.deepEqual(fighterAttackGrants('animator'), [
    'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise',
  ]);
  assert.deepEqual(meleeRoute('animatorBrickPocket'), { stance: 'standing', entry: 'standalone', transition: 'hold' }, 'the standing brick route resolves the chord and the CPU path');
  assert.equal(combatData.commands.combo.recipes.some(recipe => recipe.moves.includes('animatorBrickPocket')), false, 'no combo recipe names the brick toss');
  // The registered launch origin (#890) and the released flight tuning (#891).
  assert.deepEqual(combatData.brickToss.launch, { ahead: 315.4, height: 411.1 });
  assert.equal(combatData.brickToss.forwardSpeed > 0, true);
  assert.equal(combatData.brickToss.gravity > 0, true);
  assert.ok(Math.abs(combatData.brickToss.release - 0.55) < 1e-9, 'the release boundary names the clip windup');
  // The brick prop is not a fighter pose: no geometry table reaches it.
  assert.ok(!('animatorBrick' in combatData.geometry));
  assert.ok(!(animatorClipSets as Readonly<Record<string, unknown>>).animatorBrick);
});

type LedgerRecord = {
  key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string; rgba_matches_source: boolean; bbox: number[];
  anchor_source: string; sole_above_anchor: number; crown: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  planted_boots: Array<[number, number]>;
  release_glove?: { window: number[]; alpha_extent: number[]; centroid_px: number[]; leading_edge_px: number; glove_leading_ahead: number; grip_band_height: number[] };
  launch_origin?: { ahead: number; height: number; brick_half_length: number; delta_ahead: number; catalog_section: string; consumer: string };
  held_brick_window?: { window: number[]; alpha_extent: number[]; witness: string };
  pocket_window?: { window: number[]; alpha_extent: number[]; witness: string };
};

test('the six runtime cels and the brick prop match the pinned handoff, checksums and registration', () => {
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-brick-pocket-v3/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
  const sums = new Map(readFileSync(new URL('../../handoff/animator/brick-pocket-v3/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
  const registration = JSON.parse(readFileSync(new URL('../../handoff/animator/brick-pocket-v3/registration.json', import.meta.url), 'utf8')) as {
    frames: Record<string, { anchor: number[]; scale: number; size: number[]; bounds: number[] }>;
    preview: { releasePoint: number[]; rabbitX: number; ground: number };
  };
  assert.deepEqual(records.map(record => record.id), [
    'animator-brick-pocket-idle', 'animator-brick-pocket-search', 'animator-brick-pocket-reveal',
    'animator-brick-pocket-windup', 'animator-brick-pocket-release', 'animator-brick-pocket-settle',
    'animator-brick',
  ]);
  const pinnedName = ['idle', 'search', 'reveal', 'windup', 'release', 'settle'];
  for (const record of records) {
    assert.equal(record.rgba_matches_source, true);
    if (record.key === 'animatorBrickPocket') {
      const pose = pinnedName[record.index]!;
      const pinned = registration.frames[pose]!;
      assert.equal(record.source_revision, pose === 'idle' ? '1800ec00e14931162d522e40727aedf7098ddf55' : 'dbe55290b595601684ec2c3ba0a83602f4c0a80f');
      assert.equal(record.registration.scale, pinned.scale, `${pose}: the pinned scale`);
      assert.equal(record.registration.anchorX, pinned.anchor[0], `${pose}: the pinned root x`);
      assert.equal(record.registration.anchorY, pinned.anchor[1], `${pose}: the pinned support-line anchor`);
      assert.equal(record.sole_above_anchor, 0, `${pose}: the support line carries the root`);
      assert.equal(record.crown, Math.round((pinned.anchor[1] - pinned.bounds[1]) * pinned.scale * 10) / 10, `${pose}: the registered crown`);
      assert.deepEqual(combatData.geometry.animatorBrickPocket[record.index], record.hurt, `${pose}: the measured envelopes`);
      assert.deepEqual(manifest.animatorBrickPocket[record.index], record.registration);
    } else {
      const pinned = registration.frames.brick!;
      assert.equal(record.source_revision, 'dbe55290b595601684ec2c3ba0a83602f4c0a80f');
      assert.deepEqual(record.registration, { width: 432, height: 360, anchorX: 216, anchorY: 180, scale: 0.173 }, 'the prop keeps its pinned center anchor as the spin center');
      assert.deepEqual(record.bbox, pinned.bounds, 'the registered alpha bounds');
      assert.deepEqual(manifest.animatorBrick[0], record.registration);
    }
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256);
    const handoffName = record.source.split('/').at(-1)!;
    // The reused idle certifies against the feral-base handoff it comes from;
    // the brick-pocket cels certify against their own package sums.
    if (record.index === 0 && record.key === 'animatorBrickPocket') {
      const feralSums = new Map(readFileSync(new URL('../../handoff/animator/feral-base-v1/SHA256SUMS', import.meta.url), 'utf8')
        .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
      assert.equal(record.source_sha256, feralSums.get(`frames/${handoffName}`), 'the reused idle is the approved feral-base cel');
    } else {
      assert.equal(record.source_sha256, sums.get(`frames/${handoffName}`), `${record.id}: the handoff checksum`);
    }
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256);
    const pinnedPose = record.key === 'animatorBrickPocket' ? pinnedName[record.index]! : 'brick';
    assert.deepEqual(record.bbox, registration.frames[pinnedPose]!.bounds, `${record.id}: the registered alpha bounds`);
  }
  // Both planted boots carry the sole line through every adjacent frame.
  for (const record of records.filter(entry => entry.key === 'animatorBrickPocket')) {
    assert.equal(record.planted_boots.length, 2, `${record.id}: both boots in the sole band`);
    const [front, rear] = record.planted_boots;
    assert.ok(front![1] > 60 && front![0] < 200, `${record.id}: the front boot spans the planted support`);
    assert.ok(rear![0] < -60 && rear![1] > -220, `${record.id}: the rear boot spans the planted support`);
  }
  // The released prop keeps the approved apparent size of the drawn brick.
  const brick = records[6]!;
  assert.deepEqual(brick.bbox, [10, 10, 422, 351]);
});

test('the release glove anchors the registered launch origin that #891 consumes', () => {
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-brick-pocket-v3/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
  const release = records.find(record => record.id === 'animator-brick-pocket-release')!;
  const glove = release.release_glove!;
  const origin = release.launch_origin!;
  // The empty right mitten, measured in its pinned window.
  assert.deepEqual(glove.window, [148, 138, 238, 210]);
  assert.deepEqual(glove.alpha_extent, [154, 147, 238, 210]);
  assert.deepEqual(glove.centroid_px, [197.6, 183.7]);
  assert.equal(glove.leading_edge_px, 154);
  // The origin is the pinned preview release point on the shared root
  // convention, just beyond the glove's leading edge by about the brick's
  // half length: where the brick's center leaves the grip.
  assert.deepEqual(origin, {
    ahead: 315.4, height: 411.1,
    source: 'pinned preview release point converted to the shared root convention',
    brick_half_length: 35.64, delta_ahead: 30.5,
    catalog_section: 'brickToss.launch', consumer: 'companion release task #891',
  });
  assert.equal(glove.glove_leading_ahead, 284.9);
  assert.ok(Math.abs(origin.delta_ahead - origin.brick_half_length) <= 10, 'the origin sits one brick half-length past the glove edge');
  const [bandBottom, bandTop] = glove.grip_band_height;
  assert.ok(bandBottom! - 6 <= origin.height && origin.height <= bandTop! + 6, 'the origin height rides the grip');
  assert.deepEqual(combatData.brickToss.launch, { ahead: origin.ahead, height: origin.height }, 'the catalog section carries the registered origin');
  // The pinned preview flight starts exactly at the registered origin.
  const registration = JSON.parse(readFileSync(new URL('../../handoff/animator/brick-pocket-v3/registration.json', import.meta.url), 'utf8')) as {
    preview: { releasePoint: number[]; rabbitX: number; ground: number; flight: number[][]; sampledContactPixels: { all: number; head: number } };
  };
  const preview = registration.preview;
  assert.ok(Math.abs((preview.rabbitX - preview.releasePoint[0]) - origin.ahead) <= 0.1, 'the preview release point is the registered ahead');
  assert.ok(Math.abs((preview.ground - preview.releasePoint[1]) - origin.height) <= 0.1, 'the preview release point is the registered height');
  assert.deepEqual(preview.flight[0], preview.releasePoint, 'the approved flight leaves the registered origin');
  // The approved preview's final flight sample touches only the visible head
  // of the standing target; the runtime keeps normal guard and hurt zones (#891).
  assert.equal(preview.sampledContactPixels.all, preview.sampledContactPixels.head);
  // The one drawn brick is recorded in the reveal and windup windows; the
  // search keeps its empty mittens at the covered pocket.
  const reveal = records.find(record => record.id === 'animator-brick-pocket-reveal')!;
  const windup = records.find(record => record.id === 'animator-brick-pocket-windup')!;
  const search = records.find(record => record.id === 'animator-brick-pocket-search')!;
  assert.deepEqual(reveal.held_brick_window!.window, [268, 228, 352, 312]);
  assert.deepEqual(windup.held_brick_window!.window, [340, 90, 580, 265]);
  assert.deepEqual(search.pocket_window!.window, [430, 260, 560, 360]);
  assert.equal(release.release_glove!.window.length, 4);
  assert.ok(!('held_brick_window' in search), 'the search drawing shows no brick');
  assert.ok(!('held_brick_window' in release), 'the empty release drawing shows no brick');
});

test('the clip schedule carries the pinned preview timings', () => {
  const registration = JSON.parse(readFileSync(new URL('../../handoff/animator/brick-pocket-v3/registration.json', import.meta.url), 'utf8')) as {
    preview: { timeline: Array<{ pose: string; ms: number }> };
  };
  const sums = new Map<string, number>();
  for (const entry of registration.preview.timeline) sums.set(entry.pose, (sums.get(entry.pose) ?? 0) + entry.ms);
  const m = moves.animatorBrickPocket;
  // The moving beats keep their approved dwell times; the opening covered
  // pocket is a short hold instead of the preview's 330 ms loop dwell.
  assert.equal(sums.get('search'), 140);
  assert.equal(sums.get('reveal'), 130);
  assert.equal(sums.get('windup'), 160);
  assert.equal(sums.get('release'), 170);
  assert.equal(sums.get('settle'), 200);
  assert.deepEqual(m.cels.map(cel => cel.duration), [0.12, 0.14, 0.13, 0.16, 0.17, 0.2, 0.26]);
});

test('the shared resolver draws the registered clip through the same pose registration in both facings', () => {
  const action = (time: number): Partial<Fighter> => ({
    action: { kind: 'animatorBrickPocket', time, connected: false },
    hp: 100, stun: 0, hurt: 0, y: 0, crouch: false, blocking: false, reaction: null, walk: null,
  } as Partial<Fighter>);
  for (const time of [0.06, 0.2, 0.32, 0.47, 0.63, 0.82]) {
    const { cel } = celAt('animatorBrickPocket', time);
    // The resolver itself is facing-independent; the renderer mirrors the same
    // resolved drawing. Both seats therefore resolve the identical source.
    for (const facing of [1, -1] as const) {
      const fighter = { ...action(time), facing } as Fighter;
      const drawn = registeredDraw('animator', fighter, 0, FIGHTERS);
      assert.ok(drawn, `t=${time}: the brick toss resolves through the registration`);
      assert.equal(drawn.pose, cel.pose, `t=${time}: the drawing follows the clip schedule`);
      assert.equal(drawn.category, 'animatorBrickPocket');
      assert.deepEqual(drawn.hurt, combatData.geometry.animatorBrickPocket[cel.pose]);
      assert.deepEqual(drawn.hit, []);
    }
  }
  for (const pose of [0, 1, 2, 3, 4, 5]) {
    const binding = registeredClipPose(ANIMATOR_POSE_REGISTRATION, 'animatorBrickPocket', pose);
    assert.equal(binding.set, 'animatorBrickPocket');
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'animatorBrickPocket', entry: pose });
  }
  // The reused approved idle keeps its registered base binding and the same
  // drawing the brick-pocket set copies.
  const idle = ANIMATOR_POSE_REGISTRATION.base.find(entry => entry.pose === 0)!;
  assert.equal(idle.set, 'animator');
  assert.deepEqual(manifest.animator[idle.frame], manifest.animatorBrickPocket[0],
    'the clip opens with the same approved idle drawing the base set registers');
  assert.ok(GROUND > 0);
});

test('the clip end resolves inside the six registered cels', () => {
  const { cel } = celAt('animatorBrickPocket', 1.17);
  assert.equal(cel.pose, 0, 'the final recovery cel returns to the approved idle');
  const fighter = {
    action: { kind: 'animatorBrickPocket', time: 1.17, connected: false },
    hp: 100, stun: 0, hurt: 0, y: 0, crouch: false, blocking: false, reaction: null, walk: null, facing: 1,
  } as unknown as Fighter;
  const drawn = registeredDraw('animator', fighter, 0, FIGHTERS);
  assert.ok(drawn);
  assert.equal(drawn.pose, 0);
});
