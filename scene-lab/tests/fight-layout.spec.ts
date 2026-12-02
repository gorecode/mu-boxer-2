import { expect, test, type Page } from '@playwright/test';

const FIGHT = './fight.html?renderScale=0.25';

/** Primary actions named by the issue: directions, block, both hands and both legs. */
const PRIMARY = ['left', 'right', 'down', 'up', 'block', 'light', 'heavy', 'leadKick', 'rearKick'] as const;
const action = (name: string) => `[data-input="${name}"]`;

interface Box {
  top: number; bottom: number; left: number; right: number; width: number; height: number;
  innerWidth: number; innerHeight: number; scrollY: number; pageWidth: number;
}

async function box(page: Page, selector: string): Promise<Box> {
  return page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) throw new Error(`Missing ${sel}`);
    const r = element.getBoundingClientRect();
    return {
      top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height,
      innerWidth: window.innerWidth, innerHeight: window.innerHeight, scrollY: window.scrollY,
      pageWidth: document.documentElement.scrollWidth,
    };
  }, selector);
}

/** Fully on screen, including the right edge, and no horizontal page overflow. */
async function expectOnScreen(page: Page, selector: string): Promise<void> {
  const r = await box(page, selector);
  expect(r.top, `${selector} top`).toBeGreaterThanOrEqual(-0.5);
  expect(r.bottom, `${selector} bottom`).toBeLessThanOrEqual(r.innerHeight + 0.5);
  expect(r.left, `${selector} left`).toBeGreaterThanOrEqual(-0.5);
  expect(r.right, `${selector} right`).toBeLessThanOrEqual(r.innerWidth + 0.5);
  expect(r.pageWidth, `${selector} horizontal overflow`).toBeLessThanOrEqual(r.innerWidth);
}

/** The centre is inside the viewport and hit-testing reaches the element itself. */
async function expectReachable(page: Page, selector: string): Promise<void> {
  const reachable = await page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) return false;
    const r = element.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === element || element.contains(hit));
  }, selector);
  expect(reachable, `${selector} must be reachable`).toBe(true);
}

async function openFight(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto(FIGHT);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#start').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
}

const number = async (page: Page, key: string) => Number(await page.locator('#arena').getAttribute(`data-${key}`));

test('the arena, HUD, pause and primary input share the first screen at every accepted viewport', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(180_000);
  const sizes = [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [width, height] of sizes) {
    await openFight(page, width, height);
    expect(await page.evaluate(() => window.scrollY), `${width}x${height} starts at the top`).toBe(0);

    const screen = await box(page, '.fight-screen');
    expect(screen.bottom, `${width}x${height} fight screen`).toBeLessThanOrEqual(height + 1);
    const arena = await box(page, '.arena-shell');
    const ratio = width <= 600 ? 16 / 10 : 16 / 9;
    expect(arena.width / arena.height, `${width}x${height} arena keeps its proportion`).toBeCloseTo(ratio, 1);
    for (const selector of ['.arena-shell', '#timer', '#player-health', '#worker-health', '#pause']) {
      await expectOnScreen(page, selector);
    }
    await expectReachable(page, '#pause');

    const toolbar = await box(page, '.toolbar');
    if (height <= 620 && width > height) {
      expect(arena.right, `${width}x${height} arena ends beside the pause bar`).toBeLessThanOrEqual(toolbar.left + 1);
    } else {
      expect(arena.bottom, `${width}x${height} arena ends above the pause bar`).toBeLessThanOrEqual(toolbar.top + 1);
    }

    if (width <= 900) {
      const touch = await box(page, '.touch-controls');
      expect(toolbar.bottom, `${width}x${height} pause bar ends above the controls`).toBeLessThanOrEqual(touch.top + 1);
      for (const name of PRIMARY) {
        await expectOnScreen(page, action(name));
        await expectReachable(page, action(name));
        expect((await box(page, action(name))).height, `${name} touch target`).toBeGreaterThanOrEqual(44);
      }
      await expect(page.locator('.quick-keys')).toBeHidden();
      if (width <= 600) {
        const instruction = await page.locator('.instructions .control-group small').first().evaluate(
          element => Number.parseFloat(getComputedStyle(element).fontSize),
        );
        expect(instruction, 'phone instructions stay readable').toBeGreaterThanOrEqual(16);
      }
    } else {
      await expect(page.locator('.touch-controls')).toBeHidden();
      await expect(page.locator('.quick-keys')).toBeVisible();
    }
    expect((await box(page, 'body')).pageWidth, `${width}x${height} no horizontal scroll`).toBeLessThanOrEqual(width);

    if (width <= 600) {
      // Phones turn the pause card into a viewport modal instead of clipping it inside the smaller arena.
      await page.keyboard.press('Escape');
      await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
      for (const selector of ['#pause-card', '#resume', '#pause-guide', '#pause-restart', '#fight-export']) {
        await expectOnScreen(page, selector);
      }
      await expectReachable(page, '#pause-guide');
      await page.locator('#resume').click();
      await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
    }
    await page.screenshot({ path: info.outputPath(`fight-first-screen-${width}x${height}.png`) });
  }
});

test('a held touch direction survives rotation and is released by pointercancel; pause and guide stay reachable', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(180_000);
  await page.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(FIGHT);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-02T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  const right = page.locator(action('right'));
  const pointer = (pointerId: number) => ({ pointerId, pointerType: 'touch', isPrimary: pointerId === 11, button: 0, buttons: 1 });
  await right.dispatchEvent('pointerdown', pointer(11));
  await page.clock.runFor(150);
  const before = await number(page, 'player-x');
  await expect(right).toHaveClass(/active/);

  // Rotate the open screen: the arena and every primary action stay on it.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(50);
  for (const name of PRIMARY) {
    await expectOnScreen(page, action(name));
    await expectReachable(page, action(name));
  }
  await expectOnScreen(page, '.arena-shell');
  await expectReachable(page, '#pause');
  expect(await number(page, 'player-x')).toBeGreaterThan(before);

  // The browser's cancel during the hold must stop the fighter and clear the highlight.
  await right.dispatchEvent('pointercancel', pointer(11));
  const stopped = await number(page, 'player-x');
  await page.clock.runFor(300);
  expect(await number(page, 'player-x')).toBeCloseTo(stopped, 0);
  await expect(right).not.toHaveClass(/active/);

  // Pause, guide and back to the fight using real keys and clicks.
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expectOnScreen(page, '#pause-card');
  await expectReachable(page, '#pause-guide');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await page.locator('#guide-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
});

test('reference, extra macros and the DEV editor live in the document below the fight screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(180_000);
  await openFight(page, 1366, 768);

  const structure = await page.evaluate(() => {
    const screen = document.querySelector('.fight-screen')!;
    const extras = document.querySelector('.fight-extras')!;
    const all = (root: Element) => [...root.querySelectorAll('[id], [data-i18n]')].map(node => node.id || node.getAttribute('data-i18n'));
    const screenIds = [...screen.querySelectorAll('[id]')].map(node => node.id);
    const extrasIds = [...extras.querySelectorAll('[id]')].map(node => node.id);
    return {
      screen: [...screen.children].map(node => node.className || node.id),
      screenIds,
      extrasIds,
      trainingModeInExtras: extras.contains(document.querySelector('#training-mode')),
      instructionsInExtras: extras.contains(document.querySelector('.instructions')),
      trainingHidden: document.querySelector<HTMLElement>('#training-panel')!.hidden,
      extraMovesClosed: !document.querySelector<HTMLDetailsElement>('.extra-moves')!.open,
      labelled: all(document.body),
    };
  });
  expect(structure.screen[0]).toBe('masthead');
  expect(structure.screen).toEqual(expect.arrayContaining(['arena-slot', 'toolbar', 'quick-keys']));
  expect(structure.screenIds).toEqual(expect.arrayContaining(['arena', 'timer', 'pause']));
  expect(structure.screenIds).not.toContain('training-panel');
  expect(structure.screenIds).not.toContain('block-help');
  expect(structure.extrasIds).toEqual(expect.arrayContaining(['training-panel', 'block-help']));
  expect(structure.trainingModeInExtras).toBe(true);
  expect(structure.instructionsInExtras).toBe(true);
  expect(structure.trainingHidden).toBe(true);
  expect(structure.extraMovesClosed).toBe(true);
  expect(structure.labelled).toEqual(expect.arrayContaining(['hud:controls.quick', 'hud:touch.moreMoves']));

  const screen = await box(page, '.fight-screen');
  expect((await box(page, '.instructions')).top).toBeGreaterThanOrEqual(screen.bottom - 1);

  // The extra macros keep every action, expand in place, and keep 44 px targets.
  await page.locator('.extra-moves summary').click();
  await expect(page.locator('.extra-moves')).toHaveJSProperty('open', true);
  for (const name of ['crouchKick', 'crouchSweep', 'doublePiston', 'heelSlide', 'ram', 'counter', 'long', 'overhand', 'backfist']) {
    await expect(page.locator(`.extra-technique-controls ${action(name)}`)).toBeVisible();
    expect((await box(page, `.extra-technique-controls ${action(name)}`)).height).toBeGreaterThanOrEqual(44);
  }

  // Enabling training opens the editor next to its own toggle; disabling hides it and returns to the arena.
  await page.locator('#training-mode').check();
  await expect(page.locator('#training-panel')).toBeVisible();
  await expect(page.locator('#training-panel')).toHaveJSProperty('open', true);
  await expect(page.locator('#edit-preview')).toBeVisible();
  await page.locator('#training-mode').uncheck();
  await expect(page.locator('#training-panel')).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectReachable(page, '#pause');

  // The same page speaks English without changing the fight screen contract.
  await page.locator('#fight-lang-en').click();
  await expect(page.locator('.extra-moves summary')).toHaveText('MORE MOVES');
  await expect(page.locator('.quick-keys')).toContainText('A / D');
  await expect(page.locator('.quick-keys')).toContainText('ESC');
  await expect(page.locator(action('light'))).toHaveText('STRIKE');
});

test('the 200% desktop-zoom viewport keeps the arena, pause and primary actions usable', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(120_000);
  await openFight(page, 683, 384);
  for (const selector of ['.arena-shell', '#timer', '#pause']) await expectOnScreen(page, selector);
  await expectReachable(page, '#pause');
  await expectReachable(page, '.arena-shell');
  for (const name of PRIMARY) {
    await expectOnScreen(page, action(name));
    await expectReachable(page, action(name));
  }
  await page.screenshot({ path: info.outputPath('fight-zoom-200.png') });
});
