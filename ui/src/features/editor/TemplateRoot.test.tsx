import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import TemplateRoot from '@/features/editor/TemplateRoot';

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
  createTemplate: vi.fn(),
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
  hasPermissions: (permissions: string[]) =>
    permissions.every((permission) => mocks.permissions.includes(permission)),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getBaseUrl: () => '/',
  getCanvasSettings: () => ({
    contentTemplateEntityTypes: {
      node: {
        label: 'Content',
        bundleLabel: 'Content type',
        bundleCollectionLabel: 'Content types',
      },
    },
    entityTypeLabels: { node: { article: 'Article' } },
  }),
}));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  // Article has a Full content template, but no Teaser one.
  useGetContentTemplatesQuery: () => ({
    isSuccess: true,
    data: {
      node: {
        label: 'Content',
        bundles: {
          article: {
            label: 'Article',
            viewModes: { full: { label: 'Full content' } },
          },
        },
      },
    },
  }),
  useGetViewModesQuery: () => ({
    data: {
      node: {
        article: {
          full: { label: 'Full content', hasTemplate: true },
          teaser: { label: 'Teaser', hasTemplate: false },
        },
      },
    },
  }),
  useCreateContentTemplateMutation: () => [
    mocks.createTemplate,
    { reset: vi.fn(), isSuccess: false, isError: false },
  ],
}));

const renderAt = (location: string) =>
  render(
    <AppWrapper
      store={makeStore()}
      location={location}
      path="/template/:entityType/:bundle/:viewMode"
    >
      <TemplateRoot />
    </AppWrapper>,
  );

describe('TemplateRoot', () => {
  beforeEach(() => {
    mocks.permissions = ['contentTemplates'];
    mocks.createTemplate.mockReset();
  });

  it('offers to create a missing template, starting with that template', () => {
    renderAt('/template/node/article/teaser');

    expect(
      screen.getByText('Template for Article not found.'),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'New content template' }),
    );
    const confirm = screen.getByRole('button', { name: 'Add new template' });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    expect(mocks.createTemplate).toHaveBeenCalledWith({
      entityType: 'node',
      bundle: 'article',
      viewMode: 'teaser',
    });
  });

  it('offers no action to users who may not create templates', () => {
    mocks.permissions = [];
    renderAt('/template/node/article/teaser');

    expect(
      screen.getByText('Template for Article not found.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'New content template' }),
    ).not.toBeInTheDocument();
  });
});
