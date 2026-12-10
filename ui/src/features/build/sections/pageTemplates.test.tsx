import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { makeStore } from '@/app/store';
import {
  getPageTemplateRegions,
  PageTemplateCrumb,
  PageTemplateEditorActions,
  PageTemplateItemPage,
  PageTemplatesSection,
} from '@/features/build/sections/pageTemplates';

import type { PageVariantComponentTreeItemResponse } from '@/types/PageVariant';

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  updateFails: false,
  toastError: vi.fn(),
  setDefault: vi.fn(),
  create: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('@assets/icons/folder.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(mocks.toast, { error: mocks.toastError }),
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: () => true,
  hasPermissions: () => true,
}));

vi.mock('@assets/icons/template.svg?react', () => ({
  default: () => <svg />,
}));

const item = (
  uuid: string,
  componentId: string,
  parent?: [string, string],
): PageVariantComponentTreeItemResponse => ({
  uuid,
  component_id: componentId,
  component_version: 'abc',
  inputs: [],
  parent_uuid: parent?.[0] ?? null,
  slot: parent?.[1] ?? null,
});

const starkTree = [
  item('root', 'theme_page_template.stark'),
  item('menu', 'block.menu', ['root', 'header']),
  item('logo', 'block.logo', ['root', 'header']),
  item('content', 'marker.page_content', ['root', 'content']),
];

const variants = {
  theme_stark: {
    id: 'theme_stark',
    label: 'Stark theme',
    description: 'Header, menu, footer',
    status: true,
    component_tree: starkTree,
  },
  landing: {
    id: 'landing',
    label: 'Landing',
    description: null,
    status: false,
    component_tree: [item('marker', 'marker.page_content')],
  },
};

const components = {
  'theme_page_template.stark': {
    id: 'theme_page_template.stark',
    metadata: {
      slots: {
        header: { title: 'Header' },
        content: { title: 'Content' },
        footer: { title: 'Footer' },
      },
    },
  },
  'marker.page_content': { id: 'marker.page_content', version: 'abc' },
};

vi.mock('@/services/pageVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPageVariantsQuery: () => ({ data: variants }),
  useGetDefaultPageVariantQuery: () => ({
    data: { default_page_variant: 'theme_stark' },
  }),
  useCreatePageVariantMutation: () => [
    (body: { id: string }) => {
      mocks.create(body);
      return { unwrap: () => Promise.resolve({ ...body }) };
    },
    { isLoading: false, reset: () => {} },
  ],
  useUpdatePageVariantMutation: () => [
    (args: unknown) => {
      mocks.update(args);
      return {
        unwrap: () =>
          mocks.updateFails ? Promise.reject(new Error()) : Promise.resolve(),
      };
    },
    { isLoading: false, reset: () => {} },
  ],
  useDeletePageVariantMutation: () => [
    () => Promise.resolve({}),
    { isLoading: false, reset: () => {} },
  ],
  useSetDefaultPageVariantMutation: () => [
    (id: string) => {
      mocks.setDefault(id);
      return { unwrap: () => Promise.resolve({}) };
    },
  ],
}));

const template = (
  bundle: string,
  viewMode: string,
  extra: Record<string, unknown> = {},
) => ({
  id: `node.${bundle}.${viewMode}`,
  entityType: 'node',
  bundle,
  viewMode,
  viewModeLabel: viewMode === 'full' ? 'Full content' : 'Teaser',
  label: bundle,
  status: true,
  pageVariant: null,
  ...extra,
});

vi.mock(import('@/services/componentAndLayout'), async (importOriginal) => ({
  ...(await importOriginal()),
  useGetComponentsQuery: (() => ({ data: components })) as never,
  useGetContentTemplatesQuery: (() => ({
    data: {
      node: {
        label: 'Content types',
        entityTypeLabel: 'Content',
        bundles: {
          article: {
            label: 'Article',
            viewModes: {
              full: template('article', 'full'),
              teaser: template('article', 'teaser'),
            },
          },
          page: {
            label: 'Basic page',
            viewModes: {
              full: template('page', 'full', { pageVariant: 'landing' }),
            },
          },
        },
      },
    },
    isLoading: false,
    isError: false,
  })) as never,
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
        path: '/build/page-templates',
        element: withLocation(<PageTemplatesSection />),
      },
      {
        path: '/build/page-templates/:itemId',
        element: withLocation(
          <>
            <PageTemplateCrumb />
            <PageTemplateItemPage />
          </>,
        ),
      },
      {
        path: '/editor/:entityType/:entityId',
        element: withLocation(
          <>
            <PageTemplateCrumb />
            <PageTemplateEditorActions />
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

const location = () =>
  decodeURIComponent(screen.getByTestId('location').textContent ?? '');

describe('getPageTemplateRegions', () => {
  it("lists the regions of the theme's page template, with their components", () => {
    expect(
      getPageTemplateRegions(starkTree, components as never).map(
        ({ label, components: count, hasPageContent }) => [
          label,
          count,
          hasPageContent,
        ],
      ),
    ).toEqual([
      ['Header', 2, false],
      ['Content', 0, true],
      ['Footer', 0, false],
    ]);
  });

  it('lists a "Page content" marker at the top as a region of its own', () => {
    expect(
      getPageTemplateRegions(variants.landing.component_tree, undefined),
    ).toEqual([
      {
        id: 'marker',
        label: 'Page content',
        components: 0,
        hasPageContent: true,
      },
    ]);
  });
});

describe('PageTemplatesSection', () => {
  beforeEach(() => {
    mocks.update.mockClear();
    mocks.setDefault.mockClear();
    mocks.create.mockClear();
  });

  it('lists the default first, with what uses each page template', async () => {
    renderAt('/build/page-templates');

    const names = screen
      .getAllByRole('row')
      .map((row) => row.getAttribute('aria-label'))
      .filter(Boolean);
    expect(names).toEqual(['Stark theme', 'Landing']);

    const stark = within(screen.getByRole('row', { name: 'Stark theme' }));
    expect(stark.getByText('Default')).toBeInTheDocument();
    // The description is in the name's tooltip, not a column.
    expect(stark.queryByText('Header, menu, footer')).not.toBeInTheDocument();
    await userEvent.hover(stark.getByText('Stark theme'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Header, menu, footer',
    );
    expect(
      stark.getByText('All other pages · 1 content template'),
    ).toBeInTheDocument();

    const landing = within(screen.getByRole('row', { name: 'Landing' }));
    expect(landing.getByText('Disabled')).toBeInTheDocument();
    expect(
      landing.getByText('Pages that choose it · 1 content template'),
    ).toBeInTheDocument();
  });

  it('keeps the default from being deleted, says why, and offers no Disable', async () => {
    renderAt('/build/page-templates');
    await userEvent.click(
      screen.getByRole('button', { name: 'More for Stark theme' }),
    );
    const menu = within(screen.getByRole('menu'));
    // It is already the default: no "Set as default", and it can't be
    // disabled.
    expect(
      menu.getAllByRole('menuitem').map((menuItem) => menuItem.textContent),
    ).toEqual(['Edit layout', 'Edit details…', 'Duplicate', 'Delete…']);
    const remove = menu.getByRole('menuitem', { name: 'Delete…' });
    expect(remove).toHaveAttribute('aria-disabled', 'true');
    expect(remove).toHaveAccessibleDescription(
      'This is the default. Set another default first.',
    );
    await userEvent.click(remove);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('enables a disabled page template before it can be the default', async () => {
    renderAt('/build/page-templates');
    await userEvent.click(
      screen.getByRole('button', { name: 'More for Landing' }),
    );
    const menu = within(screen.getByRole('menu'));
    const setDefault = menu.getByRole('menuitem', { name: 'Set as default' });
    expect(setDefault).toHaveAttribute('aria-disabled', 'true');
    expect(setDefault).toHaveAccessibleDescription('Enable it first.');
    await userEvent.click(menu.getByRole('menuitem', { name: 'Enable' }));
    expect(mocks.update).toHaveBeenCalledWith({ id: 'landing', status: true });
  });

  it('says so when a page template could not be enabled', async () => {
    mocks.updateFails = true;
    renderAt('/build/page-templates');
    await userEvent.click(
      screen.getByRole('button', { name: 'More for Landing' }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Enable' }));
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Couldn't enable Landing. Try again.",
        expect.anything(),
      ),
    );
    mocks.updateFails = false;
  });

  it('opens a new page template in its editor', async () => {
    renderAt('/build/page-templates?from=/editor/canvas_page/6');
    await userEvent.click(
      screen.getByRole('button', { name: 'New page template' }),
    );
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Blog');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(mocks.create).toHaveBeenCalled();
    await waitFor(() =>
      expect(location()).toBe(
        '/editor/page_variant/blog?from=/editor/canvas_page/6',
      ),
    );
  });

  it('says a duplicate was made, with a way to open it', async () => {
    renderAt('/build/page-templates?from=/editor/canvas_page/6');
    await userEvent.click(
      screen.getByRole('button', { name: 'More for Landing' }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    const [message, options] = mocks.toast.mock.calls[0];
    const { id } = mocks.create.mock.calls[0][0];
    expect(message).toMatch(/ created$/);
    expect(options.action.label).toBe('Open');
    await act(async () => {
      options.action.onClick();
    });
    await waitFor(() =>
      expect(location()).toBe(
        `/build/page-templates/${id}?from=/editor/canvas_page/6`,
      ),
    );
  });
});

describe('PageTemplateItemPage', () => {
  it('says what uses it, with links, and lists its regions', () => {
    renderAt('/build/page-templates/theme_stark');

    expect(
      screen.getByRole('heading', { name: 'Stark theme', level: 1 }),
    ).toBeInTheDocument();
    const usedBy = within(screen.getByTestId('canvas-build-item-used-by'));
    expect(usedBy.getByText('Article · Full content')).toBeInTheDocument();
    expect(
      usedBy.getByRole('link', { name: 'Open Article · Full content' }),
    ).toHaveAttribute('href', '/build/content-templates/node.article.full');
    const regions = within(screen.getByTestId('canvas-build-item-regions'));
    expect(regions.getByText('2 components')).toBeInTheDocument();
    expect(regions.getByText('Page content')).toBeInTheDocument();
    // The default can't be disabled: there is no switch. Its header badge
    // says it is the default; Details doesn't again.
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    const details = within(screen.getByRole('region', { name: 'Details' }));
    expect(details.getByText('Enabled')).toBeInTheDocument();
    expect(details.queryByText('Default')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit layout' }));
    expect(location()).toBe('/editor/page_variant/theme_stark');
  });

  it('sets another page template as the default', () => {
    variants.landing.status = true;
    renderAt('/build/page-templates/landing');
    fireEvent.click(screen.getByRole('button', { name: 'Set as default' }));
    expect(mocks.setDefault).toHaveBeenCalledWith('landing');
    variants.landing.status = false;
  });
});

describe('PageTemplateCrumb', () => {
  it('offers the actions next to its name in the editor, Overview first', async () => {
    renderAt('/editor/page_variant/theme_stark?from=/editor/canvas_page/6');

    await userEvent.click(
      screen.getByRole('button', { name: 'More for Stark theme' }),
    );
    const menu = within(screen.getByRole('menu'));
    expect(
      menu.getAllByRole('menuitem').map((menuItem) => menuItem.textContent),
    ).toEqual(['Overview', 'Edit details…', 'Duplicate', 'Delete…']);
    // A lone go action joins the others: one separator, before Delete….
    expect(screen.getAllByRole('separator')).toHaveLength(1);

    await userEvent.click(menu.getByRole('menuitem', { name: 'Overview' }));
    expect(location()).toBe(
      '/build/page-templates/theme_stark?from=/editor/canvas_page/6',
    );
  });
});
