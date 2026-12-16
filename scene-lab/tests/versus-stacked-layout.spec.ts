import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Issue #823: stacked comic layout B on the production Versus selector.
 * The upper composition keeps the P1 portrait, the arena preview and the P2
 * portrait in three comic panels; the compact shared fighter row sits above
 * the full-width arena thumbnail row. Real pointer/keyboard/touch input drives
 * every state; pad input uses an API-emulated Standard mapping.
 */
const origin = harness.previewBase;
const fixtureBase = (catalog = 'two'): string =>
  harness.devUrl(`/tests/fixtures/proof-versus-select.html?catalog=${catalog}`);
const SHOTS = 'art/fight/';

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
    connect(slot: number, connected: boolean): void;
  };
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images]
      .filter(image => image.src && !image.complete)
      .map(image => new Promise(resolve => {
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', resolve, { once: true });
      })));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function openProduction(page: Page, locale: 'ru' | 'en' = 'ru', viewport?: { width: number; height: number }): Promise<void> {
  if (viewport) await page.setViewportSize(viewport);
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false },
  }));
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=${locale}`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
}

async function openFixture(page: Page, catalog: string, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false },
  }));
  await page.goto(fixtureBase(catalog));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
}

/** The control's centre is inside the viewport and really hit-tested to it. */
async function expectReachable(page: Page, selector: string, minSize = 44): Promise<void> {
  const result = await page.locator(selector).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return {
      x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      innerWidth: window.innerWidth, innerHeight: window.innerHeight,
      hit: !!hit && (hit === element || element.contains(hit)),
    };
  });
  expect(result.x, `${selector} left`).toBeGreaterThanOrEqual(-0.5);
  expect(result.y, `${selector} top`).toBeGreaterThanOrEqual(-0.5);
  expect(result.x + result.width, `${selector} right`).toBeLessThanOrEqual(result.innerWidth + 0.5);
  expect(result.y + result.height, `${selector} bottom`).toBeLessThanOrEqual(result.innerHeight + 0.5);
  expect(result.width, `${selector} width`).toBeGreaterThanOrEqual(minSize);
  expect(result.height, `${selector} height`).toBeGreaterThanOrEqual(minSize);
  expect(result.hit, `${selector} is the hit target at its centre`).toBe(true);
}

async function expectNoPageOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight,
    iw: window.innerWidth, ih: window.innerHeight,
  }));
  expect(overflow.sw, `${label} no horizontal page overflow`).toBeLessThanOrEqual(overflow.iw);
  expect(overflow.sh, `${label} no vertical page overflow`).toBeLessThanOrEqual(overflow.ih);
}

async function expectColor(locator: ReturnType<Page['locator']>, property: 'backgroundColor' | 'borderTopColor' | 'color'): Promise<string> {
  return locator.evaluate((element, prop) => getComputedStyle(element)[prop], property);
}

interface LayoutBoxes {
  stage: { x: number; y: number; w: number; h: number };
  p1: { x: number; y: number; w: number; h: number };
  p2: { x: number; y: number; w: number; h: number };
  preview: { x: number; y: number; w: number; h: number };
  dock: { x: number; y: number; w: number; h: number };
  arena: { x: number; y: number; w: number; h: number };
  choices: { x: number; y: number; w: number; h: number };
  actions: { x: number; y: number; w: number; h: number };
}

async function boxes(page: Page): Promise<LayoutBoxes> {
  return page.evaluate(() => {
    const rect = (selector: string) => {
      const node = document.querySelector(selector);
      if (!node) throw new Error(`Missing ${selector}`);
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    return {
      stage: rect('.versus-select-stage'),
      p1: rect('.versus-select-portrait-p1'),
      p2: rect('.versus-select-portrait-p2'),
      preview: rect('#arena-preview'),
      dock: rect('.versus-select-dock'),
      arena: rect('#versus-arena-section'),
      choices: rect('#arena-choices'),
      actions: rect('.versus-arena-actions'),
    };
  });
}

function expectSameBox(actual: { x: number; y: number; w: number; h: number }, expected: { x: number; y: number; w: number; h: number }, label: string): void {
  expect(actual.x, `${label} x`).toBeCloseTo(expected.x, 0);
  expect(actual.y, `${label} y`).toBeCloseTo(expected.y, 0);
  expect(actual.w, `${label} width`).toBeCloseTo(expected.w, 0);
  expect(actual.h, `${label} height`).toBeCloseTo(expected.h, 0);
}

function expectBoxesUnchanged(current: LayoutBoxes, baseline: LayoutBoxes, label: string): void {
  for (const key of Object.keys(baseline) as (keyof LayoutBoxes)[]) {
    expectSameBox(current[key], baseline[key], `${label} ${key}`);
  }
}

/** The shared layout B contract for one viewport: panels, rows, arena below preview. */
async function expectLayoutB(page: Page, viewport: { width: number; height: number }, label: string): Promise<LayoutBoxes> {
  const geometry = await boxes(page);
  const portrait = viewport.height > viewport.width;
  const shortLandscape = viewport.width > viewport.height && viewport.height <= 520;
  expect(geometry.dock.y, `${label} fighter row below the panels`).toBeGreaterThanOrEqual(geometry.stage.y + geometry.stage.h - 1);
  expect(geometry.arena.y, `${label} arena row below the panels`).toBeGreaterThanOrEqual(geometry.stage.y + geometry.stage.h - 1);
  if (shortLandscape) {
    expect(geometry.arena.x, `${label} short-landscape selector rows side by side`).toBeGreaterThanOrEqual(geometry.dock.x + geometry.dock.w - 1);
  } else {
    expect(geometry.arena.y, `${label} arena row below the fighter row`).toBeGreaterThanOrEqual(geometry.dock.y + geometry.dock.h - 1);
  }
  expect(geometry.choices.y, `${label} arena row choices below the preview`).toBeGreaterThanOrEqual(geometry.preview.y + geometry.preview.h - 1);
  if (portrait) {
    expect(geometry.preview.y + geometry.preview.h, `${label} preview above paired portraits`).toBeLessThanOrEqual(geometry.p1.y + 1);
    expect(geometry.p2.y, `${label} paired portraits share a row`).toBeCloseTo(geometry.p1.y, 0);
    expect(geometry.p1.x + geometry.p1.w, `${label} P1 left of P2`).toBeLessThanOrEqual(geometry.p2.x + 1);
  } else {
    expect(geometry.p1.x + geometry.p1.w, `${label} P1 panel left of preview`).toBeLessThanOrEqual(geometry.preview.x + 1);
    expect(geometry.preview.x + geometry.preview.w, `${label} P2 panel right of preview`).toBeLessThanOrEqual(geometry.p2.x + 1);
    expect(geometry.p1.y, `${label} three panels share a top`).toBeCloseTo(geometry.preview.y, 0);
    expect(geometry.p2.y, `${label} three panels share a top`).toBeCloseTo(geometry.preview.y, 0);
  }
  expect(geometry.dock.y + geometry.dock.h, `${label} fighter row in viewport`).toBeLessThanOrEqual(viewport.height + 0.5);
  expect(geometry.arena.y + geometry.arena.h, `${label} arena row in viewport`).toBeLessThanOrEqual(viewport.height + 0.5);
  expect(geometry.arena.x, `${label} arena row left in viewport`).toBeGreaterThanOrEqual(-0.5);
  expect(geometry.arena.x + geometry.arena.w, `${label} arena row right in viewport`).toBeLessThanOrEqual(viewport.width + 0.5);
  await expectNoPageOverflow(page, label);
  return geometry;
}

test('production two-human flow keeps layout B stable through choosing, one ready, both ready, editing and launch', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pointer and keyboard flow');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openProduction(page, 'ru', { width: 1366, height: 768 });
  await page.locator('#versus-mode-two').click();
  await settle(page);

  // Three upper comic panels: P1 portrait, readable arena preview, P2 portrait.
  const initial = await boxes(page);
  expect(initial.preview.w, 'arena panel is wider than a portrait panel').toBeGreaterThan(initial.p1.w * 1.3);
  expect(initial.preview.w, 'arena panel is wider than the P2 panel').toBeGreaterThan(initial.p2.w * 1.3);
  expect(Math.abs(initial.p1.w - initial.p2.w), 'paired portraits mirror each other').toBeLessThan(2);
  expect(initial.p1.h, 'panel heights match').toBeCloseTo(initial.preview.h, 0);
  expect(initial.p2.h, 'panel heights match').toBeCloseTo(initial.preview.h, 0);
  await expect(page.locator('#arena-preview-name')).toHaveText('Двор у участкового');
  await expect(page.locator('.versus-arena-caption-label')).toHaveText('Арена');
  const previewImage = await page.locator('#arena-preview > img').evaluate((image: HTMLImageElement) => ({
    src: image.getAttribute('src') ?? '', width: image.naturalWidth, height: image.naturalHeight,
    fit: getComputedStyle(image).objectFit,
  }));
  expect(previewImage.src).toContain(`${SHOTS}arena-thumb.webp`);
  expect(previewImage.width, 'arena preview keeps its 16:9 source').toBeGreaterThan(0);
  expect(previewImage.width / previewImage.height, 'arena preview source is 16:9').toBeCloseTo(16 / 9, 1);
  expect(previewImage.fit).toBe('cover');

  // At 1366x768 all seven shipped arenas plus Random fit the row in one view.
  await expect(page.locator('#arena-choices button')).toHaveCount(8);
  const shippedRow = await page.evaluate(() => {
    const list = document.querySelector('#arena-choices')!;
    const listRect = list.getBoundingClientRect();
    return {
      scrollWidth: list.scrollWidth, clientWidth: list.clientWidth,
      options: [...list.querySelectorAll('button')].map(button => {
        const r = button.getBoundingClientRect();
        return {
          id: button.id, left: r.left, right: r.right, top: r.top, bottom: r.bottom,
          width: r.width, height: r.height, fontSize: parseFloat(getComputedStyle(button).fontSize),
          within: r.left >= listRect.left - 1 && r.right <= listRect.right + 1 && r.top >= listRect.top - 1 && r.bottom <= listRect.bottom + 1,
        };
      }),
    };
  });
  expect(shippedRow.scrollWidth, 'shipped arena row needs no scroll at 1366').toBeLessThanOrEqual(shippedRow.clientWidth + 1);
  expect(shippedRow.options).toHaveLength(8);
  for (const option of shippedRow.options) {
    expect(option.within, `${option.id} fully visible together`).toBe(true);
    expect(option.width, `${option.id} touch width`).toBeGreaterThanOrEqual(44);
    expect(option.height, `${option.id} touch height`).toBeGreaterThanOrEqual(44);
    expect(option.fontSize, `${option.id} label readable`).toBeGreaterThanOrEqual(16);
  }
  const geometry = await expectLayoutB(page, { width: 1366, height: 768 }, 'desktop two-human');
  expect(geometry.stage.y + geometry.stage.h, 'desktop stage above fighter row').toBeLessThanOrEqual(geometry.dock.y + 1);
  await expectReachable(page, '#versus-exit');
  await expectReachable(page, '#versus-seat-p1');
  await expectReachable(page, '#versus-seat-p2');
  await expectReachable(page, '#arena-option-courtyard');
  await expectReachable(page, '#arena-option-random');
  await expectReachable(page, '#arena-back');
  await expectReachable(page, '#arena-start');
  await expect(page.locator('#arena-start')).toBeDisabled();

  // Join both seats and pick through pointer. The shared tile shows both seat markers.
  await page.locator('#versus-seat-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1 .versus-select-source')).toHaveText('Клавиатура 1');
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-seat-p2').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('Клавиатура 2');
  await page.locator('#versus-card-boxer').click();
  await expect(page.locator('#versus-card-boxer .versus-select-mark-p1')).toBeVisible();
  await expect(page.locator('#versus-card-boxer .versus-select-mark-p2')).toBeVisible();
  await page.locator('#versus-card-worker').click();
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('.versus-select-portrait-p1 .versus-select-seat-name')).toHaveText('Боксёр');
  await expect(page.locator('.versus-select-portrait-p2 .versus-select-seat-name')).toHaveText('Рабочий');

  // Selecting an arena changes the centre preview image, title and focus colour.
  await page.locator('#arena-option-shopfront').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('У магазина');
  await expect(page.locator('#arena-preview')).toHaveAttribute('data-preview', 'shopfront');
  await expect(page.locator('#arena-preview > img')).toHaveAttribute('src', new RegExp(`shopfront-thumb\\.webp$`));
  await expect(page.locator('#arena-option-shopfront')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.locator('#arena-preview > img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  const arenaFocus = await expectColor(page.locator('#arena-option-shopfront'), 'backgroundColor');
  const arenaIdle = await expectColor(page.locator('#arena-option-courtyard'), 'backgroundColor');
  const fighterFocusBorder = await expectColor(page.locator('#versus-card-boxer'), 'borderTopColor');
  const fighterIdleBorder = await expectColor(page.locator('#versus-card-officer'), 'borderTopColor');
  const fighterFocusFill = await expectColor(page.locator('#versus-card-boxer'), 'backgroundColor');
  expect(arenaFocus, 'selected arena has the amber highlight').toBe('rgb(228, 166, 76)');
  expect(arenaFocus, 'arena focus differs from unselected tile').not.toBe(arenaIdle);
  expect(fighterFocusBorder, 'fighter cursor uses the P1 seat colour').toBe('rgb(228, 166, 76)');
  expect(fighterFocusBorder, 'fighter cursor border differs from idle tile').not.toBe(fighterIdleBorder);
  expect(fighterFocusFill, 'fighter focus stays a bordered dark tile, not an arena fill').not.toBe(arenaFocus);

  const baseline = await boxes(page);

  // P1 ready: text, check mark and colour distinguish ready from choosing.
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('.versus-select-portrait-p1')).toHaveAttribute('data-status', 'ready');
  await expect(page.locator('.versus-select-portrait-p1 .versus-select-status')).toHaveText('✓ Готов');
  await expect(page.locator('.versus-select-portrait-p2 .versus-select-status')).toHaveText('Выбирает');
  await expect(page.locator('.versus-select-portrait-p1 .versus-select-status')).toHaveCSS('background-color', 'rgb(228, 166, 76)');
  expect(await expectColor(page.locator('.versus-select-portrait-p2 .versus-select-status'), 'backgroundColor'), 'choosing chip stays dark')
    .not.toBe('rgb(228, 166, 76)');
  await expect(page.locator('#versus-card-boxer .versus-select-mark-p1')).toContainText('P1 ✓');
  await expect(page.locator('#versus-card-worker .versus-select-mark-p2')).toHaveText('P2');
  await expect(page.locator('#versus-ready-p1')).toHaveText(/✓\s*Готов/);
  await expect(page.locator('#versus-cancel-p1')).toContainText('Изменить');
  const readyP1 = await expectColor(page.locator('#versus-ready-p1'), 'backgroundColor');
  const pickP2 = await expectColor(page.locator('#versus-ready-p2'), 'backgroundColor');
  expect(readyP1, 'ready button differs from an actionable pick').not.toBe(pickP2);
  expect(pickP2, 'pick button carries the P2 seat colour').toBe('rgb(105, 164, 186)');
  await expect(page.locator('.versus-select-instruction')).toHaveText('Ждём P2');
  await expect(page.locator('#arena-start')).toBeDisabled();
  const disabledStart = await expectColor(page.locator('#arena-start'), 'backgroundColor');
  expectBoxesUnchanged(await boxes(page), baseline, 'after P1 ready');
  await expectLayoutB(page, { width: 1366, height: 768 }, 'one ready');

  // P1 directions browse the centre arena while P2 is still choosing.
  await page.keyboard.press('KeyA');
  await expect(page.locator('#arena-option-precinct-office')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');
  await page.keyboard.press('KeyD');
  await expect(page.locator('#arena-option-shopfront')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('У магазина');

  // Both ready: continuous state, enabled Start, same composition and rows.
  await page.locator('#versus-ready-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('.versus-select-portrait-p2 .versus-select-status')).toHaveText('✓ Готов');
  await expect(page.locator('.versus-select-instruction')).toHaveText('Бойцы готовы');
  await expect(page.locator('#versus-select h1')).toHaveText('ВЫБОР АРЕНЫ');
  await expect(page.locator('#arena-option-shopfront')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('У магазина');
  await expect(page.locator('#arena-start')).toBeEnabled();
  const enabledStart = await expectColor(page.locator('#arena-start'), 'backgroundColor');
  expect(enabledStart, 'enabled Start uses the amber action colour').toBe('rgb(228, 166, 76)');
  expect(disabledStart, 'disabled Start is visibly distinct').not.toBe(enabledStart);
  expectBoxesUnchanged(await boxes(page), baseline, 'after both ready');
  await expectLayoutB(page, { width: 1366, height: 768 }, 'both ready');

  // Back reopens the last confirmed fighter, keeps the other pick and the arena.
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#arena-option-shopfront')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('У магазина');
  await expect(page.locator('#versus-ready-p2')).toBeFocused();
  await expect(page.locator('#arena-start')).toBeDisabled();
  expectBoxesUnchanged(await boxes(page), baseline, 'after Back');

  // Re-confirm P2 and edit P1 instead: the shared tile drops P1's compatible marker, P2 stays ready.
  await page.locator('#versus-ready-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await page.locator('#versus-cancel-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-card-boxer .versus-select-mark-p1')).toHaveText('P1');
  await expect(page.locator('#arena-option-shopfront')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('У магазина');
  await expect(page.locator('#arena-start')).toBeDisabled();
  expectBoxesUnchanged(await boxes(page), baseline, 'editing P1');
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-option-shopfront')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-start')).toBeEnabled();

  // One explicit Start launches the previewed arena and lineup.
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'shopfront');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-worker');
  expect(errors).toEqual([]);
});

test('production CPU chooser updates the centre arena, shows CPU labels and launches with keyboard and pointer', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and pointer flow');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openProduction(page, 'ru', { width: 1366, height: 768 });
  await page.locator('#versus-mode-cpu').click();
  await settle(page);

  await expect(page.locator('#versus-seat-p2')).toBeDisabled();
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Боксёр');
  await expect(page.locator('.versus-select-portrait-p2')).toHaveAttribute('data-status', 'cpu');
  await expect(page.locator('#arena-preview-name')).toHaveText('Двор у участкового');
  await expectLayoutB(page, { width: 1366, height: 768 }, 'CPU opening');

  // The fresh mode focuses P1's nameplate; Enter joins through the keyboard group.
  await expect(page.locator('#versus-seat-p1')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await expect(page.locator('.versus-select-portrait-p2 .versus-select-status')).toHaveText('Выбирает');

  // CPU pick directions serve the device-free seat; its label and marker follow.
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-officer')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Участковый');
  await expect(page.locator('#versus-card-officer .versus-select-marks')).toContainText('CPU');
  await expect(page.locator('#versus-ready-p2')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('.versus-select-portrait-p2')).toHaveAttribute('data-status', 'ready');
  await expect(page.locator('.versus-select-portrait-p2 .versus-select-status')).toHaveText('✓ Готов');
  await expect(page.locator('.versus-select-instruction')).toHaveText('Бойцы готовы');
  await expect(page.locator('.versus-select-portrait-p1 .versus-select-seat-name')).toHaveText('Рабочий');
  await expect(page.locator('.versus-select-portrait-p2 .versus-select-seat-name')).toHaveText('Участковый');

  await page.locator('#arena-option-shopfront').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('У магазина');
  await expect(page.locator('#arena-preview > img')).toHaveAttribute('src', new RegExp(`shopfront-thumb\\.webp$`));
  await expect(page.locator('#arena-start')).toBeEnabled();
  await expectLayoutB(page, { width: 1366, height: 768 }, 'CPU both ready');
  await expectReachable(page, '#arena-back');
  await expectReachable(page, '#arena-start');
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'shopfront');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'worker-officer');
  expect(errors).toEqual([]);
});

test('touch production CPU visit reaches both selector rows, reveals the arena choice and launches', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch-enabled mobile project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
  })));
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.locator('#versus').tap();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').tap();
  await settle(page);
  await expect(page.locator('.versus-select-stage')).toBeVisible();
  await expect(page.locator('.versus-select-dock')).toBeVisible();
  await expect(page.locator('#versus-arena-section')).toBeVisible();
  await expectLayoutB(page, { width: 390, height: 844 }, 'touch CPU');

  await page.locator('#versus-seat-p1').tap();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'touch');
  await expect(page.locator('#versus-seat-p1 .versus-select-source')).toHaveText('Сенсор');
  await page.locator('#arena-option-precinct-office').tap();
  await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');
  await expect(page.locator('#arena-option-precinct-office')).toHaveAttribute('aria-pressed', 'true');
  const revealed = await page.locator('#arena-option-precinct-office').evaluate((element) => {
    const list = element.closest('#arena-choices')!.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return rect.left >= list.left - 1 && rect.right <= list.right + 1 && !!hit && element.contains(hit);
  });
  expect(revealed, 'tapped arena thumbnail scrolls inside its row').toBe(true);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');

  await page.locator('#versus-ready-p1').tap();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await page.locator('#versus-card-worker').tap();
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Рабочий');
  await page.locator('#versus-ready-p2').tap();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');
  await expect(page.locator('#arena-start')).toBeEnabled();
  await expectLayoutB(page, { width: 390, height: 844 }, 'touch CPU ready');
  for (const selector of ['#versus-exit', '#versus-seat-p1', '#versus-ready-p1', '#versus-ready-p2', '#arena-option-precinct-office', '#arena-back', '#arena-start']) {
    await expectReachable(page, selector);
  }
  await page.locator('#arena-start').tap();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-worker');
  expect(errors).toEqual([]);
});

test('emulated Standard pads drive the production layout B two-human visit without a pointer', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
    }));
    const make = (id: string, index: number) => ({
      id, index, connected: true, mapping: 'standard', timestamp: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const pads = [make('Xbox Wireless Controller', 0), make('DualSense Wireless Controller', 1)];
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => pads.filter(pad => pad.connected),
    });
    (window as unknown as PadsWindow).__pads = {
      setButton(slot, index, pressed) {
        const state = pads[slot]!.buttons[index]!;
        state.pressed = pressed;
        state.value = pressed ? 1 : 0;
      },
      connect(slot, connected) { pads[slot]!.connected = connected; },
    };
  });
  const press = async (slot: number, index: number): Promise<void> => {
    await page.evaluate(({ slot, index }) => (window as unknown as PadsWindow).__pads.setButton(slot, index, true), { slot, index });
    await page.waitForTimeout(80);
    await page.evaluate(({ slot, index }) => (window as unknown as PadsWindow).__pads.setButton(slot, index, false), { slot, index });
    await page.waitForTimeout(80);
  };
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i += 1) await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
  });

  await press(0, 0); // pad 1 joins P1
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(0, 0); // answers the mode row with Two Players
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'two');
  await press(0, 0); // P1 readies Boxer
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await press(1, 0); // pad 2 joins P2
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await press(1, 15); // P2 walks to Worker
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await expectLayoutB(page, { width: 1280, height: 720 }, 'pads one ready');
  await press(1, 0); // last fighter confirm opens the arena step without starting
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expectLayoutB(page, { width: 1280, height: 720 }, 'pads both ready');
  await expect(page.locator('#versus-card-worker .versus-select-marks')).toContainText('P2 ✓');
  await expect(page.locator('.versus-select-instruction')).toHaveText('Бойцы готовы');
  await expect(page.locator('#arena-preview-name')).toHaveText('Двор у участкового');
  await press(0, 15); // P1 pad walks the arena row to the second shipped arena
  await expect(page.locator('#arena-option-precinct-office')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');
  await expect(page.locator('#arena-start')).toBeEnabled();
  await expectReachable(page, '#arena-start');
  await press(0, 0); // one explicit Start
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-worker');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p1-device', 'pad:1');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-device', 'pad:2');
  expect(errors).toEqual([]);
});

test('viewport matrix keeps layout B rows readable and reachable in RU and EN, and reveals the selected arena', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix on the desktop project');
  test.setTimeout(180_000);
  const sizes: { width: number; height: number; locale: 'ru' | 'en' }[] = [
    { width: 320, height: 568, locale: 'ru' },
    { width: 390, height: 844, locale: 'en' },
    { width: 844, height: 390, locale: 'ru' },
    { width: 768, height: 1024, locale: 'ru' },
    { width: 1366, height: 768, locale: 'ru' },
    { width: 1920, height: 1080, locale: 'en' },
  ];
  for (const size of sizes) {
    const label = `${size.width}x${size.height} ${size.locale}`;
    await openProduction(page, size.locale, size);
    await page.locator('#versus-mode-two').click();
    await page.locator('#versus-seat-p1').click();
    await page.locator('#versus-card-boxer').click();
    await page.locator('#versus-seat-p2').click();
    await page.locator('#versus-card-officer').click();
    await page.locator('#versus-ready-p1').click();
    await settle(page);
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
    await expect(page.locator('.versus-select-instruction')).toHaveText(size.locale === 'en' ? 'Waiting for P2' : 'Ждём P2');

    // P1 keyboard directions reach the arena row and wrap around to the last entry.
    await page.keyboard.press('KeyA');
    await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '7');
    await expect(page.locator('#arena-option-random')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#arena-preview-name')).toHaveText(size.locale === 'en' ? 'Random arena' : 'Случайная арена');
    const rowOverflow = await page.locator('#arena-choices').evaluate(list => ({ scrollLeft: list.scrollLeft, overflows: list.scrollWidth > list.clientWidth + 1 }));
    if (rowOverflow.overflows) {
      await expect.poll(() => page.locator('#arena-choices').evaluate(list => list.scrollLeft)).toBeGreaterThan(0);
    } else {
      expect(rowOverflow.scrollLeft, `${label} shipped row fits without scrolling`).toBe(0);
    }
    const revealStates = await page.locator('#arena-option-random').evaluate((element) => {
      const list = element.closest('#arena-choices')!.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return {
        focused: document.activeElement === element,
        inside: rect.left >= list.left - 1 && rect.right <= list.right + 1 && rect.top >= list.top - 1 && rect.bottom <= list.bottom + 1,
        hit: !!hit && (hit === element || element.contains(hit)),
      };
    });
    expect(revealStates, `${label} Random scrolls into view`).toEqual({ focused: true, inside: true, hit: true });

    // Reach the longest shipped arena label of the locale and check the detail title.
    const target = size.locale === 'en' ? { id: 'mfc-queue', name: 'Public Services Center Queue' } : { id: 'mfc-manager-office', name: 'Кабинет начальника МФЦ' };
    const targetIndex = size.locale === 'en' ? 4 : 6;
    for (let step = 0; step < 8; step += 1) {
      const current = Number(await page.locator('#versus-select').getAttribute('data-arena-cursor'));
      if (current === targetIndex) break;
      await page.keyboard.press('KeyA');
      await expect.poll(async () => Number(await page.locator('#versus-select').getAttribute('data-arena-cursor'))).not.toBe(current);
    }
    await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', String(targetIndex));
    await expect(page.locator(`#arena-option-${target.id}`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator(`#arena-option-${target.id}`)).toHaveText(target.name);
    await expect(page.locator('#arena-preview-name')).toHaveText(target.name);
    await expect(page.locator('.versus-arena-caption-label')).toHaveText(size.locale === 'en' ? 'Arena' : 'Арена');
    await expect(page.locator('.versus-select-portrait-p2 .versus-select-seat-name')).toHaveText(size.locale === 'en' ? 'Officer' : 'Участковый');
    const selectedRevealed = await page.locator(`#arena-option-${target.id}`).evaluate((element) => {
      const list = element.closest('#arena-choices')!.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      return rect.left >= list.left - 1 && rect.right <= list.right + 1;
    });
    expect(selectedRevealed, `${label} longest selected arena scrolls into view`).toBe(true);

    await expectLayoutB(page, size, label);
    for (const selector of ['#versus-exit', '#versus-seat-p1', '#versus-seat-p2', '#versus-ready-p1', '#versus-cancel-p1', `#arena-option-${target.id}`, '#arena-back']) {
      await expectReachable(page, selector);
    }
    for (const selector of ['#arena-start', '.versus-select-instruction', `#arena-option-${target.id}`, '#arena-preview-name']) {
      const fontSize = await page.locator(selector).first().evaluate(element => parseFloat(getComputedStyle(element).fontSize));
      expect(fontSize, `${label} ${selector} font size`).toBeGreaterThanOrEqual(16);
    }
    await expect(page.locator('#arena-start')).toBeDisabled();
    await page.locator('#versus-ready-p2').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
    await expect(page.locator('.versus-select-instruction')).toHaveText(size.locale === 'en' ? 'Fighters ready' : 'Бойцы готовы');
    await expect(page.locator(`#arena-option-${target.id}`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#arena-preview-name')).toHaveText(target.name);
    await expect(page.locator('#arena-start')).toBeEnabled();
    await expectReachable(page, '#arena-start');
    await expectLayoutB(page, size, `${label} ready`);
  }
});

test('rotation while P1 is locked preserves picks, arena, layout and focus; 200% zoom keeps controls reachable', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix on the desktop project');
  test.setTimeout(150_000);
  await openProduction(page, 'ru', { width: 390, height: 844 });
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'false');
  await page.keyboard.press('KeyD');
  await expect(page.locator('#arena-option-precinct-office')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');
  await expect(page.locator('#arena-option-precinct-office')).toBeFocused();
  await settle(page);
  await expectLayoutB(page, { width: 390, height: 844 }, 'portrait locked');

  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(() => page.evaluate(() => {
    const preview = document.querySelector('#arena-preview')!.getBoundingClientRect();
    const p1 = document.querySelector('.versus-select-portrait-p1')!.getBoundingClientRect();
    return p1.right <= preview.left + 1;
  })).toBe(true);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-card-boxer .versus-select-mark-p1')).toContainText('P1 ✓');
  await expect(page.locator('#versus-card-worker .versus-select-mark-p2')).toHaveText('P2');
  await expect(page.locator('#arena-option-precinct-office')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#arena-option-precinct-office')).toBeFocused();
  await expectReachable(page, '#arena-option-precinct-office');
  await expectReachable(page, '#arena-back');
  await expectReachable(page, '#arena-start');
  await expectLayoutB(page, { width: 844, height: 390 }, 'landscape locked');

  await page.setViewportSize({ width: 390, height: 844 });
  await expectLayoutB(page, { width: 390, height: 844 }, 'portrait again');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#arena-option-precinct-office')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#arena-option-precinct-office')).toBeFocused();
  await expectReachable(page, '#arena-option-precinct-office');
  await page.locator('#versus-ready-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');
  await expect(page.locator('#arena-start')).toBeEnabled();
  await expectReachable(page, '#arena-start');
  await expectLayoutB(page, { width: 390, height: 844 }, 'portrait both ready');

  // 200% zoom equivalents: 390x844 -> 195x422 and 1366x768 -> 683x384.
  for (const size of [{ width: 683, height: 384 }, { width: 195, height: 422 }]) {
    const label = `zoom ${size.width}x${size.height}`;
    await openProduction(page, 'ru', size);
    await page.locator('#versus-mode-cpu').click();
    await page.locator('#versus-seat-p1').click();
    await page.locator('#versus-ready-p1').click();
    await page.locator('#versus-ready-p2').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
    for (let step = 0; step < 2; step += 1) {
      const current = Number(await page.locator('#versus-select').getAttribute('data-arena-cursor'));
      await page.keyboard.press('KeyD');
      await expect.poll(async () => Number(await page.locator('#versus-select').getAttribute('data-arena-cursor'))).not.toBe(current);
    }
    await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '2');
    await expect(page.locator('#arena-preview-name')).toHaveText('У магазина');
    await expect(page.locator('#arena-option-shopfront')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
    await expectLayoutB(page, size, label);
    for (const selector of ['#versus-exit', '#versus-seat-p1', '#versus-card-boxer', '#arena-option-shopfront', '#arena-back', '#arena-start']) {
      await expectReachable(page, selector);
    }
    await expect(page.locator('#arena-option-shopfront')).toBeFocused();
  }

  // Root text enlargement leaves the chooser usable and the helper text scaled.
  await openProduction(page, 'ru', { width: 390, height: 844 });
  await page.locator('#versus-mode-two').click();
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
  const helpSize = await page.locator('.versus-select-help').evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  expect(helpSize).toBeGreaterThanOrEqual(32);
  await expectLayoutB(page, { width: 390, height: 844 }, 'root text 200%');
  await expectReachable(page, '#versus-exit');
  await expectReachable(page, '#versus-seat-p1');
});

test('longer arena catalog scrolls inside the row and keeps the selected item visible at desktop and portrait', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix on the desktop project');
  test.setTimeout(120_000);
  for (const size of [{ width: 1366, height: 768 }, { width: 768, height: 1024 }]) {
    await openFixture(page, 'many', 'ru');
    await page.setViewportSize(size);
    await page.locator('#versus-mode-cpu').click();
    await page.locator('#versus-seat-p1').click();
    await page.locator('#versus-ready-p1').click();
    await page.locator('#versus-card-worker').click();
    await page.locator('#versus-ready-p2').click();
    await expect(page.locator('#arena-choices button')).toHaveCount(9);
    const before = await page.locator('#arena-choices').evaluate(list => ({
      scrollLeft: list.scrollLeft, scrollWidth: list.scrollWidth, clientWidth: list.clientWidth,
    }));
    expect(before.scrollWidth, `${size.width}x${size.height} longer catalog overflows only its row`).toBeGreaterThan(before.clientWidth);
    await expectLayoutB(page, size, `${size.width}x${size.height} longer catalog`);
    await expectReachable(page, '#arena-start');
    await page.keyboard.press('KeyA');
    await expect(page.locator('#versus-select')).toHaveAttribute('data-arena-cursor', '8');
    await expect(page.locator('#arena-option-random')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => page.locator('#arena-choices').evaluate(list => list.scrollLeft)).toBeGreaterThan(0);
    const revealed = await page.locator('#arena-option-random').evaluate((element) => {
      const list = element.closest('#arena-choices')!.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return rect.left >= list.left - 1 && rect.right <= list.right + 1 && !!hit && element.contains(hit) && document.activeElement === element;
    });
    expect(revealed, `${size.width}x${size.height} Random revealed`).toBe(true);
    await expect(page.locator('#arena-preview-name')).toHaveText('Случайная арена');
    await expectNoPageOverflow(page, `${size.width}x${size.height} longer catalog`);
  }
});

test('unavailable portrait and arena art fall back to localized labels without blocking selection or launch', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix on the desktop project');
  test.setTimeout(120_000);
  await page.route('**/art/fight/boxer-0.webp', route => route.abort());
  await page.route('**/art/fight/shopfront-thumb.webp', route => route.abort());
  const cases = [
    { locale: 'ru' as const, unavailable: 'Изображение недоступно', noImage: 'Нет фото', shopfront: 'У магазина', precinct: 'Кабинет участкового' },
    { locale: 'en' as const, unavailable: 'Art unavailable', noImage: 'No image', shopfront: 'Outside the Shop', precinct: "Officer's Office" },
  ];
  for (const entry of cases) {
    await openProduction(page, entry.locale, { width: 1366, height: 768 });
    await page.locator('#versus-mode-two').click();
    await page.locator('#versus-seat-p1').click();
    await page.locator('#versus-card-boxer').click();
    await expect(page.locator('.versus-select-portrait-p1 .versus-select-art-fallback')).toHaveText(entry.unavailable);
    await expect(page.locator('#versus-card-boxer .versus-select-card-fallback')).toHaveText(entry.noImage);
    await page.locator('#arena-option-shopfront').click();
    await expect(page.locator('#arena-preview')).toHaveAttribute('data-art', 'missing');
    await expect(page.locator('#arena-preview .versus-arena-fallback')).toHaveText(entry.unavailable);
    await expect(page.locator('#arena-preview-name')).toHaveText(entry.shopfront);
    await expect(page.locator('#arena-option-shopfront .versus-arena-choice-fallback')).toHaveText(entry.noImage);
    await expectLayoutB(page, { width: 1366, height: 768 }, `fallback ${entry.locale}`);
    await page.locator('#arena-option-precinct-office').click();
    await expect(page.locator('#arena-preview')).toHaveAttribute('data-art', 'ready');
    await expect(page.locator('#arena-preview .versus-arena-fallback')).toHaveCount(0);
    await expect(page.locator('#arena-preview-name')).toHaveText(entry.precinct);
    await page.locator('#versus-seat-p2').click();
    await page.locator('#versus-ready-p1').click();
    await page.locator('#versus-ready-p2').click();
    await expect(page.locator('#arena-start')).toBeEnabled();
    await expectReachable(page, '#arena-start');
  }
});
