import { chromium } from 'playwright-core';

const base = 'http://127.0.0.1:4327/mu-boxer';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.goto(`${base}/game.html?renderScale=0.25`);
await page.locator('#versus').click();
await page.locator('#versus-lang-en').click();
await page.locator('#versus-seat-p1').click();
await page.locator('#versus-card-worker').click();
await page.locator('#versus-seat-p2').click();
await page.locator('#versus-ready-p1').click();
await page.locator('#versus-ready-p2').click();
await page.waitForSelector('body[data-screen="versus"]');
await page.waitForSelector('#arena[data-phase="fighting"]', { timeout: 20000 });
await page.evaluate(() => {
  window.__keys = [];
  window.__watch = [];
  const el = document.getElementById('player-technique');
  let last = null;
  window.__timer = setInterval(() => {
    const now = `${el.hidden ? 'H' : 'V'}:${el.textContent}`;
    if (now !== last) { window.__watch.push(String(Math.round(performance.now())) + ' ' + now); last = now; }
  }, 40);
  for (const type of ['keydown', 'keyup']) {
    document.addEventListener(type, event => window.__keys.push(
      String(Math.round(performance.now())) + ' ' + type + ' ' + event.code + ' repeat=' + event.repeat), { capture: true });
  }
});
await page.keyboard.press('KeyA');
await page.keyboard.press('ArrowLeft');
await page.keyboard.press('Numpad7');
await page.waitForTimeout(2500);
const keys = await page.evaluate(() => window.__keys);
const watch = await page.evaluate(() => window.__watch);
console.log('KEY EVENTS:', JSON.stringify(keys, null, 1));
console.log('TECHNIQUE:', JSON.stringify(watch, null, 1));
await browser.close();
