import { createMoveCatalog } from '../src/fight/moves.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCels, deriveHurt, editCel, resetCels, snapshotCels, type Cel } from '../src/fight/moves.ts';
import {
  MAX_PROFILE_BYTES, MOVES_PROFILE_KIND, MOVES_PROFILE_VERSION, parseMovesProfile, serializeMovesProfile, ProfileError,
} from '../src/fight/profile.ts';
import { CelsHistory, HISTORY_LIMIT, sameSnapshot } from '../src/fight/history.ts';

const moves = createMoveCatalog();

type CelData = {
  phase?: unknown; duration?: unknown; pose?: unknown; hurt?: unknown; damage?: unknown;
  hit: Array<Record<string, unknown>>; [key: string]: unknown;
};
type ProfileData = {
  kind?: string; version?: number; extra?: number;
  moves: Record<string, { topology: { phases: string[]; contacts: number[]; strikes: number }; cels: CelData[]; extra?: number }>;
};
const exported = (): ProfileData => JSON.parse(serializeMovesProfile(snapshotCels(moves))) as ProfileData;
const rejects = (mutate: (data: ProfileData) => void): void => {
  const data = exported(); mutate(data);
  assert.throws(() => parseMovesProfile(JSON.stringify(data)), ProfileError);
};

test('move profile roundtrip restores duration, pose, contact and derived hurt', () => {
  try {
    editCel('jab', 0, { duration: .2, pose: 12 }, moves);
    editCel('jab', 1, { hit: [{ left: 60, right: 300, bottom: 420, top: 510 }] }, moves);
    const text = serializeMovesProfile(snapshotCels(moves)), data = JSON.parse(text);
    assert.equal(data.kind, MOVES_PROFILE_KIND); assert.equal(data.version, MOVES_PROFILE_VERSION);
    assert.deepEqual(data.moves.jab.topology, { phases: ['windup', 'active', 'settle', 'recovery'], contacts: [0, 1, 0, 0], strikes: 0 });
    assert.equal(data.moves.jab.cels[0].hurt, undefined);
    const candidate = parseMovesProfile(text);
    resetCels(moves); assert.notEqual(moves.jab.cels[0].duration, .2);
    applyCels(candidate, moves);
    assert.equal(moves.jab.windup, .2); assert.equal(moves.jab.cels[0].pose, 12);
    assert.deepEqual(moves.jab.cels[0].hurt, deriveHurt('jab', 12));
    assert.equal(moves.jab.cels[1].hit[0].right, 300); assert.equal(moves.jab.range, 365);
    candidate.jab[0].duration = .5; assert.equal(moves.jab.cels[0].duration, .2);
  } finally { resetCels(moves); }
});

test('the Officer shot clip is fixed by its registration and conflicting profiles are refused', () => {
  const approvedText = serializeMovesProfile();
  assert.doesNotThrow(() => parseMovesProfile(approvedText));
  const cases: Array<(data: ProfileData) => void> = [
    data => { data.moves.shot.cels[0]!.pose = 10; },
    data => { data.moves.shot.cels[0]!.duration = .4; },
    data => { data.moves.shot.cels[2]!.pose = 8; },
  ];
  for (const mutate of cases) {
    const data = JSON.parse(approvedText) as ProfileData, before = JSON.stringify(data.moves.shot);
    mutate(data);
    assert.notEqual(JSON.stringify(data.moves.shot), before);
    assert.throws(() => parseMovesProfile(JSON.stringify(data)), (error: unknown) => {
      assert.ok(error instanceof ProfileError);
      assert.match(error.message, /shot/);
      assert.match(error.message, /190 мс/);
      assert.match(error.message, /330 мс/);
      return true;
    });
  }
  // The same registration binds the legacy v1 export.
  const legacy = { version: 1, moves: snapshotCels() };
  legacy.moves.shot[0] = { ...legacy.moves.shot[0]!, duration: .4 };
  assert.throws(() => parseMovesProfile(JSON.stringify(legacy)), /shot/);
  // The approved clip itself is accepted and round-trips unchanged.
  const parsed = parseMovesProfile(approvedText);
  assert.deepEqual(parsed.shot, snapshotCels().shot);
});

test('legacy version 1 export is accepted when topology matches and hurt is re-derived', () => {
  try {
    const snapshot = snapshotCels(moves), jab = snapshot.jab as unknown as Cel[];
    jab[0] = { ...jab[0], duration: .2, pose: 12, hurt: [] };
    jab[1] = { ...jab[1], hit: [{ left: 55, bottom: 400, right: 320, top: 500 }] };
    const legacy = { version: 1, moves: snapshot as unknown as Record<string, unknown> };
    const candidate = parseMovesProfile(JSON.stringify(legacy));
    applyCels(candidate, moves);
    assert.equal(moves.jab.windup, .2); assert.equal(moves.jab.cels[1].hit[0].right, 320); assert.equal(moves.jab.range, 385);
    assert.deepEqual(moves.jab.cels[0].hurt, deriveHurt('jab', 12));
    assert.throws(() => parseMovesProfile(JSON.stringify({ version: 1, kind: MOVES_PROFILE_KIND, moves: snapshot })), ProfileError);
    assert.throws(() => parseMovesProfile(JSON.stringify({ version: 1 })), ProfileError);
  } finally { resetCels(moves); }
});

test('incompatible, unknown and out-of-range profiles are rejected as a whole', () => {
  const before = JSON.stringify(snapshotCels(moves));
  const cases: Array<(data: ProfileData) => void> = [
    data => { data.version = 3; }, data => { data.kind = 'other'; }, data => { delete data.kind; }, data => { data.extra = 1; },
    data => { data.moves.jab.topology.phases[0] = 'active'; }, data => { data.moves.jab.topology.contacts[1] = 0; },
    data => { data.moves.jab.topology.strikes = 1; }, data => { data.moves.jab.cels.pop(); },
    data => { data.moves.jab.cels[0].phase = 'active'; }, data => { data.moves.jab.cels[0].duration = 0; },
    data => { data.moves.jab.cels[0].duration = 2.1; }, data => { data.moves.jab.cels[0].duration = '0.1'; },
    data => { data.moves.jab.cels[1].pose = 1.5; }, data => { data.moves.jab.cels[1].pose = 28; },
    data => { data.moves.poke.cels[1].pose = 27; }, data => { data.moves.jab.cels[1].hit[0] = { left: 20, right: 10, bottom: 0, top: 10 }; },
    data => { data.moves.jab.cels[1].hit[0] = { left: -601, right: 10, bottom: 0, top: 10 }; },
    data => { data.moves.jab.cels[1].hit[0] = { left: 10, right: 20, bottom: 0, top: 801 }; },
    data => { data.moves.jab.cels[1].hit = []; }, data => { data.moves.jab.cels[0].hit = [{ left: 55, right: 100, bottom: 0, top: 100 }]; },
    data => { data.moves.jab.cels[1].hit[0].damage = 2; }, data => { data.moves.jab.cels[1].damage = 50; },
    data => { data.moves.unknown = data.moves.jab; }, data => { delete data.moves.jab; }, data => { data.moves.jab.extra = 1; },
  ];
  for (const mutate of cases) rejects(mutate);
  const last = exported(), kinds = Object.keys(last.moves), lastKind = kinds[kinds.length - 1];
  last.moves.jab.cels[0].duration = .15;
  last.moves[lastKind].cels[last.moves[lastKind].cels.length - 1].duration = 0;
  assert.throws(() => parseMovesProfile(JSON.stringify(last)), ProfileError);
  assert.equal(JSON.stringify(snapshotCels(moves)), before);
  assert.throws(() => parseMovesProfile('{'), ProfileError);
  assert.throws(() => parseMovesProfile('[]'), ProfileError);
  assert.throws(() => parseMovesProfile(' '.repeat(MAX_PROFILE_BYTES + 1)), ProfileError);
  assert.equal(JSON.stringify(snapshotCels(moves)), before);
});

test('history keeps independent snapshots, restores derived fields, invalidates redo and is bounded', () => {
  try {
    resetCels(moves);
    let history = new CelsHistory({ snapshot: () => snapshotCels(moves), apply: profile => applyCels(profile, moves) }, undefined);
    const beforePose = snapshotCels(moves);
    editCel('jab', 0, { pose: 12 }, moves);
    assert.equal(history.record(beforePose), true);
    assert.equal(moves.jab.cels[0].hurt.some(box => box.top === 585), true);
    const beforeDuration = snapshotCels(moves);
    editCel('jab', 0, { duration: .2 }, moves);
    assert.equal(history.record(beforeDuration), true);
    assert.equal(history.record(snapshotCels(moves)), false);
    assert.equal(history.undo(), true);
    assert.equal(moves.jab.cels[0].duration, .08); assert.equal(moves.jab.cels[0].pose, 12);
    assert.deepEqual(moves.jab.cels[0].hurt, deriveHurt('jab', 12));
    assert.equal(history.redo(), true); assert.equal(moves.jab.cels[0].duration, .2);
    history.undo();
    const before = snapshotCels(moves);
    editCel('jab', 0, { duration: .15 }, moves); history.record(before);
    assert.equal(history.canRedo, false); assert.equal(history.redo(), false);
    assert.equal(sameSnapshot(snapshotCels(moves), snapshotCels(moves)), true);

    resetCels(moves); history = new CelsHistory({ snapshot: () => snapshotCels(moves), apply: profile => applyCels(profile, moves) }, 3);
    for (let i = 0; i < 5; i++) {
      const previous = snapshotCels(moves); editCel('jab', 0, { duration: .1 + i * .01 }, moves); history.record(previous);
    }
    let undone = 0; while (history.undo()) undone++;
    assert.equal(undone, 3); assert.equal(moves.jab.cels[0].duration, .11);
    let redone = 0; while (history.redo()) redone++;
    assert.equal(redone, 3); assert.equal(moves.jab.cels[0].duration, .14);
    assert.equal(HISTORY_LIMIT, 50);
  } finally { resetCels(moves); }
});
