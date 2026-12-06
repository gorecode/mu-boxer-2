import { expect, test } from '@playwright/test';
import {
  driveToKnockout, driveToTimeUp, expectCenteredOnArena, measureCallout,
  openVersus, variantReadings, waitFade,
} from './versus-ko-drive.ts';

/**
 * The versus host centers the shared #ko-callout on the visible arena on both
 * axes: x through the base rule (#314), y through the versus-only 50% anchor
 * (#353); solo overrides the transform per frame and keeps its 40% row. These
 * tests drive the real versus rounds to their endings — a time-up and a
 * real-input knockout — and measure the callout against the visible arena
 * (the .arena-shell box, which already excludes the letterbox), at appear and
 * during the fade.
 */
test.beforeEach(({ }, info) => {
  test.skip(info.project.name === 'mobile', 'viewports and keyboard seats are set explicitly');
});

test('the time-up callout centers on the desktop arena at appear and during the fade', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 670 }); // the reported reproduction size
  await openVersus(page, 'ru');
  await driveToTimeUp(page);

  await expect(page.locator('#ko-callout')).toHaveText('ВРЕМЯ!');
  const appear = await measureCallout(page);
  expectCenteredOnArena(appear.ko, appear.shell, 'appear');
  await page.screenshot({ path: info.outputPath('ko-callout-timeup-1280x670-ru-appear.png') });

  await waitFade(page);
  await page.clock.runFor(200); // mid-fade: the message must hold its center while it disappears
  expect(Number(await page.locator('#finish-fade').evaluate(el => getComputedStyle(el).opacity))).toBeGreaterThan(.2);
  const fading = await measureCallout(page);
  expectCenteredOnArena(fading.ko, fading.shell, 'fade');
  await page.screenshot({ path: info.outputPath('ko-callout-timeup-1280x670-ru-fade.png') });

  for (const row of await variantReadings(page)) {
    expect(Math.abs(row.deltaX), row.text).toBeLessThanOrEqual(1);
    expect(Math.abs(row.deltaY), row.text).toBeLessThanOrEqual(1);
    expect(row.clipped, row.text).toBe(false);
  }
});

test('the knockout callout follows the arena into fullscreen', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 670 });
  await openVersus(page, 'ru');
  await driveToKnockout(page);
  const windowed = await measureCallout(page);
  expectCenteredOnArena(windowed.ko, windowed.shell, 'windowed');
  await page.screenshot({ path: info.outputPath('ko-callout-ko-1280x670-ru-windowed.png') });

  const granted = await page.evaluate(async () => {
    try {
      const root = document.querySelector('.game-root');
      if (!root) return false;
      await root.requestFullscreen();
      return document.fullscreenElement === root;
    } catch { return false; }
  });
  test.skip(!granted, 'this browser refuses programmatic fullscreen');
  await page.clock.runFor(100); // one frame relayouts the letterbox; the ending clock stays put otherwise
  const fullscreen = await measureCallout(page);
  expectCenteredOnArena(fullscreen.ko, fullscreen.shell, 'fullscreen');
  await page.screenshot({ path: info.outputPath('ko-callout-ko-1280x670-ru-fullscreen.png') });
  await page.evaluate(() => void document.exitFullscreen());
});

test('the reduced-motion compact arena keeps the callout centered and unclipped', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 844, height: 390 });
  await openVersus(page, 'ru');
  await driveToTimeUp(page);

  const appear = await measureCallout(page);
  expect(appear.text).toBe('ВРЕМЯ!');
  expectCenteredOnArena(appear.ko, appear.shell, 'compact appear');
  await page.screenshot({ path: info.outputPath('ko-callout-timeup-844x390-ru-reduced.png') });

  await waitFade(page);
  await page.clock.runFor(200);
  const fading = await measureCallout(page);
  expectCenteredOnArena(fading.ko, fading.shell, 'compact fade');
  for (const row of await variantReadings(page)) {
    expect(Math.abs(row.deltaX), row.text).toBeLessThanOrEqual(1);
    expect(Math.abs(row.deltaY), row.text).toBeLessThanOrEqual(1);
    expect(row.clipped, row.text).toBe(false);
  }
});
