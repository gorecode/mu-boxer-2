/**
 * Pure markup of the practice page sections. Kept free of imports so Node
 * tests can compose and inspect the shell without DOM, assets or Vite env;
 * fight/practice.ts re-exports them for the page entry.
 */

export interface PracticeExit {
  /** Fixed internal page that received the player; never a query-supplied URL. */
  href: string;
  /** i18n key for the exit label: the menu or the standalone fight page. */
  labelKey: string;
  /**
   * The second way home beside the entry exit (#319). Only the fight entry
   * adds it: there the compact layouts hide the masthead wordmark, so the menu
   * keeps its own action next to «К бою». The pad back target stays the
   * entry exit.
   */
  home?: { href: string; labelKey: string };
}

export function practiceCard(exit: PracticeExit): string {
  return `  <section id="practice-card" class="practice-card" data-state="running" aria-label="Тренировка" data-i18n-aria="practice:cardLabel">
    <div class="practice-head">
      <label class="practice-pick"><span data-i18n="practice:label">УПРАЖНЕНИЕ</span><select id="practice-lesson"></select></label>
      <div class="practice-status"><span id="practice-state">ТРЕНИРОВКА</span><span id="practice-tally"></span></div>
    </div>
    <div class="practice-brief">
      <p id="practice-hint" class="practice-hint"></p>
      <ol id="practice-steps" class="practice-steps" aria-label="Шаги задания" data-i18n-aria="practice:stepsLabel"></ol>
    </div>
    <p id="practice-reason" class="practice-reason" role="status" aria-live="polite"></p>
    <button id="practice-retry-series" type="button" hidden>
      <kbd hidden></kbd><span><strong data-i18n="practice:retrySeries"></strong><small data-i18n="practice:keepScore"></small></span>
    </button>
    <div class="practice-actions">
      <div class="practice-begin" id="practice-begin"></div>
      <button id="practice-demo-toggle" class="practice-demo-fab" type="button" aria-expanded="false" aria-controls="practice-demo" aria-label="Показать пример" data-i18n-aria="practice:demo.showAria" data-i18n="practice:demo.show">ПРИМЕР</button>
      <a class="text-button" href="${exit.href}" data-practice-exit data-pad-back data-i18n="${exit.labelKey}">ВЫХОД ↗</a>
      ${exit.home ? `<a class="text-button" href="${exit.home.href}" data-practice-home data-i18n="${exit.home.labelKey}">ВЫХОД ↗</a>` : ''}
    </div>
  </section>`;
}
/** Compact recorder indicator over the arena corner (#292); the pause card owns every recorder control. */
export const practiceRecIndicator = `    <p id="practice-rec-indicator" class="practice-rec-indicator" role="status" aria-live="polite" hidden></p>`;
/** Modal example dialog; the practice page appends it after the shared shell. */
export const practiceDemo = `  <section id="practice-demo" class="practice-demo" role="dialog" aria-modal="true" aria-labelledby="practice-demo-title" hidden>
    <h2 id="practice-demo-title" data-i18n="practice:demo.title">ПРИМЕР УПРАЖНЕНИЯ</h2>
    <p id="practice-demo-device" class="practice-demo-device" role="status"></p>
    <canvas id="practice-demo-canvas" width="960" height="540"></canvas>
    <p id="practice-demo-error" class="load-note" role="status" hidden data-i18n="practice:demo.error">Пример не запустился. Текст и выход доступны.</p>
    <div id="practice-demo-command" class="practice-demo-command"></div>
    <p id="practice-demo-verdict" class="practice-demo-verdict" role="status"></p>
    <div class="practice-demo-actions">
      <button id="practice-demo-play" class="text-button" type="button" aria-pressed="false"></button>
      <button id="practice-demo-replay" class="text-button" type="button" data-i18n="practice:demo.replay">С НАЧАЛА</button>
      <button id="practice-demo-close" class="primary" type="button" data-pad-back data-i18n="practice:demo.close">ЗАКРЫТЬ</button>
    </div>
  </section>`;
