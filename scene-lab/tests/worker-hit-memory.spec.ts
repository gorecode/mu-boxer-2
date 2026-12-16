import { expect, test, type Locator, type Page } from '@playwright/test';
import { verificationFramePath } from './verification-frames.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Production acceptance of the hit-history memory (#407), tightened by #414: the asserted
 * sequence must be one that only the memory produces. On the pre-#409 build both scenarios
 * also reached the old aggregate counts (any block, any counter), because the regular
 * threatened guard and the regular counter already produce them. So the test follows the
 * memory's own observable chain: confirmed applications of one base command land first
 * (real HP loss under real keyboard input); then the next application of the same command
 * is met by the armed prepared defense itself — the `data-worker-prepared` diagnostic
 * carries the familiar kind on the frames right before the contact resolves defended;
 * then the regular counter lands on the boxer. A plain block or a plain counter cannot
 * satisfy the middle step, because the diagnostic stays empty during their contact.
 * The technique-switch case is verified too: one confirmed application of a different
 * command must not arm or show a prepared defense of its kind. The acceptance frames
 * land in the run's own outputDir (#415); WORKER_HIT_MEMORY_VERIFICATION_DIR redirects
 * them to the committed verification folder for explicit manufacturing.
 */
const arena = (page: Page): Locator => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => await arena(page).getAttribute(`data-${key}`) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key) || NaN);
const hp = async (page: Page, who: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${who}-hp`).textContent())?.split('/')[0]?.trim());
const guardWidth = async (page: Page, who: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${who}-guard`).evaluate(node => node.style.width)).replace('%', ''));
/** The familiar kind the prepared defense is currently holding the stance for; empty while none is armed (#414). */
const preparedKind = async (page: Page): Promise<string> => await attr(page, 'worker-prepared');
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
/** Whether the Worker is currently unable to act: hurt reaction, air time or his own move. */
const workerBusy = async (page: Page): Promise<boolean> =>
  (await attr(page, 'worker-reaction')) !== '' || (await num(page, 'worker-y')) > 0 || (await attr(page, 'worker-action')) !== '';

/** jab and cross are one base command to the memory; every other kind counts as itself. */
const baseCommand = (kind: string): string => kind === 'cross' ? 'jab' : kind;

/** Confirmed applications of the repeated command, the met prepared defense and the counter behind it. */
interface Adaptation {
  landed: number;
  repeatHits: number;
  landedAtMet: number;
  met: boolean;
  counter: boolean;
}

/** The sequence the memory owes (#414): confirmed repeats land, then the prepared stance meets the familiar contact, then the counter answers. */
function assertAdaptation(a: Adaptation): void {
  expect(a.landed, 'the repeated technique never landed its confirming applications').toBeGreaterThanOrEqual(a.repeatHits);
  expect(a.met, 'the prepared defense never met the familiar contact: only the older regular answers were observed').toBe(true);
  expect(a.landedAtMet, 'the prepared defense met the familiar contact before its repeat was confirmed').toBeGreaterThanOrEqual(a.repeatHits);
  expect(a.counter, 'no counter contact followed the prepared defense').toBe(true);
}

/** One real closing step with the keyboard, like the repro's approach taps. */
async function stepIn(page: Page): Promise<void> {
  await page.keyboard.down('KeyD');
  await page.clock.runFor(160);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(60);
}

/** Watches the boxer's HP for a real contact; the counter behind a defended contact lands inside this window. */
async function watchPlayerDrop(page: Page, ms: number): Promise<boolean> {
  const before = await hp(page, 'player');
  for (let i = 0, steps = Math.ceil(ms / 30); i < steps; i++) {
    await page.clock.runFor(30);
    if ((await hp(page, 'player')) < before) return true;
  }
  return false;
}

/**
 * The sweep variant: the blocked contact knocks the Worker just past the counter's
 * 320px reach, so the watch closes the distance with real steps while it waits —
 * the regular counter fires the moment the gate opens, inside its 0.85s window.
 */
async function watchCounterClosing(page: Page, ms: number): Promise<boolean> {
  const before = await hp(page, 'player');
  for (let i = 0, steps = Math.ceil(ms / 60); i < steps; i++) {
    if ((await gap(page)) > 300) await stepIn(page);
    await page.clock.runFor(60);
    if ((await hp(page, 'player')) < before) return true;
  }
  return false;
}

/** What one attacking press resolved into: a landed application, a defended contact, and whether the prepared stance held right before it. */
interface PressOutcome { landed: boolean; defended: boolean; preparedMet: boolean }

/**
 * One light press sampled frame by frame. The contact of jab/cross resolves inside
 * ~80–300 ms of the keydown, so the loop watches HP and the guard drain while keeping
 * the previous sample's prepared kind: a defended contact counts as met by the defense
 * only when the diagnostic still carried the familiar command on the frame right
 * before the contact (the first contact itself clears the window).
 */
async function lightPress(page: Page): Promise<PressOutcome> {
  const outcome: PressOutcome = { landed: false, defended: false, preparedMet: false };
  const workerHp = await hp(page, 'worker'), guardBefore = await guardWidth(page, 'worker');
  await page.keyboard.down('KeyJ');
  let prevKind = '';
  for (let frame = 0; frame < 24; frame++) {
    await page.clock.runFor(30);
    const kind = baseCommand(await preparedKind(page));
    if ((await hp(page, 'worker')) < workerHp) { prevKind = kind; outcome.landed = true; break; }
    if ((await guardWidth(page, 'worker')) < guardBefore - 2) {
      outcome.defended = true;
      outcome.preparedMet = prevKind === 'jab';
      break;
    }
    prevKind = kind;
  }
  await page.keyboard.up('KeyJ');
  return outcome;
}

/**
 * One sweep press (down + back + kick) sampled frame by frame. The contact resolves
 * inside ~150–350 ms; the armed defense for it is the held low stance, so the familiar
 * kind on the previous sample is what makes a defended contact count as met.
 */
async function sweepPress(page: Page): Promise<PressOutcome> {
  const outcome: PressOutcome = { landed: false, defended: false, preparedMet: false };
  const workerHp = await hp(page, 'worker'), guardBefore = await guardWidth(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyA');
  await page.keyboard.down('KeyN');
  await page.clock.runFor(60);
  await page.keyboard.up('KeyN');
  let prevKind = '';
  for (let frame = 0; frame < 20; frame++) {
    await page.clock.runFor(30);
    const kind = await preparedKind(page);
    if ((await hp(page, 'worker')) < workerHp) { prevKind = kind; outcome.landed = true; break; }
    if ((await guardWidth(page, 'worker')) < guardBefore - 2) {
      outcome.defended = true;
      outcome.preparedMet = prevKind === 'crouchSweep';
      break;
    }
    prevKind = kind;
  }
  // Stand up at once: the counter behind a defended contact is a high poke, and a
  // still-crouching boxer would make it whiff instead of landing.
  await page.keyboard.up('KeyS');
  await page.keyboard.up('KeyA');
  return outcome;
}

/** Waits out the Worker's knockdown and rise after a landed sweep, keeping the sampling clock running. */
async function waitForWorkerFree(page: Page, ms = 4000): Promise<void> {
  for (let i = 0, steps = Math.ceil(ms / 40); i < steps; i++) {
    await page.clock.runFor(40);
    if (!(await workerBusy(page))) return;
  }
}

test('light jab/cross pressure on «отдельный бой»: confirmed repeats land, the prepared defense meets the next one and counters', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install({ time: new Date('2026-12-07T09:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-07T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('.arena-shell').focus();
  // Close the opening distance first: the light reach starts working around ~340px.
  for (let i = 0; i < 20 && (await gap(page)) > 300; i++) await stepIn(page);
  const track: Adaptation = { landed: 0, repeatHits: 2, landedAtMet: 0, met: false, counter: false };
  let blockFrame = false, counterFrame = false;
  for (let i = 0; i < 18 && !track.counter; i++) {
    if ((await gap(page)) > 300) await stepIn(page);
    const outcome = await lightPress(page);
    if (outcome.landed) track.landed++;
    // The defense the memory owes: the prepared stance held right before the contact resolved defended.
    if (outcome.preparedMet && !track.met) {
      track.met = true;
      track.landedAtMet = track.landed;
      if (!blockFrame) {
        blockFrame = true;
        await page.locator('.arena-shell').screenshot({ path: verificationFramePath(info, '02-light-pressure-blocked.png') });
      }
    }
    if (track.met && !track.counter && (outcome.defended || outcome.landed)) {
      // The defense hands over to the existing answers: a real counter contact lands on the boxer.
      if (await watchPlayerDrop(page, track.met && outcome.preparedMet ? 900 : 400)) {
        track.counter = true;
        if (!counterFrame) {
          counterFrame = true;
          await page.locator('.arena-shell').screenshot({ path: verificationFramePath(info, '03-worker-counter-lands.png') });
        }
      }
    } else if (outcome.landed) {
      // Keep the next press inside the armed window: a short real step runs during the Worker's hitstun.
      await stepIn(page);
    }
  }
  expect(errors, errors.join('; ')).toEqual([]);
  assertAdaptation(track);
  // The technique switch: one confirmed application of a different command must not arm or show its defense.
  let switchPreparedSeen = false, switchResolved = false;
  for (let attempt = 0; attempt < 3 && !switchResolved; attempt++) {
    if ((await gap(page)) > 400) await stepIn(page);
    const workerHp = await hp(page, 'worker'), guardBefore = await guardWidth(page, 'worker');
    await page.keyboard.down('KeyS');
    await page.keyboard.down('KeyA');
    await page.keyboard.down('KeyN');
    await page.clock.runFor(60);
    await page.keyboard.up('KeyN');
    for (let frame = 0; frame < 20; frame++) {
      await page.clock.runFor(30);
      if ((await preparedKind(page)) === 'crouchSweep') switchPreparedSeen = true;
      if ((await hp(page, 'worker')) < workerHp || (await guardWidth(page, 'worker')) < guardBefore - 2) { switchResolved = true; break; }
    }
    await page.keyboard.up('KeyS');
    await page.keyboard.up('KeyA');
    await page.clock.runFor(250);
  }
  expect(switchPreparedSeen, 'a different technique armed the prepared defense before its own confirmed repeat').toBe(false);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('01-light-pressure-end.png') });
});

test('sweep pressure on «Против CPU»: confirmed sweeps land, the risen worker meets the next one with the low stance and counters', async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
  })));
  await page.clock.install({ time: new Date('2026-12-07T09:00:00Z') });
  await page.goto('./game.html?lang=ru');
  await page.clock.pauseAt(new Date('2026-12-07T10:00:00Z'));
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  // The CPU opponent keeps a real brain: the pick stage answers the Worker.
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  for (let i = 0; i < 100 && (await attr(page, 'phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('.arena-shell').focus();
  const track: Adaptation = { landed: 0, repeatHits: 2, landedAtMet: 0, met: false, counter: false };
  let blockFrame = false, counterFrame = false;
  for (let i = 0; i < 16 && !track.counter; i++) {
    // Real movement keeps the sweep reach after every knockback, like the repro's closing steps.
    for (let burst = 0; burst < 4 && (await gap(page)) > 400; burst++) await stepIn(page);
    const outcome = await sweepPress(page);
    if (outcome.landed) track.landed++;
    // The defense the memory owes: the risen Worker held the low stance right before the contact resolved defended.
    if (outcome.preparedMet && !track.met) {
      track.met = true;
      track.landedAtMet = track.landed;
      if (!blockFrame) {
        blockFrame = true;
        await page.locator('.arena-shell').screenshot({ path: verificationFramePath(info, '05-sweep-blocked-stance.png') });
      }
    }
    if (track.met && !track.counter && (outcome.defended || outcome.landed)) {
      // The defense hands over to the existing answers: a real counter contact lands on the boxer.
      if (await watchCounterClosing(page, outcome.preparedMet ? 1500 : 600)) {
        track.counter = true;
        if (!counterFrame) {
          counterFrame = true;
          await page.locator('.arena-shell').screenshot({ path: verificationFramePath(info, '06-worker-counter-lands.png') });
        }
      }
    }
    if (outcome.landed) {
      // The sweep knocks the Worker down: wait out the rise, then press again while the window is still armed.
      await waitForWorkerFree(page);
      for (let burst = 0; burst < 3 && (await gap(page)) > 400; burst++) await stepIn(page);
    }
  }
  expect(errors, errors.join('; ')).toEqual([]);
  assertAdaptation(track);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('04-sweep-pressure-end.png') });
});
