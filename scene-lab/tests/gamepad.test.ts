import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PadReader, axisSign, padFamily, type PadAction } from '../src/input/gamepad.ts';

type ButtonPatch = { pressed?: boolean; value?: number };

function gamepad(patch: { id?: string; index?: number; mapping?: string; axes?: number[]; buttons?: ButtonPatch[] } = {}): Gamepad {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
  for (const [index, value] of (patch.buttons ?? []).entries()) buttons[index] = { pressed: false, touched: false, value: 0, ...value };
  return {
    id: patch.id ?? 'Xbox Wireless Controller',
    index: patch.index ?? 0,
    connected: true,
    mapping: patch.mapping ?? 'standard',
    timestamp: 0,
    axes: patch.axes ?? [0, 0, 0, 0],
    buttons,
  } as unknown as Gamepad;
}

function setButton(pad: Gamepad, index: number, pressed: boolean, value = pressed ? 1 : 0): void {
  const state = pad.buttons[index] as { pressed: boolean; value: number };
  state.pressed = pressed;
  state.value = value;
}

function setAxis(pad: Gamepad, index: number, value: number): void {
  (pad.axes as number[])[index] = value;
}

function fixture(...pads: Gamepad[]): { reader: PadReader; set: (next: Gamepad[]) => void } {
  let list = pads;
  return { reader: new PadReader(() => list), set: next => { list = next; } };
}

function select(reader: PadReader, pad: Gamepad): void {
  setButton(pad, 0, true);
  const snapshot = reader.poll();
  assert.equal(snapshot.status, 'ready');
  setButton(pad, 0, false);
  reader.poll();
}

test('standard positions map to the MK3-style fight layout, and selection consumes the first press', () => {
  const pad = gamepad();
  const { reader } = fixture(pad);
  assert.equal(reader.poll().status, 'waiting');
  setButton(pad, 0, true);
  const selected = reader.poll();
  assert.equal(selected.status, 'ready');
  assert.deepEqual(selected.actions, []);
  assert.deepEqual(selected.pressed, []);
  setButton(pad, 0, false);
  reader.poll();
  const cases: [number, PadAction][] = [
    [0, 'light'], [2, 'heavy'], [1, 'leadKick'], [3, 'rearKick'], [4, 'block'], [5, 'block'],
    [6, 'jump'], [7, 'dodge'], [9, 'pause'],
  ];
  for (const [index, action] of cases) {
    setButton(pad, index, true);
    const snapshot = reader.poll();
    assert.ok(snapshot.actions.includes(action), `button ${index} is ${action}`);
    assert.ok(snapshot.pressed.includes(action), `button ${index} rises once`);
    setButton(pad, index, false);
    reader.poll();
  }
});

test('stick axes use 0.35/0.25 hysteresis, diagonals work, dpad wins and the right stick is ignored', () => {
  const pad = gamepad();
  const { reader } = fixture(pad);
  select(reader, pad);
  setAxis(pad, 0, 0.34);
  assert.equal(reader.poll().directions.right, false);
  setAxis(pad, 0, 0.35);
  assert.equal(reader.poll().directions.right, true);
  setAxis(pad, 0, 0.26);
  assert.equal(reader.poll().directions.right, true);
  setAxis(pad, 0, 0.25);
  assert.equal(reader.poll().directions.right, false);
  setAxis(pad, 0, -0.35);
  assert.equal(reader.poll().directions.left, true);
  setAxis(pad, 0, -0.25);
  assert.equal(reader.poll().directions.left, false);

  setAxis(pad, 0, 0.35); setAxis(pad, 1, 0.35);
  const diagonal = reader.poll().directions;
  assert.equal(diagonal.right, true); assert.equal(diagonal.down, true);
  setAxis(pad, 0, 0); setAxis(pad, 1, 0);
  setAxis(pad, 2, 1);
  assert.deepEqual(reader.poll().directions, { left: false, right: false, up: false, down: false });

  setAxis(pad, 0, 0.9);
  setButton(pad, 14, true);
  let directions = reader.poll().directions;
  assert.equal(directions.left, true); assert.equal(directions.right, false);
  setButton(pad, 15, true);
  directions = reader.poll().directions;
  assert.equal(directions.left, false); assert.equal(directions.right, false);
  setButton(pad, 14, false); setButton(pad, 15, false);
  setButton(pad, 12, true);
  directions = reader.poll().directions;
  assert.equal(directions.up, true); assert.equal(directions.right, true);
  setButton(pad, 12, false); setAxis(pad, 0, 0);
  reader.poll();
});

test('axisSign is exact at both boundaries and mirrors', () => {
  assert.equal(axisSign(0, 0.349), 0);
  assert.equal(axisSign(0, 0.35), 1);
  assert.equal(axisSign(1, 0.251), 1);
  assert.equal(axisSign(1, 0.25), 0);
  assert.equal(axisSign(0, -0.35), -1);
  assert.equal(axisSign(-1, -0.251), -1);
  assert.equal(axisSign(-1, -0.25), 0);
  assert.equal(axisSign(1, -0.35), -1);
  assert.equal(axisSign(1, Number.NaN), 0);
});

test('analog triggers use the same thresholds, release below them and never repeat while held', () => {
  const pad = gamepad();
  const { reader } = fixture(pad);
  select(reader, pad);
  setButton(pad, 6, false, 0.34);
  assert.equal(reader.poll().actions.includes('jump'), false);
  setButton(pad, 6, false, 0.35);
  let snapshot = reader.poll();
  assert.ok(snapshot.pressed.includes('jump'));
  setButton(pad, 6, false, 0.26);
  snapshot = reader.poll();
  assert.ok(snapshot.actions.includes('jump'));
  assert.deepEqual(snapshot.pressed, []);
  setButton(pad, 6, false, 0.25);
  snapshot = reader.poll();
  assert.equal(snapshot.actions.includes('jump'), false);
  assert.ok(snapshot.released.includes('jump'));
  setButton(pad, 6, false, 0.35);
  assert.ok(reader.poll().pressed.includes('jump'));
  setButton(pad, 7, true, 0);
  assert.ok(reader.poll().pressed.includes('dodge'));

  const triggerOnly = gamepad();
  setButton(triggerOnly, 6, true, 0);
  const triggerFixture = fixture(triggerOnly);
  const selected = triggerFixture.reader.poll();
  assert.equal(selected.status, 'ready');
  assert.deepEqual(selected.pressed, []);
});

test('press, hold and release produce exactly one edge per change', () => {
  const pad = gamepad();
  const { reader } = fixture(pad);
  select(reader, pad);
  setButton(pad, 0, true);
  assert.deepEqual(reader.poll().pressed, ['light']);
  assert.deepEqual(reader.poll().pressed, []);
  setButton(pad, 0, false);
  assert.deepEqual(reader.poll().released, ['light']);
  setButton(pad, 0, true);
  assert.deepEqual(reader.poll().pressed, ['light']);
});

test('drift does not select; only one deliberate controller acts, and disconnect requires a new press', () => {
  const drift = gamepad({ index: 0 });
  setAxis(drift, 0, 0.9);
  const other = gamepad({ index: 1, id: 'DualSense Wireless Controller' });
  const { reader, set } = fixture(drift, other);
  assert.equal(reader.poll().status, 'waiting');
  assert.deepEqual(reader.poll().actions, []);

  setButton(other, 0, true);
  let snapshot = reader.poll();
  assert.equal(snapshot.id, other.id);
  assert.equal(snapshot.family, 'playstation');
  assert.deepEqual(snapshot.pressed, []);
  setButton(other, 0, false);
  reader.poll();

  setButton(drift, 0, true);
  snapshot = reader.poll();
  assert.equal(snapshot.id, other.id);
  assert.deepEqual(snapshot.actions, []);
  setButton(drift, 0, false);
  reader.poll();

  set([drift]);
  snapshot = reader.poll();
  assert.equal(snapshot.status, 'disconnected');
  assert.deepEqual(snapshot.actions, []);
  assert.deepEqual(snapshot.directions, { left: false, right: false, up: false, down: false });

  setButton(drift, 2, true);
  snapshot = reader.poll();
  assert.equal(snapshot.status, 'ready');
  assert.equal(snapshot.id, drift.id);
  assert.deepEqual(snapshot.pressed, []);
  setButton(drift, 2, false);
  reader.poll();
  setButton(drift, 2, true);
  assert.deepEqual(reader.poll().pressed, ['heavy']);
});

test('missing API, exceptions, unknown mapping, null slots and partial devices never invent presses', () => {
  assert.equal(new PadReader(() => undefined).poll().status, 'unavailable');
  assert.equal(new PadReader(() => { throw new Error('denied'); }).poll().status, 'unavailable');

  const unknown = gamepad({ id: 'USB Controller', mapping: '' });
  setButton(unknown, 0, true);
  const unknownFixture = fixture(unknown);
  assert.equal(unknownFixture.reader.poll().status, 'unsupported');
  assert.deepEqual(unknownFixture.reader.poll().actions, []);

  const standard = gamepad({ index: 2 });
  const mixed = new PadReader(() => [null, standard]);
  setButton(standard, 9, true);
  assert.equal(mixed.poll().status, 'ready');
  setButton(standard, 9, false);
  mixed.poll();

  const partial = gamepad({ buttons: Array.from({ length: 4 }, () => ({ pressed: false, value: 0 })) });
  const partialFixture = fixture(partial);
  setButton(partial, 0, true);
  assert.equal(partialFixture.reader.poll().status, 'ready');
  setButton(partial, 0, false);
  partialFixture.reader.poll();
  setButton(partial, 3, true);
  assert.deepEqual(partialFixture.reader.poll().pressed, ['rearKick']);
  setButton(partial, 3, false);
  partialFixture.reader.poll();
  setAxis(partial, 0, 1);
  assert.deepEqual(partialFixture.reader.poll().directions, { left: false, right: true, up: false, down: false });
});

test('family labels follow the controller id without promising unknown devices', () => {
  assert.equal(padFamily('DualSense Wireless Controller'), 'playstation');
  assert.equal(padFamily('Xbox Wireless Controller'), 'xbox');
  assert.equal(padFamily('Nintendo Switch Pro Controller'), 'nintendo');
  assert.equal(padFamily('Generic USB Joystick'), 'generic');
});

test('suppression needs a release before held buttons and directions act again', () => {
  const pad = gamepad();
  const { reader } = fixture(pad);
  select(reader, pad);
  setButton(pad, 0, true); setAxis(pad, 0, 0.5);
  let snapshot = reader.poll();
  assert.deepEqual(snapshot.actions, ['light']);
  assert.equal(snapshot.directions.right, true);

  reader.suppressHeld();
  snapshot = reader.poll();
  assert.deepEqual(snapshot.actions, []);
  assert.deepEqual(snapshot.pressed, []);
  assert.equal(snapshot.directions.right, false);
  assert.deepEqual(reader.poll().actions, []);

  setButton(pad, 0, false); setAxis(pad, 0, 0);
  reader.poll();
  setButton(pad, 0, true); setAxis(pad, 0, 0.5);
  snapshot = reader.poll();
  assert.deepEqual(snapshot.pressed, ['light']);
  assert.equal(snapshot.directions.right, true);
});
