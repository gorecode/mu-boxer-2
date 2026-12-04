/**
 * Боты проверки боя (браузер): холодный старт обычного боя через интерфейс с
 * настоящей клавиатурой, покрытие всех приёмов подменой Gamepad API из #36 и
 * имеющимися сенсорными кнопками. Судья здесь читает только data-* диагностику
 * арены и DOM. Артефакты и отчёт — в `test-results/combat-bots/`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { revealMacro } from './fight-macros.ts';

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

async function openFight(page: Page, difficulty: 'street' | 'warmup' = 'street', training = false): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./fight.html');
  if (difficulty !== 'street') await page.locator('#difficulty').selectOption(difficulty);
  if (training) await page.locator('#training-mode').check();
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-29T09:01:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** HP полоски читаются из aria-valuenow, как и в существующих проверках боя. */
async function health(page: Page, who: 'player' | 'worker'): Promise<number> {
  return Number(await page.locator(`#${who}-health`).getAttribute('aria-valuenow'));
}

async function waitLoaded(page: Page): Promise<boolean> {
  return runUntil(page, 3000, async () => await data(page, 'loaded') === 'true');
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
    contacted = await runUntil(page, 200, async () => await page.locator('#worker-health').getAttribute('aria-valuenow').then(Number) < 240);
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
      await revealMacro(page, `[data-input="${command.button}"]`);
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

// --- Спарринг #38: репрезентативные browser-эпизоды через настоящий renderer ---

async function waitAction(page: Page, kind: string, limit = 900): Promise<boolean> {
  return runUntil(page, limit, async () => await data(page, 'player-action') === kind);
}

async function waitActive(page: Page, kind: string, limit = 900): Promise<boolean> {
  return runUntil(page, limit, async () =>
    await data(page, 'player-action') === kind && await data(page, 'player-cel') === 'active');
}

async function waitActionEnd(page: Page, limit = 1800): Promise<void> {
  await runUntil(page, limit, async () => await data(page, 'player-action') === '');
}

test('combat bots: an idle Street sparring episode plays to a natural K.O. and restart clears the session', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the representative renderer episode runs once on desktop');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await openFight(page);
  expect(await waitLoaded(page), 'runtime assets render the arena').toBe(true);
  expect(await data(page, 'training')).toBe('false');
  const stages = new Set<string>();
  let firstContact = false;
  let koShot = false;
  let ended = '';
  for (let elapsed = 0; elapsed < 100_000 && !ended; elapsed += 100) {
    await page.clock.runFor(100);
    const stage = await data(page, 'ending');
    if (stage) stages.add(stage);
    if (!firstContact && await health(page, 'player') < 200) {
      firstContact = true;
      await page.locator('.arena-shell').screenshot({ path: info.outputPath('sparring-idle-first-contact.png') });
    }
    if (!koShot && stage === 'ko') {
      koShot = true;
      await page.locator('.arena-shell').screenshot({ path: info.outputPath('sparring-idle-ko.png') });
    }
    const phase = await data(page, 'phase');
    if (phase === 'win' || phase === 'loss' || phase === 'draw') ended = phase;
  }
  expect(ended, 'an idle Street fight ends by the production result within its own timer').toBe('loss');
  expect(firstContact, 'the worker actually reaches and hits the idle player').toBe(true);
  expect([...stages]).toEqual(['fall', 'ko', 'fade']);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('sparring-idle-result.png') });
  await expect(page.locator('#result-card')).toBeVisible();
  await expect(page.locator('#restart')).toBeVisible();

  const closedTime = await num(page, 'time');
  await page.clock.runFor(1500);
  expect(await data(page, 'phase'), 'a closed fight keeps exactly one result').toBe('loss');
  expect(await num(page, 'time'), 'no late simulation after the result').toBe(closedTime);
  await expect(page.locator('#result-card')).toBeVisible();

  await page.locator('#restart').click();
  await page.clock.runFor(60);
  expect(await data(page, 'phase'), 'restart begins a fresh countdown').toBe('countdown');
  expect(await health(page, 'player'), 'restart restores full player HP').toBe(200);
  expect(await health(page, 'worker'), 'restart restores full worker HP').toBe(240);
  expect(await data(page, 'ending')).toBe('');
  expect(await data(page, 'player-action')).toBe('');
  expect(await data(page, 'worker-action')).toBe('');
  await expect(page.locator('#result-card')).toBeHidden();
  await page.clock.runFor(1800);
  expect(await data(page, 'phase')).toBe('fighting');

  saveSamples('browser-sparring-idle-ko.json', [
    { id: 'natural-loss', attempts: 1, recognized: ended === 'loss' },
    { id: 'restart-fresh', attempts: 1, recognized: true },
  ], { endingStages: [...stages], closedTime });
  expect(errors).toEqual([]);
});

test('combat bots: real keyboard jab pressure meets a block and a lawful worker answer', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'representative keyboard sparring runs once on desktop');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await openFight(page);
  expect(await waitLoaded(page)).toBe(true);
  let blocked = false, answered = false, attempts = 0;
  let answerAction = '';
  await closeDistance(page, 300);
  // Давление джебом: первый J попадает, второй отдельный J через полный возврат
  // приходит в поднятую защиту; затем Рабочий получает законный ответ.
  for (; attempts < 8 && !answered; attempts++) {
    await runUntil(page, 1600, async () =>
      (await data(page, 'player-action')) === '' && (await data(page, 'player-reaction')) === '');
    if (Math.abs(await num(page, 'worker-x') - await num(page, 'player-x')) > 320) await closeDistance(page, 300);
    await page.keyboard.press('j');
    await runUntil(page, 400, async () => await data(page, 'player-action') === 'jab');
    await runUntil(page, 900, async () => await data(page, 'player-action') === '');
    await page.keyboard.press('j');
    if (!blocked) {
      blocked = await runUntil(page, 700, async () => await data(page, 'worker-reaction') === 'guard');
      if (blocked) {
        await page.locator('.arena-shell').screenshot({ path: info.outputPath('sparring-jab-block.png') });
      }
    }
    if (blocked) {
      const before = await health(page, 'player');
      for (let i = 0; i < 36 && !answered; i++) {
        await page.clock.runFor(50);
        const action = await data(page, 'worker-action');
        if (action === 'poke' || action === 'shove' || action === 'thrust') answerAction = action;
        answered = answerAction !== '' && await health(page, 'player') < before;
      }
      if (answered) {
        await page.locator('.arena-shell').screenshot({ path: info.outputPath('sparring-jab-answer.png') });
      }
    }
  }
  expect(blocked, 'repeated real jabs must meet a real shovel block').toBe(true);
  expect(answered, 'a blocked jab must allow the worker a real lawful answer').toBe(true);
  expect(['poke', 'shove', 'thrust']).toContain(answerAction);
  saveSamples('browser-sparring-jab.json', [
    { id: 'jab-block', attempts, recognized: blocked },
    { id: 'worker-answer', attempts, recognized: answered },
  ], { answerAction });
  expect(errors).toEqual([]);
});

test('combat bots: the emulated gamepad plays a real exchange and pause/resume freezes the session', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'representative gamepad sparring runs once on desktop');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const { installPad } = await import('./gamepad-helpers.ts');
  await installPad(page);

  await openFight(page, 'warmup');
  expect(await waitLoaded(page)).toBe(true);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(15, true));
  await runUntil(page, 4000, async () => Math.abs(await num(page, 'worker-x') - await num(page, 'player-x')) <= 300);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(15, false));
  let hit = false;
  for (let attempt = 0; attempt < 8 && !hit; attempt++) {
    await padTap(page, 0);
    await page.clock.runFor(80);
    hit = await runUntil(page, 800, async () => await health(page, 'worker') < 240);
    if (!hit) await page.clock.runFor(500);
  }
  expect(hit, 'a substituted standard gamepad lands a real light contact').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('sparring-pad-contact.png') });
  await page.clock.runFor(300);

  const before = { time: await num(page, 'time'), hp: await health(page, 'player') };
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.clock.runFor(1200);
  expect(await num(page, 'time'), 'pause freezes the fight clock').toBe(before.time);
  expect(await health(page, 'player'), 'pause freezes damage').toBe(before.hp);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(400);
  expect(await num(page, 'time'), 'resume continues from the same session').toBeGreaterThan(before.time);
  saveSamples('browser-sparring-pad.json', [
    { id: 'pad-contact', attempts: 1, recognized: hit },
    { id: 'pause-resume', attempts: 1, recognized: true },
  ], { device: 'standard mapping substitution', padContact: true });
  expect(errors).toEqual([]);
});

test('combat bots: real keyboard contact sheet for the sparring techniques', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the visual contact sheet runs once on desktop');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openFight(page, 'warmup', true);
  expect(await waitLoaded(page)).toBe(true);
  await expect(arena(page)).toHaveAttribute('data-training', 'true');
  const shots: string[] = [];
  const shoot = async (name: string): Promise<void> => {
    await page.locator('.arena-shell').screenshot({ path: info.outputPath(`sheet-${name}.png`) });
    shots.push(name);
  };

  await closeDistance(page, 250);
  await page.keyboard.press('j');
  expect(await waitActive(page, 'jab')).toBe(true);
  await shoot('jab');
  await waitActionEnd(page);

  await page.keyboard.press('j');
  expect(await waitActive(page, 'cross')).toBe(true);
  await shoot('cross');
  await waitActionEnd(page);

  await closeDistance(page, 250);
  await page.keyboard.press('k');
  expect(await waitActive(page, 'heavy')).toBe(true);
  await shoot('heavy');
  await waitActionEnd(page);

  await closeDistance(page, 250);
  await page.keyboard.press('j');
  expect(await waitAction(page, 'jab')).toBe(true);
  await page.clock.runFor(120);
  await page.keyboard.press('j');
  expect(await waitActive(page, 'cross')).toBe(true);
  await shoot('series-cross');
  await page.clock.runFor(120);
  await page.keyboard.press('k');
  expect(await waitActive(page, 'heavy')).toBe(true);
  await shoot('series-heavy');
  await waitActionEnd(page);

  await page.keyboard.down('l');
  expect(await runUntil(page, 300, async () => ((await data(page, 'player-block')) ?? '').startsWith('high'))).toBe(true);
  await shoot('block-high');
  await page.keyboard.up('l');
  expect(await runUntil(page, 300, async () => await data(page, 'player-block') === 'idle')).toBe(true);
  await shoot('block-exit');

  await closeDistance(page, 250);
  await page.keyboard.press('d');
  await page.clock.runFor(45);
  await page.keyboard.press('d');
  await page.clock.runFor(45);
  await page.keyboard.press('j');
  expect(await waitAction(page, 'ram')).toBe(true);
  expect(await waitActive(page, 'ram')).toBe(true);
  await shoot('ram');
  await waitActionEnd(page, 2000);
  await page.clock.runFor(600);

  await closeDistance(page, 250);
  await page.keyboard.press('a');
  await page.clock.runFor(45);
  await page.keyboard.press('d');
  await page.clock.runFor(45);
  await page.keyboard.press('j');
  expect(await waitAction(page, 'counter')).toBe(true);
  expect(await waitActive(page, 'counter')).toBe(true);
  await shoot('counter');
  await waitActionEnd(page, 2000);
  await page.clock.runFor(600);

  await closeDistance(page, 250);
  await page.keyboard.down('s');
  await page.keyboard.press('k');
  expect(await waitActive(page, 'upper')).toBe(true);
  await shoot('upper-launch');
  await page.keyboard.up('s');
  expect(await runUntil(page, 2500, async () =>
    Number(await data(page, 'worker-y')) === 0 && await data(page, 'worker-reaction') === '')).toBe(true);
  await shoot('upper-land');

  await closeDistance(page, 250);
  await page.keyboard.down('s');
  await page.keyboard.down('a');
  await page.keyboard.press('n');
  expect(await waitActive(page, 'crouchSweep')).toBe(true);
  await shoot('sweep');
  await page.keyboard.up('s');
  await page.keyboard.up('a');
  expect(await runUntil(page, 2500, async () => await data(page, 'worker-reaction') === '')).toBe(true);
  await shoot('wakeup');

  saveSamples('browser-contact-sheet.json', shots.map(id => ({ id, attempts: 1, recognized: true })), {
    renderer: 'production preview, controlled Playwright clock, training dummy fixture for visual frames',
    hardware: 'software Chrome, no GPU or physical pad involved',
  });
  expect(errors).toEqual([]);
});
