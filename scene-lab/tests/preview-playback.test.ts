import assert from 'node:assert/strict';
import { test } from 'node:test';
import fixtureJson from './fixtures/preview-playback-baseline.json' with { type: 'json' };
import { MovePreview, previewScene } from '../src/fight/move-preview.ts';
import { buildScene, STEP } from '../src/animation-viewer/scenarios.ts';
import { PreviewPlayer } from '../src/animation-viewer/player.ts';
import { characterById, sceneById, type OutcomeId } from '../src/animation-viewer/catalog.ts';
import type { CharacterId } from '../src/fight/types.ts';
import { fightDigest } from './preview-digest.ts';

interface Sample { step: number; state: Record<string, unknown> }
interface EventBatch { step: number; events: string[] }
interface GuideRecord { scene: string; total: number; samples: Sample[] }
interface ViewerRecord { char: CharacterId; scene: string; outcome: OutcomeId | null; total: number; samples: Sample[]; events: EventBatch[] }

/** Captured from the two consumer implementations before the shared playback engine was extracted. */
// Re-captured for the #182 balance catalog from the same pre-extraction implementations
// (b90abad^) with the new combat-data numbers; only hp/guard values changed.
// Viewer records re-captured for #514: scenario actions stage through the trusted
// diagnostics channels, so a staged move starts during its first step instead of at setup.
// The whiff record re-captured for #554: the out-of-reach pair now stands across the arena ends.
const baseline = fixtureJson as unknown as { guide: GuideRecord[]; viewer: ViewerRecord[] };

const viewerScene = (record: ViewerRecord) => buildScene(record.char, sceneById(characterById(record.char), record.scene), record.outcome);

function viewer(record: ViewerRecord): PreviewPlayer {
  return new PreviewPlayer(viewerScene(record));
}

/** Plays forward without looping and returns the per-step event log as the DEV viewer sees it. */
function forwardEvents(player: PreviewPlayer): EventBatch[] {
  const log: EventBatch[] = [];
  player.loop = false;
  player.onEvents = fight => {
    if (fight.events.length) log.push({ step: player.currentStep, events: fight.events.map(event => `${event.type}:${event.target}`) });
  };
  for (let index = 0; index < 4000 && player.playing; index++) player.advance(1 / 60);
  return log;
}

test('both previews keep the recorded state contract of the previous implementations', () => {
  for (const record of baseline.guide) {
    const player = new MovePreview(previewScene(record.scene));
    player.pause();
    assert.equal(player.totalSteps, record.total, `${record.scene}: total steps changed`);
    for (const sample of record.samples) {
      player.seek(sample.step);
      assert.deepEqual(fightDigest(player.state), sample.state, `${record.scene}@${sample.step}: guide state changed`);
    }
  }
  for (const record of baseline.viewer) {
    const player = viewer(record);
    player.pause();
    assert.equal(player.totalSteps, record.total, `${record.char}/${record.scene}/${record.outcome}: total steps changed`);
    for (const sample of record.samples) {
      player.seek(sample.step);
      assert.deepEqual(fightDigest(player.state), sample.state, `${record.char}/${record.scene}/${record.outcome}@${sample.step}: viewer state changed`);
    }
  }
});

test('forward playback keeps the recorded event order of the DEV viewer', () => {
  for (const record of baseline.viewer) {
    assert.deepEqual(forwardEvents(viewer(record)), record.events, `${record.char}/${record.scene}/${record.outcome}: events changed`);
  }
});

test('play, pause and resume move only while playing', () => {
  const player = viewer(baseline.viewer[0]);
  assert.equal(player.playing, true);
  player.advance(.05);
  const started = player.currentStep;
  assert.ok(started > 0, 'default playback advances');
  player.pause();
  const paused = player.currentStep;
  player.advance(.1);
  assert.equal(player.currentStep, paused, 'paused playback ignores frames');
  player.play();
  assert.equal(player.playing, true);
  player.advance(.05);
  assert.ok(player.currentStep > paused, 'resume continues from the paused step');
});

test('seek clamps, rounds and rebuilds exactly on both consumers', () => {
  const guide = new MovePreview(previewScene('jab'));
  const player = viewer(baseline.viewer[0]);
  for (const each of [guide, player]) {
    each.pause();
    const total = each.totalSteps;
    each.seek(total);
    assert.equal(each.currentStep, total);
    assert.equal(each.playing, false, 'the end pauses playback');
    each.seek(-5);
    assert.equal(each.currentStep, 0, 'negative seeks clamp to the start');
    each.seek(total + 50);
    assert.equal(each.currentStep, total, 'overflow seeks clamp to the end');
    each.seek(total / 2);
    assert.equal(each.currentStep, Math.round(total / 2));
    each.seek(2.6);
    assert.equal(each.currentStep, 3, 'fractional seeks round to the nearest step');
    each.seek(Number.NaN);
    assert.equal(each.currentStep, 0, 'NaN seeks normalize to the start');
    assert.equal(each.state.player.x, 600, 'the rebuilt state is the clean start');
  }
});

test('looping wraps at the end and a stopped one-shot stays at the end', () => {
  const looping = new MovePreview(previewScene('jab'));
  looping.seek(looping.totalSteps - 1);
  looping.play();
  looping.advance(STEP * 4);
  assert.equal(looping.currentStep, 0, 'the loop restarts from the clean start');
  assert.equal(looping.playing, true);

  const once = new MovePreview(previewScene('jab'));
  once.loop = false;
  once.seek(once.totalSteps - 1);
  once.play();
  once.advance(STEP * 4);
  assert.equal(once.currentStep, once.totalSteps);
  assert.equal(once.playing, false);
  once.advance(.2);
  assert.equal(once.currentStep, once.totalSteps, 'a stopped one-shot never steps past the end');
  once.play();
  assert.equal(once.playing, false, 'play at the end without loop does nothing');

  const restart = new MovePreview(previewScene('jab'));
  restart.seek(restart.totalSteps);
  restart.play();
  assert.equal(restart.currentStep, 0);
  assert.equal(restart.playing, true);
});

test('the loop boundary and seek rebuilds keep each consumer remainder policy', () => {
  // The guide drops leftover frame time by rebuilding the loop from seek(0) with an empty accumulator.
  const guide = new MovePreview(previewScene('jab'));
  guide.pause();
  guide.seek(guide.totalSteps - 1);
  guide.play();
  guide.advance(STEP * 2.5);
  assert.equal(guide.currentStep, 0);

  // The DEV viewer keeps the accumulator, so the remaining half step continues into the new cycle.
  const player = viewer(baseline.viewer[0]);
  player.pause();
  player.seek(player.totalSteps - 1);
  player.play();
  player.advance(STEP * 2.5);
  assert.equal(player.currentStep, 1);

  // The same policy applies to seek rebuilds: the guide starts clean, the viewer keeps the fraction.
  const guideSeek = new MovePreview(previewScene('jab'));
  guideSeek.play();
  guideSeek.advance(STEP * .5);
  guideSeek.seek(10);
  guideSeek.advance(STEP * 1.5);
  assert.equal(guideSeek.currentStep, 11);

  const viewerSeek = viewer(baseline.viewer[0]);
  viewerSeek.play();
  viewerSeek.advance(STEP * .5);
  viewerSeek.seek(10);
  viewerSeek.advance(STEP * 1.5);
  assert.equal(viewerSeek.currentStep, 12);
});

test('DEV speed scales scene time; the guide runs at the fixed rate', () => {
  const record = baseline.viewer[0];
  const expected: [number, number][] = [[.25, 3], [1, 12], [2, 24]];
  for (const [speed, steps] of expected) {
    const player = viewer(record);
    player.pause();
    player.seek(0);
    player.play();
    player.setSpeed(speed);
    player.advance(.1);
    assert.equal(player.currentStep, steps, `${speed}x must advance ${steps} steps`);
  }
});

test('dt is clamped and non-finite frames cannot poison the accumulator', () => {
  const guide = new MovePreview(previewScene('jab'));
  guide.advance(0);
  guide.advance(-.5);
  guide.advance(Number.NaN);
  assert.equal(guide.currentStep, 0);
  assert.equal(guide.playing, true, 'an invalid frame does not pause playback');
  guide.advance(.1);
  assert.ok(guide.currentStep > 0, 'playback still works after an invalid frame');

  const long = new MovePreview(previewScene('jab'));
  long.advance(10);
  assert.equal(long.currentStep, 30, 'a long frame is clamped to a quarter second of steps');
});

test('seeking and rebuilding never replay sound or visual events', () => {
  const record = baseline.viewer.find(candidate => candidate.scene === 'doublePiston')!;
  const player = viewer(record);
  const log: number[] = [];
  player.onEvents = fight => { for (let index = 0; index < fight.events.length; index++) log.push(player.currentStep); };
  player.loop = false;
  while (player.playing) player.advance(1 / 60);
  const forward = [...log];
  assert.ok(forward.length >= 2, 'the two-contact move plays its events forward');

  player.seek(0);
  player.seek(Math.floor(player.totalSteps / 2));
  player.seek(0);
  assert.deepEqual(log, forward, 'seek rebuilds stay silent');

  player.play();
  while (player.playing) player.advance(1 / 60);
  assert.deepEqual(log.slice(forward.length), forward, 'forward playback keeps the same event order');
});

test('scene switches and separate instances own independent playback state', () => {
  const first = viewer(baseline.viewer[0]);
  const second = viewer(baseline.viewer[0]);
  first.advance(.1);
  assert.ok(first.currentStep > 0);
  assert.equal(second.currentStep, 0, 'a second instance keeps its own step');
  assert.notEqual(first.state, second.state, 'instances never share a fight');

  const total = first.totalSteps;
  first.seek(Math.floor(total / 2));
  assert.equal(second.currentStep, 0, 'seeking one preview does not move the other');

  first.setScene('boxer', sceneById(characterById('boxer'), 'cross'), 'hit');
  assert.equal(first.currentStep, 0);
  assert.equal(first.playing, true);
  // The trusted injection starts the move during the first step, not at setup.
  first.advance(2 * STEP);
  assert.equal(first.state.player.action?.kind, 'cross');
  assert.ok(!first.state.player.action?.contacts?.length);
  assert.equal(second.currentStep, 0);

  first.setScene('boxer', sceneById(characterById('boxer'), 'down'), 'hit');
  assert.equal(first.state.player.action, null, 'a second switch rebuilds from the scene, not the old action');
  first.advance(2 * STEP);
  assert.equal(first.state.worker.action?.kind, 'sweep');
  assert.equal(first.sceneId, 'down');

  const guide = new MovePreview(previewScene('jab'));
  const other = new MovePreview(previewScene('jab'));
  guide.advance(.1);
  assert.ok(guide.currentStep > 0);
  assert.equal(other.currentStep, 0);
  assert.notEqual(guide.state, other.state);
});

test('the KO scene replays the real ending and restarts from the recorded state', () => {
  const player = viewer(baseline.viewer.find(candidate => candidate.scene === 'ko')!);
  player.pause();
  assert.equal(player.state.phase, 'ending', 'the KO scene starts from the recorded ending state');
  player.seek(player.totalSteps);
  assert.equal(player.state.ending?.stage, 'fade');
  assert.equal(player.playing, false);
  player.restart();
  assert.equal(player.currentStep, 0);
  assert.equal(player.playing, true);
  assert.equal(player.state.phase, 'ending');
});
