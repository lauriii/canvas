import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

import {
  selectIsInitialized,
  selectLayout,
  selectModel,
  selectUpdatePreview,
} from '@/features/layout/layoutModelSlice';
import {
  clearPreviewAfterUndoRedo,
  selectEditorFrameContext,
  selectNeedsPreviewAfterUndoRedo,
} from '@/features/ui/uiSlice';

import Preview from './Preview';

import type { ReactNode } from 'react';

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  state: new Map<unknown, unknown>(),
  postPatternPreview: vi.fn(),
}));
vi.mock('@/app/hooks', () => ({
  useAppDispatch: () => mocks.dispatch,
  useAppSelector: (selector: unknown) => mocks.state.get(selector),
}));
vi.mock('react-error-boundary', () => ({
  useErrorBoundary: () => ({ showBoundary: vi.fn() }),
}));
vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: () => null,
}));
vi.mock('@/hooks/useSyncTitle', () => ({ default: () => {} }));
vi.mock('@/utils/isAjaxing', () => ({ isAjaxing: () => false }));
vi.mock('@/services/componentAndLayout', () => ({
  useGetPageLayoutQuery: () => ({ isFetching: false }),
  usePostTemplateLayoutMutation: () => [vi.fn(), { isLoading: false }],
  usePostPatternLayoutMutation: () => [
    mocks.postPatternPreview,
    { isLoading: false },
  ],
}));
vi.mock('@/services/preview', () => ({
  selectUpdateComponentLoadingState: vi.fn(),
  useQueuedPostPreviewMutation: () => [vi.fn(), { isLoading: false }],
}));
vi.mock('@/features/layout/preview/Viewport', () => ({ default: () => null }));
vi.mock('@/features/layout/preview/PreviewDomContext', () => ({
  PreviewDomProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/features/layout/preview/PreviewGeometryContext', () => ({
  PreviewGeometryProvider: ({ children }: { children: ReactNode }) => children,
}));

const preview = () => (
  <MemoryRouter initialEntries={['/pattern/card']}>
    <Routes>
      <Route path="/pattern/:patternId" element={<Preview />} />
    </Routes>
  </MemoryRouter>
);

describe('editor preview', () => {
  it('saves an undo or redo once', () => {
    const layout = [{ nodeType: 'region', id: 'content', components: [] }];
    // The state right after an undo: updatePreview is forced to true, and the
    // undo/redo flag is set until the preview clears it.
    mocks.state = new Map<unknown, unknown>([
      [selectLayout, layout],
      [selectModel, {}],
      [selectUpdatePreview, true],
      [selectNeedsPreviewAfterUndoRedo, true],
      [selectEditorFrameContext, 'pattern'],
      [selectIsInitialized, true],
    ]);
    mocks.postPatternPreview.mockReturnValue({
      unwrap: () => Promise.resolve({}),
    });
    const { rerender } = render(preview());
    expect(mocks.dispatch).toHaveBeenCalledWith(clearPreviewAfterUndoRedo());
    expect(mocks.postPatternPreview).toHaveBeenCalledTimes(1);
    expect(mocks.postPatternPreview).toHaveBeenCalledWith(
      expect.objectContaining({ layout }),
    );

    // Clearing the flag changes nothing else, so nothing is saved again.
    mocks.state.set(selectNeedsPreviewAfterUndoRedo, false);
    rerender(preview());
    expect(mocks.postPatternPreview).toHaveBeenCalledTimes(1);

    // A later change is saved.
    const changed = [...layout];
    mocks.state.set(selectLayout, changed);
    rerender(preview());
    expect(mocks.postPatternPreview).toHaveBeenCalledTimes(2);
    expect(mocks.postPatternPreview).toHaveBeenLastCalledWith(
      expect.objectContaining({ layout: changed }),
    );

    // Another undo saves again, even with updatePreview already true.
    mocks.state.set(selectNeedsPreviewAfterUndoRedo, true);
    rerender(preview());
    expect(mocks.postPatternPreview).toHaveBeenCalledTimes(3);
  });
});
