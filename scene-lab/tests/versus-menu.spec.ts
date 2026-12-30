import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

const origin = harness.previewBase;

async function openMenu(page: Page): Promise<void> {
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await expect(page.locator('#versus')).toBeVisible();
}

test('the menu opens local versus, the pause guide follows the fighter, and quit returns there', async ({ page }) => {
  await openMenu(page);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await expect(page.locator('.player-hud strong')).toContainText('P1');
  await expect(page.locator('.player-hud strong')).toContainText('Боксёр');
  await expect(page.locator('.worker-hud strong')).toContainText('P2');
  await expect(page.locator('.worker-hud strong')).toContainText('Рабочий');
  await expect(page.locator('#versus-score')).toHaveAttribute('data-p1', '0');
  await expect(page.locator('#versus-score')).toHaveAttribute('data-p2', '0');

  await page.keyboard.press('KeyA');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#pause-guide').click();
  await expect(page.locator('#versus-guide-list')).toBeVisible();
  await page.locator('#versus-guide-p1').click();
  await expect(page.locator('#versus-guide-list')).toContainText('ДЖЕБ');
  await page.locator('#versus-guide-p2').click();
  await expect(page.locator('#versus-guide-list')).toContainText('ТЫЧОК');
  await expect(page.locator('#versus-guide-list')).not.toContainText('ПЕРЕДНЯЯ НОГА');
  await expect(page.locator('#versus-guide-list')).toContainText('Num 7');
  await expect(page.locator('#versus-guide-list')).toContainText('Num 5');
  await expect(page.locator('#versus-guide-list')).not.toContainText('Num 4');

  await page.locator('#versus-guide-back').click();
  await page.locator('#versus-quit').click();
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#versus')).toBeFocused();
});

test('P2 worker fights from the numpad: relative thrust lands, buttons act, block holds and pause stays clean', async ({ page }) => {
  test.setTimeout(120_000);
  await openMenu(page);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click(); // the pointer seat is p2: worker against boxer
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });

  const technique = page.locator('#player-technique');

  // The roster owns both groups already; finish the first light before entering a special.
  await page.keyboard.press('Numpad7');
  await expect(technique).toContainText('P2');
  await expect(technique).toContainText('ТЫЧОК');
  await expect(technique).toBeHidden();

  // The worker faces left, so relative forward is ArrowLeft: forward ×2 + Num 7
  // is the long thrust. From the opening distance the first one whiffs and
  // closes the gap on its own; the second connects for a real contact.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Numpad7'); // Chromium reports key='Home' for this press
  await expect(technique).toContainText('P2');
  await expect(technique).toContainText('ВЫПАД');
  await page.waitForTimeout(1_700);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Numpad7');
  const playerHp = page.locator('#player-hp');
  await expect.poll(() => playerHp.textContent(), { timeout: 10_000 }).not.toBe('200 / 200');

  // Every numpad attack executes in order while the seats stay independent.
  await page.waitForTimeout(1_700);
  await page.keyboard.press('Numpad9');
  await expect(technique).toContainText('ОТБОЙ ДРЕВКОМ');
  await page.waitForTimeout(1_700);
  await page.keyboard.press('Numpad7');
  await expect(technique).toContainText('ТЫЧОК');
  await page.waitForTimeout(1_700);

  // Held Num 5 keeps the worker safe: a P1 jab only burns guard, not health.
  await page.keyboard.down('Numpad5');
  await page.keyboard.down('d');
  await page.waitForTimeout(1_200);
  await page.keyboard.up('d');
  await page.keyboard.press('KeyJ'); // a single jab: a quick second press would series into the cross
  await expect(technique).toContainText('ДЖЕБ'); // P1 letters still drive the boxer seat
  await expect.poll(() => page.locator('#worker-guard').evaluate(el => el.style.width), { timeout: 10_000 }).not.toBe('100%');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await page.keyboard.up('Numpad5');
  await page.waitForTimeout(600);
  await page.keyboard.press('KeyJ');
  await expect.poll(() => page.locator('#worker-hp').textContent(), { timeout: 10_000 }).not.toBe('240 / 240');
  await page.waitForTimeout(2_000);
  await expect(technique).toBeHidden();

  // Kicks complete the button set at close range.
  await page.keyboard.press('Numpad1');
  await expect(technique).toContainText('ПОДСЕЧКА');
  await page.waitForTimeout(2_500);
  await page.keyboard.press('Numpad3');
  await expect(technique).toContainText('СВЕРХУ');
  await page.waitForTimeout(1_700);

  // A key held into the pause does nothing on resume; a fresh press acts again.
  await page.keyboard.down('Numpad5');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.keyboard.up('Numpad5');
  await page.keyboard.press('Numpad7'); // swallowed while paused
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await expect(technique).toBeHidden(); // no ghost strike after the pause
  await page.keyboard.press('Numpad7');
  await expect(technique).toContainText('ТЫЧОК');
  await page.waitForTimeout(2_000);
  await expect(technique).toBeHidden();

  // The top digit row stays the fallback for keyboards without a numpad.
  await page.keyboard.press('1');
  await expect(technique).toContainText('ТЫЧОК');
});

test('both workers throw the dirt clod from real keyboard recipes and the guide names it', async ({ page }) => {
  test.setTimeout(120_000);
  await openMenu(page);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-worker').click(); // pointer seat is p1: worker
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click(); // pointer seat is p2: worker too
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'worker-worker');
  await page.keyboard.press('KeyA'); // the P1 keyboard group claims seat p1
  await page.keyboard.press('ArrowLeft'); // the P2 group claims seat p2
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });

  const technique = page.locator('#player-technique');
  // P1 worker faces right: back = KeyA, forward = KeyD, light = KeyJ.
  await page.keyboard.press('KeyA');
  await page.keyboard.press('KeyD');
  await page.keyboard.press('KeyJ');
  await expect(technique).toContainText('P1');
  await expect(technique).toContainText('ПОДБРОС ЗЕМЛИ');
  // P2 worker faces left: the mirrored taps still land inside the windows.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Numpad7');
  await expect(technique).toContainText('P2');
  await expect(technique).toContainText('ПОДБРОС ЗЕМЛИ');
  // Both release windows are independent: each clod crosses the arc and lands for 4 damage.
  await expect.poll(() => page.locator('#player-hp').textContent(), { timeout: 10_000 }).toBe('236 / 240');
  await expect.poll(() => page.locator('#worker-hp').textContent(), { timeout: 10_000 }).toBe('236 / 240');

  // The pause guide prints the same recipe with the owning device's labels.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#pause-guide').click();
  await page.locator('#versus-guide-p1').click();
  await expect(page.locator('#versus-guide-list')).toContainText('ПОДБРОС ЗЕМЛИ');
  await expect(page.locator('#versus-guide-list')).toContainText('← › → + J');
  await page.locator('#versus-guide-p2').click();
  await expect(page.locator('#versus-guide-list')).toContainText('→ › ← + Num 7');
  await page.locator('#versus-guide-back').click();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
});

test('P2 boxer drives from the numpad with English guide labels and walks into contact', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('mu-boxer.locale', 'en'));
  await openMenu(page);
  await page.locator('#versus').click();
  await expect(page.locator('.versus-select-help')).toBeHidden();
  await page.locator('#versus-mode-two').click();
  await expect(page.locator('.versus-select-help')).toBeVisible();
  await expect(page.locator('.versus-select-help')).toContainText('Each player picks');
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-worker').click(); // the pointer seat is p1: worker against boxer
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });

  const technique = page.locator('#player-technique');
  await page.keyboard.press('KeyA'); // the P1 group claims seat p1 first
  await page.keyboard.press('ArrowLeft'); // then the P2 group joins seat p2 and stays absorbed
  await page.keyboard.press('Numpad7');
  await expect(technique).toContainText('P2');
  await expect(technique).toContainText('JAB');

  // The boxer seat walks freely: arrows carry P2 into jab range, and the jab
  // lands on the worker in the opposite slot.
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(2_000);
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.press('Numpad7');
  const workerHp = page.locator('#player-hp'); // the p1 worker renders in the player slot
  await expect.poll(() => workerHp.textContent(), { timeout: 10_000 }).not.toBe('240 / 240');

  // The pause guide shows the primary numpad labels in English for the P2 seat.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#pause-guide').click();
  await page.locator('#versus-guide-p2').click();
  await expect(page.locator('#versus-guide-list')).toContainText('Num 7');
  await expect(page.locator('#versus-guide-list')).toContainText('JAB');
  await page.locator('#versus-guide-back').click();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  // Digit1 stays a working fallback alias of light; the boxer's hands alternate,
  // so the second light press is the cross rather than another jab.
  await page.keyboard.press('1');
  await expect(technique).toContainText('P2');
  await expect(technique).toContainText(/JAB|CROSS/);
});

/** One control is inside the viewport, at least 44×44 and really hit-tested at its centre. */
async function expectReachable(page: Page, selector: string, viewport: { width: number; height: number }): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  expect(box, `${selector} box`).not.toBeNull();
  expect(box!.width, `${selector} width`).toBeGreaterThanOrEqual(44);
  expect(box!.height, `${selector} height`).toBeGreaterThanOrEqual(44);
  expect(box!.x, `${selector} left`).toBeGreaterThanOrEqual(-0.5);
  expect(box!.y, `${selector} top`).toBeGreaterThanOrEqual(-0.5);
  expect(box!.x + box!.width, `${selector} right`).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(box!.y + box!.height, `${selector} bottom`).toBeLessThanOrEqual(viewport.height + 0.5);
  const hit = await page.locator(selector).evaluate(element => {
    const rect = element.getBoundingClientRect();
    const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return !!top && (top === element || element.contains(top));
  });
  expect(hit, `${selector} is the hit target at its centre`).toBe(true);
}

test('the renamed menu entry reaches each mode, backs out to the menu and reopens the other mode fresh (#935)', async ({ page }) => {
  await openMenu(page);
  await expect(page.locator('#versus')).toHaveText('Быстрый бой');

  // The mode decision is titled as one and offers no Join cue that cannot be
  // answered while the mode is unset.
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('#versus-select h1')).toHaveText('ВЫБОР РЕЖИМА');
  await expect(page.locator('#versus-mode-two')).toHaveText('Вдвоём');
  await expect(page.locator('#versus-mode-cpu')).toHaveText('Против компьютера');
  await expect(page.locator('.versus-select-status')).toHaveCount(0);
  await expect(page.locator('[id^="versus-join-"]')).toHaveCount(0);

  // Against Computer answers as the CPU visit: the second seat stays device-free.
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await expect(page.locator('.versus-select-seat-p2')).toHaveAttribute('data-cpu', 'true');
  await expect(page.locator('#versus-seat-p2')).toBeDisabled();
  await expect(page.locator('#versus-join-p1')).toBeVisible();

  // Backing out still reaches the menu: one Back reopens the mode row, the next exits.
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await expect(page.locator('#versus-modes')).toBeVisible();
  await expect(page.locator('.versus-select-status')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();

  // The other mode opens with its normal initial state: empty seats, default
  // fighters, no roster cursor and no launch.
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select h1')).toHaveText('ВЫБОР РЕЖИМА');
  await page.locator('#versus-mode-two').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'two');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');
  await expect(page.locator('#versus-select h1')).toHaveText('ВЫБОР БОЙЦОВ');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('.versus-select-portrait-p1 .versus-select-seat-name')).toHaveText('Боксёр');
  await expect(page.locator('.versus-select-portrait-p2 .versus-select-seat-name')).toHaveText('Боксёр');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', '');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', '');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('#versus-join-p1')).toBeVisible();
  await expect(page.locator('#versus-join-p2')).toBeVisible();
});

test('the English mode decision stays reachable on a constrained viewport (#935)', async ({ page }) => {
  const viewport = { width: 390, height: 844 };
  await page.addInitScript(() => localStorage.setItem('mu-boxer.locale', 'en'));
  await page.setViewportSize(viewport);
  await openMenu(page);
  await expect(page.locator('#versus')).toHaveText('Quick Match');

  await page.locator('#versus').click();
  await expect(page.locator('#versus-select h1')).toHaveText('CHOOSE A MODE');
  await expect(page.locator('#versus-mode-two')).toHaveText('Two Players');
  await expect(page.locator('#versus-mode-cpu')).toHaveText('Against Computer');
  await expect(page.locator('.versus-select-status')).toHaveCount(0);
  for (const selector of ['#versus-mode-two', '#versus-mode-cpu', '#versus-exit']) {
    await expectReachable(page, selector, viewport);
  }

  // The exit control still leaves the visit from an answered mode.
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await page.locator('#versus-exit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toHaveText('Quick Match');
});

for (const locale of ['ru', 'en'] as const) {
  test(`CPU fighter confirmation and separate move lists survive rotation in ${locale}`, async ({ page }, info) => {
    test.setTimeout(75_000);
    const touch = info.project.name === 'mobile';
    const portrait = { width: 320, height: 568 }, landscape = { width: 844, height: 390 };
    const [initial, rotated] = locale === 'ru' ? [landscape, portrait] : [portrait, landscape];
    const act = async (id: string) => {
      const button = page.locator('#' + id);
      if (touch) await button.tap();
      else await button.press('Enter');
    };
    await page.setViewportSize(initial);
    await page.addInitScript(locale => localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, soundEnabled: false, dev: { showHitboxes: false },
    })), locale);
    await page.goto(`${origin}/game.html?renderScale=0.25&lang=${locale}`);
    await act('versus');
    await act('versus-mode-cpu');
    await act('versus-seat-p1');
    const ready = page.locator('#versus-ready-p1'), start = page.locator('#arena-start');
    const choosing = async () => {
      await expect(ready).toHaveText(locale === 'ru' ? 'P1 · Подтвердить бойца' : 'P1 · Confirm fighter');
      await expect(start).toBeDisabled();
      await expect(start).toHaveAccessibleDescription(locale === 'ru' ? 'Подтверди выбор за P1' : 'Confirm the P1 fighter');
      await expectReachable(page, '#versus-ready-p1', page.viewportSize()!);
      await expectReachable(page, '#arena-start', page.viewportSize()!);
      for (const control of [ready, page.locator('#arena-start-reason'), start]) {
        await expect(control).toBeInViewport({ ratio: .99 });
        expect(await control.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
      }
    };
    const confirm = async () => {
      await act('versus-ready-p1');
      await expect(ready).toHaveText(locale === 'ru' ? '✓ Готов' : '✓ Ready');
      await expect(start).toBeEnabled();
      await expect(start).toHaveAccessibleDescription('');
    };
    await choosing();
    await confirm();
    await page.setViewportSize(rotated);
    await act('versus-cancel-p1');
    await choosing();
    if (touch) await act('versus-card-worker');
    else await page.keyboard.press('KeyD');
    await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
    if (touch) await act('versus-card-boxer');
    else await page.keyboard.press('KeyA');
    await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');
    await confirm();
    await act('arena-start');
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
    if (touch) await act('pause');
    else await page.keyboard.press('Escape');
    await act('pause-guide');
    const list = page.locator('#versus-guide-list');
    const first = list.locator('li').first();
    await expect(first).toHaveText(locale === 'ru' ? /ДЖЕБ/ : /JAB/);
    const bounds = await list.boundingBox();
    if (!bounds) throw new Error('Missing move list');
    const x = bounds.x + bounds.width / 2;
    if (touch) {
      const cdp = await page.context().newCDPSession(page);
      for (let step = 0; step <= 8; step++) {
        const y = bounds.y + bounds.height * (.9 - step / 10);
        await cdp.send('Input.dispatchTouchEvent', { type: step ? 'touchMove' : 'touchStart', touchPoints: [{ x, y }] });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(x, bounds.y + bounds.height / 2);
      await page.mouse.wheel(0, 2500);
    }
    await expect(first).not.toBeInViewport();
    await act('versus-guide-p1');
    await expect(first).not.toBeInViewport();
    await act('versus-guide-p2');
    await expect(first).toHaveText(locale === 'ru' ? /ТЫЧОК/ : /POKE/);
    await expect(list).toHaveJSProperty('scrollTop', 0);
    await expect(first).toBeInViewport({ ratio: .99 });
    await page.setViewportSize(initial);
    await act('versus-guide-p1');
    await expect(first).toHaveText(locale === 'ru' ? /ДЖЕБ/ : /JAB/);
    await expect(list).toHaveJSProperty('scrollTop', 0);
    await expect(first).toBeInViewport({ ratio: .99 });
    await act('versus-guide-back');
    await act('versus-quit');
    await expect(page.locator('#versus')).toBeVisible();
  });
}
