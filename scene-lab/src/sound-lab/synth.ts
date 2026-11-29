import type { Attack, FightEvent } from '../fight/model.ts';

/** Событие лаборатории: форма FightEvent без координат плюс флаг нокдауна для сценария падения. */
export type LabEvent = Omit<FightEvent, 'x' | 'y' | 'power'> & { power?: number; down?: boolean };

/** Источник звука: чем бьёт или что звучит. */
export type SoundMaterial = 'fist' | 'boot' | 'shovel' | 'shaft' | 'glove' | 'wood' | 'body' | 'bell';

/** Категория звука. `fall` — приземление нокдауннутого бойца, в игре отдельного события нет. */
export type SoundKind = 'impact' | 'whiff' | 'block' | 'break' | 'land' | 'fall' | 'ko' | 'start';

export interface EventSound { kind: SoundKind; material: SoundMaterial; heavy: boolean }

/** Атак игрока, выполняемые кулаком (всё остальное у игрока — ноги). */
const fistAttacks: Attack[] = ['jab', 'cross', 'heavy', 'low', 'upper', 'rising', 'long', 'overhand', 'backfist', 'ram', 'counter'];
/** Атаки Рабочего древком: тычок и отбой древком (остальные удары Рабочего — лопастью). */
const shaftAttacks: Attack[] = ['poke', 'shove'];

export function attackMaterial(attacker: 'player' | 'worker', attack?: Attack): SoundMaterial {
  if (attacker === 'player') return attack && !fistAttacks.includes(attack) ? 'boot' : 'fist';
  return attack && shaftAttacks.includes(attack) ? 'shaft' : 'shovel';
}

/**
 * Маршрут события боя к звуку. Для попаданий и блоков `target` — пострадавший или блокирующий,
 * поэтому атакующий противоположен: кулак Боксёра и лопата Рабочего не меняются местами.
 * Для miss/jump/land `target` — сам боец, для start/finish семантика отдельная.
 * Порог силы 17 повторяет порог текущего звука боя.
 */
export function resolveEventSound(event: LabEvent): EventSound {
  const { type, target } = event;
  if (type === 'start') return { kind: 'start', material: 'bell', heavy: false };
  if (type === 'finish') return { kind: 'ko', material: 'body', heavy: true };
  if (type === 'jump') return { kind: 'whiff', material: 'body', heavy: false };
  if (type === 'land') return event.down ? { kind: 'fall', material: 'body', heavy: true } : { kind: 'land', material: 'body', heavy: false };
  const attacker: 'player' | 'worker' = type === 'miss' ? target : target === 'player' ? 'worker' : 'player';
  const heavy = (event.power ?? 0) >= 17;
  if (type === 'miss') return { kind: 'whiff', material: attackMaterial(attacker, event.attack), heavy };
  if (type === 'block' || type === 'break') return { kind: type, material: target === 'player' ? 'glove' : 'wood', heavy };
  return { kind: 'impact', material: attackMaterial(attacker, event.attack), heavy };
}

/** Общий пик громкости голоса: одинаковый у всех вариантов, чтобы сравнение не сводилось к громкости. */
const budgets: Record<SoundKind, { light: number; heavy: number }> = {
  impact: { light: .44, heavy: .55 },
  block: { light: .12, heavy: .12 },
  break: { light: .12, heavy: .12 },
  whiff: { light: .12, heavy: .12 },
  land: { light: .12, heavy: .12 },
  fall: { light: .12, heavy: .12 },
  ko: { light: .23, heavy: .23 },
  start: { light: .23, heavy: .23 },
};

export function voiceBudget(sound: EventSound): number { return budgets[sound.kind][sound.heavy ? 'heavy' : 'light']; }

export interface NoiseLayer { type: BiquadFilterType; frequency: number; q: number; duration: number; gain: number }
export interface ToneLayer { type: OscillatorType; from: number; to?: number; ramp?: number; duration: number; gain: number; delay?: number; stop?: number }
export interface VoiceParams { noise: NoiseLayer | null; tones: ToneLayer[] }
export interface Preset { id: 'baseline' | 'dry' | 'dense'; title: string; note: string; voice(sound: EventSound): VoiceParams }

/**
 * Текущий вариант — эквивалент FightAudio из `src/fight/render.ts` до интеграции лаборатории:
 * тот же детерминированный шум с фильтром по типу события и нисходящий треугольный тон.
 * Характер приёма и материал не различаются. Значения закреплены тестом `tests/sound-lab.test.ts`.
 */
export const baselinePreset: Preset = {
  id: 'baseline',
  title: 'Текущий звук боя',
  note: 'Эквивалент FightAudio: шумовой всплеск с фильтром по типу события и нисходящий треугольный тон. Характер приёма не различается.',
  voice(sound) {
    const heavy = sound.heavy;
    const noise: NoiseLayer | null = sound.kind === 'impact' ? { type: 'lowpass', frequency: 650, q: 1, duration: .13, gain: heavy ? .32 : .21 }
      : sound.kind === 'block' ? { type: 'lowpass', frequency: 3200, q: 1, duration: .08, gain: .12 }
      : sound.kind === 'break' || sound.kind === 'land' || sound.kind === 'fall' ? { type: 'lowpass', frequency: 650, q: 1, duration: .08, gain: .12 }
      : sound.kind === 'whiff' ? { type: 'lowpass', frequency: 1100, q: 1, duration: .08, gain: .12 }
      : null;
    const tones: ToneLayer[] = sound.kind === 'impact' ? [{ type: 'triangle', from: heavy ? 95 : 155, to: 45, ramp: .2, duration: .23, gain: .23, stop: .24 }]
      : sound.kind === 'start' ? [{ type: 'triangle', from: 260, to: 45, ramp: .2, duration: .23, gain: .23, stop: .24 }]
      : sound.kind === 'ko' ? [{ type: 'triangle', from: 180, to: 45, ramp: .2, duration: .23, gain: .23, stop: .24 }]
      : [];
    return { noise, tones };
  },
};

/** Кандидат A — направление «сухой/резкий»: короткие щелчки, узкие полосовые слои, быстрый спад. */
export const dryPreset: Preset = {
  id: 'dry',
  title: 'Кандидат A · сухой/резкий',
  note: 'Короткие щелчки и узкие полосовые слои, быстрый спад. Направление звука, не одобренный пресет.',
  voice(sound) {
    const total = voiceBudget(sound), { kind, material, heavy } = sound;
    if (kind === 'whiff') {
      const frequency = material === 'shovel' || material === 'shaft' ? 1600 : material === 'body' ? 750 : 1200;
      return { noise: { type: 'bandpass', frequency, q: .9, duration: material === 'body' ? .12 : material === 'shovel' || material === 'shaft' ? .11 : .07, gain: total }, tones: [] };
    }
    if (kind === 'block') {
      if (material === 'wood') return split(total, [{ noise: { type: 'bandpass', frequency: 900, q: 2.5, duration: .055, gain: .075 } }, { tone: { type: 'triangle', from: 660, to: 540, ramp: .04, duration: .06, gain: .045 } }]);
      return { noise: { type: 'lowpass', frequency: 480, q: 1, duration: .07, gain: total }, tones: [] };
    }
    if (kind === 'break') return split(total, [{ noise: { type: 'bandpass', frequency: 1900, q: 1.5, duration: .05, gain: .075 } }, { tone: { type: 'triangle', from: 210, to: 90, ramp: .07, duration: .09, gain: .045 } }]);
    if (kind === 'land' || kind === 'fall') return { noise: { type: 'lowpass', frequency: kind === 'fall' ? 260 : 320, q: 1, duration: kind === 'fall' ? .1 : .06, gain: total }, tones: [] };
    if (kind === 'ko') return split(total, [{ noise: { type: 'lowpass', frequency: 550, q: 1, duration: .11, gain: .093 } }, { tone: { type: 'sine', from: 130, to: 42, ramp: .18, duration: .2, gain: .137 } }]);
    if (kind === 'start') return { noise: null, tones: [{ type: 'sine', from: 620, duration: .16, gain: total }] };
    const dry = material === 'fist'
      ? { click: heavy ? { type: 'bandpass' as const, frequency: 1700, q: 1, duration: .07 } : { type: 'bandpass' as const, frequency: 2400, q: 1.2, duration: .045 }, knock: heavy ? { from: 170, to: 70, ramp: .06, duration: .09 } : { from: 230, to: 95, ramp: .045, duration: .06 } }
      : material === 'boot'
        ? { click: heavy ? { type: 'bandpass' as const, frequency: 950, q: 1, duration: .08 } : { type: 'bandpass' as const, frequency: 1300, q: 1.1, duration: .055 }, knock: heavy ? { from: 130, to: 55, ramp: .07, duration: .11 } : { from: 150, to: 65, ramp: .05, duration: .08 } }
        : material === 'shaft'
          ? { click: { type: 'bandpass' as const, frequency: 1600, q: 2.5, duration: .05 }, knock: { from: 500, to: 220, ramp: .04, duration: .06 } }
          : { click: heavy ? { type: 'bandpass' as const, frequency: 800, q: 2, duration: .1 } : { type: 'bandpass' as const, frequency: 1100, q: 2.2, duration: .07 }, knock: heavy ? { from: 280, to: 110, ramp: .07, duration: .12 } : { from: 340, to: 150, ramp: .05, duration: .08 } };
    const clickShare = heavy ? .62 : .59;
    return split(total, [
      { noise: { ...dry.click, gain: Math.round(total * clickShare * 1e6) / 1e6 } },
      { tone: { type: 'sine', from: dry.knock.from, to: dry.knock.to, ramp: dry.knock.ramp, duration: dry.knock.duration, gain: Math.round((total * (1 - clickShare)) * 1e6) / 1e6 } },
    ]);
  },
};

/** Кандидат B — направление «плотный/тяжёлый»: низкочастотные шлепки, длинный спад, массовый низ. */
export const densePreset: Preset = {
  id: 'dense',
  title: 'Кандидат B · плотный/тяжёлый',
  note: 'Низкочастотные шлепки и длинный спад. Направление звука, не одобренный пресет.',
  voice(sound) {
    const total = voiceBudget(sound), { kind, material, heavy } = sound;
    if (kind === 'whiff') {
      const frequency = material === 'shovel' || material === 'shaft' ? 1000 : material === 'body' ? 500 : 850;
      return { noise: { type: material === 'body' ? 'lowpass' : 'bandpass', frequency, q: .8, duration: material === 'shovel' || material === 'shaft' ? .14 : .1, gain: total }, tones: [] };
    }
    if (kind === 'block') return { noise: { type: 'bandpass', frequency: material === 'wood' ? 520 : 360, q: material === 'wood' ? 1.6 : 1, duration: .09, gain: total }, tones: [] };
    if (kind === 'break') return split(total, [{ noise: { type: 'lowpass', frequency: 780, q: 1, duration: .1, gain: .08 } }, { tone: { type: 'sawtooth', from: 150, to: 55, ramp: .12, duration: .15, gain: .04 } }]);
    if (kind === 'land' || kind === 'fall') return { noise: { type: 'lowpass', frequency: kind === 'fall' ? 180 : 240, q: 1, duration: kind === 'fall' ? .16 : .1, gain: total }, tones: [] };
    if (kind === 'ko') return split(total, [{ noise: { type: 'lowpass', frequency: 340, q: 1, duration: .2, gain: .138 } }, { tone: { type: 'sine', from: 76, to: 30, ramp: .28, duration: .3, gain: .092 } }]);
    if (kind === 'start') return { noise: null, tones: [{ type: 'triangle', from: 210, to: 88, ramp: .3, duration: .32, gain: total }] };
    const dense = material === 'fist'
      ? { thump: heavy ? { frequency: 400, duration: .18 } : { frequency: 560, duration: .13 }, tone: heavy ? { from: 92, to: 36, ramp: .22, duration: .26 } : { from: 130, to: 48, ramp: .15, duration: .18 } }
      : material === 'boot'
        ? { thump: heavy ? { frequency: 380, duration: .19 } : { frequency: 480, duration: .14 }, tone: heavy ? { from: 80, to: 32, ramp: .24, duration: .28 } : { from: 110, to: 45, ramp: .16, duration: .2 } }
        : material === 'shaft'
          ? { thump: { frequency: 620, duration: .1 }, tone: { from: 240, to: 90, ramp: .1, duration: .14 } }
          : { thump: heavy ? { frequency: 520, duration: .16 } : { frequency: 700, duration: .12 }, tone: heavy ? { from: 150, to: 55, ramp: .18, duration: .22 } : { from: 190, to: 70, ramp: .13, duration: .17 } };
    const thumpShare = heavy ? .72 : .68;
    return split(total, [
      { noise: { type: 'lowpass', frequency: dense.thump.frequency, q: heavy && material !== 'shaft' ? 1.4 : 1, duration: dense.thump.duration, gain: Math.round(total * thumpShare * 1e6) / 1e6 } },
      { tone: { type: 'triangle', from: dense.tone.from, to: dense.tone.to, ramp: dense.tone.ramp, duration: dense.tone.duration, gain: Math.round((total * (1 - thumpShare)) * 1e6) / 1e6 } },
    ]);
  },
};

export const presets: Preset[] = [baselinePreset, dryPreset, densePreset];

export function presetById(id: string): Preset { return presets.find(preset => preset.id === id) ?? presets[0]; }

/** Слои с заданной долей бюджета; последний получает остаток, поэтому сумма всегда равна бюджету. */
function split(total: number, layers: Array<{ noise?: NoiseLayer; tone?: ToneLayer }>): VoiceParams {
  const tones: ToneLayer[] = [];
  let noise: NoiseLayer | null = null;
  for (const layer of layers) {
    if (layer.noise) noise = { ...layer.noise, gain: Math.round(layer.noise.gain * 1e6) / 1e6 };
    if (layer.tone) tones.push({ ...layer.tone, gain: Math.round(layer.tone.gain * 1e6) / 1e6 });
  }
  const spent = (noise?.gain ?? 0) + tones.reduce((sum, tone) => sum + tone.gain, 0);
  const rest = Math.round((total - spent) * 1e6) / 1e6;
  if (rest !== 0 && tones.length) { const last = tones.at(-1)!; last.gain = Math.round((last.gain + rest) * 1e6) / 1e6; }
  return { noise, tones };
}

/** Тот же детерминированный шум, что в текущем FightAudio: LCG с seed 917 и линейный спад в сэмплах. */
export function fightNoiseInto(data: Float32Array, seed = 917): void {
  let value = seed;
  for (let i = 0; i < data.length; i++) {
    value = (value * 16807) % 2147483647;
    data[i] = (value / 1073741824 - 1) * (1 - i / data.length);
  }
}

/** Собирает голос из параметров в общем контексте; возвращает запущенные источники для отслеживания. */
export function renderVoice(context: BaseAudioContext, destination: AudioNode, params: VoiceParams, at: number): AudioScheduledSourceNode[] {
  const sources: AudioScheduledSourceNode[] = [];
  if (params.noise) {
    const { type, frequency, q, duration, gain } = params.noise;
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
    fightNoiseInto(buffer.getChannelData(0));
    const source = context.createBufferSource(); source.buffer = buffer;
    const filter = context.createBiquadFilter(); filter.type = type; filter.frequency.value = frequency; filter.Q.value = q;
    const level = context.createGain();
    level.gain.setValueAtTime(gain, at); level.gain.exponentialRampToValueAtTime(.001, at + duration);
    source.connect(filter).connect(level).connect(destination);
    source.start(at); source.stop(at + duration);
    sources.push(source);
  }
  for (const tone of params.tones) {
    const { type, from, to, ramp, duration, gain, delay = 0, stop } = tone;
    const atTone = at + delay;
    const oscillator = context.createOscillator(); oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, atTone);
    if (to != null) oscillator.frequency.exponentialRampToValueAtTime(to, atTone + (ramp ?? duration));
    const level = context.createGain();
    level.gain.setValueAtTime(gain, atTone); level.gain.exponentialRampToValueAtTime(.001, atTone + duration);
    oscillator.connect(level).connect(destination);
    oscillator.start(atTone); oscillator.stop(atTone + (stop ?? duration));
    sources.push(oscillator);
  }
  return sources;
}
