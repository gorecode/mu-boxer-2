import { expect, test, type Locator, type Page } from '@playwright/test';

async function waitLoaded(page: Page): Promise<void> {
  await expect(page.locator('#viewer-canvas')).toHaveAttribute('data-loaded', 'true', { timeout: 20000 });
}
/** На узкой раскладке второстепенные настройки свёрнуты; открывает их при необходимости. */
async function openSettings(page: Page): Promise<void> {
  const details = page.locator('#viewer-settings');
  if (!await details.evaluate(el => (el as HTMLDetailsElement).open)) await details.locator('summary').click();
  await expect(details).toHaveAttribute('open', '');
}
const step = async (page: Page) => Number(await page.locator('#viewer-canvas').getAttribute('data-step'));
const shot = (page: Page) => page.locator('#viewer-canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());

test('the corner can pose covers the entire canvas through zoom, reflection and fit without advancing', async ({ page }) => {
  await page.goto('./animations.html?char=bandit&id=banditNineCan&out=whiff&side=1&zoom=1&t=0.36');
  await waitLoaded(page);
  await openSettings(page);
  const canvas = page.locator('#viewer-canvas');
  const time = await step(page);
  await expect(canvas).toHaveAttribute('data-scene', 'bandit:banditNineCan:whiff');
  const initial = await shot(page);
  for (const zoom of ['1.5', '2', '3']) {
    await page.locator('#viewer-zoom').selectOption(zoom);
    for (const side of ['1', '-1']) {
      await expect(canvas).toHaveAttribute('data-side', side);
      await expect(canvas).toHaveAttribute('data-zoom', zoom);
      const holes = await canvas.evaluate((el: HTMLCanvasElement) => {
        const ctx = el.getContext('2d')!;
        const pixels = ctx.getImageData(0, 0, el.width, el.height).data;
        let empty = 0;
        for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! < 128) empty++;
        return empty;
      });
      expect(holes).toBe(0);
      await page.locator('#viewer-side').click();
    }
  }
  await page.locator('#viewer-fit').click();
  expect(await step(page)).toBe(time);
  expect(await shot(page) === initial).toBe(true);
});

test('a live hit at 1× shakes the marked floor with the fighters and leaves the corners painted', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install({ time: new Date('2026-12-29T04:00:00Z') });
  await page.goto('./animations.html?char=boxer&id=heavy-left&out=hit&zoom=1&t=0.01');
  await waitLoaded(page);
  await page.clock.pauseAt(new Date('2026-12-29T05:00:00Z'));
  const frame = page.locator('#viewer-canvas');
  const hp = Number(await frame.getAttribute('data-target-hp'));
  await frame.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext('2d')!, arc = ctx.arc.bind(ctx);
    ctx.arc = (x, y, ...args) => {
      el.dataset.floorY = String(y);
      arc(x, y, ...args);
    };
  });
  await page.locator('#viewer-play').click();
  let shifted = false;
  for (let i = 0; i < 40; i++) {
    await page.clock.runFor(16);
    const { covered, floor, health } = await frame.evaluate((el: HTMLCanvasElement) => {
      const ctx = el.getContext('2d')!;
      const covered = [0, el.width - 1].every(x => [0, el.height - 1].every(y => ctx.getImageData(x, y, 1, 1).data[3]! >= 128));
      return { covered, floor: Number(el.dataset.floorY), health: Number(el.dataset.targetHp) };
    });
    expect(covered).toBe(true);
    if (health < hp && Math.abs(floor - 820) > .1) shifted = true;
  }
  expect(shifted).toBe(true);
});

test('switching sides keeps the door sign stationary while the actor and floor anchor exchange ends', async ({ page }) => {
  await page.goto('./animations.html?char=grandma&id=grandmaTicket&out=hit&t=0.45&zoom=1');
  await waitLoaded(page);
  await openSettings(page);
  const frame = page.locator('#viewer-canvas');
  const read = () => frame.evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext('2d')!;
    const plaque = ctx.getImageData(1358, 197, 149, 56).data;
    const glow = ctx.getImageData(1240, 94, 105, 82).data;
    const cyan = (x: number) => {
      const [r, , b] = ctx.getImageData(x, 812, 1, 1).data;
      return b! - r! > 40;
    };
    const red = (pixels: Uint8ClampedArray) => Array.from(pixels.filter((_, i) => i % 4 === 0));
    return { sign: red(plaque), lamp: red(glow), anchors: [cyan(600), cyan(1000)] };
  });
  const original = await read(), time = await step(page);
  expect(original.anchors).toEqual([true, false]);
  expect(Math.max(...original.sign) - Math.min(...original.sign)).toBeGreaterThan(100);
  for (const side of [-1, 1]) {
    await page.locator('#viewer-side').click();
    await expect(frame).toHaveAttribute('data-side', String(side));
    const current = await read();
    expect(await step(page)).toBe(time);
    expect(current.anchors).toEqual(side === -1 ? [false, true] : original.anchors);
    for (const zone of ['sign', 'lamp'] as const) {
      const delta = current[zone].reduce((total, v, i) => total + Math.abs(v - original[zone][i]!), 0);
      expect(delta / original[zone].length, zone).toBeLessThan(1);
    }
  }
});

test('the red can keeps a right-hand stem on all three printed cels in both viewer directions', async ({ page }) => {
  await page.goto('./animations.html?char=bandit&id=banditNineCan&out=whiff&zoom=1&t=0.08');
  await waitLoaded(page);
  await openSettings(page);
  const frame = page.locator('#viewer-canvas');
  for (const [cel, cx, cy, tilt] of [[0, 296, 400, .015], [1, 302, 348, .19], [2, 213, 501, .35]] as const) {
    if (cel > 0) await page.locator('#viewer-forward').click();
    await expect(frame).toHaveAttribute('data-sprite', `banditNineCan-${cel}`);
    for (const side of [1, -1]) {
      await expect(frame).toHaveAttribute('data-side', String(side));
      // Read the short downward stroke below the loop, perpendicular to the tilted can.
      const bias = await frame.evaluate((c: HTMLCanvasElement, { cx, cy, tilt, side }) => {
        const ctx = c.getContext('2d')!;
        const angle = side * tilt, x = side === 1 ? cx : c.width - cx;
        let score = 0;
        for (let i = -9; i <= 9; i++) for (let j = 3; j <= 6; j++) {
          const [red, green, blue] = ctx.getImageData(x + i * Math.cos(angle) - j * Math.sin(angle),
            cy + j * Math.cos(angle) + i * Math.sin(angle), 1, 1).data;
          if (blue! > 118 && green! > 122 && red! - blue! < 58) score += Math.sign(i);
        }
        return score;
      }, { cx, cy, tilt, side });
      expect(bias, `cel ${cel}, side ${side}`).toBeGreaterThan(4);
      await page.locator('#viewer-side').click();
    }
  }
  await page.locator('#viewer-forward').click();
  await expect(frame).toHaveAttribute('data-sprite', 'banditNineCan-3');
});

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

test('the static playback note, reference intro and service footer stay off the viewer', async ({ page }) => {
  await page.goto('./animations.html');
  await waitLoaded(page);
  await expect(page.locator('footer')).toHaveCount(0);
  await expect(page.locator('#viewer-load')).toHaveText('');
  await expect(page.locator('#viewer-load')).toBeHidden();
  await expect(page.locator('#viewer-note')).toContainText('Исход: Попадание');
  await expect(page.locator('#viewer-note')).not.toContainText('фиксированного начального состояния');
  await expect(page.locator('#viewer-reference .viewer-reference-body > .viewer-note')).toHaveCount(0);
  await expect(page.locator('#viewer-char')).toBeVisible();
  await expect(page.locator('#viewer-play')).toBeVisible();
  await page.locator('#viewer-reference summary').click();
  await expect(page.locator('#viewer-references [data-character="boxer"] .move-card')).toHaveCount(18);
  await expect(page.locator('#viewer-references [data-character="worker"] .move-card')).toHaveCount(8);
});

test('every registered fighter is listed in the character selector (#514)', async ({ page }) => {
  await page.goto('./animations.html');
  await waitLoaded(page);
  const options = await page.locator('#viewer-char option').evaluateAll(options =>
    options.map(option => ({ value: (option as HTMLOptionElement).value, label: (option as HTMLOptionElement).textContent ?? '' })));
  expect(options.map(option => option.value)).toEqual(['boxer', 'worker', 'officer', 'story-dummy', 'animator', 'slider', 'grandma', 'bandit', 'angelika']);
  for (const option of options) expect(option.label.trim()).not.toBe('');
});

test('scrub, mark stepping, speed, loop and restart control the timeline', async ({ page }) => {
  await page.goto('./animations.html');
  await waitLoaded(page);
  const frame = page.locator('#viewer-canvas');
  await openSettings(page);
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
  // The staged move begins during its first step, so the first mark boundary sits at step 1.
  expect(await step(page)).toBe(1);
  await page.locator('#viewer-speed').selectOption('0.25');
  await page.locator('#viewer-restart').click();
  expect(await step(page)).toBeLessThan(20);
  await expect(frame).toHaveAttribute('data-playing', 'true');
  const total = Number(await frame.getAttribute('data-total'));
  await page.locator('#viewer-range').fill(String(total));
  await expect(frame).toHaveAttribute('data-playing', 'false');
  await page.locator('#viewer-play').click();
  await expect(frame).toHaveAttribute('data-playing', 'true');
  expect(await step(page)).toBeLessThan(20);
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
  await page.goto('./animations.html?char=ghost&id=nope&side=5');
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
  await openSettings(page);
  await page.getByRole('checkbox', { name: 'ХИТБОКСЫ' }).check();
  const withBoxes = await shot(page);
  expect(withBoxes).not.toBe(clean);
  await page.getByRole('checkbox', { name: 'ХИТБОКСЫ' }).uncheck();
  await page.getByRole('checkbox', { name: 'ПОЛ И ЯКОРЬ' }).uncheck();
  expect(await shot(page)).not.toBe(withBoxes);
});

test('the registered walk-and-shot fighter previews live idle art through the selector and a direct URL (#514)', async ({ page }) => {
  const frame = page.locator('#viewer-canvas');
  await page.goto('./animations.html?char=officer&id=idle');
  await waitLoaded(page);
  await expect(frame).toHaveAttribute('data-scene', 'officer:idle');
  await expect(frame).toHaveAttribute('data-sprite', /officer-\d/);
  await expect(page.locator('#viewer-outcome-box')).toBeHidden();
  await page.locator('#viewer-range').fill('0');
  const firstCel = await frame.getAttribute('data-sprite');
  await page.locator('#viewer-range').fill(String(Number(await frame.getAttribute('data-total')) - 1));
  const breathing = await frame.getAttribute('data-sprite');
  expect(breathing, 'the two-cel idle clip changes its drawing over the cycle').toMatch(/officer-\d/);
  const idleShot = await shot(page);
  expect(idleShot.length).toBeGreaterThan(2000);
  // Canvas actually paints the officer: his silhouette differs from a blank arena frame.
  const painted = await page.locator('#viewer-canvas').evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, 1600, 900).data.some(channel => channel !== 0));
  expect(painted).toBe(true);
  expect(firstCel).not.toBe(breathing);

  await page.goto('./animations.html');
  await waitLoaded(page);
  await page.locator('#viewer-char').selectOption('officer');
  // A fresh character selection lands on the catalog's first scene, which is the
  // granted shot now (#521); the idle art keeps its own direct scene above.
  await expect(frame).toHaveAttribute('data-scene', 'officer:shot:hit');
  await expect(page.locator('#viewer-char')).toHaveValue('officer');

  await page.goto('./animations.html?char=officer&id=walkFwd');
  await waitLoaded(page);
  await expect(frame).toHaveAttribute('data-scene', 'officer:walkFwd');
  // The scrub pauses by design; start from the clean mark and resume.
  await page.locator('#viewer-range').fill('0');
  await expect(frame).toHaveAttribute('data-sprite', /officer-\d/);
  const startRoot = Number(await frame.getAttribute('data-root-x'));
  await page.locator('#viewer-play').click();
  await expect(frame).toHaveAttribute('data-playing', 'true');
  await page.waitForTimeout(700);
  // The scene loops after 1.2 s, so the measurement starts from the clean mark.
  expect(Number(await frame.getAttribute('data-root-x'))).toBeGreaterThan(startRoot);
  expect(await frame.getAttribute('data-sprite')).toMatch(/officer-[2-7]/);

  await page.goto('./animations.html?char=officer&id=walkBack');
  await waitLoaded(page);
  await expect(frame).toHaveAttribute('data-scene', 'officer:walkBack');
  await expect(frame).toHaveAttribute('data-sprite', /officer-\d/);
});

test('a missing move of a registered fighter resolves to that fighter, not another one', async ({ page }) => {
  const frame = page.locator('#viewer-canvas');
  await page.goto('./animations.html?char=officer&id=jab&out=block');
  await waitLoaded(page);
  // The missing jab falls back to the fighter's first scene, which is his
  // granted shot with the requested supported outcome (#521).
  await expect(frame).toHaveAttribute('data-scene', 'officer:shot:block');
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
  await expect(frame).toHaveAttribute('data-sprite', /officer-\d/);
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

test('a state visit keeps the selected outcome for the next attack (#553)', async ({ page }) => {
  const frame = page.locator('#viewer-canvas');
  await page.goto('./animations.html?char=boxer&id=jab&out=whiff');
  await waitLoaded(page);
  await expect(frame).toHaveAttribute('data-scene', 'boxer:jab:whiff');

  await page.locator('#viewer-scene').selectOption('idle');
  await expect(frame).toHaveAttribute('data-scene', 'boxer:idle');
  await expect(page.locator('#viewer-outcome-box')).toBeHidden();
  const idleUrl = new URL(page.url());
  expect(idleUrl.searchParams.get('out'), 'the Idle address keeps the valid outcome').toBe('whiff');
  expect(page.url(), 'the Idle address never serializes undefined').not.toContain('undefined');

  await page.locator('#viewer-scene').selectOption('jab');
  await expect(frame).toHaveAttribute('data-scene', 'boxer:jab:whiff');
  await expect(page.locator('#viewer-outcome-box')).toBeVisible();
  await expect(page.locator('#viewer-outcome')).toHaveValue('whiff');
  expect(new URL(page.url()).searchParams.get('out')).toBe('whiff');

  // An absent or unsupported outcome still opens a valid attack preview.
  await page.goto('./animations.html?char=boxer&id=jab&out=sideways');
  await waitLoaded(page);
  await expect(frame).toHaveAttribute('data-scene', 'boxer:jab:hit');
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
  await openSettings(page);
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
  let releaseManifest!: () => void;
  const heldManifest = new Promise<void>(resolve => { releaseManifest = resolve; });
  const manifestUrl = '**/art/fight/manifest.json';
  await page.route(manifestUrl, async route => {
    await heldManifest;
    await route.fulfill({ path: 'public/art/fight/manifest.json' });
  });
  const requested = page.waitForRequest(manifestUrl);
  try {
    await page.goto('./animations.html');
    await requested;
    await page.locator('#viewer-char').selectOption('worker');
    await page.locator('#viewer-scene').selectOption('thrust');
  } finally {
    releaseManifest();
  }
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

test('reference sections follow the registry: canvas cards, threat cards and per-fighter sections', async ({ page }) => {
  await page.goto('./animations.html');
  await waitLoaded(page);
  const boxerCards = page.locator('#viewer-references [data-character="boxer"] .move-card');
  const workerCards = page.locator('#viewer-references [data-character="worker"] .move-card');
  await expect(boxerCards).toHaveCount(18);
  await expect(workerCards).toHaveCount(8);
  await page.locator('#viewer-reference summary').click();
  await boxerCards.first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
  const painted = await boxerCards.first().locator('canvas').evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, 480, 270).data.some(channel => channel !== 0));
  expect(painted).toBe(true);
  const officerSection = page.locator('#viewer-references [data-character="officer"]');
  await expect(officerSection.locator('.move-card')).toHaveCount(16);
  await expect(officerSection.locator('.move-card').filter({ hasText: 'Прямой из приседа' })).toHaveCount(1);
  await expect(officerSection.locator('.move-card').filter({ hasText: /^Прямой передней ногой/ })).toHaveCount(1);
  await expect(officerSection.locator('.move-card').filter({ hasText: 'Прямой рукой из приседа' })).toHaveCount(1);
  await expect(officerSection.locator('.move-card').filter({ hasText: 'Прямой задней ногой' })).toHaveCount(1);
  await expect(officerSection.locator('.move-card').filter({ hasText: 'Апперкот дубинкой стоя' })).toHaveCount(1);
  await expect(officerSection.locator('.move-card').filter({ hasText: 'Пройдёмте (выпад дубинкой)' })).toHaveCount(1);
  await expect(officerSection.locator('.move-card').filter({ hasText: 'Дело закрыто (папка)' })).toHaveCount(1);

  await expect(officerSection.locator('.move-card').first()).toContainText('Выстрел');
  await expect(officerSection.locator('.move-card').last()).toContainText('Двойка лёгких');
  await expect(officerSection.locator('.viewer-empty')).toHaveCount(0);
});

test('the Officer double plays from the picker as two landed contacts on the timeline (#666)', async ({ page }) => {
  await page.goto('./animations.html');
  await waitLoaded(page);
  const frame = page.locator('#viewer-canvas');
  await openSettings(page);
  await page.locator('#viewer-char').selectOption('officer');
  await expect(page.locator('#viewer-scene option[value="light-double"]')).toHaveCount(1);
  await page.locator('#viewer-scene').selectOption('light-double');
  await expect(frame).toHaveAttribute('data-scene', 'officer:light-double:hit');
  await expect(page.locator('#viewer-marks .mark-strike')).toHaveCount(2);
  const total = await frame.getAttribute('data-total');
  // The landed left is one contact for 9 HP, the chained right the second for 10.
  await page.locator('#viewer-range').fill('40');
  await expect(frame).toHaveAttribute('data-target-hp', '181');
  expect(Number(await frame.getAttribute('data-root-x'))).toBeGreaterThan(20);
  await page.locator('#viewer-range').fill('12');
  await expect(frame).toHaveAttribute('data-target-hp', '191');
  await page.locator('#viewer-range').fill('0');
  await expect(frame).toHaveAttribute('data-target-hp', '200');
  // Restart reproduces the same timeline and reached position.
  await page.locator('#viewer-restart').click();
  await expect(frame).toHaveAttribute('data-playing', 'true');
  await page.locator('#viewer-range').fill('40');
  await expect(frame).toHaveAttribute('data-target-hp', '181');
  await expect(frame).toHaveAttribute('data-total', total!);
  await expect(page.locator('#viewer-marks .mark-strike')).toHaveCount(2);
  // Both standalone lights stay single attacks.
  for (const [id, hp] of [['lightLeft', '191'], ['lightRight', '190']] as const) {
    await page.goto(`./animations.html?char=officer&id=${id}&out=hit`);
    await waitLoaded(page);
    const single = Number(await frame.getAttribute('data-total'));
    await page.locator('#viewer-range').fill(String(single));
    await expect(frame).toHaveAttribute('data-target-hp', hp);
    await expect(page.locator('#viewer-marks .mark-strike')).toHaveCount(1);
  }
});

test('the Officer double note follows the selected outcome (#673)', async ({ page }) => {
  const frame = page.locator('#viewer-canvas');
  const note = page.locator('#viewer-note');
  const marks = page.locator('#viewer-marks .mark-strike');
  const phrases = { hit: 'без паузы', block: 'из буфера', whiff: 'правая не начинается' } as const;
  // Each deep link reopens its own outcome: the note names that playback and the
  // timeline carries its signature (two landed contacts, two guarded contacts,
  // or only the opening swing).
  for (const [outcome, phrase] of Object.entries(phrases)) {
    await page.goto(`./animations.html?char=officer&id=light-double&out=${outcome}`);
    await waitLoaded(page);
    await expect(frame).toHaveAttribute('data-scene', `officer:light-double:${outcome}`);
    await expect(note).toContainText(phrase);
    await expect(marks).toHaveCount(outcome === 'whiff' ? 1 : 2);
    const total = Number(await frame.getAttribute('data-total'));
    await page.locator('#viewer-range').fill(String(total));
    await expect(frame).toHaveAttribute('data-target-hp', outcome === 'hit' ? '181' : '200');
    if (outcome === 'block') {
      expect(Number(await frame.getAttribute('data-target-guard'))).toBeLessThan(100);
    } else {
      expect(Number(await frame.getAttribute('data-target-guard'))).toBe(100);
    }
  }

  // Switching outcomes through the picker updates the note the same way.
  await page.goto('./animations.html?char=officer&id=light-double&out=hit');
  await waitLoaded(page);
  await expect(note).toContainText(phrases.hit);
  await page.locator('#viewer-outcome').selectOption('block');
  await expect(frame).toHaveAttribute('data-scene', 'officer:light-double:block');
  await expect(note).toContainText(phrases.block);
  await page.locator('#viewer-outcome').selectOption('whiff');
  await expect(frame).toHaveAttribute('data-scene', 'officer:light-double:whiff');
  await expect(note).toContainText(phrases.whiff);

  // Restart preserves the selected outcome and its note.
  await page.locator('#viewer-restart').click();
  await expect(frame).toHaveAttribute('data-playing', 'true');
  await expect(frame).toHaveAttribute('data-scene', 'officer:light-double:whiff');
  await expect(note).toContainText(phrases.whiff);
  await expect(marks).toHaveCount(1);

  // Seek stays on the same validated whiff: the note and the miss result agree.
  const total = Number(await frame.getAttribute('data-total'));
  await page.locator('#viewer-range').fill(String(Math.floor(total / 2)));
  await expect(frame).toHaveAttribute('data-scene', 'officer:light-double:whiff');
  await expect(note).toContainText(phrases.whiff);
  await page.locator('#viewer-range').fill(String(total));
  await expect(frame).toHaveAttribute('data-target-hp', '200');
  await expect(page.locator('#viewer-outcome')).toHaveValue('whiff');

  // Idle has no outcome of its own. Coming back restores the whiff on the double
  // and on the neighboring single punch, which can show the same choice.
  await page.locator('#viewer-scene').selectOption('idle');
  await expect(frame).toHaveAttribute('data-scene', 'officer:idle');
  await expect(page.locator('#viewer-outcome-box')).toBeHidden();
  await page.locator('#viewer-scene').selectOption('lightLeft');
  await expect(frame).toHaveAttribute('data-scene', 'officer:lightLeft:whiff');
  await expect(page.locator('#viewer-marks .mark-strike')).toHaveCount(1);
  await expect(note).not.toContainText(phrases.whiff);
  await page.locator('#viewer-scene').selectOption('light-double');
  await expect(frame).toHaveAttribute('data-scene', 'officer:light-double:whiff');
  await expect(note).toContainText(phrases.whiff);
  await expect(page.locator('#viewer-outcome')).toHaveValue('whiff');
});

test('workspace keeps frame, transport, seek and selection inside the viewport', async ({ page }) => {
  const frame = page.locator('#viewer-canvas');
  const workspace = ['viewer-canvas', 'viewer-play', 'viewer-back', 'viewer-range', 'viewer-status', 'viewer-char', 'viewer-scene'];
  const boxes = () => page.evaluate(ids => {
    const { clientWidth, clientHeight } = document.documentElement;
    return ids.map(id => {
      const box = document.getElementById(id)!.getBoundingClientRect();
      return { id, top: box.top, bottom: box.bottom, left: box.left, right: box.right, width: box.width, height: box.height };
    }).map(box => ({ ...box, inside: box.top >= 0 && box.left >= 0 && box.right <= clientWidth && box.bottom <= clientHeight + 2, empty: box.width < 40 || box.height < 12 }));
  }, workspace);
  for (const [width, height] of [[1366, 768], [390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('./animations.html?char=boxer&id=jab&out=hit&t=0.12');
    await waitLoaded(page);
    const measured = await boxes();
    for (const entry of measured) {
      expect(entry.empty, `${entry.id} collapsed at ${width}x${height}`).toBe(false);
      expect(entry.inside, `${entry.id} outside ${width}x${height}: ${JSON.stringify(entry)}`).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    await expect(frame).toHaveAttribute('data-loaded', 'true');
  }
});

test('dense timeline labels never overlap and the moment detail stays readable', async ({ page }) => {
  for (const [width, height, minLabels] of [[1280, 720, 2], [390, 844, 0]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('./animations.html?char=boxer&id=ram&out=hit&t=0.25');
    await waitLoaded(page);
    const visible = await page.locator('#viewer-marks .mark-cel').evaluateAll(els => els
      .filter(el => !el.classList.contains('mark-crowded') && el.textContent)
      .map(el => ({ left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right, clipped: el.scrollWidth > el.clientWidth + 1, text: el.textContent })));
    expect(visible.length, `${width}x${height}: kept ${visible.length} labels`).toBeGreaterThanOrEqual(minLabels);
    for (const label of visible) {
      expect(label.clipped, `«${label.text}» is cut mid-word instead of hiding`).toBe(false);
    }
    for (let index = 1; index < visible.length; index++) {
      expect(visible[index].left, `«${visible[index].text}» overlaps «${visible[index - 1].text}»`)
        .toBeGreaterThanOrEqual(visible[index - 1].right - .5);
    }
    await expect(page.locator('#viewer-status')).toContainText('· ');
    await expect(page.locator('#viewer-status')).toContainText(/Контакт|Выдержка|Замах|Возврат/);
  }
});

test('resize keeps the moment, selection and paused state', async ({ page }) => {
  await page.goto('./animations.html?char=worker&id=spin&out=block&side=-1&speed=0.5&zoom=2&t=0.9');
  await waitLoaded(page);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-step', '108');
  await expect(frame).toHaveAttribute('data-playing', 'false');
  for (const size of [{ width: 1000, height: 700 }, { width: 390, height: 844 }, { width: 1366, height: 768 }] as const) {
    await page.setViewportSize(size);
    await page.waitForTimeout(250);
    await expect(frame).toHaveAttribute('data-scene', 'worker:spin:block');
    await expect(frame).toHaveAttribute('data-step', '108');
    await expect(frame).toHaveAttribute('data-zoom', '2');
    await expect(frame).toHaveAttribute('data-side', '-1');
    await expect(frame).toHaveAttribute('data-playing', 'false');
    await expect(page.locator('#viewer-speed')).toHaveValue('0.5');
    await expect(frame).toBeInViewport();
  }
});

test('zoom offers a clear way back to the full frame, on desktop and behind mobile settings', async ({ page }) => {
  const frame = page.locator('#viewer-canvas');
  const fit = page.locator('#viewer-fit');
  await page.goto('./animations.html?zoom=1');
  await waitLoaded(page);
  await openSettings(page);
  await expect(fit).toBeHidden();
  await page.locator('#viewer-zoom').selectOption('3');
  await expect(frame).toHaveAttribute('data-zoom', '3');
  await expect(fit).toBeVisible();
  await fit.click();
  await expect(frame).toHaveAttribute('data-zoom', '1');
  await expect(fit).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(frame).toHaveAttribute('data-zoom', '1');
  await openSettings(page);
  await page.locator('#viewer-zoom').selectOption('2');
  await expect(frame).toHaveAttribute('data-zoom', '2');
  await fit.click();
  await expect(frame).toHaveAttribute('data-zoom', '1');
});

/** Samples the whole scene at even steps; the selector must leave the displayed target untouched on every sample. */
async function scanTarget(page: Page, frame: Locator): Promise<{ minHp: number; hp: number; maxHp: number; minGuard: number }> {
  const total = Number(await frame.getAttribute('data-total'));
  const samples = [...new Set([0, total, ...Array.from({ length: 23 }, (_, index) => Math.round(total * (index + 1) / 24))])];
  const scan = { minHp: Infinity, hp: Infinity, maxHp: 0, minGuard: Infinity };
  for (const step of samples) {
    await page.locator('#viewer-range').fill(String(step));
    scan.hp = Number(await frame.getAttribute('data-target-hp'));
    scan.maxHp = Number(await frame.getAttribute('data-target-max-hp'));
    scan.minHp = Math.min(scan.minHp, scan.hp);
    scan.minGuard = Math.min(scan.minGuard, Number(await frame.getAttribute('data-target-guard')));
  }
  return scan;
}

test('offered whiffs of the spin and dirt flick miss through the whole scene, while hit and block still land (#554)', async ({ page }) => {
  // The whole-worker scan seeks the viewer 175 times; historical CI runs take 16-19 s,
  // so allow headroom over the 30 s default under parallel shard load.
  test.setTimeout(60_000);
  const frame = page.locator('#viewer-canvas');
  await page.goto('./animations.html?char=worker&id=spin&out=whiff');
  await waitLoaded(page);
  await expect(frame).toHaveAttribute('data-scene', 'worker:spin:whiff');
  const deepLink = await scanTarget(page, frame);
  expect(deepLink.minHp, 'the deep-linked spin whiff never damages').toBe(deepLink.maxHp);
  expect(deepLink.minGuard, 'the deep-linked spin whiff never touches guard').toBe(100);

  await page.goto('./animations.html');
  await waitLoaded(page);
  await page.locator('#viewer-char').selectOption('worker');
  for (const sceneId of ['spin', 'dirtFlick'] as const) {
    await page.locator('#viewer-scene').selectOption(sceneId);
    for (const outcome of ['whiff', 'hit', 'block'] as const) {
      await page.locator('#viewer-outcome').selectOption(outcome);
      const where = `worker:${sceneId}:${outcome}`;
      await expect(frame).toHaveAttribute('data-scene', where);
      const scan = await scanTarget(page, frame);
      if (outcome === 'whiff') {
        expect(scan.minHp, `${where}: the whole lifetime deals no damage`).toBe(scan.maxHp);
        expect(scan.minGuard, `${where}: no block or guard-break contact`).toBe(100);
      } else if (outcome === 'hit') {
        expect(scan.minHp, `${where}: still demonstrates damage`).toBeLessThan(scan.maxHp);
      } else {
        expect(scan.minHp, `${where}: a held block never takes health`).toBe(scan.maxHp);
        expect(scan.minGuard, `${where}: still demonstrates the block`).toBeLessThan(100);
      }
    }
  }
});

test('keyboard pauses, steps and resumes while the frame stays on screen', async ({ page }) => {
  await page.goto('./animations.html?t=0.12');
  await waitLoaded(page);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-playing', 'false');
  const initial = await step(page);
  await page.keyboard.press('ArrowLeft');
  await expect(frame).toHaveAttribute('data-playing', 'false');
  const back = await step(page);
  expect(back).toBeLessThan(initial);
  await page.keyboard.press('ArrowRight');
  expect(await step(page)).toBeGreaterThan(back);
  await page.keyboard.press('Space');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  await expect(frame).toBeInViewport();
  await page.keyboard.press('Space');
  await expect(frame).toHaveAttribute('data-playing', 'false');
  await expect(frame).toBeInViewport();
});

test('mobile reveals secondary settings separately and transport stays with the frame', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./animations.html');
  await waitLoaded(page);
  await expect(page.locator('#viewer-settings')).not.toHaveAttribute('open', '');
  await expect(page.locator('#viewer-sound')).toBeHidden();
  await expect(page.locator('#viewer-play')).toBeInViewport();
  await openSettings(page);
  for (const id of ['viewer-side', 'viewer-zoom', 'viewer-speed', 'viewer-sound']) {
    await expect(page.locator(`#${id}`)).toBeVisible();
  }
  await page.locator('#viewer-settings summary').click();
  await expect(page.locator('#viewer-sound')).toBeHidden();
});
