/** Как часто активное превью получает следующий шаг анимации. */
export const PREVIEW_INTERVAL_MS = 90;
/** Сколько превью одновременно проигрывают; остальные показывают статичный ударный кадр. */
export const MAX_ACTIVE_PREVIEWS = 1;

export interface PreviewJob {
  visible: boolean;
  active: boolean;
  /** Видимое неактивное превью нужно нарисовать один раз. */
  dirty: boolean;
  nextDue: number;
  advance(seconds: number): void;
  paint(): void;
}

export function createPreviewJob(advance: (seconds: number) => void, paint: () => void): PreviewJob {
  return { visible: false, active: false, dirty: false, nextDue: 0, advance, paint };
}

/**
 * Планировщик мини-превью справочника: один цикл кадров, статичный кадр у видимых
 * неактивных карточек и ограниченное число одновременно проигрывающих.
 */
export class PreviewScheduler {
  private readonly jobs: PreviewJob[] = [];
  private readonly activation: PreviewJob[] = [];

  add(job: PreviewJob): void { this.jobs.push(job); }
  get size(): number { return this.jobs.length; }
  get activeCount(): number { return this.activation.length; }

  setVisible(job: PreviewJob, visible: boolean): void {
    if (job.visible === visible) return;
    job.visible = visible;
    job.dirty = visible;
    if (!visible) this.deactivate(job);
  }

  /** Наведение или focus: кадр рисуется сразу, шаги идут по интервалу. */
  activate(job: PreviewJob, now: number): void {
    if (!job.visible || job.active) return;
    while (this.activation.length >= MAX_ACTIVE_PREVIEWS) this.deactivate(this.activation[0]);
    job.active = true;
    job.dirty = false;
    job.nextDue = now + PREVIEW_INTERVAL_MS;
    this.activation.push(job);
    job.paint();
  }

  deactivate(job: PreviewJob): void {
    if (!job.active) return;
    job.active = false;
    const index = this.activation.indexOf(job);
    if (index >= 0) this.activation.splice(index, 1);
  }

  /** @returns сколько превью нарисовано за этот кадр. */
  tick(now: number): number {
    let painted = 0;
    for (const job of this.jobs) {
      if (!job.visible) continue;
      if (!job.active) {
        if (!job.dirty) continue;
        job.dirty = false;
        job.paint();
        painted++;
        continue;
      }
      if (now < job.nextDue) continue;
      job.nextDue = now + PREVIEW_INTERVAL_MS;
      job.advance(PREVIEW_INTERVAL_MS / 1000);
      job.paint();
      painted++;
    }
    return painted;
  }
}
