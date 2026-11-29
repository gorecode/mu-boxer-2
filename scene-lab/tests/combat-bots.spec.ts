/**
 * Боты проверки боя (браузер): холодный старт обычного боя через интерфейс с
 * настоящей клавиатурой, покрытие всех приёмов подменой Gamepad API из #36 и
 * имеющимися сенсорными кнопками. Судья здесь читает только data-* диагностику
 * арены и DOM. Артефакты и отчёт — в `test-results/combat-bots/`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// Диагностика на сбое — trace (retain-on-failure из конфига) и скриншоты filmstrip;
// видеозапись не включается: установка Chromium на CI не ставит ffmpeg-кодек.

const artifactDir = join(import.meta.dirname, '../test-results/combat-bots');
const arena = (page: Page) => page.locator('#arena');
const data = async (page: Page, key: string) => await arena(page).getAttribute(`data-${key}`);
const num = async (page: Page, key: string) => Number(await data(page, key));

/** Ограниченное ожидание условия под управляемыми часами; часы тикают по 50 мс. */
async function runUntil(page: Page, limitMs: number, check: () => Promise<boolean> | boolean): Promise<boolean> {
  for (let elapsed = 0; elapsed < limitMs; elapsed += 50) {
    await page.clock.runFor(50);
    if (await check()) return true;
  }
  return check();
}

async function openFight(page: Page, difficulty: 'street' | 'warmup' = 'street'): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./fight.html');
  if (difficulty !== 'street') await page.locator('#difficulty').selectOption(difficulty);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-29T09:01:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

async function closeDistance(page: Page, target: number, limitMs = 2500): Promise<void> {
  await page.keyboard.down('d');
  await runUntil(page, limitMs, async () => Math.abs(await num(page, 'worker-x') - await num(page, 'player-x')) <= target);
  await page.keyboard.up('d');
}

interface BrowserSample {
  id: string;
  attempts: number;
  recognized: boolean;
}

function saveSamples(name: string, samples: BrowserSample[], extra: Record<string, unknown> = {}): void {
  mkdirSync(artifactDir, { recursive: true });
  writeFileSync(join(artifactDir, name), JSON.stringify({
    build: { renderer: 'production preview, controlled Playwright clock' },
    checked: samples.length,
    recognized: samples.filter(sample => sample.recognized).length,
    samples,
    ...extra,
  }, null, 1));
}

test('combat bots: cold start through the UI lands a real jab and a real slide side swap', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const samples: BrowserSample[] = [];

  await openFight(page);
  await closeDistance(page, 300);

  let jabAttempts = 0;
  let contacted = false;
  for (; jabAttempts < 12 && !contacted; jabAttempts++) {
    await page.keyboard.press('j');
    await page.clock.runFor(60);
    const recognized = await runUntil(page, 300, async () => await data(page, 'player-action') === 'jab');
    await page.clock.runFor(450);
    contacted = await runUntil(page, 200, async () => await page.locator('#worker-health').getAttribute('aria-valuenow').then(Number) < 120);
    samples.push({ id: `jab-attempt-${jabAttempts + 1}`, attempts: 1, recognized });
    if (contacted) break;
    await page.clock.runFor(400);
  }
  expect(jabAttempts, 'a real jab through the UI must land a real contact within 12 attempts').toBeLessThan(12);
  expect(contacted, 'worker health dropped from a real jab').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('filmstrip-contact.png') });

  let slideAttempts = 0;
  let transferred = false;
  for (; slideAttempts < 5 && !transferred; slideAttempts++) {
    await closeDistance(page, 340, 1200);
    await page.keyboard.down('a');
    await page.clock.runFor(40);
    await page.keyboard.up('a');
    await page.clock.runFor(20);
    await page.keyboard.down('d');
    await page.clock.runFor(30);
    await page.keyboard.press('n');
    await page.clock.runFor(120);
    const recognized = await runUntil(page, 400, async () => await data(page, 'player-action') === 'heelSlide');
    transferred = await runUntil(page, 1600, async () => await data(page, 'transfer') === 'worker');
    samples.push({ id: `slide-attempt-${slideAttempts + 1}`, attempts: 1, recognized: recognized && transferred });
    if (transferred) break;
    await page.clock.runFor(900);
  }
  expect(transferred, 'a real back → forward + N slide transfers the worker').toBe(true);
  await runUntil(page, 1600, async () => await data(page, 'transfer') === '');
  const playerX = await num(page, 'player-x');
  const workerX = await num(page, 'worker-x');
  expect(workerX, 'the worker lands behind the attacker').toBeLessThan(playerX);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('filmstrip-transfer.png') });
  await runUntil(page, 1400, async () => await data(page, 'worker-reaction') === '');

  let ready = false;
  for (let attempt = 0; attempt < 4 && !ready; attempt++) {
    await runUntil(page, 1200, async () =>
      (await data(page, 'player-reaction')) === '' && (await data(page, 'player-action')) === '');
    await page.keyboard.press('j');
    await page.clock.runFor(60);
    ready = await runUntil(page, 400, async () => await data(page, 'player-action') === 'jab');
  }
  samples.push({ id: 'jab-after-sideswap', attempts: slideAttempts + 1, recognized: ready });
  expect(ready, 'the player acts normally from the new side after the swap').toBe(true);

  saveSamples('browser-cold-start.json', samples, { jabAttempts: jabAttempts + 1, slideAttempts: slideAttempts + 1 });
  expect(errors).toEqual([]);
});

/** «Назад/вперёд» на геймпаде зависят от текущего взгляда игрока. */
async function padBack(page: Page): Promise<number> {
  return (await num(page, 'player-facing')) === -1 ? 15 : 14;
}

async function padForward(page: Page): Promise<number> {
  return (await num(page, 'player-facing')) === -1 ? 14 : 15;
}

const PAD_COMMANDS: { kind: string; seq: (page: Page) => Promise<void> }[] = [
  { kind: 'jab', seq: async page => { await padTap(page, 0); } },
  { kind: 'cross', seq: async page => { await padTap(page, 0); } },
  { kind: 'heavy', seq: async page => { await padTap(page, 2); } },
  { kind: 'low', seq: async page => { await padHoldAttack(page, [13], 0); } },
  { kind: 'upper', seq: async page => { await padHoldAttack(page, [13], 2); } },
  { kind: 'overhand', seq: async page => { await padHoldAttack(page, [12], 2); } },
  { kind: 'rising', seq: async page => { await padHoldAttack(page, [12], 0); } },
  { kind: 'backfist', seq: async page => { await padHoldAttack(page, [await padBack(page)], 2); } },
  { kind: 'long', seq: async page => { await padDoubleTap(page, await padForward(page), 2); } },
  { kind: 'ram', seq: async page => { await padDoubleTap(page, await padForward(page), 0); } },
  { kind: 'counter', seq: async page => { await padTap(page, await padBack(page)); await padTap(page, await padForward(page)); await padTap(page, 0); } },
  { kind: 'leadKick', seq: async page => { await padTap(page, 1); } },
  { kind: 'rearKick', seq: async page => { await padTap(page, 3); } },
  { kind: 'doublePiston', seq: async page => { await padDoubleTap(page, await padForward(page), 1); } },
  { kind: 'heelSlide', seq: async page => { await padTap(page, await padBack(page)); await padTap(page, await padForward(page)); await padTap(page, 1); } },
  { kind: 'crouchKick', seq: async page => { await padHoldAttack(page, [13], 1); } },
  { kind: 'crouchSweep', seq: async page => { await padHoldAttack(page, [13, await padBack(page)], 1); } },
];

type PadWindow = Window & { __pad: { setButton(index: number, pressed: boolean, value?: number): void } };

async function padTap(page: Page, index: number): Promise<void> {
  await page.evaluate(([button]) => (window as unknown as PadWindow).__pad.setButton(button, true), [index]);
  await page.clock.runFor(40);
  await page.evaluate(([button]) => (window as unknown as PadWindow).__pad.setButton(button, false), [index]);
  await page.clock.runFor(40);
}

async function padDoubleTap(page: Page, index: number, attack: number): Promise<void> {
  await padTap(page, index);
  await padTap(page, index);
  await padTap(page, attack);
}

async function padHoldAttack(page: Page, directions: number[], attack: number): Promise<void> {
  for (const index of directions) {
    await page.evaluate(([button]) => (window as unknown as PadWindow).__pad.setButton(button, true), [index]);
  }
  await page.clock.runFor(40);
  await page.evaluate(([button]) => (window as unknown as PadWindow).__pad.setButton(button, true), [attack]);
  await page.clock.runFor(40);
  await page.evaluate(([button]) => (window as unknown as PadWindow).__pad.setButton(button, false), [attack]);
  for (const index of [...directions, attack]) {
    await page.evaluate(([button]) => (window as unknown as PadWindow).__pad.setButton(button, false), [index]);
  }
  await page.clock.runFor(40);
}

test('combat bots: the gamepad substitution covers every player command family', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const { installPad } = await import('./gamepad-helpers.ts');
  await installPad(page);

  await openFight(page, 'warmup');
  await padTap(page, 0);
  await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');

  const samples: BrowserSample[] = [];
  for (const [index, command] of PAD_COMMANDS.entries()) {
    let recognized = false;
    let attempts = 0;
    for (; attempts < 3 && !recognized; attempts++) {
      await command.seq(page);
      await page.clock.runFor(100);
      recognized = await runUntil(page, 700, async () => await data(page, 'player-action') === command.kind);
      if (!recognized) await page.clock.runFor(700);
    }
    samples.push({ id: command.kind, attempts: attempts + (recognized ? 1 : 0), recognized });
    expect(recognized, `pad command ${index + 1}/${PAD_COMMANDS.length}: ${command.kind}`).toBe(true);
    await page.clock.runFor(700);
  }
  saveSamples('browser-pad.json', samples, { device: 'standard mapping substitution' });
  expect(errors).toEqual([]);
});

const TOUCH_COMMANDS: { kind: string; button: string }[] = [
  { kind: 'jab', button: 'light' },
  { kind: 'cross', button: 'light' },
  { kind: 'heavy', button: 'heavy' },
  { kind: 'leadKick', button: 'leadKick' },
  { kind: 'rearKick', button: 'rearKick' },
  { kind: 'crouchKick', button: 'crouchKick' },
  { kind: 'crouchSweep', button: 'crouchSweep' },
  { kind: 'doublePiston', button: 'doublePiston' },
  { kind: 'heelSlide', button: 'heelSlide' },
  { kind: 'ram', button: 'ram' },
  { kind: 'counter', button: 'counter' },
  { kind: 'long', button: 'long' },
  { kind: 'overhand', button: 'overhand' },
  { kind: 'backfist', button: 'backfist' },
];

test('combat bots: the existing touch buttons produce their techniques', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch controls are visible in the mobile viewport only');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await openFight(page, 'warmup');
  const samples: BrowserSample[] = [];
  for (const [index, command] of TOUCH_COMMANDS.entries()) {
    let recognized = false;
    let attempts = 0;
    for (; attempts < 3 && !recognized; attempts++) {
      await page.locator(`[data-input="${command.button}"]`).click();
      await page.clock.runFor(80);
      recognized = await runUntil(page, 700, async () => await data(page, 'player-action') === command.kind);
      if (!recognized) await page.clock.runFor(700);
    }
    samples.push({ id: `${command.button}:${command.kind}`, attempts: attempts + (recognized ? 1 : 0), recognized });
    expect(recognized, `touch button ${index + 1}/${TOUCH_COMMANDS.length}: ${command.button}`).toBe(true);
    await page.clock.runFor(700);
  }
  const blockButton = page.locator('[data-input="block"]');
  await blockButton.hover();
  await page.mouse.down();
  await page.clock.runFor(100);
  const blocking = await runUntil(page, 300, async () => (await data(page, 'player-block') ?? '').startsWith('high'));
  await page.mouse.up();
  samples.push({ id: 'block', attempts: 1, recognized: blocking });
  expect(blocking, 'the touch block button raises the guard').toBe(true);
  await page.clock.runFor(200);
  let dodging = false;
  for (let attempt = 0; attempt < 3 && !dodging; attempt++) {
    await runUntil(page, 900, async () =>
      (await data(page, 'player-reaction')) === '' && (await data(page, 'player-action')) === '');
    await page.locator('[data-input="dodge"]').click();
    await page.clock.runFor(80);
    dodging = await runUntil(page, 300, async () => await num(page, 'player-dodge') > 0);
    if (!dodging) await page.clock.runFor(700);
  }
  samples.push({ id: 'dodge', attempts: 3, recognized: dodging });
  expect(dodging, 'the touch dodge button performs a dodge').toBe(true);

  saveSamples('browser-touch.json', samples);
  expect(errors).toEqual([]);
});
