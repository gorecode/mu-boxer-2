import { chromium } from '@playwright/test';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
page.on('pageerror', e => console.log('PAGEERROR:', e.message));
await page.emulateMedia({ reducedMotion: 'reduce' });
await page.goto('http://127.0.0.1:4976/mu-boxer/practice.html');
await page.waitForSelector('#start');
await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-loaded') === 'true', null, { timeout: 30000 });
console.log('loaded');
await page.locator('#start').click();
await page.waitForTimeout(200);
console.log('stage:', await page.locator('#arena').getAttribute('data-lesson-stage'), 'phase:', await page.locator('#arena').getAttribute('data-phase'));
await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-lesson-stage') === 'running', null, { timeout: 10000 });
console.log('running');
await page.keyboard.press('j');
for (let i = 0; i < 8; i++) {
  await page.waitForTimeout(250);
  const a = page.locator('#arena');
  console.log(i, 'action:', await a.getAttribute('data-player-action'), 'state:', await a.getAttribute('data-lesson-state'), 'step:', await a.getAttribute('data-lesson-step'), 'li0:', await page.locator('#practice-steps li').first().getAttribute('data-state'));
}
await browser.close();
