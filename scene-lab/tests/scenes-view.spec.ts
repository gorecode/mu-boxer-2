import { expect, test } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { compileFilm } from '../src/film.ts';
import { devTools } from '../src/game/dev-tools.ts';

const film = compileFilm(scenes);

test('the DEV catalog opens the single scenes tool and no film page remains', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#dev-tools').click();
  await expect(page.locator('.game-dev-tool')).toHaveCount(devTools.length);
  await expect(page.locator('#dev-scenes')).toHaveAttribute('href', './scenes.html');
  await expect(page.locator('#dev-film')).toHaveCount(0);
  await expect(page.locator('a[href*="film"]')).toHaveCount(0);
  await page.locator('#dev-scenes').click();
  await expect(page).toHaveURL(/\/mu-boxer\/scenes\.html$/);
  await expect(page).toHaveTitle('Месть боксёра 2 — сцены и игрофильм');
  await expect(page.locator('#start')).toBeEnabled();
  await expect(page.locator('#mode-select')).toHaveValue('scene');
});

test('the scenes tool keeps the montage list and moment link without static slogans or a service footer', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('./scenes.html');
  await expect(page.locator('#start')).toBeEnabled();
  await expect(page.locator('#title')).toHaveText('Моё прошлое');
  await expect(page.locator('#cues')).toBeVisible();
  await expect(page.locator('#share')).toBeVisible();
  await expect(page.locator('footer')).toHaveCount(0);
  await expect(page.locator('.panel-foot')).toHaveCount(0);
  await expect(page.locator('.version')).toHaveCount(0);
  await expect(page.locator('.under-screen > span')).toHaveCount(0);
  await expect(page.locator('#status')).not.toContainText('Серьёзный разговор');
  await expect(page.locator('#story-duration')).toHaveText(/^Длительность: [\d.,]+ с$/);
  expect(errors).toEqual([]);
});

test('compact and montage views switch without restarting, seeking or losing chapter, rate and sound', async ({ page }) => {
  await page.addInitScript(() => {
    const browser = window as unknown as Window & { viewContexts: AudioContext[] };
    browser.viewContexts = [];
    const NativeContext = window.AudioContext;
    window.AudioContext = class extends NativeContext {
      constructor() { super(); browser.viewContexts.push(this); }
    };
  });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  const chapter = film.chapters.find((item) => item.scene.id === 'bandit')!;
  const start = chapter.start + 17000;
  await page.goto(`./scenes.html#scene=film&t=${start / 1000}`);
  await expect(page.locator('#start')).toBeEnabled();
  await page.locator('#speed').selectOption('1.5');
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'montage');
  expect(await page.evaluate(() => (window as unknown as Window & { viewContexts: AudioContext[] }).viewContexts.length)).toBe(0);

  await page.locator('#view-toggle').click();
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'compact');
  await expect(page.locator('#view-toggle')).toHaveText('Монтажный лист');
  await expect(page.locator('#cues')).toBeHidden();
  await expect(page.locator('#mode-select')).toBeVisible();
  await expect(page.locator('#mode-select')).toHaveValue('film');
  await expect(page.locator('#scene-select')).toHaveValue('bandit');
  await expect(page.locator('#scrub')).toHaveValue(String(start));
  await expect(page.locator('#speed')).toHaveValue('1.5');
  await expect(page.locator('#start-overlay')).toBeVisible();
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Воспроизвести');
  await expect(page).toHaveURL(/view=compact/);

  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#start').click();
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Пауза');
  await page.clock.runFor(200);
  const playingTime = Number(await page.locator('#scrub').inputValue());
  expect(playingTime).toBeGreaterThan(start);
  expect(await page.evaluate(() => (window as unknown as Window & { viewContexts: AudioContext[] }).viewContexts.length)).toBe(1);
  await page.locator('#mute').click();
  await expect(page.locator('#mute')).toHaveAttribute('aria-pressed', 'true');

  await page.locator('#view-toggle').click();
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'montage');
  await expect(page.locator('#cues')).toBeVisible();
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Пауза');
  await expect(page.locator('#scrub')).toHaveValue(String(playingTime));
  await expect(page.locator('#scene-select')).toHaveValue('bandit');
  await expect(page.locator('#speed')).toHaveValue('1.5');
  await expect(page.locator('#mute')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => (window as unknown as Window & { viewContexts: AudioContext[] }).viewContexts.length)).toBe(1);

  await page.locator('#view-toggle').click();
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'compact');
  await page.locator('#mode-select').selectOption('scene');
  await expect(page.locator('#scene-select')).toHaveValue('bandit');
  await expect(page.locator('#scrub')).toHaveValue(String(playingTime - chapter.start));
  await expect(page.locator('#start-overlay')).toBeVisible();
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Воспроизвести');
  expect(await page.evaluate(() => (window as unknown as Window & { viewContexts: AudioContext[] }).viewContexts.length)).toBe(1);
});

test('canonical scene and film links keep mode, position and no autoplay through share and reload', async ({ page }) => {
  const chapter = film.chapters.find((item) => item.scene.id === 'bandit')!;
  await page.goto(`./scenes.html#scene=film&t=${(chapter.start + 1000) / 1000}`);
  await expect(page.locator('#start-overlay')).toBeVisible();
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Воспроизвести');
  await expect(page.locator('#mode-select')).toHaveValue('film');
  await expect(page.locator('#scene-select')).toHaveValue('bandit');
  await expect(page.locator('#scrub')).toHaveValue(String(chapter.start + 1000));

  await page.locator('#scrub').fill(String(chapter.start + 5000));
  await page.locator('#share').click();
  await expect(page).toHaveURL(/#scene=film&t=/);
  const shared = page.url();
  const sharedTime = Number(new URLSearchParams(new URL(shared).hash.slice(1)).get('t')) * 1000;
  await page.reload();
  await expect(page).toHaveURL(shared);
  await expect(page.locator('#mode-select')).toHaveValue('film');
  await expect(page.locator('#scene-select')).toHaveValue('bandit');
  await expect(page.locator('#scrub')).toHaveValue(String(sharedTime));
  await expect(page.locator('#start')).toBeEnabled();
  await expect(page.locator('#start-overlay')).toBeVisible();
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Воспроизвести');

  await page.goto('./scenes.html#scene=precinct&t=19');
  await page.reload();
  await expect(page.locator('#mode-select')).toHaveValue('scene');
  await expect(page.locator('#scene-select')).toHaveValue('precinct');
  await expect(page.locator('#scrub')).toHaveValue('19000');
  await expect(page.locator('#start-overlay')).toBeVisible();
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Воспроизвести');
});

test('compact view is addressable directly and invalid view parameters fall back to montage', async ({ page }) => {
  const chapter = film.chapters.find((item) => item.scene.id === 'bandit')!;
  const time = chapter.start + 1000;
  await page.goto(`./scenes.html?view=compact#scene=film&t=${time / 1000}`);
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'compact');
  await expect(page.locator('#mode-select')).toHaveValue('film');
  await expect(page.locator('#scene-select')).toHaveValue('bandit');
  await expect(page.locator('#scrub')).toHaveValue(String(time));
  await expect(page.locator('#start-overlay')).toBeVisible();
  await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Воспроизвести');

  await page.goto('./scenes.html?view=other#scene=precinct&t=0');
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'montage');
  await expect(page.locator('#mode-select')).toHaveValue('scene');
  await expect(page.locator('#scene-select')).toHaveValue('precinct');
});

for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }]) {
  test(`compact touch controls fit ${viewport.width}×${viewport.height} without fullscreen support`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => { Element.prototype.requestFullscreen = () => Promise.reject(new Error('Unavailable')); });
    await page.goto('./scenes.html?view=compact#scene=film&t=0');
    await expect(page.locator('#start')).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const stage = await page.locator('#stage').boundingBox();
    expect(stage!.width).toBeGreaterThan(250);
    expect(stage!.y + stage!.height).toBeLessThanOrEqual(viewport.height);
    for (const selector of ['#start', '#play', '#mute', '#fullscreen', '#mode-select', '#scene-select', '#speed', '#view-toggle']) {
      const box = await page.locator(selector).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    }
    const controls = await page.locator('.transport-row').boundingBox();
    expect(controls!.y + controls!.height).toBeLessThanOrEqual(viewport.height);
    await page.locator('#fullscreen').click();
    await expect(page.locator('#player')).toHaveClass(/is-expanded/);
    await expect(page.locator('#fullscreen')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#start').click();
    await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Пауза');
    await page.locator('#play').click();
    await expect(page.locator('#play')).toHaveAttribute('aria-label', 'Воспроизвести');
    await page.locator('#fullscreen').click();
    await expect(page.locator('#player')).not.toHaveClass(/is-expanded/);
  });
}

test('a missing late illustration blocks compact film playback and a reload recovers', async ({ page }) => {
  await page.route('**/art/epilogue-exit-v2.webp', route => route.abort());
  await page.goto('./scenes.html?view=compact#scene=film&t=0');
  await expect(page.locator('#status')).toContainText('Не удалось загрузить иллюстрацию');
  await expect(page.locator('#start')).toBeDisabled();
  await expect(page.locator('#play')).toBeDisabled();
  await page.unroute('**/art/epilogue-exit-v2.webp');
  await page.reload();
  await expect(page.locator('#start')).toBeEnabled();
  await expect(page.locator('#status')).not.toContainText('Не удалось');
});
