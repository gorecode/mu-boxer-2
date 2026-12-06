import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  driveToKnockout, driveToTimeUp, measureCallout, openVersus, variantReadings, waitFade,
} from './versus-ko-drive.ts';

/**
 * Acceptance frames for the versus K.O. callout centering (#314). Gated so it
 * never runs with the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_KO_CALLOUT=1 CAPTURE_OUT=../docs/design/pvp-ko-callout-20261206/after \
 *     npx playwright test tests/versus-ko-callout-capture.spec.ts --project=desktop
 *
 * The same spec runs against `origin/main` for the before frames; there the
 * callout is half outside the arena, which the manifest records as measurements.
 */
const enabled = process.env.CAPTURE_KO_CALLOUT === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'ko-callout-capture'));

test.skip(!enabled, 'set CAPTURE_KO_CALLOUT=1 to write K.O. callout captures');

interface Row {
  name: string;
  text: string | null;
  arenaCenterX: number;
  calloutCenterX: number;
  arenaCenterY: number;
  calloutCenterY: number;
  deltaX: number;
  deltaY: number;
  insideArena: boolean;
}

const rows: Row[] = [];

async function record(page: Page, name: string): Promise<void> {
  const reading = await measureCallout(page);
  const arenaCenterX = reading.shell.left + reading.shell.width / 2;
  const calloutCenterX = reading.ko.left + reading.ko.width / 2;
  const arenaCenterY = reading.shell.top + reading.shell.height / 2;
  const calloutCenterY = reading.ko.top + reading.ko.height / 2;
  const round1 = (value: number): number => Math.round(value * 10) / 10;
  rows.push({
    name,
    text: reading.text,
    arenaCenterX: round1(arenaCenterX),
    calloutCenterX: round1(calloutCenterX),
    arenaCenterY: round1(arenaCenterY),
    calloutCenterY: round1(calloutCenterY),
    deltaX: round1(calloutCenterX - arenaCenterX),
    deltaY: round1(calloutCenterY - arenaCenterY),
    insideArena: reading.ko.left >= reading.shell.left - 1 && reading.ko.right <= reading.shell.right + 1
      && reading.ko.top >= reading.shell.top - 1 && reading.ko.bottom <= reading.shell.bottom + 1,
  });
  await page.screenshot({ path: path.join(outDir, `${name}.jpg`), type: 'jpeg', quality: 85 });
}

test('capture the versus K.O. callout endings at the acceptance sizes', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewport is set explicitly');
  test.setTimeout(240_000);
  mkdirSync(outDir, { recursive: true });

  await page.setViewportSize({ width: 1280, height: 670 });
  await openVersus(page, 'ru');
  await driveToTimeUp(page);
  await record(page, 'timeup-1280x670-ru-appear');
  await waitFade(page);
  await page.clock.runFor(200);
  await record(page, 'timeup-1280x670-ru-fade');

  await page.setViewportSize({ width: 844, height: 390 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openVersus(page, 'ru');
  await driveToTimeUp(page);
  await record(page, 'timeup-844x390-ru-reduced');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1280, height: 670 });
  await openVersus(page, 'en');
  await driveToTimeUp(page);
  await record(page, 'timeup-1280x670-en-appear');

  await page.setViewportSize({ width: 320, height: 568 });
  await openVersus(page, 'ru');
  await driveToKnockout(page);
  await record(page, 'ko-320x568-ru-windowed');

  await page.setViewportSize({ width: 1280, height: 670 });
  await openVersus(page, 'ru');
  await driveToKnockout(page);
  await record(page, 'ko-1280x670-ru-windowed');

  const granted = await page.evaluate(async () => {
    try {
      const root = document.querySelector('.game-root');
      if (!root) return false;
      await root.requestFullscreen();
      return document.fullscreenElement === root;
    } catch { return false; }
  });
  if (granted) {
    await page.clock.runFor(100);
    await record(page, 'ko-1280x670-ru-fullscreen');
    await page.evaluate(() => void document.exitFullscreen());
  }

  const variants = await (async () => {
    await expect(page.locator('#arena')).toHaveAttribute('data-ending', 'ko');
    return variantReadings(page);
  })();
  expect(rows.length).toBeGreaterThanOrEqual(5);
  writeFileSync(path.join(outDir, 'verification.json'), `${JSON.stringify({
    issue: Number(process.env.CAPTURE_ISSUE ?? 314),
    label: process.env.CAPTURE_LABEL ?? 'unlabeled',
    frames: rows,
    messageVariants: variants,
    fullscreenCaptured: granted,
  }, null, 2)}\n`);
});
