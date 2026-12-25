import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ARENA, cameraView, defaultCameraSettings, fightCameraFraming, fitCamera, worldToScreen } from '../../scene-lab/src/fight/camera.ts';
import { combatData } from '../../scene-lab/src/fight/combat-data.ts';
import { BANDIT_SCALE, calibrateFighterFrame, runtimeFighterScale } from '../../scene-lab/src/fight/fighter-scale.ts';
import { FIGHTERS } from '../../scene-lab/src/fight/fighters.ts';
import { fighterStandingTop } from '../../scene-lab/src/fight/matchup-calibration.ts';
import { moves } from '../../scene-lab/src/fight/moves.ts';
import { RULES_IDENTITY_VERSION } from '../../scene-lab/src/fight/rules-identity.ts';
import { fighterSprites, spriteDrawBounds, type SpriteManifest } from '../../scene-lab/src/fight/sprite.ts';
import { validateSpriteManifest } from '../../scene-lab/src/fight/sprite-sets.ts';
import { createFightState } from '../../scene-lab/src/fight/state.ts';
import manifestJson from '../../scene-lab/public/art/fight/manifest.json' with { type: 'json' };

/**
 * Bandit's cutscene proportions in fights (#1172).
 *
 * The approved office face-off (`scene-lab/public/art/bandit-final-v1.webp`)
 * stands Bandit's belt level with Boxer's belt and his crown at Boxer's head
 * level or slightly above. The runtime calibration reproduces that paired
 * relationship with one uniform multiplier around the registered floor anchor,
 * so the approved drawings, their registration and the geometry stay untouched.
 * The measured landmarks and the paired lineup are in
 * `docs/verification/issue-1172/README.md`.
 */
const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;

/** Measured source rows of the approved idle drawings (see the verification README). */
const BANDIT_IDLE_BELT_ROW = 700;
const BOXER_IDLE_WAIST_ROW = 215;

const crownAboveFloor = (character: string, frame: { anchorY: number; scale: number }): number =>
  frame.anchorY * calibrateFighterFrame(character, frame).scale;
const landmarkAboveFloor = (frame: { anchorY: number; scale: number }, row: number, scale = 1): number =>
  (frame.anchorY - row) * frame.scale * scale;

test('the calibrated Bandit stands at the approved office face-off relationship beside Boxer', () => {
  assert.equal(RULES_IDENTITY_VERSION, 169, 'the cutscene calibration moves the rules identity');
  assert.equal(BANDIT_SCALE, 1.66, 'one uniform multiplier carries the approved relationship');
  assert.equal(runtimeFighterScale('bandit'), BANDIT_SCALE);
  assert.equal(runtimeFighterScale('boxer'), 1, 'Boxer keeps his approved frame scale');

  const boxerTop = fighterStandingTop('boxer');
  const banditTop = fighterStandingTop('bandit');
  assert.equal(boxerTop, 570);
  assert.ok(Math.abs(banditTop - 370.9 * BANDIT_SCALE) < 1e-9, 'the standing envelope scales from the measured 370.9');
  const ratio = banditTop / boxerTop;
  assert.ok(ratio > 1.07 && ratio < 1.09, `Bandit's head level sits at or slightly above Boxer's (${ratio.toFixed(4)})`);

  const banditIdle = manifest.bandit[0]!;
  const boxerIdle = manifest.boxer[0]!;
  const banditCrown = crownAboveFloor('bandit', banditIdle);
  const boxerCrown = crownAboveFloor('boxer', boxerIdle);
  assert.ok(banditCrown > boxerCrown, `the drawn crown stands above Boxer's drawn crown (${banditCrown.toFixed(1)} vs ${boxerCrown.toFixed(1)})`);
  assert.ok(banditCrown < boxerCrown * 1.08, 'the drawn crown stays only slightly above Boxer');

  const banditBelt = landmarkAboveFloor(banditIdle, BANDIT_IDLE_BELT_ROW, BANDIT_SCALE);
  const boxerBelt = landmarkAboveFloor(boxerIdle, BOXER_IDLE_WAIST_ROW);
  assert.ok(Math.abs(banditBelt - boxerBelt) / boxerBelt < 0.03, `the belts stand level (${banditBelt.toFixed(1)} vs ${boxerBelt.toFixed(1)})`);

  // The scaled body still answers Boxer's ordinary standing high jab (band 420..493).
  const jab = moves.jab.cels.find(cel => cel.phase === 'active')!;
  const standing = combatData.geometry.bandit;
  assert.ok(standing.some(box => box.bottom < jab.hit[0]!.top && box.top > jab.hit[0]!.bottom), 'the standing envelope crosses the high-jab band');
});

test('the fight camera keeps the taller grounded Bandit below the HUD band in both facings', () => {
  for (const [p1, p2] of [['boxer', 'bandit'], ['bandit', 'boxer']] as const) {
    const s = createFightState('street', false, { p1, p2, controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    s.player.x = 640; s.worker.x = 960;
    const banditSlot = p1 === 'bandit' ? 'player' : 'worker';
    const bandit = s[banditSlot];
    const character = p1 === 'bandit' ? p1 : p2;
    const hudInset = 170;
    const framing = fightCameraFraming(s, manifest, hudInset);
    const camera = fitCamera(s, defaultCameraSettings().maxZoom, framing);
    const view = cameraView(camera);
    const draw = fighterSprites(bandit, banditSlot === 'worker', manifest, s.time, null, false, false, undefined, undefined, moves, character, FIGHTERS)[0]!;
    assert.equal(draw.frame.scale, manifest[draw.category]![draw.index]!.scale * BANDIT_SCALE, `${p1} vs ${p2}: the live draw uses the calibrated scale`);
    assert.equal(draw.y, ARENA.ground - bandit.y, `${p1} vs ${p2}: the feet stay on the arena floor`);
    const head = worldToScreen(view, 0, spriteDrawBounds(draw).top).y;
    assert.ok(head >= hudInset, `${p1} vs ${p2}: the grounded crown stays below the HUD band (${head.toFixed(1)} >= ${hudInset})`);
    const feet = worldToScreen(view, 0, spriteDrawBounds(draw).bottom).y;
    assert.ok(feet <= ARENA.height, `${p1} vs ${p2}: the grounded feet stay inside the canvas (${feet.toFixed(1)})`);
  }
});
