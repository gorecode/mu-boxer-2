import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import legacyArt from '../public/art/fight/manifest.json' with { type: 'json' };
import { banditProportionsFile, fightArtManifest } from '../src/fight/bandit-proportions.ts';
import { calibrateFighterFrame } from '../src/fight/fighter-scale.ts';
import { moves } from '../src/fight/moves.ts';
import { reusedFrameSource, spriteSets, type SpriteCategory, type SpriteFrame } from '../src/fight/sprite-sets.ts';

interface ArtRecord {
  key: SpriteCategory;
  index: number;
  source: string;
  source_sha256: string;
  runtime: string;
  runtime_sha256: string;
  registration: SpriteFrame;
  export: { crop: readonly [number, number, number, number]; sampling: number };
}

const root = new URL('../../', import.meta.url);
const ledger = JSON.parse(readFileSync(new URL('handoff/fighters/bandit/proportions-v2/runtime-assets.json', root), 'utf8')) as ArtRecord[];
const sha = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

test('Bandit loads a complete registered atlas and reuses the same images for shared cels', () => {
  const manifest = fightArtManifest(legacyArt);
  const categories = Object.keys(spriteSets).filter((key): key is SpriteCategory => key.startsWith('bandit') && !key.endsWith('Fx'));
  assert.ok(categories.length > 1);
  assert.equal(ledger.length, categories.reduce((total, category) => total + spriteSets[category].count, 0));
  const bySlot = new Map(ledger.map(entry => [`${entry.key}:${entry.index}`, entry]));
  assert.equal(bySlot.size, ledger.length);
  for (const category of categories) {
    for (let index = 0; index < spriteSets[category].count; index++) {
      const entry = bySlot.get(`${category}:${index}`);
      assert.ok(entry, `${category} ${index} has a release drawing`);
      assert.deepEqual(manifest[category][index], entry.registration);
      const reused = reusedFrameSource(category, index);
      const source = reused ? bySlot.get(`${reused.category}:${reused.index}`) : entry;
      assert.ok(source);
      assert.equal(source.source_sha256, entry.source_sha256);
      assert.equal(banditProportionsFile(source.key, source.index), source.runtime.replace('scene-lab/public/art/fight/', ''));
    }
  }
  assert.equal(manifest.banditNearStraight[0], manifest.bandit[0]);
  assert.equal(manifest.banditGroundWave[3], manifest.bandit[6]);
  assert.deepEqual(manifest.boxer, legacyArt.boxer);
  assert.equal(banditProportionsFile('boxer', 0), undefined);
  assert.throws(() => fightArtManifest({ ...legacyArt, boxer: [] }), /boxer: frames/);
});

test('each versioned WebP is lossless and has a content-addressed source drawing', () => {
  const checked = new Set<string>();
  assert.ok(ledger.length > 0);
  for (const entry of ledger) {
    if (checked.has(entry.runtime)) continue;
    const source = readFileSync(new URL(entry.source, root));
    const rendered = readFileSync(new URL(entry.runtime, root));
    const pointer = source.length < 192
      ? /^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([a-f0-9]{64})\nsize [1-9][0-9]*\n$/.exec(source.toString('ascii'))
      : null;
    if (pointer) {
      assert.equal(pointer[1], entry.source_sha256);
    } else {
      assert.equal(source.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.equal(sha(source), entry.source_sha256);
    }
    assert.equal(rendered.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(rendered.subarray(8, 16).toString('ascii'), 'WEBPVP8L');
    assert.equal(sha(rendered), entry.runtime_sha256);
    const [left, top, right, bottom] = entry.export.crop;
    assert.equal(entry.registration.width, Math.round((right - left) * entry.export.sampling));
    assert.equal(entry.registration.height, Math.round((bottom - top) * entry.export.sampling));
    assert.ok(Math.max(entry.registration.width, entry.registration.height) <= 720);
    checked.add(entry.runtime);
  }
});

test('the revised strike contact points stay inside their approved hit regions', () => {
  const manifest = fightArtManifest(legacyArt);
  for (const [move, pointX, pointY, approvedBox] of [
    ['banditNearStraight', 850, 582, [39.6, 323.4, 142.56, 389.4]],
    ['banditFarStraight', 1110, 467, [79.2, 345.84, 223.08, 411.84]],
    ['banditShoePress', 1009, 750, [158.27, 208.69, 187.84, 238.13]],
    ['banditHeadlong', 1170, 492, [124.08, 308.88, 168.96, 349.8]],
  ] as const) {
    const active = moves[move].cels.find(cel => cel.phase === 'active');
    assert.ok(active);
    const frame = calibrateFighterFrame('bandit', manifest[move][active.pose]!);
    const contactDraw = ledger.find(entry => entry.key === move && entry.index === active.pose);
    assert.ok(contactDraw);
    const { crop, sampling } = contactDraw.export;
    const contactX = ((pointX - crop[0]) * sampling - frame.anchorX) * frame.scale;
    const contactY = (frame.anchorY - (pointY - crop[1]) * sampling) * frame.scale;
    assert.deepEqual(active.hit.map(hit => [hit.left, hit.bottom, hit.right, hit.top].map(value => +value.toFixed(2))), [approvedBox]);
    assert.ok(active.hit.some(hit => hit.left <= contactX && contactX <= hit.right && hit.bottom <= contactY && contactY <= hit.top), move);
  }
});
