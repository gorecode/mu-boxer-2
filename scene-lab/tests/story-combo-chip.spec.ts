import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';

test.setTimeout(240_000);

const duration = (id: string) => scenes.find((scene) => scene.id === id)!.duration;
const arena = (page: Page) => page.locator('#arena');
const cutscene = (page: Page) => page.locator('#game-scene');

const COMBO_TEXT = /\d+\s+(?:HITS? IN A ROW|УДАР(?:А|ОВ)? ПОДРЯД)/;
const DAMAGE_TEXT = /−\d+ HP \(\d+%\)/;

interface Rect { x: number; y: number; width: number; height: number; top: number; right: number; bottom: number }

interface ChipProbe {
  shell: Rect;
  chip: Rect;
  lines: Rect[];
  text: string;
  mode: string | null;
  fontSize: number;
}

/** Real rendered geometry of the callout and its text lines inside the arena clip. */
async function probeChip(page: Page): Promise<ChipProbe> {
  return page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('.game-fight .arena-shell')!;
    const callout = document.querySelector<HTMLElement>('#callout')!;
    const rect = (r: DOMRect) => ({ x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, right: r.right, bottom: r.bottom });
    const range = document.createRange();
    range.selectNodeContents(callout);
    return {
      shell: rect(shell.getBoundingClientRect()),
      chip: rect(callout.getBoundingClientRect()),
      lines: [...range.getClientRects()].map(r => rect(r as DOMRect)),
      text: callout.textContent ?? '',
      mode: callout.getAttribute('data-mode'),
      fontSize: parseFloat(getComputedStyle(callout).fontSize),
    };
  });
}

async function beginStoryFight(page: Page, locale: 'en' | 'ru'): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-15T08:00:00Z') });
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, difficulty: 'street',
    dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.setViewportSize({ width: 360, height: 540 });
  await page.goto('./game.html');
  await page.clock.pauseAt(new Date('2026-12-15T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  // A saved chapter from the earlier locale pass asks once before it is replaced.
  if (await page.locator('#confirm-new-game').count()) await page.locator('#confirm-new-game').click();
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
}

/**
 * The live CPU recipe: the player holds the guard while the Worker closes in
 * and throws the shovel spin into it, then punishes the recovery with J → K.
 * Retries because a punish can whiff after the Worker repositions.
 */
async function landCombo(page: Page): Promise<void> {
  await arena(page).focus();
  await page.keyboard.down('l');
  for (let attempt = 0; attempt < 3; attempt++) {
    let spun = false;
    for (let i = 0; i < 200 && !(spun = (await arena(page).getAttribute('data-worker-action')) === 'spin'); i++) {
      await page.clock.runFor(25);
    }
    if (!spun) break;
    for (let i = 0; i < 200 && (await arena(page).getAttribute('data-worker-cel')) !== 'recovery'; i++) {
      await page.clock.runFor(25);
    }
    await page.keyboard.up('l');
    await page.keyboard.press('j');
    await page.clock.runFor(80);
    await page.keyboard.press('k');
    for (let i = 0; i < 60 && Number(await arena(page).getAttribute('data-combo') ?? '0') < 2; i++) {
      await page.clock.runFor(20);
    }
    if (Number(await arena(page).getAttribute('data-combo') ?? '0') >= 2) return;
    await page.keyboard.down('l');
  }
  await page.keyboard.up('l');
  await expect(arena(page)).toHaveAttribute('data-combo', '2');
}

/** The rendered message, damage figure included, stays inside the visible arena clip. */
async function assertChipInsideArena(page: Page, tag: string, singleLine = false): Promise<void> {
  const probe = await probeChip(page);
  expect(probe.mode, `${tag}: the live combo chip is active`).toBe('combo');
  expect(probe.text, `${tag}: the hit count stays in the message`).toMatch(COMBO_TEXT);
  expect(probe.text, `${tag}: the damage figure stays in the message`).toMatch(DAMAGE_TEXT);
  expect(probe.fontSize, `${tag}: the chip keeps its readable floor`).toBeGreaterThanOrEqual(11);
  expect(probe.lines.length, `${tag}: the chip renders at least one text line`).toBeGreaterThanOrEqual(1);
  for (const line of probe.lines) {
    expect(line.x, `${tag}: text line left edge`).toBeGreaterThanOrEqual(probe.shell.x - .5);
    expect(line.right, `${tag}: text line right edge`).toBeLessThanOrEqual(probe.shell.right + .5);
    expect(line.y, `${tag}: text line top edge`).toBeGreaterThanOrEqual(probe.shell.y - .5);
    expect(line.bottom, `${tag}: text line bottom edge`).toBeLessThanOrEqual(probe.shell.bottom + .5);
  }
  expect(probe.chip.x, `${tag}: chip left edge`).toBeGreaterThanOrEqual(probe.shell.x - .5);
  expect(probe.chip.right, `${tag}: chip right edge`).toBeLessThanOrEqual(probe.shell.right + .5);
  expect(probe.chip.top, `${tag}: chip top edge`).toBeGreaterThanOrEqual(probe.shell.y - .5);
  expect(probe.chip.bottom, `${tag}: chip bottom edge`).toBeLessThanOrEqual(probe.shell.bottom + .5);
  if (singleLine) {
    expect(probe.lines.length, `${tag}: the message stays on one line where it fits`).toBe(1);
    expect(probe.chip.height, `${tag}: single-line chip height`).toBeLessThan(44);
  }
}

async function assertAnnounceCentered(page: Page, tag: string): Promise<void> {
  const probe = await probeChip(page);
  expect(probe.mode, `${tag}: the announce is not a combo chip`).not.toBe('combo');
  expect(probe.text.length, `${tag}: the announce copy is present`).toBeGreaterThan(0);
  expect(probe.chip.x, `${tag}: the announce spans the arena`).toBeLessThanOrEqual(probe.shell.x + 2);
  expect(probe.chip.width, `${tag}: the announce keeps the arena width`).toBeGreaterThanOrEqual(probe.shell.width - 4);
  expect(probe.fontSize, `${tag}: the announce keeps its large type`).toBeGreaterThanOrEqual(18);
}

async function assertKoCentered(page: Page, tag: string): Promise<void> {
  const probe = await page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('.game-fight .arena-shell')!;
    const ko = document.querySelector<HTMLElement>('#ko-callout')!;
    const rect = (r: DOMRect) => ({ x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, right: r.right, bottom: r.bottom });
    return { shell: rect(shell.getBoundingClientRect()), ko: rect(ko.getBoundingClientRect()), text: ko.textContent ?? '', hidden: ko.hidden };
  });
  expect(probe.hidden, `${tag}: the K.O. callout is on`).toBe(false);
  expect(probe.text, `${tag}: the K.O. stamp copy`).toBe('K.O.');
  const center = probe.shell.x + probe.shell.width / 2;
  expect(Math.abs(probe.ko.x + probe.ko.width / 2 - center), `${tag}: K.O. stays horizontally centered`).toBeLessThan(2);
  expect(probe.ko.x, `${tag}: K.O. left edge`).toBeGreaterThanOrEqual(probe.shell.x - .5);
  expect(probe.ko.right, `${tag}: K.O. right edge`).toBeLessThanOrEqual(probe.shell.right + .5);
  expect(probe.ko.y, `${tag}: K.O. top edge`).toBeGreaterThanOrEqual(probe.shell.y - .5);
  expect(probe.ko.bottom, `${tag}: K.O. bottom edge`).toBeLessThanOrEqual(probe.shell.bottom + .5);
}

async function resize(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  // The fake clock also drives the frame after a viewport change, so the shell lays out the new size.
  await page.clock.runFor(30);
}

test('the story combo chip keeps the full message inside the narrow arena', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  await beginStoryFight(page, 'en');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // 360x540: the short story grid leaves a ~112px arena; the wrapped fallback must stay visible.
  await landCombo(page);
  await page.screenshot({ path: info.outputPath('combo-360x540-en.png') });
  await assertChipInsideArena(page, 'combo-360x540-en');

  // Resizing the live chip into the narrow stacked story layout keeps the message inside.
  await resize(page, 220, 600);
  await page.screenshot({ path: info.outputPath('combo-220x600-en.png') });
  await assertChipInsideArena(page, 'combo-220x600-en');

  // The chip is live feedback: it expires and clears the HUD.
  await page.clock.runFor(1200);
  await expect(page.locator('#callout')).toHaveText('');
  expect(await page.locator('#callout').getAttribute('data-mode')).not.toBe('combo');

  // The same bounds hold for the Russian copy.
  await beginStoryFight(page, 'ru');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await landCombo(page);
  await page.screenshot({ path: info.outputPath('combo-360x540-ru.png') });
  await assertChipInsideArena(page, 'combo-360x540-ru');
});

test('the story combo chip stays a single line where the arena fits it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  await beginStoryFight(page, 'en');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  await resize(page, 360, 800);
  await landCombo(page);
  await page.screenshot({ path: info.outputPath('combo-360x800-en.png') });
  await assertChipInsideArena(page, 'combo-360x800-en', true);

  await resize(page, 1440, 800);
  await page.screenshot({ path: info.outputPath('combo-1440x800-en.png') });
  await assertChipInsideArena(page, 'combo-1440x800-en', true);
});

test('the story countdown and K.O. keep their centered announce placement at 360x540', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  await beginStoryFight(page, 'en');
  for (let i = 0; i < 40 && await arena(page).getAttribute('data-phase') !== 'countdown'; i++) {
    await page.clock.runFor(100);
  }
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await assertAnnounceCentered(page, 'countdown-360x540-en');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // A passive player loses deterministically: the K.O. stamp stays centered in the arena.
  const phase = async (): Promise<string> => (await arena(page).getAttribute('data-phase')) ?? '';
  for (let wait = 0; wait < 400 && await phase() === 'fighting'; wait++) await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-phase', 'ending');
  for (let wait = 0; wait < 30 && (await arena(page).getAttribute('data-ending') ?? '') !== 'ko'; wait++) {
    await page.clock.runFor(50);
  }
  await expect(arena(page)).toHaveAttribute('data-ending', 'ko');
  // The stamp pops with a scale bounce; the containment read waits for it to settle.
  await page.clock.runFor(400);
  await page.screenshot({ path: info.outputPath('ko-360x540-en.png') });
  await assertKoCentered(page, 'ko-360x540-en');
});
