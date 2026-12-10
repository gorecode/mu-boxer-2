// Evidence capture for #482: with one finger holding Block, a second-finger
// tap on the HUD Pause chip must pause the round. Installed Chrome delivers
// the chip a trusted pointerdown and pointerup and no click (the suppressed
// multi-touch click), so the second finger's delivery is reproduced as that
// pointer pair. The same routes run on the base revision (the bug: the round
// keeps fighting) and on the fix (the chip pauses once, the release gate
// stays closed until Block lifts, and the fresh resume acts). Viewports
// 844×390 and 360×800, RU, real Chrome touch.
// Usage: node tests/capture-issue-482.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4291/mu-boxer/';
const out = process.argv[3] ?? '/tmp/opencode/issue-482/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const panel = action => `.versus-fight .touch-controls [data-input="${action}"]`;
const centre = box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

async function openMatch(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.goto(`${base}game.html`);
  await page.locator('#versus').tap();
  await page.locator('#versus-mode-cpu').tap();
  await page.locator('#versus-seat-p1').tap();
  await page.locator('#versus-ready-p1').tap();
  await page.locator('#versus-ready-p2').tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 60_000 });
  await page.waitForFunction(() => (document.querySelector('.versus-fight [data-player-action]')?.getAttribute('data-player-action') ?? '') === '', null, { timeout: 15_000 });
}

async function makeSession() {
  const context = await browser.newContext({
    locale: 'ru',
    deviceScaleFactor: 1,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
  }));
  const session = await context.newCDPSession(page);
  return { context, page, session };
}
const touchDown = async (page, session, point) => {
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y, id: 1 }] });
};
const touchUp = session => session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

/** The observed delivery of the second finger: pointerdown and pointerup on the chip, no click (#482). */
const secondFingerTap = async (page, point) => {
  await page.locator('#pause').dispatchEvent('pointerdown', { pointerId: 101, pointerType: 'touch', isPrimary: false, button: 0, buttons: 1, clientX: point.x, clientY: point.y });
  await page.locator('#pause').dispatchEvent('pointerup', { pointerId: 101, pointerType: 'touch', isPrimary: false, button: 0, buttons: 0, clientX: point.x, clientY: point.y });
};

for (const size of [844, 360]) {
  const [width, height] = size === 844 ? [844, 390] : [360, 800];
  const tag = `${width}x${height}`;
  const { page, session } = await makeSession();
  await openMatch(page, width, height);
  const block = centre(await page.locator(panel('block')).boundingBox());
  const chip = centre(await page.locator('#pause').boundingBox());
  await touchDown(page, session, block);
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-player-blocking') === 'true', null, { timeout: 10_000 });
  await page.waitForTimeout(200);
  await secondFingerTap(page, chip);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/a1-${tag}-second-tap.png` });
  await touchUp(session);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/a2-${tag}-after-lift.png` });
  if (await page.locator('#resume').isVisible()) {
    await page.locator('#resume').tap();
    await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/a3-${tag}-fresh-resume.png` });
  }
  await page.context().close();
}

await browser.close();
console.log(`captures written to ${out}`);
