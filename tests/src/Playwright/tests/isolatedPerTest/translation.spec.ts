import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Page, Route } from '@playwright/test';

/**
 * Tests Canvas translation behavior.
 */

test.use({
  modules: ['canvas_test_sdc', 'language', 'content_translation'],
});

test.describe('Canvas page language enforcement', () => {
  async function openCanvasPageSettings(page: Page) {
    const canvasPageSettings = page.locator('#edit-settings-canvas-page');
    await expect(canvasPageSettings).toBeAttached();

    const isOpen = (await canvasPageSettings.getAttribute('open')) !== null;
    if (!isOpen) {
      await canvasPageSettings.locator('summary').click();
    }
  }

  test.beforeEach(async ({ drupal, page }) => {
    await drupal.loginAsAdmin();

    // Add French so the content language settings form shows the language
    // configuration section for the Canvas page bundle.
    await page.goto('/admin/config/regional/language/add');
    await page
      .locator('[data-drupal-selector="edit-predefined-langcode"]')
      .selectOption('fr');
    await page
      .locator('[data-drupal-selector="edit-predefined-submit"]')
      .click();
    await page.waitForURL('**/admin/config/regional/language', {
      timeout: 10000,
    });
  });

  test('Canvas page language settings force site default and hide unsupported checkboxes', async ({
    page,
  }) => {
    await page.goto('/admin/config/regional/content-language');

    const entityTypeCheckbox = page.locator(
      'input[name="entity_types[canvas_page]"]',
    );
    await expect(entityTypeCheckbox).toBeVisible();
    await entityTypeCheckbox.check();
    await openCanvasPageSettings(page);

    const bundleTranslatableCheckbox = page.locator(
      'input[name="settings[canvas_page][canvas_page][translatable]"]',
    );
    await expect(bundleTranslatableCheckbox).toBeVisible();
    await bundleTranslatableCheckbox.check();

    const langcodeSelect = page.locator(
      'select[name="settings[canvas_page][canvas_page][settings][language][langcode]"]',
    );
    await expect(langcodeSelect).toBeAttached();
    await expect(langcodeSelect).toBeDisabled();
    await expect(langcodeSelect).toHaveValue('site_default');

    const languageAlterableCheckbox = page.locator(
      'input[name="settings[canvas_page][canvas_page][settings][language][language_alterable]"]',
    );
    await expect(languageAlterableCheckbox).not.toBeAttached();

    const untranslatableFieldsHideCheckbox = page.locator(
      'input[name="settings[canvas_page][canvas_page][settings][content_translation][untranslatable_fields_hide]"]',
    );
    await expect(untranslatableFieldsHideCheckbox).not.toBeAttached();

    const componentsFieldCheckbox = page.locator(
      'input[name="settings[canvas_page][canvas_page][fields][components]"]',
    );
    await expect(componentsFieldCheckbox).toBeAttached();
    // The label text appears both on the field checkbox and in its column
    // group summary, so a bare getByText() violates strict mode.
    await expect(
      page.getByText('Component input values').first(),
    ).toBeVisible();

    const componentsInputsCheckbox = page.locator(
      'input[name="settings[canvas_page][canvas_page][columns][components][inputs]"]',
    );
    await expect(componentsInputsCheckbox).not.toBeAttached();

    const componentsTreeCheckbox = page.locator(
      'input[name="settings[canvas_page][canvas_page][columns][components][tree]"]',
    );
    await expect(componentsTreeCheckbox).not.toBeAttached();

    await page.locator('[data-drupal-selector="edit-submit"]').click();
    await page.waitForURL('**/admin/config/regional/content-language', {
      timeout: 10000,
    });

    // Reload the page to confirm persisted values are coming from saved config,
    // not merely from post-submit form state.
    await page.goto('/admin/config/regional/content-language');

    await expect(bundleTranslatableCheckbox).toBeChecked();

    await expect(langcodeSelect).toBeAttached();
    await expect(langcodeSelect).toBeDisabled();
    await expect(langcodeSelect).toHaveValue('site_default');
    await expect(languageAlterableCheckbox).not.toBeAttached();
    await expect(untranslatableFieldsHideCheckbox).not.toBeAttached();

    await expect(componentsFieldCheckbox).toBeAttached();
    await expect(componentsInputsCheckbox).not.toBeAttached();
    await expect(componentsTreeCheckbox).not.toBeAttached();
  });

  test('No language selector is shown in the Canvas page sidebar form', async ({
    page,
    canvas,
  }) => {
    await page.goto('/admin/config/regional/content-language');
    await page.locator('input[name="entity_types[canvas_page]"]').check();
    await openCanvasPageSettings(page);
    await page
      .locator('input[name="settings[canvas_page][canvas_page][translatable]"]')
      .check();
    await page.locator('[data-drupal-selector="edit-submit"]').click();
    await page.waitForURL('**/admin/config/regional/content-language', {
      timeout: 10000,
    });

    const canvasPage = await canvas.createCanvas();
    await page.goto(`/canvas/editor/canvas_page/${canvasPage.entity_id}`);
    await canvas.waitForEditorUi();

    const pageDataPanel = page.getByTestId(
      'canvas-contextual-panel--page-data',
    );
    await expect(pageDataPanel).toBeVisible();

    await expect(
      pageDataPanel.locator('[data-drupal-selector="edit-langcode-0-value"]'),
    ).not.toBeAttached();
  });
});

/**
 * Locks the structure of every region in a layout API response's capabilities.
 *
 * A non-default translation's layout responses lock the structure of an
 * exposed slot whose layout all translations share, and deny removing and
 * duplicating its components.
 */
async function lockStructure(route: Route): Promise<void> {
  const response = await route.fetch();
  const json = await response.json();
  if (json?.capabilities) {
    for (const region of Object.values<{ structure: boolean }>(
      json.capabilities.regions,
    )) {
      region.structure = false;
    }
    for (const node of Object.values<{ remove: boolean; duplicate: boolean }>(
      json.capabilities.nodes,
    )) {
      node.remove = false;
      node.duplicate = false;
    }
  }
  await route.fulfill({ response, json });
}

test.describe('Layout shared by all languages', () => {
  test('A region whose structure the layout API locks only allows input edits', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.loginAsAdmin();
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: 'sdc.canvas_test_sdc.my-hero' });
    // Stand in for a translation, as setting one up takes the content
    // template and slot field setup of the per-content kernel tests.
    await page.route('**/canvas/api/v0/layout/**', lockStructure);
    await page.reload();
    await canvas.waitForEditorUi();

    await canvas.openLayersPanel();
    await expect(page.getByTestId('canvas-layers-structure-locked')).toHaveText(
      /is shared by all languages\. Change it in English\./,
    );
    // The layer and the preview overlay cannot be dragged.
    const heroRow = page.getByRole('treeitem', { name: /Hero/ });
    await expect(heroRow).toHaveAttribute('aria-roledescription', 'Component');
    await expect(
      heroRow.getByTestId('canvas-layer-structure-locked'),
    ).toBeVisible();
    await expect(
      page.locator(
        '#canvasPreviewOverlay [data-canvas-component-id="sdc.canvas_test_sdc.my-hero"]',
      ),
    ).toHaveAttribute('aria-disabled', 'true');
    // The context menu offers no structure change.
    await heroRow.hover();
    await heroRow.getByLabel('Open contextual menu').click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
    for (const name of ['Duplicate', 'Paste', 'Move', 'Delete']) {
      await expect(menu.getByRole('menuitem', { name })).toHaveCount(0);
    }
    await page.keyboard.press('Escape');
    // Nothing can be inserted from the Library.
    await canvas.openLibraryPanel();
    const libraryItem = page
      .getByTestId('canvas-primary-panel')
      .locator(
        '[data-canvas-type="component"][data-canvas-component-id="sdc.canvas_test_sdc.heading"]',
      );
    await libraryItem.hover();
    await libraryItem.getByLabel('Open contextual menu').click();
    await expect(
      page.getByRole('menuitem', {
        name: 'Insert (the layout is shared by all languages)',
      }),
    ).toBeDisabled();
    await page.keyboard.press('Escape');

    // Inputs stay editable.
    await canvas.clickPreviewComponent('sdc.canvas_test_sdc.my-hero');
    await canvas.editComponentProp('heading', 'Translated heading');
    await canvas.testInPreviewFrame(
      '[data-component-id="canvas_test_sdc:my-hero"] h1',
      async (h1) => {
        await expect(h1).toContainText('Translated heading');
      },
    );
  });
});
