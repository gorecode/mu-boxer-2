import assert from 'node:assert/strict';
import type { TestInfo } from '@playwright/test';
import { test } from 'node:test';
import { verificationFramePath, VERIFICATION_DIR_VAR } from './verification-frames.ts';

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
