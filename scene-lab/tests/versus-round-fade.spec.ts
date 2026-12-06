import { expect, test, type Page } from '@playwright/test';
import { driveToKnockout, driveToTimeUp, openVersus, waitFade, waitFighting, waitNextLaunch } from './versus-ko-drive.ts';

/**
 * The versus fade layer is state-derived every frame (#315): a finished round
 * plays its darkening out, while the next countdown, the next round and a
 * rematch start from inline opacity 0 instead of inheriting the previous
 * round's last fade frame. The inline style is the contract — that is exactly
 * what leaked into round 2 before, so the assertions read `style.opacity`,
 * not just the callout text.
 */
test.beforeEach(({ }, info) => {
  test.skip(info.project.name === 'mobile', 'viewports and keyboard seats are set explicitly');
});

interface FadeReading { inline: string; computed: number; visibility: string }

async function readFade(page: Page): Promise<FadeReading> {
  return page.locator('#finish-fade').evaluate(element => ({
    inline: element.style.opacity,
    computed: Number(getComputedStyle(element).opacity),
    visibility: getComputedStyle(element).visibility,
  }));
}

/** The arena is clean: no inherited fade and a readable HUD underneath it. */
async function expectCleanArena(page: Page, label: string): Promise<void> {
  const fade = await readFade(page);
  expect(fade.inline, `${label}: inline opacity resets to 0`).toBe('0');
  expect(fade.computed, `${label}: computed opacity`).toBe(0);
  expect(fade.visibility, `${label}: fade layer is rendered`).toBe('visible');
  await expect(page.locator('#timer'), `${label}: round clock readable`).toBeVisible();
  expect(await page.locator('#timer').textContent(), `${label}: clock digits`).toMatch(/^\d{1,2}$/);
  for (const seat of ['player', 'worker']) {
    expect((await page.locator(`#${seat}-hp`).textContent())?.trim(), `${label}: ${seat} hp readable`).toMatch(/^\d+ \/ \d+$/);
  }
}

test('a real-input knockout hands the next countdown and round a clean arena', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 670 });
  await openVersus(page, 'ru');
  await driveToKnockout(page);
  await waitFade(page);
  await page.clock.runFor(200); // mid-fade: the finished round keeps its darkening frame
  expect((await readFade(page)).computed, 'the fade still plays in the finished round').toBeGreaterThan(.2);

  await waitNextLaunch(page, '2');
  await expectCleanArena(page, 'round 2 countdown');
  await page.screenshot({ path: info.outputPath('round2-countdown-1280x670-ru.png') });

  await waitFighting(page);
  await expectCleanArena(page, 'round 2 fighting');
  await page.screenshot({ path: info.outputPath('round2-fighting-1280x670-ru.png') });
});

test('a time-up draw hands the next countdown and round a clean arena', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 670 });
  await openVersus(page, 'ru');
  await driveToTimeUp(page); // no inputs: equal health, the round clock calls a draw
  await waitFade(page);
  await page.clock.runFor(200);
  expect((await readFade(page)).computed, 'the fade still plays in the finished round').toBeGreaterThan(.2);

  await waitNextLaunch(page, '2');
  await expectCleanArena(page, 'draw round countdown');
  await page.screenshot({ path: info.outputPath('draw-round-countdown-1280x670-ru.png') });

  await waitFighting(page);
  await expectCleanArena(page, 'draw round fighting');
  await expect(page.locator('#versus-score')).toHaveText('0–0'); // a draw does not score
});

test('a pause inside the ending holds the fade frame, resume finishes it clean', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 670 });
  await openVersus(page, 'ru');
  await driveToKnockout(page);
  await waitFade(page);
  await page.clock.runFor(150);
  const held = await readFade(page);
  expect(held.computed, 'the fade has a frame to hold').toBeGreaterThan(.2);

  await page.keyboard.press('Escape'); // pause inside the transition
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.clock.runFor(600);
  expect(await readFade(page)).toEqual(held); // the paused transition keeps its frame

  await page.keyboard.press('Escape'); // resume and let the fade finish
  await expect(page.locator('#pause-card')).toBeHidden();
  await waitNextLaunch(page, '2');
  await expectCleanArena(page, 'round 2 countdown after paused fade');
});

test('rematch starts the new match on a clean arena', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 670 });
  await openVersus(page, 'ru');
  await driveToKnockout(page); // round 1: P1
  await waitNextLaunch(page, '2');
  await waitFighting(page);
  await driveToKnockout(page); // round 2: P1 closes the match 2:0

  const result = page.locator('#versus-result');
  for (let i = 0; i < 200 && await result.isHidden(); i++) await page.clock.runFor(50); // play out fall → ko → fade
  await expect(result).toBeVisible();
  // The match result keeps its own backdrop: CSS hides the round fade layer,
  // it does not lean on a leftover inline opacity.
  expect((await readFade(page)).visibility, 'result hides the fade layer').toBe('hidden');
  await page.screenshot({ path: info.outputPath('match-result-1280x670-ru.png') });

  await page.locator('#versus-rematch').click();
  await waitNextLaunch(page, '3');
  await expectCleanArena(page, 'rematch countdown');
  await page.screenshot({ path: info.outputPath('rematch-countdown-1280x670-ru.png') });

  await waitFighting(page);
  await expectCleanArena(page, 'rematch fighting');
});
