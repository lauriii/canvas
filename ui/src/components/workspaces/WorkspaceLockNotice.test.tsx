import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { skipToken } from '@reduxjs/toolkit/query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import WorkspaceLockNotice from './WorkspaceLockNotice';

import type { LockedInWorkspaceSetting } from '@/types/Workspaces';

const mocks = vi.hoisted(() => ({
  layoutQuery: vi.fn((..._args: unknown[]) => ({ data: undefined }) as any),
  activate: vi.fn(),
  reload: vi.fn(),
  latestError: { current: undefined as any },
}));
vi.mock('@/services/componentAndLayout', () => ({
  useGetPageLayoutQuery: mocks.layoutQuery,
}));
vi.mock('@/services/workspacesApi', () => ({
  useActivateWorkspaceMutation: () => [mocks.activate, { isLoading: false }],
}));
vi.mock('@/components/review/utils', () => ({
  getAvatarInitialColor: () => 'blue',
  getTimeAgo: (timestamp: number) => `time-ago:${timestamp}`,
}));
vi.mock('@/features/error-handling/queryErrorSlice', () => ({
  selectLatestError: () => mocks.latestError.current,
}));
vi.mock('@/app/hooks', () => ({
  useAppSelector: (selector: any) => selector({}),
}));

const lock = (
  overrides: Partial<LockedInWorkspaceSetting> = {},
): LockedInWorkspaceSetting => ({
  id: 'campaign',
  label: 'Campaign',
  canSwitch: true,
  updated: 1_777_000_000,
  owner: { name: 'Editor', avatar: null },
  ...overrides,
});

const renderNotice = () =>
  render(
    <Theme>
      <WorkspaceLockNotice />
    </Theme>,
  );

describe('WorkspaceLockNotice', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.layoutQuery.mockReturnValue({ data: undefined });
    mocks.latestError.current = undefined;
    window.history.pushState({}, '', '/canvas/editor/node/1');
  });

  it.each([
    ['/canvas/editor/node/1', { entityType: 'node', entityId: '1' }],
    [
      '/canvas/editor/canvas_page/2/component/abc',
      { entityType: 'canvas_page', entityId: '2' },
    ],
    // A template or pattern route names a preview entity, not the entity
    // being edited, so the content layout is not fetched.
    ['/canvas/template/node/article/full/1', skipToken],
    ['/canvas/template/node/article/full/1/component/abc', skipToken],
    ['/canvas/preview/template/node/article/1/full/full', skipToken],
    ['/canvas/pattern/hero', skipToken],
  ])('fetches the content layout only on an entity route: %s', (path, arg) => {
    mocks.layoutQuery.mockClear();
    window.history.pushState({}, '', path);
    renderNotice();
    expect(mocks.layoutQuery).toHaveBeenCalledWith(arg);
  });

  it('shows the owner, workspace label and time', () => {
    mocks.layoutQuery.mockReturnValue({
      data: { lockedInWorkspace: lock() },
    });
    renderNotice();

    const notice = screen.getByTestId('canvas-workspace-lock-notice');
    expect(notice).toHaveTextContent('Editor has pending changes in');
    expect(notice).toHaveTextContent('Campaign');
    expect(notice).toHaveTextContent('time-ago:1777000000');
  });

  it('omits the owner and time when the lock has neither', () => {
    mocks.layoutQuery.mockReturnValue({
      data: { lockedInWorkspace: lock({ owner: null, updated: null }) },
    });
    renderNotice();

    const notice = screen.getByTestId('canvas-workspace-lock-notice');
    expect(notice).toHaveTextContent('This content has pending changes in');
    expect(notice).not.toHaveTextContent('time-ago');
  });

  it.each([[null], [undefined]])(
    'hides the notice when the layout says not locked (%s)',
    (layoutLock) => {
      mocks.layoutQuery.mockReturnValue({
        data: { lockedInWorkspace: layoutLock },
      });
      renderNotice();

      expect(
        screen.queryByTestId('canvas-workspace-lock-notice'),
      ).not.toBeInTheDocument();
    },
  );

  it('hides the notice until the layout response arrives', () => {
    renderNotice();

    expect(
      screen.queryByTestId('canvas-workspace-lock-notice'),
    ).not.toBeInTheDocument();
  });

  it('hides the notice while the refused edit shows the lock warning', () => {
    mocks.layoutQuery.mockReturnValue({
      data: { lockedInWorkspace: lock() },
    });
    mocks.latestError.current = {
      status: '409',
      errors: { errors: [{ code: 8, detail: 'Locked.' }] },
      message: '',
    };
    renderNotice();

    expect(
      screen.queryByTestId('canvas-workspace-lock-notice'),
    ).not.toBeInTheDocument();
  });

  it('keeps the notice when a 409 is not the workspace lock', () => {
    mocks.layoutQuery.mockReturnValue({
      data: { lockedInWorkspace: lock() },
    });
    mocks.latestError.current = {
      status: '409',
      errors: { errors: [{ code: 4, detail: 'Conflict.' }] },
      message: '',
    };
    renderNotice();

    expect(screen.getByTestId('canvas-workspace-lock-notice')).toBeVisible();
  });

  it('says the content is read-only here when the editor can switch', () => {
    mocks.layoutQuery.mockReturnValue({
      data: { lockedInWorkspace: lock() },
    });
    renderNotice();

    const notice = screen.getByTestId('canvas-workspace-lock-notice');
    expect(notice).toHaveTextContent(
      'It must be edited in that workspace. This draft is view-only.',
    );
  });

  it('hides "Switch workspace" and says how the lock clears when the editor cannot switch', () => {
    mocks.layoutQuery.mockReturnValue({
      data: { lockedInWorkspace: lock({ canSwitch: false }) },
    });
    renderNotice();

    expect(screen.getByTestId('canvas-workspace-lock-notice')).toBeVisible();
    expect(
      screen.getByTestId('canvas-workspace-lock-notice'),
    ).toHaveTextContent(
      'It can be edited again only after the pending changes are published or discarded in that workspace. This draft is view-only.',
    );
    expect(
      screen.queryByRole('button', { name: 'Switch workspace' }),
    ).not.toBeInTheDocument();
  });

  describe('switching', () => {
    beforeEach(() => {
      vi.stubGlobal('location', {
        ...window.location,
        reload: mocks.reload,
      });
      mocks.layoutQuery.mockReturnValue({
        data: { lockedInWorkspace: lock() },
      });
    });

    it('activates the locking workspace and reloads', async () => {
      mocks.activate.mockReturnValue({
        unwrap: vi.fn().mockResolvedValue({}),
      });
      renderNotice();

      await userEvent.click(
        screen.getByRole('button', { name: 'Switch workspace' }),
      );

      await waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));
      expect(mocks.activate).toHaveBeenCalledWith('campaign');
      vi.unstubAllGlobals();
    });

    it('does not reload when activation fails', async () => {
      mocks.activate.mockReturnValue({
        unwrap: vi.fn().mockRejectedValue(new Error('failed')),
      });
      renderNotice();

      await userEvent.click(
        screen.getByRole('button', { name: 'Switch workspace' }),
      );

      await waitFor(() => expect(mocks.activate).toHaveBeenCalledTimes(1));
      expect(mocks.reload).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    });
  });
});
