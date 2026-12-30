import { pinRoundSeed } from './round-seed.ts';
import { writeFile } from 'node:fs/promises';
import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { harness } from '../browser-harness.ts';
import { createFightState } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { serializeTrainingSnapshot } from '../src/fight/snapshot.ts';

/**
 * #1007: the Story pause guide lists the controlled fighter's granted moves
 * and the live input presentation. Officer and Slider keep their specialist
 * rows on the standalone fight host.
 */
const origin = harness.previewBase;
const duration = (id: string) => scenes.find((scene) => scene.id === id)!.duration;
const arena = (page: Page) => page.locator('#arena');
const card = (page: Page) => page.locator('#guide-card');

async function openStoryFight(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto('./');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 20000 });
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

async function openGuide(page: Page): Promise<void> {
  await arena(page).focus();
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(card(page)).toBeVisible();
}

async function closeGuide(page: Page): Promise<void> {
  await page.locator('#guide-back').click();
  await expect(card(page)).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
}

async function openStandFight(page: Page, p1: string, training = false, installClock = true): Promise<void> {
  if (installClock) await page.clock.install({ time: new Date('2026-12-20T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await page.locator('#lineup-p1').selectOption(p1);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
  if (installClock) await page.clock.pauseAt(new Date('2026-12-20T10:00:00Z'));
  if (training) await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', p1);
  if (training) await expect(arena(page)).toHaveAttribute('data-training', 'true');
  await page.locator('.arena-shell').focus();
}

async function walkTo(page: Page, gap: number): Promise<void> {
  const num = async (key: string) => Number(await arena(page).getAttribute(`data-${key}`));
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 60 && Math.abs(await num('worker-x') - await num('player-x')) > gap; i++) {
    await page.clock.runFor(80);
  }
  await page.keyboard.up('KeyD');
}

/** Officer has no dash or jump, so a left-facing stand moment is restored through training import. */
async function officerLeftFacingMoment(path: string): Promise<void> {
  const match = { p1: 'officer' as const, p2: 'worker' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const fight = createFightState('street', true, match);
  new FightSession('street', true, fight, undefined, match);
  fight.phase = 'fighting';
  fight.training.dummy = 'idle';
  fight.player.x = 980;
  fight.worker.x = 700;
  fight.player.facing = -1;
  fight.worker.facing = 1;
  await writeFile(path, serializeTrainingSnapshot(fight, { speed: 1, hitboxes: false }));
}

async function tabLabelsFit(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll<HTMLElement>('#guide-groups .guide-tab'));
    return tabs.map(tab => {
      const label = tab.querySelector('span') ?? tab;
      return {
        group: tab.dataset.group ?? '',
        text: label.textContent ?? '',
        clipped: label.scrollWidth - label.clientWidth,
        tabClipped: tab.scrollWidth - tab.clientWidth,
      };
    });
  });
  expect(overflow.length).toBeGreaterThan(0);
  for (const tab of overflow) {
    expect(tab.clipped, `${tab.group} label "${tab.text}" stays whole`).toBeLessThanOrEqual(1);
    expect(tab.tabClipped, `${tab.group} tab stays whole`).toBeLessThanOrEqual(1);
  }
}

test('the Story Boxer guide lists Boxer moves and Up+Heavy starts Overhand', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard Story route');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openStoryFight(page);
  await openGuide(page);

  await expect(card(page)).toHaveAttribute('data-character', 'boxer');
  await expect(page.locator('#guide-card h2')).toHaveText('ПРИЁМЫ БОКСЁРА');
  await expect(page.locator('#guide-groups .guide-tab[data-group="shot"]')).toHaveCount(0);
  await expect(page.locator('#guide-groups .guide-tab[data-group="dog"]')).toHaveCount(0);
  await expect(page.locator('#guide-list')).not.toContainText('Вызов овчарки');
  await expect(page.locator('#guide-list')).not.toContainText('Выстрел');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const overhand = page.locator('#guide-list .guide-item[data-id="overhand"]');
  await expect(overhand).toBeVisible();
  await expect(overhand.locator('.guide-item-command')).toContainText('↑');
  await expect(overhand.locator('.guide-item-command')).toContainText('K');
  await overhand.click();
  await expect(card(page)).toHaveAttribute('data-entry', 'overhand');
  await expect(page.locator('#guide-preview')).toHaveAttribute('data-preview', 'live', { timeout: 20_000 });
  await tabLabelsFit(page);
  await page.screenshot({ path: info.outputPath('story-boxer-guide-1366x768.png') });

  await closeGuide(page);
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  await page.keyboard.down('KeyW');
  await page.keyboard.press('KeyK');
  await page.keyboard.up('KeyW');
  await page.clock.runFor(80);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'overhand');
  expect(errors).toEqual([]);
});

test('the Story guide category labels fit at 1024×600 and 1366×768', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop category widths');
  test.setTimeout(180_000);
  await openStoryFight(page);
  await openGuide(page);
  for (const size of [{ width: 1366, height: 768 }, { width: 1024, height: 600 }] as const) {
    await page.setViewportSize(size);
    await expect(card(page)).toBeVisible();
    await tabLabelsFit(page);
    await expect(page.locator('#guide-back')).toBeVisible();
    await page.screenshot({ path: info.outputPath(`story-boxer-guide-${size.width}x${size.height}.png`) });
  }
});

test('an Officer seat keeps shot, dog, bindings, facing and a live preview', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Officer stand route');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openStandFight(page, 'officer');
  await openGuide(page);
  await expect(card(page)).toHaveAttribute('data-character', 'officer');
  await expect(page.locator('#guide-groups .guide-tab[data-group="shot"]')).toBeVisible();
  await expect(page.locator('#guide-groups .guide-tab[data-group="dog"]')).toBeVisible();
  await expect(page.locator('#guide-list .guide-item[data-id="jab"]')).toHaveCount(0);
  await page.locator('#guide-groups .guide-tab[data-group="shot"]').click();
  const shot = page.locator('#guide-list .guide-item[data-id="shot"]');
  await expect(shot).toContainText('Выстрел участкового');
  await expect(shot.locator('.guide-item-command')).toContainText('←');
  await expect(shot.locator('.guide-item-command')).toContainText('J');
  await shot.click();
  await expect(page.locator('#guide-preview')).toHaveAttribute('data-preview', 'live', { timeout: 20_000 });
  await page.locator('#guide-groups .guide-tab[data-group="dog"]').click();
  await expect(page.locator('#guide-list .guide-item[data-id="dogSummon"]')).toContainText('↑ + K');
  await tabLabelsFit(page);
  await page.screenshot({ path: info.outputPath('officer-guide-1366x768.png') });

  await closeGuide(page);
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // Training extras cover the sheet exit, so the facing check restarts in training
  // and closes the guide with Escape.
  await openStandFight(page, 'officer', true, false);
  const moment = info.outputPath('officer-facing-left.json');
  await officerLeftFacingMoment(moment);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#training-import').click();
  await (await chooser).setFiles(moment);
  await expect(page.locator('#training-status')).toContainText('Момент восстановлен');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '-1');
  await arena(page).focus();
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(card(page)).toBeVisible();
  await expect(card(page)).toHaveAttribute('data-facing', '-1');
  await page.locator('#guide-groups .guide-tab[data-group="shot"]').click();
  await expect(page.locator('#guide-list .guide-item[data-id="shot"] .guide-item-command')).toContainText('→');
  await page.keyboard.press('Escape');
  await expect(card(page)).toBeHidden();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  expect(errors).toEqual([]);
});

test('a Slider seat keeps Slider specialist rows and a live preview', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Slider stand route');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await pinRoundSeed(page);
  await openStandFight(page, 'slider');
  await openGuide(page);
  await expect(card(page)).toHaveAttribute('data-character', 'slider');
  await expect(page.locator('#guide-groups .guide-tab[data-group="shot"]')).toHaveCount(0);
  await expect(page.locator('#guide-groups .guide-tab[data-group="dog"]')).toHaveCount(0);
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const jab = page.locator('#guide-list .guide-item[data-id="sliderJabLeft"]');
  await expect(jab).toBeVisible();
  await expect(jab.locator('.guide-item-command')).toContainText('J');
  await jab.click();
  await expect(page.locator('#guide-preview')).toHaveAttribute('data-preview', 'live', { timeout: 20_000 });
  await expect(page.locator('#guide-list .guide-item[data-id="jab"]')).toHaveCount(0);
  await expect(page.locator('#guide-list')).not.toContainText('Вызов овчарки');
  const scream = page.locator('#guide-list .guide-item[data-id="sliderScream"] .guide-item-command');
  await expect(scream).toContainText('←');
  await tabLabelsFit(page);
  await page.screenshot({ path: info.outputPath('slider-guide-1366x768.png') });

  await closeGuide(page);
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  await walkTo(page, 240);
  await page.keyboard.down('KeyA');
  await page.clock.runFor(60);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyD');
  await page.clock.runFor(60);
  await page.keyboard.press('KeyN');
  await page.clock.runFor(40);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'sliderKneeSlide');
  await page.keyboard.up('KeyD');
  for (let i = 0; i < 300 && (await arena(page).getAttribute('data-player-action')) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-facing', '-1', { timeout: 10_000 });
  await openGuide(page);
  await expect(card(page)).toHaveAttribute('data-facing', '-1');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  await expect(page.locator('#guide-list .guide-item[data-id="sliderScream"] .guide-item-command')).toContainText('→');
  expect(errors).toEqual([]);
});
