import type { TestInfo } from '@playwright/test';

/**
 * Where the acceptance frames of the gameplay verification suites go (#415).
 * A normal run stores them in its own Playwright outputDir, so parallel projects
 * and reruns never overwrite the committed materials under assets/. Explicit
 * manufacturing of the committed verification frames points this environment
 * variable at that folder instead.
 */
export const VERIFICATION_DIR_VAR = 'WORKER_HIT_MEMORY_VERIFICATION_DIR';

/** The frame path for one run: the run's outputDir, or the folder given by VERIFICATION_DIR_VAR. */
export function verificationFramePath(info: TestInfo, name: string, env: NodeJS.ProcessEnv = process.env): string {
  const dir = env[VERIFICATION_DIR_VAR];
  if (!dir) return info.outputPath(name);
  return `${dir.replace(/\/+$/, '')}/${name}`;
}
