import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyKeyboardAssignment,
  assignmentConflict,
  DEFAULT_KEYBOARD_P1,
  DEFAULT_KEYBOARD_P2,
  isReservedCode,
  KEYBOARD_ACTIONS,
  keyboardButtonLabels,
  keyboardCodeMap,
  keyLabel,
  normalizeKeyboardProfile,
  soloKeyBindings,
  type KeyboardProfile,
} from '../src/game/controls.ts';

const profile = (entries: Partial<Record<string, unknown>>): unknown => entries;
const controlsOf = (p1: unknown, p2: unknown = DEFAULT_KEYBOARD_P2) => ({
  keyboard: {
    p1: normalizeKeyboardProfile(p1, DEFAULT_KEYBOARD_P1),
    p2: normalizeKeyboardProfile(p2, DEFAULT_KEYBOARD_P2),
  },
});

describe('keyboard profiles', () => {
  it('defaults keep the standard layouts: WASD solo, arrows and numpad for P2', () => {
    const p1 = keyboardCodeMap(DEFAULT_KEYBOARD_P1);
    assert.deepEqual(p1, {
      KeyA: 'left', KeyD: 'right', KeyW: 'up', KeyS: 'down', Space: 'jump',
      KeyJ: 'light', KeyK: 'heavy', KeyL: 'block', KeyU: 'dodge', KeyN: 'leadKick', KeyM: 'rearKick',
    });
    const p2 = keyboardCodeMap(DEFAULT_KEYBOARD_P2);
    for (const code of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      assert.ok(!(code in p1), 'P1 keeps no arrow aliases');
      assert.ok(code in p2);
    }
    assert.equal(p2.Numpad7, 'light');
    assert.equal(p2.Numpad9, 'heavy');
    assert.equal(p2.Numpad1, 'leadKick');
    assert.equal(p2.Numpad3, 'rearKick');
    assert.equal(p2.Numpad5, 'block');
    assert.equal(p2.Numpad0, 'jump');
    assert.equal(p2.NumpadDecimal, 'dodge');
    for (const code of ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7']) {
      assert.ok(p2[code], `the ${code} fallback survives`);
    }
    for (const code of ['Numpad2', 'Numpad4', 'Numpad6', 'Numpad8', 'NumpadAdd', 'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadEnter', 'NumpadEqual']) {
      assert.equal(p2[code], undefined, `${code} stays unbound`);
    }
  });

  it('every action keeps at least one code and the profiles stay unambiguous', () => {
    for (const seat of [DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2]) {
      for (const action of KEYBOARD_ACTIONS) assert.ok(seat[action].length >= 1, `${action} keeps a code`);
      const codes = KEYBOARD_ACTIONS.flatMap(action => [...seat[action]]);
      assert.equal(new Set(codes).size, codes.length, 'no code drives two actions');
    }
  });

  it('normalizes full, partial and corrupt payloads per action', () => {
    const full = normalizeKeyboardProfile(profile({
      left: ['KeyH'], right: ['KeyL'], up: ['KeyK'], down: ['KeyJ'], block: ['KeyF'],
      light: ['Digit2'], heavy: ['Digit3'], leadKick: ['Digit4'], rearKick: ['Digit5'],
      jump: ['Digit6'], dodge: ['Digit7'],
    }), DEFAULT_KEYBOARD_P1);
    assert.deepEqual(full.left, ['KeyH']);
    assert.deepEqual(full.light, ['Digit2']);

    const partial = normalizeKeyboardProfile(profile({ light: ['KeyO'] }), DEFAULT_KEYBOARD_P1);
    assert.deepEqual(partial.light, ['KeyO']);
    assert.deepEqual(partial.heavy, DEFAULT_KEYBOARD_P1.heavy, 'missing actions keep their defaults');

    const corrupt = normalizeKeyboardProfile(profile({
      light: [42, null, ''], heavy: 'KeyK', leadKick: ['Reserved Word'], jump: ['Escape'],
    }), DEFAULT_KEYBOARD_P1);
    assert.deepEqual(corrupt.light, DEFAULT_KEYBOARD_P1.light, 'garbage entries fall back');
    assert.deepEqual(corrupt.heavy, DEFAULT_KEYBOARD_P1.heavy);
    assert.deepEqual(corrupt.leadKick, DEFAULT_KEYBOARD_P1.leadKick);
    assert.deepEqual(corrupt.jump, DEFAULT_KEYBOARD_P1.jump, 'reserved codes are dropped');

    assert.deepEqual(normalizeKeyboardProfile('junk', DEFAULT_KEYBOARD_P1), DEFAULT_KEYBOARD_P1);
    assert.deepEqual(normalKeyboard(), DEFAULT_KEYBOARD_P1);
    function normalKeyboard(): KeyboardProfile {
      return normalizeKeyboardProfile(undefined, DEFAULT_KEYBOARD_P1);
    }
  });

  it('duplicate codes resolve first-wins and emptied actions take an unused default', () => {
    const mixed = normalizeKeyboardProfile(profile({ left: ['KeyJ'], light: ['KeyJ', 'KeyO'] }), DEFAULT_KEYBOARD_P1);
    assert.deepEqual(mixed.left, ['KeyJ'], 'the first action keeps the code');
    assert.deepEqual(mixed.light, ['KeyO'], 'the duplicate is dropped, the stored alias survives');
    const stolen = normalizeKeyboardProfile(profile({ left: ['KeyJ'] }), DEFAULT_KEYBOARD_P1);
    assert.ok(stolen.light.length >= 1);
    assert.ok(!stolen.light.includes('KeyJ'), 'the default that another action owns is skipped');
  });

  it('solo bindings add the arrow aliases while they stay unclaimed', () => {
    const solo = soloKeyBindings(DEFAULT_KEYBOARD_P1);
    assert.equal(solo.ArrowLeft, 'left');
    assert.equal(solo.ArrowRight, 'right');
    assert.equal(solo.ArrowUp, 'up');
    assert.equal(solo.ArrowDown, 'down');
    assert.equal(solo.KeyA, 'left');
    assert.equal(solo.KeyJ, 'light');

    const claimed = soloKeyBindings(normalizeKeyboardProfile(
      profile({ left: ['KeyA'], down: ['ArrowLeft'], light: ['ArrowRight'] }),
      DEFAULT_KEYBOARD_P1,
    ));
    assert.equal(claimed.ArrowLeft, 'down', 'a claimed arrow stops being an alias');
    assert.equal(claimed.ArrowRight, 'light');
    assert.equal(claimed.ArrowUp, 'up', 'the free arrows keep the alias');
  });
});

describe('assignment conflicts', () => {
  it('reports the same-profile holder and whether it would lose its last key', () => {
    const controls = controlsOf(profile({ light: ['KeyJ'], heavy: ['KeyK'] }), DEFAULT_KEYBOARD_P2);
    assert.deepEqual(assignmentConflict(controls, 'p1', 'heavy', 'KeyJ'), {
      kind: 'same', seat: 'p1', action: 'light', empties: true,
    });
    const withAlias = controlsOf(profile({ light: ['KeyJ', 'KeyO'], heavy: ['KeyK'] }));
    assert.deepEqual(assignmentConflict(withAlias, 'p1', 'heavy', 'KeyJ'), {
      kind: 'same', seat: 'p1', action: 'light', empties: false,
    });
    assert.equal(assignmentConflict(controls, 'p1', 'light', 'KeyJ'), null, 're-capturing the own primary is no conflict');
    assert.equal(assignmentConflict(controls, 'p1', 'dodge', 'KeyH'), null);
  });

  it('reports the other seat as a PvP conflict and keeps the own seat first', () => {
    const controls = controlsOf(profile({}), DEFAULT_KEYBOARD_P2);
    assert.deepEqual(assignmentConflict(controls, 'p1', 'light', 'Digit1'), {
      kind: 'other', seat: 'p2', action: 'light', empties: false,
    }, 'Digit1 is a P2 alias by default');
    const both = controlsOf(profile({ light: ['KeyJ'], heavy: ['Digit1'] }), profile({ light: ['Digit1', 'Numpad7'] }));
    assert.deepEqual(assignmentConflict(both, 'p1', 'dodge', 'Digit1'), {
      kind: 'same', seat: 'p1', action: 'heavy', empties: true,
    }, 'the own profile wins when both hold the code');
  });

  it('system keys stay reserved', () => {
    for (const code of ['Escape', 'KeyP', 'KeyR']) assert.ok(isReservedCode(code));
    assert.ok(!isReservedCode('KeyO'));
  });

  it('applying an assignment rebinds the primary, frees the old code and steals across seats', () => {
    const controls = controlsOf(profile({ light: ['KeyJ'] }), DEFAULT_KEYBOARD_P2);
    const patch = applyKeyboardAssignment(controls, 'p1', 'light', 'KeyO');
    assert.deepEqual(patch.keyboard.p1!.light, ['KeyO']);
    assert.deepEqual(patch.keyboard.p2, undefined, 'no cross-seat change when the code is free');

    const stolen = applyKeyboardAssignment(controls, 'p1', 'heavy', 'Digit1');
    assert.deepEqual(stolen.keyboard.p2!.light, ['Numpad7'], 'the alias leaves the other seat');
    assert.deepEqual(stolen.keyboard.p1!.heavy, ['Digit1']);
  });
});

describe('key labels', () => {
  it('prints physical, layout-independent caps', () => {
    assert.equal(keyLabel('KeyJ'), 'J');
    assert.equal(keyLabel('Digit1'), '1');
    assert.equal(keyLabel('Numpad7'), 'Num 7');
    assert.equal(keyLabel('NumpadDecimal'), 'Num .');
    assert.equal(keyLabel('ArrowLeft'), '←');
    assert.equal(keyLabel('Space'), 'Space');
    assert.equal(keyLabel('Semicolon'), 'Semicolon');
  });

  it('guide buttons print the primary codes of the profile', () => {
    assert.deepEqual(keyboardButtonLabels(DEFAULT_KEYBOARD_P1), { light: 'J', heavy: 'K', leadKick: 'N', rearKick: 'M', block: 'L' });
    assert.deepEqual(keyboardButtonLabels(DEFAULT_KEYBOARD_P2), {
      light: 'Num 7', heavy: 'Num 9', leadKick: 'Num 1', rearKick: 'Num 3', block: 'Num 5',
    });
    const moved = normalizeKeyboardProfile(profile({ light: ['KeyO'], block: ['Semicolon'] }), DEFAULT_KEYBOARD_P1);
    assert.deepEqual(keyboardButtonLabels(moved), { light: 'O', heavy: 'K', leadKick: 'N', rearKick: 'M', block: 'Semicolon' });
  });
});
