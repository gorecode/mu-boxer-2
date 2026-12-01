import { expect, test, type Page } from '@playwright/test';

/**
 * The shared A/B lab shell (#136): one stylesheet for the camera, lighting and
 * getup pages, with the per-lab values kept as explicit overrides. These checks
 * cover the layout/visibility/focus contract and prove the shell rules are
 * loaded from the shared file rather than repeated in each lab's CSS.
 */

interface Lab {
  id: 'camera' | 'getup' | 'lighting';
  url: string;
  ready: string;
}

const labs: Lab[] = [
  { id: 'camera', url: './camera-lab.html?scenario=strikes', ready: '#baseline' },
  { id: 'getup', url: './getup-lab.html?scenario=wake', ready: '#experiment' },
  { id: 'lighting', url: './lighting-lab.html?scenario=jabs', ready: '#baseline' },
];

const shellSelectors = ['.masthead', '.lead', '.controls', '.views', '.lab-hud', '.notes', 'footer'];

async function open(page: Page, lab: Lab): Promise<void> {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(lab.url);
  await expect(page.locator(lab.ready)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
}

/** Every style rule selector in the page, flattened out of media queries. */
async function selectors(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const walk = (rules: CSSRuleList): void => {
      for (const rule of Array.from(rules)) {
        const text = (rule as CSSStyleRule).selectorText;
        if (typeof text === 'string') found.push(text);
        const nested = (rule as CSSGroupingRule).cssRules;
        if (nested) walk(nested);
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      try { walk(sheet.cssRules); } catch { /* a cross-origin sheet is not part of the page */ }
    }
    return found;
  });
}

const parts = (selector: string): string[] => selector.split(',').map((part) => part.replace(/\s+/g, ' ').trim());

test('the shared shell is loaded once for all three labs and keeps their differences', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the shell contract does not depend on the device profile');
  for (const lab of labs) {
    await open(page, lab);
    const rules = await selectors(page);
    const all = rules.flatMap(parts);
    for (const expected of [':where(.lab-page) .masthead', ':where(.lab-page) .controls', ':where(.lab-page) .frame', ':where(.lab-page) .lab-hud', ':where(.lab-page) .view-alt .frame']) {
      expect(all, `${lab.id}: ${expected} comes from the shared shell`).toContain(expected);
    }
    // The shell selectors are not repeated unscoped in a lab's own file.
    for (const bare of shellSelectors) expect(all, `${lab.id}: unscoped ${bare}`).not.toContain(bare);

    const shell = await page.evaluate(() => {
      const computed = (selector: string): CSSStyleDeclaration => getComputedStyle(document.querySelector(selector)!);
      const root = computed('.lab-page');
      const masthead = computed('.masthead');
      const controls = computed('.controls');
      const frame = computed('.frame');
      const altFrame = computed('.view-alt .frame');
      const hud = computed('.lab-hud');
      const notes = computed('.notes');
      const footer = computed('footer');
      const altCaption = computed('.view-alt figcaption b');
      const altMeta = computed('.view-alt .meta span:first-child');
      return {
        root: { maxWidth: root.maxWidth, paddingLeft: root.paddingLeft, paddingBottom: root.paddingBottom },
        body: { margin: computed('body').margin, background: computed('body').backgroundImage },
        colorScheme: getComputedStyle(document.documentElement).colorScheme,
        masthead: { minHeight: masthead.minHeight, display: masthead.display, justify: masthead.justifyContent },
        controls: { display: controls.display, wrap: controls.flexWrap, border: controls.borderBottomWidth, gap: controls.gap },
        frame: { ratio: frame.aspectRatio, border: frame.borderTopColor, shadow: frame.boxShadow },
        altFrame: { border: altFrame.borderTopColor, shadow: altFrame.boxShadow },
        hud: { position: hud.position, columns: hud.gridTemplateColumns.split(' ').length, filter: hud.filter },
        notes: { display: notes.display, columns: notes.gridTemplateColumns.split(' ').length },
        footer: { display: footer.display, justify: footer.justifyContent },
        altCaption: altCaption.color,
        altMeta: altMeta.color,
      };
    });
    expect(shell.root).toEqual({ maxWidth: '1680px', paddingLeft: '34px', paddingBottom: '26px' });
    expect(shell.body.margin).toBe('0px');
    expect(shell.body.background).toContain('radial-gradient');
    expect(shell.colorScheme).toBe('dark');
    expect(shell.masthead).toEqual({ minHeight: '76px', display: 'flex', justify: 'space-between' });
    expect(shell.controls).toEqual({ display: 'flex', wrap: 'wrap', border: '1px', gap: '10px 18px' });
    expect(shell.frame.ratio).toBe('16 / 9');
    expect(shell.frame.border).toBe('rgb(104, 71, 74)');
    expect(shell.altFrame.border).toBe('rgb(167, 107, 90)');
    expect(shell.hud.position).toBe('absolute');
    expect(shell.hud.columns).toBe(3);
    expect(shell.hud.filter).toContain('drop-shadow');
    expect(shell.notes).toEqual({ display: 'grid', columns: 3 });
    expect(shell.footer).toEqual({ display: 'flex', justify: 'space-between' });
    expect(shell.altCaption).toBe('rgb(240, 164, 127)');
    expect(shell.altMeta).toBe('rgb(232, 171, 137)');
    expect(await page.locator('.lab-page').count()).toBe(1);
    await expect(page.locator('#retry')).toBeHidden();

    // Per-lab values survive as explicit overrides, not as copied files.
    const labValues = await page.evaluate(() => {
      const width = (selector: string): string => getComputedStyle(document.querySelector(selector)!).width;
      const minWidth = (selector: string): string => getComputedStyle(document.querySelector(selector)!).minWidth;
      return {
        ranges: Array.from(document.querySelectorAll<HTMLInputElement>('.control:not(.seek-control) input[type="range"]')).map((input) => getComputedStyle(input).width),
        seek: width('.seek-control input[type="range"]'),
        outputs: Array.from(document.querySelectorAll<HTMLOutputElement>('.control:not(.seek-control) output')).map((output) => getComputedStyle(output).minWidth),
        checkPadding: getComputedStyle(document.querySelector('.check')!).paddingTop,
        selectOpacity: getComputedStyle(document.querySelector('.control select')!).opacity,
        seekMinWidth: minWidth('.seek-control input[type="range"]'),
      };
    });
    if (lab.id === 'getup') {
      expect(labValues.ranges.every((width) => width === '110px')).toBe(true);
      expect(labValues.seek).toBe('170px');
      expect(labValues.outputs.every((width) => width === '50px')).toBe(true);
      expect(labValues.checkPadding).toBe('8px');
    } else {
      expect(labValues.ranges.every((width) => width === '120px')).toBe(true);
      expect(labValues.seek).toBe('170px');
      expect(labValues.outputs.every((width) => width === '44px')).toBe(true);
      expect(labValues.checkPadding).toBe('0px');
    }
    expect(labValues.selectOpacity).toBe('1');
  }
});

test('focus and disabled states keep the shell colours on every lab', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the state colours do not depend on the device profile');
  for (const lab of labs) {
    await open(page, lab);
    await page.locator('#scenario').focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('#play')).toBeFocused();
    const focus = await page.evaluate(() => {
      const style = getComputedStyle(document.querySelector('#play')!);
      return { width: style.outlineWidth, style: style.outlineStyle, color: style.outlineColor, offset: style.outlineOffset };
    });
    expect(focus).toEqual({ width: '2px', style: 'solid', color: 'rgb(249, 191, 134)', offset: '3px' });

    const disabled = await page.evaluate(() => {
      const play = document.querySelector<HTMLButtonElement>('#play')!;
      play.disabled = true;
      const style = getComputedStyle(play);
      return { opacity: style.opacity, cursor: style.cursor };
    });
    expect(disabled).toEqual({ opacity: '0.45', cursor: 'wait' });

    if (lab.id === 'getup') {
      await page.locator('#manual').check();
      const select = await page.evaluate(() => {
        const element = document.querySelector<HTMLSelectElement>('#scenario')!;
        return { disabled: element.disabled, opacity: getComputedStyle(element).opacity };
      });
      expect(select).toEqual({ disabled: true, opacity: '0.5' });
      await expect(page.locator('#swap')).toBeVisible();
    }
    if (lab.id === 'lighting') {
      const presets = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLButtonElement>('.presets button')).map((button) => {
        const style = getComputedStyle(button);
        return { pressed: button.getAttribute('aria-pressed'), background: style.backgroundColor, color: style.color, left: style.borderLeftWidth };
      }));
      expect(presets.map((preset) => preset.left)).toEqual(['1px', '0px', '0px']);
      const selected = presets.find((preset) => preset.pressed === 'true')!;
      expect(selected.background).toBe('rgb(237, 153, 118)');
      expect(selected.color).toBe('rgb(36, 21, 27)');
    }
  }
});

test('portrait and landscape layouts keep both panes reachable without overflow', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the explicit viewports do not depend on the device profile');
  for (const lab of labs) {
    await open(page, lab);
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      const layout = await page.evaluate(() => {
        const views = document.querySelector<HTMLElement>('.views')!;
        const panes = Array.from(document.querySelectorAll<HTMLElement>('.views .view'));
        const rect = (element: Element) => element.getBoundingClientRect();
        const controls = Array.from(document.querySelectorAll<HTMLElement>('.controls .control, .controls button'));
        return {
          scrollWidth: document.documentElement.scrollWidth,
          width: innerWidth,
          columns: getComputedStyle(views).gridTemplateColumns.split(' ').length,
          panes: panes.map((pane) => ({ frame: rect(pane.querySelector('.frame')!), caption: rect(pane.querySelector('figcaption b')!) })),
          clipped: controls.filter((control) => rect(control).right > innerWidth + .5 || rect(control).left < -.5).map((control) => control.id || control.textContent),
          masthead: getComputedStyle(document.querySelector('.masthead')!).minHeight,
          chapter: getComputedStyle(document.querySelector('.chapter')!).display,
          back: rect(document.querySelector('.back')!),
          touch: getComputedStyle(document.querySelector('.touch-controls') ?? document.body).display,
        };
      });
      expect(layout.scrollWidth, `${lab.id} ${viewport.width}: no horizontal overflow`).toBeLessThanOrEqual(layout.width);
      expect(layout.columns, `${lab.id} ${viewport.width}: one column`).toBe(1);
      expect(layout.panes.length).toBe(2);
      for (const pane of layout.panes) {
        expect(pane.frame.width).toBeGreaterThan(300);
        expect(pane.frame.height).toBeGreaterThan(160);
        expect(pane.caption.height).toBeGreaterThan(0);
      }
      expect(layout.panes[1]!.frame.y, `${lab.id} ${viewport.width}: second pane below the first`).toBeGreaterThan(layout.panes[0]!.frame.y + layout.panes[0]!.frame.height - 2);
      expect(layout.clipped, `${lab.id} ${viewport.width}: no clipped control`).toEqual([]);
      expect(layout.back.width).toBeGreaterThan(0);
      if (viewport.width === 390) {
        expect(layout.masthead).toBe('58px');
        expect(layout.chapter).toBe('none');
      }
      if (lab.id === 'getup') expect(layout.touch, `${lab.id} ${viewport.width}: the manual touch panel stays available`).toBe('flex');
      // Both panes remain reachable by scrolling at the short landscape height.
      await page.locator('.view').nth(1).scrollIntoViewIfNeeded();
      const box = await page.locator('.view').nth(1).locator('.frame').boundingBox();
      expect(box!.height).toBeGreaterThan(0);
      expect(box!.y).toBeLessThan(viewport.height);
    }
  }
});
