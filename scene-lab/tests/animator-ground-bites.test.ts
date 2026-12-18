import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANIMATOR_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { registeredDraw } from '../src/fight/boxer-animation.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { celAt, moves, type Attack } from '../src/fight/moves.ts';
import { ANIMATOR_POSE_REGISTRATION, poseContactBoxes, registeredClipPose } from '../src/fight/pose-registration.ts';
import { animatorClipSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import type { Fighter } from '../src/fight/model.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest = validateSpriteManifest(manifestJson);

type LedgerRecord = {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string; rgba_matches_source: boolean; bbox: number[];
  transparent: number; sole_above_anchor: number; crown: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  landmarks: {
    nose: { forward: number; height: number };
    nearEye: { forward: number; height: number };
    shoulder: { forward: number; height: number };
    supports: number[];
    headWidth: number;
  };
  teeth?: { window: number[]; components: number; pixels: number; source_x: number[]; source_y: number[]; forwardMin: number; forwardMax: number; bottom: number; top: number };
  jaw?: { left: number; bottom: number; right: number; top: number };
};

const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-ground-bites-v3/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const sums = new Map(readFileSync(new URL('../../handoff/animator/ground-bites-v3/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
const feralSums = new Map(readFileSync(new URL('../../handoff/animator/feral-base-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => { const [hash, path] = line.trim().split(/\s+/); return [path!.replace('./', ''), hash!] as const; }));
type PinnedPose = {
  anchor: number[]; scale: number; size: number[];
  headWidth?: number[]; supports?: number[]; nose?: number[]; nearEye?: number[]; shoulder?: number[];
};
const registration = JSON.parse(readFileSync(new URL('../../handoff/animator/ground-bites-v3/registration.json', import.meta.url), 'utf8')) as {
  registration: Record<string, PinnedPose>;
};

const CHAINS = [
  { kind: 'animatorStandingBite', set: 'animatorStandingBite', poses: ['idle', 'standingOpen', 'standingBite'], band: [144.9, 146.9] },
  { kind: 'animatorCrouchingBite', set: 'animatorCrouchingBite', poses: ['crouch', 'crouchingOpen', 'crouchingBite'], band: [146.4, 146.6] },
] as const;
const record = (id: string): LedgerRecord => records.find(entry => entry.id === id)!;
/** The check this handoff is accepted with: one-decimal world head width inside the approved v3 band. */
const headWidthApproved = (band: readonly number[], worldWidth: number): boolean => {
  const rounded = Math.round(worldWidth * 10) / 10;
  return rounded >= band[0]! && rounded <= band[1]!;
};

test('the two bite chains own one three-cel registered set each, and the release names them in the catalog, grants and routes', () => {
  const attacks = ATTACK_IDS as readonly string[];
  assert.equal(attacks.includes('animatorStandingBite'), true, 'the release adds the standing bite to the catalog');
  assert.equal(attacks.includes('animatorCrouchingBite'), true, 'the release adds the crouching bite to the catalog');
  assert.equal((ANIMATOR_ATTACK_IDS as readonly string[]).includes('animatorStandingBite'), true);
  assert.equal((ANIMATOR_ATTACK_IDS as readonly string[]).includes('animatorCrouchingBite'), true);
  assert.deepEqual(fighterAttackGrants('animator'), [
    'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise',
  ], 'the playable Animator kit keeps its released moves, gains both bites and the off-screen claw jump');
  assert.equal((FIGHTERS.descriptor('animator').grants as readonly string[]).includes('animatorStandingBite'), true);
  assert.equal((FIGHTERS.descriptor('animator').grants as readonly string[]).includes('animatorCrouchingBite'), true);
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('animatorStandingBite')), false, 'no combo recipe names the standing bite');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('animatorCrouchingBite')), false, 'no combo recipe names the crouching bite');
  for (const chain of CHAINS) {
    assert.equal(animatorClipSets[chain.kind], chain.set);
    for (const pose of [0, 1, 2]) {
      const binding = registeredClipPose(ANIMATOR_POSE_REGISTRATION, chain.kind, pose);
      assert.equal(binding.set, chain.set);
      assert.equal(binding.frame, pose);
      assert.deepEqual(binding.contact, { table: chain.set, entry: pose });
      assert.deepEqual(poseContactBoxes(binding.contact), combatData.geometry[chain.set][pose]);
    }
    // Every production cel draws a pose of its own registered set and collides with that pose's measured envelope.
    const move = moves[chain.kind as Attack];
    for (const cel of move.cels) {
      assert.deepEqual(cel.hurt, combatData.geometry[chain.set][cel.pose], `${chain.kind} pose ${cel.pose} carries its own measured envelope`);
      assert.equal(cel.hit.length, cel.phase === 'active' ? 1 : 0, `${chain.kind}: only the contact cel carries a strike zone`);
    }
    assert.equal(move.cels[0]!.phase, 'windup');
    assert.equal(move.cels[0]!.pose, 1, `${chain.kind}: the open jaw is the visible preparation`);
    assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, `${chain.kind}: one contact cel per snap`);
    assert.equal(move.cels.find(cel => cel.phase === 'active')!.pose, 2, `${chain.kind}: the snapped jaw is the contact cel`);
    assert.equal(move.cels.at(-1)!.pose, 0, `${chain.kind}: the clip returns to its neutral pose`);
  }
});

test('the six runtime cels match the pinned handoff, checksums and registration', () => {
  assert.deepEqual(records.map(entry => entry.id), [
    'animator-standing-bite-idle', 'animator-standing-bite-standingOpen', 'animator-standing-bite-standingBite',
    'animator-crouching-bite-crouch', 'animator-crouching-bite-crouchingOpen', 'animator-crouching-bite-crouchingBite',
  ]);
  for (const entry of records) {
    assert.equal(entry.rgba_matches_source, true);
    const pinned = registration.registration[entry.pose]!;
    assert.equal(entry.registration.scale, pinned.scale, `${entry.id}: the pinned scale`);
    assert.equal(entry.registration.anchorX, pinned.anchor[0], `${entry.id}: the pinned root x`);
    assert.equal(entry.registration.anchorY, pinned.anchor[1], `${entry.id}: the pinned floor anchor`);
    assert.deepEqual([entry.registration.width, entry.registration.height], pinned.size, `${entry.id}: the pinned frame size`);
    assert.deepEqual(manifest[entry.key as 'animatorStandingBite'][entry.index], entry.registration, `${entry.id}: the shipped manifest`);
    assert.deepEqual(combatData.geometry[entry.key as 'animatorStandingBite'][entry.index], entry.hurt, `${entry.id}: the measured envelopes`);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.source_sha256);
    const handoffName = entry.source.split('/').at(-1)!;
    if (entry.pose === 'idle' || entry.pose === 'crouch') {
      // The reused neutral cels certify against the feral-base handoff they come from.
      assert.equal(entry.source_revision, '1800ec00e14931162d522e40727aedf7098ddf55');
      assert.equal(entry.source_sha256, feralSums.get(`frames/${handoffName}`), `${entry.id}: the approved feral-base cel`);
    } else {
      assert.equal(entry.source_revision, 'c098995783bb54118030cfba7519849109c6e13b');
      assert.equal(entry.source_sha256, sums.get(`frames/${handoffName}`), `${entry.id}: the handoff checksum`);
    }
    const bytes = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256);
  }
  // The neutral cels are the exact approved runtime drawings the base set registers.
  for (const [id, base] of [['animator-standing-bite-idle', 'animator-0.webp'], ['animator-crouching-bite-crouch', 'animator-2.webp']] as const) {
    const entry = record(id);
    const reused = readFileSync(new URL(`../public/art/fight/${base}`, import.meta.url));
    const runtime = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.ok(runtime.equals(reused), `${id} reuses the approved runtime drawing`);
    assert.deepEqual(entry.hurt, base === 'animator-0.webp' ? combatData.geometry.animator : combatData.geometry.animatorStates['2']);
    assert.equal(entry.sole_above_anchor, 0, `${id}: the canonical floor anchor carries the root`);
  }
});

test('the head keeps its approved size, the paws stay planted and the body leans forward on the snap', () => {
  for (const chain of CHAINS) {
    const [neutral, open, bite] = chain.poses.map(pose => record(`${chain.kind === 'animatorStandingBite' ? 'animator-standing-bite' : 'animator-crouching-bite'}-${pose}`));
    // The open jaw is drawn on the canonical stance: same frame layout, landmarks and supports.
    assert.deepEqual(open!.registration, neutral!.registration, `${chain.kind}: the open cel keeps the canonical registration`);
    assert.deepEqual(open!.landmarks, neutral!.landmarks, `${chain.kind}: the open jaw does not move the body`);
    for (const entry of [neutral!, open!, bite!]) {
      assert.ok(headWidthApproved(chain.band, entry.landmarks.headWidth),
        `${entry.id}: head width ${entry.landmarks.headWidth} outside ${chain.band.join('..')}`);
    }
    // The snap carries torso, neck and head forward together; the paws keep their support.
    for (const point of ['nose', 'nearEye', 'shoulder'] as const) {
      const shift = bite!.landmarks[point].forward - open!.landmarks[point].forward;
      assert.ok(shift > 40, `${chain.kind}: the ${point} leans forward on the snap (${shift})`);
    }
    assert.equal(bite!.landmarks.supports.length, open!.landmarks.supports.length);
    for (const [index, support] of bite!.landmarks.supports.entries()) {
      const shift = Math.abs(support - open!.landmarks.supports[index]!);
      assert.ok(shift <= 15, `${chain.kind}: support ${index} stays planted (${shift})`);
    }
    // The snapped drawing is re-registered on its own floor anchor: no global resize, no sliding root.
    assert.equal(bite!.sole_above_anchor, 0, `${chain.kind}: the snapped floor anchor carries the root`);
    assert.deepEqual(bite!.registration, {
      width: registration.registration[chain.poses[2]]!.size[0],
      height: registration.registration[chain.poses[2]]!.size[1],
      anchorX: registration.registration[chain.poses[2]]!.anchor[0],
      anchorY: registration.registration[chain.poses[2]]!.anchor[1],
      scale: registration.registration[chain.poses[2]]!.scale,
    }, `${chain.kind}: the snapped cel keeps the handoff registration`);
  }
  // The rejected v2 registration is detectable by this check: the same head pixels at the
  // v2 scales leave the approved band, and the stance spread inflates with them.
  const previousStanding = registration.registration.previousStanding!;
  const previousCrouching = registration.registration.previousCrouching!;
  const standingOpen = record('animator-standing-bite-standingOpen');
  const crouchingOpen = record('animator-crouching-bite-crouchingOpen');
  const headPixels = (entry: LedgerRecord): number => entry.landmarks.headWidth / entry.registration.scale;
  assert.equal(headWidthApproved(CHAINS[0].band, headPixels(standingOpen) * previousStanding.scale), false,
    'the v2 standing scale must fail the head-width check');
  assert.equal(headWidthApproved(CHAINS[1].band, headPixels(crouchingOpen) * previousCrouching.scale), false,
    'the v2 crouching scale must fail the head-width check');
  const spread = (entry: LedgerRecord): number => Math.max(...entry.landmarks.supports) - Math.min(...entry.landmarks.supports);
  assert.ok(Math.abs(spread(standingOpen) - spread(record('animator-standing-bite-standingBite'))) <= 25, 'the standing stance width stays');
  assert.ok(Math.abs(spread(crouchingOpen) - spread(record('animator-crouching-bite-crouchingBite'))) <= 25, 'the crouching stance width stays');
  assert.ok(spread(standingOpen) * previousStanding.scale / standingOpen.registration.scale > spread(standingOpen) + 25,
    'the v2 standing scale inflates the stance width beyond the planted tolerance');
});

test('the jaw contact bounds are established in both facings', () => {
  for (const chain of CHAINS) {
    const open = record(`${chain.kind === 'animatorStandingBite' ? 'animator-standing-bite' : 'animator-crouching-bite'}-${chain.poses[1]}`);
    const bite = record(`${chain.kind === 'animatorStandingBite' ? 'animator-standing-bite' : 'animator-crouching-bite'}-${chain.poses[2]}`);
    // Both stages show the enlarged fangs inside the manual head window.
    for (const entry of [open!, bite!]) {
      const teeth = entry.teeth!;
      assert.ok(teeth.components >= 2, `${entry.id}: visible fangs`);
      assert.ok(teeth.forwardMax > teeth.forwardMin && teeth.top > teeth.bottom);
      assert.ok(teeth.source_x[0]! >= entry.bbox[0]! && teeth.source_x[1]! <= entry.bbox[2]!, `${entry.id}: the fangs sit inside the silhouette`);
    }
    const jaw = bite!.jaw!;
    const teeth = bite!.teeth!;
    const round1 = (value: number): number => Math.round(value * 10) / 10;
    assert.deepEqual(jaw, {
      left: round1(teeth.forwardMin),
      bottom: round1(teeth.bottom),
      right: round1(teeth.forwardMax + 8),
      top: round1(teeth.top),
    }, `${chain.kind}: the contact envelope covers the measured fangs and extends 8 world px past the leading tip`);
    assert.ok(Math.abs((jaw.right - jaw.left) - (teeth.forwardMax - teeth.forwardMin + 8)) <= 0.15);
    // The mirrored facing keeps the same magnitudes with the forward sign flipped.
    const mirror = (box: { left: number; bottom: number; right: number; top: number }) =>
      ({ left: -box.right, bottom: box.bottom, right: -box.left, top: box.top });
    const mirrored = mirror(jaw);
    assert.deepEqual(mirror(mirrored), jaw, `${chain.kind}: the mirrored envelope is the same registration`);
    assert.equal(mirrored.right - mirrored.left, jaw.right - jaw.left);
    assert.ok(mirrored.right < 0 && mirrored.left < mirrored.right, `${chain.kind}: facing away, the whole envelope sits behind the root`);
    // The snap closes further forward than the open jaw: the contact cel owns the reach.
    assert.ok(bite!.teeth!.forwardMax > open!.teeth!.forwardMax, `${chain.kind}: the snap reaches past the open jaw`);
  }
  // The standing bite reaches the upper body band; the crouching bite stays low.
  const standing = record('animator-standing-bite-standingBite').jaw!;
  const crouching = record('animator-crouching-bite-crouchingBite').jaw!;
  assert.ok(standing.bottom >= 300 && standing.top <= 450, `the standing jaw rides the upper body band (${standing.bottom}..${standing.top})`);
  assert.ok(crouching.top <= 130, `the crouching jaw rides the low band (${crouching.bottom}..${crouching.top})`);
});

test('the shared resolver draws every production bite cel in both facings through the same registration', () => {
  for (const chain of CHAINS) {
    const move = moves[chain.kind as Attack];
    let elapsed = 0;
    for (const [index, cel] of move.cels.entries()) {
      const time = elapsed + cel.duration / 2;
      elapsed += cel.duration;
      assert.equal(celAt(chain.kind as Attack, time).cel.pose, cel.pose);
      for (const facing of [1, -1] as const) {
        const fighter = {
          action: { kind: chain.kind, time, connected: false },
          hp: 100, stun: 0, hurt: 0, y: 0, crouch: false, blocking: false, reaction: null, walk: null, facing,
        } as unknown as Fighter;
        const drawn = registeredDraw('animator', fighter, 0, FIGHTERS);
        assert.ok(drawn, `${chain.kind} cel ${index}: the registration resolves the drawing`);
        assert.equal(drawn.pose, cel.pose);
        assert.equal(drawn.category, chain.set);
        assert.equal(drawn.index, cel.pose);
        assert.deepEqual(drawn.hurt, combatData.geometry[chain.set][cel.pose]);
        assert.deepEqual(drawn.hit, cel.phase === 'active' ? cel.hit : [], `${chain.kind} cel ${index}: the live strike zone follows the cel phase`);
      }
    }
  }
});
