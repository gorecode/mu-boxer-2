import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createFlowState,
  currentStage,
  currentToken,
  reduceFlow,
  type FlowAction,
  type FlowState,
} from '../src/game/flow.ts';
import { firstStageId, isStageId, stageById, stages } from '../src/game/route.ts';
import { scenes } from '../src/scenes.ts';

function act(state: FlowState, action: FlowAction): FlowState {
  return reduceFlow(state, action);
}

function token(state: FlowState): number {
  const value = currentToken(state);
  assert.equal(typeof value, 'number', 'current screen has a launch token');
  return value!;
}

function ready(state: FlowState): FlowState {
  assert.ok(state.screen.kind === 'cutscene' || state.screen.kind === 'fight', 'a stage is launched');
  return act(state, { type: 'stage-ready', token: token(state) });
}

function finishCutscene(state: FlowState): FlowState {
  assert.equal(state.screen.kind, 'cutscene');
  const current = token(state);
  return act(ready(state), { type: 'scene-end', token: current });
}

function menu(): FlowState {
  let state = createFlowState();
  state = act(state, { type: 'intro-ready', token: token(state) });
  return act(state, { type: 'intro-end', token: token(state) });
}

function beginRun(): FlowState {
  return act(menu(), { type: 'new-game' });
}

function workerFight(): FlowState {
  let state = beginRun();
  state = finishCutscene(state);
  return finishCutscene(state);
}

test('route is the approved ordered chain with one real fight and six stubs', () => {
  assert.deepEqual(stages.map((stage) => stage.id), [
    'prologue', 'worker', 'precinct', 'animator', 'slider', 'service', 'queue', 'bandit', 'epilogue',
  ]);
  assert.equal(firstStageId, 'prologue');
  for (const [index, stage] of stages.entries()) {
    assert.equal(stage.next, stages[index + 1]?.id ?? null, `next after ${stage.id}`);
    assert.equal(stage.scene, stage.id);
    assert.ok(isStageId(stage.id));
  }
  assert.deepEqual(
    stages.filter((stage) => stage.encounter?.kind === 'fight').map((stage) => stage.id),
    ['worker'],
  );
  assert.deepEqual(
    stages.filter((stage) => stage.encounter?.kind === 'stub').map((stage) => stage.id),
    ['precinct', 'animator', 'slider', 'service', 'queue', 'bandit'],
  );
  assert.equal(stageById('service').encounter?.opponent, 'Анжелика');
  assert.equal(stageById('worker').encounter?.opponent, 'Рабочий');
  assert.equal(stageById('prologue').encounter, null);
  assert.equal(stageById('epilogue').encounter, null);
  assert.equal(isStageId('intro'), false);
  assert.equal(isStageId('unknown'), false);
});

test('every stage has an approved scene and multi-card endings stay inside the cutscene', () => {
  const sceneById = new Map(scenes.map((scene) => [scene.id, scene]));
  assert.deepEqual(
    scenes.filter((scene) => scene.id !== 'intro').map((scene) => scene.id),
    stages.map((stage) => stage.id),
  );
  for (const stage of stages) {
    assert.ok(sceneById.has(stage.scene), `missing scene for ${stage.id}`);
  }
  for (const id of ['animator', 'slider', 'service', 'bandit']) {
    const scene = sceneById.get(id)!;
    const fights = scene.cues.filter((cue) => cue.fight);
    assert.ok(fights.length >= 2, `${id} has a flash card and a battle title`);
    assert.ok(fights[0].end < scene.duration, `${id} ends after the first fight card`);
  }
});

test('intro ends naturally or skips into the menu, and replay returns there too', () => {
  const initial = createFlowState();
  assert.deepEqual(initial.screen, { kind: 'intro', token: 1, load: 'loading' });
  assert.equal(initial.soundEnabled, true);

  const natural = act(act(initial, { type: 'intro-ready', token: 1 }), { type: 'intro-end', token: 1 });
  assert.deepEqual(natural.screen, { kind: 'menu' });
  assert.deepEqual(act(natural, { type: 'intro-end', token: 1 }).screen, { kind: 'menu' });

  const skipped = act(initial, { type: 'intro-skip', token: 1 });
  assert.deepEqual(skipped.screen, { kind: 'menu' });

  const replay = act(skipped, { type: 'watch-intro' });
  assert.equal(replay.screen.kind, 'intro');
  assert.equal(token(replay), 2);
  assert.deepEqual(act(replay, { type: 'intro-skip', token: 1 }).screen, { kind: 'intro', token: 2, load: 'loading' });
  const replayDone = act(act(replay, { type: 'intro-ready', token: 2 }), { type: 'intro-end', token: 2 });
  assert.deepEqual(replayDone.screen, { kind: 'menu' });
});

test('intro loading and error cannot complete the intro; retry starts a fresh launch', () => {
  let state = createFlowState();
  assert.deepEqual(act(state, { type: 'intro-end', token: 1 }).screen, state.screen);

  state = act(state, { type: 'intro-error', token: 1 });
  assert.deepEqual(state.screen, { kind: 'intro', token: 1, load: 'error' });
  assert.deepEqual(act(state, { type: 'intro-end', token: 1 }).screen, state.screen);
  assert.deepEqual(act(state, { type: 'intro-retry' }).screen, { kind: 'intro', token: 2, load: 'loading' });

  const retried = act(state, { type: 'intro-retry' });
  assert.deepEqual(act(retried, { type: 'intro-ready', token: 1 }).screen, retried.screen);
  const loaded = act(retried, { type: 'intro-ready', token: 2 });
  assert.deepEqual(act(loaded, { type: 'intro-end', token: 2 }).screen, { kind: 'menu' });

  assert.deepEqual(act(state, { type: 'intro-skip', token: 1 }).screen, { kind: 'menu' });
});

test('complete route visits every stage, six stubs and the completed screen exactly once', () => {
  let state = beginRun();
  const cutscenes: string[] = [];
  const stubs: string[] = [];

  for (const stage of stages) {
    assert.equal(state.screen.kind, 'cutscene', `cutscene of ${stage.id}`);
    assert.equal(currentStage(state), stage.id);
    cutscenes.push(stage.id);

    state = finishCutscene(state);

    if (stage.encounter?.kind === 'fight') {
      assert.equal(state.screen.kind, 'fight');
      assert.equal(currentStage(state), 'worker');
      state = ready(state);
      state = act(state, { type: 'fight-result', token: token(state), outcome: 'win' });
      assert.equal(state.screen.kind, 'fight');
      assert.equal(state.screen.kind === 'fight' && state.screen.result, 'win');
      state = act(state, { type: 'fight-continue', token: token(state) });
    } else if (stage.encounter?.kind === 'stub') {
      assert.deepEqual(state.screen, { kind: 'stub', stage: stage.id });
      stubs.push(stage.id);
      state = act(state, { type: 'stub-continue' });
    }
  }

  assert.deepEqual(cutscenes, stages.map((stage) => stage.id));
  assert.deepEqual(stubs, ['precinct', 'animator', 'slider', 'service', 'queue', 'bandit']);
  assert.deepEqual(state.screen, { kind: 'completed' });
  assert.equal(currentToken(state), undefined);
  assert.deepEqual(act(state, { type: 'back-to-menu' }).screen, { kind: 'menu' });
});

test('a fight waits for the result screen, then a win and the continue button before the next chapter', () => {
  const state = workerFight();
  assert.equal(state.screen.kind, 'fight');
  assert.equal(state.screen.kind === 'fight' && state.screen.load, 'loading');
  assert.equal(state.screen.kind === 'fight' && state.screen.result, null);

  const winReady = ready(state);
  const win = act(winReady, { type: 'fight-result', token: token(winReady), outcome: 'win' });
  assert.equal(win.screen.kind, 'fight');
  assert.equal(win.screen.kind === 'fight' && win.screen.result, 'win');
  assert.equal(win.screen.kind === 'fight' && win.screen.stage, 'worker');
  assert.equal(currentStage(win), 'worker');

  const lateLoss = act(win, { type: 'fight-result', token: token(win), outcome: 'loss' });
  assert.equal(lateLoss.screen.kind === 'fight' && lateLoss.screen.result, 'win');

  const next = act(win, { type: 'fight-continue', token: token(win) });
  assert.equal(next.screen.kind, 'cutscene');
  assert.equal(currentStage(next), 'precinct');
});

test('loss and draw never open the next chapter but allow a fresh fight without the cutscene', () => {
  for (const outcome of ['loss', 'draw'] as const) {
    let state = ready(workerFight());
    state = act(state, { type: 'fight-result', token: token(state), outcome });
    assert.equal(state.screen.kind === 'fight' && state.screen.result, outcome);
    assert.equal(state.screen.kind === 'fight' && state.screen.stage, 'worker');

    assert.deepEqual(
      act(state, { type: 'fight-continue', token: token(state) }).screen,
      state.screen,
    );

    const retry = act(state, { type: 'fight-retry', token: token(state) });
    assert.equal(retry.screen.kind, 'fight');
    assert.equal(currentStage(retry), 'worker');
    assert.equal(retry.screen.kind === 'fight' && retry.screen.load, 'loading');
    assert.equal(retry.screen.kind === 'fight' && retry.screen.result, null);
    assert.notEqual(token(retry), token(state));

    state = act(ready(retry), { type: 'fight-result', token: token(retry), outcome: 'win' });
    state = act(state, { type: 'fight-continue', token: token(state) });
    assert.equal(currentStage(state), 'precinct');
  }
});

test('fight exit and invalid menu actions cannot skip a chapter', () => {
  let state = ready(workerFight());
  state = act(state, { type: 'fight-result', token: token(state), outcome: 'win' });
  assert.deepEqual(act(state, { type: 'fight-retry', token: token(state) }).screen, state.screen);
  assert.deepEqual(act(state, { type: 'back-to-menu' }).screen, state.screen);
  assert.deepEqual(act(state, { type: 'scene-end', token: token(state) }).screen, state.screen);

  state = act(state, { type: 'quit-to-menu', token: token(state) });
  assert.deepEqual(state.screen, { kind: 'menu' });
  assert.deepEqual(act(state, { type: 'stub-continue' }).screen, state.screen);
  assert.deepEqual(act(state, { type: 'back-to-menu' }).screen, state.screen);
});

test('loading, error and pause are never completion, victory or a fight result', () => {
  let state = beginRun();
  assert.equal(state.screen.kind, 'cutscene');
  const loading = token(state);
  assert.deepEqual(act(state, { type: 'scene-end', token: loading }).screen, state.screen);
  assert.deepEqual(act(state, { type: 'stage-pause', token: loading }).screen, state.screen);

  state = act(state, { type: 'stage-error', token: loading });
  assert.equal(state.screen.kind === 'cutscene' && state.screen.load, 'error');
  assert.deepEqual(act(state, { type: 'scene-end', token: loading }).screen, state.screen);

  state = act(state, { type: 'stage-retry' });
  assert.equal(state.screen.kind === 'cutscene' && state.screen.load, 'loading');
  assert.notEqual(token(state), loading);
  assert.deepEqual(act(state, { type: 'stage-ready', token: loading }).screen, state.screen);

  state = ready(state);
  state = act(state, { type: 'stage-pause', token: token(state) });
  assert.equal(state.screen.kind === 'cutscene' && state.screen.paused, true);
  assert.deepEqual(act(state, { type: 'scene-end', token: token(state) }).screen, state.screen);
  state = act(state, { type: 'stage-resume', token: token(state) });
  state = act(state, { type: 'scene-end', token: token(state) });
  assert.equal(currentStage(state), 'worker');

  let fightState = finishCutscene(state);
  assert.equal(fightState.screen.kind, 'fight');
  const fightToken = token(fightState);
  assert.deepEqual(
    act(fightState, { type: 'fight-result', token: fightToken, outcome: 'win' }).screen,
    fightState.screen,
  );
  fightState = act(fightState, { type: 'stage-error', token: fightToken });
  assert.equal(fightState.screen.kind === 'fight' && fightState.screen.load, 'error');
  assert.deepEqual(
    act(fightState, { type: 'fight-result', token: fightToken, outcome: 'win' }).screen,
    fightState.screen,
  );
  fightState = ready(act(fightState, { type: 'stage-retry' }));
  fightState = act(fightState, { type: 'stage-pause', token: token(fightState) });
  assert.deepEqual(
    act(fightState, { type: 'fight-result', token: token(fightState), outcome: 'win' }).screen,
    fightState.screen,
  );
});

test('repeated, closed and previous-run events never advance the story', () => {
  let state = beginRun();
  const prologueToken = token(state);
  state = finishCutscene(state);
  assert.equal(currentStage(state), 'worker');
  assert.deepEqual(act(state, { type: 'scene-end', token: prologueToken }).screen, state.screen);

  state = finishCutscene(state);
  assert.equal(state.screen.kind, 'fight');
  state = ready(state);
  const workerToken = token(state);
  state = act(state, { type: 'scene-end', token: workerToken });
  assert.equal(state.screen.kind, 'fight');

  state = act(state, { type: 'fight-result', token: workerToken, outcome: 'win' });
  state = act(state, { type: 'fight-continue', token: workerToken });
  assert.equal(currentStage(state), 'precinct');
  const precinctToken = token(state);
  state = ready(state);
  state = act(state, { type: 'scene-end', token: precinctToken });
  assert.deepEqual(state.screen, { kind: 'stub', stage: 'precinct' });
  state = act(state, { type: 'stub-continue' });
  assert.equal(currentStage(state), 'animator');
  assert.deepEqual(act(state, { type: 'stub-continue' }).screen, state.screen);
  assert.deepEqual(act(state, { type: 'scene-end', token: precinctToken }).screen, state.screen);

  const stale = act(state, { type: 'quit-to-menu', token: workerToken });
  assert.equal(currentStage(stale), 'animator');

  state = act(state, { type: 'quit-to-menu', token: token(state) });
  assert.deepEqual(state.screen, { kind: 'menu' });
  const restart = act(state, { type: 'new-game' });
  assert.equal(currentStage(restart), 'prologue');
  assert.deepEqual(act(restart, { type: 'fight-continue', token: workerToken }).screen, restart.screen);
  assert.deepEqual(act(restart, { type: 'new-game' }).screen, restart.screen);
  assert.deepEqual(act(restart, { type: 'watch-intro' }).screen, restart.screen);
});

test('scene skip follows the natural continuation and does not award a fight', () => {
  let state = beginRun();
  const prologue = token(state);
  assert.equal(act(state, { type: 'scene-skip', token: prologue }).screen, state.screen);
  state = ready(state);
  state = act(state, { type: 'scene-skip', token: prologue });
  assert.equal(currentStage(state), 'worker');
  assert.equal(state.screen.kind, 'cutscene');
  assert.equal(act(state, { type: 'scene-skip', token: prologue }).screen, state.screen);

  const worker = token(state);
  assert.equal(act(state, { type: 'scene-skip', token: worker }).screen, state.screen);
  state = ready(state);
  state = act(state, { type: 'stage-pause', token: worker });
  assert.equal(act(state, { type: 'scene-skip', token: worker }).screen, state.screen);
  state = act(state, { type: 'stage-resume', token: worker });
  state = act(state, { type: 'scene-skip', token: worker });
  assert.equal(state.screen.kind, 'fight');
  assert.equal(state.screen.kind === 'fight' && state.screen.result, null);
  assert.equal(state.screen.kind === 'fight' && state.screen.stage, 'worker');
  assert.equal(act(state, { type: 'intro-skip', token: token(state) }).screen, state.screen);
  assert.equal(act(state, { type: 'scene-skip', token: worker }).screen, state.screen);
});

test('skipping a stub chapter opens that stub, and skipping the finale opens the ending', () => {
  const reach = (id: string) => {
    let state = beginRun();
    while (currentStage(state) !== id) {
      if (state.screen.kind === 'cutscene') state = finishCutscene(state);
      else if (state.screen.kind === 'fight') {
        state = ready(state);
        state = act(state, { type: 'fight-result', token: token(state), outcome: 'win' });
        state = act(state, { type: 'fight-continue', token: token(state) });
      } else if (state.screen.kind === 'stub') state = act(state, { type: 'stub-continue' });
      else assert.fail(state.screen.kind);
    }
    return ready(state);
  };

  const precinctState = reach('precinct');
  assert.deepEqual(act(precinctState, { type: 'scene-skip', token: token(precinctState) }).screen, { kind: 'stub', stage: 'precinct' });
  const finale = reach('epilogue');
  assert.deepEqual(act(finale, { type: 'scene-skip', token: token(finale) }).screen, { kind: 'completed' });
});

test('completed ending does not loop and the sound setting survives runs and screens', () => {
  let state = act(createFlowState(), { type: 'set-sound', enabled: false });
  assert.equal(state.screen.kind, 'intro');
  assert.equal(state.soundEnabled, false);
  state = act(state, { type: 'intro-skip', token: token(state) });
  assert.equal(state.soundEnabled, false);

  state = act(state, { type: 'new-game' });
  assert.equal(state.soundEnabled, false);
  state = finishCutscene(finishCutscene(state));
  assert.equal(state.screen.kind, 'fight');
  assert.equal(state.soundEnabled, false);

  state = act(state, { type: 'set-sound', enabled: true });
  assert.equal(state.soundEnabled, true);
  state = act(ready(state), { type: 'fight-result', token: token(state), outcome: 'win' });
  state = act(state, { type: 'fight-continue', token: token(state) });
  assert.equal(currentStage(state), 'precinct');

  while (state.screen.kind !== 'completed') {
    if (state.screen.kind === 'cutscene') state = finishCutscene(state);
    else if (state.screen.kind === 'stub') state = act(state, { type: 'stub-continue' });
    else assert.fail(`unexpected ${state.screen.kind} while finishing the run`);
  }
  assert.deepEqual(state.screen, { kind: 'completed' });
  state = act(state, { type: 'back-to-menu' });
  assert.deepEqual(state.screen, { kind: 'menu' });
  assert.equal(state.soundEnabled, true);
  assert.deepEqual(act(state, { type: 'new-game' }).soundEnabled, true);
});

test('returning from DEV refocuses the DEV menu item; every other menu entry is plain', () => {
  assert.deepEqual(menu().screen, { kind: 'menu' });

  const dev = act(menu(), { type: 'open-dev-tools' });
  assert.deepEqual(dev.screen, { kind: 'dev' });
  const back = act(dev, { type: 'dev-back' });
  assert.deepEqual(back.screen, { kind: 'menu', focus: 'dev' });

  const run = act(back, { type: 'new-game' });
  assert.equal(currentStage(run), 'prologue', 'the focused menu still starts a run');

  const replay = act(back, { type: 'watch-intro' });
  assert.deepEqual(act(replay, { type: 'intro-skip', token: token(replay) }).screen, { kind: 'menu' });
});
