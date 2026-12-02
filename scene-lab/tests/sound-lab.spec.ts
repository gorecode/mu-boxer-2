import { expect, test, type Page } from '@playwright/test';

async function open(page: Page): Promise<void> {
  await page.goto('./sound-lab.html');
  await expect(page).toHaveTitle(/Звуковая лаборатория/);
  await expect(page.locator('#status')).toContainText('при загрузке страницы тишина');
}

const state = async (page: Page) => page.locator('#lab').getAttribute('data-audio-state');
const voices = async (page: Page) => Number(await page.locator('#lab').getAttribute('data-voices'));

test('page exposes presets, every catalog event and scenarios without autoplay', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page);
  await expect(page.locator('#preset-picker input[type=radio]')).toHaveCount(3);
  await expect(page.locator('#preset-picker input[value=baseline]')).toBeChecked();
  await expect(page.locator('#preset-note')).toContainText('FightAudio');
  await expect(page.locator('#event-grid button')).toHaveCount(16);
  await expect(page.locator('#scenario-list button')).toHaveCount(5);
  await expect(page.locator('#scenario-list [data-scenario=combat-trace]')).toContainText('реальная запись');
  // Нет автозапуска: контекст не создаётся, источников нет.
  await page.waitForTimeout(700);
  expect(await state(page)).toBe('idle');
  expect(await voices(page)).toBe(0);
  await expect(page.locator('#now-playing')).toHaveText('—');
  expect(errors).toEqual([]);
});

test('event button unlocks audio by gesture, plays and cleans up', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page);
  await page.getByRole('button', { name: /Тяжёлый удар кулаком/ }).click();
  expect(await state(page)).toBe('running');
  await expect(page.locator('#now-playing')).toHaveText('попадание: тяжёлый боковой');
  await expect(page.locator('#status')).toContainText('Аудио активно');
  await page.waitForTimeout(600);
  expect(await voices(page)).toBe(0);
  // Быстрые повторные клики не накапливают полифонию.
  const heavy = page.getByRole('button', { name: /Тяжёлый удар кулаком/ });
  for (let i = 0; i < 12; i++) await heavy.click();
  expect(await voices(page)).toBeLessThanOrEqual(24);
  if (info.project.name === 'mobile') {
    await expect(page.locator('#event-grid button').first()).toBeInViewport();
  }
  expect(errors).toEqual([]);
});

test('scenario shows schedule, repeats and stop clears scheduled events', async ({ page }) => {
  await open(page);
  await page.locator('[data-scenario=light-heavy]').click();
  await expect(page.locator('#schedule')).toBeVisible();
  await expect(page.locator('#schedule li')).toHaveCount(3);
  await expect(page.locator('#schedule li').first()).toContainText('0,00 с');
  await expect(page.locator('#now-playing')).toHaveText('попадание: джеб');
  await page.waitForTimeout(400);
  // Повторное нажатие перезапускает сценарий с начала.
  await page.locator('[data-scenario=light-heavy]').click();
  await expect(page.locator('#now-playing')).toHaveText('попадание: джеб');
  // Стоп снимает и запланированные события.
  await page.locator('#stop').click();
  await expect(page.locator('#lab')).toHaveAttribute('data-voices', '0');
  await expect(page.locator('#now-playing')).toHaveText('—');
  await expect(page.locator('#status')).toContainText('Остановлено');
  await page.waitForTimeout(300);
  await expect(page.locator('#lab')).toHaveAttribute('data-voices', '0');
});

test('preset switch stops playback and keeps the page working', async ({ page }) => {
  await open(page);
  await page.locator('[data-scenario=light-heavy]').click();
  await page.waitForTimeout(150);
  await page.locator('#preset-picker input[value=dense]').check({ force: true });
  await expect(page.locator('#lab')).toHaveAttribute('data-voices', '0');
  await expect(page.locator('#preset-note')).toContainText('Низкочастотные шлепки');
  await expect(page.locator('#status')).toContainText('остановлено');
  await page.getByRole('button', { name: /Лёгкий удар кулаком/ }).click();
  await expect(page.locator('#now-playing')).toHaveText('попадание: джеб');
});

test('mute and volume controls respond', async ({ page }) => {
  await open(page);
  await page.locator('#mute').click();
  await expect(page.locator('#mute')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#status')).toContainText('приглушён');
  await page.locator('#volume').fill('0.3');
  await page.locator('#volume').dispatchEvent('input');
  await expect(page.locator('#volume-value')).toHaveText('30%');
  await expect(page.locator('#volume')).toHaveAttribute('aria-valuetext', '30%');
  await page.locator('#mute').click();
  await expect(page.locator('#mute')).toHaveAttribute('aria-pressed', 'false');
});

test('the transport names the variant, the source and the audio state', async ({ page }) => {
  await open(page);
  await expect(page.locator('#transport-state')).toHaveText('ТИШИНА');
  await expect(page.locator('#context-preset')).toHaveText('Вариант: Текущий звук боя');
  await expect(page.locator('#context-source')).toHaveText('Источник не выбран');
  await page.locator('[data-scenario=combat-trace]').click();
  await expect(page.locator('#now-playing')).not.toHaveText('—');
  await expect(page.locator('#transport-state')).toHaveText('ИГРАЕТ');
  await expect(page.locator('#context-source')).toContainText('Сценарий: «Боевой фрагмент (реальная запись)»');
  await page.locator('#mute').click();
  await expect(page.locator('#transport-state')).toHaveText('ПРИГЛУШЕНО');
  await expect(page.locator('#lab')).toHaveAttribute('data-audio-muted', 'true');
  await expect(page.locator('#now-playing')).not.toHaveText('—');
  await page.locator('#stop').click();
  await expect(page.locator('#transport-state')).toHaveText('ТИШИНА');
  await expect(page.locator('#now-playing')).toHaveText('—');
  await expect(page.locator('#context-source')).toContainText('остановлен');
  await expect(page.locator('#lab')).toHaveAttribute('data-voices', '0');
});

test('restarting a scenario and losing window focus leave no parallel voices', async ({ page }) => {
  await open(page);
  await page.locator('[data-scenario=light-heavy]').click();
  await expect(page.locator('#lab')).toHaveAttribute('data-voices', '6');
  await page.locator('[data-scenario=light-heavy]').click();
  await expect(page.locator('#lab')).toHaveAttribute('data-voices', '6');
  await expect(page.locator('#now-playing')).not.toHaveText('—');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.locator('#lab')).toHaveAttribute('data-voices', '0');
  await expect(page.locator('#status')).toContainText('Окно не в фокусе');
  await expect(page.locator('#transport-state')).toHaveText('ТИШИНА');
});

test('combat trace scenario renders real recorded events', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page);
  await page.locator('[data-scenario=combat-trace]').click();
  await expect(page.locator('#schedule li')).toHaveCount(10);
  await expect(page.locator('#schedule')).toContainText('1,60 с');
  await page.locator('#stop').click();
  await expect(page.locator('#lab')).toHaveAttribute('data-voices', '0');
  expect(errors).toEqual([]);
});
