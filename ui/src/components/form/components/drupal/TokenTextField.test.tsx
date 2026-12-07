import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import {
  renderPropForm,
  storedSource,
} from '@tests/vitest/components/PropAdapterForm';
import { mocks, resetMocks } from '@tests/vitest/components/propAdapterMocks';
import {
  literal,
  noticeSources,
  noticeSuggestions,
  storyCandidates,
  stringStatic,
} from '@tests/vitest/fixtures/propSources';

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

// The preview is requested once the text has not changed for 400 ms.
const waitForPreviewRequest = () => act(() => vi.advanceTimersByTimeAsync(400));

// The text prop "text" holds "Paid for by [Sponsor]".
const renderText = (options: Parameters<typeof renderPropForm>[1] = {}) => {
  const rendered = renderPropForm(['text'], options);
  const field = screen.getByRole('group', { name: 'Text of Text' });
  // The text run of the input as it is rendered now.
  const textRun = (number: number) =>
    within(screen.getByRole('group', { name: 'Text of Text' })).getByRole(
      'textbox',
      { name: `Text: text ${number}` },
    ) as HTMLInputElement;
  return { ...rendered, field, textRun };
};

// Opens the field menu of the prop from "Add field".
const openFieldMenu = async (
  user: ReturnType<typeof renderPropForm>['user'],
) => {
  await user.click(screen.getByRole('button', { name: 'Add field to text' }));
  return screen.findByRole('menu', { name: 'Fields to insert into text' });
};

const composeText = (pattern: string, inputs: Record<string, unknown>) => ({
  sourceType: 'adapter:combine',
  adapterInputs: { pattern: literal(stringStatic, pattern), ...inputs },
});

describe('TokenTextField', () => {
  it('shows the text with its fields as pills, in place of a badge, and no button to insert a token', () => {
    const { field, textRun } = renderText();

    expect(textRun(1)).toHaveValue('Paid for by ');
    expect(within(field).getByText('Sponsor')).toBeInTheDocument();
    expect(textRun(2)).toHaveValue('');
    // The group reads the whole text, which its inputs split up.
    expect(field).toHaveAccessibleDescription('Paid for by [Sponsor]');
    expect(
      within(field)
        .getAllByRole('button')
        .map(
          (button) => button.getAttribute('aria-label') ?? button.textContent,
        ),
    ).toEqual(['Show the settings of Sponsor', 'Remove Sponsor']);
    // The field menu of the prop inserts the tokens.
    expect(
      within(field).queryByRole('button', { name: /Insert|Advanced/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('linked-field-label-text'),
    ).not.toBeInTheDocument();
    // Nothing is edited: there is nothing to apply.
    expect(
      within(field).queryByRole('button', { name: 'Apply' }),
    ).not.toBeInTheDocument();
  });

  it('inserts a field of the field menu into the text as it is edited, where the caret was, and the caret goes after it', async () => {
    const { user, field, textRun } = renderText();
    await user.type(textRun(2), '.');
    await user.click(textRun(1));
    // The caret after "Paid ".
    textRun(1).setSelectionRange(5, 5);

    const menu = await openFieldMenu(user);
    expect(menu).toHaveAccessibleDescription('Inserted at the cursor');
    await user.click(within(menu).getByRole('menuitem', { name: 'Kicker' }));

    expect(textRun(1)).toHaveValue('Paid ');
    expect(textRun(2)).toHaveValue('for by ');
    expect(textRun(3)).toHaveValue('.');
    expect(field).toHaveAccessibleDescription('Paid [Kicker]for by [Sponsor].');
    // It is applied with Apply, as an edit of the text.
    expect(mocks.updates).toEqual([]);
    expect(within(field).getByText('Not applied')).toBeInTheDocument();
    await waitFor(() => expect(textRun(2)).toHaveFocus());
    expect(textRun(2).selectionStart).toBe(0);
    expect(
      within(field)
        .getAllByRole('button', { name: /^Remove / })
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Remove Kicker', 'Remove Sponsor']);
  });

  it('puts the caret where a removed pill was', async () => {
    const { user, field, textRun } = renderText();

    await user.click(
      within(field).getByRole('button', { name: 'Remove Sponsor' }),
    );

    // The text runs around the pill are one now.
    expect(textRun(1)).toHaveValue('Paid for by ');
    expect(
      within(field).queryByRole('textbox', { name: 'Text: text 2' }),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(textRun(1)).toHaveFocus());
    expect(textRun(1).selectionStart).toBe('Paid for by '.length);
  });

  it('applies an edit once its preview succeeded, and the last text run keeps the focus', async () => {
    const { store, user, field, textRun } = renderText();
    await user.type(textRun(2), '.');

    expect(within(field).getByText('Not applied')).toBeInTheDocument();
    const apply = within(field).getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();
    await waitForPreviewRequest();
    await waitFor(() => expect(apply).toBeEnabled());
    expect(
      within(field).getByTestId('token-text-preview-text'),
    ).toHaveTextContent('Preview value');
    // The preview runs anew at every pause in typing: it is not announced.
    expect(within(field).queryByRole('status')).not.toBeInTheDocument();

    await user.click(apply);

    const applied = composeText('Paid for by {1}.', {
      text_1: storyCandidates.sponsor.source,
    });
    expect(mocks.updates).toEqual([{ propName: 'text', source: applied }]);
    expect(storedSource(store, 'text')).toEqual(applied);
    const rendered = screen.getByRole('group', { name: 'Text of Text' });
    const lastRun = within(rendered).getByRole('textbox', {
      name: 'Text: text 2',
    }) as HTMLInputElement;
    expect(lastRun).toHaveValue('.');
    await waitFor(() => expect(lastRun).toHaveFocus());
    expect(lastRun.selectionStart).toBe(1);
  });

  it('keeps the last preview, busy, while the preview of the next edit is pending', async () => {
    let answers = 0;
    mocks.previewAnswer = () => ({ data: { value: `Preview ${++answers}` } });
    const { user, field, textRun } = renderText();
    await user.type(textRun(2), '.');
    await waitForPreviewRequest();
    const preview = within(field).getByTestId('token-text-preview-text');
    await waitFor(() => expect(preview).toHaveTextContent('Preview 1'));
    const value = within(preview).getByText('Preview 1').parentElement!;
    expect(value).not.toHaveAttribute('aria-busy');

    await user.type(textRun(2), '.');

    expect(preview).toHaveTextContent('Preview 1');
    expect(preview).not.toHaveTextContent('Evaluating…');
    expect(value).toHaveAttribute('aria-busy', 'true');
    expect(value.className).toMatch(/previewStale/);
    expect(within(field).getByRole('button', { name: 'Apply' })).toBeDisabled();
    await waitForPreviewRequest();
    await waitFor(() => expect(preview).toHaveTextContent('Preview 2'));
    expect(value).not.toHaveAttribute('aria-busy');
    expect(value.className).not.toMatch(/previewStale/);
  });

  it('shows the value of an edit of its text at once, from the value of the fields in the last preview', async () => {
    // The server puts "Acme" in place of the pill of Sponsor.
    mocks.previewAnswer = ({ source }) => ({
      data: {
        value: JSON.stringify(source)
          .match(/"pattern":\{[^}]*"value":"([^"]*)"/)![1]
          .replace('{1}', 'Acme'),
      },
    });
    const { user, field, textRun } = renderText();
    await user.type(textRun(2), '.');
    await waitForPreviewRequest();
    const preview = within(field).getByTestId('token-text-preview-text');
    await waitFor(() => expect(preview).toHaveTextContent('Paid for by Acme.'));

    await user.type(textRun(1), 'proudly ');

    // Before the server answers, and not dimmed: only Apply waits for it.
    const value = within(preview).getByTestId(
      'adapter-preview-value',
    ).parentElement!;
    expect(preview).toHaveTextContent('Paid for by proudly Acme.');
    expect(value).toHaveAttribute('aria-busy', 'true');
    expect(value.className).not.toMatch(/previewStale/);
    const apply = within(field).getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();
    await waitForPreviewRequest();
    await waitFor(() => expect(apply).toBeEnabled());
    expect(preview).toHaveTextContent('Paid for by proudly Acme.');
  });

  it('shows why an edit could not be applied', async () => {
    const { user, field, textRun } = renderText();
    await user.type(textRun(2), '.');
    await waitForPreviewRequest();
    const apply = within(field).getByRole('button', { name: 'Apply' });
    await waitFor(() => expect(apply).toBeEnabled());
    mocks.linkError = {
      status: 400,
      data: { errors: ['The text is too long.'] },
    };

    await user.click(apply);

    expect(await within(field).findByRole('alert')).toHaveTextContent(
      'The text could not be applied: The text is too long.',
    );
    expect(textRun(2)).toHaveValue('.');
  });

  it('stores a text without fields as the plain text of the prop', async () => {
    const { store, user, field } = renderText();
    await user.click(
      within(field).getByRole('button', { name: 'Remove Sponsor' }),
    );

    // Other text is left: the edit waits for Apply.
    expect(mocks.updates).toEqual([]);
    // A plain text has nothing to preview.
    await user.click(within(field).getByRole('button', { name: 'Apply' }));

    expect(mocks.updates).toEqual([
      {
        propName: 'text',
        source: {
          expression: stringStatic.expression,
          sourceType: stringStatic.sourceType,
          sourceTypeSettings: undefined,
        },
        resolved: 'Paid for by ',
      },
    ]);
    expect(mocks.previewRequests).toEqual([]);
    expect(storedSource(store, 'text')?.sourceType).toBe(
      'static:field_item:string',
    );
    expect(screen.getByRole('textbox', { name: 'text' })).toHaveValue(
      'Paid for by ',
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Add field to text' }),
      ).toHaveFocus(),
    );
  });

  it('goes back to the stored text on Reset', async () => {
    const { user, field, textRun } = renderText();
    await user.type(textRun(2), '.');

    await user.click(within(field).getByRole('button', { name: 'Reset' }));

    expect(textRun(2)).toHaveValue('');
    expect(
      within(field).queryByRole('button', { name: 'Apply' }),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(textRun(2)).toHaveFocus());
    expect(mocks.updates).toEqual([]);
  });

  it('opens the text as it is edited in the transform panel from the pill of a field', async () => {
    const { user, field, textRun } = renderText();
    await user.type(textRun(2), '!');

    await user.click(
      within(field).getByRole('button', {
        name: 'Show the settings of Sponsor',
      }),
    );

    const panel = await screen.findByRole('dialog', { name: 'Transform Text' });
    const step = within(panel).getByRole('group', {
      name: 'Step 1: Compose text',
    });
    expect(
      within(step).getByRole('textbox', { name: 'Combined text 2' }),
    ).toHaveValue('!');
    expect(
      within(panel).getByRole('button', { name: 'Field of text: Sponsor' }),
    ).toBeInTheDocument();
  });
  it('edits a transform pill in the transform panel, not under the input', async () => {
    const { user, field } = renderText();
    const menu = await openFieldMenu(user);
    // The panel takes the focus: the menu, which closes with an animation,
    // gives it back to "Add field" behind the panel in a browser otherwise.
    const addField = screen.getByRole('button', {
      name: 'Add field to text',
      hidden: true,
    });
    const focusedAddField = vi.fn();
    addField.addEventListener('focus', focusedAddField);
    // The submenu opens from the keyboard: the pointer would leave it on its
    // way to an item, as nothing has a size here.
    within(menu).getByRole('menuitem', { name: 'Insert transform' }).focus();
    await user.keyboard('{ArrowRight}');
    (await screen.findByRole('menuitem', { name: 'Fallback' })).focus();
    await user.keyboard('{Enter}');

    // The inserted transform opens in the panel, which holds its settings.
    const panel = await screen.findByRole('dialog', { name: 'Transform Text' });
    await waitFor(() =>
      expect(panel).toContainElement(document.activeElement as HTMLElement),
    );
    expect(focusedAddField).not.toHaveBeenCalled();
    // The transform is the step before the text, as it is stored.
    expect(
      within(panel)
        .getAllByRole('group', { name: /^Step \d/ })
        .map((group) => group.getAttribute('aria-label')),
    ).toEqual(['Step 1: Fallback', 'Step 2: Compose text']);
    expect(
      within(field).queryByRole('group', { name: /^Transform pill/ }),
    ).toBeNull();
    expect(within(field).queryByTestId('combine-transform')).toBeNull();

    await user.click(within(panel).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(panel).not.toBeInTheDocument());
    await user.click(
      within(field).getByRole('button', {
        name: /^Show the settings of Fallback/,
      }),
    );

    expect(
      await screen.findByRole('dialog', { name: 'Transform Text' }),
    ).toBeInTheDocument();
  });

  it('disables the items of the field menu, and says why, once the text holds as many fields and transforms as it can', async () => {
    // A Compose text of one text input: "Paid for by [Sponsor]" is full.
    const suggestions = noticeSuggestions.props.text;
    noticeSuggestions.props.text = suggestions.map((suggestion) =>
      suggestion.adapter?.id === 'combine'
        ? {
            ...suggestion,
            adapter: {
              ...suggestion.adapter,
              inputs: suggestion.adapter.inputs.filter(
                (input) => !('repeat' in input),
              ),
            },
          }
        : suggestion,
    );
    try {
      const { user, field } = renderText();

      const menu = await openFieldMenu(user);

      const message =
        'A combined value can hold at most 1 fields and transforms';
      expect(screen.getByTestId('field-menu-cap-text')).toHaveTextContent(
        message,
      );
      expect(menu).toHaveAccessibleDescription(
        `Inserted at the cursor ${message}`,
      );
      for (const name of ['Title', 'Kicker', 'Sponsor', 'Insert transform']) {
        expect(within(menu).getByRole('menuitem', { name })).toHaveAttribute(
          'aria-disabled',
          'true',
        );
      }
      await user.click(within(menu).getByRole('menuitem', { name: 'Kicker' }));
      expect(field).toHaveAccessibleDescription('Paid for by [Sponsor]');
      expect(within(field).queryByText('Not applied')).not.toBeInTheDocument();
    } finally {
      noticeSuggestions.props.text = suggestions;
    }
  });

  describe('a text of one pill and no text', () => {
    // "Date conversion" of Updated, as the prop "heading" holds it.
    const dateConversion = noticeSources.heading;
    // The text prop "text" holds this source.
    const renderOnePill = (source: Parameters<typeof mocks.storeSource>[1]) => {
      const rendered = renderText();
      act(() => mocks.storeSource('text', source));
      const field = screen.getByRole('group', { name: 'Text of Text' });
      return { ...rendered, field };
    };

    it.each([
      ['a field linked as it is', storyCandidates.sponsor.source, 'Sponsor'],
      [
        'a Compose text of the field alone, as an earlier version stored it',
        composeText('{1}', { text_1: storyCandidates.sponsor.source }),
        'Sponsor',
      ],
      ['a transform', dateConversion, 'Date conversion: Updated'],
      [
        'a Compose text of the transform alone, as an earlier version stored it',
        composeText('{1}', { text_1: dateConversion }),
        'Date conversion: Updated',
      ],
    ])(
      'shows %s as one pill in place of a badge, with nothing to apply',
      async (_, source, pill) => {
        const { field, textRun } = renderOnePill(source);

        expect(
          within(field)
            .getAllByRole('button')
            .map((button) => button.getAttribute('aria-label')),
        ).toEqual([`Show the settings of ${pill}`, `Remove ${pill}`]);
        expect(field).toHaveAccessibleDescription(`[${pill}]`);
        expect(textRun(1)).toHaveValue('');
        expect(
          screen.queryByTestId('linked-field-label-text'),
        ).not.toBeInTheDocument();
        // The stored value is not an edit, whichever form it has.
        await waitForPreviewRequest();
        expect(
          within(field).queryByText('Not applied'),
        ).not.toBeInTheDocument();
        expect(field).not.toHaveAttribute('data-canvas-unapplied-draft');
        expect(mocks.previewRequests).toEqual([]);
      },
    );

    it.each([
      ['linked as it is', storyCandidates.sponsor.source],
      [
        'as a Compose text of the field alone, as an earlier version stored it',
        composeText('{1}', { text_1: storyCandidates.sponsor.source }),
      ],
    ])(
      'opens the panel from the pill of a field %s as the badge did: with its Field row only',
      async (_, source) => {
        const { user, field } = renderOnePill(source);

        await user.click(
          within(field).getByRole('button', {
            name: 'Show the settings of Sponsor',
          }),
        );

        const panel = await screen.findByRole('dialog', {
          name: 'Transform Text',
        });
        expect(
          within(panel).getByRole('button', { name: 'Field of text: Sponsor' }),
        ).toBeInTheDocument();
        // Not the Compose text of the field.
        expect(within(panel).queryByRole('group')).not.toBeInTheDocument();
        expect(
          within(panel).getByRole('button', { name: 'Add transform' }),
        ).toBeInTheDocument();
      },
    );

    it.each([
      ['stored alone', dateConversion],
      [
        'stored in a Compose text alone, as an earlier version stored it',
        composeText('{1}', { text_1: dateConversion }),
      ],
    ])(
      'opens the panel from the pill of a transform %s as the badge did: with the transform alone',
      async (_, source) => {
        const { user, field } = renderOnePill(source);

        await user.click(
          within(field).getByRole('button', {
            name: 'Show the settings of Date conversion: Updated',
          }),
        );

        const panel = await screen.findByRole('dialog', {
          name: 'Transform Text',
        });
        // The transform as the text is written, whichever form is stored.
        expect(
          within(panel)
            .getAllByRole('group', { name: /^Step \d/ })
            .map((group) => group.getAttribute('aria-label')),
        ).toEqual(['Step 1: Date conversion']);
        expect(
          within(panel).getByRole('button', { name: 'Field of text: Updated' }),
        ).toBeInTheDocument();
      },
    );

    it('stores the default value at once when its pill is removed, as the unlink button of the badge does, and gives the focus to "Add field"', async () => {
      const { store, user, field } = renderOnePill(
        storyCandidates.sponsor.source,
      );

      await user.click(
        within(field).getByRole('button', { name: 'Remove Sponsor' }),
      );

      expect(mocks.updates).toEqual([
        {
          propName: 'text',
          source: {
            expression: stringStatic.expression,
            sourceType: stringStatic.sourceType,
            sourceTypeSettings: undefined,
          },
          resolved: 'Join the list.',
        },
      ]);
      expect(storedSource(store, 'text')?.sourceType).toBe(
        'static:field_item:string',
      );
      expect(screen.queryByTestId('token-text-text')).not.toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'text' })).toHaveValue(
        'Join the list.',
      );
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Add field to text' }),
        ).toHaveFocus(),
      );
    });

    it('stores a text typed next to its pill as a Compose text, on Apply', async () => {
      const { store, user, field, textRun } = renderOnePill(
        storyCandidates.sponsor.source,
      );

      await user.type(textRun(1), ' today');

      expect(mocks.updates).toEqual([]);
      expect(within(field).getByText('Not applied')).toBeInTheDocument();
      await waitForPreviewRequest();
      const apply = within(field).getByRole('button', { name: 'Apply' });
      await waitFor(() => expect(apply).toBeEnabled());
      await user.click(apply);

      const applied = composeText('{1} today', {
        text_1: storyCandidates.sponsor.source,
      });
      expect(mocks.updates).toEqual([{ propName: 'text', source: applied }]);
      expect(storedSource(store, 'text')).toEqual(applied);
    });

    it('stores a Compose text edited down to one field as that field, on Apply', async () => {
      const { store, user, field, textRun } = renderText();

      await user.clear(textRun(1));
      await waitForPreviewRequest();
      const apply = within(field).getByRole('button', { name: 'Apply' });
      await waitFor(() => expect(apply).toBeEnabled());
      await user.click(apply);

      expect(mocks.updates).toEqual([
        { propName: 'text', source: storyCandidates.sponsor.source },
      ]);
      expect(storedSource(store, 'text')).toEqual(
        storyCandidates.sponsor.source,
      );
      expect(
        within(screen.getByRole('group', { name: 'Text of Text' })).getByRole(
          'button',
          { name: 'Show the settings of Sponsor' },
        ),
      ).toBeInTheDocument();
    });

    it('stores a Compose text edited down to one field as that field from the panel too', async () => {
      const { store, user, field, textRun } = renderText();
      await user.clear(textRun(1));

      await user.click(
        within(field).getByRole('button', {
          name: 'Show the settings of Sponsor',
        }),
      );
      const panel = await screen.findByRole('dialog', {
        name: 'Transform Text',
      });
      await waitForPreviewRequest();
      const apply = within(panel).getByRole('button', { name: 'Apply' });
      await waitFor(() => expect(apply).toBeEnabled());
      await user.click(apply);

      // Not a Compose text of the field alone: the input stores the same.
      expect(mocks.updates).toEqual([
        { propName: 'text', source: storyCandidates.sponsor.source },
      ]);
      expect(storedSource(store, 'text')).toEqual(
        storyCandidates.sponsor.source,
      );
    });

    it('stores the default value at once when a Compose text emptied of its text loses its last pill', async () => {
      const { store, user, field, textRun } = renderText();
      await user.clear(textRun(1));
      expect(mocks.updates).toEqual([]);

      await user.click(
        within(field).getByRole('button', { name: 'Remove Sponsor' }),
      );

      expect(mocks.updates).toEqual([
        {
          propName: 'text',
          source: {
            expression: stringStatic.expression,
            sourceType: stringStatic.sourceType,
            sourceTypeSettings: undefined,
          },
          resolved: 'Join the list.',
        },
      ]);
      expect(storedSource(store, 'text')?.sourceType).toBe(
        'static:field_item:string',
      );
    });
  });

  describe('when its stored value changes while a text run has the focus (an undo, a redo)', () => {
    // No timer runs before the assertions: the focus must not wait on the
    // page meanwhile, where Backspace deletes the selected component.
    it.each([
      ['the form is rendered anew', true],
      ['the input is rendered with the new value', false],
    ])(
      'gives the focus to the last text run at once, with the caret at its end, when %s',
      async (_, remount) => {
        const { user, textRun } = renderText({ remount });
        await user.click(textRun(1));
        await act(() => vi.advanceTimersByTimeAsync(100));

        act(() =>
          mocks.storeSource(
            'text',
            composeText('Sponsored by {1} today', {
              text_1: storyCandidates.sponsor.source,
            }),
          ),
        );

        expect(textRun(1)).toHaveValue('Sponsored by ');
        expect(textRun(2)).toHaveValue(' today');
        expect(textRun(2)).toHaveFocus();
        expect(textRun(2).selectionStart).toBe(' today'.length);
      },
    );

    it('gives the focus to the text run of a text of one pill at once, when the prop holds a field linked as it is', async () => {
      const { user, textRun } = renderText();
      await user.click(textRun(1));
      await act(() => vi.advanceTimersByTimeAsync(100));

      act(() => mocks.storeSource('text', storyCandidates.sponsor.source));

      expect(textRun(1)).toHaveValue('');
      expect(textRun(1)).toHaveFocus();
      expect(
        screen.getByRole('button', { name: 'Show the settings of Sponsor' }),
      ).toBeInTheDocument();
    });

    it('gives the focus to "Add field" at once when the prop holds a plain text', async () => {
      const { user, textRun } = renderText();
      await user.click(textRun(2));
      await act(() => vi.advanceTimersByTimeAsync(100));

      act(() =>
        mocks.storeSource('text', literal(stringStatic, 'Plain'), 'Plain'),
      );

      expect(screen.getByRole('textbox', { name: 'text' })).toHaveValue(
        'Plain',
      );
      expect(
        screen.getByRole('button', { name: 'Add field to text' }),
      ).toHaveFocus();
    });
  });
});
