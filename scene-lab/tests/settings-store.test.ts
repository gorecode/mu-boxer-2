import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const settingsKey = 'mu-boxer.settings';
const legacyKey = 'mu-boxer.locale';
const pendingKey = 'mu-boxer.locale.pending';
const seededSnapshot = JSON.stringify({
  version: 1,
  locale: 'ru',
  soundEnabled: false,
  difficulty: 'street',
  dev: { showHitboxes: true, combatCameraEnabled: false },
});

type Store = typeof import('../src/game/settings-store.ts');

interface QueuedWrite { run: () => unknown; settle: (value: unknown) => void }

function installStorage(seed: Record<string, string>): Map<string, string> {
  const entries = new Map(Object.entries(seed));
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => { entries.set(key, value); },
      removeItem: (key: string) => { entries.delete(key); },
    },
  });
  return entries;
}

function installLockQueue(): QueuedWrite[] {
  const queued: QueuedWrite[] = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      locks: {
        request: (_name: string, run: () => unknown) =>
          new Promise<unknown>(settle => { queued.push({ run, settle }); }),
      },
    },
  });
  return queued;
}

const flush = (): Promise<void> => new Promise(resolve => { setImmediate(resolve); });

async function commit(queued: QueuedWrite[]): Promise<void> {
  const next = queued.shift();
  assert.ok(next, 'a queued settings write');
  next.settle(await next.run());
  await flush();
}

function abandon(queued: QueuedWrite[]): void {
  const next = queued.shift();
  assert.ok(next, 'a queued settings write');
}

async function useLocale(locale: 'ru' | 'en'): Promise<void> {
  const { changeLocale, i18n } = await import('../src/i18n/index.ts');
  i18n.off('languageChanged');
  await changeLocale(locale);
}

async function chooseLocale(store: Store, locale: 'ru' | 'en'): Promise<void> {
  const { i18n } = await import('../src/i18n/index.ts');
  i18n.off('languageChanged');
  store.updateSettings({ locale });
  await flush();
}

const storedLocale = (entries: Map<string, string>): string => JSON.parse(entries.get(settingsKey)!).locale;

let loads = 0;
async function open(): Promise<Store> {
  const { i18n } = await import('../src/i18n/index.ts');
  i18n.off('languageChanged');
  return import(`../src/game/settings-store.ts?load=${++loads}`);
}

describe('settings store locale marker', () => {
  it('replays the last of three queued choices on reload and clears the marker only on its own commit', async () => {
    const entries = installStorage({
      [settingsKey]: JSON.stringify({ version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: true, combatCameraEnabled: false } }),
      [legacyKey]: 'ru',
    });
    const queued = installLockQueue();
    const { changeLocale } = await import('../src/i18n/index.ts');

    const first = await open();
    assert.equal(first.settings().locale, 'ru');

    await changeLocale('en');
    await changeLocale('ru');
    await changeLocale('en');
    assert.equal(queued.length, 3);
    assert.equal(JSON.parse(entries.get(pendingKey)!).locale, 'en');
    assert.equal(storedLocale(entries), 'ru');

    await commit(queued);
    assert.equal(storedLocale(entries), 'en');
    await commit(queued);
    assert.equal(storedLocale(entries), 'ru');
    assert.equal(JSON.parse(entries.get(pendingKey)!).locale, 'en');

    queued.shift();

    const second = await open();
    assert.equal(second.settings().locale, 'en');
    assert.equal(storedLocale(entries), 'ru');
    assert.equal(queued.length, 1);

    await commit(queued);
    assert.equal(storedLocale(entries), 'en');
    assert.equal(entries.has(pendingKey), false);
    const stored = JSON.parse(entries.get(settingsKey)!);
    assert.equal(stored.soundEnabled, false);
    assert.deepEqual(stored.dev, { showHitboxes: true, combatCameraEnabled: false });
  });

  it('ignores a malformed marker and keeps a valid snapshot over the stale legacy key', async () => {
    const { i18n } = await import('../src/i18n/index.ts');
    const locale = i18n.language === 'en' ? 'en' : 'ru';
    const entries = installStorage({
      [settingsKey]: JSON.stringify({ version: 1, locale, soundEnabled: false, dev: { showHitboxes: true, combatCameraEnabled: false } }),
      [legacyKey]: locale === 'en' ? 'ru' : 'en',
    });
    const queued = installLockQueue();

    for (const marker of ['not json', '{"locale":"de","token":"1:x"}', '{"locale":"en"}', 'null']) {
      entries.set(pendingKey, marker);
      const store = await open();
      assert.equal(store.settings().locale, locale);
      assert.equal(store.settings().soundEnabled, false);
      assert.equal(store.settings().dev.showHitboxes, true);
      assert.equal(queued.length, 0);
      assert.equal(entries.get(pendingKey), marker);
    }
  });

  it('applies a choice in memory when storage is unavailable', async () => {
    const { changeLocale } = await import('../src/i18n/index.ts');
    const queued = installLockQueue();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });

    const store = await open();
    await flush();
    const next = store.settings().locale === 'en' ? 'ru' : 'en';
    await changeLocale(next);
    assert.equal(store.settings().locale, next);
    assert.equal(queued.length, 1);

    await commit(queued);
    assert.equal(store.settings().locale, next);
  });

  it('keeps a later edit and the restored sound when a reset is replayed after another tab wrote', async () => {
    const entries = installStorage({ [settingsKey]: seededSnapshot, [legacyKey]: 'ru' });
    const queued = installLockQueue();
    await useLocale('ru');
    const editor = await open();
    const resetting = await open();

    resetting.resetSettings();
    editor.updateSettings({ difficulty: 'warmup' });
    const replay = await open();
    assert.equal(queued.length, 3);
    assert.equal(replay.settings().soundEnabled, true);
    assert.equal(replay.settings().difficulty, 'street');

    await commit(queued);
    await commit(queued);
    await commit(queued);

    const stored = JSON.parse(entries.get(settingsKey)!);
    assert.equal(stored.locale, 'ru');
    assert.equal(stored.difficulty, 'warmup');
    assert.equal(stored.soundEnabled, true);
    assert.equal(replay.settings().difficulty, 'warmup');
    assert.equal(replay.settings().soundEnabled, true);
    assert.equal(entries.has(pendingKey), false);
  });

  it('keeps the new language, the later edit and the restored sound when all three writes drain', async () => {
    const entries = installStorage({ [settingsKey]: seededSnapshot, [legacyKey]: 'ru' });
    const queued = installLockQueue();
    await useLocale('ru');
    const editor = await open();
    const resetting = await open();

    resetting.resetSettings();
    editor.updateSettings({ difficulty: 'warmup' });
    await chooseLocale(resetting, 'en');
    assert.equal(queued.length, 3);

    await commit(queued);
    await commit(queued);
    await commit(queued);

    const stored = JSON.parse(entries.get(settingsKey)!);
    assert.equal(stored.locale, 'en');
    assert.equal(stored.difficulty, 'warmup');
    assert.equal(stored.soundEnabled, true);
    assert.equal(entries.has(pendingKey), false);
  });

  it('recovers the defaults and the chosen language after an interrupted reset and language change', async () => {
    const entries = installStorage({ [settingsKey]: seededSnapshot, [legacyKey]: 'ru' });
    const queued = installLockQueue();
    await useLocale('ru');
    const resetting = await open();

    resetting.resetSettings();
    await chooseLocale(resetting, 'en');
    assert.equal(queued.length, 2);
    abandon(queued);
    abandon(queued);

    const replay = await open();
    assert.equal(replay.settings().locale, 'en');
    assert.equal(replay.settings().soundEnabled, true);
    assert.equal(replay.settings().difficulty, 'street');
    assert.deepEqual(replay.settings().dev, { showHitboxes: false, combatCameraEnabled: true });
    assert.equal(queued.length, 1);

    await commit(queued);

    const stored = JSON.parse(entries.get(settingsKey)!);
    assert.equal(stored.locale, 'en');
    assert.equal(stored.soundEnabled, true);
    assert.equal(stored.difficulty, 'street');
    assert.deepEqual(stored.dev, { showHitboxes: false, combatCameraEnabled: true });
    assert.equal(entries.has(pendingKey), false);
  });

  it('never wipes unrelated fields for a stale or malformed reset marker', async () => {
    const entries = installStorage({ [settingsKey]: seededSnapshot, [legacyKey]: 'ru' });
    const queued = installLockQueue();
    await useLocale('ru');
    const editor = await open();
    const resetting = await open();

    resetting.resetSettings();
    editor.updateSettings({ difficulty: 'warmup' });
    abandon(queued);
    await commit(queued);

    const replay = await open();
    assert.equal(replay.settings().difficulty, 'warmup');
    assert.equal(replay.settings().soundEnabled, false);
    assert.deepEqual(replay.settings().dev, { showHitboxes: true, combatCameraEnabled: false });
    await commit(queued);

    const kept = JSON.parse(entries.get(settingsKey)!);
    assert.equal(kept.difficulty, 'warmup');
    assert.equal(kept.soundEnabled, false);
    assert.deepEqual(kept.dev, { showHitboxes: true, combatCameraEnabled: false });
    assert.equal(entries.has(pendingKey), false);

    for (const marker of ['{"locale":"ru","token":"1:x","reset":true,"was":42}', '{"locale":"ru","token":"1:x","reset":true}']) {
      const malformed = installStorage({ [settingsKey]: seededSnapshot, [legacyKey]: 'ru', [pendingKey]: marker });
      const recovery = installLockQueue();
      await useLocale('ru');

      const store = await open();
      assert.equal(store.settings().soundEnabled, false);
      assert.deepEqual(store.settings().dev, { showHitboxes: true, combatCameraEnabled: false });
      assert.equal(recovery.length, 1);
      await commit(recovery);

      const untouched = JSON.parse(malformed.get(settingsKey)!);
      assert.equal(untouched.soundEnabled, false);
      assert.deepEqual(untouched.dev, { showHitboxes: true, combatCameraEnabled: false });
      assert.equal(malformed.has(pendingKey), false);
    }
  });
});
