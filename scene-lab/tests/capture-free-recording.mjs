// One-off visual acceptance capture for #292: real keyboard/pointer input,
// no fake clock. Usage: node tests/capture-free-recording.mjs <baseUrl> <outDir> <withRecorder 0|1>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4271';
const out = process.argv[3] ?? '/tmp/opencode/shots';
const withRecorder = process.argv[4] === '1';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const [w, h] of [[1366, 768], [320, 568], [844, 390]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, reducedMotion: 'reduce' });
  await page.goto(`${base}/practice.html`);
  await page.waitForSelector('#arena[data-loaded="true"]', { timeout: 60_000 });
  await page.waitForSelector('#arena[data-phase="fighting"]');
  await page.waitForTimeout(500);
  // Real route into free practice: Escape opens the pause, the picker starts the free session.
  await page.keyboard.press('Escape');
  await page.waitForSelector('#arena[data-phase="paused"]');
  await page.click('#practice-pause-picker button[data-practice-mode=free]');
  await page.waitForSelector('#arena[data-practice-mode="free"]', { timeout: 30_000 });
  await page.waitForSelector('#arena[data-phase="fighting"]');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/fight-${w}x${h}-ru.png` });

  if (withRecorder) {
    await page.keyboard.press('Escape');
    await page.waitForSelector('#arena[data-phase="paused"]');
    await page.click('#practice-free-setup button[data-rec=record]');
    await page.waitForSelector('#arena[data-free-recorder="recording"]');
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${out}/recording-fight-${w}x${h}-ru.png` });
    // Record two real pokes by the dummy through the keyboard.
    await page.keyboard.press('j');
    await page.waitForTimeout(300);
    await page.keyboard.press('j');
    await page.waitForTimeout(700);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#arena[data-phase="paused"]');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${out}/pause-recording-${w}x${h}-ru.png` });
    await page.click('#practice-free-setup button[data-rec=finish]');
    await page.waitForSelector('#arena[data-phase="fighting"]');
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#arena[data-phase="paused"]');
    await page.click('#practice-free-setup button[data-rec=play]');
    await page.waitForSelector('#arena[data-free-recorder="playing"]');
    await page.waitForTimeout(140);
    await page.screenshot({ path: `${out}/playback-fight-${w}x${h}-ru.png` });
    await page.waitForSelector('#arena[data-free-recorder="idle"]', { timeout: 30_000 });
    await page.waitForTimeout(300);
  }
  await page.keyboard.press('Escape');
  await page.waitForSelector('#arena[data-phase="paused"]');
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${out}/pause-${w}x${h}-ru.png` });
  await page.close();
}
await browser.close();
console.log('captured to', out);
