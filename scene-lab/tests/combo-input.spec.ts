import { expect, test, type Page } from '@playwright/test';
test.setTimeout(60_000);
async function begin(page: Page, training = true) {
  await page.clock.install({ time: new Date('2026-11-22T09:00:00Z') });
  // The contract is command recognition and damage on the fight clock; the reduced raster keeps the
  // simulation and input path identical while a quarter of the pixels are rasterized per frame.
  await page.goto('./fight.html?renderScale=0.25'); await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-22T10:00:00Z'));
  if (training) await page.locator('#training-mode').check();
  await page.locator('#start').click(); await page.clock.runFor(1800);
}
async function close(page: Page) {
  await page.locator('#arena').focus(); await page.keyboard.down('d'); await page.clock.runFor(1500); await page.keyboard.up('d');
}
for (const training of [true, false]) {
  test(`released directional specials are recognized visibly in ${training ? 'training' : 'a normal fight'}`, async ({ page }) => {
    await begin(page, training); const arena = page.locator('#arena');
    for (const [key, kind, label] of [['s', 'upper', 'АППЕРКОТ'], ['w', 'overhand', 'СВЕРХУ'], ['a', 'backfist', 'БЭКФИСТ'], ['d', 'long', 'ДЛИННЫЙ ПРЯМОЙ']] as const) {
      await arena.focus(); await page.keyboard.press('r'); await page.clock.runFor(1800);
      if (kind === 'upper' || kind === 'overhand') { await page.keyboard.down(key); await page.clock.runFor(500); await page.keyboard.up(key); }
      else await page.keyboard.press(key);
      await page.clock.runFor(40);
      if (kind === 'long') { await page.keyboard.press(key); await page.clock.runFor(40); }
      await page.keyboard.press('k'); await page.clock.runFor(30);
      await expect(arena).toHaveAttribute('data-player-action', kind); await expect(page.locator('#player-technique')).toContainText(label);
    }
  });
}
test('rapid J J K works before contact, including all taps between render frames, and block cancels the queued series', async ({ page }, info) => {
  await begin(page); const arena = page.locator('#arena');
  for (const gap of [0, 80, 180]) {
    await arena.focus(); await page.keyboard.press('r'); await page.clock.runFor(1800); await close(page);
    await page.locator('#training-dummy').selectOption('after-hit'); await arena.focus();
    if (info.project.name === 'mobile' && gap === 0) {
      await page.locator('[data-input=light]').tap(); await page.locator('[data-input=light]').tap(); await page.locator('[data-input=heavy]').tap();
    } else {
      await page.keyboard.press('j'); if (gap) await page.clock.runFor(gap);
      await page.keyboard.press('j'); if (gap) await page.clock.runFor(gap);
      await page.keyboard.press('k');
    }
    await page.clock.runFor(850);
    await expect(arena).toHaveAttribute('data-combo', '3'); await expect(page.locator('#worker-hp')).toHaveText('204 / 240');
    await expect(arena).toHaveAttribute('data-gap', 'false');
  }
  await page.keyboard.press('r'); await page.clock.runFor(1800); await close(page);
  await page.locator('#training-dummy').selectOption('guard'); await arena.focus();
  await page.keyboard.press('j'); await page.keyboard.press('j'); await page.keyboard.press('k'); await page.clock.runFor(900);
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240'); await expect(arena).toHaveAttribute('data-combo-queue', '');
});
test('a whiffed light does not break the next series: JJK connects from both starting hands', async ({ page }) => {
  await begin(page); const arena = page.locator('#arena');
  await arena.focus();
  // A jab into the air toggles the next light hand; the following JJK must still alternate and close.
  await page.keyboard.press('j'); await page.clock.runFor(900);
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await close(page);
  await page.locator('#training-dummy').selectOption('after-hit'); await arena.focus();
  await page.keyboard.press('j'); await page.clock.runFor(100);
  await page.keyboard.press('j'); await page.clock.runFor(100);
  await page.keyboard.press('k'); await page.clock.runFor(900);
  await expect(arena).toHaveAttribute('data-combo', '3');
  // In the real fight the follow-up cross lands at its full damage, so the series takes 36.
  await expect(page.locator('#worker-hp')).toHaveText('204 / 240');
  await expect(arena).toHaveAttribute('data-gap', 'false');
});

test('mixed series land in training: JNM, JJNM and the down+K uppercut ending', async ({ page }, info) => {
  await begin(page); const arena = page.locator('#arena');
  const reset = async () => {
    await arena.focus(); await page.keyboard.press('r'); await page.clock.runFor(1800); await close(page);
    await page.locator('#training-dummy').selectOption('after-hit'); await arena.focus();
  };
  // Desktop presses the arena keys; the mobile project takes the same route through real touch taps.
  const pressKey = async (key: string): Promise<void> => {
    if (key === 'down+k') { await page.keyboard.down('s'); await page.keyboard.press('k'); await page.keyboard.up('s'); return; }
    if (info.project.name === 'mobile') {
      const control = key === 'j' ? 'light' : key === 'k' ? 'heavy' : key === 'n' ? 'leadKick' : 'rearKick';
      await page.locator(`[data-input=${control}]`).tap();
      return;
    }
    await page.keyboard.press(key);
  };
  await reset();
  for (const [keys, combo, hp] of [
    [['j', 'n', 'm'], '3', '199 / 240'],
    [['j', 'j', 'n', 'm'], '4', '190 / 240'],
    [['j', 'k', 'down+k'], '3', '191 / 240'],
  ] as const) {
    for (const key of keys) { await pressKey(key); await page.clock.runFor(100); }
    await page.clock.runFor(900);
    await expect(arena).toHaveAttribute('data-combo', combo);
    await expect(page.locator('#worker-hp')).toHaveText(hp);
    await expect(arena).toHaveAttribute('data-gap', 'false');
    await reset();
  }
});

test('queued double-light-heavy also connects in a real fight after blocking the shovel spin', async ({ page }) => {
  await begin(page, false); const arena = page.locator('#arena');
  const blockSpin = async (): Promise<void> => {
    for (let i = 0; i < 200 && await arena.getAttribute('data-worker-action') !== 'spin'; i++) await page.clock.runFor(25);
    await expect(arena).toHaveAttribute('data-worker-action', 'spin'); await page.keyboard.down('l');
    for (let i = 0; i < 200 && await arena.getAttribute('data-worker-cel') !== 'recovery'; i++) await page.clock.runFor(25);
    await expect(arena).toHaveAttribute('data-worker-cel', 'recovery'); await page.keyboard.up('l');
  };
  await blockSpin();
  await page.keyboard.press('j'); await page.clock.runFor(80); await page.keyboard.press('j'); await page.clock.runFor(80);
  await page.keyboard.press('k'); await page.clock.runFor(900);
  await expect(arena).toHaveAttribute('data-combo', '3'); await expect(page.locator('#worker-hp')).toHaveText('204 / 240');

  // A real opening also carries the four-hit mixed series: two hands, then both legs.
  await arena.focus(); await page.keyboard.press('r'); await page.clock.runFor(1800);
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await blockSpin();
  for (const key of ['j', 'j', 'n', 'm']) { await page.keyboard.press(key); await page.clock.runFor(100); }
  await page.clock.runFor(1000);
  await expect(arena).toHaveAttribute('data-combo', '4'); await expect(page.locator('#worker-hp')).toHaveText('190 / 240');});
test('a real keyboard press starts its action on the next 60 Hz frame', async ({ page }) => {
  await begin(page); const arena = page.locator('#arena'); await arena.focus();
  for (const [key, kind] of [['j', 'jab'], ['k', 'heavy'], ['n', 'leadKick'], ['m', 'rearKick']] as const) {
    await page.keyboard.press(key); await page.clock.runFor(17);
    await expect(arena).toHaveAttribute('data-player-action', kind);
    await page.clock.runFor(900); await expect(arena).toHaveAttribute('data-player-action', '');
  }
});
test('a direction tapped between frames still selects the special', async ({ page }) => {
  await begin(page); const arena = page.locator('#arena'); await arena.focus();
  await page.keyboard.press('a'); await page.keyboard.press('k'); await page.clock.runFor(17);
  await expect(arena).toHaveAttribute('data-player-action', 'backfist');
});
test('an attack pressed while holding block is consumed and does not fire after release', async ({ page }) => {
  await begin(page); const arena = page.locator('#arena'); await arena.focus();
  await page.keyboard.down('l'); await page.clock.runFor(20); await page.keyboard.press('k'); await page.clock.runFor(30);
  await expect(arena).toHaveAttribute('data-player-action', ''); await expect(arena).toHaveAttribute('data-buffered', '');
  await page.keyboard.up('l'); await page.clock.runFor(200);
  await expect(arena).toHaveAttribute('data-player-action', ''); await expect(arena).toHaveAttribute('data-buffered', '');
  await page.keyboard.press('k'); await page.clock.runFor(17);
  await expect(arena).toHaveAttribute('data-player-action', 'heavy');
});
test('training slowdown keeps command windows on the fight clock', async ({ page }) => {
  await begin(page); const arena = page.locator('#arena');
  await page.locator('#training-speed').selectOption('0.25'); await arena.focus();
  await page.keyboard.press('d'); await page.clock.runFor(600); await page.keyboard.press('d'); await page.keyboard.press('k');
  await page.clock.runFor(200); await expect(arena).toHaveAttribute('data-player-action', 'long');
});
