import { chromium } from '@playwright/test';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const context = await browser.newContext({
  viewport: { width: 1366, height: 768 },
  reducedMotion: 'reduce',
  recordVideo: { dir: '/tmp/opencode/glmflash97300752/video', size: { width: 1366, height: 768 } },
});
const page = await context.newPage();
await page.goto('http://127.0.0.1:4976/mu-boxer/practice.html');
await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-loaded') === 'true', null, { timeout: 40000 });
await page.waitForTimeout(400);
await page.locator('#practice-lesson').selectOption('lowHigh');
await page.locator('#practice-demo-toggle').click();
await page.waitForFunction(() => document.querySelector('#practice-demo')?.getAttribute('data-demo-state') === 'running', null, { timeout: 40000 }).catch(() => {});
await page.waitForTimeout(400);
await page.locator('#practice-demo-play').click();
// One full lowHigh example: low block, standing block, verdict text.
await page.waitForFunction(() => document.querySelector('#practice-demo')?.getAttribute('data-demo-state') === 'success', null, { timeout: 20000 });
await page.waitForTimeout(600);
await page.locator('#practice-demo-close').click();
await page.waitForTimeout(300);
await context.close();
await browser.close();
console.log('recorded');
