import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createFight, copyTraining, idleInput, pauseFight, resumeFight, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { createMoveCatalog, strikeAt, workerAttacks } from '../src/fight/moves.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { workerPose, spriteSelection } from '../src/fight/boxer-animation.ts';
import { spriteSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const moves = createMoveCatalog();
const manifest = validateSpriteManifest(manifestJson);

interface OverheadRecord {
  key: 'worker'; index: number; id: string;
  source: string; source_sha256: string; runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
}
const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/worker-overhead-integration/runtime-assets.json', import.meta.url), 'utf8')) as OverheadRecord[];

test('the approved overhead extends the worker set at 16..18 with the exact registration', () => {
  // the shove integration (#387) grows the same set further with poses 19..20
  assert.equal(spriteSets.worker.count, 27);
  assert.deepEqual(records.map(record => record.index), [16, 17, 18]);
  for (const index of [16, 17, 18]) assert.deepEqual(manifest.worker[index], { width: 800, height: 700, anchorX: 424, anchorY: 667, scale: 1 });
  for (const record of records) {
    const bytes = readFileSync(new URL(`../${record.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is not hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
  }
});

test('registered overhead sources match the published handoff SHA-256 sums', () => {
  const sums = new Map(readFileSync(new URL('../../handoff/worker-graphics/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  for (const record of records) {
    const path = record.source.replace('handoff/worker-graphics/', '');
    assert.equal(record.source_sha256, sums.get(path), `${record.source} must match ${path} of the handoff sums`);
  }
});

test('the overhead keeps the approved schedule, strike rules and the pose-bound hurt geometry', () => {
  const m = moves.overhead;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', .6, 16], ['active', .12, 17], ['settle', .09, 17], ['recovery', .41, 18],
  ]);
  assert.equal(m.windup, .6); assert.equal(m.active, .12); assert.equal(m.recovery, .5);
  assert.equal(m.damage, 23); assert.equal(m.level, 'overhead'); assert.equal(m.push, 65);
  assert.equal(m.hitstun, .5); assert.deepEqual(m.stop, [.075, .1]); assert.equal(m.reaction, 'heavy');
  assert.deepEqual(m.cels[1].hit, [{ left: 55, bottom: 0, right: 356, top: 490 }]);
  // active and final hold share one drawing; every hurt zone follows its pose entry
  assert.equal(m.cels[1].pose, m.cels[2].pose);
  for (const cel of m.cels) assert.deepEqual(cel.hurt, combatData.geometry.worker[cel.pose]);
  for (const pose of [16, 17, 18]) assert.ok(combatData.geometry.face.worker[pose], `face.worker.${pose}`);
});

test('the old worker poses stay reserved for the other moves that use them', () => {
  assert.deepEqual(moves.lowHigh.cels.map(cel => cel.pose), [7, 9, 7, 3, 8, 7, 0]);
  assert.ok(combatData.geometry.worker[7] && combatData.geometry.worker[8]);
  for (const kind of workerAttacks) {
    // shove owns the registered guard/contact pair 19/20 (issue #387); the Officer
    // shots (#521, #522) reference officer-set drawings, not the worker set.
    if (kind === 'overhead' || kind === 'dirtFlick' || kind === 'shove' || kind === 'shot' || kind === 'shotDown' || kind === 'baton' || kind === 'batonReturn') continue;
    for (const cel of moves[kind].cels) assert.ok(cel.pose <= 12, `${kind}: pose ${cel.pose}`);
  }
});

const dt = 1 / 120;
function ready(distance: number, facing: 1 | -1 = 1) {
  const s = createFight('street', true, moves); s.phase = 'fighting'; s.resume = 'fighting'; s.training.dummy = 'idle';
  s.worker.x = 800; s.player.x = 800 - facing * distance;
  s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1;
  s.brain.observedDistance = distance; s.aiWait = 0;
  return s;
}
function advance(s: Fight, seconds: number, input: Partial<Input> = {}) {
  const events = [];
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    stepFight(s, { ...idleInput(), ...input }, dt); events.push(...s.events);
  }
  return events;
}
function until(s: Fight, predicate: () => boolean, input: Partial<Input> = {}, seconds = 3) {
  for (let i = 0; i < Math.round(seconds / dt) && !predicate(); i++) stepFight(s, { ...idleInput(), ...input }, dt);
  assert.ok(predicate(), 'expected a combat transition within the bounded wait');
}

test('the overhead lands once at its stored range, from both sides, and the fighter never steps', () => {
  for (const facing of [1, -1] as const) {
    const s = ready(420, facing), wx = s.worker.x;
    s.worker.action = { kind: 'overhead', time: 0, connected: false };
    const contacts = advance(s, 1).filter(e => e.type === 'hit');
    assert.equal(contacts.length, 1);
    assert.equal(contacts[0].power, moves.overhead.damage);
    assert.equal(s.player.hp, s.player.maxHp - moves.overhead.damage);
    assert.equal(s.worker.x, wx, 'no-step overhead must keep the fighter in place');
    const edge = ready(421.1, facing);
    edge.worker.action = { kind: 'overhead', time: 0, connected: false };
    advance(edge, 1);
    assert.equal(edge.player.hp, edge.player.maxHp, `whiff beyond the stored reach, facing=${facing}`);
  }
});

test('a standing block stops the overhead, a crouching block does not', () => {
  const standing = ready(300);
  standing.worker.action = { kind: 'overhead', time: 0, connected: false };
  advance(standing, 1, { block: true });
  assert.equal(standing.player.hp, standing.player.maxHp);
  assert.equal(standing.player.guard, 100 - (moves.overhead.damage + 13));
  const crouched = ready(300);
  crouched.worker.action = { kind: 'overhead', time: 0, connected: false };
  advance(crouched, 1, { block: true, down: true });
  assert.equal(crouched.player.hp, crouched.player.maxHp - moves.overhead.damage);
});

test('damage is possible only in the active phase while active and hold share one drawing', () => {
  const s = ready(300);
  s.worker.action = { kind: 'overhead', time: 0, connected: false };
  for (const [time, strike] of [[.599, -1], [.6, 0], [.7199, 0], [.72, -1], [.8, -1]] as const) {
    s.worker.action.time = time;
    assert.equal(strikeAt('overhead', time, moves), strike, `strikeAt at ${time}`);
    assert.equal(fighterGeometry(s.worker, true, moves).hit.length, strike === 0 ? 1 : 0, `hit boxes at ${time}`);
    assert.equal(workerPose(s.worker, moves), time < .6 ? 16 : time < .81 ? 17 : 18, `pose at ${time}`);
    assert.equal(spriteSelection(s.worker, true, false, moves).index, workerPose(s.worker, moves));
  }
  s.worker.action.time = moves.overhead.windup + moves.overhead.active + .04;
  advance(s, .03);
  assert.equal(s.player.hp, s.player.maxHp, 'the final hold deals no damage');
});

test('overhead hitstop, pause and training snapshot preserve the moment', () => {
  const s = ready(300);
  s.worker.action = { kind: 'overhead', time: 0, connected: false };
  until(s, () => s.worker.action?.contacts?.includes(0) === true);
  const time = s.worker.action!.time, x = s.player.x;
  advance(s, .025);
  assert.equal(s.worker.action!.time, time);
  assert.equal(s.player.x, x);
  const copy = copyTraining(s);
  pauseFight(s); advance(s, 1); resumeFight(s);
  advance(s, 1); advance(copy, 1);
  assert.deepEqual(s, copy);
  assert.equal(s.player.hp, s.player.maxHp - moves.overhead.damage);
});
