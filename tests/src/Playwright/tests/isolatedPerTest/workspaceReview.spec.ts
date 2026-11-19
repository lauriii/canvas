import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Page } from '@playwright/test';

// The review panel explains every refused review request with one of these
// notices. Each scenario names the HTTP status the server answers with and
// the notice the panel must show. The responses are real: the test drives
// the server into a refusing state through the API while the panel is open.
const SCENARIOS = {
  // A. The workspace changed review state since the panel loaded.
  staleTransition: {
    status: 409,
    notice:
      'The review state changed since you opened this panel. Showing the latest state.',
  },
  // B. The workspace left the approved state after the dialog opened.
  staleSchedule: {
    status: 409,
    notice:
      'The review state changed since you opened this panel. Showing the latest state.',
  },
  // C. The chosen time passed while the dialog was open: the client catches
  // it before any request, so there is no server status to assert.
  pastTime: {
    notice: 'Choose a time in the future.',
  },
  // D. A missing transition permission is covered by the functional test
  // only: revoking a permission mid-session is too unlikely to e2e.
  // E. The workspace was deleted while the panel was open.
  deletedWorkspace: {
    status: 404,
    notice: 'This workspace was deleted. Reloading...',
  },
} as const;

const REVIEW_API = '/canvas/api/v0/workspaces';

// A `datetime-local` value, `offsetMs` from the page's current time, in the
// page's timezone. The clock is mocked and the timezone is pinned by the
// test setup, so the string is formatted inside the page.
const localDateTime = (page: Page, offsetMs: number) =>
  page.evaluate((offset) => {
    const pad2 = (value: number) => String(value).padStart(2, '0');
    const date = new Date(Date.now() + offset);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }, offsetMs);

// Sends a workspace API request with the browser session, the same way the
// UI does. `page.request` shares the session cookie; the CSRF token is
// explicit.
const workspaceRequest = async (
  page: Page,
  method: 'POST' | 'DELETE',
  path: string,
  data?: object,
) => {
  const token = await (await page.request.get('/session/token')).text();
  return page.request.fetch(`${REVIEW_API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token },
    data,
  });
};

// Creates and activates the "campaign" workspace. Activation switches the
// session; the caller re-opens the editor so it is scoped to the workspace.
const activateCampaign = async (page: Page) => {
  const create = await workspaceRequest(page, 'POST', '', {
    label: 'Campaign',
  });
  expect(create.ok()).toBe(true);
  const activate = await workspaceRequest(
    page,
    'POST',
    '/campaign/activate',
    {},
  );
  expect(activate.ok()).toBe(true);
};

const openReviewPanel = async (page: Page) => {
  await page.getByRole('button', { name: /Review \d+ changes?/ }).click();
  const review = page.getByTestId('canvas-publish-reviews-content');
  await expect(review).toBeVisible();
  return review;
};

const openScheduleDialog = async (page: Page) => {
  const review = page.getByTestId('canvas-publish-reviews-content');
  await review.getByRole('button', { name: 'More publish options' }).click();
  await page.getByRole('menuitem', { name: 'Schedule publish' }).click();
  const dialog = page.getByRole('dialog', { name: 'Schedule publish' });
  await expect(dialog).toBeVisible();
  return dialog;
};

test.describe('Workspace review refusals', () => {
  // The editor role from the shared setup may publish workspaces but has no
  // review-transition permissions.
  test.use({ modules: ['canvas_workflows'] });

  test.beforeEach(async ({ drupal }) => {
    await drupal.loginAsAdmin();
    await drupal.addPermissions({
      role: 'editor',
      permissions: [
        'delete own workspace',
        'use canvas_workspace_review transition submit_for_review',
        'use canvas_workspace_review transition approve',
        'use canvas_workspace_review transition send_back',
      ],
    });
    await drupal.logout();
  });

  test('A refused review request is explained in the panel', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    // Control the page's clock from the start, so the schedule times below
    // stay exact no matter how long the setup takes.
    await page.clock.install();
    const livePage = await canvas.createCanvas({ title: 'Review refusals' });
    await canvas.publishAllChanges(['Review refusals']);

    // Activate the workspace, then re-open the page so the editor is scoped
    // to it, and stage an edit.
    await activateCampaign(page);
    await canvas.openCanvas(livePage);
    await expect(page.getByTestId('canvas-workspace-switcher')).toContainText(
      'Campaign',
    );
    await page
      .locator('[data-drupal-selector="edit-title-0-value"]')
      .fill('Review refusals (campaign)');
    await expect(
      page.getByRole('button', { name: 'Review 1 change' }),
    ).toBeVisible();

    // A. Stale transition (409): the workspace is approved elsewhere after
    // the panel loaded, so the panel's own approve is stale.
    const review = await openReviewPanel(page);
    await review.getByRole('button', { name: 'Send for review' }).click();
    await expect(review.getByRole('button', { name: 'Approve' })).toBeVisible();
    // The state changes elsewhere while the panel stays open.
    const approve = await workspaceRequest(page, 'POST', '/campaign/status', {
      transition: 'approve',
    });
    expect(approve.ok()).toBe(true);
    const staleResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith('/campaign/status'),
    );
    await review.getByRole('button', { name: 'Approve' }).click();
    expect((await staleResponse).status()).toBe(
      SCENARIOS.staleTransition.status,
    );
    await expect(
      review.getByText(SCENARIOS.staleTransition.notice),
    ).toBeVisible();
    // A neutral notice is not an alert, and the editor is not replaced by an
    // error screen.
    await expect(page.getByRole('alert')).toBeHidden();
    await expect(page.getByTestId('canvas-side-menu')).toBeVisible();

    // C. Past time: the filled time passes while the dialog is open, so the
    // client refuses it before any request: the notice shows and the Schedule
    // button is disabled. (The server-side 400 is covered by the functional
    // test; the UI cannot send a past time.)
    const pastDialog = await openScheduleDialog(page);
    await pastDialog
      .getByTestId('canvas-schedule-publish-input')
      .fill(await localDateTime(page, 120_000));
    await expect(
      pastDialog.getByRole('button', { name: 'Schedule' }),
    ).toBeEnabled();
    // Jump past the filled time, then confirm: the confirm handler re-checks
    // the time against the (mocked) now and refuses it.
    await page.clock.runFor(180_000);
    await pastDialog.getByRole('button', { name: 'Schedule' }).click();
    await expect(pastDialog.getByText(SCENARIOS.pastTime.notice)).toBeVisible();
    await expect(pastDialog).toBeVisible();
    await pastDialog.getByRole('button', { name: 'Cancel' }).click();

    // B. Stale schedule (409): the workspace is sent back to draft elsewhere
    // after the dialog opened, so scheduling it is refused. The time is read
    // from the mocked clock, which has moved three minutes on.
    const staleDialog = await openScheduleDialog(page);
    await staleDialog
      .getByTestId('canvas-schedule-publish-input')
      .fill(await localDateTime(page, 3_600_000));
    const sendBack = await workspaceRequest(page, 'POST', '/campaign/status', {
      transition: 'send_back',
    });
    expect(sendBack.ok()).toBe(true);
    const refusedSchedule = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith('/campaign/schedule'),
    );
    await staleDialog.getByRole('button', { name: 'Schedule' }).click();
    expect((await refusedSchedule).status()).toBe(
      SCENARIOS.staleSchedule.status,
    );
    // The dialog stays open and explains the refusal.
    await expect(staleDialog).toBeVisible();
    await expect(
      staleDialog.getByText(SCENARIOS.staleSchedule.notice),
    ).toBeVisible();
    await staleDialog.getByRole('button', { name: 'Cancel' }).click();

    // E. Deleted workspace (404): the notice shows, then the page reloads.
    // The reload fires the moment the response lands, so the notice itself
    // cannot be asserted reliably. Assert the refusal and the reload.
    const remove = await workspaceRequest(page, 'DELETE', '/campaign');
    expect(remove.status()).toBe(204);
    const deletedStatus = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith('/campaign/status'),
    );
    await Promise.all([
      page.waitForEvent('load'),
      review.getByRole('button', { name: 'Send for review' }).click(),
    ]);
    expect((await deletedStatus).status()).toBe(
      SCENARIOS.deletedWorkspace.status,
    );
    await canvas.waitForEditorUi();
    // The session fell back to Main and the panel is closed.
    await expect(page.getByTestId('canvas-workspace-switcher')).toContainText(
      'Canvas drafts',
    );
    await expect(
      page.getByTestId('canvas-publish-reviews-content'),
    ).toBeHidden();
  });
});
