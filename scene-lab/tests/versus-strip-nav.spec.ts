import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { LONG_ROSTER_IDS, LONG_ROSTER_LAST_ID } from './fixtures/long-roster.ts';

/**
 * Issue #900: every current fighter and every arena is easy to locate and
 * choose with a desktop mouse. The eight public cards fit whole with their
 * portraits, seat markers and complete names; a strip whose content overflows
 * shows visible back/forward controls with a clear end state, and the pointer
 * alone reaches the last arena, Random and a later fighter of a longer
 * registry. Production screen through the real menu plus a fixture host with a
 * longer registry; real pointer input only, no keyboard setup.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/design/issue-900');

const SHIPPED = ['boxer', 'worker', 'officer', 'animator', 'slider', 'grandma', 'bandit', 'angelika'] as const;
const LAST_ARENA = { ru: { id: 'mfc-manager-office', name: 'Кабинет начальника МФЦ' }, en: { id: 'mfc-manager-office', name: "Manager's Office" } } as const;
const RANDOM_ARENA = { ru: 'Случайная арена', en: 'Random arena' } as const;

async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images]
      .filter(image => image.src && !image.complete)
      .map(image => new Promise(resolve => {
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', resolve, { once: true });
      })));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function openProduction(page: Page, locale: 'ru' | 'en', viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false },
  }));
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=${locale}`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  // The pointer answers the seat whose plate was clicked last; P1 owns the picks below.
  await page.locator('#versus-seat-p1').click();
  await settle(page);
}

async function openLongRoster(page: Page, locale: 'ru' | 'en', viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(harness.devUrl(`/tests/fixtures/proof-versus-roster.html?lang=${locale}`));
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  // The pointer answers the seat whose plate was clicked last; P1 owns the picks below.
  await page.locator('#versus-seat-p1').click();
  await settle(page);
}

interface Reveal { inside: boolean; hit: boolean; nameFits: boolean; text: string }

/** The item's own state inside its strip: whole, hit-testable at its centre and showing its complete name. */
async function revealOf(page: Page, item: string, strip: string, label: string): Promise<Reveal> {
  return page.locator(item).evaluate((element, [stripSelector, labelSelector]) => {
    const list = element.closest(stripSelector)!.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    const name = element.querySelector(labelSelector) as HTMLElement;
    return {
      inside: rect.left >= list.left - 1 && rect.right <= list.right + 1
        && rect.top >= list.top - 1 && rect.bottom <= list.bottom + 1,
      hit: !!hit && (hit === element || element.contains(hit)),
      nameFits: name.scrollWidth <= name.clientWidth + 1,
      text: name.textContent ?? '',
    };
  }, [strip, label] as const);
}

async function expectRevealed(page: Page, item: string, strip: string, label: string, name: string): Promise<void> {
  const reveal = await revealOf(page, item, strip, label);
  expect(reveal.inside, `${item} fully revealed inside ${strip}`).toBe(true);
  expect(reveal.hit, `${item} hit-testable at its centre`).toBe(true);
  expect(reveal.nameFits, `${item} name readable without ellipsis`).toBe(true);
  expect(reveal.text, `${item} name`).toBe(name);
}

/** A mouse-sized, really hit-tested control. */
async function expectMouseControl(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return {
      width: rect.width, height: rect.height,
      x: rect.x, y: rect.y, innerWidth: window.innerWidth, innerHeight: window.innerHeight,
      hit: !!hit && (hit === element || element.contains(hit)),
    };
  });
  expect(box.width, `${selector} width`).toBeGreaterThanOrEqual(44);
  expect(box.height, `${selector} height`).toBeGreaterThanOrEqual(44);
  expect(box.x, `${selector} left`).toBeGreaterThanOrEqual(-0.5);
  expect(box.y, `${selector} top`).toBeGreaterThanOrEqual(-0.5);
  expect(box.x + box.width, `${selector} right`).toBeLessThanOrEqual(box.innerWidth + 0.5);
  expect(box.y + box.height, `${selector} bottom`).toBeLessThanOrEqual(box.innerHeight + 0.5);
  expect(box.hit, `${selector} is the hit target at its centre`).toBe(true);
}

const stripScroll = (page: Page, selector: string): Promise<number> =>
  page.locator(selector).evaluate(element => element.scrollLeft);

/** Clicks one strip control until its strip reaches the asked end; returns the number of clicks. */
async function pageToEnd(page: Page, control: string, strip: string, direction: 1 | -1): Promise<number> {
  const button = page.locator(control);
  const target = await page.locator(strip).evaluate((element, forward) => (
    forward > 0 ? element.scrollWidth - element.clientWidth : 0
  ), direction);
  let clicks = 0;
  while (clicks < 12) {
    const now = await stripScroll(page, strip);
    if (Math.abs(now - target) <= 1) break;
    // A control that reports the end while the strip still has room is a defect, not a wait.
    await expect(button, `${control} enabled while ${strip} has room`).toBeEnabled({ timeout: 5_000 });
    await button.click();
    clicks += 1;
    await expect.poll(() => stripScroll(page, strip), { timeout: 5_000 }).not.toBe(now);
  }
  await expect(button, `${control} reports the end`).toBeDisabled();
  return clicks;
}

test('the eight public fighters fit whole with portrait, seat marker and complete name at both desktop sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pointer');
  test.setTimeout(180_000);
  mkdirSync(shots, { recursive: true });
  for (const [size, locale] of [
    [{ width: 1366, height: 768 }, 'ru'],
    [{ width: 1366, height: 768 }, 'en'],
    [{ width: 1024, height: 768 }, 'ru'],
    [{ width: 1024, height: 768 }, 'en'],
  ] as const) {
    const label = `${size.width}x${size.height} ${locale}`;
    await openProduction(page, locale, size);

    await expect(page.locator('.versus-select-card')).toHaveCount(SHIPPED.length);
    const scroll = await page.locator('.versus-select-roster').evaluate(element => ({
      scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
    }));
    expect(scroll.scrollWidth, `${label} the roster holds every card without scrolling`).toBeLessThanOrEqual(scroll.clientWidth + 1);
    // A list that fits shows no navigation at all.
    await expect(page.locator('#versus-roster-prev')).toHaveCount(0);
    await expect(page.locator('#versus-roster-next')).toHaveCount(0);

    for (const id of SHIPPED) {
      const card = `#versus-card-${id}`;
      const reveal = await revealOf(page, card, '.versus-select-roster', '.versus-select-name');
      expect(reveal.inside, `${label} ${card} whole inside the strip`).toBe(true);
      expect(reveal.hit, `${label} ${card} hit-testable at its centre`).toBe(true);
      expect(reveal.nameFits, `${label} ${card} complete localized name`).toBe(true);
      const nameBox = await page.locator(`${card} .versus-select-name`).evaluate((element) => ({
        height: element.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(element).lineHeight),
      }));
      expect(nameBox.height, `${label} ${card} name stays one line`).toBeLessThanOrEqual(nameBox.lineHeight * 1.6 + 4);
      const art = await page.locator(`${card} .versus-select-card-art`).evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const strip = element.closest('.versus-select-roster')!.getBoundingClientRect();
        return {
          height: rect.height,
          inside: rect.left >= strip.left - 1 && rect.right <= strip.right + 1,
        };
      });
      expect(art.height, `${label} ${card} portrait`).toBeGreaterThan(28);
      expect(art.inside, `${label} ${card} portrait inside the strip`).toBe(true);
    }

    // The pointer picks the last card before any scrolling; its marker stays visible.
    await page.locator('#versus-card-angelika').click();
    await expect(page.locator('#versus-card-angelika')).toHaveAttribute('data-p1', 'cursor');
    const marker = await page.locator('#versus-card-angelika .versus-select-mark-p1').evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const strip = element.closest('.versus-select-roster')!.getBoundingClientRect();
      return { inside: rect.left >= strip.left - 1 && rect.right <= strip.right + 1, width: rect.width, height: rect.height };
    });
    expect(marker.width, `${label} seat marker width`).toBeGreaterThan(0);
    expect(marker.height, `${label} seat marker height`).toBeGreaterThan(0);
    expect(marker.inside, `${label} seat marker inside the strip`).toBe(true);
    await page.locator('#versus-edit-p1').click();
    await page.locator('#versus-card-officer').click();
    await expect(page.locator('#versus-card-officer')).toHaveAttribute('data-p1', 'cursor');
    await page.screenshot({
      path: path.join(shots, `after-${size.width}x${size.height}-${locale}-roster.jpg`), type: 'jpeg', quality: 80,
    });
  }
});

test('arena navigation appears only where the row overflows, and the pointer reaches the last arena and Random', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pointer');
  test.setTimeout(240_000);
  mkdirSync(shots, { recursive: true });
  for (const [size, locale] of [
    [{ width: 1366, height: 768 }, 'ru'],
    [{ width: 1366, height: 768 }, 'en'],
    [{ width: 1024, height: 768 }, 'ru'],
    [{ width: 1024, height: 768 }, 'en'],
  ] as const) {
    const label = `${size.width}x${size.height} ${locale}`;
    await openProduction(page, locale, size);
    await expect(page.locator('#arena-choices button')).toHaveCount(8);
    const row = await page.locator('#arena-choices').evaluate(element => ({
      scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
    }));
    const prev = page.locator('#arena-choices-prev');
    const next = page.locator('#arena-choices-next');
    const lastArena = LAST_ARENA[locale];

    if (row.scrollWidth <= row.clientWidth + 1) {
      // Nothing overflows: no control appears and every option is whole.
      await expect(prev, `${label} no back control without overflow`).toHaveCount(0);
      await expect(next, `${label} no forward control without overflow`).toHaveCount(0);
      await expectRevealed(page, `#arena-option-${lastArena.id}`, '#arena-choices', '.versus-arena-choice-label', lastArena.name);
      await expectRevealed(page, '#arena-option-random', '#arena-choices', '.versus-arena-choice-label', RANDOM_ARENA[locale]);
      await page.locator('#arena-option-random').click();
      await expect(page.locator('#arena-option-random')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#arena-preview-name')).toHaveText(RANDOM_ARENA[locale]);
      await page.screenshot({
        path: path.join(shots, `after-${size.width}x${size.height}-${locale}-arena-end.jpg`), type: 'jpeg', quality: 80,
      });
      continue;
    }

    // The row overflows: visible controls flank it, the start reads as reached.
    await expect(prev).toBeVisible();
    await expect(next).toBeVisible();
    await expectMouseControl(page, '#arena-choices-prev');
    await expectMouseControl(page, '#arena-choices-next');
    await expect(prev, `${label} clear start state`).toBeDisabled();
    await expect(next).toBeEnabled();

    // Paging scrolls the row and never changes the pick.
    const cursor = await page.locator('#versus-select').getAttribute('data-arena-cursor');
    expect(await pageToEnd(page, '#arena-choices-next', '#arena-choices', 1), `${label} the pointer reaches the end`).toBeGreaterThan(0);
    await expect(prev).toBeEnabled();
    expect(await page.locator('#versus-select').getAttribute('data-arena-cursor'), `${label} paging keeps the pick`).toBe(cursor);
    await expect(page.locator('#arena-option-courtyard')).toHaveAttribute('aria-pressed', 'true');

    // The last real arena and Random are whole, readable and hit-testable; choosing keeps them revealed.
    await expectRevealed(page, `#arena-option-${lastArena.id}`, '#arena-choices', '.versus-arena-choice-label', lastArena.name);
    await expectRevealed(page, '#arena-option-random', '#arena-choices', '.versus-arena-choice-label', RANDOM_ARENA[locale]);
    await page.locator(`#arena-option-${lastArena.id}`).click();
    await expect(page.locator(`#arena-option-${lastArena.id}`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#arena-preview-name')).toHaveText(lastArena.name);
    await expectRevealed(page, `#arena-option-${lastArena.id}`, '#arena-choices', '.versus-arena-choice-label', lastArena.name);
    await page.screenshot({
      path: path.join(shots, `after-${size.width}x${size.height}-${locale}-arena-end.jpg`), type: 'jpeg', quality: 80,
    });

    // Back to the start, then forward again for Random.
    expect(await pageToEnd(page, '#arena-choices-prev', '#arena-choices', -1), `${label} the pointer returns to the start`).toBeGreaterThan(0);
    await expectRevealed(page, '#arena-option-courtyard', '#arena-choices', '.versus-arena-choice-label', locale === 'ru' ? 'Двор у участкового' : 'Yard by the Precinct');
    await pageToEnd(page, '#arena-choices-next', '#arena-choices', 1);
    await page.locator('#arena-option-random').click();
    await expect(page.locator('#arena-option-random')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#arena-preview-name')).toHaveText(RANDOM_ARENA[locale]);
    await expectRevealed(page, '#arena-option-random', '#arena-choices', '.versus-arena-choice-label', RANDOM_ARENA[locale]);

    // The roster strip never moved with the arena row.
    expect(await stripScroll(page, '.versus-select-roster'), `${label} strips scroll independently`).toBe(0);
  }
});

test('a longer registry shows roster navigation, and the two strips page independently', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pointer');
  test.setTimeout(240_000);
  mkdirSync(shots, { recursive: true });
  for (const [size, locale] of [
    [{ width: 1366, height: 768 }, 'ru'],
    [{ width: 1024, height: 768 }, 'en'],
  ] as const) {
    const label = `${size.width}x${size.height} ${locale} longer registry`;
    await openLongRoster(page, locale, size);
    await expect(page.locator('.versus-select-card')).toHaveCount(LONG_ROSTER_IDS.length);

    const prev = page.locator('#versus-roster-prev');
    const next = page.locator('#versus-roster-next');
    await expect(prev).toBeVisible();
    await expect(next).toBeVisible();
    await expectMouseControl(page, '#versus-roster-prev');
    await expectMouseControl(page, '#versus-roster-next');
    await expect(prev, `${label} clear start state`).toBeDisabled();

    // The longer roster never drags the arena row into showing controls it does not need.
    const arenaOverflows = await page.locator('#arena-choices').evaluate(element => element.scrollWidth > element.clientWidth + 1);
    if (arenaOverflows) await expect(page.locator('#arena-choices-next')).toBeVisible();
    else await expect(page.locator('#arena-choices-next'), `${label} no arena control without overflow`).toHaveCount(0);

    // The pointer reaches the later fighter and selects it; it stays whole and readable.
    expect(await pageToEnd(page, '#versus-roster-next', '.versus-select-roster', 1), `${label} the pointer reaches the end`).toBeGreaterThan(0);
    const last = `#versus-card-${LONG_ROSTER_LAST_ID}`;
    const name = (await page.locator(`${last} .versus-select-name`).textContent()) ?? '';
    expect(name.length).toBeGreaterThan(0);
    await expectRevealed(page, last, '.versus-select-roster', '.versus-select-name', name);
    await page.locator(last).click();
    await expect(page.locator(last)).toHaveAttribute('data-p1', 'cursor');
    await expect(page.locator('.versus-select-portrait-p1 .versus-select-seat-name')).toHaveText(name);
    await expectRevealed(page, last, '.versus-select-roster', '.versus-select-name', name);
    await expect(page.locator('#versus-roster-prev')).toBeEnabled();
    await page.screenshot({
      path: path.join(shots, `after-${size.width}x${size.height}-${locale}-long-roster-end.jpg`), type: 'jpeg', quality: 80,
    });

    // Paging the roster left the arena row alone.
    expect(await stripScroll(page, '#arena-choices'), `${label} arena row untouched`).toBe(0);
    const rosterAtEnd = await stripScroll(page, '.versus-select-roster');
    expect(rosterAtEnd).toBeGreaterThan(0);

    // Where the arena row overflows too, paging it leaves the roster where it was.
    if (arenaOverflows) {
      await pageToEnd(page, '#arena-choices-next', '#arena-choices', 1);
      expect(await stripScroll(page, '#arena-choices')).toBeGreaterThan(0);
      expect(await stripScroll(page, '.versus-select-roster'), `${label} roster untouched`).toBe(rosterAtEnd);
      await pageToEnd(page, '#versus-roster-prev', '.versus-select-roster', -1);
      expect(await stripScroll(page, '.versus-select-roster')).toBe(0);
      await expect(page.locator('#versus-roster-prev')).toBeDisabled();
    }
  }
});
