import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2 } from '../src/game/controls.ts';
import { waitFighting } from './versus-ko-drive.ts';

async function reachable(page: Page, selector: string): Promise<void> {
  const button = page.locator(selector);
  await expect(button).toBeVisible();
  expect(await button.evaluate(node => {
    const { x, y, width, height, bottom, right } = node.getBoundingClientRect();
    const hit = document.elementFromPoint(x + width / 2, y + height / 2);
    return x >= 0 && y >= 0 && bottom <= innerHeight && right <= innerWidth
      && width >= 44 && height >= 44 && node.contains(hit);
  }), selector).toBe(true);
}

test('the keyboard cue follows the actual seat bindings and clears on editing', async ({ page }) => {
  const keyboard = {
    p1: { ...DEFAULT_KEYBOARD_P1, light: ['KeyI'], block: ['KeyO'] },
    p2: DEFAULT_KEYBOARD_P2,
  };
  await page.addInitScript(value => localStorage.setItem('mu-boxer.settings', value),
    JSON.stringify({ version: 1, locale: 'en', soundEnabled: false, controls: { keyboard } }));
  await page.setViewportSize({ width: 683, height: 384 });
  await page.goto(harness.previewBase + '/game.html');
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-seat-p1')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'keys-p1');
  await expect(page.locator('.versus-keys')).toHaveCount(0);
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('.versus-keys kbd')).toHaveText(['I', 'O']);
  await expect(page.locator('.versus-keys')).toBeVisible();
  await expect(page.locator('#arena-start-venue')).toBeVisible();
  await reachable(page, '#arena-start');
  await page.locator('#versus-edit-p1').click();
  await expect(page.locator('.versus-keys')).toHaveCount(0);
  await expect(page.locator('#arena-start')).toBeDisabled();
});

async function checkPanel(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.clock.runFor(100);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  const panel = page.locator('.versus-fight .touch-controls');
  const attacks = panel.locator('.attack-controls button');
  await expect(attacks).toHaveCount(4);
  const clipped = await attacks.evaluateAll(buttons => buttons.filter(button => {
    const box = button.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(button);
    const label = text.getBoundingClientRect();
    return box.width < 44 || box.height < 44 || label.left < box.left || label.right > box.right
      || label.top < box.top || label.bottom > box.bottom;
  }).map(button => button.textContent));
  expect(clipped, 'attack labels at ' + width).toEqual([]);
  const techniques = panel.locator('.technique-controls');
  await expect(techniques.locator('button:visible').first()).toBeVisible();
  expect(await techniques.innerText()).not.toContain(' · ');
  const fullscreen = page.locator('#game-fullscreen');
  await expect(fullscreen).toBeVisible();
  const list = (await techniques.boundingBox())!;
  expect(list.y + list.height)
    .toBeLessThanOrEqual((await fullscreen.boundingBox())!.y);
  if (width === 844) {
    await expect(page.locator('.versus-fighter-name:visible')).toHaveCount(2);
    await expect(page.locator('.versus-pips i:visible')).toHaveCount(4);
    expect(await page.locator('.versus-pips i').evaluateAll(pips => {
      const labels = [...document.querySelectorAll('.versus-fighter-name, #timer, #pause')];
      return pips.some(pip => {
        const a = pip.getBoundingClientRect();
        return labels.some(label => {
          const b = label.getBoundingClientRect();
          return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        });
      });
    })).toBe(false);
  }
}

test.describe('fresh touch entry', () => {
  test.use({ hasTouch: true });

  for (const locale of ['ru', 'en']) {
    test('mode, side switch, join and live rotation in ' + locale, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(harness.previewBase + '/game.html');
      if (locale === 'en') {
        await page.locator('#settings').tap();
        await page.locator('#settings-lang-en').tap();
        await page.locator('#settings-back').tap();
      }
      await page.locator('#versus').tap();
      await reachable(page, '#versus-mode-two');
      await reachable(page, '#versus-mode-cpu');
      await expect(page.locator('.versus-select-plate:visible')).toHaveCount(0);
      await page.locator('#versus-mode-cpu').tap();
      const unclaimed = async (seat: string) => {
        await expect(page.locator('#versus-select')).toHaveAttribute('data-human-seat', seat);
        await expect(page.locator('#versus-seat-' + seat)).toHaveAttribute('data-source', '');
        await expect(page.locator('#versus-seat-' + seat)).toHaveAttribute('data-joined', 'false');
        await expect(page.locator('#versus-roster-target')).not.toContainText(/мышь|mouse/i);
        await expect(page.locator('#arena-start')).toBeHidden();
        await reachable(page, '#versus-join-' + seat);
      };
      await unclaimed('p1');
      await page.locator('#versus-cpu-seat-toggle').tap();
      await unclaimed('p2');
      await page.setViewportSize({ width: 568, height: 320 });
      await page.locator('#versus-cpu-seat-toggle').tap();
      await unclaimed('p1');
      await page.locator('#versus-join-p1').tap();
      await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'touch');
      await page.locator('#versus-ready-p1').tap();
      await expect(page.locator('.versus-keys')).toHaveCount(0);
      for (const button of ['#versus-edit-p1', '#versus-edit-p2', '#versus-cpu-seat-toggle', '#arena-start']) {
        await reachable(page, button);
      }
      await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
      await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
      await page.locator('#arena-start').tap();
      await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 15_000 });
      await waitFighting(page);
      await checkPanel(page, 568, 320);
      await checkPanel(page, 390, 844);
      await checkPanel(page, 844, 390);
      await checkPanel(page, 320, 568);
      await page.locator('.versus-fight [data-input="light"]').tap();
      await page.clock.runFor(80);
      await expect(page.locator('#arena')).toHaveAttribute('data-player-action', 'jab');
    });
  }
});

test('two-player joins are inside the full-size nameplates under each portrait', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(harness.previewBase + '/game.html');
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  for (const [seat, width, height] of [['p1', 320, 568], ['p2', 568, 320]] as const) {
    await page.setViewportSize({ width, height });
    const plate = page.locator('#versus-seat-' + seat);
    await reachable(page, '#versus-seat-' + seat);
    const label = plate.locator('#versus-join-' + seat);
    await expect(label).toHaveText('Подключиться');
    expect(await label.evaluate(node => node.clientWidth >= node.scrollWidth)).toBe(true);
    await label.click();
    await expect(plate).toHaveAttribute('data-source', 'keys-' + seat);
    await expect(label).toHaveCount(0);
  }
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await expect(page.locator('.versus-keys kbd')).toHaveText(['J', 'L']);
  await reachable(page, '#arena-start');
});
