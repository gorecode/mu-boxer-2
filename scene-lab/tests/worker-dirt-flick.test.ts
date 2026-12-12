import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { ATTACK_IDS, WORKER_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createFight } from '../src/fight/model.ts';
import { moves } from '../src/fight/moves.ts';
import { spriteSelection } from '../src/fight/boxer-animation.ts';
import { spriteSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

interface DirtRecord {
  key: 'worker' | 'dirtClod'; index: number; id: string;
  source: string; source_sha256: string; runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
}
const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/worker-dirt-projectile-previews/runtime-assets.json', import.meta.url), 'utf8')) as DirtRecord[];
const lock = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/worker-dirt-projectile-previews/source-lock.json', import.meta.url), 'utf8')) as Record<string, string>;
const sha256 = (path: URL): string => createHash('sha256').update(readFileSync(path)).digest('hex');
const manifest = validateSpriteManifest(manifestJson);

test('the approved dirt flick extends the worker set at 13..15 and registers the clod as a standalone VFX set', () => {
  assert.equal(spriteSets.worker.count, 27);
  assert.equal(spriteSets.dirtClod.count, 1);
  assert.deepEqual(records.map(record => [record.key, record.index]),
    [['worker', 13], ['worker', 14], ['worker', 15], ['dirtClod', 0]]);
  for (const record of records) assert.deepEqual(manifest[record.key][record.index], record.registration, record.id);
  for (const index of [13, 14, 15]) assert.deepEqual(manifest.worker[index], { width: 600, height: 650, anchorX: 300, anchorY: 620, scale: 1.22 });
  assert.deepEqual(manifest.dirtClod[0], { width: 78, height: 66, anchorX: 39, anchorY: 33, scale: 1.22 });
});

test('dirt flick runtime files retain the approved registration and recorded hashes', () => {
  for (const record of records) {
    const bytes = readFileSync(new URL(`../public/art/fight/${record.runtime.split('art/fight/')[1]}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    assert.deepEqual(manifest[record.key][record.index], record.registration, record.id);
  }
});

test('dirt flick source PNGs are hydrated approved drawings with the recorded hashes', () => {
  for (const record of records) {
    const source = new URL(`../../${record.source}`, import.meta.url);
    const bytes = readFileSync(source);
    assert.equal(bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is not hydrated`);
    assert.equal(sha256(source), record.source_sha256, record.source);
  }
});

test('previously integrated art is byte-identical to the locked originals', () => {
  for (const [file, expected] of Object.entries(lock)) {
    if (file.endsWith('manifest.json')) continue; // the manifest legitimately grows with the new entries
    assert.equal(sha256(new URL(`../../${file}`, import.meta.url)), expected, file);
  }
});

test('only the integrated dirt flick, overhead and shove reach the prepared drawings; every other move stays on the old set', () => {
  const fight = createFight('street', true, moves);
  fight.phase = 'fighting';
  for (const kind of ATTACK_IDS) {
    const worker = WORKER_ATTACK_IDS.includes(kind), fighter = worker ? fight.worker : fight.player;
    let time = 0;
    for (const cel of moves[kind].cels) {
      // The Officer shots (#521, #522) reference officer-set drawings, not the worker set.
      if (worker && kind !== 'dirtFlick' && kind !== 'overhead' && kind !== 'shove' && kind !== 'shot' && kind !== 'shotDown' && kind !== 'baton' && kind !== 'batonReturn') assert.ok(cel.pose <= 12, `${kind}: pose ${cel.pose} reaches the prepared drawings`);
      if (kind === 'dirtFlick') assert.ok(cel.pose === 0 || (cel.pose >= 13 && cel.pose <= 15), `dirtFlick: pose ${cel.pose}`);
      if (kind === 'overhead') assert.ok(cel.pose >= 16 && cel.pose <= 18, `overhead: pose ${cel.pose}`);
      if (kind === 'shove') assert.ok(cel.pose === 0 || (cel.pose >= 19 && cel.pose <= 20), `shove: pose ${cel.pose}`);
      fighter.action = { kind, time: time + cel.duration / 2, connected: false };
      assert.notEqual(spriteSelection(fighter, worker, false, moves).category, 'dirtClod', kind);
      time += cel.duration;
    }
    fighter.action = null;
  }
  for (const pose of Object.keys(combatData.geometry.worker)) assert.ok(Number(pose) <= 26, `geometry.worker.${pose}`);
  assert.equal(spriteSets.boxer.count, 28);
});
