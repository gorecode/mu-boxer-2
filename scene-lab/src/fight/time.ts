import { combatData } from './combat-data.ts';

export const SIMULATION_HZ = combatData.simulationHz;
export const STEP_SECONDS = 1 / SIMULATION_HZ;
export const MAX_FRAME_SECONDS = .1;
export const MAX_STEP_SECONDS = .05;

export function frameSeconds(nowMilliseconds: number, previousMilliseconds: number): number {
  if (!previousMilliseconds || !Number.isFinite(nowMilliseconds) || !Number.isFinite(previousMilliseconds)) return 0;
  return Math.max(0, Math.min(MAX_FRAME_SECONDS, (nowMilliseconds - previousMilliseconds) / 1000));
}

export function validateStep(dt: number): void {
  if (!Number.isFinite(dt) || dt < 0 || dt > MAX_STEP_SECONDS) throw new RangeError('Fight step must be between 0 and 50 ms');
}

type Step = (seconds: number, tick: number) => boolean | void;

/** Drives simulation ticks; fight, hitstop and presentation clocks remain separate. */
export class FixedStepDriver {
  private accumulator = 0;
  private count = 0;
  get ticks(): number { return this.count; }
  get remainder(): number { return this.accumulator; }
  reset(): void { this.accumulator = 0; }
  step(run: Step): boolean {
    const proceed = run(STEP_SECONDS, this.count) !== false;
    this.count++;
    if (!proceed) this.reset();
    return proceed;
  }
  advance(elapsed: number, run: Step, { active = true, speed = 1 } = {}): number {
    if (!Number.isFinite(elapsed) || elapsed < 0 || !Number.isFinite(speed) || speed <= 0 || speed > 1) throw new RangeError('Invalid simulation clock');
    if (!active) { this.reset(); return 0; }
    this.accumulator += Math.min(MAX_FRAME_SECONDS, elapsed) * speed;
    const before = this.count;
    while (this.accumulator >= STEP_SECONDS) {
      this.accumulator -= STEP_SECONDS;
      if (!this.step(run)) break;
    }
    return this.count - before;
  }
}
