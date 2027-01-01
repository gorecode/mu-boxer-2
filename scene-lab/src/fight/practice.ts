import type { PracticeHost, PracticeTools } from './app.ts';
import { i18n } from '../i18n/index.ts';
import { pad } from '../input/gamepad.ts';
import { typingTarget } from './device-input.ts';
import { hasAiProfile } from './character.ts';
import { type FightInput } from './control-input.ts';
import { type DummyRecipe, dummyRecipeSupported, missingDummyRecipeAbilities } from './dummy-recipe.ts';
import { DummyRecorder, DummyRecordingLimitError, MAX_DUMMY_RECORDING_STEPS, routedDummySeatInput } from './dummy-recorder.ts';
import { FreePracticeTrainer, prepareFreePractice } from './free-practice.ts';
import { activeGuideDevice, guideDeviceLabels } from './guide-device.ts';
import { guidePreviewCrop } from './guide-frame.ts';
import {
  LessonTrainer, lessonEligible, lessonIds, lessonMissingCapabilities, lessonSeries, prepareLesson, trainingBoundary,
  type LessonActors, type LessonId, type LessonProgress, type LessonResult,
} from './lessons.ts';
import { lessonGuide, type LessonCopy } from './lesson-guide.ts';
import { LessonDemo } from './lesson-demo.ts';
import { sessionOf, type Fight, type FightView, type FightSession } from './model.ts';
import { FightRenderer } from './render.ts';
import { formatRecipe, guideCopy, guideEntryByMove, type GuideDevice } from './move-guide.ts';
import { applyHudFighters, applyTouchFighter, fighterTouchInputs, syncTouchDash } from './shell.ts';
import { settings } from '../game/settings-store.ts';
import { versusChordActions, versusGuideEntries, versusGuideRow } from '../game/versus-guide.ts';
import '../guide-rows.css';
import { practiceCard, practiceDemo, practiceRecIndicator } from './practice-markup.ts';
import { FIGHTERS, fighterIds, fighterPubliclyPickable, type FighterRegistry, type VoluntaryAbility } from './fighters.ts';
import type { CharacterId } from './types.ts';

export { practiceCard, practiceDemo };

const isLesson = (value: string): value is LessonId => (lessonIds as readonly string[]).includes(value);
/** The picker also offers the free dummy session; the six exercises keep their ids. */
type PracticeChoice = LessonId | 'free';
const isChoice = (value: string): value is PracticeChoice => value === 'free' || isLesson(value);
const dummyModes = ['idle', 'guard', 'after-hit', 'cpu'] as const;
/** How long a completed exchange's hint stays above the running steps. */
const hintSeconds = 6;

/**
 * Touch buttons that can complete each exercise. Base directions and punches
 * stay available; only the secondary technique macros outside this set are
 * collapsed on the practice page.
 */
export const lessonControls: Record<LessonId, readonly string[]> = {
  combo: ['light', 'heavy'],
  mixed: ['light', 'leadKick', 'rearKick'],
  ram: ['left', 'right', 'light'],
  lowHigh: ['down', 'block'],
  punish: ['left', 'right', 'light'],
  heelSwap: ['left', 'right', 'leadKick', 'light'],
};

interface Hint { result: LessonResult; left: number }

/**
 * Continuous training page: the lesson is always live after the art loads.
 * The evaluator judges each exchange, a short hint reports it and the next
 * exchange re-arms at a natural boundary without a deadline.
 */
export function mountPractice(host: PracticeHost, fighters: FighterRegistry = FIGHTERS): PracticeTools {
  // The free-practice picker keeps its existing fighter choices (#791): every
  // registered fighter the public picker offers, the campaign Officer
  // included, while identities a dedicated host supplies explicitly stay out.
  // Eligibility derives from the publication state (#876): a staged or
  // placeholder identity never reaches the public seat pickers.
  const practiceIds = fighterIds(fighters).filter(id => fighterPubliclyPickable(id, fighters));
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
  const select = get<HTMLSelectElement>('practice-lesson');
  const hint = get('practice-hint');
  const state = get('practice-state'), tally = get('practice-tally'), note = get('practice-reason');
  const retry = get<HTMLButtonElement>('practice-retry-series');
  const shortcut = retry?.querySelector('kbd');
  let retryKey = false, retryPad = false, retryPointer = false, selectDown = false;
  const card = get('practice-card'), begin = get<HTMLButtonElement>('start');
  const callout = get('callout');
  const stepsList = get<HTMLOListElement>('practice-steps');
  const canvas = host.canvas;
  const pageRoot = canvas.closest('.practice-page');
  const controls = [...document.querySelectorAll<HTMLElement>('[data-input]')];
  const dashButton = controls.find(button => button.dataset.input === 'dodge') ?? null;
  const controller = new AbortController();
  const signal = controller.signal;
  const arsenal = pageRoot?.querySelector<HTMLElement>('.touch-controls');
  const resetArsenal = () => { if (arsenal) arsenal.scrollTop = 0; };
  // These breakpoints change how the primary controls wrap or dock beside the arena.
  for (const layout of [
    '(min-width: 500px) and (max-height: 560px)',
    '(min-width: 280px) and (max-width: 499px) and (max-height: 415px), (min-width: 500px) and (max-height: 260px)',
    '(max-width: 260px)',
  ]) {
    matchMedia(layout).addEventListener('change', () => {
      if (canvas.dataset.practiceMode === 'free') resetArsenal();
    }, { signal });
  }
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let trainer: LessonTrainer | undefined;
  let pendingChoice: PracticeChoice | undefined;
  /** The choice the live session was prepared with; a different picker value switches. */
  let activeChoice: PracticeChoice | undefined;
  let locale = i18n.language;
  let device = activeGuideDevice();
  let bindings = settings().controls;
  let marked: string | undefined;
  let guidanceToken = '';
  let hintMessage: Hint | undefined;
  /** Free-practice setup (#285): the acting roster decides both places. */
  let freePlayer: CharacterId = 'boxer';
  let freeDummy: CharacterId = 'worker';
  let freeDummyMode: (typeof dummyModes)[number] = 'idle';
  let freeTrainer: FreePracticeTrainer | undefined;
  let freeGuideToken = '';
  /** Last seat pair the HUD was painted with; a change rewrites the seat labels. */
  let hudSeatToken = '';

  // Lesson example: its own isolated session, rendered on a private canvas.
  const demoToggle = get<HTMLButtonElement>('practice-demo-toggle');
  const demoPanel = get('practice-demo');
  const demoCanvas = get<HTMLCanvasElement>('practice-demo-canvas');
  const demoCommand = get('practice-demo-command');
  const demoDevice = get('practice-demo-device');
  const demoVerdict = get('practice-demo-verdict');
  const demoError = get('practice-demo-error');
  const demoPlay = get<HTMLButtonElement>('practice-demo-play');
  const demoReplay = get<HTMLButtonElement>('practice-demo-replay');
  const demoClose = get<HTMLButtonElement>('practice-demo-close');
  let demo: LessonDemo | undefined;
  let demoRenderer: FightRenderer | undefined;
  let demoOff: HTMLCanvasElement | undefined;
  let demoPlaying = false;
  let demoBroken = false;
  let demoPausedFight = false;
  let demoAcc = 0;

  const text = (node: HTMLElement | null, value: string): void => { if (node && node.textContent !== value) node.textContent = value; };
  const selected = (): LessonId => {
    const value = select?.value ?? '';
    return isLesson(value) ? value : lessonIds[0];
  };
  const chosen = (): PracticeChoice => {
    const value = select?.value ?? '';
    return isChoice(value) ? value : lessonIds[0];
  };
  const characterName = (id: CharacterId): string => i18n.t(`hud:names.${id}`);
  /** The fighters the lessons and the free setup stage right now (#513). */
  const freeActors = (): LessonActors => ({ player: freePlayer, dummy: freeDummy });
  /** Whether the current lineup can stage the exercise at all. */
  const eligible = (id: LessonId): boolean => lessonEligible(id, freeActors(), fighters);
  /** Localized label of one capability the exercises and recipes name. */
  const abilityLabel = (ability: VoluntaryAbility | 'scoring'): string => ability === 'scoring'
    ? i18n.t('practice:capabilities.scoring')
    : ability === 'block' || ability === 'crouch' || ability === 'dash'
      ? i18n.t(`practice:abilities.${ability}`)
      : i18n.t(`hud:moves.${ability}`);
  /** One readable "who cannot stage what" line for the picker note. */
  const missingText = (seat: 'player' | 'dummy', ability: VoluntaryAbility | 'scoring'): string =>
    i18n.t(ability === 'scoring' ? 'practice:capabilities.missingScoring' : 'practice:capabilities.missing',
      { actor: characterName(seat === 'player' ? freePlayer : freeDummy), ability: abilityLabel(ability) });
  /** The select has a single line. The full command always lives below it. */
  const lessonName = (id: LessonId): string => {
    if (device !== 'touch' && lessonSeries[id]) {
      const keys = lessonCommand(id, device, 1);
      if (device === 'pad') return id === 'mixed' ? keys.replaceAll(' → ', ' · ') : keys;
      if (keys.length <= 13) return i18n.t('practice:lessons.keys', { keys });
    }
    return i18n.t(`practice:lessons.${id}`);
  };
  function options(): void {
    if (!select) return;
    // The picker offers an exercise only when the staged pair can run it (#513);
    // a lineup change keeps the value only while it stays eligible.
    const current = chosen();
    const offered = lessonIds.filter(eligible);
    const wanted = current !== 'free' && offered.includes(current) ? current : 'free';
    const freeOption = document.createElement('option');
    freeOption.value = 'free';
    freeOption.textContent = i18n.t('practice:free.label');
    select.replaceChildren(...offered.map(id => {
      const option = document.createElement('option');
      option.value = id; option.textContent = lessonName(id);
      return option;
    }), freeOption);
    select.value = wanted;
    syncPicker();
  }
  // The Standard pad cannot open the native select: the pause card offers the
  // same exercise choice as ordinary buttons, so the pad route stays complete.
  const pausePicker = document.createElement('div');
  pausePicker.id = 'practice-pause-picker';
  pausePicker.className = 'practice-pause-picker';
  const pauseLabel = document.createElement('p');
  pauseLabel.className = 'practice-pause-label';
  pauseLabel.setAttribute('data-i18n', 'practice:pickInPause');
  pauseLabel.textContent = i18n.t('practice:pickInPause');
  const pauseGrid = document.createElement('div');
  pauseGrid.className = 'practice-pause-grid';
  const pickerButtons = new Map<PracticeChoice, HTMLButtonElement>();
  const freePickerButton = document.createElement('button');
  freePickerButton.type = 'button';
  freePickerButton.dataset.practiceMode = 'free';
  freePickerButton.addEventListener('click', () => {
    if (select) select.value = 'free';
    closeDemo();
    requestChoice();
  }, { signal });
  pickerButtons.set('free', freePickerButton);
  pauseGrid.append(freePickerButton);
  for (const id of lessonIds) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.practiceLesson = id;
    button.addEventListener('click', () => {
      if (select) select.value = id;
      closeDemo();
      requestChoice();
    }, { signal });
    pickerButtons.set(id, button);
    pauseGrid.append(button);
  }
  // The exercises the staged pair cannot run stay out of the picker, and the
  // note names the missing capability instead of a silent gap (#513).
  const lessonNote = document.createElement('p');
  lessonNote.id = 'practice-lessons-note';
  lessonNote.className = 'practice-lessons-note';
  lessonNote.hidden = true;
  pausePicker.append(pauseLabel, pauseGrid, lessonNote);
  const pauseCard = get('pause-card');
  pauseCard?.insertBefore(pausePicker, get('resume'));
  function syncPicker(): void {
    const current = chosen();
    const hidden: string[] = [];
    for (const [id, button] of pickerButtons) {
      const label = id === 'free' ? i18n.t('practice:free.label') : lessonName(id);
      if (button.textContent !== label) button.textContent = label;
      if (button.getAttribute('aria-pressed') !== String(id === current)) button.setAttribute('aria-pressed', String(id === current));
      // An exercise the staged pair cannot run is not offered: the button leaves
      // the grid and its missing capability is explained in the note below.
      const offered = id === 'free' || eligible(id);
      if (button.hidden !== !offered) button.hidden = !offered;
      if (!offered) {
        hidden.push(`${lessonName(id)} — ${lessonMissingCapabilities(id, freeActors(), fighters)
          .map(entry => missingText(entry.seat, entry.ability)).join(', ')}`);
      }
    }
    const note = hidden.length ? `${i18n.t('practice:lessons.unavailable')} ${hidden.join(' ')}` : '';
    if (lessonNote.textContent !== note) lessonNote.textContent = note;
    lessonNote.hidden = !hidden.length;
  }
  function markControls(choice: PracticeChoice): void {
    // The panel follows the fighter the human drives: in a free session the chosen
    // fighter, while a take records the dummy seat (#349), lessons the staged
    // trainee (#513).
    const fighter = choice === 'free'
      ? recorder.info.state === 'recording' ? freeDummy : freePlayer
      : freePlayer;
    const token = `${choice}|${fighter}`;
    if (marked === token) return;
    marked = token;
    if (pageRoot) applyTouchFighter(pageRoot, fighter, fighters);
    const needed = new Set(choice === 'free'
      ? fighterTouchInputs(fighter, fighters)
      : lessonControls[choice]);
    // The chord buttons come from the same rows the guide prints (#723): a
    // command that holds two touch actions at once pins every button it names,
    // so the group stays co-visible inside the gameplay area (#726).
    const chords = versusChordActions(versusGuideEntries(fighter, fighters), fighter, fighters);
    for (const button of controls) {
      const input = button.dataset.input ?? '';
      if (choice !== 'free' && needed.has(input) && (input === 'leadKick' || input === 'rearKick')) {
        button.dataset.i18n = `practice:kicks.${input}`;
        text(button, i18n.t(`practice:kicks.${input}`));
      }
      button.dataset.lessonNeeded = String(needed.has(input));
      button.dataset.touchChord = String(chords.has(button.dataset.input ?? ''));
    }
  }
  // Free practice setup (#285): composition and dummy behavior change through the
  // pause as a clean rebuild; the guide repeats the chosen fighter's real commands.
  // The seats stage every registered fighter (#513), the campaign Officer included.
  const freeSetup = document.createElement('div');
  freeSetup.id = 'practice-free-setup';
  freeSetup.className = 'practice-free-setup';
  freeSetup.hidden = true;
  const freeButtons = new Map<string, HTMLButtonElement>();
  for (const group of [
    { key: 'player', labelKey: 'practice:free.player', values: practiceIds },
    { key: 'dummy', labelKey: 'practice:free.dummy', values: practiceIds },
    { key: 'mode', labelKey: 'practice:free.behavior', values: dummyModes },
  ] as const) {
    const label = document.createElement('p');
    label.className = 'practice-pause-label';
    label.setAttribute('data-i18n', group.labelKey);
    label.textContent = i18n.t(group.labelKey);
    freeSetup.append(label);
    const grid = document.createElement('div');
    grid.className = 'practice-pause-grid';
    for (const value of group.values) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset[group.key] = value;
      freeButtons.set(`${group.key}:${value}`, button);
      grid.append(button);
    }
    freeSetup.append(grid);
  }
  const freeAiNote = document.createElement('p');
  freeAiNote.id = 'practice-free-ai-note';
  freeAiNote.className = 'practice-free-note';
  freeAiNote.setAttribute('data-i18n', 'practice:free.aiNeutral');
  freeAiNote.textContent = i18n.t('practice:free.aiNeutral');
  freeAiNote.hidden = true;
  freeSetup.append(freeAiNote);
  // The recipe note explains a defensive mode the dummy seat cannot hold: the
  // buttons refuse the choice and the fallback stays the quiet idle (#513).
  const freeModeNote = document.createElement('p');
  freeModeNote.id = 'practice-free-mode-note';
  freeModeNote.className = 'practice-free-note';
  freeModeNote.hidden = true;
  freeSetup.append(freeModeNote);
  // Dummy recording (#292): one slot owned by the page host. The slot survives
  // session rebuilds; an active take or run dies with the session it drove.
  const recorder = new DummyRecorder(fighters);
  let takeSteps = 0;
  const recTitle = document.createElement('p');
  recTitle.className = 'practice-pause-label';
  recTitle.setAttribute('data-i18n', 'practice:free.record.title');
  recTitle.textContent = i18n.t('practice:free.record.title');
  const recState = document.createElement('p');
  recState.id = 'practice-free-record-state';
  recState.className = 'practice-free-record-state';
  recState.setAttribute('role', 'status');
  recState.setAttribute('aria-live', 'polite');
  const recGrid = document.createElement('div');
  recGrid.className = 'practice-pause-grid practice-free-record-grid';
  const recButtons = new Map<string, HTMLButtonElement>();
  for (const action of ['record', 'play', 'loop', 'clear', 'finish', 'cancel', 'stop'] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.rec = action;
    button.addEventListener('click', () => recAction(action), { signal });
    recButtons.set(action, button);
    recGrid.append(button);
  }
  const recNote = document.createElement('p');
  recNote.id = 'practice-free-record-note';
  recNote.className = 'practice-free-note';
  recNote.hidden = true;
  freeSetup.append(recTitle, recState, recGrid, recNote);
  canvas.closest('.arena-shell')?.insertAdjacentHTML('beforeend', practiceRecIndicator);
  const recIndicator = document.getElementById('practice-rec-indicator');
  /** Every recorder action in the pause continues the fight; clearing the slot stays in the pause. */
  function recAction(action: 'record' | 'play' | 'loop' | 'clear' | 'finish' | 'cancel' | 'stop'): void {
    const info = recorder.info;
    if (action === 'record') {
      if (info.state !== 'idle') return;
      takeSteps = 0;
      recorder.startRecording(freeDummy);
    } else if (action === 'finish') {
      if (info.state !== 'recording') return;
      try {
        recorder.finishRecording();
      } catch {
        // The mechanism refused the take and has already reset itself; the
        // re-sync below shows the kept slot instead of the stale take (#312).
      }
      takeSteps = 0;
      clearDummyTails();
    } else if (action === 'cancel') {
      if (info.state !== 'recording') return;
      recorder.cancelRecording();
      takeSteps = 0;
      clearDummyTails();
    } else if (action === 'play' || action === 'loop') {
      if (info.state !== 'idle' || info.character === null || info.character !== freeDummy) return;
      recorder.startPlayback(freeDummy, { loop: action === 'loop' });
    } else if (action === 'stop') {
      if (info.state !== 'playing') return;
      recorder.stopPlayback();
      clearDummyTails();
    } else if (action === 'clear') {
      if (info.state !== 'idle' || info.character === null) return;
      recorder.clear();
      syncRecord();
      return; // Slot bookkeeping: the pause stays open.
    }
    syncRecord();
    if (host.fight().phase === 'paused') host.resume();
  }
  /** Clears only the dummy seat's input tails; the controlled seat keeps its own commands. */
  function clearDummyTails(): void {
    sessionOf(host.fight()).training.clearDummyInput();
  }
  const freeGuideToggle = document.createElement('button');
  freeGuideToggle.type = 'button';
  freeGuideToggle.id = 'practice-free-guide';
  freeGuideToggle.className = 'text-button';
  freeGuideToggle.setAttribute('aria-expanded', 'false');
  freeGuideToggle.setAttribute('aria-controls', 'practice-free-guide-list');
  const freeGuideName = document.createElement('p');
  freeGuideName.id = 'practice-free-guide-name';
  const freeGuideList = document.createElement('div');
  freeGuideList.id = 'practice-free-guide-list';
  freeGuideList.className = 'practice-free-guide combat-guide-list';
  freeGuideList.hidden = true;
  freeSetup.append(freeGuideToggle, freeGuideName, freeGuideList);
  pauseCard?.insertBefore(freeSetup, pausePicker);
  // One visible way out (#1009): the pause card splits into a scrolling setup
  // area and a reserved action row, so resume and the exits stay reachable
  // while the long setup scrolls and no control ever sits under the row. The
  // buttons keep their ids and their relative order, so the routes and the pad
  // walk over the overlay stay the same.
  const pauseCardNode = get('pause-card');
  if (pauseCardNode) {
    const pauseScroll = document.createElement('div');
    pauseScroll.className = 'pause-scroll';
    const pauseActions = document.createElement('div');
    pauseActions.className = 'pause-actions';
    for (const id of ['resume', 'pause-guide', 'pause-restart', 'pause-lineup']) {
      const button = get(id);
      if (button) pauseActions.append(button);
    }
    for (const child of [...pauseCardNode.children]) {
      if (child !== pauseActions) pauseScroll.append(child);
    }
    const artStatus = document.createElement('p');
    artStatus.id = 'practice-art-status';
    artStatus.hidden = true;
    artStatus.setAttribute('role', 'status');
    pauseActions.prepend(artStatus);
    pauseCardNode.replaceChildren(pauseScroll, pauseActions);
  }
  function syncFreeSetup(): void {
    const free = chosen() === 'free';
    freeSetup.hidden = !free;
    if (freeSetup.hidden) return;
    // The CPU seat accepts every registered fighter (#513): a fighter without
    // its own brain answers through the generic neutral default instead.
    freeAiNote.hidden = hasAiProfile(freeDummy, fighters);
    const missingBlock = missingDummyRecipeAbilities('guard', freeDummy, fighters);
    if (missingBlock.length) {
      text(freeModeNote, i18n.t('practice:free.modesUnavailable', {
        character: characterName(freeDummy), ability: abilityLabel(missingBlock[0]!),
      }));
    } else if (!freeModeNote.hidden) text(freeModeNote, '');
    freeModeNote.hidden = !missingBlock.length;
    for (const [key, button] of freeButtons) {
      const [group, value] = key.split(':') as ['player' | 'dummy' | 'mode', string];
      let pressed = false, label = '', disabled = false;
      if (group === 'player') { pressed = value === freePlayer; label = characterName(value as CharacterId); }
      else if (group === 'dummy') { pressed = value === freeDummy; label = characterName(value as CharacterId); }
      else {
        pressed = value === freeDummyMode; label = i18n.t(`practice:free.modes.${value}`);
        // A defensive recipe the seat cannot hold is refused here: the execution
        // would fall back to idle anyway, so the choice never pretends (#513).
        disabled = (value === 'guard' || value === 'after-hit') && !dummyRecipeSupported(value as DummyRecipe, freeDummy, fighters);
      }
      if (button.textContent !== label) button.textContent = label;
      if (button.getAttribute('aria-pressed') !== String(pressed)) button.setAttribute('aria-pressed', String(pressed));
      if (button.disabled !== disabled) button.disabled = disabled;
    }
  }
  /**
   * Compact recorder state (#292): the pause line and buttons, the small arena
   * indicator and the diagnostic dataset. Runs per executed step and on every
   * pause entry, so the counts and the labels never fall behind the recorder.
   */
  function syncRecord(): void {
    const info = recorder.info;
    const free = chosen() === 'free';
    if (recIndicator) {
      recIndicator.hidden = !free || info.state === 'idle';
      if (recIndicator.dataset.rec !== info.state) recIndicator.dataset.rec = info.state;
      text(recIndicator, info.state === 'recording' ? i18n.t('practice:free.record.indicatorRec') : i18n.t('practice:free.record.indicatorPlay'));
    }
    if (!free) return;
    const idle = info.state === 'idle';
    const compatible = info.character === null || info.character === freeDummy;
    const hasSlot = info.character !== null;
    const labels: Record<string, string> = {
      record: i18n.t('practice:free.record.start'),
      play: i18n.t('practice:free.record.play'),
      loop: i18n.t('practice:free.record.loop'),
      clear: i18n.t('practice:free.record.clear'),
      finish: i18n.t('practice:free.record.finish'),
      cancel: i18n.t('practice:free.record.cancel'),
      stop: i18n.t('practice:free.record.stop'),
    };
    const shown: Record<string, boolean> = {
      record: idle, play: idle, loop: idle, clear: idle,
      finish: !idle && info.state === 'recording', cancel: !idle && info.state === 'recording',
      stop: info.state === 'playing',
    };
    const enabled: Record<string, boolean> = {
      record: idle,
      play: idle && hasSlot && compatible,
      loop: idle && hasSlot && compatible,
      clear: idle && hasSlot,
      // Finish waits for the first recorded step: the mechanism refuses an empty take (#312).
    finish: info.state === 'recording' && takeSteps > 0, cancel: info.state === 'recording', stop: true,
    };
    for (const [action, button] of recButtons) {
      if (button.hidden !== !shown[action]) button.hidden = !shown[action];
      if (button.textContent !== labels[action]) button.textContent = labels[action];
      if (button.disabled !== !enabled[action]) button.disabled = !enabled[action];
    }
    let stateLine: string;
    if (info.state === 'recording') {
      stateLine = i18n.t('practice:free.record.recording', { steps: takeSteps, limit: MAX_DUMMY_RECORDING_STEPS });
    } else if (info.state === 'playing') {
      stateLine = i18n.t('practice:free.record.playing', {
        position: info.position, steps: info.steps,
        mode: i18n.t(info.loop ? 'practice:free.record.loopOn' : 'practice:free.record.loopOff'),
      });
    } else if (info.character !== null) {
      stateLine = i18n.t('practice:free.record.slot', { character: characterName(info.character), steps: info.steps, limit: MAX_DUMMY_RECORDING_STEPS });
    } else {
      stateLine = i18n.t('practice:free.record.empty');
    }
    text(recState, stateLine);
    const mismatch = idle && info.character !== null && !compatible;
    recNote.hidden = !mismatch;
    if (mismatch && info.character !== null) text(recNote, i18n.t('practice:free.record.mismatch', { character: characterName(info.character) }));
    // The diagnostic contract of the browser tests: recorder state on the arena canvas.
    canvas.dataset.freeRecorder = info.state;
    canvas.dataset.freeRecorderSlot = info.character ?? '';
    canvas.dataset.freeRecorderSteps = String(info.state === 'recording' ? takeSteps : info.steps);
    canvas.dataset.freeRecorderPosition = String(info.position);
    canvas.dataset.freeRecorderLoop = String(info.loop);
  }
  /** Rebuilds the guide rows only when the driven seat, locale, device or side changed. */
  function renderFreeGuide(fight: FightView): void {
    const device = activeGuideDevice();
    // The catalog repeats the commands of the seat the human drives (#303): while
    // a take records that seat is the dummy, so its facing reads the commands too (#349).
    const recording = recorder.info.state === 'recording';
    const driven = recording ? freeDummy : freePlayer;
    const facing = recording ? fight.worker.facing : fight.player.facing;
    const open = !freeGuideList.hidden;
    const toggleLabel = i18n.t(open ? 'practice:free.guideBack' : 'practice:free.guide');
    if (freeGuideToggle.textContent !== toggleLabel) freeGuideToggle.textContent = toggleLabel;
    freeGuideToggle.setAttribute('aria-expanded', String(open));
    const name = characterName(driven);
    if (freeGuideName.textContent !== name) freeGuideName.textContent = name;
    if (!open) return;
    // The solo seat's one device, and every row through the same shared
    // projection Versus renders (#723): keyboard, pad and touch quote the
    // bindings and panel names the active controls actually use.
    const rows = versusGuideEntries(driven, fighters).map(entry => versusGuideRow(entry, {
      seat: 'p1',
      device: device === 'pad' ? { kind: 'pad', uid: 0 } : device === 'touch' ? { kind: 'touch' } : { kind: 'keys', group: 'keys-p1' },
      facing,
      character: driven,
      registry: fighters,
      language: i18n.language,
    }));
    // The rendered text is the change token: a stationary frame rebuilds no
    // rows, while a device, binding, lineup, facing or locale change does.
    const token = rows.map(row => `${row.name}\n${row.command}`).join('\u0000') || '\u0001';
    if (token === freeGuideToken) return;
    freeGuideToken = token;
    // An ability-less fighter owns no borrowed rows: the honest note explains
    // the empty catalog instead of a silent box (#513).
    if (!rows.length) {
      const item = document.createElement('div');
      item.className = 'practice-free-guide-item';
      item.textContent = i18n.t('practice:free.guideEmpty');
      freeGuideList.replaceChildren(item);
      return;
    }
    freeGuideList.replaceChildren(...rows.map(row => {
      const item = document.createElement('div');
      item.className = 'practice-free-guide-item combat-guide-row';
      const move = document.createElement('span');
      move.textContent = row.name;
      const command = document.createElement('span');
      command.textContent = row.command;
      item.append(move, command);
      return item;
    }));
  }
  freeGuideToggle.addEventListener('click', () => {
    freeGuideList.hidden = !freeGuideList.hidden;
    freeGuideToken = '';
    renderFreeGuide(host.fight());
  }, { signal });
  freeSetup.addEventListener('click', event => {
    const button = (event.target as Element | null)?.closest('button');
    if (!button || button.disabled) return;
    const player = button.dataset.player as CharacterId | undefined;
    const dummy = button.dataset.dummy as CharacterId | undefined;
    const mode = button.dataset.mode as (typeof dummyModes)[number] | undefined;
    if (player && (practiceIds as readonly string[]).includes(player)) {
      freePlayer = player;
      applyFreeSetup();
    } else if (dummy && (practiceIds as readonly string[]).includes(dummy)) {
      freeDummy = dummy;
      // The idle fallback is explicit (#513): a defensive recipe the new dummy
      // cannot hold steps down to the quiet mode instead of pretending.
      if ((freeDummyMode === 'guard' || freeDummyMode === 'after-hit') && !dummyRecipeSupported(freeDummyMode, freeDummy, fighters)) {
        freeDummyMode = 'idle';
      }
      applyFreeSetup();
    } else if (mode && (dummyModes as readonly string[]).includes(mode)) {
      if ((mode === 'guard' || mode === 'after-hit') && !dummyRecipeSupported(mode, freeDummy, fighters)) return;
      freeDummyMode = mode;
      applyFreeSetup();
    }
  }, { signal });
  /** Composition and behavior changes go through the pause as a clean session rebuild. */
  const applyFreeSetup = (): void => {
    closeDemo();
    activeChoice = undefined;
    // The staged pair decides which exercises exist: rebuild the picker first,
    // so an ineligible value resolves to the free route before the switch (#513).
    options();
    requestChoice(true);
  };
  // Quick exchange boundaries of the free session: the marks and the opposite side.
  const freeActions = document.createElement('div');
  freeActions.id = 'practice-free-actions';
  freeActions.className = 'practice-free-actions';
  freeActions.hidden = true;
  for (const [id, labelKey, swap] of [
    ['practice-free-reset', 'practice:free.reset', false],
    ['practice-free-swap', 'practice:free.swap', true],
  ] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = id;
    button.className = 'text-button';
    button.setAttribute('data-i18n', labelKey);
    button.textContent = i18n.t(labelKey);
    button.addEventListener('click', () => freeTrainer?.request(swap ? !freeTrainer.swapped : freeTrainer.swapped), { signal });
    freeActions.append(button);
  }
  const actionsRow = card?.querySelector('.practice-actions');
  if (actionsRow) actionsRow.insertBefore(freeActions, actionsRow.querySelector('[data-practice-exit]'));
  const copy = (value: LessonCopy): string => (i18n.language === 'en' ? value.en : value.ru);
  /** Match the visible strike buttons in both the exercise and the example. */
  function lessonLabels(device: GuideDevice, facing: 1 | -1) {
    const labels = guideDeviceLabels(device, facing);
    if (device === 'touch') {
      labels.buttons.light = i18n.t('hud:touch.light');
      labels.buttons.heavy = i18n.t('hud:touch.heavy');
      // Wrap between presses, keeping a two-word button name together.
      labels.buttons.leadKick = i18n.t('practice:kicks.leadKick').replaceAll(' ', '\u00a0');
      labels.buttons.rearKick = i18n.t('practice:kicks.rearKick').replaceAll(' ', '\u00a0');
    }
    return labels;
  }
  function lessonCommand(id: LessonId, device: GuideDevice, facing: 1 | -1): string {
    return formatRecipe(lessonGuide(id).recipe, lessonLabels(device, facing), facing);
  }
  function renderSteps(id: LessonId): void {
    if (!stepsList) return;
    stepsList.replaceChildren(...lessonGuide(id).steps.map((step, index) => {
      const row = document.createElement('li');
      row.dataset.index = String(index);
      row.dataset.state = 'todo';
      const mark = document.createElement('span');
      mark.className = 'practice-step-mark';
      mark.setAttribute('aria-hidden', 'true');
      const body = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = copy(step.label);
      body.append(strong, document.createTextNode(` — ${copy(step.criterion)}`));
      row.append(mark, body);
      return row;
    }));
  }
  /** Marks follow the evaluator: a step counts only after its real contact or block. */
  function markSteps(progress: LessonProgress | undefined): void {
    if (!stepsList) return;
    const done = progress?.state === 'success' ? progress.total : progress?.step ?? 0;
    for (let index = 0; index < stepsList.children.length; index++) {
      const row = stepsList.children[index] as HTMLElement;
      const state = index < done ? 'done' : index === done && progress?.state === 'running' ? 'current' : 'todo';
      if (row.dataset.state !== state) row.dataset.state = state;
      if (state === 'current') row.setAttribute('aria-current', 'step');
      else row.removeAttribute('aria-current');
    }
  }
  /** Rebuilds the lesson's textual guidance when the lesson, locale, device or side changed. */
  function renderGuidance(fight: FightView): void {
    const id = selected();
    const facing = fight.player.facing;
    const token = `${id}|${i18n.language}|${device}|${facing}`;
    if (token === guidanceToken) return;
    guidanceToken = token;
    renderSteps(id);
    if (hint) {
      const command = document.createElement('strong');
      command.textContent = lessonCommand(id, device, facing);
      const reminder = document.createElement('span');
      reminder.textContent = i18n.t(`practice:hints.${id}`);
      hint.replaceChildren(command, ' ', reminder);
    }
    if (demoPanel && !demoPanel.hidden) renderDemoHeader(device, facing);
  }
  /** Short, non-blocking report of one judged exchange; it clears itself. */
  function hintText(result: LessonResult): string {
    if (result.state === 'failure' && result.reason && result.code) {
      const { expected, recognized, guard } = result.diagnosis ?? {};
      const step = result.step + 1;
      if (guard) return i18n.t(`practice:diagnosis.levels.${guard}`);
      if (result.reason === 'command' && expected && expected !== 'wait' && expected !== 'window') {
        if (expected === 'guard') return i18n.t('practice:diagnosis.guard');
        const wanted = guideEntryByMove(expected);
        const move = recognized && guideEntryByMove(recognized);
        const key = trainer && lessonSeries[trainer.id]
          ? lessonGuide(trainer.id).recipe[result.step]?.button : undefined;
        const next = key ? i18n.t('practice:diagnosis.retry', { step, button: lessonLabels(device, 1).buttons[key] })
          : wanted && i18n.t('practice:diagnosis.expected', { move: guideCopy(wanted, i18n.language).label });
        if (next) return move ? `${next}\n${i18n.t('practice:diagnosis.recognized', { move: guideCopy(move, i18n.language).label })}` : next;
      }
      return i18n.t(`practice:codes.${result.code}`, { step });
    }
    const percent = result.maxHp > 0 ? Math.round(result.damage / result.maxHp * 100) : 0;
    const stats = result.hits > 0 || result.damage > 0
      ? ` ${i18n.t('practice:attemptStats', { hits: result.hits, damage: result.damage, percent })}`
      : '';
    return `${i18n.t('practice:successNote')}${stats}`;
  }
  function show(fight: FightView): void {
    const currentDevice = activeGuideDevice();
    if (locale !== i18n.language || currentDevice !== device || bindings !== settings().controls) {
      locale = i18n.language;
      device = currentDevice;
      bindings = settings().controls;
      guidanceToken = '';
      options();
    }
    const choice = chosen();
    const free = choice === 'free';
    // The HUD names the fighters actually sitting in the seats (#302): both the
    // free session and the staged exercise follow the chosen pair (#513). The
    // rewritten data-i18n keys keep a later locale change on the same seats.
    const seatToken = `${freePlayer}|${freeDummy}|${i18n.language}`;
    if (seatToken !== hudSeatToken) {
      hudSeatToken = seatToken;
      const [left, right] = seatToken.split('|') as [CharacterId, CharacterId];
      if (pageRoot) applyHudFighters(pageRoot, left, right, undefined, fighters);
    }
    const progress = trainer?.progress;
    // The setup block follows the mode in both branches: leaving free must
    // hide it, not just entering free must show it.
    syncFreeSetup();
    if (free) {
      // Free practice: the setup summary replaces the exercise guidance; the
      // pause keeps the composition and the chosen fighter's command catalog.
      renderFreeGuide(fight);
      syncRecord();
      text(hint, i18n.t('practice:free.hint', { player: characterName(freePlayer), dummy: characterName(freeDummy) }));
      if (stepsList) stepsList.hidden = true;
    } else {
      if (stepsList) stepsList.hidden = false;
      if (recIndicator) recIndicator.hidden = true;
      renderGuidance(fight);
      markSteps(progress);
    }
    if (free) {
      text(state, pendingChoice ? i18n.t('practice:state.switching') : i18n.t('practice:free.state'));
      text(tally, '');
    } else if (!trainer) {
      text(state, i18n.t('practice:state.loading'));
      text(tally, '');
    } else {
      const counts = trainer.tally;
      const steps = progress && progress.total > 1 && progress.step > 0
        ? ` · ${i18n.t('practice:progress', { step: progress.step, total: progress.total })}` : '';
      const reason = hintMessage?.result.reason;
      text(state, pendingChoice ? i18n.t('practice:state.switching')
        : reason ? i18n.t(`practice:reason.${reason}`) : `${i18n.t('practice:state.training')}${steps}`);
      text(tally, counts.success + counts.failure > 0
        ? i18n.t('practice:summary', { success: counts.success, failure: counts.failure })
        : '');
    }
    const current = !free && !pendingChoice;
    const result = current ? hintMessage?.result : undefined;
    text(note, result ? hintText(result) : '');
    if (retry && shortcut) {
      retry.hidden = !current || !!result || !trainer?.canRetry(fight) || !host.inputIdle();
      if (retry.hidden) retryKey = retryPad = retryPointer = false;
      else {
        const family = pad.snapshot.family;
        const select = family === 'xbox' ? 'View' : family === 'playstation' ? 'Share' : family === 'nintendo' ? '−' : 'Select';
        shortcut.hidden = device === 'touch';
        text(shortcut, device === 'pad' ? select : device === 'keyboard' ? 'R' : '');
      }
    }
    if (note) note.dataset.tone = result?.state ?? '';
    if (card) card.dataset.state = free ? 'running' : note?.dataset.tone || 'running';
    // The combo callout belongs to the shared fight update; practice adds no modal stage.
    if (callout && callout.textContent === i18n.t('hud:callout.versus')) text(callout, '');
    if (begin) begin.hidden = canvas.dataset.loaded === 'true';
    if (demoToggle) demoToggle.hidden = free || canvas.dataset.loaded !== 'true' || (demoPanel !== null && !demoPanel.hidden);
    freeActions.hidden = !free;
    markControls(choice);
    syncTouchDash(dashButton, fight, free && recorder.info.state === 'recording' ? 'p2' : 'p1');
    canvas.dataset.practiceMode = free ? 'free' : 'lesson';
    // The page-level mode flag scopes the free-only layout bounds in CSS.
    if (pageRoot && pageRoot.getAttribute('data-practice-mode') !== (free ? 'free' : 'lesson')) {
      pageRoot.setAttribute('data-practice-mode', free ? 'free' : 'lesson');
      if (free) resetArsenal();
    }
    if (free) {
      canvas.dataset.freePlayer = freePlayer;
      canvas.dataset.freeDummy = freeDummy;
      canvas.dataset.freeDummyMode = freeDummyMode;
      canvas.dataset.freeSide = freeTrainer?.swapped ? 'right' : 'left';
      canvas.dataset.lesson = '';      canvas.dataset.lessonScenario = '';
      canvas.dataset.lessonStage = '';
      canvas.dataset.lessonState = '';
      canvas.dataset.lessonReason = '';
      canvas.dataset.lessonCode = '';
      canvas.dataset.lessonStep = '0';
      canvas.dataset.lessonSwitch = '';
      canvas.dataset.lessonLast = '';
      canvas.dataset.lessonTally = '';
      canvas.dataset.lessonReady = '';
    } else {
      canvas.dataset.freePlayer = '';
      canvas.dataset.freeDummy = '';
      canvas.dataset.freeDummyMode = '';
      canvas.dataset.freeSide = '';
      canvas.dataset.freeRecorder = '';
      canvas.dataset.freeRecorderSlot = '';
      canvas.dataset.freeRecorderSteps = '';
      canvas.dataset.freeRecorderPosition = '';
      canvas.dataset.freeRecorderLoop = '';
      canvas.dataset.lesson = choice;
      canvas.dataset.lessonScenario = trainer?.id ?? '';
      canvas.dataset.lessonStage = trainer ? 'training' : 'loading';
      canvas.dataset.lessonState = progress?.state ?? 'ready';
      canvas.dataset.lessonReason = progress?.reason ?? '';
      canvas.dataset.lessonCode = progress?.code ?? '';
      canvas.dataset.lessonStep = String(progress?.step ?? 0);
      canvas.dataset.lessonSwitch = pendingChoice ?? '';
      const last = trainer?.lastResult;
      canvas.dataset.lessonLast = last ? `${last.state}:${last.code ?? 'ok'}` : '';
      canvas.dataset.lessonTally = trainer ? `${trainer.tally.success}/${trainer.tally.failure}` : '';
      canvas.dataset.lessonReady = String(trainer?.ready ?? false);
    }
  }
  const resetScroll = (): void => {
    if (card) card.scrollTop = 0;
    window.scrollTo({ top: 0, left: 0 });
  };
  /**
   * Requests the chosen practice mode. `fromSetup` marks a selection made in the
   * pause's free setup (#1009): the rebuild then returns into the same pause
   * instead of starting the exchange, so one visit stages trainee, partner and
   * dummy behavior together and the fight returns only by an explicit resume.
   */
  const requestChoice = (fromSetup = false): void => {
    const choice = chosen();
    // The picker highlight follows the live selection, not the init state.
    syncPicker();
    if (choice === activeChoice) { show(host.fight()); return; }
    // A loaded fight switches at once on a safe boundary; otherwise the current
    // exchange finishes first and the new scenario starts from tick().
    pendingChoice = choice;
    const fight = host.fight();
    if (canvas.dataset.loaded !== 'true' || fight.phase === 'menu') { pendingChoice = undefined; show(fight); return; }
    if (fight.phase === 'paused' || trainingBoundary(fight)) {
      pendingChoice = undefined;
      if (fromSetup && fight.phase === 'paused') {
        // The kept-open setup (#1009): the pressed control and the setup scroll
        // survive the rebuild, so repeated settings stay in one usable visit.
        const focus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const scroller = pauseCard?.querySelector<HTMLElement>('.pause-scroll');
        const scroll = scroller?.scrollTop ?? 0;
        host.startLesson(true);
        if (scroller) scroller.scrollTop = scroll;
        focus?.focus({ preventScroll: true });
        return;
      }
      host.startLesson();
      return;
    }
    show(fight);
  };
  options();
  function renderDemoHeader(device: GuideDevice, facing: 1 | -1): void {
    text(demoCommand, lessonCommand(selected(), device, facing));
    text(demoDevice, i18n.t(`hud:guide.device.${device}`));
  }
  function drawDemo(): void {
    if (!demo || !demoRenderer || !demoOff || !demoCanvas || !demoPanel) return;
    try {
      const assets = host.assets();
      if (!assets) throw new Error('arena assets are not loaded yet');
      demoRenderer.clear();
      demoRenderer.draw(demo.state, false);
      const context = demoCanvas.getContext('2d');
      if (!context) throw new Error('missing 2d context');
      const crop = guidePreviewCrop(demo.state, assets.manifest, reducedMotion);
      context.drawImage(demoOff, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, demoCanvas.width, demoCanvas.height);
      demoCanvas.dataset.step = String(demo.currentStep);
      demoCanvas.dataset.total = String(demo.totalSteps);
      demoPanel.dataset.demoState = demo.verdict.state;
      renderDemoVerdict();
    } catch (error) {
      breakDemo(error);
    }
  }
  function renderDemoVerdict(): void {
    if (!demo) return;
    const { state, step, total } = demo.verdict;
    const label = state === 'running' && !demoPlaying ? 'paused' : state;
    text(demoVerdict, i18n.t(`practice:demo.verdict.${label}`, { step, total }));
  }
  function syncDemoControls(): void {
    renderDemoVerdict();
    if (demoPlay) {
      demoPlay.textContent = demoPlaying ? i18n.t('practice:demo.pause') : i18n.t('practice:demo.play');
      demoPlay.setAttribute('aria-pressed', String(demoPlaying));
    }
  }
  /** A failed example keeps the texts and the exit reachable. */
  function breakDemo(error: unknown): void {
    console.error('lesson example failed', error);
    demoBroken = true;
    demoPlaying = false;
    demo = undefined;
    demoRenderer = undefined;
    demoOff = undefined;
    if (demoCanvas) demoCanvas.hidden = true;
    demoError?.removeAttribute('hidden');
    if (demoReplay) demoReplay.disabled = true;
    if (demoPlay) demoPlay.disabled = true;
    if (demoPanel) demoPanel.dataset.demoState = 'error';
    syncDemoControls();
  }
  function openDemo(): void {
    if (!demoPanel || !demoCanvas) return;
    const assets = host.assets();
    if (!assets) { breakDemo(new Error('arena assets are not loaded yet')); return; }
    try {
      demo = new LessonDemo(selected());
      demoOff = document.createElement('canvas');
      demoOff.width = 1600; demoOff.height = 900;
      demoRenderer = new FightRenderer(demoOff, assets, reducedMotion);
    } catch (error) {
      breakDemo(error);
      return;
    }
    // Watching the example is not play: the live exchange pauses and resumes after close.
    if (host.fight().phase === 'fighting') { demoPausedFight = true; host.pause(); }
    demoBroken = false;
    demoPlaying = !reducedMotion;
    if (!demoPlaying) demo.pause();
    demoCanvas.hidden = false;
    demoError?.setAttribute('hidden', '');
    if (demoReplay) demoReplay.disabled = false;
    if (demoPlay) demoPlay.disabled = false;
    demoPanel.hidden = false;
    demoPanel.scrollTop = 0;
    demoToggle?.setAttribute('aria-expanded', 'true');
    renderDemoHeader(activeGuideDevice(), host.fight().player.facing);
    syncDemoControls();
    drawDemo();
    demoClose?.focus({ preventScroll: true });
    show(host.fight());
  }
  function closeDemo(): void {
    if (!demoPanel || demoPanel.hidden) return;
    demo = undefined;
    demoRenderer = undefined;
    demoOff = undefined;
    demoPlaying = false;
    demoBroken = false;
    demoPanel.hidden = true;
    demoToggle?.setAttribute('aria-expanded', 'false');
    const resume = demoPausedFight && host.fight().phase === 'paused';
    demoPausedFight = false;
    if (resume) host.resume();
    demoToggle?.focus({ preventScroll: true });
    show(host.fight());
  }
  /** Example plays on the host frame clock; a throttled redraw keeps the scene readable. */
  function tickDemo(dt: number): void {
    if (!demoPanel || demoPanel.hidden || demoBroken) return;
    if (demo && demoPlaying) demo.advance(dt);
    demoAcc += dt;
    if (demoAcc >= .066) { demoAcc = 0; drawDemo(); }
  }
  function trapDemoFocus(event: KeyboardEvent): void {
    if (!demoPanel) return;
    const focusables = [...demoPanel.querySelectorAll<HTMLElement>('button:not([disabled])')]
      .filter(element => !element.closest('[hidden]'));
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !(active instanceof Node && demoPanel.contains(active)))) {
      event.preventDefault(); last.focus({ preventScroll: true });
    } else if (!event.shiftKey && (active === last || !(active instanceof Node && demoPanel.contains(active)))) {
      event.preventDefault(); first.focus({ preventScroll: true });
    }
  }
  function retrySeries(): void {
    if (!retry || retry.hidden || pendingChoice || activeChoice !== trainer?.id || !host.inputIdle()) return;
    if (!trainer?.retry(sessionOf(host.fight()))) return;
    show(host.fight());
    canvas.focus({ preventScroll: true });
  }
  // The same button can disappear during a block and return before pointerup.
  retry?.addEventListener('pointerdown', event => { retryPointer = event.isPrimary && host.inputIdle(); }, { signal });
  retry?.addEventListener('pointercancel', () => { retryPointer = false; }, { signal });
  retry?.addEventListener('click', event => {
    if (event.detail === 0 || retryPointer) retrySeries();
    retryPointer = false;
  }, { signal });
  retry?.addEventListener('keydown', event => {
    if (event.code === 'Enter' || event.code === 'Space') {
      event.stopPropagation();
      if (event.repeat) event.preventDefault();
    }
  }, { signal });
  document.addEventListener('keydown', event => {
    if (event.code !== 'KeyR' || event.repeat || typingTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
    retryKey = !!retry && !retry.hidden && host.inputIdle();
  }, { signal });
  document.addEventListener('keyup', event => {
    if (event.code !== 'KeyR' || !retryKey) return;
    retryKey = false;
    retrySeries();
  }, { signal });
  // The open example eats Escape and Tab before the fight keys see them.
  document.addEventListener('keydown', event => {
    if (!demoPanel || demoPanel.hidden) return;
    if (event.code === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeDemo();
    } else if (event.code === 'Tab') {
      trapDemoFocus(event);
    }
  }, { capture: true, signal });
  demoToggle?.addEventListener('click', () => { if (demoPanel?.hidden) openDemo(); else closeDemo(); }, { signal });
  demoClose?.addEventListener('click', closeDemo, { signal });
  demoReplay?.addEventListener('click', () => { if (demo) { demo.replay(); demoPlaying = true; syncDemoControls(); drawDemo(); } }, { signal });
  demoPlay?.addEventListener('click', () => {
    if (!demo || demoBroken) return;
    if (demoPlaying) { demo.pause(); demoPlaying = false; }
    else { demo.play(); demoPlaying = demo.playing; }
    syncDemoControls();
  }, { signal });
  select?.addEventListener('change', () => {
    // Choosing an exercise or the free mode is one action: a loaded fight prepares it automatically.
    closeDemo();
    requestChoice();
  }, { signal });
  show(host.fight());
  return {
    lineup: () => ({ p1: freePlayer, p2: freeDummy }),
    prepare(): Fight {
      closeDemo();
      pendingChoice = undefined;
      hintMessage = undefined;
      // A rebuild ends an active take or run: the slot survives, the mode does
      // not (#292). The fresh session owns no input tails to clear.
      if (recorder.info.state === 'recording') { recorder.cancelRecording(); takeSteps = 0; }
      if (recorder.info.state === 'playing') recorder.stopPlayback();
      const choice = chosen();
      syncPicker();
      activeChoice = choice;
      let fight: Fight;
      if (choice === 'free') {
        freeTrainer = new FreePracticeTrainer();
        freeGuideToken = '';
        // The lesson guidance re-renders after a free visit: its cache key
        // cannot know the mode changed underneath it.
        guidanceToken = '';
        fight = prepareFreePractice({ player: freePlayer, dummy: freeDummy }, freeDummyMode, fighters);
      } else {
        freeTrainer = undefined;
        trainer = new LessonTrainer(choice);
        // The exercise stages the chosen pair (#513): eligibility kept the
        // value reachable, so the staging verifies the same prerequisites.
        fight = prepareLesson(choice, freeActors(), fighters);
        fight.phase = 'fighting'; fight.resume = 'fighting'; fight.countdown = 0;
      }
      marked = undefined;
      resetScroll();
      show(fight);
      return fight;
    },
    beforeStep(session: FightSession): void { if (!pendingChoice) trainer?.beforeStep(session); },
    /**
     * Performs the session step when the recorder owns the routing (#292): recording
     * directs the human input to the dummy seat only, playback feeds the recorded
     * frames while the fighter stays controlled. False leaves the ordinary
     * single-seat step to the host.
     */
    step(session: FightSession, input: FightInput): boolean {
      const info = recorder.info;
      if (activeChoice !== 'free' || info.state === 'idle') return false;
      const fight = session.state;
      if (fight.phase !== 'fighting') return false;
      if (info.state === 'recording') {
        // The model consumes the submitted frame with the dummy's pre-step
        // facing, so the encoding uses that same facing: a side swap inside
        // the step must not flip the recorded directions (#311).
        const facing = fight.worker.facing;
        // The human drives the dummy seat: touch macros are expanded into the
        // dummy's own semantic commands, so the seat's recognizer resolves the
        // move and the stored step equals the step a playback hands back (#349).
        const routed = routedDummySeatInput(input, facing);
        session.stepDummyRecording(routed);
        try {
          recorder.record(routed, facing);
          takeSteps++;
        } catch (error) {
          // Both refusals cancelled the take inside the mechanism: the model-minute
          // limit and a step input it cannot store. The counter, the seat tails and
          // the recording UI reset together from the same fact (#313).
          if (!(error instanceof DummyRecordingLimitError)) console.error('The dummy recorder refused a step', error);
          takeSteps = 0;
          session.training.clearDummyInput();
        }
        return true;
      }
      const before = info.position, steps = info.steps;
      const frame = recorder.sample(fight.worker.facing);
      session.stepDummyPlayback({ p1: input, p2: frame });
      const after = recorder.info;
      // A loop restart or a released one-shot clears only the dummy seat's
      // tails; the controlled seat keeps its own commands, buffer and combo.
      if (after.state !== 'playing' || (after.position === 0 && (before > 0 || steps === 1))) {
        session.training.clearDummyInput();
      }
      return true;
    },
    afterStep(session: FightSession): void {
      if (activeChoice === 'free') {
        // Free practice has no evaluator: the trainer only stages and restores at boundaries.
        freeTrainer?.afterStep({ state: session.state, training: session.training });
        show(session.state);
        return;
      }
      const result = trainer?.afterStep(session);
      // Do not narrate the previous attempt over a new chain or keep
      // re-announcing the same unattended guard drill.
      if (result && (!result.repeat || (result.code !== 'guard-missed' && result.code !== 'out-of-range'))) {
        hintMessage = { result, left: hintSeconds };
      } else if (trainer?.ready && session.state.player.action) hintMessage = undefined;
      show(session.state);
    },
    refresh(fight: FightView): void { show(fight); },
    /** Advances the example and clears the self-dismissing hint on the host frame clock. */
    tick(dt: number): void {
      const down = !!pad.snapshot.selectHeld;
      if (down && !selectDown) retryPad = !!retry && !retry.hidden && host.inputIdle();
      if (!down && retryPad) {
        retryPad = false;
        if (pad.snapshot.status === 'ready') retrySeries();
      }
      selectDown = down;
      tickDemo(dt);
      if (host.fight().phase === 'paused' && (device !== activeGuideDevice() || bindings !== settings().controls)) show(host.fight());
      if (!pendingChoice) {
        if (hintMessage) {
          hintMessage.left -= dt;
          if (hintMessage.left <= 0) { hintMessage = undefined; show(host.fight()); }
        }
        return;
      }
      if (canvas.dataset.loaded !== 'true') return;
      const fight = host.fight();
      if (fight.phase === 'paused' || trainingBoundary(fight)) {
        pendingChoice = undefined;
        host.startLesson();
      }
    },
    overlayCard(): HTMLElement | null {
      return demoPanel && !demoPanel.hidden ? demoPanel : null;
    },
    close(): void { controller.abort(); },
  };
}
