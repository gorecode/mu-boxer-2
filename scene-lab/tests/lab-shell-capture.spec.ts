import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Reproducible before/after captures for the A/B laboratory compare workspace (#160).
 * The spec is gated so it never runs as part of the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_LAB_COMPARE=1 npx playwright test tests/lab-shell-capture.spec.ts --project=desktop
 *
 * `CAPTURE_OUT` picks the output folder (default: test-results/lab-shell-capture),
 * `CAPTURE_PREFIX` names the frames (`after` by default, `before` for the
 * untouched UI). Every full frame is a viewport JPEG after the fonts and the
 * fight art are loaded; `metrics-<prefix>.json` records the shell rects,
 * computed styles, compare visibility and overflow of every capture.
 */

const enabled = process.env.CAPTURE_LAB_COMPARE === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'lab-shell-capture'));
const prefix = process.env.CAPTURE_PREFIX ?? 'after';

type LabId = 'camera' | 'getup' | 'lighting';
interface LabDefinition {
  id: LabId;
  url: string;
  ready: string;
  /** Paused state shared by the before/after runs. */
  seek: string;
}

const labs: LabDefinition[] = [
  { id: 'camera', url: './camera-lab.html?scenario=strikes', ready: '#baseline', seek: '500' },
  { id: 'getup', url: './getup-lab.html?scenario=wake', ready: '#experiment', seek: '500' },
  { id: 'lighting', url: './lighting-lab.html?scenario=jabs&light=moderate', ready: '#baseline', seek: '1.02' },
];

const viewports = [
  { name: '320x568', width: 320, height: 568 },
  { name: '390x844', width: 390, height: 844 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '844x390', width: 844, height: 390 },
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

async function pause(page: Page): Promise<void> {
  if (await page.locator('#play').isVisible() && (await page.locator('#play').textContent()) !== 'ПРОДОЛЖИТЬ') await page.locator('#play').click();
  await page.clock.runFor(40);
}

async function setSeek(page: Page, value: string): Promise<void> {
  await page.locator('#seek').evaluate((element, next) => {
    const input = element as HTMLInputElement;
    input.value = next;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await page.clock.runFor(40);
}

async function openLab(page: Page, lab: LabDefinition): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
  await page.goto(lab.url);
  await expect(page.locator(lab.ready)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  if (lab.id === 'lighting') {
    await page.evaluate(() => {
      (window as unknown as { lightingLab: { pause(): void; seek(seconds: number): void; render(): void } }).lightingLab.pause();
    });
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(new Date(now + 400));
    await page.evaluate((seconds) => {
      const lab = (window as unknown as { lightingLab: { scenario(id: string): void; seek(seconds: number): void; render(): void } }).lightingLab;
      lab.scenario('jabs');
      lab.seek(seconds);
      lab.render();
    }, Number(lab.seek));
    await page.clock.runFor(40);
    return;
  }
  await page.clock.pauseAt(new Date('2026-12-01T09:10:00Z'));
  await page.clock.runFor(200);
  await pause(page);
  await setSeek(page, lab.seek);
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
        right: Math.round(rect.right * 10) / 10,
        bottom: Math.round(rect.bottom * 10) / 10,
      };
    };
    const style = (selector: string, properties: string[]) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const computed = getComputedStyle(element);
      return Object.fromEntries(properties.map((property) => [property, computed.getPropertyValue(property)]));
    };
    const frames = Array.from(document.querySelectorAll<HTMLElement>('.views .view')).map((view) => {
      const frame = view.querySelector<HTMLElement>('.frame');
      const rect = frame?.getBoundingClientRect();
      const visible = getComputedStyle(view).visibility !== 'hidden' && !!rect && rect.width > 0 && rect.height > 0;
      return {
        className: view.className,
        visible,
        view: box(view),
        frame: box(frame),
        canvas: box(view.querySelector('canvas')),
        caption: box(view.querySelector('figcaption b')),
        meta: box(view.querySelector('.meta')),
        ratio: rect && rect.height > 0 ? Math.round(rect.width / rect.height * 1000) / 1000 : null,
      };
    });
    const overflowing = Array.from(document.querySelectorAll<HTMLElement>('.controls .control, .controls button, .masthead a, .lab-panel summary, .ab-switch label'))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && (rect.left < -0.5 || rect.right > innerWidth + 0.5);
      })
      .map((element) => element.id || element.className || element.textContent?.trim().slice(0, 40));
    const touch = Array.from(document.querySelectorAll<HTMLElement>('.lab-page button, .lab-page select, .lab-page input[type="range"], .lab-page .check, .lab-page .ab-switch label, .lab-page .lab-panel > summary'))
      .filter((element) => element.getBoundingClientRect().width > 0)
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return { name: element.id || element.textContent?.trim().slice(0, 24) || element.className, width: Math.round(rect.width), height: Math.round(rect.height) };
      });
    const panel = document.querySelector<HTMLDetailsElement>('.lab-panel');
    const radio = document.querySelector<HTMLInputElement>('.ab-switch input:checked');
    return {
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, pointer: matchMedia('(pointer: coarse)').matches },
      document: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
      masthead: box(document.querySelector('.masthead')),
      lead: box(document.querySelector('.lead')),
      transport: box(document.querySelector('.lab-transport')),
      tweak: box(document.querySelector('.lab-tweak')),
      switch: box(document.querySelector('.ab-switch')),
      workspace: box(document.querySelector('.lab-workspace')),
      panel: panel ? { box: box(panel), open: panel.open, bodyScroll: (() => { const body = panel.querySelector<HTMLElement>('.lab-panel-body'); return body ? { client: body.clientHeight, scroll: body.scrollHeight } : null; })() } : null,
      status: box(document.querySelector('#status')),
      views: box(document.querySelector('.views')),
      frames,
      notes: box(document.querySelector('.notes')),
      footer: box(document.querySelector('footer')),
      back: box(document.querySelector('.back')),
      overflow: overflowing,
      touch,
      selected: radio?.value ?? null,
      styles: {
        lead: style('.lead', ['display', 'grid-template-columns', 'padding', 'border-bottom-width']),
        views: style('.views', ['display', 'grid-template-columns', 'gap', 'position']),
        frame: style('.frame', ['aspect-ratio', 'max-width', 'width', 'border-top-color', 'overflow']),
        panel: style('.lab-panel', ['position', 'max-height', 'overflow', 'display']),
        noteText: style('.notes p', ['font-size', 'line-height']),
        aboutText: style('.lab-about', ['font-size', 'line-height']),
      },
    };
  });
}

async function capture(page: Page, name: string, metrics: Record<string, unknown>[]): Promise<void> {
  await settle(page);
  await page.screenshot({ path: path.join(outDir, `${prefix}-${name}.jpg`), type: 'jpeg', quality: 82 });
  metrics.push({ name: `${prefix}-${name}`, url: page.url(), ...await measure(page) });
}

async function selectAlt(page: Page): Promise<void> {
  const options = page.locator('.ab-switch .ab-option');
  if (await options.count() < 2) return;
  await options.nth(1).locator('span').click();
  await page.clock.runFor(40);
}

test('capture the A/B labs at the acceptance sizes', async ({ browser }) => {
  test.skip(!enabled, 'set CAPTURE_LAB_COMPARE=1 to write the lab compare captures');
  test.setTimeout(600_000);
  mkdirSync(outDir, { recursive: true });
  const metrics: Record<string, unknown>[] = [];

  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  for (const lab of labs) {
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openLab(page, lab);
      await capture(page, `${lab.id}-${viewport.name}`, metrics);
      if (viewport.name === '390x844') {
        await selectAlt(page);
        await capture(page, `${lab.id}-${viewport.name}-alt`, metrics);
      }
      if (viewport.name === '844x390') {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.clock.runFor(60);
        await page.setViewportSize({ width: 844, height: 390 });
        await page.clock.runFor(60);
        await capture(page, `${lab.id}-rotate-390x844-to-844x390`, metrics);
      }
      if (viewport.name === '1366x768') {
        await page.setViewportSize({ width: 683, height: 384 });
        await page.clock.runFor(60);
        await capture(page, `${lab.id}-683x384-zoom200`, metrics);
      }
    }
  }
  await context.close();

  // A real touch context for the phone layout (the pointer-coarse rules).
  for (const lab of labs) {
    const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    const touchPage = await touchContext.newPage();
    await openLab(touchPage, lab);
    await capture(touchPage, `${lab.id}-390x844-touch`, metrics);
    const summary = touchPage.locator('.lab-panel > summary');
    if (await summary.isVisible()) {
      await summary.click();
      await touchPage.clock.runFor(60);
      await capture(touchPage, `${lab.id}-390x844-touch-panel`, metrics);
      if (lab.id === 'getup') {
        await touchPage.locator('#manual').check();
        await touchPage.clock.runFor(60);
        await touchPage.evaluate(() => window.scrollTo(0, 0));
        await capture(touchPage, `${lab.id}-390x844-touch-manual`, metrics);
      }
    }
    await touchContext.close();
  }
  writeFileSync(path.join(outDir, `metrics-${prefix}.json`), `${JSON.stringify(metrics, null, 2)}\n`);
});
