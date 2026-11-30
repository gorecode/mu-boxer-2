import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMenuKeyboard } from '../src/game/menu-nav.ts';

interface Probe {
  key: string;
  repeat?: boolean;
  at?: number;
}

/** Builds a fake keyboard event and records whether the default was prevented. */
function press(probe: Probe) {
  const prevented: string[] = [];
  const event = {
    key: probe.key,
    repeat: probe.repeat ?? false,
    timeStamp: probe.at ?? 0,
    preventDefault: () => prevented.push(probe.key),
  };
  return { event, prevented };
}

function harness() {
  const moves: (1 | -1)[] = [];
  const keyboard = createMenuKeyboard(delta => moves.push(delta));
  const send = (probe: Probe) => {
    const { event, prevented } = press(probe);
    keyboard.handle(event);
    return prevented;
  };
  return { keyboard, moves, send };
}

test('arrows move the selection once per press and never scroll the page', () => {
  const { moves, send } = harness();
  assert.deepEqual(send({ key: 'ArrowDown', at: 100 }), ['ArrowDown']);
  assert.deepEqual(moves, [1]);
  assert.deepEqual(send({ key: 'ArrowUp', at: 200 }), ['ArrowUp']);
  assert.deepEqual(moves, [1, -1]);
  assert.deepEqual(send({ key: 'ArrowRight', at: 300 }), ['ArrowRight']);
  assert.deepEqual(send({ key: 'ArrowLeft', at: 400 }), ['ArrowLeft']);
  assert.deepEqual(moves, [1, -1, 1, -1]);
});

test('a held direction repeats in a controlled rhythm, not at the key rate', () => {
  const { moves, send } = harness();
  send({ key: 'ArrowDown', at: 0 });
  send({ key: 'ArrowDown', repeat: true, at: 100 });
  send({ key: 'ArrowDown', repeat: true, at: 300 });
  assert.deepEqual(moves, [1], 'early synthetic repeats are swallowed');
  send({ key: 'ArrowDown', repeat: true, at: 420 });
  assert.deepEqual(moves, [1, 1], 'the first repeat lands after the delay');
  send({ key: 'ArrowDown', repeat: true, at: 500 });
  assert.deepEqual(moves, [1, 1], 'inside the interval nothing moves');
  send({ key: 'ArrowDown', repeat: true, at: 620 });
  assert.deepEqual(moves, [1, 1, 1]);
});

test('switching direction mid-repeat moves immediately and restarts the delay', () => {
  const { moves, send } = harness();
  send({ key: 'ArrowDown', at: 0 });
  send({ key: 'ArrowDown', repeat: true, at: 420 });
  send({ key: 'ArrowUp', repeat: true, at: 450 });
  assert.deepEqual(moves, [1, 1, -1], 'the held opposite arrow acts at once');
  send({ key: 'ArrowUp', repeat: true, at: 500 });
  assert.deepEqual(moves, [1, 1, -1], 'and owns its own repeat window');
  send({ key: 'ArrowUp', repeat: true, at: 870 });
  assert.deepEqual(moves, [1, 1, -1, -1]);
});

test('a fresh press after a reset moves immediately', () => {
  const { keyboard, moves, send } = harness();
  send({ key: 'ArrowDown', at: 0 });
  send({ key: 'ArrowDown', repeat: true, at: 100 });
  keyboard.reset();
  send({ key: 'ArrowDown', repeat: true, at: 110 });
  assert.deepEqual(moves, [1, 1], 'reset treats the next repeat as a new press');
});

test('Enter confirms exactly once: held repeats are prevented, a plain press is native', () => {
  const { moves, send } = harness();
  assert.deepEqual(send({ key: 'Enter', at: 10 }), [], 'a real press keeps native activation');
  assert.deepEqual(send({ key: 'Enter', repeat: true, at: 40 }), ['Enter']);
  assert.deepEqual(send({ key: 'Enter', repeat: true, at: 70 }), ['Enter']);
  assert.deepEqual(moves, [], 'confirmation never moves the selection');
});

test('unrelated keys pass through untouched', () => {
  const { moves, send } = harness();
  assert.deepEqual(send({ key: 'a', at: 5 }), []);
  assert.deepEqual(send({ key: 'Tab', at: 6 }), []);
  assert.deepEqual(send({ key: ' ', at: 7 }), []);
  assert.deepEqual(moves, []);
});
