import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FIGHTERS, fighterControlFamily } from '../src/fight/fighters.ts';
import { celAt, moves } from '../src/fight/moves.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { fightArtManifest } from '../src/fight/bandit-proportions.ts';
import {
  LAST_DANCE_ANKLE_LANDMARKS, LAST_DANCE_BODY_GAP, LAST_DANCE_LASH_FLOOR_CLEARANCE,
  LAST_DANCE_MAX_PULL, LAST_DANCE_POSE_FRAMES, LAST_DANCE_TUG_TRAVEL,
  canLastDanceCatch, lastDanceAnkleOnSprite, lastDanceBoundaries, lastDanceHeldVictim,
  lastDanceLoopGeometry, lastDancePosedAnkleWorld,
} from '../src/fight/angelika-last-dance.ts';
import { WHIP_CLIPS, WHIP_LASH_LENGTH_WU, fitLastDanceLoopLash, whipDraw } from '../src/fight/angelika-whip.ts';
import { fighterSprites, spriteMatrix, apply } from '../src/fight/sprite.ts';
import { angelikaBitmapRowForSourceY } from '../src/fight/fighter-scale.ts';
import type { CharacterId, Fight, FightEvent, MatchConfig } from '../src/fight/types.ts';
import type { SpriteCategory } from '../src/fight/sprite-sets.ts';

/**
 * Last Dance posed ankle alignment (#1197): the live loop wraps the caught
 * fighter's posed leading ankle on its live drawing through latch and tug, the
 * free lash fits that loop within the fixed length and floor bounds, the stored
 * ankle height matches the rendered attachment, and damage, low block, whiff
 * and bounded same-side wall spacing hold in both seat assignments.
 */

const DANCE = 'angelikaLastDance' as const;
const manifest = fightArtManifest(JSON.parse(readFileSync(new URL('../public/art/fight/manifest.json', import.meta.url), 'utf8')));

const polylineArc = (points: readonly (readonly [number, number])[]): number =>
  points.reduce((sum, point, index) => index === 0
    ? 0 : sum + Math.hypot(point[0] - points[index - 1]![0], point[1] - points[index - 1]![1]), 0);

const dirFrame = (h: Partial<FightInput['held']> = {}): FightInput['held'] =>
  ({ left: false, right: false, down: false, up: false, block: false, ...h });
const held = (h: Partial<FightInput['held']> = {}): FightInput =>
  ({ held: dirFrame(h), events: [{ type: 'directions', frame: dirFrame(h) }], jump: false, dodge: false });
const press = (button: 'light' | 'heavy' | 'leadKick' | 'rearKick', h: Partial<FightInput['held']> = {}): FightInput =>
  ({ held: dirFrame(h), events: [{ type: 'directions', frame: dirFrame(h) }, { type: 'press', button }], jump: false, dodge: false });

interface CasterFixture {
  state: Fight;
  session: FightSession;
  owner: 'player' | 'worker';
  target: 'player' | 'worker';
  a: Fight['player'];
  b: Fight['worker'];
}

/** Caster on either FighterId slot (`player` = P1, `worker` = P2) and facing either direction. */
function castFight(options: { casterSlot?: 'player' | 'worker'; rival?: CharacterId; onLeft?: boolean; gap?: number } = {}): CasterFixture {
  const casterSlot = options.casterSlot ?? 'player';
  const targetSlot = casterSlot === 'player' ? 'worker' : 'player';
  const rival = options.rival ?? 'boxer';
  const match: MatchConfig = casterSlot === 'player'
    ? { p1: 'angelika', p2: rival, controllers: { p1: 'human', p2: 'human' } }
    : { p1: rival, p2: 'angelika', controllers: { p1: 'human', p2: 'human' } };
  const state = createFightState('street', false, match, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const a = state[casterSlot], b = state[targetSlot];
  const onLeft = options.onLeft ?? true;
  a.x = 600;
  b.x = onLeft ? a.x + (options.gap ?? 395) : a.x - (options.gap ?? 395);
  a.facing = onLeft ? 1 : -1;
  b.facing = -a.facing as 1 | -1;
  const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
  return { state, session, owner: casterSlot, target: targetSlot, a, b };
}

function step(f: CasterFixture, casterInput: FightInput = idleFightInput(), rivalInput: FightInput = idleFightInput()): FightEvent[] {
  f.session.stepRound(f.owner === 'player' ? { p1: casterInput, p2: rivalInput } : { p1: rivalInput, p2: casterInput });
  return [...(f.state.events as FightEvent[])];
}

function startChord(f: CasterFixture): void {
  const back = f.a.facing === 1 ? { left: true } : { right: true };
  step(f, held({ down: true }));
  step(f, held());
  step(f, held(back));
  step(f, press('heavy', back));
  assert.equal(f.a.action?.kind, DANCE, 'real Down → Back + Heavy input starts Last Dance');
}

function stepToLatch(f: CasterFixture): void {
  for (let i = 0; i < 120 && lastDanceHeldVictim(f.state) !== f.target; i++) step(f);
  assert.equal(lastDanceHeldVictim(f.state), f.target, 'loop latches the rival');
}

/** Independent check of the ankle point on a `SpriteDraw` computed directly from `fighterSprites`. */
function renderedAnkleOnDraw(draw: ReturnType<typeof fighterSprites>[number]): { x: number; y: number } {
  const lm = LAST_DANCE_ANKLE_LANDMARKS[`${draw.category}:${draw.index}`]!;
  const by = draw.warp ? angelikaBitmapRowForSourceY(lm[1], draw.frame, draw.warp) : lm[1];
  const [x, y] = apply(spriteMatrix(draw), lm[0], by);
  return { x, y };
}

function assertLoopOnRenderedAnkle(f: CasterFixture, label: string): { x: number; y: number } {
  const state = f.state, live = state.lastDance.live!;
  const vSprite = fighterSprites(
    state[f.target], fighterControlFamily(state.match[f.target === 'player' ? 'p1' : 'p2'], FIGHTERS) === 'worker',
    manifest, state.time, state.ending, false, false, undefined, undefined, moves, state.match[f.target === 'player' ? 'p1' : 'p2'], FIGHTERS,
  )[0]!;
  const expectedAnkle = renderedAnkleOnDraw(vSprite);

  const geom = lastDanceLoopGeometry(state, f.owner, manifest, { reducedMotion: false, catalog: moves, fighters: FIGHTERS });
  assert.ok(geom, `${label}: loop geometry exists while latched/tugging`);
  assert.ok(Math.hypot(geom.centre.x - expectedAnkle.x, geom.centre.y - expectedAnkle.y) < 1e-6, `${label}: loop centre sits on the rendered posed ankle`);
  assert.ok(Math.hypot(geom.ankle.x - expectedAnkle.x, geom.ankle.y - expectedAnkle.y) < 1e-6, `${label}: exposed ankle point matches rendered ankle`);
  const ringMeanX = geom.ring.reduce((s, p) => s + p[0], 0) / geom.ring.length;
  const ringMeanY = geom.ring.reduce((s, p) => s + p[1], 0) / geom.ring.length;
  assert.ok(Math.hypot(ringMeanX - expectedAnkle.x, ringMeanY - expectedAnkle.y) < 1e-9, `${label}: drawn ring centroid equals rendered ankle`);

  // Free lash joins handle end and loop entry without a seam and stays above the floor.
  const a = f.a;
  const ownerDraw = lastDanceOwnerWhip(f);
  const ground = combatData.arena.ground;
  const handleEndArena = [a.x + a.facing * ownerDraw.handleEnd[0], ground - a.y - ownerDraw.handleEnd[1]];
  assert.ok(Math.hypot(geom.lash[0]![0] - handleEndArena[0]!, geom.lash[0]![1] - handleEndArena[1]!) < 1e-3, `${label}: free lash starts at the handle end`);
  const authoredStart = [a.x + a.facing * ownerDraw.lash[0]![0], ground - a.y - ownerDraw.lash[0]![1]];
  assert.ok(Math.hypot(geom.lash[0]![0] - authoredStart[0]!, geom.lash[0]![1] - authoredStart[1]!) < 1e-9, `${label}: free lash first vertex is exact`);
  const lashEnd = geom.lash.at(-1)!, ringStart = geom.ring[0]!;
  assert.ok(Math.hypot(lashEnd[0] - ringStart[0], lashEnd[1] - ringStart[1]) < 1e-9, `${label}: free lash ends on the loop entry`);
  for (const p of geom.lash) {
    assert.ok(p[1] <= ground - LAST_DANCE_LASH_FLOOR_CLEARANCE + 1e-6, `${label}: free lash point stays above floor (${p[1].toFixed(1)})`);
  }

  // Stored live socket fields describe the live posed ankle, not a pre-reaction hurt-band edge.
  assert.ok(Math.abs(live.ankleDx - (expectedAnkle.x - f.b.x) * f.b.facing) < 1e-6, `${label}: stored ankleDx matches posed ankle offset`);
  assert.ok(Math.abs(live.ankleHeight - (ground - expectedAnkle.y)) < 1e-6, `${label}: stored ankleHeight matches rendered ankle height and drives it`);
  return expectedAnkle;
}

function lastDanceOwnerWhip(f: CasterFixture) {
  const action = f.a.action!;
  const { index, cel } = celAt(DANCE, action.time, moves);
  const frame = manifest.angelikaLastDance[cel.pose]!;
  return whipDraw(DANCE, index, cel.pose, frame)!;
}

test('source ankle landmarks and pose frame registrations match the real sprite manifest and leading foot', () => {
  const entries = Object.entries(LAST_DANCE_POSE_FRAMES) as Array<[SpriteCategory, Record<number, { width: number }>]>;
  const keys = new Set<string>();
  for (const [category, byIndex] of entries) {
    for (const [indexText, raw] of Object.entries(byIndex)) {
      const index = Number(indexText);
      assert.deepEqual(raw, manifest[category][index], `${category}:${index} raw frame equals manifest registration`);
      const key = `${category}:${index}`;
      const lm = LAST_DANCE_ANKLE_LANDMARKS[key];
      assert.ok(lm, `${key} has an ankle landmark`);
      assert.ok(lm[0] >= 0 && lm[0] <= raw.width && lm[1] >= 0 && lm[1] <= raw.height, `${key} landmark lies inside source image`);
      keys.add(key);
    }
  }
  assert.deepEqual([...keys].sort(), Object.keys(LAST_DANCE_ANKLE_LANDMARKS).sort(), 'landmark table has no orphan entries');

  // On the live latch pose the ankle sits on the caster-facing side of the rival root, distinct from the pre-reaction hurt-band edge (65 wu for Boxer).
  for (const bFacing of [-1, 1] as const) {
    const b = createFightState('street', false, { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS).worker;
    Object.assign(b, { x: 900, y: 0, facing: bFacing, hp: 200, reaction: 'heavy' as const, stun: 0.5, hurt: 0, invulnerable: 0.5, dodge: 0, action: null, dash: null, blocking: false, crouch: false, velocity: 0, knockback: 0, walk: null, vy: 0, stop: 0, lowHurt: false, sliderJabReact: false, hairWhirlSpin: 0 });
    const sprite = fighterSprites(b, false, manifest, 1, null, false, false, undefined, undefined, moves, 'boxer', FIGHTERS)[0]!;
    assert.equal(`${sprite.category}:${sprite.index}`, 'boxer:6', 'latch pose draws boxer heavy reaction drawing');
    const ankle = lastDanceAnkleOnSprite(sprite);
    const towardCaster = (ankle.x - b.x) * bFacing;
    assert.ok(towardCaster > 70 && towardCaster < 115, `posed leading ankle offset ${towardCaster.toFixed(2)} is on the ankle, away from the 65 hurt-band edge and heel`);
    assert.ok(Math.abs(towardCaster - 65) > 15, 'ankle socket is not the pre-reaction hurt-band front edge');
  }
});

test('free lash fit keeps loop centroid on attachment, exact fixed total lash length above floor, and zero seams', () => {
  const clip = WHIP_CLIPS[DANCE]!;
  for (const [celIndex, stepIndex] of [[2, 3], [3, 4], [4, 5]] as const) {
    const cel = moves[DANCE].cels[celIndex]!;
    const draw = whipDraw(DANCE, celIndex, cel.pose, manifest.angelikaLastDance[cel.pose]!)!;
    assert.equal(clip.celSteps[celIndex], stepIndex);
    const ringArc = polylineArc(draw.ring);
    const budget = polylineArc(draw.lash);
    assert.ok(Math.abs(budget + ringArc - WHIP_LASH_LENGTH_WU) < 0.01, `cel ${celIndex}: authored free lash plus ring is the fixed lash length`);

    for (const attach of [[290, 60], [230, 64], [165, 58], [135, 80]] as const) {
      const fit = fitLastDanceLoopLash(draw, attach, 6);
      const mx = fit.ring.reduce((s, p) => s + p[0], 0) / fit.ring.length;
      const my = fit.ring.reduce((s, p) => s + p[1], 0) / fit.ring.length;
      assert.ok(Math.hypot(mx - attach[0], my - attach[1]) < 1e-9, `cel ${celIndex}: ring centroid equals attachment`);
      assert.ok(Math.abs(polylineArc(fit.ring) - ringArc) < 1e-9, `cel ${celIndex}: ring circumference unchanged by translation`);
      assert.deepEqual(fit.lash[0], draw.lash[0], `cel ${celIndex}: free lash starts at handle end`);
      assert.deepEqual(fit.lash.at(-1), fit.ring[0], `cel ${celIndex}: free lash ends at loop entry`);
      const fittedBudget = polylineArc(fit.lash);
      const chord = Math.hypot(fit.ring[0]![0] - draw.lash[0]![0], fit.ring[0]![1] - draw.lash[0]![1]);
      const expectedArc = Math.max(chord, budget);
      assert.ok(Math.abs(fittedBudget - expectedArc) < 1e-3, `cel ${celIndex} attach=${attach}: fitted free lash arc ${fittedBudget.toFixed(4)} matches ${expectedArc.toFixed(4)}`);
      if (chord < budget) {
        assert.ok(Math.abs(fittedBudget + polylineArc(fit.ring) - WHIP_LASH_LENGTH_WU) < 0.01, `cel ${celIndex}: fitted free lash + ring keeps fixed total lash`);
      }
      for (const p of fit.lash) assert.ok(p[1] >= 6 - 1e-9, `cel ${celIndex}: fitted point stays above floor clearance`);
      assert.deepEqual(fitLastDanceLoopLash(draw, attach, 6), fit, 'fit is deterministic');
    }

    // Taut target beyond free-lash budget stays attached and uses the shortest (straight) chord.
    const far = [520, 40] as const;
    const taut = fitLastDanceLoopLash(draw, far, 6);
    const chord = Math.hypot(taut.ring[0]![0] - draw.lash[0]![0], taut.ring[0]![1] - draw.lash[0]![1]);
    assert.ok(Math.abs(polylineArc(taut.lash) - chord) < 1e-9, 'unreachable free lash falls back to straight taut chord');
    assert.deepEqual(taut.lash.at(-1), taut.ring[0], 'taut free lash still ends on the loop');
  }
});

test('loop is glued to posed leading ankle through latch and tug in both seats and facings, with stored height driving attachment', () => {
  for (const casterSlot of ['player', 'worker'] as const) {
    for (const rival of ['boxer', 'bandit', 'worker'] as const) {
      for (const onLeft of [true, false]) {
        const f = castFight({ casterSlot, rival, onLeft, gap: 395 });
        const tag = `caster=${casterSlot} rival=${rival} onLeft=${onLeft}`;
        startChord(f);
        stepToLatch(f);
        const rootAtFirstLatch = f.b.x;
        const loopAtLatch = lastDanceLoopGeometry(f.state, f.owner, manifest)!;
        let loopXAtLateTug = 0;
        let steps = 0;
        for (; steps < 200; steps++) {
          const before = f.state.lastDance.live as { stage: string } | null;
          if (!before || before.stage === 'released') break;
          step(f);
          const liveAfter = f.state.lastDance.live as { stage: string } | null;
          if (liveAfter && liveAfter.stage !== 'released') {
            const pt = assertLoopOnRenderedAnkle(f, `${tag} step=${steps} stage=${liveAfter.stage}`);
            if (liveAfter.stage === 'latched') {
              assert.ok(Math.abs(f.b.x - rootAtFirstLatch) < 1e-6, `${tag}: rival root does not pop laterally during latch`);
            }
            loopXAtLateTug = pt.x;
          }
        }
        assert.ok(f.state.lastDance.live?.stage === 'released', `${tag}: reaches release`);
        // Loop centre pulled horizontally toward the caster with the ankle.
        const pullOnLoop = (loopAtLatch.ankle.x - loopXAtLateTug) * f.a.facing;
        assert.ok(pullOnLoop > 100 && pullOnLoop <= LAST_DANCE_MAX_PULL + 1, `${tag}: loop centre follows ankle through a bounded pull (${pullOnLoop.toFixed(1)} wu)`);
        assert.ok(LAST_DANCE_TUG_TRAVEL > 100 && LAST_DANCE_TUG_TRAVEL < LAST_DANCE_MAX_PULL, 'tug travel constant is the bounded authored pull');

        // Detaches before landing: while airborne on `released`, loop geometry is null.
        assert.equal(lastDanceLoopGeometry(f.state, f.owner, manifest), null, `${tag}: loop geometry null at release`);
        let sawAirborneAfterRelease = false;
        for (let i = 0; i < 240; i++) {
          step(f);
          assert.equal(lastDanceLoopGeometry(f.state, f.owner, manifest), null, `${tag}: no loop reappears after release`);
          if (f.b.y > 4) sawAirborneAfterRelease = true;
          if (sawAirborneAfterRelease && f.b.y === 0 && i > 20) break;
        }
        assert.ok(sawAirborneAfterRelease, `${tag}: sampled airborne detached fall before landing`);
        assert.equal(f.b.reaction, 'down', `${tag}: victim reaches standard down state`);
        f.session.dispose();
      }
    }
  }
});

test('loop geometry stays on the posed ankle under reduced motion while root movement stays deterministic', () => {
  const a = castFight({ rival: 'boxer', gap: 395 });
  const b = castFight({ rival: 'boxer', gap: 395 });
  startChord(a); startChord(b);
  stepToLatch(a); stepToLatch(b);
  for (let i = 0; i < 14; i++) {
    step(a); step(b);
    const geomReduced = lastDanceLoopGeometry(b.state, b.owner, manifest, { reducedMotion: true })!;
    const expectedReduced = lastDancePosedAnkleWorld(b.state, b.target, manifest, true, moves, FIGHTERS);
    assert.ok(Math.hypot(geomReduced.centre.x - expectedReduced.x, geomReduced.centre.y - expectedReduced.y) < 1e-9, 'reduced-motion loop centre sits on reduced-motion drawn ankle');
  }
  assert.equal(a.b.x, b.b.x, 'simulation root trajectory does not depend on renderer reducedMotion');
  a.session.dispose(); b.session.dispose();
});

test('posed ankle landmarks resolve cleanly for every roster character in latch state', () => {
  const roster = ['boxer', 'worker', 'officer', 'story-dummy', 'animator', 'slider', 'grandma', 'bandit', 'angelika'] as const;
  for (const character of roster) {
    for (const facing of [-1, 1] as const) {
      const state = createFightState('street', false, { p1: 'angelika', p2: character, controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
      const b = state.worker;
      Object.assign(b, { x: 900, y: 0, facing, hp: 200, reaction: 'heavy', stun: 0.4, hurt: 0, invulnerable: 0.4, dodge: 0, action: null, dash: null, blocking: false, crouch: false, velocity: 0, knockback: 0, walk: null, vy: 0, stop: 0, lowHurt: false, sliderJabReact: false, hairWhirlSpin: 0 });
      const sprite = fighterSprites(b, fighterControlFamily(character, FIGHTERS) === 'worker', manifest, state.time, null, false, false, undefined, undefined, moves, character, FIGHTERS)[0]!;
      const key = `${sprite.category}:${sprite.index}`;
      assert.ok(LAST_DANCE_ANKLE_LANDMARKS[key], `${character} latch draw ${key} has a registered ankle landmark`);
      assert.deepEqual(lastDanceAnkleOnSprite(sprite), renderedAnkleOnDraw(sprite), `${character} ankle mapping matches spriteMatrix`);
      assert.equal(canLastDanceCatch(state, 'player', 'worker') !== undefined, true);
    }
  }
});

test('retest one 12 HP hit in both public seat assignments, zero-damage low block and whiff', () => {
  // P1 Angelika vs P2 Boxer, and P1 Boxer vs P2 Angelika (Angelika on worker slot): one 12 HP hit.
  for (const casterSlot of ['player', 'worker'] as const) {
    for (const rival of ['boxer', 'bandit'] as const) {
      const f = castFight({ casterSlot, rival, gap: 395 });
      const hp0 = f.b.hp;
      startChord(f);
      stepToLatch(f);
      let hitEvents = 0;
      for (let i = 0; i < 200 && (f.state.lastDance.live || f.b.reaction !== 'down'); i++) {
        hitEvents += step(f).filter(e => e.type === 'hit' && e.attack === DANCE).length;
      }
      assert.equal(f.b.hp, hp0 - 12, `${casterSlot} ${rival}: exactly one 12 HP hit`);
      assert.equal(hitEvents, 1, `${casterSlot} ${rival}: one hit event`);
      assert.equal(lastDanceLoopGeometry(f.state, f.owner, manifest), null, `${casterSlot} ${rival}: loop gone on down`);
      f.session.dispose();
    }
  }

  // Zero-damage low block on either seat.
  for (const casterSlot of ['player', 'worker'] as const) {
    const f = castFight({ casterSlot, gap: 395 });
    f.b.crouch = true;
    startChord(f);
    let blocked = false;
    for (let i = 0; i < 160 && !blocked; i++) {
      const evs = step(f, idleFightInput(), held({ block: true, down: true }));
      if (evs.some(e => e.type === 'block' && e.attack === DANCE)) blocked = true;
      assert.equal(lastDanceLoopGeometry(f.state, f.owner, manifest), null, 'low block never draws a loop');
    }
    assert.ok(blocked, 'low block takes the block contact');
    assert.equal(lastDanceHeldVictim(f.state), null, 'low block never latches');
    assert.equal(f.b.hp, f.b.maxHp, 'low block deals zero HP damage');
    f.session.dispose();
  }

  // Whiff outside catch band retracts and recovers without loop or damage.
  {
    const f = castFight({ gap: 610 });
    startChord(f);
    for (let i = 0; i < 300 && f.a.action; i++) {
      step(f);
      assert.equal(lastDanceLoopGeometry(f.state, f.owner, manifest), null, 'whiff never draws a loop');
    }
    assert.equal(f.a.action, null, 'whiff recovers to stance');
    assert.equal(lastDanceHeldVictim(f.state), null, 'whiff never latched');
    assert.equal(f.b.hp, f.b.maxHp, 'whiff deals no damage');
    f.session.dispose();
  }
});

test('bounded same-side wall spacing holds with loop anchored on the posed ankle at both walls', () => {
  for (const wall of ['left', 'right'] as const) {
    for (const rival of ['boxer', 'bandit'] as const) {
      const onLeft = wall === 'left';
      const f = castFight({ onLeft, rival, gap: 395 });
      f.a.x = onLeft ? combatData.arena.minX + 12 : combatData.arena.maxX - 12;
      f.b.x = f.a.x + (onLeft ? 395 : -395);
      const hp0 = f.b.hp;
      startChord(f);
      stepToLatch(f);
      const catchX = f.b.x;
      let released = false;
      for (let i = 0; i < 200 && !released; i++) {
        step(f);
        if (f.state.lastDance.live && f.state.lastDance.live.stage !== 'released') {
          assertLoopOnRenderedAnkle(f, `${wall} wall ${rival}`);
        }
        assert.ok(f.b.x >= combatData.arena.minX - 1e-6 && f.b.x <= combatData.arena.maxX + 1e-6, 'held root stays inside arena walls');
        assert.ok((f.b.x - f.a.x) * f.a.facing >= LAST_DANCE_BODY_GAP - 1e-6, 'held root keeps body gap on the same side at wall');
        assert.ok(Math.abs(f.b.x - catchX) <= LAST_DANCE_MAX_PULL + 1e-6, 'held root pull stays inside LAST_DANCE_MAX_PULL');
        released = f.state.lastDance.live?.stage === 'released';
      }
      assert.ok(released, 'wall release reached');
      for (let i = 0; i < 240; i++) step(f);
      assert.equal(f.b.hp, hp0 - 12, `${wall} wall ${rival}: one 12 HP release at wall`);
      assert.ok(f.b.x >= combatData.arena.minX - 1e-6 && f.b.x <= combatData.arena.maxX + 1e-6, `${wall} wall ${rival}: landing inside arena`);
      assert.ok((f.b.x - f.a.x) * f.a.facing > 0, `${wall} wall ${rival}: lands on the same side of Angelika, no side swap`);
      assert.ok(lastDanceBoundaries().release < lastDanceBoundaries().landing, 'loop release boundary precedes landing boundary');
      f.session.dispose();
    }
  }
});
