import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { moves } from '../src/fight/moves.ts';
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
      pad.setButton(14, (left as number) > 0);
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
  await walkAndKick(page, true);
}

/**
 * Wins the released Angelika Story fight (#1090) with pad input: the padded
 * Boxer closes on foot, holds the crouching guard with the left bumper while
 * the named CPU acts, and presses the low light in the free windows.
 */
export async function winAngelikaWithPad(page: Page): Promise<void> {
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
      pad.setButton(14, (left as number) > 0);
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
 * Wins the released Angelika Story fight (#1090) with real keyboard input:
 * her standing silhouette sits below the Boxer's high jab line, so the Boxer
 * closes on foot, holds the crouching guard while the CPU attacks and answers
 * free windows with the grounded low strike.
 */
export async function winAngelikaFight(page: Page): Promise<void> {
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

export interface GrandmaPlanSample {
  playerX: number; workerX: number; playerY: number; playerGuard: number;
  playerAction: string; playerReaction: string; workerAction: string; workerActionTime: number;
}

export interface GrandmaPlan {
  left: boolean; right: boolean; down: boolean; block: boolean; rearKick: boolean;
}

/**
 * One keyboard- and pad-independent decision against the released Grandma
 * (#1020) from the arena's live diagnostic attributes alone: she cannot guard
 * while her own action is still running, so the Boxer walks in cleanly between
 * her actions (letting the guard meter recover), blocks only her active strike
 * windows and answers her post-active recovery with the standing rear kick.
 */
export function grandmaFightPlan(s: GrandmaPlanSample): GrandmaPlan {
  const idle = { left: false, right: false, down: false, block: false, rearKick: false };
  const gap = Math.abs(s.workerX - s.playerX);
  const tr = s.workerX > s.playerX;
  const wKind = s.workerAction;
  const wMove = wKind && wKind in moves ? moves[wKind as keyof typeof moves] : undefined;
  const wRem = wMove ? wMove.cels.reduce((sum, cel) => sum + cel.duration, 0) - s.workerActionTime : 0;
  const wRecovering = !!(wMove && s.workerActionTime > wMove.windup + wMove.active + 1e-9);
  const canAct = s.playerAction === '' && s.playerReaction === '' && s.playerY === 0;

  if (canAct && wRecovering && wRem >= 0.14 && gap <= 390) {
    return { ...idle, rearKick: true };
  }
  if (canAct && gap > 350 && (wKind === '' || (wRecovering && wRem >= 0.14))) {
    return { ...idle, left: !tr, right: tr };
  }
  if (s.playerAction === '') {
    if (wMove) {
      const inWindow = s.workerActionTime <= wMove.windup + wMove.active + 0.04;
      return { ...idle, down: true, block: inWindow && s.playerGuard > 15 };
    }
    if (gap < 235) return { ...idle, left: tr, right: !tr };
    return { ...idle, down: true };
  }
  return idle;
}

async function grandmaPlanSample(page: Page): Promise<{ phase: string; plan: GrandmaPlan }> {
  const raw = await arena(page).evaluate((el: HTMLElement) => ({
    phase: el.dataset.phase ?? '',
    playerX: Number(el.dataset.playerX ?? 0), workerX: Number(el.dataset.workerX ?? 0),
    playerY: Number(el.dataset.playerY ?? 0), playerGuard: Number(el.dataset.playerGuard ?? 100),
    playerAction: el.dataset.playerAction ?? '', playerReaction: el.dataset.playerReaction ?? '',
    workerAction: el.dataset.workerAction ?? '', workerActionTime: Number(el.dataset.workerActionTime ?? 0),
  }));
  return { phase: raw.phase, plan: grandmaFightPlan(raw) };
}

/**
 * Wins the released Grandma Story fight (#1020) with real keyboard input on the
 * mfc-queue Story host: walks in on foot, guards only her active strike windows
 * with a crouching guard and answers her unguardable recovery with the rear kick.
 */
export async function winGrandmaFight(page: Page): Promise<void> {
  const arenaEl = arena(page);
  await arenaEl.focus();
  const held = new Set<string>();
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !held.has(key)) { await page.keyboard.down(key); held.add(key); }
    if (!down && held.has(key)) { await page.keyboard.up(key); held.delete(key); }
  };
  for (let i = 0; i < 8000; i++) {
    const { phase, plan } = await grandmaPlanSample(page);
    if (phase !== 'fighting') break;
    await setKey('KeyA', plan.left);
    await setKey('KeyD', plan.right);
    await setKey('KeyS', plan.down);
    await setKey('KeyL', plan.block);
    if (plan.rearKick) {
      for (const key of [...held]) await setKey(key, false);
      await page.keyboard.down('KeyM');
      await page.clock.runFor(30);
      await page.keyboard.up('KeyM');
      await page.clock.runFor(15);
    } else {
      await page.clock.runFor(20);
    }
  }
  for (const key of [...held]) await setKey(key, false);
  await page.keyboard.up('KeyM');
  for (let i = 0; i < 120 && (await arenaEl.getAttribute('data-phase')) === 'ending'; i++) await page.clock.runFor(200);
  for (let i = 0; i < 60 && (await arenaEl.getAttribute('data-phase')) !== 'win'; i++) await page.clock.runFor(200);
  await page.clock.runFor(300);
}

/**
 * Wins the released Grandma Story fight (#1020) with emulated pad input alone:
 * D-pad walk, left-bumper crouching guard and North-button rear-kick answers on
 * her unguardable recovery windows.
 */
export async function winGrandmaWithPad(page: Page): Promise<void> {
  const arenaEl = arena(page);
  for (let i = 0; i < 8000; i++) {
    const { phase, plan } = await grandmaPlanSample(page);
    if (phase !== 'fighting') break;
    await page.evaluate(values => {
      const pad = (window as unknown as PadWindow).__pad;
      pad.setButton(14, values[0]); pad.setButton(15, values[1]);
      pad.setButton(13, values[2]); pad.setButton(4, values[3]);
    }, [plan.left, plan.right, plan.down, plan.block]);
    if (plan.rearKick) {
      await page.evaluate(() => {
        const pad = (window as unknown as PadWindow).__pad;
        for (const index of [14, 15, 13, 4]) pad.setButton(index, false);
        pad.setButton(3, false);
      });
      await page.clock.runFor(30);
      await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(3, true));
      await page.clock.runFor(30);
      await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(3, false));
      await page.clock.runFor(30);
    } else {
      await page.clock.runFor(20);
    }
  }
  await page.evaluate(() => {
    const pad = (window as unknown as PadWindow).__pad;
    for (const index of [3, 4, 13, 14, 15]) pad.setButton(index, false);
  });
  for (let i = 0; i < 120 && (await arenaEl.getAttribute('data-phase')) === 'ending'; i++) await page.clock.runFor(200);
  for (let i = 0; i < 60 && (await arenaEl.getAttribute('data-phase')) !== 'win'; i++) await page.clock.runFor(200);
  await page.clock.runFor(300);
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


/** Walk back into range after knockback and interrupt a slow windup with rear kicks. */
export async function walkAndKick(page: Page, gamepad: boolean, until: 'ending' | 'result' = 'result'): Promise<void> {
  const ring = arena(page);
  await ring.focus();
  for (let i = 0; i < 400; i++) {
    const { phase, right } = await ring.evaluate(el => ({
      phase: el.dataset.phase, right: Number(el.dataset.workerX) >= Number(el.dataset.playerX),
    }));
    if (phase !== 'fighting') break;
    if (gamepad) {
      await page.evaluate(towardRight => {
        const pad = (window as unknown as PadWindow).__pad;
        pad.setButton(14, !towardRight);
        pad.setButton(15, towardRight);
        pad.setButton(3, true);
      }, right);
      await page.clock.runFor(40);
      await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(3, false));
    } else {
      await page.keyboard.up(right ? 'KeyA' : 'KeyD');
      await page.keyboard.down(right ? 'KeyD' : 'KeyA');
      await page.keyboard.down('KeyM');
      await page.clock.runFor(40);
      await page.keyboard.up('KeyM');
    }
    await page.clock.runFor(210);
  }
  if (gamepad) {
    await page.evaluate(() => {
      for (const index of [3, 14, 15]) (window as unknown as PadWindow).__pad.setButton(index, false);
    });
  } else {
    await page.keyboard.up('KeyA');
    await page.keyboard.up('KeyD');
  }
  if (until === 'result') await page.clock.runFor(3000);
}

export async function winBanditFight(page: Page): Promise<void> {
  await walkAndKick(page, false);
}

export async function winBanditWithPad(page: Page): Promise<void> {
  await walkAndKick(page, true);
}
