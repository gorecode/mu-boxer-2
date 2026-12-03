import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { body } from './gamepad-helpers.ts';

/**
 * Reproducible captures for the comic workshop visual acceptance. The spec is
 * gated so it never runs as part of the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_DEV_WORKSHOP=1 npx playwright test tests/dev-workshop-capture.spec.ts --project=desktop
 *
 * `CAPTURE_OUT` picks the output folder (default: test-results/dev-workshop-capture).
 * Every file is a viewport PNG at deviceScaleFactor 1 plus a metrics.json with
 * DOM rects and computed fonts. Crops for the comparison sheet are not written
 * here: the raw frame is the source of truth and the sheet is assembled from it.
 */

const enabled = process.env.CAPTURE_DEV_WORKSHOP === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'dev-workshop-capture'));

test.skip(!enabled, 'set CAPTURE_DEV_WORKSHOP=1 to write workshop captures');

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

async function openWorkshop(page: Page): Promise<void> {
  await page.goto('./');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#dev-tools').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await expect(page.locator('#dev-fight')).toBeFocused();
  await settle(page);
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
    const style = (selector: string) => {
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
    const grid = document.querySelector('.game-dev-grid');
    const viewport = { width: innerWidth, height: innerHeight, dpr: devicePixelRatio };
    const gridBox = box(grid);
    return {
      viewport,
      grid: gridBox,
      gridNormalized: gridBox ? {
        x: Math.round((gridBox.x / viewport.width) * 1000) / 1000,
        y: Math.round((gridBox.y / viewport.height) * 1000) / 1000,
        width: Math.round((gridBox.width / viewport.width) * 1000) / 1000,
        height: Math.round((gridBox.height / viewport.height) * 1000) / 1000,
      } : null,
      title: box(document.querySelector('#dev-title')),
      selected: box(document.querySelector('#dev-fight')),
      lastPanel: box(document.querySelector('#dev-lighting')),
      caption: box(document.querySelector('#dev-caption')),
      back: box(document.querySelector('#dev-back')),
      portrait: box(document.querySelector('.game-dev-side-worker')),
      fonts: {
        title: style('#dev-title'),
        label: style('#dev-fight .game-dev-label'),
        caption: style('#dev-caption'),
        back: style('#dev-back'),
      },
      loadedFonts: Array.from(document.fonts)
        .filter((font) => font.status === 'loaded')
        .map((font) => `${font.family} ${font.weight} ${font.style}`),
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      screen: document.body.dataset.screen,
      focus: document.activeElement instanceof HTMLElement ? document.activeElement.id : null,
    };
  });
}

async function capture(page: Page, name: string, metrics: Record<string, unknown>[]): Promise<void> {
  await settle(page);
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  metrics.push({ name, url: page.url(), ...await measure(page) });
}

/** Language lives on the Settings screen; the old quick panel is gone. */
async function switchWorkshopLanguage(page: Page, locale: 'ru' | 'en'): Promise<void> {
  await page.locator('#dev-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#settings').click();
  await page.locator(`#settings-lang-${locale}`).click();
  await page.locator('#settings-back').click();
  await page.locator('#dev-tools').click();
  await expect(page.locator('#dev-title')).toHaveText(locale === 'en' ? 'WORKSHOP' : 'МАСТЕРСКАЯ');
}

test('capture the comic workshop at the acceptance sizes', async ({ page }) => {
  test.setTimeout(180_000);
  mkdirSync(outDir, { recursive: true });
  const metrics: Record<string, unknown>[] = [];

  await page.setViewportSize({ width: 1672, height: 941 });
  await openWorkshop(page);
  await capture(page, 'after-1672x941-ru-first', metrics);

  await switchWorkshopLanguage(page, 'en');
  await capture(page, 'after-1672x941-en-first', metrics);

  await switchWorkshopLanguage(page, 'ru');
  await page.locator('#dev-lighting').focus();
  await expect(page.locator('#dev-caption')).toHaveText('Свет и настроение картинки');
  await capture(page, 'after-1672x941-ru-last', metrics);

  await page.setViewportSize({ width: 1920, height: 1080 });
  await openWorkshop(page);
  await capture(page, 'after-1920x1080-ru-first', metrics);

  await page.setViewportSize({ width: 390, height: 844 });
  await openWorkshop(page);
  await capture(page, 'after-390x844-ru-first', metrics);

  await page.setViewportSize({ width: 844, height: 390 });
  await openWorkshop(page);
  await capture(page, 'after-844x390-ru-first', metrics);

  writeFileSync(path.join(outDir, 'metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`);
});
