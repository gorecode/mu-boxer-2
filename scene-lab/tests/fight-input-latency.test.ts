import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLatencyRecorder, percentile, playerDraw, summarizeLatency, type DrawnPlayer } from '../src/fight/input-latency.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState } from '../src/fight/state.ts';
import type { Fight } from '../src/fight/types.ts';

const idle: DrawnPlayer = { selection: 'boxer:0', action: null, pose: 0, x: 430, y: 0 };
const jabDrawn: DrawnPlayer = { selection: 'jab:0', action: 'jab', pose: 0, x: 430, y: 0 };
const jabActive: DrawnPlayer = { selection: 'boxer:2', action: 'jab', pose: 2, x: 430, y: 0 };

function recorder(initial = true, expireMs = 2000) {
  const state = { active: initial, label: 'standalone|facing-1|jab' };
  const probe = createLatencyRecorder({ active: () => state.active, label: () => state.label, expireMs });
  return { state, probe };
}

test('receipt → sample → action → visibly changed draw produces ordered stage durations', () => {
  const { probe } = recorder();
  probe.draw(100, idle);
  probe.press({ source: 'keyboard', request: 'light', at: 110, eventAt: 109.5 });
  probe.sample(120, 'ready');
  probe.step(126, 'jab', true);
  // The first action cel still draws the idle stance: only the later changed selection counts.
  probe.draw(130, { ...jabDrawn, selection: 'boxer:0' });
  probe.step(132, 'jab', false);
  probe.draw(141, jabActive);
  const [episode] = probe.snapshot(200).episodes;
  assert.equal(episode.outcome, 'visible');
  assert.equal(episode.action, 'jab');
  assert.equal(episode.reference, 'boxer:0');
  assert.equal(episode.drawn, 'boxer:2');
  assert.equal(episode.receivedAt, 110);
  assert.equal(episode.sampledAt, 120);
  assert.equal(episode.actionAt, 126);
  assert.equal(episode.visibleAt, 141);
  assert.equal(episode.queueMs, 10);
  assert.equal(episode.recognitionMs, 6);
  assert.equal(episode.drawMs, 15);
  assert.equal(episode.totalMs, 31);
  assert.equal(episode.eventDeltaMs, -0.5);
});

test('input before or after a frame boundary uses the last completed draw as the reference', () => {
  const { probe } = recorder();
  probe.draw(100, idle);
  // A press after the draw but before the next frame: reference is the previous completed draw.
  probe.press({ source: 'keyboard', request: 'heavy', at: 101 });
  probe.sample(116, 'ready');
  probe.step(120, 'heavy', true);
  probe.draw(133, { selection: 'boxer:0', action: 'heavy', pose: 0, x: 430, y: 0 });
  probe.draw(150, { selection: 'boxer:12', action: 'heavy', pose: 12, x: 430, y: 0 });
  // A second press immediately after that draw uses the newly completed frame as its reference.
  probe.press({ source: 'keyboard', request: 'light', at: 151 });
  probe.sample(166, 'ready');
  probe.step(170, 'jab', true);
  probe.draw(183, { selection: 'jab:0', action: 'jab', pose: 0, x: 430, y: 0 });
  const episodes = probe.snapshot(300).episodes;
  assert.equal(episodes.length, 2);
  assert.equal(episodes[0].visibleAt, 150);
  assert.equal(episodes[1].reference, 'boxer:12');
  assert.equal(episodes[1].visibleAt, 183);
});

test('two same-button presses in one step: the buffered one starts first and the queued one follows', () => {
  const { probe } = recorder();
  probe.draw(0, idle);
  probe.press({ source: 'keyboard', request: 'light', at: 10, trace: 1 });
  probe.press({ source: 'keyboard', request: 'light', at: 11, trace: 2 });
  probe.sample(20, 'ready');
  // The model buffered trace 1 and queued trace 2 (jab → cross); trace 1 starts jab this step.
  probe.step(26, 'jab', true, { buffered: 1, queue: [2], started: 1, replaced: [], blocked: [], dropped: [] });
  probe.draw(30, jabActive);
  // The queued trace 2 starts cross later; the draw closes each episode with its own action.
  probe.step(44, 'cross', true, { buffered: null, queue: [], started: 2, replaced: [], blocked: [], dropped: [] });
  probe.draw(48, { selection: 'cross:0', action: 'cross', pose: 0, x: 430, y: 0 });
  const episodes = probe.snapshot(100).episodes;
  assert.equal(episodes[0].trace, 1);
  assert.equal(episodes[0].action, 'jab');
  assert.equal(episodes[0].outcome, 'visible');
  assert.equal(episodes[1].trace, 2);
  assert.equal(episodes[1].action, 'cross');
  assert.equal(episodes[1].outcome, 'visible');
  assert.equal(episodes[1].receivedAt, 11);
  assert.equal(episodes[1].sampledAt, 20);
  assert.equal(episodes[1].actionAt, 44);
  // Each receipt is confirmed by exactly one action: no shared action confirmation.
  assert.notEqual(episodes[0].actionAt, episodes[1].actionAt);
});

test('a later buffered press replaces the buffered request instead of stealing its action', () => {
  const { probe } = recorder();
  probe.draw(0, idle);
  probe.press({ source: 'keyboard', request: 'heavy', at: 10, trace: 1 });
  probe.press({ source: 'keyboard', request: 'light', at: 12, trace: 2 });
  probe.sample(20, 'stunned');
  // The light press replaced the buffered heavy in the same step where heavy was reported replaced.
  probe.step(26, 'jab', true, { buffered: 2, queue: [], started: 2, replaced: [1], blocked: [], dropped: [] });
  probe.draw(40, { selection: 'jab:1', action: 'jab', pose: 1, x: 430, y: 0 });
  const episodes = probe.snapshot(100).episodes;
  assert.equal(episodes[0].request, 'heavy');
  assert.equal(episodes[0].outcome, 'replaced');
  assert.equal(episodes[0].reason, 'buffer-replaced');
  assert.equal(episodes[0].condition, 'stunned');
  assert.equal(episodes[0].totalMs, null);
  assert.equal(episodes[1].request, 'light');
  assert.equal(episodes[1].action, 'jab');
  assert.equal(episodes[1].outcome, 'visible');
});

test('a press skipped by held block and a refused receipt never become visible actions', () => {
  const { probe } = recorder();
  probe.draw(0, idle);
  probe.press({ source: 'keyboard', request: 'light', at: 10, trace: 1 });
  probe.press({ source: 'pad', request: 'heavy', at: 11, trace: 2 });
  probe.refuse(2, 'queue-full', 11);
  probe.sample(20, 'ready');
  probe.step(26, null, false, { buffered: null, queue: [], started: null, replaced: [], blocked: [1], dropped: [] });
  const episodes = probe.snapshot(100).episodes;
  assert.equal(episodes[0].outcome, 'blocked');
  assert.equal(episodes[0].reason, 'blocked');
  assert.equal(episodes[0].action, null);
  assert.equal(episodes[1].outcome, 'refused');
  assert.equal(episodes[1].reason, 'queue-full');
  assert.equal(episodes[1].sampledAt, null);
  assert.equal(episodes[1].condition, null);
});

test('device trace ids are matched independently of the recorder episode ids', () => {
  const { probe } = recorder();
  probe.draw(0, idle);
  probe.press({ source: 'keyboard', request: 'light', at: 10, trace: 100 });
  probe.sample(20, 'ready');
  probe.step(26, 'jab', true, { buffered: null, queue: [], started: 100, replaced: [], blocked: [], dropped: [] });
  probe.draw(30, jabActive);
  const [episode] = probe.snapshot(100).episodes;
  assert.equal(episode.id, 1);
  assert.equal(episode.trace, 100);
  assert.equal(episode.outcome, 'visible');
  assert.equal(episode.action, 'jab');
  assert.equal(episode.actionAt, 26);
});

test('a traced request discarded by the model is dropped, and one without a trace only expires', () => {
  const { probe } = recorder();
  probe.draw(0, idle);
  probe.press({ source: 'keyboard', request: 'light', at: 10, trace: 1 });
  probe.press({ source: 'keyboard', request: 'heavy', at: 11 });
  probe.sample(20, 'ready');
  // The trace 1 request vanished from the model without an explicit cause: input was cleared.
  probe.step(26, null, false, { buffered: null, queue: [], started: null, replaced: [], blocked: [], dropped: [] });
  const episodes = probe.snapshot(3000).episodes;
  assert.equal(episodes[0].outcome, 'dropped');
  assert.equal(episodes[0].reason, 'input-cleared');
  assert.equal(episodes[0].totalMs, null);
  // Without a trace the recorder cannot know: it stays pending until the explicit expiry.
  assert.equal(episodes[1].outcome, 'no-action');
  assert.equal(episodes[1].reason, 'expired');
});

test('without a consumption report a started action is attributed only to one unambiguous candidate', () => {
  {
    const { probe } = recorder();
    probe.draw(0, idle);
    probe.press({ source: 'keyboard', request: 'light', at: 10, trace: 1 });
    probe.sample(20, 'ready');
    probe.step(26, 'jab', true);
    probe.draw(30, jabActive);
    const [episode] = probe.snapshot(100).episodes;
    assert.equal(episode.outcome, 'visible');
    assert.equal(episode.action, 'jab');
  }
  {
    const { probe } = recorder();
    probe.draw(0, idle);
    probe.press({ source: 'keyboard', request: 'light', at: 10, trace: 1 });
    probe.press({ source: 'keyboard', request: 'light', at: 11, trace: 2 });
    probe.sample(20, 'ready');
    // Two candidates and no report: ambiguity is never turned into a confident latency.
    probe.step(26, 'jab', true);
    const episodes = probe.snapshot(3000).episodes;
    assert.equal(episodes[0].outcome, 'no-action');
    assert.equal(episodes[0].action, null);
    assert.equal(episodes[1].outcome, 'no-action');
  }
});

test('several model steps in one frame and several receipts between steps keep the order', () => {
  const { probe } = recorder();
  probe.draw(0, idle);
  probe.press({ source: 'pad', request: 'leadKick', at: 5, trace: 1 });
  probe.press({ source: 'keyboard', request: 'light', at: 6, trace: 2 });
  probe.sample(10, 'ready');
  // First model step: leadKick buffered and started; light stays buffered.
  probe.step(12, 'leadKick', true, { buffered: 2, queue: [], started: 1, replaced: [], blocked: [], dropped: [] });
  probe.sample(14, 'action');
  probe.step(16, null, false, { buffered: 2, queue: [], started: null, replaced: [], blocked: [], dropped: [] });
  probe.draw(24, { selection: 'boxer:16', action: 'leadKick', pose: 16, x: 430, y: 0 });
  probe.sample(28, 'action');
  probe.step(30, 'jab', true, { buffered: null, queue: [], started: 2, replaced: [], blocked: [], dropped: [] });
  probe.draw(34, { selection: 'jab:0', action: 'jab', pose: 0, x: 430, y: 0 });
  const episodes = probe.snapshot(100).episodes;
  assert.equal(episodes[0].action, 'leadKick');
  assert.equal(episodes[0].actionAt, 12);
  assert.equal(episodes[0].outcome, 'visible');
  assert.equal(episodes[1].action, 'jab');
  assert.equal(episodes[1].actionAt, 30);
  assert.equal(episodes[1].condition, 'ready');
  assert.equal(episodes[1].outcome, 'visible');
});

test('one draw after several model steps still closes the episode at that draw', () => {
  const { probe } = recorder();
  probe.draw(0, idle);
  probe.press({ source: 'keyboard', request: 'leadKick', at: 5 });
  probe.sample(10, 'ready');
  for (const at of [12, 14, 16, 18, 20]) probe.step(at, at === 12 ? 'leadKick' : null, at === 12);
  probe.draw(24, { selection: 'boxer:16', action: 'leadKick', pose: 16, x: 430, y: 0 });
  const [episode] = probe.snapshot(50).episodes;
  assert.equal(episode.outcome, 'visible');
  assert.equal(episode.actionAt, 12);
  assert.equal(episode.visibleAt, 24);
  assert.equal(episode.drawMs, 12);
});

test('a draw call whose boxer selection did not change is not a visible action', () => {
  const { probe } = recorder();
  probe.draw(0, idle);
  probe.press({ source: 'keyboard', request: 'heavy', at: 5 });
  probe.sample(10, 'ready');
  probe.step(12, 'heavy', true);
  for (const at of [16, 32, 48]) probe.draw(at, { selection: 'boxer:0', action: 'heavy', pose: 0, x: 430, y: 0 });
  probe.draw(64, { selection: 'boxer:12', action: 'heavy', pose: 12, x: 430, y: 0 });
  const [episode] = probe.snapshot(100).episodes;
  assert.equal(episode.outcome, 'visible');
  assert.equal(episode.visibleAt, 64);
});

test('missing draw, action end, pause, restart and close keep explicit non-zero outcomes', () => {
  {
    const { probe } = recorder();
    probe.draw(0, idle);
    probe.press({ source: 'keyboard', request: 'light', at: 5 });
    probe.sample(10, 'ready');
    probe.step(12, 'jab', true);
    probe.draw(16, idle);
    // The action is gone before any changed selection was drawn.
    probe.draw(20, { selection: idle.selection, action: null, pose: 0, x: 430, y: 0 });
    assert.equal(probe.snapshot(30).episodes[0].outcome, 'no-draw');
    assert.equal(probe.snapshot(30).episodes[0].reason, 'action-ended');
  }
  {
    const { probe } = recorder();
    probe.draw(0, idle);
    probe.press({ source: 'keyboard', request: 'heavy', at: 5 });
    probe.sample(10, 'ready');
    probe.step(12, 'heavy', true);
    const snapshot = probe.snapshot(3000);
    assert.equal(snapshot.episodes[0].outcome, 'no-draw');
    assert.equal(snapshot.episodes[0].reason, 'expired');
    assert.equal(snapshot.episodes[0].totalMs, null);
  }
  {
    const { probe } = recorder();
    probe.draw(0, idle);
    probe.press({ source: 'keyboard', request: 'light', at: 5 });
    probe.sample(10, 'ready');
    probe.cancel('pause', 12);
    const [episode] = probe.snapshot(20).episodes;
    assert.equal(episode.outcome, 'cancelled');
    assert.equal(episode.reason, 'pause');
    assert.equal(episode.totalMs, null);
  }
  {
    const { probe } = recorder();
    probe.draw(0, idle);
    probe.press({ source: 'keyboard', request: 'light', at: 5 });
    probe.cancel('close', 6);
    assert.equal(probe.snapshot(10).episodes[0].outcome, 'cancelled');
    assert.equal(probe.snapshot(10).episodes[0].reason, 'close');
  }
});

test('a recorded press with no recognized action expires as no-action, not as a zero sample', () => {
  const { probe } = recorder();
  probe.draw(0, idle);
  probe.press({ source: 'keyboard', request: 'light', at: 5 });
  probe.sample(10, 'stunned');
  // No action step at all.
  const [episode] = probe.snapshot(2500).episodes;
  assert.equal(episode.outcome, 'no-action');
  assert.equal(episode.reason, 'expired');
  assert.equal(episode.condition, 'stunned');
  assert.equal(episode.totalMs, null);
});

test('invalid and non-monotonic timestamps never become successful measurements', () => {
  for (const at of [Number.NaN, -5]) {
    const { probe } = recorder();
    probe.draw(0, idle);
    probe.press({ source: 'keyboard', request: 'light', at });
    const [episode] = probe.snapshot(10).episodes;
    assert.equal(episode.outcome, 'invalid');
    assert.equal(episode.reason, 'receipt-time');
  }
  {
    const { probe } = recorder();
    probe.draw(0, idle);
    probe.press({ source: 'keyboard', request: 'light', at: 20, eventAt: 9000 });
    assert.equal(probe.snapshot(30).episodes[0].outcome, 'invalid');
    assert.equal(probe.snapshot(30).episodes[0].reason, 'time-origin');
  }
  {
    const { probe } = recorder();
    probe.draw(0, idle);
    probe.press({ source: 'keyboard', request: 'light', at: 20 });
    probe.sample(10, 'ready');
    assert.equal(probe.snapshot(30).episodes[0].outcome, 'invalid');
    assert.equal(probe.snapshot(30).episodes[0].reason, 'sample-before-receipt');
  }
  {
    const { probe } = recorder();
    probe.draw(0, idle);
    probe.press({ source: 'keyboard', request: 'light', at: 20 });
    probe.sample(30, 'ready');
    probe.step(25, 'jab', true);
    assert.equal(probe.snapshot(40).episodes[0].outcome, 'invalid');
    assert.equal(probe.snapshot(40).episodes[0].reason, 'action-before-sample');
  }
  {
    const { probe } = recorder();
    probe.draw(0, idle);
    probe.press({ source: 'keyboard', request: 'light', at: 20 });
    probe.sample(30, 'ready');
    probe.step(40, 'jab', true);
    probe.draw(35, jabActive);
    const [episode] = probe.snapshot(50).episodes;
    assert.equal(episode.outcome, 'invalid');
    assert.equal(episode.reason, 'non-monotonic');
  }
  {
    const { probe } = recorder();
    probe.press({ source: 'keyboard', request: 'light', at: 20 });
    probe.sample(30, 'ready');
    probe.step(40, 'jab', true);
    probe.draw(50, jabActive);
    const [episode] = probe.snapshot(60).episodes;
    assert.equal(episode.outcome, 'invalid');
    assert.equal(episode.reason, 'no-reference');
  }
});

test('disabled collection records nothing and labels are copied at receipt time', () => {
  const { state, probe } = recorder(false);
  probe.draw(0, idle);
  probe.press({ source: 'keyboard', request: 'light', at: 5 });
  assert.equal(probe.snapshot(10).episodes.length, 0);
  state.active = true;
  probe.press({ source: 'keyboard', request: 'light', at: 20 });
  state.label = 'another';
  assert.equal(probe.snapshot(30).episodes[0].label, 'standalone|facing-1|jab');
});

test('aggregation uses nearest-rank percentiles and only visible samples contribute latency', () => {
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([5], 95), 5);
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  assert.equal(percentile([1, 2, 3, 4], 95), 4);
  assert.equal(percentile([4, 1, 3, 2], 50), 2);

  const { probe } = recorder();
  probe.draw(0, idle);
  const press = (request: string, at: number, wait: number) => {
    if (at > 0) probe.draw(at - 1, idle);
    probe.press({ source: 'keyboard', request, at });
    probe.sample(at + 5, 'ready');
    probe.step(at + 10, 'jab', true);
    probe.draw(at + wait, jabActive);
  };
  press('light', 0, 20);
  press('light', 100, 40);
  probe.press({ source: 'keyboard', request: 'light', at: 200 });
  probe.sample(205, 'ready');
  const summary = summarizeLatency(probe.snapshot(3000).episodes);
  assert.equal(summary.length, 1);
  const [group] = summary;
  assert.equal(group.label, 'standalone|facing-1|jab');
  assert.equal(group.counts.visible, 2);
  assert.equal(group.counts['no-action'], 1);
  assert.equal(group.total!.n, 2);
  assert.equal(group.total!.min, 20);
  assert.equal(group.total!.max, 40);
  assert.equal(group.total!.median, 20);
  assert.equal(group.conditions.ready, 3);
  assert.equal(group.actions.jab, 2);
});

test('playerDraw reports the drawn boxer selection, including a windup that still looks idle', () => {
  const fight = createFightState('street') as Fight;
  assert.equal(playerDraw(fight.player, moves).selection, 'boxer:0');
  fight.player.action = { kind: 'jab', time: .02, connected: false };
  // The first jab cel is pose 0 and still matches the idle drawing.
  assert.equal(playerDraw(fight.player, moves).selection, 'boxer:0');
  fight.player.action = { kind: 'jab', time: .082, connected: false };
  assert.notEqual(playerDraw(fight.player, moves).selection, 'boxer:0');
  fight.player.action = { kind: 'heavy', time: .1, connected: false };
  assert.equal(playerDraw(fight.player, moves).selection, 'boxer:0');
  fight.player.action = { kind: 'heavy', time: .252, connected: false };
  assert.equal(playerDraw(fight.player, moves).selection, 'boxer:12');
});
