/**
 * Stages the GitHub Pages release package from the built `dist/`.
 *
 * Copies `dist/` into `release/pages/` without the `public/previews/` evidence
 * archive — no shipped source, entry, CSS or bundle references it, so the
 * archive keeps living only in Git/LFS for local development. Browser gates
 * keep using the full `dist/` build. The script verifies the release contract
 * (entries, runtime art, fonts, bundles, resolvable internal links, no
 * archive) and writes a deterministic `release-manifest.json`.
 *
 * The input tree is read-only: `dist/`, `public/`, `assets/`, `.git/lfs` and
 * any LFS stores are never modified or deleted; the only written path is the
 * staging directory given by `--out`.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
export const sceneLabRoot = path.resolve(scriptDir, '../..');

/** Pages entry points; mirrors the `input` map in vite.config.ts. */
export const REQUIRED_ENTRIES = [
  'index.html',
  'game.html',
  'scenes.html',
  'fight.html',
  'practice.html',
  'replay.html',
  'animations.html',
  'camera-lab.html',
  'lighting-lab.html',
  'getup-lab.html',
] as const;

/** Evidence archive under `public/previews/`, excluded from the release. */
export const ARCHIVE_DIR = 'previews';
/** Harness-internal marker written into `dist/` by the browser test servers. */
const HARNESS_MARKER = 'harness-owner.txt';

export type ReleaseStats = { files: number; bytes: number };

export type ManifestFile = { path: string; bytes: number; sha256: string };

export type ReleaseManifest = {
  version: 1;
  revision: string;
  source: { dist: ReleaseStats; excludedArchive: ReleaseStats };
  package: ReleaseStats;
  files: ManifestFile[];
};

export type PackageReport = {
  distRoot: string;
  packageRoot: string;
  revision: string;
  distStats: ReleaseStats;
  archiveStats: ReleaseStats;
  packageStats: ReleaseStats;
  manifestPath: string;
};

export type StageOptions = {
  /** Built output to package; must exist and contain the entries. */
  distDir?: string;
  /** Staging directory to (re)create; the only path the packager writes. */
  outDir?: string;
  /** Revision recorded in the manifest; defaults to GITHUB_SHA or HEAD. */
  revision?: string;
};

export type BrokenLink = { from: string; ref: string; resolved: string };

function isExternalRef(ref: string): boolean {
  return ref === '' || ref.startsWith('#') || ref.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(ref);
}

/** Strips query and fragment; returns '' for pure-fragment/query refs. */
function linkTargetPath(ref: string): string {
  const withoutHash = ref.split('#', 1)[0] ?? '';
  const withoutQuery = withoutHash.split('?', 1)[0] ?? '';
  return withoutQuery;
}

function resolveRef(fromRelFile: string, ref: string): string {
  const target = linkTargetPath(ref);
  if (isExternalRef(target) || target === '') return '';
  const decoded = safeDecode(target);
  if (decoded === '') return '';
  if (decoded.startsWith('/')) return decoded.slice(1);
  const dir = path.posix.dirname(fromRelFile);
  return path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, decoded));
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function walkFiles(root: string, rel = ''): string[] {
  const entries = readdirSync(path.join(root, rel), { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const relPath = rel === '' ? entry.name : path.posix.join(rel, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(root, relPath));
    else if (entry.isFile()) files.push(relPath);
  }
  return files.sort();
}

function statsFor(root: string, files: string[]): ReleaseStats {
  let bytes = 0;
  for (const rel of files) bytes += statSync(path.join(root, rel)).size;
  return { files: files.length, bytes };
}

/** True for paths the release package must never carry. */
export function isExcludedFromRelease(relPath: string): boolean {
  const [top] = relPath.split('/');
  return top === ARCHIVE_DIR || relPath === HARNESS_MARKER;
}

/** Sizes of the evidence archive inside `dist/` (zeros when it is absent). */
export function archiveStats(distRoot: string): ReleaseStats {
  const archiveRoot = path.join(distRoot, ARCHIVE_DIR);
  if (!existsSync(archiveRoot)) return { files: 0, bytes: 0 };
  return statsFor(archiveRoot, walkFiles(archiveRoot));
}

/**
 * Internal references of staged HTML (href/src) and CSS (url()) must resolve
 * to files inside the package. External URLs, data: payloads and fragments
 * are ignored; runtime-built art paths are covered by the release smoke.
 */
export function findBrokenPackageLinks(packageRoot: string): BrokenLink[] {
  const files = walkFiles(packageRoot).filter(file => file.endsWith('.html') || file.endsWith('.css'));
  const broken: BrokenLink[] = [];
  for (const rel of files) {
    const text = readFileSync(path.join(packageRoot, rel), 'utf8');
    const refs: string[] = [];
    for (const match of text.matchAll(/(?<![-\w])(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      refs.push(match[1] ?? match[2] ?? '');
    }
    for (const match of text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*[^)"'\s]))\s*\)/gi)) {
      refs.push(match[1] ?? match[2] ?? match[3] ?? '');
    }
    for (const ref of refs) {
      const resolved = resolveRef(rel, ref);
      if (resolved === '') continue;
      if (!existsSync(path.join(packageRoot, resolved))) {
        broken.push({ from: rel, ref, resolved });
      }
    }
  }
  return broken;
}

/**
 * Release contract of the staged package: every entry, runtime art, fonts and
 * bundles are present, the evidence archive and harness markers are gone, no
 * staged file still references the archive and all internal links resolve.
 */
export function assertReleaseContract(packageRoot: string): void {
  const missing: string[] = [];
  for (const entry of REQUIRED_ENTRIES) {
    const file = path.join(packageRoot, entry);
    if (!existsSync(file) || statSync(file).size === 0) missing.push(entry);
  }
  if (missing.length > 0) throw new Error(`Release package is missing required entries: ${missing.join(', ')}`);

  const files = walkFiles(packageRoot);
  const has = (dir: string, extension: string): boolean =>
    files.some(file => file.startsWith(`${dir}/`) && file.endsWith(extension));
  const emptyRuntime: string[] = [];
  if (!has('assets', '.js')) emptyRuntime.push('assets/*.js');
  if (!has('assets', '.css')) emptyRuntime.push('assets/*.css');
  if (!has('art', '.webp')) emptyRuntime.push('art/*.webp');
  if (!has('art/fight', '')) emptyRuntime.push('art/fight/*');
  if (!has('fonts', '')) emptyRuntime.push('fonts/*');
  if (emptyRuntime.length > 0) throw new Error(`Release package is missing runtime resources: ${emptyRuntime.join(', ')}`);

  const archive = files.filter(file => isExcludedFromRelease(file));
  if (archive.length > 0) throw new Error(`Release package must not carry the archive or harness files: ${archive.join(', ')}`);
  if (existsSync(path.join(packageRoot, ARCHIVE_DIR))) {
    throw new Error(`Release package must not contain the ${ARCHIVE_DIR}/ archive directory`);
  }

  const referencing = files
    .filter(file => /\.(?:html|css|js)$/.test(file))
    .filter(file => readFileSync(path.join(packageRoot, file), 'utf8').includes(`${ARCHIVE_DIR}/`));
  if (referencing.length > 0) {
    throw new Error(`Staged files still reference the ${ARCHIVE_DIR}/ archive: ${referencing.join(', ')}`);
  }

  const broken = findBrokenPackageLinks(packageRoot);
  if (broken.length > 0) {
    const lines = broken.map(link => `  ${link.from} -> ${link.ref} (${link.resolved})`);
    throw new Error(`Release package has broken internal links:\n${lines.join('\n')}`);
  }
}

function resolveRevision(explicit?: string): string {
  if (explicit && explicit.trim() !== '') return explicit.trim();
  const fromEnv = process.env.GITHUB_SHA;
  if (fromEnv && fromEnv.trim() !== '') return fromEnv.trim();
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: sceneLabRoot, encoding: 'utf8' });
  if (head.status === 0) return head.stdout.trim();
  throw new Error(`Cannot resolve the packaged revision: git rev-parse failed: ${head.stderr}`);
}

function buildManifest(
  packageRoot: string,
  revision: string,
  distStats: ReleaseStats,
  excluded: ReleaseStats,
): ReleaseManifest {
  const files: ManifestFile[] = walkFiles(packageRoot).map(rel => {
    const bytes = statSync(path.join(packageRoot, rel)).size;
    const sha256 = createHash('sha256').update(readFileSync(path.join(packageRoot, rel))).digest('hex');
    return { path: rel, bytes, sha256 };
  });
  return {
    version: 1,
    revision,
    source: { dist: distStats, excludedArchive: excluded },
    package: statsFor(packageRoot, files.map(file => file.path)),
    files,
  };
}

/**
 * Stages `release/pages` from `dist/` without the evidence archive, verifies
 * the release contract and writes the manifest. Rerunning replaces the whole
 * staging directory, so the result only depends on `dist/` and `--revision`.
 */
export function stageReleasePackage(options: StageOptions = {}): PackageReport {
  const distRoot = path.resolve(options.distDir ?? path.join(sceneLabRoot, 'dist'));
  const packageRoot = path.resolve(options.outDir ?? path.join(sceneLabRoot, 'release', 'pages'));
  const revision = resolveRevision(options.revision);

  const index = path.join(distRoot, 'index.html');
  if (!existsSync(index)) throw new Error(`${distRoot} is not a built dist (missing index.html); run npm run build first`);

  const distFiles = walkFiles(distRoot);
  const distStats = statsFor(distRoot, distFiles);
  const excluded = {
    files: distFiles.filter(isExcludedFromRelease).length,
    bytes: archiveStats(distRoot).bytes,
  };

  rmSync(packageRoot, { recursive: true, force: true });
  mkdirSync(path.dirname(packageRoot), { recursive: true });
  cpSync(distRoot, packageRoot, {
    recursive: true,
    filter: source => !isExcludedFromRelease(path.relative(distRoot, source)),
  });

  assertReleaseContract(packageRoot);

  const manifest = buildManifest(packageRoot, revision, distStats, excluded);
  const manifestPath = path.join(packageRoot, 'release-manifest.json');
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  return {
    distRoot,
    packageRoot,
    revision,
    distStats,
    archiveStats: excluded,
    packageStats: statsFor(packageRoot, walkFiles(packageRoot)),
    manifestPath,
  };
}

function mib(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function main(argv: string[]): number {
  let distDir: string | undefined;
  let outDir: string | undefined;
  let revision: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--dist') distDir = argv[++i];
    else if (flag === '--out') outDir = argv[++i];
    else if (flag === '--revision') revision = argv[++i];
    else {
      console.error(`Unknown argument: ${flag}`);
      return 2;
    }
  }

  const report = stageReleasePackage({ distDir, outDir, revision });
  console.log(`dist:            ${mib(report.distStats.bytes)} in ${report.distStats.files} files`);
  console.log(`archive excluded: ${mib(report.archiveStats.bytes)} in ${report.archiveStats.files} files (${ARCHIVE_DIR}/)`);
  console.log(`release package:  ${mib(report.packageStats.bytes)} in ${report.packageStats.files} files`);
  console.log(`staged at ${report.packageRoot} for revision ${report.revision}`);
  console.log(`manifest: ${path.relative(process.cwd(), report.manifestPath)}`);
  return 0;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = main(process.argv.slice(2));
}
