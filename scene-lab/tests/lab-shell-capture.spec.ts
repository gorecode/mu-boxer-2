import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Reproducible captures for the shared A/B lab shell (#136). The spec is gated so
 * it never runs as part of the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_LAB_SHELL=1 npx playwright test tests/lab-shell-capture.spec.ts --project=desktop
 *
 * `CAPTURE_OUT` picks the output folder (default: test-results/lab-shell-capture),
 * `CAPTURE_PREFIX` names the frames (`after` by default, `before` for the
 * untouched UI). Every full frame is a viewport PNG at deviceScaleFactor 1 after
 * the fonts and the fight art are loaded; the detail files are 1:1 element crops
 * of the same paused state. `metrics-<prefix>.json` records the shell rects,
 * computed styles, focus outline and overflow of every capture.
 */

const enabled = process.env.CAPTURE_LAB_SHELL === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'lab-shell-capture'));
const prefix = process.env.CAPTURE_PREFIX ?? 'after';

type LabId = 'camera' | 'getup' | 'lighting';
interface LabDefinition {
  id: LabId;
  url: string;
  ready: string;
  /** Paused state shared by the before/after runs. */
  seek?: string;
}

const labs: LabDefinition[] = [
  { id: 'camera', url: './camera-lab.html?scenario=strikes', ready: '#baseline', seek: '500' },
  { id: 'getup', url: './getup-lab.html?scenario=wake', ready: '#experiment', seek: '500' },
  { id: 'lighting', url: './lighting-lab.html?scenario=jabs&light=moderate', ready: '#baseline' },
];

const viewports = [
  { name: '1600x900', width: 1600, height: 900 },
  { name: '390x844', width: 390, height: 844 },
  { name: '844x390', width: 844, height: 390 },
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
  if ((await page.locator('#play').textContent()) !== 'ПРОДОЛЖИТЬ') await page.locator('#play').click();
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
    await page.evaluate(() => {
      const lab = (window as unknown as { lightingLab: { scenario(id: string): void; seek(seconds: number): void; render(): void } }).lightingLab;
      lab.scenario('jabs');
      lab.seek(1.02);
      lab.render();
    });
    await page.clock.runFor(40);
    return;
  }
  await page.clock.pauseAt(new Date('2026-12-01T09:10:00Z'));
  await page.clock.runFor(200);
  await pause(page);
  if (lab.seek) await setSeek(page, lab.seek);
}

async function focusPlay(page: Page): Promise<void> {
  await page.locator('#scenario').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#play')).toBeFocused();
  await page.clock.runFor(20);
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
    const play = document.querySelector<HTMLElement>('#play');
    const focused = getComputedStyle(play!);
    const ranges = Array.from(document.querySelectorAll<HTMLInputElement>('.control input[type="range"]'));
    const outputs = Array.from(document.querySelectorAll<HTMLOutputElement>('.control output'));
    const views = Array.from(document.querySelectorAll<HTMLElement>('.views .view'));
    const controls = Array.from(document.querySelectorAll<HTMLElement>('.controls'));
    const overflowing = Array.from(document.querySelectorAll<HTMLElement>('.controls .control, .controls button, .masthead a'))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && (rect.left < -0.5 || rect.right > innerWidth + 0.5);
      })
      .map((element) => element.id || element.className);
    return {
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      document: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
      bodyBackground: getComputedStyle(document.body).backgroundImage,
      root: style('.lab-page', ['max-width', 'padding-left', 'padding-right', 'padding-bottom', 'box-sizing']),
      masthead: { rect: box(document.querySelector('.masthead')), ...style('.masthead', ['min-height', 'display', 'align-items', 'justify-content', 'gap']) },
      lead: { rect: box(document.querySelector('.lead')), ...style('.lead', ['display', 'grid-template-columns', 'gap', 'padding', 'border-bottom-width']) },
      controls: {
        rects: controls.map(box),
        ...style('.controls', ['display', 'flex-wrap', 'align-items', 'gap', 'padding', 'border-bottom-width']),
      },
      controlLabel: style('.control', ['font-size', 'letter-spacing', 'text-transform', 'color', 'display', 'align-items', 'gap']),
      select: { rect: box(document.querySelector('.control select')), ...style('.control select', ['font-size', 'padding', 'background-color', 'border-color', 'color']) },
      rangeWidths: ranges.map((input) => getComputedStyle(input).width),
      outputMinWidths: outputs.map((output) => getComputedStyle(output).minWidth),
      play: { rect: box(play), ...style('#play', ['font-size', 'letter-spacing', 'padding', 'border-color', 'color', 'outline-style', 'outline-width', 'outline-color', 'outline-offset']) },
      views: { rect: box(document.querySelector('.views')), ...style('.views', ['display', 'grid-template-columns', 'gap']) },
      panes: views.map((view) => ({
        className: view.className,
        rect: box(view),
        frame: box(view.querySelector('.frame')),
        caption: box(view.querySelector('figcaption b')),
        canvas: box(view.querySelector('canvas')),
      })),
      frame: style('.frame', ['aspect-ratio', 'border-top-width', 'border-top-color', 'background-color', 'overflow']),
      hud: { rect: box(document.querySelector('.lab-hud')), ...style('.lab-hud', ['position', 'grid-template-columns', 'gap', 'filter']) },
      clock: style('.lab-clock', ['font-size', 'font-weight', 'font-style', 'color', 'font-variant-numeric']),
      notes: { rect: box(document.querySelector('.notes')), ...style('.notes', ['display', 'grid-template-columns', 'gap', 'padding', 'margin-top', 'border-top-width']) },
      footer: { rect: box(document.querySelector('footer')), ...style('footer', ['display', 'justify-content', 'gap', 'font-size', 'letter-spacing', 'color']) },
      overflowing,
      focused: document.activeElement instanceof HTMLElement ? document.activeElement.id : null,
      focusOutline: { width: focused.outlineWidth, style: focused.outlineStyle, color: focused.outlineColor, offset: focused.outlineOffset },
      hiddenRetry: getComputedStyle(document.querySelector<HTMLElement>('#retry')!).display,
      back: box(document.querySelector('.back')),
    };
  });
}

async function capture(page: Page, name: string, metrics: Record<string, unknown>[]): Promise<void> {
  await settle(page);
  await page.screenshot({ path: path.join(outDir, `${prefix}-${name}.png`) });
  metrics.push({ name: `${prefix}-${name}`, url: page.url(), ...await measure(page) });
}

async function detail(page: Page, name: string, selector: string, metrics: Record<string, unknown>[]): Promise<void> {
  await page.locator(selector).first().screenshot({ path: path.join(outDir, `${prefix}-${name}.png`) });
  metrics.push({ name: `${prefix}-${name}`, url: page.url(), selector, ...await measure(page) });
}

test('capture the three A/B labs at the acceptance sizes', async ({ page }) => {
  test.skip(!enabled, 'set CAPTURE_LAB_SHELL=1 to write the lab shell captures');
  test.setTimeout(300_000);
  mkdirSync(outDir, { recursive: true });
  const metrics: Record<string, unknown>[] = [];
  for (const lab of labs) {
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openLab(page, lab);
      await capture(page, `${lab.id}-${viewport.name}`, metrics);
      if (viewport.name === '390x844' && lab.id === 'getup') {
        await page.locator('.touch-controls').scrollIntoViewIfNeeded();
        await detail(page, `${lab.id}-detail-touch`, '.touch-controls', metrics);
      }
      if (viewport.name !== '1600x900') continue;
      await detail(page, `${lab.id}-detail-masthead`, '.masthead', metrics);
      await detail(page, `${lab.id}-detail-controls`, '.controls', metrics);
      await detail(page, `${lab.id}-detail-frame`, '.frame', metrics);
      await detail(page, `${lab.id}-detail-notes`, '.notes', metrics);
      await detail(page, `${lab.id}-detail-footer`, 'footer', metrics);
      await focusPlay(page);
      await detail(page, `${lab.id}-detail-controls-focus`, '.controls', metrics);
      if (lab.id === 'getup') {
        await page.locator('#manual').check();
        await page.clock.runFor(40);
        await detail(page, `${lab.id}-detail-controls-disabled`, '.controls', metrics);
      }
    }
  }
  writeFileSync(path.join(outDir, `metrics-${prefix}.json`), `${JSON.stringify(metrics, null, 2)}\n`);
});
