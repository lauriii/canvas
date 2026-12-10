import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import AddCodeComponentDialog from '@/features/code-editor/dialogs/AddCodeComponentDialog';
import { openAddDialog } from '@/features/ui/codeComponentDialogSlice';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  // How the create request went, e.g. a 409 for a name that is taken.
  result: {} as { isError?: boolean; error?: unknown },
}));

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetCodeComponentsQuery: (() => ({
    data: { card: { machineName: 'card', name: 'Card' } },
  })) as never,
  useCreateCodeComponentMutation: (() => [
    mocks.create,
    {
      isLoading: false,
      isSuccess: false,
      isError: false,
      ...mocks.result,
      reset: () => {},
    },
  ]) as never,
}));

const renderDialog = () => {
  const store = makeStore();
  store.dispatch(openAddDialog());
  const router = createMemoryRouter(
    [{ path: '/build/components', element: <AddCodeComponentDialog /> }],
    { initialEntries: ['/build/components'] },
  );
  render(
    <Provider store={store}>
      <Theme>
        <RouterProvider router={router} />
      </Theme>
    </Provider>,
  );
  return screen.getByRole('textbox', { name: 'Name' });
};

describe('AddCodeComponentDialog', () => {
  beforeEach(() => {
    mocks.create.mockClear();
    mocks.result = {};
  });

  it('says under Name, as it is typed, that a name is taken, and keeps Create disabled', () => {
    const name = renderDialog();
    fireEvent.change(name, { target: { value: 'card' } });
    const message = screen.getByText(
      'A code component named Card already exists.',
    );
    // The field is marked invalid and described by its message.
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAttribute('aria-describedby', message.id);
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
    // Trying again wouldn't help: there is no request error.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.change(name, { target: { value: 'Card grid' } });
    expect(name).not.toHaveAttribute('aria-invalid');
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
  });

  it('says a name the server found taken under Name, not as a request that failed', () => {
    mocks.result = {
      isError: true,
      error: { status: 409, data: { errors: ['already exists'] } },
    };
    const name = renderDialog();
    fireEvent.change(name, { target: { value: 'Hero' } });
    expect(
      screen.getByText('A code component named Hero already exists.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says other failures in one sentence, without the name the dialog has', () => {
    mocks.result = { isError: true, error: { status: 500, data: {} } };
    renderDialog();
    expect(screen.getByRole('alert')).toHaveTextContent(
      "Couldn't create the code component. Try again.",
    );
  });
});
