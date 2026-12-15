import { expect, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Real-input versus drives for the K.O. callout acceptance (#314), shared by
 * the browser spec and the docs capture spec. The fake clock advances the
 * simulation; every keystroke is a real keyboard event.
 */
export const origin = harness.previewBase;

export interface Box { left: number; right: number; top: number; bottom: number; width: number; height: number }
export interface Reading { shell: Box; ko: Box; text: string | null }

const settings = (locale: 'ru' | 'en'): string => JSON.stringify({
  version: 1, locale, soundEnabled: false, dev: { showHitboxes: false },
});

export async function openVersus(page: Page, locale: 'ru' | 'en'): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings(locale));
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=${locale}`);
  // install() keeps the fake clock flowing at wall speed; pause it on the same
  // menu the solo specs freeze so only runFor advances the round and slow CI
  // latency cannot spend the ending. The versus host is created later, so the
  // jump cannot fire its load timeout.
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown');
  await page.clock.runFor(3600);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** A no-input round runs into the round clock; the time-up message uses the same callout. */
export async function driveToTimeUp(page: Page): Promise<void> {
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  // 250 ms steps: after the flip into ending the loop may spend one step of
  // ending time, and the fall stage lasts only 700 ms — stay well inside it.
  for (let i = 0; i < 600 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(250);
  await expect(arena).toHaveAttribute('data-phase', 'ending');
  for (let i = 0; i < 40 && (await arena.getAttribute('data-ending')) === 'fall'; i++) await page.clock.runFor(50);
  await expect(arena).toHaveAttribute('data-ending', 'ko');
}

/** The reported route: real keyboard bursts walk P1 in and jab until the knockout. */
export async function driveToKnockout(page: Page): Promise<void> {
  const arena = page.locator('#arena');
  const calloutShown = () => page.evaluate(() => document.getElementById('ko-callout')?.hidden === false);
  for (let burst = 0; burst < 120 && !(await calloutShown()); burst += 1) {
    if ((await arena.getAttribute('data-phase')) !== 'fighting') { await page.clock.runFor(200); continue; }
    await page.keyboard.down('KeyD');
    await page.clock.runFor(600);
    await page.keyboard.up('KeyD');
    for (let jab = 0; jab < 8 && !(await calloutShown()); jab += 1) {
      await page.keyboard.down('KeyJ');
      await page.clock.runFor(70);
      await page.keyboard.up('KeyJ');
      await page.clock.runFor(120);
    }
  }
  await expect(arena).toHaveAttribute('data-ending', 'ko');
  await expect(page.locator('#ko-callout')).toBeVisible();
  await expect(page.locator('#ko-callout')).toHaveText('K.O.');
}

export async function measureCallout(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const shell = document.querySelector('.arena-shell')!.getBoundingClientRect();
    const ko = document.getElementById('ko-callout')!;
    const box = ko.getBoundingClientRect();
    return {
      shell: { left: shell.left, right: shell.right, top: shell.top, bottom: shell.bottom, width: shell.width, height: shell.height },
      ko: { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height },
      text: ko.textContent,
    };
  });
}

export function expectCenteredOnArena(ko: Box, shell: Box, label: string): void {
  // Centering is exact DOM math on both axes of the visible arena box (#314 x, #353 y).
  expect(Math.abs(ko.left + ko.width / 2 - (shell.left + shell.width / 2)), label)
    .toBeLessThanOrEqual(Math.max(1, shell.width * .01));
  expect(Math.abs(ko.top + ko.height / 2 - (shell.top + shell.height / 2)), label)
    .toBeLessThanOrEqual(Math.max(1, shell.height * .01));
  expect(ko.height, label).toBeGreaterThan(0);
  // Clip: the whole message stays inside the visible arena on every side.
  expect(ko.left, label).toBeGreaterThanOrEqual(shell.left - 1);
  expect(ko.right, label).toBeLessThanOrEqual(shell.right + 1);
  expect(ko.top, label).toBeGreaterThanOrEqual(shell.top - 1);
  expect(ko.bottom, label).toBeLessThanOrEqual(shell.bottom + 1);
}

export async function waitFade(page: Page): Promise<void> {
  for (let i = 0; i < 40 && (await page.locator('#arena').getAttribute('data-ending')) === 'ko'; i++) await page.clock.runFor(50);
  await expect(page.locator('#arena')).toHaveAttribute('data-ending', 'fade');
}

/**
 * Waits for the match reducer to launch the given round (#315): `data-launch`
 * sits on the fight host, not the canvas.
 */
export async function waitNextLaunch(page: Page, launch: string): Promise<void> {
  const arena = page.locator('#arena');
  const host = page.locator('.versus-fight');
  for (let i = 0; i < 200 && (await host.getAttribute('data-launch')) !== launch; i++) await page.clock.runFor(50);
  await expect(host).toHaveAttribute('data-launch', launch);
  await expect(arena).toHaveAttribute('data-phase', 'countdown');
}

export async function waitFighting(page: Page): Promise<void> {
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'fighting'; i++) await page.clock.runFor(100);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
}

/** Every message variant renders through the same centered element; measure them on a live ending. */
export async function variantReadings(page: Page): Promise<Array<{ text: string; deltaX: number; deltaY: number; clipped: boolean }>> {
  return page.evaluate(() => {
    const ko = document.getElementById('ko-callout')!;
    const shell = document.querySelector('.arena-shell')!.getBoundingClientRect();
    const centerX = shell.left + shell.width / 2;
    const centerY = shell.top + shell.height / 2;
    const original = ko.textContent;
    const rows: Array<{ text: string; deltaX: number; deltaY: number; clipped: boolean }> = [];
    for (const text of ['K.O.', 'DOUBLE K.O.', 'ВРЕМЯ!']) {
      ko.textContent = text;
      const box = ko.getBoundingClientRect();
      rows.push({
        text,
        deltaX: box.left + box.width / 2 - centerX,
        deltaY: box.top + box.height / 2 - centerY,
        clipped: box.left < shell.left - 1 || box.right > shell.right + 1 || box.top < shell.top - 1 || box.bottom > shell.bottom + 1,
      });
    }
    ko.textContent = original;
    return rows;
  });
}
