import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cloneSettings,
  decodeSettings,
  defaultSettings,
  encodeSettings,
  mergeSettings,
  normalizeSettings,
  readSettings,
  settingsEqual,
  SETTINGS_VERSION,
  type GameSettings,
} from '../src/game/settings.ts';
import { applyKeyboardAssignment, applyPadAssignment, DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2, DEFAULT_PAD_PROFILE, KEYBOARD_ACTIONS, keyboardCodeMap, keyboardProfilesEqual } from '../src/game/controls.ts';

const stored = (overrides: Record<string, unknown> = {}): string => JSON.stringify({
  version: SETTINGS_VERSION,
  locale: 'en',
  soundEnabled: false,
  dev: { showHitboxes: true, combatCameraEnabled: false },
  ...overrides,
});

describe('settings model', () => {
  it('starts from the former game defaults', () => {
    const defaults = defaultSettings();
    assert.deepEqual(
      { version: defaults.version, locale: defaults.locale, soundEnabled: defaults.soundEnabled, difficulty: defaults.difficulty, dev: defaults.dev },
      { version: 1, locale: 'ru', soundEnabled: true, difficulty: 'street', dev: { showHitboxes: false, combatCameraEnabled: true } },
    );
    assert.deepEqual(defaults.controls.keyboard.p1, DEFAULT_KEYBOARD_P1);
    assert.deepEqual(defaults.controls.keyboard.p2, DEFAULT_KEYBOARD_P2);
    assert.deepEqual(defaults.controls.gamepad.p1, DEFAULT_PAD_PROFILE);
    assert.deepEqual(defaults.controls.gamepad.p2, DEFAULT_PAD_PROFILE);
    assert.deepEqual(defaultSettings('en').dev, { showHitboxes: false, combatCameraEnabled: true });
  });

  it('reads both existing difficulty profiles from a valid payload', () => {
    assert.equal(decodeSettings(stored({ difficulty: 'warmup' }))!.difficulty, 'warmup');
    assert.equal(decodeSettings(stored({ difficulty: 'street' }))!.difficulty, 'street');
  });

  it('an old snapshot without the difficulty field keeps the street default and its neighbours', () => {
    const parsed = decodeSettings(stored())!;
    assert.equal(parsed.difficulty, 'street');
    assert.equal(parsed.soundEnabled, false);
    assert.deepEqual(parsed.dev, { showHitboxes: true, combatCameraEnabled: false });
    assert.deepEqual(parsed.controls.keyboard.p1, DEFAULT_KEYBOARD_P1);
  });

  it('a wrong difficulty type or identifier falls back per field without dropping the rest', () => {
    for (const broken of ['hardcore', 2, null, { level: 'warmup' }]) {
      const parsed = decodeSettings(stored({ difficulty: broken }))!;
      assert.equal(parsed.difficulty, 'street', `fallback for ${JSON.stringify(broken)}`);
      assert.equal(parsed.locale, 'en');
      assert.deepEqual(parsed.dev, { showHitboxes: true, combatCameraEnabled: false });
    }
  });

  it('reads a valid versioned payload including the stored camera choice', () => {
    const parsed = decodeSettings(stored());
    assert.deepEqual(
      { locale: parsed!.locale, soundEnabled: parsed!.soundEnabled, dev: parsed!.dev },
      { locale: 'en', soundEnabled: false, dev: { showHitboxes: true, combatCameraEnabled: false } },
    );
    assert.deepEqual(parsed!.controls.keyboard.p1, DEFAULT_KEYBOARD_P1);
  });

  it('keeps the legacy language when no versioned payload exists or it is corrupt', () => {
    assert.equal(readSettings(null, 'en').locale, 'en');
    assert.deepEqual(readSettings('{broken', 'en'), defaultSettings('en'));
    assert.deepEqual(readSettings(JSON.stringify({ version: 99, locale: 'en' }), 'en'), defaultSettings('en'));
    assert.deepEqual(readSettings(JSON.stringify(['en']), 'en'), defaultSettings('en'));
  });

  it('ignores unknown fields and falls back per field without trusting the payload', () => {
    const payload = JSON.stringify({
      version: 1,
      locale: 'de',
      soundEnabled: 'yes',
      dev: { showHitboxes: 1, combatCameraEnabled: false, injected: 'x' },
      extra: { run: 'code' },
    });
    const parsed = decodeSettings(payload, defaultSettings('en'))!;
    assert.deepEqual(
      { locale: parsed.locale, soundEnabled: parsed.soundEnabled, dev: parsed.dev },
      { locale: 'en', soundEnabled: true, dev: { showHitboxes: false, combatCameraEnabled: false } },
    );
    assert.deepEqual(normalizeSettings({ version: 1 }), defaultSettings());
    assert.deepEqual(normalizeSettings({ version: 1, dev: null }), defaultSettings());
  });

  it('an old snapshot without the controls section receives the standard profiles', () => {
    const parsed = decodeSettings(stored())!;
    assert.deepEqual(parsed.controls.keyboard.p1, DEFAULT_KEYBOARD_P1);
    assert.deepEqual(parsed.controls.keyboard.p2, DEFAULT_KEYBOARD_P2);
  });

  it('a snapshot from before the pad section receives the standard pad profiles', () => {
    const parsed = decodeSettings(stored())!;
    assert.deepEqual(parsed.controls.gamepad.p1, DEFAULT_PAD_PROFILE);
    assert.deepEqual(parsed.controls.gamepad.p2, DEFAULT_PAD_PROFILE);
  });

  it('a corrupt pad section falls back per seat and never leaks into the keyboard', () => {
    const payload = stored({ controls: {
      keyboard: { p1: { light: ['KeyO'] } },
      gamepad: { p1: { light: [42, 'south', 9], heavy: [] }, p2: 'junk' },
    } });
    const parsed = decodeSettings(payload)!;
    assert.deepEqual(parsed.controls.gamepad.p1, DEFAULT_PAD_PROFILE, 'unassignable entries fall back');
    assert.deepEqual(parsed.controls.gamepad.p2, DEFAULT_PAD_PROFILE);
    assert.deepEqual(parsed.controls.keyboard.p1.light, ['KeyO'], 'the keyboard seat survives a corrupt pad seat');
    assert.deepEqual(parsed.controls.keyboard.p2, DEFAULT_KEYBOARD_P2);
  });

  it('narrow updates keep the sibling device section, both directions', () => {
    const parsed = decodeSettings(stored({
      difficulty: 'warmup',
      controls: {
        keyboard: { p1: { light: ['KeyO'] } },
        gamepad: { p2: { ...DEFAULT_PAD_PROFILE, light: [6] } },
      },
    }))!;
    assert.deepEqual(parsed.controls.gamepad.p2.light, [6]);
    assert.equal(parsed.difficulty, 'warmup');

    const keyed = mergeSettings(parsed, { controls: { keyboard: { p2: { ...DEFAULT_KEYBOARD_P2, light: ['Numpad8'] } } } });
    assert.deepEqual(keyed.controls.keyboard.p2.light, ['Numpad8']);
    assert.deepEqual(keyed.controls.keyboard.p1.light, ['KeyO']);
    assert.deepEqual(keyed.controls.gamepad.p2.light, [6], 'a keyboard update leaves the pad layout alone');
    assert.equal(keyed.difficulty, 'warmup');

    const padded = mergeSettings(parsed, { controls: { gamepad: { p1: { ...DEFAULT_PAD_PROFILE, block: [5] } } } });
    assert.deepEqual(padded.controls.gamepad.p1.block, [5]);
    assert.deepEqual(padded.controls.gamepad.p2.light, [6]);
    assert.deepEqual(padded.controls.keyboard.p1.light, ['KeyO'], 'a pad update leaves the keyboard alone');
    assert.equal(padded.difficulty, 'warmup');
  });

  it('merges one narrow change and preserves every neighbour, camera included', () => {
    const current = readSettings(stored());
    const louder = mergeSettings(current, { soundEnabled: true });
    assert.deepEqual(
      { locale: louder.locale, soundEnabled: louder.soundEnabled, dev: louder.dev },
      { locale: 'en', soundEnabled: true, dev: { showHitboxes: true, combatCameraEnabled: false } },
    );

    const localized = mergeSettings(louder, { locale: 'ru' });
    assert.equal(localized.dev.combatCameraEnabled, false);
    assert.equal(localized.dev.showHitboxes, true);

    const hitboxes = mergeSettings(localized, { dev: { showHitboxes: false } });
    assert.equal(hitboxes.dev.combatCameraEnabled, false);
    assert.equal(hitboxes.soundEnabled, true);
    assert.equal(hitboxes.locale, 'ru');
    assert.ok(keyboardProfilesEqual(hitboxes.controls.keyboard.p1, current.controls.keyboard.p1));
    assert.ok(keyboardProfilesEqual(hitboxes.controls.keyboard.p2, current.controls.keyboard.p2));
  });

  it('a difficulty patch changes only the difficulty and normalizes what it receives', () => {
    const current = readSettings(stored());
    const warmed = mergeSettings(current, { difficulty: 'warmup' });
    assert.equal(warmed.difficulty, 'warmup');
    assert.equal(warmed.soundEnabled, false);
    assert.deepEqual(warmed.dev, current.dev);
    assert.ok(keyboardProfilesEqual(warmed.controls.keyboard.p1, current.controls.keyboard.p1));

    // A bogus runtime patch keeps the current choice instead of storing it.
    const guarded = mergeSettings(warmed, { difficulty: 'hardcore' as never });
    assert.equal(guarded.difficulty, 'warmup');

    const back = mergeSettings(warmed, { difficulty: 'street' });
    assert.equal(back.difficulty, 'street');
    assert.equal(back.locale, 'en');
  });

  it('a controls patch replaces one seat and normalizes what it receives', () => {
    const current = readSettings(stored());
    const moved = mergeSettings(current, { controls: { keyboard: { p1: { light: ['KeyO'] } as never } } });
    assert.deepEqual(moved.controls.keyboard.p1.light, ['KeyO']);
    // A partial patch entry keeps every other action of that seat intact.
    assert.deepEqual(keyboardCodeMap(moved.controls.keyboard.p1), keyboardCodeMap({ ...DEFAULT_KEYBOARD_P1, light: ['KeyO'] }));
    assert.ok(keyboardProfilesEqual(moved.controls.keyboard.p2, DEFAULT_KEYBOARD_P2));
  });

  it('a same-profile steal survives normalization even when the victim precedes the claim', () => {
    const current = readSettings(stored());
    // Block takes Left's A the way the override applies it: left must end up with a working key.
    const moved = mergeSettings(current, {
      controls: applyKeyboardAssignment(current.controls, 'p1', 'block', 'KeyA'),
    });
    assert.deepEqual(moved.controls.keyboard.p1.block, ['KeyA']);
    assert.notDeepEqual(moved.controls.keyboard.p1.left, ['KeyA']);
    assert.equal(moved.controls.keyboard.p1.left.length, 1, 'left keeps one working key');

    // Rear kick takes Lead kick's B: the same ordering through the pad path.
    const kicked = mergeSettings(current, {
      controls: { gamepad: { p1: applyPadAssignment(DEFAULT_PAD_PROFILE, 'rearKick', 1) } },
    });
    assert.deepEqual(kicked.controls.gamepad.p1.rearKick, [1]);
    assert.deepEqual(kicked.controls.gamepad.p1.leadKick, [3], 'lead kick keeps a working button');
  });

  it('a stored cross-seat collision loads unique codes and keeps its neighbours', () => {
    const payload = stored({
      difficulty: 'warmup',
      controls: {
        keyboard: {
          p1: { light: ['Digit1'] },
          p2: { light: ['Numpad7', 'Digit1'] },
        },
        gamepad: { p1: { ...DEFAULT_PAD_PROFILE, light: [6] } },
      },
    });
    const parsed = decodeSettings(payload)!;
    assert.deepEqual(parsed.controls.keyboard.p1.light, ['Digit1'], 'P1 keeps the code it stored');
    assert.deepEqual(parsed.controls.keyboard.p2.light, ['Numpad7'], 'the duplicate leaves P2');
    assert.deepEqual(parsed.controls.keyboard.p2.heavy, DEFAULT_KEYBOARD_P2.heavy, 'a free historical alias survives');
    for (const seat of ['p1', 'p2'] as const) {
      for (const action of KEYBOARD_ACTIONS) {
        assert.ok(parsed.controls.keyboard[seat][action].length >= 1, `${seat} ${action} keeps a key`);
      }
    }
    const p1Codes = new Set(KEYBOARD_ACTIONS.flatMap(action => [...parsed.controls.keyboard.p1[action]]));
    for (const code of KEYBOARD_ACTIONS.flatMap(action => parsed.controls.keyboard.p2[action])) {
      assert.ok(!p1Codes.has(code), `${code} never drives both seats`);
    }
    assert.equal(parsed.difficulty, 'warmup');
    assert.equal(parsed.locale, 'en');
    assert.equal(parsed.soundEnabled, false);
    assert.deepEqual(parsed.dev, { showHitboxes: true, combatCameraEnabled: false });
    assert.deepEqual(parsed.controls.gamepad.p1.light, [6], 'the pad neighbour survives');
  });

  it('resetting one seat keeps the other seat and its neighbours, both directions', () => {
    const parsed = decodeSettings(stored({
      controls: { keyboard: { p1: { light: ['Digit1'] }, p2: { light: ['Numpad7'] } } },
    }))!;
    const resetP2 = mergeSettings(parsed, { controls: { keyboard: { p2: DEFAULT_KEYBOARD_P2 } } });
    assert.deepEqual(resetP2.controls.keyboard.p1.light, ['Digit1'], 'the untouched seat keeps its assignment');
    assert.deepEqual(resetP2.controls.keyboard.p2.light, ['Numpad7'], 'the reset does not reclaim Digit1');
    assert.deepEqual(resetP2.controls.keyboard.p2.heavy, DEFAULT_KEYBOARD_P2.heavy, 'free default aliases survive');
    assert.deepEqual(resetP2.controls.keyboard.p1, parsed.controls.keyboard.p1);
    assert.equal(resetP2.soundEnabled, false, 'neighbours survive');
    assert.equal(resetP2.difficulty, 'street');
    assert.deepEqual(resetP2.dev, parsed.dev);

    // The mirrored direction: P2 holds the P1 default block key, P1 resets.
    const mirrored = decodeSettings(stored({
      controls: { keyboard: { p1: { block: ['Digit5'] }, p2: { block: ['KeyL'] } } },
    }))!;
    const resetP1 = mergeSettings(mirrored, { controls: { keyboard: { p1: DEFAULT_KEYBOARD_P1 } } });
    assert.deepEqual(resetP1.controls.keyboard.p2.block, ['KeyL'], 'the untouched seat keeps its assignment');
    assert.deepEqual(resetP1.controls.keyboard.p1.block, ['Digit5'], 'the reset seat keeps a working key');
    assert.deepEqual(resetP1.controls.keyboard.p1.light, DEFAULT_KEYBOARD_P1.light, 'free defaults return');
  });

  it('an explicit handover patch stays unique and keeps every action working', () => {
    const parsed = decodeSettings(stored())!;
    const patch = applyKeyboardAssignment(parsed.controls, 'p1', 'light', 'Digit1');
    const moved = mergeSettings(parsed, { controls: patch });
    assert.deepEqual(moved.controls.keyboard.p1.light, ['Digit1'], 'the override target keeps the code');
    assert.deepEqual(moved.controls.keyboard.p2.light, ['Numpad7'], 'the handed-over alias leaves P2');
    const p1Codes = new Set(KEYBOARD_ACTIONS.flatMap(action => [...moved.controls.keyboard.p1[action]]));
    for (const code of KEYBOARD_ACTIONS.flatMap(action => moved.controls.keyboard.p2[action])) {
      assert.ok(!p1Codes.has(code), `${code} never drives both seats`);
    }
    // Re-loading the stored snapshot resolves the same way.
    const reloaded = decodeSettings(encodeSettings(moved))!;
    assert.ok(keyboardProfilesEqual(reloaded.controls.keyboard.p1, moved.controls.keyboard.p1));
    assert.ok(keyboardProfilesEqual(reloaded.controls.keyboard.p2, moved.controls.keyboard.p2));
  });

  it('a full reset returns collision-free defaults', () => {
    const defaults = defaultSettings();
    const p1Codes = new Set(KEYBOARD_ACTIONS.flatMap(action => [...defaults.controls.keyboard.p1[action]]));
    for (const code of KEYBOARD_ACTIONS.flatMap(action => defaults.controls.keyboard.p2[action])) {
      assert.ok(!p1Codes.has(code), `${code} is not shared by the defaults`);
    }
    assert.deepEqual(decodeSettings(encodeSettings(defaults)), defaults, 'the defaults round-trip exactly');
    // A collision-loaded snapshot written over by the full reset stays clean on reload.
    const collided = decodeSettings(stored({
      controls: { keyboard: { p1: { light: ['Digit1'] }, p2: { light: ['Numpad7', 'Digit1'] } } },
    }))!;
    const cleared = mergeSettings(collided, {
      controls: { keyboard: { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 } },
    });
    assert.deepEqual(cleared.controls.keyboard.p1, DEFAULT_KEYBOARD_P1);
    assert.deepEqual(cleared.controls.keyboard.p2, DEFAULT_KEYBOARD_P2);
    assert.deepEqual(decodeSettings(encodeSettings(cleared))!.controls.keyboard, cleared.controls.keyboard);
  });

  it('returns independent snapshots', () => {
    const current: GameSettings = readSettings(stored());
    const patch = mergeSettings(current, { soundEnabled: true });
    assert.notEqual(patch, current);
    assert.notEqual(patch.dev, current.dev);
    patch.dev.showHitboxes = false;
    patch.soundEnabled = false;
    assert.equal(current.dev.showHitboxes, true);
    assert.equal(current.soundEnabled, false);

    const copy = cloneSettings(current);
    copy.dev.combatCameraEnabled = true;
    (copy.controls.keyboard.p1.light as string[]).push('KeyQ');
    assert.equal(current.dev.combatCameraEnabled, false);
    assert.deepEqual(current.controls.keyboard.p1.light, ['KeyJ'], 'the cloned profile array is independent');
    assert.equal(settingsEqual(current, copy), false, 'the mutated clone diverges');

    const devOnly = cloneSettings(current);
    devOnly.dev.combatCameraEnabled = true;
    assert.ok(settingsEqual(devOnly, { ...current, dev: { ...current.dev, combatCameraEnabled: true } }));
    assert.equal(settingsEqual(current, patch), false);
  });

  it('equality tracks the keyboard profiles', () => {
    const base = readSettings(stored());
    const moved = mergeSettings(base, { controls: { keyboard: { p1: { light: ['KeyO'] } as never } } });
    assert.equal(settingsEqual(base, moved), false);
    assert.equal(settingsEqual(moved, mergeSettings(moved, { soundEnabled: true })), false);
    const same = mergeSettings(moved, { controls: { keyboard: { p1: moved.controls.keyboard.p1 } } });
    assert.equal(settingsEqual(moved, same), true);
  });

  it('equality and cloning track the difficulty choice', () => {
    const base = readSettings(stored());
    const warmed = mergeSettings(base, { difficulty: 'warmup' });
    assert.equal(settingsEqual(base, warmed), false);
    assert.equal(settingsEqual(warmed, mergeSettings(warmed, { difficulty: 'warmup' })), true);

    const copy = cloneSettings(warmed);
    assert.equal(copy.difficulty, 'warmup');
    assert.ok(settingsEqual(warmed, copy));
  });

  it('round-trips the exact contract', () => {
    const settings = readSettings(stored({ difficulty: 'warmup' }));
    assert.deepEqual(decodeSettings(encodeSettings(settings)), settings);
    const moved = mergeSettings(settings, { controls: { keyboard: { p2: { ...DEFAULT_KEYBOARD_P2, jump: ['NumpadEnter'] } } }, difficulty: 'street' });
    assert.equal(moved.difficulty, 'street');
    assert.deepEqual(decodeSettings(encodeSettings(moved)), moved);
  });
});
