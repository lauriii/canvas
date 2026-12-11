import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import {
  selectLayout,
  selectModel,
  selectUpdatePreview,
} from '@/features/layout/layoutModelSlice';

import PagePreview from './PagePreview';

const mocks = vi.hoisted(() => ({
  session: vi.fn(() => ({ statusText: 'Preview active' })),
  snapshot: vi.fn(() => ({})),
  dispatch: vi.fn(),
  headlessSettings: { frontendUrl: 'https://app.example' } as object | null,
  state: new Map<unknown, unknown>(),
  postPreview: vi.fn(),
}));
vi.mock('@/app/hooks', () => ({
  useAppDispatch: () => mocks.dispatch,
  useAppSelector: (selector: unknown) => mocks.state.get(selector),
}));
vi.mock('react-error-boundary', () => ({
  useErrorBoundary: () => ({ showBoundary: vi.fn() }),
}));
vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: () => mocks.headlessSettings,
}));
vi.mock('@/features/layout/preview/useHeadlessDraftSession', () => ({
  useHeadlessDraftSession: mocks.session,
}));
vi.mock('@/services/componentAndLayout', () => ({
  useGetPageLayoutQuery: vi.fn(),
}));
vi.mock('@/services/preview', () => ({
  useGetSnapshotPreviewQuery: mocks.snapshot,
  // A new trigger on every render, so the effect cannot rely on its identity.
  useQueuedPostPreviewMutation: () => [
    (arg: unknown) => mocks.postPreview(arg),
  ],
}));
vi.mock('@/utils/viewports', () => ({ getViewportSizes: () => [] }));

describe('read-only Headless preview', () => {
  it.each([
    [
      '/preview/canvas_page/7/full',
      '/preview/:entityType/:entityId/:width',
      undefined,
    ],
    [
      '/preview/template/node/article/7/teaser/full',
      '/preview/template/:entityType/:bundle/:entityId/:viewMode/:width',
      'teaser',
    ],
    [
      '/preview/page_variant/alternate/full',
      '/preview/:entityType/:entityId/:width',
      undefined,
    ],
  ])(
    'embeds the frontend with the selected language at %s',
    (path, route, viewMode) => {
      const preview = render(
        <MemoryRouter initialEntries={[`${path}?language=fr`]}>
          <Routes>
            <Route path={route} element={<PagePreview />} />
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.getByTitle('Page preview')).not.toHaveAttribute('srcdoc');
      expect(mocks.session).toHaveBeenLastCalledWith(
        expect.any(Object),
        expect.any(Object),
        expect.any(String),
        expect.any(String),
        undefined,
        undefined,
        { viewMode, language: 'fr' },
      );
      expect(mocks.snapshot).toHaveBeenLastCalledWith(
        expect.any(Object),
        expect.objectContaining({ skip: true }),
      );
      preview.unmount();
    },
  );
});

describe('page preview', () => {
  it('sends an edited layout once, not on every render', () => {
    mocks.headlessSettings = null;
    const layout = [{ nodeType: 'region', id: 'content', components: [] }];
    mocks.state = new Map<unknown, unknown>([
      [selectLayout, layout],
      [selectModel, {}],
      [selectUpdatePreview, true],
    ]);
    mocks.postPreview.mockResolvedValue({});
    const preview = () => (
      <MemoryRouter initialEntries={['/preview/canvas_page/7/full']}>
        <Routes>
          <Route
            path="/preview/:entityType/:entityId/:width"
            element={<PagePreview />}
          />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(preview());
    rerender(preview());
    rerender(preview());
    expect(mocks.postPreview).toHaveBeenCalledTimes(1);
    expect(mocks.postPreview).toHaveBeenCalledWith(
      expect.objectContaining({ layout, entityId: '7' }),
    );

    // A changed layout is sent again.
    mocks.state.set(selectLayout, [...layout]);
    rerender(preview());
    expect(mocks.postPreview).toHaveBeenCalledTimes(2);
  });
});
