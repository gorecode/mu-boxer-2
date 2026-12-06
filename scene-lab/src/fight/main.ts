import './style.css';
import { createFightApp } from './app.ts';
import { mountTraining, trainingPanelMarkup } from './training.ts';
import { difficultySelect, fightHost, fightShell } from './shell.ts';
import { settings, updateSettings } from '../game/settings-store.ts';
import { homeHref, practiceEntryHref } from '../game/navigation.ts';

// Page chrome belongs to the standalone fight host; the game fight renders the
// same shell without it.
const masthead = `  <header class="masthead" lang="ru"><a href="${homeHref}" class="wordmark">МЕСТЬ БОКСЁРА <span>II</span></a><span class="chapter">ГЛАВА 01 <i></i> А ВОТ ЖЕ ЛЕНТА</span><a href="./animations.html" class="prototype">АНИМАЦИИ ↗</a><a href="${practiceEntryHref('fight')}" class="prototype" data-i18n="common:nav.practice">ПРАКТИКА ↗</a></header>`;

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
  for (const node of [take('.masthead'), arenaSlot, take('#guard-state'), take('#player-technique'), take('#gamepad-state'), take('.toolbar')]) {
    if (node) screen.append(node);
  }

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
  intro: difficultySelect,
  beforeTouch: trainingPanelMarkup(),
  // The pause card keeps its own way home (#319): the masthead with the wordmark
  // is hidden on short landscape screens and inside fullscreen.
  pause: { guide: true, menuExitHref: homeHref },
});
layoutStandalone(page);
// The intro screen carries the same explicit exit: before the fight and on a
// failed art load the only other way home is the masthead, which short
// landscape screens and fullscreen never show (#319).
page.querySelector<HTMLButtonElement>('#load-quit')?.removeAttribute('hidden');

// Opt-in reduced arena raster for browser tests that measure logic or input: only ?renderScale=0.25 is
// supported and nothing is persisted, so an ordinary URL and every unmarked test keep the full backing store.
const renderScale = Number(new URLSearchParams(location.search).get('renderScale'));
const saved = settings();
createFightApp({
  page: true,
  // This page owns the DEV training panel; the game host never mounts it.
  training: mountTraining,
  renderScale: Number.isFinite(renderScale) ? renderScale : undefined,
  difficulty: saved.difficulty,
  soundEnabled: saved.soundEnabled,
  showHitboxes: saved.dev.showHitboxes,
  cameraEnabled: saved.dev.combatCameraEnabled,
  onSoundChange: enabled => updateSettings({ soundEnabled: enabled }),
  onHitboxesChange: enabled => updateSettings({ dev: { showHitboxes: enabled } }),
  onDifficultyChange: value => updateSettings({ difficulty: value }),
  // The page owns both card exits (#319): the pause link and the intro button
  // navigate to the game menu directly, without browser history.
  onQuit: () => { window.location.assign(homeHref); },
});
