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
import { applyKeyboardAssignment, applyPadAssignment, DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2, DEFAULT_PAD_PROFILE, keyboardCodeMap, keyboardProfilesEqual } from '../src/game/controls.ts';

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
      { version: defaults.version, locale: defaults.locale, soundEnabled: defaults.soundEnabled, dev: defaults.dev },
      { version: 1, locale: 'ru', soundEnabled: true, dev: { showHitboxes: false, combatCameraEnabled: true } },
    );
    assert.deepEqual(defaults.controls.keyboard.p1, DEFAULT_KEYBOARD_P1);
    assert.deepEqual(defaults.controls.keyboard.p2, DEFAULT_KEYBOARD_P2);
    assert.deepEqual(defaults.controls.gamepad.p1, DEFAULT_PAD_PROFILE);
    assert.deepEqual(defaults.controls.gamepad.p2, DEFAULT_PAD_PROFILE);
    assert.deepEqual(defaultSettings('en').dev, { showHitboxes: false, combatCameraEnabled: true });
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
      controls: {
        keyboard: { p1: { light: ['KeyO'] } },
        gamepad: { p2: { ...DEFAULT_PAD_PROFILE, light: [6] } },
      },
    }))!;
    assert.deepEqual(parsed.controls.gamepad.p2.light, [6]);

    const keyed = mergeSettings(parsed, { controls: { keyboard: { p2: { ...DEFAULT_KEYBOARD_P2, light: ['Numpad8'] } } } });
    assert.deepEqual(keyed.controls.keyboard.p2.light, ['Numpad8']);
    assert.deepEqual(keyed.controls.keyboard.p1.light, ['KeyO']);
    assert.deepEqual(keyed.controls.gamepad.p2.light, [6], 'a keyboard update leaves the pad layout alone');

    const padded = mergeSettings(parsed, { controls: { gamepad: { p1: { ...DEFAULT_PAD_PROFILE, block: [5] } } } });
    assert.deepEqual(padded.controls.gamepad.p1.block, [5]);
    assert.deepEqual(padded.controls.gamepad.p2.light, [6]);
    assert.deepEqual(padded.controls.keyboard.p1.light, ['KeyO'], 'a pad update leaves the keyboard alone');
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

  it('round-trips the exact contract', () => {
    const settings = readSettings(stored());
    assert.deepEqual(decodeSettings(encodeSettings(settings)), settings);
    const moved = mergeSettings(settings, { controls: { keyboard: { p2: { ...DEFAULT_KEYBOARD_P2, jump: ['NumpadEnter'] } } } });
    assert.deepEqual(decodeSettings(encodeSettings(moved)), moved);
  });
});
