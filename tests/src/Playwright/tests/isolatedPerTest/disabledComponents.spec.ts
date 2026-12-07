import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Page } from '@playwright/test';

test.use({ modules: ['canvas_test_sdc'] });

const HERO = 'sdc.canvas_test_sdc.my-hero';
const PAGE_TITLE = 'Disabled component page';
const LOCK_DESCRIPTION = 'You can edit this component, but not add more.';

/**
 * Disables a component the way a site builder does, in the component list.
 */
async function disableComponent(page: Page, componentId: string) {
  await page.goto('/admin/appearance/component');
  const row = page.getByRole('row').filter({ hasText: componentId });
  // The operation may be collapsed in the row's dropbutton, so follow its link
  // instead of clicking it. The link carries the CSRF token.
  const disableLink = row.locator('a', { hasText: /^Disable$/ });
  await expect(disableLink).toHaveAttribute('href', /\/disable\?token=/);
  await page.goto((await disableLink.getAttribute('href'))!);
}

test.describe('Disabled components', () => {
  test('Existing instances of a component disabled after placing it keep working', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    const canvasPage = await canvas.createCanvas({ title: PAGE_TITLE });
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: HERO });
    await canvas.publishAllChanges([PAGE_TITLE]);
    await drupal.logout();

    await drupal.loginAsAdmin();
    await disableComponent(page, HERO);
    await drupal.logout();

    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(canvasPage);

    // Layers shows the real name of the instance, and a lock.
    await canvas.openLayersPanel();
    // The row is labeled by its whole content, the lock included.
    const heroLayer = page
      .getByTestId('canvas-primary-panel')
      .getByRole('treeitem', { name: /^Hero/ });
    await expect(heroLayer).toBeVisible();
    const lock = heroLayer.getByRole('img', { name: LOCK_DESCRIPTION });
    await expect(lock).toBeVisible();
    await lock.hover();
    await expect(page.getByRole('tooltip')).toContainText(LOCK_DESCRIPTION);

    // The instance can still be moved, pasted after, and deleted, but no
    // copies can be added.
    await heroLayer.hover();
    await heroLayer.getByLabel('Open contextual menu').click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Duplicate' })).toHaveCount(
      0,
    );
    await expect(menu.getByRole('menuitem', { name: 'Copy' })).toHaveCount(0);
    await expect(
      menu.getByRole('menuitem', { name: 'Create pattern' }),
    ).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: 'Move' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();

    // The Library does not offer the disabled component, in any folder.
    await canvas.openLibraryPanel();
    const collapsedFolderButtonsSelector =
      '[data-testid="canvas-primary-panel"] button[aria-label^="Expand"][aria-label$="folder"]';
    const buttonCount = await page
      .locator(collapsedFolderButtonsSelector)
      .count();
    for (let i = 0; i < buttonCount; i++) {
      await page.locator(collapsedFolderButtonsSelector).first().click();
    }
    const library = page.getByTestId('canvas-primary-panel');
    await expect(
      library.locator(
        '[data-canvas-type="component"][data-canvas-component-id="sdc.canvas_test_sdc.card"]',
      ),
    ).toBeVisible();
    await expect(
      library.locator(
        `[data-canvas-type="component"][data-canvas-component-id="${HERO}"]`,
      ),
    ).toHaveCount(0);

    // The props form still works.
    await canvas.clickPreviewComponent(HERO);
    await canvas.editComponentProp('heading', 'Still editable');
    await canvas.testInPreviewFrame(
      '[data-component-id="canvas_test_sdc:my-hero"] h1',
      async (h1) => {
        await expect(h1).toContainText('Still editable');
      },
    );
  });
});
