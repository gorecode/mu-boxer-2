import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, idleInput, stepFight, type Fight, type FightEvent } from '../src/fight/model.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { apply, fighterSprites, multiply, rotation, scaling, spriteMatrix, translation, type SpriteDraw, type SpriteManifest } from '../src/fight/sprite.ts';
import { workerPose } from '../src/fight/boxer-animation.ts';
import { ContactLight, directionalVector, lightPresets, movingPoint, resolveLights, shade, validateLightSettings, withLightChange, type LightSettings, type PointLight } from '../src/lighting-lab/lights.ts';
import { normalMap } from '../src/lighting-lab/normal-map.ts';
import { shaderSources } from '../src/lighting-lab/gl.ts';
import { appliesAt, createScenarioFight, durationTicks, STEP, scriptedInput } from '../src/lab-common/scenario-script.ts';
import { scenarios } from '../src/lighting-lab/scenarios.ts';
import { ARENA, FIGHTER_DEPTH, MAX_DEPTH, arenaSurface, fighterSurface, floorDepth } from '../src/lighting-lab/world.ts';

const manifest: SpriteManifest = {
  boxer: Array.from({ length: 28 }, (_, i) => ({ width: 100 + i, height: 200 + i, anchorX: 40 + i, anchorY: 190 + i, scale: 1 + i / 100 })),
  worker: Array.from({ length: 19 }, () => ({ width: 90, height: 180, anchorX: 45, anchorY: 178, scale: 1.2 })),
  officer: [{ width: 452, height: 590, anchorX: 226, anchorY: 570, scale: 1 }],
  officerLight: Array.from({ length: 5 }, () => ({ width: 552, height: 590, anchorX: 326, anchorY: 570, scale: 1.07 })),
  officerCrouchKick: Array.from({ length: 2 }, () => ({ width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 })),
  officerSweep: Array.from({ length: 2 }, () => ({ width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 })),
  officerLeadKick: Array.from({ length: 2 }, () => ({ width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 })),
  officerRearKick: Array.from({ length: 2 }, () => ({ width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 })),
  officerCrouchPunch: Array.from({ length: 2 }, () => ({ width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 })),
  storyDummy: Array.from({ length: 2 }, () => ({ width: 1024, height: 1536, anchorX: 473, anchorY: 1490, scale: 0.4024556616643929 })),
  animator: Array.from({ length: 8 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  animatorHighKick: Array.from({ length: 5 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  animatorAirWheel: Array.from({ length: 6 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  animatorClawPounce: Array.from({ length: 4 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  animatorBrickPocket: Array.from({ length: 6 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  animatorEdgeReturn: Array.from({ length: 5 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  animatorStandingBite: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  animatorCrouchingBite: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  animatorHopDart: Array.from({ length: 4 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  animatorHopRise: Array.from({ length: 4 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  animatorBrick: [{ width: 432, height: 360, anchorX: 216, anchorY: 180, scale: 0.173 }],
  grandma: Array.from({ length: 12 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  grandmaNearPalm: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  grandmaFarPalm: Array.from({ length: 2 }, (_, i) => ({ width: 700 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  grandmaDoublePalm: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  grandmaScuff: Array.from({ length: 2 }, (_, i) => ({ width: 900 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  grandmaBoot: Array.from({ length: 2 }, (_, i) => ({ width: 900 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  grandmaLowPalm: Array.from({ length: 2 }, (_, i) => ({ width: 950 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  grandmaLowNudge: Array.from({ length: 2 }, (_, i) => ({ width: 900 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  bandit: Array.from({ length: 12 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelika: Array.from({ length: 12 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelikaFarBackhand: Array.from({ length: 3 }, (_, i) => ({ width: 480 + i, height: 390 + i, anchorX: 48 + i, anchorY: 380 + i, scale: 0.4 })),
  angelikaToeNudge: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelikaCrouchShoo: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelikaRehearsalKick: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelikaCrouchElbow: Array.from({ length: 3 }, () => ({ width: 578, height: 721, anchorX: 261.775, anchorY: 708, scale: 0.324 })),
  angelikaCrouchSlipNudge: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelikaCrouchSweep: Array.from({ length: 3 }, () => ({ width: 1088, height: 1297, anchorX: 600.048, anchorY: 1284, scale: 0.167 })),
  angelikaBackToMark: Array.from({ length: 7 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelikaStartAgain: Array.from({ length: 5 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelikaOverheadCrack: Array.from({ length: 4 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelikaLashBackhand: Array.from({ length: 4 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelikaLastDance: [
    { width: 500, height: 400, anchorX: 50, anchorY: 390, scale: 0.4 },
    { width: 501, height: 401, anchorX: 51, anchorY: 391, scale: 0.4 },
    { width: 503, height: 403, anchorX: 53, anchorY: 393, scale: 0.4 },
  ],
  angelikaShoulderBump: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelikaStarlight: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditNearStraight: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  angelikaNearPalm: Array.from({ length: 3 }, (_, i) => ({ width: 480 + i, height: 390 + i, anchorX: 48 + i, anchorY: 380 + i, scale: 0.4 })),
  banditFarStraight: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditHeavyDrop: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditShoeNudge: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditShoePress: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditLowStraight: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditLowRising: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditLowShoe: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditLowSweep: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditBellyShove: Array.from({ length: 4 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditHeadlong: Array.from({ length: 5 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditGroundWave: Array.from({ length: 4 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditSkyBelly: Array.from({ length: 5 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditTumble: Array.from({ length: 8 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditDustFx: [{ width: 920, height: 161, anchorX: 460, anchorY: 161, scale: 0.32 }],
  banditNineCan: Array.from({ length: 5 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditNineCanLeft: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditFloorTile: Array.from({ length: 7 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditSideThrow: Array.from({ length: 5 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  banditFloorTileFx: Array.from({ length: 3 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  grandmaLowRise: Array.from({ length: 2 }, (_, i) => ({ width: 980 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  grandmaLowSweep: Array.from({ length: 2 }, (_, i) => ({ width: 1010 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  slider: Array.from({ length: 11 }, (_, i) => ({ width: 500 + i, height: 400 + i, anchorX: 50 + i, anchorY: 390 + i, scale: 0.4 })),
  sliderJabs: Array.from({ length: 5 }, (_, i) => ({ width: 690, height: 920, anchorX: 263, anchorY: 903, scale: 0.72 + i / 100 })),
  sliderEncore: Array.from({ length: 5 }, (_, i) => ({ width: 740, height: 922, anchorX: 263, anchorY: 903, scale: 0.72 + i / 100 })),
  sliderScream: Array.from({ length: 3 }, (_, i) => ({ width: 690, height: 920, anchorX: 263, anchorY: 903, scale: 0.72 + i / 100 })),
  sliderScreamCross: [{ width: 1254, height: 1254, anchorX: 583, anchorY: 638, scale: 0.0195 }],
  sliderCrouchJab: Array.from({ length: 4 }, (_, i) => ({ width: 1011 + i, height: 1419, anchorX: 467, anchorY: 1410, scale: 0.34 + i / 100 })),
  sliderKneeSlide: Array.from({ length: 4 }, (_, i) => ({ width: 520 + i, height: 724, anchorX: 307, anchorY: 664, scale: 1.02 })),
  sliderManeWindmill: [{ width: 521, height: 724, anchorX: 245.7, anchorY: 711, scale: 0.874 }, { width: 506, height: 724, anchorX: 254.5, anchorY: 711, scale: 0.866 }, { width: 762, height: 724, anchorX: 251.8, anchorY: 711, scale: 0.87 }, { width: 572, height: 912, anchorX: 263.22, anchorY: 903, scale: 0.72 }],
  sliderHairWhirl: Array.from({ length: 4 }, () => ({ width: 572, height: 912, anchorX: 263, anchorY: 903, scale: 0.72 })),
  sliderDoublePlunge: Array.from({ length: 4 }, () => ({ width: 1113, height: 1414, anchorX: 527, anchorY: 1363, scale: 0.492 })),
  sliderHairWhirlHair: Array.from({ length: 2 }, () => ({ width: 1117, height: 887, anchorX: 292, anchorY: 869, scale: 0.78 })),
  sliderHairWhirlSpin: Array.from({ length: 2 }, () => ({ width: 626, height: 999, anchorX: 324, anchorY: 998, scale: 0.59 })),
  sliderStandingKnee: Array.from({ length: 3 }, (_, i) => ({ width: 390 + 12 * i, height: 802, anchorX: 235 + i, anchorY: 785 + i, scale: 0.848 })),
  sliderJumpingKnee: Array.from({ length: 4 }, (_, i) => ({ width: 390 + 12 * i, height: 802, anchorX: 235 + i, anchorY: 785 + i, scale: 0.858 })),
  sliderJabReact: [{ width: 281, height: 493, anchorX: 164, anchorY: 495, scale: 1.19 }],
  jab: Array.from({ length: 2 }, () => ({ width: 500, height: 530, anchorX: 164, anchorY: 495, scale: 1.19 })),
  cross: [{ width: 500, height: 530, anchorX: 228, anchorY: 495, scale: 1.19 }],
  walk: Array.from({ length: 4 }, () => ({ width: 500, height: 530, anchorX: 228, anchorY: 495, scale: 1.19 })),
  dog: Array.from({ length: 17 }, () => ({ width: 542, height: 375, anchorX: 270, anchorY: 335, scale: 1.189 })),
  dirtClod: [{ width: 78, height: 66, anchorX: 39, anchorY: 33, scale: 1.22 }],
  grandmaTicket: [{ width: 900, height: 400, anchorX: 50, anchorY: 390, scale: 0.4 }],
  grandmaQueue: [{ width: 900, height: 400, anchorX: 50, anchorY: 390, scale: 0.4 }],
  grandmaUmbrellaPop: Array.from({ length: 2 }, (_, i) => ({ width: 500 + i, height: 700 + i, anchorX: 255 + i, anchorY: 700, scale: 0.48 })),
  umbrellaClosed: [{ width: 745, height: 141, anchorX: 75, anchorY: 36, scale: 0.375 }],
  umbrellaOpen: [{ width: 723, height: 673, anchorX: 366, anchorY: 604, scale: 0.399 }],
  grandmaTrolleyRide: [{ width: 483, height: 712, anchorX: 272, anchorY: 707, scale: 0.495 }, { width: 501, height: 675, anchorX: 208, anchorY: 670, scale: 0.455 }, { width: 817, height: 1364, anchorX: 425, anchorY: 1357, scale: 0.25 }],
  grandmaTrolleyWrap: [{ width: 483, height: 712, anchorX: 272, anchorY: 707, scale: 0.495 }, { width: 736, height: 671, anchorX: 406, anchorY: 666, scale: 0.48 }, { width: 543, height: 664, anchorX: 228, anchorY: 659, scale: 0.485 }],
  trolley: [{ width: 1436, height: 997, anchorX: 457, anchorY: 999, scale: 0.30796752 }],
  grandmaStoolBackflip: Array.from({ length: 10 }, () => ({ width: 503, height: 660, anchorX: 250, anchorY: 655, scale: 0.469 })),
  grandmaLowTumble: Array.from({ length: 9 }, () => ({ width: 320, height: 406, anchorX: 159, anchorY: 401, scale: 0.484 })),
  ticketProjectile: [{ width: 410, height: 452, anchorX: 205, anchorY: 226, scale: 0.2 }],
  stoolProjectile: [{ width: 867, height: 942, anchorX: 438, anchorY: 469, scale: 0.209402 }],
  banditWaveFx: [{ width: 694, height: 133, anchorX: 347, anchorY: 133, scale: 0.333333 }],
  grandmaUmbrellaFlight: Array.from({ length: 4 }, () => ({ width: 410, height: 576, anchorX: 153, anchorY: 571, scale: 0.483 })),
  grandmaUmbrellaPoke: Array.from({ length: 3 }, () => ({ width: 455, height: 705, anchorX: 255, anchorY: 700, scale: 0.48 })),
  grandmaUmbrellaBoomerang: Array.from({ length: 4 }, () => ({ width: 455, height: 705, anchorX: 255, anchorY: 700, scale: 0.48 })),
  angelikaHotSet: Array.from({ length: 4 }, () => ({ width: 500, height: 700, anchorX: 250, anchorY: 690, scale: 0.44 })),
  angelikaHotSetSpikes: Array.from({ length: 3 }, () => ({ width: 500, height: 100, anchorX: 250, anchorY: 50, scale: 1 })),
};
function standing(worker = false): Fight {
  const s = createFight('street', true); s.phase = 'fighting'; s.countdown = 0; s.training.dummy = 'idle'; s.aiWait = 999; s.brain.timer = 999;
  s.player.x = 600; s.worker.x = 900; s.player.stop = worker ? 99 : 0; s.worker.stop = worker ? 0 : 99;
  return s;
}
const near = (a: [number, number], b: [number, number], eps = 1e-9): void => { assert.ok(Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps, `${a} ≠ ${b}`); };
function run(id: string, seconds: number): { fight: Fight; events: FightEvent[] } {
  const scenario = scenarios.find(s => s.id === id)!;
  const fight = createScenarioFight(scenario);
  const events: FightEvent[] = [];
  for (let tick = 0; tick < Math.round(seconds / STEP); tick++) {
    for (const beat of appliesAt(scenario, tick)) beat.apply?.(fight);
    stepFight(fight, scriptedInput(scenario, tick), STEP);
    events.push(...fight.events);
  }
  return { fight, events };
}

test('fighterSprites keeps the Canvas 2D transform contract: feet at the anchor, tilt around the pivot, mirrored worker', () => {
  const s = standing(), boxer = s.player, worker = s.worker;
  let [sprite] = fighterSprites(boxer, false, manifest, 1, s.ending, false);
  assert.equal(sprite.category, 'boxer'); assert.equal(sprite.index, 0); assert.equal(sprite.pose, 0);
  assert.equal(sprite.facing, 1); assert.equal(sprite.squash, 1); assert.equal(sprite.alpha, 1); assert.equal(sprite.hurt, false);
  near(apply(spriteMatrix(sprite), sprite.frame.anchorX, sprite.frame.anchorY), [600, 820]);
  [sprite] = fighterSprites(worker, true, manifest, 1, s.ending, false);
  assert.equal(sprite.category, 'worker'); assert.equal(sprite.facing, -worker.facing, 'the worker set is mirrored relative to the model facing');
  assert.ok(Math.abs(sprite.breath) <= 2, 'the worker breathes while idle');
  near(apply(spriteMatrix(sprite), sprite.frame.anchorX, sprite.frame.anchorY - sprite.breath), [900, 820]);
  [sprite] = fighterSprites(boxer, false, manifest, 1, s.ending, true);
  assert.equal(sprite.breath, 0); assert.equal(sprite.rotation, 0);

  // A light hit reaction tilts the boxer: the pivot (offsetX, -220) stays fixed and the feet move by offsetX.
  s.player.reaction = 'light'; s.player.stun = .3; s.player.hurt = .28; s.player.y = 0;
  [sprite] = fighterSprites(boxer, false, manifest, 1, s.ending, false);
  assert.equal(sprite.hurt, true); assert.ok(sprite.rotation < 0); assert.ok(sprite.offsetX < 0);
  // T(offsetX, -220) · R(rot) · T(0, 220) is a rotation about the pivot (offsetX, -220): the pivot stays put, the feet swing.
  near(apply(multiply(multiply(translation(sprite.offsetX, -220), rotation(sprite.rotation)), translation(0, 220)), 0, -220), [sprite.offsetX, -220]);
  near(apply(spriteMatrix(sprite), sprite.frame.anchorX, sprite.frame.anchorY), [600 + sprite.offsetX - 220 * Math.sin(sprite.rotation), 820 - 220 + 220 * Math.cos(sprite.rotation)]);

  // The worker's spin squeezes the drawing horizontally and flips its sign; reduced motion keeps it upright.
  worker.action = { kind: 'spin', time: 1.3, connected: false };
  const [spin] = fighterSprites(worker, true, manifest, 1, s.ending, false);
  assert.ok(Math.abs(spin.squash) >= .25 && Math.abs(spin.squash) < 1);
  assert.ok(spin.offsetX < 0 && spin.rotation < 0, 'the worker lunge is mirrored with the set');
  assert.equal(fighterSprites(worker, true, manifest, 1, s.ending, true)[0].squash, 1);
  assert.equal(workerPose(worker), spin.pose);
});

test('fighterSprites reproduces the documented operation order of the Canvas 2D renderer', () => {
  const reference = (d: SpriteDraw): number[] => {
    let m = translation(d.x, d.y);
    m = multiply(m, scaling(d.facing * d.squash, 1));
    m = multiply(m, translation(d.offsetX, -220));
    m = multiply(m, rotation(d.rotation));
    m = multiply(m, translation(0, 220));
    m = multiply(m, scaling(d.frame.scale, d.frame.scale));
    return multiply(m, translation(-d.frame.anchorX, -d.frame.anchorY + d.breath));
  };
  const s = standing();
  s.worker.action = { kind: 'spin', time: 1.2, connected: false };
  s.player.action = { kind: 'jab', time: .05, connected: false };
  for (const f of [s.player, s.worker]) for (const worker of [false, true]) for (const reduced of [false, true]) {
    for (const sprite of fighterSprites(f, worker, manifest, 2.5, s.ending, reduced)) {
      const a = spriteMatrix(sprite), b = reference(sprite);
      for (let i = 0; i < 9; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-12);
    }
  }
});

test('the defeated blend draws pose 6 and 11 with complementary alpha and the fall tilt', () => {
  const s = standing();
  const fallen: Fight['ending'] = { result: 'win', reason: 'ko', stage: 'fall', elapsed: .2 };
  Object.assign(s.worker, { x: 1300, hp: 0, reaction: 'down', y: 30, vy: -300 });
  s.ending = fallen;
  let sprites = fighterSprites(s.worker, true, manifest, 1, s.ending, false);
  assert.deepEqual(sprites.map(x => [x.index, x.pose]), [[6, 6], [11, 11]]);
  assert.ok(Math.abs(sprites[0].alpha + sprites[1].alpha - 1) < 1e-12); assert.ok(sprites[0].rotation > 0); assert.equal(sprites[1].rotation, 0);
  assert.ok(Math.abs(sprites[0].x - (1300 - 50 * .2 / .7)) < 1e-9, 'the falling body slides towards the arena centre with the fall progress');
  near(apply(spriteMatrix(sprites[1]), sprites[1].frame.anchorX, sprites[1].frame.anchorY), [sprites[1].x, 820 - s.worker.y], 1e-9);
  near(apply(spriteMatrix(sprites[0]), sprites[0].frame.anchorX, sprites[0].frame.anchorY), [sprites[0].x - 220 * Math.sin(sprites[0].rotation), 820 - s.worker.y - 220 + 220 * Math.cos(sprites[0].rotation)], 1e-9);
  Object.assign(s.worker, { y: 0, vy: 0 });
  sprites = fighterSprites(s.worker, true, manifest, 1, s.ending, false);
  assert.deepEqual(sprites.map(x => x.index), [11]); assert.equal(sprites[0].alpha, 1);
  Object.assign(s.player, { hp: 0, reaction: 'down', y: 50, vy: -400 });
  sprites = fighterSprites(s.player, false, manifest, 1, s.ending, false);
  assert.equal(sprites.length, 2); assert.ok(sprites[0].rotation < 0, 'the boxer falls the other way');
  assert.equal(fighterSprites(s.player, false, manifest, 1, s.ending, true)[0].rotation, 0);
});

test('scenarios reach their key beats through the production model', () => {
  for (const scenario of scenarios) {
    const fight = createScenarioFight(scenario);
    assert.equal(fight.phase, 'fighting'); assert.equal(fight.training.dummy, 'idle');
    assert.deepEqual(scriptedInput(scenario, 0), idleInput());
    assert.ok(durationTicks(scenario) > 60);
    for (const key of scenario.keys) assert.ok(key < durationTicks(scenario), `${scenario.id}: key ${key}`);
  }
  assert.equal(new Set(scenarios.map(s => s.id)).size, scenarios.length);
  const jabs = run('jabs', 2.8);
  assert.ok(jabs.events.filter(e => e.type === 'hit').length >= 2); assert.ok(jabs.fight.hits >= 2);
  assert.deepEqual(jabs.events.filter(e => e.type === 'hit').map(e => e.attack), ['jab', 'cross', 'heavy']);
  const hooks = run('hooks', 2.6);
  assert.deepEqual(hooks.events.filter(e => e.type === 'hit').map(e => e.attack), ['heavy', 'heavy']);
  const launch = run('launch', 3.6);
  assert.ok(launch.fight.worker.y > 0 || launch.events.some(e => e.type === 'land' && e.target === 'worker'));
  const ko = run('ko', 4.6);
  assert.equal(ko.fight.phase, 'win'); assert.equal(ko.fight.ending?.reason, 'ko'); assert.ok(ko.events.some(e => e.type === 'finish'));
  const slide = run('slide', 3);
  assert.ok(slide.fight.player.x - 600 >= 200, 'the heel slide travels about 220 px');
  assert.ok(slide.events.some(e => e.type === 'hit' && e.attack === 'heelSlide'));
  const spin = run('spin', 4.5);
  assert.ok(spin.events.some(e => e.type === 'hit' && e.attack === 'spin'));
  const worker = run('worker', 5.2);
  for (const kind of ['poke', 'sweep', 'shove', 'lowHigh']) assert.ok(worker.events.some(e => e.attack === kind), kind);
  for (const id of ['wall-left', 'wall-right']) assert.ok(run(id, 3).events.some(e => e.type === 'hit'));
  assert.equal(run('wall-right', 3).fight.player.facing, -1);
});

test('the jump-over scenario really swaps sides: the boxer crosses over the worker in the air, lands right of him and jabs mirrored', () => {
  const scenario = scenarios.find(s => s.id === 'switch')!;
  const fight = createScenarioFight(scenario);
  assert.equal(fight.player.facing, 1);
  let flippedAt = -1, maxY = 0;
  const events: FightEvent[] = [];
  for (let tick = 0; tick < durationTicks(scenario); tick++) {
    stepFight(fight, scriptedInput(scenario, tick), STEP);
    events.push(...fight.events);
    maxY = Math.max(maxY, fight.player.y);
    const facing: number = fight.player.facing;
    if (flippedAt < 0 && facing === -1) { flippedAt = tick; assert.ok(fight.player.y > 125, 'the sprite mirrors while still above the worker'); }
  }
  assert.ok(maxY > 200, `jump height ${maxY}`);
  assert.ok(flippedAt > 0 && flippedAt * STEP < 1.6, `flipped at ${flippedAt * STEP}`);
  assert.ok(fight.player.x > fight.worker.x); assert.equal(fight.player.facing, -1); assert.equal(fight.player.y, 0);
  const jab = events.find(e => e.type === 'hit' && e.attack === 'jab');
  assert.ok(jab && jab.direction === -1, 'the jab after the switch travels left');
});

test('light settings validate completely and keep or drop the preset label correctly', () => {
  for (const preset of Object.values(lightPresets)) assert.deepEqual(validateLightSettings(preset), preset);
  assert.equal(withLightChange(lightPresets.moderate, {}).preset, 'moderate');
  assert.deepEqual(withLightChange(lightPresets.off, { preset: 'strong' }), lightPresets.strong, 'naming a preset applies it');
  assert.equal(withLightChange(lightPresets.off, { preset: 'strong', contact: false }).preset, 'custom');
  assert.equal(withLightChange(lightPresets.off, { preset: 'strong', contact: false }).moving, true);
  assert.deepEqual(withLightChange(lightPresets.off, { preset: 'custom' }), lightPresets.off, 'an unknown or custom preset keeps the current values');
  const changed = withLightChange(lightPresets.moderate, { ambient: .5 });
  assert.equal(changed.preset, 'custom'); assert.equal(changed.ambient, .5); assert.equal(changed.point.radius, lightPresets.moderate.point.radius);
  assert.equal(withLightChange(changed, { ambient: lightPresets.moderate.ambient }).preset, 'moderate');
  const bad: unknown[] = [
    null, {}, { ...lightPresets.moderate, ambient: Number.NaN }, { ...lightPresets.moderate, maxLight: 3 }, { ...lightPresets.moderate, minLight: .9, maxLight: .5 },
    { ...lightPresets.moderate, preset: 'neon' }, { ...lightPresets.moderate, moving: 'yes' }, { ...lightPresets.moderate, point: { ...lightPresets.moderate.point, radius: 10 } },
    { ...lightPresets.moderate, directional: { ...lightPresets.moderate.directional, elevation: 95 } }, { ...lightPresets.moderate, contact: undefined },
  ];
  for (const value of bad) assert.throws(() => validateLightSettings(value), RangeError, JSON.stringify(value));
  assert.throws(() => validateLightSettings({ ...lightPresets.off, point: { x: 1 } }), RangeError);
});

test('the CPU reference lighting is mirrored, clamped and neutral when off', () => {
  const off = resolveLights(lightPresets.off, 1, null);
  assert.deepEqual(off.points, []); assert.deepEqual(shade(off, arenaSurface(400, 300), 1, 0), [1, 1, 1]);
  const base: PointLight = { x: 900, height: 300, depth: .5, intensity: 2, radius: 900, warmth: .5 };
  const settings: LightSettings = { ...lightPresets.moderate, preset: 'custom', enabled: true, ambient: .4, minLight: .2, maxLight: 1.05, normalStrength: 1, point: base, moving: false, contact: false, directional: { ...lightPresets.moderate.directional, intensity: 0 } };
  const lights = resolveLights(settings, 0, null);
  assert.equal(lights.points.length, 1); assert.deepEqual(lights.points[0].position, [900, 300, .5 * MAX_DEPTH]);
  // The source normal is the same drawing; the mirror flag turns it with the sprite.
  const surface = fighterSurface(700, 500, [.6, -.2, .77], 1), mirrorAboutLight = fighterSurface(1100, 500, [.6, -.2, .77], -1);
  assert.deepEqual(surface.normal, [.6, .2, .77]); assert.deepEqual(mirrorAboutLight.normal, [-.6, .2, .77]);
  const a = shade(lights, surface, 1, .35), b = shade(lights, mirrorAboutLight, 1, .35);
  // Mirroring the whole scene about the light must give the same factor.
  near([a[0], a[1]], [b[0], b[1]], 1e-12); assert.ok(Math.abs(a[2] - b[2]) < 1e-12);
  // A normal turned away from the light is darker than one turned towards it.
  const away = shade(lights, fighterSurface(1100, 500, [.6, -.2, .77], 1), 1, .35);
  assert.ok(away[0] < b[0]);
  const front = { ...base, depth: .95, intensity: 4 };
  const bright = shade(resolveLights({ ...settings, ambient: 1, point: front }, 0, front), surface, 0, .35);
  assert.deepEqual(bright, [1.05, 1.05, 1.05], 'the ceiling protects cloth from blowing out');
  const behind = shade(resolveLights({ ...settings, ambient: 0, point: { ...base, depth: .5, intensity: 4 } }, 0, null), surface, 0, 0);
  assert.deepEqual(behind, [.2, .2, .2], 'a light behind a camera-facing surface adds nothing');
  const dark = shade(resolveLights({ ...settings, ambient: 0, point: { ...base, intensity: 0 }, directional: { ...settings.directional, intensity: 1, elevation: 90 } }, 0, null), fighterSurface(10, 10, [0, 1, 0], 1), 1, 0);
  assert.deepEqual(dark, [.2, .2, .2], 'the floor keeps contours readable');
  const flat = shade(lights, surface, 0, .35), strong = shade(lights, surface, 1, .35);
  assert.notDeepEqual(flat, strong, 'normal strength changes the sprite shading');
  const v = directionalVector({ azimuth: 0, elevation: 30 });
  assert.ok(Math.abs(v[0] - Math.cos(Math.PI / 6)) < 1e-12 && Math.abs(v[1] - .5) < 1e-12 && v[2] === 0);
  near(directionalVector({ azimuth: 90, elevation: 0 }).slice(0, 2) as [number, number], [0, 0], 1e-12); assert.equal(directionalVector({ azimuth: 90, elevation: 0 })[2], 1);
  const left = directionalVector({ azimuth: 180, elevation: 45 });
  assert.ok(Math.abs(left[0] + Math.SQRT1_2) < 1e-12 && Math.abs(left[1] - Math.SQRT1_2) < 1e-12 && Math.abs(left[2]) < 1e-12);
});

test('the moving source sweeps the yard on the fight clock and the contact flash follows real events', () => {
  const point = lightPresets.strong.point;
  let min = Infinity, max = -Infinity;
  for (let t = 0; t < 7; t += .05) { const x = movingPoint(point, t).x; min = Math.min(min, x); max = Math.max(max, x); }
  assert.equal(min, 180); assert.equal(max, 1420); assert.equal(movingPoint(point, 0).x, 180); assert.deepEqual(movingPoint(point, 7), movingPoint(point, 0));
  assert.equal(movingPoint(point, 1.75).x, 800); assert.equal(movingPoint(point, 3.5).x, 1420);
  assert.equal(resolveLights({ ...lightPresets.strong, moving: false }, 1.75, null).points[0].position[0], point.x);
  assert.equal(resolveLights({ ...lightPresets.strong, moving: true }, 1.75, null).points[0].position[0], 800);
  const contact = new ContactLight();
  assert.equal(contact.light(), null);
  const hit: FightEvent = { type: 'hit', target: 'worker', x: 850, y: 420, power: 8 };
  contact.events([hit], false); assert.equal(contact.level, 0, 'the separate switch and reduced motion keep the flash off');
  contact.events([hit], true); assert.equal(contact.level, 1); assert.equal(contact.peak, 1);
  assert.deepEqual(contact.light(), { x: 850, height: 420, depth: FIGHTER_DEPTH / MAX_DEPTH, intensity: .9, radius: 220, warmth: .9 });
  contact.events([{ type: 'block', target: 'player', x: 1, y: 1, power: 1 }], true); assert.equal(contact.level, 1, 'a weaker event does not dim a fresh flash');
  contact.events([{ type: 'break', target: 'worker', x: 2, y: 2, power: 1 }], true); assert.equal(contact.level, 1.2); assert.equal(contact.x, 2);
  contact.update(.04); assert.ok(Math.abs(contact.level - 1.2 + .04 / .12) < 1e-9); contact.update(1); assert.equal(contact.level, 0); assert.equal(contact.light(), null);
  assert.equal(contact.peak, 1.2, 'the peak outlives the flash'); contact.reset(); assert.equal(contact.peak, 0);
  contact.events([{ type: 'jump', target: 'player', x: 3, y: 3, power: 0 }], true); assert.equal(contact.level, 0, 'jumps do not flash');
  const resolved = resolveLights(lightPresets.moderate, 0, contact.light() ?? { ...lightPresets.moderate.point, intensity: 2 });
  assert.ok(resolved.points.length <= 3);
  assert.equal(resolveLights(lightPresets.off, 0, { ...lightPresets.moderate.point, intensity: 2 }).points.length, 0, 'lighting off ignores the flash');
});

test('procedural normals come from the silhouette only, mirror with it and never depend on the drawing inside', () => {
  const w = 64, h = 40, rgba = new Uint8ClampedArray(w * h * 4);
  const disc = (data: Uint8ClampedArray, cx: number, cy: number, r: number, shade: number): void => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x - cx, y - cy) <= r) { const i = (y * w + x) * 4; data[i] = shade; data[i + 1] = shade / 2; data[i + 2] = 0; data[i + 3] = 255; }
  };
  disc(rgba, 31.5, 20, 15, 200);
  const map = normalMap(w, h, rgba, 12), at = (x: number, y: number): [number, number] => { const i = (y * w + x) * 2; return [map.data[i]!, map.data[i + 1]!]; };
  assert.equal(map.width, w); assert.equal(map.height, h); assert.equal(map.data.length, w * h * 2);
  assert.deepEqual(at(31, 20), [128, 128], 'the centre faces the camera'); assert.deepEqual(at(32, 20), [128, 128]);
  assert.ok(at(18, 20)[0] < 110, `left rim faces left: ${at(18, 20)}`); assert.ok(at(45, 20)[0] > 146, `right rim faces right: ${at(45, 20)}`);
  assert.ok(at(31, 6)[1] < 110, `top rim faces up: ${at(31, 6)}`); assert.ok(at(32, 34)[1] > 146, `bottom rim faces down: ${at(32, 34)}`);
  assert.deepEqual(at(31, 6), at(32, 6), 'symmetric about the centre');
  assert.deepEqual(at(0, 0), [128, 128], 'far transparent pixels stay flat');
  assert.deepEqual(at(15, 20), at(17, 20), 'transparent rim pixels inherit the nearest body normal instead of fading to flat');
  assert.deepEqual(at(12, 20), [128, 128], 'transparent pixels beyond the filter reach stay flat');
  // Luminance and inner detail never enter the normal.
  const textured = new Uint8ClampedArray(rgba); for (let i = 0; i < textured.length; i += 4) if (textured[i + 3]) { textured[i] = (i * 7) % 256; textured[i + 1] = 0; textured[i + 2] = 255; }
  assert.deepEqual(normalMap(w, h, textured, 12).data, map.data);
  // Mirroring the drawing mirrors the normals, exactly and deterministically.
  const mirrored = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mirrored.set(rgba.subarray((y * w + x) * 4, (y * w + x) * 4 + 4), (y * w + (w - 1 - x)) * 4);
  const flipped = normalMap(w, h, mirrored, 12);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = at(x, y), b = [flipped.data[(y * w + (w - 1 - x)) * 2]!, flipped.data[(y * w + (w - 1 - x)) * 2 + 1]!] as [number, number];
    if (rgba[(y * w + x) * 4 + 3]) assert.ok(Math.abs(a[0] - (256 - b[0])) <= 1 && a[1] === b[1], `body (${x},${y}): ${a} vs ${b}`);
    else if (Math.hypot(x - 31.5, y - 20) > 18.5) assert.deepEqual(at(x, y), [128, 128], `beyond the filter reach (${x},${y})`);
  }
  assert.deepEqual(normalMap(w, h, rgba, 12).data, map.data);
  assert.deepEqual(normalMap(w, h, textured.map((v, i) => i % 4 === 3 ? 0 : v), 12).data, new Uint8Array(w * h * 2).fill(128), 'a fully transparent drawing is flat');
  assert.throws(() => normalMap(0, h, rgba, 12), RangeError); assert.throws(() => normalMap(w, h, rgba, 0), RangeError);
});

test('the 2.5D arena separates wall from floor and keeps fighter depth constant', () => {
  assert.deepEqual([ARENA.width, ARENA.height, ARENA.ground], [combatData.arena.width, combatData.arena.height, combatData.arena.ground]);
  assert.equal(FIGHTER_DEPTH, floorDepth(ARENA.ground)); assert.equal(MAX_DEPTH, floorDepth(ARENA.height));
  const wall = arenaSurface(300, 200), floor = arenaSurface(300, 880), seam = arenaSurface(300, ARENA.wallBase);
  assert.deepEqual(wall.normal, [0, 0, 1]); assert.deepEqual(wall.position, [300, ARENA.wallBase - 200, 0]);
  assert.deepEqual(floor.normal, [0, 1, 0]); assert.deepEqual(floor.position, [300, 0, floorDepth(880)]);
  assert.ok(Math.abs(seam.normal[1] - Math.SQRT1_2) < 1e-9 && Math.abs(seam.normal[2] - Math.SQRT1_2) < 1e-9);
  assert.deepEqual(fighterSurface(500, 600, [.3, .4, .87], 1).normal, [.3, -.4, .87]);
  assert.deepEqual(fighterSurface(500, 600, [.3, .4, .87], -1).normal, [-.3, -.4, .87]);
  assert.deepEqual(fighterSurface(500, 600, [.3, .4, .87], 1).position, [500, ARENA.ground - 600, FIGHTER_DEPTH]);
});

test('shader sources are complete GLSL ES 3.00 with the shared constants and no template hazards', () => {
  assert.ok(shaderSources.vertex.startsWith('#version 300 es\n')); assert.ok(shaderSources.fragment.startsWith('#version 300 es\n'));
  assert.ok(!shaderSources.fragment.includes('`') && !shaderSources.vertex.includes('`'));
  for (const name of ['u_matrix', 'u_size', 'u_shake']) assert.match(shaderSources.vertex, new RegExp(`uniform \\w+ ${name};`), name);
  for (const name of ['u_albedo', 'u_normal', 'u_layer', 'u_debug', 'u_mirror', 'u_alpha', 'u_hurt', 'u_depth', 'u_ambient', 'u_minLight', 'u_maxLight', 'u_normalStrength', 'u_pointCount', 'u_pointPos', 'u_pointParams', 'u_pointColor', 'u_dirDir', 'u_dirColor', 'u_shadow']) {
    assert.match(shaderSources.fragment, new RegExp(`uniform \\w+ ${name}(\\[\\d+\\]|;| )`), name);
  }
  assert.ok(shaderSources.fragment.includes(`const float GROUND = ${ARENA.ground}.0;`));
  assert.ok(shaderSources.fragment.includes(`const float WALL_BASE = ${ARENA.wallBase}.0;`));
  assert.ok(shaderSources.fragment.includes('vec3 lighting(vec3 p, vec3 n, float strength, float wrap)'));
  assert.ok(shaderSources.fragment.includes('lighting(p, n, 1.0, 0.0)'));
  assert.ok(shaderSources.fragment.includes('u_normalStrength, WRAP)'));
  assert.ok(shaderSources.vertex.includes(`${ARENA.width / 2}.0`) && shaderSources.vertex.includes(`${ARENA.height / 2}.0`));
  assert.ok(shaderSources.fragment.includes('vec4(color * a, a)'), 'sprites leave the shader premultiplied');
});

test('matrix helpers compose like successive Canvas 2D calls', () => {
  const m = multiply(multiply(translation(10, 20), rotation(Math.PI / 2)), scaling(2, 3));
  near(apply(m, 1, 0), [10, 22]); near(apply(m, 0, 1), [7, 20]);
  near(apply(multiply(translation(1, 2), translation(3, 4)), 0, 0), [4, 6]);
});
