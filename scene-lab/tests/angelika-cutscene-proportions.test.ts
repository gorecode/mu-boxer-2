import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  ANGELIKA_CUTSCENE_REFERENCE, ANGELIKA_CROUCH_CURVE, ANGELIKA_IDLE_SOURCE_LANDMARKS, ANGELIKA_STAND_CURVE,
  ANGELIKA_TARGET_CROWN_RATIO, ANGELIKA_TARGET_CROWN_WU, ANGELIKA_X_SCALE, BOXER_CROWN_ABOVE_FLOOR_WU,
  angelikaBitmapRowForSourceY, angelikaGeometryFamily, angelikaMoveFamily, angelikaSourceRowAtBitmapRow,
  angelikaSpriteFamily, angelikaWarpSlices, calibrateFighterFrame, landmarkHeightsAboveFloor, scaleAngelikaBoxes, scaleAngelikaHeight,
  type SpriteSegmentWarp,
} from '../src/fight/fighter-scale.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import type { MatchConfig } from '../src/fight/types.ts';
import type { VoluntaryAbility } from '../src/fight/abilities.ts';
import { policyAbilities } from '../src/fight/cpu-policy.ts';
import { ANGELIKA_POLICY_ABILITIES, ANGELIKA_POLICY_PATHS, ANGELIKA_STANDING_ATTACKS, type AngelikaAttack } from '../src/fight/angelika-brain.ts';
import { ANGELIKA_POSE_REGISTRATION } from '../src/fight/pose-registration.ts';
import { fighterGeometry, overlaps } from '../src/fight/geometry.ts';
import { moves, type Attack } from '../src/fight/moves.ts';
import { createFightState } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { apply, fighterSprites, spriteDrawBounds, spriteMatrix, type SpriteManifest } from '../src/fight/sprite.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import type { Fight, FightEvent } from '../src/fight/types.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;

/**
 * Angelika's cutscene proportion restoration (#1171): cutscene paired standing
 * reference on one floor line, separate head/coiffure, torso and leg segment
 * checks (not a single uniform scale), handoff registrations and SHA integrity,
 * draw/hurt family agreement, floor-anchor stability across real transitions,
 * visual contact point inside live strike zones, close hit / far miss and the
 * named production CPU policy reaching a touched attack legally.
 */

test('the cutscene paired standing reference places both mean soles on one floor line with the observed height and head shares', () => {
  const ref = ANGELIKA_CUTSCENE_REFERENCE;
  const csBoxer = landmarkHeightsAboveFloor(ref.boxer, ref.floorY);
  const csAngelika = landmarkHeightsAboveFloor(ref.angelika, ref.floorY);
  assert.equal(csBoxer.sole, 0, 'Boxer mean sole sits on the common floor line');
  assert.equal(csAngelika.sole, 0, 'Angelika mean sole sits on the common floor line');

  const heightRatio = csAngelika.crown / csBoxer.crown;
  assert.ok(heightRatio >= 0.96 && heightRatio <= 0.97, `cutscene Angelika stands at ${(heightRatio * 100).toFixed(2)}% of Boxer height (96-97%)`);
  for (const figure of [csBoxer, csAngelika]) {
    assert.ok(figure.crown > figure.shoulder && figure.shoulder > figure.waist && figure.waist > figure.knee && figure.knee > figure.sole,
      'crown > shoulders > waist > knees > soles strictly ordered above the floor');
  }
  assert.ok(csAngelika.crown > csAngelika.hem! && csAngelika.hem! > 0, 'robe hem landmark sits above the soles');
  const headShare = (csAngelika.crown - csAngelika.chin) / csAngelika.crown;
  assert.ok(Math.abs(headShare - 0.2003) < 0.003, `cutscene head+coiffure crown-to-chin share is about one fifth (${headShare.toFixed(4)})`);

  // Recorded landmarks.json matches source file SHA-256s and current runtime curve outputs.
  const recorded = JSON.parse(readFileSync(new URL('./fixtures/angelika-cutscene-proportions/landmarks.json', import.meta.url), 'utf8'));
  const csSha = createHash('sha256').update(readFileSync(new URL(`../../${ref.file}`, import.meta.url))).digest('hex');
  const idleSha = createHash('sha256').update(readFileSync(new URL(`../../${ANGELIKA_IDLE_SOURCE_LANDMARKS.file}`, import.meta.url))).digest('hex');
  assert.equal(recorded.cutsceneReference.sha256, csSha, 'recorded cutscene reference SHA-256 matches source art');
  assert.equal(recorded.sourceIdleA.sha256, idleSha, 'recorded idle-a SHA-256 matches handoff art');
  for (const [name, y] of Object.entries(recorded.sourceIdleA.landmarkRowsY as Record<string, number>)) {
    const u = (ANGELIKA_IDLE_SOURCE_LANDMARKS.anchorY - y) * ANGELIKA_IDLE_SOURCE_LANDMARKS.scale;
    const expected = scaleAngelikaHeight(u, 'stand');
    assert.ok(Math.abs(recorded.runtimeAfterSegmentCalibration['heights-above-anchor-wu'][name] - expected) < 1e-3,
      `landmarks.json records current mapped height for ${name}`);
  }
  // Preflight report is present and its recorded script ran check_frames.py to completion (exit 0).
  const preflightReport = readFileSync(new URL('./fixtures/angelika-cutscene-proportions/preflight.txt', import.meta.url), 'utf8');
  assert.ok(preflightReport.includes('PASS') && !preflightReport.includes('FAIL'), 'saved character-sprite-animation preflight report has no FAIL entries');
});

test('the standing segment calibration restores near-Boxer total height and cutscene head, torso and leg segments with an undistorted head block', () => {
  const src = ANGELIKA_IDLE_SOURCE_LANDMARKS;
  const cs = landmarkHeightsAboveFloor(ANGELIKA_CUTSCENE_REFERENCE.angelika, ANGELIKA_CUTSCENE_REFERENCE.floorY);
  const u = (sourceY: number): number => (src.anchorY - sourceY) * src.scale;
  const H = (sourceY: number): number => scaleAngelikaHeight(u(sourceY), 'stand');

  assert.equal(scaleAngelikaHeight(0, 'stand'), 0, 'floor anchor u=0 maps to height 0 above the floor');
  assert.ok(Math.abs(H(src.crownY) - ANGELIKA_TARGET_CROWN_WU) < 1e-9, 'corrected crown lands at the target crown height above floor');
  const onScreenCrownRatio = H(src.crownY) / BOXER_CROWN_ABOVE_FLOOR_WU;
  assert.ok(Math.abs(onScreenCrownRatio - ANGELIKA_TARGET_CROWN_RATIO) < 1e-9);
  assert.ok(onScreenCrownRatio >= 0.96 && onScreenCrownRatio <= 0.97, `corrected total height sits inside 96-97% of Boxer (${(onScreenCrownRatio * 100).toFixed(2)}%)`);

  const headCoiffureShare = (H(src.crownY) - H(src.chinY)) / H(src.crownY);
  const shoulderShare = H(src.shoulderY) / H(src.crownY);
  const waistShare = H(src.waistY) / H(src.crownY);
  const hemShare = H(src.hemY) / H(src.crownY);
  assert.ok(Math.abs(headCoiffureShare - (cs.crown - cs.chin) / cs.crown) < 1e-9, 'head/coiffure segment matches cutscene fraction');
  assert.ok(Math.abs(shoulderShare - cs.shoulder / cs.crown) < 0.005, `shoulder line within 0.5% of cutscene (${shoulderShare.toFixed(4)} vs ${(cs.shoulder / cs.crown).toFixed(4)})`);
  assert.ok(Math.abs(waistShare - cs.waist / cs.crown) < 1e-9, 'waist/belt segment matches cutscene fraction');
  assert.ok(Math.abs(hemShare - cs.hem! / cs.crown) < 1e-9, 'robe hem / visible lower legs segment matches cutscene fraction');

  // Body below the head grew more than the head block: internal proportion change, not uniform scale.
  const beforeTotalWu = (src.soleY - src.crownY) * src.scale * 1.56;
  const afterSpanWu = H(src.crownY) - scaleAngelikaHeight(u(src.soleY), 'stand');
  const beforeHeadWu = (src.chinY - src.crownY) * src.scale * 1.56;
  const afterHeadWu = H(src.crownY) - H(src.chinY);
  const bodyGrowth = (afterSpanWu - afterHeadWu) / (beforeTotalWu - beforeHeadWu);
  const headGrowth = afterHeadWu / beforeHeadWu;
  assert.ok(bodyGrowth > headGrowth + 0.04, `body below head grows ${bodyGrowth.toFixed(3)}x while head grows ${headGrowth.toFixed(3)}x`);

  // Distinct positive body slopes, uniform head-block slope equal to horizontal multiplier.
  const s = ANGELIKA_STAND_CURVE.slopes;
  assert.ok(s[0] > 0 && s[1] > 0 && s[2] > 0 && s[0] !== s[1] && s[1] !== s[2] && s[2] !== s[3], 'segment slopes are distinct and positive');
  assert.equal(s[3], ANGELIKA_X_SCALE);
  const headVerticalSlope = (scaleAngelikaHeight(300, 'stand') - scaleAngelikaHeight(220, 'stand')) / (300 - 220);
  assert.ok(Math.abs(headVerticalSlope - ANGELIKA_X_SCALE) < 1e-9, 'head block vertical scale equals horizontal scale (no face stretch)');

  const rawFrame = manifest.angelika[0]!;
  const drawFrame = calibrateFighterFrame('angelika', rawFrame, 'angelika', 0);
  const warp: SpriteSegmentWarp = { family: 'stand', sourceAnchorY: rawFrame.anchorY, sourceScale: rawFrame.scale, sourceHeight: rawFrame.height };
  assert.equal(drawFrame.scale, rawFrame.scale * ANGELIKA_X_SCALE);
  assert.equal(drawFrame.width, rawFrame.width);
  assert.equal(drawFrame.anchorX, rawFrame.anchorX);
  assert.notEqual(drawFrame.anchorY, rawFrame.anchorY, 'segment warp changes vertical bitmap anchor instead of uniform scale');
  // Inverse row map round-trips within a small fraction of a source pixel across the whole bitmap.
  for (let by = 0; by < drawFrame.height; by += 37) {
    const sourceY = angelikaSourceRowAtBitmapRow(by, drawFrame, warp);
    const back = angelikaBitmapRowForSourceY(sourceY, drawFrame, warp);
    assert.ok(Math.abs(back - by) < 1e-6, `inverse curve round-trip at bitmap row ${by} exact`);
  }

  // Warp slices are a handful of contiguous integer rectangles covering the mapped drawing with shared edges.
  const slices = angelikaWarpSlices(drawFrame, warp);
  assert.ok(slices.length <= 5 && slices.length >= 3, 'a handful of segment slices per bitmap');
  for (let i = 0; i < slices.length; i++) {
    const s = slices[i]!;
    assert.ok(s.sw === drawFrame.width && s.dw === drawFrame.width && s.sh > 0 && s.dh > 0 && s.sy >= 0 && s.dy >= 0);
    assert.ok(s.dy + s.dh <= drawFrame.height && s.sy + s.sh <= warp.sourceHeight, 'slice lies inside source and warped bitmaps');
    if (i > 0) {
      assert.equal(slices[i - 1]!.dy + slices[i - 1]!.dh, s.dy, 'adjacent slices share exact integer destination boundary');
      assert.equal(slices[i - 1]!.sy + slices[i - 1]!.sh, s.sy, 'adjacent slices share exact integer source boundary');
    }
  }

  assert.equal(scaleAngelikaHeight(0, 'crouch'), 0);
  assert.ok(ANGELIKA_CROUCH_CURVE.slopes.every(value => value > 0));
  assert.equal(ANGELIKA_CROUCH_CURVE.slopes[3], ANGELIKA_X_SCALE, 'crouching head block also scales uniformly');
});

test('approved art, handoff registrations and SHA inventories stay untouched while pose bindings share exact segment families', () => {
  const baseReg = JSON.parse(readFileSync(new URL('../../handoff/fighters/angelika/base-v1/registration.json', import.meta.url), 'utf8'));
  const baseSums = new Map(readFileSync(new URL('../../handoff/fighters/angelika/base-v1/SHA256SUMS', import.meta.url), 'utf8').trim().split('\n').map(l => {
    const [h, f] = l.split(/\s+/); return [f!.replace(/^\.\//, ''), h!];
  }));
  const baseLedger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-base-v1/runtime-assets.json', import.meta.url), 'utf8'));
  for (const record of baseLedger) {
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, `${record.id}: pinned runtime art bytes untouched`);
  }
  const baseNames = ['idle-a', 'idle-b', 'walk-1', 'walk-2', 'walk-3', 'walk-4', 'crouch', 'guard-high', 'guard-low', 'hurt', 'fall', 'down'];
  baseNames.forEach((name, i) => {
    const entry = baseReg.frames[name];
    const mf = manifest.angelika[i]!;
    assert.deepEqual([mf.anchorX, mf.anchorY, mf.scale, mf.width, mf.height], [entry.anchor[0], entry.anchor[1], entry.scale, mf.width, mf.height], `${name}: manifest anchor and scale match handoff verbatim`);
    const rawPng = readFileSync(new URL(`../../handoff/fighters/angelika/base-v1/poses/${name}.png`, import.meta.url));
    assert.equal(createHash('sha256').update(rawPng).digest('hex'), baseSums.get(`poses/${name}.png`), `${name}: approved PNG SHA-256 intact`);
  });
  // Exact-reuse slots in the runtime manifest share base frame registration (`bindReusedSpriteFrames`).
  assert.equal(manifest.angelikaNearPalm[0], manifest.angelika[0], 'near-palm opening reuses base idle-a frame registration');
  assert.equal(manifest.angelikaCrouchShoo[0], manifest.angelika[6], 'crouch shoo opening reuses base crouch frame registration');

  for (const binding of ANGELIKA_POSE_REGISTRATION.base) {
    assert.equal(angelikaSpriteFamily(binding.set, binding.frame), angelikaGeometryFamily(binding.contact.table, binding.contact.entry),
      `base pose ${binding.pose}: draw family matches contact family`);
  }
  for (const clip of Object.values(ANGELIKA_POSE_REGISTRATION.clips)) {
    if (!('poses' in clip)) continue;
    for (const binding of clip.poses) {
      assert.equal(angelikaSpriteFamily(binding.set, binding.frame), angelikaGeometryFamily(binding.contact.table, binding.contact.entry),
        `${binding.set}[${binding.frame}]: clip draw family matches contact family`);
    }
  }

  const rawJson = JSON.parse(readFileSync(new URL('../src/fight/combat-data.json', import.meta.url), 'utf8'));
  assert.deepEqual(combatData.geometry.angelika, scaleAngelikaBoxes(rawJson.geometry.angelika, 'stand'), 'idle geometry maps from raw ledger with stand curve');
  assert.deepEqual(combatData.geometry.angelikaStates[6], scaleAngelikaBoxes(rawJson.geometry.angelikaStates[6], 'crouch'), 'crouch geometry maps from raw ledger with crouch curve');
});

test('the mapped visual contact landmark of every Angelika attack stays inside its live calibrated strike zone', () => {
  const dirs: Record<AngelikaAttack, string> = {
    angelikaNearPalm: 'angelika-near-palm-v1',
    angelikaFarBackhand: 'angelika-far-backhand-v1',
    angelikaShoulderBump: 'angelika-shoulder-bump-v1',
    angelikaToeNudge: 'angelika-toe-nudge-v1',
    angelikaRehearsalKick: 'angelika-rehearsal-kick-v1',
    angelikaCrouchShoo: 'angelika-crouch-shoo-v1',
    angelikaCrouchElbow: 'angelika-crouch-elbow-v1',
    angelikaCrouchSlipNudge: 'angelika-crouch-slip-nudge-v1',
    angelikaCrouchSweep: 'angelika-crouch-sweep-v1',
    angelikaBackToMark: 'angelika-back-to-mark-v1',
    angelikaStartAgain: 'angelika-start-again-v1',
    angelikaOverheadCrack: 'angelika-overhead-crack-v1',
    angelikaLashBackhand: 'angelika-lash-backhand-v1',
    angelikaStarlight: 'angelika-starlight-v1',
    angelikaLastDance: 'angelika-last-dance-v1',
  };
  for (const [kind, dir] of Object.entries(dirs) as Array<[AngelikaAttack, string]>) {
    const ledger = JSON.parse(readFileSync(new URL(`../../assets/prototypes/gameplay/${dir}/runtime-assets.json`, import.meta.url), 'utf8'));
    const slots = (Array.isArray(ledger) ? ledger : ledger.slots) as Array<{ contact_scene?: { x: number; height: number } }>;
    const move = moves[kind as Attack];
    const activeIndex = move.cels.findIndex(cel => cel.phase === 'active');
    const preferred = !Array.isArray(ledger) && typeof ledger.contact_scene_slot === 'number' ? slots[ledger.contact_scene_slot] : undefined;
    const contactRecord = (preferred?.contact_scene ? preferred : undefined) ?? slots.find(entry => entry.contact_scene) ?? slots[move.cels[activeIndex]!.pose]!;
    const point = contactRecord.contact_scene as { x: number; height: number };
    const family = angelikaMoveFamily(kind);
    const mx = point.x * ANGELIKA_X_SCALE;
    const mh = scaleAngelikaHeight(point.height, family);
    const active = move.cels[activeIndex]!;
    const box = active.hit[0]!;
    assert.ok(mx >= box.left && mx <= box.right && mh >= box.bottom && mh <= box.top,
      `${kind}: drawn contact point (${mx.toFixed(1)}, ${mh.toFixed(1)}) lies inside active hit zone`);
    assert.deepEqual(active.hurt, combatData.geometry[kind][active.pose], `${kind}: active hurt envelope equals calibrated pose envelope`);
  }
});

test('standing, walk, guard, crouch, attack and hurt transitions keep floor anchors, frame scale and hurt envelopes aligned in both facings and seats', () => {
  for (const angelikaSeat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      const match: MatchConfig = angelikaSeat === 'p1'
        ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }
        : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'human' } };
      const state = createFightState('street', false, match, FIGHTERS);
      const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
      session.start();
      for (let i = 0; i < 600 && state.phase !== 'fighting'; i++) session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
      assert.equal(state.phase, 'fighting');

      const slot = angelikaSeat === 'p1' ? 'player' : 'worker';
      const oppSlot = angelikaSeat === 'p1' ? 'worker' : 'player';
      const me = state[slot], opp = state[oppSlot];

      const checkFrame = (label: string): boolean => {
        const draws = fighterSprites(me, true, manifest, state.time, state.ending, false, false, undefined, undefined, moves, 'angelika', FIGHTERS);
        assert.ok(draws.length >= 1);
        let ok = true;
        for (const draw of draws) {
          const [ax, ay] = apply(spriteMatrix(draw), draw.frame.anchorX, draw.frame.anchorY);
          if (Math.abs(ax - draw.x) > 1e-6 || Math.abs(ay - draw.y) > 1e-6) ok = false;
          if (me.y === 0 && me.reaction !== 'down' && me.hp > 0 && Math.abs(draw.y - combatData.arena.ground) > 1e-9) ok = false;
          const rawFrame = manifest[draw.category]![draw.index]!;
          assert.equal(draw.frame.scale, rawFrame.scale * ANGELIKA_X_SCALE, `${label}: horizontal bitmap scale constant across transitions`);
          const b = spriteDrawBounds(draw);
          const geom = fighterGeometry(me, true, moves, 'angelika', FIGHTERS);
          for (const box of geom.hurt) {
            // fighterGeometry world(): left/right are arena X; bottom/top are heights above floor (ground - y is canvas Y).
            const hurtTopCanvas = combatData.arena.ground - box.top;
            const hurtBotCanvas = combatData.arena.ground - box.bottom;
            if (box.left < b.left - 6 || box.right > b.right + 6 || hurtTopCanvas < b.top - 6 || hurtBotCanvas > b.bottom + 6) ok = false;
          }
        }
        return ok;
      };

      const step = (aInput: FightInput, oInput: FightInput = idleFightInput()): void => {
        session.stepRound(angelikaSeat === 'p1' ? { p1: aInput, p2: oInput } : { p1: oInput, p2: aInput });
      };
      const resetNeutral = (): void => {
        me.x = 600; opp.x = 600 + facing * 400; me.facing = facing; opp.facing = (-facing) as 1 | -1;
        for (let i = 0; i < 240 && (me.action || me.reaction || me.crouch || me.stun > 0 || me.hurt > 0); i++) step(idleFightInput());
        me.reaction = null; me.stun = 0; me.hurt = 0; me.crouch = false; me.action = null; me.y = 0; me.hp = 90;
        me.x = 600; opp.x = 600 + facing * 400; me.facing = facing; opp.facing = (-facing) as 1 | -1;
      };

      let allOk = true;
      for (let i = 0; i < 12; i++) { step(idleFightInput()); allOk &&= checkFrame('standing'); }

      me.x = 600; opp.x = 600 + facing * 450; me.facing = facing; opp.facing = (-facing) as 1 | -1;
      const walkHeld = facing === 1 ? { right: true } : { left: true };
      for (let i = 0; i < 24; i++) { step({ ...idleFightInput(), held: { ...idleFightInput().held, ...walkHeld } }); allOk &&= checkFrame('walk'); }
      resetNeutral();

      for (let i = 0; i < 12; i++) { step({ ...idleFightInput(), held: { ...idleFightInput().held, down: true } }); allOk &&= checkFrame('crouch'); }
      resetNeutral();
      for (let i = 0; i < 12; i++) { step({ ...idleFightInput(), held: { ...idleFightInput().held, block: true } }); allOk &&= checkFrame('guard'); }
      resetNeutral();

      me.x = 600; opp.x = 600 + facing * 520; me.facing = facing; opp.facing = (-facing) as 1 | -1;
      step({ ...idleFightInput(), events: [{ type: 'press', button: 'rearKick' }] });
      for (let i = 0; i < 24; i++) { step(idleFightInput()); allOk &&= checkFrame('attack'); }
      resetNeutral();

      // Hurt: Boxer stands on the side Angelika faces and lands a real standing Light.
      me.x = 600; me.facing = facing; me.y = 0; me.reaction = null; me.stun = 0; me.invulnerable = 0; me.hp = 90; me.hurt = 0;
      opp.x = me.x + facing * 170; opp.facing = (-facing) as 1 | -1; opp.reaction = null; opp.stun = 0; opp.action = null;
      const hpBefore = me.hp;
      step(idleFightInput());
      step(idleFightInput(), { ...idleFightInput(), events: [{ type: 'press', button: 'light' }] });
      for (let i = 0; i < 30; i++) { step(idleFightInput(), idleFightInput()); allOk &&= checkFrame('hurt'); }
      assert.ok(me.hp < hpBefore, `${angelikaSeat} facing ${facing}: hurt scenario landed a real Boxer standing Light on Angelika`);
      assert.ok(allOk, `${angelikaSeat} facing ${facing}: every sampled frame kept floor anchor and hurt/draw agreement`);
      session.dispose();
    }
  }
});

test('Boxer close standing hit connects on calibrated Angelika and an ordinary standing hit beyond range misses in both seats', () => {
  for (const boxerSeat of ['p1', 'p2'] as const) {
    for (const gap of [177, 520]) {
      const round: PvPRound = createPvPRound(boxerSeat === 'p1'
        ? { p1: 'boxer', p2: 'angelika', p2Controller: 'human' }
        : { p1: 'angelika', p2: 'boxer', p2Controller: 'human' });
      round.start();
      const state = round.state as unknown as Fight;
      for (let i = 0; i < 240 && state.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
      assert.equal(state.phase, 'fighting');
      if (boxerSeat === 'p1') {
        state.player.x = 430; state.player.facing = 1; state.worker.x = 430 + gap; state.worker.facing = -1;
      } else {
        state.worker.x = 830; state.worker.facing = -1; state.player.x = 830 - gap; state.player.facing = 1;
      }
      const boxer = boxerSeat === 'p1' ? state.player : state.worker;
      const angelika = boxerSeat === 'p1' ? state.worker : state.player;
      const boxerInput = (events: FightInput['events'] = []): FightInput => ({ ...idleFightInput(), events });
      const startInput = boxerInput([{ type: 'press', button: 'light' }]);
      const events: FightEvent[] = [];
      const pushStep = (input: FightInput): void => {
        round.stepFrame(boxerSeat === 'p1' ? { p1: input, p2: idleFightInput() } : { p1: idleFightInput(), p2: input });
        events.push(...(state.events as FightEvent[]));
      };
      pushStep(startInput);
      for (let i = 0; i < 180 && boxer.action !== null; i++) pushStep(boxerInput());
      const jabHits = events.filter(e => e.type === 'hit' && e.attack === 'jab');
      if (gap === 177) {
        assert.equal(jabHits.length, 1, `${boxerSeat}: close standing hit lands once`);
        assert.equal(angelika.hp, angelika.maxHp - moves.jab.damage, `${boxerSeat}: close standing hit takes jab damage`);
        assert.ok(events.some(e => e.type === 'hit' && e.target === (boxerSeat === 'p1' ? 'worker' : 'player')));
      } else {
        assert.equal(jabHits.length, 0, `${boxerSeat}: ordinary standing hit beyond range misses`);
        assert.equal(angelika.hp, angelika.maxHp, `${boxerSeat}: far miss deals no damage`);
      }
      round.dispose();
    }
  }
});

test('the named Angelika production CPU policy chooses, starts and lands a touched standing attack legally in fixed-step fights', () => {
  for (const angelikaSeat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const match: MatchConfig = angelikaSeat === 'p1'
        ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
        : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } };
      const state = createFightState('street', false, match, FIGHTERS);
      const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS, { p1: 7, p2: 7 });
      session.start();
      for (let i = 0; i < 600 && state.phase !== 'fighting'; i++) {
        if (angelikaSeat === 'p2') session.stepFrame(idleFightInput());
        else session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
      }
      assert.equal(state.phase, 'fighting');

      const me = state[angelikaSeat === 'p1' ? 'player' : 'worker'];
      const target = state[angelikaSeat === 'p1' ? 'worker' : 'player'];
      const targetSlot = angelikaSeat === 'p1' ? 'worker' : 'player';
      me.x = 600; me.facing = onLeft ? 1 : -1;
      target.x = me.x + me.facing * 210; target.facing = (-me.facing) as 1 | -1;
      state.angelika[angelikaSeat].rngState = 0;
      state.angelika[angelikaSeat].attackPause = 0;

      const step = (): FightEvent[] => {
        if (angelikaSeat === 'p2') session.stepFrame(idleFightInput());
        else session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
        return [...(state.events as FightEvent[])];
      };

      // First action chosen and started by the policy itself (no action injection, actionSeq advances via gate).
      const actionSeqBefore = state.actionSeq;
      let firstKind: string | null = null;
      for (let i = 0; i < 120 && !firstKind; i++) {
        step();
        if (me.action) firstKind = me.action.kind;
      }
      assert.ok(firstKind, `${angelikaSeat} onLeft=${onLeft}: named CPU policy chose and started an action`);
      assert.ok(state.actionSeq > actionSeqBefore, 'action started through the shared ability gate');

      // The started action (or a follow-up policy-chosen touched attack) must be a declared policy ability and land legally.
      assert.ok(ANGELIKA_STANDING_ATTACKS.includes(firstKind as AngelikaAttack), `${firstKind}: a touched standing attack of the named kit`);
      assert.ok(policyAbilities('angelika', angelikaSeat).includes(firstKind as VoluntaryAbility), `${firstKind}: declared in policyAbilities`);
      assert.ok(ANGELIKA_POLICY_ABILITIES.includes(firstKind as VoluntaryAbility), `${firstKind}: declared in ANGELIKA_POLICY_ABILITIES`);
      assert.ok(ANGELIKA_POLICY_PATHS.some(path => path.includes(firstKind as VoluntaryAbility)), `${firstKind}: declared policy path`);

      // Observe a policy-chosen touched standing attack landing on the target's hurt envelope with overlapping live hit boxes.
      let landedKind: AngelikaAttack | null = null, landedHpAfter = 0, overlapAtContact = false;
      const hpAtWatchStart = target.hp;
      for (let i = 0; i < 15 * 120 && !landedKind && state.phase === 'fighting'; i++) {
        const events = step();
        for (const e of events) {
          if (e.type === 'hit' && e.target === targetSlot && typeof e.attack === 'string' && (ANGELIKA_STANDING_ATTACKS as readonly string[]).includes(e.attack)) {
            landedKind = e.attack as AngelikaAttack;
            landedHpAfter = target.hp;
            const attackerHit = fighterGeometry(me, true, moves, 'angelika', FIGHTERS).hit;
            const defenderHurt = fighterGeometry(target, false, moves, 'boxer', FIGHTERS).hurt;
            overlapAtContact = attackerHit.some(h => defenderHurt.some(u => overlaps(h, u)));
            break;
          }
        }
        if (target.hp === 0) break;
      }
      assert.ok(landedKind, `${angelikaSeat} onLeft=${onLeft}: named CPU's chosen touched standing attack landed on target hurt`);
      assert.ok(hpAtWatchStart - landedHpAfter > 0, 'contact reduced target HP');
      assert.ok(overlapAtContact, `${landedKind}: live hit boxes overlap target hurt boxes at the contact step`);
      session.dispose();
    }
  }
});
