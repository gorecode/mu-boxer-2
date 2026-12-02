/**
 * Pure game-settings model: one versioned snapshot shared by the game shell,
 * the standalone fight page and the DEV tab. Storage access and locale
 * synchronisation live in `settings-store.ts`; this module only validates,
 * merges and clones plain data, so it stays usable outside the browser.
 *
 * `dev.combatCameraEnabled` is already part of the saved contract for the
 * future camera integration: the value survives unrelated edits and resets to
 * `true`, but no UI or runtime consumer exists until that task lands.
 */
export const SETTINGS_VERSION = 1;

export type SettingsLocale = 'ru' | 'en';

export interface SettingsDev {
  /** DEV hitbox overlay in the fight renderer. */
  showHitboxes: boolean;
  /** Stored for the camera integration; no consumer in the base settings task. */
  combatCameraEnabled: boolean;
}

export interface GameSettings {
  version: typeof SETTINGS_VERSION;
  locale: SettingsLocale;
  soundEnabled: boolean;
  dev: SettingsDev;
}

export interface SettingsPatch {
  locale?: SettingsLocale;
  soundEnabled?: boolean;
  dev?: Partial<SettingsDev>;
}

export function defaultSettings(locale: SettingsLocale = 'ru'): GameSettings {
  return {
    version: SETTINGS_VERSION,
    locale,
    soundEnabled: true,
    dev: { showHitboxes: false, combatCameraEnabled: true },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function localeOr(value: unknown, fallback: SettingsLocale): SettingsLocale {
  return value === 'ru' || value === 'en' ? value : fallback;
}

/**
 * Accepts only the known version and known fields. Unknown keys are ignored,
 * wrong field types fall back to `base`, and an unsupported payload shape or
 * version returns `undefined` so the caller can use its defaults.
 */
export function normalizeSettings(value: unknown, base: GameSettings = defaultSettings()): GameSettings | undefined {
  if (!isRecord(value) || value.version !== SETTINGS_VERSION) return undefined;
  const dev = isRecord(value.dev) ? value.dev : {};
  return {
    version: SETTINGS_VERSION,
    locale: localeOr(value.locale, base.locale),
    soundEnabled: boolOr(value.soundEnabled, base.soundEnabled),
    dev: {
      showHitboxes: boolOr(dev.showHitboxes, base.dev.showHitboxes),
      combatCameraEnabled: boolOr(dev.combatCameraEnabled, base.dev.combatCameraEnabled),
    },
  };
}

/** Parses one stored payload; malformed JSON, an unknown version or garbage yields `undefined`. */
export function decodeSettings(raw: string | null, base: GameSettings = defaultSettings()): GameSettings | undefined {
  if (raw === null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  return normalizeSettings(parsed, base);
}

export function encodeSettings(settings: GameSettings): string {
  return JSON.stringify(settings);
}

/**
 * Resolves one storage read: a valid payload wins, otherwise the legacy locale
 * choice is preserved and the rest falls back to defaults.
 */
export function readSettings(raw: string | null, legacyLocale: SettingsLocale = 'ru'): GameSettings {
  const base = defaultSettings(legacyLocale);
  return decodeSettings(raw, base) ?? base;
}

/** Copies the snapshot so callers can never mutate the stored one through an alias. */
export function cloneSettings(settings: GameSettings): GameSettings {
  return {
    version: SETTINGS_VERSION,
    locale: settings.locale,
    soundEnabled: settings.soundEnabled,
    dev: { ...settings.dev },
  };
}

export function settingsEqual(a: GameSettings, b: GameSettings): boolean {
  return a.version === b.version &&
    a.locale === b.locale &&
    a.soundEnabled === b.soundEnabled &&
    a.dev.showHitboxes === b.dev.showHitboxes &&
    a.dev.combatCameraEnabled === b.dev.combatCameraEnabled;
}

/** Merges one narrow patch, keeping every untouched field including the camera value. */
export function mergeSettings(current: GameSettings, patch: SettingsPatch): GameSettings {
  const dev = patch.dev
    ? {
      showHitboxes: typeof patch.dev.showHitboxes === 'boolean' ? patch.dev.showHitboxes : current.dev.showHitboxes,
      combatCameraEnabled: typeof patch.dev.combatCameraEnabled === 'boolean'
        ? patch.dev.combatCameraEnabled
        : current.dev.combatCameraEnabled,
    }
    : { ...current.dev };
  return {
    version: SETTINGS_VERSION,
    locale: patch.locale ?? current.locale,
    soundEnabled: typeof patch.soundEnabled === 'boolean' ? patch.soundEnabled : current.soundEnabled,
    dev,
  };
}
