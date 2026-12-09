import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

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

describe('EditorLayout', () => {
  it('keeps the open panel on a page template', () => {
    const store = makeStore();
    store.dispatch(setActivePanel('library'));
    render(
      <MemoryRouter initialEntries={['/editor/page_variant/full']}>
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

    expect(selectActivePanel(store.getState())).toBe('library');
  });

  it.each([
    [
      'a pattern',
      '/pattern/hero',
      '/pattern/:patternId',
      EditorFrameContext.PATTERN,
      true,
    ],
    [
      'a page',
      '/editor/canvas_page/1',
      '/editor/:entityType/:entityId',
      EditorFrameContext.ENTITY,
      false,
    ],
  ])(
    'hides the right panel without a selection only where it has no Page data: %s',
    (_label, location, path, context, isHidden) => {
      render(
        <MemoryRouter initialEntries={[location]}>
          <Routes>
            <Route
              path={path}
              element={
                <Provider store={makeStore()}>
                  <EditorLayout context={context} />
                </Provider>
              }
            />
          </Routes>
        </MemoryRouter>,
      );

      const rightColumn = screen.getByTestId('canvas-editor-layout')
        .lastElementChild as HTMLElement;
      expect(rightColumn.style.width === '0px').toBe(isHidden);
    },
  );
});
