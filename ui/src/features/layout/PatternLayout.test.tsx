import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import PatternLayout from '@/features/layout/PatternLayout';
import {
  selectPreviewHtml,
  setHtml,
} from '@/features/pagePreview/previewSlice';
import { selectUndoItem, setSelection } from '@/features/ui/uiSlice';
import { renderWithProviders } from '@/utils/test-utils';

import { setLayoutModel } from './layoutModelSlice';

import type { LayoutApiResponse } from '@/services/componentAndLayout';

const queryMocks = vi.hoisted(() => ({
  patternLayout: vi.fn(),
  refetch: vi.fn(),
  params: { patternId: 'hero' } as Record<string, string>,
  navigate: vi.fn(),
}));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPatternLayoutQuery: queryMocks.patternLayout,
}));

vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useParams: () => queryMocks.params,
  useNavigate: () => queryMocks.navigate,
  useLocation: () => ({
    pathname: Object.entries(queryMocks.params)
      .map(([key, value]) =>
        key === 'patternId' ? `/pattern/${value}` : `/component/${value}`,
      )
      .join(''),
    search: '',
    hash: '',
    state: undefined,
  }),
}));

vi.mock('react-error-boundary', () => ({
  useErrorBoundary: () => ({ showBoundary: vi.fn(), resetBoundary: vi.fn() }),
}));

const emptyLayout = { layout: [], model: {} } as unknown as LayoutApiResponse;

const heroLayout = {
  ...emptyLayout,
  layout: [
    {
      nodeType: 'region',
      id: 'content',
      name: 'Content',
      components: [
        { nodeType: 'component', uuid: 'hero', type: 'sdc.x', slots: [] },
      ],
    },
  ],
} as LayoutApiResponse;

const queryResult = (data: LayoutApiResponse) => ({
  data,
  currentData: data,
  // The system time is frozen, so the response counts as requested after the
  // pattern was opened.
  fulfilledTimeStamp: Date.now(),
  error: undefined,
  isError: false,
  isFetching: false,
  refetch: queryMocks.refetch,
});

describe('PatternLayout', () => {
  beforeEach(() => {
    queryMocks.patternLayout.mockReset();
    queryMocks.navigate.mockReset();
    queryMocks.params = { patternId: 'hero' };
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts over when another pattern is opened', () => {
    queryMocks.patternLayout.mockReturnValue(queryResult(emptyLayout));
    const { store, rerender } = renderWithProviders(<PatternLayout />);
    store.dispatch(
      setLayoutModel({ layout: [], model: {}, updatePreview: false }),
    );
    store.dispatch(setSelection({ items: ['inner-heading'] }));
    expect(selectUndoItem(store.getState())).toBeDefined();

    // Opening another pattern without a component in the route keeps nothing
    // of the previous pattern selected, even a node with the same UUID.
    queryMocks.params = { patternId: 'heading' };
    rerender(<PatternLayout />);
    expect(store.getState().layoutModel.present.isInitialized).toBe(true);
    // Undoing would autosave the previous pattern's tree to this one.
    expect(store.getState().layoutModel.past).toHaveLength(0);
    expect(selectUndoItem(store.getState())).toBeUndefined();
    expect(store.getState().ui.selection.items).toEqual([]);
  });

  it('shows nothing of the previous pattern while the next one loads', () => {
    queryMocks.patternLayout.mockReturnValue(queryResult(heroLayout));
    const { store, rerender } = renderWithProviders(<PatternLayout />);
    store.dispatch(setHtml('<p>Hero</p>'));
    expect(store.getState().layoutModel.present.layout).not.toEqual([]);

    queryMocks.patternLayout.mockReturnValue({
      ...queryMocks.patternLayout(),
      isFetching: true,
    });
    queryMocks.params = { patternId: 'heading' };
    rerender(<PatternLayout />);
    const { present } = store.getState().layoutModel;
    expect(present.isInitialized).toBe(false);
    // Edits to a tree shown now would not be saved.
    expect(present.layout).toEqual([]);
    expect(selectPreviewHtml(store.getState())).not.toContain('Hero');
  });

  it('selects the component named in the route', () => {
    queryMocks.params = { patternId: 'heading', componentId: 'hero' };
    queryMocks.patternLayout.mockReturnValue(queryResult(heroLayout));
    const { store } = renderWithProviders(<PatternLayout />);
    expect(store.getState().ui.selection.items).toEqual(['hero']);
    expect(queryMocks.navigate).not.toHaveBeenCalled();
  });

  it('drops a component that is not in the layout from the route', () => {
    queryMocks.params = { patternId: 'heading', componentId: 'removed' };
    queryMocks.patternLayout.mockReturnValue(queryResult(heroLayout));
    const { store } = renderWithProviders(<PatternLayout />);
    expect(store.getState().ui.selection.items).toEqual([]);
    expect(queryMocks.navigate).toHaveBeenCalledExactlyOnceWith(
      { pathname: '/pattern/heading', search: '', hash: '' },
      { replace: true },
    );
  });

  it('ignores a cached response that predates opening the pattern', () => {
    queryMocks.patternLayout.mockReturnValue({
      ...queryResult(emptyLayout),
      fulfilledTimeStamp: Date.now() - 1,
    });
    const { store } = renderWithProviders(<PatternLayout />);
    expect(store.getState().layoutModel.present.isInitialized).toBe(false);
  });
});
