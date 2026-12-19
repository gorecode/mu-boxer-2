import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import {
  DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2,
  DEFAULT_PAD_PROFILE, type PadProfile,
} from '../src/game/controls.ts';
import { installPad, openGame, type PadWindow } from './gamepad-helpers.ts';
import { readCommittedSettingsJson } from './settings-storage.ts';

const origin = harness.previewBase;
const gameUrl = `${origin}/game.html`;
const fightUrl = `${origin}/fight.html`;

const padWith = (rebound: Partial<Record<keyof PadProfile, number[]>>): PadProfile => {
  const profile = { ...DEFAULT_PAD_PROFILE } as Record<keyof PadProfile, number[]>;
  for (const [action, buttons] of Object.entries(rebound)) profile[action as keyof PadProfile] = buttons;
  return profile;
};

const storedControls = async (page: Page) => JSON.parse(await readCommittedSettingsJson(page)).controls as {
  keyboard: { p1: unknown; p2: unknown };
  gamepad: { p1: PadProfile; p2: PadProfile };
};

const setButton = (page: Page, index: number, down: boolean): Promise<void> =>
  page.evaluate(([value, pressed]) => (window as unknown as PadWindow).__pad.setButton(value as number, pressed as boolean), [index, down]);

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
    setAxis(slot: number, index: number, value: number): void;
    connect(slot: number, connected: boolean): void;
  };
}

const padButton = (page: Page, slot: number, index: number, down: boolean): Promise<void> =>
  page.evaluate(([s, i, pressed]) => (window as unknown as PadsWindow).__pads.setButton(s as number, i as number, pressed as boolean), [slot, index, down]);

/** Two standard pads; this is API emulation, not physical controllers. */
async function installPads(page: Page): Promise<void> {
  await page.addInitScript(() => {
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
      setAxis(slot, index, value) { pads[slot]!.axes[index] = value; },
      connect(slot, connected) { pads[slot]!.connected = connected; },
    };
  });
}

/** One pad press over the paused page clock. */
async function tap(page: Page, index: number): Promise<void> {
  await setButton(page, index, true);
  await page.clock.runFor(40);
  await setButton(page, index, false);
  await page.clock.runFor(60);
}

async function openPadControls(page: Page, seat: 'p1' | 'p2' = 'p2'): Promise<void> {
  await page.locator('#settings').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await page.locator('#settings-tab-controls').click();
  await expect(page.locator('#settings-panel-controls')).toBeVisible();
  await page.locator('#settings-controls-device-gamepad').click();
  if (seat !== 'p1') await page.locator('#settings-controls-seat-p2').click();
  await expect(page.locator(`#settings-pad-${seat}-light`)).toHaveText('A/×');
}

test('a captured button remaps the P2 pad, survives a reload and leaves P1 untouched', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  await installPad(page);
  await page.clock.install({ time: new Date('2026-01-01T09:00:00Z') });
  await openGame(page);
  await page.locator('#settings').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await page.locator('#settings-tab-controls').click();
  await page.locator('#settings-controls-device-gamepad').click();
  await page.locator('#settings-controls-seat-p2').click();
  await expect(page.locator('#settings-pad-p2-light')).toHaveText('A/×');

  // A selection press is consumed first; the second press records. LT is jump's
  // primary: the conflict names the holder and the override moves it.
  await page.locator('#settings-pad-p2-light').click();
  await expect(page.locator('#settings-pad-p2-light')).toHaveAttribute('aria-pressed', 'true');
  await page.clock.runFor(60);
  await expect(page.locator('#settings-controls-status')).toContainText('ГЕЙМПАД НЕ ВИДЕН');
  await tap(page, 6);
  await tap(page, 6);
  await expect(page.locator('#settings-controls-conflict')).toContainText('LT');
  await expect(page.locator('#settings-controls-conflict')).toContainText('Прыжок');
  await page.locator('#settings-controls-override').click();
  await expect(page.locator('#settings-pad-p2-light')).toHaveText('LT');
  await expect(page.locator('#settings-pad-p2-jump')).toHaveText('A/×');
  await expect(page.locator('#settings-controls-status')).toContainText('Лёгкий удар — LT.');
  await expect.poll(async () => (await storedControls(page)).gamepad.p2.light).toEqual([6]);
  const controls = await storedControls(page);
  expect(controls.gamepad.p2.light).toEqual([6]);
  expect(controls.gamepad.p2.jump).toEqual([0]);
  expect(controls.gamepad.p1).toEqual(DEFAULT_PAD_PROFILE);
  expect(controls.keyboard.p2).toEqual(DEFAULT_KEYBOARD_P2);

  await page.reload();
  await installPad(page);
  await page.clock.install({ time: new Date('2026-01-01T09:00:00Z') });
  await openGame(page);
  await page.locator('#settings').click();
  await page.locator('#settings-tab-controls').click();
  await page.locator('#settings-controls-device-gamepad').click();
  await page.locator('#settings-controls-seat-p2').click();
  await expect(page.locator('#settings-pad-p2-light')).toHaveText('LT');
  await page.locator('#settings-controls-seat-p1').click();
  await expect(page.locator('#settings-pad-p1-light')).toHaveText('A/×');
  await page.locator('#settings-controls-seat-p2').click();
  await expect(page.locator('#settings-pad-p2-block')).toHaveText('LB/RB');
});

test('conflicts need the explicit override, Esc cancels and a held button waits for release', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  await installPad(page);
  await page.clock.install({ time: new Date('2026-01-01T09:00:00Z') });
  await openGame(page);
  await openPadControls(page);

  // LB already blocks and keeps RB: the conflict names the holder and the override moves it.
  await page.locator('#settings-pad-p2-heavy').click();
  await tap(page, 4); // the first press selects the page pad and is consumed
  await tap(page, 4);
  await expect(page.locator('#settings-controls-conflict')).toContainText('LB');
  await expect(page.locator('#settings-controls-conflict')).toContainText('Блок');
  await expect(page.locator('#settings-controls-override')).toBeVisible();
  await page.locator('#settings-controls-override').click();
  await expect(page.locator('#settings-pad-p2-heavy')).toHaveText('LB');
  await expect(page.locator('#settings-pad-p2-block')).toHaveText('RB');
  await expect.poll(async () => (await storedControls(page)).gamepad.p2.heavy).toEqual([4]);
  const controls = await storedControls(page);
  expect(controls.gamepad.p2.heavy).toEqual([4]);
  expect(controls.gamepad.p2.block).toEqual([5]);

  // The opening press and Escape keep their own paths.
  await page.locator('#settings-pad-p2-dodge').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-pad-p2-dodge')).toHaveText('RT');
  await expect(page.locator('#settings-pad-p2-dodge')).toHaveAttribute('aria-pressed', 'false');

  // A button held before the capture waits for a release, the next fresh front records.
  await setButton(page, 3, true);
  await page.clock.runFor(40);
  await page.locator('#settings-pad-p2-rearKick').click();
  await page.clock.runFor(40);
  await expect(page.locator('#settings-pad-p2-rearKick')).toHaveText('…');
  const untouched = await storedControls(page);
  expect(untouched.gamepad.p2.rearKick).toEqual([3]);
  await setButton(page, 3, false);
  await page.clock.runFor(60);
  await tap(page, 1);
  await expect(page.locator('#settings-controls-conflict')).toContainText('Передняя нога');
  await page.locator('#settings-controls-override').click();
  await expect(page.locator('#settings-pad-p2-rearKick')).toHaveText('B/○');
  await expect.poll(async () => (await storedControls(page)).gamepad.p2.rearKick).toEqual([1]);
});

test('a lost pad during capture shows an honest status and Esc leaves a clean way out', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  await installPad(page);
  await page.clock.install({ time: new Date('2026-01-01T09:00:00Z') });
  await openGame(page);
  await tap(page, 0); // the page pad joins the shell before the settings open
  await openPadControls(page);

  await page.locator('#settings-pad-p2-jump').click();
  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(false));
  await page.clock.runFor(120);
  await expect(page.locator('#settings-controls-status')).toContainText('ОТКЛЮЧЁН');
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-pad-p2-jump')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(page.locator('#menu')).toBeVisible();

  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(true));
  await page.clock.runFor(120);
  await tap(page, 0);
  await page.clock.runFor(120);
  await expect(page.locator('#game-pad-status')).toContainText('ГОТОВ');
});

const savedSettings = (gamepad: { p1: PadProfile; p2: PadProfile }): string => JSON.stringify({
  version: 1,
  locale: 'ru',
  soundEnabled: true,
  dev: { showHitboxes: false, combatCameraEnabled: true },
  controls: { keyboard: { p1: DEFAULT_KEYBOARD_P1, p2: DEFAULT_KEYBOARD_P2 }, gamepad },
});

test('the solo fight reads the rebound P1 pad and the reference prints its caps', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installPad(page);
  await page.addInitScript(`localStorage.setItem('mu-boxer.settings', ${JSON.stringify(savedSettings({ p1: padWith({ light: [6] }), p2: DEFAULT_PAD_PROFILE }))})`);
  await page.clock.install({ time: new Date('2026-11-25T09:00:00Z') });
  await page.goto(`${fightUrl}?renderScale=0.25`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-25T10:00:00Z'));
  await page.locator('#training-mode').check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  // The selection press is consumed; the second press of LT strikes.
  await tap(page, 6);
  await tap(page, 6);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', 'jab');
  await page.clock.runFor(2600);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', '');
  // The old face button drives nothing.
  await tap(page, 0);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', '');

  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-list')).toContainText('LT');
  await expect(page.locator('#guide-list')).not.toContainText('A/×');
});

test('the PvP pause remaps a live seat pad, the new button strikes and labels follow the seats', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  test.setTimeout(240_000);
  await installPads(page);
  await page.addInitScript(`localStorage.setItem('mu-boxer.settings', ${JSON.stringify(savedSettings({ p1: DEFAULT_PAD_PROFILE, p2: padWith({ light: [6] }) }))})`);
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();

  const slotTap = async (slot: number, index: number): Promise<void> => {
    await padButton(page, slot, index, true);
    await page.waitForTimeout(80);
    await padButton(page, slot, index, false);
    await page.waitForTimeout(80);
  };
  await slotTap(0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await slotTap(0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'two');
  await slotTap(0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await slotTap(1, 0);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await slotTap(1, 15); // D-pad right: directions never remap
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await slotTap(1, 0); // the physical South confirms whatever the seat profile assigns
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await slotTap(0, 0); // P1's South confirms the default arena
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });

  // P1 keeps the default face light; the rebound P2 light now lives on LT.
  const technique = page.locator('#player-technique');
  await padButton(page, 0, 0, true);
  await page.waitForTimeout(120);
  await padButton(page, 0, 0, false);
  await expect(technique).toContainText('P1');
  await expect(technique).toBeHidden({ timeout: 15_000 });
  await padButton(page, 1, 6, true);
  await page.waitForTimeout(120);
  await padButton(page, 1, 6, false);
  await expect(technique).toContainText('P2');
  await expect(technique).toContainText('ТЫЧОК');
  await expect(technique).toBeHidden({ timeout: 15_000 });
  await padButton(page, 1, 0, true);
  await page.waitForTimeout(120);
  await padButton(page, 1, 0, false);
  await page.waitForTimeout(200);
  await expect(technique).toBeHidden({ timeout: 5_000 });

  // The pause reference prints the seat's own pad caps.
  await padButton(page, 0, 9, true);
  await page.waitForTimeout(80);
  await padButton(page, 0, 9, false);
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#pause-guide').click();
  await page.locator('#versus-guide-p2').click();
  await expect(page.locator('#versus-guide-list')).toContainText('LT');
  await expect(page.locator('#versus-guide-list')).not.toContainText('A/×');
  await page.locator('#versus-guide-p1').click();
  await expect(page.locator('#versus-guide-list')).toContainText('A/×');
  await page.locator('#versus-guide-back').click();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });

  // The rebound button still strikes after resume, and the P2 profile survived the pause.
  await padButton(page, 1, 6, true);
  await page.waitForTimeout(120);
  await padButton(page, 1, 6, false);
  await expect(technique).toContainText('ТЫЧОК');
  await expect(technique).toBeHidden({ timeout: 15_000 });
});
