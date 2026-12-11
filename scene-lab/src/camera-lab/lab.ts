import '../lab-shell/lab-shell.css';
import './style.css';
import { stepFight } from '../fight/model.ts';
import { FightRenderer, identityView, loadAssets } from '../fight/render.ts';
import {
  cameraView, fitCamera, identityCamera, updateCamera, visibleWorld,
  type CameraSettings, type CameraState,
} from '../fight/camera.ts';
import { durationTicks, STEP, appliesAt, createScenarioFight, DEFAULT_LINEUP, missingRequirements, scriptedInput, type LabLineup } from '../lab-common/scenario-script.ts';
import { FIGHTERS, type FighterRegistry } from '../fight/fighters.ts';
import { fighterName } from '../fight/presentation.ts';
import { idleFallbackDrawData } from '../fight/boxer-animation.ts';
import { abilityLabel } from '../lab-common/ability-labels.ts';
import { neutralScenario, scenarios, type CameraScenario } from './scenarios.ts';

export interface CameraLabOptions {
  /** Contains the lab markup; defaults to `document`. */
  root?: ParentNode;
  /** The descriptor registry the lineup and every drawing resolve; defaults to the built-in one. */
  fighters?: FighterRegistry;
  /** The seated pair; defaults to the shipped matchup. */
  lineup?: LabLineup;
}

export interface CameraLab {
  pause(): void;
  resume(): void;
  /** Rebuilds the fight and advances without rendering to the given tick. */
  seek(tick: number): void;
  scenario(id: string): void;
  lineup(): LabLineup;
  setLineup(next: LabLineup): void;
  /** Live model for read-only checks. */
  fight(): ReturnType<typeof createScenarioFight>;
  /** PNG data URLs of the two panes, baseline first. */
  capture(): [string, string];
}

/**
 * The camera lab host: one scripted fight drives the fixed baseline and the
 * experimental camera pane. The registry is a host option, so a validated
 * registry with its own fighters stages and draws the selected pair exactly
 * like the shipped one (#517); the page entry passes no option and keeps the
 * built-in registry.
 */
export function createCameraLab(options: CameraLabOptions = {}): CameraLab {
  const root = options.root ?? document;
  const registry = options.fighters ?? FIGHTERS;
  const must = <T extends Element>(selector: string): T => {
    const node = root.querySelector<T>(selector);
    if (!node) throw new Error(`Не найден элемент: ${selector}`);
    return node;
  };

  const baselineCanvas = must<HTMLCanvasElement>('#baseline');
  const cameraCanvas = must<HTMLCanvasElement>('#camera');
  const scenarioSelect = must<HTMLSelectElement>('#scenario');
  const lineupP1 = must<HTMLSelectElement>('#lineup-p1');
  const lineupP2 = must<HTMLSelectElement>('#lineup-p2');
  const lineupNote = must<HTMLElement>('#lineup-note');
  const playButton = must<HTMLButtonElement>('#play');
  const restartButton = must<HTMLButtonElement>('#restart');
  const baselineButton = must<HTMLButtonElement>('#to-baseline');
  const retryButton = must<HTMLButtonElement>('#retry');
  const seek = must<HTMLInputElement>('#seek');
  const seekLabel = must<HTMLOutputElement>('#seek-label');
  const zoom = must<HTMLInputElement>('#zoom');
  const zoomLabel = must<HTMLOutputElement>('#zoom-label');
  const inertia = must<HTMLInputElement>('#inertia');
  const inertiaLabel = must<HTMLOutputElement>('#inertia-label');
  const boxes = must<HTMLInputElement>('#boxes');
  const status = must<HTMLElement>('#status');
  const baselineScale = must<HTMLElement>('#baseline-scale');
  const baselineWindow = must<HTMLElement>('#baseline-window');
  const cameraScale = must<HTMLElement>('#camera-scale');
  const cameraWindow = must<HTMLElement>('#camera-window');
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const controller = new AbortController();
  const signal = controller.signal;

  let reduced = media.matches;
  let showBoxes = false;
  let scenarioIndex = Math.max(0, scenarios.findIndex(s => s.id === new URLSearchParams(location.search).get('scenario')));
  let scenario: CameraScenario = scenarios[scenarioIndex]!;
  let lineup: LabLineup = options.lineup ?? DEFAULT_LINEUP;
  let fight = createScenarioFight(scenario, lineup, registry);

  for (const select of [lineupP1, lineupP2]) {
    for (const id of registry.ids) {
      const option = document.createElement('option');
      option.value = id; option.textContent = fighterName(id, registry);
      select.append(option);
    }
  }
  lineupP1.value = lineup.p1; lineupP2.value = lineup.p2;

  /**
   * One compatibility pass before activation or seek (#515): a lineup that
   * cannot run the authored beats stays visible in the neutral scenario, and
   * the note names the first missing condition instead of letting the fighter
   * stand idle behind his ability gate.
   */
  function resolveScenario(next?: CameraScenario): void {
    if (next) scenario = next;
    const gap = missingRequirements(lineup, scenario.requires, registry)[0];
    if (!gap) {
      scenarioIndex = scenarios.findIndex(s => s.id === scenario.id);
      lineupNote.hidden = true;
      lineupNote.textContent = '';
      return;
    }
    lineupNote.textContent = `${fighterName(lineup[gap.seat], registry)} не владеет: ${abilityLabel(gap.ability)} — «${scenario.label}» заменён нейтральным прогоном.`;
    lineupNote.hidden = false;
    scenario = neutralScenario();
    scenarioIndex = scenarios.findIndex(s => s.id === scenario.id);
    scenarioSelect.value = scenario.id;
  }
  let settings: CameraSettings = { maxZoom: Number(zoom.value) / 100, inertia: Number(inertia.value) / 1000 };
  let camera: CameraState = reduced ? identityCamera() : fitCamera(fight, settings.maxZoom);
  let tick = 0;
  let accumulator = 0;
  let hold = 0;
  let last = 0;
  let raf = 0;
  let paused = false;
  let dirty = true;
  let disposed = false;
  let frames = 0;
  let assets: Awaited<ReturnType<typeof loadAssets>> | undefined;
  let baselineRenderer: FightRenderer | undefined;
  let cameraRenderer: FightRenderer | undefined;

  const clampTick = (target: number): number => Math.max(0, Math.min(durationTicks(scenario), Math.round(target)));

  for (const s of scenarios) {
    const option = document.createElement('option');
    option.value = s.id; option.textContent = s.label;
    scenarioSelect.append(option);
  }
  scenarioSelect.value = scenario.id;
  resolveScenario();

  function createRenderers(assets: Awaited<ReturnType<typeof loadAssets>>): void {
    baselineRenderer = new FightRenderer(baselineCanvas, assets, reduced, undefined, undefined, registry);
    cameraRenderer = new FightRenderer(cameraCanvas, assets, reduced, undefined, undefined, registry);
  }

  function syncCamera(): void {
    camera = reduced ? identityCamera() : fitCamera(fight, settings.maxZoom);
  }

  function resetSimulation(index = scenarioIndex, play = true): void {
    scenarioIndex = index;
    scenario = scenarios[index] ?? scenarios[0]!;
    scenarioSelect.value = scenario.id;
    fight = createScenarioFight(scenario, lineup, registry);
    tick = 0; accumulator = 0; hold = 0; last = 0;
    paused = !play;
    syncCamera();
    baselineRenderer?.clear(); cameraRenderer?.clear();
    updatePanel();
    dirty = true;
  }

  function feedEvents(update: boolean): void {
    for (const renderer of [baselineRenderer, cameraRenderer]) {
      renderer?.events(fight.events, fight);
      if (update) renderer?.update(STEP);
    }
  }

  function stepOnce(render = true): void {
    for (const beat of appliesAt(scenario, tick)) beat.apply?.(fight);
    stepFight(fight, scriptedInput(scenario, tick), STEP);
    if (render) feedEvents(true);
    tick++;
    camera = updateCamera(camera, fight, settings, STEP, reduced);
  }

  function seekTo(target: number): void {
    if (!baselineRenderer || !cameraRenderer) return;
    paused = true;
    accumulator = 0; hold = 0;
    fight = createScenarioFight(scenario, lineup, registry);
    tick = 0; syncCamera();
    baselineRenderer.clear(); cameraRenderer.clear();
    const end = clampTick(target);
    while (tick < end) stepOnce(false);
    updatePanel();
    dirty = true;
  }

  function advance(dt: number): void {
    const full = durationTicks(scenario);
    if (tick >= full) {
      hold += dt;
      if (hold >= .5) { resetSimulation(scenarioIndex, true); }
      return;
    }
    accumulator += dt;
    let steps = 0;
    while (accumulator >= STEP && tick < full && steps < 12) {
      stepOnce(true);
      accumulator -= STEP;
      steps++;
    }
    if (steps === 12) accumulator = 0;
    if (tick >= full) { hold = 0; accumulator = 0; }
    dirty = true;
  }

  function stateAttributes(canvas: HTMLCanvasElement, view: CameraState, label: string): void {
    const d = canvas.dataset;
    d.mode = label;
    d.ready = baselineRenderer && cameraRenderer ? 'true' : 'false';
    d.time = (tick * STEP).toFixed(3);
    d.tick = String(tick);
    d.paused = String(paused);
    d.scenario = scenario.id;
    d.phase = fight.phase;
    d.scale = view.scale.toFixed(4);
    d.left = view.left.toFixed(3);
    d.top = view.top.toFixed(3);
    d.playerX = fight.player.x.toFixed(2); d.playerY = fight.player.y.toFixed(2);
    d.workerX = fight.worker.x.toFixed(2); d.workerY = fight.worker.y.toFixed(2);
    d.playerFacing = String(fight.player.facing); d.workerFacing = String(fight.worker.facing);
    d.playerHp = String(fight.player.hp); d.workerHp = String(fight.worker.hp);
    d.playerAction = fight.player.action?.kind ?? ''; d.workerAction = fight.worker.action?.kind ?? '';
    d.boxes = String(showBoxes); d.frames = String(frames);
    d.lineupP1 = fight.match.p1; d.lineupP2 = fight.match.p2;
    // The seated identity and the owned idle-fallback drawing (#560): the same
    // diagnostic contract the fight hosts keep, resolved through this registry.
    for (const [prefix, seat, fighter] of [['player', 'p1', fight.player], ['worker', 'p2', fight.worker]] as const) {
      const character = fight.match[seat];
      d[`${prefix}Character`] = character;
      const draw = idleFallbackDrawData(character, fighter, fight.time, registry);
      if (draw) {
        d[`${prefix}IdleCel`] = draw.idleCel === null ? '' : String(draw.idleCel);
        d[`${prefix}WalkCel`] = draw.walkCel === null ? '' : String(draw.walkCel);
        d[`${prefix}StateCel`] = draw.stateCel === null ? '' : String(draw.stateCel);
        d[`${prefix}Pose`] = String(draw.pose);
      } else {
        delete d[`${prefix}IdleCel`];
        delete d[`${prefix}WalkCel`];
        delete d[`${prefix}StateCel`];
        delete d[`${prefix}Pose`];
      }
    }
    const visible = visibleWorld(view);
    d.visibleLeft = visible.left.toFixed(2); d.visibleTop = visible.top.toFixed(2);
    d.visibleRight = visible.right.toFixed(2); d.visibleBottom = visible.bottom.toFixed(2);
  }

  function updatePanel(): void {
    const total = scenario.duration;
    const time = tick * STEP;
    const shown = Math.min(1, tick / durationTicks(scenario));
    seek.value = String(Math.round(shown * 1000));
    seekLabel.textContent = `${time.toFixed(2)} / ${total.toFixed(2)} с`;
    playButton.textContent = paused ? 'ПРОДОЛЖИТЬ' : 'ПАУЗА';
    playButton.setAttribute('aria-pressed', String(paused));
    zoomLabel.textContent = `×${settings.maxZoom.toFixed(2)}`;
    inertiaLabel.textContent = `${Math.round(settings.inertia * 1000)} мс`;
    status.textContent = `${scenario.label} · ${time.toFixed(2)} / ${total.toFixed(2)} с · ${paused ? 'пауза' : 'идёт'}${reduced ? ' · уменьшенное движение: baseline' : ''}`;
    // The HUD names the seated fighters, so a registry change relabels both panes (#515).
    for (const node of root.querySelectorAll<HTMLElement>('[data-player-name]')) node.textContent = fighterName(fight.match.p1, registry);
    for (const node of root.querySelectorAll<HTMLElement>('[data-worker-name]')) node.textContent = fighterName(fight.match.p2, registry);
    for (const node of root.querySelectorAll<HTMLElement>('[data-player-health]')) node.style.width = `${fight.player.hp / fight.player.maxHp * 100}%`;
    for (const node of root.querySelectorAll<HTMLElement>('[data-worker-health]')) node.style.width = `${fight.worker.hp / fight.worker.maxHp * 100}%`;
    for (const node of root.querySelectorAll<HTMLElement>('[data-clock]')) node.textContent = String(Math.ceil(fight.remaining)).padStart(2, '0');
    const ended = !!fight.ending && fight.ending.stage !== 'fall';
    for (const node of root.querySelectorAll<HTMLElement>('[data-ko]')) node.hidden = !ended;
    const base = identityCamera();
    stateAttributes(baselineCanvas, base, 'baseline');
    stateAttributes(cameraCanvas, reduced ? identityCamera() : camera, 'camera');
    baselineScale.textContent = '×1.000';
    baselineWindow.textContent = 'окно 0,0 · 1600 × 900';
    const live = reduced ? identityCamera() : camera;
    const view = visibleWorld(live);
    cameraScale.textContent = `×${live.scale.toFixed(3)}`;
    cameraWindow.textContent = `окно ${view.left.toFixed(0)},${view.top.toFixed(0)} · ${(view.right - view.left).toFixed(0)} × ${(view.bottom - view.top).toFixed(0)}`;
  }

  function draw(): void {
    if (!baselineRenderer || !cameraRenderer) return;
    baselineRenderer.draw(fight, showBoxes, identityView());
    cameraRenderer.draw(fight, showBoxes, reduced ? identityView() : cameraView(camera));
    frames++;
    updatePanel();
  }

  function startLoop(): void {
    if (raf) return;
    last = 0;
    const frame = (now: number): void => {
      raf = requestAnimationFrame(frame);
      if (!last) last = now;
      const dt = Math.min(.1, Math.max(0, (now - last) / 1000));
      last = now;
      if (!paused) advance(dt);
      if (dirty) { draw(); dirty = false; }
    };
    raf = requestAnimationFrame(frame);
  }

  function pause(): void {
    if (paused) return;
    paused = true; last = 0; accumulator = 0;
    updatePanel();
    dirty = true;
  }

  function resume(): void {
    if (!paused) return;
    paused = false; last = 0; accumulator = 0;
    updatePanel();
  }

  async function load(): Promise<void> {
    playButton.disabled = true; retryButton.hidden = true;
    status.textContent = 'Готовим двор и бойцов.';
    try {
      assets = await loadAssets();
      if (disposed) return;
      createRenderers(assets);
      resetSimulation(scenarioIndex, true);
      startLoop();
      playButton.disabled = false;
      dirty = true;
    } catch (error) {
      if (disposed) return;
      const message = error instanceof Error ? error.message : 'Не удалось подготовить рисунки.';
      status.textContent = `${message} Нажмите «Повторить загрузку».`;
      retryButton.hidden = false;
      playButton.disabled = true;
      baselineCanvas.dataset.ready = 'false'; cameraCanvas.dataset.ready = 'false';
    }
  }

  scenarioSelect.addEventListener('change', () => {
    const wanted = scenarios.find(s => s.id === scenarioSelect.value);
    if (!wanted) return;
    // Resolve before activation: an incompatible authored scenario falls back to the neutral preview (#515).
    resolveScenario(wanted);
    resetSimulation(scenarioIndex, true);
  }, { signal });
  /** A registry pick resolves the selected scenario before the rebuild (#515). */
  function applyLineup(): void {
    lineup = { p1: lineupP1.value, p2: lineupP2.value };
    resolveScenario();
    resetSimulation(scenarioIndex, true);
  }
  lineupP1.addEventListener('change', applyLineup, { signal });
  lineupP2.addEventListener('change', applyLineup, { signal });
  playButton.addEventListener('click', () => { if (paused) resume(); else pause(); }, { signal });
  restartButton.addEventListener('click', () => { resetSimulation(scenarioIndex, true); dirty = true; }, { signal });
  baselineButton.addEventListener('click', () => {
    zoom.value = '100'; inertia.value = '0';
    settings = { maxZoom: 1, inertia: 0 };
    syncCamera(); updatePanel(); dirty = true;
  }, { signal });
  seek.addEventListener('input', () => { seekTo(Number(seek.value) / 1000 * durationTicks(scenario)); }, { signal });
  zoom.addEventListener('input', () => {
    settings = { ...settings, maxZoom: Math.max(1, Number(zoom.value) / 100) };
    syncCamera(); updatePanel(); dirty = true;
  }, { signal });
  inertia.addEventListener('input', () => {
    settings = { ...settings, inertia: Math.max(0, Number(inertia.value) / 1000) };
    updatePanel(); dirty = true;
  }, { signal });
  boxes.addEventListener('change', () => { showBoxes = boxes.checked; updatePanel(); dirty = true; }, { signal });
  retryButton.addEventListener('click', () => { void load(); }, { signal });
  media.addEventListener('change', event => {
    reduced = event.matches;
    if (assets) createRenderers(assets);
    syncCamera();
    updatePanel(); dirty = true;
  }, { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); }, { signal });
  window.addEventListener('blur', () => pause(), { signal });
  window.addEventListener('pagehide', () => {
    disposed = true;
    controller.abort();
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }, { signal });

  void load();

  return {
    pause,
    resume,
    seek: seekTo,
    scenario(id) {
      const wanted = scenarios.find(s => s.id === id);
      if (wanted) {
        resolveScenario(wanted);
        resetSimulation(scenarioIndex, true);
      }
    },
    lineup: () => ({ ...lineup }),
    setLineup(next) {
      lineup = { p1: next.p1, p2: next.p2 };
      lineupP1.value = lineup.p1; lineupP2.value = lineup.p2;
      applyLineup();
    },
    fight: () => fight,
    capture: () => [baselineCanvas.toDataURL('image/png'), cameraCanvas.toDataURL('image/png')],
  };
}
