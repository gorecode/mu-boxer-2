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
import { DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2, keyboardCodeMap, keyboardProfilesEqual } from '../src/game/controls.ts';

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
    assert.equal(defaults.controls.gamepad, undefined);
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

  it('sibling device sections pass through narrow updates untouched', () => {
    const gamepad = { p1: { south: 'light' }, p2: { south: 'light' } };
    const parsed = decodeSettings(stored({ difficulty: 'warmup', controls: { keyboard: { p1: { light: ['KeyO'] } }, gamepad } }))!;
    assert.deepEqual(parsed.controls.keyboard.p1.light, ['KeyO']);
    assert.deepEqual(parsed.controls.keyboard.p2, DEFAULT_KEYBOARD_P2);
    assert.deepEqual(parsed.controls.gamepad, gamepad);
    assert.equal(parsed.difficulty, 'warmup');

    const louder = mergeSettings(parsed, { soundEnabled: true });
    assert.equal(louder.controls.gamepad, parsed.controls.gamepad, 'the sibling section keeps its reference');
    assert.deepEqual(louder.controls.keyboard.p1.light, ['KeyO']);
    assert.equal(louder.difficulty, 'warmup');

    const keyed = mergeSettings(parsed, { controls: { keyboard: { p2: { ...DEFAULT_KEYBOARD_P2, light: ['Numpad8'] } } } });
    assert.deepEqual(keyed.controls.keyboard.p2.light, ['Numpad8']);
    assert.deepEqual(keyed.controls.keyboard.p1.light, ['KeyO']);
    assert.deepEqual(keyed.controls.gamepad, gamepad);
    assert.equal(keyed.difficulty, 'warmup');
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
