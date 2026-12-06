import { expect, test, type Page } from '@playwright/test';

const arena = (page: Page) => page.locator('#arena');
const num = async (page: Page, key: string) => Number(await arena(page).getAttribute(`data-${key}`));

async function runUntil(page: Page, limitMs: number, check: () => Promise<boolean>): Promise<boolean> {
  for (let elapsed = 0; elapsed < limitMs; elapsed += 50) {
    await page.clock.runFor(50);
    if (await check()) return true;
  }
  return check();
}

async function openCpu(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-04T09:00:00Z') });
  await page.goto('./fight.html');
  await page.locator('#training-mode').check();
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-04T09:01:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await page.locator('#training-dummy').selectOption('cpu');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

async function drawThrust(page: Page): Promise<boolean> {
  await page.keyboard.down('d');
  const inBand = await runUntil(page, 2500, async () => {
    const gap = Math.abs(await num(page, 'worker-x') - await num(page, 'player-x'));
    return gap <= 470 && gap > 400;
  });
  await page.keyboard.up('d');
  expect(inBand).toBe(true);
  const away = await num(page, 'player-x') < await num(page, 'worker-x') ? 'a' : 'd';
  await page.keyboard.down(away);
  const started = await runUntil(page, 2000, async () => (await arena(page).getAttribute('data-worker-action')) === 'thrust');
  await page.keyboard.up(away);
  return started;
}

test('a real approach makes the CPU start the sliding thrust and connect', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  test.setTimeout(60_000);
  await openCpu(page);
  const started = await drawThrust(page);
  expect(started).toBe(true);
  const gap = Math.abs(await num(page, 'player-x') - await num(page, 'worker-x'));
  expect(gap).toBeGreaterThan(320);
  expect(gap).toBeLessThanOrEqual(600);
  const x = await num(page, 'worker-x');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('thrust-windup.png') });
  await page.clock.runFor(160);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('thrust-slide.png') });
  await page.keyboard.up('d');
  const hit = await runUntil(page, 1500, async () => Number((await page.locator('#player-hp').textContent())!.split('/')[0]) < 200);
  expect(hit).toBe(true);
  expect(await num(page, 'worker-x')).toBeLessThan(x);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('thrust-contact.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('blocking the CPU thrust keeps full HP and the recovery can be punished', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  test.setTimeout(60_000);
  await openCpu(page);
  const started = await drawThrust(page);
  expect(started).toBe(true);
  await page.keyboard.down('l');
  const blocked = await runUntil(page, 2000, async () => await num(page, 'player-guard') < 100);
  expect(blocked).toBe(true);
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('thrust-block.png') });
  const recovering = await runUntil(page, 2000, async () => (await arena(page).getAttribute('data-worker-cel')) === 'recovery');
  expect(recovering).toBe(true);
  await page.keyboard.up('l');
  await page.keyboard.down('d');
  await page.clock.runFor(160);
  await page.keyboard.up('d');
  await page.keyboard.press('j');
  await page.clock.runFor(450);
  expect(Number((await page.locator('#worker-hp').textContent())!.split('/')[0])).toBeLessThan(240);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('thrust-punish.png') });
});
