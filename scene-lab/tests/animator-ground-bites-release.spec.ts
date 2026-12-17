import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { installPad, press, type PadWindow } from './gamepad-helpers.ts';

/**
 * #908 release evidence: the public Practice route answers the plain Light
 * press with the Animator's standing bite and Down + Light with the crouching
 * bite, by keyboard, by real touch and by the shared pad mapping; the move
 * guide names both commands; and the contact zone of the snapped jaw matches
 * the actual fangs read back from the real fight Canvas.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-908');
const practice = `${harness.previewBase}/practice.html?renderScale=1`;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string, target = arena(page)): Promise<string> => (await target.getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

interface LedgerRecord {
  key: string; index: number; id: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  teeth?: { window: number[]; components: number; pixels: number; forwardMin: number; forwardMax: number; bottom: number; top: number };
  jaw?: { left: number; bottom: number; right: number; top: number };
}
const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-ground-bites-v3/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];

/** The measured fangs may drift by the renderer's own resampling of the scaled cel. */
const TOLERANCE = 10;
const GROUND = 820;

test.use({ video: 'off' });
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

async function canvasPng(page: Page): Promise<Buffer> {
  const data = await page.evaluate(() => document.querySelector<HTMLCanvasElement>('#arena')!.toDataURL('image/png'));
  return Buffer.from(data.split(',')[1]!, 'base64');
}

async function saveCanvas(page: Page, name: string): Promise<void> {
  writeFileSync(path.join(shots, name), await canvasPng(page));
}

async function settings(page: Page, locale: 'ru' | 'en' = 'ru', extra: Record<string, unknown> = {}): Promise<void> {
  await page.addInitScript(({ locale, extra }) => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale, difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false }, ...extra,
  })), { locale, extra });
}

/** Free Practice with the Animator as trainee and an idle Boxer dummy, through the real pickers. */
async function openFreeAnimator(page: Page, input: 'click' | 'tap'): Promise<void> {
  const tap = async (locator: ReturnType<Page['locator']>) => input === 'tap' ? locator.tap() : locator.click();
  await page.clock.install({ time: new Date('2026-12-17T09:00:00Z') });
  await page.goto(practice);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-17T10:00:00Z'));
  await page.keyboard.press('Escape');
  await tap(page.locator('#practice-pause-picker button[data-practice-mode=free]'));
  for (let i = 0; i < 400 && await attr(page, 'practice-mode') !== 'free'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await page.keyboard.press('Escape');
  const setup = page.locator('#practice-free-setup');
  await expect(setup).toBeVisible();
  await tap(setup.locator('[data-player=animator]'));
  for (let i = 0; i < 400 && await attr(page, 'free-player') !== 'animator'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-player', 'animator');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await tap(setup.locator('[data-dummy=boxer]'));
  for (let i = 0; i < 400 && await attr(page, 'free-dummy') !== 'boxer'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'boxer');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await tap(setup.locator('[data-mode=idle]'));
  for (let i = 0; i < 400 && await attr(page, 'free-dummy-mode') !== 'idle'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'idle');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  // The shared controls guide names the real Light commands of both bites.
  await tap(setup.locator('#practice-free-guide'));
  const guide = page.locator('#practice-free-guide-list');
  await expect(guide).toBeVisible();
  const lightCommand = input === 'tap' ? 'УДАР' : 'J';
  await expect(guide.locator('.combat-guide-row').filter({ hasText: 'УКУС СТОЯ' })).toContainText(lightCommand);
  await expect(guide.locator('.combat-guide-row').filter({ hasText: 'УКУС ИЗ ПРИСЕДА' })).toContainText(lightCommand);
  await tap(setup.locator('#practice-free-guide'));
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await tap(resume);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.clock.runFor(80);
}

async function tapKey(page: Page, code: string): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(20);
  await page.keyboard.up(code);
  await page.clock.runFor(20);
}

async function walkToGap(page: Page, key: 'KeyD' | 'KeyA', target: number, closer: boolean): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 600 && (closer ? await gap(page) > target : await gap(page) < target); i++) await page.clock.runFor(20);
  await page.keyboard.up(key);
  await page.clock.runFor(160);
}

async function poseBecomes(page: Page, pose: number): Promise<void> {
  for (let i = 0; i < 40 && await attr(page, 'player-pose') !== String(pose); i++) await page.clock.runFor(10);
  await expect(arena(page)).toHaveAttribute('data-player-pose', String(pose));
}

/** Advances the paused clock until the trainee's own strike has connected. */
async function contactLands(page: Page): Promise<void> {
  for (let i = 0; i < 60 && !(await attr(page, 'player-contacts')).includes('0'); i++) await page.clock.runFor(10);
  expect(await attr(page, 'player-contacts')).toContain('0');
}

async function finishAction(page: Page): Promise<void> {
  for (let i = 0; i < 160 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
}

interface JawMeasurement { pixels: number; forwardMin: number; forwardMax: number; bottom: number; top: number; mask: number[] }

/**
 * Reads the visible fangs of the live drawing back from the real fight Canvas,
 * inside the pinned manual head window of the snapped cel: the same pale-ivory
 * rule the exporter measures the handoff cels with. The source drawing faces
 * left, so forward is the anchor minus the source x, and the worker-family
 * sprite is drawn mirrored by the model facing. A pixel that is already pale
 * in the `baseline` mask — the same region read while the open jaw is on
 * screen — is static background and never counts as a fang.
 */
async function measureJaw(page: Page, record: LedgerRecord, baseline: number[] | null): Promise<JawMeasurement> {
  return page.evaluate(({ record, baseline, ground }) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    const context = canvas.getContext('2d')!;
    const x = Number(canvas.dataset.playerX);
    const facing = Number(canvas.dataset.playerFacing) >= 0 ? 1 : -1;
    if (facing !== 1) throw new Error('the measurement expects the trainee to face right');
    const frame = record.registration, window = record.teeth!.window;
    const scale = frame.scale;
    const toCanvas = (sourceX: number): number => x + facing * (frame.anchorX - sourceX) * scale;
    const cx0 = Math.max(0, Math.floor(Math.min(toCanvas(window[0]!), toCanvas(window[2]!))) - 2);
    const cx1 = Math.min(canvas.width, Math.ceil(Math.max(toCanvas(window[0]!), toCanvas(window[2]!))) + 2);
    const cy0 = Math.max(0, Math.floor(ground - (frame.anchorY - window[1]!) * scale) - 2);
    const cy1 = Math.min(canvas.height, Math.ceil(ground - (frame.anchorY - window[3]!) * scale) + 2);
    const width = cx1 - cx0, height = cy1 - cy0;
    const data = context.getImageData(cx0, cy0, width, height).data;
    const excluded = new Set(baseline ?? []);
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let px = 0; px < width; px++) {
        const index = y * width + px;
        if (excluded.has(index)) continue;
        const offset = index * 4;
        if (data[offset + 3]! < 128) continue;
        const r = data[offset]!, g = data[offset + 1]!, b = data[offset + 2]!;
        if (Math.min(r, g, b) < 175 || Math.max(r, g, b) - Math.min(r, g, b) > 60) continue;
        const sourceX = frame.anchorX - (cx0 + px - x) * facing / scale;
        const sourceY = (cy0 + y - ground) / scale + frame.anchorY;
        if (sourceX < window[0]! || sourceX >= window[2]! || sourceY < window[1]! || sourceY >= window[3]!) continue;
        mask[index] = 1;
      }
    }
    const minGroup = Math.max(1, Math.round(40 * scale * scale));
    const kept: number[] = [];
    let pixels = 0, forwardMin = Infinity, forwardMax = -Infinity, low = Infinity, high = -Infinity;
    const queue: number[] = [];
    for (let start = 0; start < mask.length; start++) {
      if (mask[start] !== 1) continue;
      const group: number[] = [];
      queue.push(start);
      mask[start] = 2;
      while (queue.length) {
        const index = queue.pop()!;
        group.push(index);
        const gx = index % width, gy = Math.floor(index / width);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = gx + dx, ny = gy + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const neighbour = ny * width + nx;
            if (mask[neighbour] !== 1) continue;
            mask[neighbour] = 2;
            queue.push(neighbour);
          }
        }
      }
      if (group.length < minGroup) continue;
      for (const index of group) {
        const gx = index % width, gy = Math.floor(index / width);
        pixels++;
        kept.push(index);
        const forward = (cx0 + gx - x) * facing, elevation = ground - (cy0 + gy);
        if (forward < forwardMin) forwardMin = forward;
        if (forward > forwardMax) forwardMax = forward;
        if (elevation < low) low = elevation;
        if (elevation > high) high = elevation;
      }
    }
    return {
      pixels, mask: kept,
      forwardMin: pixels ? forwardMin : 0, forwardMax: pixels ? forwardMax : 0, bottom: pixels ? low : 0, top: pixels ? high : 0,
    };
  }, { record, baseline, ground: GROUND });
}

test('public Practice keyboard plays both Light bites, shows the open jaw before the snap and keeps the claws on Heavy', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await openFreeAnimator(page, 'click');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  await walkToGap(page, 'KeyD', 250, true);
  expect(await gap(page)).toBeLessThanOrEqual(289);

  const planted = await num(page, 'player-x');
  const beforeStanding = await hp(page, 'worker');
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorStandingBite');
  await poseBecomes(page, 1);
  await saveCanvas(page, 'practice-keyboard-standing-prep-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots, 'practice-keyboard-standing-prep-1366x768-ru.png') });
  await poseBecomes(page, 2);
  await contactLands(page);
  await saveCanvas(page, 'practice-keyboard-standing-contact-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots, 'practice-keyboard-standing-contact-1366x768-ru.png') });
  expect(beforeStanding - await hp(page, 'worker'), 'the standing bite deals its light-class 9').toBe(9);
  await finishAction(page);
  expect(await num(page, 'player-x')).toBe(planted);
  await page.clock.runFor(140);

  const beforeCrouching = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(60);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorCrouchingBite');
  await poseBecomes(page, 1);
  await saveCanvas(page, 'practice-keyboard-crouching-prep-1366x768-ru-canvas.png');
  await poseBecomes(page, 2);
  await contactLands(page);
  await saveCanvas(page, 'practice-keyboard-crouching-contact-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots, 'practice-keyboard-crouching-contact-1366x768-ru.png') });
  expect(beforeCrouching - await hp(page, 'worker'), 'the crouching bite deals its light-class 10').toBe(10);
  await page.keyboard.up('KeyS');
  await finishAction(page);
  expect(await num(page, 'player-x')).toBe(planted);
  await page.clock.runFor(140);

  // The reserved routes keep their own commands: Up + Light is the pounce and
  // plain Heavy is still a claw swipe.
  await page.keyboard.down('KeyW');
  await page.clock.runFor(40);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorClawPounce');
  await page.keyboard.up('KeyW');
  await finishAction(page);
  await page.clock.runFor(140);
  await walkToGap(page, 'KeyD', 300, true);
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', /animatorLight(Left|Right)/);
  await finishAction(page);
  expect(errors).toEqual([]);
});

test('the snapped jaw contact zone matches the fangs drawn in the real fight', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas measurement');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await openFreeAnimator(page, 'click');
  await expect(arena(page)).toHaveAttribute('data-camera', 'off');
  // The measurement runs on a whiff, so no contact flash or shake touches the canvas.
  await walkToGap(page, 'KeyA', 520, false);
  for (const [kind, key, poseKey] of [
    ['animatorStandingBite', 'KeyJ', 'standing'],
    ['animatorCrouchingBite', 'KeyJ', 'crouching'],
  ] as const) {
    const record = records.find(entry => entry.key === kind && entry.index === 2)!;
    if (poseKey === 'crouching') await page.keyboard.down('KeyS');
    await page.clock.runFor(60);
    await tapKey(page, key);
    await expect(arena(page)).toHaveAttribute('data-player-action', kind);
    await poseBecomes(page, 1);
    const baseline = await measureJaw(page, record, null);
    await poseBecomes(page, 2);
    const measured = await measureJaw(page, record, baseline.mask);
    await saveCanvas(page, `practice-${poseKey}-bite-art-1366x768-ru-canvas.png`);
    await page.screenshot({ path: path.join(shots, `practice-${poseKey}-bite-art-1366x768-ru.png`) });
    await page.keyboard.up('KeyS');
    await finishAction(page);
    await page.clock.runFor(140);
    const teeth = record.teeth!, jaw = record.jaw!;
    expect(measured.pixels, `${kind}: visible fangs on the fight canvas`).toBeGreaterThan(0);
    // The snapped fangs sit where the open jaw showed only background.
    const overlap = measured.mask.filter(index => baseline.mask.includes(index)).length;
    expect(overlap, `${kind}: the snapped fangs are new pixels in the window`).toBe(0);
    expect(Math.abs(measured.forwardMin - teeth.forwardMin), `${kind}: rear fang edge`).toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(measured.forwardMax - teeth.forwardMax), `${kind}: leading fang tip`).toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(measured.bottom - teeth.bottom), `${kind}: lower fang edge`).toBeLessThanOrEqual(TOLERANCE);
    expect(Math.abs(measured.top - teeth.top), `${kind}: upper fang edge`).toBeLessThanOrEqual(TOLERANCE);
    // The shipped contact zone covers the measured fangs and stays comparable in size.
    expect(jaw.left, `${kind}: the zone starts at the rear fang edge`).toBeLessThanOrEqual(measured.forwardMin + TOLERANCE);
    expect(jaw.right, `${kind}: the zone reaches past the leading fang tip`).toBeGreaterThanOrEqual(measured.forwardMax - TOLERANCE);
    expect(jaw.right - jaw.left, `${kind}: the zone stays comparable to the drawn fangs`).toBeLessThanOrEqual(measured.forwardMax - measured.forwardMin + 2 * TOLERANCE);
    expect(jaw.top - jaw.bottom, `${kind}: the zone height stays comparable to the drawn fangs`).toBeLessThanOrEqual(measured.top - measured.bottom + 2 * TOLERANCE);
  }
  expect(errors).toEqual([]);
});

test('public Practice touch holds Down and taps Light as two real fingers', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await settings(page, 'ru');
  await openFreeAnimator(page, 'tap');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  const control = (input: string) => page.locator(`.practice-page > .touch-controls [data-input="${input}"]`);
  for (const input of ['down', 'light']) {
    const button = control(input);
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box, `${input} has a box`).not.toBeNull();
    expect(box!.width, `${input} width`).toBeGreaterThanOrEqual(44);
    expect(box!.height, `${input} height`).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(({ input, x, y }) => !!document.elementFromPoint(x, y)?.closest(`[data-input="${input}"]`), {
      input, x: box!.x + box!.width / 2, y: box!.y + box!.height / 2,
    }), `${input} is reachable`).toBe(true);
  }
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const held: { x: number; y: number; id: number }[] = [];
  let nextId = 1;
  const send = (type: 'touchStart' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const point = async (input: string) => {
    const box = await control(input).boundingBox();
    expect(box, `${input} has a box`).not.toBeNull();
    return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, id: nextId++ };
  };
  const press = async (input: string) => {
    const p = await point(input);
    await send('touchStart', [...held, p]);
    held.push(p);
    await page.clock.runFor(30);
  };
  const lift = async (id: number) => {
    const index = held.findIndex(entry => entry.id === id);
    if (index < 0) return;
    const [p] = held.splice(index, 1);
    await send('touchEnd', [p!]);
  };
  // The plain Light tap starts the standing bite.
  await press('light');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorStandingBite');
  await lift(held.at(-1)!.id);
  await finishAction(page);
  // Down held with a second finger turns the same button into the crouching bite.
  await press('down');
  await press('light');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorCrouchingBite');
  await poseBecomes(page, 2);
  await page.screenshot({ path: path.join(shots, 'practice-touch-crouching-snap-360x800-ru.png') });
  await lift(held.at(-1)!.id);
  await lift(held[0]!.id);
  await cdp.detach();
  await finishAction(page);
  expect(errors).toEqual([]);
});

test('public Practice pad presses the semantic Light button into both bites', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pad route');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await installPad(page);
  await openFreeAnimator(page, 'click');
  // The pad takes the trainee seat while paused, so selecting it is not a strike.
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, true));
  await page.clock.runFor(30);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, false));
  await page.clock.runFor(30);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await resume.click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  expect(await attr(page, 'player-action')).toBe('');
  await press(page, 0);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorStandingBite');
  await finishAction(page);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setAxis(1, 0.5));
  await page.clock.runFor(60);
  await press(page, 0);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorCrouchingBite');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setAxis(1, 0));
  await finishAction(page);
  expect(errors).toEqual([]);
});
