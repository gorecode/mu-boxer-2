import { expect, test, type Page } from '@playwright/test';
import type { Locator } from '@playwright/test';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';

/**
 * Browser acceptance of #665: the Free Practice list quotes the fighter's
 * own touch panel names — both Officer light rows read the live Light
 * button's label, and the second tap of that very button lands the double —
 * while the keyboard and pad routes keep their active binding labels.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const guideList = (page: Page) => page.locator('#practice-free-guide-list');
const row = (page: Page, name: RegExp) => guideList(page).locator('.practice-free-guide-item').filter({ hasText: name });
const panelLight = (page: Page) => page.locator('.touch-controls [data-input="light"]');

/** One button press of the route: a real touch tap, or a mouse click for the keyboard and pad seats. */
type Press = (locator: Locator) => Promise<void>;
const touchPress: Press = async locator => { await locator.tap(); };
const clickPress: Press = async locator => { await locator.click(); };

/** Loads practice and leaves a running free session with the Officer driven. */
async function openFreeOfficer(page: Page, locale: 'ru' | 'en', press: Press): Promise<void> {
  await page.addInitScript(locale => localStorage.setItem('mu-boxer.locale', locale), locale);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/practice.html?renderScale=0.25`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-12T10:00:00Z'));
  await page.keyboard.press('Escape');
  await press(page.locator('#practice-pause-picker button[data-practice-mode=free]'));
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  const setup = page.locator('#practice-free-setup');
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-player=officer]'));
  await expect(arena(page)).toHaveAttribute('data-free-player', 'officer', { timeout: 20_000 });
  // The kept-open setup (#1009): the helper leaves a running session, so one
  // explicit resume follows the selection that now stays in the pause.
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await press(page.locator('#resume'));
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

/** Opens the move list from the pause card. */
async function openGuide(page: Page, press: Press): Promise<void> {
  await page.keyboard.press('Escape');
  await press(page.locator('#practice-free-guide'));
  await expect(guideList(page)).toBeVisible();
}

/** Closes the list and resumes the fight. */
async function closeGuideAndResume(page: Page, press: Press): Promise<void> {
  await press(page.locator('#practice-free-guide'));
  await expect(guideList(page)).toBeHidden();
  await press(page.locator('#resume'));
}

test.describe('touch routes', () => {
  test.use({ hasTouch: true });

  test('changing the free-practice fighter replaces all touch controls, including jump and specials', async ({ page }) => {
    test.skip(page.viewportSize()!.width > 900, 'phone panel');
    test.setTimeout(120_000);
    await openFreeOfficer(page, 'en', touchPress);
    for (const fighter of ['officer', 'worker', 'animator', 'slider', 'grandma', 'angelika', 'bandit', 'boxer']) {
      if (fighter !== 'officer') {
        await page.keyboard.press('Escape');
        await page.locator(`#practice-free-setup [data-player="${fighter}"]`).tap();
        await expect(arena(page)).toHaveAttribute('data-free-player', fighter);
        await page.locator('#resume').tap();
      }
      const buttons = page.locator('.touch-controls [data-input]:visible');
      const panel = await buttons.evaluateAll(items => items.map(item => item.getAttribute('data-input')).sort());
      expect(panel, fighter).toEqual([...fighterTouchInputs(fighter)].sort());
    }
  });

  test('the touch Officer light rows quote the live Light button in Russian', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(120_000);
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 390, height: 844 });
    await openFreeOfficer(page, 'ru', touchPress);

    // The live Light button and both light rows print the same panel word.
    await expect(panelLight(page)).toBeVisible();
    const label = (await panelLight(page).textContent())?.trim() ?? '';
    expect(label.length, 'the panel names its Light button').toBeGreaterThan(0);
    await openGuide(page, touchPress);
    await expect(row(page, /ЛЕВЫЙ ЛЁГКИЙ/)).toHaveText(`ЛЕВЫЙ ЛЁГКИЙ${label}`);
    await expect(row(page, /ПРАВЫЙ ЛЁГКИЙ/)).toHaveText(`ПРАВЫЙ ЛЁГКИЙ${label} → ${label}`);
    await page.screenshot({ path: info.outputPath('free-guide-officer-touch-ru.png') });
    await closeGuideAndResume(page, touchPress);

    // The same button twice from the left-ready stance in range lands the double.
    const hp0 = await page.locator('#worker-hp').textContent();
    await panelLight(page).tap();
    await page.clock.runFor(80);
    await expect(arena(page)).toHaveAttribute('data-player-action', 'lightLeft');
    await panelLight(page).tap();
    let chained = false;
    for (let i = 0; i < 60 && !(chained = (await attr(page, 'player-action')) === 'lightRight'); i++) await page.clock.runFor(20);
    expect(chained, 'the second Light tap chains the planted right').toBe(true);
    for (let i = 0; i < 80 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(25);
    expect(await page.locator('#worker-hp').textContent(), 'the double really lands on the dummy').not.toEqual(hp0);
    expect(errors).toEqual([]);
  });

  test('the touch Officer light rows quote the live Light button in English', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await openFreeOfficer(page, 'en', touchPress);

    await expect(panelLight(page)).toBeVisible();
    const label = (await panelLight(page).textContent())?.trim() ?? '';
    expect(label, 'the English panel names its Light button').toBe('STRIKE');
    await openGuide(page, touchPress);
    await expect(row(page, /LEFT LIGHT/)).toHaveText(`LEFT LIGHT${label}`);
    await expect(row(page, /RIGHT LIGHT/)).toHaveText(`RIGHT LIGHT${label} → ${label}`);
    await page.screenshot({ path: info.outputPath('free-guide-officer-touch-en.png') });
  });
});

test('the keyboard route keeps the active binding caps', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard viewport');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openFreeOfficer(page, 'ru', clickPress);
  await openGuide(page, clickPress);
  await expect(row(page, /ЛЕВЫЙ ЛЁГКИЙ/)).toHaveText('ЛЕВЫЙ ЛЁГКИЙJ');
  await expect(row(page, /ПРАВЫЙ ЛЁГКИЙ/)).toHaveText('ПРАВЫЙ ЛЁГКИЙJ → J');
  await page.screenshot({ path: info.outputPath('free-guide-officer-keys-ru.png') });
  await closeGuideAndResume(page, clickPress);
  await page.locator('#fight-lang-en').click();
  await openGuide(page, clickPress);
  await expect(row(page, /LEFT LIGHT/)).toHaveText('LEFT LIGHTJ');
  await expect(row(page, /RIGHT LIGHT/)).toHaveText('RIGHT LIGHTJ → J');
});

test('the pad route keeps the mapped binding labels', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'controlled pad route');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await installPad(page);
  await openFreeOfficer(page, 'ru', clickPress);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(120);
  await openGuide(page, clickPress);
  await expect(row(page, /ПРАВЫЙ ЛЁГКИЙ/)).toHaveText('ПРАВЫЙ ЛЁГКИЙA/× → A/×');
});
