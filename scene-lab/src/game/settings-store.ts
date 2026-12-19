import { changeLocale, defaultLocale, i18n, onLocaleChange, readStoredLocale } from '../i18n/index.ts';
import {
  applyKeyboardRemap,
  applyPadRemap,
  type KeyboardRemap,
  type KeyboardRemapResult,
  type KeyboardSeat,
  type PadRemap,
  type PadRemapResult,
} from './controls.ts';
import {
  cloneSettings,
  defaultSettings,
  encodeSettings,
  mergeSettings,
  readSettings,
  settingsEqual,
  type GameSettings,
  type SettingsLocale,
  type SettingsPatch,
} from './settings.ts';

/** One versioned snapshot for the game shell and the standalone fight page. */
export const settingsStorageKey = 'mu-boxer.settings';

type SettingsStorage = Pick<Storage, 'getItem' | 'setItem'>;

function storage(): SettingsStorage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

function supportedLocale(language: string): SettingsLocale {
  return language === 'en' ? 'en' : 'ru';
}

/** Reads the snapshot; a missing, blocked or corrupt store keeps the game usable. */
function load(): GameSettings {
  const legacy = (readStoredLocale() ?? defaultLocale) as SettingsLocale;
  try {
    return readSettings(storage()?.getItem(settingsStorageKey) ?? null, legacy);
  } catch {
    return defaultSettings(legacy);
  }
}

let current: GameSettings = freeze(load());
const listeners = new Set<() => void>();

function freeze(settings: GameSettings): GameSettings {
  return Object.freeze({
    ...settings,
    dev: Object.freeze({ ...settings.dev }),
    controls: Object.freeze({
      ...settings.controls,
      keyboard: Object.freeze({
        p1: Object.freeze({ ...settings.controls.keyboard.p1 }),
        p2: Object.freeze({ ...settings.controls.keyboard.p2 }),
      }),
      gamepad: Object.freeze({
        p1: Object.freeze({ ...settings.controls.gamepad.p1 }),
        p2: Object.freeze({ ...settings.controls.gamepad.p2 }),
      }),
    }),
  });
}

function commit(next: GameSettings): void {
  if (settingsEqual(current, next)) return;
  current = freeze(next);
  for (const listener of [...listeners]) listener();
}

function persist(edit: (stored: GameSettings) => GameSettings): Promise<void> {
  const write = () => {
    const slot = storage();
    if (!slot) return;
    try {
      const legacy = readStoredLocale() ?? defaultLocale;
      const previous = readSettings(slot.getItem(settingsStorageKey), legacy);
      slot.setItem(settingsStorageKey, encodeSettings(edit(previous)));
    } catch {
      /* Private mode or a full quota: the choice stays applied for this page load. */
    }
  };
  const locks = globalThis.navigator?.locks;
  if (locks) return locks.request(settingsStorageKey, write).then(() => undefined).catch(() => undefined);
  write();
  return Promise.resolve();
}

function readStored(): GameSettings | undefined {
  const slot = storage();
  if (!slot) return undefined;
  try {
    const legacy = readStoredLocale() ?? defaultLocale;
    return readSettings(slot.getItem(settingsStorageKey), legacy);
  } catch {
    return undefined;
  }
}

async function withSettingsLock<T>(run: () => T): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return run();
  try {
    return await locks.request(settingsStorageKey, run);
  } catch {
    return run();
  }
}

/** Stable snapshot for `useSyncExternalStore`; frozen so consumers cannot mutate it. */
export function settings(): GameSettings {
  return current;
}

/** Independent copy for callers that need to hold values across updates. */
export function settingsSnapshot(): GameSettings {
  return cloneSettings(current);
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Applies one narrow patch: the locale goes through the existing i18n switch
 * (which also keeps `mu-boxer.locale` current), every other value is persisted
 * in the versioned snapshot. Storage failures never revert the in-memory state.
 */
export function updateSettings(patch: SettingsPatch): void {
  const next = mergeSettings(current, patch);
  if (settingsEqual(current, next)) return;
  const localeChanged = next.locale !== current.locale;
  commit(next);
  void persist(stored => mergeSettings(stored, patch));
  if (localeChanged) void changeLocale(next.locale);
}

/**
 * Rebinds one keyboard action under the settings lock. The stored profiles are
 * read at commit time, so a concurrent tab cannot restore a stale full layout.
 * A conflict is applied only when the current holder is the one the user
 * approved; otherwise the caller reconfirms against the live holder.
 */
export async function assignKeyboardBinding(remap: KeyboardRemap): Promise<KeyboardRemapResult> {
  return withSettingsLock(() => {
    const stored = readStored();
    const base = stored ?? current;
    const result = applyKeyboardRemap(base.controls, remap);
    if (!result.ok) {
      if (stored) commit(stored);
      return result;
    }
    const next = mergeSettings(base, { controls: result.patch });
    commit(next);
    if (stored) {
      try {
        storage()?.setItem(settingsStorageKey, encodeSettings(next));
      } catch {
        /* Private mode or a full quota: the choice stays applied for this page load. */
      }
    }
    return result;
  });
}

/** Rebinds one pad button of a seat under the same lock and stored-profile rule. */
export async function assignPadBinding(seat: KeyboardSeat, remap: PadRemap): Promise<PadRemapResult> {
  return withSettingsLock(() => {
    const stored = readStored();
    const base = stored ?? current;
    const result = applyPadRemap(base.controls.gamepad[seat], remap);
    if (!result.ok) {
      if (stored) commit(stored);
      return result;
    }
    const next = mergeSettings(base, { controls: { gamepad: { [seat]: result.profile } } });
    commit(next);
    if (stored) {
      try {
        storage()?.setItem(settingsStorageKey, encodeSettings(next));
      } catch {
        /* Private mode or a full quota: the choice stays applied for this page load. */
      }
    }
    return result;
  });
}

/** Restores every default, including the camera choice, and persists the result. */
export function resetSettings(): void {
  const next = defaultSettings();
  const localeChanged = next.locale !== current.locale;
  commit(next);
  void persist(() => next);
  if (localeChanged) void changeLocale(next.locale);
}

// A settings locale saved by the newer screen wins over the legacy key.
if (i18n.language !== current.locale) void changeLocale(current.locale);

onLocaleChange(() => {
  const locale = supportedLocale(i18n.language);
  if (locale === current.locale) return;
  commit({ ...current, locale });
  void persist(stored => mergeSettings(stored, { locale }));
});
