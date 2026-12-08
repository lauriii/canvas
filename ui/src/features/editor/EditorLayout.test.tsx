import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

import { makeStore } from '@/app/store';
import EditorLayout from '@/features/editor/EditorLayout';
import {
  selectActivePanel,
  setActivePanel,
} from '@/features/ui/primaryPanelSlice';
import { EditorFrameContext } from '@/features/ui/uiSlice';

vi.mock('@/features/editor/Editor', () => ({ default: () => null }));
vi.mock('@/components/panel/ContextualPanel', () => ({ default: () => null }));
vi.mock('@/hooks/useReturnableLocation', () => ({ default: () => {} }));

const renderOnPageTemplate = (state?: unknown) => {
  const store = makeStore();
  store.dispatch(setActivePanel('library'));
  render(
    <MemoryRouter
      initialEntries={[{ pathname: '/editor/page_variant/full', state }]}
    >
      <Routes>
        <Route
          path="/editor/:entityType/:entityId"
          element={
            <Provider store={store}>
              <EditorLayout context={EditorFrameContext.ENTITY} />
            </Provider>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  return store;
};

describe('EditorLayout', () => {
  it('opens the Templates panel on a page template', () => {
    const store = renderOnPageTemplate();

    expect(selectActivePanel(store.getState())).toBe('templates');
  });

  it('keeps the open panel when the navigation says so', () => {
    const store = renderOnPageTemplate({ canvasKeepPanel: true });

    expect(selectActivePanel(store.getState())).toBe('library');
  });
});
