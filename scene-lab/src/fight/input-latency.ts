import { boxerPose, spriteSelection } from './boxer-animation.ts';
import type { MoveCatalog } from './moves.ts';
import type { FighterView } from './types.ts';

/**
 * Opt-in input-to-draw latency records for the browser fight.
 *
 * Boundaries: a device receipt time (keydown handler / pointerdown / gamepad
 * poll), the model sample time (`device.input()`), the recognized action start
 * after `FightSession.stepFrame`, and the end of the first renderer draw whose
 * drawn boxer selection differs from the last draw before the receipt. The last
 * point is JavaScript draw completion, not a physical photon.
 *
 * Attribution (report schema v2): the input hook stamps every attack receipt
 * with a stable diagnostic `trace` id that rides the `FightInput` event into
 * the command source. Each model step reports which traced requests it
 * buffered, queued, replaced, blocked or dropped and which trace started the
 * action, so `visible` latency is measured only for the press that actually
 * produced the action. Without a consumption report the recorder attributes a
 * started action only when exactly one sampled episode is pending; ambiguous
 * cases stay pending and expire explicitly instead of becoming a latency.
 */

export type LatencySource = 'keyboard' | 'touch' | 'pad';
/** Why a press did or did not produce a visible, attributable draw. */
export type LatencyOutcome = 'pending' | 'visible' | 'refused' | 'replaced' | 'blocked' | 'dropped' | 'no-action' | 'no-draw' | 'cancelled' | 'invalid';
/** Fight state at the model sample; expected waits are recorded instead of being mixed into input loss. */
export type LatencyCondition = 'ready' | 'action' | 'stunned' | 'hitstop' | 'reaction';

export interface LatencyPress {
  source: LatencySource;
  /** Requested input: `light`, `heavy`, `leadKick`, `rearKick` or a direct attack name. */
  request: string;
  /** Monotonic receipt time from the event handler or pad poll. */
  at: number;
  /** Browser event time stamp for time-origin validation; only keyboard and pointer events have one. */
  eventAt?: number;
  /** Diagnostic id assigned by the input hook; the model echoes it back in the consumption report. */
  trace?: number;
}

/** The boxer drawing of one completed renderer draw. */
export interface DrawnPlayer {
  /** Drawn `category:index`, exactly what the sprite selection resolved to. */
  selection: string;
  action: string | null;
  pose: number;
  x: number;
  y: number;
}

/** How one model step disposed every traced press; produced by the command source, read by the recorder. */
export interface InputTraceReport {
  /** Trace held in the input buffer after the step; null when the buffer is empty or untraced. */
  buffered: number | null;
  /** Traces queued for the chain after the step, oldest first. */
  queue: readonly number[];
  /** Trace whose request started the player action in this step; null when no traced request started. */
  started: number | null;
  /** Traces whose buffered request a newer request replaced in this step. */
  replaced: readonly number[];
  /** Traces skipped because block was held. */
  blocked: readonly number[];
  /** Traces discarded before starting, with the concrete cause. */
  dropped: readonly { trace: number; reason: string }[];
}

export interface LatencyEpisode {
  id: number;
  /** Diagnostic trace id echoed by the model; null for recorder-only samples without an input hook. */
  trace: number | null;
  label: string;
  source: LatencySource;
  request: string;
  condition: LatencyCondition | null;
  receivedAt: number;
  eventAt: number | null;
  sampledAt: number | null;
  actionAt: number | null;
  visibleAt: number | null;
  action: string | null;
  reference: string | null;
  drawn: string | null;
  outcome: LatencyOutcome;
  reason: string | null;
  /** receipt → model sample, ms. */
  queueMs: number | null;
  /** model sample → recognized action start, ms. */
  recognitionMs: number | null;
  /** action start → first draw with a changed boxer selection, ms. */
  drawMs: number | null;
  /** receipt → first draw with a changed boxer selection, ms. */
  totalMs: number | null;
  /** Event time stamp relative to the handler receipt, ms; same time origin expected. */
  eventDeltaMs: number | null;
}

export interface LatencySnapshot {
  capturedAt: number;
  counts: Record<LatencyOutcome, number>;
  episodes: LatencyEpisode[];
}

export interface LatencyStats { n: number; min: number; median: number; p95: number; max: number }

export interface LatencyGroup {
  label: string;
  counts: Record<LatencyOutcome, number>;
  conditions: Record<string, number>;
  actions: Record<string, number>;
  total: LatencyStats | null;
  queue: LatencyStats | null;
  recognition: LatencyStats | null;
  draw: LatencyStats | null;
  eventDelta: LatencyStats | null;
}

export interface LatencyRecorderOptions {
  /** Reads the external opt-in flag; false means no press is recorded at all. */
  active: () => boolean;
  /** Copied into the episode at receipt, so a later scenario change cannot relabel old samples. */
  label: () => string;
  /** Pending episodes older than this expire explicitly in `snapshot`, never as a zero latency. */
  expireMs?: number;
}

export interface LatencyRecorder {
  enabled(): boolean;
  press(press: LatencyPress): void;
  /** Closes a receipt the device input queue refused; it never reached the model. */
  refuse(trace: number | undefined, reason: string, at: number): void;
  sample(at: number, condition: LatencyCondition): void;
  /** `consumption` is the command source report for this step; without it attribution falls back to a single pending candidate. */
  step(at: number, action: string | null, started: boolean, consumption?: InputTraceReport): void;
  draw(at: number, player: DrawnPlayer): void;
  cancel(reason: string, at: number): void;
  snapshot(at: number): LatencySnapshot;
}

interface Episode extends LatencyEpisode { closed: boolean; lastAt: number }

const OUTCOMES: readonly LatencyOutcome[] = ['pending', 'visible', 'refused', 'replaced', 'blocked', 'dropped', 'no-action', 'no-draw', 'cancelled', 'invalid'];
const EVENT_TIME_ORIGIN_TOLERANCE_MS = 1000;

function counts(): Record<LatencyOutcome, number> {
  return Object.fromEntries(OUTCOMES.map(outcome => [outcome, 0])) as Record<LatencyOutcome, number>;
}

function finalize(episode: Episode, outcome: LatencyOutcome, reason: string | null): void {
  episode.outcome = outcome;
  episode.reason = reason;
  episode.closed = true;
  if (outcome !== 'visible') return;
  const { receivedAt, sampledAt, actionAt, visibleAt } = episode;
  if (Number.isFinite(receivedAt) && sampledAt !== null && Number.isFinite(sampledAt) &&
    actionAt !== null && Number.isFinite(actionAt) && visibleAt !== null && Number.isFinite(visibleAt) &&
    sampledAt >= receivedAt && actionAt >= sampledAt && visibleAt >= actionAt) {
    episode.queueMs = sampledAt - receivedAt;
    episode.recognitionMs = actionAt - sampledAt;
    episode.drawMs = visibleAt - actionAt;
    episode.totalMs = visibleAt - receivedAt;
  } else {
    episode.outcome = 'invalid';
    episode.reason = 'non-monotonic';
  }
}

function copy(episode: Episode): LatencyEpisode {
  return {
    id: episode.id, trace: episode.trace, label: episode.label, source: episode.source, request: episode.request,
    condition: episode.condition, receivedAt: episode.receivedAt, eventAt: episode.eventAt,
    sampledAt: episode.sampledAt, actionAt: episode.actionAt, visibleAt: episode.visibleAt,
    action: episode.action, reference: episode.reference, drawn: episode.drawn,
    outcome: episode.outcome, reason: episode.reason,
    queueMs: episode.queueMs, recognitionMs: episode.recognitionMs, drawMs: episode.drawMs,
    totalMs: episode.totalMs, eventDeltaMs: episode.eventDeltaMs,
  };
}

/** The boxer drawing of the current fight state, shared with the acceptance tests. */
export function playerDraw(fighter: FighterView, catalog: MoveCatalog): DrawnPlayer {
  const selection = spriteSelection(fighter, false, false, catalog);
  return {
    selection: `${selection.category}:${selection.index}`,
    action: fighter.action?.kind ?? null,
    pose: boxerPose(fighter, catalog),
    x: fighter.x, y: fighter.y,
  };
}

export function createLatencyRecorder(options: LatencyRecorderOptions): LatencyRecorder {
  const expireMs = Number.isFinite(options.expireMs) && options.expireMs! > 0 ? options.expireMs! : 2000;
  const episodes: Episode[] = [];
  let nextId = 1;
  let lastDraw: DrawnPlayer | null = null;

  function pending(): Episode[] { return episodes.filter(episode => !episode.closed); }
  function invalidAtStart(at: number): boolean { return !Number.isFinite(at) || at < 0; }
  /** Device trace ids are independent of episode ids: match the stored receipt trace. */
  function byTrace(trace: number): Episode | undefined { return episodes.find(episode => episode.trace === trace && !episode.closed); }

  function invalidateOpen(reason: string): void {
    for (const episode of pending()) if (!episode.closed) finalize(episode, 'invalid', reason);
  }

  function startAction(episode: Episode, action: string | null, at: number): void {
    if (episode.sampledAt !== null && at < episode.sampledAt) { finalize(episode, 'invalid', 'action-before-sample'); return; }
    episode.action = action; episode.actionAt = at; episode.lastAt = at;
  }

  return {
    enabled(): boolean { return options.active(); },

    press(press: LatencyPress): void {
      if (!options.active()) return;
      const trace = press.trace !== undefined && Number.isInteger(press.trace) && press.trace > 0 ? press.trace : null;
      const eventAt = press.eventAt !== undefined && Number.isFinite(press.eventAt) && press.eventAt! >= 0 ? press.eventAt! : null;
      const eventDelta = eventAt !== null && Number.isFinite(press.at) ? eventAt - press.at : null;
      const episode: Episode = {
        id: nextId++, trace, label: options.label(), source: press.source, request: press.request,
        condition: null, receivedAt: press.at, eventAt, sampledAt: null, actionAt: null, visibleAt: null,
        action: null, reference: lastDraw?.selection ?? null, drawn: null,
        outcome: 'pending', reason: null, queueMs: null, recognitionMs: null, drawMs: null, totalMs: null,
        eventDeltaMs: eventDelta, closed: false, lastAt: Number.isFinite(press.at) ? press.at : 0,
      };
      if (eventDelta !== null && Math.abs(eventDelta) > EVENT_TIME_ORIGIN_TOLERANCE_MS) {
        finalize(episode, 'invalid', 'time-origin');
      }
      episodes.push(episode);
      if (invalidAtStart(press.at)) finalize(episode, 'invalid', 'receipt-time');
    },

    refuse(trace: number | undefined, reason: string, at: number): void {
      if (trace === undefined) return;
      const episode = byTrace(trace);
      if (!episode) return;
      episode.lastAt = Math.max(episode.lastAt, Number.isFinite(at) ? at : episode.lastAt);
      finalize(episode, 'refused', reason);
    },

    sample(at: number, condition: LatencyCondition): void {
      if (invalidAtStart(at)) { invalidateOpen('sample-time'); return; }
      for (const episode of pending()) {
        if (episode.sampledAt !== null) continue;
        if (at < episode.receivedAt) { finalize(episode, 'invalid', 'sample-before-receipt'); continue; }
        episode.sampledAt = at; episode.condition = condition; episode.lastAt = at;
      }
    },

    step(at: number, action: string | null, started: boolean, consumption?: InputTraceReport): void {
      if (invalidAtStart(at)) return;
      const report = consumption ?? null;
      if (report) {
        for (const trace of report.blocked) {
          const episode = byTrace(trace);
          if (episode) finalize(episode, 'blocked', 'blocked');
        }
        for (const trace of report.replaced) {
          const episode = byTrace(trace);
          if (episode) finalize(episode, 'replaced', 'buffer-replaced');
        }
        for (const drop of report.dropped) {
          const episode = byTrace(drop.trace);
          if (episode) finalize(episode, drop.reason === 'buffer-expired' ? 'no-action' : 'dropped', drop.reason);
        }
      }
      const starting = report && report.started !== null ? report.started : null;
      if (starting !== null || started && !!action) {
        // A newer action start ends the previous startup before any changed drawing.
        for (const episode of pending()) if (episode.actionAt !== null) finalize(episode, 'no-draw', 'next-action');
      }
      if (report) {
        if (starting !== null) {
          const episode = byTrace(starting);
          if (episode && episode.actionAt === null && episode.sampledAt !== null) startAction(episode, action, at);
        }
        // A traced request absent from the report can never start anymore.
        const live = new Set<number>(report.queue);
        if (report.buffered !== null) live.add(report.buffered);
        if (report.started !== null) live.add(report.started);
        for (const episode of pending()) {
          if (episode.actionAt !== null || episode.trace === null || live.has(episode.trace)) continue;
          finalize(episode, 'dropped', 'input-cleared');
        }
      } else if (started && !!action) {
        // Without a consumption report only one unambiguous candidate may receive the action.
        const candidates = pending().filter(entry => entry.sampledAt !== null && entry.actionAt === null);
        if (candidates.length === 1) startAction(candidates[0]!, action, at);
      }
    },

    draw(at: number, player: DrawnPlayer): void {
      if (invalidAtStart(at)) { invalidateOpen('draw-time'); return; }
      lastDraw = player;
      for (const episode of pending()) {
        if (episode.actionAt === null) continue;
        if (player.action !== episode.action) { finalize(episode, 'no-draw', 'action-ended'); continue; }
        if (episode.reference === null) { finalize(episode, 'invalid', 'no-reference'); continue; }
        if (player.selection === episode.reference) continue;
        episode.visibleAt = at; episode.drawn = player.selection; episode.lastAt = at;
        finalize(episode, 'visible', null);
      }
    },

    cancel(reason: string, at: number): void {
      for (const episode of pending()) {
        if (episode.actionAt !== null) episode.lastAt = Math.max(episode.lastAt, Number.isFinite(at) ? at : episode.lastAt);
        finalize(episode, 'cancelled', reason);
      }
    },

    snapshot(at: number): LatencySnapshot {
      const now = Number.isFinite(at) ? at : 0;
      for (const episode of pending()) {
        if (now - episode.lastAt > expireMs) {
          finalize(episode, episode.actionAt === null ? 'no-action' : 'no-draw', 'expired');
        }
      }
      const result = counts();
      for (const episode of episodes) result[episode.outcome] += 1;
      return { capturedAt: now, counts: result, episodes: episodes.map(copy) };
    },
  };
}

/** Nearest-rank percentile over finite numbers; `null` for an empty sample. */
export function percentile(values: readonly number[], p: number): number | null {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const rank = Math.max(1, Math.min(sorted.length, Math.ceil(p / 100 * sorted.length)));
  return sorted[rank - 1];
}

function stats(values: readonly number[]): LatencyStats | null {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return null;
  return { n: finite.length, min: Math.min(...finite), median: percentile(finite, 50)!, p95: percentile(finite, 95)!, max: Math.max(...finite) };
}

/** Groups samples by label; only `visible` episodes contribute to the latency percentiles. */
export function summarizeLatency(episodes: readonly LatencyEpisode[]): LatencyGroup[] {
  const groups = new Map<string, LatencyGroup>();
  for (const episode of episodes) {
    let group = groups.get(episode.label);
    if (!group) {
      group = { label: episode.label, counts: counts(), conditions: {}, actions: {}, total: null, queue: null, recognition: null, draw: null, eventDelta: null };
      groups.set(episode.label, group);
    }
    group.counts[episode.outcome] += 1;
    if (episode.condition) group.conditions[episode.condition] = (group.conditions[episode.condition] ?? 0) + 1;
    if (episode.action) group.actions[episode.action] = (group.actions[episode.action] ?? 0) + 1;
  }
  for (const [label, group] of groups) {
    const visible = episodes.filter(episode => episode.label === label && episode.outcome === 'visible');
    group.total = stats(visible.map(episode => episode.totalMs!));
    group.queue = stats(visible.map(episode => episode.queueMs!));
    group.recognition = stats(visible.map(episode => episode.recognitionMs!));
    group.draw = stats(visible.map(episode => episode.drawMs!));
    group.eventDelta = stats(visible.map(episode => episode.eventDeltaMs).filter((value): value is number => value !== null));
  }
  return [...groups.values()];
}

/** True when the event time stamp and receipt time plausibly share a time origin. */
export function sameTimeOrigin(eventAt: number, receivedAt: number): boolean {
  return Number.isFinite(eventAt) && Number.isFinite(receivedAt) && Math.abs(eventAt - receivedAt) <= EVENT_TIME_ORIGIN_TOLERANCE_MS;
}
