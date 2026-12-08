import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Response } from '@playwright/test';

test.use({ modules: ['canvas_test_sdc'], enableTestExtensions: true });

/**
 * Tests editing a stored Pattern on the canvas.
 *
 * A Pattern can be renamed from the library (via a modal, like code
 * components), and re-opened on the canvas to edit its component tree and
 * component props through the draft + Publish cycle. Retroactively updating
 * already-placed instances is out of scope.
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
    await page.getByRole('button', { name: 'Create pattern' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Create pattern' }),
    ).toBeHidden();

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

  test('quick layout changes are saved in order on a slow connection', async ({
    page,
    drupal,
    canvas,
  }) => {
    const heroId = 'sdc.canvas_test_sdc.my-hero';
    const heroes = page.locator(
      `#canvasPreviewOverlay [data-canvas-component-id="${heroId}"]`,
    );
    const isPatternPost = (url: string, method: string) =>
      url.includes('/layout-pattern/') && method === 'POST';

    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: heroId });
    await canvas.openLayersPanel();
    await page
      .getByTestId('canvas-primary-panel')
      .getByText('Hero')
      .click({ button: 'right' });
    await page
      .getByRole('menu', { name: 'Context menu for Hero' })
      .getByText('Create pattern')
      .click();
    await page.locator('#patternName').fill('Slow pattern');
    await page.getByRole('button', { name: 'Create pattern' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Create pattern' }),
    ).toBeHidden();
    await canvas.openLibraryPanel();
    await page.getByTestId('canvas-library-patterns-tab-select').click();
    await page
      .getByTestId('canvas-library-patterns-tab-content')
      .getByText('Slow pattern')
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit pattern' }).click();
    await expect(page).toHaveURL(/\/canvas\/pattern\//);
    await expect(heroes).toHaveCount(1);

    // Hold the first save, so a save sent while it is in flight would reach
    // the server first and then be overwritten by it.
    let saves = 0;
    let inFlight = 0;
    await page.route('**/canvas/api/v0/layout-pattern/**', async (route) => {
      const request = route.request();
      if (!isPatternPost(request.url(), request.method())) {
        return route.continue();
      }
      inFlight++;
      if (saves++ === 0) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      return route.continue();
    });
    page.on('requestfinished', (request) => {
      if (isPatternPost(request.url(), request.method())) {
        inFlight--;
      }
    });

    // Insert two components in quick succession, without waiting for the
    // preview of the first.
    await canvas.openLibraryPanel();
    await page.getByTestId('canvas-library-components-tab-select').click();
    const insertOptions = { hasInputs: false, waitForVisible: false };
    await canvas.addComponent({ id: heroId }, insertOptions);
    await canvas.addComponent({ id: heroId }, insertOptions);
    await expect.poll(() => saves).toBeGreaterThanOrEqual(2);
    await expect.poll(() => inFlight).toBe(0);

    // The newest layout is the saved one.
    await page.unroute('**/canvas/api/v0/layout-pattern/**');
    await page.reload();
    await expect(heroes).toHaveCount(3);
  });

  test('creating a pattern keeps a change made just before', async ({
    page,
    drupal,
    canvas,
  }) => {
    const heading = 'Heading typed just before';
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: 'sdc.canvas_test_sdc.my-hero' });
    await canvas.openLayersPanel();

    // Hold the change's save, so the pattern is created while the change is
    // on its way.
    let releaseChange = () => {};
    const changeHeld = new Promise<void>((resolve) => {
      releaseChange = resolve;
    });
    await page.route(
      '**/canvas/api/v0/layout/canvas_page/**',
      async (route) => {
        if (route.request().method() === 'PATCH') {
          await changeHeld;
        }
        return route.continue();
      },
    );
    await canvas.editComponentProp('heading', heading);
    await page
      .getByTestId('canvas-primary-panel')
      .getByText('Hero', { exact: true })
      .click({ button: 'right' });
    await page
      .getByRole('menu', { name: 'Context menu for Hero' })
      .getByText('Create pattern')
      .click();
    await page.locator('#patternName').fill('Typed hero');
    const patternSaved = page.waitForRequest(
      (request) =>
        request.url().endsWith('/canvas/api/v0/config/pattern') &&
        request.method() === 'POST',
    );
    const confirm = page.getByRole('button', { name: 'Create pattern' });
    await confirm.click();
    // The dialog waits for the change before it saves.
    await expect(confirm).toBeDisabled();
    releaseChange();

    expect(JSON.stringify((await patternSaved).postDataJSON())).toContain(
      heading,
    );
    await expect(
      page.getByRole('dialog', { name: 'Create pattern' }),
    ).toBeHidden();
    await page.unroute('**/canvas/api/v0/layout/canvas_page/**');
  });

  test('discarding the open pattern reloads its published version', async ({
    page,
    drupal,
    canvas,
  }) => {
    const heroId = 'sdc.canvas_test_sdc.my-hero';
    const patternName = 'Discarded hero';
    const layers = page.getByTestId('canvas-primary-panel');
    const heroLayers = layers.getByText('Hero', { exact: true });
    const isPatternSave = (response: Response) =>
      response.url().includes('/layout-pattern/') &&
      response.request().method() === 'POST';

    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: heroId });
    await canvas.openLayersPanel();
    await layers.getByText('Hero').click({ button: 'right' });
    await page
      .getByRole('menu', { name: 'Context menu for Hero' })
      .getByText('Create pattern')
      .click();
    await page.locator('#patternName').fill(patternName);
    await page.getByRole('button', { name: 'Create pattern' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Create pattern' }),
    ).toBeHidden();

    await canvas.openLibraryPanel();
    await page.getByTestId('canvas-library-patterns-tab-select').click();
    await page
      .getByTestId('canvas-library-patterns-tab-content')
      .getByText(patternName)
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit pattern' }).click();
    await expect(page).toHaveURL(/\/canvas\/pattern\//);
    await canvas.openLayersPanel();
    await expect(heroLayers).toHaveCount(1);

    // Draft a second Hero.
    const duplicateSaved = page.waitForResponse(isPatternSave);
    await heroLayers.click({ button: 'right' });
    await page
      .getByRole('menu', { name: 'Context menu for Hero' })
      .getByRole('menuitem', { name: /Duplicate/ })
      .click();
    await duplicateSaved;
    await expect(heroLayers).toHaveCount(2);

    await page.getByTestId('canvas-publish-review').click();
    await page
      .getByTestId('canvas-publish-reviews-content')
      .getByTestId('pending-change-row')
      .filter({ hasText: patternName })
      .getByRole('button', { name: 'More options' })
      .click();
    await page.getByRole('menuitem', { name: 'Discard changes' }).click();
    await page.keyboard.press('Escape');

    // Layers match the published version, and undoing cannot bring the draft
    // back.
    await expect(heroLayers).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  });
});
