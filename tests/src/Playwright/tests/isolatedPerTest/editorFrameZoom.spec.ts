import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Page } from '@playwright/test';

test.use({ modules: ['canvas_test_sdc'] });

// Wait until the preview's position in the editor pane stops changing, so that
// positions measured before zooming are still valid afterwards.
// - The preview fades in once it has loaded. Loading resets the zoom to 100%.
// - Opening a side panel animates its width, which narrows the editor pane and
//   moves the preview by up to the panel's width.
const waitForStablePreview = async (page: Page) => {
  await expect(page.getByTestId('canvas-editor-frame')).toHaveCSS(
    'opacity',
    '1',
  );
  await expect
    .poll(() =>
      page
        .getByTestId('canvas-primary-panel')
        .evaluate((el) => el.getAnimations().length),
    )
    .toBe(0);
};

// Regression test for
// https://git.drupalcode.org/project/canvas/-/work_items/3537452
// Zooming kept the pane's scroll position, so the preview grew to the right and
// bottom and shrank to the left and top, partly under the side panel.
test.describe('Editor frame zoom', () => {
  test('keeps the point at the center of the editor pane in place', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLayersPanel();
    await waitForStablePreview(page);

    const pane = page.locator('[data-canvas-editor-pane]');
    const scaling = page.getByTestId('canvas-editor-frame-scaling');
    // The frame is shown once the preview is scrolled into place.
    await expect(page.getByTestId('canvas-editor-frame')).toHaveCSS(
      'opacity',
      '1',
    );

    // The point of the preview, in unscaled coordinates, at the pane's center.
    const readPreviewPointAtPaneCenter = () =>
      pane.evaluate((el) => {
        const paneRect = el.getBoundingClientRect();
        const container = el.querySelector(
          '[data-testid="canvas-editor-frame-scaling"]',
        ) as HTMLElement;
        const previewRect = container.getBoundingClientRect();
        const scale = previewRect.width / container.offsetWidth;
        return {
          x: (paneRect.left + el.clientWidth / 2 - previewRect.left) / scale,
          y: (paneRect.top + el.clientHeight / 2 - previewRect.top) / scale,
        };
      });

    await pane.hover();
    const initialPoint = await readPreviewPointAtPaneCenter();

    for (const [key, transform] of [
      ['Equal', 'matrix(1.1, 0, 0, 1.1, 0, 0)'],
      ['Equal', 'matrix(1.25, 0, 0, 1.25, 0, 0)'],
      ['Minus', 'matrix(1.1, 0, 0, 1.1, 0, 0)'],
      ['Minus', 'matrix(1, 0, 0, 1, 0, 0)'],
      ['Minus', 'matrix(0.9, 0, 0, 0.9, 0, 0)'],
    ]) {
      await page.keyboard.press(key);
      await expect(scaling).toHaveCSS('transform', transform);
      await expect(async () => {
        const point = await readPreviewPointAtPaneCenter();
        expect(Math.abs(point.x - initialPoint.x)).toBeLessThanOrEqual(2);
        expect(Math.abs(point.y - initialPoint.y)).toBeLessThanOrEqual(2);
      }).toPass();
    }
  });

  test('keeps the point under the cursor in place when zooming with the wheel', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLayersPanel();
    await waitForStablePreview(page);

    const scaling = page.getByTestId('canvas-editor-frame-scaling');
    // The frame is shown once the preview is scrolled into place.
    await expect(page.getByTestId('canvas-editor-frame')).toHaveCSS(
      'opacity',
      '1',
    );

    // A point in the preview's top left quarter, away from the pane's center.
    const previewBox = (await scaling.boundingBox())!;
    const cursor = {
      x: previewBox.x + previewBox.width / 4,
      y: previewBox.y + Math.min(previewBox.height / 4, 200),
    };

    // The point of the preview, in unscaled coordinates, under the cursor.
    const initialPoint = {
      x: cursor.x - previewBox.x,
      y: cursor.y - previewBox.y,
    };

    await page.mouse.move(cursor.x, cursor.y);
    await page.keyboard.down('Control');
    // Each wheel notch zooms by e^0.1, regardless of how fast they follow.
    for (const [deltaY, scale] of [
      [-100, Math.exp(0.1)],
      [-100, Math.exp(0.2)],
      [100, Math.exp(0.1)],
    ]) {
      await page.mouse.wheel(0, deltaY);
      await expect(async () => {
        const rect = (await scaling.boundingBox())!;
        expect(rect.width / previewBox.width).toBeCloseTo(scale, 3);
        // The same preview point is still under the cursor, in screen pixels.
        expect(
          Math.abs(rect.x + initialPoint.x * scale - cursor.x),
        ).toBeLessThanOrEqual(1.5);
        expect(
          Math.abs(rect.y + initialPoint.y * scale - cursor.y),
        ).toBeLessThanOrEqual(1.5);
      }).toPass();
    }
    await page.keyboard.up('Control');
  });

  test('scale to fit centers the preview after zooming in to the maximum', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLayersPanel();
    await waitForStablePreview(page);

    const pane = page.locator('[data-canvas-editor-pane]');
    const scaling = page.getByTestId('canvas-editor-frame-scaling');

    await pane.hover();
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press('Equal');
    }
    await expect(scaling).toHaveCSS('transform', 'matrix(5, 0, 0, 5, 0, 0)');

    await page.getByTestId('scale-to-fit').click();
    await expect(async () => {
      const paneRect = await pane.boundingBox();
      const previewRect = await scaling.boundingBox();
      const clientWidth = await pane.evaluate((el) => el.clientWidth);
      const leftGap = previewRect!.x - paneRect!.x;
      const rightGap = clientWidth - leftGap - previewRect!.width;
      expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(2);
      expect(previewRect!.y - paneRect!.y).toBeCloseTo(50, 0);
    }).toPass();
  });
});
