import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PadReader } from '../src/input/gamepad.ts';
import { PadFightInput } from '../src/fight/pad-input.ts';
import { createFight, idleInput, stepFight } from '../src/fight/model.ts';

function gamepad(): Gamepad {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
  return {
    id: 'Xbox Wireless Controller', index: 0, connected: true, mapping: 'standard', timestamp: 0,
    axes: [0, 0, 0, 0], buttons,
  } as unknown as Gamepad;
}

function setButton(pad: Gamepad, index: number, pressed: boolean): void {
  const state = pad.buttons[index] as { pressed: boolean; value: number };
  state.pressed = pressed; state.value = pressed ? 1 : 0;
}

function fixture(pad: Gamepad): { input: PadFightInput; pad: Gamepad } {
  return { input: new PadFightInput(new PadReader(() => [pad])), pad };
}

const never = (): boolean => false;

function select(input: PadFightInput, pad: Gamepad): void {
  setButton(pad, 0, true); input.poll(never);
  setButton(pad, 0, false); input.poll(never);
}

test('a pad press that duplicates an action another device already holds creates no new front', () => {
  const { input, pad } = fixture(gamepad());
  select(input, pad);
  setButton(pad, 0, true);
  assert.deepEqual(input.poll(() => true).presses, []);
  assert.deepEqual(input.poll(never).presses, [], 'releasing the other source does not resurrect a held pad press');
  setButton(pad, 0, false);
  input.poll(never);
  setButton(pad, 0, true);
  assert.deepEqual(input.poll(never).presses, ['light']);
  setButton(pad, 0, false);
  input.poll(never);

  setButton(pad, 6, true);
  assert.equal(input.poll(() => true).jump, false);
  setButton(pad, 6, false);
  input.poll(never);
  setButton(pad, 6, true);
  assert.equal(input.poll(never).jump, true);
});

test('held directions are reported only on change and stay outside attack presses', () => {
  const pad = gamepad();
  const { input } = fixture(pad);
  select(input, pad);
  (pad.axes as number[])[0] = 0.5;
  let poll = input.poll(never);
  assert.equal(poll.directions.right, true);
  assert.equal(poll.directionsChanged, true);
  poll = input.poll(never);
  assert.equal(poll.directionsChanged, false);
  assert.deepEqual(poll.presses, []);
  assert.deepEqual(pad.buttons[0].pressed, false);
});

test('opposite directions from two devices stay neutral in the fight model', () => {
  const fight = createFight('street', true);
  fight.phase = 'fighting';
  fight.worker.x = 1000;
  fight.player.x = 780;
  const x = fight.player.x;
  const both = { ...idleInput(), left: true, right: true };
  for (let i = 0; i < 60; i++) stepFight(fight, both, 1 / 120);
  assert.equal(fight.player.x, x);
  assert.equal(fight.player.action, null);
  assert.equal(fight.commands.forwardTap, -Infinity);
  assert.equal(fight.commands.backTap, -Infinity);
});
