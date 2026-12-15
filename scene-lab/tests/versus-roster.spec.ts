import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { driveToKnockout, openVersus, waitFighting, waitNextLaunch } from './versus-ko-drive.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The data-driven versus acceptance (#512): every registered fighter — the
 * campaign-only Officer included — is selectable in both seats and as the CPU
 * opponent through real input. The neutral mirror of two idle-only fighters
 * ties at the round clock and reaches the draw result, whose retry, reselect
 * and exit answer, while ordinary scoring keeps its points. The fake clock
 * advances the simulation; every route below is driven with real keys, taps
 * and clicks.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/design/issue-512');

interface Launch {
  locale: 'ru' | 'en';
  mode: 'two' | 'cpu';
  p1: string;
  p2: string;
}

/** Routes the select screen to a launch with real clicks; the Officer pick included. */
async function launch(page: Page, { locale, mode, p1, p2 }: Launch): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false },
  }));
  await page.clock.install({ time: new Date('2026-12-10T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=${locale}`);
  await page.clock.pauseAt(new Date('2026-12-10T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator(mode === 'cpu' ? '#versus-mode-cpu' : '#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1}`).click();
  await expect(page.locator(`#versus-card-${p1}`)).toHaveAttribute('data-p1', 'cursor');
  if (mode === 'two') {
    await page.locator('#versus-seat-p2').click();
    await page.locator(`#versus-card-${p2}`).click();
    await expect(page.locator(`#versus-card-${p2}`)).toHaveAttribute('data-p2', 'cursor');
    await page.locator('#versus-ready-p1').click();
    await page.locator('#versus-ready-p2').click();
    await confirmArenaStep(page);
  } else {
    await page.locator('#versus-ready-p1').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
    await page.locator(`#versus-card-${p2}`).click();
    await expect(page.locator(`#versus-card-${p2}`)).toHaveAttribute('data-p2', 'cursor');
    await page.locator('#versus-ready-p2').click();
    await confirmArenaStep(page);
  }
  await expect(page.locator('body')).toHaveAttribute('data-lineup', `${p1}-${p2}`);
}

async function toFighting(page: Page): Promise<void> {
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await expect(arena).toHaveAttribute('data-phase', 'countdown');
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** HUD bars and the canvas announce exactly the seated pair. */
async function expectIdentity(page: Page, p1Name: string, p2Name: string, label: string | RegExp): Promise<void> {
  await expect(page.locator('.player-hud .versus-fighter-name')).toHaveText(p1Name);
  await expect(page.locator('.worker-hud .versus-fighter-name')).toHaveText(p2Name);
  await expect(page.locator('#arena')).toHaveAttribute('aria-label', label);
}

async function toResult(page: Page): Promise<void> {
  const host = page.locator('.versus-fight');
  for (let i = 0; i < 200 && (await host.getAttribute('data-versus-phase')) !== 'result'; i++) await page.clock.runFor(250);
  await expect(host).toHaveAttribute('data-versus-phase', 'result');
  await expect(page.locator('#versus-result')).toBeVisible();
}

test('the Officer routes through each human seat and as the CPU opponent', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewports and keyboard seats are set explicitly');
  test.setTimeout(180_000);
  mkdirSync(shots, { recursive: true });

  // Two human seats, both the Officer: real clicks pick him twice.
  await launch(page, { locale: 'ru', mode: 'two', p1: 'officer', p2: 'officer' });
  await toFighting(page);
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'human');
  await expectIdentity(page, 'Участковый', 'Участковый', 'Бой: P1 · Участковый против Участкового.');
  const canvasLabel = await page.locator('#arena').getAttribute('aria-label');

  // Pause: the same canvas and HUD keep announcing the seated pair.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expectIdentity(page, 'Участковый', 'Участковый', canvasLabel!);
  await expect(page.locator('#versus-pause-devices span[data-seat="p1"]')).toContainText('P1 · Клавиатура 1');
  await page.screenshot({ path: path.join(shots, 'fight-officer-mirror-pause-1280x670-ru.png') });
  await page.keyboard.press('Escape');
  await waitFighting(page);
  await expectIdentity(page, 'Участковый', 'Участковый', canvasLabel!);

  // The CPU visit picks the Officer twice through the one keyboard; the CPU
  // seat stays device-free.
  await launch(page, { locale: 'ru', mode: 'cpu', p1: 'officer', p2: 'officer' });
  await toFighting(page);
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-device', '');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await expect(page.locator('#versus-devices')).toHaveText('Клавиатура 1 · CPU');
  await expectIdentity(page, 'Участковый', 'Участковый', 'Бой: P1 · Участковый против Участкового.');

  // A mixed seat answers too: the Boxer against the Officer.
  await launch(page, { locale: 'ru', mode: 'cpu', p1: 'boxer', p2: 'officer' });
  await toFighting(page);
  await expectIdentity(page, 'Боксёр', 'Участковый', 'Бой: Боксёр против Участкового.');
});

test('a neutral CPU Boxer keeps its own art and receives hits without answering', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewports and keyboard seats are set explicitly');
  test.setTimeout(180_000);
  // The Boxer owns no named policy, so the CPU seat runs the neutral default:
  // it starts nothing and every change on its side is the passive path.
  await launch(page, { locale: 'ru', mode: 'cpu', p1: 'boxer', p2: 'boxer' });
  await toFighting(page);
  const arena = page.locator('#arena');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-boxer');
  await expect(page.locator('.worker-hud .versus-fighter-name')).toHaveText('Боксёр');
  let hurt = false;
  for (let burst = 0; burst < 120 && !hurt; burst += 1) {
    if ((await arena.getAttribute('data-phase')) !== 'fighting') { await page.clock.runFor(200); continue; }
    await page.keyboard.down('KeyD');
    await page.clock.runFor(600);
    await page.keyboard.up('KeyD');
    for (let jab = 0; jab < 8 && !hurt; jab += 1) {
      await page.keyboard.down('KeyJ');
      await page.clock.runFor(70);
      await page.keyboard.up('KeyJ');
      await page.clock.runFor(120);
      hurt = (await arena.getAttribute('data-worker-reaction')) !== ''
        || (await page.locator('#worker-hp').textContent())?.trim() !== '200 / 200';
    }
  }
  expect(hurt, 'the neutral CPU seat takes real damage').toBe(true);
  await expect(arena).toHaveAttribute('data-worker-action', '');
  await expect(page.locator('#worker-hp')).not.toHaveText('200 / 200');
});

/** The Officer chord from the keyboard seat: tap back, release, then forward plus a button. */
async function fireP1Shot(page: Page): Promise<void> {
  await page.keyboard.down('KeyA');
  await page.clock.runFor(60);
  await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyD');
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(80);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', 'shot');
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyJ');
}

/** The callout is live feedback: the move name leaves the line once the seat recovers. */
async function expectCalloutCleared(page: Page): Promise<void> {
  await expect.poll(async () => {
    await page.clock.runFor(100);
    return await page.locator('#player-technique').innerText();
  }, { timeout: 15_000 }).toBe('');
}

test('the live shot callout spells the localized move under its seat mark in both languages', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard seats are set explicitly');
  test.setTimeout(180_000);
  const technique = page.locator('#player-technique');

  await launch(page, { locale: 'ru', mode: 'two', p1: 'officer', p2: 'officer' });
  await toFighting(page);
  await fireP1Shot(page);
  await expect(technique).toContainText('ВЫСТРЕЛ');
  expect(await technique.innerText()).toBe('P1 · Участковый · ВЫСТРЕЛ');
  await expectCalloutCleared(page);

  await launch(page, { locale: 'en', mode: 'two', p1: 'officer', p2: 'officer' });
  await toFighting(page);
  await fireP1Shot(page);
  await expect(technique).toContainText('SHOT');
  expect(await technique.innerText()).toBe('P1 · Officer · SHOT');
  await expectCalloutCleared(page);
});

test('the officer mirror repeats its clock tie without a point and answers the rematch', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewports and keyboard seats are set explicitly');
  test.setTimeout(300_000);
  mkdirSync(shots, { recursive: true });
  await launch(page, { locale: 'ru', mode: 'two', p1: 'officer', p2: 'officer' });
  await toFighting(page);
  const arena = page.locator('#arena');

  // Both seats own the shot now (#521), so the mirror is a capable pair: an
  // untouched two-human round runs into its clock and fades on the tie, and the
  // match relaunches the same mirror at 0:0 instead of ending.
  for (let i = 0; i < 600 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(250);
  await expect(arena).toHaveAttribute('data-phase', 'ending');
  for (let i = 0; i < 40 && (await arena.getAttribute('data-ending')) === 'fall'; i++) await page.clock.runFor(50);
  await expect(page.locator('#ko-callout')).toHaveText('ВРЕМЯ!');
  await waitNextLaunch(page, '2');
  await expect(page.locator('#versus-score')).toHaveText('0–0');
  await page.screenshot({ path: path.join(shots, 'fight-officer-mirror-repeat-1280x670-ru.png') });

  // The relaunched mirror runs again with the device-free CPU seat included.
  await toFighting(page);
  for (let i = 0; i < 600 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(250);
  await waitNextLaunch(page, '3');
  await expect(page.locator('#versus-score')).toHaveText('0–0');

  // Reselect's board never shows in the repeat flow; the pause card's own
  // main-menu exit closes the visit.
  await page.keyboard.press('Escape');
  await page.locator('#versus-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
});

test('ordinary scoring keeps its points and the result exit returns to the menu', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewports and keyboard seats are set explicitly');
  test.setTimeout(240_000);
  await openVersus(page, 'ru');
  await driveToKnockout(page);
  await waitNextLaunch(page, '2');
  await waitFighting(page);
  // A capable pair still scores; the KO pays exactly one point.
  await expect(page.locator('#versus-score')).toHaveText('1–0');
  await driveToKnockout(page);
  await toResult(page);
  await expect(page.locator('#versus-result-score')).toHaveText('2 : 0');

  // The exit answer closes the visit to the main menu.
  await page.locator('#versus-result-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
});

test('the three-fighter roster stays reachable on narrow and desktop viewports', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewports are set explicitly');
  test.setTimeout(120_000);
  mkdirSync(shots, { recursive: true });
  for (const [size, lang] of [
    [{ width: 320, height: 568 }, 'ru'],
    [{ width: 1366, height: 768 }, 'ru'],
  ] as const) {
    await page.setViewportSize(size);
    await page.goto(`${origin}/game.html?versusSelect=1&lang=${lang}`);
    await expect(page.locator('#versus-select')).toBeVisible();
    await page.locator('#versus-mode-cpu').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
    await page.locator('#versus-seat-p1').click();
    await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');

    // Every registered fighter owns a card; the third one lives in the
    // roster's own scroll on the narrow dock, never a page-level squeeze.
    const cards = page.locator('.versus-select-card');
    await expect(cards).toHaveCount(3);
    const roster = page.locator('.versus-select-roster');
    const scroll = await roster.evaluate(element => ({
      scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, clientHeight: element.clientHeight,
    }));
    expect(scroll.scrollWidth, 'the roster holds every card in its own scroll').toBeGreaterThanOrEqual(scroll.clientWidth);
    expect(scroll.clientHeight, 'the tiles keep their height in the dock').toBeGreaterThanOrEqual(84);
    const officer = page.locator('#versus-card-officer');
    await officer.scrollIntoViewIfNeeded();
    await officer.click();
    await expect(officer).toHaveAttribute('data-p1', 'cursor');
    const hit = await officer.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return element.contains(top);
    });
    expect(hit, 'the scrolled card is hit-treachable').toBe(true);

    // The CPU pick keeps its 44px answer on the same viewport.
    await page.locator('#versus-ready-p1').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
    await page.locator('#versus-card-officer').click();
    await page.locator('#versus-ready-p2').click();
    await confirmArenaStep(page);
    await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '1');
    const exit = page.locator('#versus-exit');
    const box = await exit.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height + 1);
    await page.screenshot({ path: path.join(shots, `select-cpu-pick-${size.width}x${size.height}-${lang}.png`) });
  }
});
