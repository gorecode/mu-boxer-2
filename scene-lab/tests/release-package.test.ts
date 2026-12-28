// Release packaging contract: the Pages package carries every entry, runtime
// art, fonts and bundles, never the `public/previews/` evidence archive, and
// staging never touches the input tree. The fixture below is a miniature dist,
// so the tests stay cheap and independent of a real build.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import {
  ARCHIVE_DIR,
  REQUIRED_ENTRIES,
  assertReleaseContract,
  findBrokenPackageLinks,
  isExcludedFromRelease,
  stageReleasePackage,
  type ReleaseManifest,
} from '../scripts/release/package-pages.ts';

const WEBP_BYTES = Buffer.from('RIFF0000WEBPVP8 ', 'ascii');

function makeDist(root: string): void {
  const file = (rel: string, content: Buffer | string): void => {
    const target = path.join(root, rel);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  const page = (title: string): Buffer =>
    Buffer.from(
      `<!doctype html><html><head><link rel="stylesheet" href="./assets/style.css">` +
        `<script type="module" src="./assets/main.js"></script></head>` +
        `<body><h1>${title}</h1><img src="./art/a.webp" alt=""><img src="./art/fight/f.webp" alt=""></body></html>`,
      'utf8',
    );
  file('index.html', page('menu'));
  file('game.html', page('game'));
  file('fight.html', page('fight'));
  file('practice.html', page('practice'));
  file('replay.html', page('replay'));
  file('scenes.html', page('scenes'));
  file('animations.html', page('animations'));
  file('camera-lab.html', page('camera-lab'));
  file('lighting-lab.html', page('lighting-lab'));
  file('getup-lab.html', page('getup-lab'));
  file('assets/main.js', 'console.log("runtime");\n');
  file('assets/style.css', 'body { background: url(../art/a.webp); }\n');
  file('art/a.webp', WEBP_BYTES);
  file('art/fight/f.webp', WEBP_BYTES);
  file('fonts/demo.woff2', Buffer.alloc(64, 7));
  file(`${ARCHIVE_DIR}/rejected.gif`, Buffer.alloc(256, 1));
  file(`${ARCHIVE_DIR}/sheets/contact.gif`, Buffer.alloc(128, 2));
}

function snapshotTree(root: string): Map<string, { bytes: number; sha256: string }> {
  const snapshot = new Map<string, { bytes: number; sha256: string }>();
  const walk = (rel: string): void => {
    const absolute = path.join(root, rel);
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      const child = rel === '' ? entry.name : path.join(rel, entry.name);
      if (entry.isDirectory()) {
        walk(child);
      } else {
        const file = path.join(root, child);
        const bytes = readFileSync(file);
        snapshot.set(child, {
          bytes: statSync(file).size,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        });
      }
    }
  };
  walk('');
  return snapshot;
}

function tempFixture(): { dist: string; cleanup: () => void } {
  const dist = mkdtempSync(path.join(tmpdir(), 'release-package-dist-'));
  makeDist(dist);
  return { dist, cleanup: () => rmSync(dist, { recursive: true, force: true }) };
}

function stagedDir(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), `${prefix}-`));
}

function readManifest(packageRoot: string): ReleaseManifest {
  return JSON.parse(readFileSync(path.join(packageRoot, 'release-manifest.json'), 'utf8')) as ReleaseManifest;
}

test('every required entry, runtime resource and third-party notice is staged', async () => {
  const { dist, cleanup } = tempFixture();
  const out = stagedDir('release-package-out');
  try {
    const report = await stageReleasePackage({ distDir: dist, outDir: out, revision: 'rev-test-1' });
    for (const entry of REQUIRED_ENTRIES) {
      assert.ok(existsSync(path.join(out, entry)), `entry ${entry} is staged`);
    }
    for (const required of ['assets/main.js', 'assets/style.css', 'art/a.webp', 'art/fight/f.webp', 'fonts/demo.woff2']) {
      assert.ok(existsSync(path.join(out, required)), `runtime resource ${required} is staged`);
    }
    assert.equal(report.revision, 'rev-test-1');
    const manifest = readManifest(out);
    assert.equal(manifest.version, 1);
    assert.equal(manifest.revision, 'rev-test-1');
    assert.deepEqual(
      manifest.files.map(file => file.path),
      [...manifest.files.map(file => file.path)].sort(),
      'manifest file list is sorted',
    );
    const webp = manifest.files.find(file => file.path === 'art/a.webp');
    assert.ok(webp);
    assert.equal(webp.sha256, createHash('sha256').update(WEBP_BYTES).digest('hex'));
    const listedBytes = manifest.files.reduce((total, file) => total + file.bytes, 0);
    assert.equal(manifest.package.bytes, listedBytes, 'package bytes list the staged payload');
    const notices = manifest.files.find(file => file.path === 'third-party-notices.txt');
    assert.ok(notices && notices.bytes > 0);
    const text = readFileSync(path.join(out, notices.path), 'utf8');
    assert.match(text, /react@[^\n]+MIT/);
    assert.match(text, /Copyright \(c\) Meta Platforms/);
    assert.match(text, /https:\/\/gsap\.com\/standard-license/);
    assert.doesNotMatch(text, /sharp@/);
    assert.equal(manifest.source.excludedArchive.files, 2);
    assert.equal(manifest.source.excludedArchive.bytes, 256 + 128);
  } finally {
    cleanup();
    rmSync(out, { recursive: true, force: true });
  }
});

test('the evidence archive and harness markers never reach the package', async () => {
  const { dist, cleanup } = tempFixture();
  const out = stagedDir('release-package-out');
  writeFileSync(path.join(dist, 'harness-owner.txt'), 'owned\n');
  try {
    await stageReleasePackage({ distDir: dist, outDir: out, revision: 'rev-test-2' });
    assert.equal(existsSync(path.join(out, ARCHIVE_DIR)), false, 'archive directory is not staged');
    assert.equal(existsSync(path.join(out, 'harness-owner.txt')), false, 'harness marker is not staged');
    const manifest = readManifest(out);
    assert.equal(manifest.files.some(file => isExcludedFromRelease(file.path)), false);
  } finally {
    cleanup();
    rmSync(out, { recursive: true, force: true });
  }
});

test('packaging is repeatable and replaces stale output', async () => {
  const { dist, cleanup } = tempFixture();
  const first = stagedDir('release-package-out');
  const second = stagedDir('release-package-out');
  try {
    const a = await stageReleasePackage({ distDir: dist, outDir: first, revision: 'rev-fixed' });
    await stageReleasePackage({ distDir: dist, outDir: second, revision: 'old-revision' });
    writeFileSync(path.join(second, 'stale-file.txt'), 'from an earlier run\n');
    const b = await stageReleasePackage({ distDir: dist, outDir: second, revision: 'rev-fixed' });
    assert.deepEqual(readManifest(first), readManifest(second), 'manifest is byte-identical across runs');
    assert.deepEqual(a.packageStats, b.packageStats, 'package stats are identical across runs');
    assert.deepEqual(
      snapshotTree(first),
      snapshotTree(second),
      'every packaged file is byte-identical across runs',
    );
    assert.equal(existsSync(path.join(second, 'stale-file.txt')), false, 'stale output is replaced');
  } finally {
    cleanup();
    rmSync(first, { recursive: true, force: true });
    rmSync(second, { recursive: true, force: true });
  }
});

test('staging reads the input tree without changing it', async () => {
  const { dist, cleanup } = tempFixture();
  const out = stagedDir('release-package-out');
  const before = snapshotTree(dist);
  try {
    await stageReleasePackage({ distDir: dist, outDir: out, revision: 'rev-test-3' });
    assert.deepEqual(snapshotTree(dist), before, 'dist snapshot is unchanged byte for byte');
    assert.equal(existsSync(path.join(out, ARCHIVE_DIR)), false, 'archive is not staged from the fixture');
  } finally {
    cleanup();
    rmSync(out, { recursive: true, force: true });
  }
});

test('the contract guard rejects an archive or archive references in a package', async () => {
  const { dist, cleanup } = tempFixture();
  const out = stagedDir('release-package-out');
  try {
    await stageReleasePackage({ distDir: dist, outDir: out, revision: 'rev-test-4' });
    const archived = path.join(out, ARCHIVE_DIR, 'keep.gif');
    mkdirSync(path.dirname(archived), { recursive: true });
    writeFileSync(archived, Buffer.alloc(16, 3));
    assert.throws(() => assertReleaseContract(out), /must not carry the archive/i);

    rmSync(path.join(out, ARCHIVE_DIR), { recursive: true, force: true });
    writeFileSync(path.join(out, 'index.html'), '<img src="./previews/keep.gif" alt="">');
    assert.throws(() => assertReleaseContract(out), /reference the previews\/ archive/i);
  } finally {
    cleanup();
    rmSync(out, { recursive: true, force: true });
  }
});

test('internal links must resolve inside the package', async () => {
  const { dist, cleanup } = tempFixture();
  const out = stagedDir('release-package-out');
  try {
    await stageReleasePackage({ distDir: dist, outDir: out, revision: 'rev-test-5' });
    assert.deepEqual(findBrokenPackageLinks(out), [], 'fixture links all resolve');

    writeFileSync(
      path.join(out, 'game.html'),
      '<a href="./missing.html">x</a><img src="previews/gone.gif" alt=""><a href="#top">y</a>' +
        '<img src="https://example.com/remote.webp" alt=""><img src="data:image/gif;base64,AAAA" alt="">',
    );
    writeFileSync(path.join(out, 'assets', 'extra.css'), 'a { background: url(missing.png); }');
    const broken = findBrokenPackageLinks(out);
    assert.deepEqual(
      broken.map(link => [link.from, link.resolved]),
      [
        [path.join('assets', 'extra.css'), path.join('assets', 'missing.png')],
        ['game.html', 'missing.html'],
        ['game.html', 'previews/gone.gif'],
      ],
      'broken links are reported with their source, ignored refs stay out',
    );
  } finally {
    cleanup();
    rmSync(out, { recursive: true, force: true });
  }
});

test('staging fails fast on a directory that is not a built dist', async () => {
  const empty = mkdtempSync(path.join(tmpdir(), 'release-package-empty-'));
  const out = stagedDir('release-package-out');
  try {
    await assert.rejects(stageReleasePackage({ distDir: empty, outDir: out, revision: 'rev-x' }), /not a built dist/i);
  } finally {
    rmSync(empty, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test('large fighting textures use fewer bytes with the same dimensions and alpha', async () => {
  const { dist, cleanup } = tempFixture();
  const out = stagedDir('release-package-out');
  try {
    const file = 'art/fight/large.webp';
    const width = 800, height = 800, channels = 4;
    const pixels = Buffer.alloc(width * height * channels);
    for (let offset = 0, sample = 4127; offset < pixels.length; offset += channels) {
      sample = (Math.imul(sample, 1664525) + 1013904223) >>> 0;
      pixels[offset] = 100 + ((sample >>> 24) % 70);
      pixels[offset + 1] = 70 + ((sample >>> 16) % 50);
      pixels[offset + 2] = 50 + ((sample >>> 8) % 50);
      pixels[offset + 3] = 160 + ((offset / channels) % 80);
    }
    const original = await sharp(pixels, { raw: { width, height, channels } }).webp({ lossless: true }).toBuffer();
    assert.ok(original.length >= 256 * 1024, 'fixture reaches the size threshold');
    writeFileSync(path.join(dist, file), original);
    await stageReleasePackage({ distDir: dist, outDir: out, revision: 'optimized' });
    const result = readFileSync(path.join(out, file));
    const metadata = await sharp(result).metadata();
    assert.equal(metadata.width, width);
    assert.equal(metadata.height, height);
    assert.ok(result.length < original.length * 0.875);
    const alpha = (bytes: Buffer) => sharp(bytes).extractChannel('alpha').raw().toBuffer();
    assert.deepEqual(await alpha(result), await alpha(original));
    assert.deepEqual(readFileSync(path.join(dist, file)), original);
    const entry = readManifest(out).files.find(item => item.path === file);
    assert.equal(entry?.sha256, createHash('sha256').update(result).digest('hex'));
  } finally {
    cleanup();
    rmSync(out, { recursive: true, force: true });
  }
});

test('staging rejects source overlap and preserves unrelated files and the previous package on failure', async () => {
  const { dist, cleanup } = tempFixture();
  const out = stagedDir('release-package-out');
  try {
    const guard = path.join(out, 'existing.txt');
    writeFileSync(guard, 'outside the package\n');
    await assert.rejects(stageReleasePackage({ distDir: dist, outDir: dist, revision: 'overlap' }), /separate from source/i);
    await assert.rejects(stageReleasePackage({ distDir: dist, outDir: out, revision: 'unowned' }), /outside this packager/i);
    assert.equal(readFileSync(guard, 'utf8'), 'outside the package\n');
    rmSync(guard);
    await stageReleasePackage({ distDir: dist, outDir: out, revision: 'valid' });
    writeFileSync(path.join(dist, 'game.html'), '<img src="absent.webp">');
    await assert.rejects(stageReleasePackage({ distDir: dist, outDir: out, revision: 'bad' }), /broken internal links/i);
    assert.equal(readManifest(out).revision, 'valid');
  } finally {
    cleanup();
    rmSync(out, { recursive: true, force: true });
  }
});
