import { expect, test, type Page } from '@playwright/test';

async function waitLoaded(page: Page): Promise<void> {
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'true', { timeout: 20000 });
}
const step = async (page: Page) => Number(await page.locator('#viewer-canvas').getAttribute('data-step'));
const shot = (page: Page) => page.locator('#viewer-canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());

test('viewer loads, plays by default, pauses and resumes without stale loops', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./animations.html');
  await waitLoaded(page);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'boxer:jab:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  expect(await step(page)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'ПАУЗА' }).click();
  await expect(frame).toHaveAttribute('data-playing', 'false');
  const paused = Number(await frame.getAttribute('data-advanced'));
  await page.waitForTimeout(400);
  expect(Number(await frame.getAttribute('data-advanced'))).toBe(paused);
  await page.getByRole('button', { name: 'ПУСК' }).click();
  await expect(frame).toHaveAttribute('data-playing', 'true');
  await page.waitForTimeout(400);
  expect(Number(await frame.getAttribute('data-advanced'))).toBeGreaterThan(paused + 5);
  expect(errors).toEqual([]);
});

test('scrub, mark stepping, speed, loop and restart control the timeline', async ({ page }) => {
  await page.goto('./animations.html');
  await waitLoaded(page);
  const frame = page.locator('#viewer-canvas');
  await page.locator('#viewer-range').fill('25');
  await expect(frame).toHaveAttribute('data-playing', 'false');
  expect(await step(page)).toBe(25);
  await page.locator('#viewer-back').click();
  const back = await step(page);
  expect(back).toBeLessThan(25);
  await page.locator('#viewer-forward').click();
  expect(await step(page)).toBeGreaterThan(back);
  await page.locator('#viewer-range').fill('0');
  await page.locator('#viewer-forward').click();
  await expect(frame).toHaveAttribute('data-sprite', 'jab-0');
  await page.locator('#viewer-speed').selectOption('0.25');
  await page.locator('#viewer-restart').click();
  expect(await step(page)).toBeLessThanOrEqual(3);
  await expect(frame).toHaveAttribute('data-playing', 'true');
  const total = Number(await frame.getAttribute('data-total'));
  await page.locator('#viewer-range').fill(String(total));
  await expect(frame).toHaveAttribute('data-playing', 'false');
  await page.locator('#viewer-play').click();
  await expect(frame).toHaveAttribute('data-playing', 'true');
  expect(await step(page)).toBeLessThanOrEqual(3);
});

test('hybrid jab, heavy hands and outcome branches render different real frames', async ({ page }) => {
  await page.goto('./animations.html?char=boxer&id=jab&out=hit');
  await waitLoaded(page);
  const frame = page.locator('#viewer-canvas');
  await page.locator('#viewer-range').fill('0');
  await expect(frame).toHaveAttribute('data-sprite', 'boxer-0');
  const idle = await shot(page);
  await page.locator('#viewer-range').fill('7');
  await expect(frame).toHaveAttribute('data-sprite', 'jab-0');
  const hybrid = await shot(page);
  await page.locator('#viewer-range').fill('14');
  await expect(frame).toHaveAttribute('data-sprite', 'boxer-2');
  const contact = await shot(page);
  expect(hybrid).not.toBe(idle);
  expect(contact).not.toBe(idle);
  expect(contact).not.toBe(hybrid);

  await page.goto('./animations.html?char=boxer&id=heavy-left&out=hit');
  await waitLoaded(page);
  await page.locator('#viewer-range').fill('37');
  await expect(frame).toHaveAttribute('data-sprite', 'boxer-12');
  const leftHand = await shot(page);
  await page.goto('./animations.html?char=boxer&id=heavy-right&out=hit');
  await waitLoaded(page);
  await page.locator('#viewer-range').fill('37');
  await expect(frame).toHaveAttribute('data-sprite', 'boxer-13');
  expect(await shot(page)).not.toBe(leftHand);

  await page.goto('./animations.html?char=boxer&id=ram&out=hit');
  await waitLoaded(page);
  await page.locator('#viewer-range').fill('24');
  await expect(frame).toHaveAttribute('data-phase', /Контакт/);
  const ramHit = await shot(page);
  await page.goto('./animations.html?char=boxer&id=ram&out=whiff');
  await waitLoaded(page);
  await page.locator('#viewer-range').fill('24');
  await expect(frame).toHaveAttribute('data-phase', /Контакт/);
  expect(await shot(page)).not.toBe(ramHit);
});

test('deep link restores character, scene, side, speed, zoom and time; invalid values fall back', async ({ page }) => {
  const frame = page.locator('#viewer-canvas');
  await page.goto('./animations.html?char=worker&id=spin&out=block&side=-1&speed=0.5&zoom=2&t=0.9');
  await waitLoaded(page);
  await expect(frame).toHaveAttribute('data-scene', 'worker:spin:block');
  await expect(frame).toHaveAttribute('data-side', '-1');
  await expect(frame).toHaveAttribute('data-zoom', '2');
  await expect(frame).toHaveAttribute('data-playing', 'false');
  expect(await step(page)).toBe(108);
  await expect(page.locator('#viewer-speed')).toHaveValue('0.5');
  await expect(page.locator('#viewer-zoom')).toHaveValue('2');
  await page.goto('./animations.html?char=bandit&id=nope&side=5');
  await waitLoaded(page);
  await expect(frame).toHaveAttribute('data-scene', 'boxer:jab:hit');
  await expect(frame).toHaveAttribute('data-side', '1');
});

test('overlays draw hitboxes and the anchor marker, toggles change the picture', async ({ page }) => {
  await page.goto('./animations.html?char=boxer&id=jab&out=hit&t=0.12');
  await waitLoaded(page);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-playing', 'false');
  const clean = await shot(page);
  await page.getByRole('checkbox', { name: 'ХИТБОКСЫ' }).check();
  const withBoxes = await shot(page);
  expect(withBoxes).not.toBe(clean);
  await page.getByRole('checkbox', { name: 'ХИТБОКСЫ' }).uncheck();
  await page.getByRole('checkbox', { name: 'ПОЛ И ЯКОРЬ' }).uncheck();
  expect(await shot(page)).not.toBe(withBoxes);
});

test('character and scene switches rebuild playback; outcome select follows attack scenes', async ({ page }) => {
  await page.goto('./animations.html');
  await waitLoaded(page);
  const frame = page.locator('#viewer-canvas');
  await page.locator('#viewer-range').fill('30');
  await page.locator('#viewer-char').selectOption('worker');
  await expect(frame).toHaveAttribute('data-scene', 'worker:poke:hit');
  expect(await step(page)).toBeLessThanOrEqual(1);
  await page.locator('#viewer-scene').selectOption('idle');
  await expect(frame).toHaveAttribute('data-scene', 'worker:idle');
  await expect(page.locator('#viewer-outcome-box')).toBeHidden();
  await page.locator('#viewer-scene').selectOption('sweep');
  await expect(frame).toHaveAttribute('data-scene', 'worker:sweep:hit');
  await expect(page.locator('#viewer-outcome-box')).toBeVisible();
  await page.locator('#viewer-outcome').selectOption('whiff');
  await expect(frame).toHaveAttribute('data-scene', 'worker:sweep:whiff');
  await page.locator('#viewer-char').selectOption('boxer');
  await expect(frame).toHaveAttribute('data-scene', 'boxer:jab:whiff');
});

test('KO state replays the real ending stages with callout and fade', async ({ page }) => {
  await page.goto('./animations.html?char=worker&id=ko');
  await waitLoaded(page);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'worker:ko');
  await page.locator('#viewer-range').fill('60');
  await expect(frame).toHaveAttribute('data-phase', 'Падение');
  await expect(page.locator('#viewer-callout')).toBeHidden();
  await page.locator('#viewer-range').fill('140');
  await expect(frame).toHaveAttribute('data-phase', 'K.O.');
  await expect(page.locator('#viewer-callout')).toBeVisible();
  await page.locator('#viewer-range').fill('230');
  await expect(frame).toHaveAttribute('data-phase', 'Затемнение');
});

test('sound stays off until pressed and creates no audio context', async ({ page }) => {
  await page.addInitScript(() => {
    let count = 0;
    const Original = window.AudioContext;
    class Counting extends Original {
      constructor(...args: ConstructorParameters<typeof AudioContext>) {
        super(...args);
        (window as unknown as { __audioCount: number }).__audioCount = ++count;
      }
    }
    window.AudioContext = Counting as typeof AudioContext;
  });
  await page.goto('./animations.html');
  await waitLoaded(page);
  await page.waitForTimeout(600);
  await expect(page.locator('#viewer-sound')).toHaveText('ЗВУК ВЫКЛ');
  expect(await page.evaluate(() => (window as unknown as { __audioCount?: number }).__audioCount)).toBeUndefined();
  await page.locator('#viewer-sound').click();
  await expect(page.locator('#viewer-sound')).toHaveText('ЗВУК ВКЛ');
  await expect(page.locator('#viewer-sound')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => (window as unknown as { __audioCount?: number }).__audioCount)).toBe(1);
});

test('hidden tab pauses the viewer', async ({ page }) => {
  await page.goto('./animations.html');
  await waitLoaded(page);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(frame).toHaveAttribute('data-playing', 'false');
});

test('scene switched before assets finish loading is the one shown after load', async ({ page }) => {
  await page.route('**/manifest.json', async route => {
    await new Promise(resolve => setTimeout(resolve, 2500));
    await route.fulfill({ path: 'public/art/fight/manifest.json' });
  });
  await page.goto('./animations.html');
  await page.locator('#viewer-char').selectOption('worker');
  await page.locator('#viewer-scene').selectOption('thrust');
  await page.waitForTimeout(200);
  await page.unroute('**/manifest.json');
  await waitLoaded(page);
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-scene', 'worker:thrust:hit');
});

test('asset failure explains the error and retry recovers', async ({ page }) => {
  await page.route('**/manifest.json', route => route.fulfill({ status: 503, body: 'no' }));
  await page.goto('./animations.html');
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'error', { timeout: 20000 });
  await expect(page.locator('#viewer-retry')).toBeVisible();
  await expect(page.locator('#viewer-error-text')).toContainText('список рисунков');
  await page.unroute('**/manifest.json');
  await page.locator('#viewer-retry').click();
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'true', { timeout: 20000 });
  await expect(page.locator('#viewer-error')).toBeHidden();
});

test('reference section loops real previews for every fighter move and lists worker threats', async ({ page }) => {
  await page.goto('./animations.html');
  await waitLoaded(page);
  const cards = page.locator('#viewer-moves .move-card');
  await expect(cards).toHaveCount(18);
  await page.locator('#viewer-reference summary').click();
  await cards.first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
  const painted = await cards.first().locator('canvas').evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, 480, 270).data.some(channel => channel !== 0));
  expect(painted).toBe(true);
  await expect(page.locator('#worker-reference .move-card')).toHaveCount(7);
});
