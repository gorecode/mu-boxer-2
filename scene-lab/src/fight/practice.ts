import type { PracticeHost, PracticeTools } from './app.ts';
import { i18n } from '../i18n/index.ts';
import { activeGuideDevice, guideDeviceLabels } from './guide-device.ts';
import { guidePreviewCrop } from './guide-frame.ts';
import {
  LessonTrainer, lessonIds, prepareLesson, trainingBoundary,
  type LessonDiagnosis, type LessonId, type LessonProgress, type LessonResult,
} from './lessons.ts';
import { lessonGuide, type LessonCopy } from './lesson-guide.ts';
import { LessonDemo } from './lesson-demo.ts';
import { FightRenderer } from './render.ts';
import { formatRecipe, guideCopy, guideEntryByMove, type GuideDevice } from './move-guide.ts';
import { practiceCard, practiceDemo, practiceDemoToggle, practiceIntro, practiceNote } from './practice-markup.ts';
import type { Fight, FightView, FightSession } from './model.ts';

export { practiceCard, practiceDemo, practiceDemoToggle, practiceIntro, practiceNote };

const isLesson = (value: string): value is LessonId => (lessonIds as readonly string[]).includes(value);
/** How long a completed exchange's hint stays above the running steps. */
const hintSeconds = 6;

/**
 * Touch buttons that can complete each exercise. Base directions and punches
 * stay available; only the secondary technique macros outside this set are
 * collapsed on the practice page.
 */
export const lessonControls: Record<LessonId, readonly string[]> = {
  combo: ['light', 'heavy'],
  mixed: ['light', 'leadKick', 'rearKick'],
  ram: ['left', 'right', 'light'],
  lowHigh: ['down', 'block'],
  punish: ['left', 'right', 'light'],
  heelSwap: ['left', 'right', 'leadKick', 'light'],
};

interface Hint { result: LessonResult; left: number }

/**
 * Continuous training page: the lesson is always live after the art loads.
 * The evaluator judges each exchange, a short hint reports it and the next
 * exchange re-arms at a natural boundary without start, retry or a deadline.
 */
export function mountPractice(host: PracticeHost): PracticeTools {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
  const select = get<HTMLSelectElement>('practice-lesson');
  const title = get('practice-title'), goal = get('practice-goal'), hint = get('practice-hint');
  const state = get('practice-state'), tally = get('practice-tally'), note = get('practice-reason');
  const card = get('practice-card'), begin = get<HTMLButtonElement>('start');
  const live = get('state-label'), roundNote = get('round-note'), callout = get('callout');
  const stepsList = get<HTMLOListElement>('practice-steps');
  const canvas = host.canvas;
  const controls = [...document.querySelectorAll<HTMLElement>('[data-input]')];
  const controller = new AbortController();
  const signal = controller.signal;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let trainer: LessonTrainer | undefined;
  let pendingLesson: LessonId | undefined;
  let locale = i18n.language;
  let marked: LessonId | undefined;
  let guidanceToken = '';
  let hintMessage: Hint | undefined;

  // Lesson example: its own isolated session, rendered on a private canvas.
  const demoToggle = get<HTMLButtonElement>('practice-demo-toggle');
  const demoPanel = get('practice-demo');
  const demoCanvas = get<HTMLCanvasElement>('practice-demo-canvas');
  const demoCommand = get('practice-demo-command');
  const demoDevice = get('practice-demo-device');
  const demoVerdict = get('practice-demo-verdict');
  const demoError = get('practice-demo-error');
  const demoPlay = get<HTMLButtonElement>('practice-demo-play');
  const demoReplay = get<HTMLButtonElement>('practice-demo-replay');
  const demoClose = get<HTMLButtonElement>('practice-demo-close');
  let demo: LessonDemo | undefined;
  let demoRenderer: FightRenderer | undefined;
  let demoOff: HTMLCanvasElement | undefined;
  let demoPlaying = false;
  let demoBroken = false;
  let demoPausedFight = false;
  let demoAcc = 0;

  const text = (node: HTMLElement | null, value: string): void => { if (node && node.textContent !== value) node.textContent = value; };
  const selected = (): LessonId => {
    const value = select?.value ?? '';
    return isLesson(value) ? value : lessonIds[0];
  };
  function options(): void {
    if (!select) return;
    const current = selected();
    select.replaceChildren(...lessonIds.map(id => {
      const option = document.createElement('option');
      option.value = id; option.textContent = i18n.t(`practice:lessons.${id}`);
      return option;
    }));
    select.value = current;
    syncPicker();
  }
  // The Standard pad cannot open the native select: the pause card offers the
  // same exercise choice as ordinary buttons, so the pad route stays complete.
  const pausePicker = document.createElement('div');
  pausePicker.id = 'practice-pause-picker';
  pausePicker.className = 'practice-pause-picker';
  const pauseLabel = document.createElement('p');
  pauseLabel.className = 'practice-pause-label';
  pauseLabel.setAttribute('data-i18n', 'practice:pickInPause');
  pauseLabel.textContent = i18n.t('practice:pickInPause');
  const pauseGrid = document.createElement('div');
  pauseGrid.className = 'practice-pause-grid';
  const pickerButtons = new Map<LessonId, HTMLButtonElement>();
  for (const id of lessonIds) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.practiceLesson = id;
    button.addEventListener('click', () => {
      if (select) select.value = id;
      closeDemo();
      requestLesson();
    }, { signal });
    pickerButtons.set(id, button);
    pauseGrid.append(button);
  }
  pausePicker.append(pauseLabel, pauseGrid);
  const pauseCard = get('pause-card');
  pauseCard?.insertBefore(pausePicker, get('resume'));
  // The shared pause note names the live fight; this host names its training.
  const pauseNote = pauseCard?.querySelector<HTMLElement>('p[data-i18n="hud:pause.note"]');
  pauseNote?.setAttribute('data-i18n', 'practice:pauseNote');
  function syncPicker(): void {
    const current = selected();
    for (const [id, button] of pickerButtons) {
      const label = i18n.t(`practice:lessons.${id}`);
      if (button.textContent !== label) button.textContent = label;
      if (button.getAttribute('aria-pressed') !== String(id === current)) button.setAttribute('aria-pressed', String(id === current));
    }
  }
  function markControls(id: LessonId): void {
    if (marked === id) return;
    marked = id;
    const needed = new Set(lessonControls[id]);
    for (const button of controls) button.dataset.lessonNeeded = String(needed.has(button.dataset.input ?? ''));
  }
  const copy = (value: LessonCopy): string => (i18n.language === 'en' ? value.en : value.ru);
  /** Device-aware command line: catalog recipe + the lesson's short reminder. */
  function hintLine(id: LessonId, device: GuideDevice, facing: 1 | -1): string {
    const guide = lessonGuide(id);
    const command = formatRecipe(guide.recipe, guideDeviceLabels(device, facing), facing);
    return `${command} · ${i18n.t(`practice:hints.${id}`)}`;
  }
  function renderSteps(id: LessonId): void {
    if (!stepsList) return;
    stepsList.replaceChildren(...lessonGuide(id).steps.map((step, index) => {
      const row = document.createElement('li');
      row.dataset.index = String(index);
      row.dataset.state = 'todo';
      const mark = document.createElement('span');
      mark.className = 'practice-step-mark';
      mark.setAttribute('aria-hidden', 'true');
      const body = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = copy(step.label);
      body.append(strong, document.createTextNode(` — ${copy(step.criterion)}`));
      row.append(mark, body);
      return row;
    }));
  }
  /** Marks follow the evaluator: a step counts only after its real contact or block. */
  function markSteps(progress: LessonProgress | undefined): void {
    if (!stepsList) return;
    const done = progress?.state === 'success' ? progress.total : progress?.step ?? 0;
    for (let index = 0; index < stepsList.children.length; index++) {
      const row = stepsList.children[index] as HTMLElement;
      const state = index < done ? 'done' : index === done && progress?.state === 'running' ? 'current' : 'todo';
      if (row.dataset.state !== state) row.dataset.state = state;
      if (state === 'current') row.setAttribute('aria-current', 'step');
      else row.removeAttribute('aria-current');
    }
  }
  /** Rebuilds the lesson's textual guidance when the lesson, locale, device or side changed. */
  function renderGuidance(fight: FightView): void {
    const id = selected();
    const device = activeGuideDevice();
    const facing = fight.player.facing;
    const token = `${id}|${i18n.language}|${device}|${facing}`;
    if (token === guidanceToken) return;
    guidanceToken = token;
    renderSteps(id);
    text(hint, hintLine(id, device, facing));
    if (demoPanel && !demoPanel.hidden) renderDemoHeader(device, facing);
  }
  /** Readable "what was recognized / what was required" when the evaluator knows it. */
  function diagnosisText(diagnosis: LessonDiagnosis): string {
    const parts: string[] = [];
    if (diagnosis.recognized) {
      const entry = guideEntryByMove(diagnosis.recognized);
      if (entry) parts.push(i18n.t('practice:diagnosis.recognized', { move: guideCopy(entry, i18n.language).label }));
    }
    if (diagnosis.expected && diagnosis.expected !== 'guard' && diagnosis.expected !== 'wait' && diagnosis.expected !== 'window') {
      const entry = guideEntryByMove(diagnosis.expected);
      if (entry) parts.push(i18n.t('practice:diagnosis.expected', { move: guideCopy(entry, i18n.language).label }));
    }
    if (diagnosis.guard) parts.push(i18n.t('practice:diagnosis.guard', { level: i18n.t(`practice:diagnosis.levels.${diagnosis.guard}`) }));
    return parts.join(' ');
  }
  /** Short, non-blocking report of one judged exchange; it clears itself. */
  function hintText(result: LessonResult): string {
    if (result.state === 'failure' && result.reason && result.code) {
      const diagnosis = result.diagnosis ? ` ${diagnosisText(result.diagnosis)}` : '';
      return `${i18n.t(`practice:reason.${result.reason}`)} — ${i18n.t(`practice:codes.${result.code}`)}${diagnosis}`;
    }
    const percent = result.maxHp > 0 ? Math.round(result.damage / result.maxHp * 100) : 0;
    const stats = result.hits > 0 || result.damage > 0
      ? ` ${i18n.t('practice:attemptStats', { hits: result.hits, damage: result.damage, percent })}`
      : '';
    return `${i18n.t('practice:successNote')}${stats}`;
  }
  function show(fight: FightView): void {
    if (locale !== i18n.language) { locale = i18n.language; options(); }
    const id = selected();
    const progress = trainer?.progress;
    text(title, i18n.t(`practice:lessons.${id}`));
    text(goal, i18n.t(`practice:goals.${id}`));
    renderGuidance(fight);
    markSteps(progress);
    if (!trainer) {
      text(state, i18n.t('practice:state.loading'));
      text(tally, '');
    } else {
      const counts = trainer.tally;
      const steps = progress && progress.total > 1 && progress.step > 0
        ? ` · ${i18n.t('practice:progress', { step: progress.step, total: progress.total })}` : '';
      text(state, pendingLesson ? i18n.t('practice:state.switching') : `${i18n.t('practice:state.training')}${steps}`);
      text(tally, counts.success + counts.failure > 0
        ? i18n.t('practice:summary', { success: counts.success, failure: counts.failure })
        : '');
    }
    // The latest result is rendered on every frame so a locale change re-localizes a live hint.
    text(note, hintMessage ? hintText(hintMessage.result) : '');
    if (note) note.dataset.tone = hintMessage ? hintMessage.result.state === 'success' ? 'success' : 'failure' : '';
    if (card) card.dataset.state = note?.dataset.tone || 'running';
    text(live, fight.phase === 'paused' ? i18n.t('hud:phases.paused') : i18n.t('practice:live'));
    text(roundNote, i18n.t('practice:roundNote'));
    // The combo callout belongs to the shared fight update; practice adds no modal stage.
    if (callout && callout.textContent === i18n.t('hud:callout.versus')) text(callout, '');
    if (begin) begin.hidden = canvas.dataset.loaded === 'true';
    if (demoToggle) demoToggle.hidden = canvas.dataset.loaded !== 'true' || (demoPanel !== null && !demoPanel.hidden);
    markControls(id);
    canvas.dataset.lesson = id;
    canvas.dataset.lessonScenario = trainer?.id ?? '';
    canvas.dataset.lessonStage = trainer ? 'training' : 'loading';
    canvas.dataset.lessonState = progress?.state ?? 'ready';
    canvas.dataset.lessonReason = progress?.reason ?? '';
    canvas.dataset.lessonCode = progress?.code ?? '';
    canvas.dataset.lessonStep = String(progress?.step ?? 0);
    canvas.dataset.lessonSwitch = pendingLesson ?? '';
    const last = trainer?.lastResult;
    canvas.dataset.lessonLast = last ? `${last.state}:${last.code ?? 'ok'}` : '';
    canvas.dataset.lessonTally = trainer ? `${trainer.tally.success}/${trainer.tally.failure}` : '';
    canvas.dataset.lessonReady = String(trainer?.ready ?? false);
  }
  const resetScroll = (): void => {
    if (card) card.scrollTop = 0;
    window.scrollTo({ top: 0, left: 0 });
  };
  const requestLesson = (): void => {
    const id = selected();
    if (trainer?.id === id) { show(host.fight()); return; }
    // A loaded fight switches at once on a safe boundary; otherwise the current
    // exchange finishes first and the new scenario starts from tick().
    pendingLesson = id;
    const fight = host.fight();
    if (canvas.dataset.loaded !== 'true' || fight.phase === 'menu') { pendingLesson = undefined; show(fight); return; }
    if (fight.phase === 'paused' || trainingBoundary(fight)) {
      pendingLesson = undefined;
      host.startLesson();
      return;
    }
    show(fight);
  };
  options();
  const goalToggle = get<HTMLButtonElement>('practice-goal-toggle');
  function collapseGoal(): void {
    goalToggle?.setAttribute('aria-expanded', 'false');
    card?.classList.remove('practice-goal-open');
  }
  goalToggle?.addEventListener('click', () => {
    const open = goalToggle.getAttribute('aria-expanded') !== 'true';
    goalToggle.setAttribute('aria-expanded', String(open));
    card?.classList.toggle('practice-goal-open', open);
  }, { signal });
  function renderDemoHeader(device: GuideDevice, facing: 1 | -1): void {
    const id = selected();
    const guide = lessonGuide(id);
    text(demoCommand, formatRecipe(guide.recipe, guideDeviceLabels(device, facing), facing));
    text(demoDevice, i18n.t(`hud:guide.device.${device}`));
  }
  function drawDemo(): void {
    if (!demo || !demoRenderer || !demoOff || !demoCanvas || !demoPanel) return;
    try {
      const assets = host.assets();
      if (!assets) throw new Error('arena assets are not loaded yet');
      demoRenderer.clear();
      demoRenderer.draw(demo.state, false);
      const context = demoCanvas.getContext('2d');
      if (!context) throw new Error('missing 2d context');
      const crop = guidePreviewCrop(demo.state, assets.manifest, reducedMotion);
      context.drawImage(demoOff, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, demoCanvas.width, demoCanvas.height);
      demoCanvas.dataset.step = String(demo.currentStep);
      demoCanvas.dataset.total = String(demo.totalSteps);
      demoPanel.dataset.demoState = demo.verdict.state;
      text(demoVerdict, i18n.t(`practice:demo.verdict.${demo.verdict.state}`));
    } catch (error) {
      breakDemo(error);
    }
  }
  function syncDemoControls(): void {
    if (demoPlay) {
      demoPlay.textContent = demoPlaying ? i18n.t('practice:demo.pause') : i18n.t('practice:demo.play');
      demoPlay.setAttribute('aria-pressed', String(demoPlaying));
    }
  }
  /** A failed example keeps the texts and the exit reachable. */
  function breakDemo(error: unknown): void {
    console.error('lesson example failed', error);
    demoBroken = true;
    demoPlaying = false;
    demo = undefined;
    demoRenderer = undefined;
    demoOff = undefined;
    if (demoCanvas) demoCanvas.hidden = true;
    demoError?.removeAttribute('hidden');
    if (demoReplay) demoReplay.disabled = true;
    if (demoPlay) demoPlay.disabled = true;
    if (demoPanel) demoPanel.dataset.demoState = 'error';
    syncDemoControls();
  }
  function openDemo(): void {
    if (!demoPanel || !demoCanvas) return;
    const assets = host.assets();
    if (!assets) { breakDemo(new Error('arena assets are not loaded yet')); return; }
    try {
      demo = new LessonDemo(selected());
      demoOff = document.createElement('canvas');
      demoOff.width = 1600; demoOff.height = 900;
      demoRenderer = new FightRenderer(demoOff, assets, reducedMotion);
    } catch (error) {
      breakDemo(error);
      return;
    }
    // Watching the example is not play: the live exchange pauses and resumes after close.
    if (host.fight().phase === 'fighting') { demoPausedFight = true; host.pause(); }
    demoBroken = false;
    demoPlaying = !reducedMotion;
    if (!demoPlaying) demo.pause();
    demoCanvas.hidden = false;
    demoError?.setAttribute('hidden', '');
    if (demoReplay) demoReplay.disabled = false;
    if (demoPlay) demoPlay.disabled = false;
    demoPanel.hidden = false;
    demoToggle?.setAttribute('aria-expanded', 'true');
    renderDemoHeader(activeGuideDevice(), host.fight().player.facing);
    syncDemoControls();
    drawDemo();
    demoClose?.focus({ preventScroll: true });
    show(host.fight());
  }
  function closeDemo(): void {
    if (!demoPanel || demoPanel.hidden) return;
    demo = undefined;
    demoRenderer = undefined;
    demoOff = undefined;
    demoPlaying = false;
    demoBroken = false;
    demoPanel.hidden = true;
    demoToggle?.setAttribute('aria-expanded', 'false');
    const resume = demoPausedFight && host.fight().phase === 'paused';
    demoPausedFight = false;
    if (resume) host.resume();
    demoToggle?.focus({ preventScroll: true });
    show(host.fight());
  }
  /** Example plays on the host frame clock; a throttled redraw keeps the scene readable. */
  function tickDemo(dt: number): void {
    if (!demoPanel || demoPanel.hidden || demoBroken) return;
    if (demo && demoPlaying) demo.advance(dt);
    demoAcc += dt;
    if (demoAcc >= .066) { demoAcc = 0; drawDemo(); }
  }
  function trapDemoFocus(event: KeyboardEvent): void {
    if (!demoPanel) return;
    const focusables = [...demoPanel.querySelectorAll<HTMLElement>('button:not([disabled])')]
      .filter(element => !element.closest('[hidden]'));
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !(active instanceof Node && demoPanel.contains(active)))) {
      event.preventDefault(); last.focus({ preventScroll: true });
    } else if (!event.shiftKey && (active === last || !(active instanceof Node && demoPanel.contains(active)))) {
      event.preventDefault(); first.focus({ preventScroll: true });
    }
  }
  // The open example eats Escape and Tab before the fight keys see them.
  document.addEventListener('keydown', event => {
    if (!demoPanel || demoPanel.hidden) return;
    if (event.code === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeDemo();
    } else if (event.code === 'Tab') {
      trapDemoFocus(event);
    }
  }, { capture: true, signal });
  demoToggle?.addEventListener('click', () => { if (demoPanel?.hidden) openDemo(); else closeDemo(); }, { signal });
  demoClose?.addEventListener('click', closeDemo, { signal });
  demoReplay?.addEventListener('click', () => { if (demo) { demo.replay(); demoPlaying = true; syncDemoControls(); drawDemo(); } }, { signal });
  demoPlay?.addEventListener('click', () => {
    if (!demo || demoBroken) return;
    if (demoPlaying) { demo.pause(); demoPlaying = false; }
    else { demo.play(); demoPlaying = demo.playing; }
    syncDemoControls();
  }, { signal });
  select?.addEventListener('change', () => {
    // Choosing an exercise is one action: a loaded fight prepares it automatically.
    closeDemo();
    requestLesson();
  }, { signal });
  show(host.fight());
  return {
    prepare(): Fight {
      collapseGoal();
      closeDemo();
      pendingLesson = undefined;
      hintMessage = undefined;
      const id = selected();
      trainer = new LessonTrainer(id);
      marked = undefined;
      const fight = prepareLesson(id);
      fight.phase = 'fighting'; fight.resume = 'fighting'; fight.countdown = 0;
      resetScroll();
      show(fight);
      return fight;
    },
    beforeStep(session: FightSession): void { if (!pendingLesson) trainer?.beforeStep(session); },
    afterStep(session: FightSession): void {
      const result = trainer?.afterStep(session);
      // A repeated identical miss keeps the existing hint instead of re-announcing it.
      if (result && !result.repeat) hintMessage = { result, left: hintSeconds };
      show(session.state);
    },
    refresh(fight: FightView): void { show(fight); },
    /** Advances the example and clears the self-dismissing hint on the host frame clock. */
    tick(dt: number): void {
      tickDemo(dt);
      if (!pendingLesson) {
        if (hintMessage) {
          hintMessage.left -= dt;
          if (hintMessage.left <= 0) { hintMessage = undefined; show(host.fight()); }
        }
        return;
      }
      if (canvas.dataset.loaded !== 'true') return;
      const fight = host.fight();
      if (fight.phase === 'paused' || trainingBoundary(fight)) {
        pendingLesson = undefined;
        host.startLesson();
      }
    },
    overlayCard(): HTMLElement | null {
      return demoPanel && !demoPanel.hidden ? demoPanel : null;
    },
    close(): void { controller.abort(); },
  };
}
