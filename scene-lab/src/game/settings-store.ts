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
const pendingLocaleKey = 'mu-boxer.locale.pending';

type SettingsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

interface PendingLocale {
  locale: SettingsLocale;
  token: string;
}

/** The snapshot a pending reset replaces, by fingerprint; any later write makes the reset stale. */
interface PendingReset {
  reset: true;
  was: string;
}

type Pending = PendingLocale & Partial<PendingReset>;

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
function load(): { settings: GameSettings; reset: PendingReset | undefined } {
  const legacy = (readStoredLocale() ?? defaultLocale) as SettingsLocale;
  try {
    const raw = storedSnapshot();
    const pending = readPendingLocale(storage());
    const stored = readSettings(raw, legacy);
    if (!pending) return { settings: stored, reset: undefined };
    // A reset replays only over the snapshot it was issued against; a later write leaves just the locale.
    const reset = pending.reset && pending.was === fingerprint(raw) ? { reset: true as const, was: pending.was } : undefined;
    return { settings: mergeSettings(reset ? defaultSettings() : stored, { locale: pending.locale }), reset };
  } catch {
    return { settings: defaultSettings(legacy), reset: undefined };
  }
}

function storedSnapshot(): string | null {
  try {
    return storage()?.getItem(settingsStorageKey) ?? null;
  } catch {
    return null;
  }
}

function fingerprint(raw: string | null): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < (raw?.length ?? 0); index++) hash = Math.imul(hash ^ raw!.charCodeAt(index), 0x01000193);
  return `${raw?.length ?? -1}:${hash >>> 0}`;
}

const booted = load();
let pendingReset: PendingReset | undefined = booted.reset;
let current: GameSettings = freeze(booted.settings);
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

/** Resolves `true` once the snapshot holds the edit. */
function persist(edit: (stored: GameSettings, raw: string | null) => GameSettings): Promise<boolean> {
  const write = (): boolean => {
    const slot = storage();
    if (!slot) return false;
    try {
      const legacy = readStoredLocale() ?? defaultLocale;
      const raw = slot.getItem(settingsStorageKey);
      slot.setItem(settingsStorageKey, encodeSettings(edit(readSettings(raw, legacy), raw)));
      return true;
    } catch {
      /* Private mode or a full quota: the choice stays applied for this page load. */
      return false;
    }
  };
  const locks = globalThis.navigator?.locks;
  if (!locks) return Promise.resolve(write());
  return locks.request(settingsStorageKey, write).catch(() => false);
}

function readPendingLocale(slot: SettingsStorage | undefined): Pending | undefined {
  try {
    const parsed = JSON.parse(slot?.getItem(pendingLocaleKey) ?? 'null') as Pending | null;
    if ((parsed?.locale !== 'ru' && parsed?.locale !== 'en') || typeof parsed.token !== 'string') return undefined;
    return parsed.reset === true && typeof parsed.was === 'string' ? parsed : { locale: parsed.locale, token: parsed.token };
  } catch {
    return undefined;
  }
}

function writePendingLocale(pending: Pending | null): void {
  try {
    const slot = storage();
    if (pending) slot?.setItem(pendingLocaleKey, JSON.stringify(pending));
    else slot?.removeItem(pendingLocaleKey);
  } catch {
    /* Private mode or a full quota: the choice stays applied for this page load. */
  }
}

let pendingWrites = 0;

/**
 * A reload or an exit can precede the lock that guards the snapshot write, so
 * the choice is stored beside the snapshot at once and replayed at boot.
 * Without `edit` this is the reset itself or its validated recovery.
 */
function persistPending(edit?: (stored: GameSettings, raw: string | null) => GameSettings, recovering = false): void {
  const snapshot = current;
  const reset = pendingReset;
  const pending: Pending = { locale: snapshot.locale, ...(reset ?? {}), token: `${++pendingWrites}:${Math.random().toString(36).slice(2)}` };
  writePendingLocale(pending);
  // Only the reset's own write and its validated recovery replace the snapshot; a change queued behind a reset merges narrowly.
  const replaces = edit === undefined && reset !== undefined;
  const write = edit ?? (reset ? (recovering ? recoveredReset(snapshot, reset) : () => snapshot) : stored => mergeSettings(stored, { locale: snapshot.locale }));
  void persist(write).then(written => {
    if (replaces && written && pendingReset === reset) pendingReset = undefined;
    // A newer choice may repeat this locale, and a reset still owed keeps its marker: only a settled write clears its own token.
    if (written && pendingReset === undefined && readPendingLocale(storage())?.token === pending.token) writePendingLocale(null);
  });
}

/**
 * The boot check of a replayed reset can be stale by the time the lock is
 * granted, so it is repeated under the lock.
 */
function recoveredReset(snapshot: GameSettings, reset: PendingReset): (stored: GameSettings, raw: string | null) => GameSettings {
  return (stored, raw) => {
    const next = fingerprint(raw) === reset.was ? snapshot : mergeSettings(stored, { locale: snapshot.locale });
    // A page that has not moved on since the replay was queued shows what is stored.
    if (next !== snapshot && current === snapshot) commit(next);
    return next;
  };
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
  if (localeChanged) persistPending(stored => mergeSettings(stored, patch));
  else void persist(stored => mergeSettings(stored, patch));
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
  pendingReset = { reset: true, was: fingerprint(storedSnapshot()) };
  commit(next);
  persistPending();
  if (localeChanged) void changeLocale(next.locale);
}

// A settings locale saved by the newer screen wins over the legacy key.
if (i18n.language !== current.locale) void changeLocale(current.locale);
if (readPendingLocale(storage())) persistPending(undefined, true);

onLocaleChange(() => {
  const locale = supportedLocale(i18n.language);
  if (locale === current.locale) return;
  commit({ ...current, locale });
  persistPending(stored => mergeSettings(stored, { locale }));
});
