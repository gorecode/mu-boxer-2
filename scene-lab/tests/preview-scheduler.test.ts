import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPreviewJob, MAX_ACTIVE_PREVIEWS, PREVIEW_INTERVAL_MS, PreviewScheduler } from '../src/animation-viewer/preview-scheduler.ts';

function fakeJob() {
  const calls = { advances: [] as number[], paints: 0 };
  const job = createPreviewJob(seconds => { calls.advances.push(seconds); }, () => { calls.paints++; });
  return { job, calls };
}

test('hidden previews never paint or advance', () => {
  const scheduler = new PreviewScheduler();
  const { job, calls } = fakeJob();
  scheduler.add(job);
  scheduler.setVisible(job, false);
  assert.equal(scheduler.tick(0), 0);
  assert.equal(scheduler.tick(5000), 0);
  assert.equal(calls.paints, 0);
  assert.deepEqual(calls.advances, []);
});

test('a visible idle preview paints one static frame and then stays still', () => {
  const scheduler = new PreviewScheduler();
  const { job, calls } = fakeJob();
  scheduler.add(job);
  scheduler.setVisible(job, true);
  assert.equal(scheduler.tick(0), 1);
  assert.equal(calls.paints, 1);
  assert.deepEqual(calls.advances, []);
  assert.equal(scheduler.tick(1000), 0);
  assert.equal(calls.paints, 1);
});

test('activation paints the current frame at once and then steps by the interval', () => {
  const scheduler = new PreviewScheduler();
  const { job, calls } = fakeJob();
  scheduler.add(job);
  scheduler.setVisible(job, true);
  scheduler.tick(0);
  scheduler.activate(job, 100);
  assert.equal(calls.paints, 2, 'activation paints without waiting for the next tick');
  assert.equal(scheduler.activeCount, 1);
  assert.equal(scheduler.tick(100 + PREVIEW_INTERVAL_MS - 1), 0);
  assert.equal(scheduler.tick(100 + PREVIEW_INTERVAL_MS), 1);
  assert.deepEqual(calls.advances, [PREVIEW_INTERVAL_MS / 1000]);
  for (let step = 1; step < 11; step++) scheduler.tick(100 + PREVIEW_INTERVAL_MS * (step + 1));
  assert.equal(calls.advances.length, 11, 'about eleven steps per second at the fixed interval');
});

test(`at most ${MAX_ACTIVE_PREVIEWS} preview runs; activating another stops the previous one`, () => {
  const scheduler = new PreviewScheduler();
  const first = fakeJob(), second = fakeJob();
  scheduler.add(first.job); scheduler.add(second.job);
  scheduler.setVisible(first.job, true);
  scheduler.setVisible(second.job, true);
  scheduler.activate(first.job, 0);
  scheduler.activate(second.job, 0);
  assert.equal(scheduler.activeCount, MAX_ACTIVE_PREVIEWS);
  assert.equal(first.job.active, false);
  const firstPaints = first.calls.paints, firstAdvances = first.calls.advances.length;
  scheduler.tick(PREVIEW_INTERVAL_MS * 5);
  assert.equal(first.calls.paints, firstPaints, 'the replaced preview stops painting');
  assert.equal(first.calls.advances.length, firstAdvances, 'the replaced preview stops simulating');
  assert.equal(second.calls.advances.length, 1);
});

test('leaving the viewport stops an active preview and deactivation keeps its frame', () => {
  const scheduler = new PreviewScheduler();
  const { job, calls } = fakeJob();
  scheduler.add(job);
  scheduler.setVisible(job, true);
  scheduler.activate(job, 0);
  scheduler.tick(PREVIEW_INTERVAL_MS);
  const paints = calls.paints, advances = calls.advances.length;
  scheduler.setVisible(job, false);
  assert.equal(scheduler.activeCount, 0);
  assert.equal(job.active, false);
  scheduler.tick(PREVIEW_INTERVAL_MS * 10);
  assert.equal(calls.paints, paints);
  assert.equal(calls.advances.length, advances);
  scheduler.setVisible(job, true);
  assert.equal(scheduler.tick(PREVIEW_INTERVAL_MS * 11), 1, 'the visible frame is repainted once on return');
  assert.equal(calls.paints, paints + 1);
});

test('reactivation after hover or focus paints again and resumes from the interval', () => {
  const scheduler = new PreviewScheduler();
  const { job, calls } = fakeJob();
  scheduler.add(job);
  scheduler.setVisible(job, true);
  scheduler.activate(job, 0);
  scheduler.deactivate(job);
  assert.equal(scheduler.activeCount, 0);
  scheduler.tick(PREVIEW_INTERVAL_MS * 2);
  assert.deepEqual(calls.advances, []);
  scheduler.activate(job, 1000);
  assert.equal(calls.paints, 2);
  assert.equal(scheduler.tick(1000 + PREVIEW_INTERVAL_MS), 1);
  assert.deepEqual(calls.advances, [PREVIEW_INTERVAL_MS / 1000]);
});

test('an activation attempt for an invisible preview is ignored', () => {
  const scheduler = new PreviewScheduler();
  const { job, calls } = fakeJob();
  scheduler.add(job);
  scheduler.activate(job, 0);
  assert.equal(job.active, false);
  assert.equal(scheduler.activeCount, 0);
  assert.equal(calls.paints, 0);
});
