import { defineConfig, devices } from '@playwright/test';

import 'dotenv-defaults/config';

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './tests/src/Playwright',
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 3 : 0,
  /* Maximum failures */
  maxFailures: 999,
  //maxFailures: process.env.CI ? 1 : 999,
  /* https://playwright.dev/docs/test-timeouts */
  timeout: 120_000,
  expect: { timeout: 10_000 },
  /* Parallel test workers, leave undefined for automatic. On CI, each `playwright` job requests 4 CPUs (KUBERNETES_CPU_REQUEST in .gitlab-ci.yml), two per worker. */
  workers: process.env.CI ? 2 : '50%',
  /* Tags every test with the environment, for example `@drupal-12` on CI, so the merged report of several Drupal core versions can tell their results apart. See https://playwright.dev/docs/test-sharding#merging-reports-from-multiple-environments */
  tag: process.env.PLAYWRIGHT_TAG || undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: process.env.CI
    ? [['blob'], ['list']]
    : [
        ['list'],
        ['junit', { outputFile: 'test-results/playwright.xml' }],
        ['html', { host: '0.0.0.0', open: 'never' }],
      ],
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: process.env.DRUPAL_TEST_BASE_URL,
    /* https://playwright.dev/docs/api/class-testoptions#test-options-ignore-https-errors */
    ignoreHTTPSErrors: true,
    /* Limits actions and waits such as page.waitForResponse(), which have no limit by default, so a step that never completes fails before the test timeout. Site setup uses a longer timeout, see tests/src/Playwright/setup.ts. See https://playwright.dev/docs/test-timeouts */
    actionTimeout: 20_000,
    navigationTimeout: 20_000,
    /* For https://playwright.dev/docs/locators#locate-by-test-id */
    testIdAttribute: 'data-testid',
    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: process.env.CI ? 'retain-on-failure' : 'on-first-retry',
    /* Take screenshot automatically on test failure */
    screenshot: {
      mode: 'only-on-failure',
      fullPage: true,
    },
    video: 'retain-on-failure',
    timezoneId: 'Australia/Sydney',
    locale: 'en-US-u-hc-h23',
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        deviceScaleFactor: 1,
        /* Making the browser window/viewport much bigger avoids weird issues like the UI covering up part of the editor frame etc. */
        viewport: { width: 1920, height: 1080 },
      },
    },

    //{
    //  name: 'firefox',
    //  use: {
    //    ...devices['Desktop Firefox'],
    //    deviceScaleFactor: 1,
    //    viewport: { width: 1920, height: 1080 },
    //  },
    //},

    //{
    //  name: 'webkit',
    //  use: {
    //    ...devices['Desktop Safari'],
    //    // Explicitly set the device pixel ratio as webkit is 2 by default, and
    //    // chromium and firefox are 1.
    //    deviceScaleFactor: 1,
    //    viewport: { width: 1920, height: 1080 },
    //  },
    //},
  ],
});
