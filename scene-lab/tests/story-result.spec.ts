import { pinRoundSeed } from './round-seed.ts';
import { expect, test, type Page } from '@playwright/test';
import { arena, openStoryFight, seedSettings, waitPhase } from './bandit-finale-helpers.ts';
import { installPad, press, winBanditFight, type PadWindow } from './gamepad-helpers.ts';
import { skipIntro } from './cutscene-input.ts';
import { DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2 } from '../src/game/controls.ts';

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

test('Story slide lesson follows a visible knee slide, uses live bindings and keeps the first rematch playable', async ({ page }, info) => {
  test.setTimeout(180_000);
  const touch = info.project.name === 'mobile';
  const size = touch ? { width: 568, height: 320 } : { width: 1366, height: 768 };
  await page.setViewportSize(size);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await pinRoundSeed(page);
  const poses: string[] = [];
  page.on('request', request => {
    if (/slider-knee-slide-[01]\.webp/.test(request.url())) poses.push(request.url());
  });
  if (touch) await installPad(page);
  await page.addInitScript(({ locale, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'street', soundEnabled: false, controls: { keyboard: { p1, p2 } },
    }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'slider' }));
  }, { locale: touch ? 'en' : 'ru', p1: { ...DEFAULT_KEYBOARD_P1, down: ['KeyX'], block: ['KeyO'], light: ['KeyI'] }, p2: DEFAULT_KEYBOARD_P2 });
  await page.clock.install({ time: new Date('2026-12-29T04:00:00Z') });
  await page.goto('./game.html?renderScale=0.25');
  await page.clock.pauseAt(new Date('2026-12-29T05:00:00Z'));
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  const ring = arena(page);
  const ready = async () => {
    await expect(ring).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
    await waitPhase(page, 'fighting');
    await expect(page.locator('.slide-step')).toHaveCount(0);
    for (let i = 0; i < 180 && await ring.getAttribute('data-worker-action') !== 'sliderKneeSlide'; i++) await page.clock.runFor(16);
    await expect(ring).toHaveAttribute('data-worker-action', 'sliderKneeSlide');
    await expect(ring).toHaveAttribute('data-worker-cel', 'windup');
    await expect(page.locator('#fight-hint')).toBeEmpty();
  };
  await ready();
  await page.clock.runFor(176);
  await expect(ring).toHaveAttribute('data-worker-cel', 'active');
  await expect(page.locator('.slide-poses')).toHaveCount(0);
  const loaded = poses.length;
  expect(new Set(poses).size).toBe(2);
  for (let i = 0; i < 100 && await ring.getAttribute('data-phase') !== 'loss'; i++) await page.clock.runFor(1000);
  await expect(ring).toHaveAttribute('data-phase', 'loss');
  const keys = page.locator('#result-copy b');
  const labels = touch ? ['↓ + BLOCK', 'STRIKE'] : ['X + O', 'I'];
  await expect(keys).toHaveText(labels);
  await expect(page.locator('#result-copy')).toContainText(touch ? 'RELEASE BLOCK' : 'ОТПУСТИ БЛОК');
  await expect(page.locator('.slide-poses img')).toHaveCount(2);
  await checkResult(page, 'restart');
  await page.setViewportSize({ width: 600, height: 280 });
  await page.clock.runFor(96);
  expect(await page.locator('#overlay').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  for (const selector of ['.slide-poses', '#result-copy', '#restart', '#fight-quit']) {
    await expect(page.locator(selector)).toBeInViewport({ ratio: 1 });
  }
  await page.setViewportSize(size);
  await page.clock.runFor(96);
  await expect(keys).toHaveText(labels);
  if (touch) {
    await press(page, 2);
    await expect(keys).toHaveText(['↓ + LB/RB', 'A/×']);
    await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(false));
    await page.clock.runFor(64);
    await expect(keys).toHaveText(labels);
  }
  expect(poses).toHaveLength(loaded);
  await expect(page.locator('#restart')).toBeFocused();
  if (touch) await page.locator('#restart').tap();
  else await page.keyboard.press('Enter');
  await ready();
  const cdp = touch ? await page.context().newCDPSession(page) : null;
  await page.clock.runFor(256);
  if (cdp) {
    const touchPoints = await Promise.all(['down', 'block'].map(async (key, id) => {
      const box = await page.locator(`.touch-controls [data-input=${key}]`).boundingBox();
      if (!box) throw new Error(`Missing ${key}`);
      return { id: id + 1, x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
  } else {
    await page.keyboard.down('x'); await page.keyboard.down('o');
  }
  for (let i = 0; i < 30 && !await ring.getAttribute('data-player-reaction'); i++) await page.clock.runFor(16);
  await expect(ring).toHaveAttribute('data-player-reaction', 'guard');
  const cue = page.locator('#fight-hint');
  for (let i = 0; i < 24 && !await cue.textContent(); i++) await page.clock.runFor(16);
  await expect(cue).toContainText(touch ? 'RELEASE BLOCK' : 'ОТПУСТИ БЛОК');
  await page.clock.runFor(160);
  if (cdp) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.locator('.touch-controls [data-input=light]').tap();
  } else {
    await page.keyboard.up('x'); await page.keyboard.up('o'); await page.keyboard.press('i');
  }
  await page.clock.runFor(128);
  await expect(ring).toHaveAttribute('data-player-action', 'jab');
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await expect(page.locator('#worker-hp')).toHaveText('171 / 180');
});

test('Story verdict keeps the advice, live score and actions usable through rotation and zoom', async ({ page }, info) => {
  test.setTimeout(300_000);
  const touch = info.project.name === 'mobile';
  await seedSettings(page, { stage: 'bandit', difficulty: 'street', locale: touch ? 'en' : 'ru', seed: 9013 });
  await openStoryFight(page, 'street');
  await expect(page.locator('#result-card')).toBeHidden();
  for (let i = 0; i < 50 && await arena(page).getAttribute('data-phase') !== 'loss'; i++) await page.clock.runFor(2000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await expect(page.locator('#result-copy')).toContainText(touch ? 'Bandit ducks?' : 'Бандит нырнул?');
  await expect(page.locator('.slide-step, .slide-poses')).toHaveCount(0);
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
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  if (!touch) {
    await winBanditFight(page);
    await expect(arena(page)).toHaveAttribute('data-phase', 'win');
    await checkResult(page, 'fight-continue');
    await page.keyboard.press('Enter');
    await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'epilogue');
  }
});
