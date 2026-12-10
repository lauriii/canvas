import { act } from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter, Outlet, Route, Routes, useNavigate } from 'react-router';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import { pushUndo, selectUndoItem } from '@/features/ui/uiSlice';
import useNavigationListener from '@/hooks/useNavigationListener';

const Shell = () => {
  useNavigationListener();
  const navigate = useNavigate();
  return (
    <>
      <button
        type="button"
        onClick={() => navigate('/code-editor/component/card')}
      >
        Edit Card code
      </button>
      <button type="button" onClick={() => navigate('/editor/canvas_page/7')}>
        Back to Pricing
      </button>
      <button type="button" onClick={() => navigate('/pattern/footer')}>
        Footer pattern
      </button>
      <Outlet />
    </>
  );
};

describe('useNavigationListener', () => {
  // Documents what a page › Build › page round trip does to undo/redo.
  // @see useReturnTo()
  it('clears undo history on a page › code › page round trip', () => {
    const store = makeStore();
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/editor/canvas_page/7']}>
          <Routes>
            <Route element={<Shell />}>
              <Route path="/editor/:entityType/:entityId" element={null} />
              <Route
                path="/code-editor/component/:codeComponentId"
                element={null}
              />
            </Route>
          </Routes>
        </MemoryRouter>
      </Provider>,
    );
    const routeSnapshot = {
      pathname: '/editor/canvas_page/7',
      search: '',
      hash: '',
    };
    act(() => {
      store.dispatch(pushUndo({ targetSlice: 'layoutModel', routeSnapshot }));
    });
    expect(selectUndoItem(store.getState())).toBeDefined();

    act(() => screen.getByRole('button', { name: 'Edit Card code' }).click());
    act(() => screen.getByRole('button', { name: 'Back to Pricing' }).click());

    // Changes made before leaving the page can't be undone after returning.
    // They are auto-saved, so nothing is lost.
    expect(selectUndoItem(store.getState())).toBeUndefined();
  });

  // Build's breadcrumb switches patterns in one click: pattern A's history
  // must not be restored into pattern B.
  it('clears undo history when switching from one pattern to another', () => {
    const store = makeStore();
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/pattern/hero']}>
          <Routes>
            <Route element={<Shell />}>
              <Route path="/pattern/:patternId" element={null} />
            </Route>
          </Routes>
        </MemoryRouter>
      </Provider>,
    );
    act(() => {
      store.dispatch(
        pushUndo({
          targetSlice: 'layoutModel',
          routeSnapshot: { pathname: '/pattern/hero', search: '', hash: '' },
        }),
      );
    });
    expect(selectUndoItem(store.getState())).toBeDefined();

    act(() => screen.getByRole('button', { name: 'Footer pattern' }).click());

    expect(selectUndoItem(store.getState())).toBeUndefined();
  });
});
