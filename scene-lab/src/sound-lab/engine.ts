import type { LabEvent, Preset } from './synth.ts';
import { renderVoice, resolveEventSound } from './synth.ts';

export interface ScenarioStep { at: number; event: LabEvent; label: string }
export type LabState = 'idle' | 'running' | 'failed';

/**
 * Аудио лаборатории: один ленивый AudioContext, общий мастер-громкость, отслеживание источников
 * с ограничением полифонии. Планирование сценария — сразу по времени контекста, поэтому
 * stop/скрытие вкладки/смена пресета снимают и уже запланированные события, без хвостов.
 */
export class SoundLabAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private readonly sources = new Set<AudioScheduledSourceNode>();
  private timeline: Array<{ at: number; label: string }> = [];
  private generation = 0;
  private volume = .8;
  private muted = false;
  private failed = false;
  readonly maxVoices = 24;

  private readonly createContext: () => AudioContext;

  constructor(createContext: () => AudioContext = () => new AudioContext()) { this.createContext = createContext; }

  get state(): LabState { return this.failed ? 'failed' : this.context?.state === 'running' ? 'running' : 'idle'; }
  get activeVoices(): number { return this.sources.size; }
  get volumeLevel(): number { return this.volume; }
  get isMuted(): boolean { return this.muted; }

  /** Создаёт и включает контекст. Вызывается только из пользовательского жеста. */
  async unlock(): Promise<boolean> {
    try {
      if (!this.context) {
        this.context = this.createContext();
        this.master = this.context.createGain();
        this.master.gain.value = this.muted ? 0 : this.volume;
        this.master.connect(this.context.destination);
      }
      await this.context.resume();
      this.failed = false;
      return true;
    } catch { this.failed = true; return false; }
  }

  setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.master && this.context) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.context.currentTime, .015);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master && this.context) this.master.gain.setTargetAtTime(muted ? 0 : this.volume, this.context.currentTime, .015);
  }

  playEvent(event: LabEvent, preset: Preset, label: string): boolean {
    const context = this.context;
    if (!context || context.state !== 'running') return false;
    this.generation++;
    this.stopVoices();
    this.timeline = [{ at: context.currentTime, label }];
    for (const source of renderVoice(context, this.master!, preset.voice(resolveEventSound(event)), context.currentTime)) this.track(source);
    return true;
  }

  playScenario(steps: readonly ScenarioStep[], preset: Preset): boolean {
    const context = this.context;
    if (!context || context.state !== 'running' || steps.length === 0) return false;
    this.generation++;
    this.stopVoices();
    const start = context.currentTime + .06;
    this.timeline = steps.map(step => ({ at: start + step.at, label: step.label }));
    for (const step of steps) for (const source of renderVoice(context, this.master!, preset.voice(resolveEventSound(step.event)), start + step.at)) this.track(source);
    return true;
  }

  /** Подпись события, звучащего сейчас: последний наступивший шаг сценария. */
  currentLabel(): string | null {
    if (!this.context || this.timeline.length === 0) return null;
    const now = this.context.currentTime;
    if (now > this.timeline.at(-1)!.at + 1.2) return null;
    let label: string | null = null;
    for (const entry of this.timeline) if (entry.at <= now + .01) label = entry.label;
    return label;
  }

  stop(): void {
    this.generation++;
    this.stopVoices();
    this.timeline = [];
  }

  dispose(): void {
    this.stop();
    void this.context?.close().catch(() => undefined);
    this.context = undefined;
    this.master = undefined;
  }

  private track(source: AudioScheduledSourceNode): void {
    while (this.sources.size >= this.maxVoices) {
      const oldest = this.sources.values().next().value;
      if (!oldest) break;
      this.drop(oldest);
    }
    this.sources.add(source);
    source.onended = () => { this.sources.delete(source); };
  }

  private drop(source: AudioScheduledSourceNode): void {
    this.sources.delete(source);
    try { source.stop(); } catch { /* источник уже закончился */ }
  }

  private stopVoices(): void { for (const source of [...this.sources]) this.drop(source); }
}
