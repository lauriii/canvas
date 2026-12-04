import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import PageHistoryButton from './PageHistoryButton';

const earlier = {
  id: 9,
  created: 1_776_000_000,
  author: 'Kim',
  message: null,
  title: 'About',
  published: true,
  live: false,
};

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  restoreRevision: vi.fn(),
  revisionsQuery: vi.fn(),
  draft: null as { updated: number; author: string | null } | null,
  isFetching: false,
  isRestoring: false,
  pathname: '/editor/canvas_page/1',
  params: { entityType: 'canvas_page', entityId: '1' } as Record<
    string,
    string
  >,
}));

vi.mock('react-router', () => ({
  useParams: () => mocks.params,
  useLocation: () => ({ pathname: mocks.pathname }),
  useNavigate: () => mocks.navigate,
}));

vi.mock('@/services/content', () => ({
  useGetPageRevisionsQuery: (...args: unknown[]) => {
    mocks.revisionsQuery(...args);
    return { data: { draft: mocks.draft }, isFetching: mocks.isFetching };
  },
}));

vi.mock('@/features/pageHistory/useRestorePageRevision', () => ({
  useRestorePageRevision: () => ({
    restoreRevision: mocks.restoreRevision,
    isRestoring: mocks.isRestoring,
  }),
}));

// The list itself is tested on its own; here, only what it asks for.
vi.mock('@/features/pageHistory/PageHistory', () => ({
  default: ({
    onCompare,
    onRestore,
  }: {
    onCompare: (revision: typeof earlier) => void;
    onRestore: (revision: typeof earlier) => void;
  }) => (
    <div>
      <button onClick={() => onCompare(earlier)}>Compare with live</button>
      <button onClick={() => onRestore(earlier)}>Restore</button>
    </div>
  ),
}));

const renderButton = () =>
  render(
    <Theme>
      <PageHistoryButton />
    </Theme>,
  );

describe('PageHistoryButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.pathname = '/editor/canvas_page/1';
    mocks.params = { entityType: 'canvas_page', entityId: '1' };
    mocks.draft = null;
    mocks.isFetching = false;
    mocks.isRestoring = false;
    mocks.restoreRevision.mockResolvedValue(true);
  });

  it('opens the history, like notifications', async () => {
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(
      screen.getByRole('heading', { name: 'History' }),
    ).toBeInTheDocument();
  });

  it('closes it to compare a version with what is live', async () => {
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Compare with live' }),
    );
    expect(mocks.navigate).toHaveBeenCalledWith('/history/canvas_page/1/9');
    expect(
      screen.queryByRole('heading', { name: 'History' }),
    ).not.toBeInTheDocument();
  });

  it('restores a version only after confirming', async () => {
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(mocks.restoreRevision).not.toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog');
    expect(
      within(dialog).getByText(/Nothing goes live until you publish/),
    ).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Restore' }),
    );
    expect(mocks.restoreRevision).toHaveBeenCalledWith('1', 9);
  });

  it('keeps the dialog open until the version is restored', async () => {
    let finish: (restored: boolean) => void = () => {};
    mocks.restoreRevision.mockReturnValue(
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
    );
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await userEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Restore',
      }),
    );
    // The dialog covers the editor, which must not change meanwhile.
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    finish(true);
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(),
    );
  });

  it('cannot be closed while restoring', async () => {
    mocks.isRestoring = true;
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    const dialog = screen.getByRole('alertdialog');
    expect(
      within(dialog).getByRole('button', { name: 'Restore' }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    ).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('warns that restoring replaces unpublished changes', async () => {
    mocks.draft = { updated: 1_777_100_000, author: 'Sam' };
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    const dialog = screen.getByRole('alertdialog');
    expect(
      within(dialog).getByText(
        /replaces the page.s unpublished changes, last saved by Sam/,
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Replace changes' }),
    );
    expect(mocks.restoreRevision).toHaveBeenCalledWith('1', 9);
  });

  it('reads the unpublished changes again when asked to restore', async () => {
    renderButton();
    expect(mocks.revisionsQuery).toHaveBeenLastCalledWith(
      { entityId: '1' },
      expect.objectContaining({ skip: true }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(mocks.revisionsQuery).toHaveBeenLastCalledWith(
      { entityId: '1' },
      { skip: false, refetchOnMountOrArgChange: true },
    );
  });

  it('waits for the unpublished changes before restoring', async () => {
    mocks.isFetching = true;
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    const dialog = screen.getByRole('alertdialog');
    expect(
      within(dialog).getByRole('button', { name: 'Restore' }),
    ).toBeDisabled();
  });

  it('gives the focus back to the history button', async () => {
    renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await userEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Cancel',
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'History' })).toHaveFocus(),
    );
    expect(mocks.restoreRevision).not.toHaveBeenCalled();
  });

  it('is only there while editing a page', () => {
    mocks.params = { entityType: 'node', entityId: '1' };
    mocks.pathname = '/editor/node/1';
    renderButton();
    expect(
      screen.queryByRole('button', { name: 'History' }),
    ).not.toBeInTheDocument();
  });
});
