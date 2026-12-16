import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFallbackDrawData, idleFallbackPose, idleFallbackStatePose } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { FIGHTERS, fighterRoster, fighterVitals, hasNamedPolicy } from '../src/fight/fighters.ts';
import { STORY_DUMMY_POSE_REGISTRATION, registeredPose } from '../src/fight/pose-registration.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { apply, fighterSprites, spriteMatrix } from '../src/fight/sprite.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

interface Fixture {
  session: FightSession;
  s: Fight;
  /** The human Boxer (seat p1). */
  boxer: Fight['player'];
  /** The CPU dummy (seat p2, neutral policy). */
  dummy: Fight['player'];
}

/**
 * A fresh fighting fixture with the passive dummy as the CPU seat p2 and the
 * Boxer driven by real samples. The Boxer stands `gap` away from the dummy,
 * both facing each other, exactly like the story host stages the pair.
 */
function fixture(difficulty: 'warmup' | 'street', gap: number): Fixture {
  const match: MatchConfig = { p1: 'boxer', p2: 'story-dummy', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState(difficulty, false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.player, dummy: s.worker };
}

/** One production step: the sample reaches seat p1 only, the CPU seat runs the neutral policy. */
function step(f: Fixture, boxer: FightInput = idleFightInput()): FightEvent[] {
  f.session.stepFrame(boxer);
  return [...(f.s.events as FightEvent[])];
}

/** Whether the dummy seat committed any voluntary state right now. */
function voluntary(f: Fixture): boolean {
  const d = f.dummy;
  return d.action !== null || d.walk !== null || d.blocking || d.crouch || d.dash !== null || d.dodge > 0;
}

/** Walks the Boxer until the bodies stand `standoff` apart, with real held input. */
function approach(f: Fixture, standoff = 210, limit = 1500): void {
  for (let i = 0; i < limit && Math.abs(f.dummy.x - f.boxer.x) > standoff; i++) {
    step(f, frame({ right: true }));
  }
}

/** Backs the Boxer away until the bodies stand `standoff` apart. */
function retreat(f: Fixture, standoff: number, limit = 1500): void {
  for (let i = 0; i < limit && Math.abs(f.dummy.x - f.boxer.x) < standoff; i++) {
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

/** Steps until the dummy's reaction, hurt flash and stun clear, or the round leaves the fight. */
function settle(f: Fixture): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 400 && f.s.phase === 'fighting' && (f.dummy.reaction !== null || f.dummy.hurt > 0 || f.dummy.stun > 0); i++) {
    events.push(...step(f));
  }
  return events;
}

test('the story dummy registers as a strictly passive, picker-less identity', () => {
  assert.deepEqual([...FIGHTERS.ids].filter(id => id === 'story-dummy'), ['story-dummy']);
  assert.deepEqual(fighterRoster().filter(id => id === 'story-dummy'), [], 'the dummy stays out of the player-facing rosters');
  const d = FIGHTERS.descriptor('story-dummy');
  assert.deepEqual(d.commands, [], 'no answered buttons: the human contract refuses every press');
  assert.deepEqual(d.grants, [], 'no grants: every voluntary request resolves to idle');
  assert.equal(d.policy, undefined, 'no named policy: the CPU seat runs the generic neutral default');
  assert.equal(hasNamedPolicy('story-dummy'), false);
  assert.equal(d.getup, 'natural', 'a downed dummy takes the shared natural rise');
  assert.equal(d.roster, false);
  assert.equal(d.picker, false, 'the public versus and practice pickers keep their existing choices');
  assert.deepEqual(fighterVitals('story-dummy'), { hp: 90, walkSpeed: 320 }, 'health lives in the normal catalog fighter data');
  assert.equal(d.art.spriteSet, 'storyDummy');
  assert.deepEqual(d.art.idle, { poses: [0], durationsMs: [1] });
  assert.deepEqual(d.art.states, { hurt: 1, falling: 2, down: 3 }, 'the hitting, falling and grounded drawings are the declared reaction poses');
  assert.equal(d.art.reactions, 'idle');
  // The pose registration binds the rest and taking-hit drawings to their
  // measured envelopes, and reuses the taking-hit envelope for the authored
  // falling and grounded cels so downed collision data stays unchanged.
  const rest = registeredPose(STORY_DUMMY_POSE_REGISTRATION, 0);
  assert.deepEqual(rest.contact, { table: 'storyDummy' });
  for (const [pose, frame] of [[1, 1], [2, 2], [3, 3]] as const) {
    const binding = registeredPose(STORY_DUMMY_POSE_REGISTRATION, pose);
    assert.equal(binding.set, 'storyDummy');
    assert.equal(binding.frame, frame);
    assert.deepEqual(binding.contact, { table: 'storyDummyStates', entry: 1 });
  }
});

test('the dedicated fall and grounded cels certify the pinned handoff, checksums and lossless runtime ledger', () => {
  type Handoff = { poses: Record<string, { size: number[]; bounds: number[]; anchor: number[]; scale: number }> };
  type LedgerRecord = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string;
    registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    rgba_matches_source: boolean; bbox: number[]; sole_above_anchor: number;
  };
  const handoff = JSON.parse(readFileSync(new URL('../../handoff/story-dummy/fall-v1/registration.json', import.meta.url), 'utf8')) as Handoff;
  const sums = new Map(readFileSync(new URL('../../handoff/story-dummy/fall-v1/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path.replace(/^\.\//, ''), hash];
    }));
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/story-dummy-fall-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
  const manifest = validateSpriteManifest(manifestJson);
  assert.equal(manifest.storyDummy.length, 4);
  assert.deepEqual(ledger.map(record => record.index), [2, 3]);
  const expected = [
    ['story-dummy-falling', 'falling.png', 2, 'falling'],
    ['story-dummy-grounded', 'grounded.png', 3, 'grounded'],
  ] as const;
  for (const record of ledger) {
    const [id, filename, index, poseName] = expected[record.index - 2]!;
    const pose = handoff.poses[poseName]!;
    const frame = manifest.storyDummy[index]!;
    assert.equal(record.key, 'storyDummy');
    assert.equal(record.id, id);
    assert.equal(record.source_revision, '42fc2203fe50a5779253a532e13c0b3cf16f2f51');
    assert.equal(record.source, `handoff/story-dummy/fall-v1/${filename}`);
    assert.equal(record.runtime, `scene-lab/public/art/fight/story-dummy-${index}.webp`);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, `${filename}: pinned source hash`);
    assert.equal(record.source_sha256, sums.get(filename), `${filename}: pinned SHA256SUMS`);
    const bytes = readFileSync(new URL(`../public/art/fight/story-dummy-${index}.webp`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `story-dummy-${index}.webp is a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `story-dummy-${index}.webp is a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `story-dummy-${index}.webp stays lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, `story-dummy-${index}.webp hash`);
    assert.equal(record.rgba_matches_source, true, `${id}: decoded runtime pixels match the approved source`);
    assert.deepEqual(record.bbox, pose.bounds, `${id}: silhouette bounds match the handoff`);
    assert.equal(record.sole_above_anchor, 0, `${id}: floor anchor rests on the ground line`);
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: pose.size[0], height: pose.size[1], anchorX: pose.anchor[0], anchorY: pose.anchor[1], scale: pose.scale },
      `${id}: manifest registration matches the handoff`,
    );
    assert.deepEqual(frame.visibleBounds, pose.bounds, `${id}: manifest visible bounds match the handoff`);
    assert.deepEqual(record.registration, {
      width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale,
    });
  }
  // The existing rest and taking-hit registrations stay at their original scale and anchors.
  assert.deepEqual(manifest.storyDummy[0], {
    width: 1024, height: 1536, anchorX: 473, anchorY: 1490, scale: 0.4024556616643929,
  });
  assert.deepEqual(manifest.storyDummy[1], {
    width: 1024, height: 1536, anchorX: 473.5, anchorY: 1490, scale: 0.4024556616643929,
  });
});

test('the dedicated fall and grounded poses keep the existing taking-hit collision envelope', () => {
  const s = createFightState('street', false, { p1: 'boxer', p2: 'story-dummy', controllers: { p1: 'human', p2: 'ai' } });
  const dummy = s.worker;
  dummy.x = 800; dummy.facing = -1; dummy.y = 0; dummy.hurt = 0.2; dummy.reaction = 'light';
  const hit = fighterGeometry(dummy, true, undefined, 'story-dummy');
  dummy.reaction = 'down'; dummy.hurt = 0.2;
  const falling = fighterGeometry(dummy, true, undefined, 'story-dummy');
  dummy.hurt = 0;
  const grounded = fighterGeometry(dummy, true, undefined, 'story-dummy');
  assert.deepEqual(falling, hit, 'the falling cel keeps the prior downed collision envelope');
  assert.deepEqual(grounded, hit, 'the grounded cel keeps the prior downed collision envelope');
  assert.deepEqual(grounded.hit, [], 'the passive dummy owns no strike art in the downed state');
  assert.deepEqual(grounded.hurt, combatData.geometry.storyDummyStates[1]!.map(box => ({
    left: 800 + (dummy.facing === 1 ? box.left : -box.right),
    right: 800 + (dummy.facing === 1 ? box.right : -box.left),
    bottom: box.bottom,
    top: box.top,
  })));
});

test('the authored fall and grounded cels mirror through the real transform and stay inside both arena walls', () => {
  const manifest = validateSpriteManifest(manifestJson);
  const width = combatData.arena.width, ground = combatData.arena.ground;
  const state = createFightState('street', false, { p1: 'boxer', p2: 'story-dummy', controllers: { p1: 'human', p2: 'ai' } });
  const dummy = state.worker;
  const ending = { result: 'win', reason: 'ko', stage: 'fall', elapsed: 0 } as const;
  const drawAt = (x: number, facing: 1 | -1, mode: 'airborne' | 'tipping' | 'grounded') => {
    dummy.x = x; dummy.facing = facing; dummy.hp = 0; dummy.reaction = 'down';
    dummy.y = mode === 'airborne' ? 180 : 0;
    dummy.hurt = mode === 'tipping' ? 0.2 : 0;
    dummy.vy = 0;
    const sprites = fighterSprites(dummy, true, manifest, state.time, ending, false, false, undefined, undefined, undefined, 'story-dummy', FIGHTERS);
    assert.equal(sprites.length, 1, 'one authored cel draws, never a blend or old fallback pair');
    assert.equal(dummy.x, x, 'the simulation position is untouched by sprite placement');
    const draw = sprites[0]!;
    assert.equal(draw.category, 'storyDummy');
    assert.equal(draw.index, mode === 'grounded' ? 3 : 2, `${mode}: the authored cel is selected`);
    assert.equal(draw.pose, 0);
    assert.equal(draw.squash, 1, 'no old fallback squash is applied to the dedicated cel');
    assert.equal(draw.rotation, 0, 'no old fallback rotation is applied to the dedicated cel');
    assert.equal(draw.offsetX, 0, 'no extra render-only offset is added');
    assert.equal(draw.alpha, 1);
    assert.equal(draw.facing, -facing, 'the worker control family mirrors the seat facing');
    assert.equal(draw.frame, manifest.storyDummy[draw.index], 'the registered frame drives the transform');
    return draw;
  };
  const project = (draw: ReturnType<typeof drawAt>) => {
    const bounds = draw.frame.visibleBounds!;
    const matrix = spriteMatrix(draw);
    const points = [[bounds[0], bounds[1]], [bounds[2], bounds[1]], [bounds[2], bounds[3]], [bounds[0], bounds[3]]] as const;
    const world = points.map(([x, y]) => apply(matrix, x, y));
    return {
      left: Math.min(...world.map(([x]) => x)), right: Math.max(...world.map(([x]) => x)),
      top: Math.min(...world.map(([, y]) => y)), bottom: Math.max(...world.map(([, y]) => y)),
    };
  };
  for (const frame of manifest.storyDummy) {
    assert.equal(frame.scale, 0.4024556616643929, 'both dedicated cels keep the approved mannequin scale');
  }
  // Center: the model x stays exact and the authored drawings keep their floor registration.
  const centerFall = drawAt(800, -1, 'airborne');
  assert.equal(centerFall.x, 800, 'center fall keeps the model x');
  const fallBounds = project(centerFall);
  assert.ok(Math.abs(fallBounds.bottom - (ground - 180)) < 1e-9, 'the airborne fall rides the model elevation with no floor hover');
  assert.equal(centerFall.y, ground - 180);
  const centerTip = drawAt(800, -1, 'tipping');
  assert.equal(centerTip.index, 2, 'a grounded knocked body shows the tipping fall cel through the hurt window');
  assert.ok(Math.abs(project(centerTip).bottom - ground) < 1e-9, 'the tipping cel rests on the floor line');
  const centerGrounded = drawAt(800, -1, 'grounded');
  assert.equal(centerGrounded.x, 800, 'center grounded keeps the model x');
  assert.ok(Math.abs(project(centerGrounded).bottom - ground) < 1e-9, 'the grounded visible bottom rests on the floor line');
  // Both model facings mirror the drawings around the same anchor.
  for (const mode of ['airborne', 'grounded'] as const) {
    const first = project(drawAt(800, 1, mode)), second = project(drawAt(800, -1, mode));
    assert.ok(Math.abs(first.left + second.right - 2 * 800) < 1e-9, `${mode}: mirrored left edge`);
    assert.ok(Math.abs(first.right + second.left - 2 * 800) < 1e-9, `${mode}: mirrored right edge`);
    assert.ok(Math.abs((first.right - first.left) - (second.right - second.left)) < 1e-9, `${mode}: same size in both facings`);
  }
  // Every facing/wall pair keeps the full visible silhouette inside the arena with the shake margin.
  for (const facing of [1, -1] as const) {
    for (const x of [combatData.arena.minX, combatData.arena.maxX] as const) {
      for (const mode of ['airborne', 'tipping', 'grounded'] as const) {
        const draw = drawAt(x, facing, mode);
        const world = project(draw);
        assert.ok(world.left >= 10 - 1e-9 && world.right <= width - 10 + 1e-9,
          `${mode} facing ${facing} at x=${x}: ${world.left}..${world.right}`);
        const expectedBottom = mode === 'airborne' ? ground - 180 : ground;
        assert.ok(Math.abs(world.bottom - expectedBottom) < 1e-9,
          `${mode}: visible bottom ${world.bottom} stays anchored to ${expectedBottom}`);
      }
    }
  }
});

test('the dummy keeps the real measured body and leg zones of its approved scale in both facings', () => {
  const legs = combatData.geometry.storyDummy[0]!, body = combatData.geometry.storyDummy[1]!, head = combatData.geometry.storyDummy[2]!;
  assert.equal(legs.bottom, 0, 'the leg zone starts at the ground line');
  assert.ok(legs.top > 150 && legs.top < 300, 'the leg zone covers the real legs band');
  assert.ok(body.bottom === legs.top && head.bottom === body.top, 'the three measured bands stack without gaps');
  assert.ok(legs.right > legs.left && body.right > 80, 'the zones keep the measured silhouette width');
  for (const gap of [430, 1170 - 430]) {
    const f = fixture('street', gap);
    const hurt = fighterGeometry(f.dummy, true, undefined, 'story-dummy');
    assert.equal(hurt.hurt.length, 3);
    const [worldLegs, worldBody, worldHead] = hurt.hurt;
    assert.ok(Math.abs(worldLegs!.bottom - f.dummy.y) < 1e-9 && Math.abs(worldLegs!.top - 235) < 1e-9, 'the leg zone maps to the ground line');
    assert.ok(Math.abs(worldBody!.bottom - 235) < 1e-9 && Math.abs(worldBody!.top - 497) < 1e-9);
    assert.ok(Math.abs(worldHead!.bottom - 497) < 1e-9 && Math.abs(worldHead!.top - 590) < 1e-9);
    const inner = Math.min(worldLegs!.left, worldLegs!.right), outer = Math.max(worldLegs!.left, worldLegs!.right);
    assert.ok(Math.abs((outer - inner) - (84.5 + 78.1)) < 0.2, 'the leg zone keeps the measured width across the anchor');
    assert.ok(hurt.hit.length === 0, 'the passive dummy owns no strike art');
    f.session.dispose();
  }
});

test('the idle dummy starts nothing at far range or on approach, on both difficulties', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = fixture(difficulty, 700);
    const hp = f.dummy.hp;
    const events: FightEvent[] = [];
    // Every ordinary Boxer answer whiffs from out of reach.
    for (const button of ['light', 'heavy', 'leadKick', 'rearKick'] as const) {
      events.push(...strike(f, button).events);
    }
    // The Boxer walks all the way into body contact holding forward: the shared
    // collision response separates the bodies and nothing scores.
    approach(f, 150);
    for (let i = 0; i < 120; i++) events.push(...step(f, frame({ right: true })));
    // A strike from the body-contact range would land, so step back out first and
    // confirm the mid range still whiffs; then wait past any recovery.
    retreat(f, 420);
    events.push(...strike(f, 'heavy').events);
    for (let i = 0; i < 240; i++) events.push(...step(f));
    assert.equal(f.dummy.hp, hp, 'a whiff, an approach or a body contact changes no health');
    assert.equal(idleFallbackStatePose('story-dummy', f.dummy, FIGHTERS), null, 'no declared reaction pose while unhit');
    assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 0, 'the dummy draws its rest pose');
    assert.equal(f.dummy.reaction, null);
    assert.equal(f.dummy.stun, 0);
    assert.equal(voluntary(f), false, 'no voluntary action, walk, guard, crouch, dash or dodge');
    assert.equal(events.filter(event => event.type === 'hit' && event.target === 'player').length, 0,
      'no outgoing hit reaches the Boxer on approach or after recovery');
    f.session.dispose();
  }
});

test('a legal hit spends health on the dedicated hurt drawing and the forced pushback, then returns to idle', () => {
  const f = fixture('street', 240);
  approach(f);
  const before = { hp: f.dummy.hp, x: f.dummy.x };
  const { events } = strike(f, 'light');
  const hits = events.filter(event => event.type === 'hit' && event.target === 'worker');
  assert.equal(hits.length, 1, 'the jab lands exactly once');
  assert.equal(f.dummy.hp, before.hp - 9, 'the ordinary jab damage applies');
  assert.equal(idleFallbackStatePose('story-dummy', f.dummy, FIGHTERS), 1, 'the taking-hit drawing is the live reaction pose');
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 1);
  assert.equal(idleFallbackDrawData('story-dummy', f.dummy, f.s.time, FIGHTERS)?.stateCel, 1, 'the diagnostic names the taking-hit cel');
  // Forced movement is physics, not an authored command: the body moves with no
  // walk cycle, action, guard or crouch of its own.
  assert.ok(Math.abs(f.dummy.x - before.x) > 2, 'the contact pushes the dummy back');
  assert.equal(f.dummy.walk, null, 'the displacement carries no walk cycle');
  assert.equal(voluntary(f), false, 'the pushback is the ordinary collision response');
  const pushed = Math.abs(f.dummy.x - before.x);
  settle(f);
  assert.equal(f.dummy.reaction, null, 'the reaction clears');
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 0, 'the dummy returns to its rest pose');
  assert.ok(Math.abs(f.dummy.x - before.x) >= pushed - 1e-9, 'the pushed body never walks back on its own');
  f.session.dispose();
});

test('a whiff out of reach leaves the dummy idle', () => {
  const f = fixture('street', 400);
  const { events } = strike(f, 'heavy');
  assert.equal(events.filter(event => event.type === 'hit').length, 0, 'the heavy whiffs');
  assert.equal(f.dummy.hp, 90);
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 0);
  assert.equal(f.dummy.reaction, null);
  f.session.dispose();
});

test('a nonlethal knockdown draws the authored fall, holds the grounded cel, then recovers to idle', () => {
  const f = fixture('street', 240);
  approach(f);
  // ↓ + back + the front-kick button: the approved grounded sweep knocks down.
  step(f, frame({ down: true, left: true }, [press('leadKick')]));
  let sawFalling = false, sawGrounded = false, sawDown = false;
  for (let i = 0; i < 300 && f.s.phase === 'fighting'; i++) {
    const pose = idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS);
    if (f.dummy.reaction === 'down') {
      sawDown = true;
      assert.equal(f.dummy.y, 0, 'the sweep keeps the body grounded');
      assert.equal(f.dummy.hp > 0, true, 'the sweep stays nonlethal');
      if (f.dummy.hurt > 0) {
        sawFalling = true;
        assert.equal(pose, 2, 'the tipping window draws the authored falling cel');
        assert.equal(idleFallbackDrawData('story-dummy', f.dummy, f.s.time, FIGHTERS)?.stateCel, 2);
      } else {
        sawGrounded = true;
        assert.equal(pose, 3, 'the landed knockdown draws the grounded cel');
        assert.equal(idleFallbackDrawData('story-dummy', f.dummy, f.s.time, FIGHTERS)?.stateCel, 3);
      }
      assert.equal(voluntary(f), false, 'the knocked-down dummy issues no voluntary command');
    }
    step(f);
    if (sawDown && f.dummy.reaction === null && f.dummy.stun <= 0) break;
  }
  assert.equal(sawDown, true, 'the shared knockdown reaction applies');
  assert.equal(sawFalling, true, 'the knockdown opens on the authored falling cel');
  assert.equal(sawGrounded, true, 'the grounded cel holds before the natural rise');
  assert.equal(f.dummy.reaction, null, 'the natural rise ends the knockdown');
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 0, 'the dummy recovers to its rest pose');
  assert.equal(voluntary(f), false, 'the recovered dummy stays passive');
  assert.ok(f.dummy.hp < 90 && f.dummy.hp > 0, 'the knockdown carried its ordinary damage');
  f.session.dispose();
});

interface KoTrace { sequence: number[]; hitstopPose: number | null; airborne: boolean; grounded: boolean; time: number; hp: number }

/** Weakens the dummy with real Heavies to one more lethal Heavy, then traces the answered reaction cels. */
function finishWithLethalHeavy(f: Fixture, onFrame?: (f: Fixture, pose: number) => void): KoTrace {
  for (let round = 0; round < 8 && f.dummy.hp > 20; round++) {
    approach(f);
    const hp = f.dummy.hp;
    strike(f, 'heavy');
    assert.ok(f.dummy.hp < hp, 'the weakening Heavy lands');
    settle(f);
  }
  assert.ok(f.dummy.hp > 0 && f.dummy.hp <= 20, 'one heavy remains to deliver the lethal contact');
  approach(f);
  step(f, frame({}, [press('heavy')]));
  const trace: KoTrace = { sequence: [], hitstopPose: null, airborne: false, grounded: false, time: 0, hp: 0 };
  for (let i = 0; i < 500 && f.s.phase !== 'win'; i++) {
    const pose = idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS);
    onFrame?.(f, pose);
    if (f.dummy.hp === 0) {
      assert.equal(f.dummy.reaction, 'down', 'the lethal contact keeps the knockdown reaction');
      assert.equal(f.dummy.action, null, 'no voluntary action');
      assert.equal(f.dummy.walk, null, 'no voluntary walk');
      assert.equal(voluntary(f), false, 'the defeated dummy issues no voluntary command');
      if (trace.sequence.at(-1) !== pose) trace.sequence.push(pose);
      if (f.dummy.stop > 0) {
        assert.equal(pose, 2, 'the authored falling cel stays readable through hitstop');
        trace.hitstopPose = pose;
      }
      if (f.dummy.y > 0) {
        assert.equal(pose, 2, 'the airborne fall draws the authored falling cel');
        trace.airborne = true;
      }
      if (f.dummy.y === 0 && f.dummy.hurt <= 0) {
        assert.equal(pose, 3, 'the landing draws the grounded cel');
        trace.grounded = true;
      }
      if (f.s.ending?.stage === 'fade') assert.equal(pose, 3, 'the grounded cel holds through the fade');
    }
    step(f);
  }
  assert.equal(f.s.phase, 'win', 'the usual result follows fall → ko → fade');
  assert.equal(f.s.ending?.reason, 'ko');
  assert.equal(f.dummy.hp, 0);
  assert.equal(f.boxer.hp, 200, 'the passive dummy never scored back');
  assert.equal(trace.hitstopPose, 2, 'the lethal contact showed the authored fall cel through hitstop');
  assert.equal(trace.airborne, true, 'the lethal hit went through the airborne state');
  assert.equal(trace.grounded, true, 'the grounded finish settled on the floor');
  assert.deepEqual(trace.sequence, [2, 3], 'only the authored fall and grounded cels answer the KO');
  trace.time = f.s.time;
  trace.hp = f.dummy.hp;
  return trace;
}

test('a lethal KO drives hitstop, the airborne fall, the grounded finish and the usual result', () => {
  const f = fixture('street', 620);
  finishWithLethalHeavy(f);
  f.session.dispose();
});

test('pause freezes the authored fall and grounded cels and a retry replays the same selection', () => {
  const paused = fixture('street', 620);
  let pausedFall = false, pausedGrounded = false;
  const trace = finishWithLethalHeavy(paused, (f, pose) => {
    if (pose === 2 && !pausedFall) {
      pausedFall = true;
      f.session.pause();
      assert.equal(f.s.phase, 'paused');
      const time = f.s.time;
      for (let i = 0; i < 30; i++) step(f);
      assert.equal(f.s.time, time, 'the fight clock stays frozen during the fall pause');
      assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 2, 'the paused airborne cel stays selected');
      f.session.resume();
    } else if (pose === 3 && !pausedGrounded) {
      pausedGrounded = true;
      f.session.pause();
      assert.equal(f.s.phase, 'paused');
      const time = f.s.time;
      for (let i = 0; i < 30; i++) step(f);
      assert.equal(f.s.time, time, 'the fight clock stays frozen during the grounded pause');
      assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 3, 'the paused grounded cel stays selected');
      f.session.resume();
    }
  });
  assert.equal(pausedFall && pausedGrounded, true, 'both authored reaction stages were paused');
  paused.session.dispose();
  const retry = fixture('street', 620);
  let retryTrace!: KoTrace;
  try {
    retryTrace = finishWithLethalHeavy(retry);
    assert.deepEqual(
      { sequence: retryTrace.sequence, hitstopPose: retryTrace.hitstopPose, airborne: retryTrace.airborne, grounded: retryTrace.grounded },
      { sequence: trace.sequence, hitstopPose: trace.hitstopPose, airborne: trace.airborne, grounded: trace.grounded },
      'a retry reproduces the same authored cel selection',
    );
  } finally {
    retry.session.dispose();
  }
});

test('a few ordinary Boxer hits take the dummy through the usual KO to the result', () => {
  const f = fixture('street', 620);
  approach(f);
  const ordinary: readonly PressButton[] = ['light', 'light', 'heavy'];
  let landed = 0;
  for (let round = 0; round < 24 && f.s.phase === 'fighting'; round++) {
    approach(f);
    const hp = f.dummy.hp;
    strike(f, ordinary[round % ordinary.length]!);
    if (f.dummy.hp < hp) landed++;
    settle(f);
  }
  assert.ok(landed >= 4 && landed <= 9, `the placeholder keeps a short path to KO: ${landed} ordinary hits`);
  assert.ok(f.s.ending, 'the finishing hit reaches the shared ending');
  assert.equal(f.s.ending!.reason, 'ko');
  assert.equal(f.dummy.hp, 0);
  for (let i = 0; i < 400 && f.s.phase !== 'win'; i++) step(f);
  assert.equal(f.s.phase, 'win', 'the usual result follows fall → ko → fade');
  assert.equal(f.boxer.hp, 200, 'the passive dummy never scored back');
  f.session.dispose();
});

test('a finishing launch still reaches the same KO through the shared fall', () => {
  const f = fixture('street', 620);
  approach(f);
  for (let round = 0; round < 24 && f.dummy.hp > 25; round++) {
    approach(f);
    strike(f, round % 2 === 0 ? 'light' : 'heavy');
    settle(f);
  }
  // ↑ + light: the standing uppercut launches; the dummy dies from the launch hit.
  step(f, frame({ up: true }, [press('light')]));
  let sawFalling = false, sawGrounded = false;
  for (let i = 0; i < 500 && f.s.phase !== 'win'; i++) {
    const pose = idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS);
    if (f.dummy.hp === 0) {
      if (f.dummy.y > 0) { sawFalling = true; assert.equal(pose, 2, 'the launched KO draws the falling cel'); }
      if (f.dummy.y === 0 && f.dummy.hurt <= 0) { sawGrounded = true; assert.equal(pose, 3, 'the launched KO settles on the grounded cel'); }
      assert.equal(voluntary(f), false);
    }
    step(f);
  }
  assert.equal(f.dummy.hp, 0, 'the launch finished the dummy');
  assert.equal(f.s.ending?.reason, 'ko');
  assert.equal(sawFalling && sawGrounded, true, 'the launch KO uses the authored fall and grounded cels');
  assert.equal(f.s.phase, 'win');
  f.session.dispose();
});

test('pause freezes the whole fight and resume continues the same contact state', () => {
  const f = fixture('street', 240);
  approach(f);
  strike(f, 'light');
  assert.equal(idleFallbackStatePose('story-dummy', f.dummy, FIGHTERS), 1, 'the reaction is live when the pause lands');
  f.session.pause();
  assert.equal(f.s.phase, 'paused');
  const frozen = { time: f.s.time, hurt: f.dummy.hurt, reaction: f.dummy.reaction, hp: f.dummy.hp, x: f.dummy.x };
  for (let i = 0; i < 60; i++) step(f);
  assert.equal(f.s.time, frozen.time, 'the fight clock stays frozen');
  assert.equal(f.dummy.hurt, frozen.hurt);
  assert.equal(f.dummy.reaction, frozen.reaction);
  assert.equal(f.dummy.hp, frozen.hp);
  assert.equal(f.dummy.x, frozen.x);
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 1, 'a paused simulation keeps the current correct state');
  f.session.resume();
  settle(f);
  assert.ok(f.s.time > frozen.time, 'the fight continues after the resume');
  assert.equal(idleFallbackPose('story-dummy', f.dummy, f.s.time, FIGHTERS), 0, 'the reaction finishes after the resume');
  f.session.dispose();
});

test('the same scripted fight replays identically from the same state', () => {
  const run = (): { hp: number; time: number; landed: number } => {
    const f = fixture('street', 240);
    approach(f);
    let landed = 0;
    for (const button of ['light', 'light', 'heavy'] as const) {
      const hp = f.dummy.hp;
      strike(f, button);
      if (f.dummy.hp < hp) landed++;
      settle(f);
    }
    const out = { hp: f.dummy.hp, time: f.s.time, landed };
    f.session.dispose();
    return out;
  };
  const first = run(), second = run();
  assert.deepEqual(second, first, 'the retry from the same state reproduces the same health, clock and hits');
});

test('the mirrored lineup keeps the dummy passive with the same reaction semantics', () => {
  const match: MatchConfig = { p1: 'story-dummy', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } };
  const s = createFightState('street', false, match);
  s.player.x = 430;
  s.worker.x = 670;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  const hp = s.player.hp;
  // The human Boxer drives seat p2 through the two-seat production path.
  const events: FightEvent[] = [];
  events.push(...(s.events as FightEvent[]));
  session.stepRound({ p1: idleFightInput(), p2: frame({}, [press('light')]) });
  events.push(...(s.events as FightEvent[]));
  for (let i = 0; i < 240 && s.worker.action !== null; i++) {
    session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
    events.push(...(s.events as FightEvent[]));
  }
  const landed = events.filter(event => event.type === 'hit' && event.target === 'player');
  assert.ok(landed.length >= 1, 'the Boxer reaches the mirrored dummy');
  assert.ok(s.player.hp < hp, 'the hit spends health in the mirrored seat');
  assert.equal(idleFallbackStatePose('story-dummy', s.player, FIGHTERS), 1, 'the same dedicated hurt drawing answers');
  assert.equal(s.player.action, null);
  assert.equal(s.player.walk, null, 'the mirrored pushback carries no authored command');
  for (let i = 0; i < 400 && s.phase === 'fighting' && (s.player.reaction !== null || s.player.hurt > 0); i++) {
    session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  }
  assert.equal(idleFallbackPose('story-dummy', s.player, s.time, FIGHTERS), 0, 'the mirrored dummy returns to idle');
  session.dispose();
});
