import { expect, test } from '@playwright/test';
import { harness } from '../browser-harness.ts';

const times = [0, 799, 800, 1400, 2000, 2299, 2300, 2475, 2650, 4000, 4800, 5050, 5300, 6000, 6500, 7000, 2475, 0];

const readLayer = (id: string): number[] => {
  const style = document.querySelector(`[data-layer="${id}"]`)!.getAttribute('style')!;
  return [...style.matchAll(/-?\d+(?:\.\d+)?/g)].map(match => Number(match[0]));
};

/** The hand expectation for the fixture staging, independent of the runtime code. */
function expectedCity(time: number): number[] {
  return [-4 * Math.max(0, Math.min(1, (Math.min(7000, time) - 800) / 4000)), 0];
}
function expectedRail(time: number): number[] {
  const elapsed = Math.max(0, Math.min(6000, time) - 800) / 1000;
  const progress = (start: number, length: number) => Math.max(0, Math.min(1, (elapsed - start) / length));
  const enter = 1 - (1 - progress(0, 1.2)) ** 3;
  const impact = progress(1.5, 0.35) - 1;
  const settle = 1 + 2.4 * impact ** 3 + 1.4 * impact ** 2;
  return [12 * progress(0, 3.2), 150 * (1 - enter), 1.8 - 0.8 * settle, -12 * (1 - enter), 1];
}

test('independent stage layers keep their own transforms through seeks and the fade cue', async ({ page }, testInfo) => {
  await page.goto(harness.devUrl('/tests/fixtures/stage-layers.html'));
  await expect(page.locator('#start')).toBeEnabled();
  const seek = page.locator('#fixture-seek');
  for (const time of times) {
    await seek.fill(String(time));
    await expect(seek).toHaveValue(String(time));
    const city = await page.evaluate(readLayer, 'city');
    const rail = await page.evaluate(readLayer, 'rail');
    for (const [key, value] of expectedCity(time).entries()) expect(city[key], `city ${time}`).toBeCloseTo(value, 3);
    for (const [key, value] of expectedRail(time).entries()) expect(rail[key], `rail ${time}`).toBeCloseTo(value, 3);
    expect(rail[rail.length - 1]).toBeCloseTo(1, 3);
  }
  await expect(page.locator('#scene-blackout')).toHaveCSS('opacity', '0');
  await seek.fill('6500');
  await expect(page.locator('#scene-blackout')).toHaveCSS('opacity', '0.5');
  await seek.fill('2650');
  const stageBox = await page.locator('#stage').boundingBox();
  const railBox = await page.locator('[data-layer=rail]').boundingBox();
  expect(railBox!.x).toBeGreaterThan(stageBox!.x);
  expect(railBox!.y + railBox!.height).toBeLessThan(stageBox!.y + stageBox!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#stage').screenshot({ path: testInfo.outputPath('stage-layers.png') });
});

test('the common clock freezes the gsap state on pause and keeps it after resume', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(harness.devUrl('/tests/fixtures/stage-layers.html'));
  await expect(page.locator('#start')).toBeEnabled();
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#fixture-seek').fill('2650');
  await page.locator('#fixture-play').click();
  await page.clock.runFor(400);
  await page.locator('#fixture-pause').click();
  const frozen = await page.locator('[data-layer=rail]').getAttribute('style');
  await page.clock.runFor(1000);
  await expect(page.locator('#fixture-seek')).not.toHaveValue('0');
  expect(await page.locator('[data-layer=rail]').getAttribute('style')).toBe(frozen);
  await page.locator('#fixture-play').click();
  await page.clock.runFor(400);
  expect(await page.locator('[data-layer=rail]').getAttribute('style')).not.toBe(frozen);
});

test('reduced motion settles the tracks at their start beats while the fade keeps its clock', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(harness.devUrl('/tests/fixtures/stage-layers.html'));
  await expect(page.locator('#start')).toBeEnabled();
  const seek = page.locator('#fixture-seek');
  await seek.fill('1500');
  const early = await page.evaluate(readLayer, 'rail');
  expect(early[1]).toBeCloseTo(0, 3);
  expect(early[2]).toBeCloseTo(1.8, 3);
  expect(early[3]).toBeCloseTo(0, 3);
  await seek.fill('2800');
  const settled = await page.evaluate(readLayer, 'rail');
  expect(settled[2]).toBeCloseTo(1, 3);
  await seek.fill('6500');
  await expect(page.locator('#scene-blackout')).toHaveCSS('opacity', '0.5');
});

test('a failed layer resource blocks playback until a successful reload', async ({ page }) => {
  await page.route('**/epilogue-city-v1.webp', route => route.abort());
  await page.goto(harness.devUrl('/tests/fixtures/stage-layers.html'));
  await expect(page.locator('#start')).toBeDisabled();
  await page.unroute('**/epilogue-city-v1.webp');
  await page.reload();
  await expect(page.locator('#start')).toBeEnabled();
});
