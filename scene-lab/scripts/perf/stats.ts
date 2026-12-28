export interface Summary {
  count: number;
  min: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export interface LongTask { start: number; duration: number }

export interface Viewport { width: number; height: number }

export interface SessionMeta {
  revision: string;
  startedAt: string;
  chrome: string;
  platform: string;
  viewport: Viewport;
  gpu: string | null;
  jsHeapBytes: number | null;
}

export interface Session {
  scenario: string;
  repeat: number;
  meta: SessionMeta;
  frames: number[];
  longTasks: LongTask[];
  longTasksSupported: boolean;
}

export interface LoadResource {
  name: string;
  transferSize: number;
  encodedBodySize: number;
  decodedBodySize: number;
  duration: number;
  startTime: number;
}

export interface LoadMeasurement {
  profile: 'cold' | 'warm';
  readyMs: number;
  domContentLoadedMs: number;
  loadMs: number;
  resources: LoadResource[];
  totalRequests: number;
  rgbEstimateBytes: number | null;
  jsHeapBytes: number | null;
}

export interface RepeatSummary {
  repeat: number;
  frames: number;
  seconds: number;
  frame: Summary;
}

export interface ScenarioSummary {
  scenario: string;
  repeats: number;
  frames: number;
  byRepeat: RepeatSummary[];
  p95Median: number;
  p99Median: number;
  p95Min: number;
  p95Max: number;
  longTasks: number;
  maxLongTask: number;
}

export function hasTakenDamage(health: string | null | undefined): boolean {
  const match = health?.match(/^\s*(\d+)\s*\/\s*(\d+)\s*$/);
  return !!match && Number(match[1]) < Number(match[2]);
}

export function percentile(sortedAscending: number[], p: number): number {
  if (!sortedAscending.length) throw new RangeError('Cannot take a percentile of an empty sample.');
  if (!Number.isFinite(p) || p < 0 || p > 100) throw new RangeError(`Percentile must be within 0..100, got ${p}.`);
  const rank = Math.max(1, Math.ceil(p / 100 * sortedAscending.length));
  return sortedAscending[rank - 1];
}

export function summarize(values: number[]): Summary {
  if (!values.length) throw new RangeError('Cannot summarize an empty sample.');
  for (const value of values) if (!Number.isFinite(value)) throw new TypeError(`Sample contains a non-finite value: ${value}.`);
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    count: sorted.length, min: sorted[0], mean: sum / sorted.length,
    p50: percentile(sorted, 50), p95: percentile(sorted, 95), p99: percentile(sorted, 99), max: sorted[sorted.length - 1],
  };
}

export function frameIntervals(timestamps: number[], from = -Infinity, to = Infinity): number[] {
  if (Number.isNaN(from) || Number.isNaN(to) || from === Number.POSITIVE_INFINITY || to === Number.NEGATIVE_INFINITY || to <= from) throw new RangeError('Frame window must be an ascending finite range.');
  if (!timestamps.length) throw new RangeError('Frame capture is empty.');
  for (const timestamp of timestamps) if (!Number.isFinite(timestamp)) throw new TypeError(`Frame timestamp is not finite: ${timestamp}.`);
  for (let i = 1; i < timestamps.length; i++) {
    if (timestamps[i] <= timestamps[i - 1]) throw new RangeError(`Frame timestamps must increase strictly (index ${i}).`);
  }
  const window = timestamps.filter(timestamp => timestamp >= from && timestamp <= to);
  const intervals: number[] = [];
  for (let i = 1; i < window.length; i++) intervals.push(window[i] === undefined ? NaN : window[i] - window[i - 1]);
  if (!intervals.length) throw new RangeError('Frame window contains fewer than two callbacks.');
  return intervals;
}

function assertText(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`Metadata field "${field}" must be a non-empty string.`);
}

function assertFiniteNumber(value: unknown, field: string, minimum = 0): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${field} must be a finite number.`);
  if (value < minimum) throw new RangeError(`${field} must be >= ${minimum}.`);
}

export function validateSession(session: Session): void {
  assertText(session.scenario, 'scenario');
  assertFiniteNumber(session.repeat, 'repeat', 1);
  const meta = session.meta;
  if (!meta || typeof meta !== 'object') throw new TypeError('Session metadata is missing.');
  if (!/^[0-9a-f]{40}$/i.test(meta.revision)) throw new TypeError('Revision must be a full 40-character git hash.');
  assertText(meta.startedAt, 'startedAt');
  if (Number.isNaN(Date.parse(meta.startedAt))) throw new TypeError('startedAt must be an ISO timestamp.');
  assertText(meta.chrome, 'chrome');
  assertText(meta.platform, 'platform');
  if (!meta.viewport) throw new TypeError('Viewport is missing.');
  assertFiniteNumber(meta.viewport.width, 'viewport.width', 1);
  assertFiniteNumber(meta.viewport.height, 'viewport.height', 1);
  if (meta.gpu !== null) assertText(meta.gpu, 'gpu');
  if (meta.jsHeapBytes !== null) assertFiniteNumber(meta.jsHeapBytes, 'jsHeapBytes', 0);
  if (!Array.isArray(session.frames)) throw new TypeError('frames must be an array.');
  if (session.frames.length < 10) throw new RangeError(`At least 10 frame timestamps are required, got ${session.frames.length}.`);
  if (typeof session.longTasksSupported !== 'boolean') throw new TypeError('longTasksSupported must be a boolean.');
  if (!Array.isArray(session.longTasks)) throw new TypeError('longTasks must be an array.');
  for (const task of session.longTasks) {
    assertFiniteNumber(task.start, 'longTask.start', 0);
    assertFiniteNumber(task.duration, 'longTask.duration', 0);
  }
  if (session.longTasks.length && !session.longTasksSupported) throw new TypeError('Long tasks were recorded although the API was reported as unsupported.');
}

export function validateLoad(load: LoadMeasurement): void {
  if (load.profile !== 'cold' && load.profile !== 'warm') throw new TypeError('Load profile must be "cold" or "warm".');
  assertFiniteNumber(load.readyMs, 'readyMs', 0.001);
  assertFiniteNumber(load.domContentLoadedMs, 'domContentLoadedMs', 0);
  assertFiniteNumber(load.loadMs, 'loadMs', 0);
  assertFiniteNumber(load.totalRequests, 'totalRequests', 1);
  if (!Array.isArray(load.resources) || !load.resources.length) throw new RangeError('Load captured no art resources.');
  for (const resource of load.resources) {
    assertText(resource.name, 'resource.name');
    assertFiniteNumber(resource.transferSize, 'resource.transferSize', 0);
    assertFiniteNumber(resource.encodedBodySize, 'resource.encodedBodySize', 0);
    assertFiniteNumber(resource.decodedBodySize, 'resource.decodedBodySize', 0);
    assertFiniteNumber(resource.duration, 'resource.duration', 0);
    assertFiniteNumber(resource.startTime, 'resource.startTime', 0);
  }
  if (load.rgbEstimateBytes !== null) assertFiniteNumber(load.rgbEstimateBytes, 'rgbEstimateBytes', 1);
  if (load.jsHeapBytes !== null) assertFiniteNumber(load.jsHeapBytes, 'jsHeapBytes', 1);
}

export function summarizeSession(session: Session): RepeatSummary {
  validateSession(session);
  const intervals = frameIntervals(session.frames);
  const frames = summarize(intervals);
  return { repeat: session.repeat, frames: intervals.length, seconds: intervals.reduce((total, value) => total + value, 0) / 1000, frame: frames };
}

export function aggregateSessions(sessions: Session[]): ScenarioSummary[] {
  if (!sessions.length) throw new RangeError('No sessions to aggregate.');
  const groups = new Map<string, Session[]>();
  for (const session of sessions) {
    const list = groups.get(session.scenario) ?? [];
    list.push(session);
    groups.set(session.scenario, list);
  }
  const result: ScenarioSummary[] = [];
  for (const [scenario, list] of groups) {
    list.sort((a, b) => a.repeat - b.repeat);
    const repeats = list.map(summarizeSession);
    const p95 = repeats.map(repeat => repeat.frame.p95).sort((a, b) => a - b);
    const p99 = repeats.map(repeat => repeat.frame.p99).sort((a, b) => a - b);
    const longTasks = list.reduce((total, session) => total + session.longTasks.length, 0);
    const maxLongTask = list.reduce((max, session) => Math.max(max, ...session.longTasks.map(task => task.duration)), 0);
    result.push({
      scenario, repeats: repeats.length, frames: repeats.reduce((total, repeat) => total + repeat.frames, 0),
      byRepeat: repeats, p95Median: percentile(p95, 50), p99Median: percentile(p99, 50), p95Min: p95[0], p95Max: p95[p95.length - 1],
      longTasks, maxLongTask,
    });
  }
  return result;
}
