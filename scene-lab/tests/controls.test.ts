import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyKeyboardAssignment,
  applyKeyboardRemap,
  applyPadAssignment,
  applyPadRemap,
  assignmentConflict,
  DEFAULT_KEYBOARD_P1,
  DEFAULT_KEYBOARD_P2,
  DEFAULT_PAD_PROFILE,
  isAssignablePadButton,
  isReservedCode,
  KEYBOARD_ACTIONS,
  keyboardButtonLabels,
  keyboardCodeMap,
  keyLabel,
  MENU_PAD_PROFILE,
  normalizeKeyboardPair,
  normalizeKeyboardProfile,
  normalizePadProfile,
  padAssignmentConflict,
  padButtonLabel,
  padButtonLabels,
  padButtonMap,
  PAD_COMBAT_ACTIONS,
  padProfilesEqual,
  soloKeyBindings,
  type KeyboardProfile,
  type PadCombatAction,
  type PadProfile,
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

describe('keyboard seat pairs', () => {
  const sharedCodes = (pair: { p1: KeyboardProfile; p2: KeyboardProfile }): string[] => {
    const p1 = new Set(KEYBOARD_ACTIONS.flatMap(action => [...pair.p1[action]]));
    return KEYBOARD_ACTIONS.flatMap(action => [...pair.p2[action]]).filter(code => p1.has(code));
  };
  const keepWorkingKeys = (pair: { p1: KeyboardProfile; p2: KeyboardProfile }): void => {
    for (const seat of [pair.p1, pair.p2]) {
      for (const action of KEYBOARD_ACTIONS) assert.ok(seat[action].length >= 1, `${action} keeps a code`);
    }
  };

  it('a stored collision resolves in priority order and keeps the free aliases', () => {
    const pair = normalizeKeyboardPair(
      { p1: { light: ['Digit1'] }, p2: { light: ['Numpad7', 'Digit1'] } },
      { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 },
      ['p1', 'p2'],
    );
    assert.deepEqual(pair.p1.light, ['Digit1'], 'the priority seat keeps the code');
    assert.deepEqual(pair.p2.light, ['Numpad7'], 'the stored collision loses its duplicate');
    assert.deepEqual(pair.p2.heavy, DEFAULT_KEYBOARD_P2.heavy, 'a free historical alias survives');
    assert.deepEqual(pair.p1.heavy, DEFAULT_KEYBOARD_P1.heavy);
    assert.deepEqual(sharedCodes(pair), []);
    keepWorkingKeys(pair);
  });

  it('a per-seat reset never reclaims an assignment of the untouched seat, both directions', () => {
    // The observation: P1 holds Digit1 explicitly, P2 resets to its defaults
    // that still carry the old Digit1 alias — the alias must stay dropped.
    const current = {
      p1: normalizeKeyboardProfile({ light: ['Digit1'] }, DEFAULT_KEYBOARD_P1),
      p2: normalizeKeyboardProfile({ light: ['Numpad7'] }, DEFAULT_KEYBOARD_P2),
    };
    const resetP2 = normalizeKeyboardPair(
      { p1: current.p1, p2: DEFAULT_KEYBOARD_P2 },
      { p1: current.p1, p2: current.p2 },
      ['p1', 'p2'],
    );
    assert.deepEqual(resetP2.p1.light, ['Digit1'], 'the untouched seat keeps its assignment');
    assert.deepEqual(resetP2.p2.light, ['Numpad7'], 'the reset drops the colliding alias');
    assert.deepEqual(resetP2.p2.heavy, DEFAULT_KEYBOARD_P2.heavy, 'free default aliases survive');
    assert.deepEqual(sharedCodes(resetP2), []);
    keepWorkingKeys(resetP2);

    // The mirrored direction: P2 holds the P1 default block key, P1 resets —
    // the untouched P2 keeps KeyL and the reset seat keeps a working key.
    const mirrored = normalizeKeyboardPair(
      { p1: DEFAULT_KEYBOARD_P1, p2: normalizeKeyboardProfile({ block: ['KeyL'] }, DEFAULT_KEYBOARD_P2) },
      { p1: { ...DEFAULT_KEYBOARD_P1, block: ['Digit5'] }, p2: normalizeKeyboardProfile({ block: ['KeyL'] }, DEFAULT_KEYBOARD_P2) },
      ['p2', 'p1'],
    );
    assert.deepEqual(mirrored.p2.block, ['KeyL'], 'the untouched seat keeps its assignment');
    assert.deepEqual(mirrored.p1.block, ['Digit5'], 'the reset seat falls back to a working key');
    assert.deepEqual(mirrored.p1.light, DEFAULT_KEYBOARD_P1.light, 'the free defaults return');
    assert.deepEqual(sharedCodes(mirrored), []);
    keepWorkingKeys(mirrored);
  });

  it('an explicit handover keeps the target seat and repairs the stripped action', () => {
    // The override patch: P2 takes block KeyL, P1's lone block was stripped.
    const patch = applyKeyboardAssignment(controlsOf(profile({}), DEFAULT_KEYBOARD_P2), 'p2', 'block', 'KeyL');
    const pair = normalizeKeyboardPair(
      { p1: patch.keyboard.p1, p2: patch.keyboard.p2 },
      { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 },
      ['p1', 'p2'],
    );
    assert.deepEqual(pair.p2.block, ['KeyL'], 'the explicit target keeps the code');
    assert.notDeepEqual(pair.p1.block, [], 'the stripped action keeps a working key');
    assert.deepEqual(sharedCodes(pair), []);
    keepWorkingKeys(pair);
  });

  it('missing seats restore their full default lists and junk payloads fall back', () => {
    const pair = normalizeKeyboardPair(
      { p1: undefined, p2: undefined },
      { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 },
      ['p1', 'p2'],
    );
    assert.deepEqual(pair.p1, DEFAULT_KEYBOARD_P1);
    assert.deepEqual(pair.p2, DEFAULT_KEYBOARD_P2);
    const junk = normalizeKeyboardPair(
      { p1: 'junk', p2: { light: [42, 'Escape', 'Numpad7', 'Numpad7'] } },
      { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 },
      ['p1', 'p2'],
    );
    assert.deepEqual(junk.p1, DEFAULT_KEYBOARD_P1);
    assert.deepEqual(junk.p2.light, ['Numpad7'], 'garbage and duplicates fall to the first valid code');
  });

  it('the defaults themselves are cross-seat unique', () => {
    const pair = normalizeKeyboardPair(
      { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 },
      { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 },
      ['p1', 'p2'],
    );
    assert.deepEqual(pair.p1, DEFAULT_KEYBOARD_P1);
    assert.deepEqual(pair.p2, DEFAULT_KEYBOARD_P2);
    assert.deepEqual(sharedCodes(pair), []);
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

  it('a remap applies to the profiles that are current, not a stale full snapshot', () => {
    const stored = controlsOf(profile({ light: ['KeyO'] }), DEFAULT_KEYBOARD_P2);
    const remapped = applyKeyboardRemap(stored, { seat: 'p1', action: 'heavy', code: 'KeyY' });
    assert.equal(remapped.ok, true);
    if (!remapped.ok) return;
    assert.deepEqual(remapped.patch.keyboard.p1!.light, ['KeyO'], 'the other tab keeps its independent edit');
    assert.deepEqual(remapped.patch.keyboard.p1!.heavy, ['KeyY']);
  });

  it('an approved override is refused when the holder changed, keeping the last usable key', () => {
    const approved = assignmentConflict(
      controlsOf(profile({}), DEFAULT_KEYBOARD_P2),
      'p1',
      'heavy',
      'Digit1',
    );
    assert.deepEqual(approved, { kind: 'other', seat: 'p2', action: 'light', empties: false });
    const stored = controlsOf(profile({ light: ['Digit1'] }), profile({ light: ['Numpad7'] }));
    const refused = applyKeyboardRemap(stored, {
      seat: 'p1', action: 'heavy', code: 'Digit1', approved,
    });
    assert.equal(refused.ok, false);
    if (refused.ok) return;
    assert.equal(refused.reason, 'holder-changed');
    assert.deepEqual(refused.conflict, { kind: 'same', seat: 'p1', action: 'light', empties: true });
    const lastKey = applyKeyboardRemap(stored, {
      seat: 'p1', action: 'heavy', code: 'Digit1', approved: refused.conflict,
    });
    assert.equal(lastKey.ok, false);
    if (lastKey.ok) return;
    assert.equal(lastKey.reason, 'empties');
  });

  it('reserved codes stay refused at remap time', () => {
    const refused = applyKeyboardRemap(controlsOf(profile({}), DEFAULT_KEYBOARD_P2), {
      seat: 'p1', action: 'light', code: 'KeyP',
    });
    assert.deepEqual(refused, { ok: false, reason: 'reserved', conflict: null });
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
    assert.deepEqual(keyboardButtonLabels(DEFAULT_KEYBOARD_P1), { light: 'J', heavy: 'K', leadKick: 'N', rearKick: 'M', block: 'L', dodge: 'U' });
    assert.deepEqual(keyboardButtonLabels(DEFAULT_KEYBOARD_P2), {
      light: 'Num 7', heavy: 'Num 9', leadKick: 'Num 1', rearKick: 'Num 3', block: 'Num 5', dodge: 'Num .',
    });
    const moved = normalizeKeyboardProfile(profile({ light: ['KeyO'], block: ['Semicolon'] }), DEFAULT_KEYBOARD_P1);
    assert.deepEqual(keyboardButtonLabels(moved), { light: 'O', heavy: 'K', leadKick: 'N', rearKick: 'M', block: 'Semicolon', dodge: 'U' });
  });
});

const padWith = (rebound: Partial<Record<PadCombatAction, number[]>>): PadProfile => {
  const profile = { ...DEFAULT_PAD_PROFILE } as Record<PadCombatAction, number[]>;
  for (const [action, buttons] of Object.entries(rebound)) profile[action as PadCombatAction] = buttons;
  return profile;
};

describe('pad profiles', () => {
  it('defaults keep the shipped MK-like layout, block on both bumpers', () => {
    assert.deepEqual(padButtonMap(DEFAULT_PAD_PROFILE), {
      0: 'light', 1: 'leadKick', 2: 'heavy', 3: 'rearKick', 4: 'block', 5: 'block', 6: 'jump', 7: 'dodge',
    });
    for (const action of ['light', 'heavy', 'leadKick', 'rearKick', 'block', 'jump', 'dodge'] as const) {
      assert.ok(DEFAULT_PAD_PROFILE[action].length >= 1, `${action} keeps a button`);
    }
    assert.ok(padProfilesEqual(DEFAULT_PAD_PROFILE, normalizePadProfile(undefined, DEFAULT_PAD_PROFILE)));
  });

  it('every assignable button stays claimable and system buttons do not', () => {
    for (const button of [0, 1, 2, 3, 4, 5, 6, 7]) assert.ok(isAssignablePadButton(button));
    for (const value of [8, 9, 12, -1, 0.5, '0', NaN, null]) assert.equal(isAssignablePadButton(value), false);
  });

  it('normalizes full, partial and corrupt payloads per action', () => {
    const full = normalizePadProfile(padWith({ light: [4], heavy: [5], block: [0], dodge: [1] }), DEFAULT_PAD_PROFILE);
    assert.deepEqual(full.light, [4]);
    assert.deepEqual(full.block, [0]);

    const partial = normalizePadProfile(padWith({ light: [6] }), DEFAULT_PAD_PROFILE);
    assert.deepEqual(partial.light, [6]);
    assert.deepEqual(partial.heavy, DEFAULT_PAD_PROFILE.heavy, 'missing actions keep their defaults');

    const corrupt = normalizePadProfile({ light: [9, 12, 99, NaN], heavy: [3.5], leadKick: 'zero' }, DEFAULT_PAD_PROFILE);
    assert.deepEqual(corrupt.light, DEFAULT_PAD_PROFILE.light, 'system and unknown buttons fall back');
    assert.deepEqual(corrupt.heavy, DEFAULT_PAD_PROFILE.heavy);
    assert.deepEqual(corrupt.leadKick, DEFAULT_PAD_PROFILE.leadKick);
    assert.deepEqual(normalizePadProfile('junk', DEFAULT_PAD_PROFILE), DEFAULT_PAD_PROFILE);
  });

  it('duplicate buttons resolve first-wins and emptied actions take an unused default', () => {
    const mixed = normalizePadProfile(padWith({ light: [2], heavy: [2, 6] }), DEFAULT_PAD_PROFILE);
    assert.deepEqual(mixed.light, [2], 'the first action keeps the button');
    assert.deepEqual(mixed.heavy, [6], 'the duplicate is dropped, the stored alias survives');
    const stolen = normalizePadProfile(padWith({ light: [0], heavy: [2], leadKick: [1], rearKick: [3], block: [4, 5], jump: [6] }), DEFAULT_PAD_PROFILE);
    assert.deepEqual(stolen.dodge, [7], 'the untouched default survives');
  });

  it('conflicts live inside one profile; seats never fight over a button', () => {
    const profile = normalizePadProfile(padWith({}), DEFAULT_PAD_PROFILE);
    assert.deepEqual(padAssignmentConflict(profile, 'light', 4), { action: 'block', empties: false });
    const lone = normalizePadProfile(padWith({ block: [4] }), DEFAULT_PAD_PROFILE);
    assert.deepEqual(padAssignmentConflict(lone, 'heavy', 4), { action: 'block', empties: true });
    assert.deepEqual(padAssignmentConflict(lone, 'heavy', 5), null, 'a freed button is free for every action');
    assert.equal(padAssignmentConflict(profile, 'light', 0), null, 'recapturing the own primary is no conflict');
  });

  it('applying an assignment rebinds the primary, frees the old button and keeps aliases sane', () => {
    const moved = applyPadAssignment(DEFAULT_PAD_PROFILE, 'light', 6);
    assert.deepEqual(moved.light, [6]);
    assert.deepEqual(moved.jump, [], 'the stolen action empties under an explicit override');
    assert.deepEqual(
      normalizePadProfile(moved, DEFAULT_PAD_PROFILE).jump,
      [0],
      'normalization restores a button the emptied action can own',
    );

    const within = applyPadAssignment(DEFAULT_PAD_PROFILE, 'block', 5);
    assert.deepEqual(within.block, [5], 'recapturing the alias makes it primary');
  });

  it('a pad remap keeps independent buttons and refuses a changed holder', () => {
    const stored = normalizePadProfile({ light: [6] }, DEFAULT_PAD_PROFILE);
    const remapped = applyPadRemap(stored, {
      action: 'heavy', button: 7, approved: { action: 'dodge', empties: true },
    });
    assert.equal(remapped.ok, true);
    if (!remapped.ok) return;
    assert.deepEqual(remapped.profile.light, [6]);
    assert.deepEqual(remapped.profile.heavy, [7]);

    const approved = padAssignmentConflict(DEFAULT_PAD_PROFILE, 'light', 2);
    assert.deepEqual(approved, { action: 'heavy', empties: true });
    const moved = applyPadRemap(normalizePadProfile({ heavy: [3], rearKick: [2] }, DEFAULT_PAD_PROFILE), {
      action: 'light', button: 2, approved,
    });
    assert.equal(moved.ok, false);
    if (moved.ok) return;
    assert.equal(moved.reason, 'holder-changed');
    assert.deepEqual(moved.conflict, { action: 'rearKick', empties: true });
  });

  it('buttons print standard-position names from the profile', () => {
    assert.equal(padButtonLabel(0), 'A/×');
    assert.equal(padButtonLabel(6), 'LT');
    assert.equal(padButtonLabel(9), 'Menu');
    assert.equal(padButtonLabel(42), '#42');
    assert.deepEqual(padButtonLabels(DEFAULT_PAD_PROFILE), {
      light: 'A/×', heavy: 'X/□', leadKick: 'B/○', rearKick: 'Y/△', block: 'LB/RB', dodge: 'RT',
    });
    assert.deepEqual(padButtonLabels(normalizePadProfile(padWith({ light: [6], block: [5] }), DEFAULT_PAD_PROFILE)), {
      light: 'LT', heavy: 'X/□', leadKick: 'B/○', rearKick: 'Y/△', block: 'RB', dodge: 'RT',
    });
  });

  it('the fixed menu profile keeps confirm and back on the physical South and East buttons', () => {
    assert.deepEqual(MENU_PAD_PROFILE.light, [0], 'menu confirm is the physical South button');
    assert.deepEqual(MENU_PAD_PROFILE.leadKick, [1], 'menu back is the physical East button');
    for (const action of PAD_COMBAT_ACTIONS) {
      assert.ok(MENU_PAD_PROFILE[action].length > 0, `${action} keeps a menu button`);
    }
    // A rebound seat profile never leaks into the fixed menu layer.
    assert.notEqual(MENU_PAD_PROFILE, DEFAULT_PAD_PROFILE);
    assert.equal(padProfilesEqual(MENU_PAD_PROFILE, DEFAULT_PAD_PROFILE), true, 'the shipped default matches it today');
  });
});
