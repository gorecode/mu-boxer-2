import { FightCamera } from './camera.ts';
import { createDeviceInput, typingTarget } from './device-input.ts';
import { createGuide } from './guide.ts';
import { celAt } from './moves.ts';
import { FixedStepDriver, frameSeconds } from './time.ts';
import { workerAttackHint } from './worker-hint.ts';
import { pad, padLayoutText, padStatusText, type PadSnapshot } from '../input/gamepad.ts';
import { createPadNavigation, visibleFocusables } from '../input/pad-nav.ts';
import { applyDomTranslations, changeLocale, i18n, onLocaleChange } from '../i18n/index.ts';
import {
  FightSession, sessionOf, endingTiming,
  type Difficulty, type Fight, type FightEvent, type FightView, type Outcome, type Phase,
} from './model.ts';
import { FightAudio, FightRenderer, loadAssets, logicalArena, supportedRasterScale, type Assets } from './render.ts';
import { resultActions } from './result.ts';
import { FightReplayRecorder, LOCAL_BUILD, fightReplayFileName, serializeFightReplay } from './replay.ts';

export interface FightAppOptions {
  /** Element or document that contains the fight markup. Defaults to `document`. */
  root?: ParentNode;
  /** Standalone page wiring: difficulty select, internal retry and next-scene link. */
  page?: boolean;
  /** Standalone start button label after the art has loaded. */
  startLabel?: string;
  /**
   * DEV training editor mount (fight/training.ts). Only the standalone fight
   * page passes it; the game host never passes it, so editor DOM code stays out
   * of the game runtime graph.
   */
  training?: TrainingMount;
  /**
   * Practice lesson harness mount (fight/practice.ts). Only the practice page
   * passes it; the game host never passes it, so harness DOM code stays out of
   * the game runtime graph.
   */
  practice?: PracticeMount;
  /**
   * Follow camera over the same live view; missing means enabled. `false` keeps
   * the baseline identity view. Reduced motion and the DEV editor preview stay
   * on the baseline regardless of this option.
   */
  cameraEnabled?: boolean;
  /** Opt-in smaller arena backing store for browser tests that measure logic or input; undefined keeps the full 1600 × 900 raster. */
  renderScale?: number;
  difficulty?: Difficulty;
  /** Shared game sound setting; applied to fight audio on start and change. */
  soundEnabled?: boolean;
  /** DEV hitbox overlay chosen in settings; applied to every draw. */
  showHitboxes?: boolean;
  /** Persists a sound change made by the page's own toolbar. */
  onSoundChange?: (enabled: boolean) => void;
  /** Persists a hitbox change made by the page's own toolbar. */
  onHitboxesChange?: (enabled: boolean) => void;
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

/** Editor contract the DEV training tool (fight/training.ts) implements. */
export interface Trainer {
  frozen(): boolean;
  speed(): number;
  refresh(): void;
  reset(): void;
}

/** Fight-app side of the DEV training editor host. */
export interface TrainingHost {
  session(): FightSession;
  fight(): FightView;
  replace(fight: Fight): void;
  reset(): void;
  clear(): void;
  draw(): void;
  step(): void;
}

/** Fight-app side of the practice lesson harness host. */
export interface PracticeHost {
  fight(): FightView;
  /** Prepares a fresh lesson scenario and starts it after the short readiness countdown. */
  restart(): void;
  /** Drops the current attempt and shows the non-playing briefing without starting a fight. */
  brief(): void;
  /** Leaves a finished attempt without a fight outcome; the practice card owns the result. */
  finish(): void;
  canvas: HTMLCanvasElement;
  /** Arena assets of the host; the lesson example renders with them, it loads nothing. */
  assets(): Assets | undefined;
}

/** Lesson-harness contract the practice page tool (fight/practice.ts) implements. */
export interface PracticeTools {
  /** Replaces the host's fresh fight with the deterministic lesson scenario. */
  prepare(): Fight;
  beforeStep(session: FightSession): void;
  afterStep(fight: FightView, events: readonly FightEvent[]): boolean;
  frozen(): boolean;
  refresh(fight: FightView): void;
  /** Element whose actions the shared overlay/focus navigation uses while the practice card is the active screen. */
  overlayCard(): HTMLElement | null;
  /** Consumes Escape on a non-playing practice stage; returns true when the screen handled it. */
  escape(): boolean;
  /** True when R should repeat the finished attempt instead of being ignored outside play. */
  retryKey(): boolean;
  /** Advances the lesson example on the host frame clock; a no-op while it is closed. */
  tick(dt: number): void;
  close(): void;
}

/** The DEV training editor mount; only the standalone fight page (fight/main.ts) passes it. */
export type TrainingMount = (canvas: HTMLCanvasElement, host: TrainingHost, signal: AbortSignal) => Trainer;
/** The practice lesson harness mount; only the practice page (practice/main.ts) passes it. */
export type PracticeMount = (host: PracticeHost) => PracticeTools;

const noTraining: Trainer = { frozen: () => false, speed: () => 1, refresh: () => undefined, reset: () => undefined };
/** Upper bound of one art load attempt; the failure screen offers retry and menu instead of waiting forever. */
const artLoadTimeoutMs = 20_000;
/** Build identity written into diagnostic fight recordings; `local` when the build has no commit SHA. */
const BUILD_ID = import.meta.env.VITE_BUILD_ID || LOCAL_BUILD;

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
  if (hitboxes && options.showHitboxes !== undefined) hitboxes.checked = options.showHitboxes;
  const soundButton = query<HTMLButtonElement>('sound');
  const fullscreenButton = query<HTMLButtonElement>('fullscreen');
  const trainingMode = query<HTMLInputElement>('training-mode');
  const trainingDummy = query<HTMLSelectElement>('training-dummy');
  const continueButton = query<HTMLButtonElement>('fight-continue');
  const quitButton = query<HTMLButtonElement>('fight-quit');
  const exportFightButton = query<HTMLButtonElement>('fight-export');
  const exportFightStatus = query<HTMLOutputElement>('fight-export-status');
  const loadQuit = query<HTMLButtonElement>('load-quit');
  const nextScene = query<HTMLElement>('next-scene');
  const pauseRestart = query<HTMLButtonElement>('pause-restart');
  const audio = new FightAudio();
  const controller = new AbortController();
  const signal = controller.signal;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const camera = new FightCamera({ enabled: options.cameraEnabled ?? true, reducedMotion });
  let session = new FightSession(options.difficulty ?? 'street');
  let fight = session.state;
  camera.reset(fight);
  let replayRecorder: FightReplayRecorder | undefined;
  let soundEnabled = options.soundEnabled ?? false;
  let renderer: FightRenderer | undefined;
  let training: Trainer = noTraining;
  let lastPhase: Phase | undefined;
  let lastDrawPhase: Phase | undefined;
  const driver = new FixedStepDriver();
  let lastFrame = 0;
  let loadGeneration = 0;
  let loadAbort: AbortController | undefined;
  /** Hidden tab or unfocused window; a fight started then must wait for an explicit resume. */
  let tabHidden = document.hidden;
  let windowBlurred = !document.hasFocus();
  const hostInactive = (): boolean => tabHidden || windowBlurred;
  let closed = false;
  let frames = 0;
  let raf = 0;
  let lastPadStatus = pad.snapshot.status;
  let padText = '';
  let assets: Assets | undefined;
  const device = createDeviceInput(root, signal, () => !closed && (fight.phase === 'countdown' || fight.phase === 'fighting'));
  const guide = createGuide({
    root, signal, reducedMotion,
    assets: () => assets,
    facing: () => fight.player.facing,
    onToggle: () => update(),
  });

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
  function clearInput(): void {
    device.clear();
    session.clearInput();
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
    if (guide.open) return query('guide-card');
    if (fight.phase === 'paused') return query('pause-card');
    // The practice briefing and result are card screens even though the fight is outside play.
    const practiceCard = practice?.overlayCard() ?? null;
    if (practiceCard) return practiceCard;
    if (fight.phase === 'menu') return query('intro-card');
    if (fight.phase === 'win' || fight.phase === 'loss' || fight.phase === 'draw') return query('result-card');
    return null;
  }
  function pollPad(now: number): void {
    const result = device.pollPad(fight.phase === 'fighting' || fight.phase === 'countdown');
    const snapshot = result.snapshot;
    updatePadPanel(snapshot);
    if (snapshot.status === 'disconnected' && lastPadStatus === 'ready') setPause();
    lastPadStatus = snapshot.status;
    if (result.pause) {
      if (fight.phase === 'paused') resume();
      else if (fight.phase === 'fighting' || fight.phase === 'countdown' || fight.phase === 'ending') setPause();
    }
    const open = overlayCard() !== null;
    if (open !== overlayOpen) { overlayOpen = open; overlayNav.reset(); }
    if (open) overlayNav.handle(snapshot, now);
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
    const next = new FightSession(chosenDifficulty(), page && (trainingMode?.checked ?? false), undefined, session.moves);
    session.dispose(); session = next;
    // A briefing reset keeps the ordinary menu fight; only an explicit start stages a lesson attempt.
    if (practice && play) { session.dispose(); session = sessionOf(practice.prepare()); }
    fight = session.state;
    camera.setBaseline(page && (trainingMode?.checked ?? false));
    camera.reset(fight);
    if (!practice && next.state.training.enabled && trainingDummy) next.training.setDummy(trainingDummy.value as typeof fight.training.dummy);
    replayRecorder = practice ? undefined : new FightReplayRecorder({
      difficulty: fight.difficulty, training: fight.training.enabled, dummy: fight.training.dummy, build: BUILD_ID,
    }, session.profile());
    if (practice) exportFightButton?.setAttribute('hidden', '');
    else exportFightButton?.removeAttribute('hidden');
    if (exportFightStatus) { exportFightStatus.hidden = true; exportFightStatus.textContent = ''; }
    renderer?.clear();
    clearInput();
    driver.reset(); lastPhase = undefined; lastDrawPhase = undefined;
    if (play) {
      session.start();
      replayRecorder?.transition('start');
      // A countdown that becomes ready while the tab is hidden or the window is
      // blurred waits behind the pause card; focus return alone never resumes it.
      if (hostInactive()) setPause();
      else {
        audio.setEnabled(soundEnabled);
        audio.resume();
        canvas.focus({ preventScroll: true });
      }
    }
    training.reset();
    update();
  }
  function setPause(): void {
    if (fight.phase === 'paused') return;
    const before = fight.phase;
    session.pause();
    if (fight.phase !== before) replayRecorder?.transition('pause');
    clearInput();
    audio.stop();
    driver.reset();
    update();
  }
  function resume(): void {
    if (fight.phase !== 'paused') return;
    session.resume();
    replayRecorder?.transition('resume');
    if (exportFightStatus) { exportFightStatus.hidden = true; exportFightStatus.textContent = ''; }
    clearInput();
    audio.setEnabled(soundEnabled);
    audio.resume();
    driver.reset();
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
      canvas.dataset[`${name}Cel`] = fighter.action ? celAt(fighter.action.kind, fighter.action.time, session.moves).cel.phase : '';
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
    const getup = fight.getup;
    canvas.dataset.getupPolicy = getup.policy ? `${getup.policy.window}/${getup.policy.max}/${getup.policy.getup}` : 'off';
    canvas.dataset.playerGetup = getup.state?.phase ?? '';
    canvas.dataset.getupProgress = getup.state?.phase === 'getup' ? getup.state.progress.toFixed(3) : '';
    canvas.dataset.getupDeadline = getup.state?.deadline != null ? Math.max(0, getup.state.deadline - fight.time).toFixed(3) : '';
    canvas.dataset.phase = phase;
    canvas.dataset.loaded = renderer ? 'true' : 'false';
    const view = camera.view();
    canvas.dataset.camera = camera.active ? 'on' : 'off';
    canvas.dataset.cameraScale = view.scale.toFixed(4);
    canvas.dataset.cameraLeft = (-view.x / view.scale).toFixed(2);
    canvas.dataset.cameraTop = (-view.y / view.scale).toFixed(2);
    const ended = phase === 'win' || phase === 'loss' || phase === 'draw';
    training.refresh();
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
    if (pauseCard) pauseCard.hidden = phase !== 'paused' || guide.open;
    if (guide.open && phase !== 'paused') guide.hide();
    const resultCard = query('result-card');
    if (resultCard) resultCard.hidden = !ended;
    if (pauseButton) {
      pauseButton.disabled = !['fighting', 'countdown', 'ending', 'paused'].includes(phase);
      if (pauseButton.firstChild) pauseButton.firstChild.textContent = phase === 'paused' ? i18n.t('hud:toolbar.resume') : i18n.t('hud:toolbar.pause');
    }
    let callout = '';
    if (phase === 'countdown') callout = fight.countdown > .55 ? i18n.t('hud:callout.versus') : i18n.t('hud:callout.fight');
    else if (phase === 'fighting' && fight.combo > 1 && fight.comboTime > 0) {
      const percent = Math.round(fight.comboDamage / fight.worker.maxHp * 100);
      callout = `${i18n.t('hud:callout.combo', { count: fight.combo })} · ${i18n.t('hud:callout.comboDamage', { damage: fight.comboDamage, percent })}`;
    }
    setText('callout', callout);
    const attack = fight.worker.action, brain = fight.brain;
    const stageNames = { 1: i18n.t('hud:worker.hold'), 2: i18n.t('hud:worker.press'), 3: i18n.t('hud:worker.tired') };
    const workerText = i18n.t('hud:worker.state', { stage: brain.stage, phase: stageNames[brain.stage], swap: brain.stageTime > 0 ? i18n.t('hud:worker.swap') : '' });
    const workerStatus = query('worker-state');
    if (workerStatus && workerStatus.textContent !== workerText) workerStatus.textContent = workerText;
    canvas.dataset.workerStage = String(brain.stage); canvas.dataset.workerStageTime = String(brain.stageTime);
    const hint = attack ? workerAttackHint(attack.kind, attack.time, session.moves)
      : brain.stageTime > 0 ? i18n.t('hud:hints.gripSwap') : i18n.t('hud:hints.idle');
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
    // Host-specific practice UI has the final word over the shared phase labels and callout.
    practice?.refresh(fight);
  }
  async function load(): Promise<void> {
    if (closed) return;
    // A retry supersedes the previous attempt; its late result must not touch the new screen.
    const generation = ++loadGeneration;
    loadAbort?.abort();
    const controller = new AbortController();
    loadAbort = controller;
    const timedOut = (): boolean => controller.signal.reason instanceof DOMException && controller.signal.reason.name === 'TimeoutError';
    const timeout = setTimeout(() => controller.abort(new DOMException('Art load timed out', 'TimeoutError')), artLoadTimeoutMs);
    if (startButton) {
      startButton.disabled = true;
      startButton.textContent = i18n.t('hud:load.art');
      startButton.hidden = false;
    }
    setText('load-status', i18n.t('hud:load.prepare'));
    try {
      const loaded = await loadAssets({ signal: controller.signal });
      if (closed || generation !== loadGeneration) return;
      assets = loaded;
      renderer = new FightRenderer(canvas, loaded, reducedMotion, () => session.moves, supportedRasterScale(options.renderScale));
      // The applied raster is observable so a test that asked for the reduced mode never silently gets the full one.
      canvas.dataset.renderScale = String(canvas.width / logicalArena.width);
      renderer.draw(session.view(), hitboxes?.checked ?? false, camera.view());
      if (startButton) {
        startButton.disabled = false;
        startButton.textContent = options.startLabel ?? (page ? i18n.t('hud:load.startPage') : i18n.t('hud:load.reload'));
        startButton.hidden = !page;
      }
      setText('load-status', page ? i18n.t('hud:load.readyPage') : i18n.t('hud:load.readyEmbedded'));
      options.onReady?.();
    } catch (error) {
      if (closed || generation !== loadGeneration) return;
      const message = timedOut() ? i18n.t('hud:load.timeout', { seconds: artLoadTimeoutMs / 1000 })
        : error instanceof Error ? error.message : i18n.t('hud:load.prepareFail');
      setText('load-status', message);
      if (startButton) {
        startButton.disabled = false;
        startButton.textContent = i18n.t('hud:load.reload');
        startButton.hidden = false;
      }
      options.onError?.(message);
    } finally {
      clearTimeout(timeout);
      if (generation === loadGeneration) {
        loadAbort = undefined;
        if (!closed) update();
      }
    }
  }
  function tick(dt: number): boolean {
    practice?.beforeStep(session);
    const input = device.input();
    session.stepFrame(input);
    replayRecorder?.record(fight, input);
    practice?.afterStep(fight, fight.events);
    renderer?.events(session.view().events, session.view());
    for (const event of fight.events) audio.event(event);
    renderer?.update(dt);
    camera.update(fight, dt);
    return (fight.phase === 'fighting' || fight.phase === 'countdown' || fight.phase === 'ending') && !practice?.frozen();
  }
  const practice = options.practice?.({
    fight: () => fight,
    restart: () => reset(),
    brief: () => reset(false),
    finish: () => {
      // A practice result is not a fight outcome: stop the simulation and let the card own the stage.
      session.halt();
      clearInput();
      update();
      renderer?.draw(session.view(), hitboxes?.checked ?? false, camera.view());
    },
    canvas,
    assets: () => assets,
  });
  training = page && trainingMode && options.training
    ? options.training(canvas, {
      session: () => session, fight: () => fight, clear: clearInput, step: () => { driver.step(tick); },
      // The editor keeps its baseline view: pointer coordinates and single-frame previews must match.
      draw: () => { update(); renderer?.draw(session.view(), hitboxes?.checked ?? false); },
      reset: () => reset(fight.phase !== 'menu'),
      replace: s => {
        session.dispose(); session = sessionOf(s); fight = session.state;
        // A restored moment starts outside the recorded initial state; its earlier recording cannot cover it.
        replayRecorder = undefined; exportFightButton?.setAttribute('hidden', '');
        clearInput(); driver.reset(); lastPhase = undefined; camera.reset(fight); renderer?.clear(); update(); renderer?.draw(session.view(), hitboxes?.checked ?? false, camera.view());
      },
    }, signal)
    : noTraining;
  hitboxes?.addEventListener('change', () => {
    renderer?.draw(session.view(), hitboxes.checked, camera.view());
    options.onHitboxesChange?.(hitboxes.checked);
  }, { signal });
  function exportFight(): void {
    if (!replayRecorder || fight.phase !== 'paused') return;
    try {
      const url = URL.createObjectURL(new Blob([serializeFightReplay(replayRecorder.snapshot(fight, session.profile()))], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = fightReplayFileName(fight); link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (exportFightStatus) { exportFightStatus.hidden = false; exportFightStatus.textContent = i18n.t('hud:pause.exportSaved'); }
    } catch (error) {
      if (exportFightStatus) {
        exportFightStatus.hidden = false;
        exportFightStatus.textContent = error instanceof Error ? error.message : i18n.t('hud:pause.exportError');
      }
    }
  }
  exportFightButton?.addEventListener('click', exportFight, { signal });
  if (practice) exportFightButton?.setAttribute('hidden', '');
  startButton?.addEventListener('click', () => { if (!renderer) { void load(); return; } reset(); }, { signal });
  query('resume')?.addEventListener('click', resume, { signal });
  query('pause-guide')?.addEventListener('click', () => guide.show(), { signal });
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
      options.onSoundChange?.(soundEnabled);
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
    guide.refresh();
    if (fight.phase === 'win' || fight.phase === 'loss' || fight.phase === 'draw') result();
    renderer?.draw(session.view(), hitboxes?.checked ?? false, camera.view());
  });
  // Pause and restart keys; the gameplay bindings live in the shared device input.
  document.addEventListener('keydown', event => {
    if (closed || typingTarget(event.target)) return;
    if (event.code === 'Escape' || event.code === 'KeyP') {
      if (!event.repeat) {
        // The guide eats the first Escape: it closes alone, the pause stays.
        if (guide.open) guide.hide();
        // A practice briefing or result consumes Escape as a step back; a running attempt still pauses.
        else if (event.code === 'Escape' && practice?.escape()) { /* handled by the practice card */ }
        else if (fight.phase === 'paused') resume();
        else setPause();
      }
      return;
    }
    if (event.code === 'KeyR' && !event.repeat && renderer && (fight.phase !== 'menu' || practice?.retryKey())) {
      if (!page && (fight.phase === 'paused' || fight.phase === 'win' || fight.phase === 'loss' || fight.phase === 'draw')) return;
      guide.hide();
      reset();
    }
  }, { signal });
  let audioUnlocked = false;
  const unlockAudio = (): void => {
    if (audioUnlocked || !soundEnabled) return;
    audioUnlocked = true;
    audio.resume();
  };
  document.addEventListener('pointerdown', unlockAudio, { signal });
  document.addEventListener('keydown', unlockAudio, { signal });
  window.addEventListener('blur', () => { windowBlurred = true; setPause(); }, { signal });
  window.addEventListener('focus', () => { windowBlurred = false; }, { signal });
  window.addEventListener('pagehide', () => { tabHidden = true; setPause(); }, { signal });
  window.addEventListener('pageshow', () => { tabHidden = document.hidden; windowBlurred = !document.hasFocus(); }, { signal });
  document.addEventListener('visibilitychange', () => { tabHidden = document.hidden; if (tabHidden) setPause(); }, { signal });
  function frame(now: number): void {
    if (closed) return;
    frames++;
    const dt = frameSeconds(now, lastFrame); lastFrame = now;
    pollPad(now);
    if (guide.open) guide.tick(dt, now);
    practice?.tick(dt);
    const active = (fight.phase === 'fighting' || fight.phase === 'countdown' || fight.phase === 'ending') && !training.frozen() && !practice?.frozen();
    driver.advance(dt, tick, { active, speed: training.speed() });
    if (active || lastDrawPhase !== fight.phase) {
      update(); renderer?.draw(session.view(), hitboxes?.checked ?? false, camera.view()); lastDrawPhase = fight.phase;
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
      loadGeneration++;
      loadAbort?.abort();
      loadAbort = undefined;
      offLocaleChange();
      controller.abort();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      clearInput();
      audio.stop();
      audio.dispose();
      practice?.close();
      renderer = undefined;
      replayRecorder = undefined;
      session.dispose();
    },
  };
}
