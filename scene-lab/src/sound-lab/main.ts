import './style.css';
import { SoundLabAudio } from './engine.ts';
import { presetById } from './synth.ts';
import { allScenarios, catalog, describeEvent, type Scenario } from './scenarios.ts';
import { presets } from './synth.ts';

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing sound lab element: ${id}`);
  return result as T;
}

const root = element('lab');
const status = element<HTMLParagraphElement>('status');
const nowPlaying = element<HTMLParagraphElement>('now-playing');
const schedule = element<HTMLOListElement>('schedule');
const presetNote = element<HTMLParagraphElement>('preset-note');
const volume = element<HTMLInputElement>('volume');
const mute = element<HTMLButtonElement>('mute');
const stopButton = element<HTMLButtonElement>('stop');
const audio = new SoundLabAudio();
let preset = presets[0];

function setStatus(text: string, isError = false): void {
  status.textContent = text;
  status.classList.toggle('error', isError);
}
const idleHint = 'Звук включается только нажатием кнопки прослушивания — при загрузке страницы тишина.';

async function ensureAudio(): Promise<boolean> {
  if (audio.state === 'running') return true;
  setStatus('Включаю звук…');
  const unlocked = await audio.unlock();
  if (!unlocked) { setStatus('ЗВУК НЕДОСТУПЕН — БРАУЗЕР ОТКЛОНИЛ АУДИО. ПОПРОБУЙТЕ ЕЩЁ РАЗ.', true); syncState(); return false; }
  setStatus('Аудио активно. Смена варианта или «Стоп» прекращает звучание и запланированные события.');
  syncState();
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
    setStatus(`Вариант «${item.title}». Воспроизведение остановлено — включите событие или сценарий снова.`);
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
      if (!audio.playEvent(item.event, preset, label)) setStatus('Звук недоступен — попробуйте ещё раз.', true);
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
      if (!audio.playScenario(scenario.steps, preset)) setStatus('Звук недоступен — попробуйте ещё раз.', true);
      else setStatus(`Сценарий «${scenario.title}» — расписание ниже.`);
    })();
  });
  element('scenario-list').append(button);
}

function syncState(): void {
  root.dataset.audioState = audio.state;
  root.dataset.voices = String(audio.activeVoices);
}

volume.addEventListener('input', () => audio.setVolume(Number(volume.value)));
mute.addEventListener('click', () => {
  const pressed = mute.getAttribute('aria-pressed') === 'true';
  mute.setAttribute('aria-pressed', String(!pressed));
  audio.setMuted(!pressed);
  setStatus(!pressed ? 'Звук приглушён — источник продолжают планировать, но слышно тишину.' : 'Звук восстановлен.');
});
stopButton.addEventListener('click', () => {
  audio.stop();
  setStatus('Остановлено: ни звучащих, ни запланированных событий.');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { audio.stop(); setStatus('Вкладка скрыта — звук остановлен.'); }
});
window.addEventListener('pagehide', () => audio.dispose());

function frame(): void {
  const label = audio.currentLabel();
  nowPlaying.textContent = label ?? '—';
  nowPlaying.dataset.empty = String(label === null);
  syncState();
  requestAnimationFrame(frame);
}
setStatus(idleHint);
requestAnimationFrame(frame);
