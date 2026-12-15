import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CAMPAIGN_VERSION, campaignStorageKey, decodeCampaign, encodeCampaign } from '../src/game/campaign.ts';
import { loadCampaign, saveCampaign, type CampaignStorage } from '../src/game/campaign-store.ts';
import {
  createFlowState,
  currentStage,
  currentToken,
  reduceFlow,
  type FlowAction,
  type FlowState,
} from '../src/game/flow.ts';
import { stages, type StageId } from '../src/game/route.ts';
import { settingsStorageKey } from '../src/game/settings-store.ts';

function act(state: FlowState, action: FlowAction): FlowState {
  return reduceFlow(state, action);
}

function token(state: FlowState): number {
  const value = currentToken(state);
  assert.equal(typeof value, 'number');
  return value!;
}

function ready(state: FlowState): FlowState {
  assert.ok(state.screen.kind === 'cutscene' || state.screen.kind === 'fight');
  return act(state, { type: 'stage-ready', token: token(state) });
}

function finishCutscene(state: FlowState): FlowState {
  const current = token(state);
  return act(ready(state), { type: 'scene-end', token: current });
}

function beginRun(): FlowState {
  let state = act(createFlowState(), { type: 'new-game' });
  assert.equal(state.campaign, null);
  state = act(state, { type: 'intro-ready', token: token(state) });
  return act(state, { type: 'intro-end', token: token(state) });
}

function memoryStorage(seed: Record<string, string> = {}): CampaignStorage & { snapshot(): Record<string, string> } {
  const store = new Map(Object.entries(seed));
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
    snapshot: () => Object.fromEntries(store),
  };
}

test('a new game records the prologue only when that chapter opens', () => {
  const started = act(createFlowState(), { type: 'new-game' });
  assert.equal(started.campaign, null);
  assert.equal(started.screen.kind, 'intro');

  const errored = act(started, { type: 'intro-error', token: token(started) });
  assert.equal(errored.campaign, null);
  const retried = act(act(errored, { type: 'intro-retry' }), { type: 'intro-ready', token: 2 });
  assert.equal(retried.campaign, null);

  const prologue = act(retried, { type: 'intro-end', token: token(retried) });
  assert.equal(prologue.screen.kind, 'cutscene');
  assert.equal(currentStage(prologue), 'prologue');
  assert.equal(prologue.campaign, 'prologue');

  const skipped = act(act(createFlowState(), { type: 'new-game' }), { type: 'intro-skip', token: 1 });
  assert.equal(skipped.campaign, 'prologue');
  assert.equal(currentStage(skipped), 'prologue');

  let backstory = act(createFlowState(), { type: 'backstory' });
  backstory = act(act(backstory, { type: 'intro-ready', token: 1 }), { type: 'intro-end', token: 1 });
  assert.equal(backstory.screen.kind, 'menu');
  assert.equal(backstory.campaign, null);
});

test('a story win records the next chapter before Continue, and a skipped pre-fight stays on that chapter', () => {
  let state = beginRun();
  state = finishCutscene(state);
  assert.equal(currentStage(state), 'worker');
  assert.equal(state.campaign, 'worker');

  const fight = finishCutscene(state);
  assert.equal(fight.screen.kind, 'fight');
  assert.equal(currentStage(fight), 'worker');
  assert.equal(fight.campaign, 'worker');
  assert.equal(fight.screen.kind === 'fight' && fight.screen.result, null);

  const won = act(ready(fight), { type: 'fight-result', token: token(fight), outcome: 'win' });
  assert.equal(won.screen.kind, 'fight');
  assert.equal(won.screen.kind === 'fight' && won.screen.result, 'win');
  assert.equal(currentStage(won), 'worker');
  assert.equal(won.campaign, 'precinct');

  const continued = act(won, { type: 'fight-continue', token: token(won) });
  assert.equal(currentStage(continued), 'precinct');
  assert.equal(continued.screen.kind, 'cutscene');
  assert.equal(continued.campaign, 'precinct');
  assert.equal(act(continued, { type: 'fight-result', token: token(won), outcome: 'win' }).campaign, 'precinct');
  assert.equal(act(continued, { type: 'fight-continue', token: token(won) }).campaign, 'precinct');
});

test('resume opens the saved chapter cutscene with a fresh token and a new fight', () => {
  let state = beginRun();
  state = finishCutscene(state);
  const fight = ready(finishCutscene(state));
  const previousToken = token(fight);
  const won = act(fight, { type: 'fight-result', token: previousToken, outcome: 'win' });
  assert.equal(won.campaign, 'precinct');

  const storage = memoryStorage({ [settingsStorageKey]: '{"version":1,"locale":"en"}' });
  saveCampaign(storage, won.campaign);
  assert.equal(storage.snapshot()[settingsStorageKey], '{"version":1,"locale":"en"}');

  const reloaded = createFlowState();
  const chapter = loadCampaign(storage);
  assert.equal(chapter, 'precinct');
  const resumed = act(reloaded, { type: 'resume-chapter', stage: chapter! });
  assert.equal(resumed.screen.kind, 'cutscene');
  assert.equal(currentStage(resumed), 'precinct');
  assert.equal(resumed.campaign, 'precinct');
  assert.equal(token(resumed), 1);
  assert.notEqual(token(resumed), previousToken);

  const encounter = finishCutscene(resumed);
  assert.equal(encounter.screen.kind, 'fight');
  assert.equal(currentStage(encounter), 'precinct');
  assert.equal(encounter.screen.kind === 'fight' && encounter.screen.result, null);
  assert.equal(encounter.screen.kind === 'fight' && encounter.screen.load, 'loading');
  assert.notEqual(token(encounter), token(resumed));
  assert.equal(encounter.campaign, 'precinct');

  assert.equal(act(won, { type: 'resume-chapter', stage: 'epilogue' }).campaign, 'precinct');
  assert.equal(act(reloaded, { type: 'resume-chapter', stage: 'intro' }).screen.kind, 'menu');
});

test('the authored route records each entered successor and clears the checkpoint at completion', () => {
  let state = beginRun();
  assert.equal(state.campaign, 'prologue');

  for (const stage of stages) {
    assert.equal(currentStage(state), stage.id);
    assert.equal(state.campaign, stage.id);
    state = finishCutscene(state);

    if (stage.encounter?.kind === 'fight') {
      assert.equal(state.campaign, stage.id);
      state = ready(state);
      state = act(state, { type: 'fight-result', token: token(state), outcome: 'win' });
      assert.equal(state.screen.kind, 'fight');
      assert.equal(state.campaign, stage.next);
      state = act(state, { type: 'fight-continue', token: token(state) });
    } else if (stage.encounter?.kind === 'stub') {
      assert.equal(state.campaign, stage.id);
      state = act(state, { type: 'stub-continue' });
    }
  }

  assert.equal(state.screen.kind, 'completed');
  assert.equal(state.campaign, null);
  const menu = act(state, { type: 'back-to-menu' });
  assert.equal(menu.campaign, null);
  assert.equal(menu.screen.kind, 'menu');
});

test('loss, draw, retry, quit, load failure, pause and stale or non-story actions keep the chapter', () => {
  let state = beginRun();
  const prologue = token(state);
  state = act(state, { type: 'stage-error', token: prologue });
  assert.equal(state.campaign, 'prologue');
  state = ready(act(state, { type: 'stage-retry' }));
  assert.equal(state.campaign, 'prologue');
  state = act(state, { type: 'stage-pause', token: token(state) });
  assert.equal(state.screen.kind === 'cutscene' && state.screen.paused, true);
  assert.equal(state.campaign, 'prologue');
  state = act(state, { type: 'scene-end', token: token(state) });
  assert.equal(state.campaign, 'prologue');
  state = act(state, { type: 'stage-resume', token: token(state) });

  state = finishCutscene(state);
  const skippedFight = act(ready(state), { type: 'scene-skip', token: token(state) });
  assert.equal(skippedFight.screen.kind, 'fight');
  assert.equal(skippedFight.campaign, 'worker');

  for (const outcome of ['loss', 'draw'] as const) {
    let fight = ready(skippedFight);
    fight = act(fight, { type: 'fight-result', token: token(fight), outcome });
    assert.equal(fight.campaign, 'worker');
    const retry = act(fight, { type: 'fight-retry', token: token(fight) });
    assert.equal(currentStage(retry), 'worker');
    assert.equal(retry.screen.kind === 'fight' && retry.screen.result, null);
    assert.equal(retry.campaign, 'worker');
    assert.notEqual(token(retry), token(fight));
  }

  let fight = ready(skippedFight);
  fight = act(fight, { type: 'stage-pause', token: token(fight) });
  assert.equal(fight.campaign, 'worker');
  assert.equal(act(fight, { type: 'fight-result', token: token(fight), outcome: 'win' }).campaign, 'worker');
  const left = act(fight, { type: 'quit-to-menu', token: token(fight) });
  assert.equal(left.screen.kind, 'menu');
  assert.equal(left.campaign, 'worker');

  const versus = act(act(left, { type: 'open-versus' }), {
    type: 'versus-launch',
    lineup: { p1: 'boxer', p2: 'worker' },
    p2Controller: 'ai',
  });
  assert.equal(versus.screen.kind, 'versus');
  assert.equal(versus.campaign, 'worker');
  const settings = act(act(versus, { type: 'versus-quit', token: token(versus) }), { type: 'open-settings' });
  assert.equal(settings.campaign, 'worker');

  const epilogue = act(createFlowState(), { type: 'resume-chapter', stage: 'epilogue' });
  assert.equal(epilogue.campaign, 'epilogue');
  const during = act(ready(epilogue), { type: 'quit-to-menu', token: token(epilogue) });
  assert.equal(during.campaign, 'epilogue');
  assert.equal(during.screen.kind, 'menu');
});

test('a confirmed new game clears the saved chapter and starts again at the prologue', () => {
  const storage = memoryStorage();
  saveCampaign(storage, 'bandit');
  let state = act(createFlowState(), { type: 'resume-chapter', stage: loadCampaign(storage)! });
  assert.equal(state.campaign, 'bandit');
  state = act(act(ready(state), { type: 'quit-to-menu', token: token(state) }), { type: 'new-game' });
  assert.equal(state.campaign, null);
  assert.equal(state.screen.kind, 'intro');
  saveCampaign(storage, state.campaign);
  assert.equal(loadCampaign(storage), null);

  state = act(act(state, { type: 'intro-ready', token: token(state) }), { type: 'intro-end', token: token(state) });
  assert.equal(state.campaign, 'prologue');
  assert.equal(currentStage(state), 'prologue');
  saveCampaign(storage, state.campaign);
  assert.equal(loadCampaign(storage), 'prologue');
});

test('the shell initializer seeds the menu with the persisted chapter', () => {
  const storage = memoryStorage({ [campaignStorageKey]: encodeCampaign('bandit') });
  const state = createFlowState(undefined, loadCampaign(storage));
  assert.equal(state.screen.kind, 'menu');
  assert.equal(state.campaign, 'bandit');
  const resumed = act(state, { type: 'resume-chapter', stage: state.campaign! });
  assert.equal(currentStage(resumed), 'bandit');
  assert.equal(resumed.campaign, 'bandit');

  assert.equal(createFlowState(undefined, undefined).campaign, null);
  assert.equal(createFlowState(undefined, null).campaign, null);
  const corrupt = memoryStorage({ [campaignStorageKey]: '{' });
  assert.equal(loadCampaign(corrupt), null);
  assert.equal(createFlowState(undefined, loadCampaign(corrupt)).campaign, null);
});

test('campaign records round-trip and reject missing, invalid or unknown data', () => {
  for (const stage of stages.map((stage) => stage.id)) {
    assert.equal(decodeCampaign(encodeCampaign(stage)), stage);
  }
  const encoded = JSON.parse(encodeCampaign('precinct')) as { version: number; stage: StageId; extra?: boolean };
  assert.equal(encoded.version, CAMPAIGN_VERSION);
  assert.equal(encoded.stage, 'precinct');
  encoded.extra = true;
  assert.equal(decodeCampaign(JSON.stringify(encoded)), 'precinct');

  for (const raw of [null, undefined, '', '{', '[]', 'null', '"precinct"']) {
    assert.equal(decodeCampaign(raw), null);
  }
  assert.equal(decodeCampaign(JSON.stringify({ version: 99, stage: 'worker' })), null);
  assert.equal(decodeCampaign(JSON.stringify({ version: CAMPAIGN_VERSION, stage: 'intro' })), null);
  assert.equal(decodeCampaign(JSON.stringify({ version: CAMPAIGN_VERSION })), null);
  assert.equal(decodeCampaign(JSON.stringify({ stage: 'worker' })), null);
});

test('storage failures leave the campaign playable and do not invent a chapter', () => {
  const blocked: CampaignStorage = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('blocked'); },
    removeItem: () => { throw new Error('blocked'); },
  };
  assert.equal(loadCampaign(undefined), null);
  assert.equal(loadCampaign(blocked), null);
  assert.doesNotThrow(() => saveCampaign(blocked, 'worker'));
  assert.doesNotThrow(() => saveCampaign(undefined, null));

  const storage = memoryStorage({ [campaignStorageKey]: encodeCampaign('queue'), [settingsStorageKey]: 'settings' });
  assert.equal(loadCampaign(storage), 'queue');
  saveCampaign(storage, null);
  assert.equal(loadCampaign(storage), null);
  assert.equal(storage.snapshot()[settingsStorageKey], 'settings');
  assert.equal(Object.hasOwn(storage.snapshot(), campaignStorageKey), false);
});
