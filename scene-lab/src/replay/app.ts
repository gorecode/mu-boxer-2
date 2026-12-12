import { FIGHTERS } from '../fight/fighters.ts';
import { fighterName } from '../fight/presentation.ts';
import { checkFightReplay, FightReplayRunner, LOCAL_BUILD, parseFightReplay, REPLAY_STEP, type FightReplay, type ReplayCheck } from '../fight/replay.ts';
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

let replay: FightReplay | null = null;
let runner: FightReplayRunner | null = null;
let assets: Assets | null = null;
let renderer: FightRenderer | null = null;
let playing = false;
let accumulator = 0;
let last = 0;
let raf = 0;
let dirty = true;
let dragging = false;

function setStatus(state: string, text: string): void {
  status.dataset.state = state;
  status.textContent = text;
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

/** Takes the ready runner instead of building one, so a refused file never reaches it. */
function swapRunner(next: FightReplayRunner | null, play: boolean): void {
  runner?.session.dispose();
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
 * stream as sequential playback, so positions, vitals and art agree with it. A flash
 * the rebuild hid ages by the rebuilt time, so an expired release never redraws at
 * the target. Playback then continues from the selected step instead of restarting.
 */
function seekTo(target: number): void {
  if (!replay) return;
  const requested = Number.isFinite(target) ? Math.trunc(target) : 0;
  const step = Math.max(0, Math.min(replay.steps, requested));
  stop();
  const rebuilt = new FightReplayRunner(replay);
  runner?.session.dispose();
  runner = rebuilt;
  renderer?.clear();
  rebuilt.runTo(step, () => {
    renderer?.events(rebuilt.fight.events, rebuilt.fight);
    renderer?.update(REPLAY_STEP);
  });
  renderer?.ageUnshownFlashes();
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

/**
 * A replacement file is validated and its runner built before anything current is
 * touched: a refused import reports its reason while the accepted recording, its
 * playback position and the controls stay as they were.
 */
function adoptFile(text: string): void {
  let parsed: FightReplay;
  try {
    parsed = parseFightReplay(text, { build: BUILD_ID });
  } catch (error) {
    setStatus('error', error instanceof Error ? error.message : 'Файл боя не подходит.');
    return;
  }
  let next: FightReplayRunner;
  try {
    next = new FightReplayRunner(parsed);
  } catch (error) {
    setStatus('error', error instanceof Error ? error.message : 'Файл боя не подходит.');
    return;
  }
  replay = parsed;
  swapRunner(next, false);
  checkButton.disabled = false;
  playButton.disabled = !assets || parsed.steps === 0;
  restartButton.disabled = !assets;
  summary.textContent = `Сборка ${parsed.build === 'local' ? 'local · SHA неизвестен' : parsed.build} · ${parsed.truncated ? 'запись ограничена по длительности · ' : ''}финал ${parsed.final.phase}`;
  runCheck();
  dirty = true;
}

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  setStatus('loading', 'Читаем файл боя.');
  void file.text().then(adoptFile, () => setStatus('error', 'Не удалось прочитать файл.'));
});
// The HTML ships the picker disabled so a file cannot be chosen before this handler
// exists; the arena art does not gate validation, so it is released here, not in load().
fileInput.disabled = false;

checkButton.addEventListener('click', runCheck);
playButton.addEventListener('click', () => {
  if (!runner || !assets) return;
  if (runner.done) { resetRunner(true); return; }
  playing = !playing;
  accumulator = 0;
  last = 0;
  playButton.textContent = playing ? 'ПАУЗА' : 'ИГРАТЬ';
  playButton.setAttribute('aria-pressed', String(playing));
  dirty = true;
  draw();
});
restartButton.addEventListener('click', () => { resetRunner(false); draw(); });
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
      renderer?.events(runner.fight.events, runner.fight);
      renderer?.update(REPLAY_STEP);
    }
    dirty = true;
    if (runner.done) {
      stop();
      setStatus('done', `Запись проиграна до шага ${runner.stepIndex}.`);
    }
  }
  if (dirty) { draw(); dirty = false; }
}

async function load(): Promise<void> {
  setStatus('loading', 'Готовим двор и бойцов.');
  try {
    assets = await loadAssets();
    if (!assets) return;
    renderer = new FightRenderer(canvas, assets, matchMedia('(prefers-reduced-motion: reduce)').matches, () => {
      if (!runner) throw new Error('Нет записи боя.');
      return runner.session.moves;
    });
    renderer.clear();
    if (replay) {
      runCheck();
      playButton.disabled = replay.steps === 0;
      restartButton.disabled = false;
    } else if (status.dataset.state === 'loading') {
      // A file error shown while the art was loading stays visible.
      setStatus('idle', 'Выберите файл боя.');
    }
    dirty = true;
  } catch (error) {
    setStatus('error', `${error instanceof Error ? error.message : 'Не удалось подготовить рисунки.'} Проверка файла без проигрывания доступна.`);
  }
}

draw();
void load();
raf = requestAnimationFrame(frame);
window.addEventListener('pagehide', () => { if (raf) cancelAnimationFrame(raf); raf = 0; runner?.session.dispose(); });
