import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPairInput, settleMenuPulses, type PairEvent, type PairInputAdapter } from '../src/input/pair-input.ts';
import { devicesEqual, freeSeat, keyboardAction, KEY_GROUPS, P1_KEYS, P2_KEYS, SEATS } from '../src/input/pair-seats.ts';
import { armPadCapture, padCaptureActive } from '../src/input/pad-capture.ts';
import { TAP_SLOP_PX } from '../src/input/tap-gesture.ts';
import { DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2, DEFAULT_PAD_PROFILE, KEYBOARD_ACTIONS, keyboardCodeMap, normalizePadProfile } from '../src/game/controls.ts';
import { type Attack } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import type { DirectionFrame, Fight } from '../src/fight/types.ts';

type ButtonPatch = { pressed?: boolean; value?: number };

function gamepad(patch: { id?: string; index?: number; mapping?: string; buttons?: ButtonPatch[] } = {}): Gamepad {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
  for (const [index, value] of (patch.buttons ?? []).entries()) buttons[index] = { pressed: false, touched: false, value: 0, ...value };
  return {
    id: patch.id ?? 'Xbox Wireless Controller',
    index: patch.index ?? 0,
    connected: true,
    mapping: patch.mapping ?? 'standard',
    timestamp: 0,
    axes: [0, 0, 0, 0],
    buttons,
  } as unknown as Gamepad;
}

function setButton(pad: Gamepad, index: number, pressed: boolean): void {
  const state = pad.buttons[index] as { pressed: boolean; value: number };
  state.pressed = pressed;
  state.value = pressed ? 1 : 0;
}

/** Analog trigger level without a digital pressed flag. */
function setTrigger(pad: Gamepad, index: number, value: number): void {
  const state = pad.buttons[index] as { pressed: boolean; value: number };
  state.pressed = false;
  state.value = value;
}

interface Rig {
  adapter: PairInputAdapter;
  set: (next: Gamepad[]) => void;
  /** One adapter frame: poll the pad list once, then drain the device events. */
  poll: () => PairEvent[];
  input: (seat: 'p1' | 'p2') => ReturnType<PairInputAdapter['input']>;
}

function fixture(...pads: Gamepad[]): Rig {
  let list = pads;
  const adapter = createPairInput({ source: () => list });
  return {
    adapter,
    set: next => { list = next; },
    poll: () => {
      adapter.pollPads();
      return adapter.drainEvents();
    },
    input: seat => adapter.input(seat),
  };
}

const joins = (events: readonly PairEvent[]): ('p1' | 'p2')[] =>
  events.filter(event => event.type === 'join').map(event => event.seat);
const presses = (result: ReturnType<Rig['input']>): string[] =>
  result.events.filter(event => event.type === 'press').map(event => event.type === 'press' ? event.button : '');

test('keyboard groups are disjoint, the P2 numpad is primary and the digit row stays the fallback', () => {
  const p1 = Object.keys(P1_KEYS), p2 = Object.keys(P2_KEYS);
  assert.ok(p1.every(code => !p2.includes(code)), 'groups never share a code');
  for (const code of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    assert.ok(!(code in P1_KEYS), 'P1 keeps no arrow aliases');
    assert.ok(code in P2_KEYS);
  }
  // The numpad cluster is every P2 action's primary; the digit row mirrors it as the fallback.
  for (const action of ['light', 'heavy', 'leadKick', 'rearKick', 'block', 'jump', 'dodge'] as const) {
    assert.ok(DEFAULT_KEYBOARD_P2[action][0]!.startsWith('Numpad'), `${action} is primary on the numpad`);
    assert.ok(DEFAULT_KEYBOARD_P2[action].some(code => code.startsWith('Digit')), `${action} keeps a digit-row fallback`);
  }
  for (const [group, bindings] of Object.entries(KEY_GROUPS)) {
    for (const [code, action] of Object.entries(bindings)) assert.deepEqual(keyboardAction(code), { group, action });
  }
  assert.deepEqual(keyboardAction('Numpad1'), { group: 'keys-p2', action: 'leadKick' }, 'the physical numpad key is its own action');
  assert.equal(keyboardAction('KeyZ'), null);
});

test('every P2 numpad code binds by physical key and unused numpad codes stay free', () => {
  const numpad = Object.fromEntries(Object.entries(P2_KEYS).filter(([code]) => code.startsWith('Numpad')));
  assert.deepEqual(numpad, {
    Numpad7: 'light', Numpad9: 'heavy', Numpad1: 'leadKick', Numpad3: 'rearKick',
    Numpad5: 'block', Numpad0: 'jump', NumpadDecimal: 'dodge',
  }, 'hands on the top corners, feet on the bottom corners, block in the middle');
  // Unbound numpad codes keep no aliases: their key values with NumLock off
  // (ArrowLeft on 4/6, ArrowDown on 2/8, Clear on 5) can never turn into movement.
  for (const code of ['Numpad2', 'Numpad4', 'Numpad6', 'Numpad8', 'NumpadAdd', 'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadEnter', 'NumpadEqual']) {
    assert.equal(keyboardAction(code), null, `${code} stays unbound`);
  }
  for (const code of ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7']) {
    assert.ok(keyboardAction(code), `the ${code} fallback survives`);
  }
});

test('two physical aliases of one held control release independently and autorepeat adds nothing', () => {
  const { adapter, input } = fixture();
  adapter.keyDown('KeyJ');
  adapter.drainEvents();
  adapter.keyUp('KeyJ');
  adapter.keyDown('Digit1');
  adapter.drainEvents();
  adapter.keyUp('Digit1');

  adapter.keyDown('Digit5');
  adapter.keyDown('Numpad5');
  assert.equal(input('p2').held.block, true, 'both aliases hold one block');
  adapter.keyDown('Numpad5', true);
  assert.equal(input('p2').held.block, true);
  assert.deepEqual(presses(input('p2')), [], 'a browser auto-repeat of a held alias adds no press');
  adapter.keyUp('Digit5');
  assert.equal(input('p2').held.block, true, 'releasing one alias keeps the block held');
  adapter.keyUp('Numpad5');
  assert.equal(input('p2').held.block, false, 'the block drops after the last alias releases');

  adapter.keyDown('Numpad1');
  adapter.keyDown('Numpad9');
  adapter.keyDown('Numpad3');
  assert.deepEqual(presses(input('p2')), ['leadKick', 'heavy', 'rearKick'], 'each numpad code maps to its own raw action in press order');
  adapter.keyUp('Numpad1');
  adapter.keyUp('Numpad9');
  adapter.keyUp('Numpad3');

  adapter.keyDown('Numpad0');
  adapter.keyDown('NumpadDecimal');
  const sample = input('p2');
  assert.equal(sample.jump, true, 'the numpad jump is a one-shot request');
  assert.equal(sample.dodge, true, 'the numpad dodge is a one-shot request');
  assert.equal(input('p2').jump, false, 'one-shot requests are consumed');
  adapter.keyUp('Numpad0');
  adapter.keyUp('NumpadDecimal');
});

test('unbound numpad codes join nothing, and clear drops held numpad aliases until a real release', () => {
  const { adapter, input } = fixture();
  adapter.keyDown('KeyJ');
  adapter.drainEvents();
  adapter.keyUp('KeyJ');
  adapter.keyDown('Digit1');
  adapter.drainEvents();
  adapter.keyUp('Digit1');

  for (const code of ['Numpad2', 'Numpad4', 'Numpad6', 'Numpad8', 'NumpadAdd', 'NumpadEnter']) {
    adapter.keyDown(code);
    assert.deepEqual(adapter.drainEvents(), [], `${code} joins nothing`);
    const sample = input('p2');
    assert.deepEqual(sample.events, [], `${code} presses nothing`);
    assert.deepEqual(sample.held, { left: false, right: false, down: false, up: false, block: false }, `${code} holds nothing`);
    assert.equal(input('p1').held.block, false, `${code} never reaches the other seat`);
    adapter.keyUp(code);
  }

  adapter.keyDown('Numpad5');
  adapter.keyDown('Digit5');
  assert.equal(input('p2').held.block, true);
  adapter.clear();
  assert.equal(input('p2').held.block, false, 'blur/pause drops every held alias at once');
  adapter.keyDown('Numpad5', true);
  assert.equal(input('p2').held.block, false, 'an auto-repeat of the still-held key does not re-arm');
  adapter.keyUp('Numpad5');
  adapter.keyUp('Digit5');
  adapter.keyDown('Numpad5');
  assert.equal(input('p2').held.block, true, 'a fresh press re-arms after clear');
  adapter.keyUp('Numpad5');
});

test('pure allocation helpers take the first free slot and treat equal ids as different devices', () => {
  assert.equal(freeSeat([]), 'p1');
  assert.equal(freeSeat(['p1']), 'p2');
  assert.equal(freeSeat(['p1', 'p2']), null);
  assert.equal(freeSeat(['p2']), 'p1');
  assert.deepEqual(SEATS, ['p1', 'p2']);
  assert.equal(devicesEqual({ kind: 'pad', uid: 3 }, { kind: 'pad', uid: 3 }), true);
  assert.equal(devicesEqual({ kind: 'pad', uid: 1 }, { kind: 'pad', uid: 2 }), false);
  assert.equal(devicesEqual({ kind: 'keys', group: 'keys-p1' }, { kind: 'keys', group: 'keys-p1' }), true);
  assert.equal(devicesEqual({ kind: 'keys', group: 'keys-p1' }, { kind: 'pad', uid: 0 }), false);
  assert.equal(devicesEqual(null, { kind: 'pad', uid: 0 }), false);
  assert.equal(devicesEqual(null, null), false);
});

test('two keyboard seats join independently, join keys are absorbed and simultaneous input never mixes', () => {
  const { adapter, input } = fixture();

  adapter.keyDown('KeyJ');
  assert.deepEqual(adapter.drainEvents().length, 1, 'a deliberate press joins immediately');
  assert.deepEqual(adapter.seatStatuses().map(status => status.device?.kind ?? null), ['keys', null]);
  assert.deepEqual(input('p1').events, [], 'the join key never strikes');
  adapter.keyUp('KeyJ');

  adapter.keyDown('Digit1');
  assert.deepEqual(joins(adapter.drainEvents()), ['p2'], 'the second group joins at its keydown');
  assert.deepEqual(adapter.seatStatuses().map(status => status.device?.kind), ['keys', 'keys']);
  assert.deepEqual(input('p2').events, []);
  adapter.keyUp('Digit1');

  // Held directions and presses of both seats run at once, each on its own side.
  adapter.keyDown('KeyD');
  adapter.keyDown('ArrowRight');
  adapter.keyDown('KeyJ');
  adapter.keyDown('Digit2');
  const p1 = input('p1'), p2 = input('p2');
  assert.equal(p1.held.right, true);
  assert.equal(p1.held.left, false);
  assert.deepEqual(presses(p1), ['light'], 'P1 attacks come from the P1 group only');
  assert.equal(p2.held.right, true, 'P2 arrows move P2');
  assert.deepEqual(presses(p2), ['heavy'], 'P2 attacks come from the P2 group only');
  assert.equal(p1.held.block, false);
  assert.equal(p2.held.block, false);

  // Holding block on both seats at once keeps the frames separate.
  adapter.keyDown('KeyL');
  adapter.keyDown('Digit5');
  assert.equal(input('p1').held.block, true);
  assert.equal(input('p2').held.block, true);
  adapter.keyUp('KeyL');
  adapter.keyUp('Digit5');
  adapter.keyUp('KeyD');
  adapter.keyUp('ArrowRight');
  adapter.keyUp('KeyJ');
  adapter.keyUp('Digit2');
});

test('jump and dodge stay per-seat one-shot requests', () => {
  const { adapter, input } = fixture();
  adapter.keyDown('KeyW'); // joins p1; W itself is up/join — swallowed
  adapter.drainEvents();
  adapter.keyDown('Digit6'); // joins p2 with jump
  adapter.drainEvents();
  adapter.keyUp('Digit6');
  adapter.keyUp('KeyW');

  adapter.keyDown('Space');
  adapter.keyDown('Digit7');
  assert.equal(input('p1').jump, true);
  assert.equal(input('p2').dodge, true);
  assert.equal(input('p1').dodge, false);
  assert.equal(input('p2').jump, false);
  assert.equal(input('p1').jump, false, 'one-shot requests are consumed');
  adapter.keyUp('Space');
  adapter.keyUp('Digit7');
});

test('pads join by deliberate press, one pad never owns two seats and identical ids are distinct devices', () => {
  const left = gamepad({ id: 'HJZ-045 Gamepad', index: 0 });
  const right = gamepad({ id: 'HJZ-045 Gamepad', index: 1 });
  const { adapter, poll, input } = fixture(left, right);
  assert.deepEqual(poll(), [], 'a connected pad holding nothing joins nobody');

  setButton(left, 0, true);
  assert.deepEqual(joins(poll()), ['p1'], 'the first deliberate press takes the first slot');
  assert.deepEqual(input('p1').events, [], 'the join press is consumed until release');
  setButton(left, 0, false);
  poll();

  setButton(right, 2, true);
  assert.deepEqual(joins(poll()), ['p2'], 'an identical model is still its own device');
  setButton(right, 2, false);
  poll();
  const devices = adapter.seatStatuses().map(status => status.device);
  assert.equal(devices[0]?.kind, 'pad');
  assert.equal(devices[1]?.kind, 'pad');
  assert.notDeepEqual(devices[0], devices[1], 'identical id strings are two uids');

  // Both pads act in the same frame; each routes to its own seat only.
  setButton(left, 0, true);
  setButton(right, 14, true);
  assert.deepEqual(poll(), [], 'assigned devices never emit join events again');
  assert.deepEqual(presses(input('p1')), ['light']);
  assert.equal(input('p1').held.left, false, 'the p2 pad does not move p1');
  assert.equal(input('p2').held.left, true);
  assert.deepEqual(presses(input('p2')), []);
  setButton(left, 0, false);
  setButton(right, 14, false);
  poll();
});

test('a CPU mark on seat p1 leaves the p2 keyboard group, pad and touch panel as the human device', () => {
  const pad = gamepad({ id: 'Xbox Wireless Controller', index: 0 });
  const { adapter, poll, input } = fixture(pad);
  adapter.setMenu(true);
  adapter.setCpuSeat('p1');
  assert.deepEqual(poll(), [], 'the pad is seen holding nothing before its first press');

  // The p1 keyboard group is declined for the page; p2's group joins and owns P2.
  assert.equal(adapter.declinedByCpuSeat('KeyD'), true);
  assert.equal(adapter.declinedByCpuSeat('ArrowRight'), false);
  adapter.keyDown('ArrowRight');
  assert.deepEqual(joins(adapter.drainEvents()), ['p2'], 'the p2 group takes the human seat');
  adapter.keyUp('ArrowRight');
  adapter.keyDown('ArrowRight');
  assert.equal(input('p2').held.right, true);
  adapter.keyUp('ArrowRight');
  assert.equal(input('p1').held.left, false, 'the CPU seat reads no keyboard sample');
  adapter.releaseSeat('p2');

  // A pad skips the marked CPU seat and joins P2 as the human device.
  setButton(pad, 0, true);
  assert.deepEqual(joins(poll()), ['p2']);
  assert.equal(adapter.seatStatus('p2').device?.kind, 'pad');
  setButton(pad, 0, false);
  poll();
  adapter.releaseSeat('p2');

  // The touch panel claims P2 and leaves the CPU seat device-free.
  assert.equal(adapter.claimTouch('p1'), false, 'the CPU seat takes no touch panel');
  assert.equal(adapter.claimTouch('p2'), true);
  assert.deepEqual(joins(adapter.drainEvents()), ['p2']);
  assert.equal(adapter.touchSeat(), 'p2');
  adapter.touchDown(1, 'block');
  assert.equal(input('p2').held.block, true);
  assert.equal(input('p1').held.block, false);
  adapter.touchUp(1);

  // Clearing the mark restores the p1 seat for devices.
  adapter.setCpuSeat(null);
  adapter.keyDown('KeyD');
  assert.deepEqual(joins(adapter.drainEvents()), ['p1']);
  adapter.keyUp('KeyD');
});

test('a host-marked CPU seat takes no device until cleared', () => {
  const human = gamepad({ id: 'HJZ-045 Gamepad', index: 0 });
  const stray = gamepad({ id: 'DualSense Wireless Controller', index: 2 });
  const { adapter, poll } = fixture(human, stray);
  adapter.setMenu(true);
  adapter.setCpuSeat('p2');
  assert.deepEqual(poll(), [], 'a pad holding nothing joins nobody');

  // The human pad joins p1; the stray press finds no claimable seat and declines.
  setButton(human, 0, true);
  assert.deepEqual(joins(poll()), ['p1'], 'the human seat still joins');
  setButton(human, 0, false);
  poll();

  setButton(stray, 0, true);
  const decline = poll();
  assert.equal(decline.length, 1);
  assert.equal(decline[0].type, 'declined');
  // The CPU seat is not a seat at all: the stray press finds nothing free.
  assert.equal((decline[0] as { reason: string }).reason, 'full');
  setButton(stray, 0, false);
  poll();
  assert.deepEqual(adapter.seatStatuses().map(status => status.device?.kind ?? null), ['pad', null]);

  // The CPU seat's own keyboard group is declined too.
  adapter.setRebind(true);
  assert.equal(adapter.claimKeyboard('p2'), false);
  assert.equal(adapter.seatStatus('p2').device, null);
  adapter.setRebind(false);

  // A device that sat there before the mark is released by the transition.
  adapter.setCpuSeat(null);
  setButton(stray, 0, true);
  assert.deepEqual(joins(poll()), ['p2'], 'clearing the mark opens the seat again');
  setButton(stray, 0, false);
  poll();
});

test('marking a seat CPU releases a keyboard group that joined it early (#347)', () => {
  const { adapter, input } = fixture();
  adapter.setMenu(true);
  // While the mode row is still unanswered, the second keyboard group takes p2.
  adapter.keyDown('ArrowLeft');
  assert.deepEqual(adapter.drainEvents(), [{ type: 'join', seat: 'p2', device: { kind: 'keys', group: 'keys-p2' } }]);
  adapter.keyUp('ArrowLeft');
  // A fresh press of the same group is seated input and a queued menu edge.
  adapter.keyDown('ArrowLeft');
  assert.equal(input('p2').held.left, true);

  adapter.setCpuSeat('p2');
  assert.equal(adapter.seatStatus('p2').device, null, 'the early join leaves with the CPU mark');
  assert.equal(adapter.seatStatus('p2').lost, false);
  assert.deepEqual(adapter.drainMenu(), [], 'the released seat queues no menu edges');
  assert.deepEqual(adapter.drainEvents(), [], 'the released seat queues no device events');
  assert.equal(input('p2').held.left, false, 'the seat keeps no held input');

  // The still-held foreign key joins nothing and gates no pause.
  adapter.keyDown('ArrowLeft');
  assert.deepEqual(adapter.drainEvents(), [{ type: 'declined', device: { kind: 'keys', group: 'keys-p2' }, reason: 'taken' }]);
  assert.equal(adapter.resumeSafe(), true, 'the held foreign key does not block the resume');
  assert.equal(adapter.handsReleased(), true);
  assert.equal(input('p2').held.left, false);
  adapter.keyUp('ArrowLeft');

  // Clearing the mark hands the seat back to devices.
  adapter.setCpuSeat(null);
  adapter.keyDown('Digit1');
  assert.deepEqual(joins(adapter.drainEvents()), ['p2']);
  adapter.keyUp('Digit1');
});

test('the CPU mark alone leaves a group seatless for the page, a live device keeps it swallowed (#539)', () => {
  const pad = gamepad({ id: 'DualSense Wireless Controller', index: 1 });
  const { adapter, poll, input } = fixture(pad);
  adapter.setMenu(true);
  adapter.claimKeyboard('p1');
  assert.deepEqual(joins(adapter.drainEvents()), ['p1']);
  poll(); // the pad is seen holding nothing

  // Without the mark the arrows still join and drive seat p2.
  assert.equal(adapter.declinedByCpuSeat('ArrowLeft'), false);
  adapter.keyDown('ArrowLeft');
  assert.deepEqual(joins(adapter.drainEvents()), ['p2'], 'the group joins its seat without the mark');
  assert.equal(input('p2').held.left, false, 'the join key itself waits for a release');
  adapter.keyUp('ArrowLeft');
  adapter.keyDown('ArrowLeft');
  assert.equal(input('p2').held.left, true, 'a seated press holds after the join');
  adapter.keyUp('ArrowLeft');

  adapter.setCpuSeat('p2');
  for (const code of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    assert.equal(adapter.declinedByCpuSeat(code), true, `${code} belongs to the seatless CPU group`);
  }
  assert.equal(adapter.declinedByCpuSeat('KeyD'), false, 'the human seated group stays adapter input');
  assert.equal(adapter.declinedByCpuSeat('KeyZ'), false, 'an unbound key reports nothing');

  // A group kept out by a live device is not the CPU case: the key stays swallowed.
  adapter.setCpuSeat(null);
  setButton(pad, 0, true);
  assert.deepEqual(joins(poll()), ['p2'], 'the pad takes p2');
  setButton(pad, 0, false);
  poll();
  assert.equal(adapter.declinedByCpuSeat('ArrowLeft'), false);
  adapter.keyDown('ArrowLeft');
  assert.deepEqual(adapter.drainEvents(), [{ type: 'declined', device: { kind: 'keys', group: 'keys-p2' }, reason: 'full' }]);
  assert.equal(input('p1').held.left, false, 'the declined arrows never reach the other seat');
  adapter.keyUp('ArrowLeft');
});

test('a pad that joined p2 before the CPU mark is freed, and its hold and loss stay silent (#347)', () => {
  const stray = gamepad({ id: 'DualSense Wireless Controller', index: 2 });
  const { adapter, set, poll } = fixture(stray);
  adapter.setMenu(true);
  assert.deepEqual(poll(), [], 'the pad is seen holding nothing');
  // The human keyboard owns p1; the second device takes the remaining seat.
  adapter.keyDown('KeyJ');
  assert.deepEqual(joins(adapter.drainEvents()), ['p1']);
  setButton(stray, 0, true);
  assert.deepEqual(joins(poll()), ['p2'], 'before the mode answers, the pad takes p2');
  setButton(stray, 0, false);
  poll();

  adapter.setCpuSeat('p2');
  assert.deepEqual(adapter.seatStatuses().map(status => status.device), [{ kind: 'keys', group: 'keys-p1' }, null]);
  assert.equal(adapter.seatStatus('p2').lost, false);

  // A held face button finds no seat: the CPU slot is not a home for the pad.
  setButton(stray, 3, true);
  const declined = poll();
  assert.equal(declined.length, 1);
  assert.equal(declined[0].type, 'declined');
  assert.equal((declined[0] as { reason: string }).reason, 'full');
  assert.deepEqual(adapter.drainMenu(), []);

  // The now-unassigned pad vanishing holds nobody and marks nobody lost.
  set([]);
  assert.deepEqual(poll(), []);
  assert.equal(adapter.seatStatus('p2').lost, false);
  setButton(stray, 3, false);
});

test('a third device is declined once both seats are taken', () => {
  const keysPad = gamepad({ index: 0 });
  const extra = gamepad({ id: 'DualSense Wireless Controller', index: 2 });
  const { adapter, set, poll } = fixture(keysPad);
  adapter.keyDown('KeyJ');
  adapter.drainEvents();
  poll(); // the pad is seen holding nothing
  setButton(keysPad, 0, true);
  const events = poll();
  assert.deepEqual(joins(events), ['p2'], 'the pad takes the last free seat');
  setButton(keysPad, 0, false);
  poll();

  set([keysPad, extra]);
  poll(); // the extra pad is seen holding nothing
  adapter.keyDown('KeyA'); // an already-assigned source: plain input, no join attempt
  adapter.keyUp('KeyA');
  setButton(extra, 0, true);
  const decline = poll();
  assert.equal(decline.length, 1);
  assert.equal(decline[0].type, 'declined');
  assert.equal((decline[0] as { reason: string }).reason, 'full');
  assert.equal((decline[0] as { device: { kind: string } }).device.kind, 'pad');
  assert.deepEqual(adapter.seatStatuses().map(status => status.device?.kind ?? null), ['keys', 'pad'], 'the extra device stays unassigned');
  setButton(keysPad, 0, false);
  setButton(extra, 0, false);
  poll();
});

test('a reorder keeps every assignment on its device and no seat changes hands by index', () => {
  const xbox = gamepad({ id: 'Xbox Wireless Controller', index: 0 });
  const dual = gamepad({ id: 'DualSense Wireless Controller', index: 1 });
  const { set, poll, input, adapter } = fixture(xbox, dual);
  poll(); // both pads are seen holding nothing
  setButton(xbox, 0, true); poll();
  setButton(xbox, 0, false); poll();
  setButton(dual, 2, true); poll();
  setButton(dual, 2, false); poll();
  const p1Before = adapter.seatStatus('p1').device, p2Before = adapter.seatStatus('p2').device;

  set([{ ...dual, index: 0 }, { ...xbox, index: 1 }]);
  assert.deepEqual(poll(), [], 'a reorder emits nothing and reassigns nobody');
  assert.deepEqual(adapter.seatStatus('p1').device, p1Before, 'p1 follows its device, not the index');
  assert.deepEqual(adapter.seatStatus('p2').device, p2Before);

  setButton(dual, 0, true); // the DualSense sits at index 0 now and still owns p2
  setButton(xbox, 2, true); // the Xbox sits at index 1 now and still owns p1
  poll();
  assert.deepEqual(presses(input('p1')), ['heavy']);
  assert.deepEqual(presses(input('p2')), ['light']);
  setButton(dual, 0, false);
  setButton(xbox, 2, false);
  poll();
});

test('disconnect loses only that seat; a reconnected pad needs an explicit press and held buttons stay swallowed', () => {
  const xbox = gamepad({ id: 'Xbox Wireless Controller', index: 0 });
  const dual = gamepad({ id: 'DualSense Wireless Controller', index: 1 });
  const { set, poll, input, adapter } = fixture(xbox, dual);
  poll(); // both pads are seen holding nothing
  setButton(xbox, 0, true); poll();
  setButton(xbox, 0, false); poll();
  setButton(dual, 2, true); poll();
  setButton(dual, 2, false); poll();

  setButton(dual, 3, true); // held while the pad vanishes
  set([xbox]);
  const events = poll();
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'seatLost');
  assert.equal((events[0] as { seat: string }).seat, 'p2', 'only the disconnected seat is reported lost');
  assert.equal((events[0] as { device: { kind: string } }).device.kind, 'pad');
  assert.deepEqual(adapter.seatStatus('p2'), { seat: 'p2', device: null, lost: true });
  assert.deepEqual(input('p2').events, []);
  assert.deepEqual(input('p2').held, { left: false, right: false, down: false, up: false, block: false }, 'the lost seat reads neutral');
  assert.equal(adapter.seatStatus('p1').lost, false);
  assert.deepEqual(input('p1').held, { left: false, right: false, down: false, up: false, block: false });

  // The pad comes back at the same slot still holding the button: no takeover, no phantom press.
  set([xbox, { ...dual, index: 1 }]);
  assert.deepEqual(poll(), []);
  assert.equal(adapter.seatStatus('p2').device, null, 'reconnect alone never assigns');
  assert.deepEqual(input('p2').events, [], 'a button held at reconnect stays suppressed');

  setButton(dual, 3, false);
  poll();
  setButton(dual, 3, true);
  assert.deepEqual(joins(poll()), ['p2'], 'an explicit fresh press joins again');
  assert.deepEqual(input('p2').events, [], 'the rejoin press is absorbed');
  setButton(dual, 3, false);
  poll();
  setButton(dual, 3, true);
  const after = poll();
  assert.deepEqual(after, []);
  assert.deepEqual(presses(input('p2')), ['rearKick'], 'after release the button acts');
  assert.equal(adapter.seatStatus('p2').lost, false);
  setButton(dual, 3, false);
  poll();
});

test('clear drops both seats and suppresses held keys until a real release', () => {
  const pad = gamepad({ index: 0 });
  const { adapter, poll, input } = fixture(pad);

  adapter.keyDown('KeyD'); // joins p1; the held direction is swallowed at join
  assert.ok(adapter.drainEvents().some(event => event.type === 'join'));
  assert.equal(input('p1').held.right, false, 'the direction held at join waits for a release');
  adapter.keyDown('KeyJ');
  poll();
  assert.deepEqual(presses(input('p1')), ['light']);
  adapter.keyUp('KeyJ');

  adapter.clear();
  assert.equal(input('p1').held.right, false, 'blur/pause drops held keys');
  adapter.keyDown('KeyD', true); // a browser auto-repeat of a still-held key is not a new press
  poll();
  assert.equal(input('p1').held.right, false);
  adapter.keyUp('KeyD');
  adapter.keyDown('KeyD');
  poll();
  assert.equal(input('p1').held.right, true, 'a real release re-arms the key');
  adapter.keyUp('KeyD');

  // A pad held through clear() waits for a release too.
  setButton(pad, 0, true); poll(); setButton(pad, 0, false); poll(); // joins p2
  setButton(pad, 14, true);
  poll();
  assert.equal(input('p2').held.left, true);
  adapter.clear();
  assert.equal(input('p2').held.left, false);
  setButton(pad, 14, false);
  poll();
  setButton(pad, 14, true);
  poll();
  assert.equal(input('p2').held.left, true, 'the pad direction needs release-then-press');
  setButton(pad, 14, false);
  poll();
});

test('a pad pause from either seat becomes one common request per frame', () => {
  const a = gamepad({ index: 0 });
  const b = gamepad({ id: 'DualSense Wireless Controller', index: 1 });
  const { poll, input } = fixture(a, b);
  poll(); // both pads are seen holding nothing
  setButton(a, 0, true); poll();
  setButton(a, 0, false); poll();
  setButton(b, 2, true); poll();
  setButton(b, 2, false); poll();

  setButton(a, 9, true);
  const events = poll();
  assert.deepEqual(events.filter(event => event.type === 'pauseRequest'), [{ type: 'pauseRequest' }]);
  assert.deepEqual(events.filter(event => event.type === 'join'), [], 'pause on an assigned pad joins nothing');
  setButton(a, 9, false);
  poll();

  setButton(a, 9, true);
  setButton(b, 9, true);
  assert.equal(poll().filter(event => event.type === 'pauseRequest').length, 1, 'two seats pausing together still make one request');
  setButton(a, 9, false);
  setButton(b, 9, false);
  assert.deepEqual(input('p1').events, []);
  assert.deepEqual(input('p2').events, []);
});

test('mixed devices work: keyboard p1 against a pad p2', () => {
  const pad = gamepad({ index: 0 });
  const { adapter, poll, input } = fixture(pad);
  adapter.keyDown('KeyJ');
  poll();
  adapter.keyUp('KeyJ');
  poll(); // the pad is seen holding nothing
  setButton(pad, 0, true);
  assert.deepEqual(joins(poll()), ['p2']);
  setButton(pad, 0, false);
  poll();

  adapter.keyDown('KeyD');
  setButton(pad, 14, true);
  setButton(pad, 0, true);
  poll();
  const p1 = input('p1'), p2 = input('p2');
  assert.equal(p1.held.right, true);
  assert.deepEqual(presses(p1), [], 'the keyboard never leaks into the pad seat');
  assert.equal(p2.held.left, true);
  assert.deepEqual(presses(p2), ['light']);
  adapter.keyUp('KeyD');
  setButton(pad, 14, false);
  setButton(pad, 0, false);
  poll();
});

test('an inactive adapter records nothing and joins nothing, but still loses a disconnected seat', () => {
  const pad = gamepad({ index: 0 });
  let list: Gamepad[] = [pad];
  let active = true;
  const adapter = createPairInput({ source: () => list, active: () => active });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  assert.equal(adapter.isActiveNow(), true);

  setButton(pad, 0, true);
  active = false;
  assert.deepEqual(poll(), [], 'no join while the host is inactive');
  adapter.keyDown('KeyJ');
  assert.deepEqual(adapter.drainEvents(), [], 'no keyboard join while inactive');
  adapter.keyUp('KeyJ');
  setButton(pad, 0, false);
  poll();
  active = true;
  setButton(pad, 0, true);
  assert.deepEqual(joins(poll()), ['p1']);
  setButton(pad, 0, false);
  poll();

  active = false;
  list = [];
  const events = poll();
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'seatLost', 'disconnects are still detected while inactive');
  assert.equal((events[0] as { seat: string }).seat, 'p1');
  assert.equal(adapter.seatStatus('p1').lost, true);
});

test('a paused rebind claims a free keyboard seat without turning the press into an attack', () => {
  const adapter = createPairInput({ active: () => false });
  adapter.setRebind(true);
  assert.equal(adapter.armClaim('KeyJ'), true);
  assert.equal(adapter.seatStatus('p1').device?.kind, 'keys');
  const sample = adapter.input('p1');
  assert.equal(sample.events.some(event => event.type === 'press'), false);
  assert.equal(adapter.handsReleased(), false);
  adapter.keyUp('KeyJ');
  assert.equal(adapter.handsReleased(), true);
  assert.equal(adapter.armClaim('KeyJ'), false, 'the seated group is not claimed again');
  assert.equal(adapter.seatStatus('p2').device, null);
});

test('the p2 keyboard group joins p2 even when it presses first', () => {
  const { adapter, input } = fixture();
  adapter.keyDown('Digit1');
  assert.deepEqual(joins(adapter.drainEvents()), ['p2']);
  assert.equal(adapter.seatStatus('p1').device, null);
  assert.equal(adapter.seatStatus('p2').device?.kind, 'keys');
  assert.deepEqual(input('p2').events, [], 'the join key is not a strike');
  adapter.keyUp('Digit1');
  adapter.keyDown('KeyJ');
  assert.deepEqual(joins(adapter.drainEvents()), ['p1']);
  adapter.keyUp('KeyJ');
});

test('a keyboard group does not take a seat a pad already owns', () => {
  const pad = gamepad({ index: 0 });
  const { adapter, poll } = fixture(pad);
  adapter.keyDown('KeyJ');
  adapter.drainEvents();
  adapter.keyUp('KeyJ');
  poll();
  setButton(pad, 0, true);
  assert.deepEqual(joins(poll()), ['p2'], 'the pad takes the free seat');
  setButton(pad, 0, false);
  poll();
  adapter.releaseSeat('p1');
  adapter.keyDown('Digit1');
  const declined = adapter.drainEvents();
  assert.equal(declined[0]?.type, 'declined');
  assert.equal(declined[0] && declined[0].type === 'declined' ? declined[0].reason : '', 'taken');
  assert.equal(adapter.seatStatus('p1').device, null, 'p2 keys never become p1');
  assert.equal(adapter.seatStatus('p2').device?.kind, 'pad');
  adapter.keyUp('Digit1');
});

test('menu mode joins and confirms without sampling combat, and pause still reports while inactive', () => {
  const pad = gamepad({ index: 0 });
  let list = [pad];
  const adapter = createPairInput({ source: () => list, active: () => false });
  adapter.setMenu(true);
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  assert.deepEqual(poll(), [], 'seeing the pad does not join it');
  setButton(pad, 0, true);
  assert.deepEqual(joins(poll()), ['p1']);
  assert.deepEqual(adapter.drainMenu(), [], 'the join press is not a confirm');
  assert.deepEqual(adapter.input('p1').events, []);
  setButton(pad, 0, false);
  poll();
  setButton(pad, 9, true);
  assert.equal(poll().filter(event => event.type === 'pauseRequest').length, 1);
  setButton(pad, 9, false);
  poll();
  setButton(pad, 0, true);
  poll();
  assert.equal(adapter.drainMenu()[0]?.confirm, true);
  assert.deepEqual(adapter.input('p1').events, [], 'menu confirm is not a strike');
  setButton(pad, 0, false);
  poll();
  list = [];
  assert.equal(poll()[0]?.type, 'seatLost');
});

test('a duplicate-id pad that leaves its index loses the seat instead of following the id', () => {
  const left = gamepad({ id: 'HJZ-045 Gamepad', index: 0 });
  const right = gamepad({ id: 'HJZ-045 Gamepad', index: 1 });
  const { set, poll, adapter } = fixture(left, right);
  poll();
  setButton(left, 0, true); poll();
  setButton(left, 0, false); poll();
  setButton(right, 2, true); poll();
  setButton(right, 2, false); poll();
  const p1 = adapter.seatStatus('p1').device;
  set([{ ...left, index: 0 }, { ...right, index: 2 }]);
  const events = poll();
  assert.equal(events.some(event => event.type === 'seatLost' && event.seat === 'p2'), true);
  assert.deepEqual(adapter.seatStatus('p1').device, p1);
  assert.equal(adapter.seatStatus('p2').lost, true);
  assert.equal(adapter.seatStatus('p2').device, null);
  setButton(right, 2, true);
  assert.deepEqual(joins(poll()), ['p2'], 'a fresh press reclaims the lost seat');
});

test('a menu d-pad down is one move edge', () => {
  const pad = gamepad({ index: 0 });
  const adapter = createPairInput({ source: () => [pad], active: () => false });
  adapter.setMenu(true);
  const poll = (): void => { adapter.pollPads(); };
  poll();
  setButton(pad, 0, true); poll();
  setButton(pad, 0, false); poll();
  adapter.drainEvents();
  adapter.drainMenu();
  setButton(pad, 13, true);
  poll();
  assert.equal(adapter.drainMenu()[0]?.down, true);
  setButton(pad, 13, false);
});

test('two menu confirms in one poll are one transition', () => {
  assert.deepEqual(settleMenuPulses([
    { seat: 'p1', confirm: true, cancel: false, left: false, right: true, up: false, down: false },
    { seat: 'p2', confirm: true, cancel: false, left: true, right: false, up: false, down: false },
  ]), { move: 0, confirm: true, cancel: false });
});

test('an abort frees both seats and stops the adapter', () => {
  const controller = new AbortController();
  const pad = gamepad({ index: 0 });
  const adapter = createPairInput({ source: () => [pad], signal: controller.signal });
  adapter.keyDown('KeyJ');
  adapter.pollPads();
  assert.ok(adapter.seatStatus('p1').device !== null);
  controller.abort();
  assert.deepEqual(adapter.seatStatuses().map(status => status.device), [null, null]);
  adapter.keyDown('KeyJ');
  adapter.pollPads();
  assert.equal(adapter.seatStatus('p1').device, null, 'an aborted adapter records nothing');
  assert.deepEqual(adapter.drainEvents(), []);
});

test('the static group tables are the flattened defaults', () => {
  assert.deepEqual(P1_KEYS, keyboardCodeMap(DEFAULT_KEYBOARD_P1));
  assert.deepEqual(P2_KEYS, keyboardCodeMap(DEFAULT_KEYBOARD_P2));
  for (const action of KEYBOARD_ACTIONS) {
    assert.ok(Object.values(P1_KEYS).includes(action), `P1 binds ${action}`);
    assert.ok(Object.values(P2_KEYS).includes(action), `P2 binds ${action}`);
  }
});

test('a saved profile remaps the live seats: the new key strikes and the old key goes silent', () => {
  const p1 = { ...DEFAULT_KEYBOARD_P1, light: ['KeyO'] as readonly string[] };
  const p2 = { ...DEFAULT_KEYBOARD_P2, block: ['NumpadEnter'] as readonly string[] };
  const adapter = createPairInput({ keys: () => ({ 'keys-p1': keyboardCodeMap(p1), 'keys-p2': keyboardCodeMap(p2) }) });
  adapter.setCombat(true);
  adapter.claimKeyboard('p1');
  adapter.claimKeyboard('p2');
  adapter.keyDown('KeyO');
  assert.ok(presses(adapter.input('p1')).includes('light'), 'the rebound light strikes');
  adapter.keyUp('KeyO');
  adapter.keyDown('KeyJ');
  assert.deepEqual(adapter.input('p1').events, [], 'the old key no longer drives the seat');
  adapter.keyUp('KeyJ');
  adapter.keyDown('NumpadEnter');
  assert.equal(adapter.input('p2').held.block, true, 'the rebound P2 block holds');
  adapter.keyUp('NumpadEnter');
  adapter.keyDown('Numpad5');
  assert.equal(adapter.input('p2').held.block, false, 'the replaced key is gone');
  adapter.keyUp('Numpad5');
});

test('a saved pad layout drives each seat: the rebound P2 button strikes and P1 keeps its own', () => {
  const xbox = gamepad({ id: 'Xbox Wireless Controller', index: 0 });
  const dual = gamepad({ id: 'DualSense Wireless Controller', index: 1 });
  let profiles = { p1: DEFAULT_PAD_PROFILE, p2: DEFAULT_PAD_PROFILE };
  const list = [xbox, dual];
  const adapter = createPairInput({ source: () => list, pads: () => profiles });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };

  poll();
  setButton(xbox, 0, true); poll();
  setButton(xbox, 0, false); poll();
  setButton(dual, 0, true); poll();
  setButton(dual, 0, false); poll();
  assert.deepEqual(adapter.seatStatus('p1').device, { kind: 'pad', uid: adapter.seatStatus('p1').device ? (adapter.seatStatus('p1').device as { uid: number }).uid : 0 });
  assert.equal(adapter.seatStatus('p2').device?.kind, 'pad');
  assert.ok(adapter.padSnapshotOf('p1'), 'the seated pad exposes its snapshot');
  assert.equal(adapter.padSnapshotOf('p1')!.status, 'ready');

  // The P2 seat remaps light onto LT; the provider change reaches the next poll.
  setButton(dual, 6, true); poll();
  assert.equal(adapter.input('p2').jump, true, 'the trigger holds a jump under the old layout');
  profiles = { p1: DEFAULT_PAD_PROFILE, p2: normalizePadProfile({ light: [6] }, DEFAULT_PAD_PROFILE) };
  poll();
  assert.deepEqual(presses(adapter.input('p2')), [], 'the layout change swallows the held button');
  poll();
  assert.equal(adapter.input('p2').jump, false, 'the old action stops holding under the new layout');
  setButton(dual, 6, false); poll();
  setButton(dual, 6, true); poll();
  assert.deepEqual(presses(adapter.input('p2')), ['light'], 'light now lives on the P2 trigger');
  setButton(dual, 6, false); poll();
  setButton(dual, 0, true); poll();
  assert.deepEqual(presses(adapter.input('p2')), [], 'the old P2 button drives nothing');
  setButton(dual, 0, false); poll();

  setButton(xbox, 6, true); poll();
  assert.equal(adapter.input('p1').jump, true, 'P1 keeps the default trigger jump');
  setButton(xbox, 6, false); poll();
  setButton(xbox, 0, true); poll();
  assert.deepEqual(presses(adapter.input('p1')), ['light'], 'P1 keeps its own layout');
  setButton(xbox, 0, false); poll();
});

test('menus confirm on the physical buttons whatever the seat profile assigns', () => {
  const pad = gamepad({ index: 0 });
  // The realistic post-override layout: light took LT from jump, the back kick
  // took RB, and the physical South/East buttons drive no combat action.
  const profiles = {
    p1: normalizePadProfile({ light: [6], leadKick: [5], jump: [0], block: [4] }, DEFAULT_PAD_PROFILE),
    p2: DEFAULT_PAD_PROFILE,
  };
  const adapter = createPairInput({ source: () => [pad], pads: () => profiles, active: () => false });
  adapter.setMenu(true);
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  poll();
  setButton(pad, 0, true);
  assert.deepEqual(joins(poll()), ['p1']);
  assert.deepEqual(adapter.drainMenu(), [], 'the join press is not a confirm');
  setButton(pad, 0, false);
  poll();
  setButton(pad, 0, true);
  poll();
  assert.equal(adapter.drainMenu()[0]?.confirm, true, 'South confirms while light lives on LT');
  setButton(pad, 0, false);
  poll();
  setButton(pad, 1, true);
  poll();
  assert.equal(adapter.drainMenu()[0]?.cancel, true, 'East cancels while the back kick lives on RB');
  setButton(pad, 1, false);
  poll();
  setButton(pad, 6, true);
  poll();
  assert.deepEqual(adapter.drainMenu(), [], 'the rebound trigger confirms nothing in a menu');
  setButton(pad, 6, false);
  poll();
});

test('a held combat button waits for a release when the layer flips to the menu and back', () => {
  const pad = gamepad({ index: 0 });
  const profiles = { p1: normalizePadProfile({ light: [6] }, DEFAULT_PAD_PROFILE), p2: DEFAULT_PAD_PROFILE };
  const adapter = createPairInput({ source: () => [pad], pads: () => profiles });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  poll();
  setButton(pad, 0, true);
  poll();
  setButton(pad, 0, false);
  poll();

  // Combat samples: LT is the seat's light and strikes.
  setButton(pad, 6, true);
  poll();
  assert.deepEqual(presses(adapter.input('p1')), ['light'], 'LT strikes under the seat layout');
  // The menu opens while LT is still held: the flip swallows it.
  adapter.setCombat(false);
  adapter.setMenu(true);
  poll();
  assert.deepEqual(adapter.input('p1').events, [], 'the held trigger does not strike in menu mode');
  assert.deepEqual(adapter.drainMenu(), [], 'the held trigger does not confirm');
  setButton(pad, 6, false);
  poll();

  // Back to combat: a front pressed after the last menu read acts at the
  // flip (#357); a hold the menu read observed waits for a release.
  adapter.setCombat(true);
  adapter.setMenu(false);
  setButton(pad, 0, true);
  poll();
  assert.deepEqual(adapter.drainMenu(), []);
  assert.equal(adapter.input('p1').jump, true, 'a front pressed after the last menu read acts at the flip');
  setButton(pad, 0, false);
  poll();

  adapter.setCombat(false);
  adapter.setMenu(true);
  setButton(pad, 0, true);
  poll(); // the menu reads the hold
  assert.equal(adapter.drainMenu()[0]?.confirm, true, 'the menu still confirms on South');
  adapter.setCombat(true);
  adapter.setMenu(false);
  poll();
  assert.equal(adapter.input('p1').jump, false, 'the button held at the last menu read does not act');
  setButton(pad, 0, false);
  poll();
  setButton(pad, 0, true);
  poll();
  assert.equal(adapter.input('p1').jump, true, 'a fresh press after release acts');
  setButton(pad, 0, false);
  poll();
  setButton(pad, 6, true);
  poll();
  assert.deepEqual(presses(adapter.input('p1')), ['light'], 'a fresh trigger press strikes after the flips');
  setButton(pad, 6, false);
  poll();
});

test('a seat-scoped capture records only that seat pad and the other seat keeps fighting', () => {
  const xbox = gamepad({ id: 'Xbox Wireless Controller', index: 0 });
  const dual = gamepad({ id: 'DualSense Wireless Controller', index: 1 });
  const list = [xbox, dual];
  const adapter = createPairInput({ source: () => list, active: () => true });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };

  poll();
  setButton(xbox, 0, true); poll();
  setButton(xbox, 0, false); poll();
  setButton(dual, 0, true); poll();
  setButton(dual, 0, false); poll();

  const seen: number[] = [];
  assert.ok(armPadCapture('p2', button => seen.push(button)));
  poll(); // the arming baseline: nothing held
  setButton(dual, 5, true); poll();
  assert.deepEqual(seen, [5], 'the P2 pad front records');
  setButton(dual, 5, false); poll();
  setButton(xbox, 2, true); poll();
  assert.deepEqual(seen, [5], 'the P1 pad never feeds a P2 capture');
  assert.deepEqual(presses(adapter.input('p1')), ['heavy'], 'the other seat keeps fighting during the capture');
  setButton(xbox, 2, false); poll();
  assert.equal(padCaptureActive(), false, 'the capture resolved with one button');
});

test('a fresh press between the last menu read and the first combat poll strikes (#357)', () => {
  const p1 = gamepad({ id: 'Xbox Wireless Controller', index: 0 });
  const p2 = gamepad({ id: 'DualSense Wireless Controller', index: 1 });
  const profiles = { p1: DEFAULT_PAD_PROFILE, p2: normalizePadProfile({ light: [6] }, DEFAULT_PAD_PROFILE) };
  const adapter = createPairInput({ source: () => [p1, p2], pads: () => profiles });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  poll();
  setButton(p1, 0, true); poll();
  setButton(p1, 0, false); poll();
  setButton(p2, 0, true); poll();
  setButton(p2, 0, false); poll();

  // Both seats pause into the menu and the last menu read stays neutral.
  adapter.setCombat(false);
  adapter.setMenu(true);
  poll();

  // The resume flips the layer; fronts pressed before the first combat poll
  // are fresh: the rebound P2 light on LT and P1's own South both strike.
  adapter.setCombat(true);
  adapter.setMenu(false);
  setButton(p2, 6, true);
  setButton(p1, 0, true);
  poll();
  assert.deepEqual(presses(adapter.input('p2')), ['light'], 'the fresh P2 trigger strikes at the first combat poll');
  assert.deepEqual(presses(adapter.input('p1')), ['light'], 'the fresh P1 front strikes at the first combat poll');
  setButton(p2, 6, false);
  setButton(p1, 0, false);
  poll();

  setButton(p2, 6, true);
  poll();
  assert.deepEqual(presses(adapter.input('p2')), ['light'], 'the second press after release strikes');
  setButton(p2, 6, false);
  poll();
});

test('a button held across resume waits for a release, then strikes again (#357)', () => {
  const pad = gamepad({ index: 0 });
  const profiles = { p1: normalizePadProfile({ light: [6] }, DEFAULT_PAD_PROFILE), p2: DEFAULT_PAD_PROFILE };
  const adapter = createPairInput({ source: () => [pad], pads: () => profiles });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  poll();
  setButton(pad, 0, true); poll();
  setButton(pad, 0, false); poll();
  adapter.input('p1');

  adapter.setCombat(false);
  adapter.setMenu(true);
  setButton(pad, 6, true); // LT is held while paused
  poll(); // the menu read observes the hold; it confirms nothing
  assert.deepEqual(adapter.drainMenu(), []);
  adapter.setCombat(true);
  adapter.setMenu(false);
  poll();
  assert.deepEqual(adapter.drainMenu(), [], 'the resumed layer consumes no menu edges');
  assert.deepEqual(presses(adapter.input('p1')), [], 'the hold carried across resume does not strike');
  setButton(pad, 6, false);
  poll();
  setButton(pad, 6, true);
  poll();
  assert.deepEqual(presses(adapter.input('p1')), ['light'], 'the second press after release strikes');
  setButton(pad, 6, false);
  poll();
});

test('a layout swapped during pause keeps trigger hysteresis with the physical trigger (#371)', () => {
  const pad = gamepad({ index: 0 });
  let profiles = { p1: DEFAULT_PAD_PROFILE, p2: DEFAULT_PAD_PROFILE };
  const adapter = createPairInput({ source: () => [pad], pads: () => profiles });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  poll();
  setButton(pad, 0, true); poll();
  setButton(pad, 0, false); poll();

  // LT holds a real jump; RT rests in the band between the thresholds.
  setTrigger(pad, 6, 0.8);
  poll();
  const joined = adapter.input('p1');
  assert.deepEqual(presses(joined), [], 'the trigger front is a jump, not a press button');
  assert.equal(joined.jump, true, 'LT rises into a real jump under the default layout');
  setTrigger(pad, 7, 0.30);
  poll();
  const idle = adapter.input('p1');
  assert.equal(idle.jump, false, 'RT in the band jumps nowhere');

  // Pause, swap the feet in the saved layout, and resume: the physical input never moves.
  adapter.setCombat(false);
  adapter.setMenu(true);
  poll();
  profiles = { p1: normalizePadProfile({ jump: [7], dodge: [6] }, DEFAULT_PAD_PROFILE), p2: DEFAULT_PAD_PROFILE };
  adapter.setCombat(true);
  adapter.setMenu(false);
  poll();
  const resumed = adapter.input('p1');
  assert.deepEqual(presses(resumed), [], 'the resume invents no press from the carried holds');
  assert.equal(resumed.jump, false, 'the band RT invents no fresh jump across the swap');
  assert.equal(resumed.dodge, false, 'the carried LT hold waits for a release');

  // The carried hold releases and a fresh LT press strikes as the new dodge.
  setTrigger(pad, 6, 0);
  poll();
  setTrigger(pad, 6, 0.5);
  poll();
  const dodged = adapter.input('p1');
  assert.deepEqual(presses(dodged), [], 'the fresh LT press is a dodge, not a press button');
  assert.equal(dodged.dodge, true, 'the fresh LT press strikes as the new dodge');
  setTrigger(pad, 6, 0);
  poll();

  // A genuine RT press jumps under the new layout.
  setTrigger(pad, 7, 0.5);
  poll();
  assert.equal(adapter.input('p1').jump, true, 'the fresh RT press strikes as jump');
  setTrigger(pad, 7, 0);
  poll();
});

test('a fresh direction front walks at the flip and a held direction masks one read (#357)', () => {
  const pad = gamepad({ index: 0 });
  const profiles = { p1: normalizePadProfile({ light: [6] }, DEFAULT_PAD_PROFILE), p2: DEFAULT_PAD_PROFILE };
  const adapter = createPairInput({ source: () => [pad], pads: () => profiles });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  poll();
  setButton(pad, 0, true); poll();
  setButton(pad, 0, false); poll();
  adapter.input('p1');

  adapter.setCombat(false);
  adapter.setMenu(true);
  poll(); // neutral last menu read
  setButton(pad, 14, true); // D-pad left pressed after the last menu read
  adapter.setCombat(true);
  adapter.setMenu(false);
  poll();
  assert.equal(adapter.input('p1').held.left, true, 'a fresh direction front walks at the first combat poll');
  setButton(pad, 14, false);
  poll();

  adapter.setCombat(false);
  adapter.setMenu(true);
  setButton(pad, 14, true);
  poll(); // the menu read sees the hold
  assert.equal(adapter.drainMenu()[0]?.left, true, 'the menu still steps on a rising direction');
  adapter.setCombat(true);
  adapter.setMenu(false);
  poll();
  assert.equal(adapter.input('p1').held.left, false, 'the held direction is masked at the flip read');
  poll();
  assert.equal(adapter.input('p1').held.left, true, 'the still-held direction follows after the masked read');
  setButton(pad, 14, false);
  poll();
});

test('a fresh trigger front strikes while the resume confirm is still held (#370)', () => {
  // The post-override layout from the report: light took LT and jump took
  // South, so the resume button keeps driving a combat action.
  const pad = gamepad({ index: 0 });
  const profiles = {
    p1: normalizePadProfile({ light: [6], jump: [0] }, DEFAULT_PAD_PROFILE),
    p2: DEFAULT_PAD_PROFILE,
  };
  const adapter = createPairInput({ source: () => [pad], pads: () => profiles });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  poll();
  setButton(pad, 0, true); poll();
  setButton(pad, 0, false); poll();
  adapter.input('p1');

  // The pause menu reads the South press as the resume confirm and the host
  // clears the adapter on the way out; the button stays held.
  adapter.setCombat(false);
  adapter.setMenu(true);
  poll();
  adapter.drainMenu();
  setButton(pad, 0, true);
  poll();
  assert.equal(adapter.drainMenu()[0]?.confirm, true, 'the menu confirms the resume on South');
  adapter.clear();
  adapter.setCombat(true);
  adapter.setMenu(false);
  setButton(pad, 6, true); // LT front after the last menu read, South still held
  poll();
  assert.deepEqual(presses(adapter.input('p1')), ['light'], 'the fresh trigger strikes while the resume button holds');
  const frame = adapter.input('p1');
  assert.equal(frame.jump, false, 'the held South fires no jump');
  assert.deepEqual(adapter.padSnapshotOf('p1')!.actions, ['light'], 'the held South holds no action under the combat layout');
  poll();
  assert.deepEqual(presses(adapter.input('p1')), [], 'the held trigger does not repeat the strike');
  setButton(pad, 6, false);
  poll();
  assert.deepEqual(adapter.input('p1').events, [], 'releasing the trigger keeps the carried South silent');
  setButton(pad, 0, false);
  poll();
  setButton(pad, 0, true);
  poll();
  assert.equal(adapter.input('p1').jump, true, 'a fresh press of the resume button acts after release');
  setButton(pad, 0, false);
  poll();
});

test('the held resume press still waits for a release under the default layout (#370)', () => {
  const pad = gamepad({ index: 0 });
  const profiles = { p1: DEFAULT_PAD_PROFILE, p2: DEFAULT_PAD_PROFILE };
  const adapter = createPairInput({ source: () => [pad], pads: () => profiles });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  poll();
  setButton(pad, 0, true); poll();
  setButton(pad, 0, false); poll();
  adapter.input('p1');

  adapter.setCombat(false);
  adapter.setMenu(true);
  setButton(pad, 0, true);
  poll();
  assert.equal(adapter.drainMenu()[0]?.confirm, true, 'the menu confirms the resume on South');
  adapter.clear();
  adapter.setCombat(true);
  adapter.setMenu(false);
  poll();
  const frame = adapter.input('p1');
  assert.deepEqual(frame.events, [], 'the held resume press does not strike light');
  assert.deepEqual(adapter.padSnapshotOf('p1')!.actions, [], 'the carried hold holds nothing');
  setButton(pad, 0, false);
  poll();
  setButton(pad, 0, true);
  poll();
  assert.deepEqual(presses(adapter.input('p1')), ['light'], 'a fresh press after release strikes');
  setButton(pad, 0, false);
  poll();
});

test('a resume without a pad press leaves the pad free to strike at once (#370)', () => {
  const pad = gamepad({ index: 0 });
  const profiles = { p1: normalizePadProfile({ light: [6] }, DEFAULT_PAD_PROFILE), p2: DEFAULT_PAD_PROFILE };
  const adapter = createPairInput({ source: () => [pad], pads: () => profiles });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  poll();
  setButton(pad, 0, true); poll();
  setButton(pad, 0, false); poll();
  adapter.input('p1');

  // The mouse resumes, so the last menu read stays neutral and the adapter
  // still clears on the way out.
  adapter.setCombat(false);
  adapter.setMenu(true);
  poll();
  assert.deepEqual(adapter.drainMenu(), []);
  adapter.clear();
  adapter.setCombat(true);
  adapter.setMenu(false);
  setButton(pad, 6, true);
  poll();
  assert.deepEqual(presses(adapter.input('p1')), ['light'], 'the fresh trigger strikes after a mouse resume');
  setButton(pad, 6, false);
  poll();
});

test('an alias pair strikes through the fresh button while the other alias holds across resume (#370)', () => {
  const pad = gamepad({ index: 0 });
  const profiles = { p1: normalizePadProfile({ light: [6, 0] }, DEFAULT_PAD_PROFILE), p2: DEFAULT_PAD_PROFILE };
  const adapter = createPairInput({ source: () => [pad], pads: () => profiles });
  const poll = (): PairEvent[] => {
    adapter.pollPads();
    return adapter.drainEvents();
  };
  poll();
  setButton(pad, 0, true); poll();
  setButton(pad, 0, false); poll();
  adapter.input('p1');

  adapter.setCombat(false);
  adapter.setMenu(true);
  setButton(pad, 0, true);
  poll();
  assert.equal(adapter.drainMenu()[0]?.confirm, true, 'the menu confirms the resume on South');
  adapter.clear();
  adapter.setCombat(true);
  adapter.setMenu(false);
  setButton(pad, 6, true); // LT presses after the last menu read, South still held
  poll();
  assert.deepEqual(presses(adapter.input('p1')), ['light'], 'the fresh LT alias strikes while the South alias holds');
  setButton(pad, 6, false);
  setButton(pad, 0, false);
  poll();

  // The mirror: LT holds into the menu and South presses after the flip.
  adapter.setCombat(false);
  adapter.setMenu(true);
  setButton(pad, 6, true);
  poll();
  assert.deepEqual(adapter.drainMenu(), [], 'the LT hold confirms nothing in the menu');
  adapter.clear();
  adapter.setCombat(true);
  adapter.setMenu(false);
  setButton(pad, 0, true);
  poll();
  assert.deepEqual(presses(adapter.input('p1')), ['light'], 'the fresh South alias strikes while the LT alias holds');
  setButton(pad, 0, false);
  setButton(pad, 6, false);
  poll();
});

test('the screen touch panel claims one seat, drives it and never joins by itself (#455)', () => {
  const { adapter, input } = fixture();
  adapter.setCpuSeat('p2');

  // Without a claim the panel owns nothing: a finger reaches no seat.
  adapter.touchDown(1, 'right');
  assert.deepEqual(input('p1').events, []);
  assert.equal(input('p1').held.right, false);
  adapter.touchUp(1);
  assert.equal(adapter.touchSeat(), null);

  assert.equal(adapter.claimTouch('p2'), false, 'the CPU seat takes no device');
  assert.equal(adapter.claimTouch('p1'), true);
  assert.deepEqual(adapter.drainEvents(), [{ type: 'join', seat: 'p1', device: { kind: 'touch' } }]);
  assert.equal(adapter.touchSeat(), 'p1');
  assert.equal(adapter.claimTouch('p1'), true, 'the seated panel answers its own claim');
  assert.equal(adapter.claimTouch('p2'), false, 'one screen drives one seat');
  assert.deepEqual(adapter.seatStatuses().map(status => status.device?.kind ?? null), ['touch', null]);

  // Two fingers at once: the held direction and the strike belong to the same seat.
  adapter.touchDown(1, 'right');
  adapter.touchDown(2, 'light');
  const sample = input('p1');
  assert.equal(sample.held.right, true);
  assert.deepEqual(presses(sample), ['light']);
  assert.deepEqual(input('p2').events, [], 'the panel never reaches the other seat');
  assert.equal(input('p2').held.right, false);
  adapter.touchUp(1);
  assert.equal(input('p1').held.right, false, 'the released finger lets go');
  adapter.touchUp(2);
  assert.equal(adapter.touchUp(2), undefined, 'an unknown pointer id releases nothing');
  assert.deepEqual(input('p1').events.filter(event => event.type !== 'directions'), []);

  // One-shot requests and direct macros keep their own paths.
  adapter.touchDown(3, 'jump');
  adapter.touchDown(4, 'dodge');
  const oneShot = input('p1');
  assert.equal(oneShot.jump, true);
  assert.equal(oneShot.dodge, true);
  assert.equal(input('p1').jump, false, 'one-shot requests are consumed');
  adapter.touchUp(3);
  adapter.touchUp(4);
  adapter.touchDown(5, 'doublePiston');
  assert.deepEqual(input('p1').events.filter(event => event.type === 'attack'), [{ type: 'attack', kind: 'doublePiston' }]);
  adapter.touchUp(5);

  // The keyboard group finds no free seat: the panel owns p1 and p2 is the CPU slot.
  adapter.keyDown('KeyJ');
  const declined = adapter.drainEvents();
  assert.equal(declined[0]?.type, 'declined');
  assert.equal(declined[0] && declined[0].type === 'declined' ? declined[0].reason : '', 'full');
  adapter.keyUp('KeyJ');
  assert.deepEqual(adapter.seatStatuses().map(status => status.device?.kind ?? null), ['touch', null]);

});

test('a dodge press keeps the directions of its edge on every seat device (#770)', () => {
  const neutral = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });
  // Keyboard: the press lands from neutral and the direction arrives before the sample.
  const keys = fixture();
  keys.adapter.keyDown('KeyJ'); keys.adapter.drainEvents(); keys.adapter.keyUp('KeyJ');
  keys.adapter.keyDown('KeyU');
  keys.adapter.keyDown('KeyD');
  const late = keys.input('p1');
  assert.equal(late.dodge, true);
  assert.equal(late.held.right, true, 'the consuming step holds the late direction');
  assert.deepEqual(late.dodgeContext, neutral(), 'the press keeps the neutral frame it was made in');
  assert.equal(keys.input('p1').dodge, false, 'one-shot consumed');
  keys.adapter.keyUp('KeyU'); keys.adapter.keyUp('KeyD');

  // Keyboard: the direction leaves before the sample, the captured edge stays forward.
  keys.adapter.keyDown('KeyD');
  keys.adapter.keyDown('KeyU');
  keys.adapter.keyUp('KeyD');
  const released = keys.input('p1');
  assert.equal(released.dodge, true);
  assert.equal(released.held.right, false, 'the consuming step holds no direction');
  assert.deepEqual(released.dodgeContext, { ...neutral(), right: true }, 'the release cannot redefine the press');
  keys.adapter.keyUp('KeyU');

  // A held key never re-presses: only the real front is a fresh press.
  keys.adapter.keyDown('KeyU');
  assert.equal(keys.input('p1').dodge, true, 'a fresh press still asks once');
  keys.adapter.keyDown('KeyU', true);
  keys.adapter.keyDown('KeyU', true);
  assert.equal(keys.input('p1').dodge, false, 'auto-repeat holds invent no fresh press');
  keys.adapter.keyUp('KeyU');

  // Touch: the panel's dodge button captures the directions held at its contact.
  const panel = fixture();
  panel.adapter.claimTouch('p1');
  panel.adapter.drainEvents();
  panel.adapter.touchDown(1, 'right');
  panel.adapter.touchDown(2, 'dodge');
  const touch = panel.input('p1');
  assert.equal(touch.dodge, true);
  assert.equal(touch.held.right, true);
  assert.deepEqual(touch.dodgeContext, { ...neutral(), right: true });
  panel.adapter.touchUp(1);
  panel.adapter.touchUp(2);

  // Pad: a Standard-mapped sample captures the directions of the same poll.
  const pad = gamepad();
  const pads = fixture(pad);
  pads.poll();
  setButton(pad, 0, true); pads.poll();
  setButton(pad, 0, false); pads.poll();
  setButton(pad, 15, true);
  setButton(pad, 7, true);
  pads.poll();
  const padSample = pads.input('p1');
  assert.equal(padSample.dodge, true, 'the RT front is the dodge');
  assert.equal(padSample.held.right, true);
  assert.deepEqual(padSample.dodgeContext, { ...neutral(), right: true });
  // The direction leaves before the sample: the captured edge stays forward.
  setButton(pad, 15, false);
  pads.poll();
  const padReleased = pads.input('p1');
  assert.equal(padReleased.dodge, false, 'one dodge front, one request');
  assert.equal(padReleased.held.right, false, 'the pad direction really left');
  // The press made without the direction stays neutral.
  setButton(pad, 7, false); pads.poll();
  setButton(pad, 15, true); pads.poll();
  setButton(pad, 15, false);
  setButton(pad, 7, true);
  pads.poll();
  const padLate = pads.input('p1');
  assert.equal(padLate.dodge, true, 'the fresh front asks again');
  assert.deepEqual(padLate.dodgeContext, neutral(), 'the press made without the direction stays neutral');
});

test('a touch seat keeps its device through clear, gates the resume and records nothing outside combat (#455)', () => {
  const { adapter, input } = fixture();
  adapter.claimTouch('p1');
  adapter.drainEvents();

  // A finger still down blocks the resume and the released-hands gate.
  assert.equal(adapter.handsReleased(), true);
  assert.equal(adapter.resumeSafe(), true);
  adapter.touchDown(1, 'light');
  assert.equal(adapter.handsReleased(), false);
  assert.equal(adapter.resumeSafe(), false, 'a held panel button always blocks the resume');
  adapter.touchUp(1);
  assert.equal(adapter.handsReleased(), true);
  assert.equal(adapter.resumeSafe(), true);

  // Pause clears the held pointers and keeps the seat.
  adapter.touchDown(1, 'left');
  adapter.clear();
  assert.equal(input('p1').held.left, false);
  assert.equal(adapter.touchSeat(), 'p1', 'the panel survives a pause and a rematch');
  adapter.touchUp(1);

  // Menu mode records the hold but no combat events or menu edges.
  adapter.setCombat(false);
  adapter.setMenu(true);
  adapter.touchDown(2, 'right');
  adapter.touchDown(3, 'heavy');
  assert.deepEqual(input('p1').events, []);
  assert.deepEqual(adapter.drainMenu(), [], 'the panel never answers a menu');
  assert.equal(input('p1').held.right, true, 'the hold itself stays visible');
  adapter.touchUp(2);
  adapter.touchUp(3);
  adapter.setCombat(true);
  adapter.setMenu(false);
  adapter.touchDown(4, 'heavy');
  assert.deepEqual(presses(input('p1')), ['heavy'], 'a fresh press acts after the layer flips back');
  adapter.touchUp(4);

  // Marking the seat CPU releases the panel with everything else it holds.
  adapter.setCpuSeat('p1');
  assert.equal(adapter.touchSeat(), null);
  adapter.touchDown(5, 'light');
  assert.deepEqual(input('p1').events, []);
  adapter.touchUp(5);
});

test('a finger held across pause keeps gating the resume until the pointer frees (#464)', () => {
  const { adapter, input } = fixture();
  adapter.claimTouch('p1');
  adapter.drainEvents();

  // Two fingers walk and strike; the pause suspends the combat input.
  adapter.touchDown(1, 'left');
  adapter.touchDown(2, 'light');
  const live = input('p1');
  assert.equal(live.held.left, true);
  assert.deepEqual(presses(live), ['light']);

  adapter.suspend();
  adapter.setCombat(false);
  adapter.setMenu(true);
  // The queued press is gone; the hold itself stays visible, the way a menu
  // read sees a seated hold (#455). Nothing replays: the host clears on resume
  // and the gate below only opens once the fingers are up.
  const suspended = input('p1');
  assert.deepEqual(presses(suspended), [], 'the suspended round replays no queued press');
  assert.equal(suspended.held.left, true, 'the hold itself stays visible while the finger is down');
  assert.deepEqual(adapter.drainMenu(), [], 'the panel never answers a menu');

  // The pointer records stay: the still-down fingers keep the resume blocked.
  assert.equal(adapter.resumeSafe(), false, 'a finger held across the pause blocks the resume');
  assert.equal(adapter.handsReleased(), false);
  assert.equal(adapter.touchSeat(), 'p1', 'the panel keeps its seat through the pause');

  // Each release frees its share of the gate; the last one opens the resume.
  adapter.touchUp(1);
  assert.equal(adapter.resumeSafe(), false, 'the second finger still holds');
  adapter.touchUp(2);
  assert.equal(adapter.resumeSafe(), true, 'the released hands open the resume');
  assert.equal(adapter.handsReleased(), true);

  // A finger pressed during the pause records for the gate and strikes nothing.
  adapter.touchDown(3, 'heavy');
  assert.equal(adapter.resumeSafe(), false, 'a finger pressed during the pause blocks again');
  assert.deepEqual(input('p1').events, [], 'a paused press queues no strike');
  assert.deepEqual(adapter.drainMenu(), [], 'a paused press confirms nothing');
  adapter.touchUp(3);
  assert.equal(adapter.resumeSafe(), true);

  // The full clear keeps its round-start contract: held pointers are dropped.
  adapter.touchDown(4, 'block');
  adapter.clear();
  assert.equal(adapter.resumeSafe(), true, 'the round-start clear drops held pointers');
  adapter.touchUp(4);
});

test('the pause samples the touch pointers whose clicks the card must consume (#476)', () => {
  const { adapter } = fixture();
  adapter.claimTouch('p1');
  adapter.drainEvents();

  assert.deepEqual(adapter.heldTouchPointers(), [], 'an idle panel samples nothing');
  adapter.touchDown(1, 'left');
  adapter.touchTapDown(2, 'leadKick');
  assert.deepEqual(adapter.heldTouchPointers(), [1, 2], 'a held control and a pending tap sample together');
  adapter.touchUp(1);
  adapter.touchTapCancel(2);
  assert.deepEqual(adapter.heldTouchPointers(), [], 'a release or a cancellation frees its pointer');

  adapter.touchDown(3, 'block');
  adapter.suspend();
  assert.deepEqual(adapter.heldTouchPointers(), [3], 'the pause-side clear keeps the still-down pointer');
  adapter.touchUp(3);
  assert.deepEqual(adapter.heldTouchPointers(), [], 'the lift empties the sample');

  adapter.touchDown(4, 'heavy');
  adapter.clear();
  assert.deepEqual(adapter.heldTouchPointers(), [], 'the round-start clear drops held pointers');
  adapter.touchTapDown(5, 'light');
  adapter.touchTapCancel(5);

  // A panel without a seat records nothing to sample.
  adapter.setCpuSeat('p1');
  adapter.touchDown(6, 'block');
  assert.deepEqual(adapter.heldTouchPointers(), [], 'a seatless panel samples nothing');
  adapter.touchUp(6);
});

test('a deferred technique tap resolves against the chord held at its press, in both release orders (#471)', () => {
  const { adapter, input } = fixture();
  adapter.claimTouch('p1');
  adapter.drainEvents();

  // The report's gesture: hold Down, press the deferred Front Leg, hold both.
  adapter.touchDown(1, 'down');
  assert.equal(input('p1').held.down, true, 'the held finger crouches at once');
  const chord = adapter.heldFrameOf('p1');
  assert.equal(chord.down, true, 'the tap captures the chord at its pointerdown');

  // Chrome delivered the Down release first: the live frame is already neutral
  // when the tap commits, and the captured chord must still decide the move.
  adapter.touchUp(1);
  adapter.touchTapDown(2, 'leadKick', chord);
  adapter.touchTapUp(2);
  let frame = input('p1');
  assert.deepEqual(presses(frame), ['leadKick'], 'the clean tap queues exactly one strike');
  const chordOf = (result: ReturnType<Rig['input']>): boolean | null => {
    const press = result.events.find(event => event.type === 'press');
    return press && press.type === 'press' && press.context ? press.context.down : null;
  };
  assert.equal(chordOf(frame), true, 'the strike resolves against an explicit Down chord');
  assert.equal(frame.held.down, false, 'the released fingers leave nothing held');
  assert.deepEqual(input('p1').events.filter(event => event.type !== 'directions'), [], 'the gesture repeats nothing');

  // The mirror order commits the tap while Down is still held; the chord is
  // the same and the later Down release rewrites nothing.
  adapter.touchDown(1, 'down');
  input('p1');
  const mirrored = adapter.heldFrameOf('p1');
  adapter.touchTapDown(2, 'leadKick', mirrored);
  adapter.touchTapUp(2);
  adapter.touchUp(1);
  frame = input('p1');
  assert.deepEqual(presses(frame), ['leadKick']);
  assert.equal(chordOf(frame), true, 'the mirror order keeps the Down chord on the strike');
  assert.equal(frame.held.down, false, 'the mirror order ends neutral too');
  assert.deepEqual(input('p1').events.filter(event => event.type !== 'directions'), []);

  // A Front Leg tap from neutral resolves without a direction: the standing kick.
  const neutral = adapter.heldFrameOf('p1');
  adapter.touchTapDown(2, 'leadKick', neutral);
  adapter.touchTapUp(2);
  frame = input('p1');
  assert.deepEqual(presses(frame), ['leadKick']);
  assert.deepEqual(frame.held, { left: false, right: false, down: false, up: false, block: false });
  const lastChord = [...frame.events].reverse().find(event => event.type === 'press' && event.context);
  assert.deepEqual(lastChord?.type === 'press' && lastChord.context ? lastChord.context : null,
    { left: false, right: false, down: false, up: false, block: false }, 'the neutral tap carries no direction');
});

test('a pending technique tap gates the resume and a pause invalidates it (#472)', () => {
  const { adapter, input } = fixture();
  adapter.claimTouch('p1');
  adapter.drainEvents();
  const attacks = (result: ReturnType<Rig['input']>): unknown[] => result.events.filter(event => event.type === 'attack');
  // The layer records the frame at the original contact; with no other finger
  // down it is neutral, and the strike resolves against it explicitly (#725).
  const neutralChord = { left: false, right: false, down: false, up: false, block: false };

  // The technique press records its pointer at once and commits only on a clean release.
  adapter.touchTapDown(1, 'crouchKick');
  assert.deepEqual(input('p1').events, [], 'the pending technique queues nothing at pointerdown');
  assert.equal(adapter.resumeSafe(), false, 'the pending tap keeps the release gate closed');
  assert.equal(adapter.handsReleased(), false);
  adapter.touchTapUp(1);
  assert.deepEqual(attacks(input('p1')), [{ type: 'attack', kind: 'crouchKick', context: neutralChord }], 'the clean release commits exactly one move with its contact chord');
  assert.equal(adapter.resumeSafe(), true, 'the released pointer opens the gate');
  adapter.touchTapDown(2, 'leadKick');
  adapter.touchTapUp(2);
  assert.deepEqual(presses(input('p1')), ['leadKick'], 'a technique press button commits its raw press');

  // The issue route: the finger stays down while the host pauses.
  adapter.touchTapDown(3, 'crouchKick');
  adapter.suspend();
  adapter.setCombat(false);
  adapter.setMenu(true);
  assert.equal(adapter.resumeSafe(), false, 'a technique held across the pause blocks the resume');
  assert.deepEqual(input('p1').events, [], 'the paused round queues nothing');
  assert.deepEqual(adapter.drainMenu(), [], 'the panel never answers a menu');

  // The release from the prior combat state queues nothing, whatever the layer
  // reads when the finger finally lifts.
  adapter.setCombat(true);
  adapter.setMenu(false);
  assert.equal(adapter.resumeSafe(), false, 'the gate stays closed while the finger is down');
  adapter.touchTapUp(3);
  assert.deepEqual(input('p1').events, [], 'the released pending tap never strikes in the resumed round');
  assert.equal(adapter.resumeSafe(), true);

  // A fresh tap after the resume is one intended move.
  adapter.touchTapDown(4, 'crouchKick');
  adapter.touchTapUp(4);
  assert.deepEqual(attacks(input('p1')), [{ type: 'attack', kind: 'crouchKick', context: neutralChord }]);

  // A cancelled pointer frees the gate and queues nothing.
  adapter.touchTapDown(5, 'crouchKick');
  adapter.touchTapCancel(5);
  assert.deepEqual(input('p1').events, [], 'the cancelled technique never fires');
  assert.equal(adapter.resumeSafe(), true);

  // A scroll drops the pending technique; the pointer itself stays down.
  adapter.touchTapDown(6, 'crouchKick');
  adapter.touchTapScroll(6);
  assert.equal(adapter.resumeSafe(), false, 'the scrolling finger still holds the gate');
  adapter.touchTapUp(6);
  assert.deepEqual(input('p1').events, [], 'the scrolled-away release commits nothing');
  assert.equal(adapter.resumeSafe(), true);

  // A round-start clear drops the pending tap with its pointer record.
  adapter.touchTapDown(7, 'crouchKick');
  adapter.clear();
  adapter.touchTapUp(7);
  assert.deepEqual(input('p1').events, [], 'the cleared tap leaves nothing behind');
  assert.equal(adapter.resumeSafe(), true);
});

test('a deferred panel tap completes once inside its owner scope (#725)', () => {
  const { adapter, input } = fixture();
  adapter.claimTouch('p1');
  adapter.drainEvents();
  const buttons = (result: ReturnType<Rig['input']>): string[] =>
    result.events.flatMap(event => event.type === 'press' ? [event.button] : []);
  const attacks = (result: ReturnType<Rig['input']>): unknown[] => result.events.filter(event => event.type === 'attack');

  // Two fingers lift in either order: both intended technique presses commit
  // exactly once, and a repeated lift of the same pointer adds nothing.
  for (const order of [[1, 2], [2, 1]] as const) {
    const expected = order[0] === 1 ? ['leadKick', 'heavy'] : ['heavy', 'leadKick'];
    adapter.touchTapDown(1, 'leadKick');
    adapter.touchTapDown(2, 'heavy');
    adapter.touchTapUp(order[0]);
    adapter.touchTapUp(order[1]);
    adapter.touchTapUp(order[0]);
    assert.deepEqual(buttons(input('p1')), expected, `lift order ${order.join(' then ')} commits both once`);
    assert.deepEqual(buttons(input('p1')), [], 'the completed taps replay nothing');
  }

  // A drag out and back is a scroll for good: the shared layer reports the
  // crossing once and the lift on the button again commits nothing.
  adapter.touchTapDown(3, 'crouchKick', undefined, { x: 10, y: 10 });
  assert.equal(adapter.touchTapMove(3, 10 + TAP_SLOP_PX + 1, 10), true, 'past the slop the gesture is a drag');
  assert.equal(adapter.touchTapMove(3, 10, 10), false, 'coming back does not re-arm the tap');
  adapter.touchTapUp(3);
  assert.deepEqual(attacks(input('p1')), [], 'the drag-out-and-back commits nothing');
  assert.equal(adapter.resumeSafe(), true, 'the lift still frees the gate');

  // A cancellation is idempotent: neither the cancel nor a late lift asks for the call.
  adapter.touchTapDown(4, 'dogSummon');
  adapter.touchTapCancel(4);
  adapter.touchTapCancel(4);
  assert.equal(input('p1').dog, undefined, 'the cancelled tap requests nothing');
  adapter.touchTapUp(4);
  assert.equal(input('p1').dog, undefined, 'a late lift of the cancelled pointer requests nothing');

  // Pause and resume: the pending technique is retired, its pointer still gates
  // the resume, and the release after the resume strikes in neither round.
  adapter.touchTapDown(5, 'crouchKick');
  adapter.suspend();
  adapter.setCombat(false);
  adapter.setMenu(true);
  assert.equal(adapter.resumeSafe(), false, 'the pending tap keeps the gate closed');
  adapter.setCombat(true);
  adapter.setMenu(false);
  adapter.touchTapUp(5);
  assert.deepEqual(attacks(input('p1')), [], 'the old completion never strikes in the resumed round');
  assert.equal(adapter.resumeSafe(), true);

  // A seat switch is the same scope change: the press belonged to the ownership
  // that ended, so the lift under the reclaimed panel commits nothing.
  adapter.touchTapDown(6, 'leadKick');
  adapter.setCpuSeat('p1');
  assert.equal(adapter.touchSeat(), null);
  adapter.setCpuSeat(null);
  adapter.touchTapUp(6);
  assert.equal(adapter.claimTouch('p1'), true);
  adapter.touchTapUp(6);
  assert.deepEqual(buttons(input('p1')), [], 'a completion from the previous seat never reaches the new one');

  // The host's blur and reset path is a clear: the pending press dies with it.
  adapter.touchTapDown(7, 'leadKick');
  adapter.clear();
  adapter.touchTapUp(7);
  assert.deepEqual(buttons(input('p1')), [], 'the blurred press commits nothing');

  // One fresh tap in the current scope still commits exactly once.
  adapter.touchTapDown(8, 'leadKick');
  adapter.touchTapUp(8);
  assert.deepEqual(buttons(input('p1')), ['leadKick']);
  assert.deepEqual(buttons(input('p1')), []);
});

/**
 * A touch-seat adapter driving a real CPU round, the way the versus host steps
 * it: every tick reads `pair.input('p1')` into `stepCpuRound`. The fighters are
 * parked apart so the CPU never disrupts a gesture, and the Boxer faces right,
 * so Forward is Right.
 */
function touchRound(): {
  adapter: PairInputAdapter;
  round: PvPRound;
  s: Fight;
  tick: (count: number) => void;
  action: () => Attack | null;
  park: () => void;
  settle: () => void;
} {
  const { adapter, input } = fixture();
  adapter.claimTouch('p1');
  adapter.drainEvents();
  const round = createPvPRound({ p1: 'boxer', p2: 'worker', p2Controller: 'ai' });
  round.start();
  const s = round.view() as unknown as Fight;
  for (let i = 0; i < 200 && s.phase === 'countdown'; i++) round.stepCpuRound(input('p1'));
  assert.equal(s.phase, 'fighting');
  const touch = {
    adapter, round, s,
    tick: (count: number) => { for (let i = 0; i < count; i++) round.stepCpuRound(input('p1')); },
    action: () => s.player.action?.kind ?? null,
    // The Boxer faces right, so Forward is Right; the CPU starts too far to disturb a gesture.
    park: () => { s.player.x = 260; s.worker.x = 1340; s.player.facing = 1; s.worker.facing = -1; },
    settle: () => {
      for (let i = 0; i < 180 && s.player.action; i++) round.stepCpuRound(input('p1'));
      for (let i = 0; i < 40; i++) round.stepCpuRound(input('p1'));
    },
  };
  touch.park();
  return touch;
}

/** True once the started action of the gesture has been seen and the fighter is idle again. */
function landsOnce(touch: ReturnType<typeof touchRound>, kind: Attack): void {
  const seen: string[] = [];
  for (let i = 0; i < 180; i++) {
    touch.tick(1);
    const kindNow = touch.action();
    if (kindNow && !seen.includes(kindNow)) seen.push(kindNow);
    if (!kindNow && seen.length > 0) break;
  }
  assert.deepEqual(seen, [kind], `the gesture lands exactly one ${kind}`);
  touch.settle();
  assert.equal(touch.action(), null, `nothing replays after the ${kind} recovers`);
  touch.park();
}

test('one Forward hold plus a Front Leg tap strikes once — the saved chord never counts a second edge (#477)', () => {
  const touch = touchRound();

  // The reported gesture: hold Right, tap the deferred Front Leg, then lift
  // Right first and the leg after — the fight consumes the release before the
  // tap commits. One Forward edge was counted, so the move is the standing kick.
  touch.adapter.touchDown(1, 'right');
  touch.tick(4);
  const chord = touch.adapter.heldFrameOf('p1');
  touch.adapter.touchTapDown(2, 'leadKick', chord);
  touch.tick(4);
  touch.adapter.touchUp(1);
  touch.tick(2);
  touch.adapter.touchTapUp(2);
  landsOnce(touch, 'leadKick');

  // Both fingers lifted within one tick: the same single-edge resolution.
  touch.adapter.touchDown(3, 'right');
  touch.tick(4);
  const together = touch.adapter.heldFrameOf('p1');
  touch.adapter.touchTapDown(4, 'leadKick', together);
  touch.tick(4);
  touch.adapter.touchUp(3);
  touch.adapter.touchTapUp(4);
  landsOnce(touch, 'leadKick');
});

test('two genuine Forward presses followed by Front Leg still resolve Double Piston (#477)', () => {
  const touch = touchRound();

  // Two real tap-and-release presses inside the direction window: the history
  // counts two edges and the kick reads the double forward.
  touch.adapter.touchDown(1, 'right');
  touch.tick(2);
  touch.adapter.touchUp(1);
  touch.tick(2);
  touch.adapter.touchDown(1, 'right');
  touch.tick(2);
  touch.adapter.touchUp(1);
  touch.tick(1);
  const chord = touch.adapter.heldFrameOf('p1');
  touch.adapter.touchTapDown(2, 'leadKick', chord);
  touch.adapter.touchTapUp(2);
  landsOnce(touch, 'doublePiston');

  // The second press held down while the leg taps resolves the same move.
  touch.adapter.touchDown(3, 'right');
  touch.tick(2);
  touch.adapter.touchUp(3);
  touch.tick(2);
  touch.adapter.touchDown(3, 'right');
  touch.tick(2);
  const held = touch.adapter.heldFrameOf('p1');
  touch.adapter.touchTapDown(4, 'leadKick', held);
  touch.adapter.touchTapUp(4);
  touch.adapter.touchUp(3);
  landsOnce(touch, 'doublePiston');
});

test('Down + Front Leg keeps one crouchKick in every release order (#477)', () => {
  const touch = touchRound();

  // Down releases first; the deferred tap still resolves crouching.
  touch.adapter.touchDown(1, 'down');
  touch.tick(2);
  const chord = touch.adapter.heldFrameOf('p1');
  touch.adapter.touchTapDown(2, 'leadKick', chord);
  touch.tick(2);
  touch.adapter.touchUp(1);
  touch.tick(1);
  touch.adapter.touchTapUp(2);
  landsOnce(touch, 'crouchKick');

  // The leg releases first while Down is held.
  touch.adapter.touchDown(3, 'down');
  touch.tick(2);
  const mirrored = touch.adapter.heldFrameOf('p1');
  touch.adapter.touchTapDown(4, 'leadKick', mirrored);
  touch.tick(2);
  touch.adapter.touchTapUp(4);
  touch.adapter.touchUp(3);
  landsOnce(touch, 'crouchKick');

  // Both fingers lift in the same tick.
  touch.adapter.touchDown(5, 'down');
  touch.tick(2);
  const together = touch.adapter.heldFrameOf('p1');
  touch.adapter.touchTapDown(6, 'leadKick', together);
  touch.tick(2);
  touch.adapter.touchUp(5);
  touch.adapter.touchTapUp(6);
  landsOnce(touch, 'crouchKick');
});

test('a committed Dog tap is the seat\'s one-shot call and only a clean committed tap asks for it (#623)', () => {
  const { adapter, input } = fixture();
  adapter.claimTouch('p1');
  adapter.drainEvents();
  const attacks = (result: ReturnType<Rig['input']>): unknown[] => result.events.filter(event => event.type === 'attack');

  // The pending tap records the finger and asks for nothing yet.
  adapter.touchTapDown(1, 'dogSummon');
  assert.deepEqual(input('p1').events, [], 'the pending tap queues nothing at pointerdown');
  assert.equal(input('p1').dog, undefined, 'a pending tap requests no call');
  adapter.touchTapUp(1);
  const frame = input('p1');
  assert.equal(frame.dog, true, 'the clean release asks for the seat\'s one-shot call');
  assert.deepEqual(attacks(frame), [], 'the call is a voluntary request, never a catalog attack');
  assert.equal(input('p1').dog, undefined, 'the request lives for exactly one sample');

  // A cancelled pointer and a dragged-away finger start no call.
  adapter.touchTapDown(2, 'dogSummon');
  adapter.touchTapCancel(2);
  assert.equal(input('p1').dog, undefined, 'a cancelled tap requests no call');
  adapter.touchTapDown(3, 'dogSummon');
  adapter.touchTapScroll(3);
  adapter.touchTapUp(3);
  assert.equal(input('p1').dog, undefined, 'a dragged tap requests no call');

  // A tap committed while combat sampling is off asks for nothing.
  adapter.setCombat(false);
  adapter.touchTapDown(4, 'dogSummon');
  adapter.touchTapUp(4);
  assert.equal(input('p1').dog, undefined, 'a tap outside combat requests no call');
  adapter.setCombat(true);

  // A pause and a round reset drop a request the host has not sampled yet.
  adapter.touchTapDown(5, 'dogSummon');
  adapter.touchTapUp(5);
  adapter.suspend();
  assert.equal(input('p1').dog, undefined, 'a pause drops an unconsumed request');
  adapter.touchTapDown(6, 'dogSummon');
  adapter.touchTapUp(6);
  adapter.clear();
  assert.equal(input('p1').dog, undefined, 'a round reset drops an unconsumed request');
});

test('an Officer Dog tap spends the call in a live round, a second tap starts none and the fight keeps stepping (#623)', () => {
  const { adapter, input } = fixture();
  adapter.claimTouch('p1');
  adapter.drainEvents();
  const round = createPvPRound({ p1: 'officer', p2: 'boxer', p2Controller: 'ai' });
  round.start();
  const s = round.view() as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) round.stepCpuRound(input('p1'));
  assert.equal(s.phase, 'fighting');
  // The pair stands apart so the CPU cannot interrupt the call before the whistle.
  s.player.x = 260; s.worker.x = 1340; s.player.facing = 1; s.worker.facing = -1;
  assert.deepEqual(round.dogOf('p1'), { available: true }, 'the standing Officer may call');

  // The reported freeze: the tap must reach the model as the one-shot request,
  // and the round must keep stepping through the whole sequence.
  const clock = s.time;
  adapter.touchTapDown(1, 'dogSummon');
  adapter.touchTapUp(1);
  const phases: string[] = [];
  for (let i = 0; i < 600 && !(phases.length > 0 && s.dogSummon.active.player === null); i++) {
    round.stepCpuRound(input('p1'));
    const dog = s.dogSummon.active.player;
    if (dog && !phases.includes(dog.phase)) phases.push(dog.phase);
  }
  assert.ok(s.time > clock, 'the fight clock keeps advancing through the call');
  assert.equal(phases[0], 'call', 'the tap starts the call');
  assert.ok(phases.includes('run'), 'the dog enters');
  assert.ok(s.cooldowns.dogSummon.player > s.time, 'the whistle armed the seat wait');
  assert.equal(s.dogSummon.active.player, null, 'the dog leaves');

  // The running wait: a second tap and a cancelled one start nothing and the round runs on.
  const later = s.time;
  adapter.touchTapDown(2, 'dogSummon');
  adapter.touchTapUp(2);
  adapter.touchTapDown(3, 'dogSummon');
  adapter.touchTapCancel(3);
  for (let i = 0; i < 120; i++) {
    round.stepCpuRound(input('p1'));
    assert.equal(s.dogSummon.active.player, null, 'the running wait refuses the second tap');
  }
  assert.equal(round.dogOf('p1').available, false, 'the wait is still on');
  assert.ok(s.time > later, 'the fight keeps stepping');
  round.dispose();
});
