import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFallbackPose, idleFallbackStatePose } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { FIGHTERS, fighterIdlePose, fighterIds, fighterRoster, fighterVitals, hasNamedPolicy } from '../src/fight/fighters.ts';
import { ANIMATOR_POSE_REGISTRATION, registeredPose } from '../src/fight/pose-registration.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { apply, fighterSprites, spriteMatrix } from '../src/fight/sprite.ts';
import { FightSession } from '../src/fight/session.ts';
import { VERSUS_ROSTER } from '../src/game/versus-select.ts';
import type { SpriteManifest } from '../src/fight/sprite-sets.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;

interface Fixture {
  session: FightSession;
  s: Fight;
  /** The human Boxer (seat p1). */
  boxer: Fight['player'];
  /** The CPU Animator (seat p2, named policy #857). */
  animator: Fight['player'];
}

/**
 * A fresh fighting fixture with the Animator as the CPU seat p2 and the Boxer
 * driven by real samples, exactly like the stand stages the WIP pair.
 */
function fixture(difficulty: 'warmup' | 'street', gap: number): Fixture {
  const match: MatchConfig = { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState(difficulty, false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  // The live round boundary keeps a seed the memory already carries (#931): the
  // fixture pins one documented seed so the observed opening is exact.
  s.animator.p1.seed = 7;
  s.animator.p1.rngState = 7;
  s.animator.p2.seed = 7;
  s.animator.p2.rngState = 7;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.player, animator: s.worker };
}

/** One production step: the sample reaches seat p1 only, the CPU seat runs the named policy. */
function step(f: Fixture, boxer: FightInput = idleFightInput()): FightEvent[] {
  f.session.stepFrame(boxer);
  return [...(f.s.events as FightEvent[])];
}

interface HitReport { events: FightEvent[] }

/**
 * Presses one attack and waits for the action to finish; returns the collected
 * events. The named CPU guards a live threat (#857), so a strike meant to land
 * goes through `strikeAtOpening` instead.
 */
function strike(f: Fixture, button: PressButton, held: Partial<DirectionFrame> = {}): HitReport {
  const events = step(f, frame(held, [press(button)]));
  for (let i = 0; i < 240 && f.boxer.action !== null; i++) events.push(...step(f, frame(held)));
  return { events };
}

/**
 * Stages a short stun — the one state where a committed body cannot guard — and
 * presses the attack into that window, so the ordinary hit resolves
 * deterministically against the CPU without a hand-staged hit.
 */
function strikeAtOpening(f: Fixture, button: PressButton, held: Partial<DirectionFrame> = {}): HitReport {
  f.animator.stun = 0.5;
  return strike(f, button, held);
}

/** Steps until the Animator's reaction, hurt flash and stun clear, or the round leaves the fight. */
function settle(f: Fixture): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 400 && f.s.phase === 'fighting' && (f.animator.reaction !== null || f.animator.hurt > 0 || f.animator.stun > 0); i++) {
    events.push(...step(f));
  }
  return events;
}

test('the released Animator registers as a selectable identity with combat vitals', () => {
  assert.deepEqual([...fighterIds()].filter(id => id === 'animator' || id === 'slider'), ['animator', 'slider'], 'the Animator registers after the shipped fighters and the released Slider follows (#943)');
  assert.deepEqual(fighterRoster().filter(id => id === 'animator'), ['animator'], 'the release joins the player-facing rosters (#858)');
  assert.ok(VERSUS_ROSTER.includes('animator' as never), 'the release joins the public versus roster');
  const d = FIGHTERS.descriptor('animator');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the human stand seat answers the shared Light, Heavy, Lead Kick and Rear Kick buttons');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick', 'animatorHighKick', 'animatorAirWheel', 'animatorClawPounce', 'animatorBrickPocket', 'animatorStandingBite', 'animatorCrouchingBite', 'animatorEdgeReturn', 'animatorHopDart', 'animatorHopRise'], 'the human stand seat owns movement, guards, the claw swipes, the crouch kick, the high two-foot kick, the Air Wheel, the claw pounce, the brick toss, both Light bites and the off-screen claw jump');
  assert.equal(d.policy, 'animator', 'the named seat-aware CPU policy answers with the registered kit (#857)');
  assert.equal(hasNamedPolicy('animator'), true);
  assert.equal(d.getup, 'natural', 'a downed Animator takes the shared natural rise');
  assert.equal(d.roster, true);
  assert.equal(d.picker, undefined, 'the public versus and free-practice pickers offer the released fighter like every other');
  assert.deepEqual(fighterVitals('animator'), { hp: combatData.fighters.worker.hp, walkSpeed: combatData.fighters.worker.walk },
    'health and speed live in the existing catalog combat slot (#858)');
  assert.equal(d.control, 'worker');
  assert.equal(d.geometry, 'animator');
  assert.equal(d.art.spriteSet, 'animator');
  assert.deepEqual(d.art.idle, { poses: [0, 1], durationsMs: [430, 330] }, 'the approved two-pose breathing loop');
  assert.deepEqual(d.art.walk, { set: 'animator', poses: [5, 6, 7, 8, 9, 10, 11], stride: 570 }, 'the approved seven-cel strut and its signed ground stride');
  assert.deepEqual(d.art.states, { crouch: 2, falling: 3, down: 4, blockHigh: 12, blockLow: 13, hurtLow: 14 },
    'the crouch, fall/ground poses and the #833 guards and low hurt ride the shared states after the walk cels');
  assert.equal(d.art.reactions, 'idle');
  // The base registration keeps both idle cels on one envelope and gives the
  // crouch, fall and grounded poses their measured zones; the walk bindings are
  // covered with the live cycle in animator-walk.test.ts, and the defense poses
  // carry their own measured zones after the walk cels.
  const idle0 = registeredPose(ANIMATOR_POSE_REGISTRATION, 0);
  const idle1 = registeredPose(ANIMATOR_POSE_REGISTRATION, 1);
  assert.deepEqual(idle0.contact, { table: 'animator' });
  assert.deepEqual(idle1.contact, { table: 'animator' }, 'both idle cels keep one stable contact envelope');
  for (const [pose, entry] of [[2, 2], [3, 3], [4, 4], [12, 12], [13, 13], [14, 14]] as const) {
    assert.deepEqual(registeredPose(ANIMATOR_POSE_REGISTRATION, pose).contact, { table: 'animatorStates', entry });
  }
  for (const pose of [12, 13, 14]) {
    const binding = registeredPose(ANIMATOR_POSE_REGISTRATION, pose);
    assert.equal(binding.set, 'animator');
    assert.equal(binding.frame, pose, 'the defense cels draw their own base-set frames after the walk cels');
  }
});

test('the runtime manifest carries the approved cels at the handoff registration', () => {
  const feral = JSON.parse(readFileSync(new URL('../../handoff/animator/feral-base-v1/registration.json', import.meta.url), 'utf8')) as {
    variants: Record<string, { width: number; height: number; anchorX: number; anchorY: number; scale: number; alphaBounds: number[] }>;
  };
  const defense = JSON.parse(readFileSync(new URL('../../handoff/animator/movement-defense-v1/registration.json', import.meta.url), 'utf8')) as {
    sprites: Record<string, { anchor: number[]; scale: number; size: number[]; visualAlphaBounds: number[] }>;
  };
  const base = ['idle-0', 'idle-1', 'crouch', 'fall', 'down'] as const;
  const defenseNames = ['guard-high', 'guard-low', 'hurt-low'] as const;
  const animatorDefenseStart = 12;
  // The walk range (5..11) is covered with its own pinned registration in
  // animator-walk.test.ts, the claw range (15..18) in animator-claws.test.ts and
  // the crouching kick (19..22) in animator-crouch-kick.test.ts; this witness
  // checks the base and defense frames.
  for (const [index, frame] of manifest.animator.entries()) {
    if (index >= 15 || index >= base.length && index < animatorDefenseStart) continue;
    const source = index < base.length
      ? feral.variants[base[index]!]!
      : (() => {
        const sprite = defense.sprites[defenseNames[index - animatorDefenseStart]!]!;
        return { width: sprite.size[0], height: sprite.size[1], anchorX: sprite.anchor[0], anchorY: sprite.anchor[1], scale: sprite.scale };
      })();
    const name = index < base.length ? base[index]! : defenseNames[index - animatorDefenseStart]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: source.width, height: source.height, anchorX: source.anchorX, anchorY: source.anchorY, scale: source.scale },
      `${name} registers the pinned handoff frame`,
    );
  }
  assert.deepEqual(manifest.animator[3]!.visibleBounds, feral.variants.fall!.alphaBounds, 'the fall cel registers its measured visible bounds');
  assert.deepEqual(manifest.animator[4]!.visibleBounds, feral.variants.down!.alphaBounds, 'the grounded cel registers its measured visible bounds');
});

test('the approved cels are certified: pinned sources, lossless WebP, SHA-256 and the rgba ledger', () => {
  type Record = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    rgba_matches_source: boolean; bbox: number[]; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [0, 1, 2, 3, 4]);
  assert.deepEqual(records.map(record => record.id), ['animator-idle-0', 'animator-idle-1', 'animator-crouch', 'animator-fall', 'animator-down']);
  const sums = new Map(readFileSync(new URL('../../handoff/animator/feral-base-v1/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path.replace(/^\.\//, ''), hash];
    }));
  for (const record of records) {
    assert.equal(record.key, 'animator');
    assert.equal(record.source_revision, '1800ec00e14931162d522e40727aedf7098ddf55', record.id);
    assert.equal(record.rgba_matches_source, true, `${record.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    assert.equal(record.source_sha256, sums.get(record.source.replace('handoff/animator/feral-base-v1/', '')),
      `${record.source} must match the pinned sums`);
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${record.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    assert.deepEqual(
      { width: record.registration.width, height: record.registration.height, anchorX: record.registration.anchorX, anchorY: record.registration.anchorY, scale: record.registration.scale },
      { width: manifest.animator[record.index]!.width, height: manifest.animator[record.index]!.height, anchorX: manifest.animator[record.index]!.anchorX, anchorY: manifest.animator[record.index]!.anchorY, scale: manifest.animator[record.index]!.scale },
      `${record.id} matches the runtime manifest frame`,
    );
  }
  // The airborne fall keeps its registered 31 px boot clearance; the grounded pose settles on the floor.
  assert.equal(records[0]!.sole_above_anchor, 0);
  assert.equal(records[1]!.sole_above_anchor, 0);
  assert.equal(records[2]!.sole_above_anchor, 0);
  assert.equal(records[3]!.sole_above_anchor, 31.006, 'the airborne fall cel keeps its preview clearance');
  assert.equal(records[4]!.sole_above_anchor, 0, 'the grounded pose settles exactly on the floor');
});

test('the approved guard and crouched-hit cels are certified against the movement-defense handoff', () => {
  type LedgerRecord = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    rgba_matches_source: boolean; bbox: number[]; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-defense-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
  assert.deepEqual(records.map(record => record.index), [12, 13, 14]);
  assert.deepEqual(records.map(record => record.id), ['animator-guard-high', 'animator-guard-low', 'animator-hurt-low']);
  const sums = new Map(readFileSync(new URL('../../handoff/animator/movement-defense-v1/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path.replace(/^\.\//, ''), hash];
    }));
  const defense = JSON.parse(readFileSync(new URL('../../handoff/animator/movement-defense-v1/registration.json', import.meta.url), 'utf8')) as {
    sprites: Record<string, { anchor: number[]; scale: number; size: number[]; visualAlphaBounds: number[]; sha256: string }>;
  };
  const names = ['guard-high', 'guard-low', 'hurt-low'];
  for (const [i, record] of records.entries()) {
    const name = names[i]!;
    assert.equal(record.key, 'animator');
    assert.equal(record.source_revision, '48b5c2502bd0b4f1deb0cfe54413aa48febd302b', record.id);
    assert.equal(record.rgba_matches_source, true, `${record.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    assert.equal(record.source_sha256, sums.get(record.source.replace('handoff/animator/movement-defense-v1/', '')),
      `${record.source} must match the pinned sums`);
    assert.equal(record.source_sha256, defense.sprites[name]!.sha256, `${record.source} is the cel the pinned registration names`);
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${record.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const sprite = defense.sprites[name]!;
    assert.deepEqual(
      { width: record.registration.width, height: record.registration.height, anchorX: record.registration.anchorX, anchorY: record.registration.anchorY, scale: record.registration.scale },
      { width: sprite.size[0], height: sprite.size[1], anchorX: sprite.anchor[0], anchorY: sprite.anchor[1], scale: sprite.scale },
      `${record.id} keeps the pinned anchor and scale`,
    );
    assert.deepEqual(record.bbox, sprite.visualAlphaBounds, `${record.id} keeps the pinned silhouette bounds`);
    assert.equal(record.sole_above_anchor, 0, `${record.id} settles on the floor line`);
    assert.deepEqual(
      { width: record.registration.width, height: record.registration.height, anchorX: record.registration.anchorX, anchorY: record.registration.anchorY, scale: record.registration.scale },
      { width: manifest.animator[record.index]!.width, height: manifest.animator[record.index]!.height, anchorX: manifest.animator[record.index]!.anchorX, anchorY: manifest.animator[record.index]!.anchorY, scale: manifest.animator[record.index]!.scale },
      `${record.id} matches the runtime manifest frame`,
    );
  }
});

test('the idle clip breathes through both transitions and loops: 430 ms then 330 ms', () => {
  const at = (ms: number): number => fighterIdlePose('animator', ms / 1000, FIGHTERS);
  assert.equal(at(0), 0);
  assert.equal(at(429), 0, 'cel 0 holds its 430 ms');
  assert.equal(at(430), 1, 'cel 1, the corrected palette, takes over at 430 ms');
  assert.equal(at(759), 1, 'cel 1 holds its 330 ms');
  assert.equal(at(760), 0, 'the loop returns to cel 0 after 760 ms');
  assert.equal(at(430 + 330 + 430), 1, 'the second cycle repeats the same order');
});

test('the corrected palette stays on the moving upper body and the fixed feet of the second idle cel', () => {
  // The handoff's color-check master values, sampled from opaque material
  // pixels of the color-corrected source cel; the runtime ledger pins the
  // byte-exact encoding, so the runtime drawing carries the same colors.
  const sums = new Map(readFileSync(new URL('../../handoff/animator/feral-base-v1/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path.replace(/^\.\//, ''), hash];
    }));
  for (const frame of ['frames/idle-0.png', 'frames/idle-1.png'] as const) {
    const record = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as Array<{ source: string; source_sha256: string }>;
    const pinned = record.find(entry => entry.source.endsWith(frame))!;
    assert.equal(pinned.source_sha256, sums.get(frame), `${frame} is the pinned approved cel`);
  }
  const colorCheck = JSON.parse(readFileSync(new URL('../../handoff/animator/feral-base-v1/color-check.json', import.meta.url), 'utf8')) as {
    canvas: Record<string, { master: number[]; after: number[] }>;
  };
  for (const [material, check] of Object.entries(colorCheck.canvas)) {
    assert.ok(Math.abs(check.after[0]) <= 9 && Math.abs(check.after[1]) <= 5 && Math.abs(check.after[2]) <= 5,
      `${material} stays inside the approved corrected-palette tolerance`);
  }
});

test('the crouch grant answers held down through the shared controls and releases back to the idle loop', () => {
  // The Animator drives the human seat p1 so the shared human control path
  // authorizes the held crouch through the grant.
  const match: MatchConfig = { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', false, match);
  s.player.x = 430;
  s.worker.x = 900;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  const idleBefore = idleFallbackPose('animator', s.player, s.time, FIGHTERS);
  assert.ok(idleBefore === 0 || idleBefore === 1, 'the breathing loop is live before the crouch');
  // Hold down: the shared control path authorizes the crouch and the low pose draws.
  for (let i = 0; i < 12; i++) session.stepFrame(frame({ down: true }));
  assert.equal(s.player.crouch, true, 'the declared crouch grant enters the held stance');
  assert.equal(idleFallbackStatePose('animator', s.player, FIGHTERS), 2, 'the four-point crouch is the live state pose');
  // The low envelope hugs the crouched silhouette: far shorter than the standing envelope.
  const low = fighterGeometry(s.player, true, undefined, 'animator');
  const standingTop = Math.max(...combatData.geometry.animator.map(box => box.top));
  const lowTop = Math.max(...low.hurt.map(box => box.top));
  assert.ok(lowTop < standingTop / 2, `the crouch envelope stays low: ${lowTop} vs standing ${standingTop}`);
  assert.equal(Math.min(...low.hurt.map(box => box.bottom)), 0, 'the low envelope starts at the ground line');
  // Release: the shared control path leaves the stance and the idle loop resumes.
  for (let i = 0; i < 12; i++) session.stepFrame(idleFightInput());
  assert.equal(s.player.crouch, false, 'the crouch releases with the held direction');
  assert.equal(idleFallbackStatePose('animator', s.player, FIGHTERS), null, 'no declared state pose while standing');
  assert.ok([0, 1].includes(idleFallbackPose('animator', s.player, s.time, FIGHTERS)), 'the breathing loop resumes');
  // An undeclared attack button stays refused; Light and Lead Kick have their own coverage.
  const hp = s.worker.hp;
  session.stepFrame(frame({}, [press('heavy')]));
  for (let i = 0; i < 60; i++) session.stepFrame(idleFightInput());
  assert.equal(s.worker.hp, hp, 'no ungranted press starts an action or scores');
  session.dispose();
});

test('the ordinary knockdown draws the grounded pose on the floor and returns to the idle loop', () => {
  const f = fixture('street', 240);
  // ↓ + back + the front-kick button: the grounded sweep knocks down. The named
  // CPU guards a staged threat, so the sweep lands in the window where the CPU
  // is committed to its own clip.
  const { events } = strikeAtOpening(f, 'leadKick', { down: true, left: true });
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'worker'), 'the sweep lands');
  assert.equal(f.animator.reaction, 'down', 'the shared knockdown reaction applies');
  assert.equal(f.animator.y, 0, 'the sweep keeps the body grounded');
  const grounded = idleFallbackStatePose('animator', f.animator, FIGHTERS);
  assert.ok(grounded === 3 || grounded === 4, 'the dedicated fall or grounded pose answers the knockdown');
  // The grounded pose settles exactly on the floor around the side silhouette;
  // the airborne fall cel keeps its registered 31 px clearance while its flash lives.
  let sawGroundPose = false;
  for (let i = 0; i < 120 && f.s.phase === 'fighting'; i++) {
    if (idleFallbackStatePose('animator', f.animator, FIGHTERS) === 4) {
      const zone = fighterGeometry(f.animator, true, undefined, 'animator');
      assert.equal(Math.min(...zone.hurt.map(box => box.bottom)), 0, 'the grounded envelope starts at the ground line');
      sawGroundPose = true;
      break;
    }
    step(f);
  }
  assert.ok(sawGroundPose, 'the grounded pose settles on the floor during the knockdown');
  settle(f);
  assert.equal(f.animator.reaction, null, 'the natural rise ends the knockdown');
  assert.equal(idleFallbackStatePose('animator', f.animator, FIGHTERS), null);
  assert.ok([0, 1].includes(idleFallbackPose('animator', f.animator, f.s.time, FIGHTERS)) ||
    f.animator.action !== null || f.animator.walk !== null,
    'the Animator is back on its feet under its own control');
  assert.ok(f.animator.hp < f.animator.maxHp, 'the knockdown carried its ordinary damage');
  f.session.dispose();
});

test('the KO launch rides the fall cel at the model elevation and settles the grounded pose on the floor', () => {
  const f = fixture('street', 240);
  f.animator.hp = 20;
  strikeAtOpening(f, 'light', { up: true });
  assert.equal(f.animator.hp, 0, 'the launch finished the WIP');
  assert.equal(f.s.ending?.reason, 'ko');
  assert.equal(f.animator.reaction, 'down', 'the shared ending keeps the down reaction');
  // While airborne, the fall cel rides the real model elevation — no extra travel.
  let sawAirborne = false;
  for (let i = 0; i < 120 && f.s.phase === 'ending' && f.animator.y > 0; i++) {
    const [draw] = fighterSprites(f.animator, true, manifest, f.s.time, f.s.ending, false, false, undefined, undefined, undefined, 'animator', FIGHTERS);
    assert.equal(draw!.index, 3, 'the airborne fall cel draws while the body flies');
    assert.equal(draw!.y, combatData.arena.ground - f.animator.y, 'the fall cel rides the exact model elevation');
    sawAirborne = true;
    step(f);
  }
  assert.ok(sawAirborne, 'the KO launch leaves the ground');
  // Once settled, the grounded pose draws exactly on the floor through ko and fade.
  let sawGrounded = false;
  for (let i = 0; i < 400 && f.s.phase !== 'win'; i++) {
    if (f.animator.y === 0) {
      const [draw] = fighterSprites(f.animator, true, manifest, f.s.time, f.s.ending, false, false, undefined, undefined, undefined, 'animator', FIGHTERS);
      assert.equal(draw!.index, 4, 'the grounded side pose draws once the body settles');
      assert.equal(draw!.y, combatData.arena.ground, 'the grounded pose never floats above the floor');
      sawGrounded = true;
    }
    step(f);
  }
  assert.ok(sawGrounded, 'the grounded pose settles on the floor');
  assert.equal(f.s.phase, 'win', 'the usual result follows fall → ko → fade');
  f.session.dispose();
});

test('the same registered artwork mirrors across both seats and facings', () => {
  // Seat p2 (facing left): the left-facing reference art draws unmirrored.
  const p2 = fixture('street', 500);
  const [rightSeat] = fighterSprites(p2.animator, true, manifest, p2.s.time, null, false, false, undefined, undefined, undefined, 'animator', FIGHTERS);
  assert.equal(rightSeat!.facing, 1, 'the p2 seat draws the left-facing reference art unmirrored');
  assert.equal(rightSeat!.category, 'animator');
  assert.ok([0, 1].includes(rightSeat!.index), 'the breathing idle draws in either seat');
  const idleBoxes = combatData.geometry.animator;
  const worldIdle = fighterGeometry(p2.animator, true, undefined, 'animator');
  assert.ok(Math.abs(worldIdle.hurt[0]!.bottom - p2.animator.y) < 1e-9, 'the envelope maps to the ground line');
  const width = Math.abs(worldIdle.hurt[0]!.right - worldIdle.hurt[0]!.left);
  assert.ok(Math.abs(width - (idleBoxes[0]!.right - idleBoxes[0]!.left)) < 0.2, 'the measured width survives the world mapping');
  p2.session.dispose();
  // Seat p1 (facing right): the same artwork mirrors.
  const match: MatchConfig = { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState('street', false, match);
  s.player.x = 430;
  s.worker.x = 900;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  const [leftSeat] = fighterSprites(s.player, false, manifest, s.time, null, false, false, undefined, undefined, undefined, 'animator', FIGHTERS);
  assert.equal(leftSeat!.facing, -1, 'the p1 seat mirrors the same artwork');
  const worldMirrored = fighterGeometry(s.player, false, undefined, 'animator');
  assert.ok(Math.abs(Math.abs(worldMirrored.hurt[0]!.right - worldMirrored.hurt[0]!.left) - width) < 0.2,
    'the mirrored facing keeps the same measured width');
  session.dispose();
});

test('the named CPU Animator opens the range with the brick and engages on either difficulty', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = fixture(difficulty, 700);
    const startX = f.animator.x;
    let firstAction: string | null = null;
    let brickHit: FightEvent | null = null;
    let pounceHit: FightEvent | null = null;
    for (let i = 0; i < 2400 && pounceHit === null; i++) {
      const events = step(f);
      if (firstAction === null && f.animator.action !== null) firstAction = f.animator.action.kind;
      brickHit ??= events.find(event => event.type === 'hit' && event.attack === 'animatorBrickPocket') ?? null;
      pounceHit = events.find(event => event.type === 'hit' && event.attack === 'animatorClawPounce') ?? pounceHit;
    }
    assert.equal(firstAction, 'animatorBrickPocket', 'the approach opens with the brick throw through the shared gate');
    assert.ok(brickHit, 'the opening brick reaches the standing Boxer');
    assert.ok(f.animator.x < startX, 'after the opener the CPU closes the distance on the walk');
    assert.ok(pounceHit, 'the engagement lands with the two-paw claw pounce');
    // The existing difficulty settings stay meaningful: the shared damage scale
    // scales the AI seat's contacts on Warmup and keeps the catalog values on Street.
    assert.equal(f.boxer.hp, 200 - (difficulty === 'street' ? 12 : 8) - (difficulty === 'street' ? 20 : 13),
      `${difficulty} scales the Animator's contacts`);
    assert.equal(f.animator.hp, f.animator.maxHp, 'the idle Boxer answers nothing');
    f.session.dispose();
  }
});

test('the named CPU Animator guards a live threat: standing against a mid strike, low against a low one', () => {
  // A long mid strike in reach: the standing high guard meets it after the
  // observation delay and costs no health (#899). The fast jab itself is the
  // measured no-instant-response case and lands unanswered.
  const jab = fixture('street', 300);
  step(jab, frame({}, [press('light')]));
  let jabGuarded = false;
  let jabLanded = false;
  for (let i = 0; i < 60 && !(jabGuarded && jabLanded); i++) {
    const events = step(jab);
    jabGuarded ||= jab.animator.blocking;
    jabLanded ||= events.some(event => event.type === 'hit');
  }
  assert.equal(jabGuarded, false, 'the fast jab draws no instant guard');
  assert.equal(jabLanded, true, 'the fast jab lands unanswered');
  jab.session.dispose();

  const heavy = fixture('street', 200);
  step(heavy, frame({}, [press('heavy')]));
  let guarded = false;
  for (let i = 0; i < 60 && !guarded; i++) {
    step(heavy);
    guarded = heavy.animator.blocking;
  }
  assert.equal(guarded, true, 'the live mid threat raises the standing guard after the delay');
  assert.equal(heavy.animator.crouch, false, 'the mid threat keeps the standing stance');
  for (let i = 0; i < 90 && heavy.boxer.action !== null; i++) step(heavy);
  assert.equal(heavy.animator.hp, heavy.animator.maxHp, 'the standing guard takes no health damage');
  heavy.session.dispose();

  // A low strike in reach: the low guard crouches under it and costs no health.
  const low = fixture('street', 350);
  step(low, frame({ down: true }, [press('light')]));
  let lowGuarded = false;
  for (let i = 0; i < 90 && !lowGuarded; i++) {
    step(low);
    lowGuarded = low.animator.blocking && low.animator.crouch;
  }
  assert.equal(lowGuarded, true, 'the live low threat takes the crouching guard');
  for (let i = 0; i < 90 && low.boxer.action !== null; i++) step(low);
  assert.equal(low.animator.hp, low.animator.maxHp, 'the low guard takes no health damage');
  low.session.dispose();
});

test('a few ordinary Boxer hits take the Animator through the usual KO to the result', () => {
  const f = fixture('street', 240);
  // The named CPU guards staged threats (#857): each ordinary hit lands in the
  // committed window where the CPU cannot guard, keeping the short path to KO a
  // few ordinary hits long from the staged pool.
  f.animator.hp = 30;
  let landed = 0;
  for (let round = 0; round < 12 && f.s.phase === 'fighting' && f.animator.hp > 0; round++) {
    const hp = f.animator.hp;
    strikeAtOpening(f, round % 3 === 2 ? 'heavy' : 'light');
    if (f.animator.hp < hp) landed++;
    settle(f);
  }
  assert.ok(landed >= 2 && landed <= 6, `the WIP keeps a short path to KO: ${landed} ordinary hits`);
  assert.ok(f.s.ending, 'the finishing hit reaches the shared ending');
  assert.equal(f.s.ending!.reason, 'ko');
  assert.equal(f.animator.hp, 0);
  for (let i = 0; i < 400 && f.s.phase !== 'win'; i++) step(f);
  assert.equal(f.s.phase, 'win', 'the usual result follows fall → ko → fade');
  assert.ok(f.boxer.hp < 200, 'the named CPU scores back during the exchange');
  f.session.dispose();
});

interface Duo {
  session: FightSession;
  s: Fight;
  /** Seat p1. */
  p1: Fight['player'];
  /** Seat p2. */
  p2: Fight['player'];
  /** Steps both seats with real samples, like the stand's two human seats. */
  step(p1?: FightInput, p2?: FightInput): FightEvent[];
}

/** A human-vs-human fixture: both seats sample real input frames, so the Animator answers on either side deterministically. */
function duo(gap: number, animatorOn: 'p1' | 'p2' = 'p1'): Duo {
  const match: MatchConfig = animatorOn === 'p1'
    ? { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }
    : { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'human' } };
  const s = createFightState('street', false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return {
    session, s, p1: s.player, p2: s.worker,
    step(p1Input: FightInput = idleFightInput(), p2Input: FightInput = idleFightInput()): FightEvent[] {
      session.stepRound({ p1: p1Input, p2: p2Input });
      return [...(s.events as FightEvent[])];
    },
  };
}

/** Steps the duo with per-seat inputs until `while` turns false, collecting events. */
function steps(d: Duo, count: number, inputs: () => { p1?: FightInput; p2?: FightInput }, stop?: () => boolean): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < count; i++) {
    if (stop?.()) break;
    const { p1, p2 } = inputs();
    events.push(...d.step(p1, p2));
  }
  return events;
}

/** One press of `button` from seat p2 on the first step only; both seats keep holding their frames throughout. */
function strikeFromP2(held: Partial<DirectionFrame>, button: PressButton, defender: Partial<DirectionFrame> = {}): () => { p1?: FightInput; p2?: FightInput } {
  let pressed = false;
  return () => ({ p1: frame(defender), p2: pressed ? frame(held) : (pressed = true, frame(held, [press(button)])) });
}

/** The same single press from seat p1, with both held frames kept. */
function strikeFromP1(held: Partial<DirectionFrame>, button: PressButton, defender: Partial<DirectionFrame> = {}): () => { p1?: FightInput; p2?: FightInput } {
  let pressed = false;
  return () => ({ p1: pressed ? frame(held) : (pressed = true, frame(held, [press(button)])), p2: frame(defender) });
}

test('the shared guard control draws the two approved guards and returns through the crouch to idle', () => {
  // First seat, mirrored art: the held guard takes the standing guard cel.
  const d = duo(500);
  steps(d, 30, () => ({ p1: frame({ block: true }) }));
  assert.equal(d.p1.blocking, true, 'the declared guard grant enters the held stance');
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), 12, 'the standing guard pose draws: both mitts over the head');
  let zone = fighterGeometry(d.p1, false, undefined, 'animator');
  assert.deepEqual(zone.hurt, combatData.geometry.animatorStates[12]!.map(box =>
    ({ left: d.p1.x + box.left, bottom: box.bottom, right: d.p1.x + box.right, top: box.top })), 'the standing guard collides with its own envelope');
  // Down held with the guard: the distinct crouching guard, mask on the floor.
  steps(d, 20, () => ({ p1: frame({ block: true, down: true }) }));
  assert.equal(d.p1.crouch, true, 'the held down keeps the crouch flag under the guard');
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), 13, 'the crouching guard pose draws');
  zone = fighterGeometry(d.p1, false, undefined, 'animator');
  assert.ok(Math.max(...zone.hurt.map(box => box.top)) < 300, 'the crouching guard envelope stays low');
  // Release the guard while down is held: the ordinary #830 crouch once the stance permits.
  steps(d, 20, () => ({ p1: frame({ down: true }) }));
  assert.equal(d.p1.blocking, false, 'the guard releases with the held input');
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), 2, 'the four-point crouch returns');
  // Release both: the breathing idle.
  steps(d, 20, () => ({}));
  assert.equal(d.p1.crouch, false);
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), null);
  assert.ok([0, 1].includes(idleFallbackPose('animator', d.p1, d.s.time, FIGHTERS)), 'the idle loop resumes');
  d.session.dispose();

  // Second seat, unmirrored art: the same shared control path answers.
  const e = duo(500, 'p2');
  steps(e, 30, () => ({ p2: frame({ block: true }) }));
  assert.equal(e.p2.blocking, true);
  assert.equal(idleFallbackStatePose('animator', e.p2, FIGHTERS), 12, 'the standing guard draws unmirrored on the second seat');
  const drawn = fighterSprites(e.p2, true, manifest, e.s.time, null, false, false, undefined, undefined, undefined, 'animator', FIGHTERS);
  assert.equal(drawn[0]!.index, 12, 'the approved guard cel draws');
  assert.equal(drawn[0]!.facing, 1, 'the left-facing reference art stays unmirrored on the second seat');
  steps(e, 20, () => ({ p2: frame({ block: true, down: true }) }));
  assert.equal(idleFallbackStatePose('animator', e.p2, FIGHTERS), 13);
  steps(e, 20, () => ({ p2: frame({ down: true }) }));
  assert.equal(idleFallbackStatePose('animator', e.p2, FIGHTERS), 2);
  steps(e, 20, () => ({}));
  assert.ok([0, 1].includes(idleFallbackPose('animator', e.p2, e.s.time, FIGHTERS)));
  e.session.dispose();
});

test('a blocked low attempt keeps the crouching guard, spends meter and never shows the crouched hit cel', () => {
  const d = duo(210);
  // The crouching guard under real input, then the Boxer's low attempt.
  steps(d, 30, () => ({ p1: frame({ block: true, down: true }) }));
  const guard = d.p1.guard;
  const hp = d.p1.hp;
  const events = steps(d, 30, strikeFromP2({ down: true }, 'light', { block: true, down: true }), () => d.p1.reaction !== null);
  assert.ok(events.some(event => event.type === 'block'), 'the low attempt is blocked');
  assert.equal(d.p1.hp, hp, 'a blocked attempt changes no health');
  assert.ok(d.p1.guard < guard, 'the guard meter pays for the blocked attempt');
  assert.equal(d.p1.reaction, 'guard', 'the shared guard reaction answers the blocked attempt');
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), 13, 'the crouching guard pose rides the guard reaction');
  assert.equal(d.p1.lowHurt, false, 'a guarded hit never carries the crouched-hit context');
  // The blockstun clears with down still held: the ordinary crouch returns.
  steps(d, 60, () => ({ p1: frame({ down: true }) }), () => d.p1.reaction === null && d.p1.stun <= 0);
  assert.equal(d.p1.reaction, null);
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), 2, 'the #830 crouch returns once recovery permits');
  steps(d, 20, () => ({}));
  assert.ok([0, 1].includes(idleFallbackPose('animator', d.p1, d.s.time, FIGHTERS)));
  d.session.dispose();
});

test('an unblocked light hit that entered from crouch draws the low hurt cel through the whole reaction', () => {
  const d = duo(210);
  steps(d, 30, () => ({ p1: frame({ down: true }) }));
  assert.equal(d.p1.crouch, true, 'the Animator crouches under real held input');
  const hp = d.p1.hp;
  const events = steps(d, 40, strikeFromP2({ down: true }, 'light', { down: true }), () => d.p1.reaction !== null);
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'player'), 'the low punch lands unblocked');
  assert.ok(d.p1.hp < hp, 'the ordinary damage applies');
  // The live crouch flag was reset by the established hit path; the posture at
  // impact still selects the dedicated cel for the whole shared reaction.
  assert.equal(d.p1.crouch, false, 'the established gameplay flag reset keeps running');
  assert.equal(d.p1.lowHurt, true, 'the reaction carries the crouched-posture context');
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), 14, 'the crouched hit cel draws');
  const [draw] = fighterSprites(d.p1, false, manifest, d.s.time, null, false, false, undefined, undefined, undefined, 'animator', FIGHTERS);
  assert.equal(draw!.index, 14, 'the approved low hurt cel draws');
  assert.equal(draw!.facing, -1, 'the first seat mirrors the left-facing source');
  const zone = fighterGeometry(d.p1, false, undefined, 'animator');
  const expected = combatData.geometry.animatorStates[14]!.map(box =>
    ({ left: d.p1.x + (d.p1.facing === 1 ? box.left : -box.right), bottom: box.bottom, right: d.p1.x + (d.p1.facing === 1 ? box.right : -box.left), top: box.top }));
  assert.deepEqual(zone.hurt, expected, 'the low hurt cel collides with its own measured envelope');
  assert.equal(Math.min(...zone.hurt.map(box => box.bottom)), 0, 'the recoiled silhouette keeps its supports on the floor');
  // The pose persists while the reaction lives, then recovers with down held or released.
  while (d.p1.reaction !== null) d.step(frame({}), idleFightInput());
  assert.equal(d.p1.lowHurt, false, 'the context clears on recovery');
  d.step(frame({ down: true }), idleFightInput());
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), 2, 'recovery with down held returns to the ordinary crouch');
  while (d.p1.stun > 0 || d.p1.reaction !== null) d.step(frame({}), idleFightInput());
  d.step(frame({}), idleFightInput());
  assert.ok([0, 1].includes(idleFallbackPose('animator', d.p1, d.s.time, FIGHTERS)), 'recovery without down returns to the idle loop');
  d.session.dispose();

  // The same hit on the second seat: the unmirrored art and its own envelope.
  const e = duo(210, 'p2');
  steps(e, 30, () => ({ p2: frame({ down: true }) }));
  steps(e, 40, strikeFromP1({ down: true }, 'light', { down: true }), () => e.p2.reaction !== null);
  assert.equal(e.p2.lowHurt, true);
  assert.equal(idleFallbackStatePose('animator', e.p2, FIGHTERS), 14);
  const [unmirrored] = fighterSprites(e.p2, true, manifest, e.s.time, null, false, false, undefined, undefined, undefined, 'animator', FIGHTERS);
  assert.equal(unmirrored!.index, 14);
  assert.equal(unmirrored!.facing, 1, 'the second seat keeps the left-facing source');
  e.session.dispose();
});

test('a standing hit, a guarded low and a guard break keep the shared fallback and never the crouched hit cel', () => {
  // A plain standing hit: the ordinary reaction keeps the idle fallback.
  const d = duo(210);
  const hp = d.p1.hp;
  const jab = steps(d, 40, strikeFromP2({}, 'light'), () => d.p1.reaction !== null);

  assert.ok(jab.some(event => event.type === 'hit'), 'the standing jab lands');
  assert.ok(d.p1.hp < hp);
  assert.equal(d.p1.lowHurt, false, 'a standing hit carries no crouched-posture context');
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), null, 'no declared hurt pose: the idle fallback keeps');
  steps(d, 80, () => ({}), () => d.p1.reaction === null && d.p1.stun <= 0);

  // A low attempt against a standing guard is not defended: it lands as an
  // ordinary standing reaction, still without the crouched hit cel.
  while (d.p1.reaction !== null || d.p1.stun > 0) d.step(idleFightInput(), idleFightInput());
  steps(d, 30, () => ({ p1: frame({ block: true }) }));
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), 12);
  const lowAtGuard = steps(d, 40, strikeFromP2({ down: true }, 'light', { block: true }), () => d.p1.reaction !== null);
  assert.ok(lowAtGuard.some(event => event.type === 'hit'), 'the standing guard cannot answer a low attempt');
  assert.equal(d.p1.lowHurt, false, 'the defender stood at impact: no crouched-hit context');
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), null);
  steps(d, 80, () => ({}), () => d.p1.reaction === null && d.p1.stun <= 0);

  // A guard break is a replacement reaction: the meter empties, the break
  // reaction answers and the crouched hit cel stays unused.
  while (d.p1.reaction !== null || d.p1.stun > 0) d.step(idleFightInput(), idleFightInput());
  const events: FightEvent[] = [];
  for (let round = 0; round < 12 && d.p1.guard > 0; round++) {
    while (d.p1.reaction !== null || d.p1.stun > 0) d.step(idleFightInput(), idleFightInput());
    steps(d, 24, () => ({ p1: frame({ block: true }) }));
    events.push(...steps(d, 40, strikeFromP2({}, 'light', { block: true }), () => d.p1.reaction !== null));
  }
  assert.ok(events.some(event => event.type === 'break'), 'the meter empties into the shared guard break');
  assert.equal(d.p1.guard, 0);
  assert.equal(d.p1.lowHurt, false, 'the guard break clears the pose context');
  assert.equal(idleFallbackStatePose('animator', d.p1, FIGHTERS), null, 'the break reaction keeps the shared fallback');
  d.session.dispose();
});

test('a knockdown of the crouched Animator keeps the #830 fall poses and the next round starts clean', () => {
  const d = duo(210);
  steps(d, 30, () => ({ p1: frame({ down: true }) }));
  // ↓ + back + the front-kick button: the grounded sweep knocks the crouched Animator down.
  let swept = false;
  steps(d, 40, () => ({ p1: frame({ down: true }), p2: swept ? frame({ down: true, right: true }) : (swept = true, frame({ down: true, right: true }, [press('leadKick')])) }),
    () => d.p1.reaction === 'down');
  assert.equal(d.p1.reaction, 'down', 'the sweep keeps its knockdown priority');
  assert.equal(d.p1.lowHurt, false, 'the terminal knockdown clears the pose context');
  let sawFall = false, sawGround = false;
  for (let i = 0; i < 120 && d.s.phase === 'fighting'; i++) {
    const state = idleFallbackStatePose('animator', d.p1, FIGHTERS);
    if (state === 3) sawFall = true;
    if (state === 4) sawGround = true;
    d.step(idleFightInput(), idleFightInput());
  }
  assert.ok(sawFall || sawGround, 'the dedicated fall and grounded poses answer the knockdown');
  assert.ok(!d.p1.lowHurt, 'the crouched-hit context never leaks into the knockdown');
  // The rise ends the knockdown: the ordinary loop resumes with no context left.
  for (let i = 0; i < 400 && d.s.phase === 'fighting' && d.p1.reaction !== null; i++) d.step(idleFightInput(), idleFightInput());
  assert.equal(d.p1.reaction, null, 'the natural rise ends the knockdown');
  assert.equal(d.p1.lowHurt, false);
  assert.ok([0, 1].includes(idleFallbackPose('animator', d.p1, d.s.time, FIGHTERS)), 'the breathing idle returns');
  d.session.dispose();
});

test('the registered fall and grounded visible bounds keep the Animator silhouette inside either wall in both facings', () => {
  const width = combatData.arena.width, ground = combatData.arena.ground;
  const state = createFightState('street', false, { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'ai' } });
  const animator = state.worker;
  const fallEnding = { result: 'loss', reason: 'ko', stage: 'fall', elapsed: 0 } as const;
  const drawAt = (x: number, facing: 1 | -1, airborne: boolean, ending: typeof fallEnding | null = null) => {
    animator.x = x; animator.facing = facing; animator.hp = 0; animator.reaction = 'down';
    animator.y = airborne ? 180 : 0; animator.vy = 0; animator.hurt = 0;
    const [draw] = fighterSprites(animator, true, manifest, state.time, ending, false, false, undefined, undefined, undefined, 'animator', FIGHTERS);
    assert.ok(draw, 'the registered Animator draws');
    assert.equal(animator.x, x, 'the simulation position is untouched by sprite placement');
    return draw!;
  };
  const project = (draw: ReturnType<typeof drawAt>, bounds: readonly [number, number, number, number]) => {
    const matrix = spriteMatrix(draw);
    const points = [[bounds[0], bounds[1]], [bounds[2], bounds[1]], [bounds[2], bounds[3]], [bounds[0], bounds[3]]] as const;
    const world = points.map(([x, y]) => apply(matrix, x, y));
    return {
      left: Math.min(...world.map(([x]) => x)), right: Math.max(...world.map(([x]) => x)),
      top: Math.min(...world.map(([, y]) => y)), bottom: Math.max(...world.map(([, y]) => y)),
    };
  };
  const fallFrame = manifest.animator[3]!, downFrame = manifest.animator[4]!;
  const fallBounds = fallFrame.visibleBounds!, downBounds = downFrame.visibleBounds!;
  assert.deepEqual(fallBounds, [49, 8, 1518, 1005]);
  assert.deepEqual(downBounds, [136, 125, 2043, 673]);
  // Center: the drawing keeps the model x and the grounded visible bottom is the floor line.
  const centerFall = drawAt(800, -1, true, { ...fallEnding });
  assert.equal(centerFall.index, 3);
  assert.equal(centerFall.x, 800, 'center placement keeps the model x');
  assert.equal(centerFall.y, ground - 180, 'the fall keeps its vertical model elevation');
  const centerDown = drawAt(800, -1, false);
  assert.equal(centerDown.index, 4);
  assert.equal(centerDown.x, 800, 'the grounded center keeps the model x');
  assert.equal(centerDown.y, ground);
  assert.ok(Math.abs(project(centerDown, downBounds).bottom - ground) < 1e-9, 'the grounded visible bottom rests on the floor line');
  assert.ok(Math.abs(project(centerFall, fallBounds).bottom - (ground - 180 + (fallBounds[3] - fallFrame.anchorY) * fallFrame.scale)) < 1e-9,
    'the airborne visible bottom keeps the registered clearance above its elevation');
  // Every wall/facing pair projects both cels wholly inside the arena; the real sprite
  // transform carries the facing mirror, so no hand-mirrored bound arithmetic is used.
  for (const facing of [1, -1] as const) {
    for (const x of [combatData.arena.minX, combatData.arena.maxX] as const) {
      const fall = drawAt(x, facing, true, { ...fallEnding });
      const down = drawAt(x, facing, false);
      const fallWorld = project(fall, fallBounds), downWorld = project(down, downBounds);
      assert.ok(fallWorld.left >= -1e-9 && fallWorld.right <= width + 1e-9,
        `fall facing ${facing} at x=${x}: ${fallWorld.left}..${fallWorld.right}`);
      assert.ok(downWorld.left >= -1e-9 && downWorld.right <= width + 1e-9,
        `down facing ${facing} at x=${x}: ${downWorld.left}..${downWorld.right}`);
      assert.equal(fall.y, ground - 180, 'horizontal placement leaves vertical registration intact');
      assert.equal(down.y, ground, 'the grounded drawing remains anchored on the floor');
      assert.ok(Math.abs(downWorld.bottom - ground) < 1e-9, 'the grounded visible bottom is the floor line at either wall');
    }
  }
  // The reported #846 projection: the grounded cel used to reach 1661.26 at the right
  // wall and -61.26 mirrored at the left wall; both facings now stay wholly inside.
  const rightWall = drawAt(combatData.arena.maxX, -1, false);
  const rightWorld = project(rightWall, downBounds);
  assert.ok(rightWorld.right <= width - 10 && rightWorld.left >= 0, `right wall grounded edges ${rightWorld.left}..${rightWorld.right}`);
  assert.ok(Math.abs(rightWall.x - (width - 10 - (downBounds[2] - downFrame.anchorX) * downFrame.scale)) < 1e-9);
  const leftWall = drawAt(combatData.arena.minX, 1, false);
  const leftWorld = project(leftWall, downBounds);
  assert.ok(leftWorld.left >= 10 && leftWorld.right <= width, `left wall mirrored grounded edges ${leftWorld.left}..${leftWorld.right}`);
  assert.ok(Math.abs(leftWall.x - (10 + (downBounds[2] - downFrame.anchorX) * downFrame.scale)) < 1e-9);
});
