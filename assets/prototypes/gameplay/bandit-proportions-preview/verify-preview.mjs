// Reproducible preview contract checks for #1172 first key preview (no runtime files changed).
// Run from repo root or scene-lab: node assets/prototypes/gameplay/bandit-proportions-preview/verify-preview.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { combatData } from '../../../../scene-lab/src/fight/combat-data.ts';
import { moves } from '../../../../scene-lab/src/fight/moves.ts';
import { FIGHTERS } from '../../../../scene-lab/src/fight/fighters.ts';
import { fighterGeometry, overlaps } from '../../../../scene-lab/src/fight/geometry.ts';
import { createFightState } from '../../../../scene-lab/src/fight/state.ts';
import { BANDIT_SCALE } from '../../../../scene-lab/src/fight/fighter-scale.ts';
import { fighterSprites } from '../../../../scene-lab/src/fight/sprite.ts';
import { validateSpriteManifest } from '../../../../scene-lab/src/fight/sprite-sets.ts';
import { ARENA, cameraView, defaultCameraSettings, fightCameraFraming, fitCamera, worldToScreen } from '../../../../scene-lab/src/fight/camera.ts';
import manifestJson from '../../../../scene-lab/public/art/fight/manifest.json' with { type: 'json' };

const here = path.dirname(fileURLToPath(import.meta.url));
const measured = JSON.parse(fs.readFileSync(path.join(here, 'measured-geometry.json'), 'utf8'));

assert.equal(BANDIT_SCALE, 1.32, 'gameplay calibration BANDIT_SCALE stays at baseline 1.32');
const MANIFEST_SCALE = 0.272 / BANDIT_SCALE;

// 1. Standing jab vs measured preview envelopes (4 equal bands from floor anchor)
const jabHit = moves.jab.cels.find(c => c.phase === 'active').hit;
assert.ok(jabHit.length > 0);
const standingTop = Math.max(...measured.idle.bands.map(b => b.top));
const crouchTop = Math.max(...measured.crouch.bands.map(b => b.top));
const guardTop = Math.max(...measured['guard-low'].bands.map(b => b.top));
assert.ok(measured.idle.bands.some(h => jabHit.some(j => overlaps(j, h))), 'standing jab overlaps new standing hurt');
assert.ok(standingTop >= 420, 'standing hurt top stays in/above 420 so boxerBodyJabCalibration does not trigger');
assert.ok(crouchTop < 420 && !measured.crouch.bands.some(h => jabHit.some(j => overlaps(j, h))), 'deep crouch ducks standing jab');
assert.ok(guardTop < 420 && !measured['guard-low'].bands.some(h => jabHit.some(j => overlaps(j, h))), 'low guard ducks standing jab');

// 2. Camera / HUD / floor on real fighterSprites and fitCamera for both facings
const manifest = validateSpriteManifest(manifestJson);
const mkFrame = () => ({ width: 1752, height: 2336, anchorX: 875, anchorY: 2309, scale: MANIFEST_SCALE });
const customManifest = { ...manifest, bandit: manifest.bandit.map((f, i) => (i === 0 || i === 6 || i === 8) ? mkFrame() : f) };

function screenPoint(view, draw, ix, iy) {
  const f = draw.frame;
  const lx = (ix - f.anchorX) * f.scale;
  const ly = (iy - f.anchorY + draw.breath) * f.scale + 220;
  const cos = Math.cos(draw.rotation), sin = Math.sin(draw.rotation);
  const rx = lx * cos - ly * sin, ry = lx * sin + ly * cos - 220;
  const wx = draw.x + (rx + draw.offsetX) * draw.facing * draw.squash;
  const wy = draw.y + ry;
  return worldToScreen(view, wx, wy);
}

const cameraRows = [];
for (const [p1, p2] of [['boxer', 'bandit'], ['bandit', 'boxer']]) {
  for (const stateKind of ['standing', 'crouch', 'guard-low']) {
    const s = createFightState('street', false, { p1, p2, controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    s.player.x = 640; s.worker.x = 960;
    const slot = p1 === 'bandit' ? 'player' : 'worker';
    const f = s[slot];
    if (stateKind !== 'standing') f.crouch = true;
    if (stateKind === 'guard-low') f.blocking = true;
    const hudInset = 170;
    const framing = fightCameraFraming(s, customManifest, hudInset);
    const camera = fitCamera(s, defaultCameraSettings().maxZoom, framing);
    const view = cameraView(camera);
    const draw = fighterSprites(f, slot === 'worker', customManifest, 0, null, false, false, undefined, undefined, moves, p1 === 'bandit' ? p1 : p2, FIGHTERS)[0];
    assert.equal(draw.frame.width, 1752, `${p1}-${p2} ${stateKind}: preview frame is drawn`);
    assert.ok(Math.abs(draw.frame.scale - 0.272) < 1e-9, 'effective draw scale is 0.272');
    const headY = screenPoint(view, draw, 898, stateKind === 'standing' ? 68 : stateKind === 'crouch' ? 912 : 915).y;
    const soleY = screenPoint(view, draw, 410, 2309).y;
    assert.ok(headY >= hudInset, `${p1}-${p2} ${stateKind}: crown below HUD inset`);
    assert.ok(soleY <= ARENA.height, `${p1}-${p2} ${stateKind}: soles inside arena height`);
    cameraRows.push({ lineup: `${p1}-vs-${p2}`, state: stateKind, headLogicalY: +headY.toFixed(2), soleLogicalY: +soleY.toFixed(2) });
  }
}

// 3. Opponent hit/whiff windows for approved near-straight and belly-shove hit boxes vs fitted NS box (informational)
const BODY_GAP = 140;
function targetHurtAt(character, poseKind, tx) {
  const s = createFightState('street', false, { p1: character, p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  const f = s.player;
  f.x = tx; f.y = 0; f.facing = -1; f.action = null; f.reaction = null; f.hp = 100;
  if (poseKind === 'crouch') f.crouch = true;
  return fighterGeometry(f, false, moves, character, FIGHTERS, false).hurt;
}
function legalWindows(hitBoxes) {
  const out = {};
  for (const ch of ['boxer', 'bandit', 'grandma', 'angelika']) {
    for (const kind of ['standing', 'crouch']) {
      const hits = [];
      for (let dx = BODY_GAP; dx <= 420; dx += 2) {
        const hurt = targetHurtAt(ch, kind, dx);
        if (hitBoxes.some(h => hurt.some(b => overlaps(h, b)))) hits.push(dx);
      }
      out[`${ch}-${kind}`] = hits.length ? { minDx: Math.min(...hits), maxDx: Math.max(...hits) } : null;
    }
  }
  return out;
}
const nsApproved = moves.banditNearStraight.cels.find(c => c.phase === 'active').hit;
const bellyApproved = moves.banditBellyShove.cels.find(c => c.phase === 'active').hit;
const nsFitted = measured.nearStraightFittedHit;
const nsWindows = { approved: legalWindows(nsApproved), fitted: legalWindows(nsFitted) };

// Assertions on already-verified preview properties
assert.ok(measured.bellyApprovedHitBoxAlphaCoverage >= 0.8, 'approved belly hit box lies on drawn belly mass');
const bellyWindows = legalWindows(bellyApproved);
// Approved Bandit hit boxes and advances must be unchanged by this preview branch.
const approxBox = (b, e) => Math.abs(b.left-e.left)<1e-6 && Math.abs(b.bottom-e.bottom)<1e-6 && Math.abs(b.right-e.right)<1e-6 && Math.abs(b.top-e.top)<1e-6;
assert.ok(approxBox(bellyApproved[0], { left: 66, bottom: 245.52, right: 174.24, top: 322.08 }), 'banditBellyShove approved hit box unchanged');
assert.deepEqual(moves.banditBellyShove.advance.map(v => +v.toFixed(2)), [5.28, 22.44, 22.44, 22.44, 22.44], 'banditBellyShove approved advance unchanged');
assert.ok(approxBox(nsApproved[0], { left: 39.6, bottom: 323.4, right: 142.56, top: 389.4 }), 'banditNearStraight approved hit box unchanged on branch');

const summary = {
  ok: true,
  banditScale: BANDIT_SCALE,
  manifestScale: MANIFEST_SCALE,
  effectiveScale: 0.272,
  hurtTops: { standing: standingTop, crouch: crouchTop, guardLow: guardTop },
  duckHeadroomWorld: { crouch: +(420 - crouchTop).toFixed(2), guardLow: +(420 - guardTop).toFixed(2) },
  cameraRows,
  bellyApprovedHitWindowsOnCurrentBase: bellyWindows,
  nearStraightOpenItemWindowsAtBodyGap140: nsWindows,
};
fs.writeFileSync(path.join(here, 'verify-preview-output.json'), JSON.stringify(summary, null, 2) + '\n');
console.log('verify-preview: PASS (standing jab hit + crouch/low-guard duck + both-facing HUD/floor anchors + belly approved box alignment).');
console.log(`Duck headroom world px: crouch ${summary.duckHeadroomWorld.crouch}, low guard ${summary.duckHeadroomWorld.guardLow}`);
console.log('near-straight open item max legal dx (approved vs fitted):', JSON.stringify({
  boxerStanding: [nsWindows.approved['boxer-standing']?.maxDx, nsWindows.fitted['boxer-standing']?.maxDx],
  banditCrouch: [nsWindows.approved['bandit-crouch']?.maxDx, nsWindows.fitted['bandit-crouch']?.maxDx],
}));
