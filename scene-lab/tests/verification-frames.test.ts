import assert from 'node:assert/strict';
import type { TestInfo } from '@playwright/test';
import { test } from 'node:test';
import {
  STORY_VERIFICATION_DIR_VAR,
  storyEvidencePath,
  verificationFramePath,
  VERIFICATION_DIR_VAR,
} from './verification-frames.ts';

const runInfo = {
  outputPath: (...segments: string[]) => `test-results/desktop-worker-hit-memory/${segments.join('/')}`,
} as unknown as TestInfo;

test('a normal run writes its frames into the own outputDir of that run', () => {
  assert.equal(
    verificationFramePath(runInfo, '02-light-pressure-blocked.png', {}),
    'test-results/desktop-worker-hit-memory/02-light-pressure-blocked.png',
  );
});

test('explicit frame manufacturing redirects to the given folder with a normalized slash', () => {
  assert.equal(
    verificationFramePath(runInfo, '02-light-pressure-blocked.png', { [VERIFICATION_DIR_VAR]: 'assets/prototypes/gameplay/worker-hit-memory/verification' }),
    'assets/prototypes/gameplay/worker-hit-memory/verification/02-light-pressure-blocked.png',
  );
  assert.equal(
    verificationFramePath(runInfo, '05-sweep-blocked-stance.png', { [VERIFICATION_DIR_VAR]: 'assets/prototypes/gameplay/worker-hit-memory/verification/' }),
    'assets/prototypes/gameplay/worker-hit-memory/verification/05-sweep-blocked-stance.png',
  );
});

test('a normal Story run writes captures and traces into its own outputDir', () => {
  assert.equal(
    storyEvidencePath(runInfo, 'story-warmup.json', {}),
    'test-results/desktop-worker-hit-memory/story-warmup.json',
  );
  assert.equal(
    storyEvidencePath(runInfo, 'warmup-worker-defense-1366x768-ru.jpg', {}),
    'test-results/desktop-worker-hit-memory/warmup-worker-defense-1366x768-ru.jpg',
  );
});

test('explicit Story evidence refresh redirects to the checked-in folder with a normalized slash', () => {
  assert.equal(
    storyEvidencePath(runInfo, 'story-street.json', { [STORY_VERIFICATION_DIR_VAR]: '../docs/verification/issue-1117' }),
    '../docs/verification/issue-1117/story-street.json',
  );
  assert.equal(
    storyEvidencePath(runInfo, 'street-bandit-defense-1366x768-ru.jpg', { [STORY_VERIFICATION_DIR_VAR]: '../docs/verification/issue-1117/' }),
    '../docs/verification/issue-1117/street-bandit-defense-1366x768-ru.jpg',
  );
});
