import '../lab-shell/lab-shell.css';
import './style.css';
import { createDeviceInput } from '../fight/device-input.ts';
import { idleInput, pauseFight, resumeFight, sessionOf, stepFight, type Fight, type GetupPolicy } from '../fight/model.ts';
import type { FightInput } from '../fight/control-input.ts';
import { FightRenderer, loadAssets } from '../fight/render.ts';
import { pad, padLayoutText, padStatusText } from '../input/gamepad.ts';
import { abilityLabel } from '../lab-common/ability-labels.ts';
import { DEFAULT_LINEUP, missingRequirements, type LabLineup } from '../lab-common/scenario-script.ts';
import { FIGHTERS, type FighterRegistry } from '../fight/fighters.ts';
import { fighterName } from '../fight/presentation.ts';
import { idleFallbackDrawData } from '../fight/boxer-animation.ts';
import { GETUP_DEFAULTS, STEP, arena, neutralScenario, scenarios, type LabFight, type Scenario, type Variant } from './scenarios.ts';

export interface GetupLabOptions {
  /** Contains the lab markup; defaults to `document`. */
  root?: ParentNode;
  /** The descriptor registry the lineup and every drawing resolve; defaults to the built-in one. */
  fighters?: FighterRegistry;
  /** The seated pair; defaults to the shipped matchup. */
  lineup?: LabLineup;
}

export interface GetupLab {
  pause(): void;
  resume(): void;
  /** Rebuilds both fights and advances without rendering to the given tick. */
  seek(tick: number): void;
  scenario(id: string): void;
  policy(policy: GetupPolicy): void;
  manual(enabled: boolean): void;
  /** PNG data URLs of the two panes, baseline first. */
  capture(): [string, string];
}

interface Counters { knockdown: boolean; ready: boolean; hits: number; blocks: number; whiffs: number; answer: 'none' | 'hit' | 'block' }
interface Pane { id: 'baseline' | 'experiment'; variant: Variant; canvas: HTMLCanvasElement; frame: HTMLElement; state: HTMLOutputElement; summary: HTMLElement; renderer?: FightRenderer; fight: Fight; lab: LabFight | null; counters: Counters }

/**
 * The get-up lab host: both panes stage the real get-up scenarios through the
 * selected registry, so a validated registry with its own fighters runs the
 * same pressure and preview paths as the shipped one (#560). The page entry
 * passes no option and keeps the built-in registry.
 */
export function createGetupLab(options: GetupLabOptions = {}): GetupLab {
  const root = options.root ?? document;
  const registry = options.fighters ?? FIGHTERS;
  const must = <T extends Element>(selector: string): T => {
    const node = root.querySelector<T>(selector);
    if (!node) throw new Error(`Не найден элемент: ${selector}`);
    return node;
  };
  const scenarioSelect = must<HTMLSelectElement>('#scenario');
  const lineupP1 = must<HTMLSelectElement>('#lineup-p1');
  const lineupP2 = must<HTMLSelectElement>('#lineup-p2');
  const lineupNote = must<HTMLElement>('#lineup-note');
  const playButton = must<HTMLButtonElement>('#play');
  const restartButton = must<HTMLButtonElement>('#restart');
  const retryButton = must<HTMLButtonElement>('#retry');
  const seek = must<HTMLInputElement>('#seek');
  const seekLabel = must<HTMLOutputElement>('#seek-label');
  const manualBox = must<HTMLInputElement>('#manual');
  const approvedBox = must<HTMLInputElement>('#approved');
  const baselineNote = must<HTMLElement>('#baseline-note');
  const swapButton = must<HTMLButtonElement>('#swap');
  const boxes = must<HTMLInputElement>('#boxes');
  const status = must<HTMLElement>('#status');
  const padPanel = must<HTMLElement>('#gamepad-panel');
  const padState = must<HTMLElement>('#gamepad-state');
  const range = (id: string): { input: HTMLInputElement; label: HTMLOutputElement } => ({ input: must<HTMLInputElement>(`#${id}`), label: must<HTMLOutputElement>(`#${id}-label`) });
  const params = { window: range('window'), max: range('max'), rise: range('rise') };
  const controller = new AbortController();
  const signal = controller.signal;

  let scenarioIndex = Math.max(0, scenarios.findIndex(s => s.id === new URLSearchParams(location.search).get('scenario')));
  let scenario: Scenario = scenarios[scenarioIndex]!;
  let lineup: LabLineup = options.lineup ?? DEFAULT_LINEUP;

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
   * cannot run the authored pressure script stays visible in the neutral
   * preview, and the note names the first missing condition.
   */
  function resolveScenario(next?: Scenario): void {
    if (next) scenario = next;
    const gap = missingRequirements(lineup, scenario.requires, registry)[0];
    if (!gap) {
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
  let policy: GetupPolicy = { ...GETUP_DEFAULTS };
  applyPolicyValues(policy);
  showPolicy();
  let manual = false;
  let swapped = false;
  let tick = 0;
  let accumulator = 0;
  let last = 0;
  let raf = 0;
  let paused = false;
  let ended = false;
  let dirty = true;
  let disposed = false;
  let showBoxes = false;
  let lastPadStatus = pad.snapshot.status;
  let padText = '';
  let assets: Awaited<ReturnType<typeof loadAssets>> | undefined;

  const device = createDeviceInput(must('#getup-lab'), signal, () => !paused && (manual || tick < durationTicks()));
  const panes: Pane[] = (['baseline', 'experiment'] as const).map(id => {
    const canvas = must<HTMLCanvasElement>(`#${id}`);
    return {
      id, variant: 'delayed' as Variant, canvas, frame: canvas.parentElement!, state: must<HTMLOutputElement>(`[data-state][for=${id}]`),
      summary: must<HTMLElement>(`.view:nth-child(${id === 'baseline' ? 1 : 2}) [data-summary]`),
      fight: arena('delayed', GETUP_DEFAULTS, lineup, 600, 900, false, registry), lab: null, counters: freshCounters(),
    };
  });

  function freshCounters(): Counters { return { knockdown: false, ready: false, hits: 0, blocks: 0, whiffs: 0, answer: 'none' }; }
  function readPolicy(): GetupPolicy {
    return { window: Number(params.window.input.value) / 1000, max: Number(params.max.input.value) / 1000, getup: Number(params.rise.input.value) / 1000 };
  }
  /** Mirrors a policy into the range controls; the catalog defaults and test hooks both go through it. */
  function applyPolicyValues(next: GetupPolicy): void {
    params.window.input.value = String(Math.round(next.window * 1000));
    params.max.input.value = String(Math.round(next.max * 1000));
    params.rise.input.value = String(Math.round(next.getup * 1000));
  }
  function showPolicy(): void {
    params.window.label.textContent = `${params.window.input.value} мс`;
    params.max.label.textContent = `${params.max.input.value} мс`;
    params.rise.label.textContent = `${params.rise.input.value} мс`;
  }
  function durationTicks(): number { return manual ? Number.POSITIVE_INFINITY : Math.round(scenario.duration / STEP); }
  /** Left: the pre-#143 wake-up (manual mode or the checkbox) or the adopted normal getup; right: the delayed getup. */
  function variantOf(pane: Pane): Variant {
    if (pane.id === 'experiment') return 'delayed';
    return manual || approvedBox.checked ? 'approved' : 'normal';
  }
  function build(): void {
    for (const pane of panes) {
      pane.variant = variantOf(pane);
      if (manual) { pane.fight = arena(pane.variant, policy, lineup, swapped ? 900 : 600, swapped ? 600 : 900, true, registry); pane.lab = null; }
      else { pane.lab = scenario.run(pane.variant, policy, lineup, registry); pane.fight = pane.lab.fight; }
      pane.counters = freshCounters();
      pane.renderer?.clear();
    }
  }
  function reset(play = true): void {
    tick = 0; accumulator = 0; last = 0; ended = false; paused = !play;
    device.clear();
    build();
    updatePanel();
    dirty = true;
  }
  function count(pane: Pane, lying: boolean): void {
    const p = pane.fight.player, c = pane.counters;
    if (!c.knockdown && !lying && p.reaction === 'down') c.knockdown = true;
    if (c.knockdown && !c.ready && p.reaction === null && p.stun <= 0) c.ready = true;
    for (const event of pane.fight.events) {
      if (event.type === 'hit' && event.target === 'player') c.hits++;
      if (event.type === 'block' && event.target === 'player') c.blocks++;
      if (event.type === 'miss' && event.target === 'worker' && c.knockdown) c.whiffs++;
      if (c.ready && c.answer === 'none' && event.target === 'worker' && (event.type === 'hit' || event.type === 'block')) c.answer = event.type;
    }
  }
  function stepOnce(render = true): void {
    // One device input per tick: in manual mode both fights receive the same presses.
    const shared: FightInput | null = manual ? device.input() : null;
    for (const pane of panes) {
      const lying = pane.fight.player.reaction === 'down';
      if (shared) sessionOf(pane.fight).stepFrame(shared);
      else stepFight(pane.fight, pane.lab!.tick() ?? idleInput(), STEP);
      count(pane, lying);
      if (render) { pane.renderer?.events(pane.fight.events, pane.fight); pane.renderer?.update(STEP); }
    }
    tick++;
  }
  function advance(dt: number): void {
    const full = durationTicks();
    if (tick >= full) { if (!ended) { ended = true; paused = true; updatePanel(); } return; }
    accumulator += dt;
    let steps = 0;
    while (accumulator >= STEP && tick < full && steps < 12) { stepOnce(true); accumulator -= STEP; steps++; }
    if (steps === 12) accumulator = 0;
    if (tick >= full) { ended = true; paused = true; accumulator = 0; }
    dirty = true;
  }
  function seekTo(target: number): void {
    paused = true; ended = false; accumulator = 0; last = 0; tick = 0;
    device.clear(); build();
    const end = Math.max(0, Math.min(durationTicks(), Math.round(target)));
    while (tick < end) stepOnce(false);
    ended = !manual && tick >= durationTicks();
    updatePanel(); dirty = true;
  }
  function stateText(pane: Pane): string {
    const p = pane.fight.player, state = pane.fight.getup.state;
    if (pane.fight.phase === 'ending') return 'ЗАВЕРШЕНИЕ';
    if (!state) {
      if (p.reaction === 'down') return p.y > 0 ? 'ПОЛЁТ' : `ЛЕЖИТ · оглушение ${p.stun.toFixed(2)} с`;
      if (p.reaction === 'guard' || p.blocking) return 'БЛОК';
      if (p.reaction) return 'ОГЛУШЁН';
      if (p.action) return 'АТАКА';
      return p.crouch ? 'ПРИСЯД' : 'ГОТОВ';
    }
    switch (state.phase) {
      case 'airborne': return 'ПОЛЁТ';
      case 'down': return `ЛЕЖИТ · окно ${Math.max(0, policy.window - (pane.fight.time - (state.landing ?? pane.fight.time))).toFixed(2)} с${state.armed ? ' · удержание запомнено' : ''}`;
      case 'delay': return `ЗАДЕРЖКА · до предела ${Math.max(0, (state.deadline ?? pane.fight.time) - pane.fight.time).toFixed(2)} с`;
      case 'getup': return `ПОДЪЁМ ${Math.round(state.progress * 100)}%`;
    }
  }
  function summaryText(pane: Pane): string {
    const c = pane.counters;
    return `после нокдауна: попадания ${c.hits} · блоки ${c.blocks} · промахи Рабочего ${c.whiffs} · ответ: ${c.answer === 'hit' ? 'попал' : c.answer === 'block' ? 'заблокирован' : '—'}`;
  }
  function updatePanel(): void {
    const time = tick * STEP;
    if (!manual) seek.value = String(Math.round(Math.min(1, tick / durationTicks()) * 1000));
    seekLabel.textContent = manual ? `${time.toFixed(2)} с · без лимита` : `${time.toFixed(2)} / ${scenario.duration.toFixed(2)} с`;
    playButton.textContent = paused ? 'ПРОДОЛЖИТЬ' : 'ПАУЗА';
    playButton.setAttribute('aria-pressed', String(paused));
    status.textContent = `${manual ? 'ручной ввод против AI' : scenario.label} · ${time.toFixed(2)} с · ${paused ? ended ? 'конец сценария' : 'пауза' : 'идёт'}${manual ? swapped ? ' · Боксёр справа' : ' · Боксёр слева' : ''}`;
    // The HUD names the seated fighters, so a registry change relabels both panes (#515).
    for (const node of root.querySelectorAll<HTMLElement>('[data-player-name]')) node.textContent = fighterName(panes[0]!.fight.match.p1, registry);
    for (const node of root.querySelectorAll<HTMLElement>('[data-worker-name]')) node.textContent = fighterName(panes[0]!.fight.match.p2, registry);
    for (const pane of panes) {
      const f = pane.fight, p = f.player, w = f.worker, state = f.getup.state, d = pane.canvas.dataset;
      const health = pane.frame.querySelectorAll<HTMLElement>('[data-player-health], [data-worker-health]');
      health[0]!.style.width = `${p.hp / p.maxHp * 100}%`; health[1]!.style.width = `${w.hp / w.maxHp * 100}%`;
      pane.frame.querySelector<HTMLElement>('[data-clock]')!.textContent = f.training.enabled ? '∞' : String(Math.ceil(f.remaining)).padStart(2, '0');
      pane.state.textContent = stateText(pane);
      pane.state.dataset.state = state?.phase ?? (p.reaction === 'down' ? 'down' : 'ready');
      pane.summary.textContent = summaryText(pane);
      d.ready = pane.renderer ? 'true' : 'false'; d.mode = pane.variant;
      d.time = (tick * STEP).toFixed(3); d.tick = String(tick); d.paused = String(paused); d.phase = f.phase;
      d.scenario = manual ? 'manual' : scenario.id; d.manual = String(manual); d.ended = String(ended);
      d.playerState = state?.phase ?? ''; d.playerReaction = p.reaction ?? ''; d.playerX = p.x.toFixed(2); d.playerY = p.y.toFixed(2);
      d.lineupP1 = f.match.p1; d.lineupP2 = f.match.p2;
      // The seated identity and the owned idle-fallback drawing (#560), the
      // same diagnostic contract the fight hosts keep, through this registry.
      for (const [prefix, fighter, character] of [['player', p, f.match.p1], ['worker', w, f.match.p2]] as const) {
        d[`${prefix}Character`] = character;
        const draw = idleFallbackDrawData(character, fighter, f.time, registry);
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
      d.playerHp = String(p.hp); d.playerGuard = p.guard.toFixed(1); d.playerFacing = String(p.facing); d.playerBlocking = String(p.blocking);
      d.playerCrouch = String(p.crouch); d.playerStun = p.stun.toFixed(3); d.playerAction = p.action?.kind ?? '';
      d.workerAction = w.action?.kind ?? ''; d.workerX = w.x.toFixed(2); d.workerHp = String(w.hp);
      d.armed = String(state?.armed ?? false); d.deadlineLeft = state?.deadline != null ? Math.max(0, state.deadline - f.time).toFixed(3) : '';
      d.rise = state?.phase === 'getup' ? state.progress.toFixed(3) : '';
      d.hits = String(pane.counters.hits); d.blocks = String(pane.counters.blocks); d.whiffs = String(pane.counters.whiffs); d.answer = pane.counters.answer;
      d.policy = pane.variant === 'approved' ? 'off' : `${policy.window}/${policy.max}/${policy.getup}`;
    }
  }
  function draw(): void {
    for (const pane of panes) pane.renderer?.draw(pane.fight, showBoxes);
    updatePanel();
  }
  function pause(): void {
    if (paused) return;
    paused = true; last = 0; accumulator = 0;
    for (const pane of panes) pauseFight(pane.fight);
    device.clear();
    updatePanel(); dirty = true;
  }
  function resume(): void {
    if (!paused || (ended && !manual)) return;
    paused = false; last = 0; accumulator = 0;
    for (const pane of panes) resumeFight(pane.fight);
    updatePanel();
  }
  function startLoop(): void {
    if (raf) return;
    const frame = (now: number): void => {
      raf = requestAnimationFrame(frame);
      if (!last) last = now;
      const dt = Math.min(.1, Math.max(0, (now - last) / 1000));
      last = now;
      const result = device.pollPad(!paused && (manual || tick < durationTicks()));
      if (padStatusText(result.snapshot) !== padText) { padText = padStatusText(result.snapshot); padState.textContent = padText; padPanel.dataset.state = result.snapshot.status; }
      if (result.pause) { if (paused) resume(); else pause(); }
      if (result.snapshot.status === 'disconnected' && lastPadStatus === 'ready') pause();
      lastPadStatus = result.snapshot.status;
      if (!paused) advance(dt);
      if (dirty) { draw(); dirty = false; }
    };
    raf = requestAnimationFrame(frame);
  }
  async function load(): Promise<void> {
    playButton.disabled = true; retryButton.hidden = true;
    status.textContent = 'Готовим двор и бойцов.';
    try {
      assets = await loadAssets();
      if (disposed) return;
      for (const pane of panes) pane.renderer = new FightRenderer(pane.canvas, assets, matchMedia('(prefers-reduced-motion: reduce)').matches, undefined, undefined, registry);
      showPolicy();
      reset(true);
      startLoop();
      playButton.disabled = false;
      dirty = true;
    } catch (error) {
      if (disposed) return;
      status.textContent = `${error instanceof Error ? error.message : 'Не удалось подготовить рисунки.'} Нажмите «Повторить загрузку».`;
      retryButton.hidden = false; playButton.disabled = true;
      for (const pane of panes) pane.canvas.dataset.ready = 'false';
    }
  }
  function syncNotes(): void {
    baselineNote.textContent = manual || approvedBox.checked ? 'прежний бой: правило выключено, подъём в обычный момент' : 'принятый бой: правило включено, ↓ не держится';
  }
  function setManual(enabled: boolean): void {
    manual = enabled;
    manualBox.checked = enabled; approvedBox.disabled = enabled; scenarioSelect.disabled = enabled; swapButton.hidden = !enabled; seek.disabled = enabled;
    syncNotes();
    reset(true);
  }

  for (const s of scenarios) {
    const option = document.createElement('option');
    option.value = s.id; option.textContent = s.label;
    scenarioSelect.append(option);
  }
  scenarioSelect.value = scenario.id;
  resolveScenario();
  padPanel.querySelector('.gamepad-layout')!.textContent = padLayoutText();
  syncNotes();

  scenarioSelect.addEventListener('change', () => {
    const wanted = scenarios.find(s => s.id === scenarioSelect.value);
    if (!wanted) return;
    // Resolve before activation: an incompatible pressure script falls back to the neutral preview (#515).
    resolveScenario(wanted);
    reset(true);
  }, { signal });
  /** A registry pick resolves the selected scenario before the rebuild (#515). */
  function applyLineup(): void {
    lineup = { p1: lineupP1.value, p2: lineupP2.value };
    resolveScenario();
    reset(true);
  }
  lineupP1.addEventListener('change', applyLineup, { signal });
  lineupP2.addEventListener('change', applyLineup, { signal });
  playButton.addEventListener('click', () => { if (paused) { if (ended && !manual) reset(true); else resume(); } else pause(); }, { signal });
  restartButton.addEventListener('click', () => { reset(true); dirty = true; }, { signal });
  seek.addEventListener('input', () => { seekTo(Number(seek.value) / 1000 * durationTicks()); }, { signal });
  manualBox.addEventListener('change', () => setManual(manualBox.checked), { signal });
  approvedBox.addEventListener('change', () => { syncNotes(); reset(!paused); dirty = true; }, { signal });
  swapButton.addEventListener('click', () => { swapped = !swapped; reset(true); dirty = true; }, { signal });
  for (const { input } of Object.values(params)) input.addEventListener('input', () => { policy = readPolicy(); showPolicy(); reset(!paused); dirty = true; }, { signal });
  boxes.addEventListener('change', () => { showBoxes = boxes.checked; updatePanel(); dirty = true; }, { signal });
  retryButton.addEventListener('click', () => { void load(); }, { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); }, { signal });
  window.addEventListener('blur', () => pause(), { signal });
  window.addEventListener('pagehide', () => { disposed = true; controller.abort(); if (raf) cancelAnimationFrame(raf); raf = 0; }, { signal });

  const lab: GetupLab = {
    pause, resume,
    seek: seekTo,
    scenario(id) {
      const index = scenarios.findIndex(s => s.id === id);
      if (index < 0) return;
      // The API path resolves like the picker: an incompatible request lands on the neutral preview (#515).
      resolveScenario(scenarios[index]!);
      scenarioSelect.value = scenario.id;
      reset(true);
    },
    policy(next) {
      applyPolicyValues(next);
      policy = next; showPolicy(); reset(true);
    },
    manual: setManual,
    capture: () => [panes[0]!.canvas.toDataURL('image/png'), panes[1]!.canvas.toDataURL('image/png')],
  };
  (window as unknown as { getupLab?: GetupLab }).getupLab = lab;
  void load();
  return lab;
}
