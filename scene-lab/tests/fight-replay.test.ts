import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { FightSession, type DirectionFrame, type InputEvent } from '../src/fight/model.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { fighterVitals } from '../src/fight/fighters.ts';
import { legacyMatch } from '../src/fight/state.ts';
import { createMoveCatalog, editCel, snapshotCels } from '../src/fight/moves.ts';
import type { MatchConfig } from '../src/fight/types.ts';
import {
  checkFightReplay, FightReplayRecorder, FightReplayRunner, fightReplayFinal, MAX_REPLAY_BYTES, MAX_REPLAY_STEPS,
  parseFightReplay, REPLAY_STEP, serializeFightReplay, type FightReplay,
} from '../src/fight/replay.ts';

const BUILD = 'test-build';
const frame = (overrides: Partial<DirectionFrame> = {}): DirectionFrame =>
  ({ left: false, right: false, down: false, up: false, block: false, ...overrides });
const frameInput = (overrides: Partial<DirectionFrame> = {}, events: InputEvent[] = [], extra: { jump?: boolean; dodge?: boolean } = {}): FightInput =>
  ({ held: frame(overrides), events, jump: extra.jump ?? false, dodge: extra.dodge ?? false });
const directions = (overrides: Partial<DirectionFrame> = {}): InputEvent => ({ type: 'directions', frame: frame(overrides) });
const press = (button: 'light' | 'heavy' | 'leadKick' | 'rearKick'): InputEvent => ({ type: 'press', button });

interface Recorded { session: FightSession; recorder: FightReplayRecorder }

function started(difficulty: 'street' | 'warmup' = 'street', training = false): Recorded {
  const session = new FightSession(difficulty, training);
  const recorder = new FightReplayRecorder({ difficulty, training, dummy: session.state.training.dummy, build: BUILD }, session.profile());
  session.start();
  recorder.transition('start');
  return { session, recorder };
}
function advance(recorded: Recorded, steps: number, input: FightInput = frameInput()): void {
  for (let index = 0; index < steps; index++) {
    recorded.session.stepFrame(input);
    recorded.recorder.record(recorded.session.state, input);
  }
}
function exportReplay(recorded: Recorded, paused = false): FightReplay {
  if (paused) {
    recorded.session.pause();
    recorded.recorder.transition('pause');
  }
  const text = serializeFightReplay(recorded.recorder.snapshot(recorded.session.state, recorded.session.profile()));
  return parseFightReplay(text, { build: BUILD });
}
function mutate(replay: FightReplay, change: (copy: Record<string, unknown>) => void): string {
  const copy = JSON.parse(serializeFightReplay(replay)) as Record<string, unknown>;
  change(copy);
  return JSON.stringify(copy);
}

test('a normal fight recording replays commands, contacts and the paused checkpoint', () => {
  const recorded = started();
  advance(recorded, 200);
  assert.equal(recorded.session.state.phase, 'fighting');

  for (let index = 0; index < 70; index++) advance(recorded, 1, frameInput({ right: true }));
  advance(recorded, 1, frameInput({}, [directions(), press('light')]));
  for (let index = 0; index < 120; index++) advance(recorded, 1, frameInput());
  for (let index = 0; index < 240; index++) advance(recorded, 1, frameInput({ block: true }));
  for (let index = 0; index < 240; index++) advance(recorded, 1, frameInput());

  const replay = exportReplay(recorded, true);
  assert.equal(replay.final.phase, 'paused');
  assert.ok(replay.steps > 0);
  assert.ok(replay.contacts.some(contact => contact.type === 'hit' || contact.type === 'block'), 'the AI and the player exchange at least one contact');
  assert.ok(replay.commands.some(command => command.actor === 'player' && command.kind === 'jab'));
  assert.ok(replay.commands.some(command => command.actor === 'worker'), 'the AI actions are part of the recording');

  const check = checkFightReplay(replay, { build: BUILD });
  assert.deepEqual(check.mismatches, []);
  assert.equal(check.ok, true);
  assert.equal(check.steps, replay.steps);
  assert.equal(check.build, BUILD);
  assert.equal(check.localBuild, false);
  assert.deepEqual(check.final, replay.final);
});

test('the diagnostic latency trace stays out of the replay file format', () => {
  const recorded = started();
  const traced: InputEvent[] = [
    { type: 'directions', frame: frame() },
    { type: 'press', button: 'light', trace: 42 },
    { type: 'attack', kind: 'upper', trace: 43 },
  ];
  advance(recorded, 1, frameInput({}, traced));
  for (let index = 0; index < 30; index++) advance(recorded, 1);
  const replay = exportReplay(recorded);
  const events = replay.inputs.flatMap(entry => entry.events ?? []);
  assert.ok(events.length >= 2);
  for (const event of events) assert.equal('trace' in event, false);
  assert.equal(serializeFightReplay(replay).includes('"trace"'), false);
  const check = checkFightReplay(replay, { build: BUILD });
  assert.deepEqual(check.mismatches, []);
});

test('an ordinary fight with the adopted getup records and replays the chosen delay', () => {
  const recorded = started(), down = frameInput({ down: true });
  for (let index = 0; index < 120 * 12 && recorded.session.state.player.reaction !== 'down'; index++) advance(recorded, 1, down);
  assert.equal(recorded.session.state.player.reaction, 'down', 'the real AI knocks the hero down');
  for (let index = 0; index < 120 && recorded.session.state.getup.state?.phase !== 'delay'; index++) advance(recorded, 1, down);
  assert.equal(recorded.session.state.getup.state?.phase, 'delay', 'the default policy holds the hero while down is held');
  const replay = exportReplay(recorded, true);
  assert.equal(replay.final.player.reaction, 'down');
  assert.equal(replay.final.phase, 'paused');
  const check = checkFightReplay(replay, { build: BUILD });
  assert.deepEqual(check.mismatches, []);
  assert.equal(check.ok, true);
});

test('external frame intervals do not change the recorded model steps', () => {
  const fixed = started(), variable = started();
  const script: FightInput[] = [];
  for (let index = 0; index < 500; index++) {
    script.push(frameInput({ right: index < 80, down: index >= 160 && index < 220, block: index >= 300 && index < 360 },
      index === 80 ? [directions({ right: true }), press('light')] : index === 100 ? [directions(), press('leadKick')] : []));
  }
  for (const input of script) {
    fixed.session.stepFrame(input);
    fixed.recorder.record(fixed.session.state, input);
  }
  const chunks = [1 / 30, 1 / 120, 1 / 24, 1 / 60];
  let accumulator = 0, consumed = 0;
  for (let frame = 0; consumed < script.length; frame++) {
    accumulator += chunks[frame % chunks.length]!;
    while (accumulator >= REPLAY_STEP && consumed < script.length) {
      const input = script[consumed]!;
      variable.session.stepFrame(input);
      variable.recorder.record(variable.session.state, input);
      consumed++; accumulator -= REPLAY_STEP;
    }
  }
  assert.equal(fixed.recorder.stepCount, variable.recorder.stepCount);
  assert.deepEqual(fightReplayFinal(fixed.session.state), fightReplayFinal(variable.session.state));
  const a = exportReplay(fixed, true), b = exportReplay(variable, true);
  assert.equal(a.steps, b.steps);
  assert.deepEqual(checkFightReplay(a, { build: BUILD }).final, checkFightReplay(b, { build: BUILD }).final);
});

test('recording does not change the simulated fight: the same script ends identically with and without it', () => {
  const plain = new FightSession('street');
  const recorded = started();
  plain.start();
  const script: FightInput[] = [];
  for (let index = 0; index < 900; index++) {
    const phase = index % 300;
    script.push(frameInput({ right: phase < 60, block: phase >= 120 && phase < 200 }, phase === 60 ? [directions({ right: true }), press('light')] : []));
  }
  for (const input of script) {
    plain.stepFrame(input);
    recorded.session.stepFrame(input);
    recorded.recorder.record(recorded.session.state, input);
  }
  assert.deepEqual(fightReplayFinal(recorded.session.state), fightReplayFinal(plain.state));
});

test('a heel-slide side switch, hitstop and the modified profile replay from the same session', () => {
  const catalog = createMoveCatalog();
  editCel('jab', 0, { duration: 0.2 }, catalog);
  const profile = snapshotCels(catalog);
  const session = new FightSession('street', true, undefined, createMoveCatalog(profile));
  // The idle training dummy stands still; walking close makes the slide contact deterministic.
  session.training.setDummy('idle');
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: true, dummy: 'idle', build: BUILD }, session.profile());
  session.start();
  recorder.transition('start');
  const recorded: Recorded = { session, recorder };
  advance(recorded, 200);
  assert.equal(session.state.phase, 'fighting');
  for (let index = 0; index < 130; index++) advance(recorded, 1, frameInput({ right: true }));
  advance(recorded, 2, frameInput({}, [directions()]));
  advance(recorded, 1, frameInput({}, [directions(), { type: 'attack', kind: 'heelSlide' }]));
  assert.equal(session.state.player.action?.kind, 'heelSlide');
  let hitstop = 0;
  for (let index = 0; index < 180; index++) {
    advance(recorded, 1, frameInput());
    hitstop = Math.max(hitstop, session.state.hitstop);
  }
  assert.ok(hitstop > 0, 'the sliding contact produces hitstop');

  const playerX = session.state.player.x, workerX = session.state.worker.x;
  assert.ok(workerX < playerX, 'the thrown Worker lands behind the Boxer');
  assert.ok(recorder.stepCount > 0);
  const replay = exportReplay(recorded, true);
  const check = checkFightReplay(replay, { build: BUILD });
  assert.deepEqual(check.mismatches, []);
  assert.equal(check.final.player.x, playerX);
  assert.equal(check.final.worker.x, workerX);
});

test('a recording that stops at the pause is not presented as a finished match', () => {
  const recorded = started();
  advance(recorded, 300);
  const before = recorded.session.state.phase, fightTime = recorded.session.state.time;
  const replay = exportReplay(recorded, true);
  assert.equal(before, 'fighting');
  assert.equal(replay.final.phase, 'paused');
  // The countdown does not consume the fight clock; the checkpoint keeps the exact recorded remainder.
  assert.ok(Math.abs(replay.final.remaining - (90 - fightTime)) < 1e-6);
  assert.ok(!['win', 'loss', 'draw'].includes(replay.final.phase));
  const check = checkFightReplay(replay, { build: BUILD });
  assert.equal(check.ok, true);
  assert.equal(check.final.phase, 'paused');
});

test('pausing before the first model step exports an empty but valid checkpoint', () => {
  const replay = exportReplay(started(), true);
  assert.equal(replay.steps, 0);
  assert.deepEqual(replay.transitions, [{ step: 0, type: 'start' }, { step: 0, type: 'pause' }]);
  assert.deepEqual(replay.inputs, []);
  assert.equal(checkFightReplay(replay, { build: BUILD }).ok, true);
});

test('resume after a pause continues the same recording at the next fixed step', () => {
  const recorded = started();
  advance(recorded, 200);
  for (let index = 0; index < 30; index++) advance(recorded, 1, frameInput({ right: true }));
  recorded.session.pause(); recorded.recorder.transition('pause');
  // Paused wall time never becomes a model step.
  recorded.session.resume(); recorded.recorder.transition('resume');
  for (let index = 0; index < 120; index++) advance(recorded, 1, frameInput({ left: true }));
  const replay = exportReplay(recorded);
  const check = checkFightReplay(replay, { build: BUILD });
  assert.deepEqual(check.mismatches, []);
  assert.deepEqual(replay.transitions.map(item => item.type), ['start', 'pause', 'resume']);
  assert.ok(replay.transitions[1]!.step > 0);
  assert.equal(replay.transitions[1]!.step, replay.transitions[2]!.step);
});

test('restart isolates recordings: a new recorder never contains the previous fight', () => {
  const first = started();
  advance(first, 400);
  const firstReplay = exportReplay(first, true);
  assert.equal(firstReplay.final.phase, 'paused');

  const second = started();
  advance(second, 220);
  for (let index = 0; index < 40; index++) advance(second, 1, frameInput({ left: true }));
  const secondReplay = exportReplay(second, true);
  assert.equal(secondReplay.steps, 260);
  assert.equal(secondReplay.contacts.filter(contact => !['start', 'jump', 'land'].includes(contact.type)).length, 0);
  assert.equal(secondReplay.commands.length, 0);
  assert.notEqual(secondReplay.steps, firstReplay.steps);
  assert.equal(checkFightReplay(secondReplay, { build: BUILD }).ok, true);
});

test('a changed move profile during the recording is refused instead of producing a false replay', () => {
  const recorded = started();
  advance(recorded, 200);
  const catalog = createMoveCatalog();
  editCel('jab', 0, { duration: 0.25 }, catalog);
  recorded.session.applyProfile(snapshotCels(catalog));
  assert.throws(
    () => recorded.recorder.snapshot(recorded.session.state, recorded.session.profile()),
    /Профиль приёмов изменился во время записи боя/,
  );
});

test('a long recording is capped, marked truncated and still replays to the cap', () => {
  const recorded = started('street', true);
  advance(recorded, MAX_REPLAY_STEPS + 5);
  const liveTime = recorded.session.state.time;
  assert.equal(recorded.recorder.isTruncated, true);
  const replay = exportReplay(recorded, true);
  assert.equal(replay.truncated, true);
  assert.equal(replay.steps, MAX_REPLAY_STEPS);
  // The checkpoint is the state of the last recorded step, not the live fight five steps later.
  assert.ok(Math.abs(replay.final.time - (liveTime - 5 * REPLAY_STEP)) < 1e-6);
  const check = checkFightReplay(replay, { build: BUILD });
  assert.equal(check.ok, true);
});

test('the file validator rejects unsupported versions, builds, order, sizes and a broken profile', () => {
  const recorded = started();
  advance(recorded, 200);
  advance(recorded, 1, frameInput({ right: true }));
  advance(recorded, 1, frameInput());
  advance(recorded, 1, frameInput({ right: true }));
  const replay = exportReplay(recorded, true);
  const text = serializeFightReplay(replay);

  assert.throws(() => parseFightReplay(text, { build: 'another-sha' }), /записан на сборке/);
  assert.throws(() => parseFightReplay(mutate(replay, copy => { copy.kind = 'other'; })), /не файл записи боя/);
  assert.throws(() => parseFightReplay(mutate(replay, copy => { copy.version = 2; })), /Неподдерживаемая версия/);
  assert.throws(() => parseFightReplay(mutate(replay, copy => { copy.extra = true; })), /неизвестное поле «extra»/);
  assert.throws(() => parseFightReplay(mutate(replay, copy => { copy.steps = MAX_REPLAY_STEPS + 1; })), /steps/);
  assert.throws(() => parseFightReplay(mutate(replay, copy => { (copy.inputs as { step: number }[])[0]!.step = 2; (copy.inputs as { step: number }[])[1]!.step = 1; })),
    /шаги ввода идут не по порядку/);
  assert.throws(() => parseFightReplay(mutate(replay, copy => { (copy.transitions as { step: number; type: string }[])[0] = { step: 0, type: 'pause' }; })),
    /пауза не следует|старт должен быть/);
  assert.throws(() => parseFightReplay(mutate(replay, copy => { copy.build = 'local'; }), { build: BUILD }), /записан на сборке/);
  assert.throws(() => parseFightReplay(mutate(replay, copy => {
    (copy.profile as { moves: { jab: { cels: { duration: number }[] } } }).moves.jab.cels[0]!.duration = 0;
  })), /профиль несовместим/);
  assert.throws(() => parseFightReplay('x'.repeat(MAX_REPLAY_BYTES + 1)), /больше 8 МБ/);
  assert.throws(() => parseFightReplay('{'), /корректный JSON/);

  const local = exportReplay(started(), true);
  local.build = 'local';
  const localCheck = checkFightReplay(local, { build: 'local' });
  assert.equal(localCheck.localBuild, true);
  assert.equal(localCheck.ok, true);
});

test('a runner rebuilds a recorded step from the file and observes every reconstructed step (#558)', () => {
  const recorded = started();
  advance(recorded, 200);
  for (let index = 0; index < 70; index++) advance(recorded, 1, frameInput({ right: true }));
  advance(recorded, 1, frameInput({}, [directions(), press('light')]));
  for (let index = 0; index < 120; index++) advance(recorded, 1);
  const replay = exportReplay(recorded, true);

  const target = 300;
  const sequential = new FightReplayRunner(replay);
  while (sequential.stepIndex < target && sequential.step()) { /* the playback path */ }
  assert.equal(sequential.stepIndex, target);
  const expected = fightReplayFinal(sequential.fight);

  const rebuilt = new FightReplayRunner(replay);
  const observed: number[] = [];
  rebuilt.runTo(target, () => observed.push(rebuilt.stepIndex));
  assert.deepEqual(observed, Array.from({ length: target }, (_, index) => index + 1), 'every step is observed once');
  assert.equal(rebuilt.stepIndex, target);
  assert.deepEqual(fightReplayFinal(rebuilt.fight), expected, 'a fresh runner reconstructs the same recorded state');

  // A target behind the current position does not rewind, and one past the end stops on the checkpoint.
  rebuilt.runTo(target - 120);
  assert.equal(rebuilt.stepIndex, target);
  rebuilt.runTo(replay.steps + 100);
  assert.equal(rebuilt.stepIndex, replay.steps);
  assert.equal(rebuilt.done, true);
  assert.deepEqual(fightReplayFinal(rebuilt.fight), replay.final);
  assert.equal(rebuilt.step(), false, 'the exhausted runner stays finished');
});

test('a tampered checkpoint reports a concrete mismatch instead of success', () => {
  const recorded = started();
  advance(recorded, 200);
  advance(recorded, 1, frameInput({}, [directions(), press('light')]));
  advance(recorded, 60);
  const replay = exportReplay(recorded, true);
  assert.ok(replay.contacts.some(contact => contact.type === 'miss'), 'the jab records its miss event');
  const finalX = replay.final.player.x;
  replay.final.player.x = finalX + 1;
  const check = checkFightReplay(replay, { build: BUILD });
  assert.equal(check.ok, false);
  assert.ok(check.mismatches.some(message => message.startsWith('final.player.x:')), check.mismatches.join('\n'));

  const contactSource = recorded.recorder.snapshot(recorded.session.state, recorded.session.profile());
  contactSource.contacts[0]!.target = contactSource.contacts[0]!.target === 'player' ? 'worker' : 'player';
  const contactCheck = checkFightReplay(parseFightReplay(JSON.stringify(contactSource), { build: BUILD }), { build: BUILD });
  assert.equal(contactCheck.ok, false);
  assert.ok(contactCheck.mismatches.some(message => message.startsWith('contact 0:')), contactCheck.mismatches.join('\n'));
});

test('an unstarted recording has no file to export', () => {
  const session = new FightSession();
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: 'idle', build: BUILD }, session.profile());
  assert.throws(() => recorder.snapshot(session.state, session.profile()), /нет старта/);
});

test('the ordinary fight app creates no recorder and no export action', () => {
  const root = path.join(import.meta.dirname, '..');
  const source = readFileSync(path.join(root, 'src/fight/app.ts'), 'utf8');
  for (const token of ['FightReplayRecorder', 'replayRecorder', 'fight-export', 'serializeFightReplay', 'fightReplayFileName']) {
    assert.ok(!source.includes(token), `the fight app must not reference ${token}`);
  }
  const shell = readFileSync(path.join(root, 'src/fight/shell.ts'), 'utf8');
  assert.ok(!shell.includes('fight-export'), 'the shared pause shell has no export action');
  for (const file of ['src/i18n/resources.ts', 'src/i18n/resources.en.ts']) {
    const resources = readFileSync(path.join(root, file), 'utf8');
    for (const key of ['exportFight', 'exportSaved', 'exportError']) {
      assert.ok(!resources.includes(key), `${file} must not keep ${key}`);
    }
  }
});

/** A started recording of one named composition; the officer CPU seat keeps its actual policy (#516). */
function startedMatch(match: MatchConfig, training = false): Recorded {
  const session = new FightSession('street', training, undefined, undefined, match);
  const recorder = new FightReplayRecorder({ difficulty: 'street', training, dummy: session.state.training.dummy, match, build: BUILD }, session.profile());
  session.start();
  recorder.transition('start');
  return { session, recorder };
}

test('a Boxer-versus-Officer recording replays the recorded identities and their actual CPU policy (#516)', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  const recorded = startedMatch(match);
  advance(recorded, 200);
  const officerStartX = recorded.session.state.worker.x;
  for (let index = 0; index < 90; index++) advance(recorded, 1, frameInput({ right: true }));
  advance(recorded, 1, frameInput({}, [directions({ right: true }), press('light')]));
  for (let index = 0; index < 150; index++) advance(recorded, 1, frameInput());
  assert.equal(recorded.session.state.phase, 'fighting');
  assert.ok(recorded.session.state.worker.x !== officerStartX, 'the officer policy kept his seat moving');
  const liveAction = recorded.session.state.worker.action;
  assert.ok(liveAction === null || liveAction.kind === 'shot', 'the officer starts only his granted shot');

  const replay = exportReplay(recorded, true);
  assert.deepEqual(replay.config.match, match, 'the file names the recorded composition');
  assert.equal(replay.final.worker.maxHp, fighterVitals('officer').hp, 'the final vitals ceiling is the officer\'s own');
  assert.equal(replay.final.player.maxHp, fighterVitals('boxer').hp);
  const officerCommands = replay.commands.filter(command => command.actor === 'worker');
  assert.ok(officerCommands.every(command => command.kind === 'shot'), 'the officer records only his shot activations');
  assert.ok(officerCommands.length > 0, 'the campaign CPU fired inside the recorded window');
  assert.ok(replay.commands.some(command => command.actor === 'player' && command.kind === 'jab'));

  const check = checkFightReplay(replay, { build: BUILD });
  assert.deepEqual(check.mismatches, []);
  assert.equal(check.ok, true, 'the recorded officer fight reproduces deterministically');
  assert.deepEqual(check.final, replay.final);
});

test('a recording never names a lineup other than the one its session ran (#516)', () => {
  const session = new FightSession('street', false, undefined, undefined,
    { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } });
  // The recorder defaults to the legacy pair; the session runs the officer pair.
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: 'idle', build: BUILD }, session.profile());
  session.start();
  recorder.transition('start');
  session.stepFrame(frameInput());
  recorder.record(session.state, frameInput());
  assert.throws(() => recorder.snapshot(session.state, session.profile()), /другой состав/);
  // The same mismatch on the controllers is refused too.
  assert.throws(() => new FightReplayRecorder({ difficulty: 'street', training: false, dummy: 'idle', build: BUILD,
    match: { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'human' } } }, session.profile()), /только состав/);
  // Unknown identities are refused before any step is recorded.
  assert.throws(() => new FightReplayRecorder({ difficulty: 'street', training: false, dummy: 'idle', build: BUILD,
    match: { p1: 'bandit', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } } }, session.profile()), /bandit/);
});

test('alien compositions and seat-impossible files are refused before a session exists (#516)', () => {
  const played = started();
  advance(played, 200);
  for (let index = 0; index < 70; index++) advance(played, 1, frameInput({ right: true }));
  advance(played, 1, frameInput({}, [directions(), press('light')]));
  for (let index = 0; index < 260; index++) advance(played, 1, frameInput());
  const legacy = exportReplay(played, true);
  assert.deepEqual(legacy.config.match, legacyMatch(), 'a file without the match field keeps the default composition');
  assert.ok(legacy.commands.some(command => command.actor === 'worker'), 'the AI seat recorded its own moves');

  const mutate = (change: (copy: Record<string, unknown>) => void): string => {
    const copy = JSON.parse(serializeFightReplay(legacy)) as Record<string, unknown>;
    change(copy);
    return JSON.stringify(copy);
  };
  const cases: Array<[string, (config: Record<string, unknown>) => void, RegExp]> = [
    ['an unregistered id', config => { (config as unknown as MatchConfig).p2 = 'bandit'; }, /незарегистрированного бойца "bandit"/],
    ['a malformed id', config => { (config as unknown as MatchConfig).p1 = 9 as unknown as string; }, /недопустимое поле «p1»/],
    ['a human dummy seat', config => { ((config as unknown as MatchConfig).controllers).p2 = 'human'; }, /только состав/],
    ['an extra config key', config => { config.referee = true; }, /неизвестное поле «referee»/],
  ];
  for (const [name, edit, expected] of cases) {
    assert.throws(() => parseFightReplay(mutate(file => { edit(matchOf(file)); })), expected, name);
  }
  function matchOf(file: Record<string, unknown>): Record<string, unknown> { return (file.config as Record<string, unknown>).match as Record<string, unknown>; }

  // The worker AI recorded its strikes; an officer seat cannot have produced them.
  const officerClaim = mutate(file => { (matchOf(file) as unknown as MatchConfig).p2 = 'officer'; });
  assert.throws(() => parseFightReplay(officerClaim), /приём принадлежит другому бойцу/);
  // The human stream recorded jab presses; an idle-only hero cannot have produced them.
  const idleHeroClaim = mutate(file => { (matchOf(file) as unknown as MatchConfig).p1 = 'officer'; });
  assert.throws(() => parseFightReplay(idleHeroClaim), /приём принадлежит другому бойцу/);
  // A final checkpoint whose vitals ceiling names another fighter is refused.
  const wrongVitals = JSON.parse(serializeFightReplay(exportReplay(startedMatch(
    { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } }), true))) as { final: { worker: { maxHp: number } } };
  wrongVitals.final.worker.maxHp = fighterVitals('boxer').hp;
  assert.throws(() => parseFightReplay(JSON.stringify(wrongVitals)), /maxHp/);
});
