import { stepFight, type Fight } from '../fight/model.ts';
import { emptyShovelSpot, FightRenderer, loadAssets, workerHasShovel, type Assets } from '../fight/render.ts';
import { arenaSlotPlan, type ArenaSlot } from '../fight/slot-draw.ts';
import { fighterSprites } from '../fight/sprite.ts';
import { spriteCategories } from '../fight/sprite-sets.ts';
import { FIGHTERS, type FighterRegistry } from '../fight/fighters.ts';
import { LitRenderer, spriteKey, type DebugView, type GlStats, type LitFrame, type NormalMaps, type ShaderSources } from './gl.ts';
import { ContactLight, lightPresets, movingPoint, resolveLights, withLightChange, type LightPreset, type LightSettings } from './lights.ts';
import { normalMap, type NormalMap } from './normal-map.ts';
import { appliesAt, createScenarioFight, DEFAULT_LINEUP, durationTicks, missingRequirements, STEP, scriptedInput, type LabLineup, type MissingRequirement } from '../lab-common/scenario-script.ts';
import { abilityLabel } from '../lab-common/ability-labels.ts';
import { fighterName } from '../fight/presentation.ts';
import { neutralScenario, scenarios, type LightingScenario } from './scenarios.ts';
import { ARENA, lightFloorY } from './world.ts';
import { summarize, type Summary } from '../../scripts/perf/stats.ts';

/** World px of the inflated rim: torso and limbs read as volumes, thin props stay flat. */
export const NORMAL_RADIUS = 70;
/** Verified 1 × 1 fully transparent PNG; a placeholder with any colour would tint the lit view. */
const BLANK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNgYGBgAAAABQABeqhXUAAAAABJRU5ErkJggg==';

export interface LightingLabOptions {
  /** Contains the `#baseline`, `#lit` and `#lit-overlay` canvases of 1600 × 900. Defaults to `document`. */
  root?: ParentNode;
  /** Shader override for failure checks. */
  shaders?: ShaderSources;
  reducedMotion?: boolean;
  scenario?: string;
  /** The registered lineup both panes stage; defaults to the shipped matchup (#515). */
  lineup?: LabLineup;
  /** The descriptor registry the lineup and the sprite resolvers read; defaults to the built-in one (#517). */
  fighters?: FighterRegistry;
  light?: Partial<LightSettings>;
  autoplay?: boolean;
  onReady?: () => void;
  onError?: (message: string) => void;
  /** Called after every drawn frame; the page keeps its HUD in sync without a second animation loop. */
  onFrame?: (view: LabView) => void;
}
export interface LabView {
  time: number; tick: number; paused: boolean; scenario: LightingScenario; phase: Fight['phase']; remaining: number;
  lineup: LabLineup;
  playerHp: number; workerHp: number; playerMaxHp: number; workerMaxHp: number;
  gl: GlStats | null; settings: LightSettings;
  /** Arena-pixel floor point under the point source; null while it is off. */
  marker: { x: number; y: number } | null;
  contact: number;
}
export type CaptureView = 'baseline' | 'lit' | 'overlay' | 'gl';
export type Pixels = Uint8ClampedArray | Uint8Array;
export interface LabStats {
  frames: number; loops: number; listeners: number; tick: number; time: number; paused: boolean; scenario: string;
  gl: GlStats | null; normalMapsMs: number; loadMs: number; ready: boolean;
}
export interface MeasureResult {
  renderer: string; seconds: number;
  /** Wall-clock intervals between animation-frame callbacks while both views were drawn. */
  intervals: Summary;
  /** Synchronous cost of one draw, forced to finish with a readback. */
  baselineMs: Summary; glMs: Summary; litMs: Summary;
}
export interface LightingLab {
  load(): Promise<void>;
  dispose(): void;
  readonly closed: boolean;
  scenario(id: string): void;
  restart(): void;
  pause(): void;
  resume(): void;
  seek(seconds: number): void;
  /** The seated fighters both panes draw; a change resolves compatibility before the rebuild (#515). */
  lineup(): LabLineup;
  /** Swaps the lineup; an authored scenario the pair cannot run falls back to the neutral preview. */
  setLineup(next: LabLineup): void;
  /** The first unmet condition of the active scenario, or null when the lineup may run it as authored. */
  missingCondition(): string | null;
  setLight(patch: Partial<LightSettings>): void;
  light(): LightSettings;
  setBoxes(on: boolean): void;
  setDebug(view: DebugView): void;
  render(): void;
  /** `fighters: false` renders the arena alone; used to prove the light stays inside the silhouette. */
  capture(view: CaptureView, debug?: DebugView, options?: { fighters?: boolean }): Pixels;
  stats(): LabStats;
  measure(seconds?: number, repeats?: number): Promise<MeasureResult>;
  /** Live model for read-only checks. */
  fight(): Fight;
}

async function loadBlank(): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = BLANK;
  await image.decode();
  return image;
}
/** The effects-only renderer: same code path as the baseline with an invisible arena and fighters. */
function effectAssets(assets: Assets, blank: HTMLImageElement): Assets {
  const effect = { ...assets, arena: blank };
  for (const category of spriteCategories) effect[category] = assets[category].map(() => blank);
  return effect;
}
async function buildNormalMaps(assets: Assets): Promise<{ maps: NormalMaps; ms: number }> {
  const started = performance.now();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const maps: NormalMaps = {};
  // Identical decoded images (exact-reuse slots share one HTMLImageElement and scale) compute their
  // immutable normal map once while every sprite key still receives its own map entry.
  const byImage = new Map<HTMLImageElement, NormalMap>();
  for (const [count, category] of spriteCategories.entries()) {
    assets[category].forEach((image, index) => {
      const cached = byImage.get(image);
      if (cached) { maps[spriteKey(category, index)] = cached; return; }
      const frame = assets.manifest[category][index];
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const map = normalMap(canvas.width, canvas.height, data, NORMAL_RADIUS / frame.scale);
      byImage.set(image, map);
      maps[spriteKey(category, index)] = map;
    });
    if (count % 2 === 1) await new Promise<void>(resolve => { const channel = new MessageChannel(); channel.port1.onmessage = () => resolve(); channel.port2.postMessage(0); });
  }
  return { maps, ms: performance.now() - started };
}
const sync2d = (canvas: HTMLCanvasElement): void => { canvas.getContext('2d')!.getImageData(0, 0, 1, 1); };

/** One simulation drives the Canvas 2D baseline and the WebGL view; the light never feeds back into the model. */
export function createLightingLab(options: LightingLabOptions = {}): LightingLab {
  const root = options.root ?? document;
  const must = <T extends HTMLElement>(selector: string): T => {
    const node = root.querySelector<T>(selector);
    if (!node) throw new Error(`Не найден элемент: ${selector}`);
    return node;
  };
  const baselineCanvas = must<HTMLCanvasElement>('#baseline');
  const litCanvas = must<HTMLCanvasElement>('#lit');
  const overlayCanvas = must<HTMLCanvasElement>('#lit-overlay');
  const controller = new AbortController();
  const signal = controller.signal;
  const media = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined;
  let reduced = options.reducedMotion ?? media?.matches ?? false;
  let listeners = 0;
  const listen = (target: EventTarget, type: string, handler: EventListener): void => {
    listeners++; target.addEventListener(type, handler, { signal });
  };
  signal.addEventListener('abort', () => { listeners = 0; });
  const params = typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search);
  let scenario: LightingScenario = scenarios.find(s => s.id === (options.scenario ?? params.get('scenario'))) ?? scenarios[0];
  const registry: FighterRegistry = options.fighters ?? FIGHTERS;
  let lineup: LabLineup = options.lineup ?? DEFAULT_LINEUP;
  /** Why the active scenario is a neutral fallback, or null while the authored scenario runs (#515). */
  let lineupGap: string | null = null;
  // Startup resolves through the same requirement resolver as activation (#552):
  // a direct link into an incompatible scenario stages the neutral fallback with
  // its explanation, and seek and restart carry that resolved preset.
  const startup = scenario;
  const startupGap = missingRequirements(lineup, startup.requires, registry)[0];
  if (startupGap) { lineupGap = gapExplanation(startupGap, startup); scenario = neutralScenario(); }
  let fight = createScenarioFight(scenario, lineup, registry);
  const presetId = options.light?.preset ?? params.get('light');
  const preset: LightPreset = presetId === 'strong' || presetId === 'moderate' || presetId === 'off' ? presetId : 'moderate';
  let settings: LightSettings = withLightChange(lightPresets[preset], { ...options.light, preset: undefined });
  if (params.has('moving')) settings = withLightChange(settings, { moving: params.get('moving') !== '0' });
  if (params.has('contact')) settings = withLightChange(settings, { contact: params.get('contact') !== '0' });
  let tick = 0, accumulator = 0, hold = 0, last = 0, raf = 0, loops = 0, frames = 0;
  let paused = options.autoplay === false;
  let dirty = true, disposed = false, loading = false, ready = false;
  let assets: Assets | undefined, blank: HTMLImageElement | undefined;
  let clearedYard: HTMLCanvasElement | undefined;
  let baseline: FightRenderer | undefined;
  let overlay: FightRenderer | undefined;
  let lit: LitRenderer | undefined;
  let boxes = false, debug: DebugView = 'color';
  let normalMapsMs = 0, loadMs = 0;
  let measuring = false;
  let measureStamps: number[] = [];
  const contact = new ContactLight();
  const scratch = document.createElement('canvas');
  scratch.width = ARENA.width; scratch.height = ARENA.height;
  const scratchCtx = scratch.getContext('2d', { willReadFrequently: true })!;

  const glStats = (): GlStats | null => lit?.state ?? null;
  function datasets(): void {
    const gl = glStats();
    for (const canvas of [baselineCanvas, litCanvas]) {
      const d = canvas.dataset, p = fight.player, w = fight.worker;
      d.ready = String(ready); d.time = (tick * STEP).toFixed(3); d.tick = String(tick); d.paused = String(paused);
      d.scenario = scenario.id; d.phase = fight.phase; d.light = settings.preset; d.debug = debug; d.boxes = String(boxes);
      d.lineupP1 = fight.match.p1; d.lineupP2 = fight.match.p2;
      d.playerX = p.x.toFixed(2); d.playerY = p.y.toFixed(2); d.workerX = w.x.toFixed(2); d.workerY = w.y.toFixed(2);
      d.playerFacing = String(p.facing); d.workerFacing = String(w.facing); d.playerHp = String(p.hp); d.workerHp = String(w.hp);
      d.playerAction = p.action?.kind ?? ''; d.workerAction = w.action?.kind ?? ''; d.playerReaction = p.reaction ?? ''; d.workerReaction = w.reaction ?? '';
      d.playerHurt = p.hurt.toFixed(3); d.contact = contact.level > 0 ? contact.level.toFixed(3) : '0'; d.contactPeak = contact.peak.toFixed(3);
      d.frames = String(frames); d.loops = String(loops); d.listeners = String(listeners + (gl?.listeners ?? 0));
    }
    Object.assign(litCanvas.dataset, {
      gl: gl?.status ?? 'unavailable', glMessage: gl?.message ?? '', renderer: gl?.renderer ?? '', textures: String(gl?.textures ?? 0),
      lost: String(gl?.lost ?? 0), restored: String(gl?.restored ?? 0),
    });
  }
  function feed(): void {
    for (const renderer of [baseline, overlay]) { renderer?.events(fight.events, fight); renderer?.update(STEP); }
    contact.events(fight.events, settings.enabled && settings.contact && !reduced);
    contact.update(STEP);
  }
  function stepOnce(): void {
    for (const beat of appliesAt(scenario, tick)) beat.apply?.(fight);
    stepFight(fight, scriptedInput(scenario, tick), STEP);
    feed();
    tick++;
  }
  function arenaPlate(loaded: Assets): HTMLImageElement | HTMLCanvasElement {
    if (!workerHasShovel(loaded, fight.match)) return loaded.arena;
    if (!clearedYard) {
      clearedYard = document.createElement('canvas');
      clearedYard.width = ARENA.width;
      clearedYard.height = ARENA.height;
      const ctx = clearedYard.getContext('2d')!;
      ctx.drawImage(loaded.arena, 0, 0, ARENA.width, ARENA.height);
      emptyShovelSpot(ctx, loaded.arena);
    }
    return clearedYard;
  }
  function litFrame(debugView = debug, fighters = true): LitFrame {
    const m = assets!.manifest;
    const flight = (slot: ArenaSlot) => fight.transfer && fight.transfer.victim === slot ? fight.transfer.time / fight.transfer.duration : undefined;
    return {
      plate: arenaPlate(assets!),
      // The sprite list is the shared draw resolver's (#515): each seat contributes
      // its own occupant's draws in the same back-to-front order the Canvas
      // baseline renders, so the lit view never borrows another fighter's art.
      sprites: arenaSlotPlan(fight, registry).order.flatMap(draw =>
        fighterSprites(fight[draw.slot], draw.worker, m, fight.time, fight.ending, reduced, draw.changing, flight(draw.slot), draw.rise, undefined, draw.character, registry)),
      shadows: [fight.player, fight.worker].map(f => ({ x: f.x, alpha: Math.max(.3, 1 - f.y / 300) })),
      lights: resolveLights(settings, fight.time, contact.light()),
      shake: baseline?.shakeOffset() ?? { x: 0, y: 0 }, debug: debugView, fighters,
    };
  }
  function draw(): void {
    frames++;
    if (!baseline || !overlay) { datasets(); return; }
    baseline.draw(fight, boxes);
    lit?.draw(litFrame());
    overlay.draw(fight, boxes);
    datasets();
    const on = settings.enabled && settings.point.intensity > 0;
    options.onFrame?.({
      time: tick * STEP, tick, paused, scenario, phase: fight.phase, remaining: fight.remaining,
      lineup: { p1: fight.match.p1, p2: fight.match.p2 },
      playerHp: fight.player.hp, workerHp: fight.worker.hp, playerMaxHp: fight.player.maxHp, workerMaxHp: fight.worker.maxHp,
      gl: glStats(), settings, marker: on ? { x: (settings.moving ? movingPoint(settings.point, fight.time) : settings.point).x, y: lightFloorY(settings.point.depth) } : null,
      contact: contact.level,
    });
  }
  function reset(next: LightingScenario, play = true): void {
    scenario = next;
    fight = createScenarioFight(scenario, lineup, registry);
    tick = 0; accumulator = 0; hold = 0; last = 0;
    paused = !play;
    contact.reset();
    baseline?.clear(); overlay?.clear();
    dirty = true;
  }
  /** The named fallback explanation: the seat's fighter resolves through the lab's own registry (#552). */
  function gapExplanation(gap: MissingRequirement, requested: LightingScenario): string {
    return `${fighterName(lineup[gap.seat], registry)} не владеет: ${abilityLabel(gap.ability)} — «${requested.label}» заменён нейтральным прогоном`;
  }
  /** Activation with the compatibility resolution (#515): the requested scenario runs only when the lineup can stage it. */
  function activate(next: LightingScenario): void {
    const gap = missingRequirements(lineup, next.requires, registry)[0];
    if (!gap) {
      lineupGap = null;
      reset(next, true);
      return;
    }
    lineupGap = gapExplanation(gap, next);
    reset(neutralScenario(), true);
  }
  function advance(dt: number): void {
    const full = durationTicks(scenario);
    if (tick >= full) {
      hold += dt;
      if (hold >= .5) reset(scenario, true);
      return;
    }
    accumulator += dt;
    let steps = 0;
    while (accumulator >= STEP && tick < full && steps < 12) { stepOnce(); accumulator -= STEP; steps++; }
    if (steps === 12) accumulator = 0;
    if (tick >= full) { hold = 0; accumulator = 0; }
    dirty = true;
  }
  function startLoop(): void {
    if (raf || disposed) return;
    loops++;
    last = 0;
    const loop = (now: number): void => {
      raf = requestAnimationFrame(loop);
      if (!last) last = now;
      const dt = Math.min(.1, Math.max(0, (now - last) / 1000));
      last = now;
      if (measuring) measureStamps.push(now);
      if (!paused) advance(dt);
      if (dirty) { draw(); dirty = false; }
    };
    raf = requestAnimationFrame(loop);
  }
  async function load(): Promise<void> {
    if (loading || disposed) return;
    loading = true;
    try {
      const started = performance.now();
      const [loaded, image] = await Promise.all([loadAssets(), loadBlank()]);
      if (disposed) return;
      const { maps, ms } = await buildNormalMaps(loaded);
      if (disposed) return;
      normalMapsMs = ms; loadMs = performance.now() - started; assets = loaded; blank = image;
      baseline = new FightRenderer(baselineCanvas, loaded, reduced, undefined, 1, registry);
      overlay = new FightRenderer(overlayCanvas, effectAssets(loaded, image), reduced, undefined, 1, registry);
      overlay.shadows = false;
      lit = new LitRenderer(litCanvas, loaded, maps, options.shaders);
      ready = true;
      reset(scenario, !paused);
      draw();
      startLoop();
      options.onReady?.();
    } catch (error) {
      if (disposed) return;
      options.onError?.(error instanceof Error ? error.message : 'Не удалось подготовить рисунки.');
    } finally { loading = false; }
  }
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    controller.abort();
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    lit?.dispose(); lit = undefined;
    baseline = undefined; overlay = undefined; clearedYard = undefined; assets = undefined;
    fight.events = [];
  }
  function pause(): void { if (!paused) { paused = true; last = 0; accumulator = 0; dirty = true; } }
  function resume(): void { if (paused) { paused = false; last = 0; accumulator = 0; } }
  function read2d(canvas: HTMLCanvasElement): Uint8ClampedArray {
    return canvas.getContext('2d')!.getImageData(0, 0, ARENA.width, ARENA.height).data;
  }
  /** Renders synchronously and reads back in the same task; the drawing buffer is not preserved between tasks. */
  function capture(view: CaptureView, debugView?: DebugView, options: { fighters?: boolean } = {}): Pixels {
    if (!baseline || !overlay) throw new Error('Лаборатория ещё не загружена.');
    const previous = debug;
    if (debugView) debug = debugView;
    try {
      if (view === 'baseline') { baseline.draw(fight, boxes); return read2d(baselineCanvas); }
      if (view === 'overlay') { overlay.draw(fight, boxes); return read2d(overlayCanvas); }
      lit?.draw(litFrame(debug, options.fighters ?? true));
      if (view === 'gl') return lit?.readPixels() ?? new Uint8Array(ARENA.width * ARENA.height * 4);
      overlay.draw(fight, boxes);
      scratchCtx.clearRect(0, 0, ARENA.width, ARENA.height);
      scratchCtx.drawImage(litCanvas, 0, 0); scratchCtx.drawImage(overlayCanvas, 0, 0);
      return scratchCtx.getImageData(0, 0, ARENA.width, ARENA.height).data;
    } finally { debug = previous; }
  }
  async function measure(seconds = 3, repeats = 20): Promise<MeasureResult> {
    const gl = lit, base = baseline, over = overlay, state = fight;
    if (!gl || !base || !over) throw new Error('Лаборатория ещё не загружена.');
    measureStamps = []; measuring = true;
    try {
      await new Promise<void>(resolve => {
        const wait = (): void => {
          const stamps = measureStamps;
          if (stamps.length >= 2 && stamps[stamps.length - 1] - stamps[0] >= seconds * 1000) resolve();
          else setTimeout(wait, 50);
        };
        wait();
      });
    } finally { measuring = false; }
    const intervals = summarize(measureStamps.slice(1).map((t, i) => t - measureStamps[i]));
    const time = (run: () => void): number[] => {
      const out: number[] = [];
      for (let i = 0; i < repeats; i++) { const start = performance.now(); run(); out.push(performance.now() - start); }
      return out;
    };
    return {
      renderer: gl.state.renderer, seconds: (measureStamps[measureStamps.length - 1] - measureStamps[0]) / 1000, intervals,
      baselineMs: summarize(time(() => { base.draw(state, boxes); sync2d(baselineCanvas); })),
      glMs: summarize(time(() => { gl.draw(litFrame(debug)); gl.finish(); })),
      litMs: summarize(time(() => { gl.draw(litFrame(debug)); gl.finish(); over.draw(state, boxes); sync2d(overlayCanvas); })),
    };
  }
  listen(document, 'visibilitychange', () => { if (document.hidden) pause(); });
  listen(window, 'blur', () => pause());
  listen(window, 'pagehide', () => dispose());
  if (media) listen(media, 'change', event => {
    reduced = (event as MediaQueryListEvent).matches;
    if (!assets || !blank) return;
    baseline = new FightRenderer(baselineCanvas, assets, reduced, undefined, 1, registry);
    overlay = new FightRenderer(overlayCanvas, effectAssets(assets, blank), reduced, undefined, 1, registry);
    overlay.shadows = false;
    dirty = true;
  });

  const lab: LightingLab = {
    load,
    dispose,
    get closed() { return disposed; },
    scenario(id): void {
      const next = scenarios.find(s => s.id === id);
      if (next) activate(next);
    },
    restart(): void { reset(scenario, true); },
    pause,
    resume,
    seek(seconds): void {
      paused = true; accumulator = 0; hold = 0;
      reset(scenario, false);
      const end = Math.max(0, Math.min(durationTicks(scenario), Math.round(seconds / STEP)));
      while (tick < end) stepOnce();
      dirty = true;
    },
    lineup: () => ({ ...lineup }),
    setLineup(next): void {
      lineup = { p1: next.p1, p2: next.p2 };
      // Resolve before activation or seek (#515): the requested scenario runs only when the lineup can stage it.
      activate(scenario);
    },
    missingCondition(): string | null { return lineupGap; },
    setLight(patch): void { settings = withLightChange(settings, patch); dirty = true; },
    light: () => settings,
    setBoxes(on): void { boxes = on; dirty = true; },
    setDebug(view): void { debug = view; dirty = true; },
    render(): void { draw(); dirty = false; },
    capture,
    stats: (): LabStats => ({ frames, loops, listeners: listeners + (lit?.state.listeners ?? 0), tick, time: tick * STEP, paused, scenario: scenario.id, gl: glStats(), normalMapsMs, loadMs, ready }),
    measure,
    fight: () => fight,
  };
  if (typeof window !== 'undefined') (window as unknown as { lightingLab?: LightingLab }).lightingLab = lab;
  datasets();
  if (typeof document !== 'undefined') void load();
  return lab;
}
