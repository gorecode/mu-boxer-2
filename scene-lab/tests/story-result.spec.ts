import { expect, test, type Page } from '@playwright/test';
import { arena, openStoryFight, seedSettings, waitPhase } from './bandit-finale-helpers.ts';
import { winBanditFight } from './gamepad-helpers.ts';

async function checkResult(page: Page, main: 'restart' | 'fight-continue') {
  const card = page.locator('#game-fight #result-card');
  const action = card.locator(`#${main}`);
  const stats = card.locator('#result-stats b');
  await expect(action).toBeFocused();
  await expect(card.locator('button:visible')).toHaveCount(main === 'restart' ? 2 : 1);
  await expect(stats).toHaveCount(3);
  const counts = await stats.allTextContents();
  expect(Number(counts[0])).toBeGreaterThanOrEqual(main === 'restart' ? 0 : 1);
  expect(counts[2]).toMatch(/^\d+( с|s)$/);
  const viewports = [[1366, 768], [390, 844], [568, 320], [320, 568], [844, 390]];
  for (const zoom of [100, 200]) {
    const sheet = zoom === 200 ? await page.addStyleTag({ content: 'html { font-size: 200% }' }) : null;
    for (const [width, height] of viewports) {
      await page.setViewportSize({ width, height });
      await page.clock.runFor(64);
      const layout = await card.evaluate(async (root, zoom) => {
        await document.fonts.ready;
        const overlay = root.parentElement!;
        const parts = Array.from(root.querySelectorAll<HTMLElement>('#result-label, h2, p, #result-stats > div, button:not([hidden])'));
        const rects = parts.map(n => n.getBoundingClientRect());
        const font = (selector: string) => parseFloat(getComputedStyle(root.querySelector(selector)!).fontSize);
        const visible = (box: DOMRect) => box.x >= 0 && box.right <= innerWidth + 1 && box.y >= 0 && box.bottom <= innerHeight + 1;
        const fits = parts.every(n => {
          if (zoom === 200) n.scrollIntoView({ block: 'nearest' });
          const box = n.getBoundingClientRect();
          if (!visible(box) || n.scrollWidth > n.clientWidth + 1) return false;
          if (n.tagName !== 'BUTTON') return true;
          return box.height >= 44 && box.width >= 44 && [.1, .5, .9].every(x =>
            n.contains(document.elementFromPoint(box.x + x * box.width, box.y + box.height / 2)));
        });
        return {
          fits,
          width: overlay.scrollWidth <= overlay.clientWidth,
          height: zoom === 200 || overlay.scrollHeight <= overlay.clientHeight,
          title: font('h2') >= 30 && font('h2') > font('p'),
          readable: font('p') >= 16 && font('button:not([hidden])') >= 16,
          separate: rects[1].bottom < rects[2].top && rects[2].bottom < rects[3].top
            && rects.slice(3, 6).every(stat => stat.bottom < rects[6].top),
        };
      }, zoom);
      expect(layout, `${width}×${height} at ${zoom}%`).toEqual({
        fits: true, width: true, height: true, title: true, readable: true, separate: true,
      });
      await expect(action).toBeFocused();
      await expect(stats).toHaveText(counts);
    }
    await sheet?.evaluate(n => (n as HTMLStyleElement).remove());
  }
}

test('Story verdict keeps the advice, live score and actions usable through rotation and zoom', async ({ page }, info) => {
  test.setTimeout(300_000);
  const touch = info.project.name === 'mobile';
  await seedSettings(page, { stage: 'bandit', difficulty: 'street', locale: touch ? 'en' : 'ru', seed: 9013 });
  await openStoryFight(page, 'street');
  await expect(page.locator('#result-card')).toBeHidden();
  for (let i = 0; i < 50 && await arena(page).getAttribute('data-phase') !== 'loss'; i++) await page.clock.runFor(2000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await expect(page.locator('#result-copy')).toContainText(touch ? 'Bandit ducks?' : 'Бандит нырнул?');
  await checkResult(page, 'restart');
  await page.setViewportSize({ width: 568, height: 320 });
  if (touch) await page.locator('#restart').tap();
  else {
    await page.keyboard.press('Tab');
    await expect(page.locator('#fight-quit')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
  }
  await expect(page.locator('#result-card')).toBeHidden();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await waitPhase(page, 'fighting');
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await expect(page.locator('#worker-hp')).toHaveText('90 / 90');
  if (!touch) {
    await winBanditFight(page);
    await expect(arena(page)).toHaveAttribute('data-phase', 'win');
    await checkResult(page, 'fight-continue');
    await page.keyboard.press('Enter');
    await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'epilogue');
  }
});
