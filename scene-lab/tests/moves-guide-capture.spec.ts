import { skipIntro } from './cutscene-input.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';

/**
 * Reproducible captures for the MOVES-B reference acceptance. The spec is
 * gated so it never runs as part of the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_MOVES_GUIDE=1 npx playwright test tests/moves-guide-capture.spec.ts --project=desktop
 *
 * `CAPTURE_OUT` picks the output folder (default: test-results/moves-guide-capture).
 * `CAPTURE_PREFIX` names the frames (`after` by default, `before` for the
 * untouched main). Every file is a viewport PNG at deviceScaleFactor 1 plus a
 * metrics.json with DOM rects and computed fonts. Comparison sheets and crops
 * are assembled from the raw frames; this spec never alters them.
 */

const enabled = process.env.CAPTURE_MOVES_GUIDE === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'moves-guide-capture'));
const prefix = process.env.CAPTURE_PREFIX ?? 'after';
const duration = (id: string) => scenes.find((scene) => scene.id === id)!.duration;
let clockInstalled = false;

test.skip(!enabled, 'set CAPTURE_MOVES_GUIDE=1 to write the pause-guide captures');

async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const images = Array.from(document.querySelectorAll('img'));
    await Promise.all(images.map((image) => {
      if (image.complete) return Promise.resolve();
      return new Promise<void>((resolve) => {
        image.addEventListener('load', () => resolve(), { once: true });
        image.addEventListener('error', () => resolve(), { once: true });
      });
    }));
  });
  await page.waitForTimeout(100);
}

/** Root game → intro skip → story → Worker fight → pause → moves. */
async function openGuide(page: Page, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  if (!clockInstalled) {
    await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
    clockInstalled = true;
  }
  await page.goto('./');
  // Language comes from the same Settings snapshot; the old quick panel is gone.
  await page.evaluate((next) => {
    const fallback = { version: 1, locale: next, soundEnabled: true, dev: { showHitboxes: false, combatCameraEnabled: true } };
    let current = fallback;
    try {
      const stored = JSON.parse(localStorage.getItem('mu-boxer.settings') ?? 'null');
      if (stored && typeof stored === 'object') current = { ...fallback, ...stored, locale: next };
    } catch { /* Corrupt snapshot falls back to defaults. */ }
    localStorage.setItem('mu-boxer.settings', JSON.stringify(current));
  }, locale);
  await page.reload();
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
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true', { timeout: 20000 });
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
}

async function select(page: Page, group: string, id: string): Promise<void> {
  await page.locator(`#guide-groups .guide-tab[data-group="${group}"]`).click();
  await page.locator(`#guide-list .guide-item[data-id="${id}"]`).click();
  await expect(page.locator('#guide-card')).toHaveAttribute('data-entry', id);
}

async function selectRam(page: Page): Promise<void> {
  await select(page, 'punches', 'ram');
}

/** Standalone fight page up to a live round. */
async function openStandaloneFight(page: Page, training = false): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20000 });
  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  if (training) await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** Standalone fight page, same pause guide, for the second host. */
async function openStandaloneGuide(page: Page, training = false): Promise<void> {
  await openStandaloneFight(page, training);
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
}

async function measure(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    const box = (element: Element | null) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        x: Math.round(rect.x * 10) / 10,
        y: Math.round(rect.y * 10) / 10,
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
      };
    };
    const normalized = (element: Element | null) => {
      const rect = element?.getBoundingClientRect();
      if (!rect) return null;
      const viewport = { width: innerWidth, height: innerHeight };
      return {
        x: Math.round((rect.x / viewport.width) * 1000) / 1000,
        y: Math.round((rect.y / viewport.height) * 1000) / 1000,
        width: Math.round((rect.width / viewport.width) * 1000) / 1000,
        height: Math.round((rect.height / viewport.height) * 1000) / 1000,
      };
    };
    const font = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const computed = getComputedStyle(element);
      return {
        fontFamily: computed.fontFamily,
        fontStyle: computed.fontStyle,
        fontWeight: computed.fontWeight,
        fontSize: computed.fontSize,
        lineHeight: computed.lineHeight,
        letterSpacing: computed.letterSpacing,
        color: computed.color,
        backgroundColor: computed.backgroundColor,
      };
    };
    const card = document.querySelector('#guide-card');
    const list = document.querySelector('#guide-list');
    const preview = document.querySelector('.guide-stage');
    const row = document.querySelector('#guide-list .guide-item');
    const keycap = document.querySelector('#guide-list .guide-key');
    return {
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      locale: document.documentElement.lang,
      entry: card instanceof HTMLElement ? card.dataset.entry : null,
      group: card instanceof HTMLElement ? card.dataset.group : null,
      device: card instanceof HTMLElement ? card.dataset.device : null,
      facing: card instanceof HTMLElement ? card.dataset.facing : null,
      scroll: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight },
      card: box(card),
      cardNormalized: normalized(card),
      table: box(list),
      tableNormalized: normalized(list),
      preview: box(preview),
      previewNormalized: normalized(preview),
      row: box(row),
      keycap: box(keycap),
      foot: box(document.querySelector('.guide-foot')),
      leftPage: box(document.querySelector('.guide-page-left')),
      rightPage: box(document.querySelector('.guide-page-right')),
      cardGrid: card instanceof HTMLElement ? getComputedStyle(card).gridTemplateRows : null,
      cardDisplay: card instanceof HTMLElement ? getComputedStyle(card).display : null,
      fonts: {
        title: font('#guide-card h2'),
        tab: font('#guide-groups .guide-tab'),
        device: font('#guide-device'),
        rowName: font('#guide-list .guide-item-name'),
        keycap: font('#guide-list .guide-key'),
        previewLabel: font('.guide-stage-label'),
        name: font('#guide-name'),
        command: font('#guide-command'),
        use: font('#guide-use'),
        risk: font('#guide-risk'),
        nav: font('.guide-nav'),
        operators: font('.guide-operators'),
        legend: font('#guide-legend'),
        back: font('#guide-back'),
      },
      loadedFonts: Array.from(document.fonts)
        .filter((fontFace) => fontFace.status === 'loaded')
        .map((fontFace) => `${fontFace.family} ${fontFace.weight} ${fontFace.style}`),
      step: document.querySelector('#guide-preview')?.getAttribute('data-step'),
      rowCount: document.querySelectorAll('#guide-list .guide-item').length,
      groupCount: document.querySelectorAll('#guide-groups .guide-tab').length,
    };
  });
}

async function capture(page: Page, name: string, metrics: Record<string, unknown>[]): Promise<void> {
  await settle(page);
  await page.screenshot({ path: path.join(outDir, `${prefix}-${name}.png`) });
  metrics.push({ name: `${prefix}-${name}`, url: page.url(), ...await measure(page) });
}

test('capture the pause guide at the acceptance sizes', async ({ page }) => {
  test.setTimeout(240_000);
  mkdirSync(outDir, { recursive: true });
  const metrics: Record<string, unknown>[] = [];

  await page.setViewportSize({ width: 1672, height: 941 });
  await openGuide(page);
  await selectRam(page);
  await capture(page, '1672x941-ru-ram', metrics);

  await select(page, 'punches', 'jab');
  await capture(page, '1672x941-ru-first', metrics);

  await select(page, 'kicks', 'crouchSweep');
  await capture(page, '1672x941-ru-kicks', metrics);

  // Both extreme rows of the punches table, then the top row again.
  await select(page, 'punches', 'counter');
  await capture(page, '1672x941-ru-last', metrics);
  await selectRam(page);

  // Language is a Settings choice now, so reopen the guide from an English run.
  await openGuide(page, 'en');
  await select(page, 'punches', 'ram');
  await expect(page.locator('#guide-name')).toHaveText('Ram straight');
  await capture(page, '1672x941-en-ram', metrics);

  await openGuide(page, 'ru');
  await select(page, 'punches', 'ram');
  await expect(page.locator('#guide-name')).toHaveText('Таранный прямой');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await capture(page, '1920x1080-ru-ram', metrics);

  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, '390x844-ru-ram', metrics);

  await page.setViewportSize({ width: 844, height: 390 });
  await capture(page, '844x390-ru-ram', metrics);

  // Standalone host: the same full-screen spread, not only the embedded game.
  await page.setViewportSize({ width: 1672, height: 941 });
  await openStandaloneGuide(page);
  await selectRam(page);
  await capture(page, '1672x941-ru-standalone-ram', metrics);

  // A failed preview keeps the texts and the exit; no renderer is created.
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20000 });
  await page.evaluate(() => {
    const canvas = document.querySelector('#guide-preview') as HTMLCanvasElement;
    Object.defineProperty(canvas, 'getContext', { value: () => null, configurable: true });
  });
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-preview')).toHaveAttribute('data-preview', 'error');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  await page.locator('#guide-list .guide-item[data-id="ram"]').click();
  await capture(page, '1672x941-ru-broken-preview', metrics);

  writeFileSync(path.join(outDir, 'metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`);
});

test('capture the mirrored recipe after the heel-slide throw', async ({ page }) => {
  test.setTimeout(180_000);
  mkdirSync(outDir, { recursive: true });
  const metrics: Record<string, unknown>[] = [];
  await page.setViewportSize({ width: 1672, height: 941 });
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20000 });
  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
  const num = async (key: string) => Number(await page.locator('#arena').getAttribute(`data-${key}`));
  await page.keyboard.down('d');
  for (let i = 0; i < 60 && Math.abs(await num('worker-x') - await num('player-x')) > 120; i++) {
    await page.clock.runFor(80);
  }
  await page.keyboard.up('d');
  for (let i = 0; i < 40 && !await page.locator('#arena').getAttribute('data-transfer'); i++) {
    await page.keyboard.press('a');
    await page.clock.runFor(45);
    await page.keyboard.press('d');
    await page.clock.runFor(45);
    await page.keyboard.press('n');
    await page.clock.runFor(500);
  }
  await page.clock.runFor(1500);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-facing', '-1');
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toHaveAttribute('data-facing', '-1');
  await select(page, 'kicks', 'crouchSweep');
  await capture(page, '1672x941-ru-facing-left', metrics);
  writeFileSync(path.join(outDir, 'metrics-facing.json'), `${JSON.stringify(metrics, null, 2)}\n`);
});
