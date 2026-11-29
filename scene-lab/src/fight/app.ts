import { commandState } from './commands.ts';
import { mountTraining } from './training.ts';
import { mountPractice } from './practice.ts';
import { celAt } from './moves.ts';
import { neutralDirections, pad, padLayoutText, padStatusText, type PadSnapshot } from '../input/gamepad.ts';
import { createPadNavigation, visibleFocusables } from '../input/pad-nav.ts';
import { PadFightInput, padHeldButtons, type PadFightButton } from './pad-input.ts';
import { applyDomTranslations, changeLocale, i18n, onLocaleChange } from '../i18n/index.ts';
import {
  createFight, directionFrame, endingTiming, idleInput, pauseFight, resumeFight, startFight, stepFight,
  type Attack, type Difficulty, type Input, type InputEvent, type Outcome, type Phase, type PressButton,
} from './model.ts';
import { FightAudio, FightRenderer, loadAssets } from './render.ts';
import { resultActions } from './result.ts';

type Button = Exclude<keyof Input, 'attackPressed' | 'attackPresses' | 'events'>;

export interface FightAppOptions {
  /** Element or document that contains the fight markup. Defaults to `document`. */
  root?: ParentNode;
  /** Standalone page wiring: difficulty select, training, internal retry and next-scene link. */
  page?: boolean;
  /** Practice page: mount the lesson harness, its picker and quick retry instead of training. */
  practice?: boolean;
  /** Standalone start button label after the art has loaded. */
  startLabel?: string;
  difficulty?: Difficulty;
  /** Shared game sound setting; applied to fight audio on start and change. */
  soundEnabled?: boolean;
  onReady?: () => void;
  onError?: (message: string) => void;
  onPause?: () => void;
  onResume?: () => void;
  /** Fired once, only after fall, K.O. and fade have shown the result screen. */
  onResult?: (outcome: Outcome) => void;
  /** Win result: the player confirmed continuing the story. */
  onContinue?: () => void;
  /** Loss or draw result: the host launches a fresh fight (new token in the flow). */
  onRetry?: () => void;
  /** Error or loss/draw result: the host returns to the menu. */
  onQuit?: () => void;
}

export interface FightApp {
  readonly phase: Phase;
  readonly soundEnabled: boolean;
  readonly closed: boolean;
  /** Animation frames run; diagnostics for lifecycle checks. */
  readonly frames: number;
  load(): Promise<void>;
  start(): void;
  pause(): void;
  resume(): void;
  retry(): void;
  setSound(enabled: boolean): void;
  close(): void;
}

interface Trainer {
  frozen(): boolean;
  speed(): number;
  refresh(): void;
  reset(): void;
}

const noTraining: Trainer = { frozen: () => false, speed: () => 1, refresh: () => undefined, reset: () => undefined };

const bindings: Record<string, Button> = {
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', KeyS: 'down', ArrowDown: 'down',
  KeyW: 'up', ArrowUp: 'up', Space: 'jump', KeyJ: 'light', KeyK: 'heavy', KeyL: 'block', KeyU: 'dodge',
  KeyN: 'leadKick', KeyM: 'rearKick',
};
const directionButtons = new Set<Button>(['left', 'right', 'down', 'up', 'block']);
const attackButtons = new Set<Button>(['light', 'heavy', 'leadKick', 'rearKick']);
const directButtons = new Set<Button>(['long', 'overhand', 'backfist', 'ram', 'counter', 'doublePiston', 'heelSlide', 'crouchKick', 'crouchSweep']);

export function createFightApp(options: FightAppOptions = {}): FightApp {
  const root = options.root ?? document;
  const page = options.page ?? false;
  const query = <T extends HTMLElement>(id: string): T | null => root.querySelector<T>(`#${id}`);
  const required = <T extends HTMLElement>(id: string): T => {
    const node = query<T>(id);
    if (!node) throw new Error(`Missing fight element: ${id}`);
    return node;
  };
  const setText = (id: string, value: string): void => {
    const node = query(id);
    if (node) node.textContent = value;
  };

  const canvas = required<HTMLCanvasElement>('arena');
  const startButton = query<HTMLButtonElement>('start');
  const pauseButton = query<HTMLButtonElement>('pause');
  const difficulty = query<HTMLSelectElement>('difficulty');
  const overlay = query('overlay');
  const hitboxes = query<HTMLInputElement>('hitboxes');
  const soundButton = query<HTMLButtonElement>('sound');
  const fullscreenButton = query<HTMLButtonElement>('fullscreen');
  const trainingMode = query<HTMLInputElement>('training-mode');
  const trainingDummy = query<HTMLSelectElement>('training-dummy');
  const continueButton = query<HTMLButtonElement>('fight-continue');
  const quitButton = query<HTMLButtonElement>('fight-quit');
  const loadQuit = query<HTMLButtonElement>('load-quit');
  const nextScene = query<HTMLElement>('next-scene');
  const pauseRestart = query<HTMLButtonElement>('pause-restart');
  const audio = new FightAudio();
  const controller = new AbortController();
  const signal = controller.signal;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const keys = new Map<string, Button>();
  const pointers = new Map<number, { action: Button; button: HTMLButtonElement }>();
  const padInput = new PadFightInput(pad);
  let fight = createFight(options.difficulty ?? 'street');
  let soundEnabled = options.soundEnabled ?? false;
  let renderer: FightRenderer | undefined;
  let training: Trainer = noTraining;
  let lastPhase: Phase | undefined;
  let lastDrawPhase: Phase | undefined;
  let accumulator = 0;
  let lastFrame = 0;
  let loading = false;
  let closed = false;
  let frames = 0;
  let raf = 0;
  let pendingJump = false;
  let pendingDodge = false;
  let pendingEvents: InputEvent[] = [];
  let padHeld = new Set<PadFightButton>();
  let padDirections = neutralDirections();
  let lastPadStatus = pad.snapshot.status;
  let padText = '';

  if (!page) {
    const container = root instanceof HTMLElement ? root : document.body;
    container.classList.add('fight-embedded');
    soundButton?.setAttribute('hidden', '');
    trainingMode?.closest('label')?.setAttribute('hidden', '');
    query('training-panel')?.setAttribute('hidden', '');
    hitboxes?.closest('label')?.setAttribute('hidden', '');
    pauseRestart?.setAttribute('hidden', '');
    query('fight-lang-ru')?.setAttribute('hidden', '');
    query('fight-lang-en')?.setAttribute('hidden', '');
    if (loadQuit) loadQuit.hidden = false;
  }
  const showSound = (): void => {
    if (!soundButton) return;
    soundButton.textContent = soundEnabled ? i18n.t('common:sound.template', { state: i18n.t('common:sound.on') }) : i18n.t('common:sound.template', { state: i18n.t('common:sound.off') });
    soundButton.setAttribute('aria-pressed', String(soundEnabled));
  };
  showSound();
  const layout = query('gamepad-layout');
  if (layout) layout.textContent = padLayoutText();

  function releasePointers(): void {
    for (const [id, held] of pointers) {
      try { held.button.releasePointerCapture(id); } catch { /* Capture already released. */ }
    }
    pointers.clear();
    root.querySelectorAll('.touch-controls .active').forEach(button => button.classList.remove('active'));
  }
  function clearInput(): void {
    keys.clear();
    releasePointers();
    pendingJump = false;
    pendingDodge = false;
    pendingEvents = [];
    padHeld = new Set();
    padDirections = neutralDirections();
    pad.suppressHeld();
    fight.commands = commandState();
    fight.comboQueue = [];
    fight.buffered = null;
    fight.held = idleInput();
  }
  function padInputHeld(): Input {
    const held = idleInput();
    for (const action of padHeld) held[action] = true;
    held.left = padDirections.left; held.right = padDirections.right;
    held.up = padDirections.up; held.down = padDirections.down;
    return held;
  }
  function keyboardInput(): Input {
    const held = idleInput();
    for (const key of [...keys.values(), ...Array.from(pointers.values(), pointer => pointer.action)]) held[key] = true;
    return held;
  }
  function input(): Input {
    const current = keyboardInput();
    const fromPad = padInputHeld();
    for (const key of ['left', 'right', 'down', 'block', 'light', 'heavy', 'leadKick', 'rearKick'] as const) {
      if (fromPad[key]) current[key] = true;
    }
    current.up = !!current.up || padDirections.up;
    current.jump = pendingJump; pendingJump = false;
    current.dodge = pendingDodge; pendingDodge = false;
    current.events = pendingEvents; pendingEvents = [];
    return current;
  }
  function heldInput(): Input {
    const held = keyboardInput();
    const fromPad = padInputHeld();
    for (const key of ['left', 'right', 'down', 'up', 'block', 'light', 'heavy', 'leadKick', 'rearKick', 'jump', 'dodge'] as const) {
      if (fromPad[key]) held[key] = true;
    }
    return held;
  }
  function sourceHeld(action: Button | PadFightButton): boolean {
    for (const key of keys.values()) if (key === action) return true;
    for (const pointer of pointers.values()) if (pointer.action === action) return true;
    return false;
  }
  function pressLimitReached(): boolean {
    return pendingEvents.filter(event => event.type !== 'directions').length >= 3;
  }
  function noteDirections(): void {
    pendingEvents.push({ type: 'directions', frame: directionFrame(heldInput()) });
  }
  function notePress(button: PressButton): void {
    if (pressLimitReached()) return;
    noteDirections();
    pendingEvents.push({ type: 'press', button });
  }
  function noteAttack(kind: Attack): void {
    if (pressLimitReached()) return;
    noteDirections();
    pendingEvents.push({ type: 'attack', kind });
  }
  function noteBinding(action: Button, duplicate = false): void {
    if (action === 'jump') { if (!duplicate) pendingJump = true; }
    else if (action === 'dodge') { if (!duplicate) pendingDodge = true; }
    else if (directionButtons.has(action)) noteDirections();
    else if (attackButtons.has(action)) { if (!duplicate) notePress(action as PressButton); }
    else if (directButtons.has(action)) noteAttack(action as Attack);
  }
  function padDuplicate(action: Button): boolean {
    return padHeld.has(action as PadFightButton);
  }
  const rootElement = root instanceof HTMLElement ? root : document.body;
  const overlayNav = createPadNavigation({
    items: () => {
      const card = overlayCard();
      return card ? visibleFocusables(card) : [];
    },
    back: () => visibleFocusables(rootElement).find(element => element.hasAttribute('data-pad-back')) ?? null,
  });
  let overlayOpen = false;
  function overlayCard(): HTMLElement | null {
    if (fight.phase === 'paused') return query('pause-card');
    if (fight.phase === 'menu') return query('intro-card');
    if (fight.phase === 'win' || fight.phase === 'loss' || fight.phase === 'draw') return query('result-card');
    return null;
  }
  function pollPad(now: number): void {
    const result = padInput.poll(sourceHeld);
    const snapshot = result.snapshot;
    padHeld = padHeldButtons(snapshot.actions);
    padDirections = result.directions;
    updatePadPanel(snapshot);
    if (snapshot.status === 'disconnected' && lastPadStatus === 'ready') setPause();
    lastPadStatus = snapshot.status;
    if (result.pause) {
      if (fight.phase === 'paused') resume();
      else if (fight.phase === 'fighting' || fight.phase === 'countdown' || fight.phase === 'ending') setPause();
    }
    if (result.directionsChanged && (fight.phase === 'fighting' || fight.phase === 'countdown')) noteDirections();
    const open = overlayCard() !== null;
    if (open !== overlayOpen) { overlayOpen = open; overlayNav.reset(); }
    if (open) { overlayNav.handle(snapshot, now); return; }
    if (fight.phase !== 'fighting' && fight.phase !== 'countdown') return;
    if (result.jump) pendingJump = true;
    if (result.dodge) pendingDodge = true;
    for (const press of result.presses) notePress(press as PressButton);
  }
  function updatePadPanel(snapshot: PadSnapshot): void {
    canvas.dataset.pad = snapshot.status;
    canvas.dataset.padFamily = snapshot.family ?? '';
    canvas.dataset.padHeld = snapshot.actions.join(',');
    canvas.dataset.padDirections = (['left', 'right', 'up', 'down'] as const)
      .filter(key => snapshot.directions[key]).join(',');
    const panel = query('gamepad-panel');
    if (panel) panel.dataset.state = snapshot.status;
    const text = padStatusText(snapshot);
    if (text !== padText) { padText = text; setText('gamepad-state', text); }
  }
  function chosenDifficulty(): Difficulty {
    if (page && difficulty) return difficulty.value === 'warmup' ? 'warmup' : 'street';
    return options.difficulty ?? 'street';
  }
  function reset(play = true): void {
    fight = createFight(chosenDifficulty(), page && (trainingMode?.checked ?? false));
    if (practice) fight = practice.prepare();
    if (!practice && trainingDummy) fight.training.dummy = trainingDummy.value as typeof fight.training.dummy;
    renderer?.clear();
    clearInput();
    accumulator = 0; lastPhase = undefined; lastDrawPhase = undefined;
    if (play) {
      startFight(fight);
      audio.setEnabled(soundEnabled);
      audio.resume();
      canvas.focus({ preventScroll: true });
    }
    training.reset();
    update();
  }
  function setPause(): void {
    if (fight.phase === 'paused') return;
    pauseFight(fight);
    clearInput();
    audio.stop();
    accumulator = 0;
    update();
  }
  function resume(): void {
    if (fight.phase !== 'paused') return;
    resumeFight(fight);
    clearInput();
    audio.setEnabled(soundEnabled);
    audio.resume();
    accumulator = 0;
    canvas.focus({ preventScroll: true });
    update();
  }
  function result(): void {
    const won = fight.phase === 'win', draw = fight.phase === 'draw';
    setText('result-label', fight.remaining <= 0 ? i18n.t('hud:result.labelTime') : won ? i18n.t('hud:result.labelWin') : i18n.t('hud:result.labelEnd'));
    setText('result-title', won ? i18n.t('hud:result.titleWin') : draw ? i18n.t('hud:result.titleDraw') : i18n.t('hud:result.titleLoss'));
    setText('result-copy', won ? i18n.t('hud:result.copyWin') : draw ? i18n.t('hud:result.copyDraw') : i18n.t('hud:result.copyLoss'));
    const stats = query('result-stats');
    if (stats) {
      const children: HTMLDivElement[] = [];
      for (const [count, label] of [[fight.hits, 'hud:stats.hits'], [fight.blocked, 'hud:stats.blocks']] as const) {
        const div = document.createElement('div');
        const b = document.createElement('b');
        b.textContent = String(count);
        div.append(b, ` ${i18n.t(label, { count })}`);
        children.push(div);
      }
      const div = document.createElement('div');
      const b = document.createElement('b');
      b.textContent = `${Math.ceil(90 - fight.remaining)}с`;
      div.append(b, i18n.t('hud:stats.timeLabel'));
      children.push(div);
      stats.replaceChildren(...children);
    }
    const actions = resultActions(fight.phase === 'win' ? 'win' : fight.phase === 'draw' ? 'draw' : 'loss', page);
    const restart = query<HTMLButtonElement>('restart');
    if (restart) restart.hidden = !actions.retry;
    if (continueButton) continueButton.hidden = !actions.continue;
    if (quitButton) quitButton.hidden = !actions.quit;
    if (nextScene) nextScene.hidden = !actions.nextScene;
  }
  function update(): void {
    const phase = fight.phase;
    for (const [name, fighter] of [['player', fight.player], ['worker', fight.worker]] as const) {
      setText(`${name}-hp`, `${fighter.hp} / ${fighter.maxHp}`);
      const health = query(`${name}-health`);
      if (health) {
        health.style.width = `${fighter.hp / fighter.maxHp * 100}%`;
        health.setAttribute('aria-valuenow', String(fighter.hp));
      }
      const guard = query(`${name}-guard`);
      if (guard) {
        guard.style.width = `${fighter.guard}%`;
        guard.setAttribute('aria-valuenow', String(Math.round(fighter.guard)));
        guard.setAttribute('aria-valuetext', `${Math.round(fighter.guard)}%${fighter.guard < 30 ? i18n.t('hud:guardLowSuffix') : ''}`);
        guard.parentElement?.classList.toggle('low-guard', fighter.guard < 30);
      }
      setText(`${name}-guard-value`, `${Math.round(fighter.guard)}%`);
      canvas.dataset[`${name}X`] = fighter.x.toFixed(1);
      canvas.dataset[`${name}Y`] = fighter.y.toFixed(1);
      canvas.dataset[`${name}Action`] = fighter.action?.kind ?? '';
      canvas.dataset[`${name}Reaction`] = fighter.reaction ?? '';
      canvas.dataset[`${name}Stop`] = fighter.stop.toFixed(3);
      canvas.dataset[`${name}ActionTime`] = String(fighter.action?.time ?? 0);
      canvas.dataset[`${name}Hand`] = fighter.action?.hand ?? '';
      canvas.dataset[`${name}Facing`] = String(fighter.facing);
      canvas.dataset[`${name}Contacts`] = fighter.action?.contacts?.join(',') ?? '';
      canvas.dataset[`${name}Cel`] = fighter.action ? celAt(fighter.action.kind, fighter.action.time).cel.phase : '';
      canvas.dataset[`${name}Guard`] = String(fighter.guard);
      canvas.dataset[`${name}Dodge`] = String(fighter.dodge);
    }
    const p = fight.player, guardStatus = query('guard-state');
    let guardState = 'idle', guardText = i18n.t('hud:guardText.idle');
    if (phase !== 'fighting') { guardState = 'inactive'; guardText = phase === 'paused' ? i18n.t('hud:guardText.paused') : i18n.t('hud:guardText.inactive'); }
    else if (p.guard === 0 && p.stun > 0) { guardState = 'broken'; guardText = i18n.t('hud:guardText.broken'); }
    else if (p.reaction === 'guard') { guardState = 'impact'; guardText = p.crouch ? i18n.t('hud:guardText.impactLow') : i18n.t('hud:guardText.impactHigh'); }
    else if (p.blocking) { guardState = p.crouch ? 'low' : 'high'; guardText = p.crouch ? i18n.t('hud:guardText.low') : i18n.t('hud:guardText.high'); }
    else if (fight.held.block) {
      guardState = 'unavailable';
      guardText = p.action ? i18n.t('hud:guardText.afterAttack') : p.y > 0 ? i18n.t('hud:guardText.airborne')
        : p.dodge > 0 ? i18n.t('hud:guardText.afterDodge') : i18n.t('hud:guardText.stunned');
    }
    if (guardStatus) {
      guardStatus.dataset.state = guardState;
      if (guardStatus.textContent !== guardText) guardStatus.textContent = guardText;
    }
    const technique = fight.player.action?.kind === 'heavy' ? fight.player.action.hand === 'right' ? i18n.t('hud:technique.heavyRight') : i18n.t('hud:technique.heavyLeft')
      : fight.player.action ? i18n.t(`hud:moves.${fight.player.action.kind}`) : i18n.t('hud:technique.stance');
    setText('player-technique', i18n.t('hud:technique.template', { name: technique + (fight.comboQueue.length ? ' → ' + fight.comboQueue.map(kind => i18n.t(`hud:moves.${kind}`)).join(' → ') : '') }));
    canvas.dataset.playerBlock = guardState; canvas.dataset.workerBlock = String(fight.worker.blocking);
    setText('timer', String(Math.ceil(fight.remaining)).padStart(2, '0'));
    canvas.dataset.training = String(fight.training.enabled); canvas.dataset.frozen = String(training.frozen());
    canvas.dataset.time = String(fight.time); canvas.dataset.aiIntent = fight.brain.intent; canvas.dataset.gap = String(fight.training.gap);
    canvas.dataset.combo = String(fight.combo);
    canvas.dataset.buffered = fight.buffered?.kind ?? ''; canvas.dataset.comboQueue = fight.comboQueue.join(',');
    canvas.dataset.transfer = fight.transfer?.victim ?? ''; canvas.dataset.transferTime = String(fight.transfer?.time ?? 0);
    canvas.dataset.phase = phase;
    canvas.dataset.loaded = renderer ? 'true' : 'false';
    const ended = phase === 'win' || phase === 'loss' || phase === 'draw';
    training.refresh();
    practice?.refresh(fight);
    if (overlay) overlay.hidden = phase === 'fighting' || phase === 'countdown' || phase === 'ending';
    const ending = fight.ending, title = query('ko-callout');
    if (title) {
      const progress = ending ? Math.min(1, ending.elapsed / endingTiming[ending.stage]) : 0;
      title.hidden = !ending || ending.stage === 'fall';
      title.textContent = ending?.reason === 'time' ? i18n.t('hud:result.koTime') : ending?.result === 'draw' ? i18n.t('hud:result.koDouble') : i18n.t('hud:result.ko');
      title.style.transform = `translate(-50%, -50%) scale(${reducedMotion || ending?.stage !== 'ko' ? 1 : 1 + .7 * Math.max(0, 1 - ending.elapsed / .25) ** 3})`;
      title.style.opacity = String(ending?.stage === 'fade' ? 1 - progress : 1);
    }
    const fade = query('finish-fade');
    if (fade) fade.style.opacity = String(ending?.stage === 'fade' ? Math.min(1, ending.elapsed / endingTiming.fade) * .92 : 0);
    canvas.dataset.ending = ending?.stage ?? ''; canvas.dataset.endingTime = String(ending?.elapsed ?? 0);
    canvas.dataset.endingReason = ending?.reason ?? '';
    const introCard = query('intro-card');
    if (introCard) introCard.hidden = phase !== 'menu';
    const pauseCard = query('pause-card');
    if (pauseCard) pauseCard.hidden = phase !== 'paused';
    const resultCard = query('result-card');
    if (resultCard) resultCard.hidden = !ended;
    if (pauseButton) {
      pauseButton.disabled = !['fighting', 'countdown', 'ending', 'paused'].includes(phase);
      if (pauseButton.firstChild) pauseButton.firstChild.textContent = phase === 'paused' ? i18n.t('hud:toolbar.resume') : i18n.t('hud:toolbar.pause');
    }
    let callout = '';
    if (phase === 'countdown') callout = fight.countdown > .55 ? i18n.t('hud:callout.versus') : i18n.t('hud:callout.fight');
    else if (phase === 'fighting' && fight.combo > 1 && fight.comboTime > 0) callout = i18n.t('hud:callout.combo', { count: fight.combo });
    setText('callout', callout);
    const attack = fight.worker.action, brain = fight.brain;
    const stageNames = { 1: i18n.t('hud:worker.hold'), 2: i18n.t('hud:worker.press'), 3: i18n.t('hud:worker.tired') };
    const workerText = i18n.t('hud:worker.state', { stage: brain.stage, phase: stageNames[brain.stage], swap: brain.stageTime > 0 ? i18n.t('hud:worker.swap') : '' });
    const workerStatus = query('worker-state');
    if (workerStatus && workerStatus.textContent !== workerText) workerStatus.textContent = workerText;
    canvas.dataset.workerStage = String(brain.stage); canvas.dataset.workerStageTime = String(brain.stageTime);
    let hint = brain.stageTime > 0 ? i18n.t('hud:hints.gripSwap') : i18n.t('hud:hints.idle');
    if (attack) {
      const m = celAt(attack.kind, attack.time).cel.phase;
      if (m === 'settle' || m === 'recovery') hint = i18n.t('hud:hints.recover');
      else hint = attack.kind === 'shove' ? i18n.t('hud:hints.shove')
        : attack.kind === 'lowHigh' ? celAt(attack.kind, attack.time).index < 3 ? i18n.t('hud:hints.lowHighLow') : i18n.t('hud:hints.lowHighHigh')
        : attack.kind === 'sweep' ? i18n.t('hud:hints.sweep')
        : attack.kind === 'overhead' ? i18n.t('hud:hints.overhead')
        : attack.kind === 'spin' ? i18n.t('hud:hints.spin')
        : attack.kind === 'thrust' ? i18n.t('hud:hints.thrust') : i18n.t('hud:hints.poke');
    }
    setText('fight-hint', phase === 'ending' ? '' : hint);
    setText('worker-tell', phase === 'fighting' ? hint : phase === 'paused' ? i18n.t('hud:pause.note') : '');
    const workerTell = query('worker-tell');
    if (workerTell) workerTell.hidden = !['fighting', 'paused'].includes(phase);
    if (lastPhase !== phase) {
      const previous = lastPhase;
      lastPhase = phase;
      const labels: Record<Phase, string> = { menu: i18n.t('hud:phases.menu'), countdown: i18n.t('hud:phases.countdown'), fighting: i18n.t('hud:phases.fighting'), ending: i18n.t('hud:phases.ending'), paused: i18n.t('hud:phases.paused'), win: i18n.t('hud:phases.win'), loss: i18n.t('hud:phases.loss'), draw: i18n.t('hud:phases.draw') };
      setText('state-label', labels[phase]);
      if (phase === 'ending') clearInput();
      if (ended) {
        result();
        clearInput();
        const restart = query<HTMLButtonElement>('restart');
        const target = continueButton && !continueButton.hidden ? continueButton : restart;
        target?.focus({ preventScroll: true });
        options.onResult?.(phase);
      }
      if (previous === 'paused' && phase !== 'paused') options.onResume?.();
      if (phase === 'paused') options.onPause?.();
      const pauseCard = query('pause-card');
      if (phase === 'paused' && pauseCard) query<HTMLButtonElement>('resume')?.focus({ preventScroll: true });
    }
    if (phase === 'ending' && ending?.stage === 'ko') {
      const label = ending.reason === 'ko' ? i18n.t('hud:phases.koLabel') : i18n.t('hud:phases.timeUp');
      const stateLabel = query('state-label');
      if (stateLabel && stateLabel.textContent !== label) stateLabel.textContent = label;
    }
  }
  async function load(): Promise<void> {
    if (loading || closed) return;
    loading = true;
    if (startButton) {
      startButton.disabled = true;
      startButton.textContent = i18n.t('hud:load.art');
      startButton.hidden = false;
    }
    setText('load-status', i18n.t('hud:load.prepare'));
    try {
      const assets = await loadAssets();
      if (closed) return;
      renderer = new FightRenderer(canvas, assets, reducedMotion);
      renderer.draw(fight, hitboxes?.checked ?? false);
      if (startButton) {
        startButton.disabled = false;
        startButton.textContent = options.startLabel ?? (page ? i18n.t('hud:load.startPage') : i18n.t('hud:load.reload'));
        startButton.hidden = !page;
      }
      setText('load-status', page ? i18n.t('hud:load.readyPage') : i18n.t('hud:load.readyEmbedded'));
      options.onReady?.();
    } catch (error) {
      if (closed) return;
      const message = error instanceof Error ? error.message : i18n.t('hud:load.prepareFail');
      setText('load-status', message);
      if (startButton) {
        startButton.disabled = false;
        startButton.textContent = i18n.t('hud:load.reload');
        startButton.hidden = false;
      }
      options.onError?.(message);
    } finally {
      loading = false;
      if (!closed) update();
    }
  }
  function tick(): void {
    practice?.beforeStep(fight);
    stepFight(fight, input(), 1 / 120);
    practice?.afterStep(fight, fight.events);
    renderer?.events(fight.events, fight);
    for (const event of fight.events) audio.event(event);
    renderer?.update(1 / 120);
  }
  const practice = options.practice ? mountPractice({ fight: () => fight, restart: () => reset(), canvas }) : undefined;
  training = page && trainingMode
    ? mountTraining(canvas, {
      fight: () => fight, clear: clearInput, step: tick,
      draw: () => { update(); renderer?.draw(fight, hitboxes?.checked ?? false); },
      reset: () => reset(fight.phase !== 'menu'),
      replace: s => { fight = s; clearInput(); accumulator = 0; lastPhase = undefined; renderer?.clear(); update(); renderer?.draw(fight, hitboxes?.checked ?? false); },
    })
    : noTraining;
  hitboxes?.addEventListener('change', () => renderer?.draw(fight, hitboxes.checked), { signal });
  startButton?.addEventListener('click', () => { if (!renderer) { void load(); return; } reset(); }, { signal });
  query('resume')?.addEventListener('click', resume, { signal });
  pauseButton?.addEventListener('click', () => { if (fight.phase === 'paused') resume(); else setPause(); }, { signal });
  query('restart')?.addEventListener('click', () => { if (page) reset(); else options.onRetry?.(); }, { signal });
  pauseRestart?.addEventListener('click', () => reset(), { signal });
  continueButton?.addEventListener('click', () => options.onContinue?.(), { signal });
  quitButton?.addEventListener('click', () => options.onQuit?.(), { signal });
  loadQuit?.addEventListener('click', () => options.onQuit?.(), { signal });
  soundButton?.addEventListener('click', async () => {
    try {
      soundEnabled = await audio.toggle();
      showSound();
      if (fight.phase === 'paused' || fight.phase === 'menu') audio.stop();
    } catch { setText('sound', i18n.t('common:sound.unavailable')); }
  }, { signal });
  fullscreenButton?.addEventListener('click', async () => {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await root.querySelector('.arena-shell')?.requestFullscreen(); }
    catch { setText('state-label', i18n.t('hud:toolbar.fullscreenError')); }
  }, { signal });
  for (const locale of ['ru', 'en'] as const) {
    const button = query<HTMLButtonElement>(`fight-lang-${locale}`);
    button?.addEventListener('click', () => changeLocale(locale), { signal });
  }
  const syncLangButtons = (): void => {
    for (const locale of ['ru', 'en'] as const) {
      query<HTMLButtonElement>(`fight-lang-${locale}`)?.setAttribute('aria-pressed', String(i18n.language === locale));
    }
  };
  applyDomTranslations(rootElement);
  syncLangButtons();
  const offLocaleChange = onLocaleChange(() => {
    applyDomTranslations(rootElement);
    showSound();
    if (layout) layout.textContent = padLayoutText();
    syncLangButtons();
    update();
    if (fight.phase === 'win' || fight.phase === 'loss' || fight.phase === 'draw') result();
    renderer?.draw(fight, hitboxes?.checked ?? false);
  });
  document.addEventListener('keydown', event => {
    if (closed) return;
    if (event.target instanceof HTMLElement && event.target.closest('input:not([type=checkbox]),select,textarea,[contenteditable=true]')) return;
    if (event.code === 'Space' && event.target instanceof HTMLElement && event.target.closest('button,a,input,summary')) return;
    if (event.code === 'Escape' || event.code === 'KeyP') {
      if (!event.repeat) { if (fight.phase === 'paused') resume(); else setPause(); } return;
    }
    if (event.code === 'KeyR' && !event.repeat && renderer && fight.phase !== 'menu') {
      if (!page && (fight.phase === 'paused' || fight.phase === 'win' || fight.phase === 'loss' || fight.phase === 'draw')) return;
      reset(); return;
    }
    const action = bindings[event.code];
    if (!action || !['countdown', 'fighting'].includes(fight.phase)) return;
    event.preventDefault();
    if (event.repeat) return;
    const duplicate = padDuplicate(action);
    keys.set(event.code, action);
    noteBinding(action, duplicate);
  }, { signal });
  document.addEventListener('keyup', event => {
    keys.delete(event.code);
    const action = bindings[event.code];
    if (action && directionButtons.has(action) && ['countdown', 'fighting'].includes(fight.phase)) noteDirections();
  }, { signal });
  let audioUnlocked = false;
  const unlockAudio = (): void => {
    if (audioUnlocked || !soundEnabled) return;
    audioUnlocked = true;
    audio.resume();
  };
  document.addEventListener('pointerdown', unlockAudio, { signal });
  document.addEventListener('keydown', unlockAudio, { signal });
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-input]')) {
    const action = button.dataset.input as Button;
    const key = `button:${action}`;
    button.addEventListener('keydown', event => {
      if (!['Space', 'Enter'].includes(event.code) || !['fighting', 'countdown'].includes(fight.phase)) return;
      event.preventDefault(); event.stopPropagation();
      if (event.repeat) return;
      keys.set(key, action); noteBinding(action, padDuplicate(action)); button.classList.add('active');
    }, { signal });
    button.addEventListener('keyup', event => {
      if (!['Space', 'Enter'].includes(event.code)) return;
      event.preventDefault(); keys.delete(key); if (directionButtons.has(action)) noteDirections(); button.classList.remove('active');
    }, { signal });
    button.addEventListener('blur', () => { keys.delete(key); if (directionButtons.has(action)) noteDirections(); button.classList.remove('active'); }, { signal });
    button.addEventListener('pointerdown', event => {
      if (fight.phase !== 'fighting' && fight.phase !== 'countdown') return;
      event.preventDefault();
      try { button.setPointerCapture(event.pointerId); } catch { /* Pointer already gone. */ }
      pointers.set(event.pointerId, { action, button });
      noteBinding(action, padDuplicate(action));
      button.classList.add('active');
    }, { signal });
    const release = (event: PointerEvent) => {
      pointers.delete(event.pointerId); if (directionButtons.has(action)) noteDirections();
      button.classList.toggle('active', [...Array.from(pointers.values(), held => held.action)].includes(button.dataset.input as Button));
    };
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) button.addEventListener(name, release, { signal });
  }
  window.addEventListener('blur', setPause, { signal });
  window.addEventListener('pagehide', setPause, { signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPause(); }, { signal });
  function frame(now: number): void {
    if (closed) return;
    frames++;
    const dt = lastFrame ? Math.min(.1, (now - lastFrame) / 1000) : 0; lastFrame = now;
    pollPad(now);
    const active = (fight.phase === 'fighting' || fight.phase === 'countdown' || fight.phase === 'ending') && !training.frozen() && !practice?.frozen();
    if (active) {
      accumulator += dt * training.speed();
      while (accumulator >= 1 / 120) {
        tick(); accumulator -= 1 / 120;
        if (fight.phase !== 'fighting' && fight.phase !== 'countdown' && fight.phase !== 'ending') { accumulator = 0; break; }
        if (practice?.frozen()) { accumulator = 0; break; }
      }
    }
    if (!active) accumulator = 0;
    if (active || lastDrawPhase !== fight.phase) {
      update(); renderer?.draw(fight, hitboxes?.checked ?? false); lastDrawPhase = fight.phase;
    }
    raf = requestAnimationFrame(frame);
  }
  update();
  pad.suppressHeld();
  void load();
  raf = requestAnimationFrame(frame);

  return {
    get phase() { return fight.phase; },
    get soundEnabled() { return soundEnabled; },
    get closed() { return closed; },
    get frames() { return frames; },
    load,
    start(): void { if (closed || fight.phase !== 'menu') return; if (!renderer) { void load(); return; } reset(); },
    pause: setPause,
    resume,
    retry(): void { if (!closed) reset(); },
    setSound(enabled: boolean): void {
      if (closed) return;
      soundEnabled = enabled;
      audio.setEnabled(enabled);
      showSound();
      if (!enabled) audio.stop();
    },
    close(): void {
      if (closed) return;
      closed = true;
      offLocaleChange();
      controller.abort();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      clearInput();
      audio.stop();
      audio.dispose();
      practice?.close();
      renderer = undefined;
      fight.events = [];
    },
  };
}
