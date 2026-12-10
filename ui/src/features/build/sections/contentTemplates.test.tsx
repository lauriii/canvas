import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { makeStore } from '@/app/store';
import {
  ContentTemplateCrumb,
  ContentTemplateEditorActions,
  ContentTemplateItemPage,
  ContentTemplatesSection,
} from '@/features/build/sections/contentTemplates';

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  remove: vi.fn(),
  // Permissions the user lacks.
  denied: [] as string[],
}));

vi.mock('@assets/icons/folder.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => !mocks.denied.includes(permission),
  hasPermissions: () => true,
}));

// Vite turns these into components; tests get plain icons.
vi.mock('@assets/icons/template.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@/hooks/useEditorNavigation', () => ({
  default: () => ({
    urlForTemplateEditor: ({
      entityType,
      bundle,
      viewMode,
    }: Record<string, string>) =>
      `/template/${entityType}/${bundle}/${viewMode}/`,
  }),
}));

const template = (
  entityType: string,
  bundle: string,
  viewMode: string,
  viewModeLabel: string,
  extra: Record<string, unknown> = {},
) => ({
  id: `${entityType}.${bundle}.${viewMode}`,
  entityType,
  bundle,
  viewMode,
  viewModeLabel,
  label: `${bundle} ${viewModeLabel}`,
  status: true,
  pageVariant: null,
  ...extra,
});

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetContentTemplatesQuery: (() => ({
    data: {
      node: {
        label: 'Content types',
        entityTypeLabel: 'Content',
        bundles: {
          article: {
            label: 'Article',
            editFieldsUrl: '/admin/structure/types/manage/article/fields',
            viewModes: {
              full: template('node', 'article', 'full', 'Full content', {
                exposed_slots: {
                  field_body: {
                    component_uuid: 'abc',
                    slot_name: 'content',
                    label: 'Body',
                  },
                },
              }),
              teaser: template('node', 'article', 'teaser', 'Teaser', {
                status: false,
              }),
            },
          },
        },
      },
      media: {
        label: 'Media types',
        entityTypeLabel: 'Media',
        bundles: {
          image: {
            label: 'Image',
            viewModes: {
              full: template('media', 'image', 'full', 'Full content', {
                pageVariant: 'landing',
              }),
            },
          },
          video: {
            label: 'Video',
            viewModes: {
              full: template('media', 'video', 'full', 'Full content', {
                status: false,
                pageVariant: 'landing',
              }),
            },
          },
        },
      },
    },
    isLoading: false,
    isError: false,
  })) as never,
  useGetContentTemplateUsageQuery: (({ bundle }: { bundle: string }) => ({
    data:
      bundle === 'article'
        ? { count: 12, label: 'Article content items' }
        : { count: 0, label: 'Image media items' },
  })) as never,
  useUpdateContentTemplateMutation: (() => [
    (args: unknown) => {
      mocks.update(args);
      return { unwrap: () => Promise.resolve() };
    },
  ]) as never,
  useDeleteContentTemplateMutation: (() => [
    (id: string) => {
      mocks.remove(id);
      return Promise.resolve({ data: undefined });
    },
    { isLoading: false, isError: false, reset: () => {} },
  ]) as never,
}));

vi.mock('@/services/pageVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPageVariantsQuery: () => ({
    data: {
      theme_stark: { id: 'theme_stark', label: 'Stark theme', status: true },
      landing: { id: 'landing', label: 'Landing', status: true },
    },
  }),
  useGetDefaultPageVariantQuery: () => ({
    data: { default_page_variant: 'theme_stark' },
  }),
}));

vi.mock('@/services/pendingChangesApi', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetAllPendingChangesQuery: () => ({ data: {} }),
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const renderAt = (location: string) => {
  const store = makeStore();
  const withLocation = (element: React.ReactNode) => (
    <>
      {element}
      <Location />
    </>
  );
  const router = createMemoryRouter(
    [
      {
        path: '/build/content-templates',
        element: withLocation(<ContentTemplatesSection />),
      },
      {
        path: '/build/content-templates/:itemId',
        element: withLocation(
          <>
            <ContentTemplateCrumb />
            <ContentTemplateItemPage />
          </>,
        ),
      },
      {
        path: '/template/:entityType/:bundle/:viewMode/:previewEntityId?',
        element: withLocation(
          <>
            <ContentTemplateCrumb />
            <ContentTemplateEditorActions />
          </>,
        ),
      },
      { path: '*', element: <Location /> },
    ],
    { initialEntries: [location] },
  );
  render(
    <Provider store={store}>
      <Theme>
        <RouterProvider router={router} />
      </Theme>
    </Provider>,
  );
};

beforeEach(() => {
  mocks.denied = [];
});

const location = () =>
  decodeURIComponent(screen.getByTestId('location').textContent ?? '');

describe('ContentTemplatesSection', () => {
  beforeEach(() => {
    mocks.update.mockClear();
    mocks.remove.mockClear();
  });

  it('lists templates by entity type, with status, page template and what they apply to', () => {
    renderAt('/build/content-templates');

    const rows = screen.getAllByRole('row').map((row) => row.textContent);
    // Grouped by entity type, each group named with its count.
    expect(rows[1]).toBe('Content · 2');
    expect(
      screen.getByRole('rowheader', { name: 'Content · 2' }),
    ).toBeInTheDocument();
    expect(rows[4]).toBe('Media · 2');

    const full = within(
      screen.getByRole('row', { name: 'Article · Full content' }),
    );
    expect(full.getByText('Enabled')).toBeInTheDocument();
    expect(full.getByText('Site default (Stark theme)')).toBeInTheDocument();
    expect(full.getByText('12 Article content items')).toBeInTheDocument();

    const teaser = within(
      screen.getByRole('row', { name: 'Article · Teaser' }),
    );
    expect(teaser.getByText('Disabled')).toBeInTheDocument();
    // A disabled template is used by nothing: a dash that says why.
    expect(teaser.getByText('Not used while disabled.')).toBeInTheDocument();
    // Not full content, so no page template either.
    expect(teaser.getAllByText('—')).toHaveLength(2);
    expect(
      teaser.getByText('Only full content has a page template.'),
    ).toBeInTheDocument();

    const image = within(
      screen.getByRole('row', { name: 'Image · Full content' }),
    );
    expect(image.getByText('Landing')).toBeInTheDocument();
    expect(image.getByText('No Image media items yet')).toBeInTheDocument();

    // A disabled template keeps its page template: it is used once enabled.
    const video = within(
      screen.getByRole('row', { name: 'Video · Full content' }),
    );
    expect(video.getByText('Landing')).toBeInTheDocument();
  });

  it('filters by type and status in the query string', () => {
    renderAt('/build/content-templates?type=Media');
    expect(
      screen.queryByRole('row', { name: 'Article · Full content' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('row', { name: 'Image · Full content' }),
    ).toBeInTheDocument();
  });

  it('ignores an unknown status in the query string', () => {
    renderAt('/build/content-templates?status=foo');
    expect(
      screen.getByRole('row', { name: 'Article · Full content' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('row', { name: 'Article · Teaser' }),
    ).toBeInTheDocument();
  });

  it("offers the template's actions in its row menu", async () => {
    renderAt('/build/content-templates');
    await userEvent.click(
      screen.getByRole('button', { name: 'More for Article · Full content' }),
    );
    const menu = within(screen.getByRole('menu'));
    expect(
      menu.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual([
      'Edit layout',
      'Page templateSite default',
      'Disable',
      'Edit fields (opens in a new tab)',
      'Delete…',
    ]);

    // The page template is a submenu, the current one checked.
    await userEvent.click(
      menu.getByRole('menuitem', { name: /Page template/ }),
    );
    expect(
      screen.getByRole('menuitemradio', {
        name: 'Site default (Stark theme)',
        checked: true,
      }),
    ).toBeInTheDocument();
    await userEvent.keyboard('{ArrowLeft}');

    await userEvent.click(menu.getByRole('menuitem', { name: 'Disable' }));
    expect(mocks.update).toHaveBeenCalledWith({
      id: 'node.article.full',
      status: false,
    });
  });

  it('deletes a template after asking', async () => {
    renderAt('/build/content-templates');
    await userEvent.click(
      screen.getByRole('button', { name: 'More for Image · Full content' }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    // Named as Build names it, not by its label.
    expect(
      screen.getByRole('alertdialog', { name: 'Delete content template' }),
    ).toHaveAccessibleDescription(
      "Image · Full content will be deleted. You can't undo this.",
    );
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(mocks.remove).toHaveBeenCalledWith('media.image.full');
    // The list stays.
    expect(location()).toBe('/build/content-templates');
  });

  it('opens the item page from the row', () => {
    renderAt('/build/content-templates?from=/editor/node/3');
    fireEvent.click(screen.getByText('node.article.teaser'));
    expect(location()).toBe(
      '/build/content-templates/node.article.teaser?from=/editor/node/3',
    );
  });
});

describe('ContentTemplateItemPage', () => {
  it('says what it applies to, its page template and the slots editors fill', () => {
    renderAt('/build/content-templates/node.article.full');

    expect(
      screen.getByRole('heading', { name: 'Article · Full content', level: 1 }),
    ).toBeInTheDocument();
    const appliesTo = within(
      screen.getByTestId('canvas-build-item-applies-to'),
    );
    expect(appliesTo.getByText('12 Article content items')).toBeInTheDocument();
    expect(appliesTo.getByText('Shown as Full content')).toBeInTheDocument();
    // The site default: named, marked, and linked to its item page.
    const pageTemplate = within(
      screen.getByTestId('canvas-build-item-page-template'),
    );
    expect(pageTemplate.getByText('Site default')).toBeInTheDocument();
    expect(
      pageTemplate.getByRole('link', { name: 'Open Stark theme' }),
    ).toHaveAttribute('href', '/build/page-templates/theme_stark');
    expect(
      within(screen.getByTestId('canvas-build-item-slots')).getByText('Body'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch'));
    expect(mocks.update).toHaveBeenCalledWith({
      id: 'node.article.full',
      status: false,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit layout' }));
    expect(location()).toBe('/template/node/article/full/');
  });

  it('changes the page template from its card, the current one checked', async () => {
    renderAt('/build/content-templates/node.article.full');
    await userEvent.click(
      screen.getByRole('button', { name: 'Change page template' }),
    );
    expect(
      screen.getByRole('menuitemradio', { name: 'Site default (Stark theme)' }),
    ).toHaveAttribute('aria-checked', 'true');
  });

  it('names the page template without a link for users who may not use Page templates', () => {
    mocks.denied = ['pageVariants'];
    renderAt('/build/content-templates/media.image.full');
    const pageTemplate = within(
      screen.getByTestId('canvas-build-item-page-template'),
    );
    expect(pageTemplate.getByText('Landing')).toBeInTheDocument();
    expect(pageTemplate.queryByRole('link')).not.toBeInTheDocument();
  });

  it('has no page template for other view modes, and applies to nothing while disabled', () => {
    renderAt('/build/content-templates/node.article.teaser');
    expect(
      within(screen.getByTestId('canvas-build-item-applies-to')).getByText(
        'Not used while disabled.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Not used to show content.')).toBeInTheDocument();
    expect(
      screen.getByText('None. Only full content is shown as a page.'),
    ).toBeInTheDocument();
  });

  it('goes back to the list once deleted', async () => {
    renderAt('/build/content-templates/media.image.full');
    await userEvent.click(
      screen.getByRole('button', { name: 'More for Image · Full content' }),
    );
    // The page's own controls aren't in its "⋯" again.
    expect(
      screen
        .getAllByRole('menuitem')
        .map((item) => item.textContent?.replace(/\(.*\)$/, '')),
    ).toEqual(['Delete…']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(location()).toBe('/build/content-templates'));
  });
});

describe('ContentTemplateCrumb', () => {
  it('offers the actions next to its name in the editor, Overview first', async () => {
    renderAt('/template/node/article/full/3?from=/editor/node/3');

    await userEvent.click(
      screen.getByRole('button', { name: 'More for Article · Full content' }),
    );
    const menu = within(screen.getByRole('menu'));
    expect(
      menu.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual([
      'Overview',
      'Page templateSite default',
      'Disable',
      'Edit fields (opens in a new tab)',
      'Delete…',
    ]);

    await userEvent.click(menu.getByRole('menuitem', { name: 'Overview' }));
    expect(location()).toBe(
      '/build/content-templates/node.article.full?from=/editor/node/3',
    );
  });

  it('lists the other templates by bundle, by view mode', () => {
    renderAt('/template/node/article/full/3');

    fireEvent.click(screen.getByTestId('canvas-build-item-crumb'));
    const article = within(screen.getByRole('group', { name: 'Article' }));
    expect(
      article.getAllByRole('option').map((option) => option.textContent),
    ).toEqual(['Full content', 'Teaser']);
    fireEvent.click(article.getByRole('option', { name: 'Teaser' }));
    expect(location()).toBe('/template/node/article/teaser');
  });
});
