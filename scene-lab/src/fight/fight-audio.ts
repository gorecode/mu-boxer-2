import type { FightEvent } from './model.ts';
import { baselinePreset, renderVoice, resolveEventSound, screamVoice, whistleVoice, type SoundCast } from '../audio/synth.ts';
import { publicAssetUrl } from './presentation.ts';

const SLIDER_JAB_TAP = 'audio/fight/slider-jab-tap.wav';
const SLIDER_JAB_CODA = 'audio/fight/slider-jab-coda.wav';

/**
 * Fight sound with an optional device. The user's sound choice is kept apart
 * from context availability: no audio failure may reach the art loader, the
 * model, the frame loop or navigation.
 */
export class FightAudio {
  private context: AudioContext | undefined;
  /** The user wants fight sound; a device failure must not clear that preference. */
  private requested = false;
  private disposed = false;
  /** Invalidates late async completions after a disable, toggle or dispose. */
  private generation = 0;
  /** Decoded one-shot cues of the Slider jabs (#948); a failed load stays silent. */
  private readonly cues = new Map<string, AudioBuffer>();
  private readonly cueLoads = new Map<string, Promise<void>>();

  private ensureContext(): AudioContext | undefined {
    if (this.context) return this.context;
    if (this.disposed) return undefined;
    try {
      this.context = new AudioContext();
    } catch {
      this.context = undefined;
    }
    return this.context;
  }

  private wake(context: AudioContext | undefined): void {
    if (!context) return;
    try {
      void context.resume().catch(() => undefined);
    } catch {
      /* A context that refuses to resume stays silent until the next gesture. */
    }
  }

  async toggle(): Promise<boolean> {
    if (this.disposed) return false;
    this.generation++;
    if (this.requested) {
      this.requested = false;
      this.stop();
      return false;
    }
    const context = this.ensureContext();
    if (!context) throw new Error('Audio unavailable');
    this.requested = true;
    const generation = this.generation;
    try {
      await context.resume();
    } catch (error) {
      this.requested = false;
      throw error;
    }
    // A close or a newer sound choice during the wait wins; the old one does not revive audio.
    if (this.disposed || generation !== this.generation || this.context !== context) return false;
    this.preloadCues(context);
    return true;
  }

  /** Applies the shared sound setting without waiting for a user gesture. */
  setEnabled(enabled: boolean): void {
    if (this.disposed) return;
    this.generation++;
    this.requested = enabled;
    if (!enabled) { this.stop(); return; }
    const context = this.ensureContext();
    this.wake(context);
    this.preloadCues(context);
  }

  stop(): void {
    const context = this.context;
    if (!context) return;
    try {
      void context.suspend().catch(() => undefined);
    } catch {
      /* A closed or failed context has nothing to suspend. */
    }
  }

  resume(): void {
    if (this.disposed || !this.requested) return;
    this.wake(this.ensureContext());
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    this.requested = false;
    const context = this.context;
    this.context = undefined;
    if (!context) return;
    try {
      void context.close().catch(() => undefined);
    } catch {
      /* Disposing twice or after a device failure stays silent. */
    }
  }

  event(event: FightEvent, cast?: SoundCast): void {
    // A shot sounds once, at its release: the contact and expiry lifecycle events
    // ride the ordinary hit/block/break/miss feedback instead (#732).
    if (event.type === 'shot' && event.shot?.phase !== 'release') return;
    // The summon's one whistle sounds at the fingers-to-lips boundary (#569). The
    // model emits `whistle` once per call; a pause, a resume, an interrupted call
    // or a restored moment emits no second one, so the sound never replays. The
    // dog itself keeps coming with the sound switched off.
    if (event.type === 'dog') {
      if (event.dog?.phase !== 'whistle') return;
      const whistleContext = this.context;
      if (this.disposed || !this.requested || !whistleContext || whistleContext.state !== 'running') return;
      try {
        renderVoice(whistleContext, whistleContext.destination, whistleVoice, whistleContext.currentTime);
      } catch {
        /* A failed whistle must not break the fight frame. */
      }
      return;
    }
    // The scream's one cue sounds at the release boundary (#970). The model
    // emits `scream` once per execution; a pause, an interrupted windup or a
    // restored moment never voices a second one, and the sound switch keeps
    // the release silent like every other fight voice.
    if (event.type === 'scream') {
      const screamContext = this.context;
      if (this.disposed || !this.requested || !screamContext || screamContext.state !== 'running') return;
      try {
        renderVoice(screamContext, screamContext.destination, screamVoice, screamContext.currentTime);
      } catch {
        /* A failed scream must not break the fight frame. */
      }
      return;
    }
    const context = this.context;
    if (this.disposed || !this.requested || !context || context.state !== 'running') return;
    try {
      const sound = resolveEventSound(event, cast);
      if (sound) renderVoice(context, context.destination, baselinePreset.voice(sound), context.currentTime);
    } catch {
      /* A failed voice must not break the fight frame; later events may still play. */
    }
    // The approved dry tap rides the actual Slider jab reaction (#948); the
    // compact light impact stays the ordinary hit voice. The pair chord sounds
    // only on the second confirmed grounded hit of a completed pair.
    if (event.type === 'hit' && (event.attack === 'sliderJabLeft' || event.attack === 'sliderJabRight')) {
      this.playCue(context, SLIDER_JAB_TAP);
      if (event.coda) this.playCue(context, SLIDER_JAB_CODA);
    }
  }

  private preloadCues(context: AudioContext | undefined): void {
    if (!context || typeof fetch !== 'function') return;
    this.loadCue(context, SLIDER_JAB_TAP);
    this.loadCue(context, SLIDER_JAB_CODA);
  }

  private playCue(context: AudioContext, path: string): void {
    const ready = this.cues.get(path);
    if (ready) {
      try {
        const source = context.createBufferSource();
        source.buffer = ready;
        source.connect(context.destination);
        source.start();
      } catch {
        /* A failed cue must not break the fight frame. */
      }
      return;
    }
    this.loadCue(context, path);
  }

  private loadCue(context: AudioContext, path: string): void {
    if (this.cues.has(path) || this.cueLoads.has(path) || typeof fetch !== 'function') return;
    const generation = this.generation;
    const load = fetch(publicAssetUrl(path)).then(response => response.arrayBuffer())
      .then(bytes => context.decodeAudioData(bytes.slice(0)))
      .then(buffer => {
        if (this.disposed || generation !== this.generation) return;
        this.cues.set(path, buffer);
      })
      .catch(() => undefined)
      .finally(() => { this.cueLoads.delete(path); });
    this.cueLoads.set(path, load);
  }
}
