import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildCaptureSummary,
  classifyDashes,
  validateRoute,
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
