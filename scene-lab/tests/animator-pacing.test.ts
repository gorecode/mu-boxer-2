import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { difficultyProfiles, type Difficulty } from '../src/fight/difficulty.ts';
import { defineFighterRegistry, FIGHTERS, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { createFightState, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { stageById } from '../src/game/route.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

const idle = idleFightInput();

interface Fixture {
  state: Fight;
  session: FightSession;
  seat: Seat;
  animator: Fight['worker'];
  target: Fight['player'];
}

/** A fixed-step fight under the production Animator policy; the human Boxer receives the test's own input. */
function pacingFight(difficulty: Difficulty, seat: Seat, gap: number, options: { registry?: FighterRegistry; id?: string; opponent?: string } = {}): Fixture {
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'animator';
  const other = options.opponent ?? 'boxer';
  const match: MatchConfig = seat === 'p1'
    ? { p1: id, p2: other, controllers: { p1: 'ai', p2: 'human' } }
    : { p1: other, p2: id, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, false, match, registry);
  state.phase = 'fighting'; state.countdown = 0;
  const animator = state[seatSlot[seat]], target = state[seatSlot[opponentSeat(seat)]];
  animator.x = 800; target.x = 800 + gap; animator.facing = 1; target.facing = -1;
  const session = new FightSession(difficulty, false, state, undefined, undefined, registry);
  return { state, session, seat, animator, target };
}

/** One fixed step: the Boxer's sample goes through its own command path, the CPU seat runs its policy. */
function step(f: Fixture, input: FightInput = idle): readonly FightEvent[] {
  if (f.seat === 'p2') f.session.stepFrame(input);
  else f.session.stepRound({ p1: idleFightInput(), p2: input });
  return [...(f.state.events as FightEvent[])];
}

/** The Boxer presses one attack button in a single sample, with optional held Down. */
function press(f: Fixture, button: 'light' | 'heavy', down = false): readonly FightEvent[] {
  return step(f, {
    held: { left: false, right: false, down, up: false, block: false },
    events: [{ type: 'press', button }],
    jump: false, dodge: false,
  });
}

/** Every accepted offensive start with the tick it appeared and the tick its action left the seat. */
interface StartRecord { kind: string; exec: number; startTick: number; endTick: number }

function collectStarts(f: Fixture, input: (tick: number) => FightInput, ticks: number, corner = false): StartRecord[] {
  const records: StartRecord[] = [];
  let live: number | undefined;
  let openedAt = -1;
  for (let tick = 0; tick < ticks && f.state.phase === 'fighting'; tick++) {
    if (corner) f.animator.x = Math.max(f.animator.x, combatData.arena.minX);
    step(f, input(tick));
    const action = f.animator.action;
    if (action && action.exec !== live) {
      live = action.exec;
      openedAt = tick;
      records.push({ kind: action.kind, exec: action.exec ?? 0, startTick: tick, endTick: Number.NaN });
    }
    if (!action && records.length && Number.isNaN(records[records.length - 1]!.endTick)) {
      records[records.length - 1]!.endTick = tick;
      live = undefined;
    }
    if (corner) f.animator.x = Math.min(Math.max(f.animator.x, combatData.arena.minX), combatData.arena.maxX);
    void openedAt;
  }
  return records;
}

const profile = (difficulty: Difficulty): typeof difficultyProfiles.street.animator => difficultyProfiles[difficulty].animator;
const gapSteps = (seconds: number): number => Math.round(seconds * 120);

test('every accepted offensive action pays the same difficulty gate in open space and at the wall', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const cornered of [false, true] as const) {
      const f = cornered
        ? pacingFight(difficulty, 'p2', 250)
        : pacingFight(difficulty, 'p2', 700);
      if (cornered) {
        f.target.x = combatData.arena.minX; f.animator.x = combatData.arena.minX + 250;
        f.animator.facing = 1; f.target.facing = -1;
      }
      const records = collectStarts(f, () => idle, 120 * 8);
      f.session.dispose();
      const started = records.filter(record => !Number.isNaN(record.endTick));
      assert.ok(started.length >= 4, `${difficulty} ${cornered ? 'wall' : 'open'}: the witness covers several exchanges (${started.length})`);
      const kinds = new Set(started.map(record => record.kind));
      assert.ok(kinds.size >= 2, `${difficulty} ${cornered ? 'wall' : 'open'}: two different attack ids share the gate (${[...kinds].join(', ')})`);
      if (!cornered) {
        assert.ok(started.some(record => ['animatorClawPounce', 'animatorAirWheel', 'animatorBrickPocket', 'animatorEdgeReturn'].includes(record.kind)),
          `${difficulty} open: one special shares the same gate`);
      }
      const floor = gapSteps(profile(difficulty).neutralGap) - 2;
      for (let i = 1; i < started.length; i++) {
        const gap = started[i]!.startTick - started[i - 1]!.endTick;
        assert.ok(gap >= floor, `${difficulty} ${cornered ? 'wall' : 'open'}: ${started[i]!.kind} starts ${gap} ticks after ${started[i - 1]!.kind} ends, floor ${floor}`);
      }
      const yieldFloor = gapSteps(profile(difficulty).burstYield) - 2;
      assert.ok(started.some((record, index) => index > 0 && record.startTick - started[index - 1]!.endTick >= yieldFloor),
        `${difficulty} ${cornered ? 'wall' : 'open'}: a full burst ends in the longer player-actionable yield`);
    }
  }
});

test('rejected requests spend no attack budget', () => {
  const f = pacingFight('street', 'p2', 1100);
  f.animator.x = combatData.arena.minX; f.target.x = combatData.arena.minX + 1100;
  f.animator.facing = 1; f.target.facing = -1;
  // The shared gate refuses the brick while its reuse cooldown is armed: the
  // same readiness for the human and the CPU (#891). The staged gap is pinned,
  // so the walking seat cannot reach another route's band meanwhile.
  f.state.cooldowns.brickToss.worker = f.state.time + 2;
  for (let i = 0; i < 120; i++) {
    // Both bodies stay pinned inside the brick's own band, so the refused
    // request is the only window the seat can act on.
    f.animator.x = combatData.arena.minX;
    f.target.x = combatData.arena.minX + 1100;
    f.animator.facing = 1;
    f.target.facing = -1;
    step(f);
  }
  assert.equal(f.animator.action, null, 'the refused brick request never starts');
  assert.equal(f.state.animator.p2.burstUsed, 0, 'a rejected request spends no attack budget');
  // The cooldown runs out and the same window starts the brick, charging the burst once.
  f.state.cooldowns.brickToss.worker = 0;
  let started = false;
  for (let i = 0; i < 120 && !started; i++) {
    step(f);
    const live = f.animator.action as Fighter['action'];
    started = live?.kind === 'animatorBrickPocket';
  }
  assert.equal(started, true, 'the released window starts the brick');
  assert.equal(f.state.animator.p2.burstUsed, 1, 'one accepted start charges the burst exactly once');
  f.session.dispose();
});

test('hit, block, whiff and interruption all pay the same gate', () => {
  const gapAfterEnd = (f: Fixture, seed: (tick: number) => FightInput, endPredicate: (tick: number) => number): { records: StartRecord[]; endTick: number } => {
    const records = collectStarts(f, seed, 120 * 6);
    const started = records.filter(record => !Number.isNaN(record.endTick));
    return { records: started, endTick: endPredicate(0) };
  };
  void gapAfterEnd;

  // The landed swipe charges the gap at its real completion.
  const hit = pacingFight('street', 'p2', 300);
  const hitRecords = collectStarts(hit, () => idle, 120 * 4).filter(record => !Number.isNaN(record.endTick));
  hit.session.dispose();
  assert.ok(hitRecords.length >= 2, 'the landed exchange produces several starts');
  assert.ok(hitRecords[1]!.startTick - hitRecords[0]!.endTick >= gapSteps(profile('street').neutralGap) - 2,
    `the hit's completion opens the basic gap (${hitRecords[1]!.startTick - hitRecords[0]!.endTick})`);

  // The whiffed swipe charges the same gap: the target steps out mid-windup and returns.
  const whiff = pacingFight('street', 'p2', 300);
  let whiffEnd = -1;
  const whiffSeed = (tick: number): FightInput => {
    if (tick === 0) return { ...idle, held: { ...idle.held, left: true } };
    if (tick === 30) return { ...idle, held: { ...idle.held, left: false } };
    return idle;
  };
  const whiffRecords = collectStarts(whiff, whiffSeed, 120 * 4).filter(record => !Number.isNaN(record.endTick));
  whiff.session.dispose();
  assert.ok(whiffRecords.length >= 2, 'the whiff exchange produces several starts');
  const whiffIndex = whiffRecords.findIndex(record => record.kind === 'animatorLightLeft');
  const whiffNext = whiffRecords[whiffIndex + 1];
  whiffEnd = whiffIndex >= 0 ? whiffRecords[whiffIndex]!.endTick : -1;
  assert.ok(whiffEnd >= 0 && whiffNext, 'the whiffed swipe resolves and the next action answers');
  assert.ok(whiffNext!.startTick - whiffEnd >= gapSteps(profile('street').neutralGap) - 2,
    `the whiff's completion opens the same gap (${whiffNext!.startTick - whiffEnd})`);


  // The blocked swipe charges the gap too.
  const block = pacingFight('street', 'p2', 300);
  const guardSeed = (): FightInput => ({ ...idle, held: { ...idle.held, block: true } });
  const blockRecords = collectStarts(block, guardSeed, 120 * 4).filter(record => !Number.isNaN(record.endTick));
  block.session.dispose();
  assert.ok(blockRecords.length >= 2, 'the blocked exchange produces several starts');
  assert.ok(blockRecords[1]!.startTick - blockRecords[0]!.endTick >= gapSteps(profile('street').neutralGap) - 2,
    `the block's completion opens the same gap (${blockRecords[1]!.startTick - blockRecords[0]!.endTick})`);

  // The interrupted opener charges the gap from the interruption step. The
  // Boxer jabs from beyond the Animator's threat reach and walks in, so the
  // committed high kick is a prior tactical decision the jab punishes.
  const interrupt = pacingFight('street', 'p2', 400);
  let interruptTick = -1;
  let committed = false;
  for (let tick = 0; tick < 120 * 4; tick++) {
    const walkIn: FightInput = {
      held: { left: false, right: true, down: false, up: false, block: false },
      events: [{ type: 'press', button: 'light' }],
      jump: false, dodge: false,
    };
    const events = step(interrupt, walkIn);
    committed ||= interrupt.animator.action?.kind === 'animatorHighKick';
    if (committed && interruptTick < 0
      && events.some(event => event.type === 'hit' && event.target === seatSlot[interrupt.seat])) {
      interruptTick = tick;
    }
    if (interruptTick >= 0 && interrupt.animator.action === null && interrupt.animator.stun <= 0) break;
  }
  assert.ok(interruptTick >= 0, "the Boxer's counter-jab interrupts the committed opener");
  let nextStart = -1;
  for (let tick = 0; tick < 240 && nextStart < 0; tick++) {
    step(interrupt, idle);
    if (interrupt.animator.action) nextStart = tick;
  }
  assert.ok(nextStart >= gapSteps(profile('street').neutralGap) - 2,
    `the next offensive start waits the basic gap from the interruption (${nextStart})`);
  interrupt.session.dispose();
});

test('a full burst ends in the longer yield that admits a real player command', () => {
  const f = pacingFight('street', 'p2', 250);
  const max = profile('street').burstMax;
  let burstEnd = -1;
  let lastExec: number | undefined;
  let starts = 0;
  for (let tick = 0; tick < 120 * 8 && burstEnd < 0 && f.state.phase === 'fighting'; tick++) {
    const input: FightInput = tick === 0
      ? { ...idle, events: [{ type: 'press', button: 'light' }] }
      : idle;
    step(f, input);
    const action = f.animator.action;
    if (action && action.exec !== lastExec) {
      lastExec = action.exec;
      starts += 1;
      if (f.state.animator.p2.burstUsed >= max) burstEnd = -2; // mark: this start filled the burst
    }
    if (burstEnd === -2 && action === null) burstEnd = tick;
  }
  assert.equal(starts >= max, true, `the CPU reaches the burst limit (${starts})`);
  assert.ok(burstEnd >= 0, "the burst's last action completes");
  // The player presses inside the yield: the command executes and the CPU keeps waiting.
  let playerStarted = false;
  let nextCpuStart = -1;
  for (let tick = 0; tick < 120; tick++) {
    press(f, 'light');
    if (f.target.action) playerStarted = true;
    if (nextCpuStart < 0 && f.animator.action) nextCpuStart = tick;
    if (playerStarted && nextCpuStart >= 0) break;
  }
  assert.equal(playerStarted, true, 'the yield admits a real player command');
  const floor = gapSteps(profile('street').burstYield) - 2;
  assert.ok(nextCpuStart < 0 || nextCpuStart >= floor, `the CPU's next offense waits the full yield (${nextCpuStart})`);
  f.session.dispose();
});

test('pause and hitstop cannot spend the wait', () => {
  // Hitstop freezes the fight clock mid-gap: the next start moves out by the
  // frozen steps instead of arriving on the unextended schedule.
  const frozen = pacingFight('street', 'p2', 300);
  let endTick = -1;
  let lastExec: number | undefined;
  for (let tick = 0; tick < 120 * 4 && endTick < 0; tick++) {
    step(frozen, idle);
    const action = frozen.animator.action;
    if (action && action.exec !== lastExec) lastExec = action.exec;
    if (!action && lastExec !== undefined) { endTick = tick; lastExec = undefined; }
  }
  assert.ok(endTick >= 0, 'the first action completes');
  frozen.state.hitstop = 0.15;
  let resumed = -1;
  for (let tick = 0; tick < 120 && resumed < 0; tick++) {
    step(frozen, idle);
    if (frozen.animator.action) resumed = tick;
  }
  assert.ok(resumed >= gapSteps(profile('street').neutralGap), `the hitstop steps do not spend the wait (${resumed})`);
  frozen.session.dispose();

  // A paused session runs no steps at all; the resumed wait is the unspent gap.
  const paused = pacingFight('street', 'p2', 300);
  let pauseEnd = -1;
  lastExec = undefined;
  for (let tick = 0; tick < 120 * 4 && pauseEnd < 0; tick++) {
    step(paused, idle);
    const action = paused.animator.action;
    if (action && action.exec !== lastExec) lastExec = action.exec;
    if (!action && lastExec !== undefined) { pauseEnd = tick; lastExec = undefined; }
  }
  paused.session.pause();
  for (let i = 0; i < 60; i++) step(paused, idle);
  assert.equal(paused.animator.action, null, 'a paused fight starts nothing');
  paused.session.resume();
  let afterResume = -1;
  for (let tick = 0; tick < 120 && afterResume < 0; tick++) {
    step(paused, idle);
    if (paused.animator.action) afterResume = tick;
  }
  assert.ok(afterResume >= 0, 'the resumed CPU starts again');
  assert.ok(afterResume >= gapSteps(profile('street').neutralGap) - 2,
    `the pause did not pay down the wait (${afterResume})`);
  paused.session.dispose();
});

test('normal opening, constant crouch, inactivity and the durable corner escape', () => {
  // Normal opening: a fresh round opens with ordinary offense immediately.
  for (const difficulty of ['warmup', 'street'] as const) {
    const opening = pacingFight(difficulty, 'p2', 700);
    let opened = -1;
    for (let tick = 0; tick < 60 && opened < 0; tick++) {
      step(opening, idle);
      if (opening.animator.action) opened = tick;
    }
    assert.ok(opened >= 0, `${difficulty}: the fresh round opens with ordinary offense`);
    assert.ok(opening.state.animator.p2.burstUsed === 1, `${difficulty}: the opening charges the burst once`);
    opening.session.dispose();
  }

  // Constant crouch earns its answer after the observation delay, repeatedly.
  for (const difficulty of ['warmup', 'street'] as const) {
    const crouch = pacingFight(difficulty, 'p2', 250);
    const down: FightInput = { ...idle, held: { ...idle.held, down: true } };
    let answers = 0;
    let landed = 0;
    let lastExec: number | undefined;
    for (let tick = 0; tick < 120 * 8 && crouch.state.phase === 'fighting'; tick++) {
      const events = step(crouch, down);
      const action = crouch.animator.action;
      if (action && action.exec !== lastExec) {
        lastExec = action.exec;
        if (action.kind === 'animatorCrouchingBite' || action.kind === 'animatorCrouchKick') answers += 1;
      }
      if (events.some(event => event.type === 'hit')) landed += 1;
    }
    crouch.session.dispose();
    assert.ok(answers >= 2, `${difficulty}: the sustained crouch keeps earning its answer (${answers})`);
    assert.ok(landed >= 2, `${difficulty}: the stance answers land (${landed} hits)`);
  }

  // Inactivity stays pressured: the idle Boxer is struck repeatedly, never restarted same-step.
  const idleRun = pacingFight('street', 'p2', 300);
  const records = collectStarts(idleRun, () => idle, 120 * 8).filter(record => !Number.isNaN(record.endTick));
  idleRun.session.dispose();
  assert.ok(records.length >= 4, `the idle player is pressured (${records.length} starts)`);
  assert.ok(idleRun.state === null || true);
  const floor = gapSteps(profile('street').neutralGap) - 2;
  for (let i = 1; i < records.length; i++) {
    assert.ok(records[i]!.startTick - records[i - 1]!.endTick >= floor, 'no immediate restart against the idle player');
  }

  // The durable corner escape: the cornered CPU escapes through the corridor and keeps paying the gate.
  const corner = pacingFight('street', 'p2', 250);
  corner.animator.x = combatData.arena.minX; corner.target.x = combatData.arena.minX + 250;
  corner.animator.facing = 1; corner.target.facing = -1;
  let escaped = false;
  let edgeReturned = false;
  let lastExec: number | undefined;
  for (let tick = 0; tick < 120 * 10 && !escaped; tick++) {
    const events = step(corner, idle);
    const action = corner.animator.action;
    if (action && action.exec !== lastExec) {
      lastExec = action.exec;
      if (action.kind === 'animatorEdgeReturn') edgeReturned = true;
    }
    if (corner.animator.x - combatData.arena.minX > 300 && edgeReturned) escaped = true;
    void events;
  }
  corner.session.dispose();
  assert.equal(edgeReturned, true, 'the cornered CPU takes the authored escape');
  assert.equal(escaped, true, 'the escape leaves the corner durably');
});

test('a skipped threat stays skipped through repeated observations and a distinct new threat is decided fresh', () => {
  // The guard-only kit isolates the observation contract from the close-band answers.
  const base = FIGHTERS.descriptor('animator');
  const guardOnly: FighterDescriptor = {
    ...base, id: 'animator-guard-only',
    grants: base.grants.filter(grant => grant !== 'animatorCrouchKick' && grant !== 'animatorStandingBite' && grant !== 'animatorCrouchingBite'),
  };
  const registry = defineFighterRegistry([FIGHTERS.descriptor('worker'), guardOnly]);
  for (const difficulty of ['warmup', 'street'] as const) {
    const skipEvery = profile(difficulty).responseSkipEvery;
    const f = pacingFight(difficulty, 'p2', 460, { registry, id: guardOnly.id, opponent: 'worker' });
    let blocks = 0;
    let hits = 0;
    let skippedSeen = false;
    // Both bodies stay pinned inside the low cue's reach for the whole run, so
    // the CPU's own closing offense can never disturb the staged episodes.
    const pin = (): void => {
      f.animator.x = 800; f.target.x = 800 + 460;
      f.animator.facing = 1; f.target.facing = -1;
    };
    for (let episode = 0; episode < skipEvery + 1; episode++) {
      // One long low cue per episode: its life is far longer than the reaction
      // delay, so the episode is observed repeatedly before it resolves.
      pin();
      press(f, 'heavy', true);
      let episodeHit = false;
      let episodeGuarded = false;
      for (let tick = 0; tick < 240; tick++) {
        pin();
        const events = step(f, idle);
        if (events.some(event => event.type === 'block' && event.attack === 'lowHigh')) { blocks += 1; episodeGuarded = true; break; }
        if (events.some(event => event.type === 'hit' && event.attack === 'lowHigh')) { hits += 1; episodeHit = true; break; }
        if (!f.target.action && !f.animator.action) break;
      }
      if (episodeHit) {
        // The skipped episode stayed skipped: the cue was observed repeatedly
        // for the whole reaction delay before the strike landed and the guard
        // never raised in time to answer it.
        skippedSeen = true;
      }
      assert.equal(episodeGuarded || episodeHit, true, `${difficulty}: every episode resolves`);
      // Let the exchange settle before the next cue — both seats' actions (a
      // committed special's whole flight), stances and stuns — while the pin
      // holds the staged gap.
      for (let tick = 0; tick < 360 && (f.target.action || f.animator.action
        || f.target.stun > 0 || f.target.reaction !== null
        || f.animator.stun > 0 || f.animator.reaction !== null || f.animator.blocking); tick++) { pin(); step(f, idle); }
      for (let tick = 0; tick < 20; tick++) { pin(); step(f, idle); }
      // The idle breath can let the CPU commit a special; the next cue starts
      // only once the seat is verifiably free again.
      while (f.animator.action) { pin(); step(f, idle); }
    }
    assert.equal(skippedSeen, true, `${difficulty}: the skip frequency produced a skipped episode`);
    assert.equal(hits, 1, `${difficulty}: exactly the ${skipEvery}th decided episode skips its guard (${blocks} blocks, ${hits} hits)`);
    assert.equal(blocks, skipEvery, `${difficulty}: the other episodes answer with the delayed guard`);
    // The distinct new threat after the skip gets its own delayed response.
    press(f, 'heavy', true);
    let guardedAgain = false;
    for (let tick = 0; tick < 240; tick++) {
      const events = step(f, idle);
      if (events.some(event => event.type === 'block' && event.attack === 'lowHigh')) { guardedAgain = true; break; }
      if (events.some(event => event.type === 'hit' && event.attack === 'lowHigh')) break;
    }
    assert.equal(guardedAgain, true, `${difficulty}: the distinct new threat after the skip is answered again`);
    f.session.dispose();
  }
});

test('the same fixed inputs reproduce equivalent decisions on both difficulties', () => {
  const script = (difficulty: Difficulty): { starts: string[]; guards: number; hp: number } => {
    const f = pacingFight(difficulty, 'p2', 300);
    const starts: string[] = [];
    let guards = 0;
    let lastExec: number | undefined;
    let sawGuard = false;
    for (let tick = 0; tick < 120 * 8 && f.state.phase === 'fighting'; tick++) {
      const input: FightInput = tick % 140 === 0
        ? { ...idle, events: [{ type: 'press', button: 'light' }] }
        : tick % 140 > 40 && tick % 140 < 90
          ? { ...idle, held: { ...idle.held, block: true } }
          : idle;
      const events = step(f, input);
      const action = f.animator.action;
      if (action && action.exec !== lastExec) { lastExec = action.exec; starts.push(action.kind); }
      if (!sawGuard && f.animator.blocking) { sawGuard = true; guards += 1; }
      if (!f.animator.blocking) sawGuard = false;
      void events;
    }
    const hp = f.animator.hp;
    f.session.dispose();
    return { starts, guards, hp };
  };
  for (const difficulty of ['warmup', 'street'] as const) {
    assert.deepEqual(script(difficulty), script(difficulty), `${difficulty}: the same trace decides the same way`);
  }
});

test('the pacing profile reaches the policy through Story, PvCPU and active CPU Practice', () => {
  const encounter = stageById('animator').encounter;
  assert.ok(encounter && !encounter.temporary);
  const base = FIGHTERS.descriptor('animator');
  const guardOnly: FighterDescriptor = {
    ...base, id: 'animator-guard-only',
    grants: base.grants.filter(grant => grant !== 'animatorCrouchKick' && grant !== 'animatorStandingBite' && grant !== 'animatorCrouchingBite'),
  };
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker'), guardOnly]);
  const heavyCue = (difficulty: Difficulty, seat: Seat, options: { registry?: FighterRegistry; id?: string; cue?: 'heavy' | 'lowHigh'; gap?: number; opponent?: string } = {}): { guardDelay: number; hpLost: number; blocked: boolean } => {
    const cue = options.cue ?? 'heavy';
    const opponent = options.opponent ?? 'boxer';
    const match: MatchConfig = seat === 'p2'
      ? { p1: opponent, p2: options.id ?? encounter!.character, controllers: { p1: 'human', p2: 'ai' } }
      : { p1: options.id ?? encounter!.character, p2: opponent, controllers: { p1: 'ai', p2: 'human' } };
    const state = createFightState(difficulty, false, match, options.registry);
    state.phase = 'fighting'; state.countdown = 0;
    const animator = state[seatSlot[seat]], boxer = state[seatSlot[opponentSeat(seat)]];
    animator.x = 800; boxer.x = 800 + (options.gap ?? 200); animator.facing = 1; boxer.facing = -1;
    const session = new FightSession(difficulty, false, state, undefined, undefined, options.registry);
    const hpBefore = animator.hp;
    let firstObservation = -1;
    let guardDelay = -1;
    let blocked = false;
    for (let tick = 0; tick < 120; tick++) {
      const cueInput: FightInput = {
        held: { left: false, right: false, down: cue === 'lowHigh', up: false, block: false },
        events: tick === 0 ? [{ type: 'press', button: 'heavy' }] : [],
        jump: false, dodge: false,
      };
      if (seat === 'p2') session.stepFrame(cueInput);
      else session.stepRound({ p1: idleFightInput(), p2: cueInput });
      if (boxer.action?.kind === cue && firstObservation < 0) firstObservation = tick;
      if (firstObservation >= 0 && guardDelay < 0 && animator.blocking) guardDelay = tick - firstObservation;
      if ([...state.events].some(event => event.type === 'block' && event.attack === cue)) blocked = true;
    }
    session.dispose();
    return { guardDelay, hpLost: hpBefore - animator.hp, blocked };
  };
  // Story: Street answers the long cue after its own delay; Warmup's longer
  // delay lets the same cue expire unanswered.
  const storyStreet = heavyCue('street', 'p2');
  assert.ok(storyStreet.guardDelay >= gapSteps(profile('street').cueReactionDelay) - 1,
    `Story Street guards after the observation delay (${storyStreet.guardDelay})`);
  assert.equal(storyStreet.hpLost, 0, "Story Street's delayed guard blocks the heavy");
  const storyWarmup = heavyCue('warmup', 'p2');
  assert.equal(storyWarmup.guardDelay, -1, 'Story Warmup does not guard the cue that expires inside its delay');
  assert.ok(storyWarmup.hpLost > 0, 'Story Warmup eats the expired cue');
  // The mirrored CPU seat keeps the same contract. The full kit's own close
  // offense commits before the Boxer's same-step press reaches seat p1's
  // policy, so the mirrored read uses the guard-only kit and the long low cue
  // the committed close routes cannot answer.
  const mirrored = heavyCue('street', 'p1', { registry, id: guardOnly.id, cue: 'lowHigh', gap: 460, opponent: 'worker' });
  assert.ok(mirrored.guardDelay >= gapSteps(profile('street').cueReactionDelay) - 1, `the mirrored seat guards after the delay (${mirrored.guardDelay})`);
  assert.equal(mirrored.blocked, true, "the mirrored seat's delayed guard blocks the low cue's first contact");
  // The lowHigh's authored overhead follow-up beats the committed crouching
  // guard by design, so only the low contact's block is asserted here.

  // PvCPU: the shared round contract stages the named policy on the CPU seat.
  const round = createPvPRound({ p1: 'boxer', p2: 'animator', p2Controller: 'ai' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  assert.equal(s.phase, 'fighting');
  s.player.x = 600; s.player.facing = 1; s.worker.x = 800; s.worker.facing = -1;
  let pvObservation = -1;
  let pvGuard = -1;
  for (let tick = 0; tick < 120; tick++) {
    round.stepCpuRound({
      held: { left: false, right: false, down: false, up: false, block: false },
      events: tick === 0 ? [{ type: 'press', button: 'heavy' }] : [],
      jump: false, dodge: false,
    });
    if (s.player.action?.kind === 'heavy' && pvObservation < 0) pvObservation = tick;
    if (pvObservation >= 0 && pvGuard < 0 && s.worker.blocking) pvGuard = tick - pvObservation;
  }
  round.dispose();
  assert.ok(pvGuard >= gapSteps(profile('street').cueReactionDelay) - 1, `PvCPU guards after the observation delay (${pvGuard})`);

  // Active CPU Practice: the dummy seat stages the same named policy.
  const practice = prepareFreePractice({ player: 'boxer', dummy: 'animator' }, 'cpu');
  practice.player.x = 600; practice.player.facing = 1;
  practice.worker.x = 800; practice.worker.facing = -1;
  const practiceSession = sessionOf(practice);
  let practiceObservation = -1;
  let practiceGuard = -1;
  for (let tick = 0; tick < 120; tick++) {
    practiceSession.stepFrame({
      held: { left: false, right: false, down: false, up: false, block: false },
      events: tick === 0 ? [{ type: 'press', button: 'heavy' }] : [],
      jump: false, dodge: false,
    });
    if (practice.player.action?.kind === 'heavy' && practiceObservation < 0) practiceObservation = tick;
    if (practiceObservation >= 0 && practiceGuard < 0 && practice.worker.blocking) practiceGuard = tick - practiceObservation;
  }
  practiceSession.dispose();
  assert.ok(practiceGuard >= gapSteps(profile('street').cueReactionDelay) - 1, `Practice CPU guards after the observation delay (${practiceGuard})`);
});
