import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { harness } from '../browser-harness.ts';

export const origin = harness.previewBase;
export const fightUrl = `${origin}/fight.html`;
export const gameUrl = `${origin}/game.html`;
export const arena = (page: Page) => page.locator('#arena');
export const body = (page: Page) => page.locator('body');
export const num = async (page: Page, key: string) => Number(await arena(page).getAttribute(`data-${key}`));
export const duration = (id: string) => scenes.find(scene => scene.id === id)!.duration;

export type PadWindow = Window & {
  __pad: {
    setButton(index: number, pressed: boolean, value?: number): void;
    setAxis(index: number, value: number): void;
    connect(connected: boolean): void;
  };
};

export async function installPad(page: Page, options: { mapping?: string; id?: string } = {}): Promise<void> {
  await page.addInitScript(({ mapping, id }) => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    const axes = [0, 0, 0, 0];
    const state = { connected: true };
    const gamepad = { id, index: 0, connected: true, mapping, timestamp: 0, buttons, axes };
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => (state.connected ? [gamepad] : []),
    });
    const pad = {
      setButton(index: number, pressed: boolean, value = pressed ? 1 : 0) {
        buttons[index]!.pressed = pressed; buttons[index]!.value = value;
      },
      setAxis(index: number, value: number) { axes[index] = value; },
      connect(connected: boolean) { state.connected = connected; gamepad.connected = connected; },
    };
    (window as unknown as PadWindow).__pad = pad;
  }, { mapping: options.mapping ?? 'standard', id: options.id ?? 'Xbox Wireless Controller' });
}

export async function press(page: Page, index: number): Promise<void> {
  await page.evaluate(([button]) => (window as unknown as PadWindow).__pad.setButton(button as number, true), [index]);
  await page.clock.runFor(40);
  await page.evaluate(([button]) => (window as unknown as PadWindow).__pad.setButton(button as number, false), [index]);
  await page.clock.runFor(60);
}

export async function button(page: Page, index: number, down: boolean): Promise<void> {
  await page.evaluate(([value, pressed]) => (window as unknown as PadWindow).__pad.setButton(value as number, pressed as boolean), [index, down]);
  await page.clock.runFor(30);
}

export async function selectPad(page: Page): Promise<void> {
  await press(page, 0);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
}

export async function openTraining(page: Page): Promise<void> {
  // Only pad-mechanics specs use this entry, and their contract is data attributes, so the reduced raster applies.
  await page.goto(`${fightUrl}?renderScale=0.25`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-01-01T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

export async function closeDistance(page: Page, target = 200): Promise<void> {
  await button(page, 15, true);
  for (let i = 0; i < 40 && Math.abs(await num(page, 'worker-x') - await num(page, 'player-x')) > target; i++) {
    await page.clock.runFor(80);
  }
  await button(page, 15, false);
  await page.clock.runFor(80);
}

export async function openGame(page: Page, options: { renderScale?: number; difficulty?: 'warmup' | 'street' } = {}): Promise<void> {
  if (options.difficulty) {
    await page.addInitScript(difficulty => localStorage.setItem('mu-boxer.settings', JSON.stringify({ version: 1, difficulty })), options.difficulty);
  }
  const query = options.renderScale === undefined ? '' : `?renderScale=${options.renderScale}`;
  await page.goto(`${gameUrl}${query}`);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.clock.pauseAt(new Date('2026-01-01T10:00:00Z'));
}

/**
 * The precinct Officer opens in his shot band. A one-frame tap never arrives,
 * and soaking every travelling shot unreplied leaves too little health. The
 * walk-in keeps the 48/256 ms cross chain, but any started aim or live flight
 * is met with the facing guard: the #827 arrival still breaks it for zero HP,
 * and the shared wait after each release buys the walk-in back for free (#732).
 * Short holds and the 30/180 ms worker cadence sit on a razor margin that
 * headless Chrome loses.
 */
export async function beatOfficerWithPad(page: Page): Promise<void> {
  for (let i = 0; i < 160; i++) {
    if (await arena(page).getAttribute('data-phase') !== 'fighting') break;
    const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
    const aimed = ((await arena(page).getAttribute('data-worker-action')) ?? '').startsWith('shot')
      || Number(await arena(page).getAttribute('data-shots')) > 0;
    await page.evaluate(([left, right, block]) => {
      const pad = (window as unknown as PadWindow).__pad;
      pad.setButton(14, (left as number) < 0);
      pad.setButton(15, (right as number) > 0);
      pad.setButton(0, false);
      pad.setButton(4, (block as boolean));
    }, [wx < px ? 1 : 0, wx > px ? 1 : 0, aimed]);
    await page.clock.runFor(48);
    if (await arena(page).getAttribute('data-phase') !== 'fighting') break;
    if (aimed) {
      await page.clock.runFor(256);
      continue;
    }
    await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, true));
    await page.clock.runFor(256);
  }
  await page.evaluate(() => {
    const pad = (window as unknown as PadWindow).__pad;
    for (const index of [0, 14, 15]) pad.setButton(index, false);
  });
  await page.clock.runFor(3000);
}

export async function winWithPad(page: Page): Promise<void> {
  for (let i = 0; i < 220; i++) {
    if (await arena(page).getAttribute('data-phase') !== 'fighting') break;
    const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
    await page.evaluate(([left, right]) => {
      const pad = (window as unknown as PadWindow).__pad;
      pad.setButton(14, (left as number) < 0);
      pad.setButton(15, (right as number) > 0);
      pad.setButton(0, false);
    }, [wx < px ? 1 : 0, wx > px ? 1 : 0]);
    await page.clock.runFor(30);
    await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, true));
    await page.clock.runFor(180);
    await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, false));
  }
  await page.evaluate(() => {
    const pad = (window as unknown as PadWindow).__pad;
    for (const index of [0, 14, 15]) pad.setButton(index, false);
  });
  await page.clock.runFor(3000);
}

/**
 * Wins a Story fight against a shorter or still-standing named CPU with pad
 * input: the padded Boxer closes on foot, holds the crouching guard with the
 * left bumper while the named CPU acts, and presses the low light in the free
 * windows.
 */
async function winCrouchingPressureWithPad(page: Page): Promise<void> {
  const arenaEl = arena(page);
  for (let i = 0; i < 3000; i++) {
    if (await arenaEl.getAttribute('data-phase') !== 'fighting') break;
    const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
    const gap = Math.abs(wx - px);
    const toward = gap > 150;
    const threaten = ((await arenaEl.getAttribute('data-worker-action')) ?? '') !== '';
    const playerAction = (await arenaEl.getAttribute('data-player-action')) ?? '';
    await page.evaluate(([left, right, down, block]) => {
      const pad = (window as unknown as PadWindow).__pad;
      pad.setButton(14, left as boolean);
      pad.setButton(15, right as boolean);
      pad.setButton(13, down as boolean);
      pad.setButton(4, block as boolean);
    }, [toward && wx < px, toward && wx > px, !toward || threaten, threaten]);
    if (!toward && !threaten && playerAction === '') {
      await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, true));
      await page.clock.runFor(30);
      await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, false));
      await page.clock.runFor(20);
    } else {
      await page.clock.runFor(20);
    }
  }
  await page.evaluate(() => {
    const pad = (window as unknown as PadWindow).__pad;
    for (const index of [0, 4, 13, 14, 15]) pad.setButton(index, false);
  });
  await page.clock.runFor(3000);
}

/** Wins the released Angelika Story fight (#1090) through the crouching pressure route. */
export async function winAngelikaWithPad(page: Page): Promise<void> {
  await winCrouchingPressureWithPad(page);
}

/** Wins the released Bandit Story fight (#1042) through the crouching pressure route. */
export async function winBanditWithPad(page: Page): Promise<void> {
  await winCrouchingPressureWithPad(page);
}

/**
 * Wins the released Animator Story fight (#858) with the pad: the named CPU
 * guards live threats and paces its own starts, so the pad Boxer holds the
 * bumper guard and answers every committed CPU action with sampled South
 * jabs — the interrupt route the keyboard exchange runs, on the pad's buttons.
 */
export async function winAnimatorWithPad(page: Page): Promise<void> {
  // The named CPU parks just outside the Boxer's jab reach and backs off while
  // a Boxer action recovers, so the pad Boxer keeps the chase direction held
  // the whole time — the walk advances between jabs because an action pins it —
  // and South-spams at the reachable band until the cornered CPU's guard
  // breaks: the same continuous pressure that wins the Worker fight.
  for (let i = 0; i < 340; i++) {
    if (await arena(page).getAttribute('data-phase') !== 'fighting') break;
    const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
    await page.evaluate(([left, right]) => {
      const pad = (window as unknown as PadWindow).__pad;
      pad.setButton(14, (left as number) < 0);
      pad.setButton(15, (right as number) > 0);
      pad.setButton(4, false);
    }, [wx < px ? 1 : 0, wx > px ? 1 : 0]);
    // Walk phase: the held direction really moves while no action pins it.
    await page.clock.runFor(170);
    // Jab phase: the hold stays sampled, the walk stalls under the action.
    await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, true));
    await page.clock.runFor(50);
    await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, false));
    await page.clock.runFor(120);
  }
  await page.evaluate(() => {
    const pad = (window as unknown as PadWindow).__pad;
    for (const index of [0, 4, 14, 15]) pad.setButton(index, false);
  });
  await page.clock.runFor(3000);
}

/**
 * Wins a passive Story placeholder with real keyboard input: walks toward the
 * dummy, throws jabs and reports whether the dedicated hurt pose appeared.
 */
export async function winPassiveWithKeys(page: Page, onHurt?: () => Promise<void>): Promise<boolean> {
  await arena(page).focus();
  let hurt = false;
  for (let i = 0; i < 240; i++) {
    if (await arena(page).getAttribute('data-phase') !== 'fighting') break;
    const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
    const key = wx >= px ? 'KeyD' : 'KeyA';
    await page.keyboard.up(key === 'KeyD' ? 'KeyA' : 'KeyD');
    await page.keyboard.down(key);
    await page.clock.runFor(120);
    await page.keyboard.press('KeyJ');
    for (let step = 0; step < 6; step++) {
      await page.clock.runFor(30);
      if (!hurt && await arena(page).getAttribute('data-worker-pose') === '1') {
        hurt = true;
        await onHurt?.();
      }
    }
  }
  await page.keyboard.up('KeyA');
  await page.keyboard.up('KeyD');
  await page.clock.runFor(3000);
  return hurt;
}

/**
 * Wins the released Slider Story fight (#943) with the same keyboard pressure
 * route used against the named Animator CPU.
 */
export async function winSliderFight(page: Page): Promise<void> {
  await winAnimatorFight(page);
}

/**
 * Wins a Story fight against a low or still-standing named CPU with real
 * keyboard input: the Boxer closes on foot, holds the crouching guard while
 * the CPU attacks and answers free windows with the grounded low strike.
 */
async function winCrouchingPressureFight(page: Page): Promise<void> {
  const arenaEl = arena(page);
  await arenaEl.focus();
  const attr = async (key: string): Promise<string> => (await arenaEl.getAttribute(`data-${key}`)) ?? '';
  const held = new Set<string>();
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !held.has(key)) { await page.keyboard.down(key); held.add(key); }
    if (!down && held.has(key)) { await page.keyboard.up(key); held.delete(key); }
  };
  for (let i = 0; i < 3000; i++) {
    if (await attr('phase') !== 'fighting') break;
    const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
    const gap = Math.abs(wx - px);
    const toward = gap > 150;
    const threaten = (await attr('worker-action')) !== '';
    await setKey('KeyA', toward && wx < px);
    await setKey('KeyD', toward && wx > px);
    await setKey('KeyL', threaten);
    await setKey('KeyS', !toward || threaten);
    if (!toward && !threaten && await attr('player-action') === '' && await attr('player-reaction') === '') {
      await page.keyboard.down('KeyJ');
      await page.clock.runFor(30);
      await page.keyboard.up('KeyJ');
    } else {
      await page.clock.runFor(20);
    }
  }
  for (const key of [...held]) await setKey(key, false);
  await page.keyboard.up('KeyJ');
  await page.clock.runFor(3000);
}

/** Wins the released Angelika Story fight (#1090) through the crouching pressure route. */
export async function winAngelikaFight(page: Page): Promise<void> {
  await winCrouchingPressureFight(page);
}

/** Wins the released Bandit Story fight (#1042) through the crouching pressure route. */
export async function winBanditFight(page: Page): Promise<void> {
  await winCrouchingPressureFight(page);
}

/**
 * Wins the released Animator Story fight (#858) with real keyboard input: the
 * named CPU closes, guards live threats and attacks on its own cadence, so the
 * Boxer holds the facing guard between sampled jabs until the guard chips
 * break and the round ends in a real KO — no staged state, no passive pose
 * report.
 */
export async function winAnimatorFight(page: Page): Promise<void> {
  await arena(page).focus();
  for (let i = 0; i < 320; i++) {
    if (await arena(page).getAttribute('data-phase') !== 'fighting') break;
    const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
    if (Math.abs(wx - px) > 330) {
      // The CPU backed off a spent threat: chase with the guard down.
      await page.keyboard.up('KeyL');
      const key = wx >= px ? 'KeyD' : 'KeyA';
      await page.keyboard.up(key === 'KeyD' ? 'KeyA' : 'KeyD');
      await page.keyboard.down(key);
      await page.clock.runFor(120);
      await page.keyboard.up(key);
      await page.keyboard.down('KeyL');
      continue;
    }
    await page.keyboard.up('KeyL');
    await page.clock.runFor(30);
    await page.keyboard.down('KeyJ');
    await page.clock.runFor(40);
    await page.keyboard.up('KeyJ');
    await page.clock.runFor(150);
    await page.keyboard.down('KeyJ');
    await page.clock.runFor(40);
    await page.keyboard.up('KeyJ');
    await page.clock.runFor(140);
    await page.keyboard.down('KeyL');
    await page.clock.runFor(40);
  }
  await page.keyboard.up('KeyL');
  await page.clock.runFor(3000);
}
