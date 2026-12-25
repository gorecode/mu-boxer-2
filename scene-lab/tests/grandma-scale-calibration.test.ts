import assert from 'node:assert/strict';
import { test } from 'node:test';
import rawCombat from '../src/fight/combat-data.json' with { type: 'json' };
import { combatData, GRANDMA_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { GRANDMA_SCALE, calibrateGrandmaFrame, scaleBox, scaleBoxes, scaleGrandmaDistance } from '../src/fight/grandma-scale.ts';
import { boxerBodyJabForSlot, fighterStandingTop } from '../src/fight/matchup-calibration.ts';
import { boxerPose } from '../src/fight/boxer-animation.ts';
import { moves } from '../src/fight/moves.ts';
import { GRANDMA_POSE_REGISTRATION, registeredClipPose } from '../src/fight/pose-registration.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { apply, fighterSprites, spriteMatrix, type SpriteManifest } from '../src/fight/sprite.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import type { CharacterId, DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';

/**
 * Grandma's runtime scale calibration (#1134): the approved frames keep
 * their source files, anchors and manifest registrations while the runtime
 * draws every Grandma frame at GRANDMA_SCALE and scales hurt envelopes,
 * attack zones, advances and stride by the same factor. The calibrated
 * standing silhouette sits inside Boxer's ordinary high-jab band, so her
 * close standing Light contact uses the standard drawing without the
 * sub-band body-jab fallback.
 */
const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

function live(seat: 'p1' | 'p2', opponent: CharacterId, gap = 177): { round: ReturnType<typeof createPvPRound>; s: Fight; boxer: Fight['player']; target: Fight['player'] } {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'boxer', p2: opponent, p2Controller: 'human' }
    : { p1: opponent, p2: 'boxer', p2Controller: 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 830; s.worker.facing = -1;
    s.player.x = 830 - gap; s.player.facing = 1;
  }
  return { round, s, boxer: s.player, target: s.worker };
}

test('Grandma runtime scale calibration raises her silhouette into Boxer standing jab band and scales every approved frame and envelope', () => {
  assert.equal(GRANDMA_SCALE, 1.35);
  const source = rawCombat as unknown as typeof combatData;
  const topOf = (boxes: readonly { top: number }[]): number => Math.max(...boxes.map(box => box.top));
  const standingTop = topOf(combatData.geometry.grandma);
  assert.ok(Math.abs(standingTop - 339.2 * GRANDMA_SCALE) < 1e-9, 'the idle silhouette top scales from 339.2');
  assert.ok(Math.abs(standingTop - 457.92) < 1e-9);
  assert.ok(standingTop > 420 && standingTop < 493, 'the calibrated standing silhouette sits inside the 420..493 standing jab band');
  const boxerTop = fighterStandingTop('boxer');
  assert.ok(standingTop / boxerTop > 0.78 && standingTop / boxerTop < 0.83, `Grandma reads as a short adult beside Boxer (${(standingTop / boxerTop).toFixed(3)})`);
  assert.equal(FIGHTERS.descriptor('grandma').art.walk!.stride, scaleGrandmaDistance(160));
  assert.equal(FIGHTERS.descriptor('grandma').art.walk!.stride, 216);

  // Every Grandma geometry table and attack cel uses the same multiplier.
  const checkBoxes = (runtime: readonly { left: number; bottom: number; right: number; top: number }[], raw: readonly { left: number; bottom: number; right: number; top: number }[], label: string): void => {
    assert.deepEqual(runtime, raw.map(scaleBox), `${label}: measured envelopes scale together`);
  };
  checkBoxes(combatData.geometry.grandma, source.geometry.grandma, 'idle envelope');
  for (const key of ['grandmaStates', 'grandmaWalk', 'grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'] as const) {    const runtime = combatData.geometry[key] as unknown as readonly (readonly { left: number; bottom: number; right: number; top: number }[])[];
    const raw = source.geometry[key] as unknown as readonly (readonly { left: number; bottom: number; right: number; top: number }[])[];
    if (Array.isArray(runtime[0])) {
      assert.equal(runtime.length, raw.length, `${key}: frame count`);
      runtime.forEach((boxes, index) => checkBoxes(boxes as never, raw[index]! as never, `${key}[${index}]`));
    } else {
      const entries = Object.entries(runtime as unknown as Record<string, readonly { left: number; bottom: number; right: number; top: number }[]>);
      const rawEntries = raw as unknown as Record<string, readonly { left: number; bottom: number; right: number; top: number }[]>;
      for (const [pose, boxes] of entries) checkBoxes(boxes, rawEntries[pose]!, `${key}[${pose}]`);
    }
  }
  const crouchTop = Math.max(...combatData.geometry.crouching.map(box => box.top));
  for (const id of GRANDMA_ATTACK_IDS) {
    const runtime = moves[id], raw = (source.moves as unknown as Record<string, { cels: Array<{ hit: Array<{ left: number; bottom: number; right: number; top: number }>; hurt: Array<{ left: number; bottom: number; right: number; top: number }> }>; advance?: number[] }>)[id]!;
    assert.equal(runtime.cels.length, raw.cels.length, `${id}: cel count`);
    runtime.cels.forEach((cel, index) => {
      const sourceCel = raw.cels[index]!;
      const expectedHit = sourceCel.hit.map(scaleBox).map(box => id === 'grandmaLowRise' && cel.phase === 'active' ? { ...box, bottom: Math.min(box.bottom, crouchTop - 5) } : box);
      assert.deepEqual(cel.hit, expectedHit, `${id}[${index}]: hit zone scales with the drawn frame`);
      checkBoxes(cel.hurt, sourceCel.hurt, `${id}[${index}].hurt`);
    });
    if (raw.advance) assert.deepEqual(runtime.advance, raw.advance.map(scaleGrandmaDistance), `${id}: advance scales with the stride`);
  }
  // The grounded crouching Boxer top (265) still meets the calibrated raised palm band.
  const lowRise = moves.grandmaLowRise.cels.find(cel => cel.phase === 'active')!.hit[0]!;
  assert.ok(lowRise.bottom < crouchTop && lowRise.top > lowRise.bottom, 'the raised-palm zone reaches the shared crouching silhouette top');

  // Every approved Grandma frame keeps its anchor, dimensions and bounds while drawing at the calibrated scale.
  const grandmaCategories = Object.keys(manifest).filter(category => category === 'grandma' || category.startsWith('grandma')) as Array<keyof SpriteManifest>;
  assert.ok(grandmaCategories.length >= 12, 'all Grandma base and attack sets are covered');
  let frames = 0;
  for (const category of grandmaCategories) {
    for (const rawFrame of manifest[category]!) {
      const frame = calibrateGrandmaFrame('grandma', rawFrame);
      assert.equal(frame.scale, rawFrame.scale * GRANDMA_SCALE, `${category}: draw scale is calibrated`);
      assert.deepEqual({ width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY },
        { width: rawFrame.width, height: rawFrame.height, anchorX: rawFrame.anchorX, anchorY: rawFrame.anchorY }, `${category}: source registration stays anchored`);
      assert.equal(calibrateGrandmaFrame('boxer', rawFrame), rawFrame, 'other fighters stay on their approved scale');
      frames += 1;
    }
  }
  assert.ok(frames > 20, 'every approved frame was checked');
});

test('live Grandma draws use the calibrated frame around the same floor anchor, including attack and hurt poses', () => {
  const s = createFightState('street', false, { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = 430; s.worker.x = 607; s.player.facing = 1; s.worker.facing = -1;
  const drawOf = (): ReturnType<typeof fighterSprites>[number] => fighterSprites(s.worker, true, manifest, s.time, null, false, false, undefined, undefined, moves, 'grandma', FIGHTERS)[0]!;
  const verify = (label: string): void => {
    const draw = drawOf();
    const raw = manifest[draw.category]![draw.index]!;
    assert.equal(draw.frame.scale, raw.scale * GRANDMA_SCALE, `${label}: live draw uses the calibrated frame`);
    assert.deepEqual(apply(spriteMatrix(draw), draw.frame.anchorX, draw.frame.anchorY), [draw.x, draw.y], `${label}: the floor anchor stays at the registered foot point`);
    assert.equal(draw.y, combatData.arena.ground - s.worker.y, `${label}: both feet keep the arena ground line`);
  };
  verify('idle');
  s.worker.crouch = true; verify('crouch');
  s.worker.crouch = false; s.worker.blocking = true; verify('guard');
  s.worker.blocking = false; s.worker.reaction = 'light'; s.worker.hurt = .5; verify('hurt');
  s.worker.reaction = null; s.worker.hurt = 0;
  s.worker.action = { kind: 'grandmaNearPalm', time: moves.grandmaNearPalm.windup, exec: 1, chain: 0, connected: false };
  verify('attack cel');
  assert.equal(registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaNearPalm', 0).frame, 0);
  const scaled = scaleBoxes([{ left: -1, bottom: 0, right: 2, top: 3 }])[0]!;
  assert.ok(Math.abs(scaled.left + 1.35) < 1e-9 && scaled.bottom === 0 && Math.abs(scaled.right - 2.7) < 1e-9 && Math.abs(scaled.top - 4.05) < 1e-9);
});

test('Boxer close standing Light uses the ordinary high jab on scaled Grandma and the body-jab fallback on sub-band opponents', () => {
  assert.equal(fighterStandingTop('grandma') > 420, true, 'Grandma is above the body-jab fallback floor');
  assert.equal(fighterStandingTop('angelika') < 420 && fighterStandingTop('bandit') < 420, true, 'Angelika and Bandit remain below the fallback floor');
  for (const seat of ['p1', 'p2'] as const) {
    const d = live(seat, 'grandma');
    const boxer = seat === 'p1' ? d.s.player : d.s.worker;
    const target = seat === 'p1' ? d.s.worker : d.s.player;
    const boxerInput = frame({}, [press('light')]);
    let hitEvent: FightEvent | undefined, sawActive = false;
    for (let i = 0; i < 120 && !hitEvent; i++) {
      const p1 = seat === 'p1' ? (i === 0 ? boxerInput : idleFightInput()) : idleFightInput();
      const p2 = seat === 'p2' ? (i === 0 ? boxerInput : idleFightInput()) : idleFightInput();
      d.round.stepFrame({ p1, p2 });
      if (boxer.action?.kind === 'jab' && boxer.action.time >= moves.jab.windup && boxer.action.time <= moves.jab.windup + moves.jab.active) {
        sawActive = true;
        assert.equal(boxerBodyJabForSlot(d.s, seat === 'p1' ? 'player' : 'worker'), false, `${seat}: Grandma keeps the ordinary high jab`);
        assert.equal(boxerPose(boxer, moves, false), 2, `${seat}: the active drawing is the standard jab pose`);
        const hit = fighterGeometry(boxer, false, moves, 'boxer', FIGHTERS, false);
        const hurt = fighterGeometry(target, true, moves, 'grandma', FIGHTERS, false);
        assert.ok(hit.hit.some(box => hurt.hurt.some(zone => box.left <= zone.right && box.right >= zone.left && box.bottom <= zone.top && box.top >= zone.bottom)), `${seat}: standard high jab zone overlaps calibrated Grandma hurt`);
      }
      hitEvent = (d.s.events as FightEvent[]).find(event => event.type === 'hit' && event.attack === 'jab');
    }
    assert.equal(sawActive, true, `${seat}: the active jab window was observed`);
    assert.ok(hitEvent, `${seat}: the close standing Light connects`);
    assert.equal(hitEvent!.type === 'hit' ? hitEvent!.power : null, moves.jab.damage, `${seat}: the ordinary light damage applies`);
    assert.equal(target.hp, 90 - moves.jab.damage, `${seat}: Grandma keeps her 90 HP dummy vitals`);
    assert.equal(target.reaction, 'light', `${seat}: the ordinary light reaction answers`);
    d.round.dispose();
  }
});
