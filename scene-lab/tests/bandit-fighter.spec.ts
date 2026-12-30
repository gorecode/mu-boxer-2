import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The released Bandit base kit on the real DEV surfaces (#1043, #1042): the
 * stand's lineup picker stages the registered identity in either seat, the
 * declared base controls answer real keyboard input (the two-cel idle, the
 * four-cel advance, the rewinding retreat, the crouch and both guards),
 * ordinary contact takes the dedicated hurt, falling, grounded and get-up
 * poses, KO holds the grounded pose and Retry relaunches the same lineup.
 * Jump and undeclared buttons stay refused while the approved grounded normals
 * answer the declared attack keys. The Animation Viewer stages the identity
 * through the selector and a direct link, the Camera, Lighting and Get-up labs
 * stage the registry lineup, the public pickers offer the released fighters,
 * and the Story bandit chapter stages the released Bandit in the manager's
 * office. The decoded runtime images match the pinned handoff ledger. The
 * evidence is the real Canvas, reviewed by eye from the saved shots in
 * docs/verification/issue-1043/ and issue-1042/.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1043');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page): Promise<number> =>
  Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await page.clock.pauseAt(new Date('2026-12-22T10:00:00Z'));
}

async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

async function poseBecomes(page: Page, seat: 'player' | 'worker', value: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-pose`) === value) return true;
    await page.clock.runFor(30);
  }
  return await attr(page, `${seat}-pose`) === value;
}

async function walkCelBecomes(page: Page, seat: 'player' | 'worker', value: string): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-walk-cel`) === value) return true;
    await page.clock.runFor(30);
  }
  return await attr(page, `${seat}-walk-cel`) === value;
}

async function walkTo(page: Page, stop: number, key: string): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 90 && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

/** Enables the stand's training mode with a passive dummy for reaction/contact evidence. */
async function setDummy(page: Page, value: 'idle' | 'guard'): Promise<void> {
  const apply = (): Promise<void> => page.locator('#training-dummy').evaluate((select, next) => {
    const element = select as HTMLSelectElement;
    element.value = next;
    element.dispatchEvent(new Event('change'));
  }, value);
  const checked = await page.locator('#training-mode').isChecked();
  if (checked) {
    await apply();
  } else {
    await page.locator('#training-dummy').evaluate((select, next) => { (select as HTMLSelectElement).value = next; }, value);
    await page.locator('#training-mode').check();
    await page.clock.runFor(1800);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await arena(page).focus();
  }
  await page.clock.runFor(120);
}

async function openLabPanel(page: Page): Promise<void> {
  const panel = page.locator('details.lab-panel');
  if (!(await panel.evaluate(element => (element as HTMLDetailsElement).open))) {
    await page.locator('.lab-panel > summary').click({ timeout: 10_000 }).catch(() => {
      return panel.evaluate(element => { (element as HTMLDetailsElement).open = true; });
    });
  }
}

test.beforeAll(() => {
});

test('the stand lineup picker offers the released Bandit and his named CPU policy walks in and scores', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'bandit' });

  await expect(page.locator('#lineup-p2').locator('option[value="bandit"]')).toHaveCount(1);
  await expect(arena(page)).toHaveAttribute('aria-label', 'Бой: Боксёр против Бандита.');
  await expect(page.locator('.worker-hud strong')).toHaveText('БАНДИТ');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Бандита');
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(arena(page), 'the second seat mirrors the right-facing kit to face the opponent').toHaveAttribute('data-worker-facing', '-1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-idle-p2-1366x768-ru.png') });

  const spawnX = Number(await attr(page, 'worker-x'));
  const boxerHp0 = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
  // Bandit may open with his ranged Ground Wave from a sustained standoff (#1126); he still walks in on foot
  // during its cooldown and scores on the idle Boxer.
  let actionSeen = false, walkedIn = false, scored = false;
  for (let i = 0; i < 240 && !(walkedIn && scored); i++) {
    await page.clock.runFor(50);
    actionSeen ||= (await attr(page, 'worker-action')) !== '';
    walkedIn ||= Number(await attr(page, 'worker-x')) < spawnX - 1;
    scored ||= Number(await page.locator('#player-health').getAttribute('aria-valuenow')) < boxerHp0;
  }
  expect(actionSeen, 'the named CPU Bandit starts an attack').toBe(true);
  expect(walkedIn, 'the named CPU Bandit walks in toward the Boxer').toBe(true);
  expect(scored, 'the named CPU Bandit scores on the idle Boxer').toBe(true);
  expect(errors).toEqual([]);
});

test('the released base controls answer the stand with real keyboard input in the first seat', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'bandit');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');
  await expect(page.locator('.player-hud strong')).toHaveText('БАНДИТ');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-idle-p1-1366x768-ru.png') });
  const firstIdle = await attr(page, 'player-pose');
  let secondIdle = false;
  for (let i = 0; i < 24 && !secondIdle; i++) {
    await page.clock.runFor(80);
    const pose = await attr(page, 'player-pose');
    if (pose !== firstIdle && ['0', '1'].includes(pose)) {
      secondIdle = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-idle-cel2-p1-1366x768-ru.png') });
    }
  }
  expect(secondIdle, 'the idle breathes through the second approved cel').toBe(true);

  const walked: string[] = [];
  await page.keyboard.down('KeyD');
  for (let cel = 0; cel < 4; cel++) {
    expect(await walkCelBecomes(page, 'player', String(cel)), `the advance reaches walk cel ${cel + 1}`).toBe(true);
    walked.push(await attr(page, 'player-walk-cel'));
    await page.locator('.arena-shell').screenshot({ path: path.join(shots(), `bandit-walk-cel${cel + 1}-p1-1366x768-ru.png`) });
    await page.clock.runFor(60);
  }
  await page.keyboard.up('KeyD');
  expect(walked, 'the ordered walking cycle').toEqual(['0', '1', '2', '3']);

  const rewound: number[] = [];
  let retreatCaptured = false;
  let last = 3;
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 60 && rewound.length < 2; i++) {
    await page.clock.runFor(40);
    const raw = await attr(page, 'player-walk-cel');
    if (raw !== '' && Number(raw) < last) {
      rewound.push(Number(raw)); last = Number(raw);
      if (!retreatCaptured) {
        retreatCaptured = true;
        await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-retreat-p1-1366x768-ru.png') });
      }
    }
  }
  await page.keyboard.up('KeyA');
  expect(rewound.length, 'the retreat rewinds through the cycle').toBeGreaterThanOrEqual(2);
  expect(rewound[0]!, 'the rewound cels decrease').toBeGreaterThan(rewound[1]!);
  await expect(arena(page), 'the retreat keeps facing the opponent').toHaveAttribute('data-player-facing', '1');

  await page.keyboard.down('KeyS');
  expect(await poseBecomes(page, 'player', '6'), 'the held crouch takes the crouch pose').toBe(true);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-crouch-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(['0', '1'], 'the release returns to an idle cel').toContain(await attr(page, 'player-pose'));

  await page.keyboard.down('KeyL');
  expect(await poseBecomes(page, 'player', '7'), 'the standing guard pose draws').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-player-block', 'high');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-guard-high-p1-1366x768-ru.png') });
  await page.keyboard.down('KeyS');
  expect(await poseBecomes(page, 'player', '8'), 'the low guard pose draws under held down').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-player-block', 'low');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-guard-low-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyL');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(['0', '1'], 'the guard release returns to an idle cel').toContain(await attr(page, 'player-pose'));

  const opponentHp = Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));
  const inertKeys = ['Space', 'KeyU'];
  for (const key of inertKeys) {
    await page.keyboard.press(key);
    await page.clock.runFor(400);
    expect(await attr(page, 'player-action'), `${key} starts no action`).toBe('');
    expect(Number(await page.locator('#worker-health').getAttribute('aria-valuenow')), `${key} scores nothing`).toBe(opponentHp);
    expect(Number(await attr(page, 'player-y')), `${key} leaves Bandit grounded`).toBe(0);
  }
  // The declared Light route answers the released near-hand straight even from
  // afar (a clean whiff); the held crouch answers Heavy with the rising heavy,
  // Lead Kick with the crouching low kick and Rear Kick with the crouching
  // sweep.
  const gap0 = Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x'));
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'Light starts the released near-hand straight').toBe('banditNearStraight');
  await page.clock.runFor(500);
  expect(await attr(page, 'player-action'), 'the whiffed straight recovers to idle').toBe('');
  expect(Number(await page.locator('#worker-health').getAttribute('aria-valuenow')), 'the far whiff scores nothing').toBe(opponentHp);
  expect(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')), 'the fixed-root straight does not advance').toBe(gap0);
  // The declared Heavy route answers the plain standing Heavy with the
  // registered downward heavy, also as a clean whiff from afar.
  await page.keyboard.press('KeyK');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'Heavy starts the released downward heavy').toBe('banditHeavyDrop');
  await page.clock.runFor(900);
  expect(await attr(page, 'player-action'), 'the whiffed downward heavy recovers to idle').toBe('');
  expect(Number(await page.locator('#worker-health').getAttribute('aria-valuenow')), 'the heavy whiff scores nothing').toBe(opponentHp);
  // The declared Lead Kick route answers the plain standing kick with the
  // registered short kick, also as a clean whiff from afar.
  await page.keyboard.press('KeyN');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'Lead Kick starts the released short kick').toBe('banditShoeNudge');
  await page.clock.runFor(700);
  expect(await attr(page, 'player-action'), 'the whiffed short kick recovers to idle').toBe('');
  expect(Number(await page.locator('#worker-health').getAttribute('aria-valuenow')), 'the kick whiff scores nothing').toBe(opponentHp);
  // The declared Rear Kick route answers the plain standing kick with the
  // registered heavy kick, also as a clean whiff from afar.
  await page.keyboard.press('KeyM');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'Rear Kick starts the released heavy kick').toBe('banditShoePress');
  await page.clock.runFor(900);
  expect(await attr(page, 'player-action'), 'the whiffed heavy kick recovers to idle').toBe('');
  expect(Number(await page.locator('#worker-health').getAttribute('aria-valuenow')), 'the rear kick whiff scores nothing').toBe(opponentHp);
  await page.keyboard.down('KeyS');
  await page.keyboard.press('KeyK');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the held crouch hands Heavy to the rising heavy').toBe('banditLowRising');
  await page.clock.runFor(800);
  expect(await attr(page, 'player-action'), 'the whiffed rising heavy recovers to idle').toBe('');
  expect(Number(await page.locator('#worker-health').getAttribute('aria-valuenow')), 'the rising heavy whiff scores nothing').toBe(opponentHp);
  await page.keyboard.press('KeyN');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the held crouch hands Lead Kick to the low kick').toBe('banditLowShoe');
  await page.clock.runFor(700);
  expect(await attr(page, 'player-action'), 'the whiffed low kick recovers to idle').toBe('');
  expect(Number(await page.locator('#worker-health').getAttribute('aria-valuenow')), 'the low-kick whiff scores nothing').toBe(opponentHp);
  await page.keyboard.press('KeyM');
  await page.clock.runFor(40);
  expect(await attr(page, 'player-action'), 'the held crouch hands Rear Kick to the sweep').toBe('banditLowSweep');
  await page.clock.runFor(900);
  expect(await attr(page, 'player-action'), 'the whiffed sweep recovers to idle').toBe('');
  expect(Number(await page.locator('#worker-health').getAttribute('aria-valuenow')), 'the sweep whiff scores nothing').toBe(opponentHp);
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('ordinary contact takes the dedicated hurt, knockdown, grounded hold and get-up', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'bandit' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 170, 'KeyD');
  const hp0 = await hpNow(page);
  await page.keyboard.down('KeyS');
  await page.keyboard.press('KeyJ');
  await page.keyboard.up('KeyS');
  expect(await poseBecomes(page, 'worker', '9'), 'the dedicated hurt pose answers the standing hit').toBe(true);
  expect(await hpNow(page), 'the ordinary contact lands').toBeLessThan(hp0);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-hurt-p2-1366x768-ru.png') });
  await page.clock.runFor(900);
  expect(['0', '1'], 'the hurt clears back to an idle cel').toContain(await attr(page, 'worker-pose'));

  await walkTo(page, 180, 'KeyD');
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyA');
  await page.keyboard.press('KeyN');
  await page.keyboard.up('KeyA');
  await page.keyboard.up('KeyS');
  let grounded = false;
  for (let i = 0; i < 200; i++) {
    if (Number(await attr(page, 'worker-y')) === 0 && await attr(page, 'worker-pose') === '11') {
      grounded = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-down-p2-1366x768-ru.png') });
      break;
    }
    await page.clock.runFor(30);
  }
  expect(grounded, 'the ordinary knockdown settles the grounded pose').toBe(true);
  let risen = false;
  for (let i = 0; i < 200; i++) {
    if (['0', '1'].includes(await attr(page, 'worker-pose')) && Number(await attr(page, 'worker-y')) === 0) {
      risen = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-getup-idle-p2-1366x768-ru.png') });
      break;
    }
    await page.clock.runFor(30);
  }
  expect(risen, 'the natural rise returns to an idle cel').toBe(true);
  expect(await hpNow(page), 'the released fighter gets up').toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('the KO rides the airborne fall, holds the grounded pose and Retry relaunches', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'bandit' });
  await launch(page);
  await walkTo(page, 180, 'KeyD');

  for (let round = 0; round < 80 && await attr(page, 'phase') === 'fighting'; round++) {
    if (await gap(page) > 220) await walkTo(page, 170, 'KeyD');
    await page.keyboard.down('KeyS');
    await page.keyboard.press('KeyJ');
    await page.keyboard.up('KeyS');
    await page.clock.runFor(280);
  }
  await expect(arena(page)).toHaveAttribute('data-phase', 'ending');
  await expect(arena(page)).toHaveAttribute('data-ending-reason', 'ko');

  let airborne = false, apex = 0;
  for (let i = 0; i < 200 && await attr(page, 'phase') === 'ending'; i++) {
    const y = Number(await attr(page, 'worker-y'));
    if (y > 0 && await attr(page, 'worker-pose') === '10') {
      airborne = true;
      if (y > apex) {
        apex = y;
        await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-fall-airborne-1366x768-ru.png') });
      }
    }
    if (y === 0 && airborne) break;
    await page.clock.runFor(20);
  }
  expect(airborne, 'the KO launch leaves the ground with the falling cel').toBe(true);
  expect(apex, 'the model carries its real elevation').toBeGreaterThan(0);

  let grounded = false;
  for (let i = 0; i < 600 && await attr(page, 'phase') !== 'win'; i++) {
    if (!grounded && Number(await attr(page, 'worker-y')) === 0 && await attr(page, 'worker-pose') === '11') {
      grounded = true;
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-ko-grounded-1366x768-ru.png') });
    }
    await page.clock.runFor(30);
  }
  expect(grounded, 'the grounded pose settles on the floor').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  expect(await hpNow(page)).toBe(0);
  await expect(page.locator('#restart')).toBeVisible();
  await page.locator('#restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'bandit');
  expect(await hpNow(page), 'Retry restores the declared health').toBe(240);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'bandit-retry-p2-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the decoded runtime images match the pinned handoff ledger', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas decode evidence on the desktop project');
  test.setTimeout(60_000);
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as
    Array<{ id: string; bbox: number[]; registration: { width: number; height: number } }>;
  await page.goto(`${origin}/fight.html`);
  const result = await page.evaluate(async () => {
    const loadImage = (index: number): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`failed to load bandit-${index}`));
      image.src = `art/fight/bandit-${index}.webp`;
    });
    const out: Array<{ index: number; width: number; height: number; bbox: number[] }> = [];
    for (let index = 0; index < 12; index++) {
      const image = await loadImage(index);
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let left = canvas.width, top = canvas.height, right = 0, bottom = 0;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          if (data[(y * canvas.width + x) * 4 + 3]! === 0) continue;
          if (x < left) left = x;
          if (y < top) top = y;
          if (x > right) right = x;
          if (y > bottom) bottom = y;
        }
      }
      out.push({ index, width: image.naturalWidth, height: image.naturalHeight, bbox: [left, top, right + 1, bottom + 1] });
    }
    return out;
  });
  for (const entry of result) {
    const record = ledger[entry.index]!;
    expect(entry.width, `${record.id} keeps the registered width`).toBe(record.registration.width);
    expect(entry.height, `${record.id} keeps the registered height`).toBe(record.registration.height);
    expect(entry.bbox, `${record.id} keeps the registered silhouette bounds`).toEqual(record.bbox);
  }
});

test('the Animation Viewer stages Bandit through the selector and a direct link', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer route on the desktop project');
  test.setTimeout(60_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/animations.html`);
  const options = await page.locator('#viewer-char option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(options, 'the viewer selector derives from the registry').toContain('bandit');
  await page.locator('#viewer-char').selectOption('bandit');

  await page.goto(`${origin}/animations.html?char=bandit&id=idle`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'bandit:idle');
  await expect(frame).toHaveAttribute('data-sprite', /bandit-\d/);
  await page.waitForTimeout(400);
  await expect(frame).toHaveAttribute('data-sprite', /bandit-\d/);
  await frame.screenshot({ path: path.join(shots(), 'bandit-viewer-idle-1366x768-ru.png') });
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the released kit offers its attack scenes and base states').toEqual(
    ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko']);
  await page.goto(`${origin}/animations.html?char=bandit&id=guard`);
  await expect(frame).toHaveAttribute('data-scene', 'bandit:guard');
  await page.waitForTimeout(300);
  await frame.screenshot({ path: path.join(shots(), 'bandit-viewer-guard-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the Lighting lab stages the registry lineup with the released identity', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'lab route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-29T12:00:00Z') });
  await page.goto('./lighting-lab.html');
  await expect(page.locator('#baseline')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await page.evaluate(() => (window as unknown as { lightingLab: { pause(): void } }).lightingLab.pause());
  const now = await page.evaluate(() => Date.now());
  try {
    await page.clock.pauseAt(new Date(now + 400));
  } catch {
    await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 400));
  }
  await openLabPanel(page);
  await page.locator('#lineup-p2').selectOption('bandit');
  await page.locator('#scenario').selectOption('walk');
  await expect(page.locator('#scenario')).toHaveValue('walk');
  await expect(page.locator('#lineup-note')).toBeHidden();
  await page.evaluate(() => (window as unknown as { lightingLab: { render(): void } }).lightingLab.render());
  for (const pane of ['#baseline', '#lit']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p2', 'bandit');
  }
  expect(errors).toEqual([]);
});

test('the Camera lab stages the registry lineup with the released identity', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'lab route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-29T10:00:00Z') });
  await page.goto('./camera-lab.html');
  await expect(page.locator('#baseline')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await page.clock.pauseAt(new Date('2026-11-29T10:10:00Z'));
  await page.clock.runFor(200);
  await openLabPanel(page);
  await page.locator('#lineup-p1').selectOption('bandit');
  await page.clock.runFor(40);
  for (const pane of ['#baseline', '#camera']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p1', 'bandit');
  }
  expect(errors).toEqual([]);
});

test('the Get-up lab stages the registry lineup with the released identity', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'lab route on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-29T10:00:00Z') });
  await page.goto('./getup-lab.html');
  await expect(page.locator('#experiment')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await page.clock.pauseAt(new Date('2026-11-29T10:10:00Z'));
  await page.clock.runFor(200);
  await openLabPanel(page);
  await page.locator('#scenario').selectOption('wake');
  await page.locator('#lineup-p2').selectOption('bandit');
  for (const pane of ['#baseline', '#experiment']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p2', 'bandit');
  }
  expect(errors).toEqual([]);
});

test('the public pickers offer the released Bandit and the Story bandit chapter stages him in the manager office', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production roster routes on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.goto(`${origin}/game.html?versusSelect=1&lang=ru`);
  await expect(page.locator('#versus-select')).toBeVisible();
  const cards = page.locator('.versus-select-card');
  await expect(cards, 'the public versus roster offers the released fighters').toHaveCount(8);
  await expect(page.locator('#versus-card-bandit'), 'the released Bandit has a public versus card').toHaveCount(1);
  await expect(page.locator('#versus-card-grandma')).toHaveCount(1);

  await page.goto(`${origin}/practice.html`);
  const arenaEl = page.locator('#arena');
  await expect(arenaEl).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  for (let i = 0; i < 300 && (await arenaEl.getAttribute('data-phase')) !== 'fighting'; i++) await page.waitForTimeout(20);
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-pause-picker')).toBeVisible();
  await page.locator('#practice-pause-picker button[data-practice-mode="free"]').click();
  await expect(arenaEl).toHaveAttribute('data-practice-mode', 'free', { timeout: 15_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-free-setup')).toBeVisible();
  const players = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLButtonElement>('#practice-free-setup [data-player]')].map(button => button.dataset.player ?? ''));
  expect(players, 'the free-practice picker offers the released fighters').toEqual(['boxer', 'worker', 'officer', 'animator', 'slider', 'grandma', 'bandit', 'angelika']);

  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'bandit' }));
  });
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-12-22T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'bandit');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', 'bandit');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Бандит');
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(page.locator('#arena')).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(page.locator('#arena')).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(page.locator('.worker-hud strong')).toHaveText('БАНДИТ');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('bandit-story-bandit-manager-office-1366x768-ru.png') });
  expect(errors).toEqual([]);
});
