import { mkdirSync } from 'node:fs';
import type { TestInfo } from '@playwright/test';

export function verificationDirectory(info: TestInfo, ...segments: string[]): string {
  const dir = info.outputPath('verification-evidence', ...segments);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function verificationFramePath(info: TestInfo, name: string): string {
  verificationDirectory(info, 'worker-hit-memory');
  return info.outputPath('verification-evidence', 'worker-hit-memory', name);
}

export function storyEvidencePath(info: TestInfo, name: string): string {
  verificationDirectory(info, 'mvp-story');
  return info.outputPath('verification-evidence', 'mvp-story', name);
}
