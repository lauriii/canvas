import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

/**
 * This test suite checks that the Drupal Canvas UI shows/hides UI interface based on the permissions of users
 * with different roles. It first ensures that a user with admin permissions can see all the buttons and options in the UI,
 * then it checks that a user with minimal permissions can still access the UI but with limited functionality.
 */
test.use({ modules: ['canvas_test_sdc'], enableTestExtensions: true });

test.describe('Canvas UI Permissions', () => {
  test.beforeEach(async ({ drupal, canvas }) => {
    await drupal.loginAsAdmin();
    await canvas.enableGlobalRegions();
    await drupal.logout();
  });

  test('User with appropriate permissions can load Canvas UI and see lots of buttons', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());

    await expect(page.getByText('No changes')).toBeAttached();

    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: 'sdc.canvas_test_sdc.two_column' });

    await canvas.openLayersPanel();
    await page
      .getByTestId('canvas-primary-panel')
      .getByText('Two Column')
      .click({ button: 'right' });

    const menu = page.getByRole('menu', {
      name: 'Context menu for Two Column',
    });
    await expect(menu.getByText('Paste')).toHaveCount(1);
    await expect(menu.getByText('Create pattern')).toHaveCount(1);
    await page.locator('body').click(); // Dismiss the context menu
    await expect(menu).not.toBeAttached();

    await canvas.openContentNavigation();
    await expect(
      page.getByTestId('canvas-navigation-new-button'),
    ).toBeAttached();

    // Hover to reveal the per-page options button, then click it
    await page
      .getByTestId('canvas-navigation-content')
      .getByRole('listitem')
      .first()
      .hover();
    const dropdownButton = page.getByLabel(/^Page options for /);
    await dropdownButton.click();

    const contextMenu = page.locator('[role="menu"][data-state="open"]');
    await expect(contextMenu).toBeVisible();

    // Ensure "Duplicate page", "Set as homepage", and "Delete page" options appear in the context menu
    await expect(
      page.getByRole('menuitem', { name: 'Duplicate page' }),
    ).toBeVisible();
    await expect(
      page.getByRole('menuitem', { name: 'Set as homepage' }),
    ).toBeVisible();
    await expect(
      page.getByRole('menuitem', { name: 'Delete page' }),
    ).not.toBeAttached();

    await canvas.closeContentNavigation();
    // Edit's Library only inserts: "New" is in Build's Library.
    await canvas.openLibraryPanel();
    await expect(
      page.getByTestId('canvas-page-list-new-button'),
    ).not.toBeAttached();
    await canvas.openBuildLibraryPanel();
    // Open the "New" dropdown
    await page.getByTestId('canvas-page-list-new-button').click();

    // The add new code component button should be visible
    await expect(
      page.getByTestId('canvas-library-new-code-component-button'),
    ).toBeVisible();

    // Close the dropdown
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: 'New' })).not.toBeAttached();

    // Back on the page, make a change to it.
    await page.getByRole('radio', { name: 'Edit' }).click();
    await canvas.waitForEditorUi();
    await canvas.openLibraryPanel();
    await canvas.addComponent({ name: 'Hero' });

    await expect(page.getByLabel('Sub-heading')).toBeAttached();
    await page.getByLabel('Sub-heading').fill('New Heading');
    await expect(page.getByLabel('Sub-heading')).toHaveValue('New Heading');
    await page.getByText('Review 1 change').click();
    await page.getByTestId('canvas-publish-review-select-all').click();
    await expect(page.getByText('Publish 1 selected')).toBeAttached();
  });

  test('User with no Canvas permissions can load Canvas UI', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.loginAsAdmin();
    const canvasPage = await canvas.createCanvas();
    await canvas.openCanvas(canvasPage);
    // Create a role with no (well, minimal) Canvas permissions
    await drupal.createRole({ name: 'canvas_no_permissions' });
    await drupal.addPermissions({
      role: 'canvas_no_permissions',
      permissions: ['edit canvas_page'],
    });

    // Create a user with that role
    const user = {
      email: 'noperms@example.com',
      // cspell:disable-next-line
      username: 'noperms',
      password: 'superstrongpassword1337',
      roles: ['canvas_no_permissions'],
    };
    await drupal.createUser(user);
    await drupal.logout();
    await drupal.login(user);
    await canvas.openCanvas(canvasPage);

    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: 'sdc.canvas_test_sdc.two_column' });

    await canvas.openLayersPanel();

    await page
      .getByTestId('canvas-primary-panel')
      .getByText('Two Column')
      .click({ button: 'right' });
    const menu = page.getByRole('menu', {
      name: 'Context menu for Two Column',
    });
    await expect(menu.getByText('Paste')).toHaveCount(1);
    await expect(menu.getByText('Create pattern')).toHaveCount(0);
    await page.locator('body').click(); // Dismiss the context menu
    await expect(menu).not.toBeAttached();

    await canvas.openContentNavigation();
    await expect(
      page.getByTestId('canvas-navigation-new-button'),
    ).not.toBeAttached();

    // Hover to reveal the per-page options button, then click it
    await page
      .getByTestId('canvas-navigation-content')
      .getByRole('listitem')
      .first()
      .hover();
    const dropdownButton = page.getByLabel(/^Page options for /);
    await dropdownButton.click();

    // Verify the dropdown menu is visible
    const contextMenu = page.getByRole('menu', {
      name: /^Page options for /,
    });
    await expect(contextMenu).toBeVisible();

    // Ensure the "Delete page" option does not appear in the context menu
    await expect(contextMenu.getByText('Delete page')).not.toBeAttached();

    // @todo https://drupal.org/i/3533728 Update this test when the "Duplicate page" option is hidden by permissions.
    // await expect(contextMenu.getByText('Duplicate page')).not.toBeAttached();

    await page.locator('body').click(); // Dismiss the context menu
    await expect(contextMenu).not.toBeAttached();

    // Open the library panel
    await canvas.openLibraryPanel();

    // The add new code component button should not be visible
    await expect(
      page.getByTestId('canvas-page-list-new-button'),
    ).not.toBeAttached();

    // Ensure the "Patterns" button is visible - users with no permissions should still be able to use patterns.
    await expect(
      page.getByTestId('canvas-library-patterns-tab-select'),
    ).toBeVisible();

    const primaryPanel = page.getByTestId('canvas-primary-panel');
    await expect(
      primaryPanel.getByRole('button', { name: 'Code' }),
    ).not.toBeAttached();

    await canvas.addComponent({ name: 'Hero' });
    await page.getByTestId('canvas-publish-review').click();
    await expect(
      page
        .getByTestId('canvas-publish-reviews-content')
        .filter({ hasText: 'Unpublished changes' }),
    ).toBeVisible();
    await page.getByTestId('canvas-publish-review-select-all').click();
    // but the user should not be able to publish changes. They are told the
    // changes are saved instead.
    await expect(page.getByText('Publish 1 selected')).not.toBeAttached();
    await expect(
      page.getByText(
        'Your changes are saved. Someone who can publish will see them here.',
      ),
    ).toBeVisible();

    // User without "administer components" should not be able to access the code editor.
    await page.goto('/canvas/code-editor/code/foobar');
    await expect(
      page.getByText('You do not have permission to access the code editor.'),
    ).toBeVisible();
  });
});
