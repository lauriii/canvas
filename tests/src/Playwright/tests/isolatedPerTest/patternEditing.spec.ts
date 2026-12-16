import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Locator } from '@playwright/test';

test.use({ modules: ['canvas_test_sdc'], enableTestExtensions: true });

/**
 * Tests editing a stored Pattern on the canvas.
 *
 * A Pattern can be renamed from the library (via a modal, like code
 * components), and re-opened on the canvas to edit its component tree and
 * component props through the draft + Publish cycle. Copies of a pattern
 * keep their content, and linked patterns show the pattern's current content.
 */
test.describe('Pattern editing', () => {
  test('rename a pattern, then edit a component prop and publish', async ({
    page,
    drupal,
    canvas,
  }) => {
    const patternName = 'My reusable pattern';
    const renamedPattern = 'Renamed reusable pattern';
    const componentId = 'sdc.canvas_test_sdc.my-hero';
    const editedHeading = 'Heading edited in the pattern editor';

    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());

    // Place a component, then save it as a pattern.
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: componentId });

    await canvas.openLayersPanel();
    await page
      .getByTestId('canvas-primary-panel')
      .getByText('Hero')
      .click({ button: 'right' });
    await page
      .getByRole('menu', { name: 'Context menu for Hero' })
      .getByText('Create pattern')
      .click();

    const patternNameDialogInput = page.locator('#patternName');
    await expect(patternNameDialogInput).toBeVisible();
    await patternNameDialogInput.fill(patternName);
    await page.getByRole('button', { name: 'Add to library' }).click();
    await expect(page.getByText('Add new pattern')).toBeHidden();

    // Open the Patterns tab in the library.
    await canvas.openLibraryPanel();
    await page.getByTestId('canvas-library-patterns-tab-select').click();
    const patternsTab = page.getByTestId('canvas-library-patterns-tab-content');
    await expect(patternsTab.getByText(patternName)).toBeVisible();

    // Rename the pattern via the modal (immediate; no publish needed).
    await patternsTab.getByText(patternName).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const renameInput = page.locator('#patternRenameInput');
    await expect(renameInput).toBeVisible();
    await expect(renameInput).toHaveValue(patternName);
    await renameInput.fill(renamedPattern);
    await page.getByRole('button', { name: 'Rename' }).click();
    // The library reflects the new name.
    await expect(patternsTab.getByText(renamedPattern)).toBeVisible();
    await expect(patternsTab.getByText(patternName)).toHaveCount(0);

    // Open the renamed pattern in the editor.
    await patternsTab.getByText(renamedPattern).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit pattern' }).click();
    await expect(page).toHaveURL(/\/canvas\/pattern\//);
    // The top bar shows the (renamed) pattern name, and the tree is loaded.
    await expect(page.getByTestId('canvas-navigation-button')).toContainText(
      renamedPattern,
    );
    await expect(
      page.locator(
        `#canvasPreviewOverlay [data-canvas-component-id="${componentId}"]`,
      ),
    ).toBeVisible();

    // Selecting the component must render its settings form (this regressed:
    // the form errored with "unknown type: pattern"). Then edit a prop and
    // wait for its draft save (PATCH) to land.
    await canvas.clickPreviewComponent(componentId);
    await expect(
      page.locator('form[data-form-id="component_instance_form"]'),
    ).toBeVisible();
    const propSaved = page.waitForResponse(
      (r) =>
        r.url().includes('/layout-pattern/') &&
        r.request().method() === 'PATCH' &&
        r.status() === 200,
    );
    await canvas.editComponentProp('heading', editedHeading);
    await propSaved;

    // Publish the draft, then reload and confirm the prop edit persisted and
    // the pattern is still renamed.
    await canvas.publishAllChanges();
    await page.reload();
    await expect(page.getByTestId('canvas-navigation-button')).toContainText(
      renamedPattern,
    );
    await canvas.clickPreviewComponent(componentId);
    await expect(
      page.locator(
        'form[data-form-id="component_instance_form"] .field--name-heading input',
      ),
    ).toHaveValue(editedHeading);
  });

  test('a linked pattern shows edits to the pattern, and a detached copy does not', async ({
    page,
    drupal,
    canvas,
  }) => {
    const patternName = 'Linked hero';
    const componentId = 'sdc.canvas_test_sdc.my-hero';
    const editedHeading = 'Heading edited in the linked pattern';
    // A preview update closes an open menu, so open it again until the click
    // lands.
    const chooseFromMenu = async (target: Locator, item: string) => {
      await expect(async () => {
        await target.click({ button: 'right' });
        await page
          .getByRole('menuitem', { name: item, exact: true })
          .click({ timeout: 2_000 });
      }).toPass({ intervals: [500, 1_000, 2_000], timeout: 30_000 });
    };

    await drupal.login({ username: 'editor', password: 'editor' });
    const canvasPage = await canvas.createCanvas();
    await canvas.openCanvas(canvasPage);

    // Place a component, then save it as a pattern.
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: componentId });
    await canvas.openLayersPanel();
    await page
      .getByTestId('canvas-primary-panel')
      .getByText('Hero')
      .click({ button: 'right' });
    await page
      .getByRole('menu', { name: 'Context menu for Hero' })
      .getByText('Create pattern')
      .click();
    await page.locator('#patternName').fill(patternName);
    await page.getByRole('button', { name: 'Add to library' }).click();
    await expect(page.getByText('Add new pattern')).toBeHidden();

    // Insert the pattern linked, twice.
    await canvas.openLibraryPanel();
    await page.getByTestId('canvas-library-patterns-tab-select').click();
    const patternsTab = page.getByTestId('canvas-library-patterns-tab-content');
    for (let i = 1; i <= 2; i++) {
      await chooseFromMenu(patternsTab.getByText(patternName), 'Insert linked');
      await expect(
        page.locator(
          '#canvasPreviewOverlay [data-canvas-component-id^="pattern."]',
        ),
      ).toHaveCount(i);
    }
    await canvas.openLayersPanel();
    const linkedFacts = page
      .getByTestId('canvas-primary-panel')
      .getByTestId('canvas-layer-linked-pattern');
    await expect(linkedFacts).toHaveCount(2);
    // A linked pattern has nothing to edit in place.
    await expect(page.getByTestId('canvas-linked-pattern-help')).toBeVisible();

    // Detach the first one into a copy, in one undo step.
    const layers = page.getByTestId('canvas-primary-panel');
    await chooseFromMenu(
      layers.getByText(patternName).first(),
      'Detach from pattern',
    );
    await expect(linkedFacts).toHaveCount(1);
    await expect(layers.getByText('Hero', { exact: true })).toHaveCount(2);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(linkedFacts).toHaveCount(2);
    await expect(layers.getByText('Hero', { exact: true })).toHaveCount(1);
    await page.keyboard.press('Control+y');
    await expect(linkedFacts).toHaveCount(1);

    // Edit the pattern from the remaining linked pattern.
    await chooseFromMenu(layers.getByText(patternName), 'Edit pattern');
    await expect(page).toHaveURL(/\/canvas\/pattern\//);
    await canvas.clickPreviewComponent(componentId);
    const propSaved = page.waitForResponse(
      (r) =>
        r.url().includes('/layout-pattern/') &&
        r.request().method() === 'PATCH' &&
        r.status() === 200,
    );
    await canvas.editComponentProp('heading', editedHeading);
    await propSaved;
    await canvas.publishAllChanges();

    // Back in the page editor, which loaded the patterns before the edit,
    // only the linked pattern shows the edit.
    await expect(async () => {
      await page.goBack();
      await expect(page).not.toHaveURL(/\/canvas\/pattern\//, {
        timeout: 1_000,
      });
    }).toPass({ timeout: 30_000 });
    const previewHeadings = (await canvas.getActivePreviewFrame()).locator(
      'h1.my-hero__heading',
    );
    await expect(previewHeadings).toHaveCount(3);
    await expect(
      previewHeadings.filter({ hasText: editedHeading }),
    ).toHaveCount(1);

    // Detaching it copies the published pattern, which the linked pattern
    // shows, not the one the editor loaded.
    await chooseFromMenu(layers.getByText(patternName), 'Detach from pattern');
    await expect(linkedFacts).toHaveCount(0);
    await expect(layers.getByText('Hero', { exact: true })).toHaveCount(3);
    await canvas.publishAllChanges();

    // The original component and the copy detached before the edit keep their
    // heading.
    await page.goto(`/page/${canvasPage.entity_id}`);
    const headings = page.locator('main h1.my-hero__heading');
    await expect(headings).toHaveCount(3);
    await expect(headings.filter({ hasText: editedHeading })).toHaveCount(1);
  });
});
