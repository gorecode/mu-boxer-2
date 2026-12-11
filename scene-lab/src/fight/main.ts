import './style.css';
import { createFightApp } from './app.ts';
import { mountTraining, trainingPanelMarkup } from './training.ts';
import { difficultySelect, fightHost, fightShell, applyTouchFighter, fighterTouchInputs } from './shell.ts';
import { FIGHTERS } from './fighters.ts';
import { fighterName } from './presentation.ts';
import type { CharacterId } from './types.ts';
import { settings, updateSettings } from '../game/settings-store.ts';
import { homeHref, practiceEntryHref } from '../game/navigation.ts';
import { onLocaleChange } from '../i18n/index.ts';

// Page chrome belongs to the standalone fight host; the game fight renders the
// same shell without it.
const masthead = `  <header class="masthead" lang="ru"><a href="${homeHref}" class="wordmark">МЕСТЬ БОКСЁРА <span>II</span></a><span class="chapter">ГЛАВА 01 <i></i> А ВОТ ЖЕ ЛЕНТА</span><a href="./animations.html" class="prototype">АНИМАЦИИ ↗</a><a href="${practiceEntryHref('fight')}" class="prototype" data-i18n="common:nav.practice">ПРАКТИКА ↗</a></header>`;

/**
 * The stand's roster-derived lineup selector (#511): every registered fighter
 * is pickable in either seat, the shipped matchup stays the initial default,
 * and the names resolve through the same descriptor keys the HUD uses.
 */
function lineupSelect(): string {
  const options = (selected: CharacterId): string => FIGHTERS.ids
    .map(id => `<option value="${id}"${id === selected ? ' selected' : ''}>${fighterName(id)}</option>`)
    .join('');
  return `  <div class="selection lineup-selection"><span data-i18n="hud:lineup.label">Состав боя</span><span class="seat-pick"><label for="lineup-p1" data-i18n="hud:lineup.p1">Боец 1</label><select id="lineup-p1">${options('boxer')}</select></span><span class="seat-pick"><label for="lineup-p2" data-i18n="hud:lineup.p2">Соперник</label><select id="lineup-p2">${options('worker')}</select></span></div>`;
}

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
  intro: `${difficultySelect}\n${lineupSelect()}`,
  beforeTouch: trainingPanelMarkup(),
});
layoutStandalone(page);
// The page reveals the shared pause exit (#319) and its intro twin: the
// masthead with the wordmark is hidden on short landscape screens and inside
// fullscreen, so the cards keep their own way home.
page.querySelector<HTMLButtonElement>('#load-quit')?.removeAttribute('hidden');
page.querySelector<HTMLButtonElement>('#pause-quit')?.removeAttribute('hidden');

// Opt-in reduced arena raster for browser tests that measure logic or input: only ?renderScale=0.25 is
// supported and nothing is persisted, so an ordinary URL and every unmarked test keep the full backing store.
const renderScale = Number(new URLSearchParams(location.search).get('renderScale'));
const saved = settings();

/**
 * The touch panel follows seat p1's occupant (#303, #511): the leg buttons
 * take the fighter's labels and every control the fighter does not own leaves
 * the panel instead of firing into the void.
 */
function syncTouchPanel(lineup: { p1: CharacterId; p2: CharacterId }): void {
  if (!page) return;
  applyTouchFighter(page, lineup.p1);
  // The layout default hides the worker macros in CSS; the seated fighter's own
  // family keys the override, and the per-button sync stays authoritative.
  page.dataset.touchFighter = FIGHTERS.descriptor(lineup.p1).control;
  const needed = new Set(fighterTouchInputs(lineup.p1));
  for (const button of page.querySelectorAll<HTMLButtonElement>('button[data-input]')) {
    button.hidden = !needed.has(button.dataset.input ?? '');
  }
}

const app = createFightApp({
  page: true,
  // This page owns the DEV training panel; the game host never mounts it.
  training: mountTraining,
  // The page owns the roster selector; the pause card gains the way back to it.
  lineupSelect: true,
  renderScale: Number.isFinite(renderScale) ? renderScale : undefined,
  difficulty: saved.difficulty,
  soundEnabled: saved.soundEnabled,
  showHitboxes: saved.dev.showHitboxes,
  cameraEnabled: saved.dev.combatCameraEnabled,
  onSoundChange: enabled => updateSettings({ soundEnabled: enabled }),
  onHitboxesChange: enabled => updateSettings({ dev: { showHitboxes: enabled } }),
  onDifficultyChange: value => updateSettings({ difficulty: value }),
  onLineupChange: lineup => {
    // The intro selector follows every lineup boundary (#511, #516): a moment
    // import may re-seat the session outside the page's own picker.
    if (p1Select) p1Select.value = lineup.p1;
    if (p2Select) p2Select.value = lineup.p2;
    syncTouchPanel(lineup);
  },
  // The page owns both card exits (#319): the pause link and the intro button
  // navigate to the game menu directly, without browser history.
  onQuit: () => { window.location.assign(homeHref); },
});

// The selector launches any registered pair through the shared app boundary;
// a change re-stages the intro session and the page chrome together.
const p1Select = page.querySelector<HTMLSelectElement>('#lineup-p1');
const p2Select = page.querySelector<HTMLSelectElement>('#lineup-p2');
const chosenLineup = (): { p1: CharacterId; p2: CharacterId } => ({ p1: p1Select?.value ?? 'boxer', p2: p2Select?.value ?? 'worker' });
for (const select of [p1Select, p2Select]) {
  select?.addEventListener('change', () => app.setLineup(chosenLineup()));
}
// Language flips re-resolve both selectors' labels through the presentation
// API (#542); the chosen fighter ids and the stand state stay untouched.
function syncLineupOptionLabels(): void {
  for (const select of [p1Select, p2Select]) {
    for (const option of select?.options ?? []) option.textContent = fighterName(option.value as CharacterId);
  }
}
onLocaleChange(syncLineupOptionLabels);
syncTouchPanel(chosenLineup());
