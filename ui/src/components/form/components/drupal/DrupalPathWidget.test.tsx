import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import { resetPageDataFollowUps } from '@/app/undoGroup';
import { FieldContextProvider } from '@/components/form/contexts/FieldContext';
import {
  selectPageDataHistory,
  setPageData,
} from '@/features/pageData/pageDataSlice';
import { UndoRedoActionCreators } from '@/features/ui/uiSlice';
import { getCanvasSettings } from '@/utils/drupal-globals';

import DrupalPathWidget from './DrupalPathWidget';

import type { FieldContextValue } from '@/components/form/contexts/FieldContext';

// Render the widget without a react-hook-form context. The test provides the
// field context that writes the value to the store.
vi.mock('@/components/form/react-hook-form/withRHF', () => ({
  withRHF: (component: unknown) => component,
}));

const TITLE = 'title[0][value]';
const PATH = 'path[0][alias]';

describe('DrupalPathWidget undo and redo', () => {
  let store: ReturnType<typeof makeStore>;

  const present = () => selectPageDataHistory(store.getState()).present;
  const ui = () => store.getState().ui;
  // Alias writes that wait, like a debounced form field write, while
  // `holdWrites` is set.
  let holdWrites: boolean;
  let heldWrites: string[];
  const writeHeld = () =>
    act(() => {
      heldWrites
        .splice(0)
        .forEach((value) => store.dispatch(setPageData({ [PATH]: value })));
    });

  const renderWidget = () => {
    const triggerChange = ((event: { target: { value: string } }) => {
      if (holdWrites) {
        heldWrites.push(event.target.value);
        return;
      }
      store.dispatch(setPageData({ [PATH]: event.target.value }));
    }) as FieldContextValue['triggerChange'];
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/editor/node']}>
          <Routes>
            <Route
              path="/editor/:entityType"
              element={
                <FieldContextProvider
                  value={{
                    fieldName: PATH,
                    triggerChange,
                    triggerBlur: vi.fn(),
                  }}
                >
                  <DrupalPathWidget attributes={{ name: PATH, value: '' }} />
                </FieldContextProvider>
              }
            />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );
  };

  beforeEach(() => {
    vi.stubGlobal('transliterate', (value: string) => value);
    getCanvasSettings().entityTypeKeys = { node: { label: 'title' } };
    resetPageDataFollowUps();
    holdWrites = false;
    heldWrites = [];
    store = makeStore({
      pageData: {
        present: { [TITLE]: 'Old', [PATH]: '' },
        past: [],
        future: [],
      },
    } as Parameters<typeof makeStore>[0]);
    renderWidget();
  });

  it('keeps the alias that undo restores', () => {
    act(() => {
      store.dispatch(setPageData({ [TITLE]: 'New' }));
    });
    expect(present()[PATH]).toBe('/new');
    expect(ui().undoStack).toHaveLength(1);

    act(() => {
      store.dispatch(UndoRedoActionCreators.undo('pageData'));
    });
    expect(present()).toEqual({ [TITLE]: 'Old', [PATH]: '' });
    expect(screen.getByRole('textbox')).toHaveValue('');
    // The widget does not generate the alias again from the restored title.
    expect(ui().undoStack).toHaveLength(0);
    expect(ui().redoStack).toHaveLength(1);
  });

  it('does not generate the alias again after an undo that leaves the new title', () => {
    holdWrites = true;
    act(() => {
      store.dispatch(setPageData({ [TITLE]: 'New' }));
    });
    holdWrites = false;
    // Another field writes before the generated alias, so the alias is an
    // undo step of its own.
    act(() => {
      store.dispatch(setPageData({ status: true }));
    });
    writeHeld();
    expect(present()[PATH]).toBe('/new');
    expect(ui().undoStack).toHaveLength(3);

    act(() => {
      store.dispatch(UndoRedoActionCreators.undo('pageData'));
    });
    expect(present()).toEqual({ [TITLE]: 'New', [PATH]: '', status: true });
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(ui().undoStack).toHaveLength(2);
    expect(ui().redoStack).toHaveLength(1);

    // The next title change generates the alias again.
    act(() => {
      store.dispatch(setPageData({ [TITLE]: 'Newer' }));
    });
    expect(present()[PATH]).toBe('/newer');
  });

  it('generates the alias after an undo that restores an empty title', () => {
    act(() => {
      store.dispatch(setPageData({ [TITLE]: '' }));
    });
    act(() => {
      store.dispatch(setPageData({ [TITLE]: 'New' }));
    });
    expect(present()[PATH]).toBe('/new');

    act(() => {
      store.dispatch(UndoRedoActionCreators.undo('pageData'));
    });
    expect(present()).toEqual({ [TITLE]: '', [PATH]: '' });

    act(() => {
      store.dispatch(setPageData({ [TITLE]: 'Again' }));
    });
    expect(present()[PATH]).toBe('/again');
  });
});
