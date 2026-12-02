import type { PracticeHost, PracticeTools } from './app.ts';
import { i18n } from '../i18n/index.ts';
import { activeGuideDevice, guideDeviceLabels } from './guide-device.ts';
import { guidePreviewCrop } from './guide-frame.ts';
import { LessonAttempt, lessonIds, lessons, prepareLesson, type LessonDiagnosis, type LessonId, type LessonProgress } from './lessons.ts';
import { lessonGuide, type LessonCopy } from './lesson-guide.ts';
import { LessonDemo } from './lesson-demo.ts';
import { FightRenderer } from './render.ts';
import { formatRecipe, guideCopy, guideEntryByMove, type GuideDevice } from './move-guide.ts';
import { practiceCard, practiceDemo, practiceDemoToggle, practiceIntro, practiceNote } from './practice-markup.ts';
import type { Fight, FightView, FightEvent, FightSession } from './model.ts';

export { practiceCard, practiceDemo, practiceDemoToggle, practiceIntro, practiceNote };

const isLesson = (value: string): value is LessonId => (lessonIds as readonly string[]).includes(value);

/** Short, predictable readiness between an explicit start/retry and the attempt itself. */
const readySeconds = 1;

/**
 * Practice stages are a page concern: the fight stays in its ordinary menu
 * phase outside an attempt, so no fake K.O. or win enters the combat model.
 */
type Stage = 'briefing' | 'ready' | 'running' | 'result';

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

/** Lesson page UI: exercise picker, live goal and hint, attempt result and quick retry. */
export function mountPractice(host: PracticeHost): PracticeTools {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
  const select = get<HTMLSelectElement>('practice-lesson');
  const title = get('practice-title'), goal = get('practice-goal'), hint = get('practice-hint');
  const state = get('practice-state'), timer = get('practice-timer'), note = get('practice-reason');
  const card = get('practice-card'), retry = get<HTMLButtonElement>('practice-retry'), next = get<HTMLButtonElement>('practice-next');
  const begin = get<HTMLButtonElement>('start');
  const clock = get('timer'), roundNote = get('round-note'), live = get('state-label'), callout = get('callout');
  const stepsList = get<HTMLOListElement>('practice-steps');
  const canvas = host.canvas;
  const controls = [...document.querySelectorAll<HTMLElement>('[data-input]')];
  const controller = new AbortController();
  const signal = controller.signal;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let attempt: LessonAttempt | undefined;
  let ready = false;
  let stage: Stage = 'briefing';
  let locale = i18n.language;
  let marked: LessonId | undefined;
  let guidanceToken = '';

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
  function show(fight: FightView): void {
    if (locale !== i18n.language) { locale = i18n.language; options(); }
    // The readiness countdown ends before the evaluator sees the first fighting frame.
    if (ready && fight.phase === 'fighting') ready = false;
    const id = selected();
    const progress: LessonProgress | undefined = attempt?.progress;
    const current: Stage = attempt?.done ? 'result' : !attempt ? 'briefing' : ready ? 'ready' : 'running';
    const previous = stage;
    const changed = current !== stage;
    stage = current;
    const result = current === 'result';
    const success = progress?.state === 'success';
    const running = current === 'running';
    const left = Math.max(0, lessons[id].deadline - fight.time);
    text(title, i18n.t(`practice:lessons.${id}`));
    text(goal, i18n.t(`practice:goals.${id}`));
    renderGuidance(fight);
    markSteps(progress);
    let shown = current === 'briefing' ? i18n.t('practice:state.ready')
      : current === 'ready' ? i18n.t('practice:state.readyGo')
        : i18n.t(`practice:state.${progress!.state}`);
    if (progress && progress.total > 1 && (result || progress.step > 0)) {
      shown = `${shown} · ${i18n.t('practice:progress', { step: progress.step, total: progress.total })}`;
    }
    text(state, shown);
    text(timer, running ? i18n.t('practice:timer', { seconds: left.toFixed(1) }) : '');
    text(clock, String(Math.ceil(left)));
    text(live, fight.phase === 'paused' ? i18n.t('hud:phases.paused')
      : result ? i18n.t('practice:liveResult')
        : current === 'ready' ? i18n.t('practice:liveReady')
          : i18n.t('practice:live'));
    text(roundNote, i18n.t(result ? 'practice:roundResult' : current === 'ready' ? 'practice:roundReady' : 'practice:roundNote'));
    // The shared update owns the combo callout; the readiness label replaces it only in its own stage.
    if (current === 'ready') text(callout, i18n.t('practice:state.readyGo'));
    else if (previous === 'ready') text(callout, '');
    const failed = progress?.state === 'failure' && progress.reason && progress.code;
    // The finished attempt reports its real contacts and the health they removed, not a nominal series budget.
    const stats = result ? ` ${i18n.t('practice:attemptStats', { hits: fight.hits, damage: fight.worker.maxHp - fight.worker.hp, percent: Math.round((fight.worker.maxHp - fight.worker.hp) / fight.worker.maxHp * 100) })}` : '';
    text(note, failed
      ? `${i18n.t(`practice:reason.${progress.reason}`)} — ${i18n.t(`practice:codes.${progress.code}`)}${attempt?.diagnosis ? ` ${diagnosisText(attempt.diagnosis)}` : ''}${stats}`
      : progress?.state === 'success' ? `${i18n.t('practice:successNote')}${stats}` : '');
    if (card) {
      card.dataset.state = progress?.state ?? 'ready';
      card.dataset.stage = current;
    }
    if (retry) {
      retry.hidden = !result;
      retry.disabled = !result;
      retry.toggleAttribute('data-pad-default', result && !success);
      if (result) {
        retry.classList.toggle('primary', !success);
        retry.classList.toggle('text-button', success);
      }
    }
    if (next) {
      next.hidden = !(result && success);
      next.toggleAttribute('data-pad-default', result && success);
      if (result) {
        next.classList.toggle('primary', success);
        next.classList.toggle('text-button', !success);
      }
      text(next, i18n.t(lessonIds.indexOf(id) === lessonIds.length - 1 ? 'practice:choose' : 'practice:next'));
    }
    if (begin) {
      begin.hidden = current !== 'briefing';
      if (current === 'briefing' && canvas.dataset.loaded === 'true') text(begin, i18n.t('practice:start'));
    }
    markControls(id);
    // The example control rests while an attempt is staged or being judged.
    if (demoToggle) demoToggle.hidden = current === 'ready' || current === 'running';
    canvas.dataset.lesson = id;
    canvas.dataset.lessonStage = current;
    canvas.dataset.lessonState = progress?.state ?? 'ready';
    canvas.dataset.lessonReason = progress?.reason ?? '';
    canvas.dataset.lessonCode = progress?.code ?? '';
    canvas.dataset.lessonStep = String(progress?.step ?? 0);
    canvas.dataset.lessonTime = progress ? Math.max(0, lessons[id].deadline - fight.time).toFixed(1) : '';
    if (changed && result) {
      (success ? next : retry)?.focus({ preventScroll: true });
      if (card) card.scrollTop = 0;
    } else if (changed && current === 'briefing') {
      select?.focus({ preventScroll: true });
    }
  }
  const resetScroll = (): void => {
    if (card) card.scrollTop = 0;
    window.scrollTo({ top: 0, left: 0 });
  };
  const start = (): void => {
    collapseGoal();
    closeDemo();
    attempt = undefined;
    ready = false;
    resetScroll();
    host.restart();
  };
  const brief = (): void => {
    attempt = undefined;
    ready = false;
    collapseGoal();
    resetScroll();
    host.brief();
  };
  const retryAttempt = (): void => { if (stage === 'result') start(); };
  const nextLesson = (): void => {
    if (stage !== 'result' || attempt?.progress.state !== 'success') return;
    const at = lessonIds.indexOf(selected());
    if (at < lessonIds.length - 1 && select) select.value = lessonIds[at + 1];
    brief();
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
    demoToggle?.focus({ preventScroll: true });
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
  retry?.addEventListener('click', retryAttempt, { signal });
  next?.addEventListener('click', nextLesson, { signal });
  select?.addEventListener('change', () => {
    // Choosing an exercise is reading: it prepares a briefing, never a running attempt.
    closeDemo();
    if (stage === 'briefing') show(host.fight());
    else brief();
  }, { signal });
  show(host.fight());
  return {
    prepare(): Fight {
      collapseGoal();
      closeDemo();
      const id = selected();
      attempt = new LessonAttempt(id);
      ready = true;
      const fight = prepareLesson(id);
      fight.phase = 'countdown';
      fight.countdown = readySeconds;
      resetScroll();
      show(fight);
      return fight;
    },
    beforeStep(session: FightSession): void { if (attempt) session.training.beforeLessonStep(attempt); },
    afterStep(fight: FightView, events: readonly FightEvent[]): boolean {
      attempt?.observe(fight, events);
      if (attempt?.done) {
        ready = false;
        // The evaluator owns the verdict; the host only leaves the simulation without a fight outcome.
        host.finish();
        return true;
      }
      show(fight);
      return false;
    },
    frozen(): boolean { return attempt?.done ?? false; },
    refresh(fight: FightView): void { show(fight); },
    /** Advances the lesson example on the host frame clock; a no-op while it is closed. */
    tick(dt: number): void { tickDemo(dt); },
    overlayCard(): HTMLElement | null {
      if (stage === 'result') return card;
      if (stage === 'briefing' && canvas.dataset.loaded === 'true') return card;
      return null;
    },
    escape(): boolean {
      if (stage !== 'result' && stage !== 'ready') return false;
      brief();
      return true;
    },
    retryKey(): boolean { return stage === 'result'; },
    close(): void { controller.abort(); },
  };
}

