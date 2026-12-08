import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Reproducible acceptance frames of the side-change dash (#441): one clean escape at a
 * wall and one attempt the attacker catches. Gated so it never runs with the normal
 * browser suite:
 *
 *   npm run build
 *   CAPTURE_DASH_CLIP=1 npx playwright test tests/dash-clip.spec.ts --project=desktop
 *
 * `CAPTURE_OUT` picks the output folder (default: test-results/dash-clip). The frames are
 * assembled into the committed GIFs under `docs/verification/issue-441/`.
 */
const enabled = process.env.CAPTURE_DASH_CLIP === '1';
const OUT = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'dash-clip'));
const arena = (page: import('@playwright/test').Page) => page.locator('#arena');
const attr = async (page: import('@playwright/test').Page, key: string) => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: import('@playwright/test').Page, key: string) => Number(await attr(page, key));
const gap = async (page: import('@playwright/test').Page) => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));

test.skip(!enabled, 'set CAPTURE_DASH_CLIP=1 to write the dash acceptance frames');

test('records a clean escape and a caught attempt at the same wall', async ({ page }) => {
  test.setTimeout(240_000);
  mkdirSync(`${OUT}/clean`, { recursive: true });
  mkdirSync(`${OUT}/caught`, { recursive: true });
  await page.clock.install({ time: new Date('2026-12-08T09:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-08T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('.arena-shell').focus();

  const shot = async (dir: string, name: string): Promise<void> => {
    await page.locator('.arena-shell').screenshot({ path: `${OUT}/${dir}/${name}.png` });
  };
  /** Brings the Boxer into the left wall and lets the Worker walk into reach. */
  const stage = async (): Promise<void> => {
    for (let i = 0; i < 300 && (await num(page, 'player-x')) > 216; i++) {
      await page.keyboard.down('KeyA');
      await page.clock.runFor(100);
    }
    await page.keyboard.up('KeyA');
    for (let i = 0; i < 600 && (await gap(page)) > 260; i++) await page.clock.runFor(50);
  };
  /** One fresh dash command toward the Worker. */
  const dashCommand = async (): Promise<boolean> => {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(30);
    await page.keyboard.down('KeyU');
    await page.clock.runFor(20);
    await page.keyboard.up('KeyU');
    await page.keyboard.up('KeyD');
    return (await attr(page, 'player-dash')) !== '';
  };

  // The clean escape: the dash starts in a free moment.
  await stage();
  let started = false;
  for (let attempt = 0; attempt < 20 && !started; attempt++) {
    await shot('clean', `before-${String(attempt).padStart(2, '0')}`);
    started = await dashCommand();
    if (!started) await page.clock.runFor(200);
  }
  expect(started).toBe(true);
  for (let frame = 0; frame < 40; frame++) {
    await shot('clean', `dash-${String(frame).padStart(2, '0')}`);
    await page.clock.runFor(16);
  }
  await page.clock.runFor(200);
  await shot('clean', 'after');

  // The caught attempt: the Worker tries the same escape under pressure and a fresh jab catches it.
  let caught = false;
  for (let i = 0; i < 900 && !caught; i++) {
    const playerX = await num(page, 'player-x'), workerX = await num(page, 'worker-x');
    if (playerX < workerX - 150) await page.keyboard.down('KeyD'); else await page.keyboard.up('KeyD');
    if (i % 6 === 0) { await page.keyboard.down('KeyJ'); await page.clock.runFor(40); await page.keyboard.up('KeyJ'); }
    await page.clock.runFor(60);
    if ((await attr(page, 'worker-dash')) === '') continue;
    await shot('caught', `before-${String(i).padStart(3, '0')}`);
    const hpBefore = Number((await page.locator('#worker-hp').textContent())?.split('/')[0]?.trim());
    await page.keyboard.down('KeyJ');
    await page.clock.runFor(20);
    await page.keyboard.up('KeyJ');
    for (let frame = 0; frame < 24; frame++) {
      await shot('caught', `dash-${String(frame).padStart(2, '0')}`);
      await page.clock.runFor(16);
    }
    const hpAfter = Number((await page.locator('#worker-hp').textContent())?.split('/')[0]?.trim());
    caught = (await attr(page, 'worker-dash')) === '' && hpAfter < hpBefore;
  }
  await page.keyboard.up('KeyD');
  expect(caught, 'the fresh jab caught the escape attempt').toBe(true);
  await shot('caught', 'after');
});
