import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

// Modules are a worker-scoped option, which a describe block cannot set.
// canvas_test_sdc provides the components the Canvas extensions test places.
test.use({
  modules: [
    'canvas_test_extension_page',
    'canvas_test_extension',
    'canvas_test_sdc',
  ],
});

test.describe('Page extensions', () => {
  test('sidebar navigation, extensions panel filtering, and iframe rendering', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvasRoot();

    const sideMenu = page.getByTestId('canvas-side-menu');

    // The page extension should have a dedicated sidebar link.
    await expect(sideMenu.getByLabel('Test Page Extension')).toBeVisible();

    // Open the extensions panel: only canvas-type extensions appear.
    await sideMenu.getByLabel('Extensions').click();
    const panel = page.getByTestId('canvas-primary-panel');
    await expect(panel.getByText('Canvas Test Extension')).toBeVisible();
    await expect(panel.getByText('Test Page Extension')).toBeHidden();

    // Navigate to the page extension via the sidebar link.
    await sideMenu.getByLabel('Test Page Extension').click();
    await expect(page).toHaveURL(/\/canvas\/app\/canvas_test_page/);

    // Verify the extension iframe loaded.
    const iframe = page
      .locator('iframe[id="canvas-extension-page-canvas_test_page"]')
      .contentFrame();
    await expect(iframe.getByText('Page extension is working.')).toBeVisible();

    // Navigate back by clicking a sidebar panel button.
    await sideMenu.getByLabel('Pages').click();
    await expect(page).toHaveURL(/\/canvas$/);
    await expect(page.getByRole('heading', { name: 'Pages' })).toBeVisible();
  });

  test('modal extension stays open until a page extension is opened', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    const otherPage = await canvas.createCanvas({ title: 'Other page' });
    await canvas.openCanvas(await canvas.createCanvas({ title: 'Test page' }));

    const sideMenu = page.getByTestId('canvas-side-menu');
    await sideMenu.getByLabel('Extensions').click();
    await page
      .getByTestId('canvas-primary-panel')
      .getByText('Canvas Test Extension')
      .click();
    const dialog = page.getByRole('dialog', { name: 'Canvas Test Extension' });
    await expect(dialog).toBeVisible();
    const iframe = page.locator(
      '#canvas-extension-iframe-canvas_test_extension',
    );
    await expect(
      iframe.contentFrame().locator('#canvas-data-subscribe'),
    ).toHaveText('No component selected');

    // Opening side menu panels leaves the modal extension open.
    await canvas.openLibraryPanel();
    await expect(dialog).toBeVisible();
    await canvas.openPagesPanel();
    await expect(dialog).toBeVisible();

    // Switching to another page keeps the same extension iframe loaded.
    await iframe.evaluate((el: HTMLIFrameElement) => {
      (el.contentWindow as Window & { loadedOnce?: boolean }).loadedOnce = true;
    });
    await page
      .getByTestId('canvas-page-list')
      .locator(`[data-canvas-page-id="${otherPage.entity_id}"]`)
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/canvas/editor/canvas_page/${otherPage.entity_id}$`),
    );
    await expect(dialog).toBeVisible();
    expect(
      await iframe.evaluate(
        (el: HTMLIFrameElement) =>
          (el.contentWindow as Window & { loadedOnce?: boolean }).loadedOnce,
      ),
    ).toBe(true);

    // A page extension replaces the editor, so it closes the modal extension.
    await sideMenu.getByLabel('Test Page Extension').click();
    await expect(page).toHaveURL(/\/canvas\/app\/canvas_test_page/);
    await expect(dialog).toBeHidden();
  });

  test('deep link with subpath renders the inner view on first mount', async ({
    page,
    drupal,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });

    // Load the extension directly with a subpath — no in-app navigation. The
    // iframe src is seeded from the initial URL, so the inner view must
    // receive the subpath as its hash route.
    await page.goto('/canvas/app/canvas_test_page/reports/weekly');
    const iframe = page
      .locator('iframe[id="canvas-extension-page-canvas_test_page"]')
      .contentFrame();
    await expect(iframe.getByText('Page extension is working.')).toBeVisible();
    await expect(iframe.locator('#inner-route')).toHaveText('#/reports/weekly');

    // The back button has no in-app history to pop on a deep link, so it must
    // fall back to the Canvas root instead of leaving Canvas.
    await page.getByLabel('Go back').click();
    await expect(page).toHaveURL(/\/canvas$/);
  });
});

test.describe('Canvas extensions', () => {
  test('contribute a layer fact and a component action, and select a component', async ({
    page,
    drupal,
    canvas,
  }) => {
    const HERO = 'sdc.canvas_test_sdc.my-hero';
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: HERO });
    await canvas.addComponent({ id: HERO });
    const heroes = page.locator(
      `#canvasPreviewOverlay [data-canvas-component-id="${HERO}"]`,
    );
    const firstUuid = await heroes.nth(0).getAttribute('data-canvas-uuid');
    const secondUuid = await heroes.nth(1).getAttribute('data-canvas-uuid');

    await page.getByTestId('canvas-side-menu').getByLabel('Extensions').click();
    await page
      .getByTestId('canvas-primary-panel')
      .getByText('Canvas Test Extension')
      .click();
    const extensionIframe = page.locator(
      'iframe[id="canvas-extension-iframe-canvas_test_extension"]',
    );
    const extension = extensionIframe.contentFrame();
    await expect(extension.locator('#canvas-data-subscribe')).toHaveText(
      secondUuid!,
    );

    // The extension's action is in the preview's context menu, and posts the
    // component's UUID back to the extension. The extension's dialog covers
    // the middle of the preview, so right-click near the component's corner.
    await heroes.nth(0).click({ button: 'right', position: { x: 90, y: 60 } });
    await page.getByRole('menuitem', { name: 'Test extension action' }).click();
    await expect(extension.locator('#canvas-action-uuid')).toHaveText(
      firstUuid!,
    );

    // The extension selects a component as a click does. The context menu
    // left the second component selected.
    await expect(page).toHaveURL(new RegExp(`/component/${secondUuid}$`));
    // Until the context menu's close animation ends, Radix keeps pointer
    // events from the non-modal extension dialog, so a click right away lands
    // on the preview below it instead.
    await expect(extensionIframe).toHaveCSS('pointer-events', 'auto');
    await extension
      .getByRole('button', { name: "Select the action's component" })
      .click();
    await expect(page).toHaveURL(new RegExp(`/component/${firstUuid}$`));
    await expect(extension.locator('#canvas-data-subscribe')).toHaveText(
      firstUuid!,
    );

    // Opening Layers closes the extension. Its fact on the component it
    // selected stays, and its action goes.
    await canvas.openLayersPanel();
    await expect(extensionIframe).toHaveCount(0);
    const layers = page.getByTestId('canvas-primary-panel');
    await expect(
      layers.getByLabel('Selected in the test extension'),
    ).toHaveCount(1);
    const firstRow = layers.locator(
      `[role="treeitem"][data-canvas-uuid="${firstUuid}"]`,
    );
    await expect(
      firstRow.getByLabel('Selected in the test extension'),
    ).toBeVisible();
    await firstRow.getByText('Hero').first().click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Context menu for Hero' });
    await expect(menu.getByText('Duplicate')).toBeVisible();
    await expect(menu.getByText('Test extension action')).toHaveCount(0);
  });
});
