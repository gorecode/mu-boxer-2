import { FIGHTERS } from '../fight/fighters.ts';
import { fighterName } from '../fight/presentation.ts';
import { checkFightReplay, FightReplayRunner, LOCAL_BUILD, parseFightReplay, REPLAY_STEP, replayArenaId, type FightReplay, type ReplayCheck } from '../fight/replay.ts';
import { ARENAS, DEFAULT_ARENA_ID, type ArenaId } from '../fight/arenas.ts';
import { FightRenderer, loadAssets, type Assets } from '../fight/render.ts';
import { i18n } from '../i18n/index.ts';
import { installEscapeReturnPanel } from '../return-panel.ts';
import './style.css';

installEscapeReturnPanel({
  actions: [{ label: 'В МЕНЮ ↗', href: './index.html' }, { label: 'К БОЮ ↗', href: './fight.html' }],
});

const BUILD_ID = import.meta.env.VITE_BUILD_ID || LOCAL_BUILD;
const must = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Не найден элемент: ${id}`);
  return node as T;
};

const canvas = must<HTMLCanvasElement>('replay-arena');
const fileInput = must<HTMLInputElement>('replay-file');
const checkButton = must<HTMLButtonElement>('replay-check');
const playButton = must<HTMLButtonElement>('replay-play');
const restartButton = must<HTMLButtonElement>('replay-restart');
const seek = must<HTMLInputElement>('replay-seek');
const seekStep = must<HTMLInputElement>('replay-seek-step');
const status = must<HTMLParagraphElement>('replay-status');
const arenaStatus = must<HTMLParagraphElement>('replay-arena-status');
const summary = must<HTMLParagraphElement>('replay-summary');
const details = must<HTMLUListElement>('replay-details');
const progress = must<HTMLOutputElement>('replay-progress');
const hud = must<HTMLElement>('replay-hud');
const seats = {
  p1: {
    root: must<HTMLElement>('replay-p1-name').closest<HTMLElement>('.replay-seat')!,
    name: must<HTMLElement>('replay-p1-name'),
    hp: must<HTMLElement>('replay-p1-hp'),
    bar: must<HTMLElement>('replay-p1-health'),
  },
  p2: {
    root: must<HTMLElement>('replay-p2-name').closest<HTMLElement>('.replay-seat')!,
    name: must<HTMLElement>('replay-p2-name'),
    hp: must<HTMLElement>('replay-p2-hp'),
    bar: must<HTMLElement>('replay-p2-health'),
  },
} as const;

const ARENA_LOADING = 'Готовим арену: рисунки боя загружаются.';
const ARENA_READY = 'Арена готова: воспроизведение доступно.';
const FILE_STATUS = 'Читаем файл боя.';
const IDLE_STATUS = 'Выберите файл боя.';

let replay: FightReplay | null = null;
let runner: FightReplayRunner | null = null;
let assets: Assets | null = null;
let renderer: FightRenderer | null = null;
/** Arena of the loaded renderer and of the current/pending load; stale art never paints. */
let loadedArenaId: ArenaId | null = null;
let requestedArenaId: ArenaId | null = null;
let artAbort: AbortController | undefined;
let playing = false;
let accumulator = 0;
let last = 0;
let raf = 0;
let dirty = true;
let dragging = false;
/** The mounted Replay document. Navigation retires it; a history return mounts it again. */
let mounted = true;
/**
 * Selections and session retirement share one epoch. A read publishes only when
 * its captured value is still current, so an older file cannot outlive a newer
 * choice or a disposed session.
 */
let epoch = 0;
let resumeStep = 0;
let artToken = 0;
const disposedRunners = new WeakSet<FightReplayRunner>();
const pageRoot = must<HTMLElement>('replay-page');

function isCurrent(generation: number): boolean {
  return mounted && generation === epoch;
}

/** Disposes a runner that left the page. A second call is counted and does not touch the session again. */
function disposeRunner(target: FightReplayRunner | null): void {
  if (!target) return;
  if (disposedRunners.has(target)) {
    pageRoot.dataset.duplicateDispose = String(Number(pageRoot.dataset.duplicateDispose ?? 0) + 1);
    return;
  }
  disposedRunners.add(target);
  target.session.dispose();
  pageRoot.dataset.disposedRunners = String(Number(pageRoot.dataset.disposedRunners ?? 0) + 1);
}

function setStatus(state: string, text: string): void {
  status.dataset.state = state;
  status.textContent = text;
}

/** Arena readiness has its own line: a late art failure never replaces the file result. */
function setArenaStatus(state: string, text: string): void {
  arenaStatus.dataset.state = state;
  arenaStatus.textContent = text;
}

function stop(): void {
  playing = false;
  accumulator = 0;
  last = 0;
  playButton.textContent = 'ИГРАТЬ';
  playButton.setAttribute('aria-pressed', 'false');
}

/**
 * The range follows the runner while playback advances it, including when it has
 * keyboard focus, so the first arrow starts from the visible step. A pointer drag
 * owns the value until it is released; a keyboard edit either seeks immediately or
 * lands in the number field, where typing keeps its own value while focused.
 */
function updateSeek(): void {
  const total = replay?.steps ?? 0;
  const current = runner ? runner.stepIndex : 0;
  seek.max = String(total);
  seekStep.max = String(total);
  seek.disabled = !runner || total === 0;
  seekStep.disabled = !runner || total === 0;
  seek.setAttribute('aria-valuetext', `шаг ${current} из ${total}`);
  if (!dragging) seek.value = String(current);
  if (document.activeElement !== seekStep) seekStep.value = String(current);
}

/**
 * The read-only vitals strip: seat labels resolve from the recorded lineup's
 * registered identities, hp and its ceiling from the runner's current state.
 * The HUD never writes into the session; it disappears when no recording is
 * adopted.
 */
function updateHud(): void {
  if (!runner || !replay) {
    hud.hidden = true;
    return;
  }
  hud.hidden = false;
  const fight = runner.fight;
  for (const slot of ['p1', 'p2'] as const) {
    const character = replay.config.match[slot];
    const seat = seats[slot];
    const fighter = slot === 'p1' ? fight.player : fight.worker;
    seat.root.dataset.fighter = character;
    seat.root.dataset.hp = String(fighter.hp);
    seat.root.dataset.maxHp = String(fighter.maxHp);
    seat.name.textContent = fighterName(character);
    seat.hp.textContent = `${fighter.hp} / ${fighter.maxHp}`;
    seat.bar.setAttribute('aria-label', i18n.t(`hud:aria.healthSeat.${FIGHTERS.descriptor(character).name.key}`, { seat: slot.toUpperCase() }));
    seat.bar.setAttribute('aria-valuemax', String(fighter.maxHp));
    seat.bar.setAttribute('aria-valuenow', String(fighter.hp));
    seat.bar.style.width = `${fighter.maxHp > 0 ? Math.max(0, Math.min(1, fighter.hp / fighter.maxHp)) * 100 : 0}%`;
  }
}

function draw(): void {
  updateHud();
  updateSeek();
  canvas.dataset.arena = replay ? replayArenaId(replay) : loadedArenaId ?? requestedArenaId ?? '';
  if (!runner) {
    canvas.dataset.ready = String(!!renderer);
    canvas.dataset.step = '0';
    canvas.dataset.total = String(replay?.steps ?? 0);
    canvas.dataset.phase = '';
    canvas.dataset.playing = 'false';
    canvas.dataset.done = 'false';
    progress.textContent = '0 / 0';
    return;
  }
  renderer?.draw(runner.session.view(), false);
  const fight = runner.fight;
  canvas.dataset.ready = String(!!renderer);
  canvas.dataset.step = String(runner.stepIndex);
  canvas.dataset.total = String(runner.totalSteps);
  canvas.dataset.phase = fight.phase;
  canvas.dataset.playing = String(playing);
  canvas.dataset.done = String(runner.done);
  canvas.dataset.time = fight.time.toFixed(3);
  canvas.dataset.playerX = fight.player.x.toFixed(1);
  canvas.dataset.playerY = fight.player.y.toFixed(1);
  canvas.dataset.workerX = fight.worker.x.toFixed(1);
  canvas.dataset.workerY = fight.worker.y.toFixed(1);
  progress.textContent = `шаг ${runner.stepIndex} / ${runner.totalSteps} · ${fight.time.toFixed(2)} с`;
}

/** Play and restart follow the arena art; the check button follows the accepted recording. */
function syncControls(): void {
  checkButton.disabled = !replay;
  playButton.disabled = !assets || !replay || replay.steps === 0;
  restartButton.disabled = !assets || !replay;
}

/** Takes the ready runner instead of building one, so a refused file never reaches it. */
function swapRunner(next: FightReplayRunner | null, play: boolean): void {
  disposeRunner(runner);
  runner = next;
  renderer?.clear();
  stop();
  playing = play && !!runner;
  if (playing) {
    playButton.textContent = 'ПАУЗА';
    playButton.setAttribute('aria-pressed', 'true');
  }
  dirty = true;
  draw();
}

function resetRunner(play: boolean): void {
  swapRunner(replay ? new FightReplayRunner(replay) : null, play);
}

/**
 * Rebuilds the requested position from the recording itself: a fresh runner replays
 * the file up to the selected step, and the renderer consumes the same per-step effect
 * stream as sequential playback, so positions, vitals and art agree with it. Each
 * release is stamped with the runner step that produced it; the seek then shows that
 * flash from the shared age at the target, so an expired release never redraws.
 * Playback then continues from the selected step instead of restarting.
 */
function seekTo(target: number): void {
  if (!mounted || !replay) return;
  const requested = Number.isFinite(target) ? Math.trunc(target) : 0;
  const step = Math.max(0, Math.min(replay.steps, requested));
  stop();
  const rebuilt = new FightReplayRunner(replay);
  disposeRunner(runner);
  runner = rebuilt;
  renderer?.clear();
  rebuilt.runTo(step, () => {
    renderer?.events(rebuilt.fight.events, rebuilt.fight, rebuilt.stepIndex);
    renderer?.update(REPLAY_STEP);
  });
  renderer?.syncReplayFlashes(rebuilt.stepIndex, 'seek');
  seek.value = String(rebuilt.stepIndex);
  seekStep.value = String(rebuilt.stepIndex);
  dirty = true;
  draw();
}

function renderCheck(result: ReplayCheck): void {
  details.replaceChildren(...result.mismatches.map(message => {
    const item = document.createElement('li');
    item.textContent = message;
    return item;
  }));
  const build = result.localBuild ? 'local · SHA неизвестен' : result.build;
  summary.textContent = `Сборка ${build} · шагов ${result.steps} · событий ${result.contacts} · команд ${result.commands} · финал ${result.final.phase}`;
  if (result.ok) setStatus('match', 'СОВПАЛО: команды, события и конечное состояние повторены.');
  else setStatus('mismatch', `РАСХОЖДЕНИЯ: ${result.mismatchCount}.`);
}

function runCheck(): void {
  if (!replay) return;
  try {
    renderCheck(checkFightReplay(replay, { build: BUILD_ID }));
  } catch (error) {
    details.replaceChildren();
    summary.textContent = '';
    setStatus('error', error instanceof Error ? error.message : 'Проверка не запустилась.');
  }
}

function reportImportError(error: unknown): void {
  setStatus('error', error instanceof Error ? error.message : 'Файл боя не подходит.');
}

/**
 * A replacement file is validated and its runner built before anything current is
 * touched. The selection generation is checked again before that result is published:
 * a stale success or failure leaves the accepted recording, its position and the
 * controls alone, and a prepared runner that lost the race is disposed once.
 */
function publishImport(generation: number, text: string): void {
  if (!isCurrent(generation)) return;
  let parsed: FightReplay;
  try {
    parsed = parseFightReplay(text, { build: BUILD_ID });
  } catch (error) {
    if (isCurrent(generation)) reportImportError(error);
    return;
  }
  let arenaId: ArenaId;
  try {
    // Presentation boundary: a replay resolves its arena through the shared catalog.
    arenaId = ARENAS.resolve(replayArenaId(parsed)).id;
  } catch (error) {
    if (isCurrent(generation)) reportImportError(error);
    return;
  }
  let next: FightReplayRunner;
  try {
    next = new FightReplayRunner(parsed);
  } catch (error) {
    if (isCurrent(generation)) reportImportError(error);
    return;
  }
  if (!isCurrent(generation)) {
    disposeRunner(next);
    return;
  }
  // Art of another location must not paint the newly accepted recording while
  // its own plate is loading; the accepted runner and validation stay live.
  if (loadedArenaId !== arenaId) {
    assets = null;
    renderer = null;
    loadedArenaId = null;
    clearCanvas();
  }
  replay = parsed;
  swapRunner(next, false);
  ensureArenaArt(arenaId);
  syncControls();
  summary.textContent = `Сборка ${parsed.build === 'local' ? 'local · SHA неизвестен' : parsed.build} · ${parsed.truncated ? 'запись ограничена по длительности · ' : ''}финал ${parsed.final.phase}`;
  runCheck();
  dirty = true;
}

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file || !mounted) return;
  const generation = ++epoch;
  setStatus('loading', FILE_STATUS);
  void file.text().then(
    text => publishImport(generation, text),
    () => { if (isCurrent(generation)) setStatus('error', 'Не удалось прочитать файл.'); },
  );
});
// The HTML ships the picker disabled so a file cannot be chosen before this handler
// exists; the arena art does not gate validation, so it is released here, not in load().
fileInput.disabled = false;

checkButton.addEventListener('click', runCheck);
playButton.addEventListener('click', () => {
  if (!mounted || !runner || !assets) return;
  if (runner.done) { resetRunner(true); return; }
  playing = !playing;
  accumulator = 0;
  last = 0;
  playButton.textContent = playing ? 'ПАУЗА' : 'ИГРАТЬ';
  playButton.setAttribute('aria-pressed', String(playing));
  dirty = true;
  draw();
});
restartButton.addEventListener('click', () => { if (mounted) { resetRunner(false); draw(); } });
seek.addEventListener('pointerdown', () => { dragging = true; });
seek.addEventListener('pointerup', () => { dragging = false; });
seek.addEventListener('pointercancel', () => { dragging = false; });
seek.addEventListener('change', () => { dragging = false; seekTo(seek.valueAsNumber); });
seekStep.addEventListener('change', () => { seekTo(seekStep.valueAsNumber); });
window.addEventListener('blur', () => { if (playing) { stop(); dirty = true; draw(); } });

function frame(now: number): void {
  raf = requestAnimationFrame(frame);
  if (playing && runner) {
    if (!last) last = now;
    accumulator += Math.min(.1, Math.max(0, (now - last) / 1000));
    last = now;
    let steps = 0;
    while (accumulator >= REPLAY_STEP && steps < 8 && !runner.done) {
      runner.step(); accumulator -= REPLAY_STEP; steps++;
      renderer?.events(runner.fight.events, runner.fight, runner.stepIndex);
      renderer?.update(REPLAY_STEP);
    }
    if (steps > 0) renderer?.syncReplayFlashes(runner.stepIndex, 'playback');
    dirty = true;
    if (runner.done) {
      stop();
      setStatus('done', `Запись проиграна до шага ${runner.stepIndex}.`);
    }
  }
  if (dirty) { draw(); dirty = false; }
}

function clearCanvas(): void {
  canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
}

function attachRenderer(loaded: Assets): void {
  assets = loaded;
  renderer = new FightRenderer(canvas, loaded, matchMedia('(prefers-reduced-motion: reduce)').matches, () => {
    if (!runner) throw new Error('Нет записи боя.');
    return runner.session.moves;
  });
  renderer.clear();
}

/** Requests the requested recording arena once; a matching in-flight or loaded plate is reused. */
function ensureArenaArt(arenaId: ArenaId): void {
  if (loadedArenaId === arenaId && renderer) return;
  if (requestedArenaId === arenaId && artAbort) return;
  void loadArena(arenaId);
}

/**
 * The arena line owns every art outcome for the requested arena. The file line
 * keeps the latest import or validation result, so a late manifest failure
 * cannot hide it; Play and restart stay tied to the matching renderer through
 * syncControls. A newer request aborts the pending one and a stale answer never
 * attaches or repaints.
 */
async function loadArena(arenaId: ArenaId): Promise<void> {
  const token = ++artToken;
  artAbort?.abort();
  const controller = new AbortController();
  artAbort = controller;
  requestedArenaId = arenaId;
  if (loadedArenaId !== arenaId) {
    assets = null;
    renderer = null;
    loadedArenaId = null;
    clearCanvas();
  }
  setArenaStatus('loading', ARENA_LOADING);
  syncControls();
  dirty = true;
  draw();
  try {
    const loaded = await loadAssets({ signal: controller.signal, arena: arenaId });
    if (token !== artToken || !mounted) return;
    loadedArenaId = arenaId;
    attachRenderer(loaded);
    setArenaStatus('ready', ARENA_READY);
    syncControls();
    dirty = true;
    draw();
  } catch (error) {
    if (token !== artToken || !mounted || controller.signal.aborted) return;
    const message = error instanceof Error ? error.message : 'Не удалось подготовить рисунки.';
    setArenaStatus('error', `${message} Арена не готова, поэтому проигрывание недоступно; проверка файла работает.`);
    syncControls();
    dirty = true;
    draw();
  } finally {
    if (artAbort === controller) artAbort = undefined;
  }
}

/** Drops the mounted session so a late read cannot publish into a document that has navigated away. */
function retireSession(): void {
  if (!mounted) return;
  mounted = false;
  epoch += 1;
  resumeStep = runner?.stepIndex ?? 0;
  stop();
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  const current = runner;
  runner = null;
  disposeRunner(current);
}

/** Restores playback after a back-forward cache return without reviving a read that started before the leave. */
function resumeSession(): void {
  if (mounted) return;
  mounted = true;
  if (!raf) raf = requestAnimationFrame(frame);
  if (replay) seekTo(resumeStep);
  if (status.dataset.state === 'loading' && status.textContent === FILE_STATUS) {
    if (replay) runCheck();
    else setStatus('idle', IDLE_STATUS);
  }
  syncControls();
  dirty = true;
  draw();
}

draw();
void loadArena(DEFAULT_ARENA_ID);
raf = requestAnimationFrame(frame);
window.addEventListener('pagehide', () => { retireSession(); });
window.addEventListener('pageshow', event => { if (event.persisted) resumeSession(); });
