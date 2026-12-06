// Visual acceptance capture for #322: the measured laptop-viewport pass over
// the whole game path. Real keyboard and pointer on real clocks except the
// result leg, where the fake clock spends the CPU match; russian locale.
// The full-viewport shots and the reachability report go to the output
// directory; sizes, engine and states are named in the file names and README.
// Usage: node tests/capture-issue-322.mjs <baseUrl> <outDir> [--webkit]
import { chromium, webkit } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2).filter((a) => a !== '--webkit');
const asWebkit = process.argv.includes('--webkit');
const base = args[0] ?? 'http://127.0.0.1:4197/mu-boxer';
const out = args[1] ?? '../docs/design/issue-322';
mkdirSync(out, { recursive: true });

const engineLabel = asWebkit ? 'webkit' : 'chrome';
const browser = asWebkit
  ? await webkit.launch()
  : await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const report = {};

/** MacBook Pro 2019 CSS viewports: 13" (1280×800) and 16" (1536×960) screens,
    standard browser windows and the 125%-zoom equivalents. */
const VIEWPORTS = {
  '13-window': [1280, 670],
  '13-bookmarks': [1280, 610],
  '13-fullscreen': [1280, 800],
  '16-window': [1536, 825],
  '16-zoom-125': [1229, 660],
  '13-zoom-125': [1024, 536],
};

/** Interactive selectors must be click-reachable, display ones only visible. */
async function check(page, state, interactive, displays = []) {
  const rows = await page.evaluate(([sels, disp]) => {
    const one = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return { sel, missing: true };
      const r = el.getBoundingClientRect();
      const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1);
      const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
      const hit = document.elementFromPoint(x, y);
      const reachable = !!hit && (hit === el || el.contains(hit) || hit.contains(el));
      const onScreen = r.top >= -0.5 && r.left >= -0.5 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5;
      return {
        sel, reachable, onScreen,
        rect: { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) },
      };
    };
    return { innerWidth, innerHeight, dpr: devicePixelRatio, rows: [...sels, ...disp].map(one) };
  }, [interactive, displays]);
  const bad = rows.rows.filter((r, i) =>
    r.missing || !r.onScreen || (i < interactive.length && !r.reachable));
  if (bad.length) report[`${state}`] = { viewport: `${rows.innerWidth}x${rows.innerHeight}`, bad };
}

async function shot(page, name) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${out}/${name}.png` });
}

for (const [label, [w, h]] of Object.entries(VIEWPORTS)) {
  const tag = `${label}-${w}x${h}`;
  const context = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ru-RU' });
  const page = await context.newPage();

  // The versus path with the fake clock spending the CPU match to the result.
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${base}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await page.waitForSelector('#menu', { timeout: 30_000 });
  await check(page, `menu ${tag}`, ['#new-game', '#practice', '#backstory', '#dev-tools', '#settings', '#versus', '#game-fullscreen']);
  await shot(page, `game-menu-${tag}-ru`);

  await page.locator('#versus').click();
  await page.waitForSelector('#versus-select', { timeout: 15_000 });
  await page.waitForTimeout(400);
  await check(page, `select modes ${tag}`, ['#versus-exit', '#versus-mode-two', '#versus-mode-cpu']);
  await shot(page, `game-select-modes-${tag}-ru`);

  await page.locator('#versus-mode-cpu').click();
  await page.waitForTimeout(200);
  await page.locator('#versus-seat-p1').click();
  await page.waitForTimeout(200);
  await check(page, `select seats ${tag}`, ['#versus-exit', '#versus-seat-p1', '#versus-ready-p1', '#versus-card-boxer', '#versus-card-worker'], ['.versus-select-plate', '.versus-select-vs']);
  await shot(page, `game-select-seats-${tag}-ru`);

  await page.locator('#versus-ready-p1').click();
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  for (let i = 0; i < 60 && (await arena.getAttribute('data-phase')) !== 'fighting'; i++) await page.clock.runFor(250);
  await page.waitForTimeout(300);
  await check(page, `fight ${tag}`, ['#pause'], ['.arena-shell', '#timer', '.versus-badge', '.versus-fighter-name']);
  await shot(page, `game-fight-${tag}-ru`);

  await page.keyboard.press('Escape');
  await page.waitForSelector('.pause-card:not([hidden])', { timeout: 10_000 });
  await check(page, `pause ${tag}`, ['#resume', '#pause-guide', '#versus-devices-toggle', '#versus-settings-toggle', '#versus-quit']);
  await shot(page, `game-pause-${tag}-ru`);

  if (label === '13-window' || label === '13-bookmarks') {
    await page.locator('#pause-guide').click();
    await page.waitForTimeout(300);
    await check(page, `pause guide ${tag}`, ['#versus-guide-back'], ['#versus-guide-list']);
    await shot(page, `game-pause-guide-${tag}-ru`);
    await page.locator('#versus-guide-back').click();
    await page.waitForTimeout(200);
    await page.locator('#versus-settings-toggle').click();
    await page.waitForTimeout(300);
    await check(page, `pause settings ${tag}`, ['.game-settings-back'], ['.game-settings-tab[aria-selected="true"]']);
    await shot(page, `game-pause-settings-${tag}-ru`);
    await page.locator('.game-settings-back').click();
    await page.waitForTimeout(200);
  }

  await page.locator('#resume').click();
  for (let i = 0; i < 60 && (await arena.getAttribute('data-phase')) !== 'fighting'; i++) await page.clock.runFor(250);
  const host = page.locator('.versus-fight');
  for (let i = 0; i < 900 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(250);
  for (let i = 0; i < 700 && (await host.getAttribute('data-versus-phase')) !== 'result'; i++) await page.clock.runFor(250);
  await page.waitForTimeout(300);
  await check(page, `result ${tag}`, ['#versus-rematch', '#versus-reselect', '#versus-result-quit'], ['#versus-result-title', '#versus-result-score']);
  await shot(page, `game-result-${tag}-ru`);

  await page.locator('#versus-rematch').click();
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.waitForTimeout(300);
  await check(page, `rematch ${tag}`, ['#pause'], ['.arena-shell', '#timer']);
  await shot(page, `game-rematch-${tag}-ru`);
  await context.close();
}

// The standalone fight and the practice at the two narrow 13" windows.
for (const [label, [w, h]] of Object.entries({ '13-window': [1280, 670], '13-bookmarks': [1280, 610] })) {
  const tag = `${label}-${w}x${h}`;
  const context = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ru-RU' });
  const page = await context.newPage();

  await page.goto(`${base}/fight.html?renderScale=0.25&lang=ru`);
  await page.waitForSelector('#start:not([disabled])', { timeout: 60_000 });
  await check(page, `fight intro ${tag}`, ['#start', '#fullscreen']);
  await shot(page, `fight-intro-${tag}-ru`);
  await page.locator('#start').click();
  await page.waitForSelector('#arena[data-phase="fighting"]', { timeout: 30_000 });
  await page.waitForTimeout(300);
  await check(page, `fight live ${tag}`, ['#pause'], ['.arena-shell', '#timer']);
  await shot(page, `fight-live-${tag}-ru`);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#arena[data-phase="paused"]');
  await page.waitForTimeout(200);
  await check(page, `fight pause ${tag}`, ['#resume', '#pause-guide', '#pause-restart', '#pause-quit']);
  await shot(page, `fight-pause-${tag}-ru`);

  await page.goto(`${base}/practice.html?renderScale=0.25&lang=ru`);
  await page.waitForSelector('#arena[data-phase="fighting"]', { timeout: 60_000 });
  await page.waitForTimeout(400);
  await check(page, `practice ${tag}`, ['#pause'], ['.arena-shell']);
  await shot(page, `practice-${tag}-ru`);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#arena[data-phase="paused"]');
  await page.waitForTimeout(200);
  await check(page, `practice pause ${tag}`, ['#resume', '#pause-restart', '#pause-card [data-practice-exit]']);
  await shot(page, `practice-pause-${tag}-ru`);
  await context.close();
}

// The windowed → fullscreen → windowed transitions at the 13" window.
{
  const tag = '13-window-1280x670';
  const context = await browser.newContext({ viewport: { width: 1280, height: 670 }, locale: 'ru-RU' });
  const page = await context.newPage();
  await page.goto(`${base}/game.html?renderScale=0.25&lang=ru`);
  await page.waitForSelector('#menu', { timeout: 30_000 });
  await page.waitForTimeout(400);
  await page.locator('#game-fullscreen').click();
  await page.waitForFunction(() => !!document.fullscreenElement, undefined, { timeout: 15_000 });
  await page.waitForTimeout(400);
  await check(page, `menu fullscreen ${tag}`, ['#new-game', '#versus', '#settings']);
  await shot(page, `game-menu-fullscreen-${tag}-ru`);
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement, undefined, { timeout: 15_000 });
  await page.waitForTimeout(300);
  await shot(page, `game-menu-windowed-after-${tag}-ru`);
  await context.close();

  const context2 = await browser.newContext({ viewport: { width: 1280, height: 670 }, locale: 'ru-RU' });
  const page2 = await context2.newPage();
  await page2.goto(`${base}/fight.html?renderScale=0.25&lang=ru`);
  await page2.waitForSelector('#start:not([disabled])', { timeout: 60_000 });
  await page2.locator('#start').click();
  await page2.waitForSelector('#arena[data-phase="fighting"]', { timeout: 30_000 });
  await page2.keyboard.press('Escape');
  await page2.waitForSelector('#arena[data-phase="paused"]');
  await page2.locator('#fullscreen').click();
  await page2.waitForFunction(() => !!document.fullscreenElement, undefined, { timeout: 15_000 });
  await page2.waitForTimeout(400);
  await check(page2, `fight pause fullscreen ${tag}`, ['#resume', '#pause-quit']);
  await shot(page2, `fight-pause-fullscreen-${tag}-ru`);
  await page2.evaluate(() => document.exitFullscreen()).catch(() => {});
  await page2.waitForTimeout(400);
  await shot(page2, `fight-pause-windowed-after-${tag}-ru`);
  await context2.close();
}

// The Safari-engine emulation (Playwright WebKit on Linux, not physical Safari).
if (!asWebkit) {
  const tag = 'webkit-13-window-1280x670';
  const context = await browser.newContext({ viewport: { width: 1280, height: 670 }, locale: 'ru-RU' });
  const page = await context.newPage();
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${base}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await page.waitForSelector('#menu', { timeout: 30_000 });
  await page.locator('#versus').click();
  await page.waitForSelector('#versus-select', { timeout: 15_000 });
  await page.locator('#versus-mode-cpu').click();
  await page.waitForTimeout(300);
  await page.locator('#versus-seat-p1').click();
  await page.waitForTimeout(200);
  await check(page, `select seats ${tag}`, ['#versus-exit', '#versus-seat-p1', '#versus-ready-p1']);
  await shot(page, `game-select-seats-${tag}-ru`);
  await page.locator('#versus-ready-p1').click();
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  for (let i = 0; i < 60 && (await arena.getAttribute('data-phase')) !== 'fighting'; i++) await page.clock.runFor(250);
  await page.waitForTimeout(300);
  await check(page, `fight ${tag}`, ['#pause'], ['.arena-shell', '#timer']);
  await shot(page, `game-fight-${tag}-ru`);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.pause-card:not([hidden])', { timeout: 10_000 });
  await check(page, `pause ${tag}`, ['#resume', '#versus-settings-toggle', '#versus-quit']);
  await shot(page, `game-pause-${tag}-ru`);
  await context.close();
}

writeFileSync(`${out}/reachability-report-${engineLabel}.json`, JSON.stringify(report, null, 2));
const problems = Object.entries(report);
for (const [state, v] of problems) {
  console.log(`BAD ${state} @ ${v.viewport}: ${JSON.stringify(v.bad)}`);
}
console.log(`Captured to ${out}; engine ${engineLabel}; states with problems: ${problems.length}`);
await browser.close();
