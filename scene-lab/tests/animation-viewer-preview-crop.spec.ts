import { expect, test, type Locator, type Page } from '@playwright/test';

/** Reference-card camera contract (#184): one stable 16:9 window over the pair, not a fixed lower band. */

const cardStates = (page: Page) => page.locator('#viewer-references [data-character="boxer"] .move-card canvas').evaluateAll(items => items.map(element => {
  const canvas = element as HTMLCanvasElement;
  const numbers = (value: string | undefined): number[] => (value ?? '').split(',').map(Number);
  return {
    scene: canvas.dataset.scene ?? '',
    crop: numbers(canvas.dataset.crop),
    bounds: numbers(canvas.dataset.bounds),
    contact: Number(canvas.dataset.contact),
    step: Number(canvas.dataset.step),
    total: Number(canvas.dataset.total),
  };
}));

const cardState = (canvas: Locator) => canvas.evaluate(element => {
  const numbers = (value: string | undefined): number[] => (value ?? '').split(',').map(Number);
  return {
    crop: numbers(element.dataset.crop),
    bounds: numbers(element.dataset.bounds),
    contact: Number(element.dataset.contact),
    step: Number(element.dataset.step),
    total: Number(element.dataset.total),
  };
});

async function waitLoaded(page: Page): Promise<void> {
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'true', { timeout: 30000 });
}

async function openReference(page: Page): Promise<void> {
  await page.locator('#viewer-reference summary').click();
  await expect(page.locator('#viewer-references [data-character="boxer"] .move-card')).toHaveCount(18);
  await page.locator('#viewer-references [data-character="boxer"] .move-card').first().scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-preview-active', '0');
  await page.waitForTimeout(400);
}

test('every reference card reports a 16:9 pair window that contains both silhouettes', async ({ page }) => {
  await page.goto('./animations.html?t=0.3');
  await waitLoaded(page);
  await openReference(page);
  const states = await cardStates(page);
  expect(states).toHaveLength(18);
  expect(new Set(states.map(state => state.scene)).size).toBe(18);
  for (const state of states) {
    const [sx, sy, sw, sh] = state.crop;
    const [minX, minY, maxX, maxY] = state.bounds;
    expect(state.crop, `${state.scene}: crop is missing`).toHaveLength(4);
    expect(state.bounds, `${state.scene}: bounds are missing`).toHaveLength(4);
    expect(sw / sh, `${state.scene}: crop keeps 16:9`).toBeCloseTo(16 / 9, 2);
    expect(sx, `${state.scene}: crop starts inside the arena`).toBeGreaterThanOrEqual(-0.01);
    expect(sy, `${state.scene}: crop starts inside the arena`).toBeGreaterThanOrEqual(-0.01);
    expect(sx + sw, `${state.scene}: crop ends inside the arena`).toBeLessThanOrEqual(1600.01);
    expect(sy + sh, `${state.scene}: crop ends inside the arena`).toBeLessThanOrEqual(900.01);
    expect(minX, `${state.scene}: left silhouette inside the crop`).toBeGreaterThanOrEqual(sx - 0.01);
    expect(maxX, `${state.scene}: right silhouette inside the crop`).toBeLessThanOrEqual(sx + sw + 0.01);
    expect(minY, `${state.scene}: top silhouette inside the crop`).toBeGreaterThanOrEqual(sy - 0.01);
    expect(maxY, `${state.scene}: bottom silhouette inside the crop`).toBeLessThanOrEqual(sy + sh + 0.01);
    expect(sy, `${state.scene}: air above the head`).toBeLessThan(minY);
    expect(state.step, `${state.scene}: static frame is the strike frame`).toBe(state.contact);
    expect(state.total, `${state.scene}: the scene has a return after the strike`).toBeGreaterThan(state.contact);
  }
  expect(new Set(states.map(state => state.crop[1].toFixed(2))).size, 'moves use different windows instead of the old lower band').toBeGreaterThan(2);
  expect(states.every(state => state.crop[1] < 470), 'the old lower band cut the head off').toBe(true);
});

test('hover plays the move without zooming, drifting or changing the composition', async ({ page }) => {
  await page.goto('./animations.html?t=0.3');
  await waitLoaded(page);
  await openReference(page);
  const canvas = page.locator('#viewer-references [data-character="boxer"] .move-card canvas').first();
  const before = await cardState(canvas);
  const still = await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL());
  await canvas.hover();
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-preview-active', '1');
  await page.waitForTimeout(500);
  const playing = await cardState(canvas);
  expect(playing.crop, 'the camera does not follow the current drawing').toEqual(before.crop);
  expect(playing.bounds, 'the union of both silhouettes is fixed per scene').toEqual(before.bounds);
  expect(playing.total).toBe(before.total);
  expect(playing.step).not.toBe(before.step);
  expect(await canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL())).not.toBe(still);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(200);
  const reset = await cardState(canvas);
  expect(reset.crop).toEqual(before.crop);
  expect(reset.step).toBe(before.contact);
});

test('narrow, wide and landscape layouts keep the whole card canvas and the same pair window', async ({ page }) => {
  await page.goto('./animations.html?t=0.3');
  await waitLoaded(page);
  await openReference(page);
  const baseline = (await cardStates(page)).map(state => state.crop);
  const first = page.locator('#viewer-references [data-character="boxer"] .move-card canvas').first();
  for (const size of [{ width: 1366, height: 768 }, { width: 390, height: 844 }, { width: 844, height: 390 }, { width: 768, height: 1024 }] as const) {
    await page.setViewportSize(size);
    await first.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    const box = await first.boundingBox();
    expect(box, `${size.width}x${size.height}: card canvas is laid out`).not.toBeNull();
    expect(box!.width, `${size.width}x${size.height}: card canvas is readable`).toBeGreaterThan(180);
    expect(box!.width / box!.height, `${size.width}x${size.height}: CSS keeps 16:9`).toBeCloseTo(16 / 9, 1);
    expect(box!.x, `${size.width}x${size.height}: canvas starts inside the viewport`).toBeGreaterThanOrEqual(-0.5);
    expect(box!.x + box!.width, `${size.width}x${size.height}: canvas ends inside the viewport`).toBeLessThanOrEqual(size.width + 0.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${size.width}x${size.height}: no page overflow`).toBeLessThanOrEqual(size.width);
    const crops = (await cardStates(page)).map(state => state.crop);
    expect(crops, `${size.width}x${size.height}: resizing does not recompose the cards`).toEqual(baseline);
  }
});
