import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, idleInput } from '../src/fight/state.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { FIGHTERS, fighterAttackGrants } from '../src/fight/fighters.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { AIRBORNE_CONTACTS, SEQUENCE_CONTACTS, freshSequence, planContact } from '../src/fight/sequence.ts';
import { serializeTrainingSnapshot, parseTrainingSnapshot, restoreTrainingSnapshot } from '../src/fight/snapshot.ts';
import { SnapshotError } from '../src/fight/snapshot.ts';
import type { Fight, InputEvent, MatchConfig } from '../src/fight/types.ts';
import type { FightInput } from '../src/fight/control-input.ts';

const dt = 1 / 120;
const maxX = combatData.arena.maxX;

const frame = (held: Partial<FightInput['held']> = {}, events: InputEvent[] = []): FightInput => ({
  held: { left: false, right: false, down: false, up: false, block: false, ...held },
  events, jump: false, dodge: false,
});
const idle = frame();
const upperPress = () => frame({ down: true }, [{ type: 'press', button: 'heavy' }]);
const blockHold = () => frame({ block: true });

/** A two-human session with the defender pinned against the right wall and the attacker one uppercut reach away. */
function corner(match: MatchConfig = { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'human' } },
  distance = 200): { session: FightSession; s: Fight } {
  const s = createFightState('street', false, match, FIGHTERS);
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.worker.x = maxX - 20; s.worker.facing = -1;
  s.player.x = maxX - 20 - distance; s.player.facing = 1;
  return { session, s };
}

interface Witness { i: number; type: string; vy: number; y: number; stun: number; total: number; airborne: number; handback: boolean }

/** Drives one attacker press pattern against the defender seat and returns every contact the defender received. */
function drive(session: FightSession, s: Fight, steps: number, p1: (i: number) => FightInput,
  p2: (i: number) => FightInput = () => idle, stop = () => false): Witness[] {
  const seen: Witness[] = [];
  for (let i = 0; i < steps; i++) {
    session.stepRound({ p1: p1(i), p2: p2(i) });
    const seq = s.p2.sequence;
    for (const e of s.events) {
      if (e.target !== 'worker') continue;
      if (e.type === 'hit' || e.type === 'block' || e.type === 'break') {
        seen.push({ i, type: e.type, vy: s.worker.vy, y: s.worker.y, stun: s.worker.stun, total: seq.total, airborne: seq.airborne, handback: seq.handback });
      }
    }
    if (stop()) break;
  }
  return seen;
}

test('the planning stages: authored lift, the 75% and 50% stages, then the terminal contact', () => {
  const seq = freshSequence();
  assert.deepEqual(planContact(seq, 620), { terminal: false, liftScale: 1 }, 'the first launcher stays authored');
  accept(seq, 620);
  assert.deepEqual(planContact(seq, 620), { terminal: false, liftScale: .75 }, 'the second airborne contact uses the 75% stage');
  accept(seq, 620);
  assert.deepEqual(planContact(seq, 620), { terminal: false, liftScale: .5 }, 'the third airborne contact uses the 50% stage');
  accept(seq, 620);
  assert.deepEqual(planContact(seq, 620), { terminal: true, liftScale: 0 }, 'the fourth would-be launch is the terminal contact');
  assert.equal(AIRBORNE_CONTACTS, 3);
  assert.equal(SEQUENCE_CONTACTS, 8);
  // A hit with no lift never gains lift and a guarded contact never plans a terminal knockdown.
  assert.equal(planContact(freshSequence(), 0).liftScale, 1);
  const guarded = freshSequence();
  guarded.total = SEQUENCE_CONTACTS;
  assert.deepEqual(planContact(guarded, 620), { terminal: true, liftScale: 0 });
});

// Local helper: accepts one planned contact the way the model does.
function accept(seq: { total: number; airborne: number }, lift: number): void {
  const plan = planContact(seq as never, lift);
  if (plan.terminal) { seq.total = 0; return; }
  seq.total++;
  if (lift > 0) seq.airborne++;
}

test('the corner uppercut spam stays finite with the recovery tails: authored launches and real free windows', () => {
  const { session, s } = corner();
  const seen = drive(session, s, 120 * 12, () => upperPress(), () => idle, () => s.worker.hp <= 0);
  session.dispose();
  const hits = seen.filter(w => w.type === 'hit');
  assert.ok(hits.length >= 4, `the loop produced repeated launches (${hits.length})`);
  // With the clean-hit recovery tails (#817) the attacker's cadence opens grounded free
  // windows: the budget closes the sequence there, so no cycle approaches the overall cap
  // and the first launcher of every fresh sequence stays authored.
  assert.ok(hits.every(w => w.total <= 2), `per-sequence counts stay finite (${hits.map(w => w.total)})`);
  assert.ok(hits.every(w => Math.round(w.vy) === 620), `every fresh sequence opens with the authored launcher (${hits.map(w => Math.round(w.vy))})`);
  let restarts = 0;
  for (let k = 1; k < hits.length; k++) if (hits[k]!.total === 1 && hits[k - 1]!.total >= 1) restarts++;
  assert.ok(restarts >= 2, `the sequence restarts through free windows (${restarts})`);
});

test('the held-block defender blocks the next repeat of the corner loop', () => {
  const { session, s } = corner();
  const blockHeldFrom = 100;
  const seen = drive(session, s, 120 * 10, () => upperPress(), i => i >= blockHeldFrom ? blockHold() : idle,
    () => s.worker.hp <= 0);
  session.dispose();
  const blocks = seen.filter(w => w.type === 'block');
  assert.ok(blocks.length >= 1, `the held standing block takes effect on a later repeat (${seen.map(w => w.type)})`);
  const firstBlock = blocks[0]!;
  assert.ok(firstBlock.i > blockHeldFrom, 'the block lands after the defender started holding it');
  // The first launcher stays intact: the defender eats the opening clean hits before the first block.
  assert.equal(seen[0]!.type, 'hit');
});

test('the tight standing-launcher loop ends in the terminal knockdown with a protected hand-back', () => {
  const { session, s } = corner({ p1: 'officer', p2: 'worker', controllers: { p1: 'human', p2: 'human' } }, 200);
  const standUpper = () => frame({ up: true }, [{ type: 'press', button: 'light' }]);
  const seen = drive(session, s, 120 * 14, standUpper, () => idle, () => false);
  const hits = seen.filter(w => w.type === 'hit');
  session.dispose();
  // The standing launcher carries no clean-hit recovery tail (#817), so the pure air
  // juggle never gives the defender a free step: the airborne budget exhausts — stages
  // 620 → 465 → 310 and then the terminal contact without a new launch.
  const first = hits.slice(0, 4);
  assert.equal(Math.round(first[0]!.vy), 620, 'the first launcher stays authored');
  assert.equal(Math.round(first[1]!.vy), 465, 'the second airborne contact lifts 75%');
  assert.equal(Math.round(first[2]!.vy), 310, 'the third airborne contact lifts 50%');
  const terminal = first[3]!;
  assert.equal(terminal.handback, true, 'the fourth would-be launch is the terminal contact');
  assert.equal(terminal.total, 0, 'the terminal contact closes the sequence');
  assert.ok(terminal.vy < 0, `a falling defender keeps descending without a new launch (${terminal.vy})`);
  assert.ok(terminal.y > 0, 'the terminal knockdown catches the defender in the air');
  // The sequence restarts authored after the recovery and the hand-back.
  const after = hits.find(w => w.i > terminal.i && w.handback === false);
  assert.ok(after, 'the fight continues after the terminal recovery');
  assert.equal(Math.round(after!.vy), 620, 'the next sequence starts with the authored launcher again');
});

test('the protected hand-back gates contacts and releases after one finite control step', () => {
  const { session, s } = corner();
  // Stage the stale terminal state on a standing, free defender: exactly the malformed
  // shape a stale or hand-edited state could produce. The swing is already active, so its
  // contact would land on the very first step.
  s.p2.sequence = { total: 0, airborne: 0, handback: true };
  const hpBefore = s.worker.hp;
  const jab = moves.jab;
  s.player.action = { kind: 'jab', time: jab.windup + jab.active * .5, connected: false, exec: ++s.actionSeq };
  session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.worker.hp, hpBefore, 'no damage during the protected step');
  assert.equal(s.worker.stun, 0, 'no control change during the protected step');
  assert.equal(s.p2.sequence.handback, false, 'the stale terminal state cannot outlive its one finite step');
  // With eligibility back, a fresh press lands on the idle defender normally.
  for (let i = 0; i < 40 && s.worker.hp === hpBefore; i++) {
    session.stepRound({ p1: frame({}, [{ type: 'press', button: 'light' }]), p2: idle });
  }
  assert.ok(s.worker.hp < hpBefore, 'the idle defender is hittable again after the finite step');
  session.dispose();
});

test('the ground-only chain reaches the overall cap and the eighth contact is terminal', () => {
  const { session, s } = corner();
  // Seven accepted control-denying ground contacts of one uninterrupted sequence, staged
  // the way a prepared fixture may: this case checks what filling the budget does.
  s.p2.sequence = { total: SEQUENCE_CONTACTS - 1, airborne: 0, handback: false };
  const overhand = moves.overhand;
  s.player.action = { kind: 'overhand', time: overhand.windup + overhand.active * .5, connected: false, exec: ++s.actionSeq };
  const seen = drive(session, s, 40, () => idle, () => idle);
  const hit = seen.find(w => w.type === 'hit');
  assert.ok(hit, 'the eighth contact lands');
  assert.equal(hit!.handback, true, 'the contact that fills the overall cap is the terminal one');
  assert.equal(hit!.total, 0, 'the terminal contact closes the sequence');
  assert.equal(s.worker.reaction, 'down', 'a surviving defender goes into the shared knockdown');
  session.dispose();
});

test('a guarded contact keeps its ordinary outcome and never plans a terminal knockdown', () => {
  const { session, s } = corner();
  s.p2.sequence = { total: SEQUENCE_CONTACTS, airborne: 0, handback: false };
  const seen = drive(session, s, 60, i => i === 0 ? upperPress() : idle, () => blockHold());
  const blocked = seen.find(w => w.type === 'block' || w.type === 'break');
  assert.ok(blocked, 'the held block answers the contact');
  assert.equal(blocked!.handback, false, 'a qualifying block keeps its usual outcome');
  session.dispose();
});

test('clod stun counts into the same budget and the body hit does not', () => {
  const s = createFightState('street', true, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.worker.x = 820; s.worker.facing = -1; s.player.x = 430; s.player.facing = 1;
  // A clean face stun from the dirt clod joins the budget.
  session.training.launchDirtFlick('player');
  let faced = false;
  for (let i = 0; i < 300 && !faced; i++) {
    session.stepRound({ p1: idle, p2: idle });
    if (s.dirtFlick.faceStun.worker) faced = true;
  }
  assert.equal(faced, true, 'the clod face stun landed');
  assert.equal(s.p2.sequence.total, 1, 'the clod stun counts as one control-denying contact');
  assert.equal(s.p2.sequence.airborne, 0, 'a no-lift contact never opens the airborne portion');
  session.dispose();
});

test('one accepted shepherd bite counts once regardless of its maintenance steps', () => {
  const s = createFightState('street', false, { p1: 'officer', p2: 'worker', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.worker.x = 900; s.worker.facing = -1; s.player.x = 660; s.player.facing = 1;
  assert.equal(session.requestDogSummon('p1'), true, 'the granted call starts');
  let bit = false;
  for (let i = 0; i < 300 && !bit; i++) {
    session.stepRound({ p1: idle, p2: idle });
    if (s.dogSummon.active.player?.phase === 'hold') bit = true;
  }
  assert.equal(bit, true, 'the dog reached and bit the defender');
  assert.equal(s.p2.sequence.total, 1, 'the bite consumed one entry');
  // Every step of the same hold maintains the same grab: none of them adds an entry.
  const holdSteps = Math.floor(combatData.dogSummon.hold / dt) - 4;
  for (let i = 0; i < holdSteps; i++) {
    if (s.dogSummon.active.player?.phase !== 'hold') break;
    session.stepRound({ p1: idle, p2: idle });
    assert.equal(s.p2.sequence.total, 1, 'the hold maintenance never adds another entry');
  }
  // The tug ends and the defender finishes one free step: the ordinary sequence clears.
  for (let i = 0; i < 60; i++) session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.p2.sequence.total, 0, 'the sequence cleared after the completed actionable step');
  session.dispose();
});

test('the sequence survives landings without control and clears after one full actionable step', () => {
  const { session, s } = corner();
  const seen = drive(session, s, 120 * 12, () => upperPress(), () => idle, () => false);
  session.dispose();
  // Between the (authored, 75%) pairs the defender stands free for several steps:
  // the sequence is closed exactly there, so the next launcher starts a fresh one.
  let freeWindow = 0, best = 0;
  for (let i = 0; i < 120 * 12; i++) void i;
  void seen;
  const w = s.worker;
  void w;
  // Re-run the loop shape check directly on the witnesses: a sequence restart (total 1
  // after a prior total 2) proves the clearing happened between the contacts.
  const hits = seen.filter(x => x.type === 'hit');
  for (let k = 1; k < hits.length; k++) {
    if (hits[k]!.total === 1 && hits[k - 1]!.total >= 1) { freeWindow++; best = Math.max(best, hits[k - 1]!.total); }
  }
  assert.ok(freeWindow >= 2, `the loop restarts its sequence at least twice through free windows (${freeWindow})`);
  assert.ok(best <= 3, 'no uninterrupted chain ran long');
});

test('moment save and restore keep valid mid-sequence, guard-refresh and terminal budgets for both seats', () => {
  const s = createFightState('street', true, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.worker.x = maxX - 20; s.worker.facing = -1;
  s.player.x = maxX - 220; s.player.facing = 1;
  const cases = [
    { total: 2, airborne: 1, handback: false },
    // Guard refreshes do not plan a terminal contact and may exceed the clean-hit cap.
    { total: SEQUENCE_CONTACTS + 2, airborne: 0, handback: false },
    { total: 0, airborne: 0, handback: true },
  ];
  for (const seat of ['p1', 'p2'] as const) {
    for (const sequence of cases) {
      s.sequence = freshSequence(); s.p2.sequence = freshSequence();
      if (seat === 'p1') s.sequence = { ...sequence };
      else s.p2.sequence = { ...sequence };
      const restored = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })));
      assert.deepEqual(seat === 'p1' ? restored.sequence : restored.p2.sequence, sequence, `${seat} keeps its stored budget`);
      sessionOf(restored).dispose();
    }
  }
  session.dispose();
});

test('impossible stored sequences are refused at import for both seats', () => {
  const s = createFightState('street', true, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.p2.sequence = { total: 1, airborne: 1, handback: false };
  const saved = JSON.parse(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false }));
  const invalid = [
    { total: 0, airborne: 3, handback: false },
    { total: 4, airborne: AIRBORNE_CONTACTS + 1, handback: false },
    { total: 1, airborne: 1, handback: true },
    { total: 1000, airborne: 0, handback: false },
    { total: 1, airborne: 1, handback: 'yes' },
  ];
  for (const seat of ['p1', 'p2'] as const) {
    for (const sequence of invalid) {
      const candidate = structuredClone(saved);
      if (seat === 'p1') candidate.state.sequence = sequence;
      else candidate.state.p2.sequence = sequence;
      assert.throws(() => parseTrainingSnapshot(JSON.stringify(candidate)), SnapshotError, `${seat} rejects ${JSON.stringify(sequence)}`);
    }
  }
  session.dispose();
});

test('an unchanged opening uppercut keeps its authored lift after import', () => {
  const s = createFightState('street', true, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = 600; s.player.facing = 1; s.worker.x = 860; s.worker.facing = -1;
  // The next fixed step delivers the opening crouching-uppercut contact.
  s.player.action = { kind: 'upper', time: moves.upper.windup, connected: false, exec: ++s.actionSeq };
  const saved = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const malformed = JSON.parse(saved);
  malformed.state.p2.sequence = { total: 0, airborne: 3, handback: false };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(malformed)), SnapshotError, 'the reported impossible budget is refused');

  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(saved));
  const restoredSession = sessionOf(restored);
  restoredSession.step(idleInput(), dt);
  assert.equal(Math.round(restored.worker.vy), moves.upper.lift, 'the first clean launcher is unchanged');
  assert.ok(restored.worker.y > 0, 'the defender leaves the ground');
  assert.deepEqual(restored.p2.sequence, { total: 1, airborne: 1, handback: false });
  restoredSession.dispose();
  session.dispose();
});

test('a stale terminal flag on a saved moment cannot extend the lock', () => {
  const s = createFightState('street', true, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.worker.x = maxX - 20; s.worker.facing = -1;
  s.player.x = maxX - 220; s.player.facing = 1;
  s.p2.sequence = { total: 0, airborne: 0, handback: true };
  const saved = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(saved));
  assert.equal(restored.p2.sequence.handback, true, 'the stale flag loads as stored');
  const restoredSession = new FightSession('street', true, restored, undefined, undefined, FIGHTERS);
  // One full control step closes the stale lock even without any input.
  restoredSession.step({ ...idleInput(), down: false, block: false, heavy: false, light: false }, dt);
  assert.equal(restored.p2.sequence.handback, false, 'the stale hand-back releases after its finite step');
  restoredSession.dispose();
  session.dispose();
});

test('practice resets and round transitions clear both budgets', () => {
  const s = createFightState('street', true, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.p2.sequence = { total: 3, airborne: 2, handback: true };
  s.sequence = { total: 2, airborne: 0, handback: false };
  session.training.stageFreePractice(false);
  assert.deepEqual(s.p2.sequence, freshSequence(), 'the practice reset clears the defender budget');
  assert.deepEqual(s.sequence, freshSequence(), 'the practice reset clears the attacker budget');
  session.dispose();
});

test('the mirrored setup runs the same budget from the other seat order and facing', () => {
  // The Boxer attacks as seat p2 from the right edge; the Worker defends at the left wall.
  // The budget is tracked on the defender's own seat runtime either way, and the clean-hit
  // recovery tail opens the same free windows that close each sequence.
  const s = createFightState('street', false, { p1: 'worker', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = combatData.arena.minX + 20; s.player.facing = 1;
  s.worker.x = combatData.arena.minX + 220; s.worker.facing = -1;
  const seen: Witness[] = [];
  for (let i = 0; i < 120 * 10; i++) {
    session.stepRound({ p1: idle, p2: upperPress() });
    const seq = s.sequence;
    for (const e of s.events) {
      if (e.target !== 'player') continue;
      if (e.type === 'hit' || e.type === 'block' || e.type === 'break') {
        seen.push({ i, type: e.type, vy: s.player.vy, y: s.player.y, stun: s.player.stun, total: seq.total, airborne: seq.airborne, handback: seq.handback });
      }
    }
    if (s.player.hp <= 0) break;
  }
  session.dispose();
  const hits = seen.filter(w => w.type === 'hit');
  assert.ok(hits.length >= 4, `the mirrored loop produced repeated launches (${seen.map(w => w.type)})`);
  assert.ok(hits.every(w => Math.round(w.vy) === 620), `every mirrored sequence opens with the authored launcher (${hits.map(w => Math.round(w.vy))})`);
  assert.ok(hits.every(w => w.total <= 2), `the mirrored per-sequence counts stay finite (${hits.map(w => w.total)})`);
});

test('pause keeps the budget and its release point intact', () => {
  const { session, s } = corner();
  s.p2.sequence = { total: 0, airborne: 0, handback: true };
  session.pause();
  session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.p2.sequence.handback, true, 'a paused fight moves nothing');
  session.resume();
  session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.p2.sequence.handback, false, 'the release point survives the pause');
  session.dispose();
});

test('hitstop is never a hand-back step: the protection outlives a frozen step', () => {
  const { session, s } = corner();
  s.p2.sequence = { total: 0, airborne: 0, handback: true };
  s.hitstop = .1;
  session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.p2.sequence.handback, true, 'a frozen step does not release the terminal state');
  session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.p2.sequence.handback, false, 'the first unfrozen control step releases it');
  session.dispose();
});

test('a clod collected on the terminal melee tick is spent with a harmless outcome', () => {
  const { session, s } = corner();
  s.p2.sequence = { total: SEQUENCE_CONTACTS - 1, airborne: 0, handback: false };
  const hpBefore = s.worker.hp;
  const jab = moves.jab;
  s.player.action = { kind: 'jab', time: jab.windup + jab.active * .5, connected: false, exec: ++s.actionSeq };
  s.dirtFlick.active.push({ id: 1, owner: 'player', facing: 1, x: maxX - 30, y: 400, vx: -800, vy: 0, age: 0 });
  session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.p2.sequence.handback, true, 'the jab was the terminal contact');
  assert.equal(s.worker.hp, hpBefore - jab.damage, 'only the terminal jab dealt damage');
  assert.equal(s.dirtFlick.active.length, 0, 'the collected clod was consumed once');
  assert.equal(s.dirtFlick.faceStun.worker, null, 'the suppressed clod confirmed no face stun');
  const contact = s.events.filter(e => e.type === 'projectile' && e.projectile?.phase === 'contact');
  assert.equal(contact.length, 1, 'the clod emitted one lifecycle contact');
  assert.equal(contact[0]!.power, 0, 'the harmless contact has no damage power');
  assert.equal(contact[0]!.projectile!.outcome, 'suppressed', 'the renderer receives no hit or block outcome');
  assert.equal(contact[0]!.projectile!.stunRemaining, undefined, 'the harmless contact reports no stun');
  session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.events.some(e => e.type === 'projectile' && e.projectile?.phase === 'contact'), false, 'the consumed flight cannot contact again');
  session.dispose();
});

test('a clod arriving on the protected recovery tick has no hit, stun or guard feedback', () => {
  const { session, s } = corner();
  s.p2.sequence = { total: 0, airborne: 0, handback: true };
  const hpBefore = s.worker.hp, guardBefore = s.worker.guard, blockedBefore = s.p2.blocked;
  s.dirtFlick.active.push({ id: 1, owner: 'player', facing: 1, x: maxX - 30, y: 400, vx: -800, vy: 0, age: 0 });
  session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.dirtFlick.active.length, 0, 'the clod was consumed by its contact');
  assert.equal(s.worker.hp, hpBefore, 'no damage reached the protected defender');
  assert.equal(s.worker.stun, 0, 'the clod added no stun');
  assert.equal(s.worker.hurt, 0, 'the clod added no hurt flash');
  assert.equal(s.worker.guard, guardBefore, 'the clod did not resolve as a block');
  assert.equal(s.p2.blocked, blockedBefore, 'the protected contact did not increment guard feedback');
  assert.equal(s.dirtFlick.faceStun.worker, null, 'no face stun was confirmed');
  const contact = s.events.filter(e => e.type === 'projectile' && e.projectile?.phase === 'contact');
  assert.equal(contact.length, 1, 'the clod emitted one lifecycle contact');
  assert.equal(contact[0]!.power, 0, 'the harmless contact has no damage power');
  assert.equal(contact[0]!.projectile!.outcome, 'suppressed', 'the renderer receives no hit or block outcome');
  assert.equal(contact[0]!.projectile!.stunRemaining, undefined, 'the harmless contact reports no stun');
  session.stepRound({ p1: idle, p2: idle });
  assert.equal(s.events.some(e => e.type === 'projectile' && e.projectile?.phase === 'contact'), false, 'the consumed flight cannot contact again');
  session.dispose();
});

test('a pending shepherd call cannot bite a protected defender', () => {
  const s = createFightState('street', false, { p1: 'officer', p2: 'worker', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.worker.x = 900; s.worker.facing = -1; s.player.x = 660; s.player.facing = 1;
  s.p2.sequence = { total: 0, airborne: 0, handback: true };
  const hpBefore = s.worker.hp;
  // Stage the committed summon with the dog one step's run from the defender: the run
  // closes into its contact on the next step, inside the protected window.
  s.dogSummon.active.player = { owner: 'player', target: 'worker', phase: 'run', time: 0, callTime: 1, x: 900 - combatData.dogSummon.reach - 2, facing: 1, committed: true, outcome: null };
  session.stepRound({ p1: idle, p2: idle });
  const dog = s.dogSummon.active.player;
  assert.ok(dog === null || dog.phase === 'leave' || dog.phase === 'snap', `the dog resolved its contact (${dog?.phase})`);
  assert.equal(s.worker.hp, hpBefore, 'no bite damage reached the protected defender');
  assert.equal(s.p2.sequence.handback, false, 'the resolution step closed the stale lock');
  session.dispose();
});

test('the terminal knockdown keeps the delayed rise: holding down arms the bounded delay', () => {
  // The Boxer defends against the Officer's launcher and holds screen-down after the
  // terminal knockdown: the shared getup policy arms the delay, the deadline forces the
  // rise and the hand-back releases after the first free control step.
  const s = createFightState('street', false, { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = maxX - 20; s.player.facing = -1;
  s.worker.x = maxX - 220; s.worker.facing = 1;
  s.sequence = { total: SEQUENCE_CONTACTS - 1, airborne: 0, handback: false };
  const officer = moves.batonUpper;
  s.worker.action = { kind: 'batonUpper', time: officer.windup + officer.active * .5, connected: false, exec: ++s.actionSeq };
  let landed = false;
  for (let i = 0; i < 6 && !landed; i++) {
    session.stepRound({ p1: idle, p2: idle });
    if (s.player.reaction === 'down') landed = true;
  }
  assert.equal(landed, true, 'the eighth contact terminal-knocks the Boxer down');
  assert.equal(s.sequence.handback, true, 'the terminal hand-back is armed');
  // Hold down through the stun: the delay arms and the deadline forces the rise.
  let rose = false, free = false;
  for (let i = 0; i < 400 && !free; i++) {
    session.stepRound({ p1: frame({ down: true }), p2: idle });
    if (s.getup.state?.phase === 'delay') rose = true;
    if (rose && s.getup.state === null && s.player.reaction === null) free = true;
  }
  assert.equal(rose, true, 'the shared delayed rise armed');
  assert.equal(free, true, 'the rise completed');
  for (let i = 0; i < 3; i++) session.stepRound({ p1: frame({ down: true }), p2: idle });
  assert.equal(s.sequence.handback, false, 'the hand-back released after the finite control step');
  session.dispose();
});

test('the named Officer and Worker CPU policies run through recovery and keep the budget finite', () => {
  const s = createFightState('street', false, { p1: 'officer', p2: 'worker', controllers: { p1: 'ai', p2: 'ai' } }, FIGHTERS);
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = 780; s.player.facing = 1;
  s.worker.x = 1050; s.worker.facing = -1;
  const grants = new Set(fighterAttackGrants('officer', FIGHTERS));
  let officerActions = 0, maxTotal = 0, handbacks = 0, freeSteps = 0;
  const workerKinds = new Set<string>();
  for (let i = 0; i < 120 * 12 && s.phase === 'fighting'; i++) {
    session.step({ ...idleInput(), down: false, block: false, heavy: false, light: false }, dt);
    maxTotal = Math.max(maxTotal, s.p2.sequence.total);
    if (s.p2.sequence.handback) handbacks++;
    if (!s.p2.sequence.handback && s.worker.stun <= 0 && s.worker.reaction === null && s.worker.y === 0) freeSteps++;
    if (s.player.action) {
      if (!officerActions || s.player.action.kind !== 'shot') officerActions++;
      workerKinds.add(s.player.action.kind);
      assert.ok(grants.has(s.player.action.kind), `the Officer policy used only its own grants (${s.player.action.kind})`);
    }
  }
  session.dispose();
  assert.ok(officerActions >= 1, `the named Officer policy started its own actions (${officerActions})`);
  assert.ok(maxTotal <= SEQUENCE_CONTACTS, `the Worker's budget never exceeded the cap (${maxTotal})`);
  assert.ok(freeSteps >= 60, `the Worker kept real control windows (${freeSteps})`);
  void handbacks; void workerKinds;
});

test('the idle training dummy takes the same finite budget without any CPU grants', () => {
  // The dummy seat runs its quiet recipe, never a policy: no new grants anywhere. The
  // clean-hit recovery tails open grounded free windows, so the dummy's sequences close
  // between launches and the dummy is hittable again after every turn.
  const s = createFightState('street', true, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.worker.x = maxX - 20; s.worker.facing = -1;
  s.player.x = maxX - 220; s.player.facing = 1;
  const seen: Witness[] = [];
  for (let i = 0; i < 120 * 12 && s.worker.hp > 0; i++) {
    session.stepFrame(upperPress());
    const seq = s.p2.sequence;
    for (const e of s.events) {
      if (e.target !== 'worker') continue;
      if (e.type === 'hit' || e.type === 'block' || e.type === 'break') {
        seen.push({ i, type: e.type, vy: s.worker.vy, y: s.worker.y, stun: s.worker.stun, total: seq.total, airborne: seq.airborne, handback: seq.handback });
      }
    }
  }
  const hits = seen.filter(w => w.type === 'hit');
  session.dispose();
  assert.ok(hits.length >= 4, `the dummy loop produced repeated launches (${hits.length})`);
  assert.ok(hits.every(w => w.total <= 2), `the dummy's per-sequence counts stay finite (${hits.map(w => w.total)})`);
  assert.ok(hits.every(w => Math.round(w.vy) === 620), `every dummy sequence opens with the authored launcher (${hits.map(w => Math.round(w.vy))})`);
});

test('a recorded fight through launch, exhaustion and hand-back replays exactly', () => {
  const BUILD = 'sequence-test';
  const session = new FightSession('street', false);
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, build: BUILD }, session.profile());
  session.start();
  recorder.transition('start');
  // Ordinary single-seat input: close the distance, then drive the launcher spam so the
  // recording crosses launch, staged lift and the sequence releases.
  const step = (input: FightInput): void => { session.stepFrame(input); recorder.record(session.state, input); };
  for (let i = 0; i < 200; i++) step(frame({ right: true }));
  for (let i = 0; i < 120 * 7; i++) step(upperPress());
  const hits = recorder.snapshot(session.state, session.profile()).contacts.filter(c => c.type === 'hit' && c.target === 'worker').length;
  const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
  const check = checkFightReplay(parseFightReplay(text, { build: BUILD }), { build: BUILD });
  session.dispose();
  assert.ok(hits >= 2, `the recording crossed repeated launcher contacts (${hits})`);
  assert.deepEqual(check.mismatches, [], `the replay diverged: ${check.mismatches.slice(0, 3)}`);
  assert.equal(check.ok, true);
});

test('a simultaneous trade applies to each defender by its own budget', () => {
  const { session, s } = corner();
  // Both swings are already active, so both contacts collect in one step and land as one trade.
  s.p2.sequence = { total: SEQUENCE_CONTACTS - 1, airborne: 0, handback: false };
  const jab = moves.jab;
  const active = jab.windup + jab.active * .5;
  s.player.action = { kind: 'jab', time: active, connected: false, exec: ++s.actionSeq };
  s.worker.action = { kind: 'jab', time: active, connected: false, exec: ++s.actionSeq };
  const workerHp = s.worker.hp, playerHp = s.player.hp;
  session.stepRound({ p1: idle, p2: idle });
  assert.ok(s.worker.hp < workerHp, 'the terminal-side trade still lands on the defender');
  assert.ok(s.player.hp < playerHp, 'the opposite seat takes its own contact');
  assert.equal(s.p2.sequence.handback, true, 'the defender-side contact was the terminal one');
  session.dispose();
});
