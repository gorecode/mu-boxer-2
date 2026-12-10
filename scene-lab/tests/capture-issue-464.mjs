// Evidence capture for #464: a touch finger held on a panel button across the
// versus pause must keep the resume gated until the pointer lifts. The same
// route runs on the base revision (the bug: Resume succeeds with the finger
// down) and on the fix (the pause card stays with the release notice, the
// fresh resume works after the lift). Viewport 360×800, RU, real Chrome touch.
// Usage: node tests/capture-issue-464.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4291/';
const out = process.argv[3] ?? '/tmp/opencode/issue-464/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

const context = await browser.newContext({
  viewport: { width: 360, height: 800 },
  locale: 'ru',
  deviceScaleFactor: 1,
  hasTouch: true,
});
const page = await context.newPage();
await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
}));
await page.goto(`${base}game.html`);
const panel = action => `.versus-fight .touch-controls [data-input="${action}"]`;

// The touch lobby answers the CPU match.
await page.locator('#versus').tap();
await page.locator('#versus-mode-cpu').tap();
await page.locator('#versus-seat-p1').tap();
await page.locator('#versus-ready-p1').tap();
  await page.locator('#versus-ready-p2').tap();
await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 60_000 });
await page.waitForFunction(() => (document.querySelector('.versus-fight [data-player-action]')?.getAttribute('data-player-action') ?? '') === '', null, { timeout: 15_000 });

const cdp = await context.newCDPSession(page);
const touch = points => cdp.send('Input.dispatchTouchEvent', points);
const down = async action => {
  const box = await page.locator(panel(action)).boundingBox();
  await touch({ type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 }] });
};
/** Slides the held finger onto `box`'s centre and lifts it there; a null box
 * (the notice is hidden once the base revision resumes) lifts in place. */
const up = async box => {
  if (box) await touch({ type: 'touchMove', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 }] });
  await touch({ type: 'touchEnd', touchPoints: [] });
};

// The finger holds the right movement button while Escape opens the pause card.
await down('right');
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/01-held-walking.png` });
await page.keyboard.press('Escape');
await page.waitForFunction(() => !document.querySelector('#pause-card')?.hasAttribute('hidden'), null, { timeout: 10_000 });
await page.waitForTimeout(200);
await page.screenshot({ path: `${out}/02-pause-open.png` });

// A mouse click on Resume: the fix keeps the card open, the base closes it.
// Real mouse input at the button's center: on the fix the button announces
// aria-disabled, so a Playwright locator click would be refused by design.
const resumeBox = await page.locator('#resume').boundingBox();
await page.mouse.click(resumeBox.x + resumeBox.width / 2, resumeBox.y + resumeBox.height / 2);
await page.waitForTimeout(600);
await page.screenshot({ path: `${out}/03-after-resume-click.png` });

// The finger lifts onto the notice — a neutral spot of the pause card: the
// panel is hidden under the card, so a lift from the button would synthesize a
// click on whatever card control sits at the finger's position. On the base
// revision the card closed at the click, so the lift happens in place.
await up(await page.locator('#versus-notice').boundingBox());
await page.waitForTimeout(200);
const cardOpen = await page.evaluate(() => !document.querySelector('#pause-card')?.hasAttribute('hidden'));
if (cardOpen) {
  const box = await page.locator('#resume').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 10_000 });
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/04-resumed-after-lift.png` });

await browser.close();
