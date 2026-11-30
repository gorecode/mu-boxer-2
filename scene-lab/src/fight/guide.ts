import { buildScene } from '../animation-viewer/scenarios.ts';
import { PreviewPlayer } from '../animation-viewer/player.ts';
import type { SceneMeta } from '../animation-viewer/catalog.ts';
import { i18n } from '../i18n/index.ts';
import { pad } from '../input/gamepad.ts';
import { FightRenderer, type Assets } from './render.ts';
import {
  formatRecipe, guideCopy, guideEntries, keyboardLabels, padLabels,
  type GuideDevice, type GuideEntry, type GuideGroup, type RecipeLabels,
} from './move-guide.ts';

const W = 1600, H = 900;
const CROP = { wide: 640, tall: 360, outW: 480, outH: 270 };
const FRAME_MS = 66;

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
  /** Live side of the boxer; arrows in recipes follow it. */
  facing: () => 1 | -1;
  /** Called after show/hide so the host can sync the pause card outside its frame loop. */
  onToggle?: () => void;
}

const GROUPS: readonly GuideGroup[] = ['punches', 'kicks', 'series', 'defense'];

/** The same media query that shows the touch controls under the arena. */
const touchLayout = (): boolean => matchMedia('(pointer: coarse), (max-width: 900px)').matches;

function activeDevice(): GuideDevice {
  return pad.snapshot.status === 'ready' ? 'pad' : touchLayout() ? 'touch' : 'keyboard';
}

function deviceLabels(device: GuideDevice, facing: 1 | -1): RecipeLabels {
  if (device === 'pad') return padLabels(facing);
  if (device === 'keyboard') return keyboardLabels(facing);
  return {
    directions: keyboardLabels(facing).directions,
    buttons: {
      light: i18n.t('hud:guide.buttons.light'),
      heavy: i18n.t('hud:guide.buttons.heavy'),
      leadKick: i18n.t('hud:guide.buttons.leadKick'),
      rearKick: i18n.t('hud:guide.buttons.rearKick'),
      block: i18n.t('hud:guide.buttons.block'),
    },
  };
}

/** Command line of one entry; alternative steps (standing/crouching) join with "or". */
export function commandText(entry: GuideEntry, device: GuideDevice, facing: 1 | -1): string {
  const labels = deviceLabels(device, facing);
  const lines = entry.steps.map(step => formatRecipe([step], labels, facing));
  return entry.alternatives ? lines.join(` ${i18n.t('hud:guide.or')} `) : lines.join(' → ');
}

/** The approved scene a card previews: the move itself, a jab for the series, standing block for defense. */
function previewMeta(entry: GuideEntry): SceneMeta {
  const label = guideCopy(entry, i18n.language).label;
  if (entry.move) return { id: entry.move, label, kind: 'attack', move: entry.move, group: 'Удары' };
  if (entry.id === 'block') return { id: 'blockStand', label, kind: 'state', group: 'Состояния' };
  return { id: 'jab', label, kind: 'attack', move: 'jab', group: 'Удары' };
}

export function createGuide(options: GuideOptions): GuideHandle {
  const query = <T extends HTMLElement>(id: string): T | null => options.root.querySelector<T>(`#${id}`);
  const card = query('guide-card');
  if (!card) {
    // Pages without the guide markup (practice) simply get no guide.
    return { open: false, show: () => undefined, hide: () => undefined, refresh: () => undefined, tick: () => undefined };
  }
  const panel: HTMLElement = card;
  const list = query<HTMLDivElement>('guide-list')!;
  const nameEl = query('guide-name');
  const commandEl = query('guide-command');
  const useEl = query('guide-use');
  const riskEl = query('guide-risk');
  const legendEl = query('guide-legend');
  const deviceEl = query('guide-device');
  const preview = query<HTMLCanvasElement>('guide-preview')!;
  const previewNote = query('guide-preview-note');
  const playButton = query<HTMLButtonElement>('guide-play');
  const prevButton = query<HTMLButtonElement>('guide-prev');
  const nextButton = query<HTMLButtonElement>('guide-next');
  const backButton = query<HTMLButtonElement>('guide-back');

  let isOpen = false;
  let selected: GuideEntry = guideEntries[0];
  let off: HTMLCanvasElement | null = null;
  let renderer: FightRenderer | null = null;
  let player: PreviewPlayer | null = null;
  let playing = false;
  let broken = false;
  let due = 0;

  /** A failed preview keeps the texts and the exit reachable. */
  function previewBroken(): void {
    broken = true;
    playing = false;
    player = null;
    preview.dataset.preview = 'error';
    if (previewNote) previewNote.hidden = false;
  }

  /** One offscreen canvas over the already loaded assets; the preview never mutates the live fight. */
  function ensureRenderer(): boolean {
    if (renderer) return true;
    if (broken) return false;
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

  function renderList(): void {
    if (!list) return;
    const items: HTMLElement[] = [];
    for (const group of GROUPS) {
      const entries = guideEntries.filter(entry => entry.group === group);
      if (!entries.length) continue;
      const header = document.createElement('h4');
      header.className = 'guide-group';
      header.textContent = i18n.t(`hud:guide.groups.${group}`);
      items.push(header);
      for (const entry of entries) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'guide-item';
        button.dataset.id = entry.id;
        button.textContent = guideCopy(entry, i18n.language).label;
        button.setAttribute('aria-current', String(entry.id === selected.id));
        button.addEventListener('click', () => select(entry), { signal: options.signal });
        items.push(button);
      }
    }
    list.replaceChildren(...items);
  }

  function renderDetail(): void {
    const copy = guideCopy(selected, i18n.language);
    const device = activeDevice();
    panel.dataset.entry = selected.id;
    panel.dataset.device = device;
    panel.dataset.facing = String(options.facing());
    if (nameEl) nameEl.textContent = copy.label;
    if (commandEl) commandEl.textContent = commandText(selected, device, options.facing());
    if (useEl) useEl.textContent = copy.use;
    if (riskEl) riskEl.textContent = copy.limit;
    if (deviceEl) deviceEl.textContent = i18n.t(`hud:guide.device.${device}`);
    if (legendEl) {
      const fwd = options.facing() === 1 ? '→' : '←';
      legendEl.textContent = i18n.t(`hud:guide.legend.${device}`, { fwd, back: fwd === '→' ? '←' : '→' });
    }
    for (const button of list?.querySelectorAll<HTMLButtonElement>('.guide-item') ?? []) {
      button.setAttribute('aria-current', String(button.dataset.id === selected.id));
    }
    preview?.setAttribute('aria-label', `${i18n.t('hud:guide.preview')}: ${copy.label}`);
  }

  function syncControls(): void {
    if (playButton) {
      playButton.textContent = playing ? i18n.t('hud:guide.pause') : i18n.t('hud:guide.play');
      playButton.setAttribute('aria-pressed', String(playing));
    }
  }

  function select(entry: GuideEntry): void {
    selected = entry;
    if (ensureRenderer()) {
      try {
        player = new PreviewPlayer(buildScene('boxer', previewMeta(entry), 'hit'));
        playing = !options.reducedMotion;
        preview.dataset.preview = 'live';
        if (previewNote) previewNote.hidden = true;
      } catch {
        previewBroken();
      }
    }
    renderDetail();
    syncControls();
    draw();
  }

  function draw(): void {
    if (!renderer || !player || !off || broken) return;
    try {
      renderer.clear();
      renderer.draw(player.state, false);
      const context = preview.getContext('2d');
      if (!context) { previewBroken(); return; }
      const sx = Math.max(0, Math.min(W - CROP.wide, player.state.player.x - CROP.wide / 2));
      context.drawImage(off, sx, 470, CROP.wide, CROP.tall, 0, 0, CROP.outW, CROP.outH);
      preview.dataset.step = String(player.currentStep);
      preview.dataset.total = String(player.totalSteps);
    } catch {
      previewBroken();
    }
  }

  function togglePlay(): void {
    if (!player || broken) return;
    if (playing) { player.pause(); playing = false; }
    else { player.play(); playing = player.playing; }
    syncControls();
  }

  function stepByMark(direction: 1 | -1): void {
    if (!player || broken) return;
    playing = false;
    player.pause();
    player.stepByMark(direction);
    syncControls();
    draw();
  }

  function render(): void {
    renderList();
    renderDetail();
    syncControls();
  }

  function show(): void {
    if (isOpen) return;
    isOpen = true;
    panel.hidden = false;
    render();
    select(selected);
    const first = list?.querySelector<HTMLButtonElement>('.guide-item[aria-current="true"]') ?? list?.querySelector<HTMLButtonElement>('.guide-item');
    first?.focus({ preventScroll: true });
    options.onToggle?.();
  }

  function hide(): void {
    if (!isOpen) return;
    isOpen = false;
    panel.hidden = true;
    playing = false;
    player?.pause();
    options.root.querySelector<HTMLElement>('#pause-guide')?.focus({ preventScroll: true });
    options.onToggle?.();
  }

  backButton?.addEventListener('click', () => hide(), { signal: options.signal });
  playButton?.addEventListener('click', togglePlay, { signal: options.signal });
  prevButton?.addEventListener('click', () => stepByMark(-1), { signal: options.signal });
  nextButton?.addEventListener('click', () => stepByMark(1), { signal: options.signal });

  return {
    get open() { return isOpen; },
    show,
    hide,
    refresh(): void {
      if (isOpen) render();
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
