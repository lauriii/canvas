import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Page } from '@playwright/test';

/**
 * The brand kit style guide: theme design tokens on core's design tokens API.
 *
 * The test theme declares tokens in its tokens.yml and sets the same CSS
 * variables in its own `:root` rule, so these tests also prove that published
 * values win over the theme's defaults, with CSS aggregation on.
 *
 * @see tests/modules/canvas_test_design_tokens_theme
 */

const PRIMARY = '[data-token-path="color.semantic.primary"]';
const BODY_FONT = '[data-token-path="font.body"]';
const SPACING_MD = '[data-token-path="spacing.md"]';
const TYPE_HEADING = '[data-token-path="type.heading"]';

/** The theme's own value, from its CSS and its tokens.yml. */
const THEME_PRIMARY = '#0055aa';

/** A front-end page, rendered by the default theme. */
const frontEndVariable = async (page: Page, variable: string) => {
  const frontEnd = await page.context().newPage();
  await frontEnd.goto('/user/login');
  const value = await frontEnd
    .locator('html')
    .evaluate(
      (html, name) => getComputedStyle(html).getPropertyValue(name).trim(),
      variable,
    );
  await frontEnd.close();
  return value;
};

/** Theme values are listed after the brand kit's own, in the type's tab. */
const openBrandKitTab = async (
  page: Page,
  tab: 'colors' | 'fonts' | 'spacing',
) => {
  await page.getByTestId('canvas-side-menu').getByLabel('Brand Kit').click();
  await page.getByTestId(`canvas-brand-kit-${tab}-tab-select`).click();
  await expect(
    page
      .getByTestId(`canvas-brand-kit-${tab}-tab-content`)
      .getByTestId('canvas-theme-tokens'),
  ).toBeVisible();
};

/** Opens a theme value's editor, next to its row. */
const edit = async (page: Page, row: string) => {
  await page.locator(row).click();
  const editor = page.getByTestId('canvas-theme-token-popover');
  await expect(editor).toBeVisible();
  return editor;
};

const closeEditor = async (page: Page) => {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('canvas-theme-token-popover')).toBeHidden();
};

const turnOn = async (page: Page) => {
  await page
    .getByTestId('canvas-style-guide-banner')
    .getByRole('button', { name: 'Turn on' })
    .click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Turn on' })
    .click();
};

/** Discards one pending change from the Review changes popover. */
const discardChange = async (page: Page, label: string) => {
  await page.getByRole('button', { name: /Review \d+ changes?/ }).click();
  const review = page.getByTestId('canvas-publish-reviews-content');
  await expect(review).toContainText('Design values');
  const change = review.locator('[data-testid="pending-change-row"]', {
    hasText: label,
  });
  await change.hover();
  await change.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('menuitem', { name: 'Discard changes' }).click();
};

test.describe('brand kit style guide', () => {
  test.beforeEach(async ({ drupal, page }) => {
    await drupal.loginAsAdmin();
    // Make the test theme the default theme.
    await page.goto('/admin/appearance');
    await page
      .locator('a[href*="theme=canvas_test_design_tokens_theme"]', {
        hasText: 'Install and set as default',
      })
      .click();
    await expect(page.locator('[data-drupal-messages]')).toContainText(
      'is now the default theme',
    );
    const response = await page.request.get(
      '/canvas/api/v0/config/brand_kit/global',
    );
    expect(response.ok(), `${response.status()} ${await response.text()}`).toBe(
      true,
    );
    const brandKit = await response.json();
    // CI runs Playwright on a core version without the design tokens API.
    // eslint-disable-next-line playwright/no-skipped-test
    test.skip(
      !brandKit.designTokens?.available,
      'Requires the design tokens API of Drupal core 11.5 or later.',
    );
  });

  test('stage, preview, publish and reset a theme color', async ({
    page,
    canvas,
  }) => {
    await canvas.openCanvas(await canvas.createCanvas());
    await openBrandKitTab(page, 'colors');

    // Off: the theme's colors are listed after the site colors, read-only,
    // with an offer to turn them on. Other values get their own tab.
    await expect(
      page.getByTestId('canvas-brand-kit-colors-tab-content'),
    ).toContainText('Site colors');
    await expect(
      page.getByTestId('canvas-brand-kit-spacing-tab-select'),
    ).toBeVisible();
    const banner = page.getByTestId('canvas-style-guide-banner');
    await expect(banner).toContainText('defines 7 design values');
    await expect(await edit(page, PRIMARY)).toContainText(
      'Turn on design values to change this.',
    );
    await closeEditor(page);
    await banner.getByRole('button', { name: 'Turn on' }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('This changes your live site now.');
    await confirm.getByRole('button', { name: 'Turn on' }).click();

    // On: turning it on changes no value.
    let editor = await edit(page, PRIMARY);
    await expect(editor.getByLabel('Red value')).toHaveValue('0');
    expect(await frontEndVariable(page, '--color-semantic-primary')).toBe(
      THEME_PRIMARY,
    );

    // A draft previews at once, but is not live.
    for (const [channel, value] of [
      ['Red', '255'],
      ['Green', '0'],
      ['Blue', '0'],
    ]) {
      await editor.getByLabel(`${channel} value`).fill(value);
      await editor.getByLabel(`${channel} value`).press('Tab');
    }
    await expect(editor).toContainText('Draft');
    await expect(page.locator(PRIMARY)).toContainText('Draft');
    await closeEditor(page);
    await canvas.testInPreviewFrame('html', async (html) => {
      expect(
        await html.evaluate((el) =>
          getComputedStyle(el).getPropertyValue('--color-semantic-primary'),
        ),
      ).toBe('#ff0000');
    });
    expect(await frontEndVariable(page, '--color-semantic-primary')).toBe(
      THEME_PRIMARY,
    );

    // Publishing applies the draft over the theme's own `:root` rule.
    await canvas.publishAllChanges(['Color / Semantic / Primary']);
    await expect(page.locator(PRIMARY)).toContainText('Customized');
    await expect(async () => {
      expect(await frontEndVariable(page, '--color-semantic-primary')).toBe(
        '#ff0000',
      );
    }).toPass();

    // Reset to default is a draft too, published like any other.
    editor = await edit(page, PRIMARY);
    await editor.getByRole('button', { name: 'Reset to default' }).click();
    await expect(page.locator(PRIMARY)).toContainText('Draft');
    await expect(editor.getByLabel('Red value')).toHaveValue('0');
    await closeEditor(page);
    await canvas.publishAllChanges(['Color / Semantic / Primary']);
    await expect(page.locator(PRIMARY)).not.toContainText('Customized');
    await expect(async () => {
      expect(await frontEndVariable(page, '--color-semantic-primary')).toBe(
        THEME_PRIMARY,
      );
    }).toPass();
  });

  test('a font family Canvas cannot save, and discarding a draft', async ({
    page,
    canvas,
  }) => {
    await canvas.openCanvasRoot();
    await openBrandKitTab(page, 'fonts');
    await turnOn(page);
    const row = page.locator(BODY_FONT);

    // The theme declares "Font 3", which core would emit unquoted: the
    // theme's to fix, or the site builder's to remove.
    const editor = await edit(page, BODY_FONT);
    await expect(editor).toContainText(
      "From the theme, and browsers can't read this name.",
    );
    await expect(row).not.toContainText('Draft');

    // Once it is removed, the stack saves as a draft.
    await editor.getByRole('button', { name: 'Remove Font 3' }).click();
    await expect(row).toContainText('Draft');

    // Families are added from a menu, and reordered from their handle.
    await editor.getByRole('combobox', { name: /Add a family/ }).fill('dana');
    await page.getByRole('option', { name: 'Verdana' }).click();
    await expect(row).toContainText('serif, Verdana');
    await editor.getByRole('button', { name: 'Reorder Verdana' }).focus();
    await page.keyboard.press('Enter');
    const dragged = editor.locator('li[data-dragging]');
    await expect(dragged).toHaveCount(1);
    await page.keyboard.press('ArrowUp');
    await expect(dragged).toHaveAttribute('style', /translate/);
    // The family it moved over makes room: the drop has a target.
    await expect(
      editor.locator('li:not([data-dragging])', { hasText: 'serif' }),
    ).toHaveAttribute('style', /translate3d\(0px, [1-9]/);
    await page.keyboard.press('Enter');
    await expect(row).toContainText('Verdana, serif');
    await closeEditor(page);

    // Discarding it in Review changes removes the draft. Nothing went live.
    await discardChange(page, 'Font / Body');
    await expect(row).not.toContainText('Draft');
    await expect(row).toContainText('Font 3');
    // While on, the live site has the declared value, at zero specificity.
    // Aggregated CSS drops the space after a comma.
    expect(await frontEndVariable(page, '--font-body')).toMatch(
      /^Font 3, ?serif$/,
    );
  });

  test('spacing and typography drafts', async ({ page, canvas }) => {
    await canvas.openCanvas(await canvas.createCanvas());
    await openBrandKitTab(page, 'spacing');
    await turnOn(page);
    const previewVariable = async (variable: string, expected: string) =>
      canvas.testInPreviewFrame('html', async (html) => {
        expect(
          await html.evaluate(
            (el, name) => getComputedStyle(el).getPropertyValue(name).trim(),
            variable,
          ),
        ).toBe(expected);
      });

    // Switching the unit converts the value, at 16px per rem.
    const spacing = page.locator(SPACING_MD);
    let editor = await edit(page, SPACING_MD);
    const md = editor.getByLabel('md value');
    await expect(md).toHaveValue('16');
    await editor.getByLabel('md unit').click();
    await page.getByRole('option', { name: 'rem' }).click();
    await expect(md).toHaveValue('1');
    // A rem value shows its px size inside the field.
    await expect(editor).toContainText('16px');

    // Invalid input stays in the field, and stages nothing.
    await md.fill('1..5');
    await expect(editor).toContainText('Enter a number.');
    await md.fill('1.5');
    await expect(spacing).toContainText('Draft');
    await expect(spacing).toContainText('1.5rem');
    await expect(editor).toContainText(/Theme default\s*16px/);
    await closeEditor(page);
    await previewVariable('--spacing-md', '1.5rem');
    expect(await frontEndVariable(page, '--spacing-md')).toBe('16px');

    // Typography is the `font` shorthand. Arrow keys step number fields.
    await page.getByTestId('canvas-brand-kit-fonts-tab-select').click();
    const heading = page.locator(TYPE_HEADING);
    editor = await edit(page, TYPE_HEADING);
    await editor.getByLabel('Heading size value').fill('39');
    await editor.getByLabel('Heading size value').press('ArrowUp');
    await expect(editor.getByLabel('Heading size value')).toHaveValue('40');
    await editor.getByLabel('Heading line height').fill('1.3');
    // Weights step by 100.
    await editor.getByLabel('Heading weight', { exact: true }).press('ArrowUp');
    await expect(heading).toContainText('Draft');
    await expect(heading).toContainText('800 · 40px/1.3');
    await closeEditor(page);
    await previewVariable('--type-heading', '800 40px/1.3 Georgia, serif');

    // Discarding the spacing draft restores the theme's value in the preview.
    await discardChange(page, 'Spacing / md');
    await page.getByTestId('canvas-brand-kit-spacing-tab-select').click();
    await expect(spacing).not.toContainText('Draft');
    await expect(spacing).toContainText('16px');
    await previewVariable('--spacing-md', '16px');
    expect(await frontEndVariable(page, '--type-heading')).toMatch(
      /^700 32px\/1\.2 Georgia, ?serif$/,
    );

    // A value of the site's own joins the theme's scale, as a draft.
    await page.getByRole('button', { name: 'Add a value' }).click();
    const form = page.getByTestId('canvas-theme-token-add');
    await form.getByLabel('Name').fill('xl');
    await expect(form).toContainText('--spacing-xl');
    await form.getByLabel('xl value').fill('48');
    await form.getByRole('button', { name: 'Add' }).click();
    const xl = page.locator('[data-token-path="spacing.xl"]');
    await expect(xl).toContainText('48px');
    await expect(xl).toContainText('New');
    await previewVariable('--spacing-xl', '48px');
    expect(await frontEndVariable(page, '--spacing-xl')).toBe('');
    // A taken name is refused.
    await page.getByRole('button', { name: 'Add a value' }).click();
    await form.getByLabel('Name').fill('md');
    await form.getByRole('button', { name: 'Add' }).click();
    await expect(form.getByRole('alert')).toHaveText('This name is taken.');
    await page.keyboard.press('Escape');

    // Deleting a value never published removes it at once, after a
    // confirmation that says what uses it.
    editor = await edit(page, '[data-token-path="spacing.xl"]');
    await expect(editor).toContainText('Added in the Brand Kit');
    await editor.getByRole('button', { name: 'Delete' }).click();
    const confirmDelete = page.getByRole('alertdialog');
    await expect(confirmDelete).toContainText('never published');
    await expect(confirmDelete).toContainText('Nothing uses it.');
    await confirmDelete.getByRole('button', { name: 'Delete' }).click();
    await expect(xl).toHaveCount(0);
  });

  test('a component prop picks a design value', async ({
    page,
    canvas,
    drupal,
  }) => {
    // Components of a new default theme are generated on a cache rebuild.
    await drupal.clearCache();
    await canvas.openCanvas(await canvas.createCanvas());
    await openBrandKitTab(page, 'spacing');
    await turnOn(page);
    // A value the site adds is offered too, while it is a draft.
    await page.getByRole('button', { name: 'Add a value' }).click();
    const form = page.getByTestId('canvas-theme-token-add');
    await form.getByLabel('Name').fill('xl');
    await form.getByLabel('xl value').fill('48');
    await form.getByRole('button', { name: 'Add' }).click();
    await expect(page.locator('[data-token-path="spacing.xl"]')).toBeVisible();

    await canvas.openLibraryPanel();
    await canvas.addComponent({
      id: 'sdc.canvas_test_design_tokens_theme.spaced-box',
    });
    const box = async (style: string) =>
      canvas.testInPreviewFrame('[data-spaced-box]', async (element) => {
        await expect(element).toHaveAttribute('style', style);
      });

    // The prop stores a reference, and the template gets the CSS variable.
    await box('padding: var(--spacing-md);');
    // The picker lists values with their visuals and values, drafts included.
    const padding = page.getByRole('button', { name: /^Padding:/ });
    await expect(padding).toContainText('md');
    await padding.click();
    await expect(
      page.getByRole('menuitemradio', { name: /^md/ }),
    ).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('menuitemradio', { name: /^xl/ }).click();
    await expect(padding).toContainText('xl48px');
    await box('padding: var(--spacing-xl);');
    await canvas.testInPreviewFrame('[data-spaced-box]', async (element) => {
      expect(
        await element.evaluate((el) => getComputedStyle(el).paddingTop),
      ).toBe('48px');
    });
  });
});
