/**
 * Fight-clock contract of the #481 dash evidence (#489): every sampled fighting
 * frame carries a finite simulation time, nondecreasing inside its round, with
 * equal neighbours allowed while hitstop holds the model. A frame without a
 * usable clock is reported as `missing`/`invalid`, never as a silent null time.
 */

export interface SampledFrame {
  readonly phase?: unknown;
  /** Simulation seconds of one fighting frame, absent when the host exposed no usable clock. */
  readonly t?: unknown;
  /** Raw diagnostic value when `t` could not be read, so the failure names what the page exposed. */
  readonly clock?: unknown;
  readonly [key: string]: unknown;
}

export interface ClockProblem {
  readonly reason: 'missing' | 'invalid' | 'decreased';
  readonly index: number;
  readonly phase: string;
  readonly round: number;
  readonly value?: number;
  readonly previous?: number;
  readonly clock?: unknown;
}

export interface ClockSegment {
  readonly round: number;
  readonly frames: number;
  readonly startTime: number;
  readonly endTime: number;
}

export interface ClockCheck {
  readonly frames: number;
  readonly segments: readonly ClockSegment[];
  readonly problems: readonly ClockProblem[];
}

/** Phases that separate rounds: a new countdown (or a result/menu) resets the clock. */
const ROUND_BREAKS = new Set(['menu', 'countdown', 'win', 'loss', 'draw']);

function readTime(frame: SampledFrame): { time: number } | { problem: 'missing' | 'invalid' } {
  if (typeof frame.t === 'number') return Number.isFinite(frame.t) ? { time: frame.t } : { problem: 'invalid' };
  const raw = 'clock' in frame ? frame.clock : frame.t;
  if (raw === undefined || raw === null || raw === '') return { problem: 'missing' };
  const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  return Number.isFinite(parsed) ? { time: parsed } : { problem: 'invalid' };
}

export function checkFightClock(frames: readonly SampledFrame[]): ClockCheck {
  const problems: ClockProblem[] = [];
  const segments: ClockSegment[] = [];
  let round = 0;
  let inRound = false;
  let fightingFrames = 0;
  let previous: number | null = null;
  let segmentStart: number | null = null;
  let segmentEnd: number | null = null;
  let segmentFrames = 0;

  const closeSegment = (): void => {
    if (segmentStart !== null && segmentEnd !== null) {
      segments.push({ round, frames: segmentFrames, startTime: segmentStart, endTime: segmentEnd });
    }
    inRound = false;
    previous = null;
    segmentStart = null;
    segmentEnd = null;
    segmentFrames = 0;
  };

  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index]!;
    const phase = typeof frame.phase === 'string' ? frame.phase : '';
    if (ROUND_BREAKS.has(phase)) {
      if (inRound) closeSegment();
      continue;
    }
    if (phase !== 'fighting') continue;
    fightingFrames += 1;
    if (!inRound) {
      round += 1;
      inRound = true;
      segmentFrames = 0;
      segmentStart = null;
      segmentEnd = null;
    }
    segmentFrames += 1;
    const clock = readTime(frame);
    if ('problem' in clock) {
      problems.push({
        reason: clock.problem, index, phase, round,
        ...(('clock' in frame && frame.clock !== undefined) ? { clock: frame.clock } : {}),
      });
      continue;
    }
    if (previous !== null && clock.time < previous) {
      problems.push({ reason: 'decreased', index, phase, round, value: clock.time, previous });
    }
    previous = clock.time;
    if (segmentStart === null) segmentStart = clock.time;
    segmentEnd = clock.time;
  }
  closeSegment();
  return { frames: fightingFrames, segments, problems };
}
