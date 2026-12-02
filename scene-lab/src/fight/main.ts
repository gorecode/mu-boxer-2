import './style.css';
import { createFightApp } from './app.ts';
import { mountTraining, trainingPanelMarkup } from './training.ts';
import { difficultySelect, fightHost, fightIntro, fightShell } from './shell.ts';
import { settings, updateSettings } from '../game/settings-store.ts';
import { homeHref, practiceEntryHref } from '../game/navigation.ts';

// Page chrome and instructions belong to the standalone fight host; the game
// fight renders the same shell without them.
const masthead = `  <header class="masthead" lang="ru"><a href="${homeHref}" class="wordmark">МЕСТЬ БОКСЁРА <span>II</span></a><span class="chapter">ГЛАВА 01 <i></i> А ВОТ ЖЕ ЛЕНТА</span><a href="./animations.html" class="prototype">АНИМАЦИИ ↗</a><a href="${practiceEntryHref('fight')}" class="prototype" data-i18n="common:nav.practice">ПРАКТИКА ↗</a></header>`;
const instructions = `  <section class="instructions" aria-label="Как играть" data-i18n-aria="hud:aria.instructions"><div class="control-group"><span class="control-title" data-i18n="hud:instructions.titleMove">ДВИЖЕНИЕ</span><p data-i18n-html="hud:instructions.moveHtml"><kbd>A</kbd><kbd>D</kbd> шаг <span class="divider">/</span> <kbd>W</kbd> вверх <span class="divider">/</span> <kbd>S</kbd> присесть</p><small data-i18n="hud:instructions.moveNote">Стрелки тоже работают · Пробел — прыжок</small></div><div class="control-group"><span class="control-title" data-i18n="hud:instructions.titleMoves">АРГУМЕНТЫ</span><p data-i18n-html="hud:instructions.movesHtml"><kbd>J</kbd> быстрый <span class="divider">/</span> <kbd>K</kbd> сильный <span class="divider">/</span> <kbd>L</kbd> блок <span class="divider">/</span> <kbd>U</kbd> отскок</p><small data-i18n-html="hud:instructions.movesNoteHtml">N — прямой передней ногой · M — прямой задней ногой<br>↓ + N — прямой из приседа · ↓ + назад + N — подсечка с опорой. Оба блокируются снизу.<br>Вперёд, вперёд + N — двойной поршень: передняя → задняя, второй удар сильнее отбрасывает.<br>Назад, вперёд + N — подкат пяткой: низкий удар со скольжением и подсечкой; блокируется снизу.<br>Обычные удары ногами — в корпус с земли. Задний достаёт дальше и сильнее отталкивает; передний быстрее восстанавливается.<br>↑ + J — апперкот с подскоком · ↓ + J — по ногам<br>↓ + K — апперкот из присяда · ↑ + K — размашистый сверху<br>Нажимай заново для каждого удара. Серию можно набрать заранее; блок и промах её прерывают.<br>Серии: J → J → K · J → K → апперкот<br>Вперёд, вперёд + K — длинный прямой · Назад + K — бэкфист<br>Вперёд, вперёд + J — таранный: два удара, второй сбивает с ног.<br>Назад, вперёд + J — подшаг и двойка: прямой → боковой, противник остаётся стоять.<br>Сверху — против низкого блока. Бэкфист — удар наотмашь и отбрасывание.<br>Новые приёмы выполняются с земли. Направления считаются относительно противника. Два направления — за 280 мс; затем J, K или N в течение 250 мс.</small></div><div class="tactics"><span class="control-title" data-i18n="hud:instructions.titleBlock">КАК РАБОТАЕТ БЛОК</span><p id="block-help" data-i18n-html="hud:instructions.blockHelpHtml">Удерживай L или кнопку «БЛОК».<br>Стоя — от тычка, выпада, вертушки и удара сверху.<br>S + L или ↓ + «БЛОК» — от подсечки.<br>Во время удара, прыжка и оглушения блок недоступен.<br>Блок тратит защиту, а не здоровье. Отпусти его для восстановления.<br>При нуле защита ломается — появляется окно для удара.</p></div></section>`;
const footer = `  <footer lang="ru"><span>СЕГОДНЯ СВОЙ ТУРНИР Я ВЫИГРАЮ.</span><span>РИСОВАННЫЙ БОЙ / 01</span></footer>`;

/**
 * The standalone page keeps the arena, the HUD, pause and primary input on one
 * screen. Reference, macro and DEV/editor sections follow as a scrollable
 * document; the shared shell markup itself stays the same.
 */
function layoutStandalone(page: HTMLElement): void {
  const take = (selector: string): HTMLElement | null => page.querySelector<HTMLElement>(selector);
  const screen = document.createElement('div');
  screen.className = 'fight-screen';
  const extras = document.createElement('div');
  extras.className = 'fight-extras';
  const arenaSlot = document.createElement('div');
  arenaSlot.className = 'arena-slot';
  const arena = take('.arena-shell');
  if (arena) arenaSlot.append(arena);
  for (const node of [take('.masthead'), arenaSlot, take('#guard-state'), take('#player-technique'), take('.toolbar')]) {
    if (node) screen.append(node);
  }
  const quickKeys = document.createElement('p');
  quickKeys.className = 'quick-keys';
  quickKeys.dataset.i18n = 'hud:controls.quick';
  screen.append(quickKeys);

  const touch = take('.touch-controls');
  const techniqueRow = touch?.querySelector<HTMLElement>('.technique-controls') ?? null;
  const moves = techniqueRow ? [...techniqueRow.querySelectorAll<HTMLButtonElement>('button')] : [];
  const moreMoves = document.createElement('details');
  moreMoves.className = 'extra-moves';
  if (touch && techniqueRow && moves.length > 2) {
    const legs = document.createElement('div');
    legs.className = 'leg-controls';
    legs.append(...moves.slice(0, 2));
    const summary = document.createElement('summary');
    summary.dataset.i18n = 'hud:touch.moreMoves';
    summary.textContent = 'ЕЩЁ ПРИЁМЫ';
    const moreRow = document.createElement('div');
    moreRow.className = 'technique-controls extra-technique-controls';
    moreRow.append(...moves.slice(2));
    moreMoves.append(summary, moreRow);
    touch.append(legs);
    techniqueRow.remove();
  }
  if (touch) screen.append(touch);

  const devOptions = document.createElement('div');
  devOptions.className = 'dev-options';
  for (const label of screen.querySelectorAll<HTMLElement>('.toolbar .hitbox-option')) devOptions.append(label);

  const ordered = [
    moreMoves,
    devOptions,
    take('#training-panel'),
    take('.gamepad-panel'),
    take('#worker-state'),
    take('#worker-tell'),
    take('.instructions'),
    take('footer'),
  ];
  for (const node of ordered) if (node) extras.append(node);
  for (const node of [...page.children]) if (node !== screen) extras.append(node);
  page.append(screen, extras);
}

const page = document.getElementById('fight-page');
if (!page) throw new Error('Missing fight page');
page.classList.add('fight-standalone');
page.innerHTML = fightShell({
  ...fightHost(),
  masthead,
  intro: fightIntro + difficultySelect,
  beforeTouch: trainingPanelMarkup(),
  afterTouch: instructions,
  footer,
});
layoutStandalone(page);

// Opt-in reduced arena raster for browser tests that measure logic or input: only ?renderScale=0.25 is
// supported and nothing is persisted, so an ordinary URL and every unmarked test keep the full backing store.
const renderScale = Number(new URLSearchParams(location.search).get('renderScale'));
const saved = settings();
createFightApp({
  page: true,
  // This page owns the DEV training panel; the game host never mounts it.
  training: mountTraining,
  renderScale: Number.isFinite(renderScale) ? renderScale : undefined,
  soundEnabled: saved.soundEnabled,
  showHitboxes: saved.dev.showHitboxes,
  cameraEnabled: saved.dev.combatCameraEnabled,
  onSoundChange: enabled => updateSettings({ soundEnabled: enabled }),
  onHitboxesChange: enabled => updateSettings({ dev: { showHitboxes: enabled } }),
});
