import {
  Drupal,
  isolatedPerTest as isolatedPerTestBase,
  parallelWorker as parallelWorkerBase,
} from '@drupal/playwright';

import { Ai } from '../objects/Ai.js';
import { Canvas } from '../objects/Canvas.js';
import { setupSite } from '../setup.js';

import type { DrupalSite } from '@drupal/playwright';
import type { Browser, BrowserContext, Page } from '@playwright/test';

export type SessionOptions = {
  username: string;
  roles: string[];
  // A role to create first, for a user whose permissions no existing role has.
  newRole?: { name: string; permissions: string[] };
};

export type Session = { page: Page; drupal: Drupal; canvas: Canvas };

export type CreateSession = (options: SessionOptions) => Promise<Session>;

export const isolatedPerTest = isolatedPerTestBase.extend<{
  canvas: Canvas;
  ai: Ai;
  createSession: CreateSession;
  beforeEach: void;
  modules: string[];
  enableTestExtensions: boolean;
}>({
  modules: [[], { option: true }],
  enableTestExtensions: [false, { option: true }],
  beforeEach: [
    async ({ drupal, modules, enableTestExtensions }, use) => {
      await setupSite({ drupal, modules, enableTestExtensions });
      await use();
    },
    { auto: true },
  ],
  canvas: [
    async ({ drupal }, use) => {
      const canvas = new Canvas({ drupal });
      await use(canvas);
    },
    { auto: true },
  ],
  ai: [
    async ({ page }, use) => {
      const ai = new Ai({ page });
      await use(ai);
    },
    { auto: true },
  ],
  // Logs another user in, in a browser context of their own, so that two
  // sessions stay logged in side by side. The password is the username.
  createSession: async ({ browser, drupal, baseURL }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async ({ username, roles, newRole }) => {
      const context = await browser.newContext({
        baseURL,
        ignoreHTTPSErrors: true,
      });
      contexts.push(context);
      const page = await context.newPage();
      const sessionDrupal = new Drupal({ page, drupalSite: drupal.drupalSite });
      await sessionDrupal.setTestCookie();
      await sessionDrupal.loginAsAdmin();
      if (newRole) {
        await sessionDrupal.createRole({ name: newRole.name });
        await sessionDrupal.addPermissions({
          role: newRole.name,
          permissions: newRole.permissions,
        });
      }
      await sessionDrupal.createUser({
        email: `${username}@example.com`,
        username,
        password: username,
        roles,
      });
      await sessionDrupal.logout();
      await sessionDrupal.login({ username, password: username });
      return {
        page,
        drupal: sessionDrupal,
        canvas: new Canvas({ drupal: sessionDrupal }),
      };
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

export const parallelWorker = parallelWorkerBase.extend<
  { canvas: Canvas; ai: Ai },
  { browser: Browser; drupalSite: DrupalSite; beforeAll: void }
>({
  beforeAll: [
    async ({ browser, drupalSite }, use, testInfo) => {
      const baseURL = testInfo.project?.use?.baseURL || '';
      const context = await browser.newContext({
        baseURL,
      });
      const page = await context.newPage();
      const drupal = new Drupal({ page, drupalSite });
      await setupSite({ drupal });
      await page.close();
      await context.close();
      await use();
    },
    { scope: 'worker', auto: true },
  ],
  canvas: [
    async ({ drupal }, use) => {
      const canvas = new Canvas({ drupal });
      await use(canvas);
    },
    { auto: true },
  ],
  ai: [
    async ({ page }, use) => {
      const ai = new Ai({ page });
      await use(ai);
    },
    { auto: true },
  ],
});
