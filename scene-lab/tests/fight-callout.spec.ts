import { expect, test, type Page } from '@playwright/test';
import { skipIntro } from './cutscene-input.ts';
test.setTimeout(90_000);

const COMBO_TEXT = /\d+\s+(?:HITS? IN A ROW|УДАР(?:А|ОВ)? ПОДРЯД) ·\s−\d+ HP \(\d+%\)/;
const COMBO_DAMAGE = /−\d+ HP \(\d+%\)/;

async function begin(page: Page, training: boolean, locale?: string): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-22T09:00:00Z') });
  if (locale) {
    await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
      version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
    }));
  }
  // The layout contract is on the DOM and CSS boxes; the reduced raster keeps frames cheap.
  await page.goto('./fight.html?renderScale=0.25');
  await expect(page.locator('#start')).toHaveText(/НАЧАТЬ БОЙ →|START THE FIGHT →/);
  await page.clock.pauseAt(new Date('2026-11-22T10:00:00Z'));
  if (training) await page.locator('#training-mode').check();
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
}

async function close(page: Page): Promise<void> {
  await page.locator('#arena').focus();
  await page.keyboard.down('d');
  await page.clock.runFor(1500);
  await page.keyboard.up('d');
}

interface Box { x: number; y: number; width: number; height: number }

function assertNoOverlap(a: Box, b: Box): void {
  const separate = a.x + a.width <= b.x + .5 || b.x + b.width <= a.x + .5
    || a.y + a.height <= b.y + .5 || b.y + b.height <= a.y + .5;
  expect(separate, `boxes overlap: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`).toBe(true);
}

/** The compact chip must sit in the bottom band of this arena shell, inside it, on one line. */
async function assertComboChip(page: Page): Promise<void> {
  const arenaBox = await page.locator('.arena-shell').boundingBox() as Box;
  const chip = await page.locator('#callout').boundingBox() as Box;
  expect(await page.locator('#callout').getAttribute('data-mode')).toBe('combo');
  await expect(page.locator('#callout')).toHaveText(COMBO_TEXT);
  expect(chip.height, 'the combo feedback must stay on one line').toBeLessThan(44);
  expect(chip.y, 'the chip belongs to the bottom band, below the fighters').toBeGreaterThan(arenaBox.y + arenaBox.height * .78);
  expect(chip.x).toBeGreaterThanOrEqual(arenaBox.x - 1);
  expect(chip.x + chip.width).toBeLessThanOrEqual(arenaBox.x + arenaBox.width + 1);
  const hud = await page.locator('.hud').boundingBox() as Box;
  assertNoOverlap(chip, hud);
  // The damage figure stays readable in the same line as the hit count.
  expect(COMBO_DAMAGE.test(await page.locator('#callout').innerText())).toBe(true);
}

async function assertAnnounceCentered(page: Page, text: RegExp): Promise<void> {
  const arenaBox = await page.locator('.arena-shell').boundingBox() as Box;
  const callout = await page.locator('#callout').boundingBox() as Box;
  await expect(page.locator('#callout')).toHaveText(text);
  expect(await page.locator('#callout').getAttribute('data-mode')).not.toBe('combo');
  expect(Math.abs(callout.x - arenaBox.x)).toBeLessThan(2);
  expect(Math.abs(callout.width - arenaBox.width)).toBeLessThan(4);
  expect(callout.y).toBeGreaterThan(arenaBox.y);
  const fontSize = await page.locator('#callout').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize, 'the announce treatment keeps its large type').toBeGreaterThanOrEqual(18);
}

async function assertKoCentered(page: Page): Promise<void> {
  const arenaBox = await page.locator('.arena-shell').boundingBox() as Box;
  const ko = await page.locator('#ko-callout').boundingBox() as Box;
  await expect(page.locator('#ko-callout')).toBeVisible();
  await expect(page.locator('#ko-callout')).toHaveText('K.O.');
  const center = arenaBox.x + arenaBox.width / 2;
  expect(Math.abs(ko.x + ko.width / 2 - center), 'K.O. stays horizontally centered').toBeLessThan(2);
  expect(ko.y + ko.height / 2).toBeGreaterThan(arenaBox.y);
  expect(ko.y + ko.height / 2).toBeLessThan(arenaBox.y + arenaBox.height);
  const fontSize = await page.locator('#ko-callout').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize, 'K.O. keeps its announcement size').toBeGreaterThanOrEqual(40);
}

test('the live combo callout is a compact bottom chip clear of the fighters and the guard HUD', async ({ page }) => {
  await begin(page, true);
  await close(page);
  await page.locator('#training-dummy').selectOption('after-hit');
  await page.locator('#arena').focus();
  await page.keyboard.press('j');
  await page.clock.runFor(80);
  await page.keyboard.press('k');
  await page.clock.runFor(300);
  await expect(page.locator('#arena')).toHaveAttribute('data-combo', '2');
  await assertComboChip(page);
  // The chip is live feedback: it disappears once the combo window closes.
  await page.clock.runFor(1200);
  await expect(page.locator('#callout')).toHaveText('');
  expect(await page.locator('#callout').getAttribute('data-mode')).not.toBe('combo');
});

test('the English combo line keeps the same compact chip', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one locale probe is enough for the geometry');
  await begin(page, true, 'en');
  await close(page);
  await page.locator('#training-dummy').selectOption('after-hit');
  await page.locator('#arena').focus();
  await page.keyboard.press('j');
  await page.clock.runFor(80);
  await page.keyboard.press('k');
  await page.clock.runFor(300);
  await expect(page.locator('#arena')).toHaveAttribute('data-combo', '2');
  await assertComboChip(page);
});

test('countdown and the finished-fight K.O. keep the centered announce treatment', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-22T09:00:00Z') });
  await page.goto('./fight.html?renderScale=0.25');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-22T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(100);
  await assertAnnounceCentered(page, /БОКСЁР ПРОТИВ РАБОЧЕГО|БОЙ!/);
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  // Any finished round shows the same K.O. element; a passive fighter loses it
  // deterministically, and the stage timing gives a wide 'ko' window to assert in.
  const arena = page.locator('#arena');
  const attr = (key: string) => arena.getAttribute(`data-${key}`) ?? '';
  for (let wait = 0; wait < 400 && await attr('phase') === 'fighting'; wait++) await page.clock.runFor(200);
  await expect(arena).toHaveAttribute('data-phase', 'ending');
  for (let wait = 0; wait < 30 && await attr('ending') !== 'ko'; wait++) await page.clock.runFor(50);
  await expect(arena).toHaveAttribute('data-ending', 'ko');
  await assertKoCentered(page);
  await expect(page.locator('#callout')).toHaveText('');
});

for (const [locale, stage, expected] of [
  ['ru', 'precinct', 'БОКСЁР ПРОТИВ УЧАСТКОВОГО'],
  ['en', 'precinct', 'BOXER VS THE OFFICER'],
  ['en', 'animator', 'BOXER VS THE ANIMATOR'],
] as const) {
  test(`Story names clear both guards and the HUD through rotation (${locale}, ${stage})`, async ({ page }) => {
    await page.addInitScript(({ locale, stage }) => {
      localStorage.setItem('mu-boxer.settings', JSON.stringify({ version: 1, locale, soundEnabled: false }));
      localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage }));
    }, { locale, stage });
    await page.clock.install({ time: new Date('2026-12-29T04:00:00Z') });
    await page.goto('./game.html?renderScale=0.25');
    await expect(page.locator('#continue')).toBeVisible();
    await page.clock.pauseAt(new Date('2026-12-29T05:00:00Z'));
    await page.locator('#continue').click();
    await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
    await skipIntro(page);
    await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true');
    await page.clock.runFor(190);
    const title = page.locator('#callout');
    await expect(title).toHaveText(expected);
    for (const [width, height] of [[1366, 768], [320, 568], [568, 320], [422, 195], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.clock.runFor(32);
      const bounds = await title.evaluate(el => {
        const arena = document.querySelector('#arena')!.getBoundingClientRect();
        const hud = document.querySelector('.hud')!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        return { top: (text.top - arena.top) / arena.height, hudGap: text.top - hud.bottom,
          hudTop: hud.top, hudEnd: (hud.bottom - arena.top) / arena.height,
          inset: Math.min(text.left - arena.left, arena.right - text.right, arena.bottom - text.bottom) };
      });
      expect(bounds.top, String(width)).toBeGreaterThan(.57);
      expect(bounds.hudGap).toBeGreaterThan(0);
      expect(bounds.hudTop).toBeGreaterThanOrEqual(0);
      if (width === 422) expect(bounds.hudEnd).toBeLessThan(.28);
      expect(bounds.inset).toBeGreaterThanOrEqual(-1);
    }
    await page.clock.runFor(920);
    await expect(title).toHaveText(locale === 'ru' ? 'БОЙ!' : 'FIGHT!');
    await page.clock.runFor(550);
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
    await expect(title).toHaveText('');
  });
}
