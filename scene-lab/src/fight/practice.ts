import type { PracticeHost, PracticeTools } from './app.ts';
import { i18n } from '../i18n/index.ts';
import { LessonAttempt, lessonIds, lessons, prepareLesson, type LessonId, type LessonProgress } from './lessons.ts';
import type { Fight, FightView, FightEvent, FightSession } from './model.ts';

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
  const canvas = host.canvas;
  const controls = [...document.querySelectorAll<HTMLElement>('[data-input]')];
  const controller = new AbortController();
  const signal = controller.signal;
  let attempt: LessonAttempt | undefined;
  let ready = false;
  let stage: Stage = 'briefing';
  let locale = i18n.language;
  let marked: LessonId | undefined;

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
    text(hint, i18n.t(`practice:hints.${id}`, { forward: fight.player.facing === 1 ? '→' : '←', back: fight.player.facing === 1 ? '←' : '→' }));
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
    text(note, progress?.state === 'failure' && progress.reason && progress.code
      ? `${i18n.t(`practice:reason.${progress.reason}`)} — ${i18n.t(`practice:codes.${progress.code}`)}`
      : progress?.state === 'success' ? i18n.t('practice:successNote') : '');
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
  retry?.addEventListener('click', retryAttempt, { signal });
  next?.addEventListener('click', nextLesson, { signal });
  select?.addEventListener('change', () => {
    // Choosing an exercise is reading: it prepares a briefing, never a running attempt.
    if (stage === 'briefing') show(host.fight());
    else brief();
  }, { signal });
  show(host.fight());
  return {
    prepare(): Fight {
      collapseGoal();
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

/** Practice page sections; the shared shell renders them around the lesson card. */
export const practiceIntro = `<span class="eyebrow" data-i18n="practice:intro.eyebrow">КОРОТКИЕ УПРАЖНЕНИЯ</span><h1 data-i18n-html="practice:intro.titleHtml">ПЯТЬ ЗАДАНИЙ.<br><em>ЧЕСТНАЯ ПРОВЕРКА.</em></h1><p id="intro-copy" data-i18n="practice:intro.copy">Выберите упражнение под ареной, выполните приём и получите быстрый повтор с причиной ошибки.</p>`;
export interface PracticeExit {
  /** Fixed internal page that received the player; never a query-supplied URL. */
  href: string;
  /** i18n key for the exit label: the menu or the standalone fight page. */
  labelKey: string;
}
export function practiceCard(exit: PracticeExit): string {
  return `  <section id="practice-card" class="practice-card" data-state="ready" data-stage="briefing" aria-labelledby="practice-title">
    <div class="practice-head">
      <label class="practice-pick"><span data-i18n="practice:label">УПРАЖНЕНИЕ</span><select id="practice-lesson"></select></label>
      <div class="practice-status"><span id="practice-state" role="status" aria-live="polite">НАЖМИТЕ НАЧАТЬ</span><span id="practice-timer"></span></div>
    </div>
    <div class="practice-brief">
      <h2 id="practice-title"></h2>
      <p id="practice-hint" class="practice-hint"></p>
      <button id="practice-goal-toggle" class="practice-goal-toggle" type="button" aria-expanded="false" aria-controls="practice-goal" data-i18n="practice:goalLabel">ЦЕЛЬ</button>
      <p id="practice-goal" class="practice-goal"></p>
      <p id="practice-reason" class="practice-reason" role="status" aria-live="polite"></p>
    </div>
    <div class="practice-actions">
      <div class="practice-begin" id="practice-begin"></div>
      <button id="practice-retry" class="primary" data-i18n="practice:retry">ПОВТОРИТЬ</button>
      <button id="practice-next" class="text-button" data-i18n="practice:next">СЛЕДУЮЩЕЕ УПРАЖНЕНИЕ →</button>
      <a class="text-button" href="${exit.href}" data-practice-exit data-pad-back data-i18n="${exit.labelKey}">ВЫХОД ↗</a>
    </div>
  </section>`;
}
export const practiceNote = `  <p class="practice-note" data-i18n="practice:note">Короткое упражнение без прогресса и наград: цель, ввод, честная проверка и быстрый повтор. Пауза и скрытая вкладка не съедают время попытки.</p>`;
