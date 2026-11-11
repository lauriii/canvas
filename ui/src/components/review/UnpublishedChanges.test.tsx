import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';

import UnpublishedChanges from '@/components/review/UnpublishedChanges';
import { getDrupalSettings } from '@/utils/drupal-globals';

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
    refetchWorkspaces: vi.fn(),
    invalidateWorkspacesTags: vi.fn(),
    reload: vi.fn(),
    workspacesData: undefined as unknown,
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

vi.mock('@/services/preview', () => ({
  useQueuedPostPreviewMutation: () => [vi.fn(), { isLoading: false }],
  useUpdateComponentMutation: () => [vi.fn(), { isLoading: false }],
}));

vi.mock('@/services/workspacesApi', () => ({
  useGetWorkspacesQuery: () => ({
    data: mocks.workspacesData,
    refetch: mocks.refetchWorkspaces,
  }),
  workspacesApi: {
    util: {
      invalidateTags: mocks.invalidateWorkspacesTags,
    },
  },
}));

const setStagingWorkspace = (id: string) => {
  (getDrupalSettings().canvas as any).workspaces = { stagingWorkspaceId: id };
};

describe('UnpublishedChanges', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.publishReviewProps = undefined;
    mocks.locationPathname = '/editor';
    mocks.locationSearch = '';
    mocks.locationHash = '';
    mocks.conflictUxEnabled = true;
    mocks.workspacesData = { data: [], activeWorkspaceId: null };
    vi.stubGlobal('location', { ...window.location, reload: mocks.reload });
    mocks.publishUnwrap.mockRejectedValue({ status: 409 });
    mocks.publishAllChanges.mockReturnValue({
      unwrap: mocks.publishUnwrap,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (getDrupalSettings().canvas as any).workspaces;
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

  it('refreshes workspaces when the review panel opens', async () => {
    mocks.locationSearch = '?reviewChanges=1';

    render(<UnpublishedChanges />);

    await waitFor(() => {
      expect(mocks.publishReviewProps.open).toBe(true);
    });
    expect(mocks.refetchWorkspaces).toHaveBeenCalled();
  });

  it('does not run publish success cleanup when publishing fails', async () => {
    render(<UnpublishedChanges />);

    await act(async () => {
      await mocks.publishReviewProps.onPublishClick();
    });

    // Publishing the whole workspace takes no argument.
    expect(mocks.publishAllChanges).toHaveBeenCalledWith();
    expect(mocks.updateLayoutQueryData).not.toHaveBeenCalled();
    expect(mocks.invalidateContentTags).not.toHaveBeenCalled();
    expect(mocks.invalidateLayoutTags).not.toHaveBeenCalled();
    expect(mocks.invalidatePageDataFormTags).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  // Asserts that the review panel lists keys matching the cached pending changes,
  // ensuring the changes reviewed match what is submitted for publishing.
  it('lists every cached pending change by its auto-save key', () => {
    render(<UnpublishedChanges />);

    expect(
      mocks.publishReviewProps.changes.map((change: any) => change.pointer),
    ).toEqual(Object.keys(mocks.pendingChanges));
  });

  it('opens the side-by-side review for a viewed change', () => {
    render(<UnpublishedChanges />);

    const viewedPageChange: UnpublishedChange = {
      ...mocks.pendingChange,
      pointer: 'canvas_page:1:en',
    };

    mocks.publishReviewProps.onViewClick(viewedPageChange);

    expect(mocks.navigate).toHaveBeenCalledWith('/review/canvas_page/1', {
      state: {
        selectedPointers: ['canvas_page:1:en'],
        reviewPointers: ['canvas_page:1:en'],
      },
    });
  });

  it('does not expose side-by-side review handlers when conflict UX is disabled', () => {
    mocks.conflictUxEnabled = false;

    render(<UnpublishedChanges />);

    expect(mocks.publishReviewProps.onViewClick).toBeUndefined();
    expect(mocks.publishReviewProps.isViewChangeAvailable).toBeUndefined();
  });

  it('invalidates the workspaces cache after a successful publish', async () => {
    mocks.publishUnwrap.mockResolvedValue({ message: 'ok' });

    render(<UnpublishedChanges />);

    await act(async () => {
      await mocks.publishReviewProps.onPublishClick();
    });

    expect(mocks.publishAllChanges).toHaveBeenCalledWith();
    expect(mocks.invalidateWorkspacesTags).toHaveBeenCalledWith(['Workspaces']);
    expect(mocks.reload).not.toHaveBeenCalled();
  });

  it('reloads after publishing a named workspace', async () => {
    mocks.publishUnwrap.mockResolvedValue({ message: 'ok' });
    setStagingWorkspace('campaign');
    mocks.workspacesData = {
      data: [
        {
          id: 'campaign',
          label: 'Campaign',
          isDefault: false,
          isActive: true,
          pendingChangesCount: 1,
          access: { delete: true, publish: true },
        },
      ],
      activeWorkspaceId: 'campaign',
    };

    render(<UnpublishedChanges />);

    await act(async () => {
      await mocks.publishReviewProps.onPublishClick();
    });

    expect(mocks.reload).toHaveBeenCalledTimes(1);
  });

  it('reloads after publishing a named workspace even if the workspace list has not loaded', async () => {
    mocks.publishUnwrap.mockResolvedValue({ message: 'ok' });
    setStagingWorkspace('campaign');
    mocks.workspacesData = undefined;

    render(<UnpublishedChanges />);

    await act(async () => {
      await mocks.publishReviewProps.onPublishClick();
    });

    expect(mocks.reload).toHaveBeenCalledTimes(1);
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
});
