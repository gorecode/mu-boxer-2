import { fighterVitals } from '../src/fight/fighters.ts';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  actionBecomes, actionClears, arena, attr, diag, EIGHT_SPECIALS, evidenceDir, hpBar,
  installClockOnce, keyboardSpecialChord, openVersusHuman, pauseClockAt, positionHumanGap,
  seedSettings, settleBoth, waitPhase, origin,
} from './bandit-finale-helpers.ts';

test.use({ video: 'off' });

for (const humanSeat of ['p1', 'p2'] as const) {
  test(`human Versus ${humanSeat.toUpperCase()} Bandit runs all eight specials on real keyboard plus neutral Light normal (#1131)`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop human Versus selector/controller path');
    test.setTimeout(480_000);
    const outDir = evidenceDir(info, `versus-human-${humanSeat}`);
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 1366, height: 768 });
    await seedSettings(page, { difficulty: 'street', seed: 5511 });
    const p1Char = humanSeat === 'p1' ? 'bandit' : 'boxer', p2Char = humanSeat === 'p2' ? 'bandit' : 'boxer';
    await openVersusHuman(page, p1Char, p2Char);
    await expect(arena(page)).toHaveAttribute('data-player-character', p1Char);
    await expect(arena(page)).toHaveAttribute('data-worker-character', p2Char);

    const meSlot = humanSeat === 'p1' ? 'player' : 'worker', otherSlot = humanSeat === 'p1' ? 'worker' : 'player';
    const startedKinds: string[] = [];
    for (const kind of EIGHT_SPECIALS.filter(k => k !== 'banditNineCan')) {
      await settleBoth(page);
      const targetGap = kind === 'banditFloorTile' ? 925 : kind === 'banditHeadlong' ? 480 : kind === 'banditGroundWave' ? 520 : kind === 'banditSkyBelly' ? 330 : kind === 'banditTumble' ? 330 : 165;
      await positionHumanGap(page, targetGap, meSlot, 14);
      await keyboardSpecialChord(page, kind, humanSeat);
      const ok = await actionBecomes(page, meSlot, kind);
      if (ok) startedKinds.push(kind);
      if (ok && (kind === 'banditSkyBelly' || kind === 'banditFloorTile')) {
        await page.screenshot({ path: path.join(outDir, `${humanSeat}-${kind}-human-chord-1366x768-ru.jpg`), type: 'jpeg', quality: 85 });
      }
      expect(ok, `human ${humanSeat}: real chord starts ${kind} (got ${await attr(page, `${meSlot}-action`)})`).toBe(true);
      await actionClears(page, meSlot);
      await page.clock.runFor(450);
    }

    // Red '9' can human route on this Versus seat: opponent human lowers Bandit below max HP (< half), then real chord heals once.
    await settleBoth(page);
    const meHpId = humanSeat === 'p1' ? 'player' : 'worker';
    const halfHp = fighterVitals('bandit').hp / 2;
    const lightKey = humanSeat === 'p1' ? 'Digit1' : 'KeyJ';
    for (let i = 0; i < 160; i++) {
      const meHp = await hpBar(page, meHpId);
      if (meHp < halfHp) break;
      const meX = Number(await attr(page, `${meSlot}-x`)), opX = Number(await attr(page, `${otherSlot}-x`));
      if (Math.abs(meX - opX) > 185) await positionHumanGap(page, 160, otherSlot, 16);
      if ((await attr(page, `${otherSlot}-action`)) === '' && (await attr(page, `${otherSlot}-reaction`)) === '') {
        await page.keyboard.down(lightKey); await page.clock.runFor(24); await page.keyboard.up(lightKey);
      }
      await page.clock.runFor(50);
    }
    const hpBeforeCan = await hpBar(page, meHpId);
    expect(hpBeforeCan, `human ${humanSeat}: opponent keys lowered Bandit below half HP for can route`).toBeLessThan(halfHp);
    await settleBoth(page);
    // Back Bandit out or position with separation so can sequence completes cleanly.
    await positionHumanGap(page, 430, meSlot, 35);
    await keyboardSpecialChord(page, 'banditNineCan', humanSeat);
    const canOk = await actionBecomes(page, meSlot, 'banditNineCan');
    expect(canOk, `human ${humanSeat}: real Forward -> Back + Heavy starts Red '9' can below half HP`).toBe(true);
    startedKinds.push('banditNineCan');
    await actionClears(page, meSlot);
    await page.clock.runFor(400);
    const hpAfterCan = await hpBar(page, humanSeat === 'p1' ? 'player' : 'worker');
    expect(hpAfterCan, `human ${humanSeat}: completed can sequence healed once`).toBeGreaterThan(hpBeforeCan);
    expect(await attr(page, `${meSlot}-can-charge`), 'can charge spent once').toBe('0');

    // Ordinary neutral Light still resolves through shared hand alternation after specials.
    await settleBoth(page);
    await positionHumanGap(page, 170, meSlot, 15);
    const normalLightKey = humanSeat === 'p1' ? 'KeyJ' : 'Digit1';
    await page.keyboard.press(normalLightKey);
    const lightStarted = await actionBecomes(page, meSlot, 'banditNearStraight');
    expect(lightStarted, `human ${humanSeat}: neutral Light after specials still starts near straight`).toBe(true);
    startedKinds.push('banditNearStraight');

    writeFileSync(path.join(outDir, `versus-human-${humanSeat}.json`), JSON.stringify({ humanSeat, startedKinds, hpBeforeCan, hpAfterCan }, null, 2));
    expect(errors).toEqual([]);
  });
}


test('public Versus Against CPU selector starts the named Bandit policy kit on P2 CPU (#1131)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop Versus CPU route');
  test.setTimeout(240_000);
  const outDir = evidenceDir(info, 'versus-cpu');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedSettings(page, { difficulty: 'street', seed: 6621 });
  await installClockOnce(page);
  await page.goto(`${origin}/game.html?lang=ru`);
  await pauseClockAt(page);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await page.locator('#versus-card-bandit').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  for (let i = 0; i < 200 && (await attr(page, 'phase')) !== 'fighting'; i++) await page.clock.runFor(100);
  await waitPhase(page, 'fighting');
  await arena(page).focus();
  const cpuVersusActions = new Set<string>();
  for (let i = 0; i < 200 && cpuVersusActions.size < 3; i++) {
    const d = await diag(page);
    if (d.wAct) cpuVersusActions.add(d.wAct);
    await page.clock.runFor(100);
  }
  expect(cpuVersusActions.size, `Versus CPU Bandit starts named policy kit (${[...cpuVersusActions].join(', ')})`).toBeGreaterThanOrEqual(2);
  await page.screenshot({ path: path.join(outDir, 'versus-cpu-bandit-actions-1366x768-ru.jpg'), type: 'jpeg', quality: 85 });
  writeFileSync(path.join(outDir, 'versus-cpu.json'), JSON.stringify({ cpuVersusActions: [...cpuVersusActions] }, null, 2));
  expect(errors).toEqual([]);
});
