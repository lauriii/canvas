import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen } from '@testing-library/react';

import { makeStore } from '@/app/store';
import { setPreviewAsEditor } from '@/features/ui/uiSlice';
import Welcome from '@/features/welcome/Welcome';

const mocks = vi.hoisted(() => ({
  canCreatePages: true,
  permissions: [] as string[],
  pages: [] as Array<Record<string, unknown>>,
  patterns: {} as Record<string, unknown>,
  folders: undefined as undefined | Record<string, unknown>,
  pagesError: null as null | { status: number },
  frontendComponentIds: null as Set<string> | null,
  createContent: vi.fn(),
  navigateToEditor: vi.fn(),
}));

vi.mock('react-error-boundary', () => ({
  useErrorBoundary: () => ({ showBoundary: vi.fn() }),
}));

vi.mock('@/hooks/useEditorNavigation', () => ({
  default: () => ({ navigateToEditor: mocks.navigateToEditor }),
}));

vi.mock('@/services/content', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetContentListQuery: () => ({
    data: mocks.pagesError
      ? undefined
      : { items: mocks.pages, totalCount: mocks.pages.length },
    isLoading: false,
    error: mocks.pagesError ?? undefined,
  }),
  useCreateContentMutation: () => [mocks.createContent, {}],
}));

vi.mock('@/services/patterns', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetPatternsQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : mocks.patterns,
  }),
}));

vi.mock('@/services/componentAndLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGetFoldersQuery: () => ({ data: mocks.folders, isLoading: false }),
}));

vi.mock('@/hooks/useActiveFrontendComponentIds', () => ({
  useActiveFrontendComponentIds: () => ({
    componentIds: mocks.frontendComponentIds,
    isLoading: false,
  }),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCurrentUserId: () => '5',
  getCanvasSettings: () => ({
    contentEntityCreateOperations: mocks.canCreatePages
      ? { canvas_page: { canvas_page: 'Page' } }
      : {},
  }),
}));

vi.mock('@/utils/permissions', () => ({
  hasPermission: (permission: string) => mocks.permissions.includes(permission),
}));

const Location = () => {
  const { pathname } = useLocation();
  return <div data-testid="location">{pathname}</div>;
};

const renderWelcome = (store = makeStore()) =>
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={['/editor']}>
        <Theme>
          <Routes>
            <Route path="/editor" element={<Welcome />} />
            <Route path="*" element={null} />
          </Routes>
          <Location />
        </Theme>
      </MemoryRouter>
    </Provider>,
  );

const page = {
  id: 1,
  title: 'Home',
  autoSaveLabel: null,
  status: true,
  links: { 'edit-form': '/canvas/editor/canvas_page/1' },
};

describe('Welcome', () => {
  beforeEach(() => {
    mocks.canCreatePages = true;
    mocks.permissions = [];
    mocks.pages = [];
    mocks.patterns = {};
    mocks.folders = undefined;
    mocks.pagesError = null;
    mocks.frontendComponentIds = null;
    vi.clearAllMocks();
  });

  it('is headed as the home of Edit, without the name of Build', () => {
    renderWelcome();

    expect(screen.getByRole('heading', { name: 'Pages' })).toBeInTheDocument();
    expect(
      screen.getByText('Create and update the pages on your site.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/build/i)).toBeNull();
  });

  it('creates a blank page or a page from a pattern', () => {
    mocks.patterns = { hero: { id: 'hero', name: 'Hero section' } };
    mocks.pages = [page];
    renderWelcome();

    fireEvent.click(
      screen.getByRole('button', { name: 'Create a blank page' }),
    );
    expect(mocks.createContent).toHaveBeenLastCalledWith({
      entity_type: 'canvas_page',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Hero section' }));
    expect(mocks.createContent).toHaveBeenLastCalledWith({
      entity_type: 'canvas_page',
      pattern: 'hero',
    });
  });

  it('opens a recent page, labeled with its unsaved title', () => {
    mocks.pages = [
      {
        id: 3,
        title: 'About',
        autoSaveLabel: 'About us',
        status: false,
        links: { 'edit-form': '/canvas/editor/canvas_page/3' },
      },
      // Not editable: no edit link.
      { id: 4, title: 'Locked', autoSaveLabel: null, status: true, links: {} },
    ];
    renderWelcome();

    fireEvent.click(screen.getByRole('button', { name: /About us/ }));
    expect(mocks.navigateToEditor).toHaveBeenCalledWith('canvas_page', 3);
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Locked' })).toBeNull();
  });

  it('reports a failed page list instead of a missing permission', () => {
    mocks.canCreatePages = false;
    mocks.pagesError = { status: 500 };
    renderWelcome();

    expect(screen.getByText(/could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/Ask your site administrator/)).toBeNull();
  });

  it('offers only patterns the active headless frontend can render', () => {
    const node = (type: string) => ({ type, slots: [] });
    mocks.patterns = {
      hero: {
        id: 'hero',
        name: 'Hero section',
        layoutModel: { layout: [node('js.hero@abc')] },
      },
      other: {
        id: 'other',
        name: 'Other frontend',
        layoutModel: { layout: [node('js.unknown@abc')] },
      },
    };
    mocks.frontendComponentIds = new Set(['js.hero']);
    renderWelcome();

    expect(
      screen.getByRole('button', { name: 'Hero section' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Other frontend' })).toBeNull();
  });

  it('leaves out patterns hidden in Edit mode, for everyone', () => {
    mocks.patterns = {
      hero: { id: 'hero', name: 'Hero section', hiddenInEditMode: false },
      promo: { id: 'promo', name: 'Promo', hiddenInEditMode: true },
    };
    renderWelcome();

    expect(
      screen.getByRole('button', { name: 'Hero section' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Promo' })).toBeNull();
  });

  it('leaves out patterns in a folder hidden in Edit mode', () => {
    mocks.patterns = {
      hero: { id: 'hero', name: 'Hero section' },
      promo: { id: 'promo', name: 'Promo' },
      // Its own setting wins over its folder's.
      banner: { id: 'banner', name: 'Banner', hiddenInEditMode: false },
    };
    mocks.folders = {
      folders: {
        drafts: {
          name: 'Drafts',
          type: 'pattern',
          items: ['promo', 'banner'],
          hiddenInEditMode: true,
        },
      },
      componentIndexedFolders: { promo: 'drafts', banner: 'drafts' },
    };
    renderWelcome();

    expect(
      screen.getByRole('button', { name: 'Hero section' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Banner' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Promo' })).toBeNull();
  });

  it('hides creation without permission, and says whom to ask', () => {
    mocks.patterns = { hero: { id: 'hero', name: 'Hero section' } };
    mocks.canCreatePages = false;
    renderWelcome();

    expect(
      screen.queryByRole('button', { name: 'Create a blank page' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Start from a pattern')).not.toBeInTheDocument();
    expect(screen.getByText(/Ask your site administrator/)).toBeInTheDocument();
  });

  it('treats a forbidden page list as no pages', () => {
    mocks.canCreatePages = false;
    mocks.pagesError = { status: 403 };
    renderWelcome();

    expect(screen.getByText(/Ask your site administrator/)).toBeInTheDocument();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it('lists existing pages to a user who cannot create pages', () => {
    mocks.canCreatePages = false;
    mocks.pages = [
      {
        id: 1,
        title: 'Home',
        autoSaveLabel: null,
        status: true,
        links: { 'edit-form': '/canvas/editor/canvas_page/1' },
      },
    ];
    renderWelcome();

    expect(screen.getByRole('button', { name: 'Home' })).toBeInTheDocument();
    expect(
      screen.queryByText(/Ask your site administrator/),
    ).not.toBeInTheDocument();
  });
  it('invites a first page on a site without pages', () => {
    renderWelcome();

    expect(
      screen.getByRole('heading', { name: 'No pages yet' }),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Create your first page' }),
    );
    expect(mocks.createContent).toHaveBeenLastCalledWith({
      entity_type: 'canvas_page',
    });
    expect(
      screen.queryByRole('button', { name: 'Create a blank page' }),
    ).toBeNull();
  });

  it('does not say there are no pages when there are some', () => {
    mocks.pages = [page];
    renderWelcome();

    expect(screen.queryByText('No pages yet')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Create a blank page' }),
    ).toBeInTheDocument();
  });

  describe('for builders', () => {
    beforeEach(() => {
      mocks.permissions = ['codeComponents'];
      mocks.pages = [page];
    });

    afterEach(() => {
      window.localStorage.clear();
    });

    it('offers a quiet link to set up the site', () => {
      renderWelcome();

      fireEvent.click(
        screen.getByRole('link', {
          name: 'Templates, components, brand kit →',
        }),
      );
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/build$/);
    });

    it('remembers that the link was dismissed', () => {
      renderWelcome();
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(screen.queryByText(/Setting up the site/)).toBeNull();

      document.body.innerHTML = '';
      renderWelcome();
      expect(screen.queryByText(/Setting up the site/)).toBeNull();
    });

    it('does not offer the link to other users', () => {
      mocks.permissions = [];
      renderWelcome();

      expect(screen.queryByText(/Setting up the site/)).toBeNull();
    });

    it('does not offer the link while previewing Edit as an editor', () => {
      const store = makeStore();
      store.dispatch(setPreviewAsEditor(true));
      renderWelcome(store);

      expect(screen.queryByText(/Setting up the site/)).toBeNull();
    });

    it('leads builders with nothing to edit to setting up the site', () => {
      mocks.canCreatePages = false;
      mocks.pages = [];
      renderWelcome();

      expect(screen.queryByText(/Ask your site administrator/)).toBeNull();
      expect(screen.queryByText(/Setting up the site/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Set up the site' }));
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/build$/);
    });
  });
});
