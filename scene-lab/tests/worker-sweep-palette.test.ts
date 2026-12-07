import { createMoveCatalog } from '../src/fight/moves.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const moves = createMoveCatalog();

const APPROVED_SOURCE_SHA256 = '5f688d5eab4a2a1cd05292c7e65bc35cd193dae788c32aa027a3e096f9376685';
const SWEEP_REGISTRATION = { width: 647, height: 314, anchorX: 405, anchorY: 314, scale: 1.1 };

test('worker-9 carries the exact approved sweep palette; registration and the other drawings are untouched', () => {
  const root = new URL('../../', import.meta.url);
  const audit = JSON.parse(readFileSync(new URL('assets/prototypes/gameplay/worker-sweep-palette/runtime-assets.json', root), 'utf8'));
  const manifest = JSON.parse(readFileSync(new URL('scene-lab/public/art/fight/manifest.json', root), 'utf8'));
  assert.equal(audit.approved_variant, 'A');
  assert.equal(audit.source_sha256, APPROVED_SOURCE_SHA256);
  assert.equal(audit.rgba_matches_source, true);
  const digest = (path: string) => createHash('sha256').update(readFileSync(new URL(path, root))).digest('hex');
  // The pages CI hydrates only listed LFS paths, so an unhydrated source stays
  // a pointer whose oid is the same SHA-256 by the LFS contract.
  const raw = readFileSync(new URL(audit.source, root));
  const sourceDigest = raw.subarray(0, 23).toString() === 'version https://git-lfs'
    ? /oid sha256:([0-9a-f]{64})/.exec(raw.toString())?.[1]
    : digest(audit.source);
  assert.ok(sourceDigest, `LFS pointer without oid: ${audit.source}`);
  assert.equal(sourceDigest, audit.source_sha256);
  assert.equal(digest(audit.runtime), audit.runtime_sha256);
  assert.equal(digest('scene-lab/public/art/fight/worker-9.webp'), audit.runtime_sha256);
  assert.deepEqual(manifest.worker[9], SWEEP_REGISTRATION);
  assert.deepEqual(audit.registration, SWEEP_REGISTRATION);
  assert.equal(Object.keys(audit.unchanged_worker_sha256).length, 15);
  for (const [name, hash] of Object.entries(audit.unchanged_worker_sha256 as Record<string, string>)) {
    assert.equal(digest(`scene-lab/public/art/fight/${name}`), hash);
  }
});

test('sweep and lowHigh keep the approved schedule; pose 9 covers contact and hold with the blade tip over the hit zone', () => {
  const phases = moves.sweep.cels.map(cel => [cel.phase, cel.pose, cel.duration]);
  assert.deepEqual(phases, [['windup', 7, 0.5], ['active', 9, 0.14], ['settle', 9, 0.09], ['recovery', 7, 0.37]]);
  assert.equal(moves.lowHigh.cels[1].pose, 9);
  assert.ok(moves.lowHigh.cels.some(cel => cel.phase === 'active' && cel.pose === 9));
  const [hit] = moves.sweep.cels[1].hit;
  assert.deepEqual([hit.left, hit.bottom, hit.right, hit.top], [55, 0, 432, 65]);
  assert.deepEqual(moves.sweep.cels[2].hit, []);
  assert.equal(moves.sweep.damage, 18);
  assert.equal(moves.sweep.level, 'low');
  assert.equal(moves.sweep.reaction, 'down');
  assert.deepEqual(moves.sweep.stop, [0.055, 0.085]);
  const root = new URL('../../', import.meta.url);
  const audit = JSON.parse(readFileSync(new URL('assets/prototypes/gameplay/worker-sweep-palette/runtime-assets.json', root), 'utf8'));
  const tip = audit.shovel_tip_arena as { arena_x: number; arena_y: [number, number] };
  assert.equal(tip.arena_x, 444.4);
  assert.ok(tip.arena_y[0] >= hit.bottom && tip.arena_y[1] <= hit.top, `blade tip inside the contact band (${tip.arena_y})`);
  assert.ok(tip.arena_x > hit.right, 'the visible blade reaches past the hit zone as before');
});
