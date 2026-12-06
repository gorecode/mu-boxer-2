import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createVersusSelectState,
  reduceVersusSelect,
  versusCharacter,
  type VersusLaunch,
  type VersusSelectEvent,
  type VersusSelectState,
} from '../src/game/versus-select.ts';

function run(events: VersusSelectEvent[], start = createVersusSelectState()): { state: VersusSelectState; launched: VersusLaunch[] } {
  const launched: VersusLaunch[] = [];
  let state = start;
  for (const event of events) {
    const step = reduceVersusSelect(state, event);
    state = step.state;
    if (step.launched) launched.push(step.launched);
  }
  return { state, launched };
}

const join = (seat: 'p1' | 'p2', token: number) => ({ type: 'join', seat, token, sourceId: `pad-${seat}` }) as const;
const confirm = (seat: 'p1' | 'p2', token: number) => ({ type: 'confirm', seat, token }) as const;

describe('versus character select', () => {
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
    assert.deepEqual(launched, [{ id: 1, lineup: { p1: 'worker', p2: 'boxer' } }]);

    const same = run([
      join('p1', 1), join('p2', 2),
      { type: 'point', seat: 'p2', token: 2, index: 0 },
      confirm('p1', 1), confirm('p2', 2),
    ]);
    assert.deepEqual(same.launched[0]?.lineup, { p1: 'boxer', p2: 'boxer' });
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

    const reset = run([{ type: 'reset' }, join('p1', 3), join('p2', 4), confirm('p1', 3), confirm('p2', 4)], armed.state);
    assert.equal(reset.state.exited, false);
    assert.equal(reset.launched.length, 1);
    assert.equal(reset.launched[0]?.id, 1);

    const second = run([
      join('p1', 1), join('p2', 2), confirm('p1', 1), confirm('p2', 2),
      { type: 'reset' },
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
});
