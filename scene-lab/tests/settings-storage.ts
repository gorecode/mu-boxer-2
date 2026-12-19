import { expect, type Page } from '@playwright/test';

/** Versioned settings slot shared by the game shell and the fight page. */
export const settingsStorageKey = 'mu-boxer.settings';

/**
 * Reads the committed settings snapshot. A shared Web Lock waits out an
 * in-flight persist; polling covers the gap before that persist requests the
 * lock. Specs keep immediate interaction assertions in the UI.
 */
export async function readCommittedSettingsJson(page: Page): Promise<string> {
  let raw: string | null = null;
  await expect.poll(async () => {
    raw = await page.evaluate(async (key) => {
      const read = () => localStorage.getItem(key);
      const locks = navigator.locks;
      if (!locks) return read();
      return locks.request(key, { mode: 'shared' }, read);
    }, settingsStorageKey);
    return raw;
  }).not.toBeNull();
  if (raw == null) throw new Error('settings snapshot was not committed');
  return raw;
}

/** Delays exclusive settings-lock callbacks so remaps cannot commit immediately. */
export async function delayExclusiveSettingsLock(page: Page, delayMs = 300): Promise<void> {
  await page.addInitScript(({ key, delayMs: waitMs }) => {
    const locks = navigator.locks;
    if (!locks) return;
    const original = locks.request.bind(locks);
    locks.request = ((name: string, optionsOrCallback: unknown, maybeCallback?: unknown) => {
      const hasOptions = typeof optionsOrCallback !== 'function';
      const callback = (hasOptions ? maybeCallback : optionsOrCallback) as (lock: unknown) => unknown;
      const options = hasOptions ? optionsOrCallback as { mode?: string } : undefined;
      const exclusive = !options || options.mode !== 'shared';
      const wrapped = async (lock: unknown) => {
        if (name === key && exclusive) {
          await new Promise(resolve => setTimeout(resolve, waitMs));
        }
        return callback(lock);
      };
      return hasOptions
        ? original(name, options as LockOptions, wrapped)
        : original(name, wrapped);
    }) as typeof locks.request;
  }, { key: settingsStorageKey, delayMs });
}
