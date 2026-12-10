// Evidence capture for #476: a touch finger held on a combat control across
// the versus pause must not activate a pause-card control when it lifts in
// place. The same routes run on the base revision (the bug: the synthesized
// click resumes the round, switches the panel or quits the match) and on the
// fix (the pause card stays on its panel, the fresh resume works). Viewports
// 844×390 and 360×800, RU, real Chrome touch.
// Usage: node tests/capture-issue-476.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4291/';
const out = process.argv[3] ?? '/tmp/opencode/issue-476/shots';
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

/** First fully visible technique macro whose centre the finger can really hit. */
const techniquePoint = page => page.evaluate(() => {
  const list = document.querySelector('.versus-fight .technique-controls');
  if (!list) return null;
  const box = list.getBoundingClientRect();
  for (const button of list.querySelectorAll('button[data-input]')) {
    if (button.hidden || ['leadKick', 'rearKick'].includes(button.dataset.input ?? '')) continue;
    const rect = button.getBoundingClientRect();
    if (rect.top < box.top || rect.bottom > box.bottom) continue;
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    if (!hit || !button.contains(hit)) continue;
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }
  return null;
});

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

// Route A at 844×390: hold Dodge over the future Resume spot, Escape, lift in
// place. The base resumes the round; the fix keeps the card and the fresh
// resume tap works.
{
  const { page, session } = await makeSession();
  await openMatch(page, 844, 390);
  // Sample the open card once for the Dodge∩Resume overlap point.
  await page.locator('#pause').tap();
  await page.waitForFunction(() => !document.querySelector('#pause-card')?.hasAttribute('hidden'), null, { timeout: 10_000 });
  const overlap = await page.evaluate(() => {
    const dodge = document.querySelector('.versus-fight .touch-controls [data-input="dodge"]')?.getBoundingClientRect();
    const resume = document.querySelector('#resume')?.getBoundingClientRect();
    if (!dodge || !resume) return null;
    const x0 = Math.max(dodge.x, resume.x), x1 = Math.min(dodge.x + dodge.width, resume.x + resume.width);
    const y0 = Math.max(dodge.y, resume.y), y1 = Math.min(dodge.y + dodge.height, resume.y + resume.height);
    return x1 > x0 && y1 > y0 ? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } : null;
  });
  await page.locator('#resume').tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 });
  await page.waitForFunction(() => (document.querySelector('.versus-fight [data-player-action]')?.getAttribute('data-player-action') ?? '') === '', null, { timeout: 15_000 });

  await touchDown(page, session, overlap);
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#pause-card')?.hasAttribute('hidden'), null, { timeout: 10_000 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/a1-844x390-pause-held.png` });
  await touchUp(session);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/a2-844x390-after-lift.png` });
  if (await page.locator('#resume').isVisible()) {
    await page.locator('#resume').tap();
    await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/a3-844x390-fresh-resume.png` });
  }
  await page.context().close();
}

// Route B at 360×800: hold Dodge, Escape, lift in place. The base switches the
// card to the devices panel; the fix keeps the menu panel.
{
  const { page, session } = await makeSession();
  await openMatch(page, 360, 800);
  const dodge = centre(await page.locator(panel('dodge')).boundingBox());
  await touchDown(page, session, dodge);
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#pause-card')?.hasAttribute('hidden'), null, { timeout: 10_000 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/b1-360x800-pause-held.png` });
  await touchUp(session);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/b2-360x800-after-lift.png` });
  // Leave the pause for route C whatever the panel the release landed on.
  if (await page.locator('#pause-card').getAttribute('data-panel') === 'menu') {
    await page.locator('#resume').tap();
  } else {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape');
  }
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 }).catch(() => {});
  await page.context().close();
}

// Route C at 360×800: hold a pending technique, Escape, lift in place. The
// base quits the match to the main menu; the fix keeps the card, and the
// fresh resume replays no attack.
{
  const { page, session } = await makeSession();
  await openMatch(page, 360, 800);
  const point = await techniquePoint(page);
  await touchDown(page, session, point);
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#pause-card')?.hasAttribute('hidden'), null, { timeout: 10_000 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/c1-360x800-pause-held.png` });
  await touchUp(session);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/c2-360x800-after-lift.png` });
  if (await page.locator('#resume').isVisible()) {
    await page.locator('#resume').tap();
    await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${out}/c3-360x800-fresh-resume.png` });
  }
  await page.context().close();
}

await browser.close();
console.log(`captures written to ${out}`);
