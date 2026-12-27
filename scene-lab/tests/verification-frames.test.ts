import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestInfo } from '@playwright/test';
import { evidenceDir } from './bandit-finale-helpers.ts';
import { storyEvidencePath, verificationDirectory, verificationFramePath } from './verification-frames.ts';

function runInfo(root: string, run: string): TestInfo {
  return { outputPath: (...segments: string[]) => join(root, run, ...segments) } as TestInfo;
}

test('capture directories and Story evidence are isolated by test and retry', t => {
  const root = mkdtempSync(join(tmpdir(), 'verification-frames-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const before = runInfo(root, 'desktop');
  const retry = runInfo(root, 'desktop-retry1');
  const firstTrace = storyEvidencePath(before, 'story-street.json');
  const retryTrace = storyEvidencePath(retry, 'story-street.json');
  writeFileSync(firstTrace, 'first');
  writeFileSync(retryTrace, 'retry');
  assert.equal(firstTrace, join(root, 'desktop/verification-evidence/mvp-story/story-street.json'));
  assert.equal(retryTrace, join(root, 'desktop-retry1/verification-evidence/mvp-story/story-street.json'));
  assert.equal(readFileSync(firstTrace, 'utf8'), 'first');
  assert.equal(readFileSync(retryTrace, 'utf8'), 'retry');
  assert.equal(verificationDirectory(before, 'issue-1178', 'after'), join(root, 'desktop/verification-evidence/issue-1178/after'));
});

test('worker screenshots are written under the uploaded evidence directory', t => {
  const root = mkdtempSync(join(tmpdir(), 'verification-worker-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const output = verificationFramePath(runInfo(root, 'worker'), 'frame.png');
  writeFileSync(output, 'frame');
  assert.equal(output, join(root, 'worker/verification-evidence/worker-hit-memory/frame.png'));
});

test('Last Dance ankle and Bandit finale captures and measurements stay under verification-evidence', t => {
  const root = mkdtempSync(join(tmpdir(), 'verification-evidence-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const info = runInfo(root, 'desktop');
  const ankleDir = verificationDirectory(info, 'issue-1197');
  assert.equal(ankleDir, join(root, 'desktop/verification-evidence/issue-1197'));
  assert.ok(existsSync(ankleDir));
  const banditDir = evidenceDir(info, 'warmup-banditGroundWave');
  assert.equal(banditDir, join(root, 'desktop/verification-evidence/issue-1131/warmup-banditGroundWave'));
  assert.ok(existsSync(banditDir));
  const frame = join(banditDir, 'warmup-banditGroundWave-cue-1366x768-ru.jpg');
  const measurements = join(banditDir, 'warmup-banditGroundWave.json');
  writeFileSync(join(ankleDir, 'after-p1-boxer-release-1366x768-ru.png'), 'png');
  writeFileSync(frame, 'frame');
  writeFileSync(measurements, '{"punishLanded":true}');
  assert.equal(readFileSync(frame, 'utf8'), 'frame');
  assert.equal(readFileSync(measurements, 'utf8'), '{"punishLanded":true}');
});
