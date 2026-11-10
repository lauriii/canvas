import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Page } from '@playwright/test';

type PendingResponse = {
  data?: Record<string, { data_hash?: string; label?: string }>;
  errors?: Array<{
    source?: { pointer?: string };
    meta?: { conflict_id?: string };
  }>;
};

// Auto-save keys are scoped to the workspace the draft is staged in.
const pendingPointer = (canvasPageId: string | number) =>
  `canvas_default:canvas_page:${canvasPageId}:en`;

const getPendingChanges = async (page: Page): Promise<PendingResponse> => {
  const response = await page.request.get('/canvas/api/v0/auto-saves/pending');
  expect([200, 409]).toContain(response.status());
  return response.json();
};

const waitForPendingChange = async (
  page: Page,
  canvasPageId: number,
  expectedLabel?: string,
) => {
  const pointer = pendingPointer(canvasPageId);
  await expect
    .poll(async () => {
      const response = await getPendingChanges(page);
      const pendingChange = response.data?.[pointer];
      return (
        !!pendingChange &&
        (!expectedLabel || pendingChange.label === expectedLabel)
      );
    })
    .toBe(true);
};

const waitForConflict = async (
  page: Page,
  canvasPageId: number,
): Promise<string> => {
  const pointer = pendingPointer(canvasPageId);
  let conflictId: string | undefined;

  await expect
    .poll(
      async () => {
        const response = await getPendingChanges(page);
        conflictId = response.errors?.find(
          (error) => error.source?.pointer === pointer,
        )?.meta?.conflict_id;
        return conflictId;
      },
      { timeout: 30_000 },
    )
    .toBeTruthy();

  if (!conflictId) {
    throw new Error(`No conflict ID found for ${pointer}`);
  }
  return conflictId;
};

const waitForPendingChangeWithoutConflict = async (
  page: Page,
  canvasPageId: number,
) => {
  const pointer = pendingPointer(canvasPageId);
  await expect
    .poll(async () => {
      const response = await page.request.get(
        '/canvas/api/v0/auto-saves/pending',
      );
      const body = (await response.json()) as PendingResponse;

      return {
        status: response.status(),
        hasPendingChange: Object.hasOwn(body.data ?? {}, pointer),
        hasConflict:
          body.errors?.some((error) => error.source?.pointer === pointer) ??
          false,
      };
    })
    .toEqual({
      status: 200,
      hasPendingChange: true,
      hasConflict: false,
    });
};

const updateCanvasPageTitleOutsideAutoSave = async (
  page: Page,
  canvasPageId: number,
  title: string,
) => {
  // The Canvas content API saves into the active workspace, so an external
  // edit (Drush, config sync, another site's entity form) is simulated by the
  // canvas_e2e_support route that saves the Live copy outside any workspace.
  const csrfResponse = await page.request.get('/session/token');
  expect(csrfResponse.ok()).toBe(true);
  const response = await page.request.post(
    `/canvas-test/update-live/canvas_page/${canvasPageId}`,
    {
      headers: { 'X-CSRF-Token': await csrfResponse.text() },
      data: { title },
    },
  );
  expect(
    response.ok(),
    `Live page update failed (${response.status()}): ${await response.text()}`,
  ).toBe(true);
};

const openPublishReview = async (page: Page) => {
  const trigger = page.getByTestId('canvas-publish-review');
  await expect(trigger).toBeVisible();
  await expect(trigger).toBeEnabled();

  const review = page.getByTestId('canvas-publish-reviews-content');
  if (await review.isVisible()) {
    return review;
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    await trigger.click();
    try {
      await expect(review).toBeVisible({ timeout: 5000 });
      return review;
    } catch (error) {
      if (attempt === 1) {
        throw error;
      }
    }
  }
  return review;
};

test.describe('Conflict UX enabled', () => {
  test.use({
    modules: ['canvas_dev_cd', 'canvas_e2e_support'],
    enableTestExtensions: true,
  });

  test('shows review-list conflict controls and opens the resolver', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });

    const canvasPage = await canvas.createCanvas({
      title: 'Conflict resolution page',
    });
    const currentEntityId = String(canvasPage.entity_id);
    await waitForPendingChange(
      page,
      canvasPage.entity_id,
      'Conflict resolution page',
    );
    await updateCanvasPageTitleOutsideAutoSave(
      page,
      canvasPage.entity_id,
      'Externally updated conflict resolution page',
    );
    await waitForConflict(page, canvasPage.entity_id);

    const review = await openPublishReview(page);

    await expect(review.getByTestId('conflict-banner')).toContainText(
      '1 conflict to resolve',
    );
    await expect(review.getByText('1 unpublished change')).toBeVisible();
    await expect(review.getByRole('checkbox')).toHaveCount(0);
    await expect(review.getByTestId('change-conflict-icon')).toHaveCount(1);

    const conflictRow = review
      .getByTestId('pending-change-row')
      .filter({ hasText: 'Conflict resolution page' });
    await conflictRow.getByRole('button', { name: 'More options' }).click();
    const resolveMenuItem = page.getByRole('menuitem', {
      name: 'Resolve conflict',
    });
    await expect(resolveMenuItem).toBeVisible();
    await resolveMenuItem.click();

    await expect(page).toHaveURL(
      new RegExp(`/canvas/conflict/canvas_page/${currentEntityId}$`),
    );
    await expect(review).toBeHidden();
    await expect(page.getByTestId('conflict-resolution-page')).toBeVisible();
  });

  test('resolves queued conflicts from the side-by-side comparison page', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });

    const queuedConflictPage = await canvas.createCanvas({
      title: 'Queued conflict page',
    });
    await waitForPendingChange(
      page,
      queuedConflictPage.entity_id,
      'Queued conflict page',
    );

    const canvasPage = await canvas.createCanvas({
      title: 'Side by side conflict page',
    });
    const currentEntityId = String(canvasPage.entity_id);
    const queuedEntityId = String(queuedConflictPage.entity_id);
    await waitForPendingChange(
      page,
      canvasPage.entity_id,
      'Side by side conflict page',
    );

    await updateCanvasPageTitleOutsideAutoSave(
      page,
      queuedConflictPage.entity_id,
      'Externally updated queued conflict page',
    );
    await waitForConflict(page, queuedConflictPage.entity_id);
    await updateCanvasPageTitleOutsideAutoSave(
      page,
      canvasPage.entity_id,
      'Externally updated side by side conflict page',
    );
    const currentConflictId = await waitForConflict(page, canvasPage.entity_id);

    const review = await openPublishReview(page);

    await expect(review.getByTestId('conflict-banner')).toContainText(
      '2 conflicts to resolve',
    );

    await review.getByTestId('resolve-conflicts-button').click();

    await expect(page).toHaveURL(
      new RegExp(`/canvas/conflict/canvas_page/${currentEntityId}$`),
    );
    await expect(review).toBeHidden();

    const resolver = page.getByTestId('conflict-resolution-page');
    const resolveConflictButton = resolver.getByRole('button', {
      name: 'Resolve conflict',
      exact: true,
    });

    await expect(resolver).toBeVisible();
    await expect(page.getByText('Review 1 of 2')).toBeVisible();
    await expect(page.getByText('Published version').first()).toBeVisible();
    await expect(page.getByText('New version').first()).toBeVisible();
    await expect(page.getByText(/Updated .+ at .+/).first()).toBeVisible();
    await expect(resolveConflictButton).toBeDisabled();
    await expect(
      page.locator('iframe[title="Page version preview"]'),
    ).toHaveCount(2);

    // The UI state cannot prove the exact conflict revision was sent, so this
    // waits for the PATCH and asserts the resolved_conflict_id payload below.
    const resolveRequestPromise = page.waitForRequest(
      (request) =>
        request.method() === 'PATCH' &&
        new URL(request.url()).pathname.endsWith(
          `/canvas/api/v0/content/auto-save/canvas_page/${currentEntityId}`,
        ),
    );
    await page.getByRole('button', { name: 'Select New version' }).click();
    await resolveConflictButton.click();
    const resolveRequest = await resolveRequestPromise;
    expect(resolveRequest.postDataJSON()).toEqual(
      expect.objectContaining({ resolved_conflict_id: currentConflictId }),
    );

    await expect(page).toHaveURL(
      new RegExp(`/canvas/conflict/canvas_page/${queuedEntityId}$`),
    );
    await expect(page.getByText('Review 2 of 2')).toBeVisible();
    await expect(resolveConflictButton).toBeDisabled();

    // Choosing the published version should discard the queued auto-save; wait
    // for that DELETE before asserting the resolver moves to the complete state.
    const discardRequestPromise = page.waitForRequest(
      (request) =>
        request.method() === 'DELETE' &&
        new URL(request.url()).pathname.endsWith(
          `/canvas/api/v0/auto-saves/canvas_page/${queuedEntityId}`,
        ),
    );
    await page
      .getByRole('button', { name: 'Select Published version' })
      .click();
    await resolveConflictButton.click();
    await discardRequestPromise;

    await expect(page).toHaveURL(/\/canvas\/conflict$/);
    await expect(page.getByText('Everything is up to date')).toBeVisible();
  });

  test('flags a page that becomes conflicted while the review is open', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });

    const canvasPage = await canvas.createCanvas({ title: 'Selectable page' });
    await waitForPendingChange(page, canvasPage.entity_id, 'Selectable page');

    await canvas.openCanvas(canvasPage);
    let review = await openPublishReview(page);

    await expect(review.getByText('1 unpublished change')).toBeVisible();
    await expect(review.getByTestId('conflict-banner')).toBeHidden();

    await updateCanvasPageTitleOutsideAutoSave(
      page,
      canvasPage.entity_id,
      'Externally updated selectable page',
    );
    await waitForConflict(page, canvasPage.entity_id);

    await review.getByLabel('Close').click();
    await expect(review).toBeHidden();
    review = await openPublishReview(page);

    await expect(review.getByTestId('conflict-banner')).toContainText(
      '1 conflict to resolve',
    );
    await expect(review.getByText('1 unpublished change')).toBeVisible();
    await expect(review.getByRole('checkbox')).toHaveCount(0);
    await expect(review.getByTestId('change-conflict-icon')).toHaveCount(1);
  });
});

test.describe('Conflict UX disabled', () => {
  test.use({
    modules: ['canvas_e2e_support'],
    enableTestExtensions: true,
  });

  test('treats changes as normal review rows when conflict detection is disabled', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });

    const canvasPage = await canvas.createCanvas({ title: 'Flag off page' });
    await waitForPendingChange(page, canvasPage.entity_id, 'Flag off page');
    await updateCanvasPageTitleOutsideAutoSave(
      page,
      canvasPage.entity_id,
      'Externally updated flag off page',
    );
    // @todo Invert this again when conflict detection is no longer hidden
    //   behind canvas_dev_cd.
    //   https://git.drupalcode.org/project/canvas/-/work_items/3591668
    await waitForPendingChangeWithoutConflict(page, canvasPage.entity_id);

    const review = await openPublishReview(page);

    await expect(review.getByTestId('conflict-banner')).toBeHidden();
    await expect(review.getByTestId('change-conflict-icon')).toBeHidden();
    await expect(review.getByText('1 unpublished change')).toBeVisible();
    await expect(
      review.getByRole('button', { name: 'Publish now' }),
    ).toBeEnabled();
  });
});
