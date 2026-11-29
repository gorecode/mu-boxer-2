import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// Параллельные агенты на одной машине разводят свои порты: PREVIEW_PORT и DEV_PORT.
const previewPort = Number(process.env.PREVIEW_PORT ?? 4197);
const devPort = Number(process.env.DEV_PORT ?? 4198);

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 4 : undefined,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${previewPort}/mu-boxer/`,
    launchOptions: {
      executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
      args: ['--no-sandbox'],
    },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 800 } } },
  ],
  webServer: [{
    command: `npm run preview -- --port ${previewPort} --strictPort --base=/mu-boxer/`,
    url: `http://127.0.0.1:${previewPort}/mu-boxer/`,
    reuseExistingServer: !process.env.CI,
  }, {
    command: `npm run dev -- --port ${devPort} --strictPort --base=/mu-boxer/`,
    url: `http://127.0.0.1:${devPort}/mu-boxer/`,
    reuseExistingServer: !process.env.CI,
  }],
});
