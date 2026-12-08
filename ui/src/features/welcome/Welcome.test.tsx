import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Theme } from '@radix-ui/themes';
import { fireEvent, render, screen } from '@testing-library/react';

import Welcome from '@/features/welcome/Welcome';

const mocks = vi.hoisted(() => ({
  canCreatePages: true,
  pages: [] as Array<Record<string, unknown>>,
  patterns: {} as Record<string, unknown>,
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

vi.mock('@/services/content', () => ({
  useGetContentListQuery: () => ({
    data: mocks.pagesError
      ? undefined
      : { items: mocks.pages, totalCount: mocks.pages.length },
    isLoading: false,
    error: mocks.pagesError ?? undefined,
  }),
  useCreateContentMutation: () => [mocks.createContent, {}],
}));

vi.mock('@/services/patterns', () => ({
  useGetPatternsQuery: (_: unknown, { skip }: { skip: boolean }) => ({
    data: skip ? undefined : mocks.patterns,
  }),
}));

vi.mock('@/hooks/useActiveFrontendComponentIds', () => ({
  useActiveFrontendComponentIds: () => ({
    componentIds: mocks.frontendComponentIds,
    isLoading: false,
  }),
}));

vi.mock('@/utils/drupal-globals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCanvasSettings: () => ({
    contentEntityCreateOperations: mocks.canCreatePages
      ? { canvas_page: { canvas_page: 'Page' } }
      : {},
  }),
}));

const renderWelcome = () =>
  render(
    <Theme>
      <Welcome />
    </Theme>,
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
    mocks.pages = [];
    mocks.patterns = {};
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
});
