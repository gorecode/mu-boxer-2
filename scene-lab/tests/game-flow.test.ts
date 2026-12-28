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
import {
  fightArena, fightCharacter, fightOpponent, firstStageId, isStageId, stageArena, stageById, stageOpponent, stages,
  temporaryEncounter,
} from '../src/game/route.ts';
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
  return createFlowState();
}

function beginRun(): FlowState {
  let state = act(menu(), { type: 'new-game' });
  state = act(state, { type: 'intro-ready', token: token(state) });
  return act(state, { type: 'intro-end', token: token(state) });
}

function workerFight(): FlowState {
  let state = beginRun();
  state = finishCutscene(state);
  return finishCutscene(state);
}

/** Wins the launched fight and returns the next cutscene. */
function winFight(state: FlowState): FlowState {
  let next = ready(state);
  next = act(next, { type: 'fight-result', token: token(next), outcome: 'win' });
  assert.equal(next.screen.kind === 'fight' && next.screen.result, 'win');
  return act(next, { type: 'fight-continue', token: token(next) });
}

/** Plays the Worker fight and the precinct cutscene into the launched Officer fight. */
function precinctFight(): FlowState {
  const cutscene = winFight(workerFight());
  assert.equal(currentStage(cutscene), 'precinct');
  return finishCutscene(cutscene);
}

test('route is the approved ordered chain with seven real fights and no temporary story-dummy fight', () => {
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
    ['worker', 'precinct', 'animator', 'slider', 'service', 'queue', 'bandit'],
  );
  assert.deepEqual(stages.filter((stage) => stage.encounter?.kind !== 'fight' && stage.encounter !== null), []);
  const authored = {
    worker: { opponent: 'Рабочий', character: 'worker', arena: 'courtyard', temporary: false },
    precinct: { opponent: 'Участковый', character: 'officer', arena: 'precinct-office', temporary: false },
    animator: { opponent: 'Аниматор', character: 'animator', arena: 'shopfront', temporary: false },
    slider: { opponent: 'Неформал', character: 'slider', arena: 'underpass', temporary: false },
    service: { opponent: 'Анжелика', character: 'angelika', arena: 'dressing-room', temporary: false },
    queue: { opponent: 'Бабка', character: 'grandma', arena: 'mfc-queue', temporary: false },
    bandit: { opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office', temporary: false },
  } as const;
  for (const [id, expected] of Object.entries(authored) as Array<[keyof typeof authored, typeof authored[keyof typeof authored]]>) {
    const stage = stageById(id);
    assert.equal(stage.encounter?.kind, 'fight');
    assert.equal(stage.encounter?.kind === 'fight' ? stage.encounter.opponent : null, expected.opponent);
    assert.equal(stage.encounter?.kind === 'fight' ? stage.encounter.character : null, expected.character);
    assert.equal(stage.encounter?.kind === 'fight' ? stage.encounter.arena : null, expected.arena);
    assert.equal(stageOpponent(stage), expected.opponent);
    assert.equal(fightOpponent(stage), expected.character);
    assert.equal(fightCharacter(id), expected.character);
    assert.equal(stageArena(stage), expected.arena);
    assert.equal(fightArena(id), expected.arena);
    assert.equal(temporaryEncounter(stage), expected.temporary);
    assert.equal(stage.encounter?.kind === 'fight' && stage.encounter.temporary === true, expected.temporary);
  }
  assert.equal(stageById('prologue').encounter, null);
  assert.equal(stageById('epilogue').encounter, null);
  assert.equal(stageOpponent(stageById('prologue')), null);
  assert.equal(temporaryEncounter(stageById('epilogue')), false);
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

test('the page starts at the menu; the backstory replays the intro and returns to its item', () => {
  const initial = createFlowState();
  assert.deepEqual(initial.screen, { kind: 'menu' });
  assert.equal(currentToken(initial), undefined);

  const backstory = act(initial, { type: 'backstory' });
  assert.deepEqual(backstory.screen, { kind: 'intro', token: 1, context: 'backstory', load: 'loading', paused: false });
  const natural = act(act(backstory, { type: 'intro-ready', token: 1 }), { type: 'intro-end', token: 1 });
  assert.deepEqual(natural.screen, { kind: 'menu', focus: 'backstory' });
  assert.deepEqual(act(natural, { type: 'intro-end', token: 1 }).screen, natural.screen);

  const skipped = act(backstory, { type: 'intro-skip', token: 1 });
  assert.deepEqual(skipped.screen, { kind: 'menu', focus: 'backstory' });

  const replay = act(skipped, { type: 'backstory' });
  assert.equal(replay.screen.kind, 'intro');
  assert.equal(replay.screen.kind === 'intro' && replay.screen.context, 'backstory');
  assert.equal(token(replay), 2);
  assert.deepEqual(
    act(replay, { type: 'intro-skip', token: 1 }).screen,
    { kind: 'intro', token: 2, context: 'backstory', load: 'loading', paused: false },
  );
  const replayDone = act(act(replay, { type: 'intro-ready', token: 2 }), { type: 'intro-end', token: 2 });
  assert.deepEqual(replayDone.screen, { kind: 'menu', focus: 'backstory' });
});

test('the intro pause menu holds the frame and only an explicit action ends the route', () => {
  const started = act(createFlowState(), { type: 'new-game' });
  const ready = act(started, { type: 'intro-ready', token: 1 });

  let paused = act(ready, { type: 'intro-pause', token: 1 });
  assert.deepEqual(paused.screen, { kind: 'intro', token: 1, context: 'new-game', load: 'ready', paused: true });
  // While paused, neither a completion nor a skip may move the story.
  assert.deepEqual(act(paused, { type: 'intro-end', token: 1 }).screen, paused.screen);
  assert.deepEqual(act(paused, { type: 'intro-skip', token: 1 }).screen, paused.screen);
  assert.deepEqual(act(paused, { type: 'intro-pause', token: 1 }).screen, paused.screen);

  // The menu continues from the same launch, and a resume without a pause is inert.
  const resumed = act(paused, { type: 'intro-resume', token: 1 });
  assert.deepEqual(resumed.screen, { kind: 'intro', token: 1, context: 'new-game', load: 'ready', paused: false });
  assert.deepEqual(act(resumed, { type: 'intro-resume', token: 1 }).screen, resumed.screen);
  assert.equal(act(resumed, { type: 'intro-end', token: 1 }).screen.kind, 'cutscene');

  // After the natural end the intro screen is gone: a late pause of the old
  // launch, or one addressed to the new screen, is stale and inert.
  const next = act(resumed, { type: 'intro-end', token: 1 });
  assert.equal(next.screen.kind, 'cutscene');
  assert.deepEqual(act(next, { type: 'intro-pause', token: 1 }).screen, next.screen);
  assert.deepEqual(act(next, { type: 'intro-pause', token: 2 }).screen, next.screen);
  assert.deepEqual(act(next, { type: 'intro-resume', token: 1 }).screen, next.screen);

  // The explicit main-menu action quits from the paused intro of any context.
  paused = act(ready, { type: 'intro-pause', token: 1 });
  const quit = act(paused, { type: 'quit-to-menu', token: 1 });
  assert.deepEqual(quit.screen, { kind: 'menu' });

  const backstory = act(quit, { type: 'backstory' });
  assert.equal(backstory.screen.kind, 'intro');
  assert.deepEqual(act(backstory, { type: 'quit-to-menu', token: 2 }).screen, { kind: 'menu' });
});

test('the intro can open its pause menu while loading and quit from an error', () => {
  let state = act(createFlowState(), { type: 'new-game' });
  state = act(state, { type: 'intro-pause', token: 1 });
  assert.equal(state.screen.kind === 'intro' && state.screen.paused, true);
  // Art arriving during the menu pause still marks the launch ready.
  state = act(state, { type: 'intro-ready', token: 1 });
  assert.deepEqual(state.screen, { kind: 'intro', token: 1, context: 'new-game', load: 'ready', paused: true });
  assert.deepEqual(act(state, { type: 'intro-resume', token: 1 }).screen, {
    kind: 'intro', token: 1, context: 'new-game', load: 'ready', paused: false,
  });

  state = act(createFlowState(), { type: 'backstory' });
  state = act(state, { type: 'intro-error', token: 1 });
  assert.equal(state.screen.kind === 'intro' && state.screen.load, 'error');
  const quit = act(state, { type: 'quit-to-menu', token: 1 });
  assert.deepEqual(quit.screen, { kind: 'menu' });
  assert.deepEqual(act(quit, { type: 'quit-to-menu', token: 1 }).screen, quit.screen);
});

test('a new game plays the same intro first: natural end and skip both open the prologue, not the menu', () => {
  const started = act(createFlowState(), { type: 'new-game' });
  assert.deepEqual(started.screen, { kind: 'intro', token: 1, context: 'new-game', load: 'loading', paused: false });
  assert.equal(currentStage(started), undefined, 'the intro is not a story stage');

  const natural = act(act(started, { type: 'intro-ready', token: 1 }), { type: 'intro-end', token: 1 });
  assert.match(natural.screen.kind, /^cutscene$/);
  assert.deepEqual(natural.screen, { kind: 'cutscene', stage: 'prologue', token: 2, load: 'loading', paused: false });

  const skipped = act(act(started, { type: 'intro-ready', token: 1 }), { type: 'intro-skip', token: 1 });
  assert.deepEqual(skipped.screen, { kind: 'cutscene', stage: 'prologue', token: 2, load: 'loading', paused: false });

  assert.deepEqual(
    act(skipped, { type: 'intro-skip', token: 1 }).screen,
    skipped.screen,
    'the skip of the finished intro cannot skip the prologue too',
  );
  assert.deepEqual(act(skipped, { type: 'intro-end', token: 1 }).screen, skipped.screen);

  const prologueReady = act(skipped, { type: 'stage-ready', token: 2 });
  const prologueSkipped = act(prologueReady, { type: 'scene-skip', token: 2 });
  assert.equal(prologueSkipped.screen.kind, 'cutscene');
  assert.equal(currentStage(prologueSkipped), 'worker');
});

test('intro loading and error cannot complete the intro; retry keeps its context', () => {
  let state = act(createFlowState(), { type: 'new-game' });
  assert.deepEqual(act(state, { type: 'intro-end', token: 1 }).screen, state.screen);

  state = act(state, { type: 'intro-error', token: 1 });
  assert.deepEqual(state.screen, { kind: 'intro', token: 1, context: 'new-game', load: 'error', paused: false });
  assert.deepEqual(act(state, { type: 'intro-end', token: 1 }).screen, state.screen);
  assert.deepEqual(
    act(state, { type: 'intro-retry' }).screen,
    { kind: 'intro', token: 2, context: 'new-game', load: 'loading', paused: false },
  );

  const retried = act(state, { type: 'intro-retry' });
  assert.deepEqual(act(retried, { type: 'intro-ready', token: 1 }).screen, retried.screen);
  const loaded = act(retried, { type: 'intro-ready', token: 2 });
  assert.deepEqual(act(loaded, { type: 'intro-end', token: 2 }).screen.kind, 'cutscene');

  const backstory = act(createFlowState(), { type: 'backstory' });
  const broken = act(backstory, { type: 'intro-error', token: 1 });
  assert.deepEqual(
    act(broken, { type: 'intro-retry' }).screen,
    { kind: 'intro', token: 2, context: 'backstory', load: 'loading', paused: false },
  );

  assert.deepEqual(
    act(broken, { type: 'intro-skip', token: 1 }).screen,
    { kind: 'menu', focus: 'backstory' },
    'a failed backstory can still be left to the menu',
  );
});

test('complete route visits every stage, seven fights and the completed screen exactly once', () => {
  let state = beginRun();
  const cutscenes: string[] = [];
  const fights: string[] = [];

  for (const stage of stages) {
    assert.equal(state.screen.kind, 'cutscene', `cutscene of ${stage.id}`);
    assert.equal(currentStage(state), stage.id);
    cutscenes.push(stage.id);

    state = finishCutscene(state);

    if (stage.encounter?.kind === 'fight') {
      assert.equal(state.screen.kind, 'fight');
      assert.equal(currentStage(state), stage.id);
      assert.equal(fightArena(currentStage(state)!), stage.encounter.arena);
      assert.equal(fightOpponent(stageById(currentStage(state)!)), stage.encounter.character);
      state = ready(state);
      state = act(state, { type: 'fight-result', token: token(state), outcome: 'win' });
      assert.equal(state.screen.kind, 'fight');
      assert.equal(state.screen.kind === 'fight' && state.screen.result, 'win');
      state = act(state, { type: 'fight-continue', token: token(state) });
      fights.push(stage.id);
    } else if (stage.next) {
      assert.equal(state.screen.kind, 'cutscene');
    } else {
      assert.equal(state.screen.kind, 'completed');
    }
  }

  assert.deepEqual(cutscenes, stages.map((stage) => stage.id));
  assert.deepEqual(fights, ['worker', 'precinct', 'animator', 'slider', 'service', 'queue', 'bandit']);
  assert.deepEqual(state.screen, { kind: 'completed' });
  assert.equal(currentToken(state), undefined);
  assert.deepEqual(act(state, { type: 'back-to-menu' }).screen, { kind: 'menu' });
});

test('the Officer fight continues into the Animator chapter only from its win result', () => {
  const state = precinctFight();
  assert.equal(state.screen.kind, 'fight');
  assert.equal(currentStage(state), 'precinct');
  assert.equal(fightArena('worker'), 'courtyard', 'Worker still starts outside');
  assert.equal(fightArena(currentStage(state)!), 'precinct-office', 'the precinct encounter binds the office');
  assert.equal(state.screen.kind === 'fight' && state.screen.result, null);

  const winReady = ready(state);
  const win = act(winReady, { type: 'fight-result', token: token(winReady), outcome: 'win' });
  assert.equal(win.screen.kind === 'fight' && win.screen.result, 'win');
  const next = act(win, { type: 'fight-continue', token: token(win) });
  assert.equal(next.screen.kind, 'cutscene');
  assert.equal(currentStage(next), 'animator');

  for (const outcome of ['loss', 'draw'] as const) {
    let lost = ready(precinctFight());
    lost = act(lost, { type: 'fight-result', token: token(lost), outcome });
    assert.deepEqual(act(lost, { type: 'fight-continue', token: token(lost) }).screen, lost.screen);
    const retry = act(lost, { type: 'fight-retry', token: token(lost) });
    assert.equal(currentStage(retry), 'precinct');
    assert.equal(fightArena(currentStage(retry)!), 'precinct-office');
    assert.equal(retry.screen.kind === 'fight' && retry.screen.result, null);
    assert.notEqual(token(retry), token(lost));
  }

  // An image-load failure retries the same precinct screen and therefore the same office arena.
  const failedFight = ready(precinctFight());
  const failed = act(failedFight, { type: 'stage-error', token: token(failedFight) });
  assert.equal(failed.screen.kind, 'fight');
  assert.equal(failed.screen.kind === 'fight' && failed.screen.load, 'error');
  const retried = act(failed, { type: 'stage-retry' });
  assert.equal(currentStage(retried), 'precinct');
  assert.equal(fightArena(currentStage(retried)!), 'precinct-office');
  assert.notEqual(token(retried), token(failedFight));
});

test('the released Bandit bandit fight enters from cutscene end and skip, retries loss and draw, and advances to epilogue only on win', () => {
  for (const transition of ['scene-end', 'scene-skip'] as const) {
    const cutscene = act(createFlowState(), { type: 'resume-chapter', stage: 'bandit' });
    assert.equal(cutscene.screen.kind, 'cutscene');
    const context = ready(cutscene);
    const fight = act(context, { type: transition, token: token(context) });
    assert.equal(fight.screen.kind, 'fight');
    assert.equal(currentStage(fight), 'bandit');
    assert.equal(fight.screen.kind === 'fight' && fight.screen.load, 'loading');
    assert.equal(fight.screen.kind === 'fight' && fight.screen.result, null);
    assert.equal(fightOpponent(stageById('bandit')), 'bandit');
    assert.equal(stageOpponent(stageById('bandit')), 'Бандит');
    assert.equal(fightArena(stageById('bandit').id), 'mfc-manager-office');
    assert.equal(temporaryEncounter(stageById('bandit')), false);
    assert.equal(currentStage(fight), 'bandit');
  }
  for (const outcome of ['loss', 'draw'] as const) {
    let state = act(createFlowState(), { type: 'resume-chapter', stage: 'bandit' });
    const cutsceneToken = token(state);
    state = ready(state);
    state = act(state, { type: 'scene-skip', token: cutsceneToken });
    const fight = ready(state);
    const launchToken = token(fight);
    const failed = act(fight, { type: 'fight-result', token: launchToken, outcome });
    assert.equal(failed.screen.kind === 'fight' && failed.screen.result, outcome);
    assert.equal(failed.campaign, 'bandit');
    assert.deepEqual(act(failed, { type: 'fight-continue', token: launchToken }).screen, failed.screen);
    const retry = act(failed, { type: 'fight-retry', token: launchToken });
    assert.equal(retry.screen.kind, 'fight');
    assert.equal(currentStage(retry), 'bandit');
    assert.equal(retry.screen.kind === 'fight' && retry.screen.load, 'loading');
    assert.equal(retry.screen.kind === 'fight' && retry.screen.result, null);
    assert.equal(fightOpponent(stageById(currentStage(retry)!)), 'bandit', 'the retry keeps the released Bandit identity');
    assert.equal(fightArena(stageById('bandit').id), 'mfc-manager-office', 'the retry keeps the manager office arena');
    assert.notEqual(token(retry), launchToken);
    assert.deepEqual(act(retry, { type: 'stage-ready', token: launchToken }).screen, retry.screen);
    assert.deepEqual(act(retry, { type: 'stage-error', token: launchToken }).screen, retry.screen);
    assert.deepEqual(act(retry, { type: 'fight-result', token: launchToken, outcome: 'win' }).screen, retry.screen, 'a stale result cannot advance the retry');
    assert.deepEqual(act(retry, { type: 'fight-retry', token: launchToken }).screen, retry.screen);
    const paused = act(ready(retry), { type: 'stage-pause', token: token(retry) });
    assert.deepEqual(act(paused, { type: 'fight-result', token: token(retry), outcome: 'loss' }).screen, paused.screen);
    assert.deepEqual(act(paused, { type: 'fight-retry', token: token(retry) }).screen, paused.screen);
    const resumed = act(paused, { type: 'stage-resume', token: token(paused) });
    const won = act(resumed, { type: 'fight-result', token: token(resumed), outcome: 'win' });
    assert.deepEqual(act(won, { type: 'fight-retry', token: token(won) }).screen, won.screen);
    const next = act(won, { type: 'fight-continue', token: token(won) });
    assert.equal(next.screen.kind, 'cutscene');
    assert.equal(currentStage(next), 'epilogue', 'a Bandit win advances directly to the epilogue');
    assert.equal(stageOpponent(stageById('epilogue')), null);
  }
});

test('the released Angelika service fight enters from cutscene end and skip, retries loss and draw, and advances to queue only on win', () => {
  for (const transition of ['scene-end', 'scene-skip'] as const) {
    const cutscene = act(createFlowState(), { type: 'resume-chapter', stage: 'service' });
    assert.equal(cutscene.screen.kind, 'cutscene');
    const context = ready(cutscene);
    const fight = act(context, { type: transition, token: token(context) });
    assert.equal(fight.screen.kind, 'fight');
    assert.equal(currentStage(fight), 'service');
    assert.equal(fight.screen.kind === 'fight' && fight.screen.load, 'loading');
    assert.equal(fight.screen.kind === 'fight' && fight.screen.result, null);
    assert.equal(fightOpponent(stageById('service')), 'angelika');
    assert.equal(stageOpponent(stageById('service')), 'Анжелика');
    assert.equal(fightArena(stageById('service').id), 'dressing-room');
    assert.equal(temporaryEncounter(stageById('service')), false);
    assert.equal(currentStage(fight), 'service');
  }
  for (const outcome of ['loss', 'draw'] as const) {
    let state = act(createFlowState(), { type: 'resume-chapter', stage: 'service' });
    const cutsceneToken = token(state);
    state = ready(state);
    state = act(state, { type: 'scene-skip', token: cutsceneToken });
    const fight = ready(state);
    const launchToken = token(fight);
    const failed = act(fight, { type: 'fight-result', token: launchToken, outcome });
    assert.equal(failed.screen.kind === 'fight' && failed.screen.result, outcome);
    assert.equal(failed.campaign, 'service');
    assert.deepEqual(act(failed, { type: 'fight-continue', token: launchToken }).screen, failed.screen);
    const retry = act(failed, { type: 'fight-retry', token: launchToken });
    assert.equal(retry.screen.kind, 'fight');
    assert.equal(currentStage(retry), 'service');
    assert.equal(retry.screen.kind === 'fight' && retry.screen.load, 'loading');
    assert.equal(retry.screen.kind === 'fight' && retry.screen.result, null);
    assert.equal(fightOpponent(stageById(currentStage(retry)!)), 'angelika', 'the retry keeps the released Angelika identity');
    assert.equal(fightArena(stageById('service').id), 'dressing-room', 'the retry keeps the dressing-room arena');
    assert.notEqual(token(retry), launchToken);
    assert.deepEqual(act(retry, { type: 'fight-result', token: launchToken, outcome: 'win' }).screen, retry.screen, 'a stale result cannot advance the retry');
    const won = act(ready(retry), { type: 'fight-result', token: token(ready(retry)), outcome: 'win' });
    const next = act(won, { type: 'fight-continue', token: token(won) });
    assert.equal(next.screen.kind, 'cutscene');
    assert.equal(currentStage(next), 'queue', 'a service win advances to the Queue chapter');
    assert.equal(stageOpponent(stageById('queue')), 'Бабка');
  }
});

test('the released Grandma queue fight enters from cutscene end and skip, retries loss and draw, and advances to bandit only on win', () => {
  for (const transition of ['scene-end', 'scene-skip'] as const) {
    const cutscene = act(createFlowState(), { type: 'resume-chapter', stage: 'queue' });
    assert.equal(cutscene.screen.kind, 'cutscene');
    assert.equal(currentStage(cutscene), 'queue');
    const context = ready(cutscene);
    const fight = act(context, { type: transition, token: token(context) });
    assert.equal(fight.screen.kind, 'fight');
    assert.equal(currentStage(fight), 'queue');
    assert.equal(fight.screen.kind === 'fight' && fight.screen.load, 'loading');
    assert.equal(fight.screen.kind === 'fight' && fight.screen.result, null);
    assert.equal(fightOpponent(stageById('queue')), 'grandma');
    assert.equal(stageOpponent(stageById('queue')), 'Бабка');
    assert.equal(fightArena(stageById('queue').id), 'mfc-queue');
    assert.equal(temporaryEncounter(stageById('queue')), false);
    assert.equal(stageById('queue').next, 'bandit');
  }
  for (const outcome of ['loss', 'draw'] as const) {
    let state = act(createFlowState(), { type: 'resume-chapter', stage: 'queue' });
    const cutsceneToken = token(state);
    state = ready(state);
    state = act(state, { type: 'scene-skip', token: cutsceneToken });
    const fight = ready(state);
    const launchToken = token(fight);
    const failed = act(fight, { type: 'fight-result', token: launchToken, outcome });
    assert.equal(failed.screen.kind === 'fight' && failed.screen.result, outcome);
    assert.equal(failed.campaign, 'queue');
    assert.deepEqual(act(failed, { type: 'fight-continue', token: launchToken }).screen, failed.screen);
    const retry = act(failed, { type: 'fight-retry', token: launchToken });
    assert.equal(retry.screen.kind, 'fight');
    assert.equal(currentStage(retry), 'queue');
    assert.equal(retry.screen.kind === 'fight' && retry.screen.load, 'loading');
    assert.equal(retry.screen.kind === 'fight' && retry.screen.result, null);
    assert.equal(fightOpponent(stageById(currentStage(retry)!)), 'grandma', 'the retry keeps the released Grandma identity');
    assert.equal(fightArena(stageById('queue').id), 'mfc-queue', 'the retry keeps the MFC Queue arena');
    assert.notEqual(token(retry), launchToken);
    assert.deepEqual(act(retry, { type: 'fight-result', token: launchToken, outcome: 'win' }).screen, retry.screen, 'a stale result cannot advance the retry');
    const won = act(ready(retry), { type: 'fight-result', token: token(ready(retry)), outcome: 'win' });
    const next = act(won, { type: 'fight-continue', token: token(won) });
    assert.equal(next.screen.kind, 'cutscene');
    assert.equal(currentStage(next), 'bandit', 'a Queue win advances to the Bandit chapter');
    assert.equal(stageOpponent(stageById('bandit')), 'Бандит');
  }
});

test('a Story art-load error never completes the fight or launches the next stage', () => {
  for (const stage of ['animator', 'slider', 'service', 'queue', 'bandit'] as const) {
    let state = act(createFlowState(), { type: 'resume-chapter', stage });
    state = ready(state);
    state = act(state, { type: 'scene-end', token: token(state) });
    const failedLaunch = token(state);
    const errored = act(state, { type: 'stage-error', token: failedLaunch });
    assert.equal(errored.screen.kind, 'fight');
    assert.equal(errored.screen.kind === 'fight' && errored.screen.stage, stage);
    assert.equal(errored.screen.kind === 'fight' && errored.screen.load, 'error');
    assert.equal(errored.screen.kind === 'fight' && errored.screen.result, null);
    assert.equal(currentStage(errored), stage);
    assert.equal(errored.campaign, stage);
    for (const action of [
      { type: 'fight-result', token: failedLaunch, outcome: 'win' },
      { type: 'fight-continue', token: failedLaunch },
      { type: 'scene-end', token: failedLaunch },
      { type: 'stage-ready', token: failedLaunch },
    ] as const) {
      assert.deepEqual(act(errored, action).screen, errored.screen);
    }
    const retried = act(errored, { type: 'stage-retry' });
    assert.equal(retried.screen.kind, 'fight');
    assert.equal(currentStage(retried), stage);
    assert.equal(retried.screen.kind === 'fight' && retried.screen.load, 'loading');
    assert.equal(retried.screen.kind === 'fight' && retried.screen.result, null);
    assert.equal(stageArena(stageById(currentStage(retried)!)), stageById(stage).encounter!.arena);
    assert.notEqual(token(retried), failedLaunch);
    const quit = act(errored, { type: 'quit-to-menu', token: failedLaunch });
    assert.deepEqual(quit.screen, { kind: 'menu' });
  }
});

test('the Worker fight keeps the shared courtyard on normal scene end, skip and retry, and victory opens the precinct scene', () => {
  const natural = finishCutscene(finishCutscene(beginRun()));
  assert.equal(natural.screen.kind, 'fight');
  assert.equal(currentStage(natural), 'worker');
  assert.equal(fightArena(currentStage(natural)!), 'courtyard');

  const failed = act(natural, { type: 'stage-error', token: token(natural) });
  assert.equal(failed.screen.kind, 'fight');
  assert.equal(failed.screen.kind === 'fight' && failed.screen.load, 'error');
  const retried = act(failed, { type: 'stage-retry' });
  assert.equal(currentStage(retried), 'worker');
  assert.equal(fightArena(currentStage(retried)!), 'courtyard');

  const retryReady = ready(retried);
  const lost = act(retryReady, { type: 'fight-result', token: token(retryReady), outcome: 'loss' });
  const fightRetry = act(lost, { type: 'fight-retry', token: token(lost) });
  assert.equal(currentStage(fightRetry), 'worker');
  assert.equal(fightArena(currentStage(fightRetry)!), 'courtyard');
  const naturalNext = winFight(fightRetry);
  assert.equal(currentStage(naturalNext), 'precinct');
  assert.equal(stageById(currentStage(naturalNext)!).scene, 'precinct');

  const workerCutscene = finishCutscene(beginRun());
  const skipReady = ready(workerCutscene);
  const skipped = act(skipReady, { type: 'scene-skip', token: token(skipReady) });
  assert.equal(skipped.screen.kind, 'fight');
  assert.equal(currentStage(skipped), 'worker');
  assert.equal(fightArena(currentStage(skipped)!), 'courtyard');
  const skippedNext = winFight(skipped);
  assert.equal(currentStage(skippedNext), 'precinct');
  assert.equal(stageById(currentStage(skippedNext)!).scene, 'precinct');
});

test('normal cutscene end and skip both launch the Officer fight in the office', () => {
  for (const transition of ['scene-end', 'scene-skip'] as const) {
    const cutscene = winFight(workerFight());
    assert.equal(currentStage(cutscene), 'precinct');
    const context = ready(cutscene);
    assert.equal(context.screen.kind, 'cutscene');
    const fight = act(context, { type: transition, token: token(context) });
    assert.equal(fight.screen.kind, 'fight');
    assert.equal(currentStage(fight), 'precinct');
    assert.equal(fightArena(currentStage(fight)!), 'precinct-office');
    // A load failure retry re-enters the same precinct stage and arena.
    const failed = act(fight, { type: 'stage-error', token: token(fight) });
    assert.equal(failed.screen.kind === 'fight' && failed.screen.load, 'error');
    const retried = act(failed, { type: 'stage-retry' });
    assert.equal(currentStage(retried), 'precinct');
    assert.equal(fightArena(currentStage(retried)!), 'precinct-office');
    assert.notEqual(token(retried), token(fight));
  }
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
  assert.equal(state.screen.kind, 'fight');
  assert.equal(currentStage(state), 'precinct');
  state = ready(state);
  const officerToken = token(state);
  state = act(state, { type: 'fight-result', token: officerToken, outcome: 'win' });
  state = act(state, { type: 'fight-continue', token: officerToken });
  assert.equal(currentStage(state), 'animator');
  assert.deepEqual(act(state, { type: 'scene-end', token: precinctToken }).screen, state.screen);

  const stale = act(state, { type: 'quit-to-menu', token: workerToken });
  assert.equal(currentStage(stale), 'animator');

  state = act(state, { type: 'quit-to-menu', token: token(state) });
  assert.deepEqual(state.screen, { kind: 'menu' });
  const restart = act(state, { type: 'new-game' });
  assert.equal(restart.screen.kind, 'intro');
  assert.equal(restart.screen.kind === 'intro' && restart.screen.context, 'new-game');
  assert.deepEqual(act(restart, { type: 'fight-continue', token: workerToken }).screen, restart.screen);
  assert.deepEqual(act(restart, { type: 'new-game' }).screen, restart.screen);
  assert.deepEqual(act(restart, { type: 'backstory' }).screen, restart.screen);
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

test('a failed chapter can be skipped explicitly, and its failure never counts as a win', () => {
  const chapter = act(createFlowState(), { type: 'resume-chapter', stage: 'bandit' });
  const launched = token(chapter);
  const failed = act(chapter, { type: 'stage-error', token: launched });
  assert.equal(act(failed, { type: 'scene-end', token: launched }), failed);
  assert.equal(act(failed, { type: 'scene-skip', token: launched + 1 }), failed);
  const retry = act(failed, { type: 'stage-retry' });
  assert.equal(act(retry, { type: 'scene-skip', token: launched }), retry);
  const fight = act(failed, { type: 'scene-skip', token: launched });
  assert.deepEqual(fight.screen, { kind: 'fight', stage: 'bandit', token: launched + 1, load: 'loading', paused: false, result: null });
  assert.equal(fight.campaign, 'bandit');
  assert.equal(act(fight, { type: 'fight-continue', token: token(fight) }), fight);
});

test('skipping a chapter cutscene opens its fight, and skipping the finale opens the ending', () => {
  const reach = (id: string) => {
    let state = beginRun();
    while (currentStage(state) !== id) {
      if (state.screen.kind === 'cutscene') state = finishCutscene(state);
      else if (state.screen.kind === 'fight') state = winFight(state);
      else assert.fail(state.screen.kind);
    }
    return ready(state);
  };

  const animatorState = reach('animator');
  const animatorFight = act(animatorState, { type: 'scene-skip', token: token(animatorState) });
  assert.equal(animatorFight.screen.kind, 'fight');
  assert.equal(currentStage(animatorFight), 'animator');
  assert.equal(fightArena(currentStage(animatorFight)!), 'shopfront');
  assert.equal(fightOpponent(stageById('animator')), 'animator', 'the Animator chapter is a real fight (#858)');
  assert.equal(temporaryEncounter(stageById('animator')), false);
  assert.equal(animatorFight.screen.kind === 'fight' && animatorFight.screen.result, null);
  const sliderState = reach('slider');
  const sliderFight = act(sliderState, { type: 'scene-skip', token: token(sliderState) });
  assert.equal(sliderFight.screen.kind, 'fight');
  assert.equal(currentStage(sliderFight), 'slider');
  assert.equal(fightArena(currentStage(sliderFight)!), 'underpass');
  assert.equal(fightOpponent(stageById('slider')), 'slider', 'the Slider chapter is a real fight (#943)');
  assert.equal(temporaryEncounter(stageById('slider')), false);
  assert.equal(sliderFight.screen.kind === 'fight' && sliderFight.screen.result, null);
  const serviceState = reach('service');
  const serviceFight = act(serviceState, { type: 'scene-skip', token: token(serviceState) });
  assert.equal(serviceFight.screen.kind, 'fight');
  assert.equal(currentStage(serviceFight), 'service');
  assert.equal(fightArena(currentStage(serviceFight)!), 'dressing-room');
  assert.equal(fightOpponent(stageById('service')), 'angelika', 'the Angelika chapter is a real fight (#1090)');
  assert.equal(temporaryEncounter(stageById('service')), false);
  assert.equal(serviceFight.screen.kind === 'fight' && serviceFight.screen.result, null);
  const queueState = reach('queue');
  const queueFight = act(queueState, { type: 'scene-skip', token: token(queueState) });
  assert.equal(queueFight.screen.kind, 'fight');
  assert.equal(currentStage(queueFight), 'queue');
  assert.equal(fightArena(currentStage(queueFight)!), 'mfc-queue');
  assert.equal(fightOpponent(stageById('queue')), 'grandma', 'the Grandma chapter is a real fight (#1020)');
  assert.equal(temporaryEncounter(stageById('queue')), false);
  assert.equal(queueFight.screen.kind === 'fight' && queueFight.screen.result, null);
  const banditState = reach('bandit');
  const banditFight = act(banditState, { type: 'scene-skip', token: token(banditState) });
  assert.equal(banditFight.screen.kind, 'fight');
  assert.equal(currentStage(banditFight), 'bandit');
  assert.equal(fightArena(currentStage(banditFight)!), 'mfc-manager-office');
  assert.equal(fightOpponent(stageById('bandit')), 'bandit', 'the Bandit chapter is a real fight (#1042)');
  assert.equal(temporaryEncounter(stageById('bandit')), false);
  assert.equal(banditFight.screen.kind === 'fight' && banditFight.screen.result, null);
  const finale = reach('epilogue');
  assert.deepEqual(act(finale, { type: 'scene-skip', token: token(finale) }).screen, { kind: 'completed' });
});

test('every Story fight exits to the menu, and the next entry restarts the story from the prologue', () => {
  const reachFight = (id: string): FlowState => {
    let state = beginRun();
    while (!(state.screen.kind === 'fight' && currentStage(state) === id)) {
      if (state.screen.kind === 'cutscene') state = finishCutscene(state);
      else if (state.screen.kind === 'fight') state = winFight(state);
      else assert.fail(state.screen.kind);
    }
    return state;
  };

  for (const id of ['worker', 'precinct', 'animator', 'slider', 'service', 'queue', 'bandit'] as const) {
    let state = ready(reachFight(id));
    const launch = token(state);
    assert.equal(state.screen.kind, 'fight');
    assert.equal(currentStage(state), id);
    assert.equal(temporaryEncounter(stageById(id)), false);
    state = act(state, { type: 'stage-pause', token: launch });
    state = act(state, { type: 'quit-to-menu', token: launch });
    assert.deepEqual(state.screen, { kind: 'menu' });
    assert.equal(currentToken(state), undefined, 'the run is released');
    assert.equal(currentStage(state), undefined, 'the run is released');
    assert.deepEqual(act(state, { type: 'fight-continue', token: launch }).screen, state.screen, 'a released fight answers no actions');
    assert.deepEqual(act(state, { type: 'fight-result', token: launch, outcome: 'win' }).screen, state.screen);

    state = act(state, { type: 'new-game' });
    assert.equal(state.screen.kind, 'intro');
    assert.equal(state.screen.kind === 'intro' && state.screen.context, 'new-game');
    state = act(state, { type: 'intro-skip', token: token(state) });
    assert.equal(currentStage(state), firstStageId);
  }
});

test('completed ending does not loop; screens keep their own state', () => {
  let state = menu();
  state = beginRun();
  state = finishCutscene(finishCutscene(state));
  assert.equal(state.screen.kind, 'fight');

  state = act(ready(state), { type: 'fight-result', token: token(state), outcome: 'win' });
  state = act(state, { type: 'fight-continue', token: token(state) });
  assert.equal(currentStage(state), 'precinct');

  while (state.screen.kind !== 'completed') {
    if (state.screen.kind === 'cutscene') state = finishCutscene(state);
    else if (state.screen.kind === 'fight') state = winFight(state);
    else assert.fail(`unexpected ${state.screen.kind} while finishing the run`);
  }
  assert.deepEqual(state.screen, { kind: 'completed' });
  state = act(state, { type: 'back-to-menu' });
  assert.deepEqual(state.screen, { kind: 'menu' });
  assert.deepEqual(act(state, { type: 'new-game' }).screen.kind, 'intro');
});

test('returning from DEV or settings refocuses that menu item; every other menu entry is plain', () => {
  assert.deepEqual(menu().screen, { kind: 'menu' });

  const dev = act(menu(), { type: 'open-dev-tools' });
  assert.deepEqual(dev.screen, { kind: 'dev' });
  const back = act(dev, { type: 'dev-back' });
  assert.deepEqual(back.screen, { kind: 'menu', focus: 'dev' });

  const settings = act(menu(), { type: 'open-settings' });
  assert.deepEqual(settings.screen, { kind: 'settings' });
  assert.deepEqual(act(settings, { type: 'settings-back' }).screen, { kind: 'menu', focus: 'settings' });
  assert.deepEqual(act(settings, { type: 'dev-back' }).screen, { kind: 'settings' }, 'DEV back ignores the settings screen');
  assert.deepEqual(act(menu(), { type: 'settings-back' }).screen, { kind: 'menu' }, 'settings back stays in the menu');

  const run = act(back, { type: 'new-game' });
  assert.equal(run.screen.kind, 'intro');
  assert.equal(run.screen.kind === 'intro' && run.screen.context, 'new-game', 'the focused menu still starts a run');

  const replay = act(back, { type: 'backstory' });
  assert.deepEqual(
    act(replay, { type: 'intro-skip', token: token(replay) }).screen,
    { kind: 'menu', focus: 'backstory' },
  );

  const fromBackstory = act(menu(), { type: 'backstory' });
  const finished = act(act(fromBackstory, { type: 'intro-ready', token: token(fromBackstory) }), { type: 'intro-end', token: token(fromBackstory) });
  assert.deepEqual(finished.screen, { kind: 'menu', focus: 'backstory' }, 'the backstory return selects its own item');
});
