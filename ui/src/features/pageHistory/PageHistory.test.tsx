import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import PageHistory from './PageHistory';

import type { PageRevision, PageRevisionsResponse } from '@/services/content';

const live: PageRevision = {
  id: 12,
  created: 1_777_000_000,
  author: 'Kim',
  message: null,
  title: 'About us',
  published: true,
  live: true,
  event: 'published',
};

const earlier: PageRevision = {
  id: 9,
  created: 1_776_000_000,
  author: null,
  message: 'Spring campaign',
  title: 'About',
  published: true,
  live: false,
  event: 'published',
};

const oldest: PageRevision = {
  id: 3,
  created: 1_775_000_000,
  author: 'Sam',
  message: null,
  title: 'About',
  published: true,
  // A later page marks its newest default revision, which is not live now.
  live: true,
  event: 'published',
};

const mocks = vi.hoisted(() => ({
  onCompare: vi.fn(),
  onRestore: vi.fn(),
  loadOlder: vi.fn(),
  isLoading: false,
  isLoadingMore: false,
  // The same object on every render, as RTK Query returns it.
  data: undefined as unknown as PageRevisionsResponse,
}));

vi.mock('@/services/content', () => ({
  useGetPageRevisionsQuery: () => ({
    isLoading: mocks.isLoading,
    isError: false,
    data: mocks.data,
  }),
  useLazyGetPageRevisionsQuery: () => [
    mocks.loadOlder,
    { isFetching: mocks.isLoadingMore },
  ],
}));

const renderList = () =>
  render(
    <Theme>
      <PageHistory
        entityId="1"
        onCompare={mocks.onCompare}
        onRestore={mocks.onRestore}
      />
    </Theme>,
  );

const rows = () =>
  within(screen.getByRole('list', { name: 'Versions' })).getAllByRole(
    'listitem',
  );

describe('PageHistory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isLoading = false;
    mocks.isLoadingMore = false;
    mocks.data = {
      canRestore: true,
      draft: null,
      hasMore: false,
      liveRevisionId: 12,
      revisions: [live, earlier],
    };
  });

  it('lists the unpublished changes above the live version', () => {
    mocks.data = {
      ...mocks.data,
      draft: { updated: 1_777_100_000, author: 'Sam' },
    };
    renderList();
    const [draft, current] = rows();
    expect(within(draft).getByText('Changed')).toBeInTheDocument();
    expect(within(draft).getByText('Edited by Sam')).toBeInTheDocument();
    expect(within(draft).queryByRole('button')).not.toBeInTheDocument();
    expect(within(current).getByText('Live')).toBeInTheDocument();
  });

  it('shows rows shaped like versions while they load', () => {
    mocks.isLoading = true;
    renderList();
    expect(
      screen.getByRole('list', { name: 'Loading versions' }),
    ).toHaveAttribute('aria-busy', 'true');
  });

  it('lists versions, newest first, with actions only for earlier ones', () => {
    renderList();
    const [current, older] = rows();

    expect(within(current).getByText('Live')).toBeInTheDocument();
    expect(
      within(current).getByText('Published by Kim · About us'),
    ).toBeInTheDocument();
    expect(within(current).queryByRole('button')).not.toBeInTheDocument();

    // Earlier versions say they were published, without claiming to be live.
    expect(within(older).queryByText('Live')).not.toBeInTheDocument();
    expect(
      within(older).getByText('Published by Deleted user · About'),
    ).toBeInTheDocument();
    expect(within(older).getByText('Spring campaign')).toBeInTheDocument();
  });

  it('marks no version live while the page is unpublished', () => {
    mocks.data = {
      ...mocks.data,
      revisions: [{ ...live, published: false, event: 'unpublished' }, earlier],
    };
    renderList();
    const [current] = rows();
    expect(
      within(current).getByText('Unpublished by Kim · About us'),
    ).toBeInTheDocument();
    expect(within(current).queryByText('Live')).not.toBeInTheDocument();
  });

  it('says what each earlier version did', () => {
    mocks.data = {
      ...mocks.data,
      revisions: [
        live,
        { ...earlier, published: false, event: 'saved' },
        { ...oldest, live: false, published: false, event: 'created' },
      ],
    };
    renderList();
    const [, saved, created] = rows();
    expect(
      within(saved).getByText('Saved by Deleted user · About'),
    ).toBeInTheDocument();
    expect(
      within(created).getByText('Created by Sam · About'),
    ).toBeInTheDocument();
  });

  it('asks to compare or restore an earlier version', async () => {
    renderList();
    await userEvent.click(screen.getByRole('button', { name: 'Compare' }));
    expect(mocks.onCompare).toHaveBeenCalledWith(earlier);
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(mocks.onRestore).toHaveBeenCalledWith(earlier);
  });

  it('offers restoring only to those who may', () => {
    mocks.data = { ...mocks.data, canRestore: false };
    renderList();
    expect(
      screen.queryByRole('button', { name: 'Restore' }),
    ).not.toBeInTheDocument();
  });

  it('offers loading more only when there are older versions', () => {
    renderList();
    expect(
      screen.queryByRole('button', { name: 'Load more' }),
    ).not.toBeInTheDocument();
  });

  it('loads older versions after the listed ones', async () => {
    mocks.data = { ...mocks.data, hasMore: true };
    mocks.loadOlder.mockReturnValue({
      unwrap: () =>
        Promise.resolve({
          ...mocks.data,
          hasMore: false,
          revisions: [oldest],
        }),
    });
    renderList();
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(mocks.loadOlder).toHaveBeenCalledWith({ entityId: '1', before: 9 });
    await waitFor(() => expect(rows()).toHaveLength(3));
    const [current, , older] = rows();
    expect(within(current).getByText('Live')).toBeInTheDocument();
    // Only the version visitors see is live.
    expect(within(older).queryByText('Live')).not.toBeInTheDocument();
    expect(
      within(older).getByRole('button', { name: 'Compare' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Load more' }),
    ).not.toBeInTheDocument();
  });

  it('says it is busy while loading older versions', () => {
    mocks.data = { ...mocks.data, hasMore: true };
    mocks.isLoadingMore = true;
    renderList();
    expect(screen.getByRole('button', { name: 'Load more' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('says when older versions could not be loaded', async () => {
    mocks.data = { ...mocks.data, hasMore: true };
    mocks.loadOlder.mockReturnValue({
      unwrap: () => Promise.reject(new Error('Failed')),
    });
    renderList();
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(
      await screen.findByText('Older versions could not be loaded.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Load more' })).toBeEnabled();
  });
});
