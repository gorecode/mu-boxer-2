import {
  actionBound,
  observableRef,
  computed,
  makeObservable,
  observable,
  runInAction,
} from 'mobx';
import {
  cueAt,
  readSceneLink,
  sceneImages,
  sceneLink,
  visualAt,
  visualImages,
  type CompiledScene,
} from '../scene.ts';
import { chapterAt, compileFilm } from '../film.ts';
import type { Timeline } from '../timeline.ts';
import { observableTimeline } from '../observable-timeline.ts';
import { createSceneAnimation } from '../gsap-scene.ts';
import type { SceneAudio } from '../audio.ts';

export interface PlayerServices {
  createAudio(
    onError: () => void,
  ): Pick<SceneAudio, 'setActive' | 'setMuted' | 'setVolume' | 'speak' | 'play' | 'dispose'>;
  /**
   * Loads every source of one attempt. `onLoaded` reports each source the
   * moment it is decoded; a loader that omits it still resolves with all of
   * them, which keeps the whole-scene contract for the hosts that need it.
   */
  loadImages(sources: string[], signal: AbortSignal, onLoaded?: (source: string) => void): Promise<void>;
  now(): number;
  writeLink(hash: string): void;
  writeView(compact: boolean): void;
}

/** The compact player is a URL option of the single scenes page, not a second page. */
export function readCompactView(search: string): boolean {
  return new URLSearchParams(search).get('view') === 'compact';
}

/**
 * Where a scene changes the art it paints, with the sources each stretch needs.
 * Built once per scene, so the per-frame paintable lookup stays a short walk
 * over a few dozen entries instead of recomputing the visual stack.
 */
const FRAME_PLANS = new WeakMap<CompiledScene, { starts: number[]; sources: string[][] }>();
function framePlan(scene: CompiledScene): { starts: number[]; sources: string[][] } {
  const cached = FRAME_PLANS.get(scene);
  if (cached) return cached;
  const starts: number[] = [];
  const sources: string[][] = [];
  const seen = new Set<number>();
  const add = (at: number): void => {
    if (seen.has(at)) return;
    seen.add(at);
    starts.push(at);
    sources.push(visualImages(scene, at));
  };
  for (const cue of scene.cues) {
    add(cue.start);
    for (const shot of cue.shots ?? []) add(cue.start + shot.at);
  }
  const order = starts.map((_, index) => index).sort((left, right) => starts[left]! - starts[right]!);
  const plan = { starts: order.map(index => starts[index]!), sources: order.map(index => sources[index]!) };
  FRAME_PLANS.set(scene, plan);
  return plan;
}

/** One art load attempt is bounded by the same accepted limit as the fight art load. */
export const PLAYER_ART_LOAD_TIMEOUT_MS = 20_000;

export class PlayerStore {
  readonly scenes: CompiledScene[];
  readonly film: ReturnType<typeof compileFilm>;
  compact: boolean;
  timeline: Timeline;
  started = false;
  loadState: 'loading' | 'ready' | 'error' = 'loading';
  muted = false;
  volume = 0.65;
  reducedMotion = false;
  fightResolved = false;
  private notice: string;
  private audioUnavailable = false;
  animation: ReturnType<ReturnType<typeof createSceneAnimation>['at']> | undefined;
  private readonly services: PlayerServices;
  private audio?: ReturnType<PlayerServices['createAudio']>;
  private animations = new Map<string, ReturnType<typeof createSceneAnimation>>();
  private connected = false;
  private sessionGeneration = 0;
  private loadController?: AbortController;
  private loadTimer?: ReturnType<typeof setTimeout>;
  private audioGeneration = 0;
  private speechKey = '';
  private previous = 0;
  /**
   * Frame-first art: the screen is ready once the art of the current frame is
   * in, and the rest of the scene keeps downloading behind the playback. The
   * stand keeps the whole-scene contract, so its start button still waits for
   * every illustration.
   */
  private readonly progressive: boolean;
  /** Sources of the current attempt that are decoded and paintable. */
  private loadedArt = new Set<string>();

  constructor(scenes: CompiledScene[], compact: boolean, hash: string, services: PlayerServices, progressive = false) {
    this.scenes = scenes;
    this.film = compileFilm(scenes);
    this.compact = compact;
    this.services = services;
    this.progressive = progressive;
    const initial = readSceneLink(hash, [...scenes, this.film.scene]);
    this.timeline = observableTimeline(initial.scene);
    this.timeline.seek(initial.time);
    this.notice = '';
    makeObservable<this, 'notice' | 'audioUnavailable' | 'loadedArt'>(this, {
      timeline: observableRef,
      started: observable,
      loadState: observable,
      muted: observable,
      volume: observable,
      reducedMotion: observable,
      fightResolved: observable,
      compact: observable,
      notice: observable,
      audioUnavailable: observable,
      loadedArt: observableRef,
      status: computed,
      error: computed,
      animation: observableRef,
      scene: computed,
      chapter: computed,
      source: computed,
      cue: computed,
      cueIndex: computed,
      visual: computed,
      startLabel: computed,
      connect: actionBound,
      disconnect: actionBound,
      tick: actionBound,
      pause: actionBound,
      play: actionBound,
      start: actionBound,
      seek: actionBound,
      move: actionBound,
      restart: actionBound,
      setRate: actionBound,
      setVolume: actionBound,
      setMuted: actionBound,
      toggleMute: actionBound,
      switchScene: actionBound,
      selectScene: actionBound,
      selectMode: actionBound,
      setCompact: actionBound,
      followLink: actionBound,
      imageFailed: actionBound,
      setReducedMotion: actionBound,
      resolveFight: actionBound,
      notify: actionBound,
    });
  }

  get error(): 'image' | 'audio' | undefined {
    if (this.loadState === 'error') return 'image';
    return this.audioUnavailable ? 'audio' : undefined;
  }
  get status(): string {
    if (this.error === 'image')
      return 'Не удалось загрузить иллюстрацию. Обновите страницу, чтобы попробовать снова.';
    if (this.error === 'audio')
      return 'Звук недоступен в этом браузере. Просмотр продолжится без звука.';
    return this.notice;
  }
  get scene() {
    return this.timeline.scene;
  }
  get chapter() {
    return this.scene.id === 'film' ? chapterAt(this.film, this.timeline.time) : undefined;
  }
  get source() {
    return this.chapter?.scene ?? this.scene;
  }
  get cue() {
    return cueAt(this.scene, this.timeline.time);
  }
  get cueIndex() {
    return this.scene.cues.indexOf(this.cue);
  }
  get visual() {
    return visualAt(this.scene, this.paintableTime(), true);
  }
  get startLabel() {
    if (this.loadState === 'error') return 'Иллюстрация не загрузилась';
    if (this.loadState === 'loading') return 'Загрузка иллюстраций…';
    return this.timeline.time > 0
      ? 'Смотреть с этого момента'
      : this.scene.id === 'film'
        ? 'Смотреть игрофильм'
        : 'Смотреть сцену';
  }

  connect(): void {
    if (this.connected) return;
    this.connected = true;
    const session = ++this.sessionGeneration;
    this.audio = this.services.createAudio(() =>
      runInAction(() => {
        if (!this.connected || session !== this.sessionGeneration) return;
        this.audioUnavailable = true;
      }),
    );
    this.audioUnavailable = false;
    this.audio.setVolume(this.volume);
    void this.audio.setMuted(this.muted);
    this.animations = new Map(this.scenes.map((scene) => [scene.id, createSceneAnimation(scene)]));
    this.previous = this.services.now();
    this.refreshAnimation();
    this.load();
  }

  disconnect(): void {
    this.pause();
    this.connected = false;
    this.sessionGeneration++;
    this.loadController?.abort();
    this.clearLoadTimer();
    this.audio?.dispose();
    this.audio = undefined;
    for (const animation of this.animations.values()) animation.dispose();
    this.animations.clear();
  }

  private load(): void {
    this.loadController?.abort();
    this.clearLoadTimer();
    const controller = new AbortController();
    this.loadController = controller;
    this.loadedArt = new Set<string>();
    this.notice = '';
    this.loadState = 'loading';
    // A frame-first attempt asks for the art of the frame it opens on alone and
    // only then for the rest of the scene, so the screen never waits behind
    // illustrations the player has not reached yet.
    const frame = visualImages(this.scene, this.timeline.time);
    const rest = sceneImages(this.scene).filter((source) => !frame.includes(source));
    const sources = [...frame, ...rest];
    // The accepted limit covers what the screen must show before it can start.
    // A frame-first screen that already shows its frame keeps the attempt open:
    // art behind the playback has its own limit once the picture needs it, so a
    // slow first batch cannot fail a scene the player is watching.
    const deadline = setTimeout(() => {
      if (this.loadController !== controller) return;
      if (this.loadState === 'ready') return;
      controller.abort(new DOMException('Player art load timed out', 'TimeoutError'));
      this.imageFailed();
    }, PLAYER_ART_LOAD_TIMEOUT_MS);
    this.loadTimer = deadline;
    /** Claims the result for this attempt and drops its deadline; a superseded attempt is ignored. */
    const settle = (): boolean => {
      if (this.loadController !== controller) return false;
      clearTimeout(deadline);
      if (this.loadTimer === deadline) this.loadTimer = undefined;
      return true;
    };
    const request = (list: string[]): Promise<void> =>
      this.services.loadImages(list, controller.signal, (source) => {
        if (this.loadController !== controller || controller.signal.aborted) return;
        runInAction(() => {
          this.loadedArt = new Set(this.loadedArt).add(source);
        });
        this.readyFrame();
      });
    const attempt = this.progressive && rest.length > 0
      ? request(frame).then(() => request(rest))
      : request(sources);
    void attempt
      .then(() => {
        if (!settle()) return;
        runInAction(() => {
          if (controller.signal.aborted) return;
          this.loadedArt = new Set(sources);
          this.loadState = 'ready';
        });
      })
      .catch(() => {
        if (!settle()) return;
        // An aborted attempt is a closed screen, a newer attempt or the deadline that already
        // recorded the error; only a live failure of this attempt reaches the recovery state.
        if (controller.signal.aborted) return;
        this.imageFailed();
      });
  }

  /** Frame-first readiness: the current frame paints, so the screen may start. */
  private readyFrame(): void {
    if (!this.progressive || this.loadState !== 'loading' || !this.artReadyAt(this.timeline.time)) return;
    runInAction(() => {
      this.loadState = 'ready';
      this.clearLoadTimer();
    });
  }

  /**
   * Whether every image the stage paints at `time` is decoded. Always true for
   * a whole-scene attempt, which is ready only once all of them are in.
   */
  artReadyAt(time: number): boolean {
    if (!this.progressive) return true;
    const scene = this.scene;
    const at = Math.max(0, Math.min(scene.duration, time));
    return visualImages(scene, at).every((source) => this.loadedArt.has(source));
  }

  /**
   * The position the picture paints. A frame-first attempt whose art for the
   * current moment is still downloading keeps the last frame it could paint, so
   * the stage never shows an empty picture while the story keeps its clock.
   */
  private paintableTime(): number {
    const time = this.timeline.time;
    if (!this.progressive) return time;
    const { starts, sources } = framePlan(this.scene);
    let index = starts.length - 1;
    while (index >= 0 && starts[index]! > time) index -= 1;
    if (index < 0) return 0;
    const loaded = this.loadedArt;
    for (let candidate = index; candidate >= 0; candidate -= 1) {
      const required = sources[candidate]!;
      let ready = true;
      for (let position = 0; position < required.length; position += 1) {
        if (!loaded.has(required[position]!)) { ready = false; break; }
      }
      if (ready) return candidate === index ? time : starts[candidate]!;
    }
    return 0;
  }

  private clearLoadTimer(): void {
    if (this.loadTimer !== undefined) clearTimeout(this.loadTimer);
    this.loadTimer = undefined;
  }

  private refreshAnimation(): void {
    this.animation = this.animations
      .get(this.source.id)
      ?.at(this.paintableTime() - (this.chapter?.start ?? 0), this.reducedMotion);
  }

  tick(now: number): void {
    if (!this.connected) return;
    const wasPlaying = this.timeline.playing;
    const sounds = this.timeline.advance(Math.max(0, now - this.previous));
    this.previous = now;
    for (const sound of sounds) this.audio?.play(sound);
    if (wasPlaying && !this.timeline.playing) void this.audio?.setActive(false);
    if (wasPlaying) {
      this.refreshAnimation();
      this.syncSpeech();
    }
  }

  pause(): void {
    this.audioGeneration++;
    this.timeline.pause();
    this.speechKey = '';
    void this.audio?.setActive(false);
  }

  async play(): Promise<void> {
    if (!this.connected || this.loadState !== 'ready') return;
    if (this.timeline.playing) {
      this.pause();
      return;
    }
    const generation = ++this.audioGeneration;
    this.started = true;
    this.fightResolved = false;
    await this.audio!.setActive(true);
    runInAction(() => {
      if (generation !== this.audioGeneration || !this.connected) return;
      this.timeline.play();
      this.previous = this.services.now();
      this.refreshAnimation();
      this.syncSpeech();
    });
  }

  /**
   * Starts or resumes playback without waiting for the audio context, so a
   * blocked autoplay policy cannot stall the picture. Speech joins from the
   * current offset once the context runs.
   */
  start(): void {
    if (!this.connected || this.loadState !== 'ready' || this.timeline.playing) return;
    const generation = ++this.audioGeneration;
    this.started = true;
    this.fightResolved = false;
    this.timeline.play();
    this.previous = this.services.now();
    this.refreshAnimation();
    this.syncSpeech();
    void this.audio!.setActive(true).then(() => {
      runInAction(() => {
        if (generation === this.audioGeneration && this.connected && this.timeline.playing) this.syncSpeech(true);
      });
    });
  }

  seek(time: number): void {
    this.pause();
    this.timeline.seek(time);
    this.started = true;
    this.fightResolved = false;
    this.services.writeLink(sceneLink(this.scene, this.timeline.time));
    this.refreshAnimation();
  }

  move(direction: -1 | 1): void {
    this.seek(
      this.scene.cues[Math.max(0, Math.min(this.scene.cues.length - 1, this.cueIndex + direction))]
        .start,
    );
  }
  restart(): void {
    this.seek(0);
    void this.play();
  }
  setRate(rate: number): void {
    this.timeline.setRate(rate);
    this.syncSpeech(true);
  }
  setVolume(volume: number): void {
    this.volume = volume;
    this.audio?.setVolume(volume);
  }
  async toggleMute(): Promise<void> {
    this.muted = !this.muted;
    const generation = this.audioGeneration;
    await this.audio?.setMuted(this.muted);
    if (this.connected && generation === this.audioGeneration) this.syncSpeech(true);
  }
  setMuted(muted: boolean): Promise<void> {
    return this.muted === muted ? Promise.resolve() : this.toggleMute();
  }

  private syncSpeech(force = false): void {
    if (!this.timeline.playing) {
      this.speechKey = '';
      return;
    }
    const key = `${this.cue.id}:${this.timeline.rate}`;
    if (!force && key === this.speechKey) return;
    this.speechKey = key;
    this.audio?.speak(this.cue.speech, this.timeline.time - this.cue.start, this.timeline.rate);
  }

  switchScene(scene: CompiledScene, time = 0): void {
    this.pause();
    const rate = this.timeline.rate;
    this.timeline = observableTimeline(scene);
    this.timeline.setRate(rate);
    this.timeline.seek(time);
    this.started = false;
    this.fightResolved = false;
    this.services.writeLink(sceneLink(scene, this.timeline.time));
    this.refreshAnimation();
    if (this.connected) this.load();
  }
  selectScene(id: string): void {
    if (this.scene.id === 'film')
      this.seek(this.film.chapters.find((chapter) => chapter.scene.id === id)!.start);
    else this.switchScene(this.scenes.find((scene) => scene.id === id)!);
  }
  selectMode(mode: string): void {
    if (mode === 'film') this.switchScene(this.film.scene);
    else {
      const chapter = chapterAt(this.film, this.timeline.time);
      this.switchScene(chapter.scene, this.timeline.time - chapter.start);
    }
  }
  setCompact(compact: boolean): void {
    if (this.compact === compact) return;
    this.compact = compact;
    this.services.writeView(compact);
  }
  followLink(hash: string): void {
    const target = readSceneLink(hash, [...this.scenes, this.film.scene]);
    if (target.scene.id !== this.scene.id) this.switchScene(target.scene);
    this.seek(target.time);
  }
  imageFailed(): void {
    this.loadController?.abort();
    this.clearLoadTimer();
    this.pause();
    this.loadState = 'error';
  }
  setReducedMotion(value: boolean): void {
    this.reducedMotion = value;
    this.refreshAnimation();
  }
  resolveFight(): void {
    this.pause();
    this.fightResolved = true;
  }
  notify(text: string): void {
    this.notice = text;
  }
}
