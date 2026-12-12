import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

type AudioProbe = Window & { audioSources: number; whistleOscillators: number };
const origin = harness.previewBase;

/** Counts the audio graph sources the fight sound creates, the same probe `fight-audio.spec.ts` uses. */
async function trackAudio(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const browser = window as unknown as AudioProbe;
    browser.audioSources = 0;
    browser.whistleOscillators = 0;
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      createBufferSource(): AudioBufferSourceNode { browser.audioSources += 1; return super.createBufferSource(); }
      createOscillator(): OscillatorNode {
        browser.audioSources += 1;
        const oscillator = super.createOscillator();
        // The human whistle is the only voice starting at or above 1.8 kHz (#569);
        // the impact, bell and KO voices stay under 300 Hz.
        const schedule = oscillator.frequency.setValueAtTime.bind(oscillator.frequency);
        oscillator.frequency.setValueAtTime = (value: number, at: number) => {
          if (value >= 1800) browser.whistleOscillators += 1;
          return schedule(value, at);
        };
        return oscillator;
      }
    };
  });
}
const sources = (page: Page) => page.evaluate(() => (window as unknown as AudioProbe).audioSources);
const whistles = (page: Page) => page.evaluate(() => (window as unknown as AudioProbe).whistleOscillators);
const settings = (soundEnabled: boolean): string => JSON.stringify({
  version: 1, locale: 'ru', soundEnabled, dev: { showHitboxes: false, combatCameraEnabled: false },
});

/** The standalone fight hosts every registered fighter; this opens Officer against Officer. */
async function openSolo(page: Page, soundEnabled: boolean): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings(soundEnabled));
  await page.goto(`${origin}/fight.html?renderScale=0.25`);
  await page.selectOption('#lineup-p1', 'officer');
  await page.selectOption('#lineup-p2', 'officer');
  // The training dummy keeps the opposing seat quiet, so the human call is the
  // only call and the drill never races the CPU's own shepherd.
  await page.locator('#training-mode').check();
  await page.locator('#start').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  await page.locator('#arena').focus();
}
/** P1's dog chord: hold down, press the heavy button, release down. */
async function callDog(page: Page): Promise<void> {
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(60);
  await page.keyboard.press('KeyK');
  await page.waitForTimeout(60);
  await page.keyboard.up('KeyW');
}
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

test('the Officer call sounds the one whistle with no HUD count and still bites with sound on', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard chord and audio probe');
  test.setTimeout(120_000);
  await trackAudio(page);
  await openSolo(page, true);
  // The repeatable call keeps no HUD count (#644); the ammunition row stays the seat's readout.
  await expect(page.locator('#player-dog')).toHaveCount(0);
  await expect(page.locator('#player-ammo')).toBeVisible();
  // The training dummy makes no call; the human call adds the only whistle.
  expect(await whistles(page)).toBe(0);
  await callDog(page);
  // One short whistle is two high tones.
  await expect.poll(() => whistles(page)).toBe(2);
  const blown = await whistles(page);
  // The victim keeps its ordinary hit pose and a brief flash; the bite takes 15% of its max HP.
  await expect.poll(() => hp(page, 'worker')).toBe(240 - Math.round(240 * 0.15));
  await expect(page.locator('#player-dog')).toHaveCount(0);
  // Pause and resume never replay the spent whistle.
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.waitForTimeout(600);
  expect(await whistles(page)).toBe(blown);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('dog-whistle-spent.png') });
});

test('with the sound off the dog still comes and the whistle creates no source', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard chord and audio probe');
  test.setTimeout(120_000);
  await trackAudio(page);
  await openSolo(page, false);
  await callDog(page);
  await expect.poll(() => hp(page, 'worker')).toBe(204);
  await expect(page.locator('#player-dog')).toHaveCount(0);
  // The shared setting is off before the round starts: no voice at all, the dog still bites.
  expect(await sources(page)).toBe(0);
  expect(await whistles(page)).toBe(0);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('dog-sound-off.png') });
});

test('the pause guide lists the shepherd call with the seat chord', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit device matrix');
  test.setTimeout(120_000);
  await openSolo(page, false);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await page.locator('#guide-groups button').filter({ hasText: 'Собака' }).click();
  const dogRow = page.locator('#guide-list button').filter({ hasText: 'Вызов овчарки' });
  await expect(dogRow).toHaveCount(1);
  await expect(dogRow).toContainText('↑ + K');
  await page.screenshot({ path: info.outputPath('dog-guide.png') });
});

test.describe('touch-only panel', () => {
  test.use({ hasTouch: true });

  test('the touch panel owns a direct shepherd call button', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit device matrix');
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings(false));
    await page.goto(`${origin}/fight.html?renderScale=0.25`);
    await page.selectOption('#lineup-p1', 'officer');
    await page.selectOption('#lineup-p2', 'officer');
    // A training dummy keeps the opposing seat quiet, so the human call is the only one.
    await page.locator('#training-mode').check();
    await page.locator('#start').click();
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
    // The standalone layout keeps the secondary technique buttons in «more moves»,
    // outside the direction/attack panel: the direct call keeps its own data-input.
    await page.locator('.extra-moves summary').click();
    const button = page.locator('[data-input="dogSummon"]');
    await expect(button).toBeVisible();
    await expect(button).toContainText('СОБАКА');
    await button.tap();
    await expect.poll(() => hp(page, 'worker')).toBe(204);
    await expect(page.locator('#player-dog')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('dog-touch-call.png') });
  });
});
