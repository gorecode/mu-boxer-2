import { createElement, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { applyDomTranslations, i18n, onLocaleChange } from '../i18n/index.ts';
import { attachPairKeyboard, attachPairTouch, createPairInput, settleMenuPulses, type PairInputAdapter, type PairMenuPulse } from '../input/pair-input.ts';
import { TAP_SLOP_PX, TechniqueTaps } from '../input/tap-gesture.ts';
import { deviceKey, keyboardActionOf, keyGroupsOfProfiles, padProfilesOf, type PairDeviceId } from '../input/pair-seats.ts';
import { padCaptureActive } from '../input/pad-capture.ts';
import { visibleFocusables } from '../input/pad-nav.ts';
import { seatMarkerInset, seatMarkerView } from '../fight/slot-draw.ts';
import { FightCamera, fightCameraFraming, hudCanvasInset } from '../fight/camera.ts';
import { idleFallbackDrawData, idleFallbackSprite } from '../fight/boxer-animation.ts';
import { spaceOnControl, typingTarget } from '../fight/device-input.ts';
import { FightAudio } from '../fight/fight-audio.ts';
import { dashPhase } from '../fight/dash.ts';
import type { ArenaId, ArenaRegistry } from '../fight/arenas.ts';
import { endingTiming, roundSeed, type FightView } from '../fight/model.ts';
import { createPvPRound, type PvPRound } from '../fight/pvp.ts';
import { FIGHTERS, fighterControlFamily, type FighterRegistry } from '../fight/fighters.ts';
import { celAt, moves as baselineMoves } from '../fight/moves.ts';
import { fighterSprites } from '../fight/sprite.ts';
import { backToMarkNativeFacing } from '../fight/angelika-back-to-mark.ts';
import { lastDanceLoopGeometry } from '../fight/angelika-last-dance.ts';
import { ART_LOAD_IDLE_MS, AssetLoadError, FightRenderer, loadAssets, logicalArena, supportedRasterScale, watchArtLoad } from '../fight/render.ts';
import { umbrellaPropForFighter } from '../fight/umbrella.ts';
import { umbrellaBoomerangCatchPose } from '../fight/umbrella-boomerang.ts';
import { trolleyPropForFighter, trolleyWrapCatchPose } from '../fight/trolley.ts';
import { fightHost, fightShell, applyArenaCanvasName, applyHudFighters, applyTouchFighter, applyTouchKeyHints, fighterTouchInputs, syncTouchDash } from '../fight/shell.ts';
import { createVersusHint, fighterDisplayName, fighterName } from '../fight/presentation.ts';
import { FixedStepDriver, frameSeconds } from '../fight/time.ts';
import type { PadSnapshot } from '../input/gamepad.ts';
import type { CharacterId, ControllerKind, Seat } from '../fight/types.ts';
import {
  createVersusMatch,
  reduceVersusMatch,
  resolveVersusMatchup,
  type VersusLineup,
  type VersusMatchState,
  type VersusMatchup,
  type VersusRoundStage,
} from './versus-match.ts';
import { useGameFullscreen } from './fullscreen.ts';
import { settings } from './settings-store.ts';
import { SettingsScreen } from './settings-screen.tsx';
import { versusChordActions, versusGuideEntries, versusGuideRow } from './versus-guide.ts';
import '../guide-rows.css';
import { banditTileCracks } from '../fight/bandit-floor-tile.ts';

function VersusPauseSettings({ onBack, padSnapshotOf }: {
  onBack: () => void;
  /** The routed pad snapshot of a seat, or `null` while the seat has no pad. */
  padSnapshotOf: (seat: 'p1' | 'p2') => PadSnapshot | null;
}) {
  const root = useRef<HTMLElement | null>(document.getElementById('game-root'));
  const fullscreen = useGameFullscreen(root);
  return createElement(I18nextProvider, { i18n }, createElement(SettingsScreen, {
    dispatch: () => onBack(),
    fullscreen,
    onBack,
    backLabel: i18n.t('game:versus.settingsBack'),
    padCapture: { scope: 'seat', snapshotOf: padSnapshotOf },
  }));
}

export interface VersusFightOptions {
  root: HTMLElement;
  lineup: VersusLineup;
  /** The descriptor registry both seats resolve by; defaults to the built-in one (#517). */
  fighters?: FighterRegistry;
  /** Controller of seat p1 for the whole match; defaults to human. */
  p1Controller?: ControllerKind;
  /** Controller of seat p2 for the whole match; defaults to the two-human game. */
  p2Controller?: ControllerKind;
  /** Arena identity bound for the match; absent keeps the explicit default courtyard. */
  arena?: ArenaId;
  /** Shared arena catalog used for eligibility and loading; defaults to the shipped one. */
  arenas?: ArenaRegistry;
  soundEnabled: boolean;
  showHitboxes: boolean;
  cameraEnabled: boolean;
  renderScale?: number;
  onReady: () => void;
  onError: () => void;
  onQuit: () => void;
  onReselect: () => void;
  /** Select-screen owner. Omitted, the fight creates and disposes its own adapter. */
  pair?: PairInputAdapter;
}

export interface VersusFight {
  readonly arena: ArenaId;
  close(): void;
  setSound(enabled: boolean): void;
}

const STAGES: readonly VersusRoundStage[] = ['fall', 'ko', 'fade'];

function shell(lineup: VersusLineup, fighters: FighterRegistry): HTMLElement {
  const view = document.createElement('main');
  view.className = 'fight-page versus-fight';
  view.innerHTML = fightShell({ ...fightHost(), intro: '' });
  // The canvas opens with the running lineup's name (#417); identical
  // fighters carry the seat marks, the same rule the HUD bars keep.
  applyArenaCanvasName(view, lineup.p1, lineup.p2, lineup.p1 === lineup.p2
    ? { left: i18n.t('game:versus.seat.p1'), right: i18n.t('game:versus.seat.p2') }
    : undefined, fighters);
  return view;
}

function seatName(character: CharacterId, fighters: FighterRegistry): string {
  return fighterDisplayName(character, fighters);
}

function mark(seat: Seat, character: CharacterId, fighters: FighterRegistry): string {
  return i18n.t('game:versus.sameMark', { seat: i18n.t(`game:versus.seat.${seat}`), name: seatName(character, fighters) });
}

/**
 * Local versus on the shared arena: one driver, one round session, two seats —
 * both human, or the human seat against the CPU Worker. The story fight host is
 * untouched. The touch panel stays hidden for keyboard and pad seats so a
 * single-seat boxer panel cannot fire into one chair; a seat the lobby gave to
 * the screen's own controls shows the panel of its fighter and drives it (#455).
 */
export function createVersusFight(options: VersusFightOptions): VersusFight {
  // The entry adapter owns the stock registry default (#517); the whole match
  // below reads the one matchup resolved here (#715). An unknown fighter or an
  // unsupported controller is a named error before any live round changes.
  const opened = resolveVersusMatchup({
    lineup: options.lineup,
    p1Controller: options.p1Controller,
    p2Controller: options.p2Controller,
    fighters: options.fighters ?? FIGHTERS,
    arena: options.arena,
    arenas: options.arenas,
  });
  const page = shell(opened.lineup, opened.fighters);
  page.dataset.arena = opened.arena;
  options.root.replaceChildren(page);
  const query = <T extends HTMLElement>(id: string): T | null => page.querySelector<T>(`#${id}`);
  const required = <T extends HTMLElement>(id: string): T => {
    const node = query<T>(id);
    if (!node) throw new Error(`Missing versus element: ${id}`);
    return node;
  };
  const canvas = required<HTMLCanvasElement>('arena');
  canvas.dataset.arena = opened.arena;
  const feedback = required('player-technique');
  const hint = required('fight-hint');
  const p1Move = document.createElement('span');
  const p2Move = document.createElement('span');
  feedback.append(p1Move, hint, p2Move);
  const counterHint = createVersusHint();
  const audio = new FightAudio();
  const controller = new AbortController();
  const signal = controller.signal;
  const belowArena = matchMedia('(orientation: portrait), (max-height: 260px)');
  function placeFeedback(): void {
    const host = page.dataset.touchSeat || belowArena.matches ? page : page.querySelector('.hud');
    if (host && feedback.parentElement !== host) host.append(feedback);
  }
  belowArena.addEventListener('change', placeFeedback, { signal });
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const camera = new FightCamera({ enabled: options.cameraEnabled, reducedMotion });
  const driver = new FixedStepDriver();
  let soundEnabled = options.soundEnabled;
  // The live context of the match: adopted from every accepted launch intent,
  // read by the round, scoring, HUD and guide — never a fresh default (#715).
  let matchup: VersusMatchup = opened;
  let match: VersusMatchState = createVersusMatch(opened);
  let round: PvPRound | undefined;
  let renderer: FightRenderer | undefined;
  let assets: Awaited<ReturnType<typeof loadAssets>> | undefined;
  const arenaView = () => renderer?.seatMarkers ? seatMarkerView(camera.view(), canvas.clientWidth) : camera.view();
  const syncCameraFraming = (view: FightView): void => {
    if (!assets) { camera.setFraming(undefined); return; }
    const floor = view.match.p1 === view.match.p2 ? seatMarkerInset(canvas.clientWidth) : 0;
    camera.setFraming(fightCameraFraming(
      view, assets.manifest, hudCanvasInset(canvas, page.querySelector('.hud')) + floor,
      reducedMotion, baselineMoves, matchup.fighters,
    ));
  };
  let launchId: number | null = null;
  const reported = new Set<VersusRoundStage>();
  let paused = false;
  let closed = false;
  let raf = 0;
  let lastFrame = 0;
  let loadGeneration = 0;
  let loadAbort: AbortController | undefined;
  let guideSeat: Seat = opened.p1Controller === 'ai' ? 'p2' : 'p1';
  let guideOpen = false;
  /** Rendered row text of the guide list; equal text skips the DOM rebuild. */
  let guideToken = '';
  let panel: 'menu' | 'guide' | 'devices' | 'settings' = 'menu';
  // Touch pointers held on combat controls when the pause opened. Each release
  // synthesizes a trusted click at the finger with this pointer id, and the
  // pause card consumes it: an in-place lift must not press Resume or switch
  // the panel (#476). A fresh press of the pointer re-arms its click.
  const pauseTouchGates = new Set<number>();
  let dropKeyboardMenu = false;
  let settingsRoot: Root | null = null;
  // The HUD bar labels follow the seats once per composition/locale, the same
  // token contract the practice host keeps (#302).
  let hudSeats = '';
  let tabHidden = document.hidden;
  let windowBlurred = !document.hasFocus();
  const inactive = (): boolean => tabHidden || windowBlurred;

  page.classList.add('fight-embedded');
  query('sound')?.setAttribute('hidden', '');
  query('training-mode')?.closest('label')?.setAttribute('hidden', '');
  query('hitboxes')?.closest('label')?.setAttribute('hidden', '');
  query('pause-restart')?.setAttribute('hidden', '');
  query('result-card')?.setAttribute('hidden', '');
  query('guide-card')?.setAttribute('hidden', '');
  const touchPanel = page.querySelector<HTMLElement>('.touch-controls');
  const clock = page.querySelector('.round-clock');
  const score = document.createElement('span');
  score.id = 'versus-score';
  const devices = document.createElement('span');
  devices.id = 'versus-devices';
  const pips = document.createElement('div');
  pips.className = 'versus-pips';
  const pipsP1 = document.createElement('span');
  pipsP1.id = 'versus-pips-p1';
  pipsP1.className = 'versus-pips-p1';
  const pipsP2 = document.createElement('span');
  pipsP2.id = 'versus-pips-p2';
  pipsP2.className = 'versus-pips-p2';
  pips.append(pipsP1, pipsP2);
  clock?.append(score, pips);
  const pauseChip = required<HTMLButtonElement>('pause');
  const pauseIcon = document.createElement('span');
  pauseIcon.setAttribute('aria-hidden', 'true');
  pauseChip.replaceChildren(pauseIcon);
  page.querySelector('.hud')?.append(pauseChip);
  const notice = document.createElement('p');
  notice.id = 'versus-notice';
  notice.hidden = true;
  query('pause-card')?.append(notice);
  const moves = document.createElement('div');
  moves.id = 'versus-moves';
  moves.hidden = true;
  const guideSeats = document.createElement('div');
  guideSeats.className = 'versus-guide-seats';
  for (const seat of ['p1', 'p2'] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'text-button';
    button.id = `versus-guide-${seat}`;
    button.addEventListener('click', () => { guideSeat = seat; renderGuide(); }, { signal });
    guideSeats.append(button);
  }
  const guideName = document.createElement('p');
  guideName.id = 'versus-guide-name';
  const guideBack = document.createElement('button');
  guideBack.type = 'button';
  guideBack.id = 'versus-guide-back';
  guideBack.className = 'text-button';
  const guideList = document.createElement('ul');
  guideList.id = 'versus-guide-list';
  guideList.className = 'combat-guide-list';
  moves.append(guideSeats, guideName, guideList, guideBack);
  page.append(devices);
  const deviceLines = document.createElement('div');
  deviceLines.id = 'versus-device-lines';
  const devicePanel = document.createElement('div');
  devicePanel.id = 'versus-device-panel';
  devicePanel.hidden = true;
  devicePanel.append(deviceLines);
  const deviceBack = document.createElement('button');
  deviceBack.type = 'button';
  deviceBack.id = 'versus-devices-back';
  deviceBack.className = 'text-button';
  devicePanel.append(deviceBack);
  const settingsHost = document.createElement('div');
  settingsHost.id = 'versus-settings-host';
  settingsHost.hidden = true;
  const devicesButton = document.createElement('button');
  devicesButton.type = 'button';
  devicesButton.id = 'versus-devices-toggle';
  devicesButton.className = 'text-button';
  const settingsButton = document.createElement('button');
  settingsButton.type = 'button';
  settingsButton.id = 'versus-settings-toggle';
  settingsButton.className = 'text-button';
  const pauseCard = query('pause-card');
  pauseCard?.setAttribute('data-panel', 'menu');
  pauseCard?.append(devicesButton, settingsButton);
  const result = document.createElement('div');
  result.id = 'versus-result';
  result.hidden = true;
  const resultTitle = document.createElement('h2');
  resultTitle.id = 'versus-result-title';
  const resultName = document.createElement('p');
  resultName.id = 'versus-result-name';
  const resultScore = document.createElement('p');
  resultScore.id = 'versus-result-score';
  const rematch = document.createElement('button');
  rematch.type = 'button';
  rematch.id = 'versus-rematch';
  rematch.className = 'primary';
  const reselect = document.createElement('button');
  reselect.type = 'button';
  reselect.id = 'versus-reselect';
  reselect.className = 'text-button';
  const resultQuit = document.createElement('button');
  resultQuit.type = 'button';
  resultQuit.id = 'versus-result-quit';
  resultQuit.className = 'text-button';
  result.append(resultTitle, resultName, resultScore, rematch, reselect, resultQuit);
  query('overlay')?.append(result);
  const quit = document.createElement('button');
  quit.type = 'button';
  quit.id = 'versus-quit';
  quit.className = 'text-button';
  const pauseDevices = document.createElement('div');
  pauseDevices.id = 'versus-pause-devices';
  const pauseDeviceSeats = (['p1', 'p2'] as const).map(seat => {
    const node = document.createElement('span');
    node.dataset.seat = seat;
    pauseDevices.append(node);
    return node;
  });
  pauseCard?.append(quit, pauseDevices, moves, devicePanel, settingsHost);

  const shared = !!options.pair;
  const pair: PairInputAdapter = options.pair ?? createPairInput({
    signal,
    active: () => !closed && !paused && !!round && (round.state.phase === 'countdown' || round.state.phase === 'fighting'),
    // The saved seat profiles feed every binding lookup, so a rebind from the
    // pause settings reaches the live pads and keys without losing the match.
    keys: () => keyGroupsOfProfiles(settings().controls.keyboard),
    pads: () => padProfilesOf(settings().controls.gamepad),
  });
  const cpuSeatOf = (controllers: { p1Controller: ControllerKind; p2Controller: ControllerKind }): Seat | null =>
    controllers.p1Controller === 'ai' ? 'p1' : controllers.p2Controller === 'ai' ? 'p2' : null;

  // The CPU seat takes no device for the whole match: pads skip it, and only the
  // human seat owes presence and released input.
  pair.setCpuSeat(cpuSeatOf(matchup));
  if (!shared) attachPairKeyboard(document, pair, signal);
  attachPairTouch(page, pair, signal);

  function deviceOf(seat: Seat): PairDeviceId | null {
    return pair.seatStatus(seat).device;
  }

  function deviceLabel(seat: Seat): string {
    const controller = seat === 'p1' ? match.p1Controller : match.p2Controller;
    if (controller === 'ai') return i18n.t('game:versus.source.cpu');
    const device = deviceOf(seat);
    if (!device) return i18n.t('game:versus.source.waiting');
    if (device.kind === 'pad') return i18n.t('game:versus.source.pad');
    if (device.kind === 'touch') return i18n.t('game:versus.source.touch');
    return i18n.t(device.group === 'keys-p1' ? 'game:versus.source.keysP1' : 'game:versus.source.keysP2');
  }

  /**
   * Shows the touch panel for the seat the lobby gave to the screen's controls
   * and hides every button that fighter does not own. A keyboard or pad seat
   * keeps the panel hidden: the arena stays full-bleed for those.
   */
  const dashButton = page.querySelector<HTMLElement>('[data-input="dodge"]');
  let touchToken = '';
  function syncTouchPanel(): void {
    const seat = pair.touchSeat();
    const character = seat ? matchup.lineup[seat] : null;
    const token = `${seat ?? ''}|${character ?? ''}`;
    if (token === touchToken) return;
    touchToken = token;
    // The attribute is present only while a seat owns the panel: the layout keys on it.
    if (seat) page.dataset.touchSeat = seat;
    else delete page.dataset.touchSeat;
    placeFeedback();
    if (!touchPanel) return;
    touchPanel.hidden = seat === null;
    if (!character) return;
    applyTouchFighter(page, character, matchup.fighters);
    applyTouchKeyHints(page, 'name');
    const needed = new Set(fighterTouchInputs(character, matchup.fighters));
    // The pinned buttons come from the same rows the pause guide prints (#723):
    // a command that holds two touch actions at once pins every button it
    // names, so the group stays co-visible inside the gameplay area (#726).
    const chords = versusChordActions(versusGuideEntries(character, matchup.fighters), character, matchup.fighters);
    for (const button of touchPanel.querySelectorAll<HTMLElement>('[data-input]')) {
      const action = button.dataset.input ?? '';
      button.hidden = !needed.has(action);
      button.dataset.touchChord = String(chords.has(action));
    }
  }

  function renderGuide(): void {
    // The guide reads the live matchup: the seated identities and their
    // repertoire resolve through the context the match owns (#715).
    const lineup = round?.state.match ?? matchup.lineup;
    const character = guideSeat === 'p1' ? lineup.p1 : lineup.p2;
    const facing = guideSeat === 'p1' ? round?.state.player.facing ?? 1 : round?.state.worker.facing ?? -1;
    for (const seat of ['p1', 'p2'] as const) {
      const button = query(`versus-guide-${seat}`);
      if (!button) continue;
      const label = i18n.t(`game:versus.seat.${seat}`);
      if (button.textContent !== label) button.textContent = label;
      const pressed = String(guideSeat === seat);
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    }
    const name = seatName(character, matchup.fighters);
    if (guideName.textContent !== name) guideName.textContent = name;
    const list = query('versus-guide-list');
    if (!list) return;
    // Two seats can have identical rows. Switching seats still opens at the first move.
    if (list.dataset.seat !== guideSeat) {
      list.dataset.seat = guideSeat;
      list.scrollTop = 0;
    }
    // Every row is the shared projection (#723): the seated fighter's entry,
    // the seat's own device command and the touch actions it needs together.
    // The rendered text is the change token: a stationary pause frame rebuilds
    // no rows, while a device, binding, lineup, facing or locale change does.
    const rows = versusGuideEntries(character, matchup.fighters).map(entry =>
      versusGuideRow(entry, {
        seat: guideSeat,
        device: deviceOf(guideSeat),
        facing,
        character,
        registry: matchup.fighters,
        language: i18n.language,
      }));
    const token = rows.map(row => `${row.name}\n${row.command}`).join('\u0000');
    if (token === guideToken) return;
    guideToken = token;
    // The rows and the device commands resolve against the live matchup's
    // registry (#580, #715): a registered fighter the shared catalog does not
    // know renders its own repertoire, an empty grants list keeps a valid
    // empty guide.
    list.replaceChildren(...rows.map(row => {
      const item = document.createElement('li');
      item.className = 'combat-guide-row';
      const title = document.createElement('span');
      title.textContent = row.name;
      const command = document.createElement('span');
      command.textContent = row.command;
      item.append(title, command);
      return item;
    }));
  }

  function closeSettings(): void {
    settingsRoot?.unmount();
    settingsRoot = null;
  }

  function setPanel(next: 'menu' | 'guide' | 'devices' | 'settings'): void {
    const leaving = panel;
    panel = next;
    guideOpen = next === 'guide';
    pauseCard?.setAttribute('data-panel', next);
    moves.hidden = next !== 'guide';
    devicePanel.hidden = next !== 'devices';
    settingsHost.hidden = next !== 'settings';
    if (next !== 'settings') closeSettings();
    if (next === 'guide') renderGuide();
    if (next === 'settings' && !settingsRoot) {
      settingsRoot = createRoot(settingsHost);
      settingsRoot.render(createElement(VersusPauseSettings, {
        onBack: () => setPanel('menu'),
        padSnapshotOf: seat => pair.padSnapshotOf(seat),
      }));
    }
    // A closed panel hands focus back to the pause layer at the toggle that opened it.
    if (leaving !== 'menu' && next === 'menu') {
      const toggle = query<HTMLButtonElement>(
        leaving === 'guide' ? 'pause-guide' : leaving === 'settings' ? 'versus-settings-toggle' : 'versus-devices-toggle',
      );
      toggle?.focus({ preventScroll: true });
    }
  }

  function showGuide(open: boolean): void {
    setPanel(open ? 'guide' : 'menu');
  }

  function canResume(): boolean {
    const lost = (['p1', 'p2'] as const).some(seat => pair.seatStatus(seat).lost);
    return !lost && pair.resumeSafe();
  }

  function updateInputMode(): void {
    const sampling = !closed && !paused && !!round && !inactive()
      && (round.state.phase === 'countdown' || round.state.phase === 'fighting');
    if (shared) pair.setCombat(sampling);
    pair.setMenu(!closed && (paused || match.phase === 'result'));
    pair.setRebind(paused && !inactive());
  }

  function paintChrome(): void {
    updateInputMode();
    syncTouchPanel();
    const view = round?.state;
    const touchSeat = pair.touchSeat();
    if (touchSeat && view) syncTouchDash(dashButton, view, touchSeat);
    const lineup = view?.match ?? { p1: matchup.lineup.p1, p2: matchup.lineup.p2 };
    const paintName = (node: Element | null, seat: Seat, character: CharacterId): void => {
      if (!node) return;
      node.replaceChildren();
      const badge = document.createElement('span');
      badge.className = `versus-badge versus-badge-${seat}`;
      badge.textContent = i18n.t(`game:versus.seat.${seat}`);
      const name = document.createElement('span');
      name.className = 'versus-fighter-name';
      name.textContent = seatName(character, matchup.fighters);
      node.append(badge, document.createTextNode(' '), name);
    };
    // The four bars announce the fighters actually sitting in the seats (#395):
    // a mixed pair names the characters, identical fighters carry the seat mark.
    // Runs before the name rows are painted: the versus name row keeps its badge.
    const seatsToken = `${lineup.p1}|${lineup.p2}|${i18n.language}`;
    if (seatsToken !== hudSeats) {
      hudSeats = seatsToken;
      const marks = lineup.p1 === lineup.p2
        ? { left: i18n.t('game:versus.seat.p1'), right: i18n.t('game:versus.seat.p2') }
        : undefined;
      applyHudFighters(page, lineup.p1, lineup.p2, marks, matchup.fighters);
      // The canvas announces the same lineup through the same repaint (#417).
      applyArenaCanvasName(page, lineup.p1, lineup.p2, marks, matchup.fighters);
      paintName(page.querySelector('.player-hud strong'), 'p1', lineup.p1);
      paintName(page.querySelector('.worker-hud strong'), 'p2', lineup.p2);
    }
    const scoreText = `${match.score.p1}–${match.score.p2}`;
    if (score.textContent !== scoreText) score.textContent = scoreText;
    const paintPips = (holder: HTMLElement, wins: number): void => {
      // The painted result is the token: a stationary frame rebuilds no pips.
      const next = String(wins);
      if (holder.dataset.wins === next) return;
      holder.dataset.wins = next;
      holder.replaceChildren();
      for (let index = 0; index < 2; index += 1) {
        const pip = document.createElement('i');
        pip.dataset.won = String(index < wins);
        holder.append(pip);
      }
    };
    paintPips(pipsP1, match.score.p1);
    paintPips(pipsP2, match.score.p2);
    score.dataset.p1 = String(match.score.p1);
    score.dataset.p2 = String(match.score.p2);
    pauseDeviceSeats.forEach((node, index) => {
      const seat = index === 0 ? 'p1' : 'p2';
      const status = pair.seatStatus(seat);
      node.textContent = `${seat.toUpperCase()} · ${deviceLabel(seat)}`;
      node.dataset.lost = String(status.lost);
      node.dataset.connected = String(!!status.device);
    });
    const deviceText = `${deviceLabel('p1')} · ${deviceLabel('p2')}`;
    if (devices.textContent !== deviceText) devices.textContent = deviceText;
    const deviceRows = (['p1', 'p2'] as const).map(seat => {
      const lostSeat = pair.seatStatus(seat).lost;
      return `${i18n.t(`game:versus.seat.${seat}`)} · ${deviceLabel(seat)}${lostSeat ? ` · ${i18n.t('game:versus.lost')}` : ''}`;
    }).join('\n');
    if (deviceLines.dataset.rows !== deviceRows) {
      deviceLines.dataset.rows = deviceRows;
      deviceLines.replaceChildren();
      for (const line of deviceRows.split('\n')) {
        const row = document.createElement('p');
        row.textContent = line;
        deviceLines.append(row);
      }
    }
    page.dataset.p1Device = deviceOf('p1') ? deviceKey(deviceOf('p1')!) : '';
    page.dataset.p2Device = deviceOf('p2') ? deviceKey(deviceOf('p2')!) : '';
    // The controllers the match actually runs each seat with; a CPU seat holds no device.
    // Published on the first paint and only when the authoritative value changes (#646).
    if (page.dataset.p1Controller !== match.p1Controller) page.dataset.p1Controller = match.p1Controller;
    if (page.dataset.p2Controller !== match.p2Controller) page.dataset.p2Controller = match.p2Controller;
    page.dataset.cpuSeat = cpuSeatOf(match) ?? '';
    page.dataset.arena = matchup.arena;
    canvas.dataset.arena = matchup.arena;
    page.dataset.p1Lost = String(pair.seatStatus('p1').lost);
    page.dataset.p2Lost = String(pair.seatStatus('p2').lost);
    page.dataset.versusPhase = match.phase;
    page.dataset.launch = launchId === null ? '' : String(launchId);
    const note = page.querySelector('.round-clock small');
    if (note) {
      const decided = Math.max(match.score.p1, match.score.p2) >= match.targetWins;
      const round = match.score.p1 + match.score.p2 + (decided ? 0 : 1);
      note.textContent = i18n.t('game:versus.roundN', { n: round });
    }
    pauseChip.disabled = !view || match.phase === 'result';
    const pauseLabel = i18n.t(paused ? 'hud:toolbar.resume' : 'hud:toolbar.pause').trim();
    if (pauseChip.getAttribute('aria-label') !== pauseLabel) {
      pauseChip.setAttribute('aria-label', pauseLabel);
      pauseChip.toggleAttribute('data-paused', paused);
    }
    const resume = query<HTMLButtonElement>('resume');
    if (resume) {
      const lost = (['p1', 'p2'] as const).some(seat => pair.seatStatus(seat).lost);
      // `disabled` drops focus. Directions still block resume(); only a lost device removes the button.
      resume.disabled = lost;
      resume.setAttribute('aria-disabled', String(!canResume()));
    }
    notice.hidden = canResume();
    const lostSeat = (['p1', 'p2'] as const).find(seat => pair.seatStatus(seat).lost);
    notice.textContent = lostSeat
      ? i18n.t('game:versus.deviceLost', { seat: i18n.t(`game:versus.seat.${lostSeat}`) })
      : i18n.t('game:versus.release');
    quit.textContent = i18n.t('game:versus.mainMenu');
    devicesButton.textContent = i18n.t('game:versus.devices');
    settingsButton.textContent = i18n.t('game:versus.settings');
    guideBack.textContent = i18n.t('game:versus.guideBack');
    deviceBack.textContent = i18n.t('game:versus.guideBack');
    rematch.textContent = i18n.t('game:versus.rematch');
    reselect.textContent = i18n.t('game:versus.reselect');
    resultQuit.textContent = i18n.t('game:versus.toMenu');
    query('pause-guide')!.textContent = i18n.t('game:versus.guide');
    if (guideOpen) renderGuide();
    if (!view) {
      feedback.hidden = true;
      return;
    }
    canvas.dataset.phase = view.phase;
    // The seated identity and its owned idle-fallback drawing: the same
    // diagnostic contract the standalone host keeps (#560). A non-fallback
    // fighter clears the fields so a reselect never leaves the last art behind.
    for (const [prefix, character, fighter] of [['player', lineup.p1, view.player], ['worker', lineup.p2, view.worker]] as const) {
      canvas.dataset[`${prefix}Character`] = character;
      const markDraw = fighter.action?.kind === 'angelikaBackToMark' && assets
        ? fighterSprites(fighter, fighterControlFamily(character, matchup.fighters) === 'worker', assets.manifest, view.time, view.ending, reducedMotion, false, undefined, undefined, baselineMoves, character, matchup.fighters)[0]
        : undefined;
      canvas.dataset[`${prefix}MarkSprite`] = markDraw && markDraw.category === 'angelikaBackToMark' ? `${markDraw.category}:${markDraw.index}` : '';
      canvas.dataset[`${prefix}MarkArtFacing`] = markDraw && markDraw.category === 'angelikaBackToMark' ? String(markDraw.facing * backToMarkNativeFacing(markDraw.index)) : '';
      const draw = idleFallbackDrawData(character, fighter, view.time, matchup.fighters);
      if (draw) {
        canvas.dataset[`${prefix}IdleCel`] = draw.idleCel === null ? '' : String(draw.idleCel);
        canvas.dataset[`${prefix}WalkCel`] = draw.walkCel === null ? '' : String(draw.walkCel);
        canvas.dataset[`${prefix}StateCel`] = draw.stateCel === null ? '' : String(draw.stateCel);
        canvas.dataset[`${prefix}Pose`] = String(draw.pose);
      } else {
        delete canvas.dataset[`${prefix}IdleCel`];
        delete canvas.dataset[`${prefix}WalkCel`];
        delete canvas.dataset[`${prefix}StateCel`];
        delete canvas.dataset[`${prefix}Pose`];
      }
    }
    canvas.dataset.ending = view.ending?.stage ?? '';
    // The round's simulation clock, the same observable the solo host keeps (#489).
    // Dash evidence times the gap, the crossing and the catch from this value.
    canvas.dataset.time = view.time.toFixed(3);
    // The projection the last drawn frame used; tests recompute the plate
    // rects through it (#310), the same observable contract as render-scale.
    const projection = arenaView();
    canvas.dataset.viewScale = projection.scale.toFixed(3);
    canvas.dataset.viewX = projection.x.toFixed(1);
    canvas.dataset.viewY = projection.y.toFixed(1);
    canvas.dataset.camera = camera.active ? 'on' : 'off';
    canvas.dataset.cameraScale = projection.scale.toFixed(4);
    canvas.dataset.cameraLeft = (-projection.x / projection.scale).toFixed(2);
    canvas.dataset.cameraTop = (-projection.y / projection.scale).toFixed(2);
    // The same diagnostic contract the solo fight host keeps; tests read seat positions and states.
    canvas.dataset.playerX = view.player.x.toFixed(1);
    canvas.dataset.playerY = view.player.y.toFixed(1);
    canvas.dataset.playerAction = view.player.action?.kind ?? '';
    canvas.dataset.playerReaction = view.player.reaction ?? '';
    canvas.dataset.playerBlocking = String(view.player.blocking);
    canvas.dataset.playerBlind = view.player.blind > 0 ? view.player.blind.toFixed(3) : '';
    canvas.dataset.workerX = view.worker.x.toFixed(1);
    canvas.dataset.workerY = view.worker.y.toFixed(1);
    canvas.dataset.workerAction = view.worker.action?.kind ?? '';
    canvas.dataset.workerReaction = view.worker.reaction ?? '';
    canvas.dataset.workerBlocking = String(view.worker.blocking);
    canvas.dataset.workerBlind = view.worker.blind > 0 ? view.worker.blind.toFixed(3) : '';
    canvas.dataset.playerFacing = String(view.player.facing);
    canvas.dataset.workerFacing = String(view.worker.facing);
    canvas.dataset.playerActionTime = String(view.player.action?.time ?? 0);
    canvas.dataset.workerActionTime = String(view.worker.action?.time ?? 0);
    canvas.dataset.playerStop = view.player.stop.toFixed(3);
    canvas.dataset.workerStop = view.worker.stop.toFixed(3);
    canvas.dataset.playerGuard = String(view.player.guard);
    canvas.dataset.workerGuard = String(view.worker.guard);
    canvas.dataset.playerCel = view.player.action ? celAt(view.player.action.kind, view.player.action.time, baselineMoves).cel.phase : '';
    canvas.dataset.workerCel = view.worker.action ? celAt(view.worker.action.kind, view.worker.action.time, baselineMoves).cel.phase : '';
    // Stool Backflip diagnostic contract (#1142), the same keys the solo fight host writes.
    const stoolFlight = view.stool.active[0];
    const stoolGround = view.stool.ground.player ?? view.stool.ground.worker ?? null;
    canvas.dataset.stools = String(view.stool.active.length);
    canvas.dataset.stoolX = stoolFlight ? stoolFlight.x.toFixed(1) : '';
    canvas.dataset.stoolY = stoolFlight ? stoolFlight.y.toFixed(1) : '';
    canvas.dataset.stoolGround = stoolGround ? '1' : '0';
    canvas.dataset.stoolGroundX = stoolGround ? stoolGround.x.toFixed(1) : '';
    canvas.dataset.stoolGroundY = stoolGround ? stoolGround.y.toFixed(1) : '';
    // Ground Wave diagnostic contract (#1126), the same keys the solo fight host writes.
    const groundWave = view.banditWave.active.find(item => !item.resolved) ?? view.banditWave.active[0] ?? null;
    canvas.dataset.banditWaves = String(view.banditWave.active.length);
    canvas.dataset.banditWaveX = groundWave ? groundWave.x.toFixed(1) : '';
    canvas.dataset.banditWaveOrigin = groundWave ? groundWave.originX.toFixed(1) : '';
    canvas.dataset.banditWaveFacing = groundWave ? String(groundWave.facing) : '';
    canvas.dataset.banditWaveAge = groundWave ? groundWave.age.toFixed(3) : '';
    canvas.dataset.banditWaveResolved = groundWave ? String(groundWave.resolved) : '';
    canvas.dataset.banditWaveOutcome = groundWave?.outcome ?? '';
    const floorSlab = view.banditTile.active.find(item => !item.resolved) ?? view.banditTile.active[0] ?? null;
    canvas.dataset.banditTiles = String(view.banditTile.active.length);
    canvas.dataset.banditTileX = floorSlab ? floorSlab.x.toFixed(1) : '';
    canvas.dataset.banditTileY = floorSlab ? floorSlab.y.toFixed(1) : '';
    canvas.dataset.banditTileOrigin = floorSlab ? floorSlab.originX.toFixed(1) : '';
    canvas.dataset.banditTileFacing = floorSlab ? String(floorSlab.facing) : '';
    canvas.dataset.banditTileAge = floorSlab ? floorSlab.age.toFixed(3) : '';
    canvas.dataset.banditTileResolved = floorSlab ? String(floorSlab.resolved) : '';
    canvas.dataset.banditTileOutcome = floorSlab?.outcome ?? '';
    canvas.dataset.banditTileCrack = String(banditTileCracks(view).length);
    const liveSideThrow = view.sideThrow?.live ?? null;
    canvas.dataset.sideThrow = liveSideThrow ? `${liveSideThrow.owner}>${liveSideThrow.target}` : '';
    canvas.dataset.sideThrowReleased = liveSideThrow ? String(liveSideThrow.released) : '';
    canvas.dataset.sideThrowSwap = liveSideThrow ? String(liveSideThrow.swap) : '';
    canvas.dataset.sideThrowFacing = liveSideThrow ? String(liveSideThrow.facing) : '';
    canvas.dataset.sideThrowLanding = liveSideThrow ? liveSideThrow.landingX.toFixed(1) : '';
    const liveMark = view.backToMark?.live ?? null;
    canvas.dataset.backToMark = liveMark ? `${liveMark.owner}>${liveMark.target}` : '';
    canvas.dataset.backToMarkReleased = liveMark ? String(liveMark.released) : '';
    canvas.dataset.backToMarkSwap = liveMark ? String(liveMark.swap) : '';
    canvas.dataset.backToMarkFacing = liveMark ? String(liveMark.facing) : '';
    canvas.dataset.backToMarkReleaseX = liveMark ? liveMark.releaseX.toFixed(1) : '';
    const liveDance = view.lastDance?.live ?? null;
    canvas.dataset.lastDance = liveDance ? `${liveDance.owner}>${liveDance.target}` : '';
    canvas.dataset.lastDanceStage = liveDance ? liveDance.stage : '';
    const loopGeom = liveDance && assets
      ? lastDanceLoopGeometry(view, liveDance.owner, assets.manifest, { reducedMotion, catalog: baselineMoves, fighters: matchup.fighters })
      : null;
    canvas.dataset.lastDanceLoopX = loopGeom ? (loopGeom.ring.reduce((sum, p) => sum + p[0], 0) / loopGeom.ring.length).toFixed(2) : '';
    canvas.dataset.lastDanceLoopY = loopGeom ? (loopGeom.ring.reduce((sum, p) => sum + p[1], 0) / loopGeom.ring.length).toFixed(2) : '';
    canvas.dataset.lastDanceAnkleX = loopGeom ? loopGeom.ankle.x.toFixed(2) : '';
    canvas.dataset.lastDanceAnkleY = loopGeom ? loopGeom.ankle.y.toFixed(2) : '';
    canvas.dataset.lastDanceAnkleHeight = liveDance ? liveDance.ankleHeight.toFixed(2) : '';
    canvas.dataset.playerSkyLanding = view.player.action?.kind === 'banditSkyBelly' && view.player.action.sky?.landing != null ? view.player.action.sky.landing.toFixed(1) : '';
    canvas.dataset.workerSkyLanding = view.worker.action?.kind === 'banditSkyBelly' && view.worker.action.sky?.landing != null ? view.worker.action.sky.landing.toFixed(1) : '';
    canvas.dataset.transfer = view.transfer?.victim ?? '';
    canvas.dataset.transferTime = String(view.transfer?.time ?? 0);
    canvas.dataset.transferEndX = view.transfer ? view.transfer.endX.toFixed(1) : '';
    canvas.dataset.playerTumbleResponse = view.bandit.p1.tumbleResponse.toFixed(3);
    canvas.dataset.workerTumbleResponse = view.bandit.p2.tumbleResponse.toFixed(3);
    canvas.dataset.playerSideThrowResponse = view.bandit.p1.throwResponse.toFixed(3);
    canvas.dataset.workerSideThrowResponse = view.bandit.p2.throwResponse.toFixed(3);
    canvas.dataset.playerBanditWaveResponse = view.bandit.p1.waveResponse.toFixed(3);
    canvas.dataset.workerBanditWaveResponse = view.bandit.p2.waveResponse.toFixed(3);
    canvas.dataset.playerBanditSpecialResponse = view.bandit.p1.specialResponse.toFixed(3);
    canvas.dataset.workerBanditSpecialResponse = view.bandit.p2.specialResponse.toFixed(3);
    canvas.dataset.playerBanditSpecialUses = String(view.bandit.p1.specialUses);
    canvas.dataset.workerBanditSpecialUses = String(view.bandit.p2.specialUses);
    // Grandma's umbrella prop, shared slot and policy pauses, the same diagnostic
    // contract the solo fight host keeps (#1139).
    for (const [name, fighter] of [['player', view.player], ['worker', view.worker]] as const) {
      const route = view.umbrellaBoomerang.routes[name];
      const umbrella = umbrellaPropForFighter(fighter, baselineMoves, route);
      canvas.dataset[`${name}Umbrella`] = umbrella ? `${umbrella.prop}@${umbrella.rotation}:${umbrella.bloom}` : '';
      const hotGroup = view.hotSet.groups[name];
      canvas.dataset[`${name}HotSet`] = hotGroup ? `live@${hotGroup.age.toFixed(3)}:${hotGroup.spikes.length}:${hotGroup.hits}:${hotGroup.blocks}:${hotGroup.suppressed}` : '';
      canvas.dataset[`${name}HotSetSpikes`] = hotGroup ? hotGroup.spikes.map(spike => `${spike.trackId}@${spike.x.toFixed(1)},${spike.y.toFixed(1)},${spike.age.toFixed(3)}`).join(';') : '';
      const hotLast = view.hotSet.lastResult[name];
      canvas.dataset[`${name}HotSetLast`] = hotLast ? `${hotLast.result}@${hotLast.hits}:${hotLast.blocks}:${hotLast.suppressed}` : '';
      canvas.dataset[`${name}Boomerang`] = route
        ? `${route.phase}@${route.x.toFixed(1)}:${route.y.toFixed(1)}:${route.time.toFixed(3)}:${route.age.toFixed(3)}:${route.outboundContacted ? 1 : 0}:${route.inboundContacted ? 1 : 0}`
        : '';
      const boomerangCatch = umbrellaBoomerangCatchPose(fighter, route);
      canvas.dataset[`${name}BoomerangCatch`] = boomerangCatch === null ? '' : String(boomerangCatch);
    }
    for (const [name, liveFlight] of [['player', view.umbrellaFlight.slots.player], ['worker', view.umbrellaFlight.slots.worker]] as const) {
      canvas.dataset[`${name}Flight`] = liveFlight
        ? `${liveFlight.latched ? (liveFlight.descending ? 'descending' : 'steering') : 'startup'}:${liveFlight.holdArmed ? 1 : 0}:${liveFlight.targetX === null ? '' : liveFlight.targetX.toFixed(1)}`
        : '';
    }
    canvas.dataset.playerUmbrellaSlot = view.umbrella.slots.player.availability;
    canvas.dataset.workerUmbrellaSlot = view.umbrella.slots.worker.availability;
    const playerTrolley = trolleyPropForFighter(view.player, baselineMoves);
    const workerTrolley = trolleyPropForFighter(view.worker, baselineMoves);
    canvas.dataset.playerTrolley = playerTrolley ? `${playerTrolley.prop}@${playerTrolley.gear}:${playerTrolley.offsetX.toFixed(1)}` : '';
    canvas.dataset.workerTrolley = workerTrolley ? `${workerTrolley.prop}@${workerTrolley.gear}:${workerTrolley.offsetX.toFixed(1)}` : '';
    for (const [name, fighter] of [['player', view.player], ['worker', view.worker]] as const) {
      const wrap = view.trolley.wraps[name];
      canvas.dataset[`${name}TrolleyWrap`] = wrap ? `${wrap.phase}@${wrap.x.toFixed(1)}:${wrap.time.toFixed(3)}:${wrap.contacted ? 1 : 0}` : '';
      const catchPose = trolleyWrapCatchPose(fighter, wrap);
      canvas.dataset[`${name}TrolleyCatch`] = catchPose === null ? '' : String(catchPose);
    }
    canvas.dataset.playerTrolleySlot = view.trolley.slots.player.availability;
    canvas.dataset.workerTrolleySlot = view.trolley.slots.worker.availability;
    canvas.dataset.playerSpecialPause = view.grandma.p1.specialPause.toFixed(3);
    canvas.dataset.workerSpecialPause = view.grandma.p2.specialPause.toFixed(3);
    // Case Closed's observable pass (#733): the live folder and its world point, the
    // same diagnostic contract the solo fight host keeps.
    const folder = view.folder.active[0];
    canvas.dataset.folders = String(view.folder.active.length);
    canvas.dataset.folderOwner = folder?.owner ?? '';
    canvas.dataset.folderX = folder ? folder.x.toFixed(1) : '';
    canvas.dataset.folderY = folder ? folder.y.toFixed(1) : '';
    canvas.dataset.folderAge = folder ? folder.age.toFixed(3) : '';
    // The dash diagnostics (#441/#447), the same contract the solo fight host keeps: the
    // phase of a dash in flight and the cooldown, for both seats.
    canvas.dataset.playerDash = view.player.dash ? `${dashPhase(view.player.dash)}@${view.player.dash.time.toFixed(3)}` : '';
    canvas.dataset.playerDashCooldown = view.player.dashCooldown.toFixed(2);
    canvas.dataset.workerDash = view.worker.dash ? `${dashPhase(view.worker.dash)}@${view.worker.dash.time.toFixed(3)}` : '';
    canvas.dataset.workerDashCooldown = view.worker.dashCooldown.toFixed(2);
    // The prepared-defense diagnostic (#414), the same contract the solo fight host keeps.
    canvas.dataset.workerPrepared = view.brain.prepared?.kind ?? '';
    for (const [name, fighter] of [['player', view.player], ['worker', view.worker]] as const) {
      const hp = query(`${name}-hp`);
      if (hp) hp.textContent = `${fighter.hp} / ${fighter.maxHp}`;
      const health = query<HTMLElement>(`${name}-health`);
      if (health) {
        health.style.width = `${fighter.hp / fighter.maxHp * 100}%`;
        // The bar announces the values it displays (#395), the same contract as the solo host.
        health.setAttribute('aria-valuemax', String(fighter.maxHp));
        health.setAttribute('aria-valuenow', String(fighter.hp));
      }
      const guard = query<HTMLElement>(`${name}-guard`);
      const guardPercent = Math.round(fighter.guard);
      if (guard) {
        guard.style.width = `${fighter.guard}%`;
        guard.setAttribute('aria-valuenow', String(guardPercent));
        guard.setAttribute('aria-valuetext', `${guardPercent}%${fighter.guard < 30 ? i18n.t('hud:guardLowSuffix') : ''}`);
      }
      const guardValue = query(`${name}-guard-value`);
      if (guardValue) guardValue.textContent = `${guardPercent}%`;
      // The seated shooter's round magazine (#572): the seated fighter's grant
      // shows the row, the round's live state reads count and empty — the same
      // paint and arena observables the solo host keeps (#521).
      const seat: Seat = name === 'player' ? 'p1' : 'p2';
      const seated = lineup[seat];
      const descriptor = matchup.fighters.descriptor(seated);
      const ownsShot = descriptor.grants.includes('shot');
      const ammoRow = query(`${name}-ammo`);
      ammoRow?.toggleAttribute('hidden', !ownsShot);
      const left = round?.shotOf(seat).ammo;
      if (ammoRow && ownsShot && left !== undefined) {
        const value = query(`${name}-ammo-value`);
        if (value) value.textContent = String(left);
        ammoRow.parentElement?.classList.toggle('empty-ammo', left <= 0);
        ammoRow.setAttribute('aria-label', i18n.t('hud:ammo.aria', { name: fighterName(seated, matchup.fighters) }));
      }
      canvas.dataset[`${name}Ammo`] = left !== undefined && ownsShot ? String(left) : '';
      // Red '9' can round charge cue (#1130): one visible charge count beside HP for can-owning seats.
      const ownsCan = descriptor.grants.includes('banditNineCan');
      const canRow = query(`${name}-can-charge`);
      canRow?.toggleAttribute('hidden', !ownsCan);
      canRow?.parentElement?.classList.toggle('has-can', ownsCan);
      const canSeat = view.banditNineCan.seats[name];
      if (canRow && ownsCan) {
        const value = query(`${name}-can-charge-value`);
        if (value) value.textContent = String(canSeat.charge);
        canRow.parentElement?.classList.toggle('empty-can', canSeat.charge <= 0);
        canRow.setAttribute('aria-label', i18n.t('hud:canCharge.aria', { name: fighterName(seated, matchup.fighters) }));
      }
      canvas.dataset[`${name}CanCharge`] = ownsCan ? String(canSeat.charge) : '';
      canvas.dataset[`${name}CanPending`] = ownsCan ? String(canSeat.pendingExec) : '';
      canvas.dataset[`${name}CanHealed`] = ownsCan ? String(canSeat.healedExec) : '';
      canvas.dataset[`${name}CanLastHeal`] = ownsCan ? String(canSeat.lastHeal) : '';
      const canSel = ownsCan && fighter.action?.kind === 'banditNineCan' ? idleFallbackSprite(seated, fighter, view.time, matchup.fighters, baselineMoves) : null;
      canvas.dataset[`${name}CanSprite`] = canSel ? `${canSel.category}:${canSel.index}` : '';
    }
    const timer = query('timer');
    if (timer) timer.textContent = String(Math.ceil(view.remaining)).padStart(2, '0');
    const callout = query('callout');
    if (callout) {
      const names = i18n.t('game:versus.fightCallout', { p1: seatName(lineup.p1, matchup.fighters), p2: seatName(lineup.p2, matchup.fighters) });
      callout.textContent = view.phase === 'countdown' && view.countdown > .55 ? names : view.phase === 'countdown' ? i18n.t('hud:callout.fight') : '';
    }
    const cue = counterHint(paused || match.phase === 'result' ? null : view, baselineMoves, matchup.fighters);
    const compact = !!page.dataset.touchSeat;
    const technique = (seat: Seat, fighter: FightView['player'], combo: number): string => {
      if (!fighter.action && (combo <= 1 || cue)) return '';
      const label = compact ? i18n.t(`game:versus.seat.${seat}`) : mark(seat, lineup[seat], matchup.fighters);
      const name = fighter.action ? i18n.t(`hud:moves.${fighter.action.kind}`) : '';
      const series = combo <= 1 ? '' : compact ? `×${combo}` : i18n.t('hud:callout.combo', { count: combo });
      return [label, name, series].filter(Boolean).join(' · ');
    };
    const left = technique('p1', view.player, view.combo);
    const right = technique('p2', view.worker, view.p2.combo);
    if (p1Move.textContent !== left) p1Move.textContent = left;
    if (p2Move.textContent !== right) p2Move.textContent = right;
    if (hint.textContent !== cue) hint.textContent = cue;
    feedback.hidden = paused || match.phase === 'result' || !(left || right || cue);
    const overlay = query('overlay');
    const live = view.phase === 'fighting' || view.phase === 'countdown' || view.phase === 'ending';
    if (overlay) overlay.hidden = live && !paused && match.phase !== 'result';
    query('intro-card')?.toggleAttribute('hidden', view.phase !== 'menu');
    query('pause-card')?.toggleAttribute('hidden', !paused || match.phase === 'result');
    result.hidden = match.phase !== 'result';
    if (match.phase === 'result') {
      const leader = match.score.p1 === match.score.p2 ? null : match.score.p1 > match.score.p2 ? 'p1' : 'p2';
      const leaderName = leader ? seatName(lineup[leader], matchup.fighters) : '';
      resultTitle.textContent = leader
        ? i18n.t('game:versus.victory', { seat: i18n.t(`game:versus.seat.${leader}`) })
        : i18n.t('game:versus.drawStamp');
      // The stamp already names the seat; the line under it is just the winner.
      resultName.textContent = leader ? leaderName : i18n.t('game:versus.drawMatch');
      resultScore.textContent = `${match.score.p1} : ${match.score.p2}`;
    }
    const ending = view.ending;
    const ko = query<HTMLElement>('ko-callout');
    const fade = query<HTMLElement>('finish-fade');
    if (ko) {
      ko.hidden = !ending || ending.stage === 'fall';
      ko.textContent = ending?.reason === 'time' ? i18n.t('hud:result.koTime') : ending?.result === 'draw' ? i18n.t('hud:result.koDouble') : i18n.t('hud:result.ko');
    }
    // Written with and without an ending, so the next countdown, round and
    // rematch cannot inherit the finished round's fade frame (#315).
    if (fade) fade.style.opacity = String(ending?.stage === 'fade' ? Math.min(1, ending.elapsed / endingTiming.fade) * .92 : 0);
  }

  function begin(nextLaunch: number, next: VersusMatchup): void {
    // The accepted launch adopts its own resolved context: the round, the CPU
    // seat and the chrome all read the same bound matchup (#715).
    matchup = next;
    round?.dispose();
    reported.clear();
    launchId = nextLaunch;
    const seeded = next.p1Controller === 'ai' || next.p2Controller === 'ai';
    round = createPvPRound({
      p1: next.lineup.p1,
      p2: next.lineup.p2,
      controllers: { p1: next.p1Controller, p2: next.p2Controller },
    }, next.fighters, seeded ? () => roundSeed(Math.random) : undefined);
    round.start();
    pair.setCpuSeat(cpuSeatOf(next));
    pair.clear();
    pauseTouchGates.clear();
    pauseTaps.retire();
    const mirror = next.lineup.p1 === next.lineup.p2;
    page.toggleAttribute('data-mirror', mirror);
    if (renderer) renderer.seatMarkers = mirror;
    syncTouchPanel();
    syncCameraFraming(round.state);
    camera.reset(round.state);
    driver.reset();
    paused = false;
    pair.setRebind(false);
    showGuide(false);
    if (inactive()) hold('focus');
    else {
      audio.setEnabled(soundEnabled);
      audio.resume();
      canvas.focus({ preventScroll: true });
    }
    paintChrome();
    // A new round starts a new effect world: a spent flash must not bleed across the reset.
    renderer?.clear();
    renderer?.draw(round.state, options.showHitboxes, arenaView());
  }

  function apply(event: Parameters<typeof reduceVersusMatch>[1]): void {
    // The reducer presents the live matchup explicitly: lineup validation and
    // tied-round scoring run against the same descriptors the round uses
    // (#633, #715) — an omitted context cannot reach a fresh default.
    const step = reduceVersusMatch(match, event, matchup);
    match = step.state;
    if (step.intent?.type === 'launch') begin(step.intent.launchId, step.intent.matchup);
    else if (step.intent?.type === 'exit') options.onQuit();
    else if (step.intent?.type === 'select') options.onReselect();
    else paintChrome();
  }

  function hold(kind: 'pause' | 'focus' | 'disconnect', seat?: Seat): void {
    if (!round || match.phase === 'result' || match.phase === 'exited') return;
    if (round.state.phase === 'menu' || round.state.phase === 'win' || round.state.phase === 'loss' || round.state.phase === 'draw') return;
    if (!paused) {
      round.pause();
      round.clearInput();
      // The pause drops the combat input but keeps the touch pointer records:
      // a finger still on a panel button keeps the resume gated until release (#464).
      pair.suspend();
      pauseTouchGates.clear();
      for (const pointerId of pair.heldTouchPointers()) pauseTouchGates.add(pointerId);
      audio.stop();
      driver.reset();
    }
    paused = true;
    // A chip press recorded before this scope opened cannot toggle the round on
    // its lift: the pause itself is the new owner of the screen.
    pauseTaps.retire();
    pair.setRebind(true);
    if (match.suspended !== kind) apply(kind === 'disconnect' && seat ? { type: 'disconnect', seat } : kind === 'focus' ? { type: 'focus' } : { type: 'pause' });
    else paintChrome();
  }

  function resume(): void {
    if (!paused || !round || !canResume()) return;
    apply({ type: 'resume' });
    round.resume();
    round.clearInput();
    pair.clear();
    pauseTouchGates.clear();
    pair.setRebind(false);
    paused = false;
    pauseTaps.retire();
    showGuide(false);
    audio.setEnabled(soundEnabled);
    audio.resume();
    driver.reset();
    canvas.focus({ preventScroll: true });
    paintChrome();
  }

  function tick(): boolean {
    if (!round || paused || match.phase !== 'round') return false;
    const viewBefore = round.state.phase;
    if (round.p1Controller === 'ai') round.stepCpuRound(pair.input('p2'));
    else if (round.p2Controller === 'ai') round.stepCpuRound(pair.input('p1'));
    else round.stepFrame({ p1: pair.input('p1'), p2: pair.input('p2') });
    const view = round.state;
    if (viewBefore !== 'ending' && view.phase === 'ending') {
      pair.clear();
      round.clearInput();
    }
    // The common fight presentation reads the same combat events as the sound path:
    // impact feedback and one-shot cues (the Officer's muzzle flash) reach Versus too.
    renderer?.events(view.events, view);
    for (const event of view.events) audio.event(event, { player: view.match.p1, worker: view.match.p2 });
    const ending = view.ending;
    if (ending && launchId !== null && !reported.has(ending.stage)) {
      const fadeDone = ending.stage !== 'fade' || view.phase === 'win' || view.phase === 'loss' || view.phase === 'draw';
      if (fadeDone && STAGES.includes(ending.stage)) {
        reported.add(ending.stage);
        const outcome = round.outcome();
        if (outcome) apply({ type: 'presented', launchId, stage: ending.stage, outcome });
      }
    }
    const current = round?.state;
    return !!current && (current.phase === 'fighting' || current.phase === 'countdown' || current.phase === 'ending');
  }

  let frozenFrame = '';
  let frozenControls = settings().controls;
  function frozenFrameChanged(): boolean {
    const device = (seat: Seat): string => {
      const status = pair.seatStatus(seat);
      return `${status.device ? deviceKey(status.device) : ''}:${status.lost}`;
    };
    const next = [launchId, match.phase, panel, guideSeat, i18n.language, device('p1'), device('p2'),
      canResume(), canvas.clientWidth, canvas.clientHeight].join('|');
    const controls = settings().controls;
    if (frozenFrame === next && frozenControls === controls) return false;
    frozenFrame = next;
    frozenControls = controls;
    return true;
  }

  function frame(now: number): void {
    if (closed) return;
    const dt = frameSeconds(now, lastFrame);
    lastFrame = now;
    updateInputMode();
    pair.pollPads();
    const pulses = pair.drainMenu();
    let pauseRequested = false;
    for (const event of pair.drainEvents()) {
      if (event.type === 'seatLost') hold('disconnect', event.seat);
      else if (event.type === 'pauseRequest') pauseRequested = true;
    }
    // A settings capture holds the pad menus: no pause edge and no click may
    // interrupt the capture or resume the fight behind it.
    if (!padCaptureActive()) {
      if (pauseRequested && !inactive() && !(paused && !canResume())) togglePause();
      else if (!pauseRequested && !inactive() && (paused || match.phase === 'result')) applyMenu(pulses);
    }
    if (!paused && match.phase === 'round' && round) {
      driver.advance(dt, () => {
        const keep = tick();
        return keep;
      });
      if (round && !paused) { syncCameraFraming(round.state); camera.update(round.state, dt); }
    }
    // Keep polling menus and release gates even when the fight has no new frame.
    const frozen = paused || match.phase === 'result';
    if (!frozen) frozenFrame = '';
    if (!frozen || frozenFrameChanged()) {
      if (renderer && round) {
        if (!frozen) renderer.update(dt);
        renderer.draw(round.state, options.showHitboxes, arenaView());
      }
      paintChrome();
    }
    raf = requestAnimationFrame(frame);
  }

  function applyMenu(pulses: readonly PairMenuPulse[]): void {
    const settled = settleMenuPulses(pulses);
    const dropAttack = dropKeyboardMenu;
    dropKeyboardMenu = false;
    if (dropAttack && (settled.confirm || settled.cancel) && !settled.move) return;
    if (!settled.move && !settled.confirm && !settled.cancel) return;
    const owner = pulses.find(pulse => pulse.confirm);
    if (owner) guideSeat = owner.seat;
    const root = match.phase === 'result' ? result : query('pause-card');
    if (!root) return;
    const items = visibleFocusables(root);
    if (settled.move && items.length) {
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const index = active ? items.indexOf(active) : -1;
      const fallback = items.find(item => item.hasAttribute('data-pad-default')) ?? items[0];
      const next = index < 0 ? fallback : items[(index + settled.move + items.length) % items.length];
      next?.focus({ preventScroll: true });
    }
    if (settled.confirm && items.length) {
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const item = active && items.includes(active) ? active : items.find(entry => entry.hasAttribute('data-pad-default')) ?? items[0];
      item?.click();
    }
    if (settled.cancel) {
      if (guideOpen) showGuide(false);
    }
  }

  function togglePause(): void {
    if (paused) resume();
    else hold('pause');
  }

  query('resume')?.addEventListener('click', () => resume(), { signal });
  // A press anywhere is a fresh action: it re-arms that pointer's click, so the
  // consumption below never eats a deliberate tap of the same finger (#476).
  document.addEventListener('pointerdown', event => pauseTouchGates.delete(event.pointerId), { capture: true, signal });
  document.addEventListener('click', event => {
    if (!pauseTouchGates.has((event as PointerEvent).pointerId)) return;
    // The click a held combat touch synthesizes at its release is not an action
    // on the pause menu: the card keeps its panel and the round stays paused.
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });
  pauseChip?.addEventListener('click', () => togglePause(), { signal });
  // A second touch finger gets no click while a combat finger holds a control:
  // Chrome suppresses the click of a multi-touch gesture (#482). The chip reads
  // the tap itself — a clean lift of a finger that pressed it while no other
  // chip finger is still down — through the same togglePause the click and the
  // keyboard use. The tap's own click joins the release gate, so a lone finger
  // still pauses once; a drag off the chip or a cancelled gesture activates
  // nothing and gates its click the way a held combat release does. The shared
  // gesture layer owns its contact, slop and owner scope; opening or leaving the
  // pause retires presses from the previous screen.
  const pauseTaps = new TechniqueTaps<true>();
  pauseChip?.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse') return;
    pauseTaps.press(event.pointerId, true, event.clientX, event.clientY);
  }, { signal });
  pauseChip?.addEventListener('pointercancel', event => pauseTaps.cancel(event.pointerId), { signal });
  // Implicit capture keeps the moves arriving at the chip after the finger has
  // left it. Past the shared tap slop the gesture is a drag for good: coming
  // back over the chip before lifting does not make it a tap again (#499).
  pauseChip?.addEventListener('pointermove', event => {
    pauseTaps.move(event.pointerId, event.clientX, event.clientY);
  }, { signal });
  pauseChip?.addEventListener('pointerup', event => {
    if (event.pointerType === 'mouse') return;
    const tap = pauseTaps.release(event.pointerId);
    if (!tap) return;
    // Implicit capture still routes the lift to the chip after the finger has
    // left it, so the travel alone would pause from a slide off the edge
    // (#493). The lift must land on the chip as well as inside the tap slop,
    // and the gesture must not have crossed the slop on the way there (#499).
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const overChip = !!hit && !!pauseChip && pauseChip.contains(hit);
    const clean = tap.clean && overChip && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= TAP_SLOP_PX
      && pauseTaps.pointerIds().length === 0;
    if (clean) togglePause();
    // After the toggle, which drops the gate sample: this tap's click (a lone
    // finger still synthesizes one) must not toggle a second time. A rejected
    // gesture gates its click the same way, so leaving the chip never acts.
    pauseTouchGates.add(event.pointerId);
  }, { signal });
  query('pause-guide')?.addEventListener('click', () => showGuide(panel !== 'guide'), { signal });
  devicesButton.addEventListener('click', () => setPanel(panel === 'devices' ? 'menu' : 'devices'), { signal });
  settingsButton.addEventListener('click', () => setPanel(panel === 'settings' ? 'menu' : 'settings'), { signal });
  guideBack.addEventListener('click', () => setPanel('menu'), { signal });
  deviceBack.addEventListener('click', () => setPanel('menu'), { signal });
  function cancelLoad(): void {
    loadGeneration++;
    loadAbort?.abort();
    loadAbort = undefined;
  }

  function quitToMenu(): void {
    cancelLoad();
    apply({ type: 'quit' });
  }

  quit.addEventListener('click', () => quitToMenu(), { signal });
  rematch.addEventListener('click', () => apply({ type: 'rematch' }), { signal });
  reselect.addEventListener('click', () => apply({ type: 'reselect' }), { signal });
  resultQuit.addEventListener('click', () => quitToMenu(), { signal });
  const loadQuit = query<HTMLButtonElement>('load-quit');
  if (loadQuit) {
    loadQuit.hidden = false;
    loadQuit.textContent = i18n.t('hud:actions.toMenu');
    loadQuit.addEventListener('click', () => quitToMenu(), { signal });
  }
  window.addEventListener('keydown', event => {
    if (!paused && match.phase !== 'result') return;
    const binding = keyboardActionOf(keyGroupsOfProfiles(settings().controls.keyboard), event.code);
    if (binding?.action === 'light' || binding?.action === 'leadKick') dropKeyboardMenu = true;
  }, { signal, capture: true });
  document.addEventListener('keydown', event => {
    if (closed || typingTarget(event.target) || spaceOnControl(event)) return;
    if ((event.code === 'Escape' || event.code === 'KeyP') && !event.repeat) {
      event.preventDefault();
      if (!round && match.phase === 'between') {
        quitToMenu();
        return;
      }
      if (panel !== 'menu') setPanel('menu');
      else togglePause();
      return;
    }
  }, { signal });
  window.addEventListener('blur', () => { windowBlurred = true; hold('focus'); }, { signal });
  document.addEventListener('visibilitychange', () => {
    tabHidden = document.hidden;
    if (document.hidden) hold('focus');
  }, { signal });
  const offLocale = onLocaleChange(() => { applyDomTranslations(page); applyTouchKeyHints(page, 'name'); paintChrome(); });
  signal.addEventListener('abort', () => offLocale(), { once: true });

  async function load(): Promise<void> {
    const generation = ++loadGeneration;
    const request = new AbortController();
    loadAbort = request;
    const deadline = watchArtLoad(request);
    const status = query('load-status');
    const setStatus = (key: string, params: Record<string, unknown> = {}) => {
      if (!status) return;
      status.dataset.i18n = key;
      status.dataset.i18nParams = JSON.stringify(params);
      status.textContent = i18n.t(key, params);
      status.hidden = false;
    };
    setStatus('hud:load.prepare');
    // The shell marks the start button with the loading key (#456); the text is
    // painted here too because this host never re-runs the DOM translator on mount.
    const start = query<HTMLButtonElement>('start');
    if (start) start.textContent = i18n.t('hud:load.art');
    try {
      const loaded = await loadAssets({
        signal: request.signal, arena: opened.arena, arenas: opened.arenas,
        lineup: opened.lineup, fighters: opened.fighters,
        onProgress: ({ loaded, total }) => {
          deadline.progress();
          if (loaded === 1 || loaded % 8 === 0) setStatus('hud:load.progress', { loaded, total });
        },
      });
      if (closed || generation !== loadGeneration) return;
      assets = loaded;
      renderer = new FightRenderer(canvas, loaded, reducedMotion, undefined, supportedRasterScale(options.renderScale), matchup.fighters);
      canvas.dataset.arena = opened.arena;
      canvas.dataset.renderScale = String(canvas.width / logicalArena.width);
      if (status) status.hidden = true;
      applyDomTranslations(page);
      applyTouchKeyHints(page, 'name');
      // The match is ready once its first frame is on the canvas: the launch
      // below stages the round and draws it, so readiness never precedes a
      // rendered frame (#940).
      apply({ type: 'start' });
      options.onReady();
      lastFrame = performance.now();
      raf = requestAnimationFrame(frame);
    } catch (error) {
      if (closed || generation !== loadGeneration) return;
      if (deadline.timedOut()) setStatus('hud:load.timeout', { seconds: ART_LOAD_IDLE_MS / 1000 });
      else if (error instanceof AssetLoadError) setStatus(error.key, error.params);
      else setStatus('hud:load.prepareFail');
      options.onError();
    } finally {
      deadline.clear();
      if (loadAbort === request) loadAbort = undefined;
    }
  }

  void load();
  return {
    get arena() { return matchup.arena; },
    setSound(enabled: boolean) {
      soundEnabled = enabled;
      audio.setEnabled(enabled);
    },
    close() {
      if (closed) return;
      closed = true;
      cancelLoad();
      closeSettings();
      cancelAnimationFrame(raf);
      controller.abort();
      round?.dispose();
      round = undefined;
      if (shared) {
        pair.setCombat(false);
        pair.setMenu(false);
        pair.setRebind(false);
        pair.setCpuSeat(null);
        pair.clear();
      } else pair.dispose();
      audio.dispose();
    },
  };
}
