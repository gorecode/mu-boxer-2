/**
 * Shared arena, HUD and pause shell of the three fight hosts: the standalone
 * fight page, the practice page and the embedded game fight. Each host passes
 * its own sections; the guide and result cards belong to the fight host.
 */
import { combatData } from './combat-data.ts';
import { i18n } from '../i18n/index.ts';
import { DEFAULT_KEYBOARD_P1, keyboardButtonLabels, keyLabel } from '../game/controls.ts';
import { settings } from '../game/settings-store.ts';
import { FIGHTERS, type FighterRegistry } from './fighters.ts';
import { fighterDisplayName, fighterDisplayNameGenitive } from './presentation.ts';
import type { GuideButton } from './move-guide.ts';
import type { CharacterId } from './types.ts';

export interface FightShellOptions {
  /** Page masthead; the embedded game host has none. */
  masthead?: string;
  /** Host intro content above the shared start button. */
  intro: string;
  /** Arena labels that differ between the fight and practice hosts. */
  arena: { label: string; ariaKey: string; canvasLabel: string; canvasAriaKey?: string };
  /** Round clock markup; the practice host starts its attempt at ten seconds. */
  roundClock: string;
  /** Toolbar actions before the shared sound button. */
  toolbarLead?: string;
  /** Pause actions around the shared restart button; the guide belongs to the fight host. */
  pause?: { guide?: boolean };
  // Host sections are inserted verbatim, so page hosts pass them with the page's two-space indent.
  /** Host section between the arena and the guard status (practice lesson card). */
  afterArena?: string;
  /** Host section between the guard status and the touch controls (training editor). */
  beforeTouch?: string;
  /** Guide and result cards; only the fight host has them. */
  fightCards?: boolean;
  /** Menu escape on the load error card; the game host shows it, page hosts keep it hidden. */
  loadQuit?: boolean;
  /** Optional persistent stage notice in the toolbar (temporary Story opponent label). */
  stageLabel?: string;
  /**
   * Opt-in first-fight controls hint (#1008) in the toolbar's free side: the
   * live walk, hit and block keycaps with the pause-guide route. Only the
   * game host's first Story fight passes it; the page hosts keep their own
   * intro cards and the practice page its lesson card.
   */
  controlsHint?: boolean;
}

const playerStartHp = combatData.fighters.player.hp;
const workerStartHp = combatData.fighters.worker.hp;
const shotAmmoMax = combatData.shot.magazine;
const ammoRow = (seat: string): string =>
  `<span class="shot-ammo" id="${seat}-ammo" role="status" data-max="${shotAmmoMax}" hidden><span class="shot-ammo-label" data-i18n="hud:ammo.label">ПАТРОНЫ</span> <b id="${seat}-ammo-value">${shotAmmoMax}</b></span>`;
const canChargeRow = (seat: string): string =>
  `<span class="can-charge" id="${seat}-can-charge" role="status" data-max="1" hidden><span class="can-charge-label" id="${seat}-can-charge-label" data-i18n="hud:canCharge.label">БАНКА 9</span> <b id="${seat}-can-charge-value">1</b></span>`;
const PLAYER_HUD = `<div class="fighter-hud player-hud"><div class="name-row"><strong data-i18n="hud:names.boxer">БОКСЁР</strong><span id="player-hp">${playerStartHp} / ${playerStartHp}</span>${ammoRow('player')}${canChargeRow('player')}</div><div class="health-track"><div id="player-health" role="progressbar" aria-label="Здоровье Боксёра" aria-valuemin="0" aria-valuemax="${playerStartHp}" aria-valuenow="${playerStartHp}" data-i18n-aria="hud:aria.health.boxer"></div></div><div class="guard-track"><div id="player-guard" role="progressbar" aria-label="Защита Боксёра" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100" data-i18n-aria="hud:aria.guard.boxer"></div></div><div class="guard-meter-label"><span data-i18n="hud:guard.label">ЗАЩИТА</span><span id="player-guard-value">100%</span></div></div>`;
const WORKER_HUD = `<div class="fighter-hud worker-hud"><div class="name-row"><strong data-i18n="hud:names.worker">РАБОЧИЙ</strong><span id="worker-hp">${workerStartHp} / ${workerStartHp}</span>${ammoRow('worker')}${canChargeRow('worker')}</div><div class="health-track"><div id="worker-health" role="progressbar" aria-label="Здоровье Рабочего" aria-valuemin="0" aria-valuemax="${workerStartHp}" aria-valuenow="${workerStartHp}" data-i18n-aria="hud:aria.health.worker"></div></div><div class="guard-track"><div id="worker-guard" role="progressbar" aria-label="Защита Рабочего" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100" data-i18n-aria="hud:aria.guard.worker"></div></div><div class="guard-meter-label"><span data-i18n="hud:guard.label">ЗАЩИТА</span><span id="worker-guard-value">100%</span></div></div>`;
const GUARD_STATE = `  <p id="guard-state" role="status" aria-live="polite" data-state="idle" hidden></p>`;
const PAD_STATUS = `  <p class="pad-status" id="gamepad-state" role="status" aria-live="polite" hidden></p>`;
const PLAYER_TECHNIQUE = `  <p id="player-technique" class="player-technique" aria-live="off" hidden></p>`;
const TOUCH_CONTROLS_HEAD = `  <section class="touch-controls" aria-label="Сенсорное управление" data-i18n-aria="hud:aria.touch"><div class="direction-controls"><button data-input="left" aria-label="Идти влево" data-i18n-aria="hud:touch.left">←</button><button data-input="down" aria-label="Присесть" data-i18n-aria="hud:touch.down">↓</button><button data-input="right" aria-label="Идти вправо" data-i18n-aria="hud:touch.right">→</button><button data-input="up" aria-label="Вверх" data-i18n-aria="hud:touch.up">↑</button></div><div class="attack-controls"><button data-input="dodge" data-i18n="hud:touch.dodge">ОТСКОК</button><button data-input="block"`;
const TOUCH_CONTROLS_TAIL = ` data-i18n="hud:touch.block">БЛОК</button><button data-input="light" data-i18n="hud:touch.light">УДАР</button><button data-input="heavy" data-i18n="hud:touch.heavy">СИЛЬНЫЙ</button></div><div class="technique-controls"><button data-input="leadKick" data-i18n="hud:touch.leadKick">ПЕРЕДНЯЯ НОГА · N</button><button data-input="rearKick" data-i18n="hud:touch.rearKick">ЗАДНЯЯ НОГА · M</button><button data-input="crouchKick" data-fighter="boxer" data-i18n="hud:touch.crouchKick">ПРЯМОЙ ИЗ ПРИСЕДА · ↓ + N</button><button data-input="crouchSweep" data-fighter="boxer" data-i18n="hud:touch.crouchSweep">ПОДСЕЧКА С ОПОРОЙ · ↓ + назад + N</button><button data-input="doublePiston" data-fighter="boxer" data-i18n="hud:touch.doublePiston">ПОРШЕНЬ · ВПЕРЁД ×2 + N</button><button data-input="heelSlide" data-fighter="boxer" data-i18n="hud:touch.heelSlide">ПОДКАТ · НАЗАД → ВПЕРЁД + N</button><button data-input="ram" data-fighter="boxer" data-i18n="hud:touch.ram">ТАРАН · ВПЕРЁД ×2 + J</button><button data-input="counter" data-fighter="boxer" data-i18n="hud:touch.counter">ДВОЙКА · НАЗАД → ВПЕРЁД + J</button><button data-input="long" data-fighter="boxer" data-i18n="hud:touch.long">ДЛИННЫЙ ПРЯМОЙ</button><button data-input="overhand" data-fighter="boxer" data-i18n="hud:touch.overhand">СВЕРХУ</button><button data-input="backfist" data-fighter="boxer" data-i18n="hud:touch.backfist">БЭКФИСТ</button><button data-input="lowHigh" data-fighter="worker" data-i18n="hud:touch.workerLowHigh">ПОДСЕЧКА → СВЕРХУ · ↓ + K</button><button data-input="thrust" data-fighter="worker" data-i18n="hud:touch.workerThrust">ВЫПАД · ВПЕРЁД ×2 + J</button><button data-input="spin" data-fighter="worker" data-i18n="hud:touch.workerSpin">ВЕРТУШКА · ВПЕРЁД ×2 + K</button><button data-input="dirtFlick" data-fighter="worker" data-i18n="hud:touch.workerDirtFlick">ПОДБРОС ЗЕМЛИ · НАЗАД → ВПЕРЁД + J</button><button data-input="shot" data-fighter="officer" data-i18n="hud:touch.officerShot">ВЫСТРЕЛ · НАЗАД → ВПЕРЁД + {{light}}</button><button data-input="shotDown" data-fighter="officer" data-i18n="hud:touch.officerShotDown">ВЫСТРЕЛ ВНИЗ · ВПЕРЁД → НАЗАД + {{light}}</button><button data-input="dogSummon" data-fighter="officer" data-i18n="hud:touch.officerDog">СОБАКА · ↓ + {{heavy}}</button></div></section>`;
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
          <p class="guide-operators" data-i18n="hud:guide.operators">×2 — два нажатия · + — одновременно · → — затем</p>
          <p class="guide-legend" id="guide-legend"></p>
          <button id="guide-back" class="text-button" type="button" data-pad-back data-i18n="hud:guide.back">Назад к паузе</button>
        </div>
      </div>`;
const RESULT_CARD = `      <div id="result-card" class="result-card" hidden><span class="eyebrow" id="result-label">БОЙ ОКОНЧЕН</span><h2 id="result-title"></h2><p id="result-copy"></p><div class="result-stats" id="result-stats"></div><button id="restart" class="primary" data-pad-default data-i18n="hud:actions.again">ЕЩЁ РАЗ</button><button id="fight-continue" class="primary" data-pad-default hidden data-i18n="hud:actions.continue">ПРОДОЛЖИТЬ →</button><a href="./scenes.html#scene=precinct&t=0" id="next-scene" data-i18n="hud:actions.nextScene">Дальше — к участковому ↗</a><button id="fight-quit" class="text-button" data-pad-back hidden data-i18n="hud:actions.toMenu">В МЕНЮ</button></div>`;
const START = `<button id="start" class="primary" data-pad-default data-i18n="hud:load.art" disabled>ЗАГРУЗКА РИСУНКОВ…</button>`;
const LOAD_QUIT = `<button id="load-quit" class="text-button" data-pad-back hidden data-i18n="hud:actions.toMenu">В МЕНЮ</button>`;
const LOAD_STATUS = `<p class="load-note" id="load-status" role="status">Готовим двор и бойцов.</p>`;
const RESUME = `<button id="resume" class="primary" data-pad-default data-i18n="hud:actions.resume">ПРОДОЛЖИТЬ</button>`;
const PAUSE_GUIDE = `<button id="pause-guide" class="text-button" data-i18n="hud:actions.guide">Приёмы</button>`;
const PAUSE_RESTART = `<button id="pause-restart" class="text-button" data-i18n="hud:actions.restartFight">Начать заново</button>`;
/** The stand's way back to the intro card and its lineup selector (#511); the app opts hosts in. It trails the exit so the resume → guide → restart → exit walk stays exactly as #319 pinned it. */
const PAUSE_LINEUP = `<button id="pause-lineup" class="text-button" hidden data-i18n="hud:actions.lineup">Сменить состав</button>`;
/** Story and standalone-page hosts unhide the pause menu exit (#318, #319); the practice page stays without it. */
const PAUSE_QUIT = `<button id="pause-quit" class="text-button" data-pad-back hidden data-i18n="hud:pause.toMenu">В главное меню</button>`;
const TOOLBAR_BASE = `<button id="sound" aria-pressed="false">ЗВУК ВЫКЛ</button><button id="pause" disabled>ПАУЗА <kbd>ESC</kbd></button><button id="fullscreen" data-i18n="hud:toolbar.fullscreen">НА ВЕСЬ ЭКРАН ↗</button><span class="lang-switch"><button id="fight-lang-ru" class="lang-button" lang="ru" aria-pressed="true" aria-label="RU · Русский язык интерфейса" title="Русский язык интерфейса">RU</button><button id="fight-lang-en" class="lang-button" lang="en" aria-pressed="false" aria-label="EN · English interface" title="English interface">EN</button></span>`;
/**
 * Compact first-fight controls hint (#1008): the two walk keys, the light hit
 * and block of the live solo profile, the Escape route to the pause move
 * guide, and a close control. Keycap letters stay bound to `data-hint-key`,
 * so `applyControlsHint` rewrites them from the saved profile; the words and
 * names carry `data-i18n` keys for the DOM translator. The fight app unhides
 * the strip while the fight runs and flips it to the reopen chip after a
 * dismissal.
 */
const CONTROLS_HINT = `<div class="controls-hint" id="controls-hint" role="note" data-i18n-aria="hud:controlsHint.aria" aria-label="Управление в бою" hidden><span class="controls-hint-row"><span class="controls-hint-item"><kbd data-hint-key="left">A</kbd><kbd data-hint-key="right">D</kbd><span data-i18n="hud:controlsHint.move">движение</span></span><span class="controls-hint-item"><kbd data-hint-key="light">J</kbd><span data-i18n="hud:controlsHint.hit">удар</span></span><span class="controls-hint-item"><kbd data-hint-key="block">L</kbd><span data-i18n="hud:controlsHint.block">блок</span></span><span class="controls-hint-item"><kbd>Esc</kbd><span data-i18n="hud:controlsHint.guide">пауза и приёмы</span></span></span><button type="button" id="controls-hint-close" class="controls-hint-close" data-i18n-aria="hud:controlsHint.dismiss" aria-label="Скрыть подсказку">×</button></div><button type="button" id="controls-hint-open" class="controls-hint-open" data-i18n="hud:controlsHint.reopen" hidden>УПРАВЛЕНИЕ</button>`;

/** Difficulty select; only the standalone fight page owns it. */
export const difficultySelect = `<div class="selection"><label for="difficulty" data-i18n="hud:difficulty.label">Сложность</label><select id="difficulty"><option value="street" data-i18n="hud:difficulty.street">Улица</option><option value="warmup" data-i18n="hud:difficulty.warmup">Разминка</option></select></div>`;

/** Shared fight-host parts: the standalone page adds its chrome, the game adds nothing. */
export function fightHost(): Omit<FightShellOptions, 'intro'> {
  return {
    arena: { label: 'Арена боя', ariaKey: 'hud:aria.shell', canvasLabel: 'Бой с Рабочим.' },
    roundClock: `<div class="round-clock"><span id="timer">90</span><small data-i18n="hud:roundNote">ОДИН БОЙ</small></div>`,
    toolbarLead: `<label class="hitbox-option" lang="ru"><input id="training-mode" type="checkbox"> ТРЕНИРОВКА</label><label class="hitbox-option" lang="ru"><input id="hitboxes" type="checkbox"> ХИТБОКСЫ</label>`,
    pause: { guide: true },
    fightCards: true,
    loadQuit: true,
  };
}

/** Builds the shared shell markup for one host; the caller owns the `main.fight-page` wrapper. */
export function fightShell(options: FightShellOptions): string {
  const pause = options.pause ?? {};
  const parts = [
    ...(options.masthead ? [options.masthead] : []),
    `  <section class="arena-shell" aria-label="${options.arena.label}" data-i18n-aria="${options.arena.ariaKey}">`,
    `    <canvas id="arena" width="1600" height="900" tabindex="0" aria-label="${options.arena.canvasLabel}" data-i18n-aria="${options.arena.canvasAriaKey ?? 'hud:aria.arena'}"></canvas>`,
    '    <div class="hud" role="group" aria-label="Состояние боя" data-i18n-aria="hud:aria.hud">',
    `      ${PLAYER_HUD}`,
    `      ${options.roundClock}`,
    `      ${WORKER_HUD}`,
    '    </div>',
    '    <div class="callout-layer" aria-hidden="true"><div id="callout" aria-hidden="true"></div></div>',
    '    <div id="ko-callout" aria-hidden="true" hidden></div>',
    '    <div id="finish-fade" aria-hidden="true"></div>',
    '    <div id="overlay" class="overlay">',
    `      <div class="intro-card" id="intro-card">${options.intro}${START}${options.loadQuit ? LOAD_QUIT : ''}${LOAD_STATUS}</div>`,
    `      <div id="pause-card" class="pause-card" hidden><h2 data-i18n="hud:pause.title">Пауза</h2>${RESUME}${pause.guide ? PAUSE_GUIDE : ''}${PAUSE_RESTART}${PAUSE_QUIT}${PAUSE_LINEUP}</div>`,
    ...(options.fightCards ? [GUIDE_CARD, RESULT_CARD] : []),
    '    </div>',
    '    <div class="arena-caption"><span id="fight-hint"></span></div>',
    '  </section>',
    ...(options.afterArena ? [options.afterArena] : []),
    GUARD_STATE,
    PAD_STATUS,
    PLAYER_TECHNIQUE,
    `  <div class="toolbar"><span id="state-label" class="toolbar-notice" role="status" aria-live="polite" hidden></span>${options.stageLabel ?? ''}${options.controlsHint ? CONTROLS_HINT : ''}<div class="toolbar-actions">${options.toolbarLead ?? ''}${TOOLBAR_BASE}</div></div>`,
    ...(options.beforeTouch ? [options.beforeTouch] : []),
    `${TOUCH_CONTROLS_HEAD}${TOUCH_CONTROLS_TAIL}`,
  ];
  return parts.join('\n') + '\n';
}

/**
 * Points the two HUD seats at the characters actually sitting in them: the name
 * row and the accessible health/guard labels follow the seat, not the original
 * story pair. Name keys resolve through the descriptor registry, so any
 * registered fighter labels itself without a new branch. The `data-i18n` keys
 * are rewritten too, so a later locale change re-applies the same seat
 * characters. Optional seat marks qualify the bar labels when both seats sit
 * the same fighter and the character name alone cannot tell the two bars apart.
 */
export function applyHudFighters(root: ParentNode, left: CharacterId, right: CharacterId, seats?: { left: string; right: string }, source: FighterRegistry = FIGHTERS): void {
  const keyOf = (character: CharacterId): string => source.descriptor(character).name.key;
  const paint = (seat: 'player' | 'worker', character: CharacterId, mark?: string): void => {
    const nameKey = keyOf(character);
    const name = root.querySelector(`.${seat}-hud strong`);
    if (name) {
      const key = `hud:names.${nameKey}`;
      name.setAttribute('data-i18n', key);
      name.textContent = i18n.t(key);
    }
    for (const track of ['health', 'guard'] as const) {
      const bar = root.querySelector(`#${seat}-${track}`);
      if (!bar) continue;
      const key = mark ? `hud:aria.${track}Seat.${nameKey}` : `hud:aria.${track}.${nameKey}`;
      bar.setAttribute('data-i18n-aria', key);
      if (mark) {
        bar.setAttribute('data-i18n-params', JSON.stringify({ seat: mark }));
        bar.setAttribute('aria-label', i18n.t(key, { seat: mark }));
      } else {
        bar.removeAttribute('data-i18n-params');
        bar.setAttribute('aria-label', i18n.t(key));
      }
    }
  };
  paint('player', left, seats?.left);
  paint('worker', right, seats?.right);
}

/**
 * Names the arena canvas after the fight actually running on it (#417): both
 * fighters resolve through the descriptor registry and one localized matchup
 * template, so any registered pair labels itself — an identical pair takes the
 * seat marks. The template key and the interpolation params stay on the
 * element, so a later locale change re-applies the same lineup through the DOM
 * translator.
 */
export function applyArenaCanvasName(root: ParentNode, left: CharacterId, right: CharacterId, seats?: { left: string; right: string }, source: FighterRegistry = FIGHTERS): void {
  const canvas = root.querySelector('#arena');
  if (!canvas) return;
  const params = {
    p1: seats?.left
      ? i18n.t('game:versus.sameMark', { seat: seats.left, name: fighterDisplayName(left, source) })
      : fighterDisplayName(left, source),
    p2: fighterDisplayNameGenitive(right, source),
  };
  canvas.setAttribute('data-i18n-aria', 'hud:aria.arenaMatchup');
  canvas.setAttribute('data-i18n-params', JSON.stringify(params));
  canvas.setAttribute('aria-label', i18n.t('hud:aria.arenaMatchup', params));
}

/** Semantic buttons both fighters answer; the panel of each fighter keeps them. */
const SHARED_TOUCH_INPUTS = ['left', 'right', 'down', 'block', 'light', 'heavy', 'leadKick', 'rearKick'];
/** Jump, dodge and the direct macros exist only in the Boxer's arsenal. */
const BOXER_TOUCH_INPUTS = [...SHARED_TOUCH_INPUTS, 'up', 'dodge',
  'crouchKick', 'crouchSweep', 'doublePiston', 'heelSlide', 'ram', 'counter', 'long', 'overhand', 'backfist'];
/** The Worker panel: the same semantic core plus its own recipe macros (#303) and the shared dash (#441). */
const WORKER_TOUCH_INPUTS = [...SHARED_TOUCH_INPUTS, 'dodge', 'lowHigh', 'thrust', 'spin', 'dirtFlick'];
/** The Officer panel (#521, #569, #599, #522, #654, #655, #651, #680, #681, #678, #679, #674, #734): ground walking with the up direction the standing baton launcher holds, the crouch and guard stances, the light punches, the heavy baton with its return link and the forward-forward closing lunge, the declared Lead Kick button of the kick routes, the declared Rear Kick button of the standing rear kick, both shots and the direct shepherd call button. */
const OFFICER_TOUCH_INPUTS = ['left', 'right', 'down', 'up', 'block', 'light', 'heavy', 'leadKick', 'rearKick', 'shot', 'shotDown', 'dogSummon'];

/** Touch inputs of the panel that follows one controlled fighter (#303): the panel follows the seated fighter's declared control path, and an idle-only fighter answers the shared core alone. A WIP fighter whose only attack rides the shared crouch + Lead Kick buttons (#842) keeps that shared core too. */
export function fighterTouchInputs(character: CharacterId, source: FighterRegistry = FIGHTERS): readonly string[] {
  const fighter = source.descriptor(character);
  if (fighter.grants.includes('shot') && fighter.grants.every(grant => grant === 'walk' || grant === 'crouch' || grant === 'block' || grant === 'shot' || grant === 'shotDown' || grant === 'folder' || grant === 'dogSummon' || grant === 'baton' || grant === 'batonReturn' || grant === 'batonUpper' || grant === 'batonUpperStand' || grant === 'batonLunge' || grant === 'lightLeft' || grant === 'lightRight' || grant === 'officerCrouchKick' || grant === 'officerSweep' || grant === 'officerRearKick' || grant === 'officerLeadKick' || grant === 'officerCrouchPunch')) {
    return OFFICER_TOUCH_INPUTS;
  }
  if (fighter.grants.every(grant => grant === 'walk' || grant === 'crouch' || grant === 'block' || grant === 'animatorLightLeft' || grant === 'animatorLightRight' || grant === 'animatorCrouchKick' || grant === 'animatorHighKick' || grant === 'animatorAirWheel' || grant === 'animatorClawPounce' || grant === 'animatorBrickPocket' || grant === 'animatorStandingBite' || grant === 'animatorCrouchingBite' || grant === 'animatorEdgeReturn' || grant === 'animatorHopDart' || grant === 'animatorHopRise')) return [...SHARED_TOUCH_INPUTS, 'up'];
  return fighter.control === 'worker' ? WORKER_TOUCH_INPUTS : BOXER_TOUCH_INPUTS;
}

/**
 * Touch label keys of every guide button per fighter (#463): the arena panel
 * and the pause move guide print the same words from these same keys, so a
 * panel wording change cannot leave the guide behind. Registered ids index it;
 * a fighter without a row falls back to the shared Boxer core.
 */
export const TOUCH_BUTTON_KEYS = {
  boxer: {
    light: 'hud:touch.light', heavy: 'hud:touch.heavy', block: 'hud:touch.block', dodge: 'hud:touch.dodge',
    leadKick: 'hud:touch.leadKick', rearKick: 'hud:touch.rearKick',
  },
  worker: {
    light: 'hud:touch.light', heavy: 'hud:touch.heavy', block: 'hud:touch.block', dodge: 'hud:touch.dodge',
    leadKick: 'hud:touch.workerSweep', rearKick: 'hud:touch.workerOverhead',
  },
  officer: {
    light: 'hud:touch.light', heavy: 'hud:touch.heavy', block: 'hud:touch.block', dodge: 'hud:touch.dodge',
    leadKick: 'hud:touch.leadKick', rearKick: 'hud:touch.rearKick',
  },
  animator: {
    light: 'hud:touch.light', heavy: 'hud:touch.heavy', block: 'hud:touch.block', dodge: 'hud:touch.dodge',
    leadKick: 'hud:touch.leadKick', rearKick: 'hud:touch.rearKick',
  },
  slider: {
    light: 'hud:touch.light', heavy: 'hud:touch.heavy', block: 'hud:touch.block', dodge: 'hud:touch.dodge',
    leadKick: 'hud:touch.leadKick', rearKick: 'hud:touch.rearKick',
  },
} as const satisfies Record<CharacterId, Record<GuideButton, string>>;

/** The label-key row of one fighter; the shared core answers for an id without its own row. */
export function touchButtonKeys(character: CharacterId): typeof TOUCH_BUTTON_KEYS[keyof typeof TOUCH_BUTTON_KEYS] {
  return TOUCH_BUTTON_KEYS[character as keyof typeof TOUCH_BUTTON_KEYS] ?? TOUCH_BUTTON_KEYS.boxer;
}

/** Keycaps of the solo keyboard seat: the primary code of every guide button, read fresh. */
const touchKeycaps = (): Record<string, unknown> => keyboardButtonLabels(settings().controls.keyboard.p1);

/**
 * Binds the keycap hints visible on the touch technique buttons to the live
 * keyboard profile (#305): the label keys carry `{{action}}` placeholders,
 * resolved here from the same shared keycap resolver as the guide (#297).
 * The params stay on the element, so a later locale switch re-applies them
 * through the DOM translator without a fresh bind.
 */
export function applyTouchKeyHints(root: ParentNode): void {
  const keycaps = touchKeycaps();
  // The keys select the buttons, not their container: the standalone fight page
  // re-homes part of the panel into its own details (#305).
  for (const button of root.querySelectorAll<HTMLElement>('button[data-i18n^="hud:touch."]')) {
    button.dataset.i18nParams = JSON.stringify(keycaps);
    button.textContent = i18n.t(button.dataset.i18n!, keycaps);
  }
}

/**
 * Binds the first-fight hint keycaps (#1008) to the live solo keyboard
 * profile: the primary code of each hinted semantic action, read fresh like
 * the touch keycaps (#305), so a remap made from the pause settings rewrites
 * the visible letters at once. Escape stays literal — a reserved system key
 * never remaps.
 */
export function applyControlsHint(root: ParentNode): void {
  const profile = settings().controls.keyboard.p1;
  const label = (action: 'left' | 'right' | 'light' | 'block'): string =>
    keyLabel(profile[action][0] ?? DEFAULT_KEYBOARD_P1[action][0]!);
  for (const kbd of root.querySelectorAll<HTMLElement>('[data-hint-key]')) {
    const action = kbd.dataset.hintKey;
    if (action === 'left' || action === 'right' || action === 'light' || action === 'block') kbd.textContent = label(action);
  }
}

/**
 * Relabels the shared leg buttons for the fighter the free-practice seat drives
 * (#303), the same rewrite the HUD seats use: the `data-i18n` key changes too,
 * so a later locale change re-applies the same fighter's technique names. The
 * keycap part follows the live profile (#305) exactly like `applyTouchKeyHints`.
 */
export function applyTouchFighter(root: ParentNode, character: CharacterId): void {
  const keys = touchButtonKeys(character);
  const paint = (input: string, key: string): void => {
    const button = root.querySelector(`[data-input="${input}"]`);
    if (!button) return;
    button.setAttribute('data-i18n', key);
    button.textContent = i18n.t(key, touchKeycaps());
  };
  paint('leadKick', keys.leadKick);
  paint('rearKick', keys.rearKick);
}
