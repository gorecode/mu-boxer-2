// Visual acceptance capture for #306: the menu layer keeps the physical
// buttons while P1 light lives on LT. Real pages, no fake clock. Rebinds the
// light through the settings capture exactly like the issue, then captures the
// fixed menu, settings, PvP pause and result states.
// Usage: node tests/capture-issue-306.mjs <baseUrl> <outDir> <shortSha>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4567/mu-boxer';
const out = process.argv[3] ?? '../docs/design/issue-306';
const sha = process.argv[4] ?? 'work';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const overflow = [];

async function installPads(page) {
  await page.addInitScript(() => {
    const make = (id, index) => ({
      id, index, connected: true, mapping: 'standard', timestamp: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const pads = [make('Xbox Wireless Controller', 0), make('DualSense Wireless Controller', 1)];
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => pads.filter(pad => pad.connected),
    });
    window.__pads = {
      setButton(slot, index, pressed) {
        const state = pads[slot].buttons[index];
        state.pressed = pressed;
        state.value = pressed ? 1 : 0;
      },
    };
  });
}

const setButton = (page, slot, index, pressed) =>
  page.evaluate(([slotValue, indexValue, pressedValue]) => {
    window.__pads.setButton(slotValue, indexValue, pressedValue);
  }, [slot, index, pressed]);

async function frames(page, count = 4) {
  await page.evaluate(async times => {
    for (let i = 0; i < times; i += 1) {
      await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    }
  }, times);
}

async function tap(page, slot, index) {
  await setButton(page, slot, index, true);
  await frames(page);
  await setButton(page, slot, index, false);
  await frames(page);
}

async function hold(page, slot, index, count) {
  await setButton(page, slot, index, true);
  await frames(page, count);
  await setButton(page, slot, index, false);
  await frames(page);
}

const settle = page => frames(page, 3);

const screenIs = (page, screen) => page.evaluate(value => document.body.dataset.screen === value, screen);
const focused = (page, id) => page.evaluate(target => document.activeElement?.id === target, id);
const waitScreen = async (page, screen) => {
  for (let i = 0; i < 200 && !(await screenIs(page, screen)); i += 1) await page.waitForTimeout(50);
  if (!(await screenIs(page, screen))) throw new Error(`screen never became ${screen}`);
};
const waitPhase = async (page, phase) => {
  for (let i = 0; i < 400 && await page.evaluate(want => document.querySelector('#arena')?.getAttribute('data-phase') !== want, phase); i += 1) {
    await page.waitForTimeout(50);
  }
};

/** Steps down until the target is focused; a swallowed press repeats. */
async function walkTo(page, targetId, maxSteps) {
  for (let i = 0; i < maxSteps && !(await focused(page, targetId)); i += 1) await tap(page, 0, 13);
  for (let i = 0; i < 3 && !(await focused(page, targetId)); i += 1) await tap(page, 0, 13);
  if (!(await focused(page, targetId))) throw new Error(`focus never reached #${targetId}`);
}

/** Presses until the condition holds; a press consumed by a layer transition repeats. */
async function pressUntil(page, index, condition, tries = 3) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    await tap(page, 0, index);
    if (await condition()) return;
  }
  throw new Error(`the pad press of button ${index} never reached its condition`);
}

async function expectNoOverflow(page, label) {
  const ok = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  if (!ok) overflow.push(label);
}

const shot = async (page, name) => {
  const path = `${out}/${name}-${sha}.png`;
  await page.screenshot({ path });
  console.log('captured', path);
};

const PHONE_SETTINGS = JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: true,
  dev: { showHitboxes: false, combatCameraEnabled: true },
  controls: {
    keyboard: {
      p1: {
        left: ['KeyA'], right: ['KeyD'], up: ['KeyW'], down: ['KeyS'],
        block: ['KeyL'], light: ['KeyJ'], heavy: ['KeyK'],
        leadKick: ['KeyN'], rearKick: ['KeyM'], jump: ['Space'], dodge: ['KeyU'],
      },
      p2: {
        left: ['ArrowLeft'], right: ['ArrowRight'], up: ['ArrowUp'], down: ['ArrowDown'],
        block: ['Numpad5', 'Digit5'], light: ['Numpad7', 'Digit1'], heavy: ['Numpad9', 'Digit2'],
        leadKick: ['Numpad1', 'Digit3'], rearKick: ['Numpad3', 'Digit4'],
        jump: ['Numpad0', 'Digit6'], dodge: ['NumpadDecimal', 'Digit7'],
      },
    },
    gamepad: {
      p1: { light: [6], heavy: [2], leadKick: [1], rearKick: [3], block: [4, 5], jump: [0], dodge: [7] },
      p2: { light: [0], heavy: [2], leadKick: [1], rearKick: [3], block: [4, 5], jump: [6], dodge: [7] },
    },
  },
});

// Route 1 — desktop 1366x768: the rebound settings panel and the menu that
// still opens «Настройки» with South.
const desktop = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
const page = await desktop.newPage();
await installPads(page);
await page.goto(`${base}/game.html`);
for (let i = 0; i < 100 && !(await screenIs(page, 'menu')); i += 1) await page.waitForTimeout(50);
await tap(page, 0, 0); // select the page pad

// The rebind through the settings capture: light leaves South for LT.
await walkTo(page, 'settings', 6);
await pressUntil(page, 0, () => screenIs(page, 'settings'));
await settle(page);
await page.click('#settings-tab-controls');
await page.click('#settings-controls-device-gamepad');
await page.locator('#settings-pad-p1-light').click();
// The arming baseline eats the first front; the next fresh press records.
await tap(page, 0, 6);
await tap(page, 0, 6);
await page.locator('#settings-controls-conflict').waitFor({ state: 'visible' });
await page.click('#settings-controls-override');
await page.locator('#settings-pad-p1-light').filter({ hasText: 'LT' }).waitFor();
await settle(page);
await expectNoOverflow(page, 'settings 1366x768 ru');
await shot(page, 'settings-controls-light-lt-1366x768-ru');

// East backs out; the menu sits on «Настройки» and South reopens it.
await pressUntil(page, 1, () => screenIs(page, 'menu'));
await settle(page);
await expectNoOverflow(page, 'menu 1366x768 ru');
await shot(page, 'menu-focus-settings-1366x768-ru');
await pressUntil(page, 0, () => screenIs(page, 'settings'));
await settle(page);
await pressUntil(page, 1, () => screenIs(page, 'menu'));
await settle(page);

// Route 2 — versus: pad seats join and confirm on South, the round pauses.
await walkTo(page, 'versus', 2);
await pressUntil(page, 0, () => screenIs(page, 'versus-select'));
await settle(page);
await pressUntil(page, 0, () => page.locator('#versus-seat-p1').getAttribute('data-joined').then(v => v === 'true'));
await pressUntil(page, 0, () => page.locator('#versus-seat-p1').getAttribute('data-ready').then(v => v === 'true'));
for (let i = 0; i < 3 && !(await page.locator('#versus-seat-p2').getAttribute('data-joined').then(v => v === 'true')); i += 1) {
  await tap(page, 1, 0);
}
for (let i = 0; i < 3 && !(await screenIs(page, 'versus')); i += 1) {
  await tap(page, 1, 0);
}
await waitPhase(page, 'fighting');
await settle(page);

const resultShown = () => page.evaluate(() => !document.querySelector('#versus-result')?.hidden);
const finishMatch = async () => {
  for (let burst = 0; burst < 80 && !(await resultShown()); burst += 1) {
    await hold(page, 0, 15, 36);
    for (let jab = 0; jab < 8; jab += 1) {
      if (await resultShown()) break;
      if ((await page.evaluate(() => document.querySelector('#arena')?.getAttribute('data-phase'))) !== 'fighting') break;
      await tap(page, 0, 6);
    }
  }
  for (let i = 0; i < 600 && !(await resultShown()); i += 1) await page.waitForTimeout(100);
  if (!(await resultShown())) throw new Error('the match never reached the result board');
};

// The pause shot: pause the live round and walk the card to «Продолжить».
await pressUntil(page, 9, () => page.locator('#pause-card').isVisible());
await settle(page);
await walkTo(page, 'resume', 2);
await expectNoOverflow(page, 'pvp pause 1366x768 ru');
await shot(page, 'pvp-pause-focus-resume-1366x768-ru');
await pressUntil(page, 0, () => page.evaluate(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting'));
await settle(page);

// Route 3 — the result board with rematch focused.
await finishMatch();
await settle(page);
await walkTo(page, 'versus-rematch', 3);
await expectNoOverflow(page, 'pvp result 1366x768 ru');
await shot(page, 'pvp-result-focus-rematch-1366x768-ru');
await desktop.close();

// Route 4 — phone 390x844: the same menu with the rebound profile seeded.
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
const mobile = await phone.newPage();
await installPads(mobile);
await mobile.addInitScript(saved => localStorage.setItem('mu-boxer.settings', saved), PHONE_SETTINGS);
await mobile.goto(`${base}/game.html`);
for (let i = 0; i < 100 && !(await screenIs(mobile, 'menu')); i += 1) await mobile.waitForTimeout(50);
await tap(mobile, 0, 0);
await tap(mobile, 0, 6); // the rebound LT confirms nothing on the menu layer
await walkTo(mobile, 'settings', 6);
await expectNoOverflow(mobile, 'menu 390x844 ru');
await shot(mobile, 'menu-focus-settings-390x844-ru');
await phone.close();

await browser.close();
if (overflow.length) { console.error('HORIZONTAL OVERFLOW:', overflow.join(', ')); process.exitCode = 1; }
else console.log('no horizontal overflow in captured states');
