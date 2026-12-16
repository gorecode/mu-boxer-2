import { expect, test } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

// The corner witness (#818): the production Versus route in Chrome drives the
// Officer's standing baton uppercut against a Worker pinned at the wall, with
// the Worker seat on its own keyboard holding the standing block after the
// first clean hit — the approved reproduction. Ordinary input shows the whole
// defender-side sequence contract: the launch arcs decline inside one sequence,
// the exhausted sequence ends in the shared terminal knockdown instead of
// another launch, the recovery hands the defender a real turn and the held
// standing block then stops the next repeat. The standing launcher carries no
// clean-hit recovery tail (#817), so the corner juggle stays tight and the
// defender-side budget is the bound that ends it.
const origin = harness.previewBase;

interface Sample { y: number; reaction: string; blocking: boolean; hp: number; x: number; action: string }

test('the versus corner loop shows diminishing lift, the terminal knockdown and the held block taking effect', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
  })));
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-14T10:00:00Z'));
  // The production journey: Play Together → the two-human Versus, the Officer for the
  // keyboard seat p1 and the Worker for seat p2 on its own layout.
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  const maxX = 1445;
  // Seat p1 walks the pair into the right wall; the idle Worker body is pinned by the
  // ordinary separation until both bodies stand at the corner.
  await page.locator('#arena').focus();
  await page.keyboard.down('d');
  for (let i = 0; i < 400; i++) {
    await page.clock.runFor(100);
    const x = Number(await arena.getAttribute('data-player-x'));
    const w = Number(await arena.getAttribute('data-worker-x'));
    if (w > maxX - 90 && x > w - 260) break;
  }
  await page.keyboard.up('d');
  expect(Number(await arena.getAttribute('data-worker-x')), 'the Worker is pinned at the wall').toBeGreaterThan(maxX - 140);
  // The launcher spam: Up + Light on the Officer seat through real keyboard input — the
  // standing launcher with no clean-hit recovery tail — presses chained tight enough to
  // fill the command buffer like the reproduction. Sampling stops once the witness is
  // complete.
  const samples: Sample[] = [];
  let blockHeld = false;
  let terminalIndex = -1;
  let sawGuardBlock = false;
  // The hp drops mark the accepted contacts; each contact's arc gain is the height the
  // launch added from where it met the defender — the diminishing lift, per contact.
  const gains: number[] = [];
  let segmentStart = 0;
  let lastHp = 240;
  await page.keyboard.down('w');
  for (let i = 0; i < 1600; i++) {
    await page.keyboard.down('j');
    await page.clock.runFor(8);
    await page.keyboard.up('j');
    await page.clock.runFor(8);
    // After the first clean hit the Worker seat keeps its standing block held.
    const hpNow = Number((await page.locator('#worker-health').getAttribute('aria-valuenow'))!);
    if (!blockHeld && hpNow < 240) { await page.keyboard.down('5'); blockHeld = true; }
    const sample: Sample = {
      y: Number(await arena.getAttribute('data-worker-y')),
      reaction: String(await arena.getAttribute('data-worker-reaction')),
      blocking: String(await arena.getAttribute('data-worker-blocking')) === 'true',
      hp: hpNow,
      x: Number(await arena.getAttribute('data-worker-x')),
      action: String(await arena.getAttribute('data-player-action')),
    };
    samples.push(sample);
    if (sample.hp < lastHp) {
      // The segment before this drop holds the previous contact's arc; the first drop
      // only opens the first contact's own segment.
      if (gains.length > 0 || segmentStart > 0) gains.push(Math.max(...samples.slice(segmentStart).map(s => s.y)) - samples[segmentStart]!.y);
      segmentStart = samples.length - 1;
      lastHp = sample.hp;
    }
    if (sample.reaction === 'down' && terminalIndex < 0) terminalIndex = samples.length - 1;
    if (terminalIndex >= 0 && samples.length - 1 > terminalIndex && sample.reaction === 'guard' && sample.hp === lastHp) sawGuardBlock = true;
    if (sample.hp <= 0) break;
    if (terminalIndex >= 0 && sawGuardBlock && gains.length >= 3) break;
  }
  await page.keyboard.up('w');
  await page.keyboard.up('5');
  gains.push(Math.max(...samples.slice(segmentStart).map(s => s.y)) - samples[segmentStart]!.y);
  const launches = samples.filter(s => s.reaction === 'launch' && s.y > 0);
  const free = samples.filter(s => s.reaction === '' && s.y === 0);
  if (process.env.CORNER_DEBUG) {
    for (let i = 0; i < samples.length; i += 20) console.log('s' + i, JSON.stringify(samples[i]));
    console.log('gains', JSON.stringify(gains), 'launches', launches.length, 'free', free.length,
      'lastHp', samples.at(-1)!.hp, 'blockHeld', blockHeld, 'terminal', terminalIndex >= 0, 'guardBlock', sawGuardBlock);
  }
  // The diminishing sequence: the authored lift first, then visibly smaller arcs per
  // accepted contact of the same uninterrupted sequence, and the contact that fills the
  // airborne budget adds no arc at all — the terminal knockdown.
  expect(launches.length, 'the corner loop produced repeated launches').toBeGreaterThanOrEqual(3);
  expect(gains.length, 'the contacts resolved into distinct arcs').toBeGreaterThanOrEqual(4);
  expect(gains[0]!, 'the first launcher adds the authored lift arc').toBeGreaterThan(70);
  expect(gains[1]!, 'the second airborne contact adds the 75% arc').toBeLessThan(gains[0]! * 0.85);
  expect(gains[2]!, 'the third airborne contact adds the 50% arc').toBeLessThan(gains[1]! * 0.85);
  expect(gains[3]!, 'the exhausted sequence adds no fourth arc').toBeLessThan(5);
  // The recovery handed the defender a real turn: grounded and free, then the held
  // standing block took effect and stopped the next repeats while the spam continued.
  expect(free.length, 'the loop handed the defender grounded free ticks').toBeGreaterThanOrEqual(2);
  expect(blockHeld, 'the Worker seat held its standing block after the first hit').toBe(true);
  expect(sawGuardBlock, 'the held block stopped the next repeats after the recovery').toBe(true);
  // The finite budget kept the cornered defender alive through the witnessed window.
  expect(samples.at(-1)!.hp, 'the worker survived the witness window').toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
