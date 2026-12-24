import type { TestInfo } from '@playwright/test';

/**
 * Where the acceptance evidence of the gameplay verification suites goes (#415).
 * A normal run stores it in its own Playwright outputDir, so parallel projects
 * and reruns never overwrite the committed materials under assets/ or docs/.
 * Explicit manufacturing of checked-in evidence points the suite's environment
 * variable at that folder instead.
 */
export const VERIFICATION_DIR_VAR = 'WORKER_HIT_MEMORY_VERIFICATION_DIR';
export const STORY_VERIFICATION_DIR_VAR = 'MVP_STORY_VERIFICATION_DIR';

function verificationPath(info: TestInfo, name: string, dirVar: string, env: NodeJS.ProcessEnv): string {
  const dir = env[dirVar];
  if (!dir) return info.outputPath(name);
  return `${dir.replace(/\/+$/, '')}/${name}`;
}

/** The frame path for one run: the run's outputDir, or the folder given by VERIFICATION_DIR_VAR. */
export function verificationFramePath(info: TestInfo, name: string, env: NodeJS.ProcessEnv = process.env): string {
  return verificationPath(info, name, VERIFICATION_DIR_VAR, env);
}

/** The capture or trace path for one Story run: outputDir, or the folder given by STORY_VERIFICATION_DIR_VAR. */
export function storyEvidencePath(info: TestInfo, name: string, env: NodeJS.ProcessEnv = process.env): string {
  return verificationPath(info, name, STORY_VERIFICATION_DIR_VAR, env);
}
