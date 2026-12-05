/**
 * Pure game-settings model: one versioned snapshot shared by the game shell,
 * the standalone fight page and the DEV tab. Storage access and locale
 * synchronisation live in `settings-store.ts`; this module only validates,
 * merges and clones plain data, so it stays usable outside the browser.
 *
 * `dev.combatCameraEnabled` drives the DEV camera switch and the fight host's
 * `cameraEnabled`; the value survives unrelated edits and resets to `true`.
 * `difficulty` is the story-fight profile; the fight hosts read it at every
 * launch and the standalone select writes it back, so one choice serves both.
 * `controls.keyboard.p1/p2` are the keyboard seat profiles; a snapshot from
 * before that section keeps its defaults, and sibling device sections added by
 * parallel settings work pass through untouched.
 */
import {
  DEFAULT_KEYBOARD_P1,
  DEFAULT_KEYBOARD_P2,
  KEYBOARD_ACTIONS,
  keyboardProfilesEqual,
  normalizeKeyboardProfile,
  type KeyboardProfile,
  type KeyboardSeat,
} from './controls.ts';
import type { Difficulty } from '../fight/difficulty.ts';

export const SETTINGS_VERSION = 1;

export type SettingsLocale = 'ru' | 'en';

export interface SettingsDev {
  /** DEV hitbox overlay in the fight renderer. */
  showHitboxes: boolean;
  /** DEV combat camera; applied by the next fight launch. */
  combatCameraEnabled: boolean;
}

export interface SettingsControlsKeyboard {
  p1: KeyboardProfile;
  p2: KeyboardProfile;
}

export interface SettingsControls {
  keyboard: SettingsControlsKeyboard;
  /**
   * Profiles of other devices (gamepad seats) belong to parallel settings
   * work; until their own validation lands, a record here passes through
   * narrow updates untouched instead of being dropped.
   */
  gamepad?: Record<string, unknown>;
}

export interface GameSettings {
  version: typeof SETTINGS_VERSION;
  locale: SettingsLocale;
  soundEnabled: boolean;
  /** Story-fight profile of the two existing levels; read at every fight launch. */
  difficulty: Difficulty;
  dev: SettingsDev;
  controls: SettingsControls;
}

export interface SettingsPatch {
  locale?: SettingsLocale;
  soundEnabled?: boolean;
  difficulty?: Difficulty;
  dev?: Partial<SettingsDev>;
  controls?: {
    keyboard?: { p1?: KeyboardProfile; p2?: KeyboardProfile };
  };
}

export function defaultControls(): SettingsControls {
  return {
    keyboard: { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 },
  };
}

export function defaultSettings(locale: SettingsLocale = 'ru'): GameSettings {
  return {
    version: SETTINGS_VERSION,
    locale,
    soundEnabled: true,
    difficulty: 'street',
    dev: { showHitboxes: false, combatCameraEnabled: true },
    controls: defaultControls(),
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

function difficultyOr(value: unknown, fallback: Difficulty): Difficulty {
  return value === 'warmup' || value === 'street' ? value : fallback;
}

function keyboardOr(value: unknown, base: SettingsControlsKeyboard): SettingsControlsKeyboard {
  const raw = isRecord(value) ? value : {};
  return {
    p1: normalizeKeyboardProfile(raw.p1, base.p1),
    p2: normalizeKeyboardProfile(raw.p2, base.p2),
  };
}

function controlsOr(value: unknown, base: SettingsControls): SettingsControls {
  const raw = isRecord(value) ? value : {};
  const gamepad = isRecord(raw.gamepad) ? raw.gamepad : undefined;
  return {
    keyboard: keyboardOr(raw.keyboard, base.keyboard),
    ...(gamepad ? { gamepad } : {}),
  };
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
    difficulty: difficultyOr(value.difficulty, base.difficulty),
    dev: {
      showHitboxes: boolOr(dev.showHitboxes, base.dev.showHitboxes),
      combatCameraEnabled: boolOr(dev.combatCameraEnabled, base.dev.combatCameraEnabled),
    },
    controls: controlsOr(value.controls, base.controls),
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

const SEATS: readonly KeyboardSeat[] = ['p1', 'p2'];

/** Copies the snapshot so callers can never mutate the stored one through an alias. */
export function cloneSettings(settings: GameSettings): GameSettings {
  const profiles = {} as Record<KeyboardSeat, KeyboardProfile>;
  for (const seat of SEATS) {
    const profile = {} as Record<string, readonly string[]>;
    for (const action of KEYBOARD_ACTIONS) profile[action] = [...settings.controls.keyboard[seat][action]];
    profiles[seat] = profile as KeyboardProfile;
  }
  return {
    version: SETTINGS_VERSION,
    locale: settings.locale,
    soundEnabled: settings.soundEnabled,
    difficulty: settings.difficulty,
    dev: { ...settings.dev },
    controls: {
      keyboard: { p1: profiles.p1!, p2: profiles.p2! },
      ...(settings.controls.gamepad ? { gamepad: settings.controls.gamepad } : {}),
    },
  };
}

export function settingsEqual(a: GameSettings, b: GameSettings): boolean {
  return a.version === b.version &&
    a.locale === b.locale &&
    a.soundEnabled === b.soundEnabled &&
    a.difficulty === b.difficulty &&
    a.dev.showHitboxes === b.dev.showHitboxes &&
    a.dev.combatCameraEnabled === b.dev.combatCameraEnabled &&
    keyboardProfilesEqual(a.controls.keyboard.p1, b.controls.keyboard.p1) &&
    keyboardProfilesEqual(a.controls.keyboard.p2, b.controls.keyboard.p2);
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
  const patchControls = patch.controls ?? {};
  const patchKeyboard = patchControls.keyboard ?? {};
  return {
    version: SETTINGS_VERSION,
    locale: patch.locale ?? current.locale,
    soundEnabled: typeof patch.soundEnabled === 'boolean' ? patch.soundEnabled : current.soundEnabled,
    difficulty: patch.difficulty ? difficultyOr(patch.difficulty, current.difficulty) : current.difficulty,
    dev,
    controls: {
      ...current.controls,
      keyboard: {
        p1: patchKeyboard.p1
          ? normalizeKeyboardProfile(patchKeyboard.p1, current.controls.keyboard.p1)
          : current.controls.keyboard.p1,
        p2: patchKeyboard.p2
          ? normalizeKeyboardProfile(patchKeyboard.p2, current.controls.keyboard.p2)
          : current.controls.keyboard.p2,
      },
    },
  };
}
