import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FixedPadReader, PadReader, axisSign, padFamily, type PadAction } from '../src/input/gamepad.ts';
import {
  DEFAULT_PAD_PROFILE,
  applyPadAssignment,
  normalizePadProfile,
  padProfilesEqual,
} from '../src/game/controls.ts';
import { armPadCapture, cancelPadCapture, padCaptureActive } from '../src/input/pad-capture.ts';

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

test('Select belongs only to the active controller, waits for release and never produces a fight or menu action', () => {
  const first = gamepad(), other = gamepad({ index: 1 });
  const { reader, set } = fixture(first, other);
  setButton(first, 8, true);
  assert.equal(reader.poll().status, 'waiting');
  select(reader, first);
  assert.ok(!reader.poll().selectHeld);
  setButton(first, 8, false);
  setButton(other, 8, true);
  assert.ok(!reader.poll().selectHeld);
  setButton(first, 8, true);
  const held = reader.poll();
  assert.equal(held.selectHeld, true);
  assert.deepEqual(held.actions, []);
  assert.deepEqual(held.pressed, []);
  reader.suppressHeld();
  assert.ok(!reader.poll().selectHeld);
  setButton(first, 8, false);
  assert.deepEqual(reader.poll().released, []);
  setButton(first, 8, true);
  assert.equal(reader.poll().selectHeld, true);
  set([other]);
  assert.ok(!reader.poll().selectHeld);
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

test('the seat mapping drives the reading: a rebound button acts, the old one goes dead', () => {
  const pad = gamepad();
  const { reader } = fixture(pad);
  select(reader, pad);

  // Light moves onto LB: block keeps RB, and the old face button stays unbound.
  const moved = normalizePadProfile(applyPadAssignment(DEFAULT_PAD_PROFILE, 'light', 4), DEFAULT_PAD_PROFILE);
  assert.ok(!padProfilesEqual(reader.mapping, moved), 'the fixture starts on the default layout');
  // A button the previous read saw held waits for a release across the change.
  setButton(pad, 4, true);
  assert.ok(reader.poll().actions.includes('block'), 'LB blocks under the default layout');
  reader.mapping = moved;
  let snapshot = reader.poll();
  assert.deepEqual(snapshot.pressed, [], 'a layout change swallows the button the pad already holds');
  setButton(pad, 4, false);
  reader.poll();
  setButton(pad, 4, true);
  snapshot = reader.poll();
  assert.deepEqual(snapshot.pressed, ['light'], 'light now lives on the bumper');
  setButton(pad, 4, false);
  reader.poll();

  setButton(pad, 0, true);
  snapshot = reader.poll();
  assert.deepEqual(snapshot.actions, [], 'the old button drives nothing');
  assert.deepEqual(snapshot.pressed, []);
  setButton(pad, 0, false);
  reader.poll();

  // Block keeps its remaining bumper and the system buttons keep their places.
  reader.mapping = DEFAULT_PAD_PROFILE;
  reader.poll();
  setButton(pad, 5, true);
  assert.ok(reader.poll().actions.includes('block'));
  setButton(pad, 5, false);
  reader.poll();
  setButton(pad, 9, true);
  assert.ok(reader.poll().pressed.includes('pause'));
  setButton(pad, 9, false);
  reader.poll();
  setButton(pad, 12, true);
  assert.ok(reader.poll().directions.up, 'D-pad directions never remap');
  setButton(pad, 12, false);
  reader.poll();

  // A front that rises after a layout change acts before any read under the
  // new layout (#357).
  reader.mapping = moved;
  setButton(pad, 4, true);
  assert.deepEqual(reader.poll().pressed, ['light'], 'a fresh front after the layout change strikes');
  setButton(pad, 4, false);
  reader.poll();
});

test('an identical layout assignment does not rearm the reader', () => {
  const pad = gamepad();
  const { reader } = fixture(pad);
  select(reader, pad);
  reader.mapping = { ...DEFAULT_PAD_PROFILE };
  setButton(pad, 0, true);
  assert.deepEqual(reader.poll().pressed, ['light'], 'a copied layout keeps the live press');
  setButton(pad, 0, false);
  reader.poll();
});

test('suppression follows the physical buttons across a layout change (#370)', () => {
  const pad = gamepad();
  const { reader } = fixture(pad);
  select(reader, pad);
  // South is held at the suppression boundary and light takes LT afterwards,
  // while jump takes South: the carried hold must not lock the fresh front.
  setButton(pad, 0, true);
  reader.poll();
  reader.suppressHeld();
  reader.mapping = normalizePadProfile({ light: [6], jump: [0] }, DEFAULT_PAD_PROFILE);
  assert.deepEqual(reader.poll().actions, [], 'the carried South still waits under the new layout');
  setButton(pad, 6, true);
  const fresh = reader.poll();
  assert.deepEqual(fresh.pressed, ['light'], 'the fresh trigger front strikes through the carried hold');
  assert.deepEqual(fresh.actions, ['light'], 'the held South drives no action under the new layout');
  setButton(pad, 6, false);
  reader.poll();
  setButton(pad, 0, false);
  reader.poll();
  setButton(pad, 0, true);
  assert.deepEqual(reader.poll().pressed, ['jump'], 'the released button acts again under its new action');
  setButton(pad, 0, false);
  reader.poll();
});

test('trigger hysteresis stays with the physical trigger across a layout swap (#371)', () => {
  const pad = gamepad();
  const reader = new FixedPadReader();
  reader.mapping = DEFAULT_PAD_PROFILE;
  reader.poll(pad);
  // LT is genuinely held; RT rests in the band between the thresholds.
  setButton(pad, 6, false, 0.8);
  assert.ok(reader.poll(pad).pressed.includes('jump'), 'LT rises into a real jump front');
  setButton(pad, 7, false, 0.30);
  assert.equal(reader.poll(pad).actions.includes('dodge'), false, 'RT in the band holds nothing');

  // Swap the feet without touching the physical input: jump onto RT, dodge onto LT.
  reader.mapping = normalizePadProfile({ jump: [7], dodge: [6] }, DEFAULT_PAD_PROFILE);
  const swapped = reader.poll(pad);
  assert.deepEqual(swapped.pressed, [], 'the first poll of the new layout invents no front');
  assert.deepEqual(swapped.released, [], 'and reports no spurious release either');
  assert.deepEqual(swapped.actions, [], 'the held LT waits for a release as the new dodge');

  // Both sides of the engage threshold: RT below it stays dead, crossing it strikes.
  setButton(pad, 7, false, 0.34);
  assert.deepEqual(reader.poll(pad).pressed, [], 'below the threshold the new jump is still dead');
  setButton(pad, 7, false, 0.35);
  assert.ok(reader.poll(pad).pressed.includes('jump'), 'a genuine RT front acts at once');
  assert.ok(reader.poll(pad).actions.includes('jump'), 'the front becomes a hold');
  setButton(pad, 7, false, 0.26);
  assert.ok(reader.poll(pad).actions.includes('jump'), 'hysteresis keeps the jump through the band');
  setButton(pad, 7, false, 0.25);
  assert.ok(reader.poll(pad).released.includes('jump'), 'the hold ends at the release threshold');
  setButton(pad, 7, false, 0.5);
  assert.ok(reader.poll(pad).pressed.includes('jump'), 'the second fresh front after the release passes');
  setButton(pad, 7, false, 0);
  reader.poll(pad);

  // The carried LT hold releases and a fresh LT press acts as the new dodge.
  setButton(pad, 6, false, 0.2);
  assert.deepEqual(reader.poll(pad).actions, [], 'the carried dodge clears on a real release');
  setButton(pad, 6, false, 0);
  reader.poll(pad);
  setButton(pad, 6, false, 0.5);
  assert.ok(reader.poll(pad).pressed.includes('dodge'), 'a fresh LT press strikes under the new layout');
  setButton(pad, 6, false, 0);
  reader.poll(pad);
});

test('simultaneous A and LT holds swap feet without inventing fronts (#371)', () => {
  const pad = gamepad();
  const reader = new FixedPadReader();
  reader.mapping = DEFAULT_PAD_PROFILE;
  reader.poll(pad);
  setButton(pad, 0, true);
  setButton(pad, 6, false, 0.8);
  setButton(pad, 7, false, 0.30);
  const held = reader.poll(pad);
  assert.deepEqual([...held.pressed].sort(), ['jump', 'light'], 'both fronts rise under the old layout');

  // Swap the feet while A and LT stay held; light keeps South.
  reader.mapping = normalizePadProfile({ jump: [7], dodge: [6] }, DEFAULT_PAD_PROFILE);
  const swapped = reader.poll(pad);
  assert.deepEqual(swapped.pressed, [], 'no front is invented from the carried holds');
  assert.deepEqual(swapped.actions, [], 'both carried holds wait for a release');
  setButton(pad, 0, false);
  reader.poll(pad);
  setButton(pad, 0, true);
  assert.ok(reader.poll(pad).pressed.includes('light'), 'a repressed A strikes under the new layout');
  setButton(pad, 0, false);
  reader.poll(pad);
  setButton(pad, 6, false, 0);
  reader.poll(pad);
  setButton(pad, 6, false, 0.5);
  assert.ok(reader.poll(pad).pressed.includes('dodge'), 'a repressed LT strikes as the new dodge');
  setButton(pad, 6, false, 0);
  reader.poll(pad);
});

test('a held trigger stays suppressed through the band and never repeats its front (#389)', () => {
  const pad = gamepad();
  const reader = new FixedPadReader();
  reader.adopt(pad);
  // Engage LT, let it sink into the band: the hold keeps with no new front.
  setButton(pad, 6, false, 0.8);
  assert.ok(reader.poll(pad).pressed.includes('jump'), 'LT rises into a real jump front');
  setButton(pad, 6, false, 0.30);
  let snapshot = reader.poll(pad);
  assert.ok(snapshot.actions.includes('jump'), 'hysteresis holds the jump inside the band');
  assert.deepEqual(snapshot.pressed, [], 'the hold repeats nothing');

  // Suppression while the trigger sits in the band locks it until a real release.
  reader.suppressHeld();
  snapshot = reader.poll(pad);
  assert.deepEqual(snapshot.actions, [], 'the engaged trigger waits for a release');
  assert.deepEqual(snapshot.pressed, [], 'and invents no fresh front out of the hold (#389)');
  setButton(pad, 6, false, 0.34);
  assert.deepEqual(reader.poll(pad).pressed, [], 'band wiggles never rearm the trigger');
  setButton(pad, 6, false, 0.26);
  assert.deepEqual(reader.poll(pad).actions, [], 'still locked at the top of the band');
  setButton(pad, 6, false, 0.25);
  assert.deepEqual(reader.poll(pad).actions, [], 'the hold ends at the release threshold');
  setButton(pad, 6, false, 0.5);
  assert.ok(reader.poll(pad).pressed.includes('jump'), 'a genuine front after the release passes');
  setButton(pad, 6, false, 0);
  reader.poll(pad);

  // A held A never blocks a genuine trigger front; the other trigger keeps its neutrality (#371).
  setButton(pad, 0, true);
  assert.ok(reader.poll(pad).pressed.includes('light'), 'A rises on its own');
  setButton(pad, 7, false, 0.30);
  assert.deepEqual(reader.poll(pad).pressed, [], 'RT resting in the band without engaging stays neutral');
  setButton(pad, 6, false, 0.8);
  snapshot = reader.poll(pad);
  assert.ok(snapshot.pressed.includes('jump'), 'the fresh LT front passes while A is held');
  assert.ok(snapshot.actions.includes('light'), 'the held A keeps acting');
  setButton(pad, 6, false, 0);
  setButton(pad, 7, false, 0);
  setButton(pad, 0, false);
  reader.poll(pad);
});

test('a trigger held in the band keeps waiting across a layout swap (#389)', () => {
  const pad = gamepad();
  const reader = new FixedPadReader();
  reader.mapping = DEFAULT_PAD_PROFILE;
  reader.poll(pad);
  setButton(pad, 6, false, 0.8);
  assert.ok(reader.poll(pad).pressed.includes('jump'), 'LT engages under the old layout');
  setButton(pad, 6, false, 0.30);
  assert.ok(reader.poll(pad).actions.includes('jump'), 'the hold sinks into the band');

  // Swap the feet while LT only sits in the band, never releasing: no fresh dodge.
  reader.mapping = normalizePadProfile({ jump: [7], dodge: [6] }, DEFAULT_PAD_PROFILE);
  const swapped = reader.poll(pad);
  assert.deepEqual(swapped.pressed, [], 'the band hold invents no front under the new layout (#389)');
  assert.deepEqual(swapped.actions, [], 'the carried trigger waits for a release');
  setButton(pad, 7, false, 0.8);
  assert.ok(reader.poll(pad).pressed.includes('jump'), 'the untouched RT strikes under the new layout');
  setButton(pad, 7, false, 0);
  reader.poll(pad);
  setButton(pad, 6, false, 0.2);
  assert.deepEqual(reader.poll(pad).actions, [], 'the carried dodge clears on the real release');
  setButton(pad, 6, false, 0);
  reader.poll(pad);
  setButton(pad, 6, false, 0.5);
  assert.ok(reader.poll(pad).pressed.includes('dodge'), 'a repressed LT strikes as the new dodge');
  setButton(pad, 6, false, 0);
  reader.poll(pad);
});

test('a suppressed hold unlocks only through a source the action actually reads (#390)', () => {
  const pad = gamepad();
  const reader = new FixedPadReader();
  reader.mapping = DEFAULT_PAD_PROFILE;
  reader.poll(pad);
  // LB is held at the suppression boundary; the layout then adds LT to block
  // as its alias and moves jump onto RB.
  setButton(pad, 4, true);
  assert.ok(reader.poll(pad).pressed.includes('block'), 'LB rises into a block front first');
  reader.suppressHeld();
  reader.mapping = normalizePadProfile({ block: [4, 6], jump: [5] }, DEFAULT_PAD_PROFILE);

  // LT crawling upward without ever engaging reads as held by the release
  // threshold only: it must unlock nothing and invent no front.
  for (const value of [0.2, 0.3, 0.49]) {
    setButton(pad, 6, false, value);
    const snapshot = reader.poll(pad);
    assert.deepEqual(snapshot.pressed, [], `LT at ${value} invents no front`);
    assert.deepEqual(snapshot.actions, [], `LT at ${value} unlocks the carried hold for nothing`);
  }

  // The actual digital activation strikes exactly once, with LB still held.
  setButton(pad, 6, false, 0.5);
  let snapshot = reader.poll(pad);
  assert.deepEqual(snapshot.pressed, ['block'], 'the real LT activation strikes once');
  assert.deepEqual(snapshot.actions, ['block'], 'the carried LB and the active alias coexist');
  assert.deepEqual(reader.poll(pad).pressed, [], 'the hold repeats nothing');

  // Releasing the original button leaves the alias in charge with no new front.
  setButton(pad, 4, false);
  snapshot = reader.poll(pad);
  assert.deepEqual(snapshot.actions, ['block'], 'the alias keeps the action on its own');
  assert.deepEqual(snapshot.pressed, [], 'and invents no second front');

  setButton(pad, 6, false, 0);
  assert.ok(reader.poll(pad).released.includes('block'), 'the alias hold ends at the release');
  setButton(pad, 4, true);
  assert.deepEqual(reader.poll(pad).pressed, ['block'], 'the released original button acts again');
  setButton(pad, 4, false);
  reader.poll(pad);
});

test('a genuine analog trigger front still strikes through a carried hold (#370)', () => {
  const pad = gamepad();
  const reader = new FixedPadReader();
  reader.mapping = DEFAULT_PAD_PROFILE;
  reader.poll(pad);
  // The #370 scenario with a real analog LT rise: South is carried at the
  // boundary and light takes LT afterwards.
  setButton(pad, 0, true);
  reader.poll(pad);
  reader.suppressHeld();
  reader.mapping = normalizePadProfile({ light: [6], jump: [0] }, DEFAULT_PAD_PROFILE);
  assert.deepEqual(reader.poll(pad).actions, [], 'the carried South still waits under the new layout');
  setButton(pad, 6, false, 0.34);
  assert.deepEqual(reader.poll(pad).pressed, [], 'LT below the engage threshold stays dead');
  setButton(pad, 6, false, 0.8);
  assert.deepEqual(reader.poll(pad).pressed, ['light'], 'the genuine analog LT front strikes');
  setButton(pad, 6, false, 0);
  reader.poll(pad);
});

test('the capture probe records one rising button and suppresses the tail', () => {
  const pad = gamepad();
  const { reader } = fixture(pad);
  select(reader, pad);

  // An already-held button waits for a release: the opening press records nothing.
  setButton(pad, 2, true);
  reader.poll();
  const seen: number[] = [];
  assert.ok(armPadCapture('page', button => seen.push(button)));
  assert.ok(padCaptureActive());
  assert.equal(reader.poll().actions.length, 0, 'nothing acts while the capture is armed');
  reader.poll();
  assert.deepEqual(seen, [], 'the held button is not a capture');
  setButton(pad, 2, false);
  reader.poll();

  setButton(pad, 5, true);
  reader.poll();
  assert.deepEqual(seen, [5], 'one fresh front records exactly once');
  assert.equal(padCaptureActive(), false, 'the request resolved itself');
  assert.deepEqual(reader.poll().actions, [], 'the captured button never strikes after the arming');
  setButton(pad, 5, false);
  reader.poll();

  setButton(pad, 0, true);
  assert.deepEqual(reader.poll().pressed, ['light'], 'a normal press acts again after the capture');
  setButton(pad, 0, false);
  reader.poll();
});

test('simultaneous fronts stay ambiguous, a repeat needs a release and cancel clears the probe', () => {
  const pad = gamepad();
  const { reader } = fixture(pad);
  select(reader, pad);

  const seen: number[] = [];
  armPadCapture('page', button => seen.push(button));
  setButton(pad, 0, true);
  setButton(pad, 3, true);
  reader.poll();
  assert.deepEqual(seen, [], 'two fronts in one poll record nothing');
  reader.poll();
  assert.deepEqual(seen, [], 'and never record while both stay held');
  setButton(pad, 0, false);
  reader.poll();
  assert.deepEqual(seen, [], 'the surviving hold is still not a fresh front');
  setButton(pad, 3, false);
  reader.poll();
  setButton(pad, 1, true);
  reader.poll();
  assert.deepEqual(seen, [1], 'a fresh front after a release records');

  setButton(pad, 1, false);
  reader.poll();

  // An analog trigger front records like a button.
  const triggerSeen: number[] = [];
  armPadCapture('page', button => triggerSeen.push(button));
  setButton(pad, 7, false, 0.6);
  reader.poll();
  setButton(pad, 7, false, 0);
  reader.poll();
  setButton(pad, 7, false, 0.6);
  reader.poll();
  assert.deepEqual(triggerSeen, [7], 'an analog trigger front records like a button');

  // Cancel clears the armed request: a later front stays uncaptured.
  const cancelSeen: number[] = [];
  armPadCapture('page', button => cancelSeen.push(button));
  assert.ok(padCaptureActive());
  cancelPadCapture();
  assert.equal(padCaptureActive(), false);
  setButton(pad, 7, false, 0);
  reader.poll();
  setButton(pad, 7, false, 0.6);
  reader.poll();
  assert.deepEqual(cancelSeen, [], 'cancel never records');
  setButton(pad, 7, false, 0);
  reader.poll();
});

test('a settings capture records only the genuine trigger front and swallows its own press (#371)', () => {
  const pad = gamepad();
  const { reader } = fixture(pad);
  select(reader, pad);
  setButton(pad, 6, false, 0.8);
  reader.poll();
  setButton(pad, 7, false, 0.30);
  reader.poll();
  reader.mapping = normalizePadProfile({ jump: [7], dodge: [6] }, DEFAULT_PAD_PROFILE);
  assert.deepEqual(reader.poll().pressed, [], 'the swap invents no front before the capture');

  const seen: number[] = [];
  assert.ok(armPadCapture('page', button => seen.push(button)));
  reader.poll(); // the arming baseline observes the LT hold and the band RT
  setButton(pad, 6, false, 0);
  reader.poll();
  setButton(pad, 7, false, 0.6);
  reader.poll();
  assert.deepEqual(seen, [7], 'the genuine RT front records exactly once');
  assert.equal(padCaptureActive(), false, 'the capture resolved itself');
  assert.deepEqual(reader.poll().actions, [], 'the captured press never strikes');
  setButton(pad, 7, false, 0);
  reader.poll();
  setButton(pad, 7, false, 0.5);
  assert.ok(reader.poll().pressed.includes('jump'), 'jump acts again after the capture');
  setButton(pad, 7, false, 0);
  reader.poll();
});
