import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import PublishReview from '@/components/review/PublishReview';
import { formatScheduledDate } from '@/components/workspaces/utils';

import type { UnpublishedChange } from '@/types/Review';
import type { Workspace } from '@/types/Workspaces';

let workflowsEnabled = true;

vi.mock('@/components/workspaces/utils', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isWorkspaceWorkflowsEnabled: () => workflowsEnabled,
}));

let mayPublish = true;

vi.mock('@/components/PermissionCheck', () => ({
  default: ({ children, denied = null }: any) => (
    <>{mayPublish ? children : denied}</>
  ),
}));

const baseChange: UnpublishedChange = {
  pointer: 'canvas_page:1:en',
  label: 'Page 1',
  updated: 1_777_000_000,
  entity_type: 'canvas_page',
  data_hash: 'hash-1',
  entity_id: 1,
  langcode: 'en',
  owner: {
    name: 'Editor',
    avatar: null,
    id: 2,
    uri: '/user/2',
  },
};

const baseWorkspace: Workspace = {
  id: 'spring_campaign',
  label: 'Spring campaign',
  isDefault: false,
  isActive: true,
  status: 'draft',
  statusLabel: 'Draft',
  statusIsApproved: false,
  statusIsInitial: true,
  requireReview: false,
  availableTransitions: [{ id: 'submit_for_review', label: 'Send for review' }],
  scheduledPublishAt: null,
  scheduledPublishError: null,
  pendingChangesCount: 1,
  access: {
    delete: true,
    publish: true,
  },
};

const inReviewWorkspace: Workspace = {
  ...baseWorkspace,
  requireReview: true,
  status: 'in_review',
  statusLabel: 'In review',
  statusIsInitial: false,
  availableTransitions: [
    { id: 'approve', label: 'Approve' },
    { id: 'send_back', label: 'Send back to draft' },
  ],
};

const renderReview = (
  workspace: Workspace,
  overrides: Record<string, unknown> = {},
) => {
  const store = makeStore();
  const props = {
    changes: [baseChange],
    errors: undefined,
    workspace,
    onOpenChangeCallback: vi.fn(),
    onPublishClick: vi.fn(),
    onDiscardClick: vi.fn(),
    onTransitionStatus: vi.fn(),
    onSchedulePublish: vi.fn(),
    onCancelSchedule: vi.fn(),
    isPublishing: false,
    isDiscarding: false,
    isUpdating: false,
    ...overrides,
  };

  const result = render(
    <AppWrapper store={store} location="/" path="*">
      <PublishReview {...props} />
    </AppWrapper>,
  );

  return { ...result, props };
};

const waitForDialogToClose = () =>
  waitFor(() => {
    expect(
      screen.queryByTestId('canvas-schedule-publish-input'),
    ).not.toBeInTheDocument();
  });

const openReview = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByTestId('canvas-publish-review'));
};

describe('PublishReview workspace states', () => {
  beforeEach(() => {
    workflowsEnabled = true;
    mayPublish = true;
  });

  it('offers plain publishing without the workflows module', async () => {
    workflowsEnabled = false;
    const user = userEvent.setup();
    const { props } = renderReview({
      ...inReviewWorkspace,
      scheduledPublishError: 'Publishing failed because of a conflict.',
    });
    await openReview(user);

    // Any review data the server sends is ignored.
    expect(
      screen.queryByTestId('canvas-workspace-status-badge'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Approve' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'More publish options' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Publishing failed because of a conflict.'),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Publish now' }));
    expect(props.onPublishClick).toHaveBeenCalledWith();
  });

  it('shows the workspace label and a draft badge in the header', async () => {
    const user = userEvent.setup();
    renderReview(baseWorkspace);
    await openReview(user);

    expect(screen.getByText('Spring campaign')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(
      screen.queryByTestId('canvas-publish-review-select-all'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Select change Page 1'),
    ).not.toBeInTheDocument();
  });

  it('publishes the whole workspace from the publish button', async () => {
    const user = userEvent.setup();
    const { props } = renderReview(baseWorkspace);
    await openReview(user);

    await user.click(screen.getByRole('button', { name: 'Publish now' }));
    expect(props.onPublishClick).toHaveBeenCalledWith();
  });

  it('offers send for review for a draft workspace that requires review', async () => {
    const user = userEvent.setup();
    const { props } = renderReview({
      ...baseWorkspace,
      requireReview: true,
    });
    await openReview(user);

    await user.click(screen.getByRole('button', { name: 'Send for review' }));
    expect(props.onTransitionStatus).toHaveBeenCalledWith('submit_for_review');
  });

  it('shows a disabled state button when no transitions are available', async () => {
    const user = userEvent.setup();
    renderReview({
      ...baseWorkspace,
      requireReview: true,
      availableTransitions: [],
    });
    await openReview(user);

    expect(screen.getByRole('button', { name: 'Draft' })).toBeDisabled();
  });

  it('offers the review transitions to reviewers', async () => {
    const user = userEvent.setup();
    const { props } = renderReview(inReviewWorkspace);
    await openReview(user);

    await user.click(
      screen.getByRole('button', { name: 'Send back to draft' }),
    );
    expect(props.onTransitionStatus).toHaveBeenCalledWith('send_back');

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(props.onTransitionStatus).toHaveBeenCalledWith('approve');
  });

  it('shows a disabled in review state to non-reviewers', async () => {
    const user = userEvent.setup();
    renderReview({
      ...inReviewWorkspace,
      availableTransitions: [],
    });
    await openReview(user);

    expect(screen.getByRole('button', { name: 'In review' })).toBeDisabled();
  });

  it('offers the review transitions on an approved workspace to a reviewer who may not publish', async () => {
    mayPublish = false;
    const user = userEvent.setup();
    const { props } = renderReview({
      ...inReviewWorkspace,
      status: 'approved',
      statusLabel: 'Approved',
      statusIsApproved: true,
      availableTransitions: [{ id: 'send_back', label: 'Send back to draft' }],
    });
    await openReview(user);

    expect(
      screen.queryByRole('button', { name: 'Publish now' }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Send back to draft' }),
    );
    expect(props.onTransitionStatus).toHaveBeenCalledWith('send_back');
  });

  it('offers the review transitions on a scheduled workspace', async () => {
    const user = userEvent.setup();
    const { props } = renderReview({
      ...inReviewWorkspace,
      status: 'approved',
      statusLabel: 'Approved',
      statusIsApproved: true,
      scheduledPublishAt: 2_000_000_000,
      availableTransitions: [{ id: 'send_back', label: 'Send back to draft' }],
    });
    await openReview(user);

    await user.click(
      screen.getByRole('button', { name: 'Send back to draft' }),
    );
    expect(props.onTransitionStatus).toHaveBeenCalledWith('send_back');
  });

  it('shows the schedule and allows canceling it', async () => {
    const user = userEvent.setup();
    const scheduledPublishAt = 2_000_000_000;
    const { props } = renderReview({
      ...baseWorkspace,
      status: 'approved',
      requireReview: true,
      scheduledPublishAt,
    });
    await openReview(user);

    expect(
      screen.getByText(
        `Scheduled to publish ${formatScheduledDate(scheduledPublishAt)}`,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scheduled' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onCancelSchedule).toHaveBeenCalled();
  });

  it('refuses a scheduled time in the past', async () => {
    const user = userEvent.setup();
    const { props } = renderReview({
      ...baseWorkspace,
      status: 'approved',
      statusLabel: 'Approved',
      statusIsApproved: true,
      statusIsInitial: false,
      requireReview: true,
      availableTransitions: [],
    });
    await openReview(user);
    await user.click(
      screen.getByRole('button', { name: 'More publish options' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Schedule publish' }),
    );
    const input = await screen.findByTestId('canvas-schedule-publish-input');

    fireEvent.change(input, { target: { value: '2001-01-01T10:00' } });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Choose a time in the future.',
    );
    expect(screen.getByRole('button', { name: 'Schedule' })).toBeDisabled();

    fireEvent.change(input, { target: { value: '2999-01-01T10:00' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Schedule' }));
    expect(props.onSchedulePublish).toHaveBeenCalledWith(
      Math.floor(new Date('2999-01-01T10:00').getTime() / 1000),
    );
  });

  it('shows the scheduled publish error in a callout', async () => {
    const user = userEvent.setup();
    renderReview({
      ...baseWorkspace,
      scheduledPublishError: 'Publishing failed because of a conflict.',
    });
    await openReview(user);

    expect(
      screen.getByText('Publishing failed because of a conflict.'),
    ).toBeInTheDocument();
  });

  describe('review requests', () => {
    const approvedWorkspace: Workspace = {
      ...inReviewWorkspace,
      status: 'approved',
      statusLabel: 'Approved',
      statusIsApproved: true,
      availableTransitions: [],
    };

    const openScheduleDialog = async (
      user: ReturnType<typeof userEvent.setup>,
    ) => {
      await openReview(user);
      await user.click(
        screen.getByRole('button', { name: 'More publish options' }),
      );
      await user.click(
        await screen.findByRole('menuitem', { name: 'Schedule publish' }),
      );
      return screen.findByTestId('canvas-schedule-publish-input');
    };

    afterEach(() => {
      vi.useRealTimers();
    });

    it('closes the schedule dialog once the server accepts the schedule', async () => {
      const user = userEvent.setup();
      const onSchedulePublish = vi.fn().mockResolvedValue(true);
      renderReview(approvedWorkspace, { onSchedulePublish });
      const input = await openScheduleDialog(user);

      fireEvent.change(input, { target: { value: '2999-01-01T10:00' } });
      await user.click(screen.getByRole('button', { name: 'Schedule' }));

      expect(onSchedulePublish).toHaveBeenCalled();
      await waitForDialogToClose();
    });

    it('keeps the schedule dialog open and shows why the server refused', async () => {
      const user = userEvent.setup();
      const onSchedulePublish = vi.fn().mockResolvedValue(false);
      renderReview(approvedWorkspace, {
        onSchedulePublish,
        reviewNotice: {
          tone: 'error',
          message: 'The workspace is not approved.',
        },
      });
      const input = await openScheduleDialog(user);

      fireEvent.change(input, { target: { value: '2999-01-01T10:00' } });
      await user.click(screen.getByRole('button', { name: 'Schedule' }));

      expect(onSchedulePublish).toHaveBeenCalled();
      expect(
        screen.getByTestId('canvas-schedule-publish-input'),
      ).toBeInTheDocument();
      expect(
        within(
          screen.getByRole('dialog', { name: 'Schedule publish' }),
        ).getByText('The workspace is not approved.'),
      ).toBeInTheDocument();
    });

    it('refuses a time that passed while the dialog was open', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({
        advanceTimers: (ms) => vi.advanceTimersByTime(ms),
      });
      const onSchedulePublish = vi.fn().mockResolvedValue(true);
      renderReview(approvedWorkspace, { onSchedulePublish });
      const input = await openScheduleDialog(user);

      const inOneMinute = new Date(Date.now() + 60_000);
      const pad = (value: number) => String(value).padStart(2, '0');
      fireEvent.change(input, {
        target: {
          value: `${inOneMinute.getFullYear()}-${pad(inOneMinute.getMonth() + 1)}-${pad(inOneMinute.getDate())}T${pad(inOneMinute.getHours())}:${pad(inOneMinute.getMinutes())}`,
        },
      });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(2 * 60_000);
      });
      await user.click(screen.getByRole('button', { name: 'Schedule' }));

      expect(onSchedulePublish).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Choose a time in the future.',
      );
      expect(
        screen.getByTestId('canvas-schedule-publish-input'),
      ).toBeInTheDocument();
    });

    it('shows a neutral notice for a changed review state', async () => {
      const user = userEvent.setup();
      renderReview(inReviewWorkspace, {
        reviewNotice: {
          tone: 'info',
          message: 'The review state changed. Showing the latest state.',
        },
      });
      await openReview(user);

      expect(
        screen.getByText('The review state changed. Showing the latest state.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('shows an error notice as an alert', async () => {
      const user = userEvent.setup();
      renderReview(inReviewWorkspace, {
        reviewNotice: {
          tone: 'error',
          message: 'You do not have permission to do that.',
        },
      });
      await openReview(user);

      expect(screen.getByRole('alert')).toHaveTextContent(
        'You do not have permission to do that.',
      );
    });
  });
});
