import { expect, test, type Page } from '@playwright/test';
import { devTools } from '../src/game/dev-tools.ts';

/**
 * Issue #320: every DEV page and the scene viewer keep an explicit, reachable
 * way home, and share one Escape contract. The table walks all six direct URLs;
 * a second table walks the workshop (DEV menu) routes. The first Escape goes to
 * the page's real inner layer; Escape from a field does nothing; at the top
 * level Escape only shows the local return actions and never navigates by
 * itself, so leaving never depends on browser history.
 */

interface Row {
  name: string;
  url: string;
  /** A real field of the page: Escape aimed into it must do nothing. */
  field: string;
  /** A neutral text element to move the focus off a field or control. */
  neutral: string;
  /** The preserved text transition next to the way home. */
  kept: { selector: string; text: string };
  /** Request glob whose failure must not hide the way home. */
  art: string;
  /** Opens the page's real inner layer with a real pointer press. */
  layer?: {
    /** Environment the layer needs before the first navigation. */
    init?(page: Page): Promise<void>;
    open(page: Page): Promise<void>;
    expectOpen(page: Page): Promise<void>;
    expectClosed(page: Page): Promise<void>;
  };
}

const panel = (page: Page) => page.locator('#return-panel');
const panelActions = (page: Page) => panel(page).locator('a');
const homeLink = (page: Page) => page.locator('#home-link');

/** The panel is mounted by the page bootstrap; Escape before that is lost. */
async function expectPanelWired(page: Page): Promise<void> {
  await expect(panel(page)).toBeAttached();
}

async function expectReachable(page: Page, selector: string): Promise<void> {
  const inside = await page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) throw new Error(`Missing ${sel}`);
    const box = element.getBoundingClientRect();
    const onScreen = box.top >= -0.5 && box.left >= -0.5
      && box.bottom <= innerHeight + 0.5 && box.right <= innerWidth + 0.5;
    const center = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return onScreen && !!center && (center === element || element.contains(center));
  }, selector);
  expect(inside, `${selector} is on screen and not covered`).toBe(true);
}

async function expectMenu(page: Page): Promise<void> {
  await page.waitForURL((url) => url.pathname.endsWith('/index.html'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#new-game')).toBeVisible();
}

async function expectEscapePanel(page: Page): Promise<void> {
  await expect(panel(page)).toBeVisible();
  await expect(panelActions(page).first()).toBeFocused();
  await expect(panelActions(page).first()).toHaveText('В МЕНЮ ↗');
}

const rows: Row[] = [
  {
    name: 'scenes viewer',
    url: './scenes.html',
    field: '#mode-select',
    neutral: '#title',
    kept: { selector: '.masthead-nav a[href="./game.html"]', text: 'Играть' },
    art: '**/*.webp',
    layer: {
      // The in-window expansion is the page's own layer; native fullscreen keeps the browser Escape.
      init: async (page) => {
        await page.addInitScript(() => {
          HTMLElement.prototype.requestFullscreen = function () {
            return Promise.reject(new TypeError('fullscreen is blocked by the test'));
          };
        });
      },
      open: async (page) => page.locator('#fullscreen').click(),
      expectOpen: async (page) => expect(page.locator('#player')).toHaveClass(/is-expanded/),
      expectClosed: async (page) => expect(page.locator('#player')).not.toHaveClass(/is-expanded/),
    },
  },
  {
    name: 'animation viewer',
    url: './animations.html',
    field: '#viewer-char',
    neutral: '#viewer-status',
    kept: { selector: 'a.prototype', text: 'К БОЮ ↗' },
    art: '**/art/fight/manifest.json',
    layer: {
      open: async (page) => page.locator('#viewer-reference > summary').click(),
      expectOpen: async (page) => expect(page.locator('#viewer-reference')).toHaveAttribute('open', ''),
      expectClosed: async (page) => expect(page.locator('#viewer-reference')).not.toHaveAttribute('open', ''),
    },
  },
  {
    name: 'replay',
    url: './replay.html',
    field: '#replay-file',
    neutral: '.lead h1',
    kept: { selector: 'a.back', text: 'К БОЮ ↗' },
    art: '**/art/fight/manifest.json',
  },
  {
    name: 'camera lab',
    url: './camera-lab.html',
    field: '#scenario',
    neutral: '.lead h1',
    kept: { selector: 'a.back', text: 'К БОЮ ↗' },
    art: '**/art/fight/manifest.json',
    layer: {
      open: async (page) => page.locator('details.lab-panel > summary').click(),
      expectOpen: async (page) => expect(page.locator('details.lab-panel')).toHaveAttribute('open', ''),
      expectClosed: async (page) => expect(page.locator('details.lab-panel')).not.toHaveAttribute('open', ''),
    },
  },
  {
    name: 'lighting lab',
    url: './lighting-lab.html',
    field: '#scenario',
    neutral: '.lead h1',
    kept: { selector: 'a.back', text: 'К БОЮ ↗' },
    art: '**/art/fight/manifest.json',
    layer: {
      open: async (page) => page.locator('details.lab-panel > summary').click(),
      expectOpen: async (page) => expect(page.locator('details.lab-panel')).toHaveAttribute('open', ''),
      expectClosed: async (page) => expect(page.locator('details.lab-panel')).not.toHaveAttribute('open', ''),
    },
  },
  {
    name: 'getup lab',
    url: './getup-lab.html',
    field: '#scenario',
    neutral: '.lead h1',
    kept: { selector: 'a.back', text: 'К БОЮ ↗' },
    art: '**/art/fight/manifest.json',
    layer: {
      open: async (page) => page.locator('details.lab-panel > summary').click(),
      expectOpen: async (page) => expect(page.locator('details.lab-panel')).toHaveAttribute('open', ''),
      expectClosed: async (page) => expect(page.locator('details.lab-panel')).not.toHaveAttribute('open', ''),
    },
  },
];

test.describe('the masthead way home', () => {
  for (const row of rows) {
    for (const [width, height] of [[320, 568], [1366, 768]] as const) {
      test(`${row.name} at ${width}x${height}: the home link opens the game menu without history`, async ({ page }, info) => {
        test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
        if (row.url === './lighting-lab.html') test.setTimeout(120_000);
        await page.setViewportSize({ width, height });
        await page.goto(row.url);
        const home = homeLink(page);
        await expect(home).toBeVisible();
        await expect(home).toHaveAttribute('href', './index.html');
        await expectReachable(page, '#home-link');
        await expect(page.locator(row.kept.selector)).toHaveText(row.kept.text);
        await home.click();
        await expectMenu(page);
      });
    }
  }
});

test.describe('the Escape contract', () => {
  for (const row of rows) {
    test(`${row.name}: the first Escape closes the page's own layer, the next one shows the return actions`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop' || !row.layer, 'compact viewport layer route');
      if (row.url === './lighting-lab.html') test.setTimeout(120_000);
      await page.setViewportSize({ width: 390, height: 844 });
      await row.layer!.init?.(page);
      await page.goto(row.url);
      await expectPanelWired(page);
      await row.layer!.open(page);
      await row.layer!.expectOpen(page);

      const before = page.url();
      await page.keyboard.press('Escape');
      await row.layer!.expectClosed(page);
      await expect(panel(page)).toBeHidden();
      expect(page.url(), 'one Escape never leaves the page').toBe(before);

      // The layer's control may keep the focus; a real press lands on the page.
      await page.locator(row.neutral).click();
      await page.keyboard.press('Escape');
      await expectEscapePanel(page);
      await page.keyboard.press('Escape');
      await expect(panel(page)).toBeHidden();
    });

    test(`${row.name}: Escape from a field does nothing, the top level shows the return actions`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop field route');
      if (row.url === './lighting-lab.html') test.setTimeout(120_000);
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto(row.url);
      await expectPanelWired(page);
      await page.locator(row.field).focus();
      await page.keyboard.press('Escape');
      await expect(panel(page)).toBeHidden();
      expect(page.url(), 'Escape in a field never navigates').toContain(row.url.slice(1));

      // The focus leaves the field the way a real user moves it.
      await page.locator(row.neutral).click();
      await page.keyboard.press('Escape');
      await expectEscapePanel(page);
      await page.keyboard.press('Enter');
      await expectMenu(page);
    });

    test(`${row.name}: the pointer chooses a return action from the panel`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop pointer route');
      if (row.url === './lighting-lab.html') test.setTimeout(120_000);
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(row.url);
      await expectPanelWired(page);
      await page.keyboard.press('Escape');
      await expectEscapePanel(page);
      await panelActions(page).nth(1).click();
      if (row.name === 'scenes viewer') {
        await page.waitForURL((url) => url.pathname.endsWith('/game.html'));
      } else {
        await page.waitForURL((url) => url.pathname.endsWith('/fight.html'));
      }
    });

    test(`${row.name}: a failed art load keeps the way home and the return actions`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop art failure');
      await page.setViewportSize({ width: 320, height: 568 });
      await page.route(row.art, (route) => route.abort());
      await page.goto(row.url);
      await expect(homeLink(page)).toBeVisible();
      await expectReachable(page, '#home-link');
      await expectPanelWired(page);
      await page.keyboard.press('Escape');
      await expectEscapePanel(page);
      await page.keyboard.press('Enter');
      await expectMenu(page);
    });
  }
});

test.describe('the Escape autorepeat contract (issue #351)', () => {
  /** One OS autorepeat keydown for a key that is still physically held. */
  const repeatEscape = (page: Page) => page.evaluate(() =>
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true })));

  for (const row of rows) {
    test(`${row.name}: holding Escape opens the panel once, release and fresh presses act one by one`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop hold route');
      if (row.url === './lighting-lab.html') test.setTimeout(120_000);
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto(row.url);
      await expectPanelWired(page);
      await homeLink(page).focus();

      // The press opens the panel; the held key's autorepeat must not close it.
      await page.keyboard.down('Escape');
      await expectEscapePanel(page);
      await repeatEscape(page);
      await expectEscapePanel(page);
      await page.keyboard.up('Escape');

      // A separate press closes it and hands the focus back to the header link.
      await page.keyboard.press('Escape');
      await expect(panel(page)).toBeHidden();
      await expect(homeLink(page)).toBeFocused();

      // One fresh press after the release performs the next ordinary action.
      await page.keyboard.press('Escape');
      await expectEscapePanel(page);
      await page.keyboard.press('Escape');
      await expect(panel(page)).toBeHidden();
    });

    test(`${row.name}: an autorepeat never jumps the closed inner layer nor opens the panel`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop' || !row.layer, 'compact viewport layer route');
      if (row.url === './lighting-lab.html') test.setTimeout(120_000);
      await page.setViewportSize({ width: 390, height: 844 });
      await row.layer!.init?.(page);
      await page.goto(row.url);
      await expectPanelWired(page);
      await row.layer!.open(page);
      await row.layer!.expectOpen(page);

      await page.keyboard.down('Escape');
      await row.layer!.expectClosed(page);
      await repeatEscape(page);
      await row.layer!.expectClosed(page);
      await expect(panel(page)).toBeHidden();
      await page.keyboard.up('Escape');

      await page.keyboard.press('Escape');
      await expectEscapePanel(page);
      await page.keyboard.press('Escape');
      await expect(panel(page)).toBeHidden();
    });

    test(`${row.name}: a field keeps its Escape, the held key's autorepeat stays out of the page`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop field route');
      if (row.url === './lighting-lab.html') test.setTimeout(120_000);
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto(row.url);
      await expectPanelWired(page);
      await page.locator(row.field).focus();
      await page.keyboard.press('Escape');
      await expect(panel(page)).toBeHidden();
      await repeatEscape(page);
      await expect(panel(page)).toBeHidden();
      expect(page.url(), 'Escape in a field never navigates').toContain(row.url.slice(1));
    });
  }

  for (const host of [rows.find((entry) => entry.name === 'replay')!, rows.find((entry) => entry.name === 'scenes viewer')!]) {
    test(`${host.name}: native fullscreen keeps the browser-owned Escape, an autorepeat does not leak`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop guard route');
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto(host.url);
      await expectPanelWired(page);
      await page.evaluate(() => {
        Object.defineProperty(document, 'fullscreenElement', {
          configurable: true,
          get: () => document.documentElement,
        });
      });
      await page.keyboard.down('Escape');
      await expect(panel(page)).toBeHidden();
      await repeatEscape(page);
      await expect(panel(page)).toBeHidden();
      await page.keyboard.up('Escape');

      // Back out of the simulated fullscreen: a fresh press acts normally.
      await page.evaluate(() => {
        Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => null });
      });
      await page.keyboard.press('Escape');
      await expectEscapePanel(page);
      await page.keyboard.press('Escape');
      await expect(panel(page)).toBeHidden();
    });
  }
});

test.describe('the workshop route', () => {
  for (const tool of devTools.filter((entry) => entry.href !== './fight.html')) {
    test(`${tool.key}: open from the DEV menu, leave through the Escape panel`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'desktop workshop route');
      if (tool.key === 'lighting') test.setTimeout(120_000);
      await page.setViewportSize({ width: 1366, height: 768 });
      await page.goto('./');
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
      await page.locator('#dev-tools').click();
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'dev');
      await page.locator(`#dev-${tool.key}`).click();
      await page.waitForURL((url) => url.pathname.endsWith(tool.href!.slice(1)));
      await expectPanelWired(page);
      await page.keyboard.press('Escape');
      await expectEscapePanel(page);
      await panelActions(page).first().click();
      await expectMenu(page);
    });
  }
});

test.describe('touch input', () => {
  test.use({ hasTouch: true });

  test('a tap on the home link opens the game menu from a lab', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'mobile touch route');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('./lighting-lab.html');
    await homeLink(page).tap();
    await expectMenu(page);
  });
});
