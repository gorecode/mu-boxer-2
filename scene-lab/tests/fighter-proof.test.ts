import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { createVersusMatch, reduceVersusMatch, resolveVersusMatchup, type VersusMatchEvent } from '../src/game/versus-match.ts';
import { createVersusSelectState, reduceVersusSelect, versusCharacter } from '../src/game/versus-select.ts';
import { createScenarioFight, missingRequirements } from '../src/lab-common/scenario-script.ts';
import { arena } from '../src/getup-lab/scenarios.ts';
import { idleFallbackWalkDraw, officerWalkStride } from '../src/fight/boxer-animation.ts';
import { FIGHTERS, fighterIds, fighterRoster } from '../src/fight/fighters.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { lessonEligible, lessonIds, lessonMissingCapabilities, prepareLesson } from '../src/fight/lessons.ts';
import { sessionOf } from '../src/fight/model.ts';
import { createPvPRound, type RoundOutcome } from '../src/fight/pvp.ts';
import { FightReplayRecorder, FightReplayRunner, LOCAL_BUILD, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { createFightState } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, InputEvent } from '../src/fight/types.ts';
import { characterById, viewerCharacters } from '../src/animation-viewer/catalog.ts';
import { parseView } from '../src/animation-viewer/url.ts';
import { resolveScene } from '../src/animation-viewer/scenarios.ts';
import { fightOpponent, stages, stageById, type Stage } from '../src/game/route.ts';
import { proofRegistry, SCOUT_ID, SCOUT_WALK_STRIDE } from './fixtures/proof-fighters.ts';

const dt = 1 / 120;
const idleRegistry = proofRegistry('idle');
const walkRegistry = proofRegistry('walk');

const input = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput => ({
  held: { left: false, right: false, down: false, up: false, block: false, ...held },
  events,
  jump: false,
  dodge: false,
});

const idle = input();

/** Drives a live session through its real fixed-step entry for `seconds` of model time. */
const runSeconds = (session: FightSession, frame: FightInput, seconds: number): void => {
  for (let i = 0; i < Math.round(seconds / dt); i++) session.stepFrame(frame);
};
/** Starts the round and walks through the 1.6 s countdown into the live phase. */
const runLive = (session: FightSession, frame: FightInput = idle): void => {
  session.start();
  runSeconds(session, frame, 2);
};

test('the proof registry registers the fourth fighter through the one registry path', () => {
  assert.deepEqual(idleRegistry.ids, ['boxer', 'worker', 'officer', 'scout'], 'declaration order, shipping fighters first');
  assert.deepEqual(fighterRoster(idleRegistry), ['boxer', 'worker', 'scout'], 'the scout is selectable everywhere; the campaign Officer alone stays out');
  assert.deepEqual(fighterIds(idleRegistry), ['boxer', 'worker', 'officer', 'scout']);
  assert.deepEqual(fighterRoster(), ['boxer', 'worker', 'animator', 'slider', 'grandma', 'bandit', 'angelika'], 'the built-in registry stays untouched by the proof (#1090, #1020, #1042)');
  const scout = idleRegistry.descriptor('scout');
  assert.equal(scout.art.spriteSet, 'officer');
  assert.deepEqual([...scout.art.idle.poses], [1], 'the scout owns the second Officer cel — an idle identity no shipping fighter declares');
  assert.equal(scout.art.walk, null, 'the base variant owns no walk clip');
  assert.deepEqual([...scout.grants], [], 'an idle-only fighter: no grants at all');
  assert.deepEqual([...scout.commands], []);
  assert.equal(scout.policy, undefined, 'no named policy: the generic neutral default answers the CPU seat');
  assert.equal(scout.control, 'boxer', 'a distinct control family from the campaign-only Officer');
  assert.equal(scout.getup, 'natural');
  assert.equal(scout.roster, true);
  const walker = walkRegistry.descriptor('scout');
  assert.deepEqual([...walker.grants], ['walk'], 'the walk variant extends the same id through data only');
  assert.deepEqual(walker.art.walk && [...walker.art.walk.poses], [2, 3, 4, 5, 6, 7], 'the existing approved walk C clip, re-declared');
  assert.equal(SCOUT_WALK_STRIDE, officerWalkStride, 'the stride is the Officer\'s registered one — no new numbers');
});

test('a real session builds in both seats and both controller modes for the idle-only fixture', () => {
  for (const [p1, p2] of [['scout', 'boxer'], ['worker', 'scout'], ['scout', 'scout']] as const) {
    for (const p2Controller of ['human', 'ai'] as const) {
      const session = new FightSession('street', false, createFightState('street', false, {
        p1, p2, controllers: { p1: 'human', p2: p2Controller },
      }, idleRegistry), undefined, undefined, idleRegistry);
      assert.equal(session.fighters, idleRegistry);
      runLive(session);
      assert.equal(session.state.phase, 'fighting', `${p1} vs ${p2} (${p2Controller}) reaches the live phase`);
      assert.equal(session.state.player.action, null, 'the idle-only scout starts nothing');
      session.dispose();
    }
  }
});

test('the idle-only fixture plays a full CPU round that ties at the clock', () => {
  // Scout (p1, human) against the CPU Boxer: the scout cannot answer anything,
  // the Boxer fights by its own policy, nobody scores — the round must end in
  // the time-out draw, not in a silent fallback or an error.
  const round = createPvPRound({ p1: SCOUT_ID, p2: 'boxer', p2Controller: 'ai' }, idleRegistry);
  round.start();
  for (let i = 0; i < Math.round(2 / dt); i++) round.stepCpuRound(idle);
  let outcome: RoundOutcome | null = null;
  for (let i = 0; i < 120 * 100; i++) {
    round.stepCpuRound(idle);
    outcome = round.outcome();
    if (outcome) break;
  }
  assert.ok(outcome, 'the round reaches an outcome');
  assert.equal(outcome!.reason, 'time', 'a pair with no scoring seat ties at the clock');
  assert.equal(outcome!.winner, null);
  round.dispose();
});

test('a two-human versus round drives both seats against the fixture', () => {
  const round = createPvPRound({ p1: SCOUT_ID, p2: 'boxer', p2Controller: 'human' }, idleRegistry);
  round.start();
  for (let i = 0; i < Math.round(2 / dt); i++) round.stepFrame({ p1: idle, p2: idle });
  const x0 = round.state.player.x;
  for (let i = 0; i < 60; i++) round.stepFrame({ p1: input({ right: true }), p2: input({ left: true }) });
  assert.equal(round.state.player.x, x0, 'the idle-only scout answers no movement either: walking is a grant');
  assert.ok(round.state.worker.x < 1000, 'the human p2 seat walks by its own declaration');
  assert.equal(round.outcome(), null, 'nobody can score yet');
  round.dispose();
});

test('the walk grant plays the owned clip in a real session, forward and in reverse', () => {
  const session = new FightSession('street', false, createFightState('street', false, {
    p1: SCOUT_ID, p2: 'worker', controllers: { p1: 'human', p2: 'ai' },
  }, walkRegistry), undefined, undefined, walkRegistry);
  const fight = session.state;
  runLive(session);
  const x0 = fight.player.x;
  const forward = input({ right: true });
  runSeconds(session, forward, .4);
  assert.ok(fight.player.x > x0, 'the scout advances');
  const walked = fight.player.walk;
  assert.ok(walked !== null, 'the model keeps a walk phase: the declared clip drives it');
  const pose = idleFallbackWalkDraw(SCOUT_ID, fight.player, walkRegistry);
  assert.ok(pose !== null && [2, 3, 4, 5, 6, 7].includes(pose), `the drawn cel comes from the owned clip (got ${pose})`);
  const forwardPhase = walked!;
  runSeconds(session, input({ left: true }), .25);
  const backPhase = fight.player.walk;
  assert.ok(backPhase !== null && Math.abs(backPhase) < Math.abs(forwardPhase), 'the retreat rewinds the same signed phase');
  assert.ok(fight.player.x < x0 + 400, 'the retreat covers ground back');
  session.dispose();
});

test('the versus match reducer accepts the fixture lineup for human and CPU seats', () => {
  for (const p2Controller of ['human', 'ai'] as const) {
    const matchup = resolveVersusMatchup({ lineup: { p1: SCOUT_ID, p2: 'boxer' }, p2Controller, fighters: idleRegistry });
    const match = createVersusMatch(matchup);
    const step = reduceVersusMatch(match, { type: 'start' } as VersusMatchEvent, matchup);
    assert.equal(step.intent?.type, 'launch');
    assert.deepEqual(step.intent && 'matchup' in step.intent ? step.intent.matchup.lineup : null, { p1: 'scout', p2: 'boxer' });
    assert.equal(step.intent && 'matchup' in step.intent ? step.intent.matchup.fighters : null, idleRegistry);
  }
  assert.throws(() => resolveVersusMatchup({ lineup: { p1: SCOUT_ID, p2: 'boxer' }, fighters: FIGHTERS }),
    /Unknown versus lineup/, 'the same lineup under the built-in registry stays a named rejection');
});

test('the versus select state machine discovers the fixture through its roster', () => {
  const roster = idleRegistry.ids;
  let state = createVersusSelectState();
  state = reduceVersusSelect(state, { type: 'mode', mode: 'cpu' }, roster).state;
  state = reduceVersusSelect(state, { type: 'join', seat: 'p1', token: 1, sourceId: 'kbd' }, roster).state;
  // Point the human seat's cursor at the scout (index 3) and confirm.
  state = reduceVersusSelect(state, { type: 'point', seat: 'p1', token: 1, index: 3 }, roster).state;
  assert.equal(versusCharacter(state, 'p1', roster), 'scout');
  state = reduceVersusSelect(state, { type: 'confirm', seat: 'p1', token: 1 }, roster).state;
  assert.equal(state.cpuPick, false, 'the own-fighter confirm accepts the displayed CPU opponent');
  assert.equal(state.seats.p2.ready, true);
  // Pick the CPU opponent: the scout again, a legal idle-only mirror.
  state = reduceVersusSelect(state, { type: 'cancel', seat: 'p2', token: 1 }, roster).state;
  state = reduceVersusSelect(state, { type: 'point', seat: 'p2', token: 1, index: 3 }, roster).state;
  assert.equal(versusCharacter(state, 'p2', roster), 'scout');
  state = reduceVersusSelect(state, { type: 'confirm', seat: 'p2', token: 1 }, roster).state;
  assert.equal(state.phase, 'arena');
  assert.deepEqual(state.arena?.options, ['courtyard', 'precinct-office', 'shopfront', 'underpass', 'mfc-queue', 'dressing-room', 'mfc-manager-office']);
  state = reduceVersusSelect(state, { type: 'arena-confirm', seat: 'p1', token: 1 }, roster).state;
  assert.deepEqual(state.launch && { ...state.launch.lineup }, { p1: 'scout', p2: 'scout' });
  assert.equal(state.launch?.p2Controller, 'ai');
});

test('practice stages the fixture as trainee and dummy, with lessons resolved by the declaration', () => {
  const fight = prepareFreePractice({ player: SCOUT_ID, dummy: 'officer' }, 'idle', idleRegistry);
  const freeSession = sessionOf(fight);
  assert.equal(freeSession.fighters, idleRegistry);
  assert.equal(freeSession.state.match.p1, 'scout');
  assert.equal(freeSession.state.match.p2, 'officer');
  for (const id of lessonIds) {
    const actors = { player: SCOUT_ID, dummy: 'worker' } as const;
    const missing = lessonMissingCapabilities(id, actors, idleRegistry);
    assert.equal(lessonEligible(id, actors, idleRegistry), missing.length === 0);
    if (missing.length) {
      assert.throws(() => prepareLesson(id, actors, idleRegistry), /cannot stage this lineup/,
        `lesson ${id} refuses the idle-only trainee by name`);
    }
  }
  const walkActors = { player: SCOUT_ID, dummy: 'worker' } as const;
  assert.deepEqual(lessonMissingCapabilities('combo', walkActors, walkRegistry).map(entry => entry.ability), ['jab', 'cross', 'heavy'],
    'the walk grant alone does not unlock attack lessons');
  freeSession.dispose();
});

test('the lab scenario script builds real fixture sessions and resolves requirements by the registry', () => {
  const lineup = { p1: SCOUT_ID, p2: 'boxer' } as const;
  const neutral = { id: 'proof-neutral', label: 'proof', note: '', duration: 1, requires: {},
    setup: (): void => undefined, beats: [] };
  const fight = createScenarioFight(neutral, lineup, idleRegistry);
  assert.equal(fight.match.p1, 'scout', 'the camera/lighting scenario path stages the fixture');
  assert.equal(sessionOf(fight).fighters, idleRegistry);
  assert.deepEqual(missingRequirements({ p1: SCOUT_ID, p2: SCOUT_ID }, { scoring: true }, idleRegistry), [{ seat: 'p1', ability: 'scoring' }],
    'an idle-only pair names the missing scoring condition instead of a silent idle stand');
  assert.deepEqual(missingRequirements(lineup, { scoring: true }, idleRegistry), [],
    'the Boxer on the other seat carries the scoring condition');
  assert.deepEqual(missingRequirements({ p1: 'boxer', p2: 'boxer' }, { p1: ['jab'] }, idleRegistry), []);
  assert.deepEqual(missingRequirements({ p1: SCOUT_ID, p2: 'boxer' }, { p1: ['walk'] }, idleRegistry), [{ seat: 'p1', ability: 'walk' }]);
  assert.deepEqual(missingRequirements({ p1: SCOUT_ID, p2: 'boxer' }, { p1: ['walk'] }, walkRegistry), [],
    'the walk variant satisfies the same declaration through data');
  const getupFight = arena('approved', null, lineup, 600, 900, false, idleRegistry);
  assert.equal(getupFight.match.p1, 'scout', 'the get-up lab path stages the fixture');
  assert.equal(getupFight.getup.policy, null, 'the natural wake-up keeps no hold policy');
  sessionOf(getupFight).dispose();
});

test('a moment of a fixture session round-trips by identity through the real codecs', () => {
  const session = new FightSession('street', true, createFightState('street', true, {
    p1: SCOUT_ID, p2: 'boxer', controllers: { p1: 'human', p2: 'ai' },
  }, idleRegistry), undefined, undefined, idleRegistry);
  runLive(session);
  const file = serializeTrainingSnapshot(session.state, { speed: 1, hitboxes: false });
  const parsed = parseTrainingSnapshot(file, { fighters: idleRegistry });
  assert.deepEqual(parsed.match, { p1: 'scout', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } });
  const restored = restoreTrainingSnapshot(parsed);
  assert.equal(restored.match.p1, 'scout');
  assert.equal(restored.match.p2, 'boxer');
  assert.equal(sessionOf(restored).fighters, idleRegistry, 'the restored moment rebuilds its seats by the same registry');
  assert.equal(restored.time, session.state.time);
  assert.throws(() => parseTrainingSnapshot(file), /незарегистрированного бойца/,
    'the built-in registry refuses the fixture composition by name');
  session.dispose();
});

test('a fixture replay records, parses, rebuilds and replays through the real codecs', () => {
  const session = new FightSession('street', false, createFightState('street', false, {
    p1: SCOUT_ID, p2: 'boxer', controllers: { p1: 'human', p2: 'ai' },
  }, walkRegistry), undefined, undefined, walkRegistry);
  session.start();
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: 'idle',
    match: { p1: SCOUT_ID, p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, build: LOCAL_BUILD, fighters: walkRegistry },
  session.profile());
  recorder.transition('start');
  const walk = input({ right: true });
  for (let i = 0; i < 90; i++) { session.stepFrame(walk); recorder.record(session.state, walk); }
  const file = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
  const parsed = parseFightReplay(file, { build: LOCAL_BUILD, fighters: walkRegistry });
  assert.equal(parsed.config.match?.p1, 'scout');
  assert.throws(() => parseFightReplay(file, { build: LOCAL_BUILD }), /незарегистрированного бойца/,
    'the built-in registry refuses the fixture composition by name');
  const runner = new FightReplayRunner(parsed, walkRegistry);
  runner.run();
  assert.equal(runner.stepIndex, parsed.steps);
  assert.equal(runner.fight.match.p1, 'scout', 'the replay rebuilds the recorded identity');
  assert.ok(runner.fight.player.x > 200, 'the recorded walk input drove the walker fixture');
  session.dispose();
});

test('the dummy recorder keeps the fixture identity in the slot both ways', () => {
  const recorder = new DummyRecorder(idleRegistry);
  recorder.startRecording(SCOUT_ID);
  recorder.record(input(), 1);
  recorder.finishRecording();
  assert.equal(recorder.info.character, 'scout');
  recorder.startPlayback(SCOUT_ID);
  recorder.stopPlayback();
  assert.throws(() => new DummyRecorder().startRecording(SCOUT_ID), /does not declare this character/,
    'the built-in registry refuses the fixture id by name');
});

test('the viewer catalog, scenes and direct link resolve the fixture through the real modules', () => {
  assert.deepEqual(viewerCharacters(idleRegistry).map(entry => entry.id), ['boxer', 'worker', 'officer', 'scout']);
  const scout = characterById('scout', idleRegistry);
  assert.ok(scout.scenes.length > 0, 'the idle-only fighter still owns its state scenes');
  const view = parseView(new URLSearchParams('?char=scout'), idleRegistry);
  assert.equal(view.char, 'scout', 'the direct link resolves the fixture id');
  assert.equal(view.sceneId, scout.scenes[0]!.id);
  const scene = resolveScene('scout', scout.scenes[0]!.id, null, idleRegistry);
  assert.ok(scene, 'the scene builds from the scout\'s own descriptor');
  assert.equal(parseView(new URLSearchParams('?char=scout')).char, 'boxer',
    'the built-in direct link falls back to the first registered fighter');
  assert.equal(characterById('scout').id, 'boxer', 'the built-in viewer catalog falls back, it never invents the fixture');
});

test('story stays authored: the route data references registered ids and the same path stages the fixture', () => {
  // The real Officer chapter: every authored fight encounter names a fighter
  // the built-in registry declares.
  for (const stage of stages) {
    const encounter = stage.encounter;
    if (encounter?.kind === 'fight') {
      assert.ok(FIGHTERS.has(encounter.character), `stage ${stage.id} names a registered fighter`);
    }
  }
  const precinct = stageById('precinct');
  assert.equal(precinct.encounter?.kind === 'fight' ? precinct.encounter.character : null, 'officer');
  // The same story-data resolver reads an authored fixture stage: the scout id
  // is plain encounter data, not an engine branch.
  const fixtureStage: Stage = {
    id: 'precinct',
    scene: 'precinct',
    encounter: { kind: 'fight', opponent: 'Разведчик', character: SCOUT_ID, arena: 'courtyard' },
    next: null,
  };
  assert.equal(fightOpponent(precinct), 'officer', 'the shipped chapter keeps its authored opponent');
  assert.equal(fightOpponent(fixtureStage), SCOUT_ID, 'an authored stage routes the registered fixture id');
  // A fixture stage is plain data: the same encounter shape resolves through
  // the same host construction without any engine change.
  const session = new FightSession('street', false, createFightState('street', false, {
    p1: 'boxer', p2: fightOpponent(fixtureStage), controllers: { p1: 'human', p2: 'ai' },
  }, idleRegistry), undefined, undefined, idleRegistry);
  assert.equal(session.state.match.p2, 'scout', 'a stage referencing a registered id reaches the session by data alone');
  session.dispose();
});

test('the fixture stays out of every built-in membership list', () => {
  assert.deepEqual(fighterIds(), ['boxer', 'worker', 'officer', 'story-dummy', 'animator', 'slider', 'grandma', 'bandit', 'angelika']);
  assert.deepEqual(fighterRoster(), ['boxer', 'worker', 'animator', 'slider', 'grandma', 'bandit', 'angelika']);
});

/**
 * The production entry map, exactly the pages the release packages (#560).
 * The fixture page is built beside them as the positive control: its graph
 * carries the scout, and no production page may reference that graph.
 */
test('the test-only fighter and fixture routes stay out of every production page chunk', async () => {
  const outDir = mkdtempSync(path.join(tmpdir(), 'mu-boxer-proof-exclusion-'));
  const sceneRoot = path.join(import.meta.dirname, '..');
  try {
    await build({
      root: sceneRoot,
      base: './',
      publicDir: false,
      plugins: [react()],
      logLevel: 'silent',
      build: {
        outDir,
        emptyOutDir: true,
        rolldownOptions: {
          input: {
            index: 'index.html', game: 'game.html', scenes: 'scenes.html', fight: 'fight.html',
            practice: 'practice.html', replay: 'replay.html', animations: 'animations.html',
            camera: 'camera-lab.html', lighting: 'lighting-lab.html', getup: 'getup-lab.html',
            proof: 'tests/fixtures/proof-story.html',
          },
        },
      },
    });
    const walk = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
      entry.isDirectory() ? walk(path.join(directory, entry.name)).map(child => path.join(entry.name, child)) : [entry.name]);
    const pages = walk(outDir).filter(file => file.endsWith('.html'));
    const chunksOf = (file: string): Set<string> =>
      new Set([...readFileSync(path.join(outDir, file), 'utf8').matchAll(/assets\/[^"']+/g)].map(match => match[0]));
    const assets = path.join(outDir, 'assets');
    const marked = new Set(readdirSync(assets)
      .filter(file => file.endsWith('.js') && readFileSync(path.join(assets, file), 'utf8').includes('Разведчик'))
      .map(file => `assets/${file}`));
    assert.ok(marked.size > 0, 'the fixture page carries the scout name into its graph');

    const proof = pages.filter(file => readFileSync(path.join(outDir, file), 'utf8').includes('Proof story fight'));
    assert.equal(proof.length, 1, 'the fixture page is built as the positive control');
    assert.ok([...chunksOf(proof[0]!)].some(chunk => marked.has(chunk)), 'the fixture page loads the scout chunk');
    for (const page of pages.filter(file => file !== proof[0])) {
      const leaked = [...chunksOf(page)].filter(chunk => marked.has(chunk));
      assert.deepEqual(leaked, [], `${page} must not load the scout fixture chunk`);
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
