import { expect } from '@playwright/test';

import { isolatedPerTest as test } from '../../fixtures/test.js';

import type { Locator } from '@playwright/test';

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

    // The field menu of "Add field" replaces the value of a prop that holds
    // its example value. It lists the fields that reach the prop through a
    // conversion: a date is linked at once, as a date conversion with a
    // default format. The text prop shows the conversion as one pill in its
    // input, which names the conversion and the field.
    await page.getByLabel('Add field to heading').click();
    await page
      .getByRole('menuitem', {
        name: 'Authored on, Date conversion',
        exact: true,
      })
      .click();
    const tokenText = page.getByTestId('token-text-heading');
    const onePill = tokenText.getByRole('button', {
      name: /^Show the settings of /,
    });
    await expect(onePill).toHaveAccessibleName(
      /^Show the settings of Date conversion\b/,
    );
    await expect(page.getByTestId('linked-field-label-heading')).toHaveCount(0);

    // The pill opens the transform panel, as the badge of a prop that holds
    // a chain does: its field row holds the field, and its steps the
    // transform.
    const panel = page.getByTestId('adapter-config-panel');
    const linkIcon = page.getByLabel('Add field to heading');
    // The form of the component can be rendered anew a moment after an undo,
    // which closes a menu that was just opened: the menu is opened again.
    const editTransform = async () => {
      await expect(async () => {
        if (await page.getByRole('menu').count()) {
          await page.keyboard.press('Escape');
        }
        // The badge, or the pill of a text of one pill.
        await page
          .getByTestId('linked-field-box-heading')
          .getByRole('button', {
            name: /Edit the link$|^Show the settings of /,
          })
          .first()
          .click({ timeout: 5000 });
        await expect(panel).toBeVisible({ timeout: 5000 });
      }).toPass({ timeout: 60_000 });
    };
    await editTransform();
    await expect(page.getByTestId('transform-field-heading')).toHaveText(
      'Authored on',
    );
    // The format lists the date formats of the site, by their labels.
    const format = panel.getByRole('combobox', { name: 'Format' });
    await expect(format).toHaveText('Default medium date');
    // An edit is applied once its preview succeeded.
    await format.click();
    await page
      .getByRole('option', { name: 'Default short date', exact: true })
      .click();
    await expect(page.getByTestId('adapter-apply')).toBeEnabled();
    await page.getByTestId('adapter-apply').click();
    await expect(panel).toBeHidden();
    // "Add field" of the prop takes the focus from the panel that is gone.
    await expect(linkIcon).toBeFocused();
    // An undo with the focus on the prop keeps the focus there, also once the
    // form of the component is rendered anew, not on the page, where
    // Backspace would delete the component.
    const formUpdate = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        response.url().includes('/canvas/api/v0/form/component-instance/'),
    );
    await page.keyboard.press('ControlOrMeta+z');
    await formUpdate;
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await expect(linkIcon).toBeFocused();
    await page.keyboard.press('Backspace');
    // Backspace and Delete on the pill do not delete the component.
    await onePill.focus();
    await page.keyboard.press('Delete');
    // The editor would have removed the component by the next frames.
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await expect(page.getByTestId('linked-field-box-heading')).toBeVisible();
    // The undo restored the stored format.
    await editTransform();
    await expect(format).toHaveText('Default medium date');
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(panel).toBeHidden();

    // "Add field" of a text of one pill inserts at the cursor.
    await expect(async () => {
      if (await page.getByRole('menu').count()) {
        await page.keyboard.press('Escape');
      }
      await linkIcon.click({ timeout: 5000 });
      await expect(
        page.getByRole('menu', { name: 'Fields to insert into heading' }),
      ).toContainText('Inserted at the cursor', { timeout: 5000 });
    }).toPass({ timeout: 60_000 });
    await page.keyboard.press('Escape');
    // Every transform stays available in the field row of the panel: the
    // transforms that test a value are one "Condition" entry in its "Use a
    // transform" submenu, which takes the place of the steps.
    await editTransform();
    await page.getByTestId('transform-field-heading').click();
    await page.locator('[data-transform-menu="heading"]').click();
    await expect(page.locator('[data-transform-option="equals"]')).toHaveCount(
      0,
    );
    await page.locator('[data-transform-option="condition"]').click();
    await expect(panel).toBeVisible();

    // A condition is one row: the field, then an operator. A new one tests
    // whether the field is set, which needs no value to compare with.
    const conditionRow = panel.locator('[data-condition-row]');
    const operator = panel.getByTestId('adapter-condition-operator');
    await expect(operator).toHaveText('is set');
    await expect(panel.getByTestId('adapter-input-comparison')).toHaveCount(0);

    // Bind the field → the Published checkbox. The field picker is a nested
    // dropdown: open its trigger, then pick a top-level leaf. A checkbox is
    // on or off.
    await conditionRow.getByTestId('adapter-field-trigger').click();
    await page
      .getByRole('menuitem', { name: 'Published', exact: true })
      .click();
    await operator.click();
    await expect(page.getByRole('option')).toHaveText([
      'is on',
      'is off',
      'is set',
      'is not set',
      'does not equal',
    ]);
    await page.getByRole('option', { name: 'is off', exact: true }).click();
    // "is off" is Equals with the text that No stores: nothing to type.
    await expect(operator).toHaveText('is off');
    // The operator keeps the focus. It stays in the panel, where Backspace
    // does not delete the selected component.
    await expect(operator).toBeFocused();
    await expect(panel.getByTestId('adapter-input-comparison')).toHaveCount(0);

    // Bind the field → the Title field. Equals offers it: the condition
    // stays Equals, and the value to compare with is typed. It holds the
    // text that No stores. What a condition tests against is usually typed,
    // so it opens on the literal editor although fields are offered for it.
    // The Field row names the field of the condition now, and is its one
    // control: the condition names it, without a picker of its own.
    await expect(conditionRow.getByTestId('adapter-field-above')).toHaveText(
      'Published',
    );
    await expect(conditionRow.getByTestId('adapter-field-trigger')).toHaveCount(
      0,
    );
    await page.getByTestId('transform-field-heading').click();
    await page
      .locator('[role="menu"] [data-link-suggestion-option="Title"]')
      .first()
      .click();
    await expect(operator).toHaveText('equals');
    const comparisonRow = panel.getByTestId('adapter-input-comparison');
    await expect(
      comparisonRow.getByRole('radio', { name: 'Value' }),
    ).toBeChecked();
    const comparisonText = panel.getByRole('textbox', {
      name: 'Value',
      exact: true,
    });
    await expect(comparisonText).toHaveValue('false');

    // Bind the value to compare with → the literal "x".
    await comparisonText.fill('x');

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

    // The prop shows the condition as one pill in its input, which names the
    // condition, not the date conversion that it replaced.
    await expect(page.getByTestId('linked-field-box-heading')).toBeVisible();
    await expect(page.getByTestId('linked-field-label-heading')).toHaveCount(0);
    await expect(onePill).toHaveCount(1);
    await expect(onePill).toHaveAccessibleName(
      /^Show the settings of (Condition|Equals)\b/,
    );
    await expect(tokenText.getByRole('textbox')).toHaveValue('');

    // The editor preview renders the evaluated value.
    await canvas.testInPreviewFrame(
      '[data-component-id="canvas_test_sdc:my-hero"] h1',
      async (h1) => {
        await expect(h1).toContainText('Article One');
      },
    );

    // A second condition takes the first one as its `else`: "if the article
    // is not published then Unpublished, else (the previous step)". In a
    // later step the primary input and the inputs that mirror the prop
    // offer the previous step, which starts in the primary input. The pill
    // opens the panel with the condition, whose field row names its field.
    await editTransform();
    await expect(page.getByTestId('transform-field-heading')).toHaveText(
      'Title',
    );
    await panel.getByTestId('adapter-add-step').click();
    await page
      .getByRole('menuitem', { name: 'Condition', exact: true })
      .click();
    const step2 = panel.getByTestId('adapter-step-1');
    const step2Value = step2.getByTestId('adapter-input-value');
    const step2Else = step2.getByTestId('adapter-input-else');
    const previousStep = { name: 'Previous step' };
    await expect(step2Value.getByRole('radio', previousStep)).toBeChecked();
    // Picking a field for that input takes the previous step out of the
    // step, which cannot be applied until another input holds it.
    await step2Value.getByRole('radio', { name: 'Field' }).click();
    await expect(step2.getByTestId('adapter-chain-unplaced')).toBeVisible();
    await expect(page.getByTestId('adapter-apply')).toBeDisabled();
    await step2Else.getByRole('radio', previousStep).click();
    await expect(step2.getByTestId('adapter-chain-unplaced')).toHaveCount(0);
    // The primary input is bound like in a first step: a checkbox is on or
    // off. The previous step stays in `else`.
    await step2Value.getByTestId('adapter-field-trigger').click();
    await page
      .getByRole('menuitem', { name: 'Published', exact: true })
      .click();
    const step2Operator = step2.getByTestId('adapter-condition-operator');
    await step2Operator.click();
    await page.getByRole('option', { name: 'is off', exact: true }).click();
    await expect(step2Else.getByRole('radio', previousStep)).toBeChecked();
    await step2
      .getByTestId('adapter-input-then')
      .getByRole('radio', { name: 'Value' })
      .click();
    await step2
      .getByRole('textbox', { name: 'Then', exact: true })
      .fill('Unpublished');
    // Article One is published: the previous step supplies the value.
    await expect(panel.getByTestId('adapter-preview')).toContainText(
      'Article One',
    );
    await page.getByTestId('adapter-apply').click();
    await expect(panel).toBeHidden();
    // The stored transform reopens with the steps it was built with.
    await editTransform();
    await expect(panel.locator('[data-testid^="adapter-step-"]')).toHaveCount(
      2,
    );
    await expect(step2Else.getByRole('radio', previousStep)).toBeChecked();
    await expect(step2Value.getByTestId('adapter-field-trigger')).toHaveText(
      'Published',
    );
    await expect(step2Operator).toHaveText('is off');

    // A branch after the input with the previous step can hold a transform
    // of its own, which is edited in place. Not `then` while the previous
    // step is in `else`: the first transform of a step is its previous step.
    const step2Then = step2.getByTestId('adapter-input-then');
    await expect(step2Then.getByTestId('adapter-use-transform')).toHaveCount(0);
    // "If the article is published then (the previous step), else the title
    // with a prefix".
    await step2Operator.click();
    await page.getByRole('option', { name: 'is on', exact: true }).click();
    await step2Then.getByRole('radio', previousStep).click();
    await step2Else.getByTestId('adapter-use-transform').click();
    await page
      .getByRole('menuitem', { name: 'Compose text', exact: true })
      .click();
    const nested = step2Else.getByTestId('adapter-nested-else');
    await expect(nested).toHaveAccessibleName('Else: Compose text');
    // The menu went with its trigger: the focus moves to the box of the
    // transform. It stays in the panel, where Backspace does not delete the
    // selected component.
    await expect(nested).toBeFocused();
    await page.keyboard.press('Backspace');
    await expect(nested).toBeVisible();
    // Removing the transform moves the focus to the row of its input.
    await nested
      .getByRole('button', { name: 'Remove the transform of Else' })
      .click();
    await expect(nested).toHaveCount(0);
    await expect(step2Else.locator(':focus')).toHaveCount(1);
    await step2Else.getByTestId('adapter-use-transform').click();
    await page
      .getByRole('menuitem', { name: 'Compose text', exact: true })
      .click();
    await expect(nested).toBeFocused();
    // While `else` holds a transform, it does not offer the previous step.
    await expect(step2Else.getByRole('radio')).toHaveCount(0);
    // A transform in a branch must be complete too.
    await expect(page.getByTestId('adapter-apply')).toBeDisabled();
    const nestedText = nested.getByRole('textbox', {
      name: 'Combined text 1',
      exact: true,
    });
    await nestedText.fill('Draft: ');
    await nested.getByTestId('combine-insert-field').click();
    await page.getByRole('menuitem', { name: 'Title', exact: true }).click();
    await expect(panel.getByTestId('adapter-preview')).toContainText(
      'Article One',
    );
    const nestedUpdate = page.waitForRequest(
      (request) =>
        request.method() === 'PATCH' &&
        /\/canvas\/api\/v0\/layout-content-template\//.test(request.url()),
    );
    await page.getByTestId('adapter-apply').click();
    expect((await nestedUpdate).postData() ?? '').toContain('Draft: {1}');
    await expect(panel).toBeHidden();
    // It reopens as it was built: two steps, and the transform in `else`.
    await editTransform();
    await expect(panel.locator('[data-testid^="adapter-step-"]')).toHaveCount(
      2,
    );
    await expect(step2Then.getByRole('radio', previousStep)).toBeChecked();
    await expect(nestedText).toHaveValue('Draft: ');
    await expect(nested.getByText('Title', { exact: true })).toBeVisible();

    // A Compose text step that follows another step holds the previous step
    // as a pill, and can hold transforms of its own as pills: each is edited
    // in a box under the pill editor.
    await panel.getByTestId('adapter-add-step').click();
    await page
      .getByRole('menuitem', { name: 'Compose text', exact: true })
      .click();
    const step3 = panel.getByTestId('adapter-step-2');
    // The pill of the previous step says so: a transform pill can have the
    // same label.
    await expect(step3.getByTestId('combine-previous-pill')).toHaveText(
      'Condition (previous step)',
    );
    await expect(
      step3.getByRole('button', {
        name: 'Remove the previous step (Condition)',
        exact: true,
      }),
    ).toBeVisible();
    await step3.getByTestId('combine-insert-transform').click();
    await page
      .getByRole('menuitem', { name: 'Compose text', exact: true })
      .click();
    const pill = step3.getByTestId('combine-transform-pill');
    await expect(pill).toHaveText('Compose text');
    const pillBox = step3.getByTestId('combine-transform');
    await expect(pillBox).toHaveAccessibleName('Transform pill: Compose text');
    // Two pills of the same transform are told apart by their position.
    await step3.getByTestId('combine-insert-transform').click();
    await page
      .getByRole('menuitem', { name: 'Compose text', exact: true })
      .click();
    await expect(pill).toHaveText(['Compose text (1)', 'Compose text (2)']);
    await expect(pillBox.nth(1)).toHaveAccessibleName(
      'Transform pill: Compose text (2)',
    );
    // Removing a pill moves the caret where the pill was.
    await step3
      .getByRole('button', { name: 'Remove Compose text (2)', exact: true })
      .click();
    await expect(pill).toHaveText('Compose text');
    await expect(
      step3
        .getByTestId('combine-editor')
        .first()
        .getByRole('textbox', { name: 'Combined text 2', exact: true }),
    ).toBeFocused();
    // A transform pill must be complete too, and holds no transform pill
    // itself.
    await expect(page.getByTestId('adapter-apply')).toBeDisabled();
    await expect(pillBox.getByTestId('combine-insert-transform')).toHaveCount(
      0,
    );
    const pillText = pillBox.getByRole('textbox', {
      name: 'Combined text 1',
      exact: true,
    });
    await pillText.fill(' | ');
    await pillBox.getByTestId('combine-insert-field').click();
    await page.getByRole('menuitem', { name: 'Title', exact: true }).click();
    await expect(panel.getByTestId('adapter-preview')).toContainText(
      'Article One | Article One',
    );
    // The pill leads to its box.
    await pill.getByRole('button', { name: /^Show the settings of/ }).click();
    await expect(pillBox).toBeFocused();
    const pillUpdate = page.waitForRequest(
      (request) =>
        request.method() === 'PATCH' &&
        /\/canvas\/api\/v0\/layout-content-template\//.test(request.url()),
    );
    await page.getByTestId('adapter-apply').click();
    // The previous step and the transform pill are one text input each.
    expect((await pillUpdate).postData() ?? '').toContain('{1}{2}');
    await expect(panel).toBeHidden();
    // It reopens as it was built: three steps, and the transform pill.
    await editTransform();
    await expect(panel.locator('[data-testid^="adapter-step-"]')).toHaveCount(
      3,
    );
    await expect(step3.getByTestId('combine-previous-pill')).toBeVisible();
    await expect(pill).toHaveCount(1);
    await expect(pillText).toHaveValue(' | ');
    // As the first step, a Compose text cannot hold the pill: its transform
    // would be read as the previous step.
    await panel.getByRole('button', { name: 'Move step 3 up' }).click();
    await panel.getByRole('button', { name: 'Move step 2 up' }).click();
    await expect(
      panel.getByTestId('combine-transform-misplaced'),
    ).toBeVisible();
    await expect(page.getByTestId('adapter-apply')).toBeDisabled();
    await panel.getByRole('button', { name: 'Cancel' }).click();
    // The steps were moved: the panel asks before it discards them.
    await expect(panel.getByTestId('adapter-discard-confirm')).toBeVisible();
    await expect(
      panel.getByRole('button', { name: 'Keep editing', exact: true }),
    ).toBeFocused();
    await panel.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(panel).toBeHidden();

    await canvas.publishAllChanges();

    // The published article renders the transformed value.
    await page.goto('/article-one');
    await expect(page.locator('h1.my-hero__heading')).toHaveText(
      'Article One | Article One',
    );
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

    // Open the field menu of the heading and pick the "Combine" transform.
    await page.getByLabel('Add field to heading').click();
    await page.locator('[data-transform-menu="heading"]').click();
    await page.locator('[data-transform-option="combine"]').click();

    const panel = page.getByTestId('adapter-config-panel');
    await expect(panel).toBeVisible();

    // Closing the panel returns focus to "Add field" of the prop.
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(panel).toBeHidden();
    await expect(page.getByLabel('Add field to heading')).toBeFocused();
    await page.getByLabel('Add field to heading').click();
    await page.locator('[data-transform-menu="heading"]').click();
    await page.locator('[data-transform-option="combine"]').click();
    await expect(panel).toBeVisible();

    // The Combine editor is a token/pill editor, not per-slot rows: type a
    // literal prefix, then insert the Title field as a pill.
    const editor = panel.getByTestId('combine-editor');
    await expect(editor).toBeVisible();
    // The first step holds no transform pill: the first transform of a step
    // is its previous step.
    await expect(editor.getByTestId('combine-insert-transform')).toHaveCount(0);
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

    // A Compose text is shown in the input of the prop, with its field as a
    // token, instead of a badge.
    await expect(page.getByTestId('linked-field-label-heading')).toHaveCount(0);
    const tokenText = page.getByTestId('token-text-heading');
    const textRun = (number: number) =>
      tokenText.getByRole('textbox', {
        name: `Heading: text ${number}`,
        exact: true,
      });
    await expect(textRun(1)).toHaveValue('Re: ');
    await expect(tokenText.getByText('Title', { exact: true })).toBeVisible();
    // The editor preview re-renders with the combined value. (The full
    // publish-and-render pipeline is already covered by the Equals test.)
    await canvas.testInPreviewFrame(
      '[data-component-id="canvas_test_sdc:my-hero"] h1',
      async (h1) => {
        await expect(h1).toContainText('Re: Article One');
      },
    );

    // Removing the last token turns the value back into the plain text of
    // the prop, once it is applied. "Add field" takes the focus.
    await tokenText
      .getByRole('button', { name: 'Remove Title', exact: true })
      .click();
    await expect(textRun(1)).toBeFocused();
    await page.getByTestId('token-text-apply-heading').click();
    await expect(tokenText).toHaveCount(0);
    await expect(page.getByLabel('Add field to heading')).toBeFocused();
    const headingInput = page.getByLabel('Heading', { exact: true });
    await expect(headingInput).toHaveValue('Re: ');
    // Backspace and Delete on "Add field" do not delete the component.
    const linkIcon = page.getByLabel('Add field to heading');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Delete');
    // The editor would have removed the component by the next frames.
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await expect(linkIcon).toBeVisible();
    await expect(headingInput).toBeVisible();

    // The plain text takes a field token at its caret: the menu of "Add
    // field" inserts into a text other than the example value. The text is
    // stored as a Compose text at once, and the caret goes after the token.
    await headingInput.focus();
    await headingInput.press('End');
    const tokenUpdate = page.waitForRequest(
      (request) =>
        request.method() === 'PATCH' &&
        /\/canvas\/api\/v0\/layout-content-template\//.test(request.url()),
    );
    await linkIcon.click();
    await expect(
      page.getByRole('menu', { name: 'Fields to insert into heading' }),
    ).toContainText('Inserted at the cursor');
    await page.getByRole('menuitem', { name: 'Title', exact: true }).click();
    expect((await tokenUpdate).postData() ?? '').toContain('Re: {1}');
    await expect(textRun(2)).toBeFocused();
    await expect(textRun(1)).toHaveValue('Re: ');
    await canvas.testInPreviewFrame(
      '[data-component-id="canvas_test_sdc:my-hero"] h1',
      async (h1) => {
        await expect(h1).toContainText('Re: Article One');
      },
    );

    // An undo with the focus in the text turns it back into the plain text:
    // the input with tokens goes, and "Add field" takes the focus, also
    // once the form of the component is rendered anew, not the page, where
    // Backspace would delete the component.
    await expect(textRun(2)).toBeFocused();
    const formUpdate = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        response.url().includes('/canvas/api/v0/form/component-instance/'),
    );
    await page.keyboard.press('ControlOrMeta+z');
    await expect(tokenText).toHaveCount(0);
    await formUpdate;
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await expect(linkIcon).toBeFocused();
    await page.keyboard.press('Backspace');
    // The editor would have removed the component by the next frames.
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await expect(headingInput).toBeVisible();
  });

  test('Pick cases, settings and a field that can be empty in the panel', async ({
    page,
    drupal,
    canvas,
  }) => {
    // The conditions on a date are Compare date with now, of the optional
    // module of the transforms whose output depends on the current time.
    await drupal.loginAsAdmin();
    await drupal.installModules(['canvas_adapters_time']);
    await drupal.logout();
    await drupal.login({ username: 'editor', password: 'editor' });
    await canvas.openCanvasRoot();
    await canvas.openTemplatesPanel();

    await canvas.addTemplate('Article', 'Full content');
    await page.getByTestId('template-list-item-article-Full content').click();
    expect(page.url()).toContain('canvas/template/node/article/full/1');
    await canvas.openLibraryPanel();
    await canvas.addComponent({ id: 'sdc.canvas_test_sdc.my-hero' });

    const panel = page.getByTestId('adapter-config-panel');
    const apply = page.getByTestId('adapter-apply');
    const openTransform = async (adapterId: string) => {
      await page.getByLabel('Add field to heading').click();
      await page.locator('[data-transform-menu="heading"]').click();
      await page.locator(`[data-transform-option="${adapterId}"]`).click();
      await expect(panel).toBeVisible();
    };
    const pickField = async (inputName: string, fieldLabel: string) => {
      const input = panel.getByTestId(`adapter-input-${inputName}`);
      // The field of the first step that the Field row names is picked
      // there: the step names it, and has no picker of its own.
      if (await input.getByTestId('adapter-field-above').count()) {
        await page.getByTestId('transform-field-heading').click();
        await page
          .locator(
            `[role="menu"] [data-link-suggestion-option="${fieldLabel}"]`,
          )
          .first()
          .click();
        await expect(input.getByTestId('adapter-field-above')).toHaveText(
          fieldLabel,
        );
        return;
      }
      await input.getByTestId('adapter-field-trigger').click();
      await page
        .getByRole('menuitem', { name: fieldLabel, exact: true })
        .click();
    };
    const pickOption = async (select: Locator, optionLabel: string) => {
      await select.click();
      await page
        .getByRole('option', { name: optionLabel, exact: true })
        .click();
    };

    // Mapping: the cases of a list field are picked from its options, by
    // their labels.
    await openTransform('mapping');
    await pickField('value', 'Canvas Options (Buttons) (key)');
    const case1 = panel.getByRole('combobox', { name: 'Case 1', exact: true });
    await pickOption(case1, 'Option 2');
    await panel
      .getByRole('textbox', { name: 'Output 1', exact: true })
      .fill('Two');
    await panel.getByRole('button', { name: 'Add case' }).click();
    const case2 = panel.getByRole('combobox', { name: 'Case 2', exact: true });
    await case2.click();
    await expect(page.getByRole('option')).toHaveText([
      'Option 1',
      'Option 2',
      'Option 3',
    ]);
    // An option that another case uses cannot be picked again.
    await expect(
      page.getByRole('option', { name: 'Option 2', exact: true }),
    ).toHaveAttribute('aria-disabled', 'true');
    await page.getByRole('option', { name: 'Option 3', exact: true }).click();
    // The same field by its label: the cases are carried over, from the keys
    // to the labels of their options. A field without known values shows
    // them as the text they now are.
    await pickField('value', 'Canvas Options (Buttons)');
    await expect(case1).toHaveText('Option 2');
    await expect(case2).toHaveText('Option 3');
    await pickField('value', 'Title');
    await expect(
      panel.getByRole('textbox', { name: 'Case 1', exact: true }),
    ).toHaveValue('Option 2');
    await expect(
      panel.getByRole('textbox', { name: 'Case 2', exact: true }),
    ).toHaveValue('Option 3');
    // A checkbox has neither option: the case of the row with an output is
    // cleared and must be picked, the row without an output is removed.
    await pickField('value', 'Published');
    await expect(panel.getByTestId('mapping-row')).toHaveCount(1);
    await expect(case1).toHaveAttribute('aria-invalid', 'true');
    await expect(
      panel.getByTestId('mapping-output-without-case'),
    ).toBeVisible();
    await expect(apply).toBeDisabled();
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await panel.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(panel).toBeHidden();

    // A condition on a date: the operators of a date, and the number of
    // days is only asked for the operators that count days.
    await openTransform('condition');
    await panel
      .locator('[data-condition-row]')
      .getByTestId('adapter-field-trigger')
      .click();
    await page
      .getByRole('menuitem', { name: 'Authored on', exact: true })
      .click();
    const operator = panel.getByRole('combobox', {
      name: 'Operator',
      exact: true,
    });
    await operator.click();
    await expect(page.getByRole('option')).toHaveText([
      'is set',
      'is not set',
      'is in the past',
      'is in the future',
      'is within the next … days',
      'was within the last … days',
    ]);
    await page.keyboard.press('Escape');
    const days = panel.getByTestId('adapter-input-days');
    await expect(days).toHaveCount(0);
    await pickOption(operator, 'is within the next … days');
    await expect(
      days.getByRole('spinbutton', { name: 'Days', exact: true }),
    ).toBeVisible();
    await pickOption(operator, 'is in the past');
    await expect(days).toHaveCount(0);
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await panel.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(panel).toBeHidden();

    // Format number. `heading` is a REQUIRED prop and every number field of
    // the bundle can be empty: the transform is offered, but as the only step
    // its number offers no field.
    await openTransform('format_number');
    const numberRow = panel.getByTestId('adapter-input-number');
    await expect(
      numberRow.getByRole('button', {
        name: 'Number: No matching fields available',
      }),
    ).toBeDisabled();
    await expect(
      numberRow.getByTestId('adapter-fields-can-be-empty'),
    ).toBeVisible();
    await expect(apply).toBeDisabled();

    // A setting offers no field, so it has no Field/Value switch. The two
    // separators show the default that the adapter uses, without a button to
    // reveal or to clear them.
    const thousandsRow = panel.getByTestId('adapter-input-thousands_separator');
    const thousands = thousandsRow.getByRole('combobox', {
      name: 'Thousands separator',
      exact: true,
    });
    const decimal = panel.getByRole('combobox', {
      name: 'Decimal separator',
      exact: true,
    });
    // By default both follow the language of the page.
    await expect(thousands).toHaveText('Per language');
    await expect(decimal).toHaveText('Per language');
    await expect(thousandsRow.getByRole('radio')).toHaveCount(0);
    await expect(
      thousandsRow.getByRole('button', { name: 'Clear Thousands separator' }),
    ).toHaveCount(0);
    // The default of the thousands separator follows the decimal separator.
    await pickOption(decimal, 'Comma');
    await expect(thousands).toHaveText('Period');
    await pickOption(decimal, 'Period');
    await expect(thousands).toHaveText('Comma');
    await pickOption(decimal, 'Per language');
    await expect(thousands).toHaveText('Per language');

    // A Fallback step handles an empty value: the number now offers the
    // fields that can be empty.
    const addFallbackStep = async () => {
      await panel.getByTestId('adapter-add-step').click();
      await page
        .getByRole('menuitem', { name: 'Fallback', exact: true })
        .click();
      const defaultRow = panel
        .getByTestId('adapter-step-1')
        .getByTestId('adapter-input-default');
      await defaultRow.getByRole('radio', { name: 'Value' }).click();
      await defaultRow
        .getByRole('textbox', { name: 'Default', exact: true })
        .fill('No number');
    };
    await addFallbackStep();
    await expect(
      numberRow.getByTestId('adapter-fields-can-be-empty'),
    ).toHaveCount(0);
    await pickField('number', 'Canvas Integer');
    await expect(apply).toBeEnabled();

    // Without that step the field cannot stay.
    await panel.getByRole('button', { name: 'Remove step 2' }).click();
    await expect(
      numberRow.getByTestId('adapter-field-can-be-empty'),
    ).toBeVisible();
    await expect(apply).toBeDisabled();
    await addFallbackStep();
    await expect(
      numberRow.getByTestId('adapter-field-can-be-empty'),
    ).toHaveCount(0);
    // An optional setting without a known default is revealed by its button.
    await panel
      .getByTestId('adapter-step-0')
      .getByRole('button', { name: 'Suffix', exact: true })
      .click();
    await panel
      .getByRole('textbox', { name: 'Suffix', exact: true })
      .fill(' items');
    // The number of Article One is 0: the preview shows it formatted.
    await expect(panel.getByTestId('adapter-preview')).toContainText('0 items');

    // The separators were changed and set back to their defaults: a default
    // is not stored.
    const layoutUpdate = page.waitForRequest(
      (request) =>
        request.method() === 'PATCH' &&
        /\/canvas\/api\/v0\/layout-content-template\//.test(request.url()),
    );
    await apply.click();
    const stored = (await layoutUpdate).postData() ?? '';
    expect(stored).toContain('adapter:format_number');
    expect(stored).toContain('No number');
    expect(stored).not.toContain('thousands_separator');
    expect(stored).not.toContain('decimal_separator');
    await expect(panel).toBeHidden();
    // The transforms of a chain, in the order in which they apply.
    await expect(page.getByTestId('linked-field-label-heading')).toHaveText(
      'Canvas Integer',
    );
    await expect(page.getByTestId('linked-field-hint-heading')).toHaveText(
      'Format number, Fallback',
    );
    await canvas.testInPreviewFrame(
      '[data-component-id="canvas_test_sdc:my-hero"] h1',
      async (h1) => {
        await expect(h1).toContainText('0 items');
      },
    );
  });
});
