import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { moves } from '../src/fight/moves.ts';
import { angelikaReaches } from '../src/fight/angelika-brain.ts';
import { pinRoundSeed } from './round-seed.ts';
import { skipIntro } from './cutscene-input.ts';

/**
 * The real Story chapter host smoke for the released Angelika (#1090): the
 * shipped `service` stage already authors the `angelika` identity in the
 * `dressing-room` arena. The real host resolves the authored route data and
 * runs the named CPU policy, which walks in and lands a grounded hit on the
 * idle Boxer.
 */
const host = harness.devUrl('/tests/fixtures/angelika-service-story.html');

test('the real service Story host stages Angelika with the named CPU policy in the dressing room', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'story host smoke with clock control');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await pinRoundSeed(page); // The walk-in opening has a different range from the opening fan.
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-24T09:00:00Z'));
  await page.goto(`${host}?difficulty=street&renderScale=0.25`);

  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', 'service');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'dressing-room');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena).toHaveAttribute('data-arena', 'dressing-room');
  await expect(arena).toHaveAttribute('data-opponent-character', 'angelika');
  expect(await page.evaluate(() => (window as unknown as { angelikaServiceStory: { stage(): { id: string; character: string | null; arena: string | null } } }).angelikaServiceStory.stage()))
    .toEqual({ id: 'service', character: 'angelika', arena: 'dressing-room' });

  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  const boxerHp0 = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
  let actionSeen = false, actionStartGap = Infinity;
  for (let i = 0; i < 140 && Number(await page.locator('#player-health').getAttribute('aria-valuenow')) === boxerHp0; i++) {
    await page.clock.runFor(50);
    const action = (await arena.getAttribute('data-worker-action')) ?? '';
    if (action !== '' && !actionSeen) {
      actionStartGap = Math.abs(Number(await arena.getAttribute('data-worker-x')) - Number(await arena.getAttribute('data-player-x')));
    }
    actionSeen ||= action !== '';
  }
  const reach = angelikaReaches({ moves } as unknown as Parameters<typeof angelikaReaches>[0]);
  const standingMeasure = Math.min(reach.nearPalm, reach.farBackhand, reach.shoulderBump, reach.toeNudge, reach.rehearsalKick);
  expect(actionSeen, 'the named Story CPU Angelika starts a grounded action').toBe(true);
  expect(actionStartGap, 'the named Story CPU walked into its calibrated contact measure before striking').toBeLessThanOrEqual(standingMeasure + 12);
  expect(Number(await page.locator('#player-health').getAttribute('aria-valuenow')), 'the named Story CPU scores on the idle Boxer').toBeLessThan(boxerHp0);
  expect(errors).toEqual([]);
});

interface ArenaSnapshot {
  phase: string; px: number; wx: number; pAct: string; wAct: string; pContacts: string;
  wRe: string; pRe: string; wHp: number; pHp: number; wGuard: number;
}

async function readArena(page: Page): Promise<ArenaSnapshot> {
  return page.evaluate(() => {
    const c = document.querySelector('#arena')!;
    const hp = (id: string) => Number(document.getElementById(id)!.getAttribute('aria-valuenow'));
    return {
      phase: c.getAttribute('data-phase') ?? '', px: Number(c.getAttribute('data-player-x')), wx: Number(c.getAttribute('data-worker-x')),
      pAct: c.getAttribute('data-player-action') ?? '', wAct: c.getAttribute('data-worker-action') ?? '',
      pContacts: c.getAttribute('data-player-contacts') ?? '', wRe: c.getAttribute('data-worker-reaction') ?? '',
      pRe: c.getAttribute('data-player-reaction') ?? '', wHp: hp('worker-health'), pHp: hp('player-health'),
      wGuard: hp('worker-guard'),
    };
  });
}

async function seedStreetSettings(page: Page, stage?: string): Promise<void> {
  await page.addInitScript(st => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'en', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    if (st) localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: st }));
  }, stage ?? null);
}

test('desktop Versus Against CPU on Street exits repeated crouching uppercut pressure with real keyboard (#1170)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop PvCPU route');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedStreetSettings(page);
  await page.clock.install({ time: new Date('2026-12-25T12:00:00Z') });
  await page.goto(`${harness.previewBase}/game.html?lang=en&renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-12-25T13:00:00Z'));

  // Real menu and picker clicks: Versus -> Against CPU -> human Boxer P1 vs CPU Angelika P2 on default Street difficulty.
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-edit-p2').click();
  await page.locator('#versus-card-angelika').click();
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'boxer-angelika');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');

  const arena = page.locator('#arena');
  for (let i = 0; i < 200 && (await arena.getAttribute('data-phase')) !== 'fighting'; i++) await page.clock.runFor(50);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');

  // Real keyboard walk into ~187-196 world units of Angelika.
  let s = await readArena(page);
  const walkKey = s.wx > s.px ? 'KeyD' : 'KeyA';
  await page.keyboard.down(walkKey);
  try {
    for (let i = 0; i < 400; i++) {
      await page.clock.runFor(16);
      s = await readArena(page);
      if (Math.abs(s.wx - s.px) <= 194) break;
    }
  } finally {
    await page.keyboard.up(walkKey);
  }
  const startGap = Math.abs(s.wx - s.px);
  expect(startGap).toBeGreaterThanOrEqual(187);
  expect(startGap).toBeLessThanOrEqual(196);
  const startWorkerHp = s.wHp, startPlayerHp = s.pHp;

  // Hold S and tap K ~3 times per second for 15 seconds of real game clock.
  await page.keyboard.down('KeyS');
  let guardImpacts = 0, prevWRe = s.wRe, whiffedUppers = 0, inUpper = false, curUpperContacts = false;
  try {
    for (let cycle = 0; cycle < 45 && s.phase === 'fighting' && s.wHp > 0; cycle++) {
      await page.keyboard.down('KeyK');
      const segments = [40, 33, 33, 33, 33, 33, 33, 33, 33, 33, 24];
      let released = false;
      for (const ms of segments) {
        await page.clock.runFor(ms);
        if (!released) { await page.keyboard.up('KeyK'); released = true; }
        s = await readArena(page);
        if (s.wRe === 'guard' && prevWRe !== 'guard') guardImpacts++;
        prevWRe = s.wRe;
        if (s.pAct === 'upper') {
          if (!inUpper) inUpper = true;
          if (s.pContacts !== '') curUpperContacts = true;
        } else if (inUpper) {
          if (!curUpperContacts) whiffedUppers++;
          inUpper = false;
          curUpperContacts = false;
        }
      }
    }
  } finally {
    await page.keyboard.up('KeyS');
    await page.keyboard.up('KeyK');
  }

  // Real defense (guard impacts and/or genuine whiffs of the launcher) plus landed
  // punish answers: distinct from merely walking, and Angelika is no longer KO'd.
  expect(guardImpacts + whiffedUppers).toBeGreaterThanOrEqual(6);
  expect(whiffedUppers).toBeGreaterThanOrEqual(5);
  expect(startWorkerHp - s.wHp).toBeLessThanOrEqual(25);
  expect(s.wHp).toBeGreaterThan(0);
  expect(s.phase).toBe('fighting');
  expect(s.pHp).toBeLessThanOrEqual(startPlayerHp - 50);
  expect(errors).toEqual([]);
});

async function openProductionStoryFight(page: Page): Promise<void> {
  await seedStreetSettings(page, 'service');
  await page.clock.install({ time: new Date('2026-12-25T12:00:00Z') });
  await page.goto(`${harness.previewBase}/game.html?lang=en&renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-12-25T13:00:00Z'));
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'service');
  await skipIntro(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'service');
  await expect(page.locator('body')).toHaveAttribute('data-arena', 'dressing-room');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  for (let i = 0; i < 200 && (await arena.getAttribute('data-phase')) !== 'fighting'; i++) await page.clock.runFor(50);
  expect(await arena.getAttribute('data-phase')).toBe('fighting');
  await arena.focus();
}

test('production Story dressing-room fight threatens idle player, allows defense, retaliation and progress (#1170)', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on the desktop project');
  test.setTimeout(300_000);

  // Pass 1: an idle player is threatened by the named policy.
  {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    try {
      const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
      await openProductionStoryFight(page);
      const hp0 = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
      for (let i = 0; i < 120 && Number(await page.locator('#player-health').getAttribute('aria-valuenow')) === hp0; i++) await page.clock.runFor(50);
      expect(Number(await page.locator('#player-health').getAttribute('aria-valuenow'))).toBeLessThan(hp0);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }

  // Pass 2: real keyboard guard defends her offense, real keyboard attacks retaliate and win, and continue advances Story.
  {
    const page2 = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    try {
      const errors: string[] = []; page2.on('pageerror', error => errors.push(error.message));
      await openProductionStoryFight(page2);
    const arena = page2.locator('#arena');

    await page2.keyboard.down('KeyS');
    await page2.keyboard.down('KeyL');
    const hpBeforeGuard = Number(await page2.locator('#player-health').getAttribute('aria-valuenow'));
    let guardImpacts = 0, prevPRe = '', markCatches = 0, prevLink = '', markReleases = 0, prevReleased = '';
    for (let i = 0; i < 180; i++) {
      await page2.clock.runFor(20);
      const pRe = (await arena.getAttribute('data-player-reaction')) ?? '';
      if (pRe === 'guard' && prevPRe !== 'guard') guardImpacts++;
      prevPRe = pRe;
      const link = (await arena.getAttribute('data-back-to-mark')) ?? '';
      if (link !== '' && prevLink === '') markCatches++;
      prevLink = link;
      const released = (await arena.getAttribute('data-back-to-mark-released')) ?? '';
      if (released === 'true' && prevReleased !== 'true') markReleases++;
      prevReleased = released;
    }
    await page2.keyboard.up('KeyL');
    await page2.keyboard.up('KeyS');
    const hpAfterGuard = Number(await page2.locator('#player-health').getAttribute('aria-valuenow'));
    expect(guardImpacts).toBeGreaterThanOrEqual(1);
    // Back to Your Mark (#1178) is the one documented answer to a sustained held
    // guard at close reach: the guard still stops every ordinary strike, the
    // public read starts a legal catch, one window forces at most one catch, and
    // the only damage through the guard is that release at its own damage.
    expect(markCatches).toBeGreaterThanOrEqual(1);
    expect(markReleases).toBeLessThanOrEqual(1);
    expect(hpAfterGuard).toBe(hpBeforeGuard - moves.angelikaBackToMark.damage * markReleases);

    const heldKeys = new Set<string>();
    const setKey = async (key: string, down: boolean): Promise<void> => {
      if (down && !heldKeys.has(key)) { await page2.keyboard.down(key); heldKeys.add(key); }
      if (!down && heldKeys.has(key)) { await page2.keyboard.up(key); heldKeys.delete(key); }
    };
    try {
      for (let i = 0; i < 4000; i++) {
        const phase = await arena.getAttribute('data-phase');
        if (phase === 'win') break;
        if (phase !== 'fighting') { await page2.clock.runFor(50); continue; }
        const px = Number(await arena.getAttribute('data-player-x'));
        const wx = Number(await arena.getAttribute('data-worker-x'));
        const gap = Math.abs(wx - px);
        const toward = gap > 150;
        const workerAction = (await arena.getAttribute('data-worker-action')) ?? '';
        const threaten = workerAction !== '';
        const playerAction = (await arena.getAttribute('data-player-action')) ?? '';
        await setKey('KeyA', toward && wx < px);
        await setKey('KeyD', toward && wx > px);
        await setKey('KeyL', threaten);
        await setKey('KeyS', !toward || threaten);
        if (!toward && !threaten && playerAction === '') {
          await page2.keyboard.down('KeyJ');
          await page2.clock.runFor(30);
          await page2.keyboard.up('KeyJ');
        } else {
          await page2.clock.runFor(20);
        }
      }
    } finally {
      for (const key of [...heldKeys]) await setKey(key, false);
      await page2.keyboard.up('KeyJ');
    }
    await page2.clock.runFor(3200);
    await expect(page2.locator('body')).toHaveAttribute('data-result', 'win');
    await expect(page2.locator('#fight-continue')).toBeVisible();
    await page2.locator('#fight-continue').click();
    await page2.clock.runFor(400);
      await expect(page2.locator('body')).toHaveAttribute('data-screen', 'cutscene');
      await expect(page2.locator('body')).toHaveAttribute('data-stage', 'queue');
      expect(errors).toEqual([]);
    } finally {
      await page2.close();
    }
  }
});
