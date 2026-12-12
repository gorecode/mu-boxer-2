import './style.css';
import { fighterGeometry } from '../fight/geometry.ts';
import { fighterControlFamily } from '../fight/fighters.ts';
import { seatSlot } from '../fight/state.ts';
import { endingTiming } from '../fight/model.ts';
import { FightAudio, FightRenderer, loadAssets, type Assets } from '../fight/render.ts';
import { buildScene, resolveScene, STEP } from './scenarios.ts';
import { PreviewPlayer } from './player.ts';
import { createPreviewJob, PreviewScheduler, type PreviewJob } from './preview-scheduler.ts';
import { scenePreviewBounds } from './preview-frame.ts';
import { fitPreviewCrop, type GuideCrop } from '../fight/guide-frame.ts';
import { characterById, outcomeLabels, outcomeNote, supportsOutcome, viewerCharacters, type OutcomeId } from './catalog.ts';
import { referenceEntries, referenceTarget, type ReferenceEntry } from './reference.ts';
import { parseView, serializeView, speeds, zooms, type ViewState } from './url.ts';
import { installEscapeReturnPanel } from '../return-panel.ts';
import type { CharacterId } from '../fight/types.ts';

const W = 1600, H = 900, FLOOR = 820;
/* Превью рисует только свою область кадра, а не всю арену 1600×900. */
const MINI_W = 480, MINI_H = 270;
const required = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = required<HTMLCanvasElement>('viewer-canvas');
const screen = canvas.getContext('2d') as CanvasRenderingContext2D;
const status = required<HTMLOutputElement>('viewer-status');
const loadNote = required<HTMLParagraphElement>('viewer-load');
const note = required<HTMLParagraphElement>('viewer-note');
const range = required<HTMLInputElement>('viewer-range');
const marksEl = required<HTMLDivElement>('viewer-marks');
const playButton = required<HTMLButtonElement>('viewer-play');
const sideButton = required<HTMLButtonElement>('viewer-side');
const soundButton = required<HTMLButtonElement>('viewer-sound');
const charSelect = required<HTMLSelectElement>('viewer-char');
const sceneSelect = required<HTMLSelectElement>('viewer-scene');
const outcomeSelect = required<HTMLSelectElement>('viewer-outcome');
const outcomeBox = required<HTMLElement>('viewer-outcome-box');
const zoomSelect = required<HTMLSelectElement>('viewer-zoom');
const speedSelect = required<HTMLSelectElement>('viewer-speed');
const loopBox = required<HTMLInputElement>('viewer-loop');
const boxesBox = required<HTMLInputElement>('viewer-boxes');
const anchorBox = required<HTMLInputElement>('viewer-anchor');
const callout = required<HTMLDivElement>('viewer-callout');
const fitButton = required<HTMLButtonElement>('viewer-fit');
const settingsDetails = required<HTMLDetailsElement>('viewer-settings');
const referenceDetails = required<HTMLDetailsElement>('viewer-reference');
const fade = required<HTMLDivElement>('viewer-fade');
const errorCard = required<HTMLDivElement>('viewer-error');
const errorText = required<HTMLParagraphElement>('viewer-error-text');
const retryButton = required<HTMLButtonElement>('viewer-retry');
const movesGrid = required<HTMLDivElement>('viewer-references');
const selectionNote = required<HTMLParagraphElement>('viewer-selection');
const prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const audio = new FightAudio();
const off = document.createElement('canvas');
off.width = W; off.height = H;
let renderer: FightRenderer | undefined;
let needsDraw = true;
let mainVisible = true;
let previewObserver: IntersectionObserver | undefined;
let previews: PreviewScheduler | undefined;
let mainDraws = 0;
let previewPaints = 0;

const view: ViewState = parseView(new URLSearchParams(location.search));
const player = new PreviewPlayer(resolveScene(view.char, view.sceneId, view.outcome));
view.t = Math.min(view.t, player.totalSteps * STEP);
player.seek(Math.round(view.t / STEP));
view.t = player.currentStep * STEP;
if (view.t > 0) player.pause();
player.setSpeed(view.speed);
player.onEvents = fight => {
  if (!renderer) return;
  renderer.events(fight.events, fight);
  for (const event of fight.events) audio.event(event);
};
// A seek, a loop boundary or a scene load rebuilds a clean frame: no effect of the
// previous segment may bleed into it.
player.onReset = () => { renderer?.clear(); };

for (const character of viewerCharacters()) {
  const option = document.createElement('option');
  option.value = character.id; option.textContent = character.label;
  charSelect.append(option);
}
function fillScenes(): void {
  const character = characterById(view.char);
  for (const group of ['Удары', 'Состояния'] as const) {
    const scenes = character.scenes.filter(scene => scene.group === group);
    if (!scenes.length) continue;
    const optgroup = document.createElement('optgroup');
    optgroup.label = group;
    for (const scene of scenes) {
      const option = document.createElement('option');
      option.value = scene.id; option.textContent = scene.label;
      optgroup.append(option);
    }
    sceneSelect.append(optgroup);
  }
}
function fillOutcomes(): void {
  const meta = characterById(view.char).scenes.find(scene => scene.id === view.sceneId)!;
  outcomeSelect.replaceChildren(...meta.outcomes.map(outcome => {
    const option = document.createElement('option');
    option.value = outcome; option.textContent = outcomeLabels[outcome];
    return option;
  }));
  // A state scene has no outcome controls: keep the last valid choice so an
  // attack selected afterwards still demonstrates it (#553).
  if (!meta.outcomes.length) return;
  view.outcome = meta.outcomes.includes(view.outcome) ? view.outcome : meta.outcomes[0]!;
  outcomeSelect.value = view.outcome;
}
fillScenes();
fillOutcomes();

let anchorX = W / 2, anchorY = FLOOR - 295;

function worldToScreen(x: number, y: number): [number, number] {
  if (view.zoom === 1) return [view.side === 1 ? x : W - x, y];
  return [W / 2 + (x - anchorX) * view.zoom * view.side, H * .51 + (y - anchorY) * view.zoom];
}

function drawScene(): void {
  if (!renderer) { screen.clearRect(0, 0, W, H); return; }
  renderer.draw(player.state, false);
  const actor = player.state[player.actorSlot];
  anchorX = actor.x; anchorY = FLOOR - actor.y - 295;
  mainDraws++;
  canvas.dataset.mainDraws = String(mainDraws);
  screen.clearRect(0, 0, W, H);
  screen.save();
  if (view.zoom === 1) {
    if (view.side === -1) { screen.translate(W, 0); screen.scale(-1, 1); }
    screen.drawImage(off, 0, 0);
  } else {
    screen.translate(W / 2, H * .51);
    screen.scale(view.zoom * view.side, view.zoom);
    screen.translate(-anchorX, -anchorY);
    screen.drawImage(off, 0, 0);
  }
  screen.restore();
  if (anchorBox.checked) drawAnchor(actor.x, FLOOR - actor.y);
  if (boxesBox.checked) drawBoxes();
}

/** Немедленная перерисовка после действия пользователя; неизменное состояние цикл не рисует. */
function renderNow(): void {
  drawScene();
  updateReadouts();
  needsDraw = false;
  lastStep = player.currentStep;
}

function drawAnchor(x: number, y: number): void {
  const [sx, sy] = worldToScreen(x, y), size = 10 * Math.min(3, view.zoom);
  screen.save();
  screen.strokeStyle = '#9df1ff'; screen.fillStyle = '#52b7dc55'; screen.lineWidth = 2;
  screen.beginPath(); screen.arc(sx, sy, size, 0, Math.PI * 2); screen.fill(); screen.stroke();
  screen.beginPath();
  screen.moveTo(sx - size * 1.8, sy); screen.lineTo(sx + size * 1.8, sy);
  screen.moveTo(sx, sy - size * 1.8); screen.lineTo(sx, sy + size * 1.8);
  screen.stroke();
  const [fx1, fy] = worldToScreen(120, FLOOR), [fx2] = worldToScreen(W - 120, FLOOR);
  screen.strokeStyle = '#d39072'; screen.setLineDash([14, 10]);
  screen.beginPath(); screen.moveTo(fx1, fy); screen.lineTo(fx2, fy); screen.stroke();
  screen.restore();
}

function drawBoxes(): void {
  screen.save();
  screen.lineWidth = 2 / Math.min(3, view.zoom) * 1.5;
  const fight = player.state;
  for (const seat of ['p2', 'p1'] as const) {
    const character = fight.match[seat];
    const geometry = fighterGeometry(fight[seatSlot[seat]], fighterControlFamily(character) === 'worker', undefined, character);
    for (const kind of ['hurt', 'hit'] as const) {
      screen.strokeStyle = kind === 'hit' ? '#ff4264' : '#42e8ef';
      screen.fillStyle = kind === 'hit' ? '#ff426433' : '#42e8ef18';
      for (const box of geometry[kind]) {
        const [x1, y1] = worldToScreen(box.left, box.bottom), [x2, y2] = worldToScreen(box.right, box.top);
        screen.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
        screen.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
      }
    }
  }
  screen.font = 'bold 16px Arial'; screen.textAlign = 'left';
  screen.fillStyle = '#42e8ef'; screen.fillText('ГОЛУБОЙ — УЯЗВИМОСТЬ', 20, 32);
  screen.fillStyle = '#ff4264'; screen.fillText('КРАСНЫЙ — УДАР', 20, 54);
  screen.restore();
}

function updateEnding(): void {
  const ending = player.state.ending;
  callout.hidden = !ending || ending.stage === 'fall';
  const progress = ending ? Math.min(1, ending.elapsed / endingTiming[ending.stage]) : 0;
  callout.style.opacity = String(ending?.stage === 'fade' ? 1 - progress : 1);
  fade.style.opacity = String(ending?.stage === 'fade' ? progress * .92 : 0);
}

function renderMarks(): void {
  const total = player.totalSteps, marks = player.marks();
  const left = (step: number) => `${step / total * 100}%`;
  const spans: HTMLElement[] = [];
  for (let index = 0; index < marks.length; index++) {
    const mark = marks[index];
    if (mark.kind === 'strike') {
      const end = marks.find((later, offset) => offset > index && later.kind === 'strikeEnd');
      const segment = document.createElement('span');
      segment.className = 'mark-strike';
      segment.style.left = left(mark.step);
      segment.style.width = `${((end?.step ?? total) - mark.step) / total * 100}%`;
      spans.push(segment);
      continue;
    }
    const el = document.createElement('span');
    el.className = `mark-${mark.kind === 'strikeEnd' ? 'sprite' : mark.kind}`;
    el.style.left = left(mark.step);
    if (mark.kind === 'cel') el.textContent = mark.label;
    spans.push(el);
  }
  marksEl.replaceChildren(...spans);
  range.max = String(total);
  pruneMarkLabels();
}

/** Подпись фазы, которой не хватило места рядом с предыдущей, остаётся тиком без текста. */
function pruneMarkLabels(): void {
  let previous: HTMLElement | undefined;
  for (const label of marksEl.querySelectorAll<HTMLElement>('.mark-cel')) {
    const crowded = previous !== undefined && label.offsetLeft - (previous.offsetLeft + previous.offsetWidth) < 8;
    label.classList.toggle('mark-crowded', crowded);
    if (!crowded) previous = label;
  }
  // Обрезанную подпись читатель видит как обрывок слова: оставляем только тик.
  for (const label of marksEl.querySelectorAll<HTMLElement>('.mark-cel:not(.mark-crowded)')) {
    if (label.scrollWidth > label.clientWidth + 1) label.classList.add('mark-crowded');
  }
}
new ResizeObserver(pruneMarkLabels).observe(marksEl);

function syncUrl(): void {
  view.t = Math.round(player.currentStep * STEP * 1000) / 1000;
  history.replaceState(null, '', serializeView(view));
}

function syncControls(): void {
  charSelect.value = view.char;
  sceneSelect.value = view.sceneId;
  fillOutcomes();
  zoomSelect.value = String(view.zoom);
  speedSelect.value = String(view.speed);
  const meta = characterById(view.char).scenes.find(scene => scene.id === view.sceneId)!;
  outcomeBox.hidden = !supportsOutcome(meta);
  note.textContent = `${supportsOutcome(meta) ? `Исход: ${outcomeLabels[view.outcome]}. ${outcomeNote[view.outcome]}` : ''} ${player.sceneNote}`.trim();
}

/** Счётчик применённых выборов: одна карточка или select-событие дают ровно одно применение. */
let applies = 0;

function applyScene(patch: Partial<ViewState>): void {
  const previous = view.char;
  Object.assign(view, patch);
  if (view.char !== previous) {
    sceneSelect.replaceChildren();
    fillScenes();
  }
  if (view.char !== previous && !characterById(view.char).scenes.some(scene => scene.id === view.sceneId)) {
    view.sceneId = characterById(view.char).scenes[0]!.id;
  }
  const meta = characterById(view.char).scenes.find(scene => scene.id === view.sceneId)!;
  const outcome: OutcomeId | null = supportsOutcome(meta) && meta.outcomes.includes(view.outcome) ? view.outcome : supportsOutcome(meta) ? meta.outcomes[0]! : null;
  const wasPlaying = player.playing;
  view.t = 0;
  player.setScene(view.char, meta, outcome);
  view.outcome = outcome ?? view.outcome;
  if (!wasPlaying) player.pause();
  player.setSpeed(view.speed);
  renderMarks();
  syncControls();
  syncUrl();
  renderNow();
  syncReferenceSelection();
  selectionNote.textContent = `В просмотре: ${meta.label}.`;
  canvas.dataset.applies = String(++applies);
}

/** Карточки получают состояние из того же view, поэтому select и карточка не расходятся. */
function syncReferenceSelection(): void {
  for (const card of [...movesGrid.querySelectorAll<HTMLElement>('.move-card')]) {
    const selected = card.dataset.char === view.char && card.dataset.scene === view.sceneId;
    card.toggleAttribute('data-selected', selected);
    const state = card.querySelector<HTMLElement>('.move-state');
    if (state) state.hidden = !selected;
    const pick = card.querySelector<HTMLButtonElement>('.move-pick');
    if (pick) {
      const label = card.dataset.label ?? '';
      pick.textContent = selected ? 'В ПРОСМОТРЕ' : 'ПОКАЗАТЬ В ПРОСМОТРЕ';
      pick.setAttribute('aria-current', selected ? 'true' : 'false');
      pick.setAttribute('aria-label', selected ? `Текущий приём: ${label}. Показать снова` : `Показать в просмотре: ${label}`);
    }
  }
}

/** Карточка переиспользует общий путь выбора select: тот же applyScene, никакой второй playback-логики. */
function selectReferenceCard(card: HTMLElement): void {
  const target = referenceTarget(card.dataset.char ?? '', card.dataset.scene ?? '');
  if (!target) return;
  applyScene({ char: target.character, sceneId: target.scene.id });
  revealStage();
}

/** Арена вне экрана после выбора внизу справочника; обход карточек сам по себе страницу не двигает. */
function revealStage(): void {
  const box = canvas.getBoundingClientRect();
  if (box.top >= 0 && box.bottom <= innerHeight) return;
  canvas.scrollIntoView({ behavior: prefersReducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
}

function selectionControl(card: HTMLElement, entry: ReferenceEntry): HTMLButtonElement {
  card.dataset.char = entry.character;
  card.dataset.scene = entry.scene.id;
  card.dataset.label = entry.label;
  card.addEventListener('click', () => selectReferenceCard(card));
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'move-pick';
  pick.textContent = 'ПОКАЗАТЬ В ПРОСМОТРЕ';
  pick.setAttribute('aria-label', `Показать в просмотре: ${entry.label}`);
  card.append(pick);
  return pick;
}

function cardHead(label: string): HTMLDivElement {
  const head = document.createElement('div');
  head.className = 'move-card-head';
  const title = document.createElement('h4');
  title.textContent = label;
  const state = document.createElement('span');
  state.className = 'move-state';
  state.textContent = 'В ПРОСМОТРЕ';
  state.hidden = true;
  head.append(title, state);
  return head;
}

charSelect.addEventListener('change', () => applyScene({ char: charSelect.value as CharacterId }));
sceneSelect.addEventListener('change', () => applyScene({ sceneId: sceneSelect.value }));
outcomeSelect.addEventListener('change', () => applyScene({ outcome: outcomeSelect.value as OutcomeId }));
zoomSelect.addEventListener('change', () => { const zoom = Number(zoomSelect.value) as typeof zooms[number]; if (zooms.includes(zoom)) view.zoom = zoom; syncUrl(); renderNow(); });
fitButton.addEventListener('click', () => { view.zoom = 1; zoomSelect.value = String(view.zoom); syncUrl(); renderNow(); });
speedSelect.addEventListener('change', () => {
  const speed = Number(speedSelect.value) as typeof speeds[number];
  if (speeds.includes(speed)) view.speed = speed;
  player.setSpeed(view.speed); syncUrl();
});
loopBox.addEventListener('change', () => { player.loop = loopBox.checked; });
boxesBox.addEventListener('change', renderNow);
anchorBox.addEventListener('change', renderNow);
sideButton.addEventListener('click', () => { view.side = view.side === 1 ? -1 : 1; syncSide(); syncUrl(); renderNow(); });
playButton.addEventListener('click', () => { if (player.playing) player.pause(); else player.play(); syncUrl(); updateReadouts(); });
required<HTMLButtonElement>('viewer-restart').addEventListener('click', () => { player.restart(); syncUrl(); renderNow(); });
required<HTMLButtonElement>('viewer-back').addEventListener('click', () => { player.pause(); player.stepByMark(-1); syncUrl(); renderNow(); });
required<HTMLButtonElement>('viewer-forward').addEventListener('click', () => { player.pause(); player.stepByMark(1); syncUrl(); renderNow(); });
soundButton.addEventListener('click', async () => {
  try {
    const enabled = await audio.toggle();
    soundButton.textContent = enabled ? 'ЗВУК ВКЛ' : 'ЗВУК ВЫКЛ';
    soundButton.setAttribute('aria-pressed', String(enabled));
  } catch { loadNote.textContent = 'Звук недоступен в этом браузере.'; }
});
range.addEventListener('input', () => { player.pause(); player.seek(Number(range.value)); syncUrl(); renderNow(); });
range.addEventListener('pointercancel', () => { player.pause(); syncUrl(); renderNow(); });
document.addEventListener('keydown', event => {
  if (event.target instanceof HTMLElement && event.target.closest('input:not([type=checkbox]),select,textarea,button,summary,a')) return;
  if (event.code === 'Space' && !event.repeat) { event.preventDefault(); if (player.playing) player.pause(); else player.play(); updateReadouts(); }
  if (event.code === 'ArrowLeft') { player.pause(); player.stepByMark(-1); renderNow(); }
  if (event.code === 'ArrowRight') { player.pause(); player.stepByMark(1); renderNow(); }
});
window.addEventListener('blur', () => { if (player.playing) { player.pause(); updateReadouts(); } });
window.addEventListener('pagehide', event => {
  player.pause();
  if (event.persisted) return;
  stageObserver.disconnect();
  previewObserver?.disconnect();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { player.pause(); updateReadouts(); } });
function syncSide(): void {
  sideButton.textContent = view.side === 1 ? 'ВЗГЛЯД →' : 'ВЗГЛЯД ←';
}

function updateReadouts(): void {
  const info = player.info();
  const seconds = (player.currentStep * STEP).toFixed(3);
  status.textContent = `t ${seconds} с · ${info.phase}`
    + ` · рисунок ${info.sprite}${player.isSpriteNew() ? ' · НОВЫЙ' : ''}`
    + ` · корень ${info.rootDx >= 0 ? '+' : ''}${info.rootDx} / ${info.rootY >= 0 ? '+' : ''}${info.rootY} px`
    + ` · шаг ${player.currentStep}/${player.totalSteps}`;
  fitButton.hidden = view.zoom === 1;
  canvas.dataset.step = String(player.currentStep);
  canvas.dataset.total = String(player.totalSteps);
  canvas.dataset.time = seconds;
  canvas.dataset.phase = info.phase;
  canvas.dataset.sprite = info.sprite;
  canvas.dataset.spriteNew = String(player.isSpriteNew());
  canvas.dataset.rootX = String(info.rootDx);
  canvas.dataset.rootY = String(info.rootY);
  const target = player.actorSlot === 'player' ? player.state.worker : player.state.player;
  canvas.dataset.targetHp = String(target.hp);
  canvas.dataset.targetMaxHp = String(target.maxHp);
  canvas.dataset.targetGuard = String(Math.round(target.guard));
  canvas.dataset.playing = String(player.playing);
  canvas.dataset.scene = view.char + ':' + view.sceneId + (supportsOutcome(characterById(view.char).scenes.find(scene => scene.id === view.sceneId)!) ? ':' + view.outcome : '');
  canvas.dataset.side = String(view.side);
  canvas.dataset.zoom = String(view.zoom);
  playButton.textContent = player.playing ? 'ПАУЗА' : 'ПУСК';
  range.value = String(player.currentStep);
  updateEnding();
}

/* Справочник: статичный ударный кадр у каждой карточки, анимация — только у наведённой или focused. */
let referenceBuilt = false;

/** Карточка показывает один стабильный 16:9-кадр пары; масштаб одинаков по осям, поэтому рисунки не растягиваются. */
function miniFrame(player: PreviewPlayer, preview: FightRenderer, crop: GuideCrop, canvasMini: HTMLCanvasElement): void {
  const scale = MINI_W / crop.sw;
  preview.draw(player.state, false, { scale, x: -crop.sx * scale, y: -crop.sy * scale });
  canvasMini.dataset.step = String(player.currentStep);
  canvasMini.dataset.total = String(player.totalSteps);
  canvasMini.dataset.phase = player.info().phase;
  const { player: boxer, worker } = player.state;
  canvasMini.dataset.air = String(Math.round(Math.max(boxer.y, worker.y)));
  canvasMini.dataset.actorX = String(Math.round(boxer.x));
}

function publishPreviewState(): void {
  canvas.dataset.previewPaints = String(previewPaints);
  canvas.dataset.previewActive = String(previews?.activeCount ?? 0);
}

function buildReference(assets: Assets): void {
  if (referenceBuilt) return;
  referenceBuilt = true;
  const scheduler = previews = new PreviewScheduler();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const jobs = new Map<HTMLElement, { job: PreviewJob; reset: () => void }>();
  /* One section per registered fighter: entries, copy and emptiness derive from the shared catalog (#514). */
  for (const character of viewerCharacters()) {
    const entries = referenceEntries(character);
    const section = document.createElement('section');
    section.className = 'fighter-reference';
    section.dataset.character = character.id;
    const heading = document.createElement('h3');
    heading.textContent = character.id === 'worker' ? `${character.label}: угрозы и ответы` : character.label;
    section.append(heading);
    const grid = document.createElement('div');
    grid.className = character.canvasPreviews ? 'viewer-moves' : 'worker-reference';
    grid.dataset.character = character.id;
    for (const entry of entries) {
      const card = character.canvasPreviews
        ? previewCard(entry, assets, reducedMotion, scheduler, jobs)
        : threatCard(entry);
      grid.append(card);
    }
    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'viewer-empty';
      empty.textContent = `Приёмов нет: ${character.label} держит стойку и ходит — его предпросмотр собирается из заявленных умений реестра.`;
      grid.append(empty);
    }
    section.append(grid);
    movesGrid.append(section);
  }
  previewObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const preview = jobs.get(entry.target as HTMLElement);
      if (!preview) continue;
      if (!entry.isIntersecting && preview.job.active) preview.reset();
      scheduler.setVisible(preview.job, entry.isIntersecting);
    }
    publishPreviewState();
  }, { rootMargin: '120px' });
  for (const card of jobs.keys()) previewObserver.observe(card);
  publishPreviewState();
  syncReferenceSelection();
}

/** Text reference card of a seated fighter: threat and answer copy, the curated worker-family form. */
function threatCard(entry: ReferenceEntry): HTMLElement {
  const card = document.createElement('article');
  card.className = 'move-card';
  const use = document.createElement('p');
  use.textContent = `Угроза: ${entry.use}`;
  const limit = document.createElement('p');
  limit.textContent = `Ответ: ${entry.limit}`;
  card.append(cardHead(entry.label), use, limit);
  selectionControl(card, entry);
  return card;
}

/** Canvas reference card of a leading fighter: one stable strike frame, animated on hover or focus. */
function previewCard(
  entry: ReferenceEntry,
  assets: Assets,
  reducedMotion: boolean,
  scheduler: PreviewScheduler,
  jobs: Map<HTMLElement, { job: PreviewJob; reset: () => void }>,
): HTMLElement {
  const meta = entry.scene;
  const card = document.createElement('article');
  card.className = 'move-card';
  const canvasMini = document.createElement('canvas');
  canvasMini.width = MINI_W; canvasMini.height = MINI_H;
  canvasMini.tabIndex = 0;
  canvasMini.setAttribute('role', 'img');
  canvasMini.setAttribute('aria-label', `Превью приёма: ${entry.label}. Наведение или фокус проигрывают анимацию.`);
  const command = document.createElement('span');
  command.className = 'command';
  command.textContent = entry.command;
  const use = document.createElement('p');
  use.textContent = entry.use;
  const limit = document.createElement('p');
  limit.textContent = entry.limit;
  card.append(canvasMini, cardHead(entry.label), command, use, limit);
  selectionControl(card, entry);
  const scene = buildScene(entry.character, meta, 'hit');
  const player = new PreviewPlayer(scene);
  const preview = new FightRenderer(canvasMini, assets, reducedMotion);
  /* Один кадр на весь приём: стабильная композиция без «дыхания» масштаба между рисунками. */
  const bounds = scenePreviewBounds(scene, assets.manifest, reducedMotion);
  const crop = fitPreviewCrop(bounds);
  const strike = player.marks().find(mark => mark.kind === 'strike');
  const strikeStep = strike ? strike.step + 2 : Math.floor(player.totalSteps * .4);
  canvasMini.dataset.scene = meta.id;
  canvasMini.dataset.crop = [crop.sx, crop.sy, crop.sw, crop.sh].map(value => value.toFixed(3)).join(',');
  canvasMini.dataset.bounds = bounds
    ? [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].map(value => value.toFixed(3)).join(',')
    : '';
  canvasMini.dataset.contact = String(strikeStep);
  player.seek(strikeStep);
  const job = createPreviewJob(seconds => player.advance(seconds), () => miniFrame(player, preview, crop, canvasMini));
  const reset = (): void => {
    player.seek(strikeStep);
    miniFrame(player, preview, crop, canvasMini);
    previewPaints++;
  };
  miniFrame(player, preview, crop, canvasMini);
  scheduler.add(job);
  jobs.set(card, { job, reset });
  const activate = (): void => { scheduler.activate(job, performance.now()); publishPreviewState(); };
  const deactivate = (): void => {
    if (!job.active) return;
    scheduler.deactivate(job);
    reset();
    publishPreviewState();
  };
  /* Превью принадлежит карточке: наведение/фокус на любом её элементе, включая кнопку выбора,
     проигрывают кадр только этой карточки. */
  card.addEventListener('pointerenter', activate);
  card.addEventListener('pointerleave', deactivate);
  card.addEventListener('focusin', activate);
  card.addEventListener('focusout', deactivate);
  return card;
}

function tickPreviews(now: number): void {
  if (!previews) return;
  const painted = previews.tick(now);
  if (!painted) return;
  previewPaints += painted;
  canvas.dataset.previewPaints = String(previewPaints);
}

let lastFrame = 0;
let lastStep = -1;
let frames = 0;
let advanced = 0;

/* Арена вне экрана не рисуется; вернувшись в viewport, она рисует текущий кадр. */
const stageObserver = new IntersectionObserver(entries => {
  const visible = entries.some(entry => entry.isIntersecting);
  if (visible === mainVisible) return;
  mainVisible = visible;
  if (visible) needsDraw = true;
});
stageObserver.observe(canvas);

function frame(now: number): void {
  const dt = lastFrame ? Math.min(.1, (now - lastFrame) / 1000) : 0;
  lastFrame = now;
  requestAnimationFrame(frame);
  frames++;
  if (!document.hidden) {
    player.advance(dt);
    if (player.playing) advanced++;
    if (mainVisible) {
      renderer?.update(dt);
      if (needsDraw || player.currentStep !== lastStep || renderer?.animating) {
        drawScene();
        updateReadouts();
        needsDraw = false;
        lastStep = player.currentStep;
      }
    }
    tickPreviews(now);
  }
  canvas.dataset.frames = String(frames);
  canvas.dataset.advanced = String(advanced);
}

let loadingAssets = false;
async function load(): Promise<void> {
  if (loadingAssets) return;
  loadingAssets = true;
  retryButton.disabled = true;
  loadNote.textContent = 'Загрузка рисунков…';
  try {
    const assets = await loadAssets();
    renderer = new FightRenderer(off, assets, matchMedia('(prefers-reduced-motion: reduce)').matches);
    buildReference(assets);
    needsDraw = true;
    errorCard.hidden = true;
    loadNote.textContent = '';
    canvas.dataset.loaded = 'true';
  } catch (error) {
    if (error instanceof Error) errorText.textContent = `${error.message} Обычно это недоступный Git LFS: проверьте сеть и нажмите «Повторить загрузку».`;
    errorCard.hidden = false;
    loadNote.textContent = 'Рисунки не загрузились.';
    canvas.dataset.loaded = 'error';
  } finally {
    loadingAssets = false;
    retryButton.disabled = false;
  }
}
retryButton.addEventListener('click', () => void load());

/* Узкая раскладка прячет второстепенные настройки в сворачиваемый блок,
   широкая держит их раскрытыми в боковой панели. */
const wideLayout = matchMedia('(min-width: 660px)');
const syncSettingsOpen = (): void => { settingsDetails.open = wideLayout.matches; };
wideLayout.addEventListener('change', syncSettingsOpen);
syncSettingsOpen();

/* Escape: сперва реальный внутренний слой (справочник, свёрнутые настройки),
   на верхнем уровне — локальные действия возврата. На широкой раскладке
   настройки — постоянная боковая панель, а не раскрытие: Esc её не закрывает. */
installEscapeReturnPanel({
  actions: [{ label: 'В МЕНЮ ↗', href: './index.html' }, { label: 'К БОЮ ↗', href: './fight.html' }],
  layers: [
    { isActive: () => referenceDetails.open, close: () => { referenceDetails.open = false; } },
    { isActive: () => settingsDetails.open && !wideLayout.matches, close: () => { settingsDetails.open = false; } },
  ],
});

renderMarks();
syncControls();
syncSide();
canvas.dataset.loaded = 'pending';
void load();
requestAnimationFrame(frame);
