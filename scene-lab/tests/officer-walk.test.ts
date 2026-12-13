import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  officerPose, officerWalkFrame, officerWalkPose, officerWalkStride, officerIdleIndex,
} from '../src/fight/boxer-animation.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { characterWalkSpeed } from '../src/fight/character.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { createFightState, idleInput } from '../src/fight/state.ts';
import { idleFightInput } from '../src/fight/control-input.ts';
import { apply, fighterSprites, spriteMatrix } from '../src/fight/sprite.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { FightSession } from '../src/fight/session.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';
import type { Fight } from '../src/fight/types.ts';
import { moves } from '../src/fight/moves.ts';
import { officerApproachAbove, officerRetreatBelow } from '../src/fight/officer-brain.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest: SpriteManifest = validateSpriteManifest(manifestJson);
const dt = STEP_SECONDS;
const edges = [0, 60.5, 134, 186, 253.5, 335.5, 389] as const;

interface WalkRecord {
  key: 'officer'; index: number; id: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  rgba_matches_source: boolean; sole_above_anchor: number;
  phase: [number, number];
}
const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/walk-c-integration/runtime-assets.json', import.meta.url), 'utf8')) as WalkRecord[];

/** The real campaign encounter: human Boxer against the AI Officer. */
function campaign(): { session: FightSession; s: Fight } {
  const s = createFightState('street', false, { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } });
  s.phase = 'fighting'; s.countdown = 0;
  // These tests pin the walk contract, so the Officer's magazine is spent, his
  // call is parked for the summon's own tests and the Boxer is not a legal close
  // target: the paced CPU then stays with his hold and his walk, and neither
  // the specials nor the standing melee answer touches the cycle.
  s.shot.ammo.worker = 0; s.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  s.player.invulnerable = 1e9;
  return { session: new FightSession('street', false, s), s };
}
function place(s: Fight, boxerX: number, officerX: number): void {
  s.player.x = boxerX; s.worker.x = officerX; s.player.knockback = 0; s.worker.knockback = 0;
  s.player.facing = officerX >= boxerX ? 1 : -1; s.worker.facing = boxerX >= officerX ? 1 : -1;
}
const step = (session: FightSession, held: Partial<typeof idleInput> = {}, steps = 1): void => {
  for (let i = 0; i < steps; i++) session.step({ ...idleInput(), ...held }, dt);
};
/** Collected Officer pose changes (walk C cels 2..7 and the idle cels 0/1) with duplicates removed. */
function poses(session: FightSession, s: Fight, steps: number, held: Partial<typeof idleInput> = {}): number[] {
  const out: number[] = [];
  for (let i = 0; i < steps; i++) {
    session.step({ ...idleInput(), ...held }, dt);
    const pose = officerPose(s.worker, s.time);
    if (out[out.length - 1] !== pose) out.push(pose);
  }
  return out;
}

test('the walk C registration maps the asymmetric phase table onto the six approved cels', () => {
  assert.equal(officerWalkStride, 389);
  const exposures = edges.slice(1).map((edge, index) => edge - edges[index]!);
  assert.deepEqual(exposures, [60.5, 73.5, 52, 67.5, 82, 53.5], 'the approved asymmetric exposure lengths');
  assert.notEqual(new Set(exposures).size, 1, 'the boundaries are deliberately not evenly spaced');
  for (let index = 0; index < 6; index++) {
    assert.equal(officerWalkPose(edges[index]! + 1e-6), 2 + index, `band ${index} start`);
    assert.equal(officerWalkPose((edges[index]! + edges[index + 1]!) / 2), 2 + index, `band ${index} middle`);
    assert.equal(officerWalkPose(edges[index + 1]! - 1e-6), 2 + index, `band ${index} end`);
  }
  assert.equal(officerWalkPose(officerWalkStride), 2, 'a full cycle wraps to the first cel');
  assert.equal(officerWalkPose(-1e-6), 7, 'rewinding below zero wraps to the last cel');
  assert.equal(officerWalkPose(-officerWalkStride), 2, 'a full rewind wraps to the first cel');
  assert.equal(officerWalkPose(-officerWalkStride / 2), 5, 'half a cycle back mirrors the forward half');
  for (let phase = 0; phase < officerWalkStride; phase += 1.7) {
    const pose = officerWalkPose(phase);
    assert.ok(pose >= 2 && pose <= 7, `phase ${phase}: ${pose}`);
  }
});

test('an approach plays the six walk C cels in order and wraps after 389 px, in both facings', () => {
  // The Officer stands right of the Boxer and walks left, then left of him and walks right.
  for (const side of ['right', 'left'] as const) {
    const { session, s } = campaign();
    place(s, side === 'right' ? 300 : 1300, side === 'right' ? 1300 : 300);
    const expectedFacing = side === 'right' ? -1 : 1;
    assert.equal(s.worker.facing, expectedFacing, `facing ${side}`);
    const startX = s.worker.x;
    const seen = poses(session, s, 160);
    const walk = seen.filter(pose => pose >= 2);
    assert.equal(walk[0], 2, `starts on the first cel: ${walk}`);
    const order = walk.every((pose, index) => index === 0 || pose === (walk[index - 1]! === 7 ? 2 : walk[index - 1]! + 1));
    assert.ok(order, `cels advance 2->7 in order: ${walk}`);
    const wraps = walk.filter((pose, index) => index > 0 && pose === 2).length;
    assert.ok(wraps >= 1, `the cycle wrapped past cel 7: ${walk}`);
    assert.equal(s.worker.facing, expectedFacing, 'the Officer keeps facing the Boxer');
    const travelled = Math.abs(s.worker.x - startX);
    assert.ok(travelled > officerWalkStride, `walked ${travelled}px, more than one cycle`);
    assert.ok(Math.abs(s.worker.walk! - (travelled % officerWalkStride)) < 1e-6, 'the phase is the walked ground');
    // On the same side, a crowding Boxer makes him back off: the phase rewinds in that facing too.
    s.player.x = s.worker.x + (side === 'right' ? -200 : 200);
    const forward = s.worker.walk!;
    step(session, {}, 4);
    assert.equal(s.worker.facing, expectedFacing, 'the retreat keeps the facing');
    assert.ok(s.worker.walk !== null && s.worker.walk < forward, `the retreat rewinds at facing ${expectedFacing}: ${s.worker.walk} after ${forward}`);
    session.dispose();
  }
});

test('a retreat rewinds the same cels in reverse while the Officer keeps facing the Boxer', () => {
  const { session, s } = campaign();
  place(s, 700, 900);
  assert.equal(s.worker.facing, -1, 'the Boxer stands to his left');
  const startX = s.worker.x;
  // The Boxer chases with real input; the crowded Officer backs off and rewinds the cycle.
  const seen = poses(session, s, 170, { right: true });
  const walk = seen.filter(pose => pose >= 2);
  assert.equal(walk[0], 7, 'the first retreat step wraps below zero to the last cel');
  assert.ok(walk.includes(2), `the rewind passes the first cel: ${walk}`);
  const reverse = walk.every((pose, index) => index === 0 || pose === (walk[index - 1]! === 2 ? 7 : walk[index - 1]! - 1));
  assert.ok(reverse, `cels rewind 7->2 in order: ${walk}`);
  assert.equal(s.worker.facing, -1, 'the retreating Officer still faces the Boxer');
  assert.ok(s.worker.x > startX, 'he backed away from the Boxer');
  assert.ok(new Set(walk).size >= 6, `all six cels played backwards: ${walk}`);
  session.dispose();
});

test('a mid-stride reversal continues from the current phase instead of restarting', () => {
  const { session, s } = campaign();
  place(s, 300, 1200);
  step(session, {}, 100);
  const phase = s.worker.walk!;
  const cel = officerWalkPose(phase);
  assert.ok(phase > 200 && phase < officerWalkStride, `mid-cycle at ${phase}`);
  assert.ok(cel >= 4 && cel <= 7, `mid-cycle cel ${cel}`);
  // The Boxer is suddenly close and in front: the Officer reverses on the next step.
  s.player.x = s.worker.x - 200;
  step(session);
  const reversed = s.worker.walk!;
  assert.ok(reversed !== null, 'the phase is kept, not cleared');
  assert.ok(Math.abs(phase - reversed - 320 * dt) < 1e-6, `one retreat step rewinds 2.66px: ${reversed} from ${phase}`);
  assert.ok(officerWalkPose(reversed) <= cel, `the rewind plays the earlier cels: ${officerWalkPose(reversed)} after ${cel}`);
  // Holding the reversal keeps rewinding through the same table without a reset.
  const rewound: number[] = [reversed];
  for (let i = 0; i < 20; i++) { step(session); if (s.worker.walk !== null) rewound.push(s.worker.walk); }
  assert.ok(rewound.every((value, index) => index === 0 || value < rewound[index - 1]!), 'the phase keeps rewinding');
  session.dispose();
});

test('a stopped Officer shows the idle cel; a wall or a body leaves no voluntary ground', () => {
  const { session, s } = campaign();
  place(s, 700, 1100);
  step(session, {}, 30);
  assert.equal(s.worker.walk, null, 'the middle band holds');
  assert.equal(s.worker.velocity, 0);
  assert.ok(officerPose(s.worker, s.time) <= 1, 'the idle cel is drawn');
  assert.equal(s.worker.x, 1100, 'a hold does not drift');

  // Pinned against the right wall while commanded to retreat: no ground, no cycle.
  place(s, 1200, 1385);
  step(session, {}, 4);
  assert.equal(s.worker.x, combatData.arena.maxX);
  assert.ok(Math.abs(s.worker.velocity) > 1, 'the retreat direction is still commanded');
  assert.equal(s.worker.walk, null, 'no resolved ground, no cycle');
  assert.ok(officerPose(s.worker, s.time) <= 1, 'the stance plays against the wall');

  // The Boxer presses into the pinned Officer: the bodies separate, the stance stays.
  step(session, { right: true }, 60);
  assert.equal(s.worker.x, combatData.arena.maxX, 'the wall keeps him in place');
  assert.ok(Math.abs(s.player.x - s.worker.x) <= 145, 'the bodies are pressed together');
  assert.equal(s.worker.walk, null, 'body push does not turn into a walk');
  assert.ok(officerPose(s.worker, s.time) <= 1, 'the stance plays while pressed');
  session.dispose();
});

test('passive separation and hit pushback move the body without starting or driving the cycle', () => {
  // A stunned Officer cannot walk; the Boxer walking into him only pushes the body.
  const { session, s } = campaign();
  place(s, 700, 1100);
  s.worker.stun = 1; s.worker.reaction = 'light';
  const before = s.worker.x;
  step(session, { right: true }, 90);
  assert.ok(s.worker.x > before, 'separation moved the idle body away from the Boxer');
  assert.equal(s.worker.walk, null, 'pushed ground never starts the cycle');
  assert.equal(officerPose(s.worker, s.time), 14, 'the pushed Officer keeps his hit reaction cel');

  // A landed jab pushes the walking Officer: the reaction clears the cycle at once.
  const hit = { ...idleInput(), attackPressed: 'jab' as const };
  const bout = campaign();
  place(bout.s, 300, 1200);
  step(bout.session, {}, 60);
  assert.ok(bout.s.worker.walk !== null, 'walking before the hit');
  place(bout.s, bout.s.worker.x - 200, bout.s.worker.x);
  bout.session.step(hit, dt);
  for (let i = 0; i < 20 && bout.s.worker.hurt <= 0 && bout.s.worker.reaction === null; i++) bout.session.step(idleInput(), dt);
  assert.ok(bout.s.worker.hurt > 0 || bout.s.worker.reaction !== null, 'the jab connected');
  assert.equal(bout.s.worker.walk, null, 'hit pushback does not drive the cycle');
  assert.equal(officerPose(bout.s.worker, bout.s.time), 14, 'the approved hit cel covers the reaction');
  session.dispose(); bout.session.dispose();
});

test('a residual hit pushback under a retreat advances only the voluntary ground, in both facings', () => {
  // #523: the Boxer lands an ordinary jab at 190 px; the crowded Officer backs off while the
  // pushback still resolves. The cycle may only count the ground his own walk command resolved.
  const voluntary = 320 * dt;
  for (const side of ['right', 'left'] as const) {
    const { session, s } = campaign();
    place(s, side === 'right' ? 600 : 1000, side === 'right' ? 790 : 810);
    session.stepFrame({ ...idleFightInput(), events: [{ type: 'press', button: 'light' }] });
    let landed = false;
    for (let i = 0; i < 60 && !landed; i++) {
      session.stepFrame(idleFightInput());
      landed = s.worker.hurt > 0 || s.worker.reaction !== null;
    }
    assert.ok(landed, `the jab connected at ${side}`);
    // The reaction clears the cycle; the first step that may walk again starts a fresh one.
    let waited = 0;
    while (waited < 240 && (s.worker.walk === null || s.worker.hurt > 0 || s.worker.reaction !== null || s.worker.stun > 0)) {
      session.stepFrame(idleFightInput()); waited++;
    }
    assert.ok(s.worker.walk !== null, `the Officer retreats at ${side}`);
    assert.ok(Math.abs(s.worker.knockback) > 1, `the residual pushback is still resolving at ${side}: ${s.worker.knockback}`);
    const startX = s.worker.x;
    let expected = s.worker.walk!;
    for (let step = 2; step <= 20; step++) {
      session.stepFrame(idleFightInput());
      expected = ((expected - voluntary) % officerWalkStride + officerWalkStride) % officerWalkStride;
      assert.ok(s.worker.walk !== null && Math.abs(s.worker.walk - expected) < 1e-9,
        `step ${step} counts the voluntary ground only at ${side}: ${s.worker.walk} instead of ${expected}`);
    }
    assert.ok(Math.abs(s.worker.walk! - 335.6667) < 1e-3, `the twentieth retreat step lands on the voluntary phase: ${s.worker.walk}`);
    assert.equal(officerPose(s.worker, s.time), 7, `pose 7 is still drawn on the twentieth step at ${side}`);
    assert.ok(Math.abs(s.worker.x - startX) > 19 * voluntary, `the pushback still moves the body at ${side}: ${s.worker.x - startX}`);
    session.dispose();
  }
});

test('passive displacement moves the Officer without driving the directed cycle', () => {
  // A residual pushback in the hold band drifts the body; no command, no cycle.
  const { session, s } = campaign();
  place(s, 600, 1000);
  const held = s.worker.x;
  s.worker.knockback = 200;
  step(session, {}, 30);
  assert.ok(Math.abs(s.worker.x - held) > 5, `the residual pushback still moves him: ${s.worker.x - held}`);
  assert.equal(s.worker.walk, null, 'pure passive displacement starts no cycle');

  // The Boxer crowds him from behind while he retreats: the contact push adds to his ground,
  // never to the phase, which keeps advancing by his own walk command alone.
  place(s, 700, 840);
  const voluntary = 320 * dt;
  let previous = s.worker.walk, steps = 0;
  for (let i = 0; i < 40; i++) {
    const before = s.worker.x;
    step(session, { right: true });
    if (s.worker.walk === null) { previous = null; continue; }
    const advance = ((previous! - s.worker.walk) % officerWalkStride + officerWalkStride) % officerWalkStride;
    assert.ok(Math.abs(advance - voluntary) < 1e-9, `the phase rewinds by the commanded ground only: ${advance}`);
    assert.ok(s.worker.x - before >= voluntary - 1e-9, `the body still covers at least the commanded ground: ${s.worker.x - before}`);
    previous = s.worker.walk; steps++;
  }
  assert.ok(steps > 20, `the retreat ran under contact: ${steps} steps`);
  session.dispose();
});

test('a wall and a pinned body keep the stance while a residual pushback resolves', () => {
  const { session, s } = campaign();
  place(s, 1200, 1385);
  s.worker.knockback = 200;
  step(session, {}, 4);
  assert.equal(s.worker.x, combatData.arena.maxX, 'the wall keeps him in place');
  assert.ok(Math.abs(s.worker.velocity) > 1, 'the retreat direction is still commanded');
  assert.equal(s.worker.walk, null, 'no resolved ground, no cycle');
  // The Boxer presses in on the pinned Officer: contact cancels the commanded ground.
  step(session, { right: true }, 30);
  assert.equal(s.worker.x, combatData.arena.maxX);
  assert.equal(s.worker.walk, null, 'body push does not turn into a walk');
  assert.ok(officerPose(s.worker, s.time) <= 1, 'the stance plays while pressed');
  session.dispose();
});

test('a temporary loss of walk eligibility clears the cycle and it restarts once he may walk again', () => {
  const { session, s } = campaign();
  place(s, 300, 1200);
  step(session, {}, 60);
  assert.ok(s.worker.walk !== null, 'walking');
  const interrupted = s.worker.walk;
  const gate = new AbilityGate();
  assert.equal(gate.allows(s, 'p2', 'walk'), true);
  s.worker.stun = .15; s.worker.reaction = 'light';
  assert.equal(gate.allows(s, 'p2', 'walk'), false, 'the shared gate refuses a hit Officer');
  step(session);
  assert.equal(s.worker.walk, null, 'an ineligible walk is not drawn');
  assert.equal(officerPose(s.worker, s.time), 14, 'the hit reaction draws the approved hit cel over the ineligible window (#600)');
  for (let i = 0; i < 60 && (s.worker.stun > 0 || s.worker.reaction !== null); i++) step(session);
  assert.equal(s.worker.stun, 0);
  assert.equal(s.worker.reaction, null);
  assert.equal(gate.allows(s, 'p2', 'walk'), true, 'the gate lets him walk again');
  step(session);
  assert.ok(s.worker.walk !== null && s.worker.walk < 10 && s.worker.walk < interrupted, `a fresh cycle restarts from the top: ${s.worker.walk} after ${interrupted}`);
  session.dispose();
});

test('pause and hitstop hold the exact walk cel and the phase resumes from there', () => {
  const { session, s } = campaign();
  place(s, 300, 1200);
  step(session, {}, 50);
  const phase = s.worker.walk!;
  const pose = officerPose(s.worker, s.time);
  session.pause();
  step(session, {}, 3);
  assert.equal(s.worker.walk, phase, 'pause keeps the phase');
  assert.equal(officerPose(s.worker, s.time), pose, 'pause keeps the drawing');
  session.resume();
  s.hitstop = .12; s.player.stop = .12; s.worker.stop = .12;
  const frozenTime = s.time;
  step(session, {}, 12);
  assert.equal(s.time, frozenTime, 'hitstop freezes the fight clock');
  assert.equal(s.worker.walk, phase, 'hitstop holds the phase');
  assert.equal(officerPose(s.worker, s.time), pose, 'hitstop holds the drawing');
  for (let i = 0; i < 20 && s.worker.stop > 0; i++) session.step(idleInput(), dt);
  step(session);
  assert.ok(s.worker.walk !== null, 'the cycle continues after hitstop');
  session.dispose();
});

test('a knockdown and the round result keep the idle fallback over the walk', () => {
  const { session, s } = campaign();
  place(s, 300, 1200);
  step(session, {}, 60);
  assert.ok(s.worker.walk !== null, 'walking');
  s.worker.hp = 0; s.worker.reaction = 'down';
  step(session);
  assert.equal(s.worker.walk, null, 'the fall clears the walk');
  const down = fighterSprites(s.worker, true, manifest, s.time, { result: 'win', reason: 'ko', stage: 'ko', elapsed: .2 }, false, false, undefined, undefined, moves, 'officer');
  assert.equal(down[0]!.category, 'officer');
  assert.equal(down[0]!.index, 15, 'the airborne defeat draws the approved falling cel (#600)');
  s.ending = { result: 'win', reason: 'ko', stage: 'fade', elapsed: 0 };
  s.phase = 'ending';
  step(session);
  assert.equal(s.worker.walk, null, 'the result keeps the idle fallback');
  session.dispose();
});

test('the walk C assets are certified: six sources, lossless WebP, registration and character lookup', () => {
  assert.equal(FIGHTERS.descriptor('officer').art.spriteSet, 'officer');
  assert.equal(FIGHTERS.descriptor('officer').poseLimit, 36);
  assert.equal(spriteSets.officer.count, 37);
  assert.equal(characterWalkSpeed('officer'), 320);
  assert.equal(records.length, 6);
  const sums = new Map(readFileSync(new URL('../../handoff/precinct-graphics/walk-c/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  for (const record of records) {
    assert.equal(record.key, 'officer');
    assert.deepEqual(manifest.officer[record.index], record.registration, `${record.runtime} registration`);
    assert.deepEqual(record.registration, { width: 620, height: 648, anchorX: 310, anchorY: 608, scale: 1.07 });
    assert.equal(record.rgba_matches_source, true);
    assert.ok(record.sole_above_anchor >= -7 && record.sole_above_anchor <= 1, `${record.runtime} sole registered`);
    const bytes = readFileSync(new URL(`../${record.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is not hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    const path = record.source.replace('handoff/precinct-graphics/walk-c/', '');
    assert.equal(record.source_sha256, sums.get(path), `${record.source} must match the pinned walk-c sums`);
  }
  assert.deepEqual(records.map(record => record.index), [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(records.map(record => record.phase), [[0, 60.5], [60.5, 134], [134, 186], [186, 253.5], [253.5, 335.5], [335.5, 389]]);
  // The idle cels keep their own approved registration at the same shared scale.
  assert.deepEqual(manifest.officer.slice(0, 2), [
    { width: 452, height: 590, anchorX: 226, anchorY: 570, scale: 1.07 },
    { width: 452, height: 590, anchorX: 226, anchorY: 570, scale: 1.07 },
  ]);
});

test('the walk hurt boxes follow the drawn cel and mirror with the Officer facing', () => {
  const { s } = campaign();
  for (let index = 0; index < 6; index++) {
    const phase = (edges[index]! + edges[index + 1]!) / 2;
    s.worker.walk = phase;
    for (const facing of [1, -1] as const) {
      s.worker.facing = facing;
      assert.equal(officerWalkFrame(s.worker), 2 + index);
      assert.equal(officerPose(s.worker, s.time), 2 + index);
      const [sprite] = fighterSprites(s.worker, true, manifest, s.time, null, false, false, undefined, undefined, moves, 'officer');
      assert.equal(sprite!.index, 2 + index);
      assert.equal(sprite!.facing, -facing, 'the approved left-facing drawing mirrors only with facing');
      // The drawn transform places the registered anchor on the arena floor and draws the
      // 620x648 canvas at the approved 1.07 scale, once.
      const matrix = spriteMatrix(sprite!);
      const anchor = apply(matrix, 310, 608), right = apply(matrix, 930, 608), top = apply(matrix, 310, -40);
      assert.ok(Math.abs(anchor[0] - s.worker.x) < 1e-9 && Math.abs(anchor[1] - combatData.arena.ground) < 1e-9, 'the anchor sits on the feet point');
      assert.ok(Math.abs(Math.abs(right[0] - anchor[0]) - 620 * 1.07) < 1e-9, 'the cel width scales once by 1.07');
      assert.ok(Math.abs(anchor[1] - top[1] - 648 * 1.07) < 1e-9, 'the cel height scales once by 1.07');
      const zones = combatData.geometry.officerWalk[index]!;
      const hurt = fighterGeometry(s.worker, true, moves, 'officer').hurt;
      assert.equal(hurt.length, zones.length);
      for (let box = 0; box < zones.length; box++) {
        const z = zones[box]!, w = hurt[box]!;
        assert.deepEqual(w, {
          left: s.worker.x + (facing === 1 ? z.left : -z.right),
          right: s.worker.x + (facing === 1 ? z.right : -z.left),
          bottom: z.bottom, top: z.top,
        }, `cel ${2 + index} box ${box} at facing ${facing}`);
      }
      assert.equal(hurt[0]!.bottom, 0, 'the feet band starts on the ground');
      for (let box = 1; box < hurt.length; box++) assert.equal(hurt[box]!.bottom, hurt[box - 1]!.top, 'the bands stack');
    }
  }
  // The policy's provisional band keeps approach and retreat reachable and apart.
  assert.ok(officerRetreatBelow < officerApproachAbove, 'the middle band is the hysteresis');
  assert.equal(s.worker.velocity, 0);
  assert.ok(officerIdleIndex(0) === 0 && officerIdleIndex(.8) === 1);
});
