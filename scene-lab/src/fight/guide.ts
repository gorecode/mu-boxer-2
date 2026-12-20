import { i18n } from '../i18n/index.ts';
import { visibleFocusables } from '../input/pad-nav.ts';
import type { PairDeviceId } from '../input/pair-seats.ts';
import { createMenuKeyboard } from '../game/menu-nav.ts';
import { versusCommand, versusGuideEntries, versusRecipeLabels } from '../game/versus-guide.ts';
import { typingTarget } from './device-input.ts';
import { FightRenderer, loadSpriteImages, loadedSpriteCategories, type Assets } from './render.ts';
import { FIGHTERS, lineupSpriteCategories, type FighterRegistry } from './fighters.ts';
import { fighterTouchInputs } from './shell.ts';
import { fighterDisplayName } from './presentation.ts';
import { guidePreviewCrop } from './guide-frame.ts';
import type { CharacterId } from './types.ts';
import { MovePreview, previewScene, type PreviewScene } from './move-preview.ts';
import {
  guideCopy, guideEntries,
  type GuideDevice, type GuideEntry, type GuideGroup, type GuideStep, type RecipeLabels,
} from './move-guide.ts';
import { activeGuideDevice, guideDeviceLabels } from './guide-device.ts';

const W = 1600, H = 900;
const FRAME_MS = 66;
/** Compact sheet breakpoint; the same query lives in fight/style.css. */
const COMPACT_LAYOUT = '(max-width: 1120px), (max-height: 740px)';

export interface GuideHandle {
  readonly open: boolean;
  /** Shows the guide over the pause card; the fight stays paused. */
  show(): void;
  /** Back to the pause card; the preview stops but the fight stays paused. */
  hide(): void;
  /** Re-renders every label after a locale change. */
  refresh(): void;
  /** Advances and redraws the preview; called from the host frame loop. */
  tick(dt: number, now: number): void;
}

export interface GuideOptions {
  root: ParentNode;
  signal: AbortSignal;
  /** Matches the app's reduced-motion decision; reduced motion starts paused with manual stepping. */
  reducedMotion: boolean;
  /** Assets of the already loaded arena; the preview never loads or renders anything of its own. */
  assets: () => Assets | undefined;
  /** Live side of the controlled fighter; arrows in recipes follow it. */
  facing: () => 1 | -1;
  /** Fighter the human currently drives; the catalog follows that seat's grants. */
  character: () => CharacterId;
  /** Registry the live match resolved; defaults to the shipped fighters. */
  fighters?: FighterRegistry;
  /** Called after show/hide so the host can sync the pause card outside its frame loop. */
  onToggle?: () => void;
}

const GROUPS: readonly GuideGroup[] = ['punches', 'kicks', 'shot', 'dog', 'series', 'defense'];
const CLOSED: GuideHandle = { open: false, show: () => undefined, hide: () => undefined, refresh: () => undefined, tick: () => undefined };

const deviceLabels = guideDeviceLabels;

interface CommandGroup { join: 'and' | 'then'; parts: { text: string; twice: boolean }[] }

/** Held directions and the button are simultaneous; two taps of one direction are sequential. */
function stepGroups(step: GuideStep, labels: RecipeLabels, facing: 1 | -1): CommandGroup[] {
  const groups: CommandGroup[] = [];
  if (step.hold?.length) {
    groups.push({ join: 'and', parts: step.hold.map(dir => ({ text: labels.directions[dir](facing), twice: false })) });
  }
  if (step.seq?.length) {
    groups.push({
      join: 'then',
      parts: step.seq.map(tap => ({
        text: labels.directions[tap.dir](facing) + (tap.taps === 2 ? ' ×2' : ''),
        twice: tap.taps === 2,
      })),
    });
  }
  if (step.button) groups.push({ join: 'and', parts: [{ text: labels.buttons[step.button], twice: false }] });
  return groups;
}

/** Command line of one entry; alternative steps (standing/crouching) join with "or". */
export function commandText(entry: GuideEntry, device: GuideDevice, facing: 1 | -1): string {
  const labels = deviceLabels(device, facing);
  const lines = entry.steps.map(step => stepGroups(step, labels, facing)
    .map(group => group.parts.map(part => part.text).join(group.join === 'then' ? ' › ' : ' + '))
    .join(' + '));
  return entry.alternatives ? lines.join(` ${i18n.t('hud:guide.or')} `) : lines.join(' → ');
}

function operator(text: string, kind: 'and' | 'then' | 'or'): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = `guide-op guide-op-${kind}`;
  span.dataset.kind = kind;
  span.textContent = text;
  span.title = i18n.t(`hud:guide.operator.${kind}`);
  return span;
}

const pairDevice = (device: GuideDevice): PairDeviceId =>
  device === 'pad' ? { kind: 'pad', uid: 0 } : device === 'touch' ? { kind: 'touch' } : { kind: 'keys', group: 'keys-p1' };

function entryLabel(entry: GuideEntry): string {
  const copy = guideCopy(entry, i18n.language);
  if (entry.move && (!copy.use || copy.label === entry.id || copy.label === entry.move)) {
    return i18n.t(`hud:moves.${entry.move}`);
  }
  return copy.label;
}

/** Direct Shot / Dog panel buttons replace the keyboard chord on touch. */
function directTouchCommand(entry: GuideEntry, device: GuideDevice, facing: 1 | -1, character: CharacterId, registry: FighterRegistry): string | null {
  if (device !== 'touch') return null;
  const inputs = fighterTouchInputs(character, registry);
  if ((entry.move === 'shot' || entry.move === 'shotDown' || entry.id === 'dogSummon') &&
    (entry.move ? inputs.includes(entry.move) : inputs.includes('dogSummon'))) {
    return versusCommand(entry, pairDevice(device), 'p1', facing, character, registry);
  }
  return null;
}

/** Keycaps for buttons and directions; step separators stay outside the caps so "then" is not another arrow key. */
function commandNodes(entry: GuideEntry, device: GuideDevice, facing: 1 | -1, character: CharacterId, registry: FighterRegistry): Node[] {
  const direct = directTouchCommand(entry, device, facing, character, registry);
  if (direct) {
    const key = document.createElement('kbd');
    key.className = 'guide-key';
    key.textContent = direct;
    return [key];
  }
  const labels = versusRecipeLabels(pairDevice(device), 'p1', facing, character, registry);
  const nodes: Node[] = [];
  entry.steps.forEach((step, index) => {
    if (index > 0) nodes.push(operator(entry.alternatives ? ` ${i18n.t('hud:guide.or')} ` : ' → ', entry.alternatives ? 'or' : 'then'));
    stepGroups(step, labels, facing).forEach((group, groupIndex) => {
      if (groupIndex > 0) nodes.push(operator(' + ', 'and'));
      group.parts.forEach((part, partIndex) => {
        if (partIndex > 0) nodes.push(operator(group.join === 'then' ? ' › ' : ' + ', group.join === 'then' ? 'then' : 'and'));
        const key = document.createElement('kbd');
        key.className = 'guide-key';
        key.textContent = part.text;
        if (part.twice) key.title = i18n.t('hud:guide.operator.twice');
        nodes.push(key);
      });
    });
  });
  return nodes;
}

function fillCommand(element: HTMLElement, entry: GuideEntry, device: GuideDevice, facing: 1 | -1, character: CharacterId, registry: FighterRegistry): void {
  element.replaceChildren(...commandNodes(entry, device, facing, character, registry));
}

export function createGuide(options: GuideOptions): GuideHandle {
  const query = <T extends HTMLElement>(id: string): T | null => options.root.querySelector<T>(`#${id}`);
  const card = query('guide-card');
  const list = query<HTMLDivElement>('guide-list');
  const groups = query<HTMLDivElement>('guide-groups');
  const preview = query<HTMLCanvasElement>('guide-preview');
  if (!card || !list || !groups || !preview) return CLOSED;
  const panel: HTMLElement = card;
  const moveList: HTMLDivElement = list;
  const groupBar: HTMLDivElement = groups;
  const stage: HTMLCanvasElement = preview;
  const detailEl = card.querySelector<HTMLElement>('.guide-detail');
  const nameEl = query('guide-name');
  const commandEl = query('guide-command');
  const useEl = query('guide-use');
  const riskEl = query('guide-risk');
  const legendEl = query('guide-legend');
  const deviceEl = query('guide-device');
  const previewNote = query('guide-preview-note');
  const controlsEl = query<HTMLDivElement>('guide-controls');
  const playButton = query<HTMLButtonElement>('guide-play');
  const prevButton = query<HTMLButtonElement>('guide-prev');
  const nextButton = query<HTMLButtonElement>('guide-next');
  const backButton = query<HTMLButtonElement>('guide-back');
  const movePrev = query<HTMLButtonElement>('guide-move-prev');
  const moveNext = query<HTMLButtonElement>('guide-move-next');
  const movePos = query('guide-move-pos');
  const catalogToggle = query<HTMLButtonElement>('guide-catalog');

  const registry = options.fighters ?? FIGHTERS;
  const character = (): CharacterId => options.character();
  const catalog = (): readonly GuideEntry[] => versusGuideEntries(character(), registry);
  const visibleGroups = (): GuideGroup[] => GROUPS.filter(group => catalog().some(entry => entry.group === group));
  const titleEl = card.querySelector<HTMLElement>('h2');

  let isOpen = false;
  let selected: GuideEntry = catalog()[0] ?? guideEntries[0];
  /** Pane of the compact sheet; the wide spread shows both and ignores this. */
  let view: 'catalog' | 'detail' = 'catalog';
  let off: HTMLCanvasElement | null = null;
  let renderer: FightRenderer | null = null;
  let player: MovePreview | null = null;
  let playing = false;
  let broken = false;
  let due = 0;
  /** Sprite sets the preview asked for and is still waiting on (#940). */
  let pendingArt: Promise<void> | null = null;

  /**
   * The preview stages moves of fighters that need not sit in the match, so a
   * scoped fight load may not carry their drawings yet (#940). The card fetches
   * exactly what its scene draws and keeps drawing once the sets are in.
   */
  function ensurePreviewArt(assets: Assets, match: { p1: CharacterId; p2: CharacterId }): boolean {
    const loaded = new Set(loadedSpriteCategories(assets));
    const missing = lineupSpriteCategories(match).filter(category => !loaded.has(category));
    if (!missing.length) return true;
    if (!pendingArt) {
      pendingArt = loadSpriteImages(missing, assets.manifest, options.signal)
        .then(images => { Object.assign(assets, images); })
        .catch(() => { previewBroken(); })
        .finally(() => { pendingArt = null; });
    }
    return false;
  }

  const compactQuery = window.matchMedia(COMPACT_LAYOUT);
  const compact = (): boolean => compactQuery.matches;
  /** The low-landscape sheet drops the preview transport unless stepping is the only way to watch. */
  panel.dataset.reduced = String(options.reducedMotion);

  /** One pane at a time on the compact sheet; the pad default follows the pane. */
  function applyView(): void {
    panel.dataset.view = compact() ? view : 'both';
    catalogToggle?.toggleAttribute('data-pad-default', compact() && view === 'detail');
  }

  function setView(next: 'catalog' | 'detail'): void {
    view = next;
    applyView();
  }

  const keyboard = createMenuKeyboard(delta => moveFocus(delta));

  /** A failed preview keeps the texts and the exit reachable. */
  function previewBroken(): void {
    broken = true;
    playing = false;
    player = null;
    stage.dataset.preview = 'error';
    if (previewNote) previewNote.hidden = false;
  }

  /** One offscreen canvas over the already loaded assets; the preview never mutates the live fight. */
  function ensureRenderer(): boolean {
    if (broken) return false;
    if (renderer) return true;
    const assets = options.assets();
    if (!assets) { previewBroken(); return false; }
    try {
      off = document.createElement('canvas');
      off.width = W; off.height = H;
      renderer = new FightRenderer(off, assets, options.reducedMotion);
      return true;
    } catch {
      previewBroken();
      return false;
    }
  }

  function entriesIn(group: GuideGroup): GuideEntry[] {
    return catalog().filter(entry => entry.group === group);
  }

  function syncSelected(): void {
    const entries = catalog();
    if (!entries.length) return;
    if (!entries.some(entry => entry.id === selected.id)) selected = entries[0]!;
  }

  function previewFor(entry: GuideEntry): PreviewScene {
    return previewScene(entry.move ?? entry.preview ?? entry.id, character());
  }

  function renderTitle(): void {
    if (!titleEl) return;
    const id = character();
    titleEl.textContent = id === 'boxer'
      ? i18n.t('hud:guide.title')
      : i18n.t('hud:guide.titleNamed', { name: fighterDisplayName(id, registry) });
  }

  function renderGroups(): void {
    groupBar.replaceChildren(...visibleGroups().map(group => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'guide-tab';
      button.dataset.group = group;
      button.setAttribute('aria-pressed', String(selected.group === group));
      // The tab shape is slanted; the label stays upright inside it.
      const label = document.createElement('span');
      label.textContent = i18n.t(`hud:guide.groups.${group}`);
      button.append(label);
      button.addEventListener('click', () => showGroup(group), { signal: options.signal });
      return button;
    }));
  }

  function renderList(): void {
    const device = activeGuideDevice();
    const facing = options.facing();
    const id = character();
    moveList.replaceChildren(...entriesIn(selected.group).map(entry => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'guide-item';
      button.dataset.id = entry.id;
      if (entry.id === selected.id) button.setAttribute('data-pad-default', '');
      button.setAttribute('aria-current', String(entry.id === selected.id));
      const marker = document.createElement('span');
      marker.className = 'guide-marker';
      marker.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.className = 'guide-item-name';
      name.textContent = entryLabel(entry);
      const command = document.createElement('span');
      command.className = 'guide-item-command';
      fillCommand(command, entry, device, facing, id, registry);
      button.append(marker, name, command);
      button.addEventListener('click', () => pick(entry), { signal: options.signal });
      return button;
    }));
  }

  function renderDetail(): void {
    const copy = guideCopy(selected, i18n.language);
    const device = activeGuideDevice();
    const facing = options.facing();
    panel.dataset.entry = selected.id;
    panel.dataset.group = selected.group;
    panel.dataset.device = device;
    panel.dataset.facing = String(facing);
    panel.dataset.character = character();
    if (nameEl) nameEl.textContent = entryLabel(selected);
    if (commandEl) fillCommand(commandEl, selected, device, facing, character(), registry);
    if (useEl) useEl.textContent = copy.use;
    if (riskEl) riskEl.textContent = copy.limit;
    if (deviceEl) deviceEl.textContent = i18n.t(`hud:guide.device.${device}`);
    if (movePos) {
      const groupEntries = entriesIn(selected.group);
      movePos.textContent = `${groupEntries.findIndex(entry => entry.id === selected.id) + 1}/${groupEntries.length}`;
    }
    if (movePrev) movePrev.setAttribute('aria-label', i18n.t('hud:guide.prevMove'));
    if (moveNext) moveNext.setAttribute('aria-label', i18n.t('hud:guide.nextMove'));
    if (legendEl) {
      const fwd = facing === 1 ? '→' : '←';
      legendEl.textContent = i18n.t(`hud:guide.legend.${device}`, { fwd, back: fwd === '→' ? '←' : '→' });
    }
    for (const button of moveList.querySelectorAll<HTMLButtonElement>('.guide-item')) {
      const current = button.dataset.id === selected.id;
      button.setAttribute('aria-current', String(current));
      if (current) button.setAttribute('data-pad-default', '');
      else button.removeAttribute('data-pad-default');
    }
    stage.setAttribute('aria-label', `${i18n.t('hud:guide.preview')}: ${copy.label}`);
    applyView();
  }

  function syncControls(): void {
    if (playButton) {
      playButton.textContent = playing ? i18n.t('hud:guide.pause') : i18n.t('hud:guide.play');
      playButton.setAttribute('aria-pressed', String(playing));
    }
  }

  function focusSelected(): void {
    const button = moveList.querySelector<HTMLButtonElement>(`[data-id="${selected.id}"]`);
    if (!button) return;
    button.focus({ preventScroll: true });
    scrollInto(button);
  }

  function scrollInto(element: HTMLElement): void {
    let scroller = element.parentElement;
    while (scroller && scroller !== panel) {
      const overflow = getComputedStyle(scroller).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') break;
      scroller = scroller.parentElement;
    }
    if (!scroller || scroller === panel) return;
    const item = element.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    if (item.top < box.top) scroller.scrollTop -= box.top - item.top;
    else if (item.bottom > box.bottom) scroller.scrollTop += item.bottom - box.bottom;
  }

  /** The compact detail pane scrolls itself; the wide spread fits its own height. */
  function sheetScroller(): HTMLElement | null {
    for (let element = stage.parentElement; element && element !== panel; element = element.parentElement) {
      const overflow = getComputedStyle(element).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') return element;
    }
    return null;
  }

  /**
   * The wide spread gets an explicit preview budget: the card height minus the
   * pause row, the footer (which wraps at narrow widths), the controls and the
   * copy below. Measured from the real DOM so a longer locale never pushes the
   * risk line under the footer.
   */
  function fitPreviewBudget(): void {
    if (!isOpen || !detailEl) return;
    if (sheetScroller()) {
      detailEl.style.removeProperty('--guide-preview-height');
      return;
    }
    const foot = panel.querySelector<HTMLElement>('.guide-foot');
    const pauseRow = panel.querySelector<HTMLElement>('.guide-pause-row');
    let textBottom = -Infinity;
    for (const element of [nameEl, commandEl, useEl, riskEl]) {
      if (element) textBottom = Math.max(textBottom, element.getBoundingClientRect().bottom);
    }
    const controlsBottom = controlsEl?.getBoundingClientRect().bottom ?? stage.getBoundingClientRect().bottom;
    const textHeight = Number.isFinite(textBottom) ? Math.max(0, textBottom - controlsBottom) : 0;
    const stageFrame = stage.parentElement ?? stage;
    const stageMargin = Number.parseFloat(getComputedStyle(stageFrame).marginTop) || 0;
    const controlsHeight = controlsEl
      ? controlsEl.offsetHeight + (Number.parseFloat(getComputedStyle(controlsEl).marginTop) || 0)
      : 0;
    const available = panel.clientHeight
      - (foot?.offsetHeight ?? 0)
      - (pauseRow?.offsetHeight ?? 0)
      - stageMargin
      - 6 // stage border
      - controlsHeight
      - textHeight
      - 8; // keeps the risk line off the footer border
    if (!Number.isFinite(available)) return;
    detailEl.style.setProperty('--guide-preview-height', `${Math.max(148, Math.round(available))}px`);
  }

  /**
   * Keeps the preview and its controls whole inside the sheet. A canvas left
   * with only an edge visible is scrolled back in, and the fixed exit keeps a
   * reserved band so it never covers the silhouette or a preview button.
   */
  function revealPreview(force: boolean): void {
    if (!isOpen) return;
    const scroller = sheetScroller();
    if (!scroller) return;
    const stageRect = stage.getBoundingClientRect();
    const controlsRect = controlsEl?.getBoundingClientRect();
    const top = Math.min(stageRect.top, controlsRect?.top ?? stageRect.top);
    let bottom = Math.max(stageRect.bottom, controlsRect?.bottom ?? stageRect.bottom);
    const view = scroller.getBoundingClientRect();
    const margin = 6;
    const reserved = backButton ? Math.max(0, view.bottom - backButton.getBoundingClientRect().top) + margin : 0;
    const visibleTop = view.top + margin;
    const visibleBottom = view.bottom - reserved;
    if (!force && !(bottom > visibleTop && top < visibleBottom)) return;
    // The move title and command join the block while the sheet still has room.
    for (const element of [nameEl, commandEl]) {
      if (!element) continue;
      const next = Math.max(bottom, element.getBoundingClientRect().bottom);
      if (next - top > visibleBottom - visibleTop) break;
      bottom = next;
    }
    if (bottom - top > visibleBottom - visibleTop) {
      scroller.scrollTop += top - visibleTop;
      return;
    }
    if (bottom > visibleBottom) scroller.scrollTop += bottom - visibleBottom;
    else if (top < visibleTop) scroller.scrollTop -= visibleTop - top;
  }

  function moveFocus(delta: 1 | -1): void {
    const items = visibleFocusables(panel);
    if (!items.length) return;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const index = active ? items.indexOf(active) : -1;
    const fallback = moveList.querySelector<HTMLElement>(`[data-id="${selected.id}"]`) ?? items[0];
    const next = index < 0 ? fallback : items[(index + delta + items.length) % items.length];
    next?.focus({ preventScroll: true });
    if (next) scrollInto(next);
  }

  function previewInView(): boolean {
    const scroller = sheetScroller();
    if (!scroller) return false;
    const view = scroller.getBoundingClientRect();
    const rect = stage.getBoundingClientRect();
    return rect.bottom > view.top && rect.top < view.bottom;
  }

  function select(entry: GuideEntry, focus: 'item' | 'keep' = 'item'): void {
    selected = entry;
    const previewWasVisible = previewInView();
    if (ensureRenderer()) {
      try {
        player = new MovePreview(previewFor(entry));
        playing = !options.reducedMotion;
        if (!playing) player.pause();
        stage.dataset.preview = 'live';
        if (previewNote) previewNote.hidden = true;
      } catch {
        previewBroken();
      }
    }
    renderTitle();
    renderGroups();
    renderList();
    renderDetail();
    syncControls();
    draw();
    if (focus === 'item') focusSelected();
    fitPreviewBudget();
    revealPreview(previewWasVisible);
  }

  /** A picked row is a deliberate choice: the compact sheet flips to the detail pane. */
  function pick(entry: GuideEntry): void {
    select(entry);
    if (compact()) {
      setView('detail');
      fitPreviewBudget();
      revealPreview(true);
      (catalogToggle ?? playButton)?.focus({ preventScroll: true });
    }
  }

  /** Neighbors wrap inside the current group so the strip never dead-ends. */
  function neighbor(delta: 1 | -1): GuideEntry {
    const entries = entriesIn(selected.group);
    const index = entries.findIndex(entry => entry.id === selected.id);
    return entries[(index + delta + entries.length) % entries.length] ?? selected;
  }

  function showGroup(group: GuideGroup): void {
    const entries = entriesIn(group);
    const next = entries.find(entry => entry.id === selected.id) ?? entries[0];
    if (!next) return;
    if (next.id !== selected.id) select(next, compact() && view === 'detail' ? 'keep' : 'item');
    else if (!(compact() && view === 'detail')) focusSelected();
  }

  function draw(): void {
    if (!renderer || !player || !off || broken) return;
    try {
      const assets = options.assets();
      if (!assets) { previewBroken(); return; }
      if (!ensurePreviewArt(assets, player.state.match)) return;
      renderer.clear();
      renderer.draw(player.state, false);
      const context = stage.getContext('2d');
      if (!context) { previewBroken(); return; }
      const crop = guidePreviewCrop(player.state, assets.manifest, options.reducedMotion);
      context.drawImage(off, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, stage.width, stage.height);
      stage.dataset.step = String(player.currentStep);
      stage.dataset.total = String(player.totalSteps);
    } catch {
      previewBroken();
    }
  }

  function togglePlay(): void {
    if (!player || broken) return;
    if (playing) { player.pause(); playing = false; }
    else { player.play(); playing = player.playing; }
    syncControls();
    revealPreview(true);
  }

  /** Manual fine stepping for reduced motion: ±0.1 s of scene time per press. */
  function stepByFrames(direction: 1 | -1): void {
    if (!player || broken) return;
    playing = false;
    player.pause();
    player.seek(player.currentStep + direction * 12);
    syncControls();
    draw();
    revealPreview(true);
  }

  function render(): void {
    syncSelected();
    renderTitle();
    renderGroups();
    renderList();
    renderDetail();
    syncControls();
  }

  function show(): void {
    if (isOpen) return;
    isOpen = true;
    panel.hidden = false;
    keyboard.reset();
    setView('catalog');
    syncSelected();
    select(selected);
    options.onToggle?.();
  }

  function hide(): void {
    if (!isOpen) return;
    isOpen = false;
    panel.hidden = true;
    playing = false;
    player?.pause();
    keyboard.reset();
    options.root.querySelector<HTMLElement>('#pause-guide')?.focus({ preventScroll: true });
    options.onToggle?.();
  }

  function insideGuide(target: EventTarget | null): boolean {
    return target instanceof Node && panel.contains(target);
  }

  backButton?.addEventListener('click', () => hide(), { signal: options.signal });
  playButton?.addEventListener('click', togglePlay, { signal: options.signal });
  prevButton?.addEventListener('click', () => stepByFrames(-1), { signal: options.signal });
  nextButton?.addEventListener('click', () => stepByFrames(1), { signal: options.signal });
  movePrev?.addEventListener('click', () => select(neighbor(-1), 'keep'), { signal: options.signal });
  moveNext?.addEventListener('click', () => select(neighbor(1), 'keep'), { signal: options.signal });
  catalogToggle?.addEventListener('click', () => {
    setView('catalog');
    focusSelected();
  }, { signal: options.signal });
  compactQuery.addEventListener('change', () => {
    applyView();
    if (isOpen && compact() && view === 'catalog') focusSelected();
  }, { signal: options.signal });
  document.addEventListener('keydown', event => {
    if (!isOpen || typingTarget(event.target) || !insideGuide(event.target)) return;
    // Space plays the preview once and must not also activate the focused row or attack.
    if (event.code === 'Space') {
      event.preventDefault();
      if (!event.repeat) togglePlay();
      return;
    }
    keyboard.handle({
      key: event.key,
      repeat: event.repeat,
      timeStamp: event.timeStamp,
      preventDefault: () => event.preventDefault(),
    });
  }, { signal: options.signal });
  // Rotation or a resized window must not leave the preview with only an edge visible.
  const onViewportResize = (): void => {
    if (!isOpen) return;
    fitPreviewBudget();
    revealPreview(false);
  };
  window.addEventListener('resize', onViewportResize, { signal: options.signal });
  window.visualViewport?.addEventListener('resize', onViewportResize, { signal: options.signal });

  applyView();

  return {
    get open() { return isOpen; },
    show,
    hide,
    refresh(): void {
      if (!isOpen) return;
      const active = document.activeElement instanceof HTMLElement && panel.contains(document.activeElement)
        ? document.activeElement : null;
      const token = active ? { id: active.dataset.id ?? '', group: active.dataset.group ?? '', domId: active.id } : null;
      const previous = selected.id;
      syncSelected();
      if (selected.id !== previous) select(selected, 'keep');
      else render();
      fitPreviewBudget();
      revealPreview(false);
      if (!token) return;
      const next = (token.id ? moveList.querySelector<HTMLElement>(`[data-id="${token.id}"]`) : null)
        ?? (token.group ? groupBar.querySelector<HTMLElement>(`[data-group="${token.group}"]`) : null)
        ?? (token.domId ? panel.querySelector<HTMLElement>(`#${CSS.escape(token.domId)}`) : null);
      next?.focus({ preventScroll: true });
    },
    tick(dt: number, now: number): void {
      if (!isOpen || broken || !player) return;
      if (playing) player.advance(dt);
      if (now >= due) {
        due = now + FRAME_MS;
        draw();
      }
    },
  };
}
