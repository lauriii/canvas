import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';
import { addStyle, installStylePolyfill } from '../../utils/styles.js';

import type { Page } from '@playwright/test';

/**
 * Component styles on the core Style API (experimental).
 *
 * The polyfill lets this run on cores without the Style API; it does nothing
 * once core provides it.
 *
 * @see docs/adr/0027-component-styles-on-the-core-style-api.md
 */

const SECTION = 'sdc.canvas_test_styles.section';
const NARROW_CARD = 'sdc.canvas_test_styles.narrow-card';
const DIVIDER = 'sdc.canvas_test_styles.divider';

/** Picks an option of Spacing, which also takes custom values. */
async function pickSpacing(page: Page, option: string): Promise<void> {
  await page
    .getByRole('button', { name: 'Unit and options for Spacing' })
    .click();
  await page.getByRole('menuitemcheckbox', { name: option }).click();
}

test.use({ modules: ['canvas_test_styles'] });

test.describe('Component styles', () => {
  test('Style tab: set, remove, and undo', async ({ page, drupal, canvas }) => {
    await drupal.loginAsAdmin();
    await installStylePolyfill(page);
    // A brand kit color with a description is a choice for Background color.
    const token = await (await page.request.get('/session/token')).text();
    const color = await page.request.post('/canvas/api/v0/config/color', {
      headers: { 'X-CSRF-Token': token },
      data: {
        name: 'Navy',
        description: 'Primary: one per section.',
        cssVariable: '--navy',
        value: { colorSpace: 'srgb', components: [0, 0.12, 0.38] },
        weight: 0,
      },
    });
    expect(color.ok(), await color.text()).toBe(true);
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: NARROW_CARD });
    await canvas.clickPreviewComponent(NARROW_CARD);

    await page.getByTestId('canvas-settings-tab-style').click();
    const tab = page.getByTestId('canvas-style-tab');
    await expect(tab).toBeVisible();

    // The card marks Spacing and Size advanced: they show once set, and their
    // category's "+" adds them. Background color shows right away.
    await expect(
      page.getByTestId('canvas-style-background_color'),
    ).toBeVisible();
    const spacing = page.getByTestId('canvas-style-spacing');
    await expect(spacing).toHaveCount(0);
    // Closing the menu without a choice returns focus to its "+".
    const addSpacing = page.getByTestId('canvas-style-add-Spacing');
    await addSpacing.click();
    await page.keyboard.press('Escape');
    await expect(addSpacing).toBeFocused();
    // An added style that isn't a list takes focus.
    await addStyle(page, 'Spacing', 'spacing');
    await expect(spacing.getByRole('textbox')).toBeFocused();
    await pickSpacing(page, 'Large');
    await expect(spacing).toHaveAttribute('data-style-set', 'true');
    // Radix renders tab labels twice, one hidden to reserve bold width.
    await expect(
      page.getByTestId('canvas-settings-tab-style').getByLabel('1 set').first(),
    ).toBeVisible();
    await canvas.testInPreviewFrame('.narrow-card', async (card) => {
      await expect(card).toHaveClass(/\bp-8\b/);
    });

    // An added list style opens its list. Labels too long for the row get a
    // select; unset is "Not set", never "Default".
    await addStyle(page, 'Spacing', 'size');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Escape');
    const size = page.getByTestId('canvas-style-size');
    await expect(size.getByRole('combobox')).toHaveText('Not set');

    // Remove.
    // The set label opens Reset; choosing the selected option again also
    // clears it.
    await spacing.getByRole('button', { name: 'Spacing', exact: true }).click();
    await page.getByRole('button', { name: 'Reset' }).click();
    // The cleared row stays where it was.
    await expect(spacing).toHaveAttribute('data-style-set', 'false');
    await canvas.testInPreviewFrame('.narrow-card', async (card) => {
      await expect(card).not.toHaveClass(/\bp-8\b/);
    });

    // Undo restores the removed style.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(spacing).toHaveAttribute('data-style-set', 'true');

    // A brand kit color shows its description under its name, with its
    // swatch level with the name. The select then shows the name only.
    const background = page.getByTestId('canvas-style-background_color');
    await background.getByRole('combobox').click();
    const navy = page.getByRole('option', { name: /^Navy/ });
    await expect(navy).toContainText('Primary: one per section.');
    const swatch = await navy.locator('span[aria-hidden="true"]').boundingBox();
    const name = await navy.getByText('Navy', { exact: true }).boundingBox();
    expect(
      Math.abs(swatch!.y + swatch!.height / 2 - (name!.y + name!.height / 2)),
    ).toBeLessThan(2);
    await navy.click();
    await expect(background.getByRole('combobox')).toHaveText('Navy', {
      useInnerText: true,
    });
  });

  test('Copy and paste styles skips unsupported styles', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.loginAsAdmin();
    await installStylePolyfill(page);
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: SECTION });
    await canvas.addComponent({ id: NARROW_CARD });

    await canvas.clickPreviewComponent(SECTION);
    await page.getByTestId('canvas-settings-tab-style').click();
    // The section accepts every style and marks none advanced: all show, and
    // no category has a "+".
    await expect(page.getByTestId('canvas-style-add-Spacing')).toHaveCount(0);
    await pickSpacing(page, 'Small');
    await page.getByTestId('canvas-style-rounded').getByRole('switch').click();
    await page.keyboard.press('Meta+Alt+c');
    await expect(page.getByText('Copied 2 styles.')).toBeVisible();

    await canvas.clickPreviewComponent(NARROW_CARD);
    await page.keyboard.press('Meta+Alt+v');
    await expect(
      page.getByText(
        "Rounded corners wasn't pasted on 1 component: it doesn't support it.",
      ),
    ).toBeVisible();
    await canvas.testInPreviewFrame('.narrow-card', async (card) => {
      await expect(card).toHaveClass(/\bp-2\b/);
      await expect(card).not.toHaveClass(/rounded-lg/);
    });
  });

  test('A pattern inserted without the style permission loses its styles', async ({
    page,
    drupal,
    canvas,
  }) => {
    // An admin saves a styled card as a pattern.
    await drupal.loginAsAdmin();
    await installStylePolyfill(page);
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: NARROW_CARD });
    await canvas.clickPreviewComponent(NARROW_CARD);
    await page.getByTestId('canvas-settings-tab-style').click();
    await addStyle(page, 'Spacing', 'spacing');
    await pickSpacing(page, 'Large');
    await canvas.testInPreviewFrame('.narrow-card', async (card) => {
      await expect(card).toHaveClass(/\bp-8\b/);
    });
    await canvas.openLayersPanel();
    await page
      .getByTestId('canvas-primary-panel')
      .getByText('Narrow card')
      .click({ button: 'right' });
    await page
      .getByRole('menu', { name: 'Context menu for Narrow card' })
      .getByText('Create pattern')
      .click();
    await page.locator('#patternName').fill('Styled card');
    await page.getByRole('button', { name: 'Add to library' }).click();
    await expect(page.getByText('Add new pattern')).toBeHidden();
    await drupal.logout();

    // The editor role lacks "use component styles".
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvas(await canvas.createCanvas());
    // Every layout POST response body, in the order received.
    const layoutPosts: Array<Promise<Record<string, unknown>>> = [];
    page.on('response', (response) => {
      if (
        response.request().method() === 'POST' &&
        response.url().includes('/canvas/api/v0/layout/')
      ) {
        layoutPosts.push(response.json());
      }
    });
    await canvas.openLibraryPanel();
    // The first insert on an empty page is not undoable, so add another first.
    await canvas.addComponent({ id: DIVIDER });
    await page.getByTestId('canvas-library-patterns-tab-select').click();
    await page
      .getByTestId('canvas-library-patterns-tab-content')
      .getByText('Styled card')
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Insert' }).click();
    await expect(
      page.getByText(
        'Styles on the added components were not kept: you do not have permission to use component styles.',
      ),
    ).toBeVisible();
    await canvas.testInPreviewFrame('.narrow-card', async (card) => {
      await expect(card).not.toHaveClass(/\bp-8\b/);
    });
    // The Style tab shows what the server stored: nothing.
    await canvas.clickPreviewComponent(NARROW_CARD);
    await page.getByTestId('canvas-settings-tab-style').click();
    await expect(page.getByTestId('canvas-style-tab')).toBeVisible();
    await expect(page.getByTestId('canvas-style-spacing')).toHaveCount(0);
    await expect(page.getByTestId('canvas-style-tab')).toContainText(
      "You don't have permission to change styles.",
    );
    // The reconciled layout is POSTed once more, and that restores nothing.
    await expect
      .poll(async () => {
        const bodies = await Promise.all(layoutPosts);
        const restoring = bodies.findIndex((body) => 'stylesRestored' in body);
        return restoring === -1
          ? null
          : bodies.slice(restoring + 1).map((body) => 'stylesRestored' in body);
      })
      .toEqual([false]);

    // Restoring the styles added no undo step: one undo removes the pattern.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(
      page.locator(
        `#canvasPreviewOverlay [data-canvas-component-id="${NARROW_CARD}"]`,
      ),
    ).toHaveCount(0);
    await expect(
      page.locator(
        `#canvasPreviewOverlay [data-canvas-component-id="${DIVIDER}"]`,
      ),
    ).toHaveCount(1);
  });

  test('A component that declares no styles shows no style options', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.loginAsAdmin();
    await installStylePolyfill(page);
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: DIVIDER });
    await canvas.clickPreviewComponent(DIVIDER);
    await page.getByTestId('canvas-settings-tab-style').click();
    await expect(page.getByTestId('canvas-style-tab-empty')).toHaveText(
      'This component has no style options.',
    );
  });
});
