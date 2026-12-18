import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';

/**
 * #887 release evidence: the public Practice route answers held Up + Light by
 * keyboard and by real touch, the public Story chapter CPU chooses the pounce
 * on Shopfront, and the scoped production stage captures the ascent contact,
 * descent contact, full arc and empty landing on the real Canvas.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-887');
const practice = `${harness.previewBase}/practice.html?renderScale=0.25`;
const game = `${harness.previewBase}/game.html?renderScale=0.25&lang=ru`;
const stage = `${harness.devBase}/tests/fixtures/animator-claw-pounce-stage.html`;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string, target = arena(page)): Promise<string> => (await target.getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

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
    dev: { showHitboxes: false, combatCameraEnabled: true }, ...extra,
  })), { locale, extra });
}

async function openFreeAnimator(page: Page, input: 'click' | 'tap'): Promise<void> {
  const press = async (locator: ReturnType<Page['locator']>) => input === 'tap' ? locator.tap() : locator.click();
  await page.clock.install({ time: new Date('2026-12-17T09:00:00Z') });
  await page.goto(practice);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-17T10:00:00Z'));
  await page.keyboard.press('Escape');
  await press(page.locator('#practice-pause-picker button[data-practice-mode=free]'));
  for (let i = 0; i < 400 && await attr(page, 'practice-mode') !== 'free'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await page.keyboard.press('Escape');
  const setup = page.locator('#practice-free-setup');
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-player=animator]'));
  for (let i = 0; i < 400 && await attr(page, 'free-player') !== 'animator'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-player', 'animator');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-dummy=boxer]'));
  for (let i = 0; i < 400 && await attr(page, 'free-dummy') !== 'boxer'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'boxer');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-mode=idle]'));
  for (let i = 0; i < 400 && await attr(page, 'free-dummy-mode') !== 'idle'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'idle');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  // The shared controls guide names the real Up + Light recipe for the Animator.
  await press(setup.locator('#practice-free-guide'));
  const guide = page.locator('#practice-free-guide-list');
  await expect(guide).toBeVisible();
  await expect(guide.locator('.combat-guide-row').filter({ hasText: 'ПРЫЖОК ДВУМЯ ЛАПАМИ' })).toContainText(input === 'tap' ? '↑ + УДАР' : '↑ + J');
  await press(setup.locator('#practice-free-guide'));
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await press(resume);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.clock.runFor(80);
}

async function walkLeftForSpace(page: Page, target = 510): Promise<void> {
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 120 && await gap(page) < target; i++) await page.clock.runFor(30);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(120);
  expect(await gap(page)).toBeGreaterThanOrEqual(target - 1);
}

test('public Practice keyboard plays the Animator pounce, captures the ascent contact and preserves the controls', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await openFreeAnimator(page, 'click');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  await walkLeftForSpace(page);
  const startX = await num(page, 'player-x');
  await page.keyboard.down('KeyW');
  await page.clock.runFor(20);
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(20);
  await page.keyboard.up('KeyJ');
  await page.keyboard.up('KeyW');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorClawPounce');
  let ascent: { x: number; y: number; pose: string } | null = null;
  for (let i = 0; i < 80 && !ascent; i++) {
    await page.clock.runFor(10);
    const y = await num(page, 'player-y');
    if (await attr(page, 'player-action') === 'animatorClawPounce' && await attr(page, 'player-pose') === '2' && y > 150) {
      ascent = { x: await num(page, 'player-x'), y, pose: await attr(page, 'player-pose') };
    }
  }
  expect(ascent, 'the held windup cel is drawn in flight').not.toBeNull();
  expect(ascent!.x, 'the root actually advanced across the arena').not.toBe(startX);
  await saveCanvas(page, 'practice-keyboard-ascent-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots, 'practice-keyboard-ascent-1366x768-ru.png') });
  let contact: { y: number; hp: number; pose: string } | null = null;
  for (let i = 0; i < 120 && !contact; i++) {
    await page.clock.runFor(10);
    if (await attr(page, 'player-action') === 'animatorClawPounce' && (await attr(page, 'player-contacts')).includes('0') && await attr(page, 'player-pose') === '3') {
      contact = { y: await num(page, 'player-y'), hp: await hp(page, 'worker'), pose: await attr(page, 'player-pose') };
    }
  }
  expect(contact, 'the slash pose shows on the contact step').not.toBeNull();
  expect(contact!.y, 'the practice contact is visible on the ascent').toBeGreaterThan(100);
  expect(contact!.hp, 'the single two-paw contact deals 20').toBe(180);
  await saveCanvas(page, 'practice-keyboard-contact-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots, 'practice-keyboard-contact-1366x768-ru.png') });
  for (let i = 0; i < 120 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  expect(['0', '1']).toContain(await attr(page, 'player-pose'));
  expect(errors).toEqual([]);
});

test('public Practice touch holds Up and taps Light as two real fingers', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await settings(page, 'ru');
  await openFreeAnimator(page, 'tap');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  const control = (input: string) => page.locator(`.practice-page > .touch-controls [data-input="${input}"]`);
  for (const input of ['up', 'light']) {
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
  // Hold the touch Left direction to open a readable gap while staying on the panel.
  await press('left');
  for (let i = 0; i < 120 && await gap(page) < 480; i++) await page.clock.runFor(30);
  await lift(nextId - 1);
  await page.clock.runFor(120);
  expect(await gap(page)).toBeGreaterThanOrEqual(470);
  await press('up');
  await press('light');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorClawPounce');
  let airborne = false;
  for (let i = 0; i < 80 && !airborne; i++) {
    await page.clock.runFor(10);
    airborne = await attr(page, 'player-action') === 'animatorClawPounce'
      && await attr(page, 'player-pose') === '2' && await num(page, 'player-y') > 100;
  }
  expect(airborne, 'the touch chord launches the visible windup flight').toBe(true);
  await page.screenshot({ path: path.join(shots, 'practice-touch-flight-360x800-ru.png') });
  await lift(held.at(-1)!.id);
  await lift(held[0]!.id);
  await cdp.detach();
  for (let i = 0; i < 140 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  expect(errors).toEqual([]);
});

test('the public Story chapter CPU opens with a real two-paw pounce on Shopfront', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop story route and full-viewport evidence');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  // The weighted offensive decision draws its per-round seed from the host's
  // random source at the live round boundary (#931): the witness pins the
  // documented brick-first seed, so the staged pounce rides the same opener
  // (brick, then pounce) the unit-level seed set records. The page's own
  // unrelated Math.random consumers stay on the real source; only the second
  // boundary call — the CPU seat's seed — is pinned.
  await page.addInitScript(() => {
    const real = Math.random.bind(Math);
    let roundCalls = 0;
    Math.random = () => {
      if ((new Error().stack ?? '').includes('roundSeed')) {
        roundCalls += 1;
        if (roundCalls === 2) return 7 / 4294967296;
      }
      return real();
    };
  });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'animator' })));
  await page.clock.install({ time: new Date('2026-12-17T09:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-12-17T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'animator');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(scenes.find(scene => scene.id === 'animator')!.duration + 500);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'animator');
  await expect(page.locator('body')).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');
  let fighting = false;
  for (let i = 0; i < 400 && !fighting; i++) {
    await page.clock.runFor(10);
    fighting = await attr(page, 'phase') === 'fighting';
  }
  expect(fighting, 'the Story fight reaches the fighting phase').toBe(true);
  let ascent: { y: number; pose: string } | null = null;
  let contact: { y: number; hp: number; time: number } | null = null;
  let maxY = 0, landed = false;
  for (let i = 0; i < 800 && !landed; i++) {
    await page.clock.runFor(10);
    const action = await attr(page, 'worker-action');
    const y = await num(page, 'worker-y');
    const pose = await attr(page, 'worker-pose');
    const contacts = await attr(page, 'worker-contacts');
    if (action === 'animatorClawPounce') {
      maxY = Math.max(maxY, y);
      if (!ascent && pose === '2' && y > 250) {
        ascent = { y, pose };
        await saveCanvas(page, 'story-cpu-ascent-1366x768-ru-canvas.png');
        await page.screenshot({ path: path.join(shots, 'story-cpu-ascent-1366x768-ru.png') });
      }
      if (!contact && pose === '3' && contacts.includes('0')) {
        contact = { y, hp: await hp(page, 'player'), time: await num(page, 'worker-action-time') };
        await saveCanvas(page, 'story-cpu-descent-contact-1366x768-ru-canvas.png');
        await page.screenshot({ path: path.join(shots, 'story-cpu-descent-contact-1366x768-ru.png') });
      }
    }
    if (contact && y <= 0.01) landed = true;
  }
  expect(ascent, 'the CPU pounce shows the held windup in flight').not.toBeNull();
  expect(maxY, 'the CPU reaches the larger v3 arc').toBeGreaterThan(400);
  expect(contact, 'the CPU pounce resolves its committed slash contact').not.toBeNull();
  expect(contact!.y, 'the Story contact lands on the descent').toBeGreaterThan(100);
  expect(contact!.time, 'the Story contact happens after the apex').toBeGreaterThanOrEqual(0.5);
  expect(contact!.hp, 'the pounce contact lands after the brick opener: 200 - 12 - 20 on Street').toBe(168);
  expect(landed, 'the CPU pounce returns to the floor').toBe(true);
  expect(errors).toEqual([]);
});

test('the scoped production stage captures the ascent, descent, full arc and empty landing on the real Shopfront Canvas', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop 1600x900 canvas captures');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(stage);
  await page.waitForFunction(() => (window as unknown as { clawPounceStage?: { ready(): boolean } }).clawPounceStage?.ready() === true, undefined, { timeout: 45_000 });
  const capture = async (kind: string) => page.evaluate(k => (window as unknown as {
    clawPounceStage: {
      capture(request: { kind: string }): {
        kind: string; seat: string; x: number; y: number; startX: number; facing: number; action: string; time: number;
        pose: number; category: string; index: number; hp: number; targetHp: number; events: string[];
      };
      canvasDataUrl(): string;
    };
  }).clawPounceStage.capture({ kind: k }), kind);
  const save = async (name: string) => {
    const png = await page.evaluate(() => (window as unknown as { clawPounceStage: { canvasDataUrl(): string } }).clawPounceStage.canvasDataUrl());
    writeFileSync(path.join(shots, name), Buffer.from(png.split(',')[1]!, 'base64'));
  };

  const ascent = await capture('ascent-contact');
  expect(ascent.action).toBe('animatorClawPounce');
  expect(ascent.pose).toBe(3);
  expect(ascent.category).toBe('animatorClawPounce');
  expect(ascent.index).toBe(3);
  expect(ascent.y).toBeGreaterThan(250);
  expect(ascent.targetHp).toBe(180);
  expect(ascent.events).toContain('hit:animatorClawPounce');
  expect(ascent.time).toBeLessThan(0.15 + 0.35);
  await save('stage-ascent-contact-1600x900.png');

  const descent = await capture('descent-contact');
  expect(descent.action).toBe('animatorClawPounce');
  expect(descent.pose).toBe(3);
  expect(descent.y).toBeGreaterThan(100);
  expect(descent.targetHp).toBe(180);
  expect(descent.events).toContain('hit:animatorClawPounce');
  expect(descent.time).toBeGreaterThanOrEqual(0.15 + 0.35);
  await save('stage-descent-contact-1600x900.png');

  const mirrored = await capture('mirrored-contact');
  expect(mirrored.seat).toBe('p2');
  expect(mirrored.facing).toBe(-1);
  expect(mirrored.action).toBe('animatorClawPounce');
  expect(mirrored.pose).toBe(3);
  expect(mirrored.targetHp).toBe(180);
  expect(mirrored.x).toBeLessThan(mirrored.startX);
  await save('stage-mirrored-contact-1600x900.png');

  const apex = await capture('flight-apex');
  expect(apex.action).toBe('animatorClawPounce');
  expect(apex.pose, 'the exact windup cel is held at the apex').toBe(2);
  expect(apex.y).toBeGreaterThan(400);
  expect(apex.targetHp).toBe(200);
  expect(apex.events.some(event => event.startsWith('hit:'))).toBe(false);
  await save('stage-flight-apex-1600x900.png');

  const landing = await capture('empty-landing');
  expect(landing.action).toBe('animatorClawPounce');
  expect(landing.pose, 'the same slash is shown at the empty touchdown').toBe(3);
  expect(Math.abs(landing.y)).toBeLessThan(1e-6);
  expect(landing.targetHp).toBe(200);
  expect(landing.events.some(event => event.startsWith('hit:'))).toBe(false);
  await save('stage-empty-landing-1600x900.png');
  expect(errors).toEqual([]);
});
