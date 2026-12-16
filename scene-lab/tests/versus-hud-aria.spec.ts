import { expect, test, type Page } from '@playwright/test';
import { combatData } from '../src/fight/combat-data.ts';
import { driveToKnockout, openVersus, waitFighting, waitNextLaunch } from './versus-ko-drive.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Issue #395: the four PvP HUD bars announce the fighters actually sitting in
 * the seats and the values they display. The accessible names follow the
 * lineup — identical fighters carry the seat mark, a mixed pair names the
 * characters — and every aria current/max value matches the visible HUD
 * before and after a real hit, a real block and a round change, in both
 * locales. Issue #417: the arena canvas announces the same running lineup,
 * while the single-game fight keeps its story name. The emulated matrix stays
 * on the desktop project: the bar labels and values do not depend on the
 * viewport.
 */
const origin = harness.previewBase;
const boxerMaxHp = combatData.fighters.player.hp;
const workerMaxHp = combatData.fighters.worker.hp;

test.beforeEach(({ }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard seats are set explicitly');
});

const settings = (locale: 'ru' | 'en'): string => JSON.stringify({
  version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
});

/** One versus launch with an explicit per-seat character and mode, frozen fake clock. */
async function openLineup(page: Page, locale: 'ru' | 'en', p1: string, p2: string, mode: 'two' | 'cpu' = 'two'): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings(locale));
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=${locale}`);
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator(mode === 'cpu' ? '#versus-mode-cpu' : '#versus-mode-two').click();
  // Seat first, card second: the pointer seat follows the last clicked seat button.
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1}`).click();
  if (mode === 'two') {
    await page.locator('#versus-seat-p2').click();
    await page.locator(`#versus-card-${p2}`).click();
    await page.locator('#versus-ready-p1').click();
    await page.locator('#versus-ready-p2').click();
    await confirmArenaStep(page);
  } else {
    // The CPU pick is the visit's second answer: own fighter, then the opponent.
    await page.locator('#versus-ready-p1').click();
    await page.locator(`#versus-card-${p2}`).click();
    await page.locator('#versus-ready-p2').click();
    await confirmArenaStep(page);
  }
  await expect(page.locator('body')).toHaveAttribute('data-lineup', `${p1}-${p2}`);
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** What the accessibility tree and the visible HUD say about one seat's two bars. */
interface SeatState {
  healthRole: string;
  healthLabel: string;
  healthNow: string;
  healthMax: string;
  hpText: string;
  guardLabel: string;
  guardNow: string;
  guardText: string;
  guardPercent: string;
}

async function seatState(page: Page, seat: 'player' | 'worker'): Promise<SeatState> {
  return page.evaluate(seat => {
    const text = (id: string): string => document.getElementById(id)?.textContent?.trim() ?? '';
    const attr = (id: string, name: string): string => document.getElementById(id)?.getAttribute(name) ?? '';
    return {
      healthRole: attr(`${seat}-health`, 'role'),
      healthLabel: attr(`${seat}-health`, 'aria-label'),
      healthNow: attr(`${seat}-health`, 'aria-valuenow'),
      healthMax: attr(`${seat}-health`, 'aria-valuemax'),
      hpText: text(`${seat}-hp`),
      guardLabel: attr(`${seat}-guard`, 'aria-label'),
      guardNow: attr(`${seat}-guard`, 'aria-valuenow'),
      guardText: attr(`${seat}-guard`, 'aria-valuetext'),
      guardPercent: text(`${seat}-guard-value`),
    };
  }, seat);
}

/** The health bar announces exactly what the visible plate shows. */
function expectHealthAnnouncesVisible(state: SeatState, label: string): void {
  const [current, max] = state.hpText.split('/').map(part => part.trim());
  expect(state.healthRole, `${label}: health bar role`).toBe('progressbar');
  expect(state.healthNow, `${label}: health aria-valuenow follows the visible HUD`).toBe(current);
  expect(state.healthMax, `${label}: health aria-valuemax follows the visible HUD`).toBe(max);
}

/** The guard bar announces exactly what the visible percent label shows. */
function expectGuardAnnouncesVisible(state: SeatState, label: string): void {
  expect(state.guardNow, `${label}: guard aria-valuenow follows the visible HUD`).toBe(state.guardPercent.replace('%', ''));
  expect(state.guardText, `${label}: guard aria-valuetext follows the visible HUD`).toBe(state.guardPercent);
}

const workerHpCurrent = async (page: Page): Promise<number> =>
  Number((await seatState(page, 'worker')).hpText.split('/')[0].trim());

const workerGuardPercent = async (page: Page): Promise<number> =>
  Number((await seatState(page, 'worker')).guardPercent.replace('%', ''));

/** Real keyboard bursts walk P1 in and jab until the probe turns true. */
async function jabUntil(page: Page, done: () => Promise<boolean>): Promise<void> {
  const arena = page.locator('#arena');
  for (let burst = 0; burst < 200 && !(await done()); burst += 1) {
    if ((await arena.getAttribute('data-phase')) !== 'fighting') { await page.clock.runFor(200); continue; }
    await page.keyboard.down('KeyD');
    await page.clock.runFor(600);
    await page.keyboard.up('KeyD');
    for (let jab = 0; jab < 8 && !(await done()); jab += 1) {
      await page.keyboard.down('KeyJ');
      await page.clock.runFor(70);
      await page.keyboard.up('KeyJ');
      await page.clock.runFor(120);
    }
  }
  expect(await done(), 'the jab bursts reached the probed state').toBe(true);
}

test('identical fighters announce the seat-marked bars that match the visible HUD', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersus(page, 'ru');
  for (const [seat, mark, name] of [
    ['player', 'P1', 'Боксёра'], ['worker', 'P2', 'Боксёра'],
  ] as const) {
    const state = await seatState(page, seat);
    expect(state.healthLabel, `${seat} health name`).toBe(`Здоровье ${mark} ${name}`);
    expect(state.guardLabel, `${seat} guard name`).toBe(`Защита ${mark} ${name}`);
    expectHealthAnnouncesVisible(state, seat);
    expect(state.healthMax, `${seat} announces the boxer's own max`).toBe(String(boxerMaxHp));
    expectGuardAnnouncesVisible(state, seat);
    expect(state.guardNow, `${seat} guard starts full`).toBe('100');
  }
  await page.screenshot({ path: info.outputPath('fighting-before-hit-1366x768-ru.png') });

  await jabUntil(page, async () => await workerHpCurrent(page) < boxerMaxHp);
  const worker = await seatState(page, 'worker');
  expectHealthAnnouncesVisible(worker, 'worker after a real hit');
  expect(Number(worker.healthNow), 'the hit cost visible health').toBeLessThan(boxerMaxHp);
  expectGuardAnnouncesVisible(worker, 'worker guard after a real hit');
  expectHealthAnnouncesVisible(await seatState(page, 'player'), 'player after a real hit');
  await page.screenshot({ path: info.outputPath('fighting-after-hit-1366x768-ru.png') });
});

test('a real block drains the announced guard while the announced health holds', async ({ page }) => {
  test.setTimeout(120_000);
  await openVersus(page, 'ru');
  await page.keyboard.down('5'); // P2 holds guard (Digit5)
  await jabUntil(page, async () => await workerGuardPercent(page) < 100);
  const worker = await seatState(page, 'worker');
  expect(Number(worker.guardNow), 'the blocked hits drained the guard').toBeLessThan(100);
  expectGuardAnnouncesVisible(worker, 'worker guard while blocking');
  expect(worker.healthNow, 'the block kept the announced health full').toBe(String(boxerMaxHp));
  expectHealthAnnouncesVisible(worker, 'worker health while blocking');
  expectHealthAnnouncesVisible(await seatState(page, 'player'), 'player while blocking');
  await page.keyboard.up('5');
});

test('a round change resets the announced values and keeps the seat-marked names', async ({ page }) => {
  test.setTimeout(180_000);
  await openVersus(page, 'ru');
  await driveToKnockout(page);
  await waitNextLaunch(page, '2');
  await waitFighting(page);
  for (const [seat, mark] of [['player', 'P1'], ['worker', 'P2']] as const) {
    const state = await seatState(page, seat);
    expect(state.healthLabel, `${seat} health name after the round change`).toBe(`Здоровье ${mark} Боксёра`);
    expect(state.guardLabel, `${seat} guard name after the round change`).toBe(`Защита ${mark} Боксёра`);
    expectHealthAnnouncesVisible(state, seat);
    expect(state.healthMax, `${seat} max after the round change`).toBe(String(boxerMaxHp));
    expectGuardAnnouncesVisible(state, seat);
    expect(state.guardNow, `${seat} guard restarts full`).toBe('100');
  }
});

test('identical fighters announce the English seat marks', async ({ page }) => {
  test.setTimeout(120_000);
  await openVersus(page, 'en');
  for (const [seat, mark] of [['player', 'P1'], ['worker', 'P2']] as const) {
    const state = await seatState(page, seat);
    expect(state.healthLabel, `${seat} health name`).toBe(`${mark} Boxer health`);
    expect(state.guardLabel, `${seat} guard name`).toBe(`${mark} Boxer guard`);
    expectHealthAnnouncesVisible(state, seat);
    expectGuardAnnouncesVisible(state, seat);
  }
});

test('a mixed lineup names the characters in both locales', async ({ page }) => {
  test.setTimeout(120_000);
  await openLineup(page, 'ru', 'worker', 'boxer');
  const left = await seatState(page, 'player');
  expect(left.healthLabel, 'left health name').toBe('Здоровье Рабочего');
  expect(left.guardLabel, 'left guard name').toBe('Защита Рабочего');
  expect(left.healthMax, 'left announces the worker max').toBe(String(workerMaxHp));
  expectHealthAnnouncesVisible(left, 'left');
  expectGuardAnnouncesVisible(left, 'left');
  const right = await seatState(page, 'worker');
  expect(right.healthLabel, 'right health name').toBe('Здоровье Боксёра');
  expect(right.guardLabel, 'right guard name').toBe('Защита Боксёра');
  expect(right.healthMax, 'right announces the boxer max').toBe(String(boxerMaxHp));
  expectHealthAnnouncesVisible(right, 'right');
  expectGuardAnnouncesVisible(right, 'right');

  await openLineup(page, 'en', 'worker', 'boxer');
  const enLeft = await seatState(page, 'player');
  expect(enLeft.healthLabel, 'EN left health name').toBe('Worker health');
  expect(enLeft.guardLabel, 'EN left guard name').toBe('Worker guard');
  expect(enLeft.healthMax, 'EN left announces the worker max').toBe(String(workerMaxHp));
  expectHealthAnnouncesVisible(enLeft, 'EN left');
  const enRight = await seatState(page, 'worker');
  expect(enRight.healthLabel, 'EN right health name').toBe('Boxer health');
  expect(enRight.guardLabel, 'EN right guard name').toBe('Boxer guard');
  expect(enRight.healthMax, 'EN right announces the boxer max').toBe(String(boxerMaxHp));
  expectHealthAnnouncesVisible(enRight, 'EN right');
  expectGuardAnnouncesVisible(enRight, 'EN right');
});

/** What the arena canvas announces about the fight running on it (#417). */
async function canvasAnnouncement(page: Page): Promise<{ label: string; key: string; params: string }> {
  return page.evaluate(() => ({
    label: document.getElementById('arena')?.getAttribute('aria-label') ?? '',
    key: document.getElementById('arena')?.getAttribute('data-i18n-aria') ?? '',
    params: document.getElementById('arena')?.getAttribute('data-i18n-params') ?? '',
  }));
}

test('the canvas announces the fight the seats are running, the solo fight keeps its own', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  // Identical pair in a real two-player match: the seat marks qualify the fighters.
  await openVersus(page, 'ru');
  expect(await canvasAnnouncement(page)).toEqual({
    label: 'Бой: P1 · Боксёр против Боксёра.',
    key: 'hud:aria.arenaMatchup',
    params: JSON.stringify({ p1: 'P1 · Боксёр', p2: 'Боксёра' }),
  });
  // A locale switch from the pause settings repaints the same lineup (#417):
  // the versus toolbar hides the quick language buttons, so players change the
  // language in the pause settings while the match holds.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#versus-settings-toggle').click();
  await page.locator('#settings-lang-en').click();
  expect(await canvasAnnouncement(page)).toEqual({
    label: 'Fight: P1 · Boxer versus Boxer.',
    key: 'hud:aria.arenaMatchup',
    params: JSON.stringify({ p1: 'P1 · Boxer', p2: 'Boxer' }),
  });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  expect((await canvasAnnouncement(page)).label).toBe('Fight: P1 · Boxer versus Boxer.');

  // A mixed pair names the characters, in both locales, from real matches.
  await openLineup(page, 'ru', 'worker', 'boxer');
  expect(await canvasAnnouncement(page)).toEqual({
    label: 'Бой: Рабочий против Боксёра.',
    key: 'hud:aria.arenaMatchup',
    params: JSON.stringify({ p1: 'Рабочий', p2: 'Боксёра' }),
  });
  await openLineup(page, 'en', 'worker', 'boxer');
  expect(await canvasAnnouncement(page)).toEqual({
    label: 'Fight: Worker versus Boxer.',
    key: 'hud:aria.arenaMatchup',
    params: JSON.stringify({ p1: 'Worker', p2: 'Boxer' }),
  });

  // The CPU match announces the same mixed pair in EN from a real launch.
  await openLineup(page, 'en', 'boxer', 'worker', 'cpu');
  expect(await canvasAnnouncement(page)).toEqual({
    label: 'Fight: Boxer versus Worker.',
    key: 'hud:aria.arenaMatchup',
    params: JSON.stringify({ p1: 'Boxer', p2: 'Worker' }),
  });

  // The counterexample: the single-game fight keeps the story name untouched.
  // The stored choice is pinned back to RU because the pause-settings switch
  // above changed it for the shared origin.
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.locale', 'ru');
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
    }));
  });
  await page.goto(`${origin}/fight.html`);
  expect(await canvasAnnouncement(page)).toEqual({
    label: 'Бой с Рабочим.',
    key: 'hud:aria.arena',
    params: '',
  });
});
