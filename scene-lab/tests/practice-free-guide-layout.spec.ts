import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Browser acceptance of #693: at 320x568 the Russian Free Practice guide's
 * crouch-punch row pushed «↓ + УДАР» past the pause card edge. The row now lets
 * the command drop below the name and wrap itself; the same route is checked
 * in English and Russian at 390x844 and in short landscape, and resume and the
 * pause exit still work after the guide was scrolled.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const guideList = (page: Page) => page.locator('#practice-free-guide-list');
const pauseCard = (page: Page) => page.locator('#pause-card');
const row = (page: Page, name: string) => guideList(page).locator('.practice-free-guide-item').filter({ hasText: name });
const panelLabel = async (page: Page, input: 'light' | 'leadKick'): Promise<string> =>
  ((await page.locator(`.touch-controls [data-input=${input}]`).textContent()) ?? '').split(' · ')[0]!.trim();

/** Loads practice and leaves a running Free Practice session with the Officer driven. */
async function openFreeOfficer(page: Page, locale: 'ru' | 'en'): Promise<void> {
  await page.addInitScript(value => localStorage.setItem('mu-boxer.locale', value), locale);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/practice.html?renderScale=0.25`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  const tapPause = async (): Promise<void> => {
    await page.locator('#pause').tap();
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  };
  // Every step is a real touch tap: toolbar pause, pause pickers, setup and guide.
  await tapPause();
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').tap();
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 20_000 });
  await tapPause();
  await page.locator('#practice-free-setup [data-player=officer]').tap();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'officer', { timeout: 20_000 });
  // The kept-open setup (#1009): the selection stays in the pause; the helper
  // leaves a running session, so one explicit resume follows.
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').tap();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await tapPause();
  await page.locator('#practice-free-guide').tap();
  await expect(guideList(page)).toBeVisible();
}

/** Scrolls one guide row into view and returns its command and card geometry. */
async function measureRow(page: Page, name: string): Promise<{
  text: string;
  commandRight: number; commandTop: number; commandBottom: number;
  cardRight: number; cardTop: number; cardBottom: number;
  cardClientWidth: number; cardScrollWidth: number;
  listClientWidth: number; listScrollWidth: number;
  pageWidth: number; viewportWidth: number;
}> {
  const target = row(page, name);
  await expect(target).toHaveCount(1);
  await target.scrollIntoViewIfNeeded();
  return target.evaluate(item => {
    const card = item.closest<HTMLElement>('#pause-card')!;
    const list = item.closest<HTMLElement>('#practice-free-guide-list')!;
    const command = item.lastElementChild as HTMLElement;
    const rect = (element: Element): DOMRect => element.getBoundingClientRect();
    const cardRect = rect(card);
    const style = getComputedStyle(card);
    return {
      text: command.textContent ?? '',
      commandRight: rect(command).right,
      commandTop: rect(command).top,
      commandBottom: rect(command).bottom,
      cardRight: cardRect.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight),
      cardTop: cardRect.top + parseFloat(style.borderTopWidth),
      cardBottom: cardRect.bottom - parseFloat(style.borderBottomWidth),
      cardClientWidth: card.clientWidth,
      cardScrollWidth: card.scrollWidth,
      listClientWidth: list.clientWidth,
      listScrollWidth: list.scrollWidth,
      pageWidth: document.documentElement.scrollWidth,
      viewportWidth: innerWidth,
    };
  });
}

/** The whole command sits inside the visible card and nothing scrolls sideways. */
function expectInsideCard(measured: Awaited<ReturnType<typeof measureRow>>, state: string): void {
  expect(measured.commandRight, `${state}: the command stays inside the card`).toBeLessThanOrEqual(measured.cardRight + 0.5);
  expect(measured.commandTop, `${state}: the command is below the card's top edge`).toBeGreaterThanOrEqual(measured.cardTop - 0.5);
  expect(measured.commandBottom, `${state}: the command is above the card's bottom edge`).toBeLessThanOrEqual(measured.cardBottom + 0.5);
  expect(measured.cardScrollWidth, `${state}: the pause card has no horizontal scroll`).toBeLessThanOrEqual(measured.cardClientWidth + 1);
  expect(measured.listScrollWidth, `${state}: the guide has no horizontal scroll`).toBeLessThanOrEqual(measured.listClientWidth + 1);
  expect(measured.pageWidth, `${state}: the document has no horizontal scroll`).toBeLessThanOrEqual(measured.viewportWidth);
}

const cases = [
  { id: 'ru-320x568', locale: 'ru', width: 320, height: 568, crouch: 'ПРЯМОЙ РУКОЙ ИЗ ПРИСЕДА', sweep: 'ПОДСЕЧКА С ОПОРОЙ' },
  { id: 'ru-390x844', locale: 'ru', width: 390, height: 844, crouch: 'ПРЯМОЙ РУКОЙ ИЗ ПРИСЕДА', sweep: 'ПОДСЕЧКА С ОПОРОЙ' },
  { id: 'en-390x844', locale: 'en', width: 390, height: 844, crouch: 'CROUCH PUNCH', sweep: 'PROPPED SWEEP' },
  { id: 'ru-844x390', locale: 'ru', width: 844, height: 390, crouch: 'ПРЯМОЙ РУКОЙ ИЗ ПРИСЕДА', sweep: 'ПОДСЕЧКА С ОПОРОЙ' },
  { id: 'en-844x390', locale: 'en', width: 844, height: 390, crouch: 'CROUCH PUNCH', sweep: 'PROPPED SWEEP' },
] as const;

test.describe('touch routes', () => {
  test.use({ hasTouch: true });

  for (const current of cases) {
    test(`the Officer guide commands fit the pause card (${current.id})`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
      test.setTimeout(120_000);
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setViewportSize({ width: current.width, height: current.height });
      await openFreeOfficer(page, current.locale);

      // The localized command keeps the panel's live button name.
      const light = await panelLabel(page, 'light');
      const lead = await panelLabel(page, 'leadKick');
      expect(light, `${current.id}: the panel names its Light button`).not.toBe('');
      expect(lead, `${current.id}: the panel names its lead-leg button`).not.toBe('');

      const crouch = await measureRow(page, current.crouch);
      expect(crouch.text, `${current.id}: the crouch-punch command is complete`).toBe(`↓ + ${light}`);
      expectInsideCard(crouch, `${current.id} crouch punch`);

      // The widest row: the sweep's two held directions plus the leg name.
      const sweep = await measureRow(page, current.sweep);
      expect(sweep.text, `${current.id}: the sweep command is complete`).toBe(`↓ + ← + ${lead}`);
      expectInsideCard(sweep, `${current.id} propped sweep`);

      await page.screenshot({ path: info.outputPath(`free-guide-${current.id}.png`) });

      // Resume after the scroll, then leave through the pause card's own exit.
      await page.locator('#resume').tap();
      await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
      await page.locator('#pause').tap();
      await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
      const exit = pauseCard(page).locator('[data-practice-exit]');
      await exit.scrollIntoViewIfNeeded();
      await expect(exit).toBeVisible();
      await exit.tap();
      await expect(page).toHaveURL(/index\.html\?focus=practice/, { timeout: 15_000 });
      expect(errors).toEqual([]);
    });
  }
});
