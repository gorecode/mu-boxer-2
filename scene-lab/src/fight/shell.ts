/**
 * Shared arena, HUD and pause shell of the three fight hosts: the standalone
 * fight page, the practice page and the embedded game fight. Each host passes
 * its own sections; the guide and result cards belong to the fight host.
 */
import { combatData } from './combat-data.ts';

export interface FightShellOptions {
  /** Page masthead; the embedded game host has none. */
  masthead?: string;
  /** Host intro content above the shared start button. */
  intro: string;
  /** Arena labels that differ between the fight and practice hosts. */
  arena: { label: string; ariaKey: string; canvasLabel: string; canvasAriaKey?: string };
  /** First span of the arena caption. */
  caption: string;
  /** Round clock markup; the practice host starts its attempt at ten seconds. */
  roundClock: string;
  /** Static toolbar state label. */
  liveState: string;
  /** Toolbar actions before the shared sound button. */
  toolbarLead?: string;
  /** Pause actions around the shared restart button; guide and export belong to the fight host. */
  pause?: { guide?: boolean; export?: boolean };
  // Host sections are inserted verbatim, so page hosts pass them with the page's two-space indent.
  /** Host section between the arena and the guard status (practice lesson card). */
  afterArena?: string;
  /** Host section between the worker hints and the touch controls (training editor). */
  beforeTouch?: string;
  /** Host section after the touch controls (instructions, practice note). */
  afterTouch?: string;
  footer?: string;
  /** Guide and result cards; only the fight host has them. */
  fightCards?: boolean;
  /** Menu escape on the load error card; the game host shows it, page hosts keep it hidden. */
  loadQuit?: boolean;
  /** Links the block button to the instructions that explain it; the practice host has no instructions. */
  blockHelp?: boolean;
}

const playerStartHp = combatData.fighters.player.hp;
const workerStartHp = combatData.fighters.worker.hp;
const PLAYER_HUD = `<div class="fighter-hud player-hud"><div class="name-row"><strong data-i18n="hud:names.boxer">БОКСЁР</strong><span id="player-hp">${playerStartHp} / ${playerStartHp}</span></div><div class="health-track"><div id="player-health" role="progressbar" aria-label="Здоровье Боксёра" aria-valuemin="0" aria-valuemax="${playerStartHp}" aria-valuenow="${playerStartHp}" data-i18n-aria="hud:aria.playerHealth"></div></div><div class="guard-track"><div id="player-guard" role="progressbar" aria-label="Защита Боксёра" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100" data-i18n-aria="hud:aria.playerGuard"></div></div><div class="guard-meter-label"><span data-i18n="hud:guard.label">ЗАЩИТА</span><span id="player-guard-value">100%</span></div></div>`;
const WORKER_HUD = `<div class="fighter-hud worker-hud"><div class="name-row"><strong data-i18n="hud:names.worker">РАБОЧИЙ</strong><span id="worker-hp">${workerStartHp} / ${workerStartHp}</span></div><div class="health-track"><div id="worker-health" role="progressbar" aria-label="Здоровье Рабочего" aria-valuemin="0" aria-valuemax="${workerStartHp}" aria-valuenow="${workerStartHp}" data-i18n-aria="hud:aria.workerHealth"></div></div><div class="guard-track"><div id="worker-guard" role="progressbar" aria-label="Защита Рабочего" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100" data-i18n-aria="hud:aria.workerGuard"></div></div><div class="guard-meter-label"><span data-i18n="hud:guard.label">ЗАЩИТА</span><span id="worker-guard-value">100%</span></div></div>`;
const GUARD_STATE = `  <p id="guard-state" role="status" aria-live="polite" data-state="idle">L — УДЕРЖИВАЙ БЛОК</p>`;
const GAMEPAD_PANEL = `  <div class="gamepad-panel" id="gamepad-panel" data-state="waiting">
    <span class="gamepad-state" id="gamepad-state" role="status" aria-live="polite">ГЕЙМПАД НЕ ВИДЕН · НАЖМИ КНОПКУ НА КОНТРОЛЛЕРЕ</span>
    <span class="gamepad-layout" id="gamepad-layout">A / × — лёгкий · X / □ — тяжёлый · B / ○ — передняя нога · Y / △ — задняя нога · LB/RB — блок · LT/L2 — прыжок · RT/R2 — отскок · Menu/Options — пауза</span>
  </div>`;
const PLAYER_TECHNIQUE = `  <p id="player-technique" class="player-technique" aria-live="off">ПРИЁМ: СТОЙКА</p>`;
const WORKER_STATE = `  <p id="worker-state" role="status">РАБОЧИЙ · ДЕРЖИТ ДИСТАНЦИЮ</p>`;
const WORKER_TELL = `  <p id="worker-tell">ВЫМАНИ ВЫПАД. ВОЙДИ ПОСЛЕ ПРОМАХА.</p>`;
const TOUCH_CONTROLS_HEAD = `  <section class="touch-controls" aria-label="Сенсорное управление" data-i18n-aria="hud:aria.touch"><div class="direction-controls"><button data-input="left" aria-label="Идти влево" data-i18n-aria="hud:touch.left">←</button><button data-input="down" aria-label="Присесть" data-i18n-aria="hud:touch.down">↓</button><button data-input="right" aria-label="Идти вправо" data-i18n-aria="hud:touch.right">→</button><button data-input="up" aria-label="Вверх" data-i18n-aria="hud:touch.up">↑</button></div><div class="attack-controls"><button data-input="dodge" data-i18n="hud:touch.dodge">ОТСКОК</button><button data-input="block"`;
const TOUCH_CONTROLS_TAIL = ` data-i18n="hud:touch.block">БЛОК</button><button data-input="light" data-i18n="hud:touch.light">УДАР</button><button data-input="heavy" data-i18n="hud:touch.heavy">СИЛЬНЫЙ</button></div><div class="technique-controls"><button data-input="leadKick" data-i18n="hud:touch.leadKick">ПЕРЕДНЯЯ НОГА · N</button><button data-input="rearKick" data-i18n="hud:touch.rearKick">ЗАДНЯЯ НОГА · M</button><button data-input="crouchKick" data-i18n="hud:touch.crouchKick">ПРЯМОЙ ИЗ ПРИСЕДА · ↓ + N</button><button data-input="crouchSweep" data-i18n="hud:touch.crouchSweep">ПОДСЕЧКА С ОПОРОЙ · ↓ + назад + N</button><button data-input="doublePiston" data-i18n="hud:touch.doublePiston">ПОРШЕНЬ · ВПЕРЁД ×2 + N</button><button data-input="heelSlide" data-i18n="hud:touch.heelSlide">ПОДКАТ · НАЗАД → ВПЕРЁД + N</button><button data-input="ram" data-i18n="hud:touch.ram">ТАРАН · ВПЕРЁД ×2 + J</button><button data-input="counter" data-i18n="hud:touch.counter">ДВОЙКА · НАЗАД → ВПЕРЁД + J</button><button data-input="long" data-i18n="hud:touch.long">ДЛИННЫЙ ПРЯМОЙ</button><button data-input="overhand" data-i18n="hud:touch.overhand">СВЕРХУ</button><button data-input="backfist" data-i18n="hud:touch.backfist">БЭКФИСТ</button></div></section>`;
const GUIDE_CARD = `      <div id="guide-card" class="guide-card" hidden>
        <section class="guide-page guide-page-left">
          <header class="guide-banner">
            <h2 data-i18n="hud:guide.title">ПРИЁМЫ БОКСЁРА</h2>
          </header>
          <div class="guide-catalog">
            <div id="guide-groups" class="guide-groups"></div>
            <p class="guide-device" id="guide-device" role="status"></p>
            <div id="guide-list" class="guide-list"></div>
          </div>
        </section>
        <section class="guide-page guide-page-right">
          <div class="guide-pause-row">
            <p class="guide-pause-badge" data-i18n="hud:guide.pauseBadge">ПАУЗА</p>
            <p class="guide-banner-note" data-i18n="hud:pause.note">Бой на паузе.</p>
          </div>
          <div class="guide-detail">
            <div class="guide-stage">
              <span class="guide-stage-label" data-i18n="hud:guide.previewLabel">Превью</span>
              <canvas id="guide-preview" width="1280" height="720" data-i18n-aria="hud:guide.preview" aria-label="Циклическое превью приёма"></canvas>
              <p id="guide-preview-note" class="guide-preview-note" role="status" hidden data-i18n="hud:guide.previewError">Превью не запустилось. Текст и выход доступны.</p>
            </div>
            <div class="guide-controls" id="guide-controls">
              <button id="guide-play" class="text-button" type="button" aria-pressed="false"></button>
              <button id="guide-prev" class="text-button" type="button" data-i18n="hud:guide.stepBack">Кадр назад</button>
              <button id="guide-next" class="text-button" type="button" data-i18n="hud:guide.stepForward">Кадр вперёд</button>
            </div>
            <div class="guide-move-nav">
              <button id="guide-move-prev" class="guide-move-step" type="button" aria-label="Предыдущий приём">‹</button>
              <span id="guide-move-pos" aria-live="polite"></span>
              <button id="guide-move-next" class="guide-move-step" type="button" aria-label="Следующий приём">›</button>
              <button id="guide-catalog" class="guide-catalog-toggle" type="button" data-i18n="hud:guide.catalog">Каталог</button>
            </div>
            <h3 id="guide-name"></h3>
            <div class="guide-command" id="guide-command"></div>
            <p id="guide-use"></p>
            <p id="guide-risk"></p>
          </div>
        </section>
        <div class="guide-foot">
          <p class="guide-nav" data-i18n="hud:guide.nav">↑↓ выбор · SPACE превью · ESC к паузе</p>
          <p class="guide-operators" data-i18n="hud:guide.operators">×2 — два нажатия · + — одновременно · → — затем</p>
          <p class="guide-legend" id="guide-legend"></p>
          <button id="guide-back" class="text-button" type="button" data-pad-back data-i18n="hud:guide.back">Назад к паузе</button>
        </div>
      </div>`;
const RESULT_CARD = `      <div id="result-card" class="result-card" hidden><span class="eyebrow" id="result-label">БОЙ ОКОНЧЕН</span><h2 id="result-title"></h2><p id="result-copy"></p><div class="result-stats" id="result-stats"></div><button id="restart" class="primary" data-pad-default data-i18n="hud:actions.again">ЕЩЁ РАЗ</button><button id="fight-continue" class="primary" data-pad-default hidden data-i18n="hud:actions.continue">ПРОДОЛЖИТЬ →</button><a href="./scenes.html#scene=precinct&t=0" id="next-scene" data-i18n="hud:actions.nextScene">Дальше — к участковому ↗</a><button id="fight-quit" class="text-button" data-pad-back hidden data-i18n="hud:actions.toMenu">В МЕНЮ</button></div>`;
const START = `<button id="start" class="primary" data-pad-default disabled>ЗАГРУЗКА РИСУНКОВ…</button>`;
const LOAD_QUIT = `<button id="load-quit" class="text-button" data-pad-back hidden data-i18n="hud:actions.toMenu">В МЕНЮ</button>`;
const LOAD_STATUS = `<p class="load-note" id="load-status" role="status">Готовим двор и бойцов.</p>`;
const RESUME = `<button id="resume" class="primary" data-pad-default data-i18n="hud:actions.resume">ПРОДОЛЖИТЬ</button>`;
const PAUSE_GUIDE = `<button id="pause-guide" class="text-button" data-i18n="hud:actions.guide">Приёмы</button>`;
const PAUSE_RESTART = `<button id="pause-restart" class="text-button" data-i18n="hud:actions.restartFight">Начать заново</button>`;
const PAUSE_EXPORT = `<button id="fight-export" class="text-button" data-i18n="hud:actions.exportFight">СКАЧАТЬ БОЙ</button><output id="fight-export-status" class="load-note" role="status" hidden></output>`;
const TOOLBAR_BASE = `<button id="sound" aria-pressed="false">ЗВУК ВЫКЛ</button><button id="pause" disabled>ПАУЗА <kbd>ESC</kbd></button><button id="fullscreen" data-i18n="hud:toolbar.fullscreen">НА ВЕСЬ ЭКРАН ↗</button><span class="lang-switch"><button id="fight-lang-ru" class="lang-button" aria-pressed="true" aria-label="Русский язык интерфейса" title="Русский язык интерфейса">RU</button><button id="fight-lang-en" class="lang-button" aria-pressed="false" aria-label="English interface" title="English interface">EN</button></span>`;

/** Fight intro shared by the standalone page and the game host. */
export const fightIntro = `<span class="eyebrow" data-i18n="hud:intro.eyebrow">ДВОР У УЧАСТКОВОГО</span><h1 data-i18n-html="hud:intro.titleHtml">ПРИДЁТСЯ<br><em>ПОДВИНУТЬСЯ.</em></h1><p id="intro-copy" lang="ru">Дверь рядом. Путь закрыт.<br>У каждого свои аргументы.</p>`;
/** Difficulty select; only the standalone fight page owns it. */
export const difficultySelect = `<div class="selection"><label for="difficulty" data-i18n="hud:difficulty.label">Сложность</label><select id="difficulty"><option value="street" data-i18n="hud:difficulty.street">Улица</option><option value="warmup" data-i18n="hud:difficulty.warmup">Разминка</option></select></div>`;

/** Shared fight-host parts: the standalone page adds its chrome, the game adds nothing. */
export function fightHost(): Omit<FightShellOptions, 'intro'> {
  return {
    arena: { label: 'Арена боя', ariaKey: 'hud:aria.shell', canvasLabel: 'Бой с Рабочим. Управление описано под ареной.' },
    caption: `<span lang="ru">МОСКВА. ДО ТУРНИРА — ОДИН ДЕНЬ.</span>`,
    roundClock: `<div class="round-clock"><span id="timer">90</span><small data-i18n="hud:roundNote">ОДИН БОЙ</small></div>`,
    liveState: 'Двор у участкового',
    toolbarLead: `<label class="hitbox-option" lang="ru"><input id="training-mode" type="checkbox"> ТРЕНИРОВКА</label><label class="hitbox-option" lang="ru"><input id="hitboxes" type="checkbox"> ХИТБОКСЫ</label>`,
    pause: { guide: true, export: true },
    fightCards: true,
    loadQuit: true,
    blockHelp: true,
  };
}

/** Builds the shared shell markup for one host; the caller owns the `main.fight-page` wrapper. */
export function fightShell(options: FightShellOptions): string {
  const pause = options.pause ?? {};
  const parts = [
    ...(options.masthead ? [options.masthead] : []),
    `  <section class="arena-shell" aria-label="${options.arena.label}" data-i18n-aria="${options.arena.ariaKey}">`,
    `    <canvas id="arena" width="1600" height="900" tabindex="0" aria-label="${options.arena.canvasLabel}" data-i18n-aria="${options.arena.canvasAriaKey ?? 'hud:aria.arena'}"></canvas>`,
    '    <div class="hud" aria-label="Состояние боя" data-i18n-aria="hud:aria.hud">',
    `      ${PLAYER_HUD}`,
    `      ${options.roundClock}`,
    `      ${WORKER_HUD}`,
    '    </div>',
    '    <div id="callout" aria-hidden="true"></div>',
    '    <div id="ko-callout" aria-hidden="true" hidden></div>',
    '    <div id="finish-fade" aria-hidden="true"></div>',
    '    <div id="overlay" class="overlay">',
    `      <div class="intro-card" id="intro-card">${options.intro}${START}${options.loadQuit ? LOAD_QUIT : ''}${LOAD_STATUS}</div>`,
    `      <div id="pause-card" class="pause-card" hidden><span class="eyebrow" data-i18n="hud:pause.eyebrow">ПЕРЕДЫШКА</span><h2 data-i18n="hud:pause.title">НЕ РАСХОДИТЬСЯ.</h2><p data-i18n="hud:pause.note">Бой на паузе.</p>${RESUME}${pause.guide ? PAUSE_GUIDE : ''}${PAUSE_RESTART}${pause.export ? PAUSE_EXPORT : ''}</div>`,
    ...(options.fightCards ? [GUIDE_CARD, RESULT_CARD] : []),
    '    </div>',
    `    <div class="arena-caption">${options.caption}<span id="fight-hint">СОБЛЮДАЙТЕ ДИСТАНЦИЮ</span></div>`,
    '  </section>',
    ...(options.afterArena ? [options.afterArena] : []),
    GUARD_STATE,
    GAMEPAD_PANEL,
    PLAYER_TECHNIQUE,
    `  <div class="toolbar"><div class="live-state"><span class="live-dot"></span><span id="state-label" role="status" aria-live="polite">${options.liveState}</span></div><div class="toolbar-actions">${options.toolbarLead ?? ''}${TOOLBAR_BASE}</div></div>`,
    WORKER_STATE,
    WORKER_TELL,
    ...(options.beforeTouch ? [options.beforeTouch] : []),
    `${TOUCH_CONTROLS_HEAD}${options.blockHelp ? ' aria-describedby="block-help"' : ''}${TOUCH_CONTROLS_TAIL}`,
    ...(options.afterTouch ? [options.afterTouch] : []),
    ...(options.footer ? [options.footer] : []),
  ];
  return parts.join('\n') + '\n';
}
