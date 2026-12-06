import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Reproducible before/after captures for the DEV page text cleanup (#204).
 * Gated so it never runs as part of the normal suite:
 *
 *   npm run build
 *   CAPTURE_DEV_TEXT=1 CAPTURE_PREFIX=before npx playwright test tests/dev-text-capture.spec.ts --project=desktop
 *
 * `CAPTURE_OUT` picks the output folder (default: test-results/dev-text-capture).
 * Every frame is a full viewport JPEG; `metrics-<prefix>.json` records the page
 * height, the removed static blocks and the operations still on the page.
 */

const enabled = process.env.CAPTURE_DEV_TEXT === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'dev-text-capture'));
const prefix = process.env.CAPTURE_PREFIX ?? 'after';

interface DevPage {
  id: string;
  url: string;
  ready: string;
  /** The operation that must stay reachable after the cleanup. */
  action: string;
}

const pages: DevPage[] = [
  { id: 'scenes', url: './scenes.html', ready: '#title', action: '#scene-select' },
  { id: 'animations', url: './animations.html?char=boxer&id=jab&out=hit&t=0.12', ready: '#viewer-canvas[data-loaded="true"]', action: '#viewer-char' },
  { id: 'camera-lab', url: './camera-lab.html?scenario=strikes', ready: '#baseline[data-ready="true"]', action: '#scenario' },
  { id: 'lighting-lab', url: './lighting-lab.html?scenario=jabs&light=moderate', ready: '#baseline[data-ready="true"]', action: '#scenario' },
  { id: 'getup-lab', url: './getup-lab.html?scenario=wake', ready: '#experiment[data-ready="true"]', action: '#scenario' },
  { id: 'replay', url: './replay.html', ready: '#replay-status', action: '#replay-file' },
];

const viewports = [
  { name: '320x568', width: 320, height: 568 },
  { name: '390x844', width: 390, height: 844 },
  { name: '844x390', width: 844, height: 390 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1920x1080', width: 1920, height: 1080 },
] as const;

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
  await page.waitForTimeout(250);
}

async function measure(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    const text = (selector: string): string | null => document.querySelector(selector)?.textContent?.trim() ?? null;
    const box = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height), bottom: Math.round(rect.bottom) };
    };
    return {
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      document: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight, scrollY: window.scrollY },
      title: text('h1'),
      eyebrow: text('.lead .eyebrow, .eyebrow'),
      removed: {
        notes: document.querySelector('.notes') !== null,
        footer: document.querySelector('footer') !== null,
        panelFoot: document.querySelector('.panel-foot') !== null,
        version: document.querySelector('.version') !== null,
        labAbout: document.querySelector('.lab-about') !== null,
        scenarioNote: document.querySelector('#scenario-note') !== null,
        underScreenNote: document.querySelector('.under-screen > span') !== null,
        referenceIntro: document.querySelector('#viewer-reference .viewer-reference-body > .viewer-note') !== null,
        loadParagraph: (text('#viewer-load') ?? '').length > 0 && text('#viewer-load') !== 'Загрузка рисунков…',
        replayNotes: document.querySelector('.replay-page .notes') !== null,
      },
      status: text('#status, #replay-status'),
      action: box('#scenario, #scene-select, #viewer-char, #replay-file'),
      play: box('#play, #viewer-play'),
      seek: box('#seek, #viewer-range'),
    };
  });
}

async function capture(page: Page, name: string, metrics: Record<string, unknown>[]): Promise<void> {
  await settle(page);
  await page.screenshot({ path: path.join(outDir, `${prefix}-${name}-top.jpg`), type: 'jpeg', quality: 78 });
  metrics.push({ name: `${prefix}-${name}`, position: 'top', url: page.url(), ...await measure(page) });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(80);
  await page.screenshot({ path: path.join(outDir, `${prefix}-${name}-bottom.jpg`), type: 'jpeg', quality: 78 });
  metrics.push({ name: `${prefix}-${name}`, position: 'bottom', url: page.url(), ...await measure(page) });
  await page.evaluate(() => window.scrollTo(0, 0));
}

test('capture the DEV pages before/after the static text cleanup', async ({ page }) => {
  test.skip(!enabled, 'set CAPTURE_DEV_TEXT=1 to write the DEV text captures');
  test.setTimeout(600_000);
  mkdirSync(outDir, { recursive: true });
  const metrics: Record<string, unknown>[] = [];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-03T09:00:00Z') });

  for (const definition of pages) {
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(definition.url);
      await expect(page.locator(definition.ready)).toHaveCount(1, { timeout: 60_000 });
      await page.clock.runFor(120);
      await expect(page.locator(definition.action)).toBeVisible();
      await capture(page, `${definition.id}-${viewport.name}-ru`, metrics);
    }
  }
  writeFileSync(path.join(outDir, `metrics-${prefix}.json`), `${JSON.stringify(metrics, null, 2)}\n`);
});
