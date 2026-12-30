import { expect, test, type Page } from '@playwright/test';

// The uppercut reach test checks positions and HP only and uses the reduced raster;
// the guard-state test reads drawn ellipse shapes through a proxy and stays on the full raster.
const REDUCED = '?renderScale=0.25';

async function begin(page: Page, query = ''): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-21T09:00:00Z') });
  await page.goto(`./fight.html${query}`); await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
  await page.clock.pauseAt(new Date('2026-11-21T10:00:00Z'));
  await page.locator('#training-mode').check(); await page.locator('#start').click(); await page.clock.runFor(1800);
}
const num = async (page: Page, key: string) => Number(await page.locator('#arena').getAttribute(`data-${key}`));

test('crouching uppercut stays planted, launches only within reach and does not chase a distant target', async ({ page }, info) => {
  await begin(page, REDUCED); const arena = page.locator('#arena');
  for (const [walk, expected] of [[1200,'240 / 240'],[1290,'215 / 240'],[0,'240 / 240']] as const) {
    await arena.focus();await page.keyboard.press('r');await page.clock.runFor(1800);
    if(walk){await page.keyboard.down('d');await page.clock.runFor(walk);await page.keyboard.up('d');}
    const x=await num(page,'player-x');
    await page.keyboard.down('s');await page.clock.runFor(20);await page.keyboard.press('k');
    await page.keyboard.down('d');await page.clock.runFor(150);await page.keyboard.up('d');
    await expect(arena).toHaveAttribute('data-player-action','upper');expect(await num(page,'player-x')).toBe(x);
    await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
    await page.clock.runFor(220);expect(await num(page,'player-x')).toBe(x);
    await expect(page.locator('#worker-hp')).toHaveText(expected);
    if(walk===1290){expect(await num(page,'worker-y')).toBeGreaterThan(0);await page.locator('.arena-shell').screenshot({path:info.outputPath('stationary-uppercut.png')});}
    await page.clock.runFor(600);expect(await num(page,'player-x')).toBe(x);
    await expect(page.locator('#worker-hp')).toHaveText(expected);await page.keyboard.up('s');
  }
});

test('held high and low guard visibly match real blocks, explain unavailable states and clear on pause or restart', async ({ page }, info) => {
  test.setTimeout(60_000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    const seen: string[] = []; (window as Window & { guardShapes?: string[] }).guardShapes = seen;
    CanvasRenderingContext2D.prototype.ellipse = new Proxy(CanvasRenderingContext2D.prototype.ellipse, {
      apply(draw, context, args) {
        const entry = `${args[1]}:${args[2]}:${args[3]}`; if (!seen.includes(entry)) seen.push(entry);
        return Reflect.apply(draw, context, args);
      },
    });
  });
  await begin(page); const arena = page.locator('#arena'), status = page.locator('#guard-state');
  async function proof(name: string): Promise<void> {
    await page.locator('.arena-shell').scrollIntoViewIfNeeded();
    const r = (await page.locator('.arena-shell').boundingBox())!, statusRect = (await status.boundingBox())!;
    await page.screenshot({ path: info.outputPath(name), clip: { ...r, height: r.height + statusRect.height } });
  }
  await arena.focus(); await page.keyboard.down('l'); await page.clock.runFor(40);
  await expect(status).toHaveAttribute('data-state', 'high'); await expect(status).toContainText('БЛОК СТОЯ');
  expect(await page.evaluate(() => (window as Window & { guardShapes?: string[] }).guardShapes)).toContain('-365:65:110');
  await page.keyboard.down('s'); await page.clock.runFor(40); await expect(status).toHaveAttribute('data-state', 'low');
  expect(await page.evaluate(() => (window as Window & { guardShapes?: string[] }).guardShapes)).toContain('-150:65:75');
  await proof('guard-low.png');
  await page.keyboard.up('s'); await page.keyboard.up('l'); await page.clock.runFor(40); await expect(status).toHaveAttribute('data-state', 'idle');
  await page.keyboard.press('k'); await page.clock.runFor(30); await expect(arena).toHaveAttribute('data-player-action', 'heavy');
  await page.keyboard.down('l'); await page.clock.runFor(50);
  await expect(status).toHaveAttribute('data-state', 'unavailable'); await expect(status).toContainText('ЗАВЕРШЕНИЯ УДАРА');
  await page.clock.runFor(700); await expect(status).toHaveAttribute('data-state', 'high');
  await page.keyboard.up('l'); await page.keyboard.press('Space'); await page.clock.runFor(30); expect(await num(page, 'player-y')).toBeGreaterThan(0);
  await page.keyboard.down('l'); await page.clock.runFor(100);
  await expect(status).toHaveAttribute('data-state', 'unavailable'); await expect(status).toContainText('В ВОЗДУХЕ');
  await page.clock.runFor(1100); await expect(status).toHaveAttribute('data-state', 'high'); await page.keyboard.up('l');
  await page.keyboard.press('u'); await page.clock.runFor(30); await page.keyboard.down('l'); await page.clock.runFor(40);
  await expect(status).toHaveAttribute('data-state', 'unavailable'); await expect(status).toContainText('ОТСКОКА');
  await page.clock.runFor(200); await expect(status).toHaveAttribute('data-state', 'high'); await page.keyboard.up('l');
  async function incoming(kind: string, low: boolean): Promise<void> {
    await page.keyboard.up('l'); await page.keyboard.up('s');
    await page.locator('#edit-attack').selectOption(kind); await page.locator('#edit-phase').selectOption(kind === 'overhead' ? '0' : '1'); await page.locator('#edit-preview').click();
    if (kind === 'overhead') {
      await page.locator('#training-freeze').click(); await arena.focus(); await page.keyboard.down('d'); await page.clock.runFor(100); await page.keyboard.up('d');
      expect(await num(page, 'worker-x') - await num(page, 'player-x')).toBeLessThan(280);
      if (low) await page.keyboard.down('s'); await page.keyboard.down('l'); await page.clock.runFor(500); await page.locator('#training-freeze').click();
      await page.keyboard.up('l'); await page.keyboard.down('l'); await page.locator('#training-step').click();
    } else {
      await arena.focus(); if (low) await page.keyboard.down('s'); await page.keyboard.down('l'); await page.locator('#training-step').click();
    }
  }
  for (const [kind, low, guard] of [['poke', false, '74%'], ['sweep', true, '69%'], ['overhead', false, '64%']] as const) {
    await page.locator('#training-health').click(); await incoming(kind, low);
    await expect(page.locator('#player-hp')).toHaveText('200 / 200'); await expect(page.locator('#player-guard-value')).toHaveText(guard);
    await expect(status).toHaveAttribute('data-state', 'impact'); await expect(status).toContainText(low ? 'НИЗКИЙ БЛОК' : 'БЛОК СТОЯ');
    for (let i = 0; i < 8; i++) await page.locator('#training-step').click();
    await expect(status).toHaveAttribute('data-state', 'impact');
    if (low) await expect(status).toContainText('НИЗКИЙ БЛОК');
  }
  await page.locator('#training-health').click(); await incoming('overhead', true);
  await expect(page.locator('#player-hp')).toHaveText('177 / 200'); await expect(page.locator('#player-guard-value')).toHaveText('100%');
  await expect(status).toHaveAttribute('data-state', 'unavailable'); await expect(status).toContainText('ОГЛУШЕНИЕ');
  await page.locator('#training-health').click();
  for (let i = 0; i < 4; i++) await incoming('sweep', true);
  await expect(status).toHaveAttribute('data-state', 'broken'); await expect(status).toHaveText('ЗАЩИТА СЛОМАНА');
  await expect(page.locator('#player-guard-value')).toHaveText('0%'); await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await proof('guard-broken.png');
  await page.locator('#training-freeze').click(); await page.clock.runFor(1100);
  await expect(page.locator('#player-guard-value')).toHaveText('0%');
  await expect(status).toHaveText('ОТПУСТИ БЛОК');
  await page.keyboard.up('l'); await page.keyboard.up('s'); await page.clock.runFor(1100);
  expect(await num(page, 'player-guard')).toBeGreaterThan(0); await expect(status).toHaveAttribute('data-state', 'idle');
  await arena.focus(); await page.keyboard.down('l'); await page.clock.runFor(40); await page.keyboard.press('Escape');
  await expect(status).toHaveAttribute('data-state', 'idle'); await expect(status).toBeHidden(); await page.locator('#resume').click(); await page.clock.runFor(40);
  await expect(status).toHaveAttribute('data-state', 'idle'); await page.keyboard.up('l');
  if (info.project.name === 'mobile') {
    await page.locator('[data-input="block"]').scrollIntoViewIfNeeded();
    const down = (await page.locator('[data-input="down"]').boundingBox())!, block = (await page.locator('[data-input="block"]').boundingBox())!;
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [down, block].map((r, id) => ({ id, x: r.x + r.width/2, y: r.y + r.height/2 })) });
    await page.clock.runFor(50); await expect(status).toHaveAttribute('data-state', 'low');
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.clock.runFor(40); await expect(status).toHaveAttribute('data-state', 'idle');
    await session.detach();
  }
  await page.keyboard.press('r'); await expect(status).toHaveAttribute('data-state', 'idle'); await expect(status).toBeHidden(); await expect(page.locator('#player-guard-value')).toHaveText('100%');
  await page.clock.runFor(1800); await expect(status).toHaveAttribute('data-state', 'idle');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
