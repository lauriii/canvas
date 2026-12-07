import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

test.use({
  modules: ['canvas_test_sdc'],
});

const HERO_ID = 'sdc.canvas_test_sdc.my-hero';
const HERO_HEADING = '[data-component-id="canvas_test_sdc:my-hero"] h1';

test.describe('Page history', () => {
  test('Restores an earlier version of a page as unpublished changes', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.createCanvas({ title: 'History page' });
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: HERO_ID });
    await canvas.editComponentProp('heading', 'First heading');
    await expect(
      (await canvas.getActivePreviewFrame()).locator(HERO_HEADING),
    ).toHaveText('First heading');
    await canvas.publishAllChanges();

    await canvas.clickPreviewComponent(HERO_ID);
    await canvas.editComponentProp('heading', 'Second heading');
    await expect(
      (await canvas.getActivePreviewFrame()).locator(HERO_HEADING),
    ).toHaveText('Second heading');
    await canvas.publishAllChanges();

    // The newest version is published; the one before it can be compared with it.
    await page.getByRole('button', { name: 'History', exact: true }).click();
    const versions = page.getByRole('list', { name: 'Versions' });
    await expect(versions).toBeVisible();
    await expect(
      versions
        .getByRole('listitem')
        .first()
        .getByText('Published', { exact: true }),
    ).toBeVisible();
    await versions
      .getByRole('listitem')
      .nth(1)
      .getByRole('button', { name: 'Compare with live' })
      .click();

    const comparison = page.getByTestId('page-history-compare-page');
    await expect(comparison.getByText('Earlier version')).toBeVisible();
    await expect(comparison.getByText('Live now')).toBeVisible();
    await comparison
      .getByRole('button', { name: 'Restore this version' })
      .click();
    const dialog = page.getByRole('alertdialog');
    await expect(
      dialog.getByText(/Nothing goes live until you publish/),
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Restore', exact: true }).click();

    // The editor opens with the restored version as unpublished changes.
    await expect(page.getByText('Version restored')).toBeVisible();
    await expect(page).toHaveURL(/\/canvas\/editor\/canvas_page\/\d+$/);
    await expect(
      (await canvas.getActivePreviewFrame()).locator(HERO_HEADING),
    ).toHaveText('First heading');
    await expect(
      page.getByRole('button', { name: /Review 1 change/ }),
    ).toBeVisible();

    // Editing goes on from the restored version, without a conflict.
    await canvas.clickPreviewComponent(HERO_ID);
    await canvas.editComponentProp('heading', 'Third heading');
    await expect(
      (await canvas.getActivePreviewFrame()).locator(HERO_HEADING),
    ).toHaveText('Third heading');
    await expect(
      page.getByText(/modified elsewhere since you loaded the page/),
    ).toBeHidden();
  });
});
