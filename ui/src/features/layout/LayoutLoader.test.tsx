import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import ErrorBoundary from '@/components/error/ErrorBoundary';
import LayoutLoader from '@/features/layout/LayoutLoader';
import { selectReturnTo, setReturnTo } from '@/features/ui/uiSlice';

const mocks = vi.hoisted(() => ({ status: 404 }));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPageLayoutQuery: () => ({
    data: undefined,
    error: { status: mocks.status, data: {} },
    isError: true,
    isFetching: false,
    refetch: () => undefined,
  }),
}));

const Location = () => (
  <div data-testid="location">{useLocation().pathname}</div>
);

const renderLoader = (state: unknown) => {
  const store = makeStore();
  store.dispatch(
    setReturnTo({ path: '/editor/canvas_page/7', label: 'Pricing' }),
  );
  render(
    <Provider store={store}>
      <MemoryRouter
        initialEntries={[{ pathname: '/editor/canvas_page/7', state }]}
      >
        <Routes>
          <Route
            path="*"
            element={
              <>
                <ErrorBoundary title="Layout failed">
                  <Routes>
                    <Route
                      path="/editor/:entityType/:entityId"
                      element={<LayoutLoader />}
                    />
                  </Routes>
                </ErrorBoundary>
                <Location />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
  return store;
};

describe('LayoutLoader', () => {
  beforeEach(() => {
    mocks.status = 404;
  });

  it.each([
    [404, 'deleted'],
    [403, 'no longer accessible'],
  ])('sends a return to a page that is %s (%s) to the Edit home', (status) => {
    mocks.status = status;
    const store = renderLoader({ canvasReturn: true });

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/editor$/);
    expect(selectReturnTo(store.getState())).toBeNull();
    expect(screen.queryByText('Layout failed')).toBeNull();
  });

  it('shows the error when a page opened directly is missing', () => {
    // React reports the error the boundary catches.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = renderLoader(null);

    expect(screen.getByTestId('location')).toHaveTextContent(
      '/editor/canvas_page/7',
    );
    expect(screen.getByText('Layout failed')).toBeInTheDocument();
    expect(selectReturnTo(store.getState())).not.toBeNull();
  });
});
