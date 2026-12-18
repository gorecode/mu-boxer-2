import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { difficultyProfiles, type Difficulty } from '../src/fight/difficulty.ts';
import { defineFighterRegistry, FIGHTERS, type FighterDescriptor } from '../src/fight/fighters.ts';
import { defenderFree } from '../src/fight/sequence.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import type { FightEvent, MatchConfig } from '../src/fight/types.ts';
import { stageById } from '../src/game/route.ts';

/**
 * Warmup and Street Animator counterplay after calibration (#902).
 * The #899 dials already sit inside the release ranges. Story-start traces
 * keep them: idle and a held stance lose on both tiers, Warmup's ordinary
 * guard-and-jab trace wins with a real block and a return hit, and both tiers
 * still open a full-burst yield a fresh input can punish. Human frame data
 * and damage stay on the shared catalog.
 */
const idle = idleFightInput();
const threatKinds = new Set(['animatorHighKick', 'animatorAirWheel', 'animatorLightLeft', 'animatorLightRight', 'animatorStandingBite', 'animatorCrouchKick', 'animatorClawPounce', 'animatorCrouchingBite']);
const gapSteps = (seconds: number): number => Math.round(seconds * 120);

function press(button: 'light' | 'heavy', down = false): FightInput {
  return {
    held: { left: false, right: false, down, up: false, block: false },
    events: [{ type: 'press', button }],
    jump: false, dodge: false,
  };
}

function hold(partial: Partial<FightInput['held']>): FightInput {
  return { held: { ...idle.held, ...partial }, events: [], jump: false, dodge: false };
}

interface Trace {
  phase: string;
  playerHp: number;
  cpuHp: number;
  kinds: string[];
  maxBurst: number;
  yieldGaps: number;
  minGap: number | null;
  playerBlocks: number;
  playerBreaks: number;
  returnHits: number;
  cleanPunish: number;
  freshDuringYield: number;
  time: number;
}

type Policy = 'idle' | 'guard' | 'crouch' | 'ordinary';

function story(difficulty: Difficulty, wall: boolean, policy: Policy): Trace {
  const encounter = stageById('animator').encounter;
  assert.ok(encounter && !encounter.temporary);
  const state = createFightState(difficulty, false, {
    p1: 'boxer', p2: encounter.character, controllers: { p1: 'human', p2: 'ai' },
  });
  const session = new FightSession(difficulty, false, state);
  session.start();
  const s = state;
  if (wall) {
    s.player.x = combatData.arena.minX;
    s.worker.x = combatData.arena.minX + 250;
    s.player.facing = 1;
    s.worker.facing = -1;
  }
  const profile = difficultyProfiles[difficulty].animator;
  const yieldFloor = gapSteps(profile.burstYield) - 2;
  const finished: { kind: string; start: number; end: number }[] = [];
  let live: number | undefined;
  let playerBlocks = 0;
  let playerBreaks = 0;
  let returnHits = 0;
  let cleanPunish = 0;
  let freshDuringYield = 0;
  let armed = false;
  let jabArmed = false;
  let yieldSeen = false;
  const limit = Math.round((combatData.round.seconds + combatData.round.countdown + 2) * 120);
  try {
    for (let tick = 0; tick < limit && (s.phase === 'countdown' || s.phase === 'fighting' || s.phase === 'ending'); tick++) {
      const pause = s.animator.p2.attackPause;
      const yielding = pause >= profile.burstYield - 1 / 120;
      const cpuAction = s.worker.action?.kind ?? null;
      const playerFree = defenderFree(s, 'p1') && !s.player.action && s.player.reaction === null;
      if (yielding) yieldSeen = true;
      let input = idle;
      if (s.phase === 'fighting') {
        if (policy === 'guard') input = hold({ block: true });
        else if (policy === 'crouch') input = hold({ down: true });
        else if (policy === 'ordinary') {
          const pressing = s.time >= 10;
          if (cpuAction && threatKinds.has(cpuAction) && playerFree && !jabArmed) input = hold({ block: true });
          else if (playerFree && !cpuAction && (jabArmed || yielding || (pressing && tick % 18 === 0))) {
            input = press('light');
            jabArmed = false;
          } else if (yielding && playerFree) input = hold({ block: true });
          else if (playerFree && Math.abs(s.worker.x - s.player.x) > 360) input = hold({ right: true });
        }
      }
      if (yielding && (input.held.block || input.held.left || input.held.right || input.events.length > 0)) freshDuringYield += 1;
      session.stepFrame(input);
      const action = s.worker.action;
      if (action && action.exec !== live) {
        live = action.exec;
        finished.push({ kind: action.kind, start: tick, end: Number.NaN });
      }
      if (!action && finished.length && Number.isNaN(finished[finished.length - 1]!.end)) finished[finished.length - 1]!.end = tick;
      for (const event of s.events as FightEvent[]) {
        if (event.type === 'block' && event.target === 'player') { playerBlocks += 1; armed = true; jabArmed = true; }
        if (event.type === 'break' && event.target === 'player') playerBreaks += 1;
        if (event.type === 'hit' && event.target === 'worker' && armed) { returnHits += 1; armed = false; }
        if (event.type === 'hit' && event.target === 'worker' && yieldSeen && pause > 0) cleanPunish += 1;
      }
      const phase: string = s.phase;
      if (phase === 'win' || phase === 'loss' || phase === 'draw') break;
    }
  } finally {
    session.dispose();
  }
  const done = finished.filter(record => !Number.isNaN(record.end));
  const gaps = done.slice(1).map((record, index) => record.start - done[index]!.end);
  let burst = done.length ? 1 : 0;
  let maxBurst = burst;
  let yieldGaps = 0;
  for (let i = 1; i < done.length; i++) {
    if (gaps[i - 1]! >= yieldFloor) { yieldGaps += 1; burst = 1; }
    else { burst += 1; maxBurst = Math.max(maxBurst, burst); }
  }
  return {
    phase: s.phase, playerHp: s.player.hp, cpuHp: s.worker.hp,
    kinds: [...new Set(done.map(record => record.kind))],
    maxBurst, yieldGaps, minGap: gaps.length ? Math.min(...gaps) : null,
    playerBlocks, playerBreaks, returnHits, cleanPunish, freshDuringYield,
    time: Number(s.time.toFixed(2)),
  };
}

test('the calibrated Animator dials stay inside the Warmup and Street release ranges', () => {
  const warmup = difficultyProfiles.warmup.animator;
  const street = difficultyProfiles.street.animator;
  const feedback = { history: 5, guardAfter: 3, guardStep: 0.5, hitAfter: 2, hitBonus: 1.25, whiffAfter: 3, whiffStep: 0.25 };
  const streetFeedback = { ...feedback, guardAfter: 2, whiffAfter: 2 };
  const offense = { rangedSetup: 3, opening: 5, close: 6, stanceAnswer: 6, approach: 2, recencyPenalty: 2, recencyWindow: 3, approachTimeout: 2.0, feedback };
  const streetOffense = { ...offense, feedback: streetFeedback };
  assert.deepEqual(warmup, { cueReactionDelay: 0.26, responseSkipEvery: 3, neutralGap: 0.32, burstMax: 2, burstYield: 0.4, offense });
  assert.deepEqual(street, { cueReactionDelay: 0.15, responseSkipEvery: 5, neutralGap: 0.2, burstMax: 3, burstYield: 0.25, offense: streetOffense });
  assert.ok(warmup.cueReactionDelay >= 0.22 && warmup.cueReactionDelay <= 0.3);
  assert.ok(street.cueReactionDelay >= 0.12 && street.cueReactionDelay <= 0.18);
  assert.ok(warmup.neutralGap >= 0.25 && warmup.neutralGap <= 0.4);
  assert.ok(street.neutralGap >= 0.125 && street.neutralGap <= 0.25);
  assert.ok(warmup.burstMax <= 2 && street.burstMax <= 3);
  assert.ok(warmup.burstYield >= 0.4 && street.burstYield >= 0.25);
  assert.ok(warmup.burstYield >= warmup.neutralGap && street.burstYield >= street.neutralGap);
  assert.ok(warmup.responseSkipEvery < street.responseSkipEvery, 'Warmup skips defensive reads more often than Street');
  assert.ok(warmup.cueReactionDelay > street.cueReactionDelay && street.cueReactionDelay > 0);
  // The adaptive outcome feedback (#932): Street recognizes a recurring
  // effective defense one sample sooner, both keep about five resolved
  // attempts, and the steps stay bounded multipliers of the drawn weight.
  assert.ok(warmup.offense.feedback.guardAfter === 3 && street.offense.feedback.guardAfter === 2,
    'comparable guards lower a family after three Warmup samples and two Street samples');
  assert.ok(warmup.offense.feedback.history === 5 && street.offense.feedback.history === 5);
  assert.ok(warmup.offense.feedback.guardStep > 0 && warmup.offense.feedback.guardStep <= 1);
  assert.ok(warmup.offense.feedback.hitBonus > 1 && warmup.offense.feedback.hitBonus <= 4, 'a repeated successful opening raises the weight modestly');
  assert.ok(warmup.offense.feedback.whiffAfter >= warmup.offense.feedback.guardAfter && street.offense.feedback.whiffAfter >= street.offense.feedback.guardAfter,
    'a contactless whiff is recognized no sooner than a guard');
});

test('three long in-range cues leak at least one Warmup guard and Street stops more of them', () => {
  const base = FIGHTERS.descriptor('animator');
  const guardOnly: FighterDescriptor = {
    ...base, id: 'animator-guard-only',
    grants: base.grants.filter(grant => grant !== 'animatorCrouchKick' && grant !== 'animatorStandingBite' && grant !== 'animatorCrouchingBite'),
  };
  const registry = defineFighterRegistry([FIGHTERS.descriptor('worker'), guardOnly]);
  const run = (difficulty: Difficulty): { hits: number; blocks: number } => {
    const match: MatchConfig = { p1: 'worker', p2: guardOnly.id, controllers: { p1: 'human', p2: 'ai' } };
    const state = createFightState(difficulty, false, match, registry);
    state.phase = 'fighting'; state.countdown = 0;
    const animator = state.worker, target = state.player;
    const pin = (): void => {
      animator.x = 800; target.x = 1260; animator.facing = 1; target.facing = -1;
    };
    pin();
    const session = new FightSession(difficulty, false, state, undefined, undefined, registry);
    let hits = 0;
    let blocks = 0;
    const floor = gapSteps(difficultyProfiles[difficulty].animator.cueReactionDelay) - 1;
    try {
      for (let episode = 0; episode < 3; episode++) {
        pin();
        session.stepFrame(press('heavy', true));
        let resolved = false;
        let raised = false;
        for (let tick = 0; tick < 240 && !resolved; tick++) {
          pin();
          if (animator.blocking && !raised) {
            raised = true;
            assert.ok(tick >= floor, `${difficulty} guards at ${tick}, floor ${floor}`);
          }
          const events = [...state.events] as FightEvent[];
          session.stepFrame(idle);
          const live = [...state.events, ...events] as FightEvent[];
          if (live.some(event => event.type === 'block' && event.attack === 'lowHigh')) { blocks += 1; resolved = true; }
          else if (live.some(event => event.type === 'hit' && event.attack === 'lowHigh')) { hits += 1; resolved = true; }
          else if (!target.action && !animator.action && tick > 0) resolved = true;
        }
        assert.equal(resolved, true, `${difficulty} episode ${episode} resolves`);
        for (let tick = 0; tick < 360 && (target.action || animator.action || target.stun > 0 || animator.stun > 0 || animator.blocking || target.reaction || animator.reaction); tick++) {
          pin(); session.stepFrame(idle);
        }
        for (let tick = 0; tick < 20; tick++) { pin(); session.stepFrame(idle); }
        while (animator.action) { pin(); session.stepFrame(idle); }
      }
    } finally {
      session.dispose();
    }
    return { hits, blocks };
  };
  const warmup = run('warmup');
  const street = run('street');
  assert.ok(warmup.hits >= 1, `Warmup lets a long cue through (${warmup.hits} hits, ${warmup.blocks} blocks)`);
  assert.equal(warmup.hits + warmup.blocks, 3, 'every Warmup cue resolves as a hit or a block');
  assert.ok(street.blocks > warmup.blocks, `Street guards more of the same three cues (${street.blocks} vs ${warmup.blocks})`);
  assert.equal(street.hits, 0, 'the first three Street reads all guard');
  assert.equal(street.blocks, 3);
});

function assertPaced(difficulty: Difficulty, trace: Trace, place: string): void {
  const profile = difficultyProfiles[difficulty].animator;
  const floor = gapSteps(profile.neutralGap) - 2;
  assert.ok(trace.maxBurst <= profile.burstMax, `${difficulty} ${place} burst ${trace.maxBurst}`);
  assert.ok(trace.yieldGaps >= 1, `${difficulty} ${place} opens after a full burst`);
  assert.ok(trace.minGap !== null && trace.minGap >= floor, `${difficulty} ${place} min gap ${trace.minGap} ticks, floor ${floor}`);
}

test('idle Story and wall traces lose on both difficulties without a same-step restart', () => {
  for (const wall of [false, true]) {
    for (const difficulty of ['warmup', 'street'] as const) {
      const trace = story(difficulty, wall, 'idle');
      const place = wall ? 'wall' : 'story';
      assert.equal(trace.phase, 'loss', `${difficulty} ${place} idle stays a loss at ${trace.time}s (${trace.playerHp}/${trace.cpuHp})`);
      assert.equal(trace.playerHp, 0);
      assert.ok(trace.cpuHp > 0);
      assertPaced(difficulty, trace, place);
      if (!wall) {
        assert.ok(trace.kinds.includes('animatorBrickPocket'), `${difficulty} story still opens with the brick`);
        assert.ok(trace.kinds.includes('animatorClawPounce'), `${difficulty} story still pounces`);
      } else {
        assert.ok(trace.kinds.some(kind => kind === 'animatorStandingBite' || kind === 'animatorLightLeft' || kind === 'animatorLightRight'),
          `${difficulty} wall still uses a close attack (${trace.kinds.join(', ')})`);
      }
    }
  }
});

test('holding one stance is not a win, and a crouch is punished', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const guard = story(difficulty, false, 'guard');
    assert.equal(guard.phase, 'loss', `${difficulty} guard forever loses at ${guard.time}s`);
    assert.ok(guard.playerBlocks >= 1 && guard.playerBreaks >= 1, `${difficulty} guard is real and then broken (${guard.playerBlocks} blocks, ${guard.playerBreaks} breaks)`);
    assertPaced(difficulty, guard, 'guard');
    const crouch = story(difficulty, true, 'crouch');
    assert.equal(crouch.phase, 'loss', `${difficulty} crouch forever loses at the wall`);
    assert.ok(crouch.kinds.includes('animatorCrouchKick') || crouch.kinds.includes('animatorCrouchingBite'),
      `${difficulty} punishes the held crouch (${crouch.kinds.join(', ')})`);
  }
});

test('the same ordinary trace wins Warmup with a defense and a return hit, and both tiers leave a punishable yield', () => {
  for (const wall of [false, true]) {
    const warmup = story('warmup', wall, 'ordinary');
    const street = story('street', wall, 'ordinary');
    const place = wall ? 'wall' : 'story';
    assert.equal(warmup.phase, 'win', `Warmup ${place} ordinary play wins (${warmup.playerHp} HP at ${warmup.time}s)`);
    assert.equal(warmup.cpuHp, 0);
    assert.ok(warmup.playerBlocks >= 1 && warmup.returnHits >= 1, `Warmup ${place} defends and hits back (${warmup.playerBlocks} blocks, ${warmup.returnHits} returns)`);
    for (const [difficulty, trace] of [['warmup', warmup], ['street', street]] as const) {
      assertPaced(difficulty, trace, place);
      assert.ok(trace.freshDuringYield >= 1, `${difficulty} ${place} takes a fresh input inside the yield`);
      assert.ok(trace.cleanPunish >= 1, `${difficulty} ${place} lands a punish inside the yield`);
      assert.ok(trace.playerBlocks >= 1 && trace.returnHits >= 1, `${difficulty} ${place} defends and answers (${trace.playerBlocks}/${trace.returnHits})`);
    }
  }
});
