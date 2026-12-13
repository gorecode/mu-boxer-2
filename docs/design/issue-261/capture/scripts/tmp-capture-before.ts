/** One-off "before" capture from origin/main (#261); not part of the test suite. */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const OUT = new URL('../../docs/design/issue-261/capture/', import.meta.url).pathname;
const ORIGIN = 'http://127.0.0.1:4497';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, locale: 'ru-RU' });
await page.clock.install({ time: new Date('2026-12-04T09:00:00Z') });
await page.goto(`${ORIGIN}/mu-boxer/fight.html`);
await page.waitForFunction(() => document.getElementById('start')?.textContent?.includes('НАЧАТЬ БОЙ'));
await page.clock.pauseAt(new Date('2026-12-04T10:00:00Z'));
await page.locator('#start').click();
await page.clock.runFor(1800);
const arena = page.locator('#arena');
await arena.focus();
// The same stage: the player walks to the throw band; on main the worker only walks or spins.
await page.keyboard.down('d');
await page.clock.runFor(350);
await page.keyboard.up('d');
await page.clock.runFor(700);
await page.locator('.arena-shell').screenshot({ path: `${OUT}/before-fight-waiting.png` });
await page.clock.runFor(1300);
await page.locator('.arena-shell').screenshot({ path: `${OUT}/before-fight-response.png` });
await page.screenshot({ path: `${OUT}/before-viewport-full.png` });
// The DEV animation viewer: the worker attack list has no dirt flick entry on main.
await page.goto(`${ORIGIN}/mu-boxer/animations.html?char=worker`);
await page.waitForFunction(() => document.getElementById('viewer-canvas')?.dataset.loaded === 'true', undefined, { timeout: 20000 });
await page.screenshot({ path: `${OUT}/before-viewer-worker.png` });
const scenes = await page.locator('#viewer-scene').evaluate((select: HTMLSelectElement) => Array.from(select.options).map(option => option.value));
console.log('main worker scenes:', scenes.join(','));
await browser.close();
