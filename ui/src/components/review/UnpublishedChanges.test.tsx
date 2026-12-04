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
    locationState: undefined as unknown,
    conflictUxEnabled: true,
    invalidateBrandKitTags: vi.fn(),
    invalidateContentTags: vi.fn(),
    invalidateLayoutTags: vi.fn(),
    invalidatePageDataFormTags: vi.fn(),
    updateLayoutQueryData: vi.fn(),
    refetchWorkspaces: vi.fn(),
    transitionStatus: vi.fn(),
    schedulePublish: vi.fn(),
    unschedulePublish: vi.fn(),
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
    state: mocks.locationState,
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

vi.mock('@/components/workspaces/utils', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isWorkspaceWorkflowsEnabled: () => true,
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
  useTransitionWorkspaceStatusMutation: () => [
    mocks.transitionStatus,
    { isLoading: false },
  ],
  useScheduleWorkspacePublishMutation: () => [
    mocks.schedulePublish,
    { isLoading: false },
  ],
  useUnscheduleWorkspacePublishMutation: () => [
    mocks.unschedulePublish,
    { isLoading: false },
  ],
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
    mocks.locationState = undefined;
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

  it.each([
    ['/editor/canvas_page/5', undefined, '/editor/canvas_page/5'],
    // Opened from the review page itself: the origin is kept.
    ['/review/canvas_page/2', { returnTo: '/editor/x' }, '/editor/x'],
  ])(
    'compares a Page from %s, queueing every Page change',
    (pathname, state, returnTo) => {
      mocks.locationPathname = pathname;
      mocks.locationState = state;
      render(<UnpublishedChanges />);

      const viewedPageChange: UnpublishedChange = {
        ...mocks.pendingChange,
        pointer: 'canvas_page:1:en',
      };

      mocks.publishReviewProps.onViewClick(viewedPageChange);

      expect(mocks.navigate).toHaveBeenCalledWith('/review/canvas_page/1', {
        state: { reviewPointers: ['canvas_page:1:en'], returnTo },
      });
    },
  );

  it('exposes the comparison handlers when conflict UX is disabled', () => {
    mocks.conflictUxEnabled = false;

    render(<UnpublishedChanges />);

    expect(mocks.publishReviewProps.onViewClick).toBeDefined();
    expect(mocks.publishReviewProps.isViewChangeAvailable).toBeDefined();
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

  it('keeps a published named workspace active, without reloading', async () => {
    mocks.publishUnwrap.mockResolvedValue({ message: 'ok' });
    setStagingWorkspace('campaign');

    render(<UnpublishedChanges />);

    await act(async () => {
      await mocks.publishReviewProps.onPublishClick();
    });

    expect(mocks.invalidateWorkspacesTags).toHaveBeenCalledWith(['Workspaces']);
    expect(mocks.reload).not.toHaveBeenCalled();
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

  describe('refused review requests', () => {
    const activeWorkspace = {
      id: 'campaign',
      label: 'Campaign',
      isActive: true,
    };

    beforeEach(() => {
      mocks.workspacesData = {
        data: [activeWorkspace],
        activeWorkspaceId: 'campaign',
      };
    });

    const refuse = (mock: ReturnType<typeof vi.fn>, status: number) =>
      mock.mockReturnValue({
        unwrap: () => Promise.reject({ status, data: { errors: [] } }),
      });

    const requests = {
      status: () => mocks.publishReviewProps.onTransitionStatus('approve'),
      schedule: () => mocks.publishReviewProps.onSchedulePublish(2_000_000_000),
      unschedule: () => mocks.publishReviewProps.onCancelSchedule(),
    } as const;
    const mockFor = {
      status: () => mocks.transitionStatus,
      schedule: () => mocks.schedulePublish,
      unschedule: () => mocks.unschedulePublish,
    } as const;

    it.each(['status', 'schedule', 'unschedule'] as const)(
      'shows a neutral notice when the %s request hits a stale state (409)',
      async (request) => {
        render(<UnpublishedChanges />);
        refuse(mockFor[request](), 409);

        await act(async () => {
          await requests[request]();
        });

        expect(mocks.publishReviewProps.reviewNotice).toMatchObject({
          tone: 'info',
        });
        expect(mocks.publishReviewProps.reviewNotice.message).toMatch(
          /changed/i,
        );
      },
    );

    it('resolves false so the schedule dialog stays open', async () => {
      render(<UnpublishedChanges />);
      refuse(mocks.schedulePublish, 409);

      let scheduled: unknown;
      await act(async () => {
        scheduled = await requests.schedule();
      });

      expect(scheduled).toBe(false);
      expect(mocks.publishReviewProps.reviewNotice.tone).toBe('info');
    });

    it('resolves true when the schedule is accepted, with no notice', async () => {
      render(<UnpublishedChanges />);
      mocks.schedulePublish.mockReturnValue({
        unwrap: () => Promise.resolve({}),
      });

      let scheduled: unknown;
      await act(async () => {
        scheduled = await requests.schedule();
      });

      expect(scheduled).toBe(true);
      expect(mocks.publishReviewProps.reviewNotice).toBeUndefined();
    });

    it('explains a past time (400)', async () => {
      render(<UnpublishedChanges />);
      refuse(mocks.schedulePublish, 400);

      await act(async () => {
        await requests.schedule();
      });

      expect(mocks.publishReviewProps.reviewNotice).toEqual({
        tone: 'error',
        message: 'Choose a time in the future.',
      });
    });

    it('shows a general error for a missing permission (403)', async () => {
      render(<UnpublishedChanges />);
      refuse(mocks.transitionStatus, 403);

      await act(async () => {
        await requests.status();
      });

      expect(mocks.publishReviewProps.reviewNotice).toMatchObject({
        tone: 'error',
      });
      expect(mocks.publishReviewProps.reviewNotice.message).toBeTruthy();
    });

    it.each(['status', 'schedule', 'unschedule'] as const)(
      'tells the user a deleted workspace is gone, then reloads (%s, 404)',
      async (request) => {
        render(<UnpublishedChanges />);
        refuse(mockFor[request](), 404);

        await act(async () => {
          await requests[request]();
        });

        expect(mocks.publishReviewProps.reviewNotice).toMatchObject({
          message: 'This workspace was deleted. Reloading...',
        });
        expect(mocks.reload).toHaveBeenCalled();
      },
    );
  });
});
