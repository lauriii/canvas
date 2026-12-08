import { useRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import PropLinker from '@/components/form/components/drupal/PropLinker';
import { setInitialLayoutModel } from '@/features/layout/layoutModelSlice';
import {
  EditorFrameContext,
  setEditorFrameContext,
} from '@/features/ui/uiSlice';

import type { ComponentProps } from 'react';
import type { InputUIData } from '@/types/Form';

const inputUIDataMock = vi.fn<() => Partial<InputUIData>>();

// Like the real hook, the mock calls a hook of its own. React only notices a
// changed hook count when a hook it expects is missing.
vi.mock('@/hooks/useInputUIData', () => ({
  default: () => {
    useRef(null);
    return inputUIDataMock();
  },
}));

const componentModel = {
  resolved: { title: 'Card title' },
  source: { title: { sourceType: 'static', value: 'Card title' } },
};

const headline = {
  id: 'headline',
  label: 'Headline',
  source: { sourceType: 'component-prop' as const, prop: 'headline' },
};

const linker = (
  store: ReturnType<typeof makeStore>,
  props: Partial<ComponentProps<typeof PropLinker>> = {},
) => (
  <AppWrapper store={store} location="/" path="/">
    <PropLinker propName="title" linked={false} suggestions={[]} {...props} />
  </AppWrapper>
);

describe('PropLinker', () => {
  beforeEach(() => {
    inputUIDataMock.mockReturnValue({
      selectedComponent: 'card-uuid',
      model: { 'card-uuid': componentModel } as InputUIData['model'],
    });
  });

  it('renders nothing once the selected component model is removed', () => {
    const store = makeStore({});
    const { rerender } = render(linker(store));
    expect(
      screen.getByRole('button', { name: 'Link title' }),
    ).toBeInTheDocument();

    // Undo removes the model of the selected component while its form is
    // still mounted.
    inputUIDataMock.mockReturnValue({
      selectedComponent: 'card-uuid',
      model: {},
    });
    rerender(linker(store));
    expect(
      screen.queryByRole('button', { name: 'Link title' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/An unexpected error has occurred/),
    ).not.toBeInTheDocument();
  });

  it('lists a suggestion that cannot be linked yet with the reason', async () => {
    render(
      linker(makeStore({}), {
        propLabel: 'Card title',
        suggestions: [
          headline,
          {
            id: 'subtitle',
            label: 'Subtitle',
            source: { sourceType: 'component-prop', prop: 'subtitle' },
            disabledReason: 'Make this prop required to link it.',
          },
        ],
      }),
    );
    // The accessible name uses the input's label rather than its name.
    const button = screen.getByRole('button', { name: 'Link Card title' });
    // Only suggestions that can be chosen are listed as linkable.
    expect(button).toHaveAttribute(
      'data-canvas-link-suggestions',
      JSON.stringify(['Headline']),
    );

    await userEvent.click(button);
    expect(
      await screen.findByRole('menuitem', { name: 'Headline' }),
    ).not.toHaveAttribute('aria-disabled');
    expect(
      screen.getByRole('menuitem', {
        name: 'Subtitle Make this prop required to link it.',
      }),
    ).toHaveAttribute('aria-disabled', 'true');
  });

  it('does not focus the link button after a link is chosen', async () => {
    render(linker(makeStore({}), { suggestions: [headline] }));
    const button = screen.getByRole('button', { name: 'Link title' });

    // Closing the menu without a choice returns focus, as menus do.
    await userEvent.click(button);
    await screen.findByRole('menuitem', { name: 'Headline' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(button).toHaveFocus());

    // Focus on the button would open its tooltip over the field above.
    await userEvent.click(button);
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Headline' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    );
    expect(button).not.toHaveFocus();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('offers a new prop from the input in a no-code component', async () => {
    const suggestions = [
      {
        id: 'new-prop',
        label: 'New prop from this setting',
        newProp: {
          prop: { type: 'string' as const, title: 'Title', examples: ['A'] },
          required: false,
        },
      },
    ];
    // Outside a no-code component, no prop can be added.
    const { unmount } = render(linker(makeStore({}), { suggestions }));
    expect(
      screen.queryByRole('button', { name: 'Link title' }),
    ).not.toBeInTheDocument();
    unmount();

    const store = makeStore({});
    store.dispatch(setEditorFrameContext(EditorFrameContext.PATTERN));
    store.dispatch(
      setInitialLayoutModel({
        layout: [],
        model: {},
        updatePreview: false,
        noCodeComponent: { props: {}, required: [], slots: {} },
      }),
    );
    render(linker(store, { suggestions }));
    await userEvent.click(screen.getByRole('button', { name: 'Link title' }));
    expect(
      await screen.findByRole('menuitem', {
        name: 'New prop from this setting',
      }),
    ).not.toHaveAttribute('aria-disabled');
  });

  it('is busy until the form shows a new link to a component prop', () => {
    inputUIDataMock.mockReturnValue({
      selectedComponent: 'card-uuid',
      model: {
        'card-uuid': {
          resolved: {},
          source: { title: { sourceType: 'component-prop', prop: 'headline' } },
        },
      } as InputUIData['model'],
    });
    const store = makeStore({});
    const { rerender } = render(linker(store));
    expect(screen.getByRole('button', { name: 'Link title' })).toHaveAttribute(
      'aria-busy',
      'true',
    );

    rerender(linker(store, { linked: true }));
    expect(screen.getByRole('button', { name: 'Link title' })).toHaveAttribute(
      'aria-busy',
      'false',
    );
  });
});
