import '../lab-shell/lab-shell.css';
import './style.css';
import { ARENA } from './world.ts';
import { lightPresets, type LightPreset, type LightSettings, type PointLight, type DirectionalLight } from './lights.ts';
import { createLightingLab, type LightingLab } from './lab.ts';
import { durationTicks, STEP } from '../lab-common/scenario-script.ts';
import { initLabPanel, labPanelEscapeLayers } from '../lab-common/lab-panel.ts';
import { installEscapeReturnPanel } from '../return-panel.ts';
import { FIGHTERS } from '../fight/fighters.ts';
import { fighterName } from '../fight/presentation.ts';
import { scenarios } from './scenarios.ts';

initLabPanel();
installEscapeReturnPanel({
  actions: [{ label: 'В МЕНЮ ↗', href: './index.html' }, { label: 'К БОЮ ↗', href: './fight.html' }],
  layers: labPanelEscapeLayers(),
});
const must = <T extends Element>(selector: string): T => {
  const node = document.querySelector<T>(selector);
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
const boxes = must<HTMLInputElement>('#boxes');
const showLight = must<HTMLInputElement>('#show-light');
const status = must<HTMLElement>('#status');
const baselineMeta = must<HTMLElement>('#baseline-meta');
const litMeta = must<HTMLElement>('#lit-meta');
const litSubtitle = must<HTMLElement>('#lit-subtitle');
const marker = must<HTMLElement>('#light-marker');
const measureButton = must<HTMLButtonElement>('#measure');
const measureOut = must<HTMLOutputElement>('#measure-out');
const controller = new AbortController();
const signal = controller.signal;
const presetLabels: Record<LightPreset, string> = { off: 'выключен', moderate: 'умеренный', strong: 'усиленный' };

for (const s of scenarios) {
  const option = document.createElement('option');
  option.value = s.id; option.textContent = s.label;
  scenarioSelect.append(option);
}
for (const select of [lineupP1, lineupP2]) {
  for (const id of FIGHTERS.ids) {
    const option = document.createElement('option');
    option.value = id; option.textContent = fighterName(id);
    select.append(option);
  }
}

const range = (id: string): { input: HTMLInputElement; label: HTMLOutputElement } => ({ input: must<HTMLInputElement>(`#${id}`), label: must<HTMLOutputElement>(`#${id}-label`) });
const pointRanges = {
  x: range('point-x'), height: range('point-height'), depth: range('point-depth'), intensity: range('point-intensity'), radius: range('point-radius'), warmth: range('point-warmth'),
};
const dirRanges = { azimuth: range('dir-azimuth'), elevation: range('dir-elevation'), intensity: range('dir-intensity') };
const valueRanges = { normalStrength: range('normal-strength'), ambient: range('ambient'), maxLight: range('max-light') };
const moving = must<HTMLInputElement>('#moving');
const contact = must<HTMLInputElement>('#contact');
const fixed = (n: number, digits = 0): string => n.toFixed(digits);

function syncControls(settings: LightSettings): void {
  const p = settings.point, d = settings.directional;
  const set = (r: { input: HTMLInputElement; label: HTMLOutputElement }, value: number, text: string): void => { r.input.value = String(value); r.label.textContent = text; };
  set(pointRanges.x, p.x, `${fixed(p.x)} px`);
  set(pointRanges.height, p.height, `${fixed(p.height)} px`);
  set(pointRanges.depth, Math.round(p.depth * 100), `${fixed(p.depth * 100)} %`);
  set(pointRanges.intensity, Math.round(p.intensity * 100), fixed(p.intensity, 2));
  set(pointRanges.radius, p.radius, `${fixed(p.radius)} px`);
  set(pointRanges.warmth, Math.round(p.warmth * 100), p.warmth >= .5 ? 'тёплый' : 'холодный');
  set(dirRanges.azimuth, d.azimuth, `${fixed(d.azimuth)}°`);
  set(dirRanges.elevation, d.elevation, `${fixed(d.elevation)}°`);
  set(dirRanges.intensity, Math.round(d.intensity * 100), fixed(d.intensity, 2));
  set(valueRanges.normalStrength, Math.round(settings.normalStrength * 100), fixed(settings.normalStrength, 2));
  set(valueRanges.ambient, Math.round(settings.ambient * 100), `${fixed(settings.ambient * 100)} %`);
  set(valueRanges.maxLight, Math.round(settings.maxLight * 100), `${fixed(settings.maxLight * 100)} %`);
  moving.checked = settings.moving; contact.checked = settings.contact;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-preset]')) button.setAttribute('aria-pressed', String(button.dataset.preset === settings.preset));
  litSubtitle.textContent = settings.preset === 'custom' ? 'WebGL2 · ручная настройка' : `WebGL2 · ${presetLabels[settings.preset]}`;
}

const lab: LightingLab = createLightingLab({
  onFrame(view) {
    const total = view.scenario.duration, shown = Math.min(1, view.tick / durationTicks(view.scenario));
    if (document.activeElement !== seek) seek.value = String(Math.round(shown * 1000));
    seekLabel.textContent = `${view.time.toFixed(2)} / ${total.toFixed(2)} с`;
    playButton.textContent = view.paused ? 'ПРОДОЛЖИТЬ' : 'ПАУЗА';
    playButton.setAttribute('aria-pressed', String(view.paused));
    // The HUD names the seated fighters, so a registry change relabels both panes (#515).
    for (const node of document.querySelectorAll<HTMLElement>('[data-player-name]')) node.textContent = fighterName(view.lineup.p1);
    for (const node of document.querySelectorAll<HTMLElement>('[data-worker-name]')) node.textContent = fighterName(view.lineup.p2);
    for (const node of document.querySelectorAll<HTMLElement>('[data-player-health]')) node.style.width = `${view.playerHp / view.playerMaxHp * 100}%`;
    for (const node of document.querySelectorAll<HTMLElement>('[data-worker-health]')) node.style.width = `${view.workerHp / view.workerMaxHp * 100}%`;
    for (const node of document.querySelectorAll<HTMLElement>('[data-clock]')) node.textContent = String(Math.ceil(view.remaining)).padStart(2, '0');
    marker.hidden = !view.marker;
    if (view.marker) { marker.style.left = `${view.marker.x / ARENA.width * 100}%`; marker.style.top = `${view.marker.y / ARENA.height * 100}%`; }
    const gl = view.gl;
    const glText = gl?.status === 'ok' ? `WebGL2 · ${gl.renderer}` : gl?.message ?? 'готовится…';
    status.textContent = `${view.scenario.label} · ${view.time.toFixed(2)} / ${total.toFixed(2)} с · ${view.paused ? 'пауза' : 'идёт'} · ${glText}`;
    baselineMeta.textContent = `Canvas 2D · кадр ${view.tick} · ${view.phase}`;
    litMeta.textContent = gl?.status === 'ok' ? `шейдер · свет ${presetLabels[view.settings.preset as LightPreset] ?? 'ручной'} · текстур ${gl.textures}` : gl?.message ?? 'готовится…';
    if (view.settings.preset !== lastPreset) { lastPreset = view.settings.preset; syncControls(view.settings); }
  },
  onReady() {
    scenarioSelect.value = lab.stats().scenario;
    retryButton.hidden = true;
    syncControls(lab.light());
  },
  onError(message) {
    status.textContent = `${message} Нажмите «Повторить загрузку».`;
    retryButton.hidden = false;
  },
});
let lastPreset = lab.light().preset;
lineupP1.value = lab.lineup().p1; lineupP2.value = lab.lineup().p2;
scenarioSelect.value = lab.stats().scenario;

function patchPoint(key: keyof PointLight, value: number): void {
  lab.setLight({ point: { ...lab.light().point, [key]: value } });
}
function patchDirectional(key: keyof DirectionalLight, value: number): void {
  lab.setLight({ directional: { ...lab.light().directional, [key]: value } });
}
const onInput = (input: HTMLInputElement, handler: (value: number) => void): void => {
  input.addEventListener('input', () => handler(Number(input.value)), { signal });
};
onInput(pointRanges.x.input, v => patchPoint('x', v));
onInput(pointRanges.height.input, v => patchPoint('height', v));
onInput(pointRanges.depth.input, v => patchPoint('depth', v / 100));
onInput(pointRanges.intensity.input, v => patchPoint('intensity', v / 100));
onInput(pointRanges.radius.input, v => patchPoint('radius', v));
onInput(pointRanges.warmth.input, v => patchPoint('warmth', v / 100));
onInput(dirRanges.azimuth.input, v => patchDirectional('azimuth', v));
onInput(dirRanges.elevation.input, v => patchDirectional('elevation', v));
onInput(dirRanges.intensity.input, v => patchDirectional('intensity', v / 100));
onInput(valueRanges.normalStrength.input, v => lab.setLight({ normalStrength: v / 100 }));
onInput(valueRanges.ambient.input, v => lab.setLight({ ambient: v / 100 }));
onInput(valueRanges.maxLight.input, v => lab.setLight({ maxLight: v / 100 }));
moving.addEventListener('change', () => lab.setLight({ moving: moving.checked }), { signal });
contact.addEventListener('change', () => lab.setLight({ contact: contact.checked }), { signal });
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-preset]')) {
  button.addEventListener('click', () => lab.setLight({ ...lightPresets[button.dataset.preset as LightPreset] }), { signal });
}
scenarioSelect.addEventListener('change', () => {
  // Activation resolves inside the lab: an incompatible request lands on the neutral preview (#515).
  lab.scenario(scenarioSelect.value);
  scenarioSelect.value = lab.stats().scenario;
  syncLineupNote();
}, { signal });
/** The note explains a neutral fallback; hidden while the authored scenario runs (#515). */
function syncLineupNote(): void {
  const condition = lab.missingCondition();
  lineupNote.hidden = condition === null;
  lineupNote.textContent = condition ?? '';
}
lineupP1.addEventListener('change', () => {
  lab.setLineup({ p1: lineupP1.value, p2: lineupP2.value });
  scenarioSelect.value = lab.stats().scenario;
  syncLineupNote();
}, { signal });
lineupP2.addEventListener('change', () => {
  lab.setLineup({ p1: lineupP1.value, p2: lineupP2.value });
  scenarioSelect.value = lab.stats().scenario;
  syncLineupNote();
}, { signal });
playButton.addEventListener('click', () => { if (lab.stats().paused) lab.resume(); else lab.pause(); }, { signal });
restartButton.addEventListener('click', () => lab.restart(), { signal });
seek.addEventListener('input', () => lab.seek(Number(seek.value) / 1000 * durationTicks(scenarios.find(s => s.id === scenarioSelect.value)!) * STEP), { signal });
boxes.addEventListener('change', () => lab.setBoxes(boxes.checked), { signal });
showLight.addEventListener('change', () => lab.setDebug(showLight.checked ? 'light' : 'color'), { signal });
retryButton.addEventListener('click', () => { retryButton.hidden = true; void lab.load(); }, { signal });
measureButton.addEventListener('click', async () => {
  measureButton.disabled = true;
  measureOut.textContent = 'Замер идёт…';
  try {
    const r = await lab.measure(3, 20);
    const ms = (s: { p50: number; p95: number; max: number }): string => `p50 ${s.p50.toFixed(2)} · p95 ${s.p95.toFixed(2)} · max ${s.max.toFixed(1)} мс`;
    measureOut.textContent = `rAF за ${r.seconds.toFixed(1)} с (${r.intervals.count} интервалов): ${ms(r.intervals)}. Одна отрисовка с завершением: Canvas 2D ${r.baselineMs.p50.toFixed(2)} · WebGL ${r.glMs.p50.toFixed(2)} · WebGL + эффекты ${r.litMs.p50.toFixed(2)} мс. GPU: ${r.renderer}.`;
  } catch (error) {
    measureOut.textContent = error instanceof Error ? error.message : String(error);
  } finally { measureButton.disabled = false; }
}, { signal });
window.addEventListener('pagehide', () => controller.abort(), { signal });
