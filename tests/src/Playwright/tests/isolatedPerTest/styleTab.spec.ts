import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';
import { addStyle, installStylePolyfill } from '../../utils/styles.js';

import type { Page, Route } from '@playwright/test';

/**
 * The Style tab for a component with a named part (experimental).
 *
 * The teaser SDC accepts `spacing` on its root and has a `title` part that
 * accepts `spacing` and, as an advanced style, `background_color`. Root
 * styles land on the
 * `<article>`, title styles on the `<h2>` through `title_attributes`.
 *
 * The polyfill lets this run on cores without the Style API; it does nothing
 * once core provides it. Installing canvas_test_styles turns on
 * `experimental.styles`.
 *
 * @see tests/modules/canvas_test_styles/components/teaser
 * @see docs/adr/0027-component-styles-on-the-core-style-api.md
 */

const TEASER = 'sdc.canvas_test_styles.teaser';
const SECTION = 'sdc.canvas_test_styles.section';

/** Switches the preview to a viewport, such as "Mobile". */
async function previewAt(page: Page, name: string): Promise<void> {
  await page
    .getByRole('button', { name: /^(Mobile|Tablet|Desktop|Large Desktop)$/ })
    .first()
    .click();
  await page
    .getByRole('menuitem', { name: new RegExp(`^${name} \\(`) })
    .click();
}

/** Denies styles in a layout API response's capabilities. */
async function denyStyles(route: Route): Promise<void> {
  const response = await route.fetch();
  const json = await response.json();
  if (json?.capabilities) {
    json.capabilities.style.use = false;
  }
  await route.fulfill({ response, json });
}

/**
 * Stores Surface only for `lg`, a screen size that doesn't exist, in a layout
 * API GET response. The editor never stores such a value.
 */
async function surfaceAtUnknownSize(route: Route): Promise<void> {
  if (route.request().method() !== 'GET') {
    await route.continue();
    return;
  }
  const response = await route.fetch();
  const json = await response.json();
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const styles = (node as { styles?: Record<string, unknown> }).styles;
    if (styles?.surface) styles.surface = { lg: 'light' };
    Object.values(node).forEach(visit);
  };
  visit(json?.layout);
  await route.fulfill({ response, json });
}
const ARTICLE = 'article.teaser';
const TITLE = 'article.teaser h2.teaser__title';

test.use({ modules: ['canvas_test_styles'] });

test.describe('Style tab', () => {
  test('Root and part styles land on their own elements', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.loginAsAdmin();
    await installStylePolyfill(page);
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: TEASER });
    // A mouse click selects the component and focuses its overlay. Holding
    // Space then still pans the canvas.
    const overlay = page.locator(
      `#canvasPreviewOverlay [data-canvas-component-id="${TEASER}"]`,
    );
    await overlay.click();
    await expect(overlay).toBeFocused();
    const pane = page.locator('[data-canvas-editor-pane="true"]');
    await page.keyboard.down('Space');
    await expect(pane).toHaveClass(/spaceKeyPressed/);
    await page.keyboard.up('Space');
    await expect(pane).not.toHaveClass(/spaceKeyPressed/);

    await page.getByTestId('canvas-settings-tab-style').click();
    const tab = page.getByTestId('canvas-style-tab');
    await expect(tab).toBeVisible();

    // The root's styles are grouped by category; the part has its own group
    // under its label.
    await expect(
      tab.getByTestId('canvas-style-category-Spacing'),
    ).toBeVisible();
    const titlePart = tab.getByTestId('canvas-style-part-title');
    await expect(titlePart).toBeVisible();
    await expect(
      titlePart.getByRole('heading', { name: 'Title', exact: true }),
    ).toBeVisible();
    // The part's advanced Background color is in the part's "+" menu.
    const titleBackground = titlePart.getByTestId(
      'canvas-style-title.background_color',
    );
    await expect(titleBackground).toHaveCount(0);
    await addStyle(page, 'part-title', 'title.background_color');
    await expect(titleBackground).toBeVisible();

    // Root Spacing: Large (`p-8`) goes on the article only. The root's
    // Spacing takes custom values, so its options are in the field's menu;
    // the title's does not, so it gets a segmented control.
    const rootSpacing = tab.getByTestId('canvas-style-spacing');
    const rootSpacingMenu = rootSpacing.getByRole('button', {
      name: 'Unit and options for Spacing',
    });
    // A menu item shows the option's description under its label; the
    // field then shows the label only.
    await rootSpacingMenu.click();
    const smallItem = page.getByRole('menuitemcheckbox', { name: 'Small' });
    await expect(smallItem).toContainText('For dense content, such as lists.');
    await smallItem.click();
    await expect(rootSpacing.getByRole('textbox')).toHaveValue('Small');
    await rootSpacingMenu.click();
    await page.getByRole('menuitemcheckbox', { name: 'Large' }).click();
    await expect(rootSpacing).toHaveAttribute('data-style-set', 'true');
    await canvas.testInPreviewFrame(ARTICLE, async (article) => {
      await expect(article).toHaveClass(/\bp-8\b/);
    });
    await canvas.testInPreviewFrame(TITLE, async (title) => {
      await expect(title).not.toHaveClass(/\bp-8\b/);
    });

    // Title Spacing: Small (`p-2`) goes on the h2; the article keeps `p-8`.
    const titleSpacing = titlePart.getByTestId('canvas-style-title.spacing');
    const small = titleSpacing.getByRole('radio', { name: 'Small' });
    // An option's description is usage guidance, shown on hover and on
    // keyboard focus, and read out as the item's description.
    await small.focus();
    await expect(page.getByRole('tooltip')).toHaveText(
      'For dense content, such as lists.',
    );
    await expect(small).toHaveAccessibleDescription(
      'For dense content, such as lists.',
    );
    // Space presses an option reached with the keyboard, rather than
    // panning the canvas.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await expect(small).toBeFocused();
    await page.keyboard.press('Space');
    await expect(titleSpacing).toHaveAttribute('data-style-set', 'true');
    await canvas.testInPreviewFrame(TITLE, async (title) => {
      await expect(title).toHaveClass(/\bp-2\b/);
      await expect(title).not.toHaveClass(/\bp-8\b/);
    });
    await canvas.testInPreviewFrame(ARTICLE, async (article) => {
      await expect(article).toHaveClass(/\bp-8\b/);
      await expect(article).not.toHaveClass(/\bp-2\b/);
    });

    // Choosing the selected option again clears it, as its own undo step,
    // even right after setting it.
    await small.click();
    await expect(titleSpacing).toHaveAttribute('data-style-set', 'false');
    await canvas.testInPreviewFrame(TITLE, async (title) => {
      await expect(title).not.toHaveClass(/\bp-2\b/);
    });
    // The clicked option keeps focus, but Space held pans the canvas rather
    // than pressing the option again.
    await expect(small).toBeFocused();
    await page.keyboard.down('Space');
    await expect(pane).toHaveClass(/spaceKeyPressed/);
    await page.keyboard.up('Space');
    await expect(pane).not.toHaveClass(/spaceKeyPressed/);
    await expect(titleSpacing).toHaveAttribute('data-style-set', 'false');
    await canvas.testInPreviewFrame(ARTICLE, async (article) => {
      await expect(article).toHaveClass(/\bp-8\b/);
    });

    // Undo restores the cleared part style.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(titleSpacing).toHaveAttribute('data-style-set', 'true');
    await canvas.testInPreviewFrame(TITLE, async (title) => {
      await expect(title).toHaveClass(/\bp-2\b/);
    });

    // Hovering a part's group outlines the part in the preview. A part the
    // template did not print has nothing to outline, and says so.
    const absent = titlePart.getByTestId('canvas-style-part-absent-title');
    await titlePart.hover();
    await canvas.testInPreviewFrame(TITLE, async (title) => {
      await expect(title).toHaveCSS('outline-style', 'dashed');
    });
    await expect(absent).toHaveCount(0);
    await tab.getByTestId('canvas-style-category-Spacing').hover();
    // As if the template printed no `title_attributes` this time.
    await canvas.testInPreviewFrame(TITLE, async (title) => {
      await title.evaluate((element) =>
        element.removeAttribute('data-canvas-style-part'),
      );
    });
    await titlePart.hover();
    await expect(absent).toHaveText(
      'Not in the current preview. The template may print this part only in some cases, or not at all.',
    );
    await tab.getByTestId('canvas-style-category-Spacing').hover();
    await expect(absent).toHaveCount(0);

    // The brand kit's option chips show the description before their hint.
    await canvas.openBrandKitPanel();
    await page.getByTestId('canvas-brand-kit-styles-tab-select').click();
    await page
      .getByTestId('canvas-brand-kit-style-spacing')
      .getByRole('button', { expanded: false })
      .click();
    await expect(page.getByTestId('canvas-option-chip-small')).toHaveAttribute(
      'title',
      'For dense content, such as lists.\nClick to turn off. Double-click to rename.',
    );

    // The brand kit replaces an option's description on this site: its chip
    // and the Style tab show the site's own.
    const brandKitSpacing = page.getByTestId('canvas-brand-kit-style-spacing');
    await brandKitSpacing.getByText('Option descriptions').click();
    const mediumDescription = brandKitSpacing.getByRole('textbox', {
      name: 'Description for the Medium option',
    });
    await mediumDescription.fill('For most sections.');
    await mediumDescription.press('Enter');
    await expect(page.getByTestId('canvas-option-chip-medium')).toHaveAttribute(
      'title',
      'For most sections.\nClick to turn off. Double-click to rename.',
    );
    await expect(brandKitSpacing).toContainText('Described');
    // The Style tab shows it in a tooltip once it has refetched the styles.
    // A radio that gains a description remounts inside a Tooltip and loses
    // focus, so focus it again until the tooltip opens.
    const medium = titleSpacing.getByRole('radio', { name: 'Medium' });
    await expect(async () => {
      await medium.blur();
      await medium.focus();
      await expect(page.getByRole('tooltip')).toHaveText('For most sections.', {
        timeout: 1000,
      });
    }).toPass({ timeout: 10_000 });

    // The brand kit can keep the AI assistant from picking an option, or the
    // whole style, while editors still can. The summary counts only offered
    // options, and Reset lets the AI assistant use them again.
    await brandKitSpacing.getByText('Options the AI assistant can use').click();
    await brandKitSpacing.getByRole('checkbox', { name: 'Medium' }).click();
    await expect(brandKitSpacing).toContainText('1 hidden from AI');
    await page.getByTestId('canvas-option-chip-medium').click();
    await expect(brandKitSpacing).toContainText('2 of 3');
    await expect(brandKitSpacing).not.toContainText('hidden from AI');
    await page.getByTestId('canvas-option-chip-medium').click();
    await expect(brandKitSpacing).toContainText('1 hidden from AI');
    const aiCanUse = brandKitSpacing.getByRole('checkbox', {
      name: 'AI assistant can use this style',
    });
    await aiCanUse.click();
    await expect(brandKitSpacing).toContainText('Hidden from AI');
    await expect(
      brandKitSpacing.getByText('Options the AI assistant can use'),
    ).toHaveCount(0);
    await brandKitSpacing.getByRole('button', { name: 'Reset' }).click();
    await expect(aiCanUse).toBeChecked();
    await expect(brandKitSpacing).not.toContainText(/hidden from AI/i);
  });

  test('Styles are read-only where the layout API denies them', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.loginAsAdmin();
    await installStylePolyfill(page);
    const canvasPage = await canvas.createCanvas();
    // A non-default translation's layout responses deny styles, because
    // styles are shared by all translations. Stand in for one.
    await page.route('**/canvas/api/v0/layout/**', denyStyles);
    await canvas.openCanvas(canvasPage);
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: TEASER });
    await canvas.clickPreviewComponent(TEASER);
    await page.getByTestId('canvas-settings-tab-style').click();
    const tab = page.getByTestId('canvas-style-tab');
    await expect(tab).toContainText(
      'Style is shared with all languages. Change it in English.',
    );
    await expect(tab.getByTestId('canvas-style-add-part-title')).toHaveCount(0);

    // With the layout API's own capabilities, the admin may change styles.
    await page.unroute('**/canvas/api/v0/layout/**', denyStyles);
    await page.reload();
    await canvas.clickPreviewComponent(TEASER);
    await page.getByTestId('canvas-settings-tab-style').click();
    await expect(tab.getByTestId('canvas-style-add-part-title')).toBeVisible();
    await expect(tab).not.toContainText('Style is shared with all languages.');
  });

  test('Responsive styles are edited where they are set', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.loginAsAdmin();
    await installStylePolyfill(page);
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: SECTION });
    await canvas.clickPreviewComponent(SECTION);
    await page.getByTestId('canvas-settings-tab-style').click();

    // The editor previews Tablet, but a first value applies to every size.
    const alignment = page.getByTestId('canvas-style-alignment');
    const label = alignment.getByRole('button', {
      name: 'Alignment',
      exact: true,
    });
    // An icon's tooltip names the option, then its description.
    await alignment.getByRole('radio', { name: 'Center' }).hover();
    await expect(page.getByRole('tooltip')).toHaveText(
      'CenterFor short text, such as headings.',
    );
    await alignment.getByRole('radio', { name: 'Center' }).click();
    await canvas.testInPreviewFrame('.styled-section', async (section) => {
      await expect(section).toHaveClass(/\btext-center\b/);
      await expect(section).not.toHaveClass(/md:/);
    });
    await label.click();
    await expect(page.getByTestId('canvas-style-origin')).toHaveText(
      'Set for all sizes.',
    );

    // A value for Tablet and wider is an explicit choice; phones keep theirs.
    await page.getByTestId('canvas-style-override').click();
    await alignment.getByRole('radio', { name: 'End' }).click();
    await canvas.testInPreviewFrame('.styled-section', async (section) => {
      await expect(section).toHaveClass(/\btext-center\b/);
      await expect(section).toHaveClass(/\bmd:text-right\b/);
    });

    // The Mobile preview edits the value every size shares, and the label's
    // menu names the sizes each value covers.
    await previewAt(page, 'Mobile');
    await label.click();
    await expect(page.getByTestId('canvas-style-origin')).toHaveText(
      'Set for Mobile only. Tablet and wider: End.',
    );
    await page.keyboard.press('Escape');
    await expect(
      alignment.getByRole('radio', { name: 'Center' }),
    ).toHaveAttribute('data-state', 'on');
    await alignment.getByRole('radio', { name: 'Start' }).click();
    await canvas.testInPreviewFrame('.styled-section', async (section) => {
      await expect(section).toHaveClass(/\btext-left\b/);
      await expect(section).toHaveClass(/\bmd:text-right\b/);
    });

    // Reset in the Tablet preview clears the Tablet value only.
    await previewAt(page, 'Tablet');
    await label.click();
    await expect(page.getByRole('button', { name: /^Reset/ })).toContainText(
      'Back to the value set for all sizes',
    );
    await page.getByRole('button', { name: /^Reset/ }).click();
    await canvas.testInPreviewFrame('.styled-section', async (section) => {
      await expect(section).toHaveClass(/\btext-left\b/);
      await expect(section).not.toHaveClass(/md:/);
    });
    await expect(
      alignment.getByRole('radio', { name: 'Start' }),
    ).toHaveAttribute('data-state', 'on');

    // An option that shows only on hover is previewed by forcing the state.
    const previewState = page.getByTestId('canvas-style-preview-state');
    await page
      .getByTestId('canvas-style-highlight')
      .getByRole('radio', { name: 'On hover' })
      .click();
    await canvas.testInPreviewFrame('.styled-section', async (section) => {
      await expect(section).toHaveClass(/\bhover:is-highlighted\b/);
      await expect(section).toHaveCSS('outline-style', 'none');
    });
    await previewState.getByRole('radio', { name: 'Hover' }).click();
    await canvas.testInPreviewFrame('.styled-section', async (section) => {
      await expect(section).toHaveCSS('outline-style', 'solid');
    });
    await previewState.getByRole('radio', { name: 'None' }).click();
    await canvas.testInPreviewFrame('.styled-section', async (section) => {
      await expect(section).toHaveCSS('outline-style', 'none');
      await expect(section).not.toHaveAttribute('data-canvas-force-state');
    });
  });

  test('A value for a size the style no longer varies by can be removed', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.loginAsAdmin();
    await installStylePolyfill(page);
    // A site style library style varies by breakpoint until it opts out.
    const token = await (await page.request.get('/session/token')).text();
    const library = (responsive?: false) => ({
      headers: { 'X-CSRF-Token': token },
      data: {
        id: 'brand',
        label: 'Brand',
        styles: {
          surface: {
            label: 'Surface',
            responsive,
            options: {
              dark: { label: 'Dark', value: 'surface-dark' },
              light: { label: 'Light', value: 'surface-light' },
            },
          },
          // Wide reads a custom property nothing defines. Spaced reads
          // `--gap`, which Wide sets inline.
          rhythm: {
            label: 'Rhythm',
            attribute: 'style',
            options: {
              wide: { label: 'Wide', value: '--gap: var(--space-undefined)' },
              spaced: { label: 'Spaced', value: 'margin-block: var(--gap)' },
            },
          },
        },
      },
    });
    const created = await page.request.post(
      '/canvas/api/v0/config/style_library',
      library(),
    );
    expect(created.ok(), await created.text()).toBe(true);
    await canvas.openCanvas(await canvas.createCanvas());
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: SECTION });
    await canvas.clickPreviewComponent(SECTION);
    await page.getByTestId('canvas-settings-tab-style').click();
    const surface = page.getByTestId('canvas-style-surface');
    await surface.getByRole('radio', { name: 'Dark' }).click();
    await surface.getByRole('button', { name: 'Surface', exact: true }).click();
    await page.getByTestId('canvas-style-override').click();
    await surface.getByRole('radio', { name: 'Light' }).click();
    await canvas.testInPreviewFrame('.styled-section', async (section) => {
      await expect(section).toHaveClass(/\bsurface-dark\b/);
      await expect(section).toHaveClass(/\bmd:surface-light\b/);
    });

    // Once it opts out, the Tablet value no longer renders. Remove clears
    // that value and keeps the one for every size.
    const updated = await page.request.patch(
      '/canvas/api/v0/config/style_library/brand',
      library(false),
    );
    expect(updated.ok(), await updated.text()).toBe(true);
    await page.reload();
    await canvas.clickPreviewComponent(SECTION);
    await page.getByTestId('canvas-settings-tab-style').click();
    const notice = page.getByTestId('canvas-style-degraded-surface');
    await expect(notice).toContainText(
      'Surface (Tablet and wider): Light. Set for a screen size this style no longer varies by.',
    );
    // The component's Layers row warns until the value is removed.
    await canvas.openLayersPanel();
    const rowWarning = page.getByTestId('canvas-layer-style-warning');
    await expect(rowWarning).toBeVisible();
    await notice.getByRole('button', { name: 'Remove' }).click();
    await expect(notice).toHaveCount(0);
    await expect(rowWarning).toHaveCount(0);
    await expect(surface.getByRole('radio', { name: 'Dark' })).toHaveAttribute(
      'data-state',
      'on',
    );
    await canvas.testInPreviewFrame('.styled-section', async (section) => {
      await expect(section).toHaveClass(/\bsurface-dark\b/);
      await expect(section).not.toHaveClass(/md:/);
    });

    await test.step('A value set only for a screen size that does not exist names that value', async () => {
      await page.route('**/canvas/api/v0/layout/**', surfaceAtUnknownSize);
      await page.reload();
      await canvas.clickPreviewComponent(SECTION);
      await page.getByTestId('canvas-settings-tab-style').click();
      // Light is still an option: the screen size is what is gone.
      await expect(notice).toContainText(
        'Surface: Light. Set for a screen size this style no longer varies by.',
      );
      await page.unroute('**/canvas/api/v0/layout/**', surfaceAtUnknownSize);
    });

    await test.step('The brand kit marks a style whose options read an undefined custom property', async () => {
      await canvas.openBrandKitPanel();
      await page.getByTestId('canvas-brand-kit-styles-tab-select').click();
      // `--gap` is set inline by another option, so only the undefined one
      // is listed.
      await expect(
        page.getByTestId('canvas-brand-kit-style-undefined-rhythm'),
      ).toHaveText('Undefined --space-undefined');
      await expect(
        page.getByTestId('canvas-brand-kit-style-undefined-surface'),
      ).toHaveCount(0);
    });
  });
});
