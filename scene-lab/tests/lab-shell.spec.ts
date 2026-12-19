import { expect, test, type Page } from '@playwright/test';

/**
 * The shared A/B lab shell (#136/#160): one stylesheet for the camera, lighting
 * and getup pages, with the per-lab values kept as explicit overrides. These
 * checks cover the compare-workspace geometry, the honest A/B switch and the
 * settings panel, and prove the shell rules are loaded from the shared file
 * rather than repeated in each lab's CSS.
 */

interface Lab {
  id: 'camera' | 'getup' | 'lighting';
  url: string;
  ready: string;
  baseline: string;
  alt: string;
  title: string;
}

const labs: Lab[] = [
  { id: 'camera', url: './camera-lab.html?scenario=strikes', ready: '#baseline', baseline: '#baseline', alt: '#camera', title: 'Лаборатория камеры' },
  { id: 'getup', url: './getup-lab.html?scenario=wake', ready: '#experiment', baseline: '#baseline', alt: '#experiment', title: 'Момент подъёма' },
  { id: 'lighting', url: './lighting-lab.html?scenario=jabs', ready: '#baseline', baseline: '#baseline', alt: '#lit', title: 'Лаборатория света' },
];

const shellSelectors = ['.masthead', '.lead', '.controls', '.views', '.lab-hud'];

async function open(page: Page, lab: Lab, viewport?: { width: number; height: number }): Promise<void> {
  if (viewport) await page.setViewportSize(viewport);
  await page.clock.install({ time: new Date('2026-12-01T09:00:00Z') });
  await page.goto(lab.url);
  await expect(page.locator(lab.ready)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await page.clock.runFor(120);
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

interface Layout {
  viewport: { width: number; height: number };
  scrollWidth: number;
  switchVisible: boolean;
  panes: { visible: boolean; frame: { x: number; y: number; width: number; height: number; right: number; bottom: number }; view: { x: number; y: number; width: number; height: number; right: number; bottom: number } }[];
  panel: { open: boolean; display: string; rect: { x: number; y: number; width: number; height: number; right: number; bottom: number } | null; body: { client: number; scroll: number; scrollTop: number } | null } | null;
  back: { x: number; y: number; width: number; height: number; right: number; bottom: number } | null;
  transport: { y: number; height: number } | null;
  tweak: { y: number; height: number } | null;
  status: { y: number; height: number } | null;
  clipped: string[];
}

async function layout(page: Page): Promise<Layout> {
  return page.evaluate(() => {
    const rect = (element: Element | null) => {
      if (!element) return null;
      const r = element.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
    };
    const panel = document.querySelector<HTMLDetailsElement>('.lab-panel');
    const body = panel?.querySelector<HTMLElement>('.lab-panel-body') ?? null;
    const controls = Array.from(document.querySelectorAll<HTMLElement>('.controls .control, .controls button, .lab-panel summary, .ab-switch label'));
    return {
      viewport: { width: innerWidth, height: innerHeight },
      scrollWidth: document.documentElement.scrollWidth,
      switchVisible: (() => { const s = document.querySelector<HTMLElement>('.ab-switch'); return !!s && getComputedStyle(s).display !== 'none'; })(),
      panes: Array.from(document.querySelectorAll<HTMLElement>('.views .view')).map((view) => ({
        visible: getComputedStyle(view).visibility !== 'hidden',
        frame: rect(view.querySelector('.frame'))!,
        view: rect(view)!,
      })),
      panel: panel ? {
        open: panel.open,
        display: getComputedStyle(panel).display,
        rect: rect(panel),
        body: body ? { client: body.clientHeight, scroll: body.scrollHeight, scrollTop: body.scrollTop } : null,
      } : null,
      back: rect(document.querySelector('.back')),
      transport: rect(document.querySelector('.lab-transport')),
      tweak: rect(document.querySelector('.lab-tweak')),
      status: rect(document.querySelector('#status')),
      clipped: controls.filter((element) => {
        const r = element.getBoundingClientRect();
        const panelRect = panel?.getBoundingClientRect();
        if (!r.width) return false;
        if (r.left < -0.5 || r.right > innerWidth + 0.5) return true;
        return !!panelRect && element.closest('.lab-panel') !== null && (r.left < panelRect.left - .5 || r.right > panelRect.right + .5);
      }).map((element) => element.id || element.textContent?.trim().slice(0, 30) || element.className),
    };
  });
}

test('the shared shell is loaded once for all three labs and keeps their differences', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the shell contract does not depend on the device profile');
  // Three full labs load their art and measure layout in one test; the default
  // budget is too tight for the software-rendered CI runner.
  test.setTimeout(180_000);
  for (const lab of labs) {
    await open(page, lab, { width: 1600, height: 900 });
    const rules = await selectors(page);
    const all = rules.flatMap(parts);
    for (const expected of [
      ':where(.lab-page) .masthead', ':where(.lab-page) .lead', ':where(.lab-page) .controls',
      ':where(.lab-page) .lab-workspace', ':where(.lab-page) .lab-panel', ':where(.lab-page) .ab-switch',
      ':where(.lab-page) .lab-transport', ':where(.lab-page) .lab-tweak',
      ':where(.lab-page) .frame', ':where(.lab-page) .lab-hud', ':where(.lab-page) .view-alt .frame',
    ]) {
      expect(all, `${lab.id}: ${expected} comes from the shared shell`).toContain(expected);
    }
    // The shell selectors are not repeated unscoped in a lab's own file.
    for (const bare of shellSelectors) expect(all, `${lab.id}: unscoped ${bare}`).not.toContain(bare);

    // Static essays, slogans and service footers are gone; the tool name and its operations stay.
    await expect(page.locator('.lead h1'), `${lab.id}: the tool name stays`).toHaveText(lab.title);
    for (const removed of ['.notes', 'footer', '.lab-about', '#scenario-note', '.lead h1 em']) {
      expect(await page.locator(removed).count(), `${lab.id}: ${removed} is gone`).toBe(0);
    }

    const shell = await page.evaluate(() => {
      const computed = (selector: string): CSSStyleDeclaration => getComputedStyle(document.querySelector(selector)!);
      const root = computed('.lab-page');
      const lead = computed('.lead');
      const controls = computed('.controls');
      const frame = computed('.frame');
      const altFrame = computed('.view-alt .frame');
      const hud = computed('.lab-hud');
      const panel = computed('.lab-panel');
      const switchStyle = computed('.ab-switch');
      const workspace = computed('.lab-workspace');
      const altCaption = computed('.view-alt figcaption b');
      const altMeta = computed('.view-alt .meta span:first-child');
      return {
        root: { maxWidth: root.maxWidth, paddingLeft: root.paddingLeft, paddingBottom: root.paddingBottom },
        body: { margin: computed('body').margin, background: computed('body').backgroundImage },
        colorScheme: getComputedStyle(document.documentElement).colorScheme,
        masthead: { minHeight: computed('.masthead').minHeight, display: computed('.masthead').display, justify: computed('.masthead').justifyContent },
        lead: { display: lead.display, padding: lead.padding, border: lead.borderBottomWidth },
        controls: { display: controls.display, wrap: controls.flexWrap, gap: controls.gap },
        transport: { border: computed('.lab-transport').borderBottomWidth },
        tweak: { border: computed('.lab-tweak').borderBottomWidth },
        workspace: { display: workspace.display, columns: workspace.gridTemplateColumns.split(' ').length },
        panel: { display: panel.display, position: panel.position, maxHeight: panel.maxHeight },
        switchStyle: { display: switchStyle.display },
        frame: { ratio: frame.aspectRatio, border: frame.borderTopColor, shadow: frame.boxShadow },
        altFrame: { border: altFrame.borderTopColor, shadow: altFrame.boxShadow },
        hud: { position: hud.position, columns: hud.gridTemplateColumns.split(' ').length, filter: hud.filter },
        altCaption: altCaption.color,
        altMeta: altMeta.color,
      };
    });
    expect(shell.root).toEqual({ maxWidth: '1680px', paddingLeft: '34px', paddingBottom: '26px' });
    expect(shell.body.margin).toBe('0px');
    expect(shell.body.background).toContain('radial-gradient');
    expect(shell.colorScheme).toBe('dark');
    expect(shell.masthead).toEqual({ minHeight: '76px', display: 'flex', justify: 'space-between' });
    expect(shell.lead.display).toBe('block');
    expect(shell.lead.border).toBe('1px');
    expect(shell.controls).toEqual({ display: 'flex', wrap: 'wrap', gap: '10px 18px' });
    expect(shell.transport.border).toBe('0px');
    expect(shell.tweak.border).toBe('1px');
    expect(shell.workspace).toEqual({ display: 'grid', columns: 2 });
    expect(shell.panel.position).toBe('sticky');
    expect(shell.switchStyle.display).toBe('none');
    expect(shell.frame.ratio).toBe('16 / 9');
    expect(shell.frame.border).toBe('rgb(104, 71, 74)');
    expect(shell.altFrame.border).toBe('rgb(167, 107, 90)');
    expect(shell.hud.position).toBe('absolute');
    expect(shell.hud.columns).toBe(3);
    expect(shell.hud.filter).toContain('drop-shadow');
    expect(shell.altCaption).toBe('rgb(240, 164, 127)');
    expect(shell.altMeta).toBe('rgb(232, 171, 137)');
    expect(await page.locator('.lab-page').count()).toBe(1);
    await expect(page.locator('#retry')).toBeHidden();

    // Per-lab values survive as explicit overrides, not as copied files.
    const labValues = await page.evaluate(() => {
      const width = (selector: string): string => getComputedStyle(document.querySelector(selector)!).width;
      return {
        tweakRange: document.querySelector('.lab-tweak input[type="range"]')?.getBoundingClientRect().width ?? null,
        seek: width('.seek-control input[type="range"]'),
        outputs: Array.from(document.querySelectorAll<HTMLOutputElement>('.control output')).map((output) => getComputedStyle(output).minWidth),
        checkPadding: getComputedStyle(document.querySelector('.check')!).paddingTop,
        selectOpacity: getComputedStyle(document.querySelector('.control select')!).opacity,
      };
    });
    if (lab.id === 'getup') {
      expect(labValues.tweakRange).toBe(110);
      expect(labValues.seek).toBe('170px');
      expect(labValues.outputs.every((value) => value === '50px')).toBe(true);
      expect(labValues.checkPadding).toBe('8px');
    } else if (lab.id === 'camera') {
      expect(labValues.tweakRange).toBe(120);
      expect(labValues.seek).toBe('170px');
      expect(labValues.outputs.every((value) => value === '44px')).toBe(true);
      expect(labValues.checkPadding).toBe('0px');
    } else {
      expect(labValues.tweakRange).toBeNull();
      expect(labValues.seek).toBe('170px');
      expect(labValues.outputs.every((value) => value === '44px')).toBe(true);
      expect(labValues.checkPadding).toBe('0px');
    }
    expect(labValues.selectOpacity).toBe('1');
  }
});

test('focus and disabled states keep the shell colours on every lab', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the state colours do not depend on the device profile');
  test.setTimeout(120_000);
  for (const lab of labs) {
    await open(page, lab, { width: 1600, height: 900 });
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

async function setRange(page: Page, selector: string, value: number): Promise<void> {
  await page.locator(selector).evaluate((element, next) => {
    const input = element as HTMLInputElement;
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await page.clock.runFor(40);
}

test('the compare workspace fits the first screen at every acceptance size and the A/B switch shows one honest moment', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the explicit viewports do not depend on the device profile');
  test.setTimeout(180_000);
  const viewports = [
    { name: '320x568', width: 320, height: 568, mode: 'compact' },
    { name: '390x844', width: 390, height: 844, mode: 'compact' },
    { name: '768x1024', width: 768, height: 1024, mode: 'compact' },
    { name: '844x390', width: 844, height: 390, mode: 'wide' },
    { name: '1366x768', width: 1366, height: 768, mode: 'wide' },
    { name: '1920x1080', width: 1920, height: 1080, mode: 'wide' },
  ] as const;

  for (const lab of labs) {
    // The matrix checks static geometry, not motion: one mount per lab serves
    // every acceptance size. Pane visibility and the A/B switch are pure CSS
    // (:has(.ab-alt:checked), wide media query), and the settings panel follows
    // the breakpoint through its own wide.matches logic, so reusing the open
    // page reproduces exactly the state a fresh mount starts from: the radio
    // stays on its checked baseline and no explicit choice has been made.
    await open(page, lab, { width: viewports[0].width, height: viewports[0].height });
    // The lab's own transport pause keeps the running simulation idle while the
    // geometry is read; the longer «ПРОДОЛЖИТЬ» label stays inside the same checks.
    await page.locator('#play').click();
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.clock.runFor(120);
      const state = await layout(page);
      expect(state.scrollWidth, `${lab.id} ${viewport.name}: no horizontal overflow`).toBeLessThanOrEqual(state.viewport.width);
      expect(state.panes.length).toBe(2);
      // The active setting and the transport are above the panes; the compare itself is fully on screen.
      expect(state.transport!.y, `${lab.id} ${viewport.name}: transport above the panes`).toBeLessThan(state.panes[0]!.frame.y);
      expect(state.tweak!.y, `${lab.id} ${viewport.name}: active setting above the panes`).toBeLessThan(state.panes[0]!.frame.y);
      if (viewport.mode === 'compact') {
        expect(state.switchVisible, `${lab.id} ${viewport.name}: the A/B switch is shown`).toBe(true);
        expect(state.panes.filter((pane) => pane.visible).length, `${lab.id} ${viewport.name}: one pane shown`).toBe(1);
        expect(state.panes[0]!.frame.y, `${lab.id} ${viewport.name}: the pane starts below the switch`).toBeGreaterThan(0);
        expect(state.panes[0]!.frame.bottom, `${lab.id} ${viewport.name}: the result is fully on screen`).toBeLessThanOrEqual(viewport.height);
        // Both variants keep exactly the same frame box, so switching does not move the image.
        expect(state.panes[1]!.frame).toEqual(state.panes[0]!.frame);
      } else {
        expect(state.switchVisible, `${lab.id} ${viewport.name}: both panes are shown without a switch`).toBe(false);
        for (const pane of state.panes) {
          expect(pane.visible, `${lab.id} ${viewport.name}: both variants visible`).toBe(true);
          expect(pane.frame.bottom, `${lab.id} ${viewport.name}: pane on screen`).toBeLessThanOrEqual(viewport.height);
          expect(pane.frame.height, `${lab.id} ${viewport.name}: pane keeps 16:9`).toBeCloseTo(pane.frame.width * 9 / 16, 0);
        }
        expect(state.panel!.display).not.toBe('none');
        expect(state.panel!.rect!.x, `${lab.id} ${viewport.name}: settings beside the panes`).toBeGreaterThan(state.panes[1]!.view.right);
        expect(state.panel!.rect!.bottom, `${lab.id} ${viewport.name}: settings stay on screen or scroll inside`).toBeLessThanOrEqual(viewport.height);
      }
      expect(state.clipped, `${lab.id} ${viewport.name}: no clipped control`).toEqual([]);
      expect(state.back!.width).toBeGreaterThan(0);
      expect(state.back!.y).toBeGreaterThanOrEqual(0);
    }
  }
});

test('compact A/B switching keeps the same frame, the same simulation step and works from the keyboard', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the explicit viewport does not depend on the device profile');
  test.setTimeout(120_000);
  const ticks = (lab: Lab): Promise<[string, string]> => page.evaluate(([baseline, alt]) => [
    document.querySelector<HTMLElement>(baseline)?.dataset.tick ?? '',
    document.querySelector<HTMLElement>(alt)?.dataset.tick ?? '',
  ], [lab.baseline, lab.alt] as [string, string]);

  for (const lab of labs) {
    await open(page, lab, { width: 390, height: 844 });
    const before = await ticks(lab);
    expect(before[0], `${lab.id}: both canvases share the simulation step`).toBe(before[1]);
    expect(Number(before[0])).toBeGreaterThan(0);
    const start = await layout(page);
    const baselineFrame = start.panes[0]!.frame;

    // A real pointer click on the visible label, not a forced check of the hidden input.
    await page.locator('.ab-switch .ab-option span').nth(1).click();
    await page.clock.runFor(120);
    const alt = await layout(page);
    expect(alt.panes[1]!.visible, `${lab.id}: the alternative pane is shown`).toBe(true);
    expect(alt.panes[0]!.visible, `${lab.id}: the baseline pane is hidden behind it`).toBe(false);
    expect(alt.panes[1]!.frame, `${lab.id}: switching does not move the image`).toEqual(baselineFrame);
    expect(await page.locator('.ab-switch input').nth(1).isChecked()).toBe(true);
    const after = await ticks(lab);
    expect(after[0], `${lab.id}: the hidden pane keeps the same moment`).toBe(after[1]);
    expect(Number(after[0]), `${lab.id}: time advanced while switching`).toBeGreaterThan(Number(before[0]));

    // The radio group takes arrow keys while the checked input holds focus.
    await page.locator('.ab-switch input:checked').focus();
    await page.keyboard.press('ArrowLeft');
    await page.clock.runFor(80);
    expect(await page.locator('.ab-switch input').first().isChecked(), `${lab.id}: ArrowLeft returns to baseline`).toBe(true);
    expect((await layout(page)).panes[0]!.visible).toBe(true);

    await page.locator('.ab-switch .ab-option span').nth(1).click();
    // The active experiment setting is part of the compare workspace and survives the rotation.
    if (lab.id === 'camera') await setRange(page, '#zoom', 124);
    if (lab.id === 'getup') await setRange(page, '#window', 700);
    if (lab.id === 'lighting') await page.locator('[data-preset="strong"]').click();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.clock.runFor(120);
    const rotated = await layout(page);
    expect(rotated.switchVisible, `${lab.id}: landscape shows both panes`).toBe(false);
    expect(rotated.panes.every((pane) => pane.visible), `${lab.id}: both panes visible after rotation`).toBe(true);
    expect(rotated.panes[1]!.frame.y, `${lab.id}: rotation keeps the panes aligned`).toBeCloseTo(rotated.panes[0]!.frame.y, 0);
    expect(rotated.panes[1]!.frame.height).toBeCloseTo(rotated.panes[0]!.frame.height, 0);
    expect(rotated.panes[1]!.frame.width).toBeCloseTo(rotated.panes[0]!.frame.width, 0);
    expect(await page.locator('.ab-switch input').nth(1).isChecked(), `${lab.id}: the chosen pane survives rotation`).toBe(true);
    if (lab.id === 'camera') expect(await page.locator('#zoom').inputValue()).toBe('124');
    if (lab.id === 'getup') expect(await page.locator('#window').inputValue()).toBe('700');
    if (lab.id === 'lighting') await expect(page.locator('[data-preset="strong"]')).toHaveAttribute('aria-pressed', 'true');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.runFor(120);
    const back = await layout(page);
    expect(back.panes[1]!.visible, `${lab.id}: the chosen pane survives the way back`).toBe(true);
    expect(back.panes[0]!.visible).toBe(false);
    expect(back.panes[0]!.frame.bottom).toBeLessThanOrEqual(844);
    if (lab.id === 'camera') expect(await page.locator('#zoom').inputValue()).toBe('124');
    if (lab.id === 'getup') expect(await page.locator('#window').inputValue()).toBe('700');
    if (lab.id === 'lighting') await expect(page.locator('[data-preset="strong"]')).toHaveAttribute('aria-pressed', 'true');
  }
});

test('opening the settings panel keeps the result on screen and scrolls only the panel', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the explicit viewport does not depend on the device profile');
  test.setTimeout(120_000);
  for (const lab of labs) {
    await open(page, lab, { width: 390, height: 844 });
    const before = await layout(page);
    expect(before.panel!.open, `${lab.id}: the advanced panel starts closed on a phone`).toBe(false);
    await page.locator('.lab-panel > summary').click();
    await page.clock.runFor(60);
    const opened = await layout(page);
    expect(opened.panel!.open, `${lab.id}: the panel opens from its summary`).toBe(true);
    expect(opened.panel!.rect!.bottom, `${lab.id}: the open panel stays on screen`).toBeLessThanOrEqual(844);
    expect(opened.panes[0]!.frame, `${lab.id}: the result does not move`).toEqual(before.panes[0]!.frame);
    expect(opened.panes[0]!.frame.bottom).toBeLessThanOrEqual(844);

    // Focus the last control inside the panel body, then scroll that body only.
    const target = lab.id === 'getup' ? '#rise' : lab.id === 'camera' ? '#boxes' : '#measure';
    await page.locator(target).focus();
    await page.clock.runFor(40);
    const focused = await page.evaluate(() => {
      const body = document.querySelector<HTMLElement>('.lab-panel .lab-panel-body')!;
      const element = document.activeElement as HTMLElement;
      const bodyRect = body.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      return { inside: rect.top >= bodyRect.top - 1 && rect.bottom <= bodyRect.bottom + 1 };
    });
    expect(focused.inside, `${lab.id}: the chosen control is visible in the panel`).toBe(true);
    const scrolled = await page.locator('.lab-panel .lab-panel-body').evaluate((body) => {
      body.scrollTop = body.scrollHeight;
      return { top: body.scrollTop, scroll: body.scrollHeight, client: body.clientHeight };
    });
    if (scrolled.scroll > scrolled.client + 1) expect(scrolled.top, `${lab.id}: the panel body scrolls its own content`).toBeGreaterThan(0);
    expect((await layout(page)).panes[0]!.frame, `${lab.id}: the result stays put while a setting is chosen`).toEqual(before.panes[0]!.frame);

    if (lab.id === 'lighting') {
      // A real key on the focused slider changes the light while the visible result and the frame stay put.
      const intensity = (): Promise<number> => page.evaluate(() => (window as unknown as { lightingLab: { light(): { point: { intensity: number } } } }).lightingLab.light().point.intensity);
      await page.locator('#point-intensity').focus();
      const previous = await intensity();
      await page.keyboard.press('ArrowRight');
      await page.clock.runFor(60);
      expect(await intensity(), 'the light slider changes the live setting').toBeGreaterThan(previous);
      expect((await layout(page)).panes[0]!.frame, 'the result does not move under the slider').toEqual(before.panes[0]!.frame);
    }
  }
});

for (const lab of labs) {
  test(`the ${lab.id} lab keeps the result and the active setting at 200%`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'the viewport is emulated as a doubled browser zoom');
    test.setTimeout(70_000);
    // A 1366×768 window at 200% layout zoom is a 683×384 CSS viewport.
    await open(page, lab, { width: 683, height: 384 });
    const state = await layout(page);
    expect(state.scrollWidth).toBeLessThanOrEqual(state.viewport.width);
    expect(state.panes.length).toBe(2);
    if (state.switchVisible) {
      expect(state.panes.filter((pane) => pane.visible).length, `${lab.id}: one honest pane at 200%`).toBe(1);
    } else {
      expect(state.panes.every((pane) => pane.visible), `${lab.id}: both panes at 200%`).toBe(true);
    }
    for (const pane of state.panes) {
      expect(pane.frame.bottom, `${lab.id}: the 200% result stays on screen`).toBeLessThanOrEqual(384);
      expect(pane.frame.height).toBeCloseTo(pane.frame.width * 9 / 16, 0);
    }
    expect(state.transport!.y).toBeLessThan(state.panes[0]!.frame.y);
    expect(state.tweak!.y).toBeLessThan(state.panes[0]!.frame.y);
    expect(state.clipped).toEqual([]);
  });
}

test('the manual getup lab reveals its touch input with the arena and keeps 44px targets', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the touch layout is checked on the mobile project');
  const lab = labs.find((item) => item.id === 'getup')!;
  await open(page, lab);
  await expect(page.locator('.touch-controls')).toBeHidden();
  await page.locator('.lab-panel > summary').scrollIntoViewIfNeeded();
  await page.locator('.lab-panel > summary').click();
  await page.locator('#manual').check();
  await page.clock.runFor(60);
  await expect(page.locator('.touch-controls')).toBeVisible();
  const down = page.locator('[data-input=down]');
  await down.scrollIntoViewIfNeeded();
  const target = await down.boundingBox();
  expect(target!.width).toBeGreaterThanOrEqual(44);
  expect(target!.height).toBeGreaterThanOrEqual(44);
  const frame = (await page.locator('.view .frame').first().boundingBox())!;
  expect(frame.y, 'the arena stays visible with the touch input').toBeLessThan(await page.evaluate(() => innerHeight));
  expect(frame.y + frame.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight));
  for (const label of await page.locator('.ab-switch .ab-option span').all()) {
    const size = (await label.boundingBox())!;
    expect(size.height).toBeGreaterThanOrEqual(44);
    expect(size.width).toBeGreaterThanOrEqual(44);
  }
  const summary = (await page.locator('.lab-panel > summary').boundingBox())!;
  expect(summary.height).toBeGreaterThanOrEqual(44);
});
