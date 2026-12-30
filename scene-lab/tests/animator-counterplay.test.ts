import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANIMATOR_ROUTES } from '../src/fight/animator-brain.ts';
import { animatorAttackFamily, offenseOutcomeMultiplier } from '../src/fight/animator-offense.ts';
import { combatData, type Attack } from '../src/fight/combat-data.ts';
import { idleFightInput, fightInput, type FightInput } from '../src/fight/control-input.ts';
import { difficultyProfiles, type Difficulty } from '../src/fight/difficulty.ts';
import { defineFighterRegistry, FIGHTERS, type FighterRegistry } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { defenderFree } from '../src/fight/sequence.ts';
import { copyTraining } from '../src/fight/model.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, opponentSeat, seatSlot } from '../src/fight/state.ts';
import type { Fight, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';
import { stageById } from '../src/game/route.ts';

const opening = 'animatorHighKick';
const openingKinds = ANIMATOR_ROUTES.flatMap(route =>
  route.start === 'melee' && route.role === 'opening' ? route.abilities : []);
const closeKinds = ANIMATOR_ROUTES.flatMap(route =>
  route.start === 'melee' && route.role === 'close' ? route.abilities : []);
const swipes = new Set<Attack>(['animatorLightLeft', 'animatorLightRight']);
const idle = idleFightInput();
const down = fightInput({ held: { ...idle.held, down: true } });
const guard = fightInput({ held: { ...idle.held, block: true } });
const pounceReach = moves.animatorClawPounce.range + moves.animatorClawPounce.pounce!.distance;

interface Scenario {
  difficulty: Difficulty;
  cpu: Seat;
  edge?: 'left' | 'right';
  gap?: number;
  registry?: FighterRegistry;
  /** The documented seed of the weighted offensive decision (#931); unset keeps the deterministic zero default. */
  seed?: number;
}

interface Execution {
  kind: Attack;
  gap: number;
  tick: number;
}

interface Impact {
  kind?: Attack;
  previous?: Attack;
  type: 'hit' | 'block' | 'break';
  controlTime: number;
}

function runExchange(
  scenario: Scenario,
  input: (tick: number, starts: readonly Execution[], state: Fight) => FightInput = () => idle,
) {
  const { difficulty, cpu, edge, gap, registry = FIGHTERS, seed } = scenario;
  const human = opponentSeat(cpu);
  const encounter = stageById('animator').encounter;
  assert.ok(encounter && !encounter.temporary);
  const match: MatchConfig = cpu === 'p2'
    ? { p1: 'boxer', p2: encounter.character, controllers: { p1: 'human', p2: 'ai' } }
    : { p1: encounter.character, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } };
  const state = createFightState(difficulty, false, match, registry);
  state.phase = 'fighting';
  state.countdown = 0;
  // The weighted offensive decision draws from the per-seat seed (#931): a
  // documented seed replays its own opening; the default stays deterministic.
  if (seed !== undefined) {
    state.animator[cpu].seed = seed;
    state.animator[cpu].rngState = seed;
  }
  const attacker = state[seatSlot[cpu]], defender = state[seatSlot[human]];
  if (edge || gap !== undefined) {
    const toward = edge ? (edge === 'right' ? 1 : -1) : attacker.facing;
    const separation = gap ?? 425;
    const { minX, maxX } = combatData.arena;
    defender.x = edge ? (edge === 'right' ? maxX : minX) : (minX + maxX + toward * separation) / 2;
    attacker.x = defender.x - toward * separation;
    attacker.facing = toward;
    defender.facing = toward === 1 ? -1 : 1;
  }

  const session = new FightSession(difficulty, false, state, undefined, undefined, registry);
  const starts: Execution[] = [], impacts: Impact[] = [];
  const outcomes: string[] = [];
  let execution: number | undefined, freeSince: number | null = null;
  let previous: Impact | undefined;
  let pendingResult: string | null = null;
  let longestIdle = 0, idleRun = 0, prevX = attacker.x;
  const spawnX = attacker.x;
  let moved = false;
  try {
    // At 120 Hz, ten seconds allow several exchanges without replaying the round.
    for (let tick = 0; tick < 1200 && state.phase === 'fighting'; tick++) {
      const frame = input(tick, starts, state);
      if (cpu === 'p2') session.stepFrame(frame);
      else session.stepRound({ p1: idle, p2: frame });
      const action = attacker.action;
      if (starts.length === 0) moved ||= Math.abs(attacker.x - spawnX) > 50;
      if (action && action.exec !== execution) {
        execution = action.exec;
        pendingResult = null;
        starts.push({ kind: action.kind, gap: Math.abs(attacker.x - defender.x), tick });
      }
      if (action?.result && pendingResult === null) pendingResult = action.result;
      if (previous && freeSince === null && defenderFree(state, human) && !defender.action) freeSince = state.time;
      for (const { type, target, attack } of state.events) {
        if ((type === 'hit' || type === 'block') && attack === starts.at(-1)?.kind && pendingResult === null) pendingResult = type;
        if (target !== seatSlot[human] || (type !== 'hit' && type !== 'block' && type !== 'break')) continue;
        previous = {
          kind: attack, previous: previous?.kind, type,
          controlTime: freeSince === null ? 0 : state.time - freeSince,
        };
        impacts.push(previous);
        freeSince = null;
      }
      if (pendingResult !== null && starts.length > 0 && outcomes.length < starts.length) {
        outcomes.push(pendingResult);
        pendingResult = null;
      }
      if (!action && starts.length > 0 && outcomes.length < starts.length) {
        outcomes.push('whiff');
        pendingResult = null;
      }
      // The in-range idle metric (#931): the defender is free, the gap is inside
      // the pounce approach band, and the CPU neither acts nor moves.
      const stepped = Math.abs(attacker.x - prevX) > 1e-9;
      prevX = attacker.x;
      const free = defender.action === null && defender.reaction === null && defender.hp > 0 && defender.stun <= 0;
      if (free && !action && !stepped && Math.abs(attacker.x - defender.x) <= pounceReach && starts.length > 0) {
        idleRun += 1;
        longestIdle = Math.max(longestIdle, idleRun);
      } else idleRun = 0;
    }
    return { starts, impacts, outcomes, healthLost: defender.maxHp - defender.hp, idleMs: Math.round(longestIdle / 1.2), moved };
  } finally {
    session.dispose();
  }
}

function assertOpeningHandoff(trace: readonly Execution[]): void {
  const starts = trace[0]?.kind === 'animatorBrickPocket' ? trace.slice(1) : trace;
  assert.ok(starts.length >= 5, 'observe sustained pressure across several exchanges');
  assert.ok(openingKinds.includes(starts[0].kind), 'the CPU can still open at its extended reach');
  assert.ok(closeKinds.includes(starts[1].kind), 'the next neutral exchange moves in to a close attack');
  assert.ok(starts[1].gap < starts[0].gap - 75, 'the CPU actively closes the gap');
  assert.ok(starts.some(start => start.kind === 'animatorLightLeft'));
  assert.ok(starts.some(start => start.kind === 'animatorLightRight'));
  for (let i = 1; i < starts.length; i++) {
    const previous = starts[i - 1].kind, current = starts[i].kind;
    assert.ok(!(openingKinds.includes(previous) && openingKinds.includes(current)), 'a fresh opening requires a change of exchange');
  }

  const swipeStarts = starts.filter(start => swipes.has(start.kind));
  for (let i = 1; i < swipeStarts.length; i++) {
    assert.notEqual(swipeStarts[i - 1].kind, swipeStarts[i].kind, 'swipe hands alternate even when a bite interrupts them');
  }
}

for (const scenario of [
  { difficulty: 'street', cpu: 'p2' },
  { difficulty: 'warmup', cpu: 'p2' },
  { difficulty: 'street', cpu: 'p2', edge: 'right' },
  { difficulty: 'warmup', cpu: 'p1', edge: 'left' },
] as const) {
  test(`Animator changes range and returns control over sustained ${scenario.difficulty} pressure at ${'edge' in scenario ? scenario.edge : 'spawn'}`, () => {
    const { starts, impacts, healthLost } = runExchange(scenario);
    assertOpeningHandoff(starts);
    assert.ok(impacts.length >= 4 && healthLost > 0, 'the active fallback still lands meaningful pressure');
    const afterOpening = impacts.filter(impact => impact.previous && openingKinds.includes(impact.previous));
    const afterClose = impacts.filter(impact => impact.previous && closeKinds.includes(impact.previous));
    assert.ok(afterOpening.length && afterClose.length, 'observe both response intervals');
    for (const impact of afterOpening) {
      assert.ok(impact.controlTime >= 0.4, `${impact.previous} → ${impact.kind} left ${Math.round(impact.controlTime * 1000)} ms of control`);
    }
    assert.ok(afterClose.every(impact => impact.controlTime >= 0.15), 'fast close pressure also hands control back');
  });
}

/**
 * The documented seed set of the shared weighted offensive decision (#931): the
 * same spawn and the same ordinary idle inputs draw three legitimate opening
 * approaches — the long-range brick setup, the claw pounce advance, and the
 * finite walk-in that closes on foot into the high-kick band. The first tactic,
 * the first three attacks, their start times, outcomes and the longest in-range
 * idle interval are pinned here per difficulty.
 */
const OPENING_SEEDS = { brick: 7, pounce: 1, walkIn: 41 } as const;

const firstTactic = (moved: boolean, kind: string | undefined): 'brick' | 'pounce' | 'walk-in' => {
  if (moved) return 'walk-in';
  if (kind === 'animatorBrickPocket') return 'brick';
  return 'pounce';
};

for (const difficulty of ['street', 'warmup'] as const) {
  test(`the documented seeds draw three legitimate opening approaches at the ${difficulty} spawn`, () => {
    const runs = Object.entries(OPENING_SEEDS).map(([, seed]) => {
      const run = runExchange({ difficulty, cpu: 'p2', seed });
      return { seed, ...run, observed: firstTactic(run.moved, run.starts[0]?.kind) };
    });
    // The three legitimate opening approaches from the design contract (#931):
    // the drawn selection covers all three from the same match setup.
    assert.deepEqual(runs.map(run => run.observed), ['brick', 'pounce', 'walk-in'],
      `the documented seeds open as ${runs.map(run => `${run.seed}:${run.observed}`).join(', ')}`);
    for (const run of runs) {
      const report = `${difficulty} seed ${run.seed}: ${run.observed} | ${run.starts.slice(0, 3).map(start => `${start.kind}@${start.tick}`).join(', ')} | outcomes ${run.outcomes.slice(0, 3).join(', ')} | in-range idle ${run.idleMs}ms`;
      // The opening lands its contact and the pressure stays readable.
      assert.ok(run.starts.length >= 3, `${report}: the opening exchange keeps pressure`);
      assert.ok(run.outcomes.slice(0, 3).every(outcome => outcome === 'hit' || outcome === 'block'),
        `${report}: the first three attacks resolve their contacts`);
      assert.ok(run.healthLost > 0, `${report}: the opening approach reaches the idle Boxer`);
      // No inert waits: the longest in-range idle interval stays inside one
      // player-actionable window on either difficulty.
      assert.ok(run.idleMs < 1200, `${report}: the in-range idle stays bounded`);
      assertOpeningHandoff(run.starts);
    }
    // The first tactic's own route is the pinned opener per seed.
    const bySeed = new Map(runs.map(run => [run.observed, run] as const));
    assert.equal(bySeed.get('brick')!.starts[0]!.kind, 'animatorBrickPocket');
    assert.equal(bySeed.get('pounce')!.starts[0]!.kind, 'animatorClawPounce');
    assert.equal(bySeed.get('walk-in')!.starts[0]!.kind, 'animatorHighKick', 'the walk-in closes into the high-kick band');
    assert.ok(bySeed.get('walk-in')!.starts[0]!.tick > 60, 'the walk-in spends its approach before the first attack');
  });
}

test('the same documented seed replays the same opening on both supported CPU seats', () => {
  for (const seed of [OPENING_SEEDS.brick, OPENING_SEEDS.pounce, OPENING_SEEDS.walkIn]) {
    const p2 = runExchange({ difficulty: 'street', cpu: 'p2', seed });
    const p1 = runExchange({ difficulty: 'street', cpu: 'p1', seed });
    assert.deepEqual(p1.starts.slice(0, 3).map(start => start.kind), p2.starts.slice(0, 3).map(start => start.kind),
      `seed ${seed}: both CPU seats draw the same opening`);
    assert.deepEqual(p1.starts.slice(0, 3).map(start => start.tick), p2.starts.slice(0, 3).map(start => start.tick),
      `seed ${seed}: the drawn openings start on the same fixed steps`);
  }
});

test('repeated identical seeded runs choose the same actions on the same steps', () => {
  const trace = (): { kind: string; tick: number }[] =>
    runExchange({ difficulty: 'street', cpu: 'p2', seed: OPENING_SEEDS.walkIn }).starts.map(({ kind, tick }) => ({ kind, tick }));
  assert.deepEqual(trace(), trace(), 'the same seed and inputs produce the same decisions');
});

test('both training restore paths preserve a pending crouch read and its following exchange', () => {
  for (const checkpoint of [0, 15, 20, 45]) {
    const state = createFightState('street', true, {
      p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'ai' },
    });
    state.phase = 'fighting';
    state.countdown = 0;
    state.training.dummy = 'cpu';
    Object.assign(state.player, { x: 1050, facing: -1 });
    Object.assign(state.worker, { x: 800, facing: 1 });
    const continuous = new FightSession('street', true, state);
    for (let tick = 0; tick < checkpoint; tick++) continuous.stepFrame(down);
    const file = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
    const parsed = parseTrainingSnapshot(file);
    const branches = [copyTraining(state), restoreTrainingSnapshot(parsed), restoreTrainingSnapshot(parsed)];

    const trace = (session: FightSession) => Array.from({ length: 180 }, (_, tick) => {
      session.stepFrame(tick < 80 ? down : idle);
      const view = session.view();
      return {
        attack: view.worker.action?.kind ?? null,
        execution: view.worker.action?.exec ?? null,
        health: view.player.hp,
        wait: view.animator.p2.attackPause,
        budget: view.animator.p2.burstUsed,
      };
    });
    const expected = trace(continuous);
    if (checkpoint === 15) {
      const starts = expected.findIndex(step => step.attack === 'animatorCrouchingBite') + 1;
      assert.equal(starts, 5);
      const invalid = JSON.parse(file);
      invalid.state.animator.p2.crouchEpisode.since = 3600;
      assert.throws(() => parseTrainingSnapshot(JSON.stringify(invalid)), /crouchEpisode/);
      const legacy = JSON.parse(file);
      delete legacy.state.animator.p2.crouchEpisode;
      delete legacy.state.animator.p2.episodeDecisions;
      delete legacy.state.animator.p2.wasActing;
      assert.equal(parseTrainingSnapshot(JSON.stringify(legacy)).state.animator.p2.crouchEpisode, null);
    }
    for (const branch of branches) {
      const session = sessionOf(branch);
      assert.deepEqual(trace(session), expected, `restore at tick ${checkpoint}`);
      session.dispose();
    }
    continuous.dispose();
  }
});

test('a continued snapshot chooses the same actions on the same steps as the uninterrupted fight', () => {
  const staged = (): { state: Fight; session: FightSession } => {
    const encounter = stageById('animator').encounter!;
    const state = createFightState('street', true, { p1: 'boxer', p2: encounter.character, controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    state.phase = 'fighting';
    state.countdown = 0;
    state.training.dummy = 'cpu';
    state.animator.p2.seed = OPENING_SEEDS.walkIn;
    state.animator.p2.rngState = OPENING_SEEDS.walkIn;
    return { state, session: new FightSession('street', true, state, undefined, undefined, FIGHTERS) };
  };
  const record = (session: FightSession, state: Fight, steps: number): { kind: string; tick: number }[] => {
    const found: { kind: string; tick: number }[] = [];
    let live: number | undefined;
    for (let tick = 0; tick < steps && state.phase === 'fighting'; tick++) {
      session.stepFrame(idle);
      const action = state.worker.action;
      if (action && action.exec !== live) { live = action.exec; found.push({ kind: action.kind, tick }); }
      if (!action) live = undefined;
    }
    return found;
  };
  const uninterrupted = staged();
  try {
    for (let tick = 0; tick < 180; tick++) uninterrupted.session.stepFrame(idle);
    const serialized = serializeTrainingSnapshot(uninterrupted.state, { speed: 1 as const, hitboxes: false });
    const restored = restoreTrainingSnapshot(parseTrainingSnapshot(serialized));
    const restoredSession = new FightSession('street', true, restored, undefined, undefined, FIGHTERS);
    try {
      const expected = record(uninterrupted.session, uninterrupted.state, 600);
      assert.ok(expected.length >= 2, 'the continued window covers several exchanges');
      assert.deepEqual(record(restoredSession, restored, 600), expected,
        'the restored moment continues the same draws on the same fixed steps');
      // The selector state rides the moment: the seed, the draw state, the
      // recency families and the committed approach restore exactly.
      assert.deepEqual(restored.animator, uninterrupted.state.animator, 'the moment carries the selector state');
    } finally {
      restoredSession.dispose();
    }
  } finally {
    uninterrupted.session.dispose();
  }
});

test('frozen steps and refused starts spend no draw state', () => {
  // Frozen steps: hitstop advances no fight clock, so the committed walk-in
  // keeps its deadline and the draw state stays untouched.
  const frozen = runExchangeSession({ difficulty: 'street', cpu: 'p2', seed: OPENING_SEEDS.walkIn });
  try {
    const { state } = frozen;
    let approach: string | null = null;
    for (let tick = 0; tick < 400 && approach === null; tick++) {
      frozen.session.stepFrame(idle);
      approach = state.animator.p2.approach?.id ?? null;
    }
    assert.equal(approach, 'walk', 'the walk-in approach is committed before the freeze');
    const rngBefore = state.animator.p2.rngState;
    const untilBefore = state.animator.p2.approach!.until;
    state.hitstop = 0.5;
    for (let tick = 0; tick < 60; tick++) frozen.session.stepFrame(idle);
    state.hitstop = 0;
    assert.equal(state.animator.p2.rngState, rngBefore, 'frozen steps consume no random state');
    assert.equal(state.animator.p2.approach!.until, untilBefore, 'frozen steps spend no approach timeout');
  } finally {
    frozen.session.dispose();
  }

  // Refused starts: the brick's own reuse cooldown refuses through the shared
  // gate, so the only window holds shut and no draw is spent.
  const refused = runExchangeSession({ difficulty: 'street', cpu: 'p2' });
  try {
    const { state } = refused;
    const attacker = state.worker, defender = state.player;
    attacker.x = combatData.arena.minX; defender.x = combatData.arena.minX + 1100;
    attacker.facing = 1; defender.facing = -1;
    state.cooldowns.brickToss.worker = state.time + 2;
    const pin = (): void => {
      attacker.x = combatData.arena.minX; defender.x = combatData.arena.minX + 1100;
      attacker.facing = 1; defender.facing = -1;
    };
    for (let tick = 0; tick < 120; tick++) { pin(); refused.session.stepFrame(idle); }
    assert.equal(attacker.action, null, 'the refused brick request never starts');
    assert.equal(state.animator.p2.burstUsed, 0, 'a rejected request spends no attack budget');
    assert.equal(state.animator.p2.rngState, 0, 'the refused window spends no draw at all');
    state.cooldowns.brickToss.worker = 0;
    let started = false;
    for (let tick = 0; tick < 120 && !started; tick++) {
      pin();
      refused.session.stepFrame(idle);
      started = (attacker.action as Fighter['action'] | null)?.kind === 'animatorBrickPocket';
    }
    assert.equal(started, true, 'the released window starts the brick');
    assert.equal(state.animator.p2.burstUsed, 1, 'one accepted start charges the burst exactly once');
  } finally {
    refused.session.dispose();
  }
});

test('a stance change reroutes the committed walk-in into a legal answer', () => {
  const run = runExchangeSession({ difficulty: 'street', cpu: 'p2', seed: OPENING_SEEDS.walkIn });
  try {
    const { state } = run;
    let committed = false;
    for (let tick = 0; tick < 400 && !committed; tick++) {
      run.session.stepFrame(idle);
      committed = state.animator.p2.approach?.id === 'walk';
    }
    assert.equal(committed, true, 'the walk-in approach is committed');
    // The target crouches mid-approach: the standing premise is gone, so the
    // decision invalidates instead of walking on, and the crouch answer comes
    // through its own decided episode.
    let invalidated = false;
    for (let tick = 0; tick < 120 && !invalidated; tick++) {
      run.session.stepFrame(down);
      invalidated = state.animator.p2.approach === null;
    }
    assert.equal(invalidated, true, 'the stance change ends the committed approach');
    let answered = false;
    for (let tick = 0; tick < 600 && !answered; tick++) {
      run.session.stepFrame(down);
      answered = state.worker.action?.kind === 'animatorCrouchKick' || state.worker.action?.kind === 'animatorCrouchingBite';
    }
    assert.equal(answered, true, 'the rerouted decision answers the crouching target through its own routes');
  } finally {
    run.session.dispose();
  }
});

test('the drawn selection keeps the pacing gate on its exchanges', () => {
  const run = runExchange({ difficulty: 'street', cpu: 'p2', seed: OPENING_SEEDS.pounce });
  assertOpeningHandoff(run.starts);
  assert.ok(run.impacts.length >= 4 && run.healthLost > 0, 'the drawn exchanges land real pressure');
});

test('the cornered escape stays available under the weighted selection', () => {
  const run = runExchangeSession({ difficulty: 'street', cpu: 'p2', seed: OPENING_SEEDS.walkIn });
  try {
    const { state } = run;
    // The cornered staging (#896): the CPU pinned at the wall, the Boxer just
    // beyond the close bands, so the corridor is the authored way out.
    state.worker.x = combatData.arena.minX;
    state.player.x = combatData.arena.minX + 250;
    state.worker.facing = 1;
    state.player.facing = -1;
    let escaped = false;
    for (let tick = 0; tick < 1200 && !escaped; tick++) {
      run.session.stepFrame(idle);
      escaped ||= state.worker.action?.kind === 'animatorEdgeReturn';
    }
    assert.equal(escaped, true, 'the cornered CPU still takes the authored escape');
  } finally {
    run.session.dispose();
  }
});

/** One live session of the spawn scenario, for tests that steer the fight mid-run. */
function runExchangeSession(scenario: Scenario): { state: Fight; session: FightSession } {
  const { difficulty, cpu, registry = FIGHTERS, seed } = scenario;
  const encounter = stageById('animator').encounter;
  assert.ok(encounter && !encounter.temporary);
  const match: MatchConfig = cpu === 'p2'
    ? { p1: 'boxer', p2: encounter.character, controllers: { p1: 'human', p2: 'ai' } }
    : { p1: encounter.character, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } };
  const state = createFightState(difficulty, false, match, registry);
  state.phase = 'fighting';
  state.countdown = 0;
  if (seed !== undefined) {
    state.animator[cpu].seed = seed;
    state.animator[cpu].rngState = seed;
  }
  return { state, session: new FightSession(difficulty, false, state, undefined, undefined, registry) };
}

test('an Air Wheel opening hands off to a close attack on either CPU seat', () => {
  for (const cpu of ['p1', 'p2'] as const) {
    const { starts } = runExchange({ difficulty: 'street', cpu, gap: 500 });
    assert.equal(starts[0]?.kind, 'animatorAirWheel');
    assertOpeningHandoff(starts);
  }
});

test('a standing guard answers the opening and the CPU changes hands even under pushback', () => {
  const { starts, impacts } = runExchange({ difficulty: 'street', cpu: 'p2', gap: 425 }, () => guard);
  assertOpeningHandoff(starts);
  assert.deepEqual([impacts[0]?.kind, impacts[0]?.type], [opening, 'block']);
  assert.ok(impacts.some(impact => impact.type === 'break'), 'uninterrupted guarding remains punishable');
});

test('crouching on the opening cue avoids contact and the CPU still closes after the whiff', () => {
  const { starts, impacts } = runExchange({ difficulty: 'street', cpu: 'p2', gap: 425 }, (tick, trace, state) =>
    trace[0] && tick >= trace[0].tick + 18 && state.worker.action?.kind === opening ? down : idle);
  assertOpeningHandoff(starts);
  assert.equal(impacts[0]?.kind, starts[1].kind, 'the opening whiffs against the delayed crouch');
});

test('the CPU can punish a held crouch and can resume standing exchanges when the player releases it', () => {
  const { starts, impacts } = runExchange({ difficulty: 'street', cpu: 'p2' }, tick => tick < 360 ? down : idle);
  const low = 'animatorCrouchKick';
  assert.ok(starts.filter(start => start.kind === low && start.tick < 360).length >= 2);
  assert.ok(impacts.some(impact => impact.kind === low && impact.type === 'hit'));
  assert.ok(starts.some(start => start.tick >= 360 && start.kind !== low), 'live stance changes without a position reset');
});

test('an incomplete kit keeps its one usable opening instead of waiting for an unavailable follow-up', () => {
  const registry = defineFighterRegistry([
    FIGHTERS.descriptor('boxer'),
    { ...FIGHTERS.descriptor('animator'), grants: ['walk', opening] },
  ]);
  const { starts, impacts } = runExchange({ difficulty: 'street', cpu: 'p2', registry });
  assert.ok(starts.length >= 3 && starts.every(start => start.kind === opening));
  assert.ok(impacts.some(impact => impact.type === 'hit'));
});

/**
 * The adaptive outcome feedback (#932) drives one live session with a scripted
 * defender and records the CPU's committed starts, the settled attempt history
 * and the closest approach. Both supported CPU seats run the same loop; the
 * defender's inputs stay public and the positions and reactions stay live.
 */
function adaptRun(
  scenario: Scenario,
  defenderInput: (tick: number, state: Fight, cpu: Fighter) => FightInput,
  ticks: number,
): {
  state: Fight;
  starts: { kind: Attack; tick: number; gap: number }[];
  firstAdaptive: { tick: number; guards: number; outcomes: Fight['animator'][Seat]['outcomes'] } | null;
  minGapAfterAdaptive: number;
} {
  const { difficulty, cpu, registry = FIGHTERS, seed } = scenario;
  const human = opponentSeat(cpu);
  const encounter = stageById('animator').encounter;
  assert.ok(encounter && !encounter.temporary);
  const match: MatchConfig = cpu === 'p2'
    ? { p1: 'boxer', p2: encounter.character, controllers: { p1: 'human', p2: 'ai' } }
    : { p1: encounter.character, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } };
  const state = createFightState(difficulty, false, match, registry);
  state.phase = 'fighting';
  state.countdown = 0;
  if (seed !== undefined) {
    state.animator[cpu].seed = seed;
    state.animator[cpu].rngState = seed;
  }
  const cpuFighter = state[seatSlot[cpu]], defender = state[seatSlot[human]];
  const session = new FightSession(difficulty, false, state, undefined, undefined, registry);
  const starts: { kind: Attack; tick: number; gap: number }[] = [];
  let live: number | undefined;
  let firstAdaptive: { tick: number; guards: number; outcomes: Fight['animator'][Seat]['outcomes'] } | null = null;
  let minGapAfterAdaptive = Number.POSITIVE_INFINITY;
  const idleFrame = idleFightInput();
  try {
    for (let tick = 0; tick < ticks && state.phase === 'fighting'; tick++) {
      const frame = defenderInput(tick, state, defender);
      if (cpu === 'p2') session.stepFrame(frame);
      else session.stepRound({ p1: idleFrame, p2: frame });
      if (firstAdaptive === null && state.animator[cpu].approach?.adaptive === true) {
        firstAdaptive = {
          tick,
          guards: state.animator[cpu].outcomes.filter(record => record.result === 'guard').length,
          outcomes: state.animator[cpu].outcomes.map(record => ({ ...record })),
        };
      }
      if (firstAdaptive !== null) {
        minGapAfterAdaptive = Math.min(minGapAfterAdaptive, Math.abs(cpuFighter.x - defender.x));
      }
      const action = cpuFighter.action;
      if (action && action.exec !== live) {
        live = action.exec;
        starts.push({ kind: action.kind, tick, gap: Math.round(Math.abs(cpuFighter.x - defender.x)) });
      }
      if (!action) live = undefined;
    }
    return { state, starts, firstAdaptive, minGapAfterAdaptive };
  } finally {
    session.dispose();
  }
}

for (const [difficulty, threshold] of [['warmup', 3], ['street', 2]] as const) {
  test(`sustained comparable guards lower the kick family and the CPU closes into the low bite's band on ${difficulty}`, () => {
    const idle = idleFightInput();
    const crouchGuard = fightInput({ held: { ...idle.held, down: true, block: true } });
    const biteReach = moves.animatorCrouchingBite.range;
    const crouch = fightInput({ held: { ...idle.held, down: true } });
    const run = adaptRun({ difficulty, cpu: 'p2', seed: 1 }, (_tick, _state, defender) =>
      defender.guard > 0 ? crouchGuard : crouch, 1500);
    // The adaptive approach commits exactly when the documented threshold is
    // reached — the history at that commit carries the comparable guarded
    // kicks: the same family, the same commitment setup, one record per
    // guarded kick.
    assert.ok(run.firstAdaptive !== null, `${difficulty} commits the adaptive bite approach`);
    assert.equal(run.firstAdaptive!.guards, threshold, `${difficulty} commits the approach after the ${threshold}th comparable guard`);
    const kickGuards = run.firstAdaptive!.outcomes.filter(record =>
      record.family === 'animatorCrouchKick' && record.setup === 'crouch:mid:open' && record.result === 'guard');
    assert.ok(kickGuards.length >= threshold, `${difficulty} settles at least ${threshold} comparable kick guards`);
    const kicksBefore = run.starts.filter(start => start.kind === 'animatorCrouchKick' && start.tick < run.firstAdaptive!.tick);
    assert.ok(kicksBefore.length >= threshold, `${difficulty} answers the sustained crouch with kicks while the defense is being learned`);
    // The bounded approach actually closes: the CPU reaches inside the low
    // bite's own band, and the in-range alternative really starts there.
    assert.ok(run.minGapAfterAdaptive <= biteReach + 5, `${difficulty} closes to ${Math.round(run.minGapAfterAdaptive)} inside the bite band ${Math.round(biteReach)}`);
    const firstBite = run.starts.find(start => start.kind === 'animatorCrouchingBite');
    assert.ok(firstBite !== undefined, `${difficulty} starts the low bite once it can reach`);
    assert.ok(firstBite!.tick > run.firstAdaptive!.tick, `${difficulty} the bite follows the adaptive approach`);
    assert.ok(firstBite!.gap <= biteReach + 10, `${difficulty} the bite starts inside its own band`);
    // The blocked family's choice share falls: after the adaptation engages,
    // no kick starts again from the original sustained-crouch spacing.
    const kicksAfterFromFar = run.starts.filter(start =>
      start.kind === 'animatorCrouchKick' && run.firstAdaptive !== null && start.tick > run.firstAdaptive.tick && start.gap > 400);
    assert.deepEqual(kicksAfterFromFar, [], `${difficulty} stops re-kicking the guarded far crouch: ${JSON.stringify(run.starts)}`);
  });
}

test('the adaptive approach engages on either supported CPU seat', () => {
  const idle = idleFightInput();
  const crouchGuard = fightInput({ held: { ...idle.held, down: true, block: true } });
  for (const cpu of ['p1', 'p2'] as const) {
    const run = adaptRun({ difficulty: 'street', cpu, seed: 1 }, () => crouchGuard, 1200);
    assert.ok(run.firstAdaptive !== null, `${cpu} commits the adaptive bite approach`);
    const kickGuards = run.firstAdaptive!.outcomes.filter(record =>
      record.family === 'animatorCrouchKick' && record.setup === 'crouch:mid:open' && record.result === 'guard');
    assert.ok(kickGuards.length >= 2, `${cpu} learns from its own seat's comparable kick history`);
    assert.ok(run.starts.some(start => start.kind === 'animatorCrouchingBite'), `${cpu} starts the low bite after closing`);
  }
});

test('a defender who changes spacing returns the penalized family to the draw', () => {
  const idle = idleFightInput();
  const guard = fightInput({ held: { ...idle.held, block: true } });
  const encounter = stageById('animator').encounter;
  assert.ok(encounter && !encounter.temporary);
  const state = createFightState('street', false, { p1: 'boxer', p2: encounter.character, controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting';
  state.countdown = 0;
  state.animator.p2.seed = 1;
  state.animator.p2.rngState = 1;
  const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
  const pin = (gap: number): void => {
    state.player.x = (combatData.arena.minX + combatData.arena.maxX) / 2 + gap / 2;
    state.worker.x = state.player.x - gap;
  };
  // Sustained standing guard inside the swipes' near band: the claw-swipe
  // family settles comparable guards until its draw weight is lowered.
  let nearGuards = 0;
  let nearGuardsAtChange = 0;
  let penalized: number | undefined = undefined;
  let changedAt: number | null = null;
  let reopened: { tick: number; midGuards: number } | null = null;
  let live: number | undefined;
  try {
    for (let tick = 0; tick < 900 && state.phase === 'fighting'; tick++) {
      // The defender changes the spacing condition mid-round: the step out to
      // the band's outer half is a different coarse band, so the settled
      // evidence is no longer comparable.
      if (changedAt === null && nearGuards >= 2 && penalized !== undefined && penalized < 1) {
        changedAt = tick;
        nearGuardsAtChange = nearGuards;
      }
      pin(changedAt === null ? 125 : 250);
      session.stepFrame(guard);
      if (changedAt === null) {
        nearGuards = state.animator.p2.outcomes.filter(record =>
          record.family === 'animatorClawSwipe' && record.setup === 'stand:near:open' && record.result === 'guard').length;
        penalized = offenseOutcomeMultiplier(
          state.animator.p2.outcomes, 'animatorClawSwipe', 'stand:near:open', difficultyProfiles.street.animator.offense.feedback);
      }
      const action = state.worker.action;
      if (action && action.exec !== live) {
        live = action.exec;
        if (changedAt !== null && reopened === null
          && (action.kind === 'animatorLightLeft' || action.kind === 'animatorLightRight')) {
          reopened = {
            tick,
            midGuards: state.animator.p2.outcomes.filter(record =>
              record.family === 'animatorClawSwipe' && record.setup === 'stand:mid:open' && record.result === 'guard').length,
          };
        }
      }
      if (!action) live = undefined;
    }
  } finally {
    session.dispose();
  }
  assert.ok(nearGuardsAtChange >= 2, 'the sustained standing guard settles comparable swipe guards');
  assert.ok(penalized !== undefined && penalized < 1, 'the comparable guards lower the swipe family in its setup');
  assert.ok(changedAt !== null, 'the defender changes the spacing condition');
  assert.ok(reopened !== null, 'the swipes are drawn again in the changed spacing');
  assert.ok(reopened!.midGuards < 2, 'the swipes return before their own new-spacing evidence could explain it');
});
test('a repeated punishable stance still draws a real punish while the adaptive history is populated', () => {
  const idle = idleFightInput();
  const crouchGuard = fightInput({ held: { ...idle.held, down: true, block: true } });
  const crouch = fightInput({ held: { ...idle.held, down: true } });
  // The defender guards the kicks until the adaptation engages, then keeps the
  // same crouch without the guard: the sustained stance is now punishable.
  let released = false;
  const run = adaptRun({ difficulty: 'street', cpu: 'p2', seed: 1 }, tick => {
    if (tick >= 700) released = true;
    return released ? crouch : crouchGuard;
  }, 1500);
  assert.ok(run.firstAdaptive !== null, 'the adaptation engaged under the sustained guard');
  assert.ok(run.state.player.maxHp - run.state.player.hp > 0, 'the repeated punishable stance draws real damage');
});

test('the one legal attack keeps its pressure while comparable guards accumulate', () => {
  const idle = idleFightInput();
  const guard = fightInput({ held: { ...idle.held, block: true } });
  const registry = defineFighterRegistry([
    FIGHTERS.descriptor('boxer'),
    { ...FIGHTERS.descriptor('animator'), grants: ['walk', opening] },
  ]);
  const run = adaptRun({ difficulty: 'street', cpu: 'p2', seed: 1, registry }, (_tick, _state, defender) =>
    defender.guard > 0 ? guard : idle, 1200);
  const guards = run.state.animator.p2.outcomes.filter(record => record.result === 'guard');
  assert.ok(guards.length >= 2, 'the standing guard settles comparable guards');
  const penalized = offenseOutcomeMultiplier(
    run.state.animator.p2.outcomes, opening, 'stand:mid:open', difficultyProfiles.street.animator.offense.feedback);
  assert.ok(penalized !== undefined && penalized < 1, 'the single attack family is penalized in the draw');
  const kicks = run.starts.filter(start => start.kind === opening);
  assert.ok(kicks.length >= guards.length, 'the multiplier never removes the only useful choice from the pressure');
});

test('the brick settles one outcome per execution only after its flight is spent', () => {
  const idle = idleFightInput();
  const guard = fightInput({ held: { ...idle.held, block: true } });
  const crouchGuard = fightInput({ held: { ...idle.held, down: true, block: true } });
  // A reached facing guard after the throw: the projectile's own contact
  // counts for the throw's execution, and no record exists while the flight
  // is still live.
  const guarded = adaptRun({ difficulty: 'street', cpu: 'p2', seed: 7 }, () => guard, 300);
  const flightSeen = guarded.state.brickToss.active.length > 0 || guarded.starts.some(start => start.kind === 'animatorBrickPocket');
  assert.ok(flightSeen, 'the staged range draws the brick throw');
  const brickRecords = guarded.state.animator.p2.outcomes.filter(record => record.family === 'animatorBrickPocket');
  assert.deepEqual(brickRecords.map(record => record.result), ['guard'], 'the projectile guard settles once for the throw');
  assert.equal(brickRecords[0]!.setup, 'stand:far:open', 'the far setup is captured at commitment');
  // The defender steps under the flight: the brick expires uncaught and the
  // attempt settles as a contactless whiff.
  let ducked = false;
  const whiffed = adaptRun({ difficulty: 'street', cpu: 'p2', seed: 7 }, (tick, state) => {
    if (state.brickToss.active.length > 0) ducked = true;
    return ducked ? crouchGuard : idle;
  }, 600);
  assert.ok(ducked, 'the defender ducks under the released brick');
  const whiffs = whiffed.state.animator.p2.outcomes.filter(record =>
    record.family === 'animatorBrickPocket' && record.result === 'whiff');
  assert.ok(whiffs.length >= 1, 'the late expire settles as a whiff');
  // An interrupted thrower loses the window before its release: no comparable
  // evidence exists at all.
  const interrupted = adaptRun({ difficulty: 'street', cpu: 'p2', seed: 7 }, (tick, state, defender) => {
    void defender;
    const thrower = state.worker;
    if (!state.animator.p2.pending.some(entry => entry.thrown) && thrower.action?.kind === 'animatorBrickPocket' && thrower.action.time < 0.15) {
      thrower.stun = 0.4;
    }
    return idle;
  }, 600);
  assert.deepEqual(
    interrupted.state.animator.p2.outcomes.filter(record => record.family === 'animatorBrickPocket'), [],
    'a pre-release interruption supplies no comparable evidence');
});

test('frozen steps and refused starts update no adaptive evidence', () => {
  const frozen = runExchangeSession({ difficulty: 'street', cpu: 'p2', seed: OPENING_SEEDS.walkIn });
  try {
    const { state } = frozen;
    let approach: string | null = null;
    for (let tick = 0; tick < 400 && approach === null; tick++) {
      frozen.session.stepFrame(idle);
      approach = state.animator.p2.approach?.id ?? null;
    }
    assert.equal(approach, 'walk', 'the walk-in approach is committed before the freeze');
    const outcomesBefore = JSON.stringify(state.animator.p2.outcomes);
    const pendingBefore = JSON.stringify(state.animator.p2.pending);
    state.hitstop = 0.5;
    for (let tick = 0; tick < 60; tick++) frozen.session.stepFrame(idle);
    state.hitstop = 0;
    assert.equal(JSON.stringify(state.animator.p2.outcomes), outcomesBefore, 'frozen steps settle no attempt');
    assert.equal(JSON.stringify(state.animator.p2.pending), pendingBefore, 'frozen steps track nothing new');
  } finally {
    frozen.session.dispose();
  }
  const refused = runExchangeSession({ difficulty: 'street', cpu: 'p2' });
  try {
    const { state } = refused;
    const attacker = state.worker, defender = state.player;
    attacker.x = combatData.arena.minX; defender.x = combatData.arena.minX + 1100;
    attacker.facing = 1; defender.facing = -1;
    state.cooldowns.brickToss.worker = state.time + 2;
    const pin = (): void => {
      attacker.x = combatData.arena.minX; defender.x = combatData.arena.minX + 1100;
      attacker.facing = 1; defender.facing = -1;
    };
    for (let tick = 0; tick < 120; tick++) { pin(); refused.session.stepFrame(idle); }
    assert.equal(attacker.action, null, 'the refused brick request never starts');
    assert.deepEqual(state.animator.p2.pending, [], 'a rejected request leaves no unresolved attribution');
    assert.deepEqual(state.animator.p2.outcomes, [], 'a rejected request settles no evidence');
  } finally {
    refused.session.dispose();
  }
});

test('a saved moment carries the adaptive history and replays the same adapted decisions', () => {
  const idle = idleFightInput();
  const crouchGuard = fightInput({ held: { ...idle.held, down: true, block: true } });
  const staged = (): { state: Fight; session: FightSession } => {
    const encounter = stageById('animator').encounter;
    assert.ok(encounter && !encounter.temporary);
    const state = createFightState('street', true, { p1: 'boxer', p2: encounter.character, controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    state.phase = 'fighting';
    state.countdown = 0;
    state.training.dummy = 'cpu';
    state.animator.p2.seed = 1;
    state.animator.p2.rngState = 1;
    state.player.x = (combatData.arena.minX + combatData.arena.maxX) / 2 + 225;
    state.worker.x = state.player.x - 450;
    state.worker.facing = 1;
    state.player.facing = -1;
    return { state, session: new FightSession('street', true, state, undefined, undefined, FIGHTERS) };
  };
  const exchange = (session: FightSession, state: Fight, steps: number): { kind: string; tick: number }[] => {
    const found: { kind: string; tick: number }[] = [];
    let live: number | undefined;
    for (let tick = 0; tick < steps && state.phase === 'fighting'; tick++) {
      session.stepFrame(crouchGuard);
      const action = state.worker.action;
      if (action && action.exec !== live) { live = action.exec; found.push({ kind: action.kind, tick }); }
      if (!action) live = undefined;
    }
    return found;
  };
  const uninterrupted = staged();
  try {
    // Settle comparable guards first, then freeze the moment mid-adaptation.
    exchange(uninterrupted.session, uninterrupted.state, 500);
    assert.ok(uninterrupted.state.animator.p2.outcomes.length > 0, 'the history carries settled attempts before the save');
    const serialized = serializeTrainingSnapshot(uninterrupted.state, { speed: 1 as const, hitboxes: false });
    const restored = restoreTrainingSnapshot(parseTrainingSnapshot(serialized));
    const restoredSession = new FightSession('street', true, restored, undefined, undefined, FIGHTERS);
    try {
      assert.deepEqual(restored.animator.p2.outcomes, uninterrupted.state.animator.p2.outcomes, 'the moment carries the adaptive history');
      assert.deepEqual(restored.animator.p2.pending, uninterrupted.state.animator.p2.pending, 'the moment carries the unresolved attribution');
      const expected = exchange(uninterrupted.session, uninterrupted.state, 700);
      assert.ok(expected.length >= 2, 'the continued window covers several exchanges');
      assert.deepEqual(exchange(restoredSession, restored, 700), expected,
        'the restored moment continues the same adapted decisions on the same fixed steps');
    } finally {
      restoredSession.dispose();
    }
  } finally {
    uninterrupted.session.dispose();
  }
});

test('a multi-contact execution settles exactly one adaptive record', () => {
  // The Air Wheel's two boots resolve against the idle defender: the exchange
  // trace groups every contact event by its execution and the settled history
  // keeps exactly one record per execution, whatever the contact count.
  const run = runExchangeSession({ difficulty: 'street', cpu: 'p2', seed: 5 });
  try {
    const { state, session } = run;
    const defender = state.player, attacker = state.worker;
    defender.x = (combatData.arena.minX + combatData.arena.maxX) / 2 + 250;
    attacker.x = defender.x - 500;
    attacker.facing = 1;
    defender.facing = -1;
    const starts: { exec: number; kind: Attack; contacts: number }[] = [];
    let live: number | undefined;
    let wheel = false;
    for (let tick = 0; tick < 260 && state.phase === 'fighting'; tick++) {
      session.stepFrame(idle);
      const action = attacker.action;
      if (action && action.exec !== live) {
        live = action.exec;
        starts.push({ exec: action.exec ?? 0, kind: action.kind, contacts: 0 });
        if (action.kind === 'animatorAirWheel') wheel = true;
      }
      if (!action) live = undefined;
      const current = starts.at(-1);
      for (const event of state.events) {
        if ((event.type === 'hit' || event.type === 'block') && current !== undefined && event.attack === current.kind) current.contacts += 1;
      }
    }
    assert.ok(wheel, 'the staged band draws the Air Wheel opening');
    assert.ok(starts.length >= 3, 'the trace covers several executions');
    const settled = state.animator.p2.outcomes;
    assert.equal(settled.length, starts.length, 'every started execution settles exactly one record');
    for (const start of starts) {
      const records = settled.filter(record => record.family === animatorAttackFamily(start.kind));
      assert.ok(records.length >= 1, `${start.kind} settles its record`);
    }
  } finally {
    run.session.dispose();
  }
});
