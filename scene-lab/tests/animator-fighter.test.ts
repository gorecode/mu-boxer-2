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
import { fighterSprites } from '../src/fight/sprite.ts';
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
  /** The CPU Animator (seat p2, neutral policy). */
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
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.player, animator: s.worker };
}

/** One production step: the sample reaches seat p1 only, the CPU seat runs the neutral policy. */
function step(f: Fixture, boxer: FightInput = idleFightInput()): FightEvent[] {
  f.session.stepFrame(boxer);
  return [...(f.s.events as FightEvent[])];
}

/** Walks the Boxer until the bodies stand `standoff` apart, with real held input. */
function approach(f: Fixture, standoff = 210, limit = 1500): void {
  for (let i = 0; i < limit && Math.abs(f.animator.x - f.boxer.x) > standoff; i++) {
    step(f, frame({ right: true }));
  }
}

/** Backs the Boxer away until the bodies stand `standoff` apart. */
function retreat(f: Fixture, standoff: number, limit = 1500): void {
  for (let i = 0; i < limit && Math.abs(f.animator.x - f.boxer.x) < standoff; i++) {
    step(f, frame({ left: true }));
  }
}

interface HitReport { events: FightEvent[] }

/** Presses one attack button and waits for the action to finish; returns the collected events. */
function strike(f: Fixture, button: PressButton, held: Partial<DirectionFrame> = {}): HitReport {
  const events = step(f, frame(held, [press(button)]));
  for (let i = 0; i < 240 && f.boxer.action !== null; i++) events.push(...step(f, frame(held)));
  return { events };
}

/** Steps until the Animator's reaction, hurt flash and stun clear, or the round leaves the fight. */
function settle(f: Fixture): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 400 && f.s.phase === 'fighting' && (f.animator.reaction !== null || f.animator.hurt > 0 || f.animator.stun > 0); i++) {
    events.push(...step(f));
  }
  return events;
}

test('the Animator registers as a distinct work-in-progress, picker-less identity', () => {
  assert.deepEqual([...fighterIds()].slice(-1), ['animator'], 'the Animator registers once, after the shipped fighters');
  assert.deepEqual(fighterRoster().filter(id => id === 'animator'), [], 'the WIP stays out of the player-facing rosters');
  assert.ok(!VERSUS_ROSTER.includes('animator' as never), 'the WIP stays out of the public versus roster');
  const d = FIGHTERS.descriptor('animator');
  assert.deepEqual(d.commands, [], 'no answered buttons: the human contract refuses every press');
  assert.deepEqual(d.grants, ['walk', 'crouch'], 'the human stand seat owns the approved walk and the existing crouch control');
  assert.equal(d.policy, undefined, 'no named policy: the CPU seat runs the generic neutral default');
  assert.equal(hasNamedPolicy('animator'), false);
  assert.equal(d.getup, 'natural', 'a downed Animator takes the shared natural rise');
  assert.equal(d.roster, false);
  assert.equal(d.picker, false, 'the public versus and free-practice pickers keep their existing choices');
  assert.deepEqual(fighterVitals('animator'), { hp: 90, walkSpeed: 320 }, 'health lives in the existing catalog dummy slot');
  assert.equal(d.control, 'worker');
  assert.equal(d.geometry, 'animator');
  assert.equal(d.art.spriteSet, 'animator');
  assert.deepEqual(d.art.idle, { poses: [0, 1], durationsMs: [430, 330] }, 'the approved two-pose breathing loop');
  assert.deepEqual(d.art.walk, { set: 'animator', poses: [5, 6, 7, 8, 9, 10, 11], stride: 570 }, 'the approved seven-cel strut and its signed ground stride');
  assert.deepEqual(d.art.states, { crouch: 2, falling: 3, down: 4 }, 'the crouch and the fall/ground poses ride the shared states');
  assert.equal(d.art.reactions, 'idle');
  // The base registration keeps both idle cels on one envelope and gives the
  // crouch, fall and grounded poses their measured zones; the walk bindings are
  // covered with the live cycle in animator-walk.test.ts.
  const idle0 = registeredPose(ANIMATOR_POSE_REGISTRATION, 0);
  const idle1 = registeredPose(ANIMATOR_POSE_REGISTRATION, 1);
  assert.deepEqual(idle0.contact, { table: 'animator' });
  assert.deepEqual(idle1.contact, { table: 'animator' }, 'both idle cels keep one stable contact envelope');
  for (const [pose, entry] of [[2, 2], [3, 3], [4, 4]] as const) {
    assert.deepEqual(registeredPose(ANIMATOR_POSE_REGISTRATION, pose).contact, { table: 'animatorStates', entry });
  }
});

test('the runtime manifest carries the five approved base cels at the handoff registration', () => {
  const reg = JSON.parse(readFileSync(new URL('../../handoff/animator/feral-base-v1/registration.json', import.meta.url), 'utf8')) as {
    variants: Record<string, { width: number; height: number; anchorX: number; anchorY: number; scale: number; alphaBounds: number[] }>;
  };
  const sources = ['idle-0', 'idle-1', 'crouch', 'fall', 'down'];
  manifest.animator.slice(0, sources.length).forEach((frame, index) => {
    const source = reg.variants[sources[index]!]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: source.width, height: source.height, anchorX: source.anchorX, anchorY: source.anchorY, scale: source.scale },
      `${sources[index]} registers the pinned handoff frame`,
    );
  });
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
  // An attack button stays refused: the WIP answers no command.
  const hp = s.worker.hp;
  session.stepFrame(frame({}, [press('light')]));
  for (let i = 0; i < 60; i++) session.stepFrame(idleFightInput());
  assert.equal(s.worker.hp, hp, 'no press starts an action or scores');
  session.dispose();
});

test('the ordinary knockdown draws the grounded pose on the floor and returns to the idle loop', () => {
  const f = fixture('street', 240);
  approach(f);
  // ↓ + back + the front-kick button: the grounded sweep knocks down.
  const { events } = strike(f, 'leadKick', { down: true, left: true });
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
  assert.ok([0, 1].includes(idleFallbackPose('animator', f.animator, f.s.time, FIGHTERS)), 'the Animator returns to its breathing loop');
  assert.ok(f.animator.hp < 90, 'the knockdown carried its ordinary damage');
  f.session.dispose();
});

test('the KO launch rides the fall cel at the model elevation and settles the grounded pose on the floor', () => {
  const f = fixture('street', 240);
  approach(f);
  for (let round = 0; round < 24 && f.animator.hp > 30; round++) {
    approach(f);
    strike(f, round % 2 === 0 ? 'light' : 'heavy');
    settle(f);
  }
  // ↑ + light: the standing uppercut launches; the Animator dies from the launch hit.
  strike(f, 'light', { up: true });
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

test('the neutral CPU Animator starts nothing on either difficulty and answers only ordinary contact', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = fixture(difficulty, 700);
    const hp = f.animator.hp;
    const events: FightEvent[] = [];
    for (const button of ['light', 'heavy', 'leadKick', 'rearKick'] as const) {
      events.push(...strike(f, button).events);
    }
    approach(f, 150);
    for (let i = 0; i < 120; i++) events.push(...step(f, frame({ right: true })));
    retreat(f, 420);
    for (let i = 0; i < 240; i++) events.push(...step(f));
    assert.equal(f.animator.hp, hp, 'a whiff, an approach or a body contact changes no health');
    assert.equal(idleFallbackStatePose('animator', f.animator, FIGHTERS), null, 'no declared reaction pose while unhit');
    assert.ok([0, 1].includes(idleFallbackPose('animator', f.animator, f.s.time, FIGHTERS)), 'the Animator keeps its breathing idle');
    assert.equal(f.animator.reaction, null);
    assert.equal(f.animator.stun, 0);
    const voluntary = f.animator.action !== null || f.animator.walk !== null || f.animator.blocking
      || f.animator.crouch || f.animator.dash !== null || f.animator.dodge > 0;
    assert.equal(voluntary, false, 'no voluntary action, walk, guard, crouch, dash or dodge');
    assert.equal(events.filter(event => event.type === 'hit' && event.target === 'player').length, 0,
      'no outgoing hit reaches the Boxer on approach or after recovery');
    f.session.dispose();
  }
});

test('the Animator never crouches under the neutral CPU while the shared controls answer the human seat', () => {
  // The CPU seat runs the neutral default: it holds no direction, so the crouch
  // grant never turns into a CPU crouch and no unsupported action starts.
  const f = fixture('street', 400);
  for (let i = 0; i < 600 && f.s.phase === 'fighting'; i++) {
    step(f);
    assert.equal(f.animator.crouch, false, 'the neutral CPU never enters the granted crouch');
    assert.equal(f.animator.action, null, 'the neutral CPU starts no action');
    assert.equal(f.animator.blocking, false, 'the neutral CPU never guards');
  }
  f.session.dispose();
});

test('a few ordinary Boxer hits take the Animator through the usual KO to the result', () => {
  const f = fixture('street', 620);
  approach(f);
  const ordinary: readonly PressButton[] = ['light', 'light', 'heavy'];
  let landed = 0;
  for (let round = 0; round < 24 && f.s.phase === 'fighting'; round++) {
    approach(f);
    const hp = f.animator.hp;
    strike(f, ordinary[round % ordinary.length]!);
    if (f.animator.hp < hp) landed++;
    settle(f);
  }
  assert.ok(landed >= 4 && landed <= 9, `the WIP keeps a short path to KO: ${landed} ordinary hits`);
  assert.ok(f.s.ending, 'the finishing hit reaches the shared ending');
  assert.equal(f.s.ending!.reason, 'ko');
  assert.equal(f.animator.hp, 0);
  for (let i = 0; i < 400 && f.s.phase !== 'win'; i++) step(f);
  assert.equal(f.s.phase, 'win', 'the usual result follows fall → ko → fade');
  assert.equal(f.boxer.hp, 200, 'the WIP never scored back');
  f.session.dispose();
});
