// Evidence capture for #825: the story Officer on the Warmup precinct fight now
// spaces his gun around his own shepherd. The script reaches the real fight,
// plays a direct approach and a dog block followed by an approach, and records
// from the arena diagnostics when the dog stops threatening the Boxer (leave)
// and when the next gun aim starts, plus the Boxer acting in between and both
// specials still firing. Screenshots are full-viewport stills of the key states.
// Usage: node tests/capture-issue-825.mjs <baseUrl> <outDir> <gitSha>
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:4825/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-825-'));
const sha = process.argv[4] ?? 'unknown';
mkdirSync(out, { recursive: true });

const settings = (difficulty, soundEnabled) => JSON.stringify({
  version: 1, locale: 'ru', difficulty, soundEnabled,
  dev: { showHitboxes: false, combatCameraEnabled: false },
});
const arena = page => page.locator('#arena');
const hp = async page => Number((await page.locator('#player-hp').textContent())?.split('/')[0]?.trim());
const workerHp = async page => Number((await page.locator('#worker-hp').textContent())?.split('/')[0]?.trim());
const attr = (page, key) => arena(page).getAttribute(`data-${key}`);
const fightPhase = page => attr(page, 'phase');
const fightTime = async page => Number(await attr(page, 'time'));
const workerDog = page => attr(page, 'worker-dog').then(value => value ?? '');
const workerAction = page => attr(page, 'worker-action').then(value => value ?? '');
const playerAction = page => attr(page, 'player-action').then(value => value ?? '');

async function skipIntro(page) {
  await page.locator('#game-scene').waitFor({ state: 'attached' });
  await page.locator('#stage').focus();
  await page.keyboard.down('Space');
  await page.clock.runFor(850);
  await page.keyboard.up('Space');
  await page.clock.runFor(80);
}

async function waitScene(page, scene) {
  await page.waitForFunction(id => {
    const element = document.querySelector('#game-scene');
    return element?.dataset.scene === id && element.dataset.load === 'ready';
  }, scene, { timeout: 60_000 });
}

async function runUntil(page, limit, step, check) {
  for (let elapsed = 0; elapsed < limit; elapsed += step) {
    await page.clock.runFor(step);
    if (await check()) return elapsed + step;
  }
  throw new Error(`condition not reached within ${limit} ms`);
}

/** Opens the real story route to the Officer fight; the player waits at neutral. */
async function reachOfficerFight(page, difficulty, soundEnabled) {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings(difficulty, soundEnabled));
  await page.addInitScript(() => {
    window.__dogWhistles = 0;
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      createOscillator() {
        const oscillator = super.createOscillator();
        const schedule = oscillator.frequency.setValueAtTime.bind(oscillator.frequency);
        oscillator.frequency.setValueAtTime = (value, at) => {
          if (value >= 1800) window.__dogWhistles += 1;
          return schedule(value, at);
        };
        return oscillator;
      }
    };
  });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(`${base}/game.html?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#new-game').click();
  await skipIntro(page);
  await waitScene(page, 'prologue');
  await skipIntro(page);
  await waitScene(page, 'worker');
  await skipIntro(page);
  await page.waitForFunction(() => document.querySelector('#arena')?.dataset.loaded === 'true', null, { timeout: 60_000 });
  await runUntil(page, 3000, 20, async () => await fightPhase(page) === 'fighting');
  // The Worker chapter is the authored win gate before the Officer.
  for (let i = 0; i < 320; i++) {
    if (await fightPhase(page) !== 'fighting') break;
    const px = Number(await attr(page, 'player-x')), wx = Number(await attr(page, 'worker-x'));
    const key = wx >= px ? 'KeyD' : 'KeyA';
    await page.keyboard.up(key === 'KeyD' ? 'KeyA' : 'KeyD');
    await page.keyboard.down(key);
    await page.clock.runFor(120);
    await page.keyboard.press('KeyJ');
    await page.clock.runFor(220);
  }
  await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD');
  await page.clock.runFor(3000);
  await page.waitForFunction(() => document.querySelector('#arena')?.dataset.phase === 'win', null, { timeout: 60_000 });
  await page.locator('#fight-continue').click();
  await waitScene(page, 'precinct');
  await skipIntro(page);
  await page.waitForFunction(() => document.querySelector('#arena')?.dataset.loaded === 'true', null, { timeout: 60_000 });
  await runUntil(page, 5000, 20, async () => await fightPhase(page) === 'fighting');
}

async function capture(page, name) {
  await page.locator('.arena-shell').screenshot({ path: path.join(out, `${name}.png`) });
  await page.screenshot({ path: path.join(out, `${name}-full.png`) });
}

/** Records [time, value] the first time the reader returns a truthy match. */
async function mark(page, limit, step, read) {
  let value = null, at = null;
  await runUntil(page, limit, step, async () => {
    value = await read();
    if (value) at = await fightTime(page);
    return !!value;
  });
  return { at, value };
}

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ledger = { sha, viewport: '1366x768', locale: 'ru', difficulty: 'warmup', runs: {} };

// Run A — direct approach: walk toward the Officer from the first fighting step.
{
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await reachOfficerFight(page, 'warmup', false);
  await runUntil(page, 3000, 20, async () => (await workerDog(page)).startsWith('call@'));
  await page.keyboard.down('KeyD');
  await runUntil(page, 6000, 20, async () => (await workerDog(page)).startsWith('hold@'));
  const bite = { at: await fightTime(page), playerHp: await hp(page) };
  await capture(page, 'approach-bite');
  await page.keyboard.up('KeyD');
  await runUntil(page, 6000, 20, async () => (await workerDog(page)).startsWith('leave@'));
  const leaveAt = await fightTime(page);
  await capture(page, 'approach-leave');
  // The gun waits out the tail: the next aim starts no earlier than 0.6 s later.
  const aim = await mark(page, 8000, 20, async () => {
    const action = await workerAction(page);
    return action === 'shot' || action === 'shotDown' ? action : null;
  });
  await capture(page, 'approach-aim');
  const bullet = await mark(page, 4000, 20, async () => {
    const shots = Number(await attr(page, 'shots') ?? 0);
    return shots > 0 && await attr(page, 'shot-owner') === 'worker' ? await attr(page, 'shot-kind') : null;
  });
  await capture(page, 'approach-bullet');
  // Between and after the specials the Boxer answers: approach and jab.
  await page.keyboard.down('KeyD');
  await page.clock.runFor(400);
  const jabAt = await fightTime(page);
  const workerHpBefore = await workerHp(page);
  await page.keyboard.press('KeyJ');
  await page.clock.runFor(500);
  const jab = { at: jabAt, playerAction: await playerAction(page), workerHpBefore, workerHpAfter: await workerHp(page) };
  await page.keyboard.up('KeyD');
  await capture(page, 'approach-counter');
  // The call stays in the kit: the second shepherd still comes after its wait.
  const secondDog = await mark(page, 20_000, 40, async () => (await workerDog(page)).startsWith('call@') ? 'call' : null);
  const whistles = await page.evaluate(() => window.__dogWhistles);
  ledger.runs.approach = {
    bite, leaveAt, aimAt: aim.at, aimKind: aim.value, bulletAt: bullet.at, bulletKind: bullet.value,
    gapLeaveToAim: aim.at === null ? null : Number((aim.at - leaveAt).toFixed(3)),
    jab, secondDogCallAt: secondDog.at, whistles,
    playerHpEnd: await hp(page), workerHpEnd: await workerHp(page),
  };
  await context.close();
}

// Run B — a dog block followed by an approach: the blocked snap frees the Boxer
// for the whole leaving tail, and the aim starts only after it.
{
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await reachOfficerFight(page, 'warmup', false);
  await runUntil(page, 3000, 20, async () => (await workerDog(page)).startsWith('call@'));
  await page.keyboard.down('KeyL');
  await runUntil(page, 8000, 20, async () => (await workerDog(page)).startsWith('snap@'));
  const snap = { at: await fightTime(page), playerHp: await hp(page) };
  await capture(page, 'block-snap');
  await runUntil(page, 6000, 20, async () => (await workerDog(page)).startsWith('leave@'));
  const leaveAt = await fightTime(page);
  await capture(page, 'block-leave');
  // The Boxer uses the freed tail to close the distance himself.
  await page.keyboard.up('KeyL');
  await page.keyboard.down('KeyD');
  const walkedFrom = Number(await attr(page, 'player-x'));
  await page.clock.runFor(500);
  const walkedDuringTail = { from: walkedFrom, to: Number(await attr(page, 'player-x')), dogStill: await workerDog(page) };
  const aim = await mark(page, 8000, 20, async () => {
    const action = await workerAction(page);
    return action === 'shot' || action === 'shotDown' ? action : null;
  });
  await page.keyboard.up('KeyD');
  await capture(page, 'block-aim');
  const blockedShot = await mark(page, 6000, 20, async () => {
    const shots = Number(await attr(page, 'shots') ?? 0);
    return shots > 0 && await attr(page, 'shot-owner') === 'worker' ? await attr(page, 'shot-kind') : null;
  });
  const whistles = await page.evaluate(() => window.__dogWhistles);
  ledger.runs.blockCounter = {
    snap, leaveAt, walkedDuringTail, aimAt: aim.at, aimKind: aim.value,
    gapLeaveToAim: aim.at === null ? null : Number((aim.at - leaveAt).toFixed(3)),
    shotAt: blockedShot.at, shotKind: blockedShot.value, whistles,
    playerHpEnd: await hp(page),
  };
  await context.close();
}

writeFileSync(path.join(out, 'ledger.json'), JSON.stringify(ledger, null, 2));
await browser.close();
console.log(JSON.stringify(ledger, null, 2));
