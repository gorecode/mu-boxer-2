import { expect, test, type Locator, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { harness } from '../browser-harness.ts';
import { installPad, press } from './gamepad-helpers.ts';
import { skipIntro } from './cutscene-input.ts';
import { confirmArenaStep } from './versus-arena-step.ts';
import { delayExclusiveSettingsLock, readCommittedSettingsJson } from './settings-storage.ts';

const origin = harness.previewBase;
const gameUrl = `${origin}/game.html`;
const body = (page: Page) => page.locator('body');
const duration = (id: string) => scenes.find((scene) => scene.id === id)!.duration;
const settingsJson = (page: Page) => readCommittedSettingsJson(page);
const legacyLocale = (page: Page) => page.evaluate(() => localStorage.getItem('mu-boxer.locale'));
const rawSettings = (page: Page) => page.evaluate(() => localStorage.getItem('mu-boxer.settings'));
const pendingMarker = (page: Page) => page.evaluate(() => localStorage.getItem('mu-boxer.locale.pending'));

async function toMenu(page: Page): Promise<void> {
  await page.goto(gameUrl);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

async function openSettings(page: Page): Promise<void> {
  await page.locator('#settings').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
  await expect(page.locator('#settings-screen')).toBeVisible();
}

async function setTab(page: Page, tab: 'game' | 'controls' | 'dev'): Promise<void> {
  await page.locator(`#settings-tab-${tab}`).click();
  await expect(page.locator(`#settings-tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator(`#settings-panel-${tab}`)).toBeVisible();
  for (const other of ['game', 'controls', 'dev'].filter(name => name !== tab)) {
    await expect(page.locator(`#settings-panel-${other}`)).toHaveCount(0);
  }
}

interface Box { left: number; top: number; right: number; bottom: number }
interface SettingsTarget extends Box {
  id: string;
  width: number;
  height: number;
  missed: string[];
  clipped: string[];
  cutSideways: boolean;
  visible: Box;
}
interface SettingsMeasurement {
  targets: SettingsTarget[];
  boxes: Record<string, Box>;
  scrollTop: { screen: number; panel: number; body: number };
  viewport: { width: number; height: number };
  overflow: string[];
  collisions: string[];
  tabs: { id: string; labelFits: boolean; fontSize: number }[];
}

// For positioned overlays, skip scroll containers below the containing block.
async function measureSettings(page: Page, ids: string[]): Promise<SettingsMeasurement> {
  return page.evaluate((wanted) => {
    const describe = (node: Element): string => node.id ? `#${node.id}`
      : node.className ? `.${String(node.className).trim().split(/\s+/).join('.')}` : node.tagName.toLowerCase();
    const fixedContainingBlock = (el: HTMLElement): boolean => {
      const style = getComputedStyle(el);
      return style.transform !== 'none' || style.filter !== 'none' || style.backdropFilter !== 'none'
        || style.perspective !== 'none' || /transform|filter|perspective/.test(style.willChange)
        || /paint|layout|strict|content/.test(style.contain);
    };
    const cuts = (el: HTMLElement): { names: string[]; sideways: boolean; visible: Box } => {
      const rect = el.getBoundingClientRect();
      const names: string[] = [];
      let sideways = false;
      const visible: Box = {
        left: Math.max(0, rect.left), top: Math.max(0, rect.top),
        right: Math.min(innerWidth, rect.right), bottom: Math.min(innerHeight, rect.bottom),
      };
      let node: HTMLElement | null = el.parentElement;
      while (node) {
        const style = getComputedStyle(node);
        const clipsX = style.overflowX !== 'visible', clipsY = style.overflowY !== 'visible';
        if (clipsX || clipsY) {
          const outer = node.getBoundingClientRect();
          const left = outer.left + node.clientLeft, top = outer.top + node.clientTop;
          const right = left + node.clientWidth, bottom = top + node.clientHeight;
          const cutX = clipsX && (rect.left < left - .5 || rect.right > right + .5);
          const cutY = clipsY && (rect.top < top - .5 || rect.bottom > bottom + .5);
          if (cutX || cutY) names.push(describe(node));
          if (cutX) sideways = true;
          if (clipsX) { visible.left = Math.max(visible.left, left); visible.right = Math.min(visible.right, right); }
          if (clipsY) { visible.top = Math.max(visible.top, top); visible.bottom = Math.min(visible.bottom, bottom); }
        }
        if (style.position === 'absolute') {
          let block: HTMLElement | null = node.parentElement;
          while (block && getComputedStyle(block).position === 'static') block = block.parentElement;
          node = block;
          continue;
        }
        if (style.position === 'fixed') {
          let block: HTMLElement | null = node.parentElement;
          while (block && !fixedContainingBlock(block)) block = block.parentElement;
          node = block;
          continue;
        }
        node = node.parentElement;
      }
      return { names, sideways, visible };
    };
    const hitPoints = (el: HTMLElement): Record<string, [number, number]> => {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      // Inset side probes past the slanted corners of clipped buttons.
      const side = getComputedStyle(el).clipPath === 'none' ? 3 : 12;
      return { centre: [cx, cy], top: [cx, r.top + 3], bottom: [cx, r.bottom - 3], left: [r.left + side, cy], right: [r.right - side, cy] };
    };
    const box = (el: Element): Box => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const cross = (a: Box, b: Box): boolean =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > .5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .5;
    const panel = document.querySelector<HTMLElement>('.game-settings-panel');
    const list = panel?.querySelector<HTMLElement>('.game-settings-body') ?? null;
    const targets = [...document.querySelectorAll<HTMLElement>('#settings-screen button')]
      .filter(button => button.getClientRects().length)
      .map((button) => {
        const missed: string[] = [];
        for (const [name, [x, y]] of Object.entries(hitPoints(button))) {
          const at = document.elementFromPoint(x, y);
          if (!at || !(at === button || button.contains(at))) missed.push(`${name}→${at ? describe(at) : 'off-screen'}`);
        }
        const rect = button.getBoundingClientRect();
        const cut = cuts(button);
        return {
          id: button.id, ...box(button), width: rect.width, height: rect.height, missed,
          clipped: cut.names, cutSideways: cut.sideways, visible: cut.visible,
        };
      });
    const collisions: string[] = [];
    for (let i = 0; i < targets.length; i++) {
      for (let j = i + 1; j < targets.length; j++) {
        const [a, b] = [targets[i], targets[j]];
        const group = document.getElementById(a.id)?.parentElement;
        // Choices of one group share a border.
        if (group && group === document.getElementById(b.id)?.parentElement && group.classList.contains('game-settings-langs')) continue;
        if (cross(a.visible, b.visible)) collisions.push(`${a.id}×${b.id}`);
      }
    }
    for (const row of document.querySelectorAll('.game-settings-row')) {
      const label = row.querySelector<HTMLElement>('.game-settings-label, .game-settings-copy');
      if (!label) continue;
      for (const button of row.querySelectorAll<HTMLElement>('button')) {
        if (cross(cuts(label).visible, cuts(button).visible)) collisions.push(`${describe(label)}×${button.id}`);
      }
    }
    const wider = (node: Element | null): boolean => !!node && node.scrollWidth > node.clientWidth + 1;
    const boxes: Record<string, Box> = {};
    for (const id of wanted) {
      const el = document.getElementById(id);
      if (el) boxes[id] = box(el);
    }
    const tail = panel?.querySelector<HTMLElement>('.game-settings-tail') ?? null;
    if (tail) boxes.tail = box(tail);
    if (list) boxes.body = box(list);
    return {
      targets, boxes, collisions,
      scrollTop: {
        screen: document.querySelector<HTMLElement>('.game-settings-scroll')?.scrollTop ?? -1,
        panel: panel?.scrollTop ?? -1,
        body: list?.scrollTop ?? -1,
      },
      viewport: { width: innerWidth, height: innerHeight },
      overflow: [
        document.documentElement.scrollWidth > innerWidth ? 'document' : '',
        wider(document.querySelector('.game-settings-scroll')) ? 'screen' : '',
        wider(panel) ? 'panel' : '',
        wider(list) ? 'body' : '',
      ].filter(Boolean),
      tabs: [...document.querySelectorAll<HTMLElement>('.game-settings-tab')].map(tab => ({
        id: tab.id, labelFits: tab.scrollWidth <= tab.clientWidth + 1, fontSize: parseFloat(getComputedStyle(tab).fontSize),
      })),
    };
  }, ids);
}

const visibleSettingsControls = (page: Page): Promise<string[]> =>
  page.locator('#settings-screen button').evaluateAll(buttons =>
    buttons.filter(button => button.getClientRects().length).map(button => button.id));

const overlaps = (a: Box, b: Box): boolean =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > .5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .5;

function expectRealTarget(target: SettingsTarget | undefined, label: string, viewport: { width: number; height: number }): void {
  expect(target, `${label} is laid out`).toBeDefined();
  const shown = `${label} at ${JSON.stringify(target)}`;
  expect(target!.width, `${shown} width`).toBeGreaterThanOrEqual(44);
  expect(target!.height, `${shown} height`).toBeGreaterThanOrEqual(44);
  expect(target!.left, `${shown} on screen`).toBeGreaterThanOrEqual(0);
  expect(target!.top, `${shown} on screen`).toBeGreaterThanOrEqual(0);
  expect(target!.right, `${shown} on screen`).toBeLessThanOrEqual(viewport.width);
  expect(target!.bottom, `${shown} on screen`).toBeLessThanOrEqual(viewport.height);
  expect(target!.missed, `${shown} hit points`).toEqual([]);
  expect(target!.clipped, `${shown} clipped by an ancestor`).toEqual([]);
}

async function expectSettingsTargets(
  page: Page, label: string, ids: string[], apart: string[] = [], allowed: Array<[string, string]> = [],
): Promise<SettingsMeasurement> {
  const measured = await measureSettings(page, [...ids, ...apart]);
  for (const id of ids) expectRealTarget(measured.targets.find(candidate => candidate.id === id), `${label}: ${id}`, measured.viewport);
  for (let i = 0; i < apart.length; i++) {
    for (let j = i + 1; j < apart.length; j++) {
      const [a, b] = [apart[i], apart[j]];
      if (allowed.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) continue;
      expect(measured.boxes[a], `${label}: ${a} is laid out`).toBeDefined();
      expect(measured.boxes[b], `${label}: ${b} is laid out`).toBeDefined();
      expect(overlaps(measured.boxes[a], measured.boxes[b]), `${label}: ${a} overlaps ${b}`).toBe(false);
    }
  }
  return measured;
}

async function expectCompactRowsSound(page: Page, label: string): Promise<void> {
  const measured = await measureSettings(page, []);
  expect(measured.overflow, `${label}: sideways overflow`).toEqual([]);
  expect(measured.collisions, `${label}: collisions`).toEqual([]);
  expect(measured.targets.filter(target => target.cutSideways).map(target => target.id), `${label}: cut sideways`).toEqual([]);
  for (const tab of measured.tabs) {
    expect(tab.labelFits, `${label}: ${tab.id} label fits`).toBe(true);
    expect(tab.fontSize, `${label}: ${tab.id} font size`).toBeGreaterThanOrEqual(16);
  }
  const whole = measured.targets.filter(target => target.clipped.length === 0);
  expect(whole.length, `${label}: whole controls are visible`).toBeGreaterThan(0);
  for (const target of whole) expectRealTarget(target, `${label}: ${target.id}`, measured.viewport);
}

async function swipeSettingsList(page: Page): Promise<void> {
  const box = (await page.locator('.game-settings-panel .game-settings-body').boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const x = box.x + 20, from = box.y + box.height - 20;
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  await touch('touchStart', from);
  for (let step = 1; step <= 9; step++) {
    await page.waitForTimeout(20);
    await touch('touchMove', from + (12 - from) * step / 9);
  }
  await page.waitForTimeout(20);
  await touch('touchEnd', from);
}

const revealed = (control: Locator): Promise<boolean> => control.evaluate((el) => {
  const list = el.closest('.game-settings-body')?.getBoundingClientRect();
  if (!list) return false;
  const rect = el.getBoundingClientRect();
  const hit = (y: number) => el.contains(document.elementFromPoint(rect.x + rect.width / 2, y));
  return rect.top >= list.top && rect.bottom <= list.bottom && hit(rect.top + rect.height / 2) && hit(rect.bottom - 3);
});

async function swipeUntilRevealed(page: Page, control: Locator): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await revealed(control)) return;
    await swipeSettingsList(page);
    for (let check = 0; check < 20 && !(await revealed(control)); check++) await page.waitForTimeout(50);
  }
  expect(await revealed(control), 'real swipes reveal the control').toBe(true);
}

const GAME_APART = ['settings-difficulty-street', 'settings-difficulty-warmup', 'settings-reset', 'tail', 'settings-back'];
const GAME_ALLOWED: Array<[string, string]> = [
  ['settings-difficulty-street', 'settings-difficulty-warmup'], // one shared border
  ['settings-reset', 'tail'], // the reset travels inside its wrapper
];

async function expectGameTabReachable(page: Page, label: string): Promise<void> {
  await expect(page.locator('#settings-panel-game')).toBeVisible();
  const measured = await expectSettingsTargets(page, label, await visibleSettingsControls(page), GAME_APART, GAME_ALLOWED);
  expect(measured.scrollTop, `${label}: nothing was scrolled`).toEqual({ screen: 0, panel: 0, body: 0 });
  await expect(page.locator('#settings-reset'), label).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#settings-panel-game #settings-back')).toHaveCount(0);
  await expect(page.locator('.game-settings-tail #settings-back')).toHaveCount(0);
}

async function expectResetOutsideList(page: Page, resetId: string): Promise<void> {
  await expect(page.locator(`.game-settings-body #${resetId}`)).toHaveCount(0);
  const { boxes } = await measureSettings(page, [resetId, 'settings-back']);
  for (const id of ['tail', resetId, 'settings-back']) {
    expect(overlaps(boxes[id], boxes.body), `${id} stays outside the scrolling list`).toBe(false);
  }
}

async function expectControlsReachable(page: Page, label: string): Promise<void> {
  const panel = page.locator('#settings-panel-controls');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('data-device', 'keyboard');
  const reset = page.locator('#settings-controls-reset');
  const apart = ['settings-controls-reset', 'tail', 'settings-back'];
  const allowed: Array<[string, string]> = [['settings-controls-reset', 'tail']];
  const before = await expectSettingsTargets(page, `${label} before scrolling`, [
    'settings-tab-game', 'settings-tab-controls', 'settings-tab-dev',
    'settings-controls-seat-p1', 'settings-controls-seat-p2',
    'settings-controls-device-keyboard', 'settings-controls-device-gamepad',
    'settings-controls-reset', 'settings-back',
  ], apart, allowed);
  expect(before.scrollTop, 'nothing was scrolled').toEqual({ screen: 0, panel: 0, body: 0 });
  await expect(reset).toBeInViewport({ ratio: 1 });
  await expectResetOutsideList(page, 'settings-controls-reset');

  const list = page.locator('#settings-panel-controls .game-settings-body');
  const scroll = await list.evaluate(node => ({ scrollHeight: node.scrollHeight, clientHeight: node.clientHeight }));
  expect(scroll.scrollHeight, 'the key list scrolls').toBeGreaterThan(scroll.clientHeight + 1);

  const lastKey = page.locator('#settings-key-p1-dodge');
  await swipeUntilRevealed(page, lastKey);
  const lastRow = ['settings-key-p1-rearKick', 'settings-key-p1-jump', 'settings-key-p1-dodge'];
  const after = await expectSettingsTargets(page, `${label} scrolled to the end`,
    [...lastRow, 'settings-controls-reset', 'settings-back'], [...lastRow, ...apart], allowed);
  expect(after.scrollTop.screen, 'the screen itself did not scroll').toBe(0);
  await expect(reset).toBeInViewport({ ratio: 1 });

  await lastKey.tap();
  await expect(lastKey).toHaveAttribute('aria-pressed', 'true');
  await lastKey.tap();
  await expect(lastKey).toHaveAttribute('aria-pressed', 'false');
}

async function labelContrast(page: Page, id: string): Promise<{ contrast: number; hover: boolean }> {
  return page.evaluate((target) => {
    const parse = (value: string): [number, number, number, number] => {
      const parts = (value.match(/[\d.]+/g) ?? []).map(Number);
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
    };
    const luminance = ([r, g, b]: number[]): number => {
      const channel = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const el = document.getElementById(target)!;
    const layers: Array<[number, number, number, number]> = [];
    for (let node: HTMLElement | null = el; node; node = node.parentElement) {
      const layer = parse(getComputedStyle(node).backgroundColor);
      if (layer[3] === 0) continue;
      layers.push(layer);
      if (layer[3] === 1) break;
    }
    let surface = [255, 255, 255];
    for (let i = layers.length - 1; i >= 0; i--) {
      const [r, g, b, a] = layers[i];
      surface = [r * a + surface[0] * (1 - a), g * a + surface[1] * (1 - a), b * a + surface[2] * (1 - a)];
    }
    const [r, g, b, a] = parse(getComputedStyle(el).color);
    const text = [r * a + surface[0] * (1 - a), g * a + surface[1] * (1 - a), b * a + surface[2] * (1 - a)];
    const [light, dark] = [luminance(text), luminance(surface)].sort((x, y) => y - x);
    return { contrast: (light + 0.05) / (dark + 0.05), hover: el.matches(':hover') };
  }, id);
}

/** Cyan pixels of the hitbox legend drawn by the real renderer at the arena's top-left. */
const hitboxPixels = (page: Page) => page.locator('#arena').evaluate((canvas: HTMLCanvasElement) => {
  const context = canvas.getContext('2d');
  if (!context) return 0;
  const { data } = context.getImageData(40, 130, 320, 60);
  let count = 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index]! < 150 && data[index + 1]! > 170 && data[index + 2]! > 170) count++;
  }
  return count;
});

test('the menu opens settings, both tabs edit one saved snapshot and Back restores focus', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await toMenu(page);
  await expect(page.locator('#new-game')).toBeFocused();
  // The old quick language/sound panel is gone; the menu keeps only the corner fullscreen icon.
  await expect(page.locator('#game-system')).toHaveCount(0);
  await expect(page.locator('#game-sound')).toHaveCount(0);
  await expect(page.locator('#lang-ru')).toHaveCount(0);
  await expect(page.locator('#game-fullscreen')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#settings')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page.locator('#settings-tab-game')).toBeFocused();
  await expect(page.locator('#settings-tab-game')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#settings-panel-game')).toBeVisible();
  await expect(page.locator('#settings-panel-dev')).toHaveCount(0);
  await expect(page.locator('.game-settings-heading')).toHaveCount(0);
  await expect(page.locator('.game-settings-hints')).toHaveCount(0);
  await expect(page.locator('#settings-sound')).toHaveText('ВКЛ');
  await expect(page.locator('#settings-sound')).toHaveAccessibleName('ЗВУК: ВКЛ');

  await page.locator('#settings-sound').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#settings-sound')).toHaveText('ВЫКЛ');
  await expect(page.locator('#settings-sound')).toHaveAccessibleName('ЗВУК: ВЫКЛ');
  let stored = JSON.parse((await settingsJson(page))!);
  expect(stored).toEqual({
    version: 1,
    locale: 'ru',
    soundEnabled: false,
    difficulty: 'street',
    dev: { showHitboxes: false, combatCameraEnabled: true },
    controls: {
      keyboard: { p1: stored.controls.keyboard.p1, p2: stored.controls.keyboard.p2 },
      gamepad: { p1: stored.controls.gamepad.p1, p2: stored.controls.gamepad.p2 },
    },
  });

  await setTab(page, 'dev');
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#settings-hitboxes').click();
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#settings-camera').click();
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'false');
  stored = JSON.parse((await settingsJson(page))!);
  expect(stored.soundEnabled).toBe(false);
  expect(stored.dev).toEqual({ showHitboxes: true, combatCameraEnabled: false });

  // The tab strip owns arrow keys; Enter and Space never fall through to a game action.
  await page.locator('#settings-tab-dev').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#settings-tab-controls')).toBeFocused();
  await expect(page.locator('#settings-tab-controls')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#settings-tab-game')).toBeFocused();
  await expect(page.locator('#settings-tab-game')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');

  await page.keyboard.press('Escape');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#settings')).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await setTab(page, 'dev');
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');

  // A dark-screen decision survives reload; the camera value stays in the same snapshot.
  await page.reload();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await setTab(page, 'dev');
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'false');
  await page.locator('#settings-camera').click();
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'true');
  expect(JSON.parse((await settingsJson(page))!).dev).toEqual({ showHitboxes: true, combatCameraEnabled: true });
});

test('the gamepad reaches the tabs and controls and East returns to the menu', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await press(page, 0); // selects the controller; the press is consumed
  await press(page, 1); // East skips the intro
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#new-game')).toBeFocused();
  await press(page, 13);
  await press(page, 13);
  await press(page, 13);
  await press(page, 13);
  await press(page, 13);
  await expect(page.locator('#settings')).toBeFocused();
  await press(page, 0);
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
  await expect(page.locator('#settings-tab-game')).toBeFocused();

  await press(page, 13);
  await expect(page.locator('#settings-tab-controls')).toBeFocused();
  await press(page, 13);
  await expect(page.locator('#settings-tab-dev')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('#settings-panel-dev')).toBeVisible();
  await press(page, 13);
  await expect(page.locator('#settings-hitboxes')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');
  await press(page, 13);
  await expect(page.locator('#settings-camera')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'false');

  await press(page, 1);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#settings')).toBeFocused();
});

test('the old locale key becomes the versioned language and both stay in sync', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.addInitScript(() => localStorage.setItem('mu-boxer.locale', 'en'));
  await page.goto(gameUrl);
  await expect(page.locator('#new-game')).toHaveText('New game');
  await expect(page.locator('#settings')).toHaveText('Settings');
  await openSettings(page);
  await expect(page.locator('#settings-tab-dev')).toHaveText('DEV');
  await expect(page.locator('#settings-lang-en')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-sound')).toHaveText('ON');
  await expect(page.locator('#settings-sound')).toHaveAccessibleName('SOUND: ON');

  await page.locator('#settings-sound').click();
  expect(JSON.parse((await settingsJson(page))!).locale).toBe('en');
  expect(await legacyLocale(page)).toBe('en');

  await page.locator('#settings-lang-ru').click();
  await expect(page.locator('#settings-lang-ru')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-tab-game')).toHaveText('ИГРА');
  expect(JSON.parse((await settingsJson(page))!).locale).toBe('ru');
  expect(await legacyLocale(page)).toBe('ru');
});

test('changing language and sound never drops the stored camera choice', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'en',
    soundEnabled: true,
    dev: { showHitboxes: true, combatCameraEnabled: false },
  })));
  await page.goto(gameUrl);
  await openSettings(page);
  await expect(page.locator('#settings-lang-en')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');

  await page.locator('#settings-sound').click();
  await page.locator('#settings-lang-ru').click();
  const stored = JSON.parse((await settingsJson(page))!);
  expect(stored.soundEnabled).toBe(false);
  expect(stored.locale).toBe('ru');
  expect(stored.dev).toEqual({ showHitboxes: true, combatCameraEnabled: false });
});

test('restore defaults resets sound, hitboxes and the hidden camera value', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: false,
    dev: { showHitboxes: true, combatCameraEnabled: false },
  })));
  await page.goto(gameUrl);
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await setTab(page, 'dev');
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');

  await setTab(page, 'game');
  await page.locator('#settings-reset').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-status')).toHaveText('Настройки сброшены.');
  const stored = JSON.parse((await settingsJson(page))!);
  expect(stored).toEqual({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    difficulty: 'street',
    dev: { showHitboxes: false, combatCameraEnabled: true },
    controls: {
      keyboard: { p1: stored.controls.keyboard.p1, p2: stored.controls.keyboard.p2 },
      gamepad: { p1: stored.controls.gamepad.p1, p2: stored.controls.gamepad.p2 },
    },
  });
  await setTab(page, 'dev');
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'false');
});

test('the difficulty choice persists, localizes and falls back from a broken value', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.goto(gameUrl);
  await page.evaluate(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'en',
    soundEnabled: true,
    difficulty: 'warmup',
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  await page.reload();
  await openSettings(page);
  await expect(page.locator('#settings-difficulty-label')).toHaveText(/difficulty/i);
  await expect(page.locator('#settings-difficulty-warmup')).toHaveText(/warm-up/i);
  await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'true');

  await page.locator('#settings-difficulty-street').click();
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'false');
  const stored = JSON.parse((await settingsJson(page))!);
  expect(stored.difficulty).toBe('street');
  expect(stored.controls.keyboard.p1.light).toEqual(['KeyJ']);

  await page.reload();
  await openSettings(page);
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');

  // An unknown level falls back to street without touching the neighbours.
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('mu-boxer.settings')!);
    localStorage.setItem('mu-boxer.settings', JSON.stringify({ ...saved, difficulty: 'hardcore' }));
  });
  await page.reload();
  await openSettings(page);
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'false');
  expect(JSON.parse((await settingsJson(page))!).locale).toBe('en');
});

test('two loaded settings tabs preserve different field edits on reload', async ({ context }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  const first = await context.newPage();
  const second = await context.newPage();
  for (const page of [first, second]) {
    await toMenu(page);
    await openSettings(page);
    await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  }
  await first.bringToFront();
  await first.locator('#settings-sound').click();
  await expect.poll(async () => JSON.parse((await settingsJson(first)) ?? '{}')).toMatchObject({ soundEnabled: false });
  await second.bringToFront();
  await second.locator('#settings-difficulty-warmup').click();
  await expect.poll(async () => JSON.parse((await settingsJson(second)) ?? '{}')).toMatchObject({
    soundEnabled: false, difficulty: 'warmup',
  });
  await second.reload();
  await openSettings(second);
  await expect(second.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(second.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'true');
});

test('the story fight launches with the difficulty chosen in settings', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight renderer');
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1,
      locale: 'ru',
      soundEnabled: true,
      difficulty: 'warmup',
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    // Resume the Worker chapter through the real Continue action instead of replaying the opening scenes.
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'worker' }));
  });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  const arena = page.locator('#arena');
  const cutscene = page.locator('#game-scene');
  const reachFight = async (): Promise<void> => {
    await page.locator('#continue').click();
    await expect(cutscene).toHaveAttribute('data-scene', 'worker');
    await expect(cutscene).toHaveAttribute('data-load', 'ready');
    await skipIntro(page);
    await expect(body(page)).toHaveAttribute('data-screen', 'fight');
    await expect(body(page)).toHaveAttribute('data-stage', 'worker');
    await expect(arena).toHaveAttribute('data-loaded', 'true');
    await page.clock.runFor(1800);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');
  };
  const finish = async (): Promise<void> => {
    for (let i = 0; i < 60 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(2000);
    await page.clock.runFor(3000);
    await expect(arena).toHaveAttribute('data-phase', /loss|draw/);
  };

  // The stored warmup profile is the one the real session runs with.
  await reachFight();
  await expect(arena).toHaveAttribute('data-difficulty', 'warmup');
  await finish();
  await page.locator('#fight-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  // The next launch re-reads the choice; a retry keeps it without a relaunch of the story.
  await openSettings(page);
  await page.locator('#settings-difficulty-street').click();
  await page.locator('#settings-back').click();
  await expect(page.locator('#settings')).toBeFocused();
  await reachFight();
  await expect(arena).toHaveAttribute('data-difficulty', 'street');
  await finish();
  await page.locator('#restart').click();
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(arena).toHaveAttribute('data-difficulty', 'street');
});

test('a difficulty change from the versus pause keeps the match and stores the choice', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop versus pause route');
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  const score = await page.locator('#versus-score').textContent();

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#versus-settings-toggle').click();
  await expect(page.locator('#settings-difficulty-warmup')).toContainText(/разминка/i);
  await page.locator('#settings-difficulty-warmup').click();
  await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  expect(await page.locator('#versus-score').textContent()).toBe(score);
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('warmup');

  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await page.locator('#versus-quit').click();
  await expect(page.locator('#menu')).toBeVisible();
});

test('a difficulty change from the story pause keeps the fight and applies on the next launch', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop story pause route');
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1,
      locale: 'ru',
      soundEnabled: true,
      difficulty: 'warmup',
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    // Resume the Worker chapter through the real Continue action instead of replaying the opening scenes.
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'worker' }));
  });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  const arena = page.locator('#arena');
  await page.locator('#continue').click();
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(arena).toHaveAttribute('data-difficulty', 'warmup');
  // Start live play before pausing so resume must advance the clock.
  expect(Number(await arena.getAttribute('data-time'))).toBe(0);
  await page.keyboard.press('KeyD');
  await page.clock.runFor(2000);
  expect(Number(await arena.getAttribute('data-time'))).toBeGreaterThan(0);

  await page.keyboard.press('Escape');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  const hp = await page.locator('#player-hp').textContent();
  const time = await arena.getAttribute('data-time');
  await page.locator('#fight-settings-toggle').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await expect(page.locator('#settings-tab-game')).toBeFocused();
  await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-difficulty-street').click();
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('street');
  // The running warmup fight is untouched behind the panel.
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await expect(arena).toHaveAttribute('data-difficulty', 'warmup');
  expect(await page.locator('#player-hp').textContent()).toBe(hp);
  expect(await arena.getAttribute('data-time')).toBe(time);

  // Both languages work inside the pause panel.
  await page.locator('#settings-lang-en').click();
  await expect(page.locator('#settings-back')).toHaveText(/back to pause/i);
  await page.locator('#settings-lang-ru').click();
  await expect(page.locator('#settings-back')).toHaveText(/назад к паузе/i);
  expect(await page.locator('#player-hp').textContent()).toBe(hp);

  await page.locator('#settings-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#settings-screen')).toHaveCount(0);
  await expect(page.locator('#resume')).toBeFocused();
  await expect(arena).toHaveAttribute('data-phase', 'paused');

  // Closing without another change keeps the pick and the fight.
  await page.locator('#fight-settings-toggle').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('street');
  expect(await page.locator('#player-hp').textContent()).toBe(hp);
  expect(await arena.getAttribute('data-time')).toBe(time);

  // Resume continues the same fight; the pick applies to the next launch.
  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  expect(await page.locator('#player-hp').textContent()).toBe(hp);
  const timeAtResume = Number(await arena.getAttribute('data-time'));
  await page.clock.runFor(700);
  expect(Number(await arena.getAttribute('data-time'))).toBeGreaterThan(timeAtResume);

  for (let i = 0; i < 60 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena).toHaveAttribute('data-phase', /loss|draw/);
  await page.locator('#restart').click();
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(arena).toHaveAttribute('data-difficulty', 'street');
});

test('the pad reaches the story pause settings and East returns to the pause', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop story pad route');
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    difficulty: 'warmup',
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await press(page, 0); // selects the controller; the press is consumed
  const arena = page.locator('#arena');
  await page.locator('#new-game').click();
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');

  await press(page, 9);
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await expect(arena).toHaveAttribute('data-pad', 'ready');
  await expect(page.locator('#resume')).toBeFocused();
  await press(page, 13);
  await expect(page.locator('#pause-guide')).toBeFocused();
  await press(page, 13);
  await expect(page.locator('#fight-settings-toggle')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('#settings-screen')).toBeVisible();
  await expect(page.locator('#settings-tab-game')).toBeFocused();

  // Six steps down the flat list reach the «Улица» pick; South confirms it.
  for (let i = 0; i < 6; i++) await press(page, 13);
  await expect(page.locator('#settings-difficulty-street')).toBeFocused();
  await press(page, 0);
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('street');

  // East is back: the pause card stays with the same paused fight.
  await press(page, 1);
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#settings-screen')).toHaveCount(0);
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await expect(arena).toHaveAttribute('data-difficulty', 'warmup');
  await expect(page.locator('#resume')).toBeFocused();

  await press(page, 9);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
});

test('fight.html reads the shared difficulty into its select and writes the choice back', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight page');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    difficulty: 'warmup',
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto('./fight.html?renderScale=0.25');
  await expect(page.locator('#difficulty')).toHaveValue('warmup');

  // The select is the same shared choice: a change here reaches the game snapshot…
  await page.locator('#difficulty').selectOption('street');
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('street');
  // …and the next launch on this page runs the new profile.
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(arena).toHaveAttribute('data-difficulty', 'street');
});

test('corrupt payload and blocked storage keep the game usable', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.goto(gameUrl);
  await page.evaluate(() => localStorage.setItem('mu-boxer.settings', '{not json'));
  await page.reload();
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-sound').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  expect(JSON.parse((await settingsJson(page))!).soundEnabled).toBe(false);

  await page.reload();
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
});

test('a browser that blocks storage still applies changes in memory', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  await page.addInitScript(() => {
    const blocked = (): never => { throw new Error('storage blocked'); };
    Storage.prototype.getItem = blocked;
    Storage.prototype.setItem = blocked;
  });
  await page.goto(gameUrl);
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-sound').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await setTab(page, 'dev');
  await page.locator('#settings-hitboxes').click();
  await expect(page.locator('#settings-hitboxes')).toHaveAttribute('aria-checked', 'true');
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
});

test('rejected fullscreen reports the existing fallback and keeps the screen usable', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fullscreen route');
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('Unavailable'));
  });
  await page.goto(gameUrl);
  await openSettings(page);
  await page.locator('#settings-fullscreen').click();
  await expect(page.getByText('Полный экран недоступен в этом браузере.')).toBeVisible();
  await expect(page.locator('#settings-fullscreen')).toHaveAttribute('aria-pressed', 'false');
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
});

test('the DEV hitbox choice reaches the real embedded fight renderer', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight renderer');
  test.setTimeout(120_000);
  // The pixel window is calibrated for the identity view; the follow camera has its own renderer coverage.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await openSettings(page);
  await setTab(page, 'dev');
  await page.locator('#settings-hitboxes').click();
  await page.locator('#settings-back').click();
  await expect(page.locator('#settings')).toBeFocused();

  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#hitboxes')).toBeChecked();
  await expect.poll(() => hitboxPixels(page)).toBeGreaterThan(150);
});

test('the DEV camera choice reaches each new embedded fight without a page reload', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight renderer');
  test.setTimeout(180_000);
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  const arena = page.locator('#arena');
  const reachFight = async (): Promise<void> => {
    await page.locator('#new-game').click();
    // A saved chapter from an earlier run asks once before New Game replaces it.
    if (await page.locator('#confirm-new-game').count()) await page.locator('#confirm-new-game').click();
    await skipIntro(page);
    const cutscene = page.locator('#game-scene');
    await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
    await expect(cutscene).toHaveAttribute('data-load', 'ready');
    await page.clock.runFor(duration('prologue') + 500);
    await expect(cutscene).toHaveAttribute('data-scene', 'worker');
    await expect(cutscene).toHaveAttribute('data-load', 'ready');
    await page.clock.runFor(duration('worker') + 500);
    await expect(arena).toHaveAttribute('data-loaded', 'true');
    await page.clock.runFor(1800);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');
  };

  await reachFight();
  expect(await arena.getAttribute('data-camera')).toBe('off');
  expect(await arena.getAttribute('data-camera-scale')).toBe('1.0000');

  // A game fight has no pause-menu exit, so leave through the real loss result.
  for (let i = 0; i < 12 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena).toHaveAttribute('data-phase', 'loss');
  await page.locator('#fight-quit').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  await openSettings(page);
  await setTab(page, 'dev');
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'false');
  await page.locator('#settings-camera').click();
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#settings-back').click();
  await expect(page.locator('#settings')).toBeFocused();
  expect(page.url()).toBe(gameUrl);

  await reachFight();
  expect(await arena.getAttribute('data-camera')).toBe('on');
  expect(Number(await arena.getAttribute('data-camera-scale'))).toBeGreaterThan(1);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath(`${info.project.name}-camera-settings-on.png`) });
});

test('reduced motion keeps the stored camera preference visible but the fight on the baseline', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight renderer');
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await openSettings(page);
  await setTab(page, 'dev');
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'true');
  await page.locator('#settings-back').click();

  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  expect(await arena.getAttribute('data-camera')).toBe('off');
  expect(await arena.getAttribute('data-camera-scale')).toBe('1.0000');
});

test('fight.html reads and writes the same sound and hitbox snapshot', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fight page');
  // The pixel window is calibrated for the identity view; the follow camera has its own renderer coverage.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: false,
    dev: { showHitboxes: true, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('#hitboxes')).toBeChecked();
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await expect.poll(() => hitboxPixels(page)).toBeGreaterThan(150);

  await page.locator('#hitboxes').uncheck();
  await expect.poll(() => hitboxPixels(page)).toBeLessThan(150);
  let stored = JSON.parse((await settingsJson(page))!);
  expect(stored.dev).toEqual({ showHitboxes: false, combatCameraEnabled: false });

  await page.locator('#sound').click();
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'true');
  stored = JSON.parse((await settingsJson(page))!);
  expect(stored.soundEnabled).toBe(true);
  expect(stored.dev.combatCameraEnabled).toBe(false);
});

test('settings fit the acceptance viewports without clipping', async ({ page }) => {
  const checkFits = (page: Page, width: number, tab: string): Promise<void> => page.evaluate(() => {
    const viewport = { width: innerWidth, height: innerHeight };
    const scroll = document.querySelector('.game-settings-scroll') as HTMLElement;
    const targets = Array.from(document.querySelectorAll<HTMLElement>('#settings-screen button')).map((button) => {
      const box = button.getBoundingClientRect();
      return { id: button.id, left: box.left, right: box.right, width: box.width, height: box.height };
    });
    return Promise.resolve({
      overflowX: scroll.scrollWidth <= scroll.clientWidth + 1,
      documentOverflowX: document.documentElement.scrollWidth <= viewport.width,
      contentFits: scroll.scrollHeight <= scroll.clientHeight + 1,
      targets,
    });
  }).then((metrics: {
    overflowX: boolean; documentOverflowX: boolean; contentFits: boolean;
    targets: { id: string; left: number; right: number; height: number }[];
  }) => {
    expect(metrics.overflowX, `${width}x ${tab}: no horizontal overflow`).toBe(true);
    expect(metrics.documentOverflowX, `${width}x ${tab}: no page overflow`).toBe(true);
    expect(metrics.contentFits, `${width}x ${tab}: controls fit without clipping`).toBe(true);
    for (const target of metrics.targets) {
      expect(target.left, `${target.id} left edge`).toBeGreaterThanOrEqual(0);
      expect(target.right, `${target.id} right edge`).toBeLessThanOrEqual(width + 1);
      expect(target.height, `${target.id} touch height`).toBeGreaterThanOrEqual(40);
    }
  });
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(gameUrl);
    await openSettings(page);
    for (const tab of ['game', 'controls', 'dev'] as const) {
      await setTab(page, tab);
      await checkFits(page, width, tab);
      // The controls tab carries the pad section too: both devices must fit.
      if (tab === 'controls') {
        await page.locator('#settings-controls-device-gamepad').click();
        await expect(page.locator('#settings-panel-controls')).toHaveAttribute('data-device', 'gamepad');
        await checkFits(page, width, `${tab} gamepad`);
        await page.locator('#settings-controls-device-keyboard').click();
      }
    }
  }
});

for (const locale of ['ru', 'en'] as const) {
  test(`the short landscape settings keep Reset, Back and Difficulty reachable by touch (${locale})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'touch route');
    await page.setViewportSize({ width: 844, height: 390 });
    await page.addInitScript(saved => localStorage.setItem('mu-boxer.settings', JSON.stringify(saved)), { version: 1, locale, soundEnabled: true });
    await toMenu(page);
    await page.locator('#settings').tap();
    await expect(body(page)).toHaveAttribute('data-screen', 'settings');
    await expect(page.locator('#settings-screen')).toBeVisible();
    await expect(page.locator(`#settings-lang-${locale}`)).toHaveAttribute('aria-pressed', 'true');

    await expectGameTabReachable(page, `${locale} before reset`);

    await page.locator('#settings-difficulty-warmup').tap();
    await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => JSON.parse((await settingsJson(page)) ?? '{}')).toMatchObject({ difficulty: 'warmup' });

    await page.locator('#settings-reset').tap();
    await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => JSON.parse((await settingsJson(page)) ?? '{}')).toMatchObject({ difficulty: 'street' });
    if (locale === 'ru') {
      await expect(page.locator('#settings-status')).toHaveText('Настройки сброшены.');
    } else {
      // Reset also restores the default locale.
      await expect(page.locator('#settings-lang-ru')).toHaveAttribute('aria-pressed', 'true');
    }
    await expectGameTabReachable(page, locale === 'en' ? 'after reset from en (defaults: interface back to RU)' : 'ru after reset');
    if (locale === 'en') {
      await page.locator('#settings-lang-en').tap();
      await expect(page.locator('#settings-tab-game')).toHaveText('GAME');
      await expect(page.locator('#settings-status')).toHaveText('');
      await expectGameTabReachable(page, 'en after reset, language chosen again');
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await expectGameTabReachable(page, `${locale} rotated to portrait`);
    await page.setViewportSize({ width: 844, height: 390 });
    await expectGameTabReachable(page, `${locale} rotated back`);

    await page.locator('#settings-back').tap();
    await expect(body(page)).toHaveAttribute('data-screen', 'menu');
    await expect(page.locator('#settings')).toBeFocused();
    await page.locator('#settings').tap();
    await expect(page.locator(`#settings-lang-${locale}`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  });

  test(`the short landscape Controls tab keeps its reset and the last key row reachable by touch (${locale})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'touch route');
    await page.setViewportSize({ width: 844, height: 390 });
    await page.addInitScript(saved => localStorage.setItem('mu-boxer.settings', JSON.stringify(saved)), { version: 1, locale, soundEnabled: true });
    await toMenu(page);
    await page.locator('#settings').tap();
    await expect(page.locator('#settings-screen')).toBeVisible();
    await page.locator('#settings-tab-controls').tap();
    await expectControlsReachable(page, `${locale} controls`);
  });
}

test('the short landscape pause settings keep Reset, Back and Difficulty reachable by touch', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({ version: 1, locale: 'ru', soundEnabled: false }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'worker' }));
  });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  const arena = page.locator('#arena');
  const cutscene = page.locator('#game-scene');
  await page.locator('#continue').tap();
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  const hp = await page.locator('#player-hp').textContent();
  const time = await arena.getAttribute('data-time');

  await page.locator('#pause').tap();
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#fight-settings-toggle').tap();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await expect(page.locator('#settings-back')).toHaveText(/назад к паузе/i);

  await expectGameTabReachable(page, 'pause before reset');
  await page.locator('#settings-difficulty-warmup').tap();
  await expect(page.locator('#settings-difficulty-warmup')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-reset').tap();
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-status')).toHaveText('Настройки сброшены.');
  await expectGameTabReachable(page, 'pause after reset');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await expect(arena).toHaveAttribute('data-difficulty', 'street');
  expect(await page.locator('#player-hp').textContent()).toBe(hp);
  expect(await arena.getAttribute('data-time')).toBe(time);
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('street');

  await page.locator('#settings-back').tap();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#settings-screen')).toHaveCount(0);
  await expect(page.locator('#resume')).toBeFocused();
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').tap();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
});

for (const [width, height] of [[320, 568], [683, 384]] as const) {
  for (const locale of ['ru', 'en'] as const) {
    test(`the compact Game rows stay readable and reachable by touch at ${width}x${height} (${locale})`, async ({ page }, info) => {
      test.skip(info.project.name !== 'mobile', 'touch route');
      await page.setViewportSize({ width, height });
      await page.addInitScript(saved => localStorage.setItem('mu-boxer.settings', JSON.stringify(saved)), { version: 1, locale, soundEnabled: true });
      await toMenu(page);
      await page.locator('#settings').tap();
      await expect(page.locator('#settings-screen')).toBeVisible();
      const label = `${width}x${height} ${locale}`;

      await expectCompactRowsSound(page, `${label} before scrolling`);
      await expectResetOutsideList(page, 'settings-reset');
      const fixed = await expectSettingsTargets(page, `${label} reset`, ['settings-reset', 'settings-back'],
        ['settings-reset', 'tail', 'settings-back'], GAME_ALLOWED);
      expect(fixed.scrollTop, 'nothing was scrolled').toEqual({ screen: 0, panel: 0, body: 0 });
      await expect(page.locator('#settings-reset')).toBeInViewport({ ratio: 1 });

      const warmup = page.locator('#settings-difficulty-warmup');
      await swipeUntilRevealed(page, warmup);
      await swipeUntilRevealed(page, page.locator('#settings-fullscreen'));
      await expectSettingsTargets(page, `${label} after the swipes`,
        ['settings-difficulty-street', 'settings-difficulty-warmup', 'settings-fullscreen', 'settings-reset', 'settings-back'],
        GAME_APART, GAME_ALLOWED);

      await warmup.tap();
      await expect(warmup).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(async () => JSON.parse((await settingsJson(page)) ?? '{}')).toMatchObject({ difficulty: 'warmup' });
      await page.locator('#settings-reset').tap();
      await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(async () => JSON.parse((await settingsJson(page)) ?? '{}')).toMatchObject({ difficulty: 'street' });
      await expectCompactRowsSound(page, `${label} after reset`);
    });
  }
}

test('the narrow Controls tab keeps the device picks and the last key row reachable by touch (ru)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(saved => localStorage.setItem('mu-boxer.settings', JSON.stringify(saved)), { version: 1, locale: 'ru', soundEnabled: true });
  await toMenu(page);
  await page.locator('#settings').tap();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await page.locator('#settings-tab-controls').tap();
  await expectCompactRowsSound(page, '320x568 ru controls');
  await expectControlsReachable(page, '320x568 ru controls');
});

test('the versus pause settings keep the Reset label legible after a tap', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({ version: 1, locale: 'ru', soundEnabled: false })));
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await page.locator('#versus').tap();
  await page.locator('#versus-mode-two').tap();
  await page.locator('#versus-seat-p1').tap();
  await page.locator('#versus-seat-p2').tap();
  await page.locator('#versus-ready-p1').tap();
  await page.locator('#versus-ready-p2').tap();
  await confirmArenaStep(page, { touch: true });
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#pause').tap();
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#versus-settings-toggle').tap();
  await expect(page.locator('#settings-screen')).toBeVisible();

  const warmup = page.locator('#settings-difficulty-warmup');
  await warmup.tap();
  await expect(warmup).toHaveAttribute('aria-pressed', 'true');
  const picked = await labelContrast(page, 'settings-difficulty-warmup');
  expect(picked.contrast, `the picked level after its tap: ${JSON.stringify(picked)}`).toBeGreaterThanOrEqual(4.5);
  await page.locator('#settings-reset').tap();
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-status')).toHaveText('Настройки сброшены.');
  const reset = await labelContrast(page, 'settings-reset');
  expect(reset.hover, 'the tapped Reset is still under the finger').toBe(true);
  expect(reset.contrast, `the Reset label after its tap: ${JSON.stringify(reset)}`).toBeGreaterThanOrEqual(4.5);
  expect(JSON.parse((await settingsJson(page))!).difficulty).toBe('street');
});

test('a locale switch keeps sound and camera, and a reset reloaded before its write restores both', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop storage route');
  test.setTimeout(180_000);
  await delayExclusiveSettingsLock(page, 1000);
  await toMenu(page);
  await openSettings(page);

  await page.locator('#settings-sound').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await setTab(page, 'dev');
  await page.locator('#settings-camera').click();
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'false');
  await setTab(page, 'game');
  const edited = JSON.parse((await settingsJson(page))!);
  expect(edited.soundEnabled).toBe(false);
  expect(edited.dev.combatCameraEnabled).toBe(false);

  await page.locator('#settings-lang-en').click();
  await expect(page.locator('#settings-tab-game')).toHaveText('GAME');
  expect(JSON.parse((await rawSettings(page))!).locale).toBe('ru');
  await page.reload();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#new-game')).toHaveText('New game');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  const switched = JSON.parse((await settingsJson(page))!);
  expect(switched.locale).toBe('en');
  expect(switched.soundEnabled).toBe(false);
  expect(switched.dev.combatCameraEnabled).toBe(false);
  await expect.poll(() => pendingMarker(page)).toBeNull();
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await setTab(page, 'dev');
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'false');

  await setTab(page, 'game');
  await page.locator('#settings-reset').click();
  await expect(page.locator('#settings-lang-ru')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
  expect(await pendingMarker(page)).not.toBeNull();
  expect(JSON.parse((await rawSettings(page))!).locale).toBe('en');
  await page.reload();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#new-game')).toHaveText('Начать игру');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  const restored = JSON.parse((await settingsJson(page))!);
  expect(restored.locale).toBe('ru');
  expect(restored.soundEnabled).toBe(true);
  expect(restored.dev).toEqual({ showHitboxes: false, combatCameraEnabled: true });
  await expect.poll(() => pendingMarker(page)).toBeNull();
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
  await setTab(page, 'dev');
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'true');

  await setTab(page, 'game');
  await page.locator('#settings-sound').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await setTab(page, 'dev');
  await page.locator('#settings-camera').click();
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'false');
  await setTab(page, 'game');
  const again = JSON.parse((await settingsJson(page))!);
  expect(again.soundEnabled).toBe(false);
  expect(again.dev.combatCameraEnabled).toBe(false);

  await page.locator('#settings-reset').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
  expect(await pendingMarker(page)).not.toBeNull();
  expect(JSON.parse((await rawSettings(page))!).soundEnabled).toBe(false);
  await page.reload();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#new-game')).toHaveText('Начать игру');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  const restoredRu = JSON.parse((await settingsJson(page))!);
  expect(restoredRu.locale).toBe('ru');
  expect(restoredRu.soundEnabled).toBe(true);
  expect(restoredRu.dev).toEqual({ showHitboxes: false, combatCameraEnabled: true });
  await expect.poll(() => pendingMarker(page)).toBeNull();
  await openSettings(page);
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
  await setTab(page, 'dev');
  await expect(page.locator('#settings-camera')).toHaveAttribute('aria-checked', 'true');
});
