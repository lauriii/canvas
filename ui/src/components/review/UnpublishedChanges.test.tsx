import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';

import UnpublishedChanges from '@/components/review/UnpublishedChanges';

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
    },
    pendingChangesData: undefined as unknown,
    pendingChangesError: undefined as unknown,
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
  useParams: () => ({
    entityType: 'canvas_page',
    entityId: '1',
  }),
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
    data: mocks.pendingChangesData,
    error: mocks.pendingChangesError,
    refetch: mocks.refetch,
    isFetching: false,
  }),
  usePublishAllPendingChangesMutation: () => [
    mocks.publishAllChanges,
    { isLoading: false },
  ],
}));

vi.mock('@/services/preview', () => ({
  useQueuedPostPreviewMutation: () => [vi.fn(), { isLoading: false }],
  useUpdateComponentMutation: () => [vi.fn(), { isLoading: false }],
}));

describe('UnpublishedChanges', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.publishReviewProps = undefined;
    mocks.locationPathname = '/editor';
    mocks.locationSearch = '';
    mocks.locationHash = '';
    mocks.conflictUxEnabled = true;
    mocks.pendingChangesData = mocks.pendingChanges;
    mocks.pendingChangesError = undefined;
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

  it('keeps the editor when a background poll fails after a successful load', () => {
    const { rerender } = render(<UnpublishedChanges />);

    // RTK Query keeps the last successful data when a later request fails.
    mocks.pendingChangesError = {
      status: 'FETCH_ERROR',
      error: 'TypeError: Failed to fetch',
    };
    rerender(<UnpublishedChanges />);

    expect(mocks.showBoundary).not.toHaveBeenCalled();
    expect(mocks.publishReviewProps.changes).toEqual([
      { ...mocks.pendingChange, pointer: 'canvas_page:1:en' },
    ]);
  });

  it('shows the error boundary when the initial load fails', () => {
    const error = {
      status: 'FETCH_ERROR',
      error: 'TypeError: Failed to fetch',
    };
    mocks.pendingChangesData = undefined;
    mocks.pendingChangesError = error;

    render(<UnpublishedChanges />);

    expect(mocks.showBoundary).toHaveBeenCalledWith(error);
  });
});
