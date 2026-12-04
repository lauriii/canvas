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

vi.mock('@assets/icons/brand-kit.svg?react', () => ({
  default: (props: Record<string, unknown>) => <svg {...props} />,
}));

const makeChange = (
  entityType: string,
  entityId: string | number,
  label: string,
): UnpublishedChange => ({
  pointer: `${entityType}:${entityId}`,
  label,
  updated: 1_777_000_000,
  entity_type: entityType,
  data_hash: `hash-${entityType}-${entityId}`,
  entity_id: entityId,
  langcode: 'en',
  owner: {
    name: 'Editor',
    avatar: null,
    id: 2,
    uri: '/user/2',
  },
});

const codeComponent = makeChange('js_component', 'card', 'Card');
const globalCss = makeChange('asset_library', 'global', 'Global CSS');
const brandKit = makeChange('brand_kit', 'global', 'Global brand kit');
const page = makeChange('canvas_page', 1, 'Page 1');

const renderReview = (changes: UnpublishedChange[]) => {
  const onPublishClick = vi.fn();
  render(
    <AppWrapper store={makeStore()} location="/" path="*">
      <PublishReview
        changes={changes}
        errors={undefined}
        onOpenChangeCallback={vi.fn()}
        onPublishClick={onPublishClick}
        onDiscardClick={vi.fn()}
        isPublishing={false}
        isDiscarding={false}
        isUpdating={false}
      />
    </AppWrapper>,
  );
  return { onPublishClick };
};

describe('PublishReview code component dependencies', () => {
  it('selects the pending global changes with a code component', async () => {
    const user = userEvent.setup();
    const { onPublishClick } = renderReview([
      codeComponent,
      globalCss,
      brandKit,
      page,
    ]);

    await user.click(screen.getByTestId('canvas-publish-review'));
    await user.click(screen.getByLabelText('Select change Card'));

    expect(screen.getByText('3 of 4 changes selected')).toBeInTheDocument();
    expect(screen.getByLabelText('Select change Global CSS')).toBeChecked();
    expect(screen.getByLabelText('Select change Brand kit')).toBeChecked();
    expect(screen.getByLabelText('Select change Page 1')).not.toBeChecked();

    await user.click(
      screen.getByRole('button', { name: /Publish 3 selected/ }),
    );
    expect(onPublishClick).toHaveBeenCalledWith([
      codeComponent,
      globalCss,
      brandKit,
    ]);
  });

  it('allows deselecting a global change after selecting a component', async () => {
    const user = userEvent.setup();
    renderReview([codeComponent, globalCss]);

    await user.click(screen.getByTestId('canvas-publish-review'));
    await user.click(screen.getByLabelText('Select change Card'));
    await user.click(screen.getByLabelText('Select change Global CSS'));

    expect(screen.getByText('1 of 2 changes selected')).toBeInTheDocument();
    expect(screen.getByLabelText('Select change Card')).toBeChecked();
    expect(screen.getByLabelText('Select change Global CSS')).not.toBeChecked();
  });

  it('does not select global changes for other entity types', async () => {
    const user = userEvent.setup();
    renderReview([page, globalCss, brandKit]);

    await user.click(screen.getByTestId('canvas-publish-review'));
    await user.click(screen.getByLabelText('Select change Page 1'));

    expect(screen.getByText('1 of 3 changes selected')).toBeInTheDocument();
    expect(screen.getByLabelText('Select change Global CSS')).not.toBeChecked();
  });
});
