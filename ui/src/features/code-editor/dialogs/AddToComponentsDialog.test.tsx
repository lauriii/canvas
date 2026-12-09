import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import AddToComponentsDialog from '@/features/code-editor/dialogs/AddToComponentsDialog';
import { openAddToComponentsDialog } from '@/features/ui/codeComponentDialogSlice';

import type { CodeComponentSerialized } from '@/types/CodeComponent';

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
}));

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useUpdateCodeComponentMutation: (() => [
    mocks.update,
    {
      isLoading: false,
      isSuccess: false,
      isError: false,
      error: undefined,
      reset: () => {},
    },
  ]) as never,
}));

const card = {
  machineName: 'card',
  name: 'Card',
  status: false,
  sourceCodeJs: 'export default () => null;',
  compiledJs: '',
} as CodeComponentSerialized;

const addAt = (location: string) => {
  mocks.update.mockClear();
  const store = makeStore();
  store.dispatch(openAddToComponentsDialog(card));
  const router = createMemoryRouter(
    [
      { path: '/build/components/:itemId', element: <AddToComponentsDialog /> },
      {
        path: '/code-editor/component/:codeComponentId',
        element: <AddToComponentsDialog />,
      },
    ],
    { initialEntries: [location] },
  );
  render(
    <Provider store={store}>
      <Theme>
        <RouterProvider router={router} />
      </Theme>
    </Provider>,
  );
  act(() => fireEvent.click(screen.getByRole('button', { name: 'Add' })));
  return mocks.update.mock.calls[0][0];
};

describe('AddToComponentsDialog', () => {
  it("saves the editor's component along from its editor", () => {
    expect(addAt('/code-editor/component/card')).toMatchObject({
      id: 'card',
      changes: { ...card, status: true },
      isExposing: true,
    });
  });

  it('only changes the status from Build, which has no imports to send with the code', () => {
    expect(addAt('/build/components/card')).toEqual({
      id: 'card',
      changes: { status: true },
      isExposing: true,
    });
  });
});
