import { readFile } from 'fs/promises';
import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

test.use({ modules: ['canvas_test_sdc'], enableTestExtensions: true });

/**
 * Tests folder management in Drupal Canvas.
 */
test.describe('Folder Management', () => {
  test('Components tab folder display and creation', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.createCanvas();
    await canvas.openLibraryPanel();

    await canvas.addFolder('Pie');
    await canvas.addFolder('Cake');

    await expect(
      page.locator('[data-testid="canvas-library-components-tab-content"]'),
    ).toMatchAriaSnapshot({ name: 'components-tab.yml' });
    await page.reload();
    await canvas.openLibraryPanel();
    await expect(
      page.locator('[data-testid="canvas-library-components-tab-content"]'),
    ).toMatchAriaSnapshot({ name: 'components-tab.yml' });
  });

  test('Code panel folder display and creation', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.createCanvas();

    await canvas.openCodePanel();

    await canvas.addFolder('Awesome New Folder');
    await canvas.addFolder('Another folder');

    await expect(
      page.locator('[data-testid="canvas-code-panel-content"]'),
    ).toMatchAriaSnapshot({ name: 'code-panel.yml' });
    await page.reload();
    await canvas.openCodePanel();
    await expect(
      page.locator('[data-testid="canvas-code-panel-content"]'),
    ).toMatchAriaSnapshot({ name: 'code-panel.yml' });
  });

  test('Patterns tab folder display and creation', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.createCanvas();
    await canvas.openLibraryPanel();
    await page.getByTestId('canvas-library-patterns-tab-select').click();
    await expect(
      page.getByText(
        'No patterns yet. Right-click a component on a page and choose Create pattern.',
      ),
    ).toBeVisible();
    await canvas.addFolder('Stuff');
    await canvas.addFolder('Things');

    await expect(
      page.locator('[data-testid="canvas-library-patterns-tab-content"]'),
    ).toMatchAriaSnapshot({ name: 'patterns-tab.yml' });
    await page.reload();
    await canvas.openLibraryPanel();
    await page.getByTestId('canvas-library-patterns-tab-select').click();
    await expect(
      page.locator('[data-testid="canvas-library-patterns-tab-content"]'),
    ).toMatchAriaSnapshot({ name: 'patterns-tab.yml' });
  });

  test('Folder renaming', async ({ page, drupal, canvas }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.createCanvas();
    await canvas.openLibraryPanel();

    // Create two test folders.
    await canvas.addFolder('Test Folder to Rename');
    await canvas.addFolder('Existing Folder');

    // Test: Double-click to enter rename mode.
    await page
      .locator('[data-canvas-folder-name="Test Folder to Rename"]')
      .dblclick();

    // Verify TextField is visible and focused after double-click.
    let textFieldDoubleClick = page.getByTestId('canvas-folder-rename-input');
    await expect(textFieldDoubleClick).toBeVisible();
    await expect(textFieldDoubleClick).toBeFocused();
    await expect(textFieldDoubleClick).toHaveValue('Test Folder to Rename');

    // Test successful rename via double-click with Enter key.
    await textFieldDoubleClick.fill('Renamed via Double Click');
    await textFieldDoubleClick.press('Enter');
    await expect(textFieldDoubleClick).not.toBeAttached();
    await expect(
      page.locator('[data-canvas-folder-name="Renamed via Double Click"]'),
    ).toBeAttached();
    await expect(
      page.locator('[data-canvas-folder-name="Test Folder to Rename"]'),
    ).not.toBeAttached();
    await expect(
      page.locator('[data-canvas-folder-name="Renamed via Double Click"]'),
    ).toBeVisible();

    // Test: Double-click rename cancellation with Escape.
    await page
      .locator('[data-canvas-folder-name="Renamed via Double Click"]')
      .dblclick();
    // Verify TextField is visible and focused after double-click.
    textFieldDoubleClick = page.getByTestId('canvas-folder-rename-input');
    await expect(textFieldDoubleClick).toBeVisible();
    await expect(textFieldDoubleClick).toBeFocused();
    await expect(textFieldDoubleClick).toHaveValue('Renamed via Double Click');
    await textFieldDoubleClick.fill('Should Be Cancelled');
    await textFieldDoubleClick.press('Escape');
    await expect(
      page.locator('[data-testid="canvas-folder-rename-input"]'),
    ).not.toBeAttached();
    await expect(
      page.locator('[data-canvas-folder-name="Renamed via Double Click"]'),
    ).toBeAttached();
    await expect(
      page.locator('[data-canvas-folder-name="Should Be Cancelled"]'),
    ).not.toBeAttached();

    // Test: Open folder menu and click Rename (traditional method).
    await page
      .locator('[data-canvas-folder-name="Renamed via Double Click"]')
      .hover();
    await page
      .locator('[data-canvas-folder-name="Renamed via Double Click"]')
      .getByRole('button', { name: 'Menu' })
      .click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await expect(page.getByRole('menu')).toBeHidden();

    const textField = page.getByTestId('canvas-folder-rename-input');
    await expect(textField).toBeVisible();
    await expect(textField).toBeFocused();
    await expect(textField).toHaveValue('Renamed via Double Click');

    await textField.fill('Renamed Folder');
    await textField.press('Enter');
    await expect(
      page.locator('[data-canvas-folder-name="Renamed Folder"]'),
    ).toBeAttached();
    await expect(
      page.locator('[data-canvas-folder-name="Renamed via Double Click"]'),
    ).not.toBeAttached();

    // Test rename cancellation on blur without changes.
    await page.locator('[data-canvas-folder-name="Renamed Folder"]').hover();
    await page
      .locator('[data-canvas-folder-name="Renamed Folder"]')
      .getByRole('button', { name: 'Menu' })
      .click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const textField3 = page.getByTestId('canvas-folder-rename-input');
    await expect(textField3).toBeVisible();
    await textField3.blur();
    await expect(
      page.locator('[data-canvas-folder-name="Renamed Folder"]'),
    ).toBeAttached();

    // Test validation error for duplicate folder name.
    await page.locator('[data-canvas-folder-name="Renamed Folder"]').hover();
    await page
      .locator('[data-canvas-folder-name="Renamed Folder"]')
      .getByRole('button', { name: 'Menu' })
      .click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const textField4 = page.getByTestId('canvas-folder-rename-input');
    await expect(textField4).toBeVisible();
    await textField4.fill('Existing Folder');
    await textField4.press('Enter');
    // The error message is in a span with data-accent-color="red" and contains "is not unique".
    const errorSpan = page.locator('span[data-accent-color="red"]');
    await expect(errorSpan).toBeVisible();
    await expect(errorSpan).toContainText('is not unique');

    await textField4.press('Escape');

    // Verify folder was not renamed (still has original name).
    await expect(
      page.locator('[data-canvas-folder-name="Renamed Folder"]'),
    ).toBeAttached();
    await expect(
      page.locator('[data-canvas-folder-name="Existing Folder"]'),
    ).toHaveCount(1);

    // Test that folder state (open/closed) is preserved during rename.
    await page.locator('[data-canvas-folder-name="Renamed Folder"]').click();
    // The Collapsible.Trigger (chevron button) always carries aria-expanded.
    const folderToggle = page.getByRole('button', {
      name: /Renamed Folder folder/,
    });
    const ariaExpandedBefore = await folderToggle.getAttribute('aria-expanded');

    await page.locator('[data-canvas-folder-name="Renamed Folder"]').hover();
    await page
      .locator('[data-canvas-folder-name="Renamed Folder"]')
      .getByRole('button', { name: 'Menu' })
      .click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const textField5 = page.getByTestId('canvas-folder-rename-input');
    await expect(textField5).toBeVisible();
    await textField5.press('Escape');

    await expect(folderToggle).toHaveAttribute(
      'aria-expanded',
      ariaExpandedBefore!,
    );
  });

  test('Folder deletion', async ({ page, drupal, canvas }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.createCanvas();
    await canvas.openLibraryPanel();

    await page
      .locator('[data-testid="canvas-library-components-tab-select"]')
      .click();
    await expect(
      page.locator(
        '[data-testid="canvas-library-components-tab-select"][aria-selected="true"]',
      ),
    ).toBeVisible();

    // Create an empty test folder for deletion in Library tab.
    await canvas.addFolder('Empty Folder To Delete');

    // Successfully delete an empty folder.
    await canvas.deleteFolder('Empty Folder To Delete');

    // Attempt to delete a folder containing components and
    // verify deletion is disabled.
    // Find a folder that contains components.
    const folderWithComponents = page.locator(
      '[data-canvas-folder-name="Atom/Text"]',
    );
    await expect(folderWithComponents).toBeAttached();
    await folderWithComponents.hover();
    await folderWithComponents.getByRole('button', { name: 'Menu' }).click();
    // The delete folder menu item should be present and disabled.
    const deleteMenuItem = page.getByRole('menuitem', {
      name: 'Delete folder',
    });
    await expect(deleteMenuItem).toBeVisible();
    await expect(deleteMenuItem).toBeDisabled();
    // Close the menu by pressing Escape.
    await page.keyboard.press('Escape');
  });

  test('Folder drag and drop reordering', async ({ page, drupal, canvas }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.createCanvas();
    await canvas.openLibraryPanel();

    // Helper to get current folder order.
    const getFolderOrder = async (): Promise<string[]> => {
      const folderElements = await page
        .locator('[data-canvas-folder-name]')
        .all();
      return await Promise.all(
        folderElements.map(async (element) => {
          return (await element.getAttribute('data-canvas-folder-name')) || '';
        }),
      );
    };

    // Start on the Components tab.
    await expect(
      page.locator(
        '[data-testid="canvas-library-components-tab-select"][aria-selected="true"]',
      ),
    ).toBeVisible();

    // Create two test folders for drag and drop testing.
    await canvas.addFolder('Drag Test Folder A');
    await canvas.addFolder('Drag Test Folder B');

    // Get initial folder order.
    const initialOrder = await getFolderOrder();
    expect(initialOrder[0]).toBe('Drag Test Folder B');
    expect(initialOrder[1]).toBe('Drag Test Folder A');

    // Get the source folder (A is first, we'll drag it to B's position).
    const sourceFolder = page.locator(
      '[data-canvas-folder-name="Drag Test Folder A"]',
    );
    // Get the target folder.
    const targetFolder = page.locator(
      '[data-canvas-folder-name="Drag Test Folder B"]',
    );

    await expect(sourceFolder).toBeVisible();
    await expect(targetFolder).toBeVisible();

    // Get bounding boxes for drag coordinates.
    const sourceBox = (await sourceFolder.boundingBox())!;
    const targetBox = (await targetFolder.boundingBox())!;

    // Calculate center positions.
    const sourceX = sourceBox.x + sourceBox.width / 2;
    const sourceY = sourceBox.y + sourceBox.height / 2;
    const targetX = targetBox.x + targetBox.width / 2;
    const targetY = targetBox.y + targetBox.height / 2;

    // Perform manual drag for dnd-kit compatibility.
    // dnd-kit uses PointerSensor with 3px activation distance.
    await page.mouse.move(sourceX, sourceY);
    await page.mouse.down();
    // Move past activation distance.
    await page.mouse.move(sourceX, sourceY + 10, { steps: 5 });
    // Move to target.
    await page.mouse.move(targetX, targetY, { steps: 10 });
    await page.mouse.up();

    // Wait for the folder order to actually change.
    await expect(async () => {
      const currentOrder = await getFolderOrder();
      expect(currentOrder[0]).toBe('Drag Test Folder A');
    }).toPass({ timeout: 10000 });

    // Verify the order has changed(A moved to B's position, so B is now first).
    const newOrder = await getFolderOrder();
    expect(newOrder[0]).toBe('Drag Test Folder A');
    expect(newOrder[1]).toBe('Drag Test Folder B');
  });

  // Assertions are made in the helper functions.
  // eslint-disable-next-line playwright/expect-expect
  test('Component drag and drop between folders and uncategorized list', async ({
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.createCanvas();
    await canvas.openCodePanel();
    await canvas.addFolder('1337 Code');
    await canvas.addFolder('Suboptimal Code');

    const code = await readFile(
      'tests/fixtures/code_components/page-elements/PageTitle.jsx',
      'utf-8',
    );
    await canvas.createCodeComponent('One', code);
    await canvas.createCodeComponent('Two', code);
    await canvas.createCodeComponent('Three', code);

    await canvas.moveComponentIntoFolder('One', '1337 Code');
    await canvas.moveComponentOutOfFolder('One');
    await canvas.moveComponentIntoFolder('One', 'Suboptimal Code');
    await canvas.moveComponentIntoFolder('One', '1337 Code');
    await canvas.moveComponentOutOfFolder('One');
  });

  // Assertions are made in the helper functions.
  // eslint-disable-next-line playwright/expect-expect
  test('moveComponentToLibraryLocation moves code component into folder', async ({
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.createCanvas();
    await canvas.openCodePanel();
    await canvas.addFolder('Library Location Target');

    const code = await readFile(
      'tests/fixtures/code_components/page-elements/PageTitle.jsx',
      'utf-8',
    );
    await canvas.createCodeComponent('LocationTest', code);

    await canvas.moveComponentToLibraryLocation(
      'LocationTest',
      'Library Location Target',
    );
  });

  test('Folder assignment remains correct after deleting a code component from a shared folder', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.createCanvas();

    // Create a code component and expose it.
    await canvas.openCodePanel();
    const code = await readFile(
      'tests/fixtures/code_components/page-elements/PageTitle.jsx',
      'utf-8',
    );
    await canvas.createCodeComponent('test03', code);

    await canvas.addFolder('Folder1');
    await canvas.moveComponentIntoFolder('test03', 'Folder1');

    // Verify the code component is in the folder before reload.
    await canvas.expandFolder('Folder1');
    await expect(
      page
        .locator('[data-canvas-folder-name="Folder1"]')
        .locator('..')
        .locator('[data-canvas-name="test03"]'),
    ).toBeVisible();

    await page.reload();

    // Verify the code component is still in the folder after reload.
    await canvas.expandFolder('Folder1');
    await expect(
      page
        .locator('[data-canvas-folder-name="Folder1"]')
        .locator('..')
        .locator('[data-canvas-name="test03"]'),
    ).toBeVisible();

    // Delete the code component from within the folder.
    const componentInFolder = page
      .locator('[data-canvas-folder-name="Folder1"]')
      .locator('..')
      .locator('[data-canvas-name="test03"]');
    await expect(componentInFolder).toBeVisible();
    await componentInFolder.hover();
    await componentInFolder
      .getByRole('button', { name: 'Open contextual menu' })
      .click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    // Confirm deletion in the dialog.
    await page.getByRole('button', { name: 'Delete' }).click();
    // Wait for the component to disappear from the folder.
    await expect(componentInFolder).not.toBeAttached();

    // Verify the deleted code component is no longer in the folder.
    await expect(
      page
        .locator('[data-canvas-folder-name="Folder1"]')
        .locator('..')
        .locator('[data-canvas-name="test03"]'),
    ).not.toBeAttached();

    const newCode = await readFile(
      'tests/fixtures/code_components/page-elements/PageTitle.jsx',
      'utf-8',
    );
    await canvas.createCodeComponent('test04', newCode);
    await canvas.moveComponentIntoFolder('test04', 'Folder1');
    // Verify the new code component is correctly placed in Folder1.
    await expect(
      page
        .locator('[data-canvas-folder-name="Folder1"]')
        .locator('..')
        .locator('[data-canvas-name="test04"]'),
    ).toBeVisible();
  });
});
