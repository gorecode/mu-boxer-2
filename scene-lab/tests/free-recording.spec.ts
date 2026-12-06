import { expect, test, type Page } from '@playwright/test';
import { installPad, press, type PadWindow } from './gamepad-helpers.ts';
import { MAX_DUMMY_RECORDING_STEPS } from '../src/fight/dummy-recorder.ts';

test.use({ video: 'off' });
test.setTimeout(150_000);

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string) => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const recButton = (page: Page, action: string) => page.locator(`#practice-free-setup button[data-rec=${action}]`);

/** Loads the page and leaves the fake clock paused on a live free session. */
async function openFree(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-11-29T10:00:00Z'));
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  for (let i = 0; i < 400 && await attr(page, 'practice-mode') !== 'free'; i++) await page.clock.runFor(20);
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  await expect(page.locator('#practice-rec-indicator')).toBeHidden();
}

/** Runs the fake clock until the reader returns the wanted value or the budget ends. */
async function runUntil(page: Page, read: () => Promise<string>, want: string, budget = 600): Promise<void> {
  for (let i = 0; i < budget && await read() !== want; i++) await page.clock.runFor(20);
}

test('keyboard: recorded worker pokes replay for real; the boxer blocks them and answers', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openFree(page);
  await page.screenshot({ path: info.outputPath('free-rec-fight-1366x768-ru.png') });

  // Pause opens the recording panel; recording starts and immediately hands the
  // input source to the dummy: the same keys no longer move the boxer.
  await page.keyboard.press('Escape');
  await expect(recButton(page, 'record')).toBeVisible();
  await expect(recButton(page, 'record')).toBeEnabled();
  await expect(recButton(page, 'play')).toBeDisabled();
  await expect(recButton(page, 'loop')).toBeDisabled();
  await expect(recButton(page, 'clear')).toBeDisabled();
  await expect(page.locator('#practice-free-record-state')).toHaveText('Слот пустой.');
  await recButton(page, 'record').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'recording');
  await expect(page.locator('#practice-rec-indicator')).toBeVisible();
  await expect(page.locator('#practice-rec-indicator')).toHaveText('● ЗАПИСЬ ДЕЙСТВИЙ');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-loop', 'false');

  // The press that would jab the boxer makes the worker dummy poke instead.
  await page.keyboard.press('j');
  await runUntil(page, () => attr(page, 'worker-action'), 'poke');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'poke');
  await page.clock.runFor(700);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(recButton(page, 'record')).toBeHidden();
  await expect(recButton(page, 'finish')).toBeVisible();
  await expect(recButton(page, 'cancel')).toBeVisible();
  await expect(page.locator('#practice-rec-indicator')).toBeVisible();
  // A paused host consumes no steps: the take length freezes with the fight.
  const stepsAtPause = await attr(page, 'free-recorder-steps');
  expect(Number(stepsAtPause)).toBeGreaterThan(0);
  await page.clock.runFor(400);
  await expect(arena(page)).toHaveAttribute('data-free-recorder-steps', stepsAtPause);
  await page.screenshot({ path: info.outputPath('free-rec-pause-recording-1366x768-ru.png') });

  // Finishing returns the source to the fighter; the slot keeps the take.
  await recButton(page, 'finish').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-steps', stepsAtPause);
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'worker');
  await expect(page.locator('#practice-rec-indicator')).toBeHidden();
  await page.keyboard.press('j');
  await runUntil(page, () => attr(page, 'player-action'), 'jab');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'jab');
  await page.clock.runFor(3000); // vitals settle between exchanges

  // One-shot playback: the recorded poke lands for real on a blocking boxer…
  const hpBefore = await page.locator('#player-hp').textContent();
  await page.keyboard.press('Escape');
  await recButton(page, 'play').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'playing');
  await expect(page.locator('#practice-rec-indicator')).toHaveText('▶ ВОСПРОИЗВЕДЕНИЕ');
  await page.keyboard.down('l');
  await page.clock.runFor(1400);
  await page.keyboard.up('l');
  await runUntil(page, () => attr(page, 'free-recorder'), 'idle');
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  await expect(page.locator('#player-hp')).toHaveText(hpBefore!);
  await page.screenshot({ path: info.outputPath('free-rec-playback-blocked-1366x768-ru.png') });

  // …and the same replay without the block costs real hp.
  await page.keyboard.press('Escape');
  await recButton(page, 'play').click();
  const blockedHp = await page.locator('#player-hp').textContent();
  await runUntil(page, async () => (await page.locator('#player-hp').textContent()) !== blockedHp ? 'hit' : 'same', 'hit', 900);
  await expect(page.locator('#player-hp')).not.toHaveText(blockedHp!);
  await page.clock.runFor(1500);
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');

  // Looping repeats the take; stopping leaves a quiet dummy and hides the marker.
  await page.keyboard.press('Escape');
  await recButton(page, 'loop').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'playing');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-loop', 'true');
  let sawPoke = 0, previous = '';
  for (let i = 0; i < 160; i++) {
    await page.clock.runFor(25);
    const action = await attr(page, 'worker-action');
    if (action === 'poke' && previous !== 'poke') sawPoke++;
    previous = action;
  }
  expect(sawPoke, 'the loop replays the poke again and again').toBeGreaterThanOrEqual(2);
  await page.keyboard.press('Escape');
  await expect(recButton(page, 'stop')).toBeVisible();
  await recButton(page, 'stop').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  await expect(page.locator('#practice-rec-indicator')).toBeHidden();
  await page.clock.runFor(1200);
  await expect(arena(page)).toHaveAttribute('data-worker-action', '');

  // A cancelled re-record keeps the finished slot; the boxer keeps the control.
  const slotSteps = await attr(page, 'free-recorder-steps');
  await page.keyboard.press('Escape');
  await recButton(page, 'record').click();
  await page.clock.runFor(240);
  await page.keyboard.press('j');
  await page.clock.runFor(240);
  await page.keyboard.press('Escape');
  await recButton(page, 'cancel').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-steps', slotSteps);
  await page.keyboard.press('j');
  await runUntil(page, () => attr(page, 'player-action'), 'jab');

  // EN re-localizes the panel and the indicator live.
  await page.locator('#fight-lang-en').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-free-setup .practice-pause-label').filter({ hasText: 'DUMMY RECORDING' })).toBeVisible();
  await expect(page.locator('#practice-free-record-state')).toContainText('Slot');
  await expect(recButton(page, 'record')).toHaveText('RECORD ACTIONS');
  await page.locator('#resume').click();
  await page.locator('#fight-lang-ru').click();
  expect(errors).toEqual([]);
  await page.close();
});

test('a zero-step take cannot finish: finish stays locked until the first step, cancel keeps the slot', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openFree(page);

  // Recording starts and the pause opens before any executed step: the empty
  // take shows 0 steps, finish stays unavailable and nothing throws (#312).
  await page.keyboard.press('Escape');
  await recButton(page, 'record').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'recording');
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-steps', '0');
  await expect(recButton(page, 'finish')).toBeVisible();
  await expect(recButton(page, 'finish')).toBeDisabled();
  await expect(recButton(page, 'cancel')).toBeEnabled();
  await expect(page.locator('#practice-free-record-state')).toHaveText(`ЗАПИСЬ · 0 из ${MAX_DUMMY_RECORDING_STEPS} шагов`);
  await page.screenshot({ path: info.outputPath('free-rec-empty-take-finish-locked-1366x768-ru.png') });
  await recButton(page, 'cancel').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', '');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-steps', '0');
  await page.screenshot({ path: info.outputPath('free-rec-empty-take-canceled-1366x768-ru.png') });

  // A kept slot survives the refused overwrite: a real one-step take first,
  // then a zero-step take whose finish stays locked and whose cancel keeps
  // the finished slot untouched.
  await page.keyboard.press('Escape');
  await recButton(page, 'record').click();
  // Exactly one executed step: 9 ms at a time, the 120 Hz steps cannot skip 1.
  for (let i = 0; i < 12 && await attr(page, 'free-recorder-steps') !== '1'; i++) await page.clock.runFor(9);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-steps', '1');
  await expect(recButton(page, 'finish')).toBeEnabled();
  await recButton(page, 'finish').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-steps', '1');
  await page.keyboard.press('Escape');
  await recButton(page, 'record').click();
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-steps', '0');
  await expect(recButton(page, 'finish')).toBeDisabled();
  await recButton(page, 'cancel').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'worker');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-steps', '1');
  await page.screenshot({ path: info.outputPath('free-rec-refused-overwrite-slot-kept-1366x768-ru.png') });

  // A several-step take finishes as before.
  await page.keyboard.press('Escape');
  await recButton(page, 'record').click();
  await page.clock.runFor(700);
  await page.keyboard.press('Escape');
  const multiSteps = await attr(page, 'free-recorder-steps');
  expect(Number(multiSteps)).toBeGreaterThan(1);
  await expect(recButton(page, 'finish')).toBeEnabled();
  await recButton(page, 'finish').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-steps', multiSteps);
  expect(errors).toEqual([]);
  await page.close();
});

test('pad: the dummy records pad presses, a boxer dummy slot refuses until cleared', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pad route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await installPad(page);
  await openFree(page);
  // Touch the controller while paused so selecting it is not also a strike.
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, true));
  await page.clock.runFor(30);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, false));
  await page.clock.runFor(30);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');

  // Pad light presses drive the recorded dummy exactly like the keys.
  await recButton(page, 'record').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await press(page, 0);
  await runUntil(page, () => attr(page, 'worker-action'), 'poke');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'poke');
  await page.clock.runFor(600);
  await page.keyboard.press('Escape');
  await recButton(page, 'finish').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'worker');
  expect(Number(await attr(page, 'free-recorder-steps'))).toBeGreaterThan(0);

  // The boxer dummy makes the worker slot incompatible: the replay refuses and
  // the declared rule shows the slot as unavailable instead of hiding it.
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup [data-dummy=boxer]').click();
  for (let i = 0; i < 400 && await attr(page, 'free-dummy') !== 'boxer'; i++) await page.clock.runFor(20);
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'worker');
  await page.keyboard.press('Escape');
  await expect(recButton(page, 'play')).toBeDisabled();
  await expect(recButton(page, 'loop')).toBeDisabled();
  await expect(page.locator('#practice-free-record-note')).toBeVisible();
  await expect(page.locator('#practice-free-record-note')).toContainText('РАБОЧИЙ');

  // Clearing obeys the declared rule and stays in the pause.
  await recButton(page, 'clear').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', '');
  await expect(page.locator('#practice-free-record-state')).toHaveText('Слот пустой.');
  await expect(page.locator('#practice-free-record-note')).toBeHidden();

  // The boxer dummy records its own real jab and replays it against the fighter.
  await recButton(page, 'record').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await press(page, 0);
  await runUntil(page, () => attr(page, 'worker-action'), 'jab');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'jab');
  await page.clock.runFor(600);
  await page.keyboard.press('Escape');
  await recButton(page, 'finish').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await expect(recButton(page, 'play')).toBeEnabled();
  await recButton(page, 'play').click();
  await runUntil(page, () => attr(page, 'free-recorder'), 'idle');
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  expect(errors).toEqual([]);
  await page.close();
});

test('loop survives a side swap and a pad disconnect keeps the take and the exit', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pad lifecycle');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await installPad(page);
  await openFree(page);
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, true));
  await page.clock.runFor(30);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, false));
  await page.clock.runFor(30);

  // Record a poke take, then swap the sides: the semantic replay keeps the
  // dummy's forward meaning from the opposite mark.
  await recButton(page, 'record').click();
  await press(page, 0);
  await runUntil(page, () => attr(page, 'worker-action'), 'poke');
  await page.clock.runFor(500);
  await page.keyboard.press('Escape');
  await recButton(page, 'finish').click();
  await page.locator('#practice-free-swap').click();
  await runUntil(page, () => attr(page, 'free-side'), 'right');
  await expect(arena(page)).toHaveAttribute('data-free-side', 'right');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'worker');
  await page.keyboard.press('Escape');
  await recButton(page, 'play').click();
  await runUntil(page, () => attr(page, 'worker-action'), 'poke');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'poke');
  await runUntil(page, () => attr(page, 'free-recorder'), 'idle');
  await page.keyboard.press('Escape');
  await recButton(page, 'loop').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder-loop', 'true');

  // A pad disconnect pauses the loop without consuming the replay; the pause
  // exit stays reachable and resuming continues the same take.
  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(false));
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  const positionAtDisconnect = await attr(page, 'free-recorder-position');
  await page.clock.runFor(400);
  await expect(arena(page)).toHaveAttribute('data-free-recorder-position', positionAtDisconnect);
  await expect(recButton(page, 'stop')).toBeVisible();
  await expectReachableExit(page);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(true));
  await page.clock.runFor(30);
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'playing');
  await page.keyboard.press('Escape');
  await recButton(page, 'stop').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  expect(errors).toEqual([]);
  await page.close();
});

/** The pause card's own exit stays reachable inside the pause layer at any size. */
async function expectReachableExit(page: Page): Promise<void> {
  const reachable = await page.evaluate(() => {
    const element = document.querySelector('#pause-card [data-practice-exit]');
    if (!element) return false;
    element.scrollIntoView({ block: 'center' });
    const r = element.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === element || element.contains(hit));
  });
  expect(reachable, 'the pause exit must stay reachable').toBe(true);
}

test.describe('touch route at a phone viewport', () => {
  test.use({ hasTouch: true });

  test('touch: a recorded «Длинный прямой» tap replays the move in single and loop with a monotonic counter', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'touch route at a phone viewport');
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 390, height: 844 });
    await openFree(page);
    const hpFresh = await page.locator('#player-hp').textContent();

    // The dummy becomes a Boxer so the panel's «Длинный прямой» macro resolves on its seat.
    await page.keyboard.press('Escape');
    await page.locator('#practice-free-setup [data-dummy=boxer]').click();
    await runUntil(page, () => attr(page, 'free-dummy'), 'boxer');
    await expect(arena(page)).toHaveAttribute('data-free-dummy', 'boxer');
    await page.screenshot({ path: info.outputPath('free-rec-touch-boxer-dummy-390x844-ru.png') });

    // Recording starts; the old bug reset the counter and dropped the move (#313).
    await page.keyboard.press('Escape');
    await recButton(page, 'record').click();
    await expect(arena(page)).toHaveAttribute('data-free-recorder', 'recording');
    await page.clock.runFor(300);
    const before = Number(await attr(page, 'free-recorder-steps'));

    await page.locator('[data-input=long]').tap();
    await runUntil(page, () => attr(page, 'worker-action'), 'long');
    await expect(arena(page)).toHaveAttribute('data-worker-action', 'long');
    // The counter grows through the tap and never resets while the move plays out.
    let monotonic = true, previous = before;
    for (let i = 0; i < 30; i++) {
      await page.clock.runFor(25);
      const steps = Number(await attr(page, 'free-recorder-steps'));
      monotonic &&= steps >= previous && steps > before;
      previous = steps;
    }
    expect(monotonic, 'the counter stays monotonic through the touch macro').toBe(true);
    await page.screenshot({ path: info.outputPath('free-rec-touch-long-recording-390x844-ru.png') });

    await page.keyboard.press('Escape');
    await recButton(page, 'finish').click();
    await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
    await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'boxer');
    const slotSteps = await attr(page, 'free-recorder-steps');
    expect(Number(slotSteps)).toBeGreaterThan(before);
    await page.clock.runFor(2500); // the dummy rests; no leftover animation counts as the replay
    await expect(arena(page)).toHaveAttribute('data-worker-action', '');

    // The recording long hit the fighter and knocked them back; the page reset
    // restages the marks and restores the vitals, so the replay starts like the take did.
    await page.locator('#practice-free-reset').click();
    const hpFull = hpFresh!;
    await runUntil(page, () => page.locator('#player-hp').textContent().then(t => t === hpFull ? 'full' : 'drained'), 'full');


    // Single playback: the encoded taps resolve the long again and it lands for real.
    await page.keyboard.press('Escape');
    await recButton(page, 'play').click();
    const hpValue = (t: string | null): number => Number((t ?? '').split('/')[0]?.trim() || '0');
    let sawLong = false, landed = false, hpNow = hpValue(hpFresh);
    for (let i = 0; i < 600 && await attr(page, 'free-recorder') === 'playing'; i++) {
      await page.clock.runFor(20);
      sawLong ||= await attr(page, 'worker-action') === 'long';
      const hp = hpValue(await page.locator('#player-hp').textContent());
      if (hp < hpNow) { landed = true; hpNow = hp; }
    }
    await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
    expect(sawLong, 'the single replay performs the long straight again').toBe(true);
    expect(landed, 'the single replay long lands for real on the fighter').toBe(true);
    await page.screenshot({ path: info.outputPath('free-rec-touch-long-single-replay-390x844-ru.png') });
    await page.clock.runFor(1500);

    // Loop: the same take repeats the move and lands it again; stopping leaves a quiet dummy.
    await page.locator('#practice-free-reset').click();
    await runUntil(page, () => page.locator('#player-hp').textContent().then(t => t === hpFresh ? 'full' : 'drained'), 'full');
    await page.keyboard.press('Escape');
    await recButton(page, 'loop').click();
    await expect(arena(page)).toHaveAttribute('data-free-recorder-loop', 'true');
    let loopLongs = 0, last = '', hits = 0, hpLoop = hpValue(hpFresh);
    for (let i = 0; i < 160; i++) {
      await page.clock.runFor(25);
      const action = await attr(page, 'worker-action');
      if (action === 'long' && last !== 'long') loopLongs++;
      last = action;
      const hp = hpValue(await page.locator('#player-hp').textContent());
      if (hp < hpLoop) { hits++; hpLoop = hp; }
    }
    expect(loopLongs, 'the loop replays the touch-recorded long again and again').toBeGreaterThanOrEqual(2);
    expect(hits, 'the loop replays land for real').toBeGreaterThanOrEqual(1);
    await page.keyboard.press('Escape');
    await recButton(page, 'stop').click();
    await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
    await page.clock.runFor(1200);
    await expect(arena(page)).toHaveAttribute('data-worker-action', '');

    // The second accepted route: a directed technique from the panel — the heel
    // slide (НАЗАД → ВПЕРЁД + N) — records, replays and lands the same way.
    await page.locator('#practice-free-reset').click();
    await runUntil(page, () => page.locator('#player-hp').textContent().then(t => t === hpFresh ? 'full' : 'drained'), 'full');
    await page.keyboard.press('Escape');
    await recButton(page, 'record').click();
    await expect(arena(page)).toHaveAttribute('data-free-recorder', 'recording');
    await page.clock.runFor(300);
    await page.locator('[data-input=heelSlide]').tap();
    await runUntil(page, () => attr(page, 'worker-action'), 'heelSlide');
    await expect(arena(page)).toHaveAttribute('data-worker-action', 'heelSlide');
    const slideSteps = Number(await attr(page, 'free-recorder-steps'));
    await page.clock.runFor(1500);
    expect(Number(await attr(page, 'free-recorder-steps')), 'the counter keeps growing after the slide tap')
      .toBeGreaterThanOrEqual(slideSteps);
    await page.keyboard.press('Escape');
    await recButton(page, 'finish').click();
    await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', 'boxer');
    await page.clock.runFor(2000);
    await page.locator('#practice-free-reset').click();
    await runUntil(page, () => page.locator('#player-hp').textContent().then(t => t === hpFresh ? 'full' : 'drained'), 'full');
    await page.keyboard.press('Escape');
    await recButton(page, 'loop').click();
    let slideHits = 0, hpSlide = hpValue(hpFresh);
    for (let i = 0; i < 200; i++) {
      await page.clock.runFor(25);
      const hp = hpValue(await page.locator('#player-hp').textContent());
      if (hp < hpSlide) { slideHits++; hpSlide = hp; }
      if ((await attr(page, 'free-recorder')) !== 'playing' && i > 40) break;
    }
    expect(slideHits, 'the looped heel slide from the touch panel lands for real').toBeGreaterThanOrEqual(1);
    await page.keyboard.press('Escape');
    await recButton(page, 'stop').click();
    await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
    await page.screenshot({ path: info.outputPath('free-rec-touch-heelslide-loop-390x844-ru.png') });
    await page.clock.runFor(1200);
    await expect(arena(page)).toHaveAttribute('data-worker-action', '');
    expect(errors).toEqual([]);
    await page.close();
  });
});

test('the model-minute limit stops a recording by itself and the fighter keeps the control', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openFree(page);
  await page.keyboard.press('Escape');
  await recButton(page, 'record').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'recording');
  // Recording past one model minute must cancel the take in the mechanism (#313).
  for (let i = 0; i < 30 && await attr(page, 'free-recorder') === 'recording'; i++) await page.clock.runFor(2500);
  await page.clock.runFor(500);
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'idle');
  // The counter and the slot agree: the cancelled take left no half-state.
  await expect(arena(page)).toHaveAttribute('data-free-recorder-steps', '0');
  await expect(arena(page)).toHaveAttribute('data-free-recorder-slot', '');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#practice-rec-indicator')).toBeHidden();
  await page.screenshot({ path: info.outputPath('free-rec-limit-self-stopped-1366x768-ru.png') });
  // The same keys control the fighter again right after the limit.
  await page.keyboard.press('j');
  await runUntil(page, () => attr(page, 'player-action'), 'jab');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'jab');
  expect(errors).toEqual([]);
  await page.close();
});

test('the recording panel stays reachable at phone portrait, low landscape and in EN', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport matrix for the recording panel');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await openFree(page);
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 1024]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(60);
    await page.keyboard.press('Escape');
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    await expect(page.locator('#practice-free-setup')).toBeVisible();
    for (const action of ['record', 'finish']) {
      const button = recButton(page, action);
      const visible = await button.isVisible().catch(() => false);
      if (!visible) continue;
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox();
      expect(box!.height, `${action} height at ${width}x${height}`).toBeGreaterThanOrEqual(44);
    }
    await expectReachableExit(page);
    const metrics = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight,
    }));
    expect(metrics.width, `${width}x${height} horizontal overflow`).toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath(`free-rec-pause-${width}x${height}-ru.png`) });
    await page.locator('#resume').click();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  }
  // The whole recording route fits a low landscape phone: the indicator never
  // covers a fighter and the arena keeps its share of the first screen.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(60);
  await page.keyboard.press('Escape');
  await recButton(page, 'record').click();
  await expect(arena(page)).toHaveAttribute('data-free-recorder', 'recording');
  const indicator = await page.locator('#practice-rec-indicator').boundingBox();
  const arenaBox = await arena(page).boundingBox();
  expect(arenaBox!.height).toBeGreaterThanOrEqual(140);
  expect(indicator!.x).toBeGreaterThanOrEqual(arenaBox!.x);
  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#practice-rec-indicator')).toHaveText('● RECORDING ACTIONS');
  await page.keyboard.press('Escape');
  await recButton(page, 'cancel').click();
  expect(errors).toEqual([]);
  await page.close();
});
