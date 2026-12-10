import { act } from 'react';
import { Provider } from 'react-redux';
import {
  createMemoryRouter,
  Outlet,
  RouterProvider,
  useLocation,
} from 'react-router';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';

import { makeStore } from '@/app/store';
import { getCodeComponentItemPath } from '@/features/build/sections/components';
import { getContentTemplateOverviewPath } from '@/features/build/sections/contentTemplates';
import { getPageTemplateOverviewPath } from '@/features/build/sections/pageTemplates';
import {
  getPatternItemPath,
  PatternCrumb,
  PatternEditorActions,
} from '@/features/build/sections/patterns';
import { BUILD_SECTIONS } from '@/features/build/shell/buildSections';
import BuildShell, {
  BuildIndexRedirect,
  BuildUnknownRedirect,
} from '@/features/build/shell/BuildShell';
import { setStatus } from '@/features/code-editor/codeEditorSlice';
import {
  selectLastBuildPath,
  selectLastBuildSection,
  setLastBuildLocation,
  setReturnTo,
} from '@/features/ui/uiSlice';
import { componentAndLayoutApi } from '@/services/componentAndLayout';

import type { AppStore } from '@/app/store';
import type { BuildRouteHandle } from '@/features/build/shell/buildRoute';

// URL-encoded slashes, as in ?from=%2Feditor.
// @cspell:ignore Feditor Fcanvas Fcomponent Fabc Fbuild Fpatterns

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
  settings: {} as Record<string, unknown>,
  headless: undefined as unknown,
  codeComponents: undefined as unknown,
  // How the code components' request is going, e.g. { isError: true }.
  codeComponentsState: {} as { isLoading?: boolean; isError?: boolean },
  refetchCodeComponents: vi.fn(),
  reviewFails: false,
  refetchChanges: vi.fn(),
}));

vi.mock('@assets/icons/folder.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
  hasPermissions: (permissions: string[]) =>
    permissions.every((permission) => mocks.permissions.includes(permission)),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => mocks.settings,
}));

vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: () => mocks.headless,
}));

// Vite turns these into components; tests get plain icons.
vi.mock('@assets/icons/brand-kit.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/extension-sm.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/cms.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/template.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/headless.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/global-css.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/drop.svg?react', () => ({
  default: () => <svg />,
}));

// The top bar's and editors' own parts are tested on their own.
vi.mock('@/components/review/UnpublishedChanges', () => ({
  default: () => {
    // As it does when the unpublished changes can't be loaded.
    if (mocks.reviewFails) {
      throw new Error('Internal Server Error');
    }
    return <button type="button">Review changes</button>;
  },
}));
vi.mock('@/features/notifications/NotificationBell', () => ({
  default: () => null,
}));
vi.mock('@/components/UndoRedo', () => ({
  default: () => <div>Undo and redo</div>,
}));
vi.mock('@/components/PreviewControls', () => ({ default: () => null }));
vi.mock('@/app/Dialogs', () => ({ default: () => null }));
vi.mock('@/components/sidePanel/PrimaryPanel', () => ({
  default: ({ panels }: { panels?: string[] }) => (
    <div data-testid="primary-panel">{panels?.join(',')}</div>
  ),
}));

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPatternsQuery: () => ({
    data: {
      hero: { id: 'hero', name: 'Hero' },
      card: { id: 'card', name: 'Card' },
    },
  }),
}));
vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetCodeComponentsQuery: () => ({
    data: mocks.codeComponents,
    ...mocks.codeComponentsState,
    refetch: mocks.refetchCodeComponents,
  }),
  useGetContentTemplatesQuery: () => ({ data: undefined }),
  useGetFoldersQuery: () => ({ data: undefined }),
}));
vi.mock('@/services/brandKit', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetBrandKitQuery: () => ({ data: { colors: [] } }),
}));
vi.mock('@/services/pageVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPageVariantsQuery: () => ({ data: undefined }),
}));
vi.mock('@/services/pendingChangesApi', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetAllPendingChangesQuery: () => ({
    data: {
      a: { entity_type: 'pattern' },
      b: { entity_type: 'canvas_page' },
    },
    refetch: mocks.refetchChanges,
  }),
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const handle = (build: BuildRouteHandle['build']): BuildRouteHandle => ({
  build,
});

const renderBuild = (location: string, store: AppStore = makeStore()) => {
  const router = createMemoryRouter(
    [
      {
        element: (
          <Provider store={store}>
            <Theme>
              <Outlet />
              <Location />
            </Theme>
          </Provider>
        ),
        children: [
          {
            element: <BuildShell />,
            children: [
              { path: '/build', element: <BuildIndexRedirect /> },
              { path: '/build/*', element: <BuildUnknownRedirect /> },
              ...BUILD_SECTIONS.map((section) => ({
                path: section.path,
                element: <h1>{section.label} section</h1>,
                handle: handle({ section: section.id }),
              })),
              {
                path: '/build/components/:itemId',
                element: <div>Code component</div>,
                handle: handle({ section: 'components' }),
              },
              {
                path: '/build/patterns/:itemId',
                element: <div>Pattern</div>,
                handle: handle({ section: 'patterns' }),
              },
              {
                path: '/build/content-templates/:itemId',
                element: <div>Content template</div>,
                handle: handle({ section: 'content-templates' }),
              },
              {
                path: '/build/page-templates/:itemId',
                element: <div>Page template</div>,
                handle: handle({ section: 'page-templates' }),
              },
              {
                path: '/code-editor/component/:codeComponentId',
                element: <div>Code editor</div>,
                handle: handle({
                  section: 'components',
                  editor: true,
                  overview: ({ codeComponentId }) =>
                    codeComponentId
                      ? getCodeComponentItemPath(codeComponentId)
                      : null,
                }),
              },
              {
                path: '/template/:entityType/:bundle/:viewMode/:previewEntityId?',
                element: <div>Content template editor</div>,
                handle: handle({
                  section: 'content-templates',
                  editor: true,
                  overview: getContentTemplateOverviewPath,
                }),
              },
              {
                // AppRoutes shares /editor/:entityType/:entityId with Edit's
                // pages, which these tests render outside the shell.
                path: '/editor/page_variant/:entityId',
                element: <div>Page template editor</div>,
                handle: handle({
                  section: 'page-templates',
                  editor: true,
                  overview: (params) =>
                    getPageTemplateOverviewPath({
                      ...params,
                      entityType: 'page_variant',
                    }),
                }),
              },
              {
                path: '/app/:extensionId',
                element: <div>Extension page</div>,
              },
              {
                path: '/pattern/:patternId',
                element: <div>Pattern editor</div>,
                handle: handle({
                  section: 'patterns',
                  editor: true,
                  Item: PatternCrumb,
                  ItemActions: PatternEditorActions,
                  overview: ({ patternId }) =>
                    patternId ? getPatternItemPath(patternId) : null,
                }),
              },
            ],
          },
          { path: '/editor', element: <div>Edit home</div> },
          { path: '/editor/*', element: <div>Edit page</div> },
        ],
      },
    ],
    { initialEntries: [location] },
  );
  render(<RouterProvider router={router} />);
  return store;
};

const location = () => screen.getByTestId('location').textContent;
const nav = () => screen.getByRole('navigation', { name: 'Build' });

describe('BuildShell', () => {
  beforeEach(() => {
    mocks.permissions = ['patterns', 'brandKit', 'contentTemplates'];
    mocks.settings = {};
    mocks.headless = undefined;
    mocks.codeComponents = undefined;
    mocks.codeComponentsState = {};
    mocks.reviewFails = false;
  });

  afterEach(() => {
    window.sessionStorage.clear();
  });

  it('sends users who may not build to the Edit home, and says why once', async () => {
    const info = vi.spyOn(toast, 'info');
    mocks.permissions = [];
    renderBuild('/build/patterns');
    expect(location()).toBe('/editor');
    // Once the page has mounted, and its toaster with it.
    await waitFor(() =>
      expect(info).toHaveBeenCalledWith(
        "You don't have access to Build.",
        expect.objectContaining({ id: 'canvas-build-no-access' }),
      ),
    );
  });

  it('sends users who may not build back to the page they came from', () => {
    mocks.permissions = [];
    const store = renderBuild(
      '/build/brand-kit?from=%2Feditor%2Fcanvas_page%2F7',
    );
    expect(location()).toBe('/editor/canvas_page/7');
    // Nothing is remembered for them.
    expect(selectLastBuildPath(store.getState())).toBeNull();
  });

  it('opens the first section the user may use at /build, keeping ?from=', () => {
    renderBuild('/build?from=%2Feditor%2Fcanvas_page%2F7');
    expect(location()).toBe('/build/patterns?from=%2Feditor%2Fcanvas_page%2F7');
  });

  it('shows no item, menu or Done in an editor of a section the user may not use', () => {
    mocks.permissions = ['brandKit', 'contentTemplates'];
    renderBuild('/pattern/hero');
    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent(/^Patterns$/);
    expect(screen.queryByTestId('canvas-build-item-crumb')).toBeNull();
    expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });

  it('says that a link to no Build page went to a section', async () => {
    const info = vi.spyOn(toast, 'info');
    renderBuild('/build/nonexistent?from=%2Feditor%2Fcanvas_page%2F7');
    expect(location()).toBe('/build/patterns?from=%2Feditor%2Fcanvas_page%2F7');
    await waitFor(() =>
      expect(info).toHaveBeenCalledWith(
        "That page isn't in Build.",
        expect.objectContaining({ id: 'canvas-build-unknown' }),
      ),
    );
  });

  it('treats Headless frontends as no Build page on a site without them', async () => {
    const info = vi.spyOn(toast, 'info');
    renderBuild('/build/headless');
    expect(location()).toBe('/build/patterns');
    await waitFor(() =>
      expect(info).toHaveBeenCalledWith(
        "That page isn't in Build.",
        expect.anything(),
      ),
    );
  });

  it('says a user may not use Headless frontends on a site that has them', () => {
    mocks.settings = { headlessFrontendsAvailable: true };
    renderBuild('/build/headless');
    expect(location()).toBe('/build/headless');
    expect(
      screen.getByText("You don't have access to headless frontends"),
    ).toBeInTheDocument();
  });

  it("leaves Editors' library out for users who may change nothing in it", () => {
    mocks.permissions = ['brandKit', 'folders'];
    renderBuild('/build');
    expect(location()).toBe('/build/brand-kit');
    expect(
      within(nav()).queryByRole('link', { name: /Editors' library/ }),
    ).not.toBeInTheDocument();
  });

  it("opens Editors' library at /build for users who may change it", () => {
    mocks.permissions = ['brandKit', 'components'];
    renderBuild('/build');
    expect(location()).toBe('/build/library');
  });

  it('opens the last section at /build while the user may still use it', () => {
    const store = makeStore();
    store.dispatch(
      setLastBuildLocation({ path: '/build/brand-kit', section: 'brand-kit' }),
    );
    renderBuild('/build', store);
    expect(location()).toBe('/build/brand-kit');
  });

  it('skips a last section the user may no longer use', () => {
    const store = makeStore();
    store.dispatch(
      setLastBuildLocation({
        path: '/build/page-templates',
        section: 'page-templates',
      }),
    );
    renderBuild('/build', store);
    expect(location()).toBe('/build/patterns');
  });

  it('lists the sections the user may use, in labeled groups, with counts', () => {
    renderBuild('/build/patterns');
    const links = within(nav()).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Patterns2',
      'Content templates',
      'Brand kit',
      // The patterns editors can add: the user manages patterns only.
      "Editors' library2 of 22 of 2 shown to editors",
      // Pinned to the end, apart. One change to a Build item; page changes
      // are not counted.
      'Unpublished changes1',
    ]);
    expect(
      within(nav()).getByRole('group', { name: 'Layouts' }),
    ).toHaveTextContent('LayoutsPatterns2Content templates');
    // Every group is named by its label, words and all.
    within(nav())
      .getAllByRole('group')
      .forEach((group) => expect(group).toHaveAccessibleName());
    expect(
      within(nav()).getByRole('group', { name: 'What editors see' }),
    ).toHaveTextContent("Editors' library");
    expect(
      within(nav()).getByRole('link', { current: 'page' }),
    ).toHaveTextContent('Patterns');
  });

  it('records the Build location and section, without ?from=', () => {
    const store = renderBuild(
      '/build/patterns?q=hero&from=%2Feditor%2Fcanvas_page%2F7',
    );
    expect(selectLastBuildPath(store.getState())).toBe(
      '/build/patterns?q=hero',
    );
    expect(selectLastBuildSection(store.getState())).toBe('patterns');
  });

  it('keeps the Build route a page extension in both modes was opened from', () => {
    mocks.settings = {
      pageExtensions: [{ id: 'both', name: 'Both', modes: ['edit', 'build'] }],
    };
    const store = renderBuild('/app/both?from=%2Fbuild%2Fpatterns');
    expect(selectLastBuildPath(store.getState())).toBe(
      '/app/both?from=%2Fbuild%2Fpatterns',
    );
  });

  it('keeps the page Build was entered from on its navigation links', () => {
    renderBuild('/build/patterns?from=%2Feditor%2Fcanvas_page%2F7');
    fireEvent.click(within(nav()).getByRole('link', { name: 'Brand kit' }));
    expect(location()).toBe(
      '/build/brand-kit?from=%2Feditor%2Fcanvas_page%2F7',
    );
  });

  it("says so in a section the user can't use, and keeps the navigation", () => {
    renderBuild('/build/page-templates');
    expect(
      screen.getByRole('heading', {
        name: "You don't have access to page templates",
      }),
    ).toBeInTheDocument();
    // With the way to a section they may use.
    expect(screen.getByRole('link', { name: /^Go to / })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/build\//),
    );
    expect(nav()).toBeInTheDocument();
  });

  it('shows the breadcrumb with the way back to the page Build was entered from', () => {
    const store = makeStore();
    store.dispatch(
      setReturnTo({ path: '/editor/canvas_page/7', label: 'Pricing' }),
    );
    renderBuild('/build/patterns', store);
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    // The section is the current crumb: there is no "Build" root.
    expect(crumbs).toHaveTextContent(/^PricingPatterns$/);
    expect(crumbs.querySelector('[aria-current="page"]')).toHaveTextContent(
      'Patterns',
    );

    fireEvent.click(
      within(crumbs).getByRole('link', { name: 'Back to Pricing' }),
    );
    expect(location()).toBe('/editor/canvas_page/7');
  });

  it('keeps Build when the review button fails, and loads the changes again from it', () => {
    mocks.reviewFails = true;
    // React reports the error the boundary catches.
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    try {
      renderBuild('/build/patterns');
      expect(nav()).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', { name: "Couldn't load changes" }),
      );
      expect(mocks.refetchChanges).toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('finds items of every kind with "Search Build", and opens the editor with Enter', async () => {
    renderBuild('/build/patterns?from=/editor/canvas_page/7');
    fireEvent.click(screen.getByTestId('canvas-build-search'));
    const search = await screen.findByRole('combobox', {
      name: 'Search Build',
    });
    fireEvent.change(search, { target: { value: 'her' } });
    expect(
      screen.getAllByRole('option').map((option) => option.textContent),
    ).toEqual(['Hero']);
    // The part that matches is in bold.
    expect(
      screen.getByRole('option').querySelector('strong'),
    ).toHaveTextContent('Her');

    fireEvent.keyDown(search, { key: 'Enter' });
    expect(location()).toBe('/pattern/hero?from=%2Feditor%2Fcanvas_page%2F7');
  });

  it('opens the item page with ⌥Enter in "Search Build"', async () => {
    mocks.permissions.push('codeComponents');
    mocks.codeComponents = Object.fromEntries(
      ['Card', 'Footer', 'Grid', 'Header', 'Hero', 'Logo'].map((name) => [
        name.toLowerCase(),
        { machineName: name.toLowerCase(), name, status: true },
      ]),
    );
    renderBuild('/build/patterns?from=%2Feditor%2Fcanvas_page%2F7');
    fireEvent.click(screen.getByRole('button', { name: 'Search Build' }));
    const search = await screen.findByRole('combobox', {
      name: 'Search Build',
    });
    const optionsOf = (kind: string) =>
      within(screen.getByRole('group', { name: new RegExp(`^${kind},`) }))
        .getAllByRole('option')
        .map((option) => option.textContent);
    // Without a search, each kind lists its first 5, in the navigation's
    // order, and counts them all.
    expect(
      screen
        .getAllByRole('group')
        .map((group) => group.getAttribute('aria-label')),
    ).toEqual(['Code components, 6', 'Patterns, 2']);
    // Then a row that shows them all, reached with the arrow keys.
    expect(optionsOf('Code components')).toEqual([
      'Card',
      'Footer',
      'Grid',
      'Header',
      'Hero',
      'Show all 6 code components',
    ]);
    fireEvent.keyDown(search, { key: 'ArrowUp' });
    fireEvent.keyDown(search, { key: 'ArrowUp' });
    fireEvent.keyDown(search, { key: 'ArrowUp' });
    expect(
      screen.getByRole('option', { name: 'Show all 6 code components' }),
    ).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Show all')).toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(location()).toBe(
      '/build/components?from=%2Feditor%2Fcanvas_page%2F7',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Search Build' }));
    await screen.findByRole('combobox', { name: 'Search Build' });
    // A search keeps the kinds.
    fireEvent.change(screen.getByRole('combobox', { name: 'Search Build' }), {
      target: { value: 'card' },
    });
    expect(optionsOf('Code components')).toEqual(['Card']);
    expect(optionsOf('Patterns')).toEqual(['Card']);
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search Build' }), {
      key: 'Enter',
      altKey: true,
    });
    expect(location()).toBe(
      '/build/components/card?from=%2Feditor%2Fcanvas_page%2F7',
    );
  });

  it('shows the machine name of an item only it matches, and says when nothing matches', async () => {
    mocks.permissions.push('codeComponents');
    mocks.codeComponents = {
      promo_banner: {
        machineName: 'promo_banner',
        name: 'Banner',
        status: true,
      },
    };
    renderBuild('/build/patterns');
    fireEvent.click(screen.getByRole('button', { name: 'Search Build' }));
    const search = await screen.findByRole('combobox', {
      name: 'Search Build',
    });
    expect(screen.getByText('Open editor')).toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'promo' } });
    // Its machine name follows its name, the match in bold.
    const machineName = within(screen.getByRole('option')).getByTitle(
      'promo_banner',
    );
    expect(machineName.querySelector('strong')).toHaveTextContent('promo');
    fireEvent.change(search, { target: { value: 'zzz' } });
    // In place of the list, which holds only options.
    expect(screen.getByText('No results for “zzz”')).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(search).toHaveAttribute('aria-expanded', 'false');
    // Said once typing pauses.
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'No results for “zzz”',
      ),
    );
    // Nothing to open: only Close is hinted. The others keep their place.
    expect(
      screen.getByText('Open editor').closest('[aria-hidden="true"]'),
    ).not.toBeNull();
    expect(screen.getByText('Close')).toBeInTheDocument();
  });

  it('keeps a place in "Search Build" for a kind that is loading', async () => {
    mocks.permissions.push('codeComponents');
    mocks.codeComponentsState = { isLoading: true };
    renderBuild('/build/patterns');
    fireEvent.click(screen.getByRole('button', { name: 'Search Build' }));
    const search = await screen.findByRole('combobox', {
      name: 'Search Build',
    });
    // A kind that is loading keeps its place, with placeholder rows.
    expect(
      screen.getByRole('group', { name: 'Code components' }),
    ).toHaveAttribute('aria-busy', 'true');
    // While it loads, a search that the loaded kinds don't match isn't "No
    // results".
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.queryByText(/No results/)).not.toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: 'Code components' }),
    ).toBeInTheDocument();
  });

  it('says in "Search Build" which kinds failed to load, and tries again with Enter', async () => {
    mocks.permissions.push('codeComponents');
    mocks.codeComponentsState = { isError: true };
    renderBuild('/build/patterns');
    fireEvent.click(screen.getByRole('button', { name: 'Search Build' }));
    const search = await screen.findByRole('combobox', {
      name: 'Search Build',
    });
    const retry = within(
      screen.getByRole('group', { name: 'Code components' }),
    ).getByRole('option', { name: /Couldn't load code components\./ });
    expect(retry).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByText('Try again')).toHaveLength(2);
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(mocks.refetchCodeComponents).toHaveBeenCalled();
    // A search for what didn't load says so, not "No results".
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.queryByText(/No results/)).not.toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: /Couldn't load code components\./ }),
    ).toBeInTheDocument();
  });

  it.each(['/build/components', '/build/global-css'])(
    'sends a link to %s to Headless frontends while a headless frontend is set',
    async (path) => {
      const info = vi.spyOn(toast, 'info');
      mocks.permissions.push('codeComponents');
      mocks.settings = { canAdministerHeadlessFrontends: true };
      mocks.headless = { frontends: [{ id: 'next' }] };
      renderBuild(path);
      expect(location()).toBe('/build/headless');
      await waitFor(() =>
        expect(info).toHaveBeenCalledWith(
          'Code components and Global CSS are off while a headless frontend is set.',
          expect.anything(),
        ),
      );
      expect(within(nav()).queryByText('Global CSS')).not.toBeInTheDocument();
    },
  );

  it('lists Global CSS under Code for users who may change code components', () => {
    mocks.permissions.push('codeComponents');
    renderBuild('/build/global-css');
    expect(
      within(nav()).getByRole('group', { name: 'Code' }),
    ).toHaveTextContent('CodeCode componentsGlobal CSS');
    expect(
      within(nav()).getByRole('link', { current: 'page' }),
    ).toHaveTextContent('Global CSS');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Global CSS section',
    );
  });

  it('gives focus back to where it was when "Search Build" closes', async () => {
    renderBuild('/pattern/hero');
    const field = document.createElement('textarea');
    document.body.append(field);
    field.focus();

    fireEvent.keyDown(field, { key: 'k', code: 'KeyK', metaKey: true });
    const search = await screen.findByRole('combobox', {
      name: 'Search Build',
    });
    fireEvent.keyDown(search, { key: 'Escape' });
    await waitFor(() => expect(field).toHaveFocus());
    field.remove();
  });

  describe('in an editor', () => {
    it('narrows the navigation to a rail, with Add and Layers', async () => {
      renderBuild('/pattern/hero');
      // "Search Build" is a magnifier in an editor.
      expect(screen.getByTestId('canvas-build-search')).toHaveAccessibleName(
        'Search Build',
      );
      // The magnifier opens the search.
      fireEvent.click(screen.getByTestId('canvas-build-search'));
      expect(
        await screen.findByRole('combobox', { name: 'Search Build' }),
      ).toBeInTheDocument();
      const search = screen.getByRole('combobox', { name: 'Search Build' });
      fireEvent.keyDown(search, { key: 'Escape' });
      await waitFor(() =>
        expect(
          screen.queryByRole('combobox', { name: 'Search Build' }),
        ).not.toBeInTheDocument(),
      );
      expect(
        within(nav()).getByRole('link', { name: 'Patterns', current: 'page' }),
      ).toBeInTheDocument();
      // Add and Layers are the editor's toolbar, apart from the navigation.
      const toolbar = screen.getByRole('toolbar', { name: 'Editor panels' });
      expect(
        within(toolbar).getByRole('button', { name: 'Add' }),
      ).toBeVisible();
      expect(
        within(nav()).queryByRole('button', { name: 'Add' }),
      ).not.toBeInTheDocument();
      expect(screen.getByTestId('primary-panel')).toHaveTextContent(
        'library,layers',
      );

      const toggle = screen.getByRole('button', {
        name: 'Build navigation',
        expanded: false,
      });
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const overlay = screen.getByRole('dialog', { name: 'Build navigation' });
      expect(overlay).toHaveTextContent('Brand kit');
      // Focus starts on the current section.
      await waitFor(() =>
        expect(
          within(overlay).getByRole('link', { current: 'page' }),
        ).toHaveFocus(),
      );

      // Escape closes it and gives focus back to "»".
      fireEvent.keyDown(overlay, { key: 'Escape' });
      expect(
        screen.queryByRole('dialog', { name: 'Build navigation' }),
      ).not.toBeInTheDocument();
      await waitFor(() => expect(toggle).toHaveFocus());

      // The same button closes it too.
      fireEvent.click(toggle);
      fireEvent.click(toggle);
      expect(
        screen.queryByRole('dialog', { name: 'Build navigation' }),
      ).not.toBeInTheDocument();
    });

    it('names the item in the breadcrumb, with a switcher to the others', () => {
      renderBuild('/pattern/hero?from=%2Feditor%2Fcanvas_page%2F7');
      const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
      // "← <page>" is first in the editor too, as on list and item pages.
      expect(crumbs).toHaveTextContent(/Patterns\/Hero$/);
      expect(
        within(crumbs).getByRole('link', { name: /^Back to/ }),
      ).toBeInTheDocument();
      expect(
        within(crumbs).getByRole('link', { name: 'Patterns' }),
      ).toHaveAttribute(
        'href',
        '/build/patterns?from=%2Feditor%2Fcanvas_page%2F7',
      );

      fireEvent.click(screen.getByTestId('canvas-build-item-crumb'));
      fireEvent.click(screen.getByRole('option', { name: 'Card' }));
      // The page Build was opened from goes along.
      expect(location()).toBe('/pattern/card?from=%2Feditor%2Fcanvas_page%2F7');

      // Enter opens the active item. A few items have no search field.
      fireEvent.click(screen.getByTestId('canvas-build-item-crumb'));
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
      const list = screen.getByRole('listbox', { name: 'Patterns' });
      fireEvent.keyDown(list, { key: 'ArrowDown' });
      fireEvent.keyDown(list, { key: 'Enter' });
      expect(location()).toBe('/pattern/hero?from=%2Feditor%2Fcanvas_page%2F7');
    });

    it('moves through the switcher with the keyboard, from the open item', () => {
      renderBuild('/pattern/card');
      fireEvent.click(screen.getByTestId('canvas-build-item-crumb'));
      // A few items: the list takes focus and the keys.
      const search = screen.getByRole('listbox', { name: 'Patterns' });
      expect(search).toHaveFocus();
      // The open item is checked and active at first.
      const card = screen.getByRole('option', { name: 'Card' });
      expect(card).toHaveAttribute('aria-current', 'true');
      expect(card).toHaveAttribute('aria-selected', 'true');
      expect(search).toHaveAttribute('aria-activedescendant', card.id);

      // Arrow keys wrap around; ⌥Enter opens the item page instead.
      fireEvent.keyDown(search, { key: 'ArrowDown' });
      const hero = screen.getByRole('option', { name: 'Hero' });
      expect(search).toHaveAttribute('aria-activedescendant', hero.id);
      fireEvent.keyDown(search, { key: 'ArrowDown' });
      expect(search).toHaveAttribute('aria-activedescendant', card.id);
      fireEvent.keyDown(search, { key: 'End' });
      fireEvent.keyDown(search, { key: 'Enter', altKey: true });
      expect(location()).toBe('/build/patterns/hero');
    });

    it("offers the item's actions next to the breadcrumb", () => {
      renderBuild('/pattern/hero');
      // Radix opens menus on pointer down, or with Enter.
      fireEvent.keyDown(screen.getByTestId('canvas-build-item-actions'), {
        key: 'Enter',
      });
      expect(
        screen.getAllByRole('menuitem').map((item) => item.textContent),
      ).toEqual(['Overview', 'Rename…', 'Delete…']);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Overview' }));
      expect(location()).toBe('/build/patterns/hero');
    });

    it('goes to the item page with "Done" when not opened from a page', () => {
      renderBuild('/pattern/hero');
      expect(screen.getByText('Undo and redo')).toBeInTheDocument();
      act(() => screen.getByRole('button', { name: 'Done' }).click());
      expect(location()).toBe('/build/patterns/hero');
    });

    it('goes to the code component\'s item page with "Done" when not opened from a page', () => {
      mocks.permissions.push('codeComponents');
      renderBuild('/code-editor/component/card');
      act(() => screen.getByRole('button', { name: 'Done' }).click());
      expect(location()).toBe('/build/components/card');
    });

    it('goes to the content template\'s item page with "Done" when not opened from a page', () => {
      renderBuild('/template/node/article/full/3');
      act(() => screen.getByRole('button', { name: 'Done' }).click());
      expect(location()).toBe('/build/content-templates/node.article.full');
    });

    it('goes to the page template\'s item page with "Done" when not opened from a page', () => {
      mocks.permissions.push('pageVariants');
      renderBuild('/editor/page_variant/theme_stark');
      act(() => screen.getByRole('button', { name: 'Done' }).click());
      expect(location()).toBe('/build/page-templates/theme_stark');
    });

    it('waits for a save in flight before leaving, without asking', () => {
      const store = makeStore();
      store.dispatch(setStatus({ isSaving: true }));
      renderBuild('/pattern/hero', store);
      // The label stays put while the editor saves.
      const done = screen.getByRole('button', { name: 'Done' });

      act(() => done.click());
      // A spinner takes the label's place, at the same width.
      expect(done).toHaveAttribute('aria-busy', 'true');
      expect(done).toBeDisabled();
      expect(done).toHaveAccessibleName('Done');
      expect(location()).toBe('/pattern/hero');

      act(() => {
        store.dispatch(setStatus({ isSaving: false }));
      });
      expect(location()).toBe('/build/patterns/hero');
    });

    it('names a page it was opened from in a new tab, from usage already loaded', async () => {
      const store = makeStore();
      await store.dispatch(
        componentAndLayoutApi.util.upsertQueryData(
          'getComponentUsageDetails',
          'js.card',
          { content: [{ id: '7', type: 'canvas_page', title: 'Pricing' }] },
        ),
      );
      renderBuild('/pattern/hero?from=%2Feditor%2Fcanvas_page%2F7', store);
      const done = screen.getByRole('button', { name: 'Done' });
      // Its tooltip names the page it goes back to.
      fireEvent.focus(done);
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Back to PricingChanges save automatically',
      );
    });

    it('goes back to the page, with its component, when opened from one', () => {
      const store = makeStore();
      store.dispatch(
        setReturnTo({ path: '/editor/canvas_page/7', label: 'Pricing' }),
      );
      renderBuild(
        '/pattern/hero?from=%2Feditor%2Fcanvas_page%2F7%2Fcomponent%2Fabc',
        store,
      );
      act(() => screen.getByRole('button', { name: 'Done' }).click());
      expect(location()).toBe('/editor/canvas_page/7/component/abc');
    });
  });
});
