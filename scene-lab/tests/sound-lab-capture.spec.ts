import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Viewport captures for the sound-lab transport acceptance. Gated so the normal
 * browser suite does not write images:
 *
 *   npm run build
 *   CAPTURE_SOUND_LAB=1 npx playwright test tests/sound-lab-capture.spec.ts --project=desktop
 *
 * `CAPTURE_PREFIX` names the revision (before/after) and `CAPTURE_OUT` the folder.
 * The spec uses selectors that exist on both revisions so the same file can
 * capture the base and the changed page.
 */

const enabled = process.env.CAPTURE_SOUND_LAB === '1';
const prefix = process.env.CAPTURE_PREFIX ?? 'after';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'sound-lab-capture'));

test.skip(!enabled, 'set CAPTURE_SOUND_LAB=1 to write sound-lab captures');

async function open(page: Page): Promise<void> {
  await page.goto('./sound-lab.html');
  await expect(page).toHaveTitle(/Звуковая лаборатория/);
  await expect(page.locator('#status')).toContainText('при загрузке страницы тишина');
}

async function measure(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    const rect = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return {
        x: Math.round(box.x * 10) / 10,
        y: Math.round(box.y * 10) / 10,
        width: Math.round(box.width * 10) / 10,
        height: Math.round(box.height * 10) / 10,
        bottom: Math.round(box.bottom * 10) / 10,
      };
    };
    const transport = document.querySelector('#transport');
    const font = (selector: string) => {
      const element = document.querySelector(selector);
      return element ? getComputedStyle(element).fontSize : null;
    };
    return {
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      scrollY: Math.round(window.scrollY),
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      transport: rect('#transport'),
      transportPosition: transport ? getComputedStyle(transport).position : null,
      stop: rect('#stop'),
      mute: rect('#mute'),
      volume: rect('#volume'),
      nowPlaying: rect('#now-playing'),
      status: rect('#status'),
      lastScenario: rect('#scenario-list button:last-child'),
      lastSchedule: rect('#schedule li:last-child'),
      fonts: {
        intro: font('.intro'),
        note: font('.section-note'),
        status: font('#status'),
        stop: font('#stop'),
      },
      state: (document.querySelector('#lab') as HTMLElement | null)?.dataset.audioState ?? null,
      badge: document.querySelector('#transport-state')?.textContent ?? null,
    };
  });
}

async function capture(page: Page, name: string, metrics: Record<string, unknown>[]): Promise<void> {
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(outDir, `${prefix}-${name}.png`) });
  metrics.push({ name: `${prefix}-${name}`, url: page.url(), ...await measure(page) });
}

async function playLastScenario(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.locator('#scenario-list button').last().click();
  await expect(page.locator('#schedule')).toBeVisible();
  await expect(page.locator('#now-playing')).not.toHaveText('—');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
}

test('capture the sound lab transport at the acceptance sizes', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop project with explicit viewports');
  test.setTimeout(180_000);
  mkdirSync(outDir, { recursive: true });
  const metrics: Record<string, unknown>[] = [];

  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(viewport);
    await open(page);
    await capture(page, `${viewport.width}x${viewport.height}-idle`, metrics);
    await playLastScenario(page);
    await capture(page, `${viewport.width}x${viewport.height}-playing-last`, metrics);
  }

  await page.setViewportSize({ width: 844, height: 390 });
  await open(page);
  await capture(page, '844x390-idle', metrics);
  await playLastScenario(page);
  await capture(page, '844x390-playing-last', metrics);

  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await playLastScenario(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await capture(page, '844x390-rotated-playing-last', metrics);

  await page.setViewportSize({ width: 683, height: 384 });
  await open(page);
  await playLastScenario(page);
  await capture(page, '683x384-playing-last-200pct', metrics);

  writeFileSync(path.join(outDir, 'metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`);
});
