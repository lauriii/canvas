import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import PublishReview from '@/components/review/PublishReview';

import type { UnpublishedChange } from '@/types/Review';
import type { Workspace } from '@/types/Workspaces';

vi.mock('@/components/PermissionCheck', () => ({
  default: ({ children }: any) => <>{children}</>,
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
  pendingChangesCount: 1,
  access: {
    delete: true,
    publish: true,
  },
};

const renderReview = (workspace: Workspace) => {
  const store = makeStore();
  const props = {
    changes: [baseChange],
    errors: undefined,
    workspace,
    onOpenChangeCallback: vi.fn(),
    onPublishClick: vi.fn(),
    onDiscardClick: vi.fn(),
    isPublishing: false,
    isDiscarding: false,
    isUpdating: false,
  };

  const result = render(
    <AppWrapper store={store} location="/" path="*">
      <PublishReview {...props} />
    </AppWrapper>,
  );

  return { ...result, props };
};

const openReview = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByTestId('canvas-publish-review'));
};

describe('PublishReview workspace states', () => {
  it('shows the workspace label in the header', async () => {
    const user = userEvent.setup();
    renderReview(baseWorkspace);
    await openReview(user);

    expect(screen.getByText('Spring campaign')).toBeInTheDocument();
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

  it('disables publishing when the user may not publish the workspace', async () => {
    const user = userEvent.setup();
    renderReview({
      ...baseWorkspace,
      access: { delete: true, publish: false },
    });
    await openReview(user);

    expect(screen.getByRole('button', { name: 'Publish now' })).toBeDisabled();
  });
});
