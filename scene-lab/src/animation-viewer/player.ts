import type { Fight, Fighter } from '../fight/model.ts';
import { actorSprite } from '../fight/boxer-animation.ts';
import { seatSlot } from '../fight/state.ts';
import { ScenePlayback } from '../fight/scene-preview.ts';
import { buildScene, describeInfo, sceneMarks, type Mark, type PlaybackInfo, type Scene } from './scenarios.ts';
import type { OutcomeId, SceneMeta } from './catalog.ts';
import type { FighterRegistry } from '../fight/fighters.ts';

export interface ViewerSelection { category: string; index: number }

/**
 * Детерминированное воспроизведение одной сцены: вперёд пошагово, назад —
 * пересборкой из чистого начального состояния с той же историей ввода.
 * Актёр сцены читается по заявленному месту в матче сцены, а не по имени
 * персонажа (#514).
 */
export class PreviewPlayer {
  private scene: Scene;
  private readonly playback: ScenePlayback;
  private keys: string[] = [];
  private cachedMarks: Mark[] | undefined;
  speed = 1;
  /** События боя последнего шага — для эффектов рендера и звука. */
  onEvents?: (fight: Fight) => void;
  /** Пересборка clean-состояния на seek/loop/load: хост убирает эффекты прошлого отрезка. */
  onReset?: () => void;

  constructor(scene: Scene) {
    this.scene = scene;
    this.playback = new ScenePlayback(scene, {
      // DEV playback keeps the accumulator across the loop boundary and seek rebuilds.
      remainder: 'carry',
      onRebuild: fight => { this.keys = [this.spriteKey(fight)]; this.onReset?.(); },
      onStep: (fight, notice) => {
        this.keys[notice.step] = this.spriteKey(fight);
        if (!notice.silent) this.onEvents?.(fight);
      },
    });
  }

  get sceneId(): string { return this.scene.meta.id; }
  get totalSteps(): number { return this.playback.totalSteps; }
  get currentStep(): number { return this.playback.currentStep; }
  get playing(): boolean { return this.playback.playing; }
  get state(): Fight { return this.playback.state; }
  get sceneNote(): string { return this.scene.note; }
  /** The DTO slot the viewed actor occupies in the scene's declared match. */
  get actorSlot(): 'player' | 'worker' { return seatSlot[this.scene.actorSeat]; }
  get sceneSeat(): Scene['actorSeat'] { return this.scene.actorSeat; }
  get scenePartner(): string { return this.scene.partner; }

  get loop(): boolean { return this.playback.loop; }
  set loop(value: boolean) { this.playback.loop = value; }

  marks(): Mark[] {
    this.cachedMarks ??= sceneMarks(this.scene);
    return this.cachedMarks;
  }

  info(): PlaybackInfo { return describeInfo(this.scene, this.playback.state); }

  selection(): ViewerSelection {
    const selection = this.spriteSelection();
    return { category: selection.category, index: selection.index };
  }

  /** Показ «новый рисунок или повтор»: сравнение с предыдущим шагом воспроизведения. */
  isSpriteNew(): boolean {
    return this.playback.currentStep > 0 && this.keys[this.playback.currentStep] !== this.keys[this.playback.currentStep - 1];
  }

  setScene(characterId: string, meta: SceneMeta, outcome: OutcomeId | null): void {
    this.scene = buildScene(characterId, meta, outcome);
    this.cachedMarks = undefined;
    this.playback.load(this.scene);
  }

  play(): void { this.playback.play(); }
  pause(): void { this.playback.pause(); }
  setSpeed(speed: number): void { this.speed = speed; }
  restart(): void { this.playback.seek(0); this.playback.play(); }

  advance(dtReal: number): void { this.playback.advance(dtReal, this.speed); }

  /** Точная пересборка состояния на любой шаг; назад корректна, потому что история ввода чистая. */
  seek(step: number): void { this.playback.seek(step); }

  /** Шаг к соседней смене рисунка, фазы или контактного окна. */
  stepByMark(direction: 1 | -1): void {
    const boundaries = [...new Set(this.marks().map(mark => mark.step))].sort((a, b) => a - b);
    const next = direction === 1
      ? boundaries.find(step => step > this.playback.currentStep)
      : [...boundaries].reverse().find(step => step < this.playback.currentStep);
    if (next !== undefined) this.seek(next);
  }

  private spriteKey(fight: Fight): string {
    const selection = this.spriteSelection(fight);
    return `${selection.category}-${selection.index}`;
  }

  /** The drawing the shared resolver shows for the scene's actor, in the scene's own registry. */
  private spriteSelection(fight: Fight = this.playback.state, registry: FighterRegistry = this.scene.source) {
    return actorSprite(this.actor(fight), this.scene.actorSeat === 'p2', this.scene.character, fight.time, registry);
  }

  private actor(fight: Fight = this.playback.state): Fighter {
    return fight[seatSlot[this.scene.actorSeat]];
  }
}
