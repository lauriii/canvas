import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

test.use({
  modules: ['canvas_test_sdc'],
  enableTestExtensions: true,
});

test.describe('Prop adapters', () => {
  test.beforeEach(async ({ drupal }) => {
    // A full journey (recipe, module install, template build, transform
    // config, publish, rendered output) legitimately needs more than the
    // default budget. TRICKY: this must be marked here rather than in the
    // test body, because hooks are budgeted before the body runs.
    test.slow();
    await drupal.loginAsAdmin();
    await drupal.applyRecipe(
      `modules/contrib/canvas/tests/fixtures/recipes/article_translation`,
    );
    await drupal.installModules(['canvas_test_article_fields']);
    await drupal.addPermissions({
      role: 'editor',
      permissions: [
        'use editorial transition create_new_draft',
        'use editorial transition publish',
        'edit any article content',
      ],
    });
    await drupal.logout();
  });

  test('Configure an Equals transform on a heading prop', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvasRoot();
    await canvas.openTemplatesPanel();

    // Build an Article "Full content" template with a hero component.
    await canvas.addTemplate('Article', 'Full content');
    await page.getByTestId('template-list-item-article-Full content').click();
    expect(page.url()).toContain('canvas/template/node/article/full/1');
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: 'sdc.canvas_test_sdc.my-hero' });

    // Open the heading prop linker and pick the "Equals" transform from the
    // Transform submenu of the dropdown.
    await page.getByLabel('Link heading to an other field').click();
    await page.locator('[data-transform-menu="heading"]').click();
    await page.locator('[data-transform-option="equals"]').click();

    const panel = page.getByTestId('adapter-config-panel');
    await expect(panel).toBeVisible();

    // Bind value → the Title field. The field picker is a nested dropdown:
    // open its trigger, then pick the top-level "Title" leaf.
    const valueRow = panel.getByTestId('adapter-input-value');
    await valueRow.getByTestId('adapter-field-trigger').click();
    await page.getByRole('menuitem', { name: 'Title', exact: true }).click();

    // Bind comparison → the literal "x". What a condition tests against is
    // usually typed, so this slot opens on the literal editor although
    // fields are offered for it.
    const comparisonRow = panel.getByTestId('adapter-input-comparison');
    await expect(
      comparisonRow.getByRole('radio', { name: 'Value' }),
    ).toBeChecked();
    // Each slot control is named after its slot.
    await panel
      .getByRole('textbox', { name: 'Comparison', exact: true })
      .fill('x');

    // Bind then → the literal "Free".
    const thenRow = panel.getByTestId('adapter-input-then');
    await thenRow.getByRole('radio', { name: 'Value' }).click();
    await panel
      .getByRole('textbox', { name: 'Then', exact: true })
      .fill('Free');

    // `heading` is a REQUIRED prop, so the conditional's else branch is
    // required too (a non-matching value must not empty a required prop) and
    // is therefore shown expanded rather than behind an adder. Bind it to the
    // Title field.
    // @see \Drupal\canvas\ShapeMatcher\PropSourceSuggester::buildAdapterSuggestions()
    const elseRow = panel.getByTestId('adapter-input-else');
    await elseRow.getByTestId('adapter-field-trigger').click();
    await page.getByRole('menuitem', { name: 'Title', exact: true }).click();

    // The live preview evaluates against the preview entity (Article One).
    // Its title does not equal "x", so the else branch — the title itself —
    // is returned.
    await expect(panel.getByTestId('adapter-preview')).toContainText(
      'Article One',
    );

    await page.getByTestId('adapter-apply').click();
    await expect(panel).toBeHidden();

    // The prop shows as linked to the adapter source.
    await expect(page.getByTestId('linked-field-box-heading')).toBeVisible();
    await expect(page.getByTestId('linked-field-label-heading')).toContainText(
      'Equals',
    );

    // The editor preview renders the evaluated value.
    await canvas.testInPreviewFrame(
      '[data-component-id="canvas_test_sdc:my-hero"] h1',
      async (h1) => {
        await expect(h1).toContainText('Article One');
      },
    );

    await canvas.publishAllChanges();

    // The published article renders the transformed value.
    await page.goto('/article-one');
    await expect(page.locator('h1.my-hero__heading')).toHaveText('Article One');
  });

  test('Configure a Combine transform with the pill editor', async ({
    page,
    drupal,
    canvas,
  }) => {
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvasRoot();
    await canvas.openTemplatesPanel();

    await canvas.addTemplate('Article', 'Full content');
    await page.getByTestId('template-list-item-article-Full content').click();
    expect(page.url()).toContain('canvas/template/node/article/full/1');
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: 'sdc.canvas_test_sdc.my-hero' });

    // Open the heading prop linker and pick the "Combine" transform.
    await page.getByLabel('Link heading to an other field').click();
    await page.locator('[data-transform-menu="heading"]').click();
    await page.locator('[data-transform-option="combine"]').click();

    const panel = page.getByTestId('adapter-config-panel');
    await expect(panel).toBeVisible();

    // Closing the panel returns focus to the prop's linker button.
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(panel).toBeHidden();
    await expect(
      page.getByLabel('Link heading to an other field'),
    ).toBeFocused();
    await page.getByLabel('Link heading to an other field').click();
    await page.locator('[data-transform-menu="heading"]').click();
    await page.locator('[data-transform-option="combine"]').click();
    await expect(panel).toBeVisible();

    // The Combine editor is a token/pill editor, not per-slot rows: type a
    // literal prefix, then insert the Title field as a pill.
    const editor = panel.getByTestId('combine-editor');
    await expect(editor).toBeVisible();
    await editor
      .getByRole('textbox', { name: 'Combined text 1', exact: true })
      .fill('Re: ');
    await panel.getByTestId('combine-insert-field').click();
    await page.getByRole('menuitem', { name: 'Title', exact: true }).click();

    // The pill renders and the live preview concatenates literal + field.
    await expect(editor.getByText('Title', { exact: true })).toBeVisible();
    await expect(panel.getByTestId('adapter-preview')).toContainText(
      'Re: Article One',
    );

    // A rejected layout update keeps the panel open with its configuration
    // and shows the server's message.
    const layoutUpdate =
      /\/canvas\/api\/v0\/layout-content-template\/[^/]+\/\d+/;
    await page.route(layoutUpdate, async (route) => {
      if (route.request().method() !== 'PATCH') {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 422,
        json: { errors: [{ detail: 'Rejected for testing' }] },
      });
    });
    await page.getByTestId('adapter-apply').click();
    await expect(panel.getByTestId('adapter-apply-error')).toContainText(
      'Rejected for testing',
    );
    await expect(editor.getByText('Title', { exact: true })).toBeVisible();
    await page.unroute(layoutUpdate);

    await page.getByTestId('adapter-apply').click();
    await expect(panel).toBeHidden();

    await expect(page.getByTestId('linked-field-label-heading')).toContainText(
      'Compose text',
    );
    // The editor preview re-renders with the combined value. (The full
    // publish-and-render pipeline is already covered by the Equals test.)
    await canvas.testInPreviewFrame(
      '[data-component-id="canvas_test_sdc:my-hero"] h1',
      async (h1) => {
        await expect(h1).toContainText('Re: Article One');
      },
    );
  });
});
