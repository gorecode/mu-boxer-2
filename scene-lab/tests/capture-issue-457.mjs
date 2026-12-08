// Visual acceptance capture for #457: the live combo callout during a real
// two-hit exchange in the story fight, plus the countdown and K.O. announcements
// that must keep their presentation. Usage:
//   node tests/capture-issue-457.mjs <baseUrl> <outDir> <tag> <sha>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4471';
const out = process.argv[3] ?? '/tmp/opencode/issue-457/shots';
const tag = process.argv[4] ?? 'before';
const sha = process.argv[5] ?? 'local';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

const viewports = [
  { name: '1440x800', width: 1440, height: 800 },
  { name: '360x800', width: 360, height: 800 },
];

async function shoot(viewport, locale) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, locale, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.goto(`${base}/fight.html`);
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-loaded') === 'true', null, { timeout: 30_000 });
  const arena = page.locator('#arena');
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'countdown', null, { timeout: 10_000 });
  await page.screenshot({ path: `${out}/fight-${viewport.name}-${locale}-countdown@${sha}.png` });
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 10_000 });

  // Walk the Boxer up to the Worker, then land two quick connected strikes.
  let comboShot = false;
  for (let attempt = 0; attempt < 8 && !comboShot; attempt++) {
    await arena.focus();
    await page.keyboard.down('d');
    await page.waitForTimeout(attempt === 0 ? 1400 : 900);
    await page.keyboard.up('d');
    await page.waitForTimeout(120);
    await page.keyboard.press('j');
    await page.waitForTimeout(90);
    await page.keyboard.press('k');
    for (let wait = 0; wait < 10; wait++) {
      await page.waitForTimeout(60);
      const combo = Number(await arena.getAttribute('data-combo') ?? 0);
      if (combo >= 2) {
        await page.screenshot({ path: `${out}/fight-${viewport.name}-${locale}-combo@${sha}.png` });
        comboShot = true;
        break;
      }
    }
  }
  if (!comboShot) console.log(`!! no two-hit combo captured at ${viewport.name} ${locale}`);

  // Keep striking until the Worker drops so the K.O. announcement can be shot.
  for (let wait = 0; wait < 120; wait++) {
    const phase = await arena.getAttribute('data-phase');
    if (phase !== 'fighting') break;
    await arena.focus();
    await page.keyboard.press('j');
    await page.waitForTimeout(120);
    await page.keyboard.press('k');
    await page.waitForTimeout(700);
  }
  try {
    await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-ending') === 'ko', null, { timeout: 8_000 });
    await page.screenshot({ path: `${out}/fight-${viewport.name}-${locale}-ko@${sha}.png` });
  } catch {
    console.log(`!! no KO captured at ${viewport.name} ${locale} (phase=${await arena.getAttribute('data-phase')})`);
  }
  await context.close();
}

for (const viewport of viewports) {
  for (const locale of ['en', 'ru']) {
    console.log(`== ${tag} ${viewport.name} ${locale}`);
    await shoot(viewport, locale);
  }
}
await browser.close();
