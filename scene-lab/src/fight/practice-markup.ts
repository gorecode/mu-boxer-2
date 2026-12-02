/**
 * Pure markup of the practice page sections. Kept free of imports so Node
 * tests can compose and inspect the shell without DOM, assets or Vite env;
 * fight/practice.ts re-exports them for the page entry.
 */

/** Practice page sections; the shared shell renders them around the lesson card. */
export const practiceIntro = `<span class="eyebrow" data-i18n="practice:intro.eyebrow">КОРОТКИЕ УПРАЖНЕНИЯ</span><h1 data-i18n-html="practice:intro.titleHtml">ШЕСТЬ ЗАДАНИЙ.<br><em>ЧЕСТНАЯ ПРОВЕРКА.</em></h1><p id="intro-copy" data-i18n="practice:intro.copy">Выберите упражнение под ареной, выполните приём и получите быстрый повтор с причиной ошибки.</p>`;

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
      <ol id="practice-steps" class="practice-steps" aria-label="Шаги задания" data-i18n-aria="practice:stepsLabel"></ol>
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
/** Example control over the arena corner; the practice page appends it to the arena shell. */
export const practiceDemoToggle = `    <button id="practice-demo-toggle" class="practice-demo-fab" type="button" aria-expanded="false" aria-controls="practice-demo" data-i18n="practice:demo.show">ПРИМЕР</button>`;
/** Modal example dialog; the practice page appends it after the shared shell. */
export const practiceDemo = `  <section id="practice-demo" class="practice-demo" role="dialog" aria-modal="true" aria-labelledby="practice-demo-title" hidden>
    <h2 id="practice-demo-title" data-i18n="practice:demo.title">ПРИМЕР УПРАЖНЕНИЯ</h2>
    <p id="practice-demo-device" class="practice-demo-device" role="status"></p>
    <canvas id="practice-demo-canvas" width="960" height="540"></canvas>
    <p id="practice-demo-error" class="load-note" role="status" hidden data-i18n="practice:demo.error">Пример не запустился. Текст и выход доступны.</p>
    <div id="practice-demo-command" class="practice-demo-command"></div>
    <p id="practice-demo-verdict" class="practice-demo-verdict" role="status"></p>
    <p class="practice-demo-note" data-i18n="practice:demo.note">Пример идёт в отдельной сессии: он не засчитывает попытку и не включает звук.</p>
    <div class="practice-demo-actions">
      <button id="practice-demo-play" class="text-button" type="button" aria-pressed="false"></button>
      <button id="practice-demo-replay" class="text-button" type="button" data-i18n="practice:demo.replay">С НАЧАЛА</button>
      <button id="practice-demo-close" class="primary" type="button" data-pad-back data-i18n="practice:demo.close">ЗАКРЫТЬ</button>
    </div>
  </section>`;
export const practiceNote = `  <p class="practice-note" data-i18n="practice:note">Короткое упражнение без прогресса и наград: цель, ввод, честная проверка и быстрый повтор. Пауза и скрытая вкладка не съедают время попытки.</p>`;
