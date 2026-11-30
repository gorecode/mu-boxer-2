import { i18n } from '../i18n/index.ts';
import { LessonAttempt, lessonIds, lessons, prepareLesson, type LessonId, type LessonProgress } from './lessons.ts';
import type { Fight, FightView, FightEvent, FightSession } from './model.ts';

/** The fight page host: the current fight, an internal retry and the shared canvas diagnostics. */
export interface PracticeHost {
  fight(): FightView;
  restart(): void;
  canvas: HTMLCanvasElement;
}

export interface Practice {
  /** Replaces the host's fresh fight with the deterministic lesson scenario. */
  prepare(): Fight;
  beforeStep(session: FightSession): void;
  afterStep(fight: FightView, events: readonly FightEvent[]): boolean;
  frozen(): boolean;
  refresh(fight: FightView): void;
  close(): void;
}

const isLesson = (value: string): value is LessonId => (lessonIds as readonly string[]).includes(value);

/** Lesson page UI: exercise picker, live goal and hint, attempt result and quick retry. */
export function mountPractice(host: PracticeHost): Practice {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
  const select = get<HTMLSelectElement>('practice-lesson');
  const title = get('practice-title'), goal = get('practice-goal'), hint = get('practice-hint');
  const state = get('practice-state'), timer = get('practice-timer'), note = get('practice-reason');
  const card = get('practice-card'), retry = get<HTMLButtonElement>('practice-retry'), next = get<HTMLButtonElement>('practice-next');
  const clock = get('timer'), roundNote = get('round-note');
  const canvas = host.canvas;
  const controller = new AbortController();
  const signal = controller.signal;
  let attempt: LessonAttempt | undefined;
  let locale = i18n.language;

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
  function show(fight: FightView): void {
    if (locale !== i18n.language) { locale = i18n.language; options(); }
    const id = selected();
    const progress: LessonProgress | undefined = attempt?.progress;
    const running = progress?.state === 'running';
    const left = Math.max(0, lessons[id].deadline - fight.time);
    text(title, i18n.t(`practice:lessons.${id}`));
    text(goal, i18n.t(`practice:goals.${id}`));
    text(hint, i18n.t(`practice:hints.${id}`, { forward: fight.player.facing === 1 ? '→' : '←', back: fight.player.facing === 1 ? '←' : '→' }));
    const shown = !progress || fight.phase === 'menu' ? i18n.t('practice:state.ready') : i18n.t(`practice:state.${progress.state}`);
    text(state, running && progress.step > 0 && progress.total > 1 ? `${shown} · ${i18n.t('practice:progress', { step: progress.step, total: progress.total })}` : shown);
    text(timer, running ? i18n.t('practice:timer', { seconds: left.toFixed(1) }) : '');
    text(clock, String(Math.ceil(left)));
    text(roundNote, i18n.t('practice:roundNote'));
    text(note, progress?.state === 'failure' && progress.reason && progress.code
      ? `${i18n.t(`practice:reason.${progress.reason}`)} — ${i18n.t(`practice:codes.${progress.code}`)}`
      : progress?.state === 'success' ? i18n.t('practice:successNote') : '');
    if (card) card.dataset.state = progress?.state ?? 'ready';
    if (retry) retry.disabled = !attempt;
    canvas.dataset.lesson = id;
    canvas.dataset.lessonState = progress?.state ?? 'ready';
    canvas.dataset.lessonReason = progress?.reason ?? '';
    canvas.dataset.lessonCode = progress?.code ?? '';
    canvas.dataset.lessonStep = String(progress?.step ?? 0);
    canvas.dataset.lessonTime = progress ? Math.max(0, lessons[id].deadline - fight.time).toFixed(1) : '';
  }
  options();
  const restart = (): void => { if (host.fight().phase === 'menu') show(host.fight()); else host.restart(); };
  retry?.addEventListener('click', restart, { signal });
  next?.addEventListener('click', () => {
    const at = lessonIds.indexOf(selected());
    if (select) select.value = lessonIds[(at + 1) % lessonIds.length];
    restart();
  }, { signal });
  select?.addEventListener('change', restart, { signal });
  show(host.fight());
  return {
    prepare(): Fight {
      const id = selected();
      attempt = new LessonAttempt(id);
      const fight = prepareLesson(id);
      show(fight);
      return fight;
    },
    beforeStep(session: FightSession): void { if (attempt) session.training.beforeLessonStep(attempt); },
    afterStep(fight: FightView, events: readonly FightEvent[]): boolean {
      attempt?.observe(fight, events);
      show(fight);
      return attempt?.done ?? false;
    },
    frozen(): boolean { return attempt?.done ?? false; },
    refresh(fight: FightView): void { show(fight); },
    close(): void { controller.abort(); },
  };
}
