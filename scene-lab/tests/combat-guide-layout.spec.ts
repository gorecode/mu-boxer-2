import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { rowTouchActions, versusGuideEntries } from '../src/game/versus-guide.ts';
import type { CharacterId } from '../src/fight/types.ts';
import { harness } from '../browser-harness.ts';
import { chooseCpuOpponent, confirmArenaStep } from './versus-arena-step.ts';

/**
 * Shared combat guide acceptance of #726: Free Practice and Versus render the
 * same guide projection (#723), so one layout contract carries both shells.
 * Every command row wraps inside its own card, the touch buttons a command
 * needs together (composed from the rows' own touch groups, not a hardcoded
 * chord) stay co-visible inside the gameplay area at the panel's rest state,
 * the remaining techniques keep an independent scroll area whose rows present
 * a usable target once scrolled into view, and a real touch chord still fires
 * the advertised sweep after rotating an open game.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const panelButton = (action: string) => `.touch-controls [data-input="${action}"]`;

/** The touch groups the fighter's own guide rows need simultaneously (#723). */
function chordGroups(character: CharacterId): readonly (readonly string[])[] {
  const seen = new Set<string>();
  return versusGuideEntries(character, FIGHTERS)
    .map(entry => rowTouchActions(entry, character, FIGHTERS))
    .filter(group => group.length > 1)
    .filter(group => {
      const key = [...group].sort().join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

type Reach = { visible: boolean; minSide: number; hitTest: boolean; scrollTop: number; clippedBy: string | null };

/**
 * Effective clickable geometry after every scrollable ancestor clip and the
 * viewport, plus the hit target at the clipped centre: text presence alone
 * proves nothing (#726). `scrollTop` reports the panel's rest state, so a
 * co-visibility claim cannot quietly ride a scrolled panel.
 */
async function measureButtons(page: Page, actions: readonly string[]): Promise<Record<string, Reach>> {
  return page.evaluate(actions => {
    const result: Record<string, unknown> = {};
    const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const intersect = (a: { left: number; top: number; right: number; bottom: number }, b: { left: number; top: number; right: number; bottom: number }) => ({
      left: Math.max(a.left, b.left), top: Math.max(a.top, b.top),
      right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom),
    });
    const panel = document.querySelector<HTMLElement>('.touch-controls')!;
    for (const action of actions) {
      const button = panel.querySelector<HTMLElement>(`[data-input="${action}"]`);
      if (!button) { result[action] = null; continue; }
      const style = getComputedStyle(button);
      const rect = button.getBoundingClientRect();
      let effective = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      let clippedBy: string | null = null;
      let scroller: HTMLElement | null = null;
      for (let node = button.parentElement; node; node = node.parentElement) {
        const cs = getComputedStyle(node);
        if (cs.overflowY === 'visible' && cs.overflowX === 'visible') continue;
        scroller ??= node;
        const before = { ...effective };
        effective = intersect(effective, intersect(node.getBoundingClientRect(), viewport));
        if (effective.bottom < before.bottom - 0.5 || effective.top > before.top + 0.5) {
          clippedBy = node.id || node.className;
        }
      }
      const cx = (effective.left + effective.right) / 2;
      const cy = (effective.top + effective.bottom) / 2;
      const hit = document.elementFromPoint(cx, cy);
      result[action] = {
        visible: style.display !== 'none' && style.visibility !== 'hidden' && !button.hidden,
        minSide: Math.min(effective.right - effective.left, effective.bottom - effective.top),
        hitTest: !!hit && (hit === button || button.contains(hit)),
        scrollTop: scroller?.scrollTop ?? 0,
        clippedBy,
      };
    }
    return result;
  }, actions as unknown as string[]) as Promise<Record<string, Reach>>;
}

/** The panel's rest state shows every group's buttons together, each a usable target. */
async function expectGroupsCovisible(page: Page, character: CharacterId, state: string): Promise<void> {
  for (const group of chordGroups(character)) {
    const measured = await measureButtons(page, group);
    for (const [action, reach] of Object.entries(measured)) {
      expect(reach, `${state}: ${action} renders`).not.toBeNull();
      expect(reach!.visible, `${state}: ${action} is not hidden`).toBe(true);
      expect(reach!.scrollTop, `${state}: ${action} is measured at the panel's rest state`).toBe(0);
      expect(reach!.clippedBy, `${state}: ${action} is not clipped by a scroll ancestor`).toBeNull();
      expect(reach!.minSide, `${state}: ${action} keeps at least 44 CSS px of usable space`).toBeGreaterThanOrEqual(44);
      expect(reach!.hitTest, `${state}: ${action} owns its own hit target`).toBe(true);
    }
  }
}

/** The techniques that scroll independently still yield a usable target once scrolled into view. */
async function expectScrolledTechniquesUsable(page: Page, actions: readonly string[], state: string): Promise<void> {
  for (const action of actions) {
    const button = page.locator(panelButton(action));
    await button.scrollIntoViewIfNeeded();
    const measured = await measureButtons(page, [action]);
    const reach = measured[action]!;
    expect(reach.visible, `${state}: ${action} renders after the scroll`).toBe(true);
    expect(reach.minSide, `${state}: scrolled ${action} keeps at least 44 CSS px of usable space`).toBeGreaterThanOrEqual(44);
    expect(reach.hitTest, `${state}: scrolled ${action} owns its own hit target`).toBe(true);
  }
}

/** Several real fingers through Chrome's touch pipeline; every finger stays down until lifted. */
function fingers(page: Page, cdp: CDPSession): {
  press(...selectors: string[]): Promise<void>;
  liftAll(): Promise<void>;
} {
  const held: { x: number; y: number; id: number }[] = [];
  let nextId = 1;
  const centre = async (selector: string): Promise<{ x: number; y: number }> => {
    const box = await page.locator(selector).boundingBox();
    expect(box, `${selector} has a box`).not.toBeNull();
    return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  };
  const send = (type: 'touchStart' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  return {
    async press(...selectors) {
      for (const selector of selectors) {
        const point = { ...(await centre(selector)), id: nextId++ };
        await send('touchStart', [...held, point]);
        held.push(point);
      }
    },
    async liftAll() {
      await send('touchEnd', [...held]);
      held.length = 0;
    },
  };
}

/** The propped sweep as a real chord: Down and the relative Back held at the Front Leg tap. */
async function sweepByTouch(page: Page): Promise<boolean> {
  const cdp = await page.context().newCDPSession(page);
  const touch = fingers(page, cdp);
  await touch.press(panelButton('down'));
  await page.clock.runFor(140);
  await touch.press(panelButton('left'));
  await page.clock.runFor(80);
  await touch.press(panelButton('leadKick'));
  await page.clock.runFor(80);
  await touch.liftAll();
  for (let i = 0; i < 40; i++) {
    await page.clock.runFor(50);
    if ((await attr(page, 'player-action')) === 'officerSweep') return true;
  }
  return false;
}

async function finishAction(page: Page): Promise<void> {
  for (let i = 0; i < 120 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(25);
}

/** Loads practice and leaves a running Free Practice session with the Officer driven. */
async function openFreeOfficer(page: Page, locale: 'ru' | 'en'): Promise<void> {
  await page.addInitScript(value => localStorage.setItem('mu-boxer.locale', value), locale);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/practice.html?renderScale=0.25`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  await page.locator('#pause').tap();
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').tap();
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 20_000 });
  await page.locator('#pause').tap();
  await page.locator('#practice-free-setup [data-player=officer]').tap();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'officer', { timeout: 20_000 });
  // The kept-open setup (#1009): the selection stays in the pause; the helper's
  // postcondition is a running session, so one explicit resume follows.
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').tap();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(600);
}

/** Launches the CPU versus with the touch seat driving the Officer and waits for the fight. */
async function openVersusOfficer(page: Page, locale: 'ru' | 'en'): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false },
  }));
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').tap();
  await page.locator('#versus-mode-cpu').tap();
  await page.locator('#versus-seat-p1').tap();
  await page.locator('#versus-card-officer').tap();
  await page.locator('#versus-ready-p1').tap();
  // Keep the guided input sequence in a neutral exchange with the standing dummy.
  await chooseCpuOpponent(page, 'boxer', { touch: true });
  await confirmArenaStep(page, { touch: true });
  for (let i = 0; i < 100 && (await arena(page).getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

/** The guide rows of one shell read in full inside their card: no sideways escape anywhere. */
async function expectGuideRowsRead(page: Page, shell: 'practice' | 'versus', state: string): Promise<void> {
  const list = page.locator(shell === 'practice' ? '#practice-free-guide-list' : '#versus-guide-list');
  await expect(list).toBeVisible();
  const rows = shell === 'practice' ? list.locator('.practice-free-guide-item') : list.locator('li');
  const count = await rows.count();
  expect(count, `${state}: the guide lists rows`).toBeGreaterThan(0);
  for (let index = 0; index < count; index++) {
    const target = rows.nth(index);
    // The reader brings the row fully into the pause card's scroll area; a
    // minimal bring-partially-into-view can leave it straddling the edge on
    // the 200% zoom viewport (#1009's reserved action row).
    await target.evaluate(item => item.scrollIntoView({ block: 'center' }));
    const fit = await target.evaluate(item => {
      const card = item.closest<HTMLElement>('#pause-card')!;
      const row = item.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      const cardStyle = getComputedStyle(card);
      const inner = {
        left: cardRect.left + parseFloat(cardStyle.borderLeftWidth) + parseFloat(cardStyle.paddingLeft),
        right: cardRect.right - parseFloat(cardStyle.borderRightWidth) - parseFloat(cardStyle.paddingRight),
      };
      return {
        text: `${item.firstElementChild!.textContent} :: ${item.lastElementChild!.textContent}`,
        rowLeft: row.left, rowRight: row.right, innerLeft: inner.left, innerRight: inner.right,
        rowTop: row.top, rowBottom: row.bottom,
        cardTop: cardRect.top + parseFloat(cardStyle.borderTopWidth),
        cardBottom: cardRect.bottom - parseFloat(cardStyle.borderBottomWidth),
        cardScroll: `${card.scrollWidth}/${card.clientWidth}`,
        docScroll: `${document.documentElement.scrollWidth}/${innerWidth}`,
      };
    });
    expect(fit.rowLeft, `${state}: "${fit.text}" starts inside the card`).toBeGreaterThanOrEqual(fit.innerLeft - 0.5);
    expect(fit.rowRight, `${state}: "${fit.text}" ends inside the card`).toBeLessThanOrEqual(fit.innerRight + 0.5);
    expect(fit.rowTop, `${state}: "${fit.text}" is below the card's top edge`).toBeGreaterThanOrEqual(fit.cardTop - 0.5);
    expect(fit.rowBottom, `${state}: "${fit.text}" is above the card's bottom edge`).toBeLessThanOrEqual(fit.cardBottom + 0.5);
    expect(Number(fit.cardScroll.split('/')[0]!), `${state}: "${fit.text}" leaves the card without horizontal scroll`)
      .toBeLessThanOrEqual(Number(fit.cardScroll.split('/')[1]!) + 1);
    // The game host keeps the pre-existing global body floor (src/style.css:
    // body { min-width: 320px }), so a sub-320px viewport pans instead of
    // growing the layout beyond that floor; the practice page has no floor.
    expect(Number(fit.docScroll.split('/')[0]!), `${state}: "${fit.text}" keeps the document within the viewport or the body floor`)
      .toBeLessThanOrEqual(Math.max(Number(fit.docScroll.split('/')[1]!), 320) + 1);
  }
}

const sizes = [
  { id: '320x568', width: 320, height: 568 },
  { id: '390x844', width: 390, height: 844 },
  { id: '844x390', width: 844, height: 390 },
] as const;

test.describe('free practice touch routes', () => {
  test.use({ hasTouch: true });

  for (const size of sizes) {
    test(`the Officer panel keeps every command group co-visible and the sweep fires (${size.id})`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
      test.setTimeout(240_000);
      await page.setViewportSize({ width: size.width, height: size.height });
      await openFreeOfficer(page, 'ru');

      // The metadata wiring: a chord row's buttons carry the pin, direct rows do not.
      expect(await page.locator(panelButton('leadKick')).getAttribute('data-touch-chord')).toBe('true');
      expect(await page.locator(panelButton('shot')).getAttribute('data-touch-chord')).toBe('false');

      await expectGroupsCovisible(page, 'officer', `free ${size.id}`);
      await page.screenshot({ path: info.outputPath(`free-fighting-${size.id}-ru.png`) });

      // The advertised sweep fires from the real chord at the panel's rest state.
      expect(await sweepByTouch(page), `free ${size.id}: the touch chord starts the sweep`).toBe(true);
      await finishAction(page);

      // The guide reads in full and the pause stays exitable after the scroll.
      await page.locator('#pause').tap();
      await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
      await page.locator('#practice-free-guide').tap();
      await expect(page.locator('#practice-free-guide-list')).toBeVisible();
      await expectGuideRowsRead(page, 'practice', `free guide ${size.id} ru`);
      await page.screenshot({ path: info.outputPath(`free-guide-${size.id}-ru.png`) });
      await page.locator('#resume').tap();
      await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
      await page.locator('#pause').tap();
      await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
      const restart = page.locator('#pause-restart');
      const reachable = await restart.evaluate(button => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      });
      expect(reachable, `free ${size.id}: the touch pad stays behind pause`).toBe(true);
      await page.screenshot({ path: info.outputPath('verification-evidence', 'practice', `free-paused-${size.id}-ru.png`) });
      await restart.tap();
      for (let i = 0; i < 100 && (await attr(page, 'phase')) !== 'fighting'; i++) await page.clock.runFor(100);
      await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

      // Rotating the already-open game keeps the same contract on the other axis.
      await page.setViewportSize({ width: size.height, height: size.width });
      await page.clock.runFor(200);
      await expectGroupsCovisible(page, 'officer', `free rotated ${size.height}x${size.width}`);
      expect(await sweepByTouch(page), `free rotated ${size.height}x${size.width}: the touch chord starts the sweep`).toBe(true);
      await finishAction(page);
      await page.screenshot({ path: info.outputPath(`free-rotated-${size.height}x${size.width}-ru.png`) });

      // The techniques that scroll independently still yield usable targets.
      await expectScrolledTechniquesUsable(page, ['shot', 'shotDown', 'dogSummon'], `free rotated ${size.height}x${size.width}`);
    });
  }

  test('the English guide rows wrap inside the card (390x844)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await openFreeOfficer(page, 'en');
    await page.locator('#pause').tap();
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    await page.locator('#practice-free-guide').tap();
    await expectGuideRowsRead(page, 'practice', 'free guide 390x844 en');
    await page.screenshot({ path: info.outputPath('free-guide-390x844-en.png') });
  });

  test('the shared row reads in full at the 200% zoom viewport (160x284)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(240_000);
    // 320x568 at 200% UI text/zoom leaves about half the CSS pixels.
    await page.setViewportSize({ width: 160, height: 284 });
    await openFreeOfficer(page, 'ru');
    await page.locator('#pause').tap();
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    await page.locator('#practice-free-guide').tap();
    await expectGuideRowsRead(page, 'practice', 'free guide 160x284 ru');
    await page.screenshot({ path: info.outputPath('free-guide-160x284-ru.png') });
    await page.locator('#resume').tap();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  });
});

test.describe('versus touch routes', () => {
  test.use({ hasTouch: true });

  for (const size of sizes) {
    test(`the Officer panel keeps every command group co-visible and the sweep fires (${size.id})`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
      test.setTimeout(240_000);
      await page.setViewportSize({ width: size.width, height: size.height });
      await openVersusOfficer(page, 'ru');

      expect(await page.locator(panelButton('leadKick')).getAttribute('data-touch-chord')).toBe('true');
      expect(await page.locator(panelButton('shot')).getAttribute('data-touch-chord')).toBe('false');

      await expectGroupsCovisible(page, 'officer', `versus ${size.id}`);
      await page.screenshot({ path: info.outputPath(`versus-fighting-${size.id}-ru.png`) });

      expect(await sweepByTouch(page), `versus ${size.id}: the touch chord starts the sweep`).toBe(true);
      await finishAction(page);

      // Pause, read the guide in full, resume, then leave through the menu exit.
      await page.locator('#pause').tap();
      await page.locator('#pause-guide').tap();
      await page.locator('#versus-guide-p1').tap();
      await expectGuideRowsRead(page, 'versus', `versus guide ${size.id} ru`);
      await page.screenshot({ path: info.outputPath(`versus-guide-${size.id}-ru.png`) });
      await page.locator('#versus-guide-back').tap();
      await page.locator('#resume').tap();
      await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });

      // Rotating the already-open game keeps the same contract on the other axis.
      await page.setViewportSize({ width: size.height, height: size.width });
      await page.clock.runFor(200);
      await expectGroupsCovisible(page, 'officer', `versus rotated ${size.height}x${size.width}`);
      expect(await sweepByTouch(page), `versus rotated ${size.height}x${size.width}: the touch chord starts the sweep`).toBe(true);
      await finishAction(page);
      await page.screenshot({ path: info.outputPath(`versus-rotated-${size.height}x${size.width}-ru.png`) });

      // The techniques that scroll independently still yield usable targets.
      await expectScrolledTechniquesUsable(page, ['shot', 'shotDown', 'dogSummon'], `versus rotated ${size.height}x${size.width}`);

      await page.locator('#pause').tap();
      await page.locator('#versus-quit').tap();
      await expect(page.locator('#menu')).toBeVisible({ timeout: 20_000 });
    });
  }

  test('the English guide rows wrap inside the card (320x568)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 320, height: 568 });
    await openVersusOfficer(page, 'en');
    await page.locator('#pause').tap();
    await page.locator('#pause-guide').tap();
    await page.locator('#versus-guide-p1').tap();
    await expectGuideRowsRead(page, 'versus', 'versus guide 320x568 en');
    await page.screenshot({ path: info.outputPath('versus-guide-320x568-en.png') });
  });

  test('the shared row reads in full at the 200% zoom viewport (195x422)', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(240_000);
    // 390x844 at 200% UI text/zoom leaves about half the CSS pixels.
    await page.setViewportSize({ width: 195, height: 422 });
    await openVersusOfficer(page, 'ru');
    await page.locator('#pause').tap();
    await page.locator('#pause-guide').tap();
    await page.locator('#versus-guide-p1').tap();
    await expectGuideRowsRead(page, 'versus', 'versus guide 195x422 ru');
    await page.screenshot({ path: info.outputPath('versus-guide-195x422-ru.png') });
    await page.locator('#versus-guide-back').tap();
    await page.locator('#resume').tap();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  });
});
