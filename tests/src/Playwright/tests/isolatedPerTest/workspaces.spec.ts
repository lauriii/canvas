import { execDrush } from '@drupal-canvas/test-utils';
import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Page } from '@playwright/test';

type WorkspacesResponse = {
  data: {
    id: string;
    label: string;
    isActive: boolean;
    pendingChangesCount: number;
  }[];
  activeWorkspaceId: string | null;
};

const titleInput = (page: Page) =>
  page.locator('[data-drupal-selector="edit-title-0-value"]');

const listWorkspaces = async (page: Page): Promise<WorkspacesResponse> => {
  const response = await page.request.get('/canvas/api/v0/workspaces');
  expect(response.ok()).toBe(true);
  return response.json();
};

// Sorted, as the API does not promise an order.
const workspaceIds = (workspaces: WorkspacesResponse) =>
  workspaces.data.map((workspace) => workspace.id).sort();

const deleteWorkspace = async (page: Page, label: string) => {
  await page.getByTestId('canvas-workspace-switcher').click();
  await page.getByRole('button', { name: `More options for ${label}` }).click();
  await page.getByRole('menuitem', { name: 'Delete workspace' }).click();
};

// Creating a workspace also activates it, which reloads the editor.
const addWorkspace = async (page: Page, label: string) => {
  await page.getByTestId('canvas-workspace-switcher').click();
  await page.getByTestId('canvas-workspace-add-button').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('canvas-workspace-label-input').fill(label);
  await Promise.all([
    page.waitForEvent('load'),
    dialog.getByRole('button', { name: 'Add workspace' }).click(),
  ]);
};

test.describe('Workspaces', () => {
  test('A named workspace stages, publishes and is removed', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    const switcher = page.getByTestId('canvas-workspace-switcher');

    // A page that exists in Live.
    const livePage = await canvas.createCanvas({ title: 'Lifecycle page' });
    await expect(switcher).toContainText('Main Canvas workspace');
    await canvas.publishAllChanges(['Lifecycle page']);

    await addWorkspace(page, 'Campaign');
    await canvas.waitForEditorUi();
    await expect(page).toHaveURL(
      new RegExp(`/canvas/editor/canvas_page/${livePage.entity_id}$`),
    );
    await expect(switcher).toContainText('Campaign');
    let workspaces = await listWorkspaces(page);
    expect(workspaces.activeWorkspaceId).toBe('campaign');
    expect(workspaceIds(workspaces)).toEqual(['campaign', 'canvas_default']);

    // An edit inside the workspace is pending there, not in Main.
    await titleInput(page).fill('Campaign title');
    await expect(page.getByTestId('canvas-navigation-button')).toContainText(
      'Campaign title',
    );
    await expect(
      page.getByRole('button', { name: 'Review 1 change' }),
    ).toBeVisible();
    await expect
      .poll(async () => {
        workspaces = await listWorkspaces(page);
        return Object.fromEntries(
          workspaces.data.map((workspace) => [
            workspace.id,
            workspace.pendingChangesCount,
          ]),
        );
      })
      .toEqual({ canvas_default: 0, campaign: 1 });

    // Publishing a named workspace deletes it, so the editor reloads on Main.
    await page.getByRole('button', { name: 'Review 1 change' }).click();
    const review = page.getByTestId('canvas-publish-reviews-content');
    await expect(
      review.getByText('Campaign title', { exact: true }),
    ).toBeVisible();
    await Promise.all([
      page.waitForEvent('load'),
      review.getByRole('button', { name: 'Publish now' }).click(),
    ]);
    await canvas.waitForEditorUi();
    await expect(switcher).toContainText('Main Canvas workspace');
    await expect(
      page.getByRole('button', { name: 'No changes' }),
    ).toBeVisible();
    await expect(page.getByTestId('canvas-navigation-button')).toContainText(
      'Campaign title',
    );
    workspaces = await listWorkspaces(page);
    expect(workspaceIds(workspaces)).toEqual(['canvas_default']);
    expect(workspaces.activeWorkspaceId).toBe('canvas_default');
  });

  test('A publish is refused after another tab switched the workspace', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });

    // This tab stages a new page in Main.
    await canvas.createCanvas({ title: 'Cross-tab page' });
    await expect(page.getByTestId('canvas-workspace-switcher')).toContainText(
      'Main Canvas workspace',
    );
    // The review panel is open with the reviewed list before the session
    // changes under this tab.
    await page.getByRole('button', { name: 'Review 1 change' }).click();
    const review = page.getByTestId('canvas-publish-reviews-content');
    await expect(
      review.getByText('Cross-tab page', { exact: true }),
    ).toBeVisible();

    // A second tab of the same session creates a workspace, which activates
    // it for the session. This tab still shows Main.
    const otherTab = await page.context().newPage();
    await otherTab.goto(page.url());
    await expect(
      otherTab.getByTestId('canvas-workspace-switcher'),
    ).toContainText('Main Canvas workspace');
    await addWorkspace(otherTab, 'Campaign');
    await expect(
      otherTab.getByTestId('canvas-workspace-switcher'),
    ).toContainText('Campaign');
    expect((await listWorkspaces(page)).activeWorkspaceId).toBe('campaign');

    // Publishing from this tab names Main, which the session no longer has
    // active: the server refuses and nothing is published.
    const publishResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith(
          '/canvas/api/v0/auto-saves/publish',
        ),
    );
    await review.getByRole('button', { name: 'Publish now' }).click();
    const response = await publishResponse;
    expect(response.status()).toBe(409);
    expect((await response.json()).errors[0]).toMatchObject({
      code: 10,
      source: { pointer: 'workspace' },
    });
    await expect(
      review.getByText(
        'The "canvas_default" workspace is no longer the active one; this session is now on "campaign".',
      ),
    ).toBeVisible();
    await expect(review.getByText('All changes published!')).toBeHidden();

    // The draft is still pending in Main.
    const workspaces = await listWorkspaces(page);
    expect(
      workspaces.data.find((workspace) => workspace.id === 'canvas_default')
        ?.pendingChangesCount,
    ).toBe(1);

    await otherTab.close();
  });

  test('An edit is refused after another tab switched the workspace', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.createCanvas({ title: 'Stale edit page' });

    // A second tab of the same session creates a workspace, which activates
    // it for the session. This tab still shows Main.
    const otherTab = await page.context().newPage();
    await otherTab.goto(page.url());
    await addWorkspace(otherTab, 'Campaign');
    expect((await listWorkspaces(page)).activeWorkspaceId).toBe('campaign');

    // An ordinary edit from this tab names Main, so the server refuses it
    // instead of staging it into Campaign.
    const editResponse = page.waitForResponse((response) => {
      const { pathname } = new URL(response.url());
      return (
        response.request().method() !== 'GET' &&
        pathname.includes('/canvas/api/v0/')
      );
    });
    await titleInput(page).fill('Edited from the other tab');
    const response = await editResponse;
    expect(response.status()).toBe(409);

    await otherTab.close();
  });

  test("Another workspace's pending change is surfaced as a lock", async ({
    page,
    drupal,
    canvas,
    createSession,
  }) => {
    // A colleague in a second session, so both editors stay logged in.
    const { page: colleaguePage, canvas: colleagueCanvas } =
      await createSession({
        username: 'colleague',
        roles: ['editor'],
      });

    // The editor publishes a page, then stages an edit to it in a named
    // workspace.
    await drupal.login({ username: 'editor', password: 'editor' });
    const livePage = await canvas.createCanvas({ title: 'Locked page' });
    await canvas.publishAllChanges(['Locked page']);
    await addWorkspace(page, 'Campaign');
    await canvas.waitForEditorUi();
    await titleInput(page).fill('Locked page (campaign)');
    await expect(
      page.getByRole('button', { name: 'Review 1 change' }),
    ).toBeVisible();

    // The colleague opens the same page in Main. Core tracks an entity in one
    // workspace at a time, so the notice names the owner and the workspace.
    await colleagueCanvas.openCanvas(livePage);
    await expect(
      colleaguePage.getByTestId('canvas-workspace-switcher'),
    ).toContainText('Main Canvas workspace');
    const notice = colleaguePage.getByTestId('canvas-workspace-lock-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('editor has pending changes in');
    await expect(notice).toContainText('Campaign');

    // Switching follows the pending change into its workspace.
    await Promise.all([
      colleaguePage.waitForEvent('load'),
      notice.getByRole('button', { name: 'Switch workspace' }).click(),
    ]);
    await colleagueCanvas.waitForEditorUi();
    await expect(
      colleaguePage.getByTestId('canvas-workspace-switcher'),
    ).toContainText('Campaign');
    await expect(
      colleaguePage.getByTestId('canvas-workspace-lock-notice'),
    ).toBeHidden();
    await expect(titleInput(colleaguePage)).toHaveValue(
      'Locked page (campaign)',
    );
  });

  test.describe('Deleting workspaces', () => {
    // Deleting is core's `delete own workspace`, which the editor role lacks
    // by default; the editor owns the workspaces these tests create.
    test.beforeEach(async ({ drupal }) => {
      await drupal.loginAsAdmin();
      await drupal.addPermissions({
        role: 'editor',
        permissions: ['delete own workspace'],
      });
      await drupal.logout();
    });

    test.describe('Active workspace deletion', () => {
      test('Deleting a workspace reloads only when it was the active one', async ({
        page,
        drupal,
        canvas,
      }) => {
        await drupal.login({ username: 'editor', password: 'editor' });
        const switcher = page.getByTestId('canvas-workspace-switcher');
        await canvas.createCanvas({ title: 'Delete page' });
        await canvas.publishAllChanges(['Delete page']);
        // Each added workspace becomes the active one, so Campaign is inactive
        // once Other exists.
        await addWorkspace(page, 'Campaign');
        await canvas.waitForEditorUi();
        await addWorkspace(page, 'Other');
        await canvas.waitForEditorUi();
        await expect(switcher).toContainText('Other');

        // Deleting an inactive workspace keeps the page: a reload would clear the
        // marker.
        await page.evaluate(() => {
          (window as any).canvasTestMarker = true;
        });
        await deleteWorkspace(page, 'Campaign');
        const deleteResponse = page.waitForResponse(
          (response) =>
            response.request().method() === 'DELETE' &&
            new URL(response.url()).pathname.endsWith(
              '/canvas/api/v0/workspaces/campaign',
            ),
        );
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Delete workspace' })
          .click();
        expect((await deleteResponse).status()).toBe(204);
        await expect
          .poll(async () => workspaceIds(await listWorkspaces(page)))
          .toEqual(['canvas_default', 'other']);
        expect(
          await page.evaluate(() => (window as any).canvasTestMarker),
        ).toBe(true);
        await expect(switcher).toContainText('Other');

        // Deleting the active workspace falls back to Main and reloads.
        await deleteWorkspace(page, 'Other');
        await Promise.all([
          page.waitForEvent('load'),
          page
            .getByRole('dialog')
            .getByRole('button', { name: 'Delete workspace' })
            .click(),
        ]);
        await canvas.waitForEditorUi();
        await expect(switcher).toContainText('Main Canvas workspace');
        const workspaces = await listWorkspaces(page);
        expect(workspaceIds(workspaces)).toEqual(['canvas_default']);
        expect(workspaces.activeWorkspaceId).toBe('canvas_default');
      });
    });

    test('A workspace with child workspaces is not deleted', async ({
      page,
      drupal,
      canvas,
    }) => {
      await drupal.login({ username: 'editor', password: 'editor' });
      await canvas.createCanvas({ title: 'Parent page' });
      await canvas.publishAllChanges(['Parent page']);
      await addWorkspace(page, 'Campaign');
      await canvas.waitForEditorUi();
      // Canvas cannot create child workspaces; core's workspace API can.
      await execDrush(
        `php:eval '\\Drupal\\workspaces\\Entity\\Workspace::create(["id" => "child", "label" => "Child", "parent" => "campaign"])->save();'`,
        drupal.drupalSite,
      );

      await deleteWorkspace(page, 'Campaign');
      const deleteResponse = page.waitForResponse(
        (response) =>
          response.request().method() === 'DELETE' &&
          new URL(response.url()).pathname.endsWith(
            '/canvas/api/v0/workspaces/campaign',
          ),
      );
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Delete workspace' })
        .click();
      expect((await deleteResponse).status()).toBe(409);

      // The session stays in the workspace.
      const workspaces = await listWorkspaces(page);
      expect(workspaceIds(workspaces)).toEqual(['campaign', 'canvas_default']);
      expect(workspaces.activeWorkspaceId).toBe('campaign');
      await expect(page.getByTestId('canvas-workspace-switcher')).toContainText(
        'Campaign',
      );
    });
  });

  test.describe('Full-page review', () => {
    // "Review changes" is part of the dev conflict detection UX.
    test.use({ modules: ['canvas_dev_cd'], enableTestExtensions: true });

    test('Publishing a named workspace from the full-page review reloads on Main', async ({
      page,
      drupal,
      canvas,
    }) => {
      await drupal.login({ username: 'editor', password: 'editor' });
      const switcher = page.getByTestId('canvas-workspace-switcher');
      const livePage = await canvas.createCanvas({ title: 'Full-page review' });
      await canvas.publishAllChanges(['Full-page review']);
      await addWorkspace(page, 'Campaign');
      await canvas.waitForEditorUi();
      await titleInput(page).fill('Full-page review (campaign)');
      await page.getByRole('button', { name: 'Review 1 change' }).click();
      const review = page.getByTestId('canvas-publish-reviews-content');
      await review
        .getByTestId('pending-change-row')
        .filter({ hasText: 'Full-page review (campaign)' })
        .getByRole('button', { name: 'More options' })
        .click();
      await page.getByRole('menuitem', { name: 'Review changes' }).click();
      await expect(page).toHaveURL(
        new RegExp(`/canvas/review/canvas_page/${livePage.entity_id}$`),
      );
      await page.getByRole('button', { name: 'Next' }).click();
      await expect(page).toHaveURL(/\/canvas\/review$/);

      // Publishing deletes the workspace, so the page reloads on Main like the
      // editor's own publish does.
      await Promise.all([
        page.waitForEvent('load'),
        page.getByRole('button', { name: 'Publish all changes' }).click(),
      ]);
      // The reload stays on the review page. The workspace and switcher
      // alone confirm the scope changed.
      await expect(switcher).toContainText('Main Canvas workspace');
      const workspaces = await listWorkspaces(page);
      expect(workspaceIds(workspaces)).toEqual(['canvas_default']);
      expect(workspaces.activeWorkspaceId).toBe('canvas_default');
    });
  });

  test('An editor who cannot publish workspaces gets no Publish button', async ({
    createSession,
  }) => {
    // Publishing a workspace is core's `edit any workspace`. This role can
    // publish auto-saves but not edit workspaces, so the boot data withholds
    // the `publishChanges` permission and the button is not rendered.
    // @see \Drupal\canvas\Controller\CanvasController::__invoke()
    const { page, canvas } = await createSession({
      username: 'drafter',
      roles: ['drafter'],
      newRole: {
        name: 'drafter',
        permissions: [
          'create canvas_page',
          'edit canvas_page',
          'publish auto-saves',
          'view any workspace',
        ],
      },
    });
    await canvas.createCanvas({ title: 'Drafted page' });
    await page.getByRole('button', { name: 'Review 1 change' }).click();
    const review = page.getByTestId('canvas-publish-reviews-content');
    await expect(
      review.getByText('Drafted page', { exact: true }),
    ).toBeVisible();
    await expect(
      review.getByRole('button', { name: 'Publish now' }),
    ).toBeHidden();
  });
});
