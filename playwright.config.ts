import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  // The site follows the system colour scheme until a visitor chooses one (brand kit decision 0004).
  // The suite starts from a dark system preference; light-theme tests emulate or select light.
  use: { baseURL: 'http://localhost:4317', trace: 'retain-on-failure', colorScheme: 'dark' },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'npm run preview',
    url: 'http://localhost:4317',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
