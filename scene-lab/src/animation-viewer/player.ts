import type { Fight, Fighter } from '../fight/model.ts';
import { stepFight } from '../fight/model.ts';
import { spriteSelection } from '../fight/boxer-animation.ts';
import { buildScene, describeInfo, sceneMarks, STEP, type Mark, type PlaybackInfo, type Scene } from './scenarios.ts';
import type { OutcomeId, SceneMeta } from './catalog.ts';

export interface ViewerSelection { category: string; index: number }

/**
 * Детерминированное воспроизведение одной сцены: вперёд пошагово, назад —
 * пересборкой из чистого начального состояния с той же историей ввода.
 */
export class PreviewPlayer {
  private scene: Scene;
  private fight: Fight;
  private step = 0;
  private keys: string[] = [];
  private acc = 0;
  private cachedMarks: Mark[] | undefined;
  private _playing = true;
  loop = true;
  speed = 1;
  /** События боя последнего шага — для эффектов рендера и звука. */
  onEvents?: (fight: Fight) => void;

  constructor(scene: Scene) {
    this.scene = scene;
    this.fight = scene.setup();
    this.replay(0);
  }

  get sceneId(): string { return this.scene.meta.id; }
  get totalSteps(): number { return this.scene.steps; }
  get currentStep(): number { return this.step; }
  get playing(): boolean { return this._playing; }
  get state(): Fight { return this.fight; }
  get sceneNote(): string { return this.scene.note; }

  marks(): Mark[] {
    this.cachedMarks ??= sceneMarks(this.scene);
    return this.cachedMarks;
  }

  info(): PlaybackInfo { return describeInfo(this.scene, this.fight); }

  selection(): ViewerSelection {
    const selection = spriteSelection(this.actor(), this.scene.character === 'worker');
    return { category: selection.category, index: selection.index };
  }

  /** Показ «новый рисунок или повтор»: сравнение с предыдущим шагом воспроизведения. */
  isSpriteNew(): boolean {
    return this.step > 0 && this.keys[this.step] !== this.keys[this.step - 1];
  }

  setScene(characterId: string, meta: SceneMeta, outcome: OutcomeId | null): void {
    this.scene = buildScene(characterId, meta, outcome);
    this.fight = this.scene.setup();
    this.step = 0;
    this.acc = 0;
    this.cachedMarks = undefined;
    this._playing = true;
    this.replay(0);
  }

  play(): void {
    if (this.step >= this.scene.steps && this.loop) this.seek(0);
    if (this.step < this.scene.steps) this._playing = true;
  }
  pause(): void { this._playing = false; }
  setSpeed(speed: number): void { this.speed = speed; }
  restart(): void { this.seek(0); this._playing = true; }

  advance(dtReal: number): void {
    if (!this._playing) return;
    this.acc += Math.min(.25, Math.max(0, dtReal)) * this.speed;
    let guard = 0;
    while (this.acc >= STEP && guard++ < 900) {
      this.acc -= STEP;
      this.takeStep(false);
      if (this.step >= this.scene.steps) {
        if (!this.loop) { this._playing = false; break; }
        this.rewind();
      }
    }
  }

  /** Точная пересборка состояния на любой шаг; назад корректна, потому что история ввода чистая. */
  seek(step: number): void {
    const target = Math.max(0, Math.min(this.scene.steps, Math.round(step)));
    if (target === this.step) { this.acc = 0; return; }
    this.fight = this.scene.setup();
    this._playing = this._playing && target < this.scene.steps;
    this.replay(target);
  }

  /** Шаг к соседней смене рисунка, фазы или контактного окна. */
  stepByMark(direction: 1 | -1): void {
    const boundaries = [...new Set(this.marks().map(mark => mark.step))].sort((a, b) => a - b);
    const next = direction === 1
      ? boundaries.find(step => step > this.step)
      : [...boundaries].reverse().find(step => step < this.step);
    if (next !== undefined) this.seek(next);
  }

  private rewind(): void {
    this.fight = this.scene.setup();
    this.step = 0;
    this.replay(0);
  }

  private replay(target: number): void {
    this.step = 0;
    this.keys = [this.spriteKey()];
    for (let index = 0; index < target; index++) this.takeStep(true);
  }

  private takeStep(silent: boolean): void {
    stepFight(this.fight, this.scene.input(this.step), STEP);
    this.step++;
    this.keys[this.step] = this.spriteKey();
    if (!silent && this.onEvents) this.onEvents(this.fight);
  }

  private spriteKey(): string {
    const selection = spriteSelection(this.actor(), this.scene.character === 'worker');
    return `${selection.category}-${selection.index}`;
  }

  private actor(): Fighter {
    return this.scene.character === 'boxer' ? this.fight.player : this.fight.worker;
  }
}
