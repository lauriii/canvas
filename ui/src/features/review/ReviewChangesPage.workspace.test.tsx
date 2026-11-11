import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { getDrupalSettings } from '@/utils/drupal-globals';

import ReviewChangesPage from './ReviewChangesPage';

// Unlike ReviewChangesPage.test.tsx, this exercises the real
// usePublishPendingChanges hook, since the workspace handling after a publish
// must hold however the review page reaches it.
const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  publishAllChanges: vi.fn(),
  invalidateWorkspacesTags: vi.fn(),
  reload: vi.fn(),
}));

vi.mock('@/app/hooks', () => ({
  useAppDispatch: () => mocks.dispatch,
}));

vi.mock('@/features/conflict/conflictUtils', () => ({
  isConflictUxEnabled: () => true,
}));

vi.mock('@/features/versionComparison/PageVersionComparison', () => ({
  PageVersionComparison: () => <div data-testid="page-version-comparison" />,
}));

vi.mock('@/services/pendingChangesApi', () => ({
  useGetAllPendingChangesQuery: () => ({
    data: {
      'canvas_page:1:en': {
        owner: { name: 'Editor', avatar: null, uri: '/user/2', id: 2 },
        entity_type: 'canvas_page',
        entity_id: '1',
        data_hash: 'hash-1',
        langcode: 'en',
        label: 'Homepage',
        updated: 1_777_000_000,
      },
    },
    isFetching: false,
    refetch: vi.fn(),
  }),
  useDiscardPendingChangeMutation: () => [vi.fn(), { isLoading: false }],
  usePublishAllPendingChangesMutation: () => [
    mocks.publishAllChanges,
    { isLoading: false },
  ],
}));

vi.mock('@/services/workspacesApi', () => ({
  workspacesApi: {
    util: {
      invalidateTags: mocks.invalidateWorkspacesTags,
    },
  },
}));

const renderReviewPage = () =>
  render(
    <Theme accentColor="blue" hasBackground={false}>
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/review/canvas_page/1',
            state: {
              selectedPointers: ['canvas_page:1:en'],
              reviewPointers: ['canvas_page:1:en'],
            },
          },
        ]}
      >
        <Routes>
          <Route
            path="/review/:entityType/:entityId"
            element={<ReviewChangesPage />}
          />
          <Route path="/editor" element={<div>Editor</div>} />
        </Routes>
      </MemoryRouter>
    </Theme>,
  );

const setStagingWorkspace = (id: string) => {
  (getDrupalSettings().canvas as any).workspaces = { stagingWorkspaceId: id };
};

const publish = async () => {
  const user = userEvent.setup();
  renderReviewPage();
  await user.click(screen.getByRole('button', { name: 'Publish all changes' }));
};

describe('ReviewChangesPage workspace handling after publishing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setStagingWorkspace('canvas_default');
    mocks.publishAllChanges.mockReturnValue({
      unwrap: vi.fn().mockResolvedValue({ message: 'ok' }),
    });
    vi.stubGlobal('location', { ...window.location, reload: mocks.reload });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (getDrupalSettings().canvas as any).workspaces;
  });

  it('reloads after publishing a named workspace, which deletes it', async () => {
    setStagingWorkspace('campaign');

    await publish();

    await waitFor(() => {
      expect(mocks.publishAllChanges).toHaveBeenCalled();
    });
    expect(mocks.reload).toHaveBeenCalledTimes(1);
  });

  it('refreshes the workspace list, without reloading, after publishing Main', async () => {
    await publish();

    expect(await screen.findByText('Editor')).toBeInTheDocument();
    expect(mocks.reload).not.toHaveBeenCalled();
    expect(mocks.invalidateWorkspacesTags).toHaveBeenCalledWith(['Workspaces']);
  });
});
