import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2], out = process.argv[3];
mkdirSync(out, { recursive: true });
const SIZES = [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080]];
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function shot(page, name) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  console.log(name);
}

const entry = async (width, height, locale, tag) => {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${base}/practice.html`);
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-loaded') === 'true', null, { timeout: 40000 });
  if (locale === 'en') await page.locator('#fight-lang-en').click();
  await page.waitForTimeout(300);
  await shot(page, `entry-${tag}-${width}x${height}-${locale}`);
  return page;
};

// Entry states in every required size.
for (const [w, h] of SIZES) await entry(w, h, 'ru', 'practice');
await entry(1366, 768, 'en', 'practice');
await entry(390, 844, 'en', 'practice');

// After-only states: the example dialog, the marked steps, the diagnosis.
if (process.argv[4] === 'after') {
  const demoShot = async (width, height, locale, tag) => {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${base}/practice.html`);
    await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-loaded') === 'true', null, { timeout: 40000 });
    if (locale === 'en') await page.locator('#fight-lang-en').click();
    await page.locator('#practice-demo-toggle').click();
    await page.waitForFunction(() => document.querySelector('#practice-demo')?.getAttribute('data-demo-state') === 'running', null, { timeout: 40000 }).catch(() => {});
    await page.waitForTimeout(900);
    await shot(page, `example-open-${tag}-${width}x${height}-${locale}`);
    await page.close();
  };
  for (const [w, h] of SIZES) await demoShot(w, h, 'ru', 'practice');
  await demoShot(1366, 768, 'en', 'practice');

  const runPage = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await runPage.emulateMedia({ reducedMotion: 'reduce' });
  await runPage.goto(`${base}/practice.html`);
  await runPage.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-loaded') === 'true', null, { timeout: 40000 });
  await runPage.locator('#start').click();
  await runPage.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 40000 });
  await runPage.keyboard.press('j');
  await runPage.waitForTimeout(800);
  await shot(runPage, 'attempt-step-done-practice-1366x768-ru');
  await runPage.keyboard.press('x');
  await runPage.waitForTimeout(800);
  await shot(runPage, 'attempt-diagnosis-practice-1366x768-ru');
  await runPage.close();
}
await browser.close();
