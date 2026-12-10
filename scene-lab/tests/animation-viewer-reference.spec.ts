import { expect, test, type Locator, type Page } from '@playwright/test';

async function prepare(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const diagnostics = { observers: 0, concurrentRaf: 0 };
    (window as unknown as { __viewerDiagnostics: typeof diagnostics }).__viewerDiagnostics = diagnostics;
    const NativeObserver = window.IntersectionObserver;
    class CountingObserver extends NativeObserver {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super(callback, options);
        diagnostics.observers++;
      }
    }
    window.IntersectionObserver = CountingObserver;
    const nativeRaf = window.requestAnimationFrame.bind(window);
    let pending = 0;
    window.requestAnimationFrame = callback => {
      pending++;
      diagnostics.concurrentRaf = Math.max(diagnostics.concurrentRaf, pending);
      return nativeRaf(now => { pending--; callback(now); });
    };
  });
}

async function waitLoaded(page: Page): Promise<void> {
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'true', { timeout: 30000 });
}

async function openReference(page: Page): Promise<void> {
  await page.locator('#viewer-reference summary').click();
  await expect(page.locator('#viewer-references [data-character="boxer"] .move-card')).toHaveCount(18);
}

async function scrollToCards(page: Page): Promise<void> {
  await page.locator('#viewer-references [data-character="boxer"] .move-card').first().scrollIntoViewIfNeeded();
}

async function waitForScrollSettle(page: Page, ms = 400): Promise<void> {
  await page.waitForTimeout(ms);
}

const counter = (page: Page, attribute: string) => page.locator('#viewer-canvas').getAttribute(attribute).then(Number);
const diagnostics = (page: Page) => page.evaluate(() => (window as unknown as { __viewerDiagnostics: { observers: number; concurrentRaf: number } }).__viewerDiagnostics);
const pixels = (canvas: Locator) => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());

/** Mobile project has touch enabled; use its real tap route instead of an emulated mouse click. */
async function activate(page: Page, locator: Locator): Promise<void> {
  if (test.info().project.name === 'mobile') await locator.tap();
  else await locator.click();
}

const query = async (page: Page) => Object.fromEntries(new URL(page.url()).searchParams);
const cardFits = (card: Locator) => card.evaluate(element => {
  const inside = (inner: DOMRect, outer: DOMRect): boolean =>
    inner.left >= outer.left - .5 && inner.top >= outer.top - .5 &&
    inner.right <= outer.right + .5 && inner.bottom <= outer.bottom + .5;
  const cardBox = element.getBoundingClientRect();
  const state = element.querySelector<HTMLElement>('.move-state')!;
  const button = element.querySelector<HTMLButtonElement>('.move-pick')!;
  const stateBox = state.getBoundingClientRect();
  const buttonBox = button.getBoundingClientRect();
  return {
    badgeInside: !state.hidden && inside(stateBox, cardBox),
    buttonInside: inside(buttonBox, cardBox),
    buttonHeight: buttonBox.height,
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
});

test('a card selects its own move and keeps outcome, side, zoom, speed and pause', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./animations.html?char=boxer&id=jab&out=block&side=-1&speed=0.5&zoom=2&t=0.3');
  await waitLoaded(page);
  await openReference(page);
  const frame = page.locator('#viewer-canvas');
  const current = page.locator('#viewer-references [data-character="boxer"] .move-card[data-scene="jab"]');
  await expect(current).toHaveAttribute('data-selected', '');
  await expect(current.locator('.move-pick')).toHaveAttribute('aria-current', 'true');
  await expect(current.locator('.move-state')).toBeVisible();
  const before = await pixels(frame);

  await activate(page, page.locator('#viewer-references [data-character="boxer"] .move-card[data-scene="heavy-right"] .move-pick'));
  await expect(frame).toHaveAttribute('data-scene', 'boxer:heavy-right:block');
  await expect(frame).toHaveAttribute('data-playing', 'false');
  expect(await counter(page, 'data-step')).toBe(0);
  await expect(frame).toHaveAttribute('data-side', '-1');
  await expect(frame).toHaveAttribute('data-zoom', '2');
  await expect(page.locator('#viewer-speed')).toHaveValue('0.5');
  await expect(page.locator('#viewer-outcome')).toHaveValue('block');
  await expect(page.locator('#viewer-scene')).toHaveValue('heavy-right');
  await expect(page.locator('#viewer-marks .mark-strike')).toHaveCount(1);
  await expect(page.locator('#viewer-note')).toContainText('Исход: Блок');
  expect(await pixels(frame)).not.toBe(before);
  const heavy = page.locator('#viewer-references [data-character="boxer"] .move-card[data-scene="heavy-right"]');
  await expect(heavy).toHaveAttribute('data-selected', '');
  await expect(heavy.locator('.move-state')).toBeVisible();
  const [cardBox, pickBox] = await Promise.all([heavy.boundingBox(), heavy.locator('.move-pick').boundingBox()]);
  expect(cardBox, 'the selected card is laid out').not.toBeNull();
  expect(pickBox, 'the card action is laid out').not.toBeNull();
  expect(pickBox!.height).toBeGreaterThanOrEqual(44);
  expect(pickBox!.y + pickBox!.height).toBeLessThanOrEqual(cardBox!.y + cardBox!.height + .5);
  expect(pickBox!.x + pickBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + .5);
  const pageWidth = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(pageWidth.scroll).toBeLessThanOrEqual(pageWidth.client);
  await expect(page.locator('#viewer-references [data-character="boxer"] .move-card[data-scene="heavy-right"]')).toHaveAttribute('data-selected', '');
  await expect(current).not.toHaveAttribute('data-selected', '');
  await expect(page.locator('#viewer-references [data-character="boxer"] .move-card[data-scene="heavy-right"] .move-pick')).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('#viewer-selection')).toContainText('правая');
  expect(await query(page)).toMatchObject({ char: 'boxer', id: 'heavy-right', out: 'block', side: '-1', speed: '0.5', zoom: '2' });
  expect(await query(page)).not.toHaveProperty('t');
  await expect(frame).toBeInViewport();

  const deepLink = page.url();
  await page.goto(deepLink);
  await waitLoaded(page);
  await expect(frame).toHaveAttribute('data-scene', 'boxer:heavy-right:block');
  await expect(frame).toHaveAttribute('data-side', '-1');
  await expect(frame).toHaveAttribute('data-zoom', '2');
  await expect(page.locator('#viewer-speed')).toHaveValue('0.5');
  await openReference(page);
  await expect(page.locator('#viewer-references [data-character="boxer"] .move-card[data-scene="heavy-right"]')).toHaveAttribute('data-selected', '');

  await page.locator('#viewer-play').click();
  await expect(frame).toHaveAttribute('data-playing', 'false');
  await activate(page, page.locator('#viewer-references [data-character="worker"] .move-card[data-scene="sweep"] .move-pick'));
  await expect(frame).toHaveAttribute('data-scene', 'worker:sweep:block');
  await expect(page.locator('#viewer-char')).toHaveValue('worker');
  await expect(page.locator('#viewer-scene')).toHaveValue('sweep');
  await expect(page.locator('#viewer-outcome')).toHaveValue('block');
  expect(await counter(page, 'data-step')).toBe(0);
  await expect(page.locator('#viewer-references [data-character="worker"] .move-card[data-scene="sweep"]')).toHaveAttribute('data-selected', '');
  await expect(page.locator('#viewer-references [data-character="boxer"] .move-card[data-selected]')).toHaveCount(0);

  await page.locator('#viewer-scene').selectOption('thrust');
  await expect(frame).toHaveAttribute('data-scene', 'worker:thrust:block');
  await expect(page.locator('#viewer-references [data-character="worker"] .move-card[data-scene="sweep"]')).not.toHaveAttribute('data-selected', '');
  await expect(page.locator('#viewer-references [data-character="worker"] .move-card[data-scene="thrust"]')).toHaveAttribute('data-selected', '');
  expect(errors).toEqual([]);
});

test('hover and focus never select; activation applies once, keeps playing and survives Space', async ({ page }) => {
  await prepare(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./animations.html?char=boxer&id=jab&out=hit');
  await waitLoaded(page);
  await openReference(page);
  await scrollToCards(page);
  const frame = page.locator('#viewer-canvas');
  const card = page.locator('#viewer-references [data-character="boxer"] .move-card[data-scene="cross"]');
  await card.scrollIntoViewIfNeeded();
  const firstCanvas = page.locator('#viewer-references [data-character="boxer"] .move-card canvas').first();
  await firstCanvas.hover();
  await expect(frame).toHaveAttribute('data-scene', 'boxer:jab:hit');
  const pick = card.locator('.move-pick');
  await waitForScrollSettle(page);
  await pick.focus();
  await expect(frame).toHaveAttribute('data-scene', 'boxer:jab:hit');
  expect(await counter(page, 'data-applies')).toBe(0);
  if (test.info().project.name === 'mobile') await expect(frame).not.toBeInViewport();

  const observers = (await diagnostics(page)).observers;
  await activate(page, pick);
  await expect(frame).toHaveAttribute('data-scene', 'boxer:cross:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  expect(await counter(page, 'data-applies')).toBe(1);
  const advanced = await counter(page, 'data-advanced');
  await page.waitForTimeout(400);
  expect(await counter(page, 'data-advanced')).toBeGreaterThan(advanced);

  await pick.press('Space');
  await expect(frame).toHaveAttribute('data-scene', 'boxer:cross:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  expect(await counter(page, 'data-applies')).toBe(2);
  await pick.press('Enter');
  expect(await counter(page, 'data-applies')).toBe(3);
  await expect(frame).toHaveAttribute('data-playing', 'true');
  expect((await diagnostics(page)).observers).toBe(observers);
  expect((await diagnostics(page)).concurrentRaf).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('a card whose scene disappeared from the catalog selects nothing', async ({ page }) => {
  await page.goto('./animations.html?char=boxer&id=jab&out=hit&t=0.3');
  await waitLoaded(page);
  await openReference(page);
  const frame = page.locator('#viewer-canvas');
  const card = page.locator('#viewer-references [data-character="boxer"] .move-card[data-scene="cross"]');
  const pick = await card.locator('.move-pick').elementHandle();
  await card.evaluate(element => { element.dataset.scene = 'removed-move'; });
  const applies = await counter(page, 'data-applies');
  if (test.info().project.name === 'mobile') await pick!.tap();
  else await pick!.click();
  await expect(frame).toHaveAttribute('data-scene', 'boxer:jab:hit');
  expect(await counter(page, 'data-applies')).toBe(applies);
});

test('landscape selection brings the arena back and keeps the marker inside its card', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('./animations.html?char=boxer&id=jab&out=hit&t=0.3');
  await waitLoaded(page);
  await openReference(page);
  const selected = page.locator('#viewer-references [data-character="worker"] .move-card[data-scene="spin"]');
  const pick = selected.locator('.move-pick');
  await pick.scrollIntoViewIfNeeded();
  await activate(page, pick);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'worker:spin:hit');
  await expect(frame).toBeInViewport();
  await expect(selected).toHaveAttribute('data-selected', '');
  await expect(selected.locator('.move-state')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(844);
  const [cardBox, stateBox] = await Promise.all([selected.boundingBox(), selected.locator('.move-state').boundingBox()]);
  expect(stateBox!.y + stateBox!.height).toBeLessThanOrEqual(cardBox!.y + cardBox!.height + .5);
  expect(stateBox!.x + stateBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + .5);
});

test('200% browser zoom and 200% text keep the marker and action inside the selected card', async ({ page }) => {
  const frame = page.locator('#viewer-canvas');
  const url = './animations.html?char=boxer&id=jab&out=block&side=-1&speed=0.5&zoom=2&t=0.3';
  const fits = async (card: Locator) => {
    const measured = await cardFits(card);
    expect(measured.badgeInside, 'the selected marker stays inside its card').toBe(true);
    expect(measured.buttonInside, 'the card action stays inside its card').toBe(true);
    expect(measured.buttonHeight).toBeGreaterThanOrEqual(44);
    expect(measured.pageOverflow).toBeLessThanOrEqual(0);
  };

  /* Browser zoom 200% on a 1366×768 window: half the CSS viewport. */
  await page.setViewportSize({ width: 683, height: 384 });
  await page.goto(url);
  await waitLoaded(page);
  await openReference(page);
  let card = page.locator('#viewer-references [data-character="boxer"] .move-card[data-scene="heavy-right"]');
  await card.scrollIntoViewIfNeeded();
  await activate(page, card.locator('.move-pick'));
  await expect(frame).toHaveAttribute('data-scene', 'boxer:heavy-right:block');
  await expect(frame).toBeInViewport();
  await fits(card);

  /* Text scaling 200%: double every used font size on a normal desktop viewport. */
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(url);
  await waitLoaded(page);
  await openReference(page);
  await page.evaluate(() => {
    const root = document.querySelector('.viewer-page')!;
    for (const element of root.querySelectorAll<HTMLElement>('*')) {
      const size = Number.parseFloat(getComputedStyle(element).fontSize);
      if (Number.isFinite(size)) element.style.fontSize = `${size * 2}px`;
    }
  });
  card = page.locator('#viewer-references [data-character="boxer"] .move-card[data-scene="heavy-right"]');
  await card.scrollIntoViewIfNeeded();
  await activate(page, card.locator('.move-pick'));
  await expect(frame).toHaveAttribute('data-scene', 'boxer:heavy-right:block');
  await expect(page.locator('#viewer-selection')).toContainText('правая');
  await fits(card);
});


test('the closed catalog neither simulates nor repaints, and reopening creates no extra observers or loops', async ({ page }) => {
  await prepare(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./animations.html?t=0.3');
  await waitLoaded(page);
  const paints = await counter(page, 'data-preview-paints');
  const first = await diagnostics(page);
  expect(first.observers).toBe(2);
  await page.waitForTimeout(600);
  expect(await counter(page, 'data-preview-paints')).toBe(paints);
  for (let cycle = 0; cycle < 3; cycle++) {
    await openReference(page);
    await scrollToCards(page);
    await waitForScrollSettle(page);
    const animated = await counter(page, 'data-preview-paints');
    expect(animated).toBeGreaterThan(paints);
    await page.locator('#viewer-reference summary').click();
    await page.waitForTimeout(300);
    const closed = await counter(page, 'data-preview-paints');
    await page.waitForTimeout(300);
    expect(await counter(page, 'data-preview-paints')).toBe(closed);
    await expect(page.locator('#viewer-references [data-character="boxer"] .move-card')).toHaveCount(18);
  }
  const last = await diagnostics(page);
  expect(last.observers).toBe(first.observers);
  expect(last.concurrentRaf).toBeLessThanOrEqual(1);
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-preview-active', '0');
  expect(errors).toEqual([]);
});

test('visible previews hold one static strike frame; only the hovered or focused card animates', async ({ page }) => {
  await prepare(page);
  await page.goto('./animations.html?t=0.3');
  await waitLoaded(page);
  await openReference(page);
  await scrollToCards(page);
  await page.mouse.move(0, 0);
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-preview-active', '0');
  await waitForScrollSettle(page);
  const still = await counter(page, 'data-preview-paints');
  await page.waitForTimeout(600);
  expect(await counter(page, 'data-preview-paints')).toBe(still);
  const cards = page.locator('#viewer-references [data-character="boxer"] .move-card canvas');
  const first = cards.first();
  const second = cards.nth(1);
  const firstFrame = await pixels(first);
  expect(firstFrame.length).toBeGreaterThan(2000);

  await first.hover();
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-preview-active', '1');
  const hoverStart = await counter(page, 'data-preview-paints');
  await page.waitForTimeout(500);
  expect(await counter(page, 'data-preview-paints')).toBeGreaterThan(hoverStart + 2);
  expect(await pixels(first)).not.toBe(firstFrame);

  await second.hover();
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-preview-active', '1');
  const firstAfterSecondHover = await pixels(second);
  const frozen = await pixels(first);
  await page.waitForTimeout(500);
  expect(await pixels(second)).not.toBe(firstAfterSecondHover);
  expect(await pixels(first)).toBe(frozen);
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-preview-active', '1');

  await page.mouse.move(0, 0);
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-preview-active', '0');
  const idle = await counter(page, 'data-preview-paints');
  await page.waitForTimeout(500);
  expect(await counter(page, 'data-preview-paints')).toBe(idle);

  await first.focus();
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-preview-active', '1');
  const focused = await counter(page, 'data-preview-paints');
  await page.waitForTimeout(400);
  expect(await counter(page, 'data-preview-paints')).toBeGreaterThan(focused + 1);
  await page.keyboard.press('Tab');
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-preview-active', '1');
});

test('paused arena and offscreen arena do not redraw identical frames, and catch up on return', async ({ page }) => {
  await page.goto('./animations.html?t=0.3');
  await waitLoaded(page);
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-playing', 'false');
  await expect.poll(() => counter(page, 'data-main-draws')).toBeGreaterThan(0);
  const paused = await counter(page, 'data-main-draws');
  await page.waitForTimeout(500);
  expect(await counter(page, 'data-main-draws')).toBe(paused);

  await page.locator('#viewer-play').click();
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-playing', 'true');
  await page.waitForTimeout(600);
  expect(await counter(page, 'data-main-draws')).toBeGreaterThan(paused + 3);
  await page.locator('#viewer-play').click();
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-playing', 'false');
  await page.waitForTimeout(1200);
  const held = await counter(page, 'data-main-draws');
  await page.waitForTimeout(400);
  expect(await counter(page, 'data-main-draws')).toBe(held);

  await page.locator('#viewer-play').click();
  await openReference(page);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await waitForScrollSettle(page, 500);
  const offscreen = await counter(page, 'data-main-draws');
  await page.waitForTimeout(500);
  expect(await counter(page, 'data-main-draws')).toBe(offscreen);

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  expect(await counter(page, 'data-main-draws')).toBeGreaterThan(offscreen);
});

test('compact screen and reduced motion keep a readable static frame and a working hover preview', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./animations.html?t=0.3');
  await waitLoaded(page);
  await openReference(page);
  await scrollToCards(page);
  await waitForScrollSettle(page);
  const canvas = page.locator('#viewer-references [data-character="boxer"] .move-card canvas').first();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(150);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const before = await pixels(canvas);
  expect(before.length).toBeGreaterThan(2000);
  await canvas.hover();
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-preview-active', '1');
  const paints = await counter(page, 'data-preview-paints');
  await page.waitForTimeout(500);
  expect(await counter(page, 'data-preview-paints')).toBeGreaterThan(paints + 2);
  expect(errors).toEqual([]);
});
