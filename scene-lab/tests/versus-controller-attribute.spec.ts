import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { setupProblems, type LaunchedLineup } from './dash-setup.ts';
import { waitFighting, waitNextLaunch } from './versus-ko-drive.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The P2 controller diagnostic (#646): the versus host publishes the
 * authoritative controller of seat p2 on `.versus-fight`, and a stable round
 * must not rewrite it. The CPU match reads `ai`, the two-human match `human`,
 * and both keep the attribute unchanged across at least 30 rendered fighting
 * frames. The same attribute is what the #481 dash capture validates its
 * launched lineup against.
 */
const origin = harness.previewBase;

interface ControllerSample {
  /** Attribute records the observer saw while the round fought. */
  mutations: number;
  /** Animation frames the sample spanned. */
  frames: number;
  controller: string;
}

/** Installs a MutationObserver, then waits for `frames` animation frames of the live fight. */
async function sampleController(page: Page, frames: number): Promise<ControllerSample> {
  const sampling = page.evaluate(wanted => new Promise<ControllerSample>(resolve => {
    const host = document.querySelector<HTMLElement>('.versus-fight');
    if (!host) {
      resolve({ mutations: -1, frames: 0, controller: '' });
      return;
    }
    let mutations = 0;
    const observer = new MutationObserver(records => {
      mutations += records.filter(record => record.attributeName === 'data-p2-controller').length;
    });
    observer.observe(host, { attributes: true, attributeFilter: ['data-p2-controller'] });
    let seen = 0;
    const tick = (): void => {
      seen += 1;
      if (seen < wanted) {
        requestAnimationFrame(tick);
        return;
      }
      observer.disconnect();
      resolve({ mutations, frames: seen, controller: host.dataset.p2Controller ?? '' });
    };
    requestAnimationFrame(tick);
  }), frames);
  // The fake clock drives requestAnimationFrame; 20 ms per requested frame
  // keeps the observer running past the 30th render of the round.
  await page.clock.runFor(frames * 20);
  return sampling;
}

/** Opens Versus from the main menu with the fake clock frozen on the select board. */
async function openSelect(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
  })));
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-12T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
}

async function toFighting(page: Page): Promise<void> {
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await expect(arena).toHaveAttribute('data-phase', 'countdown');
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** Picks Boxer for seat p1 and the Worker CPU opponent, then starts the match. */
async function launchCpu(page: Page): Promise<void> {
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await page.locator('#versus-card-worker').click();
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  await toFighting(page);
}

/** Picks two human seats, Boxer against the Worker, then starts the match. */
async function launchTwoHuman(page: Page): Promise<void> {
  await page.locator('#versus-mode-two').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'two');
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  await toFighting(page);
}

/** Runs the idle round out; the CPU seat is expected to score both rounds. */
async function spendFighting(page: Page): Promise<void> {
  const arena = page.locator('#arena');
  for (let i = 0; i < 900 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(250);
}

async function toResult(page: Page): Promise<void> {
  const host = page.locator('.versus-fight');
  for (let i = 0; i < 500 && (await host.getAttribute('data-versus-phase')) !== 'result'; i++) await page.clock.runFor(250);
  await expect(host).toHaveAttribute('data-versus-phase', 'result');
  await expect(page.locator('#versus-result')).toBeVisible();
}

/** The launched lineup exactly as the #481 dash capture reads it from the live host. */
async function launchedLineup(page: Page): Promise<LaunchedLineup> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLElement>('#arena');
    const host = document.querySelector<HTMLElement>('.versus-fight');
    return {
      p1: canvas?.dataset.playerCharacter ?? '',
      p2: canvas?.dataset.workerCharacter ?? '',
      p2Controller: host?.dataset.p2Controller ?? '',
    };
  });
}

async function expectStableController(page: Page, controller: 'ai' | 'human'): Promise<void> {
  const fight = page.locator('.versus-fight');
  await expect(fight).toHaveAttribute('data-p2-controller', controller);
  const sample = await sampleController(page, 30);
  expect(sample.frames, 'the sample spans at least 30 rendered frames').toBeGreaterThanOrEqual(30);
  expect(sample.controller, 'the controller stays published through the sample').toBe(controller);
  expect(sample.mutations, 'a stable round rewrites the controller attribute zero times').toBe(0);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
}

test('the versus controller diagnostic is published once per match and never per frame', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the versus host is driven on the desktop viewport');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 670 });

  // The CPU match: the host announces `ai` for seat p2 and never rewrites it.
  await openSelect(page);
  await launchCpu(page);
  await expectStableController(page, 'ai');

  // The dash capture validates its launched lineup through this attribute.
  const launched = await launchedLineup(page);
  expect(setupProblems(launched, { p1: 'boxer', p2: 'worker', p2Controller: 'ai' })).toEqual([]);

  // The result board's reselect opens the mode choice again; the next visit is
  // two human seats, and the same diagnostic now announces `human`.
  await spendFighting(page);
  await waitNextLaunch(page, '2');
  await waitFighting(page);
  await toResult(page);
  await page.locator('#versus-reselect').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await launchTwoHuman(page);
  await expectStableController(page, 'human');
  const reselected = await launchedLineup(page);
  expect(reselected.p2Controller, 'the reselected mode keeps the diagnostic readable').toBe('human');
  expect(setupProblems(reselected, { p1: 'boxer', p2: 'worker', p2Controller: 'human' })).toEqual([]);
  expect(errors, 'no page error on the whole route').toEqual([]);
});
