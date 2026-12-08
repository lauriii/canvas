import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Response } from '@playwright/test';

test.use({ modules: ['canvas_test_sdc'], enableTestExtensions: true });

// Matches a successful save to the given path that sends the given text.
const isSave =
  (path: string, method: string, body = '') =>
  (r: Response) =>
    r.url().includes(path) &&
    r.request().method() === method &&
    r.status() === 200 &&
    (r.request().postData() ?? '').includes(body);

/**
 * Tests no-code components: synced patterns, listed and placed as components.
 *
 * The vitest and kernel tests cover the edge cases.
 *
 * @see docs/adr/0031-no-code-components-are-synced-patterns.md
 */
test.describe('No-code components', () => {
  test('create a component from a selection, place it, and publish it', async ({
    page,
    drupal,
    canvas,
  }) => {
    const sdcId = 'sdc.canvas_test_sdc.props-slots';
    const sdcName = 'Canvas test SDC with props and slots';
    const heroId = 'sdc.canvas_test_sdc.my-hero';
    const componentName = 'Promo';
    const exampleTitle = 'Example promo title';
    const instanceTitle = 'Title of this promo';
    const primaryPanel = page.getByTestId('canvas-primary-panel');

    await drupal.login({ username: 'editor', password: 'editor' });
    const canvasPage = await canvas.createCanvas();
    await canvas.openCanvas(canvasPage);

    // Create a component from a placed component. It opens in the component
    // editor.
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: sdcId });
    await canvas.openLayersPanel();
    await primaryPanel
      .getByText(sdcName, { exact: true })
      .click({ button: 'right' });
    await page
      .getByRole('menu', { name: `Context menu for ${sdcName}` })
      .getByRole('menuitem', { name: 'Create component' })
      .click();
    const nameInput = page.locator('#noCodeComponentName');
    await nameInput.fill(componentName);
    await nameInput.press('Enter');
    await expect(page).toHaveURL(/\/canvas\/component\//);
    await expect(page.getByTestId('canvas-navigation-button')).toContainText(
      componentName,
    );

    // Define a required "Title" prop. Leaving a field saves the props.
    await page.getByTestId('canvas-contextual-panel--page-data').click();
    const componentPanel = page.getByTestId('canvas-component-panel');
    await componentPanel
      .getByRole('button', { name: 'Add', exact: true })
      .first()
      .click();
    const propForm = componentPanel.locator('[data-testid^="prop-"]').last();
    await propForm.locator('[id^="prop-name-"]').fill('Title');
    await propForm.locator('[id^="prop-required-"]').click();
    const propsSaved = page.waitForResponse(
      isSave('/layout-pattern/', 'POST', exampleTitle),
    );
    await propForm.locator('[id^="prop-example-"]').fill(exampleTitle);
    await propForm.locator('[id^="prop-example-"]').blur();
    await propsSaved;

    // Link the heading to the prop. The component editor previews the prop's
    // example.
    await canvas.clickPreviewComponent(sdcId);
    const linkSaved = page.waitForResponse(isSave('/layout-pattern/', 'PATCH'));
    await page.getByLabel('Link Heading', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Title' }).click();
    await linkSaved;
    await expect(page.getByTestId('linked-field-label-heading')).toHaveText(
      'Title',
    );
    await canvas.testInPreviewFrame(
      '[data-component-id="canvas_test_sdc:props-slots"] h1',
      async (h1) => {
        await expect(h1).toContainText(exampleTitle);
      },
    );

    // Use the empty "The Colophon" slot as a component slot.
    const slotSaved = page.waitForResponse(
      isSave('/layout-pattern/', 'POST', '"theColophon"'),
    );
    await canvas.openLayersPanel();
    await primaryPanel
      .getByText('The Colophon', { exact: true })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Use as component slot' }).click();
    await expect(
      componentPanel.getByRole('textbox', { name: 'Slot name' }),
    ).toHaveValue('The Colophon');
    await slotSaved;
    await canvas.publishAllChanges();

    // It is listed with the components.
    await canvas.openLibraryPanel();
    await expect(
      primaryPanel.locator(
        `[data-canvas-type="component"][data-canvas-name="${componentName}"]`,
      ),
    ).toHaveAttribute('data-canvas-component-id', /^no_code\./);

    // On the page, an instance of the component replaced the selection, and
    // is selected.
    await page.getByRole('link', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/canvas\/editor\/.+\/component\//);
    await expect(
      page.locator(
        '[data-testid="canvas-contextual-panel"] [data-drupal-selector="component-instance-form"] .field--name-title input',
      ),
    ).toBeVisible();
    await canvas.openLayersPanel();
    await expect(primaryPanel.getByText(sdcName, { exact: true })).toHaveCount(
      0,
    );

    // Set the prop on the instance.
    const instanceSaved = page.waitForResponse(
      isSave('/canvas/api/v0/layout/canvas_page/', 'PATCH', instanceTitle),
    );
    await canvas.editComponentProp('title', instanceTitle);
    await instanceSaved;

    // Fill the instance's slot.
    const colophon = primaryPanel
      .locator('[data-canvas-type="slot"]')
      .filter({ hasText: 'The Colophon' });
    await colophon.getByText('The Colophon', { exact: true }).click();
    await expect(colophon).toHaveAttribute('data-canvas-selected', 'true');
    const slotFilled = page.waitForResponse(
      isSave('/canvas/api/v0/layout/canvas_page/', 'POST', heroId),
    );
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: heroId });
    await slotFilled;
    await canvas.publishAllChanges();

    // The published page renders the instance with its value and its slot
    // content.
    await page.goto(`/page/${canvasPage.entity_id}`);
    await expect(page.locator('body')).toContainText(instanceTitle);
    await expect(page.locator('body')).not.toContainText(exampleTitle);
    await expect(
      page.locator('.component--props-slots--colophon'),
    ).toContainText('There goes my hero');
  });

  test('converting a pattern lists it with the components', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: 'sdc.canvas_test_sdc.my-hero' });
    await canvas.openLayersPanel();
    await page
      .getByTestId('canvas-primary-panel')
      .getByText('Hero', { exact: true })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Create pattern' }).click();
    await page.locator('#patternName').fill('Banner pattern');
    await page.getByRole('button', { name: 'Create pattern' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Create pattern' }),
    ).toBeHidden();

    await canvas.openLibraryPanel();
    await page.getByTestId('canvas-library-patterns-tab-select').click();
    const patternsTab = page.getByTestId('canvas-library-patterns-tab-content');
    await patternsTab.getByText('Banner pattern').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Convert to component' }).click();
    await page
      .getByRole('dialog', { name: 'Convert to component' })
      .getByRole('button', { name: 'Convert' })
      .click();
    await expect(
      page.getByText(
        '"Banner component" is now a component. Find it in the Library under Components.',
      ),
    ).toBeVisible();
    await expect(patternsTab.getByText('Banner pattern')).toHaveCount(0);
    await page.getByTestId('canvas-library-components-tab-select').click();
    await expect(
      page
        .getByTestId('canvas-library-components-tab-content')
        .getByText('Banner component', { exact: true }),
    ).toBeVisible();
  });
});
