import { expect, test, type Page } from '@playwright/test';
import { button, installPad, press, type PadWindow } from './gamepad-helpers.ts';

const experiment = (page: Page) => page.locator('#experiment');
const baseline = (page: Page) => page.locator('#baseline');
const attr = async (page: Page, id: 'baseline' | 'experiment', key: string): Promise<string> =>
  (await page.locator(`#${id}`).getAttribute(`data-${key}`)) ?? '';

async function open(page: Page, query = ''): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-29T10:00:00Z') });
  await page.goto(`./getup-lab.html${query}`);
  await expect(experiment(page)).toHaveAttribute('data-ready', 'true', { timeout: 15000 });
  await page.clock.pauseAt(new Date('2026-11-29T10:10:00Z'));
  await page.clock.runFor(200);
  return errors;
}
async function setRange(page: Page, selector: string, value: number): Promise<void> {
  await page.locator(selector).evaluate((element, next) => {
    const input = element as HTMLInputElement;
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}
async function manual(page: Page): Promise<void> {
  const panel = page.locator('details.lab-panel');
  if (!(await panel.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await page.locator('.lab-panel > summary').click();
  }
  await page.locator('#manual').check();
  await page.clock.runFor(40);
  await expect(experiment(page)).toHaveAttribute('data-manual', 'true');
  await expect(experiment(page)).toHaveAttribute('data-scenario', 'manual');
}
async function openPanel(page: Page): Promise<void> {
  const panel = page.locator('details.lab-panel');
  if (!(await panel.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await page.locator('.lab-panel > summary').click();
  }
}
/** Holds down until the AI's sweep lands and the experiment delays; returns the fight time of the delay. */
async function knockDown(page: Page, hold: () => Promise<void>): Promise<void> {
  await hold();
  for (let i = 0; i < 40 && await attr(page, 'experiment', 'player-state') !== 'delay'; i++) await page.clock.runFor(100);
  await expect(experiment(page)).toHaveAttribute('data-player-state', 'delay', { timeout: 5000 });
  expect(await attr(page, 'experiment', 'armed')).toBe('true');
  expect(await attr(page, 'experiment', 'player-reaction')).toBe('down');
  expect(await attr(page, 'experiment', 'whiffs')).toBe('0');
}

test('scripted scenarios: both strategies end with real guards and an answer; seek, pause and restart are exact', async ({ page }, info) => {
  const errors = await open(page);
  expect(await attr(page, 'baseline', 'mode')).toBe('normal'); expect(await attr(page, 'experiment', 'mode')).toBe('delayed');
  await expect(page.locator('#experiment')).toHaveAttribute('data-policy', '0.5/0.8/0.25');
  await expect(page.locator('#window-label')).toHaveText('500 мс');
  await page.locator('#scenario').selectOption('wake');
  await setRange(page, '#seek', 600);
  expect(await attr(page, 'experiment', 'player-state')).toBe('getup');
  expect(Number(await attr(page, 'experiment', 'rise'))).toBeGreaterThan(0);
  expect(await attr(page, 'baseline', 'player-state')).toBe(''); expect(await attr(page, 'baseline', 'player-blocking')).toBe('true');
  await expect(page.locator('[data-state][for=experiment]')).toContainText('ПОДЪЁМ');
  await expect(page.locator('[data-state][for=baseline]')).toContainText('БЛОК');
  await setRange(page, '#seek', 490);
  await expect(page.locator('[data-state][for=experiment]')).toContainText('ЗАДЕРЖКА');
  expect(Number(await attr(page, 'experiment', 'deadline-left'))).toBeGreaterThan(.4);
  const frozen = await attr(page, 'experiment', 'time'), left = await attr(page, 'experiment', 'deadline-left');
  await page.clock.runFor(1500);
  expect(await attr(page, 'experiment', 'time')).toBe(frozen); expect(await attr(page, 'experiment', 'deadline-left')).toBe(left);
  await expect(page.locator('#experiment')).toHaveAttribute('data-paused', 'true');

  await setRange(page, '#seek', 1000);
  await expect(page.locator('#experiment')).toHaveAttribute('data-ended', 'true');
  await expect(page.locator('#status')).toContainText('конец сценария');
  for (const id of ['baseline', 'experiment'] as const) {
    expect(await attr(page, id, 'answer')).toBe('hit'); expect(await attr(page, id, 'hits')).toBe('1');
    expect(await attr(page, id, 'player-state')).toBe(''); expect(await attr(page, id, 'player-reaction')).toBe('');
  }
  expect(await attr(page, 'baseline', 'blocks')).toBe('2'); expect(await attr(page, 'baseline', 'whiffs')).toBe('0');
  expect(await attr(page, 'experiment', 'blocks')).toBe('1'); expect(await attr(page, 'experiment', 'whiffs')).toBe('1');
  await expect(page.locator('.view-experiment [data-summary]')).toContainText('промахи Рабочего 1 · ответ: попал');

  for (const [id, blocks, whiffs, normal] of [['meaty', '0', '0', '1'], ['forced', '0', '0', '1'], ['ai', '2', '0', '2'], ['wall', '1', '1', '2']] as const) {
    await page.locator('#scenario').selectOption(id);
    await setRange(page, '#seek', 1000);
    expect(await attr(page, 'experiment', 'blocks'), id).toBe(blocks); expect(await attr(page, 'experiment', 'whiffs'), id).toBe(whiffs);
    expect(await attr(page, 'baseline', 'blocks'), `${id} normal getup`).toBe(normal);
    expect(await attr(page, 'baseline', 'hits'), `${id} normal getup takes only the sweep`).toBe('1');
    if (id === 'forced') { expect(await attr(page, 'experiment', 'hits')).toBe('2'); expect(await attr(page, 'experiment', 'answer')).toBe('hit'); }
  }
  await page.locator('#scenario').selectOption('wall');
  await setRange(page, '#seek', 500);
  expect(await attr(page, 'experiment', 'player-facing')).toBe('-1'); expect(await attr(page, 'experiment', 'player-state')).toBe('delay');

  await openPanel(page);
  await page.locator('#approved').check();
  await expect(baseline(page)).toHaveAttribute('data-mode', 'approved'); await expect(baseline(page)).toHaveAttribute('data-policy', 'off');
  await page.locator('#scenario').selectOption('wake');
  await setRange(page, '#seek', 1000);
  expect(await attr(page, 'baseline', 'blocks')).toBe('2'); expect(await attr(page, 'baseline', 'mode')).toBe('approved');
  await page.locator('#restart').click();
  await page.clock.runFor(300);
  expect(Number(await attr(page, 'experiment', 'time'))).toBeGreaterThan(.25); expect(Number(await attr(page, 'experiment', 'time'))).toBeLessThan(.35);
  expect(await attr(page, 'experiment', 'hits')).toBe('0'); expect(await attr(page, 'experiment', 'ended')).toBe('false');
  if (info.project.name === 'mobile') {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const a = (await page.locator('.view .frame').first().boundingBox())!, b = (await page.locator('.view .frame').nth(1).boundingBox())!;
    expect(b.y).toBeCloseTo(a.y, 0);
    expect(b.height).toBeCloseTo(a.height, 0);
  }
  expect(errors).toEqual([]);
});

test('real keyboard: a held S delays the mirrored-or-not hero, release rises, then a real guard and answer land; nothing old fires', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'keyboard route');
  const errors = await open(page);
  await manual(page);
  await expect(baseline(page)).toHaveAttribute('data-mode', 'approved');
  await knockDown(page, () => page.keyboard.down('s'));
  const baselineDelayTime = await attr(page, 'baseline', 'time');
  expect(await attr(page, 'baseline', 'player-state')).toBe(''); expect(await attr(page, 'baseline', 'player-crouch')).toBe('true');
  await page.keyboard.press('k');
  await page.clock.runFor(200);
  await expect(experiment(page)).toHaveAttribute('data-player-state', 'delay');
  expect(await attr(page, 'experiment', 'player-action')).toBe('');
  await page.keyboard.up('s');
  await page.clock.runFor(40);
  await expect(experiment(page)).toHaveAttribute('data-player-state', 'getup');
  expect(Number(await attr(page, 'experiment', 'rise'))).toBeGreaterThan(0);
  await expect(baseline(page)).toHaveAttribute('data-player-state', '');
  await page.clock.runFor(320);
  await expect(experiment(page)).toHaveAttribute('data-player-state', ''); await expect(experiment(page)).toHaveAttribute('data-player-reaction', '');
  expect(await attr(page, 'experiment', 'player-action'), 'the heavy pressed during the delay never appears').toBe('');
  // A real guard against the AI's follow-up: low block under its low, standing block under its overhead.
  await page.keyboard.down('l'); await page.keyboard.down('s');
  for (let i = 0; i < 30 && Number(await attr(page, 'experiment', 'blocks')) < 1; i++) await page.clock.runFor(50);
  await expect(experiment(page)).toHaveAttribute('data-blocks', '1', { timeout: 5000 });
  await page.keyboard.up('s');
  for (let i = 0; i < 40 && Number(await attr(page, 'experiment', 'blocks')) < 2; i++) await page.clock.runFor(50);
  await expect(experiment(page)).toHaveAttribute('data-blocks', '2', { timeout: 5000 });
  expect(await attr(page, 'experiment', 'hits')).toBe('1');
  // A real answer once the Worker's attack is over.
  for (let i = 0; i < 40 && (await attr(page, 'experiment', 'worker-action')) !== ''; i++) await page.clock.runFor(50);
  await page.keyboard.up('l');
  await page.keyboard.press('m');
  await page.clock.runFor(300);
  expect(['hit', 'block']).toContain(await attr(page, 'experiment', 'answer'));
  expect(await attr(page, 'experiment', 'player-action')).not.toBe('');
  expect(await attr(page, 'baseline', 'player-state')).toBe('');
  expect(Number(baselineDelayTime)).toBeGreaterThan(1);
  expect(errors).toEqual([]);
});

test('the gamepad down delays the getup through the shared adapter', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'pad route');
  await installPad(page);
  const errors = await open(page);
  await manual(page);
  await press(page, 0); // a deliberate button selects the controller; this press is consumed
  await expect(page.locator('#gamepad-panel')).toHaveAttribute('data-state', 'ready');
  await knockDown(page, () => button(page, 13, true));
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(13, false));
  await page.clock.runFor(40);
  await expect(experiment(page)).toHaveAttribute('data-player-state', 'getup');
  await page.clock.runFor(320);
  await expect(experiment(page)).toHaveAttribute('data-player-state', '');
  expect(await attr(page, 'experiment', 'player-action')).toBe('');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(false));
  await page.clock.runFor(60);
  await expect(experiment(page)).toHaveAttribute('data-paused', 'true');
  expect(errors).toEqual([]);
});

test('a touch hold on ↓ delays the getup and the page stays usable on a narrow screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  const errors = await open(page);
  await manual(page);
  const down = page.locator('[data-input=down]');
  await down.scrollIntoViewIfNeeded();
  const a = (await down.boundingBox())!;
  const touch = { x: a.x + a.width / 2, y: a.y + a.height / 2, id: 1 };
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
  await knockDown(page, async () => undefined);
  await expect(down).toHaveClass(/active/);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(40);
  await expect(experiment(page)).toHaveAttribute('data-player-state', 'getup');
  await page.clock.runFor(320);
  await expect(experiment(page)).toHaveAttribute('data-player-state', '');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('a hidden page pauses without consuming the window; a failed load explains and retries', async ({ page }) => {
  const errors = await open(page);
  await setRange(page, '#seek', 490);
  await page.locator('#play').click();
  await page.clock.runFor(30);
  await expect(experiment(page)).toHaveAttribute('data-paused', 'false');
  const before = await attr(page, 'experiment', 'time');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(experiment(page)).toHaveAttribute('data-paused', 'true');
  await expect(baseline(page)).toHaveAttribute('data-paused', 'true');
  await page.clock.runFor(1200);
  expect(await attr(page, 'experiment', 'time')).toBe(before);
  expect(await attr(page, 'experiment', 'player-state')).toBe('delay');
  await page.locator('#play').click();
  await page.clock.runFor(60);
  expect(Number(await attr(page, 'experiment', 'time'))).toBeGreaterThan(Number(before));
  expect(errors).toEqual([]);

  const broken = await page.context().newPage();
  const failures: string[] = [];
  broken.on('pageerror', error => failures.push(error.message));
  await broken.route('**/art/fight/manifest.json', route => route.abort());
  await broken.clock.install({ time: new Date('2026-11-29T10:00:00Z') });
  await broken.goto('./getup-lab.html?scenario=wall');
  await expect(broken.locator('#status')).toContainText('Повторить загрузку', { timeout: 15000 });
  await expect(broken.locator('#retry')).toBeVisible();
  await expect(broken.locator('#play')).toBeDisabled();
  await broken.unroute('**/art/fight/manifest.json');
  await broken.locator('#retry').click();
  await expect(broken.locator('#experiment')).toHaveAttribute('data-ready', 'true', { timeout: 15000 });
  await expect(broken.locator('#scenario')).toHaveValue('wall');
  expect(failures).toEqual([]);
  await broken.close();
});

test('a registry lineup restages both panes: the officer hero falls back to the neutral preview with an explanation', async ({ page }) => {  const errors = await open(page);
  await openPanel(page);
  await page.locator('#scenario').selectOption('wake');
  await expect(page.locator('#baseline')).toHaveAttribute('data-scenario', 'wake');
  // The Officer answers the wake block since #599, but he still owns no jab:
  // the script restages with the first missing capability named (#515).
  await page.locator('#lineup-p1').selectOption('officer');
  await expect(page.locator('#scenario')).toHaveValue('preview');
  await expect(page.locator('#lineup-note')).toBeVisible();
  await expect(page.locator('#lineup-note')).toContainText('УЧАСТКОВЫЙ');
  await expect(page.locator('#lineup-note')).toContainText('джеб');
  for (const pane of ['#baseline', '#experiment']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p1', 'officer');
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p2', 'worker');
  }
  await expect(page.locator('[data-player-name]').first()).toHaveText('УЧАСТКОВЫЙ');
  await expect(page.locator('[data-worker-name]').first()).toHaveText('РАБОЧИЙ');

  // The preview really draws the seated officer in both panes.
  await page.clock.runFor(40);
  const [officerBase] = await page.evaluate(() => (window as unknown as { getupLab: { capture(): [string, string] } }).getupLab.capture());
  await page.locator('#lineup-p1').selectOption('boxer');
  await expect(page.locator('#scenario')).toHaveValue('preview');
  await page.clock.runFor(40);
  const [boxerBase] = await page.evaluate(() => (window as unknown as { getupLab: { capture(): [string, string] } }).getupLab.capture());
  expect(officerBase).not.toBe(boxerBase);

  // The opponent seat resolves on its own occupant: with the Worker back in p2 the script runs, an Officer opponent cannot stage the sweeps.
  await page.locator('#lineup-p2').selectOption('worker');
  await page.locator('#scenario').selectOption('wake');
  await expect(page.locator('#scenario')).toHaveValue('wake');
  await expect(page.locator('#lineup-note')).toBeHidden();
  await page.locator('#lineup-p2').selectOption('officer');
  await expect(page.locator('#scenario')).toHaveValue('preview');
  await expect(page.locator('#lineup-note')).toBeVisible();
  await expect(page.locator('#lineup-note')).toContainText('подсечка');
  await expect(page.locator('#baseline')).toHaveAttribute('data-lineup-p2', 'officer');
  await expect(page.locator('#experiment')).toHaveAttribute('data-lineup-p2', 'officer');
  // Seek and restart run the neutral preview on the selected pair.
  await setRange(page, '#seek', 600);
  await page.clock.runFor(40);
  expect(Number(await attr(page, 'experiment', 'time'))).toBeGreaterThan(0);
  await page.locator('#restart').click();
  await page.clock.runFor(300);
  expect(Number(await attr(page, 'experiment', 'time'))).toBeGreaterThan(0);
  expect(Number(await attr(page, 'experiment', 'time'))).toBeLessThan(.35);
  expect(await attr(page, 'experiment', 'hits')).toBe('0');
  expect(errors).toEqual([]);
});

test('the ai preset refuses an opponent that cannot run the Worker brain: the officer pair falls back to the preview (#551)', async ({ page }) => {
  const errors = await open(page);
  await openPanel(page);
  await page.locator('#scenario').selectOption('ai');
  await expect(page.locator('#baseline')).toHaveAttribute('data-scenario', 'ai');
  // The default Boxer–Worker preset really knocks down: the provoked sweep lands in both panes.
  await setRange(page, '#seek', 1000);
  expect(await attr(page, 'experiment', 'hits')).toBe('1');
  expect(await attr(page, 'baseline', 'hits')).toBe('1');
  expect(Number(await attr(page, 'experiment', 'player-hp'))).toBeLessThan(200);
  // The Officer owns neither the sweep nor the Worker brain: the preset resolves to the neutral preview.
  await page.locator('#lineup-p2').selectOption('officer');
  await expect(page.locator('#scenario')).toHaveValue('preview');
  await expect(page.locator('#lineup-note')).toBeVisible();
  await expect(page.locator('#lineup-note')).toContainText('УЧАСТКОВЫЙ');
  await expect(page.locator('#lineup-note')).toContainText('подсечка');
  for (const pane of ['#baseline', '#experiment']) {
    await expect(page.locator(pane)).toHaveAttribute('data-scenario', 'preview');
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p1', 'boxer');
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p2', 'officer');
  }
  expect(await attr(page, 'experiment', 'hits')).toBe('0');
  expect(await attr(page, 'experiment', 'player-hp')).toBe('200');
  // Seek and restart keep the neutral preview on the selected pair: no scripted pressure returns.
  await setRange(page, '#seek', 600);
  await page.clock.runFor(40);
  await expect(page.locator('#experiment')).toHaveAttribute('data-scenario', 'preview');
  expect(Number(await attr(page, 'experiment', 'time'))).toBeGreaterThan(0);
  await page.locator('#restart').click();
  await page.clock.runFor(300);
  expect(Number(await attr(page, 'experiment', 'time'))).toBeGreaterThan(0);
  expect(Number(await attr(page, 'experiment', 'time'))).toBeLessThan(.35);
  expect(await attr(page, 'experiment', 'hits')).toBe('0');
  expect(await attr(page, 'experiment', 'player-hp')).toBe('200');
  // The Worker back in p2 stages the authored AI script again.
  await page.locator('#lineup-p2').selectOption('worker');
  await page.locator('#scenario').selectOption('ai');
  await expect(page.locator('#scenario')).toHaveValue('ai');
  await expect(page.locator('#lineup-note')).toBeHidden();
  await setRange(page, '#seek', 1000);
  expect(await attr(page, 'experiment', 'hits')).toBe('1');
  expect(errors).toEqual([]);
});
