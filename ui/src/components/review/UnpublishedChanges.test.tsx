import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';

import UnpublishedChanges from '@/components/review/UnpublishedChanges';
import { setInitialized } from '@/features/layout/layoutModelSlice';
import { clearSelection, UndoRedoActionCreators } from '@/features/ui/uiSlice';

import type { PendingChanges } from '@/services/pendingChangesApi';
import type { UnpublishedChange } from '@/types/Review';

const mocks = vi.hoisted(() => {
  const pendingChange = {
    owner: {
      name: 'Editor',
      avatar: null,
      uri: '/user/2',
      id: 2,
    },
    entity_type: 'canvas_page',
    entity_id: '1',
    data_hash: 'hash-1',
    langcode: 'en',
    label: 'Page 1',
    updated: 1_777_000_000,
  };

  return {
    pendingChange,
    pendingChanges: {
      'canvas_page:1:en': pendingChange,
    } as Record<string, typeof pendingChange>,
    patterns: {} as Record<string, { synced: boolean }> | undefined,
    isPatternsError: false,
    refetchPatterns: vi.fn(),
    params: {} as Record<string, string | undefined>,
    dispatch: vi.fn(),
    publishReviewProps: undefined as any,
    publishUnwrap: vi.fn(),
    publishAllChanges: vi.fn(),
    discardChange: vi.fn(),
    refetch: vi.fn(),
    showBoundary: vi.fn(),
    navigate: vi.fn(),
    locationPathname: '/editor',
    locationSearch: '',
    locationHash: '',
    conflictUxEnabled: true,
    invalidateBrandKitTags: vi.fn(),
    invalidateContentTags: vi.fn(),
    invalidateLayoutTags: vi.fn(),
    invalidatePageDataFormTags: vi.fn(),
    updateLayoutQueryData: vi.fn(),
  };
});

vi.mock('react-error-boundary', () => ({
  useErrorBoundary: () => ({
    showBoundary: mocks.showBoundary,
  }),
}));

vi.mock('react-router', () => ({
  useParams: () => mocks.params,
  useLocation: () => ({
    pathname: mocks.locationPathname,
    search: mocks.locationSearch,
    hash: mocks.locationHash,
  }),
  useNavigate: () => mocks.navigate,
}));

vi.mock('@/app/hooks', async () => {
  const { initialState: uiInitialState } = await vi.importActual<{
    initialState: unknown;
  }>('@/features/ui/uiSlice');

  return {
    useAppDispatch: () => mocks.dispatch,
    useAppSelector: (selector: (state: any) => unknown) =>
      selector({
        publishReview: {
          previousPendingChanges: undefined,
          conflicts: undefined,
          errors: undefined,
          autoSavesHash: {},
          clientInstanceId: 'test-client-instance',
        },
        pageData: {
          present: {
            changed: 1_777_000_000,
          },
        },
        ui: uiInitialState,
      }),
  };
});

vi.mock('@/components/review/PublishReview', () => ({
  default: (props: any) => {
    mocks.publishReviewProps = props;
    return <div data-testid="publish-review" />;
  },
}));

vi.mock('@/features/conflict/conflictUtils', () => ({
  isConflictUxEnabled: () => mocks.conflictUxEnabled,
}));

vi.mock('@/services/brandKit', () => ({
  brandKitApi: {
    util: {
      invalidateTags: mocks.invalidateBrandKitTags,
    },
  },
}));

vi.mock('@/services/componentAndLayout', () => ({
  componentAndLayoutApi: {
    util: {
      invalidateTags: mocks.invalidateLayoutTags,
      updateQueryData: mocks.updateLayoutQueryData,
    },
  },
}));

vi.mock('@/services/content', () => ({
  contentApi: {
    util: {
      invalidateTags: mocks.invalidateContentTags,
    },
  },
  useGetContentListQuery: () => ({
    data: { items: [] },
  }),
}));

vi.mock('@/services/pageDataForm', () => ({
  pageDataFormApi: {
    util: {
      invalidateTags: mocks.invalidatePageDataFormTags,
    },
  },
}));

vi.mock('@/services/pendingChangesApi', () => ({
  useDiscardPendingChangeMutation: () => [
    mocks.discardChange,
    { isLoading: false },
  ],
  useGetAllPendingChangesQuery: () => ({
    data: mocks.pendingChanges,
    error: undefined,
    refetch: mocks.refetch,
    isFetching: false,
  }),
  usePublishAllPendingChangesMutation: () => [
    mocks.publishAllChanges,
    { isLoading: false },
  ],
}));

vi.mock('@/services/patterns', () => ({
  useGetPatternsQuery: () => ({
    data: mocks.patterns,
    isError: mocks.isPatternsError,
    refetch: mocks.refetchPatterns,
  }),
}));

vi.mock('@/services/preview', () => ({
  useQueuedPostPreviewMutation: () => [vi.fn(), { isLoading: false }],
  useUpdateComponentMutation: () => [vi.fn(), { isLoading: false }],
}));

describe('UnpublishedChanges', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = { entityType: 'canvas_page', entityId: '1' };
    mocks.publishReviewProps = undefined;
    mocks.locationPathname = '/editor';
    mocks.locationSearch = '';
    mocks.locationHash = '';
    mocks.conflictUxEnabled = true;
    mocks.pendingChanges = { 'canvas_page:1:en': mocks.pendingChange };
    mocks.patterns = {};
    mocks.isPatternsError = false;
    mocks.publishUnwrap.mockRejectedValue({ status: 409 });
    mocks.publishAllChanges.mockReturnValue({
      unwrap: mocks.publishUnwrap,
    });
  });

  it('opens the review panel from the reviewChanges query and removes the query', async () => {
    mocks.locationSearch = '?reviewChanges=1';

    render(<UnpublishedChanges />);

    await waitFor(() => {
      expect(mocks.publishReviewProps.open).toBe(true);
    });
    expect(mocks.refetch).toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledWith(
      {
        pathname: '/editor',
        search: '',
        hash: '',
      },
      { replace: true },
    );
  });

  it('does not run publish success cleanup when publishing fails', async () => {
    render(<UnpublishedChanges />);

    const selectedChange: UnpublishedChange = {
      ...mocks.pendingChange,
      pointer: 'canvas_page:1:en',
    };

    await act(async () => {
      await mocks.publishReviewProps.onPublishClick([selectedChange]);
    });

    expect(mocks.publishAllChanges).toHaveBeenCalledWith({
      'canvas_page:1:en': {
        ...mocks.pendingChange,
      },
    } satisfies PendingChanges);
    expect(mocks.updateLayoutQueryData).not.toHaveBeenCalled();
    expect(mocks.invalidateContentTags).not.toHaveBeenCalled();
    expect(mocks.invalidateLayoutTags).not.toHaveBeenCalled();
    expect(mocks.invalidatePageDataFormTags).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('opens review with selected and reviewable pending change pointers', () => {
    render(<UnpublishedChanges />);

    const selectedPageChange: UnpublishedChange = {
      ...mocks.pendingChange,
      pointer: 'canvas_page:1:en',
    };
    const selectedCodeComponentChange: UnpublishedChange = {
      ...mocks.pendingChange,
      pointer: 'js_component:hero:en',
      entity_type: 'js_component',
      entity_id: 'hero',
      label: 'Hero',
    };

    mocks.publishReviewProps.onReviewSelectedChanges([
      selectedPageChange,
      selectedCodeComponentChange,
    ]);

    expect(mocks.navigate).toHaveBeenCalledWith('/review/canvas_page/1', {
      state: {
        selectedPointers: ['canvas_page:1:en', 'js_component:hero:en'],
        reviewPointers: ['canvas_page:1:en'],
      },
    });
  });

  const addPatternChange = (id: string) => {
    mocks.pendingChanges[`pattern:${id}:en`] = {
      ...mocks.pendingChange,
      entity_type: 'pattern',
      entity_id: id,
    };
  };
  const listedPointers = () =>
    mocks.publishReviewProps.changes.map(
      (change: UnpublishedChange) => change.pointer,
    );

  it('marks a change to a synced pattern as a component change', () => {
    mocks.patterns = {
      card: { synced: true },
      hero: { synced: false },
    };
    addPatternChange('card');
    addPatternChange('hero');
    render(<UnpublishedChanges />);

    const isComponent = Object.fromEntries(
      mocks.publishReviewProps.changes.map((change: UnpublishedChange) => [
        change.pointer,
        change.isComponent,
      ]),
    );
    expect(isComponent).toEqual({
      'canvas_page:1:en': false,
      'pattern:card:en': true,
      'pattern:hero:en': false,
    });
  });

  // A change to a component would otherwise be listed under Patterns.
  it('lists no pattern change until the patterns load', () => {
    mocks.patterns = undefined;
    addPatternChange('card');
    const { rerender } = render(<UnpublishedChanges />);

    expect(listedPointers()).toEqual(['canvas_page:1:en']);
    expect(mocks.publishReviewProps.isFetching).toBe(true);
    // The button still counts it, so the count does not change on load.
    expect(mocks.publishReviewProps.changeCount).toBe(2);

    mocks.patterns = { card: { synced: true } };
    rerender(<UnpublishedChanges />);
    expect(mocks.publishReviewProps.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          pointer: 'pattern:card:en',
          isComponent: true,
        }),
      ]),
    );
    expect(mocks.publishReviewProps.isFetching).toBe(false);
    expect(mocks.publishReviewProps.changeCount).toBeUndefined();
  });

  it('lists no pattern change when the patterns fail to load', () => {
    mocks.patterns = undefined;
    mocks.isPatternsError = true;
    addPatternChange('card');
    render(<UnpublishedChanges />);

    expect(listedPointers()).toEqual(['canvas_page:1:en']);
    expect(mocks.publishReviewProps.isFetching).toBe(false);

    // Opening Review loads the patterns again.
    act(() => {
      mocks.publishReviewProps.onOpenChangeCallback(true);
    });
    expect(mocks.refetchPatterns).toHaveBeenCalled();
  });

  it('does not expose side-by-side review handlers when conflict UX is disabled', () => {
    mocks.conflictUxEnabled = false;

    render(<UnpublishedChanges />);

    expect(mocks.publishReviewProps.onReviewSelectedChanges).toBeUndefined();
    expect(mocks.publishReviewProps.onViewClick).toBeUndefined();
    expect(mocks.publishReviewProps.isViewChangeAvailable).toBeUndefined();
  });

  it('refreshes the current page data form after publishing', async () => {
    mocks.publishUnwrap.mockResolvedValue({ message: 'Published' });
    render(<UnpublishedChanges />);

    const selectedChange: UnpublishedChange = {
      ...mocks.pendingChange,
      entity_id: 1,
      pointer: 'canvas_page:1:en',
    };

    await act(async () => {
      await mocks.publishReviewProps.onPublishClick([selectedChange]);
    });

    expect(mocks.invalidatePageDataFormTags).toHaveBeenCalledWith([
      { type: 'PageDataForm', id: 'FORM' },
    ]);
  });
  it.each([
    {
      route: 'page',
      params: { entityType: 'canvas_page', entityId: '1' },
      change: { entity_type: 'canvas_page', entity_id: 1 },
    },
    {
      route: 'component',
      params: { patternId: 'card' },
      change: { entity_type: 'pattern', entity_id: 'card' },
    },
    {
      route: 'template',
      params: {
        entityType: 'node',
        bundle: 'article',
        viewMode: 'full',
        previewEntityId: '3',
      },
      change: {
        entity_type: 'content_template',
        entity_id: 'node.article.full',
      },
    },
  ])(
    'reloads the open $route editor when its changes are discarded',
    async ({ params, change }) => {
      mocks.params = params;
      mocks.discardChange.mockReturnValue({
        unwrap: () => Promise.resolve({}),
      });
      render(<UnpublishedChanges />);

      await act(async () => {
        await mocks.publishReviewProps.onDiscardClick({
          ...mocks.pendingChange,
          ...change,
          pointer: `${change.entity_type}:${change.entity_id}:en`,
        });
      });

      expect(mocks.dispatch).toHaveBeenCalledWith(setInitialized(false));
      expect(mocks.dispatch).toHaveBeenCalledWith(clearSelection());
      expect(mocks.dispatch).toHaveBeenCalledWith(
        UndoRedoActionCreators.clearHistory('layoutModel'),
      );
    },
  );

  it('keeps the open editor when changes to another entity are discarded', async () => {
    mocks.params = { patternId: 'card' };
    mocks.discardChange.mockReturnValue({
      unwrap: () => Promise.resolve({}),
    });
    render(<UnpublishedChanges />);

    await act(async () => {
      await mocks.publishReviewProps.onDiscardClick({
        ...mocks.pendingChange,
        entity_type: 'pattern',
        entity_id: 'hero',
        pointer: 'pattern:hero:en',
      });
    });

    expect(mocks.dispatch).not.toHaveBeenCalledWith(setInitialized(false));
    expect(mocks.dispatch).not.toHaveBeenCalledWith(
      UndoRedoActionCreators.clearHistory('layoutModel'),
    );
  });
});
