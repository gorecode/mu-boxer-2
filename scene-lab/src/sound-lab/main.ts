import './style.css';
import { SoundLabAudio } from './engine.ts';
import { presetById, presets } from './synth.ts';
import { allScenarios, catalog, describeEvent, type Scenario } from './scenarios.ts';

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing sound lab element: ${id}`);
  return result as T;
}

const root = element('lab');
const transport = element('transport');
const stateBadge = element<HTMLParagraphElement>('transport-state');
const status = element<HTMLParagraphElement>('status');
const nowPlaying = element<HTMLParagraphElement>('now-playing');
const contextPreset = element<HTMLSpanElement>('context-preset');
const contextSource = element<HTMLSpanElement>('context-source');
const schedule = element<HTMLOListElement>('schedule');
const presetNote = element<HTMLParagraphElement>('preset-note');
const volume = element<HTMLInputElement>('volume');
const volumeValue = element<HTMLOutputElement>('volume-value');
const mute = element<HTMLButtonElement>('mute');
const stopButton = element<HTMLButtonElement>('stop');
const audio = new SoundLabAudio();
let preset = presets[0];

interface Source { kind: 'scenario' | 'event'; title: string }
let source: Source | null = null;
let sourceStopped = false;

function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

function setStatus(text: string, isError = false): void {
  setText(status, text);
  status.classList.toggle('error', isError);
}

function sourceText(): string {
  if (!source) return 'Источник не выбран';
  const kind = source.kind === 'scenario' ? 'Сценарий' : 'Событие';
  return `${kind}: «${source.title}»${sourceStopped ? ' · остановлен' : ''}`;
}

const stateLabels = {
  idle: 'ТИШИНА',
  playing: 'ИГРАЕТ',
  muted: 'ПРИГЛУШЕНО',
  failed: 'ЗВУК НЕДОСТУПЕН',
} as const;

function syncTransport(): void {
  const audioState = audio.state;
  const playing = audio.currentLabel();
  const kind = audioState === 'failed' ? 'failed'
    : playing ? audio.isMuted ? 'muted' : 'playing'
    : 'idle';
  stateBadge.dataset.kind = kind;
  setText(stateBadge, stateLabels[kind]);
  setText(nowPlaying, playing ?? '—');
  nowPlaying.dataset.empty = String(playing === null);
  mute.setAttribute('aria-pressed', String(audio.isMuted));
  setText(contextPreset, `Вариант: ${preset.title}`);
  setText(contextSource, sourceText());
  root.dataset.audioState = audioState;
  root.dataset.audioMuted = String(audio.isMuted);
  root.dataset.voices = String(audio.activeVoices);
}

function syncVolume(): void {
  volume.value = String(audio.volumeLevel);
  const percent = Math.round(audio.volumeLevel * 100);
  setText(volumeValue, `${percent}%`);
  volume.setAttribute('aria-valuetext', `${percent}%`);
}

function keepTransportOffset(): void {
  document.documentElement.style.setProperty('--transport-offset', `${Math.ceil(transport.getBoundingClientRect().height)}px`);
}

const idleHint = 'Звук включается только нажатием кнопки прослушивания — при загрузке страницы тишина.';

async function ensureAudio(): Promise<boolean> {
  if (audio.state === 'running') return true;
  setStatus('Включаю звук…');
  const unlocked = await audio.unlock();
  if (!unlocked) { setStatus('ЗВУК НЕДОСТУПЕН — БРАУЗЕР ОТКЛОНИЛ АУДИО. ПОПРОБУЙТЕ ЕЩЁ РАЗ.', true); syncTransport(); return false; }
  setStatus('Аудио активно. Смена варианта или «Стоп» прекращает звучание и запланированные события.');
  syncTransport();
  return true;
}

function renderSchedule(scenario: Scenario): void {
  schedule.replaceChildren(...scenario.steps.map(item => {
    const li = document.createElement('li');
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = `${item.at.toFixed(2).replace('.', ',')} с`;
    li.append(time, item.label);
    return li;
  }));
  schedule.hidden = false;
}

for (const item of presets) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'radio';
  input.name = 'preset';
  input.value = item.id;
  if (item === preset) input.checked = true;
  input.addEventListener('change', () => {
    preset = presetById(input.value);
    presetNote.textContent = item.note;
    audio.stop();
    sourceStopped = true;
    setStatus(`Вариант «${item.title}». Воспроизведение остановлено — включите событие или сценарий снова.`);
    syncTransport();
  });
  const b = document.createElement('b');
  b.textContent = item.title;
  label.append(input, b);
  element('preset-picker').append(label);
}
presetNote.textContent = preset.note;

for (const item of catalog) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.event = item.id;
  const title = document.createElement('span');
  title.textContent = item.title;
  const hint = document.createElement('small');
  hint.textContent = item.hint;
  button.append(title, hint);
  button.addEventListener('click', () => {
    void (async () => {
      if (!await ensureAudio()) return;
      const label = describeEvent(item.event);
      if (!audio.playEvent(item.event, preset, label)) { setStatus('Звук недоступен — попробуйте ещё раз.', true); return; }
      source = { kind: 'event', title: label };
      sourceStopped = false;
      setStatus(`Аудио активно. Событие «${label}».`);
      syncTransport();
    })();
  });
  element('event-grid').append(button);
}

for (const scenario of allScenarios) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.scenario = scenario.id;
  const title = document.createElement('span');
  title.textContent = scenario.title;
  const note = document.createElement('small');
  note.textContent = scenario.note;
  button.append(title, note);
  button.addEventListener('click', () => {
    void (async () => {
      if (!await ensureAudio()) return;
      renderSchedule(scenario);
      if (!audio.playScenario(scenario.steps, preset)) { setStatus('Звук недоступен — попробуйте ещё раз.', true); return; }
      source = { kind: 'scenario', title: scenario.title };
      sourceStopped = false;
      setStatus(`Сценарий «${scenario.title}» — расписание ниже.`);
      syncTransport();
    })();
  });
  element('scenario-list').append(button);
}

volume.addEventListener('input', () => {
  audio.setVolume(Number(volume.value));
  syncVolume();
});
mute.addEventListener('click', () => {
  audio.setMuted(!audio.isMuted);
  setStatus(audio.isMuted ? 'Звук приглушён — источник продолжают планировать, но слышно тишину.' : 'Звук восстановлен.');
  syncTransport();
});
stopButton.addEventListener('click', () => {
  audio.stop();
  sourceStopped = true;
  setStatus('Остановлено: ни звучащих, ни запланированных событий.');
  syncTransport();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  audio.stop();
  sourceStopped = true;
  setStatus('Вкладка скрыта — звук остановлен.');
  syncTransport();
});
window.addEventListener('blur', () => {
  if (audio.activeVoices === 0) return;
  audio.stop();
  sourceStopped = true;
  setStatus('Окно не в фокусе — звук остановлен.');
  syncTransport();
});
window.addEventListener('pagehide', () => audio.dispose());

new ResizeObserver(keepTransportOffset).observe(transport);
keepTransportOffset();
syncVolume();
syncTransport();
setStatus(idleHint);

function frame(): void {
  syncTransport();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
