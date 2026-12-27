import type { Attack, FightEvent } from '../fight/model.ts';
import type { CharacterId, FightSignal } from '../fight/types.ts';
import { dirtFeedback } from '../fight/cues.ts';

/** A fight event as the sound router needs it: no coordinates, optional power and a knockdown flag. */
type SoundData<T extends FightEvent['type']> = Omit<Extract<FightEvent, { type: T }>, 'x' | 'y' | 'power'> & {
  power?: number;
  down?: boolean;
};
export type FightSoundEvent = SoundData<FightSignal> | SoundData<'projectile'>;

/** What produces the sound: the striking limb or the material that is hit. */
export type SoundMaterial = 'fist' | 'boot' | 'shovel' | 'shaft' | 'glove' | 'wood' | 'body' | 'bell';

/** Sound category. `fall` is a knockdown landing; the game emits no separate event for it. */
export type SoundKind = 'impact' | 'whiff' | 'block' | 'break' | 'land' | 'fall' | 'ko' | 'start';

export interface EventSound { kind: SoundKind; material: SoundMaterial; heavy: boolean }

/** Boxer attacks performed with a fist (every other boxer attack is a kick). */
const fistAttacks: Attack[] = ['jab', 'cross', 'heavy', 'low', 'upper', 'rising', 'long', 'overhand', 'backfist', 'ram', 'counter'];
/** Worker attacks performed with the shaft: poke and shove (the rest use the shovel blade). */
const shaftAttacks: Attack[] = ['poke', 'shove'];

/** Which character occupies each simulation slot. The legacy story cast is the default. */
export interface SoundCast { player: CharacterId; worker: CharacterId }
export const legacySoundCast: SoundCast = { player: 'boxer', worker: 'worker' };

export function attackMaterial(attacker: CharacterId, attack?: Attack): SoundMaterial {
  if (attacker === 'boxer') return attack && !fistAttacks.includes(attack) ? 'boot' : 'fist';
  return attack && shaftAttacks.includes(attack) ? 'shaft' : 'shovel';
}

/**
 * Routes a fight event to its sound. For hits and blocks `target` is the victim or
 * blocker, so the attacker is the opposite slot. Materials follow the character
 * in that slot (`cast`); the default cast is the story Boxer versus Worker.
 * For miss/jump/land `target` is the fighter itself; start/finish have their own
 * meaning. The power threshold 17 is the fight sound's.
 */
export function resolveEventSound(event: SoundData<FightSignal>, cast?: SoundCast): EventSound;
export function resolveEventSound(event: FightSoundEvent, cast?: SoundCast): EventSound | null;
export function resolveEventSound(event: FightSoundEvent, cast: SoundCast = legacySoundCast): EventSound | null {
  const { type, target } = event;
  if (type === 'start') return { kind: 'start', material: 'bell', heavy: false };
  if (type === 'finish') return { kind: 'ko', material: 'body', heavy: true };
  if (type === 'jump') return { kind: 'whiff', material: 'body', heavy: false };
  if (type === 'land') return event.down ? { kind: 'fall', material: 'body', heavy: true } : { kind: 'land', material: 'body', heavy: false };
  if (type === 'projectile') {
    const feedback = dirtFeedback(event.projectile);
    if (!feedback) return null;
    // Hot Set's twelve spike releases and expiries read through the actor clip and
    // visuals; only each spike's own contact emits impact or guard audio (#1180).
    if (event.projectile.trackId) {
      if (event.projectile.phase !== 'contact') return null;
      return { kind: feedback === 'blocked' ? 'block' : 'impact', material: 'body', heavy: false };
    }
    return { kind: feedback === 'release' || feedback === 'miss' ? 'whiff' : 'impact', material: 'body', heavy: false };
  }
  const attackerSlot: 'player' | 'worker' = type === 'miss' ? target : target === 'player' ? 'worker' : 'player';
  const heavy = (event.power ?? 0) >= 17;
  if (type === 'miss') return { kind: 'whiff', material: attackMaterial(cast[attackerSlot], event.attack), heavy };
  if (type === 'block' || type === 'break') return { kind: type, material: cast[target] === 'boxer' ? 'glove' : 'wood', heavy };
  return { kind: 'impact', material: attackMaterial(cast[attackerSlot], event.attack), heavy };
}

export interface NoiseLayer { type: BiquadFilterType; frequency: number; q: number; duration: number; gain: number }
export interface ToneLayer { type: OscillatorType; from: number; to?: number; ramp?: number; duration: number; gain: number; delay?: number; stop?: number }
export interface VoiceParams { noise: NoiseLayer | null; tones: ToneLayer[] }
export interface VoicePreset { voice(sound: EventSound): VoiceParams }

/**
 * The fight sound: a deterministic noise burst filtered by event type and a
 * falling triangle tone. The attack kind and material do not change the voice.
 * These values are pinned by `tests/fight-audio.test.ts`.
 */
export const baselinePreset: VoicePreset = {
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

/**
 * The Officer's one short, sharp human whistle (#569): a fast high sine with a
 * slight rise, a quiet harmonic and a breathy attack. It is not an impact voice;
 * the summon calls it once at the fingers-to-lips boundary, and the fight sound
 * switch keeps it silent like every other fight voice.
 */
export const whistleVoice: VoiceParams = {
  noise: { type: 'highpass', frequency: 3200, q: 1.2, duration: .05, gain: .035 },
  tones: [
    { type: 'sine', from: 1850, to: 2480, ramp: .11, duration: .18, gain: .2, stop: .19 },
    { type: 'sine', from: 2500, to: 2360, ramp: .14, duration: .15, gain: .07, delay: .02, stop: .17 },
  ],
};

/**
 * The Slider's one short Normie Nightmare scream (#970): a harsh falling
 * dual-saw shriek with a breathy top and a low rasp, voiced once at the
 * release boundary like the summon whistle. It is not an impact voice; the
 * fight sound switch keeps it silent like every other fight voice, and the
 * muted windup and release still read through the pose and the wave.
 */
export const screamVoice: VoiceParams = {
  noise: { type: 'highpass', frequency: 2600, q: 1.1, duration: .34, gain: .05 },
  tones: [
    { type: 'sawtooth', from: 640, to: 236, ramp: .3, duration: .38, gain: .11, stop: .39 },
    { type: 'sawtooth', from: 952, to: 356, ramp: .3, duration: .36, gain: .05, delay: .015, stop: .38 },
    { type: 'triangle', from: 1280, to: 480, ramp: .34, duration: .3, gain: .035, delay: .02, stop: .33 },
  ],
};

/** Deterministic fight noise: the LCG seeded at 917 with a linear decay across the samples. */
export function fightNoiseInto(data: Float32Array, seed = 917): void {
  let value = seed;
  for (let i = 0; i < data.length; i++) {
    value = (value * 16807) % 2147483647;
    data[i] = (value / 1073741824 - 1) * (1 - i / data.length);
  }
}

/** Builds one voice in the given context; returns the started sources so the caller can track them. */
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
