import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import {
  renderPropForm,
  storedSource,
} from '@tests/vitest/components/PropAdapterForm';
import { mocks, resetMocks } from '@tests/vitest/components/propAdapterMocks';
import {
  booleanStatic,
  literal,
  noticeComponents,
  noticeSources,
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

describe('LinkedFieldBox', () => {
  it('is one button that names the field and the transform, next to the unlink button', () => {
    renderPropForm(['visible']);
    const box = screen.getByTestId('linked-field-box-visible');

    expect(
      within(box)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['visible: Sponsor, Is set. Edit the link', 'Unlink visible']);
    expect(
      within(box).getByTestId('linked-field-label-visible'),
    ).toHaveTextContent('Sponsor');
    expect(
      within(box).getByTestId('linked-field-hint-visible'),
    ).toHaveTextContent('Is set');
  });

  it.each([
    [
      'a text prop linked to a field that Compose text does not offer',
      'text',
      storyCandidates.updated.source,
    ],
    [
      'a text prop linked to a chain of transforms without a Compose text',
      'text',
      {
        sourceType: 'adapter:fallback',
        adapterInputs: {
          value: noticeSources.heading,
          default: literal(stringStatic, 'Soon'),
        },
      },
    ],
    ['a text prop that takes no field tokens', 'tone', noticeSources.tone],
    ['a prop that is not a text', 'featured', storyCandidates.breaking.source],
  ] as const)(
    'is shown for %s, which hides its "Add field"',
    (_, propName, source) => {
      renderPropForm([propName]);
      act(() => mocks.storeSource(propName, source));

      expect(
        within(screen.getByTestId(`linked-field-box-${propName}`)).getByRole(
          'button',
          { name: /Edit the link$/ },
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId(`token-text-${propName}`),
      ).not.toBeInTheDocument();
      // It stays in its place in the label row, as the anchor of the field
      // menu and of the panel that the badge opens.
      expect(
        screen.queryByRole('button', { name: `Add field to ${propName}` }),
      ).not.toBeInTheDocument();
      const linker = screen.getByLabelText(`Add field to ${propName}`);
      expect(
        linker.closest('.canvas-linked-prop-label-wrapper'),
      ).not.toBeNull();
      expect(linker).toHaveStyle({ visibility: 'hidden' });
      expect(linker).not.toBeVisible();
    },
  );

  it('is not shown for a text prop linked to a field that Compose text offers: its input shows the field as a pill, and "Add field" shows', () => {
    renderPropForm(['heading']);
    act(() => mocks.storeSource('heading', storyCandidates.title.source));

    expect(
      within(screen.getByTestId('token-text-heading')).getByRole('button', {
        name: 'Show the settings of Title',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('linked-field-label-heading'),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Add field to heading' }),
    ).toBeVisible();
  });

  it('names the operator of a condition with branches, as the title of the panel does', async () => {
    const { user } = renderPropForm(['featured']);
    // "Published is on": Equals with the text `true`, which the server
    // names by the label of the transform.
    act(() =>
      mocks.storeSource('featured', {
        sourceType: 'adapter:equals',
        adapterInputs: {
          value: storyCandidates.published.source,
          comparison: literal(stringStatic, 'true'),
          then: literal(booleanStatic, true),
          else: literal(booleanStatic, false),
        },
      }),
    );

    const box = screen.getByTestId('linked-field-box-featured');
    expect(
      within(box).getByTestId('linked-field-hint-featured'),
    ).toHaveTextContent(/^Is on$/);
    await user.click(
      within(box).getByRole('button', {
        name: 'featured: Published, Is on. Edit the link',
      }),
    );
    expect(await screen.findByRole('dialog')).toHaveAccessibleDescription(
      'Featured: Published is on',
    );
  });

  it('opens the transform panel of a transform, with its field in the Field row', async () => {
    const { user } = renderPropForm(['visible']);

    await user.click(
      screen.getByRole('button', {
        name: 'visible: Sponsor, Is set. Edit the link',
      }),
    );

    const panel = await screen.findByRole('dialog', {
      name: 'Transform Visible',
    });
    // The title says what the prop shows, and describes the panel.
    expect(panel).toHaveAccessibleDescription('Visible: Sponsor is set');
    expect(
      within(panel).getByRole('button', { name: 'Field of visible: Sponsor' }),
    ).toBeInTheDocument();
    expect(
      within(panel).getByRole('group', { name: 'Step 1: Condition' }),
    ).toBeInTheDocument();
    // The Field row is the one control of the field: the condition names
    // it, with no picker of its own.
    expect(within(panel).getByTestId('adapter-field-above')).toHaveTextContent(
      'Sponsor',
    );
    expect(
      within(panel).queryByRole('button', { name: /^If:/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('opens the field menu for a transform that the panel cannot show', async () => {
    const { user } = renderPropForm(['label']);

    await user.click(
      screen.getByRole('button', {
        name: 'label: Authored on, Calculate. Edit the link',
      }),
    );

    expect(
      await screen.findByRole('menu', { name: 'Fields for label' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens the panel with only the Field row for a field without a transform, where "Add transform" reads the field', async () => {
    const { user } = renderPropForm(['featured']);

    await user.click(
      screen.getByRole('button', {
        name: 'featured: Breaking news. Edit the link',
      }),
    );

    const panel = await screen.findByRole('dialog', {
      name: 'Transform Featured',
    });
    expect(
      within(panel).getByRole('button', {
        name: 'Field of featured: Breaking news',
      }),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole('group')).not.toBeInTheDocument();
    expect(within(panel).getByTestId('adapter-panel-title')).toHaveTextContent(
      /^Featured$/,
    );
    // A field without a transform has nothing to preview, nor to apply.
    expect(
      within(panel).queryByTestId('adapter-preview'),
    ).not.toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Apply' })).toBeDisabled();

    await user.click(
      within(panel).getByRole('button', { name: 'Add transform' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Condition' }),
    );

    expect(
      within(panel).getByRole('group', { name: 'Step 1: Condition' }),
    ).toBeInTheDocument();
    expect(within(panel).getByTestId('adapter-field-above')).toHaveTextContent(
      'Breaking news',
    );
    // A checkbox is tested for being on: "is set" would hold for an
    // unchecked box too.
    expect(
      within(panel).getByRole('combobox', { name: 'Operator' }),
    ).toHaveTextContent('is on');
    expect(within(panel).getByTestId('adapter-panel-title')).toHaveTextContent(
      'Featured: Breaking news is on',
    );
    expect(
      within(panel).getByRole('button', { name: 'Add step' }),
    ).toBeInTheDocument();
  });

  it('keeps what is edited in the panel when it is clicked again', async () => {
    const { user } = renderPropForm(['visible']);
    const badge = screen.getByRole('button', {
      name: 'visible: Sponsor, Is set. Edit the link',
    });
    await user.click(badge);
    const panel = await screen.findByRole('dialog', {
      name: 'Transform Visible',
    });
    // Another field, through the Field row, and an edit of the steps.
    await user.click(
      within(panel).getByRole('button', { name: 'Field of visible: Sponsor' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Kicker, Is set' }),
    );
    expect(
      await within(panel).findByTestId('adapter-field-above'),
    ).toHaveTextContent('Kicker');
    await user.click(within(panel).getByRole('button', { name: 'Add step' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Fallback' }));
    expect(within(panel).getAllByRole('group', { name: /^Step/ })).toHaveLength(
      2,
    );

    await user.click(badge);
    await vi.advanceTimersByTimeAsync(200);

    expect(screen.getByRole('dialog', { name: 'Transform Visible' })).toBe(
      panel,
    );
    expect(within(panel).getByTestId('adapter-field-above')).toHaveTextContent(
      'Kicker',
    );
    expect(within(panel).getAllByRole('group', { name: /^Step/ })).toHaveLength(
      2,
    );
    expect(mocks.updates).toEqual([]);
  });

  it('unlinks the prop: stores its default value, and shows its "Add field" button again, which takes the focus at once', async () => {
    const { store, user } = renderPropForm(['visible']);
    let storeUpdate = () => {};
    mocks.linkHold = new Promise((resolve) => {
      storeUpdate = resolve;
    });

    await user.click(screen.getByRole('button', { name: 'Unlink visible' }));
    await act(() => vi.advanceTimersByTimeAsync(100));
    // No timer runs before the assertions: the focus must not wait on the
    // page meanwhile, where Backspace deletes the selected component.
    await act(async () => storeUpdate());

    const { propSources } = noticeComponents['sdc.canvas_showcase.notice'];
    expect(mocks.updates).toEqual([
      {
        propName: 'visible',
        source: {
          expression: propSources.visible.expression,
          sourceType: propSources.visible.sourceType,
          sourceTypeSettings: undefined,
        },
        resolved: true,
      },
    ]);
    expect(storedSource(store, 'visible')?.sourceType).toBe(
      'static:field_item:boolean',
    );
    expect(
      screen.queryByTestId('linked-field-box-visible'),
    ).not.toBeInTheDocument();
    const linker = screen.getByRole('button', {
      name: 'Add field to visible',
    });
    expect(linker).toBeVisible();
    expect(linker).toHaveFocus();
  });
});
