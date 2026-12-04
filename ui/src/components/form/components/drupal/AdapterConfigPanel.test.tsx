import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import {
  renderPropForm,
  storedSource,
} from '@tests/vitest/components/PropAdapterForm';
import { mocks, resetMocks } from '@tests/vitest/components/propAdapterMocks';
import {
  integerStatic,
  literal,
  noticeSources,
  storyCandidates,
  stringStatic,
} from '@tests/vitest/fixtures/propSources';

import type { PreviewAnswer } from '@tests/vitest/components/propAdapterMocks';

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal()),
  ...(await import('@tests/vitest/components/propAdapterMocks'))
    .componentAndLayoutMocks,
}));
vi.mock('@/services/preview', async (importOriginal) => ({
  ...(await importOriginal()),
  ...(await import('@tests/vitest/components/propAdapterMocks')).previewMocks,
}));
vi.mock('@/features/layout/layoutModelSlice', async (importOriginal) => ({
  ...(await importOriginal()),
  ...(await import('@tests/vitest/components/propAdapterMocks'))
    .layoutModelMocks,
}));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  resetMocks();
});
afterEach(() => {
  vi.useRealTimers();
});

// The preview is requested once the configuration has not changed for 400 ms.
const PREVIEW_DEBOUNCE = 400;
const waitForPreviewRequest = () =>
  act(() => vi.advanceTimersByTimeAsync(PREVIEW_DEBOUNCE));

// Holds the answers to the previews back until the test gives them.
const holdPreviewAnswers = () => {
  const pending: Array<(answer: PreviewAnswer) => void> = [];
  mocks.previewAnswer = () =>
    new Promise<PreviewAnswer>((resolve) => pending.push(resolve));
  return (answer: PreviewAnswer) =>
    act(async () => {
      pending.shift()?.(answer);
    });
};

const openHeadingPanel = async () => {
  const rendered = renderPropForm(['heading']);
  await rendered.user.click(
    screen.getByRole('button', {
      name: 'heading: Updated, Date conversion. Edit the link',
    }),
  );
  const panel = await screen.findByRole('dialog', {
    name: 'Transform Heading',
  });
  return { ...rendered, panel };
};

describe('AdapterConfigPanel', () => {
  it('names its controls', async () => {
    const { panel } = await openHeadingPanel();

    expect(
      within(panel)
        .getAllByRole('button')
        .map(
          (button) => button.getAttribute('aria-label') ?? button.textContent,
        ),
    ).toEqual([
      'Close',
      'Field of heading: Updated',
      'Move step 1 up',
      'Move step 1 down',
      'Remove step 1',
      'Add step',
      'Cancel',
      'Apply',
    ]);
    expect(panel).toHaveAccessibleDescription(
      'Heading: Updated, Date conversion',
    );
    expect(
      within(panel).getByRole('group', { name: 'Step 1: Date conversion' }),
    ).toBeInTheDocument();
    // The field of the step is picked in the Field row, its one control: the
    // step names it.
    expect(within(panel).getByTestId('adapter-field-above')).toHaveTextContent(
      'Updated',
    );
    expect(
      within(panel).getByRole('combobox', { name: 'Format' }),
    ).toHaveTextContent('Default medium date');
  });

  it('enables Apply once the preview of the configuration succeeded', async () => {
    const answer = holdPreviewAnswers();
    const { panel } = await openHeadingPanel();
    const apply = within(panel).getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();

    await waitForPreviewRequest();

    expect(mocks.previewRequests).toEqual([
      {
        entityTypeId: 'node',
        entityId: '7',
        source: noticeSources.heading,
        target: {
          component_id: 'sdc.canvas_showcase.notice',
          component_version: 'abc123',
          prop_name: 'heading',
        },
      },
    ]);
    const preview = within(panel).getByTestId('adapter-preview');
    expect(preview).toHaveTextContent('Evaluating…');
    // The live region holds the message only: a screen reader reads each
    // value once, not "Evaluating…" and not the label of the row.
    const status = within(panel).getByRole('status');
    expect(preview).toContainElement(status);
    expect(status).toBeEmptyDOMElement();
    expect(apply).toBeDisabled();

    await answer({ data: { value: 'December 3, 2026' } });

    expect(preview).toHaveTextContent('December 3, 2026');
    expect(status).toHaveTextContent(/^December 3, 2026$/);
    expect(apply).toBeEnabled();
  });

  it.each([
    ['visible', 'Visible: Sponsor is set', true, 'Shown'],
    ['visible', 'Visible: Sponsor is set', false, 'Hidden'],
    ['featured', 'Featured', true, 'On'],
    ['size', 'Size: Kicker, Fallback', 'l', 'Large'],
  ] as const)(
    'shows the preview of %s as what %j means for the prop: %j as %s',
    async (propName, title, value, shown) => {
      mocks.previewAnswer = () => ({ data: { value } });
      const { user } = renderPropForm([propName]);
      await user.click(
        screen.getByRole('button', {
          name: new RegExp(`^${propName}: .*Edit the link$`),
        }),
      );
      const panel = await screen.findByRole('dialog');
      expect(panel).toHaveAccessibleDescription(title);
      if (propName === 'featured') {
        // A field without a transform has no preview: add one.
        await user.click(
          within(panel).getByRole('button', { name: 'Add transform' }),
        );
        await user.click(
          await screen.findByRole('menuitem', { name: 'Fallback' }),
        );
      }

      await waitForPreviewRequest();

      // The value as it is stored is the tooltip, and is read out after it.
      const preview = within(panel).getByTestId('adapter-preview-value');
      expect(preview).toHaveTextContent(`${shown} (${String(value)})`);
      expect(preview).toHaveAttribute('title', String(value));
      expect(within(panel).getByRole('status')).toContainElement(preview);
    },
  );

  it('labels an allowed value of the prop as the component does', async () => {
    const { user } = renderPropForm(['size']);
    await user.click(
      screen.getByRole('button', { name: /^size: .*Edit the link$/ }),
    );
    const panel = await screen.findByRole('dialog', { name: 'Transform Size' });

    expect(
      within(panel).getByRole('combobox', { name: 'Default' }),
    ).toHaveTextContent('Large');
  });

  it('disables Apply again while the preview of an edit is pending', async () => {
    const { user, panel } = await openHeadingPanel();
    await waitForPreviewRequest();
    const apply = within(panel).getByRole('button', { name: 'Apply' });
    await waitFor(() => expect(apply).toBeEnabled());

    await user.click(within(panel).getByRole('button', { name: 'Add step' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Compose text' }),
    );

    expect(apply).toBeDisabled();
    await waitForPreviewRequest();
    await waitFor(() => expect(apply).toBeEnabled());
    expect(mocks.previewRequests).toHaveLength(2);
  });

  it('names the step that failed in the preview error', async () => {
    const { user, panel } = await openHeadingPanel();
    await user.click(within(panel).getByRole('button', { name: 'Add step' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Compose text' }),
    );
    mocks.previewAnswer = () => ({
      error: {
        status: 422,
        data: {
          errors: [
            {
              message: 'The date is not valid.',
              path: ['combine', 'text_1', 'format_date', 'date'],
            },
          ],
        },
      },
    });

    await waitForPreviewRequest();

    expect(
      await within(panel).findByText(
        'Step 1 (Date conversion): The date is not valid.',
      ),
    ).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  it('applies the transform, closes, and gives the focus to the link icon of the prop', async () => {
    const { store, user, panel } = await openHeadingPanel();
    await user.click(within(panel).getByRole('button', { name: 'Add step' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Compose text' }),
    );
    await waitForPreviewRequest();
    const apply = within(panel).getByRole('button', { name: 'Apply' });
    await waitFor(() => expect(apply).toBeEnabled());

    await user.click(apply);

    const applied = {
      sourceType: 'adapter:combine',
      adapterInputs: {
        pattern: literal(stringStatic, '{1}'),
        text_1: noticeSources.heading,
      },
    };
    expect(mocks.updates).toEqual([{ propName: 'heading', source: applied }]);
    expect(storedSource(store, 'heading')).toEqual(applied);
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Link heading to an other field' }),
      ).toHaveFocus(),
    );
  });

  it('stays open with the message of an update that was rejected', async () => {
    const { store, user, panel } = await openHeadingPanel();
    await waitForPreviewRequest();
    const apply = within(panel).getByRole('button', { name: 'Apply' });
    await waitFor(() => expect(apply).toBeEnabled());
    mocks.linkError = {
      status: 400,
      data: { errors: ['The value does not fit the prop.'] },
    };

    await user.click(apply);

    expect(await within(panel).findByRole('alert')).toHaveTextContent(
      'The transform could not be applied: The value does not fit the prop.',
    );
    expect(screen.getByRole('dialog')).toBe(panel);
    expect(storedSource(store, 'heading')).toEqual(noticeSources.heading);

    // The message is gone once the configuration changes.
    await user.click(
      within(panel).getByRole('button', { name: 'Remove step 1' }),
    );
    expect(within(panel).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('disables the Undo and Redo buttons of the editor while it is open', async () => {
    const { store, user } = renderPropForm(['heading', 'note'], {
      undoRedo: true,
    });
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo).toBeEnabled();

    await user.click(
      screen.getByRole('button', {
        name: 'heading: Updated, Date conversion. Edit the link',
      }),
    );
    const panel = await screen.findByRole('dialog', {
      name: 'Transform Heading',
    });
    expect(undo).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled();
    // Nor does the keyboard shortcut undo outside the panel.
    const undoStack = store.getState().ui.undoStack.length;
    await user.click(screen.getByRole('textbox', { name: 'note' }));
    await user.keyboard('{Control>}z{/Control}');
    expect(store.getState().ui.undoStack).toHaveLength(undoStack);

    await user.click(within(panel).getByRole('button', { name: 'Cancel' }));
    expect(undo).toBeEnabled();
  });

  it.each([
    ['Cancel', 'click'],
    ['Close', 'click'],
    ['Escape', 'key'],
  ] as const)(
    'asks before it discards what was edited on %s',
    async (control, kind) => {
      const { user, panel } = await openHeadingPanel();
      const close = async () => {
        if (kind === 'key') {
          await user.keyboard('{Escape}');
        } else {
          await user.click(
            within(panel).getByRole('button', { name: control }),
          );
        }
      };
      await user.click(
        within(panel).getByRole('button', { name: 'Remove step 1' }),
      );
      expect(within(panel).queryByRole('group')).not.toBeInTheDocument();

      await close();

      // The panel stays open and asks, in the panel.
      expect(screen.getByRole('dialog')).toBe(panel);
      const confirm = within(panel).getByRole('group', {
        name: 'Discard the changes to Heading?',
      });
      expect(within(confirm).getByRole('alert')).toBeInTheDocument();
      const keep = within(confirm).getByRole('button', {
        name: 'Keep editing',
      });
      expect(keep).toHaveFocus();
      // Escape, like "Keep editing", goes back to the draft.
      await user.keyboard('{Escape}');
      expect(within(panel).queryByRole('group')).not.toBeInTheDocument();
      expect(
        within(panel).getByRole('button', { name: 'Add transform' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBe(panel);

      await close();
      await user.click(within(panel).getByRole('button', { name: 'Discard' }));

      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );
      expect(mocks.updates).toEqual([]);
      expect(
        screen.getByRole('button', { name: 'Link heading to an other field' }),
      ).toHaveFocus();
      // It opens again with the stored transform.
      await user.click(
        screen.getByRole('button', {
          name: 'heading: Updated, Date conversion. Edit the link',
        }),
      );
      const reopened = await screen.findByRole('dialog', {
        name: 'Transform Heading',
      });
      expect(
        within(reopened).getByRole('group', {
          name: 'Step 1: Date conversion',
        }),
      ).toBeInTheDocument();
    },
  );

  it('closes at once on Escape while nothing was changed, also after an edit was undone', async () => {
    const { user, panel } = await openHeadingPanel();
    const format = within(panel).getByRole('combobox', { name: 'Format' });
    await user.click(format);
    await user.click(
      await screen.findByRole('option', { name: 'Default long date' }),
    );
    await user.click(format);
    await user.click(
      await screen.findByRole('option', { name: 'Default medium date' }),
    );

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
  });

  it('says why Apply is disabled', async () => {
    const answer = holdPreviewAnswers();
    const { user, panel } = await openHeadingPanel();
    const apply = within(panel).getByRole('button', { name: 'Apply' });
    expect(apply).toHaveAccessibleDescription(
      'The preview is being evaluated.',
    );
    await waitForPreviewRequest();
    await answer({
      error: {
        status: 422,
        data: { errors: [{ message: 'No date.', path: [] }] },
      },
    });
    expect(apply).toHaveAccessibleDescription(
      /^The preview failed: .*No date\.$/,
    );

    await user.click(
      within(panel).getByRole('button', { name: 'Remove step 1' }),
    );
    expect(apply).toHaveAccessibleDescription('Add a transform to apply.');
    await user.click(
      within(panel).getByRole('button', { name: 'Add transform' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Fallback' }));
    expect(apply).toHaveAccessibleDescription(
      'Complete the required inputs to apply.',
    );
  });

  it('binds a field picked for an input of a step', async () => {
    const { user, panel } = await openHeadingPanel();
    await user.click(within(panel).getByRole('button', { name: 'Add step' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Fallback' }));
    // The switch of where an input comes from says so, in plain words.
    expect(
      within(panel).getByRole('group', {
        name: 'Where Default comes from',
      }),
    ).toBeInTheDocument();

    await user.click(
      within(panel).getByRole('button', { name: 'Default: Select a field' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Title' }));

    expect(
      within(panel).getByRole('button', { name: 'Default: Title' }),
    ).toBeInTheDocument();
    await waitForPreviewRequest();
    expect(mocks.previewRequests.at(-1)?.source).toEqual({
      sourceType: 'adapter:fallback',
      adapterInputs: {
        value: noticeSources.heading,
        default: storyCandidates.title.source,
      },
    });
  });
  it('previews the date format that is picked', async () => {
    const { user, panel } = await openHeadingPanel();
    const format = within(panel).getByRole('combobox', { name: 'Format' });

    await user.click(format);
    // The date formats of the site, by their labels.
    await user.click(
      await screen.findByRole('option', { name: 'Default long date' }),
    );

    expect(format).toHaveTextContent('Default long date');
    await waitForPreviewRequest();
    expect(mocks.previewRequests.at(-1)?.source).toEqual({
      sourceType: 'adapter:format_date',
      adapterInputs: {
        date: storyCandidates.updated.source,
        format: literal(stringStatic, 'long'),
      },
    });
  });

  it('moves a step, and links the chain anew: the step that is first now reads no field yet', async () => {
    const { user, panel } = await openHeadingPanel();
    await user.click(within(panel).getByRole('button', { name: 'Add step' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Compose text' }),
    );
    const stepNames = () =>
      within(panel)
        .getAllByRole('group', { name: /^Step/ })
        .map((group) => group.getAttribute('aria-label'));
    expect(stepNames()).toEqual([
      'Step 1: Date conversion',
      'Step 2: Compose text',
    ]);
    expect(
      within(panel).getByRole('button', { name: 'Move step 1 up' }),
    ).toBeDisabled();
    expect(
      within(panel).getByRole('button', { name: 'Move step 2 down' }),
    ).toBeDisabled();

    await user.click(
      within(panel).getByRole('button', { name: 'Move step 2 up' }),
    );

    expect(stepNames()).toEqual([
      'Step 1: Compose text',
      'Step 2: Date conversion',
    ]);
    // The Compose text had only the previous step, which it cannot read as
    // the first step: it reads no field yet.
    expect(
      within(panel).getByRole('button', {
        name: 'Field of heading: none',
      }),
    ).toBeInTheDocument();
    await waitForPreviewRequest();
    expect(within(panel).getByTestId('adapter-preview')).toHaveTextContent(
      'Configure all required inputs to see a preview.',
    );
    expect(within(panel).getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  it('shows a condition of another module as its declarations say, with no code of its own', async () => {
    // `text_length` of the test module canvas_test_adapters declares its
    // operators, the labels of its inputs and a description: the editor
    // knows nothing else about it.
    const { store, user } = renderPropForm(['teaser']);
    await user.click(
      screen.getByRole('button', { name: 'Link teaser to an other field' }),
    );
    const menu = await screen.findByRole('menu', { name: 'Fields for teaser' });
    // The submenu opens from the keyboard: the pointer would leave it on its
    // way to an item, as nothing has a size here.
    within(menu).getByRole('menuitem', { name: 'Use a transform' }).focus();
    await user.keyboard('{ArrowRight}');
    (await screen.findByRole('menuitem', { name: 'Condition' })).focus();
    await user.keyboard('{Enter}');
    const panel = await screen.findByRole('dialog', {
      name: 'Transform Teaser',
    });

    // It joins the condition row, with the operators it declares for a text.
    expect(
      within(panel).getByRole('group', { name: 'Step 1: Condition' }),
    ).toBeInTheDocument();
    await user.click(
      within(panel).getByRole('button', { name: 'If: Select a field' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Kicker' }));
    // The Field row names the field now, and is its one control: the
    // condition names it, and takes the focus of the picker that is gone.
    expect(
      within(panel).getByRole('button', { name: 'Field of teaser: Kicker' }),
    ).toBeInTheDocument();
    const fieldName = within(panel).getByTestId('adapter-field-above');
    expect(fieldName).toHaveTextContent('Kicker');
    await waitFor(() => expect(fieldName).toHaveFocus());
    const operator = within(panel).getByRole('combobox', { name: 'Operator' });
    expect(operator).toHaveTextContent('is shorter than');
    await user.click(operator);
    expect(
      (await screen.findAllByRole('option')).map(
        (option) => option.textContent,
      ),
    ).toEqual(['is shorter than', 'is longer than']);
    await user.click(screen.getByRole('option', { name: 'is longer than' }));

    // What the field is compared with is its operand, a number, with the
    // description that it declares.
    const length = within(panel).getByRole('spinbutton', { name: 'Value' });
    await user.type(length, '40');
    expect(
      within(panel).getByText('Counted in characters, not bytes.'),
    ).toBeInTheDocument();
    // `then` takes a text, typed.
    await user.click(within(panel).getByRole('radio', { name: 'Value' }));
    await user.type(
      within(panel).getByRole('textbox', { name: 'Then' }),
      'Long read',
    );

    const stored = {
      sourceType: 'adapter:text_length',
      adapterInputs: {
        text: storyCandidates.kicker.source,
        comparison: literal(stringStatic, 'longer_than'),
        length: literal(integerStatic, 40),
        then: literal(stringStatic, 'Long read'),
      },
    };
    await waitForPreviewRequest();
    expect(mocks.previewRequests.at(-1)?.source).toEqual(stored);
    const apply = within(panel).getByRole('button', { name: 'Apply' });
    await waitFor(() => expect(apply).toBeEnabled());
    await user.click(apply);

    expect(storedSource(store, 'teaser')).toEqual(stored);
  });

  it('edits the rows of a Mapping, and a row keeps its number when a row before it is removed', async () => {
    const { store, user } = renderPropForm(['tone']);
    await user.click(
      screen.getByRole('button', {
        name: 'tone: Kicker, Mapping. Edit the link',
      }),
    );
    const panel = await screen.findByRole('dialog', { name: 'Transform Tone' });
    const textbox = (name: string) =>
      within(panel).getByRole('textbox', { name });
    expect(textbox('Case 1')).toHaveValue('Breaking');
    expect(textbox('Output 1')).toHaveValue('Urgent');
    expect(
      within(panel).getByRole('button', { name: 'Remove case 1' }),
    ).toBeDisabled();

    await user.click(within(panel).getByRole('button', { name: 'Add case' }));
    await user.type(textbox('Case 2'), 'Sports');
    await user.type(textbox('Output 2'), 'Game day');
    await user.click(
      within(panel).getByRole('button', { name: 'Remove case 1' }),
    );

    expect(textbox('Case 1')).toHaveValue('Sports');
    expect(textbox('Output 1')).toHaveValue('Game day');
    const edited = {
      sourceType: 'adapter:mapping',
      adapterInputs: {
        value: storyCandidates.kicker.source,
        case_2: literal(stringStatic, 'Sports'),
        output_2: literal(stringStatic, 'Game day'),
      },
    };
    await waitForPreviewRequest();
    expect(mocks.previewRequests.at(-1)?.source).toEqual(edited);
    const apply = within(panel).getByRole('button', { name: 'Apply' });
    await waitFor(() => expect(apply).toBeEnabled());

    await user.click(apply);

    expect(mocks.updates).toEqual([{ propName: 'tone', source: edited }]);
    expect(storedSource(store, 'tone')).toEqual(edited);
  });

  it('edits a text in each plural form of the language, and needs every form', async () => {
    const { store, user } = renderPropForm(['comments']);
    await user.click(
      screen.getByRole('button', {
        name: 'comments: Comment count, Singular or plural. Edit the link',
      }),
    );
    const panel = await screen.findByRole('dialog', {
      name: 'Transform Comments',
    });
    // One text field per plural form that the catalog lists for the
    // language of the template, with the stored forms.
    const forms = within(panel).getByRole('group', { name: 'Text' });
    const singular = within(forms).getByRole('textbox', {
      name: 'Singular form',
    });
    const plural = within(forms).getByRole('textbox', {
      name: 'First plural form',
    });
    expect(singular).toHaveValue('@count comment');
    expect(plural).toHaveValue('@count comments');
    expect(
      within(panel).getByText('@count is replaced by the number.'),
    ).toBeInTheDocument();
    const apply = within(panel).getByRole('button', { name: 'Apply' });

    // A form without text cannot be applied.
    await user.clear(plural);
    await waitFor(() => expect(apply).toBeDisabled());
    await user.type(plural, '@count replies');
    const edited = {
      sourceType: 'adapter:plural',
      adapterInputs: {
        count: storyCandidates.comment_count.source,
        forms: literal(stringStatic, '@count comment\u0003@count replies'),
      },
    };
    await waitForPreviewRequest();
    expect(mocks.previewRequests.at(-1)?.source).toEqual(edited);
    await waitFor(() => expect(apply).toBeEnabled());
    await user.click(apply);

    expect(storedSource(store, 'comments')).toEqual(edited);
  });
});
