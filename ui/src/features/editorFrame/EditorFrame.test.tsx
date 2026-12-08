import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import UndoRedo from '@/components/UndoRedo';
import EditorFrame from '@/features/editorFrame/EditorFrame';
import {
  selectPageData,
  setInitialPageData,
  setPageData,
} from '@/features/pageData/pageDataSlice';

const mocks = vi.hoisted(() => ({
  deleteNode: vi.fn(),
  copy: vi.fn(),
  paste: vi.fn(),
}));

vi.mock('@/features/layout/preview/Preview', () => ({ default: () => null }));
vi.mock('@/features/layout/preview/ViewportToolbar', () => ({
  default: () => null,
}));
vi.mock('@/features/layout/previewOverlay/PreviewOverlay', () => ({
  default: () => null,
}));
vi.mock('@/hooks/useSyncParamsToState', () => ({ default: () => {} }));
vi.mock('@/hooks/useProtectedDeleteNode', () => ({
  default: () => mocks.deleteNode,
}));
vi.mock('@/hooks/useCopyPasteComponents', () => ({
  default: () => ({
    copySelectedComponent: mocks.copy,
    pasteAfterSelectedComponent: mocks.paste,
  }),
}));

const renderPage = (search: string) => {
  const store = makeStore();
  // An edit to undo.
  store.dispatch(
    setInitialPageData({ values: { title: 'Before' }, owner: null }),
  );
  store.dispatch(setPageData({ title: 'After' }));
  render(
    <AppWrapper
      store={store}
      location={`/editor/canvas_page/1/component/abc${search}`}
      path="/editor/:entityType/:entityId/component/:componentId"
    >
      <UndoRedo />
      <EditorFrame />
    </AppWrapper>,
  );
  return store;
};

const pressEditingShortcuts = () =>
  userEvent.keyboard(
    '{Delete}{Backspace}{Control>}c{/Control}{Control>}v{/Control}{Control>}z{/Control}',
  );

describe('EditorFrame', () => {
  beforeEach(() => {
    // A dialog takes over the deletion, so the selection (and the route) stays.
    mocks.deleteNode.mockReset().mockReturnValue(true);
    mocks.copy.mockReset();
    mocks.paste.mockReset();
  });

  it('edits the selected component with keyboard shortcuts', async () => {
    const store = renderPage('');

    await pressEditingShortcuts();

    expect(mocks.deleteNode).toHaveBeenCalledWith('abc');
    expect(mocks.copy).toHaveBeenCalled();
    expect(mocks.paste).toHaveBeenCalled();
    expect(selectPageData(store.getState())).toEqual({ title: 'Before' });
  });

  it('keeps the page read-only while the brand kit is open over it', async () => {
    const store = renderPage('?task=brand-kit');

    await pressEditingShortcuts();

    expect(mocks.deleteNode).not.toHaveBeenCalled();
    expect(mocks.copy).not.toHaveBeenCalled();
    expect(mocks.paste).not.toHaveBeenCalled();
    expect(selectPageData(store.getState())).toEqual({ title: 'After' });
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled();
  });
});
