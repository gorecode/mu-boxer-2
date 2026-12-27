// Visual acceptance capture for #305: the rebound keycap hints on the touch
// buttons. Real pages, no fake clock. Rebinds the lead leg to O and the light
// hand to I exactly like the issue, then captures the fixed states.
// Usage: node tests/capture-issue-305.mjs <baseUrl> <outDir> <shortSha>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4567/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-305-'));
const sha = process.argv[4] ?? 'work';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const overflow = [];
const settings = JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: true,
  dev: { showHitboxes: false, combatCameraEnabled: true },
  controls: { keyboard: {
    p1: {
      left: ['KeyA'], right: ['KeyD'], up: ['KeyW'], down: ['KeyS'],
      block: ['KeyL'], light: ['KeyI'], heavy: ['KeyK'],
      leadKick: ['KeyO'], rearKick: ['KeyM'], jump: ['Space'], dodge: ['KeyU'],
    },
    p2: {
      left: ['ArrowLeft'], right: ['ArrowRight'], up: ['ArrowUp'], down: ['ArrowDown'],
      block: ['Numpad5', 'Digit5'], light: ['Numpad7', 'Digit1'], heavy: ['Numpad9', 'Digit2'],
      leadKick: ['Numpad1', 'Digit3'], rearKick: ['Numpad3', 'Digit4'],
      jump: ['Numpad0', 'Digit6'], dodge: ['NumpadDecimal', 'Digit7'],
    },
  } },
});

async function freshPage(width, height) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.addInitScript(saved => localStorage.setItem('mu-boxer.settings', saved), settings);
  return { context, page };
}
const read = (page, key) => page.evaluate(k => document.getElementById('arena')?.dataset[k], key);
async function waitAttr(page, key, want) {
  for (let i = 0; i < 400 && await read(page, key) !== want; i++) await page.waitForTimeout(50);
  if (await read(page, key) !== want) throw new Error(`arena data-${key} never became "${want}"`);
}
async function expectNoOverflow(page, label) {
  const ok = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  if (!ok) overflow.push(label);
}
/** The free-practice Boxer panel shows every recipe hint this fix relabels. */
async function goFree(page) {
  await page.keyboard.press('Escape');
  await page.click('#practice-pause-picker button[data-practice-mode=free]');
  await waitAttr(page, 'practiceMode', 'free');
  await waitAttr(page, 'phase', 'fighting');
  await page.waitForTimeout(400);
}
const panelTexts = page => page.evaluate(() => ['leadKick', 'rearKick', 'crouchKick', 'heelSlide', 'ram', 'counter']
  .map(input => `${input}="${document.querySelector(`[data-input=${input}]`)?.textContent ?? 'missing'}"`));

// Route 1 — the reported practice page at 390x844: RU and EN both show O/I.
const phone = await freshPage(390, 844);
await phone.page.goto(`${base}/practice.html`);
await waitAttr(phone.page, 'loaded', 'true');
await waitAttr(phone.page, 'phase', 'fighting');
await goFree(phone.page);
console.log('practice ru:', JSON.stringify(await panelTexts(phone.page)));
await expectNoOverflow(phone.page, 'practice 390x844 ru');
await phone.page.screenshot({ path: `${out}/practice-free-390x844-ru-${sha}.png` });
await phone.page.click('#fight-lang-en');
await phone.page.waitForTimeout(300);
console.log('practice en:', JSON.stringify(await panelTexts(phone.page)));
await expectNoOverflow(phone.page, 'practice 390x844 en');
await phone.page.screenshot({ path: `${out}/practice-free-390x844-en-${sha}.png` });
await phone.context.close();

// Route 2 — the fight page at 390x844: the fight running, the extra moves open.
const fight = await freshPage(390, 844);
await fight.page.goto(`${base}/fight.html?renderScale=0.25`);
await fight.page.waitForSelector('#start:not([disabled])', { timeout: 90_000 });
await expectNoOverflow(fight.page, 'fight 390x844 ru intro');
await fight.page.click('#start');
await waitAttr(fight.page, 'phase', 'fighting');
await fight.page.waitForTimeout(400);
await fight.page.evaluate(() => document.querySelector('details.extra-moves')?.setAttribute('open', ''));
await fight.page.waitForTimeout(200);
console.log('fight ru:', JSON.stringify(await panelTexts(fight.page)));
await expectNoOverflow(fight.page, 'fight 390x844 ru');
await fight.page.screenshot({ path: `${out}/fight-390x844-ru-${sha}.png` });
await fight.context.close();

await browser.close();
if (overflow.length) { console.error('HORIZONTAL OVERFLOW:', overflow.join(', ')); process.exitCode = 1; }
else console.log('no horizontal overflow in captured states');
