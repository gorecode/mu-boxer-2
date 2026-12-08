import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FightSession, sessionOf, createFight, copyTraining, idleInput, type Fight } from '../src/fight/model.ts';
import { moves, createMoveCatalog, editCel, snapshotCels } from '../src/fight/moves.ts';
import { ActionComponent } from '../src/fight/components/action.ts';
import { MotionComponent } from '../src/fight/components/motion.ts';
import { DefenseComponent } from '../src/fight/components/defense.ts';
import { ReactionComponent } from '../src/fight/components/reaction.ts';
import { VitalityComponent } from '../src/fight/components/vitality.ts';
import { boxerPose, jabFrame } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { createFightState } from '../src/fight/state.ts';
import type { FighterEntity } from '../src/fight/fighter.ts';
import { CelsHistory } from '../src/fight/history.ts';

const dt = 1 / 120;
const fixtures = new WeakMap<FightSession, Fight>();
const state = (session: FightSession): Fight => fixtures.get(session)!;
const entity = (session: FightSession, id: 'player' | 'worker'): FighterEntity => Reflect.get(session, id);
function ready(facing: 1 | -1 = 1): FightSession {
  const s = createFightState('street', true), session = new FightSession('street', true, s);
  fixtures.set(session, s);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
  s.player.x = 700; s.worker.x = 700 + facing * 220;
  s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1;
  return session;
}
function steps(session: FightSession, count: number): void { for (let i = 0; i < count; i++) session.step(idleInput(), dt); }

test('entities assemble concrete components over one serializable state, with a deeply readonly presenter contract', () => {
  const session = ready(), s = state(session);
  assert.equal(entity(session, 'player').state, s.player); assert.equal(entity(session, 'worker').state, s.worker);
  assert.equal(sessionOf(s), session);
  assert.ok(entity(session, 'player').action instanceof ActionComponent); assert.ok(entity(session, 'player').motion instanceof MotionComponent);
  assert.ok(entity(session, 'player').defense instanceof DefenseComponent); assert.ok(entity(session, 'player').reaction instanceof ReactionComponent);
  assert.ok(entity(session, 'player').vitality instanceof VitalityComponent);
  entity(session, 'player').motion.move(120, dt); assert.equal(s.player.x, 701);
  entity(session, 'player').vitality.damage(9, false); assert.equal(s.player.hp, s.player.maxHp - 9);
  const view = session.view(); assert.equal(view.player.hp, s.player.maxHp - 9);
  // Compile-time checks: the live view is borrowed, not a frozen clone of simulation state.
  const typeContract = () => {
    // @ts-expect-error presenter cannot write HP
    view.player.hp = 0;
    // @ts-expect-error the session also exposes only a readonly state
    session.state.player.hp = 0;
    // @ts-expect-error mutable components are internal to the session
    session.player.vitality.damage(1, false);
    // @ts-expect-error presenter cannot append simulation events
    view.events.push({ type: 'hit', target: 'worker', x: 0, y: 0, power: 1 });
  };
  void typeContract;
  assert.deepEqual(structuredClone(s), s); assert.deepEqual(JSON.parse(JSON.stringify(s)).player, s.player);
  assert.equal('motion' in s.player, false);
});

test('baseline, constructor input and sibling session profiles are isolated and frozen', () => {
  const input = createMoveCatalog(), first = new FightSession('street', true, undefined, input), other = ready();
  editCel('jab', 0, { duration: .3 }, input);
  assert.equal(first.moves.jab.windup, .08);
  const invalid = createMoveCatalog(); invalid.jab.cels[0].duration = NaN;
  assert.throws(() => new FightSession('street', true, undefined, invalid));
  first.editCel('jab', 0, { duration: .2 });
  assert.equal(first.moves.jab.windup, .2); assert.equal(other.moves.jab.windup, .08); assert.equal(moves.jab.windup, .08);
  assert.ok(Object.isFrozen(first.moves.jab.cels[0])); assert.ok(Object.isFrozen(moves.jab.cels[0].hurt));
  assert.equal(Reflect.set(first.moves.jab.cels[0], 'duration', .9), false);
  const detached = first.profile(); detached.jab[0].duration = .7; assert.equal(first.moves.jab.windup, .2);
});

test('a profile edit changes actual timing, pose and contacts only in its session, mirrored', () => {
  for (const facing of [1, -1] as const) {
    const edited = ready(facing), baseline = ready(facing);
    edited.editCel('jab', 0, { duration: .2, pose: 9 });
    edited.editCel('jab', 1, { hit: [{ left: 55, bottom: 420, right: 290, top: 493 }] });
    for (const session of [edited, baseline]) session.step({ ...idleInput(), light: true }, dt);
    assert.equal(boxerPose(edited.view().player, edited.moves), 9);
    steps(edited, 14); steps(baseline, 14);
    assert.equal(edited.state.hits, 0); assert.equal(baseline.state.hits, 1);
    assert.equal(jabFrame(edited.view().player, edited.moves), null);
    steps(edited, 14); assert.equal(edited.state.hits, 1);
    assert.equal(edited.state.worker.hp, edited.state.worker.maxHp - moves.jab.damage);
    const geometry = fighterGeometry(edited.view().player, false, edited.moves);
    assert.equal(geometry.hit.length, 1);
  }
});

test('profile replacement rejects late invalid data atomically and owns detached validated input', () => {
  const session = ready(), original = session.profile(), invalid = session.profile();
  invalid.lowHigh.at(-1)!.duration = NaN;
  assert.throws(() => session.applyProfile(invalid)); assert.deepEqual(session.profile(), original);
  for (const patch of [{ duration: 0 }, { duration: Infinity }, { pose: 100 }, { hit: [] }]) {
    assert.throws(() => session.editCel('jab', 1, patch)); assert.deepEqual(session.profile(), original);
  }
  const candidate = session.profile(); candidate.jab[0].duration = .2; session.applyProfile(candidate);
  candidate.jab[0].duration = .7; assert.equal(session.moves.jab.windup, .2);
  session.resetProfile(); assert.deepEqual(session.profile(), original);
});

test('session validates steps before mutation, freezes input/clock on pause, and restores phase', () => {
  const session = ready();
  for (const bad of [-1, NaN, Infinity, .05000001]) {
    const before = structuredClone(session.state); assert.throws(() => session.step(idleInput(), bad), RangeError); assert.deepEqual(session.state, before);
  }
  session.step(idleInput(), 0); assert.equal(session.state.time, 0);
  session.step({ ...idleInput(), light: true }, .05); assert.equal(session.state.player.action?.kind, 'jab');
  state(session).comboQueue = ['cross']; state(session).buffered = { kind: 'upper', remaining: .12 };
  session.pause(); const before = structuredClone(session.state); steps(session, 10);
  assert.deepEqual(session.state, before); assert.deepEqual(session.state.held, idleInput()); assert.equal(session.state.buffered, null); assert.deepEqual(session.state.comboQueue, []);
  session.resume(); assert.equal(session.state.phase, 'fighting'); steps(session, 1); assert.ok(session.state.time > before.time);
  const fresh = new FightSession(); fresh.start(); assert.equal(fresh.state.phase, 'countdown'); fresh.pause(); fresh.resume(); assert.equal(fresh.state.phase, 'countdown');
});

test('both contacts are collected before either hit cancels the opposing action', () => {
  for (const facing of [1, -1] as const) {
    const session = ready(facing), s = state(session);
    s.player.action = { kind: 'jab', time: .08, connected: false };
    s.worker.action = { kind: 'poke', time: .22, connected: false };
    session.step(idleInput(), dt);
    assert.deepEqual(s.events.filter(e => e.type === 'hit').map(e => e.target), ['worker', 'player']);
    assert.equal(s.player.hp, s.player.maxHp - moves.poke.damage); assert.equal(s.worker.hp, s.worker.maxHp - moves.jab.damage);
    steps(session, 15); assert.equal(s.player.hp, s.player.maxHp - moves.poke.damage); assert.equal(s.worker.hp, s.worker.maxHp - moves.jab.damage);
  }
});

test('snapshot and in-memory copy rebuild components, preserve private profiles and replay identically', () => {
  const source = ready(); source.editCel('jab', 0, { duration: .2 }); source.step({ ...idleInput(), light: true }, dt); steps(source, 8);
  const memory = copyTraining(source.state);
  const file = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(source.state, { speed: 1, hitboxes: true })));
  const a = sessionOf(memory), b = sessionOf(file);
  assert.ok(entity(a, 'player').action instanceof ActionComponent); assert.ok(entity(b, 'player').motion instanceof MotionComponent);
  assert.equal(entity(a, 'player').state, memory.player); assert.equal(entity(b, 'worker').state, file.worker);
  source.resetProfile(); assert.equal(a.moves.jab.windup, .2); assert.equal(b.moves.jab.windup, .2);
  for (let i = 0; i < 100; i++) { a.step(idleInput(), dt); b.step(idleInput(), dt); assert.deepEqual(memory, file); }
  assert.equal(file.worker.hp, file.worker.maxHp - moves.jab.damage); a.editCel('jab', 0, { duration: .3 }); assert.equal(b.moves.jab.windup, .2);
});

test('training operations guard invalid initial states and preserve the component state bindings', () => {
  const menu = new FightSession(); assert.throws(() => menu.training.restoreVitals()); assert.throws(() => menu.training.setDummy('idle')); assert.throws(() => menu.training.previewAction('jab', 0));
  const session = ready(), before = structuredClone(session.state);
  assert.throws(() => session.training.previewAction('jab', -1), RangeError); assert.throws(() => session.training.previewAction('jab', .5), RangeError);
  assert.throws(() => session.training.setDummy('invalid' as Fight['training']['dummy']), RangeError); assert.deepEqual(session.state, before);
  entity(session, 'player').vitality.damage(99, true); state(session).player.guard = 2; session.training.restoreVitals();
  assert.equal(session.state.player.hp, session.state.player.maxHp); assert.equal(session.state.player.guard, 100);
  session.training.previewAction('ram', 4); assert.equal(session.state.player.action?.opening, 'hit');
  assert.equal(entity(session, 'player').state, session.state.player); session.training.setDummy('guard');
  assert.equal(session.state.training.dummy, 'guard'); assert.equal(session.state.worker.action, null);
});

test('history follows a replaceable session target and failed application leaves undo intact', () => {
  let current = ready(); let reject = false;
  const history = new CelsHistory({ snapshot: () => current.profile(), apply: value => { if (reject) throw new Error('blocked'); current.applyProfile(value); } }, 2);
  assert.throws(() => new CelsHistory({ snapshot: () => snapshotCels(), apply: () => undefined }, 0), RangeError);
  const before = current.profile(); current.editCel('jab', 0, { duration: .2 }); assert.equal(history.record(before), true);
  const restored = sessionOf(copyTraining(current.state)); current.dispose(); current = restored;
  reject = true; assert.throws(() => history.undo(), /blocked/); assert.equal(history.canUndo, true); assert.equal(history.canRedo, false); assert.equal(current.moves.jab.windup, .2);
  reject = false; assert.equal(history.undo(), true); assert.equal(current.moves.jab.windup, .08);
  reject = true; assert.throws(() => history.redo(), /blocked/); assert.equal(history.canRedo, true); assert.equal(current.moves.jab.windup, .08);
  reject = false; assert.equal(history.redo(), true); assert.equal(current.moves.jab.windup, .2);
});

test('dispose is idempotent, rejects new work and leaves other fights usable', () => {
  const a = ready(), b = ready(); a.step({ ...idleInput(), light: true }, dt); a.dispose(); a.dispose();
  const before = structuredClone(a.state);
  for (const mutate of [() => a.step(idleInput(), dt), () => a.clearInput(), () => a.start(), () => a.pause(), () => a.resume(), () => a.editCel('jab', 0, { duration: .2 }), () => a.training.restoreVitals()]) assert.throws(mutate, /disposed/);
  assert.deepEqual(a.state, before); b.step({ ...idleInput(), light: true }, dt); assert.equal(b.state.player.action?.kind, 'jab');
  const dto = createFight('street', true); dto.player = structuredClone(dto.player);
  assert.equal(entity(sessionOf(dto), 'player').state, dto.player, 'legacy DTO fixture replacement rebinds components at the compatibility boundary');
});
