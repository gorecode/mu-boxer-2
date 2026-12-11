import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  buildCaptureSummary,
  classifyDashes,
  validateRoute,
  DASH_ARENA,
  type DashFrame,
  type DashResponse,
} from './dash-evidence.ts';

interface DashFixture {
  start: number;
  end?: number;
  px?: number;
  wx?: number;
  endPx?: number;
  endWx?: number;
  caught?: boolean;
  /** Player actions observed inside the dash, in order. */
  actions?: readonly string[];
}

/** Builds the fighting frames of one or more dashes with explicit positions. */
function dashFrames(...fixtures: readonly DashFixture[]): DashFrame[] {
  const frames: DashFrame[] = [];
  for (const fixture of fixtures) {
    const px = fixture.px ?? 800, wx = fixture.wx ?? 1100;
    frames.push({ phase: 'fighting', t: fixture.start, px, wx, pAct: fixture.actions?.[0] ?? '', wDash: 'startup@0.000', wReact: '' });
    if (fixture.end !== undefined && fixture.actions && fixture.actions.length > 1) {
      for (const action of fixture.actions.slice(1)) {
        frames.push({ phase: 'fighting', t: (fixture.start + fixture.end) / 2, px, wx, pAct: action, wDash: 'travel@0.100', wReact: '' });
      }
    }
    if (fixture.end !== undefined) {
      frames.push({
        phase: 'fighting', t: fixture.end,
        px: fixture.endPx ?? px, wx: fixture.endWx ?? wx,
        pAct: '', wDash: '', wReact: fixture.caught ? 'light' : '',
      });
    }
  }
  return frames;
}

/** A rewarded medium crossing from 300 px that lands uncaught on the far side. */
const mediumCrossing: DashFixture = { start: 2, end: 2.55, px: 800, wx: 1100, endPx: 800, endWx: 650 };

/** A close-band crossing from 260 px that the punish jab catches after the swap. */
const caughtAfterSwap: DashFixture = {
  start: 5, end: 5.3, px: 850, wx: 590, endPx: 850, endWx: 1010, caught: true, actions: ['jab'],
};

const codes = (route: ReturnType<typeof validateRoute>): string[] => route.problems.map(problem => problem.code);

describe('dash evidence classification', () => {
  it('derives both examples from the frame log and pairs the recorded responses', () => {
    const frames = dashFrames(mediumCrossing, caughtAfterSwap);
    const { dashes, problems } = classifyDashes(frames, ['watch', 'punish']);
    assert.deepEqual(problems, []);
    assert.equal(dashes.length, 2);
    const crossing = dashes[0]!;
    assert.equal(crossing.n, 1);
    assert.equal(crossing.startTime, 2);
    assert.equal(crossing.endTime, 2.55);
    assert.equal(crossing.gap, 300);
    assert.equal(crossing.px, 800);
    assert.equal(crossing.wx, 1100);
    assert.equal(crossing.gainPositive, true);
    assert.equal(crossing.landing, 650);
    assert.equal(crossing.response, 'watch');
    assert.equal(crossing.outcome, 'finished');
    assert.equal(crossing.sidesSwapped, true);
    assert.equal(crossing.catchTiming, null);
    assert.equal(crossing.gapAfter, 150);
    assert.deepEqual(crossing.playerActions, []);
    const caught = dashes[1]!;
    assert.equal(caught.startTime, 5);
    assert.equal(caught.endTime, 5.3);
    assert.equal(caught.gap, 260);
    assert.equal(caught.response, 'punish');
    assert.equal(caught.outcome, 'caught');
    assert.equal(caught.workerReaction, 'light');
    assert.equal(caught.sidesSwapped, true);
    assert.equal(caught.catchTiming, 'after-swap');
    assert.deepEqual(caught.playerActions, ['jab']);
  });

  it('keeps the observed catch placement in the output', () => {
    const after = validateRoute(dashFrames(mediumCrossing, caughtAfterSwap), ['watch', 'punish']);
    assert.equal(after.status, 'complete');
    assert.equal(after.caught?.catchTiming, 'after-swap');

    const before = validateRoute(dashFrames(mediumCrossing, {
      start: 5, end: 5.2, px: 850, wx: 590, endPx: 850, endWx: 700, caught: true, actions: ['jab'],
    }), ['watch', 'punish']);
    assert.equal(before.status, 'complete');
    assert.equal(before.caught?.catchTiming, 'before-swap');
    assert.equal(before.caught?.sidesSwapped, false);
  });

  it('reports an unclosed dash instead of accepting it', () => {
    const { dashes, problems } = classifyDashes(dashFrames({ start: 2 }), ['watch']);
    assert.equal(dashes.length, 1);
    assert.equal(dashes[0]!.outcome, 'unfinished');
    assert.equal(dashes[0]!.endTime, null);
    assert.deepEqual(problems.map(problem => problem.code), ['unfinished-dash']);
  });

  it('reports a mismatch between frame dashes and recorded responses', () => {
    const { problems } = classifyDashes(dashFrames(mediumCrossing, caughtAfterSwap), ['watch']);
    assert.deepEqual(problems.map(problem => problem.code), ['response-count-mismatch']);
  });
});

describe('dash evidence validation', () => {
  it('fails a clean medium crossing with no catch: explicit incomplete result and nonzero exit', () => {
    const story = validateRoute(dashFrames(mediumCrossing), ['watch']);
    assert.equal(story.status, 'incomplete');
    assert.notEqual(story.crossing, null);
    assert.equal(story.caught, null);
    assert.deepEqual(codes(story), ['missing-interrupted-attempt']);
    assert.match(story.problems[0]!.detail, /no dash received a punish input/);

    const versus = validateRoute(dashFrames(mediumCrossing, caughtAfterSwap), ['watch', 'punish']);
    assert.equal(versus.status, 'complete');
    const summary = buildCaptureSummary({ story, versus });
    assert.equal(summary.status, 'incomplete');
    assert.equal(summary.exitCode, 1);
    assert.equal(summary.story.status, 'incomplete');
    assert.equal(summary.versus.status, 'complete');
  });

  it('does not let a punished medium crossing stand in for the watched example', () => {
    const route = validateRoute(dashFrames(mediumCrossing, caughtAfterSwap), ['punish', 'punish']);
    assert.equal(route.status, 'incomplete');
    assert.equal(route.crossing, null);
    assert.notEqual(route.caught, null);
    assert.deepEqual(codes(route), ['missing-watched-crossing']);
    assert.match(route.problems[0]!.detail, /no dash was left unpunished/);
    assert.equal(buildCaptureSummary({ story: route, versus: route }).exitCode, 1);
  });

  it('does not let a gained dash outside the medium band stand in for the watched example', () => {
    const close = validateRoute(dashFrames({ start: 2, end: 2.4, px: 850, wx: 590, endPx: 850, endWx: 1010 }, caughtAfterSwap), ['watch', 'punish']);
    assert.equal(close.crossing, null);
    assert.match(close.problems[0]!.detail, /inside the 260 px close band/);
  });

  it('compares the measured start distance with the band, not its rounded display value', () => {
    // The watched crossing keeps its gain and its swap; only the start distance moves.
    const routeAt = (wx: number) => validateRoute(dashFrames(
      { start: 2, end: 2.55, px: 800, wx, endPx: 800, endWx: 650 },
      caughtAfterSwap,
    ), ['watch', 'punish']);

    const counted = routeAt(1060.3); // measured 260.3 px, rounds to 260
    assert.equal(counted.status, 'complete');
    assert.equal(counted.crossing?.n, 1);
    assert.equal(counted.crossing?.gap, 260, 'the record keeps the rounded distance for display');
    assert.ok(Math.abs(counted.crossing!.rawGap - 260.3) < 1e-9, 'the band check reads the measured distance');

    const atReach = routeAt(1140); // measured 340.0 px, the inclusive edge
    assert.equal(atReach.status, 'complete');
    assert.equal(atReach.crossing?.n, 1);

    const atCloseBand = routeAt(1060); // measured 260.0 px, the exclusive edge
    assert.equal(atCloseBand.status, 'incomplete');
    assert.equal(atCloseBand.crossing, null);
    assert.deepEqual(codes(atCloseBand), ['missing-watched-crossing']);
    assert.match(atCloseBand.problems[0]!.detail, /gap 260 is inside the 260 px close band/);

    const beyondReach = routeAt(1140.3); // measured 340.3 px, rounds to 340
    assert.equal(beyondReach.status, 'incomplete');
    assert.equal(beyondReach.crossing, null);
    assert.deepEqual(codes(beyondReach), ['missing-watched-crossing']);
    assert.match(beyondReach.problems[0]!.detail, /gap 340\.3 is beyond the 340 px reach/);
    assert.equal(buildCaptureSummary({ story: beyondReach, versus: atReach }).exitCode, 1);
  });

  it('fails a route whose fighting frame has no usable clock, keeping the frame record', () => {
    const frames = dashFrames(mediumCrossing, caughtAfterSwap);
    frames[1] = { ...frames[1], t: undefined, clock: null };
    const route = validateRoute(frames, ['watch', 'punish']);
    assert.equal(route.status, 'incomplete');
    assert.ok(codes(route).includes('clock'));
    assert.match(route.problems.find(problem => problem.code === 'clock')!.detail, /frame 1 \(round 1\): missing raw null/);
  });

  it('rejects a gain-negative medium crossing as the watched example', () => {
    // Crossing would leave the Worker less room behind it (600 → 900, landing 450).
    const route = validateRoute(dashFrames(
      { start: 2, end: 2.55, px: 600, wx: 900, endPx: 600, endWx: 450 },
      caughtAfterSwap,
    ), ['watch', 'punish']);
    assert.equal(route.crossing, null);
    assert.match(route.problems[0]!.detail, /not gain-positive/);
  });
});

describe('capture summary', () => {
  it('agrees with the frame records of both routes', () => {
    const storyFrames = dashFrames(mediumCrossing, caughtAfterSwap);
    const versusFrames = dashFrames(mediumCrossing, caughtAfterSwap);
    const story = validateRoute(storyFrames, ['watch', 'punish']);
    const versus = validateRoute(versusFrames, ['watch', 'punish']);

    const summary = buildCaptureSummary({ story, versus });
    assert.equal(summary.status, 'complete');
    assert.equal(summary.exitCode, 0);
    assert.equal(summary.arena.closeGap, 260);
    assert.equal(summary.arena.maxGap, 340);

    for (const [route, frames] of [[summary.story, storyFrames], [summary.versus, versusFrames]] as const) {
      assert.deepEqual(route.crossing, route.dashes[0]);
      assert.deepEqual(route.caught, route.dashes[1]);
      for (const dash of route.dashes) {
        assert.equal(typeof dash.startTime, 'number');
        assert.equal(typeof dash.endTime, 'number');
        for (const frame of frames) {
          if (frame.t !== dash.startTime) continue;
          assert.equal(dash.px, Math.round(frame.px as number));
          assert.equal(dash.wx, Math.round(frame.wx as number));
          assert.equal(dash.gap, Math.round(Math.abs((frame.px as number) - (frame.wx as number))));
        }
      }
    }
  });

  it('fails the whole capture when either route is incomplete', () => {
    const complete = validateRoute(dashFrames(mediumCrossing, caughtAfterSwap), ['watch', 'punish']);
    const incomplete = validateRoute(dashFrames(mediumCrossing), ['watch']);
    assert.equal(buildCaptureSummary({ story: complete, versus: complete }).exitCode, 0);
    assert.equal(buildCaptureSummary({ story: complete, versus: incomplete }).exitCode, 1);
    assert.equal(buildCaptureSummary({ story: incomplete, versus: complete }).exitCode, 1);
  });

  it('accepts every route independently of the other one', () => {
    const complete = validateRoute(dashFrames(mediumCrossing, caughtAfterSwap), ['watch', 'punish']);
    const summary: ReturnType<typeof buildCaptureSummary> = buildCaptureSummary({ story: complete, versus: complete });
    const responses: readonly DashResponse[] = ['watch', 'punish'];
    assert.deepEqual(complete.dashes.map(dash => dash.response), responses);
    assert.equal(summary.story.clock.problems.length, 0);
  });
});

describe('stored #481 recordings', () => {
  it('revalidates both recorded routes with the measured band', () => {
    const evidence = new URL('../../docs/design/issue-481/evidence/', import.meta.url);
    const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, evidence), 'utf8')) as T;
    const stored = read<Record<'story' | 'versus', {
      dashes: { response: DashResponse }[]; crossing: { n: number }; caught: { n: number };
    }>>('capture-summary.json');

    for (const route of ['story', 'versus'] as const) {
      const frames = read<DashFrame[]>(`${route}-frames.json`);
      const revalidated = validateRoute(frames, stored[route].dashes.map(dash => dash.response));
      assert.deepEqual(revalidated.problems, [], `${route} route keeps no problem`);
      assert.equal(revalidated.status, 'complete', `${route} route stays complete`);
      assert.equal(revalidated.crossing?.n, stored[route].crossing.n);
      assert.equal(revalidated.caught?.n, stored[route].caught.n);
      const crossing = revalidated.crossing!;
      assert.ok(crossing.rawGap > DASH_ARENA.closeGap && crossing.rawGap <= DASH_ARENA.maxGap,
        `${route} watched crossing is measured inside the band`);
      assert.equal(crossing.gap, Math.round(crossing.rawGap), `${route} record keeps the rounded display distance`);
    }
  });
});

/** The outcome frame of the punished dash, with the fields the test wants to control. */
function punishedEnd(overrides: Partial<DashFrame> = {}): DashFrame {
  return { phase: 'fighting', t: 5.3, pAct: '', wDash: '', wReact: 'light', ...overrides };
}

/** A watched crossing plus a punished dash whose outcome frame is `end`. */
function framesWithPunishedEnd(end: DashFrame): DashFrame[] {
  return [...dashFrames(mediumCrossing), ...dashFrames({ start: 5, px: 850, wx: 590, actions: ['jab'] }), end];
}

describe('outcome frames without both positions (#526)', () => {
  it('does not count a catch whose outcome frame carries no coordinates', () => {
    const route = validateRoute(framesWithPunishedEnd(punishedEnd()), ['watch', 'punish']);
    assert.equal(route.status, 'incomplete');
    assert.equal(route.caught, null, 'the interrupted attempt is not counted');
    assert.deepEqual(codes(route), ['missing-end-position', 'missing-interrupted-attempt']);
    assert.match(route.problems[0]!.detail, /dash #2 ended on a frame without a finite px and wx/);

    // The record keeps the observed frame and invents no placement or distance.
    const dash = route.dashes[1]!;
    assert.equal(dash.outcome, 'unclassified');
    assert.equal(dash.endTime, 5.3);
    assert.equal(dash.workerReaction, 'light');
    assert.equal(dash.catchTiming, null);
    assert.equal(dash.sidesSwapped, null);
    assert.equal(dash.gapAfter, null);
    assert.deepEqual(dash.playerActions, ['jab']);

    const summary = buildCaptureSummary({ story: route, versus: route });
    assert.equal(summary.status, 'incomplete');
    assert.equal(summary.exitCode, 1);
  });

  it('names the missing or non-finite field of either fighter', () => {
    const cases: readonly [DashFrame, string][] = [
      [punishedEnd({ px: 850 }), 'wx'],
      [punishedEnd({ wx: 1010 }), 'px'],
      [punishedEnd({ px: Number.NaN, wx: 1010 }), 'px'],
      [punishedEnd({ px: 850, wx: Number.POSITIVE_INFINITY }), 'wx'],
      [punishedEnd({ px: '850', wx: 1010 }), 'px'],
    ];
    for (const [end, field] of cases) {
      const route = validateRoute(framesWithPunishedEnd(end), ['watch', 'punish']);
      assert.equal(route.status, 'incomplete', `${field}: route stays incomplete`);
      assert.equal(route.caught, null, `${field}: the catch is not counted`);
      const problem = route.problems.find(candidate => candidate.code === 'missing-end-position');
      assert.ok(problem, `${field}: the route names the unusable outcome frame`);
      assert.match(problem.detail, new RegExp(`dash #2 ended on a frame without a finite ${field}$`));
      assert.equal(route.dashes[1]!.outcome, 'unclassified');
      assert.equal(buildCaptureSummary({ story: route, versus: route }).exitCode, 1);
    }
  });

  it('does not let a watched dash without end positions stand in for the crossing', () => {
    const frames = [
      ...dashFrames({ start: 2, px: 800, wx: 1100 }),
      { phase: 'fighting', t: 2.55, pAct: '', wDash: '', wReact: '' } satisfies DashFrame,
      ...dashFrames(caughtAfterSwap),
    ];
    const route = validateRoute(frames, ['watch', 'punish']);
    assert.equal(route.status, 'incomplete');
    assert.equal(route.crossing, null);
    assert.ok(codes(route).includes('missing-end-position'));
    assert.match(route.problems.find(problem => problem.code === 'missing-watched-crossing')!.detail,
      /the outcome frame carried no finite positions/);
  });

  it('keeps the placement and the measured gap of a positioned outcome frame', () => {
    const after = validateRoute(dashFrames(mediumCrossing, caughtAfterSwap), ['watch', 'punish']);
    assert.equal(after.status, 'complete');
    assert.equal(after.caught?.catchTiming, 'after-swap');
    assert.equal(after.caught?.sidesSwapped, true);
    assert.equal(after.caught?.gapAfter, 160);

    const before = validateRoute(dashFrames(mediumCrossing, {
      start: 5, end: 5.2, px: 850, wx: 590, endPx: 850, endWx: 700, caught: true, actions: ['jab'],
    }), ['watch', 'punish']);
    assert.equal(before.status, 'complete');
    assert.equal(before.caught?.catchTiming, 'before-swap');
    assert.equal(before.caught?.sidesSwapped, false);
    assert.equal(before.caught?.gapAfter, 150);
  });
});
