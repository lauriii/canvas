import { act } from 'react';
import { useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AppWrapper from '@tests/vitest/components/AppWrapper';

import { makeStore } from '@/app/store';
import BuildHome from '@/features/build/BuildHome';
import { setLastBuildPart, setReturnTo } from '@/features/ui/uiSlice';

import type { ReturnTo } from '@/features/ui/uiSlice';

// URL-encoded slashes, as in ?from=%2Fbuild.
// @cspell:ignore Fbuild

const mocks = vi.hoisted(() => ({
  permissions: [] as string[],
  settings: {} as Record<string, unknown>,
  pages: [] as Record<string, unknown>[],
  pagesLoading: false,
  components: {} as Record<string, unknown>,
  patterns: {} as Record<string, unknown>,
  setComponentHidden: vi.fn(),
  setPatternHidden: vi.fn(),
}));

vi.mock('@assets/icons/brand-kit.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/headless.svg?react', () => ({
  default: () => <svg />,
}));
vi.mock('@assets/icons/template.svg?react', () => ({
  default: () => <svg />,
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => mocks.settings,
}));

vi.mock('@/hooks/useCanvasHeadlessSettings', () => ({
  useCanvasHeadlessSettings: () => undefined,
}));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetCodeComponentsQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : { card: { name: 'Card' } },
  }),
  useGetContentTemplatesQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip
      ? undefined
      : { node: { bundles: { article: { label: 'Article' } } } },
  }),
  useGetComponentsQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : mocks.components,
    isLoading: false,
  }),
  // No folders: each item follows its own setting, then its default.
  useGetFoldersQuery: () => ({
    data: { folders: {}, componentIndexedFolders: {} },
    isLoading: false,
  }),
  useSetComponentHiddenInEditModeMutation: () => [mocks.setComponentHidden],
  useSetFolderHiddenInEditModeMutation: () => [vi.fn()],
}));

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPatternsQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : mocks.patterns,
    isLoading: false,
  }),
  useSetPatternHiddenInEditModeMutation: () => [mocks.setPatternHidden],
}));

vi.mock('@/services/pageVariants', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPageVariantsQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : { default: { label: 'Default page template' } },
  }),
}));

vi.mock('@/services/content', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetContentListQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip || mocks.pagesLoading ? undefined : { items: mocks.pages },
    isLoading: !skip && mocks.pagesLoading,
  }),
}));

const Location = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
};

const news: ReturnTo = {
  path: '/editor/node/7',
  label: 'News',
  parts: {
    contentTemplate: {
      entityType: 'node',
      bundle: 'article',
      viewMode: 'full',
    },
    pageVariant: 'default',
    codeComponents: ['card'],
  },
};

const renderHome = (returnTo: ReturnTo | null = null) => {
  const store = makeStore();
  if (returnTo) {
    store.dispatch(setReturnTo(returnTo));
  }
  render(
    <AppWrapper store={store} location="/build" path="*">
      <BuildHome />
      <Location />
    </AppWrapper>,
  );
  return store;
};

const click = (name: string) =>
  act(() => screen.getByRole('button', { name }).click());

describe('BuildHome', () => {
  beforeEach(() => {
    mocks.permissions = [
      'codeComponents',
      'contentTemplates',
      'pageVariants',
      'patterns',
      'brandKit',
    ];
    mocks.settings = { canAdministerHeadlessFrontends: true };
    mocks.pages = [];
    mocks.pagesLoading = false;
    mocks.components = {};
    mocks.patterns = {};
    for (const mutation of [mocks.setComponentHidden, mocks.setPatternHidden]) {
      mutation.mockReset();
      mutation.mockReturnValue({ unwrap: () => Promise.resolve() });
    }
  });

  it('explains itself to users who may not build', () => {
    mocks.permissions = ['patterns'];
    mocks.settings = {};
    renderHome();

    expect(
      screen.getByText(
        'Build is for people who set up templates and components.',
      ),
    ).toBeInTheDocument();
    click('Go to pages');
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/editor$/);
  });

  const renderWithLastPart = (path: string, label: string) => {
    const store = makeStore();
    store.dispatch(setLastBuildPart({ path, label }));
    render(
      <AppWrapper store={store} location="/build" path="*">
        <BuildHome />
        <Location />
      </AppWrapper>,
    );
    return store;
  };

  it('leads with the part last opened', () => {
    mocks.patterns = { hero: { id: 'hero', name: 'Hero' } };
    renderWithLastPart('/pattern/hero', 'Hero pattern');

    click('Continue: Hero pattern');
    expect(screen.getByTestId('location')).toHaveTextContent('/pattern/hero');
  });

  it.each([
    ['/pattern/gone', 'Gone pattern'],
    ['/code-editor/component/gone', 'Gone component'],
    ['/editor/page_variant/gone', 'Gone page template'],
    ['/template/node/article/teaser/7', 'Article template'],
  ])(
    'forgets %s when it no longer exists, instead of leading to an error',
    (path, label) => {
      const store = renderWithLastPart(path, label);

      expect(
        screen.queryByRole('button', { name: `Continue: ${label}` }),
      ).toBeNull();
      expect(store.getState().ui.lastBuildPart).toBeNull();
    },
  );

  it('continues with the brand kit as its card opens it', () => {
    const store = makeStore();
    store.dispatch(setReturnTo(news));
    // The page the brand kit was last open over may since have been deleted.
    store.dispatch(
      setLastBuildPart({
        path: '/editor/canvas_page/99?task=brand-kit',
        label: 'Brand kit',
      }),
    );
    render(
      <AppWrapper store={store} location="/build" path="*">
        <BuildHome />
        <Location />
      </AppWrapper>,
    );

    click('Continue: Brand kit');
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/node\/7\?task=brand-kit&from=%2Fbuild$/,
    );
  });

  it('lists the shared parts of the page to return to', () => {
    renderHome(news);

    expect(
      screen.getByRole('heading', { name: 'From News' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Default page template' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Card' })).toBeInTheDocument();
    // The template previews the page itself.
    click('Article template');
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/template/node/article/full/7',
    );
  });

  it('shows the first few code components of the page, then the rest on request', () => {
    renderHome({
      ...news,
      parts: {
        codeComponents: ['card', 'a', 'b', 'c', 'd'],
      },
    });

    expect(screen.getByRole('button', { name: 'Card' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'b' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'c' })).toBeNull();
    click('+2 more code components');
    expect(screen.getByRole('button', { name: 'c' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'd' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /more code components/ }),
    ).toBeNull();
  });

  it('leaves out parts the user may not change', () => {
    mocks.permissions = ['brandKit'];
    renderHome(news);

    expect(screen.queryByRole('heading', { name: 'From News' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Open components' }),
    ).toBeNull();
  });

  it('opens the panel of a card', () => {
    const store = renderHome();

    click('Open components');
    expect(store.getState().primaryPanel.activePanel).toBe('code');
    click('Open templates');
    expect(store.getState().primaryPanel.activePanel).toBe('templates');
    click('Open patterns');
    expect(store.getState().primaryPanel.activePanel).toBe('library');
    expect(store.getState().primaryPanel.manageLibraryTab).toBe('patterns');
  });

  it('opens the brand kit over the page to return to', () => {
    renderHome(news);

    click('Open brand kit');
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/node\/7\?task=brand-kit&from=%2Fbuild$/,
    );
  });

  it('opens the brand kit over the most recent page when no page is known', () => {
    mocks.pages = [
      // Pages the user may not edit are skipped.
      { id: 3, title: 'Locked', links: {} },
      { id: 2, title: 'Pricing', links: { 'edit-form': '/page/2/edit' } },
    ];
    renderHome();

    click('Open brand kit');
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/editor\/canvas_page\/2\?task=brand-kit&from=%2Fbuild$/,
    );
  });

  it('waits for the page list before opening the brand kit', () => {
    mocks.pagesLoading = true;
    renderHome();

    expect(
      screen.getByRole('button', { name: 'Open brand kit' }),
    ).toBeDisabled();
  });

  it('opens the brand kit in place when there is no page at all', () => {
    renderHome();

    click('Open brand kit');
    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/build\?task=brand-kit$/,
    );
  });

  it('opens the headless frontends', () => {
    renderHome();

    click('Open headless frontends');
    expect(screen.getByTestId('location')).toHaveTextContent('/headless');
  });
  describe('What editors can add', () => {
    const component = (id: string, name: string, hidden = false) => ({
      id,
      name,
      library: 'elements',
      hiddenInEditMode: hidden,
    });
    beforeEach(() => {
      mocks.permissions.push('components');
      mocks.components = {
        'sdc.theme.heading': component('sdc.theme.heading', 'Heading'),
        'sdc.theme.teaser': component('sdc.theme.teaser', 'Teaser', true),
        // Markers are never offered.
        'marker.page_content': component('marker.page_content', 'Page'),
      };
      mocks.patterns = {
        hero: { id: 'hero', name: 'Hero', layoutModel: { layout: [] } },
        promo: {
          id: 'promo',
          name: 'Promo',
          layoutModel: { layout: [] },
          hiddenInEditMode: true,
        },
      };
    });

    it('summarizes what Edit mode offers', () => {
      renderHome();

      expect(
        screen.getByRole('heading', { name: 'What editors can add' }),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId('canvas-edit-mode-kit-summary'),
      ).toHaveTextContent(
        'Editors can add: 1 of 2 components, 1 of 2 patterns.',
      );
      expect(
        screen.getByText('Hidden in Edit mode: Teaser, Promo'),
      ).toBeInTheDocument();
    });

    it('hides and shows components and patterns', () => {
      renderHome();

      click('Choose what editors can add');
      expect(screen.getAllByTestId('canvas-edit-mode-kit-item')).toHaveLength(
        4,
      );
      click('Hide in Edit mode: Heading');
      expect(mocks.setComponentHidden).toHaveBeenCalledWith({
        id: 'sdc.theme.heading',
        hidden: true,
      });
      // Shown by default: showing it again clears its own setting.
      click('Show in Edit mode: Promo');
      expect(mocks.setPatternHidden).toHaveBeenCalledWith({
        id: 'promo',
        hidden: null,
      });

      // Search narrows the list.
      act(() => {
        fireEvent.change(
          screen.getByRole('textbox', {
            name: 'Search components and patterns',
          }),
          { target: { value: 'her' } },
        );
      });
      expect(screen.getAllByTestId('canvas-edit-mode-kit-item')).toHaveLength(
        1,
      );
      expect(screen.getByText('No components match.')).toBeInTheDocument();
    });

    it('tells apart components that share a name', () => {
      mocks.components = {
        'sdc.theme.footer': {
          ...component('sdc.theme.footer', 'Footer'),
          source: 'Theme component',
        },
        'block.footer': {
          ...component('block.footer', 'Footer'),
          source: 'Blocks',
        },
      };
      renderHome();

      click('Choose what editors can add');
      click('Hide in Edit mode: Footer (Blocks)');
      expect(mocks.setComponentHidden).toHaveBeenCalledWith({
        id: 'block.footer',
        hidden: true,
      });
      expect(
        screen.getByRole('button', {
          name: 'Hide in Edit mode: Footer (Theme component)',
        }),
      ).toBeInTheDocument();
    });

    it('tells apart hidden components that share a name', () => {
      mocks.components = {
        'sdc.theme.footer': {
          ...component('sdc.theme.footer', 'Footer', true),
          source: 'Theme component',
        },
        'block.footer': {
          ...component('block.footer', 'Footer'),
          source: 'Blocks',
        },
      };
      mocks.patterns = {};
      renderHome();

      expect(
        screen.getByText('Hidden in Edit mode: Footer (Theme component)'),
      ).toBeInTheDocument();
    });

    it('names the first few hidden items', () => {
      mocks.components = Object.fromEntries(
        ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name) => [
          `sdc.theme.${name}`,
          component(`sdc.theme.${name}`, name, true),
        ]),
      );
      mocks.patterns = {};
      renderHome();

      expect(
        screen.getByText('Hidden in Edit mode: A, B, C, D, E and 2 more'),
      ).toBeInTheDocument();
    });

    it('counts a single item in the singular', () => {
      mocks.patterns = {
        promo: {
          id: 'promo',
          name: 'Promo',
          layoutModel: { layout: [] },
          hiddenInEditMode: true,
        },
      };
      mocks.components = {
        'sdc.theme.heading': component('sdc.theme.heading', 'Heading'),
      };
      renderHome();

      expect(
        screen.getByTestId('canvas-edit-mode-kit-summary'),
      ).toHaveTextContent(
        'Editors can add: the only component, 0 of 1 pattern.',
      );
    });

    it('lists only the kinds of items the user manages', () => {
      mocks.permissions = ['codeComponents', 'patterns'];
      renderHome();

      expect(
        screen.getByTestId('canvas-edit-mode-kit-summary'),
      ).toHaveTextContent('Editors can add: 1 of 2 patterns.');
    });

    it('is not reachable with only the "components" permission, which chooses in Edit\'s Add instead', () => {
      mocks.permissions = ['components'];
      mocks.settings = {};
      renderHome();

      expect(
        screen.queryByRole('heading', { name: 'Build your site' }),
      ).toBeNull();
      expect(
        screen.queryByTestId('canvas-edit-mode-kit-summary'),
      ).not.toBeInTheDocument();
    });

    it('is left out for users who manage neither', () => {
      mocks.permissions = ['codeComponents'];
      renderHome();

      expect(
        screen.queryByRole('heading', { name: 'What editors can add' }),
      ).toBeNull();
    });
  });
});
