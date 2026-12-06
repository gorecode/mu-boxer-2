import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2, type KeyboardProfile } from '../src/game/controls.ts';

// The reported route (#305) runs on the phone viewport; the touch panel is the
// coarse-pointer layout under the arena.
test.use({ video: process.env.CI ? 'off' : { mode: 'on', size: { width: 390, height: 844 } } });
test.setTimeout(120_000);

const arena = (page: Page) => page.locator('#arena');

/** The acceptance profile (#305): the lead leg leaves N for O, the light hand leaves J for I. */
const reboundProfile = (): KeyboardProfile => {
  const profile = { ...DEFAULT_KEYBOARD_P1 } as Record<keyof KeyboardProfile, string[]>;
  profile.leadKick = ['KeyO'];
  profile.light = ['KeyI'];
  return profile;
};
const savedSettings = (p1: KeyboardProfile = reboundProfile()): string => JSON.stringify({
  version: 1,
  locale: 'ru',
  soundEnabled: true,
  dev: { showHitboxes: false, combatCameraEnabled: true },
  controls: { keyboard: { p1, p2: DEFAULT_KEYBOARD_P2 } },
});
const seed = (page: Page, settings: string): void => {
  void page.addInitScript(`localStorage.setItem('mu-boxer.settings', ${JSON.stringify(settings)})`);
};

async function phone(page: Page): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
}

/** The rebind the issue observes: the settings screen hands the lead leg O and the light hand I. */
async function rebindInSettings(page: Page): Promise<void> {
  await page.goto('./game.html');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#settings').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await page.locator('#settings-tab-controls').click();
  await expect(page.locator('#settings-panel-controls')).toBeVisible();
  await expect(page.locator('#settings-key-p1-leadKick')).toHaveText('N');
  await page.locator('#settings-key-p1-leadKick').click();
  await page.keyboard.press('KeyO');
  await expect(page.locator('#settings-key-p1-leadKick')).toHaveText('O');
  await page.locator('#settings-key-p1-light').click();
  await page.keyboard.press('KeyI');
  await expect(page.locator('#settings-key-p1-light')).toHaveText('I');
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-screen')).toBeHidden();
}

/** Waits until the live frame loop reports the given player move, then lets it finish. */
async function expectMove(page: Page, kind: string): Promise<void> {
  await expect(arena(page)).toHaveAttribute('data-player-action', kind, { timeout: 10_000 });
  await expect(arena(page)).toHaveAttribute('data-player-action', '', { timeout: 15_000 });
}

test('the settings rebind reaches the practice touch hints in both locales (#305)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  await phone(page);
  await rebindInSettings(page);

  // The practice page opens fresh and every visible hint names the new keys:
  // a plain move, a compound recipe on the leg and a recipe on the light hand.
  await page.goto('./practice.html');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 60_000 });
  await expect(page.locator('[data-input=leadKick]')).toHaveText('ПЕРЕДНЯЯ НОГА · O');
  await expect(page.locator('[data-input=heelSlide]')).toHaveText('ПОДКАТ · НАЗАД → ВПЕРЁД + O');
  await expect(page.locator('[data-input=ram]')).toHaveText('ТАРАН · ВПЕРЁД ×2 + I');
  await expect(page.locator('[data-input=rearKick]')).toHaveText('ЗАДНЯЯ НОГА · M');
  for (const hint of ['[data-input=leadKick]', '[data-input=heelSlide]', '[data-input=ram]']) {
    await expect(page.locator(hint)).not.toContainText(['· N', '+ N', '· J', '+ J']);
  }

  // The same route in English; the switch must not resurrect the old keycaps.
  await page.locator('#fight-lang-en').click();
  await expect(page.locator('[data-input=leadKick]')).toHaveText('FRONT LEG · O');
  await expect(page.locator('[data-input=heelSlide]')).toHaveText('HEEL SLIDE · BACK → FORWARD + O');
  await expect(page.locator('[data-input=ram]')).toHaveText('RAM · FORWARD ×2 + I');
  await page.locator('#fight-lang-ru').click();
  await expect(page.locator('[data-input=leadKick]')).toHaveText('ПЕРЕДНЯЯ НОГА · O');

  // A reload keeps following the saved profile.
  await page.reload();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 60_000 });
  await expect(page.locator('[data-input=leadKick]')).toHaveText('ПЕРЕДНЯЯ НОГА · O');
  await expect(page.locator('[data-input=heelSlide]')).toHaveText('ПОДКАТ · НАЗАД → ВПЕРЁД + O');
  await page.screenshot({ path: info.outputPath('practice-rebind-390x844-ru.png') });
});

test('fight page hints follow the profile and match the actual keys (#305)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  await phone(page);
  seed(page, savedSettings());
  await page.goto('./fight.html?renderScale=0.25');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 60_000 });
  await expect(page.locator('[data-input=leadKick]')).toHaveText('ПЕРЕДНЯЯ НОГА · O');
  await expect(page.locator('[data-input=heelSlide]')).toHaveText('ПОДКАТ · НАЗАД → ВПЕРЁД + O');
  await expect(page.locator('[data-input=ram]')).toHaveText('ТАРАН · ВПЕРЁД ×2 + I');

  // The visible hint letter is the key that actually fires the move: O kicks, I jabs.
  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });
  await page.keyboard.press('KeyO');
  await expectMove(page, 'leadKick');
  await page.keyboard.press('KeyI');
  await expectMove(page, 'jab');
  await page.keyboard.press('Escape');
});

test('the touch recipe still fires, and a reset returns the default hints (#305)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  await phone(page);
  // The seed lands after the first load: an init script would re-apply it on
  // every reload and hide the reset path this test must exercise.
  await page.goto('./practice.html');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 60_000 });
  await page.evaluate(saved => localStorage.setItem('mu-boxer.settings', saved), savedSettings());
  await page.reload();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 60_000 });
  await expect(page.locator('[data-input=leadKick]')).toHaveText('ПЕРЕДНЯЯ НОГА · O');

  // Free mode shows the whole Boxer panel: the accessible name reads the full
  // hint with the live keycap, and the relabelled compound button still fires.
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 15_000 });
  await expect(page.locator('[data-input=leadKick]')).toBeVisible();
  await expect(page.locator('[data-input=leadKick]')).toHaveAccessibleName('ПЕРЕДНЯЯ НОГА · O');
  await expect(page.locator('[data-input=heelSlide]')).toBeVisible();
  await page.locator('[data-input=heelSlide]').tap();
  await expectMove(page, 'heelSlide');

  // The reset path: cleared storage restores the shipped keycaps on the buttons.
  await page.evaluate(() => localStorage.removeItem('mu-boxer.settings'));
  await page.reload();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 60_000 });
  await expect(page.locator('[data-input=leadKick]')).toHaveText('ПЕРЕДНЯЯ НОГА · N');
  await expect(page.locator('[data-input=heelSlide]')).toHaveText('ПОДКАТ · НАЗАД → ВПЕРЁД + N');
  await page.screenshot({ path: info.outputPath('practice-reset-390x844-ru.png') });
});
