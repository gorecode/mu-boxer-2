// Visual + accessible-tree capture for #395: the PvP HUD bars as the fight
// starts. Real route, no fake clock. The facts JSON records what the
// accessibility tree announces per bar, so the "before" stage documents the
// stale story names and values on a real page.
// Usage: node tests/capture-issue-395.mjs <baseUrl> <outDir> <stage>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4597';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-395-'));
const stage = process.argv[4] ?? 'after';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
const page = await context.newPage();
await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
}));
await page.goto(`${base}/game.html?renderScale=0.25&lang=ru`);
await page.locator('#versus').click();
await page.locator('#versus-select').waitFor();
await page.locator('#versus-mode-two').click();
await page.locator('#versus-seat-p1').click();
await page.locator('#versus-card-boxer').click();
await page.locator('#versus-seat-p2').click();
await page.locator('#versus-card-boxer').click();
await page.locator('#versus-ready-p1').click();
await page.locator('#versus-ready-p2').click();
const arena = page.locator('#arena');
await arena.waitFor({ state: 'visible' });
for (let i = 0; i < 600 && (await arena.getAttribute('data-phase')) !== 'fighting'; i++) {
  await page.waitForTimeout(100);
}
await page.waitForTimeout(600);
const facts = await page.evaluate(() => {
  const text = (id) => document.getElementById(id)?.textContent?.trim() ?? '';
  const attr = (id, name) => document.getElementById(id)?.getAttribute(name) ?? '';
  const seat = (seat) => ({
    healthLabel: attr(`${seat}-health`, 'aria-label'),
    healthNow: attr(`${seat}-health`, 'aria-valuenow'),
    healthMax: attr(`${seat}-health`, 'aria-valuemax'),
    hpText: text(`${seat}-hp`),
    guardLabel: attr(`${seat}-guard`, 'aria-label'),
    guardNow: attr(`${seat}-guard`, 'aria-valuenow'),
    guardValueText: text(`${seat}-guard-value`),
  });
  return { player: seat('player'), worker: seat('worker') };
});
await page.screenshot({ path: `${out}/${stage}-fighting-1366x768-ru.png`, fullPage: false });
writeFileSync(`${out}/${stage}-facts.json`, `${JSON.stringify(facts, null, 2)}\n`);
console.log(JSON.stringify(facts, null, 2));
await browser.close();
