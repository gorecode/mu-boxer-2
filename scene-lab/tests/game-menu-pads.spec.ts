import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Issue #306: combat rebinds must not move the menu layer. With P1 light on
 * LT, the physical South/East buttons still confirm and back out of the main
 * menu, the versus select, the pause and the result board, while LT keeps
 * striking only in the fight. Controlled `navigator.getGamepads`: this is API
 * emulation, not physical controllers. Presses wait for real animation frames,
 * so every edge is seen by the page pollers; a press consumed by a layer
 * transition (the reader's standing re-selection rule) is pressed again, and
 * every «does nothing» check runs after a positive control on the same screen.
 */
const origin = harness.previewBase;
const gameUrl = `${origin}/game.html`;

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
    connect(slot: number, connected: boolean): void;
  };
}

interface TechniqueWindow extends Window {
  /** Every non-empty technique label the HUD painted since the recorder was armed. */
  __techniqueLog: string[];
}

const setButton = (page: Page, slot: number, index: number, pressed: boolean): Promise<void> =>
  page.evaluate(({ slot, index, pressed }) => {
    (window as unknown as PadsWindow).__pads.setButton(slot, index, pressed);
  }, { slot, index, pressed });

const connect = (page: Page, slot: number, connected: boolean): Promise<void> =>
  page.evaluate(([value, live]) => {
    (window as unknown as PadsWindow).__pads.connect(value as number, live as boolean);
  }, [slot, connected]);

/** Two standard pads; P1 is the Xbox-shaped slot 0. */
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
      connect(slot, connected) { pads[slot]!.connected = connected; },
    };
  });
}

async function frames(page: Page, count = 4): Promise<void> {
  await page.evaluate(async (times: number) => {
    for (let i = 0; i < times; i += 1) {
      await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    }
  }, count);
}

/** One pad press; both edges live through several polled frames. */
async function tap(page: Page, slot: number, index: number): Promise<void> {
  await setButton(page, slot, index, true);
  await frames(page);
  await setButton(page, slot, index, false);
  await frames(page);
}

/** A held button for `count` frames, then a clean release. */
async function hold(page: Page, slot: number, index: number, count: number): Promise<void> {
  await setButton(page, slot, index, true);
  await frames(page, count);
  await setButton(page, slot, index, false);
  await frames(page);
}

/** Lets a just-asserted screen finish its mount before the next press. */
const settle = (page: Page): Promise<void> => frames(page, 3);

/**
 * The technique label lives only while its action runs — a jab ends after
 * 0.34 s — so a sample taken a fixed number of frames after the press races
 * the animation and misses it on a shard whose frames are slow (#491). The
 * recorder keeps every label the HUD paints; the test reads the transition
 * instead of sampling the live element.
 */
async function recordTechnique(page: Page): Promise<void> {
  await page.evaluate(() => {
    const node = document.querySelector('#player-technique');
    const log: string[] = [];
    (window as unknown as TechniqueWindow).__techniqueLog = log;
    if (!node) return;
    const record = (): void => { if (node.textContent) log.push(node.textContent); };
    record();
    new MutationObserver(record).observe(node, { childList: true, characterData: true, subtree: true });
  });
}

const techniqueLog = (page: Page): Promise<string> =>
  page.evaluate(() => (window as unknown as TechniqueWindow).__techniqueLog.join('\n'));

/** Steps the pad down until the target is focused. */
async function walkTo(page: Page, slot: number, targetId: string, maxSteps: number): Promise<void> {
  const focused = (): Promise<boolean> =>
    page.evaluate(id => document.activeElement?.id === id, targetId);
  for (let i = 0; i < maxSteps && !(await focused()); i += 1) await tap(page, slot, 13);
  await expect(page.locator(`#${targetId}`)).toBeFocused();
}

/** Presses until the condition holds; a press eaten by a layer transition repeats. */
async function pressUntil(
  page: Page,
  slot: number,
  index: number,
  condition: () => Promise<boolean>,
  tries = 3,
): Promise<void> {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    await tap(page, slot, index);
    if (await condition()) return;
  }
  throw new Error(`the pad press of button ${index} never reached its condition`);
}

const screenIs = (page: Page, screen: string): Promise<boolean> =>
  page.evaluate(value => document.body.dataset.screen === value, screen);

test('rebound combat buttons keep the physical menu keys from the main menu to the versus result', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(300_000);
  await installPads(page);
  await page.goto(`${gameUrl}?renderScale=0.25`);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await frames(page);

  // The first deliberate press only selects the page pad.
  await tap(page, 0, 0);

  // Main menu: a South step proves presses register, then LT confirms nothing.
  await tap(page, 0, 13);
  await expect(page.locator('#versus')).toBeFocused();
  await tap(page, 0, 6);
  await expect(page.locator('#versus')).toBeFocused();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');

  // South walks the focus and confirms: settings open without the mouse.
  await walkTo(page, 0, 'settings', 5);
  await pressUntil(page, 0, 0, () => screenIs(page, 'settings'));
  await settle(page);

  // Rebind P1 light onto LT; the conflict names jump and the override moves it.
  await page.locator('#settings-tab-controls').click();
  await page.locator('#settings-controls-device-gamepad').click();
  await expect(page.locator('#settings-pad-p1-light')).toHaveText('A/×');
  await page.locator('#settings-pad-p1-light').click();
  await expect(page.locator('#settings-pad-p1-light')).toHaveAttribute('aria-pressed', 'true');
  // The arming baseline eats the first front; the next fresh press records.
  await tap(page, 0, 6);
  await tap(page, 0, 6);
  await expect(page.locator('#settings-controls-conflict')).toContainText('Прыжок');
  await page.locator('#settings-controls-override').click();
  await expect(page.locator('#settings-pad-p1-light')).toHaveText('LT');
  await settle(page);

  // East backs out to the menu, South reopens the focused item, East returns.
  await pressUntil(page, 0, 1, () => screenIs(page, 'menu'));
  await settle(page);
  await expect(page.locator('#settings')).toBeFocused();
  await pressUntil(page, 0, 0, () => screenIs(page, 'settings'));
  await settle(page);
  await pressUntil(page, 0, 1, () => screenIs(page, 'menu'));
  await settle(page);

  // Versus sits three South steps below the focused settings item (wrap
  // through the fullscreen control); South opens the roster.
  await walkTo(page, 0, 'versus', 3);
  await pressUntil(page, 0, 0, () => screenIs(page, 'versus-select'));
  await settle(page);

  // Both seats join and confirm on the physical South; P1's light is on LT now.
  await pressUntil(page, 0, 0, () => page.locator('#versus-seat-p1').getAttribute('data-joined').then(value => value === 'true'));
  await pressUntil(page, 0, 0, () => page.locator('#versus-seat-p1').getAttribute('data-ready').then(value => value === 'true'));
  await pressUntil(page, 1, 0, () => page.locator('#versus-seat-p2').getAttribute('data-joined').then(value => value === 'true'));
  await pressUntil(page, 1, 0, () => page.locator('#versus-select').getAttribute('data-phase').then(value => value === 'arena'));
  await settle(page);
  await pressUntil(page, 0, 0, () => screenIs(page, 'versus'));
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  await settle(page);

  // In the fight LT strikes; the menu layer is not listening here. Record the
  // painted label so the check observes the action however fast it ends.
  await expect(page.locator('#player-technique')).toBeHidden();
  await recordTechnique(page);
  await setButton(page, 0, 6, true);
  await expect.poll(() => techniqueLog(page), { message: 'a fresh LT must start a P1 jab' }).toContain('ДЖЕБ');
  await expect.poll(() => techniqueLog(page)).toContain('P1');
  await setButton(page, 0, 6, false);
  await frames(page);

  // PvP pause: a South step proves the pause nav, LT confirms nothing, South resumes.
  await pressUntil(page, 0, 9, () => page.locator('#pause-card').isVisible());
  await settle(page);
  await tap(page, 0, 13);
  await expect(page.locator('#resume')).toBeFocused();
  await tap(page, 0, 6);
  await expect(page.locator('#resume')).toBeFocused();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await pressUntil(page, 0, 0, () => page.evaluate(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting'));
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });

  // East closes the guide over the pause: pause, walk to it, open, back out.
  await pressUntil(page, 0, 9, () => page.locator('#pause-card').isVisible());
  await settle(page);
  await walkTo(page, 0, 'pause-guide', 2);
  await pressUntil(page, 0, 0, () => page.locator('#versus-guide-list').isVisible());
  await pressUntil(page, 0, 1, () => page.locator('#versus-guide-list').isHidden());
  await tap(page, 0, 12);
  await expect(page.locator('#resume')).toBeFocused();
  await pressUntil(page, 0, 0, () => page.evaluate(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting'));

  // A real match: walk in and jab with the rebound LT until the result board.
  const resultShown = (): Promise<boolean> =>
    page.evaluate(() => !document.querySelector<HTMLDivElement>('#versus-result')?.hidden);
  for (let burst = 0; burst < 80 && !(await resultShown()); burst += 1) {
    await hold(page, 0, 15, 36);
    for (let jab = 0; jab < 8; jab += 1) {
      if (await resultShown()) break;
      if ((await page.locator('#arena').getAttribute('data-phase')) !== 'fighting') break;
      await tap(page, 0, 6);
    }
  }
  await expect(page.locator('#versus-result')).toBeVisible({ timeout: 60_000 });
  await settle(page);

  // Result: a South step proves the board nav, LT does not rematch, South does.
  await tap(page, 0, 13);
  await expect(page.locator('#versus-rematch')).toBeFocused();
  await tap(page, 0, 13);
  await expect(page.locator('#versus-reselect')).toBeFocused();
  await tap(page, 0, 12);
  await expect(page.locator('#versus-rematch')).toBeFocused();
  await tap(page, 0, 6);
  await expect(page.locator('#versus-rematch')).toBeFocused();
  await expect(page.locator('#versus-result')).toBeVisible();
  await pressUntil(page, 0, 0, () => page.locator('#versus-result').isHidden());
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  await settle(page);

  // A lost pad frees the seat and pauses; a fresh press takes the seat again.
  await connect(page, 0, false);
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p1-lost', 'true', { timeout: 10_000 });
  await expect(page.locator('#pause-card')).toBeVisible();
  await connect(page, 0, true);
  await pressUntil(page, 0, 0, () => page.locator('.versus-fight').getAttribute('data-p1-lost').then(value => value === 'false'));
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p1-device', /^pad:/);
  await settle(page);

  // The pad walks the paused card to «В меню» and exits without the mouse.
  await walkTo(page, 0, 'versus-quit', 5);
  await pressUntil(page, 0, 0, () => screenIs(page, 'menu'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu', { timeout: 10_000 });
});
