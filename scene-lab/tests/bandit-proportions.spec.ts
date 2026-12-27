import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  actionBecomes, arena, attr, diag, hpBar, openStoryFight, openVersusHuman, positionHumanGap, seedSettings,
  settleBoth,
} from './bandit-finale-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';

const revisedIdle = '/art/fight/bandit-proportions/idle-a.webp';
const revisedNearStraight = '/art/fight/bandit-proportions/near-straight.webp';

function versionedResponses(page: Page): Map<string, number> {
  const responses = new Map<string, number>();
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.pathname.includes('/art/fight/bandit-proportions/')) {
      responses.set(url.pathname.slice(url.pathname.indexOf('/art/fight/')), response.status());
    }
  });
  return responses;
}

for (const seat of ['p1', 'p2'] as const) {
  test(`Bandit uses the revised art in public Versus ${seat}, with a close near straight hit`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'same-camera desktop acceptance in both facings');
    test.setTimeout(90_000);
    const evidence = verificationDirectory(info, 'issue-1172');
    const responses = versionedResponses(page);
    const slot = seat === 'p1' ? 'player' : 'worker';
    const opponent = seat === 'p1' ? 'worker' : 'player';
    await page.setViewportSize({ width: 1366, height: 768 });
    await seedSettings(page, { difficulty: 'street', seed: 5511 });
    await openVersusHuman(page, seat === 'p1' ? 'bandit' : 'boxer', seat === 'p2' ? 'bandit' : 'boxer');
    await expect(arena(page)).toHaveAttribute(`data-${slot}-character`, 'bandit');
    expect(responses.get(revisedIdle)).toBe(200);
    expect(responses.get(revisedNearStraight)).toBe(200);
    expect([...responses.values()].every(status => status === 200)).toBe(true);
    await page.screenshot({ path: join(evidence, 'bandit-standing.jpg') });

    const gap = await positionHumanGap(page, 165, slot);
    expect(gap).toBeLessThan(185);
    const down = seat === 'p2' ? 'ArrowDown' : null;
    if (down) {
      await page.keyboard.down(down);
      await page.clock.runFor(64);
      await page.screenshot({ path: join(evidence, 'bandit-crouch.jpg') });
    }
    const beforeJab = await hpBar(page, slot);
    const jab = seat === 'p1' ? 'Digit1' : 'KeyJ';
    await page.keyboard.down(jab);
    await page.clock.runFor(24);
    await page.keyboard.up(jab);
    expect(await actionBecomes(page, opponent, 'jab')).toBe(true);
    await page.clock.runFor(230);
    if (down) {
      expect(await hpBar(page, slot)).toBe(beforeJab);
      await page.keyboard.up(down);
    } else {
      expect(await hpBar(page, slot)).toBeLessThan(beforeJab);
    }
    await settleBoth(page);
    await positionHumanGap(page, 165, slot);
    const before = await hpBar(page, opponent);
    const key = seat === 'p1' ? 'KeyJ' : 'Digit1';
    await page.keyboard.down(key);
    await page.clock.runFor(24);
    await page.keyboard.up(key);
    expect(await actionBecomes(page, slot, 'banditNearStraight')).toBe(true);
    for (let frame = 0; frame < 24 && await attr(page, `${slot}-cel`) !== 'active'; frame++) {
      await page.clock.runFor(8);
    }
    await expect(arena(page)).toHaveAttribute(`data-${slot}-cel`, 'active');
    await page.screenshot({ path: join(evidence, 'bandit-near-straight-contact.jpg') });
    await page.clock.runFor(160);
    expect(await hpBar(page, opponent)).toBeLessThan(before);
  });
}

test('Story manager’s office loads the revised sprites and runs Bandit’s finale policy', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'same-camera desktop Story acceptance');
  test.setTimeout(90_000);
  const evidence = verificationDirectory(info, 'issue-1172');
  const responses = versionedResponses(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await seedSettings(page, { stage: 'bandit', difficulty: 'street', seed: 9013 });
  await openStoryFight(page, 'street');
  expect(responses.get(revisedIdle)).toBe(200);
  expect(responses.get('/art/fight/bandit-proportions/run-hit.webp')).toBe(200);
  await page.screenshot({ path: join(evidence, 'bandit-story-manager-office.jpg') });
  const witnessed = new Set<string>();
  for (let frame = 0; frame < 120 && witnessed.size === 0; frame++) {
    const state = await diag(page);
    if (state.wAct?.startsWith('bandit')) witnessed.add(state.wAct);
    await page.clock.runFor(60);
  }
  expect(witnessed.size).toBeGreaterThan(0);
});
