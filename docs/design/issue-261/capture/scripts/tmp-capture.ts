/** One-off capture of the dirt-flick acceptance frames (#261); not part of the test suite. */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const OUT = new URL('../../docs/design/issue-261/capture/', import.meta.url).pathname;
const ORIGIN = process.env.CAPTURE_ORIGIN ?? 'http://127.0.0.1:4297';
const LABEL = process.env.CAPTURE_LABEL ?? 'after';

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
// Walk into the throw band; the movement also closes the first waiting window.
await page.keyboard.down('d');
await page.clock.runFor(350);
await page.keyboard.up('d');
await page.clock.runFor(60);
const dig = async (name: string) => page.locator('.arena-shell').screenshot({ path: `${OUT}/${LABEL}-${name}.png` });
// The dig itself.
for (let i = 0; i < 400 && await arena.getAttribute('data-worker-action') !== 'dirtFlick'; i++) await page.clock.runFor(25);
await page.clock.runFor(90);
await dig('01-dig');
// The flight: step frame by frame from the spawn and keep three mid-flight poses.
for (let i = 0; i < 400 && await arena.getAttribute('data-clods') !== '1'; i++) await page.clock.runFor(25);
await page.clock.runFor(60);
await dig('02-release-flight');
await page.clock.runFor(120);
await dig('03-flight-apex');
await page.clock.runFor(110);
await dig('04-flight-descent');
// The face outcome.
for (let i = 0; i < 400 && !(await arena.getAttribute('data-face-stun')); i++) await page.clock.runFor(25);
await dig('05-face-hit');
for (let i = 0; i < 400 && await arena.getAttribute('data-clods') !== '0'; i++) await page.clock.runFor(25);
// The pursue into an existing strike.
const x0 = Number(await arena.getAttribute('data-worker-x'));
for (let i = 0; i < 400 && Number(await arena.getAttribute('data-worker-x')) > x0 - 120; i++) await page.clock.runFor(25);
await dig('06-pursue');
for (let i = 0; i < 400 && !['shove', 'poke', 'sweep', 'overhead', 'lowHigh', 'spin'].includes(await arena.getAttribute('data-worker-action') ?? ''); i++) await page.clock.runFor(25);
await page.clock.runFor(180);
await dig('07-strike-attempt');
await page.screenshot({ path: `${OUT}/${LABEL}-viewport-full.png` });
await browser.close();

console.log("captured frames into", OUT);
