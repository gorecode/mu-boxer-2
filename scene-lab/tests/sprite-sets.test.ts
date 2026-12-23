import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANIMATOR_ATTACK_IDS, ANGELIKA_ATTACK_IDS, ATTACK_IDS, BANDIT_ATTACK_IDS, GRANDMA_ATTACK_IDS, OFFICER_ATTACK_IDS, SLIDER_ATTACK_IDS, WORKER_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createFight } from '../src/fight/model.ts';
import { moves, poseLimit } from '../src/fight/moves.ts';
import { idleFallbackSprite, spriteSelection, walkStride } from '../src/fight/boxer-animation.ts';
import { animatorClipPoseLimit, animatorClipSets, angelikaClipPoseLimit, angelikaClipSets, banditClipPoseLimit, banditClipSets, grandmaClipPoseLimit, grandmaClipSets, officerClipPoseLimit, officerClipSets, poseLimit as setPoseLimit, SpriteManifestError, spriteCategories, spriteSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

type RawManifest = Record<string, { width: number; height: number; anchorX: number; anchorY: number; scale: number; visibleBounds?: number[] }[]>;
const runtimeManifest = manifestJson as RawManifest;

test('the runtime manifest is the registered composition and every frame carries finite metadata', () => {
  const manifest = validateSpriteManifest(runtimeManifest);
  assert.deepEqual(manifest, runtimeManifest);
  assert.deepEqual(spriteCategories, ['boxer', 'worker', 'officer', 'officerLight', 'officerCrouchKick', 'officerSweep', 'officerLeadKick', 'officerRearKick', 'officerCrouchPunch', 'storyDummy', 'animator', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorEdgeReturn', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorHopDart', 'animatorHopRise', 'grandma', 'grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowRise', 'bandit', 'angelika', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaLowNudge', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'slider', 'sliderJabs', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderManeWindmill', 'sliderScreamCross', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderDoublePlunge', 'sliderHairWhirlHair', 'sliderHairWhirlSpin', 'sliderStandingKnee', 'sliderJumpingKnee', 'sliderJabReact', 'animatorBrick', 'dog', 'jab', 'cross', 'walk', 'dirtClod', 'ticketProjectile']);
  assert.deepEqual(spriteCategories, ['boxer', 'worker', 'officer', 'officerLight', 'officerCrouchKick', 'officerSweep', 'officerLeadKick', 'officerRearKick', 'officerCrouchPunch', 'storyDummy', 'animator', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorEdgeReturn', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorHopDart', 'animatorHopRise', 'grandma', 'grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowRise', 'bandit', 'angelika', 'angelikaNearPalm', 'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaLowNudge', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'slider', 'sliderJabs', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderManeWindmill', 'sliderScreamCross', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderDoublePlunge', 'sliderHairWhirlHair', 'sliderHairWhirlSpin', 'sliderStandingKnee', 'sliderJumpingKnee', 'sliderJabReact', 'animatorBrick', 'dog', 'jab', 'cross', 'walk', 'dirtClod', 'ticketProjectile']);
  for (const category of spriteCategories) {
    assert.equal(manifest[category].length, spriteSets[category].count, category);
    for (const frame of manifest[category]) {
      assert.ok(frame.width > 0 && frame.height > 0 && frame.scale > 0 && frame.scale <= 3, category);
    }
  }
});

test('every move cel and every extra fighter drawing has a registered picture', () => {
  const manifest = validateSpriteManifest(runtimeManifest);
  for (const kind of ATTACK_IDS) {
    const worker = WORKER_ATTACK_IDS.includes(kind), officer = OFFICER_ATTACK_IDS.includes(kind), animator = ANIMATOR_ATTACK_IDS.includes(kind), slider = SLIDER_ATTACK_IDS.includes(kind), grandma = GRANDMA_ATTACK_IDS.includes(kind), bandit = BANDIT_ATTACK_IDS.includes(kind), angelika = ANGELIKA_ATTACK_IDS.includes(kind);
    const category = angelika ? 'angelika' : bandit ? 'bandit' : grandma ? 'grandma' : slider ? 'slider' : animator ? 'animator' : officer ? 'officer' : worker ? 'worker' : 'boxer';
    const clipCategory = kind === 'sliderEncore' ? 'sliderEncore'
      : kind === 'sliderCrouchJab' ? 'sliderCrouchJab'
      : kind === 'sliderKneeSlide' ? 'sliderKneeSlide'
      : kind === 'sliderScream' ? 'sliderScream'
      : kind === 'sliderHairWhirl' ? 'sliderHairWhirl'
      : kind === 'sliderDoublePlunge' ? 'sliderDoublePlunge'
      : kind === 'sliderKnee' ? 'sliderStandingKnee'
      : kind === 'sliderKneeJump' ? 'sliderJumpingKnee'
      : angelika ? angelikaClipSets[kind as keyof typeof angelikaClipSets] ?? 'angelika'
      : bandit ? banditClipSets[kind as keyof typeof banditClipSets] ?? 'bandit'
      : grandma ? grandmaClipSets[kind as keyof typeof grandmaClipSets] ?? 'grandma'
      : slider ? 'sliderJabs'
      : officer ? officerClipSets[kind as keyof typeof officerClipSets] ?? 'officer'
      : animator ? animatorClipSets[kind as keyof typeof animatorClipSets] ?? 'animator'
      : angelika ? angelikaClipSets[kind as keyof typeof angelikaClipSets] ?? 'angelika' : category;
    assert.equal(poseLimit(kind), kind === 'sliderEncore' ? spriteSets.sliderEncore.count - 1 : kind === 'sliderCrouchJab' ? spriteSets.sliderCrouchJab.count - 1 : kind === 'sliderKneeSlide' ? spriteSets.sliderKneeSlide.count - 1 : kind === 'sliderScream' ? spriteSets.sliderScream.count - 1 : kind === 'sliderHairWhirl' ? spriteSets.sliderHairWhirl.count - 1 : kind === 'sliderKnee' ? spriteSets.sliderStandingKnee.count - 1 : kind === 'sliderKneeJump' ? spriteSets.sliderJumpingKnee.count - 1 : kind === 'sliderDoublePlunge' ? spriteSets.sliderDoublePlunge.count - 1 : kind === 'sliderManeWindmill' ? spriteSets.sliderManeWindmill.count - 1 : angelika ? angelikaClipPoseLimit(kind) : bandit ? banditClipPoseLimit(kind) : grandma ? grandmaClipPoseLimit(kind) : slider ? 1 : officer ? officerClipPoseLimit(kind) : animator ? animatorClipPoseLimit(kind) : setPoseLimit(worker), kind);
    for (const cel of moves[kind].cels) {
      assert.ok(cel.pose <= poseLimit(kind), `${kind}: pose ${cel.pose}`);
      const drawing = kind === 'sliderJabRight' ? cel.pose + 2 : cel.pose;
      assert.ok(manifest[clipCategory][drawing], `${kind}: pose ${cel.pose} has no drawing`);
    }
  }
  // The base pose sets are the only pose-indexed geometry; extra drawings have their own frame lists.
  for (const [category, count] of [['boxer', spriteSets.boxer.count], ['worker', spriteSets.worker.count]] as const) {
    for (const pose of Object.keys(combatData.geometry[category])) assert.ok(Number(pose) < count, `${category}.${pose}`);
  }
  // VFX sets are not fighter poses: no pose geometry may reach them, and the fighter
  // limits stay tied to the boxer/worker sets alone (the worker set now ends at walk A).
  assert.ok(!('dirtClod' in combatData.geometry));
  assert.equal(setPoseLimit(false), 27);
  assert.equal(setPoseLimit(true), 26);
  assert.equal(spriteSets.officer.count, 37);
  assert.equal(spriteSets.dog.count, 17);
  const idle = { width: 452, height: 590, anchorX: 226, anchorY: 570, scale: 1.07 };
  const walk = { width: 620, height: 648, anchorX: 310, anchorY: 608, scale: 1.07 };
  const shot = { width: 590, height: 590, anchorX: 364, anchorY: 570, scale: 1.07 };
  const fall = { width: 640, height: 590, anchorX: 226, anchorY: 570, scale: 1.07 };
  const baton = { width: 692, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 };
  // Poses 32..36 are the standing baton uppercut (#674): the draw, the sweep,
  // the follow-through, the stow and the idle stance it recovers into.
  assert.deepEqual(manifest.officer,
    [idle, idle, walk, walk, walk, walk, walk, walk, shot, shot, shot, idle, idle, idle, idle, fall, fall, idle, idle, shot, baton, baton, baton, baton, baton, baton, baton, baton, baton, baton, baton, baton, baton, baton, baton, baton, baton]);
  // The shepherd is one registered 1.189 frame table for every approved cel.
  assert.equal(manifest.dog.length, 17);
  for (const frame of manifest.dog) assert.deepEqual(frame, { width: 542, height: 375, anchorX: 270, anchorY: 335, scale: 1.189 });
  // The Animator WIP art: the five #830 base cels plus the seven approved
  // upright-walk cels, each at its pinned handoff registration (#832), the
  // three #833 guard and crouched-hit cels after the walk cels and the four
  // #842 crouching-kick cels after the defense cels.
  assert.deepEqual(manifest.animator, [
    { width: 1024, height: 1536, anchorX: 504.5, anchorY: 1516, scale: 0.414 },
    { width: 1024, height: 1536, anchorX: 504.0, anchorY: 1516, scale: 0.414 },
    { width: 1536, height: 1024, anchorX: 785, anchorY: 1005, scale: 0.422 },
    { width: 1536, height: 1024, anchorX: 645, anchorY: 1079, scale: 0.419, visibleBounds: [49, 8, 1518, 1005] },
    { width: 2172, height: 724, anchorX: 900.6111111111111, anchorY: 673, scale: 0.36, visibleBounds: [136, 125, 2043, 673] },
    { width: 951, height: 827, anchorX: 403, anchorY: 818, scale: 0.76 },
    { width: 951, height: 827, anchorX: 442, anchorY: 819, scale: 0.76 },
    { width: 951, height: 826, anchorX: 500, anchorY: 809, scale: 0.76 },
    { width: 951, height: 827, anchorX: 398, anchorY: 813, scale: 0.76 },
    { width: 1086, height: 1448, anchorX: 425, anchorY: 1378, scale: 0.45 },
    { width: 951, height: 827, anchorX: 433, anchorY: 814, scale: 0.76 },
    { width: 952, height: 826, anchorX: 453, anchorY: 803, scale: 0.76 },
    { width: 1024, height: 1536, anchorX: 504.5, anchorY: 1516, scale: 0.414 },
    { width: 1536, height: 1024, anchorX: 785, anchorY: 985, scale: 0.422 },
    { width: 1536, height: 1024, anchorX: 785, anchorY: 978, scale: 0.422 },
    { width: 633, height: 701, anchorX: 366, anchorY: 701, scale: 0.87 },
    { width: 741, height: 701, anchorX: 390, anchorY: 701, scale: 0.87 },
    { width: 864, height: 887, anchorX: 480, anchorY: 877, scale: 0.689 },
    { width: 910, height: 887, anchorX: 466, anchorY: 876, scale: 0.689 },
    { width: 721, height: 724, anchorX: 560, anchorY: 685, scale: 0.77 },
    { width: 651, height: 724, anchorX: 399, anchorY: 676, scale: 0.77 },
    { width: 988, height: 724, anchorX: 894, anchorY: 667, scale: 0.62 },
    { width: 1184, height: 724, anchorX: 1030, anchorY: 667, scale: 0.62 },
  ]);
  assert.equal(combatData.geometry.officer.length, 3);
  // The Animator two-paw claw pounce (#886): the approved idle and crouch
  // drawings alongside windup and slash in their own four-cel set.
  assert.equal(spriteSets.animatorClawPounce.count, 4);
  assert.equal(combatData.geometry.animatorClawPounce.length, 4);
  assert.deepEqual(manifest.animatorClawPounce, [
    { width: 1024, height: 1536, anchorX: 504.5, anchorY: 1516, scale: 0.414 },
    { width: 1536, height: 1024, anchorX: 785, anchorY: 1005, scale: 0.422 },
    { width: 820, height: 887, anchorX: 475, anchorY: 798, scale: 0.515 },
    { width: 954, height: 887, anchorX: 580, anchorY: 814, scale: 0.515 },
  ]);
  // The Animator standing and crouching Light bites (#907): the reused idle and
  // crouch plus the open jaw and the snapped bite in two separately registered
  // three-cel sets.
  assert.equal(spriteSets.animatorStandingBite.count, 3);
  assert.equal(spriteSets.animatorCrouchingBite.count, 3);
  assert.equal(combatData.geometry.animatorStandingBite.length, 3);
  assert.equal(combatData.geometry.animatorCrouchingBite.length, 3);
  assert.deepEqual(manifest.animatorStandingBite, [
    { width: 1024, height: 1536, anchorX: 504.5, anchorY: 1516, scale: 0.414 },
    { width: 1024, height: 1536, anchorX: 504.5, anchorY: 1516, scale: 0.414 },
    { width: 1142, height: 1378, anchorX: 588, anchorY: 1288, scale: 0.48 },
  ]);
  assert.deepEqual(manifest.animatorCrouchingBite, [
    { width: 1536, height: 1024, anchorX: 785, anchorY: 1005, scale: 0.422 },
    { width: 1536, height: 1024, anchorX: 785, anchorY: 1005, scale: 0.422 },
    { width: 1559, height: 1009, anchorX: 843, anchorY: 873, scale: 0.425 },
  ]);
  // The Animator crouch-jump bites (#916): the reused crouch and recovery tuck
  // plus the open and closed jaws of the forward dart and the rising bite in
  // two separately registered four-cel sets.
  assert.equal(spriteSets.animatorHopDart.count, 4);
  assert.equal(spriteSets.animatorHopRise.count, 4);
  assert.equal(combatData.geometry.animatorHopDart.length, 4);
  assert.equal(combatData.geometry.animatorHopRise.length, 4);
  assert.deepEqual(manifest.animatorHopDart, [
    { width: 1536, height: 1024, anchorX: 785, anchorY: 1005, scale: 0.422 },
    { width: 740, height: 842, anchorX: 414, anchorY: 822, scale: 0.445 },
    { width: 855, height: 691, anchorX: 622, anchorY: 668, scale: 0.445 },
    { width: 660, height: 815, anchorX: 234, anchorY: 796, scale: 0.49 },
  ]);
  assert.deepEqual(manifest.animatorHopRise, [
    { width: 1536, height: 1024, anchorX: 785, anchorY: 1005, scale: 0.422 },
    { width: 672, height: 740, anchorX: 390, anchorY: 717, scale: 0.457 },
    { width: 641, height: 769, anchorX: 284, anchorY: 746, scale: 0.477 },
    { width: 660, height: 815, anchorX: 234, anchorY: 796, scale: 0.49 },
  ]);
  assert.equal(combatData.geometry.animatorWalk.length, 7);
  // The Animator brick toss (#890): the reused idle plus the five throw cels
  // in one separately registered set, with the brick as an independent prop
  // sprite that carries no pose geometry.
  assert.equal(spriteSets.animatorBrickPocket.count, 6);
  assert.equal(spriteSets.animatorBrick.count, 1);
  assert.equal(combatData.geometry.animatorBrickPocket.length, 6);
  assert.ok(!('animatorBrick' in combatData.geometry));
  assert.deepEqual(manifest.animatorBrickPocket, [
    { width: 1024, height: 1536, anchorX: 504.5, anchorY: 1516, scale: 0.414 },
    { width: 768, height: 512, anchorX: 403.5, anchorY: 494, scale: 1.22 },
    { width: 768, height: 512, anchorX: 367.5, anchorY: 494, scale: 1.22 },
    { width: 1145, height: 1374, anchorX: 539, anchorY: 1283, scale: 0.48 },
    { width: 768, height: 512, anchorX: 387.5, anchorY: 493, scale: 1.22 },
    { width: 609, height: 646, anchorX: 331, anchorY: 621, scale: 0.91 },
  ]);
  assert.deepEqual(manifest.animatorBrick, [
    { width: 432, height: 360, anchorX: 216, anchorY: 180, scale: 0.173 },
  ]);
  // The Animator off-screen claw jump (#895): the reused idle and crouch, the
  // calibrated edge takeoff and the reused returning windup and strike in one
  // separately registered set.
  assert.equal(spriteSets.animatorEdgeReturn.count, 5);
  assert.equal(combatData.geometry.animatorEdgeReturn.length, 5);
  assert.deepEqual(manifest.animatorEdgeReturn, [
    { width: 1024, height: 1536, anchorX: 504.5, anchorY: 1516, scale: 0.414 },
    { width: 1536, height: 1024, anchorX: 785, anchorY: 1005, scale: 0.422 },
    { width: 660, height: 815, anchorX: 234, anchorY: 796, scale: 0.49 },
    { width: 820, height: 887, anchorX: 475, anchorY: 798, scale: 0.515 },
    { width: 954, height: 887, anchorX: 580, anchorY: 814, scale: 0.515 },
  ]);
  assert.equal(combatData.geometry.officerWalk.length, 6);
  assert.equal(combatData.geometry.officerShot.length, 3);
  assert.equal(combatData.geometry.officerShotDown.length, 1);
  assert.equal(combatData.geometry.officerBaton.length, 4);
  assert.equal(combatData.geometry.officerBatonReturn.length, 3);
  assert.equal(combatData.geometry.officerBatonUpper.length, 5);
  assert.equal(combatData.geometry.officerBatonUpperStand.length, 5);
  // The Officer light punches (#651): five approved cels in one separately
  // registered set, with the per-cel anchors that carry the approved step.
  assert.equal(spriteSets.officerLight.count, 5);
  assert.equal(combatData.geometry.officerLight.length, 5);
  assert.deepEqual(manifest.officerLight, [
    { width: 552, height: 590, anchorX: 309.5, anchorY: 570, scale: 1.07 },
    { width: 552, height: 590, anchorX: 305.5, anchorY: 570, scale: 1.07 },
    { width: 552, height: 590, anchorX: 292, anchorY: 570, scale: 1.07 },
    { width: 552, height: 590, anchorX: 326, anchorY: 570, scale: 1.07 },
    { width: 552, height: 590, anchorX: 326, anchorY: 570, scale: 1.07 },
  ]);
  // The Officer crouch kick (#680) and the grounded sweep (#681): two approved
  // cels each in separately registered sets on the shared left-facing origin.
  assert.equal(spriteSets.officerCrouchKick.count, 2);
  assert.equal(combatData.geometry.officerCrouchKick.length, 2);
  assert.equal(spriteSets.officerSweep.count, 2);
  assert.equal(combatData.geometry.officerSweep.length, 2);
  assert.deepEqual(manifest.officerCrouchKick, [
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
  ]);
  assert.deepEqual(manifest.officerSweep, [
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
  ]);
  // The Officer standing rear kick (#679): two approved cels in one separately
  // registered set on the shared left-facing origin.
  assert.equal(spriteSets.officerRearKick.count, 2);
  assert.equal(combatData.geometry.officerRearKick.length, 2);
  assert.deepEqual(manifest.officerRearKick, [
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
  ]);
  // The Officer crouch punch (#677): two approved cels in one separately
  // registered set on the shared left-facing origin.
  assert.equal(spriteSets.officerCrouchPunch.count, 2);
  assert.equal(combatData.geometry.officerCrouchPunch.length, 2);
  assert.deepEqual(manifest.officerCrouchPunch, [
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
    { width: 760, height: 590, anchorX: 466, anchorY: 570, scale: 1.07 },
  ]);
  assert.equal(combatData.geometry.jab.length, spriteSets.jab.count);
  assert.equal(combatData.geometry.walk.length, spriteSets.walk.count);
});

test('fighter selections resolve to a registered drawing for every move cel and every walk step', () => {
  const manifest = validateSpriteManifest(runtimeManifest);
  const fight = createFight('street', true, moves);
  fight.phase = 'fighting';
  for (const kind of ATTACK_IDS) {
    const worker = WORKER_ATTACK_IDS.includes(kind), officer = OFFICER_ATTACK_IDS.includes(kind), animator = ANIMATOR_ATTACK_IDS.includes(kind), slider = SLIDER_ATTACK_IDS.includes(kind), grandma = GRANDMA_ATTACK_IDS.includes(kind), bandit = BANDIT_ATTACK_IDS.includes(kind), angelika = ANGELIKA_ATTACK_IDS.includes(kind);
    const fighter = worker || animator || slider || grandma || bandit || angelika ? fight.worker : fight.player;
    let time = 0;
    for (const cel of moves[kind].cels) {
      fighter.action = { kind, time: time + cel.duration / 2, connected: false };
      // Registered fighters resolve approved clips through idle-fallback drawing;
      // the Boxer and Worker keep the shared pose selection.
      const { category, index } = officer || animator || slider || grandma || bandit
        ? idleFallbackSprite(angelika ? 'angelika' : bandit ? 'bandit' : slider ? 'slider' : animator ? 'animator' : grandma ? 'grandma' : 'officer', fighter, time, undefined, moves)
        : spriteSelection(fighter, worker, false, moves);
      assert.ok(index >= 0 && index < spriteSets[category].count, `${kind}: ${category}[${index}]`);
      assert.ok(manifest[category][index], `${kind}: ${category}[${index}] has no drawing`);
      time += cel.duration;
    }
    fighter.action = null;
  }
  // Walking draws its own four-step strip instead of the base pose set.
  const player = fight.player;
  const steps = new Set<number>();
  for (let quarter = 0; quarter < 4; quarter++) {
    player.walk = quarter * (walkStride / 4);
    const { category, index } = spriteSelection(player, false, false, moves);
    assert.equal(category, 'walk');
    assert.ok(manifest.walk[index], `walk[${index}]`);
    steps.add(index);
  }
  assert.deepEqual([...steps].sort(), [0, 1, 2, 3]);
});

test('the manifest validator rejects missing, extra and malformed records instead of casting JSON', () => {
  const mutate = (edit: (manifest: RawManifest) => void): unknown => {
    const copy = structuredClone(runtimeManifest); edit(copy); return copy;
  };
  const cases: [string, unknown][] = [
    ['missing set', mutate(m => { delete m.cross; })],
    ['extra set', mutate(m => { m.hat = []; })],
    ['missing frame', mutate(m => { m.boxer.pop(); })],
    ['extra frame', mutate(m => { m.boxer.push(m.boxer[0]); })],
    ['null entry', mutate(m => { (m.worker as unknown[])[0] = null; })],
    ['string number', mutate(m => { (m.boxer[0] as unknown as Record<string, unknown>).width = '281'; })],
    ['NaN', mutate(m => { m.boxer[0].height = NaN; })],
    ['Infinity', mutate(m => { m.boxer[0].scale = Infinity; })],
    ['zero size', mutate(m => { m.boxer[0].width = 0; })],
    ['negative height', mutate(m => { m.worker[0].height = -1; })],
    ['zero scale', mutate(m => { m.jab[0].scale = 0; })],
    ['scale too large', mutate(m => { m.cross[0].scale = 4; })],
    ['missing field', mutate(m => { delete (m.walk[0] as Partial<RawManifest['walk'][number]>).anchorY; })],
    ['unknown field', mutate(m => { (m.walk[0] as unknown as Record<string, unknown>).rotation = 0; })],
    ['NaN anchor', mutate(m => { m.jab[0].anchorX = NaN; })],
    ['bounds wrong arity', mutate(m => { m.animator[3]!.visibleBounds = [49, 8, 1518]; })],
    ['bounds outside frame', mutate(m => { m.animator[4]!.visibleBounds = [0, 125, 2173, 673]; })],
    ['bounds reversed', mutate(m => { m.animator[4]!.visibleBounds = [500, 125, 400, 673]; })],
    ['bounds non-integer', mutate(m => { m.animator[3]!.visibleBounds = [49.5, 8, 1518, 1005]; })],
  ];
  for (const [name, value] of cases) assert.throws(() => validateSpriteManifest(value), SpriteManifestError, name);
  for (const value of [null, undefined, [], 'manifest', 1, {}]) assert.throws(() => validateSpriteManifest(value), SpriteManifestError);
});
