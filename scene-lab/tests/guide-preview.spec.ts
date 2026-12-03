import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';

/**
 * Preview-slot contract of the pause guide (#157): the canvas shows the whole
 * move, the transport is a reserved row under it (where the approved compact
 * layout keeps a transport), and the copy never runs under the footer. The crop
 * math itself is covered by tests/guide.test.ts; here the real buttons, scroll
 * and resize are used.
 */

const duration = (id: string) => scenes.find(scene => scene.id === id)!.duration;
const isMobile = () => test.info().project.name === 'mobile';
const arena = (page: Page) => page.locator('#arena');

/** Touch tap on the mobile project, pointer click elsewhere; both scroll the target into view. */
async function activate(page: Page, selector: string): Promise<void> {
  if (isMobile()) await page.locator(selector).tap();
  else await page.locator(selector).click();
}

async function startStandalone(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20000 });
  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
}

/** Root game → intro skip → both story scenes → the real Worker fight. */
async function startGameFight(page: Page): Promise<void> {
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
  await arena(page).focus();
}

async function choose(page: Page, group: string, id: string): Promise<void> {
  await page.locator('#guide-groups').getByRole('button', { name: group, exact: true }).click();
  await page.locator(`#guide-list .guide-item[data-id="${id}"]`).click();
  await expect(page.locator('#guide-card')).toHaveAttribute('data-entry', id);
}

interface Box { x: number; y: number; right: number; bottom: number; width: number; height: number }

interface Geometry {
  viewport: { width: number; height: number };
  card: Box; detail: Box; stage: Box; preview: Box; controls: Box; back: Box; name: Box; risk: Box; foot: Box;
  scroll: { top: number; clientHeight: number; scrollHeight: number };
  backing: { width: number; height: number };
  controlsVisible: boolean;
  step: number;
}

async function geometry(page: Page): Promise<Geometry> {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`missing ${selector}`);
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    const detail = document.querySelector('.guide-detail') as HTMLElement;
    const canvas = document.querySelector('#guide-preview') as HTMLCanvasElement;
    const play = document.querySelector('#guide-play') as HTMLElement;
    return {
      viewport: { width: innerWidth, height: innerHeight },
      card: box('#guide-card'), detail: box('.guide-detail'), stage: box('.guide-stage'), preview: box('#guide-preview'),
      controls: box('#guide-controls'), back: box('#guide-back'), name: box('#guide-name'),
      risk: box('#guide-risk'), foot: box('.guide-foot'),
      scroll: { top: detail.scrollTop, clientHeight: detail.clientHeight, scrollHeight: detail.scrollHeight },
      backing: { width: canvas.width, height: canvas.height },
      controlsVisible: play.getClientRects().length > 0,
      step: Number(canvas.dataset.step ?? 0),
    };
  });
}

/** The canvas is whole, never cut by the sheet, and its transport is a reserved row under it. */
function expectWholePreview(spot: Geometry, compact: boolean): void {
  expect(spot.preview.width).toBeGreaterThan(0);
  expect(spot.preview.height).toBeGreaterThan(0);
  expect(spot.preview.width / spot.preview.height).toBeCloseTo(16 / 9, 2);
  expect(spot.backing).toEqual({ width: 1280, height: 720 });
  expect(spot.preview.y).toBeGreaterThanOrEqual(spot.card.y - 0.5);
  expect(spot.preview.bottom).toBeLessThanOrEqual(spot.card.bottom + 0.5);
  expect(spot.preview.y).toBeGreaterThanOrEqual(0);
  expect(spot.preview.bottom).toBeLessThanOrEqual(spot.viewport.height + 0.5);
  if (compact) {
    // The compact detail pane is the available area: neither the canvas nor a
    // visible transport may be clipped by its own scroll container.
    expect(spot.preview.y).toBeGreaterThanOrEqual(spot.detail.y - 0.5);
    if (spot.controlsVisible) {
      expect(spot.controls.y).toBeGreaterThanOrEqual(spot.preview.bottom - 0.5);
      expect(spot.controls.bottom).toBeLessThanOrEqual(spot.detail.bottom + 0.5);
      expect(spot.controls.height).toBeGreaterThanOrEqual(44);
    } else {
      expect(spot.preview.bottom).toBeLessThanOrEqual(spot.detail.bottom + 0.5);
    }
  } else {
    expect(spot.controlsVisible).toBe(true);
    expect(spot.controls.y).toBeGreaterThanOrEqual(spot.preview.bottom - 0.5);
    expect(spot.controls.bottom).toBeLessThanOrEqual(spot.card.bottom + 0.5);
    expect(spot.controls.height).toBeGreaterThanOrEqual(44);
  }
  // The fixed/static exit never covers a preview button.
  expect(spot.back.y).toBeGreaterThanOrEqual(spot.controls.bottom - 0.5);
  if (!compact) {
    // The copy never runs under the footer; the compact pane scrolls instead.
    expect(spot.risk.bottom).toBeLessThanOrEqual(spot.foot.y + 0.5);
  }
}

test('the wide spread keeps the whole preview and its controls above the copy', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop spread geometry');
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await startStandalone(page);
  await choose(page, 'Ноги', 'heelSlide');
  // The preview starts by itself; the host frame loop advances its scene.
  await page.clock.runFor(300);
  const first = (await geometry(page)).step;
  await page.clock.runFor(300);
  expect((await geometry(page)).step).toBeGreaterThan(first);
  expectWholePreview(await geometry(page), false);

  // Real stop and step buttons keep the same geometry.
  await activate(page, '#guide-play');
  await expect(page.locator('#guide-play')).toHaveAttribute('aria-pressed', 'false');
  const paused = (await geometry(page)).step;
  await activate(page, '#guide-next');
  expect((await geometry(page)).step).toBeGreaterThan(paused);
  expectWholePreview(await geometry(page), false);

  // English copy is shorter; the measured budget must still clear the footer.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#fight-lang-en').click();
  await page.locator('#pause-guide').click();
  await choose(page, 'Kicks', 'heelSlide');
  await page.clock.runFor(200);
  expectWholePreview(await geometry(page), false);

  // Bigger spread, narrower desktop window and back keep the same contract.
  for (const [width, height] of [[1920, 1080], [1280, 800], [1366, 768]] as const) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(100);
    expectWholePreview(await geometry(page), false);
  }

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
});

test('the compact sheet keeps the preview whole across portrait, tablet and rotation', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await startStandalone(page);
  await choose(page, 'Ноги', 'heelSlide');
  // A real tap starts/stops the loop; the whole block stays visible.
  await activate(page, '#guide-play');
  await page.clock.runFor(150);
  expectWholePreview(await geometry(page), true);
  await activate(page, '#guide-play');
  expectWholePreview(await geometry(page), true);
  await activate(page, '#guide-next');
  expectWholePreview(await geometry(page), true);

  // Portrait, the smallest phone, a tablet and the low landscape (the approved
  // compact layout hides the looping transport there; the canvas stays whole).
  for (const [width, height] of [[320, 568], [768, 1024], [844, 390], [683, 384], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(100);
    if (await page.locator('#guide-play').isVisible()) {
      await activate(page, '#guide-play');
      await page.clock.runFor(100);
    }
    expectWholePreview(await geometry(page), true);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
});

test('reduced motion keeps the manual transport under the whole canvas in low landscape', async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 844, height: 390 });
  await startStandalone(page);
  await choose(page, 'Ноги', 'heelSlide');
  // The transport is the only way to watch; stepping must not hide the canvas.
  await activate(page, '#guide-next');
  expectWholePreview(await geometry(page), true);
  await activate(page, '#guide-prev');
  expectWholePreview(await geometry(page), true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
});

test('the embedded game guide keeps the same whole preview in both hosts', async ({ page }, info) => {
  test.setTimeout(240_000);
  const mobile = info.project.name === 'mobile';
  await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1366, height: 768 });
  await startGameFight(page);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await choose(page, 'Ноги', 'heelSlide');
  if (mobile) await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(100);
  if (await page.locator('#guide-play').isVisible()) await activate(page, '#guide-play');
  await page.clock.runFor(200);
  expectWholePreview(await geometry(page), mobile);
  await expect(page.locator('#guide-preview')).toHaveAttribute('data-preview', 'live');

  if (await page.locator('#guide-play').isVisible()) {
    await activate(page, '#guide-play');
    if (await page.locator('#guide-play').getAttribute('aria-pressed') === 'true') await activate(page, '#guide-play');
    await expect(page.locator('#guide-play')).toHaveAttribute('aria-pressed', 'false');
    const paused = (await geometry(page)).step;
    await activate(page, '#guide-prev');
    expect((await geometry(page)).step).toBeLessThan(paused);
  } else {
    // Low landscape loops without a transport; the manual path stays in the pane.
    await page.locator('.guide-detail').evaluate(element => { element.scrollTop = 0; });
    await expect(page.locator('.guide-stage')).toBeVisible();
  }
  expectWholePreview(await geometry(page), mobile);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
});
