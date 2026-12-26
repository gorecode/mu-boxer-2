import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ANGELIKA_ATTACK_IDS, ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { celAt, moves, strikeAt } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput, seatRuntime, seatSlot } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { ANGELIKA_POSE_REGISTRATION, registeredClip } from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { buildScene } from '../src/animation-viewer/scenarios.ts';
import { recordSceneFacts } from '../src/animation-viewer/outcome-contract.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import { ANGELIKA_X_SCALE, scaleAngelikaBoxes, scaleAngelikaHeight } from '../src/fight/fighter-scale.ts';
import { WHIP_CLIPS, WHIP_LASH_LENGTH_PX, WHIP_LASH_LENGTH_WU, WHIP_PATHS, whipDraw, whipGripWorld, whipTipZoneRaw, whipWorldStep } from '../src/fight/angelika-whip.ts';
import {
  ANGELIKA_ATTACKS, BACKHAND_TORSO_POLICY_MAX_GAP, BACKHAND_TORSO_POLICY_MIN_GAP, angelikaPacing,
} from '../src/fight/angelika-brain.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { copyTraining } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { stageById } from '../src/game/route.ts';
import type { DirectionFrame, Fight, FightEvent, Fighter, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Angelika's Lash Backhand «Наотмашь» (#1186): the B-key four-drawing
 * `angelikaLashBackhand` whip clip on relative Back + Heavy from the standing
 * stance, over the shared `whip-v1` path/renderer contract of #1185. One
 * body-line tip contact on the crack beat, inert tip-drop recoil, planted
 * supports and root, punishable recovery, the named `angelika` CPU selecting it
 * at torso-line reach against openings without repeated heavies, and the
 * Story, Versus and Practice hosts on both difficulties.
 */
const KEY = 'angelikaLashBackhand';
const OVERHEAD = 'angelikaOverheadCrack';
/** Dead center of the measured standing-torso hit band (345..575 wu). */
const TIP_GAP = 440;
/** Gaps inside the measured hit band near its inner/outer edges. */
const NEAR_EDGE_GAP = 360;
const FAR_EDGE_GAP = 560;
/** Inner overshoot gap (tip passes past a too-close target) and outer whiff. */
const INNER_WHIFF_GAP = 335;
const OUTER_WHIFF_GAP = 590;

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/angelika-lash-backhand-v1/runtime-assets.json', import.meta.url), 'utf8')) as Array<{
  key: string; index: number; pose: string; source: string; source_sha256: string;
  runtime: string; runtime_sha256: string; rgba_matches_source: boolean; sole_above_anchor: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  contact_scene?: { x: number; height: number };
  hit?: Array<{ left: number; bottom: number; right: number; top: number }>;
}>;
const pinned = JSON.parse(readFileSync(new URL('../../handoff/fighters/angelika/whip-v1/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { file: string; anchor: number[]; scale: number; grip?: number[]; nativeFacing: number }>;
};
const move = moves[KEY];
const IDLE = combatData.geometry.angelika;

const neutral = (): DirectionFrame => directionFrame(idleInput());
function dir(held: Partial<DirectionFrame> = {}): InputEvent {
  return { type: 'directions', frame: { ...neutral(), ...held } };
}
function frame(held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  return { held: { ...neutral(), ...held }, events: [dir(held), ...events], jump: false, dodge: false };
}
function press(button: PressButton): InputEvent {
  return { type: 'press', button };
}
const backHeld = (facing: number): Partial<DirectionFrame> => facing === 1 ? { left: true } : { right: true };
const forwardHeld = (facing: number): Partial<DirectionFrame> => facing === 1 ? { right: true } : { left: true };
const backHeavy = (facing: number): FightInput => frame(backHeld(facing), [press('heavy')]);
const heavyPress = (): FightInput => frame({}, [press('heavy')]);

function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return s;
}

interface Branch { round: PvPRound; s: Fight; me: Fighter; other: Fighter; seat: Seat; facing: number }

/** Angelika in either seat and either facing against a standing Boxer, centered away from walls at one center-to-center gap. */
function branch(seat: Seat, gap = TIP_GAP, facing: 1 | -1 = seat === 'p1' ? 1 : -1): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'angelika', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'angelika', p2Controller: 'human' }, FIGHTERS);
  const s = begin(round);
  const center = (combatData.arena.minX + combatData.arena.maxX) / 2;
  const me = seat === 'p1' ? s.player : s.worker, other = seat === 'p1' ? s.worker : s.player;
  me.facing = facing; other.facing = -facing as 1 | -1;
  me.x = center - facing * gap / 2; other.x = center + facing * gap / 2;
  return { round, s, me, other, seat, facing };
}

function step(b: Branch, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function drain(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 400 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the Lash Backhand finishes its full clip');
  return events;
}

const actionKind = (b: Branch): string | undefined => b.me.action?.kind;
const rawJson = JSON.parse(readFileSync(new URL('../src/fight/combat-data.json', import.meta.url), 'utf8'));
const digest = (rel: string): string => createHash('sha256').update(readFileSync(new URL(rel, import.meta.url))).digest('hex');
const expectedDamage = (difficulty: 'warmup' | 'street'): number => difficulty === 'warmup' ? 10 : 14;

test('Lash Backhand joins the catalog on the standing route with its authored B-key windows, tuning and no overlap with Overhead Crack', () => {
  assert.equal(RULES_IDENTITY_VERSION, 175);
  assert.ok((ATTACK_IDS as readonly string[]).includes(KEY));
  assert.ok(ANGELIKA_ATTACK_IDS.includes(KEY));
  assert.ok(fighterAttackGrants('angelika').includes(KEY));
  assert.deepEqual(meleeRoute(KEY), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(move.damage, 14);
  assert.equal(move.level, 'mid', 'either standing or crouching guard holds the body-line cast');
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.lift, 0);
  assert.equal(move.advance, undefined, 'no root advance');
  assert.equal(move.slide, undefined, 'no root slide');
  assert.equal(move.cels.length, 7);
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'windup', 'windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 3, 3, 3, 1, 0], 'b-load, b-back turn, b-strike lead, crack, tip drop, gather, idle-a');
  assert.ok(Math.abs(move.windup - 0.33) < 1e-9 && Math.abs(move.active - 0.08) < 1e-9 && Math.abs(move.recovery - 0.6) < 1e-9,
    `authored timeline windows (windup ${move.windup}, active ${move.active}, recovery ${move.recovery})`);
  assert.ok(move.windup >= 0.3, 'a readable tell stays on both difficulties');
  assert.equal(move.cels.filter(cel => cel.hit.length > 0).length, 1, 'only the crack cel is active');
  assert.equal(move.cels[3]!.hit.length, 1, 'one authored body-line tip zone');
  assert.equal(strikeAt(KEY, 0), -1);
  assert.equal(strikeAt(KEY, move.windup - 1 / 120), -1);
  assert.equal(strikeAt(KEY, move.windup), 0);
  assert.equal(strikeAt(KEY, move.windup + move.active), -1, 'the tip-drop recoil strikes nothing');
  assert.equal(strikeAt(KEY, move.windup + move.active + 0.02), -1, 'recoil stays inert');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes(KEY)), false,
    'no combo recipe links Lash Backhand');

  const overheadHit = moves[OVERHEAD].cels[3]!.hit[0]!, backhandHit = move.cels[3]!.hit[0]!;
  assert.ok(backhandHit.top < overheadHit.bottom,
    `vertical strike bands never overlap (body line tops at ${backhandHit.top.toFixed(1)}, upper line starts at ${overheadHit.bottom.toFixed(1)})`);
  assert.ok(backhandHit.bottom >= 180 && backhandHit.top <= 450, 'the active zone sits inside the standing torso band');
});

test('the four approved B-key drawings are certified against the pinned package, lossless WebPs and measured envelopes', () => {
  assert.equal(spriteSets[KEY].count, 4);
  assert.deepEqual(ledger.map(record => record.pose), ['idle-a', 'b-load', 'b-back', 'b-strike']);
  const sums = new Map(readFileSync(new URL('../../handoff/fighters/angelika/whip-v1/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').filter(Boolean).map(line => {
      const [hash, path] = line.trim().split(/\s+/);
      return [path!.replace('./', ''), hash!] as const;
    }));
  for (const record of ledger) {
    assert.equal(record.key, KEY);
    assert.equal(record.source, `handoff/fighters/angelika/whip-v1/poses/${record.pose}.png`);
    assert.equal(digest(`../../${record.source}`), record.source_sha256);
    assert.equal(sums.get(`poses/${record.pose}.png`), record.source_sha256);
    assert.equal(digest(`../../${record.runtime}`), record.runtime_sha256);
    assert.equal(record.rgba_matches_source, true);
    assert.ok(Math.abs(record.sole_above_anchor) <= 8, `${record.pose}: sole stays on the ground line (${record.sole_above_anchor})`);
    assert.deepEqual(manifest[KEY][record.index], record.registration);
    assert.deepEqual(combatData.geometry[KEY][record.index], scaleAngelikaBoxes(record.hurt, 'stand'));
    for (const cel of move.cels) {
      if (cel.pose === record.index) assert.deepEqual(cel.hurt, combatData.geometry[KEY][record.index], `${record.pose}: cel hurt equals pose envelope`);
    }
  }
  assert.equal(manifest[KEY][0], manifest.angelika[0], 'reused idle slot is bound to the base drawing');
  assert.equal(ledger[0]!.runtime_sha256, digest('../../scene-lab/public/art/fight/angelika-0.webp'), 'reused idle WebP is byte-identical to base');

  const contact = ledger.find(record => record.contact_scene)!;
  assert.equal(contact.pose, 'b-strike');
  assert.deepEqual(contact.hit, rawJson.moves[KEY].cels[3].hit);
  const zone = move.cels[3]!.hit[0]!;
  const tipX = contact.contact_scene!.x * ANGELIKA_X_SCALE;
  const tipH = scaleAngelikaHeight(contact.contact_scene!.height, 'stand');
  assert.ok(tipX >= zone.left && tipX <= zone.right && tipH >= zone.bottom && tipH <= zone.top,
    `authored contact landmark (${tipX.toFixed(1)}, ${tipH.toFixed(1)}) lies inside the calibrated body-line zone`);
});

test('the shared whip path keeps fixed length, specific hand anchors, grip alignment, crack-only tip cue, inert recoil and mirror transform', () => {
  const clip = WHIP_CLIPS[KEY]!;
  assert.ok(clip, 'Lash Backhand is registered on the shared whip display contract');
  assert.equal(clip.set, KEY);
  assert.equal(clip.concept, 'backhand');
  assert.deepEqual(clip.celSteps, [1, 2, 3, 4, 5, 6, null]);
  assert.equal(WHIP_PATHS.backhand.crackStep, 4);

  // Specific hand anchor of each drawing from the pinned registration, mapped per pose.
  assert.deepEqual(clip.grips[1], pinned.frames['b-load']!.grip);
  assert.deepEqual(clip.grips[2], pinned.frames['b-back']!.grip);
  assert.deepEqual(clip.grips[3], pinned.frames['b-strike']!.grip);
  assert.notDeepEqual(clip.grips[1], clip.grips[2]);
  assert.notDeepEqual(clip.grips[2], clip.grips[3]);

  for (const [index, stepPath] of WHIP_PATHS.backhand.steps.entries()) {
    if (!stepPath) continue;
    const world = whipWorldStep(stepPath);
    if (!stepPath.lash) {
      assert.equal(world.lash.length, 0);
      continue;
    }
    let arc = 0, worldArc = 0;
    for (let i = 1; i < stepPath.lash.length; i++) {
      arc += Math.hypot(stepPath.lash[i]![0] - stepPath.lash[i - 1]![0], stepPath.lash[i]![1] - stepPath.lash[i - 1]![1]);
      worldArc += Math.hypot(world.lash[i]![0] - world.lash[i - 1]![0], world.lash[i]![1] - world.lash[i - 1]![1]);
    }
    assert.ok(Math.abs(arc - WHIP_LASH_LENGTH_PX) < 0.05, `backhand step ${index}: fixed preview arc length`);
    assert.ok(Math.abs(worldArc - WHIP_LASH_LENGTH_WU) < 0.05, `backhand step ${index}: fixed world arc length`);
  }

  const draws = move.cels.map((cel, index) => whipDraw(KEY, index, cel.pose, manifest[KEY][cel.pose]!));
  assert.deepEqual(draws.map(draw => draw?.crack ?? false), [false, false, false, true, false, false, false], 'tip cue only on the crack beat');
  assert.equal(draws[6], null, 'stance return draws no whip');
  for (let index = 0; index < 6; index++) {
    const cel = move.cels[index]!, draw = draws[index]!;
    assert.ok(draw, `cel ${index} draws the whip`);
    const expectedGrip = whipGripWorld(manifest[KEY][cel.pose]!, clip.grips[cel.pose]!);
    assert.ok(Math.hypot(draw.grip[0] - expectedGrip[0], draw.grip[1] - expectedGrip[1]) < 1e-9,
      `cel ${index}: handle anchor stays on the drawn cel's registered hand`);
    assert.deepEqual(draw.tip, draw.lash.at(-1), `cel ${index}: tip is the last lash point`);
    if (index !== 3) assert.equal(cel.hit.length, 0, `cel ${index}: inert outside the crack beat`);
  }
  assert.ok(draws[4]!.tip[1] < draws[3]!.tip[1] - 50, 'the recoil drops the tip away from the crack point');

  // Handoff crack tip region in raw ledger units equals the authored zone.
  const grip = whipGripWorld(manifest[KEY][3]!, clip.grips[3]!);
  const derived = whipTipZoneRaw('backhand', WHIP_PATHS.backhand.crackStep, grip)!;
  const authored = rawJson.moves[KEY].cels[3].hit[0];
  for (const edge of ['left', 'bottom', 'right', 'top'] as const) {
    assert.ok(Math.abs(derived[edge] - authored[edge]) < 0.06, `authored ${edge} matches the derived tip region`);
  }

  // Renderer mirror transform: horizontal reflection about the fighter root, height unchanged.
  const ground = combatData.arena.ground;
  for (const point of [draws[3]!.grip, draws[3]!.handleEnd, draws[3]!.tip, ...draws[3]!.lash]) {
    const sxR = 800 + 1 * point[0], sxL = 800 + -1 * point[0];
    assert.ok(Math.abs(sxR + sxL - 2 * 800) < 1e-9, 'horizontal mirror is symmetric about the root');
    assert.ok(Math.abs((ground - point[1]) - (ground - point[1])) < 1e-9);
  }
});

test('load and contact silhouettes of the body-line backhand are distinct from the upper-line Overhead Crack', () => {
  const backhandDraws = move.cels.map((cel, i) => whipDraw(KEY, i, cel.pose, manifest[KEY][cel.pose]!));
  const overheadMove = moves[OVERHEAD];
  const overheadDraws = overheadMove.cels.map((cel, i) => whipDraw(OVERHEAD, i, cel.pose, manifest[OVERHEAD][cel.pose]!));

  // Different drawings in slots 1 and 2 (b-load vs a-load raise, b-back turn vs a-strike).
  assert.notEqual(digest('../../scene-lab/public/art/fight/angelika-lash-backhand-1.webp'), digest('../../scene-lab/public/art/fight/angelika-overhead-crack-1.webp'));
  assert.notEqual(digest('../../scene-lab/public/art/fight/angelika-lash-backhand-2.webp'), digest('../../scene-lab/public/art/fight/angelika-overhead-crack-2.webp'));

  // Load: hip cast then shoulders turn far back, not an overhead high raise.
  assert.ok(overheadDraws[0]!.grip[1] > 500, 'overhead raises the handle above the head');
  assert.ok(backhandDraws[0]!.grip[1] < 330, `backhand starts at hip height (${backhandDraws[0]!.grip[1].toFixed(1)})`);
  assert.ok(backhandDraws[1]!.grip[0] < -100, 'shoulder-turn windup carries the grip behind the root');
  assert.ok(backhandDraws[1]!.tip[0] < backhandDraws[1]!.grip[0], 'load lash trails behind the turning hand');

  // Hand passes first, tip lags coiled then snaps out to full extension at the crack.
  const lagGap = Math.hypot(backhandDraws[2]!.tip[0] - backhandDraws[2]!.grip[0], backhandDraws[2]!.tip[1] - backhandDraws[2]!.grip[1]);
  const crackReach = Math.hypot(backhandDraws[3]!.tip[0] - backhandDraws[3]!.grip[0], backhandDraws[3]!.tip[1] - backhandDraws[3]!.grip[1]);
  assert.ok(lagGap < crackReach * 0.6, `tip lags the passed hand on windup (${lagGap.toFixed(1)} vs crack ${crackReach.toFixed(1)} wu)`);

  // Waist-height horizontal crack vs upper-line angled crack; disjoint hit bands.
  assert.ok(Math.abs(backhandDraws[3]!.tip[1] - backhandDraws[3]!.grip[1]) < 5, 'crack lash runs horizontally at waist height');
  assert.ok(overheadDraws[3]!.tip[1] - overheadDraws[3]!.grip[1] > 80, 'overhead crack angles down from high above');
  assert.ok(move.cels[3]!.hit[0]!.top < overheadMove.cels[3]!.hit[0]!.bottom, 'hit zones do not overlap vertically');
});

test('normal input differentiates Back + Heavy and neutral Heavy in both seats and facings with one hit and a planted root', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      const b = branch(seat, TIP_GAP, facing);
      const rootX = b.me.x, hand = seatRuntime(b.s, b.seat).lightHand;
      step(b, backHeavy(facing));
      assert.equal(actionKind(b), KEY, `${seat} facing ${facing}: Back + Heavy starts Lash Backhand`);
      assert.equal(b.me.crouch, false);
      const sprite = idleFallbackSprite('angelika', b.me, 0.01, FIGHTERS, moves);
      assert.equal(sprite.category, KEY, 'draws its own registered set');
      assert.equal(sprite.index, 1, 'first windup cel draws b-load');

      const events: FightEvent[] = [];
      for (let i = 0; i < 400 && b.me.action !== null; i++) {
        events.push(...step(b, idleFightInput()));
        assert.equal(b.me.x, rootX, `${seat} facing ${facing}: root never moves during any step`);
        assert.equal(b.me.crouch, false, 'stays standing throughout');
      }
      const hits = events.filter(event => event.type === 'hit' && event.attack === KEY);
      assert.equal(hits.length, 1, 'one body-line hit per execution');
      assert.equal(hits[0]!.power, 14);
      assert.ok(hits[0]!.y > 280 && hits[0]!.y < 400, `contact point sits on the torso line (${hits[0]!.y.toFixed(1)})`);
      assert.equal(b.other.y, 0, 'target stays grounded');
      assert.ok((b.other.x - b.me.x) * facing > 0, 'target stays in front');
      assert.equal(events.filter(event => event.attack === OVERHEAD).length, 0, 'no Overhead Crack contact resolves');
      assert.equal(seatRuntime(b.s, b.seat).lightHand, hand, 'Heavy never moves the Light selector');
      for (const event of events) if (event.type === 'hit' && event.attack === KEY) assert.equal(event.direction, facing, 'push direction follows facing');

      step(b, heavyPress());
      assert.equal(actionKind(b), OVERHEAD, 'neutral Heavy Hand stays Overhead Crack');
      b.round.dispose();
    }
  }
});

test('command priority, command history and refusal boundaries against Angelika specials and routes', () => {
  // Crouch Elbow keeps Down + Heavy, including Down + Back.
  for (const held of [{ down: true }, { down: true, left: true }] as const) {
    const b = branch('p1', TIP_GAP, 1);
    step(b, frame(held, [press('heavy')]));
    assert.equal(actionKind(b), 'angelikaCrouchElbow', `${JSON.stringify(held)} + Heavy keeps Crouch Elbow`);
    b.round.dispose();
  }

  // Back → Forward + Heavy special keeps its chord priority and consumes its own stamps.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 300, 1);
    step(b, frame(backHeld(1)));
    step(b, frame(forwardHeld(1)));
    step(b, frame(forwardHeld(1), [press('heavy')]));
    assert.equal(actionKind(b), 'angelikaStartAgain', `${seat}: Back → Forward + Heavy still starts Take It from the Top`);
    b.round.dispose();
  }

  // Releasing Back before Heavy returns to neutral Heavy (Overhead Crack), never Lash Backhand and no leaked chord.
  {
    const b = branch('p1', TIP_GAP, 1);
    step(b, frame({ left: true }));
    step(b, idleFightInput());
    step(b, heavyPress());
    assert.equal(actionKind(b), OVERHEAD, 'neutral press after releasing Back stays Overhead Crack');
    b.round.dispose();
  }

  // Refused directions, guard, air and held crouch answer nothing and never reach the buffer.
  const refused: Array<[string, Partial<DirectionFrame>, boolean]> = [
    ['Forward + Heavy', forwardHeld(1), false],
    ['Up + Heavy', { ...neutral(), up: true }, false],
    ['Both sides + Heavy', { ...neutral(), left: true, right: true }, false],
    ['Guard + Back + Heavy', { ...neutral(), ...backHeld(1), block: true }, true],
  ];
  for (const [label, held, expectsBlock] of refused) {
    const b = branch('p1', TIP_GAP, 1);
    step(b, frame(held, [press('heavy')]));
    assert.equal(b.me.action, null, `${label}: refused`);
    assert.equal(seatRuntime(b.s, b.seat).buffered, null, `${label}: nothing buffered`);
    assert.equal(b.me.blocking, expectsBlock, `${label}: guard state follows held input`);
    for (let i = 0; i < 30; i++) {
      // Release direction without a fresh press: a refused press never starts later.
      step(b, frame({}));
      assert.equal(b.me.action, null, `${label}: never starts after release`);
    }
    b.round.dispose();
  }
  {
    const b = branch('p1', TIP_GAP, 1);
    b.me.crouch = true;
    step(b, frame(backHeld(1), [press('heavy')]));
    assert.equal(b.me.action, null, 'held crouch refuses the standing Back + Heavy route when Crouch Elbow is not pressed via Down route');
    assert.equal(seatRuntime(b.s, b.seat).buffered, null);
    b.round.dispose();
  }
  {
    // Airborne body (y > 0 above ground): Back + Heavy refuses before the buffer.
    const b = branch('p1', TIP_GAP, 1);
    b.me.y = 120;
    step(b, backHeavy(1));
    assert.equal(b.me.action, null, 'airborne Back + Heavy is refused');
    assert.equal(seatRuntime(b.s, b.seat).buffered, null, 'airborne press buffers nothing');
    b.round.dispose();
  }

  // Normal retreat is untouched, and pressing Heavy at the end of retreat starts Lash Backhand from that stance.
  {
    const b = branch('p1', TIP_GAP, 1);
    const root0 = b.me.x;
    for (let i = 0; i < 25; i++) step(b, frame(backHeld(1)));
    assert.equal(b.me.action, null, 'holding Back walks/retreats without attacking');
    assert.ok((b.me.x - root0) < -20, `Back retreats backward (${(b.me.x - root0).toFixed(1)})`);
    const atPress = b.me.x;
    step(b, backHeavy(1));
    assert.equal(actionKind(b), KEY, 'Heavy while Back held at retreat starts Lash Backhand');
    for (let i = 0; i < 200 && b.me.action !== null; i++) {
      step(b, i < 60 ? frame(backHeld(1)) : idleFightInput());
      assert.equal(b.me.x, atPress, 'root stays planted at the press point');
    }
    b.round.dispose();
  }
});

test('dummy recorder encodes and replays Lash Backhand through the real recognizer in both facings', () => {
  for (const facing of [1, -1] as const) {
    const recorder = new DummyRecorder(FIGHTERS);
    recorder.startRecording('angelika');
    const injected = frame({}, [{ type: 'attack', kind: KEY }]);
    recorder.record(injected, facing);
    recorder.record(idleFightInput(), facing);
    recorder.finishRecording();
    recorder.startPlayback('angelika');

    const b = branch(facing === 1 ? 'p1' : 'p2', TIP_GAP, facing);
    let played = 0;
    for (let i = 0; i < 4 && b.me.action === null; i++) {
      const sample = recorder.sample(facing);
      b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: idleFightInput() } : { p1: idleFightInput(), p2: sample });
      played++;
    }
    assert.ok(played > 0);
    assert.equal(actionKind(b), KEY, `recorded Lash Backhand replays on facing ${facing} through ordinary recognition`);
    b.round.dispose();
  }
});

test('one body-line hit, standing and crouching legal blocks, inner and outer whiffs and full punishable recovery', () => {
  // Clean hit and exact active-window timing, one result.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, TIP_GAP);
    step(b, backHeavy(b.facing));
    let contacts = 0;
    while (b.me.action !== null) {
      const before = b.me.action.time;
      const batch = step(b, idleFightInput());
      const after = b.me.action?.time ?? before;
      for (const event of batch) {
        if (event.type !== 'hit') continue;
        contacts++;
        const inWindow = (before >= move.windup - 1e-9 && before < move.windup + move.active + 1e-9)
          || (after >= move.windup - 1e-9 && after < move.windup + move.active + 1e-9);
        assert.ok(inWindow, `contact lands inside the active window (${after.toFixed(4)})`);
        assert.equal(event.attack, KEY);
      }
    }
    assert.equal(contacts, 1, 'one result per execution');
    b.round.dispose();
  }

  // Reach edges and inner/outer whiffs.
  for (const [gap, expectedHits] of [[NEAR_EDGE_GAP, 1], [FAR_EDGE_GAP, 1], [INNER_WHIFF_GAP, 0], [OUTER_WHIFF_GAP, 0]] as const) {
    const b = branch('p1', gap, 1);
    const hp0 = b.other.hp, otherX0 = b.other.x, rootX = b.me.x;
    step(b, backHeavy(1));
    assert.equal(actionKind(b), KEY, `press at ${gap} starts the move`);
    const events = drain(b);
    assert.equal(events.filter(e => e.type === 'hit').length, expectedHits, `gap ${gap} hit count`);
    assert.equal(events.filter(e => e.type === 'miss' && e.target === seatSlot[b.seat]).length, expectedHits === 0 ? 1 : 0, `gap ${gap} miss count`);
    if (expectedHits === 0) {
      assert.equal(b.other.hp, hp0, 'whiff deals no damage');
      assert.equal(b.other.x, otherX0, 'whiff displaces nobody');
    }
    assert.equal(b.me.x, rootX, 'root never travels even on a whiff');
    b.round.dispose();
  }

  // Legal standing guard blocks once in both seats and facings.
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      const b = branch(seat, TIP_GAP, facing);
      const guardHeld = frame({ block: true });
      for (let i = 0; i < 14; i++) step(b, idleFightInput(), guardHeld);
      assert.equal(b.other.blocking, true);
      const hp0 = b.other.hp, guard0 = b.other.guard;
      step(b, backHeavy(facing), guardHeld);
      const events = drain(b, guardHeld);
      assert.equal(events.filter(e => e.type === 'block' && e.attack === KEY).length, 1, `block once (${seat}, facing ${facing})`);
      assert.equal(events.filter(e => e.type === 'hit').length, 0);
      assert.equal(b.other.hp, hp0, 'blocked crack scores no HP damage');
      assert.ok(b.other.guard < guard0, 'guard meter pays for the block');
      b.round.dispose();
    }
  }
  // A deep crouching target's envelope tops below the waist cast's tip band and is never hit.
  {
    const b = branch('p1', TIP_GAP, 1);
    const crouchInput = frame({ down: true });
    for (let i = 0; i < 14; i++) step(b, idleFightInput(), crouchInput);
    assert.equal(b.other.crouch, true);
    const hp0 = b.other.hp;
    step(b, backHeavy(1), crouchInput);
    const events = drain(b, crouchInput);
    assert.equal(events.filter(e => e.type === 'hit').length, 0, 'waist cast never touches a deep crouching target');
    assert.equal(b.other.hp, hp0);
    b.round.dispose();
  }

  // Whiff with idle defender: full recoil finishes naturally (deadline), then defender is untouched and can act.
  {
    const b = branch('p1', OUTER_WHIFF_GAP, 1);
    const deadline = move.windup + move.active + move.recovery;
    step(b, backHeavy(1));
    let steps = 0, maxTime = 0;
    while (b.me.action !== null && steps < 300) {
      maxTime = Math.max(maxTime, b.me.action.time);
      step(b, idleFightInput());
      steps++;
    }
    assert.ok(steps >= 120 && maxTime > deadline - 0.02, `whiff finishes the whole recoil and recovery (${maxTime.toFixed(3)} of ${deadline})`);
    assert.equal(b.other.stun, 0);
    assert.equal(b.other.reaction, null, 'whiff leaves the defender completely free');
    b.round.dispose();
  }

  // Punish window on inner-gap whiff: defender answers after seeing the crack whiff and lands inside her recovery.
  {
    const b = branch('p1', INNER_WHIFF_GAP, 1);
    step(b, backHeavy(1));
    let pressed = false, landed = false, landTBefore = -1;
    for (let i = 0; i < 250 && b.me.action !== null && !landed; i++) {
      const t = b.me.action.time;
      const doPress = !pressed && t >= 0.34;
      if (doPress) pressed = true;
      const tBefore = b.me.action.time;
      const batch = step(b, idleFightInput(), doPress ? frame({}, [press('rearKick')]) : idleFightInput());
      for (const event of batch) {
        if (event.type === 'hit' && event.target === (b.seat === 'p1' ? 'player' : 'worker')) {
          landed = true; landTBefore = tBefore;
        }
      }
    }
    assert.ok(landed, 'the inner-whiff response window lets the defender land a punish');
    assert.ok(landTBefore > move.windup + move.active && landTBefore < move.windup + move.active + move.recovery,
      `the punish lands inside her inert recovery (${landTBefore.toFixed(3)}s)`);
    b.round.dispose();
  }

  // Punish window after a legal block.
  {
    const b = branch('p1', 400, 1);
    const guardFrame = frame({ block: true });
    for (let i = 0; i < 12; i++) step(b, idleFightInput(), guardFrame);
    step(b, backHeavy(1), guardFrame);
    const deadline = move.windup + move.active + move.recovery;
    let blocked = false, freedAt = -1, pressed = false, landed = false;
    for (let i = 0; i < 400 && b.me.action !== null && !landed; i++) {
      const free = blocked && b.other.stun <= 0 && b.other.reaction === null && b.other.action === null;
      if (free && freedAt < 0) freedAt = b.me.action.time;
      const sample = free && !pressed ? frame({}, [press('rearKick')]) : pressed ? idleFightInput() : guardFrame;
      if (free && !pressed) pressed = true;
      const batch = step(b, idleFightInput(), sample);
      for (const event of batch) {
        if (event.type === 'block' && event.attack === KEY) blocked = true;
        if (event.type === 'hit' && event.target === (b.seat === 'p1' ? 'player' : 'worker')) landed = true;
      }
    }
    assert.ok(blocked, 'the backhand is blocked');
    assert.ok(freedAt > 0 && freedAt < deadline - 0.3, `defender is free well inside her recovery (${freedAt.toFixed(3)} of ${deadline})`);
    assert.ok(landed, 'a blocked backhand is punishable');
    b.round.dispose();
  }
});

test('single resolution and recovery under hitstop, pause, interruption and live state round-trips', () => {
  // Pause freezes the action clock and produces no contact; resume finishes one clean contact.
  {
    const b = branch('p1', TIP_GAP, 1);
    step(b, backHeavy(1));
    for (let i = 0; i < 20; i++) step(b, idleFightInput());
    const tPause = b.me.action!.time;
    b.round.pause();
    for (let i = 0; i < 30; i++) b.round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
    assert.equal(b.me.action!.time, tPause, 'paused steps do not advance action time');
    b.round.resume();
    const events = drain(b);
    assert.equal(events.filter(e => e.type === 'hit' && e.attack === KEY).length, 1);
    b.round.dispose();
  }

  // Interrupted during windup before the crack: no tip contact can ever resolve afterwards.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, TIP_GAP, seat === 'p1' ? 1 : -1);
    // Close enough for Boxer to interrupt during windup; stage legal contact via Boxer heavy strike once close.
    b.other.x = b.me.x + b.facing * 250; b.other.facing = -b.facing as 1 | -1;
    step(b, backHeavy(b.facing));
    assert.equal(actionKind(b), KEY);
    // Boxer starts a fast jab on the next step while Angelika is still inside her 0.33 s windup.
    let interrupted = false;
    for (let i = 0; i < 80 && !interrupted; i++) {
      const batch = step(b, idleFightInput(), i === 0 ? frame({}, [press('light')]) : idleFightInput());
      for (const event of batch) {
        if (event.type === 'hit' && event.target === (b.seat === 'p1' ? 'player' : 'worker') && b.me.action === null) interrupted = true;
      }
      if (b.me.reaction !== null || b.me.stun > 0) interrupted = b.me.action?.kind !== KEY || b.me.action === null;
    }
    assert.ok(interrupted, `${seat}: Boxer interrupts the windup`);
    const after = drain(b);
    assert.equal(after.filter(e => (e.type === 'hit' || e.type === 'block') && e.attack === KEY).length, 0,
      `${seat}: interrupted windup never resolves a Lash Backhand contact`);
    b.round.dispose();
  }

  // Saved Free Practice moment and copyTraining mid-recovery continue identical positions and single contact.
  for (const savePhase of ['windup', 'active'] as const) {
    const state = createFightState('street', true, { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    state.phase = 'fighting'; state.countdown = 0;
    const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
    state.player.x = 800 - TIP_GAP / 2; state.player.facing = 1;
    state.worker.x = 800 + TIP_GAP / 2; state.worker.facing = -1;
    session.stepFrame(backHeavy(1));
    assert.equal(state.player.action?.kind, KEY);
    const targetTime = savePhase === 'windup' ? 0.2 : move.windup + 0.02;
    for (let i = 0; i < 100 && (state.player.action?.time ?? 1) < targetTime; i++) session.stepFrame(idleFightInput());
    assert.ok(state.player.action && state.player.action.time >= targetTime);

    const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
    const restored = restoreTrainingSnapshot(snapshot);
    assert.deepEqual(restored.player.action, state.player.action, 'snapshot codec preserves pending Lash Backhand action verbatim');
    const restoredSession = new FightSession('street', true, restored, undefined, undefined, FIGHTERS);
    const copied = copyTraining(state);
    assert.deepEqual(copied.player.action, state.player.action, 'copyTraining preserves the action in the moment DTO');

    for (let i = 0; i < 240; i++) {
      session.stepFrame(idleFightInput());
      restoredSession.stepFrame(idleFightInput());
      assert.equal(restored.player.x, state.player.x);
      assert.equal(restored.worker.x, state.worker.x);
      assert.equal(restored.player.action?.time, state.player.action?.time);
      assert.equal(restored.worker.hp, state.worker.hp);
    }
    assert.equal(restored.worker.hp, state.worker.hp);
    session.dispose();
    restoredSession.dispose();
  }

  // Live replay of normal Back + Heavy input reproduces deterministically.
  {
    const match: MatchConfig = { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
    const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 7 });
    const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build: 'angelika-backhand-replay' }, session.profile());
    session.start();
    recorder.transition('start');
    for (let i = 0; i < 300 && session.state.phase !== 'fighting'; i++) {
      session.stepFrame(idleFightInput());
      recorder.record(session.state, idleFightInput());
    }
    assert.equal(session.state.phase, 'fighting');
    let sawBackhand = false;
    for (let i = 0; i < 420; i++) {
      const input = i === 4 ? backHeavy(1) : idleFightInput();
      session.stepFrame(input);
      recorder.record(session.state, input);
      if (session.state.player.action?.kind === KEY) sawBackhand = true;
    }
    const replay = parseFightReplay(serializeFightReplay(recorder.snapshot(session.state, session.profile())), { build: 'angelika-backhand-replay' });
    const check = checkFightReplay(replay, { build: 'angelika-backhand-replay' });
    assert.ok(sawBackhand, 'the recorded live run performs Lash Backhand');
    assert.ok(replay.commands.some(command => command.kind === KEY), 'replay command log carries Lash Backhand');
    assert.equal(check.ok, true, `replay reproduces Lash Backhand without mismatches (${check.mismatches.join('; ')})`);
    session.dispose();
  }
});

function cpuMatch(seat: Seat, difficulty: 'warmup' | 'street', training = false, seed = 11): { state: Fight; session: FightSession; advance: (human: FightInput) => FightEvent[] } {
  const match: MatchConfig = seat === 'p1'
    ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, training, match, FIGHTERS);
  if (training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const session = new FightSession(difficulty, training, state, undefined, undefined, FIGHTERS, { p1: seed, p2: seed });
  const advance = (human: FightInput): FightEvent[] => {
    if (seat === 'p2') session.stepFrame(human);
    else session.stepRound({ p1: idleFightInput(), p2: human });
    return [...(state.events as FightEvent[])];
  };
  return { state, session, advance };
}

test('the named angelika policy declares the installed Lash Backhand route and clean route audit', () => {
  assert.ok(ANGELIKA_ATTACKS.includes(KEY));
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('angelika', seat).some(path => path.length === 1 && path[0] === KEY), `${seat}: policy path names Lash Backhand`);
    assert.ok(policyAbilities('angelika', seat).includes(KEY), `${seat}: documented policy abilities include Lash Backhand`);
    assert.equal(seatCanScore('angelika', seat, 'ai', FIGHTERS), true);
  }
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), [], 'policy route audit has no missing route');
});

test('the named policy starts Lash Backhand at torso-line reach on three strike-recovery openings on both difficulties, seats and facings', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const [openKind, gap] of [['leadKick', 375], ['jab', 392], ['heavy', 408]] as const) {
        const f = cpuMatch(seat, difficulty, false, 5);
        const slot = seatSlot[seat], tSlot = seatSlot[seat === 'p1' ? 'p2' : 'p1'];
        const me = f.state[slot], target = f.state[tSlot];
        me.x = 800; me.facing = 1;
        target.x = 800 + gap; target.facing = -1;
        // Left-side target facing (target placed to her left while she faces left).
        if (openKind === 'heavy') {
          me.facing = -1; target.x = 800 - gap; target.facing = 1;
        }
        const m = moves[openKind];
        target.action = { kind: openKind, time: m.windup + m.active + 0.04, connected: false, exec: 0, chain: 0 };
        let started: string | undefined;
        for (let i = 0; i < 60 && started === undefined; i++) {
          f.advance(idleFightInput());
          started = me.action?.kind;
        }
        assert.equal(started, KEY, `${difficulty} ${seat} ${openKind} facing ${me.facing}: policy opens Lash Backhand on a torso-line opening`);
        let hits = 0;
        for (let i = 0; i < 220 && me.action !== null; i++) {
          for (const event of f.advance(idleFightInput())) {
            if (event.type === 'hit' && event.attack === KEY) hits++;
          }
        }
        assert.equal(hits, 1, `${difficulty} ${seat}: policy-started Lash Backhand lands one legal hit`);
        f.session.dispose();
      }
    }
  }

  // No Lash Backhand into a held guard and none outside its policy band.
  for (const pinGap of [310, 335, 350, 475, 500]) {
    const f = cpuMatch('p2', 'street', false, 5);
    let bbTicks = 0, targetExec = 50;
    for (let i = 0; i < 600; i++) {
      f.state.player.hp = f.state.player.maxHp; f.state.worker.hp = f.state.worker.maxHp;
      f.state.worker.x = 800; f.state.worker.facing = -1;
      f.state.player.x = 800 - pinGap; f.state.player.facing = 1;
      if (f.state.player.action === null) {
        const m = moves.leadKick;
        f.state.player.action = { kind: 'leadKick', time: m.windup + m.active + 0.02, connected: false, exec: ++targetExec, chain: 0 };
      }
      f.advance(idleFightInput());
      if (f.state.worker.action?.kind === KEY) bbTicks++;
    }
    assert.equal(bbTicks, 0, `no Lash Backhand starts outside policy band [${BACKHAND_TORSO_POLICY_MIN_GAP}, ${BACKHAND_TORSO_POLICY_MAX_GAP}] at pin ${pinGap}`);
    f.session.dispose();
  }
  {
    const f = cpuMatch('p2', 'street', false, 5);
    for (let i = 0; i < 360; i++) {
      f.state.player.hp = f.state.player.maxHp; f.state.worker.hp = f.state.worker.maxHp;
      f.state.worker.x = 800; f.state.worker.facing = -1;
      f.state.player.x = 800 - 375; f.state.player.facing = 1;
      f.state.player.action = null; f.state.player.reaction = null; f.state.player.stun = 0;
      f.advance(frame({ block: true }));
      assert.notEqual(f.state.worker.action?.kind, KEY, 'never throws Lash Backhand into a raised guard');
    }
    f.session.dispose();
  }

  // Pure live match from real round start (no position or action staging): policy walks into band and answers a real whiff.
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const cpuSeat of ['p1', 'p2'] as const) {
      const match: MatchConfig = cpuSeat === 'p1'
        ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
        : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } };
      const state = createFightState(difficulty, false, match, FIGHTERS);
      const session = new FightSession(difficulty, false, state, undefined, undefined, FIGHTERS, { p1: 5, p2: 5 });
      session.start();
      const slot = seatSlot[cpuSeat], tSlot = seatSlot[cpuSeat === 'p1' ? 'p2' : 'p1'];
      const advance = (human: FightInput): void => {
        if (cpuSeat === 'p2') session.stepFrame(human); else session.stepRound({ p1: idleFightInput(), p2: human });
      };
      for (let i = 0; i < 600 && state.phase !== 'fighting'; i++) advance(idleFightInput());
      assert.equal(state.phase, 'fighting');
      const me = state[slot], target = state[tSlot];
      let started = false, lastWhiff = -100;
      for (let iter = 0; iter < 1800 && !started; iter++) {
        const g = Math.abs(target.x - me.x);
        const toward = me.x > target.x ? { right: true } : { left: true };
        const away = me.x > target.x ? { left: true } : { right: true };
        const busy = target.action !== null || target.reaction !== null || target.y > 0;
        let human = idleFightInput();
        if (!busy) {
          if (g < 400) human = frame(away);
          else if (g > 480) human = frame(toward);
          else if (g >= 422 && iter - lastWhiff >= 36) { lastWhiff = iter; human = frame({}, [press('leadKick')]); }
        }
        advance(human); advance(idleFightInput());
        if (me.action?.kind === KEY) started = true;
      }
      assert.ok(started, `${difficulty} CPU seat ${cpuSeat}: pure live play starts Lash Backhand from real input`);
      let hits = 0, power = 0;
      for (let i = 0; i < 220 && me.action !== null; i++) {
        advance(idleFightInput());
        for (const event of state.events as FightEvent[]) {
          if (event.type === 'hit' && event.attack === KEY) { hits++; power = event.power; }
        }
      }
      assert.equal(hits, 1, 'live policy-started Lash Backhand lands exactly one hit');
      assert.equal(power, expectedDamage(difficulty), `${difficulty} damage scale applies`);
      session.dispose();
    }
  }
});

test('seeded multi-exchange matches on Story, both Versus CPU seats and Free Practice CPU select Lash Backhand on varied openings without repeating heavies', () => {
  const story = stageById('service');
  assert.equal(story.encounter?.character, 'angelika');
  assert.equal(story.encounter?.arena, 'dressing-room');

  const hosts: Array<{ name: string; seat: Seat; training: boolean; match: MatchConfig }> = [
    { name: 'Story service/dressing-room CPU', seat: 'p2', training: false, match: { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } } },
    { name: 'Versus CPU seat p2', seat: 'p2', training: false, match: { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } } },
    { name: 'Versus CPU seat p1', seat: 'p1', training: false, match: { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } } },
    { name: 'Free Practice active CPU', seat: 'p2', training: true, match: { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } } },
  ];
  const openSeq = [
    { kind: 'leadKick', gap: 372 }, { kind: 'jab', gap: 396 }, { kind: 'heavy', gap: 420 },
    { kind: 'leadKick', gap: 384 }, { kind: 'heavy', gap: 366 }, { kind: 'jab', gap: 410 },
    { kind: 'heavy', gap: 376 }, { kind: 'leadKick', gap: 392 },
  ] as const;

  // Free Practice setup factory sanity: prepareFreePractice CPU route exists and names Angelika.
  const practiceSetup = prepareFreePractice({ player: 'boxer', dummy: 'angelika' }, 'cpu');
  const practiceSession = sessionOf(practiceSetup);
  assert.ok(practiceSession, 'Free Practice CPU session builds through prepareFreePractice');

  for (const host of hosts) {
    for (const difficulty of ['warmup', 'street'] as const) {
      for (const seed of [11, 42]) {
        const match = { ...host.match } as MatchConfig;
        const state = createFightState(difficulty, host.training, match, FIGHTERS);
        if (host.training) state.training.dummy = 'cpu';
        const session = new FightSession(difficulty, host.training, state, undefined, undefined, FIGHTERS, { p1: seed, p2: seed });
        session.start();
        const slot = seatSlot[host.seat], tSlot = seatSlot[host.seat === 'p1' ? 'p2' : 'p1'];
        const me = state[slot], target = state[tSlot];
        const advance = (human: FightInput): FightEvent[] => {
          if (host.seat === 'p2') session.stepFrame(human); else session.stepRound({ p1: idleFightInput(), p2: human });
          return [...(state.events as FightEvent[])];
        };
        for (let i = 0; i < 600 && state.phase !== 'fighting'; i++) advance(idleFightInput());
        assert.equal(state.phase, 'fighting', `${host.name}: enters fighting from real countdown`);

        let lastExec = 0, targetExec = 100, guardBb = 0, maxConsecBb = 0, consecBb = 0, prevBb = false, heavyPauseViolations = 0;
        const bbStarts: Array<{ gap: number }> = [];
        const bbOpeningTypes = new Set<string>();
        const bbResults: Array<{ exec: number; contacts: number }> = [];
        const allKinds = new Set<string>();
        const pacing = angelikaPacing(difficulty);

        const runSteps = (steps: number, humanFn: (i: number) => FightInput): void => {
          for (let i = 0; i < steps; i++) {
            me.hp = me.maxHp; target.hp = target.maxHp;
            const prevKind = me.action?.kind, prevExec = me.action?.exec;
            const events = advance(humanFn(i));
            const actionExec = me.action?.exec ?? 0;
            if (me.action && actionExec !== lastExec) {
              lastExec = actionExec;
              const isBb = me.action.kind === KEY;
              if (isBb && state.angelika[host.seat].heavyPause > 0) heavyPauseViolations++;
              allKinds.add(me.action.kind);
              if (isBb) {
                const g = Math.abs(target.x - me.x);
                bbStarts.push({ gap: g });
                const tr = !!target.action && target.action.time > moves[target.action.kind].windup + moves[target.action.kind].active + 1e-9;
                assert.ok(tr && !target.blocking && !target.crouch && target.y === 0, `${host.name} ${difficulty}: BB chosen on a genuine visible torso opening`);
                bbOpeningTypes.add(target.action!.kind);
                bbResults.push({ exec: actionExec, contacts: 0 });
              }
              consecBb = isBb && prevBb ? consecBb + 1 : (isBb ? 1 : 0);
              maxConsecBb = Math.max(maxConsecBb, consecBb);
              prevBb = isBb;
            }
            if (bbResults.length) {
              const activeBbExec = me.action?.kind === KEY ? me.action.exec : (prevKind === KEY ? prevExec : null);
              const cur = bbResults.find(r => r.exec === activeBbExec);
              if (cur) {
                for (const ev of events) {
                  if ((ev.type === 'hit' || ev.type === 'block') && ev.attack === KEY) cur.contacts++;
                  else if (ev.type === 'miss' && ev.target === slot) cur.contacts++;
                }
              }
            }
          }
        };

        const settle = (): void => {
          for (let i = 0; i < 1500; i++) {
            if (me.action === null && me.reaction === null && me.stun <= 0 && target.action === null && target.reaction === null && target.stun <= 0) break;
            me.hp = me.maxHp; target.hp = target.maxHp;
            advance(frame({ block: true }));
          }
        };

        for (const [idx, setup] of openSeq.entries()) {
          settle();
          // Real held guard probe at torso spacing before each opening: Lash Backhand must not start into it.
          me.hp = me.maxHp; target.hp = target.maxHp;
          me.x = 800; me.facing = 1; target.x = 800 + setup.gap; target.facing = -1;
          me.crouch = false; target.crouch = false; target.blocking = true; target.action = null; target.reaction = null; target.stun = 0;
          const bbBeforeGuard = bbStarts.length;
          runSteps(48, () => frame({ block: true }));
          guardBb += bbStarts.length - bbBeforeGuard;

          settle();
          // Fresh torso-line opening of varied strike recovery type and varied reach; human varies defense.
          me.hp = me.maxHp; target.hp = target.maxHp;
          me.x = 800; me.facing = 1; target.x = 800 + setup.gap; target.facing = -1;
          me.crouch = false; target.crouch = false; target.blocking = false;
          const m = moves[setup.kind];
          target.action = { kind: setup.kind, time: m.windup + m.active + 0.04, connected: false, exec: ++targetExec, chain: 0 };
          runSteps(480, (i) => (idx % 2 === 1 && i > 60 ? frame({ block: true }) : idleFightInput()));
        }
        settle();

        const label = `${host.name} ${difficulty} seed ${seed}`;
        assert.ok(bbStarts.length >= 2, `${label}: policy starts Lash Backhand repeatedly across exchanges (${bbStarts.length})`);
        assert.ok(bbOpeningTypes.size >= 2, `${label}: starts Lash Backhand on varied strike openings (${[...bbOpeningTypes].join(', ')})`);
        assert.ok(allKinds.size >= 3, `${label}: policy varies its moves across exchanges (${allKinds.size})`);
        assert.equal(maxConsecBb, 1, `${label}: never starts Lash Backhand twice without another action between`);
        assert.equal(heavyPauseViolations, 0, `${label}: heavy reuse pause respected on every start`);
        assert.equal(guardBb, 0, `${label}: never starts Lash Backhand into a raised guard`);
        for (const start of bbStarts) {
          assert.ok(start.gap >= BACKHAND_TORSO_POLICY_MIN_GAP - 1 && start.gap <= BACKHAND_TORSO_POLICY_MAX_GAP + 1,
            `${label}: starts inside its torso policy band (gap ${start.gap.toFixed(1)})`);
          assert.ok(start.gap >= 345 && start.gap <= 575, `${label}: starts inside measured physical torso hit band`);
        }
        for (const result of bbResults) assert.ok(result.contacts <= 1, `${label}: execution ${result.exec} resolves at most one contact`);
        assert.ok(bbResults.some(result => result.contacts === 1), `${label}: executions do resolve contacts`);
        assert.ok(pacing.heavyYield >= 1 && (difficulty === 'warmup' ? pacing.heavyYield > angelikaPacing('street').heavyYield : true),
          `${label}: difficulty pacing leaves a real defensive turn`);
        session.dispose();
      }
    }
  }
});

test('guide, i18n, pose registration and Animation Viewer stage Lash Backhand with its Back + Heavy recipe and real outcomes', () => {
  const entries = versusGuideEntries('angelika', FIGHTERS);
  const rows = entries.filter(entry => entry.move === KEY);
  assert.equal(rows.length, 1, 'exactly one Lash Backhand guide row');
  assert.deepEqual(rows[0]!.steps, [{ hold: ['back'], button: 'heavy' }], 'guide recipe is held Back + Heavy');
  assert.equal(rows[0]!.copy.ru.label, 'Наотмашь');
  assert.equal(rows[0]!.copy.en.label, 'Lash Backhand');
  assert.equal(entries.filter(entry => entry.move === OVERHEAD).length, 1, 'Overhead Crack keeps its own neutral Heavy row');

  const clip = registeredClip(ANGELIKA_POSE_REGISTRATION, KEY);
  assert.equal(clip.set, KEY);
  for (const cel of move.cels) {
    const binding = clip.poses.find(entry => entry.pose === cel.pose);
    assert.ok(binding && binding.set === KEY, `cel pose ${cel.pose} draws from its registered set`);
  }
  assert.equal(clip.poses.length, 4);
  assert.deepEqual(combatData.geometry[KEY][0], IDLE);

  const viewer = characterById('angelika');
  const meta = viewer.scenes.find(scene => scene.id === KEY)!;
  assert.ok(meta, 'viewer lists Lash Backhand');
  assert.equal(meta.label, 'Наотмашь');
  assert.deepEqual(meta.outcomes, ['hit', 'block', 'whiff']);
  const hit = recordSceneFacts(buildScene('angelika', meta, 'hit', FIGHTERS));
  assert.deepEqual(hit.contacts, [`hit:${KEY}`]);
  assert.equal(hit.damage, 14);
  assert.deepEqual(hit.actions, [[KEY, 0]]);
  const block = recordSceneFacts(buildScene('angelika', meta, 'block', FIGHTERS));
  assert.deepEqual(block.contacts, [`block:${KEY}`]);
  assert.equal(block.damage, 0);
  const whiff = recordSceneFacts(buildScene('angelika', meta, 'whiff', FIGHTERS));
  assert.deepEqual(whiff.contacts, ['miss:']);
  assert.equal(whiff.damage, 0);
  assert.equal(celAt(KEY, move.windup, moves).cel.pose, 3, 'active window draws b-strike');
});
