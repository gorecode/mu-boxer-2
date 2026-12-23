import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { copyTraining } from '../src/fight/model.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError } from '../src/fight/snapshot.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import type { Fight, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';

/**
 * Grandma's Queue Starts Here across a training moment (#1082, #1037): the
 * pending startup window and live barrier travel in the moment file, a fixed-step
 * restore reproduces the same subsequent contact or expiry as uninterrupted play,
 * a resolved barrier cannot deal damage again and files written before the queue
 * field keep loading with empty barrier state.
 */
const options = { speed: 1 as const, hitboxes: false };
const tuning = combatData.projectile.queue;
const match: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };

const neutral = () => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof directionFrame>> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const dirEvent = (held: Partial<ReturnType<typeof directionFrame>>): InputEvent =>
  ({ type: 'directions', frame: { ...neutral(), ...held } });
/** One relative Forward → Forward + Heavy chord as real direction frames and a Heavy press. */
const queueChord = (): FightInput[] => [
  frame({}, [dirEvent({ right: true })]),
  frame({}, [dirEvent({})]),
  frame({}, [dirEvent({ right: true })]),
  frame({}, [dirEvent({})]),
  frame({}, [press('heavy')]),
];

interface Fixture { state: Fight; session: FightSession }

function staged(gap = 290, invulnerable = 0): Fixture {
  const state = createFightState('street', true, match);
  state.phase = 'fighting'; state.resume = 'fighting'; state.countdown = 0; state.training.dummy = 'idle';
  state.player.x = 400; state.player.facing = 1; state.worker.x = 400 + gap; state.worker.facing = -1;
  state.player.velocity = 0; state.worker.velocity = 0;
  state.worker.invulnerable = invulnerable;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  return { state, session };
}

function idleStep(f: Fixture): FightEvent[] {
  f.session.stepFrame(idleFightInput());
  return [...(f.state.events as FightEvent[])];
}

function startQueue(f: Fixture): void {
  for (const sample of queueChord()) f.session.stepFrame(sample);
  assert.equal(f.state.player.action?.kind, 'grandmaQueue', 'the chord starts the Queue Starts Here cast');
  assert.equal(f.state.queue.pending.player?.owner, 'player');
  assert.equal(f.state.queue.active.length, 0, 'no barrier materializes during the pending startup');
}

function reachActiveBarrier(f: Fixture): void {
  for (let i = 0; i < 80 && f.state.queue.active.length === 0; i++) idleStep(f);
  assert.equal(f.state.queue.active.length, 1, 'the pending startup materializes one barrier');
  assert.equal(f.state.queue.pending.player, null, 'the pending window clears at the release');
  for (let i = 0; i < 2; i++) idleStep(f);
  assert.equal(f.state.queue.active.length, 1, 'the barrier stays live during its TTL');
  assert.ok(f.state.queue.active[0]!.age > 0, 'the live barrier has advanced past its release step');
}

type SnapshotFile = { state: Record<string, unknown> & { queue?: unknown } };

function fileOf(f: Fight): SnapshotFile {
  return JSON.parse(serializeTrainingSnapshot(f, options)) as SnapshotFile;
}

/** Restores the moment and steps it beside its in-memory copy, checking the states stay identical at every step. */
function replayFrom(source: Fight, steps: number, label: string): { restored: Fight; events: FightEvent[] } {
  const parsed = parseTrainingSnapshot(serializeTrainingSnapshot(source, options));
  const restored = restoreTrainingSnapshot(parsed);
  const reference = copyTraining(source);
  assert.deepEqual(restored, reference, `${label}: the restored moment matches the uninterrupted state`);
  const events: FightEvent[] = [];
  for (let i = 0; i < steps; i++) {
    const referenceEvents = (sessionOf(reference).stepFrame(idleFightInput()), [...(reference.events as FightEvent[])]);
    sessionOf(restored).stepFrame(idleFightInput());
    events.push(...(restored.events as FightEvent[]));
    assert.deepEqual(restored, reference, `${label}: step ${i + 1}`);
    assert.deepEqual(restored.events, referenceEvents, `${label}: events on step ${i + 1}`);
  }
  return { restored, events };
}

const isContact = (event: FightEvent): boolean => event.type === 'projectile' && event.projectile.phase === 'contact' && event.projectile.owner === 'player';
type ProjectileFightEvent = Extract<FightEvent, { type: 'projectile' }>;
const projectileEvents = (events: FightEvent[], phase: ProjectileFightEvent['projectile']['phase'], id?: number): ProjectileFightEvent[] =>
  events.filter((event): event is ProjectileFightEvent =>
    event.type === 'projectile' && event.projectile.phase === phase && event.projectile.owner === 'player'
    && (id === undefined || event.projectile.id === id));

test('a moment saved during the pending startup restores the window and lands the same single contact', () => {
  const f = staged(290);
  startQueue(f);
  for (let i = 0; i < 4; i++) idleStep(f);
  const pending = structuredClone(f.state.queue);
  assert.equal(pending.pending.player?.owner, 'player');
  assert.ok(pending.pending.player.remaining > 0 && pending.pending.player.remaining < tuning.startup, 'the saved startup window is still counting down');
  assert.ok(f.state.player.action !== null && f.state.player.action.time > 0, 'the saved action carries its phase time');

  const file = fileOf(f.state);
  assert.deepEqual(file.state.queue, pending, 'the file stores the pending queue window');
  const parsed = parseTrainingSnapshot(JSON.stringify(file));
  assert.deepEqual(parsed.state.queue, pending, 'the parsed moment keeps the pending queue window');

  const hp0 = f.state.worker.hp;
  const { restored, events } = replayFrom(f.state, 100, 'pending startup');
  const contacts = events.filter(isContact);
  assert.equal(contacts.length, 1, 'the restored barrier resolves exactly one contact');
  assert.equal(restored.worker.hp, hp0 - tuning.damage, 'the restored moment lands the same barrier damage');
  assert.equal(restored.queue.active.length, 0, 'the resolved barrier is gone');
});

test('a moment saved during an active barrier restores its world point, facing and age for the same contact', () => {
  const f = staged(290, 0.4);
  startQueue(f);
  reachActiveBarrier(f);
  const barrier = structuredClone(f.state.queue.active[0]!);
  assert.equal(barrier.owner, 'player');
  assert.equal(barrier.facing, 1);
  assert.equal(barrier.resolved, false);
  assert.ok(f.state.worker.invulnerable > 0, 'the target is still protected when the moment is saved');

  const fileText = serializeTrainingSnapshot(f.state, options);
  const parsed = parseTrainingSnapshot(fileText);
  assert.deepEqual(parsed.state.queue.active, [barrier], 'the parsed moment keeps the live barrier');

  const hp0 = f.state.worker.hp;
  const events: FightEvent[] = [];
  const restored = restoreTrainingSnapshot(parsed), reference = copyTraining(f.state);
  assert.deepEqual(restored, reference, 'the active-barrier moment restores byte-for-byte');
  for (let i = 0; i < 100; i++) {
    const referenceEvents = (sessionOf(reference).stepFrame(idleFightInput()), [...(reference.events as FightEvent[])]);
    sessionOf(restored).stepFrame(idleFightInput());
    events.push(...(restored.events as FightEvent[]));
    assert.deepEqual(restored, reference, `active barrier replay step ${i + 1}`);
    assert.deepEqual(restored.events, referenceEvents, `active barrier events on step ${i + 1}`);
  }
  assert.equal(events.filter(isContact).length, 1, 'the restored live barrier resolves one contact at the same step');
  assert.equal(restored.worker.hp, hp0 - tuning.damage, 'the restored barrier deals the same damage');
  assert.equal(restored.queue.active.length, 0);
});

test('a live barrier saved out of reach expires at the same step after restore without damage', () => {
  const f = staged(500);
  startQueue(f);
  reachActiveBarrier(f);
  const barrier = structuredClone(f.state.queue.active[0]!);
  assert.ok(f.state.worker.x > barrier.x + tuning.radius + 100, 'the idle target stands outside the barrier zone');
  const hp0 = f.state.worker.hp;

  const { restored, events } = replayFrom(f.state, 100, 'active barrier expiry');
  assert.equal(events.filter(isContact).length, 0, 'no contact is synthesized by the restore');
  assert.equal(restored.worker.hp, hp0, 'the expiring barrier leaves the target untouched');
  assert.equal(restored.queue.active.length, 0, 'the restored barrier expires through its TTL');
  assert.equal(restored.queue.pending.player, null);
});

test('a resolved barrier keeps its resolved flag and cannot deal damage again after restore', () => {
  const f = staged(500);
  startQueue(f);
  reachActiveBarrier(f);
  const file = fileOf(f.state);
  const state = file.state as { queue: { active: Array<Record<string, unknown>> } };
  state.queue.active[0]!.resolved = true;
  state.queue.active[0]!.resolvedAt = state.queue.active[0]!.age as number;

  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify(file)));
  assert.equal(restored.queue.active[0]?.resolved, true, 'the restored barrier keeps its resolved marker');
  const reserialized = fileOf(restored);
  const reserializedState = reserialized.state as { queue: { active: Array<Record<string, unknown>> } };
  assert.equal(reserializedState.queue.active[0]?.resolved, true, 'the codec serializes the resolved marker');
  const again = restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify(reserialized)));
  assert.deepEqual(again.queue, restored.queue, 'the resolved barrier survives a second round-trip');

  // Put the target inside the resolved barrier's zone: it must neither contact nor score damage.
  const barrier = restored.queue.active[0]!;
  restored.worker.x = barrier.x;
  again.worker.x = barrier.x;
  const hp0 = restored.worker.hp;
  const events: FightEvent[] = [];
  for (let i = 0; i < 2; i++) {
    sessionOf(restored).stepFrame(idleFightInput());
    sessionOf(again).stepFrame(idleFightInput());
    events.push(...(restored.events as FightEvent[]));
    assert.deepEqual(again, restored, `resolved barrier step ${i + 1}`);
  }
  assert.equal(restored.worker.hp, hp0, 'the resolved barrier cannot deal damage again');
  assert.equal(events.filter(isContact).length, 0, 'the resolved barrier gathers no second contact');
  // The resolved drawing keeps its fade tail (#1080) and then leaves on its own.
  for (let i = 0; i < Math.ceil((tuning.fade + 0.2) / (1 / 120)); i++) {
    sessionOf(restored).stepFrame(idleFightInput());
    sessionOf(again).stepFrame(idleFightInput());
    assert.deepEqual(again, restored, `resolved barrier fade step ${i + 1}`);
  }
  assert.equal(restored.queue.active.length, 0, 'the resolved barrier expires without a second contact');
});

test('a fading barrier beside the next pending window restores both phases and timings', () => {
  const f = staged(290);
  const initialHp = f.state.worker.hp;
  f.session.training.launchQueue('player');
  let guard = 0;
  while (guard++ < 60 && !f.state.queue.active.some(barrier => barrier.resolved)) idleStep(f);
  assert.equal(f.state.queue.active.length, 1, 'the first barrier materialized and resolved');
  const fading = structuredClone(f.state.queue.active[0]!);
  assert.equal(fading.resolved, true, 'the first barrier resolved on contact');
  assert.equal(f.state.worker.hp, initialHp - tuning.damage, 'the first barrier dealt its one contact');

  // Arm the next pending window while the resolved barrier still draws its fade (#1112).
  f.session.training.launchQueue('player');
  guard = 0;
  while (guard++ < 40 && !(f.state.queue.pending.player !== null && f.state.queue.pending.player.remaining <= tuning.startup - 0.02)) idleStep(f);
  const pending = structuredClone(f.state.queue.pending.player);
  assert.ok(pending && pending.remaining > 0 && pending.remaining < tuning.startup, 'the new startup window is counting down');
  const overlap = structuredClone(f.state.queue);
  assert.deepEqual(overlap.active.map(barrier => barrier.id), [fading.id], 'the earlier barrier is still fading beside the pending window');
  assert.equal(overlap.active[0]!.resolved, true);
  assert.ok(overlap.active[0]!.age - (overlap.active[0]!.resolvedAt ?? 0) < tuning.fade, 'the earlier barrier keeps its fade timing');

  const file = fileOf(f.state);
  assert.deepEqual(file.state.queue, overlap, 'the file stores the fading barrier beside the pending window');
  const parsed = parseTrainingSnapshot(JSON.stringify(file));
  assert.deepEqual(parsed.state.queue, overlap, 'the codec accepts the fading barrier beside the pending window');

  const hp0 = f.state.worker.hp;
  const { restored, events } = replayFrom(f.state, 100, 'fading barrier with pending window');
  assert.equal(projectileEvents(events, 'contact', fading.id).length, 0, 'the fading barrier never contacts again');
  const spawns = projectileEvents(events, 'spawn').filter(event => event.projectile.id !== fading.id);
  assert.equal(spawns.length, 1, 'the pending window materializes its new barrier');
  const newId = spawns[0]!.projectile.id;
  assert.equal(projectileEvents(events, 'contact', newId).length, 1, 'the new barrier lands one contact');
  assert.equal(restored.worker.hp, hp0 - tuning.damage, 'only the new barrier deals damage');
  assert.equal(restored.queue.active.length, 0, 'both barriers leave after their own timings');
});

test('a fading barrier beside the next live barrier round-trips and preserves contact eligibility', () => {
  const f = staged(290);
  const initialHp = f.state.worker.hp;
  f.session.training.launchQueue('player');
  let guard = 0;
  while (guard++ < 60 && !f.state.queue.active.some(barrier => barrier.resolved)) idleStep(f);
  const fading = structuredClone(f.state.queue.active[0]!);
  assert.equal(fading.resolved, true, 'the first barrier resolved on contact');
  assert.equal(f.state.worker.hp, initialHp - tuning.damage, 'the first barrier dealt its one contact');

  // Keep the target protected so the next barrier materializes contact-capable while the old fade is still drawn.
  f.state.worker.invulnerable = 0.4;
  f.session.training.launchQueue('player');
  guard = 0;
  while (guard++ < 60 && f.state.queue.active.length < 2) idleStep(f);
  assert.equal(f.state.queue.active.length, 2, 'the next barrier materialized while the earlier one still fades');
  const live = f.state.queue.active.find(barrier => !barrier.resolved);
  const old = f.state.queue.active.find(barrier => barrier.id === fading.id);
  assert.ok(live, 'the new barrier is contact-capable');
  assert.ok(old?.resolved, 'the earlier barrier remains a fading visual');
  assert.notEqual(live.id, old.id);
  assert.ok(live.age < tuning.ttl && old.age - (old.resolvedAt ?? 0) < tuning.fade, 'both barriers preserve their timings');
  assert.equal(f.state.worker.hp, initialHp - tuning.damage, 'the protected target saw no second contact');

  const overlap = structuredClone(f.state.queue);
  const file = fileOf(f.state);
  assert.deepEqual(file.state.queue, overlap, 'the file stores the fading and live barriers');
  const parsed = parseTrainingSnapshot(JSON.stringify(file));
  assert.deepEqual(parsed.state.queue, overlap, 'the codec accepts the fading barrier beside the live barrier');

  const hp0 = f.state.worker.hp;
  const { restored, events } = replayFrom(f.state, 120, 'fading barrier with live barrier');
  assert.equal(projectileEvents(events, 'contact', fading.id).length, 0, 'the fading barrier never contacts again');
  assert.equal(projectileEvents(events, 'spawn').length, 0, 'the live barrier does not spawn another');
  assert.equal(projectileEvents(events, 'contact', live.id).length, 1, 'the live barrier lands one contact after protection ends');
  assert.equal(restored.worker.hp, hp0 - tuning.damage, 'the live barrier deals its one contact');
  assert.equal(restored.queue.active.length, 0, 'both barriers leave after their own timings');
});

test('an older valid snapshot without a queue field loads with empty barrier state', () => {
  const f = staged(290);
  startQueue(f);
  for (let i = 0; i < 2; i++) idleStep(f);
  const file = fileOf(f.state);
  delete file.state.queue;
  const parsed = parseTrainingSnapshot(JSON.stringify(file));
  assert.deepEqual(parsed.state.queue, { pending: { player: null, worker: null }, active: [] }, 'a missing queue field defaults to empty barrier state');
  assert.equal(parsed.state.player.action?.kind, 'grandmaQueue', 'the older moment keeps its recorded action');
  const restored = restoreTrainingSnapshot(parsed);
  assert.deepEqual(restored.queue, { pending: { player: null, worker: null }, active: [] });
  assert.equal(typeof restored.queue.pending, 'object');
});

test('the queue codec refuses impossible windows and barriers before restore', () => {
  const pendingSource = staged(290);
  startQueue(pendingSource);
  const pendingFile = fileOf(pendingSource.state);
  const pending = (): SnapshotFile => JSON.parse(JSON.stringify(pendingFile)) as SnapshotFile;
  const pendingState = (file: SnapshotFile) => (file.state as { queue: { pending: { player: Record<string, unknown> | null; worker: Record<string, unknown> | null }; active: unknown[] } }).queue;
  for (const [name, mutate, expected] of [
    ['a remaining past the startup', (q: ReturnType<typeof pendingState>) => { q.pending.player!.remaining = tuning.startup + 0.01; }, /«remaining»/],
    ['a negative remaining', (q: ReturnType<typeof pendingState>) => { q.pending.player!.remaining = -0.01; }, /«remaining»/],
    ['an owner mismatch', (q: ReturnType<typeof pendingState>) => { q.pending.player!.owner = 'worker'; }, /«owner»/],
    ['a queue window on a seat without the grant', (q: ReturnType<typeof pendingState>) => { q.pending.worker = { owner: 'worker', remaining: 0.05 }; }, /grandmaQueue/],
    ['an unknown queue field', (q: ReturnType<typeof pendingState>) => { (q as unknown as Record<string, unknown>).extra = true; }, /неизвестное поле «extra»/],
  ] as const) {
    const file = pending(); mutate(pendingState(file));
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), expected, name);
  }

  const activeSource = staged(500);
  startQueue(activeSource);
  reachActiveBarrier(activeSource);
  const activeFile = fileOf(activeSource.state);
  const active = (): SnapshotFile => JSON.parse(JSON.stringify(activeFile)) as SnapshotFile;
  const activeState = (file: SnapshotFile) => (file.state as { queue: { pending: { player: Record<string, unknown> | null; worker: Record<string, unknown> | null }; active: Array<Record<string, unknown>> } }).queue;
  for (const [name, mutate, expected] of [
    ['a barrier on a seat without the grant', (q: ReturnType<typeof activeState>) => { q.active[0]!.owner = 'worker'; }, /grandmaQueue/],
    ['an age past the barrier TTL', (q: ReturnType<typeof activeState>) => { q.active[0]!.age = tuning.ttl + 0.01; }, /«age»/],
    ['a world point outside the launch band', (q: ReturnType<typeof activeState>) => { q.active[0]!.x = combatData.arena.maxX + tuning.launchAhead + 1; }, /«x»/],
    ['a missing resolved marker', (q: ReturnType<typeof activeState>) => { delete q.active[0]!.resolved; }, /«resolved»/],
    ['a pending window beside its own barrier', (q: ReturnType<typeof activeState>) => { q.pending.player = { owner: 'player', remaining: 0.05 }; }, /«active»/],
    ['a duplicate barrier id', (q: ReturnType<typeof activeState>) => { q.active.push({ ...q.active[0]! }); }, /«active»/],
    ['two contact-capable barriers for one fighter', (q: ReturnType<typeof activeState>) => { q.active.push({ ...q.active[0]!, id: (q.active[0]!.id as number) + 1 }); }, /«active»/],
  ] as const) {
    const file = active(); mutate(activeState(file));
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), expected, name);
  }
  assert.ok(pending().state.queue !== undefined, 'the untouched pending file still validates');
  const parsed = parseTrainingSnapshot(JSON.stringify(activeFile));
  assert.equal(parsed.state.queue.active.length, 1, 'the untouched active file still validates');
  assert.throws(() => parseTrainingSnapshot(JSON.stringify({ ...pendingFile, state: { ...pendingFile.state, queue: null } })), SnapshotError);
});
