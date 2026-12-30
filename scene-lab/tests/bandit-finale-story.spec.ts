import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { duration, winBanditFight } from './gamepad-helpers.ts';
import {
  arena, attr, diag, evidenceDir, keyDriver, openStoryFight, seedSettings, waitPhase,
} from './bandit-finale-helpers.ts';

test.use({ video: 'off' });

async function hpWorker(page: Parameters<typeof openStoryFight>[0]): Promise<number> {
  return Number((await page.locator('#worker-health').getAttribute('aria-valuenow')) ?? '0');
}

for (const difficulty of ['warmup', 'street'] as const) {
  test(`Story finale ${difficulty}: original opening cutscene, shipped severity, real-keyboard play, defeat/Retry, victory and epilogue continuation (#1131)`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop Story finale route');
    test.setTimeout(600_000);
    const outDir = evidenceDir(info, `story-lifecycle-${difficulty}`);
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 1366, height: 768 });
    await seedSettings(page, { stage: 'bandit', difficulty, seed: 9013 });
    await openStoryFight(page, difficulty, { fullCutscene: difficulty === 'warmup' });
    const record: Record<string, unknown> = {
      issue: 1131, stage: 'bandit', scene: scenes.find(s => s.id === 'bandit')?.id, arena: 'mfc-manager-office',
      difficulty, shippedDifficultyData: await attr(page, 'difficulty'),
      cutsceneEntry: difficulty === 'warmup' ? 'natural full opening cutscene duration played to fight' : 'original cutscene loaded then real Space-hold skip',
      banditHpText: await page.locator('#worker-hp').textContent(), playerHpText: await page.locator('#player-hp').textContent(),
      canChargeAtStart: await attr(page, 'worker-can-charge') };
    await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
    await expect(page.locator('#player-hp')).toHaveText('200 / 200');
    expect(await attr(page, 'worker-can-charge')).toBe('1');
    await page.screenshot({ path: path.join(outDir, `${difficulty}-story-fight-start-1366x768-ru.jpg`), type: 'jpeg', quality: 85 });

    // Real keyboard play: guard incoming threats and land low-strike answers on foot until Bandit loses HP.
    const kd = keyDriver(page);
    const seenActions = new Set<string>();
    let blocksOrGuards = 0, retaliationHits = 0, lastWhp = 240;
    for (let i = 0; i < 700 && (await hpWorker(page)) === 240; i++) {
      const d = await diag(page);
      if (d.phase !== 'fighting') break;
      if (d.wAct) seenActions.add(d.wAct);
      if (d.pBlock === 'impact') blocksOrGuards++;
      if (d.wHp < lastWhp) { retaliationHits++; }
      lastWhp = d.wHp;
      const gap = Math.abs(d.wx - d.px), toward = d.wx > d.px ? 'KeyD' : 'KeyA';
      if (d.wAct) {
        await kd.apply(new Set(d.wAct === 'banditGroundWave' ? ['KeyS', 'KeyL'] : ['KeyS', 'KeyL']));
      } else if (gap > 150) {
        await kd.apply(new Set([toward]));
      } else if (d.pAct === '' && d.pRe === '') {
        await kd.apply(new Set(['KeyS']));
        await page.keyboard.down('KeyJ');
        await page.clock.runFor(30);
        await page.keyboard.up('KeyJ');
      } else {
        await kd.apply(new Set());
      }
      await page.clock.runFor(30);
    }
    await kd.releaseAll();
    const dAfterPlay = await diag(page);
    Object.assign(record, {
      earlyPlay: {
        seenActions: [...seenActions], guardImpacts: blocksOrGuards, retaliationHits,
        banditHpAfterEarlyPlay: dAfterPlay.wHp, banditHpDamage: +(240 - dAfterPlay.wHp).toFixed(1),
        playerHpAfter: dAfterPlay.pHp,
      },
    });
    expect(dAfterPlay.wHp, `${difficulty}: real keyboard answers damage Bandit during play`).toBeLessThan(240);

        if ((await attr(page, 'phase')) === 'fighting') {
      for (let i = 0; i < 600 && (await page.locator('body').getAttribute('data-result')) === ''; i++) await page.clock.runFor(500);
    }
    await expect(page.locator('body')).toHaveAttribute('data-result', 'loss', { timeout: 60_000 });
    await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
    await expect(page.locator('#result-card')).toBeVisible();
    await expect(page.locator('#restart')).toBeVisible();
    await expect(page.locator('#fight-continue')).toBeHidden();
    const lossToken = Number(await page.locator('body').getAttribute('data-token'));
    await page.screenshot({ path: path.join(outDir, `${difficulty}-story-loss-1366x768-ru.jpg`), type: 'jpeg', quality: 85 });

    await page.locator('#restart').click();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
    await expect(page.locator('body')).toHaveAttribute('data-stage', 'bandit');
    expect(Number(await page.locator('body').getAttribute('data-token'))).toBe(lossToken + 1);
    await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
    await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
    await expect(page.locator('#player-hp')).toHaveText('200 / 200');
    await waitPhase(page, 'fighting');
    await arena(page).focus();
    await expect(arena(page)).toHaveAttribute('data-worker-can-charge', '1');
    await expect(arena(page)).toHaveAttribute('data-side-throw', '');
    await expect(arena(page)).toHaveAttribute('data-worker-sky-landing', '');
    await expect(arena(page)).toHaveAttribute('data-transfer', '');
    Object.assign(record, { retry: { tokenBefore: lossToken, tokenAfter: Number(await page.locator('body').getAttribute('data-token')), canCharge: await attr(page, 'worker-can-charge'), banditHp: await attr(page, 'worker-hp') } });
    await page.screenshot({ path: path.join(outDir, `${difficulty}-story-retry-1366x768-ru.jpg`), type: 'jpeg', quality: 85 });

    // Ordinary victory via real keyboard controller route -> epilogue continuation.
    await winBanditFight(page);
    await expect(arena(page)).toHaveAttribute('data-phase', 'win', { timeout: 60_000 });
    await expect(page.locator('body')).toHaveAttribute('data-result', 'win');
    await expect(page.locator('#fight-continue')).toBeVisible();
    await expect(page.locator('#restart')).toBeHidden();
    await page.screenshot({ path: path.join(outDir, `${difficulty}-story-win-1366x768-ru.jpg`), type: 'jpeg', quality: 85 });
    await page.locator('#fight-continue').click();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
    await expect(page.locator('body')).toHaveAttribute('data-stage', 'epilogue');
    await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'epilogue');
    await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
    await page.screenshot({ path: path.join(outDir, `${difficulty}-story-epilogue-1366x768-ru.jpg`), type: 'jpeg', quality: 85 });
    await page.clock.runFor(duration('epilogue') + 500);
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'completed');
    Object.assign(record, { finish: { phase: 'win', epilogueReached: true, campaignCompleted: true, durationEpilogueMs: Math.round(duration('epilogue')) } });
    writeFileSync(path.join(outDir, `story-lifecycle-${difficulty}.json`), JSON.stringify(record, null, 2));
    expect(errors).toEqual([]);
  });
}
