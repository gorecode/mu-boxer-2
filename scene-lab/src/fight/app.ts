import { FightCamera, fightCameraFraming, hudCanvasInset } from './camera.ts';
import { createDeviceInput, typingTarget } from './device-input.ts';
import { createGuide } from './guide.ts';
import { activeGuideDevice, guideDeviceLabels } from './guide-device.ts';
import { celAt } from './moves.ts';
import { umbrellaPropForFighter } from './umbrella.ts';
import { umbrellaBoomerangCatchPose } from './umbrella-boomerang.ts';
import { trolleyPropForFighter, trolleyWrapCatchPose } from './trolley.ts';
import { dashPhase } from './dash.ts';
import { FixedStepDriver, frameSeconds } from './time.ts';
import { createElement, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { pad, padStatusText, type PadSnapshot } from '../input/gamepad.ts';
import { createPadNavigation, visibleFocusables } from '../input/pad-nav.ts';
import { padCaptureActive } from '../input/pad-capture.ts';
import { applyDomTranslations, changeLocale, i18n, onLocaleChange } from '../i18n/index.ts';
import { applyArenaCanvasName, applyControlsHint, applyHudFighters, applyTouchFighter, applyTouchKeyHints, fighterTouchInputs, syncTouchDash } from './shell.ts';
import { createStoryHint, fighterName, lossCopy, matchupCallout, opponentAttackHint, opponentIdleHint, StoryTechnique, winCopy } from './presentation.ts';
import { FIGHTERS, fighterControlFamily, fighterIdlePose, lineupSpriteCategories, type FighterRegistry } from './fighters.ts';
import { ARENAS, type ArenaId, type ArenaMode, type ArenaRegistry } from './arenas.ts';
import { idleFallbackPose, idleFallbackWalkPosition, idleFallbackSprite } from './boxer-animation.ts';
import { fighterSprites } from './sprite.ts';
import { backToMarkNativeFacing } from './angelika-back-to-mark.ts';
import { lastDanceLoopGeometry } from './angelika-last-dance.ts';
import { settings, subscribeSettings } from '../game/settings-store.ts';
import { keyboardProfilesEqual, keyLabel, MENU_PAD_PROFILE, soloKeyBindings } from '../game/controls.ts';
import { useGameFullscreen } from '../game/fullscreen.ts';
import { SettingsScreen } from '../game/settings-screen.tsx';
import type { FightInput } from './control-input.ts';
import {
  FightSession, sessionOf, endingTiming, roundSeed,
  type Difficulty, type Fight, type FightView, type MatchConfig, type Outcome, type Phase, type CharacterId, type Seat,
} from './model.ts';
import {
  ART_LOAD_IDLE_MS, AssetLoadError, FightAudio, FightRenderer, loadAssets, loadSpriteImages,
  loadedSpriteCategories, logicalArena, supportedRasterScale, watchArtLoad, type Assets,
} from './render.ts';
import { createLatencyRecorder, playerDraw, type LatencyCondition, type LatencyRecorder } from './input-latency.ts';
import { resultActions } from './result.ts';
import { banditTileCracks } from './bandit-floor-tile.ts';

export interface FightAppOptions {
  /** Element or document that contains the fight markup. Defaults to `document`. */
  root?: ParentNode;
  /** Standalone page wiring: difficulty select, internal retry and next-scene link. */
  page?: boolean;
  /** Translation key of the standalone start button label shown after the art has loaded. */
  startLabelKey?: string;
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
  /**
   * Story opponent on seat p2. The campaign host passes the stage's fight
   * character; the stand, practice and versus hosts keep the Worker contract.
   */
  opponent?: CharacterId;
  /**
   * The full lineup both seats run (#511): the stand's roster selector and any
   * future host launch any registered pair through it, the Officer included in
   * either seat and as a mirror. Absent, seat p1 keeps the Boxer and `opponent`
   * (default Worker) sits in p2. Ids resolve through the descriptor registry;
   * an unknown one is a named session error, never a fallback.
   */
  lineup?: { p1: CharacterId; p2: CharacterId };
  /**
   * Host-side follow-up to a lineup change: the page re-labels its own
   * per-fighter chrome (the touch panel) after the app has re-staged the
   * session, the HUD and the arena name.
   */
  onLineupChange?: (lineup: { p1: CharacterId; p2: CharacterId }) => void;
  /**
   * Stand opt-in: the pause card gains the way back to the intro card and its
   * lineup selector without leaving the page. Only the standalone fight page
   * passes it; the game and practice hosts keep their own exits.
   */
  lineupSelect?: boolean;
  /**
   * Opt-in first-fight controls hint (#1008): the shell's compact strip of the
   * live walk, hit and block keycaps with the pause-guide route, shown while
   * the fight runs and re-openable after a dismissal. Only the game host's
   * first Story fight passes it; the page hosts keep their own intro cards.
   * The first fight input or dismissal ends the reading interval.
   */
  controlsHint?: boolean;
  /**
   * The descriptor registry both seats, the labels, the touch panel and every
   * drawing resolve by (#517). Absent keeps the built-in registry; a host with
   * its own validated registry (tests, future tools) passes it and the whole
   * app follows the seated descriptors — no per-mode selector, no slot art.
   */
  fighters?: FighterRegistry;
  /**
   * Explicit arena identity for this presentation; absent keeps the mode's
   * default courtyard. A mode entry validates the id through the shared catalog.
   */
  arena?: ArenaId;
  /** Shared arena catalog used to resolve and load the presentation; defaults to the shipped catalog. */
  arenas?: ArenaRegistry;
  /**
   * Art scope of this presentation (#940): `lineup` requests only the sprite
   * sets and effects the two seated fighters can draw, `catalog` (the default)
   * keeps the whole registered composition for the hosts that switch fighters
   * or inspect every drawing. A `lineup` host stages one pair for the whole
   * presentation.
   */
  artScope?: 'lineup' | 'catalog';
  /** Consumer mode for arena eligibility; absent infers practice from a practice mount, else standalone. */
  arenaMode?: ArenaMode;
  /** Shared game sound setting; applied to fight audio on start and change. */
  soundEnabled?: boolean;
  /** DEV hitbox overlay chosen in settings; applied to every draw. */
  showHitboxes?: boolean;
  /** Persists a sound change made by the page's own toolbar. */
  onSoundChange?: (enabled: boolean) => void;
  /** Persists a hitbox change made by the page's own toolbar. */
  onHitboxesChange?: (enabled: boolean) => void;
  /** Persists a difficulty change made by the page's own select. */
  onDifficultyChange?: (difficulty: Difficulty) => void;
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
  /** The lineup both seats currently run. */
  readonly lineup: { p1: CharacterId; p2: CharacterId };
  /** The arena resolved once for this presentation. */
  readonly arena: ArenaId;
  load(): Promise<void>;
  start(): void;
  pause(): void;
  resume(): void;
  retry(): void;
  /** Re-stages the fight with a new registered pair: the same boundary a retry uses. */
  setLineup(lineup: { p1: CharacterId; p2: CharacterId }): void;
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
  inputIdle(): boolean;
  /** Prepares the selected lesson scenario in a fresh session at a safe exchange boundary. */
  startLesson(keepPaused?: boolean): void;
  /** Stops the live exchange for a practice dialog; resume() restores the same session. */
  pause(): void;
  resume(): void;
  canvas: HTMLCanvasElement;
  /** Arena assets of the host; the lesson example renders with them, it loads nothing. */
  assets(): Assets | undefined;
}

/** Lesson-harness contract the practice page tool (fight/practice.ts) implements. */
export interface PracticeTools {
  lineup(): Pick<MatchConfig, 'p1' | 'p2'>;
  /** Replaces the host's fresh fight with the deterministic lesson scenario. */
  prepare(): Fight;
  beforeStep(session: FightSession): void;
  /**
   * Performs the session step when the free-practice recorder owns the routing
   * (#292): recording directs the human input to the dummy seat, playback feeds
   * the recorded frames. False leaves the ordinary single-seat step to the host.
   */
  step(session: FightSession, input: FightInput): boolean;
  /** Judges the frame and reports a completed exchange through the page's own hint. */
  afterStep(session: FightSession): void;
  refresh(fight: FightView): void;
  /** Element whose actions the shared pad navigation uses while a practice dialog is open. */
  overlayCard(): HTMLElement | null;
  /** Advances the lesson example and self-dismissing hints on the host frame clock. */
  tick(dt: number): void;
  close(): void;
}

/** The DEV training editor mount; only the standalone fight page (fight/main.ts) passes it. */
export type TrainingMount = (canvas: HTMLCanvasElement, host: TrainingHost, signal: AbortSignal) => Trainer;
/** The practice lesson harness mount; only the practice page (practice/main.ts) passes it. */
export type PracticeMount = (host: PracticeHost, fighters?: FighterRegistry) => PracticeTools;

const noTraining: Trainer = { frozen: () => false, speed: () => 1, refresh: () => undefined, reset: () => undefined };
const nowMs = (): number => performance.now();
// Includes the countdown so players get at least five seconds to read the controls.
const HINT_READ_SECONDS = 6;

/**
 * The loading or failure note of the intro card as state (#465): a catalog key
 * with its params, so a locale change renders the same state again in the new
 * language. An error the catalog does not describe keeps its literal text.
 */
type LoadNote = { key: string; params?: Record<string, unknown> } | { text: string };
const loadNoteText = (note: LoadNote): string => 'text' in note ? note.text : i18n.t(note.key, note.params ?? {});

/**
 * The shared settings screen mounted inside the story pause card (#309). One
 * snapshot with the title menu, and Back returns to the same paused fight;
 * the difficulty pick applies to the next launch, never to the live session.
 */
function StoryPauseSettings({ onBack }: { onBack: () => void }) {
  return createElement(I18nextProvider, { i18n }, createElement(StoryPauseSettingsPanel, { onBack }));
}

function StoryPauseSettingsPanel({ onBack }: { onBack: () => void }) {
  // The subscription re-renders on a locale switch, so the back label follows.
  useTranslation();
  const root = useRef<HTMLElement | null>(document.getElementById('game-root'));
  const fullscreen = useGameFullscreen(root);
  return createElement(SettingsScreen, {
    dispatch: () => onBack(),
    fullscreen,
    onBack,
    backLabel: i18n.t('hud:pause.settingsBack'),
  });
}

/**
 * Opt-in diagnostic object installed by `scripts/perf/latency.mjs` before page
 * scripts. Its absence means no samples and no per-frame bookkeeping at all.
 */
interface LatencyGlobal { active: boolean; label: string; expireMs?: number; read?: () => unknown }
function latencyGlobal(): LatencyGlobal | null {
  const value = (globalThis as { __fightLatency?: unknown }).__fightLatency;
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as Partial<LatencyGlobal>;
  if (typeof candidate.active !== 'boolean' || typeof candidate.label !== 'string') return null;
  if (candidate.expireMs !== undefined && (!Number.isFinite(candidate.expireMs) || candidate.expireMs <= 0)) return null;
  return candidate as LatencyGlobal;
}

/**
 * Per-mount HUD patcher: resolves every node once and writes text, attributes,
 * styles, booleans and dataset entries only when the displayed value changes.
 * All memo state lives in the instance, so each mount caches its own tree and a
 * reset (locale switch) rewrites without touching another mount's nodes.
 */
function createHudWriter(root: ParentNode, canvas: HTMLCanvasElement) {
  const nodes = new Map<string, HTMLElement | null>();
  const applied = new Map<string, string>();
  const node = (id: string): HTMLElement | null => {
    let found = nodes.get(id);
    if (found === undefined) {
      found = root.querySelector<HTMLElement>(`#${id}`);
      nodes.set(id, found);
    }
    return found;
  };
  const changed = (key: string, value: string): boolean => {
    if (applied.get(key) === value) return false;
    applied.set(key, value);
    return true;
  };
  return {
    /** Drops node and value memos; the next writes re-resolve and rewrite. */
    reset(): void {
      nodes.clear();
      applied.clear();
    },
    node,
    text(id: string, value: string): void {
      if (!changed(`#${id}`, value)) return;
      const target = node(id);
      if (target) target.textContent = value;
    },
    /** Text of the first child node (the pause button label before its key hint). */
    firstText(id: string, value: string): void {
      if (!changed(`#${id}!first`, value)) return;
      const target = node(id);
      if (target?.firstChild) target.firstChild.textContent = value;
    },
    attr(id: string, attr: string, value: string): void {
      if (!changed(`#${id}@${attr}`, value)) return;
      node(id)?.setAttribute(attr, value);
    },
    style(id: string, prop: 'width' | 'opacity' | 'transform', value: string): void {
      if (!changed(`#${id}:${prop}`, value)) return;
      const target = node(id);
      if (target) target.style[prop] = value;
    },
    /** data-* entry on the arena canvas (the diagnostic contract of tests and CLI tools). */
    dataset(prop: string, value: string): void {
      if (!changed(`arena.${prop}`, value)) return;
      canvas.dataset[prop] = value;
    },
    /** data-* entry on a named element. */
    data(id: string, prop: string, value: string): void {
      if (!changed(`#${id}.${prop}`, value)) return;
      const target = node(id);
      if (target) target.dataset[prop] = value;
    },
    bool(id: string, prop: 'hidden' | 'disabled', value: boolean): void {
      if (!changed(`#${id}!${prop}`, String(value))) return;
      const target = node(id);
      if (!target) return;
      if (prop === 'hidden') target.hidden = value;
      else (target as HTMLButtonElement).disabled = value;
    },
    /** Toggles a class on the element's parent (the guard track wrapper). */
    parentClass(id: string, cls: string, on: boolean): void {
      if (!changed(`#${id}.${cls}`, String(on))) return;
      node(id)?.parentElement?.classList.toggle(cls, on);
    },
  };
}

export function createFightApp(options: FightAppOptions = {}): FightApp {
  const root = options.root ?? document;
  const page = options.page ?? false;
  /** The registry both seats, every label and every drawing resolve by (#517). */
  const fighters: FighterRegistry = options.fighters ?? FIGHTERS;
  // One arena resolved at the mode entry: retries, restarts and resets reuse it.
  const arenas = options.arenas ?? ARENAS;
  const arenaMode = options.arenaMode ?? (options.practice ? 'practice' : 'standalone');
  const storyHint = arenaMode === 'story' ? createStoryHint() : null;
  const storyTechnique = arenaMode === 'story' ? new StoryTechnique() : null;
  let sawSlide = false;
  const arena = arenas.resolveFor(arenaMode, options.arena);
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
  const hud = createHudWriter(root, canvas);
  const startButton = query<HTMLButtonElement>('start');
  const pauseButton = query<HTMLButtonElement>('pause');
  const hitboxes = query<HTMLInputElement>('hitboxes');
  if (hitboxes && options.showHitboxes !== undefined) hitboxes.checked = options.showHitboxes;
  const difficulty = query<HTMLSelectElement>('difficulty');
  // The select starts on the shared choice; a change persists it for the next launch here and in the game.
  if (difficulty && options.difficulty) difficulty.value = options.difficulty;
  const soundButton = query<HTMLButtonElement>('sound');
  const fullscreenButton = query<HTMLButtonElement>('fullscreen');
  const trainingMode = query<HTMLInputElement>('training-mode');
  const trainingDummy = query<HTMLSelectElement>('training-dummy');
  const continueButton = query<HTMLButtonElement>('fight-continue');
  const quitButton = query<HTMLButtonElement>('fight-quit');
  const loadQuit = query<HTMLButtonElement>('load-quit');
  const loadStatus = query('load-status');
  /** Current loading or failure note; undefined means a ready fight with no standing instruction. */
  let loadNote: LoadNote | undefined;
  /**
   * Paints the note from its state and keeps the key and params on the element,
   * so the DOM translator re-applies the same state on a locale change; a
   * cleared note drops the key, so a later switch cannot resurrect it.
   */
  function paintLoadNote(): void {
    if (!loadStatus) return;
    if (!loadNote) {
      delete loadStatus.dataset.i18n;
      delete loadStatus.dataset.i18nParams;
      loadStatus.textContent = '';
      loadStatus.hidden = true;
      return;
    }
    if ('text' in loadNote) {
      delete loadStatus.dataset.i18n;
      delete loadStatus.dataset.i18nParams;
    } else {
      loadStatus.dataset.i18n = loadNote.key;
      if (loadNote.params) loadStatus.dataset.i18nParams = JSON.stringify(loadNote.params);
      else delete loadStatus.dataset.i18nParams;
    }
    loadStatus.textContent = loadNoteText(loadNote);
    loadStatus.hidden = false;
  }
  function setLoadNote(note: LoadNote | undefined): string {
    loadNote = note;
    paintLoadNote();
    return note ? loadNoteText(note) : '';
  }
  const nextScene = query<HTMLElement>('next-scene');
  const pauseRestart = query<HTMLButtonElement>('pause-restart');
  // Story-only settings entry (#309): the shared settings screen opens in the
  // pause card and closes back into the same fight.
  let settingsHost: HTMLElement | undefined;
  let settingsToggle: HTMLButtonElement | undefined;
  const pauseQuit = query<HTMLButtonElement>('pause-quit');
  const audio = new FightAudio();
  const controller = new AbortController();
  const signal = controller.signal;
  const latencyConfig = latencyGlobal();
  const latency: LatencyRecorder | undefined = latencyConfig
    ? createLatencyRecorder({ active: () => latencyConfig.active, label: () => latencyConfig.label, expireMs: latencyConfig.expireMs })
    : undefined;
  if (latency && latencyConfig) {
    latencyConfig.read = () => ({ timeOrigin: performance.timeOrigin, ...latency.snapshot(nowMs()) });
  }
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const camera = new FightCamera({ enabled: options.cameraEnabled ?? true, reducedMotion });
  const syncCameraFraming = (): void => {
    if (!assets) { camera.setFraming(undefined); return; }
    camera.setFraming(fightCameraFraming(
      session.view(), assets.manifest, hudCanvasInset(canvas, rootElement.querySelector('.hud')),
      reducedMotion, session.moves, fighters,
    ));
  };
  // The registered pair both seats run (#511): the stand's selector launches
  // any registered pair through one lineup; the story host keeps its p2
  // option and the practice host the Worker contract.
  let lineup = { p1: options.lineup?.p1 ?? 'boxer', p2: options.lineup?.p2 ?? options.opponent ?? 'worker' };
  const matchup = (): MatchConfig => ({ ...lineup, controllers: { p1: 'human', p2: 'ai' } });
  // The host owns the per-round randomness (#931): each fresh bout draws its
  // own uint32 seed here, so the CPU's weighted openings vary between rounds
  // while the simulation itself stays deterministic under a recorded seed.
  const drawRoundSeed = (): number => roundSeed(Math.random);
  let session = new FightSession(options.difficulty ?? 'street', false, undefined, undefined, matchup(), fighters, drawRoundSeed);
  let fight = session.state;
  camera.reset(fight);
  let soundEnabled = options.soundEnabled ?? false;
  let renderer: FightRenderer | undefined;
  let training: Trainer = noTraining;
  let lastPhase: Phase | undefined;
  let lastDrawPhase: Phase | undefined;
  let previousAction: FightView['player']['action'] | null = null;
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
  let assets: Assets | undefined;
  let practiceArtLoad: AbortController | undefined;
  let practiceArtFailed = false;
  let practiceResumeRequested = false;
  const rootElement = root instanceof HTMLElement ? root : document.body;
  // The saved P1 profile feeds the keyboard lookup on every event, so a rebind
  // made from the pause settings acts at once; a profile change also drops any
  // held key so the old layout never keeps walking, blocking or striking.
  let boundProfile = settings().controls.keyboard.p1;
  const dashButton = rootElement.querySelector<HTMLElement>('[data-input="dodge"]');
  const device = createDeviceInput(root, signal, () => !closed && (fight.phase === 'countdown' || fight.phase === 'fighting'), latency, () => soloKeyBindings(boundProfile));
  const offControls = subscribeSettings(() => {
    // The touch keycap hints ride every settings commit (#305): a keyboard
    // rebind, a locale switch and the reset all reach the visible buttons.
    applyTouchKeyHints(rootElement, page ? 'keys' : 'name');
    applyControlsHint(rootElement);
    refreshSlideTip();
    const next = settings().controls.keyboard.p1;
    if (next === boundProfile || keyboardProfilesEqual(boundProfile, next)) return;
    boundProfile = next;
    device.clear();
  });
  signal.addEventListener('abort', () => offControls(), { once: true });
  const guide = createGuide({
    root, signal, reducedMotion,
    assets: () => assets,
    facing: () => fight.player.facing,
    character: () => fight.match.p1,
    fighters,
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
    settingsToggle = document.createElement('button');
    settingsToggle.type = 'button';
    settingsToggle.id = 'fight-settings-toggle';
    settingsToggle.className = 'text-button';
    settingsToggle.dataset.i18n = 'hud:pause.settings';
    settingsToggle.textContent = i18n.t('hud:pause.settings');
    settingsHost = document.createElement('div');
    settingsHost.id = 'fight-settings-host';
    settingsHost.hidden = true;
    query('pause-card')?.append(settingsToggle, settingsHost);
    // The menu exit (#318) sits after the settings entry: the pause walk keeps
    // resume → guide → settings and ends on the way out.
    if (pauseQuit) {
      pauseQuit.hidden = false;
      query('pause-card')?.append(pauseQuit);
    }
    settingsToggle.addEventListener('click', () => { if (settingsOpen) closeSettings(); else showSettings(); }, { signal });
  }
  // The stand's way back to the intro card and its lineup selector (#511): the
  // shared reset boundary lands the same session rebuild a retry uses, without
  // starting the fight. Game and practice hosts never opt in.
  const lineupButton = query<HTMLButtonElement>('pause-lineup');
  if (options.lineupSelect && lineupButton) {
    lineupButton.hidden = false;
    lineupButton.addEventListener('click', () => { guide.hide(); reset(false); }, { signal });
  }
  let settingsOpen = false;
  let settingsRoot: Root | null = null;
  /** Leaves the settings panel; focus returns to the pause card's resume. */
  function closeSettings(): void {
    if (!settingsOpen) return;
    settingsOpen = false;
    settingsRoot?.unmount();
    settingsRoot = null;
    if (settingsHost) settingsHost.hidden = true;
    if (!closed && fight.phase === 'paused') query<HTMLButtonElement>('resume')?.focus({ preventScroll: true });
  }
  /** Opens the shared settings over the paused fight; the session stays untouched. */
  function showSettings(): void {
    if (closed || !settingsHost || fight.phase !== 'paused') return;
    settingsOpen = true;
    settingsHost.hidden = false;
    if (!settingsRoot) {
      settingsRoot = createRoot(settingsHost);
      settingsRoot.render(createElement(StoryPauseSettings, { onBack: () => closeSettings() }));
    }
  }
  const showSound = (): void => {
    if (!soundButton) return;
    soundButton.textContent = soundEnabled ? i18n.t('common:sound.template', { state: i18n.t('common:sound.on') }) : i18n.t('common:sound.template', { state: i18n.t('common:sound.off') });
    soundButton.setAttribute('aria-pressed', String(soundEnabled));
  };
  showSound();
  // The first-fight hint (#1008): a dismissal lasts the session, so the strip
  // cannot interrupt a fight the player has already read; a fresh launch — a
  // retry included — mounts a new app and shows the live bindings again.
  const hintEnabled = options.controlsHint ?? false;
  let hintDismissed = false;
  // Decide once per launch so reopening the strip cannot freeze a live fight.
  let hintReading = false;
  let readDecided = false;
  let readClock = 0;
  const hintOnScreen = (): boolean => !!query('controls-hint')?.getClientRects().length;
  if (hintEnabled) {
    query<HTMLButtonElement>('controls-hint-close')?.addEventListener('click', () => {
      hintDismissed = true;
      hintReading = false;
      canvas.focus({ preventScroll: true });
      update();
    }, { signal });
    query<HTMLButtonElement>('controls-hint-open')?.addEventListener('click', () => {
      hintDismissed = false;
      canvas.focus({ preventScroll: true });
      update();
    }, { signal });
    window.addEventListener('resize', () => { if (hintReading && !hintOnScreen()) hintReading = false; }, { signal });
  }
  function clearInput(): void {
    device.clear();
    session.clearInput();
  }
  const overlayNav = createPadNavigation({
    items: () => {
      const card = overlayCard();
      return card ? visibleFocusables(card) : [];
    },
    back: () => {
      // A practice dialog owns Back too; the page behind it keeps its own exit.
      const card = practice?.overlayCard();
      if (card) return visibleFocusables(card).find(element => element.hasAttribute('data-pad-back')) ?? null;
      return visibleFocusables(rootElement).find(element => element.hasAttribute('data-pad-back')) ?? null;
    },
  });
  let overlayOpen = false;
  function overlayCard(): HTMLElement | null {
    if (guide.open) return hud.node('guide-card');
    // A practice dialog owns the pad while it is open, even over the pause card.
    const practiceCard = practice?.overlayCard() ?? null;
    if (practiceCard) return practiceCard;
    if (fight.phase === 'paused') return hud.node('pause-card');
    if (fight.phase === 'menu') return hud.node('intro-card');
    if (fight.phase === 'win' || fight.phase === 'loss' || fight.phase === 'draw') return hud.node('result-card');
    return null;
  }
  function pollPad(now: number): void {
    // Overlays confirm on the fixed physical menu layout; the fight samples the
    // saved P1 layout, and a rebind rearms the reader so held buttons never
    // strike or confirm across the layer change.
    const open = overlayCard() !== null;
    pad.mapping = open ? MENU_PAD_PROFILE : settings().controls.gamepad.p1;
    const result = device.pollPad(fight.phase === 'fighting' || fight.phase === 'countdown');
    const snapshot = result.snapshot;
    updatePadPanel(snapshot);
    if (snapshot.status === 'disconnected' && lastPadStatus === 'ready') setPause();
    if (snapshot.status !== lastPadStatus) refreshSlideTip();
    lastPadStatus = snapshot.status;
    if (result.pause && !padCaptureActive()) {
      // A settings capture holds the pause edge: nothing behind the panel may
      // resume or restart while the capture listens for a pad button.
      if (fight.phase === 'paused') resume();
      else if (fight.phase === 'fighting' || fight.phase === 'countdown' || fight.phase === 'ending') setPause();
    }
    if (open !== overlayOpen) { overlayOpen = open; overlayNav.reset(); }
    if (open && !padCaptureActive()) overlayNav.handle(snapshot, now);
  }
  function updatePadPanel(snapshot: PadSnapshot): void {
    hud.dataset('pad', snapshot.status);
    hud.dataset('padFamily', snapshot.family ?? '');
    hud.dataset('padHeld', snapshot.actions.join(','));
    hud.dataset('padDirections', (['left', 'right', 'up', 'down'] as const)
      .filter(key => snapshot.directions[key]).join(','));
    // Only a real controller state is shown: a waiting pad and its full layout stay silent.
    const show = snapshot.status !== 'waiting';
    hud.text('gamepad-state', show ? padStatusText(snapshot) : '');
    hud.bool('gamepad-state', 'hidden', !show);
    hud.data('gamepad-state', 'state', snapshot.status);
  }
  function chosenDifficulty(): Difficulty {
    if (page && difficulty) return difficulty.value === 'warmup' ? 'warmup' : 'street';
    return options.difficulty ?? 'street';
  }
  function reset(play = true, keepPaused = false): void {
    sawSlide = false;
    readClock = 0;
    latency?.cancel('restart', nowMs());
    const next = new FightSession(chosenDifficulty(), page && (trainingMode?.checked ?? false), undefined, session.moves, matchup(), fighters, drawRoundSeed);
    session.dispose(); session = next;
    // Practice always stages its selected lesson in the fresh session.
    if (practice) { session.dispose(); session = sessionOf(practice.prepare()); }
    fight = session.state;
    camera.setBaseline(page && (trainingMode?.checked ?? false));
    syncCameraFraming();
    camera.reset(fight);
    if (!practice && next.state.training.enabled && trainingDummy) next.training.setDummy(trainingDummy.value as typeof fight.training.dummy);
    renderer?.clear();
    clearInput();
    driver.reset(); lastPhase = keepPaused ? 'paused' : undefined; lastDrawPhase = undefined; previousAction = null;
    if (play) {
      session.start();
      // A countdown that becomes ready while the tab is hidden or the window is
      // blurred waits behind the pause card; focus return alone never resumes it.
      if (keepPaused || hostInactive()) setPause();
      else {
        audio.setEnabled(soundEnabled);
        audio.resume();
        canvas.focus({ preventScroll: true });
      }
    }
    training.reset();
    update();
    if (hintEnabled && play && !readDecided) {
      readDecided = true;
      hintReading = hintOnScreen();
    }
  }
  function setPause(): void {
    if (fight.phase === 'paused') return;
    latency?.cancel('pause', nowMs());
    session.pause();
    clearInput();
    audio.stop();
    driver.reset();
    update();
  }
  function resume(): void {
    if (fight.phase !== 'paused') return;
    if (practiceArtLoad) {
      practiceResumeRequested = true;
      return;
    }
    if (practiceArtFailed) {
      startPracticeLesson(false);
      return;
    }
    closeSettings();
    session.resume();
    clearInput();
    audio.setEnabled(soundEnabled);
    audio.resume();
    driver.reset();
    canvas.focus({ preventScroll: true });
    update();
  }
  /**
   * The shared label boundary (#511): both HUD seats and the arena canvas name
   * the fighters actually sitting in them. Always applied, so returning to the
   * default pair — by selection or by an imported moment (#516) — rewrites the
   * labels a previous non-default lineup had left. The shipped shell names the
   * default matchup verbatim, so the default pair gets its own arena label back
   * instead of the generic matchup template; a mirror adds the seat marks the
   * per-character labels take.
   */
  function applyLineupPresentation(): void {
    if (!page) {
      applyTouchFighter(rootElement, lineup.p1, fighters);
      const inputs = fighterTouchInputs(lineup.p1, fighters);
      for (const button of rootElement.querySelectorAll<HTMLButtonElement>('.touch-controls [data-input]')) {
        button.hidden = !inputs.includes(button.dataset.input!);
      }
    }
    const marks = lineup.p1 === lineup.p2
      ? { left: i18n.t('game:versus.seat.p1'), right: i18n.t('game:versus.seat.p2') }
      : undefined;
    applyHudFighters(rootElement, lineup.p1, lineup.p2, marks, fighters);
    applyArenaCanvasName(rootElement, lineup.p1, lineup.p2, marks, fighters);
    if (lineup.p1 === 'boxer' && lineup.p2 === 'worker') {
      const canvas = rootElement.querySelector('#arena');
      canvas?.setAttribute('data-i18n-aria', 'hud:aria.arena');
      canvas?.removeAttribute('data-i18n-params');
      canvas?.setAttribute('aria-label', i18n.t('hud:aria.arena'));
    }
  }
  /**
   * One lineup boundary for setup, restart and reselection: the registry
   * validates both ids, the labels and the seat markers follow the pair, the
   * host hears back before the session is rebuilt, and the same reset a retry
   * uses stages the fight.
   */
  function setLineup(next: { p1: CharacterId; p2: CharacterId }): void {
    if (closed) return;
    // A typo must fail here as a named registry error, never as a broken session.
    fighters.descriptor(next.p1);
    fighters.descriptor(next.p2);
    lineup = { ...next };
    applyLineupPresentation();
    // Identical mirrored lineups only (#290): the plates answer «which one is mine».
    if (renderer) renderer.seatMarkers = lineup.p1 === lineup.p2;
    options.onLineupChange?.(lineup);
    reset(fight.phase !== 'menu');
    // A scoped presentation holds the art of the pair it loaded for (#940): a
    // new pair reloads it, the catalog scope already carries every drawing.
    if (options.artScope === 'lineup') { void load(); return; }
    renderer?.draw(session.view(), hitboxes?.checked ?? false, camera.view());
  }
  function refreshSlideTip(): void {
    if (!sawSlide || fight.phase !== 'loss') return;
    const copy = query('result-copy');
    if (!copy) return;
    const device = activeGuideDevice();
    const down = device === 'keyboard' ? keyLabel(settings().controls.keyboard.p1.down[0] ?? 'ArrowDown') : '↓';
    const { block, light } = device === 'touch'
      ? { block: i18n.t('hud:touch.block'), light: i18n.t('hud:touch.light') }
      : guideDeviceLabels(device, 1).buttons;
    const line = (tip: string, keys: string): HTMLElement => {
      const row = document.createElement('span'), command = document.createElement('b');
      row.className = 'slide-step';
      command.textContent = keys;
      row.append(tip, ' ', command, '.');
      return row;
    };
    copy.replaceChildren(line(i18n.t('hud:result.slideGuard'), `${down} + ${block}`), ' ',
      line(i18n.t('hud:result.slideCounter'), light));
    const [lean, knees] = assets?.sliderKneeSlide ?? [];
    if (lean && knees) {
      const poses = document.createElement('span');
      poses.className = 'slide-poses';
      poses.setAttribute('aria-hidden', 'true');
      poses.append(lean, knees);
      copy.prepend(poses);
    }
  }
  if (arenaMode === 'story') window.addEventListener('resize', refreshSlideTip, { signal });
  function result(): void {
    const won = fight.phase === 'win', draw = fight.phase === 'draw';
    setText('result-label', fight.remaining <= 0 ? i18n.t('hud:result.labelTime') : won ? i18n.t('hud:result.labelWin') : i18n.t('hud:result.labelEnd'));
    setText('result-title', won ? i18n.t('hud:result.titleWin') : draw ? i18n.t('hud:result.titleDraw') : i18n.t('hud:result.titleLoss'));
    if (sawSlide && fight.phase === 'loss') refreshSlideTip();
    else setText('result-copy', won ? winCopy(fight.match.p2, fighters) : draw ? i18n.t('hud:result.copyDraw') : lossCopy(fight.match.p2, fight.difficulty));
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
      b.textContent = i18n.t('hud:stats.seconds', { time: Math.ceil(90 - fight.remaining) });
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
      hud.text(`${name}-hp`, `${fighter.hp} / ${fighter.maxHp}`);
      hud.style(`${name}-health`, 'width', `${fighter.hp / fighter.maxHp * 100}%`);
      hud.attr(`${name}-health`, 'aria-valuenow', String(fighter.hp));
      hud.style(`${name}-guard`, 'width', `${fighter.guard}%`);
      hud.attr(`${name}-guard`, 'aria-valuenow', String(Math.round(fighter.guard)));
      hud.attr(`${name}-guard`, 'aria-valuetext', `${Math.round(fighter.guard)}%${fighter.guard < 30 ? i18n.t('hud:guardLowSuffix') : ''}`);
      hud.parentClass(`${name}-guard`, 'low-guard', fighter.guard < 30);
      hud.text(`${name}-guard-value`, `${Math.round(fighter.guard)}%`);
      // The authoritative magazine of a shot-owning seat (#521): the seat's
      // declared grant shows the row, zero and reset read the live state.
      const seat: Seat = name === 'player' ? 'p1' : 'p2';
      const descriptor = fighters.descriptor(fight.match[seat]);
      const ownsShot = descriptor.grants.includes('shot');
      hud.bool(`${name}-ammo`, 'hidden', !ownsShot);
      if (ownsShot) {
        const ammo = fight.shot.ammo[name];
        hud.text(`${name}-ammo-value`, String(ammo));
        hud.dataset(`${name}Ammo`, String(ammo));
        hud.parentClass(`${name}-ammo`, 'empty-ammo', ammo <= 0);
        hud.attr(`${name}-ammo`, 'aria-label', i18n.t('hud:ammo.aria', { name: fighterName(fight.match[seat], fighters) }));
      } else {
        hud.dataset(`${name}Ammo`, '');
      }
      // Red '9' can charge cue (#1130): visible charge count on Bandit seats and diagnostic counters.
      const ownsCan = descriptor.grants.includes('banditNineCan');
      hud.bool(`${name}-can-charge`, 'hidden', !ownsCan);
      hud.parentClass(`${name}-can-charge`, 'has-can', ownsCan);
      if (ownsCan) {
        const canSeat = fight.banditNineCan.seats[name];
        hud.text(`${name}-can-charge-value`, String(canSeat.charge));
        hud.dataset(`${name}CanCharge`, String(canSeat.charge));
        hud.dataset(`${name}CanPending`, String(canSeat.pendingExec));
        hud.dataset(`${name}CanHealed`, String(canSeat.healedExec));
        hud.dataset(`${name}CanLastHeal`, String(canSeat.lastHeal));
        const canSel = fighter.action?.kind === 'banditNineCan' ? idleFallbackSprite(fight.match[seat], fighter, fight.time, fighters, session.moves) : null;
        hud.dataset(`${name}CanSprite`, canSel ? `${canSel.category}:${canSel.index}` : '');
        hud.parentClass(`${name}-can-charge`, 'empty-can', canSeat.charge <= 0);
        hud.attr(`${name}-can-charge`, 'aria-label', i18n.t('hud:canCharge.aria', { name: fighterName(fight.match[seat], fighters) }));
      } else {
        hud.dataset(`${name}CanCharge`, '');
        hud.dataset(`${name}CanPending`, '');
        hud.dataset(`${name}CanSprite`, '');
      }
      hud.dataset(`${name}X`, fighter.x.toFixed(1));
      hud.dataset(`${name}Y`, fighter.y.toFixed(1));
      hud.dataset(`${name}Action`, fighter.action?.kind ?? '');
      hud.dataset(`${name}Reaction`, fighter.reaction ?? '');
      hud.dataset(`${name}Stop`, fighter.stop.toFixed(3));
      hud.dataset(`${name}ActionTime`, String(fighter.action?.time ?? 0));
      hud.dataset(`${name}Hand`, fighter.action?.hand ?? '');
      hud.dataset(`${name}Facing`, String(fighter.facing));
      hud.dataset(`${name}Contacts`, fighter.action?.contacts?.join(',') ?? '');
      const cel = fighter.action ? celAt(fighter.action.kind, fighter.action.time, session.moves).cel.phase : '';
      hud.dataset(`${name}Cel`, cel);
      if (arenaMode === 'story' && fight.phase === 'fighting' && seat === 'p2' && fight.match.p2 === 'slider'
          && fighter.action?.kind === 'sliderKneeSlide' && cel === 'active') sawSlide = true;
      const boomerangRoute = fight.umbrellaBoomerang.routes[name];
      const umbrella = umbrellaPropForFighter(fighter, session.moves, boomerangRoute);
      hud.dataset(`${name}Umbrella`, umbrella ? `${umbrella.prop}@${umbrella.rotation}:${umbrella.bloom}` : '');
      const hotGroup = fight.hotSet.groups[name];
      hud.dataset(`${name}HotSet`, hotGroup ? `live@${hotGroup.age.toFixed(3)}:${hotGroup.spikes.length}:${hotGroup.hits}:${hotGroup.blocks}:${hotGroup.suppressed}` : '');
      hud.dataset(`${name}HotSetSpikes`, hotGroup ? hotGroup.spikes.map(spike => `${spike.trackId}@${spike.x.toFixed(1)},${spike.y.toFixed(1)},${spike.age.toFixed(3)}`).join(';') : '');
      const hotLast = fight.hotSet.lastResult[name];
      hud.dataset(`${name}HotSetLast`, hotLast ? `${hotLast.result}@${hotLast.hits}:${hotLast.blocks}:${hotLast.suppressed}` : '');
      hud.dataset(`${name}Boomerang`, boomerangRoute
        ? `${boomerangRoute.phase}@${boomerangRoute.x.toFixed(1)}:${boomerangRoute.y.toFixed(1)}:${boomerangRoute.time.toFixed(3)}:${boomerangRoute.age.toFixed(3)}:${boomerangRoute.outboundContacted ? 1 : 0}:${boomerangRoute.inboundContacted ? 1 : 0}`
        : '');
      const boomerangCatch = umbrellaBoomerangCatchPose(fighter, boomerangRoute);
      hud.dataset(`${name}BoomerangCatch`, boomerangCatch === null ? '' : String(boomerangCatch));
      const liveFlight = fight.umbrellaFlight.slots[name];
      hud.dataset(`${name}Flight`, liveFlight
        ? `${liveFlight.latched ? (liveFlight.descending ? 'descending' : 'steering') : 'startup'}:${liveFlight.holdArmed ? 1 : 0}:${liveFlight.targetX === null ? '' : liveFlight.targetX.toFixed(1)}`
        : '');
      const trolley = trolleyPropForFighter(fighter, session.moves);
      hud.dataset(`${name}Trolley`, trolley ? `${trolley.prop}@${trolley.gear}:${trolley.offsetX.toFixed(1)}` : '');
      const wrap = fight.trolley.wraps[name];
      hud.dataset(`${name}TrolleyWrap`, wrap ? `${wrap.phase}@${wrap.x.toFixed(1)}:${wrap.time.toFixed(3)}:${wrap.contacted ? 1 : 0}` : '');
      const catchPose = trolleyWrapCatchPose(fighter, wrap);
      hud.dataset(`${name}TrolleyCatch`, catchPose === null ? '' : String(catchPose));
      hud.dataset(`${name}Guard`, String(fighter.guard));
      hud.dataset(`${name}Dodge`, String(fighter.dodge));
      hud.dataset(`${name}Dash`, fighter.dash ? `${dashPhase(fighter.dash)}@${fighter.dash.time.toFixed(3)}` : '');
      hud.dataset(`${name}DashCooldown`, fighter.dashCooldown.toFixed(2));
      const dog = fight.dogSummon.active[name];
      hud.dataset(`${name}Dog`, dog ? `${dog.phase}@${dog.callTime.toFixed(3)}${dog.outcome ? `:${dog.outcome}` : ''}` : '');
      hud.dataset(`${name}SpecialPause`, fight.grandma[seat].specialPause.toFixed(3));
      hud.dataset(`${name}AttackPause`, fight.grandma[seat].attackPause.toFixed(3));
    }
    // The dirt clod's diagnostic contract (#261): the flying projectile and the confirmed face effect.
    const clod = fight.dirtFlick.active[0];
    hud.dataset('clods', String(fight.dirtFlick.active.length));
    hud.dataset('clodX', clod ? clod.x.toFixed(1) : '');
    hud.dataset('clodY', clod ? clod.y.toFixed(1) : '');
    hud.dataset('faceStun', fight.dirtFlick.faceStun.player ? fight.dirtFlick.faceStun.player.remaining.toFixed(2) : '');
    // The Ticket No. 111's diagnostic contract (#1036): the flying ticket and its world point.
    const ticket = fight.ticket.active[0];
    hud.dataset('tickets', String(fight.ticket.active.length));
    hud.dataset('ticketX', ticket ? ticket.x.toFixed(1) : '');
    // Stool Backflip's diagnostic contract (#1142): placed floor stools and flying tumbling stools.
    const stoolFlight = fight.stool.active[0];
    const stoolGround = fight.stool.ground.player ?? fight.stool.ground.worker ?? null;
    hud.dataset('stools', String(fight.stool.active.length));
    hud.dataset('stoolX', stoolFlight ? stoolFlight.x.toFixed(1) : '');
    hud.dataset('stoolY', stoolFlight ? stoolFlight.y.toFixed(1) : '');
    hud.dataset('stoolAngle', stoolFlight ? stoolFlight.angle.toFixed(3) : '');
    hud.dataset('stoolAge', stoolFlight ? stoolFlight.age.toFixed(3) : '');
    hud.dataset('stoolGround', stoolGround ? '1' : '0');
    hud.dataset('stoolGroundX', stoolGround ? stoolGround.x.toFixed(1) : '');
    hud.dataset('stoolGroundY', stoolGround ? stoolGround.y.toFixed(1) : '');
    // Ground Wave diagnostic contract (#1126): live floor hazard origin, position, heading and outcome.
    const wave = fight.banditWave.active.find(item => !item.resolved) ?? fight.banditWave.active[0] ?? null;
    hud.dataset('banditWaves', String(fight.banditWave.active.length));
    hud.dataset('banditWaveX', wave ? wave.x.toFixed(1) : '');
    hud.dataset('banditWaveOrigin', wave ? wave.originX.toFixed(1) : '');
    hud.dataset('banditWaveFacing', wave ? String(wave.facing) : '');
    hud.dataset('banditWaveAge', wave ? wave.age.toFixed(3) : '');
    hud.dataset('banditWaveResolved', wave ? String(wave.resolved) : '');
    hud.dataset('banditWaveOutcome', wave?.outcome ?? '');
    const slab = fight.banditTile.active.find(item => !item.resolved) ?? fight.banditTile.active[0] ?? null;
    hud.dataset('banditTiles', String(fight.banditTile.active.length));
    hud.dataset('banditTileX', slab ? slab.x.toFixed(1) : '');
    hud.dataset('banditTileY', slab ? slab.y.toFixed(1) : '');
    hud.dataset('banditTileOrigin', slab ? slab.originX.toFixed(1) : '');
    hud.dataset('banditTileFacing', slab ? String(slab.facing) : '');
    hud.dataset('banditTileAge', slab ? slab.age.toFixed(3) : '');
    hud.dataset('banditTileResolved', slab ? String(slab.resolved) : '');
    hud.dataset('banditTileOutcome', slab?.outcome ?? '');
    hud.dataset('banditTileCrack', String(banditTileCracks(fight).length));
    const liveThrow = fight.sideThrow?.live ?? null;
    hud.dataset('sideThrow', liveThrow ? `${liveThrow.owner}>${liveThrow.target}` : '');
    hud.dataset('sideThrowReleased', liveThrow ? String(liveThrow.released) : '');
    hud.dataset('sideThrowSwap', liveThrow ? String(liveThrow.swap) : '');
    hud.dataset('sideThrowFacing', liveThrow ? String(liveThrow.facing) : '');
    hud.dataset('sideThrowLanding', liveThrow ? liveThrow.landingX.toFixed(1) : '');
    const liveMark = fight.backToMark?.live ?? null;
    hud.dataset('backToMark', liveMark ? `${liveMark.owner}>${liveMark.target}` : '');
    hud.dataset('backToMarkReleased', liveMark ? String(liveMark.released) : '');
    hud.dataset('backToMarkSwap', liveMark ? String(liveMark.swap) : '');
    hud.dataset('backToMarkFacing', liveMark ? String(liveMark.facing) : '');
    hud.dataset('backToMarkReleaseX', liveMark ? liveMark.releaseX.toFixed(1) : '');
    const liveDance = fight.lastDance?.live ?? null;
    hud.dataset('lastDance', liveDance ? `${liveDance.owner}>${liveDance.target}` : '');
    hud.dataset('lastDanceStage', liveDance ? liveDance.stage : '');
    const loopGeom = liveDance && assets
      ? lastDanceLoopGeometry(fight, liveDance.owner, assets.manifest, { reducedMotion, catalog: session.moves, fighters })
      : null;
    hud.dataset('lastDanceLoopX', loopGeom ? (loopGeom.ring.reduce((sum, p) => sum + p[0], 0) / loopGeom.ring.length).toFixed(2) : '');
    hud.dataset('lastDanceLoopY', loopGeom ? (loopGeom.ring.reduce((sum, p) => sum + p[1], 0) / loopGeom.ring.length).toFixed(2) : '');
    hud.dataset('lastDanceAnkleX', loopGeom ? loopGeom.ankle.x.toFixed(2) : '');
    hud.dataset('lastDanceAnkleY', loopGeom ? loopGeom.ankle.y.toFixed(2) : '');
    hud.dataset('lastDanceAnkleHeight', liveDance ? liveDance.ankleHeight.toFixed(2) : '');
    for (const name of ['player', 'worker'] as const) {
      hud.dataset(`${name}Blind`, fight[name].blind > 0 ? fight[name].blind.toFixed(3) : '');
      const sky = fight[name].action?.kind === 'banditSkyBelly' ? fight[name].action.sky : undefined;
      hud.dataset(`${name}SkyLanding`, sky?.landing != null ? sky.landing.toFixed(1) : '');
    }
    hud.dataset('playerUmbrellaSlot', fight.umbrella.slots.player.availability);
    hud.dataset('workerUmbrellaSlot', fight.umbrella.slots.worker.availability);
    hud.dataset('playerTrolleySlot', fight.trolley.slots.player.availability);
    hud.dataset('workerTrolleySlot', fight.trolley.slots.worker.availability);
    // Case Closed's diagnostic contract (#733): the live pass and its world point.
    const flight = fight.folder.active[0];
    hud.dataset('folders', String(fight.folder.active.length));
    hud.dataset('folderOwner', flight?.owner ?? '');
    hud.dataset('folderX', flight ? flight.x.toFixed(1) : '');
    hud.dataset('folderY', flight ? flight.y.toFixed(1) : '');
    hud.dataset('folderAge', flight ? flight.age.toFixed(3) : '');
    // The released shot's diagnostic contract (#732): the live bullet, its aim and point.
    const bullet = fight.shot.active[0];
    hud.dataset('shots', String(fight.shot.active.length));
    hud.dataset('shotOwner', bullet?.owner ?? '');
    hud.dataset('shotKind', bullet?.kind ?? '');
    hud.dataset('shotX', bullet ? bullet.x.toFixed(1) : '');
    hud.dataset('shotY', bullet ? bullet.y.toFixed(1) : '');
    hud.dataset('shotDistance', bullet ? bullet.distance.toFixed(1) : '');
    // The brick toss's diagnostic contract (#891): the live flight and its world point.
    const brick = fight.brickToss.active[0];
    hud.dataset('bricks', String(fight.brickToss.active.length));
    hud.dataset('brickOwner', brick?.owner ?? '');
    hud.dataset('brickX', brick ? brick.x.toFixed(1) : '');
    hud.dataset('brickY', brick ? brick.y.toFixed(1) : '');
    hud.dataset('brickAge', brick ? brick.age.toFixed(3) : '');
    const p = fight.player;
    let guardState = 'idle', guardText = '';
    if (phase === 'fighting' && p.guard === 0) {
      guardState = 'broken';
      guardText = fight.held.block && p.stun <= 0 ? i18n.t('hud:guardText.release') : i18n.t('hud:guardText.broken');
    }
    else if (phase === 'fighting' && p.reaction === 'guard') { guardState = 'impact'; guardText = p.crouch ? i18n.t('hud:guardText.impactLow') : i18n.t('hud:guardText.impactHigh'); }
    else if (phase === 'fighting' && p.blocking) { guardState = p.crouch ? 'low' : 'high'; guardText = p.crouch ? i18n.t('hud:guardText.low') : i18n.t('hud:guardText.high'); }
    else if (phase === 'fighting' && fight.held.block) {
      guardState = 'unavailable';
      guardText = p.action ? i18n.t('hud:guardText.afterAttack') : p.y > 0 ? i18n.t('hud:guardText.airborne')
        : p.dodge > 0 ? i18n.t('hud:guardText.afterDodge') : i18n.t('hud:guardText.stunned');
    }
    hud.data('guard-state', 'state', guardState);
    hud.text('guard-state', guardText);
    hud.bool('guard-state', 'hidden', !guardText);
    const technique = fight.player.action?.kind === 'heavy' ? fight.player.action.hand === 'right' ? i18n.t('hud:technique.heavyRight') : i18n.t('hud:technique.heavyLeft')
      : fight.player.action ? i18n.t(`hud:moves.${fight.player.action.kind}`) : '';
    // The idle stance label is gone; the live move and queued series stay as feedback.
    const outcome = storyTechnique?.outcome(fight);
    const name = fight.comboQueue.length
      ? technique + ' → ' + fight.comboQueue.map(kind => i18n.t(`hud:moves.${kind}`)).join(' → ') : technique;
    const shown = outcome === 'miss' ? i18n.t('hud:technique.miss')
      : name ? i18n.t(`hud:technique.${outcome ?? 'template'}`, { name }) : '';
    if (storyTechnique) hud.data('player-technique', 'outcome', outcome ?? '');
    hud.text('player-technique', shown);
    hud.bool('player-technique', 'hidden', !shown);
    hud.dataset('playerBlock', guardState); hud.dataset('workerBlock', String(fight.worker.blocking));
    hud.text('timer', String(Math.ceil(fight.remaining)).padStart(2, '0'));
    hud.dataset('difficulty', fight.difficulty);
    hud.dataset('playerCharacter', fight.match.p1);
    hud.dataset('opponentCharacter', fight.match.p2);
    // Idle-fallback fighters report their declared clip per seat: the idle
    // drawing, the walk position and the live pose follow the occupant, not
    // the slot name.
    for (const [name, fighter] of [['player', fight.player], ['worker', fight.worker]] as const) {
      const character = fight.match[name === 'player' ? 'p1' : 'p2'];
      const markDraw = fighter.action?.kind === 'angelikaBackToMark' && assets
        ? fighterSprites(fighter, fighterControlFamily(character, fighters) === 'worker', assets.manifest, fight.time, fight.ending, reducedMotion, false, undefined, undefined, session.moves, character, fighters)[0]
        : undefined;
      hud.dataset(`${name}MarkSprite`, markDraw && markDraw.category === 'angelikaBackToMark' ? `${markDraw.category}:${markDraw.index}` : '');
      hud.dataset(`${name}MarkArtFacing`, markDraw && markDraw.category === 'angelikaBackToMark' ? String(markDraw.facing * backToMarkNativeFacing(markDraw.index)) : '');
      if (fighters.descriptor(character).art.reactions !== 'idle') continue;
      const walk = idleFallbackWalkPosition(character, fighter, fighters);
      hud.dataset(`${name}IdleCel`, walk === null ? String(fighterIdlePose(character, fight.time, fighters)) : '');
      hud.dataset(`${name}WalkCel`, walk === null ? '' : String(walk));
      hud.dataset(`${name}Pose`, String(idleFallbackPose(character, fighter, fight.time, fighters, session.moves)));
    }
    hud.dataset('training', String(fight.training.enabled)); hud.dataset('frozen', String(training.frozen()));
    hud.dataset('time', String(fight.time)); hud.dataset('aiIntent', fight.brain.intent); hud.dataset('gap', String(fight.training.gap));
    hud.dataset('aiWait', fight.aiWait.toFixed(2)); hud.dataset('aiResponse', fight.brain.response ?? '');
    hud.dataset('combo', String(fight.combo));
    hud.dataset('buffered', fight.buffered?.kind ?? ''); hud.dataset('comboQueue', fight.comboQueue.join(','));
    hud.dataset('transfer', fight.transfer?.victim ?? ''); hud.dataset('transferTime', String(fight.transfer?.time ?? 0)); hud.dataset('transferEndX', fight.transfer ? fight.transfer.endX.toFixed(1) : '');
    hud.dataset('playerTumbleResponse', fight.bandit.p1.tumbleResponse.toFixed(3)); hud.dataset('workerTumbleResponse', fight.bandit.p2.tumbleResponse.toFixed(3));
    hud.dataset('playerSideThrowResponse', fight.bandit.p1.throwResponse.toFixed(3)); hud.dataset('workerSideThrowResponse', fight.bandit.p2.throwResponse.toFixed(3));
    hud.dataset('playerBanditWaveResponse', fight.bandit.p1.waveResponse.toFixed(3)); hud.dataset('workerBanditWaveResponse', fight.bandit.p2.waveResponse.toFixed(3)); hud.dataset('playerBanditTileResponse', fight.bandit.p1.tileResponse.toFixed(3)); hud.dataset('workerBanditTileResponse', fight.bandit.p2.tileResponse.toFixed(3));
    hud.dataset('playerBanditSpecialResponse', fight.bandit.p1.specialResponse.toFixed(3)); hud.dataset('workerBanditSpecialResponse', fight.bandit.p2.specialResponse.toFixed(3));
    hud.dataset('playerBanditSpecialUses', String(fight.bandit.p1.specialUses)); hud.dataset('workerBanditSpecialUses', String(fight.bandit.p2.specialUses));
    const getup = fight.getup;
    hud.dataset('getupPolicy', getup.policy ? `${getup.policy.window}/${getup.policy.max}/${getup.policy.getup}` : 'off');
    hud.dataset('playerGetup', getup.state?.phase ?? '');
    hud.dataset('getupProgress', getup.state?.phase === 'getup' ? getup.state.progress.toFixed(3) : '');
    hud.dataset('getupDeadline', getup.state?.deadline != null ? Math.max(0, getup.state.deadline - fight.time).toFixed(3) : '');
    hud.dataset('phase', phase);
    hud.dataset('arena', arena.id);
    hud.dataset('loaded', renderer ? 'true' : 'false');
    const view = camera.view();
    hud.dataset('camera', camera.active ? 'on' : 'off');
    hud.dataset('cameraScale', view.scale.toFixed(4));
    hud.dataset('cameraLeft', (-view.x / view.scale).toFixed(2));
    hud.dataset('cameraTop', (-view.y / view.scale).toFixed(2));
    const ended = phase === 'win' || phase === 'loss' || phase === 'draw';
    training.refresh();
    hud.bool('overlay', 'hidden', phase === 'fighting' || phase === 'countdown' || phase === 'ending');
    const ending = fight.ending;
    const koProgress = ending ? Math.min(1, ending.elapsed / endingTiming[ending.stage]) : 0;
    hud.bool('ko-callout', 'hidden', !ending || ending.stage === 'fall');
    hud.text('ko-callout', ending?.reason === 'time' ? i18n.t('hud:result.koTime') : ending?.result === 'draw' ? i18n.t('hud:result.koDouble') : i18n.t('hud:result.ko'));
    hud.style('ko-callout', 'transform', `translate(-50%, -50%) scale(${reducedMotion || ending?.stage !== 'ko' ? 1 : 1 + .7 * Math.max(0, 1 - ending.elapsed / .25) ** 3})`);
    hud.style('ko-callout', 'opacity', String(ending?.stage === 'fade' ? 1 - koProgress : 1));
    hud.style('finish-fade', 'opacity', String(ending?.stage === 'fade' ? Math.min(1, ending.elapsed / endingTiming.fade) * .92 : 0));
    hud.dataset('ending', ending?.stage ?? ''); hud.dataset('endingTime', String(ending?.elapsed ?? 0));
    hud.dataset('endingReason', ending?.reason ?? '');
    hud.bool('intro-card', 'hidden', phase !== 'menu');
    hud.bool('pause-card', 'hidden', phase !== 'paused' || guide.open);
    if (guide.open && phase !== 'paused') guide.hide();
    hud.bool('result-card', 'hidden', !ended);
    hud.bool('pause', 'disabled', !['fighting', 'countdown', 'ending', 'paused'].includes(phase));
    hud.firstText('pause', phase === 'paused' ? i18n.t('hud:toolbar.resume') : i18n.t('hud:toolbar.pause'));
    // The first-fight hint (#1008) rides the toolbar row: visible from the
    // countdown through a pause review, hidden at the menu and the result card.
    const hintWindow = hintEnabled && (phase === 'countdown' || phase === 'fighting' || phase === 'paused');
    hud.bool('controls-hint', 'hidden', !hintWindow || hintDismissed);
    hud.bool('controls-hint-open', 'hidden', !hintWindow || !hintDismissed);
    hud.dataset('hintReading', String(hintReading));
    let callout = '';
    let calloutMode = '';
    if (phase === 'countdown') callout = fight.countdown > .55
      ? matchupCallout(fight.match.p1, fight.match.p2, fighters)
      : i18n.t('hud:callout.fight');
    else if (phase === 'fighting' && fight.combo > 1 && fight.comboTime > 0) {
      const percent = Math.round(fight.comboDamage / fight.worker.maxHp * 100);
      // The narrow chip wraps at the separator: the damage figure stays glued to the dot.
      callout = `${i18n.t('hud:callout.combo', { count: fight.combo })} ·\u00A0${i18n.t('hud:callout.comboDamage', { damage: fight.comboDamage, percent })}`;
      calloutMode = 'combo';
    }
    hud.text('callout', callout);
    hud.data('callout', 'mode', calloutMode);
    const attack = fight.worker.action, brain = fight.brain;
    hud.dataset('workerStage', String(brain.stage)); hud.dataset('workerStageTime', String(brain.stageTime));
    // The prepared-defense diagnostic (#414): the familiar kind the memory is currently meeting with a held stance.
    hud.dataset('workerPrepared', brain.prepared?.kind ?? '');
    // Only an actual threat or a real opening is worth a line; idle advice is gone.
    // The caption follows the registered opponent (#936): Worker-only cues stay
    // Worker-only, every other opponent gets a neutral phase cue or nothing.
    const hint = storyHint ? storyHint(fight, session.moves)
      : attack ? opponentAttackHint(fight.match.p2, attack.kind, attack.time, session.moves)
      : opponentIdleHint(fight.match.p2, brain.stageTime);
    hud.text('fight-hint', phase === 'ending' ? '' : hint);
    if (lastPhase !== phase) {
      const previous = lastPhase;
      lastPhase = phase;
      if (phase === 'ending') { latency?.cancel('ending', nowMs()); clearInput(); }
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
    // Host-specific practice UI has the final word over the shared callout.
    if (practice) practice.refresh(fight);
    else syncTouchDash(dashButton, fight, 'p1');
  }
  async function load(): Promise<void> {
    if (closed) return;
    // A retry supersedes the previous attempt; its late result must not touch the new screen.
    const generation = ++loadGeneration;
    loadAbort?.abort();
    const controller = new AbortController();
    loadAbort = controller;
    const deadline = watchArtLoad(controller);
    if (startButton) {
      startButton.disabled = true;
      // The loading label keeps its translation key on the element (#456): a
      // locale change while the art downloads re-applies the same label.
      startButton.dataset.i18n = 'hud:load.art';
      startButton.textContent = i18n.t('hud:load.art');
      startButton.hidden = false;
    }
    setLoadNote({ key: 'hud:load.prepare' });
    try {
      const loaded = await loadAssets({
        signal: controller.signal, arena: arena.id, arenas,
        onProgress: ({ loaded, total }) => {
          if (generation !== loadGeneration || controller.signal.aborted) return;
          deadline.progress();
          if (loaded === 1 || loaded % 8 === 0) setLoadNote({ key: 'hud:load.progress', params: { loaded, total } });
        },
        ...(practice || options.artScope === 'lineup' ? { lineup: practice?.lineup() ?? lineup, fighters } : {}),
      });
      if (closed || generation !== loadGeneration) return;
      assets = loaded;
      renderer = new FightRenderer(canvas, loaded, reducedMotion, () => session.moves, supportedRasterScale(options.renderScale), fighters);
      // Identical mirrored lineups only (#290): the plates answer «which one is mine».
      renderer.seatMarkers = lineup.p1 === lineup.p2;
      // The applied raster is observable so a test that asked for the reduced mode never silently gets the full one.
      canvas.dataset.renderScale = String(canvas.width / logicalArena.width);
      syncCameraFraming();
      camera.reset(fight);
      renderer.draw(session.view(), hitboxes?.checked ?? false, camera.view());
      if (startButton) {
        const startKey = options.startLabelKey ?? (page ? 'hud:load.startPage' : 'hud:load.reload');
        startButton.disabled = false;
        startButton.dataset.i18n = startKey;
        startButton.textContent = i18n.t(startKey);
        startButton.hidden = !page;
      }
      // A successful load needs no standing instruction: the start button already says what to do.
      setLoadNote(undefined);
      options.onReady?.();
    } catch (error) {
      if (closed || generation !== loadGeneration) return;
      // The failure keeps its catalog key and params, so the note follows a later locale switch (#465).
      const note: LoadNote = deadline.timedOut() ? { key: 'hud:load.timeout', params: { seconds: ART_LOAD_IDLE_MS / 1000 } }
        : error instanceof AssetLoadError ? { key: error.key, params: error.params }
        : error instanceof Error ? { text: error.message }
        : { key: 'hud:load.prepareFail' };
      const message = setLoadNote(note);
      if (startButton) {
        startButton.disabled = false;
        startButton.dataset.i18n = 'hud:load.reload';
        startButton.textContent = i18n.t('hud:load.reload');
        startButton.hidden = false;
      }
      options.onError?.(message);
    } finally {
      deadline.clear();
      if (generation === loadGeneration) {
        loadAbort = undefined;
        if (!closed) update();
      }
    }
  }
  function latencyCondition(): LatencyCondition {
    const player = fight.player;
    if (fight.hitstop > 0) return 'hitstop';
    if (player.stun > 0) return 'stunned';
    if (player.reaction) return 'reaction';
    if (player.action) return 'action';
    return 'ready';
  }
  function tick(dt: number): boolean {
    practice?.beforeStep(session);
    if (hintReading) {
      // Start combat on the same step that consumes the first input.
      readClock += dt;
      if (fight.phase === 'fighting') {
        if (device.idle() && readClock < HINT_READ_SECONDS) {
          renderer?.update(dt);
          camera.update(fight, dt);
          return true;
        }
        hintReading = false;
      }
    }
    const input = device.input();
    latency?.sample(nowMs(), latencyCondition());
    // The free-practice recorder routes recording and playback steps itself
    // (#292); the ordinary path samples the controlled seat only.
    if (!practice?.step(session, input)) session.stepFrame(input);
    storyTechnique?.step(fight);
    const action = fight.player.action;
    latency?.step(nowMs(), action?.kind ?? null, !!action && action !== previousAction, session.inputTrace ?? undefined);
    previousAction = action;
    practice?.afterStep(session);
    renderer?.events(session.view().events, session.view());
    for (const event of fight.events) audio.event(event, { player: fight.match.p1, worker: fight.match.p2 });
    renderer?.update(dt);
    syncCameraFraming();
    camera.update(fight, dt);
    return fight.phase === 'fighting' || fight.phase === 'countdown' || fight.phase === 'ending';
  }
  function practiceArtNote(key?: string, params: Record<string, unknown> = {}): void {
    const note = query('practice-art-status');
    if (!note) return;
    note.hidden = !key;
    if (key) note.dataset.i18n = key;
    else delete note.dataset.i18n;
    note.dataset.i18nParams = JSON.stringify(params);
    note.textContent = key ? i18n.t(key, params) : '';
  }

  function startPracticeLesson(keepPaused = false): void {
    if (!practice || !assets || closed) return;
    practiceArtLoad?.abort();
    practiceArtLoad = undefined;
    practiceArtFailed = false;
    practiceResumeRequested = !keepPaused;
    const currentAssets = assets;
    const needed = lineupSpriteCategories(practice.lineup(), fighters);
    const keep = new Set([...needed, ...lineupSpriteCategories(lineup, fighters)]);
    const missing = needed.filter(category => currentAssets[category].length === 0);
    const commit = () => {
      for (const category of loadedSpriteCategories(currentAssets)) {
        if (!keep.has(category)) currentAssets[category] = [];
      }
      practiceArtNote();
      reset(true, !practiceResumeRequested);
    };
    if (missing.length === 0) {
      commit();
      return;
    }
    setPause();
    practiceArtNote('hud:load.prepare');
    const request = new AbortController();
    practiceArtLoad = request;
    const deadline = watchArtLoad(request);
    void loadSpriteImages(missing, currentAssets.manifest, request.signal, ({ loaded, total }) => {
      if (practiceArtLoad !== request || request.signal.aborted) return;
      deadline.progress();
      if (loaded === 1 || loaded % 8 === 0) practiceArtNote('hud:load.progress', { loaded, total });
    }).then(images => {
      if (practiceArtLoad !== request) return;
      practiceArtLoad = undefined;
      Object.assign(currentAssets, images);
      commit();
    }).catch(() => {
      if (practiceArtLoad !== request) return;
      practiceArtLoad = undefined;
      practiceArtFailed = true;
      practiceArtNote('practice:free.artRetry');
    }).finally(deadline.clear);
  }

  const practice = options.practice?.({
    fight: () => fight,
    inputIdle: device.idle,
    startLesson: startPracticeLesson,
    pause: setPause,
    resume,
    canvas,
    assets: () => assets,
  }, fighters);
  training = page && trainingMode && options.training
    ? options.training(canvas, {
      session: () => session, fight: () => fight, clear: clearInput, step: () => { driver.step(tick); },
      // The editor keeps its baseline view: pointer coordinates and single-frame previews must match.
      draw: () => { update(); renderer?.draw(session.view(), hitboxes?.checked ?? false); },
      reset: () => reset(fight.phase !== 'menu'),
      replace: s => {
        session.dispose(); session = sessionOf(s); fight = session.state;
        // A restored moment brings its own registered lineup (#516): the app's
        // seat state, labels and seat markers follow the session it now runs.
        lineup = { p1: fight.match.p1, p2: fight.match.p2 };
        applyLineupPresentation();
        if (renderer) renderer.seatMarkers = lineup.p1 === lineup.p2;
        options.onLineupChange?.(lineup);
        clearInput(); driver.reset(); lastPhase = undefined; syncCameraFraming(); camera.reset(fight); renderer?.clear(); update(); renderer?.draw(session.view(), hitboxes?.checked ?? false, camera.view());
      },
    }, signal)
    : noTraining;
  hitboxes?.addEventListener('change', () => {
    renderer?.draw(session.view(), hitboxes.checked, camera.view());
    options.onHitboxesChange?.(hitboxes.checked);
  }, { signal });
  difficulty?.addEventListener('change', () => {
    options.onDifficultyChange?.(difficulty.value === 'warmup' ? 'warmup' : 'street');
  }, { signal });
  startButton?.addEventListener('click', () => { if (!renderer) { void load(); return; } reset(); }, { signal });
  query('resume')?.addEventListener('click', resume, { signal });
  query('pause-guide')?.addEventListener('click', () => guide.show(), { signal });
  pauseButton?.addEventListener('click', () => { if (fight.phase === 'paused') resume(); else setPause(); }, { signal });
  query('restart')?.addEventListener('click', () => { if (page) reset(); else options.onRetry?.(); }, { signal });
  pauseRestart?.addEventListener('click', () => reset(), { signal });
  continueButton?.addEventListener('click', () => options.onContinue?.(), { signal });
  quitButton?.addEventListener('click', () => options.onQuit?.(), { signal });
  loadQuit?.addEventListener('click', () => options.onQuit?.(), { signal });
  pauseQuit?.addEventListener('click', () => options.onQuit?.(), { signal });
  soundButton?.addEventListener('click', async () => {
    try {
      soundEnabled = await audio.toggle();
      showSound();
      options.onSoundChange?.(soundEnabled);
      if (fight.phase === 'paused' || fight.phase === 'menu') audio.stop();
    } catch { setText('sound', i18n.t('common:sound.unavailable')); }
  }, { signal });
  fullscreenButton?.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen(); else await root.querySelector('.arena-shell')?.requestFullscreen();
      const notice = query('state-label');
      if (notice) { notice.textContent = ''; notice.hidden = true; }
    } catch {
      const notice = query('state-label');
      if (notice) { notice.textContent = i18n.t('hud:toolbar.fullscreenError'); notice.hidden = false; }
    }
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
  const translateFight = (): void => {
    applyDomTranslations(rootElement);
    applyTouchKeyHints(rootElement, page ? 'keys' : 'name');
  };
  applyControlsHint(rootElement);
  applyLineupPresentation();
  translateFight();
  syncLangButtons();
  const offLocaleChange = onLocaleChange(() => {
    translateFight();
    // Locale-dependent text must rewrite even when the numbers did not change.
    hud.reset();
    showSound();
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
        // The settings panel closes the same way, back into the pause card.
        if (guide.open) guide.hide();
        else if (settingsOpen) closeSettings();
        else if (fight.phase === 'paused') resume();
        else setPause();
      }
      return;
    }
    // Practice owns R for an interrupted chain only.
    if (!practice && event.code === 'KeyR' && !event.repeat && renderer && fight.phase !== 'menu') {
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
    const active = (fight.phase === 'fighting' || fight.phase === 'countdown' || fight.phase === 'ending') && !training.frozen();
    driver.advance(dt, tick, { active, speed: training.speed() });
    if (active || lastDrawPhase !== fight.phase) {
      update();
      renderer?.draw(session.view(), hitboxes?.checked ?? false, camera.view());
      // The sample is the end of this frame's draw: a draw call alone is not a visible change.
      if (renderer && latency?.enabled()) latency.draw(nowMs(), playerDraw(fight.player, session.moves));
      lastDrawPhase = fight.phase;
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
    get lineup() { return lineup; },
    get arena() { return arena.id; },
    load,
    start(): void { if (closed || fight.phase !== 'menu') return; if (!renderer) { void load(); return; } reset(); },
    pause: setPause,
    resume,
    retry(): void { if (!closed) reset(); },
    setLineup,
    setSound(enabled: boolean): void {
      if (closed) return;
      soundEnabled = enabled;
      audio.setEnabled(enabled);
      showSound();
      if (!enabled) audio.stop();
    },
    close(): void {
      if (closed) return;
      latency?.cancel('close', nowMs());
      closed = true;
      closeSettings();
      loadGeneration++;
      loadAbort?.abort();
      loadAbort = undefined;
      practiceArtLoad?.abort();
      practiceArtLoad = undefined;
      offLocaleChange();
      controller.abort();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      clearInput();
      audio.stop();
      audio.dispose();
      practice?.close();
      renderer = undefined;
      session.dispose();
    },
  };
}
