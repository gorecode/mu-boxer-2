import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANIMATOR_ROUTES } from '../src/fight/animator-brain.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { fightInput, idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import { defineFighterRegistry, FIGHTERS, type FighterRegistry } from '../src/fight/fighters.ts';
import type { Attack } from '../src/fight/moves.ts';
import { defenderFree } from '../src/fight/sequence.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState, opponentSeat, seatSlot } from '../src/fight/state.ts';
import type { Fight, MatchConfig, Seat } from '../src/fight/types.ts';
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

interface Scenario {
  difficulty: Difficulty;
  cpu: Seat;
  edge?: 'left' | 'right';
  gap?: number;
  registry?: FighterRegistry;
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
  const { difficulty, cpu, edge, gap, registry = FIGHTERS } = scenario;
  const human = opponentSeat(cpu);
  const encounter = stageById('animator').encounter;
  assert.ok(encounter && !encounter.temporary);
  const match: MatchConfig = cpu === 'p2'
    ? { p1: 'boxer', p2: encounter.character, controllers: { p1: 'human', p2: 'ai' } }
    : { p1: encounter.character, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } };
  const state = createFightState(difficulty, false, match, registry);
  state.phase = 'fighting';
  state.countdown = 0;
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
  let execution: number | undefined, freeSince: number | null = null;
  let previous: Impact | undefined;
  try {
    // At 120 Hz, ten seconds allow several exchanges without replaying the round.
    for (let tick = 0; tick < 1200 && state.phase === 'fighting'; tick++) {
      const frame = input(tick, starts, state);
      if (cpu === 'p2') session.stepFrame(frame);
      else session.stepRound({ p1: idle, p2: frame });
      const action = attacker.action;
      if (action && action.exec !== execution) {
        execution = action.exec;
        starts.push({ kind: action.kind, gap: Math.abs(attacker.x - defender.x), tick });
      }

      if (previous && freeSince === null && defenderFree(state, human) && !defender.action) freeSince = state.time;
      for (const { type, target, attack } of state.events) {
        if (target !== seatSlot[human] || (type !== 'hit' && type !== 'block' && type !== 'break')) continue;
        previous = {
          kind: attack, previous: previous?.kind, type,
          controlTime: freeSince === null ? 0 : state.time - freeSince,
        };
        impacts.push(previous);
        freeSince = null;
      }
    }
    return { starts, impacts, healthLost: defender.maxHp - defender.hp };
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

test('the Story spawn retains its brick-to-pounce approach and closes in after landing', () => {
  const { starts } = runExchange({ difficulty: 'street', cpu: 'p2' });
  assert.deepEqual(starts.slice(0, 2).map(action => action.kind), ['animatorBrickPocket', 'animatorClawPounce']);
  assert.ok(starts.some(start => start.kind === 'animatorStandingBite'), 'the published bite is available in the close exchange');
  assertOpeningHandoff(starts);
});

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
