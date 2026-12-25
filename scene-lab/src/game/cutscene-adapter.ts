import { reaction } from 'mobx';
import { PlayerStore, type PlayerServices } from '../player/store.ts';
import type { CompiledScene } from '../scene.ts';

/**
 * Events of one launch. The shell tags every event with the token of the
 * screen that created the adapter, so the flow can drop stale ones.
 */
export interface CutsceneEvents {
  /** The art of the frame the scene opens on is loaded; playback may begin. */
  ready(): void;
  /** An illustration failed to load. The scene is not finished; a retry is a new launch. */
  error(): void;
  /** The last frame played out completely. Reported once, and nothing follows it. */
  end(): void;
  /** Skip requested before the end. Loading, sound and playback stop; nothing follows. */
  skip(): void;
}

export interface CutsceneAdapterOptions {
  scene: CompiledScene;
  events: CutsceneEvents;
  services: PlayerServices;
  /**
   * Evaluated when the art is ready; a truthy result starts playback without a
   * gesture. Without it the scene waits for `play()`.
   */
  autoplay?: () => boolean;
}

/**
 * One launch of one existing scene for the game shell. Wraps the stand's
 * `PlayerStore`: the shell drives `tick` from its animation frame, gets the
 * natural end after `scene.duration` (never at the first `fight` cue) and
 * stops everything through `skip` or `dispose`.
 */
export class CutsceneAdapter {
  readonly store: PlayerStore;
  private readonly options: CutsceneAdapterOptions;
  private loadReaction?: ReturnType<typeof reaction>;
  private wantsPlay = false;
  private settled = false;
  private disposed = false;

  constructor(options: CutsceneAdapterOptions) {
    this.options = options;
    // The game shell starts on the art of its opening frame and lets the rest
    // of the scene download behind the playback; the picture holds on its
    // current frame until the next one can be painted.
    this.store = new PlayerStore([options.scene], false, '', options.services, true);
  }

  /** `end` or `skip` has been reported for this launch. */
  get finished(): boolean {
    return this.settled;
  }

  /** Connects audio and animation and starts loading the art. Re-arms a disposed adapter. */
  start(): void {
    this.disposed = false;
    this.loadReaction?.();
    this.loadReaction = reaction(() => this.store.loadState, (state) => this.loaded(state));
    this.store.connect();
  }

  pause(): void {
    if (!this.disposed) this.store.pause();
  }

  /** Continues from the paused frame. A finished or never-requested scene stays put. */
  resume(): void {
    if (this.disposed || this.settled || !this.wantsPlay) return;
    this.store.start();
  }

  skip(): void {
    if (this.disposed || this.settled) return;
    this.settled = true;
    this.store.disconnect();
    this.options.events.skip();
  }

  /**
   * The same once-only ending the last frame reports. Disconnects immediately
   * so speech does not continue over the next screen. A second call is a no-op.
   */
  finish(): void {
    if (this.disposed || this.settled) return;
    this.settled = true;
    this.store.disconnect();
    this.options.events.end();
  }

  /**
   * Jump to the next cue and keep playing. `PlayerStore.move` pauses on the
   * new cue and writes the stand link, which this shell must not touch.
   * The last cue finishes the launch instead of seeking past the end.
   */
  nextCue(): 'advanced' | 'finished' | 'blocked' {
    if (this.disposed || this.settled || this.store.loadState !== 'ready') return 'blocked';
    const { cues } = this.store.scene;
    const index = this.store.cueIndex;
    if (index < 0 || index >= cues.length - 1) {
      this.finish();
      return 'finished';
    }
    // The next cue waits for its own art instead of opening a blank frame.
    if (!this.store.artReadyAt(cues[index + 1].start)) return 'blocked';
    this.wantsPlay = true;
    this.store.pause();
    this.store.timeline.seek(cues[index + 1].start);
    this.store.start();
    return 'advanced';
  }

  setSound(enabled: boolean): void {
    if (!this.disposed) void this.store.setMuted(!enabled);
  }

  tick(now: number): void {
    if (this.disposed) return;
    this.store.tick(now);
    const { timeline, scene } = this.store;
    if (this.settled || timeline.playing || timeline.time < scene.duration) return;
    this.settled = true;
    this.options.events.end();
  }

  /** Stops sound, speech, loading and animation. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loadReaction?.();
    this.loadReaction = undefined;
    this.store.disconnect();
  }

  private loaded(state: 'loading' | 'ready' | 'error'): void {
    if (this.disposed || this.settled) return;
    if (state === 'error') {
      this.options.events.error();
      return;
    }
    if (state !== 'ready') return;
    this.options.events.ready();
    if (!this.options.autoplay) return;
    this.wantsPlay = true;
    if (this.options.autoplay()) this.store.start();
  }
}
