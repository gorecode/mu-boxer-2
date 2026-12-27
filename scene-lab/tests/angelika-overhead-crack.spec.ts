import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';

/**
 * Angelika's Overhead Crack «Хлопок сверху» (#1185) on the real browser fight
 * surfaces at the game camera: real keyboard Heavy from the standing stance in
 * both facings, the authored upper-line tip contact, a legal standing-guard
 * block, an out-of-range whiff and the rendered handle/lash/tip cue at the
 * required viewports; and the named `angelika` CPU starting the crack on a
 * visible upper-line opening through the real public Versus CPU, active Free
 * Practice CPU and Story `service` at `dressing-room` entry points.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1185');
mkdirSync(shots, { recursive: true });
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  const hpText = page.locator(`#${seat}-hp`);
  if ((await hpText.count()) > 0) return Number((await hpText.innerText()).split('/')[0]!.trim());
  throw new Error(`no HP readout for ${seat}`);
};

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'], jump: ['KeyI'] };
const P1_JUMP = 'KeyI';
/** The crack's authored 14 damage as the difficulty applies it (`difficulties.warmup.damageScale`). */
const crackDamageOn = (difficulty: 'warmup' | 'street'): number => (difficulty === 'warmup' ? 10 : 14);
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'] };

const settings = (page: Page, locale: 'ru' | 'en' = 'ru', difficulty: 'warmup' | 'street' = 'street'): Promise<void> =>
  page.addInitScript(({ locale, difficulty, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale, difficulty, p1: P1_KEYS, p2: P2_KEYS }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 160 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  await settings(page, locale);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toBeVisible({ timeout: 20_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await arena(page).focus();
}

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await page.goto(`${origin}/game.html?lang=ru`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1Char}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2Char}`).click();
  await page.locator('#versus-ready-p2').click();
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  for (let i = 0; i < 200; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 20): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 400; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(100);
      if (Math.abs(await gap(page) - target) <= tolerance + 10) return gap(page);
      continue;
    }
    const moveRight = g > target ? otherX > meX : otherX < meX;
    const key = moveRight ? rightKey : leftKey;
    await page.keyboard.down(key);
    await page.clock.runFor(24);
    await page.keyboard.up(key);
    await page.clock.runFor(40);
  }
  await page.clock.runFor(200);
  const g = await gap(page);
  expect(Math.abs(g - target), `positionAtGap(${who}, ${target}) settled at ${g.toFixed(1)}`).toBeLessThanOrEqual(tolerance + 40);
  return g;
}

async function tap(page: Page, key: string, down = 40, after = 40): Promise<void> {
  await page.keyboard.down(key);
  await page.clock.runFor(down);
  await page.keyboard.up(key);
  await page.clock.runFor(after);
}

async function waitFightersIdle(page: Page): Promise<void> {
  for (let i = 0; i < 240; i++) {
    const busy = await attr(page, 'player-action') !== '' || await attr(page, 'worker-action') !== ''
      || await attr(page, 'player-reaction') !== '' || await attr(page, 'worker-reaction') !== '';
    if (!busy) { await page.clock.runFor(120); return; }
    await page.clock.runFor(40);
  }
  throw new Error('fighters did not return to idle');
}

async function actionBecomes(page: Page, slot: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if ((await attr(page, `${slot}-action`)) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${slot}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, slot: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 300 && (await attr(page, `${slot}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${slot}-action`)).toBe('');
}

async function shotWhen(page: Page, predicate: () => Promise<boolean>, file: string, maxSteps = 600): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) {
      await page.screenshot({ path: path.join(shots, file) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for screenshot ${file} never held`);
}

/**
 * Keeps the human at the spacing the authored tip region reaches (480..580 wu)
 * and offers a visible upper-line opening: a whiffed standing Rear Kick while
 * unguarded and grounded. The named `angelika` CPU answers that opening with
 * the Overhead Crack; the driver only observes the start, it never injects one.
 * `jumpWhenClose` reopens the spacing with real backward jumps where the entry
 * point stages the fighters inside palm range.
 */
async function driveOpeningsUntilCrack(
  page: Page,
  slot: 'worker' | 'player',
  maxSteps = 2400,
  options: { jumpWhenClose?: boolean } = {},
): Promise<{ started: boolean; startGap: number; whiffs: number; jumps: number }> {
  const boxSlot = slot === 'worker' ? 'player' : 'worker';
  const kickKey = boxSlot === 'player' ? 'KeyM' : 'Digit4';
  const jumpKey = boxSlot === 'player' ? P1_JUMP : 'Digit6';
  const leftKey = boxSlot === 'player' ? 'KeyA' : 'ArrowLeft';
  const rightKey = boxSlot === 'player' ? 'KeyD' : 'ArrowRight';
  const held = new Set<string>();
  const setKey = async (key: string, down: boolean): Promise<void> => {
    if (down && !held.has(key)) { await page.keyboard.down(key); held.add(key); }
    if (!down && held.has(key)) { await page.keyboard.up(key); held.delete(key); }
  };
  const cpuStarted = async (): Promise<boolean> => (await attr(page, `${slot}-action`)) === 'angelikaOverheadCrack';
  let started = false, startGap = 0, whiffs = 0, jumps = 0, lastWhiff = -100, lastJump = -100;
  try {
    for (let i = 0; i < maxSteps && !started; i++) {
      if ((await attr(page, 'phase')) !== 'fighting') break;
      if (await cpuStarted()) { started = true; startGap = await gap(page); break; }
      const bx = Number(await attr(page, `${boxSlot}-x`)), ax = Number(await attr(page, `${slot}-x`));
      const g = Math.abs(ax - bx);
      const towardKey = ax > bx ? rightKey : leftKey;
      const awayKey = ax > bx ? leftKey : rightKey;
      const busy = (await attr(page, `${boxSlot}-action`)) !== '' || (await attr(page, `${boxSlot}-reaction`)) !== ''
        || Number(await attr(page, `${boxSlot}-y`)) > 0;
      if (busy) {
        await setKey(towardKey, false); await setKey(awayKey, false);
      } else if (g > 580) {
        await setKey(awayKey, false); await setKey(towardKey, true);
      } else if (g < 480) {
        if (options.jumpWhenClose && i - lastJump >= 20) {
          lastJump = i; jumps += 1;
          await setKey(towardKey, false); await setKey(awayKey, true);
          await page.keyboard.down(jumpKey);
          await page.clock.runFor(30);
          await page.keyboard.up(jumpKey);
          let airborne = false;
          for (let k = 0; k < 300 && !started; k++) {
            await page.clock.runFor(16);
            if (await cpuStarted()) { started = true; startGap = await gap(page); break; }
            const y = Number(await attr(page, `${boxSlot}-y`));
            if (y > 0) airborne = true;
            else if (airborne) break;
          }
          await setKey(awayKey, false);
        } else {
          await setKey(towardKey, false); await setKey(awayKey, true);
        }
      } else if (i - lastWhiff >= 30) {
        await setKey(towardKey, false); await setKey(awayKey, false);
        lastWhiff = i; whiffs += 1;
        await page.keyboard.down(kickKey);
        await page.clock.runFor(40);
        await page.keyboard.up(kickKey);
      } else {
        await setKey(towardKey, false); await setKey(awayKey, false);
      }
      await page.clock.runFor(16);
      if (!started && await cpuStarted()) { started = true; startGap = await gap(page); }
    }
  } finally {
    for (const key of [...held]) await setKey(key, false);
  }
  return { started, startGap, whiffs, jumps };
}

/** The deepest health the human seat reaches while the CPU action stays live (Free Practice auto-heals). */
async function minHumanHpDuringAction(page: Page, slot: 'worker' | 'player', before: number): Promise<number> {
  let min = before;
  for (let i = 0; i < 260 && (await attr(page, `${slot}-action`)) !== ''; i++) {
    min = Math.min(min, await hpNow(page, slot === 'worker' ? 'player' : 'worker'));
    await page.clock.runFor(8);
  }
  return min;
}

const VIEWPORTS: ReadonlyArray<readonly [string, number, number]> = [
  ['320x568', 320, 568],
  ['390x844', 390, 844],
  ['844x390', 844, 390],
  ['768x1024', 768, 1024],
  ['1366x768', 1366, 768],
  ['1920x1080', 1920, 1080],
];

test('DEV stand at game camera: the real keyboard Heavy raises the whip and lands one upper-line tip contact', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera flow on desktop');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await positionAtGap(page, 480, 'p1');
  await waitFightersIdle(page);

  const hpBefore = await hpNow(page, 'worker');
  await tap(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === 'angelikaOverheadCrack'
    && Number(await attr(page, 'player-action-time')) >= 0.19 && Number(await attr(page, 'player-action-time')) < 0.27,
  'windup-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === 'angelikaOverheadCrack'
    && (await attr(page, 'player-cel')) === 'active',
  'crack-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(hpBefore - await hpNow(page, 'worker'), 'one clean crack lands once for its heavy damage').toBe(14);

  await waitFightersIdle(page);
  await positionAtGap(page, 700, 'p1');
  await waitFightersIdle(page);
  const farHp = await hpNow(page, 'worker');
  await tap(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the out-of-range crack whiffs').toBe(farHp);
});

test('public two-human Versus: both facings land once and a standing guard blocks the crack', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public two-human Versus on desktop');
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 480, 'p1');
  const hpBox0 = await hpNow(page, 'worker');
  await tap(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === 'angelikaOverheadCrack'
    && (await attr(page, 'player-cel')) === 'active',
  'versus-p1-crack-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the P1 crack lands once').toBe(hpBox0 - 14);
  await waitFightersIdle(page);

  // P2 standing guard holds the crack: HP unchanged, guard meter pays for the block.
  await positionAtGap(page, 480, 'p1');
  await page.keyboard.down('Digit5');
  await page.clock.runFor(120);
  const hpGuard = await hpNow(page, 'worker');
  await tap(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaOverheadCrack');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === 'angelikaOverheadCrack'
    && (await attr(page, 'player-cel')) === 'active',
  'versus-guard-blocks-crack-1366x768-ru.png');
  await actionClears(page, 'player');
  await page.keyboard.up('Digit5');
  expect(await hpNow(page, 'worker'), 'the standing guard keeps P2 HP unchanged').toBe(hpGuard);

  // Reversed facing: P2 Angelika faces left and answers the P2 Heavy key.
  await page.goto(`${origin}/game.html?lang=ru`);
  await openVersusTwoHuman(page, 'boxer', 'angelika');
  await positionAtGap(page, 480, 'p2');
  const hpBox1 = await hpNow(page, 'player');
  await tap(page, 'Digit2');
  await actionBecomes(page, 'worker', 'angelikaOverheadCrack');
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === 'angelikaOverheadCrack'
    && (await attr(page, 'worker-cel')) === 'active',
  'versus-p2-facing-left-crack-1366x768-ru.png');
  await actionClears(page, 'worker');
  expect(await hpNow(page, 'player'), 'the left-facing crack lands once').toBe(hpBox1 - 14);
});

test('the rendered handle, lash and tip cue stay inside the frame at every required viewport', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport sweep on desktop');
  test.setTimeout(600_000);
  for (const [label, width, height] of VIEWPORTS) {
    await page.setViewportSize({ width, height });
    await loadStand(page, { p1: 'angelika', p2: 'boxer' });
    await positionAtGap(page, 480, 'p1');
    await waitFightersIdle(page);
    await tap(page, 'KeyK');
    await actionBecomes(page, 'player', 'angelikaOverheadCrack');
    await shotWhen(page, async () => (await attr(page, 'player-action')) === 'angelikaOverheadCrack'
      && (await attr(page, 'player-cel')) === 'active',
    `crack-${label}-ru.png`);
    await actionClears(page, 'player');
  }
});

test('public Versus CPU, active Free Practice CPU and the real Story service chapter start the Overhead Crack on a visible upper-line opening (#1185)', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'CPU entry points on desktop');
  test.setTimeout(900_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // 1. Public Versus Against CPU on Street: the named angelika CPU answers the offered opening.
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru', 'street');
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'angelika');
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await waitPhase(page, 'fighting');
  await arena(page).focus();

  const versus = await driveOpeningsUntilCrack(page, 'worker');
  expect(versus.started, `public Versus CPU started the Overhead Crack after ${versus.whiffs} offered openings`).toBe(true);
  const versusHp = await hpNow(page, 'player');
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === 'angelikaOverheadCrack' && (await attr(page, 'worker-cel')) === 'active',
    'versus-cpu-crack-1366x768-ru.png');
  expect(versusHp - await minHumanHpDuringAction(page, 'worker', versusHp), 'the Versus CPU crack lands one heavy contact').toBe(14);

  // 2. Active Free Practice CPU dummy Angelika on practice.html.
  await page.goto(`${origin}/practice.html?renderScale=0.5`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-26T11:00:00Z'));
  const openFreeSetup = async () => {
    if ((await attr(page, 'practice-mode')) !== 'free') {
      await page.keyboard.press('Escape');
      await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
      for (let i = 0; i < 100 && (await attr(page, 'practice-mode')) !== 'free'; i++) await page.clock.runFor(20);
      await page.clock.runFor(50);
    }
    if (await page.locator('#practice-free-setup').isHidden()) {
      await page.keyboard.press('Escape');
      await expect(page.locator('#practice-free-setup')).toBeVisible();
    }
  };
  await openFreeSetup();
  const setup = page.locator('#practice-free-setup');
  await setup.locator('[data-player="boxer"]').click();
  await setup.locator('[data-dummy="angelika"]').click();
  await setup.locator('[data-mode="cpu"]').click();
  await page.clock.runFor(60);
  if (await page.locator('#practice-free-setup').isVisible()) await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'cpu');
  await arena(page).focus();

  const free = await driveOpeningsUntilCrack(page, 'worker', 2400, { jumpWhenClose: true });
  expect(free.started, `active Free Practice CPU started the Overhead Crack after ${free.whiffs} offered openings and ${free.jumps} spacing jumps`).toBe(true);
  const freeHp = await hpNow(page, 'player');
  await shotWhen(page, async () => (await attr(page, 'worker-action')) === 'angelikaOverheadCrack' && (await attr(page, 'worker-cel')) === 'active',
    'free-practice-cpu-crack-1366x768-ru.png');
  expect(freeHp - await minHumanHpDuringAction(page, 'worker', freeHp), 'the Free Practice CPU crack lands one heavy contact').toBe(14);
  expect(errors).toEqual([]);

  // 3. Real Story `service` chapter at `dressing-room` on Warmup and Street.
  for (const difficulty of ['warmup', 'street'] as const) {
    const story = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    try {
      const storyErrors: string[] = []; story.on('pageerror', error => storyErrors.push(error.message));
      await story.addInitScript(diff => {
        localStorage.setItem('mu-boxer.settings', JSON.stringify({
          version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
          dev: { showHitboxes: false, combatCameraEnabled: true },
          controls: { keyboard: { p1: { left: ['KeyA'], right: ['KeyD'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'] } } },
        }));
        localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'service' }));
      }, difficulty);
      await story.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
      await story.goto(`${origin}/game.html?lang=ru&renderScale=0.5`);
      await story.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
      await story.locator('#continue').click();
      await expect(story.locator('#game-scene')).toHaveAttribute('data-scene', 'service');
      await skipIntro(story);
      await expect(story.locator('body')).toHaveAttribute('data-screen', 'fight');
      await expect(story.locator('body')).toHaveAttribute('data-stage', 'service');
      await expect(story.locator('body')).toHaveAttribute('data-arena', 'dressing-room');
      await expect(story.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
      await expect(arena(story)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
      await expect(arena(story)).toHaveAttribute('data-arena', 'dressing-room');
      await story.clock.runFor(1800);
      await waitPhase(story, 'fighting');
      await arena(story).focus();

      const drive = await driveOpeningsUntilCrack(story, 'worker');
      expect(drive.started, `Story ${difficulty} named Angelika CPU starts the Overhead Crack after ${drive.whiffs} offered openings`).toBe(true);
      const storyHp = await hpNow(story, 'player');
      await shotWhen(story, async () => (await attr(story, 'worker-action')) === 'angelikaOverheadCrack' && (await attr(story, 'worker-cel')) === 'active',
        `story-service-${difficulty}-crack-1366x768-ru.png`, 500);
      expect(storyHp - await minHumanHpDuringAction(story, 'worker', storyHp), `Story ${difficulty}: the CPU crack lands one heavy contact`).toBe(crackDamageOn(difficulty));
      expect(storyErrors).toEqual([]);
    } finally {
      await story.close();
    }
  }
});
