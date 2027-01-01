import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LessonAttempt, prepareLesson, type LessonId } from '../src/fight/lessons.ts';
import { guidedLessonIds, lessonGuide, lessonGuides } from '../src/fight/lesson-guide.ts';
import { LessonDemo } from '../src/fight/lesson-demo.ts';
import { DEFAULT_PAD_BUTTONS, guideEntryByMove, formatRecipe, keyboardLabels, padLabels } from '../src/fight/move-guide.ts';
import { idleInput, stepFight } from '../src/fight/model.ts';

const STEP = 1 / 120;

/** Re-read on every call so the loop keeps observing the fresh verdict. */
const stillRunning = (demo: LessonDemo): boolean => demo.verdict.state === 'running';

test('lesson support covers every lesson with steps equal to the evaluator totals', () => {
  assert.deepEqual([...guidedLessonIds].sort(), [...new Set(Object.keys(lessonGuides))].sort() as unknown[]);
  const totals: Record<LessonId, number> = { combo: 3, mixed: 4, ram: 2, lowHigh: 2, punish: 1, heelSwap: 2 };
  for (const id of Object.keys(lessonGuides) as LessonId[]) {
    const guide = lessonGuide(id);
    assert.equal(guide.id, id);
    assert.equal(guide.steps.length, totals[id], `${id} step count must match the evaluator total`);
    for (const step of guide.steps) {
      assert.ok(step.label.ru.length > 0); assert.ok(step.label.en.length > 0);
      assert.ok(step.criterion.ru.length > 0); assert.ok(step.criterion.en.length > 0);
    }
  }
});

test('recipes reuse the real move-guide entries instead of a parallel command list', () => {
  assert.deepEqual(lessonGuides.combo.recipe, [{ button: 'light' }, { button: 'light' }, { button: 'heavy' }]);
  assert.deepEqual(lessonGuides.ram.recipe, guideEntryByMove('ram')!.steps);
  assert.deepEqual(lessonGuides.lowHigh.recipe, [{ hold: ['down'], button: 'block' }, { button: 'block' }]);
  assert.deepEqual(lessonGuides.punish.recipe, guideEntryByMove('jab')!.steps);
  const [slide, ram] = lessonGuides.heelSwap.recipe;
  assert.deepEqual(slide, guideEntryByMove('heelSlide')!.steps[0]);
  assert.deepEqual(ram, { ...guideEntryByMove('ram')!.steps[0], afterSwap: true });
  // The same formatter and labels the guide uses: keyboard labels print the arena letters.
  assert.equal(formatRecipe(lessonGuides.combo.recipe, keyboardLabels(1), 1), 'J → J → K');
  assert.equal(formatRecipe(lessonGuides.ram.recipe, keyboardLabels(1), 1), '→ ×2 + J');
  assert.equal(formatRecipe(lessonGuides.lowHigh.recipe, keyboardLabels(1), 1), '↓ + L → L');
});

test('Slide and Turn mirrors only the follow-up from either side and preserves the device mapping', () => {
  const { recipe } = lessonGuides.heelSwap;
  assert.equal(formatRecipe(recipe, keyboardLabels(1), 1), '← › → + N → ← ×2 + J');
  assert.equal(formatRecipe(recipe, keyboardLabels(-1), -1), '→ › ← + N → → ×2 + J');
  const pad = padLabels(-1, { ...DEFAULT_PAD_BUTTONS, light: 'RB' });
  assert.equal(formatRecipe(recipe, pad, -1), '→ › ← + B/○ → → ×2 + RB');
  assert.equal(formatRecipe(lessonGuides.ram.recipe, keyboardLabels(-1), -1), '← ×2 + J');
});

test('every lesson example passes the same evaluator the live attempts are judged by', () => {
  for (const id of Object.keys(lessonGuides) as LessonId[]) {
    const demo = new LessonDemo(id);
    const budget = Math.ceil((demo.totalSteps + 120) * STEP);
    for (let elapsed = 0; elapsed < budget && stillRunning(demo); elapsed += .25) demo.advance(.25);
    assert.notEqual(demo.verdict.state, 'running', `${id} example must finish`);
    assert.equal(demo.verdict.state, 'success', `${id} example must pass the evaluator`);
    assert.equal(demo.verdict.step, demo.verdict.total);
    // The isolated scene keeps the lesson's own setup distances (checked at step 0: fighters move during the demo).
    demo.seek(0);
    const prepared = prepareLesson(id);
    assert.equal(demo.state.worker.x - demo.state.player.x, prepared.worker.x - prepared.player.x);
  }
});

test('a seek back to the start replays deterministically and reaches the same verdict', () => {
  const demo = new LessonDemo('heelSwap');
  for (let elapsed = 0; elapsed < 4 && stillRunning(demo); elapsed += .2) demo.advance(.2);
  assert.equal(demo.verdict.state, 'success');
  demo.seek(0);
  assert.equal(demo.verdict.step, 0);
  for (let elapsed = 0; elapsed < 4 && stillRunning(demo); elapsed += .2) demo.advance(.2);
  assert.equal(demo.verdict.state, 'success');
  assert.equal(demo.verdict.step, 2);
});

test('the example shares nothing with a live attempt running beside it', () => {
  const liveAttempt = new LessonAttempt('combo');
  const live = prepareLesson('combo');
  const demo = new LessonDemo('lowHigh');
  for (let elapsed = 0; elapsed < 4 && stillRunning(demo); elapsed += .25) demo.advance(.25);
  assert.equal(demo.verdict.state, 'success');
  assert.equal(liveAttempt.progress.state, 'running');
  assert.equal(liveAttempt.progress.step, 0);
  assert.equal(live.player.hp, live.player.maxHp);
  assert.equal(live.time, 0);
  assert.notEqual(demo.state, live);
});

test('the diagnosis names the recognized and required moves without changing the verdict', () => {
  const attempt = new LessonAttempt('combo');
  const fight = prepareLesson('combo');
  stepFight(fight, { ...idleInput(), heavy: true }, STEP);
  attempt.observe(fight, fight.events);
  assert.equal(attempt.progress.state, 'failure');
  assert.deepEqual(attempt.progress, { state: 'failure', reason: 'command', code: 'wrong-command', step: 0, total: 3 });
  assert.deepEqual(attempt.diagnosis, { expected: 'jab', recognized: 'heavy' });

  const earlyRam = new LessonAttempt('heelSwap');
  const swapFight = prepareLesson('heelSwap');
  stepFight(swapFight, { ...idleInput(), light: true }, STEP);
  earlyRam.observe(swapFight, swapFight.events);
  assert.equal(earlyRam.progress.code, 'wrong-command');
  assert.deepEqual(earlyRam.diagnosis, { expected: 'heelSlide', recognized: 'jab' });

  const standing = new LessonAttempt('lowHigh');
  const guardFight = prepareLesson('lowHigh');
  for (let i = 0; i < 156; i++) { standing.beforeStep(guardFight); stepFight(guardFight, idleInput(), STEP); standing.observe(guardFight, guardFight.events); }
  for (let i = 0; i < 180; i++) { standing.beforeStep(guardFight); stepFight(guardFight, { ...idleInput(), block: true }, STEP); standing.observe(guardFight, guardFight.events); }
  assert.equal(standing.progress.state, 'failure');
  assert.equal(standing.progress.code, 'guard-missed');
  assert.deepEqual(standing.diagnosis, { guard: 'crouch' });

  const held = new LessonAttempt('lowHigh');
  const heldFight = prepareLesson('lowHigh');
  for (let i = 0; i < 156; i++) { held.beforeStep(heldFight); stepFight(heldFight, idleInput(), STEP); held.observe(heldFight, heldFight.events); }
  for (let i = 0; i < 200; i++) { held.beforeStep(heldFight); stepFight(heldFight, { ...idleInput(), down: true, block: true }, STEP); held.observe(heldFight, heldFight.events); }
  assert.equal(held.progress.state, 'failure');
  assert.equal(held.progress.code, 'guard-missed');
  assert.deepEqual(held.diagnosis, { guard: 'stand' });
});

test('a successful attempt exposes no diagnosis', () => {
  const attempt = new LessonAttempt('combo');
  const fight = prepareLesson('combo');
  const press = (): void => { stepFight(fight, { ...idleInput(), light: true }, STEP); attempt.observe(fight, fight.events); };
  const idle = (steps: number): void => { for (let i = 0; i < steps; i++) { stepFight(fight, idleInput(), STEP); attempt.observe(fight, fight.events); } };
  press(); idle(12); press(); idle(12);
  stepFight(fight, { ...idleInput(), heavy: true }, STEP);
  attempt.observe(fight, fight.events);
  idle(90);
  assert.equal(attempt.progress.state, 'success');
  assert.equal(attempt.diagnosis, undefined);
});
