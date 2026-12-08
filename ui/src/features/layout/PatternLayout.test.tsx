import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import PatternLayout from '@/features/layout/PatternLayout';
import {
  selectPreviewHtml,
  setHtml,
} from '@/features/pagePreview/previewSlice';
import { selectUndoItem, setSelection } from '@/features/ui/uiSlice';
import { renderWithProviders } from '@/utils/test-utils';

import { setLayoutModel } from './layoutModelSlice';

import type { ComponentModels } from '@/features/layout/layoutModelSlice';
import type { LayoutApiResponse } from '@/services/componentAndLayout';

const queryMocks = vi.hoisted(() => ({
  patternLayout: vi.fn(),
  refetch: vi.fn(),
  params: { patternId: 'hero' } as Record<string, string>,
  // The editor path a synced pattern is edited at.
  prefix: 'component',
  state: undefined as unknown,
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
        key === 'patternId'
          ? `/${queryMocks.prefix}/${value}`
          : `/component/${value}`,
      )
      .join(''),
    search: '',
    hash: '',
    state: queryMocks.state,
  }),
}));

vi.mock('react-error-boundary', () => ({
  useErrorBoundary: () => ({ showBoundary: vi.fn(), resetBoundary: vi.fn() }),
}));

const response = (synced: boolean) =>
  ({
    layout: [],
    model: {},
    component: { synced, props: [], required: [], slots: [] },
  }) as unknown as LayoutApiResponse;

const heroLayout = {
  ...response(true),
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
    queryMocks.prefix = 'component';
    queryMocks.state = undefined;
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts over when another pattern is opened', () => {
    queryMocks.patternLayout.mockReturnValue(queryResult(response(true)));
    const { store, rerender } = renderWithProviders(<PatternLayout />);
    store.dispatch(
      setLayoutModel({ layout: [], model: {}, updatePreview: false }),
    );
    store.dispatch(setSelection({ items: ['inner-heading'] }));
    expect(selectUndoItem(store.getState())).toBeDefined();

    // Creating a component from a node of the open one keeps the node's UUID
    // and opens the new component without a component in the route.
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
    expect(present.noCodeComponent).toBeUndefined();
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
      { pathname: '/component/heading', search: '', hash: '' },
      { replace: true },
    );
  });

  it('ignores a cached response that predates opening the pattern', () => {
    queryMocks.patternLayout.mockReturnValue({
      ...queryResult(response(true)),
      fulfilledTimeStamp: Date.now() - 1,
    });
    const { store } = renderWithProviders(<PatternLayout />);
    expect(store.getState().layoutModel.present.isInitialized).toBe(false);
  });

  it('switches the open pattern to a component once it is converted', () => {
    queryMocks.prefix = 'pattern';
    queryMocks.patternLayout.mockReturnValue(queryResult(response(false)));
    const { store, rerender } = renderWithProviders(<PatternLayout />);
    expect(store.getState().layoutModel.present.isInitialized).toBe(true);
    expect(
      store.getState().layoutModel.present.noCodeComponent,
    ).toBeUndefined();

    // Undo history skips changes to a layout with an empty model, so the
    // second change is the one that is recorded.
    const models: ComponentModels[] = [
      { a: { resolved: {} } },
      { a: { resolved: {} }, b: { resolved: {} } },
    ];
    for (const model of models) {
      store.dispatch(
        setLayoutModel({ layout: [], model, updatePreview: false }),
      );
    }
    expect(store.getState().layoutModel.past).not.toHaveLength(0);

    // Converting the pattern invalidates its layout, which is fetched again.
    queryMocks.patternLayout.mockReturnValue(queryResult(response(true)));
    rerender(<PatternLayout />);
    expect(store.getState().layoutModel.present.noCodeComponent).toEqual({
      props: {},
      required: [],
      slots: {},
    });
    // The pattern's undo history would restore a state without the component.
    expect(store.getState().layoutModel.past).toHaveLength(0);
    expect(queryMocks.navigate).toHaveBeenCalledExactlyOnceWith(
      { pathname: '/component/hero', search: '', hash: '' },
      { replace: true, state: undefined },
    );
  });

  it('moves a pattern link to a component to the component editor path', () => {
    queryMocks.prefix = 'pattern';
    queryMocks.state = { focusSlotId: 'body' };
    queryMocks.params = { patternId: 'heading', componentId: 'hero' };
    queryMocks.patternLayout.mockReturnValue(queryResult(heroLayout));
    const { store } = renderWithProviders(<PatternLayout />);
    expect(store.getState().ui.selection.items).toEqual(['hero']);
    expect(queryMocks.navigate).toHaveBeenCalledExactlyOnceWith(
      { pathname: '/component/heading/component/hero', search: '', hash: '' },
      { replace: true, state: { focusSlotId: 'body' } },
    );
  });

  it('moves a component link to a pattern to the pattern editor path', () => {
    queryMocks.patternLayout.mockReturnValue(queryResult(response(false)));
    renderWithProviders(<PatternLayout />);
    expect(queryMocks.navigate).toHaveBeenCalledExactlyOnceWith(
      { pathname: '/pattern/hero', search: '', hash: '' },
      { replace: true, state: undefined },
    );
  });

  it('keeps the path until the response for the open pattern loads', () => {
    queryMocks.prefix = 'pattern';
    queryMocks.patternLayout.mockReturnValue({
      ...queryResult(response(true)),
      // The response cached by an earlier visit predates a conversion.
      fulfilledTimeStamp: Date.now() - 1,
    });
    renderWithProviders(<PatternLayout />);
    expect(queryMocks.navigate).not.toHaveBeenCalled();
  });
});
