import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import PublishReview from '@/components/review/PublishReview';

import type { UnpublishedChange } from '@/types/Review';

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

// @todo Workspaces MR 8: pass a `workspace` and assert its label in the header and a disabled publish button without its `access.publish`. https://git.drupalcode.org/project/canvas/-/work_items/3592187
const renderReview = () => {
  const store = makeStore();
  const props = {
    changes: [baseChange],
    errors: undefined,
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
  it('offers no per-change selection', async () => {
    const user = userEvent.setup();
    renderReview();
    await openReview(user);

    expect(
      screen.queryByTestId('canvas-publish-review-select-all'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Select change Page 1'),
    ).not.toBeInTheDocument();
  });

  it('publishes the whole workspace from the publish button', async () => {
    const user = userEvent.setup();
    const { props } = renderReview();
    await openReview(user);

    await user.click(screen.getByRole('button', { name: 'Publish now' }));
    expect(props.onPublishClick).toHaveBeenCalledWith();
  });
});
