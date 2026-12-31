import assert from 'node:assert/strict';
import { test } from 'node:test';
import rawCombat from '../src/fight/combat-data.json' with { type: 'json' };
import { combatData, ANGELIKA_ATTACK_IDS, BANDIT_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import {
  ANGELIKA_X_SCALE, BANDIT_SCALE, GRANDMA_SCALE, angelikaBitmapRowForSourceY, angelikaGeometryFamily, angelikaMoveFamily, angelikaSpriteSegmentWarp,
  calibrateFighterFrame, runtimeFighterScale, scaleAngelikaBoxes, scaleAngelikaHeight,
  scaleBoxBy, scaleBoxesBy, scaleFighterDistance,
} from '../src/fight/fighter-scale.ts';
import { SKY_BELLY_MARKER_RADIUS } from '../src/fight/sky-belly.ts';
import { tumbleAnchorDx, tumbleAnchorLift, tumbleTravel } from '../src/fight/bandit-tumble.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { moves } from '../src/fight/moves.ts';
import { boxerPose } from '../src/fight/boxer-animation.ts';
import { boxerBodyJabForSlot, fighterStandingTop } from '../src/fight/matchup-calibration.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { apply, fighterSprites, spriteMatrix, type SpriteManifest } from '../src/fight/sprite.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import type { DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';

/**
 * Runtime scale calibration of Angelika and Bandit (#1160, #1171): the approved
 * art, anchors and manifest registrations stay untouched while the shared public
 * fight path draws them larger around their floor anchors (Bandit uniformly at
 * `BANDIT_SCALE`; Angelika with segment vertical curves and `ANGELIKA_X_SCALE`
 * horizontal multiplier) and maps every hurt envelope, attack zone, root
 * advance, slide distance and walk stride by the same coordinate map. The
 * live draws keep their floor anchor and sit in Boxer's ordinary standing
 * high-jab range.
 */
const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const source = rawCombat as unknown as typeof combatData;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

const topOf = (boxes: readonly { top: number }[]): number => Math.max(...boxes.map(box => box.top));
const rawTop = (key: 'angelika' | 'bandit'): number => topOf(source.geometry[key]);

test('Angelika and Bandit calibrations raise both approved silhouettes beside Boxer with aligned standing tops', () => {
  assert.equal(RULES_IDENTITY_VERSION, 183, 'the calibration moved the rules identity');
  assert.equal(GRANDMA_SCALE, 1.35);
  assert.ok(Math.abs(ANGELIKA_X_SCALE - 1.712651) < 1e-5, `Angelika horizontal scale is derived from cutscene landmarks (${ANGELIKA_X_SCALE})`);
  assert.equal(BANDIT_SCALE, 1.32);
  assert.equal(runtimeFighterScale('angelika'), ANGELIKA_X_SCALE);
  assert.equal(runtimeFighterScale('bandit'), BANDIT_SCALE);
  assert.equal(runtimeFighterScale('grandma'), GRANDMA_SCALE);
  for (const untouched of ['boxer', 'worker', 'officer', 'animator', 'slider'] as const) {
    assert.equal(runtimeFighterScale(untouched), 1, `${untouched}: untouched runtime scale`);
  }
  const boxerTop = fighterStandingTop('boxer');
  assert.equal(boxerTop, 570);
  const angelikaTop = fighterStandingTop('angelika');
  const banditTop = fighterStandingTop('bandit');
  assert.ok(Math.abs(angelikaTop - scaleAngelikaHeight(313.7, 'stand')) < 1e-9, 'Angelika idle top follows her standing curve from 313.7');
  assert.ok(Math.abs(banditTop - 370.9 * BANDIT_SCALE) < 1e-9, 'Bandit idle top scales from 370.9');
  assert.ok(Math.abs(banditTop - 489.588) < 1e-9);
  assert.ok(angelikaTop > 493 && angelikaTop < boxerTop, 'Angelika near-Boxer standing top stays above high-jab band and below Boxer top');
  assert.ok(banditTop > 420 && banditTop < 493, 'Bandit sits above the high-jab floor below Boxer top');
  const banditRatio = banditTop / boxerTop;
  assert.ok(banditRatio > 0.855 && banditRatio < 0.862, `Bandit stands as a shorter adult (${banditRatio.toFixed(4)} of Boxer)`);
  assert.ok(banditTop < boxerTop, 'Bandit stays visibly shorter than Boxer');
  assert.ok(angelikaTop > rawTop('angelika') && banditTop > rawTop('bandit'), 'both draw larger than the uncalibrated handoff art');
});

test('every Angelika and Bandit geometry table, attack cel, advance, slide, stride and frame registration scales together', () => {
  const checkBoxes = (runtime: readonly { left: number; bottom: number; right: number; top: number }[], raw: readonly { left: number; bottom: number; right: number; top: number }[], scale: number, label: string): void => {
    assert.deepEqual(runtime, raw.map(box => scaleBoxBy(box, scale)), `${label}: measured envelopes scale together`);
  };
  const BANDIT_TABLES = ['bandit', 'banditStates', 'banditWalk', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditSideThrow'] as const;
  const checkTable = (key: keyof typeof combatData.geometry, scale: number): void => {
    const runtime = combatData.geometry[key] as unknown as readonly (readonly { left: number; bottom: number; right: number; top: number }[])[];
    const raw = source.geometry[key] as unknown as readonly (readonly { left: number; bottom: number; right: number; top: number }[])[];
    if (Array.isArray(runtime)) {
      if (runtime.length > 0 && Array.isArray(runtime[0])) {
        assert.equal(runtime.length, raw.length, `${key}: frame count`);
        runtime.forEach((boxes, index) => checkBoxes(boxes as never, raw[index]! as never, scale, `${key}[${index}]`));
      } else {
        checkBoxes(runtime as never, raw as never, scale, key);
      }
    } else {
      const entries = Object.entries(runtime as unknown as Record<string, readonly { left: number; bottom: number; right: number; top: number }[]>);
      const rawEntries = raw as unknown as Record<string, readonly { left: number; bottom: number; right: number; top: number }[]>;
      assert.deepEqual(entries.map(([pose]) => pose), Object.keys(rawEntries), `${key}: pose keys`);
      for (const [pose, boxes] of entries) checkBoxes(boxes, rawEntries[pose]!, scale, `${key}[${pose}]`);
    }
  };
  // Angelika geometry tables and move boxes run through their segment family map.
  const assertAngelikaBoxes = (runtime: readonly { left: number; bottom: number; right: number; top: number }[], raw: readonly { left: number; bottom: number; right: number; top: number }[], family: 'stand' | 'crouch' | 'ground', label: string): void => {
    assert.deepEqual(runtime, scaleAngelikaBoxes(raw, family), `${label}: measured envelopes follow the family coordinate map`);
  };
  assertAngelikaBoxes(combatData.geometry.angelika, source.geometry.angelika, 'stand', 'geometry.angelika');
  assert.deepEqual(combatData.geometry.angelikaWalk, source.geometry.angelikaWalk.map(boxes => scaleAngelikaBoxes(boxes, 'stand')), 'walk envelopes');
  for (const [pose, rawBoxes] of Object.entries(source.geometry.angelikaStates)) {
    assertAngelikaBoxes(combatData.geometry.angelikaStates[Number(pose)]!, rawBoxes!, angelikaGeometryFamily('angelikaStates', Number(pose)), `angelikaStates[${pose}]`);
  }
  for (const id of ANGELIKA_ATTACK_IDS) {
    const idKey = id as keyof typeof combatData.geometry;
    const runtimeTable = combatData.geometry[idKey] as unknown as readonly (readonly { left: number; bottom: number; right: number; top: number }[])[];
    const rawTable = source.geometry[idKey] as unknown as readonly (readonly { left: number; bottom: number; right: number; top: number }[])[];
    assert.equal(runtimeTable.length, rawTable.length, `${id}: geometry frame count`);
    runtimeTable.forEach((boxes, index) => assertAngelikaBoxes(boxes, rawTable[index]!, angelikaMoveFamily(id), `geometry.${id}[${index}]`));
    const runtime = moves[id], raw = source.moves[id]!;
    const family = angelikaMoveFamily(id);
    runtime.cels.forEach((cel, index) => {
      assert.deepEqual(cel.hit, scaleAngelikaBoxes(raw.cels[index]!.hit, family), `${id}[${index}]: hit zone follows drawn family curve`);
      assert.deepEqual(cel.hurt, scaleAngelikaBoxes(raw.cels[index]!.hurt, family), `${id}[${index}].hurt`);
    });
    if (raw.advance) assert.deepEqual(runtime.advance, raw.advance.map(value => value * ANGELIKA_X_SCALE), `${id}: advance scales horizontally`);
    assert.equal(runtime.slide, undefined, `${id}: no invented slide`);
  }

  const checkMoves = (ids: readonly (keyof typeof combatData.moves)[], scale: number): void => {
    for (const id of ids) {
      const runtime = moves[id], raw = source.moves[id]!;
      assert.equal(runtime.cels.length, raw.cels.length, `${id}: cel count`);
      runtime.cels.forEach((cel, index) => {
        const rawCel = raw.cels[index]!;
        assert.deepEqual(cel.hit, rawCel.hit.map(box => scaleBoxBy(box, scale)), `${id}[${index}]: hit zone scales with the drawn frame`);
        checkBoxes(cel.hurt, rawCel.hurt, scale, `${id}[${index}].hurt`);
      });
      if (raw.advance) assert.deepEqual(runtime.advance, raw.advance.map(value => value * scale), `${id}: advance scales with the drawn body`);
      else assert.equal(runtime.advance, undefined, `${id}: no invented advance`);
      if (raw.slide) {
        assert.ok(runtime.slide, `${id}: slide kept`);
        assert.ok(Math.abs(runtime.slide.distance - raw.slide.distance * scale) < 1e-9, `${id}: slide distance scales with the run route`);
        assert.deepEqual(runtime.slide.cels, raw.slide.cels, `${id}: slide beat clock unchanged`);
      } else {
        assert.equal(runtime.slide, undefined, `${id}: no invented slide`);
      }
    }
  };
  for (const key of BANDIT_TABLES) checkTable(key, BANDIT_SCALE);
  checkMoves(BANDIT_ATTACK_IDS, BANDIT_SCALE);

  assert.equal(FIGHTERS.descriptor('angelika').art.walk!.stride, scaleFighterDistance('angelika', 112));
  assert.equal(FIGHTERS.descriptor('angelika').art.walk!.stride, 112 * ANGELIKA_X_SCALE);
  assert.equal(FIGHTERS.descriptor('bandit').art.walk!.stride, scaleFighterDistance('bandit', 144));
  assert.equal(FIGHTERS.descriptor('bandit').art.walk!.stride, 190.08);
  assert.equal(FIGHTERS.descriptor('grandma').art.walk!.stride, 216);

  assert.ok(Math.abs(tumbleTravel(0.44) - 416.176 * BANDIT_SCALE) < 1e-9, 'Tumble root travel scales with Bandit');
  assert.ok(Math.abs(tumbleTravel(1.12) - 473.529 * BANDIT_SCALE) < 1e-9);
  assert.ok(Math.abs(tumbleAnchorDx(1) - -99.816 * BANDIT_SCALE) < 1e-9, 'Tumble drawn anchor offset scales with Bandit');
  assert.ok(Math.abs(tumbleAnchorLift(2) - 254.397 * BANDIT_SCALE) < 1e-9);
  assert.ok(Math.abs(SKY_BELLY_MARKER_RADIUS - 124 * BANDIT_SCALE) < 1e-9, 'Sky Belly floor marker scales with Bandit');
  const scaled = scaleBoxesBy([{ left: -1, bottom: 0, right: 2, top: 3 }], BANDIT_SCALE)[0]!;
  assert.ok(Math.abs(scaled.left + 1.32) < 1e-9 && scaled.bottom === 0 && Math.abs(scaled.right - 2.64) < 1e-9 && Math.abs(scaled.top - 3.96) < 1e-9);

  // Angelika draw frames keep width, anchorX and horizontal draw scale; height and anchorY come from the segment curve.
  for (const category of Object.keys(manifest).filter(c => c === 'angelika' || (c.startsWith('angelika') && c !== 'angelikaHotSetSpikes')) as Array<keyof SpriteManifest>) {
    manifest[category]!.forEach((rawFrame, index) => {
      const calibrated = calibrateFighterFrame('angelika', rawFrame, category, index);
      assert.equal(calibrated.scale, rawFrame.scale * ANGELIKA_X_SCALE, `${category}[${index}]: horizontal draw scale`);
      assert.equal(calibrated.width, rawFrame.width, `${category}[${index}]: width unchanged`);
      assert.equal(calibrated.anchorX, rawFrame.anchorX, `${category}[${index}]: anchorX unchanged`);
      if (index === 11 && category === 'angelika') {
        assert.equal(calibrated.anchorY, rawFrame.anchorY);
        assert.equal(calibrated.height, rawFrame.height);
      } else {
        const warp = angelikaSpriteSegmentWarp(category, index, rawFrame)!;
        const topRow = angelikaBitmapRowForSourceY(0, calibrated, warp);
        const bottomRow = angelikaBitmapRowForSourceY(rawFrame.height - 1, calibrated, warp);
        assert.ok(topRow >= 0 && bottomRow <= calibrated.height && calibrated.anchorY > 0 && calibrated.anchorY < calibrated.height,
          `${category}[${index}]: warped bitmap contains every mapped source row without clipping`);
      }
    });
  }

  // Bandit uniform frame calibration stays unchanged.
  for (const rawFrame of manifest.bandit!) {
    const calibrated = calibrateFighterFrame('bandit', rawFrame, 'bandit', 0);
    assert.equal(calibrated.scale, rawFrame.scale * BANDIT_SCALE);
    assert.deepEqual({ width: calibrated.width, height: calibrated.height, anchorX: calibrated.anchorX, anchorY: calibrated.anchorY, visibleBounds: calibrated.visibleBounds },
      { width: rawFrame.width, height: rawFrame.height, anchorX: rawFrame.anchorX, anchorY: rawFrame.anchorY, visibleBounds: rawFrame.visibleBounds });
  }
  const boxerFrame = manifest.boxer[0]!;
  assert.equal(calibrateFighterFrame('boxer', boxerFrame), boxerFrame, 'Boxer keeps his approved frame scale');
});

function live(character: 'angelika' | 'bandit'): ReturnType<typeof createFightState> {
  const s = createFightState('street', false, { p1: 'boxer', p2: character, controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = 430; s.worker.x = 610; s.player.facing = 1; s.worker.facing = -1;
  return s;
}

test('live Angelika and Bandit draws use calibrated frames around the same floor anchor with aligned hurt and hit zones in state poses and active strikes', () => {
  for (const character of ['angelika', 'bandit'] as const) {
    const scale = character === 'angelika' ? ANGELIKA_X_SCALE : runtimeFighterScale(character);
    const s = live(character);
    const f = s.worker;
    const drawOf = (): ReturnType<typeof fighterSprites>[number] =>
      fighterSprites(f, true, manifest, s.time, null, false, false, undefined, undefined, moves, character, FIGHTERS)[0]!;
    const world = (boxes: readonly { left: number; bottom: number; right: number; top: number }[]) => boxes.map(box => ({
      left: f.x + (f.facing === 1 ? box.left : -box.right),
      right: f.x + (f.facing === 1 ? box.right : -box.left),
      bottom: f.y + box.bottom,
      top: f.y + box.top,
    }));
    const verify = (label: string, expectedHurt?: readonly { left: number; bottom: number; right: number; top: number }[]): void => {
      const draw = drawOf();
      const raw = manifest[draw.category]![draw.index]!;
      assert.equal(draw.frame.scale, raw.scale * scale, `${character} ${label}: live draw uses the horizontal scale per bitmap px`);
      assert.deepEqual(apply(spriteMatrix(draw), draw.frame.anchorX, draw.frame.anchorY), [draw.x, draw.y], `${character} ${label}: the floor anchor stays at the registered foot point`);
      assert.equal(draw.y, combatData.arena.ground - f.y, `${character} ${label}: both feet keep the arena ground line`);
      const geometry = fighterGeometry(f, true, moves, character, FIGHTERS, false);
      if (expectedHurt) assert.deepEqual(geometry.hurt, world(expectedHurt), `${character} ${label}: live hurt boxes match the calibrated geometry`);
    };
    verify('idle', combatData.geometry[character]);
    f.crouch = true; verify('crouch', combatData.geometry[character === 'angelika' ? 'angelikaStates' : 'banditStates'][6]!);
    f.crouch = false; f.blocking = true; verify('high guard', combatData.geometry[character === 'angelika' ? 'angelikaStates' : 'banditStates'][7]!);
    f.crouch = true; verify('low guard', combatData.geometry[character === 'angelika' ? 'angelikaStates' : 'banditStates'][8]!);
    f.crouch = false; f.blocking = false; f.reaction = 'light'; f.hurt = .5;
    verify('hurt', combatData.geometry[character === 'angelika' ? 'angelikaStates' : 'banditStates'][9]!);
    f.reaction = null; f.hurt = 0;

    const attack = character === 'angelika'
      ? { kind: 'angelikaRehearsalKick' as const, phaseTime: moves.angelikaRehearsalKick.windup + 0.02 }
      : { kind: 'banditBellyShove' as const, phaseTime: moves.banditBellyShove.windup + 0.02 };
    for (const facing of [1, -1] as const) {
      f.facing = facing; f.action = { kind: attack.kind, time: attack.phaseTime, exec: 1, chain: 0, connected: false };
      const active = moves[attack.kind].cels.find(cel => cel.phase === 'active')!;
      verify(`active strike facing ${facing}`, active.hurt);
      const geometry = fighterGeometry(f, true, moves, character, FIGHTERS, false);
      assert.deepEqual(geometry.hit, world(active.hit), `${character} facing ${facing}: active hit zone uses the scaled measured boxes`);
    }
    f.facing = -1; f.action = null;
  }
});

interface Duel {
  round: PvPRound; s: Fight; boxer: Fight['player']; target: Fight['player']; boxerSlot: 'player' | 'worker';
}
function duel(boxerSeat: 'p1' | 'p2', opponent: 'angelika' | 'bandit', gap: number): Duel {
  const round = createPvPRound(boxerSeat === 'p1'
    ? { p1: 'boxer', p2: opponent, p2Controller: 'human' }
    : { p1: opponent, p2: 'boxer', p2Controller: 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  if (boxerSeat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 830; s.worker.facing = -1;
    s.player.x = 830 - gap; s.player.facing = 1;
  }
  return { round, s, boxer: boxerSeat === 'p1' ? s.player : s.worker, target: boxerSeat === 'p1' ? s.worker : s.player, boxerSlot: boxerSeat === 'p1' ? 'player' : 'worker' };
}
function stepDuel(d: Duel, boxerInput: FightInput, targetInput: FightInput = idleFightInput()): FightEvent[] {
  d.round.stepFrame(d.boxerSlot === 'player' ? { p1: boxerInput, p2: targetInput } : { p1: targetInput, p2: boxerInput });
  return [...(d.s.events as FightEvent[])];
}
function playBoxer(d: Duel, first: FightInput, targetInput: FightInput = idleFightInput()): { events: FightEvent[]; sawReaction: boolean; sawStandardJab: boolean } {
  let sawReaction = false, sawStandardJab = false;
  const take = (sample: FightInput): FightEvent[] => {
    const batch = stepDuel(d, sample, targetInput);
    if (d.target.reaction !== null || d.target.hurt > 0) sawReaction = true;
    if (d.boxer.action?.kind === 'jab' && d.boxer.action.time >= moves.jab.windup && d.boxer.action.time <= moves.jab.windup + moves.jab.active) {
      assert.equal(boxerPose(d.boxer, moves, false), 2, 'the close standing Light draws the ordinary high jab');
      sawStandardJab = true;
    }
    return batch;
  };
  const events = [...take(first)];
  for (let i = 0; i < 180 && d.boxer.action !== null; i++) events.push(...take(idleFightInput()));
  return { events, sawReaction, sawStandardJab };
}

test('Boxer standing mid and lower strikes land on calibrated Angelika and Bandit in both seats, guards hold, and out-of-range attempts miss', () => {
  for (const opponent of ['angelika', 'bandit'] as const) for (const seat of ['p1', 'p2'] as const) {
    const close = duel(seat, opponent, 177);
    assert.equal(boxerBodyJabForSlot(close.s, close.boxerSlot), false, `${seat} ${opponent}: ordinary high jab stays selected`);
    const jab = playBoxer(close, frame({}, [press('light')]));
    const hits = jab.events.filter(event => event.type === 'hit' && event.attack === 'jab');
    assert.equal(hits.length, 1, `${seat} ${opponent}: close standing mid lands once`);
    assert.equal(hits[0]!.power, moves.jab.damage);
    assert.equal(jab.sawStandardJab, true, `${seat} ${opponent}: standard high-jab pose is live`);
    assert.equal(close.target.hp, close.target.maxHp - moves.jab.damage, `${seat} ${opponent}: jab lands`);
    assert.equal(jab.sawReaction, true, `${seat} ${opponent}: light reaction answers the hit`);
    close.round.dispose();

    const low = duel(seat, opponent, 177);
    const lowTry = playBoxer(low, frame({ down: true }, [press('leadKick')]), frame({ down: true }));
    const lowHits = lowTry.events.filter(event => event.type === 'hit' && event.attack === 'crouchKick');
    assert.equal(lowHits.length, 1, `${seat} ${opponent}: close lower strike lands once`);
    assert.equal(lowTry.sawReaction, true, `${seat} ${opponent}: reaction answers the lower strike`);
    assert.equal(low.target.hp, low.target.maxHp - moves.crouchKick.damage, `${seat} ${opponent}: close lower strike lands`);
    low.round.dispose();

    const far = duel(seat, opponent, 520);
    const farMid = playBoxer(far, frame({}, [press('light')]));
    assert.equal(farMid.events.filter(event => event.type === 'hit').length, 0, `${seat} ${opponent}: out-of-range standing mid misses`);
    assert.equal(far.target.hp, far.target.maxHp);
    far.round.dispose();
    const farLow = duel(seat, opponent, 520);
    const farLowTry = playBoxer(farLow, frame({ down: true }, [press('leadKick')]), frame({ down: true }));
    assert.equal(farLowTry.events.filter(event => event.type === 'hit').length, 0, `${seat} ${opponent}: out-of-range lower strike misses`);
    assert.equal(farLow.target.hp, farLow.target.maxHp);
    farLow.round.dispose();

    const guarded = duel(seat, opponent, 177);
    const targetBlock: FightInput = { held: { ...neutral(), block: true }, events: [{ type: 'directions', frame: { ...neutral(), block: true } }], jump: false, dodge: false };
    const blocked = playBoxer(guarded, frame({}, [press('light')]), targetBlock);
    assert.ok(blocked.events.some(event => event.type === 'block'), `${seat} ${opponent}: standing guard holds the standing mid`);
    assert.equal(guarded.target.hp, guarded.target.maxHp, `${seat} ${opponent}: guarded mid deals no health damage`);
    guarded.round.dispose();

    const lowGuard = duel(seat, opponent, 177);
    const lowBlock: FightInput = { held: { ...neutral(), down: true, block: true }, events: [{ type: 'directions', frame: { ...neutral(), down: true, block: true } }], jump: false, dodge: false };
    const blockedLow = playBoxer(lowGuard, frame({ down: true }, [press('leadKick')]), lowBlock);
    assert.ok(blockedLow.events.some(event => event.type === 'block'), `${seat} ${opponent}: low guard holds the lower strike`);
    assert.equal(lowGuard.target.hp, lowGuard.target.maxHp, `${seat} ${opponent}: guarded lower strike deals no health damage`);
    lowGuard.round.dispose();
  }
});

interface AttackerCase { readonly character: 'angelika' | 'bandit'; readonly kind: 'angelikaRehearsalKick' | 'banditNearStraight'; readonly button: PressButton; readonly gap: number; readonly farGap: number }
const ATTACKERS: readonly AttackerCase[] = [
  { character: 'angelika', kind: 'angelikaRehearsalKick', button: 'rearKick', gap: 320, farGap: 460 },
  { character: 'bandit', kind: 'banditNearStraight', button: 'light', gap: 190, farGap: 300 },
];
function attackerRound(attackerSeat: 'p1' | 'p2', character: 'angelika' | 'bandit', gap: number): { round: PvPRound; s: Fight; attacker: Fight['player']; boxer: Fight['player']; slot: 'player' | 'worker' } {
  const round = createPvPRound(attackerSeat === 'p1'
    ? { p1: character, p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: character, p2Controller: 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  if (attackerSeat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 830; s.worker.facing = -1;
    s.player.x = 830 - gap; s.player.facing = 1;
  }
  return { round, s, attacker: attackerSeat === 'p1' ? s.player : s.worker, boxer: attackerSeat === 'p1' ? s.worker : s.player, slot: attackerSeat === 'p1' ? 'player' : 'worker' };
}
function runAttacker(round: PvPRound, slot: 'player' | 'worker', first: FightInput, boxerInput: FightInput = idleFightInput()): { events: FightEvent[]; sawReaction: boolean } {
  let sawReaction = false;
  const step = (attackerInput: FightInput): FightEvent[] => {
    round.stepFrame(slot === 'player' ? { p1: attackerInput, p2: boxerInput } : { p1: boxerInput, p2: attackerInput });
    const s = round.state;
    const boxer = slot === 'player' ? s.worker : s.player;
    if (boxer.reaction !== null || boxer.hurt > 0) sawReaction = true;
    return [...(s.events as FightEvent[])];
  };
  const events = [...step(first)];
  for (let i = 0; i < 240; i++) {
    const s = round.state;
    const attacker = slot === 'player' ? s.player : s.worker;
    if (attacker.action === null && i > 0) break;
    events.push(...step(idleFightInput()));
  }
  return { events, sawReaction };
}

test('representative calibrated Angelika and Bandit attacks connect at their scaled reach, miss outside it, and keep guards and reactions in both facings', () => {
  for (const c of ATTACKERS) for (const seat of ['p1', 'p2'] as const) {
    const scaledRight = moves[c.kind].cels.find(cel => cel.phase === 'active')!.hit[0]!.right;
    const rawRight = source.moves[c.kind]!.cels.find(cel => cel.phase === 'active')!.hit[0]!.right;
    assert.ok(c.gap > rawRight + 65 && c.gap < scaledRight + 65, `${c.character} gap ${c.gap}: only the calibrated reach connects`);
    assert.ok(c.farGap > scaledRight + 65, `${c.character} far gap ${c.farGap}: outside calibrated reach`);

    const hitRound = attackerRound(seat, c.character, c.gap);
    const hitHp = hitRound.boxer.hp;
    const hit = runAttacker(hitRound.round, hitRound.slot, frame({}, [press(c.button)]));
    const hitEvents = hit.events.filter(event => event.type === 'hit' && event.attack === c.kind);
    assert.equal(hitEvents.length, 1, `${c.character} ${seat}: calibrated attack lands once at its drawn reach`);
    assert.equal(hitEvents[0]!.power, moves[c.kind].damage);
    assert.equal(hitRound.boxer.hp, hitHp - moves[c.kind].damage, `${c.character} ${seat}: Boxer HP drops by the attack damage`);
    assert.equal(hit.sawReaction, true, `${c.character} ${seat}: reaction answers the resized attack`);
    hitRound.round.dispose();

    const missRound = attackerRound(seat, c.character, c.farGap);
    const miss = runAttacker(missRound.round, missRound.slot, frame({}, [press(c.button)]));
    assert.equal(miss.events.filter(event => event.type === 'hit').length, 0, `${c.character} ${seat}: far attack misses`);
    assert.equal(missRound.boxer.hp, 200, `${c.character} ${seat}: far attack deals no damage`);
    missRound.round.dispose();

    const guardRound = attackerRound(seat, c.character, c.gap);
    const guardInput: FightInput = { held: { ...neutral(), block: true }, events: [{ type: 'directions', frame: { ...neutral(), block: true } }], jump: false, dodge: false };
    const guarded = runAttacker(guardRound.round, guardRound.slot, frame({}, [press(c.button)]), guardInput);
    assert.ok(guarded.events.some(event => event.type === 'block'), `${c.character} ${seat}: standing guard holds the resized attack`);
    assert.equal(guardRound.boxer.hp, 200, `${c.character} ${seat}: guarded resized attack deals no damage`);
    assert.ok(guardRound.boxer.reaction === null || guardRound.boxer.reaction === 'guard' || guardRound.boxer.hp === 200);
    guardRound.round.dispose();
  }
});
