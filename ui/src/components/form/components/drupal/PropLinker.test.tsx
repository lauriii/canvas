import { useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import PropLinker from '@/components/form/components/drupal/PropLinker';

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

describe('PropLinker', () => {
  it('renders nothing once the selected component model is removed', () => {
    inputUIDataMock.mockReturnValue({
      selectedComponent: 'card-uuid',
      model: { 'card-uuid': componentModel } as InputUIData['model'],
    });
    const store = makeStore({});
    const ui = () => (
      <AppWrapper store={store} location="/" path="/">
        <PropLinker propName="title" linked={false} suggestions={[]} />
      </AppWrapper>
    );
    const { rerender } = render(ui());
    expect(
      screen.getByRole('button', { name: 'Link title to an other field' }),
    ).toBeInTheDocument();

    // Undo removes the model of the selected component while its form is
    // still mounted.
    inputUIDataMock.mockReturnValue({
      selectedComponent: 'card-uuid',
      model: {},
    });
    rerender(ui());
    expect(
      screen.queryByRole('button', { name: 'Link title to an other field' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/An unexpected error has occurred/),
    ).not.toBeInTheDocument();
  });
});
