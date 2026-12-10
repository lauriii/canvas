import { useState } from 'react';
import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import DeleteCodeComponentDialog from '@/features/code-editor/dialogs/DeleteCodeComponentDialog';
import { openDeleteDialog } from '@/features/ui/codeComponentDialogSlice';

import type { CodeComponentSerialized } from '@/types/CodeComponent';

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useDeleteCodeComponentMutation: (() => {
    const [isSuccess, setIsSuccess] = useState(false);
    return [
      async () => setIsSuccess(true),
      {
        isLoading: false,
        isSuccess,
        isError: false,
        error: undefined,
        reset: () => setIsSuccess(false),
      },
    ];
  }) as never,
  // Nothing uses it.
  useGetComponentUsageListQuery: (() => ({
    data: { data: {} },
    isSuccess: true,
    isError: false,
    isFetching: false,
  })) as never,
  useGetComponentUsageDetailsQuery: (() => ({
    isSuccess: false,
    isError: false,
    isFetching: false,
  })) as never,
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const deleteAt = (location: string) => {
  const store = makeStore();
  store.dispatch(
    openDeleteDialog({
      machineName: 'card',
      name: 'Card',
    } as CodeComponentSerialized),
  );
  const element = (
    <>
      <DeleteCodeComponentDialog />
      <Location />
    </>
  );
  const router = createMemoryRouter(
    [
      { path: '/build/components/:itemId', element },
      { path: '/code-editor/component/:codeComponentId', element },
      { path: '*', element: <Location /> },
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
  act(() => fireEvent.click(screen.getByRole('button', { name: 'Delete' })));
  return decodeURIComponent(screen.getByTestId('location').textContent ?? '');
};

describe('DeleteCodeComponentDialog', () => {
  it("leaves the deleted component's item page for the list", () => {
    expect(deleteAt('/build/components/card?from=/editor/canvas_page/6')).toBe(
      '/build/components?from=/editor/canvas_page/6',
    );
  });

  it("leaves the deleted component's editor for the list, without a page to go back to", () => {
    expect(deleteAt('/code-editor/component/card')).toBe('/build/components');
  });

  it("leaves the deleted component's editor for the page Build was opened from", () => {
    expect(
      deleteAt('/code-editor/component/card?from=/editor/canvas_page/6'),
    ).toBe('/editor/canvas_page/6');
  });

  it('stays on the item page of another component', () => {
    expect(deleteAt('/build/components/hero')).toBe('/build/components/hero');
  });
});
