import { expect, test, type Page } from '@playwright/test';

async function open(page: Page): Promise<void> {
  await page.goto('./sound-lab.html');
  await expect(page).toHaveTitle(/Звуковая лаборатория/);
  await expect(page.locator('#status')).toContainText('при загрузке страницы тишина');
}

async function scrollToBottom(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
}

async function playLastScenario(page: Page): Promise<void> {
  await scrollToBottom(page);
  await page.locator('#scenario-list button').last().click();
  await expect(page.locator('#schedule')).toBeVisible();
  await expect(page.locator('#now-playing')).not.toHaveText('—');
  await expect(page.locator('#lab')).toHaveAttribute('data-audio-state', 'running');
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const element = (selector: string) => document.querySelector<HTMLElement>(selector)!;
    const rect = (target: Element) => {
      const box = target.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, width: box.width, height: box.height };
    };
    const hit = (target: HTMLElement) => {
      const box = target.getBoundingClientRect();
      const found = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return found === target || (found !== null && target.contains(found));
    };
    const transport = element('#transport');
    const overflowAncestors: string[] = [];
    for (let node = transport.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (/(hidden|clip|auto|scroll)/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)) {
        overflowAncestors.push(`${node.tagName}.${node.className}:${style.overflow}`);
      }
    }
    const lastSchedule = document.querySelector('#schedule li:last-child');
    const stop = element('#stop');
    const mute = element('#mute');
    const volume = element('#volume');
    return {
      viewport: { width: innerWidth, height: innerHeight },
      scrollY: window.scrollY,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      position: getComputedStyle(transport).position,
      transport: rect(transport),
      overflowAncestors,
      hit: { stop: hit(stop), mute: hit(mute), volume: hit(volume) },
      targetHeights: {
        stop: stop.getBoundingClientRect().height,
        mute: mute.getBoundingClientRect().height,
        volume: volume.getBoundingClientRect().height,
        wordmark: element('.wordmark').getBoundingClientRect().height,
        labLink: element('.lab-link').getBoundingClientRect().height,
        preset: element('#preset-picker label').getBoundingClientRect().height,
        event: element('#event-grid button').getBoundingClientRect().height,
        scenario: element('#scenario-list button').getBoundingClientRect().height,
      },
      lastSchedule: lastSchedule ? rect(lastSchedule) : null,
      fonts: {
        intro: Number.parseFloat(getComputedStyle(element('.intro')).fontSize),
        note: Number.parseFloat(getComputedStyle(element('.section-note')).fontSize),
        status: Number.parseFloat(getComputedStyle(element('#status')).fontSize),
      },
    };
  });
}

const viewports = [
  { width: 320, height: 568, phone: true },
  { width: 390, height: 844, phone: true },
  { width: 844, height: 390, phone: true },
  { width: 768, height: 1024, phone: false },
  { width: 1366, height: 768, phone: false },
  { width: 1920, height: 1080, phone: false },
] as const;

for (const viewport of viewports) {
  test(`the pinned transport stays usable at ${viewport.width}x${viewport.height}`, async ({ page }, info) => {
    test.skip(info.project.name === 'mobile', 'explicit viewports; touch has its own test');
    await page.setViewportSize(viewport);
    await open(page);
    await playLastScenario(page);
    await scrollToBottom(page);
    await expect(page.locator('#stop')).toBeInViewport();
    await expect(page.locator('#mute')).toBeInViewport();
    await expect(page.locator('#volume')).toBeInViewport();
    await expect(page.locator('#now-playing')).toBeInViewport();

    const metrics = await measure(page);
    expect(metrics.position).toBe('sticky');
    expect(metrics.overflowAncestors).toEqual([]);
    expect(metrics.scrollWidth).toBeLessThanOrEqual(viewport.width + 1);
    expect(metrics.transport.top).toBeGreaterThanOrEqual(-0.5);
    expect(metrics.transport.bottom).toBeLessThanOrEqual(viewport.height + 0.5);
    expect(metrics.transport.height).toBeLessThanOrEqual(viewport.height * .45);
    expect(metrics.hit).toEqual({ stop: true, mute: true, volume: true });
    for (const height of Object.values(metrics.targetHeights)) expect(height).toBeGreaterThanOrEqual(44);
    expect(metrics.lastSchedule).not.toBeNull();
    expect(metrics.lastSchedule!.bottom).toBeLessThanOrEqual(viewport.height + 1);
    expect(metrics.lastSchedule!.top).toBeGreaterThanOrEqual(metrics.transport.bottom - 1);
    if (viewport.phone && viewport.width <= 540) {
      expect(metrics.fonts.intro).toBeGreaterThanOrEqual(16);
      expect(metrics.fonts.note).toBeGreaterThanOrEqual(16);
      expect(metrics.fonts.status).toBeGreaterThanOrEqual(16);
    }

    const beforeStop = await page.evaluate(() => window.scrollY);
    const stopBox = (await page.locator('#stop').boundingBox())!;
    await page.mouse.click(stopBox.x + stopBox.width / 2, stopBox.y + stopBox.height / 2);
    await expect(page.locator('#transport-state')).toHaveText('ТИШИНА');
    await expect(page.locator('#now-playing')).toHaveText('—');
    await expect(page.locator('#lab')).toHaveAttribute('data-voices', '0');
    const afterStop = await page.evaluate(() => window.scrollY);
    expect(Math.abs(afterStop - beforeStop)).toBeLessThanOrEqual(32);
    if (beforeStop > 100) expect(afterStop).toBeGreaterThan(100);
  });
}

test('touch mute and stop are reachable while the last scenario plays', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch project only');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await scrollToBottom(page);
  await page.locator('#scenario-list button').last().tap();
  await expect(page.locator('#schedule')).toBeVisible();
  await scrollToBottom(page);
  await expect(page.locator('#stop')).toBeInViewport();
  await expect(page.locator('#now-playing')).not.toHaveText('—');
  await page.locator('#mute').tap();
  await expect(page.locator('#mute')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#transport-state')).toHaveText('ПРИГЛУШЕНО');
  await page.locator('#stop').tap();
  await expect(page.locator('#transport-state')).toHaveText('ТИШИНА');
  await expect(page.locator('#lab')).toHaveAttribute('data-voices', '0');
});

test('keyboard reaches Stop from the scrolled scenario list and activates it', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard');
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page);
  await playLastScenario(page);
  await scrollToBottom(page);

  let reached = false;
  for (let index = 0; index < 40; index++) {
    if (await page.evaluate(() => document.activeElement?.id === 'stop')) { reached = true; break; }
    await page.keyboard.press('Shift+Tab');
  }
  expect(reached).toBe(true);
  await expect(page.locator('#stop')).toBeFocused();
  expect(await page.locator('#stop').evaluate(element => element.matches(':focus-visible'))).toBe(true);
  expect(await page.locator('#stop').evaluate(element => getComputedStyle(element).outlineStyle)).toBe('solid');

  await page.keyboard.press('Enter');
  await expect(page.locator('#transport-state')).toHaveText('ТИШИНА');
  await expect(page.locator('#lab')).toHaveAttribute('data-voices', '0');
});

test('pointer and arrows adjust volume from the pinned transport', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'pointer keyboard combination on desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await playLastScenario(page);
  await scrollToBottom(page);

  const box = (await page.locator('#volume').boundingBox())!;
  await page.mouse.click(box.x + box.width * .5, box.y + box.height / 2);
  await expect(page.locator('#volume')).not.toHaveValue('0.8');
  const clicked = await page.locator('#volume-value').textContent();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#volume-value')).not.toHaveText(clicked!);
  expect(await page.locator('#volume').getAttribute('aria-valuetext')).toBe(await page.locator('#volume-value').textContent());
});

test('rotation keeps the playing scenario and the transport usable', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'explicit orientation change');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await playLastScenario(page);
  await scrollToBottom(page);
  await page.setViewportSize({ width: 844, height: 390 });

  await expect(page.locator('#lab')).toHaveAttribute('data-audio-state', 'running');
  await expect(page.locator('#now-playing')).not.toHaveText('—');
  await expect(page.locator('#now-playing')).toBeInViewport();
  await expect(page.locator('#stop')).toBeInViewport();
  const metrics = await measure(page);
  expect(metrics.position).toBe('sticky');
  expect(metrics.overflowAncestors).toEqual([]);
  expect(metrics.scrollWidth).toBeLessThanOrEqual(845);
  expect(metrics.transport.height).toBeLessThanOrEqual(390 * .45);
  expect(metrics.hit).toEqual({ stop: true, mute: true, volume: true });

  await page.locator('#stop').click();
  await expect(page.locator('#transport-state')).toHaveText('ТИШИНА');
});

test('a rejected AudioContext is visible and the retry resumes from the transport', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'one browser check is enough');
  await page.addInitScript(() => {
    const Native = window.AudioContext;
    let blocked = true;
    class Switchable extends Native {
      constructor(...args: ConstructorParameters<typeof AudioContext>) {
        if (blocked) throw new Error('audio blocked');
        super(...args);
      }
    }
    window.AudioContext = Switchable as typeof AudioContext;
    (window as unknown as { __allowAudio: () => void }).__allowAudio = () => { blocked = false; };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.locator('[data-event=punch-heavy]').click();
  await expect(page.locator('#transport-state')).toHaveText('ЗВУК НЕДОСТУПЕН');
  await expect(page.locator('#status')).toContainText('ЗВУК НЕДОСТУПЕН');
  await expect(page.locator('#lab')).toHaveAttribute('data-audio-state', 'failed');
  await page.evaluate(() => (window as unknown as { __allowAudio: () => void }).__allowAudio());
  await scrollToBottom(page);
  await page.locator('[data-event=punch-heavy]').click();
  await expect(page.locator('#lab')).toHaveAttribute('data-audio-state', 'running');
  await expect(page.locator('#transport-state')).toHaveText('ИГРАЕТ');
  await expect(page.locator('#now-playing')).toHaveText('попадание: тяжёлый боковой');
});
