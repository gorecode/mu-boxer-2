import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_ARENA_ID,
  defineArenaRegistry,
  type ArenaDescriptor,
  type ArenaRegistry,
} from '../src/fight/arenas.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { createFlowState, reduceFlow } from '../src/game/flow.ts';
import { createVersusMatch, reduceVersusMatch, resolveVersusMatchup } from '../src/game/versus-match.ts';
import {
  VERSUS_ROSTER,
  createVersusSelectState,
  reduceVersusSelect,
  versusCharacter,
  type VersusLaunch,
  type VersusSelectEvent,
  type VersusSelectOptions,
  type VersusSelectState,
} from '../src/game/versus-select.ts';
import {
  FIXTURE_ALLEY_ID,
  FIXTURE_YARD_ID,
  fixtureArenaDescriptors,
  fixtureArenas,
} from './arena-fixtures.ts';

const arena = (id: string, controllers: ArenaDescriptor['availability']['versusControllers'] = ['human', 'ai']): ArenaDescriptor => ({
  id,
  name: { key: id },
  image: `art/fight/${id}.webp`,
  thumbnail: `art/fight/${id}-thumb.webp`,
  availability: { modes: ['versus'], ...(controllers ? { versusControllers: controllers } : {}) },
});

const courtyardArena: ArenaDescriptor = {
  id: DEFAULT_ARENA_ID,
  name: { key: DEFAULT_ARENA_ID },
  image: 'art/fight/arena.webp',
  thumbnail: 'art/fight/arena-thumb.webp',
  availability: { modes: ['versus'], versusControllers: ['human', 'ai'] },
};

const options = (catalog: ArenaRegistry, random?: () => number): VersusSelectOptions => ({
  arenas: catalog,
  ...(random ? { random } : {}),
});

function run(
  events: VersusSelectEvent[],
  start: VersusSelectState,
  catalog: ArenaRegistry = fixtureArenas(),
  random?: () => number,
): { state: VersusSelectState; launched: VersusLaunch[] } {
  const launched: VersusLaunch[] = [];
  let state = start;
  for (const event of events) {
    const step = reduceVersusSelect(state, event, undefined, options(catalog, random));
    state = step.state;
    if (step.launched) launched.push(step.launched);
  }
  return { state, launched };
}

const join = (seat: 'p1' | 'p2', token: number, sourceId = `keys-${seat}`) => ({ type: 'join', seat, token, sourceId }) as const;
const confirm = (seat: 'p1' | 'p2', token: number) => ({ type: 'confirm', seat, token }) as const;

function modeStart(mode: 'two' | 'cpu', catalog?: ArenaRegistry, random?: () => number): VersusSelectState {
  return reduceVersusSelect(createVersusSelectState(), { type: 'mode', mode }, undefined, options(catalog ?? fixtureArenas(), random)).state;
}

function twoHumanArena(catalog: ArenaRegistry = fixtureArenas(), random?: () => number): VersusSelectState {
  const state = modeStart('two', catalog, random);
  return run([join('p1', 1), join('p2', 2)], state, catalog, random).state;
}

function cpuArena(catalog: ArenaRegistry = fixtureArenas(), random?: () => number): VersusSelectState {
  const state = run([
    join('p1', 1),
    confirm('p1', 1),
    { type: 'cancel', seat: 'p2', token: 1 },
    { type: 'point', seat: 'p2', token: 1, index: 1 },
    confirm('p2', 1),
  ], modeStart('cpu', catalog, random), catalog, random).state;
  return state;
}

describe('versus arena step (#781)', () => {
  it('two-human picks enter the arena step in catalog order with the legacy courtyard selected when eligible', () => {
    const catalog = defineArenaRegistry([fixtureArenaDescriptors[1]!, courtyardArena, fixtureArenaDescriptors[0]!]);
    const ready = twoHumanArena(catalog);
    const entered = run([confirm('p1', 1), confirm('p2', 2)], ready, catalog);
    assert.equal(entered.launched.length, 0);
    assert.equal(entered.state.launch, null);
    assert.equal(entered.state.phase, 'arena');
    assert.deepEqual(entered.state.arena, {
      options: [FIXTURE_ALLEY_ID, DEFAULT_ARENA_ID, FIXTURE_YARD_ID],
      cursor: 1,
    });
    assert.equal(entered.state.lastConfirmed, 'p2');

    // The last fighter confirm never doubles as arena confirmation.
    const repeated = run([confirm('p2', 2), { type: 'arena-confirm', seat: 'p2', token: 2 }], entered.state, catalog);
    assert.equal(repeated.launched.length, 0);
    assert.equal(repeated.state.launch, null);
    assert.equal(repeated.state.arena?.cursor, 1);

    // Highlight moves wrap around both real entries and the final Random row.
    const moved = run([
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
    ], entered.state, catalog);
    assert.equal(moved.state.arena?.cursor, 3, 'Random is the final row');
    const wrapped = run([{ type: 'arena-move', seat: 'p1', token: 1, delta: 1 }], moved.state, catalog);
    assert.equal(wrapped.state.arena?.cursor, 0);

    // Pointer point delegates to P1; other seats, stale tokens and bad indexes are ignored.
    const pointed = run([
      { type: 'arena-point', seat: 'p2', token: 2, index: 0 },
      { type: 'arena-point', seat: 'p1', token: 99, index: 0 },
      { type: 'arena-point', seat: 'p1', token: 1, index: 99 },
      { type: 'arena-point', seat: 'p1', token: 1, index: 2 },
    ], entered.state, catalog);
    assert.equal(pointed.state.arena?.cursor, 2);
    assert.equal(pointed.state.arena?.options[2], FIXTURE_YARD_ID);

    // Confirm launches the highlighted catalog entry through the shared launch contract.
    const launched = run([
      { type: 'arena-confirm', seat: 'p2', token: 2 },
      { type: 'arena-confirm', seat: 'p1', token: 99 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
    ], pointed.state, catalog);
    assert.deepEqual(launched.launched, [{
      id: 1,
      lineup: { p1: versusCharacter(pointed.state, 'p1'), p2: versusCharacter(pointed.state, 'p2') },
      p1Controller: 'human',
      p2Controller: 'human',
      arena: FIXTURE_YARD_ID,
    }]);
    assert.equal(launched.state.launch?.id, 1);
    assert.equal(launched.state.nextLaunchId, 2);
    assert.equal(launched.state.arena?.cursor, 2, 'the armed launch freezes the chooser');
  });

  it('CPU picks use the catalog entries eligible for the AI controller', () => {
    const catalog = defineArenaRegistry([
      arena('human-yard', ['human']),
      arena('ai-alley', ['ai']),
      arena('ai-office', ['ai']),
      arena('human-office', ['human']),
    ]);
    const entered = run([
      join('p1', 1),
      confirm('p1', 1),
      { type: 'cancel', seat: 'p2', token: 1 },
      { type: 'point', seat: 'p2', token: 1, index: 2 },
      confirm('p2', 1),
    ], modeStart('cpu', catalog), catalog);
    assert.equal(entered.launched.length, 0);
    assert.equal(entered.state.phase, 'arena');
    assert.deepEqual(entered.state.arena, { options: ['ai-alley', 'ai-office'], cursor: 0 });
    assert.equal(entered.state.seats.p2.ready, true);
    assert.equal(entered.state.seats.p2.joined, false);

    const launched = run([
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
    ], entered.state, catalog);
    assert.equal(launched.launched[0]?.p2Controller, 'ai');
    assert.equal(launched.launched[0]?.arena, 'ai-office');
    assert.deepEqual(launched.launched[0]?.lineup, { p1: 'boxer', p2: 'officer' });

    // The two-human mode filters by its own controller and starts on its first entry.
    const two = run([join('p1', 1), join('p2', 2), confirm('p1', 1), confirm('p2', 2)], modeStart('two', catalog), catalog);
    assert.deepEqual(two.state.arena, { options: ['human-yard', 'human-office'], cursor: 0 });
  });

  it('one eligible arena launches after the existing confirmations; zero eligible shows the unavailable step', () => {
    const one = defineArenaRegistry([fixtureArenaDescriptors[0]!]);
    const launchedTwo = run([join('p1', 1), join('p2', 2), confirm('p1', 1), confirm('p2', 2)], modeStart('two', one), one);
    assert.equal(launchedTwo.state.phase, 'select');
    assert.deepEqual(launchedTwo.state.arena, { options: [FIXTURE_YARD_ID], cursor: 0 });
    assert.deepEqual(launchedTwo.launched, [{
      id: 1,
      lineup: { p1: 'boxer', p2: 'boxer' },
      p1Controller: 'human',
      p2Controller: 'human',
      arena: FIXTURE_YARD_ID,
    }]);

    const readyCpu = run([
      join('p1', 3),
      confirm('p1', 3),
    ], modeStart('cpu', one), one);
    assert.equal(readyCpu.launched.length, 0, 'the CPU human confirm cannot launch the one-arena branch');
    assert.equal(readyCpu.state.phase, 'arena');
    const launchedCpu = run([{ type: 'arena-confirm', seat: 'p1', token: 3 }], readyCpu.state, one);
    assert.equal(launchedCpu.launched[0]?.p2Controller, 'ai');
    assert.equal(launchedCpu.launched[0]?.arena, FIXTURE_YARD_ID);

    const mouseOne = run([
      join('p1', 4), join('p2', 5),
      { type: 'commit', seat: 'p1', token: 4, index: 2 },
      { type: 'commit', seat: 'p2', token: 5, index: 3 },
    ], modeStart('two', one), one);
    assert.equal(mouseOne.launched.length, 0, 'a mouse card commit cannot launch the one-arena branch');
    assert.equal(mouseOne.state.phase, 'arena');
    const mouseStart = run([{ type: 'arena-confirm', seat: 'p1', token: 4 }], mouseOne.state, one);
    assert.equal(mouseStart.launched[0]?.arena, FIXTURE_YARD_ID);
    assert.deepEqual(mouseStart.launched[0]?.lineup, { p1: 'officer', p2: 'animator' });

    const noVersus = defineArenaRegistry([{
      ...arena('story-only'),
      availability: { modes: ['story'] },
    }]);
    const empty = run([join('p1', 1), join('p2', 2), confirm('p1', 1), confirm('p2', 2)], modeStart('two', noVersus), noVersus);
    assert.equal(empty.launched.length, 0);
    assert.equal(empty.state.launch, null);
    assert.equal(empty.state.phase, 'arena');
    assert.deepEqual(empty.state.arena, { options: [], cursor: 0 });
    const refused = run([
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
      { type: 'arena-point', seat: 'p1', token: 1, index: 0 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
    ], empty.state, noVersus);
    assert.equal(refused.launched.length, 0);
    assert.equal(refused.state.launch, null);
    assert.deepEqual(refused.state.arena, { options: [], cursor: 0 });
  });

  it('Back reopens the last confirmed human fighter or the CPU opponent pick, preserving devices and picks', () => {
    const ready = twoHumanArena();
    const picked = run([
      { type: 'point', seat: 'p1', token: 1, index: 1 },
      { type: 'point', seat: 'p2', token: 2, index: 2 },
      confirm('p1', 1),
      confirm('p2', 2),
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
    ], ready);
    assert.equal(picked.state.phase, 'arena');
    assert.equal(picked.state.lastConfirmed, 'p2');
    assert.equal(picked.state.arena?.cursor, 1, 'P1 browsed the second arena before Back');
    const backed = run([{ type: 'arena-back' }], picked.state);
    assert.equal(backed.state.phase, 'select');
    assert.deepEqual(backed.state.arena, { options: [FIXTURE_YARD_ID, FIXTURE_ALLEY_ID], cursor: 1 }, 'the highlighted arena survives reopening the last fighter');
    assert.equal(backed.launched.length, 0);
    assert.equal(backed.state.seats.p1.ready, true, 'the other confirmed fighter stays locked');
    assert.equal(backed.state.seats.p2.ready, false, 'the last confirmed human reopens');
    assert.equal(backed.state.seats.p1.joined, true);
    assert.equal(backed.state.seats.p2.joined, true);
    assert.equal(backed.state.seats.p1.token, 1);
    assert.equal(backed.state.seats.p2.token, 2);
    assert.equal(versusCharacter(backed.state, 'p1'), 'worker');
    assert.equal(versusCharacter(backed.state, 'p2'), 'officer');
    const again = run([confirm('p2', 2)], backed.state);
    assert.equal(again.state.phase, 'arena');
    assert.equal(again.state.arena?.cursor, 1);

    // Confirming p1 last makes p1 the reopened human fighter.
    const p1Last = run([
      confirm('p2', 2),
      confirm('p1', 1),
      { type: 'arena-back' },
    ], ready);
    assert.equal(p1Last.state.lastConfirmed, 'p1');
    assert.equal(p1Last.state.seats.p1.ready, false);
    assert.equal(p1Last.state.seats.p2.ready, true);

    const cpu = cpuArena();
    assert.equal(cpu.phase, 'arena');
    const cpuPicked = run([{ type: 'arena-point', seat: 'p1', token: 1, index: 1 }], cpu);
    const cpuBack = run([{ type: 'arena-back' }], cpuPicked.state);
    assert.equal(cpuBack.state.phase, 'select');
    assert.deepEqual(cpuBack.state.arena, { options: [FIXTURE_YARD_ID, FIXTURE_ALLEY_ID], cursor: 1 }, 'the highlighted arena survives reopening the CPU opponent');
    assert.equal(cpuBack.state.cpuPick, true, 'the CPU opponent pick reopens');
    assert.equal(cpuBack.state.seats.p1.ready, true, 'the human fighter stays locked');
    assert.equal(cpuBack.state.seats.p2.ready, false);
    assert.equal(cpuBack.state.seats.p1.token, 1);
    assert.equal(cpuBack.state.seats.p1.joined, true);
    assert.equal(versusCharacter(cpuBack.state, 'p2'), 'worker');
    const cpuAgain = run([confirm('p2', 1)], cpuBack.state);
    assert.equal(cpuAgain.state.phase, 'arena');
    assert.equal(cpuAgain.state.arena?.cursor, 1);
    assert.equal(cpuAgain.launched.length, 0);
    const cancelled = run([
      { type: 'arena-back' },
      { type: 'cancel', seat: 'p2', token: 1 },
    ], cpuAgain.state);
    assert.equal(cancelled.state.phase, 'arena');
    assert.equal(cancelled.state.cpuPick, false);
    assert.equal(versusCharacter(cancelled.state, 'p2'), 'worker');
    const humanBack = run([{ type: 'arena-back' }], cancelled.state);
    assert.equal(humanBack.state.seats.p1.ready, false, 'Back after a cancelled edit reopens the human');
    assert.equal(humanBack.state.cpuPick, false);
  });

  it('a required disconnect returns to seat recovery and invalidates the pending arena confirmation', () => {
    const ready = twoHumanArena();
    const entered = run([confirm('p1', 1), confirm('p2', 2)], ready);
    const lost = run([
      { type: 'arena-point', seat: 'p1', token: 1, index: 1 },
      { type: 'disconnect', seat: 'p2', token: 2 },
    ], entered.state);
    assert.equal(lost.state.phase, 'select');
    assert.deepEqual(lost.state.arena, { options: [FIXTURE_YARD_ID, FIXTURE_ALLEY_ID], cursor: 0 }, 'device loss restores the default highlight');
    assert.equal(lost.state.launch, null);
    assert.equal(lost.state.seats.p2.joined, false);
    assert.equal(lost.state.seats.p2.ready, false);
    assert.equal(lost.state.seats.p1.joined, true);
    assert.equal(lost.state.seats.p1.ready, true);
    assert.equal(lost.launched.length, 0);

    // Events from the stale connection and the surviving token cannot confirm anything.
    const stale = run([
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      { type: 'arena-confirm', seat: 'p2', token: 2 },
      { type: 'arena-point', seat: 'p1', token: 1, index: 0 },
      confirm('p2', 2),
    ], lost.state);
    assert.equal(stale.launched.length, 0);
    assert.equal(stale.state.launch, null);
    assert.equal(stale.state.phase, 'select');

    const rejoined = run([
      join('p2', 3),
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      confirm('p2', 3),
    ], lost.state);
    assert.equal(rejoined.state.phase, 'arena');
    assert.equal(rejoined.launched.length, 0);
    assert.equal(rejoined.state.seats.p2.sourceId, 'keys-p2');
    assert.equal(versusCharacter(rejoined.state, 'p2'), 'boxer');

    // In the CPU visit losing P1 closes the CPU pick as well, and the
    // device-free seat's ready lock drops while its fighter cursor stays (#803).
    const cpu = cpuArena();
    const cpuLost = run([{ type: 'disconnect', seat: 'p1', token: 1 }], cpu);
    assert.equal(cpuLost.state.phase, 'select');
    assert.deepEqual(cpuLost.state.arena, { options: [FIXTURE_YARD_ID, FIXTURE_ALLEY_ID], cursor: 0 });
    assert.equal(cpuLost.state.cpuPick, false);
    assert.equal(cpuLost.state.seats.p1.joined, false);
    assert.equal(cpuLost.state.seats.p2.ready, false, 'the stale CPU ready lock cleared');
    assert.equal(cpuLost.state.seats.p2.joined, false);
    assert.equal(versusCharacter(cpuLost.state, 'p2'), 'worker', 'the CPU fighter cursor is preserved');
    assert.equal(cpuLost.state.launch, null);
    const noPending = run([
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      confirm('p1', 1),
      confirm('p2', 1),
    ], cpuLost.state);
    assert.equal(noPending.launched.length, 0);

    // Reconnecting reopens the CPU pick with the previous fighter highlighted:
    // both picks confirm again before the arena step returns (#803).
    const reclaimed = run([join('p1', 2), confirm('p1', 2)], cpuLost.state);
    assert.equal(reclaimed.state.phase, 'arena');
    assert.equal(reclaimed.state.cpuPick, false);
    assert.equal(reclaimed.state.seats.p1.ready, true);
    assert.equal(reclaimed.state.seats.p2.ready, true);
    assert.equal(versusCharacter(reclaimed.state, 'p2'), 'worker', 'the previous CPU highlight remains');
    assert.equal(reclaimed.state.launch, null);

    const editing = run([{ type: 'cancel', seat: 'p2', token: 2 }], reclaimed.state);
    const moved = run([{ type: 'move', seat: 'p2', token: 2, delta: 1 }], editing.state);
    assert.equal(versusCharacter(moved.state, 'p2'), 'officer', 'directions choose a different opponent');
    const picked = run([confirm('p2', 2)], moved.state);
    assert.equal(picked.state.phase, 'arena');
    assert.equal(picked.state.launch, null, 'no launch before the arena Start');
    assert.deepEqual(picked.state.arena, { options: [FIXTURE_YARD_ID, FIXTURE_ALLEY_ID], cursor: 0 });
    const started = run([{ type: 'arena-confirm', seat: 'p1', token: 2 }], picked.state);
    assert.deepEqual(started.launched, [{
      id: 1,
      lineup: { p1: 'boxer', p2: 'officer' },
      p1Controller: 'human',
      p2Controller: 'ai',
      arena: FIXTURE_YARD_ID,
    }]);
  });

  it('Random resolves one eligible arena once through the injected source and never re-rolls', () => {
    let calls = 0;
    const sequence = [0.75, 0.25];
    const random = (): number => sequence[calls++] ?? 0;
    const catalog = fixtureArenas();
    const ready = twoHumanArena(catalog, random);
    const entered = run([confirm('p1', 1), confirm('p2', 2)], ready, catalog, random);
    const randomIndex = entered.state.arena!.options.length;
    const highlighted = run([
      { type: 'arena-point', seat: 'p2', token: 2, index: randomIndex },
      { type: 'arena-point', seat: 'p1', token: 1, index: 0 },
      { type: 'arena-point', seat: 'p1', token: 1, index: randomIndex },
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
      { type: 'arena-move', seat: 'p1', token: 1, delta: -1 },
      { type: 'arena-confirm', seat: 'p2', token: 2 },
      { type: 'arena-confirm', seat: 'p1', token: 99 },
    ], entered.state, catalog, random);
    assert.equal(highlighted.state.arena?.cursor, randomIndex);
    assert.equal(calls, 0, 'preview, highlight and rejected confirms never roll');

    const launched = run([
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      { type: 'arena-point', seat: 'p1', token: 1, index: 0 },
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
    ], highlighted.state, catalog, random);
    assert.equal(calls, 1, 'one confirm consumes one random value');
    assert.deepEqual(launched.launched.map(entry => entry.arena), [FIXTURE_ALLEY_ID]);
    assert.equal(launched.launched[0]?.id, 1);
    assert.equal(launched.state.launch?.arena, FIXTURE_ALLEY_ID);

    // A fresh visit uses the next controlled value; an out-of-range value clamps safely.
    const second = twoHumanArena(catalog, random);
    const secondRandom = run([
      confirm('p1', 1), confirm('p2', 2),
      { type: 'arena-point', seat: 'p1', token: 1, index: randomIndex },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
    ], second, catalog, random);
    assert.equal(calls, 2);
    assert.equal(secondRandom.launched[0]?.arena, FIXTURE_YARD_ID);
    const clamped = run([
      confirm('p1', 1), confirm('p2', 2),
      { type: 'arena-point', seat: 'p1', token: 1, index: randomIndex },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
    ], twoHumanArena(catalog, () => 1), catalog, () => 1);
    assert.equal(clamped.launched[0]?.arena, FIXTURE_ALLEY_ID);
  });

  it('the flow keeps the resolved ID through retry, rematch and allows another arena on a new selection', () => {
    const catalog = fixtureArenas();
    const select = reduceFlow(createFlowState(), { type: 'open-versus' }, catalog);
    const launched = reduceFlow(select, {
      type: 'versus-launch', lineup: { p1: 'boxer', p2: 'worker' }, p2Controller: 'ai', arena: FIXTURE_ALLEY_ID,
    }, catalog);
    assert.equal(launched.screen.kind, 'versus');
    if (launched.screen.kind !== 'versus') return;
    assert.equal(launched.screen.arena, FIXTURE_ALLEY_ID);
    const failed = reduceFlow(launched, { type: 'versus-error', token: launched.screen.token }, catalog);
    const retried = reduceFlow(failed, { type: 'versus-retry' }, catalog);
    assert.equal(retried.screen.kind, 'versus');
    if (retried.screen.kind !== 'versus') return;
    assert.equal(retried.screen.arena, FIXTURE_ALLEY_ID);
    assert.notEqual(retried.screen.token, launched.screen.token);

    const changed = reduceFlow(select, {
      type: 'versus-launch', lineup: { p1: 'boxer', p2: 'worker' }, p2Controller: 'ai', arena: FIXTURE_YARD_ID,
    }, catalog);
    assert.equal(changed.screen.kind === 'versus' && changed.screen.arena, FIXTURE_YARD_ID);
    const unknown = reduceFlow(select, {
      type: 'versus-launch', lineup: { p1: 'boxer', p2: 'worker' }, p2Controller: 'ai', arena: 'missing',
    }, catalog);
    assert.equal(unknown.screen.kind, 'versus-select');

    const bind = resolveVersusMatchup({
      lineup: { p1: 'boxer', p2: 'worker' }, p2Controller: 'ai', fighters: FIGHTERS,
      arena: FIXTURE_ALLEY_ID, arenas: catalog,
    });
    let match = createVersusMatch(bind);
    const start = reduceVersusMatch(match, { type: 'start' }, bind);
    match = { ...start.state, phase: 'round', launchId: 1 };
    const first = reduceVersusMatch(match, { type: 'presented', launchId: 1, stage: 'fade', outcome: { winner: 'p1', reason: 'ko' } }, bind);
    match = { ...first.state, phase: 'round', launchId: 2 };
    const second = reduceVersusMatch(match, { type: 'presented', launchId: 2, stage: 'fade', outcome: { winner: 'p1', reason: 'ko' } }, bind);
    assert.equal(second.state.phase, 'result');
    const rematch = reduceVersusMatch(second.state, { type: 'rematch' }, bind);
    assert.equal(rematch.state.arena, FIXTURE_ALLEY_ID);
    assert.equal(rematch.intent?.type === 'launch' && rematch.intent.matchup.arena, FIXTURE_ALLEY_ID);
  });
});

describe('unified fighter and arena selection (#822)', () => {
  it('builds the eligible catalog as soon as the mode answers and lets a joined P1 preview before picks', () => {
    const ordered = defineArenaRegistry([fixtureArenaDescriptors[1]!, courtyardArena, fixtureArenaDescriptors[0]!]);
    const started = modeStart('two', ordered);
    assert.deepEqual(started.arena, { options: [FIXTURE_ALLEY_ID, DEFAULT_ARENA_ID, FIXTURE_YARD_ID], cursor: 1 });
    assert.equal(started.phase, 'select');
    assert.equal(started.seats.p1.ready, false);

    const noDefault = defineArenaRegistry([fixtureArenaDescriptors[1]!, fixtureArenaDescriptors[0]!]);
    assert.deepEqual(modeStart('two', noDefault).arena, { options: [FIXTURE_ALLEY_ID, FIXTURE_YARD_ID], cursor: 0 });
    const cpuEligible = defineArenaRegistry([
      arena('human-only', ['human']),
      courtyardArena,
      arena('ai-only', ['ai']),
    ]);
    assert.deepEqual(modeStart('cpu', cpuEligible).arena, { options: [DEFAULT_ARENA_ID, 'ai-only'], cursor: 0 });

    // Pre-join, stale and foreign tokens cannot select; an arena highlight never readies a seat.
    const pre = run([
      { type: 'arena-point', seat: 'p1', token: 1, index: 0 },
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
    ], started, ordered);
    assert.equal(pre.state.arena?.cursor, 1);
    assert.equal(pre.launched.length, 0);

    const joined = run([
      join('p1', 1),
      { type: 'arena-point', seat: 'p1', token: 1, index: 2 },
    ], started, ordered);
    assert.equal(joined.state.arena?.cursor, 2);
    assert.equal(joined.state.arena?.options[2], FIXTURE_YARD_ID);
    assert.equal(joined.state.seats.p1.ready, false, 'selecting an arena does not ready the seat');
    assert.equal(joined.state.phase, 'select');
    assert.equal(joined.launched.length, 0);

    const refused = run([
      join('p2', 2),
      { type: 'arena-point', seat: 'p2', token: 2, index: 0 },
      { type: 'arena-point', seat: 'p1', token: 9, index: 0 },
      { type: 'arena-move', seat: 'p1', token: 1, delta: -1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
    ], joined.state, ordered);
    assert.equal(refused.state.arena?.cursor, 2);
    assert.equal(refused.launched.length, 0);

    const moved = run([{ type: 'move', seat: 'p1', token: 1, delta: 1 }], refused.state, ordered);
    assert.equal(moved.state.seats.p1.index, 1);
    assert.equal(moved.state.seats.p1.ready, false);
  });

  it('keeps two-human picks independent, lets P1 browse during a live P2 pick, and never starts on the last confirm', () => {
    const catalog = fixtureArenas();
    const base = twoHumanArena(catalog);
    const mirror = run([
      { type: 'point', seat: 'p2', token: 2, index: 0 },
      { type: 'point', seat: 'p1', token: 1, index: 0 },
      confirm('p1', 1),
    ], base, catalog);
    assert.equal(versusCharacter(mirror.state, 'p1'), versusCharacter(mirror.state, 'p2'));
    assert.equal(mirror.state.seats.p1.ready, true);
    assert.equal(mirror.state.seats.p2.ready, false);

    const browsing = run([
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
      { type: 'move', seat: 'p2', token: 2, delta: 1 },
      { type: 'point', seat: 'p1', token: 1, index: 2 },
      confirm('p2', 2),
    ], mirror.state, catalog);
    assert.equal(browsing.state.arena?.cursor, 1, 'P1 browses arenas while P2 is still picking');
    assert.equal(browsing.state.seats.p2.index, 1, 'P2 keeps navigating the roster');
    assert.equal(browsing.state.seats.p1.index, 0, 'a locked P1 fighter ignores pointer picks');
    assert.equal(browsing.state.phase, 'arena');
    assert.equal(browsing.launched.length, 0, 'the last fighter confirm never starts');

    const held = run([
      confirm('p2', 2),
      confirm('p2', 2),
      { type: 'arena-move', seat: 'p2', token: 2, delta: 1 },
      { type: 'arena-point', seat: 'p2', token: 2, index: 0 },
      { type: 'arena-confirm', seat: 'p2', token: 2 },
      { type: 'arena-confirm', seat: 'p1', token: 99 },
    ], browsing.state, catalog);
    assert.equal(held.launched.length, 0);
    assert.equal(held.state.arena?.cursor, 1);
    assert.equal(held.state.launch, null);

    const started = run([
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
      { type: 'move', seat: 'p2', token: 2, delta: 1 },
    ], held.state, catalog);
    assert.deepEqual(started.launched, [{
      id: 1,
      lineup: { p1: VERSUS_ROSTER[0], p2: VERSUS_ROSTER[1] },
      p1Controller: 'human',
      p2Controller: 'human',
      arena: FIXTURE_ALLEY_ID,
    }]);
    assert.equal(started.launched[0]?.arena, started.state.arena?.options[1]);
    assert.equal(started.state.launch?.id, 1);
    assert.equal(started.state.nextLaunchId, 2);

    // Reopening a specific fighter keeps the other valid pick and highlighted arena.
    const unlocked = run([{ type: 'cancel', seat: 'p1', token: 1 }], browsing.state, catalog);
    assert.equal(unlocked.state.seats.p1.ready, false);
    assert.equal(unlocked.state.seats.p2.ready, true);
    assert.equal(unlocked.state.arena?.cursor, 1);
    assert.equal(unlocked.launched.length, 0);

    const edited = run([
      { type: 'move', seat: 'p2', token: 2, delta: 1 },
      { type: 'move', seat: 'p1', token: 1, delta: 1 },
      { type: 'arena-point', seat: 'p1', token: 1, index: 0 },
    ], unlocked.state, catalog);
    assert.equal(edited.state.seats.p2.index, 1, 'the other locked pick stays locked');
    assert.equal(edited.state.seats.p1.index, 1);
    assert.equal(edited.state.seats.p1.ready, false);
    assert.equal(edited.state.arena?.cursor, 0, 'on-screen selection works before the reopened pick confirms');

    const reconfirmed = run([confirm('p1', 1)], edited.state, catalog);
    assert.equal(reconfirmed.state.phase, 'arena');
    assert.equal(reconfirmed.state.arena?.cursor, 0);
    assert.equal(reconfirmed.launched.length, 0);
    const relaunched = run([{ type: 'arena-confirm', seat: 'p1', token: 1 }], reconfirmed.state, catalog);
    assert.equal(relaunched.launched[0]?.arena, FIXTURE_YARD_ID);
    assert.deepEqual(relaunched.launched[0]?.lineup, {
      p1: VERSUS_ROSTER[1],
      p2: VERSUS_ROSTER[1],
    });
  });

  it('CPU control serves the outstanding pick first, rejects wrong/stale tokens, and recovers after reconnect', () => {
    const catalog = fixtureArenas();
    const started = modeStart('cpu', catalog);
    assert.deepEqual(started.arena, { options: [FIXTURE_YARD_ID, FIXTURE_ALLEY_ID], cursor: 0 });

    const early = run([
      join('p2', 9),
      { type: 'arena-point', seat: 'p1', token: 1, index: 1 },
    ], started, catalog);
    assert.equal(early.state.seats.p2.joined, false, 'the CPU seat takes no device');
    assert.equal(early.state.arena?.cursor, 0);

    const joined = run([
      join('p1', 1),
      { type: 'arena-point', seat: 'p1', token: 1, index: 1 },
      { type: 'arena-move', seat: 'p1', token: 1, delta: -1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
    ], started, catalog);
    assert.equal(joined.state.arena?.cursor, 1, 'P1 pointer preview works before the own pick confirms');
    assert.equal(joined.state.seats.p1.ready, false);
    assert.equal(joined.launched.length, 0);

    const own = run([confirm('p1', 1)], joined.state, catalog);
    assert.equal(own.state.cpuPick, false);
    assert.equal(own.state.phase, 'arena');
    assert.equal(own.state.seats.p2.ready, true);

    const editing = run([{ type: 'cancel', seat: 'p2', token: 1 }], own.state, catalog);
    const duringPick = run([
      { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      { type: 'move', seat: 'p2', token: 2, delta: -1 },
      { type: 'move', seat: 'p2', token: 99, delta: -1 },
      { type: 'point', seat: 'p1', token: 1, index: 2 },
      { type: 'move', seat: 'p2', token: 1, delta: 1 },
    ], editing.state, catalog);
    assert.equal(duringPick.state.arena?.cursor, 1, 'arena navigation waits for the CPU edit');
    assert.equal(duringPick.state.seats.p1.index, 0, 'the own fighter stays locked');
    const cpuPick = editing.state.seats.p2.index + 1;
    assert.equal(duringPick.state.seats.p2.index, cpuPick, 'only the human token moves the CPU cursor');
    assert.equal(duringPick.launched.length, 0);

    const cpuReady = run([confirm('p2', 1)], duringPick.state, catalog);
    assert.equal(cpuReady.state.phase, 'arena');
    assert.equal(cpuReady.state.arena?.cursor, 1);
    assert.equal(cpuReady.launched.length, 0);
    assert.equal(versusCharacter(cpuReady.state, 'p2'), VERSUS_ROSTER[cpuPick]);

    const refused = run([
      { type: 'arena-confirm', seat: 'p2', token: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 99 },
      { type: 'arena-point', seat: 'p2', token: 1, index: 0 },
    ], cpuReady.state, catalog);
    assert.equal(refused.launched.length, 0);
    assert.equal(refused.state.arena?.cursor, 1);

    const reopenedCpu = run([{ type: 'cancel', seat: 'p2', token: 1 }], cpuReady.state, catalog);
    assert.equal(reopenedCpu.state.cpuPick, true);
    assert.equal(reopenedCpu.state.seats.p1.ready, true);
    assert.equal(reopenedCpu.state.seats.p2.ready, false);
    assert.equal(reopenedCpu.state.phase, 'select');
    assert.equal(reopenedCpu.state.arena?.cursor, 1);
    const reagree = run([confirm('p2', 1)], reopenedCpu.state, catalog);
    assert.equal(reagree.state.phase, 'arena');
    assert.equal(reagree.launched.length, 0);

    const reopenedHuman = run([{ type: 'cancel', seat: 'p1', token: 1 }], cpuReady.state, catalog);
    assert.equal(reopenedHuman.state.seats.p1.ready, false);
    assert.equal(reopenedHuman.state.seats.p2.ready, true, 'the other valid CPU pick stays');
    assert.equal(reopenedHuman.state.cpuPick, false);
    assert.equal(reopenedHuman.state.arena?.cursor, 1);
    const humanAgain = run([confirm('p1', 1)], reopenedHuman.state, catalog);
    assert.equal(humanAgain.state.phase, 'arena');
    assert.equal(humanAgain.state.arena?.cursor, 1);
    assert.equal(humanAgain.launched.length, 0);

    const launched = run([
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
    ], humanAgain.state, catalog);
    assert.deepEqual(launched.launched, [{
      id: 1,
      lineup: { p1: VERSUS_ROSTER[0], p2: VERSUS_ROSTER[cpuPick] },
      p1Controller: 'human',
      p2Controller: 'ai',
      arena: FIXTURE_ALLEY_ID,
    }]);

    // Device loss on the CPU visit (#803) clears the stale CPU ready lock,
    // preserves its cursor and restores the default arena highlight.
    const lost = run([{ type: 'disconnect', seat: 'p1', token: 1 }], cpuReady.state, catalog);
    assert.equal(lost.state.phase, 'select');
    assert.equal(lost.state.cpuPick, false);
    assert.equal(lost.state.seats.p1.joined, false);
    assert.equal(lost.state.seats.p2.ready, false);
    assert.equal(lost.state.seats.p2.index, cpuPick);
    assert.equal(lost.state.arena?.cursor, 0);

    const stale = run([
      { type: 'arena-point', seat: 'p1', token: 1, index: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      confirm('p1', 1),
      confirm('p2', 1),
    ], lost.state, catalog);
    assert.equal(stale.state.seats.p1.joined, false);
    assert.equal(stale.state.arena?.cursor, 0);
    assert.equal(stale.launched.length, 0);

    const reclaimed = run([join('p1', 2), confirm('p1', 2)], stale.state, catalog);
    assert.equal(reclaimed.state.cpuPick, false);
    assert.equal(reclaimed.state.seats.p1.ready, true);
    assert.equal(reclaimed.state.seats.p2.ready, true);
    assert.equal(versusCharacter(reclaimed.state, 'p2'), VERSUS_ROSTER[cpuPick]);
    assert.equal(reclaimed.state.phase, 'arena');

    const freshCpu = run([
      { type: 'cancel', seat: 'p2', token: 2 },
      { type: 'move', seat: 'p2', token: 2, delta: 1 },
      confirm('p2', 2),
    ], reclaimed.state, catalog);
    assert.equal(freshCpu.state.phase, 'arena');
    assert.equal(freshCpu.state.arena?.cursor, 0);
    assert.equal(freshCpu.launched.length, 0);
    const freshMoved = run([{ type: 'arena-move', seat: 'p1', token: 2, delta: 1 }], freshCpu.state, catalog);
    assert.equal(freshMoved.state.arena?.cursor, 1);
    const freshLaunch = run([{ type: 'arena-confirm', seat: 'p1', token: 2 }], freshMoved.state, catalog);
    assert.equal(freshLaunch.launched[0]?.arena, FIXTURE_ALLEY_ID);
    assert.equal(freshLaunch.launched[0]?.p2Controller, 'ai');
    assert.deepEqual(freshLaunch.launched[0]?.lineup, {
      p1: VERSUS_ROSTER[0],
      p2: VERSUS_ROSTER[cpuPick + 1],
    });
  });

  it('Random preview/highlight never rolls before Start, resolves once, and flows through retry and rematch', () => {
    const catalog = fixtureArenas();
    let calls = 0;
    const random = (): number => {
      calls += 1;
      return 0.75;
    };
    const started = modeStart('two', catalog, random);
    const joined = run([join('p1', 1), join('p2', 2)], started, catalog, random).state;
    const randomIndex = started.arena!.options.length;
    const pre = run([
      { type: 'arena-point', seat: 'p1', token: 1, index: randomIndex },
    ], joined, catalog, random);
    assert.equal(pre.state.arena?.cursor, randomIndex);
    assert.equal(pre.state.phase, 'select');
    assert.equal(calls, 0);

    const ready = run([confirm('p1', 1), confirm('p2', 2)], pre.state, catalog, random);
    assert.equal(ready.state.phase, 'arena');
    assert.equal(ready.state.arena?.cursor, randomIndex);
    assert.equal(calls, 0);

    const reopened = run([{ type: 'cancel', seat: 'p2', token: 2 }], ready.state, catalog, random);
    assert.equal(reopened.state.arena?.cursor, randomIndex, 'reopening keeps the Random highlight');
    assert.equal(reopened.state.phase, 'select');
    assert.equal(calls, 0);
    const again = run([confirm('p2', 2)], reopened.state, catalog, random);
    assert.equal(again.state.arena?.cursor, randomIndex);
    assert.equal(again.state.phase, 'arena');
    assert.equal(calls, 0);

    const launched = run([
      { type: 'arena-confirm', seat: 'p1', token: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
    ], again.state, catalog, random);
    assert.equal(calls, 1, 'one Start consumes one random value');
    assert.equal(launched.launched.length, 1);
    const chosen = launched.launched[0]!;
    assert.equal(chosen.arena, FIXTURE_ALLEY_ID);
    assert.equal(chosen.arena, reopened.state.arena?.options[1]);

    const flow = reduceFlow(createFlowState(), { type: 'open-versus' }, catalog);
    const selected = reduceFlow(flow, {
      type: 'versus-launch', lineup: chosen.lineup, p2Controller: chosen.p2Controller, arena: chosen.arena,
    }, catalog);
    assert.equal(selected.screen.kind === 'versus' && selected.screen.arena, FIXTURE_ALLEY_ID);
    const token = selected.screen.kind === 'versus' ? selected.screen.token : 0;
    const failed = reduceFlow(selected, { type: 'versus-error', token }, catalog);
    const retried = reduceFlow(failed, { type: 'versus-retry' }, catalog);
    assert.equal(retried.screen.kind === 'versus' && retried.screen.arena, FIXTURE_ALLEY_ID);
    assert.equal(calls, 1, 'retry never re-rolls Random');

    const bind = resolveVersusMatchup({
      lineup: chosen.lineup, p2Controller: chosen.p2Controller, fighters: FIGHTERS,
      arena: chosen.arena, arenas: catalog,
    });
    let match = createVersusMatch(bind);
    const start = reduceVersusMatch(match, { type: 'start' }, bind);
    match = { ...start.state, phase: 'round', launchId: 1 };
    const first = reduceVersusMatch(match, { type: 'presented', launchId: 1, stage: 'fade', outcome: { winner: 'p1', reason: 'ko' } }, bind);
    match = { ...first.state, phase: 'round', launchId: 2 };
    const second = reduceVersusMatch(match, { type: 'presented', launchId: 2, stage: 'fade', outcome: { winner: 'p1', reason: 'ko' } }, bind);
    assert.equal(second.state.phase, 'result');
    const rematch = reduceVersusMatch(second.state, { type: 'rematch' }, bind);
    assert.equal(rematch.state.arena, FIXTURE_ALLEY_ID);
    assert.equal(rematch.intent?.type === 'launch' && rematch.intent.matchup.arena, FIXTURE_ALLEY_ID);
    assert.equal(calls, 1, 'rounds and rematch reuse the resolved arena without another roll');
  });
});
