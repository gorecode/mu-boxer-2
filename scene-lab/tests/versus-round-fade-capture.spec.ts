import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { driveToKnockout, driveToTimeUp, openVersus, waitFade, waitFighting, waitNextLaunch } from './versus-ko-drive.ts';

/**
 * Acceptance frames for the versus round fade reset (#315). Gated so it never
 * runs with the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_ROUND_FADE=1 CAPTURE_LABEL=<sha> CAPTURE_OUT=../docs/design/issue-315 \
 *     npx playwright test tests/versus-round-fade-capture.spec.ts --project=desktop
 *
 * The same spec runs against the pre-fix source for the before frames; there
 * the round 2 countdown inherits the finished round's fade, which the manifest
 * records as opacities.
 */
const enabled = process.env.CAPTURE_ROUND_FADE === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'round-fade-capture'));
const label = process.env.CAPTURE_LABEL ?? 'unlabeled';

test.skip(!enabled, 'set CAPTURE_ROUND_FADE=1 to write round fade captures');

interface Row {
  name: string;
  phase: string | null;
  launch: string | null;
  fadeInline: string;
  fadeComputed: number;
}

const rows: Row[] = [];

async function record(page: Page, name: string): Promise<void> {
  const reading = await page.evaluate(() => {
    const fade = document.getElementById('finish-fade')!;
    return {
      phase: document.getElementById('arena')?.dataset.phase ?? null,
      launch: document.querySelector<HTMLElement>('.versus-fight')?.dataset.launch ?? null,
      fadeInline: fade.style.opacity,
      fadeComputed: Number(getComputedStyle(fade).opacity),
    };
  });
  rows.push({ name, ...reading });
  await page.screenshot({ path: path.join(outDir, `${name}-${label}.png`) });
}

test('capture the versus round fade states at the acceptance sizes', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewport is set explicitly');
  test.setTimeout(300_000);
  mkdirSync(outDir, { recursive: true });

  await page.setViewportSize({ width: 1280, height: 670 }); // the reported reproduction size
  await openVersus(page, 'ru');
  await driveToKnockout(page);
  await waitFade(page);
  await page.clock.runFor(200); // mid-fade
  await record(page, 'round1-fade-1280x670-ru');
  await waitNextLaunch(page, '2');
  await record(page, 'round2-countdown-1280x670-ru');
  await waitFighting(page);
  await record(page, 'round2-fighting-1280x670-ru');

  await openVersus(page, 'ru');
  await driveToTimeUp(page); // time-up with equal health: the draw path
  await waitFade(page);
  await page.clock.runFor(200);
  await waitNextLaunch(page, '2');
  await record(page, 'draw-round-countdown-1280x670-ru');

  await openVersus(page, 'ru');
  await driveToKnockout(page);
  await waitNextLaunch(page, '2');
  await waitFighting(page);
  await driveToKnockout(page);
  const result = page.locator('#versus-result');
  for (let i = 0; i < 200 && await result.isHidden(); i++) await page.clock.runFor(50);
  await record(page, 'match-result-1280x670-ru');
  await page.locator('#versus-rematch').click();
  await waitNextLaunch(page, '3');
  await record(page, 'rematch-countdown-1280x670-ru');

  await page.setViewportSize({ width: 844, height: 390 });
  await openVersus(page, 'ru');
  await driveToKnockout(page);
  await waitFade(page);
  await page.clock.runFor(200);
  await waitNextLaunch(page, '2');
  await record(page, 'round2-countdown-844x390-ru');

  await page.setViewportSize({ width: 1280, height: 670 });
  await openVersus(page, 'en');
  await driveToKnockout(page);
  await waitFade(page);
  await page.clock.runFor(200);
  await waitNextLaunch(page, '2');
  await record(page, 'round2-countdown-1280x670-en');

  expect(rows.length).toBeGreaterThanOrEqual(8);
  writeFileSync(path.join(outDir, `verification-${label}.json`), `${JSON.stringify({
    issue: 315,
    label,
    frames: rows,
  }, null, 2)}\n`);
});
