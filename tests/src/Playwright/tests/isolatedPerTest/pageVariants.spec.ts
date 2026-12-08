import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Page } from '@playwright/test';

/**
 * Tests the page variant editing flow.
 *
 * Page variants are called "page templates" in the UI. Covers creating one in
 * the Templates panel's "Page templates" section, opening it in the editor by clicking it, the
 * "Page content" marker placeholder and its delete protection, editing the
 * variant's tree, publishing, and selecting the variant for a page through
 * the Page data form's collapsed "Page template" section.
 */

test.use({ modules: ['canvas_test_sdc'], enableTestExtensions: true });

/**
 * Opens the Templates panel, switching to Build first when on a page.
 *
 * Templates are a Build tool: the side menu only has them on Build routes.
 */
async function openTemplatesPanel(page: Page) {
  const sideMenu = page.getByTestId('canvas-side-menu');
  await expect(sideMenu).toBeVisible();
  const templates = sideMenu.getByRole('button', { name: 'Templates' });
  if (!(await templates.isVisible())) {
    await page.getByRole('radio', { name: 'Build' }).click();
  }
  await templates.click();
}

/**
 * Creates a page variant labeled "Marketing" through the Templates panel.
 */
async function createMarketingVariant(page: Page) {
  await openTemplatesPanel(page);
  await page.getByTestId('canvas-page-variant-new-button').click();
  await page.getByTestId('canvas-page-variant-label-input').fill('Marketing');
  await page.getByRole('button', { name: 'Create template' }).click();
  await expect(page.getByTestId('canvas-page-variant-marketing')).toBeVisible();
}

async function openVariantMenu(page: Page, id: string) {
  const row = page.getByTestId(`canvas-page-variant-${id}`);
  await row.hover();
  await row.getByLabel('Open contextual menu').click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

function waitForVariantMutation(
  page: Page,
  id: string,
  method: 'PATCH' | 'DELETE',
) {
  return page.waitForResponse(
    (response) =>
      response.url().includes(`/canvas/api/v0/config/page_variant/${id}`) &&
      response.request().method() === method,
  );
}

test.describe('Page variants', () => {
  test('create, edit, and publish a page variant', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    await createMarketingVariant(page);

    // Clicking the variant opens its tree in the editor. The contextual panel
    // stays hidden until a component is selected (variants have no page data),
    // so wait for the editor frame only.
    await page.getByTestId('canvas-page-variant-marketing').click();
    await expect(page).toHaveURL(/\/canvas\/editor\/page_variant\/marketing/);
    await canvas.waitForEditorFrame();

    // The "Page content" marker renders as a visible placeholder. Locate the
    // preview frame directly: testInPreviewFrame() waits for the contextual
    // panel, which variants only show once a component is selected.
    const previewFrame = page
      .locator(
        '[data-testid="canvas-editor-frame-scaling"] iframe[data-test-canvas-content-initialized="true"][data-canvas-swap-active="true"]',
      )
      .contentFrame();
    await expect(
      previewFrame.locator('.canvas--page-content-marker-placeholder'),
    ).toBeAttached();

    // The marker can only be repositioned: its menu offers no Delete,
    // Duplicate, or Copy.
    await canvas.openLayersPanel();
    const markerRow = page.getByRole('treeitem', { name: /Page content/ });
    // The menu trigger only becomes visible when the row is hovered.
    await markerRow.hover();
    await markerRow.getByLabel('Open contextual menu').click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: 'Duplicate' })).toHaveCount(
      0,
    );
    await page.keyboard.press('Escape');

    // Edit the variant: add a component next to the marker, then publish.
    await canvas.openLibraryPanel();
    await canvas.addComponent(
      { id: 'sdc.canvas_test_sdc.heading' },
      { hasInputs: true },
    );
    await canvas.publishAllChanges(['Marketing']);
  });

  test('duplicate a page template', async ({ page, drupal, canvas }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    await createMarketingVariant(page);

    // Disable the source so the copy can be checked to keep its status.
    let menu = await openVariantMenu(page, 'marketing');
    const patch = waitForVariantMutation(page, 'marketing', 'PATCH');
    await menu.getByRole('menuitem', { name: 'Disable' }).click();
    await patch;

    // The source's GET representation carries computed and null-valued keys
    // that the POST validation rejects; the duplicate must not send them.
    const created = page.waitForResponse(
      (response) =>
        response.url().endsWith('/canvas/api/v0/config/page_variant') &&
        response.request().method() === 'POST',
    );
    menu = await openVariantMenu(page, 'marketing');
    await menu.getByRole('menuitem', { name: 'Duplicate' }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    const body = response.request().postDataJSON();
    for (const item of body.component_tree) {
      expect(item).not.toHaveProperty('inputs_resolved');
      for (const value of Object.values(item)) {
        expect(value).not.toBeNull();
      }
    }

    const copy = page.getByTestId('canvas-page-variant-marketing_copy');
    await expect(copy).toContainText('Marketing (copy)');
    await expect(copy.getByText('Disabled')).toBeVisible();
    await expect(page.getByTestId('canvas-error-card')).toHaveCount(0);

    // A rejected duplicate is reported in the panel and can be dismissed.
    await page.route('**/canvas/api/v0/config/page_variant', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({
            status: 422,
            contentType: 'application/json',
            body: JSON.stringify({
              errors: [
                {
                  detail: 'Duplicate rejected.',
                  source: { pointer: 'id' },
                },
              ],
            }),
          })
        : route.fallback(),
    );
    menu = await openVariantMenu(page, 'marketing');
    await menu.getByRole('menuitem', { name: 'Duplicate' }).click();
    const errorCard = page.getByTestId('canvas-error-card');
    await expect(errorCard).toContainText(
      'An unexpected error has occurred while duplicating the page template.',
    );
    await errorCard.getByRole('button', { name: 'Dismiss' }).click();
    await expect(errorCard).toHaveCount(0);
  });

  // Templates are a Build tool, so the Templates panel and a page's Page data
  // form are no longer open together; returning to the page fetches the form
  // again instead.
  // @todo Rewrite this test for the Edit/Build split: change templates in Build, return with "Back to <page>", then check the Page data form.
  test.fixme('refresh the Page data form after page template mutations', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    const canvasPage = await canvas.createCanvas({ title: 'Disable host' });
    await canvas.openCanvas(canvasPage);

    const pageDataForm = page.getByTestId('canvas-page-data-form');
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    const variantSelect = pageDataForm.getByLabel('Page template');
    await expect(variantSelect).toBeVisible();
    await expect(
      variantSelect.locator('option', { hasText: 'Marketing' }),
    ).toHaveCount(0);

    // Creating a template refreshes the form without navigating. Creation
    // collapses the Page template section, so open it again to inspect the
    // refreshed options.
    const formRefreshed = page.waitForResponse(
      async (response) =>
        response
          .url()
          .includes(
            `/canvas/api/v0/form/content-entity/${canvasPage.entity_type}/${canvasPage.entity_id}/default`,
          ) &&
        response.request().method() === 'GET' &&
        response.ok() &&
        (await response.text()).includes('Marketing'),
    );
    await createMarketingVariant(page);
    await formRefreshed;
    const row = page.getByTestId('canvas-page-variant-marketing');
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    await expect(variantSelect).toBeVisible();
    await expect(
      variantSelect.locator('option', { hasText: 'Marketing' }),
    ).toHaveCount(1);

    const selectionSaved = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        response.request().method() === 'POST' &&
        (response.request().postData() ?? '').includes('marketing'),
    );
    await variantSelect.selectOption('marketing');
    await selectionSaved;

    // Disable the variant from its row menu. The row and the already-open
    // page form update without navigating away. Its pending selection is
    // reset and saved so the page remains publishable.
    const layoutRefreshed = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        response.request().method() === 'GET',
    );
    let menu = await openVariantMenu(page, 'marketing');
    let patch = waitForVariantMutation(page, 'marketing', 'PATCH');
    await menu.getByRole('menuitem', { name: 'Disable' }).click();
    await patch;
    const refreshedLayout = await layoutRefreshed;
    expect(
      (await refreshedLayout.json()).entity_form_fields,
    ).not.toHaveProperty('page_variant');
    await expect(row.getByText('Disabled')).toBeVisible();
    await expect(
      variantSelect.locator('option', { hasText: 'Marketing' }),
    ).toHaveCount(0);
    await expect(variantSelect).toHaveValue('_none');
    await canvas.publishAllChanges();

    // Re-enabling refreshes the same form and makes the option selectable.
    menu = await openVariantMenu(page, 'marketing');
    patch = waitForVariantMutation(page, 'marketing', 'PATCH');
    await menu.getByRole('menuitem', { name: 'Enable' }).click();
    await patch;
    await expect(row.getByText('Disabled')).toHaveCount(0);
    await expect(
      variantSelect.locator('option', { hasText: 'Marketing' }),
    ).toHaveCount(1);

    // A disabled template remains selected when it was previously published
    // for this page.
    const publishedSelectionSaved = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        response.request().method() === 'POST' &&
        (response.request().postData() ?? '').includes('marketing'),
    );
    await variantSelect.selectOption('marketing');
    await publishedSelectionSaved;
    const publishedFormRefreshed = page.waitForResponse(
      (response) =>
        response
          .url()
          .includes(
            `/canvas/api/v0/form/content-entity/${canvasPage.entity_type}/${canvasPage.entity_id}/default`,
          ) &&
        response.request().method() === 'GET' &&
        response.ok(),
    );
    await canvas.publishAllChanges();
    await publishedFormRefreshed;
    await page.getByLabel('Close').click();
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    await expect(variantSelect).toHaveValue('marketing');

    menu = await openVariantMenu(page, 'marketing');
    patch = waitForVariantMutation(page, 'marketing', 'PATCH');
    await menu.getByRole('menuitem', { name: 'Disable' }).click();
    await patch;
    await expect(row.getByText('Disabled')).toBeVisible();
    await expect(
      variantSelect.locator('option', { hasText: 'Marketing' }),
    ).toHaveCount(1);
    await expect(variantSelect).toHaveValue('marketing');

    // Deleting the selected template removes it and restores Site default.
    menu = await openVariantMenu(page, 'marketing');
    await menu.getByRole('menuitem', { name: 'Delete' }).click();
    const deleted = waitForVariantMutation(page, 'marketing', 'DELETE');
    await page.getByRole('button', { name: 'Delete template' }).click();
    await deleted;
    await expect(row).toHaveCount(0);
    await expect(
      variantSelect.locator('option', { hasText: 'Marketing' }),
    ).toHaveCount(0);
    await expect(variantSelect).toHaveValue('_none');
  });

  test('re-enabling a template revalidates a pending page selection', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    const canvasPage = await canvas.createCanvas({
      title: 'Re-enable selection host',
    });
    await canvas.openCanvas(canvasPage);
    await createMarketingVariant(page);
    await canvas.openCanvas(canvasPage);

    const pageDataForm = page.getByTestId('canvas-page-data-form');
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    const variantSelect = pageDataForm.getByLabel('Page template');
    await expect(
      variantSelect.locator('option', { hasText: 'Marketing' }),
    ).toHaveCount(1);

    let menu = await openVariantMenu(page, 'marketing');
    let patch = waitForVariantMutation(page, 'marketing', 'PATCH');
    await menu.getByRole('menuitem', { name: 'Disable' }).click();
    await patch;
    await expect(
      variantSelect.locator('option', { hasText: 'Marketing' }),
    ).toHaveCount(0);

    // Reproduce a stale browser form by restoring the option in the DOM. The
    // backend rejects this selection while the template is disabled and keeps
    // its form violation with the page's auto-save.
    await variantSelect.evaluate((select) => {
      const staleOption = document.createElement('option');
      staleOption.value = 'marketing';
      staleOption.textContent = 'Marketing';
      select.append(staleOption);
    });
    const invalidSelectionSaved = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        response.request().method() === 'POST' &&
        (response.request().postData() ?? '').includes('marketing'),
    );
    await variantSelect.selectOption('marketing');
    await invalidSelectionSaved;

    // Enabling the template reprocesses the pending selection against the new
    // options. Publishing then succeeds without another page-data edit.
    const revalidatedSelection = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        response.request().method() === 'POST' &&
        (response.request().postData() ?? '').includes('marketing'),
    );
    menu = await openVariantMenu(page, 'marketing');
    patch = waitForVariantMutation(page, 'marketing', 'PATCH');
    await menu.getByRole('menuitem', { name: 'Enable' }).click();
    await patch;
    await revalidatedSelection;
    await canvas.publishAllChanges();

    await page.reload();
    await canvas.waitForEditorUi();
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    await expect(variantSelect).toHaveValue('marketing');
  });

  test('select a page variant for a page', async ({ page, drupal, canvas }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    const canvasPage = await canvas.createCanvas({ title: 'Variant host' });
    await canvas.openCanvas(canvasPage);
    await createMarketingVariant(page);
    // Reload the page editor so the Page data form's variant options include
    // the variant that was just created.
    await canvas.openCanvas(canvasPage);

    // Select the variant inside the Page data form's collapsed "Page
    // template" section.
    const pageDataForm = page.getByTestId('canvas-page-data-form');
    // Element locator, not getByRole: the Drupal summary inside the trigger
    // also exposes role=button with the same name.
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    const variantSelect = pageDataForm.getByLabel('Page template');
    await expect(variantSelect).toBeVisible();
    // Wait for the auto-save POST that actually carries the new selection:
    // preview posts queue, so an earlier in-flight POST (without the value)
    // must not satisfy the wait.
    const autoSave = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        response.request().method() === 'POST' &&
        (response.request().postData() ?? '').includes('marketing'),
    );
    await variantSelect.selectOption({ label: 'Marketing' });
    await autoSave;

    // After a reload, the layout reports the resolved variant. Its locked row
    // in the Layers panel offers to jump to editing it.
    await page.reload();
    await canvas.waitForEditorUi();
    await canvas.openLayersPanel();
    const variantLayer = page.getByTestId('canvas-page-variant-layer');
    const variantRow = variantLayer.getByText('Marketing');
    await expect(variantRow).toBeVisible();
    await variantRow.click();
    await expect(
      page.getByText(
        'This comes from the Marketing page template, which every page that uses it shares.',
      ),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Edit Marketing page template' })
      .click();
    await expect(page).toHaveURL(/\/canvas\/editor\/page_variant\/marketing/);
  });

  test('page template form state follows SPA page navigation', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    const defaultPage = await canvas.createCanvas({
      title: 'Default template page',
    });
    const defaultPageAutoSave = page.waitForResponse(
      (response) =>
        response
          .url()
          .includes(
            `/canvas/api/v0/layout/canvas_page/${defaultPage.entity_id}`,
          ) &&
        response.request().method() === 'POST' &&
        response.ok() &&
        (response.request().postData() ?? '').includes(
          '/default-template-page',
        ),
    );
    await page
      .locator('[data-drupal-selector="edit-path-0-alias"]')
      .fill('/default-template-page');
    await defaultPageAutoSave;
    const marketingPage = await canvas.createCanvas({
      title: 'Marketing template page',
    });
    const marketingPageAutoSave = page.waitForResponse(
      (response) =>
        response
          .url()
          .includes(
            `/canvas/api/v0/layout/canvas_page/${marketingPage.entity_id}`,
          ) &&
        response.request().method() === 'POST' &&
        response.ok() &&
        (response.request().postData() ?? '').includes(
          '/marketing-template-page',
        ),
    );
    await page
      .locator('[data-drupal-selector="edit-path-0-alias"]')
      .fill('/marketing-template-page');
    await marketingPageAutoSave;

    await createMarketingVariant(page);
    await canvas.openCanvas(marketingPage);

    const openPageTemplateSelect = async () => {
      const pageDataForm = page.getByTestId('canvas-page-data-form');
      const select = pageDataForm.getByLabel('Page template');
      await pageDataForm
        .locator('button')
        .filter({ hasText: 'Page template' })
        .click();
      await expect(select).toBeVisible();
      return select;
    };

    let variantSelect = await openPageTemplateSelect();
    const marketingAutoSave = page.waitForResponse(
      (response) =>
        response
          .url()
          .includes(
            `/canvas/api/v0/layout/canvas_page/${marketingPage.entity_id}`,
          ) &&
        response.request().method() === 'POST' &&
        response.ok() &&
        (response.request().postData() ?? '').includes('marketing'),
    );
    const pendingChangesRefreshed = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/auto-saves/pending') &&
        response.request().method() === 'GET' &&
        [200, 409].includes(response.status()),
    );
    await variantSelect.selectOption({ label: 'Marketing' });
    await marketingAutoSave;
    await pendingChangesRefreshed;
    await canvas.publishAllChanges();

    // Navigate to the default page without reloading the application. Its
    // template field must not retain the Marketing page's form state.
    await canvas.openPagesPanel();
    await page
      .getByText('Default template page /default-template-page')
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/canvas/editor/canvas_page/${defaultPage.entity_id}$`),
    );
    variantSelect = await openPageTemplateSelect();
    await expect(variantSelect).toHaveValue('_none');

    // Switching in both directions must always show the routed page's value.
    await page
      .getByText('Marketing template page /marketing-template-page')
      .click();
    variantSelect = await openPageTemplateSelect();
    await expect(variantSelect).toHaveValue('marketing');
    await page
      .getByText('Default template page /default-template-page')
      .click();
    variantSelect = await openPageTemplateSelect();
    await expect(variantSelect).toHaveValue('_none');

    // Changing another field must submit this page's template selection, not
    // the value retained from the page visited immediately before it.
    const defaultTitleAutoSave = page.waitForRequest(
      (request) =>
        request.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        request.method() === 'POST' &&
        (request.postData() ?? '').includes('Renamed default template page'),
    );
    await page.getByLabel('Title').fill('Renamed default template page');
    const defaultTitleFields = (await defaultTitleAutoSave).postDataJSON()
      .entity_form_fields;
    expect(
      Object.entries(defaultTitleFields)
        .filter(([key]) => key.startsWith('page_variant'))
        .map(([, value]) => value),
    ).not.toContain('marketing');

    // A page created through the SPA starts with the site default even when
    // the previously visited page had an explicit selection.
    await page
      .getByText('Marketing template page /marketing-template-page')
      .click();
    await page.getByTestId('canvas-navigation-button').click();
    await page.getByTestId('canvas-navigation-new-button').click();
    await page.getByTestId('canvas-navigation-new-page-button').click();
    await canvas.waitForEditorUi();
    variantSelect = await openPageTemplateSelect();
    await expect(variantSelect).toHaveValue('_none');

    const newPageTitleAutoSave = page.waitForRequest(
      (request) =>
        request.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        request.method() === 'POST' &&
        (request.postData() ?? '').includes('Fresh default template page'),
    );
    await page.getByLabel('Title').fill('Fresh default template page');
    const newPageTitleFields = (await newPageTitleAutoSave).postDataJSON()
      .entity_form_fields;
    expect(
      Object.entries(newPageTitleFields)
        .filter(([key]) => key.startsWith('page_variant'))
        .map(([, value]) => value),
    ).not.toContain('marketing');
  });

  test('selecting and clearing a page template updates the preview before publishing', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    const canvasPage = await canvas.createCanvas({
      title: 'Variant preview host',
    });
    await canvas.openCanvas(canvasPage);

    // Give the variant a distinctive heading so its chrome is recognizable when
    // it wraps a page's content.
    await createMarketingVariant(page);
    await page.getByTestId('canvas-page-variant-marketing').click();
    await expect(page).toHaveURL(/\/canvas\/editor\/page_variant\/marketing/);
    await canvas.waitForEditorFrame();
    await canvas.openLibraryPanel();
    await canvas.addComponent(
      { id: 'sdc.canvas_test_sdc.heading' },
      { hasInputs: true },
    );
    await canvas.editComponentProp('text', 'MarketingChrome');
    await canvas.publishAllChanges(['Marketing']);

    // Reopen the page. It still uses the default template, so the variant's
    // chrome is absent from the preview.
    await canvas.openCanvas(canvasPage);
    await canvas.waitForEditorFrame();
    const previewFrame = page
      .locator(
        '[data-testid="canvas-editor-frame-scaling"] iframe[data-test-canvas-content-initialized="true"][data-canvas-swap-active="true"]',
      )
      .contentFrame();
    await expect(previewFrame.getByText('MarketingChrome')).toHaveCount(0);

    // Select the variant for the page through the Page data form.
    const pageDataForm = page.getByTestId('canvas-page-data-form');
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    const variantSelect = pageDataForm.getByLabel('Page template');
    await expect(variantSelect).toBeVisible();
    const autoSave = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        response.request().method() === 'POST' &&
        (response.request().postData() ?? '').includes('marketing'),
    );
    await variantSelect.selectOption({ label: 'Marketing' });
    await autoSave;

    // Reopen the page so the preview iframe finalizes. It now renders the page
    // through the pending (auto-saved, unpublished) template selection, so the
    // variant's chrome appears — before the selection is published.
    await canvas.openCanvas(canvasPage);
    await canvas.waitForEditorFrame();
    await expect(previewFrame.getByText('MarketingChrome')).toBeVisible();
    await canvas.publishAllChanges();
    await canvas.openCanvas(canvasPage);
    await canvas.waitForEditorFrame();

    // Clear the explicit selection. The normalized NULL value must reach the
    // backend so it clears the field and resolves the site default again.
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    await expect(variantSelect).toBeVisible();
    const defaultAutoSave = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        response.request().method() === 'POST' &&
        Object.prototype.hasOwnProperty.call(
          response.request().postDataJSON().entity_form_fields,
          'page_variant',
        ) &&
        response.request().postDataJSON().entity_form_fields.page_variant ===
          null,
    );
    await variantSelect.selectOption({ label: 'Site default' });
    await defaultAutoSave;
    await expect(previewFrame.getByText('MarketingChrome')).toHaveCount(0);

    await canvas.publishAllChanges();
    await page.reload();
    await canvas.waitForEditorUi();
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    await expect(variantSelect).toHaveValue('_none');
  });

  test('changing the site default updates an inherited page preview', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    const canvasPage = await canvas.createCanvas({
      title: 'Site default preview host',
    });
    await canvas.openCanvas(canvasPage);

    // Publish recognizable chrome on a template that is not yet the default.
    await createMarketingVariant(page);
    await page.getByTestId('canvas-page-variant-marketing').click();
    await expect(page).toHaveURL(/\/canvas\/editor\/page_variant\/marketing/);
    await canvas.waitForEditorFrame();
    await canvas.openLibraryPanel();
    await canvas.addComponent(
      { id: 'sdc.canvas_test_sdc.heading' },
      { hasInputs: true },
    );
    await canvas.editComponentProp('text', 'DefaultChrome');
    await canvas.publishAllChanges(['Marketing']);

    // This page inherits the site default, which does not yet use Marketing.
    await canvas.openCanvas(canvasPage);
    await canvas.waitForEditorFrame();
    const previewFrame = page
      .locator(
        '[data-testid="canvas-editor-frame-scaling"] iframe[data-test-canvas-content-initialized="true"][data-canvas-swap-active="true"]',
      )
      .contentFrame();
    await expect(previewFrame.getByText('DefaultChrome')).toHaveCount(0);

    // Change the global default in Build, then go back to the page.
    await openTemplatesPanel(page);
    const row = page.getByTestId('canvas-page-variant-marketing');
    await row.hover();
    await row.getByLabel('Open contextual menu').click();
    const settingSaved = page.waitForResponse(
      (response) =>
        response
          .url()
          .includes('/canvas/api/v0/settings/default-page-variant') &&
        response.request().method() === 'PATCH',
    );
    await page.getByRole('menuitem', { name: 'Set as default' }).click();
    await settingSaved;
    const layoutRefreshed = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        response.request().method() === 'GET',
    );
    await page
      .getByTestId('canvas-build-bar')
      .getByRole('button', { name: 'Back to Site default preview host' })
      .click();
    const layoutResponse = await layoutRefreshed;
    expect((await layoutResponse.json()).resolvedPageVariant).toBe('marketing');

    // The page renders through the new default.
    await canvas.waitForEditorFrame();
    await expect(previewFrame.getByText('DefaultChrome')).toBeVisible();
  });

  test('the variant layer is not a link for users without variant permission', async ({
    page,
    drupal,
    canvas,
  }) => {
    // As an administrator, create a page, give it a Marketing template, and
    // publish that per-page selection so the page resolves to the template for
    // any viewer. A per-page selection (rather than the site default) keeps the
    // login and logout pages rendering normally for the user switch below.
    await drupal.loginAsAdmin();
    const canvasPage = await canvas.createCanvas({ title: 'No perms host' });
    await canvas.openCanvas(canvasPage);
    await createMarketingVariant(page);
    // Reopen the page so the Page data form's options include the new template.
    await canvas.openCanvas(canvasPage);
    const pageDataForm = page.getByTestId('canvas-page-data-form');
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    const variantSelect = pageDataForm.getByLabel('Page template');
    await expect(variantSelect).toBeVisible();
    const autoSave = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        response.request().method() === 'POST' &&
        (response.request().postData() ?? '').includes('marketing'),
    );
    await variantSelect.selectOption({ label: 'Marketing' });
    await autoSave;
    await canvas.publishAllChanges();

    // A user with only "edit canvas_page" lacks "administer page template".
    await drupal.createRole({ name: 'canvas_no_variant_perms' });
    await drupal.addPermissions({
      role: 'canvas_no_variant_perms',
      permissions: ['edit canvas_page'],
    });
    const user = {
      email: 'novariantperms@example.com',
      // cspell:disable-next-line
      username: 'novariantperms',
      password: 'superstrongpassword1337',
      roles: ['canvas_no_variant_perms'],
    };
    await drupal.createUser(user);
    await drupal.logout();
    await drupal.login(user);

    // The page resolves to the selected template, so the layer row renders, but
    // without the permission it must be a plain label (not a link into the
    // 403-guarded template editor) and must not expose the machine name.
    await canvas.openCanvas(canvasPage);
    await canvas.waitForEditorUi();
    await canvas.openLayersPanel();
    const variantLayer = page.getByTestId('canvas-page-variant-layer');
    await expect(variantLayer).toBeVisible();
    await expect(variantLayer.getByText('Page template')).toBeVisible();
    await expect(variantLayer.getByText('marketing')).toHaveCount(0);
    // Non-navigating: the row is not wrapped in an anchor.
    await expect(variantLayer.locator('a')).toHaveCount(0);
    // Clicking must not navigate into the variant editor (which would 403 and
    // replace the editor with the error boundary). It explains the lock.
    await variantLayer.getByText('Page template').click();
    await expect(
      page.getByText(
        'This comes from the page template, which every page that uses it shares. Ask a site builder to change it.',
      ),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /^Edit .* page template$/ }),
    ).toHaveCount(0);
    await expect(page).not.toHaveURL(/\/canvas\/editor\/page_variant\//);
    // The page settings form offers the same jump; it is gated the same way.
    await expect(page.getByTestId('canvas-page-template-edit')).toHaveCount(0);
  });

  test('the Edit template link opens the currently selected template', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    const canvasPage = await canvas.createCanvas({ title: 'Edit link host' });
    await canvas.openCanvas(canvasPage);

    // Two variants: one is saved on the page, another is selected but unsaved.
    await createMarketingVariant(page);
    // Remount the Templates panel (toggle to Pages and back) before creating a
    // second variant: the list can get stuck with an already-fulfilled cache.
    await page
      .getByTestId('canvas-side-menu')
      .getByRole('button', { name: 'Pages' })
      .click();
    await openTemplatesPanel(page);
    await page.getByTestId('canvas-page-variant-new-button').click();
    await page.getByTestId('canvas-page-variant-label-input').fill('Landing');
    await page.getByRole('button', { name: 'Create template' }).click();
    await expect(page.getByTestId('canvas-page-variant-landing')).toBeVisible();

    // Save "Marketing" as the page's template so the Edit link is rendered for
    // it, then reload to pick up the server-rendered link.
    await canvas.openCanvas(canvasPage);
    const pageDataForm = page.getByTestId('canvas-page-data-form');
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    const variantSelect = pageDataForm.getByLabel('Page template');
    await expect(variantSelect).toBeVisible();
    const savedMarketing = page.waitForResponse(
      (response) =>
        response.url().includes('/canvas/api/v0/layout/canvas_page/') &&
        response.request().method() === 'POST' &&
        (response.request().postData() ?? '').includes('marketing'),
    );
    await variantSelect.selectOption({ label: 'Marketing' });
    await savedMarketing;
    await canvas.openCanvas(canvasPage);

    // Select "Landing" without saving, then use the Edit template link. It must
    // open the pending selection (Landing), not the saved one (Marketing).
    await pageDataForm
      .locator('button')
      .filter({ hasText: 'Page template' })
      .click();
    await expect(variantSelect).toBeVisible();
    await variantSelect.selectOption({ label: 'Landing' });
    await pageDataForm.getByTestId('canvas-page-template-edit').click();
    await expect(page).toHaveURL(/\/canvas\/editor\/page_variant\/landing/);
  });
});
