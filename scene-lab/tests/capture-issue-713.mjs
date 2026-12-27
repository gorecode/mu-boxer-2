// Evidence capture for #713: the story CPU's first shepherd call on Warmup and
// Street. The script reaches the real Officer story fight, records the visible
// cue/run/contact stills with sound off on Warmup, and repeats the first call
// after a pause-restart to record an ordinary missed response and a successful
// held guard. The ledger records the observed HP and the chosen model timings.
// Usage: node tests/capture-issue-713.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:4713/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-713-'));
mkdirSync(out, { recursive: true });

const settings = (difficulty, soundEnabled) => JSON.stringify({
  version: 1, locale: 'ru', difficulty, soundEnabled,
  dev: { showHitboxes: false, combatCameraEnabled: false },
});
const arena = page => page.locator('#arena');
const hp = async page => Number((await page.locator('#player-hp').textContent())?.split('/')[0]?.trim());
const attr = (page, key) => arena(page).getAttribute(`data-${key}`);
const fightPhase = page => attr(page, 'phase');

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

/** The dog call starts on the first fighting step; return the model timing of the chosen profile. */
const timing = {
  warmup: { cue: 600, entry: 760, contact: 2760, press: 300 },
  street: { cue: 100, entry: 260, contact: 1510, press: 60 },
};

async function capture(page, name) {
  await page.locator('.arena-shell').screenshot({ path: path.join(out, `${name}.png`) });
  await page.screenshot({ path: path.join(out, `${name}-full.png`) });
  writeFileSync(path.join(out, `${name}.json`), JSON.stringify({
    hp: await hp(page), time: await attr(page, 'time'), phase: await fightPhase(page),
    difficulty: await attr(page, 'difficulty'), sound: await page.evaluate(() => JSON.parse(localStorage.getItem('mu-boxer.settings') ?? '{}').soundEnabled),
  }, null, 1));
}

const workerDog = page => attr(page, 'worker-dog').then(value => value ?? '');

/** Waits for the live summon to report the wanted phase prefix on the arena's diagnostic row. */
async function waitDog(page, prefix, limit = 20_000) {
  return runUntil(page, limit, 20, async () => (await workerDog(page)).startsWith(prefix));
}

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ledger = { chosen: timing, runs: {} };
for (const [difficulty, soundEnabled] of [['warmup', false], ['street', true]]) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await reachOfficerFight(page, difficulty, soundEnabled);
  await waitDog(page, 'call@', 3000);
  const startHp = await hp(page);
  const t = timing[difficulty];
  const suffix = soundEnabled ? '' : '-sound-off';
  ledger.runs[difficulty] = { soundEnabled, startHp };
  // The first call: read the visible cue, then hold the guard before contact.
  await page.clock.runFor(t.press);
  const cueDog = await workerDog(page);
  await capture(page, `${difficulty}-cue${suffix}`);
  await page.keyboard.down('KeyL');
  await waitDog(page, 'run@', 5000);
  const entryDog = await workerDog(page);
  await capture(page, `${difficulty}-guard-entry${suffix}`);
  await waitDog(page, 'snap@', 6000);
  const guardDog = await workerDog(page);
  const guardedHp = await hp(page);
  const guardWhistles = await page.evaluate(() => window.__dogWhistles);
  await capture(page, `${difficulty}-guard-contact${suffix}`);
  ledger.runs[difficulty].guard = { cueDog, entryDog, guardDog, guardedHp, guardWhistles };
  // Keep the guard up through the wait, then release only as the repeat call
  // begins: the second dog is the ordinary missed response.
  await runUntil(page, 10_000, 20, async () => (await workerDog(page)) === '');
  await waitDog(page, 'call@', 20_000);
  const missedStartHp = await hp(page);
  await page.keyboard.up('KeyL');
  await page.clock.runFor(t.press);
  await capture(page, `${difficulty}-miss-cue${suffix}`);
  await waitDog(page, 'hold@', 6000);
  const missDog = await workerDog(page);
  const missedHp = await hp(page);
  await capture(page, `${difficulty}-miss-bite${suffix}`);
  ledger.runs[difficulty].miss = { missDog, startHp: missedStartHp, afterHp: missedHp };
  await context.close();
}
writeFileSync(path.join(out, 'ledger.json'), JSON.stringify(ledger, null, 2));
await browser.close();
console.log(JSON.stringify(ledger, null, 2));
