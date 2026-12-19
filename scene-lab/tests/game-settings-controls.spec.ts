import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2, type KeyboardProfile } from '../src/game/controls.ts';
import { delayExclusiveSettingsLock, readCommittedSettingsJson } from './settings-storage.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

const origin = harness.previewBase;
const gameUrl = `${origin}/game.html`;

/** A valid full profile: the standard one with the given actions rebound. */
const profileWith = (rebound: Partial<Record<keyof KeyboardProfile, string[]>>): KeyboardProfile => {
  const profile = { ...DEFAULT_KEYBOARD_P1 } as Record<keyof KeyboardProfile, string[]>;
  for (const [action, codes] of Object.entries(rebound)) profile[action as keyof KeyboardProfile] = codes;
  return profile;
};
const p2With = (rebound: Partial<Record<keyof KeyboardProfile, string[]>>): KeyboardProfile => {
  const profile = { ...DEFAULT_KEYBOARD_P2 } as Record<keyof KeyboardProfile, string[]>;
  for (const [action, codes] of Object.entries(rebound)) profile[action as keyof KeyboardProfile] = codes;
  return profile;
};
const storedControls = async (page: Page) => JSON.parse(await readCommittedSettingsJson(page)).controls.keyboard as {
  p1: KeyboardProfile;
  p2: KeyboardProfile;
};

if (process.env.DELAY_SETTINGS_LOCK === '1') {
  test.beforeEach(async ({ page }) => {
    await delayExclusiveSettingsLock(page);
  });
}

async function openControls(page: Page, lightCap = 'J'): Promise<void> {
  await page.goto(gameUrl);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#settings').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await page.locator('#settings-tab-controls').click();
  await expect(page.locator('#settings-panel-controls')).toBeVisible();
  await expect(page.locator('#settings-key-p1-light')).toHaveText(lightCap);
}

test('capture takes the next new press, cancels, keeps system keys and survives a reload', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await openControls(page);

  await page.locator('#settings-key-p1-light').click();
  await expect(page.locator('#settings-key-p1-light')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('KeyO');
  await expect(page.locator('#settings-key-p1-light')).toHaveText('O');
  await expect(page.locator('#settings-controls-status')).toContainText('Лёгкий удар — O');
  await expect.poll(async () => (await storedControls(page)).p1.light).toEqual(['KeyO']);
  expect((await storedControls(page)).p1.heavy).toEqual(['KeyK']);

  // The opening press and Escape keep their own paths: the capture closes, the screen stays.
  await page.locator('#settings-key-p1-heavy').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-key-p1-heavy')).toHaveText('K');
  await expect(page.locator('#settings-screen')).toBeVisible();
  await page.locator('#settings-key-p1-heavy').click();
  await page.keyboard.press('Tab');
  await expect(page.locator('#settings-key-p1-heavy')).toHaveText('K');

  // P and R are reserved for pause and restart.
  await page.locator('#settings-key-p1-jump').click();
  await page.keyboard.press('KeyP');
  await expect(page.locator('#settings-controls-status')).toContainText('P — системная');
  await expect(page.locator('#settings-key-p1-jump')).toHaveText('Space');

  // A capture press is swallowed: nothing behind attacks or leaves the screen.
  await page.locator('#settings-key-p1-dodge').click();
  await page.keyboard.down('KeyU');
  await page.keyboard.up('KeyU');
  await expect(page.locator('#settings-key-p1-dodge')).toHaveText('U');

  await page.reload();
  await openControls(page, 'O');
  expect((await storedControls(page)).p1.light).toEqual(['KeyO']);
});

test('conflicts are shown with their holder and need the explicit override', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await openControls(page);

  // Digit1 is a P2 alias: the conflict names the holder profile and an override steals it.
  await page.locator('#settings-key-p1-light').click();
  await page.keyboard.press('Digit1');
  await expect(page.locator('#settings-controls-conflict')).toContainText('Игрок 2');
  await expect(page.locator('#settings-controls-conflict')).toContainText('Лёгкий удар');
  await page.locator('#settings-controls-cancel').click();
  await expect(page.locator('#settings-controls-conflict')).toHaveText('');
  await expect(page.locator('#settings-key-p1-light')).toHaveText('J', { timeout: 2_000 });

  await page.locator('#settings-key-p1-light').click();
  await page.keyboard.press('Digit1');
  await page.locator('#settings-controls-override').click();
  await expect(page.locator('#settings-key-p1-light')).toHaveText('1');
  await expect.poll(async () => (await storedControls(page)).p1.light).toEqual(['Digit1']);
  await expect.poll(async () => (await storedControls(page)).p2.light).toEqual(['Numpad7']);

  // Stealing a P2 seat's last key is refused: only the cancel path remains.
  await page.locator('#settings-key-p1-block').click();
  await page.keyboard.press('Digit5');
  await page.locator('#settings-controls-override').click();
  await expect(page.locator('#settings-key-p1-block')).toHaveText('5');
  await expect.poll(async () => (await storedControls(page)).p2.block).toEqual(['Numpad5']);
  await page.locator('#settings-key-p1-block').click();
  await page.keyboard.press('Numpad5');
  await expect(page.locator('#settings-controls-conflict')).toContainText('без единой клавиши');
  await expect(page.locator('#settings-controls-override')).toBeHidden();
  await page.locator('#settings-controls-cancel').click();
  await expect.poll(async () => (await storedControls(page)).p2.block).toEqual(['Numpad5']);
  expect((await storedControls(page)).p1.light).toEqual(['Digit1']);
});

test('the seat switcher, per-profile reset and the full reset keep their borders', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await openControls(page);
  await page.locator('#settings-key-p1-light').click();
  await page.keyboard.press('KeyO');
  await expect(page.locator('#settings-key-p1-light')).toHaveText('O');
  await expect.poll(async () => (await storedControls(page)).p1.light).toEqual(['KeyO']);

  await page.locator('#settings-controls-seat-p2').click();
  await expect(page.locator('#settings-key-p2-light')).toHaveText('Num 7');
  await expect(page.locator('#settings-key-p2-jump')).toHaveText('Num 0');
  await page.locator('#settings-key-p2-heavy').click();
  await page.keyboard.press('Numpad8');
  await expect(page.locator('#settings-key-p2-heavy')).toHaveText('Num 8');

  await page.locator('#settings-controls-reset').click();
  await expect(page.locator('#settings-key-p2-heavy')).toHaveText('Num 9');
  await expect.poll(async () => (await storedControls(page)).p2).toEqual(DEFAULT_KEYBOARD_P2);
  expect((await storedControls(page)).p1.light).toEqual(['KeyO']);

  // RU/EN and NumLock never change a physical code: the cap labels stay stable.
  await page.locator('#settings-tab-game').click();
  await page.locator('#settings-lang-en').click();
  await page.locator('#settings-tab-controls').click();
  await expect(page.locator('#settings-key-p2-light')).toHaveText('Num 7');
  await expect(page.locator('#settings-tab-controls')).toHaveText('CONTROLS');
});

test('a per-seat reset never hands a shared key back to the other seat', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await openControls(page);

  // The observation setup: P1 takes Digit1, the old P2 alias is handed over
  // through the explicit override.
  await page.locator('#settings-key-p1-light').click();
  await page.keyboard.press('Digit1');
  await page.locator('#settings-controls-override').click();
  await expect(page.locator('#settings-key-p1-light')).toHaveText('1');
  await expect.poll(async () => (await storedControls(page)).p1.light).toEqual(['Digit1']);
  await expect.poll(async () => (await storedControls(page)).p2.light).toEqual(['Numpad7']);

  // Resetting P2 must not reclaim Digit1 behind the explicit handover.
  await page.locator('#settings-controls-seat-p2').click();
  await page.locator('#settings-controls-reset').click();
  await expect(page.locator('#settings-key-p2-light')).toHaveText('Num 7');
  await expect.poll(async () => (await storedControls(page)).p2.light).toEqual(['Numpad7']);
  const after = await storedControls(page);
  expect(after.p2.light).toEqual(['Numpad7']);
  expect(after.p1.light).toEqual(['Digit1']);

  // The reload normalizes the stored snapshot the same way.
  await page.reload();
  await openControls(page, '1');
  const reloaded = await storedControls(page);
  expect(reloaded.p1.light).toEqual(['Digit1']);
  expect(reloaded.p2.light).toEqual(['Numpad7']);
});

test('PvP resolves the shared keyboard after the reset: Digit1 is P1, Numpad7 is P2', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop two-keyboard-group route');
  test.setTimeout(120_000);
  const saved = JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    dev: { showHitboxes: false, combatCameraEnabled: true },
    controls: { keyboard: { p1: profileWith({ light: ['Digit1'] }), p2: p2With({ light: ['Numpad7'] }) } },
  });
  await page.addInitScript(`localStorage.setItem('mu-boxer.settings', ${JSON.stringify(saved)})`);
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });

  const technique = page.locator('#player-technique');
  await page.keyboard.press('Digit1');
  await expect(technique).toContainText('ДЖЕБ');
  await expect(technique).toContainText('P1');
  await expect(technique).toBeHidden({ timeout: 15_000 });

  await page.keyboard.press('Numpad7');
  await expect(technique).toContainText('ТЫЧОК');
  await expect(technique).toContainText('P2');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#versus-quit').click();
  await expect(page.locator('#menu')).toBeVisible();
});

test('the saved P1 keys walk, strike and throw the crouch special while the old key goes dead', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const saved = JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    dev: { showHitboxes: false, combatCameraEnabled: true },
    controls: { keyboard: { p1: profileWith({ left: ['KeyH'], light: ['KeyO'] }), p2: DEFAULT_KEYBOARD_P2 } },
  });
  await page.addInitScript(`localStorage.setItem('mu-boxer.settings', ${JSON.stringify(saved)})`);
  await page.clock.install({ time: new Date('2026-11-25T09:00:00Z') });
  await page.goto('./fight.html?renderScale=0.25');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-25T10:00:00Z'));
  // The idle training dummy keeps the worker from answering, so every press stays deterministic.
  await page.locator('#training-mode').check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  // The rebound direction walks.
  const before = Number(await page.locator('#arena').getAttribute('data-player-x'));
  await page.keyboard.down('KeyH');
  await page.clock.runFor(500);
  await page.keyboard.up('KeyH');
  expect(Number(await page.locator('#arena').getAttribute('data-player-x'))).toBeLessThan(before);
  await page.clock.runFor(350);

  // The rebound light strikes; the old key stays dead.
  await page.keyboard.press('KeyO');
  await page.clock.runFor(120);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', 'jab');
  await page.clock.runFor(2600);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', '');
  // A Russian keyboard layout prints Щ for this code: the physical code decides.
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyO', key: 'Щ', bubbles: true })));
  await page.clock.runFor(120);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', /jab|cross/);
  await page.clock.runFor(3000);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', '');
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(120);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', '');

  // The crouch special reads the rebound directions and the semantic kick key.
  await page.keyboard.down('KeyS');
  await page.keyboard.press('KeyN');
  await page.clock.runFor(120);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', 'crouchKick');
  await page.keyboard.up('KeyS');

  // The in-game reference prints the current caps.
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-list')).toContainText('O');
  await expect(page.locator('#guide-list')).not.toContainText('J');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
});

test('the PvP pause settings rebind a live seat and the match survives the apply', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad-and-keyboard route');
  test.setTimeout(180_000);
  const saved = JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    dev: { showHitboxes: false, combatCameraEnabled: true },
    controls: { keyboard: { p1: DEFAULT_KEYBOARD_P1, p2: p2With({ light: ['Numpad8'] }) } },
  });
  await page.addInitScript(`localStorage.setItem('mu-boxer.settings', ${JSON.stringify(saved)})`);
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });

  const technique = page.locator('#player-technique');
  await page.keyboard.press('Numpad8');
  await expect(technique).toContainText('ТЫЧОК');
  await expect(technique).toContainText('P2');
  await expect(technique).toBeHidden({ timeout: 15_000 });

  await page.keyboard.press('Numpad7');
  await page.waitForTimeout(400);
  await expect(technique).toBeHidden({ timeout: 5_000 });

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#versus-settings-toggle').click();
  await page.locator('#settings-tab-controls').click();
  await page.locator('#settings-controls-seat-p2').click();
  await page.locator('#settings-key-p2-light').click();
  await page.keyboard.press('NumpadEnter');
  await expect(page.locator('#settings-key-p2-light')).toHaveText('Num Enter');
  await page.locator('#settings-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  const score = await page.locator('#versus-score').textContent();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  expect(await page.locator('#versus-score').textContent()).toBe(score);

  await page.keyboard.press('NumpadEnter');
  await expect(technique).toContainText('ТЫЧОК');

  // The pause reference prints the rebound caps for that seat.
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await page.locator('#versus-guide-p2').click();
  await expect(page.locator('#versus-guide-list')).toContainText('Num Enter');
  await expect(page.locator('#versus-guide-list')).not.toContainText('Num 7');
  await page.locator('#versus-guide-back').click();
  await page.locator('#versus-quit').click();
  await expect(page.locator('#menu')).toBeVisible();
});

test('two Settings tabs keep independent P1 remaps after both commits and a reload', async ({ context }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  test.setTimeout(120_000);
  const first = await context.newPage();
  const second = await context.newPage();
  await openControls(first);
  await openControls(second);

  await first.locator('#settings-key-p1-light').click();
  await first.keyboard.press('KeyO');
  await expect(first.locator('#settings-key-p1-light')).toHaveText('O');
  await expect.poll(async () => (await storedControls(first)).p1.light).toEqual(['KeyO']);
  expect((await storedControls(first)).p1.heavy).toEqual(['KeyK']);

  await second.locator('#settings-key-p1-heavy').click();
  await second.keyboard.press('KeyY');
  await expect(second.locator('#settings-key-p1-heavy')).toHaveText('Y');
  await expect.poll(async () => (await storedControls(second)).p1.heavy).toEqual(['KeyY']);
  const stored = await storedControls(second);
  expect(stored.p1.light).toEqual(['KeyO']);
  expect(stored.p1.heavy).toEqual(['KeyY']);

  await first.reload();
  await openControls(first, 'O');
  await expect(first.locator('#settings-key-p1-heavy')).toHaveText('Y');

  await first.emulateMedia({ reducedMotion: 'reduce' });
  await first.clock.install({ time: new Date('2026-11-25T09:00:00Z') });
  await first.goto('./fight.html?renderScale=0.25');
  await expect(first.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await first.clock.pauseAt(new Date('2026-11-25T10:00:00Z'));
  await first.locator('#training-mode').check();
  await first.locator('#start').click();
  await first.clock.runFor(1800);
  await expect(first.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  await first.keyboard.press('KeyO');
  await first.clock.runFor(120);
  await expect(first.locator('#arena')).toHaveAttribute('data-player-action', 'jab');
  await first.clock.runFor(2600);
  await expect(first.locator('#arena')).toHaveAttribute('data-player-action', '');
  await first.keyboard.press('KeyY');
  await first.clock.runFor(120);
  await expect(first.locator('#arena')).toHaveAttribute('data-player-action', 'heavy');
  await first.close();
  await second.close();
});

test('a conflict whose holder changed before commit keeps the holder last usable key', async ({ context }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  const first = await context.newPage();
  const second = await context.newPage();
  await openControls(first);
  await openControls(second);

  // Tab 2 approves stealing Digit1 from P2 Light while that is still the holder.
  await second.locator('#settings-key-p1-heavy').click();
  await second.keyboard.press('Digit1');
  await expect(second.locator('#settings-controls-conflict')).toContainText('Игрок 2');
  await expect(second.locator('#settings-controls-override')).toBeVisible();

  await first.locator('#settings-key-p1-light').click();
  await first.keyboard.press('Digit1');
  await first.locator('#settings-controls-override').click();
  await expect(first.locator('#settings-key-p1-light')).toHaveText('1');
  await expect.poll(async () => (await storedControls(first)).p1.light).toEqual(['Digit1']);
  await expect.poll(async () => (await storedControls(first)).p2.light).toEqual(['Numpad7']);

  await second.locator('#settings-controls-override').click();
  await expect(second.locator('#settings-controls-conflict')).toContainText('без единой клавиши');
  await expect(second.locator('#settings-controls-override')).toBeHidden();
  await expect.poll(async () => (await storedControls(second)).p1.heavy).toEqual(['KeyK']);
  const stored = await storedControls(second);
  expect(stored.p1.light).toEqual(['Digit1']);
  expect(stored.p1.heavy).toEqual(['KeyK']);
  await first.close();
  await second.close();
});

test('a delayed settings lock still commits the override before storage and reload', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await delayExclusiveSettingsLock(page, 400);
  await openControls(page);

  await page.locator('#settings-key-p1-light').click();
  await page.keyboard.press('Digit1');
  await expect(page.locator('#settings-controls-conflict')).toContainText('Игрок 2');
  await page.locator('#settings-controls-override').click();
  await expect(page.locator('#settings-key-p1-light')).toHaveText('1');
  await expect.poll(async () => (await storedControls(page)).p1.light).toEqual(['Digit1']);
  await expect.poll(async () => (await storedControls(page)).p2.light).toEqual(['Numpad7']);

  await page.reload();
  await openControls(page, '1');
  const reloaded = await storedControls(page);
  expect(reloaded.p1.light).toEqual(['Digit1']);
  expect(reloaded.p2.light).toEqual(['Numpad7']);
});

test('a blocked store still applies a remap in memory', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await page.addInitScript(() => {
    const blocked = (): never => { throw new Error('storage blocked'); };
    Storage.prototype.getItem = blocked;
    Storage.prototype.setItem = blocked;
  });
  await openControls(page);
  await page.locator('#settings-key-p1-light').click();
  await page.keyboard.press('KeyO');
  await expect(page.locator('#settings-key-p1-light')).toHaveText('O');
  await expect(page.locator('#settings-controls-status')).toContainText('Лёгкий удар — O');
});
