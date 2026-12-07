import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { unsetActivePanel } from '@/features/ui/primaryPanelSlice';

import ReviewChangesPage from './ReviewChangesPage';

import type * as ReactModule from 'react';
import type { PendingChanges } from '@/services/pendingChangesApi';

type PageVersionComparisonMockProps = {
  entityId: string;
  entityType: string;
  draftVersionKey?: string;
  publishedVersionTitle?: string;
  newVersionTitle?: string;
  onNewEditClick?: () => void;
};

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  discardChange: vi.fn(),
  invalidateContent: vi.fn(),
  invalidateLayout: vi.fn(),
  pendingChanges: undefined as PendingChanges | undefined,
  pageComparisonProps: [] as any[],
  refetch: vi.fn(),
}));

vi.mock('@/app/hooks', () => ({
  useAppDispatch: () => mocks.dispatch,
}));

vi.mock('@/services/componentAndLayout', () => ({
  componentAndLayoutApi: {
    util: {
      invalidateTags: mocks.invalidateLayout,
    },
  },
}));

vi.mock('@/services/content', () => ({
  contentApi: {
    util: {
      invalidateTags: mocks.invalidateContent,
    },
  },
}));

vi.mock('@/features/versionComparison/PageVersionComparison', async () => {
  const React = await vi.importActual<typeof ReactModule>('react');

  return {
    PageVersionComparison: (props: PageVersionComparisonMockProps) => {
      const [mountedEntity] = React.useState(
        () => `${props.entityType}:${props.entityId}`,
      );
      const [mountedDraftVersionKey] = React.useState(
        () => props.draftVersionKey,
      );
      mocks.pageComparisonProps.push(props);
      return (
        <div data-testid="page-version-comparison">
          {props.publishedVersionTitle} / {props.newVersionTitle} /{' '}
          {mountedEntity} / {mountedDraftVersionKey}
          {props.onNewEditClick && (
            <button type="button" onClick={props.onNewEditClick}>
              Edit
            </button>
          )}
        </div>
      );
    },
  };
});

vi.mock('@/services/pendingChangesApi', () => ({
  useGetAllPendingChangesQuery: () => ({
    data: mocks.pendingChanges,
    isFetching: false,
    refetch: mocks.refetch,
  }),
  useDiscardPendingChangeMutation: () => [
    (change: unknown) => ({
      unwrap: () => mocks.discardChange(change),
    }),
    { isLoading: false },
  ],
}));

const pageChange = {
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
  label: 'Homepage',
  updated: 1_777_000_000,
};

const secondPageChange = {
  ...pageChange,
  entity_id: '2',
  data_hash: 'hash-2',
  label: 'About',
  updated: 1_777_000_100,
};

const codeComponentChange = {
  ...pageChange,
  entity_type: 'js_component',
  entity_id: 'hero',
  data_hash: 'hash-hero',
  label: 'Hero',
};

const defaultReviewState = {
  reviewPointers: ['canvas_page:1:en', 'canvas_page:2:en'],
};

// Shows where the review navigated to, including the query string.
const LocationProbe = ({ name }: { name: string }) => {
  const { search } = useLocation();
  return <div>{`${name}${search}`}</div>;
};

const ReviewPageTestApp = ({
  initialPath = '/review/canvas_page/1',
  state = defaultReviewState,
}: {
  initialPath?: string;
  state?: unknown;
}) => (
  <Theme accentColor="blue" hasBackground={false}>
    <MemoryRouter initialEntries={[{ pathname: initialPath, state }]}>
      <Routes>
        <Route path="/review" element={<ReviewChangesPage />} />
        <Route
          path="/review/:entityType/:entityId"
          element={<ReviewChangesPage />}
        />
        <Route path="/editor" element={<LocationProbe name="Editor" />} />
        <Route
          path="/editor/:entityType/:entityId"
          element={<LocationProbe name="Editor entity" />}
        />
      </Routes>
    </MemoryRouter>
  </Theme>
);

const renderReviewPage = ({
  initialPath = '/review/canvas_page/1',
  state = defaultReviewState,
}: {
  initialPath?: string;
  state?: unknown;
} = {}) =>
  render(<ReviewPageTestApp initialPath={initialPath} state={state} />);

// Clicks "Discard changes" and confirms it in the dialog.
const discardAndConfirm = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Discard changes' }));
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Discard changes',
    }),
  );
};

describe('ReviewChangesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pendingChanges = {
      'canvas_page:1:en': pageChange,
      'canvas_page:2:en': secondPageChange,
      'js_component:hero:en': codeComponentChange,
    };
    mocks.discardChange.mockResolvedValue(undefined);
    mocks.pageComparisonProps = [];
  });

  it('renders the Page comparison without a publish action', () => {
    renderReviewPage();

    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument();
    expect(screen.getByText('Homepage')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getByTestId('page-version-comparison')).toHaveTextContent(
      'Published version / New version / canvas_page:1',
    );
    expect(mocks.pageComparisonProps[0]).toEqual(
      expect.objectContaining({
        entityId: '1',
        entityType: 'canvas_page',
      }),
    );
    expect(mocks.pageComparisonProps[0]).not.toHaveProperty('onSelectVersion');
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Publish/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('closes any open primary panel when the review page loads', () => {
    renderReviewPage();

    expect(mocks.dispatch).toHaveBeenCalledWith(unsetActivePanel());
  });

  it('remounts the comparison when moving between Pages', async () => {
    const user = userEvent.setup();
    renderReviewPage();

    await user.click(screen.getByRole('button', { name: /Next/ }));

    expect(screen.getByText('About')).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByTestId('page-version-comparison')).toHaveTextContent(
      'canvas_page:2',
    );
    expect(
      screen.queryByRole('button', { name: /Next/ }),
    ).not.toBeInTheDocument();
  });

  it('returns to the origin with the publish panel open when done', async () => {
    const user = userEvent.setup();
    renderReviewPage({
      initialPath: '/review/canvas_page/2',
      state: { ...defaultReviewState, returnTo: '/editor' },
    });

    await user.click(screen.getByRole('button', { name: 'Done' }));

    expect(
      await screen.findByText('Editor?reviewChanges=1'),
    ).toBeInTheDocument();
  });

  it('goes back to the reviewed page when opened without an origin', async () => {
    const user = userEvent.setup();
    renderReviewPage({ initialPath: '/review/canvas_page/2' });

    await user.click(screen.getByRole('button', { name: 'Go back' }));

    expect(await screen.findByText('Editor entity')).toBeInTheDocument();
  });

  it('goes back to the page the review was opened from', async () => {
    const user = userEvent.setup();
    renderReviewPage({
      initialPath: '/review/canvas_page/2',
      state: { ...defaultReviewState, returnTo: '/editor' },
    });

    // Navigating within the review keeps the origin.
    await user.click(screen.getByRole('button', { name: /Previous/ }));
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Go back' }));

    expect(await screen.findByText('Editor')).toBeInTheDocument();
  });

  it('keeps the opened review snapshot until the page is reopened', () => {
    const { rerender, unmount } = renderReviewPage();

    expect(screen.getByTestId('page-version-comparison')).toHaveTextContent(
      'hash-1:1777000000',
    );

    mocks.pendingChanges = {
      'canvas_page:1:en': {
        ...pageChange,
        data_hash: 'hash-1-new',
        updated: 1_777_000_200,
      },
      'canvas_page:2:en': secondPageChange,
      'js_component:hero:en': codeComponentChange,
    };

    rerender(
      <ReviewPageTestApp
        initialPath="/review/canvas_page/1"
        state={defaultReviewState}
      />,
    );

    expect(screen.getByTestId('page-version-comparison')).toHaveTextContent(
      'hash-1:1777000000',
    );

    unmount();
    renderReviewPage();

    expect(screen.getByTestId('page-version-comparison')).toHaveTextContent(
      'hash-1-new:1777000200',
    );
  });

  it('discards the current Page and drops it from the queue', async () => {
    const user = userEvent.setup();
    renderReviewPage();

    // Nothing is discarded until the dialog is confirmed.
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('"Homepage"');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(mocks.discardChange).not.toHaveBeenCalled();

    await discardAndConfirm(user);

    await waitFor(() => {
      expect(mocks.discardChange).toHaveBeenCalledWith({
        ...pageChange,
        pointer: 'canvas_page:1:en',
      });
    });
    expect(mocks.invalidateLayout).toHaveBeenCalledWith([{ type: 'Layout' }]);
    expect(mocks.invalidateContent).toHaveBeenCalledWith([
      { type: 'Content', id: 'LIST' },
    ]);
    expect(await screen.findByText('About')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Previous/ })).toBeDisabled();
  });

  it('returns to the origin with the publish panel open after discarding the last Page', async () => {
    const user = userEvent.setup();
    renderReviewPage({
      state: { reviewPointers: ['canvas_page:1:en'], returnTo: '/editor' },
    });

    await discardAndConfirm(user);

    expect(
      await screen.findByText('Editor?reviewChanges=1'),
    ).toBeInTheDocument();
  });

  it('falls back to all non-conflicted Page changes on direct review visits', () => {
    renderReviewPage({
      initialPath: '/review',
      state: null,
    });

    expect(screen.getByText('About')).toBeInTheDocument();
    expect(screen.getByTestId('page-version-comparison')).toHaveTextContent(
      'canvas_page:2',
    );
  });
});
