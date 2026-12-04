import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import PageHistoryComparePage from './PageHistoryComparePage';

import type { PageVersionComparisonViewProps } from '@/features/versionComparison/PageVersionComparisonView';
import type {
  PageRevisionPreviewResponse,
  PageRevisionsResponse,
} from '@/services/content';

type PreviewQuery = {
  currentData?: PageRevisionPreviewResponse;
  isError?: boolean;
  error?: unknown;
};

const earlier: PageRevisionPreviewResponse = {
  html: '<main>Earlier</main>',
  revision: 9,
  created: 1_776_000_000,
  author: 'Kim',
  title: 'About',
  published: true,
  message: null,
  live: false,
};

const live: PageRevisionPreviewResponse = {
  html: '<main>Live</main>',
  revision: 40,
  created: 1_777_000_000,
  author: 'Sam',
  title: 'About us',
  published: true,
  message: null,
  live: true,
};

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  restoreRevision: vi.fn(),
  refetchHistory: vi.fn(),
  previewArgs: [] as unknown[],
  history: {} as {
    data?: PageRevisionsResponse;
    isError?: boolean;
    isFetching?: boolean;
  },
  previews: {} as Record<number, PreviewQuery>,
  view: undefined as unknown as PageVersionComparisonViewProps,
}));

vi.mock('react-router', () => ({
  useParams: () => ({
    entityType: 'canvas_page',
    entityId: '1',
    revisionId: '9',
  }),
  useNavigate: () => mocks.navigate,
}));

vi.mock('@/services/content', () => ({
  useGetPageRevisionsQuery: () => ({
    ...mocks.history,
    refetch: mocks.refetchHistory,
  }),
  useGetPageRevisionPreviewQuery: (
    arg: { revisionId: number } | symbol,
  ): PreviewQuery => {
    mocks.previewArgs.push(arg);
    return typeof arg === 'object'
      ? (mocks.previews[arg.revisionId] ?? {})
      : {};
  },
}));

vi.mock('@/features/pageHistory/useRestorePageRevision', () => ({
  useRestorePageRevision: () => ({
    restoreRevision: mocks.restoreRevision,
    isRestoring: false,
  }),
}));

// The comparison itself is tested on its own; here, only what it is given.
vi.mock('@/features/versionComparison/PageVersionComparisonView', () => ({
  PageVersionComparisonView: (props: PageVersionComparisonViewProps) => {
    mocks.view = props;
    return null;
  },
}));

const renderPage = () =>
  render(
    <Theme>
      <PageHistoryComparePage />
    </Theme>,
  );

describe('PageHistoryComparePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.previewArgs = [];
    mocks.history = {
      data: {
        revisions: [],
        hasMore: true,
        liveRevisionId: 40,
        draft: null,
        canRestore: true,
      },
    };
    mocks.previews = { 9: { currentData: earlier }, 40: { currentData: live } };
  });

  it('compares the version with the live one, wherever they are listed', () => {
    renderPage();
    // Neither is in the first listed versions.
    expect(mocks.previewArgs).toContainEqual({ entityId: '1', revisionId: 9 });
    expect(mocks.previewArgs).toContainEqual({ entityId: '1', revisionId: 40 });
    expect(mocks.view.publishedVersion).toMatchObject({
      html: earlier.html,
      loading: false,
      error: undefined,
    });
    expect(mocks.view.newVersion).toMatchObject({
      html: live.html,
      loading: false,
      error: undefined,
    });
    expect(mocks.view.newVersionTitle).toBe('Live now');
    expect(screen.getByText('About')).toBeInTheDocument();
    expect(screen.getByText(/^Kim ·/)).toBeInTheDocument();
  });

  it('calls an unpublished current version current, not live', () => {
    mocks.previews[40] = { currentData: { ...live, published: false } };
    renderPage();
    expect(mocks.view.newVersionTitle).toBe('Current version');
  });

  it('shows both versions loading', () => {
    mocks.history = {};
    mocks.previews = {};
    renderPage();
    expect(mocks.view.publishedVersion.loading).toBe(true);
    expect(mocks.view.newVersion.loading).toBe(true);
    expect(
      screen.queryByRole('button', { name: /Restore/ }),
    ).not.toBeInTheDocument();
  });

  it('says when a version could not be found or loaded', () => {
    mocks.history = { isError: true };
    mocks.previews = { 9: { isError: true, error: { status: 404 } } };
    renderPage();
    expect(mocks.view.publishedVersion).toMatchObject({
      loading: false,
      error: 'This version of the page could not be found.',
    });
    expect(mocks.view.newVersion).toMatchObject({
      loading: false,
      error: 'The current version of the page could not be loaded.',
    });
  });

  it('does not offer restoring what the page shows now', () => {
    mocks.previews[9] = { currentData: { ...earlier, live: true } };
    renderPage();
    expect(
      screen.queryByRole('button', { name: /Restore/ }),
    ).not.toBeInTheDocument();
  });

  it('offers dropping unpublished changes by restoring what the page shows now', () => {
    mocks.previews[9] = { currentData: { ...earlier, live: true } };
    mocks.history.data = {
      ...mocks.history.data!,
      draft: { updated: 1_777_100_000, author: 'Sam' },
    };
    renderPage();
    expect(
      screen.getByRole('button', { name: 'Restore this version' }),
    ).toBeInTheDocument();
  });

  it('offers restoring only to those who may', () => {
    mocks.history.data = { ...mocks.history.data!, canRestore: false };
    renderPage();
    expect(
      screen.queryByRole('button', { name: /Restore/ }),
    ).not.toBeInTheDocument();
  });

  it('restores the version after checking for unpublished changes', async () => {
    renderPage();
    await userEvent.click(
      screen.getByRole('button', { name: 'Restore this version' }),
    );
    expect(mocks.refetchHistory).toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Restore' }),
    );
    expect(mocks.restoreRevision).toHaveBeenCalledWith('1', 9);
  });
});
