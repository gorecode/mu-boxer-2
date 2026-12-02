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

const stored = (overrides: Record<string, unknown> = {}): string => JSON.stringify({
  version: SETTINGS_VERSION,
  locale: 'en',
  soundEnabled: false,
  dev: { showHitboxes: true, combatCameraEnabled: false },
  ...overrides,
});

describe('settings model', () => {
  it('starts from the former game defaults', () => {
    assert.deepEqual(defaultSettings(), {
      version: 1,
      locale: 'ru',
      soundEnabled: true,
      dev: { showHitboxes: false, combatCameraEnabled: true },
    });
    assert.deepEqual(defaultSettings('en').dev, { showHitboxes: false, combatCameraEnabled: true });
  });

  it('reads a valid versioned payload including the stored camera choice', () => {
    const parsed = decodeSettings(stored());
    assert.deepEqual(parsed, {
      version: 1,
      locale: 'en',
      soundEnabled: false,
      dev: { showHitboxes: true, combatCameraEnabled: false },
    });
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
    assert.deepEqual(decodeSettings(payload, defaultSettings('en')), {
      version: 1,
      locale: 'en',
      soundEnabled: true,
      dev: { showHitboxes: false, combatCameraEnabled: false },
    });
    assert.deepEqual(normalizeSettings({ version: 1 }), defaultSettings());
    assert.deepEqual(normalizeSettings({ version: 1, dev: null }), defaultSettings());
  });

  it('merges one narrow change and preserves every neighbour, camera included', () => {
    const current = readSettings(stored());
    const louder = mergeSettings(current, { soundEnabled: true });
    assert.deepEqual(louder, {
      version: 1,
      locale: 'en',
      soundEnabled: true,
      dev: { showHitboxes: true, combatCameraEnabled: false },
    });

    const localized = mergeSettings(louder, { locale: 'ru' });
    assert.equal(localized.dev.combatCameraEnabled, false);
    assert.equal(localized.dev.showHitboxes, true);

    const hitboxes = mergeSettings(localized, { dev: { showHitboxes: false } });
    assert.equal(hitboxes.dev.combatCameraEnabled, false);
    assert.equal(hitboxes.soundEnabled, true);
    assert.equal(hitboxes.locale, 'ru');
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
    assert.equal(current.dev.combatCameraEnabled, false);
    assert.ok(settingsEqual(copy, { ...current, dev: { ...current.dev, combatCameraEnabled: true } }));
    assert.equal(settingsEqual(current, patch), false);
  });

  it('round-trips the exact contract', () => {
    const settings = readSettings(stored());
    assert.deepEqual(decodeSettings(encodeSettings(settings)), settings);
  });
});
