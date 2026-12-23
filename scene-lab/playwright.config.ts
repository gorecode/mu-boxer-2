import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import { resolveBrowserHarness } from './browser-harness.ts';

// Ports, origins and the `/mu-boxer/` base all come from browser-harness.ts.
// The servers are started by tests/global-setup.ts, never inherited silently.
const harness = resolveBrowserHarness(process.env);

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  globalSetup: './tests/global-setup.ts',
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: harness.baseURL,
    launchOptions: {
      executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
      args: ['--no-sandbox'],
    },
    trace: process.env.GITHUB_ACTIONS === 'true' ? 'on-first-retry' : 'off',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 800 } } },
  ],
});
