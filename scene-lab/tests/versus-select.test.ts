import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ARENAS, DEFAULT_ARENA_ID, defineArenaRegistry } from '../src/fight/arenas.ts';
import { FIGHTERS, defineFighterRegistry } from '../src/fight/fighters.ts';
import {
  VERSUS_ROSTER,
  createVersusSelectState,
  reduceVersusSelect,
  versusCharacter,
  versusCpuSeatAllows,
  versusCpuSeatRoster,
  versusHumanSeat,
  versusRoster,
  type VersusLaunch,
  type VersusSelectEvent,
  type VersusSelectState,
} from '../src/game/versus-select.ts';
import { LONG_ROSTER_IDS, longRosterRegistry } from './fixtures/long-roster.ts';

/** Legacy single-arena catalog for the pre-content flow tests. */
const courtyardOnly = defineArenaRegistry([ARENAS.descriptor(DEFAULT_ARENA_ID)]);

/** The default runs answer the mode row like the screen does: «Два игрока». */
function twoPlayers(catalog = courtyardOnly): VersusSelectState {
  return reduceVersusSelect(createVersusSelectState(), { type: 'mode', mode: 'two' }, undefined, { arenas: catalog }).state;
}

function run(
  events: VersusSelectEvent[],
  start = twoPlayers(),
  catalog = courtyardOnly,
): { state: VersusSelectState; launched: VersusLaunch[] } {
  const launched: VersusLaunch[] = [];
  let state = start;
  for (const event of events) {
    const step = reduceVersusSelect(state, event, undefined, { arenas: catalog });
    state = step.state;
    if (step.launched) launched.push(step.launched);
  }
  return { state, launched };
}

const join = (seat: 'p1' | 'p2', token: number) => ({ type: 'join', seat, token, sourceId: `pad-${seat}` }) as const;
const confirm = (seat: 'p1' | 'p2', token: number) => ({ type: 'confirm', seat, token }) as const;

describe('versus character select', () => {
  it('derives the public roster from the registry it is given', () => {
    assert.deepEqual([...versusRoster()], [...VERSUS_ROSTER]);
    assert.deepEqual([...VERSUS_ROSTER], ['boxer', 'worker', 'officer', 'animator', 'slider', 'grandma', 'bandit', 'angelika']);
    assert.deepEqual([...versusRoster(longRosterRegistry())], [...LONG_ROSTER_IDS]);

    // A staged declaration stays out of the roster whatever its flags say.
    const staged = defineFighterRegistry([
      FIGHTERS.descriptor('boxer'),
      { ...FIGHTERS.descriptor('worker'), id: 'staged-worker', roster: false, publication: { state: 'staged', issue: 1 } },
    ]);
    assert.deepEqual([...versusRoster(staged)], ['boxer']);
  });

  it('keeps seats independent and allows the same character', () => {
    const { state, launched } = run([
      join('p1', 1),
      join('p2', 2),
      { type: 'move', seat: 'p1', token: 1, delta: 1 },
      { type: 'move', seat: 'p2', token: 1, delta: 1 },
      confirm('p1', 1),
      confirm('p2', 2),
    ]);
    assert.equal(versusCharacter(state, 'p1'), 'worker');
    assert.equal(versusCharacter(state, 'p2'), 'boxer');
    assert.equal(state.seats.p2.index, 0);
    assert.deepEqual(launched, [{
      id: 1,
      lineup: { p1: 'worker', p2: 'boxer' },
      p1Controller: 'human',
      p2Controller: 'human',
      arena: 'courtyard',
    }]);

    const same = run([
      join('p1', 1), join('p2', 2),
      { type: 'point', seat: 'p2', token: 2, index: 0 },
      confirm('p1', 1), confirm('p2', 2),
    ]);
    assert.deepEqual(same.launched[0]?.lineup, { p1: 'boxer', p2: 'boxer' });
    assert.equal(same.launched[0]?.p2Controller, 'human');
  });

  it('does not launch from join, a repeated confirm, or a locked cursor', () => {
    const joined = run([join('p1', 4), join('p1', 4), join('p2', 5)]);
    assert.equal(joined.launched.length, 0);
    assert.equal(joined.state.seats.p1.ready, false);

    const locked = run([
      join('p1', 4), join('p2', 5),
      confirm('p1', 4),
      { type: 'move', seat: 'p1', token: 4, delta: 1 },
      { type: 'point', seat: 'p1', token: 4, index: 1 },
      confirm('p1', 4),
    ]);
    assert.equal(locked.state.seats.p1.ready, true);
    assert.equal(versusCharacter(locked.state, 'p1'), 'boxer');
    assert.equal(locked.launched.length, 0);
    assert.equal(locked.state.seats.p2.ready, false);

    const once = run([confirm('p2', 5), confirm('p2', 5), confirm('p1', 4)], locked.state);
    assert.equal(once.launched.length, 1);
    assert.equal(once.state.launch?.id, 1);
    const again = run([
      confirm('p1', 4), confirm('p2', 5),
      { type: 'move', seat: 'p1', token: 4, delta: 1 },
      { type: 'exit' },
    ], once.state);
    assert.equal(again.launched.length, 0);
    assert.equal(again.state.launch?.id, 1);
    assert.equal(again.state.exited, true);
  });

  it('drops a ready lock on cancel and ignores a stale token after disconnect', () => {
    const ready = run([join('p1', 1), join('p2', 2), confirm('p1', 1)]);
    const unlocked = run([{ type: 'cancel', seat: 'p1', token: 1 }, { type: 'move', seat: 'p1', token: 1, delta: 1 }], ready.state);
    assert.equal(unlocked.state.seats.p1.ready, false);
    assert.equal(versusCharacter(unlocked.state, 'p1'), 'worker');
    assert.equal(unlocked.state.seats.p2.index, 0);
    assert.equal(unlocked.launched.length, 0);

    const left = run([{ type: 'disconnect', seat: 'p1', token: 1 }, confirm('p1', 1), confirm('p2', 2)], unlocked.state);
    assert.equal(left.state.seats.p1.joined, false);
    assert.equal(left.launched.length, 0);

    const back = run([join('p1', 9), confirm('p1', 1), confirm('p1', 9), confirm('p2', 2)], left.state);
    assert.equal(back.state.seats.p1.ready, true);
    assert.equal(back.launched.length, 1);
    assert.equal(back.launched[0]?.lineup.p1, 'worker');
  });

  it('rejects a blank source, freezes after exit, and starts a new launch after reset', () => {
    const blank = run([{ type: 'join', seat: 'p1', token: 1, sourceId: '  ' }, confirm('p1', 1)]);
    assert.equal(blank.state.seats.p1.joined, false);

    const armed = run([join('p1', 1), join('p2', 2), confirm('p1', 1), { type: 'exit' }, confirm('p2', 2)]);
    assert.equal(armed.state.exited, true);
    assert.equal(armed.launched.length, 0);

    const reset = run([
      { type: 'reset' }, { type: 'mode', mode: 'two' }, join('p1', 3), join('p2', 4), confirm('p1', 3), confirm('p2', 4),
    ], armed.state);
    assert.equal(reset.state.exited, false);
    assert.equal(reset.launched.length, 1);
    assert.equal(reset.launched[0]?.id, 1);

    const second = run([
      join('p1', 1), join('p2', 2), confirm('p1', 1), confirm('p2', 2),
      { type: 'reset' }, { type: 'mode', mode: 'two' },
      join('p1', 1), join('p2', 2), confirm('p1', 1), confirm('p2', 2),
    ]);
    assert.deepEqual(second.launched.map(launch => launch.id), [1, 2]);
  });

  it('closes the whole local submode on disconnects: ready locks drop and a fresh join can launch', () => {
    // The select screen plays this sequence for Escape over a joined selection.
    const joined = run([join('p1', 1), join('p2', 2), confirm('p1', 1)]);
    const closed = run([
      { type: 'disconnect', seat: 'p1', token: 1 },
      { type: 'disconnect', seat: 'p2', token: 2 },
    ], joined.state);
    assert.equal(closed.state.seats.p1.joined, false);
    assert.equal(closed.state.seats.p1.ready, false);
    assert.equal(closed.state.seats.p2.joined, false);
    assert.equal(closed.launched.length, 0);

    const stale = run([confirm('p1', 1), confirm('p2', 2)], closed.state);
    assert.equal(stale.launched.length, 0);
    assert.equal(stale.state.seats.p1.joined, false);

    const exit = run([{ type: 'exit' }], closed.state);
    assert.equal(exit.state.exited, true);

    const again = run([join('p1', 7), join('p2', 8), confirm('p1', 7), confirm('p2', 8)], closed.state);
    assert.deepEqual(again.launched.map(launch => launch.id), [1]);
    assert.deepEqual(again.launched[0]?.lineup, { p1: 'boxer', p2: 'boxer' });
  });

  it('locks a mouse commit without launching, including one eligible arena and a repeated commit', () => {
    const first = run([
      join('p1', 1),
      { type: 'commit', seat: 'p1', token: 1, index: 2 },
    ]);
    assert.equal(versusCharacter(first.state, 'p1'), 'officer');
    assert.equal(first.state.seats.p1.ready, true);
    assert.equal(first.state.seats.p2.ready, false);
    assert.equal(first.launched.length, 0);

    const both = run([
      join('p2', 2),
      { type: 'commit', seat: 'p2', token: 2, index: 3 },
      { type: 'commit', seat: 'p2', token: 2, index: 0 },
      confirm('p2', 2),
    ], first.state);
    assert.equal(versusCharacter(both.state, 'p2'), 'animator');
    assert.equal(both.state.seats.p2.ready, true);
    assert.equal(both.launched.length, 0, 'one eligible arena still waits for Start after a mouse commit');
    assert.equal(both.state.phase, 'arena');

    const started = run([{ type: 'arena-confirm', seat: 'p1', token: 1 }], both.state);
    assert.equal(started.launched.length, 1);
    assert.deepEqual(started.launched[0]?.lineup, { p1: 'officer', p2: 'animator' });

    const stale = run([{ type: 'commit', seat: 'p1', token: 9, index: 1 }], first.state);
    assert.equal(versusCharacter(stale.state, 'p1'), 'officer');
    assert.equal(stale.state.seats.p1.ready, true);
  });

  it('accepts the displayed CPU opponent after a human mouse commit and applies one edit click', () => {
    const cpu = reduceVersusSelect(createVersusSelectState(), { type: 'mode', mode: 'cpu' }).state;
    const human = run([
      join('p1', 1),
      { type: 'commit', seat: 'p1', token: 1, index: 2 },
    ], cpu);
    assert.equal(human.state.cpuPick, false);
    assert.equal(human.state.seats.p1.ready, true);
    assert.equal(versusCharacter(human.state, 'p1'), 'officer');
    assert.equal(human.state.seats.p2.ready, true);
    assert.equal(versusCharacter(human.state, 'p2'), 'worker');
    assert.equal(human.launched.length, 0);
    assert.equal(human.state.phase, 'arena');

    const opened = run([{ type: 'cancel', seat: 'p2', token: 1 }], human.state);
    assert.equal(opened.state.cpuPick, true);
    assert.equal(opened.state.seats.p2.ready, false);
    const pointed = run([{ type: 'commit', seat: 'p2', token: 1, index: 3 }], opened.state);
    assert.equal(versusCharacter(pointed.state, 'p2'), 'animator');
    assert.equal(pointed.state.seats.p2.ready, true);
    assert.equal(pointed.state.cpuPick, false);
    assert.equal(pointed.launched.length, 0);
  });

  it('keeps a one-arena CPU pointer setup waiting for Start after the human card click', () => {
    const cpu = reduceVersusSelect(createVersusSelectState(), { type: 'mode', mode: 'cpu' }, undefined, { arenas: courtyardOnly }).state;
    const human = run([
      join('p1', 1),
      { type: 'commit', seat: 'p1', token: 1, index: 0 },
    ], cpu, courtyardOnly);
    assert.equal(human.launched.length, 0);
    assert.equal(human.state.phase, 'arena');
    assert.equal(human.state.seats.p2.ready, true);
    const held = run([{ type: 'confirm', seat: 'p1', token: 1 }], human.state, courtyardOnly);
    assert.equal(held.launched.length, 0);
  });
});

describe('versus mode: two players or CPU', () => {
  it('accepts the default CPU opponent after the human confirm and waits for Start', () => {
    const started = run([
      { type: 'mode', mode: 'cpu' },
      join('p1', 1),
      confirm('p1', 1),
    ], createVersusSelectState());
    assert.equal(started.state.mode, 'cpu');
    assert.equal(started.state.cpuPick, false);
    assert.equal(started.state.seats.p1.ready, true);
    assert.equal(started.state.seats.p2.ready, true);
    assert.equal(started.state.phase, 'arena');
    assert.equal(started.launched.length, 0, 'the human confirm never launches');

    const held = run([confirm('p1', 1), confirm('p2', 1)], started.state);
    assert.equal(held.launched.length, 0);

    const launched = run([{ type: 'arena-confirm', seat: 'p1', token: 1 }], started.state);
    assert.deepEqual(launched.launched, [{
      id: 1,
      lineup: { p1: 'boxer', p2: 'worker' },
      p1Controller: 'human',
      p2Controller: 'ai',
      arena: 'courtyard',
    }]);
    assert.equal(launched.state.launch?.id, 1);

    const stale = run([
      { type: 'commit', seat: 'p2', token: 1, index: 1 },
      { type: 'confirm', seat: 'p2', token: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 9 },
    ], started.state);
    assert.equal(stale.launched.length, 0);
    assert.equal(versusCharacter(stale.state, 'p2'), 'worker');
  });

  it('lets the human pick both fighters; every registered fighter is offered', () => {
    assert.ok(VERSUS_ROSTER.length >= 3, 'the whole registry sits the versus roster');
    assert.ok(VERSUS_ROSTER.includes('officer'), 'the campaign-only fighter is selectable in versus');

    const cpu = run([
      { type: 'mode', mode: 'cpu' },
      join('p1', 1),
      { type: 'move', seat: 'p1', token: 1, delta: 1 },
      { type: 'move', seat: 'p1', token: 1, delta: 1 },
      confirm('p1', 1),
      { type: 'cancel', seat: 'p2', token: 1 },
      { type: 'point', seat: 'p2', token: 1, index: 1 },
      { type: 'confirm', seat: 'p2', token: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
    ], createVersusSelectState());
    assert.deepEqual(cpu.launched[0]?.lineup, { p1: VERSUS_ROSTER[2], p2: 'worker' });
    assert.equal(cpu.launched[0]?.p2Controller, 'ai');

    const two = run([
      { type: 'mode', mode: 'two' },
      join('p1', 1), join('p2', 2),
      { type: 'point', seat: 'p2', token: 2, index: 2 },
      confirm('p1', 1), confirm('p2', 2),
    ], createVersusSelectState());
    assert.deepEqual(two.launched[0]?.lineup, { p1: 'boxer', p2: VERSUS_ROSTER[2] });
    assert.equal(two.launched[0]?.p2Controller, 'human');
  });

  it('rejects the CPU pick before the own fighter confirms and any foreign token', () => {
    const state = reduceVersusSelect(createVersusSelectState(), { type: 'mode', mode: 'cpu' }, undefined, { arenas: courtyardOnly }).state;
    // Stage one: the p2 cursor answers nobody.
    const early = run([
      { type: 'move', seat: 'p2', token: 9, delta: 1 },
      { type: 'confirm', seat: 'p2', token: 9 },
    ], state);
    assert.equal(early.state.seats.p2.index, state.seats.p2.index);
    assert.equal(early.state.seats.p2.ready, false);
    assert.equal(early.launched.length, 0);

    const joined = run([join('p1', 1)], early.state).state;
    const stray = run([{ type: 'confirm', seat: 'p2', token: 7 }], joined);
    assert.equal(stray.state.seats.p2.ready, false);
    assert.equal(stray.launched.length, 0);
    // The device-free seat still takes no join.
    const attempt = reduceVersusSelect(joined, join('p2', 7));
    assert.equal(attempt.state.seats.p2.joined, false);
  });

  it('cancel closes the opponent edit, and the mode switch resets both answers', () => {
    const pick = run([
      { type: 'mode', mode: 'cpu' },
      join('p1', 1),
      { type: 'point', seat: 'p1', token: 1, index: 1 },
      confirm('p1', 1),
      { type: 'cancel', seat: 'p2', token: 1 },
      { type: 'move', seat: 'p2', token: 1, delta: 1 },
    ], createVersusSelectState());
    assert.equal(pick.state.cpuPick, true);
    assert.equal(versusCharacter(pick.state, 'p2'), 'officer');

    const closed = run([{ type: 'cancel', seat: 'p2', token: 1 }], pick.state);
    assert.equal(closed.state.cpuPick, false);
    assert.equal(versusCharacter(closed.state, 'p2'), 'worker', 'closing without a choice keeps the previous opponent');
    assert.equal(closed.state.seats.p1.ready, true);
    assert.equal(closed.state.lastConfirmed, 'p1');
    const leave = run([{ type: 'arena-back' }], closed.state);
    assert.equal(leave.state.seats.p1.ready, false, 'the next Back reopens the human fighter');
    assert.equal(leave.state.cpuPick, false);

    // Cancel on the human drops the own-fighter lock and keeps the opponent.
    const back = run([{ type: 'cancel', seat: 'p1', token: 1 }], closed.state);
    assert.equal(back.state.cpuPick, false);
    assert.equal(back.state.seats.p1.ready, false);
    assert.equal(back.state.seats.p1.joined, true);
    assert.equal(back.launched.length, 0);
    const again = run([
      confirm('p1', 1),
      { type: 'cancel', seat: 'p2', token: 1 },
      { type: 'point', seat: 'p2', token: 1, index: 1 },
      { type: 'confirm', seat: 'p2', token: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 1 },
    ], back.state);
    assert.equal(again.launched.length, 1);
    assert.deepEqual(again.launched[0]?.lineup, { p1: 'worker', p2: 'worker' });

    const fresh = reduceVersusSelect(createVersusSelectState(), { type: 'mode', mode: 'cpu' }, undefined, { arenas: courtyardOnly }).state;
    const picked = run([
      join('p1', 1),
      confirm('p1', 1),
      { type: 'cancel', seat: 'p2', token: 1 },
      { type: 'point', seat: 'p2', token: 1, index: 2 },
    ], fresh).state;
    assert.equal(picked.seats.p2.index, 2);
    const blocked = reduceVersusSelect(picked, { type: 'mode', mode: 'two' }, undefined, { arenas: courtyardOnly });
    assert.equal(blocked.state.mode, 'cpu');
    const unlocked = run([{ type: 'cancel', seat: 'p1', token: 1 }, { type: 'mode', mode: 'two' }], picked).state;
    assert.equal(unlocked.cpuPick, false);
    assert.equal(unlocked.seats.p1.ready, false);
    assert.equal(unlocked.seats.p2.index, 0);
    assert.equal(unlocked.mode, 'two');
  });

  it('refuses to launch before the mode answers, even with both seats confirmed', () => {
    const modeless = run([join('p1', 1), join('p2', 2), confirm('p1', 1), confirm('p2', 2)], createVersusSelectState());
    assert.equal(modeless.launched.length, 0);
    assert.equal(modeless.state.launch, null);
    // A mode answer after a confirmed seat would strand it, so it is rejected.
    const switched = run([{ type: 'mode', mode: 'cpu' }], modeless.state);
    assert.equal(switched.state.mode, null);
    const two = run([{ type: 'mode', mode: 'two' }], modeless.state);
    assert.equal(two.launched.length, 0);
  });

  it('switches mode while nobody confirmed and keeps the mode over a cancelled seat', () => {
    const start = createVersusSelectState();
    const toCpu = reduceVersusSelect(start, { type: 'mode', mode: 'cpu' }, undefined, { arenas: courtyardOnly }).state;
    const back = reduceVersusSelect(toCpu, { type: 'mode', mode: 'two' }, undefined, { arenas: courtyardOnly }).state;
    assert.equal(back.mode, 'two');
    // The CPU pick does not outlive the mode switch.
    assert.equal(back.cpuPick, false);

    const joined = run([join('p1', 3)], back).state;
    const cancelled = run([{ type: 'cancel', seat: 'p1', token: 3 }], joined).state;
    assert.equal(cancelled.mode, 'two');
    assert.equal(cancelled.seats.p1.joined, false);
    const relaunched = run([join('p1', 4), confirm('p1', 4), join('p2', 5), confirm('p2', 5)], cancelled);
    assert.equal(relaunched.launched[0]?.p2Controller, 'human');
  });

  it("offers the shipped office, shopfront, underpass, mfc-queue, dressing-room and manager's office arenas after any lineup for both two-player and CPU visits", () => {
    for (const [p1, p2] of [['boxer', 'worker'], ['worker', 'officer'], ['officer', 'officer']] as const) {
      const p1Index = VERSUS_ROSTER.indexOf(p1);
      const p2Index = VERSUS_ROSTER.indexOf(p2);
      const two = run([
        { type: 'mode', mode: 'two' },
        join('p1', 1),
        { type: 'point', seat: 'p1', token: 1, index: p1Index },
        join('p2', 2),
        { type: 'point', seat: 'p2', token: 2, index: p2Index },
        confirm('p1', 1),
        confirm('p2', 2),
      ], createVersusSelectState(), ARENAS);
      assert.equal(two.state.phase, 'arena');
      assert.deepEqual(two.state.arena, { options: ['courtyard', 'precinct-office', 'shopfront', 'underpass', 'mfc-queue', 'dressing-room', 'mfc-manager-office'], cursor: 0 });
      const launched = run([
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-confirm', seat: 'p1', token: 1 },
      ], two.state, ARENAS);
      assert.deepEqual(launched.launched, [{
        id: 1,
        lineup: { p1, p2 },
        p1Controller: 'human',
        p2Controller: 'human',
        arena: 'precinct-office',
      }]);

      // Three right moves select the underpass independently of the lineup.
      const underpass = run([
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-confirm', seat: 'p1', token: 1 },
      ], two.state, ARENAS);
      assert.equal(underpass.launched[0]?.arena, 'underpass');
      assert.deepEqual(underpass.launched[0]?.lineup, { p1, p2 });

      // Four right moves select the public-services queue independently of the lineup.
      const mfcQueue = run([
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-confirm', seat: 'p1', token: 1 },
      ], two.state, ARENAS);
      assert.equal(mfcQueue.launched[0]?.arena, 'mfc-queue');
      assert.deepEqual(mfcQueue.launched[0]?.lineup, { p1, p2 });

      // Five right moves select the dressing room independently of the lineup.
      const dressingRoom = run([
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-confirm', seat: 'p1', token: 1 },
      ], two.state, ARENAS);
      assert.equal(dressingRoom.launched[0]?.arena, 'dressing-room');
      assert.equal(dressingRoom.launched[0]?.p2Controller, 'human');
      assert.deepEqual(dressingRoom.launched[0]?.lineup, { p1, p2 });

      // Six right moves select the manager's office independently of the lineup.
      const managerOffice = run([
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 1, delta: 1 },
        { type: 'arena-confirm', seat: 'p1', token: 1 },
      ], two.state, ARENAS);
      assert.equal(managerOffice.launched[0]?.arena, 'mfc-manager-office');
      assert.equal(managerOffice.launched[0]?.p2Controller, 'human');
      assert.deepEqual(managerOffice.launched[0]?.lineup, { p1, p2 });

      const cpu = run([
        { type: 'mode', mode: 'cpu' },
        join('p1', 3),
        { type: 'point', seat: 'p1', token: 3, index: p1Index },
        confirm('p1', 3),
        { type: 'cancel', seat: 'p2', token: 3 },
        { type: 'point', seat: 'p2', token: 3, index: p2Index },
        confirm('p2', 3),
      ], createVersusSelectState(), ARENAS);
      assert.equal(cpu.state.phase, 'arena');
      assert.deepEqual(cpu.state.arena, { options: ['courtyard', 'precinct-office', 'shopfront', 'underpass', 'mfc-queue', 'dressing-room', 'mfc-manager-office'], cursor: 0 });
      const cpuLaunched = run([
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-confirm', seat: 'p1', token: 3 },
      ], cpu.state, ARENAS);
      assert.equal(cpuLaunched.launched[0]?.p2Controller, 'ai');
      assert.equal(cpuLaunched.launched[0]?.arena, 'shopfront');
      assert.deepEqual(cpuLaunched.launched[0]?.lineup, { p1, p2 });
      // A third move reaches the underpass on the same visit.
      const cpuUnderpass = run([
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-confirm', seat: 'p1', token: 3 },
      ], cpu.state, ARENAS);
      assert.equal(cpuUnderpass.launched[0]?.arena, 'underpass');
      assert.equal(cpuUnderpass.launched[0]?.p2Controller, 'ai');
      assert.deepEqual(cpuUnderpass.launched[0]?.lineup, { p1, p2 });
      // Later moves reach the queue, then the dressing room and the manager's office, on the same visit.
      const cpuMfcQueue = run([
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-confirm', seat: 'p1', token: 3 },
      ], cpu.state, ARENAS);
      assert.equal(cpuMfcQueue.launched[0]?.arena, 'mfc-queue');
      assert.equal(cpuMfcQueue.launched[0]?.p2Controller, 'ai');
      assert.deepEqual(cpuMfcQueue.launched[0]?.lineup, { p1, p2 });
      const cpuDressing = run([
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-confirm', seat: 'p1', token: 3 },
      ], cpu.state, ARENAS);
      assert.equal(cpuDressing.launched[0]?.arena, 'dressing-room');
      assert.equal(cpuDressing.launched[0]?.p2Controller, 'ai');
      assert.deepEqual(cpuDressing.launched[0]?.lineup, { p1, p2 });

      const cpuManagerOffice = run([
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-move', seat: 'p1', token: 3, delta: 1 },
        { type: 'arena-confirm', seat: 'p1', token: 3 },
      ], cpu.state, ARENAS);
      assert.equal(cpuManagerOffice.launched[0]?.arena, 'mfc-manager-office');
      assert.equal(cpuManagerOffice.launched[0]?.p2Controller, 'ai');
      assert.deepEqual(cpuManagerOffice.launched[0]?.lineup, { p1, p2 });
    }
  });

  it('ignores an unknown mode and starts fresh after reset', () => {
    const odd = reduceVersusSelect(createVersusSelectState(), { type: 'mode', mode: 'solo' as never }).state;
    assert.equal(odd.mode, null);
    const played = run([
      { type: 'mode', mode: 'cpu' }, join('p1', 1), confirm('p1', 1), { type: 'reset' },
      join('p1', 2), confirm('p1', 2),
    ], odd);
    // The pick opens before the reset; the reset wipes the mode, so the
    // post-reset confirm cannot arm a launch until a mode answers.
    assert.equal(played.state.mode, null);
    assert.equal(played.state.cpuPick, false);
    assert.equal(played.state.seats.p1.ready, true);
    assert.equal(played.state.launch, null);
  });

  it('keeps the only returning player on their seat when CPU mode reopens', () => {
    for (const seat of ['p1', 'p2'] as const) {
      const cpu = seat === 'p1' ? 'p2' : 'p1';
      const restored = run([
        { ...join(seat, 7), sourceId: 'touch', restored: true },
        { type: 'point', seat, token: 7, index: 5 },
      ], createVersusSelectState()).state;
      const visit = run([{ type: 'mode', mode: 'cpu' }], restored, ARENAS).state;
      assert.equal(visit.cpuSeat, cpu);
      assert.deepEqual(visit.seats[seat], restored.seats[seat]);
      assert.equal(visit.seats[cpu].joined, false);
      assert.equal(versusCharacter(visit, cpu), cpu === 'p1' ? 'officer' : 'worker');
      assert.equal(run([confirm(seat, 6), join(cpu, 8)], visit).state, visit);

      const match = run([confirm(seat, 7), { type: 'arena-confirm', seat, token: 7 }], visit, ARENAS);
      assert.equal(match.launched[0]?.lineup[seat], 'grandma');
      assert.equal(match.launched[0]?.p2Controller, seat === 'p2' ? 'human' : 'ai');
      const two = run([{ type: 'mode', mode: 'two' }, join(cpu, 8)], visit).state;
      assert.deepEqual(two.seats[seat], restored.seats[seat]);
      assert.equal(two.seats[cpu].sourceId, `pad-${cpu}`);
    }
  });

  it('distinguishes a returning keyboard from a new P2 keypress on the mode screen', () => {
    const keyboard = { ...join('p2', 4), sourceId: 'keys-p2' };
    const mode = { type: 'mode', mode: 'cpu' } as const;
    const fresh = createVersusSelectState();
    const early = run([keyboard, mode], fresh).state;
    assert.equal(early.cpuSeat, 'p2');
    assert.equal(early.seats.p2.joined, false);

    const returning = run([{ ...keyboard, restored: true }], fresh).state;
    assert.equal(run([mode], returning).state.cpuSeat, 'p1');
    const lost = run([{ type: 'disconnect', seat: 'p2', token: 4 }], returning).state;
    assert.equal(run([mode], lost).state.cpuSeat, 'p2');
    assert.equal(run([join('p2', 5), mode], lost).state.cpuSeat, 'p2');
  });

  it('keeps the P2 CPU default when both devices return', () => {
    const visit = run([
      { ...join('p2', 4), restored: true }, { ...join('p1', 3), restored: true }, { type: 'mode', mode: 'cpu' },
    ], createVersusSelectState()).state;
    assert.equal(visit.cpuSeat, 'p2');
    assert.equal(visit.seats.p1.sourceId, 'pad-p1');
    assert.equal(visit.seats.p2.token, null);
  });

  it('keeps CPU on P2 by default and allows the inverse P1 CPU seat with human P2', () => {
    assert.deepEqual(versusCpuSeatRoster('p2'), [...VERSUS_ROSTER]);
    assert.deepEqual(versusCpuSeatRoster('p1'), VERSUS_ROSTER.filter(id => id !== 'worker'));
    assert.equal(versusCpuSeatAllows('worker', 'p2'), true);
    assert.equal(versusCpuSeatAllows('worker', 'p1'), false);
    assert.equal(versusCpuSeatAllows('angelika', 'p1'), true);

    const started = reduceVersusSelect(createVersusSelectState(), { type: 'mode', mode: 'cpu' }, undefined, { arenas: ARENAS }).state;
    assert.equal(started.cpuSeat, 'p2');
    assert.equal(versusHumanSeat(started), 'p1');
    const swapped = run([{ type: 'cpu-seat', seat: 'p1' }], started, ARENAS);
    assert.equal(swapped.state.cpuSeat, 'p1');
    assert.equal(versusHumanSeat(swapped.state), 'p2');
    assert.equal(swapped.launched.length, 0);
    assert.equal(swapped.state.phase, 'select');
    assert.equal(swapped.state.seats.p1.joined, false);
    assert.equal(swapped.state.seats.p2.joined, false);
    // The CPU seat rejects devices; the human P2 seat claims its own token.
    const cpuJoin = reduceVersusSelect(swapped.state, join('p1', 9), undefined, { arenas: ARENAS });
    assert.equal(cpuJoin.state.seats.p1.joined, false);
    const joined = run([join('p2', 7), { type: 'point', seat: 'p2', token: 7, index: 2 }, confirm('p2', 7)], swapped.state, ARENAS);
    assert.equal(joined.state.phase, 'arena');
    assert.equal(joined.state.seats.p2.ready, true);
    assert.equal(joined.state.seats.p1.ready, true);
    assert.equal(versusCharacter(joined.state, 'p1'), 'officer');
    assert.equal(versusCharacter(joined.state, 'p2'), 'officer');
    assert.equal(joined.launched.length, 0, 'the human confirm never launches');

    // Back reopens the CPU opponent, then cancel restores it; canceling the
    // human reopens only the P2 fighter and keeps the CPU seat assignment.
    const reopenedCpu = run([{ type: 'arena-back' }], joined.state, ARENAS);
    assert.equal(reopenedCpu.state.cpuPick, true);
    assert.equal(reopenedCpu.state.cpuSeat, 'p1');
    assert.equal(reopenedCpu.state.seats.p1.ready, false);
    assert.equal(reopenedCpu.state.seats.p2.ready, true);
    const edited = run([
      { type: 'point', seat: 'p1', token: 7, index: 1 },
      { type: 'point', seat: 'p1', token: 7, index: 7 },
      { type: 'move', seat: 'p1', token: 7, delta: -1 },
      { type: 'move', seat: 'p1', token: 7, delta: 1 },
      confirm('p1', 7),
    ], reopenedCpu.state, ARENAS);
    assert.equal(edited.state.seats.p1.index, 7, 'the Worker is skipped for a P1 CPU pick and Angelika stays selected');
    assert.equal(edited.state.phase, 'arena');
    assert.equal(edited.state.seats.p1.ready, true);
    const cancelled = run([{ type: 'arena-back' }, { type: 'cancel', seat: 'p1', token: 7 }], edited.state, ARENAS);
    assert.equal(cancelled.state.cpuPick, false);
    assert.equal(cancelled.state.cpuSeat, 'p1');
    assert.equal(cancelled.state.phase, 'arena');
    assert.equal(versusCharacter(cancelled.state, 'p1'), 'angelika');
    const humanBack = run([{ type: 'arena-back' }], cancelled.state, ARENAS);
    assert.equal(humanBack.state.seats.p2.ready, false);
    assert.equal(humanBack.state.seats.p1.ready, true);
    assert.equal(humanBack.state.cpuSeat, 'p1');
    assert.equal(humanBack.state.cpuPick, false);

    // The human P2 token moves the arena and launches the inverse assignment.
    const launched = run([
      { type: 'arena-move', seat: 'p2', token: 7, delta: 1 },
      { type: 'arena-move', seat: 'p2', token: 7, delta: 1 },
      { type: 'arena-confirm', seat: 'p1', token: 7 },
      { type: 'arena-confirm', seat: 'p2', token: 7 },
    ], edited.state, ARENAS);
    assert.deepEqual(launched.launched, [{
      id: 1,
      lineup: { p1: 'angelika', p2: 'officer' },
      p1Controller: 'ai',
      p2Controller: 'human',
      arena: 'shopfront',
    }]);
    assert.equal(launched.state.launch?.id, 1);
  });

  it('switching the CPU seat releases both seats, moves the picks and clamps the p2-only Worker', () => {
    const ready = run([
      { type: 'mode', mode: 'cpu' },
      join('p1', 1),
      { type: 'point', seat: 'p1', token: 1, index: 2 },
      confirm('p1', 1),
      { type: 'cancel', seat: 'p2', token: 1 },
      { type: 'point', seat: 'p2', token: 1, index: 7 },
      confirm('p2', 1),
    ], createVersusSelectState(), ARENAS);
    assert.equal(versusCharacter(ready.state, 'p1'), 'officer');
    assert.equal(versusCharacter(ready.state, 'p2'), 'angelika');
    assert.equal(ready.state.phase, 'arena');

    const switched = reduceVersusSelect(ready.state, { type: 'cpu-seat', seat: 'p1' }, undefined, { arenas: ARENAS });
    assert.equal(switched.state.cpuSeat, 'p1');
    assert.equal(switched.state.phase, 'select');
    assert.equal(switched.state.seats.p1.joined, false, 'the old human P1 seat releases its device');
    assert.equal(switched.state.seats.p1.ready, false);
    assert.equal(switched.state.seats.p2.joined, false);
    assert.equal(switched.state.seats.p2.ready, false);
    assert.equal(versusCharacter(switched.state, 'p1'), 'angelika', 'the CPU opponent follows the CPU seat');
    assert.equal(versusCharacter(switched.state, 'p2'), 'officer', 'the human fighter follows the human seat');
    assert.equal(switched.state.lastConfirmed, null);
    assert.equal(switched.state.arena?.cursor, 0);
    assert.equal(switched.launched, null);

    const workerCpu = run([
      { type: 'mode', mode: 'cpu' },
      join('p1', 2),
      confirm('p1', 2),
      { type: 'cancel', seat: 'p2', token: 2 },
      { type: 'point', seat: 'p2', token: 2, index: 1 },
      confirm('p2', 2),
    ], createVersusSelectState(), ARENAS);
    assert.equal(versusCharacter(workerCpu.state, 'p2'), 'worker');
    const clamped = reduceVersusSelect(workerCpu.state, { type: 'cpu-seat', seat: 'p1' }, undefined, { arenas: ARENAS });
    assert.equal(versusCharacter(clamped.state, 'p1'), 'officer', 'the p2-only Worker falls back to an active P1 opponent');
    // A cpu-seat event outside CPU mode or naming the current seat is ignored.
    assert.equal(reduceVersusSelect(twoPlayers(), { type: 'cpu-seat', seat: 'p1' }, undefined, { arenas: ARENAS }).state.cpuSeat, 'p2');
    assert.equal(reduceVersusSelect(startedCpu(), { type: 'cpu-seat', seat: 'p2' }, undefined, { arenas: ARENAS }).state.cpuSeat, 'p2');
  });
});

it('a passive opponent remains explicitly selectable and is the fallback for a passive-only roster', () => {
  const state = startedCpu();
  const chosen = run([
    join('p1', 1), confirm('p1', 1), { type: 'cancel', seat: 'p2', token: 1 },
    { type: 'commit', seat: 'p2', token: 1, index: 0 },
  ], state).state;
  assert.equal(versusCharacter(chosen, 'p2'), 'boxer');
  const swapped = run([{ type: 'cpu-seat', seat: 'p1' }], chosen).state;
  assert.equal(versusCharacter(swapped, 'p1'), 'boxer');

  const neutralOnly = ['boxer'] as const;
  const limited = reduceVersusSelect(createVersusSelectState(), { type: 'mode', mode: 'cpu' }, neutralOnly).state;
  assert.equal(versusCharacter(limited, 'p2', neutralOnly), 'boxer');
});

function startedCpu(): VersusSelectState {
  return reduceVersusSelect(createVersusSelectState(), { type: 'mode', mode: 'cpu' }, undefined, { arenas: ARENAS }).state;
}
