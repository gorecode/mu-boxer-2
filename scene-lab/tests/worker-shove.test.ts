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

interface ShoveRecord {
  key: 'worker'; index: number; id: string;
  source: string; source_sha256: string; runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
}
const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/worker-shove-integration/runtime-assets.json', import.meta.url), 'utf8')) as ShoveRecord[];

test('the approved shove extends the worker set at 19..20 with the exact registration', () => {
  assert.equal(spriteSets.worker.count, 27);
  assert.deepEqual(records.map(record => record.index), [19, 20]);
  for (const index of [19, 20]) assert.deepEqual(manifest.worker[index], { width: 800, height: 700, anchorX: 424, anchorY: 667, scale: 1 });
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

test('registered shove sources match the published handoff SHA-256 sums', () => {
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

test('the shove keeps the approved schedule, strike rules and the pose-bound hurt geometry', () => {
  const m = moves.shove;
  assert.deepEqual(m.cels.map(cel => [cel.phase, cel.duration, cel.pose]), [
    ['windup', .24, 19], ['active', .16, 20], ['settle', .08, 19], ['recovery', .2, 0],
  ]);
  assert.equal(m.windup, .24); assert.equal(m.active, .16); assert.equal(m.recovery, .28);
  assert.equal(m.damage, 9); assert.equal(m.level, 'mid'); assert.equal(m.push, 200);
  assert.equal(m.hitstun, .38); assert.deepEqual(m.stop, [.065, .08]); assert.equal(m.reaction, 'heavy');
  assert.equal(m.range, 215);
  assert.deepEqual(m.cels[1].hit, [{ left: 55, bottom: 230, right: 150, top: 440 }]);
  // contact and hold use different approved drawings; every hurt zone follows its pose entry,
  // the recovery cel keeps the shared stance hurt (pose 0 has no dedicated entry)
  assert.equal(m.cels[0].pose, m.cels[2].pose);
  assert.notEqual(m.cels[1].pose, m.cels[2].pose);
  for (const cel of m.cels) {
    const entry = combatData.geometry.worker[cel.pose];
    if (entry) assert.deepEqual(cel.hurt, entry, `cel pose ${cel.pose}`);
    else assert.equal(cel.pose, 0);
  }
  for (const pose of [19, 20]) assert.ok(combatData.geometry.face.worker[pose], `face.worker.${pose}`);
});

test('the block keeps pose 5 and the reserved drawings stay untouched', () => {
  assert.deepEqual(manifest.worker[5], { width: 297, height: 453, anchorX: 152, anchorY: 457, scale: 1.22 });
  assert.deepEqual(manifest.worker[12], { width: 500, height: 550, anchorX: 228, anchorY: 525, scale: 1.22 });
  assert.ok(combatData.geometry.worker[12], 'pose 12 stays registered');
  const s = ready(300);
  s.worker.blocking = true;
  assert.equal(workerPose(s.worker, moves), 5, 'blocking renders the shared pose 5');
  for (const kind of workerAttacks) {
    if (kind === 'shove' || kind === 'shotDown' || kind === 'baton') continue;
    for (const cel of moves[kind].cels) assert.ok(cel.pose !== 19 && cel.pose !== 20, `${kind}: pose ${cel.pose}`);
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

test('the shove lands once at its stored range, from both sides, and the fighter never steps', () => {
  for (const facing of [1, -1] as const) {
    const s = ready(200, facing), wx = s.worker.x;
    s.worker.action = { kind: 'shove', time: 0, connected: false };
    const contacts = advance(s, 1).filter(e => e.type === 'hit');
    assert.equal(contacts.length, 1);
    assert.equal(contacts[0].power, moves.shove.damage);
    assert.equal(s.player.hp, s.player.maxHp - moves.shove.damage);
    assert.equal(s.worker.x, wx, 'the shove must keep the fighter in place');
    const edge = ready(216.1, facing);
    edge.worker.action = { kind: 'shove', time: 0, connected: false };
    advance(edge, 1);
    assert.equal(edge.player.hp, edge.player.maxHp, `whiff beyond the stored reach, facing=${facing}`);
  }
});

test('standing and crouching blocks both stop the mid shove, the blocker is shoved back', () => {
  for (const crouch of [false, true]) {
    const s = ready(200);
    s.worker.action = { kind: 'shove', time: 0, connected: false };
    const events = advance(s, .5, { block: true, down: crouch });
    assert.equal(s.player.hp, s.player.maxHp, `crouch=${crouch}: the mid shove is defended`);
    assert.equal(s.player.guard, 100 - (moves.shove.damage + 13));
    assert.ok(events.some(e => e.type === 'block' && e.target === 'player'), `crouch=${crouch}: the shove is blocked`);
  }
  const shoved = ready(200);
  shoved.worker.action = { kind: 'shove', time: 0, connected: false };
  const px = shoved.player.x;
  advance(shoved, .5, { block: true });
  assert.equal(shoved.player.guard, 100 - (moves.shove.damage + 13));
  advance(shoved, .5, { block: true });
  assert.ok(px - shoved.player.x > 25, 'a blocked shove still kicks the blocker back');
});

test('damage is possible only in the active phase of the approved drawings', () => {
  const s = ready(200);
  s.worker.action = { kind: 'shove', time: 0, connected: false };
  for (const [time, strike, pose] of [[.239, -1, 19], [.24, 0, 20], [.399, 0, 20], [.4, -1, 19], [.479, -1, 19], [.48, -1, 0], [.6, -1, 0]] as const) {
    s.worker.action.time = time;
    assert.equal(strikeAt('shove', time, moves), strike, `strikeAt at ${time}`);
    assert.equal(fighterGeometry(s.worker, true, moves).hit.length, strike === 0 ? 1 : 0, `hit boxes at ${time}`);
    assert.equal(workerPose(s.worker, moves), pose, `pose at ${time}`);
    assert.equal(spriteSelection(s.worker, true, false, moves).index, workerPose(s.worker, moves));
  }
  s.worker.action.time = moves.shove.windup + moves.shove.active + .04;
  advance(s, .03);
  assert.equal(s.player.hp, s.player.maxHp, 'the settle hold deals no damage');
});

test('shove hitstop, pause and training snapshot preserve the moment', () => {
  const s = ready(200);
  s.worker.action = { kind: 'shove', time: 0, connected: false };
  for (let i = 0; i < Math.round(3 / dt) && s.worker.action?.contacts?.includes(0) !== true; i++) stepFight(s, { ...idleInput() }, dt);
  assert.ok(s.worker.action?.contacts?.includes(0), 'the shove connects');
  const time = s.worker.action!.time, x = s.player.x;
  advance(s, .025);
  assert.equal(s.worker.action!.time, time);
  assert.equal(s.player.x, x);
  const copy = copyTraining(s);
  pauseFight(s); advance(s, 1); resumeFight(s);
  advance(s, 1); advance(copy, 1);
  assert.deepEqual(s, copy);
  assert.equal(s.player.hp, s.player.maxHp - moves.shove.damage);
});
