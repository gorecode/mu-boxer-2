/**
 * Evidence contract of the #481 dash capture (#488): every dash record carries the
 * player's response and the observed outcome, and each route must show two separate
 * examples — a watched, gain-positive medium crossing left alone and a punished
 * attempt the Boxer actually caught. A missing example is an incomplete capture with
 * a nonzero exit, never a successful run.
 *
 * The classification is pure and frame-derived: dash boundaries, gaps, gain, sides and
 * outcomes come from the sampled `data-*` frames. The drive only supplies the response
 * it gave each dash (watch or punish), so the summary and the frame records cannot drift.
 * The medium band compares the distance measured from the dash-start frame coordinates;
 * rounding to whole pixels happens for display only, after the classification (#525).
 * The side change, the gap after the dash and the catch placement are read only from an
 * outcome frame that carries both finite positions; any other outcome frame stays in the
 * record unclassified and makes the route incomplete (#526).
 */
import { checkFightClock, type ClockCheck } from './dash-clock.ts';

/** Shared arena/dash numbers of the evidence contract. */
export const DASH_ARENA = {
  minX: 215,
  maxX: 1385,
  clearance: 150,
  closeGap: 260,
  maxGap: 340,
} as const;

/** One rendered fighting frame as the capture samples it. */
export interface DashFrame {
  readonly phase?: unknown;
  /** Simulation seconds of a fighting frame. */
  readonly t?: unknown;
  readonly px?: unknown;
  readonly wx?: unknown;
  readonly pAct?: unknown;
  readonly wDash?: unknown;
  readonly wReact?: unknown;
  readonly [key: string]: unknown;
}

/** What the drive did about a dash: leave it alone or answer it with a punish input. */
export type DashResponse = 'watch' | 'punish';
/** `unclassified`: the outcome frame carried no finite positions, so it supports neither example (#526). */
export type DashOutcome = 'caught' | 'finished' | 'unfinished' | 'unclassified';
export type CatchTiming = 'before-swap' | 'after-swap';

/** The positional verdict the Worker's own space-gain check makes for a crossing. */
export function dashGain(px: number, wx: number): { dir: number; gain: boolean; landing: number } {
  const dir = Math.sign(px - wx) || 1;
  const landing = px + dir * DASH_ARENA.clearance;
  const behindBefore = dir > 0 ? wx - DASH_ARENA.minX : DASH_ARENA.maxX - wx;
  const behindAfter = dir > 0 ? DASH_ARENA.maxX - landing : landing - DASH_ARENA.minX;
  return { dir, gain: behindAfter > behindBefore, landing };
}

export interface DashRecord {
  readonly n: number;
  readonly startTime: number | null;
  readonly endTime: number | null;
  /** The start distance rounded for display; the band check reads `rawGap` instead. */
  readonly gap: number;
  /** The start distance measured from the dash-start frame coordinates; the band check compares this. */
  readonly rawGap: number;
  readonly px: number;
  readonly wx: number;
  readonly gainPositive: boolean;
  readonly landing: number;
  /** The drive's answer; `null` when the response count could not be matched. */
  readonly response: DashResponse | null;
  readonly outcome: DashOutcome;
  readonly workerReaction: string;
  /** The side state read from the outcome frame; `null` when that frame carried no finite positions. */
  readonly sidesSwapped: boolean | null;
  /** Where the observed catch fell relative to the side change, `null` when nothing was caught or the outcome frame had no positions. */
  readonly catchTiming: CatchTiming | null;
  /** The distance between the fighters on the outcome frame; `null` when that frame carried no finite positions. */
  readonly gapAfter: number | null;
  /** Player actions observed from the dash-start frame through the outcome frame, in order. */
  readonly playerActions: readonly string[];
  readonly shot?: { readonly start?: string; readonly outcome?: string };
}

export type RouteProblemCode =
  | 'missing-watched-crossing'
  | 'missing-interrupted-attempt'
  | 'unfinished-dash'
  | 'response-count-mismatch'
  | 'missing-time'
  | 'missing-position'
  | 'missing-end-position'
  | 'clock'
  | 'attempt-error';

export interface RouteProblem {
  readonly code: RouteProblemCode;
  readonly detail: string;
}

export interface RouteEvidence {
  readonly status: 'complete' | 'incomplete';
  readonly dashes: readonly DashRecord[];
  readonly crossing: DashRecord | null;
  readonly caught: DashRecord | null;
  readonly problems: readonly RouteProblem[];
  readonly clock: ClockCheck;
}

export interface CaptureSummary {
  readonly status: 'complete' | 'incomplete';
  readonly exitCode: 0 | 1;
  readonly arena: typeof DASH_ARENA;
  readonly story: RouteEvidence;
  readonly versus: RouteEvidence;
}

const number = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const time = (frame: DashFrame): number | null => number(frame.t);
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const dashing = (frame: DashFrame): boolean => text(frame.wDash).length > 0;
/** A measured distance as the report shows it: float noise trimmed, never rounded into the band. */
const measured = (value: number): string => String(Number(value.toFixed(6)));
/** Position fields an outcome frame must carry before any placement can be read from it. */
const END_POSITION_FIELDS = ['px', 'wx'] as const;
/** The outcome frame's position fields that are absent or not finite, by name (#526). */
function missingEndPositions(frame: DashFrame): string[] {
  return END_POSITION_FIELDS.filter(field => number(frame[field]) === null);
}

interface OpenDash {
  readonly start: DashFrame;
  readonly px: number;
  readonly wx: number;
  readonly dir: number;
  readonly actions: string[];
}

function finishDash(n: number, open: OpenDash, end: DashFrame | null): DashRecord {
  const startTime = time(open.start);
  const endTime = end === null ? null : time(end);
  const endPx = end === null ? null : number(end.px);
  const endWx = end === null ? null : number(end.wx);
  // Both end coordinates decide the side change and the gap after the dash (#526): a
  // frame without them supports no placement, so nothing is classified from it.
  const positioned = endPx !== null && endWx !== null;
  const endDir = positioned ? Math.sign(endPx - endWx) : 0;
  const sidesSwapped = positioned && endDir !== 0 && endDir !== open.dir;
  const gapAfter = positioned ? Math.round(Math.abs(endPx - endWx)) : null;
  const caught = end !== null && text(end.wReact).length > 0;
  const outcome: DashOutcome = end === null ? 'unfinished' : !positioned ? 'unclassified' : caught ? 'caught' : 'finished';
  const gain = dashGain(open.px, open.wx);
  return {
    n,
    startTime,
    endTime,
    gap: Math.round(Math.abs(open.px - open.wx)),
    rawGap: Math.abs(open.px - open.wx),
    px: Math.round(open.px),
    wx: Math.round(open.wx),
    gainPositive: gain.gain,
    landing: Math.round(gain.landing),
    response: null,
    outcome,
    workerReaction: end === null ? '' : text(end.wReact),
    sidesSwapped: positioned ? sidesSwapped : null,
    catchTiming: outcome === 'caught' ? sidesSwapped ? 'after-swap' : 'before-swap' : null,
    gapAfter,
    playerActions: open.actions,
  };
}

/**
 * Derives every dash from the frame log and pairs the dashes with the drive's
 * responses by order. A number mismatch, an unclosed dash or a malformed frame is
 * reported instead of silently accepted.
 */
export function classifyDashes(
  frames: readonly DashFrame[],
  responses: readonly DashResponse[],
): { dashes: DashRecord[]; problems: RouteProblem[] } {
  const dashes: DashRecord[] = [];
  const problems: RouteProblem[] = [];
  let open: OpenDash | null = null;

  const close = (end: DashFrame | null, problemCode?: RouteProblemCode, detail?: string): void => {
    if (problemCode && detail) problems.push({ code: problemCode, detail });
    if (!open) return;
    if (end !== null && time(end) === null) {
      problems.push({ code: 'missing-time', detail: `dash #${dashes.length + 1} ended without a finite clock` });
    }
    // The outcome frame without both positions cannot be classified (#526): the record
    // keeps the observed frame and the route is reported incomplete with the dash and field.
    const missing = end === null ? [] : missingEndPositions(end);
    if (missing.length) {
      problems.push({ code: 'missing-end-position', detail: `dash #${dashes.length + 1} ended on a frame without a finite ${missing.join(' and ')}` });
    }
    const n = dashes.length + 1;
    const record: DashRecord = { ...finishDash(n, open, end), response: responses[n - 1] ?? null };
    dashes.push(record);
    open = null;
  };

  for (const frame of frames) {
    if (frame.phase !== 'fighting') {
      if (open) close(null, 'unfinished-dash', `dash #${dashes.length + 1} was still in flight when the round left the fighting phase`);
      continue;
    }
    if (!dashing(frame)) {
      if (open) close(frame);
      continue;
    }
    if (!open) {
      const px = number(frame.px), wx = number(frame.wx);
      if (px === null || wx === null) {
        problems.push({ code: 'missing-position', detail: `dash #${dashes.length + 1} started on a frame without both fighter positions` });
        continue;
      }
      open = { start: frame, px, wx, dir: Math.sign(px - wx) || 1, actions: [] };
      if (time(frame) === null) {
        problems.push({ code: 'missing-time', detail: `dash #${dashes.length + 1} started without a finite clock` });
      }
    }
    const action = text(frame.pAct);
    if (action && open.actions[open.actions.length - 1] !== action) open.actions.push(action);
  }
  if (open) close(null, 'unfinished-dash', `dash #${dashes.length + 1} never recorded an outcome frame`);

  if (dashes.length !== responses.length) {
    problems.push({
      code: 'response-count-mismatch',
      detail: `${dashes.length} frame-derived dashes but ${responses.length} recorded responses`,
    });
  }
  return { dashes, problems };
}

function watchedReason(dash: DashRecord): string[] {
  const reasons: string[] = [];
  if (dash.response === null) reasons.push('its response was not recorded');
  if (dash.rawGap <= DASH_ARENA.closeGap) reasons.push(`gap ${measured(dash.rawGap)} is inside the ${DASH_ARENA.closeGap} px close band`);
  else if (dash.rawGap > DASH_ARENA.maxGap) reasons.push(`gap ${measured(dash.rawGap)} is beyond the ${DASH_ARENA.maxGap} px reach`);
  if (!dash.gainPositive) reasons.push('the crossing is not gain-positive');
  if (dash.outcome === 'caught') reasons.push(`the Worker was caught ${dash.catchTiming ?? ''}`.trim());
  else if (dash.outcome === 'unfinished') reasons.push('the outcome was never observed');
  else if (dash.outcome === 'unclassified') reasons.push('the outcome frame carried no finite positions');
  if (dash.outcome === 'finished' && !dash.sidesSwapped) reasons.push('the pair did not swap sides');
  if (dash.startTime === null || dash.endTime === null) reasons.push('the dash clock is missing');
  return reasons;
}

/**
 * Validates the two required examples separately: the watched crossing must be a
 * medium, gain-positive, unpunished dash that finished uncaught on the far side; the
 * interrupted attempt must be a dash the drive punished and the Boxer caught. No other
 * dash can stand in for either example.
 */
export function validateRoute(frames: readonly DashFrame[], responses: readonly DashResponse[]): RouteEvidence {
  const clock = checkFightClock(frames);
  const { dashes, problems } = classifyDashes(frames, responses);
  const routeProblems: RouteProblem[] = [...problems];
  for (const problem of clock.problems) {
    const detail = problem.reason === 'decreased'
      ? `frame ${problem.index} (round ${problem.round}): clock decreased ${problem.previous} → ${problem.value}`
      : `frame ${problem.index} (round ${problem.round}): ${problem.reason}${problem.clock !== undefined ? ` raw ${JSON.stringify(problem.clock)}` : ''}`;
    routeProblems.push({ code: 'clock', detail });
  }

  const watched = dashes.filter(dash => dash.response === 'watch');
  const crossing = watched.find(dash =>
    dash.outcome === 'finished'
    && dash.sidesSwapped
    && dash.gainPositive
    && dash.rawGap > DASH_ARENA.closeGap
    && dash.rawGap <= DASH_ARENA.maxGap
    && dash.startTime !== null
    && dash.endTime !== null) ?? null;
  if (!crossing) {
    routeProblems.push({
      code: 'missing-watched-crossing',
      detail: watched.length
        ? watched.map(dash => `watch dash #${dash.n}: ${watchedReason(dash).join('; ')}`).join(' | ')
        : 'no dash was left unpunished',
    });
  }

  const punished = dashes.filter(dash => dash.response === 'punish');
  const caught = punished.find(dash => dash.outcome === 'caught') ?? null;
  if (!caught) {
    routeProblems.push({
      code: 'missing-interrupted-attempt',
      detail: punished.length
        ? punished.map(dash => `punish dash #${dash.n}: outcome ${dash.outcome}${dash.catchTiming ? ` (${dash.catchTiming})` : ''}`).join(' | ')
        : 'no dash received a punish input',
    });
  }

  return {
    status: routeProblems.length === 0 && crossing !== null && caught !== null ? 'complete' : 'incomplete',
    dashes,
    crossing,
    caught,
    problems: routeProblems,
    clock,
  };
}

/** One capture report for both routes; a missing example on either route fails the run. */
export function buildCaptureSummary(routes: { story: RouteEvidence; versus: RouteEvidence }): CaptureSummary {
  const status = routes.story.status === 'complete' && routes.versus.status === 'complete' ? 'complete' : 'incomplete';
  return {
    status,
    exitCode: status === 'complete' ? 0 : 1,
    arena: DASH_ARENA,
    story: routes.story,
    versus: routes.versus,
  };
}
