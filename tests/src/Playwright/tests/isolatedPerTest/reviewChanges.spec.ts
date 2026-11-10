import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Locator, Page } from '@playwright/test';

type PendingResponse = {
  data?: Record<
    string,
    { data_hash?: string; entity_id: string | number; updated: number }
  >;
};

// @todo Workspaces MR 8: add e2e coverage that replicates the user path before the full feature lands: switch the workspace in a second tab, then publish from this tab and expect the refusal (error code 10) with nothing published. https://git.drupalcode.org/project/canvas/-/work_items/3592187
// Auto-save keys are scoped to the workspace the draft is staged in.
const pendingPointer = (entityType: string, entityId: string | number) =>
  `canvas_default:${entityType}:${entityId}:en`;

const getPendingChanges = async (page: Page): Promise<PendingResponse> => {
  const response = await page.request.get('/canvas/api/v0/auto-saves/pending');
  expect([200, 409]).toContain(response.status());
  return response.json();
};

const waitForPendingChange = async (
  page: Page,
  entityType: string,
  entityId: number,
) => {
  const pointer = pendingPointer(entityType, entityId);
  await expect
    .poll(async () => {
      const response = await getPendingChanges(page);
      return Object.hasOwn(response.data ?? {}, pointer);
    })
    .toBe(true);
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

const openReviewOfChange = async (
  page: Page,
  review: Locator,
  title: string,
) => {
  const row = review
    .getByTestId('pending-change-row')
    .filter({ hasText: title });
  await row.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Review changes' }).click();
};

// On the side-by-side page, selects the old version of the page being
// reviewed and discards its draft.
const keepOldVersion = async (page: Page, entityId: number) => {
  const discardRequestPromise = page.waitForRequest(
    (request) =>
      request.method() === 'DELETE' &&
      new URL(request.url()).pathname.endsWith(
        `/canvas/api/v0/auto-saves/canvas_page/${entityId}`,
      ),
  );
  await page.getByRole('button', { name: 'Select Old version' }).click();
  await expect(
    page.getByRole('switch', { name: /Keep new version/ }),
  ).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await discardRequestPromise;
};

test.describe('Review selected changes', () => {
  test.use({
    modules: ['canvas_dev_cd'],
    enableTestExtensions: true,
  });

  test('reviews a Page change before discarding or publishing', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });

    const pageToPublish = await canvas.createCanvas({
      title: 'Review publish page',
    });
    await waitForPendingChange(page, 'canvas_page', pageToPublish.entity_id);

    const pageToDiscard = await canvas.createCanvas({
      title: 'Review discard page',
    });
    await waitForPendingChange(page, 'canvas_page', pageToDiscard.entity_id);

    // "Review all changes" walks every reviewable change in the order the
    // unpublished changes list shows them: most recently updated first, ties
    // in the order the server lists them. Keep the old version of one page
    // (its draft is discarded and the review moves on) and the new version of
    // the other.
    const pending = (await getPendingChanges(page)).data ?? {};
    const queue = Object.entries(pending)
      .sort(([, a], [, b]) => b.updated - a.updated)
      .map(([pointer]) => pointer);
    const stepFor: Record<string, () => Promise<void>> = {
      [pendingPointer('canvas_page', pageToDiscard.entity_id)]: () =>
        keepOldVersion(page, pageToDiscard.entity_id),
      [pendingPointer('canvas_page', pageToPublish.entity_id)]: () =>
        page.getByRole('button', { name: 'Next' }).click(),
    };
    expect(queue).toHaveLength(2);
    expect(Object.keys(stepFor).sort()).toEqual([...queue].sort());

    let review = await openPublishReview(page);
    await review.getByRole('button', { name: 'Review all changes' }).click();
    await expect(page.getByTestId('review-changes-page')).toBeVisible();

    for (const [index, pointer] of queue.entries()) {
      await expect(page).toHaveURL(
        new RegExp(`/canvas/review/canvas_page/${pending[pointer].entity_id}$`),
      );
      await expect(page.getByText(`Review ${index + 1} of 2`)).toBeVisible();
      await expect(page.getByText('Old version').first()).toBeVisible();
      await expect(page.getByText('New version').first()).toBeVisible();
      await expect(
        page.getByRole('switch', { name: /Keep new version/ }),
      ).toHaveAttribute('aria-checked', 'true');
      await expect(
        page.getByRole('button', { name: 'Publish all changes' }),
      ).toBeEnabled();
      await expect(
        page
          .getByTestId('conflict-published-version-card')
          .getByText('Old version'),
      ).toBeVisible();
      await expect(
        page.getByTestId('conflict-new-version-card').getByText('New version'),
      ).toBeVisible();

      await stepFor[pointer]();
    }

    await expect(page).toHaveURL(/\/canvas\/review$/);
    const completeState = page.getByTestId('review-complete-state');
    await expect(completeState).toBeVisible();
    await expect(
      completeState.getByText('All changes reviewed').last(),
    ).toBeVisible();
    // The header's icon button is also labeled "Close"; take the text button.
    await completeState
      .getByRole('button')
      .filter({ hasText: 'Close' })
      .click();
    await expect(page).toHaveURL(/\/canvas\/editor/);

    // A single change is also reviewed on its own, from its row.
    review = await openPublishReview(page);
    await expect(
      review.getByText('Review discard page', { exact: true }),
    ).toBeHidden();
    await openReviewOfChange(page, review, 'Review publish page');
    await expect(page).toHaveURL(
      new RegExp(`/canvas/review/canvas_page/${pageToPublish.entity_id}$`),
    );
    await expect(page.getByText('Review 1 of 1')).toBeVisible();
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page).toHaveURL(/\/canvas\/review$/);

    // Publishing covers the whole workspace: the request selects nothing, it
    // names the workspace and the reviewed pending changes for the server to
    // confirm.
    const publishRequestPromise = page.waitForRequest(
      (request) =>
        request.method() === 'POST' &&
        new URL(request.url()).pathname.endsWith(
          '/canvas/api/v0/auto-saves/publish',
        ),
    );
    const publishResponsePromise = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/auto-saves/publish') &&
        response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Publish all changes' }).click();

    const publishRequest = await publishRequestPromise;
    expect(publishRequest.postDataJSON()).toEqual({
      workspace: 'canvas_default',
      pendingChanges: {
        [pendingPointer('canvas_page', pageToPublish.entity_id)]:
          expect.any(String),
      },
    });
    expect((await publishResponsePromise).ok()).toBe(true);
    await expect(page).toHaveURL(/\/canvas\/editor/);
    const pendingAfterPublish = await getPendingChanges(page);
    // An empty list encodes as `[]`.
    expect(Object.keys(pendingAfterPublish.data ?? {})).toHaveLength(0);
  });

  test('refuses to publish a draft moderation state', async ({
    page,
    drupal,
    canvas,
  }) => {
    // An article under the editorial workflow, published in Live.
    await drupal.loginAsAdmin();
    // The article's Canvas field depends on components the SDC test module
    // creates on install, so install that first.
    await drupal.installModules(['canvas_test_sdc']);
    await drupal.installModules(['canvas_test_config_node_article']);
    await drupal.applyRecipe(
      `modules/contrib/canvas/tests/fixtures/recipes/article_moderation`,
    );
    await page.goto('/node/add/article');
    await page.getByLabel('Title').fill('Article One');
    await page.getByLabel('Save as').selectOption('published');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(
      page.getByRole('contentinfo', { name: 'Status message' }),
    ).toContainText('Article One has been created.');
    await drupal.addPermissions({
      role: 'editor',
      permissions: [
        'edit any article content',
        'use editorial transition create_new_draft',
        'use editorial transition publish',
        // A draft state unpublishes the staged revision; the pending list
        // only shows what the user may view.
        'view any unpublished content',
      ],
    });
    await drupal.logout();

    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas({ entity_type: 'node', entity_id: 1 });
    const pageDataForm = page.getByTestId('canvas-page-data-form');
    await expect(pageDataForm.getByLabel('Title')).toHaveValue('Article One');
    const moderationState = pageDataForm.getByLabel('Change to');
    await expect(moderationState).toHaveValue('published');
    await moderationState.selectOption('draft');
    await waitForPendingChange(page, 'node', 1);

    // The workspace publishes as a whole, and core refuses to publish one
    // holding an item in an unpublished moderation state.
    const review = await openPublishReview(page);
    await review.getByRole('button', { name: 'Publish now' }).click();
    await expect(
      page.getByTestId('canvas-review-publish-errors'),
    ).toContainText('unpublished moderation state');
    // The draft is kept for the editor to resolve.
    await expect(review.getByText('1 unpublished change')).toBeVisible();
  });
});

test.describe('Review selected changes disabled', () => {
  test.use({
    enableTestExtensions: true,
  });

  test('hides side-by-side review actions and redirects direct review visits when conflict detection is disabled', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });

    const canvasPage = await canvas.createCanvas({
      title: 'Review flag off page',
    });
    await waitForPendingChange(page, 'canvas_page', canvasPage.entity_id);

    const review = await openPublishReview(page);
    await expect(
      review.getByRole('button', { name: 'Review all changes' }),
    ).toBeHidden();

    const reviewRow = review
      .getByTestId('pending-change-row')
      .filter({ hasText: 'Review flag off page' });
    await reviewRow.getByRole('button', { name: 'More options' }).click();
    await expect(
      page.getByRole('menuitem', { name: 'Review changes' }),
    ).toBeHidden();

    await page.goto(`/canvas/review/canvas_page/${canvasPage.entity_id}`);

    await expect(page).toHaveURL(/\/canvas\/editor$/);
    await expect(page.getByTestId('review-changes-page')).toBeHidden();
  });
});
