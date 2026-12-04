import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import {
  renderPropForm,
  storedSource,
} from '@tests/vitest/components/PropAdapterForm';
import { mocks, resetMocks } from '@tests/vitest/components/propAdapterMocks';
import {
  literal,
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

const composeText = (pattern: string, inputs: Record<string, unknown>) => ({
  sourceType: 'adapter:combine',
  adapterInputs: { pattern: literal(stringStatic, pattern), ...inputs },
});

describe('TokenTextField', () => {
  it('shows the text with its fields as pills, in place of a badge', () => {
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
    ).toEqual([
      'Remove Sponsor',
      'Insert field',
      'Insert transform',
      'Edit the text of Text in the transform panel',
    ]);
    expect(
      screen.queryByTestId('linked-field-label-text'),
    ).not.toBeInTheDocument();
    // Nothing is edited: there is nothing to apply.
    expect(
      within(field).queryByRole('button', { name: 'Apply' }),
    ).not.toBeInTheDocument();
  });

  it('inserts a field where the caret was, and the caret goes after it', async () => {
    const { user, field, textRun } = renderText();
    await user.click(textRun(1));
    // The caret after "Paid ".
    textRun(1).setSelectionRange(5, 5);

    await user.click(
      within(field).getByRole('button', { name: 'Insert field' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Kicker' }));

    expect(textRun(1)).toHaveValue('Paid ');
    expect(textRun(2)).toHaveValue('for by ');
    expect(textRun(3)).toHaveValue('');
    expect(field).toHaveAccessibleDescription('Paid [Kicker]for by [Sponsor]');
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
        screen.getByRole('button', { name: 'Link text to an other field' }),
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

  it('opens the text as it is edited in the transform panel', async () => {
    const { user, field, textRun } = renderText();
    await user.type(textRun(2), '!');

    await user.click(
      within(field).getByRole('button', {
        name: 'Edit the text of Text in the transform panel',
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
    await user.click(
      within(field).getByRole('button', { name: 'Insert transform' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Fallback' }));

    // The inserted transform opens in the panel, which holds its settings.
    const panel = await screen.findByRole('dialog', { name: 'Transform Text' });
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

    it('gives the focus to the link icon at once when the prop holds a plain text', async () => {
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
        screen.getByRole('button', { name: 'Link text to an other field' }),
      ).toHaveFocus();
    });
  });
});
