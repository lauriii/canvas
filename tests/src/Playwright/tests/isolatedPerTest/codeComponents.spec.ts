import { readFile } from 'fs/promises';
import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Response } from '@playwright/test';

// @cspell:ignore DeleteGate deletegate

test.describe('Code Components', () => {
  test('Publishing does not cause an auto-save conflict', async ({
    page,
    canvas,
    drupal,
  }) => {
    const conflictWarning = page.getByText(/Your latest change was not saved/);
    const isCodeComponentAutoSave = (response: Response) =>
      response.request().method() === 'PATCH' &&
      response.url().includes('/config/auto-save/js_component/');
    const autoSaveStatuses: number[] = [];
    page.on('response', (response) => {
      if (isCodeComponentAutoSave(response)) {
        autoSaveStatuses.push(response.status());
      }
    });

    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    const code = await readFile(
      'tests/fixtures/code_components/page-elements/PageTitle.jsx',
      'utf-8',
    );
    await canvas.createCodeComponent('PublishConflict', code);
    await canvas.publishAllChanges(['PublishConflict', 'Global CSS']);

    // Wait longer than the auto-save debounce. There are no changes to save.
    autoSaveStatuses.length = 0;
    await page.waitForTimeout(3_000);
    expect(autoSaveStatuses).toEqual([]);
    await expect(conflictWarning).toBeHidden();

    // The next edit must use the auto-save data from after the publish.
    await page.keyboard.press('Escape');
    const nextAutoSave = page.waitForResponse(isCodeComponentAutoSave);
    await page
      .locator(
        '[data-testid="canvas-code-editor-main-panel"] div[role="textbox"]',
      )
      .click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n// An edit after the publish.');
    expect((await nextAutoSave).status()).toBe(200);
    await expect(conflictWarning).toBeHidden();
  });

  test('Delete gate', async ({ page, canvas, drupal }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());

    const code = await readFile(
      'tests/fixtures/code_components/page-elements/PageTitle.jsx',
      'utf-8',
    );
    await canvas.createCodeComponent('DeleteGate', code);
    await canvas.publishAllChanges(['DeleteGate', 'Global CSS']);
    await canvas.saveCodeComponent('js.deletegate');
    await canvas.addComponent({ id: 'js.deletegate' }, { hasInputs: false });

    // "Remove from components" is in Build's Library. Its gate reads the
    // layout of the page just left.
    await canvas.openBuildLibraryPanel();
    const libraryItem = page
      .getByTestId('canvas-primary-panel')
      .locator('[data-canvas-name="DeleteGate"]');

    // Component is in the draft layout — "Remove from components" is blocked.
    await libraryItem.hover();
    await libraryItem.getByLabel('Open contextual menu').click();
    await page
      .getByRole('menuitem', { name: 'Remove from components' })
      .click();
    await expect(page.getByText('Component in use')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();

    await canvas.publishAllChanges();

    // Remove the instance on the page, and demote the component back to
    // internal.
    await page.getByRole('radio', { name: 'Edit' }).click();
    await canvas.waitForEditorUi();
    await canvas.deleteComponent('js.deletegate');

    await canvas.openBuildLibraryPanel();
    await libraryItem.hover();
    await libraryItem.getByLabel('Open contextual menu').click();
    await page
      .getByRole('menuitem', { name: 'Remove from components' })
      .click();
    await expect(
      page.getByRole('dialog', { name: 'Remove from components' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Remove' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Remove from components' }),
    ).toBeHidden();

    await canvas.openCodePanel();

    const codeItem = page
      .getByTestId('canvas-primary-panel')
      .locator('[data-canvas-name="DeleteGate"]');
    await expect(codeItem).toBeVisible();
    await codeItem.hover();
    await codeItem.getByLabel('Open contextual menu').click();

    // The layout removal is unpublished — backend still considers the component
    // in use, so Delete must be disabled.
    await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeDisabled();
    await page.keyboard.press('Escape');

    // Publish the layout removal, then Delete should be enabled.
    await canvas.publishAllChanges();

    await codeItem.hover();
    await codeItem.getByLabel('Open contextual menu').click();
    await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeEnabled();

    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('button', { name: 'Delete' }).click();
    await expect(codeItem).not.toBeAttached();
  });
});
